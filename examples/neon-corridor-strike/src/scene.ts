// examples/neon-corridor-strike/src/scene.ts — the authored corridor scene (moved out of main.ts so the
// art-direction unit test audits the exact scene the route mounts).
import {
  camera,
  game,
  group,
  groundedRenderedAssetPlacement,
  lights,
  looks,
  material,
  model,
  primitives,
  scene,
  type AuraNodeInput
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { BULKHEADS, CRATE_SPOTS, EYE_HEIGHT, TARGETS } from "./rules";

// §6.1: interior-industrial service deck (charcoal steel, sodium pools, cyan friendly, red enemy and alarm).
export const LOOK_ID = "interior-industrial" as const;
/** Warden body height on the deck (the GLB is 1.0 m tall, grounded, facing +Z). */
export const WARDEN_HEIGHT = 1.85;
export const wardenScale = groundedRenderedAssetPlacement(assets.corridorWardenAA, { targetHeight: WARDEN_HEIGHT, floorY: 0 }).scale;
/** Torso hit-sphere centre above the feet (rules TARGETS sit their centre at y 1.3 on the deck). */
export const WARDEN_CENTRE_Y = 1.3;

export function buildCorridorScene() {
  const nodes: AuraNodeInput[] = [
    // Corridor shell: dark deck + ceiling slabs, modular wall panels down
    // both sides, emissive guide strips, crate cover along the lane.
    primitives.box({
      name: "corridor deck",
      size: [6.4, 0.1, 27],
      position: [0, -0.05, -2],
      material: material.pbr({ color: "#11182c", roughness: 0.35, metalness: 0.55 }),
      receiveShadow: true
    }),
    primitives.box({
      name: "corridor ceiling",
      size: [6.4, 0.1, 27],
      position: [0, 3.05, -2],
      material: material.pbr({ color: "#0b0e18", roughness: 0.5, metalness: 0.4 })
    }),
    ...wallPanelNodes(),
    primitives.box({
      name: "guide strip west",
      size: [0.08, 0.08, 26],
      position: [-2.55, 2.55, -2],
      material: material.emissive({ color: "#4de8ff", emissive: "#4de8ff", emissiveIntensity: 1.5 })
    }),
    primitives.box({
      name: "guide strip east",
      size: [0.08, 0.08, 26],
      position: [2.55, 2.55, -2],
      material: material.emissive({ color: "#ff5d7d", emissive: "#ff5d7d", emissiveIntensity: 1.3 })
    }),
    ...bulkheadNodes(),
    ...crateNodes(),
    ...bayDressingNodes(),
    ...targetSceneNodes(),
    // Primitive pulse-rifle viewmodel + shot feedback (real nodes, not
    // effects-only): parked under the deck until the frame loop poses them.
    // Pulse-rifle viewmodel. The GLB's barrel runs along its +X (muzzle at +X in the release probe), so the model is
    // turned +90 deg inside a runtime group that the frame loop aims down the view direction (-Z local).
    group("pulse rifle viewmodel rig", [
      model(assets.corridorPulseRifle, {
        name: "pulse rifle viewmodel",
        role: "setDressing",
        targetMaxDimension: 0.62,
        castShadow: false,
        receiveShadow: false
      })
        .position(0, -0.12, 0)
        .rotate(0, Math.PI / 2, 0)
    ])
      .position(0, -50, 0)
      .runtime(game.runtimeNode("weapon-viewmodel", { tags: ["weapon", "runtime"] })),
    primitives.box({
      name: "muzzle flash",
      size: [0.16, 0.16, 0.16],
      position: [0, -50, 0],
      material: material.emissive({ color: "#ff9d12", emissive: "#ff9d12", emissiveIntensity: 2.2 })
    }).runtime(game.runtimeNode("muzzle-flash", { tags: ["fx", "runtime"] })),
    primitives.box({
      name: "hit spark",
      size: [0.22, 0.22, 0.22],
      position: [0, -50, 0],
      material: material.emissive({ color: "#4de8ff", emissive: "#4de8ff", emissiveIntensity: 2 })
    }).runtime(game.runtimeNode("hit-spark", { tags: ["fx", "runtime"] }))
  ];

  // §6.1 interior-industrial: the look owns the IBL, grade and the one shadowed key, pinned to the 6 x 27 m deck
  // (shadow.fit) with a soft edge so crate and warden shadows do not swim as the eye moves. Three practicals stage
  // the bays: cyan at spawn (friendly), a sodium pool mid-corridor, and the red alarm wash at the exit door where the
  // last wardens stand, so the signature frame reads a dark silhouette against red.
  return scene()
    .add(looks.preset(LOOK_ID, {
      exposureEv: -0.2,
      key: { intensity: 1.4, color: "#ffd9a8", shadow: { mapSize: 2048, softness: 3, normalBias: 1.5, fit: { center: [0, 1.2, -2], extent: [4, 14], depth: 24 } } },
      rim: { color: "#ff3b30", intensity: 1.2, azimuthDeg: 180 },
      grade: { contrast: 1.15, saturation: 1.05, temperature: -0.04 },
      fog: { color: "#140c10", near: 6, far: 34 }
    }))
    .addMany(nodes)
    .add(lights.point({ name: "spawn practical", position: [0, 2.4, 7], color: "#4de8ff", intensity: 1.4 }))
    .add(lights.point({ name: "mid bay sodium pool", position: [0, 2.5, -3], color: "#ffa64d", intensity: 2.2 }))
    .add(lights.point({ name: "exit alarm wash", position: [0, 2.3, -13.6], color: "#ff2d2d", intensity: 3.2 }))
    .camera(camera.perspective({ position: [0, EYE_HEIGHT, 9], target: [0, 1.5, 2], fov: 60 }));
}

function wallPanelNodes(): AuraNodeInput[] {
  const nodes: AuraNodeInput[] = [];
  const wallMetal = material.pbr({ name: "corridor wall graphite", color: "#182038", roughness: 0.42, metalness: 0.62 });
  const wallInset = material.pbr({ name: "corridor wall inset", color: "#0d1326", roughness: 0.55, metalness: 0.48 });
  const cyanStrip = material.emissive({ name: "cyan wall conduit", color: "#4de8ff", emissive: "#4de8ff", emissiveIntensity: 1.7 });
  const redStrip = material.emissive({ name: "red wall conduit", color: "#ff5d7d", emissive: "#ff5d7d", emissiveIntensity: 1.35 });
  const sidePanel = (name: string, x: number, z: number, inward: -1 | 1, accent: typeof cyanStrip): AuraNodeInput =>
    group(name, [
      primitives.box({ name: `${name} armored slab`, size: [0.22, 2.85, 2.72], position: [0, 1.43, 0], material: wallMetal, castShadow: true, receiveShadow: true }),
      primitives.box({ name: `${name} recessed service panel`, size: [0.08, 1.65, 1.72], position: [inward * 0.13, 1.42, 0], material: wallInset, castShadow: false, receiveShadow: true }),
      primitives.box({ name: `${name} front rib`, size: [0.18, 2.9, 0.12], position: [inward * 0.03, 1.45, -1.28], material: wallMetal, castShadow: true, receiveShadow: true }),
      primitives.box({ name: `${name} rear rib`, size: [0.18, 2.9, 0.12], position: [inward * 0.03, 1.45, 1.28], material: wallMetal, castShadow: true, receiveShadow: true }),
      primitives.box({ name: `${name} upper conduit`, size: [0.05, 0.055, 2.05], position: [inward * 0.18, 2.36, 0], material: accent, castShadow: false, receiveShadow: false }),
      primitives.box({ name: `${name} lower conduit`, size: [0.045, 0.045, 1.65], position: [inward * 0.18, 0.62, 0], material: accent, castShadow: false, receiveShadow: false })
    ], { position: [x, 0, z] });
  const endPanel = (name: string, x: number, z: number, accent: typeof cyanStrip): AuraNodeInput =>
    group(name, [
      primitives.box({ name: `${name} armored slab`, size: [2.05, 2.85, 0.22], position: [0, 1.43, 0], material: wallMetal, castShadow: true, receiveShadow: true }),
      primitives.box({ name: `${name} recessed service panel`, size: [1.4, 1.65, 0.08], position: [0, 1.42, 0.13], material: wallInset, castShadow: false, receiveShadow: true }),
      primitives.box({ name: `${name} vertical conduit`, size: [0.055, 2.05, 0.05], position: [0.72, 1.42, 0.18], material: accent, castShadow: false, receiveShadow: false })
    ], { position: [x, 0, z] });

  for (let i = 0; i < 9; i += 1) {
    const z = 9.5 - i * 3;
    nodes.push(sidePanel(`west wall ${i}`, -2.9, z, 1, cyanStrip));
    nodes.push(sidePanel(`east wall ${i}`, 2.9, z, -1, redStrip));
  }
  for (const x of [-2.15, 2.15]) {
    nodes.push(endPanel(`exit wall ${x}`, x, -15.2, redStrip));
    nodes.push(endPanel(`spawn wall ${x}`, x, 11.2, cyanStrip));
  }
  return nodes;
}

function bayDressingNodes(): AuraNodeInput[] {
  return [
    model(assets.corridorBlastDoor, {
      name: "exit blast door",
      role: "setDressing",
      targetMaxDimension: 2.75,
      castShadow: true,
      receiveShadow: true
    })
      .position(0, 0, -15.05)
      .rotate(0, 0, 0),
    model(assets.corridorAlarmBeacon, {
      name: "exit alarm beacon west",
      role: "setDressing",
      targetMaxDimension: 0.45,
      castShadow: true,
      receiveShadow: false
    })
      .position(-1.55, 2.28, -14.72),
    model(assets.corridorAlarmBeacon, {
      name: "exit alarm beacon east",
      role: "setDressing",
      targetMaxDimension: 0.45,
      castShadow: true,
      receiveShadow: false
    })
      .position(1.55, 2.28, -14.72),
    model(assets.corridorAlarmBeacon, {
      name: "spawn alarm beacon",
      role: "setDressing",
      targetMaxDimension: 0.42,
      castShadow: true,
      receiveShadow: false
    })
      .position(0, 2.3, 10.95)
  ];
}

/** Half-width service bulkheads from the rules cover list: they block movement, shots and warden sight lines. */
function bulkheadNodes(): AuraNodeInput[] {
  const steel = material.pbr({ name: "bulkhead steel", color: "#1c2540", roughness: 0.4, metalness: 0.66 });
  const plate = material.pbr({ name: "bulkhead hazard plate", color: "#3a2a12", roughness: 0.6, metalness: 0.3 });
  const edge = material.emissive({ name: "bulkhead amber edge", color: "#ffb347", emissive: "#ffb347", emissiveIntensity: 1.2 });
  return BULKHEADS.map((box) => {
    const w = box.max[0] - box.min[0], h = box.max[1] - box.min[1], d = box.max[2] - box.min[2];
    const cx = (box.min[0] + box.max[0]) / 2, cz = (box.min[2] + box.max[2]) / 2;
    const open = cx < 0 ? 1 : -1; // the open side of the lane
    return group(box.id, [
      primitives.box({ name: `${box.id} slab`, size: [w, h, d], position: [0, h / 2, 0], material: steel, castShadow: true, receiveShadow: true }),
      primitives.box({ name: `${box.id} hazard plate`, size: [w - 0.3, 0.5, d + 0.04], position: [0, 0.4, 0], material: plate, castShadow: false, receiveShadow: true }),
      primitives.box({ name: `${box.id} edge light`, size: [0.05, h - 0.3, d + 0.05], position: [open * (w / 2 - 0.03), h / 2, 0], material: edge, castShadow: false, receiveShadow: false })
    ], { position: [cx, 0, cz] });
  });
}

function crateNodes(): AuraNodeInput[] {
  // Footprints come from the rules cover list (axis-aligned, so the drawn crate matches its collision box).
  return CRATE_SPOTS.map(([x, z], index) =>
    model(assets.corridorCrate, {
      name: `cover crate ${index}`,
      role: "setDressing",
      targetMaxDimension: 0.95,
      castShadow: true,
      receiveShadow: true
    })
      .position(x, 0, z)
  );
}

function targetSceneNodes(): AuraNodeInput[] {
  // Rigged warden bodies on the deck, feet at y 0, facing +Z (toward spawn) until they notice the player.
  return TARGETS.map((def) =>
    model(assets.corridorWardenAA, { name: `corridor warden ${def.id}`, castShadow: true, receiveShadow: true })
      .position(def.center[0], def.center[1] - WARDEN_CENTRE_Y, def.center[2])
      .scale(wardenScale)
      .runtime(game.runtimeNode(def.id, { tags: ["target", "runtime"] }))
  );
}

