import { material, texture, type AuraMaterialSpec, type AuraTextureRef } from "@aura3d/engine";

// Paired GLSL ES 3.00 + WebGPU WGSL shaders for the Relay Workcell digital twin:
// 1. Tangent-space ray-box parallax depth-mapped ISO-5 cleanroom laboratory bay behind glazed partition.
// 2. Instanced corrugated black EPDM robotic umbilical conduit dress-pack hose.

const WGSL_PROJECTION = /* wgsl */ `
override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
`;

// ---------------------------------------------------------------------------
// 1. Parallax Depth-Mapped Cleanroom Laboratory Bay Behind Glazed Partition
// ---------------------------------------------------------------------------

const CLEANROOM_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const CLEANROOM_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_PROJECTION}
struct CleanroomOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> CleanroomOut {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: CleanroomOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const CLEANROOM_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_ssr>
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
out vec4 outColor;

float crSoftBox(vec2 p, vec2 lo, vec2 hi, float blur) {
  vec2 a = smoothstep(lo - vec2(blur), lo + vec2(blur), p);
  vec2 b = 1.0 - smoothstep(hi - vec2(blur), hi + vec2(blur), p);
  return a.x * a.y * b.x * b.y;
}

float crHash21(vec2 p) {
  vec2 q = fract(p * vec2(127.1, 311.7));
  q += dot(q, q.yx + 33.33);
  return fract((q.x + q.y) * q.x);
}

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Continuous cleanroom laboratory coordinates shared across all 5 glazed bays:
  // x spans [-3.2, +3.6] (6.8 m corridor width), y spans [-0.15, 2.30] (2.45 m height), depth = 3.2 m.
  vec2 roomOrigin = vec2(-3.2, -0.15);
  vec2 roomSpan = vec2(6.8, 2.45);
  float roomDepth = max(cleanroomParams.x, 1.0);

  vec2 winPos = clamp((vWorldPos.xy - roomOrigin) / roomSpan, vec2(0.001), vec2(0.999));

  // Ray entering the cleanroom bay behind the -Z partition (glass faces +Z).
  vec3 rayWorld = -V;
  float rz = max(-rayWorld.z, 0.14);
  vec3 rayDir = vec3(rayWorld.x / roomSpan.x, rayWorld.y / roomSpan.y, rz / roomDepth);

  float tBack = 1.0 / rayDir.z;
  float tX = abs(rayDir.x) < 1e-5 ? 1e6 : ((rayDir.x > 0.0 ? 1.0 : 0.0) - winPos.x) / rayDir.x;
  float tY = abs(rayDir.y) < 1e-5 ? 1e6 : ((rayDir.y > 0.0 ? 1.0 : 0.0) - winPos.y) / rayDir.y;
  float tWall = min(tBack, min(tX, tY));

  vec3 hit = vec3(
    clamp(winPos.x + rayDir.x * tWall, 0.0, 1.0),
    clamp(winPos.y + rayDir.y * tWall, 0.0, 1.0),
    clamp(rayDir.z * tWall, 0.0, 1.0)
  );
  // World-scale cleanroom interior coordinates for crisp realistic equipment proportions.
  vec3 labPos = vec3(hit.x * roomSpan.x + roomOrigin.x, hit.y * roomSpan.y + roomOrigin.y, hit.z * roomDepth);

  // Depth-of-field optical softness through laminated architectural cleanroom glazing.
  float blur = 0.012 + hit.z * 0.018;
  vec3 labColor = vec3(0.24, 0.34, 0.35);

  if (tWall == tY) {
    if (rayDir.y > 0.0) {
      // ISO-5 cleanroom coffered HEPA ceiling with recessed linear cool-daylight LED light strips.
      vec2 tile = fract(vec2(labPos.x * 0.85, labPos.z * 0.85));
      float gridSeam = 1.0 - smoothstep(0.0, 0.035, min(tile.x, 1.0 - tile.x))
        * smoothstep(0.0, 0.035, min(tile.y, 1.0 - tile.y));
      float stripCol = fract((labPos.x + 3.2) / 1.70);
      float ledStrip = smoothstep(0.36, 0.43, stripCol) * (1.0 - smoothstep(0.57, 0.64, stripCol))
        * smoothstep(0.22, 0.42, labPos.z) * (1.0 - smoothstep(2.65, 2.95, labPos.z));
      vec3 ceilBase = mix(vec3(0.34, 0.44, 0.45), vec3(0.21, 0.29, 0.31), gridSeam * 0.55);
      // Calibrated luminous LED strips stay cleanly below bloom threshold (zero glare bleed!).
      labColor = mix(ceilBase, vec3(0.78, 0.90, 0.89), ledStrip * 0.92);
    } else {
      // Satin anti-static ESD cleanroom epoxy floor with soft reflected overhead LED strip sheen.
      float stripCol = fract((labPos.x + 3.2) / 1.70);
      float floorStripRefl = smoothstep(0.26, 0.46, stripCol) * (1.0 - smoothstep(0.54, 0.74, stripCol));
      float floorTile = 1.0 - smoothstep(0.0, 0.03, min(fract(labPos.x * 0.8), 1.0 - fract(labPos.x * 0.8)));
      labColor = vec3(0.16, 0.23, 0.24) * (1.0 - floorTile * 0.14)
        + vec3(0.18, 0.26, 0.27) * floorStripRefl * (0.45 + 0.55 * (1.0 - hit.z));
    }
  } else if (tWall == tX) {
    // Cleanroom side partitions with anodized dado rail and recessed vertical return-air vents.
    float dado = smoothstep(0.84, 0.90, labPos.y);
    float rail = 1.0 - smoothstep(0.015, 0.045, abs(labPos.y - 0.87));
    float vent = crSoftBox(vec2(fract(labPos.z * 0.6), labPos.y), vec2(0.32, 0.08), vec2(0.68, 0.52), 0.03);
    labColor = mix(vec3(0.20, 0.29, 0.30), vec3(0.36, 0.46, 0.47), dado);
    labColor = mix(labColor, vec3(0.11, 0.16, 0.18), max(rail * 0.8, vent * 0.55));
  } else {
    // Cleanroom back wall: modular architectural wall panels, stainless datum rail,
    // recessed telemetry monitor consoles, and frosted cleanroom airlock vestibule.
    float panelX = fract((labPos.x + 3.2) / 1.15);
    float seam = 1.0 - smoothstep(0.0, 0.025, min(panelX, 1.0 - panelX));
    float dado = smoothstep(0.82, 0.88, labPos.y);
    float rail = 1.0 - smoothstep(0.018, 0.048, abs(labPos.y - 0.85));
    float topBand = smoothstep(1.92, 2.02, labPos.y);

    vec3 wall = mix(vec3(0.22, 0.31, 0.32), vec3(0.37, 0.47, 0.48), dado);
    wall = mix(wall, vec3(0.24, 0.33, 0.34), topBand * 0.55);
    wall *= (1.0 - seam * 0.18);
    wall = mix(wall, vec3(0.12, 0.18, 0.20), rail * 0.78);

    // Wall-mounted metrology telemetry screens (left & right bays) showing calm cyan/emerald traces.
    float scrL = crSoftBox(labPos.xy, vec2(-2.25, 1.08), vec2(-1.05, 1.66), blur);
    float scrR = crSoftBox(labPos.xy, vec2(1.15, 1.08), vec2(2.35, 1.66), blur);
    float scrMask = max(scrL, scrR);
    float waveY = 1.36 + 0.08 * sin(labPos.x * 9.0 + uTime * 0.8) * cos(labPos.x * 3.5);
    float trace = (1.0 - smoothstep(0.012, 0.038, abs(labPos.y - waveY))) * scrMask;
    float barRow = step(0.45, fract(labPos.x * 6.0)) * crSoftBox(labPos.xy, vec2(-2.20, 1.13), vec2(2.30, 1.22), 0.015) * scrMask;
    vec3 scrRgb = vec3(0.04, 0.08, 0.10) + vec3(0.18, 0.62, 0.58) * trace + vec3(0.16, 0.48, 0.52) * barRow * 0.65;
    wall = mix(wall, scrRgb, scrMask * 0.88);

    // Cleanroom airlock vestibule frame behind center-right bay.
    float doorFrame = crSoftBox(labPos.xy, vec2(-0.48, -0.10), vec2(0.54, 1.98), blur * 0.8);
    float doorGlass = crSoftBox(labPos.xy, vec2(-0.34, 0.86), vec2(0.40, 1.82), blur);
    wall = mix(wall, vec3(0.15, 0.22, 0.24), doorFrame * 0.52);
    wall = mix(wall, vec3(0.32, 0.44, 0.45), doorGlass * 0.65);

    labColor = wall;
  }

  // Soft architectural depth attenuation & upper ceiling bounce inside the cleanroom bay.
  float depthAo = mix(1.0, 0.68, hit.z) * (0.82 + 0.28 * hit.y);
  labColor *= depthAo;

  // Mid-depth cleanroom instrumentation racks & laminar-flow metrology benches (z = 1.48 m).
  float zMidNorm = 0.46;
  float tMid = zMidNorm / rayDir.z;
  if (tMid < tWall) {
    vec2 midPos = (winPos + rayDir.xy * tMid) * roomSpan + roomOrigin;
    if (midPos.x >= roomOrigin.x && midPos.x <= roomOrigin.x + roomSpan.x
      && midPos.y >= roomOrigin.y && midPos.y <= roomOrigin.y + roomSpan.y) {
      float mBlur = 0.022;
      // Left 19-inch instrumentation server rack tower
      float rackL = crSoftBox(midPos, vec2(-2.65, -0.10), vec2(-1.82, 1.72), mBlur);
      // Right 19-inch metrology controller rack tower
      float rackR = crSoftBox(midPos, vec2(1.92, -0.10), vec2(2.74, 1.72), mBlur);
      // Center-left & center-right optical metrology workbenches + laminar-flow uprights
      float benchL = crSoftBox(midPos, vec2(-1.52, -0.10), vec2(-0.42, 0.72), mBlur);
      float benchR = crSoftBox(midPos, vec2(0.55, -0.10), vec2(1.62, 0.72), mBlur);
      float scopeL = crSoftBox(midPos, vec2(-1.25, 0.72), vec2(-0.72, 1.06), mBlur);
      float hoodUprightL = crSoftBox(midPos, vec2(-1.50, 0.72), vec2(-1.42, 1.88), mBlur * 0.7);
      float hoodUprightR = crSoftBox(midPos, vec2(1.54, 0.72), vec2(1.62, 1.88), mBlur * 0.7);
      float hoodHeader = crSoftBox(midPos, vec2(-1.52, 1.78), vec2(1.64, 1.94), mBlur);

      float equipMask = clamp(max(max(max(rackL, rackR), max(benchL, benchR)),
        max(max(scopeL, hoodHeader), max(hoodUprightL, hoodUprightR))), 0.0, 1.0);

      // Rack unit horizontal slots & subtle front-panel LED indicators.
      float uSlot = smoothstep(0.30, 0.55, fract(midPos.y * 8.5));
      vec3 equipColor = mix(vec3(0.08, 0.125, 0.14), vec3(0.16, 0.23, 0.25), uSlot * 0.55 + smoothstep(0.65, 1.8, midPos.y) * 0.35);

      float ledCellY = floor(midPos.y * 7.0);
      float ledX = max(
        crSoftBox(vec2(midPos.x, fract(midPos.y * 7.0)), vec2(-2.02, 0.42), vec2(-1.92, 0.56), 0.014) * rackL,
        crSoftBox(vec2(midPos.x, fract(midPos.y * 7.0)), vec2(2.04, 0.42), vec2(2.14, 0.56), 0.014) * rackR
      );
      float ledActive = step(0.45, crHash21(vec2(ledCellY, floor(midPos.x + 4.0))));
      float isAmber = step(0.76, crHash21(vec2(ledCellY * 1.9, 5.3)));
      vec3 ledColor = mix(vec3(0.15, 0.82, 0.58), vec3(0.95, 0.66, 0.22), isAmber);
      equipColor += ledColor * ledX * ledActive * 0.72;

      labColor = mix(labColor, equipColor, equipMask * 0.86);
    }
  }

  // Outer laminated architectural sea-glass absorption tint (subtle optical tint, NOT solid flat teal!).
  vec3 tintedInterior = labColor * mix(vec3(1.0), glassTint, cleanroomParams.y);

  // Clean architectural frosted horizontal privacy band at y = 0.66 m (replaces clunky opaque box).
  float frostBand = 1.0 - smoothstep(0.008, 0.022, abs(vWorldPos.y - 0.66));
  float microFrost = 0.94 + 0.06 * crHash21(floor(vWorldPos.xy * 180.0));
  tintedInterior = mix(tintedInterior, vec3(0.46, 0.58, 0.58) * microFrost, frostBand * 0.48);

  // Physically-based outer glass Fresnel reflection (IOR 1.52 -> F0 = 0.0426), calibrated strictly below bloom!
  float ndotv = clamp(dot(N, V), 0.0, 1.0);
  float fresnel = 0.0426 + (1.0 - 0.0426) * pow(max(1.0 - ndotv, 1e-5), 5.0);
  vec3 R = reflect(-V, N);
  vec3 workcellRefl = mix(vec3(0.14, 0.21, 0.23), vec3(0.44, 0.54, 0.55), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 Lsoft = normalize(vec3(-2.2, 3.8, 2.6));
  float softSpec = pow(max(dot(R, Lsoft), 0.0), 42.0) * 0.22;

  vec3 finalRgb = mix(tintedInterior, workcellRefl, clamp(fresnel * 1.45, 0.04, 0.42))
    + vec3(0.75, 0.86, 0.85) * softSpec * (0.35 + fresnel);

  // Subtle vertical bezel vignette near each glass pane edge where it seats into the steel mullions.
  float edgeShadow = smoothstep(0.0, 0.045, min(vUv.x, 1.0 - vUv.x)) * smoothstep(0.0, 0.045, min(vUv.y, 1.0 - vUv.y));
  finalRgb *= mix(0.72, 1.0, edgeShadow);

  a3dWriteSsrMaterial(N, vWorldPos, 0.18, 0.04, vec3(0.0426));
  outColor = vec4(max(finalRgb, vec3(0.0)), 1.0);
}
`;

const CLEANROOM_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_ssr>
struct CleanroomOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};

fn crSoftBox(p: vec2<f32>, lo: vec2<f32>, hi: vec2<f32>, blur: f32) -> f32 {
  let b = vec2<f32>(blur);
  let a = smoothstep(lo - b, lo + b, p);
  let c = vec2<f32>(1.0) - smoothstep(hi - b, hi + b, p);
  return a.x * a.y * c.x * c.y;
}

fn crHash21(p: vec2<f32>) -> f32 {
  var q = fract(p * vec2<f32>(127.1, 311.7));
  q = q + vec2<f32>(dot(q, q.yx + vec2<f32>(33.33)));
  return fract((q.x + q.y) * q.x);
}

@fragment fn fs_main(input: CleanroomOut) -> @location(0) vec4<f32> {
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);

  let roomOrigin = vec2<f32>(-3.2, -0.15);
  let roomSpan = vec2<f32>(6.8, 2.45);
  let roomDepth = max(aura.u_cleanroomParams.x, 1.0);

  let winPos = clamp((input.vWorldPos.xy - roomOrigin) / roomSpan, vec2<f32>(0.001), vec2<f32>(0.999));

  let rayWorld = -V;
  let rz = max(-rayWorld.z, 0.14);
  let rayDir = vec3<f32>(rayWorld.x / roomSpan.x, rayWorld.y / roomSpan.y, rz / roomDepth);

  let tBack = 1.0 / rayDir.z;
  let rx = select(rayDir.x, 1e-5, abs(rayDir.x) < 1e-5);
  let ry = select(rayDir.y, 1e-5, abs(rayDir.y) < 1e-5);
  let tXRaw = (select(0.0, 1.0, rayDir.x > 0.0) - winPos.x) / rx;
  let tYRaw = (select(0.0, 1.0, rayDir.y > 0.0) - winPos.y) / ry;
  let tX = select(tXRaw, 1e6, abs(rayDir.x) < 1e-5);
  let tY = select(tYRaw, 1e6, abs(rayDir.y) < 1e-5);
  let tWall = min(tBack, min(tX, tY));

  let hit = vec3<f32>(
    clamp(winPos.x + rayDir.x * tWall, 0.0, 1.0),
    clamp(winPos.y + rayDir.y * tWall, 0.0, 1.0),
    clamp(rayDir.z * tWall, 0.0, 1.0)
  );
  let labPos = vec3<f32>(hit.x * roomSpan.x + roomOrigin.x, hit.y * roomSpan.y + roomOrigin.y, hit.z * roomDepth);

  let blur = 0.012 + hit.z * 0.018;
  var labColor = vec3<f32>(0.24, 0.34, 0.35);

  if (tWall == tY) {
    if (rayDir.y > 0.0) {
      let tile = fract(vec2<f32>(labPos.x * 0.85, labPos.z * 0.85));
      let gridSeam = 1.0 - smoothstep(0.0, 0.035, min(tile.x, 1.0 - tile.x))
        * smoothstep(0.0, 0.035, min(tile.y, 1.0 - tile.y));
      let stripCol = fract((labPos.x + 3.2) / 1.70);
      let ledStrip = smoothstep(0.36, 0.43, stripCol) * (1.0 - smoothstep(0.57, 0.64, stripCol))
        * smoothstep(0.22, 0.42, labPos.z) * (1.0 - smoothstep(2.65, 2.95, labPos.z));
      let ceilBase = mix(vec3<f32>(0.34, 0.44, 0.45), vec3<f32>(0.21, 0.29, 0.31), gridSeam * 0.55);
      labColor = mix(ceilBase, vec3<f32>(0.78, 0.90, 0.89), ledStrip * 0.92);
    } else {
      let stripCol = fract((labPos.x + 3.2) / 1.70);
      let floorStripRefl = smoothstep(0.26, 0.46, stripCol) * (1.0 - smoothstep(0.54, 0.74, stripCol));
      let floorTile = 1.0 - smoothstep(0.0, 0.03, min(fract(labPos.x * 0.8), 1.0 - fract(labPos.x * 0.8)));
      labColor = vec3<f32>(0.16, 0.23, 0.24) * (1.0 - floorTile * 0.14)
        + vec3<f32>(0.18, 0.26, 0.27) * floorStripRefl * (0.45 + 0.55 * (1.0 - hit.z));
    }
  } else if (tWall == tX) {
    let dado = smoothstep(0.84, 0.90, labPos.y);
    let rail = 1.0 - smoothstep(0.015, 0.045, abs(labPos.y - 0.87));
    let vent = crSoftBox(vec2<f32>(fract(labPos.z * 0.6), labPos.y), vec2<f32>(0.32, 0.08), vec2<f32>(0.68, 0.52), 0.03);
    labColor = mix(vec3<f32>(0.20, 0.29, 0.30), vec3<f32>(0.36, 0.46, 0.47), dado);
    labColor = mix(labColor, vec3<f32>(0.11, 0.16, 0.18), max(rail * 0.8, vent * 0.55));
  } else {
    let panelX = fract((labPos.x + 3.2) / 1.15);
    let seam = 1.0 - smoothstep(0.0, 0.025, min(panelX, 1.0 - panelX));
    let dado = smoothstep(0.82, 0.88, labPos.y);
    let rail = 1.0 - smoothstep(0.018, 0.048, abs(labPos.y - 0.85));
    let topBand = smoothstep(1.92, 2.02, labPos.y);

    var wall = mix(vec3<f32>(0.22, 0.31, 0.32), vec3<f32>(0.37, 0.47, 0.48), dado);
    wall = mix(wall, vec3<f32>(0.24, 0.33, 0.34), topBand * 0.55);
    wall = wall * (1.0 - seam * 0.18);
    wall = mix(wall, vec3<f32>(0.12, 0.18, 0.20), rail * 0.78);

    let scrL = crSoftBox(labPos.xy, vec2<f32>(-2.25, 1.08), vec2<f32>(-1.05, 1.66), blur);
    let scrR = crSoftBox(labPos.xy, vec2<f32>(1.15, 1.08), vec2<f32>(2.35, 1.66), blur);
    let scrMask = max(scrL, scrR);
    let waveY = 1.36 + 0.08 * sin(labPos.x * 9.0 + aura.u_time * 0.8) * cos(labPos.x * 3.5);
    let trace = (1.0 - smoothstep(0.012, 0.038, abs(labPos.y - waveY))) * scrMask;
    let barRow = step(0.45, fract(labPos.x * 6.0)) * crSoftBox(labPos.xy, vec2<f32>(-2.20, 1.13), vec2<f32>(2.30, 1.22), 0.015) * scrMask;
    let scrRgb = vec3<f32>(0.04, 0.08, 0.10) + vec3<f32>(0.18, 0.62, 0.58) * trace + vec3<f32>(0.16, 0.48, 0.52) * barRow * 0.65;
    wall = mix(wall, scrRgb, scrMask * 0.88);

    let doorFrame = crSoftBox(labPos.xy, vec2<f32>(-0.48, -0.10), vec2<f32>(0.54, 1.98), blur * 0.8);
    let doorGlass = crSoftBox(labPos.xy, vec2<f32>(-0.34, 0.86), vec2<f32>(0.40, 1.82), blur);
    wall = mix(wall, vec3<f32>(0.15, 0.22, 0.24), doorFrame * 0.52);
    wall = mix(wall, vec3<f32>(0.32, 0.44, 0.45), doorGlass * 0.65);

    labColor = wall;
  }

  let depthAo = mix(1.0, 0.68, hit.z) * (0.82 + 0.28 * hit.y);
  labColor = labColor * depthAo;

  let zMidNorm = 0.46;
  let tMid = zMidNorm / rayDir.z;
  if (tMid < tWall) {
    let midPos = (winPos + rayDir.xy * tMid) * roomSpan + roomOrigin;
    if (midPos.x >= roomOrigin.x && midPos.x <= roomOrigin.x + roomSpan.x
      && midPos.y >= roomOrigin.y && midPos.y <= roomOrigin.y + roomSpan.y) {
      let mBlur = 0.022;
      let rackL = crSoftBox(midPos, vec2<f32>(-2.65, -0.10), vec2<f32>(-1.82, 1.72), mBlur);
      let rackR = crSoftBox(midPos, vec2<f32>(1.92, -0.10), vec2<f32>(2.74, 1.72), mBlur);
      let benchL = crSoftBox(midPos, vec2<f32>(-1.52, -0.10), vec2<f32>(-0.42, 0.72), mBlur);
      let benchR = crSoftBox(midPos, vec2<f32>(0.55, -0.10), vec2<f32>(1.62, 0.72), mBlur);
      let scopeL = crSoftBox(midPos, vec2<f32>(-1.25, 0.72), vec2<f32>(-0.72, 1.06), mBlur);
      let hoodUprightL = crSoftBox(midPos, vec2<f32>(-1.50, 0.72), vec2<f32>(-1.42, 1.88), mBlur * 0.7);
      let hoodUprightR = crSoftBox(midPos, vec2<f32>(1.54, 0.72), vec2<f32>(1.62, 1.88), mBlur * 0.7);
      let hoodHeader = crSoftBox(midPos, vec2<f32>(-1.52, 1.78), vec2<f32>(1.64, 1.94), mBlur);

      let equipMask = clamp(max(max(max(rackL, rackR), max(benchL, benchR)),
        max(max(scopeL, hoodHeader), max(hoodUprightL, hoodUprightR))), 0.0, 1.0);

      let uSlot = smoothstep(0.30, 0.55, fract(midPos.y * 8.5));
      var equipColor = mix(vec3<f32>(0.08, 0.125, 0.14), vec3<f32>(0.16, 0.23, 0.25), uSlot * 0.55 + smoothstep(0.65, 1.8, midPos.y) * 0.35);

      let ledCellY = floor(midPos.y * 7.0);
      let ledX = max(
        crSoftBox(vec2<f32>(midPos.x, fract(midPos.y * 7.0)), vec2<f32>(-2.02, 0.42), vec2<f32>(-1.92, 0.56), 0.014) * rackL,
        crSoftBox(vec2<f32>(midPos.x, fract(midPos.y * 7.0)), vec2<f32>(2.04, 0.42), vec2<f32>(2.14, 0.56), 0.014) * rackR
      );
      let ledActive = step(0.45, crHash21(vec2<f32>(ledCellY, floor(midPos.x + 4.0))));
      let isAmber = step(0.76, crHash21(vec2<f32>(ledCellY * 1.9, 5.3)));
      let ledColor = mix(vec3<f32>(0.15, 0.82, 0.58), vec3<f32>(0.95, 0.66, 0.22), isAmber);
      equipColor = equipColor + ledColor * ledX * ledActive * 0.72;

      labColor = mix(labColor, equipColor, equipMask * 0.86);
    }
  }

  var tintedInterior = labColor * mix(vec3<f32>(1.0), aura.u_glassTint, aura.u_cleanroomParams.y);

  let frostBand = 1.0 - smoothstep(0.008, 0.022, abs(input.vWorldPos.y - 0.66));
  let microFrost = 0.94 + 0.06 * crHash21(floor(input.vWorldPos.xy * 180.0));
  tintedInterior = mix(tintedInterior, vec3<f32>(0.46, 0.58, 0.58) * microFrost, frostBand * 0.48);

  let ndotv = clamp(dot(N, V), 0.0, 1.0);
  let fresnel = 0.0426 + (1.0 - 0.0426) * pow(max(1.0 - ndotv, 1e-5), 5.0);
  let R = reflect(-V, N);
  let workcellRefl = mix(vec3<f32>(0.14, 0.21, 0.23), vec3<f32>(0.44, 0.54, 0.55), clamp(R.y * 0.5 + 0.5, 0.0, 1.0));
  let Lsoft = normalize(vec3<f32>(-2.2, 3.8, 2.6));
  let softSpec = pow(max(dot(R, Lsoft), 1e-5), 42.0) * 0.22;

  var finalRgb = mix(tintedInterior, workcellRefl, clamp(fresnel * 1.45, 0.04, 0.42))
    + vec3<f32>(0.75, 0.86, 0.85) * softSpec * (0.35 + fresnel);

  let edgeShadow = smoothstep(0.0, 0.045, min(input.vUv.x, 1.0 - input.vUv.x))
    * smoothstep(0.0, 0.045, min(input.vUv.y, 1.0 - input.vUv.y));
  finalRgb = finalRgb * mix(0.72, 1.0, edgeShadow);

  a3dWriteSsrMaterialPbr(N, input.vWorldPos, 0.18, 0.04, vec3<f32>(0.0426));
  return vec4<f32>(max(finalRgb, vec3<f32>(0.0)), 1.0);
}
`;

export function createCleanroomPartitionMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: CLEANROOM_VERTEX_GLSL, fragment: CLEANROOM_FRAGMENT_GLSL },
    wgsl: { vertex: CLEANROOM_VERTEX_WGSL, fragment: CLEANROOM_FRAGMENT_WGSL },
    uniforms: {
      // Cool architectural laminated glass subtle tint (allows full cleanroom interior readability).
      glassTint: { type: "vec3", value: [0.64, 0.90, 0.89] },
      // [roomDepthMeters, tintMixStrength, reserved, reserved]
      cleanroomParams: { type: "vec4", value: [3.2, 0.48, 0.0, 0.0] }
    }
  });
}

// ---------------------------------------------------------------------------
// 2. Instanced Corrugated Black Robotic Umbilical Conduit (Dual GLSL + WGSL)
// ---------------------------------------------------------------------------

const CONDUIT_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vTangent;
out vec2 vUv;
void main() {
  mat4 inst = instanceMatrix;
  vec3 s = max(vec3(length(inst[0].xyz), length(inst[1].xyz), length(inst[2].xyz)), vec3(1e-4));
  vec4 world = modelMatrix * inst * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vec3 localN = inst[0].xyz * (normal.x / s.x) + inst[1].xyz * (normal.y / s.y) + inst[2].xyz * (normal.z / s.z);
  vWorldNormal = normalize(mat3(modelMatrix) * localN);
  vTangent = normalize(mat3(modelMatrix) * (inst[1].xyz / s.y));
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const CONDUIT_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_PROJECTION}
struct ConduitOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vTangent: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> ConduitOut {
  let inst = mat4x4<f32>(a_instanceMatrix0, a_instanceMatrix1, a_instanceMatrix2, a_instanceMatrix3);
  let s = max(vec3<f32>(length(a_instanceMatrix0.xyz), length(a_instanceMatrix1.xyz), length(a_instanceMatrix2.xyz)), vec3<f32>(1e-4));
  let world = aura.u_modelMatrix * inst * vec4<f32>(a_position, 1.0);
  let localN = a_instanceMatrix0.xyz * (a_normal.x / s.x)
    + a_instanceMatrix1.xyz * (a_normal.y / s.y)
    + a_instanceMatrix2.xyz * (a_normal.z / s.z);
  var out: ConduitOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_modelMatrix * vec4<f32>(localN, 0.0)).xyz);
  out.vTangent = normalize((aura.u_modelMatrix * vec4<f32>(a_instanceMatrix1.xyz / s.y, 0.0)).xyz);
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const CONDUIT_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_ssr>
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vTangent;
in vec2 vUv;
out vec4 outColor;

void main() {
  vec3 N0 = normalize(vWorldNormal);
  vec3 T = normalize(vTangent);
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Corrugated industrial polyamide conduit bellows ribs along each segment.
  float phase = vUv.y * conduitParams.x * 6.2831853;
  float ribCrest = 0.5 + 0.5 * sin(phase);
  float ribSlope = cos(phase) * 0.42;
  vec3 N = normalize(N0 + T * ribSlope);

  // Subtle high-flex signal-orange tracer stripe along one flank of the black conduit.
  float stripe = 1.0 - smoothstep(0.025, 0.055, abs(vUv.x - 0.25));
  vec3 baseCol = mix(conduitBase, conduitStripe, stripe * 0.65) * mix(0.68, 1.08, ribCrest);

  // Matches Relay Workcell lighting: warm high-left softbox + cool cyan window rim + tooling fill.
  vec3 Lkey = normalize(vec3(-2.2, 3.8, 2.6));
  vec3 Lrim = normalize(vec3(1.7, 2.0, -2.0));
  vec3 Lfill = normalize(vec3(1.0, 1.6, 1.5));

  float ndlKey = max(dot(N, Lkey), 0.0);
  float ndlRim = max(dot(N, Lrim), 0.0);
  float ndlFill = max(dot(N, Lfill), 0.0);

  vec3 Hkey = normalize(Lkey + V);
  vec3 Hrim = normalize(Lrim + V);
  float rough = mix(0.46, 0.26, ribCrest);
  float specPow = mix(22.0, 76.0, ribCrest);
  float specKey = pow(max(dot(N, Hkey), 0.0), specPow) * 0.55;
  float specRim = pow(max(dot(N, Hrim), 0.0), specPow * 0.85) * 0.45;
  float fresnel = 0.04 + 0.96 * pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-5), 5.0);

  vec3 hemi = mix(vec3(0.08, 0.11, 0.12), vec3(0.28, 0.34, 0.35), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 diffuse = baseCol * (hemi + vec3(1.15, 1.06, 0.92) * ndlKey + vec3(0.55, 0.90, 0.88) * ndlRim * 0.72 + vec3(0.70, 0.76, 0.76) * ndlFill * 0.45);
  vec3 spec = (vec3(1.0, 0.96, 0.90) * specKey + vec3(0.68, 0.96, 0.94) * specRim) * (0.28 + fresnel * 1.15);

  vec3 col = diffuse + spec;
  a3dWriteSsrMaterial(N, vWorldPos, rough, 0.08, vec3(0.045));
  outColor = vec4(max(col, vec3(0.0)), 1.0);
}
`;

const CONDUIT_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
#include <a3d_ssr>
struct ConduitOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vTangent: vec3<f32>,
  @location(3) vUv: vec2<f32>,
};

@fragment fn fs_main(input: ConduitOut) -> @location(0) vec4<f32> {
  let N0 = normalize(input.vWorldNormal);
  let T = normalize(input.vTangent);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);

  let phase = input.vUv.y * aura.u_conduitParams.x * 6.2831853;
  let ribCrest = 0.5 + 0.5 * sin(phase);
  let ribSlope = cos(phase) * 0.42;
  let N = normalize(N0 + T * ribSlope);

  let stripe = 1.0 - smoothstep(0.025, 0.055, abs(input.vUv.x - 0.25));
  let baseCol = mix(aura.u_conduitBase, aura.u_conduitStripe, stripe * 0.65) * mix(0.68, 1.08, ribCrest);

  let Lkey = normalize(vec3<f32>(-2.2, 3.8, 2.6));
  let Lrim = normalize(vec3<f32>(1.7, 2.0, -2.0));
  let Lfill = normalize(vec3<f32>(1.0, 1.6, 1.5));

  let ndlKey = max(dot(N, Lkey), 0.0);
  let ndlRim = max(dot(N, Lrim), 0.0);
  let ndlFill = max(dot(N, Lfill), 0.0);

  let Hkey = normalize(Lkey + V);
  let Hrim = normalize(Lrim + V);
  let rough = mix(0.46, 0.26, ribCrest);
  let specPow = mix(22.0, 76.0, ribCrest);
  let specKey = pow(max(dot(N, Hkey), 1e-5), specPow) * 0.55;
  let specRim = pow(max(dot(N, Hrim), 1e-5), specPow * 0.85) * 0.45;
  let fresnel = 0.04 + 0.96 * pow(max(1.0 - clamp(dot(N, V), 0.0, 1.0), 1e-5), 5.0);

  let hemi = mix(vec3<f32>(0.08, 0.11, 0.12), vec3<f32>(0.28, 0.34, 0.35), clamp(N.y * 0.5 + 0.5, 0.0, 1.0));
  let diffuse = baseCol * (hemi + vec3<f32>(1.15, 1.06, 0.92) * ndlKey + vec3<f32>(0.55, 0.90, 0.88) * ndlRim * 0.72 + vec3<f32>(0.70, 0.76, 0.76) * ndlFill * 0.45);
  let spec = (vec3<f32>(1.0, 0.96, 0.90) * specKey + vec3<f32>(0.68, 0.96, 0.94) * specRim) * (0.28 + fresnel * 1.15);

  let col = diffuse + spec;
  a3dWriteSsrMaterialPbr(N, input.vWorldPos, rough, 0.08, vec3<f32>(0.045));
  return vec4<f32>(max(col, vec3<f32>(0.0)), 1.0);
}
`;

export function createCorrugatedConduitMaterial(): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: CONDUIT_VERTEX_GLSL, fragment: CONDUIT_FRAGMENT_GLSL },
    wgsl: { vertex: CONDUIT_VERTEX_WGSL, fragment: CONDUIT_FRAGMENT_WGSL },
    castShadow: true,
    uniforms: {
      conduitBase: { type: "vec3", value: [0.014, 0.018, 0.021] },
      conduitStripe: { type: "vec3", value: [0.68, 0.16, 0.025] },
      conduitParams: { type: "vec4", value: [7.5, 0.0, 0.0, 0.0] }
    }
  });
}

// ---------------------------------------------------------------------------
// 3. Aura3D 6.4.1 CAD Blueprint Wireframe Metrology Datum Overlay (GLSL + WGSL)
// ---------------------------------------------------------------------------

const BLUEPRINT_DATUM_VERTEX_GLSL = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec2 vUv;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorldPos = world.xyz;
  vWorldNormal = normalize(normalMatrix * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const BLUEPRINT_DATUM_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec2 vUv;
out vec4 outColor;

void main() {
  float thickness = max(bpParams.x, 0.25);
  float dashEnabled = bpParams.y;
  float glow = bpParams.z;
  float fillOpacity = clamp(bpParams.w, 0.0, 1.0);

  vec2 gridUv = vUv * vec2(12.0, 8.0);
  vec2 cell = abs(fract(gridUv - 0.5) - 0.5) / max(fwidth(gridUv), vec2(1e-4));
  float minorLine = 1.0 - clamp(min(cell.x, cell.y) / thickness, 0.0, 1.0);

  vec2 majorUv = vUv * vec2(4.0, 2.0);
  vec2 mCell = abs(fract(majorUv - 0.5) - 0.5) / max(fwidth(majorUv), vec2(1e-4));
  float majorLine = 1.0 - clamp(min(mCell.x, mCell.y) / (thickness * 1.45), 0.0, 1.0);

  vec2 borderDist = min(vUv, vec2(1.0) - vUv) / max(fwidth(vUv), vec2(1e-4));
  float border = 1.0 - clamp(min(borderDist.x, borderDist.y) / (thickness * 1.8), 0.0, 1.0);

  float dashMask = 1.0;
  if (dashEnabled > 0.5) {
    float dCoord = vUv.x + vUv.y;
    dashMask = 0.55 + 0.45 * step(0.32, fract(dCoord * bpDashFreq + uTime * 0.22));
  }

  float wire = clamp(max(border, max(majorLine * 0.85, minorLine * 0.36 * dashMask)), 0.0, 1.0);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float rim = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.0);

  vec3 fillCol = bpFillColor * (0.75 + 0.45 * rim);
  vec3 lineCol = bpLineColor * (1.0 + glow * 0.42);
  vec3 color = mix(fillCol, lineCol, wire);
  float alpha = clamp(max(fillOpacity, wire * 0.86), 0.0, 0.92);
  if (alpha < 0.02) discard;
  outColor = vec4(color, alpha);
}
`;

const BLUEPRINT_DATUM_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_PROJECTION}
struct BlueprintDatumOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> BlueprintDatumOut {
  let world = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  var out: BlueprintDatumOut;
  out.vWorldPos = world.xyz;
  out.vWorldNormal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.vUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const BLUEPRINT_DATUM_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct BlueprintDatumOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vWorldNormal: vec3<f32>,
  @location(2) vUv: vec2<f32>,
};
@fragment fn fs_main(input: BlueprintDatumOut) -> @location(0) vec4<f32> {
  let thickness = max(aura.u_bpParams.x, 0.25);
  let dashEnabled = aura.u_bpParams.y;
  let glow = aura.u_bpParams.z;
  let fillOpacity = clamp(aura.u_bpParams.w, 0.0, 1.0);

  let gridUv = input.vUv * vec2<f32>(12.0, 8.0);
  let cell = abs(fract(gridUv - vec2<f32>(0.5)) - vec2<f32>(0.5)) / max(fwidth(gridUv), vec2<f32>(1e-4));
  let minorLine = 1.0 - clamp(min(cell.x, cell.y) / thickness, 0.0, 1.0);

  let majorUv = input.vUv * vec2<f32>(4.0, 2.0);
  let mCell = abs(fract(majorUv - vec2<f32>(0.5)) - vec2<f32>(0.5)) / max(fwidth(majorUv), vec2<f32>(1e-4));
  let majorLine = 1.0 - clamp(min(mCell.x, mCell.y) / (thickness * 1.45), 0.0, 1.0);

  let borderDist = min(input.vUv, vec2<f32>(1.0) - input.vUv) / max(fwidth(input.vUv), vec2<f32>(1e-4));
  let border = 1.0 - clamp(min(borderDist.x, borderDist.y) / (thickness * 1.8), 0.0, 1.0);

  var dashMask = 1.0;
  if (dashEnabled > 0.5) {
    let dCoord = input.vUv.x + input.vUv.y;
    dashMask = 0.55 + 0.45 * step(0.32, fract(dCoord * aura.u_bpDashFreq + aura.u_time * 0.22));
  }

  let wire = clamp(max(border, max(majorLine * 0.85, minorLine * 0.36 * dashMask)), 0.0, 1.0);
  let N = normalize(input.vWorldNormal);
  let V = normalize(aura.u_cameraPosition - input.vWorldPos);
  let rim = pow(max(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 1e-6), 2.0);

  let fillCol = aura.u_bpFillColor * (0.75 + 0.45 * rim);
  let lineCol = aura.u_bpLineColor * (1.0 + glow * 0.42);
  let color = mix(fillCol, lineCol, wire);
  let alpha = clamp(max(fillOpacity, wire * 0.86), 0.0, 0.92);
  if (alpha < 0.02) { discard; }
  return vec4<f32>(color, alpha);
}
`;

export function createBlueprintDatumMaterial(): AuraMaterialSpec {
  const bpSpec = material.blueprintWireframe({
    lineColor: "#2cc6b8",
    fillColor: "#0a1e24",
    thickness: 1.25,
    dash: true,
    dashFrequency: 14,
    glow: 0.45,
    fillOpacity: 0.05
  });
  const u = bpSpec.custom?.uniforms as Record<string, { readonly value?: unknown }> | undefined;
  return material.custom({
    glsl: { vertex: BLUEPRINT_DATUM_VERTEX_GLSL, fragment: BLUEPRINT_DATUM_FRAGMENT_GLSL },
    wgsl: { vertex: BLUEPRINT_DATUM_VERTEX_WGSL, fragment: BLUEPRINT_DATUM_FRAGMENT_WGSL },
    transparent: true,
    depthWrite: false,
    side: "double",
    uniforms: {
      bpLineColor: { type: "vec3", value: (u?.u_bpLineColor?.value as [number, number, number]) ?? [0.17, 0.78, 0.72] },
      bpFillColor: { type: "vec3", value: (u?.u_bpFillColor?.value as [number, number, number]) ?? [0.02, 0.07, 0.10] },
      bpParams: { type: "vec4", value: (u?.u_bpParams?.value as [number, number, number, number]) ?? [1.25, 1, 0.45, 0.05] },
      bpDashFreq: { type: "f32", value: (u?.u_bpDashFreq?.value as number) ?? 14 }
    }
  });
}

// ---------------------------------------------------------------------------
// 4. Aura3D 6.4.1 GPU MSDF/SDF Telemetry Signage Material (GLSL + WGSL)
// ---------------------------------------------------------------------------

const GPU_SIGNAGE_VERTEX_GLSL = /* glsl */ `
out vec2 vTextUv;
void main() {
  vTextUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const GPU_SIGNAGE_FRAGMENT_GLSL = /* glsl */ `
in vec2 vTextUv;
out vec4 outColor;
void main() {
  vec2 cell = floor(vTextUv * 16.0);
  vec2 local = fract(vTextUv * 16.0);
  vec2 sampleUv = (cell + vec2(local.x, 1.0 - local.y)) / 16.0;
  float sd = texture(msdfAtlas, sampleUv).r - 0.48;
  float fw = max(fwidth(sd), 0.015);
  float fillAlpha = clamp(sd / fw + 0.5, 0.0, 1.0);
  float outlineW = textParams.y;
  float outlineAlpha = outlineW > 0.001 ? clamp((sd + outlineW) / fw + 0.5, 0.0, 1.0) : fillAlpha;
  if (outlineAlpha <= 0.03) discard;
  vec3 col = mix(outlineColor, textColor, fillAlpha);
  outColor = vec4(col, outlineAlpha);
}
`;

const GPU_SIGNAGE_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_PROJECTION}
struct SignageOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vTextUv: vec2<f32>,
};
@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> SignageOut {
  let _keepN = a_normal.x * 0.0;
  let world = aura.u_modelMatrix * vec4<f32>(a_position + vec3<f32>(_keepN), 1.0);
  var out: SignageOut;
  out.vTextUv = a_uv;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

const GPU_SIGNAGE_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct SignageOut {
  @builtin(position) position: vec4<f32>,
  @location(0) vTextUv: vec2<f32>,
};
@fragment fn fs_main(input: SignageOut) -> @location(0) vec4<f32> {
  let cell = floor(input.vTextUv * 16.0);
  let local = fract(input.vTextUv * 16.0);
  let sampleUv = (cell + vec2<f32>(local.x, 1.0 - local.y)) / 16.0;
  let sd = textureSample(u_msdfAtlasTexture, u_msdfAtlasSampler, sampleUv).r - 0.48;
  let fw = max(fwidth(sd), 0.015);
  let fillAlpha = clamp(sd / fw + 0.5, 0.0, 1.0);
  let outlineW = aura.u_textParams.y;
  let outlineAlpha = select(fillAlpha, clamp((sd + outlineW) / fw + 0.5, 0.0, 1.0), outlineW > 0.001);
  if (outlineAlpha <= 0.03) { discard; }
  let col = mix(aura.u_outlineColor, aura.u_textColor, fillAlpha);
  return vec4<f32>(col, outlineAlpha);
}
`;

let cachedSdfAtlas: AuraTextureRef | null = null;

function createAsciiSdfAtlasTexture(): AuraTextureRef {
  if (cachedSdfAtlas) return cachedSdfAtlas;
  if (typeof document === "undefined") {
    const data = new Uint8Array(64 * 64 * 4);
    data.fill(255);
    cachedSdfAtlas = texture.data({ data, width: 64, height: 64, colorSpace: "linear" });
    return cachedSdfAtlas;
  }
  const size = 1024;
  const cell = size / 16;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, size, size);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = '700 44px "Inter", "IBM Plex Sans", "SF Pro Display", system-ui, sans-serif';
    for (let cp = 32; cp < 127; cp += 1) {
      const col = cp & 15;
      const row = cp >> 4;
      const cx = col * cell + cell * 0.5;
      const cy = row * cell + cell * 0.52;
      const ch = String.fromCharCode(cp);
      // Multi-pass soft SDF skirt + crisp glyph core for clean fwidth anti-aliasing at any angle.
      ctx.save();
      ctx.shadowColor = "rgba(255,255,255,0.65)";
      ctx.shadowBlur = 4;
      ctx.fillStyle = "rgba(255,255,255,0.52)";
      ctx.fillText(ch, cx, cy);
      ctx.shadowBlur = 1.5;
      ctx.fillStyle = "#ffffff";
      ctx.fillText(ch, cx, cy);
      ctx.restore();
    }
  }
  const tex = texture.canvas({ canvas, colorSpace: "linear", flipY: false });
  tex.minFilter = "linear";
  tex.magFilter = "linear";
  cachedSdfAtlas = tex;
  return tex;
}

export function createGpuSignageMaterial(
  textColor: readonly [number, number, number],
  outlineColor: readonly [number, number, number],
  outlineWidth: number
): AuraMaterialSpec {
  return material.custom({
    glsl: { vertex: GPU_SIGNAGE_VERTEX_GLSL, fragment: GPU_SIGNAGE_FRAGMENT_GLSL },
    wgsl: { vertex: GPU_SIGNAGE_VERTEX_WGSL, fragment: GPU_SIGNAGE_FRAGMENT_WGSL },
    transparent: true,
    depthWrite: false,
    side: "double",
    uniforms: {
      msdfAtlas: { type: "texture2d", value: createAsciiSdfAtlasTexture() },
      textColor: { type: "vec3", value: [...textColor] },
      outlineColor: { type: "vec3", value: [...outlineColor] },
      textParams: { type: "vec4", value: [1, outlineWidth, 0, 0] }
    }
  });
}

// ---------------------------------------------------------------------------
// 5. Aura3D 6.4.1 Neural PBR (AF-NTC) Machined Alloy Fixture Surface
// ---------------------------------------------------------------------------

function makeCanvasPbrTex(
  size: number,
  colorSpace: "srgb" | "linear",
  paint: (ctx: CanvasRenderingContext2D, size: number) => void,
  fallbackRgba: readonly [number, number, number, number]
): AuraTextureRef {
  if (typeof document === "undefined") {
    const data = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < data.length; i += 4) {
      data[i] = fallbackRgba[0];
      data[i + 1] = fallbackRgba[1];
      data[i + 2] = fallbackRgba[2];
      data[i + 3] = fallbackRgba[3];
    }
    return texture.data({ data, width: 16, height: 16, colorSpace });
  }
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d");
  if (ctx) paint(ctx, size);
  const t = texture.canvas({ canvas: c, colorSpace, flipY: false });
  t.wrapS = "repeat";
  t.wrapT = "repeat";
  return t;
}

export function createMachinedNeuralPbrMaterial(): AuraMaterialSpec {
  const albedo = makeCanvasPbrTex(256, "srgb", (ctx, s) => {
    ctx.fillStyle = "#b8c7c8";
    ctx.fillRect(0, 0, s, s);
    // Fine CNC fly-cut mill passes + chamfer grid grooves.
    for (let y = 0; y < s; y += 2) {
      const v = 176 + Math.round(Math.sin(y * 0.45) * 8 + Math.cos(y * 1.1) * 4);
      ctx.fillStyle = `rgb(${v - 6},${v + 4},${v + 6})`;
      ctx.fillRect(0, y, s, 1);
    }
    ctx.strokeStyle = "rgba(44, 64, 68, 0.28)";
    ctx.lineWidth = 2;
    ctx.strokeRect(10, 10, s - 20, s - 20);
  }, [184, 199, 200, 255]);

  const normal = makeCanvasPbrTex(256, "linear", (ctx, s) => {
    ctx.fillStyle = "rgb(128,128,255)";
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 2) {
      const ny = 128 + Math.round(Math.sin(y * 0.9) * 14);
      ctx.fillStyle = `rgb(128,${ny},252)`;
      ctx.fillRect(0, y, s, 1);
    }
  }, [128, 128, 255, 255]);

  const roughnessMap = makeCanvasPbrTex(256, "linear", (ctx, s) => {
    ctx.fillStyle = "rgb(74,74,74)";
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 3) {
      const r = 64 + Math.round(((Math.sin(y * 0.7) * 0.5 + 0.5) * 28));
      ctx.fillStyle = `rgb(${r},${r},${r})`;
      ctx.fillRect(0, y, s, 2);
    }
  }, [74, 74, 74, 255]);

  // Register real AF-NTC Neural PBR descriptor & automatic fallback PBR maps (portable across WebGPU without shader-f16 & WebGL2).
  const neuralSpec = material.neuralPBR({
    asset: "relay-machined-alloy.afntc",
    aniso: 8,
    scale: [2, 2],
    fallback: { texture: albedo, normal, roughnessMap }
  });

  return {
    ...material.pbr({
      color: "#d4e2e3",
      roughness: 0.28,
      metalness: 0.82,
      clearcoat: 0.25,
      clearcoatRoughness: 0.16,
      envMapIntensity: 1.05,
      texture: neuralSpec.texture,
      normal: neuralSpec.normal,
      roughnessMap: neuralSpec.roughnessMap,
      textureAnisotropy: neuralSpec.textureAnisotropy
    }),
    userData: neuralSpec.userData
  };
}
