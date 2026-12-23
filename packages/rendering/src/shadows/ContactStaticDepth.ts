/**
 * One draw for the unmoving part of the contact-shadow camera depth.
 *
 * The mask depth needs nothing but clip positions, yet a stage dressed with dozens of small props costs one draw each,
 * every frame. A participant that has not changed for `STILL_FRAMES` frames is copied, in world space, into a merged
 * position-only geometry; every later frame the copies are compared with their sources (same geometry and revisions,
 * matrices, instances, material) and the merged draw replaces the single ones while all of them still match. Anything
 * that differs, or leaves the scene, drops the merged geometry at once and the frame draws item by item.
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
/** Vertex limits: one participant, and the merged geometry. A larger mesh is one draw anyway. */
const MAX_ITEM_VERTICES = 6000, MAX_VERTICES = 48000;
const MAX_INSTANCES = 128;
/** Longest wait between two builds of a scene whose copies keep changing. */
const MAX_WAIT_FRAMES = 960;

type Bounds = NonNullable<ReturnType<typeof itemWorldBounds>>;

export interface ContactStaticTrack {
  readonly geometry: Geometry;
  readonly material: RenderItem["material"];
  readonly positionRevision: number;
  readonly indexRevision: number;
  readonly matrix: Float64Array;
  readonly instances: Float32Array | null;
  /** Consecutive frames it has been seen unchanged. */
  still: number;
  readonly bounds: Bounds | null;
  /** Frame this participant was last seen in, was proven to belong in the mask depth, or was left out as irrelevant. */
  seen: number;
  proven: number;
  skipped: number;
  /** The build that holds a copy. */
  member: number;
}

const IDENTITY = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

function baseMaterial(item: RenderItem) {
  return item.material instanceof MaterialInstance ? item.material.baseMaterial : item.material;
}

/** Cheap shape test: what a merged copy can stand in for. The caller has proven depth state, coverage and deformation. */
function mergeable(item: RenderItem): boolean {
  const geometry = item.geometry;
  if (item.skinning || item.morphTargets !== undefined || item.morphWeights !== undefined || item.gpuStreams || item.drawRange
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
  private merged: { readonly geometry: Geometry; readonly item: RenderItem }[] = [];
  private nextBuild = 0;
  private wait = CONTACT_STATIC_STILL_FRAMES;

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
    if (!geometry || item.skinning || item.morphTargets !== undefined || !geometry.vertexBuffer?.format.hasAttribute("position")) return undefined;
    const instances = item.instanceTransforms ?? null;
    if (instances !== null && instances.length / 16 > MAX_INSTANCES) return undefined;
    const nth = this.counts.get(geometry) ?? 0;
    this.counts.set(geometry, nth + 1);
    let list = this.tracks.get(geometry);
    if (!list) this.tracks.set(geometry, list = []);
    const matrix = item.modelMatrix ?? IDENTITY;
    const positionRevision = geometry.getAttributeBuffer("position").revision, indexRevision = geometry.indexBuffer?.revision ?? -1;
    let free = -1;
    for (let i = 0; i < list.length; i += 1) {
      const at = (nth + i) % list.length, entry = list[at]!;
      if (entry.seen === this.frame) continue;
      if (entry.material === item.material && entry.positionRevision === positionRevision && entry.indexRevision === indexRevision && sameValues(entry.matrix, matrix)
        && (instances === null ? entry.instances === null : entry.instances !== null && sameValues(entry.instances, instances))) {
        entry.still = entry.seen === this.frame - 1 ? entry.still + 1 : 0;
        entry.seen = this.frame;
        return entry;
      }
      if (free < 0 && entry.member !== this.build && entry.seen < this.frame - 1) free = at;
    }
    const entry: ContactStaticTrack = {
      geometry, material: item.material, positionRevision, indexRevision, matrix: Float64Array.from(matrix),
      instances: instances ? Float32Array.from(instances) : null, still: 0, bounds: itemWorldBounds(item), seen: this.frame, proven: 0, skipped: 0, member: -1
    };
    if (free < 0) list.push(entry); else list[free] = entry;
    return entry;
  }

  /** The participant was left out of the depth because nothing in this frame's mask can depend on it. */
  skip(entry: ContactStaticTrack | undefined): void { if (entry) entry.skipped = this.frame; }

  /**
   * `items` with the merged draws in place of the copied participants. `outOfView` answers for a copied participant the
   * renderer did not hand over this frame (its frustum culling): only one that cannot reach the screen may be missing.
   */
  resolve(items: readonly RenderItem[], entries: readonly (ContactStaticTrack | undefined)[], outOfView: (bounds: Bounds) => boolean): readonly RenderItem[] {
    for (const entry of entries) if (entry) entry.proven = this.frame;
    if (this.merged.length > 0 && !this.members.every((entry) => entry.seen === this.frame
      ? entry.proven === this.frame || entry.skipped === this.frame : entry.bounds !== null && outOfView(entry.bounds))) {
      this.release();
      this.wait = Math.min(MAX_WAIT_FRAMES, this.wait * 2);
      this.nextBuild = this.frame + this.wait;
    }
    if (this.frame >= this.nextBuild && this.frame % 8 === 0) this.rebuild(items, entries);
    if (this.merged.length === 0) return items;
    const out: RenderItem[] = this.merged.map(({ item }) => item);
    for (let i = 0; i < items.length; i += 1) if (entries[i]?.member !== this.build) out.push(items[i]!);
    return out;
  }

  private rebuild(items: readonly RenderItem[], entries: readonly (ContactStaticTrack | undefined)[]): void {
    let fresh = 0;
    for (let i = 0; i < items.length; i += 1) {
      const entry = entries[i];
      if (entry && entry.member !== this.build && entry.still >= CONTACT_STATIC_STILL_FRAMES && mergeable(items[i]!)) fresh += 1;
    }
    if (fresh < CONTACT_STATIC_MIN_ITEMS) return;
    this.release();
    this.nextBuild = this.frame + this.wait;
    // Two-sided surfaces keep both faces; every other one is wound so that its drawn face is the front.
    const groups = { back: { positions: [] as number[], indices: [] as number[] }, none: { positions: [] as number[], indices: [] as number[] } };
    let vertices = 0;
    const build = this.build + 1;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i]!, entry = entries[i];
      if (!entry || !(entry.still >= CONTACT_STATIC_STILL_FRAMES) || !mergeable(item)) continue;
      const transforms = item.instanceTransforms, count = transforms ? transforms.length / 16 : 1;
      if (vertices + item.geometry.getAttributeBuffer("position").vertexCount * count > MAX_VERTICES) continue;
      const mesh = readCasterMesh(item, null, this, this.frame);
      if (!mesh) continue;
      vertices += mesh.vertexCount * count;
      const state = baseMaterial(item)?.renderState, cull = state?.cullMode ?? "back";
      const group = cull === "none" ? groups.none : groups.back;
      for (let n = 0; n < count; n += 1) {
        const world = transforms ? multiplyInto(entry.matrix, transforms, n * 16) : entry.matrix;
        const base = group.positions.length / 3, p = mesh.positions;
        for (let v = 0; v < p.length; v += 3) {
          const x = p[v]!, y = p[v + 1]!, z = p[v + 2]!;
          group.positions.push(world[0]! * x + world[4]! * y + world[8]! * z + world[12]!, world[1]! * x + world[5]! * y + world[9]! * z + world[13]!,
            world[2]! * x + world[6]! * y + world[10]! * z + world[14]!);
        }
        const flip = (determinant(world) < 0) !== (state?.frontFace === "cw") !== (cull === "front");
        const a = mesh.indices;
        for (let t = 0; t < a.length; t += 3) group.indices.push(base + a[t]!, base + a[t + (flip ? 2 : 1)]!, base + a[t + (flip ? 1 : 2)]!);
      }
      entry.member = build;
      this.members.push(entry);
    }
    this.build = build;
    for (const [cullMode, { positions, indices }] of Object.entries(groups) as ["back" | "none", (typeof groups)["back"]][]) {
      if (indices.length === 0) continue;
      const vertices = new VertexBuffer(VertexFormat.P3, positions.length / 3);
      vertices.floats.set(positions);
      const geometry = new Geometry(vertices, new IndexBuffer(Uint32Array.from(indices), positions.length / 3));
      this.merged.push({ geometry, item: { label: `contact-static-${cullMode}`, geometry, material: new UnlitMaterial({ name: `contact-static-${cullMode}`, color: [1, 1, 1, 1], renderState: { cullMode } }) } });
    }
  }

  private release(): void {
    for (const { geometry } of this.merged) geometry.dispose();
    this.merged = [];
    this.members = [];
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
