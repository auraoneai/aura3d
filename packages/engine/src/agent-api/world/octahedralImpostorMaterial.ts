/**
 * Octahedral impostor card material: a camera-facing quad that reconstructs a baked mesh from the
 * hemi-octahedral albedo and normal/depth atlases of `OctahedralImpostorBaker` (`lod.octahedralImpostor`,
 * `world.forest` horizon band). GLSL ES 3.00 for WebGL2 and a WGSL twin for WebGPU.
 *
 * The encode, triplet selection and per-view basis match `octahedralEncode`, `sampleOctahedralTriplet` and the
 * baker's `buildViewBasis` in `@aura3d/rendering/world` exactly, so a texel lands where the baker wrote it.
 * Works for single draws and instanced draws (`instanceMatrix`); the view direction is taken into object space
 * with the transpose of the model-instance linear part, exact for rotation plus uniform scale.
 */
import type { BakedOctahedralImpostorAtlas } from "@aura3d/rendering/world";
import type { AuraCustomGeometrySpec } from "../RootGeometry.js";
import type { AuraCustomMaterialSpec, AuraCustomUniformSpec, AuraMaterialSpec } from "../nodes/types.js";
import { geometry as geometryNodes } from "../nodes/geometry.js";
import { texture, type TextureHandle } from "../nodes/texture.js";
import { assertPureCustomMaterialSpec } from "../sceneMathCore.js";

const IMPOSTOR_VERTEX_GLSL = /* glsl */ `
out vec3 vImpOffset;
out vec3 vImpDir;
out vec3 vImpSun;

void a3dImpBasis(vec3 fwd, out vec3 right, out vec3 up) {
  vec3 basisRef = abs(fwd.y) > 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  right = normalize(cross(basisRef, fwd));
  up = cross(fwd, right);
}

void main() {
  mat4 m = modelMatrix * instanceMatrix;
  mat3 l = mat3(m);
  vec3 center = u_impBounds.xyz;
  float radius = u_impBounds.w;
  vec3 worldCenter = (m * vec4(center, 1.0)).xyz;
  vec3 toCam = transpose(l) * (cameraPosition - worldCenter);
  vec3 fwd = dot(toCam, toCam) > 1e-12 ? normalize(toCam) : vec3(0.0, 1.0, 0.0);
  vec3 right;
  vec3 up;
  a3dImpBasis(fwd, right, up);
  vec3 offset = (right * position.x + up * position.y) * radius;
  vImpOffset = offset;
  vImpDir = fwd;
  vec3 sunObj = transpose(l) * u_impSunDirection;
  vImpSun = dot(sunObj, sunObj) > 1e-12 ? normalize(sunObj) : vec3(0.0, 1.0, 0.0);
  gl_Position = projectionMatrix * viewMatrix * m * vec4(center + offset, 1.0);
}
`;

const IMPOSTOR_FRAGMENT_GLSL = /* glsl */ `
in vec3 vImpOffset;
in vec3 vImpDir;
in vec3 vImpSun;
out vec4 outColor;

vec2 a3dImpEncode(vec3 d) {
  d.y = max(d.y, 0.0);
  float len = length(d);
  if (len <= 1e-12) return vec2(0.5);
  d /= len;
  float l1 = abs(d.x) + d.y + abs(d.z);
  float px = d.x / l1;
  float pz = d.z / l1;
  return vec2((px + pz) * 0.5 + 0.5, (px - pz) * 0.5 + 0.5);
}

vec3 a3dImpDecode(vec2 uv) {
  vec2 o = clamp(uv, 0.0, 1.0) * 2.0 - 1.0;
  float px = (o.x + o.y) * 0.5;
  float pz = (o.x - o.y) * 0.5;
  float py = max(0.0, 1.0 - abs(px) - abs(pz));
  return normalize(vec3(px, py, pz));
}

void a3dImpViewBasis(vec3 fwd, out vec3 right, out vec3 up) {
  vec3 basisRef = abs(fwd.y) > 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  right = normalize(cross(basisRef, fwd));
  up = cross(fwd, right);
}

vec2 a3dImpAtlasUv(vec2 cell) {
  float g = u_impGrid.x;
  float res = u_impGrid.y;
  vec3 viewDir = a3dImpDecode(cell / (g - 1.0));
  vec3 right;
  vec3 up;
  a3dImpViewBasis(viewDir, right, up);
  float inv2R = 0.5 / u_impBounds.w;
  float px = clamp((dot(vImpOffset, right) * inv2R + 0.5) * (res - 1.0), 0.0, res - 1.0);
  float py = clamp((dot(vImpOffset, up) * inv2R + 0.5) * (res - 1.0), 0.0, res - 1.0);
  return vec2((cell.x * res + px + 0.5) / u_impGrid.z, (cell.y * res + py + 0.5) / u_impGrid.w);
}

void main() {
  float maxCell = u_impGrid.x - 1.0;
  vec2 g = clamp(a3dImpEncode(vImpDir) * maxCell, 0.0, maxCell);
  vec2 c0 = min(floor(g), vec2(maxCell - 1.0));
  vec2 f = g - c0;
  vec2 c1 = f.x >= f.y ? c0 + vec2(1.0, 0.0) : c0 + vec2(0.0, 1.0);
  vec2 c2 = c0 + vec2(1.0, 1.0);
  vec3 w = f.x >= f.y ? vec3(1.0 - f.x, f.x - f.y, f.y) : vec3(1.0 - f.y, f.y - f.x, f.x);
  vec2 uv0 = a3dImpAtlasUv(c0);
  vec2 uv1 = a3dImpAtlasUv(c1);
  vec2 uv2 = a3dImpAtlasUv(c2);
  vec4 albedo = textureLod(u_impAlbedo, uv0, 0.0) * w.x + textureLod(u_impAlbedo, uv1, 0.0) * w.y + textureLod(u_impAlbedo, uv2, 0.0) * w.z;
  vec4 nd = textureLod(u_impNormalDepth, uv0, 0.0) * w.x + textureLod(u_impNormalDepth, uv1, 0.0) * w.y + textureLod(u_impNormalDepth, uv2, 0.0) * w.z;
  if (albedo.a < u_impShading.x) discard;
  vec3 baseColor = albedo.rgb / max(albedo.a, 1e-3);
  vec3 n = vec3(nd.r, nd.g, nd.a) * 2.0 - 1.0;
  n = dot(n, n) > 1e-6 ? normalize(n) : vec3(0.0, 1.0, 0.0);
  float sun = max(dot(n, vImpSun), 0.0);
  float sky = 0.55 + 0.45 * n.y;
  vec3 lit = baseColor * (u_impSkyColor * sky * u_impShading.y + u_impSunColor * sun);
  outColor = vec4(max(lit, vec3(0.0)), 1.0);
}
`;

const IMPOSTOR_VARYINGS_WGSL = /* wgsl */ `
struct A3dImpostorOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vImpOffset: vec3<f32>,
  @location(1) vImpDir: vec3<f32>,
  @location(2) vImpSun: vec3<f32>,
};`;

const IMPOSTOR_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
${IMPOSTOR_VARYINGS_WGSL}

fn a3dImpBasisRight(fwd: vec3<f32>) -> vec3<f32> {
  let basisRef = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(fwd.y) > 0.99);
  return normalize(cross(basisRef, fwd));
}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> A3dImpostorOut {
  // Plain draws bind the renderer's shared identity instance stream at these locations.
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let m = aura.u_modelMatrix * inst;
  let l = mat3x3<f32>(m[0].xyz, m[1].xyz, m[2].xyz);
  let center = aura.u_impBounds.xyz;
  let radius = aura.u_impBounds.w;
  let worldCenter = (m * vec4<f32>(center, 1.0)).xyz;
  let toCam = transpose(l) * (aura.u_cameraPosition - worldCenter);
  var fwd = vec3<f32>(0.0, 1.0, 0.0);
  if (dot(toCam, toCam) > 1e-12) {
    fwd = normalize(toCam);
  }
  let right = a3dImpBasisRight(fwd);
  let up = cross(fwd, right);
  let offset = (right * a_position.x + up * a_position.y) * radius;
  let sunObj = transpose(l) * aura.u_impSunDirection;
  var out: A3dImpostorOut;
  out.vImpOffset = offset;
  out.vImpDir = fwd;
  out.vImpSun = select(vec3<f32>(0.0, 1.0, 0.0), normalize(sunObj), dot(sunObj, sunObj) > 1e-12);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * m * vec4<f32>(center + offset, 1.0);
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}
`;

const IMPOSTOR_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${IMPOSTOR_VARYINGS_WGSL}

fn a3dImpEncode(d0: vec3<f32>) -> vec2<f32> {
  var d = vec3<f32>(d0.x, max(d0.y, 0.0), d0.z);
  let len = length(d);
  if (len <= 1e-12) { return vec2<f32>(0.5, 0.5); }
  d = d / len;
  let l1 = abs(d.x) + d.y + abs(d.z);
  let px = d.x / l1;
  let pz = d.z / l1;
  return vec2<f32>((px + pz) * 0.5 + 0.5, (px - pz) * 0.5 + 0.5);
}

fn a3dImpDecode(uv: vec2<f32>) -> vec3<f32> {
  let o = clamp(uv, vec2<f32>(0.0), vec2<f32>(1.0)) * 2.0 - vec2<f32>(1.0);
  let px = (o.x + o.y) * 0.5;
  let pz = (o.x - o.y) * 0.5;
  let py = max(0.0, 1.0 - abs(px) - abs(pz));
  return normalize(vec3<f32>(px, py, pz));
}

fn a3dImpAtlasUv(cell: vec2<f32>, offset: vec3<f32>) -> vec2<f32> {
  let g = aura.u_impGrid.x;
  let res = aura.u_impGrid.y;
  let viewDir = a3dImpDecode(cell / (g - 1.0));
  let basisRef = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(viewDir.y) > 0.99);
  let right = normalize(cross(basisRef, viewDir));
  let up = cross(viewDir, right);
  let inv2R = 0.5 / aura.u_impBounds.w;
  let px = clamp((dot(offset, right) * inv2R + 0.5) * (res - 1.0), 0.0, res - 1.0);
  let py = clamp((dot(offset, up) * inv2R + 0.5) * (res - 1.0), 0.0, res - 1.0);
  return vec2<f32>((cell.x * res + px + 0.5) / aura.u_impGrid.z, (cell.y * res + py + 0.5) / aura.u_impGrid.w);
}

@fragment fn fs_main(in: A3dImpostorOut) -> @location(0) vec4<f32> {
  let maxCell = aura.u_impGrid.x - 1.0;
  let g = clamp(a3dImpEncode(in.vImpDir) * maxCell, vec2<f32>(0.0), vec2<f32>(maxCell));
  let c0 = min(floor(g), vec2<f32>(maxCell - 1.0));
  let f = g - c0;
  let upper = f.x >= f.y;
  let c1 = select(c0 + vec2<f32>(0.0, 1.0), c0 + vec2<f32>(1.0, 0.0), upper);
  let c2 = c0 + vec2<f32>(1.0, 1.0);
  let w = select(vec3<f32>(1.0 - f.y, f.y - f.x, f.x), vec3<f32>(1.0 - f.x, f.x - f.y, f.y), upper);
  let uv0 = a3dImpAtlasUv(c0, in.vImpOffset);
  let uv1 = a3dImpAtlasUv(c1, in.vImpOffset);
  let uv2 = a3dImpAtlasUv(c2, in.vImpOffset);
  let albedo = textureSampleLevel(u_impAlbedoTexture, u_impAlbedoSampler, uv0, 0.0) * w.x
    + textureSampleLevel(u_impAlbedoTexture, u_impAlbedoSampler, uv1, 0.0) * w.y
    + textureSampleLevel(u_impAlbedoTexture, u_impAlbedoSampler, uv2, 0.0) * w.z;
  let nd = textureSampleLevel(u_impNormalDepthTexture, u_impNormalDepthSampler, uv0, 0.0) * w.x
    + textureSampleLevel(u_impNormalDepthTexture, u_impNormalDepthSampler, uv1, 0.0) * w.y
    + textureSampleLevel(u_impNormalDepthTexture, u_impNormalDepthSampler, uv2, 0.0) * w.z;
  if (albedo.a < aura.u_impShading.x) { discard; }
  let baseColor = albedo.rgb / max(albedo.a, 1e-3);
  var n = vec3<f32>(nd.r, nd.g, nd.a) * 2.0 - vec3<f32>(1.0);
  n = select(vec3<f32>(0.0, 1.0, 0.0), normalize(n), dot(n, n) > 1e-6);
  let sun = max(dot(n, in.vImpSun), 0.0);
  let sky = 0.55 + 0.45 * n.y;
  let lit = baseColor * (aura.u_impSkyColor * sky * aura.u_impShading.y + aura.u_impSunColor * sun);
  return vec4<f32>(max(lit, vec3<f32>(0.0)), 1.0);
}
`;

/** Raw shader stages, exported for shader validation tests. */
export const OCTAHEDRAL_IMPOSTOR_CARD_SHADERS = Object.freeze({
  glsl: Object.freeze({ vertex: IMPOSTOR_VERTEX_GLSL, fragment: IMPOSTOR_FRAGMENT_GLSL }),
  wgsl: Object.freeze({ vertex: IMPOSTOR_VERTEX_WGSL, fragment: IMPOSTOR_FRAGMENT_WGSL })
});

export interface OctahedralImpostorCardShading {
  /** Object-to-sun direction in world space (default `[0.46, 0.78, 0.42]`). */
  readonly sunDirection?: readonly [number, number, number];
  /** Linear sun radiance (default `[1.05, 0.96, 0.8]`). */
  readonly sunColor?: readonly [number, number, number];
  /** Linear sky ambient (default `[0.58, 0.76, 0.98]`). */
  readonly skyColor?: readonly [number, number, number];
  /** Ambient multiplier (default `0.45`). */
  readonly ambient?: number;
}

function atlasTexture(data: Uint8Array, width: number, height: number): TextureHandle {
  const handle = texture.data({ data, width, height, colorSpace: "linear" });
  handle.wrapS = "clamp";
  handle.wrapT = "clamp";
  handle.minFilter = "linear";
  handle.magFilter = "linear";
  return handle;
}

const cardMaterials = new WeakMap<BakedOctahedralImpostorAtlas, AuraMaterialSpec>();

/**
 * The impostor card material for a baked atlas (cached per atlas object). The atlas textures are
 * `texture.data` handles over the bake's `albedoAtlas` and `normalDepthAtlas`.
 */
export function octahedralImpostorCardMaterial(
  atlas: BakedOctahedralImpostorAtlas,
  shading: OctahedralImpostorCardShading = {}
): AuraMaterialSpec {
  const shared = Object.keys(shading).length === 0;
  const cached = shared ? cardMaterials.get(atlas) : undefined;
  if (cached) return cached;
  const sun = shading.sunDirection ?? [0.46, 0.78, 0.42];
  const sunLen = Math.hypot(sun[0], sun[1], sun[2]) || 1;
  const uniforms: Record<string, AuraCustomUniformSpec> = {
    u_impAlbedo: { type: "texture2d", value: atlasTexture(atlas.albedoAtlas, atlas.atlasWidth, atlas.atlasHeight) },
    u_impNormalDepth: { type: "texture2d", value: atlasTexture(atlas.normalDepthAtlas, atlas.atlasWidth, atlas.atlasHeight) },
    u_impGrid: { type: "vec4", value: [atlas.gridDim, atlas.tileResolution, atlas.atlasWidth, atlas.atlasHeight] },
    u_impBounds: { type: "vec4", value: [atlas.center[0], atlas.center[1], atlas.center[2], atlas.boundingRadius] },
    u_impShading: { type: "vec4", value: [atlas.alphaCutoff, shading.ambient ?? 0.45, 0, 0] },
    u_impSunDirection: { type: "vec3", value: [sun[0] / sunLen, sun[1] / sunLen, sun[2] / sunLen] },
    u_impSunColor: { type: "vec3", value: [...(shading.sunColor ?? [1.05, 0.96, 0.8])] },
    u_impSkyColor: { type: "vec3", value: [...(shading.skyColor ?? [0.58, 0.76, 0.98])] }
  };
  const custom: AuraCustomMaterialSpec = {
    glsl: { vertex: IMPOSTOR_VERTEX_GLSL, fragment: IMPOSTOR_FRAGMENT_GLSL },
    wgsl: { vertex: IMPOSTOR_VERTEX_WGSL, fragment: IMPOSTOR_FRAGMENT_WGSL },
    uniforms,
    side: "double"
  };
  assertPureCustomMaterialSpec(custom, "octahedralImpostorCardMaterial");
  const spec: AuraMaterialSpec = { kind: "custom", custom, userData: { aura3dImpostor: "octahedral-card", views: atlas.views } };
  if (shared) cardMaterials.set(atlas, spec);
  return spec;
}

const cardGeometries = new WeakMap<BakedOctahedralImpostorAtlas, AuraCustomGeometrySpec>();

/**
 * Unit quad (`[-1, 1]²` in XY) the card shader expands around the atlas centre. Its declared bounds are the
 * atlas bounding sphere's box so frustum culling sees where the card is drawn.
 */
export function octahedralImpostorCardGeometry(atlas: BakedOctahedralImpostorAtlas): AuraCustomGeometrySpec {
  const cached = cardGeometries.get(atlas);
  if (cached) return cached;
  const [cx, cy, cz] = atlas.center;
  const r = atlas.boundingRadius;
  const spec = geometryNodes.define({
    positions: new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    bounds: { min: [cx - r, cy - r, cz - r], max: [cx + r, cy + r, cz + r] }
  });
  cardGeometries.set(atlas, spec);
  return spec;
}
