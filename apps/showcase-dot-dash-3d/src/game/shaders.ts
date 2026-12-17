// Glint Courier — paired GLSL 300 es + WGSL custom shaders for WebGPU + WebGL2 (`backend: "auto"`).
// Strictly follows Aura3D 5.5.1 binding rules: no redeclared uniforms in GLSL, `/* @aura3d-bindings */` +
// `a3dRasterPosition(...)` + `aura.u_<name>` + `u_<tex>Texture` / `u_<tex>Sampler` in WGSL.

import { dualEnergyFieldSpec, type CustomMaterialSpec } from "../../../showcase-port-shared/dual-shaders";
import { WGSL_CLIP, WGSL_MATH, wgslStage } from "../../../showcase-port-shared/wgsl-twins";
import type { FlipbookAtlasSpec } from "@aura3d/engine/game";

export { dualEnergyFieldSpec };

const VARYING_GLSL = /* glsl */ `
out vec3 vNormal;
out vec3 vWorld;
out vec2 vUv;
void main() {
  vUv = uv;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = modelViewProjectionMatrix * vec4(position, 1.0);
}`;

const VARYING_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct CourierVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> CourierVarying {
  var out: CourierVarying;
  out.vUv = a_uv;
  out.vWorld = (aura.u_modelMatrix * vec4<f32>(a_position, 1.0)).xyz;
  out.vNormal = normalize(a3dMat3Mul(aura.u_normalMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_modelViewProjection * vec4<f32>(a_position, 1.0));
  return out;
}`);

/**
 * Paired GLSL + WGSL animated PCB reactor bus pad under the central sentry hub:
 * concentric copper-bus rings + radial clock traces + surge pulse wave.
 */
export function dualCircuitBusSpec(options: {
  readonly copperColor?: readonly [number, number, number];
  readonly pulseColor?: readonly [number, number, number];
  readonly pulseSpeed?: number;
} = {}): CustomMaterialSpec {
  const copperColor = options.copperColor ?? [0.82, 0.48, 0.22];
  const pulseColor = options.pulseColor ?? [0.36, 0.94, 1.0];
  const pulseSpeed = options.pulseSpeed ?? 2.4;

  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  float rings = smoothstep(0.55, 0.92, 0.5 + 0.5 * cos(r * 22.0 - uTime * pulseSpeed));
  float spokes = smoothstep(0.78, 0.98, abs(cos(ang * 4.0)));
  float mask = clamp(rings * 0.72 + spokes * 0.42 * smoothstep(0.18, 0.42, r), 0.0, 1.0);
  float edgeFade = 1.0 - smoothstep(0.72, 0.98, r);
  float sweep = 0.5 + 0.5 * sin(uTime * pulseSpeed * 1.3 - r * 8.0);
  vec3 col = mix(copperColor * 0.55, pulseColor * 1.35, sweep * rings) * (0.45 + 0.95 * mask);
  float alpha = clamp(edgeFade * (0.18 + 0.68 * mask), 0.0, 0.88);
  outColor = vec4(col, alpha);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let p = vUv * 2.0 - vec2<f32>(1.0, 1.0);
  let r = length(p);
  let ang = atan2(p.y, p.x);
  let rings = smoothstep(0.55, 0.92, 0.5 + 0.5 * cos(r * 22.0 - aura.u_time * aura.u_pulseSpeed));
  let spokes = smoothstep(0.78, 0.98, abs(cos(ang * 4.0)));
  let mask = clamp(rings * 0.72 + spokes * 0.42 * smoothstep(0.18, 0.42, r), 0.0, 1.0);
  let edgeFade = 1.0 - smoothstep(0.72, 0.98, r);
  let sweep = 0.5 + 0.5 * sin(aura.u_time * aura.u_pulseSpeed * 1.3 - r * 8.0);
  let col = mix(aura.u_copperColor * 0.55, aura.u_pulseColor * 1.35, sweep * rings) * (0.45 + 0.95 * mask);
  let alpha = clamp(edgeFade * (0.18 + 0.68 * mask), 0.0, 0.88);
  return vec4<f32>(col, alpha);
}`);

  return {
    glsl: { vertex: VARYING_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: VARYING_WGSL, fragment: fragmentWgsl },
    uniforms: {
      copperColor: { type: "color3", value: [...copperColor] },
      pulseColor: { type: "color3", value: [...pulseColor] },
      pulseSpeed: { type: "f32", value: pulseSpeed }
    },
    transparent: true,
    depthWrite: false,
    side: "double"
  };
}

/**
 * Paired GLSL + WGSL sprite-sheet flipbook burst shader sampling `createFlipbookAtlas("sparks")`
 * (`columns` x `rows` = 32 frames) with runtime `frame`, `tint`, and `opacity` uniforms.
 */
export function dualSparkFlipbookSpec(atlasSpec: FlipbookAtlasSpec): CustomMaterialSpec {
  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  float idx = floor(clamp(frame, 0.0, grid.x * grid.y - 1.0));
  float col = mod(idx, grid.x);
  float row = floor(idx / grid.x);
  vec2 cellUv = (vec2(col, row) + clamp(vUv, 0.02, 0.98)) / grid;
  vec4 sampleTex = texture(atlas, cellUv);
  float a = sampleTex.a * opacity;
  vec3 c = sampleTex.rgb * tint * (1.35 + sampleTex.a * 0.9);
  outColor = vec4(c * a, a);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let maxIdx = aura.u_grid.x * aura.u_grid.y - 1.0;
  let idx = floor(clamp(aura.u_frame, 0.0, maxIdx));
  let col = idx - aura.u_grid.x * floor(idx / aura.u_grid.x);
  let row = floor(idx / aura.u_grid.x);
  let clampedUv = clamp(vUv, vec2<f32>(0.02, 0.02), vec2<f32>(0.98, 0.98));
  let cellUv = (vec2<f32>(col, row) + clampedUv) / aura.u_grid;
  let sampleTex = textureSample(u_atlasTexture, u_atlasSampler, cellUv);
  let a = sampleTex.a * aura.u_opacity;
  let c = sampleTex.rgb * aura.u_tint * (1.35 + sampleTex.a * 0.9);
  return vec4<f32>(c * a, a);
}`);

  return {
    glsl: { vertex: VARYING_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: VARYING_WGSL, fragment: fragmentWgsl },
    uniforms: {
      atlas: { type: "texture2d", value: atlasSpec.texture },
      grid: { type: "vec2", value: [atlasSpec.columns, atlasSpec.rows] },
      frame: { type: "f32", value: 0 },
      tint: { type: "color3", value: [1, 0.85, 0.45] },
      opacity: { type: "f32", value: 0 }
    },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double"
  };
}

/**
 * Paired GLSL + WGSL etched gold PCB traces & iridescent silicon-wafer sheen maze floor.
 * Stays deep obsidian dark in the corridor centers so pellets, courier, sentries & walls keep >= 7:1 contrast,
 * while etched gold circuit traces, plated micro-vias & grazing silicon wafer diffraction gleam cleanly.
 */
export function dualSiliconPcbFloorSpec(): CustomMaterialSpec {
  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float grazing = pow(max(1.0 - ndv, 0.0001), 2.2);

  // Align strictly to the 1-unit maze grid (tile centers at integer wx, wz)
  vec2 tileCoord = vWorld.xz;
  vec2 cellId = floor(tileCoord + 0.5);
  vec2 local = fract(tileCoord + 0.5) - 0.5;
  float cellRand = hash21(cellId);

  // Fine etched gold PCB bus traces: center corridor bus + 45-degree chamfered corner traces
  float traceH = 1.0 - smoothstep(0.022, 0.042, abs(local.y));
  float traceV = 1.0 - smoothstep(0.022, 0.042, abs(local.x));
  float diag = abs(abs(local.x) - abs(local.y));
  float miter = (1.0 - smoothstep(0.018, 0.036, diag)) * smoothstep(0.16, 0.34, length(local));
  float traceMask = clamp(max(max(traceH, traceV) * 0.72, miter * step(0.45, cellRand) * 0.85), 0.0, 1.0);

  // Plated gold micro-via rings at tile corners
  vec2 cornerD = abs(local) - vec2(0.36);
  float viaR = length(cornerD);
  float viaRing = (1.0 - smoothstep(0.042, 0.062, abs(viaR - 0.065))) * step(0.52, hash21(cellId + 9.3));

  // Subtle travelling golden clock-bus data pulse gliding along traces
  float pulseWave = pow(max(0.5 + 0.5 * sin(tileCoord.x * 0.85 + tileCoord.y * 0.65 - uTime * 2.6), 0.0001), 6.0);
  float surgeBoost = 1.0 + uSurge * 0.65;

  // Iridescent silicon-wafer micro-grating diffraction sheen (restrained obsidian luminance)
  float waferPhase = (vWorld.x * 0.16 - vWorld.z * 0.12) + ndv * 3.8 + uTime * 0.22;
  vec3 irid = 0.5 + 0.5 * cos(waferPhase + vec3(0.0, 2.094, 4.188));
  float dieGrid = 1.0 - smoothstep(0.012, 0.028, min(abs(fract(vWorld.x * 0.25) - 0.5), abs(fract(vWorld.z * 0.25) - 0.5)));

  // Deep silicon substrate + subtle wafer sheen + crisp etched gold PCB traces
  vec3 obsidian = vec3(0.007, 0.010, 0.022);
  vec3 goldTrace = mix(vec3(0.34, 0.23, 0.055), vec3(0.95, 0.74, 0.24), 0.35 + 0.65 * pulseWave);
  vec3 surgeTrace = vec3(0.18, 0.66, 0.96);
  vec3 traceCol = mix(goldTrace, surgeTrace, uSurge * 0.55);

  vec3 col = obsidian;
  col += irid * (0.018 + 0.052 * grazing) * (0.55 + 0.45 * dieGrid);
  col += traceCol * (traceMask * (0.28 + 0.32 * pulseWave) + viaRing * 0.52) * surgeBoost;

  // Soft chamfered board-edge fade outside the 19x21 maze boundary
  vec2 edge = abs(vUv - 0.5) * 2.0;
  float border = 1.0 - smoothstep(0.88, 1.0, max(edge.x, edge.y));
  float frameLine = smoothstep(0.89, 0.915, max(edge.x, edge.y)) * (1.0 - smoothstep(0.925, 0.95, max(edge.x, edge.y)));
  col += vec3(0.55, 0.42, 0.14) * frameLine * 0.45;
  outColor = vec4(col * border, border);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH], /* wgsl */ `
fn hash21(pIn: vec2<f32>) -> f32 {
  var p = fract(pIn * vec2<f32>(127.1, 311.7));
  p = p + vec2<f32>(dot(p, p + vec2<f32>(34.5)));
  return fract(p.x * p.y);
}
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = normalize(aura.u_cameraPosition - vWorld);
  let ndv = clamp(dot(N, V), 0.0, 1.0);
  let grazing = a3dPow(max(1.0 - ndv, 0.0001), 2.2);

  let tileCoord = vWorld.xz;
  let cellId = floor(tileCoord + vec2<f32>(0.5));
  let local = fract(tileCoord + vec2<f32>(0.5)) - vec2<f32>(0.5);
  let cellRand = hash21(cellId);

  let traceH = 1.0 - smoothstep(0.022, 0.042, abs(local.y));
  let traceV = 1.0 - smoothstep(0.022, 0.042, abs(local.x));
  let diag = abs(abs(local.x) - abs(local.y));
  let miter = (1.0 - smoothstep(0.018, 0.036, diag)) * smoothstep(0.16, 0.34, length(local));
  let traceMask = clamp(max(max(traceH, traceV) * 0.72, miter * step(0.45, cellRand) * 0.85), 0.0, 1.0);

  let cornerD = abs(local) - vec2<f32>(0.36);
  let viaR = length(cornerD);
  let viaRing = (1.0 - smoothstep(0.042, 0.062, abs(viaR - 0.065))) * step(0.52, hash21(cellId + vec2<f32>(9.3)));

  let pulseWave = a3dPow(max(0.5 + 0.5 * sin(tileCoord.x * 0.85 + tileCoord.y * 0.65 - aura.u_time * 2.6), 0.0001), 6.0);
  let surgeBoost = 1.0 + aura.u_uSurge * 0.65;

  let waferPhase = (vWorld.x * 0.16 - vWorld.z * 0.12) + ndv * 3.8 + aura.u_time * 0.22;
  let irid = vec3<f32>(0.5) + vec3<f32>(0.5) * cos(vec3<f32>(waferPhase) + vec3<f32>(0.0, 2.094, 4.188));
  let dieGrid = 1.0 - smoothstep(0.012, 0.028, min(abs(fract(vWorld.x * 0.25) - 0.5), abs(fract(vWorld.z * 0.25) - 0.5)));

  let obsidian = vec3<f32>(0.007, 0.010, 0.022);
  let goldTrace = mix(vec3<f32>(0.34, 0.23, 0.055), vec3<f32>(0.95, 0.74, 0.24), 0.35 + 0.65 * pulseWave);
  let surgeTrace = vec3<f32>(0.18, 0.66, 0.96);
  let traceCol = mix(goldTrace, surgeTrace, aura.u_uSurge * 0.55);

  var col = obsidian;
  col = col + irid * (0.018 + 0.052 * grazing) * (0.55 + 0.45 * dieGrid);
  col = col + traceCol * (traceMask * (0.28 + 0.32 * pulseWave) + viaRing * 0.52) * surgeBoost;

  let edge = abs(vUv - vec2<f32>(0.5)) * 2.0;
  let border = 1.0 - smoothstep(0.88, 1.0, max(edge.x, edge.y));
  let frameLine = smoothstep(0.89, 0.915, max(edge.x, edge.y)) * (1.0 - smoothstep(0.925, 0.95, max(edge.x, edge.y)));
  col = col + vec3<f32>(0.55, 0.42, 0.14) * frameLine * 0.45;
  return vec4<f32>(col * border, border);
}`);

  return {
    glsl: { vertex: VARYING_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: VARYING_WGSL, fragment: fragmentWgsl },
    uniforms: {
      uSurge: { type: "f32", value: 0 }
    },
    transparent: true,
    depthWrite: false
  };
}

/**
 * Paired GLSL + WGSL glowing warp-gate portal aperture for tunnel mouths:
 * swirling electric-cyan/violet vortex rim + crisp animated directional warp chevrons.
 */
export function dualWarpPortalSpec(): CustomMaterialSpec {
  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float a = atan(p.y, p.x);

  // Swirling portal vortex ring + electric event horizon core
  float swirl = 0.5 + 0.5 * sin(a * 4.0 - uTime * 5.5 + r * 9.0);
  float outerRim = exp(-pow((r - 0.74) * 9.5, 2.0));
  float innerRim = exp(-pow((r - 0.40) * 8.0, 2.0)) * (0.55 + 0.45 * swirl);
  float core = (1.0 - smoothstep(0.0, 0.65, r)) * (0.45 + 0.35 * swirl);

  // Directional warp chevrons scrolling through the gate
  float chev = pow(max(0.5 + 0.5 * cos((vUv.y * 5.0 - abs(p.x) * 2.2) * 3.14159 - uTime * 6.5), 0.0001), 6.0) * (1.0 - smoothstep(0.62, 0.92, r));

  vec3 cyanHot = vec3(0.32, 1.55, 2.15);
  vec3 violet  = vec3(0.82, 0.32, 1.95);
  vec3 goldSpark = vec3(2.05, 1.58, 0.58);
  vec3 col = mix(violet, cyanHot, 0.45 + 0.55 * outerRim) * (outerRim * 1.45 + innerRim * 0.95 + core * 0.55);
  col += goldSpark * chev * 0.85;
  float mask = 1.0 - smoothstep(0.84, 1.0, r);
  float alpha = clamp((outerRim + innerRim * 0.75 + core * 0.45 + chev * 0.6) * mask, 0.0, 0.95);
  outColor = vec4(col * alpha, alpha);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let p = vUv * 2.0 - vec2<f32>(1.0);
  let r = length(p);
  let a = atan2(p.y, p.x);

  let swirl = 0.5 + 0.5 * sin(a * 4.0 - aura.u_time * 5.5 + r * 9.0);
  let outerRim = exp(-a3dPow((r - 0.74) * 9.5, 2.0));
  let innerRim = exp(-a3dPow((r - 0.40) * 8.0, 2.0)) * (0.55 + 0.45 * swirl);
  let core = (1.0 - smoothstep(0.0, 0.65, r)) * (0.45 + 0.35 * swirl);

  let chev = a3dPow(max(0.5 + 0.5 * cos((vUv.y * 5.0 - abs(p.x) * 2.2) * 3.14159 - aura.u_time * 6.5), 0.0001), 6.0) * (1.0 - smoothstep(0.62, 0.92, r));

  let cyanHot = vec3<f32>(0.32, 1.55, 2.15);
  let violet  = vec3<f32>(0.82, 0.32, 1.95);
  let goldSpark = vec3<f32>(2.05, 1.58, 0.58);
  var col = mix(violet, cyanHot, 0.45 + 0.55 * outerRim) * (outerRim * 1.45 + innerRim * 0.95 + core * 0.55);
  col = col + goldSpark * chev * 0.85;
  let mask = 1.0 - smoothstep(0.84, 1.0, r);
  let alpha = clamp((outerRim + innerRim * 0.75 + core * 0.45 + chev * 0.6) * mask, 0.0, 0.95);
  return vec4<f32>(col * alpha, alpha);
}`);

  return {
    glsl: { vertex: VARYING_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: VARYING_WGSL, fragment: fragmentWgsl },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double"
  };
}

/**
 * Paired GLSL + WGSL volumetric sentry scan laser cone projecting cleanly along each sentry's heading
 * so players immediately read sentry sightlines & chase vectors.
 */
export function dualSentryScanLaserSpec(color: readonly [number, number, number] = [1, 0.28, 0.36]): CustomMaterialSpec {
  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  // vUv.y = 0 at sentry nose, 1 at far tip of scan cone; vUv.x = 0.5 centerline
  float d = clamp(vUv.y, 0.0, 1.0);
  float halfWidth = 0.08 + d * 0.40;
  float dx = abs(vUv.x - 0.5);
  float inCone = 1.0 - smoothstep(halfWidth * 0.55, halfWidth, dx);
  float edgeLine = exp(-pow((dx - halfWidth * 0.84) * 32.0, 2.0)) * smoothstep(0.04, 0.14, d);
  float centerBeam = exp(-pow(dx * 24.0, 2.0)) * (1.0 - d * 0.45);

  // Sweeping radar scanline travelling forward from the sentry
  float sweepPos = fract(uTime * 1.45);
  float scanBar = exp(-pow((d - sweepPos) * 14.0, 2.0)) * inCone;
  float axialFade = smoothstep(0.0, 0.10, d) * pow(max(1.0 - d, 0.0001), 1.35);

  vec3 col = uScanColor * (0.42 * inCone + 1.05 * edgeLine + 0.95 * centerBeam + 1.35 * scanBar);
  float alpha = clamp((inCone * 0.30 + edgeLine * 0.65 + centerBeam * 0.45 + scanBar * 0.60) * axialFade * uIntensity, 0.0, 0.85);
  outColor = vec4(col * alpha, alpha);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let d = clamp(vUv.y, 0.0, 1.0);
  let halfWidth = 0.08 + d * 0.40;
  let dx = abs(vUv.x - 0.5);
  let inCone = 1.0 - smoothstep(halfWidth * 0.55, halfWidth, dx);
  let edgeLine = exp(-a3dPow((dx - halfWidth * 0.84) * 32.0, 2.0)) * smoothstep(0.04, 0.14, d);
  let centerBeam = exp(-a3dPow(dx * 24.0, 2.0)) * (1.0 - d * 0.45);

  let sweepPos = fract(aura.u_time * 1.45);
  let scanBar = exp(-a3dPow((d - sweepPos) * 14.0, 2.0)) * inCone;
  let axialFade = smoothstep(0.0, 0.10, d) * a3dPow(max(1.0 - d, 0.0001), 1.35);

  let col = aura.u_uScanColor * (0.42 * inCone + 1.05 * edgeLine + 0.95 * centerBeam + 1.35 * scanBar);
  let alpha = clamp((inCone * 0.30 + edgeLine * 0.65 + centerBeam * 0.45 + scanBar * 0.60) * axialFade * aura.u_uIntensity, 0.0, 0.85);
  return vec4<f32>(col * alpha, alpha);
}`);

  return {
    glsl: { vertex: VARYING_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: VARYING_WGSL, fragment: fragmentWgsl },
    uniforms: {
      uScanColor: { type: "color3", value: [...color] },
      uIntensity: { type: "f32", value: 0.62 }
    },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double"
  };
}

/**
 * Paired GLSL + WGSL pixel-crisp diamond shard pickup burst:
 * razor-sharp 8-point geometric glint + expanding hairline ring + radiating micro-diamond shards.
 */
export function dualShardBurstSpec(): CustomMaterialSpec {
  const fragmentGlsl = /* glsl */ `
in vec3 vNormal;
in vec3 vWorld;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float a = atan(p.y, p.x);
  float t = clamp(uProgress, 0.0, 1.0);
  float env = (1.0 - t) * (1.0 - t);

  // Pixel-crisp expanding hairline diamond ring (L1 Manhattan norm for geometric shard feel)
  float l1 = abs(p.x) + abs(p.y);
  float ringR = 0.22 + t * 0.88;
  float diamondRing = exp(-pow((l1 - ringR) * 26.0, 2.0));

  // Crisp 8-point radiating shard needles
  float star8 = pow(max(abs(cos(a * 4.0)), 0.0001), 22.0);
  float shardHead = exp(-pow((r - (0.14 + t * 0.78)) * 18.0, 2.0));
  float centerGlint = exp(-l1 * 9.0) * (1.0 - smoothstep(0.0, 0.45, t));

  vec3 col = mix(uTint * 1.45, vec3(2.2, 2.15, 1.95), clamp(centerGlint + shardHead * 0.65, 0.0, 1.0));
  float mask = 1.0 - smoothstep(0.88, 1.0, r);
  float alpha = clamp((diamondRing * 1.15 + star8 * shardHead * 1.65 + centerGlint * 1.2) * env * mask, 0.0, 1.0);
  outColor = vec4(col * alpha, alpha);
}`;

  const fragmentWgsl = wgslStage([WGSL_MATH], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vNormal: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vUv: vec2<f32>
) -> @location(0) vec4<f32> {
  let _n = vNormal;
  let _w = vWorld;
  let p = vUv * 2.0 - vec2<f32>(1.0);
  let r = length(p);
  let a = atan2(p.y, p.x);
  let t = clamp(aura.u_uProgress, 0.0, 1.0);
  let env = (1.0 - t) * (1.0 - t);

  let l1 = abs(p.x) + abs(p.y);
  let ringR = 0.22 + t * 0.88;
  let diamondRing = exp(-a3dPow((l1 - ringR) * 26.0, 2.0));

  let star8 = a3dPow(max(abs(cos(a * 4.0)), 0.0001), 22.0);
  let shardHead = exp(-a3dPow((r - (0.14 + t * 0.78)) * 18.0, 2.0));
  let centerGlint = exp(-l1 * 9.0) * (1.0 - smoothstep(0.0, 0.45, t));

  let col = mix(aura.u_uTint * 1.45, vec3<f32>(2.2, 2.15, 1.95), clamp(centerGlint + shardHead * 0.65, 0.0, 1.0));
  let mask = 1.0 - smoothstep(0.88, 1.0, r);
  let alpha = clamp((diamondRing * 1.15 + star8 * shardHead * 1.65 + centerGlint * 1.2) * env * mask, 0.0, 1.0);
  return vec4<f32>(col * alpha, alpha);
}`);

  return {
    glsl: { vertex: VARYING_GLSL, fragment: fragmentGlsl },
    wgsl: { vertex: VARYING_WGSL, fragment: fragmentWgsl },
    uniforms: {
      uProgress: { type: "f32", value: 1 },
      uTint: { type: "color3", value: [1, 0.9, 0.48] }
    },
    transparent: true,
    depthWrite: false,
    blending: "additive",
    side: "double"
  };
}

/** Exported for automated GLSL + WGSL twin verification across all Glint Courier custom programs. */
export function allCourierShaderSpecs(): readonly { readonly name: string; readonly spec: CustomMaterialSpec }[] {
  return [
    { name: "courier-circuit-bus", spec: dualCircuitBusSpec() },
    { name: "courier-silicon-pcb-floor", spec: dualSiliconPcbFloorSpec() },
    { name: "courier-warp-portal", spec: dualWarpPortalSpec() },
    { name: "courier-sentry-scan-laser", spec: dualSentryScanLaserSpec() },
    { name: "courier-shard-burst", spec: dualShardBurstSpec() }
  ];
}
