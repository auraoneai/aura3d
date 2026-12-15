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
