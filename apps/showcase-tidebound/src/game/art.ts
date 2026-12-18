/**
 * Tidebound: Echo Lagoon — original procedural coastal art and visual rig.
 *
 * Everything visible here is authored through @aura3d/engine public builders.
 * The primary subjects are connected multi-part assemblies, not single primitive
 * stand-ins. Repeated shoreline dressing is instanced for software WebGL2.
 */
import {
  camera,
  effects,
  geometry,
  group,
  instances,
  lines,
  looks,
  material,
  model,
  primitives,
  scene,
  world,
  type AuraApp,
  type AuraMaterialSpec,
  type AuraRuntimeNodeHandle,
  type AuraSceneNode,
  type AuraSceneSnapshot,
  type AuraTransformSpec,
  type AuraVec3,
  type AuraWaterHandle,
  type AuraWaterOptions
} from "@aura3d/engine";
import { assets } from "../aura-assets.js";
import { MESHY_ASSETS as MESHY_EXTRA } from "../meshy-extra-assets.js";
import {
  DEFAULT_SEED,
  TUNING,
  WORLD,
  clamp,
  damp,
  type Ellipse,
  type SimEvent,
  type SimState
} from "./contract.js";
import {
  buildBioluminescentReefNode,
  buildBotanicalHomeGroves,
  buildBotanicalMangroveGroves,
  buildCurlingShorelineFoamNode,
  buildLagoonFirefliesNode,
  buildSwimmingFishSchoolNodes,
  buildTropicalSeabirdFlockNode,
  buildTropicalShorelineBloomNodes,
  createLagoonSandMaterial,
  updateLagoonVisualUniforms,
  updateSwimmingFishSchools,
  updateTropicalSeabirdFlock
} from "./lagoonVisuals.js";
import { createTideboundV64Enhancements, type TideboundV64Runtime } from "./tideboundV64.js";

let sceneTideboundV64: TideboundV64Runtime | undefined;

const WATER_ID = "tidebound-water";
const LINE_SEGMENTS = 12;
const SPLASH_SLOTS = 6;
const MATERIAL_COUNT = 12;

const RUNTIME_IDS = [
  "boat",
  "player",
  "player-model",
  "player-pelvis",
  "player-torso",
  "player-head",
  "player-arm-l",
  "player-arm-r",
  "player-forearm-l",
  "player-forearm-r",
  "player-leg-l",
  "player-leg-r",
  "player-shin-l",
  "player-shin-r",
  "rod",
  "fish",
  "bobber",
  "bobber-ripple",
  "line",
  ...Array.from({ length: SPLASH_SLOTS }, (_, index) => `vfx-splash-${index}`)
] as const;

const SWELL_SPECS = [
  { wavelength: 13, amplitude: 0.064, offsetDeg: -14 },
  { wavelength: 9, amplitude: 0.088, offsetDeg: 0 },
  { wavelength: 5.6, amplitude: 0.054, offsetDeg: 24 },
  { wavelength: 3.4, amplitude: 0.032, offsetDeg: -33 },
  { wavelength: 2.2, amplitude: 0.018, offsetDeg: 51 }
] as const;
const SWELL_BEARING = Math.atan2(-0.94, 0.34);
const SWELL = SWELL_SPECS.map((spec, index) => {
  const direction = SWELL_BEARING + spec.offsetDeg * Math.PI / 180;
  const k = Math.PI * 2 / spec.wavelength;
  return {
    dx: Math.cos(direction),
    dz: Math.sin(direction),
    k,
    omega: 0.5 * Math.sqrt(9.81 * k),
    amplitude: spec.amplitude,
    phase: index * 1.7
  };
});
const SANDBARS: readonly Ellipse[] = [
  { x: 27, z: -25, rx: 6.5, rz: 2.4 },
  { x: 47, z: -7, rx: 5.2, rz: 2.8 },
  { x: 36, z: -29, rx: 7.2, rz: 2.1 },
  { x: 53, z: -19, rx: 4.4, rz: 2.5 },
  { x: 17, z: -7, rx: 4.6, rz: 2.2 },
  { x: 31, z: -22, rx: 4.8, rz: 2.3 },
  { x: 39, z: -11, rx: 4.2, rz: 2.2 }
];

const MAT = {
  terrain: createLagoonSandMaterial(),
  cork: material.physical({
    name: "tidebound natural cork and canvas",
    color: "#e6cfa0",
    roughness: 0.84,
    metalness: 0,
    clearcoat: 0
  }),
  leaf: material.physical({
    name: "tidebound coastal sedge and sea reed",
    color: "#4b8c4a",
    roughness: 0.74,
    metalness: 0,
    sheen: 0.34,
    sheenColor: "#9fd67a",
    doubleSided: true
  }),
  reedPlume: material.physical({
    name: "tidebound tawny coastal sea-oat plume",
    color: "#b89b64",
    roughness: 0.86,
    metalness: 0,
    sheen: 0.22,
    sheenColor: "#ead8ad"
  }),
  wood: material.physical({
    name: "tidebound salt-worn timber",
    color: "#9a6842",
    roughness: 0.62,
    metalness: 0,
    clearcoat: 0.24,
    clearcoatRoughness: 0.36,
    envMapIntensity: 1.15
  }),
  hull: material.physical({
    name: "tidebound painted teal",
    color: "#197c80",
    roughness: 0.3,
    metalness: 0.08,
    clearcoat: 0.72,
    clearcoatRoughness: 0.2,
    doubleSided: true
  }),
  dark: material.physical({
    name: "tidebound coastal basalt and hardware",
    color: "#384952",
    roughness: 0.66,
    metalness: 0.08,
    doubleSided: true
  }),
  coral: material.physical({
    name: "tidebound coral signal",
    color: "#e7684b",
    roughness: 0.42,
    metalness: 0,
    clearcoat: 0.4,
    clearcoatRoughness: 0.24,
    emissive: "#6b1f12",
    emissiveIntensity: 0.08
  }),
  foam: material.physical({
    name: "tidebound warm foam and line",
    color: "#ffffff",
    roughness: 0.32,
    metalness: 0,
    clearcoat: 0.3,
    clearcoatRoughness: 0.18,
    specularIntensity: 0.5,
    envMapIntensity: 0.42,
    alphaMode: "blend",
    opacity: 0.48,
    depthWrite: false,
    doubleSided: true
  })
} satisfies Readonly<Record<string, AuraMaterialSpec>>;

type SierraWaterOptions = AuraWaterOptions & {
  readonly optics?: "sierra" | "classic";
  readonly clarity?: number;
  readonly turbidity?: number;
  readonly windStrength?: number;
  readonly sunGlint?: number;
  readonly wake?: boolean;
};

type SierraWaterHandle = AuraWaterHandle & {
  ripple?(x: number, z: number, strength?: number, radius?: number): void;
  setWake?(id: string, x: number, z: number, dirX: number, dirZ: number, speed: number, beam?: number): void;
  clearWake?(id: string): void;
  sampleBuoyancy?(
    x: number,
    z: number,
    timeSeconds: number,
    length?: number,
    beam?: number,
    yawRad?: number
  ): {
    readonly height: number;
    readonly pitch: number;
    readonly roll: number;
    readonly normal: readonly [number, number, number];
  };
};

let sceneWaterHeight: ((x: number, z: number, timeSeconds: number) => number) | undefined;
let sceneWaterHandle: SierraWaterHandle | undefined;

interface LoftStation {
  readonly x: number;
  readonly cy: number;
  readonly ry: number;
  readonly rz: number;
}

interface SplashSlot {
  handle: AuraRuntimeNodeHandle | undefined;
  active: boolean;
  age: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  strength: number;
}

export interface TideboundArtEvidence {
  readonly kind: "tidebound-procedural-art-rig";
  readonly procedural: true;
  readonly materialCount: number;
  readonly waterId: string;
  readonly waterSampler: "world-water+procedural-normals";
  readonly requiredRuntimeIds: readonly string[];
  readonly runtimeIds: readonly string[];
  readonly missingRuntimeIds: readonly string[];
  readonly frames: number;
  readonly linePoints: number;
  readonly activeVfx: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly errors: readonly string[];
  readonly recentEvents: readonly { readonly event: SimEvent; readonly time: number }[];
  readonly last: {
    readonly mode: SimState["mode"];
    readonly phase: SimState["phase"];
    readonly boat: readonly [number, number, number];
    readonly player: readonly [number, number, number];
    readonly fish: readonly [number, number, number];
    readonly bobberVisible: boolean;
    readonly lineVisible: boolean;
    readonly fishVisible: boolean;
    readonly boatWaterY: number;
    readonly rodTip: AuraVec3;
  } | null;
}

export interface TideboundArtRig {
  update(state: SimState, dt: number, events?: readonly SimEvent[]): void;
  reset(): void;
  evidence(): TideboundArtEvidence;
}

function rng(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function rgba(hex: string): readonly [number, number, number, number] {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255, 1];
}

function mixColor(a: string, b: string, t: number): readonly [number, number, number, number] {
  const ca = rgba(a);
  const cb = rgba(b);
  return [
    ca[0] + (cb[0] - ca[0]) * t,
    ca[1] + (cb[1] - ca[1]) * t,
    ca[2] + (cb[2] - ca[2]) * t,
    1
  ];
}

function linearChannel(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function mixLinearColor(a: string, b: string, t: number): readonly [number, number, number, number] {
  const ca = rgba(a);
  const cb = rgba(b);
  return [
    linearChannel(ca[0] + (cb[0] - ca[0]) * t),
    linearChannel(ca[1] + (cb[1] - ca[1]) * t),
    linearChannel(ca[2] + (cb[2] - ca[2]) * t),
    1
  ];
}

function smooth(value: number): number {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

function smoothstep(min: number, max: number, value: number): number {
  const t = clamp((value - min) / Math.max(0.00001, max - min), 0, 1);
  return t * t * (3 - 2 * t);
}

function seabedHeightAt(x: number, z: number): number {
  let shallows = 0;
  for (const ellipse of [WORLD.home, ...WORLD.mangroves]) {
    const distance = Math.hypot((x - ellipse.x) / ellipse.rx, (z - ellipse.z) / ellipse.rz);
    shallows = Math.max(shallows, clamp((1.85 - distance) / 0.85, 0, 1));
  }
  let sandbarRise = 0;
  for (const bar of SANDBARS) {
    const d = Math.hypot((x - bar.x) / bar.rx, (z - bar.z) / bar.rz);
    sandbarRise = Math.max(sandbarRise, smoothstep(1.35, 0.25, d));
  }
  const lagoonDistance = Math.hypot(
    (x - WORLD.lagoon.x) / WORLD.lagoon.rx,
    (z - WORLD.lagoon.z) / WORLD.lagoon.rz
  );
  const channelDeep = -3.65 + shallows * 3.35 + sandbarRise * 2.2 - clamp(1 - lagoonDistance, 0, 1) * 0.65;
  return Math.min(
    -0.14,
    channelDeep
      + Math.sin(x * 0.17 + WORLD.lagoon.z) * 0.11
      + Math.cos(z * 0.21 - WORLD.lagoon.x) * 0.09
  );
}

function waterFieldAt(x: number, z: number) {
  let shallows = 0;
  for (const ellipse of [WORLD.home, ...WORLD.mangroves]) {
    const distance = Math.hypot((x - ellipse.x) / ellipse.rx, (z - ellipse.z) / ellipse.rz);
    shallows = Math.max(shallows, clamp((1.85 - distance) / 0.85, 0, 1));
  }
  let depth = Math.max(-seabedHeightAt(x, z), 0);
  let shore = shallows;
  for (const sandbar of SANDBARS) {
    const distance = Math.hypot((x - sandbar.x) / sandbar.rx, (z - sandbar.z) / sandbar.rz);
    if (distance < 1.35) {
      shore = Math.max(shore, clamp((1.35 - distance) / 0.75, 0, 1));
      depth = Math.min(depth, Math.max(0.04, (distance - 0.5) * 0.32));
    }
  }
  const lagoonDistance = Math.hypot(
    (x - WORLD.lagoon.x) / WORLD.lagoon.rx,
    (z - WORLD.lagoon.z) / WORLD.lagoon.rz
  );
  const lagoonMask = 1 - smoothstep(0.7, 1.15, lagoonDistance);
  const shade = clamp((1 - shallows) * 0.65 + lagoonMask * 0.35, 0, 1);
  const energy = (1 - 0.65 * shade)
    * (0.22 + 0.78 * smoothstep(0.1, 1.4, depth))
    * (1 - 0.4 * lagoonMask);
  return { depth, shore, shade, energy, lagoonMask };
}

function sampleSwell(x: number, z: number, time: number, energy: number) {
  let height = 0;
  let slopeX = 0;
  let slopeZ = 0;
  for (const wave of SWELL) {
    const phase = (x * wave.dx + z * wave.dz) * wave.k - time * wave.omega + wave.phase;
    height += Math.sin(phase) * wave.amplitude;
    const slope = Math.cos(phase) * wave.amplitude * wave.k;
    slopeX += slope * wave.dx;
    slopeZ += slope * wave.dz;
  }
  return { height: height * energy, slopeX: slopeX * energy, slopeZ: slopeZ * energy };
}

function fallbackWaterHeight(x: number, z: number, time: number): number {
  return sampleSwell(x, z, time, waterFieldAt(x, z).energy).height;
}

function islandGeometry(rx: number, rz: number, topY: number, seed: number, sandOnly = false) {
  const segments = 48;
  const rings = [0.18, 0.38, 0.6, 0.8, 0.95, 1.04] as const;
  const positions: number[] = [0, topY, 0];
  const colors: number[] = [...rgba(sandOnly ? "#e0c993" : "#718f50")];
  const indices: number[] = [];
  const beachY = Math.min(0.16, topY - 0.08);

  for (const radius of rings) {
    for (let segment = 0; segment < segments; segment += 1) {
      const angle = (segment / segments) * Math.PI * 2;
      const irregular = 1 + Math.sin(angle * 3 + seed) * 0.035 + Math.sin(angle * 7 + seed * 0.7) * 0.02;
      const y = sandOnly
        ? topY - radius * 0.2 + Math.sin(angle * 4 + seed) * 0.014
        : radius <= 0.6
          ? topY + Math.sin(angle * 4 + seed) * 0.018
          : radius <= 0.8
            ? topY - 0.07
            : radius <= 0.95
              ? beachY + 0.05
              : radius <= 1.04
                ? 0.055
                : -0.3;
      positions.push(Math.cos(angle) * rx * radius * irregular, y, Math.sin(angle) * rz * radius * irregular);
      const color = sandOnly
        ? mixLinearColor("#c8b382", "#6e9e90", radius * 0.72)
        : radius <= 0.6
          ? rgba("#486930")
          : radius <= 0.8
            ? mixColor("#486930", "#a68b56", (radius - 0.6) / 0.2)
            : radius <= 0.95
              ? rgba("#a68b56")
              : mixColor("#a68b56", "#5e4c2e", radius <= 1.04 ? 0.65 : 1);
      colors.push(...color);
    }
  }

  for (let segment = 0; segment < segments; segment += 1) {
    const current = 1 + segment;
    const next = 1 + ((segment + 1) % segments);
    indices.push(0, next, current);
  }

  for (let ring = 0; ring < rings.length - 1; ring += 1) {
    const inner = 1 + ring * segments;
    const outer = inner + segments;
    for (let segment = 0; segment < segments; segment += 1) {
      const next = (segment + 1) % segments;
      const innerCurrent = inner + segment;
      const innerNext = inner + next;
      const outerCurrent = outer + segment;
      const outerNext = outer + next;
      indices.push(innerCurrent, outerNext, outerCurrent, innerCurrent, innerNext, outerNext);
    }
  }

  const base = geometry.define({ positions, colors, indices });
  return geometry.define({ positions, colors, indices, normals: geometry.computeNormals(base) });
}

function loftGeometry(stations: readonly LoftStation[], radialSegments: number) {
  const positions: number[] = [];
  const indices: number[] = [];

  for (const station of stations) {
    for (let segment = 0; segment < radialSegments; segment += 1) {
      const angle = (segment / radialSegments) * Math.PI * 2;
      positions.push(
        station.x,
        station.cy + Math.sin(angle) * station.ry,
        Math.cos(angle) * station.rz
      );
    }
  }

  for (let station = 0; station < stations.length - 1; station += 1) {
    for (let segment = 0; segment < radialSegments; segment += 1) {
      const next = (segment + 1) % radialSegments;
      const a = station * radialSegments + segment;
      const b = (station + 1) * radialSegments + segment;
      const c = (station + 1) * radialSegments + next;
      const d = station * radialSegments + next;
      indices.push(a, b, d, b, c, d);
    }
  }

  const sternCenter = positions.length / 3;
  const stern = stations[0]!;
  positions.push(stern.x, stern.cy, 0);
  const bowCenter = positions.length / 3;
  const bow = stations[stations.length - 1]!;
  positions.push(bow.x, bow.cy, 0);
  const lastRing = (stations.length - 1) * radialSegments;
  for (let segment = 0; segment < radialSegments; segment += 1) {
    const next = (segment + 1) % radialSegments;
    indices.push(sternCenter, segment, next);
    indices.push(bowCenter, lastRing + next, lastRing + segment);
  }

  const base = geometry.define({ positions, indices });
  return geometry.define({ positions, indices, normals: geometry.computeNormals(base) });
}

function islandNode(name: string, ellipse: Ellipse, topY: number, seed: number, runtimeId?: string) {
  const node = geometry.custom(islandGeometry(ellipse.rx, ellipse.rz, topY, seed), {
    name,
    material: MAT.terrain,
    castShadow: true,
    receiveShadow: true
  }).position(ellipse.x, 0, ellipse.z);
  return runtimeId ? node.runtime({ id: runtimeId, mutable: true }) : node;
}

function seabedGeometry() {
  const minX = -52;
  const maxX = 68;
  const minZ = -52;
  const maxZ = 38;
  const columns = 88;
  const rows = 68;
  const positions: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  for (let row = 0; row <= rows; row += 1) {
    const z = minZ + (row / rows) * (maxZ - minZ);
    for (let column = 0; column <= columns; column += 1) {
      const x = minX + (column / columns) * (maxX - minX);
      const depth = Math.max(-seabedHeightAt(x, z), 0);
      const ripple = Math.sin((x * 0.83 + z * 0.55) * 2.2) * 0.04;
      const shallowMix = clamp(1 - depth / 3.4 + ripple, 0, 1);
      positions.push(x, seabedHeightAt(x, z), z);
      colors.push(...mixLinearColor("#1e6274", "#d6c89e", shallowMix));
    }
  }

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const a = row * (columns + 1) + column;
      const b = a + columns + 1;
      const c = a + 1;
      const d = b + 1;
      indices.push(a, b, c, c, b, d);
    }
  }

  const base = geometry.define({ positions, colors, indices });
  return geometry.define({ positions, colors, indices, normals: geometry.computeNormals(base) });
}

function buildSubmergedNodes() {
  const random = rng(DEFAULT_SEED ^ 0x5ea7);
  const seabed = geometry.custom(seabedGeometry(), {
    name: "lagoon sand seabed",
    material: MAT.terrain,
    castShadow: false,
    receiveShadow: true
  }).runtime({ id: "lagoon-seabed", mutable: true });
  const sandbarNodes = SANDBARS.map((ellipse, index) => geometry.custom(
    islandGeometry(ellipse.rx, ellipse.rz, -0.58 - (index % 3) * 0.12, DEFAULT_SEED + index * 53, true),
    {
      name: `submerged sandbar ${index}`,
      material: MAT.terrain,
      castShadow: false,
      receiveShadow: true
    }
  ).position(ellipse.x, 0, ellipse.z).runtime({ id: `lagoon-sandbar-${index}`, mutable: true }));

  const rocks: AuraTransformSpec[] = [];
  for (let index = 0; index < 34; index += 1) {
    const angle = random() * Math.PI * 2;
    const radius = Math.sqrt(random()) * 0.88;
    const size = 0.24 + random() * 0.72;
    rocks.push({
      position: [
        WORLD.lagoon.x + Math.cos(angle) * WORLD.lagoon.rx * radius,
        -0.62 + random() * 0.22,
        WORLD.lagoon.z + Math.sin(angle) * WORLD.lagoon.rz * radius
      ],
      rotation: [random() * 0.5, random() * Math.PI, random() * 0.4],
      scale: [size * (0.9 + random() * 0.5), size * (0.5 + random() * 0.35), size * (0.8 + random() * 0.45)]
    });
  }
  for (let index = 0; index < 20; index += 1) {
    const t = random();
    const size = 0.2 + random() * 0.58;
    rocks.push({
      position: [-1 + t * 37, -0.72 + random() * 0.2, -4 - t * 10 + Math.sin(t * Math.PI * 2) * 2.2],
      rotation: [random() * 0.6, random() * Math.PI, random() * 0.5],
      scale: [size * 1.2, size * 0.62, size]
    });
  }

  return [
    seabed,
    ...sandbarNodes,
    buildBioluminescentReefNode(seabedHeightAt),
    instances.model(MESHY_EXTRA.tbMeshyLagoonRock, {
      name: "underwater rocks",
      scaleMode: "world",
      role: "setDressing",
      transforms: rocks,
      castShadow: false,
      receiveShadow: true
    }),
    ...buildSwimmingFishSchoolNodes()
  ];
}

function buildCoconutPalmNodes() {
  return [...buildBotanicalHomeGroves()];
}

function buildDockNodes() {
  const dx = WORLD.dock.b.x - WORLD.dock.a.x;
  const dz = WORLD.dock.b.z - WORLD.dock.a.z;
  const length = Math.hypot(dx, dz);
  const ux = dx / length;
  const uz = dz / length;
  const px = -uz;
  const pz = ux;
  const angle = Math.atan2(dz, dx);
  const yaw = -angle;
  const planks: AuraTransformSpec[] = [];
  const posts: AuraTransformSpec[] = [];
  const rails: AuraTransformSpec[] = [];
  const count = Math.ceil(length / 0.46);

  for (let index = 0; index < count; index += 1) {
    const t = (index + 0.5) / count;
    const x = WORLD.dock.a.x + dx * t;
    const z = WORLD.dock.a.z + dz * t;
    planks.push({
      position: [x, WORLD.dockY, z],
      rotation: [0, yaw, 0],
      scale: [length / count - 0.035, 0.12, WORLD.dock.width]
    });
  }

  for (let index = 0; index <= 4; index += 1) {
    const t = index / 4;
    const x = WORLD.dock.a.x + dx * t;
    const z = WORLD.dock.a.z + dz * t;
    for (const side of [-1, 1]) {
      posts.push({
        position: [x + px * side * (WORLD.dock.width * 0.43), 0.36, z + pz * side * (WORLD.dock.width * 0.43)],
        rotation: [0, yaw, 0],
        scale: [0.18, 1.45, 0.18]
      });
    }
  }

  for (const side of [-1, 1]) {
    rails.push({
      position: [
        (WORLD.dock.a.x + WORLD.dock.b.x) * 0.5 + px * side * (WORLD.dock.width * 0.43),
        WORLD.dockY + 0.09,
        (WORLD.dock.a.z + WORLD.dock.b.z) * 0.5 + pz * side * (WORLD.dock.width * 0.43)
      ],
      rotation: [0, yaw, 0],
      scale: [length, 0.08, 0.08]
    });
  }

  return [
    instances.box({
      name: "dock planks",
      size: [1, 1, 1],
      material: MAT.wood,
      transforms: planks,
      castShadow: true,
      receiveShadow: true
    }),
    instances.cylinder({
      name: "dock pilings",
      size: [1, 1, 1],
      material: MAT.wood,
      transforms: posts,
      params: { radialSegments: 8 },
      castShadow: true,
      receiveShadow: true
    }),
    instances.box({
      name: "dock edge rails",
      size: [1, 1, 1],
      material: MAT.dark,
      transforms: rails,
      castShadow: true
    })
  ];
}

function buildTackleShack() {
  const heading = Math.atan2(WORLD.dock.a.z - WORLD.shop.z, WORLD.dock.a.x - WORLD.shop.x);
  return group("tackle shack", [
    model(assets.tbMeshyShack, {
      name: "meshy tackle shack",
      castShadow: true,
      receiveShadow: true
    }).position(0, 2.38, 0).rotation(0, Math.PI * 0.5, 0).scale(2.7),
    model(assets.tbMeshyMerchant, {
      name: "meshy shopkeeper mara",
      castShadow: true,
      receiveShadow: true
    }).position(2.9, 0.88, 1.55).rotation(0, Math.PI * 0.45, 0).scale(0.95)
  ], {
    position: [WORLD.shop.x, WORLD.groundY, WORLD.shop.z],
    rotation: [0, -heading, 0]
  });
}

function _legacyBuildTackleShackUnused() {
  const heading = Math.atan2(WORLD.dock.a.z - WORLD.shop.z, WORLD.dock.a.x - WORLD.shop.x);
  const shack = group("tackle shack", [
    primitives.roundedBox({
      name: "shack floor",
      size: [3.7, 0.18, 3.1],
      position: [0, 0.09, 0],
      material: MAT.wood,
      params: { radius: 0.05, widthSegments: 2 }
    }),
    primitives.box({
      name: "shack back wall",
      size: [0.16, 2.15, 3],
      position: [-1.68, 1.17, 0],
      material: MAT.wood
    }),
    primitives.box({
      name: "shack left wall",
      size: [3.3, 2.15, 0.16],
      position: [0, 1.17, -1.46],
      material: MAT.wood
    }),
    primitives.box({
      name: "shack right wall",
      size: [3.3, 2.15, 0.16],
      position: [0, 1.17, 1.46],
      material: MAT.wood
    }),
    primitives.box({
      name: "shack front pier",
      size: [0.16, 2.15, 0.82],
      position: [1.68, 1.17, -1.08],
      material: MAT.wood
    }),
    primitives.box({
      name: "shack front corner",
      size: [0.16, 2.15, 0.82],
      position: [1.68, 1.17, 1.08],
      material: MAT.wood
    }),
    primitives.box({
      name: "shack lintel",
      size: [0.16, 0.42, 1.35],
      position: [1.68, 2.03, 0],
      material: MAT.wood
    }),
    primitives.roundedBox({
      name: "shack door",
      size: [0.1, 1.62, 1.18],
      position: [1.71, 0.98, 0],
      material: MAT.hull,
      params: { radius: 0.04, widthSegments: 2 }
    }),
    primitives.box({
      name: "shack door glass",
      size: [0.04, 0.58, 0.72],
      position: [1.78, 1.28, 0],
      material: MAT.dark
    }),
    primitives.box({
      name: "shack side window",
      size: [0.72, 0.62, 0.04],
      position: [-0.55, 1.35, 1.56],
      material: MAT.dark
    }),
    primitives.box({
      name: "shack roof port",
      size: [4.05, 0.14, 1.92],
      position: [0, 2.38, -0.83],
      rotation: [0.43, 0, 0],
      material: MAT.hull
    }),
    primitives.box({
      name: "shack roof starboard",
      size: [4.05, 0.14, 1.92],
      position: [0, 2.38, 0.83],
      rotation: [-0.43, 0, 0],
      material: MAT.hull
    }),
    primitives.roundedBox({
      name: "shack awning",
      size: [1.25, 0.09, 2.55],
      position: [2.12, 1.95, 0],
      rotation: [0, 0, -0.12],
      material: MAT.terrain,
      params: { radius: 0.03, widthSegments: 2 }
    }),
    primitives.roundedBox({
      name: "shack sign board",
      size: [0.12, 0.62, 1.35],
      position: [2.05, 1.55, 0],
      material: MAT.wood,
      params: { radius: 0.04, widthSegments: 2 }
    }),
    primitives.extrude({
      name: "shack fish sign",
      params: {
        shape: [[-0.36, 0], [-0.12, 0.16], [0.22, 0.1], [0.36, 0], [0.22, -0.1], [-0.12, -0.16]],
        depth: 0.035,
        bevelEnabled: false
      },
      position: [2.13, 1.55, 0],
      rotation: [0, Math.PI * 0.5, 0],
      material: MAT.coral
    }),
    primitives.roundedBox({
      name: "shack bait crate",
      size: [0.72, 0.52, 0.62],
      position: [2.35, 0.26, -1.15],
      material: MAT.wood,
      params: { radius: 0.04, widthSegments: 2 }
    }),
    primitives.roundedBox({
      name: "shack tackle crate",
      size: [0.62, 0.42, 0.58],
      position: [2.25, 0.21, 1.18],
      material: MAT.coral,
      params: { radius: 0.04, widthSegments: 2 }
    }),
    primitives.cylinder({
      name: "shack rod rack",
      size: [0.07, 1.65, 0.07],
      position: [-1.95, 1.0, 0.92],
      rotation: [0.12, 0, -0.18],
      material: MAT.dark
    }),
    primitives.cylinder({
      name: "shack net handle",
      size: [0.045, 1.45, 0.045],
      position: [-1.92, 0.92, 0.55],
      rotation: [-0.16, 0, 0.22],
      material: MAT.wood
    }),
    primitives.torus({
      name: "shack net hoop",
      size: [0.58, 0.58, 0.05],
      position: [-1.74, 1.53, 0.55],
      rotation: [0, Math.PI * 0.5, 0],
      params: { tube: 0.035, radialSegments: 8, tubularSegments: 20 },
      material: MAT.dark
    })
  ], {
    position: [WORLD.shop.x, WORLD.groundY, WORLD.shop.z],
    rotation: [0, -heading, 0]
  });
  return shack;
}

function buildMangroveNodes() {
  const islands = WORLD.mangroves.map((ellipse, ellipseIndex) =>
    islandNode(
      `mangrove island ${ellipseIndex}`,
      ellipse,
      0.24,
      DEFAULT_SEED + ellipseIndex * 97,
      `lagoon-mangrove-island-${ellipseIndex}`
    )
  );
  return [...islands, ...buildBotanicalMangroveGroves()];
}

function buildShoreDressingNodes() {
  const random = rng(DEFAULT_SEED ^ 0x2f19a);
  const rocks: AuraTransformSpec[] = [];
  const reedStems: AuraTransformSpec[] = [];
  const reedHeads: AuraTransformSpec[] = [];
  const land: readonly { readonly ellipse: Ellipse; readonly topY: number; readonly count: number }[] = [
    { ellipse: WORLD.home, topY: WORLD.groundY, count: 36 },
    ...WORLD.mangroves.map((ellipse) => ({ ellipse, topY: 0.27, count: 18 }))
  ];

  for (const patch of land) {
    for (let index = 0; index < patch.count; index += 1) {
      const angle = random() * Math.PI * 2;
      const radius = 0.88 + random() * 0.17;
      const x = patch.ellipse.x + Math.cos(angle) * patch.ellipse.rx * radius;
      const z = patch.ellipse.z + Math.sin(angle) * patch.ellipse.rz * radius;
      const size = 0.3 + random() * 0.72;
      rocks.push({
        position: [x, 0.1 + random() * 0.14, z],
        rotation: [random() * 0.5, random() * Math.PI, random() * 0.4],
        scale: [size * (0.9 + random() * 0.5), size * (0.48 + random() * 0.35), size * (0.75 + random() * 0.45)]
      });
    }

    const reedClusters = patch.ellipse === WORLD.home ? 24 : 12;
    for (let cluster = 0; cluster < reedClusters; cluster += 1) {
      const angle = random() * Math.PI * 2;
      const radius = 0.74 + random() * 0.2;
      const cx = patch.ellipse.x + Math.cos(angle) * patch.ellipse.rx * radius;
      const cz = patch.ellipse.z + Math.sin(angle) * patch.ellipse.rz * radius;
      for (let stem = 0; stem < 5; stem += 1) {
        const x = cx + (random() - 0.5) * 0.45;
        const z = cz + (random() - 0.5) * 0.45;
        const height = 0.48 + random() * 0.58;
        const lean = (random() - 0.5) * 0.24;
        reedStems.push({
          position: [x, patch.topY - 0.02 + height * 0.5, z],
          rotation: [lean, random() * Math.PI, lean],
          scale: [0.028, height, 0.028]
        });
        reedHeads.push({
          position: [x + lean * height, patch.topY + height, z],
          rotation: [lean, 0, lean],
          scale: [0.055, 0.18, 0.055]
        });
      }
    }
  }

  return [
    instances.sphere({
      name: "shore rocks",
      size: [1, 1, 1],
      material: MAT.dark,
      transforms: rocks,
      params: { widthSegments: 8, heightSegments: 5 },
      castShadow: true,
      receiveShadow: true
    }),
    instances.cylinder({
      name: "reed stems",
      size: [1, 1, 1],
      material: MAT.leaf,
      transforms: reedStems,
      params: { radialSegments: 5 },
      castShadow: false,
      receiveShadow: true
    }),
    instances.sphere({
      name: "reed heads",
      size: [1, 1, 1],
      material: MAT.reedPlume,
      transforms: reedHeads,
      params: { widthSegments: 7, heightSegments: 5 },
      castShadow: false
    })
  ];
}

function buildBirds() {
  return [buildTropicalSeabirdFlockNode()];
}

function buildBoat() {
  return group("boat", [
    // 6.0 pass 2: a varnished full clearcoat on the hull, so it catches the sunset sky and the SSR lagoon.
    model(assets.tbMeshySkiff, {
      name: "meshy skiff",
      castShadow: true,
      receiveShadow: true,
      materialOverrides: [{ clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 1.6 }]
    }).position(0, 0.28, 0).rotation(0, Math.PI, 0).scale(2.25)
  ], {
    position: [WORLD.boatSpawn.x, 0, WORLD.boatSpawn.z],
    rotation: [0, -WORLD.boatSpawn.heading, 0]
  }).runtime({ id: "boat" });
}

function _legacyBuildBoatUnused() {
  const hull = loftGeometry([
    { x: -1.72, cy: 0.05, ry: 0.18, rz: 0.16 },
    { x: -1.35, cy: 0.08, ry: 0.31, rz: 0.5 },
    { x: -0.72, cy: 0.07, ry: 0.39, rz: 0.72 },
    { x: 0.05, cy: 0.06, ry: 0.41, rz: 0.78 },
    { x: 0.82, cy: 0.05, ry: 0.36, rz: 0.66 },
    { x: 1.38, cy: 0.03, ry: 0.27, rz: 0.4 },
    { x: 1.72, cy: 0.02, ry: 0.1, rz: 0.06 }
  ], 12);

  return group("boat", [
    geometry.custom(hull, {
      name: "boat custom hull",
      material: MAT.hull,
      castShadow: true,
      receiveShadow: true
    }),
    primitives.roundedBox({
      name: "boat deck",
      size: [2.55, 0.1, 1.16],
      position: [-0.02, 0.31, 0],
      material: MAT.terrain,
      params: { radius: 0.08, widthSegments: 2 },
      castShadow: true,
      receiveShadow: true
    }),
    primitives.tube({
      name: "boat port gunwale",
      params: {
        path: [[-1.55, 0.28, -0.28], [-1.05, 0.43, -0.62], [0.1, 0.47, -0.74], [1.18, 0.36, -0.48], [1.58, 0.2, -0.08]],
        radius: 0.045,
        tubularSegments: 20,
        radialSegments: 6
      },
      material: MAT.terrain,
      castShadow: true
    }),
    primitives.tube({
      name: "boat starboard gunwale",
      params: {
        path: [[-1.55, 0.28, 0.28], [-1.05, 0.43, 0.62], [0.1, 0.47, 0.74], [1.18, 0.36, 0.48], [1.58, 0.2, 0.08]],
        radius: 0.045,
        tubularSegments: 20,
        radialSegments: 6
      },
      material: MAT.terrain,
      castShadow: true
    }),
    primitives.roundedBox({
      name: "boat stern seat",
      size: [0.38, 0.14, 1.2],
      position: [-0.72, 0.48, 0],
      material: MAT.wood,
      params: { radius: 0.04, widthSegments: 2 }
    }),
    primitives.roundedBox({
      name: "boat bow seat",
      size: [0.38, 0.14, 1.08],
      position: [0.72, 0.46, 0],
      material: MAT.wood,
      params: { radius: 0.04, widthSegments: 2 }
    }),
    primitives.roundedBox({
      name: "boat console",
      size: [0.46, 0.48, 0.5],
      position: [0.48, 0.61, 0],
      material: MAT.hull,
      params: { radius: 0.06, widthSegments: 2 }
    }),
    primitives.box({
      name: "boat console dial",
      size: [0.03, 0.18, 0.24],
      position: [0.22, 0.68, 0],
      material: MAT.dark
    }),
    primitives.tube({
      name: "boat tiller",
      params: { path: [[-0.05, 0.52, 0], [-0.55, 0.63, 0.02], [-0.92, 0.72, 0.04]], radius: 0.035, tubularSegments: 8, radialSegments: 6 },
      material: MAT.dark
    }),
    primitives.roundedBox({
      name: "boat outboard",
      size: [0.36, 0.62, 0.42],
      position: [-1.62, 0.02, 0],
      material: MAT.dark,
      params: { radius: 0.07, widthSegments: 2 }
    }),
    primitives.cylinder({
      name: "boat outboard shaft",
      size: [0.09, 0.62, 0.09],
      position: [-1.7, -0.45, 0],
      material: MAT.dark
    }),
    primitives.torus({
      name: "boat propeller",
      size: [0.34, 0.34, 0.08],
      position: [-1.73, -0.73, 0],
      rotation: [0, Math.PI * 0.5, 0],
      params: { tube: 0.035, radialSegments: 6, tubularSegments: 16 },
      material: MAT.dark
    }),
    primitives.roundedBox({
      name: "boat fuel tank",
      size: [0.52, 0.34, 0.34],
      position: [-0.98, 0.5, 0.28],
      material: MAT.coral,
      params: { radius: 0.05, widthSegments: 2 }
    }),
    primitives.torus({
      name: "boat life ring",
      size: [0.52, 0.52, 0.08],
      position: [-0.28, 0.64, 0.69],
      rotation: [Math.PI * 0.5, 0, 0],
      params: { tube: 0.075, radialSegments: 8, tubularSegments: 20 },
      material: MAT.foam,
      castShadow: false
    }),
    primitives.cylinder({
      name: "boat bow cleat",
      size: [0.08, 0.22, 0.08],
      position: [1.32, 0.43, 0],
      material: MAT.dark
    })
  ], {
    position: [WORLD.boatSpawn.x, 0, WORLD.boatSpawn.z],
    rotation: [0, -WORLD.boatSpawn.heading, 0]
  }).runtime({ id: "boat" });
}

function buildPlayer() {
  const makeLimbAnchor = (id: string) => group(id, []).runtime({ id });
  const torso = group("player torso", [
    makeLimbAnchor("player-head"),
    group("player arm l", [makeLimbAnchor("player-forearm-l")]).runtime({ id: "player-arm-l" }),
    group("player arm r", [makeLimbAnchor("player-forearm-r")]).runtime({ id: "player-arm-r" })
  ]).runtime({ id: "player-torso" });
  const pelvis = group("player pelvis", [
    torso,
    group("player leg l", [makeLimbAnchor("player-shin-l")]).runtime({ id: "player-leg-l" }),
    group("player leg r", [makeLimbAnchor("player-shin-r")]).runtime({ id: "player-leg-r" })
  ]).runtime({ id: "player-pelvis" });

  return group("player", [
    model(assets.tbMeshyAngler, {
      name: "meshy angler",
      castShadow: true,
      receiveShadow: true
    }).position(0, -0.95, 0).rotation(0, Math.PI * 0.5, 0).scale(1)
      // Match the rig's initial clip so the first demo restart doesn't switch
      // from the static bind pose to a newly allocated animated skin palette.
      .animate({ clip: "Idle", loop: true, speed: 1 })
      .runtime({ id: "player-model" }),
    pelvis
  ], {
    position: [WORLD.playerSpawn.x, WORLD.groundY + 0.95, WORLD.playerSpawn.z],
    rotation: [0, -WORLD.playerSpawn.heading, 0]
  }).runtime({ id: "player" });
}

function _legacyBuildPlayerUnused() {
  const pelvisMesh = primitives.roundedBox({
    name: "player pelvis mesh",
    size: [0.3, 0.22, 0.42],
    material: MAT.dark,
    params: { radius: 0.06, widthSegments: 2 }
  });
  const torsoMesh = primitives.capsule({
    name: "player torso mesh",
    size: [0.46, 0.62, 0.34],
    position: [0, 0.33, 0],
    material: MAT.hull,
    params: { radialSegments: 10, capSegments: 5 }
  });
  const collar = primitives.cylinder({
    name: "player collar",
    size: [0.2, 0.12, 0.2],
    position: [0, 0.64, 0],
    material: MAT.terrain
  });

  const head = group("player head", [
    primitives.sphere({
      name: "player head mesh",
      size: [0.32, 0.34, 0.3],
      position: [0, 0.12, 0],
      material: MAT.terrain,
      params: { widthSegments: 14, heightSegments: 9 }
    }),
    primitives.cylinder({
      name: "player hat brim",
      size: [0.5, 0.05, 0.5],
      position: [0, 0.28, 0],
      material: MAT.terrain,
      params: { radialSegments: 16 }
    }),
    primitives.cylinder({
      name: "player hat crown",
      size: [0.32, 0.16, 0.32],
      position: [0, 0.36, 0],
      material: MAT.terrain,
      params: { radialSegments: 14 }
    }),
    primitives.cylinder({
      name: "player hat band",
      size: [0.33, 0.04, 0.33],
      position: [0, 0.31, 0],
      material: MAT.coral,
      params: { radialSegments: 14 }
    }),
    primitives.sphere({
      name: "player left eye",
      size: 0.035,
      position: [0.151, 0.14, -0.065],
      material: MAT.dark,
      params: { widthSegments: 6, heightSegments: 4 }
    }),
    primitives.sphere({
      name: "player right eye",
      size: 0.035,
      position: [0.151, 0.14, 0.065],
      material: MAT.dark,
      params: { widthSegments: 6, heightSegments: 4 }
    })
  ], { position: [0, 0.72, 0] }).runtime({ id: "player-head" });

  const makeArm = (side: "l" | "r", sign: -1 | 1) => {
    const forearm = group(`player forearm ${side}`, [
      primitives.capsule({
        name: `player forearm mesh ${side}`,
        size: [0.13, 0.32, 0.13],
        position: [0, -0.15, 0],
        material: MAT.terrain,
        params: { radialSegments: 8, capSegments: 4 }
      }),
      primitives.sphere({
        name: `player hand ${side}`,
        size: 0.14,
        position: [0, -0.33, 0],
        material: MAT.terrain,
        params: { widthSegments: 8, heightSegments: 5 }
      })
    ], { position: [0, -0.34, 0] }).runtime({ id: `player-forearm-${side}` });
    return group(`player arm ${side}`, [
      primitives.capsule({
        name: `player upper arm mesh ${side}`,
        size: [0.15, 0.38, 0.15],
        position: [0, -0.17, 0],
        material: MAT.terrain,
        params: { radialSegments: 8, capSegments: 4 }
      }),
      forearm
    ], { position: [0, 0.55, sign * 0.3] }).runtime({ id: `player-arm-${side}` });
  };

  const makeLeg = (side: "l" | "r", sign: -1 | 1) => {
    const shin = group(`player shin ${side}`, [
      primitives.capsule({
        name: `player shin mesh ${side}`,
        size: [0.15, 0.38, 0.15],
        position: [0, -0.19, 0],
        material: MAT.dark,
        params: { radialSegments: 8, capSegments: 4 }
      }),
      primitives.roundedBox({
        name: `player boot ${side}`,
        size: [0.29, 0.15, 0.21],
        position: [0.06, -0.4, 0],
        material: MAT.dark,
        params: { radius: 0.04, widthSegments: 2 }
      })
    ], { position: [0, -0.4, 0] }).runtime({ id: `player-shin-${side}` });
    return group(`player leg ${side}`, [
      primitives.capsule({
        name: `player thigh mesh ${side}`,
        size: [0.18, 0.42, 0.18],
        position: [0, -0.2, 0],
        material: MAT.dark,
        params: { radialSegments: 8, capSegments: 4 }
      }),
      shin
    ], { position: [0, -0.08, sign * 0.14] }).runtime({ id: `player-leg-${side}` });
  };

  const leftArm = makeArm("l", -1);
  const rightArm = makeArm("r", 1);
  const leftLeg = makeLeg("l", -1);
  const rightLeg = makeLeg("r", 1);
  const torso = group("player torso", [torsoMesh, collar, head, leftArm, rightArm], {
    position: [0, 0.12, 0]
  }).runtime({ id: "player-torso" });
  const pelvis = group("player pelvis", [pelvisMesh, torso, leftLeg, rightLeg]).runtime({ id: "player-pelvis" });

  return group("player", [pelvis], {
    position: [WORLD.playerSpawn.x, WORLD.groundY + 0.95, WORLD.playerSpawn.z],
    rotation: [0, -WORLD.playerSpawn.heading, 0]
  }).runtime({ id: "player" });
}

function buildRod() {
  const heading = WORLD.playerSpawn.heading;
  const rootY = WORLD.groundY + 0.95;
  return group("rod", [
    primitives.cylinder({
      name: "rod shaft",
      size: [0.035, 1.55, 0.035],
      position: [0.88, 0, 0],
      rotation: [0, 0, -Math.PI * 0.5],
      material: MAT.dark,
      params: { radialSegments: 8 }
    }),
    primitives.cylinder({
      name: "rod cork handle",
      size: [0.075, 0.36, 0.075],
      position: [0.16, 0, 0],
      rotation: [0, 0, -Math.PI * 0.5],
      material: MAT.cork,
      params: { radialSegments: 10 }
    }),
    primitives.torus({
      name: "rod reel",
      size: [0.22, 0.22, 0.08],
      position: [0.28, -0.1, 0],
      params: { tube: 0.045, radialSegments: 8, tubularSegments: 16 },
      material: MAT.coral
    }),
    primitives.cylinder({
      name: "rod reel stem",
      size: [0.035, 0.18, 0.035],
      position: [0.22, -0.04, 0],
      material: MAT.dark
    }),
    ...[0.68, 1.08, 1.48].map((x, index) => primitives.torus({
      name: `rod guide ${index}`,
      size: [0.09, 0.12, 0.035],
      position: [x, 0.025, 0],
      rotation: [0, Math.PI * 0.5, 0],
      params: { tube: 0.018, radialSegments: 6, tubularSegments: 10 },
      material: MAT.foam,
      castShadow: false
    })),
    primitives.sphere({
      name: "rod tip",
      size: 0.055,
      position: [1.68, 0, 0],
      material: MAT.dark,
      params: { widthSegments: 6, heightSegments: 4 }
    })
  ], {
    position: [
      WORLD.playerSpawn.x + Math.cos(heading) * 0.22,
      rootY + 0.38,
      WORLD.playerSpawn.z + Math.sin(heading) * 0.22
    ],
    rotation: [0, -heading, 0.38]
  }).runtime({ id: "rod" });
}

function buildFish() {
  return group("fish", [
    model(MESHY_EXTRA.tbMeshyFishGlow, {
      name: "fish meshy specimen",
      targetMaxDimension: 1.55,
      role: "primaryCharacter",
      castShadow: true,
      receiveShadow: true
    }).position(0, -0.35, 0).rotation(0, Math.PI / 2, 0)
  ], {
    position: [WORLD.lagoon.x, -0.32, WORLD.lagoon.z],
    rotation: [0, 0, 0]
  }).runtime({ id: "fish" });
}

function buildBobber() {
  return group("bobber", [
    primitives.sphere({
      name: "bobber lower float",
      size: [0.2, 0.24, 0.2],
      position: [0, -0.055, 0],
      material: MAT.foam,
      params: { widthSegments: 10, heightSegments: 6 },
      castShadow: false
    }),
    primitives.sphere({
      name: "bobber upper float",
      size: [0.23, 0.25, 0.23],
      position: [0, 0.065, 0],
      material: MAT.coral,
      params: { widthSegments: 10, heightSegments: 6 },
      castShadow: false
    }),
    primitives.cylinder({
      name: "bobber stem",
      size: [0.032, 0.3, 0.032],
      position: [0, 0.22, 0],
      material: MAT.dark,
      params: { radialSegments: 6 },
      castShadow: false
    }),
    primitives.extrude({
      name: "bobber flag",
      params: { shape: [[0, 0], [0.2, 0.06], [0, 0.12]], depth: 0.018, bevelEnabled: false },
      position: [0.015, 0.3, -0.009],
      material: MAT.coral,
      castShadow: false
    })
  ], { position: [0, -999, 0] }).runtime({ id: "bobber" });
}

function buildBobberRipple() {
  return primitives.torus({
    name: "bobber ripple",
    size: [0.72, 0.72, 0.04],
    rotation: [Math.PI * 0.5, 0, 0],
    position: [0, -999, 0],
    material: MAT.foam,
    params: { tube: 0.025, radialSegments: 6, tubularSegments: 24 },
    castShadow: false,
    receiveShadow: false
  }).runtime({ id: "bobber-ripple" });
}

function buildLine() {
  const points: AuraVec3[] = Array.from({ length: LINE_SEGMENTS }, (_, index) => {
    const t = index / (LINE_SEGMENTS - 1);
    return [WORLD.playerSpawn.x + t, 1.4 - t, WORLD.playerSpawn.z + t * 0.4];
  });
  return lines.fat({
    name: "fishing line",
    points,
    material: MAT.foam,
    width: 1.25,
    visible: false
  }).runtime({ id: "line" });
}

function buildSplashVfx(index: number) {
  const droplets: AuraVec3[] = [
    [-0.32, 0.22, 0.05],
    [0.28, 0.3, -0.12],
    [0.05, 0.42, 0.3],
    [-0.12, 0.26, -0.32],
    [0.36, 0.16, 0.2],
    [-0.25, 0.36, 0.27]
  ];
  return group(`splash vfx ${index}`, [
    primitives.torus({
      name: `splash ring ${index}`,
      size: [1, 1, 0.05],
      rotation: [Math.PI * 0.5, 0, 0],
      material: MAT.foam,
      params: { tube: 0.028, radialSegments: 6, tubularSegments: 24 },
      castShadow: false,
      receiveShadow: false
    }),
    ...droplets.map((position, droplet) => primitives.sphere({
      name: `splash droplet ${index}-${droplet}`,
      size: [0.11, 0.16, 0.11],
      position,
      material: MAT.foam,
      params: { widthSegments: 6, heightSegments: 4 },
      castShadow: false,
      receiveShadow: false
    }))
  ], { position: [0, -999, 0] }).runtime({ id: `vfx-splash-${index}` });
}

/**
 * 6.0 post content: GTAO sized for the 80 m diorama camera so rock crevices, palm bases and the dock pilings darken, and an
 * edge vignette. Not mounted, from the 6.0 real-GPU pass: a `probes.reflection` capture at the skiff (it fails on this
 * scene's screen-space fishing line, "Shader is not registered: aura3d/screen-space-line", and the safety net reloads the
 * page) and `effects.contactShadows` (it drew the rigged angler as a white silhouette).
 */
function lagoonPostNodes(): AuraSceneNode[] {
  return [
    effects.ambientOcclusion({ name: "lagoon gtao", intensity: 1.08, radius: 1.35, falloff: 0.65, multiBounce: true }).toJSON() as AuraSceneNode,
    effects.vignette({ name: "lagoon vignette", intensity: 0.16, smoothness: 2 }).toJSON() as AuraSceneNode
  ];
}

const AMBIENT_PALMS = [
  { id: "ambient-palm-0", pos: [-25.4, WORLD.groundY + 2.95, -13.2] as const, yaw: 0.5, scale: 3.15, phase: 0.0 },
  { id: "ambient-palm-1", pos: [-18.2, WORLD.groundY + 3.2, -20.6] as const, yaw: 2.1, scale: 3.4, phase: 1.4 },
  { id: "ambient-palm-2", pos: [-13.8, WORLD.groundY + 2.85, -16.2] as const, yaw: -0.9, scale: 3.05, phase: 2.7 },
  { id: "ambient-palm-3", pos: [-26.8, WORLD.groundY + 3.05, -20.2] as const, yaw: 1.4, scale: 3.25, phase: 4.1 }
] as const;

const AMBIENT_PELICANS = [
  { id: "ambient-pelican-0", pos: [-4.8, 1.48, -4.1] as const, yaw: 0.8, scale: 0.45, phase: 0.2 },
  { id: "ambient-pelican-1", pos: [-11.2, 1.48, -9.2] as const, yaw: -1.1, scale: 0.43, phase: 2.1 },
  { id: "ambient-pelican-2", pos: [22.4, 0.72, -11.2] as const, yaw: 2.2, scale: 0.46, phase: 3.8 }
] as const;

const AMBIENT_BUOYS = [
  { id: "ambient-buoy-0", x: 5.4, y: -0.25, z: -4.6, yaw: 0.4, phase: 0.0 },
  { id: "ambient-buoy-1", x: 20.5, y: -0.25, z: -9.8, yaw: -0.8, phase: 1.8 },
  { id: "ambient-buoy-2", x: 32.8, y: -0.25, z: -14.2, yaw: 1.3, phase: 3.4 }
] as const;

/** Build the complete original coastal diorama and all runtime art nodes. */
export function buildScene(): AuraSceneSnapshot {
  const waterOptions: SierraWaterOptions = {
    id: WATER_ID,
    name: WATER_ID,
    kind: "ocean",
    shape: { kind: "polygon", points: [[-52, -52], [68, -52], [68, 38], [-52, 38]] },
    height: 0,
    optics: "sierra",
    clarity: 0.78,
    turbidity: 0.09,
    shallowColor: "#12b8de",
    deepColor: "#043c75",
    scatterColor: "#0a6ca4",
    absorption: [0.54, 0.12, 0.042],
    waves: [
      { directionDeg: 22, wavelength: 14, steepness: 0.072, speed: 0.62 },
      { directionDeg: 78, wavelength: 7.5, steepness: 0.052, speed: 0.52 },
      { directionDeg: 142, wavelength: 4.2, steepness: 0.036, speed: 0.44 }
    ],
    normalScale: 0.78,
    normalSpeed: 0.58,
    windStrength: 0.92,
    sunGlint: 1.42,
    reflectionScale: 1.18,
    causticStrength: 0.18,
    causticScale: 5.8,
    // Screen-space reflections on the water surface from the high tier (rocks, palms and the skiff mirror into
    // the lagoon); crisp daylight sky IBL stays the fallback below it.
    reflection: { low: "ibl", medium: "ibl", high: "ssr", ultra: "ssr" },
    refraction: { low: false, medium: true, high: true, ultra: true },
    foam: { shoreDepth: 0.09, crest: 0.20 },
    wake: true,
    underwater: true,
    caustics: true
  };
  const water = world.water(waterOptions);
  sceneWaterHandle = water.handle;
  sceneWaterHeight = water.handle.heightAt;
  const waterNode = water.toJSON() as unknown as AuraSceneNode;
  const submerged = buildSubmergedNodes();
  const home = islandNode("home island", WORLD.home, WORLD.groundY, DEFAULT_SEED, "lagoon-home-island");
  const mangroves = buildMangroveNodes();
  const shoreFoam = buildCurlingShorelineFoamNode();
  const fireflies = buildLagoonFirefliesNode();
  const shorelineBlooms = buildTropicalShorelineBloomNodes();
  const dressing = buildShoreDressingNodes();
  const dock = buildDockNodes();
  const shack = buildTackleShack();
  const birds = buildBirds();
  sceneTideboundV64 = createTideboundV64Enhancements();
  const meshySurroundings = [
    ...AMBIENT_PELICANS.map((p, index) =>
      model(assets.tbMeshyPelican, { name: index < 2 ? `dock pelican ${index + 1}` : "lagoon pelican", castShadow: true, receiveShadow: true })
        .position(p.pos[0], p.pos[1], p.pos[2]).rotation(0, p.yaw, 0).scale(p.scale)
        .runtime({ id: p.id, mutable: true })
    ),
    ...AMBIENT_PALMS.map((p, index) =>
      model(assets.tbMeshyPalm, { name: `hero palm ${index + 1}`, castShadow: true, receiveShadow: true })
        .position(p.pos[0], p.pos[1], p.pos[2]).rotation(0, p.yaw, 0).scale(p.scale)
        .runtime({ id: p.id, mutable: true })
    ),
    model(assets.tbMeshyMangrove, { name: "hero mangrove 1", castShadow: true, receiveShadow: true })
      .position(11.5, 1.65, -20.8).rotation(0, 0.4, 0).scale(2.5),
    model(assets.tbMeshyMangrove, { name: "hero mangrove 2", castShadow: true, receiveShadow: true })
      .position(18.6, 1.75, -19.2).rotation(0, 1.9, 0).scale(2.7),
    model(assets.tbMeshyMangrove, { name: "hero mangrove 3", castShadow: true, receiveShadow: true })
      .position(15.2, 1.6, 1.4).rotation(0, -1.2, 0).scale(2.45),
    model(assets.tbMeshyMangrove, { name: "hero mangrove 4", castShadow: true, receiveShadow: true })
      .position(26.4, 1.7, -3.2).rotation(0, 2.6, 0).scale(2.6),
    model(assets.tbMeshyMangrove, { name: "hero mangrove 5", castShadow: true, receiveShadow: true })
      .position(48.2, 1.75, -25.4).rotation(0, 0.9, 0).scale(2.75),
    model(assets.tbMeshyMangrove, { name: "hero mangrove 6", castShadow: true, receiveShadow: true })
      .position(54.8, 1.65, -11.6).rotation(0, -2.1, 0).scale(2.55),
    ...AMBIENT_BUOYS.map((b, index) =>
      model(MESHY_EXTRA.tbMeshyBuoy, {
        name: index < 2 ? `channel buoy ${index + 1}` : "lagoon buoy 3",
        targetHeight: index === 2 ? 1.85 : 1.75,
        role: "setDressing",
        castShadow: true,
        receiveShadow: true
      })
        .position(b.x, b.y, b.z).rotation(0, b.yaw, 0)
        .runtime({ id: b.id, mutable: true })
    )
  ];

  return scene({
    camera: camera.perspective({
      position: [58, 42, 62],
      target: [3, 0, -10],
      fov: 44,
      near: 0.1,
      far: 240
    })
  })
    .add(looks.preset("outdoor-day", {
      hdri: "outdoor-midday",
      background: "#8ed4f2",
      fog: { color: "#cdeaf8" },
      fogDensityScale: 0.04,
      exposureEv: -0.14,
      grade: { saturation: 1.2, contrast: 1.14, temperature: 0.06 },
      key: { color: "#fff0cc", intensity: 3.15 },
      post: { bloom: { intensity: 0.44, threshold: 1.18, knee: 0.45, scatter: 0.62 } }
    }))
    .addMany(lagoonPostNodes())
    .addMany(submerged)
    .add(waterNode)
    .add(shoreFoam)
    .add(home)
    .addMany(mangroves)
    .addMany(dock)
    .add(shack)
    .addMany(meshySurroundings)
    .addMany(dressing)
    .addMany(shorelineBlooms)
    .addMany(buildCoconutPalmNodes())
    .add(fireflies)
    .addMany(birds)
    .addMany(sceneTideboundV64.nodes)
    .add(buildBoat())
    .add(buildPlayer())
    .add(buildRod())
    .add(buildFish())
    .add(buildBobber())
    .add(buildBobberRipple())
    .add(buildLine())
    .addMany(Array.from({ length: SPLASH_SLOTS }, (_, index) => buildSplashVfx(index)))
    .toJSON();
}

function rodTipFor(state: SimState, grip: AuraVec3, pitch: number): AuraVec3 {
  const heading = state.mode === "boat" || state.mode === "boarding" ? state.boat.heading : state.player.heading;
  const length = 1.68;
  const horizontal = Math.cos(pitch) * length;
  return [
    grip[0] + Math.cos(heading) * horizontal,
    grip[1] + Math.sin(pitch) * length,
    grip[2] + Math.sin(heading) * horizontal
  ];
}

function castRodPitch(state: SimState): number {
  if (state.phase !== "casting") return 0.38;
  if (state.phaseTime < TUNING.castWindup) {
    return 0.38 + (-1.12 - 0.38) * smooth(state.phaseTime / TUNING.castWindup);
  }
  const t = clamp(
    (state.phaseTime - TUNING.castWindup) / Math.max(0.01, TUNING.castFlightEnd - TUNING.castWindup),
    0,
    1
  );
  return -1.12 + (0.96 + 1.12) * smooth(t);
}

// Idle can reuse a single skin palette. Render two distinct Walk poses under
// the boot overlay so the first moving frame has both palette textures ready.
export async function warmAngler(app: AuraApp): Promise<void> {
  const disposed = () => app.renderTermination?.()?.state === "disposed";
  if (disposed()) return;
  const model = app.nodes.get("player-model");
  if (!model) return;
  try {
    model.play("Walk", { loop: true, speed: 1 });
    await app.stepAsync(0);
    if (disposed()) return;
    await app.precompile?.();
    // The first key is at 1/30 s. Step beyond it before sampling motion.
    for (let frame = 0; frame < 2; frame++) {
      if (disposed()) return;
      await app.stepAsync(1 / 15);
    }
  } finally {
    if (!disposed()) model.play("Idle", { loop: true, speed: 1 });
  }
  if (!disposed()) await app.stepAsync(0);
}

/** Create the state-driven visual rig for an already mounted Tidebound app. */
export function createArtRig(app: AuraApp): TideboundArtRig {
  const handles = new Map<string, AuraRuntimeNodeHandle>();
  const sampleWater = sceneWaterHeight ?? fallbackWaterHeight;
  const linePositions = new Float32Array(LINE_SEGMENTS * 3);
  const splashSlots: SplashSlot[] = Array.from({ length: SPLASH_SLOTS }, () => ({
    handle: undefined,
    active: false,
    age: 0,
    duration: 0.75,
    x: 0,
    y: 0,
    z: 0,
    strength: 1
  }));
  const recentEvents: { event: SimEvent; time: number }[] = [];
  let frames = 0;
  let rodPitch = 0.38;
  let activeLocomotionClip: "Idle" | "Walk" | "Run" = "Idle";
  let lastLocomotionSpeed = 1;
  let boatWaterY = 0;
  let last: TideboundArtEvidence["last"] = null;

  const get = (id: string): AuraRuntimeNodeHandle | undefined => {
    const existing = handles.get(id);
    if (existing) return existing;
    const next = app.nodes.get(id);
    if (next) handles.set(id, next);
    return next;
  };

  const resolveWaterHandle = (): SierraWaterHandle | undefined => {
    if (sceneWaterHandle) return sceneWaterHandle;
    try {
      const worldRuntime = (app as unknown as { world?: { water?: (id: string) => SierraWaterHandle } }).world;
      return worldRuntime?.water?.(WATER_ID);
    } catch {
      return undefined;
    }
  };

  let simTime = 0;

  const spawnSplash = (x: number, z: number, strength = 1): void => {
    const slot = splashSlots.find((candidate) => !candidate.active) ?? splashSlots[0];
    if (!slot) return;
    slot.active = true;
    slot.age = 0;
    slot.duration = 0.68 + strength * 0.14;
    slot.x = x;
    slot.z = z;
    slot.y = sampleWater(x, z, simTime) + 0.025;
    slot.strength = strength;
    const handle = get(`vfx-splash-${splashSlots.indexOf(slot)}`);
    slot.handle = handle;
    handle?.setPosition(slot.x, slot.y, slot.z).setRotation(0, 0, 0).setScale(0.18).setVisible(true);
    resolveWaterHandle()?.ripple?.(
      x,
      z,
      clamp(0.85 * strength, 0.45, 1.35),
      clamp(2.2 * (0.75 + strength * 0.25), 1.6, 3.0)
    );
  };

  const updateSplashes = (dt: number): void => {
    for (let index = 0; index < splashSlots.length; index += 1) {
      const slot = splashSlots[index]!;
      if (!slot.active) continue;
      slot.age += dt;
      const progress = clamp(slot.age / Math.max(0.05, slot.duration), 0, 1);
      const handle = slot.handle ?? get(`vfx-splash-${index}`);
      slot.handle = handle;
      if (progress >= 1) {
        slot.active = false;
        handle?.setVisible(false).setPosition(0, -999, 0);
        continue;
      }
      const scale = (0.18 + progress * 1.45) * slot.strength;
      const y = slot.y + Math.sin(progress * Math.PI) * 0.2 * slot.strength;
      handle?.setPosition(slot.x, y, slot.z).setRotation(0, progress * 1.7, 0).setScale(scale);
    }
  };

  const clearSplashes = (): void => {
    for (let index = 0; index < splashSlots.length; index += 1) {
      const slot = splashSlots[index]!;
      slot.active = false;
      slot.age = 0;
      slot.handle = get(`vfx-splash-${index}`);
      slot.handle?.setVisible(false).setPosition(0, -999, 0);
    }
  };

  const rotate = (id: string, x: number, y: number, z: number): void => {
    get(id)?.setRotation(x, y, z);
  };

  const posePlayer = (state: SimState, dt: number, inBoat: boolean): void => {
    const speed = Math.hypot(state.player.vx, state.player.vz);
    const walking = state.mode === "foot" && speed > 0.12;
    const playerModel = get("player-model");
    if (playerModel) {
      const targetClip: "Idle" | "Walk" | "Run" = !walking
        ? "Idle"
        : speed >= TUNING.footSpeed * 1.18
          ? "Run"
          : "Walk";
      const targetRate = targetClip === "Idle"
        ? 1
        : targetClip === "Run"
          ? clamp(speed / (TUNING.footSpeed * 1.35), 0.85, 1.5)
          : clamp(speed / (TUNING.footSpeed * 0.72), 0.75, 1.55);
      if (targetClip !== activeLocomotionClip || Math.abs(targetRate - lastLocomotionSpeed) > 0.12) {
        activeLocomotionClip = targetClip;
        lastLocomotionSpeed = targetRate;
        playerModel.play(targetClip, { loop: true, speed: targetRate, crossFade: 0.14 });
      }
    }
    const stride = walking
      ? Math.sin(state.time * 9.5) * clamp(speed / TUNING.footSpeed, 0, 1.4) * 0.52
      : 0;

    let leftLeg = stride;
    let rightLeg = -stride;
    let leftShin = Math.max(0, -stride) * 0.68;
    let rightShin = Math.max(0, stride) * 0.68;
    let leftArm = -stride * 0.62;
    let rightArm = 0.25 + stride * 0.12;
    let leftForearm = 0.18;
    let rightForearm = 0.55;
    let torso = walking ? 0.045 : 0;

    if (inBoat) {
      leftLeg = 1.12;
      rightLeg = 1.12;
      leftShin = -1.34;
      rightShin = -1.34;
      leftArm = 0.74;
      rightArm = 0.8;
      leftForearm = 1.02;
      rightForearm = 1.08;
      torso = -0.08;
    }

    if (state.phase === "casting") {
      if (state.phaseTime < TUNING.castWindup) {
        const windup = smooth(state.phaseTime / TUNING.castWindup);
        rightArm = -0.18 - windup * 1.12;
        rightForearm = -0.42 - windup * 0.48;
        torso = -0.04 - windup * 0.08;
      } else {
        const follow = smooth(
          (state.phaseTime - TUNING.castWindup) / Math.max(0.01, TUNING.castFlightEnd - TUNING.castWindup)
        );
        rightArm = -1.3 + follow * 2.42;
        rightForearm = -0.9 + follow * 1.38;
        torso = -0.12 + follow * 0.2;
      }
      leftArm = 0.78;
      leftForearm = 0.92;
    } else if (state.phase === "hooked" || state.phase === "jump" || state.phase === "landing") {
      rightArm = 0.84 + Math.sin(state.time * 9.2) * 0.055;
      rightForearm = 1.02 + Math.sin(state.time * 13.5) * 0.16;
      leftArm = 0.92;
      leftForearm = 1.16;
      torso = -0.1 + Math.sin(state.time * 6.5) * 0.018;
    } else if (state.phase === "waiting" || state.phase === "nibble" || state.phase === "bite") {
      rightArm = 0.5 + state.bobber.dip * 0.08;
      rightForearm = 0.76;
      leftArm = 0.36;
      leftForearm = 0.58;
      torso = -0.025;
    }

    const blend = 1 - Math.exp(-16 * Math.max(0, dt));
    const mix = (current: number, target: number): number => current + (target - current) * blend;
    leftLeg = mix(get("player-leg-l")?.rotation[2] ?? leftLeg, leftLeg);
    rightLeg = mix(get("player-leg-r")?.rotation[2] ?? rightLeg, rightLeg);
    leftShin = mix(get("player-shin-l")?.rotation[2] ?? leftShin, leftShin);
    rightShin = mix(get("player-shin-r")?.rotation[2] ?? rightShin, rightShin);
    leftArm = mix(get("player-arm-l")?.rotation[2] ?? leftArm, leftArm);
    rightArm = mix(get("player-arm-r")?.rotation[2] ?? rightArm, rightArm);
    leftForearm = mix(get("player-forearm-l")?.rotation[2] ?? leftForearm, leftForearm);
    rightForearm = mix(get("player-forearm-r")?.rotation[2] ?? rightForearm, rightForearm);
    torso = mix(get("player-torso")?.rotation[2] ?? torso, torso);

    rotate("player-leg-l", 0, 0, leftLeg);
    rotate("player-leg-r", 0, 0, rightLeg);
    rotate("player-shin-l", 0, 0, leftShin);
    rotate("player-shin-r", 0, 0, rightShin);
    rotate("player-arm-l", 0, 0, leftArm);
    rotate("player-arm-r", 0, 0, rightArm);
    rotate("player-forearm-l", 0, 0, leftForearm);
    rotate("player-forearm-r", 0, 0, rightForearm);
    rotate("player-torso", 0, 0, torso);
    rotate("player-head", 0, Math.sin(state.time * 0.72) * 0.07, -torso * 0.35);
    rotate("player-pelvis", 0, 0, 0);
  };

  const reset = (): void => {
    frames = 0;
    simTime = 0;
    rodPitch = 0.38;
    activeLocomotionClip = "Idle";
    lastLocomotionSpeed = 1;
    get("player-model")?.play("Idle", { loop: true, speed: 1 });
    last = null;
    recentEvents.length = 0;
    clearSplashes();
    resolveWaterHandle()?.clearWake?.("skiff");

    const heading = WORLD.boatSpawn.heading;
    boatWaterY = sampleWater(WORLD.boatSpawn.x, WORLD.boatSpawn.z, 0);
    get("boat")?.setPosition(WORLD.boatSpawn.x, boatWaterY + 0.025, WORLD.boatSpawn.z).setRotation(0, -heading, 0);
    get("player")
      ?.setPosition(WORLD.playerSpawn.x, WORLD.groundY + 0.95, WORLD.playerSpawn.z) // fit-grounding: ok (pelvis-height group; the angler model sits at -0.95 inside it, feet on the ground)
      .setRotation(0, -WORLD.playerSpawn.heading, 0);
    get("rod")
      ?.setPosition(
        WORLD.playerSpawn.x + Math.cos(WORLD.playerSpawn.heading) * 0.22,
        WORLD.groundY + 1.33,
        WORLD.playerSpawn.z + Math.sin(WORLD.playerSpawn.heading) * 0.22
      )
      .setRotation(0, -WORLD.playerSpawn.heading, 0.38);
    get("fish")
      ?.setPosition(WORLD.lagoon.x, -0.32, WORLD.lagoon.z)
      .setRotation(0, 0, 0)
      .setScale(1)
      .setVisible(false);
    get("bobber")?.setVisible(false).setPosition(0, -999, 0);
    get("bobber-ripple")?.setVisible(false).setPosition(0, -999, 0);
    get("line")?.setVisible(false);

    for (const id of [
      "player-pelvis",
      "player-torso",
      "player-head",
      "player-arm-l",
      "player-arm-r",
      "player-forearm-l",
      "player-forearm-r",
      "player-leg-l",
      "player-leg-r",
      "player-shin-l",
      "player-shin-r"
    ]) rotate(id, 0, 0, 0);
  };

  return {
    update(state: SimState, dt: number, events: readonly SimEvent[] = []): void {
      const step = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
      simTime = state.time;
      frames += 1;

      const boatHeading = state.boat.heading;
      const cosBoat = Math.cos(boatHeading);
      const sinBoat = Math.sin(boatHeading);
      const waterHandle = resolveWaterHandle();
      const moveSign = state.boat.speed < 0 ? -1 : 1;
      waterHandle?.setWake?.(
        "skiff",
        state.boat.x,
        state.boat.z,
        cosBoat * moveSign,
        sinBoat * moveSign,
        Math.abs(state.boat.speed),
        1.3
      );
      const buoyancyYaw = Math.PI * 0.5 - boatHeading;
      const buoyancy = waterHandle?.sampleBuoyancy?.(state.boat.x, state.boat.z, state.time, 3.6, 1.4, buoyancyYaw);
      const rawWave = sampleWater(state.boat.x, state.boat.z, state.time);
      const wave = buoyancy && Number.isFinite(buoyancy.height) ? rawWave * 0.4 + buoyancy.height * 0.6 : rawWave;
      const fore = sampleWater(state.boat.x + cosBoat * 1.15, state.boat.z + sinBoat * 1.15, state.time);
      const aft = sampleWater(state.boat.x - cosBoat * 1.15, state.boat.z - sinBoat * 1.15, state.time);
      const port = sampleWater(state.boat.x + sinBoat * 0.62, state.boat.z - cosBoat * 0.62, state.time);
      const starboard = sampleWater(state.boat.x - sinBoat * 0.62, state.boat.z + cosBoat * 0.62, state.time);
      const buoyancyPitch = buoyancy && Number.isFinite(buoyancy.pitch) ? clamp(buoyancy.pitch, -0.16, 0.16) * 0.35 : 0;
      const buoyancyRoll = buoyancy && Number.isFinite(buoyancy.roll) ? clamp(-buoyancy.roll, -0.14, 0.14) * 0.35 : 0;
      const boatPitch = clamp(Math.atan2(fore - aft, 2.3) * 0.75 + buoyancyPitch, -0.16, 0.16);
      const boatRoll = clamp(Math.atan2(starboard - port, 1.24) * 0.75 + buoyancyRoll, -0.14, 0.14);
      const idleBob = Math.sin(state.time * 2.15) * 0.018;
      const idleRock = Math.cos(state.time * 1.65) * 0.022;
      boatWaterY = wave;
      get("boat")
        ?.setPosition(
          state.boat.x,
          wave + 0.03 + idleBob + Math.sin(state.time * 7.4) * 0.008 * Math.abs(state.boat.throttle),
          state.boat.z
        )
        .setRotation(boatRoll + idleRock, -boatHeading, boatPitch + idleBob * 0.65);

      // Gentle coastal ambient life from frame 1: swaying palms, breathing/looking pelicans, buoyant buoys,
      // animated underwater caustics, glowing coral pulse, curling shore foam, swimming fish schools & golden fireflies
      updateLagoonVisualUniforms(get, state.time);
      updateSwimmingFishSchools(get, state.time);
      updateTropicalSeabirdFlock(get, step);
      sceneTideboundV64?.update(
        get,
        [state.player.x, state.player.y + 1.4, state.player.z],
        [state.bobber.visible ? state.bobber.x : state.boat.x, 0.2, state.bobber.visible ? state.bobber.z : state.boat.z],
        state.time
      );
      for (const palm of AMBIENT_PALMS) {
        const swayX = Math.sin(state.time * 1.15 + palm.phase) * 0.028;
        const swayZ = Math.cos(state.time * 0.92 + palm.phase * 1.3) * 0.024;
        get(palm.id)?.setRotation(swayX, palm.yaw, swayZ);
      }
      for (const pelican of AMBIENT_PELICANS) {
        const bob = Math.sin(state.time * 2.1 + pelican.phase) * 0.016;
        const look = Math.sin(state.time * 0.85 + pelican.phase) * 0.14;
        get(pelican.id)
          ?.setPosition(pelican.pos[0], pelican.pos[1] + bob, pelican.pos[2])
          .setRotation(Math.sin(state.time * 1.6 + pelican.phase) * 0.025, pelican.yaw + look, 0);
      }
      for (const buoy of AMBIENT_BUOYS) {
        const bw = sampleWater(buoy.x, buoy.z, state.time);
        const tiltX = Math.sin(state.time * 1.7 + buoy.phase) * 0.07;
        const tiltZ = Math.cos(state.time * 1.35 + buoy.phase) * 0.06;
        get(buoy.id)
          ?.setPosition(buoy.x, buoy.y + bw, buoy.z)
          .setRotation(tiltX, buoy.yaw + Math.sin(state.time * 0.5 + buoy.phase) * 0.08, tiltZ);
      }

      const inBoat = state.mode === "boat" || state.mode === "boarding";
      const playerHeading = inBoat ? boatHeading : state.player.heading;
      const playerX = inBoat ? state.boat.x + cosBoat * 0.42 : state.player.x;
      const playerZ = inBoat ? state.boat.z + sinBoat * 0.42 : state.player.z;
      const idleBreath = !inBoat && Math.hypot(state.player.vx, state.player.vz) < 0.08
        ? Math.sin(state.time * 2.2) * 0.012
        : 0;
      const playerY = inBoat ? wave + 1.24 + idleBob : state.player.y + 0.95 + idleBreath;
      get("player")
        ?.setPosition(playerX, playerY, playerZ)
        .setRotation(inBoat ? boatRoll * 0.3 : 0, -playerHeading, inBoat ? boatPitch * 0.3 : 0);
      posePlayer(state, step, inBoat);

      let targetRodPitch = castRodPitch(state) + (state.phase === "free" ? Math.sin(state.time * 1.85) * 0.018 : 0);
      if (state.phase === "hooked" || state.phase === "jump" || state.phase === "landing") {
        targetRodPitch = 0.52 + clamp(state.tension, 0, 1) * 0.12 + Math.sin(state.time * 7.2) * 0.025;
      } else if (state.phase === "waiting" || state.phase === "nibble" || state.phase === "bite") {
        targetRodPitch = 0.3 - state.bobber.dip * 0.08;
      }
      rodPitch = damp(rodPitch, targetRodPitch, 14, step);

      const cosPlayer = Math.cos(playerHeading);
      const sinPlayer = Math.sin(playerHeading);
      const grip: AuraVec3 = [
        playerX + cosPlayer * 0.22 - sinPlayer * 0.3,
        playerY + (inBoat ? 0.16 : 0.22),
        playerZ + sinPlayer * 0.22 + cosPlayer * 0.3
      ];
      get("rod")
        ?.setPosition(grip[0], grip[1], grip[2])
        .setRotation(inBoat ? boatRoll * 0.2 : 0, -playerHeading, rodPitch + (inBoat ? boatPitch * 0.2 : 0));
      const rodTip = rodTipFor(state, grip, rodPitch);

      const fish = get("fish");
      fish?.setVisible(state.fish.visible);
      if (state.fish.visible) {
        const flash = clamp(state.fish.flash, 0, 1);
        fish
          ?.setPosition(state.fish.x, state.fish.y, state.fish.z)
          .setRotation(state.fish.roll, -state.fish.heading, state.fish.pitch)
          .setScale(1 + flash * 0.12);
      }

      const bobber = get("bobber");
      bobber?.setVisible(state.bobber.visible);
      if (state.bobber.visible) {
        bobber
          ?.setPosition(state.bobber.x, state.bobber.y - state.bobber.dip * 0.1, state.bobber.z)
          .setRotation(0, 0, Math.sin(state.time * 9.5) * state.bobber.dip * 0.12);
      }
      const ripple = get("bobber-ripple");
      ripple?.setVisible(state.bobber.visible);
      if (state.bobber.visible) {
        const rippleScale = 0.72 + Math.sin(state.time * 3.1) * 0.1 + state.bobber.dip * 0.38;
        ripple
          ?.setPosition(state.bobber.x, sampleWater(state.bobber.x, state.bobber.z, state.time) + 0.025, state.bobber.z)
          .setRotation(0, state.time * 0.18, 0)
          .setScale(rippleScale);
      }

      const line = get("line");
      const lineVisible = state.bobber.visible;
      line?.setVisible(lineVisible);
      if (lineVisible && line?.setGeometry) {
        const end: AuraVec3 = [state.bobber.x, state.bobber.y + 0.16, state.bobber.z];
        const distance = Math.hypot(end[0] - rodTip[0], end[2] - rodTip[2]);
        const sag = state.phase === "casting" ? 0.055 : 0.16 + distance * 0.018;
        for (let index = 0; index < LINE_SEGMENTS; index += 1) {
          const t = index / (LINE_SEGMENTS - 1);
          const wobble = Math.sin(t * Math.PI * 3 + state.time * 4.2) * 0.012 * Math.sin(t * Math.PI);
          linePositions[index * 3] = rodTip[0] + (end[0] - rodTip[0]) * t;
          linePositions[index * 3 + 1] = rodTip[1] + (end[1] - rodTip[1]) * t - Math.sin(t * Math.PI) * sag + wobble;
          linePositions[index * 3 + 2] = rodTip[2] + (end[2] - rodTip[2]) * t;
        }
        line.setGeometry({ positions: linePositions });
      }

      for (const event of events) {
        recentEvents.push({ event, time: state.time });
        if (recentEvents.length > 12) recentEvents.shift();
        if (event === "cast" || event === "splash" || event === "dip" || event === "hook" || event === "tap" || event === "miss") {
          spawnSplash(state.bobber.x, state.bobber.z, event === "splash" || event === "hook" ? 1.15 : 0.72);
        } else if (event === "jump") {
          spawnSplash(state.fish.x, state.fish.z, 0.95);
        } else if (event === "jump-land" || event === "catch") {
          spawnSplash(state.fish.x, state.fish.z, event === "catch" ? 1.35 : 1.08);
        } else if (event === "bump" || event === "board" || event === "disembark") {
          spawnSplash(state.boat.x, state.boat.z, event === "bump" ? 1.2 : 0.82);
        } else if (event === "restart") {
          clearSplashes();
          rodPitch = 0.38;
        }
      }
      updateSplashes(step);

      last = {
        mode: state.mode,
        phase: state.phase,
        boat: [state.boat.x, wave + 0.025, state.boat.z],
        player: [state.player.x, playerY, state.player.z],
        fish: [state.fish.x, state.fish.y, state.fish.z],
        bobberVisible: state.bobber.visible,
        lineVisible,
        fishVisible: state.fish.visible,
        boatWaterY: wave,
        rodTip
      };
    },

    reset,

    evidence(): TideboundArtEvidence {
      const runtimeIds = app.nodes.ids();
      const diagnostics = app.diagnostics();
      return {
        kind: "tidebound-procedural-art-rig",
        procedural: true,
        materialCount: MATERIAL_COUNT,
        waterId: WATER_ID,
        waterSampler: "world-water+procedural-normals",
        requiredRuntimeIds: RUNTIME_IDS,
        runtimeIds,
        missingRuntimeIds: RUNTIME_IDS.filter((id) => !app.nodes.has(id)),
        frames,
        linePoints: LINE_SEGMENTS,
        activeVfx: splashSlots.filter((slot) => slot.active).length,
        drawCalls: diagnostics.drawCalls,
        triangles: diagnostics.triangles ?? 0,
        errors: [...diagnostics.errors],
        recentEvents: recentEvents.map((entry) => ({ ...entry })),
        last
      };
    }
  };
}
