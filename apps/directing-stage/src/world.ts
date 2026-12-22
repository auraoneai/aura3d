import {
  audio,
  camera,
  effects,
  environments,
  geometry,
  group,
  instances,
  lights,
  material,
  model,
  primitives,
  scene,
  shadows,
  sky,
  texture,
  world,
  type AuraApp,
  type AuraCustomGeometrySpec,
  type AuraNodeBuilder,
  type AuraNodeInput,
  type AuraSceneBuilder,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import { assets } from "./aura-assets";
import {
  BRIDGE_HALF_W,
  BRIDGE_Z,
  SHRINE_POS,
  VIADUCT_Z,
  WATERFALL_Z,
  bridgeDeckY,
  buildBirdGeometry,
  buildBoulderGeometry,
  buildBridgeGeometry,
  buildRainStreakGeometry,
  buildRiverGeometry,
  buildShrineGeometry,
  buildTerrainGeometry,
  buildViaductGeometry,
  buildWaterfallGeometry,
  buildWaterfallMistGeometry,
  isInWater,
  isOnBridge,
  riverCenterX,
  riverHalfWidth,
  surfaceHeight,
  valleyHeight
} from "./geometry";
import {
  LOW_SUN_DIR,
  createGorgeRiverMaterial,
  createGorgeTerrainMaterial,
  createMeadowGrassMaterial,
  createPennantMaterial,
  createWaterfallMaterial,
  createWaterfallMistMaterial
} from "./shaders";

export type LightMode = "low-sun" | "lantern";
export type WeatherMode = "clear" | "rain";
export type WindMode = "still" | "gust";
export type CameraMode = "close" | "high" | "orbit";

export interface DirectingState {
  light: LightMode;
  weather: WeatherMode;
  wind: WindMode;
  camera: CameraMode;
  playLive: boolean;
}

export interface ExplorerPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  vx: number;
  vz: number;
  wheelSpin: number;
  steerAngle: number;
}

type Vec4 = readonly [number, number, number, number];
type SkyUniformTable = Record<string, Vec4>;

const SKY_KEYS = [
  "skyZenith", "skyHorizon", "skySunDir", "skyMoonDir", "skySunColor", "skyLightDir",
  "skyLightColor", "skyAmbSky", "skyAmbGround", "skyCloudA", "skyCloudB", "skyWind", "skyWispA", "skyWispB"
] as const;

// All tree coordinates strictly inside safe terrain bounds (|x| <= 36, z in [-40, 22]) on solid slopes/benches
const TREE_SPECS = [
  { id: "grove-oak-sum", species: "oak" as const, season: "summer" as const, seed: 301, age: 1.06, canopyH: 7.0, spots: [[-21.5, 13.5, 1.15], [-21.0, -3.5, 1.24], [19.8, -5.5, 1.18], [-15.5, -16.5, 1.12], [20.5, 12.5, 1.10], [-24.0, 16.5, 1.20]] },
  { id: "grove-oak-aut", species: "oak" as const, season: "autumn" as const, seed: 319, age: 0.98, canopyH: 6.8, spots: [[19.5, 4.6, 1.08], [-19.8, 5.4, 1.05], [15.8, -16.5, 1.15], [-20.5, -12.5, 1.10]] },
  { id: "grove-aspen-aut", species: "aspen" as const, season: "autumn" as const, seed: 409, age: 1.04, canopyH: 8.8, spots: [[-13.4, -8.2, 1.06], [13.6, -10.8, 1.12], [-19.2, 17.5, 1.02], [19.8, 14.0, 1.05], [13.8, -21.5, 1.14], [-15.8, -21.0, 1.08]] },
  { id: "grove-pine-sum", species: "pine" as const, season: "summer" as const, seed: 511, age: 1.16, canopyH: 12.2, spots: [[-25.5, -18.0, 1.24], [25.0, -16.5, 1.28], [-27.0, -32.0, 1.28], [23.5, -33.0, 1.26], [-15.5, -38.5, 1.22], [13.0, -39.0, 1.24], [-30.0, 4.0, 1.26], [28.5, 6.0, 1.24], [-21.0, -37.5, 1.24], [18.5, -38.0, 1.22]] }
] as const;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerp3 = (a: readonly [number, number, number], b: readonly [number, number, number], t: number): [number, number, number] => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const hashDet = (n: number) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s); };
const rgbToHex = (c: readonly [number, number, number]) =>
  "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, "0")).join("");

// Minimum terrain height across a 1 m trunk footprint sunk -0.90 m so zero trees ever float on slopes
function groundedTreeY(x: number, z: number): number {
  const minFoot = Math.min(
    valleyHeight(x, z),
    valleyHeight(x + 1.0, z),
    valleyHeight(x - 1.0, z),
    valleyHeight(x, z + 1.0),
    valleyHeight(x, z - 1.0)
  );
  return minFoot - 0.90;
}

/** Sculpted 6-frond translucent highland fern rosette for `material.subsurface({ preset: "foliage" })`. */
function buildSubsurfaceFernGeometry(): AuraCustomGeometrySpec {
  const fronds = 6;
  const segs = 4;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let f = 0; f < fronds; f += 1) {
    const yaw = (f / fronds) * Math.PI * 2 + (f % 2) * 0.18;
    const len = 0.62 + (f % 3) * 0.11;
    const maxW = 0.15 + (f % 2) * 0.03;
    const archH = 0.28 + (f % 3) * 0.06;
    const dx = Math.cos(yaw), dz = Math.sin(yaw);
    const rx = -dz, rz = dx;
    const base = positions.length / 3;
    for (let s = 0; s <= segs; s += 1) {
      const t = s / segs;
      const dist = t * len;
      const y = Math.sin(t * Math.PI * 0.78) * archH;
      const w = Math.sin(Math.pow(t, 0.75) * Math.PI) * maxW;
      const ny = Math.cos(t * Math.PI * 0.65) * 0.85 + 0.35;
      const nx = -dx * 0.32, nz = -dz * 0.32;
      const nl = Math.hypot(nx, ny, nz) || 1;
      positions.push(dx * dist - rx * w, y, dz * dist - rz * w);
      positions.push(dx * dist + rx * w, y, dz * dist + rz * w);
      normals.push(nx / nl, ny / nl, nz / nl, nx / nl, ny / nl, nz / nl);
      uvs.push(0, t, 1, t);
      if (s < segs) {
        const r0 = base + s * 2;
        const r1 = r0 + 2;
        indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
      }
    }
  }
  return geometry.define({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint16Array.from(indices)
  });
}

/** Faceted mineral quartz prism cluster for wet waterfall boulder outcrops (`material.iceCrystal`). */
function buildMineralQuartzGeometry(): AuraCustomGeometrySpec {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const crystals: readonly [number, number, number, number, number, number][] = [
    [0, 0, 0.24, 0.82, 0.08, 0.06],
    [0.18, 0.10, 0.16, 0.56, 0.24, -0.18],
    [-0.17, 0.12, 0.15, 0.50, -0.22, 0.20],
    [0.05, -0.18, 0.14, 0.44, -0.16, -0.24]
  ];
  const sides = 6;
  for (const [ox, oz, rad, h, tx, tz] of crystals) {
    const base = positions.length / 3;
    const tipX = ox + tx * h, tipY = h, tipZ = oz + tz * h;
    for (let i = 0; i < sides; i += 1) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const c0x = ox + Math.cos(a0) * rad, c0z = oz + Math.sin(a0) * rad;
      const c1x = ox + Math.cos(a1) * rad, c1z = oz + Math.sin(a1) * rad;
      const s0x = ox + tx * h * 0.68 + Math.cos(a0) * rad * 0.86;
      const s0z = oz + tz * h * 0.68 + Math.sin(a0) * rad * 0.86;
      const s1x = ox + tx * h * 0.68 + Math.cos(a1) * rad * 0.86;
      const s1z = oz + tz * h * 0.68 + Math.sin(a1) * rad * 0.86;
      const midA = (a0 + a1) * 0.5;
      const nx = Math.cos(midA), nz = Math.sin(midA);
      const b0 = positions.length / 3;
      // Lower prism shaft face
      positions.push(c0x, -0.14, c0z, c1x, -0.14, c1z, s1x, h * 0.68, s1z, s0x, h * 0.68, s0z);
      for (let k = 0; k < 4; k += 1) normals.push(nx, 0.14, nz);
      uvs.push(i / sides, 0, (i + 1) / sides, 0, (i + 1) / sides, 0.68, i / sides, 0.68);
      indices.push(b0, b0 + 1, b0 + 2, b0, b0 + 2, b0 + 3);
      // Pyramid crown facet
      const b1 = positions.length / 3;
      positions.push(s0x, h * 0.68, s0z, s1x, h * 0.68, s1z, tipX, tipY, tipZ);
      for (let k = 0; k < 3; k += 1) normals.push(nx * 0.72, 0.69, nz * 0.72);
      uvs.push(i / sides, 0.68, (i + 1) / sides, 0.68, (i + 0.5) / sides, 1);
      indices.push(b1, b1 + 1, b1 + 2);
    }
    void base;
  }
  return geometry.define({
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    uvs: Float32Array.from(uvs),
    indices: Uint16Array.from(indices)
  });
}

const GORGE_MEADOW_FLOOR_ACOUSTIC = {
  name: "meadow-soil",
  absorption: [0.18, 0.36, 0.58] as const,
  transmission: [0.06, 0.03, 0.01] as const,
  scattering: 0.55
};

export function createGorgeAcoustics() {
  return audio.acoustics({
    rayCount: 192,
    maxBounces: 4,
    maxDistanceMeters: 160,
    listenerRadiusMeters: 6.0,
    earlySplitSeconds: 0.36,
    walls: [
      { id: "gorge-cliff-west", center: [-22, 10, -12], normal: [1, 0.15, 0], widthMeters: 74, heightMeters: 26, material: "stone" },
      { id: "gorge-cliff-east", center: [22, 10, -12], normal: [-1, 0.15, 0], widthMeters: 74, heightMeters: 26, material: "stone" },
      { id: "waterfall-headwall", center: [0, 11, WATERFALL_Z - 1.5], normal: [0, 0.1, 1], widthMeters: 52, heightMeters: 26, material: "stone" },
      { id: "gorge-floor", center: [0, 0, -10], normal: [0, 1, 0], widthMeters: 56, heightMeters: 74, material: GORGE_MEADOW_FLOOR_ACOUSTIC }
    ]
  });
}

function extractSkyUniforms(hour: number, weather: "fair" | "rain", coverage: number): SkyUniformTable {
  const raw = sky.stylised({ hour, azBase: -2.55, weather, coverage, windSpeed: 14 }).toJSON();
  const mat = raw.material as { custom?: { uniforms?: Record<string, { value: number[] }> } } | undefined;
  const out: SkyUniformTable = {};
  for (const k of SKY_KEYS) {
    const v = mat?.custom?.uniforms?.[k]?.value ?? [0, 0, 0, 0];
    out[k] = [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, v[3] ?? 0];
  }
  return out;
}

function buildInteractiveMeadow() {
  const count = 10000;
  const grass = world.interactiveGrass({
    id: "directing-meadow-grass", count, radius: 22, bladeHeight: [0.18, 0.50], wind: 0.24, wildflowers: true, interactive: true, heightAt: valleyHeight
  });

  const positions = new Float32Array(count * 15);
  const normals = new Float32Array(count * 15);
  const uvs = new Float32Array(count * 10);
  const indices = new Uint32Array(count * 9);
  let placed = 0, attempt = 0;

  while (placed < count && attempt < count * 3) {
    const c = attempt++;
    const r = Math.pow(hashDet(c * 3 + 1), 0.62) * 32.0 + 2.4;
    const a = hashDet(c * 3 + 2) * Math.PI * 2;
    const bx = Math.cos(a) * r, bz = 4.0 + Math.sin(a) * r * 0.85;
    if (bz < -23 || bz > 28) continue;
    const rx = riverCenterX(bz);
    if (Math.abs(bx - rx) < riverHalfWidth(bz) + 1.15) continue;
    if (isOnBridge(bx, bz)) continue;
    if (Math.hypot(bx - SHRINE_POS[0], bz - SHRINE_POS[2]) < 2.2) continue;
    const gy = valleyHeight(bx, bz);
    if (gy < 0.45 || gy > 4.8) continue;

    const clump = 3 + Math.floor(hashDet(c * 17 + 5) * 3);
    for (let b = 0; b < clump && placed < count; b += 1) {
      const idx = c * 7 + b * 19;
      const sr = 0.04 + hashDet(idx + 1) * 0.26, sa = hashDet(idx + 2) * Math.PI * 2;
      const cx = bx + Math.cos(sa) * sr, cz = bz + Math.sin(sa) * sr, cy = valleyHeight(cx, cz);
      const yaw = hashDet(idx * 5 + 3) * Math.PI * 2, hHash = hashDet(idx * 7 + 4);
      const h = 0.18 + hHash * 0.34, hw = 0.028 + hashDet(idx * 11 + 5) * 0.022, cv = 0.06 + hashDet(idx * 13 + 6) * 0.12;
      const rxv = Math.cos(yaw), rzv = Math.sin(yaw), lx = -rzv * cv, lz = rxv * cv;
      const nl = Math.hypot(-rzv * 0.7, 0.8, rxv * 0.7) || 1;
      const nx = (-rzv * 0.7) / nl, ny = 0.8 / nl, nz = (rxv * 0.7) / nl;

      const vb = placed * 5, po = vb * 3, uo = vb * 2, io = placed * 9;
      positions[po] = cx - rxv * hw; positions[po + 1] = cy - 0.025; positions[po + 2] = cz - rzv * hw;
      positions[po + 3] = cx + rxv * hw; positions[po + 4] = cy - 0.025; positions[po + 5] = cz + rzv * hw;
      positions[po + 6] = cx - rxv * hw * 0.56 + lx * 0.36; positions[po + 7] = cy + h * 0.54; positions[po + 8] = cz - rzv * hw * 0.56 + lz * 0.36;
      positions[po + 9] = cx + rxv * hw * 0.56 + lx * 0.36; positions[po + 10] = cy + h * 0.54; positions[po + 11] = cz + rzv * hw * 0.56 + lz * 0.36;
      positions[po + 12] = cx + lx; positions[po + 13] = cy + h; positions[po + 14] = cz + lz;
      for (let k = 0; k < 5; k += 1) { normals[po + k * 3] = nx; normals[po + k * 3 + 1] = ny; normals[po + k * 3 + 2] = nz; }
      uvs[uo] = hHash; uvs[uo + 1] = 0; uvs[uo + 2] = hHash; uvs[uo + 3] = 0;
      uvs[uo + 4] = hHash; uvs[uo + 5] = 0.54; uvs[uo + 6] = hHash; uvs[uo + 7] = 0.54; uvs[uo + 8] = hHash; uvs[uo + 9] = 1;
      indices[io] = vb; indices[io + 1] = vb + 1; indices[io + 2] = vb + 2;
      indices[io + 3] = vb + 1; indices[io + 4] = vb + 3; indices[io + 5] = vb + 2;
      indices[io + 6] = vb + 2; indices[io + 7] = vb + 3; indices[io + 8] = vb + 4;
      placed += 1;
    }
  }

  const spec = geometry.define({
    positions: positions.subarray(0, placed * 15), normals: normals.subarray(0, placed * 15),
    uvs: uvs.subarray(0, placed * 10), indices: indices.subarray(0, placed * 9)
  });
  const stateTex = texture.data({ data: grass.handle.state.data, width: grass.handle.state.resolution, height: grass.handle.state.resolution, colorSpace: "linear" });
  stateTex.wrapS = "repeat"; stateTex.wrapT = "repeat"; stateTex.minFilter = "linear"; stateTex.magFilter = "linear";
  const node = geometry.custom(spec, {
    name: "meadow-grass", castShadow: false, receiveShadow: true,
    material: createMeadowGrassMaterial(stateTex, grass.handle.state.packUniforms())
  }).runtime({ id: "meadow-grass" });
  return { grass, stateTex, node };
}

export interface DirectingWorldRuntime {
  readonly sceneBuilder: AuraSceneBuilder;
  readonly vsm: ReturnType<typeof shadows.vsm>;
  readonly acoustics: ReturnType<typeof createGorgeAcoustics>;
  readonly waterfallPos: readonly [number, number, number];
  readonly explorer: ExplorerPose;
  readonly shrinePos: readonly [number, number, number];
  readonly blend: { light: number; rain: number; wind: number };
  readonly snapBlend: (state: DirectingState) => void;
  readonly stepWorld: (app: AuraApp, state: DirectingState, time: number, dt: number) => void;
}

let activeRuntime: DirectingWorldRuntime | null = null;

export function applyDirectingState(app: AuraApp, state: DirectingState, time: number, dt: number): void {
  activeRuntime?.stepWorld(app, state, time, dt);
}

export function createDirectingStageWorld(): DirectingWorldRuntime {
  const shrineY = valleyHeight(SHRINE_POS[0], SHRINE_POS[2]);
  const shrineLightPos: readonly [number, number, number] = [SHRINE_POS[0], shrineY + 2.82, SHRINE_POS[2]];
  const bridgeLanL: readonly [number, number, number] = [-4.2, bridgeDeckY(-4.2) + 1.65, BRIDGE_Z + 1.65];
  const bridgeLanR: readonly [number, number, number] = [4.2, bridgeDeckY(4.2) + 1.65, BRIDGE_Z + 1.65];
  const wfX = riverCenterX(WATERFALL_Z);

  const explorer: ExplorerPose = { x: -1.4, y: bridgeDeckY(-1.4) + 0.14, z: BRIDGE_Z, yaw: 1.22, vx: 0, vz: 0, wheelSpin: 0, steerAngle: 0 };
  const skyCorners = {
    sunClear: extractSkyUniforms(16.75, "fair", 0.34),
    sunRain: extractSkyUniforms(16.75, "rain", 0.88),
    lanClear: extractSkyUniforms(18.52, "fair", 0.28),
    lanRain: extractSkyUniforms(18.52, "rain", 0.90)
  };
  const meadow = buildInteractiveMeadow();

  // Botanical alpha-cutout groves (`world.tree`) deeply grounded on solid highland benches
  const treeNodes: AuraNodeBuilder<AuraSceneNode>[] = [];
  for (const spec of TREE_SPECS) {
    const built = world.tree({
      species: spec.species, season: spec.season, age: spec.age, wind: true, seed: spec.seed, castShadow: true,
      materialOptions: { sunDirection: LOW_SUN_DIR, sunColor: [1.32, 0.96, 0.56], skyColor: [0.42, 0.68, 1.02], windDirection: [0.84, 0.54], windStrength: 0.22, castShadow: true }
    });
    const trunkGeo = geometry.define({ positions: built.geometry.trunk.positions, normals: built.geometry.trunk.normals, uvs: built.geometry.trunk.uvs, colors: built.geometry.trunk.colors, indices: built.geometry.trunk.indices });
    const leafGeo = geometry.define({ positions: built.geometry.leaves.positions, normals: built.geometry.leaves.normals, uvs: built.geometry.leaves.uvs, colors: built.geometry.leaves.colors, indices: built.geometry.leaves.indices });
    const tf: AuraTransformSpec[] = spec.spots.map(([x, z, sc], i) => ({
      position: [x, groundedTreeY(x, z), z] as const,
      rotation: [0, hashDet(spec.seed + i * 17) * Math.PI * 2, 0] as const,
      scale: [sc, sc, sc] as const
    }));
    treeNodes.push(
      instances.custom(trunkGeo, { name: `${spec.id}-bark`, transforms: tf, material: built.materials.bark, castShadow: true, receiveShadow: true }).runtime({ id: `${spec.id}-bark` }),
      instances.custom(leafGeo, { name: `${spec.id}-leaves`, transforms: tf, material: built.materials.leaves, castShadow: true, receiveShadow: true }).runtime({ id: `${spec.id}-leaves` })
    );
  }

  const boulderSpots: readonly (readonly [number, number, number])[] = [
    [wfX - 4.4, WATERFALL_Z + 1.4, 2.3], [wfX + 4.5, WATERFALL_Z + 1.6, 2.1], [wfX - 6.8, WATERFALL_Z + 4.5, 1.7], [wfX + 6.4, WATERFALL_Z + 4.2, 1.8],
    [-6.2, -5.5, 1.25], [6.4, -7.2, 1.45], [-8.8, 7.8, 1.15], [7.6, 8.2, 1.22], [11.8, 5.4, 1.12], [-9.4, -14.2, 1.55], [7.4, -18.5, 1.65], [-5.2, 13.8, 1.18]
  ];
  const boulderTf: AuraTransformSpec[] = boulderSpots.map(([x, z, s], i) => ({
    position: [x, valleyHeight(x, z) - 0.35 * s, z], rotation: [0, hashDet(i * 23) * 6.28, 0], scale: [s, s * 0.78, s * 0.9]
  }));

  // Aura3D 6.4.2 `material.subsurface` translucent sunlit fern rosettes tucked around dry-bank boulders & shrine base.
  const subsurfaceFernMat = material.subsurface({
    preset: "foliage",
    color: "#396930",
    scatterColor: "#8ec44a",
    thickness: 0.40,
    distortion: 0.32,
    power: 2.8,
    scale: 0.78,
    wrap: 0.56,
    roughness: 0.58
  });
  const subsurfaceFernTf: AuraTransformSpec[] = [];
  for (let i = 4; i < boulderSpots.length; i += 1) {
    const [bx, bz, bs] = boulderSpots[i]!;
    for (let k = 0; k < 3; k += 1) {
      const ang = hashDet(i * 31 + k * 13) * Math.PI * 2;
      const dist = bs * 0.82 + 0.35;
      const fx = bx + Math.cos(ang) * dist;
      const fz = bz + Math.sin(ang) * dist;
      const fy = valleyHeight(fx, fz);
      if (fy < 0.35 || isOnBridge(fx, fz)) continue;
      const scF = 0.85 + hashDet(i * 19 + k * 7) * 0.55;
      subsurfaceFernTf.push({
        position: [fx, fy - 0.04, fz],
        rotation: [0, hashDet(i * 11 + k * 5) * Math.PI * 2, 0],
        scale: [scF, scF, scF]
      });
    }
  }
  for (let k = 0; k < 5; k += 1) {
    const ang = (k / 5) * Math.PI * 2 + 0.3;
    const fx = SHRINE_POS[0] + Math.cos(ang) * 2.15;
    const fz = SHRINE_POS[2] + Math.sin(ang) * 2.15;
    subsurfaceFernTf.push({
      position: [fx, valleyHeight(fx, fz) - 0.04, fz],
      rotation: [0, ang + 0.7, 0],
      scale: [0.95, 0.9, 0.95]
    });
  }

  // Aura3D 6.4.2 `material.iceCrystal` subtle wet mineral quartz rock veins nestled into the waterfall plunge-pool boulders.
  const waterfallQuartzMat = material.iceCrystal({
    crackDepth: 0.26,
    frostAmount: 0.14,
    subsurfaceColor: "#4a6d76",
    bubbles: 0.14,
    ior: 1.54
  });
  const waterfallQuartzTf: AuraTransformSpec[] = boulderSpots.slice(0, 4).map(([bx, bz, bs], i) => {
    const inward = bx < wfX ? 1 : -1;
    const qx = bx + inward * (bs * 0.58);
    const qz = bz + 0.65;
    return {
      position: [qx, valleyHeight(qx, qz) - 0.18, qz],
      rotation: [0.06 * inward, hashDet(i * 41 + 9) * Math.PI * 2, -0.08 * inward],
      scale: [0.95 + (i % 2) * 0.22, 0.9 + (i % 2) * 0.2, 0.95]
    };
  });

  // Aura3D 6.4.2 `world.grass` dense highland bank meadow clusters grounded cleanly to `valleyHeight`.
  const leftBankGrass = world.grass({
    id: "gorge-bank-grass-west",
    name: "west gorge bank grass",
    heightAt: valleyHeight,
    bounds: { min: [-21, -15], max: [-7.8, 17] },
    density: { low: 8, medium: 14, high: 22, ultra: 28 },
    radius: { low: 20, medium: 32, high: 46, ultra: 56 },
    bladeHeight: [0.20, 0.44],
    bladeWidth: 0.032,
    tipColor: "#7ea84c",
    exclude: [{ kind: "circle", center: [0, BRIDGE_Z], radius: 9.6 }]
  });
  const rightBankGrass = world.grass({
    id: "gorge-bank-grass-east",
    name: "east gorge bank grass",
    heightAt: valleyHeight,
    bounds: { min: [8.2, -15], max: [21, 17] },
    density: { low: 8, medium: 14, high: 22, ultra: 28 },
    radius: { low: 20, medium: 32, high: 46, ultra: 56 },
    bladeHeight: [0.20, 0.44],
    bladeWidth: 0.032,
    tipColor: "#7ea84c",
    exclude: [{ kind: "circle", center: [SHRINE_POS[0], SHRINE_POS[2]], radius: 3.4 }]
  });

  // Aura3D 6.4.2 `world.understory` botanical ferns, woodland shrubs & mossy forest pebbles grounded on both banks.
  const westBankUnderstory = world.understory({
    id: "gorge-understory-west",
    name: "west bank botanical understory",
    position: [-14.2, 0, 10.5],
    area: [9.5, 11.5],
    ferns: 64,
    shrubs: 22,
    hangingIvy: false,
    seed: 911,
    heightAt: (lx, lz) => valleyHeight(-14.2 + lx, 10.5 + lz) - 0.05
  });
  const eastBankUnderstory = world.understory({
    id: "gorge-understory-east",
    name: "east bank botanical understory",
    position: [13.8, 0, -5.5],
    area: [9.5, 11.5],
    ferns: 64,
    shrubs: 22,
    hangingIvy: false,
    seed: 977,
    heightAt: (lx, lz) => valleyHeight(13.8 + lx, -5.5 + lz) - 0.05
  });

  // Aura3D 6.4.2 `shadows.vsm` + `audio.acoustics` for highland gorge canyon shadows & spatial waterfall soundscape.
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "highland gorge vsm",
    sunDirection: [-42, 27.5, -63],
    levels: 6,
    level0ExtentMeters: 24,
    poolProfile: "desktop",
    bias: 0.0014,
    normalBias: 0.02,
    pcfRadius: 1.5,
    intensity: 0.28
  });
  const acoustics = createGorgeAcoustics();
  const waterfallPos: readonly [number, number, number] = [wfX, 5.2, WATERFALL_Z + 1.2];

  const lanternMat = material.pbr({ color: "#ffe1a6", emissive: "#ff9c38", emissiveIntensity: 1.8, roughness: 0.22 });
  const bridgeLanternCores: AuraNodeBuilder<AuraSceneNode>[] = [];
  for (const [idx, [sx, sz]] of ([[-1, 1], [1, 1], [-1, -1], [1, -1]] as const).entries()) {
    const lx = sx * 4.2, lz = BRIDGE_Z + sz * (BRIDGE_HALF_W - 0.12);
    bridgeLanternCores.push(primitives.box({ name: `bridge-core-${idx}`, size: [0.24, 0.34, 0.24], position: [lx, bridgeDeckY(lx) + 1.63, lz], material: lanternMat }).runtime({ id: `bridge-core-${idx}` }));
  }
  const viaductBeacons: AuraTransformSpec[] = [-24, -12, 0, 12, 24].map((vx) => ({ position: [vx, 12.6, VIADUCT_Z + 1.84], scale: [0.34, 0.40, 0.34] }));

  // Bespoke Meshy PBR luxury emerald grand tourer supercar (4.53 m x 2.04 m x 1.32 m)
  // Body + 4 independent rolling & front-steering Meshy wheels aligned flush with wheel arches
  const sc = 2.38;
  const wheelY = 0.352;
  const frontZ = 1.297;
  const rearZ = -1.302;
  const trackR = -0.693; // model -Z -> explorer -X (starboard / right)
  const trackL = 0.694;  // model +Z -> explorer +X (port / left)
  const mkWheel = (id: string, asset: typeof assets.supercarWheelL | typeof assets.supercarWheelR) =>
    group(`wheel-spin-${id}`, [
      model(asset, {
        name: `wheel-mesh-${id}`,
        scaleMode: "world",
        scale: sc,
        rotation: [0, Math.PI * 0.5, 0],
        castShadow: true,
        receiveShadow: true
      })
    ]).runtime({ id: `wheel-spin-${id}` });
  const explorerNode = group("explorer", [
    model(assets.supercarBody, {
      name: "explorer-supercar-body",
      scaleMode: "world",
      scale: sc,
      position: [0, 0.658, 0],
      rotation: [0, Math.PI * 0.5, 0],
      castShadow: true,
      receiveShadow: true
    }),
    group("wheel-steer-fr", [mkWheel("fr", assets.supercarWheelL)], { position: [trackR, wheelY, frontZ] }).runtime({ id: "wheel-steer-fr" }),
    group("wheel-steer-fl", [mkWheel("fl", assets.supercarWheelR)], { position: [trackL, wheelY, frontZ] }).runtime({ id: "wheel-steer-fl" }),
    group("wheel-mount-rr", [mkWheel("rr", assets.supercarWheelL)], { position: [trackR, wheelY, rearZ] }),
    group("wheel-mount-rl", [mkWheel("rl", assets.supercarWheelR)], { position: [trackL, wheelY, rearZ] })
  ], { position: [explorer.x, explorer.y, explorer.z], rotation: [0, explorer.yaw, 0] }).runtime({ id: "explorer" });

  const birdCount = 12, moteCount = 38, rainCount = 130;
  const zeroTf = (n: number): AuraTransformSpec[] => Array.from({ length: n }, () => ({ position: [0, -20, 0], scale: 1 }));

  const sceneBuilder = scene()
    .camera(camera.perspective({ fov: 46, near: 0.2, far: 320, position: [-6.8, 5.1, 13.8], target: [1.0, 2.9, -7.2] }))
    .add(environments.preset("outdoor", { intensity: 0.68, background: false }))
    .add(sky.stylised({ name: "sky-dome", hour: 16.75, azBase: -2.55, weather: "fair", coverage: 0.34, windSpeed: 14 }).runtime({ id: "sky-dome" }))
    .add(lights.sun({ name: "sun", position: [-42, 27.5, -63], target: [0, 2, -6], color: "#ffc985", intensity: 3.4, shadow: { mapSize: 2048, cascades: 2, bias: 0.0014 } }).runtime({ id: "sun" }))
    .add(lights.hemisphere({ name: "hemi", skyColor: "#78b4f4", groundColor: "#3c462f", intensity: 0.72 }).runtime({ id: "hemi" }))
    .add(lights.point({ name: "shrine-light", position: shrineLightPos, color: "#ff9b38", intensity: 1.4, distance: 24, decay: 1.5 }).runtime({ id: "shrine-light" }))
    .add(lights.point({ name: "bridge-light-l", position: bridgeLanL, color: "#ffa342", intensity: 0.6, distance: 15, decay: 1.7 }).runtime({ id: "bridge-light-l" }))
    .add(lights.point({ name: "bridge-light-r", position: bridgeLanR, color: "#ffa342", intensity: 0.6, distance: 15, decay: 1.7 }).runtime({ id: "bridge-light-r" }))
    .add(lights.point({ name: "headlamp-light", position: [explorer.x + 1.4, explorer.y + 1.0, explorer.z], color: "#ffd288", intensity: 0.5, distance: 14, decay: 1.6 }).runtime({ id: "headlamp-light" }))
    .add(geometry.custom(buildTerrainGeometry(96), { name: "terrain", material: createGorgeTerrainMaterial(), receiveShadow: true }).runtime({ id: "terrain" }))
    .add(geometry.custom(buildRiverGeometry(), { name: "river", material: createGorgeRiverMaterial() }).runtime({ id: "river" }))
    .add(geometry.custom(buildWaterfallGeometry(), { name: "waterfall", material: createWaterfallMaterial() }).runtime({ id: "waterfall" }))
    .add(geometry.custom(buildWaterfallMistGeometry(), { name: "waterfall-mist", material: createWaterfallMistMaterial(), castShadow: false }).runtime({ id: "waterfall-mist" }))
    .add(geometry.custom(buildViaductGeometry(), { name: "viaduct", material: material.pbr({ color: "#c9bea9", roughness: 0.86, metalness: 0.04 }), castShadow: true, receiveShadow: true }))
    .add(instances.box({ name: "viaduct-beacons", transforms: viaductBeacons, material: lanternMat }).runtime({ id: "viaduct-beacons" }))
    .add(geometry.custom(buildBridgeGeometry(), { name: "bridge", material: material.pbr({ color: "#c4b9a4", roughness: 0.84, metalness: 0.04 }), castShadow: true, receiveShadow: true }))
    .addMany(bridgeLanternCores)
    .add(geometry.custom(buildShrineGeometry(), { name: "shrine", position: [SHRINE_POS[0], shrineY - 0.14, SHRINE_POS[2]], material: material.pbr({ color: "#ffffff", roughness: 0.84 }), castShadow: true, receiveShadow: true }))
    .add(primitives.sphere({ name: "shrine-flame", size: 0.34, position: shrineLightPos, material: material.pbr({ color: "#ffe5ae", emissive: "#ff9b34", emissiveIntensity: 2.2, roughness: 0.15 }) }).runtime({ id: "shrine-flame" }))
    .add(instances.custom(buildBoulderGeometry(), { name: "boulders", transforms: boulderTf, material: material.pbr({ color: "#ffffff", roughness: 1.0, metalness: 0.0, specularIntensity: 0.06, envMapIntensity: 0.18 }), castShadow: true, receiveShadow: true }))
    .add(instances.custom(buildSubsurfaceFernGeometry(), { name: "subsurface-bank-ferns", transforms: subsurfaceFernTf, material: subsurfaceFernMat, castShadow: false, receiveShadow: true }))
    .add(instances.custom(buildMineralQuartzGeometry(), { name: "waterfall-quartz-veins", transforms: waterfallQuartzTf, material: waterfallQuartzMat, castShadow: true, receiveShadow: true }))
    .add(leftBankGrass as unknown as AuraNodeInput)
    .add(rightBankGrass as unknown as AuraNodeInput)
    .add(westBankUnderstory as unknown as AuraNodeInput)
    .add(eastBankUnderstory as unknown as AuraNodeInput)
    .add(vsm)
    .addMany(treeNodes)
    .add(explorerNode)
    .add(meadow.node)
    .add(instances.custom(buildBirdGeometry(), { name: "valley-birds", transforms: zeroTf(birdCount), material: material.pbr({ color: "#ffffff", roughness: 0.78 }) }).runtime({ id: "valley-birds" }))
    .add(instances.sphere({ name: "meadow-motes", transforms: zeroTf(moteCount), material: material.pbr({ color: "#ffe49c", emissive: "#ffba42", emissiveIntensity: 3.4, roughness: 0.2 }) }).runtime({ id: "meadow-motes" }))
    .add(instances.custom(buildRainStreakGeometry(), { name: "rain-streaks", transforms: zeroTf(rainCount), material: material.pbr({ color: "#c2dcf4", emissive: "#8bb2d6", emissiveIntensity: 0.45, opacity: 0.42, transparent: true, roughness: 0.2 }) }).runtime({ id: "rain-streaks" }))
    .add(effects.bloom({ intensity: 0.28, threshold: 0.92, radius: 0.40 }))
    .add(effects.colorGrade({ contrast: 1.07, saturation: 1.08, vibrance: 0.14 }))
    .add(effects.vignette({ intensity: 0.22 }));

  const blend = { light: 0, rain: 0, wind: 0 };
  const birdTf: AuraTransformSpec[] = new Array(birdCount);
  const moteTf: AuraTransformSpec[] = new Array(moteCount);
  const rainTf: AuraTransformSpec[] = new Array(rainCount);

  function snapBlend(state: DirectingState) {
    blend.light = state.light === "lantern" ? 1 : 0;
    blend.rain = state.weather === "rain" ? 1 : 0;
    blend.wind = state.wind === "gust" ? 1 : 0;
  }

  function stepWorld(app: AuraApp, state: DirectingState, time: number, dt: number) {
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 4.5);
    blend.light = lerp(blend.light, state.light === "lantern" ? 1 : 0, k);
    blend.rain = lerp(blend.rain, state.weather === "rain" ? 1 : 0, k);
    blend.wind = lerp(blend.wind, state.wind === "gust" ? 1 : 0, k);
    const L = blend.light, R = blend.rain, W = blend.wind;
    const windStr = lerp(0.20, 1.24, W);
    const dayFactor = lerp(1.0, 0.06, L);

    const skyNode = app.nodes.get("sky-dome");
    if (skyNode?.setUniform) {
      for (const key of SKY_KEYS) {
        const a = skyCorners.sunClear[key]!, b = skyCorners.sunRain[key]!, c = skyCorners.lanClear[key]!, d = skyCorners.lanRain[key]!;
        const v: [number, number, number, number] = [0, 0, 0, 0];
        for (let i = 0; i < 4; i += 1) v[i] = lerp(lerp(a[i]!, b[i]!, R), lerp(c[i]!, d[i]!, R), L);
        if (key === "skyWind") { v[0] *= lerp(1, 2.8, W); v[1] *= lerp(1, 2.8, W); v[2] *= lerp(1, 2.4, W); }
        skyNode.setUniform(key, v);
      }
    }

    const sunColorLin = lerp3(lerp3([1.45, 1.02, 0.56], [0.58, 0.66, 0.78], R), [0.22, 0.34, 0.68], L);
    const skyColorLin = lerp3(lerp3([0.36, 0.60, 0.96], [0.22, 0.30, 0.40], R), lerp3([0.05, 0.10, 0.24], [0.04, 0.07, 0.15], R), L);
    const fogColorLin = lerp3(lerp3([0.46, 0.60, 0.78], [0.22, 0.28, 0.36], R), lerp3([0.045, 0.075, 0.15], [0.032, 0.052, 0.105], R), L);
    const sunHex = rgbToHex(lerp3(lerp3([1.0, 0.78, 0.52], [0.70, 0.76, 0.84], R), [0.46, 0.62, 0.96], L));
    const sunInt = lerp(lerp(3.4, 1.25, R), lerp(0.52, 0.28, R), L);
    app.nodes.get("sun")?.setLight?.({ color: sunHex, intensity: sunInt, position: lerp3([-42, 27.5, -63], [36, 34, -48], L) });
    app.nodes.get("hemi")?.setLight?.({
      skyColor: rgbToHex(lerp3(lerp3([0.48, 0.72, 0.96], [0.38, 0.45, 0.54], R), [0.14, 0.22, 0.44], L)),
      groundColor: rgbToHex(lerp3([0.24, 0.28, 0.19], [0.06, 0.08, 0.13], L)),
      intensity: lerp(lerp(0.76, 0.58, R), 0.34, L)
    });

    const flicker = 0.92 + 0.08 * Math.sin(time * 9.5) + 0.05 * Math.cos(time * 16.3);
    const shrinePower = lerp(0.35, 16.0, L) * flicker;
    const bridgeLanPower = lerp(0.25, 13.0, L) * flicker;
    const headlampPower = lerp(0.25, 11.5, L);
    const fwdX = Math.sin(explorer.yaw), fwdZ = Math.cos(explorer.yaw);
    const headPos: [number, number, number] = [explorer.x + fwdX * 1.45, explorer.y + 0.95, explorer.z + fwdZ * 1.45];
    const lanShrine: Vec4 = [shrineLightPos[0], shrineLightPos[1], shrineLightPos[2], shrinePower];
    const lanHead: Vec4 = [headPos[0], headPos[1], headPos[2], headlampPower];

    app.nodes.get("shrine-light")?.setLight?.({ intensity: lerp(0.9, 14.0, L) * flicker });
    app.nodes.get("bridge-light-l")?.setLight?.({ intensity: lerp(0.35, 6.2, L) * flicker });
    app.nodes.get("bridge-light-r")?.setLight?.({ intensity: lerp(0.35, 6.2, L) * flicker });
    app.nodes.get("headlamp-light")?.setPosition(headPos[0], headPos[1], headPos[2]);
    app.nodes.get("headlamp-light")?.setLight?.({ intensity: lerp(0.4, 7.8, L) });
    app.nodes.get("shrine-flame")?.setEmissive?.("#ff9d38", lerp(1.6, 8.5, L) * flicker);
    app.nodes.get("explorer-headlamp-l")?.setEmissive?.("#ffd78a", lerp(1.4, 7.5, L));
    app.nodes.get("explorer-headlamp-r")?.setEmissive?.("#ffd78a", lerp(1.4, 7.5, L));
    app.nodes.get("viaduct-beacons")?.setEmissive?.("#ff9430", lerp(0.4, 5.2, L));
    for (let i = 0; i < 4; i += 1) app.nodes.get(`bridge-core-${i}`)?.setEmissive?.("#ff9c38", lerp(1.1, 6.8, L) * flicker);

    const terrainH = app.nodes.get("terrain");
    terrainH?.setUniform?.("rainWetness", R);
    terrainH?.setUniform?.("sunColorFallback", sunColorLin);
    terrainH?.setUniform?.("skyColor", skyColorLin);
    terrainH?.setUniform?.("fogColor", fogColorLin);
    terrainH?.setUniform?.("fogParams", [lerp(36, 18, R), lerp(155, 92, R), lerp(0.44, 0.70, R), lerp(0.56, 0.78, R)]);
    terrainH?.setUniform?.("lanternA", lanShrine);
    terrainH?.setUniform?.("lanternB", lanHead);

    // River stays crystal turquoise in Low Sun and deep moody midnight sapphire-indigo in Lantern + Rain!
    const riverH = app.nodes.get("river");
    riverH?.setUniform?.("waterEnv", [windStr, R, dayFactor, 0]);
    riverH?.setUniform?.("shallowColor", lerp3(lerp3([0.06, 0.48, 0.50], [0.04, 0.24, 0.30], R), [0.010, 0.052, 0.095], L));
    riverH?.setUniform?.("deepColor", lerp3(lerp3([0.012, 0.085, 0.19], [0.009, 0.048, 0.115], R), [0.003, 0.014, 0.048], L));
    riverH?.setUniform?.("foamColor", lerp3([0.90, 0.97, 1.0], [0.32, 0.44, 0.64], L));
    riverH?.setUniform?.("sunColor", sunColorLin);
    riverH?.setUniform?.("skyHorizon", lerp3(lerp3([0.62, 0.68, 0.80], [0.24, 0.30, 0.38], R), [0.045, 0.085, 0.19], L));
    riverH?.setUniform?.("skyZenith", lerp3([0.09, 0.26, 0.60], [0.010, 0.024, 0.072], L));
    riverH?.setUniform?.("fogColor", fogColorLin);
    riverH?.setUniform?.("lanternA", [bridgeLanL[0], bridgeLanL[1], bridgeLanL[2], bridgeLanPower]);
    riverH?.setUniform?.("lanternB", [bridgeLanR[0], bridgeLanR[1], bridgeLanR[2], bridgeLanPower]);
    riverH?.setUniform?.("lanternC", lanShrine);

    const wfH = app.nodes.get("waterfall");
    wfH?.setUniform?.("wfParams", [lerp(1.0, 1.45, R), windStr, R, 0]);
    wfH?.setUniform?.("sunColor", sunColorLin);
    wfH?.setUniform?.("skyColor", skyColorLin);
    wfH?.setUniform?.("fogColor", fogColorLin);

    const mistH = app.nodes.get("waterfall-mist");
    mistH?.setUniform?.("mistEnv", [windStr, R, dayFactor, 0]);
    mistH?.setUniform?.("sunColor", sunColorLin);
    mistH?.setUniform?.("skyColor", skyColorLin);
    mistH?.setUniform?.("fogColor", fogColorLin);

    // Headlamp housing and beams track lighting mode
    const penH = app.nodes.get("explorer-pennant");
    penH?.setUniform?.("pennantEnv", [windStr, L, R, 0]);
    penH?.setUniform?.("sunColor", sunColorLin);
    penH?.setUniform?.("skyColor", skyColorLin);

    for (const spec of TREE_SPECS) {
      const tw = lerp(0.18, 1.18, W);
      for (const suffix of ["bark", "leaves"] as const) {
        const h = app.nodes.get(`${spec.id}-${suffix}`);
        h?.setUniform?.("u_windParams", [0.84, 0.54, tw, spec.canopyH]);
        h?.setUniform?.("u_sunColor", sunColorLin);
        h?.setUniform?.("u_skyColor", skyColorLin);
      }
    }

    const spd = Math.hypot(explorer.vx, explorer.vz);
    if (!isOnBridge(explorer.x, explorer.z)) {
      meadow.grass.stamp(explorer.x, explorer.z, spd > 0.2 ? 1.75 : 1.35, spd > 0.2 ? explorer.vx / spd : 0, spd > 0.2 ? explorer.vz / spd : 0, spd > 0.2 ? 0.98 : 0.55);
    }
    meadow.grass.step(Math.min(dt, 0.1), [explorer.x, explorer.z]);
    if (meadow.grass.handle.state.consumeDirtyRect() !== null) meadow.stateTex.needsUpdate = true;
    const grassH = app.nodes.get("meadow-grass");
    grassH?.setUniform?.("grassTime", time);
    grassH?.setUniform?.("stateExtent", [...meadow.grass.handle.state.packUniforms()]);
    grassH?.setUniform?.("windParams", [0.84, 0.54, windStr, lerp(0.14, 0.24, W)]);
    grassH?.setUniform?.("grassEnv", [R, L, 0, 0]);
    grassH?.setUniform?.("sunColor", sunColorLin);
    grassH?.setUniform?.("skyColor", skyColorLin);
    grassH?.setUniform?.("fogColor", fogColorLin);
    grassH?.setUniform?.("lanternA", lanShrine);
    grassH?.setUniform?.("lanternB", lanHead);

    const exNode = app.nodes.get("explorer");
    const inWater = isInWater(explorer.x, explorer.z);
    const pitch = inWater
      ? Math.sin(time * 3.1) * 0.025 - Math.min(0.055, spd * 0.0055)
      : Math.atan2(surfaceHeight(explorer.x - fwdX * 0.8, explorer.z - fwdZ * 0.8) - surfaceHeight(explorer.x + fwdX * 0.8, explorer.z + fwdZ * 0.8), 1.6);
    const roll = inWater ? Math.cos(time * 2.5) * 0.02 : -explorer.steerAngle * Math.min(0.14, spd * 0.015);
    exNode?.setPosition(explorer.x, explorer.y, explorer.z);
    exNode?.setRotation(pitch, explorer.yaw, roll);

    // Real front wheel steering + physically coupled 4-wheel rotation (wheel radius 0.352 m)
    app.nodes.get("wheel-steer-fl")?.setRotation(0, explorer.steerAngle, 0);
    app.nodes.get("wheel-steer-fr")?.setRotation(0, explorer.steerAngle, 0);
    app.nodes.get("wheel-spin-fl")?.setRotation(explorer.wheelSpin, 0, 0);
    app.nodes.get("wheel-spin-fr")?.setRotation(explorer.wheelSpin, 0, 0);
    app.nodes.get("wheel-spin-rl")?.setRotation(explorer.wheelSpin, 0, 0);
    app.nodes.get("wheel-spin-rr")?.setRotation(explorer.wheelSpin, 0, 0);

    // Physical submerged hull bow-wave, concentric water ripples & trailing Kelvin V-wake in river shader
    const subDepth = inWater ? Math.max(0, Math.min(1, (-0.08 - explorer.y) / 0.40)) : 0;
    riverH?.setUniform?.("carWakeA", [explorer.x, explorer.z, explorer.yaw, subDepth]);
    riverH?.setUniform?.("carWakeB", [spd, inWater ? 1 : 0, 0, 0]);

    for (let i = 0; i < birdCount; i += 1) {
      const ang = time * lerp(0.24, 0.46, W) + i * 0.54, rad = 11 + (i % 4) * 5.2;
      birdTf[i] = { position: [Math.cos(ang) * rad, 14.5 + (i % 3) * 2.4 + Math.sin(time * 2.2 + i) * 0.85, -18 + Math.sin(ang) * rad * 0.72], rotation: [Math.sin(time * 6 + i) * 0.14, -ang, 0.18 + W * 0.16], scale: 0.95 };
    }
    app.nodes.get("valley-birds")?.setInstances(birdTf);

    const moteScale = lerp(0.045, 0.085, L) * (1 - R * 0.65);
    for (let i = 0; i < moteCount; i += 1) {
      const ph = i * 2.31;
      const mx = Math.sin(ph * 1.7 + time * lerp(0.18, 0.62, W)) * 14 + (i % 3 === 0 ? SHRINE_POS[0] * 0.6 : 0);
      const mz = 4 + Math.cos(ph * 1.3 + time * 0.22) * 14;
      moteTf[i] = { position: [mx, valleyHeight(mx, mz) + 0.8 + ((Math.sin(time * 1.5 + ph) * 0.5 + 0.5) * 2.2), mz], scale: moteScale * (0.65 + 0.55 * Math.sin(time * 3.8 + ph)) };
    }
    app.nodes.get("meadow-motes")?.setInstances(moteTf);

    const rainNode = app.nodes.get("rain-streaks");
    if (R > 0.03) {
      rainNode?.setVisible(true);
      const tilt = lerp(0.06, 0.44, W), fallSpeed = lerp(19, 28, W);
      for (let i = 0; i < rainCount; i += 1) {
        const s1 = hashDet(i * 11 + 1), s2 = hashDet(i * 11 + 2), s3 = hashDet(i * 11 + 3);
        const yCycle = ((s3 * 22 - time * fallSpeed) % 22 + 22) % 22;
        rainTf[i] = { position: [explorer.x + (s1 - 0.5) * 34 + (22 - yCycle) * Math.sin(tilt), yCycle, explorer.z - 4 + (s2 - 0.5) * 34], rotation: [0, 0, tilt], scale: [1, lerp(0.4, 1.15, R), 1] };
      }
      rainNode?.setInstances(rainTf);
    } else {
      rainNode?.setVisible(false);
    }
  }

  const runtime: DirectingWorldRuntime = { sceneBuilder, vsm, acoustics, waterfallPos, explorer, shrinePos: shrineLightPos, blend, snapBlend, stepWorld };
  activeRuntime = runtime;
  return runtime;
}
