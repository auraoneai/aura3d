/**
 * Aura3D 6.4.0 (WP-16) — 1-Quad Tangent-Space Ray-Box Parallax Interior Room Mapping.
 *
 * Renders a full 3D furnished interior room on a single window quad with:
 * - Exact tangent-space ray-box intersection against back wall, floor, ceiling,
 *   left wall, and right wall in `[0, 1] × [0, 1] × [0, depth]`.
 * - Insomniac Spider-Man-style mid-room furniture depth card (`midPlane`) at
 *   `z = depth * midPlaneDepth` that parallaxes independently between glass and back wall.
 * - Deterministic 4×4 (or custom `[cols, rows]`) atlas grid cell selection via
 *   per-instance / per-tile hash seed.
 * - Physically-based outer glazing Fresnel (`F0 = ((ior - 1) / (ior + 1))^2`),
 *   adjustable Venetian blinds, outer mullions, and `nightLitRatio` illumination.
 * - Dual WebGL2 (GLSL ES 3.00) + WebGPU (WGSL `/* @aura3d-bindings *\/`) shader stages
 *   plus an exact CPU reference ray-box evaluator (`intersectParallaxRoomRay`).
 *
 * Complements `WetUrbanShaders.ts` (`createInteriorWindowShaderSpec`) with zero
 * symbol duplication and zero top-level side effects.
 */

export type ParallaxRoomUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4";

export interface ParallaxRoomUniformSpec {
  readonly type: ParallaxRoomUniformType;
  readonly value: number | boolean | readonly number[];
}

export interface ParallaxRoomShaderStages {
  readonly vertex: string;
  readonly fragment: string;
}

export type ParallaxRoomHitSurface = "back" | "left" | "right" | "floor" | "ceiling";

export interface ParallaxRoomMidPlaneHit {
  readonly hit: boolean;
  readonly t: number;
  readonly depth: number;
  readonly uv: readonly [number, number];
  readonly furnitureMask: number;
}

export interface ParallaxRoomRayHit {
  readonly surface: ParallaxRoomHitSurface;
  readonly t: number;
  readonly hitPos: readonly [number, number, number];
  readonly surfaceUv: readonly [number, number];
  readonly normalizedDepth: number;
  readonly midPlane: ParallaxRoomMidPlaneHit | null;
}

export interface ParallaxRoomAtlasCell {
  readonly col: number;
  readonly row: number;
  readonly cellIndex: number;
  readonly uvOrigin: readonly [number, number];
  readonly uvSize: readonly [number, number];
  readonly lit: boolean;
  readonly warmth: number;
  readonly blindDrop: number;
}

export interface ParallaxRoomOptions {
  /** Atlas grid `[cols, rows]` for per-window room variety (default `[4, 4]`, each in `[1, 16]`). */
  readonly grid?: readonly [number, number];
  /** Virtual room depth relative to window width in `(0, 8]` (default `1.25`). */
  readonly depth?: number;
  /** Horizontal Venetian blinds occlusion ratio in `[0, 1]` (default `0.25`). */
  readonly blinds?: number;
  /** Outer window frame & mullion subdivisions `[cols, rows]` (default `[2, 2]`, each in `[1, 12]`). */
  readonly mullions?: readonly [number, number];
  /** Fraction of room tiles illuminated at night in `[0, 1]` (default `0.62`). */
  readonly nightLitRatio?: number;
  /** Enable Spider-Man-style mid-room furniture depth card (default `true`). */
  readonly midPlane?: boolean;
  /** Normalized mid-room card depth fraction in `[0.1, 0.9]` (default `0.48`). */
  readonly midPlaneDepth?: number;
  /** Deterministic seed for per-instance room selection and lighting (default `1337`). */
  readonly seed?: number;
  /** Outer glass specular roughness in `[0.02, 0.5]` (default `0.08`). */
  readonly glassRoughness?: number;
  /** Outer glazing index of refraction in `[1.1, 2.2]` (default `1.52`). */
  readonly glassIor?: number;
  /** Select atlas-sampling shader variant when an external `u_atlas` texture is bound (default `false`). */
  readonly hasAtlas?: boolean;
}

export interface ParallaxRoomShaderMetadata {
  readonly grid: readonly [number, number];
  readonly depth: number;
  readonly blinds: number;
  readonly mullions: readonly [number, number];
  readonly nightLitRatio: number;
  readonly midPlane: boolean;
  readonly midPlaneDepth: number;
  readonly seed: number;
  readonly glassRoughness: number;
  readonly glassIor: number;
  readonly glassF0: number;
  readonly hasAtlas: boolean;
}

export interface ParallaxRoomShaderSpec {
  readonly id: "parallax-interior-room";
  readonly glsl: ParallaxRoomShaderStages;
  readonly standaloneGlsl: ParallaxRoomShaderStages;
  readonly wgsl: ParallaxRoomShaderStages;
  readonly uniforms: Readonly<Record<string, ParallaxRoomUniformSpec>>;
  readonly metadata: ParallaxRoomShaderMetadata;
}

/* -------------------------------------------------------------------------- */
/* Validation & Deterministic Math Helpers (Zero Side Effects)                */
/* -------------------------------------------------------------------------- */

function assertFiniteRange(value: number, min: number, max: number, name: string, exclusiveMin = false): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new RangeError(`ParallaxInteriorRoom: ${name} must be a finite number.`);
  }
  if ((exclusiveMin ? value <= min : value < min) || value > max) {
    const left = exclusiveMin ? "(" : "[";
    throw new RangeError(`ParallaxInteriorRoom: ${name} must be in ${left}${min}, ${max}], got ${value}.`);
  }
  return value;
}

function assertIntGrid(
  grid: readonly [number, number] | undefined,
  fallback: readonly [number, number],
  min: number,
  max: number,
  name: string
): readonly [number, number] {
  if (grid === undefined) return fallback;
  if (!Array.isArray(grid) || grid.length !== 2) {
    throw new RangeError(`ParallaxInteriorRoom: ${name} must be a [cols, rows] tuple.`);
  }
  const cols = grid[0];
  const rows = grid[1];
  if (
    typeof cols !== "number" ||
    typeof rows !== "number" ||
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < min ||
    cols > max ||
    rows < min ||
    rows > max
  ) {
    throw new RangeError(`ParallaxInteriorRoom: ${name} entries must be integers in [${min}, ${max}].`);
  }
  return Object.freeze([cols, rows] as const);
}

function fractCpu(x: number): number {
  return x - Math.floor(x);
}

function hash21Cpu(px: number, py: number): number {
  let x = fractCpu(px * 127.1 + py * 311.7);
  let y = fractCpu(px * 269.5 + py * 183.3);
  const d = x * (x + 33.33) + y * (y + 33.33);
  x += d;
  y += d;
  return fractCpu((x + y) * x);
}

/**
 * Deterministic 4×4 (or custom `[cols, rows]`) atlas cell and night-lighting selector
 * for a room tile / instance index.
 */
export function selectParallaxRoomCell(
  instanceIndex: number,
  seed = 1337,
  grid: readonly [number, number] = [4, 4],
  nightLitRatio = 0.62
): ParallaxRoomAtlasCell {
  if (typeof instanceIndex !== "number" || !Number.isFinite(instanceIndex) || !Number.isInteger(instanceIndex)) {
    throw new RangeError("selectParallaxRoomCell: instanceIndex must be a finite integer.");
  }
  if (typeof seed !== "number" || !Number.isFinite(seed)) {
    throw new RangeError("selectParallaxRoomCell: seed must be a finite number.");
  }
  const [cols, rows] = assertIntGrid(grid, [4, 4], 1, 16, "grid");
  const litRatio = assertFiniteRange(nightLitRatio, 0, 1, "nightLitRatio");

  const hCell = hash21Cpu(instanceIndex * 1.37 + seed * 0.13, seed * 0.71 + instanceIndex * 0.29);
  const hLit = hash21Cpu(instanceIndex * 2.19 + 17.3, seed * 0.53 + 9.7);
  const hWarm = hash21Cpu(instanceIndex * 3.11 + 5.9, seed * 0.37 + 23.1);
  const hBlind = hash21Cpu(instanceIndex * 4.07 + 31.1, seed * 0.19 + 41.7);

  const totalCells = cols * rows;
  const cellIndex = Math.min(totalCells - 1, Math.floor(hCell * totalCells));
  const col = cellIndex % cols;
  const row = Math.floor(cellIndex / cols);
  const lit = litRatio <= 0 ? false : litRatio >= 1 ? true : hLit < litRatio;

  return Object.freeze({
    col,
    row,
    cellIndex,
    uvOrigin: Object.freeze([col / cols, row / rows] as const),
    uvSize: Object.freeze([1 / cols, 1 / rows] as const),
    lit,
    warmth: hWarm,
    blindDrop: hBlind
  });
}

/**
 * Deterministic CPU reference silhouette evaluator for the mid-room furniture card
 * (`[0, 1]` opacity mask matching the GPU procedural furniture silhouettes).
 */
export function evaluateParallaxMidPlaneMask(u: number, v: number, cellIndex = 0): number {
  const mu = assertFiniteRange(u, 0, 1, "u");
  const mv = assertFiniteRange(v, 0, 1, "v");
  if (!Number.isFinite(cellIndex)) {
    throw new RangeError("evaluateParallaxMidPlaneMask: cellIndex must be finite.");
  }
  const variant = ((Math.floor(Math.abs(cellIndex)) % 4) + 4) % 4;

  // Lower silhouette: desk / sofa / credenza + monitor or lamp stand + hanging pendant
  let mask = 0;
  if (variant === 0) {
    // Office desk + dual monitor + task lamp
    const deskTop = mu >= 0.14 && mu <= 0.86 && mv >= 0.24 && mv <= 0.30 ? 1 : 0;
    const legs = (mu >= 0.18 && mu <= 0.23 && mv <= 0.25) || (mu >= 0.77 && mu <= 0.82 && mv <= 0.25) ? 1 : 0;
    const monitor = mu >= 0.34 && mu <= 0.66 && mv >= 0.33 && mv <= 0.52 ? 1 : 0;
    const stand = mu >= 0.47 && mu <= 0.53 && mv >= 0.29 && mv <= 0.34 ? 1 : 0;
    mask = Math.max(deskTop, legs, monitor, stand);
  } else if (variant === 1) {
    // Living room sofa + tall floor lamp
    const sofaBase = mu >= 0.16 && mu <= 0.72 && mv >= 0.04 && mv <= 0.24 ? 1 : 0;
    const sofaBack = mu >= 0.20 && mu <= 0.68 && mv >= 0.22 && mv <= 0.38 ? 1 : 0;
    const lampPole = mu >= 0.80 && mu <= 0.83 && mv >= 0.0 && mv <= 0.64 ? 1 : 0;
    const lampShade = mu >= 0.73 && mu <= 0.90 && mv >= 0.62 && mv <= 0.74 ? 1 : 0;
    mask = Math.max(sofaBase, sofaBack, lampPole, lampShade);
  } else if (variant === 2) {
    // Studio bookshelf + hanging pendant fixture
    const shelf = mu >= 0.10 && mu <= 0.40 && mv >= 0.02 && mv <= 0.76 ? 1 : 0;
    const plantPot = mu >= 0.70 && mu <= 0.84 && mv >= 0.02 && mv <= 0.22 ? 1 : 0;
    const pendantCord = mu >= 0.49 && mu <= 0.51 && mv >= 0.76 && mv <= 1.0 ? 1 : 0;
    const pendantShade = mu >= 0.41 && mu <= 0.59 && mv >= 0.70 && mv <= 0.78 ? 1 : 0;
    mask = Math.max(shelf, plantPot, pendantCord, pendantShade);
  } else {
    // Loft table + chairs + suspended sign/fixture
    const tableTop = mu >= 0.24 && mu <= 0.76 && mv >= 0.24 && mv <= 0.29 ? 1 : 0;
    const pedestal = mu >= 0.46 && mu <= 0.54 && mv >= 0.0 && mv <= 0.25 ? 1 : 0;
    const chairL = mu >= 0.12 && mu <= 0.25 && mv >= 0.0 && mv <= 0.36 ? 1 : 0;
    const chairR = mu >= 0.75 && mu <= 0.88 && mv >= 0.0 && mv <= 0.36 ? 1 : 0;
    mask = Math.max(tableTop, pedestal, chairL, chairR);
  }
  return mask;
}

/**
 * Exact CPU reference tangent-space ray-box interior room intersection.
 *
 * Convention:
 * - Window quad lies at `z = 0` with `uv = [u, v] ∈ [0, 1]²`.
 * - Room box spans `[0, 1] × [0, 1] × [0, depth]`.
 * - `viewDirTangent = [dx, dy, dz]` points INTO the room (`dz > 0`).
 * - Returns the exact first wall hit (`"back" | "left" | "right" | "floor" | "ceiling"`),
 *   its `[0, 1]²` surface UV, and the optional mid-room furniture depth card intersection.
 */
export function intersectParallaxRoomRay(
  uv: readonly [number, number],
  viewDirTangent: readonly [number, number, number],
  options: {
    readonly depth?: number;
    readonly midPlane?: boolean;
    readonly midPlaneDepth?: number;
    readonly cellIndex?: number;
  } = {}
): ParallaxRoomRayHit {
  if (!Array.isArray(uv) || uv.length !== 2) {
    throw new RangeError("intersectParallaxRoomRay: uv must be a [u, v] tuple.");
  }
  if (!Array.isArray(viewDirTangent) || viewDirTangent.length !== 3) {
    throw new RangeError("intersectParallaxRoomRay: viewDirTangent must be a [dx, dy, dz] tuple.");
  }
  const u = assertFiniteRange(uv[0], 0, 1, "uv[0]");
  const v = assertFiniteRange(uv[1], 0, 1, "uv[1]");
  const depth = assertFiniteRange(options.depth ?? 1.25, 0, 8, "depth", true);
  const midPlaneEnabled = options.midPlane ?? true;
  const midPlaneDepth = assertFiniteRange(options.midPlaneDepth ?? 0.48, 0.1, 0.9, "midPlaneDepth");
  const cellIndex = options.cellIndex ?? 0;

  const rawDx = viewDirTangent[0];
  const rawDy = viewDirTangent[1];
  const rawDz = viewDirTangent[2];
  if (!Number.isFinite(rawDx) || !Number.isFinite(rawDy) || !Number.isFinite(rawDz)) {
    throw new RangeError("intersectParallaxRoomRay: viewDirTangent components must be finite.");
  }
  const len = Math.hypot(rawDx, rawDy, rawDz);
  if (len <= 1e-8) {
    throw new RangeError("intersectParallaxRoomRay: viewDirTangent must be non-zero.");
  }
  const dx = rawDx / len;
  const dy = rawDy / len;
  const dz = rawDz / len;
  if (dz <= 1e-6) {
    throw new RangeError("intersectParallaxRoomRay: viewDirTangent.z must be positive (pointing into the room).");
  }

  const eps = 1e-8;
  const tBack = depth / dz;
  const tX = dx > eps ? (1 - u) / dx : dx < -eps ? -u / dx : Number.POSITIVE_INFINITY;
  const tY = dy > eps ? (1 - v) / dy : dy < -eps ? -v / dy : Number.POSITIVE_INFINITY;

  let surface: ParallaxRoomHitSurface = "back";
  let t = tBack;
  if (tX <= t && tX <= tY) {
    t = tX;
    surface = dx > 0 ? "right" : "left";
  } else if (tY <= t && tY < tX) {
    t = tY;
    surface = dy > 0 ? "ceiling" : "floor";
  }

  const clamp01 = (val: number): number => Math.min(1, Math.max(0, val));
  const hitX = clamp01(u + dx * t);
  const hitY = clamp01(v + dy * t);
  const hitZ = Math.min(depth, Math.max(0, dz * t));
  const zNorm = clamp01(hitZ / depth);

  let surfaceUv: readonly [number, number];
  switch (surface) {
    case "back":
      surfaceUv = Object.freeze([hitX, hitY] as const);
      break;
    case "left":
      surfaceUv = Object.freeze([zNorm, hitY] as const);
      break;
    case "right":
      surfaceUv = Object.freeze([1 - zNorm, hitY] as const);
      break;
    case "floor":
      surfaceUv = Object.freeze([hitX, zNorm] as const);
      break;
    case "ceiling":
      surfaceUv = Object.freeze([hitX, 1 - zNorm] as const);
      break;
  }

  let midPlane: ParallaxRoomMidPlaneHit | null = null;
  if (midPlaneEnabled) {
    const zMid = depth * midPlaneDepth;
    const tMid = zMid / dz;
    const rawMidU = u + dx * tMid;
    const rawMidV = v + dy * tMid;
    const inBounds = tMid < t && rawMidU >= -1e-6 && rawMidU <= 1 + 1e-6 && rawMidV >= -1e-6 && rawMidV <= 1 + 1e-6;
    const midU = clamp01(rawMidU);
    const midV = clamp01(rawMidV);
    midPlane = Object.freeze({
      hit: inBounds,
      t: tMid,
      depth: zMid,
      uv: Object.freeze([midU, midV] as const),
      furnitureMask: inBounds ? evaluateParallaxMidPlaneMask(midU, midV, cellIndex) : 0
    });
  }

  return Object.freeze({
    surface,
    t,
    hitPos: Object.freeze([hitX, hitY, hitZ] as const),
    surfaceUv,
    normalizedDepth: zNorm,
    midPlane
  });
}

/* -------------------------------------------------------------------------- */
/* Dual GLSL ES 3.00 + WGSL Shaders (1-Quad Ray-Box + Mid-Plane + Atlas)      */
/* -------------------------------------------------------------------------- */

export const PARALLAX_ROOM_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vLocalPos;
out vec2 vUv;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vLocalPos = position;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const PARALLAX_ROOM_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct ParallaxRoomVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> ParallaxRoomVertexOutput {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: ParallaxRoomVertexOutput;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vLocalPos = a_position;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

function buildParallaxRoomFragmentGlsl(useAtlas: boolean): string {
  return /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vLocalPos;
in vec2 vUv;
out vec4 outColor;

float prHash21(vec2 p) {
  vec2 q = fract(p * vec2(127.1, 311.7));
  q += dot(q, q.yx + 33.33);
  return fract((q.x + q.y) * q.x);
}

float prBoxMask(vec2 uv, vec2 lo, vec2 hi) {
  vec2 a = step(lo, uv);
  vec2 b = step(uv, hi);
  return a.x * a.y * b.x * b.y;
}

float prFurnitureMask(vec2 uv, float variant) {
  if (variant < 0.5) {
    float deskTop = prBoxMask(uv, vec2(0.14, 0.24), vec2(0.86, 0.30));
    float legL = prBoxMask(uv, vec2(0.18, 0.00), vec2(0.23, 0.25));
    float legR = prBoxMask(uv, vec2(0.77, 0.00), vec2(0.82, 0.25));
    float monitor = prBoxMask(uv, vec2(0.34, 0.33), vec2(0.66, 0.52));
    float stand = prBoxMask(uv, vec2(0.47, 0.29), vec2(0.53, 0.34));
    return max(max(deskTop, max(legL, legR)), max(monitor, stand));
  } else if (variant < 1.5) {
    float sofaBase = prBoxMask(uv, vec2(0.16, 0.04), vec2(0.72, 0.24));
    float sofaBack = prBoxMask(uv, vec2(0.20, 0.22), vec2(0.68, 0.38));
    float pole = prBoxMask(uv, vec2(0.80, 0.00), vec2(0.83, 0.64));
    float shade = prBoxMask(uv, vec2(0.73, 0.62), vec2(0.90, 0.74));
    return max(max(sofaBase, sofaBack), max(pole, shade));
  } else if (variant < 2.5) {
    float shelf = prBoxMask(uv, vec2(0.10, 0.02), vec2(0.40, 0.76));
    float pot = prBoxMask(uv, vec2(0.70, 0.02), vec2(0.84, 0.22));
    float cord = prBoxMask(uv, vec2(0.49, 0.76), vec2(0.51, 1.00));
    float shade = prBoxMask(uv, vec2(0.41, 0.70), vec2(0.59, 0.78));
    return max(max(shelf, pot), max(cord, shade));
  }
  float tableTop = prBoxMask(uv, vec2(0.24, 0.24), vec2(0.76, 0.29));
  float ped = prBoxMask(uv, vec2(0.46, 0.00), vec2(0.54, 0.25));
  float chairL = prBoxMask(uv, vec2(0.12, 0.00), vec2(0.25, 0.36));
  float chairR = prBoxMask(uv, vec2(0.75, 0.00), vec2(0.88, 0.36));
  return max(max(tableTop, ped), max(chairL, chairR));
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);

  vec2 grid = max(u_roomGrid.xy, vec2(1.0));
  float roomDepth = max(u_roomGrid.z, 0.1);
  float midPlaneFrac = clamp(u_roomGrid.w, 0.1, 0.9);

  float blindsAmt = clamp(u_roomFeatures.x, 0.0, 1.0);
  float nightLitRatio = clamp(u_roomFeatures.y, 0.0, 1.0);
  float midPlaneOn = u_roomFeatures.z;
  float seed = u_roomFeatures.w;

  vec2 mullionGrid = max(u_mullionParams.xy, vec2(1.0));
  float glassRough = clamp(u_mullionParams.z, 0.02, 0.5);
  float glassF0 = clamp(u_mullionParams.w, 0.01, 0.25);

  // Tangent frame aligned with window plane
  vec3 upRef = abs(N.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(upRef, N));
  vec3 B = cross(N, T);

  vec2 tileId = floor(vUv) + floor(vWorldPos.xz * 0.25);
  vec2 roomUv = clamp(fract(vUv), vec2(0.0005), vec2(0.9995));

  // Deterministic per-room 4x4 atlas cell & illumination state
  float hCell = prHash21(tileId + vec2(seed * 0.13, seed * 0.71));
  float hLit = prHash21(tileId * 1.73 + vec2(19.1, seed * 0.37));
  float hWarm = prHash21(tileId * 2.41 + vec2(7.3, seed * 0.53));
  float hBlind = prHash21(tileId * 3.17 + vec2(31.7, seed * 0.19));

  float totalCells = grid.x * grid.y;
  float cellIdx = min(totalCells - 1.0, floor(hCell * totalCells));
  float cellCol = floor(cellIdx - floor(cellIdx / grid.x) * grid.x);
  float cellRow = floor(cellIdx / grid.x);
  float isLit = step(hLit, nightLitRatio) * step(0.0001, nightLitRatio);
  float roomVariant = floor(cellIdx - floor(cellIdx * 0.25) * 4.0);

  // Exact tangent-space ray-box intersection against [0,1] x [0,1] x [0, roomDepth]
  vec3 rayDir = normalize(vec3(-dot(V, T), -dot(V, B), max(dot(V, N), 0.08)));
  float tBack = roomDepth / rayDir.z;
  float rx = abs(rayDir.x) < 1e-5 ? 1e-5 : rayDir.x;
  float ry = abs(rayDir.y) < 1e-5 ? 1e-5 : rayDir.y;
  float tX = ((rayDir.x > 0.0 ? 1.0 : 0.0) - roomUv.x) / rx;
  float tY = ((rayDir.y > 0.0 ? 1.0 : 0.0) - roomUv.y) / ry;
  if (abs(rayDir.x) < 1e-5) tX = 1e6;
  if (abs(rayDir.y) < 1e-5) tY = 1e6;

  float tWall = min(tBack, min(tX, tY));
  vec3 hitPos = vec3(
    clamp(roomUv.x + rayDir.x * tWall, 0.0, 1.0),
    clamp(roomUv.y + rayDir.y * tWall, 0.0, 1.0),
    clamp(rayDir.z * tWall, 0.0, roomDepth)
  );
  float zNorm = hitPos.z / roomDepth;

  // Surface classification & [0,1]^2 surface UV
  vec2 surfUv = hitPos.xy;
  vec3 surfaceAlbedo = vec3(0.46, 0.42, 0.37);
  float ceilingGlow = 0.0;

  if (tWall == tY) {
    if (rayDir.y > 0.0) {
      // Ceiling with recessed luminaire
      surfUv = vec2(hitPos.x, 1.0 - zNorm);
      float lampRect = prBoxMask(surfUv, vec2(0.32, 0.34), vec2(0.68, 0.66));
      surfaceAlbedo = vec3(0.62, 0.60, 0.56);
      ceilingGlow = lampRect * 1.45;
    } else {
      // Hardwood / tiled floor
      surfUv = vec2(hitPos.x, zNorm);
      float planks = 0.86 + 0.14 * sin(surfUv.x * 48.0 + floor(surfUv.y * 10.0) * 1.7);
      surfaceAlbedo = vec3(0.24, 0.17, 0.12) * planks;
    }
  } else if (tWall == tX) {
    // Left / right walls with baseboard & trim
    surfUv = vec2(rayDir.x > 0.0 ? 1.0 - zNorm : zNorm, hitPos.y);
    float baseboard = smoothstep(0.08, 0.11, hitPos.y);
    vec3 tintA = mix(vec3(0.42, 0.39, 0.35), vec3(0.34, 0.40, 0.44), hWarm);
    surfaceAlbedo = mix(vec3(0.18, 0.16, 0.14), tintA, baseboard);
  } else {
    // Back wall with wainscot, framed poster/artwork, & shelving accents
    surfUv = hitPos.xy;
    float wainscot = smoothstep(0.28, 0.32, hitPos.y);
    float artwork = prBoxMask(surfUv, vec2(0.28, 0.44), vec2(0.72, 0.80));
    float artInner = prBoxMask(surfUv, vec2(0.32, 0.48), vec2(0.68, 0.76));
    vec3 wallBase = mix(vec3(0.30, 0.26, 0.23), vec3(0.50, 0.47, 0.42), wainscot);
    vec3 artColor = mix(vec3(0.18, 0.30, 0.46), vec3(0.62, 0.34, 0.22), hWarm);
    surfaceAlbedo = mix(wallBase, vec3(0.10, 0.09, 0.08), artwork * 0.85);
    surfaceAlbedo = mix(surfaceAlbedo, artColor, artInner);
  }

  vec2 atlasUv = (vec2(cellCol, cellRow) + clamp(surfUv, vec2(0.01), vec2(0.99))) / grid;
${
  useAtlas
    ? `  vec3 atlasSample = texture(u_atlas, atlasUv).rgb;
  surfaceAlbedo = mix(surfaceAlbedo, atlasSample, 0.88);`
    : `  float cellAccent = 0.88 + 0.22 * fract(sin(dot(atlasUv * 19.0, vec2(12.9898, 78.233))) * 43758.5453);
  surfaceAlbedo *= mix(1.0, cellAccent, 0.12);`
}

  // Interior lighting: warm apartment (2700K) to crisp office (5200K)
  vec3 lampColor = mix(vec3(1.18, 0.74, 0.38), vec3(0.84, 0.94, 1.12), smoothstep(0.45, 0.95, hWarm));
  vec3 lightPos = vec3(0.5, 0.88, roomDepth * 0.5);
  float lightDist = length(hitPos - lightPos);
  float atten = 1.0 / (0.35 + lightDist * lightDist * 1.15);
  float depthAo = mix(1.0, 0.62, zNorm * 0.85);

  vec3 ambientLit = mix(vec3(0.035, 0.045, 0.065), vec3(0.14, 0.13, 0.12), isLit);
  vec3 roomColor = surfaceAlbedo * (ambientLit + lampColor * atten * 1.45 * isLit) * depthAo
    + lampColor * ceilingGlow * isLit;

  // Spider-Man-style mid-room furniture depth card
  if (midPlaneOn > 0.5) {
    float zMid = roomDepth * midPlaneFrac;
    float tMid = zMid / rayDir.z;
    if (tMid < tWall) {
      vec2 midUv = roomUv + rayDir.xy * tMid;
      if (midUv.x >= 0.0 && midUv.x <= 1.0 && midUv.y >= 0.0 && midUv.y <= 1.0) {
        float furnMask = prFurnitureMask(midUv, roomVariant);
        if (furnMask > 0.5) {
          float edgeRim = smoothstep(0.20, 0.85, midUv.y);
          vec3 furnBase = mix(vec3(0.07, 0.065, 0.06), vec3(0.22, 0.19, 0.16), edgeRim);
          vec3 furnShaded = furnBase * (ambientLit + lampColor * 0.78 * isLit);
          // Optional warm glowing monitor / lamp shade accent on mid-card
          float glowSpot = prBoxMask(midUv, vec2(0.36, 0.35), vec2(0.64, 0.50)) * (1.0 - step(0.5, roomVariant));
          furnShaded += vec3(0.35, 0.65, 0.95) * glowSpot * isLit * 0.85;
          roomColor = mix(roomColor, furnShaded, furnMask * 0.94);
        }
      }
    }
  }

  // Horizontal Venetian blinds just behind the glazing
  float blindCoverage = clamp(blindsAmt * (0.45 + 0.85 * hBlind), 0.0, 1.0);
  float blindDropMask = step(1.0 - blindCoverage, roomUv.y);
  float slatWave = 0.5 + 0.5 * sin(roomUv.y * 165.0);
  float slatMask = blindDropMask * smoothstep(0.18, 0.55, slatWave);
  vec3 blindColor = vec3(0.32, 0.30, 0.28) * (vec3(0.12, 0.14, 0.18) + lampColor * 0.55 * isLit);
  roomColor = mix(roomColor, blindColor, slatMask * 0.86);

  // Outer glazing PBR Fresnel reflection
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = glassF0 + (1.0 - glassF0) * pow(max(1.0 - ndotv, 1e-5), 5.0);
  vec3 R = reflect(-V, N);
  float skyGrad = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 extSky = mix(vec3(0.05, 0.07, 0.11), vec3(0.34, 0.44, 0.58), pow(max(skyGrad, 1e-5), 0.85));
  vec3 sunDir = normalize(vec3(0.45, 0.68, 0.58));
  float specPow = mix(180.0, 16.0, glassRough * 2.0);
  float glassSpec = pow(max(dot(R, sunDir), 0.0), specPow) * 0.75;
  vec3 glazed = mix(roomColor, extSky, fresnel * (1.0 - glassRough * 0.5)) + vec3(0.95, 0.96, 1.0) * glassSpec * fresnel;

  // Outer frame & window mullions
  vec2 mulUv = fract(roomUv * mullionGrid);
  float mulBar = max(
    1.0 - smoothstep(0.022, 0.036, min(mulUv.x, 1.0 - mulUv.x)),
    1.0 - smoothstep(0.022, 0.036, min(mulUv.y, 1.0 - mulUv.y))
  );
  float outerFrame = max(
    1.0 - smoothstep(0.035, 0.055, min(roomUv.x, 1.0 - roomUv.x)),
    1.0 - smoothstep(0.035, 0.055, min(roomUv.y, 1.0 - roomUv.y))
  );
  float frameMask = clamp(max(mulBar, outerFrame), 0.0, 1.0);
  vec3 frameColor = vec3(0.08, 0.09, 0.11) * (0.65 + 0.35 * max(N.y, 0.0));

  vec3 finalColor = mix(glazed, frameColor, frameMask);
  outColor = vec4(max(finalColor, vec3(0.0)), 1.0);
}
`;
}

function buildParallaxRoomFragmentWgsl(useAtlas: boolean): string {
  return /* wgsl */ `/* @aura3d-bindings */
struct ParallaxRoomVertexOutput {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

fn prHash21(p: vec2<f32>) -> f32 {
  var q = fract(p * vec2<f32>(127.1, 311.7));
  q = q + vec2<f32>(dot(q, q.yx + vec2<f32>(33.33)));
  return fract((q.x + q.y) * q.x);
}

fn prBoxMask(uv: vec2<f32>, lo: vec2<f32>, hi: vec2<f32>) -> f32 {
  let a = step(lo, uv);
  let b = step(uv, hi);
  return a.x * a.y * b.x * b.y;
}

fn prFurnitureMask(uv: vec2<f32>, variant: f32) -> f32 {
  if (variant < 0.5) {
    let deskTop = prBoxMask(uv, vec2<f32>(0.14, 0.24), vec2<f32>(0.86, 0.30));
    let legL = prBoxMask(uv, vec2<f32>(0.18, 0.00), vec2<f32>(0.23, 0.25));
    let legR = prBoxMask(uv, vec2<f32>(0.77, 0.00), vec2<f32>(0.82, 0.25));
    let monitor = prBoxMask(uv, vec2<f32>(0.34, 0.33), vec2<f32>(0.66, 0.52));
    let stand = prBoxMask(uv, vec2<f32>(0.47, 0.29), vec2<f32>(0.53, 0.34));
    return max(max(deskTop, max(legL, legR)), max(monitor, stand));
  } else if (variant < 1.5) {
    let sofaBase = prBoxMask(uv, vec2<f32>(0.16, 0.04), vec2<f32>(0.72, 0.24));
    let sofaBack = prBoxMask(uv, vec2<f32>(0.20, 0.22), vec2<f32>(0.68, 0.38));
    let pole = prBoxMask(uv, vec2<f32>(0.80, 0.00), vec2<f32>(0.83, 0.64));
    let shade = prBoxMask(uv, vec2<f32>(0.73, 0.62), vec2<f32>(0.90, 0.74));
    return max(max(sofaBase, sofaBack), max(pole, shade));
  } else if (variant < 2.5) {
    let shelf = prBoxMask(uv, vec2<f32>(0.10, 0.02), vec2<f32>(0.40, 0.76));
    let pot = prBoxMask(uv, vec2<f32>(0.70, 0.02), vec2<f32>(0.84, 0.22));
    let cord = prBoxMask(uv, vec2<f32>(0.49, 0.76), vec2<f32>(0.51, 1.00));
    let shade = prBoxMask(uv, vec2<f32>(0.41, 0.70), vec2<f32>(0.59, 0.78));
    return max(max(shelf, pot), max(cord, shade));
  }
  let tableTop = prBoxMask(uv, vec2<f32>(0.24, 0.24), vec2<f32>(0.76, 0.29));
  let ped = prBoxMask(uv, vec2<f32>(0.46, 0.00), vec2<f32>(0.54, 0.25));
  let chairL = prBoxMask(uv, vec2<f32>(0.12, 0.00), vec2<f32>(0.25, 0.36));
  let chairR = prBoxMask(uv, vec2<f32>(0.75, 0.00), vec2<f32>(0.88, 0.36));
  return max(max(tableTop, ped), max(chairL, chairR));
}

@fragment fn fs_main(input: ParallaxRoomVertexOutput) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);

  let grid = max(aura.u_roomGrid.xy, vec2<f32>(1.0));
  let roomDepth = max(aura.u_roomGrid.z, 0.1);
  let midPlaneFrac = clamp(aura.u_roomGrid.w, 0.1, 0.9);

  let blindsAmt = clamp(aura.u_roomFeatures.x, 0.0, 1.0);
  let nightLitRatio = clamp(aura.u_roomFeatures.y, 0.0, 1.0);
  let midPlaneOn = aura.u_roomFeatures.z;
  let seed = aura.u_roomFeatures.w;

  let mullionGrid = max(aura.u_mullionParams.xy, vec2<f32>(1.0));
  let glassRough = clamp(aura.u_mullionParams.z, 0.02, 0.5);
  let glassF0 = clamp(aura.u_mullionParams.w, 0.01, 0.25);

  let upRef = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 1.0, 0.0), abs(N.y) < 0.95);
  let T = normalize(cross(upRef, N));
  let B = cross(N, T);

  let tileId = floor(input.vUv) + floor(input.vWorldPos.xz * 0.25);
  let roomUv = clamp(fract(input.vUv), vec2<f32>(0.0005), vec2<f32>(0.9995));

  let hCell = prHash21(tileId + vec2<f32>(seed * 0.13, seed * 0.71));
  let hLit = prHash21(tileId * 1.73 + vec2<f32>(19.1, seed * 0.37));
  let hWarm = prHash21(tileId * 2.41 + vec2<f32>(7.3, seed * 0.53));
  let hBlind = prHash21(tileId * 3.17 + vec2<f32>(31.7, seed * 0.19));

  let totalCells = grid.x * grid.y;
  let cellIdx = min(totalCells - 1.0, floor(hCell * totalCells));
  let cellCol = floor(cellIdx - floor(cellIdx / grid.x) * grid.x);
  let cellRow = floor(cellIdx / grid.x);
  let isLit = step(hLit, nightLitRatio) * step(0.0001, nightLitRatio);
  let roomVariant = floor(cellIdx - floor(cellIdx * 0.25) * 4.0);

  let rayDir = normalize(vec3<f32>(-dot(V, T), -dot(V, B), max(dot(V, N), 0.08)));
  let tBack = roomDepth / rayDir.z;
  let rx = select(rayDir.x, 1e-5, abs(rayDir.x) < 1e-5);
  let ry = select(rayDir.y, 1e-5, abs(rayDir.y) < 1e-5);
  let tXRaw = (select(0.0, 1.0, rayDir.x > 0.0) - roomUv.x) / rx;
  let tYRaw = (select(0.0, 1.0, rayDir.y > 0.0) - roomUv.y) / ry;
  let tX = select(tXRaw, 1e6, abs(rayDir.x) < 1e-5);
  let tY = select(tYRaw, 1e6, abs(rayDir.y) < 1e-5);

  let tWall = min(tBack, min(tX, tY));
  let hitPos = vec3<f32>(
    clamp(roomUv.x + rayDir.x * tWall, 0.0, 1.0),
    clamp(roomUv.y + rayDir.y * tWall, 0.0, 1.0),
    clamp(rayDir.z * tWall, 0.0, roomDepth)
  );
  let zNorm = hitPos.z / roomDepth;

  var surfUv = hitPos.xy;
  var surfaceAlbedo = vec3<f32>(0.46, 0.42, 0.37);
  var ceilingGlow = 0.0;

  if (tWall == tY) {
    if (rayDir.y > 0.0) {
      surfUv = vec2<f32>(hitPos.x, 1.0 - zNorm);
      let lampRect = prBoxMask(surfUv, vec2<f32>(0.32, 0.34), vec2<f32>(0.68, 0.66));
      surfaceAlbedo = vec3<f32>(0.62, 0.60, 0.56);
      ceilingGlow = lampRect * 1.45;
    } else {
      surfUv = vec2<f32>(hitPos.x, zNorm);
      let planks = 0.86 + 0.14 * sin(surfUv.x * 48.0 + floor(surfUv.y * 10.0) * 1.7);
      surfaceAlbedo = vec3<f32>(0.24, 0.17, 0.12) * planks;
    }
  } else if (tWall == tX) {
    surfUv = vec2<f32>(select(zNorm, 1.0 - zNorm, rayDir.x > 0.0), hitPos.y);
    let baseboard = smoothstep(0.08, 0.11, hitPos.y);
    let tintA = mix(vec3<f32>(0.42, 0.39, 0.35), vec3<f32>(0.34, 0.40, 0.44), hWarm);
    surfaceAlbedo = mix(vec3<f32>(0.18, 0.16, 0.14), tintA, baseboard);
  } else {
    surfUv = hitPos.xy;
    let wainscot = smoothstep(0.28, 0.32, hitPos.y);
    let artwork = prBoxMask(surfUv, vec2<f32>(0.28, 0.44), vec2<f32>(0.72, 0.80));
    let artInner = prBoxMask(surfUv, vec2<f32>(0.32, 0.48), vec2<f32>(0.68, 0.76));
    let wallBase = mix(vec3<f32>(0.30, 0.26, 0.23), vec3<f32>(0.50, 0.47, 0.42), wainscot);
    let artColor = mix(vec3<f32>(0.18, 0.30, 0.46), vec3<f32>(0.62, 0.34, 0.22), hWarm);
    surfaceAlbedo = mix(wallBase, vec3<f32>(0.10, 0.09, 0.08), artwork * 0.85);
    surfaceAlbedo = mix(surfaceAlbedo, artColor, artInner);
  }

  let atlasUv = (vec2<f32>(cellCol, cellRow) + clamp(surfUv, vec2<f32>(0.01), vec2<f32>(0.99))) / grid;
${
  useAtlas
    ? `  let atlasSample = textureSample(u_atlasTexture, u_atlasSampler, atlasUv).rgb;
  surfaceAlbedo = mix(surfaceAlbedo, atlasSample, 0.88);`
    : `  let cellAccent = 0.88 + 0.22 * fract(sin(dot(atlasUv * 19.0, vec2<f32>(12.9898, 78.233))) * 43758.5453);
  surfaceAlbedo = surfaceAlbedo * mix(1.0, cellAccent, 0.12);`
}

  let lampColor = mix(vec3<f32>(1.18, 0.74, 0.38), vec3<f32>(0.84, 0.94, 1.12), smoothstep(0.45, 0.95, hWarm));
  let lightPos = vec3<f32>(0.5, 0.88, roomDepth * 0.5);
  let lightDist = length(hitPos - lightPos);
  let atten = 1.0 / (0.35 + lightDist * lightDist * 1.15);
  let depthAo = mix(1.0, 0.62, zNorm * 0.85);

  let ambientLit = mix(vec3<f32>(0.035, 0.045, 0.065), vec3<f32>(0.14, 0.13, 0.12), isLit);
  var roomColor = surfaceAlbedo * (ambientLit + lampColor * atten * 1.45 * isLit) * depthAo
    + lampColor * ceilingGlow * isLit;

  if (midPlaneOn > 0.5) {
    let zMid = roomDepth * midPlaneFrac;
    let tMid = zMid / rayDir.z;
    if (tMid < tWall) {
      let midUv = roomUv + rayDir.xy * tMid;
      if (midUv.x >= 0.0 && midUv.x <= 1.0 && midUv.y >= 0.0 && midUv.y <= 1.0) {
        let furnMask = prFurnitureMask(midUv, roomVariant);
        if (furnMask > 0.5) {
          let edgeRim = smoothstep(0.20, 0.85, midUv.y);
          let furnBase = mix(vec3<f32>(0.07, 0.065, 0.06), vec3<f32>(0.22, 0.19, 0.16), edgeRim);
          var furnShaded = furnBase * (ambientLit + lampColor * 0.78 * isLit);
          let glowSpot = prBoxMask(midUv, vec2<f32>(0.36, 0.35), vec2<f32>(0.64, 0.50)) * (1.0 - step(0.5, roomVariant));
          furnShaded = furnShaded + vec3<f32>(0.35, 0.65, 0.95) * glowSpot * isLit * 0.85;
          roomColor = mix(roomColor, furnShaded, furnMask * 0.94);
        }
      }
    }
  }

  let blindCoverage = clamp(blindsAmt * (0.45 + 0.85 * hBlind), 0.0, 1.0);
  let blindDropMask = step(1.0 - blindCoverage, roomUv.y);
  let slatWave = 0.5 + 0.5 * sin(roomUv.y * 165.0);
  let slatMask = blindDropMask * smoothstep(0.18, 0.55, slatWave);
  let blindColor = vec3<f32>(0.32, 0.30, 0.28) * (vec3<f32>(0.12, 0.14, 0.18) + lampColor * 0.55 * isLit);
  roomColor = mix(roomColor, blindColor, slatMask * 0.86);

  let ndotv = clamp(dot(N, V), 0.0, 1.0);
  let fresnel = glassF0 + (1.0 - glassF0) * pow(max(1.0 - ndotv, 1e-5), 5.0);
  let R = reflect(-V, N);
  let skyGrad = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
  let extSky = mix(vec3<f32>(0.05, 0.07, 0.11), vec3<f32>(0.34, 0.44, 0.58), pow(max(skyGrad, 1e-5), 0.85));
  let sunDir = normalize(vec3<f32>(0.45, 0.68, 0.58));
  let specPow = mix(180.0, 16.0, glassRough * 2.0);
  let glassSpec = pow(max(dot(R, sunDir), 0.0), specPow) * 0.75;
  let glazed = mix(roomColor, extSky, fresnel * (1.0 - glassRough * 0.5)) + vec3<f32>(0.95, 0.96, 1.0) * glassSpec * fresnel;

  let mulUv = fract(roomUv * mullionGrid);
  let mulBar = max(
    1.0 - smoothstep(0.022, 0.036, min(mulUv.x, 1.0 - mulUv.x)),
    1.0 - smoothstep(0.022, 0.036, min(mulUv.y, 1.0 - mulUv.y))
  );
  let outerFrame = max(
    1.0 - smoothstep(0.035, 0.055, min(roomUv.x, 1.0 - roomUv.x)),
    1.0 - smoothstep(0.035, 0.055, min(roomUv.y, 1.0 - roomUv.y))
  );
  let frameMask = clamp(max(mulBar, outerFrame), 0.0, 1.0);
  let frameColor = vec3<f32>(0.08, 0.09, 0.11) * (0.65 + 0.35 * max(N.y, 0.0));

  let finalColor = mix(glazed, frameColor, frameMask);
  return vec4<f32>(max(finalColor, vec3<f32>(0.0)), 1.0);
}
`;
}

export const PARALLAX_ROOM_FRAGMENT_GLSL = buildParallaxRoomFragmentGlsl(false);
export const PARALLAX_ROOM_FRAGMENT_WGSL = buildParallaxRoomFragmentWgsl(false);
export const PARALLAX_ROOM_ATLAS_FRAGMENT_GLSL = buildParallaxRoomFragmentGlsl(true);
export const PARALLAX_ROOM_ATLAS_FRAGMENT_WGSL = buildParallaxRoomFragmentWgsl(true);

/** Dual GLSL ES 3.00 vertex/fragment stages for 1-quad ray-box parallax interior rooms. */
export const PARALLAX_ROOM_GLSL: ParallaxRoomShaderStages = Object.freeze({
  vertex: PARALLAX_ROOM_VERTEX_GLSL,
  fragment: PARALLAX_ROOM_FRAGMENT_GLSL
});

/** Dual WebGPU WGSL vertex/fragment stages for 1-quad ray-box parallax interior rooms. */
export const PARALLAX_ROOM_WGSL: ParallaxRoomShaderStages = Object.freeze({
  vertex: PARALLAX_ROOM_VERTEX_WGSL,
  fragment: PARALLAX_ROOM_FRAGMENT_WGSL
});

/** Atlas-sampling GLSL ES 3.00 stages (`u_atlas` sampler2D bound). */
export const PARALLAX_ROOM_ATLAS_GLSL: ParallaxRoomShaderStages = Object.freeze({
  vertex: PARALLAX_ROOM_VERTEX_GLSL,
  fragment: PARALLAX_ROOM_ATLAS_FRAGMENT_GLSL
});

/** Atlas-sampling WGSL stages (`u_atlasTexture` / `u_atlasSampler` bound). */
export const PARALLAX_ROOM_ATLAS_WGSL: ParallaxRoomShaderStages = Object.freeze({
  vertex: PARALLAX_ROOM_VERTEX_WGSL,
  fragment: PARALLAX_ROOM_ATLAS_FRAGMENT_WGSL
});

const GLSL_UNIFORM_TYPE_MAP: Readonly<Record<ParallaxRoomUniformType, string>> = Object.freeze({
  f32: "float",
  i32: "int",
  u32: "uint",
  bool: "bool",
  vec2: "vec2",
  vec3: "vec3",
  vec4: "vec4"
});

function buildStandaloneParallaxRoomGlsl(
  stages: ParallaxRoomShaderStages,
  uniforms: Readonly<Record<string, ParallaxRoomUniformSpec>>,
  hasAtlas: boolean
): ParallaxRoomShaderStages {
  const uniformLines = Object.entries(uniforms)
    .map(([name, spec]) => `uniform ${GLSL_UNIFORM_TYPE_MAP[spec.type]} ${name};`);
  if (hasAtlas) {
    uniformLines.push("uniform sampler2D u_atlas;");
  }
  const uniformBlock = uniformLines.join("\n");

  const vertexPrelude = `#version 300 es
precision highp float;
precision highp int;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${uniformBlock}
`;

  const fragmentPrelude = `#version 300 es
precision highp float;
precision highp int;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${uniformBlock}
`;

  return Object.freeze({
    vertex: `${vertexPrelude}${stages.vertex}`,
    fragment: `${fragmentPrelude}${stages.fragment}`
  });
}

/**
 * Create a validated dual WGSL + GLSL ES 3.00 shader specification for 1-quad
 * tangent-space ray-box parallax interior room mapping.
 */
export function createParallaxRoomShaderSpec(options: ParallaxRoomOptions = {}): ParallaxRoomShaderSpec {
  const grid = assertIntGrid(options.grid, [4, 4], 1, 16, "grid");
  const depth = assertFiniteRange(options.depth ?? 1.25, 0, 8, "depth", true);
  const blinds = assertFiniteRange(options.blinds ?? 0.25, 0, 1, "blinds");
  const mullions = assertIntGrid(options.mullions, [2, 2], 1, 12, "mullions");
  const nightLitRatio = assertFiniteRange(options.nightLitRatio ?? 0.62, 0, 1, "nightLitRatio");
  const midPlane = options.midPlane ?? true;
  const midPlaneDepth = assertFiniteRange(options.midPlaneDepth ?? 0.48, 0.1, 0.9, "midPlaneDepth");
  const seed = options.seed ?? 1337;
  if (typeof seed !== "number" || !Number.isFinite(seed)) {
    throw new RangeError("ParallaxInteriorRoom: seed must be a finite number.");
  }
  const glassRoughness = assertFiniteRange(options.glassRoughness ?? 0.08, 0.02, 0.5, "glassRoughness");
  const glassIor = assertFiniteRange(options.glassIor ?? 1.52, 1.1, 2.2, "glassIor");
  const hasAtlas = options.hasAtlas ?? false;
  const f0Num = (glassIor - 1) / (glassIor + 1);
  const glassF0 = f0Num * f0Num;

  const uniforms: Readonly<Record<string, ParallaxRoomUniformSpec>> = Object.freeze({
    u_roomGrid: Object.freeze({
      type: "vec4" as const,
      value: Object.freeze([grid[0], grid[1], depth, midPlaneDepth] as const)
    }),
    u_roomFeatures: Object.freeze({
      type: "vec4" as const,
      value: Object.freeze([blinds, nightLitRatio, midPlane ? 1 : 0, seed] as const)
    }),
    u_mullionParams: Object.freeze({
      type: "vec4" as const,
      value: Object.freeze([mullions[0], mullions[1], glassRoughness, glassF0] as const)
    })
  });

  const glsl = hasAtlas ? PARALLAX_ROOM_ATLAS_GLSL : PARALLAX_ROOM_GLSL;
  const wgsl = hasAtlas ? PARALLAX_ROOM_ATLAS_WGSL : PARALLAX_ROOM_WGSL;

  return Object.freeze({
    id: "parallax-interior-room",
    glsl,
    standaloneGlsl: buildStandaloneParallaxRoomGlsl(glsl, uniforms, hasAtlas),
    wgsl,
    uniforms,
    metadata: Object.freeze({
      grid,
      depth,
      blinds,
      mullions,
      nightLitRatio,
      midPlane,
      midPlaneDepth,
      seed,
      glassRoughness,
      glassIor,
      glassF0,
      hasAtlas
    })
  });
}
