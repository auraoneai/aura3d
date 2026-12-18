// Patrol Wing — fresh single-path scene builder (B5 port).
//
// One pure builder, shared headless and in the browser: island terrain is
// triangulated fresh from the extracted `islandHeight` data (no legacy sky
// builder), the pad and ring gates sit at the extracted course constants,
// and every moving part (plane, ghost, drones, orbs, next-ring beacon) is a
// runtime node the frame loop re-poses from salvaged sim state. The scene
// is built once; progress only re-poses, re-colors, and re-hides nodes.
import {
  camera,
  effects,
  game,
  geometry,
  group,
  instances,
  lights,
  looks,
  material,
  model,
  primitives,
  scene,
  sky,
  world,
  type AuraCameraPose,
  type AuraCameraRig,
  type AuraCameraRigContext,
  type AuraNodeInput,
  type AuraWaterOptions
} from "@aura3d/engine";

type SierraWaterOptions = AuraWaterOptions & {
  readonly optics?: "sierra" | "classic";
  readonly clarity?: number;
  readonly turbidity?: number;
  readonly windStrength?: number;
  readonly sunGlint?: number;
  readonly wake?: boolean;
};
import { seededRandom } from "@aura3d/engine/procedural";
import { assets } from "./aura-assets.route";
import { apronRamp, droneParts, fuelDepotParts, hangarParts, radioMastParts, terrainBeaconParts, windsockParts } from "./structures";
import { islandGroundMaterial } from "./world-materials";
import { HERO_TARGET_MAX_DIMENSION } from "./pose";
import { PAD_CENTER, PAD_HEADING_YAW, PAD_RADIUS, PAD_Y, RING_GATES } from "./gameplay/course-data";
import { worldHeight } from "./gameplay/terrain";
import { bakeStatic } from "./bake";
import { buildPatrolShockwaveNodes, buildSeabirdFlockNode, buildWaterspoutNode } from "./coastalAtmosphere";
import { createPatrolV64Enhancements, type PatrolV64Runtime } from "./patrolV64";
import { cloudNodes, forestNodes, horizonBankNodes, landmarkNodes, seaFloorNode, seaStackNodes, terrainNodes, WORLD_VIEW_FAR } from "./world";

let activePatrolV64: PatrolV64Runtime | null = null;
export function getPatrolV64Runtime(): PatrolV64Runtime | null { return activePatrolV64; }

export { WORLD_VIEW_FAR } from "./world";

export const LOOK_ID = "golden-hour" as const;
export const LOOK_CATEGORY = "outdoor" as const;

/** Visual pools: 15 covers three overlapping 5-drone waves; 8 matches the
 *  salvaged arena orb pool. Sim state is never capped by these counts. */
export const DRONE_NODE_COUNT = 15;
export const ORB_NODE_COUNT = 8;
/** Drawn cannon rounds (matches gameplay/rounds.ts ROUND_POOL) and impact flashes. */
export const ROUND_NODE_COUNT = 12;
export const IMPACT_NODE_COUNT = 6;

export const RING_QUEUED = material.emissive({ name: "ring queued", color: "#2c6e93", emissive: "#3aa8e8", emissiveIntensity: 1.1 });
export const RING_ACTIVE = material.emissive({ name: "ring active", color: "#ffb14d", emissive: "#ff9a1f", emissiveIntensity: 2.6 });
export const RING_PASSED = material.emissive({ name: "ring passed", color: "#39d7a8", emissive: "#1fae82", emissiveIntensity: 1.0 });

// Runway: weathered concrete with darker asphalt shoulders and painted markings (6.2.1 procedural aggregate relief).
const RUNWAY_CONCRETE = material.asphalt({ name: "runway concrete", color: "#9c968a", roughness: 0.86, normalScale: 0.42 });
const RUNWAY_SHOULDER = material.asphalt({ name: "runway asphalt shoulder", color: "#3d3c39", roughness: 0.88 });
const RUNWAY_PAINT = material.pbr({ name: "runway paint white", color: "#ece6d6", roughness: 0.6, metalness: 0 });
const RUNWAY_PAINT_AMBER = material.pbr({ name: "runway paint amber", color: "#e3a43a", roughness: 0.6, metalness: 0 });
const PAD_CONCRETE = material.asphalt({ name: "helipad concrete", color: "#8a8478", roughness: 0.86, normalScale: 0.45 });
const SHRUB = material.felt({ name: "coastal shrub", color: "#3f4a2c", roughness: 0.95 });
const TUFT = material.pbr({ name: "grass blade", color: "#8a8552", roughness: 0.9, metalness: 0, doubleSided: true });
const BOULDER = material.strata({
  colors: ["#6f5d4a", "#86705a", "#5d4c3d", "#7b6650"],
  heightRange: [0, 6],
  bands: 26,
  noise: 0.8,
  noiseScale: 0.6,
  seam: 0.35,
  variation: 0.2,
  roughness: 0.92
});
const BEACON = material.emissive({ name: "next ring beacon", color: "#59d7ff", emissive: "#59d7ff", emissiveIntensity: 1.4, opacity: 0.55 });
const RUNWAY_LIGHT = material.emissive({ name: "runway edge light", color: "#ff9a1f", emissive: "#ff9a1f", emissiveIntensity: 1.35 });
const CONTRAIL_MAT = material.emissive({ name: "wingtip contrail", color: "#eef8ff", emissive: "#bfe6ff", emissiveIntensity: 0.5, opacity: 0.35 });
const AFTERBURNER_MAT = material.emissive({ name: "engine exhaust glow", color: "#ffb14d", emissive: "#ff7b1f", emissiveIntensity: 1.4, opacity: 0.6 });
const TRACER_MAT = material.emissive({ name: "cannon tracer", color: "#fff08a", emissive: "#ffae2b", emissiveIntensity: 2.1 });
const MUZZLE_MAT = material.emissive({ name: "muzzle flash", color: "#fff3c4", emissive: "#ffc94d", emissiveIntensity: 2.6, opacity: 0.85 });
const IMPACT_MAT = material.emissive({ name: "round impact flash", color: "#ffe2a8", emissive: "#ff7b1f", emissiveIntensity: 2.4, opacity: 0.55 });
const PROP_DISC_MAT = material.pbr({ name: "propeller blur disc", color: "#2a2622", roughness: 0.6, metalness: 0.2, opacity: 0.28 });
const PROP_BLADE_MAT = material.pbr({ name: "propeller blade", color: "#1c1a18", roughness: 0.45, metalness: 0.35 });
const ORB = material.emissive({ name: "return fire orb", color: "#ff5d4d", emissive: "#ff3b26", emissiveIntensity: 1.8 });
// S5 art-direction compliance: non-practical materials must keep emissiveIntensity <= 0.1.
const GHOST = material.pbr({
  name: "ghost airframe shell",
  color: "#9fd8ff",
  roughness: 0.35,
  metalness: 0.15,
  emissive: "#9fd8ff",
  emissiveIntensity: 0.08
});

// ---- drawn ground ------------------------------------------------------------

/**
 * Drawn ground height: the same function the flight model crashes on
 * (gameplay/terrain.ts `worldHeight`, the baked grid with the drawn mesh's
 * triangle split), so props placed with it sit on the drawn surface.
 */
export function drawnGroundHeight(x: number, z: number): number {
  return worldHeight(x, z);
}

// ---- airfield layout (measured against worldHeight) -------------------------

/** Runway: level concrete at PAD_Y from the pad west to the departure threshold. */
export const RUNWAY = { westX: -12, eastX: PAD_CENTER[0] + PAD_RADIUS + 0.6, width: 4.6, get length() { return this.eastX - this.westX; }, get centerX() { return (this.eastX + this.westX) / 2; } } as const;
/** Hangar on the plateau north of the runway, doors facing the strip (+Z). */
export const HANGAR = { x: -6.2, z: 10.2, width: 6.2, depth: 4.2, height: 2.1 } as const;
/** Fuel depot on the south shore below the runway, seen across the strip from the pad. */
export const FUEL_DEPOT = { x: -6.5, z: 22.4, yaw: 0.05 } as const;

const RETAINING_WALL = material.asphalt({ name: "runway retaining wall", color: "#7d6a55", roughness: 0.92, normalScale: 0.55 });

/** Retaining wall under the level runway where the plateau falls away west. */
function runwayEmbankment(): AuraNodeInput[] {
  const parts: AuraNodeInput[] = [];
  const segments = 8;
  const seg = RUNWAY.length / segments;
  for (let i = 0; i < segments; i += 1) {
    const cx = RUNWAY.westX + seg * (i + 0.5);
    const low = Math.min(drawnGroundHeight(cx, PAD_CENTER[2]), drawnGroundHeight(cx, PAD_CENTER[2] - RUNWAY.width / 2 - 0.7), drawnGroundHeight(cx, PAD_CENTER[2] + RUNWAY.width / 2 + 0.7));
    const drop = PAD_Y - low;
    if (drop < 0.05) continue;
    parts.push(
      primitives.box({ name: `runway-embankment-${i}`, material: RETAINING_WALL, castShadow: true, receiveShadow: true })
        .position(cx, low + drop / 2 - 0.5, PAD_CENTER[2]).scale([seg + 0.02, drop + 1.0, RUNWAY.width + 1.6])
    );
  }
  return parts;
}

// Golden-hour sun: low in the west-south-west, behind the departure path, so
// the chase camera sees rim-lit aircraft and long shadows across the strip.
export const SUN = { elevationDeg: 14, azimuthDeg: 250 } as const;
const sunDir = (() => {
  const el = (SUN.elevationDeg * Math.PI) / 180;
  const az = (SUN.azimuthDeg * Math.PI) / 180;
  return [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)] as const;
})();

const OCEAN_DEEP = "#05224b";
const OCEAN_SHALLOW = "#0c567d";
const ISLAND_GROUND = islandGroundMaterial();
/** Drone variants baked to one mesh per material (parent-local, inside each runtime group). */
const DRONE_QUAD = bakeStatic("quad", droneParts("quad"));
const DRONE_DELTA = bakeStatic("delta", droneParts("delta"));

export function buildPatrolScene() {
  const initialPose = patrolPoseFor({
    position: [PAD_CENTER[0], PAD_Y + 0.42, PAD_CENTER[2]],
    forward: [-1, 0, 0],
    up: [0, 1, 0]
  });

  // Airfield near-field dressing: low shrubs and grass clumps around the
  // runway, hangar and pad so the ground at chase range has texture.
  const rand = seededRandom(4242);
  type T = { position: [number, number, number]; rotation?: [number, number, number]; scale: [number, number, number] };
  const shrubs: T[] = [];
  const tufts: T[] = [];
  for (let tries = 0; (shrubs.length < 140 || tufts.length < 1200) && tries < 12000; tries += 1) {
    const nearField = rand() < 0.6;
    const x = nearField ? -20 + rand() * 30 : -110 + rand() * 120;
    const z = nearField ? 4 + rand() * 18 : -30 + rand() * 60;
    const y = drawnGroundHeight(x, z);
    if (y < 0.8) continue;
    const onStrip = Math.abs(z - PAD_CENTER[2]) < RUNWAY.width / 2 + 1.0 && x > RUNWAY.westX - 1.6 && x < RUNWAY.eastX + 0.8;
    const onPad = Math.hypot(x - PAD_CENTER[0], z - PAD_CENTER[2]) < PAD_RADIUS + 0.8;
    const inHangar = Math.abs(x - HANGAR.x) < HANGAR.width / 2 + 0.5 && z > HANGAR.z - HANGAR.depth / 2 - 0.5 && z < PAD_CENTER[2] - RUNWAY.width / 2;
    const inDepot = Math.abs(x - FUEL_DEPOT.x) < 2.6 && Math.abs(z - FUEL_DEPOT.z) < 2.1;
    if (onStrip || onPad || inHangar || inDepot) continue;
    const yaw = rand() * Math.PI * 2;
    if (tufts.length < 1200 && rand() < 0.75) {
      const bh = 0.16 + rand() * 0.16;
      for (let k = 0; k < 3; k += 1) {
        const a = yaw + (k * Math.PI * 2) / 3 + rand() * 0.6;
        const tilt = 0.18 + rand() * 0.25;
        tufts.push({ position: [x + Math.cos(a) * 0.03, y + bh * 0.45, z + Math.sin(a) * 0.03], rotation: [Math.sin(a) * tilt, 0, -Math.cos(a) * tilt], scale: [0.035, bh, 0.012] });
      }
    } else if (shrubs.length < 140 && Math.hypot(x - PAD_CENTER[0], z - PAD_CENTER[2]) > 7) {
      const s0 = 0.3 + rand() * 0.45;
      const lobes = 2 + (rand() < 0.5 ? 1 : 0);
      for (let k = 0; k < lobes; k += 1) {
        const a = yaw + k * 2.2;
        const sk = s0 * (k === 0 ? 1 : 0.62 + rand() * 0.2);
        const ox = x + Math.cos(a) * s0 * 0.45 * Math.min(1, k);
        const oz = z + Math.sin(a) * s0 * 0.45 * Math.min(1, k);
        shrubs.push({ position: [ox, drawnGroundHeight(ox, oz) + sk * 0.28, oz], rotation: [rand(), yaw + k, rand()], scale: [sk * 1.15, sk * 0.85, sk] });
      }
    }
  }
  // Boulders along the airfield headland and its beach (strictly clear of hangar, apron, runway, pad & fuel depot).
  const boulders: T[] = [];
  for (let tries = 0; boulders.length < 60 && tries < 900; tries += 1) {
    const x = -130 + rand() * 140, z = -35 + rand() * 75;
    const y = drawnGroundHeight(x, z);
    if (y < -0.4 || y > 20) continue;
    if (x > RUNWAY.westX - 10 && x < RUNWAY.eastX + 14 && z > HANGAR.z - 12 && z < FUEL_DEPOT.z + 10) continue;
    if (Math.hypot(x - HANGAR.x, z - HANGAR.z) < 12) continue;
    const s = 0.5 + rand() * 1.6;
    boulders.push({ position: [x, y + s * 0.15, z], rotation: [rand() * 3, rand() * 3, rand() * 3], scale: [s * 1.3, s * 0.8, s] });
  }

  const hangar = hangarParts(HANGAR);
  const apronTopZ = hangar.frontZ + 0.5;
  const runwayNorthZ = PAD_CENTER[2] - RUNWAY.width / 2 - 0.6;
  const apronSurfaceY = hangar.floorY + (PAD_Y + 0.07 - hangar.floorY) * (1.1 / Math.max(0.1, runwayNorthZ - apronTopZ));
  activePatrolV64 = createPatrolV64Enhancements({
    sunDir,
    hangar: HANGAR,
    apronY: apronSurfaceY,
    apronZ: apronTopZ
  });

  const patrolSeaOptions: SierraWaterOptions = {
    id: "patrol-sea",
    name: "patrol sea",
    kind: "ocean",
    // The ocean grid spans `radius` metres edge to edge round the origin:
    // wide enough to reach past the farthest island and the fog horizon.
    shape: { kind: "infinite", radius: 9000 },
    height: 0,
    optics: "sierra",
    clarity: 1.18,
    turbidity: 0.045,
    shallowColor: OCEAN_SHALLOW,
    deepColor: OCEAN_DEEP,
    scatterColor: "#09446e",
    absorption: [0.34, 0.085, 0.038],
    waves: [
      { directionDeg: 20, wavelength: 18, steepness: 0.09, speed: 0.78 },
      { directionDeg: 70, wavelength: 9.5, steepness: 0.07, speed: 0.88 },
      { directionDeg: 160, wavelength: 4.8, steepness: 0.05, speed: 0.96 },
      { directionDeg: 250, wavelength: 2.6, steepness: 0.03, speed: 1.08 }
    ],
    normalScale: 0.92,
    normalSpeed: 0.36,
    windStrength: 0.92,
    sunGlint: 1.25,
    reflectionScale: 0.95,
    causticStrength: 0.04,
    // Subtle realistic shoreline kiss — zero bright white caustic webbing or fake flat foam.
    foam: { shoreDepth: 0.14, crest: 0.03 },
    reflection: { low: "ibl", medium: "ibl", high: "ssr", ultra: "ssr" },
    refraction: { low: false, medium: false, high: false, ultra: false }
  };

  const nodes: AuraNodeInput[] = [
    sky.gradient({
      name: "golden hour sky",
      zenith: "#184a8e",
      mid: { color: "#5d9bd4", blend: [0.03, 0.22] },
      horizon: "#f4c78e",
      ground: "#123456",
      zenithBlend: [0.16, 0.58],
      horizonHeight: -0.01,
      horizonSharpness: 1.4,
      haze: { color: "#e6c6a0", intensity: 0.16, falloff: 12 },
      sun: {
        elevationDeg: SUN.elevationDeg,
        azimuthDeg: SUN.azimuthDeg,
        color: "#ffd9a0",
        glow: [{ exponent: 6, intensity: 0.28 }, { exponent: 60, intensity: 0.62 }],
        discIntensity: 6,
        discSoftness: 0.25
      },
      clouds: { coverage: 0.56, speed: 0.35, color: "#ffe0bd" },
      captureEnvironment: false,
      affectsFog: false
    }),
    // Archipelago terrain (LOD tiles + far islands), sea floor and ocean.
    ...terrainNodes(ISLAND_GROUND),
    seaFloorNode(),
    world.water(patrolSeaOptions) as unknown as AuraNodeInput,
    // Sea stacks off the cliffs, distant coastal waterspout, soaring seabirds, pine forest, landmarks and cloud layers.
    ...seaStackNodes(),
    buildWaterspoutNode(),
    buildSeabirdFlockNode(),
    ...buildPatrolShockwaveNodes(),
    ...forestNodes(),
    ...landmarkNodes(),
    ...cloudNodes(),
    ...horizonBankNodes(),
    instances.polyhedron({ name: "shrubs", material: SHRUB, castShadow: true, receiveShadow: true, transforms: shrubs, params: { detail: 1, radius: 0.5 } }),
    instances.cone({ name: "grass-blades", material: TUFT, castShadow: false, receiveShadow: true, transforms: tufts, params: { radius: 1, radialSegments: 3 } }),
    instances.polyhedron({ name: "boulders", material: BOULDER, castShadow: true, receiveShadow: true, transforms: boulders, params: { detail: 1, radius: 0.5 } }),

    // Airbase: runway, pad, hangar and service assemblies, baked to one draw
    // per material (src/bake.ts).
    ...bakeStatic("airbase", [
    ...runwayEmbankment(),
      // Runway: concrete strip on asphalt shoulders running west from the
      // touchdown pad, with edge lines, centreline dashes and threshold bars.
      primitives
        .box({ name: "runway-shoulder", material: RUNWAY_SHOULDER, receiveShadow: true })
        .position(RUNWAY.centerX, PAD_Y + 0.01, PAD_CENTER[2])
        .scale([RUNWAY.length + 1.2, 0.12, RUNWAY.width + 1.4]),
      primitives
        .box({ name: "runway-concrete", material: RUNWAY_CONCRETE, receiveShadow: true })
        .position(RUNWAY.centerX, PAD_Y + 0.03, PAD_CENTER[2])
        .scale([RUNWAY.length, 0.12, RUNWAY.width]),
      ...[-1, 1].map((side) =>
        primitives
          .box({ name: `runway-edge-${side < 0 ? "n" : "s"}`, material: RUNWAY_PAINT, receiveShadow: true })
          .position(RUNWAY.centerX, PAD_Y + 0.095, PAD_CENTER[2] + side * (RUNWAY.width / 2 - 0.22))
          .scale([RUNWAY.length - 0.6, 0.012, 0.16])
      ),
      ...Array.from({ length: 6 }, (_, idx) =>
        primitives
          .box({ name: `runway-centreline-${idx}`, material: RUNWAY_PAINT, receiveShadow: true })
          .position(RUNWAY.westX + 3.2 + idx * 2.2, PAD_Y + 0.095, PAD_CENTER[2])
          .scale([1.1, 0.012, 0.16])
      ),
      ...Array.from({ length: 6 }, (_, idx) =>
        primitives
          .box({ name: `runway-threshold-${idx}`, material: RUNWAY_PAINT, receiveShadow: true })
          .position(RUNWAY.westX + 1.1, PAD_Y + 0.095, PAD_CENTER[2] - RUNWAY.width / 2 + 0.75 + idx * ((RUNWAY.width - 1.5) / 5))
          .scale([1.5, 0.012, 0.24])
      ),
      // Touchdown pad: a flush concrete disc at the sim's PAD_CENTER (the exact
      // disc the flight model lands on, radius PAD_RADIUS) with an amber ring
      // and an H, so the drawn deck and the touchdown rule are the same place.
      primitives
        .cylinder({ name: "touchdown-pad", material: PAD_CONCRETE, receiveShadow: true })
        .position(PAD_CENTER[0], PAD_Y + 0.05, PAD_CENTER[2])
        .scale([PAD_RADIUS * 2, 0.1, PAD_RADIUS * 2]),
      primitives
        .torus({ name: "touchdown-pad-ring", material: RUNWAY_PAINT_AMBER, receiveShadow: true })
        .position(PAD_CENTER[0], PAD_Y + 0.105, PAD_CENTER[2])
        .rotate(Math.PI / 2, 0, 0)
        .scale([PAD_RADIUS * 1.8, PAD_RADIUS * 1.8, 0.05]),
      ...[-1, 1].map((side) =>
        primitives
          .box({ name: `touchdown-pad-h-${side < 0 ? "w" : "e"}`, material: RUNWAY_PAINT, receiveShadow: true })
          .position(PAD_CENTER[0] + side * 0.6, PAD_Y + 0.11, PAD_CENTER[2])
          .scale([0.22, 0.012, 1.7])
      ),
      primitives
        .box({ name: "touchdown-pad-h-bar", material: RUNWAY_PAINT, receiveShadow: true })
        .position(PAD_CENTER[0], PAD_Y + 0.11, PAD_CENTER[2])
        .scale([1.2, 0.012, 0.22]),
      // Amber runway edge lights (small emissive practicals, not a fill).
      ...Array.from({ length: 6 }, (_, idx) =>
        primitives
          .sphere({ name: `runway-light-n-${idx}`, material: RUNWAY_LIGHT })
          .position(RUNWAY.westX + 0.6 + idx * (RUNWAY.length / 5.4), PAD_Y + 0.16, PAD_CENTER[2] - RUNWAY.width / 2 - 0.45)
          .scale(0.16)
      ),
      ...Array.from({ length: 6 }, (_, idx) =>
        primitives
          .sphere({ name: `runway-light-s-${idx}`, material: RUNWAY_LIGHT })
          .position(RUNWAY.westX + 0.6 + idx * (RUNWAY.length / 5.4), PAD_Y + 0.16, PAD_CENTER[2] + RUNWAY.width / 2 + 0.45)
          .scale(0.16)
      ),


      // Hangar, apron, fuel depot, radio mast, windsock and the ground beacons
      // under the ring gates: procedural multi-material assemblies.
      ...hangar.nodes,
      ...apronRamp(HANGAR.x, apronTopZ, hangar.floorY, runwayNorthZ, PAD_Y + 0.07, HANGAR.width * 0.82),
      ...fuelDepotParts("fuel-depot", FUEL_DEPOT.x, FUEL_DEPOT.z, FUEL_DEPOT.yaw),
      ...radioMastParts("radio-mast", 13, -9, 4.5),
      ...windsockParts(RUNWAY.westX + 2.4, PAD_CENTER[2] + RUNWAY.width / 2 + 1.6, Math.PI * 0.62),
      ...RING_GATES.flatMap((gate) => terrainBeaconParts(`ring-${gate.index}-beacon`, gate.position[0], gate.position[2]))
    ]),
    // Fuel service cart beside the apron, on the runway shoulder.
    model(assets.patrolFuelProp, {
      name: "apron-fuel-service-prop",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 1.05,
      castShadow: true,
      receiveShadow: true
    })
      .position(PAD_CENTER[0] - 2.6, PAD_Y + 0.08, PAD_CENTER[2] + RUNWAY.width / 2 + 0.9)
      .rotate(0, PAD_HEADING_YAW + 0.3, 0),
    // Departure threshold beacon at the western end of the runway.
    model(assets.patrolWingPadBeacon, {
      name: "departure-threshold-beacon",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 2.4,
      receiveShadow: true
    })
      .position(RUNWAY.westX - 1.4, drawnGroundHeight(RUNWAY.westX - 1.4, PAD_CENTER[2]) + 0.04, PAD_CENTER[2])
      .rotate(0, PAD_HEADING_YAW, 0),
    // Parked wingman on the apron in front of the hangar.
    model(assets.patrolPlaneA, {
      name: "apron-wingman-plane",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 2.6,
      castShadow: true,
      receiveShadow: true
    })
      // On the hangar apron, nose to the doors, off the departure line so it
      // never fills the chase camera on the pad (mobile included).
      .position(HANGAR.x - 1.4, hangar.floorY + (PAD_Y + 0.07 - hangar.floorY) * (1.1 / Math.max(0.1, runwayNorthZ - apronTopZ)) + 0.02, apronTopZ + 1.1)
      .rotate(0, Math.PI + 0.35, 0),

    // Six ordered ring gates at the extracted course positions. The torus
    // ring lies in local XY; yaw turns its aperture across the flight path.
    ...RING_GATES.map((gate) =>
      primitives
        .torus({ name: `ring-${gate.index}`, material: gate.index === 0 ? RING_ACTIVE : RING_QUEUED, params: { tube: 0.05, tubularSegments: 16, radialSegments: 72 } })
        .position(gate.position[0], gate.position[1], gate.position[2])
        .rotate(0, gate.yaw, 0)
        .scale([gate.radius * 2, gate.radius * 2, gate.radius * 0.9])
        .runtime(game.runtimeNode(`ring-${gate.index}`, { tags: ["ring-gate"] }))
    ),
    // Objective beacon shaft over the next unflown gate.
    primitives
      .cylinder({ name: "next-ring-beacon", material: BEACON })
      .position(RING_GATES[0]!.position[0], RING_GATES[0]!.position[1] + 6, RING_GATES[0]!.position[2])
      .scale([0.12, 12, 0.12])
      .runtime(game.runtimeNode("next-ring-beacon", { tags: ["objective-beacon"] })),
    // Player airframe (+X forward, matching the salvaged flight axes) and
    // the non-scoring ghost airframe in a pale shell.
    // Hero: patrolPlaneB, chosen over A/C because its measured axes are
    // clean (nose +Z, wings along X, PCA yaw -89 deg) with one centred
    // propeller disc on the nose face; A and C are modelled at a 17-40 deg
    // diagonal, so they bank and yaw off the flight path when posed.
    model(assets.patrolPlaneB, {
      name: "patrol-plane",
      role: "primaryVehicle",
      scaleMode: "fit",
      targetMaxDimension: HERO_TARGET_MAX_DIMENSION,
      castShadow: true
    })
      .position(PAD_CENTER[0], PAD_Y + 0.42, PAD_CENTER[2])
      .rotate(0, PAD_HEADING_YAW, 0)
      .runtime(game.runtimeNode("patrol-plane", { tags: ["typed-asset", "player"] })),
    // Dynamic engine afterburner cone and wingtip contrails attached in world space each frame.
    primitives
      .capsule({ name: "plane-afterburner", material: AFTERBURNER_MAT, castShadow: false })
      .position(PAD_CENTER[0] + 1.7, PAD_Y + 0.42, PAD_CENTER[2])
      .scale([0.07, 0.34, 0.07])
      .runtime(game.runtimeNode("plane-afterburner", { tags: ["player-fx"] })),
    primitives
      .cylinder({ name: "contrail-left", material: CONTRAIL_MAT, castShadow: false })
      .position(0, -65, 0)
      .scale([0.03, 3.2, 0.03])
      .runtime(game.runtimeNode("contrail-left", { tags: ["player-fx"] })),
    primitives
      .cylinder({ name: "contrail-right", material: CONTRAIL_MAT, castShadow: false })
      .position(0, -65, 0)
      .scale([0.03, 3.2, 0.03])
      .runtime(game.runtimeNode("contrail-right", { tags: ["player-fx"] })),
    // Cannon rounds: one stretched emissive capsule per live round in the
    // sim pool (gameplay/rounds.ts), re-posed along its velocity each frame.
    ...Array.from({ length: ROUND_NODE_COUNT }, (_, index) =>
      primitives
        .capsule({ name: `cannon-round-${index}`, material: TRACER_MAT })
        .position(0, -65 - index, 0)
        .scale([0.09, 2.6, 0.09])
        .runtime(game.runtimeNode(`cannon-round-${index}`, { tags: ["player-fx", "cannon-round"] }))
    ),
    // Muzzle flash at the nose, shown for the frames right after a shot.
    primitives
      .sphere({ name: "muzzle-flash", material: MUZZLE_MAT })
      .position(0, -66, 0)
      .scale([0.42, 0.42, 0.42])
      .runtime(game.runtimeNode("muzzle-flash", { tags: ["player-fx"] })),
    // Impact flashes where a round meets a drone (hit consequence in-world).
    ...Array.from({ length: IMPACT_NODE_COUNT }, (_, index) =>
      primitives
        .sphere({ name: `round-impact-${index}`, material: IMPACT_MAT, castShadow: false })
        .position(0, -80 - index, 0)
        .scale(0.6)
        .runtime(game.runtimeNode(`round-impact-${index}`, { tags: ["impact"] }))
    ),
    // Propeller: a translucent blur disc plus two blades, both centred on the
    // measured hub of the hero GLB (src/pose.ts HERO_HUB_NATIVE) and spun
    // about the nose axis with a capped drawn rate (M20).
    primitives
      .cylinder({ name: "prop-disc", material: PROP_DISC_MAT })
      .position(0, -67, 0)
      .scale([1.2, 0.02, 1.2])
      .runtime(game.runtimeNode("prop-disc", { tags: ["player-fx", "propeller"] })),
    primitives
      .box({ name: "prop-blades", material: PROP_BLADE_MAT })
      .position(0, -68, 0)
      .scale([1.15, 0.06, 0.035])
      .runtime(game.runtimeNode("prop-blades", { tags: ["player-fx", "propeller"] })),
    model(assets.patrolPlaneB, {
      name: "patrol-ghost",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: HERO_TARGET_MAX_DIMENSION,
      material: GHOST
    })
      .position(0, -60, 0)
      .runtime(game.runtimeNode("patrol-ghost", { tags: ["typed-asset", "ghost"] })),
    // Drone pool alternating the two procedural variants (quad-rotor
    // interceptor, delta scout), parked below the sea until a wave spawns.
    ...Array.from({ length: DRONE_NODE_COUNT }, (_, index) =>
      group(`drone-${index}`, index % 2 === 0 ? DRONE_QUAD : DRONE_DELTA, { scale: 1.15 })
        .position(0, -60 - index, 0)
        .runtime(game.runtimeNode(`drone-${index}`, { tags: ["procedural", "drone"] }))
    ),
    // Return-fire orb pool.
    ...Array.from({ length: ORB_NODE_COUNT }, (_, index) =>
      primitives
        .sphere({ name: `orb-${index}`, material: ORB })
        .position(0, -70 - index, 0)
        .scale(0.5)
        .runtime(game.runtimeNode(`orb-${index}`, { tags: ["orb"] }))
    ),
    // Fill from the cool sky side so shadowed faces keep detail; no shadow
    // (the look's golden-hour key is the single shadowed light).
    lights
      .directional({
        name: "sky fill",
        color: "#9cb8d8",
        intensity: 0.35,
        position: [-sunDir[0] * 400, 300, -sunDir[2] * 400],
        target: [0, 2, 0],
        shadow: false
      })
      .toJSON()
  ];
  return scene()
    .background("#d9a877")
    .add(
      looks.preset(LOOK_ID, {
        sun: { elevationDeg: SUN.elevationDeg, azimuthDeg: SUN.azimuthDeg },
        environmentIntensity: 0.75,
        environmentRotationDeg: 0,
        // Camera-fitted cascades: the world is far larger than one fixed box.
        key: { color: "#ffc489", intensity: 3.1, shadow: { mapSize: 2048, softness: 2.5, cascades: 2, maxDistance: 260 } },
        rim: { color: "#ffe2be", intensity: 0.22, azimuthDeg: SUN.azimuthDeg - 160 },
        // Crisp coastal aerial perspective: keeps deep-sapphire ocean & near/mid mountain cliffs razor sharp
        // while gracefully layering distant archipelago ridges into luminous horizon mist.
        fog: { color: "#b6cde0", near: 420, far: 3400, height: { mode: "linear", near: 420, far: 3400, maxOpacity: 0.68 } },
        grade: { contrast: 1.14, saturation: 1.16, temperature: 0.05 },
        post: "daylight-outdoor"
      })
    )
    // 6.0 uplift: production GTAO for the village, hangars, forest floor and terrain folds at chase-camera scale.
    .add(effects.ambientOcclusion({ name: "patrol ao", intensity: 1.5, radius: 2.4, falloff: 0.8, multiBounce: false }))
    .addMany(nodes)
    .addMany(activePatrolV64.nodes)
    .camera(
      camera.perspective({
        position: [initialPose.position[0], initialPose.position[1], initialPose.position[2]],
        target: [initialPose.target[0], initialPose.target[1], initialPose.target[2]],
        fov: initialPose.fov
      })
    );
}

// ---- chase rig -----------------------------------------------------------------

export interface PatrolRigState {
  position: [number, number, number];
  forward: [number, number, number];
  up: [number, number, number];
}

const RIG_BACK = 6.3;
const RIG_UP_WORLD = 1.75;
const RIG_UP_BODY = 0.55;
const RIG_LOOK_AHEAD = 8.5;
const RIG_LOOK_DROP = 0.35;
const RIG_FOV = 65;

/** Desired chase pose for an aircraft state: trailing behind and above the
 *  nose along its forward axis, aimed ahead so the ring corridor reads. */
export function patrolPoseFor(state: {
  readonly position: readonly [number, number, number];
  readonly forward: readonly [number, number, number];
  readonly up: readonly [number, number, number];
}): AuraCameraPose {
  const f = state.forward;
  const u = state.up;
  return {
    position: [
      state.position[0] - f[0] * RIG_BACK + u[0] * RIG_UP_BODY,
      state.position[1] - f[1] * RIG_BACK + RIG_UP_WORLD + u[1] * RIG_UP_BODY,
      state.position[2] - f[2] * RIG_BACK + u[2] * RIG_UP_BODY
    ],
    target: [
      state.position[0] + f[0] * RIG_LOOK_AHEAD,
      state.position[1] + f[1] * RIG_LOOK_AHEAD - RIG_LOOK_DROP,
      state.position[2] + f[2] * RIG_LOOK_AHEAD
    ],
    up: [0, 1, 0],
    roll: 0,
    fov: RIG_FOV,
    near: 0.05,
    far: WORLD_VIEW_FAR
  };
}

/** True when `point` sits inside the rig pose's forward cone. */
export function pointInRigFrame(
  pose: AuraCameraPose,
  point: readonly [number, number, number],
  margin = 0.92
): boolean {
  const fx = pose.target[0] - pose.position[0];
  const fy = pose.target[1] - pose.position[1];
  const fz = pose.target[2] - pose.position[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  const dx = point[0] - pose.position[0];
  const dy = point[1] - pose.position[1];
  const dz = point[2] - pose.position[2];
  const dl = Math.hypot(dx, dy, dz) || 1;
  const cos = (fx * dx + fy * dy + fz * dz) / (fl * dl);
  const halfAngleRad = ((pose.fov / 2) * Math.PI) / 180;
  return cos >= Math.cos(halfAngleRad * margin);
}

/** Smoothed chase rig reading a live aircraft state object each frame. */
export function createPatrolRig(state: {
  readonly position: readonly [number, number, number];
  readonly forward: readonly [number, number, number];
  readonly up: readonly [number, number, number];
}): AuraCameraRig & { readonly eye: readonly [number, number, number] } {
  const eye: [number, number, number] = [0, 0, 0];
  const target: [number, number, number] = [0, 0, 0];
  const snap = (): void => {
    const want = patrolPoseFor(state);
    for (let i = 0; i < 3; i += 1) {
      eye[i] = want.position[i]!;
      target[i] = want.target[i]!;
    }
  };
  snap();
  return {
    id: "patrol-wing.flight",
    eye,
    continuous: true,
    reset: snap,
    update: (ctx: AuraCameraRigContext): AuraCameraPose => {
      const dt = Math.min(Math.max(ctx.dt, 0.001), 0.1);
      const k = Math.min(1, dt / 0.18);
      const want = patrolPoseFor(state);
      for (let i = 0; i < 3; i += 1) {
        eye[i] += (want.position[i]! - eye[i]) * k;
        target[i] += (want.target[i]! - target[i]) * k;
      }
      return {
        position: [eye[0], eye[1], eye[2]],
        target: [target[0], target[1], target[2]],
        up: [0, 1, 0],
        roll: 0,
        fov: RIG_FOV,
        near: 0.05,
        far: WORLD_VIEW_FAR
      };
    }
  };
}
