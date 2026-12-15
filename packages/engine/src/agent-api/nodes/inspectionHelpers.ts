import { foldIrradianceBasis, sh9Basis, type Texture } from "@aura3d/rendering";
import { primitive, primitives } from "./primitives.js";
import { auraTextureRefTexture, texture, type TextureHandle } from "./texture.js";
import type { AuraCustomMaterialSpec, AuraTextureDataOptions, AuraTextureRef, AuraVec3 } from "./types.js";

const raster = `
override a3dZeroToOneProjection: bool = false;
fn raster(world: vec4<f32>) -> vec4<f32> {
  let c = aura.u_projectionMatrix * aura.u_viewMatrix * world;
  return vec4<f32>(c.xy, select((c.z+c.w)*0.5, c.z, a3dZeroToOneProjection), c.w);
}`;

type Probe = Float32Array | readonly number[] | readonly AuraVec3[];
interface ProbeOptions {
  readonly mode?: "radiance" | "irradiance";
  readonly radius?: number;
  readonly name?: string;
}

// Pre-fold the engine's signed SH basis constants into each RGB texel. At (1,1,1)
// the polynomial terms are all 1 except 3z²−1 and x²−y². Evaluate the latter at (1,0,0).
function probeStrip(cells: readonly Probe[], mode: ProbeOptions["mode"]) {
  const basis = mode === "radiance" ? sh9Basis : foldIrradianceBasis;
  const scale = basis(1,1,1);
  scale[6] = scale[6]! / 2;
  scale[8] = basis(1,0,0)[8]!;
  const data = new Float32Array(36 * cells.length);
  cells.forEach((cell, row) => {
    const values = cell instanceof Float32Array ? cell : cell.flat();
    if (values.length !== 27) throw new RangeError("Each probe requires nine RGB coefficients.");
    for (let i = 0; i < 27; i++) {
      const k = Math.floor(i / 3);
      const offset = row * 36 + 4 * k + i % 3;
      data[offset] = values[i]! * scale[k]!;
      if (!Number.isFinite(data[offset])) throw new RangeError("Probe coefficients must be finite.");
    }
  });
  const map = texture.data({ width: 9, height: cells.length, format: "rgba32f", colorSpace: "linear", data });
  map.minFilter = map.magFilter = "nearest";
  return map;
}

const terms = ["1.0","n.y","n.z","n.x","n.x*n.y","n.y*n.z","(3.0*n.z*n.z-1.0)","n.x*n.z","(n.x*n.x-n.y*n.y)"];
function probeMaterial(map: TextureHandle): AuraCustomMaterialSpec {
  return {
    uniforms: { lobes: { type: "texture2d", value: map } },
    glsl: {
      vertex: `out vec3 vDirection;
flat out int vCell;
void main() {
  vDirection = normal;
  vCell = gl_InstanceID;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position,1.0);
}`,
      fragment: `in vec3 vDirection;
flat in int vCell;
out vec4 outColor;
void main() {
  vec3 n = normalize(vDirection);
  vec3 rgb = ${terms.map((t,i) => `texelFetch(lobes,ivec2(${i},vCell),0).rgb*${t}`).join(" +\n    ")};
  outColor = vec4(max(rgb,vec3(0.0)),1.0);
}`
    },
    wgsl: {
      vertex: `${raster}
struct ProbeVertex {
  @builtin(position) clip: vec4<f32>,
  @location(0) direction: vec3<f32>,
  @location(1) @interpolate(flat) cell: u32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>,
    @location(8) a_instanceMatrix0: vec4<f32>, @location(9) a_instanceMatrix1: vec4<f32>,
    @location(10) a_instanceMatrix2: vec4<f32>, @location(11) a_instanceMatrix3: vec4<f32>,
    @builtin(instance_index) cell: u32) -> ProbeVertex {
  let inst = mat4x4<f32>(a_instanceMatrix0,a_instanceMatrix1,a_instanceMatrix2,a_instanceMatrix3);
  return ProbeVertex(raster(aura.u_modelMatrix * inst * vec4<f32>(a_position,1.0)), a_normal, cell);
}`,
      fragment: `@fragment fn fs_main(@location(0) direction: vec3<f32>, @location(1) @interpolate(flat) cell: u32) -> @location(0) vec4<f32> {
  let n = normalize(direction);
  let rgb = ${terms.map((t,i) => `textureLoad(u_lobesTexture,vec2<i32>(${i},i32(cell)),0).rgb*${t}`).join(" +\n    ")};
  return vec4<f32>(max(rgb, vec3<f32>(0.0)), 1.0);
}`
    }
  };
}

/** One instanced sphere mesh. Coefficients are in engine SH9 order with Z varying fastest.
 * Remove the node before calling dispose() to free the helper-owned coefficient texture. */
export function probeGridShaded(options: ProbeOptions & {
  readonly min: AuraVec3; readonly max: AuraVec3; readonly divisions: AuraVec3; readonly coefficients: readonly Probe[];
}) {
  const { min, max, divisions, coefficients, radius = 0.1, mode = "irradiance" } = options;
  const [nx,ny,nz] = divisions;
  if (divisions.some(n => !Number.isInteger(n) || n < 1) || nx*ny*nz !== coefficients.length || coefficients.length > 2048 ||
      min.some((v,i) => !Number.isFinite(v) || !Number.isFinite(max[i]) || v > max[i]!) ||
      !(radius > 0 && Number.isFinite(radius)) || !["radiance","irradiance"].includes(mode))
    throw new RangeError("Invalid probe grid bounds, radius, mode or coefficient count (maximum 2048 probes).");
  const at = (i: number, a: number) => min[a]! + (max[a]!-min[a]!) * (divisions[a] === 1 ? 0.5 : i / (divisions[a]!-1));
  const instances: { position: AuraVec3; scale: number }[] = [];
  for (let x=0; x<nx; x++) for (let y=0; y<ny; y++) for (let z=0; z<nz; z++)
    instances.push({ position: [at(x,0),at(y,1),at(z,2)], scale: radius*2 });
  const map = probeStrip(coefficients, mode);
  const builder = primitive("sphere", { instances, name: options.name, castShadow: false, receiveShadow: false,
    material: { kind: "custom", custom: probeMaterial(map) } });
  return Object.assign(builder, { dispose: () => map.dispose() });
}

/** One shaded probe. Radiance uses incident SH9, irradiance includes cosine convolution. */
export function probeShaded(options: ProbeOptions & { readonly center?: AuraVec3; readonly coefficients: Probe }) {
  const center = options.center ?? [0,0,0];
  return probeGridShaded({ ...options, min: center, max: center, divisions: [1,1,1], coefficients: [options.coefficients] });
}

interface QuadOptions {
  readonly source: AuraTextureDataOptions | AuraTextureRef | Texture;
  readonly channel?: "rgba" | "rgb" | "r" | "g" | "b" | "a";
  readonly transfer?: "linear" | "srgb";
  /** Exposure multiplier in linear space, default 1. */
  readonly exposure?: number;
  readonly mip?: number;
  readonly layer?: number;
  readonly name?: string;
  readonly size?: readonly [number,number];
}

/** Unfiltered sample of a CPU image, GPU texture or array layer. "srgb" decodes encoded samples.
 * dispose() releases only a CPU upload created here. A supplied texture remains caller-owned. */
export function textureQuad(options: QuadOptions) {
  const { source, channel = "rgba", transfer = "linear", exposure = 1, layer = 0, mip = 0 } = options;
  if (!["rgba","rgb","r","g","b","a"].includes(channel) || !["linear","srgb"].includes(transfer) ||
      !Number.isFinite(exposure) || exposure < 0 || !Number.isSafeInteger(layer) || layer < 0 || !Number.isSafeInteger(mip) || mip < 0)
    throw new RangeError("Invalid texture preview selection.");
  const owned = "kind" in source || "dimension" in source ? undefined : texture.data(source);
  const handle = owned ?? source as AuraTextureRef | Texture;
  const image = "dimension" in handle ? handle : auraTextureRefTexture(handle);
  if (!image) throw new RangeError("Preview requires a live texture handle.");
  const array = image.dimension === "2d-array";
  if ((!array && image.dimension !== "2d") || image.disposed || layer >= image.layers || mip >= image.mipLevelCount ||
      image.format === "depth24" || /[0-9]u?i$/.test(image.format)) {
    owned?.dispose();
    throw new RangeError("Preview requires a live normalized or floating-point color texture and a valid layer and mip.");
  }
  const rgb = channel === "rgb" || channel === "rgba" ? "pixel.rgb" : "pixel." + channel.repeat(3);
  const alpha = channel === "rgba" ? "pixel.a" : "1.0";
  const decode = transfer === "srgb" && channel !== "a";
  const custom: AuraCustomMaterialSpec = {
    uniforms: { previewMap: { type: array ? "texture2d-array" : "texture2d", value: handle }, gain: { type: "f32", value: exposure } },
    side: "double",
    glsl: {
      vertex: `out vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position,1.0); }`,
      fragment: `in vec2 vUv;
out vec4 outColor;
void main() {
  ivec2 dims = textureSize(previewMap,${mip}).xy;
  ivec2 p = clamp(ivec2(vUv*vec2(dims)),ivec2(0),dims-1);
  vec4 pixel = texelFetch(previewMap,${array ? `ivec3(p,${layer})` : "p"},${mip});
  vec3 c = ${rgb};
  ${decode ? "c = mix(pow(max((c+0.055)/1.055,vec3(0.0)),vec3(2.4)),c/12.92,lessThanEqual(c,vec3(0.04045)));" : ""}
  outColor = vec4(c*gain,${alpha});
}`
    },
    wgsl: {
      vertex: `${raster}
struct QuadVertex { @builtin(position) clip: vec4<f32>, @location(0) coords: vec2<f32>, };
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> QuadVertex {
  return QuadVertex(raster(aura.u_modelMatrix * vec4<f32>(a_position,1.0)),a_uv);
}`,
      fragment: `@fragment fn fs_main(@location(0) coords: vec2<f32>) -> @location(0) vec4<f32> {
  let dims = vec2<i32>(textureDimensions(u_previewMapTexture,${mip}));
  let p = clamp(vec2<i32>(coords*vec2<f32>(dims)),vec2<i32>(0),dims-vec2<i32>(1));
  let pixel = textureLoad(u_previewMapTexture,p,${array ? layer + "," : ""}${mip});
  var c = ${rgb};
  ${decode ? "c = select(pow(max((c+vec3<f32>(0.055))/1.055,vec3<f32>(0.0)),vec3<f32>(2.4)),c/12.92,c<=vec3<f32>(0.04045));" : ""}
  return vec4<f32>(c*aura.u_gain,${alpha});
}`
    }
  };
  const builder = primitives.plane({ name: options.name, params: { orientation: "xy" }, size: options.size ?? [image.width/image.height,1],
    material: { kind: "custom", custom }, castShadow: false, receiveShadow: false });
  return Object.assign(builder, { dispose: () => owned?.dispose() });
}
