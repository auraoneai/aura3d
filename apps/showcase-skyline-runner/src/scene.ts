// Skyline Runner scene builder: pure, shared by the app and the art-direction
// audit test. The app re-poses runtime nodes; this only authors the stage.
//
// Look (§6.1): golden-hour moving to sunrise across the three districts.
// The engine `golden-hour` preset owns key, fog and grade; a stylised
// sky.gradient paints the sunrise band behind the skyline. District colour
// lives in the roofs: Steel Dawn cool steel, Hanging Grove warm planted
// terraces, Crown Heights gold trim.
//
// Paid idol set on screen (A.2 #1): skylineRunnerA (hero), skylineRelayGate
// (district relay gates, the finish gate), skylineHvac (rooftop units on
// the back of roofs, out of the run lane), skylineDrone (patrol drones over
// the gaps; spinning-rotor stand-in is the whole drone bobbing, its rotors
// are baked), skylineLandmark (the sunrise skyline). Pickups are procedural
// relay shards; the former Kenney star/key and Quaternius crate are gone.
import {
  camera,
  game,
  group,
  instances,
  looks,
  material,
  model,
  primitives,
  scene,
  sky,
  type AuraNodeInput
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import {
  districtAt,
  SKYLINE_CHECKPOINTS,
  SKYLINE_COLLECTIBLES,
  SKYLINE_DISTRICTS,
  SKYLINE_FINISH,
  SKYLINE_HAZARDS,
  SKYLINE_MOVING_PLATFORMS,
  SKYLINE_PLATFORMS,
  SKYLINE_PLAYER_HEIGHT,
  SKYLINE_START,
  type SkylineDistrict
} from "./level";
import { movingPlatformCenterX } from "./run-sim";

export const LOOK_ID = "golden-hour" as const;

/**
 * Side-on camera (§6.1): the play plane is z = 0, the camera looks down -z with a slight high three-quarter.
 * `frameLift` raises eye and aim together (pitch unchanged) so the roof the runner stands on sits in the lower third
 * and a leap rises through the middle of the frame, with the sunrise skyline above it.
 */
export const SIDE_CAMERA = { distance: 9.6, height: 2.4, lookAhead: 1.6, fov: 44, frameLift: 2.2 } as const;

/** The three-quarter lift layer over the follow2d pose (main.ts installs it; the framing test applies the same). */
export function liftSideCameraPose<P extends { readonly position: readonly [number, number, number]; readonly target: readonly [number, number, number] }>(pose: P): P {
  const lift = SIDE_CAMERA.frameLift;
  return {
    ...pose,
    position: [pose.position[0], pose.position[1] + SIDE_CAMERA.height * 0.5 + lift, pose.position[2]],
    target: [pose.target[0], pose.target[1] + lift, pose.target[2]]
  };
}

/**
 * The finish gate stands this far past the finish line: the gate is side-on (posts at z = +-1.0 on its x), so a gate
 * on the finish x put its near post in front of the stopped runner in the results frame.
 */
export const FINISH_GATE_OFFSET = 1.1;

/** Drones hover over the long gaps, bobbing; one per district. */
export const DRONES: readonly { readonly id: string; readonly x: number; readonly y: number; readonly z: number }[] = [
  { id: "drone-steel", x: 9.1, y: 3.3, z: -1.6 },
  { id: "drone-grove", x: 31.7, y: 3.4, z: -1.6 },
  { id: "drone-crown", x: 47.6, y: 4.6, z: -1.8 }
];

const DISTRICT_PALETTE: Record<SkylineDistrict["id"], { deck: string; trim: string; riser: string }> = {
  "steel-dawn": { deck: "#3a4a5e", trim: "#9fb8d6", riser: "#27364a" },
  "hanging-grove": { deck: "#5a4634", trim: "#d9a066", riser: "#3d3226" },
  "crown-heights": { deck: "#4a3e2c", trim: "#f2c45a", riser: "#33291c" }
};

function districtMaterials(id: SkylineDistrict["id"]) {
  const c = DISTRICT_PALETTE[id];
  return {
    deck: material.blackRubber({ name: `${id} roof deck`, color: c.deck, roughness: 0.78 }),
    slab: material.clearcoatPaint({ name: `${id} roof slab`, color: c.riser, roughness: 0.42, clearcoat: 0.3 }),
    trim: material.clearcoatPaint({ name: `${id} edge trim`, color: c.trim, roughness: 0.24, clearcoat: 0.8 }),
    rail: material.brushedMetal({ name: `${id} safety rail`, color: "#8d96a3", roughness: 0.3 })
  };
}
const MATERIALS = Object.fromEntries(SKYLINE_DISTRICTS.map((d) => [d.id, districtMaterials(d.id)])) as Record<SkylineDistrict["id"], ReturnType<typeof districtMaterials>>;
const GROVE_PLANTER = material.blackRubber({ name: "grove planter soil", color: "#3b2f22", roughness: 0.95 });
const GROVE_LEAF = material.clearcoatPaint({ name: "grove leaf", color: "#5f7d3a", roughness: 0.7, clearcoat: 0.05 });
const SHARD = material.emissive({ name: "relay shard", color: "#ffd27a", emissive: "#ffb347", emissiveIntensity: 2.4, practical: true });
const SHARD_CORE = material.emissive({ name: "relay shard core", color: "#fff4d6", emissive: "#ffe3a3", emissiveIntensity: 3, practical: true });
const HAZARD = material.emissive({ name: "hazard glow", color: "#e5484d", emissive: "#e5484d", emissiveIntensity: 1.1, practical: true });
const HAZARD_METAL = material.brushedMetal({ name: "hazard grate", color: "#4b4f57", roughness: 0.4 });
const BEACON = material.emissive({ name: "relay beacon", color: "#62f8e7", emissive: "#62f8e7", emissiveIntensity: 2.2, practical: true });
const GHOST = material.emissive({ name: "best-run ghost", color: "#9fe8ff", emissive: "#6fd6ff", emissiveIntensity: 1.2, opacity: 0.35, practical: true });

function roofNodes(): AuraNodeInput[] {
  return SKYLINE_PLATFORMS.flatMap((p) => {
    const m = MATERIALS[districtAt(p.x).id];
    const cx = p.x + p.width / 2;
    const top = p.y + p.height;
    const nodes: AuraNodeInput[] = [
      primitives.box({ name: `${p.id} roof deck`, position: [cx, top - 0.04, 0], size: [p.width, 0.08, 1.6], material: m.deck, receiveShadow: true }),
      primitives.box({ name: `${p.id} roof slab`, position: [cx, p.y + p.height / 2 - 0.04, -0.1], size: [p.width + 0.3, p.height, 2.2], material: m.slab, receiveShadow: true }),
      primitives.box({ name: `${p.id} edge trim`, position: [cx, top - 0.05, 0.82], size: [p.width + 0.1, 0.1, 0.1], material: m.trim }),
      primitives.box({ name: `${p.id} back rail`, position: [cx, top + 0.55, -1.0], size: [p.width, 0.06, 0.06], material: m.rail }),
      primitives.box({ name: `${p.id} building`, position: [cx, p.y - 6, -0.3], size: [p.width + 0.2, 12, 2.4], material: m.slab, castShadow: false, receiveShadow: true })
    ];
    if (districtAt(p.x).id === "hanging-grove") {
      nodes.push(
        primitives.box({ name: `${p.id} planter`, position: [cx, top + 0.15, -0.85], size: [p.width * 0.7, 0.3, 0.4], material: GROVE_PLANTER }),
        primitives.sphere({ name: `${p.id} hedge`, position: [cx, top + 0.45, -0.85], material: GROVE_LEAF }).scale([p.width * 0.36, 0.32, 0.3])
      );
    }
    return nodes;
  });
}

function propNodes(): AuraNodeInput[] {
  // HVAC units sit on the back half of the wider roofs (z <= -1.1), out of the run lane.
  const hvacRoofs = ["launch", "mid", "grove-gate", "grove-dip", "crown-gate", "finish-run"];
  const hvacs = SKYLINE_PLATFORMS.filter((p) => hvacRoofs.includes(p.id)).map((p, i) =>
    model(assets.skylineHvac, { name: `rooftop hvac ${p.id}`, role: "setDressing", scaleMode: "fit", targetMaxDimension: 1.5, castShadow: true, receiveShadow: true })
      .position(p.x + p.width * (i % 2 === 0 ? 0.3 : 0.7), p.y + p.height, -1.55)
      .rotate(0, i * 0.4, 0)
  );
  const gates = SKYLINE_DISTRICTS.map((d) => {
    const roof = SKYLINE_PLATFORMS.find((p) => p.x === d.startX)!;
    return model(assets.skylineRelayGate, { name: `relay gate ${d.id}`, role: "setDressing", scaleMode: "fit", targetHeight: 2.2, castShadow: true, receiveShadow: true })
      .position(d.startX + 0.9, roof.y + roof.height, 0)
      .rotate(0, Math.PI / 2, 0);
  });
  const finishRoof = SKYLINE_PLATFORMS[SKYLINE_PLATFORMS.length - 1]!;
  return [
    ...hvacs,
    ...gates,
    group("finish relay gate", [
      model(assets.skylineRelayGate, { name: "finish relay gate body", role: "setDressing", scaleMode: "fit", targetHeight: 2.6, castShadow: true, receiveShadow: true }).rotate(0, Math.PI / 2, 0),
      primitives.box({ name: "finish relay beacon", position: [0, 2.75, 0], size: [0.24, 0.24, 1.6], material: BEACON })
    ], { position: [SKYLINE_FINISH.x + FINISH_GATE_OFFSET, finishRoof.y + finishRoof.height, 0] }).runtime(game.runtimeNode("goal", { tags: ["finish"] })),
    ...DRONES.map((d) =>
      model(assets.skylineDrone, { name: `patrol drone ${d.id}`, role: "setDressing", scaleMode: "fit", targetMaxDimension: 0.85, castShadow: true })
        .position(d.x, d.y, d.z)
        .runtime(game.runtimeNode(d.id, { tags: ["drone", "runtime"] }))
    ),
    // Sunrise skyline: three landmark clusters far behind the districts.
    ...[
      { x: 6, z: -42, s: 24, r: 0.3 },
      { x: 30, z: -50, s: 30, r: 1.4 },
      { x: 54, z: -44, s: 26, r: 2.2 }
    ].map((l, i) =>
      model(assets.skylineLandmark, { name: `sunrise landmark ${i + 1}`, role: "setDressing", scaleMode: "fit", targetMaxDimension: l.s, castShadow: false, receiveShadow: false })
        .position(l.x, -9, l.z)
        .rotate(0, l.r, 0)
    )
  ];
}

function pickupNodes(): AuraNodeInput[] {
  return SKYLINE_COLLECTIBLES.map((coin) =>
    group(`${coin.id} relay shard`, [
      primitives.cone({ name: `${coin.id} shard top`, position: [0, 0.14, 0], material: SHARD }).scale([0.24, 0.28, 0.24]),
      primitives.cone({ name: `${coin.id} shard base`, position: [0, -0.14, 0], material: SHARD }).rotate(Math.PI, 0, 0).scale([0.24, 0.28, 0.24]),
      primitives.sphere({ name: `${coin.id} core`, material: SHARD_CORE }).scale(0.09)
    ], { position: [coin.x, coin.y, 0.05] }).runtime(game.runtimeNode(`coin-${coin.id}`, { tags: ["collectible"] }))
  );
}

function hazardNodes(): AuraNodeInput[] {
  return SKYLINE_HAZARDS.flatMap((h) => [
    primitives.box({ name: `${h.id} grate`, position: [h.x + h.width / 2, h.y + 0.04, 0], size: [h.width, 0.08, 1.2], material: HAZARD_METAL }),
    instances.cone({
      name: `${h.id} spikes`,
      material: HAZARD,
      castShadow: false,
      transforms: Array.from({ length: 5 }, (_, i) => ({ position: [h.x + (h.width * (i + 0.5)) / 5, h.y + h.height / 2 + 0.05, 0] as [number, number, number], scale: [0.12, h.height, 0.12] as [number, number, number] }))
    })
  ]);
}

function checkpointNodes(): AuraNodeInput[] {
  return SKYLINE_CHECKPOINTS.map((c) =>
    primitives.torus({ name: `checkpoint ${c.id} ring`, material: BEACON })
      .position(c.x, c.y, 0.05)
      .scale([0.42, 0.42, 0.42])
      .runtime(game.runtimeNode(`checkpoint-${c.id}`, { tags: ["checkpoint"] }))
  );
}

export interface SkylineSceneOptions {
  readonly runnerAsset?: typeof assets.skylineRunnerA;
}

export function buildSkylineScene(options: SkylineSceneOptions = {}) {
  const lift = SKYLINE_MOVING_PLATFORMS[0];
  const steel = MATERIALS["steel-dawn"];
  return scene()
    .add(looks.preset(LOOK_ID, {
      // Low sunrise behind the skyline (camera looks -z), warm key raking the roofs.
      sun: { elevationDeg: 9, azimuthDeg: 200 },
      key: { color: "#ffb46b", intensity: 2.7, shadow: { mapSize: 2048, softness: 2, normalBias: 1.2, fit: { center: [28, 1.2, 0], extent: 34, depth: 50 } } },
      rim: { color: "#a9c6ff", intensity: 1.2, azimuthDeg: 20 },
      fog: { color: "#e3a979", near: 28, far: 120 },
      grade: { contrast: 1.07, saturation: 1.05, temperature: 0.18 },
      post: { bloom: { intensity: 0.22, threshold: 0.9 } }
    }))
    .add(sky.gradient({
      name: "sunrise over the districts",
      horizon: "#ffc78a",
      mid: { color: "#f09a6a", blend: [0, 0.14] },
      zenith: "#5a78a8",
      zenithBlend: [0.12, 0.6],
      ground: "#7a5a48",
      haze: { intensity: 0.3, falloff: 5 },
      sun: { elevationDeg: 9, azimuthDeg: 200, color: "#ffd08a", glow: [{ exponent: 8, intensity: 0.3 }, { exponent: 140, intensity: 0.8 }] },
      captureEnvironment: false,
      affectsFog: false
    }))
    .addMany([
      ...roofNodes(),
      ...propNodes(),
      ...pickupNodes(),
      ...hazardNodes(),
      ...checkpointNodes(),
      group("bonus lift", [
        primitives.box({ name: "bonus lift deck", size: [lift.width, lift.height, 1.2], material: steel.trim, castShadow: true, receiveShadow: true }),
        primitives.box({ name: "bonus lift underframe", position: [0, -0.16, 0], size: [lift.width * 0.8, 0.1, 0.9], material: steel.rail })
      ], { position: [movingPlatformCenterX(0), lift.y + lift.height / 2, 0] }).runtime(game.runtimeNode("platform-bonus-lift", { tags: ["platform", "moving"] })),
      model(options.runnerAsset ?? assets.skylineRunnerA, { name: "skyline hero", role: "primaryCharacter", scaleMode: "fit", targetHeight: SKYLINE_PLAYER_HEIGHT * 1.9, castShadow: true, receiveShadow: true })
        .position(SKYLINE_START.x, SKYLINE_START.y, 0)
        .runtime(game.runtimeNode("skyline-player", { tags: ["player", "runtime", "typed-asset"] })),
      primitives.capsule({ name: "best-run ghost", material: GHOST, castShadow: false, receiveShadow: false })
        .position(0, -20, 0.2)
        .scale([0.32, SKYLINE_PLAYER_HEIGHT * 0.95, 0.32])
        .runtime(game.runtimeNode("best-run-ghost", { tags: ["ghost", "runtime"] }))
    ])
    .camera(camera.perspective({
      position: [SKYLINE_START.x + SIDE_CAMERA.lookAhead, SKYLINE_START.y + SIDE_CAMERA.height + SIDE_CAMERA.frameLift, SIDE_CAMERA.distance],
      target: [SKYLINE_START.x + SIDE_CAMERA.lookAhead, SKYLINE_START.y + 0.9 + SIDE_CAMERA.frameLift, 0],
      fov: SIDE_CAMERA.fov
    }));
}
