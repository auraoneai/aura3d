/**
 * One draw for the unmoving part of the contact-shadow camera depth.
 *
 * The mask depth needs nothing but clip positions, yet a stage dressed with dozens of small props costs one draw each,
 * every frame. A participant that has not changed for `STILL_FRAMES` frames is copied, in world space, into a merged
 * position-only geometry; every later frame the copies are compared with their sources (same geometry and revisions,
 * matrices, instances, material) and the merged draw replaces the single ones that still match. A copy whose source
 * differs, or has left the scene, is taken out in that very frame, and a source that is there again draws on its own.
 */
import type { RenderItem } from "../contracts/renderItem";
import { Geometry } from "../Geometry";
import { IndexBuffer } from "../IndexBuffer";
import { MaterialInstance } from "../MaterialInstance";
import { UnlitMaterial } from "../UnlitMaterial";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";
import { customDepthShaderKeyOf } from "../DepthPass";
import { itemWorldBounds } from "./DirectionalCascadeFitter";
import { readCasterMesh } from "./RayTracedGeometry";

/** Frames a participant must stay unchanged before it is copied. */
export const CONTACT_STATIC_STILL_FRAMES = 30;
/** Fewer copies than this are not worth a merged geometry. */
export const CONTACT_STATIC_MIN_ITEMS = 6;
/** Vertex limits: one participant (with its instances), and the merged geometry. */
const MAX_ITEM_VERTICES = 60000, MAX_VERTICES = 160000;
/** Vertices copied per frame: a build is spread over frames so that it never costs a visible hitch. */
const COPY_VERTICES_PER_FRAME = 8000;
/** A few late participants are not worth a build at once, only after this many frames. */
const LATE_FRAMES = 240;
/** Frames between two full proofs that an unchanged participant is still plain engine data (texture objects wait 60). */
const PROOF_FRAMES = 30;
const MAX_INSTANCES = 128;
/** One face-culling group of a build. */
interface Copy { readonly positions: Float32Array; readonly indices: Uint32Array; vertices: number; count: number }
interface Pending {
  readonly entries: readonly ContactStaticTrack[];
  readonly items: readonly RenderItem[];
  next: number;
  /** First vertex of each finished copy in its group. */
  readonly first: number[];
  readonly groups: { readonly back: Copy; readonly none: Copy };
}

/** A geometry whose copies had to be withdrawn must stay still twice as long each time, up to this many doublings. */
const MAX_DOUBLINGS = 6;

type Bounds = NonNullable<ReturnType<typeof itemWorldBounds>>;

export interface ContactStaticTrack {
  readonly geometry: Geometry;
  readonly material: RenderItem["material"];
  readonly cullMode: "none" | "back" | "front";
  readonly frontFace: "ccw" | "cw" | undefined;
  readonly positionRevision: number;
  readonly indexRevision: number;
  readonly matrix: Float64Array;
  readonly instances: Float32Array | null;
  /** Consecutive frames it has been seen unchanged. */
  still: number;
  readonly bounds: Bounds | null;
  readonly vertices: number;
  /** Frame this participant was last seen in, was proven to belong in the mask depth, or was left out as irrelevant. */
  seen: number;
  proven: number;
  skipped: number;
  /** Frame of the last full proof, 0 before the first. */
  checked: number;
  /** The build that holds a copy. */
  member: number;
  /** First vertex of the copy in its group. */
  first: number;
}

const IDENTITY = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function baseMaterial(item: RenderItem) {
  return item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
}

function current(entry: ContactStaticTrack): boolean {
  return entry.geometry.getAttributeBuffer("position").revision === entry.positionRevision && (entry.geometry.indexBuffer?.revision ?? -1) === entry.indexRevision;
}

/** Cheap shape test: what a merged copy can stand in for. The caller has proven depth state, coverage and deformation. */
function mergeable(item: RenderItem): boolean {
  const geometry = item.geometry;
  if (item.skinning || item.morphTargets !== undefined || item.morphWeights !== undefined
    || item.instanceAttributes?.length || geometry.topology !== "triangles" || customDepthShaderKeyOf(item.material) !== undefined
    || (item as { readonly multiDraw?: unknown }).multiDraw !== undefined) return false;
  const buffer = geometry.getAttributeBuffer("position");
  const count = item.instanceTransforms ? item.instanceTransforms.length / 16 : 1;
  return buffer.ownership !== "borrowed" && Number.isInteger(count) && buffer.vertexCount * count <= MAX_ITEM_VERTICES;
}

function sameValues(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

export class ContactStaticDepth {
  private readonly tracks = new WeakMap<Geometry, ContactStaticTrack[]>();
  private readonly counts = new Map<Geometry, number>();
  private frame = 0;
  private build = 0;
  private members: ContactStaticTrack[] = [];
  private merged: { readonly cullMode: "back" | "none"; readonly geometry: Geometry; readonly item: RenderItem }[] = [];
  private builtAt = 0;
  private staggered = 0;
  private nextPlan = 0;
  private readonly moves = new WeakMap<Geometry, number>();
  private pending: Pending | undefined;

  /** Start a frame; `track` every participant of it before `resolve`. */
  begin(): void {
    this.frame += 1;
    this.counts.clear();
  }

  /**
   * Follow one participant. Renderers hand out new item objects every frame and drop off-screen ones, so a participant is
   * known by its values: the same geometry, material and transforms as last frame.
   */
  track(item: RenderItem): ContactStaticTrack | undefined {
    const geometry = item.geometry;
    if (!geometry || item.skinning || item.morphTargets !== undefined || item.drawRange || item.gpuStreams
      || !geometry.vertexBuffer?.format.hasAttribute("position")) return undefined;
    const instances = item.instanceTransforms ?? null;
    if (instances !== null && instances.length / 16 > MAX_INSTANCES) return undefined;
    const nth = this.counts.get(geometry) ?? 0;
    this.counts.set(geometry, nth + 1);
    let list = this.tracks.get(geometry);
    if (!list) this.tracks.set(geometry, list = []);
    const matrix = item.modelMatrix ?? IDENTITY, state = baseMaterial(item)?.renderState, cullMode = state?.cullMode ?? "back", frontFace = state?.frontFace;
    const positionRevision = geometry.getAttributeBuffer("position").revision, indexRevision = geometry.indexBuffer?.revision ?? -1;
    let free = -1;
    for (let i = 0; i < list.length; i += 1) {
      const at = (nth + i) % list.length, entry = list[at]!;
      if (entry.seen === this.frame) continue;
      if (entry.material === item.material && entry.cullMode === cullMode && entry.frontFace === frontFace && entry.positionRevision === positionRevision && entry.indexRevision === indexRevision && sameValues(entry.matrix, matrix)
        && (instances === null ? entry.instances === null : entry.instances !== null && sameValues(entry.instances, instances))) {
        entry.still = entry.seen === this.frame - 1 ? entry.still + 1 : 0;
        entry.seen = this.frame;
        return entry;
      }
      if (free < 0 && entry.member !== this.build && entry.seen < this.frame - 1) free = at;
    }
    const entry: ContactStaticTrack = {
      geometry, material: item.material, cullMode, frontFace, positionRevision, indexRevision, matrix: Float64Array.from(matrix),
      instances: instances ? Float32Array.from(instances) : null, still: 0, bounds: itemWorldBounds(item), vertices: geometry.getAttributeBuffer("position").vertexCount, seen: this.frame, proven: 0, skipped: 0, checked: 0, member: -1, first: 0
    };
    if (free < 0) list.push(entry); else list[free] = entry;
    return entry;
  }

  /**
   * True when this participant is unchanged since its last full proof (same geometry, buffer revisions, material object and
   * transforms, compared in this frame) and that proof is younger than `PROOF_FRAMES`. The caller still checks its
   * material state every frame, and calls `proved` after a full proof that passed.
   */
  provenRecently(entry: ContactStaticTrack | undefined): boolean {
    return entry !== undefined && entry.checked > 0 && this.frame - entry.checked < PROOF_FRAMES;
  }

  /** The full proof of this participant passed. The first ones are spread out so that they do not all fall due together. */
  proved(entry: ContactStaticTrack | undefined): void {
    if (entry) entry.checked = Math.max(1, entry.checked === 0 ? this.frame - this.staggered++ % PROOF_FRAMES : this.frame);
  }

  /** The participant was left out of the depth because nothing in this frame's mask can depend on it. */
  skip(entry: ContactStaticTrack | undefined): void { if (entry) entry.skipped = this.frame; }

  /**
   * `items` with the merged draws in place of the copied participants. `outOfView` answers for a copied participant the
   * renderer did not hand over this frame (its frustum culling): only one that cannot reach the screen may be missing.
   */
  resolve(items: readonly RenderItem[], entries: readonly (ContactStaticTrack | undefined)[], outOfView: (bounds: Bounds) => boolean): readonly RenderItem[] {
    for (const entry of entries) if (entry) entry.proven = this.frame;
    for (const entry of this.members) {
      if (entry.member !== this.build || (entry.seen === this.frame ? entry.proven === this.frame || entry.skipped === this.frame
        : entry.bounds !== null && outOfView(entry.bounds))) continue;
      this.withdraw(entry);
    }
    if (this.pending) this.copy(this.pending);
    else if (this.frame >= this.nextPlan && this.frame % 8 === 0) this.plan(items, entries);
    if (this.merged.length === 0) return items;
    const out: RenderItem[] = this.merged.map(({ item }) => item);
    for (let i = 0; i < items.length; i += 1) if (entries[i]?.member !== this.build) out.push(items[i]!);
    return out;
  }

  /** Take one copy out: its vertices fall on one point, so it covers nothing; the other copies stay. */
  private withdraw(entry: ContactStaticTrack): void {
    const geometry = this.merged.find((part) => part.cullMode === (entry.cullMode === "none" ? "none" : "back"))!.geometry, vertices = geometry.vertexBuffer;
    const start = entry.first * 3, size = entry.vertices * (entry.instances ? entry.instances.length / 16 : 1) * 3;
    vertices.floats.fill(0, start, start + size);
    vertices.markUpdateRange(start * 4, size * 4);
    entry.member = -1;
    this.moved(entry);
  }

  private moved(entry: ContactStaticTrack): void {
    this.moves.set(entry.geometry, Math.min(MAX_DOUBLINGS, (this.moves.get(entry.geometry) ?? 0) + 1));
  }

  /** Choose what the next merged geometry holds. The current one stays in use until the new one is complete. */
  private plan(items: readonly RenderItem[], entries: readonly (ContactStaticTrack | undefined)[]): void {
    let fresh = 0, vertices = 0;
    const picked: number[] = [], counts = { back: [0, 0], none: [0, 0] } as Record<"back" | "none", [number, number]>;
    for (let i = 0; i < items.length; i += 1) {
      const entry = entries[i], item = items[i]!;
      if (!entry || entry.still < CONTACT_STATIC_STILL_FRAMES * 2 ** (this.moves.get(entry.geometry) ?? 0) || !mergeable(item)) continue;
      const geometry = item.geometry, instances = item.instanceTransforms ? item.instanceTransforms.length / 16 : 1;
      const size = geometry.getAttributeBuffer("position").vertexCount;
      if (vertices + size * instances > MAX_VERTICES) continue;
      vertices += size * instances;
      if (entry.member !== this.build) fresh += 1;
      picked.push(i);
      const group = counts[entry.cullMode === "none" ? "none" : "back"];
      group[0] += size * instances;
      group[1] += Math.floor((geometry.indexBuffer?.count ?? size) / 3) * 3 * instances;
    }
    if (fresh < CONTACT_STATIC_MIN_ITEMS && (fresh === 0 || picked.length < 2 || this.frame - this.builtAt < LATE_FRAMES)) return;
    const room = ([size, count]: [number, number]): Copy => ({ positions: new Float32Array(size * 3), indices: new Uint32Array(count), vertices: 0, count: 0 });
    this.pending = { entries: picked.map((i) => entries[i]!), items: picked.map((i) => items[i]!), next: 0, first: [], groups: { back: room(counts.back), none: room(counts.none) } };
  }

  private copy(pending: Pending): void {
    let budget = COPY_VERTICES_PER_FRAME;
    while (pending.next < pending.entries.length && budget > 0) {
      const entry = pending.entries[pending.next]!, item = pending.items[pending.next]!;
      // Its source moved, changed or left while the build was running: start over later.
      const mesh = entry.seen === this.frame && current(entry) ? readCasterMesh(item, null, this, this.frame) : null;
      if (!mesh) {
        this.pending = undefined;
        this.moved(entry);
        this.nextPlan = this.frame + CONTACT_STATIC_STILL_FRAMES;
        return;
      }
      const count = entry.instances ? entry.instances.length / 16 : 1, cull = entry.cullMode;
      const group = pending.groups[cull === "none" ? "none" : "back"], frontFace = entry.frontFace;
      const p = mesh.positions, a = mesh.indices;
      pending.first.push(group.vertices);
      for (let n = 0; n < count; n += 1) {
        const world = entry.instances ? multiplyInto(entry.matrix, entry.instances, n * 16) : entry.matrix;
        const base = group.vertices;
        for (let v = 0, out = base * 3; v < p.length; v += 3, out += 3) {
          const x = p[v]!, y = p[v + 1]!, z = p[v + 2]!;
          group.positions[out] = world[0]! * x + world[4]! * y + world[8]! * z + world[12]!;
          group.positions[out + 1] = world[1]! * x + world[5]! * y + world[9]! * z + world[13]!;
          group.positions[out + 2] = world[2]! * x + world[6]! * y + world[10]! * z + world[14]!;
        }
        group.vertices += mesh.vertexCount;
        // Two-sided surfaces keep both faces; every other one is wound so that its drawn face is the front.
        const flip = (determinant(world) < 0) !== (frontFace === "cw") !== (cull === "front");
        for (let t = 0; t < a.length; t += 3) {
          group.indices[group.count] = base + a[t]!;
          group.indices[group.count + 1] = base + a[t + (flip ? 2 : 1)]!;
          group.indices[group.count + 2] = base + a[t + (flip ? 1 : 2)]!;
          group.count += 3;
        }
      }
      budget -= mesh.vertexCount * count;
      pending.next += 1;
    }
    if (pending.next === pending.entries.length) this.finish(pending);
  }

  private finish(pending: Pending): void {
    this.release();
    this.builtAt = this.frame;
    // Every source must match this very frame; `resolve` checks the following ones.
    if (!pending.entries.every((entry) => entry.seen === this.frame && entry.proven === this.frame && current(entry))) return;
    this.members = [...pending.entries];
    this.members.forEach((entry, slot) => { entry.member = this.build; entry.first = pending.first[slot]!; });
    for (const cullMode of ["back", "none"] as const) {
      const { positions, indices } = pending.groups[cullMode];
      if (indices.length === 0) continue;
      const vertices = new VertexBuffer(VertexFormat.P3, positions.length / 3);
      vertices.floats.set(positions);
      const geometry = new Geometry(vertices, new IndexBuffer(indices, positions.length / 3));
      this.merged.push({ cullMode, geometry, item: { label: `contact-static-${cullMode}`, geometry, material: new UnlitMaterial({ name: `contact-static-${cullMode}`, color: [1, 1, 1, 1], renderState: { cullMode } }) } });
    }
  }

  private release(): void {
    for (const { geometry } of this.merged) geometry.dispose();
    this.merged = [];
    this.members = [];
    this.pending = undefined;
    this.build += 1;
  }

  dispose(): void { this.release(); }
}

function determinant(m: ArrayLike<number>): number {
  return m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!) - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!) + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!);
}

function multiplyInto(a: ArrayLike<number>, b: ArrayLike<number>, offset: number): Float64Array {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) {
    out[c * 4 + r] = a[r]! * b[offset + c * 4]! + a[4 + r]! * b[offset + c * 4 + 1]! + a[8 + r]! * b[offset + c * 4 + 2]! + a[12 + r]! * b[offset + c * 4 + 3]!;
  }
  return out;
}
