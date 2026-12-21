import type {
  AuraApp,
  AuraAppTarget,
  AuraCameraSpec,
  AuraColor,
  AuraCreateAppOptions,
  AuraDiagnostics,
  AuraFrameCallback,
  AuraMaterialSpec,
  AuraPrimitiveNode,
  AuraSceneNode,
  AuraSceneSnapshot,
  AuraTransformSpec,
  AuraVec3
} from "../nodes/types.js";
import type { AuraReadyOutcome, AuraRenderTermination, AuraRuntimeNodeHandle, AuraRuntimeNodeRegistry } from "../nodes/types/runtime.js";
import type { AuraSceneBuilder } from "../nodes/scene.js";

/** Exact WebGL2 resource counts for the minimal direct-path kernel (`{0,0,1,2}`). */
export interface DirectWebGL2ResourceCounts {
  readonly framebuffers: number;
  readonly renderbuffers: number;
  readonly programs: number;
  readonly shaders: number;
}

const MINIMAL_PRIMITIVES: ReadonlySet<string> = new Set(["box", "sphere", "plane"]);

const LIGHTING_OR_HOOK_TOKENS = [
  "a3dEnvDiffuse",
  "a3dHemiLight",
  "nDotL",
  "u_clSpecular",
  "clToonBand",
  "clSoftThreshold",
  "vClNormal",
  "vClColor",
  "discard",
  "texture(",
  "textureLod(",
  "texelFetch("
] as const;

const NAMED_COLORS: Readonly<Record<string, readonly [number, number, number]>> = {
  black: [0, 0, 0],
  white: [1, 1, 1],
  red: [1, 0, 0],
  green: [0, 0.5019608, 0],
  blue: [0, 0, 1],
  yellow: [1, 1, 0],
  cyan: [0, 1, 1],
  magenta: [1, 0, 1],
  gray: [0.5019608, 0.5019608, 0.5019608],
  grey: [0.5019608, 0.5019608, 0.5019608],
  orange: [1, 0.6470588, 0]
};

/** Unwrap either an `AuraSceneBuilder` or a plain `AuraSceneSnapshot` without importing `scene.ts`. */
export function normalizeMinimalSnapshot(sceneInput: AuraSceneBuilder | AuraSceneSnapshot): AuraSceneSnapshot {
  if (sceneInput && typeof sceneInput === "object") {
    const maybe = sceneInput as { readonly toJSON?: unknown; readonly snapshot?: unknown };
    if (typeof maybe.toJSON === "function") {
      return (maybe.toJSON as () => AuraSceneSnapshot)();
    }
    if (typeof maybe.snapshot === "function") {
      return (maybe.snapshot as () => AuraSceneSnapshot)();
    }
  }
  return sceneInput as AuraSceneSnapshot;
}

function srgbChannelToLinear(c: number): number {
  const clamped = c < 0 ? 0 : c > 1 ? 1 : c;
  return clamped <= 0.04045 ? clamped / 12.92 : Math.pow((clamped + 0.055) / 1.055, 2.4);
}

function parseColorSrgb(input: AuraColor | undefined, fallback: readonly [number, number, number]): readonly [number, number, number] {
  if (input === undefined || input === null) return fallback;
  if (typeof input === "number" && Number.isFinite(input)) {
    const hex = Math.max(0, Math.min(0xffffff, Math.round(input)));
    return [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255];
  }
  if (typeof input !== "string") return fallback;
  const trimmed = input.trim().toLowerCase();
  if (trimmed in NAMED_COLORS) return NAMED_COLORS[trimmed]!;
  if (trimmed.startsWith("#")) {
    const raw = trimmed.slice(1);
    if (raw.length === 3 || raw.length === 4) {
      const r = parseInt(raw[0]! + raw[0]!, 16);
      const g = parseInt(raw[1]! + raw[1]!, 16);
      const b = parseInt(raw[2]! + raw[2]!, 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r / 255, g / 255, b / 255];
    } else if (raw.length === 6 || raw.length === 8) {
      const r = parseInt(raw.slice(0, 2), 16);
      const g = parseInt(raw.slice(2, 4), 16);
      const b = parseInt(raw.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r / 255, g / 255, b / 255];
    }
  }
  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(trimmed);
  if (rgbMatch) {
    return [
      Math.max(0, Math.min(1, Number(rgbMatch[1]) / 255)),
      Math.max(0, Math.min(1, Number(rgbMatch[2]) / 255)),
      Math.max(0, Math.min(1, Number(rgbMatch[3]) / 255))
    ];
  }
  return fallback;
}

function parseColorLinear(input: AuraColor | undefined, fallback: readonly [number, number, number]): readonly [number, number, number] {
  const [r, g, b] = parseColorSrgb(input, fallback);
  return [srgbChannelToLinear(r), srgbChannelToLinear(g), srgbChannelToLinear(b)];
}

function isMinimalBasicMaterial(materialSpec: AuraMaterialSpec | undefined): boolean {
  if (!materialSpec || typeof materialSpec !== "object") return false;
  const mat = materialSpec as Record<string, unknown>;
  if (
    mat.clipping !== undefined ||
    mat.transparent === true ||
    mat.wireframe === true ||
    (typeof mat.opacity === "number" && mat.opacity < 1) ||
    (mat.alphaMode !== undefined && mat.alphaMode !== "opaque") ||
    mat.blend !== undefined ||
    mat.blendEquation !== undefined ||
    (typeof mat.transmission === "number" && mat.transmission > 0) ||
    mat.clearcoat !== undefined ||
    mat.roughness !== undefined ||
    mat.metalness !== undefined ||
    mat.metallic !== undefined ||
    mat.map !== undefined ||
    mat.normalMap !== undefined ||
    mat.envMap !== undefined ||
    mat.emissive !== undefined ||
    mat.emissiveMap !== undefined ||
    mat.aoMap !== undefined ||
    mat.lightMap !== undefined ||
    mat.alphaMap !== undefined ||
    (typeof mat.alphaTest === "number" && mat.alphaTest > 0) ||
    mat.vertexColors === true ||
    mat.shader !== undefined
  ) {
    return false;
  }

  // Plain synthetic basic/unlit spec.
  if (mat.kind === "basic" || mat.kind === "unlit") {
    return true;
  }

  // `material.basic({ color })` emitted by `buildClassicMaterial("basic", ...)`.
  if (mat.kind === "custom" && mat.custom && typeof mat.custom === "object") {
    const custom = mat.custom as Record<string, unknown>;
    if (custom.transparent === true) return false;
    const aliases = custom.uniformAliases as Record<string, unknown> | undefined;
    const uniforms = custom.uniforms as Record<string, { readonly type?: unknown; readonly value?: unknown } | undefined> | undefined;
    const glsl = custom.glsl as { readonly fragment?: unknown } | undefined;
    if (!aliases || !uniforms || !glsl || typeof glsl.fragment !== "string") return false;
    const aliasKeys = Object.keys(aliases);
    if (aliasKeys.length !== 2 || aliases.color !== "clColor" || aliases.opacity !== "clOpacity") return false;
    const uniformKeys = Object.keys(uniforms);
    if (uniformKeys.length !== 2 || !uniforms.clColor || !uniforms.clOpacity) return false;
    const clColor = uniforms.clColor;
    const clOpacity = uniforms.clOpacity;
    if (
      clColor.type !== "vec3" ||
      !Array.isArray(clColor.value) ||
      clColor.value.length !== 3 ||
      !clColor.value.every((v) => typeof v === "number" && Number.isFinite(v))
    ) {
      return false;
    }
    if (clOpacity.type !== "f32" || clOpacity.value !== 1) return false;
    for (const token of LIGHTING_OR_HOOK_TOKENS) {
      if (glsl.fragment.includes(token)) return false;
    }
    return true;
  }

  return false;
}

function extractLinearColorFromMaterial(materialSpec: AuraMaterialSpec | undefined): readonly [number, number, number] {
  if (!materialSpec || typeof materialSpec !== "object") return [1, 1, 1];
  const mat = materialSpec as Record<string, unknown>;
  if (mat.kind === "custom" && mat.custom && typeof mat.custom === "object") {
    const uniforms = (mat.custom as Record<string, unknown>).uniforms as Record<string, { readonly value?: unknown } | undefined> | undefined;
    const value = uniforms?.clColor?.value;
    if (Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n))) {
      return [value[0] as number, value[1] as number, value[2] as number];
    }
  }
  return parseColorLinear(mat.color as AuraColor | undefined, [1, 1, 1]);
}

function extractSideFromMaterial(materialSpec: AuraMaterialSpec | undefined): "front" | "back" | "double" {
  if (!materialSpec || typeof materialSpec !== "object") return "front";
  const mat = materialSpec as Record<string, unknown>;
  const customSide = mat.custom && typeof mat.custom === "object" ? (mat.custom as Record<string, unknown>).side : undefined;
  const side = customSide ?? mat.side;
  return side === "back" || side === "double" ? side : "front";
}

/**
 * Returns `true` iff this mount qualifies for the zero-overhead minimal WebGL2 direct-path boot kernel:
 * 1. Requested backend is `"webgl2"` (or omitted) AND `options.effects === false`.
 * 2. Environment is explicitly `environments.none()` (no HDRI, no embedded neutral/softbox IBL).
 * 3. Every node is a basic unlit primitive (`box`/`sphere`/`plane` using `material.basic`) or unshadowed basic light
 *    with no shadows, PBR, glTF models, post-processing, physics, particles, XR, or compute.
 */
export function isMinimalDirectWebGL2Scene(
  snapshot: AuraSceneSnapshot,
  options: AuraCreateAppOptions
): boolean {
  if (!snapshot || typeof snapshot !== "object" || !Array.isArray(snapshot.nodes)) return false;
  if (!options || options.effects !== false) return false;
  if (options.worker) return false;
  if (options.physics !== undefined) return false;
  if (options.output !== undefined || options.renderer?.output !== undefined) return false;
  if (options.renderer?.backend !== undefined && options.renderer.backend !== "webgl2") return false;
  if (options.renderer?.qualityProfile === "experimental-webgpu") return false;
  if (options.renderer?.mode !== undefined && options.renderer.mode !== "production") return false;
  if (options.quality !== undefined && options.quality !== "auto" && options.quality !== "safe-basic") return false;
  if (
    options.diagnostics &&
    typeof options.diagnostics === "object" &&
    (options.diagnostics as { readonly overlay?: unknown }).overlay === true
  ) {
    return false;
  }
  const optRecord = options as unknown as Record<string, unknown>;
  if (
    optRecord.xr !== undefined ||
    optRecord.loading !== undefined ||
    optRecord.assets !== undefined ||
    optRecord.qualityRebuild !== undefined ||
    optRecord.formatRegistry !== undefined ||
    optRecord.onAssetError !== undefined
  ) {
    return false;
  }
  if (
    snapshot.backgroundImage !== undefined ||
    snapshot.clipping !== undefined ||
    snapshot.overrideMaterial !== undefined ||
    snapshot.timeline !== undefined ||
    snapshot.physics !== undefined
  ) {
    return false;
  }
  if (snapshot.camera) {
    const cam = snapshot.camera as AuraCameraSpec & Record<string, unknown>;
    if (cam.mode !== undefined && cam.mode !== "perspective") return false;
    if (cam.viewOffset !== undefined || cam.focalLength !== undefined || cam.filmOffset !== undefined) return false;
  }

  let hasNoneEnvironment = false;
  let primitiveCount = 0;

  const inspectNodes = (nodes: readonly AuraSceneNode[]): boolean => {
    for (const raw of nodes) {
      if (!raw || typeof raw !== "object") return false;
      const node = raw as unknown as Record<string, unknown>;
      const kind = node.kind;
      if (kind === "group") {
        if (node.physics !== undefined || node.animation !== undefined || node.clipping !== undefined) return false;
        const children = node.children;
        if (!Array.isArray(children) || !inspectNodes(children as readonly AuraSceneNode[])) return false;
        continue;
      }
      if (kind === "environment") {
        if (
          node.environment !== "none" ||
          node.background === true ||
          node.preset !== undefined ||
          node.url !== undefined ||
          node.texture !== undefined
        ) {
          return false;
        }
        hasNoneEnvironment = true;
        continue;
      }
      if (kind === "light") {
        if (node.shadow !== undefined && node.shadow !== false) return false;
        if (node.castShadow === true) return false;
        continue;
      }
      if (kind === "primitive") {
        const prim = node.primitive;
        if (typeof prim !== "string" || !MINIMAL_PRIMITIVES.has(prim)) return false;
        if (
          node.params !== undefined ||
          node.geometry !== undefined ||
          node.text3D !== undefined ||
          node.lod !== undefined ||
          node.instances !== undefined ||
          node.instanceColors !== undefined ||
          node.physics !== undefined ||
          node.animation !== undefined ||
          node.interaction !== undefined ||
          node.castShadow === true ||
          node.lookAt !== undefined
        ) {
          return false;
        }
        if (!isMinimalBasicMaterial(node.material as AuraMaterialSpec | undefined)) return false;
        primitiveCount += 1;
        continue;
      }
      return false;
    }
    return true;
  };

  if (!inspectNodes(snapshot.nodes)) return false;
  return hasNoneEnvironment && primitiveCount > 0;
}

// ---------------------------------------------------------------------------
// Minimal WebGL2 geometry & math helpers (zero heap allocations per frame)
// ---------------------------------------------------------------------------

interface PrimitiveMeshData {
  readonly positions: Float32Array;
  readonly indices: Uint16Array;
}

function buildBoxMesh(): PrimitiveMeshData {
  const positions = new Float32Array([
    -0.5, -0.5,  0.5,
     0.5, -0.5,  0.5,
     0.5,  0.5,  0.5,
    -0.5,  0.5,  0.5,
    -0.5, -0.5, -0.5,
     0.5, -0.5, -0.5,
     0.5,  0.5, -0.5,
    -0.5,  0.5, -0.5
  ]);
  const indices = new Uint16Array([
    0, 1, 2, 0, 2, 3, // +Z
    5, 4, 7, 5, 7, 6, // -Z
    1, 5, 6, 1, 6, 2, // +X
    4, 0, 3, 4, 3, 7, // -X
    3, 2, 6, 3, 6, 7, // +Y
    4, 5, 1, 4, 1, 0  // -Y
  ]);
  return { positions, indices };
}

function buildPlaneMesh(): PrimitiveMeshData {
  const positions = new Float32Array([
    -0.5, 0,  0.5,
     0.5, 0,  0.5,
     0.5, 0, -0.5,
    -0.5, 0, -0.5
  ]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);
  return { positions, indices };
}

function buildSphereMesh(widthSegments = 24, heightSegments = 16): PrimitiveMeshData {
  const radius = 0.5;
  const vertCount = (heightSegments + 1) * (widthSegments + 1);
  const positions = new Float32Array(vertCount * 3);
  let p = 0;
  for (let iy = 0; iy <= heightSegments; iy += 1) {
    const v = iy / heightSegments;
    const theta = v * Math.PI;
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);
    for (let ix = 0; ix <= widthSegments; ix += 1) {
      const u = ix / widthSegments;
      const phi = u * Math.PI * 2;
      positions[p++] = -radius * Math.cos(phi) * sinTheta;
      positions[p++] = radius * cosTheta;
      positions[p++] = radius * Math.sin(phi) * sinTheta;
    }
  }
  const indices: number[] = [];
  const stride = widthSegments + 1;
  for (let iy = 0; iy < heightSegments; iy += 1) {
    for (let ix = 0; ix < widthSegments; ix += 1) {
      const a = iy * stride + ix + 1;
      const b = iy * stride + ix;
      const c = (iy + 1) * stride + ix;
      const d = (iy + 1) * stride + ix + 1;
      if (iy !== 0) indices.push(a, b, d);
      if (iy !== heightSegments - 1) indices.push(b, c, d);
    }
  }
  return { positions, indices: new Uint16Array(indices) };
}

function setPerspective(out: Float32Array, fovDeg: number, aspect: number, near: number, far: number): void {
  const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / (aspect > 0 ? aspect : 1);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
}

/**
 * `camera.roll` for the minimal kernel: Rodrigues rotation of `up` (made orthogonal to the view axis) by `roll`
 * radians about the eye-to-target axis. Same result as `cameraUpWithRoll` (compiler/camera.ts), inlined so the
 * kernel does not import the compiler camera module.
 */
function rollKernelUp(
  up: readonly [number, number, number],
  eye: readonly [number, number, number],
  target: readonly [number, number, number],
  roll: number | undefined
): readonly [number, number, number] {
  if (typeof roll !== "number" || !Number.isFinite(roll) || roll === 0) return up;
  let kx = target[0] - eye[0], ky = target[1] - eye[1], kz = target[2] - eye[2];
  const kl = Math.hypot(kx, ky, kz);
  if (kl <= 1e-9) return up;
  kx /= kl; ky /= kl; kz /= kl;
  const d = up[0] * kx + up[1] * ky + up[2] * kz;
  let vx = up[0] - kx * d, vy = up[1] - ky * d, vz = up[2] - kz * d;
  const vl = Math.hypot(vx, vy, vz);
  if (vl <= 1e-6) return [0, 1, 0];
  vx /= vl; vy /= vl; vz /= vl;
  const c = Math.cos(roll), s = Math.sin(roll);
  // v is orthogonal to k, so the Rodrigues k(k.v)(1-c) term vanishes.
  return [vx * c + (ky * vz - kz * vy) * s, vy * c + (kz * vx - kx * vz) * s, vz * c + (kx * vy - ky * vx) * s];
}

function setLookAt(
  out: Float32Array,
  eye: readonly [number, number, number],
  target: readonly [number, number, number],
  up: readonly [number, number, number]
): void {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz);
  if (len > 1e-6) {
    zx /= len; zy /= len; zz /= len;
  } else {
    zx = 0; zy = 0; zz = 1;
  }
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  len = Math.hypot(xx, xy, xz);
  if (len > 1e-6) {
    xx /= len; xy /= len; xz /= len;
  } else {
    xx = 1; xy = 0; xz = 0;
  }
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
  out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
  out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
}

function multiplyMat4(out: Float32Array, a: Float32Array, b: Float32Array): void {
  for (let col = 0; col < 4; col += 1) {
    const b0 = b[col * 4]!;
    const b1 = b[col * 4 + 1]!;
    const b2 = b[col * 4 + 2]!;
    const b3 = b[col * 4 + 3]!;
    out[col * 4]     = a[0]! * b0 + a[4]! * b1 + a[8]!  * b2 + a[12]! * b3;
    out[col * 4 + 1] = a[1]! * b0 + a[5]! * b1 + a[9]!  * b2 + a[13]! * b3;
    out[col * 4 + 2] = a[2]! * b0 + a[6]! * b1 + a[10]! * b2 + a[14]! * b3;
    out[col * 4 + 3] = a[3]! * b0 + a[7]! * b1 + a[11]! * b2 + a[15]! * b3;
  }
}

function composeTransform(
  out: Float32Array,
  pos: readonly [number, number, number],
  rot: readonly [number, number, number],
  quat: readonly [number, number, number, number] | undefined,
  scl: readonly [number, number, number],
  piv: readonly [number, number, number]
): void {
  let qx: number;
  let qy: number;
  let qz: number;
  let qw: number;
  if (quat) {
    qx = quat[0]; qy = quat[1]; qz = quat[2]; qw = quat[3];
  } else {
    const cx = Math.cos(rot[0] * 0.5);
    const sx = Math.sin(rot[0] * 0.5);
    const cy = Math.cos(rot[1] * 0.5);
    const sy = Math.sin(rot[1] * 0.5);
    const cz = Math.cos(rot[2] * 0.5);
    const sz = Math.sin(rot[2] * 0.5);
    qx = sx * cy * cz + cx * sy * sz;
    qy = cx * sy * cz - sx * cy * sz;
    qz = cx * cy * sz + sx * sy * cz;
    qw = cx * cy * cz - sx * sy * sz;
  }
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;

  const r00 = (1 - (yy + zz)) * scl[0];
  const r01 = (xy + wz) * scl[0];
  const r02 = (xz - wy) * scl[0];
  const r10 = (xy - wz) * scl[1];
  const r11 = (1 - (xx + zz)) * scl[1];
  const r12 = (yz + wx) * scl[1];
  const r20 = (xz + wy) * scl[2];
  const r21 = (yz - wx) * scl[2];
  const r22 = (1 - (xx + yy)) * scl[2];

  out[0] = r00; out[1] = r01; out[2] = r02; out[3] = 0;
  out[4] = r10; out[5] = r11; out[6] = r12; out[7] = 0;
  out[8] = r20; out[9] = r21; out[10] = r22; out[11] = 0;
  out[12] = pos[0] + piv[0] - (r00 * piv[0] + r10 * piv[1] + r20 * piv[2]);
  out[13] = pos[1] + piv[1] - (r01 * piv[0] + r11 * piv[1] + r21 * piv[2]);
  out[14] = pos[2] + piv[2] - (r02 * piv[0] + r12 * piv[1] + r22 * piv[2]);
  out[15] = 1;
}

function sizeToTriple(size: number | AuraVec3 | undefined): [number, number, number] {
  if (typeof size === "number" && Number.isFinite(size)) return [size, size, size];
  if (Array.isArray(size) && size.length >= 3) {
    return [Number(size[0]) || 1, Number(size[1]) || 1, Number(size[2]) || 1];
  }
  return [1, 1, 1];
}

function scaleToTriple(scale: number | AuraVec3 | undefined): [number, number, number] {
  if (typeof scale === "number" && Number.isFinite(scale)) return [scale, scale, scale];
  if (Array.isArray(scale) && scale.length >= 3) {
    return [Number(scale[0]) || 1, Number(scale[1]) || 1, Number(scale[2]) || 1];
  }
  return [1, 1, 1];
}

const DIRECT_VERTEX_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "layout(location = 0) in vec3 aPosition;",
  "uniform mat4 uMvp;",
  "void main() {",
  "  gl_Position = uMvp * vec4(aPosition, 1.0);",
  "}"
].join("\n");

const DIRECT_FRAGMENT_SHADER = [
  "#version 300 es",
  "precision highp float;",
  "uniform vec4 uColor;",
  "out vec4 outColor;",
  "vec3 linearToSrgb(vec3 c) {",
  "  vec3 clamped = max(c, vec3(0.0));",
  "  vec3 lo = clamped * 12.92;",
  "  vec3 hi = 1.055 * pow(clamped, vec3(1.0 / 2.4)) - 0.055;",
  "  return mix(lo, hi, step(vec3(0.0031308), clamped));",
  "}",
  "void main() {",
  "  outColor = vec4(linearToSrgb(uColor.rgb), uColor.a);",
  "}"
].join("\n");

interface DirectRenderNode {
  readonly primitive: "box" | "sphere" | "plane";
  readonly runtimeId?: string;
  readonly name?: string;
  readonly tags: readonly string[];
  position: [number, number, number];
  pivot: [number, number, number];
  rotation: [number, number, number];
  quaternion?: [number, number, number, number];
  scale: [number, number, number];
  size: [number, number, number];
  color: [number, number, number];
  side: "front" | "back" | "double";
  visible: boolean;
  version: number;
  readonly modelMatrix: Float32Array;
  dirty: boolean;
}

interface GpuMeshHandles {
  readonly vao: WebGLVertexArrayObject | null;
  readonly vbo: WebGLBuffer | null;
  readonly ibo: WebGLBuffer | null;
  readonly indexCount: number;
  readonly triangles: number;
}

function resolveKernelCanvas(target: AuraAppTarget, pixelRatio: number): HTMLCanvasElement | undefined {
  if (!target) return undefined;
  let canvas: HTMLCanvasElement | undefined;
  if (typeof target === "string") {
    if (typeof document === "undefined") {
      throw new Error(`Aura3D could not find canvas target "${target}" because document is unavailable.`);
    }
    const element = document.querySelector(target);
    if (!element) {
      throw new Error(`Aura3D could not find canvas target "${target}".`);
    }
    if (typeof (element as HTMLCanvasElement).getContext === "function") {
      canvas = element as HTMLCanvasElement;
    } else if (typeof (element as HTMLElement).appendChild === "function") {
      const created = document.createElement("canvas");
      created.dataset.aura3dCanvas = "true";
      created.style.width = "100%";
      created.style.height = "100%";
      created.style.display = "block";
      const rect = typeof element.getBoundingClientRect === "function" ? element.getBoundingClientRect() : undefined;
      const cssW = (rect && rect.width) || (element as HTMLElement).clientWidth || 400;
      const cssH = (rect && rect.height) || (element as HTMLElement).clientHeight || 300;
      created.width = Math.max(1, Math.round(cssW * pixelRatio));
      created.height = Math.max(1, Math.round(cssH * pixelRatio));
      element.appendChild(created);
      canvas = created;
    }
  } else if (typeof (target as HTMLCanvasElement).getContext === "function") {
    canvas = target as HTMLCanvasElement;
    const width = canvas.width;
    const height = canvas.height;
    if ((!width || !height) && typeof canvas.getBoundingClientRect === "function") {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round((rect.width || 400) * pixelRatio));
      canvas.height = Math.max(1, Math.round((rect.height || 300) * pixelRatio));
    }
  } else if (typeof document !== "undefined" && typeof (target as HTMLElement).appendChild === "function") {
    const container = target as HTMLElement;
    const created = document.createElement("canvas");
    created.dataset.aura3dCanvas = "true";
    created.style.width = "100%";
    created.style.height = "100%";
    created.style.display = "block";
    const rect = typeof container.getBoundingClientRect === "function" ? container.getBoundingClientRect() : undefined;
    const cssW = (rect && rect.width) || container.clientWidth || 400;
    const cssH = (rect && rect.height) || container.clientHeight || 300;
    created.width = Math.max(1, Math.round(cssW * pixelRatio));
    created.height = Math.max(1, Math.round(cssH * pixelRatio));
    container.appendChild(created);
    canvas = created;
  }
  return canvas;
}

function collectMinimalRenderNodes(
  nodes: readonly AuraSceneNode[],
  offsetPos: readonly [number, number, number] = [0, 0, 0]
): DirectRenderNode[] {
  const out: DirectRenderNode[] = [];
  for (const raw of nodes) {
    if (!raw || typeof raw !== "object") continue;
    if (raw.kind === "group") {
      const gp = raw.position ?? [0, 0, 0];
      out.push(...collectMinimalRenderNodes(raw.children, [offsetPos[0] + gp[0], offsetPos[1] + gp[1], offsetPos[2] + gp[2]]));
      continue;
    }
    if (raw.kind !== "primitive") continue;
    const pNode = raw as AuraPrimitiveNode & { readonly runtime?: { readonly id?: string; readonly tags?: readonly string[] } };
    const prim = pNode.primitive;
    if (prim !== "box" && prim !== "sphere" && prim !== "plane") continue;
    const pos = pNode.position ?? [0, 0, 0];
    const piv = pNode.pivot ?? [0, 0, 0];
    const rot = pNode.rotation ?? [0, 0, 0];
    const color = extractLinearColorFromMaterial(pNode.material);
    out.push({
      primitive: prim,
      runtimeId: pNode.runtime?.id,
      name: pNode.name,
      tags: pNode.runtime?.tags ? [...pNode.runtime.tags] : [],
      position: [offsetPos[0] + pos[0], offsetPos[1] + pos[1], offsetPos[2] + pos[2]],
      pivot: [piv[0], piv[1], piv[2]],
      rotation: [rot[0], rot[1], rot[2]],
      quaternion: pNode.quaternion ? [pNode.quaternion[0], pNode.quaternion[1], pNode.quaternion[2], pNode.quaternion[3]] : undefined,
      scale: scaleToTriple(pNode.scale),
      size: sizeToTriple(pNode.size),
      color: [color[0], color[1], color[2]],
      side: extractSideFromMaterial(pNode.material),
      visible: true,
      version: 0,
      modelMatrix: new Float32Array(16),
      dirty: true
    });
  }
  return out;
}

function createNodeHandle(entry: DirectRenderNode): AuraRuntimeNodeHandle {
  const handle = {
    get id() { return entry.runtimeId ?? entry.name ?? entry.primitive; },
    get kind() { return "primitive" as const; },
    get name() { return entry.name; },
    get tags() { return entry.tags; },
    get version() { return entry.version; },
    get position(): AuraVec3 { return [entry.position[0], entry.position[1], entry.position[2]]; },
    set position(value: AuraVec3) {
      entry.position[0] = value[0]; entry.position[1] = value[1]; entry.position[2] = value[2];
      entry.dirty = true; entry.version += 1;
    },
    get pivot(): AuraVec3 { return [entry.pivot[0], entry.pivot[1], entry.pivot[2]]; },
    get rotation(): AuraVec3 { return [entry.rotation[0], entry.rotation[1], entry.rotation[2]]; },
    set rotation(value: AuraVec3) {
      entry.rotation[0] = value[0]; entry.rotation[1] = value[1]; entry.rotation[2] = value[2];
      entry.quaternion = undefined;
      entry.dirty = true; entry.version += 1;
    },
    get scale(): AuraVec3 { return [entry.scale[0], entry.scale[1], entry.scale[2]]; },
    set scale(value: number | AuraVec3) {
      const s = scaleToTriple(value);
      entry.scale[0] = s[0]; entry.scale[1] = s[1]; entry.scale[2] = s[2];
      entry.dirty = true; entry.version += 1;
    },
    get visible() { return entry.visible; },
    set visible(value: boolean) {
      entry.visible = Boolean(value);
      entry.version += 1;
    },
    setPosition(x: number, y: number, z: number) {
      entry.position[0] = x; entry.position[1] = y; entry.position[2] = z;
      entry.dirty = true; entry.version += 1;
      return handle;
    },
    setPivot(x: number, y: number, z: number) {
      entry.pivot[0] = x; entry.pivot[1] = y; entry.pivot[2] = z;
      entry.dirty = true; entry.version += 1;
      return handle;
    },
    translate(x: number, y: number, z: number) {
      entry.position[0] += x; entry.position[1] += y; entry.position[2] += z;
      entry.dirty = true; entry.version += 1;
      return handle;
    },
    setRotation(x: number, y: number, z: number) {
      entry.rotation[0] = x; entry.rotation[1] = y; entry.rotation[2] = z;
      entry.quaternion = undefined;
      entry.dirty = true; entry.version += 1;
      return handle;
    },
    setScale(value: number | AuraVec3) {
      const s = scaleToTriple(value);
      entry.scale[0] = s[0]; entry.scale[1] = s[1]; entry.scale[2] = s[2];
      entry.dirty = true; entry.version += 1;
      return handle;
    },
    setTransform(transform: AuraTransformSpec & { readonly pivot?: AuraVec3 }) {
      if (transform.position) {
        entry.position[0] = transform.position[0];
        entry.position[1] = transform.position[1];
        entry.position[2] = transform.position[2];
      }
      if (transform.rotation) {
        entry.rotation[0] = transform.rotation[0];
        entry.rotation[1] = transform.rotation[1];
        entry.rotation[2] = transform.rotation[2];
        entry.quaternion = undefined;
      }
      if (transform.scale !== undefined) {
        const s = scaleToTriple(transform.scale);
        entry.scale[0] = s[0]; entry.scale[1] = s[1]; entry.scale[2] = s[2];
      }
      if (transform.pivot) {
        entry.pivot[0] = transform.pivot[0];
        entry.pivot[1] = transform.pivot[1];
        entry.pivot[2] = transform.pivot[2];
      }
      entry.dirty = true; entry.version += 1;
      return handle;
    },
    setVisible(visible: boolean) {
      entry.visible = Boolean(visible);
      entry.version += 1;
      return handle;
    },
    setColor(color: AuraColor) {
      const [r, g, b] = parseColorLinear(color, [1, 1, 1]);
      entry.color[0] = r; entry.color[1] = g; entry.color[2] = b;
      entry.version += 1;
      return handle;
    },
    setMaterial(nextMaterial: AuraMaterialSpec) {
      const [r, g, b] = extractLinearColorFromMaterial(nextMaterial);
      entry.color[0] = r; entry.color[1] = g; entry.color[2] = b;
      entry.side = extractSideFromMaterial(nextMaterial);
      entry.version += 1;
      return handle;
    },
    getWorldPosition(): AuraVec3 {
      return [entry.position[0], entry.position[1], entry.position[2]];
    },
    getWorldScale(): AuraVec3 {
      return [entry.scale[0], entry.scale[1], entry.scale[2]];
    },
    snapshot() {
      return {
        id: handle.id,
        kind: "primitive" as const,
        name: entry.name,
        tags: entry.tags,
        position: [entry.position[0], entry.position[1], entry.position[2]] as AuraVec3,
        pivot: [entry.pivot[0], entry.pivot[1], entry.pivot[2]] as AuraVec3,
        rotation: [entry.rotation[0], entry.rotation[1], entry.rotation[2]] as AuraVec3,
        scale: [entry.scale[0], entry.scale[1], entry.scale[2]] as AuraVec3,
        visible: entry.visible
      };
    }
  };
  return handle as unknown as AuraRuntimeNodeHandle;
}

/**
 * Ultra-lean self-contained WebGL2 direct-path kernel (`0` FBOs, `0` renderbuffers,
 * `1` program, `2` shaders, `1` draw call per primitive, `0` WASM).
 */
export function createDirectWebGL2Kernel(
  target: AuraAppTarget,
  initialSnapshot: AuraSceneSnapshot,
  options: AuraCreateAppOptions
): AuraApp {
  const pixelRatio = typeof options.pixelRatio === "number" && options.pixelRatio > 0 ? options.pixelRatio : 1;
  const canvas = resolveKernelCanvas(target, pixelRatio);
  const errors: string[] = [];
  const warnings: string[] = [];

  let currentSnapshot = initialSnapshot;
  let renderNodes = collectMinimalRenderNodes(currentSnapshot.nodes);
  const handlesById = new Map<string, AuraRuntimeNodeHandle>();
  const rebuildHandleMap = (): void => {
    handlesById.clear();
    for (const node of renderNodes) {
      if (node.runtimeId) handlesById.set(node.runtimeId, createNodeHandle(node));
    }
  };
  rebuildHandleMap();

  const gl = canvas
    ? (canvas.getContext("webgl2", {
        antialias: true,
        alpha: false,
        depth: true,
        stencil: false,
        preserveDrawingBuffer: Boolean(options.preserveDrawingBuffer),
        powerPreference: "high-performance"
      }) as WebGL2RenderingContext | null)
    : null;

  let program: WebGLProgram | null = null;
  let vertShader: WebGLShader | null = null;
  let fragShader: WebGLShader | null = null;
  let uMvpLoc: WebGLUniformLocation | null = null;
  let uColorLoc: WebGLUniformLocation | null = null;
  const gpuMeshes = new Map<"box" | "sphere" | "plane", GpuMeshHandles>();

  const resourceCounts = { framebuffers: 0, renderbuffers: 0, programs: 0, shaders: 0 };

  if (!gl) {
    errors.push("Aura3D minimal WebGL2 kernel failed to acquire a WebGL2 context.");
  } else {
    vertShader = gl.createShader(gl.VERTEX_SHADER);
    fragShader = gl.createShader(gl.FRAGMENT_SHADER);
    if (!vertShader || !fragShader) {
      errors.push("Aura3D minimal WebGL2 kernel failed to allocate shaders.");
    } else {
      resourceCounts.shaders = 2;
      gl.shaderSource(vertShader, DIRECT_VERTEX_SHADER);
      gl.compileShader(vertShader);
      if (gl.getShaderParameter(vertShader, gl.COMPILE_STATUS) === false) {
        errors.push(`Vertex shader compile error: ${gl.getShaderInfoLog(vertShader) ?? "unknown"}`);
      }
      gl.shaderSource(fragShader, DIRECT_FRAGMENT_SHADER);
      gl.compileShader(fragShader);
      if (gl.getShaderParameter(fragShader, gl.COMPILE_STATUS) === false) {
        errors.push(`Fragment shader compile error: ${gl.getShaderInfoLog(fragShader) ?? "unknown"}`);
      }
      program = gl.createProgram();
      if (!program) {
        errors.push("Aura3D minimal WebGL2 kernel failed to allocate shader program.");
      } else {
        resourceCounts.programs = 1;
        gl.attachShader(program, vertShader);
        gl.attachShader(program, fragShader);
        gl.linkProgram(program);
        if (gl.getProgramParameter(program, gl.LINK_STATUS) === false) {
          errors.push(`Program link error: ${gl.getProgramInfoLog(program) ?? "unknown"}`);
        } else {
          uMvpLoc = gl.getUniformLocation(program, "uMvp");
          uColorLoc = gl.getUniformLocation(program, "uColor");
        }
      }
    }
  }

  const ensureGpuMesh = (kind: "box" | "sphere" | "plane"): GpuMeshHandles | undefined => {
    if (!gl) return undefined;
    const existing = gpuMeshes.get(kind);
    if (existing) return existing;
    const data = kind === "box" ? buildBoxMesh() : kind === "plane" ? buildPlaneMesh() : buildSphereMesh();
    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.positions, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    const handles: GpuMeshHandles = {
      vao,
      vbo,
      ibo,
      indexCount: data.indices.length,
      triangles: Math.floor(data.indices.length / 3)
    };
    gpuMeshes.set(kind, handles);
    return handles;
  };

  // Pre-upload geometry buffers for initial scene primitives once during mount.
  if (gl && errors.length === 0) {
    for (const node of renderNodes) ensureGpuMesh(node.primitive);
  }

  // Preallocated scratch matrices (0 per-frame heap allocations).
  const projMatrix = new Float32Array(16);
  const viewMatrix = new Float32Array(16);
  const vpMatrix = new Float32Array(16);
  const mvpMatrix = new Float32Array(16);

  let disposed = false;
  let paused = options.autoStart === false;
  let frameCount = 0;
  let elapsedTime = 0;
  let lastDrawCalls = 0;
  let lastTriangles = 0;
  let lastWidth = -1;
  let lastHeight = -1;
  let contextLost = false;
  let rafHandle: number | null = null;
  let lastRafTime = 0;
  let termination: AuraRenderTermination | undefined;

  const frameListeners = new Set<AuraFrameCallback>();
  const lostListeners = new Set<() => void>();
  const restoredListeners = new Set<() => void>();
  const terminationListeners = new Set<(event: AuraRenderTermination) => void>();

  const onContextLost = (event: Event): void => {
    if (typeof event.preventDefault === "function") event.preventDefault();
    contextLost = true;
    for (const listener of lostListeners) listener();
  };
  const onContextRestored = (): void => {
    contextLost = false;
    for (const listener of restoredListeners) listener();
  };
  if (canvas && typeof canvas.addEventListener === "function") {
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);
  }

  const drawFrame = (): void => {
    if (disposed || !gl || !program || contextLost || errors.length > 0) return;
    const width = Math.max(1, canvas?.width || 400);
    const height = Math.max(1, canvas?.height || 300);
    if (width !== lastWidth || height !== lastHeight) {
      gl.viewport(0, 0, width, height);
      lastWidth = width;
      lastHeight = height;
    }

    const bg = parseColorSrgb(currentSnapshot.background, [0, 0, 0]);
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const cam = currentSnapshot.camera;
    const fov = typeof cam?.fov === "number" && cam.fov > 0 ? cam.fov : 45;
    const near = typeof cam?.near === "number" && cam.near > 0 ? cam.near : 0.05;
    const far = typeof cam?.far === "number" && cam.far > near ? cam.far : 100;
    const eye = cam?.position ?? ([0, 1.4, 4] as const);
    const tgt = cam?.target ?? ([0, 0.8, 0] as const);
    const up = rollKernelUp(cam?.up ?? ([0, 1, 0] as const), eye, tgt, cam?.roll);

    setPerspective(projMatrix, fov, width / height, near, far);
    setLookAt(viewMatrix, eye, tgt, up);
    multiplyMat4(vpMatrix, projMatrix, viewMatrix);

    gl.useProgram(program);

    let draws = 0;
    let tris = 0;
    let activeSide: "front" | "back" | "double" | "" = "";

    for (let i = 0; i < renderNodes.length; i += 1) {
      const node = renderNodes[i]!;
      if (!node.visible) continue;
      const mesh = ensureGpuMesh(node.primitive);
      if (!mesh) continue;
      if (node.dirty) {
        composeTransform(
          node.modelMatrix,
          node.position,
          node.rotation,
          node.quaternion,
          [node.scale[0] * node.size[0], node.scale[1] * node.size[1], node.scale[2] * node.size[2]],
          node.pivot
        );
        node.dirty = false;
      }
      if (node.side !== activeSide) {
        if (node.side === "double") {
          gl.disable(gl.CULL_FACE);
        } else {
          gl.enable(gl.CULL_FACE);
          gl.cullFace(node.side === "back" ? gl.FRONT : gl.BACK);
        }
        activeSide = node.side;
      }
      multiplyMat4(mvpMatrix, vpMatrix, node.modelMatrix);
      gl.uniformMatrix4fv(uMvpLoc, false, mvpMatrix);
      gl.uniform4f(uColorLoc, node.color[0], node.color[1], node.color[2], 1);
      gl.bindVertexArray(mesh.vao);
      gl.drawElements(gl.TRIANGLES, mesh.indexCount, gl.UNSIGNED_SHORT, 0);
      draws += 1;
      tris += mesh.triangles;
    }

    lastDrawCalls = draws;
    lastTriangles = tris;
  };

  const advanceSimulation = (dt: number, source: "raf" | "manual"): void => {
    const safeDt = Number.isFinite(dt) && dt >= 0 ? dt : 1 / 60;
    frameCount += 1;
    elapsedTime += safeDt;
    if (frameListeners.size > 0) {
      const info = {
        dt: safeDt,
        fixedDt: 1 / 60,
        time: elapsedTime,
        frame: frameCount,
        alpha: 1,
        paused,
        source,
        substep: 0,
        substeps: 1
      };
      for (const listener of [...frameListeners]) listener(info);
    }
  };

  const scheduleRaf = (): void => {
    if (disposed || paused || rafHandle !== null || typeof requestAnimationFrame !== "function") return;
    rafHandle = requestAnimationFrame((now) => {
      rafHandle = null;
      if (disposed || paused) return;
      const dt = lastRafTime > 0 ? Math.min(0.1, Math.max(0, (now - lastRafTime) / 1000)) : 1 / 60;
      lastRafTime = now;
      advanceSimulation(dt, "raf");
      drawFrame();
      scheduleRaf();
    });
  };

  const stopRaf = (): void => {
    if (rafHandle !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafHandle);
    }
    rafHandle = null;
  };

  if (!paused && errors.length === 0) {
    scheduleRaf();
  }

  const nodesRegistry: AuraRuntimeNodeRegistry<AuraRuntimeNodeHandle> = {
    ids: () => [...handlesById.keys()],
    has: (id: string) => handlesById.has(id),
    get: (id: string) => handlesById.get(id),
    require: (id: string) => {
      const found = handlesById.get(id);
      if (!found) throw new Error(`Aura3D runtime node "${id}" was not found in minimal direct-path scene.`);
      return found;
    },
    all: () => [...handlesById.values()]
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    paused = true;
    stopRaf();
    if (canvas && typeof canvas.removeEventListener === "function") {
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
    }
    if (gl) {
      gl.bindVertexArray(null);
      gl.useProgram(null);
      for (const mesh of gpuMeshes.values()) {
        if (mesh.vao) gl.deleteVertexArray(mesh.vao);
        if (mesh.vbo) gl.deleteBuffer(mesh.vbo);
        if (mesh.ibo) gl.deleteBuffer(mesh.ibo);
      }
      gpuMeshes.clear();
      if (program && vertShader) gl.detachShader(program, vertShader);
      if (program && fragShader) gl.detachShader(program, fragShader);
      if (vertShader) gl.deleteShader(vertShader);
      if (fragShader) gl.deleteShader(fragShader);
      if (program) gl.deleteProgram(program);
      program = null;
      vertShader = null;
      fragShader = null;
    }
    termination = { state: "disposed", revision: 1 } as unknown as AuraRenderTermination;
    for (const listener of terminationListeners) listener(termination);
    frameListeners.clear();
    lostListeners.clear();
    restoredListeners.clear();
  };

  const app = {
    get canvas() { return canvas; },
    get scene() { return currentSnapshot; },
    get backend() { return "webgl2" as const; },
    get nodes() { return nodesRegistry; },
    get runtime() {
      return {
        paused,
        frame: frameCount,
        time: elapsedTime,
        fps: 60,
        dt: 1 / 60
      };
    },
    get compute() {
      return {
        available: false,
        backend: "webgl2" as const,
        pipeline() { throw new Error("compute-requires-webgpu"); },
        buffer() { throw new Error("compute-requires-webgpu"); },
        dispatch() { throw new Error("compute-requires-webgpu"); },
        dispatchIndirect() { throw new Error("compute-requires-webgpu"); },
        idle() { return Promise.reject(new Error("compute-requires-webgpu")); }
      };
    },
    get info() {
      return {
        render: { calls: lastDrawCalls, triangles: lastTriangles, frame: frameCount },
        memory: {
          geometries: gpuMeshes.size,
          textures: 0,
          programs: resourceCounts.programs,
          shaders: resourceCounts.shaders,
          framebuffers: resourceCounts.framebuffers,
          renderbuffers: resourceCounts.renderbuffers
        }
      };
    },
    setScene(next: AuraSceneBuilder | AuraSceneSnapshot) {
      if (disposed) return;
      currentSnapshot = normalizeMinimalSnapshot(next);
      renderNodes = collectMinimalRenderNodes(currentSnapshot.nodes);
      rebuildHandleMap();
      if (gl && errors.length === 0) {
        for (const node of renderNodes) ensureGpuMesh(node.primitive);
      }
    },
    setPerformanceQuality() { /* no-op on bare minimal kernel */ },
    onFrame(callback: AuraFrameCallback) {
      frameListeners.add(callback);
      return () => { frameListeners.delete(callback); };
    },
    offFrame(callback: AuraFrameCallback) {
      frameListeners.delete(callback);
    },
    pause() {
      paused = true;
      stopRaf();
    },
    resume() {
      if (disposed) return;
      paused = false;
      scheduleRaf();
    },
    ready(): Promise<void> {
      return Promise.resolve();
    },
    readiness(): Promise<AuraReadyOutcome> {
      if (disposed) return Promise.resolve({ state: "disposed", revision: 1 } as unknown as AuraReadyOutcome);
      if (errors.length > 0) {
        return Promise.resolve({ state: "failed", revision: 1, error: new Error(errors.join("; ")) } as unknown as AuraReadyOutcome);
      }
      return Promise.resolve({ state: "ready", backend: "webgl2", revision: 1 } as unknown as AuraReadyOutcome);
    },
    readyStrict(): Promise<Extract<AuraReadyOutcome, { readonly state: "ready" }>> {
      if (disposed) return Promise.reject(new Error("Aura3D app was disposed."));
      if (errors.length > 0) return Promise.reject(new Error(errors.join("; ")));
      return Promise.resolve({ state: "ready", backend: "webgl2", revision: 1 } as unknown as Extract<AuraReadyOutcome, { readonly state: "ready" }>);
    },
    onRenderTermination(listener: (event: AuraRenderTermination) => void) {
      terminationListeners.add(listener);
      return () => { terminationListeners.delete(listener); };
    },
    renderTermination() {
      return termination;
    },
    onDeviceLost(listener: () => void) {
      lostListeners.add(listener);
      return () => { lostListeners.delete(listener); };
    },
    onDeviceRestored(listener: () => void) {
      restoredListeners.add(listener);
      return () => { restoredListeners.delete(listener); };
    },
    deviceLost() {
      return contextLost;
    },
    advance(dt = 1 / 60) {
      if (disposed) return;
      advanceSimulation(dt, "manual");
    },
    step(dt = 1 / 60) {
      if (disposed) return;
      advanceSimulation(dt, "manual");
      drawFrame();
    },
    stepAsync(dt = 1 / 60): Promise<void> {
      if (disposed) return Promise.reject(new Error("Aura3D app was disposed."));
      if (errors.length > 0) return Promise.reject(new Error(errors.join("; ")));
      advanceSimulation(dt, "manual");
      drawFrame();
      return Promise.resolve();
    },
    diagnostics(): AuraDiagnostics {
      return {
        backend: "webgl2",
        errors: [...errors],
        warnings: [...warnings],
        renderPath: {
          path: "direct",
          quality: options.quality ?? "auto",
          reason: "minimal-direct-webgl2-kernel",
          bloomFusion: "off"
        },
        visualDefaults: {
          ambientOcclusion: false,
          screenSpaceReflections: false,
          ssrMaterialGuides: false,
          contactHardeningShadows: false,
          bloom: false,
          grade: false,
          antiAlias: false,
          runtimeQualityPolicy: "off"
        },
        renderer: {
          backend: "webgl2",
          drawCalls: lastDrawCalls,
          triangles: lastTriangles,
          resources: { ...resourceCounts },
          environment: { mode: "none", hdriStatus: "none", iblPixelBacked: false },
          bloom: { rendered: false },
          shadows: { mapSampled: false }
        },
        stats: {
          frame: frameCount,
          drawCalls: lastDrawCalls,
          triangles: lastTriangles
        }
      } as unknown as AuraDiagnostics;
    },
    dispose,
    disposeAsync(): Promise<void> {
      dispose();
      return Promise.resolve();
    }
  };

  return app as unknown as AuraApp;
}
