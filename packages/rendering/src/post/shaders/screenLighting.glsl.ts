// View-space projection uses positive eye distance and Y-up framebuffer coordinates.
const shared = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D u_depth;
uniform highp sampler2D u_hdr;
uniform vec4 u_params[5];
out vec4 result;
#define projection u_params[0]
#define radius u_params[1].x
#define intensity u_params[1].y
#define cutoff u_params[1].z
#define orthographic (u_params[1].w > 0.5)
#define sao (u_params[2].z > 0.5)
float depthAt(ivec2 p) { return texelFetch(u_depth,p,0).r; }
vec3 pointAt(ivec2 p) {
  float z = depthAt(p);
  vec2 ndc = (vec2(p)+0.5)*2.0/vec2(textureSize(u_depth,0))-1.0;
  return vec3((ndc-projection.zw)*(orthographic ? 1.0 : z)/projection.xy,-z);
}
vec3 axisStep(ivec2 p, ivec2 d, vec3 c) {
  ivec2 last = textureSize(u_depth,0)-1;
  ivec2 a = clamp(p-d,ivec2(0),last), b = clamp(p+d,ivec2(0),last);
  return (b == p || (a != p && abs(depthAt(a)+c.z) < abs(depthAt(b)+c.z))) ? c-pointAt(a) : pointAt(b)-c;
}
vec3 normalAt(ivec2 p, vec3 c) {
  vec3 n = cross(axisStep(p,ivec2(1,0),c),axisStep(p,ivec2(0,1),c));
  float n2 = dot(n,n);
  return n2 > 1e-24 && n2 < 1e30 ? n*inversesqrt(n2) : vec3(0,0,1);
}
`;

export const SCREEN_LIGHT_TRACE_GLSL = shared + /* glsl */ `
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  result = vec4(0);
  if (depthAt(p) >= 1e37 || radius <= 0.0 || intensity <= 0.0) return;
  vec3 c = pointAt(p), n = normalAt(p,c);
  vec2 size = vec2(textureSize(u_depth,0));
  vec2 reach = 0.5*size*abs(projection.xy)*radius/(orthographic ? 1.0 : max(-c.z,1e-6));
  // Fit the sampled footprint to the per-ray visibility budget at high resolution.
  if (!sao) reach *= min(1.0, 64.0/max(1.0,max(reach.x,reach.y)));
  float phase = 6.2831853*fract(52.982*fract(dot(vec2(p),vec2(0.06711,0.00584))));
  vec3 sum = vec3(0);
  for (int i=0;i<32;i++) {
    float angle = phase+2.39996323*float(i);
    vec2 coord = gl_FragCoord.xy + reach*sqrt((float(i)+0.5)/32.0)*vec2(cos(angle),sin(angle));
    if (any(lessThan(coord,vec2(0))) || any(greaterThanEqual(coord,size))) {
      if (!sao) sum += u_params[4].rgb;
      continue;
    }
    ivec2 q = ivec2(coord);
    if (depthAt(q) >= 1e37 || (sao && abs(depthAt(q)+c.z)>cutoff)) continue;
    vec3 s = pointAt(q), delta = s-c;
    float d2 = dot(delta,delta);
    if (d2 <= 1e-12 || d2 >= radius*radius) continue;
    float cosine = max(0.0,dot(n,delta)-(sao ? u_params[2].y : 0.0))*inversesqrt(d2);
    float weight = cosine*(1.0-d2/(radius*radius));
    if (weight <= 0.0) continue;
    if (sao) { sum += vec3(weight*u_params[2].x); continue; }
    float facing = max(0.0,dot(normalAt(q,s),-delta)*inversesqrt(d2));
    if (facing <= 0.0) continue;
    // Check the segment against the nearest surface. Perspective depth is harmonic in screen space.
    // Visit every dominant-axis pixel. A sparse fixed march leaks light across
    // thin walls. Reject over-budget rays instead of assuming clear visibility.
    ivec2 span = abs(q-p);
    int count = max(span.x,span.y);
    if (count > 64) continue;
    bool visible = true;
    for (int j=1;j<count;j++) {
      float t = float(j)/float(count);
      float z = orthographic ? mix(-c.z,-s.z,t) : 1.0/mix(-1.0/c.z,-1.0/s.z,t);
      if (depthAt(ivec2(mix(vec2(p),vec2(q),t)+0.5))+cutoff < z) { visible = false; break; }
    }
    if (visible) sum += max(texelFetch(u_hdr,q,0).rgb,vec3(0))*weight*facing;
  }
  result = vec4(min(vec3(65504),sum*(intensity/32.0)*(sao ? vec3(1) : u_params[3].rgb)),1);
}
`;

// Current-frame only. Walk outwards and stop at the first discontinuity on each side.
export const SCREEN_LIGHT_FILTER_GLSL = shared + /* glsl */ `
uniform highp sampler2D u_light;
uniform bool u_vertical;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  float z = depthAt(p);
  vec4 hdr = texelFetch(u_hdr,p,0);
  if (z >= 1e37) { result = u_vertical ? hdr : vec4(0); return; }
  vec3 sum = texelFetch(u_light,p,0).rgb*6.0;
  float total = 6.0;
  for (int side=-1;side<=1;side+=2) {
    for (int i=1;i<=2;i++) {
      ivec2 q = p+(u_vertical ? ivec2(0,side*i) : ivec2(side*i,0));
      if (any(lessThan(q,ivec2(0))) || any(greaterThanEqual(q,textureSize(u_depth,0)))) break;
      float diff = abs(depthAt(q)-z);
      if (diff > cutoff) break;
      float w = (i==1 ? 4.0 : 1.0)*exp(-diff/max(1e-5,0.01*abs(z)));
      sum += texelFetch(u_light,q,0).rgb*w;
      total += w;
    }
  }
  vec3 light = sum/total;
  if (!u_vertical) { result = vec4(light,1); return; }
  result = vec4(sao ? hdr.rgb*(1.0-clamp(light.r,0.0,1.0)) : hdr.rgb+light,hdr.a);
}
`;
