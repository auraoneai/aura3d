// WebGPU uses top-left texture origin. Mirror the sampling lattice and cross product.
const shared = /* wgsl */ `
struct LightParams {
  projection: vec4f,
  settings: vec4f,
  obscurance: vec4f,
  diffuse: vec4f,
  probe: vec4f,
}
@group(0) @binding(0) var<uniform> u: LightParams;
@group(0) @binding(2) var depthTex: texture_2d<f32>;
@group(0) @binding(3) var hdrTex: texture_2d<f32>;
fn depthAt(p: vec2i) -> f32 { return textureLoad(depthTex,p,0).r; }
fn pointAt(p: vec2i) -> vec3f {
  let z = depthAt(p);
  let ndc = ((vec2f(p)+0.5)*2.0/vec2f(textureDimensions(depthTex))-1.0)*vec2f(1,-1);
  return vec3f((ndc-u.projection.zw)*select(z,1.0,u.settings.w>0.5)/u.projection.xy,-z);
}
fn axisStep(p: vec2i, d: vec2i, c: vec3f) -> vec3f {
  let last = vec2i(textureDimensions(depthTex))-1;
  let a = clamp(p-d,vec2i(0),last);
  let b = clamp(p+d,vec2i(0),last);
  if (all(b == p) || (any(a != p) && abs(depthAt(a)+c.z) < abs(depthAt(b)+c.z))) { return c-pointAt(a); }
  return pointAt(b)-c;
}
fn normalAt(p: vec2i, c: vec3f) -> vec3f {
  let n = cross(axisStep(p,vec2i(1,0),c),axisStep(p,vec2i(0,-1),c));
  let n2 = dot(n,n);
  if (n2 > 1e-24 && n2 < 1e30) { return n*inverseSqrt(n2); }
  return vec3f(0,0,1);
}
`;

export const SCREEN_LIGHT_TRACE_WGSL = shared + /* wgsl */ `
@fragment fn traceLight(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  let radius = u.settings.x;
  let intensity = u.settings.y;
  let cutoff = u.settings.z;
  let orthographic = u.settings.w > 0.5;
  let sao = u.obscurance.z > 0.5;
  if (depthAt(p) >= 1e37 || radius <= 0.0 || intensity <= 0.0) { return vec4f(0); }
  let c = pointAt(p);
  let n = normalAt(p,c);
  let size = vec2f(textureDimensions(depthTex));
  var reach = 0.5*size*abs(u.projection.xy)*radius/select(max(-c.z,1e-6),1.0,orthographic);
  if (!sao) { reach *= min(1.0, 64.0/max(1.0,max(reach.x,reach.y))); }
  let phase = 6.2831853*fract(52.982*fract(dot(vec2f(f32(p.x),size.y-1.0-f32(p.y)),vec2f(0.06711,0.00584))));
  var sum = vec3f(0);
  for (var i=0;i<32;i++) {
    let angle = phase+2.39996323*f32(i);
    let coord = pos.xy + reach*sqrt((f32(i)+0.5)/32.0)*vec2f(cos(angle),-sin(angle));
    if (any(coord<vec2f(0)) || any(coord>=size)) {
      if (!sao) { sum += u.probe.rgb; }
      continue;
    }
    let q = vec2i(coord);
    if (depthAt(q) >= 1e37 || (sao && abs(depthAt(q)+c.z)>cutoff)) { continue; }
    let s = pointAt(q);
    let delta = s-c;
    let d2 = dot(delta,delta);
    if (d2 <= 1e-12 || d2 >= radius*radius) { continue; }
    let cosine = max(0.0,dot(n,delta)-select(0.0,u.obscurance.y,sao))*inverseSqrt(d2);
    let weight = cosine*(1.0-d2/(radius*radius));
    if (weight <= 0.0) { continue; }
    if (sao) { sum += vec3f(weight*u.obscurance.x); continue; }
    let facing = max(0.0,dot(normalAt(q,s),-delta)*inverseSqrt(d2));
    if (facing <= 0.0) { continue; }
    let span = abs(q-p);
    let count = max(span.x,span.y);
    if (count > 64) { continue; }
    var visible = true;
    for (var j=1;j<count;j++) {
      let t = f32(j)/f32(count);
      let z = select(1.0/mix(-1.0/c.z,-1.0/s.z,t),mix(-c.z,-s.z,t),orthographic);
      if (depthAt(vec2i(mix(vec2f(p),vec2f(q),t)+0.5))+cutoff < z) { visible = false; break; }
    }
    if (visible) { sum += max(textureLoad(hdrTex,q,0).rgb,vec3f(0))*weight*facing; }
  }
  return vec4f(min(vec3f(65504),sum*(intensity/32.0)*select(u.diffuse.rgb,vec3f(1),sao)),1);
}
`;

export const SCREEN_LIGHT_FILTER_WGSL = shared + /* wgsl */ `
@group(0) @binding(4) var lightTex: texture_2d<f32>;
@fragment fn filterLight(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  let z = depthAt(p);
  let vertical = u.obscurance.w > 0.5;
  let hdr = textureLoad(hdrTex,p,0);
  if (z >= 1e37) { return select(vec4f(0),hdr,vertical); }
  var sum = textureLoad(lightTex,p,0).rgb*6.0;
  var total = 6.0;
  for (var side=-1;side<=1;side+=2) {
    for (var i=1;i<=2;i++) {
      let q = p+select(vec2i(side*i,0),vec2i(0,side*i),vertical);
      if (any(q<vec2i(0)) || any(q>=vec2i(textureDimensions(depthTex)))) { break; }
      let diff = abs(depthAt(q)-z);
      if (diff > u.settings.z) { break; }
      let w = select(1.0,4.0,i==1)*exp(-diff/max(1e-5,0.01*abs(z)));
      sum += textureLoad(lightTex,q,0).rgb*w;
      total += w;
    }
  }
  let light = sum/total;
  if (!vertical) { return vec4f(light,1); }
  return vec4f(select(hdr.rgb+light,hdr.rgb*(1.0-clamp(light.r,0.0,1.0)),u.obscurance.z>0.5),hdr.a);
}
`;
