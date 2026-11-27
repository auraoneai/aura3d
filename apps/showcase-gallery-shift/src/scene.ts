// Gallery Shift scene: both museum floors authored from the same FloorLayout rects that build the physics colliders,
// each in its own group (floor changes toggle visibility, never app.setScene). Pure: no app, no DOM, so the
// art-direction unit test audits exactly the nodes the game mounts.
//
// Assets: paid idol exhibits, display cases, laser posts and security cameras; rigged HY-Motion thief and guards. The shell (marble floor, limestone walls, pillars, frames, vitrines) is
// multi-material procedural architecture sized to the collider rects.
import {
  camera,
  game,
  group,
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
import { FLOOR_LAYOUTS, type FloorLayout } from "./gameplay/floor";

export const LOOK_ID = "interior-neutral" as const;
export const THIEF_HEIGHT = 1.72;
export const GUARD_HEIGHT = 1.84;
/** Measured: galleryLaserPost 0.24 x 0.90 x 0.24 m (emitter lens at the top); securityCamera 0.35 x 0.45 x 0.30 m. */
export const LASER_POST_HEIGHT = 1.0;
export const CAMERA_PROP_HEIGHT = 0.5;
export const MAX_GUARDS = 2;
export const MAX_CAMERAS = 2;

const EXHIBIT = {
  exhibitA: assets.galleryExhibitGem,
  exhibitB: assets.galleryExhibitMask,
  exhibitC: assets.galleryExhibitStatue
} as const;

export const floorGroupId = (index: number): string => `floor-${index}`;
export const exhibitId = (pedestal: string): string => `exhibit-${pedestal}`;
export const cameraPropId = (floor: number, index: number): string => `cam-${floor}-${index}`;
export const laserBeamId = (floor: number, id: string): string => `beam-${floor}-${id}`;

/** Third-person three-quarter view over the thief; occluder walls in front of the camera are cut down (see below). */
export const CAMERA_OFFSET: readonly [number, number, number] = [-2.4, 9.6, 8.4];
export const CAMERA_FOV = 44;
/**
 * Portrait framing (phones, aspect ~0.46). The engine's fov is vertical, so at 390x844 the landscape pose sees a
 * ~21-degree horizontal slice: only the nearest wall faces fill the frame. Portrait instead looks down steeply from
 * higher up with a wider vertical fov (~36 degrees horizontal), which keeps the thief, the nearest guard cone and the
 * rooms around them in frame above the cut-down walls. main.ts blends the two poses by viewport aspect.
 */
export const CAMERA_OFFSET_PORTRAIT: readonly [number, number, number] = [-0.8, 15.5, 5.6];
export const CAMERA_FOV_PORTRAIT = 66;
/** Aspect at and below which the full portrait pose applies; landscape at and above 1. */
export const PORTRAIT_ASPECT = 0.5;

function floorNodes(layout: FloorLayout, index: number): AuraNodeInput[] {
  const marble = material.reflectiveFloor({ color: "#2b2a28", roughness: 0.18, metallic: 0.0, clearcoat: 0.7, clearcoatRoughness: 0.08 });
  const marbleInlay = material.pbr({ color: "#8c8273", roughness: 0.32, metallic: 0.0 });
  const limestone = material.pbr({ color: "#b9ae98", roughness: 0.78, metallic: 0.0 });
  const limestoneLow = material.pbr({ color: "#9c9280", roughness: 0.7, metallic: 0.0 });
  const plinth = material.pbr({ color: "#d8d0c0", roughness: 0.5, metallic: 0.0 });
  const brass = material.brushedMetal({ color: "#b8913f", roughness: 0.34 });
  const glass = material.frostedGlass({ color: "#dff4f7", opacity: 0.22 });
  const canvasWarm = material.pbr({ color: "#6d2a17", roughness: 0.6 });
  const canvasCool = material.pbr({ color: "#1d4152", roughness: 0.6 });
  const exitPad = material.emissive({ color: "#4ce8b0", emissive: "#4ce8b0", emissiveIntensity: 1.2, practical: true });
  const laserBeam = material.emissive({ color: "#ff2a3c", emissive: "#ff1f3a", emissiveIntensity: 2.4, practical: true });

  const nodes: AuraNodeInput[] = [];
  const b = layout.bounds;
  nodes.push(
    primitives.box({ name: `f${index} marble floor`, material: marble, receiveShadow: true })
      .position(0, -0.06, 0).scale([b.maxX - b.minX + 1.4, 0.12, b.maxZ - b.minZ + 1.4])
  );
  // Room tone inlays: a thin lighter border per room reads the floor plan from above.
  nodes.push(instances.box({
    name: `f${index} room inlays`,
    material: marbleInlay,
    receiveShadow: true,
    transforms: layout.rooms.flatMap((room) => [
      { position: [room.x, 0.004, room.z - room.halfZ] as [number, number, number], scale: [room.halfX * 2, 0.008, 0.08] as [number, number, number] },
      { position: [room.x, 0.004, room.z + room.halfZ] as [number, number, number], scale: [room.halfX * 2, 0.008, 0.08] as [number, number, number] },
      { position: [room.x - room.halfX, 0.004, room.z] as [number, number, number], scale: [0.08, 0.008, room.halfZ * 2] as [number, number, number] },
      { position: [room.x + room.halfX, 0.004, room.z] as [number, number, number], scale: [0.08, 0.008, room.halfZ * 2] as [number, number, number] }
    ])
  }));

  // Walls: limestone at full collider height except the south perimeter (camera side) which is a low parapet so the
  // play space stays readable; occluders inside the floor stay full height and cast shadows.
  const tall = layout.walls.filter((w) => w.id !== "wall-south");
  nodes.push(
    instances.box({
      name: `f${index} limestone walls`,
      material: limestone,
      castShadow: true,
      receiveShadow: true,
      transforms: tall.map((w) => ({ position: [w.x, w.height / 2, w.z] as [number, number, number], scale: [w.halfX * 2, w.height, w.halfZ * 2] as [number, number, number] }))
    }),
    instances.box({
      name: `f${index} wall plinth course`,
      material: limestoneLow,
      receiveShadow: true,
      transforms: tall.map((w) => ({ position: [w.x, 0.2, w.z] as [number, number, number], scale: [w.halfX * 2 + 0.06, 0.4, w.halfZ * 2 + 0.06] as [number, number, number] }))
    }),
    instances.box({
      name: `f${index} south parapet`,
      material: limestoneLow,
      receiveShadow: true,
      transforms: layout.walls.filter((w) => w.id === "wall-south").map((w) => ({ position: [w.x, 0.3, w.z] as [number, number, number], scale: [w.halfX * 2, 0.6, w.halfZ * 2] as [number, number, number] }))
    })
  );

  // Framed canvases on the north wall.
  const paintings = [-6, -2.8, 2.8, 6].map((x, i) => ({ x, warm: i % 2 === 0 }));
  nodes.push(
    instances.box({ name: `f${index} frames`, material: brass, transforms: paintings.map((p) => ({ position: [p.x, 2.1, -6.96] as [number, number, number], scale: [1.7, 1.1, 0.06] as [number, number, number] })) }),
    instances.box({ name: `f${index} warm canvases`, material: canvasWarm, transforms: paintings.filter((p) => p.warm).map((p) => ({ position: [p.x, 2.1, -6.92] as [number, number, number], scale: [1.5, 0.92, 0.04] as [number, number, number] })) }),
    instances.box({ name: `f${index} cool canvases`, material: canvasCool, transforms: paintings.filter((p) => !p.warm).map((p) => ({ position: [p.x, 2.1, -6.92] as [number, number, number], scale: [1.5, 0.92, 0.04] as [number, number, number] })) })
  );

  // Pedestals (collider 0.7 x 1.0 x 0.7) with the idol exhibit under a glass vitrine.
  for (const pedestal of layout.pedestals) {
    nodes.push(
      primitives.box({ name: `f${index} pedestal ${pedestal.id}`, material: plinth, castShadow: true, receiveShadow: true }).position(pedestal.x, 0.5, pedestal.z).scale([0.7, 1.0, 0.7]),
      primitives.box({ name: `f${index} pedestal collar ${pedestal.id}`, material: brass }).position(pedestal.x, 1.01, pedestal.z).scale([0.76, 0.04, 0.76]),
      model(EXHIBIT[pedestal.exhibit], { name: `exhibit ${pedestal.id}`, scaleMode: "fit", targetMaxDimension: 0.5, castShadow: true })
        .position(pedestal.x, 1.03, pedestal.z)
        .runtime(game.runtimeNode(exhibitId(pedestal.id), { tags: ["exhibit", "runtime", "typed-asset"] })),
      primitives.box({ name: `f${index} vitrine ${pedestal.id}`, material: glass }).position(pedestal.x, 1.36, pedestal.z).scale([0.66, 0.66, 0.66])
    );
  }

  // Display cases (collider 1.1 m cube): the idol case model, with a vase or statue relic inside.
  layout.cases.forEach((c, i) => {
    nodes.push(
      model(assets.galleryDisplayCase, { name: `f${index} case ${c.id}`, scaleMode: "fit", targetMaxDimension: 1.15, castShadow: true, receiveShadow: true }).position(c.x, 0, c.z),
      model(i % 2 === 0 ? assets.galleryExhibitVase : assets.galleryExhibitStatue, { name: `f${index} relic ${c.id}`, scaleMode: "fit", targetMaxDimension: 0.38, castShadow: true })
        .position(c.x, 0.78, c.z).rotate(0, Math.PI / 4, 0)
    );
  });

  // Laser fences: an idol laser post at each end of every sensor volume, the beam between their lenses.
  for (const laser of layout.lasers) {
    const alongX = laser.halfX >= laser.halfZ;
    const half = alongX ? laser.halfX : laser.halfZ;
    for (const s of [-1, 1]) {
      const px = alongX ? laser.x + s * (half + 0.12) : laser.x;
      const pz = alongX ? laser.z : laser.z + s * (half + 0.12);
      nodes.push(model(assets.galleryLaserPost, { name: `f${index} laser post ${laser.id} ${s}`, scaleMode: "fit", targetHeight: LASER_POST_HEIGHT, castShadow: true, receiveShadow: true })
        .position(px, 0, pz).rotate(0, alongX ? (s > 0 ? -Math.PI / 2 : Math.PI / 2) : (s > 0 ? Math.PI : 0), 0));
    }
    for (const [k, y] of [[0, 0.42], [1, 0.86]] as const) {
      nodes.push(primitives.box({ name: `f${index} laser beam ${laser.id} ${k}`, material: laserBeam, castShadow: false })
        .position(laser.x, y, laser.z).scale(alongX ? [half * 2, 0.025, 0.025] : [0.025, 0.025, half * 2])
        .runtime(game.runtimeNode(laserBeamId(index, `${laser.id}-${k}`), { tags: ["laser", "runtime"] })));
    }
  }

  // Security cameras: the idol camera hung from a wall bracket, yawed by the sim's sweep at runtime.
  layout.cameras.forEach((cam, i) => {
    nodes.push(
      primitives.box({ name: `f${index} camera bracket ${cam.id}`, material: brass, castShadow: true }).position(cam.x, cam.height + 0.55, cam.z).scale([0.08, 0.5, 0.08]),
      model(assets.gallerySecurityCamera, { name: `f${index} security camera ${cam.id}`, scaleMode: "fit", targetHeight: CAMERA_PROP_HEIGHT, castShadow: true })
        .position(cam.x, cam.height - 0.2, cam.z)
        .runtime(game.runtimeNode(cameraPropId(index, i), { tags: ["camera", "runtime", "typed-asset"] }))
    );
  });

  // North service exit pad.
  nodes.push(
    primitives.box({ name: `f${index} exit frame`, material: brass }).position(layout.exit.x, 0.015, layout.exit.z).scale([1.8, 0.03, 1.1]),
    primitives.box({ name: `f${index} exit pad`, material: exitPad }).position(layout.exit.x, 0.035, layout.exit.z).scale([1.5, 0.03, 0.85])
  );
  return nodes;
}

export function buildGalleryScene() {
  const cone = material.emissive({ color: "#cfe6ff", emissive: "#bcd8ff", emissiveIntensity: 0.35, practical: true, opacity: 0.32 } as never);
  const camCone = material.emissive({ color: "#ffd2d2", emissive: "#ff9a9a", emissiveIntensity: 0.35, practical: true, opacity: 0.26 } as never);
  const torch = material.emissive({ color: "#eaf3ff", emissive: "#dcebff", emissiveIntensity: 2.4, practical: true });

  const nodes: AuraNodeInput[] = FLOOR_LAYOUTS.map((layout, index) =>
    group(`gallery floor ${index + 1}`, floorNodes(layout, index)).runtime(game.runtimeNode(floorGroupId(index), { tags: ["floor", "runtime"] }))
  );

  // Actors are shared across floors (pooled by role): one thief, two guards, two camera cones.
  nodes.push(
    model(assets.galleryThiefA, { name: "gallery thief", role: "primaryCharacter", scaleMode: "fit", targetHeight: THIEF_HEIGHT, castShadow: true, receiveShadow: true })
      .position(FLOOR_LAYOUTS[0]!.thiefSpawn.x, 0, FLOOR_LAYOUTS[0]!.thiefSpawn.z)
      .runtime(game.runtimeNode("thief", { tags: ["thief", "runtime", "typed-asset"] }))
  );
  for (let i = 0; i < MAX_GUARDS; i += 1) {
    nodes.push(
      model(assets.galleryGuardA, { name: `gallery guard ${i}`, role: "primaryCharacter", scaleMode: "fit", targetHeight: GUARD_HEIGHT, castShadow: true, receiveShadow: true })
        .position(0, 0, 0)
        .runtime(game.runtimeNode(`guard-${i}`, { tags: ["guard", "runtime", "typed-asset"] })),
      primitives.box({ name: `guard torch ${i}`, material: torch }).position(0, 1.15, 0).scale([0.08, 0.08, 0.18])
        .runtime(game.runtimeNode(`guard-torch-${i}`, { tags: ["guard", "runtime"] })),
      primitives.cone({ name: `guard vision cone ${i}`, material: cone, params: { radius: 1, height: 1, radialSegments: 24 } } as never)
        .position(0, 0.04, 0).scale([1, 0.02, 1])
        .runtime(game.runtimeNode(`cone-${i}`, { tags: ["cone", "runtime"] }))
    );
  }
  for (let i = 0; i < MAX_CAMERAS; i += 1) {
    nodes.push(
      primitives.cone({ name: `camera sweep cone ${i}`, material: camCone, params: { radius: 1, height: 1, radialSegments: 24 } } as never)
        .position(0, 0.03, 0).scale([1, 0.02, 1])
        .runtime(game.runtimeNode(`cam-cone-${i}`, { tags: ["cone", "runtime"] }))
    );
  }

  const first = FLOOR_LAYOUTS[0]!;
  return scene()
    .add(
      looks.preset(LOOK_ID, {
        // Night interior: dim cold fill, warm exhibit pools carry the frame, cold moonlight key through the skylight.
        exposureEv: -0.35,
        environmentIntensity: 0.32,
        background: "#0b0c10",
        key: { color: "#b9cdf0", intensity: 1.15, shadow: { mapSize: 2048, filter: "pcf", softness: 3, normalBias: 0.02, fit: { center: [0, 0, 0], extent: 12, depth: 30 } } },
        rim: { color: "#ffd9a6", intensity: 0.8, azimuthDeg: 200 },
        sun: { elevationDeg: 64, azimuthDeg: 210 },
        grade: { contrast: 1.12, saturation: 0.92, temperature: -0.04 }
      } as never)
    )
    .addMany(nodes)
    .add(lights.spot({ name: "west exhibit pool", position: [-6.5, 4.6, -4.2], target: [-6.5, 0.8, -4.2], color: "#ffcf8f", intensity: 30, angle: Math.PI / 6, penumbra: 0.6, distance: 10, shadow: false }))
    .add(lights.spot({ name: "east exhibit pool", position: [6.5, 4.6, -4.2], target: [6.5, 0.8, -4.2], color: "#ffcf8f", intensity: 30, angle: Math.PI / 6, penumbra: 0.6, distance: 10, shadow: false }))
    .add(lights.spot({ name: "rotunda pool", position: [0, 5.5, 0], target: [0, 0, 0], color: "#ffe0b0", intensity: 26, angle: Math.PI / 5, penumbra: 0.65, distance: 12, shadow: false }))
    .add(lights.point({ name: "security wash", position: [0, 3.4, 5.0], color: "#9fbfff", intensity: 6, distance: 10 }))
    .camera(camera.perspective({
      position: [first.thiefSpawn.x + CAMERA_OFFSET[0], CAMERA_OFFSET[1], first.thiefSpawn.z + CAMERA_OFFSET[2]],
      target: [first.thiefSpawn.x, 0.8, first.thiefSpawn.z],
      fov: CAMERA_FOV
    }));
}
