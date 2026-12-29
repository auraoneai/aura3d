import { describe, expect, it } from "vitest";
import * as live from "../../../apps/showcase-strange-orbit-port/src/art/director";
import * as twin from "../../../examples/strange-orbit-port/art/director";
import { basisMatrix, matrixToEulerZYX } from "../../../examples/strange-orbit-port/orient";
import { Vec3 } from "../../../examples/strange-orbit-port/vec3";

it("points the speed lines along the view on every heading (the basis must not be mirrored)", () => {
  for (const [f0, u0] of [[[1, 0, 0], [0, 1, 0]], [[0.7, 0.2, -0.7], [0.9, 0.3, 0]], [[0, 0, 1], [0.5, 0.86, 0]]] as const) {
    const f = new Vec3(...f0).normalize(), r = new Vec3().crossVectors(f, new Vec3(...u0)).normalize(), u = new Vec3().crossVectors(r, f).normalize();
    const [x, y, z] = matrixToEulerZYX(basisMatrix(r.negate(), u, f));
    const axis = new Vec3(Math.cos(z) * Math.sin(y) * Math.cos(x) + Math.sin(z) * Math.sin(x), Math.sin(z) * Math.sin(y) * Math.cos(x) - Math.cos(z) * Math.sin(x), Math.cos(y) * Math.cos(x));
    expect(axis.dot(f)).toBeCloseTo(1, 5);
  }
});

describe.each([["live game", live], ["example", twin]])("Craterline flash safety, %s", (_name, d) => {
  const run = (boosting: (t: number) => boolean, seconds = 4) => {
    const cue = d.createBoostCue(), dt = 1 / 60;
    let rings = 0, turns = 0, last = 0, dir = 0, low = 0, high = 0;
    for (let t = 0; t < seconds; t += dt) {
      const on = boosting(t), out = cue.update(dt, { boosting: on, sling: false, gate: false, racing: true, warp: on ? 1 : 0.3 });
      if (out.ring) rings++;
      if (t > 1) { const next = Math.sign(out.warp - last); if (next && dir && next !== dir) turns++; dir = next || dir; low = Math.min(low || 1, out.warp); high = Math.max(high, out.warp); }
      last = out.warp;
    }
    return { rings, turns, swing: high - low };
  };

  it("spaces the rings when the boost flickers on low energy", () => {
    const flicker = run((t) => Math.floor(t * 8) % 2 === 0);
    expect(flicker.rings).toBeLessThanOrEqual(Math.ceil(4 / d.SHOCK_RING_GAP));
    expect(flicker.swing).toBeLessThan(0.25);
  });

  it("still answers a single boost at once and forgets everything between races", () => {
    const cue = d.createBoostCue(), base = { sling: false, gate: false, warp: 1 };
    expect(cue.update(1 / 60, { ...base, boosting: true, racing: true }).ring).toBe(true);
    expect(cue.update(1 / 60, { ...base, boosting: false, racing: false }).warp).toBe(0);
  });

  it("slides the countdown camera slowly without changing the countdown's timing", () => {
    expect(d.GRID_PAN.slide / 1.2).toBeLessThanOrEqual(2.5);
    expect(d.countdownShot(2.0, false).shot).toBe("grid");
    expect(d.countdownShot(0.9, false).shot).toBe("chase");
    expect(d.countdownShot(3.2, false)).toEqual({ shot: "planet", progress: 0 });
  });
});
