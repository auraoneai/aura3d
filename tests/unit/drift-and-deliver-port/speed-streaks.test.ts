import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";
import { STREAKS, boxGap, createStreakUniforms, installSpeedStreaks, speedStreakPass, streakAmount, writeStreakUniforms, type StreakUniforms } from "../../../examples/drift-and-deliver-port/speedStreaks";

const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;
function compile(tool: string, files: Readonly<Record<string, string>>): void {
  const dir = mkdtempSync(join(tmpdir(), "flash-shader-"));
  try {
    for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source);
    const paths = Object.keys(files).map((name) => join(dir, name));
    for (const args of tool === "naga" ? paths.map((path) => [path]) : [paths]) {
      const r = spawnSync(tool, args, { encoding: "utf8" });
      expect(r.status, r.stdout + r.stderr).toBe(0);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const W = 128, H = 72, FPS = 30, SPEED = 33;
const encode = (v: number): number => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
const smooth = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** A brick street: walls 9 m either side with dark 0.9 m windows every 1.6 m. Linear RGB along a camera ray. */
function street(px: number, py: number, z: number): readonly [number, number, number] {
  const t = 9 / Math.max(1e-4, Math.abs(px));
  const y = 3.45 + py * t;
  if (y < 0) return [0.02, 0.025, 0.035];
  if (y > 14 || t > 300) return [0.03, 0.09, 0.4];
  const along = (((z + t) % 1.6) + 1.6) % 1.6, floor = ((y % 3.1) + 3.1) % 3.1;
  return along < 0.9 && floor > 0.7 && floor < 2.5 ? [0.03, 0.05, 0.09] : [0.62, 0.05, 0.02];
}

/** A pixel averages its area (4 x 4 samples), as a rendered one does; a single sample would alias the far windows. */
function pixel(px: number, py: number, z: number, size: number): [number, number, number] {
  const out: [number, number, number] = [0, 0, 0];
  for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
    const c = street(px + ((a + 0.5) / 4 - 0.5) * size, py + ((b + 0.5) / 4 - 0.5) * size, z);
    for (let ch = 0; ch < 3; ch++) out[ch]! += c[ch]! / 16;
  }
  return out;
}

/** The pass in TypeScript, on the street above: what the scanner sees of 1.4 s at full road speed. */
function violations(share: number): number {
  const scanner = new FilmScanner(W, H, FPS), frame = new Uint8Array(W * H * 3);
  const u = writeStreakUniforms({ eye: [0, 3.45, -9], look: [0, 3.45, 10], fovDeg: 68, aspect: W / H, car: { x: 0, z: 0, heading: 0, speed: SPEED } }, createStreakUniforms());
  const tan = u.u_lens[0], taps = 12;
  for (let f = 0; f < FPS * 1.4; f++) {
    const z = (f * SPEED) / FPS;
    for (let i = 0; i < W * H; i++) {
      const x = i % W, y = (i - x) / W;
      const px = (((x + 0.5) / W) * 2 - 1) * tan * u.u_lens[1], py = (1 - ((y + 0.5) / H) * 2) * tan;
      const gap = (qx: number, qy: number): number => boxGap((qx - u.u_hero[0]) / u.u_hero[2], (qy - u.u_hero[1]) / u.u_hero[3]);
      const amount = share * u.u_travel[3] * smooth(STREAKS.inner, STREAKS.outer, Math.hypot(px, py) / (2 * tan)) * smooth(STREAKS.sharp, STREAKS.rim, gap(px, py));
      const size = (2 * tan) / H, own = pixel(px, py, z, size), sum = [0, 0, 0];
      const grain = (52.9829189 * ((x * 0.06711056 + y * 0.00583715) % 1)) % 1;
      if (amount > 0) for (let k = 0; k < taps; k++) {
        const s = 1 + ((k + grain) / taps - 0.5) * STREAKS.length, c = pixel(px * s, py * s, z, size);
        for (let ch = 0; ch < 3; ch++) sum[ch]! += c[ch]! / taps;
      }
      const out = own.map((v, ch) => v * (1 - amount) + sum[ch]! * amount) as [number, number, number];
      const light = 0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2], excess = Math.max(0, out[0] - STREAKS.redShare * (out[0] + out[1] + out[2]));
      const cap = (excess / (excess + (3 * STREAKS.redShare - 1) * light + 1e-5)) * Math.min(1, amount * 3);
      for (let ch = 0; ch < 3; ch++) frame[i * 3 + ch] = encode(out[ch]! + (light - out[ch]!) * cap);
    }
    scanner.push(frame);
  }
  return scanner.finish("street").flash.spans.filter((span) => span.violation).length;
}

describe("Gridlock Courier speed streaks (WCAG 2.3.1)", () => {
  it("a brick street at road speed flashes without the streaks and passes with them", () => {
    expect(violations(0)).toBeGreaterThan(0);
    expect(violations(1)).toBe(0);
  }, 60_000);

  it("needs no setting: full from STREAKS.full in both directions, nothing when parked", () => {
    expect(streakAmount(0)).toBe(0);
    for (const speed of [STREAKS.full, 33, 58, -STREAKS.full]) expect(streakAmount(speed)).toBe(1);
    expect(STREAKS.mix).toBeGreaterThanOrEqual(0.55);
  });

  it("points the streaks along the car's travel and keeps the courier sharp", () => {
    const view = { eye: [0, 3.45, -9] as const, look: [0, 3.45, 10] as const, fovDeg: 62, aspect: 16 / 9 };
    const ahead = writeStreakUniforms({ ...view, car: { x: 0, z: 0, heading: 0, speed: 30 } }, createStreakUniforms());
    expect(ahead.u_travel).toEqual([expect.closeTo(0, 6), expect.closeTo(0, 6), expect.closeTo(1, 6), STREAKS.mix]);
    expect(ahead.u_hero[0]).toBeCloseTo(0, 6);
    expect(ahead.u_hero[1]).toBeLessThan(0);
    // looking along +z the camera's right is -x: a car turned towards +x travels left
    expect(writeStreakUniforms({ ...view, car: { x: 0, z: 0, heading: Math.PI / 2, speed: 30 } }, createStreakUniforms()).u_travel[0]).toBeCloseTo(-1, 6);
    expect(writeStreakUniforms({ ...view, car: { x: 0, z: 0, heading: 0, speed: -30 } }, createStreakUniforms()).u_travel[2]).toBeCloseTo(-1, 6);
  });

  it("the sharp zone holds the whole car, rear bumper and roof load included, at every angle of a drift", () => {
    const { halfWidth, height, halfLength } = STREAKS.car;
    for (const back of [5, 8.2, 11]) for (let heading = -Math.PI; heading < Math.PI; heading += 0.1) {
      const eye = [0, 3.45, -back] as const, look = [0, 1.05, 6.2] as const, tilt = Math.atan2(eye[1] - look[1], look[2] - eye[2]);
      const u = writeStreakUniforms({ eye, look, fovDeg: 62, aspect: 16 / 9, car: { x: 0, z: 0, heading, speed: 20 } }, createStreakUniforms());
      for (let a = -1; a <= 1; a += 0.25) for (let b = -1; b <= 1; b += 0.25) for (const y of [0, height / 2, height]) {
        const x = a * halfWidth * Math.cos(heading) + b * halfLength * Math.sin(heading), z = -a * halfWidth * Math.sin(heading) + b * halfLength * Math.cos(heading) + back, drop = y - eye[1];
        const depth = z * Math.cos(tilt) - drop * Math.sin(tilt), px = -x / depth, py = (drop * Math.cos(tilt) + z * Math.sin(tilt)) / depth;
        expect(boxGap((px - u.u_hero[0]) / u.u_hero[2], (py - u.u_hero[1]) / u.u_hero[3])).toBeLessThanOrEqual(STREAKS.sharp + 1e-6);
      }
    }
  });

  it("writes three uniforms a frame, one last time when the car stops, and removes its pass once", () => {
    const writes: string[] = [];
    let removed = 0;
    const streaks = installSpeedStreaks({ addPostPass: () => () => { removed++; }, setPassUniform: (_pass, key) => { writes.push(key); } }, false);
    const view = (speed: number) => ({ eye: [0, 3, -9] as const, look: [0, 1, 9] as const, fovDeg: 62, aspect: 1.7, car: { x: 0, z: 0, heading: 0, speed } });
    streaks.update(view(20));
    streaks.update(view(0));
    streaks.update(view(0));
    expect(writes).toHaveLength(6);
    streaks.dispose();
    streaks.dispose();
    streaks.update(view(20));
    expect(removed).toBe(1);
    expect(streaks.active).toBe(false);
    expect(writes).toHaveLength(6);
  });

  const pass = (light: boolean) => speedStreakPass(light) as unknown as { readonly fragment: { readonly glsl: string; readonly wgsl: string }; readonly uniforms: StreakUniforms };
  it.skipIf(!has("glslangValidator"))("compiles as GLSL", () => {
    for (const light of [false, true]) compile("glslangValidator", { "p.frag": customPassFragmentSource(pass(light).fragment.glsl) });
  });
  it.skipIf(!has("naga"))("compiles as WGSL, reading the uniforms in declared order", () => {
    for (const light of [false, true]) compile("naga", { "p.wgsl": pass(light).fragment.wgsl });
    expect(Object.keys(pass(false).uniforms)).toEqual(["u_travel", "u_hero", "u_lens"]);
  });
});
