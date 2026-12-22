/**
 * Octahedral impostor band and impostor shadow casters for `instances.model({ impostor, shadowLod: "impostor" })`.
 *
 * The visible card reuses the octahedral impostor card shaders (`world/octahedralImpostorMaterial.ts`): a
 * camera-facing quad per instance that reconstructs the baked mesh from the hemi-octahedral albedo and normal/depth
 * atlases (3-view barycentric blend, normal-atlas lighting, alpha-cutoff silhouette) on WebGL2 and WebGPU.
 *
 * Both materials add a paired depth program (`depthStages`): the card is re-oriented toward the depth pass's eye,
 * which is solved from the pass's view-projection matrix (orthographic: the projection axis, perspective: the
 * eye position), and alpha-tested against the same atlas. So the card casts the baked silhouette into sun, spot and
 * point shadow maps.
 *
 * The shadow proxy is the same card in caster-only mode (`u_a3dImpGate = 1`): its colour pass and every non-shadow
 * depth pass emit no fragments (the vertex leaves clip space), and only renderer shadow passes
 * (`u_a3dShadowCasterPass = 1`, bound by `DepthPass`) rasterise it. Its quad keeps every position at the origin and
 * carries the corner in `uv`, so a generic position-only program cannot draw it either.
 */
import { Geometry, IndexBuffer, VertexBuffer, VertexFormat, type RenderItem } from "@aura3d/rendering";
import type { BakedOctahedralImpostorAtlas } from "@aura3d/rendering/world";
import type { AuraAssetRef, AuraCustomMaterialSpec, AuraCustomUniformSpec, AuraMaterialSpec } from "../agent-api/nodes/types.js";
import { texture, type TextureHandle } from "../agent-api/nodes/texture.js";
import { OCTAHEDRAL_IMPOSTOR_CARD_SHADERS } from "../agent-api/world/octahedralImpostorMaterial.js";
import { createCustomShaderMaterial, type AuraCustomShaderMaterial } from "../agent-api/compiler/customMaterial.js";

/** Atlas layout shared by baked and asset atlases (the `OctahedralImpostorBaker` convention). */
export interface InstanceImpostorAtlasLayout {
  readonly gridDim: number;
  readonly tileResolution: number;
  readonly atlasWidth: number;
  readonly atlasHeight: number;
  readonly center: readonly [number, number, number];
  readonly radius: number;
  readonly alphaCutoff: number;
}

const ATLAS_SAMPLING_GLSL = /* glsl */ `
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

vec2 a3dImpAtlasUv(vec2 cell) {
  float g = u_impGrid.x;
  float res = u_impGrid.y;
  vec3 viewDir = a3dImpDecode(cell / (g - 1.0));
  vec3 basisRef = abs(viewDir.y) > 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 right = normalize(cross(basisRef, viewDir));
  vec3 up = cross(viewDir, right);
  float inv2R = 0.5 / u_impBounds.w;
  float px = clamp((dot(vImpOffset, right) * inv2R + 0.5) * (res - 1.0), 0.0, res - 1.0);
  float py = clamp((dot(vImpOffset, up) * inv2R + 0.5) * (res - 1.0), 0.0, res - 1.0);
  return vec2((cell.x * res + px + 0.5) / u_impGrid.z, (cell.y * res + py + 0.5) / u_impGrid.w);
}
`;

const DEPTH_VERTEX_GLSL = /* glsl */ `
out vec3 vImpOffset;
out vec3 vImpDir;

vec3 a3dImpTowardEye(mat4 vp, vec3 worldCenter) {
  vec4 r0 = vec4(vp[0][0], vp[1][0], vp[2][0], vp[3][0]);
  vec4 r1 = vec4(vp[0][1], vp[1][1], vp[2][1], vp[3][1]);
  vec4 r3 = vec4(vp[0][3], vp[1][3], vp[2][3], vp[3][3]);
  if (dot(r3.xyz, r3.xyz) <= 1e-12 * max(dot(r0.xyz, r0.xyz), 1e-12)) {
    vec3 axis = cross(r0.xyz, r1.xyz);
    return axis.y < 0.0 ? -axis : axis;
  }
  vec3 c13 = cross(r1.xyz, r3.xyz);
  float det = dot(r0.xyz, c13);
  vec3 eye = -(r0.w * c13 + r1.w * cross(r3.xyz, r0.xyz) + r3.w * cross(r0.xyz, r1.xyz)) / det;
  return eye - worldCenter;
}

void main() {
  mat4 m = modelMatrix * instanceMatrix;
  mat3 l = mat3(m);
  vec3 center = u_impBounds.xyz;
  float radius = u_impBounds.w;
  vec3 worldCenter = (m * vec4(center, 1.0)).xyz;
  mat4 vp = projectionMatrix * viewMatrix;
  vec3 toEye = transpose(l) * a3dImpTowardEye(vp, worldCenter);
  vec3 fwd = dot(toEye, toEye) > 1e-12 ? normalize(toEye) : vec3(0.0, 1.0, 0.0);
  vec3 basisRef = abs(fwd.y) > 0.99 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 1.0, 0.0);
  vec3 right = normalize(cross(basisRef, fwd));
  vec3 up = cross(fwd, right);
  vec2 corner = uv * 2.0 - 1.0;
  vec3 offset = (right * corner.x + up * corner.y) * radius;
  vImpOffset = offset;
  vImpDir = fwd;
  gl_Position = (u_a3dImpGate > 0.5 && u_a3dShadowCasterPass < 0.5)
    ? vec4(2.0, 2.0, 2.0, 1.0)
    : vp * m * vec4(center + offset + position * 0.0, 1.0);
}
`;

const DEPTH_FRAGMENT_GLSL = /* glsl */ `
in vec3 vImpOffset;
in vec3 vImpDir;
out vec4 a3dDepthColor;
${ATLAS_SAMPLING_GLSL}
void main() {
  float maxCell = u_impGrid.x - 1.0;
  vec2 g = clamp(a3dImpEncode(vImpDir) * maxCell, 0.0, maxCell);
  vec2 c0 = min(floor(g), vec2(maxCell - 1.0));
  vec2 f = g - c0;
  vec2 c1 = f.x >= f.y ? c0 + vec2(1.0, 0.0) : c0 + vec2(0.0, 1.0);
  vec2 c2 = c0 + vec2(1.0, 1.0);
  vec3 w = f.x >= f.y ? vec3(1.0 - f.x, f.x - f.y, f.y) : vec3(1.0 - f.y, f.y - f.x, f.x);
  float alpha = textureLod(u_impAlbedo, a3dImpAtlasUv(c0), 0.0).a * w.x
    + textureLod(u_impAlbedo, a3dImpAtlasUv(c1), 0.0).a * w.y
    + textureLod(u_impAlbedo, a3dImpAtlasUv(c2), 0.0).a * w.z;
  if (alpha < u_impShading.x) discard;
  a3dDepthColor = vec4(vec3(gl_FragCoord.z), 1.0);
}
`;

const DEPTH_VARYINGS_WGSL = /* wgsl */ `
struct A3dImpDepthOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vImpOffset: vec3<f32>,
  @location(1) vImpDir: vec3<f32>,
};`;

const DEPTH_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
${DEPTH_VARYINGS_WGSL}

fn a3dImpTowardEye(vp: mat4x4<f32>, worldCenter: vec3<f32>) -> vec3<f32> {
  let r0 = vec4<f32>(vp[0][0], vp[1][0], vp[2][0], vp[3][0]);
  let r1 = vec4<f32>(vp[0][1], vp[1][1], vp[2][1], vp[3][1]);
  let r3 = vec4<f32>(vp[0][3], vp[1][3], vp[2][3], vp[3][3]);
  if (dot(r3.xyz, r3.xyz) <= 1e-12 * max(dot(r0.xyz, r0.xyz), 1e-12)) {
    let axis = cross(r0.xyz, r1.xyz);
    return select(axis, -axis, axis.y < 0.0);
  }
  let c13 = cross(r1.xyz, r3.xyz);
  let det = dot(r0.xyz, c13);
  let eye = -(r0.w * c13 + r1.w * cross(r3.xyz, r0.xyz) + r3.w * cross(r0.xyz, r1.xyz)) / det;
  return eye - worldCenter;
}

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> A3dImpDepthOut {
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let m = aura.u_modelMatrix * inst;
  let l = mat3x3<f32>(m[0].xyz, m[1].xyz, m[2].xyz);
  let center = aura.u_impBounds.xyz;
  let radius = aura.u_impBounds.w;
  let worldCenter = (m * vec4<f32>(center, 1.0)).xyz;
  let vp = aura.u_projectionMatrix * aura.u_viewMatrix;
  let toEye = transpose(l) * a3dImpTowardEye(vp, worldCenter);
  var fwd = vec3<f32>(0.0, 1.0, 0.0);
  if (dot(toEye, toEye) > 1e-12) {
    fwd = normalize(toEye);
  }
  let basisRef = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(fwd.y) > 0.99);
  let right = normalize(cross(basisRef, fwd));
  let up = cross(fwd, right);
  let corner = a_uv * 2.0 - vec2<f32>(1.0);
  let offset = (right * corner.x + up * corner.y) * radius;
  var out: A3dImpDepthOut;
  out.vImpOffset = offset;
  out.vImpDir = fwd;
  let clip = vp * m * vec4<f32>(center + offset + a_position * 0.0, 1.0);
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  if (aura.u_a3dImpGate > 0.5 && aura.u_a3dShadowCasterPass < 0.5) {
    out.position = vec4<f32>(2.0, 2.0, 2.0, 1.0);
  }
  return out;
}
`;

const DEPTH_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
${DEPTH_VARYINGS_WGSL}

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

@fragment fn fs_main(in: A3dImpDepthOut) -> @location(0) vec4<f32> {
  let maxCell = aura.u_impGrid.x - 1.0;
  let g = clamp(a3dImpEncode(in.vImpDir) * maxCell, vec2<f32>(0.0), vec2<f32>(maxCell));
  let c0 = min(floor(g), vec2<f32>(maxCell - 1.0));
  let f = g - c0;
  let upper = f.x >= f.y;
  let c1 = select(c0 + vec2<f32>(0.0, 1.0), c0 + vec2<f32>(1.0, 0.0), upper);
  let c2 = c0 + vec2<f32>(1.0, 1.0);
  let w = select(vec3<f32>(1.0 - f.y, f.y - f.x, f.x), vec3<f32>(1.0 - f.x, f.x - f.y, f.y), upper);
  let alpha = textureSampleLevel(u_impAlbedoTexture, u_impAlbedoSampler, a3dImpAtlasUv(c0, in.vImpOffset), 0.0).a * w.x
    + textureSampleLevel(u_impAlbedoTexture, u_impAlbedoSampler, a3dImpAtlasUv(c1, in.vImpOffset), 0.0).a * w.y
    + textureSampleLevel(u_impAlbedoTexture, u_impAlbedoSampler, a3dImpAtlasUv(c2, in.vImpOffset), 0.0).a * w.z;
  if (alpha < aura.u_impShading.x) { discard; }
  return vec4<f32>(in.position.z, in.position.z, in.position.z, 1.0);
}
`;

/** Card colour-pass stages with the caster-only gate spliced in (the gate leaves clip space in the colour pass). */
function gatedForwardStages(): { readonly glsl: { readonly vertex: string; readonly fragment: string }; readonly wgsl: { readonly vertex: string; readonly fragment: string } } {
  const card = OCTAHEDRAL_IMPOSTOR_CARD_SHADERS;
  const glslVertex = card.glsl.vertex.replace(
    "gl_Position = projectionMatrix * viewMatrix * m * vec4(center + offset, 1.0);",
    "gl_Position = u_a3dImpGate > 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * m * vec4(center + offset, 1.0);"
  );
  const wgslVertex = card.wgsl.vertex.replace(
    "  return out;\n}",
    "  if (aura.u_a3dImpGate > 0.5) {\n    out.position = vec4<f32>(2.0, 2.0, 2.0, 1.0);\n  }\n  return out;\n}"
  );
  if (glslVertex === card.glsl.vertex || wgslVertex === card.wgsl.vertex) {
    throw new Error("Octahedral impostor card shaders changed shape; the instance impostor gate could not be spliced in.");
  }
  return { glsl: { vertex: glslVertex, fragment: card.glsl.fragment }, wgsl: { vertex: wgslVertex, fragment: card.wgsl.fragment } };
}

/** Raw stages for validation tests: forward (gated card) and the paired depth program. */
export const INSTANCE_IMPOSTOR_SHADERS = Object.freeze({
  get forward() { return gatedForwardStages(); },
  depth: Object.freeze({
    glsl: Object.freeze({ vertex: DEPTH_VERTEX_GLSL, fragment: DEPTH_FRAGMENT_GLSL }),
    wgsl: Object.freeze({ vertex: DEPTH_VERTEX_WGSL, fragment: DEPTH_FRAGMENT_WGSL })
  })
});

/** Scene lighting the impostor card shades with (linear, already scaled to match the PBR direct/ambient terms). */
export interface InstanceImpostorLighting {
  readonly sunDirection: readonly [number, number, number];
  readonly sunColor: readonly [number, number, number];
  readonly skyColor: readonly [number, number, number];
}

export interface InstanceImpostorResources {
  readonly layout: InstanceImpostorAtlasLayout;
  /** Camera-facing visible card (casts the atlas silhouette in shadow passes). */
  readonly cardMaterial: AuraCustomShaderMaterial;
  readonly cardGeometry: Geometry;
  /** Shadow-only caster card. */
  readonly proxyMaterial: AuraCustomShaderMaterial;
  readonly proxyGeometry: Geometry;
  /** False until an asset atlas's textures have loaded. */
  readonly ready: boolean;
  readonly warnings: readonly string[];
  setLighting(lighting: InstanceImpostorLighting): void;
  dispose(): void;
}

function quadGeometry(layout: InstanceImpostorAtlasLayout, cornersInPosition: boolean): Geometry {
  const vb = new VertexBuffer(VertexFormat.P3N3T2, 4);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  corners.forEach(([x, y], index) => {
    vb.setAttribute(index, "position", cornersInPosition ? [x, y, 0] : [0, 0, 0]);
    vb.setAttribute(index, "normal", [0, 0, 1]);
    vb.setAttribute(index, "uv", [(x + 1) / 2, (y + 1) / 2]);
  });
  const [cx, cy, cz] = layout.center;
  const r = layout.radius;
  return new Geometry(vb, new IndexBuffer([0, 1, 2, 0, 2, 3], 4), "triangles", { min: [cx - r, cy - r, cz - r], max: [cx + r, cy + r, cz + r] });
}

function atlasTexture(data: Uint8Array, width: number, height: number): TextureHandle {
  const handle = texture.data({ data, width, height, colorSpace: "linear" });
  handle.wrapS = "clamp";
  handle.wrapT = "clamp";
  handle.minFilter = "linear";
  handle.magFilter = "linear";
  return handle;
}

function uniformsFor(layout: InstanceImpostorAtlasLayout, albedo: unknown, normalDepth: unknown, gate: number): Record<string, AuraCustomUniformSpec> {
  return {
    u_impAlbedo: { type: "texture2d", value: albedo as never },
    u_impNormalDepth: { type: "texture2d", value: normalDepth as never },
    u_impGrid: { type: "vec4", value: [layout.gridDim, layout.tileResolution, layout.atlasWidth, layout.atlasHeight] },
    u_impBounds: { type: "vec4", value: [layout.center[0], layout.center[1], layout.center[2], layout.radius] },
    u_impShading: { type: "vec4", value: [layout.alphaCutoff, 1, 0, 0] },
    u_impSunDirection: { type: "vec3", value: [0.46, 0.78, 0.42] },
    u_impSunColor: { type: "vec3", value: [1.05, 0.96, 0.8] },
    u_impSkyColor: { type: "vec3", value: [0.26, 0.34, 0.44] },
    u_a3dImpGate: { type: "f32", value: gate },
    u_a3dShadowCasterPass: { type: "f32", value: 0 }
  };
}

/** The `material.custom` spec of the visible card (`gate` 0) or the shadow proxy (`gate` 1). */
export function instanceImpostorMaterialSpec(layout: InstanceImpostorAtlasLayout, albedo: unknown, normalDepth: unknown, gate: 0 | 1): AuraCustomMaterialSpec {
  const forward = gatedForwardStages();
  return {
    glsl: forward.glsl,
    wgsl: forward.wgsl,
    uniforms: uniformsFor(layout, albedo, normalDepth, gate),
    side: "double",
    castShadow: true,
    depthStages: {
      glsl: { vertex: DEPTH_VERTEX_GLSL, fragment: DEPTH_FRAGMENT_GLSL },
      wgsl: { vertex: DEPTH_VERTEX_WGSL, fragment: DEPTH_FRAGMENT_WGSL }
    }
  } as AuraCustomMaterialSpec;
}

function createResources(layout: InstanceImpostorAtlasLayout, albedo: unknown, normalDepth: unknown, name: string): Omit<InstanceImpostorResources, "ready" | "warnings"> {
  const cardMaterial = createCustomShaderMaterial(instanceImpostorMaterialSpec(layout, albedo, normalDepth, 0), `${name}-impostor-card`);
  const proxyMaterial = createCustomShaderMaterial(instanceImpostorMaterialSpec(layout, albedo, normalDepth, 1), `${name}-impostor-shadow`);
  const cardGeometry = quadGeometry(layout, true);
  const proxyGeometry = quadGeometry(layout, false);
  return {
    layout,
    cardMaterial,
    cardGeometry,
    proxyMaterial,
    proxyGeometry,
    setLighting(lighting) {
      for (const material of [cardMaterial, proxyMaterial]) {
        material.setParameter("u_impSunDirection", [...lighting.sunDirection]);
        material.setParameter("u_impSunColor", [...lighting.sunColor]);
        material.setParameter("u_impSkyColor", [...lighting.skyColor]);
      }
    },
    dispose() {
      cardMaterial.dispose();
      proxyMaterial.dispose();
      cardGeometry.dispose();
      proxyGeometry.dispose();
    }
  };
}

/** Impostor resources over a runtime bake (`impostor: "auto"`). */
export function createBakedInstanceImpostor(atlas: BakedOctahedralImpostorAtlas, name: string): InstanceImpostorResources {
  const layout: InstanceImpostorAtlasLayout = {
    gridDim: atlas.gridDim,
    tileResolution: atlas.tileResolution,
    atlasWidth: atlas.atlasWidth,
    atlasHeight: atlas.atlasHeight,
    center: [atlas.center[0], atlas.center[1], atlas.center[2]],
    radius: atlas.boundingRadius,
    alphaCutoff: atlas.alphaCutoff
  };
  const resources = createResources(layout, atlasTexture(atlas.albedoAtlas, atlas.atlasWidth, atlas.atlasHeight),
    atlasTexture(atlas.normalDepthAtlas, atlas.atlasWidth, atlas.atlasHeight), name);
  return { ...resources, ready: true, warnings: [] };
}

/**
 * Metadata a texture asset must carry to be an `instances.model({ impostor })` albedo atlas: the companion
 * normal/depth atlas and the bake layout (`OctahedralImpostorBaker` grid convention).
 */
export interface InstanceImpostorAssetMetadata {
  readonly normalDepth: string | { readonly url: string; readonly sha256?: string; readonly format?: string };
  readonly gridDim: number;
  readonly tileResolution: number;
  readonly center: readonly [number, number, number];
  readonly radius: number;
  readonly alphaCutoff?: number;
}

/** The layout and normal/depth texture ref declared by an impostor atlas asset, or why it cannot be used. */
export function readImpostorAssetMetadata(asset: AuraAssetRef<"texture">): { readonly layout: InstanceImpostorAtlasLayout; readonly normalDepth: AuraAssetRef<"texture"> } | { readonly error: string } {
  const meta = (asset.metadata as { readonly impostor?: Partial<InstanceImpostorAssetMetadata> } | undefined)?.impostor;
  if (!meta) return { error: `texture asset "${asset.id}" has no metadata.impostor (normalDepth, gridDim, tileResolution, center, radius)` };
  const { gridDim, tileResolution, center, radius } = meta;
  if (!Number.isInteger(gridDim) || gridDim! < 2 || !Number.isInteger(tileResolution) || tileResolution! < 2) {
    return { error: `texture asset "${asset.id}" metadata.impostor needs integer gridDim >= 2 and tileResolution >= 2` };
  }
  if (!Array.isArray(center) || center.length !== 3 || center.some((v) => !Number.isFinite(v)) || !(Number(radius) > 0)) {
    return { error: `texture asset "${asset.id}" metadata.impostor needs a finite center [x, y, z] and a positive radius` };
  }
  const source = typeof meta.normalDepth === "string" ? { url: meta.normalDepth } : meta.normalDepth;
  if (!source || typeof source.url !== "string" || !source.url) return { error: `texture asset "${asset.id}" metadata.impostor.normalDepth needs a url` };
  const format = source.format ?? (/\.(\w+)(?:[?#].*)?$/.exec(source.url)?.[1]?.toLowerCase() ?? asset.format);
  const normalDepth = {
    kind: "aura-asset-ref",
    id: `${asset.id}#normalDepth`,
    type: "texture",
    format,
    url: source.url,
    ...(source.sha256 ? { sha256: source.sha256 } : {}),
    ...(asset.request ? { request: asset.request } : {})
  } as unknown as AuraAssetRef<"texture">;
  const alphaCutoff = typeof meta.alphaCutoff === "number" && meta.alphaCutoff > 0 && meta.alphaCutoff < 1 ? meta.alphaCutoff : 0.5;
  return {
    layout: {
      gridDim: gridDim!, tileResolution: tileResolution!, atlasWidth: gridDim! * tileResolution!, atlasHeight: gridDim! * tileResolution!,
      center: [center[0]!, center[1]!, center[2]!], radius: Number(radius), alphaCutoff
    },
    normalDepth
  };
}

/**
 * Impostor resources over a baked atlas texture asset. The two atlas images load asynchronously through the
 * `material.custom` asset-texture path (integrity-checked); `ready` turns true once both are bound.
 */
export function createAssetInstanceImpostor(
  asset: AuraAssetRef<"texture">,
  name: string,
  load: (material: AuraCustomShaderMaterial, spec: AuraMaterialSpec) => { readonly ready: Promise<void>; readonly warnings: readonly string[]; dispose(): void }
): InstanceImpostorResources | { readonly error: string } {
  const meta = readImpostorAssetMetadata(asset);
  if ("error" in meta) return meta;
  const resources = createResources(meta.layout, asset, meta.normalDepth, name);
  const warnings: string[] = [];
  let ready = false;
  let disposed = false;
  const works = [
    load(resources.cardMaterial, { kind: "custom", custom: instanceImpostorMaterialSpec(meta.layout, asset, meta.normalDepth, 0) } as AuraMaterialSpec),
    load(resources.proxyMaterial, { kind: "custom", custom: instanceImpostorMaterialSpec(meta.layout, asset, meta.normalDepth, 1) } as AuraMaterialSpec)
  ];
  void Promise.all(works.map((work) => work.ready)).then(() => {
    for (const work of works) warnings.push(...work.warnings);
    if (!disposed && warnings.length === 0) ready = true;
  }, (error: unknown) => {
    warnings.push(`IMPOSTOR_ATLAS_LOAD_FAILED: ${name}: ${error instanceof Error ? error.message : String(error)}`);
  });
  return {
    ...resources,
    get ready() { return ready; },
    get warnings() { return warnings; },
    dispose() {
      disposed = true;
      for (const work of works) work.dispose();
      resources.dispose();
    }
  };
}

/** Instanced item for a set of instance roots drawn with an impostor material. */
export function impostorItem(
  template: Partial<RenderItem>,
  geometry: Geometry,
  material: AuraCustomShaderMaterial,
  instanceTransforms: Float32Array,
  label: string,
  castShadow: boolean
): RenderItem {
  return {
    ...template,
    geometry,
    material,
    modelMatrix: IDENTITY,
    instanceTransforms,
    temporalObjectKey: instanceTransforms,
    castShadow,
    receiveShadow: false,
    label
  } as RenderItem;
}

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
