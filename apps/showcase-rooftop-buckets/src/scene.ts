// Rooftop Buckets court scene: one pure builder shared by the browser route and
// the headless art-direction audit (tests/unit).
import {
  camera,
  effects,
  game,
  instances,
  lights,
  looks,
  material,
  model,
  primitives,
  scene,
  type AuraNodeInput
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { BACKBOARD_POSITION, HOOP_BASE_POSITION, type ShotSpot } from "./gameplay/court";
import { BALL_RADIUS } from "./gameplay/hoop-sim";

// §6.1 Rooftop Buckets: night-city summer night, warm sodium court light, deep blue skyline.
export const LOOK_ID = "night-city" as const;
export const AIM_DOTS = 6;
/** §6.1 camera: behind and above the shooter, rim unobstructed from every spot. */
export const CAMERA_POSITION: readonly [number, number, number] = [0.8, 3.45, 10.6];
export const CAMERA_TARGET: readonly [number, number, number] = [0, 2.35, 0.2];
export const CAMERA_FOV = 46;

/**
 * Procedural rooftop plant behind the parapet (PRD §7.8: multi-part,
 * multi-material). The generated skyline blocks (rooftopSkylineProp, 0.02
 * texels/px at gameplay distance) drew as smeared dark rocks, and the generated
 * practice hoop (rooftopHoop) read as torn at the frame edge, so neither is
 * mounted. Water tanks: [x, z, barrel diameter, barrel height, leg height].
 */
export const WATER_TANKS: readonly (readonly [number, number, number, number, number])[] = [
  [-10.2, -9.6, 2.6, 2.8, 4.2],
  [11.4, -11.8, 2.2, 2.4, 5.0]
];
/** HVAC condenser units on the roof deck beyond the side bleachers: [x, z, yaw]. */
export const HVAC_UNITS: readonly (readonly [number, number, number])[] = [
  [-11.2, -6.4, 0.3],
  [-12.6, -8.4, -0.2],
  [10.8, -6.0, -0.3],
  [12.4, -8.6, 0.2]
];

/** §6.1: gold bonus ball in the finale heat; orange streetball otherwise. */
// Gold bonus ball: bright, half-metal so it reads gold under the sodium flood (emissive at the audit's 0.1 cap).
export const GOLD_BALL_MAT = material.pbr({ name: "gold bonus ball", color: "#ffcc33", metalness: 0.55, roughness: 0.32, emissive: "#ffb21a", emissiveIntensity: 0.1 });
export const STREET_BALL_MAT = material.pbr({ name: "orange streetball", color: "#e8641e", roughness: 0.72, metalness: 0 });
const SODIUM_GLOW_MAT = material.emissive({ name: "sodium lamp head", color: "#ffb35c", emissive: "#ff9a3c", emissiveIntensity: 2.2 });
// At scaleMode: "world" and scale 1.0, the athlete GLBs stand 1.863 m tall
// with raw minimum Y = -1.016, so ATHLETE_FLOOR_OFFSET plants their shoes on
// the court deck (y = 0).
export const ATHLETE_FLOOR_OFFSET = 0;
// rooftopBall is already authored at the regulation 0.24 m diameter (manifest
// bounds [0.233, 0.24, 0.24], grounded: origin at the bottom of the ball). Under
// scaleMode "world" it must draw at scale 1; the former 0.24 drew a 5.8 cm ball
// that vanished on screen. BALL_ORIGIN_DROP moves the solver's ball centre to
// the GLB's bottom origin.
export const BALL_SCALE = 1;
export const BALL_ORIGIN_DROP = 0.12;
/** Aim-guide dots: 30% of the ball (7 cm). */
export const AIM_DOT_SCALE = 0.3;
// Three.js-grade PBR materials for the streetball rooftop venue.
const COURT_DECK_MAT = material.reflectiveFloor({
  name: "rooftop acrylic court deck",
  color: "#4a3426",
  roughness: 0.42,
  clearcoat: 0.45
});
const COURT_LINE_MAT = material.clearcoatPaint({
  name: "rooftop court markings",
  color: "#f2e6cf",
  roughness: 0.3
});
const BACKBOARD_GLASS_MAT = material.frostedGlass({
  name: "tempered glass backboard",
  color: "#e2e8f0",
  opacity: 0.55
});
const STANCHION_METAL_MAT = material.brushedMetal({
  name: "hoop stanchion and rooftop steel",
  color: "#8a7f72",
  roughness: 0.42
});
const NET_MAT = material.pbr({ name: "white cord net", color: "#f4f1ea", roughness: 0.85, metalness: 0 });
const TANK_WOOD_MAT = material.pbr({ name: "cedar water tank staves", color: "#6b4a2f", roughness: 0.82, metalness: 0 });
const TANK_ROOF_MAT = material.pbr({ name: "tar-paper tank roof", color: "#2a2422", roughness: 0.9, metalness: 0 });
const TANK_HOOP_MAT = material.pbr({ name: "rusted tank hoop bands", color: "#7a4a2c", roughness: 0.55, metalness: 0.7 });
const HVAC_SHELL_MAT = material.pbr({ name: "hvac condenser shell", color: "#9b968c", roughness: 0.5, metalness: 0.6 });
const HVAC_GRILLE_MAT = material.pbr({ name: "hvac fan grille", color: "#1d1d1f", roughness: 0.7, metalness: 0.4 });
const HVAC_LAMP_MAT = material.emissive({ name: "hvac status lamp", color: "#ff7a2a", emissive: "#ff7a2a", emissiveIntensity: 1.6 });
const CROWD_SHIRT_MAT = material.pbr({ name: "crowd shirts", color: "#ffffff", roughness: 0.8, metalness: 0 });
const CROWD_SKIN_MAT = material.pbr({ name: "crowd faces", color: "#ffffff", roughness: 0.65, metalness: 0 });
// Deep blue skyline (§6.1), never a lit grey slab.
const SKYLINE_LACQUER_MAT = material.pbr({
  name: "night skyline towers",
  color: "#16264a",
  roughness: 0.6,
  metalness: 0.2
});

/** Court GLB nodes for its built-in crowd: identical brown torsos and sphere heads in uniform rows. */
const COURT_CROWD_NODES = ["crowd torso 1-0", "crowd torso 1-1", "Sphere"].flatMap((name) => [name, `${name}.lod1`, `${name}.lod2`]);

type Vec3 = [number, number, number];
type InstanceTransform = { position: Vec3; rotation?: Vec3; scale: Vec3 };

/** Deterministic 0..1 hash so the crowd varies without a runtime RNG. */
function hash01(i: number, salt: number): number {
  const v = Math.sin((i + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

const CROWD_SHIRTS = ["#e8641e", "#1f6fb2", "#f2e6cf", "#2b2b30", "#c23b4a", "#38d6ff", "#ffd24d", "#4f7d3a", "#7b4fa0", "#d98d4a"];
const CROWD_SKIN = ["#f1c9a5", "#d9a37e", "#b27650", "#8a5636", "#5e3a24", "#e8b892"];

/**
 * Varied crowd on the rear bleacher (replaces the court GLB's uniform rows): four
 * tiers matching the bleacher steps, empty seats, per-fan height, build, lean,
 * yaw, shirt and skin colour, and some fans standing.
 */
export interface Crowd {
  bodies: InstanceTransform[];
  heads: InstanceTransform[];
  shirts: string[];
  skins: string[];
  /** Per-fan bob phase (rad), rate (Hz) and amplitude (m): standing fans bounce more. */
  bob: { phase: number; rate: number; amp: number }[];
}

export function buildCrowd(): Crowd {
  const bob: Crowd["bob"] = [];
  const bodies: InstanceTransform[] = [];
  const heads: InstanceTransform[] = [];
  const shirts: string[] = [];
  const skins: string[] = [];
  const tiers: readonly [number, number][] = [[0.41, -2.49], [0.75, -2.71], [1.09, -2.93], [1.43, -3.15]];
  let i = 0;
  tiers.forEach(([seatY, z], tier) => {
    for (let seat = 0; seat < 13; seat += 1, i += 1) {
      if (hash01(i, 1) < 0.22) continue; // empty seat
      const x = -5.7 + seat * 0.95 + (hash01(i, 2) - 0.5) * 0.22;
      const standing = hash01(i, 3) < 0.18;
      const height = 0.46 + hash01(i, 4) * 0.12 + (standing ? 0.2 : 0);
      const width = 0.3 + hash01(i, 5) * 0.1;
      const lean = (hash01(i, 6) - 0.5) * 0.22;
      const yaw = (hash01(i, 7) - 0.5) * 0.7;
      const zJitter = (hash01(i, 8) - 0.5) * 0.06;
      bodies.push({ position: [x, seatY + height / 2, z + zJitter], rotation: [0, yaw, lean], scale: [width, height, width * 0.7] });
      const head = 0.17 + hash01(i, 9) * 0.04;
      heads.push({ position: [x - Math.sin(lean) * height * 0.5, seatY + height + head * 0.45, z + zJitter], scale: [head, head * 1.12, head] });
      shirts.push(CROWD_SHIRTS[Math.floor(hash01(i, 10) * CROWD_SHIRTS.length)]!);
      skins.push(CROWD_SKIN[Math.floor(hash01(i, 11) * CROWD_SKIN.length)]!);
      bob.push({ phase: hash01(i, 12) * Math.PI * 2, rate: 0.9 + hash01(i, 13) * 1.1, amp: standing ? 0.07 : 0.035 + hash01(i, 14) * 0.02 });
      void tier;
    }
  });
  return { bodies, heads, shirts, skins, bob };
}

/** The crowd at time t: each fan bobs and sways on its own phase (a live bleacher, never a still row). */
export function crowdAt(crowd: Crowd, t: number): { bodies: InstanceTransform[]; heads: InstanceTransform[] } {
  const bodies: InstanceTransform[] = [];
  const heads: InstanceTransform[] = [];
  crowd.bodies.forEach((body, k) => {
    const { phase, rate, amp } = crowd.bob[k]!;
    const w = t * rate * Math.PI * 2 + phase;
    const dy = Math.max(0, Math.sin(w)) * amp;
    const sway = Math.sin(w * 0.5) * 0.06;
    const r = body.rotation ?? [0, 0, 0];
    bodies.push({ position: [body.position[0], body.position[1] + dy, body.position[2]], rotation: [r[0], r[1], r[2] + sway], scale: body.scale });
    const head = crowd.heads[k]!;
    const h = body.scale[1];
    heads.push({ position: [head.position[0] - Math.sin(sway) * h * 0.5, head.position[1] + dy, head.position[2]], scale: head.scale });
  });
  return { bodies, heads };
}

/** White cord net under the rim: vertical cords plus a lower ring. */
function buildNetTransforms(): InstanceTransform[] {
  const cords = 12;
  const top = HOOP_BASE_POSITION.y - 0.02;
  const length = 0.4;
  const out: InstanceTransform[] = [];
  for (let k = 0; k < cords; k += 1) {
    const a = (k / cords) * Math.PI * 2;
    const r = 0.19;
    out.push({ position: [HOOP_BASE_POSITION.x + Math.cos(a) * r, top - length / 2, HOOP_BASE_POSITION.z + Math.sin(a) * r], scale: [0.014, length, 0.014] });
    for (const [ringY, ringR] of [[top - length * 0.5, 0.18], [top - length, 0.15]] as const) {
      const mid = a + Math.PI / cords;
      out.push({
        position: [HOOP_BASE_POSITION.x + Math.cos(mid) * ringR, ringY, HOOP_BASE_POSITION.z + Math.sin(mid) * ringR],
        rotation: [0, -(mid + Math.PI / 2), 0],
        scale: [2 * ringR * Math.sin(Math.PI / cords) + 0.01, 0.014, 0.014]
      });
    }
  }
  return out;
}

/** Water tanks: staved barrel, conical tar roof, three hoop bands, four steel legs and a deck. */
function buildWaterTankNodes(): AuraNodeInput[] {
  const nodes: AuraNodeInput[] = [];
  const legs: InstanceTransform[] = [];
  const bands: InstanceTransform[] = [];
  WATER_TANKS.forEach(([x, z, d, h, legH], t) => {
    const base = legH;
    nodes.push(
      primitives.cylinder({ name: `water tank ${t} barrel`, material: TANK_WOOD_MAT, castShadow: false, receiveShadow: true, params: { radialSegments: 24 } })
        .position(x, base + h / 2, z).scale([d, h, d]),
      primitives.cone({ name: `water tank ${t} roof`, material: TANK_ROOF_MAT, castShadow: false, receiveShadow: true, params: { radialSegments: 24 } })
        .position(x, base + h + 0.35, z).scale([d * 1.08, 0.7, d * 1.08]),
      primitives.box({ name: `water tank ${t} deck`, material: STANCHION_METAL_MAT, castShadow: false, receiveShadow: true })
        .position(x, base - 0.06, z).scale([d * 1.15, 0.12, d * 1.15])
    );
    for (const f of [0.18, 0.5, 0.82]) bands.push({ position: [x, base + h * f, z], scale: [d * 1.03, 0.07, d * 1.03] });
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      legs.push({ position: [x + sx * d * 0.36, legH / 2, z + sz * d * 0.36], scale: [0.16, legH, 0.16] });
    }
  });
  nodes.push(
    instances.cylinder({ name: "water tank hoop bands", material: TANK_HOOP_MAT, castShadow: false, receiveShadow: true, transforms: bands }),
    instances.box({ name: "water tank steel legs", material: STANCHION_METAL_MAT, castShadow: false, receiveShadow: true, transforms: legs })
  );
  return nodes;
}

/** HVAC condensers: shell, top fan grille and hub, side louvres and a status lamp. */
function buildHvacNodes(): AuraNodeInput[] {
  const shells: InstanceTransform[] = [];
  const grilles: InstanceTransform[] = [];
  const louvres: InstanceTransform[] = [];
  const lamps: InstanceTransform[] = [];
  for (const [x, z, yaw] of HVAC_UNITS) {
    shells.push({ position: [x, 0.55, z], rotation: [0, yaw, 0], scale: [1.4, 1.1, 1.1] });
    grilles.push({ position: [x, 1.12, z], rotation: [0, yaw, 0], scale: [0.86, 0.05, 0.86] });
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    for (let k = 0; k < 5; k += 1) {
      louvres.push({ position: [x + fx * 0.56, 0.25 + k * 0.17, z + fz * 0.56], rotation: [0, yaw, 0], scale: [1.2, 0.04, 0.03] });
    }
    lamps.push({ position: [x + fx * 0.57 + Math.cos(yaw) * 0.55, 0.98, z + fz * 0.57 - Math.sin(yaw) * 0.55], rotation: [0, yaw, 0], scale: [0.06, 0.06, 0.02] });
  }
  return [
    instances.box({ name: "hvac condenser shells", material: HVAC_SHELL_MAT, castShadow: true, receiveShadow: true, transforms: shells }),
    instances.cylinder({ name: "hvac fan grilles", material: HVAC_GRILLE_MAT, castShadow: false, receiveShadow: true, transforms: grilles, params: { radialSegments: 20 } }),
    instances.box({ name: "hvac louvres", material: HVAC_GRILLE_MAT, castShadow: false, receiveShadow: false, transforms: louvres }),
    instances.box({ name: "hvac status lamps", material: HVAC_LAMP_MAT, castShadow: false, receiveShadow: false, transforms: lamps })
  ];
}

function buildCourtMarkingsTransforms() {
  // Key / paint lane, free-throw line, baseline, sidelines, and 8-segment 3pt arc
  const lines: { position: [number, number, number]; rotation?: [number, number, number]; scale: [number, number, number] }[] = [
    // Baseline & sidelines
    { position: [0, 0.008, -0.9], scale: [14.4, 0.012, 0.09] },
    { position: [-7.2, 0.008, 4.4], scale: [0.09, 0.012, 10.6] },
    { position: [7.2, 0.008, 4.4], scale: [0.09, 0.012, 10.6] },
    // Paint / key lane (width 3.6m,baseline z=-0.9 to free-throw line z=4.6)
    { position: [-1.8, 0.008, 1.85], scale: [0.08, 0.012, 5.5] },
    { position: [1.8, 0.008, 1.85], scale: [0.08, 0.012, 5.5] },
    { position: [0, 0.008, 4.6], scale: [3.68, 0.012, 0.08] },
    // Backboard shooter's square (white/orange target box on glass)
    { position: [0, 3.24, -0.31], scale: [0.62, 0.04, 0.02] },
    { position: [0, 2.86, -0.31], scale: [0.62, 0.04, 0.02] },
    { position: [-0.3, 3.05, -0.31], scale: [0.04, 0.42, 0.02] },
    { position: [0.3, 3.05, -0.31], scale: [0.04, 0.42, 0.02] }
  ];
  // 3-point arc segments (radius 6.6m around hoop [0, 0])
  const arcSegments = 9;
  const radius = 6.55;
  for (let i = 0; i < arcSegments; i += 1) {
    const a0 = -Math.PI * 0.4 + (i / arcSegments) * (Math.PI * 0.8);
    const a1 = -Math.PI * 0.4 + ((i + 1) / arcSegments) * (Math.PI * 0.8);
    const mid = (a0 + a1) * 0.5;
    const segLen = radius * (a1 - a0);
    lines.push({
      position: [Math.sin(mid) * radius, 0.008, Math.cos(mid) * radius],
      rotation: [0, mid + Math.PI * 0.5, 0],
      scale: [segLen, 0.012, 0.08]
    });
  }
  return lines;
}

function buildStanchionAndParapetTransforms() {
  return [
    // Hoop stanchion post, angled neck, and base counterweight
    { position: [0, 1.65, -1.18] as [number, number, number], scale: [0.22, 3.3, 0.22] as [number, number, number] },
    { position: [0, 3.2, -0.76] as [number, number, number], scale: [0.18, 0.18, 0.86] as [number, number, number] },
    { position: [0, 0.35, -1.55] as [number, number, number], scale: [0.85, 0.7, 1.1] as [number, number, number] },
    // Rooftop perimeter parapet coping & water-tower steel legs
    { position: [0, 0.45, -4.2] as [number, number, number], scale: [17.2, 0.9, 0.45] as [number, number, number] },
    { position: [-8.4, 0.45, 4.0] as [number, number, number], scale: [0.45, 0.9, 16.4] as [number, number, number] },
    { position: [8.4, 0.45, 4.0] as [number, number, number], scale: [0.45, 0.9, 16.4] as [number, number, number] },
    { position: [-10.5, 2.2, -9.5] as [number, number, number], scale: [0.22, 4.4, 0.22] as [number, number, number] },
    { position: [-8.5, 2.2, -9.5] as [number, number, number], scale: [0.22, 4.4, 0.22] as [number, number, number] },
    { position: [-9.5, 2.2, -10.8] as [number, number, number], scale: [0.22, 4.4, 0.22] as [number, number, number] }
  ];
}

function buildSkylineAndWaterTowerTransforms() {
  return [
    // Rooftop water tower barrel + cap at (-9.5, 5.4, -10.0)
    { position: [-9.5, 5.4, -10.0] as [number, number, number], scale: [2.6, 2.8, 2.6] as [number, number, number] },
    { position: [-9.5, 7.1, -10.0] as [number, number, number], scale: [1.8, 0.7, 1.8] as [number, number, number] },
    // Sunset skyline high-rise silhouettes across the horizon
    ...Array.from({ length: 8 }, (_, i) => ({
      position: [-30 + i * 8.6, 5.5 + ((i * 5) % 4) * 2.8, -32 - (i % 3) * 5] as [number, number, number],
      scale: [4.6, 12 + ((i * 3) % 5) * 3.6, 4.6] as [number, number, number]
    }))
  ];
}

export function buildRooftopScene(spot: ShotSpot) {
  const crowd = buildCrowd();
  const nodes: AuraNodeInput[] = [
    // Consolidated rooftop venue & bleachers (role: primaryWorld merges 203 static meshes -> 10 draw calls;
    // scaleMode: world preserves true 19.26m x 17.21m dimensions with internal court slab at z=[ -3..11 ], y=0).
    model(assets.rooftopCourt, {
      name: "rooftop court",
      role: "primaryWorld",
      scaleMode: "world",
      castShadow: false,
      receiveShadow: true,
      // The GLB's crowd is one brown torso and sphere-head figure repeated in rows; buildCrowd() replaces it.
      hiddenNodeNames: COURT_CROWD_NODES
    }).position(0, 0, 0),
    // Reflective hardwood/acrylic rooftop playing surface + clearcoat painted key & 3pt arc
    primitives.box({
      name: "rooftop court surface deck",
      material: COURT_DECK_MAT,
      castShadow: false,
      receiveShadow: true
    })
      .position(0, -0.008, 4.2)
      .scale([15.6, 0.016, 11.6]),
    instances.box({
      name: "court key and three-point markings",
      material: COURT_LINE_MAT,
      castShadow: false,
      receiveShadow: true,
      transforms: buildCourtMarkingsTransforms()
    }),
    // Game hoop: measured backboard + rim meshes at the sim's court constants.
    model(assets.rooftopBackboard, {
      name: "backboard",
      role: "primaryWorld",
      scaleMode: "world",
      castShadow: true,
      receiveShadow: true
    }).position(BACKBOARD_POSITION.x, BACKBOARD_POSITION.y, BACKBOARD_POSITION.z),
    primitives.box({
      name: "tempered glass backboard panel",
      material: BACKBOARD_GLASS_MAT,
      castShadow: false,
      receiveShadow: true
    })
      .position(BACKBOARD_POSITION.x, BACKBOARD_POSITION.y, BACKBOARD_POSITION.z + 0.02)
      .scale([BACKBOARD_POSITION.width, BACKBOARD_POSITION.height, 0.03]),
    instances.box({
      name: "hoop stanchion",
      material: STANCHION_METAL_MAT,
      castShadow: true,
      receiveShadow: true,
      transforms: buildStanchionAndParapetTransforms().slice(0, 3)
    }),
    model(assets.rooftopRim, {
      name: "rim",
      role: "primaryWorld",
      scaleMode: "world",
      castShadow: true,
      receiveShadow: false
    }).position(HOOP_BASE_POSITION.x, HOOP_BASE_POSITION.y, HOOP_BASE_POSITION.z),
    instances.box({
      name: "rooftop parapet coping",
      material: STANCHION_METAL_MAT,
      castShadow: false,
      receiveShadow: true,
      transforms: buildStanchionAndParapetTransforms().slice(3, 6)
    }),
    // Rooftop plant beyond the court: procedural water tanks and HVAC condensers.
    ...buildWaterTankNodes(),
    ...buildHvacNodes(),
    // Varied fans on the rear bleacher.
    instances.capsule({ name: "crowd bodies", material: CROWD_SHIRT_MAT, castShadow: false, receiveShadow: true, transforms: crowd.bodies, colors: crowd.shirts })
      .runtime(game.runtimeNode("crowd-bodies", { tags: ["crowd", "runtime"] })),
    instances.sphere({ name: "crowd heads", material: CROWD_SKIN_MAT, castShadow: false, receiveShadow: true, transforms: crowd.heads, colors: crowd.skins })
      .runtime(game.runtimeNode("crowd-heads", { tags: ["crowd", "runtime"] })),
    // White net under the sim rim.
    instances.box({ name: "rim net cords", material: NET_MAT, castShadow: false, receiveShadow: false, transforms: buildNetTransforms() }),
    instances.box({
      name: "distant skyline towers",
      material: SKYLINE_LACQUER_MAT,
      castShadow: false,
      receiveShadow: false,
      transforms: buildSkylineAndWaterTowerTransforms().slice(2)
    }),
    // Generated bench with cooler and cones at the sideline, out of every shot lane.
    model(assets.rooftopCourtProp, {
      name: "sideline bench",
      role: "setDressing",
      scaleMode: "fit",
      targetMaxDimension: 1.6,
      castShadow: true,
      receiveShadow: true
    }).position(-7.6, 0, 6.8).rotate(0, Math.PI / 2, 0),
    // Two sodium floodlight heads over the court (practical emitters).
    primitives.box({ name: "sodium lamp head west", material: SODIUM_GLOW_MAT, castShadow: false, receiveShadow: false })
      .position(-6.2, 7.2, 1.2).scale([0.9, 0.18, 0.5]),
    primitives.box({ name: "sodium lamp head east", material: SODIUM_GLOW_MAT, castShadow: false, receiveShadow: false })
      .position(6.2, 7.2, 1.2).scale([0.9, 0.18, 0.5]),
    // Pebbled rubber streetball (0.24 m regulation diameter)
    model(assets.rooftopBall, {
      name: "basketball",
      role: "primaryCharacter",
      scaleMode: "world",
      castShadow: true,
      receiveShadow: true,
      material: STREET_BALL_MAT
    })
      .position(spot.x, 1.42 - BALL_ORIGIN_DROP, spot.z - 0.34)
      .scale(BALL_SCALE)
      .runtime(game.runtimeNode("ball", { tags: ["basketball", "runtime"] })),
    // Gold bonus ball (heat 5). The ball GLB's base-colour texture is orange, so a gold
    // material on it multiplies to red-orange; an untextured sphere draws true gold.
    primitives.sphere({ name: "gold bonus ball", material: GOLD_BALL_MAT, castShadow: true, receiveShadow: true, params: { widthSegments: 32, heightSegments: 20 } })
      .position(0, -50, 0)
      .scale(BALL_RADIUS * 2)
      .runtime(game.runtimeNode("gold-ball", { tags: ["basketball", "gold", "runtime"] })),
    // Grounded 1.86 m shooter & defender in world scale
    model(assets.rooftopShooterA, {
      name: "shooter",
      role: "primaryCharacter",
      scaleMode: "fit",
      targetHeight: 1.86,
      castShadow: true,
      receiveShadow: true
    })
      .position(spot.x, ATHLETE_FLOOR_OFFSET, spot.z)
      .rotate(0, Math.PI, 0)
      .animate({ clip: "idle", loop: true, speed: 1 })
      .runtime(game.runtimeNode("shooter", { tags: ["shooter", "runtime"] })),
    model(assets.rooftopDefenderA, {
      name: "defender",
      role: "primaryCharacter",
      scaleMode: "fit",
      targetHeight: 1.86,
      castShadow: true,
      receiveShadow: true
    })
      .position(-1.55, ATHLETE_FLOOR_OFFSET, 2.1)
      .animate({ clip: "defensiveSlide", loop: true, speed: 1 })
      .runtime(game.runtimeNode("defender", { tags: ["defender", "runtime"] })),
    ...Array.from({ length: AIM_DOTS }, (_, i) =>
      model(assets.rooftopBall, {
        name: `aim guide dot ${i}`,
        scaleMode: "world",
        castShadow: false,
        receiveShadow: false
      })
        .position(0, -50, 0)
        .scale(AIM_DOT_SCALE)
        .runtime(game.runtimeNode(`aim-dot-${i}`, { tags: ["aim-guide", "runtime"] }))
    )
  ];

  return scene()
    .add(looks.preset(LOOK_ID, {
      // Moonlit key with a shadow box pinned to the court (15.6 x 11.6 m deck + hoop).
      key: { color: "#b8c4e8", intensity: 0.55, shadow: { softness: 1.5, filter: "pcf", fit: { center: [0, 0, 3.6], extent: [9.5, 8.5], depth: 40 } } },
      rim: { color: "#ffb35c", intensity: 1.4, azimuthDeg: 160 },
      grade: { contrast: 1.12, saturation: 1.15, temperature: 0.18 }
    }))
    // Warm sodium wash over the court (one unshadowed practical; the key casts).
    .add(lights.spot({
      name: "sodium court flood",
      color: "#ff9a3c",
      intensity: 1300,
      position: [0, 9.5, 5.5],
      target: [0, 0, 3.4],
      angle: 1.05,
      penumbra: 0.65,
      decay: 1.6,
      shadow: false
    }))
    .add(effects.bloom({ intensity: 0.3, threshold: 0.86, radius: 0.35 }))
    .addMany(nodes)
    .camera(camera.perspective({ position: [...CAMERA_POSITION], target: [...CAMERA_TARGET], fov: CAMERA_FOV }));
}

