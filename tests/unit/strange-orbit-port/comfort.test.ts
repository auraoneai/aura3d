import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AuraCustomPostPass } from "@aura3d/engine";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";
import { OPENING, PHONE_HOLD, RIDE_SMEAR, RolledComfort, holdingPass, onOpeningStraight } from "../../../apps/showcase-strange-orbit-port/src/art/comfort";
import { LONG_SMEAR, type ComfortHost } from "../../../examples/shared/motion-comfort";
import { COURSE_LENGTH } from "../../../examples/strange-orbit-port/course";

/** Drives the wrapper along +x at `speed` with the camera rolled by `roll` radians; returns the uniforms sent last. */
function ride(roll: number, options: { speed?: number; drift?: number; bike?: { right: number; up: number; depth: number } } = {}) {
  const sent = new Map<string, readonly number[]>(), released: string[] = [];
  let x = 0, y = 0;
  const host: ComfortHost = {
    // looking along +x: level right is +z, so rolling the camera's up by `roll` tilts it towards -z
    camera: { presented: () => ({ position: [x, y, 0], target: [x + 10, y, 0], up: [0, Math.cos(roll), -Math.sin(roll)], roll: 0, fov: 64 }) as never },
    post: { addPostPass: (pass) => () => { released.push(pass.name); }, setPassUniform: (_pass, key, value) => { sent.set(key, typeof value === "number" ? [value] : [...value]); } }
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

  it("keeps part of the brightness limit on while riding, through turns and camera cuts, and fades it in and out", () => {
    const sent: number[] = [];
    let yaw = 0, x = 0;
    const comfort = new RolledComfort({
      camera: { presented: () => ({ position: [x, 0, 0], target: [x + 10 * Math.cos(yaw), 0, 10 * Math.sin(yaw)], up: [0, 1, 0], roll: 0, fov: 64 }) as never },
      post: { addPostPass: () => () => undefined, setPassUniform: (_pass, key, value) => { if (key === "u_hold") sent.push(value as number); } }
    });
    const run = (frames: number, riding: boolean): number[] => { sent.length = 0; for (let i = 0; i < frames; i++) comfort.update(1 / 60, 390 / 844, null, riding); return [...sent]; };
    expect(Math.max(...run(30, false))).toBe(0);
    const rise = run(40, true);
    expect(rise.every((v, i) => i === 0 || v - rise[i - 1]! < 0.03)).toBe(true);
    expect(rise.at(-1)).toBe(PHONE_HOLD.share);
    yaw = 2; x = 50; // the jump that empties the shared pass's own memory of the motion
    expect(new Set(run(20, true))).toEqual(new Set([PHONE_HOLD.share]));
    expect(run(40, false).at(-1)).toBe(0);
  });

  it("changes only the brightness limit, only in portrait, alike in both shader languages", () => {
    const passes: AuraCustomPostPass[] = [];
    new RolledComfort({ post: { addPostPass: (pass) => { passes.push(pass); return () => undefined; }, setPassUniform: () => undefined } });
    const mix = passes.at(-1)!, { glsl, wgsl } = mix.fragment;
    expect(glsl).toContain("fade = max(moving, u_hold * narrow * open);");
    expect(wgsl).toContain("fade = max(moving, u_comfort.hold.x * narrow * open);");
    // The smear follows the speed alone, and is the shared one in both shapes.
    for (const source of [glsl, wgsl!]) expect(source).toMatch(/seconds = min\(mix\(0\.100, 0\.020, narrow\) \* moving, mix\(0\.130, 0\.008, narrow\) \/ max\(speed, 0\.001\)\);/);
    expect(Object.keys(mix.uniforms!)).toEqual(["u_move", "u_turn", "u_lens", "u_subject", "u_subjectReach", "u_hold", "u_tight"]);
    expect(/struct Comfort \{([^}]+)\}/.exec(wgsl!)![1]!.match(/\w+(?=:)/g)).toEqual(["header", "travel", "turn", "lens", "subject", "reach", "hold", "tight"]);
    const odd = { ...mix, fragment: { glsl: "void main() {}", wgsl: "x" } };
    expect(holdingPass(odd)).toBe(odd);
  });

  it.skipIf(["glslangValidator", "naga"].some((tool) => spawnSync(tool, ["--version"]).status !== 0))("compiles as GLSL and as WGSL", () => {
    const passes: AuraCustomPostPass[] = [], dir = mkdtempSync(join(tmpdir(), "so-hold-"));
    new RolledComfort({ post: { addPostPass: (pass) => { passes.push(pass); return () => undefined; }, setPassUniform: () => undefined } });
    try {
      const { glsl, wgsl } = passes.at(-1)!.fragment;
      writeFileSync(join(dir, "mix.frag"), customPassFragmentSource(glsl));
      writeFileSync(join(dir, "mix.wgsl"), wgsl!);
      for (const [tool, file] of [["glslangValidator", "mix.frag"], ["naga", "mix.wgsl"]] as const) { const { status, stdout, stderr } = spawnSync(tool, [join(dir, file)], { encoding: "utf8" }); expect(status, stdout + stderr).toBe(0); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("tightens the limit along the start straight only, on every lap, and never in portrait", () => {
    const lap = COURSE_LENGTH;
    expect([-40, 0, 84, lap - 49, lap + 20, 3 * lap - 10].map(onOpeningStraight)).toEqual(Array(6).fill(true));
    expect([86, 400, lap - 51, lap + 90].map(onOpeningStraight)).toEqual(Array(4).fill(false));
    const run = (aspect: number, riding: boolean, opening: boolean): { tight: number[]; hold: number[] } => {
      const tight: number[] = [], hold: number[] = [];
      const comfort = new RolledComfort({
        camera: { presented: () => ({ position: [0, 0, 0], target: [10, 0, 0], up: [0, 1, 0], roll: 0, fov: 64 }) as never },
        post: { addPostPass: () => () => undefined, setPassUniform: (_pass, key, value) => { if (key === "u_tight") tight.push(value as number); if (key === "u_hold") hold.push(value as number); } }
      });
      for (let i = 0; i < 60; i++) comfort.update(1 / 60, aspect, null, riding, opening);
      for (let i = 0; i < 60; i++) comfort.update(1 / 60, aspect, null, riding, false);
      return { tight, hold };
    };
    const { tight } = run(16 / 9, true, true);
    expect(tight.every((v, i) => i === 0 || Math.abs(v - tight[i - 1]!) < 0.05)).toBe(true);
    expect(tight[Math.ceil(OPENING.seconds * 60)]).toBe(1);
    expect(tight.at(-1)).toBe(0);
    for (const [aspect, riding] of [[390 / 844, true], [0.99, true], [16 / 9, false]] as const) expect(Math.max(...run(aspect, riding, true).tight)).toBe(0);
    expect(run(390 / 844, true, true).hold).toEqual(run(390 / 844, true, false).hold);
  });

  it("mixes the tighter limit in where the wide values stood, and nowhere else", () => {
    const passes: AuraCustomPostPass[] = [];
    new RolledComfort({ post: { addPostPass: (pass) => { passes.push(pass); return () => undefined; }, setPassUniform: () => undefined } });
    const { glsl, wgsl } = passes.at(-1)!.fragment;
    for (const [source, uniform] of [[glsl, "u_tight"], [wgsl!, "u_comfort.tight.x"]] as const) {
      expect(source).toContain(`tight = ${uniform} * (1.0 - narrow);`);
      expect(source).toContain("max(phone_fade, 0.600 * tight * open);");
      // The step above, the step below, and the knee twice.
      expect(source.match(/mix\(mix\([\d.]+, [\d.]+, tight\), [\d.]+, narrow\)/g)).toHaveLength(4);
      for (const [wide, tighter, phone] of [["0.110", "0.050", "0.020"], ["0.160", "0.070", "0.030"], ["0.050", "0.015", "0.010"]]) expect(source).toContain(`mix(mix(${wide}, ${tighter}, tight), ${phone}, narrow)`);
    }
  });

  it("releases every pass with the app", () => {
    const { comfort, released } = ride(0);
    comfort.dispose();
    expect(released).toHaveLength(4);
  });
});
