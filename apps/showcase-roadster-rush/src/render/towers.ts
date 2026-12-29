/**
 * GU47 AO-A1: the glass tower skyline that replaces the borrowed `showcaseModernBuildingOne` (75 meshes, 75 draws, a cartoon
 * townhouse row). Three tower variants (slab, stepped, twin-blade) rise from the haze floor 28 m below the deck to tops 20-95 m
 * above it, on world-anchored rows both sides of the skyway. Each variant is one instanced box node with a curtain-wall
 * shader (mullion grid in metres, sky reflection, sun-side glint, lit windows toward night), so the whole skyline is 3 draws.
 * `TOWER_VARIANTS` names the three variants; the layout picks one per tower slot.
 */
import type { material } from "@aura3d/engine";
import { HAZE_FLOOR_Y } from "../art/ground";
import { WGSL_CLIP, WGSL_COLOR, WGSL_MATH, WGSL_NOISE, WGSL_SSR, wgslStage } from "../art/wgsl";

type CustomSpec = Parameters<typeof material.custom>[0];

export type TowerVariant = "slab" | "stepped" | "blade";
export const TOWER_VARIANTS: readonly TowerVariant[] = ["slab", "stepped", "blade"];

export const TOWER_ROW_STRIDE_Z = 70;
/** Rows from one behind the camera to about 560 m ahead (the camera far plane is 550 m). */
export const TOWER_ROWS = 9;
/** Towers per row and side: one near (40-70 m off the road) and one far (95-150 m). */
export const TOWERS_PER_ROW_SIDE = 2;
export const TOWER_CAPACITY_PER_VARIANT = TOWER_ROWS * 2 * TOWERS_PER_ROW_SIDE;

export interface TowerInstance {
  readonly variant: TowerVariant;
  readonly x: number;
  /** Centre height (world y) of the box. */
  readonly y: number;
  readonly z: number;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly yaw: number;
}

/** Deterministic hash in [0, 1) of an integer pair (world row, slot). */
export function towerHash(row: number, slot: number): number {
  let h = Math.imul(row | 0, 0x27d4eb2d) ^ Math.imul((slot | 0) + 0x9e37, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Towers for a player at world z `pz` (forward is -z), world-anchored per 70 m row. */
export function towerLayout(pz: number): TowerInstance[] {
  const base = Math.floor(pz / TOWER_ROW_STRIDE_Z) * TOWER_ROW_STRIDE_Z;
  const out: TowerInstance[] = [];
  for (let r = -1; r < TOWER_ROWS - 1; r++) {
    const rowZ = base - r * TOWER_ROW_STRIDE_Z;
    const row = Math.round(rowZ / TOWER_ROW_STRIDE_Z);
    for (const side of [-1, 1] as const) {
      for (let k = 0; k < TOWERS_PER_ROW_SIDE; k++) {
        const slot = (side < 0 ? 0 : 10) + k;
        const h0 = towerHash(row, slot);
        const h1 = towerHash(row, slot + 101);
        const h2 = towerHash(row, slot + 211);
        const variant = TOWER_VARIANTS[Math.floor(h0 * TOWER_VARIANTS.length) % TOWER_VARIANTS.length]!;
        const near = k === 0;
        const lateral = near ? 40 + h1 * 30 : 95 + h1 * 55;
        const top = (near ? 20 : 35) + h2 * (near ? 55 : 60);
        const footprint = variant === "blade" ? [11 + h1 * 5, 22 + h2 * 8] : variant === "slab" ? [18 + h2 * 8, 18 + h1 * 6] : [16 + h1 * 6, 16 + h1 * 6];
        const height = top - HAZE_FLOOR_Y;
        out.push({
          variant,
          x: side * lateral,
          y: HAZE_FLOOR_Y + height / 2,
          z: rowZ - 20 + h2 * 40,
          width: footprint[0]!,
          height,
          depth: footprint[1]!,
          yaw: (h0 - 0.5) * 0.5
        });
      }
    }
  }
  return out;
}

/**
 * Light left in the near towers at road speed. Their pale lit faces stand behind the left and right lanes, so every carrier, ramp
 * and dark gap between two trucks switched them off and on, up to seven times a second (WCAG 2.3.1). `near`: metres from the
 * camera up to where that is all that is left, and where a tower keeps its full light. At rest every tower does.
 */
export const TOWER_RUSH_LIGHT = { left: 0.52, near: [130, 260] } as const;
const RUSH_DIM = `${(1 - TOWER_RUSH_LIGHT.left).toFixed(2)} * RUSH * (1.0 - smoothstep(${TOWER_RUSH_LIGHT.near[0].toFixed(1)}, ${TOWER_RUSH_LIGHT.near[1].toFixed(1)}, length(CAMERA - vW)))`;

const VERTEX = /* glsl */ `
out vec3 vW;
out vec3 vN;
out vec3 vLocalN;
out vec3 vFacade;
out float vTop;
void main() {
  vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * (mat3(instanceMatrix) * normal));
  vLocalN = normalize(normal);
  vec3 s = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  vFacade = position * s;
  // metres below the roof line
  vTop = (0.5 - position.y) * s.y;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

// GU47 phase 3 + 6.4.2 Parallax Skyline: grounded full-height curtain-wall skyscrapers rising from the misty bayside
// city deck (HAZE_FLOOR_Y = -28) with tangent-space 3D parallax sunset-lit office/apartment room interiors, mullions,
// recessed ceiling troffers, partial venetian blinds, sun-catching vertical fins, cobalt/sunset glass Fresnel reflections,
// glowing penthouse crowns, and cool aerial perspective toward the horizon haze.
const FRAGMENT = /* glsl */ `
#include <a3d_math>
#include <a3d_noise>
#include <colorspace_decode>
#include <a3d_ssr>
in vec3 vW;
in vec3 vN;
in vec3 vLocalN;
in vec3 vFacade;
in float vTop;
out vec4 outColor;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vW);
  float roof = step(0.5, n.y);
  float across = abs(vLocalN.x) > 0.5 ? vFacade.z : vFacade.x;
  vec2 paneGrid = vec2(across / 1.5, vFacade.y / 3.6);
  vec2 paneCell = floor(paneGrid);
  vec2 pf = fract(paneGrid);
  float mullionX = 1.0 - smoothstep(0.0, 0.055, pf.x) * (1.0 - smoothstep(0.945, 1.0, pf.x));
  float spandrel = 1.0 - step(0.095, pf.y) * (1.0 - step(0.985, pf.y));
  float finCol = 1.0 - step(0.5, mod(paneCell.x, 3.0));
  float fin = finCol * (1.0 - smoothstep(0.22, 0.28, pf.x));
  float frame = max(max(mullionX, spandrel), fin);

  // 3D parallax room grid: 3.0 m wide x 3.6 m tall interior bays projected along the view ray
  vec2 roomGrid = vec2(across / 3.0, vFacade.y / 3.6);
  vec2 roomCell = floor(roomGrid);
  vec2 rf = fract(roomGrid);
  float towerSeed = floor((vW.x + vW.z) * 0.04) * 3.17;
  float h = a3dHash31(vec3(roomCell, towerSeed + 7.0));
  float h2 = a3dHash31(vec3(roomCell + vec2(19.0, 31.0), towerSeed + 13.0));
  float h3 = a3dHash31(vec3(paneCell, floor(vFacade.y / 40.0) + 5.0));

  vec3 T = a3dSafeNormalize(cross(vec3(0.0, 1.0, 0.0), n), vec3(1.0, 0.0, 0.0));
  vec3 B = vec3(0.0, 1.0, 0.0);
  vec3 rayT = vec3(dot(-v, T), dot(-v, B), dot(-v, n));
  float rdz = min(rayT.z, -0.18);
  float roomDepth = 0.78;
  float tBack = -roomDepth / rdz;
  float tX = rayT.x > 0.001 ? (1.0 - rf.x) / rayT.x : (rayT.x < -0.001 ? -rf.x / rayT.x : 1e4);
  float tY = rayT.y > 0.001 ? (1.0 - rf.y) / rayT.y : (rayT.y < -0.001 ? -rf.y / rayT.y : 1e4);
  float tMin = min(tBack, min(tX, tY));
  vec2 hitUv = clamp(rf + rayT.xy * tMin, vec2(0.0), vec2(1.0));
  float depth01 = clamp((-rdz * tMin) / roomDepth, 0.0, 1.0);
  float isBack = step(tBack - 0.002, tMin);
  float isCeil = (1.0 - isBack) * step(tY - 0.002, tMin) * step(0.0, rayT.y);
  float isFloor = (1.0 - isBack) * step(tY - 0.002, tMin) * step(rayT.y, 0.0);

  // Sunset-lit room palette: warm amber hospitality & sunset-gold apartments mixed with cool cyan-white offices
  float litFrac = 0.24 + 0.56 * windowsLit;
  float roomLit = step(1.0 - litFrac, h);
  vec3 warmRoom = mix(vec3(1.0, 0.72, 0.36), vec3(1.0, 0.86, 0.62), h2);
  vec3 coolRoom = mix(vec3(0.56, 0.78, 1.0), vec3(0.76, 0.90, 0.98), h2);
  vec3 roomTint = mix(warmRoom, coolRoom, step(0.72, fract(h * 11.3)));

  // Interior depth shading: recessed ceiling light strips, desk/partition shadow near floor, warm back-wall bounce
  float ceilFixture = isCeil * smoothstep(0.18, 0.38, hitUv.x) * (1.0 - smoothstep(0.62, 0.82, hitUv.x));
  float backWallGrad = 0.52 + 0.48 * smoothstep(0.12, 0.88, hitUv.y);
  float furnitureSilhouette = isBack * step(hitUv.y, 0.24 + 0.16 * h2) * step(0.22, fract(hitUv.x * 2.5 + h));
  float roomShade = mix(0.45, backWallGrad * (1.0 - 0.42 * furnitureSilhouette), isBack)
    + isCeil * (0.62 + 0.85 * ceilFixture)
    + isFloor * 0.24;
  float aoDepth = mix(0.95, 0.58, depth01);

  // Partial venetian blinds pulled down in ~42% of window bays
  float hasBlinds = step(0.58, fract(h * 29.3));
  float blindDrop = 0.46 + 0.38 * h2;
  float blindMask = hasBlinds * step(blindDrop, rf.y);
  float slats = 0.72 + 0.28 * sin(rf.y * 54.0);

  vec3 interiorLit = roomTint * roomShade * aoDepth * (0.48 + 1.05 * windowsLit);
  vec3 interiorDark = a3dSrgbToLinear(glassBody) * (0.28 + 0.22 * (1.0 - depth01));
  vec3 interior = mix(interiorDark, interiorLit, roomLit);
  interior = mix(interior, interior * 0.34 * slats + roomTint * roomLit * 0.12, blindMask);
  // Lit and dark rooms of a near tower swap places about 20 times a second at speed, which flashes (WCAG 2.3.1): they
  // blend towards the tower's average window light with speed and nearness. Far towers keep their pattern.
  float blurNear = 0.8 * rush * (1.0 - smoothstep(90.0, 190.0, length(cameraPosition - vW)));
  interior = mix(interior, mix(interiorDark, vec3(0.90, 0.80, 0.64) * 0.40 * (0.48 + 1.05 * windowsLit), litFrac), blurNear);

  // Pane tilt + outer glass sky dome & subtle sunset reflection
  vec3 tilt = vec3((h3 - 0.5) * 0.06, (fract(h3 * 13.7) - 0.5) * 0.09, 0.0);
  vec3 r = reflect(-v, normalize(n + tilt));
  vec3 sky = mix(a3dSrgbToLinear(glassHorizon) * 0.82, a3dSrgbToLinear(glassSky), smoothstep(-0.10, 0.22, r.y + (h3 - 0.5) * 0.18));
  float fres = 0.18 + 0.58 * pow(1.0 - a3dSaturate(dot(n, v)), 5.0);
  vec3 body = a3dSrgbToLinear(glassBody);
  vec3 glass = mix(interior, sky, fres * mix(0.72, 0.48, roomLit));
  float glint = pow(a3dSaturate(dot(r, normalize(sunDirection))), 72.0) * sunGlint * 0.75;
  glass += a3dSrgbToLinear(sunTint) * glint;

  // Spandrels, mullions, and sun-catching vertical architectural fins
  vec3 metal = body * 0.30 + sky * 0.05;
  float finSun = a3dSaturate(dot(n, normalize(vec3(sunDirection.x, 0.0, sunDirection.z))) * 0.5 + 0.5);
  metal = mix(metal, body * 0.56 + a3dSrgbToLinear(sunTint) * 0.14 * finSun * sunGlint + sky * 0.14, fin);
  vec3 col = mix(glass, metal, frame * (1.0 - roof));

  // Roof parapet, double illuminated penthouse crown bands and warm sky-lounge glow
  col = mix(col, body * 0.32, roof);
  float parapet = (1.0 - roof) * (1.0 - step(1.6, vTop));
  col = mix(col, metal * 0.78, parapet);
  float crownUpper = (1.0 - roof) * (1.0 - smoothstep(0.0, 0.35, abs(vTop - 2.0)));
  float crownLower = (1.0 - roof) * (1.0 - smoothstep(0.0, 0.28, abs(vTop - 5.4))) * 0.55;
  float penthouseGlow = (1.0 - roof) * (1.0 - smoothstep(2.2, 5.6, vTop)) * step(1.9, vTop) * (1.0 - frame) * 0.30;
  float crown = crownUpper + crownLower + penthouseGlow;
  col += a3dSrgbToLinear(crownColor) * crown * crownGain;
  col *= 1.0 - ${RUSH_DIM.replace("RUSH", "rush").replace("CAMERA", "cameraPosition")};

  // Grounded tower bases blend smoothly into the misty city deck below the freeway
  vec3 haze = a3dSrgbToLinear(hazeColor);
  vec3 deckMist = mix(haze, a3dSrgbToLinear(glassSky) * 0.52, 0.38);
  float floorHaze = 1.0 - smoothstep(-28.0, -4.0, vW.y);
  col = mix(col, deckMist, floorHaze * 0.78);

  // aerial perspective: far towers separate in cool twilight depth without browning out
  float dist = length(cameraPosition - vW);
  vec3 air = mix(haze, a3dSrgbToLinear(glassSky), 0.42);
  col = mix(col, air, (1.0 - exp(-max(dist - 70.0, 0.0) / 250.0)) * 0.48);

  float ssrRough = mix(mix(0.14, 0.42, frame), 0.85, roof);
  float ssrMetal = frame * (1.0 - roof) * 0.65;
  a3dWriteSsrMaterial(n, vW, ssrRough, ssrMetal, mix(vec3(0.04), body, ssrMetal));
  outColor = vec4(a3dFinite(col), 1.0);
}`;

/**
 * A3/W6 + 6.4.2: WGSL twin for WebGPU with exact 3D parallax sunset-lit interior parity.
 */
const WGSL_VERTEX = wgslStage([WGSL_CLIP], /* wgsl */ `
struct TowerVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) w: vec3<f32>,
  @location(1) n: vec3<f32>,
  @location(2) localN: vec3<f32>,
  @location(3) facade: vec3<f32>,
  @location(4) top: f32,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> TowerVarying {
  var out: TowerVarying;
  let instanceMatrix = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let w = aura.u_modelMatrix * instanceMatrix * vec4<f32>(a_position, 1.0);
  out.w = w.xyz;
  out.n = normalize(a3dMat3Mul(aura.u_modelMatrix, a3dMat3Mul(instanceMatrix, a_normal)));
  out.localN = normalize(a_normal);
  let s = vec3<f32>(length(a_instanceMatrix0.xyz), length(a_instanceMatrix1.xyz), length(a_instanceMatrix2.xyz));
  out.facade = a_position * s;
  out.top = (0.5 - a_position.y) * s.y;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * w);
  return out;
}`);

const WGSL_FRAGMENT = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_COLOR, WGSL_SSR], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vW: vec3<f32>,
  @location(1) vN: vec3<f32>,
  @location(2) vLocalN: vec3<f32>,
  @location(3) vFacade: vec3<f32>,
  @location(4) vTop: f32
) -> @location(0) vec4<f32> {
  let n = normalize(vN);
  let v = normalize(aura.u_cameraPosition - vW);
  let roof = step(0.5, n.y);
  let across = select(vFacade.x, vFacade.z, abs(vLocalN.x) > 0.5);
  let paneGrid = vec2<f32>(across / 1.5, vFacade.y / 3.6);
  let paneCell = floor(paneGrid);
  let pf = fract(paneGrid);
  let mullionX = 1.0 - smoothstep(0.0, 0.055, pf.x) * (1.0 - smoothstep(0.945, 1.0, pf.x));
  let spandrel = 1.0 - step(0.095, pf.y) * (1.0 - step(0.985, pf.y));
  let finCol = 1.0 - step(0.5, a3dModF(paneCell.x, 3.0));
  let fin = finCol * (1.0 - smoothstep(0.22, 0.28, pf.x));
  let frameMask = max(max(mullionX, spandrel), fin);

  let roomGrid = vec2<f32>(across / 3.0, vFacade.y / 3.6);
  let roomCell = floor(roomGrid);
  let rf = fract(roomGrid);
  let towerSeed = floor((vW.x + vW.z) * 0.04) * 3.17;
  let h = a3dHash31(vec3<f32>(roomCell, towerSeed + 7.0));
  let h2 = a3dHash31(vec3<f32>(roomCell + vec2<f32>(19.0, 31.0), towerSeed + 13.0));
  let h3 = a3dHash31(vec3<f32>(paneCell, floor(vFacade.y / 40.0) + 5.0));

  let T = a3dSafeNormalize3(cross(vec3<f32>(0.0, 1.0, 0.0), n), vec3<f32>(1.0, 0.0, 0.0));
  let B = vec3<f32>(0.0, 1.0, 0.0);
  let rayT = vec3<f32>(dot(-v, T), dot(-v, B), dot(-v, n));
  let rdz = min(rayT.z, -0.18);
  let roomDepth = 0.78;
  let tBack = -roomDepth / rdz;
  let tX = select(select(1e4, -rf.x / rayT.x, rayT.x < -0.001), (1.0 - rf.x) / rayT.x, rayT.x > 0.001);
  let tY = select(select(1e4, -rf.y / rayT.y, rayT.y < -0.001), (1.0 - rf.y) / rayT.y, rayT.y > 0.001);
  let tMin = min(tBack, min(tX, tY));
  let hitUv = clamp(rf + rayT.xy * tMin, vec2<f32>(0.0), vec2<f32>(1.0));
  let depth01 = clamp((-rdz * tMin) / roomDepth, 0.0, 1.0);
  let isBack = step(tBack - 0.002, tMin);
  let isCeil = (1.0 - isBack) * step(tY - 0.002, tMin) * step(0.0, rayT.y);
  let isFloor = (1.0 - isBack) * step(tY - 0.002, tMin) * step(rayT.y, 0.0);

  let litFrac = 0.24 + 0.56 * aura.u_windowsLit;
  let roomLit = step(1.0 - litFrac, h);
  let warmRoom = mix(vec3<f32>(1.0, 0.72, 0.36), vec3<f32>(1.0, 0.86, 0.62), h2);
  let coolRoom = mix(vec3<f32>(0.56, 0.78, 1.0), vec3<f32>(0.76, 0.90, 0.98), h2);
  let roomTint = mix(warmRoom, coolRoom, step(0.72, fract(h * 11.3)));

  let ceilFixture = isCeil * smoothstep(0.18, 0.38, hitUv.x) * (1.0 - smoothstep(0.62, 0.82, hitUv.x));
  let backWallGrad = 0.52 + 0.48 * smoothstep(0.12, 0.88, hitUv.y);
  let furnitureSilhouette = isBack * step(hitUv.y, 0.24 + 0.16 * h2) * step(0.22, fract(hitUv.x * 2.5 + h));
  let roomShade = mix(0.45, backWallGrad * (1.0 - 0.42 * furnitureSilhouette), isBack)
    + isCeil * (0.62 + 0.85 * ceilFixture)
    + isFloor * 0.24;
  let aoDepth = mix(0.95, 0.58, depth01);

  let hasBlinds = step(0.58, fract(h * 29.3));
  let blindDrop = 0.46 + 0.38 * h2;
  let blindMask = hasBlinds * step(blindDrop, rf.y);
  let slats = 0.72 + 0.28 * sin(rf.y * 54.0);

  let body = a3dSrgbToLinear(aura.u_glassBody);
  let interiorLit = roomTint * roomShade * aoDepth * (0.48 + 1.05 * aura.u_windowsLit);
  let interiorDark = body * (0.28 + 0.22 * (1.0 - depth01));
  var interior = mix(interiorDark, interiorLit, roomLit);
  interior = mix(interior, interior * 0.34 * slats + roomTint * roomLit * 0.12, blindMask);
  let blurNear = 0.8 * aura.u_rush * (1.0 - smoothstep(90.0, 190.0, length(aura.u_cameraPosition - vW)));
  interior = mix(interior, mix(interiorDark, vec3<f32>(0.90, 0.80, 0.64) * 0.40 * (0.48 + 1.05 * aura.u_windowsLit), litFrac), blurNear);

  let tilt = vec3<f32>((h3 - 0.5) * 0.06, (fract(h3 * 13.7) - 0.5) * 0.09, 0.0);
  let r = reflect(-v, normalize(n + tilt));
  let sky = mix(a3dSrgbToLinear(aura.u_glassHorizon) * 0.82, a3dSrgbToLinear(aura.u_glassSky), smoothstep(-0.10, 0.22, r.y + (h3 - 0.5) * 0.18));
  let fres = 0.18 + 0.58 * a3dPow(1.0 - a3dSaturate(dot(n, v)), 5.0);
  var glass = mix(interior, sky, fres * mix(0.72, 0.48, roomLit));
  let glint = a3dPow(a3dSaturate(dot(r, normalize(aura.u_sunDirection))), 72.0) * aura.u_sunGlint * 0.75;
  glass = glass + a3dSrgbToLinear(aura.u_sunTint) * glint;

  var metal = body * 0.30 + sky * 0.05;
  let finSun = a3dSaturate(dot(n, normalize(vec3<f32>(aura.u_sunDirection.x, 0.0, aura.u_sunDirection.z))) * 0.5 + 0.5);
  metal = mix(metal, body * 0.56 + a3dSrgbToLinear(aura.u_sunTint) * 0.14 * finSun * aura.u_sunGlint + sky * 0.14, fin);
  var col = mix(glass, metal, frameMask * (1.0 - roof));

  col = mix(col, body * 0.32, roof);
  let parapet = (1.0 - roof) * (1.0 - step(1.6, vTop));
  col = mix(col, metal * 0.78, parapet);
  let crownUpper = (1.0 - roof) * (1.0 - smoothstep(0.0, 0.35, abs(vTop - 2.0)));
  let crownLower = (1.0 - roof) * (1.0 - smoothstep(0.0, 0.28, abs(vTop - 5.4))) * 0.55;
  let penthouseGlow = (1.0 - roof) * (1.0 - smoothstep(2.2, 5.6, vTop)) * step(1.9, vTop) * (1.0 - frameMask) * 0.30;
  let crown = crownUpper + crownLower + penthouseGlow;
  col = col + a3dSrgbToLinear(aura.u_crownColor) * crown * aura.u_crownGain;
  col = col * (1.0 - ${RUSH_DIM.replace("RUSH", "aura.u_rush").replace("CAMERA", "aura.u_cameraPosition")});

  let haze = a3dSrgbToLinear(aura.u_hazeColor);
  let deckMist = mix(haze, a3dSrgbToLinear(aura.u_glassSky) * 0.52, 0.38);
  let floorHaze = 1.0 - smoothstep(-28.0, -4.0, vW.y);
  col = mix(col, deckMist, floorHaze * 0.78);

  let dist = length(aura.u_cameraPosition - vW);
  let air = mix(haze, a3dSrgbToLinear(aura.u_glassSky), 0.42);
  col = mix(col, air, (1.0 - exp(-max(dist - 70.0, 0.0) / 250.0)) * 0.48);

  let ssrRough = mix(mix(0.14, 0.42, frameMask), 0.85, roof);
  let ssrMetal = frameMask * (1.0 - roof) * 0.65;
  a3dWriteSsrMaterialPbr(n, vW, ssrRough, ssrMetal, mix(vec3<f32>(0.04), body, ssrMetal));
  return vec4<f32>(a3dFinite3(col), 1.0);
}`);

/** Curtain-wall glass for one variant (body tint differs per variant so the three read as a kit, not clones). */
export function towerGlassSpec(variant: TowerVariant): CustomSpec {
  const body: Record<TowerVariant, [number, number, number]> = {
    slab: [0.24, 0.31, 0.42],
    stepped: [0.29, 0.31, 0.36],
    blade: [0.2, 0.28, 0.42]
  };
  return {
    glsl: { vertex: VERTEX, fragment: FRAGMENT },
    wgsl: { vertex: WGSL_VERTEX, fragment: WGSL_FRAGMENT },
    uniforms: {
      glassBody: { type: "vec3", value: body[variant] },
      glassSky: { type: "vec3", value: [0.12, 0.25, 0.66] },
      glassHorizon: { type: "vec3", value: [1, 0.54, 0.24] },
      sunDirection: { type: "vec3", value: [0.087, 0.122, -0.989] },
      sunTint: { type: "vec3", value: [1, 0.6, 0.31] },
      sunGlint: { type: "f32", value: 1.2 },
      windowsLit: { type: "f32", value: 0.25 },
      rush: { type: "f32", value: 0 },
      hazeColor: { type: "vec3", value: [0.44, 0.42, 0.53] },
      crownColor: { type: "vec3", value: [1, 0.54, 0.24] },
      crownGain: { type: "f32", value: 0.6 }
    },
    // GU47 phase 3: the warm scene fog (sunset #c98a6a from 43 m) turned the 40-150 m towers into brick-brown walls; the
    // facade does its own cooler aerial perspective toward the row's haze colour instead
    fog: false
  };
}

/** 0..1 for the run's speed (m/s): how far near windows blend into their average (`rush` of the towers and the city floor). */
export function rushFor(speed: number): number {
  const t = Math.min(1, Math.max(0, (Math.abs(speed) - 5) / 13));
  return Math.round(t * t * (3 - 2 * t) * 20) / 20;
}

export const TOWER_CROWN_CAPACITY = TOWER_ROWS * 2 * TOWERS_PER_ROW_SIDE;
export const BAY_RIDGE_PEAKS = 24;

export interface TowerCrownPart {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;
}

/** Architectural rooftop crown setbacks, spires and aviation beacons derived deterministically from `towerLayout(pz)`. */
export function towerCrownLayout(towers: readonly TowerInstance[]): {
  readonly crowns: TowerCrownPart[];
  readonly spires: TowerCrownPart[];
  readonly beacons: TowerCrownPart[];
} {
  const crowns: TowerCrownPart[] = [];
  const spires: TowerCrownPart[] = [];
  const beacons: TowerCrownPart[] = [];
  for (let i = 0; i < towers.length; i++) {
    const t = towers[i]!;
    const roofY = t.y + t.height * 0.5;
    const crownH = t.variant === "blade" ? 4.8 : t.variant === "stepped" ? 6.2 : 3.6;
    const inset = t.variant === "stepped" ? 0.68 : 0.76;
    crowns.push({
      x: t.x,
      y: roofY + crownH * 0.5 - 0.2,
      z: t.z,
      yaw: t.yaw,
      sx: t.width * inset,
      sy: crownH,
      sz: t.depth * inset
    });
    if (t.variant !== "slab" || i % 2 === 0) {
      const spireH = t.variant === "blade" ? 13.5 : 9.5;
      spires.push({
        x: t.x,
        y: roofY + crownH + spireH * 0.5 - 0.4,
        z: t.z,
        yaw: t.yaw,
        sx: 0.42,
        sy: spireH,
        sz: 0.42
      });
      beacons.push({
        x: t.x,
        y: roofY + crownH + spireH - 0.3,
        z: t.z,
        yaw: 0,
        sx: 1,
        sy: 1,
        sz: 1
      });
    }
  }
  return { crowns, spires, beacons };
}

/** Distant coastal headland / bay-ridge silhouette ring around the horizon perimeter so sky and ground never meet at a hard cut. */
export function bayRidgeTransforms(): Array<{ position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }> {
  const out: Array<{ position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }> = [];
  const radius = 335;
  for (let i = 0; i < BAY_RIDGE_PEAKS; i++) {
    const a = (i / BAY_RIDGE_PEAKS) * Math.PI * 2;
    const h0 = towerHash(i, 701);
    const h1 = towerHash(i, 919);
    const peakH = 26 + h0 * 38;
    const spanW = 92 + h1 * 48;
    out.push({
      position: [Math.sin(a) * radius, HAZE_FLOOR_Y + peakH * 0.42, Math.cos(a) * radius - 90],
      rotation: [0, a, 0],
      scale: [spanW, peakH, 38 + h0 * 22]
    });
  }
  return out;
}
