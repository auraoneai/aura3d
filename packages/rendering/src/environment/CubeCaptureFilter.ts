import { mipRoughness } from "./workers/cpuPrefilter";
import type { RenderDevice, RenderResourceCopyOptions, RenderTarget, UniformValue } from "../RenderDevice";
import { RenderPipeline } from "../RenderPipeline";
import { ShaderModule } from "../ShaderModule";
import { TextureBinding } from "../TextureBinding";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";

// Integrate the GGX half-vector distribution with V=N and a 64-point
// Hammersley sequence. Sample the original cube across face boundaries.
// The first level stays sharp. WebGPU's framebuffer has its origin at
// the top, so undo its vertical inversion in the *source* face basis.
function filterShader(): ShaderModule {
  return new ShaderModule({
    label: "cube-capture-ggx", marker: "aura3d.cube-capture-ggx",
    portableBindings: [{ name: "u_settings", kind: "vec4" }, { name: "u_source", kind: "texture-cube", required: true }],
    vertex: `#version 300 es
// aura3d.cube-capture-ggx
in vec3 a_position;
out vec2 v_position;
void main(){ v_position=a_position.xy; gl_Position=vec4(a_position,1.); }`,
    fragment: `#version 300 es
// aura3d.cube-capture-ggx
precision highp float;
in vec2 v_position;
uniform vec4 u_settings;
uniform highp samplerCube u_source;
out vec4 o_color;
void main(){
  int f=int(u_settings.x);
  float x=v_position.x, y=v_position.y;
  vec3 n=normalize(f==0?vec3(1.,-y,-x):f==1?vec3(-1.,-y,x):
    f==2?vec3(x,1.,y):f==3?vec3(x,-1.,-y):f==4?vec3(x,-y,1.):vec3(-x,-y,-1.));
  if(u_settings.y==0.){ o_color=textureLod(u_source,n,0.); return; }
  vec3 t=normalize(cross(abs(n.y)<.99?vec3(0.,1.,0.):vec3(1.,0.,0.),n));
  vec3 b=cross(n,t);
  vec4 sum=vec4(0.);
  float weight=0.;
  for(int i=0;i<64;i++){
    float p=6.28318530718*float(i)/64.;
    int j=i;
    float u=0.;
    for(int k=0;k<6;k++){ u=u*2.+float(j&1); j>>=1; }
    u/=64.;
    float c=sqrt((1.-u)/(1.+(u_settings.y-1.)*u));
    vec3 h=c*n+sqrt(max(0.,1.-c*c))*(cos(p)*t+sin(p)*b);
    vec3 l=reflect(-n,h);
    float w=max(0.,dot(n,l));
    sum+=textureLod(u_source,l,0.)*w;
    weight+=w;
  }
  o_color=sum/weight;
}`,
    webgpu: {
      vertex: `/* @aura3d-bindings */
struct Out { @builtin(position) position: vec4<f32>, @location(0) uv: vec2<f32> };
@vertex fn main(@location(0) p: vec3<f32>) -> Out {
  var out: Out;
  out.position=vec4f(p,1.);
  out.uv=vec2f(p.x,-p.y);
  return out;
}`,
      fragment: `/* @aura3d-bindings */
fn radiance(d: vec3f) -> vec4f {
  let q=abs(d);
  let dir=select(vec3f(d.x,-d.y,d.z),vec3f(d.x,d.y,-d.z),q.y>q.x && q.y>=q.z);
  return textureSampleLevel(u_sourceTexture,u_sourceSampler,dir,0.);
}
@fragment fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  var n=vec3f(-uv.x,-uv.y,-1.);
  switch i32(aura.u_settings.x) {
    case 0: { n=vec3f(1.,-uv.y,-uv.x); }
    case 1: { n=vec3f(-1.,-uv.y,uv.x); }
    case 2: { n=vec3f(uv.x,1.,uv.y); }
    case 3: { n=vec3f(uv.x,-1.,-uv.y); }
    case 4: { n=vec3f(uv.x,-uv.y,1.); }
    default: {}
  }
  n=normalize(n);
  if(aura.u_settings.y==0.){ return radiance(n); }
  let t=normalize(cross(select(vec3f(1.,0.,0.),vec3f(0.,1.,0.),abs(n.y)<.99),n));
  let b=cross(n,t);
  var sum=vec4f(0.);
  var weight=0.;
  for(var i=0u;i<64u;i++){
    let p=6.28318530718*f32(i)/64.;
    let u=f32(reverseBits(i))*2.3283064365386963e-10;
    let c=sqrt((1.-u)/(1.+(aura.u_settings.y-1.)*u));
    let h=c*n+sqrt(max(0.,1.-c*c))*(cos(p)*t+sin(p)*b);
    let l=reflect(-n,h);
    let w=max(0.,dot(n,l));
    sum+=radiance(l)*w;
    weight+=w;
  }
  return sum/weight;
}`
    }
  });
}

interface FilterResources {
  readonly shader: ShaderModule;
  readonly pipeline: RenderPipeline;
  readonly vertices: VertexBuffer;
  readonly vertexBuffer: ReturnType<VertexBuffer["upload"]>;
}

/**
 * 6.0: the GGX filter program, pipeline and triangle are built once per device. Building them for every capture
 * compiled and linked a program (WebGL2) or created a shader module and pipeline (WebGPU) per capture; a cube camera
 * that captures every frame recompiled every frame, and on WebGPU the new pipeline was still compiling when its draws
 * were issued. They live as long as the device (a few hundred bytes of GPU state).
 */
const filterResources = new WeakMap<RenderDevice, FilterResources>();

function filterResourcesFor(device: RenderDevice): FilterResources {
  const cached = filterResources.get(device);
  // A lost and restored context (or a disposed program) rebuilds them.
  if (cached && cached.shader.peek(device) === cached.pipeline.shader && !(cached.vertexBuffer as { readonly disposed?: boolean }).disposed) return cached;
  if (cached) {
    filterResources.delete(device);
    try { cached.vertices.dispose(); cached.shader.dispose(); } catch { /* The lost context already released them. */ }
  }
  const vertices = new VertexBuffer(VertexFormat.P3, 3);
  const shader = filterShader();
  try {
    vertices.setAttribute(0, "position", [-1, -1, 0]);
    vertices.setAttribute(1, "position", [3, -1, 0]);
    vertices.setAttribute(2, "position", [-1, 3, 0]);
    const vertexBuffer = vertices.upload(device);
    const pipeline = new RenderPipeline({ label: "cube-capture-ggx", shader: shader.compile(device), vertexFormat: vertices.format,
      topology: "triangles", renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false } });
    const resources = { shader, pipeline, vertices, vertexBuffer };
    filterResources.set(device, resources);
    return resources;
  } catch (error) {
    vertices.dispose();
    shader.dispose();
    throw error;
  }
}

/** Pause before overwriting scratch until the current layer copy has been queued. */
function* filterSteps(device: RenderDevice, source: RenderTarget, signal?: AbortSignal): Generator<RenderResourceCopyOptions, RenderTarget> {
  const levels = 1 + Math.floor(Math.log2(source.width));
  let cube: RenderTarget | undefined;
  try {
    const { pipeline, vertexBuffer } = filterResourcesFor(device);
    cube = device.createRenderTarget({ width: source.width, height: source.height, format: "rgba16f", depth: false,
      label: source.label + "-ggx", dimension: "cube", mipLevelCount: levels });
    const binding = new TextureBinding({ name: "u_source", texture: source.colorTexture, expectedDimension: "cube", required: true });
    for (let level = 0; level < levels; level++) {
      const size = source.width >> level;
      const roughness = mipRoughness(level, levels);
      const scratch = device.createRenderTarget({ width: size, height: size, format: "rgba16f", depth: false, label: "cube-filter-face" });
      try {
        for (let face = 0; face < 6; face++) {
          signal?.throwIfAborted();
          const previous = device.getRenderTarget?.() ?? null;
          try {
            device.setRenderTarget(scratch);
            device.beginFrame(size, size);
            try {
              const command = pipeline.createDrawCommand({ label: "cube-capture-ggx", vertexBuffer, vertexCount: 3,
                uniforms: new Map<string, UniformValue>([["u_source", binding], ["u_settings", [face, roughness ** 4, 0, 0]]]) });
              if (device.drawChecked) device.drawChecked(command);
              else device.draw(command);
            } finally { device.endFrame(); }
          } finally { if (!device.disposed) device.setRenderTarget(previous); }
          yield { source: scratch, destination: cube, destinationLayer: face, destinationMipLevel: level, signal };
        }
      } finally { scratch.dispose(); }
    }
    signal?.throwIfAborted();
    return cube;
  } catch (error) {
    cube?.dispose();
    throw error;
  }
}

export function filterCapturedCubeSync(device: RenderDevice, source: RenderTarget): RenderTarget {
  if (!device.copyRenderTargetSync) throw new Error("GPU cube capture requires captureAsync() on this backend.");
  const steps = filterSteps(device, source);
  let step = steps.next();
  while (!step.done) {
    try { device.copyRenderTargetSync(step.value); }
    catch (error) { steps.throw(error); throw error; }
    step = steps.next();
  }
  return step.value;
}

export async function filterCapturedCube(device: RenderDevice, source: RenderTarget, signal?: AbortSignal): Promise<RenderTarget> {
  if (!device.copyRenderTarget) throw new Error("HDR cube capture requires GPU subresource copies.");
  const steps = filterSteps(device, source, signal);
  let step = steps.next();
  while (!step.done) {
    // Queue order already puts each copy before the next draw into the scratch face and before any later use of the
    // cube, so only the encoding is awaited: waiting for the GPU queue after each of the 6 x mip copies cost one GPU
    // round trip per copy (48 for a 128 px cube) on every capture.
    try { await device.copyRenderTarget({ ...step.value, waitForQueue: false }); }
    catch (error) { steps.throw(error); throw error; }
    step = steps.next();
  }
  return step.value;
}
