import { describe, expect, it } from "vitest";
import {
  createAuraCoasterTrack, createAuraCityInstances, createAuraCarGeometry,
  createAuraPedestrianGeometry, createAuraSkyscraperGeometry
} from "@aura3d/engine/geometry-tools";
import { catmullRomCurve, polylineCurve } from "@aura3d/engine/procedural";
import { instancedMesh } from "../../../packages/engine/src/agent-api/nodes/instancedMesh.js";

describe("R187-282 coaster track", () => {
  it("joins both rail surfaces, holds gauge and seats the actual support caps on terrain", () => {
    const path = catmullRomCurve([[10, 5, 0], [1, 10, 9], [-8, 6, 1], [-2, 4, -7]], { closed: true });
    const terrainHeight = (x: number, z: number) => 1 + 0.06 * x - 0.11 * z;
    const steps = 120, gauge = 1.8;
    const track = createAuraCoasterTrack({ path, terrainHeight, steps, gauge, supportEvery: 5, scenery: { segments: 16 } });
    const shadow = track.scenery!.shadow.positions as Float32Array;
    for (let i = 0; i < shadow.length; i += 3) {
      expect(shadow[i + 1]).toBeCloseTo(terrainHeight(shadow[i]!, shadow[i + 2]!) + 0.005, 5);
    }
    expect(track.scenery!.ground.bounds!.min[0]).toBeLessThan(track.scenery!.shadow.bounds!.min[0]);
    const left = track.rails[0].positions as Float32Array;
    const right = track.rails[1].positions as Float32Array;
    const distance = (a: Float32Array, b: Float32Array, i: number, j: number) =>
      Math.hypot(a[i]! - b[j]!, a[i + 1]! - b[j + 1]!, a[i + 2]! - b[j + 2]!);
    for (let i = 0; i < left.length; i += 3) {
      expect(Math.abs(distance(left, right, i, i) - gauge)).toBeLessThan(0.01 * gauge);
      if (i % (3 * (steps + 1)) === 0) {
        for (const rail of [left, right]) expect(distance(rail, rail, i, i + steps * 3)).toBeLessThan(0.001);
      }
    }
    expect(track.feet).toHaveLength(24);
    const points = track.supports.positions as Float32Array;
    for (const [x, y, z] of track.feet) {
      expect(y).toBeCloseTo(terrainHeight(x, z));
      let nearest = Infinity;
      for (let j = 0; j < points.length; j += 3) {
        nearest = Math.min(nearest, Math.hypot(points[j]! - x, points[j + 1]! - y, points[j + 2]! - z));
      }
      expect(nearest).toBeLessThan(0.01);
    }
  });

  it("includes the terminal tie on open rides and rejects bad dimensions and ground", () => {
    const path = polylineCurve([[0, 4, 0], [0, 4, 12]]);
    const track = createAuraCoasterTrack({ path, steps: 4, supportEvery: 3 });
    expect(track.feet.map(p => p[2])).toEqual([0, 9, 12]);
    expect(track.ties.bounds!.max[2]).toBeGreaterThan(12);
    expect(() => createAuraCoasterTrack({ path, gauge: 0 })).toThrow(RangeError);
    expect(() => createAuraCoasterTrack({ path, terrainHeight: () => 7 })).toThrow(RangeError);
  });
});

describe("R187-301 city instancing", () => {
  const matrix = (x: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1];
  it("allocates four instanced nodes and keeps every ID bound across matrix and color edits", () => {
    const car = createAuraCarGeometry();
    const prototypes = [car, createAuraPedestrianGeometry(), createAuraSkyscraperGeometry(), car];
    const surface = { color: "#ffffff" }, metallic = { color: "#ffffff", roughness: 0.25 };
    const population = Array.from({ length: 1000 }, (_, i) => ({
      id: String(i), geometry: prototypes[i % 4]!, material: i % 4 === 3 ? metallic : surface,
      matrix: matrix(i), color: "#ff0000"
    }));
    const city = createAuraCityInstances(population, instancedMesh);
    try {
      expect(city.meshes).toHaveLength(4);
      for (const mesh of city.meshes) {
        expect(mesh.count).toBe(250);
        expect(mesh.toJSON().multiDraw).toBe("instanced");
      }
      const slots = population.map(({ id }) => city.locate(id));
      population.forEach(({ id }, i) => {
        city.setMatrix(id, matrix(i + 1));
        city.setColor(id, "#00ff00");
      });
      population.forEach(({ id }, i) => {
        const slot = city.locate(id);
        expect(slot).toBe(slots[i]);
        expect(slot.mesh.instanceMatrix.array[slot.index * 16 + 12]).toBe(i + 1);
        expect(slot.mesh.instanceColor.array[slot.index * 4 + 1]).toBe(1);
      });
      expect(() => city.setMatrix("0", [0])).toThrow(RangeError);
      expect(() => createAuraCityInstances([population[0]!, population[0]!], instancedMesh)).toThrow(/unique/);
    } finally {
      city.dispose();
    }
    expect(() => city.locate("0")).toThrow(/unknown/);
  });
});
