import type { NativeShaderStages, PortableShaderBinding } from "../../RenderDevice";
import type { LowResCompositeDefines } from "./lowresComposite.glsl";

const color: PortableShaderBinding = { name: "u_lowRes", kind: "texture2d", required: true };

export function lowResCompositeBindings({ bilateral }: LowResCompositeDefines): readonly PortableShaderBinding[] {
  return bilateral ? [
    { name: "u_depthLinearize", kind: "vec4" },
    { name: "u_lowTexel", kind: "vec2" },
    { name: "u_lowSize", kind: "vec2" },
    { name: "u_bilateralSharpness", kind: "float" },
    color,
    { name: "u_sceneDepth", kind: "depth2d", required: true }
  ] : [color];
}

const varying = /* wgsl */ `
struct CompositeVertex {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};`;

const vertex = /* wgsl */ `
/* @aura3d-bindings */
${varying}
@vertex fn vs_main(@location(0) pos: vec2<f32>) -> CompositeVertex {
  return CompositeVertex(vec4<f32>(pos, 0.0, 1.0), pos * vec2<f32>(0.5, -0.5) + 0.5);
}`;

const depthFilter = /* wgsl */ `
fn viewDepth(uv: vec2<f32>) -> f32 {
  let size = vec2<i32>(textureDimensions(u_sceneDepthTexture));
  let pixel = clamp(vec2<i32>(uv * vec2<f32>(size)), vec2<i32>(0), size - vec2<i32>(1));
  let raw = textureLoad(u_sceneDepthTexture, pixel, 0);
  let p = aura.u_depthLinearize;
  if (p.w == 2.0) { return p.x * pow(p.y / p.x, raw); }
  let d = select(raw, 1.0 - raw, p.w > 0.5);
  if (p.z > 0.5) { return mix(p.x, p.y, d); }
  return p.x * p.y / max(mix(p.y, p.x, d), 1e-6);
}
fn bilateralSample(uv: vec2<f32>, fallback: vec4<f32>) -> vec4<f32> {
  let coord = uv * aura.u_lowSize - 0.5;
  let base = floor(coord) + 0.5;
  let f = fract(coord);
  let center = viewDepth(uv);
  var sum = vec4<f32>(0.0);
  var total = 0.0;
  for (var j = 0; j < 2; j++) {
    for (var i = 0; i < 2; i++) {
      let tap = (base + vec2<f32>(f32(i), f32(j))) * aura.u_lowTexel;
      let spatial = select(1.0 - f.x, f.x, i == 1) * select(1.0 - f.y, f.y, j == 1);
      let w = spatial * exp(-abs(center - viewDepth(tap)) * aura.u_bilateralSharpness);
      sum += textureSampleLevel(u_lowResTexture, u_lowResSampler, tap, 0.0) * w;
      total += w;
    }
  }
  if (total > 1e-5) { return sum / total; }
  return fallback;
}`;

export function lowResCompositeWgsl({ bilateral }: LowResCompositeDefines): NativeShaderStages {
  return { vertex, fragment: /* wgsl */ `
/* @aura3d-bindings */
${varying}
${bilateral ? depthFilter : ""}
@fragment fn fs_main(v: CompositeVertex) -> @location(0) vec4<f32> {
  let filtered = textureSample(u_lowResTexture, u_lowResSampler, v.uv);
  return ${bilateral ? "bilateralSample(v.uv, filtered)" : "filtered"};
}` };
}
