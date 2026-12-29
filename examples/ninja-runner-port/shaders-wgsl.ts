/**
 * A3/W6: WGSL twins of every `material.custom` program in shaders.ts, for `?backend=webgpu`. Each stage is the GLSL line for
 * line, so WebGPU computes the same values; WebGL2 keeps drawing the untouched GLSL (default pixels are unchanged). Authored
 * uniform `foo` reads as `aura.u_foo`, a texture uniform as `u_fooTexture` / `u_fooSampler`.
 *
 * Mapping notes:
 *   - The GLSL adapter wraps `pow` as `pow(max(abs(x), 1e-30), y)`; the twins call `a3dPow` with the same body.
 *   - `atan(y, x)` is `atan2`; `modelViewMatrix` is `u_viewMatrix * u_modelMatrix`; `normalMatrix` is `mat3(u_normalMatrix)`.
 *   - Custom vertex attributes arrive at the geometry's pool locations (`assignCustomAttributeLocations`: names sorted,
 *     locations 3, 5, 6, ...): ground `tone` 3; sparks `seed` 3; flames `aAlive` 3 / `aDistance` 5; particles `aAlpha` 3 /
 *     `aSize` 5 / `tone` 6.
 *   - Point sprites (sparks, spirit flames, particles): WebGPU rasterises a point list as one pixel and has no
 *     `gl_PointSize` / `gl_PointCoord`, so those twins draw one-pixel points with the sprite's centre value (the documented
 *     WebGPU difference).
 */

const MARKER = "/* @aura3d-bindings */";

const CLIP = /* wgsl */ `
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
fn a3dMat3Mul(m: mat4x4<f32>, v: vec3<f32>) -> vec3<f32> {
  return (m * vec4<f32>(v, 0.0)).xyz;
}
`;

const POW = /* wgsl */ `
fn a3dPow(x: f32, y: f32) -> f32 { return pow(max(abs(x), 1e-30), y); }
`;

/** `NOISE` in shaders.ts. */
const NOISE = /* wgsl */ `
fn hash21(p: vec2<f32>) -> f32 { return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453); }
fn vnoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec2<f32>(3.0) - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2<f32>(1.0, 0.0)), f.x), mix(hash21(i + vec2<f32>(0.0, 1.0)), hash21(i + vec2<f32>(1.0, 1.0)), f.x), f.y);
}
fn fbm(p0: vec2<f32>) -> f32 {
  var a = 0.5; var s = 0.0; var p = p0;
  for (var i = 0; i < 4; i = i + 1) { s = s + a * vnoise(p); p = p * 2.03 + vec2<f32>(17.1); a = a * 0.5; }
  return s;
}
`;

/** `LIGHT_AND_FOG` in shaders.ts. */
const LIGHT_AND_FOG = /* wgsl */ `
fn shade(albedo: vec3<f32>, N: vec3<f32>) -> vec3<f32> {
  let sunDir = normalize(vec3<f32>(-40.0, 67.0, 31.0));
  let skyC = vec3<f32>(0.651, 0.831, 0.896);
  let groundC = vec3<f32>(0.216, 0.165, 0.105);
  let hemi = mix(groundC, skyC, N.y * 0.5 + 0.5) * 1.2;
  let sun = vec3<f32>(1.0, 0.768, 0.440) * 3.0 * max(dot(N, sunDir), 0.0);
  return albedo * (hemi + sun) * (1.0 / 3.14159265);
}
fn applyFog(color: vec3<f32>, world: vec3<f32>) -> vec3<f32> {
  let fogC = mix(vec3<f32>(0.462, 0.578, 0.552), vec3<f32>(0.216, 0.323, 0.246), aura.u_fogMix);
  let near = mix(135.0, 75.0, aura.u_fogMix);
  let far = mix(510.0, 320.0, aura.u_fogMix);
  let f = clamp((length(aura.u_cameraPosition - world) - near) / (far - near), 0.0, 1.0);
  return mix(color, fogC, f);
}
`;

function stage(chunks: readonly string[], body: string): string {
  return [MARKER, ...chunks, body].join("\n");
}

export const GROUND_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
struct GroundVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vTone: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(3) tone: vec3<f32>) -> GroundVarying {
  var out: GroundVarying;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.vTone = tone;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const GROUND_FRAGMENT_WGSL = stage([POW, NOISE, LIGHT_AND_FOG], /* wgsl */ `
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vNormal: vec3<f32>, @location(2) vTone: vec3<f32>) -> @location(0) vec4<f32> {
  var N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  if (dot(N, V) < 0.0) { N = -N; }
  let n = fbm(vWorld.xz * 0.42);
  let speck = vnoise(vWorld.xz * 3.1);
  let moss = smoothstep(0.54, 0.78, fbm(vWorld.xz * 0.19 + vec2<f32>(3.7, -5.1))) * smoothstep(0.65, 0.95, N.y);
  let base = mix(vTone, vTone * vec3<f32>(0.72, 0.88, 0.68), moss * 0.42);
  let albedo = base * (0.78 + 0.34 * n) * (0.94 + 0.12 * speck);
  let wet = a3dPow(1.0 - max(0.0, dot(N, V)), 3.0) * 0.08 * smoothstep(0.4, 0.9, n);
  return vec4<f32>(applyFog(shade(albedo, N) + vec3<f32>(0.72, 0.82, 0.96) * wet, vWorld), 1.0);
}`);

export const SOLID_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
struct SolidVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vObject: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>) -> SolidVarying {
  var out: SolidVarying;
  out.vObject = a_position;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const SOLID_FRAGMENT_WGSL = stage([NOISE, LIGHT_AND_FOG], /* wgsl */ `
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vNormal: vec3<f32>, @location(2) vObject: vec3<f32>) -> @location(0) vec4<f32> {
  var N = normalize(vNormal);
  if (dot(N, aura.u_cameraPosition - vWorld) < 0.0) { N = -N; }
  let grain = 0.9 + 0.2 * vnoise(vObject.xz * 7.0 + vec2<f32>(vObject.y * 3.0));
  let lit = shade(aura.u_baseColor * grain, N) + aura.u_glowColor * aura.u_glow;
  return vec4<f32>(applyFog(lit, vWorld), aura.u_solidAlpha);
}`);

export const SKY_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
struct SkyVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vDir: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> SkyVarying {
  var out: SkyVarying;
  out.vDir = a_position;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const SKY_FRAGMENT_WGSL = stage([POW, NOISE], /* wgsl */ `
@fragment fn fs_main(@location(0) vDir: vec3<f32>) -> @location(0) vec4<f32> {
  let d = normalize(vDir);
  let up = max(d.y, 0.0);
  var c = mix(aura.u_skyHorizon, aura.u_skyZenith, a3dPow(up, 0.52));
  let q = d.xz / max(0.08, d.y) * 1.2;
  let cl = vnoise(q) + vnoise(q * 2.1) * 0.5 + vnoise(q * 4.5) * 0.2;
  let cloud = smoothstep(0.96, 1.28, cl) * smoothstep(0.06, 0.24, up);
  c = mix(c, aura.u_skyCloud, cloud * 0.46);
  let sd = max(0.0, dot(d, aura.u_sunDirection));
  let s = a3dPow(sd, 700.0);
  c = c + aura.u_skyGlow * s * 1.5;
  c = c + aura.u_skyGlow * a3dPow(sd, 9.0) * aura.u_skyGlowWide * (1.0 - up);
  let above = smoothstep(0.22, 0.4, d.y);
  let sq = floor(d.xz / max(0.2, d.y) * 260.0);
  let star = step(0.9965, hash21(sq)) * (0.55 + 0.45 * hash21(sq + vec2<f32>(7.3)));
  c = c + vec3<f32>(0.85, 0.9, 1.0) * star * aura.u_skyStars * above * (1.0 - cloud);
  let md = max(0.0, dot(d, aura.u_moonDirection));
  c = c + vec3<f32>(0.92, 0.95, 1.0) * (smoothstep(0.9993, 0.9996, md) * 1.6 + a3dPow(md, 90.0) * 0.18) * aura.u_skyMoon;
  return vec4<f32>(c, 1.0);
}`);

export const WATER_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
struct WaterVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>) -> WaterVarying {
  var out: WaterVarying;
  var p = a_position;
  let w1 = sin(p.z * 0.42 + p.x * 0.19 + aura.u_waterTime * 1.35) * 0.022;
  let w2 = sin(p.x * 0.78 - p.z * 0.36 - aura.u_waterTime * 1.10) * 0.014;
  let w3 = sin((p.z - p.x) * 1.35 + aura.u_waterTime * 1.85) * 0.008;
  let w4 = sin((p.x * 1.65 + p.z * 0.92) - aura.u_waterTime * 1.55) * 0.005;
  p.y = p.y + w1 + w2 + w3 + w4;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(p, 1.0)).xyz;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(out.vWorld, 1.0));
  return out;
}`);

export const WATER_FRAGMENT_WGSL = stage([POW, NOISE], /* wgsl */ `
fn nrHash22(p: vec2<f32>) -> vec2<f32> {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
  p3 = p3 + vec3<f32>(dot(p3, p3.yzx + vec3<f32>(33.33)));
  return fract((p3.xx + p3.yz) * p3.zy);
}
fn nrVoronoiEdge(p: vec2<f32>, t: f32) -> f32 {
  let base = floor(p);
  let cell = fract(p);
  var f1 = 8.0;
  var f2 = 8.0;
  for (var y = -1; y <= 1; y = y + 1) {
    for (var x = -1; x <= 1; x = x + 1) {
      let g = vec2<f32>(f32(x), f32(y));
      let rnd = nrHash22(base + g);
      let pt = g + vec2<f32>(0.5) + 0.36 * sin(vec2<f32>(t * 0.8) + 6.2831853 * rnd);
      let dist = length(pt - cell);
      if (dist < f1) { f2 = f1; f1 = dist; }
      else if (dist < f2) { f2 = dist; }
    }
  }
  return f2 - f1;
}
fn nrJacobianCaustic(p: vec2<f32>, t: f32) -> f32 {
  let p1 = p * 1.12 + vec2<f32>(t * 0.34, -t * 0.22);
  let p2 = p * 1.68 + vec2<f32>(-t * 0.28, t * 0.35);
  let p3 = vec2<f32>(p.x * 0.80 - p.y * 0.60, p.x * 0.60 + p.y * 0.80) * 2.18 + vec2<f32>(t * 0.38, t * 0.21);
  let s1 = sin(p1.x + cos(p1.y * 0.95));
  let c1 = cos(p1.x + cos(p1.y * 0.95));
  let s2 = sin(p2.y - cos(p2.x * 1.05));
  let c2 = cos(p2.y - cos(p2.x * 1.05));
  let s3 = sin(p3.x * 0.88 + p3.y * 0.88);
  let divX = -0.34 * s1 - 0.23 * c2 * 0.72 - 0.17 * s3;
  let divZ = -0.31 * s2 - 0.22 * c1 * 0.68 - 0.17 * s3;
  let crossXZ = 0.19 * (c1 * s2 - s1 * c2);
  let detJ = max((1.0 + divX) * (1.0 + divZ) - crossXZ * crossXZ, 0.22);
  let focus = clamp(1.0 / detJ - 0.72, 0.0, 2.0);
  let web = 1.0 - smoothstep(0.02, 0.21, nrVoronoiEdge(p * 0.9 + vec2<f32>(c1, s2) * 0.16, t * 0.85));
  return focus * (0.45 + 0.85 * web);
}
@fragment fn fs_main(@location(0) vWorld: vec3<f32>) -> @location(0) vec4<f32> {
  // Uniform control flow: screen-footprint derivative LOD before any branch.
  let pxStep = abs(dpdx(vWorld.xz)) + abs(dpdy(vWorld.xz));
  let pxFoot = max(length(pxStep), 1e-4);

  let xz = vec2<f32>(vWorld.x - aura.u_waterTime * 0.42, vWorld.z + aura.u_waterTime * 0.85);
  var slope = vec2<f32>(0.0, 0.0);
  var filteredVar = 0.0;
  var angle = 0.52;
  var freq = 0.48;
  var amp = 0.092;
  var spd = 1.12;
  for (var i = 0; i < 6; i = i + 1) {
    let dir = vec2<f32>(sin(angle), cos(angle));
    let lod = smoothstep(0.60, 0.13, pxFoot * freq * 0.31830988);
    let ph = dot(dir, xz) * freq - aura.u_waterTime * spd;
    let w = exp(sin(ph) - 1.0);
    let kAmp = freq * amp;
    slope = slope + dir * (w * cos(ph) * kAmp * lod);
    filteredVar = filteredVar + (1.0 - lod) * kAmp * kAmp;
    angle = angle + 1.11;
    freq = freq * 1.54;
    amp = amp * 0.62;
    spd = spd * 1.15;
  }
  let N = normalize(vec3<f32>(-slope.x, 1.0, -slope.y));
  let V = normalize(aura.u_cameraPosition - vWorld);
  let L = normalize(mix(vec3<f32>(-0.5, 0.8, 0.3), aura.u_waterKey, vec3<f32>(aura.u_waterSky)));

  let ndv = max(dot(N, V), 0.001);
  let F = 0.02 + 0.98 * a3dPow(1.0 - ndv, 5.0);

  let shoalNoise = fbm(vWorld.xz * 0.032 + vec2<f32>(4.1, -2.7));
  let depth = mix(0.55 + shoalNoise * 2.45, 2.35 + shoalNoise * 2.25, aura.u_waterLake * 0.65);

  let SIGMA = vec3<f32>(0.298, 0.058, 0.044);
  let cosView = max(V.y, 0.08);
  let sinT2 = (1.0 - cosView * cosView) / 1.776889;
  let cosT = sqrt(max(1.0 - sinT2, 0.08));
  let pathUp = depth / cosT;
  let pathDown = depth / max(L.y, 0.18);
  let T_twoWay = exp(-SIGMA * (pathDown + pathUp));
  let T_view = exp(-SIGMA * pathUp);

  let bedXZ = vWorld.xz + L.xz * (depth / max(L.y, 0.22)) + N.xz * (depth * 0.30);
  let cobble = fbm(bedXZ * 0.28) * 0.65 + vnoise(bedXZ * 1.4) * 0.35;
  let riverBed = mix(vec3<f32>(0.06, 0.10, 0.09), vec3<f32>(0.22, 0.24, 0.18), vec3<f32>(cobble));
  let causticLod = smoothstep(0.65, 0.12, pxFoot * 0.44);
  let causticMask = smoothstep(0.08, 0.45, depth) * exp(-depth * 0.48) * causticLod;
  let caustic = nrJacobianCaustic(bedXZ * 0.46, aura.u_waterTime * 1.05) * causticMask;
  let keyTone = mix(vec3<f32>(0.95, 0.96, 1.0), mix(vec3<f32>(0.75, 0.85, 1.0), aura.u_waterHorizon * 1.25, vec3<f32>(0.65)), vec3<f32>(aura.u_waterSky));
  let bedLit = riverBed * (vec3<f32>(0.14, 0.20, 0.22) + keyTone * (0.48 * max(L.y, 0.12) + caustic * 0.92));

  let deepScatter = mix(vec3<f32>(0.018, 0.095, 0.085), vec3<f32>(0.015, 0.082, 0.105), vec3<f32>(aura.u_waterLake));
  let transmitted = bedLit * T_twoWay + deepScatter * (vec3<f32>(1.0) - T_view);

  let R = reflect(-V, N);
  let ry = max(R.y, 0.01);
  let origSky = mix(vec3<f32>(0.12, 0.26, 0.30), vec3<f32>(0.05, 0.14, 0.18), vec3<f32>(smoothstep(0.02, 0.55, ry)));
  let duskSky = mix(aura.u_waterHorizon * mix(0.72, 0.42, aura.u_waterLake), aura.u_waterZenith * 0.42, vec3<f32>(smoothstep(0.02, 0.55, ry)));
  let skyRef = mix(origSky, duskSky, vec3<f32>(aura.u_waterSky));

  let H = normalize(L + V);
  let ndh = max(dot(N, H), 0.0);
  let rough = clamp(0.036 + sqrt(filteredVar) * 0.15, 0.036, 0.38);
  let a2 = rough * rough;
  let denom = ndh * ndh * (a2 - 1.0) + 1.0;
  let ggxD = a2 / max(3.14159265 * denom * denom, 1e-4);
  let specCol = mix(vec3<f32>(0.95, 0.98, 1.0), mix(aura.u_waterHorizon * 1.15, vec3<f32>(0.92, 0.96, 1.0), vec3<f32>(0.35)), vec3<f32>(aura.u_waterSky));
  var glint = specCol * min(ggxD * F * 0.22, 2.8) * smoothstep(0.0, 0.12, L.y);
  let shimmer = a3dPow(max(dot(R, L), 0.0), 28.0) * (0.14 + 0.24 * length(slope));
  glint = glint + specCol * shimmer * 0.45;

  let reflMix = clamp(F * mix(0.88, 0.62, aura.u_waterLake), 0.0, 0.92);
  var col = mix(transmitted, skyRef, vec3<f32>(reflMix)) + glint;

  let foamLod = smoothstep(0.70, 0.14, pxFoot * 0.85);
  let vor = nrVoronoiEdge(vec2<f32>(vWorld.x * 0.82 - aura.u_waterTime * 0.35, vWorld.z * 0.65 + aura.u_waterTime * 0.62), aura.u_waterTime * 0.78);
  let bubbleWeb = 1.0 - smoothstep(0.03, 0.22, vor);
  let shoalMask = (1.0 - smoothstep(0.55, 1.15, depth)) * (1.0 - aura.u_waterLake * 0.55);
  let crestFoam = smoothstep(0.27, 0.52, length(slope)) * 0.42;
  let foam = clamp((shoalMask * 0.68 + crestFoam) * bubbleWeb * foamLod, 0.0, 0.78);
  let foamLit = vec3<f32>(0.86, 0.93, 0.94) * mix(vec3<f32>(0.32), aura.u_waterHorizon * 0.55 + vec3<f32>(0.18), vec3<f32>(aura.u_waterSky));
  col = mix(col, foamLit, vec3<f32>(foam * 0.72));

  return vec4<f32>(col, 0.95);
}`);

export const FALLS_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
struct FallsVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> FallsVarying {
  var out: FallsVarying;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const FALLS_FRAGMENT_WGSL = stage([POW, NOISE], /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let q = vec2<f32>(vUv.x * 96.0, vUv.y * 3.2 + aura.u_fallsTime * 3.4);
  let n0 = (vnoise(q) + vnoise(q * vec2<f32>(2.3, 1.6)) * 0.5 + vnoise(q * vec2<f32>(5.2, 2.9)) * 0.25) / 1.75;
  let strand = smoothstep(0.32, 0.78, n0);
  let veins = a3dPow(vnoise(vec2<f32>(vUv.x * 240.0, vUv.y * 1.4 + aura.u_fallsTime * 4.6)), 3.0);
  let foam = smoothstep(0.62, 0.92, vnoise(vec2<f32>(vUv.x * 34.0, vUv.y * 14.0 + aura.u_fallsTime * 7.0)));
  let n = clamp(strand * 0.85 + foam * 0.35, 0.0, 1.0);
  let rag = (vnoise(vec2<f32>(vUv.y * 9.0 + aura.u_fallsTime * 1.2, 3.0)) - 0.5) * 0.08 * aura.u_fallsSoft;
  let ew = mix(0.04, 0.16, aura.u_fallsSoft);
  let edge = smoothstep(0.0, ew, vUv.x + rag) * smoothstep(0.0, ew, 1.0 - vUv.x + rag);
  let foot = mix(1.0, smoothstep(0.0, 0.22, vUv.y), aura.u_fallsSoft);
  let lip = aura.u_fallsSoft * smoothstep(0.93, 0.99, vUv.y);
  var c = mix(vec3<f32>(0.12, 0.32, 0.36), vec3<f32>(0.92, 0.97, 0.98), clamp(n * 0.8 + veins * 0.5, 0.0, 1.0));
  c = mix(c, vec3<f32>(0.96, 0.98, 0.97), lip * 0.7 + aura.u_fallsSoft * (1.0 - foot) * 0.5);
  let top = mix(1.0, 1.0 - smoothstep(0.985, 1.0, vUv.y) * 0.6, aura.u_fallsSoft);
  return vec4<f32>(c, edge * top * mix(1.0, 0.35 + 0.65 * foot, aura.u_fallsSoft) * (0.42 + 0.5 * n + 0.15 * veins));
}`);

/** BALL_VERTEX (shared by the Spiralorb ball and the form aura). */
export const BALL_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
struct BallVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vP: vec3<f32>,
  @location(1) vN: vec3<f32>,
  @location(2) vV: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>) -> BallVarying {
  var out: BallVarying;
  out.vP = a_position;
  out.vN = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  let mv = aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.vV = normalize(-mv.xyz);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * mv);
  return out;
}`);

export const BALL_FRAGMENT_WGSL = stage([POW], /* wgsl */ `
@fragment fn fs_main(@location(0) vP: vec3<f32>, @location(1) vN: vec3<f32>, @location(2) vV: vec3<f32>) -> @location(0) vec4<f32> {
  let bands = sin(atan2(vP.z, vP.x) * 7.0 + vP.y * 37.0 - aura.u_ballTime * 24.0);
  let swirl = a3dPow(0.5 + 0.5 * bands, 5.0);
  let rim = a3dPow(1.0 - abs(dot(normalize(vN), vV)), 2.0);
  let col = mix(vec3<f32>(0.015, 0.23, 1.0), vec3<f32>(0.65, 1.0, 1.0), swirl * 0.85 + rim * 0.4);
  return vec4<f32>(col * (1.2 + swirl), (0.48 + swirl * 0.4 + rim * 0.12) * aura.u_ballOpacity);
}`);

export const AURA_FRAGMENT_WGSL = stage([POW], /* wgsl */ `
@fragment fn fs_main(@location(0) vP: vec3<f32>, @location(1) vN: vec3<f32>, @location(2) vV: vec3<f32>) -> @location(0) vec4<f32> {
  let rim = a3dPow(1.0 - abs(dot(normalize(vN), vV)), 2.4);
  let flame = 0.5 + 0.5 * sin(vP.y * 9.0 - aura.u_auraTime * 7.0 + sin(atan2(vP.z, vP.x) * 5.0 + aura.u_auraTime * 2.0) * 1.7);
  let k = (0.25 + 0.75 * rim) * (0.55 + 0.45 * flame) * aura.u_auraStrength;
  return vec4<f32>(aura.u_auraColor * (0.7 + 0.6 * flame), clamp(k * rim * 1.5 + k * 0.08, 0.0, 1.0));
}`);

/** SPARKS_VERTEX (one-pixel points on WebGPU, see the header). */
export const SPARKS_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
// @aura3d-point-list: one-pixel WebGPU points (no gl_PointSize)
struct SparkVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vAlpha: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(3) seed: vec3<f32>) -> SparkVarying {
  var out: SparkVarying;
  let a = seed.x * 6.283 + aura.u_sparkTime * 9.0;
  let r = 0.1 + seed.y * 0.24;
  let p = vec3<f32>(cos(a) * r, (seed.z - 0.5) * 0.35, sin(a) * r) + a_position;
  out.vAlpha = (1.0 - seed.y) * aura.u_sparkStrength;
  let mv = aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(p, 1.0);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * mv);
  return out;
}`);

export const SPARKS_FRAGMENT_WGSL = stage([], /* wgsl */ `
@fragment fn fs_main(@location(0) vAlpha: f32) -> @location(0) vec4<f32> {
  // sprite centre: d = 0
  return vec4<f32>(0.3, 0.8, 1.0, vAlpha);
}`);

/** FLAME_VERTEX (one-pixel points on WebGPU). */
export const FLAME_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
// @aura3d-point-list: one-pixel WebGPU points (no gl_PointSize)
struct FlameVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vFade: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(3) aAlive: f32, @location(5) aDistance: f32) -> FlameVarying {
  var out: FlameVarying;
  let d = aDistance - aura.u_runnerS;
  out.vFade = aAlive * smoothstep(-3.0, 0.0, d) * (1.0 - smoothstep(90.0, 120.0, d));
  var p = a_position;
  p.y = p.y + sin(aura.u_flameTime * 3.0 + aDistance) * 0.12;
  let mv = aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(p, 1.0);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * mv);
  return out;
}`);

export const FLAME_FRAGMENT_WGSL = stage([], /* wgsl */ `
@fragment fn fs_main(@location(0) vFade: f32) -> @location(0) vec4<f32> {
  // sprite centre: gl_PointCoord = (0.5, 0.5)
  let tex = textureSampleLevel(u_flameMapTexture, u_flameMapSampler, vec2<f32>(0.5, 0.5), 0.0);
  let a = tex.a * vFade;
  if (a < 0.02) { discard; }
  return vec4<f32>(tex.rgb, a);
}`);

/** PARTICLE_VERTEX (one-pixel points on WebGPU). */
export const PARTICLE_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
// @aura3d-point-list: one-pixel WebGPU points (no gl_PointSize)
struct ParticleVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vColor: vec3<f32>,
  @location(1) vAlpha: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(3) aAlpha: f32, @location(5) aSize: f32, @location(6) tone: vec3<f32>) -> ParticleVarying {
  var out: ParticleVarying;
  out.vColor = tone;
  out.vAlpha = aAlpha;
  let mv = aura.u_viewMatrix * aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * mv);
  return out;
}`);

export const PARTICLE_FRAGMENT_WGSL = stage([], /* wgsl */ `
@fragment fn fs_main(@location(0) vColor: vec3<f32>, @location(1) vAlpha: f32) -> @location(0) vec4<f32> {
  // sprite centre: d = 0
  let a = vAlpha;
  if (a < 0.005) { discard; }
  return vec4<f32>(vColor, a);
}`);

export const SLASH_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
struct SlashVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> SlashVarying {
  var out: SlashVarying;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const SLASH_FRAGMENT_WGSL = stage([NOISE], /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let head = clamp(aura.u_slashProgress * 1.35, 0.0, 1.25);
  let sweep = smoothstep(head - 0.78, head - 0.06, vUv.x) * (1.0 - smoothstep(head - 0.04, head + 0.06, vUv.x));
  let streak = 0.65 + 0.35 * vnoise(vec2<f32>(vUv.x * 16.0 - aura.u_slashTime * 18.0, vUv.y * 5.0));
  let blade = smoothstep(0.22, 0.90, vUv.y) * (1.0 - smoothstep(0.93, 1.0, vUv.y));
  let glint = smoothstep(0.70, 0.94, vUv.y);
  let sparkNoise = vnoise(vec2<f32>(vUv.x * 42.0 - aura.u_slashTime * 28.0, vUv.y * 18.0));
  let sparks = smoothstep(0.78, 0.96, sparkNoise) * smoothstep(0.55, 0.95, vUv.y);
  var col = mix(aura.u_slashInk * 0.85, aura.u_slashEdge * 1.95, glint * 0.88 + 0.12 * streak);
  col = col + vec3<f32>(1.0, 0.86, 0.52) * sparks * 2.4;
  let alpha = clamp(sweep * blade * streak * (1.2 - aura.u_slashProgress * 0.55) + sparks * sweep * 0.6, 0.0, 1.0);
  if (alpha < 0.01) { discard; }
  return vec4<f32>(col, alpha);
}`);

/** PUDDLE WGSL twin. */
export const PUDDLE_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
struct PuddleVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vDepth: f32,
  @location(2) vSide: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> PuddleVarying {
  var out: PuddleVarying;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vDepth = a_uv.x;
  out.vSide = a_uv.y;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(out.vWorld, 1.0));
  return out;
}`);

export const PUDDLE_FRAGMENT_WGSL = stage([POW, NOISE], /* wgsl */ `
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vDepth: f32, @location(2) vSide: f32) -> @location(0) vec4<f32> {
  let p = vWorld.xz;
  let q = p * 2.3 + vec2<f32>(aura.u_puddleTime * 0.35);
  let h = vnoise(q);
  let slope = vec2<f32>(vnoise(q + vec2<f32>(0.15, 0.0)) - h, vnoise(q + vec2<f32>(0.0, 0.15)) - h);
  let N = normalize(vec3<f32>(-slope.x * 0.14, 1.0, -slope.y * 0.14));
  let V = normalize(aura.u_cameraPosition - vWorld);
  let facing = clamp(dot(N, V), 0.0, 1.0);
  let d = reflect(-V, N);
  let up = clamp(d.y, 0.0, 1.0);
  var sky = mix(aura.u_puddleHorizon, aura.u_puddleZenith, a3dPow(min(up, 0.42), 0.52));
  let k = d.xz / max(0.08, d.y) * 1.2;
  let cl = vnoise(k * 0.6) + vnoise(k * 1.3) * 0.7;
  sky = mix(sky, aura.u_puddleCloud, smoothstep(0.85, 1.2, cl) * 0.35);
  let along = dot(p, aura.u_puddleStreet) * 0.62 + sign(vSide) * 0.31;
  let gable = abs(fract(along) - 0.5) * 2.0;
  let inward = abs(vSide) + slope.x * 0.35 + slope.y * 0.2;
  let houses = smoothstep(-0.03, 0.05, inward - (0.42 + 0.22 * gable));
  sky = mix(sky, vec3<f32>(0.15, 0.1, 0.09), houses * 0.9);
  sky = mix(vec3<f32>(dot(sky, vec3<f32>(0.2126, 0.7152, 0.0722))), sky, 0.75);
  let mirror = a3dPow(1.0 - facing, 2.0);
  var water = vec3<f32>(0.01) + sky * (0.16 + 0.3 * mirror);
  water = water * min(1.0, 0.26 / max(dot(water, vec3<f32>(0.2126, 0.7152, 0.0722)), 1e-4));
  let shore = vDepth + (fbm(p * 1.7) - 0.45) * 0.35 + (vnoise(p * 7.0) - 0.5) * 0.12;
  let soft = clamp(fwidth(shore), 0.02, 0.2);
  let edge = smoothstep(0.38 - soft, 0.38 + soft, shore);
  let wet = smoothstep(0.12, 0.36, shore) * 0.4;
  let alpha = mix(wet, mix(0.54, 0.85, mirror), edge);
  if (alpha < 0.01) { discard; }
  return vec4<f32>(mix(vec3<f32>(0.03, 0.024, 0.022), water, edge), alpha);
}`);

export const THREAT_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
struct ThreatVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(2) a_uv: vec2<f32>) -> ThreatVarying {
  var out: ThreatVarying;
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const THREAT_FRAGMENT_WGSL = stage([], /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let p = (vUv - vec2<f32>(0.5)) * 2.0;
  let r = length(p);
  let ang = atan2(p.y, p.x);
  let brush = 0.78 + 0.22 * sin(ang * 4.0 + aura.u_ringTime * 3.2) * cos(ang * 3.0 - aura.u_ringTime * 1.8);
  let outer = smoothstep(0.68, 0.78, r) * (1.0 - smoothstep(0.88, 0.97, r));
  let inner = smoothstep(0.36, 0.42, r) * (1.0 - smoothstep(0.46, 0.52, r));
  let ticks = step(0.65, cos(ang * 4.0 - aura.u_ringTime * 2.2)) * smoothstep(0.52, 0.58, r) * (1.0 - smoothstep(0.68, 0.74, r));
  let mask = clamp(outer * brush + inner * 0.65 + ticks * 0.75, 0.0, 1.0);
  if (mask < 0.04) { discard; }
  let col = mix(aura.u_inkColor, aura.u_ringColor * (1.05 + 0.55 * aura.u_glow), clamp(outer + ticks * 0.8, 0.0, 1.0));
  return vec4<f32>(col, clamp(mask * (0.68 + 0.28 * aura.u_glow), 0.0, 1.0));
}`);

/** 6.4.2 SAKURA_PETALS WGSL twin. */
export const SAKURA_PETALS_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
struct SakuraVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vSeed: f32,
  @location(2) vBacklit: f32,
  @location(3) vNear: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> SakuraVarying {
  var out: SakuraVarying;
  let seed = a_normal.z;
  let span = vec3<f32>(34.0, 12.5, 34.0);
  let t = aura.u_sakuraTime * (0.55 + fract(seed * 7.1) * 0.55);
  let drift = vec3<f32>(
    sin(t * 0.85 + seed * 19.3) * 2.8 + t * 1.45,
    -t * (1.15 + fract(seed * 3.7) * 0.65) + sin(t * 2.4 + seed * 11.1) * 0.45,
    cos(t * 0.72 + seed * 29.7) * 2.4 - t * 0.85
  );
  let raw = a_position + drift;
  let shifted = raw - aura.u_sakuraCenter + span * 0.5;
  let wrapped = shifted - span * floor(shifted / span) - span * 0.5;
  let center = aura.u_sakuraCenter + vec3<f32>(wrapped.x, wrapped.y + 3.2, wrapped.z);
  let yaw = aura.u_sakuraTime * (1.8 + seed * 2.4) + seed * 17.0;
  let pitch = sin(aura.u_sakuraTime * (2.6 + seed * 2.1) + seed * 9.3) * 1.15;
  let right = vec3<f32>(cos(yaw), sin(pitch) * 0.65, sin(yaw));
  let up = normalize(cross(right, vec3<f32>(-sin(yaw) * 0.4, cos(pitch), cos(yaw) * 0.4)));
  out.vNear = smoothstep(5.0, 10.0, distance(aura.u_cameraPosition, center));
  let sz = mix(0.085, 0.165, fract(seed * 13.7)) * step(0.001, out.vNear);
  let worldPos = center + right * (a_normal.x * sz * 1.28) + up * (a_normal.y * sz);
  out.vUv = a_uv;
  out.vSeed = seed;
  let pN = normalize(cross(right, up));
  let V = normalize(aura.u_cameraPosition - worldPos);
  out.vBacklit = 0.45 + 0.55 * abs(dot(pN, V));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(worldPos, 1.0));
  return out;
}`);

export const SAKURA_PETALS_FRAGMENT_WGSL = stage([POW], /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>, @location(1) vSeed: f32, @location(2) vBacklit: f32, @location(3) vNear: f32) -> @location(0) vec4<f32> {
  let p = vUv * 2.0 - vec2<f32>(1.0);
  let widthProfile = mix(0.32, 0.92, smoothstep(-1.0, 0.25, p.y)) * (1.0 - smoothstep(0.55, 1.0, p.y) * 0.45);
  let notch = smoothstep(0.42, 0.95, p.y) * exp(-a3dPow(p.x * 4.2, 2.0)) * 0.36;
  let d = length(vec2<f32>(p.x / max(widthProfile, 0.08), p.y + notch));
  if (d > 1.0) { discard; }
  let edge = 1.0 - smoothstep(0.76, 1.0, d);
  let baseBlush = vec3<f32>(1.0, 0.90, 0.94);
  let midSakura = mix(vec3<f32>(1.0, 0.62, 0.78), vec3<f32>(1.0, 0.74, 0.86), fract(vSeed * 5.3));
  let tipRose = vec3<f32>(0.95, 0.38, 0.62);
  var col = mix(baseBlush, midSakura, smoothstep(-0.7, 0.35, p.y));
  col = mix(col, tipRose, smoothstep(0.35, 0.95, p.y) * 0.52);
  col = col * (0.95 + 0.55 * vBacklit);
  return vec4<f32>(col, edge * aura.u_sakuraStrength * 0.92 * vNear);
}`);

/** 6.4.2 SHOJI_WINDOW WGSL twin. */
export const SHOJI_WINDOW_VERTEX_WGSL = stage([CLIP], /* wgsl */ `
struct ShojiVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorld: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> ShojiVarying {
  var out: ShojiVarying;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

export const SHOJI_WINDOW_FRAGMENT_WGSL = stage([POW, NOISE], /* wgsl */ `
@fragment fn fs_main(@location(0) vWorld: vec3<f32>, @location(1) vNormal: vec3<f32>, @location(2) vUv: vec2<f32>) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let T = normalize(cross(vec3<f32>(0.0, 1.0, 0.0), N));
  let B = cross(N, T);
  let vTan = vec3<f32>(dot(V, T), dot(V, B), max(dot(V, N), 0.18));
  let roomDepth = 0.62;
  let parUv = vUv - (vTan.xy / vTan.z) * (roomDepth * 0.35);
  let winSeed = hash21(floor(vWorld.xz * 0.25) + vec2<f32>(floor(vWorld.y * 0.4), 3.7));
  let lanternX = 0.34 + 0.32 * winSeed;
  let lanternY = 0.52 + 0.18 * fract(winSeed * 5.7);
  let dLantern = length((parUv - vec2<f32>(lanternX, lanternY)) * vec2<f32>(1.0, 0.78));
  let lanternCore = exp(-a3dPow(dLantern * 4.4, 2.0));
  let roomGlow = exp(-a3dPow(dLantern * 1.65, 2.0));
  let screenWave = sin(parUv.x * 16.0 + winSeed * 12.0 + sin(parUv.y * 7.0) * 0.6);
  let interiorShadow = smoothstep(0.55, 0.85, screenWave) * (1.0 - smoothstep(0.25, 0.88, parUv.y)) * 0.28;
  let fiber = 0.90 + 0.10 * fbm(vUv * 18.0 + vec2<f32>(winSeed * 9.0, 1.3));
  let breathe = 0.92 + 0.08 * sin(aura.u_shojiTime * (2.2 + winSeed * 2.5) + winSeed * 27.0);
  let grid = abs(fract(vUv * vec2<f32>(3.0, 4.0)) - vec2<f32>(0.5));
  let barX = 1.0 - smoothstep(0.42, 0.47, grid.x);
  let barY = 1.0 - smoothstep(0.43, 0.48, grid.y);
  let frame = smoothstep(0.055, 0.08, vUv.x) * (1.0 - smoothstep(0.92, 0.945, vUv.x))
    * smoothstep(0.06, 0.085, vUv.y) * (1.0 - smoothstep(0.915, 0.94, vUv.y));
  let paneMask = barX * barY * frame;
  let cedarWood = vec3<f32>(0.09, 0.048, 0.028);
  let warmPaper = mix(vec3<f32>(1.0, 0.50, 0.16), vec3<f32>(1.0, 0.86, 0.52), clamp(roomGlow * 0.75 + lanternCore * 0.65, 0.0, 1.0));
  let backlit = warmPaper * (0.48 + 0.95 * roomGlow + 1.35 * lanternCore) * (1.0 - interiorShadow) * fiber * breathe * aura.u_shojiGlow;
  var col = mix(cedarWood, backlit, paneMask);
  let dist = length(aura.u_cameraPosition - vWorld);
  let fogF = clamp((dist - 85.0) / 260.0, 0.0, 0.82);
  col = mix(col, vec3<f32>(0.28, 0.24, 0.30), fogF);
  return vec4<f32>(col, 1.0);
}`);

/** 6.4.2 BLADE_CLASH WGSL twin. */
export const BLADE_CLASH_VERTEX_WGSL = stage([CLIP, POW], /* wgsl */ `
struct ClashVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vSeed: f32,
  @location(2) vFade: f32,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> ClashVarying {
  var out: ClashVarying;
  let seed = a_normal.z;
  let p = clamp(aura.u_clashProgress, 0.0, 1.0);
  let dir = normalize(a_position + vec3<f32>(1e-5));
  let speed = mix(1.4, 3.6, fract(seed * 7.3));
  let travel = (1.0 - a3dPow(1.0 - p, 2.2)) * speed;
  let center = dir * travel;
  let worldCenter = (aura.u_modelMatrix * vec4<f32>(center, 1.0)).xyz;
  let toCam = normalize(aura.u_cameraPosition - worldCenter);
  let axisL = normalize(a3dMat3Mul(aura.u_modelMatrix, dir));
  let axisW = normalize(cross(toCam, axisL) + vec3<f32>(1e-4, 0.0, 0.0));
  let len = mix(0.28, 0.62, fract(seed * 3.7)) * (1.0 - p * 0.65);
  let wid = mix(0.022, 0.048, seed) * (1.0 - p * 0.45);
  let worldPos = worldCenter + axisL * (a_normal.x * len) + axisW * (a_normal.y * wid);
  out.vUv = a_uv;
  out.vSeed = seed;
  out.vFade = (1.0 - smoothstep(0.55, 1.0, p)) * smoothstep(0.0, 0.08, p);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(worldPos, 1.0));
  return out;
}`);

export const BLADE_CLASH_FRAGMENT_WGSL = stage([POW], /* wgsl */ `
@fragment fn fs_main(@location(0) vUv: vec2<f32>, @location(1) vSeed: f32, @location(2) vFade: f32) -> @location(0) vec4<f32> {
  let c = vUv * 2.0 - vec2<f32>(1.0);
  let needle = (1.0 - smoothstep(0.0, 1.0, abs(c.y))) * (1.0 - smoothstep(0.0, 1.0, abs(c.x)));
  let core = a3dPow(max(needle, 0.0), 1.8);
  if (core * vFade < 0.01) { discard; }
  let goldSpark = mix(vec3<f32>(1.0, 0.56, 0.14), vec3<f32>(1.0, 0.96, 0.84), core);
  let col = mix(goldSpark, aura.u_clashColor * 1.45, step(0.66, vSeed));
  return vec4<f32>(col * 2.4 * core * vFade, clamp(core * vFade, 0.0, 1.0));
}`);
