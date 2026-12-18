/**
 * Vault Breakers 6.4.2 visual reinvention shaders — paired GLSL ES 3.00 + WebGPU WGSL.
 *
 * 1. Warm brushed Art Deco brass sconce specular sheen (anisotropic gold + warm lamp reflection).
 * 2. Multi-bounce dispersive crystal ruby/emerald bumper jewels (chromatic Fresnel dispersion + internal caustics + hit flash).
 * 3. Subtle volumetric golden spotlight beams across the vault deck (soft axial/Fresnel falloff + gilded dust shimmer).
 * 4. Vivid molten-gold impact shockwave & radial spark-flare burst on bumper hits.
 */
import type { AuraCustomMaterialSpec } from "@aura3d/engine";

const WGSL_MARKER = "/* @aura3d-bindings */";

const WGSL_CLIP = /* wgsl */ `
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
fn a3dMat3Mul(m: mat4x4<f32>, v: vec3<f32>) -> vec3<f32> {
  return (m * vec4<f32>(v, 0.0)).xyz;
}
`;

const WGSL_POW = /* wgsl */ `
fn a3dPow(x: f32, y: f32) -> f32 { return pow(max(abs(x), 1e-6), y); }
`;

const STD_GLSL_VERT = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec3 vLocal;
out vec2 vUv;
void main() {
  vLocal = position;
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const STD_WGSL_VERT = [
  WGSL_MARKER,
  WGSL_CLIP,
  /* wgsl */ `
struct StdVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vLocal: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> StdVarying {
  var out: StdVarying;
  out.vLocal = a_position;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`
].join("\n");

// ------------------------------------------------------------ 1. Warm Brass Sconce Specular Sheen --

const BRASS_SCONCE_GLSL_FRAG = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(max(1.0 - ndv, 0.0001), 3.2);

  // Fine lathe-turned anisotropic grain along Art Deco flutes
  float grain = 0.5 + 0.5 * sin(vLocal.y * 85.0 + vWorld.z * 14.0 + sin(vUv.x * 31.4159) * 1.4);
  float micro = 0.92 + 0.08 * grain;

  // Dual key + warm sconce fill lighting
  vec3 L1 = normalize(vec3(-0.35, 0.84, 0.42));
  vec3 L2 = normalize(vec3(0.55, 0.58, -0.60));
  vec3 H1 = normalize(L1 + V);
  vec3 H2 = normalize(L2 + V);

  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0);

  // Elongated anisotropic brass highlight + tight mirror clearcoat glint
  float specBroad = pow(max(dot(N, H1), 0.0001), 22.0) * (0.85 + 0.35 * grain);
  float specSharp = pow(max(dot(N, H1), 0.0001), 110.0) * 1.35;
  float specCool = pow(max(dot(N, H2), 0.0001), 44.0) * 0.48;

  vec3 brassDeep = vec3(0.36, 0.21, 0.045);
  vec3 brassRich = vec3(0.88, 0.62, 0.19);
  vec3 brassHot  = vec3(1.38, 1.12, 0.58);
  vec3 coolRim   = vec3(0.45, 0.85, 1.0);

  float shimmer = 0.92 + 0.08 * sin(uClock * 2.1 + vWorld.z * 1.2);
  vec3 col = mix(brassDeep, brassRich, clamp(0.28 + diff1 * 0.62 + diff2 * 0.24, 0.0, 1.0)) * micro;
  col += brassHot * (specBroad * 0.72 + specSharp * 0.95) * shimmer;
  col += mix(brassHot, coolRim, 0.35) * specCool;
  col += mix(brassRich * 0.65, brassHot * 1.15, uWarmGlow) * fresnel * (0.72 + 0.35 * uWarmGlow);
  // Subtle warm sconce lamp bounce near lower sconce flange
  col += vec3(1.15, 0.72, 0.22) * uWarmGlow * (0.18 + 0.22 * (1.0 - smoothstep(0.0, 0.65, abs(vLocal.y))));
  outColor = vec4(col, 1.0);
}`;

const BRASS_SCONCE_WGSL_FRAG = [
  WGSL_MARKER,
  WGSL_POW,
  /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vLocal: vec3<f32>,
  @location(3) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let fresnel = a3dPow(max(1.0 - ndv, 0.0001), 3.2);

  let grain = 0.5 + 0.5 * sin(vLocal.y * 85.0 + vWorld.z * 14.0 + sin(vUv.x * 31.4159) * 1.4);
  let micro = 0.92 + 0.08 * grain;

  let L1 = normalize(vec3<f32>(-0.35, 0.84, 0.42));
  let L2 = normalize(vec3<f32>(0.55, 0.58, -0.60));
  let H1 = normalize(L1 + V);
  let H2 = normalize(L2 + V);

  let diff1 = max(dot(N, L1), 0.0);
  let diff2 = max(dot(N, L2), 0.0);

  let specBroad = a3dPow(max(dot(N, H1), 0.0001), 22.0) * (0.85 + 0.35 * grain);
  let specSharp = a3dPow(max(dot(N, H1), 0.0001), 110.0) * 1.35;
  let specCool = a3dPow(max(dot(N, H2), 0.0001), 44.0) * 0.48;

  let brassDeep = vec3<f32>(0.36, 0.21, 0.045);
  let brassRich = vec3<f32>(0.88, 0.62, 0.19);
  let brassHot  = vec3<f32>(1.38, 1.12, 0.58);
  let coolRim   = vec3<f32>(0.45, 0.85, 1.0);

  let shimmer = 0.92 + 0.08 * sin(aura.u_uClock * 2.1 + vWorld.z * 1.2);
  var col = mix(brassDeep, brassRich, clamp(0.28 + diff1 * 0.62 + diff2 * 0.24, 0.0, 1.0)) * micro;
  col = col + brassHot * (specBroad * 0.72 + specSharp * 0.95) * shimmer;
  col = col + mix(brassHot, coolRim, 0.35) * specCool;
  col = col + mix(brassRich * 0.65, brassHot * 1.15, aura.u_uWarmGlow) * fresnel * (0.72 + 0.35 * aura.u_uWarmGlow);
  col = col + vec3<f32>(1.15, 0.72, 0.22) * aura.u_uWarmGlow * (0.18 + 0.22 * (1.0 - smoothstep(0.0, 0.65, abs(vLocal.y))));
  return vec4<f32>(col, 1.0);
}`
].join("\n");

export function brassSconceSpec(warmGlow = 0.55): AuraCustomMaterialSpec {
  return {
    glsl: { vertex: STD_GLSL_VERT, fragment: BRASS_SCONCE_GLSL_FRAG },
    wgsl: { vertex: STD_WGSL_VERT, fragment: BRASS_SCONCE_WGSL_FRAG },
    uniforms: {
      uClock: { type: "f32", value: 0 },
      uWarmGlow: { type: "f32", value: warmGlow }
    }
  };
}

// ------------------------------------------------------------ 2. Dispersive Crystal Bumper Jewels --

const BUMPER_JEWEL_GLSL_FRAG = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = clamp(dot(N, V), 0.0, 1.0);

  // Faceted gemstone crown normal perturbation (12-fold Art Deco brilliant cut)
  float ang = atan(vLocal.z, vLocal.x);
  float rad = length(vLocal.xz);
  float facetSector = floor((ang + 3.14159265) / 0.5235988) * 0.5235988 - 3.14159265 + 0.2617994;
  vec3 facetN = normalize(N + vec3(cos(facetSector), 0.35, sin(facetSector)) * (0.28 * smoothstep(0.08, 0.42, rad)));

  // Multi-bounce chromatic RGB refraction rays inside crystal dome
  vec3 Rr = refract(-V, facetN, 0.60);
  vec3 Rg = refract(-V, facetN, 0.63);
  vec3 Rb = refract(-V, facetN, 0.66);

  // Internal caustic diamond-fire patterns across 3 wavelengths
  float spin = uClock * 0.65;
  float fireR = pow(max(0.5 + 0.5 * sin(Rr.x * 16.0 + Rr.z * 14.0 + spin), 0.0001), 5.0);
  float fireG = pow(max(0.5 + 0.5 * sin(Rg.x * 18.0 - Rg.z * 15.0 + spin * 1.1), 0.0001), 5.0);
  float fireB = pow(max(0.5 + 0.5 * sin(Rb.x * 20.0 + Rb.z * 17.0 - spin * 0.9), 0.0001), 5.0);
  vec3 dispersion = vec3(fireR * 1.25, fireG * 1.05, fireB * 1.35);

  // Deep jewel absorption + luminous internal core bounce
  float coreGlow = 1.0 - smoothstep(0.0, 0.55, rad);
  float fresnel = pow(max(1.0 - clamp(dot(facetN, V), 0.0, 1.0), 0.0001), 2.8);

  vec3 L1 = normalize(vec3(-0.32, 0.88, 0.36));
  vec3 L2 = normalize(vec3(0.45, 0.72, -0.52));
  float spec1 = pow(max(dot(facetN, normalize(L1 + V)), 0.0001), 96.0);
  float spec2 = pow(max(dot(facetN, normalize(L2 + V)), 0.0001), 42.0);
  float starFacet = pow(max(abs(cos(ang * 6.0)), 0.0001), 10.0) * smoothstep(0.10, 0.45, rad);

  vec3 col = uGemDeep * (0.45 + 0.55 * ndv);
  col += uGemCore * (0.55 + 0.95 * coreGlow + 0.48 * starFacet);
  col += dispersion * mix(uGemCore, vec3(1.4, 1.25, 0.95), 0.45) * (0.52 + 0.85 * fresnel);
  col += vec3(1.85, 1.72, 1.48) * (spec1 * 1.35 + spec2 * 0.55);
  col += mix(uGemCore, vec3(1.6, 1.35, 0.75), 0.5) * fresnel * 0.95;

  // Impact flash when ball hits bumper
  float flash = clamp(uHitFlash, 0.0, 1.0);
  col += mix(uGemCore * 1.4, vec3(2.1, 1.75, 0.85), 0.65) * flash * (0.65 + 0.75 * coreGlow);
  outColor = vec4(col, 0.94);
}`;

const BUMPER_JEWEL_WGSL_FRAG = [
  WGSL_MARKER,
  WGSL_POW,
  /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vLocal: vec3<f32>,
  @location(3) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _uv = vUv;
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let ndv = clamp(dot(N, V), 0.0, 1.0);

  let ang = atan2(vLocal.z, vLocal.x);
  let rad = length(vLocal.xz);
  let facetSector = floor((ang + 3.14159265) / 0.5235988) * 0.5235988 - 3.14159265 + 0.2617994;
  let facetN = normalize(N + vec3<f32>(cos(facetSector), 0.35, sin(facetSector)) * (0.28 * smoothstep(0.08, 0.42, rad)));

  let Rr = refract(-V, facetN, 0.60);
  let Rg = refract(-V, facetN, 0.63);
  let Rb = refract(-V, facetN, 0.66);

  let spin = aura.u_uClock * 0.65;
  let fireR = a3dPow(max(0.5 + 0.5 * sin(Rr.x * 16.0 + Rr.z * 14.0 + spin), 0.0001), 5.0);
  let fireG = a3dPow(max(0.5 + 0.5 * sin(Rg.x * 18.0 - Rg.z * 15.0 + spin * 1.1), 0.0001), 5.0);
  let fireB = a3dPow(max(0.5 + 0.5 * sin(Rb.x * 20.0 + Rb.z * 17.0 - spin * 0.9), 0.0001), 5.0);
  let dispersion = vec3<f32>(fireR * 1.25, fireG * 1.05, fireB * 1.35);

  let coreGlow = 1.0 - smoothstep(0.0, 0.55, rad);
  let fresnel = a3dPow(max(1.0 - clamp(dot(facetN, V), 0.0, 1.0), 0.0001), 2.8);

  let L1 = normalize(vec3<f32>(-0.32, 0.88, 0.36));
  let L2 = normalize(vec3<f32>(0.45, 0.72, -0.52));
  let spec1 = a3dPow(max(dot(facetN, normalize(L1 + V)), 0.0001), 96.0);
  let spec2 = a3dPow(max(dot(facetN, normalize(L2 + V)), 0.0001), 42.0);
  let starFacet = a3dPow(max(abs(cos(ang * 6.0)), 0.0001), 10.0) * smoothstep(0.10, 0.45, rad);

  var col = aura.u_uGemDeep * (0.45 + 0.55 * ndv);
  col = col + aura.u_uGemCore * (0.55 + 0.95 * coreGlow + 0.48 * starFacet);
  col = col + dispersion * mix(aura.u_uGemCore, vec3<f32>(1.4, 1.25, 0.95), 0.45) * (0.52 + 0.85 * fresnel);
  col = col + vec3<f32>(1.85, 1.72, 1.48) * (spec1 * 1.35 + spec2 * 0.55);
  col = col + mix(aura.u_uGemCore, vec3<f32>(1.6, 1.35, 0.75), 0.5) * fresnel * 0.95;

  let flash = clamp(aura.u_uHitFlash, 0.0, 1.0);
  col = col + mix(aura.u_uGemCore * 1.4, vec3<f32>(2.1, 1.75, 0.85), 0.65) * flash * (0.65 + 0.75 * coreGlow);
  return vec4<f32>(col, 0.94);
}`
].join("\n");

export function bumperJewelSpec(kind: "ruby" | "emerald" | "imperial"): AuraCustomMaterialSpec {
  const palette =
    kind === "emerald"
      ? { deep: [0.02, 0.24, 0.14], core: [0.16, 1.15, 0.62] }
      : kind === "imperial"
        ? { deep: [0.34, 0.04, 0.10], core: [1.35, 0.34, 0.42] }
        : { deep: [0.32, 0.025, 0.08], core: [1.28, 0.18, 0.38] };
  return {
    glsl: { vertex: STD_GLSL_VERT, fragment: BUMPER_JEWEL_GLSL_FRAG },
    wgsl: { vertex: STD_WGSL_VERT, fragment: BUMPER_JEWEL_WGSL_FRAG },
    transparent: true,
    uniforms: {
      uClock: { type: "f32", value: 0 },
      uHitFlash: { type: "f32", value: 0 },
      uGemDeep: { type: "vec3", value: palette.deep },
      uGemCore: { type: "vec3", value: palette.core }
    }
  };
}

// ------------------------------------------------------------ 3. Volumetric Golden Spotlight Beams --

const GOLDEN_BEAM_GLSL_FRAG = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  // Soft silhouette falloff so cone edges never look hard-edged
  float facing = abs(dot(N, V));
  float edgeFade = pow(max(facing, 0.0001), 1.9);

  // Cylinder local Y runs -0.5 (floor end) .. +0.5 (sconce emitter)
  float axial = clamp(vLocal.y + 0.5, 0.0, 1.0);
  float tipFade = smoothstep(0.0, 0.28, axial) * (1.0 - smoothstep(0.86, 1.0, axial));
  float lengthGlow = pow(max(axial, 0.0001), 1.25);

  // Subtle floating gilded dust shimmer inside the volumetric beam
  float mote1 = 0.5 + 0.5 * sin(vWorld.x * 7.5 + vWorld.z * 5.2 - uClock * 0.9);
  float mote2 = 0.5 + 0.5 * sin(vWorld.z * 11.0 - vWorld.y * 9.0 + uClock * 1.35);
  float dust = 0.82 + 0.26 * mote1 * mote2;

  vec3 goldCore = vec3(1.18, 0.86, 0.34);
  vec3 goldWarm = vec3(0.95, 0.62, 0.16);
  vec3 col = mix(goldWarm, goldCore, axial) * dust;
  float alpha = edgeFade * tipFade * (0.28 + 0.72 * lengthGlow) * uBeamIntensity;
  outColor = vec4(col * alpha, alpha);
}`;

const GOLDEN_BEAM_WGSL_FRAG = [
  WGSL_MARKER,
  WGSL_POW,
  /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vLocal: vec3<f32>,
  @location(3) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _uv = vUv;
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let facing = abs(dot(N, V));
  let edgeFade = a3dPow(max(facing, 0.0001), 1.9);

  let axial = clamp(vLocal.y + 0.5, 0.0, 1.0);
  let tipFade = smoothstep(0.0, 0.28, axial) * (1.0 - smoothstep(0.86, 1.0, axial));
  let lengthGlow = a3dPow(max(axial, 0.0001), 1.25);

  let mote1 = 0.5 + 0.5 * sin(vWorld.x * 7.5 + vWorld.z * 5.2 - aura.u_uClock * 0.9);
  let mote2 = 0.5 + 0.5 * sin(vWorld.z * 11.0 - vWorld.y * 9.0 + aura.u_uClock * 1.35);
  let dust = 0.82 + 0.26 * mote1 * mote2;

  let goldCore = vec3<f32>(1.18, 0.86, 0.34);
  let goldWarm = vec3<f32>(0.95, 0.62, 0.16);
  let col = mix(goldWarm, goldCore, axial) * dust;
  let alpha = edgeFade * tipFade * (0.28 + 0.72 * lengthGlow) * aura.u_uBeamIntensity;
  return vec4<f32>(col * alpha, alpha);
}`
].join("\n");

export function goldenBeamSpec(intensity = 0.14): AuraCustomMaterialSpec {
  return {
    glsl: { vertex: STD_GLSL_VERT, fragment: GOLDEN_BEAM_GLSL_FRAG },
    wgsl: { vertex: STD_WGSL_VERT, fragment: GOLDEN_BEAM_WGSL_FRAG },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double",
    uniforms: {
      uClock: { type: "f32", value: 0 },
      uBeamIntensity: { type: "f32", value: intensity }
    }
  };
}

// ------------------------------------------------------------ 4. Vivid Gold Bumper Spark Burst --

const GOLD_BURST_GLSL_FRAG = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float a = atan(p.y, p.x);
  float t = clamp(uProgress, 0.0, 1.0);
  float life = (1.0 - t) * (1.0 - t);

  // Crisp expanding molten-gold ring wave
  float ringRadius = 0.18 + t * 0.74;
  float ring = exp(-pow((r - ringRadius) * 18.0, 2.0));

  // 14 crisp radiating gold spark needles flying outward from the bumper collar
  float rays = pow(max(abs(cos(a * 7.0 + uSeed * 2.3)), 0.0001), 16.0);
  float sparkHead = exp(-pow((r - (0.14 + t * 0.80)) * 12.0, 2.0));
  float sparkTail = smoothstep(0.08, 0.24, r) * (1.0 - smoothstep(ringRadius + 0.02, ringRadius + 0.18, r));
  float sparks = rays * (sparkHead * 1.65 + sparkTail * 0.55);

  float discMask = 1.0 - smoothstep(0.86, 1.0, r);
  vec3 hotCore = vec3(2.2, 1.88, 0.92);
  vec3 moltenGold = vec3(1.55, 0.96, 0.18);
  vec3 col = mix(moltenGold, hotCore, clamp(ring + sparkHead * 0.8, 0.0, 1.0));
  float alpha = clamp((ring * 0.95 + sparks * 1.25) * life * discMask, 0.0, 1.0);
  outColor = vec4(col * alpha * 1.45, alpha);
}`;

const GOLD_BURST_WGSL_FRAG = [
  WGSL_MARKER,
  WGSL_POW,
  /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vLocal: vec3<f32>,
  @location(3) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let _l = vLocal;
  let p = vUv * 2.0 - vec2<f32>(1.0);
  let r = length(p);
  let a = atan2(p.y, p.x);
  let t = clamp(aura.u_uProgress, 0.0, 1.0);
  let life = (1.0 - t) * (1.0 - t);

  let ringRadius = 0.18 + t * 0.74;
  let ring = exp(-a3dPow((r - ringRadius) * 18.0, 2.0));

  let rays = a3dPow(max(abs(cos(a * 7.0 + aura.u_uSeed * 2.3)), 0.0001), 16.0);
  let sparkHead = exp(-a3dPow((r - (0.14 + t * 0.80)) * 12.0, 2.0));
  let sparkTail = smoothstep(0.08, 0.24, r) * (1.0 - smoothstep(ringRadius + 0.02, ringRadius + 0.18, r));
  let sparks = rays * (sparkHead * 1.65 + sparkTail * 0.55);

  let discMask = 1.0 - smoothstep(0.86, 1.0, r);
  let hotCore = vec3<f32>(2.2, 1.88, 0.92);
  let moltenGold = vec3<f32>(1.55, 0.96, 0.18);
  let col = mix(moltenGold, hotCore, clamp(ring + sparkHead * 0.8, 0.0, 1.0));
  let alpha = clamp((ring * 0.95 + sparks * 1.25) * life * discMask, 0.0, 1.0);
  return vec4<f32>(col * alpha * 1.45, alpha);
}`
].join("\n");

export function goldBurstSpec(seed = 1): AuraCustomMaterialSpec {
  return {
    glsl: { vertex: STD_GLSL_VERT, fragment: GOLD_BURST_GLSL_FRAG },
    wgsl: { vertex: STD_WGSL_VERT, fragment: GOLD_BURST_WGSL_FRAG },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double",
    uniforms: {
      uProgress: { type: "f32", value: 1 },
      uSeed: { type: "f32", value: seed }
    }
  };
}

/** Exported for automated GLSL + WGSL twin verification across all Vault Breakers custom programs. */
export function allVaultShaderSpecs(): readonly { readonly name: string; readonly spec: AuraCustomMaterialSpec }[] {
  return [
    { name: "vault-brass-sconce", spec: brassSconceSpec() },
    { name: "vault-bumper-jewel-ruby", spec: bumperJewelSpec("ruby") },
    { name: "vault-bumper-jewel-emerald", spec: bumperJewelSpec("emerald") },
    { name: "vault-golden-beam", spec: goldenBeamSpec() },
    { name: "vault-gold-burst", spec: goldBurstSpec() }
  ];
}
