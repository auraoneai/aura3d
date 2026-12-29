import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";
import { GROUND_RUSH_GLSL, GROUND_RUSH_WGSL, RUSH_FROM, RUSH_FULL, RUSH_METRES, RUSH_TAPS, createGroundRushFrame, groundRushFrame, groundRushPass, rushStrength } from "../../../examples/roadster-hours-port/art/groundRush";

const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
const chase = { eye: [0, 3, 8] as const, look: [0, 1, -10] as const, up: [0, 1, 0] as const, fov: 60, aspect: 16 / 9 };

describe("Saltwind ground rush (flash safety)", () => {
  it("is a colour-only display pass with paired stages and the same uniforms in both", () => {
    const pass = groundRushPass();
    expect(pass.insertAt).toBe("after-tonemap");
    expect(pass.inputs).toEqual(["color"]);
    expect(Object.keys(pass.uniforms ?? {})).toEqual(["u_rush", "u_vanish", "u_ground", "u_car"]);
    const declared = [...GROUND_RUSH_GLSL.matchAll(/uniform \w+ u_(\w+);/g)].map((m) => m[1]);
    const packed = [...GROUND_RUSH_WGSL.matchAll(/^ {2}(\w+): vec4<f32>,$/gm)].map((m) => m[1]);
    expect(packed).toEqual(["header", ...declared]);
  });

  it.skipIf(!glslang)("compiles after the engine's custom-pass prelude", () => {
    const dir = mkdtempSync(join(tmpdir(), "rh-rush-"));
    try {
      writeFileSync(join(dir, "p.frag"), customPassFragmentSource(GROUND_RUSH_GLSL));
      const result = spawnSync("glslangValidator", [join(dir, "p.frag")], { encoding: "utf8" });
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("starts with speed and is complete at cruising speed", () => {
    expect(rushStrength(0)).toBe(0);
    expect(rushStrength(RUSH_FROM)).toBe(0);
    expect(rushStrength(RUSH_FULL)).toBe(1);
  });

  it("finds the vanishing point and the car window, and switches off for views it does not fit", () => {
    const out = createGroundRushFrame();
    groundRushFrame(out, chase, [0, 0, -1], [0, 0.6, 0], 3, 50);
    expect(out.strength).toBe(1);
    expect(out.vanish[0]).toBeCloseTo(0.5, 6);
    expect(out.vanish[1]).toBeGreaterThan(0.5);
    expect(out.car[1]).toBeLessThan(out.vanish[1]);
    // a ground point 12 m ahead of the eye projects where the pass expects it
    const forward = [0, -2, -18].map((v) => v / Math.hypot(2, 18)), point = [0, -3, -12];
    const depth = point[1]! * forward[1]! + point[2]! * forward[2]!;
    const up = point[1]! * -forward[2]! + point[2]! * forward[1]!;
    const below = out.vanish[1] - (0.5 + up / depth / (2 * Math.tan(Math.PI / 6)));
    expect(out.ground / below / 12).toBeGreaterThan(0.9);
    expect(out.ground / below / 12).toBeLessThan(1.1);
    expect(groundRushFrame(out, chase, [0, 0, 1], [0, 0.6, 0], 3, 50).strength).toBe(0);
  });

  it("turns a chevron deck at 60 m/s from a flash violation into a pass on the real scanner", () => {
    const w = 24, h = 48, fps = 60, vanish = 0.42, ground = 2.6;
    const paint = (metres: number): number => ((((metres / 2.4) % 1) + 1) % 1 < 0.5 ? 0.6 : 0.02);
    const encode = (v: number): number => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
    const run = (rush: boolean): boolean => {
      const scanner = new FilmScanner(w, h, fps), frame = new Uint8Array(w * h * 3);
      for (let f = 0; f < 120; f++) {
        for (let y = 0; y < h; y++) {
          const below = (y + 0.5) / h - vanish, at = ground / Math.max(below, 0.001);
          let v = below <= 0 ? 0.3 : paint(at + f);
          if (rush && below > 0.05) {
            let sum = 0;
            for (let i = 0; i < RUSH_TAPS; i++) sum += paint(at + (RUSH_METRES * (i + 0.5)) / RUSH_TAPS + f);
            v = sum / RUSH_TAPS;
            if (v > 0.1) v = 0.1 + 0.15 * (1 - Math.exp(-(v - 0.1) / 0.15));
          }
          frame.fill(encode(v), y * w * 3, (y + 1) * w * 3);
        }
        scanner.push(frame);
      }
      return scanner.finish("deck").passed;
    };
    expect(run(false)).toBe(false);
    expect(run(true)).toBe(true);
  });
});
