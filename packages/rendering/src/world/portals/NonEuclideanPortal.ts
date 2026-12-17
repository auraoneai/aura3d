/**
 * Aura3D 6.4.0 — Recursive Oblique-Frustum Non-Euclidean Portals.
 *
 * Implements Eric Lengyel's exact oblique near-plane clipping projection matrix,
 * linked portal teleport transforms supporting arbitrary `scaleRatio` (non-Euclidean
 * scale shifts), recursive portal virtual camera generation up to `maxRecursion`,
 * walk/look/throw aperture traversal detection, and dual GLSL ES 3.00 + WGSL
 * portal surface shaders.
 *
 * Zero top-level side effects, zero stubs, zero Three.js.
 */

export type PortalVec3 = readonly [number, number, number];
export type PortalPlane = readonly [number, number, number, number];
export type PortalUniformType = "f32" | "i32" | "u32" | "bool" | "vec2" | "vec3" | "vec4";

export interface PortalUniformSpec {
  readonly type: PortalUniformType;
  readonly value: number | boolean | readonly number[];
}

export interface PortalTransformSpec {
  readonly id: string;
  readonly linkedTo: string;
  /** World-space portal aperture `[width, height]` (both > 0). */
  readonly size: readonly [number, number];
  /** Portal center position in world space (default `[0, 0, 0]`). */
  readonly position?: PortalVec3;
  /** Unit outward front normal (default `[0, 0, 1]`). */
  readonly normal?: PortalVec3;
  /** Unit up axis lying on the portal plane (default `[0, 1, 0]`). */
  readonly up?: PortalVec3;
  /** Scale multiplier applied when passing through this portal to its twin (default 1.0, > 0). */
  readonly scaleRatio?: number;
  /** Maximum recursive portal render depth in [0, 8] (default 3). */
  readonly maxRecursion?: number;
}

export interface RecursivePortalView {
  readonly depth: number;
  readonly virtualCameraWorldMatrix: Float32Array;
  readonly obliqueProjectionMatrix: Float32Array;
  readonly viewSpaceClipPlane: PortalPlane;
  readonly effectiveScaleRatio: number;
}

export interface PortalTraversalResult {
  readonly crossed: boolean;
  readonly position: [number, number, number];
  readonly velocity: [number, number, number];
  readonly scaleRatio: number;
  readonly teleportMatrix: Float32Array;
}

export interface PortalSurfaceShaderSpec {
  readonly id: "non-euclidean-portal";
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly uniforms: Readonly<Record<string, PortalUniformSpec>>;
  readonly metadata: Readonly<Record<string, unknown>>;
}

function assertFinite(v: number, name: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new RangeError(`${name} must be a finite number.`);
  }
  return v;
}

function assertPositiveFinite(v: number, name: string): number {
  assertFinite(v, name);
  if (v <= 0) throw new RangeError(`${name} must be positive and finite (got ${v}).`);
  return v;
}

function normalize3(v: PortalVec3, label: string): [number, number, number] {
  assertFinite(v[0], `${label}[0]`);
  assertFinite(v[1], `${label}[1]`);
  assertFinite(v[2], `${label}[2]`);
  const len = Math.hypot(v[0], v[1], v[2]);
  if (len <= 1e-8) throw new RangeError(`${label} must be a non-zero vector.`);
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross3(a: PortalVec3, b: PortalVec3): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function dot3(a: PortalVec3, b: PortalVec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function sgn(x: number): number {
  return x > 0 ? 1 : x < 0 ? -1 : 0;
}

/** Multiplies two column-major 4×4 matrices `out = A * B`. */
export function multiplyMat4(a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col += 1) {
    const b0 = b[col * 4]!;
    const b1 = b[col * 4 + 1]!;
    const b2 = b[col * 4 + 2]!;
    const b3 = b[col * 4 + 3]!;
    for (let row = 0; row < 4; row += 1) {
      out[col * 4 + row] =
        a[row]! * b0 +
        a[4 + row]! * b1 +
        a[8 + row]! * b2 +
        a[12 + row]! * b3;
    }
  }
  return out;
}

/** Inverts a general affine column-major 4×4 matrix (rotation + uniform/non-uniform scale + translation). */
export function invertAffineMat4(m: ArrayLike<number>): Float32Array {
  const a00 = m[0]!, a01 = m[4]!, a02 = m[8]!;
  const a10 = m[1]!, a11 = m[5]!, a12 = m[9]!;
  const a20 = m[2]!, a21 = m[6]!, a22 = m[10]!;
  const tx = m[12]!, ty = m[13]!, tz = m[14]!;

  const c00 = a11 * a22 - a12 * a21;
  const c01 = -(a10 * a22 - a12 * a20);
  const c02 = a10 * a21 - a11 * a20;
  const c10 = -(a01 * a22 - a02 * a21);
  const c11 = a00 * a22 - a02 * a20;
  const c12 = -(a00 * a21 - a01 * a20);
  const c20 = a01 * a12 - a02 * a11;
  const c21 = -(a00 * a12 - a02 * a10);
  const c22 = a00 * a11 - a01 * a10;

  const det = a00 * c00 + a01 * c01 + a02 * c02;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    throw new RangeError("invertAffineMat4: matrix is singular.");
  }
  const invDet = 1 / det;

  const out = new Float32Array(16);
  // Transpose of cofactor matrix divided by det
  out[0] = c00 * invDet; out[1] = c01 * invDet; out[2] = c02 * invDet; out[3] = 0;
  out[4] = c10 * invDet; out[5] = c11 * invDet; out[6] = c12 * invDet; out[7] = 0;
  out[8] = c20 * invDet; out[9] = c21 * invDet; out[10] = c22 * invDet; out[11] = 0;
  out[12] = -(out[0] * tx + out[4] * ty + out[8] * tz);
  out[13] = -(out[1] * tx + out[5] * ty + out[9] * tz);
  out[14] = -(out[2] * tx + out[6] * ty + out[10] * tz);
  out[15] = 1;
  return out;
}

/** Builds an orthonormal column-major 4×4 world transform matrix for a portal frame. */
export function buildPortalWorldMatrix(portal: PortalTransformSpec): Float32Array {
  validatePortalSpec(portal);
  const pos = portal.position ?? [0, 0, 0];
  const n = normalize3(portal.normal ?? [0, 0, 1], "portal.normal");
  const upHint = normalize3(portal.up ?? [0, 1, 0], "portal.up");
  let right = cross3(upHint, n);
  if (Math.hypot(right[0], right[1], right[2]) < 1e-5) {
    right = cross3([1, 0, 0], n);
  }
  const r = normalize3(right, "portal.right");
  const u = normalize3(cross3(n, r), "portal.orthoUp");

  return new Float32Array([
    r[0], r[1], r[2], 0,
    u[0], u[1], u[2], 0,
    n[0], n[1], n[2], 0,
    pos[0], pos[1], pos[2], 1
  ]);
}

export function validatePortalSpec(portal: PortalTransformSpec): void {
  if (!portal || typeof portal.id !== "string" || portal.id.trim().length === 0) {
    throw new RangeError("Portal requires a non-empty string id.");
  }
  if (typeof portal.linkedTo !== "string" || portal.linkedTo.trim().length === 0) {
    throw new RangeError(`Portal "${portal.id}" requires a non-empty string linkedTo.`);
  }
  if (!Array.isArray(portal.size) || portal.size.length !== 2) {
    throw new RangeError(`Portal "${portal.id}" requires size: [width, height].`);
  }
  assertPositiveFinite(portal.size[0], `portal(${portal.id}).size[0]`);
  assertPositiveFinite(portal.size[1], `portal(${portal.id}).size[1]`);
  if (portal.scaleRatio !== undefined) {
    assertPositiveFinite(portal.scaleRatio, `portal(${portal.id}).scaleRatio`);
  }
  if (portal.maxRecursion !== undefined) {
    if (!Number.isInteger(portal.maxRecursion) || portal.maxRecursion < 0 || portal.maxRecursion > 8) {
      throw new RangeError(`portal(${portal.id}).maxRecursion must be an integer in [0, 8].`);
    }
  }
}

/**
 * Computes Eric Lengyel's exact oblique near-plane clipping projection matrix.
 *
 * Replaces row 2 of the column-major perspective projection matrix `P` so that
 * every view-space point `p` satisfying `dot(clipPlaneViewSpace, [p, 1]) == 0`
 * maps strictly to the near clip plane (`z_ndc = -1` for OpenGL/WebGL2, or
 * `z_ndc = 0` when `zeroToOne = true`), clipping geometry behind the portal plane
 * cleanly without extra clip-plane state.
 */
export function computeObliqueProjectionMatrix(
  projectionMatrix: ArrayLike<number>,
  clipPlaneViewSpace: PortalPlane,
  options: { readonly zeroToOne?: boolean } = {}
): Float32Array {
  if (!projectionMatrix || projectionMatrix.length < 16) {
    throw new RangeError("computeObliqueProjectionMatrix requires a 16-element column-major projection matrix.");
  }
  const out = new Float32Array(16);
  for (let i = 0; i < 16; i += 1) {
    const v = projectionMatrix[i]!;
    if (!Number.isFinite(v)) {
      throw new RangeError(`computeObliqueProjectionMatrix: non-finite entry at index ${i}.`);
    }
    out[i] = v;
  }
  if (Math.abs(out[0]!) < 1e-8 || Math.abs(out[5]!) < 1e-8 || Math.abs(out[14]!) < 1e-8) {
    throw new RangeError("computeObliqueProjectionMatrix: degenerate perspective projection matrix.");
  }

  const cx = assertFinite(clipPlaneViewSpace[0], "clipPlane[0]");
  const cy = assertFinite(clipPlaneViewSpace[1], "clipPlane[1]");
  const cz = assertFinite(clipPlaneViewSpace[2], "clipPlane[2]");
  const cw = assertFinite(clipPlaneViewSpace[3], "clipPlane[3]");
  const nLen = Math.hypot(cx, cy, cz);
  if (nLen <= 1e-8) {
    throw new RangeError("computeObliqueProjectionMatrix: clipPlane normal must be non-zero.");
  }

  // Far corner q of view frustum opposite clipPlane normal (supports shifted/asymmetric P)
  const qx = (sgn(cx) + out[8]!) / out[0]!;
  const qy = (sgn(cy) + out[9]!) / out[5]!;
  const qz = -1.0;
  const qw = (1.0 + out[10]!) / out[14]!;

  const dotCQ = cx * qx + cy * qy + cz * qz + cw * qw;
  if (Math.abs(dotCQ) < 1e-8) {
    throw new RangeError("computeObliqueProjectionMatrix: clipPlane is degenerate relative to frustum corner.");
  }

  if (options.zeroToOne) {
    // WebGPU [0, 1] NDC depth: near plane maps to z_clip = 0 -> row2 = c * (1 / dot(c, q))
    const scale = 1.0 / dotCQ;
    out[2] = cx * scale;
    out[6] = cy * scale;
    out[10] = cz * scale;
    out[14] = cw * scale;
  } else {
    // OpenGL / WebGL2 [-1, 1] NDC depth: row2 = c * (2 / dot(c, q)) - row3
    const scale = 2.0 / dotCQ;
    out[2] = cx * scale - out[3]!;
    out[6] = cy * scale - out[7]!;
    out[10] = cz * scale - out[11]!;
    out[14] = cw * scale - out[15]!;
  }

  return out;
}

/**
 * Computes the exact 4×4 column-major teleport transform mapping world-space
 * coordinates, orientations, and velocities from `sourcePortal` to `targetPortal`
 * with optional non-Euclidean `scaleRatio`:
 * `M_teleport = M_target * R_y(pi) * S(scaleRatio) * inv(M_source)`.
 */
export function computePortalTeleportTransform(
  sourcePortal: PortalTransformSpec,
  targetPortal: PortalTransformSpec,
  options: { readonly scaleRatio?: number } = {}
): Float32Array {
  const mSource = buildPortalWorldMatrix(sourcePortal);
  const mTarget = buildPortalWorldMatrix(targetPortal);
  const s = assertPositiveFinite(options.scaleRatio ?? sourcePortal.scaleRatio ?? 1.0, "scaleRatio");

  // 180-degree Y rotation so entering front of source exits front of target + uniform scaleRatio
  const rotScale = new Float32Array([
    -s, 0, 0, 0,
    0, s, 0, 0,
    0, 0, -s, 0,
    0, 0, 0, 1
  ]);
  const invSource = invertAffineMat4(mSource);
  return multiplyMat4(multiplyMat4(mTarget, rotScale), invSource);
}

/** Transforms a 3D world point through a portal teleport 4×4 matrix. */
export function transformPointThroughPortal(
  point: PortalVec3,
  teleportMatrix: ArrayLike<number>
): [number, number, number] {
  const x = assertFinite(point[0], "point[0]");
  const y = assertFinite(point[1], "point[1]");
  const z = assertFinite(point[2], "point[2]");
  return [
    teleportMatrix[0]! * x + teleportMatrix[4]! * y + teleportMatrix[8]! * z + teleportMatrix[12]!,
    teleportMatrix[1]! * x + teleportMatrix[5]! * y + teleportMatrix[9]! * z + teleportMatrix[13]!,
    teleportMatrix[2]! * x + teleportMatrix[6]! * y + teleportMatrix[10]! * z + teleportMatrix[14]!
  ];
}

/** Transforms a 3D direction/velocity vector through a portal teleport 4×4 matrix. */
export function transformDirectionThroughPortal(
  dir: PortalVec3,
  teleportMatrix: ArrayLike<number>,
  normalizeOutput = false
): [number, number, number] {
  const x = assertFinite(dir[0], "dir[0]");
  const y = assertFinite(dir[1], "dir[1]");
  const z = assertFinite(dir[2], "dir[2]");
  const ox = teleportMatrix[0]! * x + teleportMatrix[4]! * y + teleportMatrix[8]! * z;
  const oy = teleportMatrix[1]! * x + teleportMatrix[5]! * y + teleportMatrix[9]! * z;
  const oz = teleportMatrix[2]! * x + teleportMatrix[6]! * y + teleportMatrix[10]! * z;
  if (!normalizeOutput) return [ox, oy, oz];
  const len = Math.hypot(ox, oy, oz) || 1;
  return [ox / len, oy / len, oz / len];
}

/**
 * Generates recursive virtual camera world matrices and oblique-frustum
 * projection matrices for nested portal-within-portal views up to `maxRecursion`.
 */
export function computeRecursivePortalViews(
  cameraWorldMatrix: ArrayLike<number>,
  baseProjectionMatrix: ArrayLike<number>,
  sourcePortal: PortalTransformSpec,
  targetPortal: PortalTransformSpec,
  maxRecursion?: number
): readonly RecursivePortalView[] {
  const depthLimit = maxRecursion ?? sourcePortal.maxRecursion ?? 3;
  if (!Number.isInteger(depthLimit) || depthLimit < 0 || depthLimit > 8) {
    throw new RangeError(`computeRecursivePortalViews: maxRecursion must be an integer in [0, 8] (got ${depthLimit}).`);
  }
  const scaleRatio = sourcePortal.scaleRatio ?? 1.0;
  const teleport = computePortalTeleportTransform(sourcePortal, targetPortal, { scaleRatio });
  const targetPos = targetPortal.position ?? [0, 0, 0];
  const targetNormal = normalize3(targetPortal.normal ?? [0, 0, 1], "targetPortal.normal");

  const views: RecursivePortalView[] = [];
  let currentCam: Float32Array = new Float32Array(cameraWorldMatrix);

  for (let d = 1; d <= depthLimit; d += 1) {
    const virtualCam = multiplyMat4(teleport, currentCam);
    const viewMatrix = invertAffineMat4(virtualCam);

    // Transform target portal plane (n·p - n·p0 = 0) into virtual camera view space
    // In view space, clip plane faces into portal interior (along targetNormal -> view space)
    const ptView = transformPointThroughPortal(targetPos, viewMatrix);
    const nView = transformDirectionThroughPortal(targetNormal, viewMatrix, true);
    // Ensure plane normal faces away from virtual camera (dot(nView, ptView) <= 0 => flip if needed)
    let nx = nView[0], ny = nView[1], nz = nView[2];
    if (nx * ptView[0] + ny * ptView[1] + nz * ptView[2] > 0) {
      nx = -nx; ny = -ny; nz = -nz;
    }
    const planeD = -(nx * ptView[0] + ny * ptView[1] + nz * ptView[2]);
    const viewSpaceClipPlane: PortalPlane = Object.freeze([nx, ny, nz, planeD] as const);
    const obliqueProjectionMatrix = computeObliqueProjectionMatrix(baseProjectionMatrix, viewSpaceClipPlane);

    views.push(Object.freeze({
      depth: d,
      virtualCameraWorldMatrix: virtualCam,
      obliqueProjectionMatrix,
      viewSpaceClipPlane,
      effectiveScaleRatio: Math.pow(scaleRatio, d)
    }));
    currentCam = virtualCam;
  }

  return Object.freeze(views);
}

/**
 * Detects whether a moving entity or thrown object crossed through `sourcePortal`'s
 * rectangular aperture from front (`+normal`) to back (`-normal`) between `prevPos`
 * and `currPos`, returning the seamlessly teleported position, velocity, and scale.
 */
export function checkPortalTraversal(
  prevPos: PortalVec3,
  currPos: PortalVec3,
  velocity: PortalVec3,
  sourcePortal: PortalTransformSpec,
  targetPortal: PortalTransformSpec
): PortalTraversalResult {
  const mSource = buildPortalWorldMatrix(sourcePortal);
  const invSource = invertAffineMat4(mSource);
  const scaleRatio = sourcePortal.scaleRatio ?? 1.0;
  const teleportMatrix = computePortalTeleportTransform(sourcePortal, targetPortal, { scaleRatio });

  const localPrev = transformPointThroughPortal(prevPos, invSource);
  const localCurr = transformPointThroughPortal(currPos, invSource);

  const crossedPlane = localPrev[2] >= 0 && localCurr[2] < 0;
  if (!crossedPlane) {
    return {
      crossed: false,
      position: [currPos[0], currPos[1], currPos[2]],
      velocity: [velocity[0], velocity[1], velocity[2]],
      scaleRatio: 1,
      teleportMatrix
    };
  }

  const denom = localPrev[2] - localCurr[2];
  const t = denom > 1e-9 ? localPrev[2] / denom : 0;
  const hitX = localPrev[0] + (localCurr[0] - localPrev[0]) * t;
  const hitY = localPrev[1] + (localCurr[1] - localPrev[1]) * t;
  const halfW = sourcePortal.size[0] * 0.5;
  const halfH = sourcePortal.size[1] * 0.5;

  if (Math.abs(hitX) <= halfW && Math.abs(hitY) <= halfH) {
    return {
      crossed: true,
      position: transformPointThroughPortal(currPos, teleportMatrix),
      velocity: transformDirectionThroughPortal(velocity, teleportMatrix, false),
      scaleRatio,
      teleportMatrix
    };
  }

  return {
    crossed: false,
    position: [currPos[0], currPos[1], currPos[2]],
    velocity: [velocity[0], velocity[1], velocity[2]],
    scaleRatio: 1,
    teleportMatrix
  };
}

const PORTAL_VERT_GLSL = /* glsl */ `
out vec4 vClipPos;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vClipPos = projectionMatrix * viewMatrix * world;
  vUv = uv;
  gl_Position = vClipPos;
}
`;

const PORTAL_FRAG_GLSL = /* glsl */ `
in vec4 vClipPos;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 screenUv = (vClipPos.xy / max(vClipPos.w, 1e-5)) * 0.5 + 0.5;
  vec2 edge = abs(vUv * 2.0 - 1.0);
  float rim = smoothstep(0.84, 1.0, max(edge.x, edge.y));
  float pulse = 0.85 + 0.15 * sin(uTime * 3.2 + (vUv.x + vUv.y) * 6.28318);
  vec3 interior = mix(u_portalFallbackColor.rgb * 0.7, u_portalFallbackColor.rgb * 1.15, screenUv.y);
  vec3 col = mix(interior, u_portalRimColor.rgb * pulse, rim);
  outColor = vec4(col, 1.0);
}
`;

const PORTAL_VERT_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
struct PortalVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vClipPos: vec4<f32>,
  @location(1) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> PortalVertOut {
  let _unusedN = a_normal;
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * world;
  var out: PortalVertOut;
  out.vClipPos = clip;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(clip);
  return out;
}
`;

const PORTAL_FRAG_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct PortalVertOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vClipPos: vec4<f32>,
  @location(1) vUv: vec2<f32>,
};
@fragment fn fs_main(input: PortalVertOut) -> @location(0) vec4<f32> {
  let screenUv = (input.vClipPos.xy / max(input.vClipPos.w, 1e-5)) * 0.5 + vec2<f32>(0.5);
  let edge = abs(input.vUv * 2.0 - vec2<f32>(1.0));
  let rim = smoothstep(0.84, 1.0, max(edge.x, edge.y));
  let pulse = 0.85 + 0.15 * sin(aura.u_time * 3.2 + (input.vUv.x + input.vUv.y) * 6.28318);
  let interior = mix(aura.u_portalFallbackColor.rgb * 0.7, aura.u_portalFallbackColor.rgb * 1.15, screenUv.y);
  let col = mix(interior, aura.u_portalRimColor.rgb * pulse, rim);
  return vec4<f32>(col, 1.0);
}
`;

/** Builds the dual GLSL ES 3.00 + WGSL surface shader specification for a non-Euclidean portal frame. */
export function createPortalSurfaceShaderSpec(portal: PortalTransformSpec & {
  readonly rimColor?: readonly [number, number, number];
  readonly fallbackColor?: readonly [number, number, number];
}): PortalSurfaceShaderSpec {
  validatePortalSpec(portal);
  const rim = portal.rimColor ?? [0.22, 0.72, 1.0];
  const fallback = portal.fallbackColor ?? [0.06, 0.12, 0.22];
  const uniforms: Readonly<Record<string, PortalUniformSpec>> = Object.freeze({
    u_portalRimColor: Object.freeze({ type: "vec4", value: [rim[0], rim[1], rim[2], 1.0] }),
    u_portalFallbackColor: Object.freeze({ type: "vec4", value: [fallback[0], fallback[1], fallback[2], 1.0] })
  });

  const decls = `uniform vec4 u_portalRimColor;\nuniform vec4 u_portalFallbackColor;`;
  const standaloneGlsl = Object.freeze({
    vertex: `#version 300 es
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
${PORTAL_VERT_GLSL}`,
    fragment: `#version 300 es
precision highp float;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform float uTime;
${decls}
${PORTAL_FRAG_GLSL}`
  });

  return Object.freeze({
    id: "non-euclidean-portal",
    glsl: Object.freeze({ vertex: PORTAL_VERT_GLSL, fragment: PORTAL_FRAG_GLSL }),
    standaloneGlsl,
    wgsl: Object.freeze({ vertex: PORTAL_VERT_WGSL, fragment: PORTAL_FRAG_WGSL }),
    uniforms,
    metadata: Object.freeze({
      id: portal.id,
      linkedTo: portal.linkedTo,
      size: portal.size,
      scaleRatio: portal.scaleRatio ?? 1.0,
      maxRecursion: portal.maxRecursion ?? 3
    })
  });
}
