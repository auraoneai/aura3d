// Deep Recovery scene: pure (no app, no DOM) so the art-direction unit test audits exactly the mounted nodes.
//
// Hero: deepSubmersibleB, chosen over A and C on the PBR inspection (`assets inspect --pbr`): A trips
// PBR_PAINT_METALLIC (painted hull median metalness 0.50), C is clean but rough (median roughness 0.73, the caution
// paint reads matte under the searchlight), B is clean (metalness 0.14, roughness 0.45) with the clearest caution-yellow
// silhouette and a readable viewport dome. Diver: the rigged HY-Motion deepDiverA (swim/tether/salvage/celebrate).
import {
  camera,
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
import { BUOY_STATION, WRECK_OBSTACLES } from "./gameplay/reef";
import { BASIN_WRECKS, SEABED_BASE_Y, SEABED_TERRACES, seabedHeightAt, type SeabedTerrace } from "./gameplay/seabed";
import { initialCrateSpawns } from "./gameplay/salvage";
import { AMBIENT_CAPACITY } from "./ambient";

export const LOOK_ID = "underwater" as const;
export const SUB_LENGTH = 3.4;
export const DIVER_HEIGHT = 1.72;
/** Beacon sits above the fitted crate's top (crates are fitted to <= 1.38 m). */
export const BEACON_LIFT = 1.55;
export const SONAR_CONTACT_POOL = 14;
export const CAMERA_FOV = 54;

/** The creature's slow swim loop over the basin (main.ts): centre and half-extents, clear above the sand. */
export const CREATURE_LOOP = { x: 4.6, y: -4.9, z: -6.3, rx: 6, ry: 1.2, rz: 5 } as const;

export const contactId = (i: number): string => `sonar-contact-${i}`;

/** Unit torus mesh the primitive draws (packages/rendering Primitives "torus": major radius 0.43, tube 0.045). */
export const SONAR_RING_MESH_RADIUS = 0.43;
export const SONAR_RING_MESH_TUBE = 0.045;
/** Drawn half-thickness of the sonar front in metres (in-plane and out of plane). */
export const SONAR_RING_HALF_WIDTH = 0.35;

/**
 * Scale for the "sonar-wave-ring" node so the drawn ring's centreline radius equals the sim's `waveRadius`.
 * Scaling by the raw radius drew the front at 0.43 x waveRadius, well inside the returns it claimed to reach.
 */
export function sonarRingScale(waveRadius: number): [number, number, number] {
  const k = waveRadius / SONAR_RING_MESH_RADIUS;
  return [k, k, SONAR_RING_HALF_WIDTH / SONAR_RING_MESH_TUBE];
}

/** Drawn box for a seabed terrace: its top face at `top`, solid down to SEABED_BASE_Y (the sim collides with the same box). */
export function terraceBox(t: SeabedTerrace): { position: [number, number, number]; scale: [number, number, number] } {
  return {
    position: [(t.minX + t.maxX) / 2, (t.top + SEABED_BASE_Y) / 2, (t.minZ + t.maxZ) / 2],
    scale: [t.maxX - t.minX, t.top - SEABED_BASE_Y, t.maxZ - t.minZ]
  };
}

function seabed(): AuraNodeInput[] {
  // Basin sand at ~8 m catches faint surface caustics (dimmed by depth); deeper shelves stay plain.
  const sand = material.caustics({ color: "#3a4a4a", causticColor: "#7fd8e6", strength: 0.55, scale: 7, speed: 0.6, surfaceY: 0, depthFade: 0.07 });
  const reef = material.pbr({ name: "reef-basalt", color: "#1d3a44", roughness: 0.85, metallic: 0 });
  const trench = material.pbr({ name: "trench-basalt", color: "#132a33", roughness: 0.9, metallic: 0 });
  const abyss = material.pbr({ name: "abyss-floor", color: "#0b1a22", roughness: 0.92, metallic: 0 });
  const wall = material.pbr({ name: "trench-wall", color: "#10232c", roughness: 0.88, metallic: 0 });
  const vent = material.emissive({ name: "vent-glow", color: "#ff6b2b", emissive: "#ff6b2b", emissiveIntensity: 1.4, practical: true });
  const coral = material.emissive({ name: "bio-coral", color: "#38f2e4", emissive: "#38f2e4", emissiveIntensity: 1.1, practical: true });
  const byKind = { sand, reef, trench, abyss, wall } as const;
  // Vents and coral sit on the terrace top under them (half-buried spheres).
  const onBed = (x: number, z: number, lift: number): [number, number, number] => [x, seabedHeightAt(x, z) + lift, z];
  return [
    ...SEABED_TERRACES.map((t) => {
      const box = terraceBox(t);
      return primitives.box({ name: t.id, material: byKind[t.kind], receiveShadow: true }).position(...box.position).scale(box.scale);
    }),
    ...[[-6.2, -1.6], [9.6, 6.2], [-6, -30], [8, -18]].map(([x, z], i) =>
      primitives.sphere({ name: `vent-glow-${i}`, material: vent }).position(...onBed(x!, z!, 0.1)).scale([0.6, 0.35, 0.6])),
    ...[[-5.2, 5.8], [6.4, -1.6], [-9, 18], [11, 26.5]].map(([x, z], i) =>
      primitives.sphere({ name: `bio-coral-${i}`, material: coral }).position(...onBed(x!, z!, 0.15)).scale([0.42, 0.42, 0.42]))
  ];
}

export function buildDeepScene() {
  const cyan = material.emissive({ name: "sonar-cyan", color: "#38f2e4", emissive: "#38f2e4", emissiveIntensity: 1.35, practical: true });
  const amber = material.emissive({ name: "heavy-amber", color: "#ff8a3d", emissive: "#ff8a3d", emissiveIntensity: 1.45, practical: true });
  const tether = material.emissive({ name: "tether-line", color: "#38f2e4", emissive: "#38f2e4", emissiveIntensity: 1.1, practical: true });
  const contact = material.emissive({ name: "sonar-return", color: "#9ffcf2", emissive: "#9ffcf2", emissiveIntensity: 2.0, practical: true });
  const crates = initialCrateSpawns();

  const nodes: AuraNodeInput[] = [
    ...seabed(),
    model(assets.deepRecoveryBuoyBeacon, { name: "surface-recovery-buoy", role: "setDressing", scaleMode: "fit", targetMaxDimension: 5.2, castShadow: true, receiveShadow: true })
      .position(BUOY_STATION.x, BUOY_STATION.y - 1.2, BUOY_STATION.z),
    primitives.torus({ name: "dock-ring", material: cyan }).position(BUOY_STATION.x, -2.6, BUOY_STATION.z).rotate(Math.PI / 2, 0, 0)
      .scale([BUOY_STATION.dockRadius, BUOY_STATION.dockRadius, 0.2]),
    // Wrecks rest on the seabed under them (the model's origin is its base); the sim's collision cylinders derive
    // from the same fitted size (reef.ts WRECK_OBSTACLES, seabed.ts BASIN_WRECKS), so hits are honest. Upright, so the
    // hull base sits flat on the terrace instead of tipping into it.
    ...BASIN_WRECKS.map((w) =>
      model(assets.deepWreckSection, { name: w.id, role: "setDressing", scaleMode: "fit", targetMaxDimension: w.size, castShadow: true, receiveShadow: true })
        .position(w.x, seabedHeightAt(w.x, w.z), w.z).rotate(0, w.rotY, 0)),
    ...WRECK_OBSTACLES.map((w, i) =>
      model(assets.deepWreckSection, { name: w.id, role: "setDressing", scaleMode: "fit", targetMaxDimension: w.size, castShadow: true, receiveShadow: true })
        .position(w.x, w.y - w.height / 2, w.z).rotate(0, i * 0.65 - 0.3, 0)),
    model(assets.deepSonarBuoy, { name: "midwater-sonar-buoy", role: "setDressing", scaleMode: "fit", targetHeight: 1.5, castShadow: true })
      .position(-3.8, -4.0, -2.4),
    model(assets.deepSeaCreature, { name: "deep-sea-creature", role: "setDressing", scaleMode: "fit", targetMaxDimension: 1.8, castShadow: true })
      .position(CREATURE_LOOP.x, CREATURE_LOOP.y, CREATURE_LOOP.z).runtime(game.runtimeNode("creature", { tags: ["creature", "runtime"] })),
    ...crates.flatMap((c) => [
      model(assets.deepSalvageCrate, { name: c.id, role: "setDressing", scaleMode: "fit", targetMaxDimension: c.kind === "crate-heavy" ? 1.38 : 1.12, castShadow: true })
        .position(c.x, c.y, c.z).runtime(game.runtimeNode(c.id, { tags: ["typed-asset", "crate"] })),
      primitives.sphere({ name: `${c.id}-beacon`, material: c.kind === "crate-heavy" ? amber : cyan })
        .position(c.x, c.y + BEACON_LIFT, c.z).scale([0.26, 0.26, 0.26])
        .runtime(game.runtimeNode(`${c.id}-beacon`, { tags: ["crate-beacon"] })),
      primitives.cylinder({ name: `${c.id}-tether`, material: tether, castShadow: false })
        .position(0, -120, 0).scale([0.06, 1, 0.06])
        .runtime(game.runtimeNode(`${c.id}-tether`, { tags: ["tether-line"] }))
    ]),
    ...Array.from({ length: SONAR_CONTACT_POOL }, (_, i) =>
      primitives.sphere({ name: contactId(i), material: contact, castShadow: false }).position(0, -120, 0).scale([0.3, 0.3, 0.3])
        .runtime(game.runtimeNode(contactId(i), { tags: ["sonar-contact"] }))),
    primitives.torus({ name: "sonar-wave-ring", material: cyan, castShadow: false }).position(0, -120, 0).rotate(Math.PI / 2, 0, 0).scale(sonarRingScale(1))
      .runtime(game.runtimeNode("sonar-wave-ring", { tags: ["sonar-wave"] })),
    // Ambient water life (src/ambient.ts): marine snow, plankton motes, thruster and breath bubbles in one instanced
    // emissive draw; per-instance colour drives the glow, so the base stays black and only the flecks light.
    instances.sphere({
      name: "ambient-water-life",
      material: material.emissive({ name: "ambient-particulate", color: "#000000", emissive: "#ffffff", emissiveIntensity: 1.25, practical: true }),
      instanceColorTarget: "emissive",
      castShadow: false,
      receiveShadow: false,
      params: { widthSegments: 6, heightSegments: 4 },
      transforms: Array.from({ length: AMBIENT_CAPACITY }, () => ({ position: [0, -400, 0] as [number, number, number], scale: [0.001, 0.001, 0.001] as [number, number, number] }))
    }).runtime(game.runtimeNode("ambient-water-life", { tags: ["ambient", "presentation"] })),
    model(assets.deepSubmersibleB, { name: "player-submersible", role: "primaryVehicle", scaleMode: "fit", targetMaxDimension: SUB_LENGTH, castShadow: true, receiveShadow: true })
      .position(0.2, -4.6, -2.2)
      .runtime(game.runtimeNode("player-submersible", { tags: ["typed-asset", "player"] })),
    model(assets.deepDiverA, { name: "salvage-diver", role: "primaryCharacter", scaleMode: "fit", targetHeight: DIVER_HEIGHT, castShadow: true })
      .position(-1.6, -4.8, -1.2)
      .runtime(game.runtimeNode("diver", { tags: ["diver", "typed-asset"] })),
    // The sub's searchlight (practical, follows the hull); the look's key owns the single shadow.
    lights.spot({ name: "sub-searchlight", position: [0.2, -4.2, -3.6], target: [0.2, -6.5, -12], color: "#ffd9a0", intensity: 60, angle: Math.PI / 7, penumbra: 0.55, distance: 30, shadow: false })
      .runtime(game.runtimeNode("searchlight", { tags: ["light"] }))
  ];

  return scene()
    .add(
      looks.preset(LOOK_ID, {
        exposureEv: -0.1,
        environmentIntensity: 0.35,
        background: "#03141c",
        key: { color: "#7fd8e6", intensity: 1.6, shadow: { mapSize: 2048, filter: "pcf", softness: 4, normalBias: 0.03, fit: { center: [0, -10, -4], extent: 24, depth: 80 } } },
        rim: { color: "#ffb070", intensity: 0.9, azimuthDeg: 200 },
        fog: { color: "#04202a", near: 4, far: 48 },
        grade: { contrast: 1.05, saturation: 1.05, temperature: -0.15 }
      } as never)
    )
    .addMany(nodes)
    .camera(camera.perspective({ position: [0.8, -2.9, 2.8], target: [-0.4, -5.2, -6.4], fov: CAMERA_FOV }));
}
