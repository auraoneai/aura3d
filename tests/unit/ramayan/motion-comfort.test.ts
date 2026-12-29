import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";
import { EmberbowAutopilot } from "../../../apps/showcase-ramayan/src/autopilot";
import { CHASE_SMEAR, ChaseComfort, PAN_LIMIT, ScreenFlashLimiter, steadyMixPass, steadySpeed } from "../../../apps/showcase-ramayan/src/motionComfort";
import { comfortPasses, contrastKept as keptAt } from "../../../examples/shared/motion-comfort";
import { EmberbowCameraRig, shownOf } from "../../../apps/showcase-ramayan/src/presentation";
import { EmberbowSim, FIXED_DT, IDLE_INPUT } from "../../../apps/showcase-ramayan/src/sim";
import type { AuraCustomPostPass } from "@aura3d/engine";
import { createImpactRig } from "@aura3d/engine/game";

const STILL = [0, 0, 0] as const, ASPECT = 16 / 9;
const contrastKept = (speed: number): number => keptAt(speed, CHASE_SMEAR);

function game() {
  const sim = new EmberbowSim(20261122), rig = new EmberbowCameraRig(), pilot = new EmberbowAutopilot();
  const releases: ReturnType<typeof vi.fn>[] = [], passes: AuraCustomPostPass[] = [], setPassUniform = vi.fn();
  const comfort = new ChaseComfort({ post: { addPostPass: (pass) => { passes.push(pass); const release = vi.fn(); releases.push(release); return release; }, setPassUniform } });
  rig.snap(sim);
  const step = (play: boolean): void => {
    sim.step(play ? pilot.next(sim) : IDLE_INPUT);
    rig.step(sim, FIXED_DT);
    comfort.update(shownOf(sim, rig.cur), STILL, 0, ASPECT, FIXED_DT);
  };
  return { sim, comfort, passes, releases, setPassUniform, step };
}

describe("scenery smears with its speed across the screen", () => {
  it("leaves a standing view alone and fades near scenery on the run, but not the far view ahead", () => {
    const { sim, comfort, step } = game();
    for (let i = 0; i < 30; i++) step(false);
    expect(contrastKept(steadySpeed(comfort.bound, comfort.uniforms.lens, 0.95, 0.5, 6))).toBeGreaterThan(0.99);

    let nearest = 1, ran = false;
    for (let i = 0; i < 60 * 14; i++) {
      step(true);
      if (sim.act !== "valley" || sim.player.speedPlanar < 8) continue;
      ran = true;
      nearest = Math.min(nearest, contrastKept(steadySpeed(comfort.bound, comfort.uniforms.lens, 0.9, 0.15, 5)));
    }
    expect(ran).toBe(true);
    expect(nearest).toBeCloseTo(0.3, 2);
    comfort.bound.splice(0, 3, 9, 0, 0);
    expect(contrastKept(steadySpeed(comfort.bound, comfort.uniforms.lens, 0.55, 0.55, 60))).toBe(1);
  });

  it("counts the focus zoom of the bow as motion", () => {
    const { sim, comfort } = game(), rig = new EmberbowCameraRig();
    rig.snap(sim);
    const shown = shownOf(sim, rig.cur);
    comfort.update(shown, STILL, 0, ASPECT, FIXED_DT);
    for (let i = 1; i <= 10; i++) comfort.update(shown, STILL, -i, ASPECT, FIXED_DT);
    expect(contrastKept(steadySpeed(comfort.bound, comfort.uniforms.lens, 0.95, 0.5, 60))).toBeLessThan(0.4);
  });

  it("does not switch on and off while blasts shake and kick the camera at the thorn gate", () => {
    const sim = new EmberbowSim(7), rig = new EmberbowCameraRig(), pilot = new EmberbowAutopilot(), impact = createImpactRig({ reducedMotion: false }), comfort = new ChaseComfort({ post: { addPostPass: () => () => undefined, setPassUniform: () => undefined } });
    rig.snap(sim);
    const kept: number[][] = [[], [], []];
    let blasts = 0;
    for (let i = 0; i < 60 * 40; i++) {
      const events = sim.step(pilot.next(sim));
      rig.step(sim, FIXED_DT);
      if (sim.act !== "valley") break;
      for (const { kind } of events) if (kind === "fireBlast" || kind === "thornBurn") { impact.trigger({ freezeSeconds: 0.04, trauma: 0.45, fovKickDeg: 3.5 }); blasts++; }
      const { shakeOffset, fovDeltaDeg } = impact.step(FIXED_DT);
      comfort.update(shownOf(sim, rig.cur), shakeOffset, fovDeltaDeg, ASPECT, FIXED_DT);
      if (blasts > 0) [[0.47, 0.6, 14], [0.7, 0.55, 20], [0.3, 0.3, 8]].forEach(([u, v, z], k) => kept[k]!.push(contrastKept(steadySpeed(comfort.bound, comfort.uniforms.lens, u!, v!, z!))));
    }
    expect(blasts).toBeGreaterThanOrEqual(3);
    for (const series of kept) {
      expect(series.length).toBeGreaterThan(60);
      let turns = 0, way = 0, low = series[0]!, high = low;
      for (const k of series) {
        low = Math.min(low, k); high = Math.max(high, k);
        if (way <= 0 && k - low > 0.25) { way = 1; turns++; low = high = k; }
        else if (way >= 0 && high - k > 0.25) { way = -1; turns++; low = high = k; }
      }
      expect(turns).toBeLessThanOrEqual(2);
    }
  });

  it("keeps the fade through a shake to and fro and lets it go within four seconds", () => {
    const { sim, comfort } = game(), rig = new EmberbowCameraRig();
    rig.snap(sim);
    const shown = shownOf(sim, rig.cur);
    comfort.update(shown, STILL, 0, ASPECT, FIXED_DT);
    for (let i = 0; i < 20; i++) comfort.update(shown, [i % 2 ? 0.12 : -0.12, 0, 0], 0, ASPECT, FIXED_DT);
    expect(contrastKept(steadySpeed(comfort.bound, comfort.uniforms.lens, 0.5, 0.2, 4))).toBeLessThan(0.45);
    for (let i = 0; i < 240; i++) comfort.update(shown, STILL, 0, ASPECT, FIXED_DT);
    expect(contrastKept(steadySpeed(comfort.bound, comfort.uniforms.lens, 0.5, 0.2, 4))).toBeGreaterThan(0.9);
  });

  it("never flips a place between sharp and smeared three times a second, on an uneven frame clock, in any act on foot", () => {
    const sim = new EmberbowSim(7), rig = new EmberbowCameraRig(), pilot = new EmberbowAutopilot(), { comfort } = game();
    rig.snap(sim);
    const places = [0.1, 0.3, 0.7, 0.9].flatMap((u) => [[u, 0.12, 5], [u, 0.35, 9], [u, 0.6, 14], [u, 0.8, 20]] as const), last = places.map(() => ({ way: 0, low: 1, high: 1, turns: [] as number[] }));
    let act = sim.act, worst = 0;
    for (let n = 0, t = 0, owed = 0; sim.act !== "flight" && t < 60; n++) {
      const dt = [1, 2, 2, 1, 3][n % 5]! / 60;
      t += dt;
      for (owed += dt; owed >= FIXED_DT - 1e-9; owed -= FIXED_DT) { sim.step(pilot.next(sim)); rig.step(sim, FIXED_DT); }
      if (sim.act !== act) { act = sim.act; rig.snap(sim); }
      comfort.update(shownOf(sim, rig.cur), STILL, 0, ASPECT, dt);
      places.forEach(([u, v, z], k) => {
        const kept = contrastKept(steadySpeed(comfort.bound, comfort.uniforms.lens, u, v, z)), s = last[k]!;
        s.low = Math.min(s.low, kept); s.high = Math.max(s.high, kept);
        const up = s.way <= 0 && kept - s.low > 0.25, down = s.way >= 0 && s.high - kept > 0.25;
        if (!up && !down) return;
        s.way = up ? 1 : -1; s.low = s.high = kept;
        s.turns = [...s.turns.filter((at) => at > t - 1), t];
        worst = Math.max(worst, s.turns.length);
      });
    }
    // Two turns are one flash.
    expect(worst).toBeLessThanOrEqual(4);
  });

  it("holds the row limit through the hard turns of a real valley run, and lets go in level running", () => {
    const sim = new EmberbowSim(7), rig = new EmberbowCameraRig(), pilot = new EmberbowAutopilot(), { comfort } = game();
    rig.snap(sim);
    let turning = 0, level = 0, longest = 0, run = 0;
    for (let i = 0; i < 60 * 33 && sim.act === "valley"; i++) {
      sim.step(pilot.next(sim)); rig.step(sim, FIXED_DT);
      comfort.update(shownOf(sim, rig.cur), STILL, 0, ASPECT, FIXED_DT);
      if (comfort.pan >= PAN_LIMIT.full) { turning++; run++; longest = Math.max(longest, run); } else run = 0;
      if (comfort.pan < PAN_LIMIT.from) level++;
    }
    expect(turning).toBeGreaterThan(20);
    expect(level / (60 * 33)).toBeGreaterThan(0.8);
    expect(longest / 60).toBeLessThan(1.5);
  });

  it("follows the hero and treats another act as a cut", () => {
    const { sim, comfort, step } = game();
    for (let i = 0; i < 200; i++) step(true);
    const { subject, subjectReach } = comfort.uniforms;
    expect(subject[0]).toBeGreaterThan(0.3); expect(subject[0]).toBeLessThan(0.7);
    expect(subjectReach[0]).toBeGreaterThan(2); expect(subjectReach[0]).toBeLessThan(6);
    sim.loadAct("forest", true);
    const rig = new EmberbowCameraRig();
    rig.snap(sim);
    comfort.update(shownOf(sim, rig.cur), STILL, 0, ASPECT, FIXED_DT);
    expect(Math.hypot(...comfort.bound)).toBe(0);
  });

  it("registers its passes once and releases them", () => {
    const { comfort, releases, setPassUniform, step } = game();
    expect(releases).toHaveLength(4);
    step(true);
    expect(setPassUniform).toHaveBeenCalled();
    comfort.dispose();
    comfort.dispose();
    for (const release of releases) expect(release).toHaveBeenCalledTimes(1);
    setPassUniform.mockClear();
    step(true);
    expect(setPassUniform).not.toHaveBeenCalled();
  });
});

describe("comfort shaders", () => {
  it("still find their places in the shared pass, and bind what they declare", () => {
    const mix = game().passes.at(-1)!, { glsl, wgsl } = mix.fragment;
    for (const source of [glsl, wgsl!]) { expect(source).toMatch(/smoothstep\(mix\([^)]+, narrow\), mix\([^)]+, narrow\), steady\)/); expect(source).toContain("max(speed, 0.001)"); }
    for (const source of [glsl, wgsl!]) { expect(source).toMatch(/row \* 0\.2, pan\)/); expect(source).toContain(`, ${PAN_LIMIT.most.toFixed(3)}, pan)`); expect(source).toContain("8.000, pan)"); }
    expect(Object.keys(mix.uniforms!)).toEqual(["u_move", "u_turn", "u_lens", "u_subject", "u_subjectReach", "u_bound", "u_pan"]);
    expect(/struct Comfort \{([^}]+)\}/.exec(wgsl!)![1]!.match(/\w+(?=:)/g)).toEqual(["header", "travel", "turn", "lens", "subject", "reach", "bound", "pan"]);
    const other = { ...comfortPasses(game().comfort.uniforms).at(-1)!, fragment: { glsl: "void main() {}", wgsl: "x" } };
    expect(steadyMixPass(other)).toBe(other);
  });

  it("gives the hero part of the brightness limit in a portrait frame, and never the smear", () => {
    const { glsl, wgsl } = game().passes.at(-1)!.fragment;
    for (const source of [glsl, wgsl!]) {
      expect(source).toMatch(/fade = smoothstep\(.+, steady\) \* \(1\.0 - sharpAt\(\w+, z\) \* mix\(1\.0, 0\.400, narrow\)\);/);
      expect(source).toMatch(/econds = min\(.+ \/ max\(speed, 0\.001\)\) \* mix\(1\.0, 1\.0 - sharp, narrow\);/);
      expect(source.indexOf(" sharp = sharpAt(")).toBeLessThan(source.indexOf("1.0 - sharp, narrow"));
    }
  });

  it.skipIf(spawnSync("glslangValidator", ["--version"]).status !== 0)("compile as GLSL ES 3.00 at this game's strength, with a WGSL twin each", () => {
    const { passes } = game(), dir = mkdtempSync(join(tmpdir(), "ramayan-comfort-"));
    try {
      for (const [i, pass] of passes.entries()) {
        expect(pass.fragment.wgsl).toContain("fs_main");
        writeFileSync(join(dir, `${i}.frag`), customPassFragmentSource(pass.fragment.glsl));
        const { status, stdout } = spawnSync("glslangValidator", [join(dir, `${i}.frag`)], { encoding: "utf8" });
        expect(status, stdout).toBe(0);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("full-screen flashes", () => {
  it("stay under three a second and under the brightness step that counts as a flash", () => {
    const drawn: number[] = [], limiter = new ScreenFlashLimiter((_, strength) => drawn.push(strength));
    for (let t = 0; t < 10; t += 0.05) limiter.flash("#ffffff", 0.32, t);
    expect(drawn.length).toBeLessThanOrEqual(21);
    const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    // The layer blends with "screen", strongest on white.
    for (let base = 0; base <= 1; base += 0.05) expect(linear(base + (1 - base) * Math.max(...drawn)) - linear(base)).toBeLessThan(0.1);
  });
});
