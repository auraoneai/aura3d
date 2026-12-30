/**
 * Marks on the sandstone track: a flattened groove with raised banks behind the ride log and across the road where a
 * boulder rolled, a footprint at every footfall, a burst crater where the kid lands, and the earth all of them throw.
 *
 * Grooves, prints and craters are thin displaced meshes that carry the road's own texture at the road's own coordinates,
 * so they read as the same ground. Clods and dust are ballistic (examples/shared/ground-fx.ts). None of it is a
 * simulation; it reads the run, uses its own seed and changes nothing in it.
 */
import { geometry, instances, material, type AuraApp, type AuraCustomGeometrySpec, type AuraMaterialSpec } from "@aura3d/engine";
import { seededRandom } from "@aura3d/engine/procedural";
import { GrainPool, PuffPool, lumpGeometry, puffGeometry, puffSpec, type GroundFxTier } from "../shared/ground-fx";
import type { Chapter } from "./chapter";
import { at, frameAt, type V3 } from "./course";
import { ROAD_HALF, isVoid } from "./terrain";

export interface TrackBudget { readonly rows: number; readonly prints: number; readonly craters: number; readonly clods: number; readonly puffs: number }
export const TRACK_BUDGETS: Readonly<Record<Exclude<GroundFxTier, "off">, TrackBudget>> = {
  full: { rows: 220, prints: 40, craters: 10, clods: 260, puffs: 64 },
  mobile: { rows: 120, prints: 24, craters: 6, clods: 110, puffs: 28 },
  minimal: { rows: 70, prints: 12, craters: 4, clods: 0, puffs: 0 }
};

/** Metres of road between two rows of a groove, and texture repeats per metre (terrain.ts `buildGround`). */
const ROW = 0.45, TILE = 1 / 5.5;
const LOG_HALF = 3.1, BOULDER_HALF = 0.8;
/** Half length and half width (m) of a footprint. */
export const PRINT_SIZE = [0.6, 0.35] as const;
/** Where a groove's columns stand across it (-1..1): close together on the banks, whose crest fell between two even columns. */
const HALF_COLUMNS = [0.4, 0.62, 0.72, 0.79, 0.86, 0.94, 1] as const;
const ACROSS = [...[...HALF_COLUMNS].reverse().map((x) => -x), 0, ...HALF_COLUMNS];
const COLUMNS = ACROSS.length, PRINT = { nu: 7, nv: 5 } as const, CRATER = { rings: 6, spokes: 18 } as const;
/** The road's centre is up to 3 cm higher than its edges; marks sit just above that. */
const deck = (lat: number): number => (1 - Math.min(1, Math.abs(lat) / ROAD_HALF)) * 0.028;
const smooth = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** A mesh made of equal slots; the oldest slot is reused. Positions are world space, the shade rides in the vertex colour. */
export class MarkMesh {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  readonly colors: Float32Array;
  used = 0;
  private next = 0;
  private from = 0;
  private written = 0;

  constructor(readonly slots: number, readonly perSlot: number, private readonly slotIndices: readonly number[]) {
    const n = slots * perSlot;
    this.positions = new Float32Array(n * 3);
    this.normals = new Float32Array(n * 3);
    this.uvs = new Float32Array(n * 2);
    this.colors = new Float32Array(n * 4);
    this.clear();
  }

  clear(): void {
    this.used = this.next = 0;
    this.colors.fill(0);
    for (let i = 0; i < this.positions.length; i += 3) { this.positions[i] = 0; this.positions[i + 1] = -900; this.positions[i + 2] = 0; this.normals[i] = 0; this.normals[i + 1] = 1; this.normals[i + 2] = 0; }
    this.from = 0;
    this.written = this.slots;
  }

  /** First vertex of the slot to write now. */
  open(): number {
    const slot = this.next;
    if (this.written === 0) this.from = slot;
    this.next = (slot + 1) % this.slots;
    this.used = Math.min(this.slots, this.used + 1);
    this.written = Math.min(this.slots, this.written + 1);
    return slot * this.perSlot;
  }

  /** Writes one vertex at road place (s, lat), `lift` m above the deck. */
  put(v: number, s: number, lat: number, lift: number, normal: V3, shade: number, alpha: number): void {
    const p = at(s, lat, deck(lat) + lift);
    this.positions.set(p, v * 3);
    this.normals.set(normal, v * 3);
    this.uvs[v * 2] = lat * TILE; this.uvs[v * 2 + 1] = s * TILE;
    // Pressed earth is damp: the darker, the browner.
    const damp = Math.max(0, 1 - shade);
    this.colors[v * 4] = shade; this.colors[v * 4 + 1] = shade * (1 - 0.1 * damp); this.colors[v * 4 + 2] = shade * (1 - 0.24 * damp); this.colors[v * 4 + 3] = alpha;
  }

  flush(send: (first: number, end: number) => void): void {
    if (this.written === 0) return;
    const head = Math.min(this.written, this.slots - this.from), wrapped = this.written - head;
    send(this.from * this.perSlot, (this.from + head) * this.perSlot);
    if (wrapped > 0) send(0, wrapped * this.perSlot);
    this.written = 0;
  }

  geometry(): AuraCustomGeometrySpec {
    const k = this.slotIndices.length, indices = new Uint32Array(this.slots * k);
    for (let s = 0; s < this.slots; s++) for (let i = 0; i < k; i++) indices[s * k + i] = this.slotIndices[i]! + s * this.perSlot;
    return geometry.dynamic({ positions: this.positions, normals: this.normals, uvs: this.uvs, colors: this.colors, indices });
  }
}

const gridIndices = (columns: number, rows: number): number[] => {
  const out: number[] = [];
  for (let j = 0; j + 1 < rows; j++) for (let i = 0; i + 1 < columns; i++) { const v = j * columns + i; out.push(v, v + 1, v + columns, v + 1, v + columns + 1, v + columns); }
  return out;
};
function craterIndices(): number[] {
  const { rings, spokes } = CRATER, out: number[] = [];
  for (let k = 0; k < spokes; k++) {
    const n = (k + 1) % spokes;
    out.push(0, 1 + k, 1 + n);
    for (let r = 0; r + 1 < rings; r++) { const a = 1 + r * spokes + k, b = 1 + r * spokes + n; out.push(a, a + spokes, b, b, a + spokes, b + spokes); }
  }
  return out;
}

/** Cross-section of a groove at `x` (-1..1 over its half width plus banks): height (m), shade and cover. */
export function grooveProfile(x: number, rough: number): { readonly lift: number; readonly shade: number; readonly alpha: number } {
  // Pressed, darker earth in the bed, a shadowed foot under each bank, and a pale sunlit crest: on the sand the earlier, even
  // shading read as the same ground from the chase camera.
  const a = Math.abs(x), bank = Math.exp(-(((a - 0.83) / 0.09) ** 2)), foot = Math.exp(-(((a - 0.64) / 0.08) ** 2));
  return {
    lift: 0.012 + bank * (0.2 + 0.12 * rough),
    // Lengthwise light and dark stand still on screen while the road runs under the camera, so this contrast does not flash.
    shade: 0.27 + 0.05 * rough - 0.13 * foot + bank * 1.4,
    alpha: 1 - smooth(0.94, 1, a)
  };
}

export const TRACK_NODE_IDS = ["track-grooves", "track-prints", "track-craters", "track-clods", "track-dust"] as const;
type TrackNode = (typeof TRACK_NODE_IDS)[number];
type TrackApp = { readonly nodes: Pick<AuraApp["nodes"], "has" | "add" | "remove">; readonly scene: unknown };
type Handle = ReturnType<NonNullable<AuraApp["nodes"]["add"]>>;
interface Groove { s: number; lat: number; /** Previous edge of the groove, or null at its start. */ edge: { s: number; lat: number; seed: number } | null; seed: number }

export interface TrackLook { readonly surface: AuraMaterialSpec; readonly clod: string; readonly dust: readonly [number, number, number] }

/**
 * How much of the road a print, a crater and a boulder's rut cover in portrait, 0..1. A phone's frame is so narrow that each one
 * passing under the camera changes most of its foot, several times a second (flash safety, WCAG 2.3.1). It is the cover that is
 * limited and not the shade: lightening the shade from 0.16 to 0.79 left the prints as dark as before in GPU frames, while a mark
 * that covers 0.3 of the road can take no more than 0.3 of its light, whatever its own colour comes out as.
 */
export const PORTRAIT_COVER = 0.3;

export class TrackMarks {
  /** Set every frame: `PORTRAIT_COVER` in portrait, 1 otherwise. Marks keep the look they were made with. */
  cover = 1;
  grooves: MarkMesh | null = null;
  prints: MarkMesh | null = null;
  craters: MarkMesh | null = null;
  clods = new GrainPool(0);
  dust = new PuffPool(0);
  private readonly handles = new Map<TrackNode, Handle>();
  private readonly rolling = new Map<string, Groove>();
  private random = seededRandom(2718);
  private share = 1;
  private scene: unknown = null;

  constructor(private readonly app: TrackApp, private readonly chapter: Chapter) {}

  get mounted(): boolean { return this.scene !== null && this.scene === this.app.scene; }

  mount(look: TrackLook, tier: GroundFxTier, reducedMotion: boolean): void {
    this.dispose();
    const add = this.app.nodes.add?.bind(this.app.nodes);
    if (tier === "off" || !add) return;
    const budget = TRACK_BUDGETS[tier];
    this.random = seededRandom(2718);
    this.share = reducedMotion ? 0.35 : 1;
    // A groove slot holds two rows, so neighbouring pieces share an edge and the oldest can go on its own.
    this.grooves = new MarkMesh(budget.rows, COLUMNS * 2, gridIndices(COLUMNS, 2));
    this.prints = new MarkMesh(budget.prints, PRINT.nu * PRINT.nv, gridIndices(PRINT.nu, PRINT.nv));
    this.craters = new MarkMesh(budget.craters, 1 + CRATER.rings * CRATER.spokes, craterIndices());
    this.clods = new GrainPool(budget.clods, 11, 0.3);
    this.dust = new PuffPool(budget.puffs, 0.7, 1.7);
    const flat = { castShadow: false, receiveShadow: true, frustumCulled: false } as const;
    const put = (id: TrackNode, node: { runtime(o: { id: string; mutable?: boolean }): unknown }): void => {
      if (this.app.nodes.has(id)) this.app.nodes.remove?.(id);
      this.handles.set(id, add(node.runtime({ id, mutable: true }) as Parameters<typeof add>[0]));
    };
    const ground = { ...look.surface, vertexColors: "on", alphaMode: "blend", opacity: 0.99, depthWrite: false, side: "double" } as AuraMaterialSpec;
    // Drawn from the start, empty, so the loading screen compiles them.
    for (const [id, mesh] of [["track-grooves", this.grooves], ["track-prints", this.prints], ["track-craters", this.craters]] as const) {
      put(id, geometry.custom(mesh.geometry(), { name: id, material: ground, ...flat }));
    }
    if (budget.clods > 0) put("track-clods", instances.custom(lumpGeometry(47), {
      name: "track-clods", material: material.pbr({ color: look.clod, roughness: 0.95, metallic: 0 }),
      transforms: Array.from({ length: budget.clods }, () => ({ position: [0, -900, 0] as const, scale: 0.0001 })), ...flat
    }));
    if (budget.puffs > 0) put("track-dust", geometry.custom(puffGeometry(this.dust), { name: "track-dust", material: material.custom(puffSpec(look.dust)), ...flat, receiveShadow: false }));
    this.scene = this.app.scene;
  }

  dispose(): void {
    if (this.mounted) for (const id of this.handles.keys()) if (this.app.nodes.has(id)) this.app.nodes.remove?.(id);
    this.handles.clear();
    this.rolling.clear();
    this.grooves = this.prints = this.craters = null;
    this.scene = null;
  }

  /** A new run, a respawn or a cut: the track is fresh again. */
  clear(): void {
    if (!this.mounted) return;
    this.rolling.clear();
    this.clods.clear();
    this.dust.clear();
    for (const mesh of [this.grooves!, this.prints!, this.craters!]) if (mesh.used > 0) mesh.clear();
  }

  private faint(alpha: number): number { return alpha * this.cover; }

  /** The ride log rolls along the road; its centre is at (s, lat). */
  log(s: number, lat: number): void { this.roll("log", s, lat, LOG_HALF, true); }

  /** Boulder `id` crosses the road at `s`; its centre is at `lat`. */
  boulder(id: number, s: number, lat: number): void { this.roll(`boulder-${id}`, s, lat, BOULDER_HALF, false); }

  /** A foot comes down at (s, lat): a print pressed into the ground with a lip pushed up behind it. */
  step(s: number, lat: number, speed: number): void {
    if (!this.mounted || !this.solid(s, lat)) return;
    const mesh = this.prints!, base = mesh.open(), { nu, nv } = PRINT, up = frameAt(s).up, tilt = (this.random() - 0.5) * 0.3;
    // A scuffed print about twice the boot (the chase camera sees it 3 to 8 m away): a dark pressed hollow and a pale lip of
    // earth pushed up behind it.
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const u = (i / (nu - 1)) * 2 - 1, v = (j / (nv - 1)) * 2 - 1, d = Math.hypot(u, v), lip = Math.exp(-(((d - 0.78) / 0.16) ** 2)) * (u < 0 ? 1 : 0.55);
      mesh.put(base + j * nu + i, s + u * PRINT_SIZE[0] - v * PRINT_SIZE[1] * tilt, lat + v * PRINT_SIZE[1] + u * PRINT_SIZE[0] * tilt, 0.014 + 0.07 * lip, up, 0.16 + 1.4 * lip, this.faint(1 - smooth(0.88, 1, d)));
    }
    this.throwEarth(s, lat, -1, 0, 1.3 + speed * 0.07, 1.9, 5, 0.3, 1.1);
  }

  /** The kid lands from `fall` m/s: a shallow crater and a ring of earth. */
  land(s: number, lat: number, fall: number): void {
    if (!this.mounted || !this.solid(s, lat)) return;
    const hard = Math.max(0.35, Math.min(1, fall / 14)), radius = 0.75 + 0.6 * hard, { rings, spokes } = CRATER, mesh = this.craters!, base = mesh.open(), up = frameAt(s).up, { random } = this;
    mesh.put(base, s, lat, 0.013, up, 0.5, this.faint(1));
    for (let k = 0; k < spokes; k++) {
      const a = (k / spokes) * Math.PI * 2, reach = radius * (0.8 + 0.45 * random());
      for (let r = 0; r < rings; r++) {
        const d = (r + 1) / rings, rim = Math.exp(-(((d - 0.66) / 0.14) ** 2));
        mesh.put(base + 1 + r * spokes + k, s + Math.cos(a) * reach * d, lat + Math.sin(a) * reach * d, 0.013 + 0.1 * hard * rim * (0.6 + 0.6 * random()), up, 0.5 + 0.7 * rim, this.faint(1 - smooth(0.82, 1, d)));
      }
    }
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; this.throwEarth(s, lat, Math.cos(a), Math.sin(a), 2.2 + 1.6 * hard, 2.4 + 1.6 * hard, 4, 0.5, 1.5); }
  }

  update(dt: number): void {
    if (!this.mounted) return;
    this.flush("track-grooves", this.grooves!);
    this.flush("track-prints", this.prints!);
    this.flush("track-craters", this.craters!);
    const step = Math.max(0, Math.min(0.05, dt));
    if (step === 0) return;
    if (this.clods.step(step, this.level)) this.handles.get("track-clods")?.setInstanceMatrices(this.clods.matrices, this.clods.capacity);
    if (this.dust.step(step)) {
      const node = this.handles.get("track-dust");
      node?.updateAttribute?.("position", { array: this.dust.positions, skipBoundsRefresh: true });
      node?.updateAttribute?.("normal", { array: this.dust.normals, skipBoundsRefresh: true });
    }
  }

  /** The course runs down -z, so a world z is a course distance; clods fall into gaps. */
  private readonly level = (_x: number, z: number): number => (isVoid(this.chapter, -z) ? -1e4 : at(-z, 0, 0.02)[1]);

  private solid(s: number, lat: number): boolean { return Math.abs(lat) < ROAD_HALF - 0.2 && !isVoid(this.chapter, s) && !this.chapter.waters.some((w) => s > w.start - 2 && s < w.end + 2); }

  /** Extends the groove of one roller. `along`: it moves down the road (the log), else across it (a boulder). */
  private roll(key: string, s: number, lat: number, half: number, along: boolean): void {
    if (!this.mounted) return;
    let groove = this.rolling.get(key);
    if (!groove) { this.rolling.set(key, { s, lat, edge: null, seed: this.random() * 100 }); return; }
    const moved = along ? s - groove.s : lat - groove.lat;
    if (Math.abs(moved) > 4 || moved < 0) { groove.s = s; groove.lat = lat; groove.edge = null; return; }
    if (moved < ROW) return;
    // A long frame lays several pieces.
    const pieces = Math.min(8, Math.floor(moved / ROW)), s0 = groove.s, lat0 = groove.lat;
    for (let k = 1; k <= pieces; k++) {
      const to = { s: s0 + (s - s0) * (k / pieces), lat: lat0 + (lat - lat0) * (k / pieces), seed: this.random() };
      const from = groove.edge ?? { s: groove.s, lat: groove.lat, seed: to.seed };
      const open = along ? this.solid(to.s, 0) && this.solid(from.s, 0) : this.solid(to.s, to.lat) && this.solid(from.s, from.lat);
      if (open) this.piece(from, to, half, along, groove.seed);
      groove.edge = open ? to : null;
      groove.s = to.s; groove.lat = to.lat;
    }
    groove = this.rolling.get(key)!;
    if (!groove.edge) return;
    for (const side of [-1, 1] as const) {
      if (along) this.throwEarth(s, Math.max(-ROAD_HALF, Math.min(ROAD_HALF, lat + side * half)), 0.45, side, 1.7, 2.3, 3, 0.55, 2);
      else this.throwEarth(s + side * half, lat, side, 0.4, 1.9, 2.6, 6, 0.55, 2);
    }
  }

  private piece(from: { s: number; lat: number; seed: number }, to: { s: number; lat: number; seed: number }, half: number, along: boolean, seed: number): void {
    const mesh = this.grooves!, base = mesh.open(), frame = frameAt(to.s), side: V3 = along ? frame.right : frame.forward, width = half * 1.2;
    for (const [row, edge] of [[0, from], [1, to]] as const) for (let i = 0; i < COLUMNS; i++) {
      const x = ACROSS[i]!, rough = 0.5 + 0.5 * Math.sin(edge.seed * 40 + i * 2.3 + seed), g = grooveProfile(x, rough);
      const e = 0.02, slope = (grooveProfile(x + e, rough).lift - grooveProfile(x - e, rough).lift) / (2 * e * width), l = Math.hypot(1, slope);
      const normal: V3 = [(frame.up[0] - side[0] * slope) / l, (frame.up[1] - side[1] * slope) / l, (frame.up[2] - side[2] * slope) / l];
      const s = along ? edge.s : edge.s + x * width, lat = along ? edge.lat + x * width : edge.lat;
      mesh.put(base + row * COLUMNS + i, s, lat, g.lift, normal, g.shade, Math.abs(lat) > ROAD_HALF ? 0 : along ? g.alpha : this.faint(g.alpha));
    }
  }

  /** Earth thrown from road place (s, lat) along (ds, dl) in road directions. */
  private throwEarth(s: number, lat: number, ds: number, dl: number, out: number, up: number, count: number, alpha: number, puff: number): void {
    const { random } = this, f = frameAt(s), p = at(s, lat, 0.12), scale = this.share * Math.min(1, this.clods.capacity / 200), l = Math.hypot(ds, dl) || 1;
    const dx = (f.forward[0] * ds + f.right[0] * dl) / l, dz = (f.forward[2] * ds + f.right[2] * dl) / l;
    for (let k = Math.ceil(count * scale); k > 0; k--) {
      const a = (random() - 0.5) * 1.6, c = Math.cos(a), n = Math.sin(a), v = out * (0.3 + 0.9 * random());
      this.clods.emit(p[0] + (random() - 0.5) * 0.3, p[1], p[2] + (random() - 0.5) * 0.3, (dx * c - dz * n) * v, up * (0.4 + 0.8 * random()), (dz * c + dx * n) * v, 0.05 + 0.15 * random() ** 2, 3 + 3 * random());
    }
    if (count > 0 && random() < 0.75 * scale) this.dust.emit(p[0], p[1] + 0.1, p[2], dx * out * 0.5, up * 0.25, dz * out * 0.5, puff * 0.35, puff * (0.8 + 0.5 * random()), 0.7 + 0.6 * random(), alpha);
  }

  private flush(id: TrackNode, mesh: MarkMesh): void {
    mesh.flush((first, end) => {
      const node = this.handles.get(id), offset = first;
      node?.updateAttribute?.("position", { array: mesh.positions.subarray(first * 3, end * 3), offset, skipBoundsRefresh: true });
      node?.updateAttribute?.("normal", { array: mesh.normals.subarray(first * 3, end * 3), offset, skipBoundsRefresh: true });
      node?.updateAttribute?.("uv", { array: mesh.uvs.subarray(first * 2, end * 2), offset, skipBoundsRefresh: true });
      node?.updateAttribute?.("color", { array: mesh.colors.subarray(first * 4, end * 4), offset, skipBoundsRefresh: true });
    });
  }
}
