/**
 * Blockfall Reactor 6.4.2 visual reinvention shaders — paired GLSL ES 3.00 + WebGPU WGSL.
 *
 * 1. Heat-tempered industrial metallic sheen for reactor towers (brushed steel + thin-film thermal oxide temper + core heat glow).
 * 2. Warm Nixie-tube filament glow tubes for flanking reactor towers & coil cores (cathode mesh + glowing amber-orange plasma).
 * 3. Fiery burn-dissolve row clears (cellular/value noise threshold burn edge: white-gold plasma -> fiery orange flame -> ember).
 * 4. Crisp cyan/amber plasma discharge shockwave ring (dual-band concentric plasma wave + crackling radial arcs).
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

// ------------------------------------------------------------ 1. Heat-Tempered Industrial Metal --

const TEMPERED_METAL_GLSL_FRAG = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = pow(max(1.0 - ndv, 0.0001), 3.0);

  // Machined horizontal brushing & riveted panel seams
  float brush = 0.5 + 0.5 * sin(vWorld.y * 92.0 + sin(vWorld.x * 22.0) * 1.5);
  float rib = 1.0 - 0.14 * smoothstep(0.88, 0.99, abs(sin(vWorld.y * 6.5)));

  // Thin-film heat-tempering spectrum (straw gold -> copper amber -> temper violet -> steel blue)
  float temperPhase = clamp(0.18 + (1.0 - ndv) * 0.72 + (vWorld.y + 1.5) * 0.12 + uHeat * 0.35, 0.0, 1.0);
  vec3 steelBase = vec3(0.08, 0.10, 0.145);
  vec3 temperBlue = vec3(0.20, 0.34, 0.56);
  vec3 temperAmber = vec3(0.88, 0.44, 0.14);
  vec3 temperGold = vec3(1.15, 0.76, 0.28);
  vec3 oxide = mix(temperBlue, temperAmber, smoothstep(0.22, 0.68, temperPhase));
  oxide = mix(oxide, temperGold, smoothstep(0.62, 0.96, temperPhase));

  vec3 Lkey = normalize(vec3(0.32, 0.62, 0.72));
  vec3 Lwarm = normalize(vec3(-0.65, 0.38, 0.65));
  float dKey = max(dot(N, Lkey), 0.0);
  float dWarm = max(dot(N, Lwarm), 0.0);
  float specKey = pow(max(dot(N, normalize(Lkey + V)), 0.0001), 46.0) * (0.85 + 0.3 * brush);
  float specWarm = pow(max(dot(N, normalize(Lwarm + V)), 0.0001), 28.0);

  vec3 col = mix(steelBase, oxide * 0.52, 0.34 + 0.32 * fresnel) * (0.86 + 0.14 * brush) * rib;
  col += mix(vec3(0.75, 0.92, 1.15), temperGold, 0.42 + uHeat * 0.35) * (dKey * 0.32 + specKey * 0.95);
  col += vec3(1.15, 0.58, 0.18) * (dWarm * 0.22 + specWarm * 0.68) * (0.65 + uHeat * 0.7 + uVentGlow * 0.6);
  col += mix(temperAmber, vec3(0.35, 0.86, 1.2), 0.38 - uHeat * 0.28) * fresnel * (0.58 + uVentGlow * 0.5);
  outColor = vec4(col, 1.0);
}`;

const TEMPERED_METAL_WGSL_FRAG = [
  WGSL_MARKER,
  WGSL_POW,
  /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vLocal: vec3<f32>,
  @location(3) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _l = vLocal;
  let _u = vUv;
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let fresnel = a3dPow(max(1.0 - ndv, 0.0001), 3.0);

  let brush = 0.5 + 0.5 * sin(vWorld.y * 92.0 + sin(vWorld.x * 22.0) * 1.5);
  let rib = 1.0 - 0.14 * smoothstep(0.88, 0.99, abs(sin(vWorld.y * 6.5)));

  let temperPhase = clamp(0.18 + (1.0 - ndv) * 0.72 + (vWorld.y + 1.5) * 0.12 + aura.u_uHeat * 0.35, 0.0, 1.0);
  let steelBase = vec3<f32>(0.08, 0.10, 0.145);
  let temperBlue = vec3<f32>(0.20, 0.34, 0.56);
  let temperAmber = vec3<f32>(0.88, 0.44, 0.14);
  let temperGold = vec3<f32>(1.15, 0.76, 0.28);
  var oxide = mix(temperBlue, temperAmber, smoothstep(0.22, 0.68, temperPhase));
  oxide = mix(oxide, temperGold, smoothstep(0.62, 0.96, temperPhase));

  let Lkey = normalize(vec3<f32>(0.32, 0.62, 0.72));
  let Lwarm = normalize(vec3<f32>(-0.65, 0.38, 0.65));
  let dKey = max(dot(N, Lkey), 0.0);
  let dWarm = max(dot(N, Lwarm), 0.0);
  let specKey = a3dPow(max(dot(N, normalize(Lkey + V)), 0.0001), 46.0) * (0.85 + 0.3 * brush);
  let specWarm = a3dPow(max(dot(N, normalize(Lwarm + V)), 0.0001), 28.0);

  var col = mix(steelBase, oxide * 0.52, 0.34 + 0.32 * fresnel) * (0.86 + 0.14 * brush) * rib;
  col = col + mix(vec3<f32>(0.75, 0.92, 1.15), temperGold, 0.42 + aura.u_uHeat * 0.35) * (dKey * 0.32 + specKey * 0.95);
  col = col + vec3<f32>(1.15, 0.58, 0.18) * (dWarm * 0.22 + specWarm * 0.68) * (0.65 + aura.u_uHeat * 0.7 + aura.u_uVentGlow * 0.6);
  col = col + mix(temperAmber, vec3<f32>(0.35, 0.86, 1.2), 0.38 - aura.u_uHeat * 0.28) * fresnel * (0.58 + aura.u_uVentGlow * 0.5);
  return vec4<f32>(col, 1.0);
}`
].join("\n");

export function temperedMetalSpec(): AuraCustomMaterialSpec {
  return {
    glsl: { vertex: STD_GLSL_VERT, fragment: TEMPERED_METAL_GLSL_FRAG },
    wgsl: { vertex: STD_WGSL_VERT, fragment: TEMPERED_METAL_WGSL_FRAG },
    uniforms: {
      uHeat: { type: "f32", value: 0.2 },
      uVentGlow: { type: "f32", value: 0 }
    }
  };
}

// ------------------------------------------------------------ 2. Warm Nixie-Tube Filament Shader --

const NIXIE_TUBE_GLSL_FRAG = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float rim = pow(max(1.0 - ndv, 0.0001), 2.2);

  // Authentic Nixie cathode mesh & glowing warm-amber plasma filament bands
  float meshH = 0.72 + 0.28 * smoothstep(0.25, 0.85, abs(sin(vUv.y * 62.0)));
  float meshV = 0.84 + 0.16 * smoothstep(0.20, 0.85, abs(sin(vUv.x * 38.0)));
  float pulse = 0.90 + 0.10 * sin(uClock * 6.5 + vWorld.y * 3.8);
  float coreFil = pow(max(ndv, 0.0001), 1.45);

  vec3 nixieAmber = vec3(1.55, 0.56, 0.09);
  vec3 nixieHot   = vec3(2.35, 1.48, 0.56);
  vec3 nixieRed   = vec3(1.85, 0.22, 0.14);
  vec3 glassTint  = vec3(0.45, 0.82, 1.05);

  vec3 baseWarm = mix(nixieAmber, nixieRed, smoothstep(0.65, 1.0, uHeat));
  float boost = 0.85 + uHeat * 0.65 + uVentGlow * 1.15;
  vec3 col = mix(baseWarm, nixieHot, clamp(coreFil * 0.75 + uVentGlow * 0.35, 0.0, 1.0)) * meshH * meshV * pulse * boost;
  // Glass envelope specular edge glint
  col += mix(nixieHot * 0.55, glassTint * 0.45, 0.35) * rim;
  outColor = vec4(col, 0.92);
}`;

const NIXIE_TUBE_WGSL_FRAG = [
  WGSL_MARKER,
  WGSL_POW,
  /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vLocal: vec3<f32>,
  @location(3) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _l = vLocal;
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
  let rim = a3dPow(max(1.0 - ndv, 0.0001), 2.2);

  let meshH = 0.72 + 0.28 * smoothstep(0.25, 0.85, abs(sin(vUv.y * 62.0)));
  let meshV = 0.84 + 0.16 * smoothstep(0.20, 0.85, abs(sin(vUv.x * 38.0)));
  let pulse = 0.90 + 0.10 * sin(aura.u_uClock * 6.5 + vWorld.y * 3.8);
  let coreFil = a3dPow(max(ndv, 0.0001), 1.45);

  let nixieAmber = vec3<f32>(1.55, 0.56, 0.09);
  let nixieHot   = vec3<f32>(2.35, 1.48, 0.56);
  let nixieRed   = vec3<f32>(1.85, 0.22, 0.14);
  let glassTint  = vec3<f32>(0.45, 0.82, 1.05);

  let baseWarm = mix(nixieAmber, nixieRed, smoothstep(0.65, 1.0, aura.u_uHeat));
  let boost = 0.85 + aura.u_uHeat * 0.65 + aura.u_uVentGlow * 1.15;
  var col = mix(baseWarm, nixieHot, clamp(coreFil * 0.75 + aura.u_uVentGlow * 0.35, 0.0, 1.0)) * meshH * meshV * pulse * boost;
  col = col + mix(nixieHot * 0.55, glassTint * 0.45, 0.35) * rim;
  return vec4<f32>(col, 0.92);
}`
].join("\n");

export function nixieTubeSpec(): AuraCustomMaterialSpec {
  return {
    glsl: { vertex: STD_GLSL_VERT, fragment: NIXIE_TUBE_GLSL_FRAG },
    wgsl: { vertex: STD_WGSL_VERT, fragment: NIXIE_TUBE_WGSL_FRAG },
    transparent: true,
    uniforms: {
      uClock: { type: "f32", value: 0 },
      uHeat: { type: "f32", value: 0.2 },
      uVentGlow: { type: "f32", value: 0 }
    }
  };
}

// ------------------------------------------------------------ 3. Fiery Burn-Dissolve Row Clear --

const BURN_DISSOLVE_GLSL_FRAG = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec3 vLocal;
in vec2 vUv;
out vec4 outColor;
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
void main() {
  // Multi-octave cellular flame noise across the cleared row
  vec2 p = vec2(vUv.x * 16.0, vUv.y * 3.5);
  // The noise barely drifts: every point lights once and burns out once, so a clear is one pulse, never a flicker.
  float n = vnoise(p + vec2(uClock * 0.35, 0.0)) * 0.58
          + vnoise(p * 2.4 - vec2(uClock * 0.5, 1.7)) * 0.29
          + vnoise(p * 5.1 + vec2(0.0, uClock * 0.4)) * 0.13;

  // Sweep dissolve outward from center + noisy flame front
  float centerBias = abs(vUv.x - 0.5) * 0.55;
  float field = n * 0.72 + (1.0 - centerBias) * 0.28;
  float thresh = clamp(uProgress * 1.15, 0.0, 1.15);
  float body = smoothstep(thresh - 0.10, thresh + 0.05, field);
  float burnEdge = smoothstep(thresh - 0.20, thresh - 0.02, field) * (1.0 - smoothstep(thresh + 0.01, thresh + 0.16, field));

  // Crisp hot filament core + fiery orange-amber burn rim + cyan/gold quad accent
  // Peaks stay near 1 so bloom does not turn the row into a white sheet over the stack.
  vec3 corePlasma = mix(vec3(0.20, 0.72, 0.92), vec3(0.98, 0.76, 0.30), uQuad);
  vec3 flameHot   = vec3(1.15, 0.46, 0.08);
  vec3 emberDeep  = vec3(0.62, 0.12, 0.02);

  vec3 col = mix(emberDeep, corePlasma, body);
  col += flameHot * burnEdge * 1.75;
  float edgeV = 1.0 - smoothstep(0.32, 0.50, abs(vUv.y - 0.5));
  float alpha = clamp((body * 0.88 + burnEdge * 1.15) * (1.0 - uProgress * 0.65) * edgeV, 0.0, 1.0);
  outColor = vec4(col * alpha, alpha);
}`;

const BURN_DISSOLVE_WGSL_FRAG = [
  WGSL_MARKER,
  /* wgsl */ `
fn hash21(pIn: vec2<f32>) -> f32 {
  var p = fract(pIn * vec2<f32>(123.34, 456.21));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(45.32)));
  return fract(p.x * p.y);
}
fn vnoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (vec2<f32>(3.0) - 2.0 * f);
  let a = hash21(i);
  let b = hash21(i + vec2<f32>(1.0, 0.0));
  let c = hash21(i + vec2<f32>(0.0, 1.0));
  let d = hash21(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vLocal: vec3<f32>,
  @location(3) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let _l = vLocal;
  let p = vec2<f32>(vUv.x * 16.0, vUv.y * 3.5);
  let n = vnoise(p + vec2<f32>(aura.u_uClock * 0.35, 0.0)) * 0.58
        + vnoise(p * 2.4 - vec2<f32>(aura.u_uClock * 0.5, 1.7)) * 0.29
        + vnoise(p * 5.1 + vec2<f32>(0.0, aura.u_uClock * 0.4)) * 0.13;

  let centerBias = abs(vUv.x - 0.5) * 0.55;
  let field = n * 0.72 + (1.0 - centerBias) * 0.28;
  let thresh = clamp(aura.u_uProgress * 1.15, 0.0, 1.15);
  let body = smoothstep(thresh - 0.10, thresh + 0.05, field);
  let burnEdge = smoothstep(thresh - 0.20, thresh - 0.02, field) * (1.0 - smoothstep(thresh + 0.01, thresh + 0.16, field));

  let corePlasma = mix(vec3<f32>(0.20, 0.72, 0.92), vec3<f32>(0.98, 0.76, 0.30), aura.u_uQuad);
  let flameHot   = vec3<f32>(1.15, 0.46, 0.08);
  let emberDeep  = vec3<f32>(0.62, 0.12, 0.02);

  var col = mix(emberDeep, corePlasma, body);
  col = col + flameHot * burnEdge * 1.75;
  let edgeV = 1.0 - smoothstep(0.32, 0.50, abs(vUv.y - 0.5));
  let alpha = clamp((body * 0.88 + burnEdge * 1.15) * (1.0 - aura.u_uProgress * 0.65) * edgeV, 0.0, 1.0);
  return vec4<f32>(col * alpha, alpha);
}`
].join("\n");

export function burnDissolveSpec(): AuraCustomMaterialSpec {
  return {
    glsl: { vertex: STD_GLSL_VERT, fragment: BURN_DISSOLVE_GLSL_FRAG },
    wgsl: { vertex: STD_WGSL_VERT, fragment: BURN_DISSOLVE_WGSL_FRAG },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double",
    uniforms: {
      uClock: { type: "f32", value: 0 },
      uProgress: { type: "f32", value: 0 },
      uQuad: { type: "f32", value: 0 }
    }
  };
}

// ------------------------------------------------------------ 4. Cyan/Amber Plasma Shockwave --

const PLASMA_SHOCK_GLSL_FRAG = /* glsl */ `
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
  float fade = pow(max(1.0 - t, 0.0001), 1.35);

  // Dual-band cyan leading plasma front + warm amber trailing discharge wave
  float leadR = 0.22 + t * 0.72;
  float trailR = max(0.08, leadR - 0.075);
  // The lobes ride outward with the ring. Spinning them swept bright beads across the same pixels several times a second.
  float arcRipple = 0.018 * sin(a * 14.0 + uClock * 1.2) + 0.010 * cos(a * 23.0 - uClock * 1.6);

  float cyanWave  = exp(-pow((r - (leadR + arcRipple)) * 22.0, 2.0));
  float amberWave = exp(-pow((r - (trailR - arcRipple * 0.8)) * 16.0, 2.0));
  float filaments = pow(max(abs(sin(a * 9.0 - uClock * 0.9)), 0.0001), 10.0)
                  * smoothstep(trailR - 0.05, leadR, r) * (1.0 - smoothstep(leadR, leadR + 0.08, r));

  vec3 cyanCol  = vec3(0.17, 0.78, 1.02);
  vec3 amberCol = mix(vec3(1.05, 0.50, 0.09), vec3(1.10, 0.80, 0.18), uQuad);
  vec3 col = cyanCol * cyanWave * 1.35 + amberCol * (amberWave * 1.25 + filaments * 1.45);
  float mask = 1.0 - smoothstep(0.88, 1.0, r);
  float alpha = clamp((cyanWave + amberWave * 0.9 + filaments) * fade * mask, 0.0, 1.0);
  outColor = vec4(col * alpha, alpha);
}`;

const PLASMA_SHOCK_WGSL_FRAG = [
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
  let fade = a3dPow(max(1.0 - t, 0.0001), 1.35);

  let leadR = 0.22 + t * 0.72;
  let trailR = max(0.08, leadR - 0.075);
  let arcRipple = 0.018 * sin(a * 14.0 + aura.u_uClock * 1.2) + 0.010 * cos(a * 23.0 - aura.u_uClock * 1.6);

  let cyanWave  = exp(-a3dPow((r - (leadR + arcRipple)) * 22.0, 2.0));
  let amberWave = exp(-a3dPow((r - (trailR - arcRipple * 0.8)) * 16.0, 2.0));
  let filaments = a3dPow(max(abs(sin(a * 9.0 - aura.u_uClock * 0.9)), 0.0001), 10.0)
                * smoothstep(trailR - 0.05, leadR, r) * (1.0 - smoothstep(leadR, leadR + 0.08, r));

  let cyanCol  = vec3<f32>(0.17, 0.78, 1.02);
  let amberCol = mix(vec3<f32>(1.05, 0.50, 0.09), vec3<f32>(1.10, 0.80, 0.18), aura.u_uQuad);
  let col = cyanCol * cyanWave * 1.35 + amberCol * (amberWave * 1.25 + filaments * 1.45);
  let mask = 1.0 - smoothstep(0.88, 1.0, r);
  let alpha = clamp((cyanWave + amberWave * 0.9 + filaments) * fade * mask, 0.0, 1.0);
  return vec4<f32>(col * alpha, alpha);
}`
].join("\n");

export function plasmaShockwaveSpec(): AuraCustomMaterialSpec {
  return {
    glsl: { vertex: STD_GLSL_VERT, fragment: PLASMA_SHOCK_GLSL_FRAG },
    wgsl: { vertex: STD_WGSL_VERT, fragment: PLASMA_SHOCK_WGSL_FRAG },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double",
    uniforms: {
      uClock: { type: "f32", value: 0 },
      uProgress: { type: "f32", value: 1 },
      uQuad: { type: "f32", value: 0 }
    }
  };
}

/** Exported for automated GLSL + WGSL twin verification across all Blockfall Reactor custom programs. */
export function allReactorShaderSpecs(): readonly { readonly name: string; readonly spec: AuraCustomMaterialSpec }[] {
  return [
    { name: "reactor-tempered-metal", spec: temperedMetalSpec() },
    { name: "reactor-nixie-tube", spec: nixieTubeSpec() },
    { name: "reactor-burn-dissolve", spec: burnDissolveSpec() },
    { name: "reactor-plasma-shockwave", spec: plasmaShockwaveSpec() }
  ];
}
