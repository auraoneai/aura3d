import { camera, game, looks, material, primitives, scene, group } from "@aura3d/engine";
import type { Vec2 } from "./contract";
import { CHIMES, DOORS, OBSTACLES, PLAYER_START, RESONANCE_KEY, ROOMS, type DoorId, type RoomId } from "./contract";

const p = primitives;
type Vec3 = [number, number, number];
const brass = material.metal({ color: "#aa7539", roughness: 0.3, emissive: "#6a4322", emissiveIntensity: 0.025, allowOverride: false });
const brassLight = material.metal({ color: "#e4bd75", roughness: 0.23, allowOverride: false });
const stone = material.pbr({ color: "#ded8c6", roughness: 0.78, allowOverride: false });
const edgeStone = material.pbr({ color: "#f0e8d2", roughness: 0.44, allowOverride: false });
const darkMarble = material.pbr({ color: "#77827a", roughness: 0.38, allowOverride: false });
const bed = material.pbr({ color: "#253b30", roughness: 1, allowOverride: false });
const leaf = material.pbr({ color: "#62836a", roughness: 0.72, allowOverride: false });
const leafPale = material.pbr({ color: "#98a382", roughness: 0.6, allowOverride: false });
const glass = material.studioGlass({ color: "#d7e6d9", roughness: 0.12, opacity: 0.25, transmission: 0.34, thickness: 0.18, ior: 1.45, allowOverride: false });
const blueGlass = material.studioGlass({ color: "#cadde1", roughness: 0.15, opacity: 0.38, transmission: 0.18, thickness: 0.24, ior: 1.46, allowOverride: false });
const warmGlass = material.emissive({ color: "#edcca0", emissiveIntensity: 0.72, opacity: 0.72, allowOverride: false });
const dark = material.pbr({ color: "#293e36", roughness: 0.56, allowOverride: false });
const velvet = material.pbr({ color: "#446152", roughness: 0.94, allowOverride: false });
const alabaster = material.pbr({ color: "#e0d4bd", roughness: 0.48, allowOverride: false });
const keyMat = material.emissive({ color: "#ffd184", emissiveIntensity: 1.6, allowOverride: false });
const echoMat = material.emissive({ color: "#ecc488", emissiveIntensity: 0.65, opacity: 0.5, allowOverride: false });
const alertMat = material.emissive({ color: "#dd8151", emissiveIntensity: 0.9, allowOverride: false });
function at(pos: Vec2, y = 0): Vec3 { return [pos.x, y, pos.z]; }
function box(name: string, position: Vec3, size: Vec3, mat = stone) {
  return p.box({ name, position, size, material: mat });
}
function sphere(name: string, position: Vec3, size: Vec3, mat: ReturnType<typeof material.pbr>) {
  return p.sphere({ name, position, scale: size, material: mat, params: { widthSegments: 20, heightSegments: 14 } });
}
function torus(name: string, position: Vec3, radius: number, tube: number, mat = brass, rotation: Vec3 = [Math.PI / 2, 0, 0]) {
  return p.torus({ name, position, material: mat, rotation, params: { radius, tube, radialSegments: 9, tubularSegments: 36 } });
}
function plant(x: number, z: number, i: number) {
  const leaves = [];
  for (let n = 0; n < 9; n++) {
    const theta = n * 2.399 + i;
    const height = 0.8 + (n % 4) * 0.24;
    const reach = 0.28 + (n % 3) * 0.14;
    leaves.push(p.cylinder({ position: [Math.cos(theta) * reach * 0.5, height * 0.5 + 0.32, Math.sin(theta) * reach * 0.5], size: [0.045, height, 0.045], rotation: [Math.sin(theta) * 0.3, 0, Math.cos(theta) * 0.3], material: dark, params: { radiusTop: 0.028, radiusBottom: 0.038, radialSegments: 5 } }));
    leaves.push(sphere(`fern-jade-${n % 2}`, [Math.cos(theta) * reach, height + 0.3, Math.sin(theta) * reach], [0.3, height * 0.67, 0.15], n % 2 ? leafPale : leaf));
  }
  return group(`fern-${i}`, leaves, { position: [x, 0.38, z] });
}
function bellSculpture(name: string, position: Vec3, scale = 1): ReturnType<typeof group> {
  return group(name, [
    p.lathe({ position: [0, 0.18, 0], material: brass, params: { points: [[0.03, 0], [0.35, 0], [0.36, 0.045], [0.31, 0.08], [0.28, 0.28], [0.16, 0.44], [0.08, 0.48], [0.05, 0.5]], segments: 28 } }),
    torus("bell-rim", [0, 0.2, 0], 0.35, 0.038, brassLight, [0, 0, 0]),
    sphere("bell-clapper", [0, 0.13, 0], [0.1, 0.12, 0.1], brassLight),
    torus("bell-crown", [0, 0.73, 0], 0.065, 0.019, brassLight, [0, 0, 0]),
    p.cylinder({ position: [0, 0.67, 0], material: brass, size: [0.05, 0.12, 0.05] })
  ], { position, scale }).runtime(game.runtimeNode(name));
}
function doorFrame(id: DoorId) {
  const door = DOORS[id];
  const side: Vec3 = door.axis === "x" ? [1, 0, 0] : [0, 0, 1];
  const pos = at(door);
  return group(`${id}-frame`, [
    box(`${id}-jamb-left`, [pos[0] - side[0] * 1.2, 1.55, pos[2] - side[2] * 1.2], door.axis === "x" ? [0.25, 3.1, 0.5] : [0.5, 3.1, 0.25], edgeStone),
    box(`${id}-jamb-right`, [pos[0] + side[0] * 1.2, 1.55, pos[2] + side[2] * 1.2], door.axis === "x" ? [0.25, 3.1, 0.5] : [0.5, 3.1, 0.25], edgeStone),
    box(`${id}-lintel`, [pos[0], 3.05, pos[2]], door.axis === "x" ? [2.65, 0.28, 0.62] : [0.62, 0.28, 2.65], edgeStone),
    box(`${id}-fine-inlay`, [pos[0], 3.2, pos[2]], door.axis === "x" ? [2.65, 0.05, 0.66] : [0.66, 0.05, 2.65], brass),
    group(`door-${id}`, [
      box("door-leaf", [0, 1.45, 0], door.axis === "x" ? [2.05, 2.75, 0.11] : [0.11, 2.75, 2.05], glass),
      box("door-brass", [0, 1.45, 0], door.axis === "x" ? [2.07, 0.065, 0.15] : [0.15, 0.065, 2.07], brass),
      torus("door-hinge-ring", [0, 1.5, 0], 0.32, 0.035, brassLight, [0, 0, 0])
    ], { position: pos }).runtime(game.runtimeNode(`door-${id}`))
  ]);
}
export function buildSoundglassScene() {
  const root = scene();
  root.add(looks.preset("interior-warm"));
  root.camera(camera.perspective({ position: [-28, 36, 42], target: [0, 0.25, 1.5], fov: 43 }));
  // Cutaway glasshouse: structural ribs, low walls and translucent upper panels.
  root.add(box("foundation", [0.5, -0.62, 3], [36.6, 0.8, 34.8], darkMarble));
  for (const [i, id] of (Object.keys(ROOMS) as RoomId[]).entries()) {
    const room = ROOMS[id];
    root.add(box(`floor-${id}`, [room.rect.x, -0.18, room.rect.z], [room.rect.w - 0.1, 0.34, room.rect.d - 0.1], i % 2 ? stone : edgeStone));
    root.add(box(`marble-inset-${id}`, [room.rect.x, 0.006, room.rect.z], [room.rect.w - 1.1, 0.024, room.rect.d - 1.1], stone));
    root.add(box(`threshold-${id}`, [room.rect.x - 1.1, 0.033, room.rect.z], [0.035, 0.012, room.rect.d - 1.1], brass));
    root.add(box(`threshold-two-${id}`, [room.rect.x + 1.1, 0.033, room.rect.z], [0.035, 0.012, room.rect.d - 1.1], brass));
    root.add(box(`floor-grid-${id}`, [room.rect.x, 0.035, room.rect.z], [0.028, 0.016, room.rect.d - 1.1], darkMarble));
    for (const side of [-1, 1]) {
      root.add(box(`low-wall-${id}-${side}`, [room.rect.x + side * room.rect.w / 2, 0.38, room.rect.z], [0.3, 0.76, room.rect.d], edgeStone));
      root.add(box(`wall-cap-${id}-${side}`, [room.rect.x + side * room.rect.w / 2, 0.78, room.rect.z], [0.45, 0.09, room.rect.d], brass));
    }
    // Panes sit mostly at the outer edge, making the interior readable from the single camera.
    for (let n = 0; n < 5; n++) {
      const z = room.rect.z - room.rect.d / 2 + 0.8 + n * (room.rect.d - 1.6) / 4;
      root.add(p.box({ name: `pane-${id}-${n}`, position: [room.rect.x + room.rect.w / 2, 2.25, z], size: [0.07, 3.0, 2.15], material: glass }));
      root.add(box(`pane-rib-${id}-${n}`, [room.rect.x + room.rect.w / 2, 2.25, z - 1.03], [0.12, 3.05, 0.085], brass));
    }
  }
  // Warm brass roof ribs and pale back wall retain a glass-and-marble silhouette.
  for (let z = -13; z <= 19; z += 4) {
    root.add(box(`outer-pier-${z}`, [-16, 1.9, z], [0.38, 3.8, 0.38], edgeStone));
    root.add(box(`roof-rib-${z}`, [0.5, 3.8, z], [33.3, 0.09, 0.1], brass));
  }
  root.add(box("north-glass", [0.5, 2.2, -14], [32.9, 3.1, 0.09], blueGlass));
  for (let x = -16; x <= 17; x += 3.3) root.add(box(`north-rib-${x}`, [x, 2.2, -14], [0.085, 3.1, 0.15], brass));
  OBSTACLES.forEach((r, i) => {
    root.add(box(`planter-${i}`, [r.x, 0.2, r.z], [r.w, 0.4, r.d], darkMarble));
    root.add(box(`planter-lip-${i}`, [r.x, 0.47, r.z], [r.w + 0.18, 0.16, r.d + 0.18], edgeStone));
    root.add(box(`soil-${i}`, [r.x, 0.53, r.z], [r.w - 0.12, 0.035, r.d - 0.12], bed));
    root.add(plant(r.x, r.z, i));
  });
  (Object.keys(DOORS) as DoorId[]).forEach((id) => root.add(doorFrame(id)));
  CHIMES.forEach((point, i) => {
    root.add(p.cylinder({ position: at(point, 0.14), size: [1.15, 0.28, 1.15], material: darkMarble, params: { radialSegments: 8 } }));
    root.add(box("chime-top", [point.x, 3.1, point.z], [1.4, 0.15, 0.24], brass));
    for (let n = 0; n < 3; n++) root.add(p.cylinder({ position: [point.x - 0.38 + n * 0.38, 2.07 + n * 0.1, point.z], size: [0.13, 1.8 + n * 0.2, 0.13], material: brassLight }));
    root.add(group(`chime-active-${i}`, [torus("chime-resonance", [0, 0.15, 0], 0.68, 0.033, echoMat), sphere("chime-light", [0, 2.9, 0], [0.12, 0.12, 0.12], keyMat)], { position: at(point) }).runtime(game.runtimeNode(`chime-active-${i}`)));
  });
  root.add(p.cylinder({ position: [10, 0.25, -9.4], size: [1.7, 0.5, 1.7], material: darkMarble, params: { radialSegments: 8 } }));
  root.add(p.cylinder({ position: [10, 0.53, -9.4], size: [1.5, 0.1, 1.5], material: brass, params: { radialSegments: 8 } }));
  root.add(group("resonance-key", [
    p.polyhedron({ material: keyMat, scale: [0.36, 0.85, 0.36], params: { variant: "octahedron", radius: 0.5 } }),
    torus("key-halo", [0, 0, 0], 0.83, 0.035, brassLight),
    torus("key-halo-2", [0, 0, 0], 0.63, 0.025, brassLight, [0, 0, Math.PI / 2])
  ], { position: at(RESONANCE_KEY, 1.45) }).runtime(game.runtimeNode("resonance-key")));
  root.add(group("exit-marker", [torus("exit-circle", [0, 0, 0], 0.65, 0.043, echoMat), box("exit-bar", [0, 0.02, 0.2], [0.8, 0.045, 0.06], brassLight), box("exit-chevron-left", [-0.2, 0.02, 0], [0.055, 0.045, 0.5], brassLight), box("exit-chevron-right", [0.2, 0.02, 0], [0.055, 0.045, 0.5], brassLight)], { position: [10, 0.08, 18.3] }).runtime(game.runtimeNode("exit-marker")));
  // The visitor is a tailored velvet coat, scarf and porcelain head: an original procedural figure.
  root.add(group("visitor", [
    p.lathe({ position: [0, 0.35, 0], material: velvet, params: { points: [[0.36, 0], [0.28, 0.24], [0.22, 0.8], [0.27, 0.95]], segments: 16 } }),
    sphere("visitor-head", [0, 1.5, 0], [0.21, 0.26, 0.21], alabaster),
    p.box({ position: [0, 1.35, 0.06], size: [0.43, 0.115, 0.33], material: brassLight }),
    sphere("visitor-shoulder-left", [-0.25, 1.13, 0], [0.09, 0.38, 0.1], velvet),
    sphere("visitor-shoulder-right", [0.25, 1.13, 0], [0.09, 0.38, 0.1], velvet),
    sphere("visitor-foot-left", [-0.14, 0.18, 0.06], [0.1, 0.18, 0.14], dark),
    sphere("visitor-foot-right", [0.14, 0.18, 0.06], [0.1, 0.18, 0.14], dark),
    torus("visitor-shadow", [0, 0.035, 0], 0.37, 0.015, darkMarble)
  ], { position: at(PLAYER_START) }).runtime(game.runtimeNode("visitor")));
  for (const [id, x, z] of [["fern", 12, 6.9], ["echo", -4.7, 2.4], ["archive", -11.8, -2.8], ["vault", 13, -10.9]] as const) {
    root.add(group(`sentinel-${id}`, [
      p.lathe({ material: alabaster, params: { points: [[0.44, 0.1], [0.36, 0.2], [0.2, 1.17], [0.3, 1.27]], segments: 12 } }),
      p.cylinder({ position: [0, 0.12, 0], size: [0.75, 0.16, 0.75], material: darkMarble, params: { radialSegments: 12 } }),
      sphere("sentinel-head", [0, 1.64, 0], [0.26, 0.3, 0.22], brass),
      torus("listening-crown", [0, 1.71, 0], 0.38, 0.04, brassLight, [0, 0, 0]),
      box("left-listening-ear", [-0.41, 1.65, 0], [0.12, 0.42, 0.23], edgeStone),
      box("right-listening-ear", [0.41, 1.65, 0], [0.12, 0.42, 0.23], edgeStone),
      sphere("sentinel-heart", [0, 1.15, 0.22], [0.085, 0.085, 0.055], warmGlass),
      torus("listening-boundary", [0, 0.04, 0], 0.87, 0.03, alertMat),
      torus(`heard-indicator-${id}`, [0, 0.07, 0], 1.02, 0.018, echoMat).runtime(game.runtimeNode(`heard-indicator-${id}`))
    ], { position: [x, 0, z] }).runtime(game.runtimeNode(`sentinel-${id}`)));
  }
  // Visual sound rings are legible independently of audio; they mirror sim event timestamps.
  for (let i = 0; i < 8; i++) root.add(torus(`sound-wave-${i}`, [0, 0.12, 0], 1, 0.025, echoMat).runtime(game.runtimeNode(`sound-wave-${i}`)));
  for (let i = 0; i < 7; i++) root.add(bellSculpture(`thrown-bell-${i}`, [0, 0, 0], 0.75));
  root.add(torus("aim-ring", [10, 0.08, 11], 0.36, 0.025, brassLight).runtime(game.runtimeNode("aim-ring")));
  root.add(bellSculpture("aim-bell", [10, 0.1, 11], 0.35));
  return root;
}
export { doorFrame };
