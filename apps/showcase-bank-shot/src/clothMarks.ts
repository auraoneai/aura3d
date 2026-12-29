/**
 * What a session leaves on the baize: pale nap tracks behind rolling balls, a blue chalk smudge where the cue ball was
 * struck, and the dust and crumbs that jump off the tip and off hard contacts.
 *
 * Tracks and smudges are thin lit meshes just above the cloth; dust and crumbs are ballistic (examples/shared/ground-fx.ts).
 * It reads ball positions, uses its own seed and never touches the table simulation.
 */
import { geometry, instances, material, type AuraApp, type AuraCustomGeometrySpec } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { GrainPool, PuffPool, lumpGeometry, puffGeometry, puffSpec, type GroundFxTier } from "../../../examples/shared/ground-fx";
import { PLAY_HALF_X, PLAY_HALF_Z, POCKET_CENTERS } from "./gameplay/table";

type Rgb = readonly [number, number, number];

export interface ClothBudget { readonly tracks: number; readonly smudges: number; readonly crumbs: number; readonly puffs: number }
export const CLOTH_BUDGETS: Readonly<Record<Exclude<GroundFxTier, "off">, ClothBudget>> = {
  full: { tracks: 1200, smudges: 24, crumbs: 90, puffs: 40 },
  mobile: { tracks: 520, smudges: 14, crumbs: 40, puffs: 18 },
  minimal: { tracks: 240, smudges: 8, crumbs: 0, puffs: 0 }
};

/** Linear RGB: brushed nap, blue cue chalk on the cloth, chalk crumbs, chalk in the air. Under the lamp anything paler turns white. */
const NAP: Rgb = [0.09, 0.3, 0.15];
const CHALK: Rgb = [0.09, 0.24, 0.5];
const DUST: Rgb = [0.3, 0.42, 0.6];
const TRACK_Y = 0.0012, SMUDGE_Y = 0.0018;
const HALF_WIDTH = 0.021;
/** Metres of roll per track segment, and the longest step that still counts as rolling. */
const SEGMENT = 0.04, JUMP = 0.5;
/** What is left of the marks at each new stroke: a break lays sixteen tracks at once, so they must be gone two or three shots later. */
export const TRACK_KEEP = 0.4, SMUDGE_KEEP = 0.45;
/** Cover of a fresh track, least and most: a hint of brushed nap, not a drawn line. */
export const TRACK_COVER = [0.14, 0.2] as const;
const COLUMNS = 4, PER_TRACK = COLUMNS * 2;
const SPOKES = 18, RINGS = 3, PER_SMUDGE = 1 + SPOKES * RINGS;

const onCloth = (x: number, z: number): boolean =>
  Math.abs(x) < PLAY_HALF_X && Math.abs(z) < PLAY_HALF_Z && POCKET_CENTERS.every((p) => Math.hypot(x - p.x, z - p.z) > 0.1);

/** Quads or fans in one mesh whose oldest slot is reused; only the slots written since the last upload go to the GPU. */
class MarkMesh {
  readonly positions: Float32Array;
  readonly colors: Float32Array;
  used = 0;
  next = 0;
  private from = -1;
  private written = 0;

  constructor(readonly slots: number, readonly perSlot: number, private readonly indices: Uint32Array) {
    this.positions = new Float32Array(slots * perSlot * 3);
    this.colors = new Float32Array(slots * perSlot * 4);
    this.clear();
  }

  clear(): void {
    this.used = this.next = this.written = 0;
    this.from = -1;
    this.colors.fill(0);
    for (let i = 1; i < this.positions.length; i += 3) this.positions[i] = -30;
  }

  /** First vertex of the slot to fill now. */
  open(): number {
    const slot = this.next;
    if (this.from < 0) this.from = slot;
    this.next = (slot + 1) % this.slots;
    this.used = Math.min(this.slots, this.used + 1);
    this.written = Math.min(this.slots, this.written + 1);
    return slot * this.perSlot;
  }

  vertex(at: number, x: number, y: number, z: number, c: Rgb, alpha: number): void {
    this.positions[at * 3] = x; this.positions[at * 3 + 1] = y; this.positions[at * 3 + 2] = z;
    this.colors[at * 4] = c[0]; this.colors[at * 4 + 1] = c[1]; this.colors[at * 4 + 2] = c[2]; this.colors[at * 4 + 3] = alpha;
  }

  /** Marks wear off a little. */
  fade(keep: number): void {
    if (this.used === 0) return;
    for (let i = 3; i < this.colors.length; i += 4) this.colors[i] = this.colors[i]! * keep;
    this.from = 0;
    this.written = this.slots;
  }

  /** Hands the changed slots to `send` as one or two runs of vertices. */
  flush(send: (offset: number, end: number) => void): void {
    if (this.from < 0) return;
    const head = Math.min(this.written, this.slots - this.from), wrapped = this.written - head;
    send(this.from * this.perSlot, (this.from + head) * this.perSlot);
    if (wrapped > 0) send(0, wrapped * this.perSlot);
    this.from = -1;
    this.written = 0;
  }

  geometry(): AuraCustomGeometrySpec {
    const n = this.slots * this.perSlot, normals = new Float32Array(n * 3), all = new Uint32Array(this.slots * this.indices.length);
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
    for (let s = 0; s < this.slots; s++) for (let k = 0; k < this.indices.length; k++) all[s * this.indices.length + k] = this.indices[k]! + s * this.perSlot;
    return geometry.dynamic({ positions: this.positions, normals, uvs: new Float32Array(n * 2), colors: this.colors, indices: all });
  }
}

function trackIndices(): Uint32Array {
  const out: number[] = [];
  for (let c = 0; c + 1 < COLUMNS; c++) out.push(c, c + 1, c + COLUMNS, c + 1, c + COLUMNS + 1, c + COLUMNS);
  return Uint32Array.from(out);
}
function smudgeIndices(): Uint32Array {
  const out: number[] = [];
  for (let s = 0; s < SPOKES; s++) {
    const t = (s + 1) % SPOKES;
    out.push(0, 1 + t, 1 + s);
    for (let r = 0; r + 1 < RINGS; r++) {
      const a = 1 + r * SPOKES + s, b = 1 + r * SPOKES + t, c = a + SPOKES, d = b + SPOKES;
      out.push(a, b, c, b, d, c);
    }
  }
  return Uint32Array.from(out);
}

/** The shared puff fades out within 5 m of the lens; the cue view sits 1 to 3 m from the cloth. */
export function nearPuffSpec(tint: Rgb): ReturnType<typeof puffSpec> {
  const spec = puffSpec(tint), near = (source = ""): string => source.replace("smoothstep(1.5, 5.0,", "smoothstep(0.25, 0.8,");
  return { ...spec, glsl: { ...spec.glsl, vertex: near(spec.glsl.vertex) }, wgsl: { ...spec.wgsl!, vertex: near(spec.wgsl!.vertex) } };
}

export const CLOTH_NODE_IDS = ["cloth-tracks", "cloth-chalk", "cloth-crumbs", "cloth-dust"] as const;
type ClothNode = (typeof CLOTH_NODE_IDS)[number];
type ClothApp = { readonly nodes: Pick<AuraApp["nodes"], "has" | "add" | "remove">; readonly scene: unknown };
type Handle = ReturnType<NonNullable<AuraApp["nodes"]["add"]>>;
interface Ball { readonly number: number; readonly live: boolean; readonly x: number; readonly z: number }
interface Trail { x: number; z: number; fx: number; fz: number; open: boolean; chalk: number }

export class ClothMarks {
  tracks: MarkMesh | null = null;
  smudges: MarkMesh | null = null;
  crumbs = new GrainPool(0);
  dust = new PuffPool(0);
  private readonly handles = new Map<ClothNode, Handle>();
  private readonly trails = new Map<number, Trail>();
  private random = seededRandom(808);
  private share = 1;
  private scene: unknown = null;

  constructor(private readonly app: ClothApp) {}

  get mounted(): boolean { return this.scene !== null && this.scene === this.app.scene; }

  mount(tier: GroundFxTier, reducedMotion: boolean): void {
    this.dispose();
    const add = this.app.nodes.add?.bind(this.app.nodes);
    if (tier === "off" || !add) return;
    const budget = CLOTH_BUDGETS[tier];
    this.share = reducedMotion ? 0.35 : 1;
    this.random = seededRandom(808);
    this.tracks = new MarkMesh(budget.tracks, PER_TRACK, trackIndices());
    this.smudges = new MarkMesh(budget.smudges, PER_SMUDGE, smudgeIndices());
    this.crumbs = new GrainPool(budget.crumbs, 9.8, 0.8);
    this.dust = new PuffPool(budget.puffs, 0.12, 2.6);
    const flat = { castShadow: false, receiveShadow: true, frustumCulled: false } as const;
    const put = (id: ClothNode, node: { runtime(o: { id: string; mutable?: boolean }): unknown }): void => {
      if (this.app.nodes.has(id)) this.app.nodes.remove?.(id);
      this.handles.set(id, add(node.runtime({ id, mutable: true }) as Parameters<typeof add>[0]));
    };
    const cloth = material.pbr({ color: "#ffffff", vertexColors: "on", roughness: 0.92, metalness: 0, alphaMode: "blend", opacity: 0.99, depthWrite: false, doubleSided: true });
    // Drawn from the start, empty, so the hall's warm-up compiles them.
    put("cloth-tracks", geometry.custom(this.tracks.geometry(), { name: "cloth-tracks", material: cloth, ...flat }));
    put("cloth-chalk", geometry.custom(this.smudges.geometry(), { name: "cloth-chalk", material: cloth, ...flat }));
    if (budget.crumbs > 0) put("cloth-crumbs", instances.custom(lumpGeometry(5), {
      name: "cloth-crumbs", material: material.pbr({ color: "#6f9bd2", roughness: 0.95, metalness: 0 }),
      transforms: Array.from({ length: budget.crumbs }, () => ({ position: [0, -60, 0] as const, scale: 0.0001 })), ...flat
    }));
    if (budget.puffs > 0) put("cloth-dust", geometry.custom(puffGeometry(this.dust), { name: "cloth-dust", material: material.custom(nearPuffSpec(DUST)), ...flat, receiveShadow: false }));
    this.scene = this.app.scene;
  }

  dispose(): void {
    if (this.mounted) for (const id of this.handles.keys()) if (this.app.nodes.has(id)) this.app.nodes.remove?.(id);
    this.handles.clear();
    this.trails.clear();
    this.tracks = this.smudges = null;
    this.scene = null;
  }

  /** The cloth is brushed for a new rack. */
  brush(): void {
    if (!this.mounted) return;
    this.trails.clear();
    this.crumbs.clear();
    this.dust.clear();
    for (const [id, mesh] of [["cloth-tracks", this.tracks!], ["cloth-chalk", this.smudges!]] as const) {
      if (mesh.used === 0) continue;
      mesh.clear();
      this.send(id, mesh, 0, mesh.slots * mesh.perSlot);
    }
  }

  /** The tip meets the cue ball at (x, z), playing along `angle`. `power` 0..1. */
  strike(x: number, z: number, angle: number, power: number): void {
    if (!this.mounted) return;
    const fx = Math.cos(angle), fz = Math.sin(angle), hard = Math.max(0.2, Math.min(1, power)), { random } = this;
    this.tracks!.fade(TRACK_KEEP);
    this.smudges!.fade(SMUDGE_KEEP);
    this.smudge(x - fx * 0.03, z - fz * 0.03, fx, fz, 0.06 + 0.05 * hard, CHALK, 0.5 + 0.3 * hard);
    const cue = this.trails.get(0);
    if (cue) { cue.chalk = 1; cue.open = false; cue.x = x; cue.z = z; }
    const scale = this.share * Math.min(1, this.crumbs.capacity / 80);
    for (let k = Math.ceil(26 * hard * scale); k > 0; k--) {
      const a = angle + Math.PI + (random() - 0.5) * 3.4, v = 0.12 + 0.5 * random();
      this.crumbs.emit(x - fx * 0.035, 0.035, z - fz * 0.035, Math.cos(a) * v, 0.25 + 0.6 * random(), Math.sin(a) * v, 0.004 + 0.006 * random(), 5 + 4 * random());
    }
    this.cloud(x - fx * 0.035, 0.04, z - fz * 0.035, Math.ceil(9 * hard * scale), 0.24, 0.16, 0.34, 0.5);
  }

  /** A hard contact shakes chalk off the balls. */
  impact(x: number, z: number, speed: number): void {
    if (!this.mounted || speed < 1.1 || !onCloth(x, z)) return;
    const hard = Math.min(1, speed / 4);
    this.cloud(x, 0.04, z, Math.ceil(4 * hard * this.share), 0.3 * hard, 0.1, 0.24, 0.32);
  }

  /** Follows the balls and moves what is in the air. */
  update(balls: readonly Ball[], dt: number): void {
    if (!this.mounted) return;
    for (const ball of balls) this.follow(ball);
    this.flush("cloth-tracks", this.tracks!);
    this.flush("cloth-chalk", this.smudges!);
    const step = Math.max(0, Math.min(0.05, dt));
    if (step === 0) return;
    if (this.crumbs.step(step, this.level)) this.handles.get("cloth-crumbs")?.setInstanceMatrices(this.crumbs.matrices, this.crumbs.capacity);
    if (this.dust.step(step)) {
      const node = this.handles.get("cloth-dust");
      node?.updateAttribute?.("position", { array: this.dust.positions, skipBoundsRefresh: true });
      node?.updateAttribute?.("normal", { array: this.dust.normals, skipBoundsRefresh: true });
    }
  }

  private readonly level = (): number => 0.0005;

  private follow(ball: Ball): void {
    let trail = this.trails.get(ball.number);
    if (!trail) { this.trails.set(ball.number, { x: ball.x, z: ball.z, fx: 1, fz: 0, open: false, chalk: 0 }); return; }
    const dx = ball.x - trail.x, dz = ball.z - trail.z, moved = Math.hypot(dx, dz);
    if (!ball.live || moved > JUMP || !onCloth(ball.x, ball.z)) { trail.x = ball.x; trail.z = ball.z; trail.open = false; return; }
    if (moved < SEGMENT) return;
    const fx = dx / moved, fz = dz / moved;
    // Straight on: join the last segment's edge. After a bounce: start a new one.
    const joined = trail.open && fx * trail.fx + fz * trail.fz > 0.8;
    const ax = joined ? trail.fx : fx, az = joined ? trail.fz : fz, base = this.tracks!.open(), worn = TRACK_COVER[0] + (TRACK_COVER[1] - TRACK_COVER[0]) * this.random();
    const c: Rgb = [NAP[0] + (CHALK[0] - NAP[0]) * trail.chalk, NAP[1] + (CHALK[1] - NAP[1]) * trail.chalk, NAP[2] + (CHALK[2] - NAP[2]) * trail.chalk];
    for (let k = 0; k < COLUMNS; k++) {
      const w = ((k / (COLUMNS - 1)) * 2 - 1) * HALF_WIDTH, alpha = k === 0 || k === COLUMNS - 1 ? 0 : worn;
      this.tracks!.vertex(base + k, trail.x - az * w, TRACK_Y, trail.z + ax * w, c, alpha);
      this.tracks!.vertex(base + k + COLUMNS, ball.x - fz * w, TRACK_Y, ball.z + fx * w, c, alpha);
    }
    trail.x = ball.x; trail.z = ball.z; trail.fx = fx; trail.fz = fz; trail.open = true;
    trail.chalk = Math.max(0, trail.chalk - moved * 1.6);
  }

  /** An uneven patch of chalk, drawn out along (fx, fz). */
  private smudge(x: number, z: number, fx: number, fz: number, radius: number, c: Rgb, alpha: number): void {
    const { random } = this, mesh = this.smudges!, base = mesh.open();
    mesh.vertex(base, x, SMUDGE_Y, z, c, alpha);
    const lean = random() * 6.28, lobe = random() * 6.28;
    for (let s = 0; s < SPOKES; s++) {
      // Two slow waves, so the outline is a lopsided blot and not a star.
      const a = (s / SPOKES) * Math.PI * 2, reach = radius * (1 + 0.2 * Math.sin(2 * a + lean) + 0.12 * Math.sin(3 * a + lobe) + 0.08 * (random() - 0.5));
      for (let r = 0; r < RINGS; r++) {
        const d = reach * ((r + 1) / RINGS), u = Math.cos(a) * d * 1.5, v = Math.sin(a) * d;
        mesh.vertex(base + 1 + r * SPOKES + s, x + fx * u - fz * v, SMUDGE_Y, z + fz * u + fx * v, c, r === RINGS - 1 ? 0 : alpha * (r === 0 ? 0.55 + 0.45 * random() : 0.15 + 0.4 * random()));
      }
    }
  }

  private cloud(x: number, y: number, z: number, count: number, out: number, from: number, to: number, alpha: number): void {
    const { random } = this;
    for (let k = 0; k < count && this.dust.capacity > 0; k++) {
      const a = random() * Math.PI * 2, v = out * (0.3 + 0.7 * random());
      this.dust.emit(x, y, z, Math.cos(a) * v, 0.1 + 0.22 * random(), Math.sin(a) * v, from * 0.5, to * (0.7 + 0.5 * random()), 0.7 + 0.7 * random(), alpha);
    }
  }

  private flush(id: ClothNode, mesh: MarkMesh): void { mesh.flush((offset, end) => this.send(id, mesh, offset, end)); }

  private send(id: ClothNode, mesh: MarkMesh, offset: number, end: number): void {
    const node = this.handles.get(id);
    node?.updateAttribute?.("position", { array: mesh.positions.subarray(offset * 3, end * 3), offset, skipBoundsRefresh: true });
    node?.updateAttribute?.("color", { array: mesh.colors.subarray(offset * 4, end * 4), offset, skipBoundsRefresh: true });
  }
}
