/**
 * Virtual shadow maps for the sun (`shadows.vsm`): a camera-centred clipmap whose levels are rendered page by page.
 *
 * Level `l` is a square of `E_l = level0ExtentMeters * levelScaleFactor^l` metres across the sun, centred on the camera
 * and snapped to whole pages in sun space, drawn into `mapSize` texels (one cascade slot per level, so the WebGL2 and
 * WebGPU forward receivers sample it exactly like a cascade; see `vsmLevelLayout` for how up to eight levels share four
 * textures). A level has `P = mapSize / pageTexels` pages
 * per axis. Each frame the planner:
 *  1. marks the pages a visible receiver can sample: the receiver's light-space footprint intersected with the camera
 *     frustum slice the level serves (`needed`);
 *  2. invalidates pages a changed caster overlaps (its old and new footprint), and the whole level when it re-centres
 *     (the eye drifted more than `VSM_ORIGIN_SLACK_PAGES` pages), the sun turns or the light-space depth range moves;
 *  3. returns, per level, the scissor rectangles covering pages that are needed and not valid. Only those are cleared
 *     and redrawn; every other page keeps last frame's depth.
 *
 * Pure planning (no device): `ShadowSystem` owns the targets and draws the rectangles.
 */

import type { RenderItem } from "../contracts/renderItem";
import type { VirtualShadowClipmapConfig } from "../contracts/shadows";
import { cameraDepthOf, itemWorldBounds, standardViewProjection, type CascadeFitterCamera, type DirectionalCascadeFit } from "./DirectionalCascadeFitter";

/**
 * Most clipmap levels the renderer draws and samples: every level `shadows.vsm({ levels })` accepts (its validated range is
 * 1..8). Each level is one cascade slot of the shared WebGL2 and WebGPU receivers (one split / normal / radius lane and
 * one matrix). Up to `VSM_MAX_UNPACKED_LEVELS` levels each own a `mapSize` texture; five to eight levels pack two levels
 * per texture (`vsmLevelLayout`), so the generated WebGPU program never binds more than four sun shadow textures and
 * stays inside the 16 sampled textures per stage the default `maxSampledTexturesPerShaderStage` guarantees.
 */
export const VSM_MAX_SAMPLED_LEVELS = 8;
/** Levels up to which each level owns its own square map (the classic four-cascade layout, byte-identical receivers). */
export const VSM_MAX_UNPACKED_LEVELS = 4;

/** Where level `level` of a `count`-level clipmap lives. */
export interface VsmLevelSlot {
  /** Cascade texture index (`u_shadowMapTexture`, `u_csmMap1..3`). */
  readonly target: number;
  /** Packed layouts only: 0 = left half, 1 = right half of the `2 * mapSize` wide target. */
  readonly half?: 0 | 1;
}

/**
 * Texture layout of a `count`-level clipmap. With `count <= 4` level `l` renders into its own square target `l`. With
 * `count` 5..8 the targets are twice as wide as tall (`2 * mapSize` x `mapSize`): level `2k` fills the left half and level
 * `2k + 1` the right half of target `k`. Level matrices stay level-local (uv 0..1 over the level); the receivers map uv
 * into the level's half and clamp every tap to it, so filters never read a neighbouring level.
 */
export function vsmLevelLayout(count: number): { readonly packed: boolean; readonly targets: number; readonly slots: readonly VsmLevelSlot[] } {
  const levels = Math.max(1, Math.min(VSM_MAX_SAMPLED_LEVELS, Math.floor(count)));
  const packed = levels > VSM_MAX_UNPACKED_LEVELS;
  return {
    packed,
    targets: packed ? Math.ceil(levels / 2) : levels,
    slots: Array.from({ length: levels }, (_, l): VsmLevelSlot => packed ? { target: l >> 1, half: (l & 1) as 0 | 1 } : { target: l })
  };
}

/**
 * Clip-space remap that draws a level-local view-projection into one half of a packed target: NDC x in [-1, 1] lands in
 * [-1, 0] (left half) or [0, 1] (right half). Geometry outside the level spills into the other half, so every packed
 * draw is scissored to its page rectangles (which lie inside the half).
 */
export function vsmPackedDrawViewProjection(drawViewProjection: ArrayLike<number>, half: 0 | 1): Float32Array {
  const offset = half === 0 ? -0.5 : 0.5;
  return multiply([0.5, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, offset, 0, 0, 1], drawViewProjection);
}
/** A level whose dirty pages split into more rectangles than this redraws their bounding rectangle instead. */
export const VSM_MAX_RECTS_PER_LEVEL = 8;
/** The same limit for a level drawn in one pass (`singlePass`): a rectangle then costs one clear, not a pass over its casters. */
export const VSM_MAX_SINGLE_PASS_RECTS = 32;
/** Pages the eye may drift from a level's origin before the level re-centres (and re-renders). */
export const VSM_ORIGIN_SLACK_PAGES = 2;

type Vec3 = readonly [number, number, number];
interface Basis { readonly right: Vec3; readonly up: Vec3; readonly forward: Vec3 }

export interface VirtualPageRect {
  /** Page-grid rectangle (inclusive start, exclusive end), in level-local page indices. */
  readonly px0: number; readonly py0: number; readonly px1: number; readonly py1: number;
  /** Scissor in map texels (same origin convention as the shadow atlas tiles). */
  readonly scissor: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** Clip-space matrix whose NDC square is exactly this rectangle (for caster culling). */
  readonly cullViewProjection: Float32Array;
}

export interface VirtualClipmapLevelPlan {
  readonly fit: DirectionalCascadeFit;
  readonly pagesPerAxis: number;
  readonly neededPages: number;
  readonly cachedPages: number;
  readonly rects: readonly VirtualPageRect[];
  /**
   * The rectangles can be cleared first and every caster that reaches one drawn once over them all. A caster also covers
   * pages outside the rectangles, so this needs each of those to hold its current depth already: no page of the level
   * waits for a refresh and no caster sways between its refresh frames.
   */
  readonly singlePass?: boolean;
  /** Texture and (packed layouts) half the level renders into; see `vsmLevelLayout`. */
  readonly slot: VsmLevelSlot;
  /** Pages the rectangles redraw (can exceed the dirty needed pages when rectangles were merged). */
  readonly renderedPages: number;
  /** True when the whole level was invalidated this frame (first frame, scroll, sun turn, depth range, new target). */
  readonly invalidated: boolean;
}

export interface VirtualClipmapFrame {
  readonly levels: readonly VirtualClipmapLevelPlan[];
  readonly requestedLevels: number;
  readonly pageTexels: number;
  /** True when the levels pack two per texture (5..8 levels, `vsmLevelLayout`). */
  readonly packed: boolean;
  /** Set by `planFixed`: one level over the sun's fixed `shadow.fit` box. */
  readonly fixedFit?: boolean;
}

export interface VirtualClipmapFrameInput {
  readonly camera: CascadeFitterCamera;
  readonly eye: Vec3;
  readonly lightDirection: Vec3;
  readonly mapSize: number;
  readonly casters: readonly RenderItem[];
  /** Visible receivers; absent means every page of each level's frustum slice is needed. */
  readonly receivers?: readonly RenderItem[];
  /**
   * True for a receiver that samples ONE level over its whole surface (a custom shader with the single-map lookup)
   * instead of choosing a level per fragment. It needs that level's pages wherever it is in view, not only inside the
   * level's depth slice: an undrawn page reads as solid shadow.
   */
  readonly singleLevelReceiver?: (item: RenderItem) => boolean;
  /** Cap on levels (runtime governor / cascade budget). */
  readonly maxLevels?: number;
  /** Identity of each level's render target (two packed levels share one); a new target invalidates the level. */
  readonly targets?: readonly (object | null | undefined)[];
}

interface LevelState {
  originX: number; originY: number; zLo: number; zHi: number;
  pages: number; direction: Vec3; target: object | null | undefined;
  valid: Uint8Array;
  /** Drawn pages whose content moved; redrawn on the level's refresh frame (`vsmRefreshPeriod`). */
  stale?: Uint8Array;
}

/**
 * Frames between two redraws of moving casters in a level. The two finest levels hold everything near the camera and
 * follow every frame; a coarse level covers hundreds of metres with metre-sized texels, where a caster crosses less than
 * a texel or two in the wait. Pages that were never drawn never wait.
 */
export function vsmRefreshPeriod(level: number): number {
  return level < 2 ? 1 : Math.min(8, 2 ** (level - 1));
}

interface CasterSnapshot {
  readonly geometry: unknown; readonly revision: unknown; readonly castShadow: unknown;
  /** Model matrix, then geometry matrix, when the item has them. */
  readonly matrices: Float64Array;
  readonly instances: number | undefined; readonly instanceCount: number | undefined; readonly instancesHash: number;
  readonly bounds: { min: Vec3; max: Vec3 } | null; readonly dynamic: boolean;
  /** World diagonal of `bounds` (casters below a level's draw threshold are not in it). */
  readonly diagonal: number;
  /** A custom shader moves its vertices with `u_time` (leaves, flags): redrawn every `SWAY_REFRESH_FRAMES`. */
  readonly sways: boolean;
}
const SWAY_REFRESH_FRAMES = 4;

function normalize(v: Vec3): Vec3 { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
function cross(a: Vec3, b: Vec3): Vec3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function dot(a: Vec3, b: Vec3): number { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

/** Same basis as `DirectionalCascadeFitter` (forward = direction of travel), so receivers decode depth identically. */
function lightBasis(direction: Vec3): Basis {
  const forward = normalize(direction);
  const ref: Vec3 = Math.abs(forward[1]) > 0.999 ? [1, 0, 0] : [0, 1, 0];
  const right = normalize(cross(forward, ref));
  return { right, up: cross(right, forward), forward };
}

function multiply(a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) {
    out[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
  }
  return out;
}

function invert(m: ArrayLike<number>): Float32Array | null {
  const a = Array.from(m);
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = a as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-14) return null;
  const id = 1 / det;
  return new Float32Array([
    (a11 * b11 - a12 * b10 + a13 * b09) * id, (a02 * b10 - a01 * b11 - a03 * b09) * id, (a31 * b05 - a32 * b04 + a33 * b03) * id, (a22 * b04 - a21 * b05 - a23 * b03) * id,
    (a12 * b08 - a10 * b11 - a13 * b07) * id, (a00 * b11 - a02 * b08 + a03 * b07) * id, (a32 * b02 - a30 * b05 - a33 * b01) * id, (a20 * b05 - a22 * b02 + a23 * b01) * id,
    (a10 * b10 - a11 * b08 + a13 * b06) * id, (a01 * b08 - a00 * b10 - a03 * b06) * id, (a30 * b04 - a31 * b02 + a33 * b00) * id, (a21 * b02 - a20 * b04 - a23 * b00) * id,
    (a11 * b07 - a10 * b09 - a12 * b06) * id, (a00 * b09 - a01 * b07 + a02 * b06) * id, (a31 * b01 - a30 * b03 - a32 * b00) * id, (a20 * b03 - a21 * b01 + a22 * b00) * id
  ]);
}

function unproject(inv: Float32Array, x: number, y: number, z: number): Vec3 {
  const w = inv[3]! * x + inv[7]! * y + inv[11]! * z + inv[15]!;
  const iw = Math.abs(w) > 1e-12 ? 1 / w : 1e12;
  return [(inv[0]! * x + inv[4]! * y + inv[8]! * z + inv[12]!) * iw, (inv[1]! * x + inv[5]! * y + inv[9]! * z + inv[13]!) * iw, (inv[2]! * x + inv[6]! * y + inv[10]! * z + inv[14]!) * iw];
}

/** Light-space AABB of a world AABB. */
function lightBox(b: { min: Vec3; max: Vec3 }, basis: Basis): { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number } {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let c = 0; c < 8; c += 1) {
    const p: Vec3 = [c & 1 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 4 ? b.max[2] : b.min[2]];
    const x = dot(p, basis.right), y = dot(p, basis.up), z = dot(p, basis.forward);
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  return { x0, x1, y0, y1, z0, z1 };
}

/** True when a world AABB is entirely outside one clip plane of `vp`. */
function outsideFrustum(b: { min: Vec3; max: Vec3 }, vp: ArrayLike<number>): boolean {
  let left = 0, right = 0, below = 0, above = 0, behind = 0;
  for (let c = 0; c < 8; c += 1) {
    const x = c & 1 ? b.max[0] : b.min[0], y = c & 2 ? b.max[1] : b.min[1], z = c & 4 ? b.max[2] : b.min[2];
    const cx = vp[0]! * x + vp[4]! * y + vp[8]! * z + vp[12]!;
    const cy = vp[1]! * x + vp[5]! * y + vp[9]! * z + vp[13]!;
    const cw = vp[3]! * x + vp[7]! * y + vp[11]! * z + vp[15]!;
    if (cw <= 0) { behind += 1; continue; }
    if (cx < -cw) left += 1; else if (cx > cw) right += 1;
    if (cy < -cw) below += 1; else if (cy > cw) above += 1;
  }
  return behind === 8 || left === 8 || right === 8 || below === 8 || above === 8;
}

const SHADOW_UV_BIAS = [0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1];

const hashViews = new WeakMap<object, Int32Array>();

/** Content hash of instance matrices: apps move instances in place, so neither the array's identity nor its length says it moved. */
function transformsHash(transforms: ArrayLike<number>): number {
  let hash = -2128831035;
  if (transforms instanceof Float32Array) {
    let bits = hashViews.get(transforms);
    if (!bits) hashViews.set(transforms, bits = new Int32Array(transforms.buffer, transforms.byteOffset, transforms.length));
    for (let i = 0; i < bits.length; i += 1) hash = Math.imul(hash ^ bits[i]!, 16777619);
  } else for (let i = 0; i < transforms.length; i += 1) hash = Math.imul(hash ^ Math.round(transforms[i]! * 65536), 16777619);
  return hash;
}

/**
 * Follows casters between frames. A renderer hands out new item objects for the same surface (temporal effects copy every
 * item each frame), so a caster is the n-th one drawn with its geometry; its snapshot then says whether it changed. When
 * equal geometries come and go the count shifts, and both the old and the new footprint are redrawn.
 */
class CasterTracker {
  private snapshots = new Map<unknown, CasterSnapshot[]>();
  private next = new Map<unknown, CasterSnapshot[]>();

  /** Record this frame's caster and return the snapshot it had last frame. */
  advance(item: RenderItem, snapshot: CasterSnapshot): CasterSnapshot | undefined {
    let list = this.next.get(item.geometry);
    if (!list) this.next.set(item.geometry, list = []);
    list.push(snapshot);
    return this.snapshots.get(item.geometry)?.[list.length - 1];
  }

  /** End the frame: the casters of the last frame that were not seen again. */
  finish(): CasterSnapshot[] {
    const removed: CasterSnapshot[] = [];
    for (const [geometry, list] of this.snapshots) removed.push(...list.slice(this.next.get(geometry)?.length ?? 0));
    this.snapshots = this.next;
    this.next = new Map();
    return removed;
  }

  clear(): void { this.snapshots.clear(); this.next.clear(); }
}

const swayingShaders = new WeakMap<object, boolean>();

function sways(item: RenderItem): boolean {
  const material = item.material as { readonly baseMaterial?: object; readonly sources?: object } | undefined;
  const sources = ((material?.baseMaterial ?? material) as { readonly sources?: { readonly glsl?: { readonly vertex?: string } } } | undefined)?.sources;
  if (!sources) return false;
  let value = swayingShaders.get(sources);
  if (value === undefined) swayingShaders.set(sources, value = /void\s+main[\s\S]*\bu_time\b/.test(sources.glsl?.vertex ?? ""));
  return value;
}

/** Caster identity for page invalidation; `dynamic` casters invalidate their pages every frame. */
function casterSnapshot(item: RenderItem): CasterSnapshot {
  const geometry = item.geometry;
  let revision: unknown;
  try { revision = geometry?.getAttributeBuffer?.("position")?.revision; } catch { revision = undefined; }
  const dynamic = Boolean(item.skinning || item.morphTargets?.length || item.morphWeights?.length || item.onBeforeShadow
    || item.onBeforeRender || revision === undefined);
  const model = item.modelMatrix, inner = item.geometryMatrix;
  const matrices = new Float64Array((model?.length ?? 0) + (inner?.length ?? 0));
  if (model) matrices.set(model);
  if (inner) matrices.set(inner, model?.length ?? 0);
  const bounds = itemWorldBounds(item);
  return {
    geometry, revision, castShadow: item.castShadow, matrices,
    instances: item.instanceTransforms?.length, instanceCount: item.instanceCount,
    instancesHash: item.instanceTransforms ? transformsHash(item.instanceTransforms) : 0,
    bounds,
    diagonal: bounds ? Math.hypot(bounds.max[0] - bounds.min[0], bounds.max[1] - bounds.min[1], bounds.max[2] - bounds.min[2]) : Infinity,
    dynamic,
    sways: sways(item)
  };
}

function sameCaster(a: CasterSnapshot, b: CasterSnapshot): boolean {
  if (a.geometry !== b.geometry || a.revision !== b.revision || a.castShadow !== b.castShadow || a.instances !== b.instances
    || a.instanceCount !== b.instanceCount || a.instancesHash !== b.instancesHash || a.matrices.length !== b.matrices.length) return false;
  for (let i = 0; i < a.matrices.length; i += 1) if (a.matrices[i] !== b.matrices[i]) return false;
  return true;
}

/**
 * Persistent page state for one shadow system. `plan` is called once per frame with the frame's camera, sun, casters
 * and receivers; it returns the level fits (cascade-compatible) and the page rectangles to redraw.
 */
export class VirtualShadowClipmap {
  private levels: LevelState[] = [];
  private casters = new CasterTracker();
  /** `planFixed`: the fit the cached pages were drawn with. */
  private fixedKey: number[] | null = null;
  private frame = 0;
  private lastStats: { neededPages: number; renderedPages: number; cachedPages: number; levels: number } = { neededPages: 0, renderedPages: 0, cachedPages: 0, levels: 0 };

  constructor(readonly config: VirtualShadowClipmapConfig) {}

  reset(): void {
    this.levels = [];
    this.fixedKey = null;
    this.casters.clear();
  }

  /** Last frame's page counts (diagnostics). */
  stats(): { readonly neededPages: number; readonly renderedPages: number; readonly cachedPages: number; readonly levels: number } {
    return this.lastStats;
  }

  /** World extent of level `l`. */
  levelExtent(level: number): number {
    return this.config.level0ExtentMeters * Math.pow(this.config.levelScaleFactor, level);
  }

  plan(input: VirtualClipmapFrameInput): VirtualClipmapFrame {
    this.frame += 1;
    const count = Math.max(1, Math.min(VSM_MAX_SAMPLED_LEVELS, Math.floor(this.config.levels), input.maxLevels ?? VSM_MAX_SAMPLED_LEVELS));
    const layout = vsmLevelLayout(count);
    const pagesPerAxis = Math.max(4, Math.floor(input.mapSize / this.config.pageTexels));
    const pageTexels = input.mapSize / pagesPerAxis;
    const basis = lightBasis(input.lightDirection);
    const vp = standardViewProjection(input.camera.viewProjectionMatrix, cameraDepthOf(input.camera));
    const inv = invert(vp);
    // Lateral factor: euclidean distance / view depth at the frustum's widest corner, so a view-depth split keeps the
    // whole frustum slice inside the level's inscribed circle (the square is centred on the eye).
    let lateral = 1.5;
    const near = Math.max(1e-3, input.camera.near ?? 0.1);
    if (inv) {
      const forwardPoint = unproject(inv, 0, 0, 1);
      const viewAxis = normalize([forwardPoint[0] - input.eye[0], forwardPoint[1] - input.eye[1], forwardPoint[2] - input.eye[2]]);
      lateral = 1;
      for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
        const corner = unproject(inv, x, y, 1);
        const d: Vec3 = [corner[0] - input.eye[0], corner[1] - input.eye[1], corner[2] - input.eye[2]];
        const depth = dot(d, viewAxis);
        if (depth > 1e-6) lateral = Math.max(lateral, Math.hypot(d[0], d[1], d[2]) / depth);
      }
      if (!Number.isFinite(lateral)) lateral = 1.5;
    }
    const casterBoxes: ReturnType<typeof lightBox>[] = [];
    // Old and new footprints of the casters that changed, were added or went away, with their world diagonal.
    const moved: { readonly box: ReturnType<typeof lightBox>; readonly diagonal: number }[] = [];
    // Most casters are receivers too: their bounds are worked out once.
    const known = new Map<RenderItem, { readonly bounds: { min: Vec3; max: Vec3 }; readonly box: ReturnType<typeof lightBox> }>();
    const swayFrame = this.frame % SWAY_REFRESH_FRAMES === 0;
    let swaying = false;
    for (const caster of input.casters) {
      const snapshot = casterSnapshot(caster);
      const previous = this.casters.advance(caster, snapshot);
      const changed = !previous || snapshot.dynamic || (snapshot.sways && swayFrame) || !sameCaster(previous, snapshot);
      if (snapshot.sways && !changed) swaying = true;
      const box = snapshot.bounds ? lightBox(snapshot.bounds, basis)
        : changed ? { x0: -Infinity, x1: Infinity, y0: -Infinity, y1: Infinity, z0: -Infinity, z1: Infinity } : undefined;
      if (!box) continue;
      casterBoxes.push(box);
      if (snapshot.bounds) known.set(caster, { bounds: snapshot.bounds, box });
      if (!changed) continue;
      moved.push({ box, diagonal: snapshot.diagonal });
      if (previous?.bounds) moved.push({ box: lightBox(previous.bounds, basis), diagonal: previous.diagonal });
    }
    for (const snapshot of this.casters.finish()) if (snapshot.bounds) moved.push({ box: lightBox(snapshot.bounds, basis), diagonal: snapshot.diagonal });
    const receiverBoxes: { readonly box: ReturnType<typeof lightBox>; readonly single: boolean }[] | undefined = input.receivers ? [] : undefined;
    for (const item of input.receivers ?? []) {
      const seen = known.get(item);
      const bounds = seen?.bounds ?? itemWorldBounds(item);
      if (!bounds || outsideFrustum(bounds, vp)) continue;
      receiverBoxes!.push({ box: seen?.box ?? lightBox(bounds, basis), single: input.singleLevelReceiver?.(item) === true });
    }
    const eyeX = dot(input.eye, basis.right), eyeY = dot(input.eye, basis.up), eyeZ = dot(input.eye, basis.forward);
    const plans: VirtualClipmapLevelPlan[] = [];
    let previousSplit = near;
    let needTotal = 0, renderTotal = 0, cachedTotal = 0;
    for (let l = 0; l < count; l += 1) {
      const extent = this.levelExtent(l);
      const pageWorld = extent / pagesPerAxis;
      // Origin hysteresis: keep the previous page origin while the eye stays within VSM_ORIGIN_SLACK_PAGES of it, so
      // a moving camera re-renders a level only every few pages instead of every page (the split below leaves room).
      const previousState = this.levels[l];
      const keepOrigin = previousState && previousState.pages === pagesPerAxis
        && Math.abs(eyeX / pageWorld - previousState.originX) <= VSM_ORIGIN_SLACK_PAGES
        && Math.abs(eyeY / pageWorld - previousState.originY) <= VSM_ORIGIN_SLACK_PAGES;
      const originX = keepOrigin ? previousState.originX : Math.round(eyeX / pageWorld);
      const originY = keepOrigin ? previousState.originY : Math.round(eyeY / pageWorld);
      const cx = originX * pageWorld, cy = originY * pageWorld;
      const half = extent / 2;
      // Depth: the level's prism around the eye plus every caster whose footprint overlaps it, quantized to the extent
      // so small caster motion does not move the range (a moved range invalidates the level).
      const reach = Math.max(8 * extent, 200);
      let zMin = eyeZ - extent, zMax = eyeZ + extent;
      for (const box of casterBoxes) {
        if (box.x1 < cx - half || box.x0 > cx + half || box.y1 < cy - half || box.y0 > cy + half || !Number.isFinite(box.z0)) continue;
        zMin = Math.min(zMin, Math.max(box.z0, eyeZ - reach));
        zMax = Math.max(zMax, Math.min(box.z1, eyeZ + reach));
      }
      const q = Math.max(1, extent);
      const zLo = Math.floor(zMin / q) * q - 0.5 * q * 0.1;
      const zHi = Math.ceil(zMax / q) * q + 0.5 * q * 0.1;
      const cz = (zLo + zHi) / 2, depth = zHi - zLo;
      const view = [
        basis.right[0], basis.up[0], basis.forward[0], 0,
        basis.right[1], basis.up[1], basis.forward[1], 0,
        basis.right[2], basis.up[2], basis.forward[2], 0,
        -cx, -cy, -cz, 1
      ];
      const proj = [1 / half, 0, 0, 0, 0, 1 / half, 0, 0, 0, 0, 2 / depth, 0, 0, 0, 0, 1];
      const drawViewProjection = multiply(proj, view);
      const splitFar = Math.max(previousSplit + 1e-3, ((half - (VSM_ORIGIN_SLACK_PAGES + 0.5) * pageWorld) / lateral) * 0.98);
      const fit: DirectionalCascadeFit = {
        index: l,
        viewProjection: multiply(SHADOW_UV_BIAS, drawViewProjection),
        drawViewProjection,
        splitNear: previousSplit,
        splitFar,
        splitCamera: { near, far: input.camera.far ?? 200, viewProjectionMatrix: Array.from(vp) },
        near: zLo,
        far: zHi,
        texelWorld: extent / input.mapSize,
        radius: half * Math.SQRT2,
        center: [cx, cy, cz],
        casterCount: input.casters.length
      };
      // Page state.
      const target = input.targets?.[l];
      let state = this.levels[l];
      const pageCount = pagesPerAxis * pagesPerAxis;
      let invalidated = false;
      if (!state || state.pages !== pagesPerAxis || state.originX !== originX || state.originY !== originY
        || state.zLo !== zLo || state.zHi !== zHi || state.target !== target
        || dot(state.direction, basis.forward) < 1 - 1e-9) {
        state = { originX, originY, zLo, zHi, pages: pagesPerAxis, direction: basis.forward, target, valid: new Uint8Array(pageCount) };
        this.levels[l] = state;
        invalidated = true;
      }
      const toPage = (x: number, y: number): [number, number] => [
        Math.floor((x - (cx - half)) / pageWorld), Math.floor((y - (cy - half)) / pageWorld)
      ];
      const markRange = (box: { x0: number; x1: number; y0: number; y1: number }, into: Uint8Array, value: number): void => {
        const [a0, b0] = toPage(Math.max(box.x0, cx - half), Math.max(box.y0, cy - half));
        const [a1, b1] = toPage(Math.min(box.x1, cx + half - 1e-9), Math.min(box.y1, cy + half - 1e-9));
        if (box.x1 < cx - half || box.x0 > cx + half || box.y1 < cy - half || box.y0 > cy + half) return;
        for (let y = Math.max(0, b0); y <= Math.min(pagesPerAxis - 1, b1); y += 1) {
          for (let x = Math.max(0, a0); x <= Math.min(pagesPerAxis - 1, a1); x += 1) into[y * pagesPerAxis + x] = value;
        }
      };
      // Invalidate pages under changed or removed casters (old and new footprints).
      let singlePass = !swaying;
      if (!invalidated) {
        // Casters below the draw threshold (`filterCastersForCascade`, at least 1.5 texels across) are not in this level.
        const stale = state.stale ??= new Uint8Array(pageCount);
        for (const { box, diagonal } of moved) if (l === 0 || diagonal >= 1.5 * fit.texelWorld) markRange(box, stale, 1);
        const period = vsmRefreshPeriod(l);
        if (this.frame % period === l % period) {
          for (let i = 0; i < pageCount; i += 1) if (stale[i]) state.valid[i] = 0;
          stale.fill(0);
        } else if (stale.includes(1)) singlePass = false;
      }
      // Needed pages: receivers in view, clipped to this level's frustum slice.
      const needed = new Uint8Array(pageCount);
      // The receivers sample the last level for everything past its split too, so its slice runs to the camera's far plane:
      // a page left out there was never cleared and read as solid shadow on the far ground.
      const sliceNear = previousSplit, sliceFar = l === count - 1 ? Infinity : splitFar;
      const frustumSlice = (from: number, to: number): { x0: number; x1: number; y0: number; y1: number } | null => {
        if (!inv) return null;
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        const camFar = input.camera.far ?? 200;
        for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
          const n = unproject(inv, x, y, -1), f = unproject(inv, x, y, 1);
          for (const dist of [from, Math.min(to, camFar)]) {
            const t = Math.max(0, Math.min(1, (dist - near) / Math.max(1e-6, camFar - near)));
            const p: Vec3 = [n[0] + (f[0] - n[0]) * t, n[1] + (f[1] - n[1]) * t, n[2] + (f[2] - n[2]) * t];
            const px = dot(p, basis.right), py = dot(p, basis.up);
            x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
          }
        }
        x0 = Math.min(x0, eyeX); x1 = Math.max(x1, eyeX); y0 = Math.min(y0, eyeY); y1 = Math.max(y1, eyeY);
        return { x0, x1, y0, y1 };
      };
      const slice = frustumSlice(sliceNear, sliceFar);
      const wholeView = receiverBoxes?.some((receiver) => receiver.single) ? frustumSlice(near, Infinity) : null;
      if (receiverBoxes) {
        for (const { box, single } of receiverBoxes) {
          const clip = single ? wholeView : slice;
          const r = clip ? { x0: Math.max(box.x0, clip.x0), x1: Math.min(box.x1, clip.x1), y0: Math.max(box.y0, clip.y0), y1: Math.min(box.y1, clip.y1) } : box;
          if (r.x0 > r.x1 || r.y0 > r.y1) continue;
          markRange(r, needed, 1);
        }
      } else {
        markRange(slice ?? { x0: -Infinity, x1: Infinity, y0: -Infinity, y1: Infinity }, needed, 1);
      }
      // Dirty = needed and not valid.
      let neededPages = 0, cachedPages = 0;
      const dirty = new Uint8Array(pageCount);
      for (let i = 0; i < pageCount; i += 1) {
        if (!needed[i]) continue;
        neededPages += 1;
        if (state.valid[i]) cachedPages += 1; else dirty[i] = 1;
      }
      const slot = layout.slots[l]!;
      // Packed layouts: the right-hand level's scissors start one map width to the right.
      const rects = mergePageRects(dirty, pagesPerAxis, pageTexels, drawViewProjection, slot.half === 1 ? input.mapSize : 0,
        singlePass ? VSM_MAX_SINGLE_PASS_RECTS : VSM_MAX_RECTS_PER_LEVEL);
      let renderedPages = 0;
      for (const rect of rects) {
        for (let y = rect.py0; y < rect.py1; y += 1) for (let x = rect.px0; x < rect.px1; x += 1) {
          state.valid[y * pagesPerAxis + x] = 1;
          if (state.stale) state.stale[y * pagesPerAxis + x] = 0;
        }
        renderedPages += (rect.px1 - rect.px0) * (rect.py1 - rect.py0);
      }
      needTotal += neededPages; renderTotal += renderedPages; cachedTotal += cachedPages;
      plans.push({ fit, pagesPerAxis, neededPages, cachedPages, rects, slot, renderedPages, invalidated, singlePass });
      previousSplit = splitFar;
    }
    this.levels.length = count;
    this.lastStats = { neededPages: needTotal, renderedPages: renderTotal, cachedPages: cachedTotal, levels: count };
    return { levels: plans, requestedLevels: this.config.levels, pageTexels, packed: layout.packed };
  }

  /**
   * `shadow.fit` + `shadows.vsm`: page caching over the sun's fixed box. The box is one level (`fit`, from
   * `fitFixedDirectionalShadow`) divided into `mapSize / pageTexels` pages per axis; pages a visible receiver needs and
   * that a changed caster touched (or that were never drawn) are redrawn, every other page keeps its depth. The level
   * is invalidated when the fit (box, sun, depth range) or the target changes.
   */
  planFixed(input: Omit<VirtualClipmapFrameInput, "eye" | "maxLevels"> & { readonly fit: DirectionalCascadeFit; readonly halfExtents: readonly [number, number] }): VirtualClipmapFrame {
    this.frame += 1;
    const pagesPerAxis = Math.max(4, Math.floor(input.mapSize / this.config.pageTexels));
    const pageTexels = input.mapSize / pagesPerAxis;
    const basis = lightBasis(input.lightDirection);
    const fit = input.fit;
    const [halfX, halfY] = input.halfExtents;
    const cx = fit.center[0], cy = fit.center[1];
    const pageX = (2 * halfX) / pagesPerAxis, pageY = (2 * halfY) / pagesPerAxis;
    const target = input.targets?.[0];
    const pageCount = pagesPerAxis * pagesPerAxis;
    const fitKey = Array.from(fit.drawViewProjection);
    let state = this.levels[0];
    let invalidated = false;
    if (!state || state.pages !== pagesPerAxis || state.target !== target || !this.fixedKey
      || this.fixedKey.some((v, i) => Math.abs(v - fitKey[i]!) > 1e-9)) {
      state = { originX: cx, originY: cy, zLo: fit.near ?? 0, zHi: fit.far ?? 0, pages: pagesPerAxis, direction: basis.forward, target, valid: new Uint8Array(pageCount) };
      this.levels = [state];
      this.fixedKey = fitKey;
      invalidated = true;
    }
    const markRange = (box: { x0: number; x1: number; y0: number; y1: number }, into: Uint8Array, value: number): void => {
      if (box.x1 < cx - halfX || box.x0 > cx + halfX || box.y1 < cy - halfY || box.y0 > cy + halfY) return;
      const a0 = Math.floor((Math.max(box.x0, cx - halfX) - (cx - halfX)) / pageX), a1 = Math.floor((Math.min(box.x1, cx + halfX - 1e-9) - (cx - halfX)) / pageX);
      const b0 = Math.floor((Math.max(box.y0, cy - halfY) - (cy - halfY)) / pageY), b1 = Math.floor((Math.min(box.y1, cy + halfY - 1e-9) - (cy - halfY)) / pageY);
      for (let y = Math.max(0, b0); y <= Math.min(pagesPerAxis - 1, b1); y += 1) {
        for (let x = Math.max(0, a0); x <= Math.min(pagesPerAxis - 1, a1); x += 1) into[y * pagesPerAxis + x] = value;
      }
    };
    let swaying = false;
    for (const caster of input.casters) {
      const snapshot = casterSnapshot(caster);
      const previous = this.casters.advance(caster, snapshot);
      const changed = !previous || snapshot.dynamic || (snapshot.sways && this.frame % SWAY_REFRESH_FRAMES === 0) || !sameCaster(previous, snapshot);
      if (snapshot.sways && !changed) swaying = true;
      if (invalidated || !changed) continue;
      if (snapshot.bounds) markRange(lightBox(snapshot.bounds, basis), state.valid, 0);
      else state.valid.fill(0);
      if (previous?.bounds) markRange(lightBox(previous.bounds, basis), state.valid, 0);
    }
    const removed = this.casters.finish();
    if (!invalidated) for (const snapshot of removed) if (snapshot.bounds) markRange(lightBox(snapshot.bounds, basis), state.valid, 0);
    const needed = new Uint8Array(pageCount);
    const vp = standardViewProjection(input.camera.viewProjectionMatrix, cameraDepthOf(input.camera));
    if (input.receivers) {
      for (const item of input.receivers) {
        const b = itemWorldBounds(item);
        if (!b || outsideFrustum(b, vp)) continue;
        markRange(lightBox(b, basis), needed, 1);
      }
    } else needed.fill(1);
    let neededPages = 0, cachedPages = 0;
    const dirty = new Uint8Array(pageCount);
    for (let i = 0; i < pageCount; i += 1) {
      if (!needed[i]) continue;
      neededPages += 1;
      if (state.valid[i]) cachedPages += 1; else dirty[i] = 1;
    }
    const rects = mergePageRects(dirty, pagesPerAxis, pageTexels, fit.drawViewProjection, 0, swaying ? VSM_MAX_RECTS_PER_LEVEL : VSM_MAX_SINGLE_PASS_RECTS);
    let renderedPages = 0;
    for (const rect of rects) {
      for (let y = rect.py0; y < rect.py1; y += 1) for (let x = rect.px0; x < rect.px1; x += 1) state.valid[y * pagesPerAxis + x] = 1;
      renderedPages += (rect.px1 - rect.px0) * (rect.py1 - rect.py0);
    }
    this.lastStats = { neededPages, renderedPages, cachedPages, levels: 1 };
    return { levels: [{ fit, pagesPerAxis, neededPages, cachedPages, rects, slot: { target: 0 }, renderedPages, invalidated, singlePass: !swaying }], requestedLevels: this.config.levels, pageTexels, packed: false, fixedFit: true };
  }

  /** Forget the validity of every page (call when the targets' contents are lost or a draw failed). */
  invalidate(): void {
    for (const state of this.levels) state?.valid.fill(0);
  }
}

/**
 * Dirty pages → scissor rectangles: horizontal runs per row, merged downward when the next row has the same run.
 * More than `maxRects` rectangles collapse into their bounding rectangle (fewer draws, more texels).
 * `scissorOffsetX` shifts the scissors (not the page indices) into the right half of a packed target.
 */
export function mergePageRects(dirty: Uint8Array, pagesPerAxis: number, pageTexels: number, drawViewProjection: Float32Array, scissorOffsetX = 0,
  maxRects = VSM_MAX_RECTS_PER_LEVEL): VirtualPageRect[] {
  const open = new Map<string, { px0: number; px1: number; py0: number; py1: number }>();
  const done: { px0: number; px1: number; py0: number; py1: number }[] = [];
  for (let y = 0; y < pagesPerAxis; y += 1) {
    const runs: [number, number][] = [];
    for (let x = 0; x < pagesPerAxis; x += 1) {
      if (!dirty[y * pagesPerAxis + x]) continue;
      const start = x;
      while (x + 1 < pagesPerAxis && dirty[y * pagesPerAxis + x + 1]) x += 1;
      runs.push([start, x + 1]);
    }
    const nextOpen = new Map<string, { px0: number; px1: number; py0: number; py1: number }>();
    for (const [a, b] of runs) {
      const key = `${a}:${b}`;
      const existing = open.get(key);
      if (existing) { existing.py1 = y + 1; nextOpen.set(key, existing); open.delete(key); }
      else nextOpen.set(key, { px0: a, px1: b, py0: y, py1: y + 1 });
    }
    for (const rect of open.values()) done.push(rect);
    open.clear();
    for (const [key, rect] of nextOpen) open.set(key, rect);
  }
  for (const rect of open.values()) done.push(rect);
  let rects = done;
  if (rects.length > maxRects) {
    const bound = rects.reduce((acc, r) => ({ px0: Math.min(acc.px0, r.px0), px1: Math.max(acc.px1, r.px1), py0: Math.min(acc.py0, r.py0), py1: Math.max(acc.py1, r.py1) }),
      { px0: Infinity, px1: -Infinity, py0: Infinity, py1: -Infinity });
    rects = [bound];
  }
  return rects.map((r) => {
    // NDC of the rect inside the level: [-1 + 2 px0 / P, -1 + 2 px1 / P]; remap it to [-1, 1] for culling.
    const nx0 = -1 + (2 * r.px0) / pagesPerAxis, nx1 = -1 + (2 * r.px1) / pagesPerAxis;
    const ny0 = -1 + (2 * r.py0) / pagesPerAxis, ny1 = -1 + (2 * r.py1) / pagesPerAxis;
    const sx = 2 / (nx1 - nx0), sy = 2 / (ny1 - ny0);
    const remap = [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, 1, 0, -(nx0 + nx1) / (nx1 - nx0), -(ny0 + ny1) / (ny1 - ny0), 0, 1];
    return {
      ...r,
      scissor: { x: scissorOffsetX + r.px0 * pageTexels, y: r.py0 * pageTexels, width: (r.px1 - r.px0) * pageTexels, height: (r.py1 - r.py0) * pageTexels },
      cullViewProjection: multiply(remap, drawViewProjection)
    };
  });
}
