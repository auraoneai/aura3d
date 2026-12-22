// Integrate the GGX half-vector distribution with V=N and a 64-point
// Hammersley sequence. Sample the original cube across face boundaries,
// each sample at the source mip covering its share of the lobe
// (cpuPrefilter.ts ggxSampleLod); u_settings.w is the source face size, 0 without mips.
// The first level stays sharp. WebGPU's framebuffer has its origin at
// the top, so undo its vertical inversion in the *source* face basis.
export const cubeCaptureShader = {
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
    if(float(i)>=u_settings.z) break;
    float p=6.28318530718*float(i)/u_settings.z;
    int j=i;
    float u=0.;
    for(int k=0;k<6;k++){ u=u*2.+float(j&1); j>>=1; }
    u=u/64.+.5/u_settings.z;
    float c=sqrt((1.-u)/(1.+(u_settings.y-1.)*u));
    vec3 h=c*n+sqrt(max(0.,1.-c*c))*(cos(p)*t+sin(p)*b);
    vec3 l=reflect(-n,h);
    float w=max(0.,dot(n,l));
    float lod=0.;
    if(u_settings.w>0.){
      float d=c*c*(u_settings.y-1.)+1.;
      lod=clamp(1.+.5*log2(6.*u_settings.w*u_settings.w*d*d/(u_settings.z*u_settings.y)),0.,max(0.,log2(u_settings.w/4.)));
    }
    sum+=textureLod(u_source,l,lod)*w;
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
fn radiance(d: vec3f, lod: f32) -> vec4f {
  let q=abs(d);
  let dir=select(vec3f(d.x,-d.y,d.z),vec3f(d.x,d.y,-d.z),q.y>q.x && q.y>=q.z);
  return textureSampleLevel(u_sourceTexture,u_sourceSampler,dir,lod);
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
  if(aura.u_settings.y==0.){ return radiance(n,0.); }
  let t=normalize(cross(select(vec3f(1.,0.,0.),vec3f(0.,1.,0.),abs(n.y)<.99),n));
  let b=cross(n,t);
  var sum=vec4f(0.);
  var weight=0.;
  for(var i=0u;i<64u;i++){
    if(f32(i)>=aura.u_settings.z){ break; }
    let p=6.28318530718*f32(i)/aura.u_settings.z;
    let u=f32(reverseBits(i))*2.3283064365386963e-10+.5/aura.u_settings.z;
    let c=sqrt((1.-u)/(1.+(aura.u_settings.y-1.)*u));
    let h=c*n+sqrt(max(0.,1.-c*c))*(cos(p)*t+sin(p)*b);
    let l=reflect(-n,h);
    let w=max(0.,dot(n,l));
    var lod=0.;
    let size=aura.u_settings.w;
    if(size>0.){
      let d=c*c*(aura.u_settings.y-1.)+1.;
      lod=clamp(1.+.5*log2(6.*size*size*d*d/(aura.u_settings.z*aura.u_settings.y)),0.,max(0.,log2(size/4.)));
    }
    sum+=radiance(l,lod)*w;
    weight+=w;
  }
  return sum/weight;
}`
  }
} as const;
