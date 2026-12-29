import { describe, expect, it } from "vitest";
import { BARRIER_BLOCK, STANCHION_PITCH, buildRoadsideBarrierPairSpec, scrollAnchor } from "../../../apps/showcase-roadster-rush/src/art/proceduralModels";
import { CONCRETE_REPEAT } from "../../../apps/showcase-roadster-rush/src/art/surfaces";

describe("Apex Overdrive precast barriers", () => {
  const LENGTH = 380, spec = buildRoadsideBarrierPairSpec(LENGTH, 10.6), p = spec.positions as ArrayLike<number>, n = spec.normals as ArrayLike<number>;

  it("keeps the old outline: same height, faces and length, so nothing the car can touch moved", () => {
    let top = 0, inner = Infinity, outer = 0, zMin = Infinity, zMax = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      top = Math.max(top, p[i + 1]!); inner = Math.min(inner, Math.abs(p[i]!)); outer = Math.max(outer, Math.abs(p[i]!));
      zMin = Math.min(zMin, p[i + 2]!); zMax = Math.max(zMax, p[i + 2]!);
      expect(Math.hypot(n[i]!, n[i + 1]!, n[i + 2]!)).toBeCloseTo(1, 3);
    }
    expect(top).toBeCloseTo(1.05, 6);
    expect(inner).toBeCloseTo(10.275, 6);
    expect(outer).toBeCloseTo(10.925, 6);
    expect([zMin, zMax]).toEqual([expect.closeTo(-190, 6), expect.closeTo(190, 6)]);
    expect((spec.indices as ArrayLike<number>).length / 3).toBeLessThan(16_000);
  });

  it("has bevelled block ends that face along the road, and repeats with the concrete texture", () => {
    let bevels = 0;
    for (let i = 0; i < p.length; i += 3) if (Math.abs(n[i + 2]!) > 0.2 && Math.abs(n[i + 2]!) < 0.95) bevels++;
    expect(bevels).toBeGreaterThan(95 * 2 * 8);
    expect(LENGTH / CONCRETE_REPEAT[0]).toBeCloseTo(BARRIER_BLOCK, 9);
    expect(LENGTH % STANCHION_PITCH).toBe(0);
  });

  it("stands still in the world and always covers the view", () => {
    for (const pitch of [BARRIER_BLOCK, STANCHION_PITCH]) for (let pz = 0; pz > -500; pz -= 0.37) {
      const z = scrollAnchor(-150, pitch, pz), world = (z + pz) / pitch;
      expect(Math.abs(world - Math.round(world) - (-150 / pitch - Math.round(-150 / pitch))) % 1).toBeLessThan(1e-6);
      expect(z + 190).toBeGreaterThan(20);
      expect(z - 190).toBeLessThan(-335);
    }
  });
});
