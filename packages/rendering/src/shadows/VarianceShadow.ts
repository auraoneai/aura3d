import { DEFAULT_RENDER_STATE } from "../Material";
import type { RenderDevice, RenderShaderProgram, RenderTarget, UniformValue } from "../RenderDevice";
import { Sampler } from "../Sampler";
import type { Texture } from "../Texture";
import { TextureBinding } from "../TextureBinding";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";
import type { AtlasTile } from "./ShadowAtlas";

export interface VarianceSettings {
  readonly blurSamples: number;
  readonly varianceFloor: number;
  readonly lightBleedReduction: number;
}
export const DEFAULT_VARIANCE_SETTINGS: VarianceSettings = { blurSamples: 7, varianceFloor: 2e-5, lightBleedReduction: 0.2 };

export function varianceKernel({ blurSamples, varianceFloor, lightBleedReduction }: VarianceSettings) {
  if (!Number.isInteger(blurSamples) || blurSamples < 1 || blurSamples > 31 || !(blurSamples & 1)
    || !(varianceFloor >= 1e-8 && varianceFloor <= 1) || !(lightBleedReduction >= 0 && lightBleedReduction <= 0.99)) {
    throw new RangeError("SHADOW_VARIANCE_SETTINGS_INVALID");
  }
  const radius = (blurSamples - 1) / 2;
  const sigma = blurSamples / 6;
  return [radius, -0.5 / (sigma * sigma), varianceFloor, lightBleedReduction];
}

// Weighted online variance avoids subtracting two almost equal half-float raw moments.
// Store mean, standard deviation and a small residual for the mean in RGBA16F.
// A negative alpha identifies VSM pixels and carries the bleed threshold. This keeps
// ordinary depth and comparison tiles usable alongside spots in the same atlas.
export const varianceShader = {
  label: "a3d-variance-shadow", marker: "a3d-variance-shadow",
  vertex: `#version 300 es
// a3d-variance-shadow
layout(location=0) in vec3 a_position;
void main(){ gl_Position = vec4(a_position,1.0); }`,
  fragment: `#version 300 es
// a3d-variance-shadow
precision highp float;
precision highp int;
uniform highp sampler2D u_depth;
uniform vec4 u_bounds;
uniform vec4 u_kernel;
uniform vec2 u_axis;
out vec4 result;
void main(){
  ivec2 p = ivec2(gl_FragCoord.xy);
  if(u_axis.x + u_axis.y == 0.0){ result = vec4(texelFetch(u_depth,p,0).r,0.,0.,1.); return; }
  float mean = 0., sum = 0., m2 = 0.;
  int radius = int(u_kernel.x);
  for(int i=-radius;i<=radius;i++){
    ivec2 q = clamp(p+i*ivec2(u_axis),ivec2(u_bounds.xy),ivec2(u_bounds.zw));
    vec4 s = texelFetch(u_depth,q,0);
    float w = exp(float(i*i)*u_kernel.y);
    float z = s.r + u_axis.y*s.b;
    float d = z-mean;
    sum += w;
    mean += d*w/sum;
    m2 += w*(d*(z-mean)+u_axis.y*s.g*s.g);
  }
  float hi = floor(mean*1024.)/1024.;
  result = vec4(hi,sqrt(max(m2/sum,u_axis.y*u_kernel.z)),mean-hi,-1.-u_kernel.w);
}`,
  portableBindings: [
    { name: "u_depth", kind: "texture2d" }, { name: "u_bounds", kind: "vec4" },
    { name: "u_kernel", kind: "vec4" }, { name: "u_axis", kind: "vec2" }
  ],
  webgpu: {
    vertex: `// a3d-variance-shadow
/* @aura3d-bindings */
@vertex fn vs_main(@location(0) pos: vec3f) -> @builtin(position) vec4f { return vec4f(pos,1.0); }`,
    fragment: `// a3d-variance-shadow
/* @aura3d-bindings */
@fragment fn fs_main(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  let axis = aura.u_axis;
  if(axis.x + axis.y == 0.0){ return vec4f(textureLoad(u_depthTexture,p,0).r,0.,0.,1.); }
  var mean = 0.; var sum = 0.; var m2 = 0.;
  let radius = i32(aura.u_kernel.x);
  for(var i = -radius; i <= radius; i++){
    let q = clamp(p+i*vec2i(axis),vec2i(aura.u_bounds.xy),vec2i(aura.u_bounds.zw));
    let s = textureLoad(u_depthTexture,q,0);
    let w = exp(f32(i*i)*aura.u_kernel.y);
    let z = s.r + axis.y*s.b;
    let d = z-mean;
    sum += w;
    mean += d*w/sum;
    m2 += w*(d*(z-mean)+axis.y*s.g*s.g);
  }
  let hi = floor(mean*1024.)/1024.;
  return vec4f(hi,sqrt(max(m2/sum,axis.y*aura.u_kernel.z)),mean-hi,-1.-aura.u_kernel.w);
}`
  }
} as const;

const nearest = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });

/** One scratch target per size class, one filtered result per cascade and one for the atlas. */
export class VarianceShadowPass {
  private readonly targets = new Map<string, RenderTarget>();
  private readonly vertices = new VertexBuffer(VertexFormat.P3, 3);
  private shader?: RenderShaderProgram;

  constructor(private readonly device: RenderDevice) {
    this.vertices.setAttribute(0, "position", [-1, -1, 0]);
    this.vertices.setAttribute(1, "position", [3, -1, 0]);
    this.vertices.setAttribute(2, "position", [-1, 3, 0]);
  }

  private target(label: string, size: number): RenderTarget {
    const old = this.targets.get(label);
    if (old && !old.disposed && old.width === size) return old;
    old?.dispose();
    const target = this.device.createRenderTarget({ label, width: size, height: size, depth: false, format: "rgba16f" });
    this.targets.set(label, target);
    return target;
  }

  filter(source: RenderTarget, label: string, views: readonly { rect: AtlasTile["scissor"]; settings?: VarianceSettings }[]): Texture {
    const size = source.width;
    const result = this.target("vsm-" + label, size);
    const temp = this.target(label === "atlas" ? "vsm-local-temp" : "vsm-sun-temp", size);
    const depth = this.device.kind === "webgpu" ? source.colorTexture : source.depthTexture;
    if (!depth) throw new Error("SHADOW_VSM_DEPTH_UNAVAILABLE");
    const previous = this.device.getRenderTarget?.() ?? null;
    try {
      for (const { rect, settings } of views) {
        const kernel = varianceKernel(settings ?? DEFAULT_VARIANCE_SETTINGS);
        const y = this.device.kind === "webgpu" ? size - rect.y - rect.height : rect.y;
        const bounds = [rect.x, y, rect.x + rect.width - 1, y + rect.height - 1];
        const draw = (src: Texture, dst: RenderTarget, axis: number[], phase: string) => {
          this.device.setRenderTarget(dst);
          (this.device.drawChecked ?? this.device.draw).call(this.device, {
            label: "vsm-" + label + "-" + phase, topology: "triangles", vertexCount: 3,
            vertexBuffer: this.vertices.upload(this.device), vertexFormat: this.vertices.format,
            shader: this.shader ??= this.device.createShaderProgram(varianceShader),
            uniforms: new Map<string, UniformValue>([
              ["u_depth", new TextureBinding({ name: "u_depth", texture: src, sampler: nearest, required: true })],
              ["u_axis", axis], ["u_bounds", bounds], ["u_kernel", kernel]
            ]),
            renderState: { ...DEFAULT_RENDER_STATE, blend: false, depthTest: false, depthWrite: false, cullMode: "none", scissor: rect }
          });
        };
        if (!settings) draw(depth, result, [0, 0], "copy");
        else {
          draw(depth, temp, [1, 0], "horizontal");
          draw(temp.colorTexture, result, [0, 1], "vertical");
        }
      }
      return result.colorTexture;
    } finally { this.device.setRenderTarget(previous); }
  }

  dispose(): void {
    for (const target of this.targets.values()) target.dispose();
    this.targets.clear();
    this.shader?.dispose();
    this.vertices.dispose();
  }
}
