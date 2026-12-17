import { material, type AuraMaterialSpec, type AuraTextureRef } from "@aura3d/engine";

export const LOW_SUN_DIR: readonly [number, number, number] = [-0.521, 0.341, -0.782];
export const WATER_Y = 0.0;

const GLSL_NOISE = /* glsl */ `
float sHash(vec2 p){vec3 q=fract(vec3(p.xyx)*0.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float sNoise(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*(3.0-2.0*f);return mix(mix(sHash(i),sHash(i+vec2(1.0,0.0)),u.x),mix(sHash(i+vec2(0.0,1.0)),sHash(i+vec2(1.0,1.0)),u.x),u.y);}
float sFbm(vec2 p){float v=0.0,a=0.5;mat2 r=mat2(0.8,-0.6,0.6,0.8);for(int i=0;i<4;i++){v+=a*sNoise(p);p=r*p*2.03+vec2(13.7,7.3);a*=0.5;}return v;}
float sRainRipple(vec2 p,float t){vec2 cell=floor(p),f=fract(p)-0.5;float ph=fract(t*1.15+sHash(cell));float d=length(f-(vec2(sHash(cell+4.1),sHash(cell+9.2))-0.5)*0.45);return exp(-abs(d-ph*0.44)*28.0)*(1.0-ph)*smoothstep(0.0,0.06,ph);}
vec3 sLanternLight(vec3 wp,vec3 N,vec4 lp){vec3 d=lp.xyz-wp;float r2=dot(d,d)+1.8;vec3 L=d*inversesqrt(r2);return vec3(1.0,0.56,0.18)*(lp.w*(0.32+0.68*max(dot(N,L),0.0))/r2)*exp(-r2*0.012);}`;

const WGSL_NOISE = /* wgsl */ `
fn sHash(p: vec2<f32>) -> f32 { var q = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031); q = q + vec3<f32>(dot(q, q.yzx + vec3<f32>(33.33))); return fract((q.x + q.y) * q.z); }
fn sNoise(p: vec2<f32>) -> f32 { let i = floor(p); let f = fract(p); let u = f * f * (vec2<f32>(3.0) - 2.0 * f); return mix(mix(sHash(i), sHash(i + vec2<f32>(1.0, 0.0)), u.x), mix(sHash(i + vec2<f32>(0.0, 1.0)), sHash(i + vec2<f32>(1.0, 1.0)), u.x), u.y); }
fn sFbm(pIn: vec2<f32>) -> f32 { var p = pIn; var v: f32 = 0.0; var a: f32 = 0.5; let r = mat2x2<f32>(0.8, 0.6, -0.6, 0.8); for (var i: i32 = 0; i < 4; i = i + 1) { v = v + a * sNoise(p); p = r * p * 2.03 + vec2<f32>(13.7, 7.3); a = a * 0.5; } return v; }
fn sRainRipple(p: vec2<f32>, t: f32) -> f32 { let cell = floor(p); let f = fract(p) - vec2<f32>(0.5); let ph = fract(t * 1.15 + sHash(cell)); let d = length(f - (vec2<f32>(sHash(cell + vec2<f32>(4.1, 4.1)), sHash(cell + vec2<f32>(9.2, 9.2))) - vec2<f32>(0.5)) * 0.45); return exp(-abs(d - ph * 0.44) * 28.0) * (1.0 - ph) * smoothstep(0.0, 0.06, ph); }
fn sLanternLight(wp: vec3<f32>, N: vec3<f32>, lp: vec4<f32>) -> vec3<f32> { let d = lp.xyz - wp; let r2 = dot(d, d) + 1.8; let L = d * inverseSqrt(r2); return vec3<f32>(1.0, 0.56, 0.18) * (lp.w * (0.32 + 0.68 * max(dot(N, L), 0.0)) / r2) * exp(-r2 * 0.012); }`;

// ── 1. Triplanar Domain-Warped Highland Rock & Mossy Gorge Terrain ─────────
const TERRAIN_VS_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
layout(location = 4) in vec4 a_color;
out vec3 vW; out vec3 vN; out vec3 vB;
void main(){ vec4 wp=modelMatrix*vec4(position,1.0); vW=wp.xyz; vN=normalize(normalMatrix*normal); vB=a_color.rgb; gl_Position=projectionMatrix*viewMatrix*wp; }`;

const TERRAIN_FS_GLSL = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>
in vec3 vW; in vec3 vN; in vec3 vB; out vec4 outColor;
${GLSL_NOISE}
vec4 tCliffPlane(vec2 uv,vec3 wp){
  // 3D domain-warped FBM craggy rock + fractured basalt blocks (zero regular zebra stripes)
  vec2 warp=vec2(sFbm(uv*0.24+wp.xz*0.03),sFbm(uv*0.28-wp.zy*0.035));
  float strata=sFbm(vec2(uv.x*0.20+warp.x*1.35,wp.y*0.24+warp.y*1.75));
  float crag=sFbm(uv*0.62+warp*0.95);
  float fracJoint=smoothstep(0.16,0.44,abs(sFbm(vec2(uv.x*1.15+warp.y*0.6,uv.y*0.42))-0.5)*2.0);
  float grain=sNoise(uv*2.8)*0.6+sNoise(uv*6.5)*0.4;
  vec3 warmStone=mix(vec3(0.28,0.17,0.105),vec3(0.46,0.31,0.19),smoothstep(0.25,0.78,strata));
  vec3 greyGranite=mix(vec3(0.125,0.128,0.138),vec3(0.23,0.22,0.21),crag);
  vec3 rock=mix(greyGranite,warmStone,smoothstep(0.32,0.76,strata*0.65+crag*0.35));
  rock*=mix(0.56,1.08,fracJoint)*(0.82+0.34*grain);
  return vec4(rock,clamp((crag*0.55+grain*0.45)*fracJoint,0.0,1.0));
}
vec4 tTriCliff(vec3 wp,vec3 n){
  vec3 w=pow(abs(n)+vec3(1e-4),vec3(4.5)); w/=max(w.x+w.y+w.z,1e-4);
  return tCliffPlane(wp.zy*0.32,wp)*w.x+tCliffPlane(wp.xz*0.30,wp)*w.y+tCliffPlane(wp.xy*0.32,wp)*w.z;
}
void main(){
  vec3 wp=vW, N=normalize(vN), V=normalize(cameraPosition-wp);
  float mA=sFbm(wp.xz*0.065), mB=sFbm(wp.xz*0.24), micro=sNoise(wp.xz*3.6)*0.55+sNoise(wp.xz*8.5)*0.45;
  float slope=1.0-clamp(N.y,0.0,1.0);
  float cliffMask=clamp(max(smoothstep(0.16,0.36,slope+(mB-0.5)*0.11),smoothstep(4.8,7.8,wp.y+(mA-0.5)*2.4)*smoothstep(0.06,0.24,slope)),0.0,1.0);
  float pathMask=smoothstep(0.32,0.68,vB.r+(mB-0.5)*0.26);
  float shoreWet=clamp((1.0-smoothstep(-0.2,0.72,wp.y))*max(vB.b,smoothstep(0.8,-0.1,wp.y)),0.0,1.0);

  vec3 meadow=mix(vec3(0.032,0.115,0.028),vec3(0.088,0.215,0.042),smoothstep(0.2,0.8,mA*0.6+mB*0.4));
  meadow=mix(meadow,vec3(0.175,0.235,0.055),smoothstep(0.54,0.88,mB)*0.52)*(0.82+0.34*micro);
  vec3 pathCol=mix(vec3(0.20,0.15,0.095),vec3(0.33,0.26,0.175),mB*0.5+micro*0.5);
  vec3 bankCol=mix(vec3(0.20,0.16,0.115),vec3(0.075,0.078,0.078),smoothstep(0.2,0.85,shoreWet))*(0.76+0.44*sNoise(wp.xz*5.2));
  vec4 cliff=tTriCliff(wp,N);
  float ledgeMoss=smoothstep(0.46,0.80,N.y)*smoothstep(0.30,0.70,mB*0.65+micro*0.35);
  vec3 cliffCol=mix(cliff.rgb,meadow*0.88,ledgeMoss*0.76);

  vec3 baseCol=mix(mix(meadow,pathCol,pathMask),bankCol,smoothstep(0.22,0.72,vB.b+shoreWet*0.6));
  vec3 albedo=mix(baseCol,cliffCol,cliffMask);

  float puddleField=smoothstep(0.42,0.68,sFbm(wp.xz*0.28+vec2(2.4,-1.7)))*smoothstep(0.83,0.96,N.y)*smoothstep(0.15,0.9,wp.y);
  float puddle=puddleField*rainWetness;
  float wet=clamp(max(shoreWet,rainWetness*(0.62+0.38*puddleField)),0.0,1.0);
  albedo*=mix(1.0,0.44,wet*(0.52+0.48*puddle));
  float rip=puddle*(sRainRipple(wp.xz*1.6,uTime)+sRainRipple(wp.xz*2.3+vec2(5.1,3.7),uTime+0.45))*0.35;
  vec3 bumpN=normalize(mix(N+vec3((mB-0.5)*0.22,0.0,(micro-0.5)*0.22)*mix(0.35,1.25,cliffMask),vec3(sin(wp.x*22.0)*rip,1.0,cos(wp.z*22.0)*rip),puddle*0.92));

  vec3 L=normalize(length(u_a3dSunDirection)>0.1?u_a3dSunDirection:sunDirFallback);
  vec3 sunRad=(length(u_a3dSunColor)>0.001&&u_a3dSunIntensity>0.001)?a3dSunRadiance():sunColorFallback;
  float shadow=a3dSunShadowAuto(wp,N);
  float ndl=max(dot(bumpN,L),0.0);
  vec3 H=normalize(L+V);
  float rough=mix(mix(0.88,0.22,wet),0.055,puddle);
  float a2=max(rough*rough,0.003); float ndh=max(dot(bumpN,H),0.0);
  float dDen=ndh*ndh*(a2-1.0)+1.0; float specD=a2/max(3.1415926*dDen*dDen,1e-4);
  float fres=mix(0.03,0.06,wet)+(1.0-mix(0.03,0.06,wet))*pow(1.0-clamp(dot(bumpN,V),0.02,1.0),5.0);
  vec3 spec=sunRad*min(specD*fres*mix(0.10,0.95,max(wet,puddle)),3.5)*ndl*shadow;
  vec3 reflSky=skyColor*fres*(0.18*wet+1.15*puddle);
  vec3 lanterns=sLanternLight(wp,bumpN,lanternA)+sLanternLight(wp,bumpN,lanternB);
  vec3 lanternRefl=(sLanternLight(wp,vec3(0.0,1.0,0.0),lanternA)+sLanternLight(wp,vec3(0.0,1.0,0.0),lanternB))*puddle*fres*2.4;

  vec3 hemi=a3dHemiLight(bumpN);
  vec3 indirect=albedo*((length(hemi)>0.001?hemi*0.34:skyColor*0.28)+mix(vec3(0.04,0.05,0.035),skyColor*0.32,bumpN.y*0.5+0.5))*mix(vec3(0.76,0.88,1.18),vec3(1.0),shadow);
  vec3 lit=(albedo/3.1415926)*sunRad*(ndl*shadow*1.12)+indirect+albedo*lanterns*1.25+spec+reflSky+lanternRefl;
  float dist=length(cameraPosition-wp);
  float fogT=clamp(pow(clamp((dist-fogParams.x)/max(fogParams.y-fogParams.x,1.0),0.0,1.0),1.6)*fogParams.z+smoothstep(5.0,18.0,wp.y)*smoothstep(28.0,78.0,dist)*0.22,0.0,fogParams.w);
  outColor=vec4(max(mix(lit,fogColor,fogT),vec3(0.0)),1.0);
}`;

const TERRAIN_VS_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
struct TVOut { @builtin(position) position: vec4<f32>, @location(0) w: vec3<f32>, @location(1) n: vec3<f32>, @location(2) b: vec3<f32> };
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(4) a_color: vec4<f32>) -> TVOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var o: TVOut; o.w = wp.xyz; o.n = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz); o.b = a_color.rgb;
  o.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w); return o;
}`;

const TERRAIN_FS_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_scene>
#include <a3d_shadow>
${WGSL_NOISE}
fn tCliffPlane(uv: vec2<f32>, wp: vec3<f32>) -> vec4<f32> {
  let warp = vec2<f32>(sFbm(uv * 0.24 + wp.xz * 0.03), sFbm(uv * 0.28 - wp.zy * 0.035));
  let strata = sFbm(vec2<f32>(uv.x * 0.20 + warp.x * 1.35, wp.y * 0.24 + warp.y * 1.75));
  let crag = sFbm(uv * 0.62 + warp * 0.95);
  let fracJoint = smoothstep(0.16, 0.44, abs(sFbm(vec2<f32>(uv.x * 1.15 + warp.y * 0.6, uv.y * 0.42)) - 0.5) * 2.0);
  let grain = sNoise(uv * 2.8) * 0.6 + sNoise(uv * 6.5) * 0.4;
  let warmStone = mix(vec3<f32>(0.28, 0.17, 0.105), vec3<f32>(0.46, 0.31, 0.19), smoothstep(0.25, 0.78, strata));
  let greyGranite = mix(vec3<f32>(0.125, 0.128, 0.138), vec3<f32>(0.23, 0.22, 0.21), crag);
  var rock = mix(greyGranite, warmStone, smoothstep(0.32, 0.76, strata * 0.65 + crag * 0.35));
  rock = rock * (mix(0.56, 1.08, fracJoint) * (0.82 + 0.34 * grain));
  return vec4<f32>(rock, clamp((crag * 0.55 + grain * 0.45) * fracJoint, 0.0, 1.0));
}
fn tTriCliff(wp: vec3<f32>, n: vec3<f32>) -> vec4<f32> {
  var w = pow(abs(n) + vec3<f32>(1e-4), vec3<f32>(4.5)); w = w / max(w.x + w.y + w.z, 1e-4);
  return tCliffPlane(wp.zy * 0.32, wp) * w.x + tCliffPlane(wp.xz * 0.30, wp) * w.y + tCliffPlane(wp.xy * 0.32, wp) * w.z;
}
@fragment fn fs_main(@builtin(position) fragPos: vec4<f32>, @location(0) wp: vec3<f32>, @location(1) vN: vec3<f32>, @location(2) vB: vec3<f32>) -> @location(0) vec4<f32> {
  let N = normalize(vN); let V = normalize(aura.u_cameraPosition - wp);
  let mA = sFbm(wp.xz * 0.065); let mB = sFbm(wp.xz * 0.24); let micro = sNoise(wp.xz * 3.6) * 0.55 + sNoise(wp.xz * 8.5) * 0.45;
  let slope = 1.0 - clamp(N.y, 0.0, 1.0);
  let cliffMask = clamp(max(smoothstep(0.16, 0.36, slope + (mB - 0.5) * 0.11), smoothstep(4.8, 7.8, wp.y + (mA - 0.5) * 2.4) * smoothstep(0.06, 0.24, slope)), 0.0, 1.0);
  let pathMask = smoothstep(0.32, 0.68, vB.r + (mB - 0.5) * 0.26);
  let shoreWet = clamp((1.0 - smoothstep(-0.2, 0.72, wp.y)) * max(vB.b, smoothstep(0.8, -0.1, wp.y)), 0.0, 1.0);

  var meadow = mix(vec3<f32>(0.032, 0.115, 0.028), vec3<f32>(0.088, 0.215, 0.042), smoothstep(0.2, 0.8, mA * 0.6 + mB * 0.4));
  meadow = mix(meadow, vec3<f32>(0.175, 0.235, 0.055), smoothstep(0.54, 0.88, mB) * 0.52) * (0.82 + 0.34 * micro);
  let pathCol = mix(vec3<f32>(0.20, 0.15, 0.095), vec3<f32>(0.33, 0.26, 0.175), mB * 0.5 + micro * 0.5);
  let bankCol = mix(vec3<f32>(0.20, 0.16, 0.115), vec3<f32>(0.075, 0.078, 0.078), smoothstep(0.2, 0.85, shoreWet)) * (0.76 + 0.44 * sNoise(wp.xz * 5.2));
  let cliff = tTriCliff(wp, N);
  let ledgeMoss = smoothstep(0.46, 0.80, N.y) * smoothstep(0.30, 0.70, mB * 0.65 + micro * 0.35);
  let cliffCol = mix(cliff.rgb, meadow * 0.88, ledgeMoss * 0.76);

  let baseCol = mix(mix(meadow, pathCol, pathMask), bankCol, smoothstep(0.22, 0.72, vB.b + shoreWet * 0.6));
  var albedo = mix(baseCol, cliffCol, cliffMask);

  let puddleField = smoothstep(0.42, 0.68, sFbm(wp.xz * 0.28 + vec2<f32>(2.4, -1.7))) * smoothstep(0.83, 0.96, N.y) * smoothstep(0.15, 0.9, wp.y);
  let puddle = puddleField * aura.u_rainWetness;
  let wet = clamp(max(shoreWet, aura.u_rainWetness * (0.62 + 0.38 * puddleField)), 0.0, 1.0);
  albedo = albedo * mix(1.0, 0.44, wet * (0.52 + 0.48 * puddle));
  let rip = puddle * (sRainRipple(wp.xz * 1.6, aura.u_time) + sRainRipple(wp.xz * 2.3 + vec2<f32>(5.1, 3.7), aura.u_time + 0.45)) * 0.35;
  let bumpN = normalize(mix(N + vec3<f32>((mB - 0.5) * 0.22, 0.0, (micro - 0.5) * 0.22) * mix(0.35, 1.25, cliffMask), vec3<f32>(sin(wp.x * 22.0) * rip, 1.0, cos(wp.z * 22.0) * rip), puddle * 0.92));

  let L = normalize(select(aura.u_sunDirFallback, aura.u_a3dSunDirection, length(aura.u_a3dSunDirection) > 0.1));
  let sunRad = select(aura.u_sunColorFallback, a3dSunRadiance(), length(aura.u_a3dSunColor) > 0.001 && aura.u_a3dSunIntensity > 0.001);
  let shadow = a3dSunShadowPx(wp, N, L, fragPos.xy);
  let ndl = max(dot(bumpN, L), 0.0);
  let H = normalize(L + V);
  let rough = mix(mix(0.88, 0.22, wet), 0.055, puddle);
  let a2 = max(rough * rough, 0.003); let ndh = max(dot(bumpN, H), 0.0);
  let dDen = ndh * ndh * (a2 - 1.0) + 1.0; let specD = a2 / max(3.1415926 * dDen * dDen, 1e-4);
  let f0 = mix(0.03, 0.06, wet);
  let fres = f0 + (1.0 - f0) * pow(max(1.0 - clamp(dot(bumpN, V), 0.02, 1.0), 0.0), 5.0);
  let spec = sunRad * (min(specD * fres * mix(0.10, 0.95, max(wet, puddle)), 3.5) * ndl * shadow);
  let reflSky = aura.u_skyColor * fres * (0.18 * wet + 1.15 * puddle);
  let lanterns = sLanternLight(wp, bumpN, aura.u_lanternA) + sLanternLight(wp, bumpN, aura.u_lanternB);
  let lanternRefl = (sLanternLight(wp, vec3<f32>(0.0, 1.0, 0.0), aura.u_lanternA) + sLanternLight(wp, vec3<f32>(0.0, 1.0, 0.0), aura.u_lanternB)) * puddle * fres * 2.4;

  let hemi = a3dHemiLight(bumpN);
  let hTerm = select(aura.u_skyColor * 0.28, hemi * 0.34, length(hemi) > 0.001);
  let indirect = albedo * (hTerm + mix(vec3<f32>(0.04, 0.05, 0.035), aura.u_skyColor * 0.32, bumpN.y * 0.5 + 0.5)) * mix(vec3<f32>(0.76, 0.88, 1.18), vec3<f32>(1.0), shadow);
  let lit = (albedo / 3.1415926) * sunRad * (ndl * shadow * 1.12) + indirect + albedo * lanterns * 1.25 + spec + reflSky + lanternRefl;
  let dist = length(aura.u_cameraPosition - wp);
  let dNorm = clamp((dist - aura.u_fogParams.x) / max(aura.u_fogParams.y - aura.u_fogParams.x, 1.0), 0.0, 1.0);
  let fogT = clamp(pow(max(dNorm, 0.0), 1.6) * aura.u_fogParams.z + smoothstep(5.0, 18.0, wp.y) * smoothstep(28.0, 78.0, dist) * 0.22, 0.0, aura.u_fogParams.w);
  return vec4<f32>(max(mix(lit, aura.u_fogColor, fogT), vec3<f32>(0.0)), 1.0);
}`;

// ── 2. Physical River (Crystal Turquoise Day / Midnight Sapphire Twilight) ─
const RIVER_VS_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vW; out vec3 vN; out vec2 vUv;
void main(){
  vec3 p=position; float wAmp=0.016+waterEnv.x*0.034;
  p.y+=sin(p.z*0.72-uTime*2.1+p.x*0.4)*wAmp+cos(p.x*1.5-uTime*2.8+p.z*0.9)*wAmp*0.5;
  vec4 wp=modelMatrix*vec4(p,1.0); vW=wp.xyz; vN=normalize(normalMatrix*normal); vUv=uv;
  gl_Position=projectionMatrix*viewMatrix*wp;
}`;

const RIVER_FS_GLSL = /* glsl */ `
in vec3 vW; in vec3 vN; in vec2 vUv; out vec4 outColor;
${GLSL_NOISE}
vec3 sWaterLantern(vec3 wp,vec3 N,vec3 V,vec4 lp){
  vec3 d=lp.xyz-wp; float r2=dot(d,d)+2.2;
  float pool=exp(-r2*0.048); if(pool<0.002) return vec3(0.0);
  vec3 L=d*inversesqrt(r2), H=normalize(L+V);
  float sp=pow(max(dot(N,H),0.0),26.0)*1.35+0.12*max(dot(N,L),0.0);
  return vec3(1.0,0.54,0.16)*(lp.w*0.18*pool*sp);
}
void main(){
  float t=uTime, wind=waterEnv.x, rain=waterEnv.y, day=waterEnv.z;
  vec2 wp=vW.xz; float bank=clamp(abs(vUv.y*2.0-1.0),0.0,1.0);
  float plunge=smoothstep(-32.0,-43.5,wp.y);
  float depthM=max(0.08,mix(2.6,0.12,pow(bank,1.35))+(sNoise(wp*0.4)-0.5)*0.22);

  vec2 flow=wp+vec2(0.0,-t*(0.9+wind*0.75));
  float rA=sFbm(flow*vec2(1.1,0.55)+vec2(t*0.18,-t*0.45));
  float rB=sFbm(flow*vec2(2.6,1.8)-vec2(t*0.32,t*0.78));
  float ripScale=0.14+wind*0.24+plunge*0.16;
  float drop=rain*(sRainRipple(wp*1.5,t)+sRainRipple(wp*2.1+vec2(3.4,7.2),t+0.5));
  // Physical submerged car hull bow-wave, crisp cellular foam & trailing Kelvin V-wake (ZERO glowing halo!)
  float carSub=carWakeA.w, carSpd=carWakeB.x;
  vec2 dCar=wp-carWakeA.xy;
  float cyaw=cos(carWakeA.z), syaw=sin(carWakeA.z);
  float cFwd=dCar.x*syaw+dCar.y*cyaw;
  float cSide=dCar.x*cyaw-dCar.y*syaw;
  float hullDist=length(vec2(cSide/1.02,cFwd/2.26));
  float ringZone=exp(-max(hullDist-0.98,0.0)*1.15)*smoothstep(0.75,1.04,hullDist)*carSub;
  float ringWave=sin(hullDist*16.0-t*(4.6+carSpd*1.0))*ringZone*(0.32+min(carSpd*0.14,0.95));
  float behind=max(-cFwd-1.1,0.0);
  float vArm=abs(abs(cSide)-(0.88+behind*0.44));
  float wakeLace=smoothstep(0.32,0.82,sNoise(wp*6.5+vec2(0.0,t*2.4))*0.55+rB*0.45);
  float kelvin=exp(-vArm*vArm*3.2)*exp(-behind*0.15)*smoothstep(0.0,0.9,behind)*min(carSpd*0.18,1.0)*carSub;
  float bowBias=mix(0.32,1.0,smoothstep(-0.6,1.8,cFwd));
  float hRim=(hullDist-1.01)/0.075;
  float collar=exp(-(hRim*hRim))*wakeLace*bowBias*(0.24+min(carSpd*0.09,0.52))*carSub;
  float wakeFoam=collar + kelvin*wakeLace*0.85;
  float hullShade=mix(0.62,1.0,smoothstep(0.86,1.28,hullDist)*carSub + (1.0-carSub));
  vec2 wakeGrad=(hullDist>0.05?normalize(dCar):vec2(0.0))*ringWave*0.52;
  vec3 N=normalize(vec3((rA-0.5)*ripScale+(rB-0.5)*ripScale*0.85+sin(wp.x*18.0)*drop*0.45+wakeGrad.x,1.0,(rB-0.5)*ripScale*1.1+cos(wp.y*18.0)*drop*0.45+wakeGrad.y));
  vec3 V=normalize(cameraPosition-vW), L=normalize(sunDir);

  vec3 T=exp(-vec3(0.32,0.068,0.048)*depthM*1.65);
  float caustic=smoothstep(0.56,0.92,rA*0.55+rB*0.45)*smoothstep(0.08,0.5,depthM)*exp(-depthM*0.65)*day;
  vec3 bed=vec3(0.22,0.18,0.11)*(0.75+0.4*sNoise(wp*3.2))*(mix(0.03,0.42,day)+sunColor*(0.45*day+caustic*1.15));
  vec3 body=(bed*T+mix(shallowColor,deepColor,smoothstep(0.15,2.2,depthM))*(vec3(1.0)-T)*1.25)*hullShade;

  float cosV=clamp(dot(N,V),0.04,1.0);
  float F=0.02+0.98*pow(1.0-cosV,5.0);
  vec3 R=reflect(-V,N);
  vec3 refl=mix(skyHorizon,skyZenith,pow(clamp(abs(R.y)*0.95+0.05,0.0,1.0),0.65));
  vec3 H=normalize(L+V);
  float spec=pow(max(dot(N,H),0.0),mix(140.0,48.0,wind*0.6))*F*mix(0.75,2.8,day);
  vec3 rainGlint=skyHorizon*drop*0.35;
  vec3 lanRefl=sWaterLantern(vW,N,V,lanternA)+sWaterLantern(vW,N,V,lanternB)+sWaterLantern(vW,N,V,lanternC);
  vec3 col=mix(body,refl,clamp(F*0.80,0.04,0.68))+sunColor*spec+rainGlint+lanRefl;

  float shoreFoam=smoothstep(0.72,0.98,bank)*(0.42+0.58*rB)+smoothstep(0.92,0.99,bank)*0.48;
  float poolFoam=plunge*smoothstep(0.36,0.80,rA*0.6+rB*0.4)*0.82;
  float gustCap=smoothstep(0.74,0.93,rB)*wind*0.30;
  float foam=clamp(shoreFoam+poolFoam+gustCap+wakeFoam,0.0,0.92);
  col=mix(col,foamColor*(skyHorizon*0.55+sunColor*0.55+vec3(0.06)*day),foam);

  float fogT=clamp((length(cameraPosition-vW)-44.0)/165.0,0.0,0.46);
  outColor=vec4(max(mix(col,fogColor,fogT),vec3(0.0)),mix(0.80,0.97,clamp(depthM*0.45+F*0.45+foam*0.5,0.0,1.0)));
}`;

const RIVER_VS_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
struct RVOut { @builtin(position) position: vec4<f32>, @location(0) w: vec3<f32>, @location(1) n: vec3<f32>, @location(2) uv: vec2<f32> };
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> RVOut {
  var p = a_position; let wAmp = 0.016 + aura.u_waterEnv.x * 0.034;
  p.y = p.y + sin(p.z * 0.72 - aura.u_time * 2.1 + p.x * 0.4) * wAmp + cos(p.x * 1.5 - aura.u_time * 2.8 + p.z * 0.9) * wAmp * 0.5;
  let wp = aura.u_modelMatrix * vec4<f32>(p, 1.0); let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var o: RVOut; o.w = wp.xyz; o.n = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz); o.uv = a_uv;
  o.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w); return o;
}`;

const RIVER_FS_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_NOISE}
fn sWaterLantern(wp: vec3<f32>, N: vec3<f32>, V: vec3<f32>, lp: vec4<f32>) -> vec3<f32> {
  let d = lp.xyz - wp; let r2 = dot(d, d) + 2.2;
  let pool = exp(-r2 * 0.048); if (pool < 0.002) { return vec3<f32>(0.0); }
  let L = d * inverseSqrt(r2); let H = normalize(L + V);
  let sp = pow(max(dot(N, H), 0.0), 26.0) * 1.35 + 0.12 * max(dot(N, L), 0.0);
  return vec3<f32>(1.0, 0.54, 0.16) * (lp.w * 0.18 * pool * sp);
}
@fragment fn fs_main(@location(0) vW: vec3<f32>, @location(1) vN: vec3<f32>, @location(2) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let t = aura.u_time; let wind = aura.u_waterEnv.x; let rain = aura.u_waterEnv.y; let day = aura.u_waterEnv.z;
  let wp = vW.xz; let bank = clamp(abs(vUv.y * 2.0 - 1.0), 0.0, 1.0);
  let plunge = smoothstep(-32.0, -43.5, wp.y);
  let depthM = max(0.08, mix(2.6, 0.12, pow(max(bank, 0.0), 1.35)) + (sNoise(wp * 0.4) - 0.5) * 0.22);

  let flow = wp + vec2<f32>(0.0, -t * (0.9 + wind * 0.75));
  let rA = sFbm(flow * vec2<f32>(1.1, 0.55) + vec2<f32>(t * 0.18, -t * 0.45));
  let rB = sFbm(flow * vec2<f32>(2.6, 1.8) - vec2<f32>(t * 0.32, t * 0.78));
  let ripScale = 0.14 + wind * 0.24 + plunge * 0.16;
  let drop = rain * (sRainRipple(wp * 1.5, t) + sRainRipple(wp * 2.1 + vec2<f32>(3.4, 7.2), t + 0.5));
  let carSub = aura.u_carWakeA.w; let carSpd = aura.u_carWakeB.x;
  let dCar = wp - aura.u_carWakeA.xy;
  let cyaw = cos(aura.u_carWakeA.z); let syaw = sin(aura.u_carWakeA.z);
  let cFwd = dCar.x * syaw + dCar.y * cyaw;
  let cSide = dCar.x * cyaw - dCar.y * syaw;
  let hullDist = length(vec2<f32>(cSide / 1.02, cFwd / 2.26));
  let ringZone = exp(-max(hullDist - 0.98, 0.0) * 1.15) * smoothstep(0.75, 1.04, hullDist) * carSub;
  let ringWave = sin(hullDist * 16.0 - t * (4.6 + carSpd * 1.0)) * ringZone * (0.32 + min(carSpd * 0.14, 0.95));
  let behind = max(-cFwd - 1.1, 0.0);
  let vArm = abs(abs(cSide) - (0.88 + behind * 0.44));
  let wakeLace = smoothstep(0.32, 0.82, sNoise(wp * 6.5 + vec2<f32>(0.0, t * 2.4)) * 0.55 + rB * 0.45);
  let kelvin = exp(-vArm * vArm * 3.2) * exp(-behind * 0.15) * smoothstep(0.0, 0.9, behind) * min(carSpd * 0.18, 1.0) * carSub;
  let bowBias = mix(0.32, 1.0, smoothstep(-0.6, 1.8, cFwd));
  let hRim = (hullDist - 1.01) / 0.075;
  let collar = exp(-(hRim * hRim)) * wakeLace * bowBias * (0.24 + min(carSpd * 0.09, 0.52)) * carSub;
  let wakeFoam = collar + kelvin * wakeLace * 0.85;
  let hullShade = mix(0.62, 1.0, smoothstep(0.86, 1.28, hullDist) * carSub + (1.0 - carSub));
  let dCarLen = max(length(dCar), 0.05);
  let wakeGrad = (dCar / dCarLen) * (ringWave * 0.52);
  let N = normalize(vec3<f32>((rA - 0.5) * ripScale + (rB - 0.5) * ripScale * 0.85 + sin(wp.x * 18.0) * drop * 0.45 + wakeGrad.x, 1.0, (rB - 0.5) * ripScale * 1.1 + cos(wp.y * 18.0) * drop * 0.45 + wakeGrad.y));
  let V = normalize(aura.u_cameraPosition - vW); let L = normalize(aura.u_sunDir);

  let T = exp(-vec3<f32>(0.32, 0.068, 0.048) * (depthM * 1.65));
  let caustic = smoothstep(0.56, 0.92, rA * 0.55 + rB * 0.45) * smoothstep(0.08, 0.5, depthM) * exp(-depthM * 0.65) * day;
  let bed = vec3<f32>(0.22, 0.18, 0.11) * (0.75 + 0.4 * sNoise(wp * 3.2)) * (vec3<f32>(mix(0.03, 0.42, day)) + aura.u_sunColor * (0.45 * day + caustic * 1.15));
  let body = (bed * T + mix(aura.u_shallowColor, aura.u_deepColor, smoothstep(0.15, 2.2, depthM)) * (vec3<f32>(1.0) - T) * 1.25) * hullShade;

  let cosV = clamp(dot(N, V), 0.04, 1.0);
  let F = 0.02 + 0.98 * pow(max(1.0 - cosV, 0.0), 5.0);
  let R = reflect(-V, N);
  let refl = mix(aura.u_skyHorizon, aura.u_skyZenith, pow(max(clamp(abs(R.y) * 0.95 + 0.05, 0.0, 1.0), 0.0), 0.65));
  let H = normalize(L + V);
  let spec = pow(max(dot(N, H), 0.0), mix(140.0, 48.0, wind * 0.6)) * F * mix(0.75, 2.8, day);
  let rainGlint = aura.u_skyHorizon * drop * 0.35;
  let lanRefl = sWaterLantern(vW, N, V, aura.u_lanternA) + sWaterLantern(vW, N, V, aura.u_lanternB) + sWaterLantern(vW, N, V, aura.u_lanternC);
  var col = mix(body, refl, clamp(F * 0.80, 0.04, 0.68)) + aura.u_sunColor * spec + rainGlint + lanRefl;

  let shoreFoam = smoothstep(0.72, 0.98, bank) * (0.42 + 0.58 * rB) + smoothstep(0.92, 0.99, bank) * 0.48;
  let poolFoam = plunge * smoothstep(0.36, 0.80, rA * 0.6 + rB * 0.4) * 0.82;
  let gustCap = smoothstep(0.74, 0.93, rB) * wind * 0.30;
  let foam = clamp(shoreFoam + poolFoam + gustCap + wakeFoam, 0.0, 0.92);
  col = mix(col, aura.u_foamColor * (aura.u_skyHorizon * 0.55 + aura.u_sunColor * 0.55 + vec3<f32>(0.06 * day)), foam);

  let fogT = clamp((length(aura.u_cameraPosition - vW) - 44.0) / 165.0, 0.0, 0.46);
  return vec4<f32>(max(mix(col, aura.u_fogColor, fogT), vec3<f32>(0.0)), mix(0.80, 0.97, clamp(depthM * 0.45 + F * 0.45 + foam * 0.5, 0.0, 1.0)));
}`;

// ── 3. Backlit Canyon Waterfall & Soft-Feathered Billowing Mist Cards ──────
const WF_VS_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vW; out vec3 vN; out vec2 vUv;
void main(){
  vec3 p=position; float drop=1.0-uv.y;
  p.x+=sin(uTime*1.8+uv.y*4.0)*wfParams.y*0.65*drop;
  p+=normal*(sin(uv.y*12.0+uTime*wfParams.x*5.2+uv.x*7.0)*0.08*drop);
  vec4 wp=modelMatrix*vec4(p,1.0); vW=wp.xyz; vN=normalize(normalMatrix*normal); vUv=uv;
  gl_Position=projectionMatrix*viewMatrix*wp;
}`;

const WF_FS_GLSL = /* glsl */ `
in vec3 vW; in vec3 vN; in vec2 vUv; out vec4 outColor;
${GLSL_NOISE}
void main(){
  vec3 N=normalize(gl_FrontFacing?vN:-vN), V=normalize(cameraPosition-vW), L=normalize(sunDir);
  float scroll=uTime*wfParams.x*1.25;
  float sA=sFbm(vec2(vUv.x*8.0,vUv.y*2.4+scroll));
  float sB=sFbm(vec2(vUv.x*16.0+sA*0.6,vUv.y*4.2+scroll*1.65));
  float streaks=sA*0.58+sB*0.42;
  float crest=smoothstep(0.84,0.99,vUv.y), plunge=1.0-smoothstep(0.0,0.28,vUv.y);
  float feather=smoothstep(0.0,0.16,vUv.x)*smoothstep(1.0,0.84,vUv.x);
  float foam=clamp(smoothstep(0.40,0.78,streaks)+crest*0.75+plunge*0.9,0.0,1.0);
  float back=pow(max(dot(-L,V),0.0),2.6)*0.9+0.22;
  vec3 col=mix(vec3(0.08,0.44,0.52),vec3(0.92,0.97,1.0),foam)*(skyColor*0.55+sunColor*(0.52+0.48*max(dot(N,L),0.0)))+sunColor*vec3(1.1,0.88,0.52)*back*(0.32+0.45*plunge);
  float alpha=clamp((0.55+0.45*streaks+foam*0.35)*feather,0.0,0.95);
  if(alpha<0.02) discard;
  float fogT=clamp((length(cameraPosition-vW)-46.0)/175.0,0.0,0.44);
  outColor=vec4(max(mix(col,fogColor,fogT),vec3(0.0)),alpha);
}`;

const WF_VS_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
struct WfOut { @builtin(position) position: vec4<f32>, @location(0) w: vec3<f32>, @location(1) n: vec3<f32>, @location(2) uv: vec2<f32> };
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> WfOut {
  var p = a_position; let drop = 1.0 - a_uv.y;
  p.x = p.x + sin(aura.u_time * 1.8 + a_uv.y * 4.0) * aura.u_wfParams.y * 0.65 * drop;
  p = p + a_normal * (sin(a_uv.y * 12.0 + aura.u_time * aura.u_wfParams.x * 5.2 + a_uv.x * 7.0) * 0.08 * drop);
  let wp = aura.u_modelMatrix * vec4<f32>(p, 1.0); let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var o: WfOut; o.w = wp.xyz; o.n = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz); o.uv = a_uv;
  o.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w); return o;
}`;

const WF_FS_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_NOISE}
@fragment fn fs_main(@builtin(front_facing) ff: bool, @location(0) vW: vec3<f32>, @location(1) vN: vec3<f32>, @location(2) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let N = normalize(select(-vN, vN, ff)); let V = normalize(aura.u_cameraPosition - vW); let L = normalize(aura.u_sunDir);
  let scroll = aura.u_time * aura.u_wfParams.x * 1.25;
  let sA = sFbm(vec2<f32>(vUv.x * 8.0, vUv.y * 2.4 + scroll));
  let sB = sFbm(vec2<f32>(vUv.x * 16.0 + sA * 0.6, vUv.y * 4.2 + scroll * 1.65));
  let streaks = sA * 0.58 + sB * 0.42;
  let crest = smoothstep(0.84, 0.99, vUv.y); let plunge = 1.0 - smoothstep(0.0, 0.28, vUv.y);
  let feather = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
  let foam = clamp(smoothstep(0.40, 0.78, streaks) + crest * 0.75 + plunge * 0.9, 0.0, 1.0);
  let back = pow(max(dot(-L, V), 0.0), 2.6) * 0.9 + 0.22;
  let col = mix(vec3<f32>(0.08, 0.44, 0.52), vec3<f32>(0.92, 0.97, 1.0), foam) * (aura.u_skyColor * 0.55 + aura.u_sunColor * (0.52 + 0.48 * max(dot(N, L), 0.0))) + aura.u_sunColor * vec3<f32>(1.1, 0.88, 0.52) * back * (0.32 + 0.45 * plunge);
  let alpha = clamp((0.55 + 0.45 * streaks + foam * 0.35) * feather, 0.0, 0.95);
  if (alpha < 0.02) { discard; }
  let fogT = clamp((length(aura.u_cameraPosition - vW) - 46.0) / 175.0, 0.0, 0.44);
  return vec4<f32>(max(mix(col, aura.u_fogColor, fogT), vec3<f32>(0.0)), alpha);
}`;

const MIST_VS_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vW; out vec2 vUv; out float vIsRing;
void main(){
  vIsRing=step(0.5,abs(normal.y));
  vec4 wp=modelMatrix*vec4(position,1.0); vW=wp.xyz; vUv=uv;
  gl_Position=projectionMatrix*viewMatrix*wp;
}`;
const MIST_FS_GLSL = /* glsl */ `
in vec3 vW; in vec2 vUv; in float vIsRing; out vec4 outColor;
${GLSL_NOISE}
void main(){
  vec2 c=(vUv-0.5)*2.0; float r=length(c); if(r>1.0) discard;
  float drift=uTime*(0.42+mistEnv.x*0.35);
  float wisp=sFbm(vUv*3.4+vec2(drift*0.35,-drift*(1.0-vIsRing*0.65)));
  float radial=exp(-r*r*3.4)*smoothstep(1.0,0.18,r);
  float ringWave=vIsRing*smoothstep(0.28,0.75,0.5+0.5*sin(r*13.0-uTime*3.2+wisp*3.0))*smoothstep(1.0,0.35,r)*smoothstep(0.08,0.35,r);
  float alpha=clamp(mix(radial*(0.32+0.68*wisp)*0.34,ringWave*0.46+radial*wisp*0.26,vIsRing),0.0,0.52);
  if(alpha<0.015) discard;
  vec3 col=(skyColor*0.58+sunColor*0.52)*mix(0.85,1.12,wisp);
  float fogT=clamp((length(cameraPosition-vW)-46.0)/175.0,0.0,0.45);
  outColor=vec4(max(mix(col,fogColor,fogT),vec3(0.0)),alpha);
}`;
const MIST_VS_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
struct MOut { @builtin(position) position: vec4<f32>, @location(0) w: vec3<f32>, @location(1) uv: vec2<f32>, @location(2) ring: f32 };
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> MOut {
  let wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0); let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var o: MOut; o.w = wp.xyz; o.uv = a_uv; o.ring = step(0.5, abs(a_normal.y));
  o.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w); return o;
}`;
const MIST_FS_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_NOISE}
@fragment fn fs_main(@location(0) vW: vec3<f32>, @location(1) vUv: vec2<f32>, @location(2) vIsRing: f32) -> @location(0) vec4<f32> {
  let c = (vUv - vec2<f32>(0.5)) * 2.0; let r = length(c); if (r > 1.0) { discard; }
  let drift = aura.u_time * (0.42 + aura.u_mistEnv.x * 0.35);
  let wisp = sFbm(vUv * 3.4 + vec2<f32>(drift * 0.35, -drift * (1.0 - vIsRing * 0.65)));
  let radial = exp(-r * r * 3.4) * smoothstep(1.0, 0.18, r);
  let ringWave = vIsRing * smoothstep(0.28, 0.75, 0.5 + 0.5 * sin(r * 13.0 - aura.u_time * 3.2 + wisp * 3.0)) * smoothstep(1.0, 0.35, r) * smoothstep(0.08, 0.35, r);
  let alpha = clamp(mix(radial * (0.32 + 0.68 * wisp) * 0.34, ringWave * 0.46 + radial * wisp * 0.26, vIsRing), 0.0, 0.52);
  if (alpha < 0.015) { discard; }
  let col = (aura.u_skyColor * 0.58 + aura.u_sunColor * 0.52) * mix(0.85, 1.12, wisp);
  let fogT = clamp((length(aura.u_cameraPosition - vW) - 46.0) / 175.0, 0.0, 0.45);
  return vec4<f32>(max(mix(col, aura.u_fogColor, fogT), vec3<f32>(0.0)), alpha);
}`;

// ── 4. Interactive 10,000-Blade Wildflower Meadow & Explorer Pennant ───────
const GRASS_VS_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vW; out vec3 vN; out vec2 vUv; out float vTr;
void main(){
  vec4 wp=modelMatrix*vec4(position,1.0); float t=clamp(uv.y,0.0,1.0), h=uv.x;
  vec2 d=abs(wp.xz-stateExtent.xy); vec2 tr=vec2(0.0); float cut=1.0;
  if(d.x<stateExtent.z*0.5&&d.y<stateExtent.z*0.5&&stateExtent.w>0.0){
    vec4 st=textureLod(grassState,fract(wp.xz*stateExtent.w),0.0);
    tr=clamp((st.rg*255.0-128.0)/127.0,-1.0,1.0); cut=st.b;
  }
  float trM=min(length(tr),1.0); vec2 wd=normalize(windParams.xy+vec2(1e-5,0.0));
  float ph=dot(wp.xz,wd)*windParams.w-grassTime*(1.9+windParams.z*1.4);
  float wave=0.55+0.45*sin(ph)+0.28*sin(ph*1.9+wp.x*0.3-wp.z*0.2);
  float flut=sin(grassTime*6.4+h*41.0+t*2.8)*0.06*windParams.z;
  vec2 wLean=(wd*(windParams.z*wave*0.34+flut)+vec2(-wd.y,wd.x)*(cos(ph*0.7+h*6.28)*windParams.z*0.14))*(1.0-0.72*trM);
  vec2 lean=wLean+tr*0.50; float bw=t*t;
  wp.x+=lean.x*bw; wp.z+=lean.y*bw; wp.y-=(trM*0.24+(1.0-cut)*0.26+min(dot(wLean,wLean)*0.24,0.22))*t;
  vW=wp.xyz; vN=normalize(normalMatrix*normal); vUv=uv; vTr=trM;
  gl_Position=projectionMatrix*viewMatrix*wp;
}`;

const GRASS_FS_GLSL = /* glsl */ `
#include <a3d_scene>
#include <a3d_shadow>
in vec3 vW; in vec3 vN; in vec2 vUv; in float vTr; out vec4 outColor;
${GLSL_NOISE}
void main(){
  float t=clamp(vUv.y,0.0,1.0), h=vUv.x;
  float pT=clamp((sin(vW.x*0.12+cos(vW.z*0.10)*1.3)+cos(vW.z*0.14))*0.25+0.5,0.0,1.0);
  vec3 col=mix(vec3(0.018,0.068,0.016),mix(vec3(0.055,0.205,0.030),vec3(0.105,0.255,0.038),fract(h*5.7)),smoothstep(0.0,0.52,t));
  col=mix(col,mix(vec3(0.155,0.315,0.042),vec3(0.36,0.37,0.062),clamp(pT*0.7+fract(h*9.3)*0.45,0.0,1.0)),smoothstep(0.45,1.0,t));
  float isFl=0.0;
  if(h>0.845&&t>0.54){
    float pet=smoothstep(0.54,0.78,t), pk=fract(h*37.9);
    vec3 fc=pk<0.42?vec3(0.92,0.40,0.02):(pk<0.74?vec3(0.58,0.16,0.68):vec3(0.96,0.84,0.14));
    col=mix(col,fc,pet); isFl=pet;
  }
  col*=mix(1.0,0.66,grassEnv.x);
  vec3 N=normalize(gl_FrontFacing?vN:-vN), V=normalize(cameraPosition-vW);
  vec3 L=normalize(length(u_a3dSunDirection)>0.1?u_a3dSunDirection:sunDir);
  float shadow=a3dSunShadowAuto(vW,vec3(0.0,1.0,0.0));
  float ndl=clamp(dot(N,L)*0.44+0.56,0.0,1.0);
  float back=pow(max(dot(-L,V),0.0),3.0)*(0.26+0.74*t)*(0.62+0.35*isFl);
  float ao=mix(0.34,1.08,smoothstep(0.0,0.82,t))*mix(1.0,0.66,vTr);
  vec3 lan=sLanternLight(vW,N,lanternA)+sLanternLight(vW,N,lanternB);
  vec3 lit=col*(mix(vec3(0.03,0.05,0.025),skyColor*0.44,smoothstep(0.0,0.85,t))+sunColor*(1.22*ndl+back*1.25)*shadow+lan*1.35)*ao;
  lit+=skyColor*pow(1.0-max(dot(N,V),0.0),2.4)*t*(0.12+0.28*grassEnv.x);
  float fogT=clamp((length(cameraPosition-vW)-42.0)/155.0,0.0,0.44);
  outColor=vec4(max(mix(lit,fogColor,fogT),vec3(0.0)),1.0);
}`;

const GRASS_VS_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
struct GOut { @builtin(position) position: vec4<f32>, @location(0) w: vec3<f32>, @location(1) n: vec3<f32>, @location(2) uv: vec2<f32>, @location(3) tr: f32 };
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> GOut {
  var wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0); let t = clamp(a_uv.y, 0.0, 1.0); let h = a_uv.x;
  let d = abs(wp.xz - aura.u_stateExtent.xy); var tr = vec2<f32>(0.0); var cut: f32 = 1.0;
  if (d.x < aura.u_stateExtent.z * 0.5 && d.y < aura.u_stateExtent.z * 0.5 && aura.u_stateExtent.w > 0.0) {
    let st = textureSampleLevel(u_grassStateTexture, u_grassStateSampler, fract(wp.xz * aura.u_stateExtent.w), 0.0);
    tr = clamp((st.rg * 255.0 - vec2<f32>(128.0)) / 127.0, vec2<f32>(-1.0), vec2<f32>(1.0)); cut = st.b;
  }
  let trM = min(length(tr), 1.0); let wd = normalize(aura.u_windParams.xy + vec2<f32>(1e-5, 0.0));
  let ph = dot(wp.xz, wd) * aura.u_windParams.w - aura.u_grassTime * (1.9 + aura.u_windParams.z * 1.4);
  let wave = 0.55 + 0.45 * sin(ph) + 0.28 * sin(ph * 1.9 + wp.x * 0.3 - wp.z * 0.2);
  let flut = sin(aura.u_grassTime * 6.4 + h * 41.0 + t * 2.8) * 0.06 * aura.u_windParams.z;
  let wLean = (wd * (aura.u_windParams.z * wave * 0.34 + flut) + vec2<f32>(-wd.y, wd.x) * (cos(ph * 0.7 + h * 6.28) * aura.u_windParams.z * 0.14)) * (1.0 - 0.72 * trM);
  let lean = wLean + tr * 0.50; let bw = t * t;
  wp = vec4<f32>(wp.x + lean.x * bw, wp.y - (trM * 0.24 + (1.0 - cut) * 0.26 + min(dot(wLean, wLean) * 0.24, 0.22)) * t, wp.z + lean.y * bw, 1.0);
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var o: GOut; o.w = wp.xyz; o.n = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz); o.uv = a_uv; o.tr = trM;
  o.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w); return o;
}`;

const GRASS_FS_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_scene>
#include <a3d_shadow>
${WGSL_NOISE}
@fragment fn fs_main(@builtin(position) fragPos: vec4<f32>, @builtin(front_facing) ff: bool, @location(0) vW: vec3<f32>, @location(1) vN: vec3<f32>, @location(2) vUv: vec2<f32>, @location(3) vTr: f32) -> @location(0) vec4<f32> {
  let t = clamp(vUv.y, 0.0, 1.0); let h = vUv.x;
  let pT = clamp((sin(vW.x * 0.12 + cos(vW.z * 0.10) * 1.3) + cos(vW.z * 0.14)) * 0.25 + 0.5, 0.0, 1.0);
  var col = mix(vec3<f32>(0.018, 0.068, 0.016), mix(vec3<f32>(0.055, 0.205, 0.030), vec3<f32>(0.105, 0.255, 0.038), fract(h * 5.7)), smoothstep(0.0, 0.52, t));
  col = mix(col, mix(vec3<f32>(0.155, 0.315, 0.042), vec3<f32>(0.36, 0.37, 0.062), clamp(pT * 0.7 + fract(h * 9.3) * 0.45, 0.0, 1.0)), smoothstep(0.45, 1.0, t));
  var isFl: f32 = 0.0;
  if (h > 0.845 && t > 0.54) {
    let pet = smoothstep(0.54, 0.78, t); let pk = fract(h * 37.9);
    let fc = select(select(vec3<f32>(0.96, 0.84, 0.14), vec3<f32>(0.58, 0.16, 0.68), pk < 0.74), vec3<f32>(0.92, 0.40, 0.02), pk < 0.42);
    col = mix(col, fc, pet); isFl = pet;
  }
  col = col * mix(1.0, 0.66, aura.u_grassEnv.x);
  let N = normalize(select(-vN, vN, ff)); let V = normalize(aura.u_cameraPosition - vW);
  let L = normalize(select(aura.u_sunDir, aura.u_a3dSunDirection, length(aura.u_a3dSunDirection) > 0.1));
  let shadow = a3dSunShadowPx(vW, vec3<f32>(0.0, 1.0, 0.0), L, fragPos.xy);
  let ndl = clamp(dot(N, L) * 0.44 + 0.56, 0.0, 1.0);
  let back = pow(max(dot(-L, V), 0.0), 3.0) * (0.26 + 0.74 * t) * (0.62 + 0.35 * isFl);
  let ao = mix(0.34, 1.08, smoothstep(0.0, 0.82, t)) * mix(1.0, 0.66, vTr);
  let lan = sLanternLight(vW, N, aura.u_lanternA) + sLanternLight(vW, N, aura.u_lanternB);
  var lit = col * (mix(vec3<f32>(0.03, 0.05, 0.025), aura.u_skyColor * 0.44, smoothstep(0.0, 0.85, t)) + aura.u_sunColor * (1.22 * ndl + back * 1.25) * shadow + lan * 1.35) * ao;
  lit = lit + aura.u_skyColor * pow(max(1.0 - max(dot(N, V), 0.0), 0.0), 2.4) * t * (0.12 + 0.28 * aura.u_grassEnv.x);
  let fogT = clamp((length(aura.u_cameraPosition - vW) - 42.0) / 155.0, 0.0, 0.44);
  return vec4<f32>(max(mix(lit, aura.u_fogColor, fogT), vec3<f32>(0.0)), 1.0);
}`;

const PENNANT_VS_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vN; out vec2 vUv;
void main(){
  vec3 p=position; float u=clamp(uv.x,0.0,1.0), w=pennantEnv.x;
  p.z+=sin(u*7.5-uTime*(4.5+w*9.5))*(0.04+w*0.14)*u+cos(u*14.0-uTime*(7.0+w*14.0))*0.03*w*u;
  p.y-=max(0.0,1.0-w*0.9)*0.16*u*u;
  vN=normalize(normalMatrix*normal); vUv=uv; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(p,1.0);
}`;
const PENNANT_FS_GLSL = /* glsl */ `
in vec3 vN; in vec2 vUv; out vec4 outColor;
void main(){
  vec3 N=normalize(gl_FrontFacing?vN:-vN); float ndl=clamp(dot(N,normalize(sunDir))*0.5+0.5,0.0,1.0);
  vec3 col=mix(vec3(0.86,0.22,0.06),vec3(0.98,0.68,0.16),smoothstep(0.68,0.95,vUv.x)*step(0.32,vUv.y)*step(vUv.y,0.68));
  outColor=vec4(col*(skyColor*0.42+sunColor*(0.45+0.75*ndl)+vec3(0.12,0.06,0.02)*pennantEnv.y),1.0);
}`;
const PENNANT_VS_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;
struct POut { @builtin(position) position: vec4<f32>, @location(0) n: vec3<f32>, @location(1) uv: vec2<f32> };
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> POut {
  var p = a_position; let u = clamp(a_uv.x, 0.0, 1.0); let w = aura.u_pennantEnv.x;
  p.z = p.z + sin(u * 7.5 - aura.u_time * (4.5 + w * 9.5)) * (0.04 + w * 0.14) * u + cos(u * 14.0 - aura.u_time * (7.0 + w * 14.0)) * 0.03 * w * u;
  p.y = p.y - max(0.0, 1.0 - w * 0.9) * 0.16 * u * u;
  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(p, 1.0);
  var o: POut; o.n = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz); o.uv = a_uv;
  o.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w); return o;
}`;
const PENNANT_FS_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment fn fs_main(@builtin(front_facing) ff: bool, @location(0) vN: vec3<f32>, @location(1) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let N = normalize(select(-vN, vN, ff)); let ndl = clamp(dot(N, normalize(aura.u_sunDir)) * 0.5 + 0.5, 0.0, 1.0);
  let stripe = smoothstep(0.68, 0.95, vUv.x) * step(0.32, vUv.y) * step(vUv.y, 0.68);
  let col = mix(vec3<f32>(0.86, 0.22, 0.06), vec3<f32>(0.98, 0.68, 0.16), stripe);
  return vec4<f32>(col * (aura.u_skyColor * 0.42 + aura.u_sunColor * (0.45 + 0.75 * ndl) + vec3<f32>(0.12, 0.06, 0.02) * aura.u_pennantEnv.y), 1.0);
}`;

export function createGorgeTerrainMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: TERRAIN_VS_GLSL, fragment: TERRAIN_FS_GLSL },
    wgsl: { vertex: TERRAIN_VS_WGSL, fragment: TERRAIN_FS_WGSL },
    uniforms: {
      rainWetness: { type: "f32", value: 0 },
      sunDirFallback: { type: "vec3", value: [...LOW_SUN_DIR] },
      sunColorFallback: { type: "color3", value: [3.6, 2.55, 1.45] },
      skyColor: { type: "color3", value: [0.34, 0.56, 0.90] },
      fogColor: { type: "color3", value: [0.46, 0.60, 0.78] },
      fogParams: { type: "vec4", value: [34, 155, 0.44, 0.58] },
      lanternA: { type: "vec4", value: [9.8, 5.4, 3.8, 0.3] },
      lanternB: { type: "vec4", value: [-1.4, 3.4, 2.5, 0.2] }
    },
    receiveShadow: true, fog: false
  });
}

export function createGorgeRiverMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: RIVER_VS_GLSL, fragment: RIVER_FS_GLSL },
    wgsl: { vertex: RIVER_VS_WGSL, fragment: RIVER_FS_WGSL },
    uniforms: {
      waterEnv: { type: "vec4", value: [0.22, 0, 1.0, 0] },
      shallowColor: { type: "color3", value: [0.06, 0.48, 0.50] },
      deepColor: { type: "color3", value: [0.012, 0.085, 0.19] },
      foamColor: { type: "color3", value: [0.90, 0.97, 1.0] },
      skyHorizon: { type: "color3", value: [0.62, 0.68, 0.80] },
      skyZenith: { type: "color3", value: [0.08, 0.24, 0.58] },
      sunDir: { type: "vec3", value: [...LOW_SUN_DIR] },
      sunColor: { type: "color3", value: [1.4, 0.98, 0.56] },
      fogColor: { type: "color3", value: [0.46, 0.60, 0.78] },
      lanternA: { type: "vec4", value: [-4.2, 4.4, 4.1, 0.2] },
      lanternB: { type: "vec4", value: [4.2, 4.4, 4.1, 0.2] },
      lanternC: { type: "vec4", value: [9.8, 5.4, 3.8, 0.2] },
      carWakeA: { type: "vec4", value: [0, 0, 0, 0] },
      carWakeB: { type: "vec4", value: [0, 0, 0, 0] }
    },
    transparent: true, depthWrite: false, fog: false
  });
}

export function createWaterfallMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: WF_VS_GLSL, fragment: WF_FS_GLSL },
    wgsl: { vertex: WF_VS_WGSL, fragment: WF_FS_WGSL },
    uniforms: {
      wfParams: { type: "vec4", value: [1.05, 0.22, 0, 0] },
      sunDir: { type: "vec3", value: [...LOW_SUN_DIR] },
      sunColor: { type: "color3", value: [1.4, 0.98, 0.56] },
      skyColor: { type: "color3", value: [0.36, 0.58, 0.92] },
      fogColor: { type: "color3", value: [0.46, 0.60, 0.78] }
    },
    transparent: true, depthWrite: false, side: "double", fog: false
  });
}

export function createWaterfallMistMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: MIST_VS_GLSL, fragment: MIST_FS_GLSL },
    wgsl: { vertex: MIST_VS_WGSL, fragment: MIST_FS_WGSL },
    uniforms: {
      mistEnv: { type: "vec4", value: [0.22, 0, 1.0, 0] },
      sunColor: { type: "color3", value: [1.4, 0.98, 0.56] },
      skyColor: { type: "color3", value: [0.36, 0.58, 0.92] },
      fogColor: { type: "color3", value: [0.46, 0.60, 0.78] }
    },
    transparent: true, depthWrite: false, side: "double", fog: false
  });
}

export function createMeadowGrassMaterial(stateTex: AuraTextureRef, stateExtent: ArrayLike<number>): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: GRASS_VS_GLSL, fragment: GRASS_FS_GLSL },
    wgsl: { vertex: GRASS_VS_WGSL, fragment: GRASS_FS_WGSL },
    uniforms: {
      grassState: { type: "texture2d", value: stateTex },
      stateExtent: { type: "vec4", value: [stateExtent[0] ?? 0, stateExtent[1] ?? 0, stateExtent[2] ?? 0, stateExtent[3] ?? 0] },
      windParams: { type: "vec4", value: [0.84, 0.54, 0.22, 0.16] },
      grassTime: { type: "f32", value: 0 },
      grassEnv: { type: "vec4", value: [0, 0, 0, 0] },
      sunDir: { type: "vec3", value: [...LOW_SUN_DIR] },
      sunColor: { type: "color3", value: [1.35, 0.96, 0.56] },
      skyColor: { type: "color3", value: [0.34, 0.58, 0.92] },
      fogColor: { type: "color3", value: [0.46, 0.60, 0.78] },
      lanternA: { type: "vec4", value: [9.8, 5.4, 3.8, 0.3] },
      lanternB: { type: "vec4", value: [-1.4, 3.4, 2.5, 0.2] }
    },
    receiveShadow: true, side: "double", fog: false
  });
}

export function createPennantMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: PENNANT_VS_GLSL, fragment: PENNANT_FS_GLSL },
    wgsl: { vertex: PENNANT_VS_WGSL, fragment: PENNANT_FS_WGSL },
    uniforms: {
      pennantEnv: { type: "vec4", value: [0.22, 0, 0, 0] },
      sunDir: { type: "vec3", value: [...LOW_SUN_DIR] },
      sunColor: { type: "color3", value: [1.35, 0.96, 0.56] },
      skyColor: { type: "color3", value: [0.34, 0.58, 0.92] }
    },
    side: "double", fog: false
  });
}
