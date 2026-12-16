/**
 * Local-light shadow blocks: the atlas plan used when a frame asks for per-light local shadows (a point light with
 * `cubeBlock`). A point light packs its six cube faces into one 3 x 2 block and takes one sampling slot, so six slots
 * hold six point lights instead of one; a spot light keeps one square tile and one slot. Frames without a `cubeBlock`
 * light keep the tile plan of `ShadowAtlas.ts` untouched.
 *
 * Sampling a block: the receiver picks the face from the dominant axis of `world - lightPosition`, turns that vector
 * into the face's view space (`cubeFaceView`, the same rotation the face is drawn with) and multiplies by the slot's
 * matrix, which is the face projection alone (90 degree field of view, the light's near and far planes).
 */

import type { AtlasTile } from "./ShadowAtlas";
import { atlasTileClipMatrix, POINT_FACES } from "./ShadowAtlas";

type Vec3Tuple = readonly [number, number, number];
export type ShadowClipPlane = readonly [number, number, number, number];

/** Default slot budget when callers do not pass explicit `maxSlots` or `deviceUniformLimits`. */
export const DEFAULT_LOCAL_SHADOW_BLOCK_SLOTS = 6;
/** Extended default slot budget when device uniform limits are supplied (R187-226). */
export const DEFAULT_EXTENDED_LOCAL_SHADOW_SLOTS = 16;
/** Upper slot ceiling for local shadow block plans (bounded further by device uniform limits). */
export const MAX_LOCAL_SHADOW_BLOCK_SLOTS = 32;
/** Uniform bytes consumed per local shadow slot (mat4 64B + rect/texel 16B + planes/kind 16B). */
export const LOCAL_SHADOW_SLOT_UNIFORM_BYTES = 96;

/** Device uniform limits used to bound local shadow slot capacity above the legacy 6-slot cap. */
export interface LocalShadowDeviceUniformLimits {
  readonly maxUniformBufferBindingSize?: number;
  readonly maxFragmentUniformVectors?: number;
  readonly backend?: "webgpu" | "webgl2" | "mock";
}

/** A local light of the block plan. */
export interface LocalShadowBlockLight {
  readonly lightIndex: number;
  readonly kind: "spot" | "point";
  /** Edge of one face (point) or of the tile (spot), in px. */
  readonly size: number;
  readonly height?: number;
  readonly position: Vec3Tuple;
  readonly direction: Vec3Tuple;
  readonly range: number;
  readonly outerAngleRadians?: number;
  /** Shadow camera near plane in world units. Default `clamp(far * 0.005, 0.01, 0.5)`. */
  readonly near?: number;
  /** Shadow camera far plane in world units. Default the light's range, or 500 for an unbounded light. */
  readonly far?: number;
  /**
   * Spot lights: the shadow camera's field of view as a fraction of the light cone (three.js `shadow.focus`). 1 (the
   * default) covers the cone; a smaller value spends the map on the centre of the cone and leaves the rim unshadowed.
   */
  readonly focus?: number;
  /** Active world-space clip planes `(nx, ny, nz, d)` affecting casters for this local shadow light. */
  readonly clipPlanes?: readonly ShadowClipPlane[];
}

/** One sampling slot of the block plan: a spot tile, or the whole 3 x 2 block of a point light. */
export interface LocalShadowSlot {
  readonly lightIndex: number;
  readonly kind: "spot" | "cube";
  /** Atlas rect in px: the tile, or the whole block (3 faces wide, 2 high). */
  readonly rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** Column-major sampling matrix: world to tile [0,1]^3 for a spot, face view space to face [0,1]^3 for a cube. */
  readonly matrix: Float32Array;
  /** World size of one texel per unit of depth along the tile axis: `2 tan(fov / 2) / size`. */
  readonly texelScale: number;
  readonly near: number;
  readonly far: number;
  readonly fov: number;
  readonly clamped: boolean;
  /** True when the light carries active clip planes preserved across cube/spot shadow passes (including WebGPU point casters). */
  readonly clipped?: boolean;
  /** Validated world-space clip planes preserved for this slot. */
  readonly clipPlanes?: readonly ShadowClipPlane[];
}

export interface PlannedLocalShadowBlocks {
  readonly atlasSize: number;
  /** One draw per spot tile and per cube face, in slot order (a cube's faces +X -X +Y -Y +Z -Z). */
  readonly tiles: readonly AtlasTile[];
  readonly slots: readonly LocalShadowSlot[];
  /** `lightIndex` of every light that got no slot (over the slot budget, or no room in the largest atlas). */
  readonly dropped: readonly number[];
  /** Effective slot limit resolved for this plan (honouring `maxSlots` and `deviceUniformLimits`). */
  readonly slotLimit: number;
}

export interface LocalShadowBlockPlanOptions {
  /** Smallest atlas edge tried, px. Default 1024. */
  readonly atlasSize?: number;
  /** Largest atlas edge the plan may grow to, px. Default 4096. */
  readonly maxAtlasSize?: number;
  /** Sampling slots the receivers bind. Default 6 (or up to 16+ when `deviceUniformLimits` is provided). */
  readonly maxSlots?: number;
  /** Device uniform limits used to lift the slot cap safely above 6 (bounded by device uniform capacity). */
  readonly deviceUniformLimits?: LocalShadowDeviceUniformLimits;
  /**
   * When true (default whenever resolved `maxSlots > 6`), progressively scale down tile/face sizes
   * (down to 16 px) if `maxAtlasSize` fills up, so 16+ local casters fit without dropping lights.
   */
  readonly allowAdaptiveFaceScale?: boolean;
  /**
   * Preserve clipped point shadow casters (e.g. WebGPU point lights with active clip planes) instead of
   * dropping them from the plan. Default `true`.
   */
  readonly preserveClippedPointCasters?: boolean;
}

function finiteClipPlanes(planes: readonly ShadowClipPlane[] | undefined): readonly ShadowClipPlane[] | undefined {
  if (!planes || planes.length === 0) return undefined;
  const valid: ShadowClipPlane[] = [];
  for (const plane of planes) {
    if (plane.length === 4 && plane.every(Number.isFinite)) {
      const len = Math.hypot(plane[0], plane[1], plane[2]);
      if (len > 1e-9) valid.push([plane[0] / len, plane[1] / len, plane[2] / len, plane[3] / len]);
    }
  }
  return valid.length > 0 ? valid : undefined;
}

/** True when a local light carries at least one finite active clip plane. */
export function isPointCasterClipped(light: Pick<LocalShadowBlockLight, "kind" | "clipPlanes">): boolean {
  return light.kind === "point" && finiteClipPlanes(light.clipPlanes) !== undefined;
}

/**
 * Filter or preserve point-shadow casters with active clip planes across backends.
 * On WebGPU, clipped point casters are preserved when `preserveClipped` is enabled (the default),
 * preventing silent caster loss on point shadow maps.
 */
export function preserveClippedPointShadowCasters<T extends { readonly clipPlanes?: readonly ShadowClipPlane[] }>(
  casters: readonly T[],
  options: { readonly backend?: "webgpu" | "webgl2" | "mock"; readonly preserveClipped?: boolean } = {}
): readonly T[] {
  if (options.preserveClipped !== false) return [...casters];
  if (options.backend === "webgpu") {
    return casters.filter((caster) => finiteClipPlanes(caster.clipPlanes) === undefined);
  }
  return [...casters];
}

/**
 * Compute the effective local shadow slot cap from explicit `maxSlots` and/or `deviceUniformLimits`.
 * Without either option, keeps the legacy default of 6 slots for backwards compatibility.
 */
export function resolveLocalShadowBlockSlotLimit(options: Pick<LocalShadowBlockPlanOptions, "maxSlots" | "deviceUniformLimits"> = {}): number {
  const limits = options.deviceUniformLimits;
  let uniformCap = MAX_LOCAL_SHADOW_BLOCK_SLOTS;
  if (limits) {
    // Reserve 256 bytes for header / global shadow state in the uniform buffer.
    if (limits.maxUniformBufferBindingSize !== undefined && Number.isFinite(limits.maxUniformBufferBindingSize)) {
      const usable = Math.max(0, limits.maxUniformBufferBindingSize - 256);
      uniformCap = Math.min(uniformCap, Math.floor(usable / LOCAL_SHADOW_SLOT_UNIFORM_BYTES));
    }
    if (limits.maxFragmentUniformVectors !== undefined && Number.isFinite(limits.maxFragmentUniformVectors)) {
      // Reserve 64 vec4 uniform vectors for material / lighting / camera state.
      const usableBytes = Math.max(0, (limits.maxFragmentUniformVectors - 64) * 16);
      uniformCap = Math.min(uniformCap, Math.floor(usableBytes / LOCAL_SHADOW_SLOT_UNIFORM_BYTES));
    }
  }
  if (options.maxSlots !== undefined) {
    const requested = Math.max(0, Math.floor(options.maxSlots));
    return Math.min(requested, Math.max(0, uniformCap));
  }
  if (limits) {
    return Math.max(0, Math.min(DEFAULT_EXTENDED_LOCAL_SHADOW_SLOTS, uniformCap));
  }
  return DEFAULT_LOCAL_SHADOW_BLOCK_SLOTS;
}

/**
 * `fromLight` (world position minus light position) in the view space of cube face `face` (0..5: +X -X +Y -Y +Z -Z).
 * The receiver shaders carry the same table; the face is drawn with the matching look-at rotation.
 */
export function cubeFaceView(fromLight: Vec3Tuple, face: number): Vec3Tuple {
  const [x, y, z] = fromLight;
  switch (face) {
    case 0: return [-z, -y, -x];
    case 1: return [z, -y, x];
    case 2: return [x, z, -y];
    case 3: return [x, -z, y];
    case 4: return [x, -y, -z];
    case 5: return [-x, -y, z];
    default: throw new RangeError(`cube shadow face must be 0..5, got ${face}`);
  }
}

/** The cube face a direction from the light falls on: the dominant axis, x before y before z on ties. */
export function cubeFaceOf(fromLight: Vec3Tuple): number {
  const ax = Math.abs(fromLight[0]);
  const ay = Math.abs(fromLight[1]);
  const az = Math.abs(fromLight[2]);
  if (ax >= ay && ax >= az) return fromLight[0] >= 0 ? 0 : 1;
  if (ay >= az) return fromLight[1] >= 0 ? 2 : 3;
  return fromLight[2] >= 0 ? 4 : 5;
}

function normalize(v: Vec3Tuple): Vec3Tuple {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

function perspective(fovRadians: number, near: number, far: number, aspect = 1): Float32Array {
  const f = 1 / Math.tan(fovRadians / 2);
  const nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}

function lookAt(eye: Vec3Tuple, dir: Vec3Tuple, up: Vec3Tuple): Float32Array {
  const f = normalize(dir);
  const r = normalize([f[1] * up[2] - f[2] * up[1], f[2] * up[0] - f[0] * up[2], f[0] * up[1] - f[1] * up[0]]);
  const u: Vec3Tuple = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  return new Float32Array([
    r[0], u[0], -f[0], 0,
    r[1], u[1], -f[1], 0,
    r[2], u[2], -f[2], 0,
    -(r[0] * eye[0] + r[1] * eye[1] + r[2] * eye[2]),
    -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2]),
    f[0] * eye[0] + f[1] * eye[1] + f[2] * eye[2],
    1
  ]);
}

function multiply(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      out[c * 4 + r] = a[r]! * b[c * 4]! + a[4 + r]! * b[c * 4 + 1]! + a[8 + r]! * b[c * 4 + 2]! + a[12 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

const TO_TILE_UV = new Float32Array([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1]);

/** The shadow camera planes of a local light: authored values, else the light's range (500 when unbounded). */
export function localShadowClipPlanes(light: Pick<LocalShadowBlockLight, "range" | "near" | "far">): { readonly near: number; readonly far: number } {
  const authoredFar = light.far !== undefined && Number.isFinite(light.far) && light.far > 0 ? light.far : undefined;
  const far = authoredFar ?? (light.range > 0.02 ? light.range : 500);
  const authoredNear = light.near !== undefined && Number.isFinite(light.near) && light.near > 0 ? light.near : undefined;
  const near = authoredNear !== undefined && authoredNear < far ? authoredNear
    : Math.min(Math.min(0.5, Math.max(0.01, far * 0.005)), far * 0.5);
  return { near, far };
}

interface PackRect { readonly id: number; readonly width: number; readonly height: number }

/** Shelf packing, tallest first. Returns null when the rects do not fit. */
function packShelves(rects: readonly PackRect[], atlasSize: number): Map<number, { x: number; y: number }> | null {
  const order = [...rects].sort((a, b) => b.height - a.height || b.width - a.width || a.id - b.id);
  const placed = new Map<number, { x: number; y: number }>();
  let x = 0;
  let y = 0;
  let shelf = 0;
  for (const rect of order) {
    if (rect.width > atlasSize || rect.height > atlasSize) return null;
    if (x + rect.width > atlasSize) {
      x = 0;
      y += shelf;
      shelf = 0;
    }
    if (y + rect.height > atlasSize) return null;
    placed.set(rect.id, { x, y });
    x += rect.width;
    shelf = Math.max(shelf, rect.height);
  }
  return placed;
}

/**
 * Plans the local shadow atlas with one slot per light. Lights are kept in input order: when the slots or the largest
 * atlas run out, the last lights are dropped and listed in `dropped`. The atlas edge doubles from `atlasSize` up to
 * `maxAtlasSize` until every kept light fits.
 */
export function planLocalShadowBlocks(lights: readonly LocalShadowBlockLight[], options: LocalShadowBlockPlanOptions = {}): PlannedLocalShadowBlocks {
  const maxSlots = resolveLocalShadowBlockSlotLimit(options);
  const maxAtlas = Math.max(1, Math.floor(options.maxAtlasSize ?? 4096));
  const minAtlas = Math.min(maxAtlas, Math.max(1, Math.floor(options.atlasSize ?? 1024)));
  const preserveClipped = options.preserveClippedPointCasters !== false;
  const adaptiveScale = options.allowAdaptiveFaceScale ?? (maxSlots > DEFAULT_LOCAL_SHADOW_BLOCK_SLOTS);
  const eligibleLights = preserveClipped
    ? lights
    : lights.filter((light) => !isPointCasterClipped(light));
  const sized = eligibleLights.map(light => {
    const requestedHeight = light.height ?? light.size;
    const cube = light.kind === "point";
    const edge = cube ? Math.min(light.size, requestedHeight) : light.size;
    const scale = cube ? 1 : Math.min(1, maxAtlas / Math.max(edge, requestedHeight));
    const size = Math.min(cube ? Math.max(1, Math.floor(maxAtlas / 3)) : maxAtlas, Math.max(16, Math.floor(edge * scale)));
    const height = cube ? size : Math.min(maxAtlas, Math.max(16, Math.floor(requestedHeight * scale)));
    return { light, size, height, clamped: size !== light.size || height !== requestedHeight };
  });
  let kept = sized.slice(0, maxSlots);
  let atlasSize = minAtlas;
  let placed: Map<number, { x: number; y: number }> | null = null;
  const tryPack = (entries: typeof kept): Map<number, { x: number; y: number }> | null => {
    const rects = entries.map(({ light, size, height }, id) => ({
      id,
      width: light.kind === "point" ? size * 3 : size,
      height: light.kind === "point" ? size * 2 : height
    }));
    atlasSize = minAtlas;
    let attempt = packShelves(rects, atlasSize);
    while (!attempt && atlasSize < maxAtlas) {
      atlasSize = Math.min(maxAtlas, atlasSize * 2);
      attempt = packShelves(rects, atlasSize);
    }
    return attempt;
  };
  while (kept.length > 0) {
    placed = tryPack(kept);
    if (placed) break;
    if (adaptiveScale) {
      let scaled = kept;
      while (!placed && scaled.some((entry) => entry.size > 16 || entry.height > 16)) {
        scaled = scaled.map((entry) => {
          const nextSize = Math.max(16, Math.floor(entry.size / 2));
          const nextHeight = entry.light.kind === "point" ? nextSize : Math.max(16, Math.floor(entry.height / 2));
          return {
            ...entry,
            size: nextSize,
            height: nextHeight,
            clamped: true
          };
        });
        placed = tryPack(scaled);
      }
      if (placed) {
        kept = scaled;
        break;
      }
    }
    kept = kept.slice(0, -1);
  }
  const keptLights = new Set(kept.map(({ light }) => light));
  const dropped = lights.filter((light) => !keptLights.has(light)).map((light) => light.lightIndex);
  const tiles: AtlasTile[] = [];
  const slots: LocalShadowSlot[] = [];
  kept.forEach(({ light, size, height, clamped }, id) => {
    const origin = placed!.get(id)!;
    const { near, far } = localShadowClipPlanes(light);
    const clipPlanes = finiteClipPlanes(light.clipPlanes);
    const clipMeta = clipPlanes ? { clipped: true as const, clipPlanes } : {};
    if (light.kind === "point") {
      const projection = perspective(Math.PI / 2, near, far);
      slots.push({
        lightIndex: light.lightIndex,
        kind: "cube", near, far, fov: Math.PI / 2, clamped,
        ...clipMeta,
        rect: { x: origin.x, y: origin.y, width: size * 3, height: size * 2 },
        matrix: multiply(TO_TILE_UV, projection),
        texelScale: 2 / size
      });
      for (let face = 0; face < 6; face += 1) {
        const allocation = { id: `l${light.lightIndex}-f${face}`, size, x: origin.x + (face % 3) * size, y: origin.y + Math.floor(face / 3) * size, width: size, height: size };
        const clip = multiply(projection, lookAt(light.position, POINT_FACES[face]!.dir, POINT_FACES[face]!.up));
        tiles.push({
          lightIndex: light.lightIndex,
          face,
          allocation,
          viewProjection: multiply(TO_TILE_UV, clip),
          drawViewProjection: multiply(atlasTileClipMatrix(allocation, atlasSize), clip),
          scissor: { x: allocation.x, y: allocation.y, width: size, height: size }
        });
      }
      return;
    }
    const focus = light.focus !== undefined && Number.isFinite(light.focus) && light.focus > 0 ? Math.min(1, light.focus) : 1;
    const fov = Math.min(Math.PI - 1e-3, Math.max(1e-3, (light.outerAngleRadians ?? Math.PI / 4) * 2 * focus));
    const direction = normalize(light.direction);
    const up: Vec3Tuple = Math.abs(direction[1]) > 0.999 ? [1, 0, 0] : [0, 1, 0];
    const clip = multiply(perspective(fov, near, far, size / height), lookAt(light.position, direction, up));
    const allocation = { id: `l${light.lightIndex}-f0`, size, x: origin.x, y: origin.y, width: size, height };
    const viewProjection = multiply(TO_TILE_UV, clip);
    slots.push({ lightIndex: light.lightIndex, kind: "spot", near, far, fov, clamped, ...clipMeta, rect: { x: origin.x, y: origin.y, width: size, height }, matrix: viewProjection, texelScale: (2 * Math.tan(fov / 2)) / height });
    tiles.push({
      lightIndex: light.lightIndex,
      face: 0,
      allocation,
      viewProjection,
      drawViewProjection: multiply(atlasTileClipMatrix(allocation, atlasSize), clip),
      scissor: { x: origin.x, y: origin.y, width: size, height }
    });
  });
  return { atlasSize, tiles, slots, dropped, slotLimit: maxSlots };
}
