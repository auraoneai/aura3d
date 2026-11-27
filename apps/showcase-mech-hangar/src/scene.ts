// Mech Hangar scene: the authored hangar bay + pit, built from the paid idol parts. Pure (no app, no DOM), so the
// art-direction unit test audits exactly the nodes the game mounts.
//
// Hero assembly (measured, not guessed): every part is an idol GLB normalised to minY 0 and centred in X/Z (front +Z),
// so a part's local origin is the centre of its footprint at its lowest point. SOCKETS below are derived from the
// vertices; the stacked hero stands ~3.7 m (legs 2.20 + torso 1.80 seated 1.879 up), in the enemy mech's 4.2 m class.
import {
  camera,
  game,
  group,
  lights,
  looks,
  material,
  model,
  primitives,
  scene,
  type AuraNodeInput
} from "@aura3d/engine";
import { assets } from "./aura-assets.route";
import { quatToEulerZYX } from "./mechPose";
import { ENEMY_START_X, HERO_START_X, PIT_MAX_X, PIT_MIN_X, type SocketId } from "./sim";

export const LOOK_ID = "interior-industrial" as const;

/** Overall scale of the hero assembly (parts are authored at 1 unit = 1 m). */
export const MECH_SCALE = 1.0;
/**
 * Socket transforms in the hero assembly's local frame (+Z forward, +X the mech's left, feet at y 0), computed from
 * the GLB vertices by tests/unit/assembly.test.ts (which re-derives and asserts them):
 *   torso: waist-ring centroid (-0.017, 0.071, 0.107) seated on the legs' hip deck centroid (-0.003, 2.089, -0.160)
 *          at the deck's centre-column p50 height 1.879.
 *   arms:  each arm's principal axis (PCA) is turned (shortest arc) onto a down-and-forward hang, and its shoulder-hub
 *          end (the higher 15% of vertices along the axis) is placed 0.12 m outboard of the torso hardpoint centroid
 *          (|x| > 0.75 vertices: +x (0.822, 1.198, -0.036), -x (-0.819, 1.238, 0.037)).
 */
export interface SocketPose {
  readonly position: readonly [number, number, number];
  /** Quaternion [x, y, z, w]. */
  readonly quaternion: readonly [number, number, number, number];
}

/** Arm hang direction in the mech frame (unit after normalising): mostly down, splayed outboard, reaching forward. */
export const ARM_HANG: readonly [number, number, number] = [0.18, -0.93, 0.32];
export const ARM_OUTBOARD = 0.12;

export const SOCKETS: Readonly<Record<SocketId, SocketPose>> = {
  legs: { position: [0, 0, 0], quaternion: [0, 0, 0, 1] },
  torso: { position: [0.014, 1.879, -0.267], quaternion: [0, 0, 0, 1] },
  armLeft: { position: [0.826, 1.993, -0.644], quaternion: [0.491, 0.045, -0.145, 0.858] },
  armRight: { position: [-0.65, 1.748, -0.238], quaternion: [0.208, 0.059, 0.288, 0.933] }
};

/** Height above the hero's own frame where a part hangs on the crane before it is lowered (metres). */
export const CRANE_LIFT = 2.6;

export const TURNTABLE_X = HERO_START_X - 3.6;
export const TURNTABLE_Z = -1.2;
export const GANTRY_SCALE = 2.2;
export const ENEMY_HEIGHT = 4.2;
export const PILOT_HEIGHT = 1.78;
export const PILOT_POS: readonly [number, number, number] = [TURNTABLE_X + 2.7, 0, TURNTABLE_Z + 1.9];
export const CART_POS: readonly [number, number, number] = [TURNTABLE_X + 3.2, 0, TURNTABLE_Z + 1.0];

/** Shadow box pinned to the bay + pit (texel-locked, never swims as the camera moves). */
export const SHADOW_FIT = { center: [-1.5, 0, -0.5] as [number, number, number], extent: 11, depth: 40 };

/**
 * Measured source max dimension per part (normalised GLBs, minY 0, centred X/Z). Parts mount with scaleMode "fit" at
 * exactly this size, which reproduces the source frame whatever root transform the optimised bytes carry (the
 * meshopt/quantised derivatives wrap the mesh in a scaled, offset node, so scaleMode "world" drew them ~21x).
 */
export const PART_MAX_DIM = { legs: 2.2, torso: 1.804, armLeft: 1.7, armRight: 1.7 } as const;
export const GANTRY_MAX_DIM = 2.392;

const SOCKET_ASSET = {
  legs: assets.mechLegs,
  torso: assets.mechTorso,
  armLeft: assets.mechArmLeft,
  armRight: assets.mechArmRight
} as const;

export const heroPartId = (socket: SocketId): string => `hero-${socket}`;

export function buildHangarScene() {
  const concrete = material.pbr({ color: "#3a3f45", roughness: 0.82, metallic: 0.0 });
  const pitFloor = material.pbr({ color: "#24282d", roughness: 0.7, metallic: 0.05 });
  const steel = material.brushedMetal({ color: "#59616b", roughness: 0.38, anisotropy: 0.6 });
  const darkSteel = material.pbr({ color: "#1c2128", roughness: 0.55, metallic: 0.6 });
  const hazard = material.pbr({ color: "#d9a21f", roughness: 0.55, metallic: 0.0 });
  const wallPanel = material.pbr({ color: "#2d343c", roughness: 0.72, metallic: 0.25 });
  const lampLens = material.emissive({ color: "#ffd9a0", emissive: "#ffcf8a", emissiveIntensity: 2.2, practical: true });
  const objectiveStrip = material.emissive({ color: "#62f8e7", emissive: "#62f8e7", emissiveIntensity: 1.3, practical: true });
  const warnStrip = material.emissive({ color: "#ff4d38", emissive: "#ff4d38", emissiveIntensity: 1.1, practical: true });

  const nodes: AuraNodeInput[] = [];

  // Floor: hangar bay concrete + recessed pit slab with hazard edge.
  nodes.push(
    primitives.box({ name: "hangar bay floor", material: concrete, receiveShadow: true }).position(-3, -0.1, -0.5).scale([22, 0.2, 12]),
    primitives.box({ name: "pit floor slab", material: pitFloor, receiveShadow: true }).position(0.3, 0.005, 0.6).scale([PIT_MAX_X - PIT_MIN_X + 3.4, 0.01, 4.2]),
    primitives.box({ name: "pit hazard edge front", material: hazard, receiveShadow: true }).position(0.3, 0.012, 2.75).scale([PIT_MAX_X - PIT_MIN_X + 3.4, 0.012, 0.16]),
    primitives.box({ name: "pit hazard edge rear", material: hazard, receiveShadow: true }).position(0.3, 0.012, -1.55).scale([PIT_MAX_X - PIT_MIN_X + 3.4, 0.012, 0.16])
  );

  // Back wall: ribbed panels, a catwalk with railing, and the bay door frame.
  for (let i = 0; i < 9; i += 1) {
    const x = -13 + i * 2.6;
    nodes.push(
      primitives.box({ name: `hangar wall panel ${i}`, material: wallPanel, receiveShadow: true, castShadow: false }).position(x, 4, -6.4).scale([2.5, 8, 0.3]),
      primitives.box({ name: `hangar wall rib ${i}`, material: darkSteel, castShadow: true, receiveShadow: true }).position(x + 1.27, 4, -6.15).scale([0.22, 8, 0.4])
    );
  }
  nodes.push(
    primitives.box({ name: "catwalk deck", material: steel, castShadow: true, receiveShadow: true }).position(-3, 5.6, -5.4).scale([22, 0.14, 1.4]),
    primitives.box({ name: "catwalk rail", material: hazard, castShadow: false }).position(-3, 6.55, -4.75).scale([22, 0.06, 0.06]),
    primitives.box({ name: "pit objective strip", material: objectiveStrip }).position(0.3, 0.6, -6.2).scale([PIT_MAX_X - PIT_MIN_X + 2, 0.08, 0.05]),
    primitives.box({ name: "pit warning strip", material: warnStrip }).position(0.3, 5.2, -6.2).scale([PIT_MAX_X - PIT_MIN_X + 2, 0.08, 0.05])
  );

  // Turntable: a two-step machined disc the hero stands on during assembly.
  nodes.push(
    primitives.cylinder({ name: "turntable base", material: darkSteel, castShadow: true, receiveShadow: true }).position(TURNTABLE_X, 0.06, TURNTABLE_Z).scale([4.6, 0.12, 4.6]),
    primitives.cylinder({ name: "turntable deck", material: steel, receiveShadow: true }).position(TURNTABLE_X, 0.15, TURNTABLE_Z).scale([4.0, 0.06, 4.0])
      .runtime(game.runtimeNode("turntable-deck", { tags: ["turntable", "runtime"] })),
    primitives.torus({ name: "turntable hazard ring", material: hazard }).position(TURNTABLE_X, 0.13, TURNTABLE_Z).rotate(Math.PI / 2, 0, 0).scale([2.2, 2.2, 0.6])
  );

  // Maintenance gantry (mechWeapon: its prompt is a "maintenance armature"): framing the turntable, scaled so its
  // inner posts (measured |x| >= 0.60 local) clear the mech's 1.96 m leg span with margin.
  nodes.push(
    model(assets.mechWeapon, { name: "maintenance gantry", role: "setDressing", scaleMode: "fit", targetMaxDimension: GANTRY_MAX_DIM * GANTRY_SCALE, castShadow: true, receiveShadow: true })
      .position(TURNTABLE_X, 0, TURNTABLE_Z - 0.4)
  );

  // Crane hook rail above the turntable (parts hang from it while seating).
  nodes.push(
    primitives.box({ name: "crane rail", material: darkSteel, castShadow: true }).position(TURNTABLE_X, 7.4, TURNTABLE_Z).scale([6, 0.3, 0.5]),
    primitives.box({ name: "crane trolley", material: hazard, castShadow: true }).position(TURNTABLE_X, 7.1, TURNTABLE_Z).scale([0.8, 0.4, 0.8])
      .runtime(game.runtimeNode("crane-trolley", { tags: ["crane", "runtime"] })),
    primitives.box({ name: "crane cable", material: darkSteel, castShadow: false }).position(TURNTABLE_X, 5.6, TURNTABLE_Z).scale([0.05, 3, 0.05])
      .runtime(game.runtimeNode("crane-cable", { tags: ["crane", "runtime"] }))
  );

  // Pit crane: a trolley running under the catwalk with a hook block on a cable, traversing the back of the pit
  // (main.ts moves it from the sim clock). The bay crane above the turntable sits above the pit framing.
  nodes.push(
    primitives.box({ name: "pit crane rail", material: darkSteel, castShadow: false }).position(PIT_CRANE.centre, PIT_CRANE.railY, PIT_CRANE.z).scale([PIT_CRANE.span * 2 + 2, 0.18, 0.3]),
    group("pit crane", [
      primitives.box({ name: "pit crane trolley", material: hazard, castShadow: true }).position(0, PIT_CRANE.railY - 0.22, 0).scale([0.7, 0.3, 0.6]),
      primitives.box({ name: "pit crane cable", material: darkSteel, castShadow: false }).position(0, (PIT_CRANE.railY + PIT_CRANE.hookY) / 2, 0).scale([0.04, PIT_CRANE.railY - PIT_CRANE.hookY, 0.04]),
      primitives.box({ name: "pit crane hook block", material: hazard, castShadow: true }).position(0, PIT_CRANE.hookY, 0).scale([0.42, 0.5, 0.32])
    ], { position: [PIT_CRANE.centre, 0, PIT_CRANE.z] }).runtime(game.runtimeNode("pit-crane", { tags: ["crane", "runtime"] }))
  );

  // Inspection lamps: lamp heads on stands, the lens is a practical emissive; the light itself is the look's key + rim.
  for (const [i, dx, dz] of [[0, -3.4, 2.6], [1, 3.2, 2.2]] as const) {
    nodes.push(
      primitives.cylinder({ name: `inspection lamp stand ${i}`, material: darkSteel, castShadow: true }).position(TURNTABLE_X + dx, 1.4, TURNTABLE_Z + dz).scale([0.12, 2.8, 0.12]),
      primitives.box({ name: `inspection lamp head ${i}`, material: steel, castShadow: true }).position(TURNTABLE_X + dx, 2.9, TURNTABLE_Z + dz).scale([0.6, 0.4, 0.4]),
      primitives.box({ name: `inspection lamp lens ${i}`, material: lampLens }).position(TURNTABLE_X + dx * 0.97, 2.9, TURNTABLE_Z + dz * 0.97 + (dz > 0 ? -0.21 : 0.21)).scale([0.5, 0.3, 0.02])
    );
  }

  // Tool cart and the pilot technician operating it.
  nodes.push(
    model(assets.hangarToolCart, { name: "hangar tool cart", role: "setDressing", scaleMode: "fit", targetMaxDimension: 1.3, castShadow: true, receiveShadow: true })
      .position(CART_POS[0], 0, CART_POS[2]).rotate(0, -0.6, 0),
    model(assets.mechPilotA, { name: "pilot technician", role: "primaryCharacter", scaleMode: "fit", targetHeight: PILOT_HEIGHT, castShadow: true, receiveShadow: true })
      .position(PILOT_POS[0], 0, PILOT_POS[2])
      .rotate(0, -2.2, 0)
      .animate({ clip: "operate", loop: true, speed: 1 })
      .runtime(game.runtimeNode("pilot", { tags: ["pilot", "runtime", "typed-asset"] }))
  );

  // Hero mech: an assembly group; each socketed part is its own runtime node (parent-local poses, M18/M22).
  nodes.push(
    group(
      "hero mech assembly",
      (Object.keys(SOCKETS) as SocketId[]).map((socket) =>
        model(SOCKET_ASSET[socket], { name: `hero ${socket}`, role: "primaryCharacter", scaleMode: "fit", targetMaxDimension: PART_MAX_DIM[socket], castShadow: true, receiveShadow: true })
          .position([...SOCKETS[socket].position])
          .rotate(quatToEulerZYX(SOCKETS[socket].quaternion))
          .runtime(game.runtimeNode(heroPartId(socket), { tags: ["hero", "part", "runtime"] }))
      ),
      { position: [TURNTABLE_X, 0.18, TURNTABLE_Z], scale: MECH_SCALE }
    ).runtime(game.runtimeNode("hero", { tags: ["hero", "runtime"] }))
  );

  // Arena opponent.
  nodes.push(
    model(assets.enemyMech, { name: "enemy mech", role: "primaryCharacter", scaleMode: "fit", targetHeight: ENEMY_HEIGHT, castShadow: true, receiveShadow: true })
      .position(ENEMY_START_X, 0, 0.6)
      .rotate(0, -Math.PI / 2, 0)
      .runtime(game.runtimeNode("enemy", { tags: ["enemy", "runtime", "typed-asset"] }))
  );

  return scene()
    .add(
      looks.preset(LOOK_ID, {
        exposureEv: 0.15,
        environmentIntensity: 0.55,
        background: "#0b0e12",
        // Cold hangar shell, warm inspection key (§6.1): key from front-left high, rim from behind for value separation.
        key: { color: "#ffd8a8", intensity: 3.2, shadow: { mapSize: 2048, filter: "pcf", softness: 2, normalBias: 0.02, fit: SHADOW_FIT } },
        rim: { color: "#8fb8ff", intensity: 2.2, azimuthDeg: 205 },
        sun: { elevationDeg: 52, azimuthDeg: 28 },
        fog: { color: "#10151b", near: 18, far: 46 },
        grade: { contrast: 1.12, saturation: 0.96, temperature: -0.06 }
      } as never)
    )
    .addMany(nodes)
    .add(lights.spot({
      name: "pit floodlight",
      position: [0.5, 8.5, 3.5],
      target: [0.5, 0, 0.6],
      color: "#e8eef5",
      intensity: 26,
      angle: Math.PI / 5,
      penumbra: 0.55,
      distance: 18,
      shadow: false
    }))
    .camera(camera.perspective({ position: [...SIGNATURE_CAMERA.position], target: [...SIGNATURE_CAMERA.target], fov: 46 }));
}

/** Pit crane under the catwalk: rail height, hook height, depth and traverse (centre +- span) in world units. */
export const PIT_CRANE = { centre: 0.3, span: 3.6, railY: 5.4, hookY: 3.9, z: -4.5 } as const;

/** Turntable three-quarter under the inspection lamps (§6.1 signature frame). */
export const SIGNATURE_CAMERA = {
  position: [TURNTABLE_X + 5.6, 3.3, TURNTABLE_Z + 7.6] as const,
  target: [TURNTABLE_X, 2.1, TURNTABLE_Z] as const
};
