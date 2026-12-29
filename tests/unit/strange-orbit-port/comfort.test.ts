import { describe, expect, it } from "vitest";
import { RIDE_SMEAR, RolledComfort } from "../../../apps/showcase-strange-orbit-port/src/art/comfort";
import { LONG_SMEAR, type ComfortHost } from "../../../examples/shared/motion-comfort";

/** Drives the wrapper along +x at `speed` with the camera rolled by `roll` radians; returns the uniforms sent last. */
function ride(roll: number, options: { speed?: number; drift?: number; bike?: { right: number; up: number; depth: number } } = {}) {
  const sent = new Map<string, readonly number[]>(), released: string[] = [];
  let x = 0, y = 0;
  const host: ComfortHost = {
    // looking along +x: level right is +z, so rolling the camera's up by `roll` tilts it towards -z
    camera: { presented: () => ({ position: [x, y, 0], target: [x + 10, y, 0], up: [0, Math.cos(roll), -Math.sin(roll)], roll: 0, fov: 64 }) as never },
    post: { addPostPass: (pass) => () => { released.push(pass.name); }, setPassUniform: (_pass, key, value) => { sent.set(key, [...(value as readonly number[])]); } }
  };
  const comfort = new RolledComfort(host);
  for (let i = 0; i < 90; i++) { x += (options.speed ?? 50) / 60; y += (options.drift ?? 0) / 60; comfort.update(1 / 60, 16 / 9, options.bike ?? { right: 0, up: -1.2, depth: 5.5 }); }
  return { sent, comfort, released };
}

describe("Craterline motion fade on a rolling track", () => {
  it("keeps the bike sharp in the lower half of the screen at every roll", () => {
    for (const roll of [0, 0.7, Math.PI / 2, Math.PI, -2]) {
      const [u, v, w, h] = ride(roll).sent.get("u_subject")!;
      expect(u).toBeCloseTo(0.5, 5);
      expect(v).toBeGreaterThan(0.2);
      expect(v).toBeLessThan(0.4);
      expect(w).toBeGreaterThan(0.03);
      expect(h).toBeGreaterThan(0.1);
    }
  });

  it("sends the speed ahead unchanged and turns sideways motion into the screen's axes", () => {
    for (const roll of [0, Math.PI / 2, Math.PI]) {
      const [right, up, ahead] = ride(roll, { drift: 6 }).sent.get("u_move")!;
      expect(ahead).toBeCloseTo(50, 0);
      // 6 m/s towards the world's up
      expect(right).toBeCloseTo(6 * Math.sin(roll), 1);
      expect(up).toBeCloseTo(6 * Math.cos(roll), 1);
    }
  });

  it("reads half as often per pixel but smears as far and limits brightness as much", () => {
    const { smear, ...rest } = RIDE_SMEAR, { smear: full, ...same } = LONG_SMEAR;
    expect(rest).toEqual(same);
    expect([smear.seconds, smear.longest]).toEqual([full.seconds, full.longest]);
    expect(smear.taps).toBe(8);
    expect(smear.taps * smear.spacing).toBe(full.taps * full.spacing);
  });

  it("releases every pass with the app", () => {
    const { comfort, released } = ride(0);
    comfort.dispose();
    expect(released).toHaveLength(4);
  });
});
