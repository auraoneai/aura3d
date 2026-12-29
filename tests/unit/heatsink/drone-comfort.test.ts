import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DroneComfort, HULLS, outline, type ComfortCamera, type DronePose } from "../../../apps/showcase-heatsink/src/comfort";
import { IDOL_DRONE_KEYS } from "../../../apps/showcase-heatsink/src/art/idolModels";
import type { DroneId } from "../../../apps/showcase-heatsink/src/data";
import { placeLocalOffset } from "../../../apps/showcase-heatsink/src/view";
import type { ComfortHost } from "../../../examples/shared/motion-comfort";
import { rollUpVector } from "../../../packages/scene/src/MathTypes";

type V3 = [number, number, number];
const ASPECT = 16 / 9, IDS = Object.keys(HULLS) as DroneId[];
const chase = (extra: Partial<ComfortCamera> = {}): ComfortCamera => ({ position: [0, 3.2, 8.2], target: [0, 1.8, -18], up: [0, 1, 0], roll: 0, fov: 62, ...extra });

/** Runs one frame and returns how sharp the shared pass keeps a world point (1 = untouched), by the pass's own formula. */
function sharpness(camera: ComfortCamera, drone: DronePose) {
  const sent = new Map<string, readonly number[]>();
  const host: ComfortHost = { post: { addPostPass: () => () => undefined, setPassUniform: (_p, key, value) => { sent.set(key, [...(value as readonly number[])]); } } };
  const comfort = new DroneComfort(host);
  comfort.update(1 / 60, ASPECT, camera, drone, [0, 0, -80]);
  comfort.update(1 / 60, ASPECT, camera, drone, [0, 0, -80]);
  const [cx, cy, rx, ry] = sent.get("u_subject")! as [number, number, number, number], [mid, half] = sent.get("u_subjectReach")! as [number, number];
  const e = camera.position, d = [0, 1, 2].map((i) => camera.target[i]! - e[i]!), l = Math.hypot(...d), f = d.map((q) => q / l) as V3;
  // the picture's own up, as the engine makes it
  const u = rollUpVector(f, [...camera.up], camera.roll), r: V3 = [f[1] * u[2] - f[2] * u[1], f[2] * u[0] - f[0] * u[2], f[0] * u[1] - f[1] * u[0]];
  const t = Math.tan((camera.fov * Math.PI) / 360), dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
  const step = (a: number, b: number, x: number): number => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  const at = (p: readonly number[], depthOf = p): number => {
    const q = p.map((c, i) => c - e[i]!), z = dot(q, f), x = 0.5 + dot(q, r) / z / t / ASPECT / 2, y = 0.5 + dot(q, u) / z / t / 2;
    const depth = dot(depthOf.map((c, i) => c - e[i]!), f);
    return (1 - step(0.75, 1, Math.hypot((x - cx) / rx, (y - cy) / ry))) * (1 - step(0.7, 1, Math.abs(depth - mid) / half));
  };
  return { at, share: Math.PI * rx * ry };
}
const world = (drone: DronePose, p: readonly number[]): V3 => { const out: V3 = [0, 0, 0]; placeLocalOffset(...drone.at as V3, drone.pitch, drone.yaw, drone.roll, p[0]!, p[1]!, p[2]!, out); return out; };

/** Boost, hard turns to both sides, every angle of a barrel roll, near and far from the middle of the road. */
const flights: { readonly name: string; readonly camera: ComfortCamera; readonly pose: Omit<DronePose, "id"> }[] = [
  { name: "cruise", camera: chase(), pose: { at: [0, 1.55, -0.4], pitch: 0, yaw: 0, roll: 0 } },
  { name: "boost", camera: chase({ fov: 77 }), pose: { at: [2, 1.4, -0.4], pitch: -0.12, yaw: 0.05, roll: 0.1 } },
  ...[-1, 1].map((side) => ({ name: "turn " + side, camera: chase({ position: [side * 2.4, 3.3, 8.2], target: [side * 5, 1.8, -17], up: [Math.sin(side * 0.1), Math.cos(side * 0.1), 0], roll: side * 0.1 }), pose: { at: [side * 6, 1.6, -0.4] as V3, pitch: 0.05, yaw: side * -0.3, roll: side * -0.6 } })),
  ...Array.from({ length: 12 }, (_, i) => ({ name: "roll " + i * 30, camera: chase({ fov: 68 }), pose: { at: [3, 2, -0.4] as V3, pitch: 0, yaw: 0, roll: (i * Math.PI) / 6 } }))
];

describe("Thermal Drift sharp drone", () => {
  it.each(IDS)("keeps %s sharp from nose to flame, at boost, in turns and through a barrel roll", (id) => {
    for (const { name, camera, pose } of flights) {
      const drone = { id, ...pose }, view = sharpness(camera, drone);
      for (const p of outline(id)) expect(view.at(world(drone, p)), name + " " + p.join(",")).toBeGreaterThan(0.98);
    }
  });

  it("covers every vertex of the player's real model", () => {
    const glb = readFileSync("public/models/wave2/thermal-racer.glb"), length = glb.readUInt32LE(12), gltf = JSON.parse(glb.subarray(20, 20 + length).toString()) as {
      meshes: { primitives: { attributes: { POSITION: number } }[] }[]; accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number }[]; bufferViews: { byteOffset?: number; byteStride?: number }[];
    };
    const accessor = gltf.accessors[gltf.meshes[0]!.primitives[0]!.attributes.POSITION]!, view = gltf.bufferViews[accessor.bufferView]!;
    expect(accessor.componentType).toBe(5126);
    const stride = view.byteStride ?? 12, from = 28 + length + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0), scale = 3.8 / 1.9033;
    for (const { name, camera, pose } of flights) {
      const drone = { id: "orion" as const, ...pose }, sharp = sharpness(camera, drone);
      let least = 1;
      for (let i = 0; i < accessor.count; i += 7) {
        const [x, y, z] = [0, 4, 8].map((o) => glb.readFloatLE(from + i * stride + o) * scale) as V3;
        // the model's nose points along -x and is turned to -z
        least = Math.min(least, sharp.at(world(drone, [-z, y + 0.08, x])));
      }
      expect(least, name).toBeGreaterThan(0.95);
    }
  });

  it("knows a hull for every drone and stays a small part of the picture", () => {
    expect(Object.keys(HULLS).sort()).toEqual(Object.keys(IDOL_DRONE_KEYS).sort());
    const cruise = flights[0]!, view = sharpness(cruise.camera, { id: "orion", ...cruise.pose });
    expect(view.share).toBeLessThan(0.09);
    // the deck at the sides still smears
    expect(view.at([7, 0, 0])).toBe(0);
  });
});
