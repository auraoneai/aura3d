import { afterAll, describe, expect, it, vi } from "vitest";
import { LET_GO, LET_GO_ASIDE, SharpArea } from "../../../apps/showcase-shape-shift-sprint/src/sharpArea";
import type { ComfortPose, ComfortSubject } from "../../../examples/shared/motion-comfort";
import { verdict } from "./roadGameFilm";
import { sprintFilm } from "./sprintFilm";

vi.stubGlobal("window", { matchMedia: () => ({ matches: false }), location: { search: "" }, devicePixelRatio: 1 });
vi.stubGlobal("location", { search: "" });
vi.stubGlobal("navigator", { gpu: {} });
afterAll(() => { vi.unstubAllGlobals(); });

const step = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** How sharp the pass keeps a world point (1 = untouched), by the formula in motion-comfort.ts. */
function sharp(pose: ComfortPose, area: ComfortSubject, p: readonly [number, number, number]): number {
  const e = pose.position, d = [0, 1, 2].map((i) => pose.target[i]! - e[i]!), l = Math.hypot(...d), f = d.map((v) => v / l), flat = Math.hypot(f[0]!, f[2]!), r = [-f[2]! / flat, 0, f[0]! / flat], u = [-f[1]! * r[2]!, flat, f[1]! * r[0]!];
  const view = (q: readonly number[]): number[] => { const v = q.map((c, i) => c - e[i]!), dot = (a: number[]): number => v[0]! * a[0]! + v[1]! * a[1]! + v[2]! * a[2]!, z = dot(f); return [dot(r) / z, dot(u) / z, z]; };
  const c = view([area.x, area.y, area.z]), q = view(p);
  return (1 - step(0.75, 1, Math.hypot(((q[0]! - c[0]!) * c[2]!) / area.halfWidth, ((q[1]! - c[1]!) * c[2]!) / area.halfHeight))) * (1 - step(0.7, 1, Math.abs(q[2]! - c[2]!) / area.halfDepth));
}

describe("shape shift sprint sharp area", () => {
  it("keeps the runner and the blocks flying ahead of him sharp through real breaks, in at most a third of the picture", () => {
    const area = new SharpArea();
    let frames = 0, blocks = 0, least = 1, runnerLeast = 1, share = 0;
    sprintFilm({ seconds: 9, ownPace: true, each: (film, _f, sim) => {
      const pose = (film as unknown as { pose: ComfortPose }).pose, m = film.nodes.get("wall-breaks")!.matrices!, h = sim.player, reach = 0.6 + 0.6 * h.scale;
      const runner = { x: h.x, y: 0.6 * h.scale, z: h.z, halfWidth: reach, halfHeight: reach, halfDepth: reach }, now = { ...area.update(pose, runner, m) };
      let any = false;
      for (let o = 0; o < m.length; o += 16) {
        if (Math.hypot(m[o]!, m[o + 1]!, m[o + 2]!) < 0.05 || m[o + 14]! > LET_GO[0] || Math.abs(m[o + 12]!) > LET_GO_ASIDE[0]) continue;
        any = true; blocks++;
        least = Math.min(least, sharp(pose, now, [m[o + 12]!, m[o + 13]!, m[o + 14]!]));
      }
      runnerLeast = Math.min(runnerLeast, sharp(pose, now, [runner.x, runner.y, runner.z]), sharp(pose, now, [runner.x + 0.6 * h.scale, runner.y, runner.z]));
      if (any) frames++;
      // the part of the picture inside the fully sharp ellipse, by sampling
      const e = pose.position, d = [0, 1, 2].map((i) => pose.target[i]! - e[i]!), l = Math.hypot(...d), [fx, fy, fz] = d.map((v) => v / l) as [number, number, number], flat = Math.hypot(fx, fz), at = [now.x - e[0]!, now.y - e[1]!, now.z - e[2]!] as const;
      const z = at[0] * fx + at[1] * fy + at[2] * fz, ty = Math.tan((pose.fov * Math.PI) / 360), tx = (ty * 16) / 9, cx = (at[0] * -fz + at[2] * fx) / flat / z / tx, cy = ((at[0] * -fy * fx) / flat + at[1] * flat - (at[2] * fy * fz) / flat) / z / ty;
      let inside = 0;
      for (let y = -0.95; y < 1; y += 0.1) for (let x = -0.95; x < 1; x += 0.1) if (Math.hypot((x - cx) / (now.halfWidth / z / tx), (y - cy) / (now.halfHeight / z / ty)) < 0.875) inside++;
      share = Math.max(share, inside / 400);
    } });
    console.log("SHARP frames", frames, "blocks", blocks, "least block", least.toFixed(3), "runner", runnerLeast.toFixed(3), "largest share", share.toFixed(2));
    expect(frames).toBeGreaterThan(40);
    expect(blocks).toBeGreaterThan(200);
    expect(share).toBeLessThan(0.34);
    expect(least).toBeGreaterThan(0.95);
    expect(runnerLeast).toBeGreaterThan(0.95);
  }, 120_000);

  it("is the runner's own area when no block flies, and lets go of blocks that fall behind", () => {
    const pose: ComfortPose = { position: [0, 5.6, 9], target: [0, 0.6, -10], fov: 55 }, runner = { x: 0, y: 0.6, z: 0, halfWidth: 1.2, halfHeight: 1.2, halfDepth: 1.2 }, area = new SharpArea();
    const block = (z: number, size = 0.5): Float32Array => Float32Array.from([size, 0, 0, 0, 0, size, 0, 0, 0, 0, size, 0, 2.5, 0.3, z, 1]);
    expect(area.update(pose, runner, null)).toBe(runner);
    expect(area.update(pose, runner, block(-4, 1e-4))).toBe(runner);
    expect(area.update(pose, runner, block(4))).toBe(runner);
    const wide = area.update(pose, runner, block(-2)).halfWidth, closing = area.update(pose, runner, block(0.25)).halfWidth;
    expect(wide).toBeGreaterThan(1.8);
    expect(closing).toBeCloseTo(1.2, 1);
  });

  it.each([7, 11])("has room for it: with no smear anywhere the film stays under 0.18 of the window at top speed (seed %d)", (seed) => {
    expect(verdict(sprintFilm({ seconds: 5, seed })).area).toBeLessThan(0.18);
  }, 120_000);
});
