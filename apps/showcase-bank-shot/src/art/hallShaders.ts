/**
 * Paired GLSL 300 es + WGSL custom materials for Bank Shot (`apps/showcase-bank-shot/`, WebGPU + WebGL2 parity).
 *
 * Rules enforced:
 * - Never redeclare `spec.uniforms` in GLSL (injected by the engine prelude).
 * - WGSL stages start with `/* @aura3d-bindings *\/` via `wgslStage(...)`, read scalar/vector uniforms from
 *   `aura.u_<name>`, wrap clip positions in `a3dRasterPosition(...)`, and use safe `a3dPow` / ascending `smoothstep`.
 */
import type { material } from "@aura3d/engine";
import {
  WGSL_CLIP,
  WGSL_ENVIRONMENT_FOG,
  WGSL_MATH,
  WGSL_NOISE,
  wgslStage
} from "../../../showcase-port-shared/wgsl-twins";

export type CustomMaterialSpec = Parameters<typeof material.custom>[0];

const STANDARD_VERTEX_GLSL = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const STANDARD_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct BankVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> BankVarying {
  var out: BankVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

/**
 * Flash safety on phones (WCAG 2.3.1). A portrait frame shows the wall large, and when the camera swings after a shot its lit
 * strips and dark panels cross the same pixels up to eight times a second. The grade turns lit mahogany into a saturated red,
 * the strictest flash there is. In portrait the wood therefore leans toward walnut brown at the same brightness; from a square
 * frame on this adds nothing to `WALL_WOOD`. `full` and `none` are frame widths over heights.
 */
export const PORTRAIT_WOOD = { brown: [1, 0.62, 0.4], share: 0.8, full: 0.75, none: 1 } as const;
const f = (value: number): string => value.toFixed(4);
const BROWN = PORTRAIT_WOOD.brown.map((v) => f(v / (0.2126 * PORTRAIT_WOOD.brown[0] + 0.7152 * PORTRAIT_WOOD.brown[1] + 0.0722 * PORTRAIT_WOOD.brown[2]))).join(", ");
/**
 * The wall's wood in every frame, linear. The lit strips between the dark panels swept past in widescreen too and flashed in saturated
 * red (0.25 of the window at 640x360, the limit), so the mahogany leans `WALL_BROWN` of the way to walnut brown at the same brightness.
 */
export const WALL_BROWN = 0.4;
const wallWood = (mahogany: readonly [number, number, number]): string => {
  const light = 0.2126 * mahogany[0] + 0.7152 * mahogany[1] + 0.0722 * mahogany[2], brown = BROWN.split(", ").map(Number);
  return mahogany.map((v, i) => f(v * (1 - WALL_BROWN) + brown[i]! * light * WALL_BROWN)).join(", ");
};
export const WALL_WOOD = { dark: wallWood([0.068, 0.024, 0.012]), rich: wallWood([0.185, 0.066, 0.026]), gold: wallWood([0.285, 0.118, 0.046]) } as const;
const portraitWood = (vec3: string, projection: string): string =>
  `mix(wood, ${vec3}(${BROWN}) * dot(wood, ${vec3}(0.2126, 0.7152, 0.0722)), ${f(PORTRAIT_WOOD.share)} * (1.0 - smoothstep(${f(PORTRAIT_WOOD.full)}, ${f(PORTRAIT_WOOD.none)}, ${projection}[1][1] / ${projection}[0][0])))`;

/**
 * Paired GLSL 300 es + WGSL vintage figured mahogany & inlaid brass billiards-hall wainscoting shader.
 * Replaces the upper-left pitch-black void with warm dimly-lit raised-panel mahogany craftsmanship,
 * inlaid brass picture-rail trim, carved bevel highlights, and soft amber sconce bounce.
 */
export function vintageMahoganyWainscotShaderSpec(): CustomMaterialSpec {
  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;

float bsH21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float bsNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(bsH21(i), bsH21(i + vec2(1.0, 0.0)), u.x),
    mix(bsH21(i + vec2(0.0, 1.0)), bsH21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);

  // World-space architectural coordinates along whichever wall plane this sits on
  float along = abs(N.x) > abs(N.z) ? vWorld.z : vWorld.x;
  float hFromFloor = vWorld.y + 0.79;

  // Vintage raised-panel mahogany bays every 0.88 m, with carved bevels & inlaid brass trim strip
  float bayU = fract(along / 0.88);
  float panelX = abs(bayU - 0.5);
  float panelY = abs(hFromFloor - 0.78);
  float inBay = (1.0 - smoothstep(0.32, 0.36, panelX)) * (1.0 - smoothstep(0.46, 0.50, panelY));
  float innerBevel = (1.0 - smoothstep(0.24, 0.29, panelX)) * (1.0 - smoothstep(0.38, 0.43, panelY));
  float bevelLip = clamp(inBay - innerBevel, 0.0, 1.0);

  // Upper vintage brass picture rail & lower mahogany baseboard dado
  float chairRail = 1.0 - smoothstep(0.015, 0.042, abs(hFromFloor - 1.44));
  float brassInlay = 1.0 - smoothstep(0.008, 0.022, abs(hFromFloor - 1.38));
  float upperMould = 1.0 - smoothstep(0.014, 0.036, abs(hFromFloor - 2.38));
  float brassMask = clamp(max(brassInlay, max(chairRail * 0.45, upperMould * 0.75)), 0.0, 1.0);

  // Flowing figured mahogany woodgrain (warm burgundy-brown heartwood to golden-amber figure)
  float warp = bsNoise(vec2(along * 1.8, hFromFloor * 3.2)) * 2.4;
  float rings = 0.5 + 0.5 * sin((along * 11.0 + warp) * 3.14159265 + bsNoise(vec2(along * 5.0, hFromFloor * 14.0)) * 2.8);
  float pore = bsNoise(vec2(along * 46.0, hFromFloor * 9.0));
  vec3 mahogDark = vec3(${WALL_WOOD.dark});
  vec3 mahogRich = vec3(${WALL_WOOD.rich});
  vec3 mahogGold = vec3(${WALL_WOOD.gold});
  vec3 wood = mix(mahogDark, mahogRich, clamp(0.32 + rings * 0.52, 0.0, 1.0));
  wood = mix(wood, mahogGold, smoothstep(0.64, 0.96, rings) * 0.55) * (0.88 + 0.20 * pore);
  wood = ${portraitWood("vec3", "projectionMatrix")};

  // Subtle carved relief shadowing around raised panel mouldings
  float panelTone = mix(0.84, 1.18, innerBevel) * mix(1.0, 1.28, bevelLip);
  vec3 brassCol = vec3(0.76, 0.56, 0.22);
  vec3 baseCol = mix(wood * panelTone, brassCol, brassMask);

  // Warm multi-sconce + overhead pendant bounce lighting so the upper-left hall reads richly, never pitch black
  vec3 lampPos = vec3(0.0, 1.05, 0.0);
  vec3 sconceNW = vec3(-2.35, 1.22, -2.55);
  vec3 sconceW = vec3(-3.35, 1.18, -0.95);

  vec3 toLamp = lampPos - vWorld;
  float dLamp = length(toLamp);
  vec3 lLamp = toLamp / max(dLamp, 0.001);
  float attLamp = 1.0 / (1.0 + 0.14 * dLamp * dLamp);

  vec3 toNW = sconceNW - vWorld;
  float dNW = length(toNW);
  vec3 lNW = toNW / max(dNW, 0.001);
  float attNW = 1.0 / (1.0 + 0.26 * dNW * dNW);

  vec3 toW = sconceW - vWorld;
  float dW = length(toW);
  vec3 lW = toW / max(dW, 0.001);
  float attW = 1.0 / (1.0 + 0.28 * dW * dW);

  float diff = max(dot(N, lLamp), 0.12) * attLamp * 0.95
             + max(dot(N, lNW), 0.10) * attNW * 1.15
             + max(dot(N, lW), 0.10) * attW * 1.05;

  // Satin lacquer specular on mahogany bevels + sharp specular glint along inlaid brass rails
  vec3 H1 = normalize(lLamp + V);
  vec3 H2 = normalize(lNW + V);
  float specPow = mix(28.0, 72.0, brassMask);
  float specAmt = mix(0.22, 0.95, brassMask);
  float spec = (pow(max(dot(N, H1), 0.0), specPow) * attLamp + pow(max(dot(N, H2), 0.0), specPow) * attNW * 1.2) * specAmt;
  float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.2) * mix(0.14, 0.42, brassMask);

  // Soft warm club depth floor + vertical falloff near ceiling so room recedes naturally without black crush
  float ceilFade = 1.0 - smoothstep(1.95, 3.15, hFromFloor) * 0.42;
  vec3 warmClubAmbient = vec3(0.19, 0.11, 0.055);
  vec3 lit = baseCol * (warmClubAmbient + vec3(1.0, 0.72, 0.38) * diff) * ceilFade
           + mix(vec3(1.0, 0.80, 0.48), brassCol * 1.45, brassMask) * (spec + rim);
  outColor = vec4(lit, 1.0);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let _uv = vUv;
  let N = normalize(vNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 1.0, 0.0));

  let along = select(vWorld.x, vWorld.z, abs(N.x) > abs(N.z));
  let hFromFloor = vWorld.y + 0.79;

  let bayU = fract(along / 0.88);
  let panelX = abs(bayU - 0.5);
  let panelY = abs(hFromFloor - 0.78);
  let inBay = (1.0 - smoothstep(0.32, 0.36, panelX)) * (1.0 - smoothstep(0.46, 0.50, panelY));
  let innerBevel = (1.0 - smoothstep(0.24, 0.29, panelX)) * (1.0 - smoothstep(0.38, 0.43, panelY));
  let bevelLip = clamp(inBay - innerBevel, 0.0, 1.0);

  let chairRail = 1.0 - smoothstep(0.015, 0.042, abs(hFromFloor - 1.44));
  let brassInlay = 1.0 - smoothstep(0.008, 0.022, abs(hFromFloor - 1.38));
  let upperMould = 1.0 - smoothstep(0.014, 0.036, abs(hFromFloor - 2.38));
  let brassMask = clamp(max(brassInlay, max(chairRail * 0.45, upperMould * 0.75)), 0.0, 1.0);

  let warp = a3dValueNoise2(vec2<f32>(along * 1.8, hFromFloor * 3.2)) * 2.4;
  let rings = 0.5 + 0.5 * sin((along * 11.0 + warp) * 3.14159265 + a3dValueNoise2(vec2<f32>(along * 5.0, hFromFloor * 14.0)) * 2.8);
  let pore = a3dValueNoise2(vec2<f32>(along * 46.0, hFromFloor * 9.0));
  let mahogDark = vec3<f32>(${WALL_WOOD.dark});
  let mahogRich = vec3<f32>(${WALL_WOOD.rich});
  let mahogGold = vec3<f32>(${WALL_WOOD.gold});
  var wood = mix(mahogDark, mahogRich, clamp(0.32 + rings * 0.52, 0.0, 1.0));
  wood = mix(wood, mahogGold, smoothstep(0.64, 0.96, rings) * 0.55) * (0.88 + 0.20 * pore);
  wood = ${portraitWood("vec3<f32>", "aura.u_projectionMatrix")};

  let panelTone = mix(0.84, 1.18, innerBevel) * mix(1.0, 1.28, bevelLip);
  let brassCol = vec3<f32>(0.76, 0.56, 0.22);
  let baseCol = mix(wood * panelTone, brassCol, brassMask);

  let lampPos = vec3<f32>(0.0, 1.05, 0.0);
  let sconceNW = vec3<f32>(-2.35, 1.22, -2.55);
  let sconceW = vec3<f32>(-3.35, 1.18, -0.95);

  let toLamp = lampPos - vWorld;
  let dLamp = length(toLamp);
  let lLamp = toLamp / max(dLamp, 0.001);
  let attLamp = 1.0 / (1.0 + 0.14 * dLamp * dLamp);

  let toNW = sconceNW - vWorld;
  let dNW = length(toNW);
  let lNW = toNW / max(dNW, 0.001);
  let attNW = 1.0 / (1.0 + 0.26 * dNW * dNW);

  let toW = sconceW - vWorld;
  let dW = length(toW);
  let lW = toW / max(dW, 0.001);
  let attW = 1.0 / (1.0 + 0.28 * dW * dW);

  let diff = max(dot(N, lLamp), 0.12) * attLamp * 0.95
           + max(dot(N, lNW), 0.10) * attNW * 1.15
           + max(dot(N, lW), 0.10) * attW * 1.05;

  let H1 = a3dSafeNormalize3(lLamp + V, vec3<f32>(0.0, 1.0, 0.0));
  let H2 = a3dSafeNormalize3(lNW + V, vec3<f32>(0.0, 1.0, 0.0));
  let specPow = mix(28.0, 72.0, brassMask);
  let specAmt = mix(0.22, 0.95, brassMask);
  let spec = (a3dPow(max(dot(N, H1), 0.0), specPow) * attLamp + a3dPow(max(dot(N, H2), 0.0), specPow) * attNW * 1.2) * specAmt;
  let rim = a3dPow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.2) * mix(0.14, 0.42, brassMask);

  let ceilFade = 1.0 - smoothstep(1.95, 3.15, hFromFloor) * 0.42;
  let warmClubAmbient = vec3<f32>(0.19, 0.11, 0.055);
  let lit = baseCol * (warmClubAmbient + vec3<f32>(1.0, 0.72, 0.38) * diff) * ceilFade
          + mix(vec3<f32>(1.0, 0.80, 0.48), brassCol * 1.45, brassMask) * (spec + rim);
  let fogged = a3dApplyEnvironmentFog(lit, vWorld, fragCoord.xy);
  return vec4<f32>(fogged, 1.0);
}`);

  return {
    glsl: { vertex: STANDARD_VERTEX_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: STANDARD_VERTEX_WGSL, fragment: fragmentWgsl },
    uniforms: {},
    fog: true
  };
}
