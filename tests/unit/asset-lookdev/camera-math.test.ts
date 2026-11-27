import { describe, expect, it } from "vitest";
import { cross3, lookAt, matMul4, perspective } from "../../../apps/asset-lookdev/src/camera-math";

function project(m: readonly number[], p: readonly number[]): [number, number] {
  const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
  const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  return [x / w, y / w];
}

describe("asset-lookdev camera math", () => {
  it("cross3 is the right-handed cross product", () => {
    expect(cross3([1, 0, 0], [0, 1, 0])).toEqual([0, 0, 1]);
    expect(cross3([0, 1, 0], [0, 0, 1])).toEqual([1, 0, 0]);
    expect(cross3([0, 0, 1], [1, 0, 0])).toEqual([0, 1, 0]);
    expect(cross3([0, 0.5, 0.8], [1, 0, 0])).toEqual([0, 0.8, -0.5]);
  });

  it("a yaw-0 pitched lookAt with up=+Y frames world +Y as screen up with zero roll", () => {
    // The G9 bankChalkSet contact camera that rendered rolled ~40°.
    const eye = [0, 0.502, 1.286];
    const target = [0, 0.158, 0];
    const view = lookAt(eye, target, [0, 1, 0]);
    // View basis must be orthonormal (a skewed basis is what rolled the frame).
    const col = (i: number) => [view[i], view[4 + i], view[8 + i]];
    for (const [a, b] of [[0, 1], [1, 2], [0, 2]]) {
      const d = col(a).reduce((s, v, k) => s + v * col(b)[k], 0);
      expect(Math.abs(d)).toBeLessThan(1e-9);
    }
    const vp = matMul4(perspective(30, 1920 / 1080, 0.01, 500), view);
    const [cx, cy] = project(vp, target);
    expect(Math.abs(cx)).toBeLessThan(1e-9);
    expect(Math.abs(cy)).toBeLessThan(1e-9);
    const [ux, uy] = project(vp, [target[0], target[1] + 0.1, target[2]]);
    expect(uy).toBeGreaterThan(0);
    expect(Math.abs(Math.atan2(ux - cx, uy - cy))).toBeLessThan(1e-9);
    // A horizontal world edge stays horizontal on screen.
    const [rx, ry] = project(vp, [target[0] + 0.1, target[1], target[2]]);
    expect(rx).toBeGreaterThan(0);
    expect(Math.abs(ry - cy)).toBeLessThan(1e-9);
  });
});
