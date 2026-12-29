import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { translatePostFragmentToWgsl } from "../../../packages/rendering/src/post/PostGlslToWgsl";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";
import { EmberbowAutopilot } from "../../../apps/showcase-ramayan/src/autopilot";
import { COMFORT, MotionComfort, ScreenFlashLimiter, comfortPasses, contrastKept, screenSpeed } from "../../../apps/showcase-ramayan/src/motionComfort";
import { EmberbowCameraRig, shownOf } from "../../../apps/showcase-ramayan/src/presentation";
import { EmberbowSim, FIXED_DT, IDLE_INPUT } from "../../../apps/showcase-ramayan/src/sim";

const STILL = [0, 0, 0] as const, ASPECT = 16 / 9;

function game() {
  const sim = new EmberbowSim(20261122), rig = new EmberbowCameraRig(), pilot = new EmberbowAutopilot();
  const releases: ReturnType<typeof vi.fn>[] = [], setPassUniform = vi.fn();
  const comfort = new MotionComfort({ post: { addPostPass: () => { const release = vi.fn(); releases.push(release); return release; }, setPassUniform } });
  rig.snap(sim);
  const step = (play: boolean): void => {
    sim.step(play ? pilot.next(sim) : IDLE_INPUT);
    rig.step(sim, FIXED_DT);
    comfort.update(shownOf(sim, rig.cur), STILL, 0, ASPECT, FIXED_DT);
  };
  return { sim, comfort, releases, setPassUniform, step };
}

/** Projects a world point through the real camera pose, for a check of the closed formula. */
function project(eye: readonly number[], yaw: number, pitch: number, lens: readonly number[], p: readonly number[]): [number, number, number] {
  const d = p.map((v, i) => v - eye[i]!), flat = d[0]! * Math.sin(yaw) + d[2]! * Math.cos(yaw);
  const z = flat * Math.cos(pitch) + d[1]! * Math.sin(pitch);
  const x = d[2]! * Math.sin(yaw) - d[0]! * Math.cos(yaw), y = d[1]! * Math.cos(pitch) - flat * Math.sin(pitch);
  return [0.5 + x / z / lens[0]! / 2, 0.5 + y / z / lens[1]! / 2, z];
}

describe("contrast fades with speed across the screen", () => {
  it("the speed formula matches a projected point under camera travel and turning", () => {
    const lens: [number, number] = [0.87, 0.49], dt = 1e-4, move = [1.5, -0.8, 9], turn = [1.2, -0.4];
    const uniforms = { move, turn, lens, zoom: [0], subject: [0, 0, 0, 0], subjectReach: [1, 1] } as never;
    for (const point of [[-3, 0.4, 6], [2, -1.2, 5], [5, 3, 20]]) {
      const [u0, v0, z0] = project([0, 0, 0], 0, 0, lens, point);
      // Facing +Z, right is -X and a turn to the right lowers the yaw.
      const [u1, v1] = project([-move[0]! * dt, move[1]! * dt, move[2]! * dt], -turn[0]! * dt, turn[1]! * dt, lens, point);
      const measured = Math.hypot((u1 - u0) * lens[0] * 2, (v1 - v0) * lens[1] * 2) / dt / (2 * lens[0]);
      expect(screenSpeed(uniforms, u0, v0, z0)).toBeCloseTo(measured, 2);
    }
  });

  it("leaves a standing view alone and fades near scenery on the run, but not the far view ahead", () => {
    const { sim, comfort, step } = game();
    for (let i = 0; i < 30; i++) step(false);
    expect(contrastKept(screenSpeed(comfort.uniforms, 0.95, 0.5, 6))).toBeGreaterThan(0.99);

    let nearest = 1, ran = false;
    for (let i = 0; i < 60 * 14; i++) {
      step(true);
      if (sim.act !== "valley" || sim.player.speedPlanar < 8) continue;
      ran = true;
      nearest = Math.min(nearest, contrastKept(screenSpeed(comfort.uniforms, 0.9, 0.15, 5)));
    }
    expect(ran).toBe(true);
    expect(nearest).toBeCloseTo(COMFORT.limit / 0.25, 2);
    comfort.uniforms.move.splice(0, 3, 0, 0, 9);
    comfort.uniforms.turn.fill(0);
    expect(contrastKept(screenSpeed(comfort.uniforms, 0.55, 0.55, 60))).toBe(1);
  });

  it("leaves less than a flash of the strongest contrast, and faint texture whole", () => {
    // Compressed value to display luminance, as the filmic curve shows it.
    const shown = (v: number): number => { const x = v / (1 - v); return Math.min(1, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)); };
    for (const [bright, dark] of [[0.62, 0.04], [0.45, 0.04], [0.33, 0.03]] as const) {
      const middle = (bright + dark) / 2, half = (bright - dark) / 2, left = half * contrastKept(COMFORT.full, half);
      expect(shown(bright) - shown(dark)).toBeGreaterThan(0.4);
      expect(shown(middle + left) - shown(middle - left)).toBeLessThan(0.1);
    }
    expect(contrastKept(COMFORT.full, 0.02)).toBe(1);
  });

  it("counts the focus zoom of the bow as motion", () => {
    const { sim, comfort } = game(), rig = new EmberbowCameraRig();
    rig.snap(sim);
    const shown = shownOf(sim, rig.cur);
    comfort.update(shown, STILL, 0, ASPECT, FIXED_DT);
    for (let i = 1; i <= 10; i++) comfort.update(shown, STILL, -i, ASPECT, FIXED_DT);
    expect(screenSpeed(comfort.uniforms, 0.95, 0.5, 60)).toBeGreaterThan(COMFORT.full);
    expect(screenSpeed(comfort.uniforms, 0.5, 0.5, 60)).toBeLessThan(COMFORT.from);
  });

  it("keeps the fade through a shake to and fro and lets it go within two seconds", () => {
    const { sim, comfort } = game(), rig = new EmberbowCameraRig();
    rig.snap(sim);
    const shown = shownOf(sim, rig.cur);
    comfort.update(shown, STILL, 0, ASPECT, FIXED_DT);
    for (let i = 0; i < 20; i++) comfort.update(shown, [i % 2 ? 0.12 : -0.12, 0, 0], 0, ASPECT, FIXED_DT);
    expect(contrastKept(screenSpeed(comfort.uniforms, 0.5, 0.2, 4))).toBeLessThan(0.45);
    for (let i = 0; i < 120; i++) comfort.update(shown, STILL, 0, ASPECT, FIXED_DT);
    expect(contrastKept(screenSpeed(comfort.uniforms, 0.5, 0.2, 4))).toBeGreaterThan(0.9);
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
    expect(Math.hypot(...comfort.uniforms.move, ...comfort.uniforms.turn)).toBe(0);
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
  const passes = comfortPasses(game().comfort.uniforms);
  it("translate to WGSL with the textures they read", () => {
    for (const pass of passes) {
      const { wgsl, textures, uniforms } = translatePostFragmentToWgsl(pass.fragment.glsl);
      expect(wgsl).toContain("fs_main");
      expect(textures.map((t) => t.name)).toEqual(pass.reads ? expect.arrayContaining(["u_color", "u_depthLinear", "u_average"]) : ["u_color"]);
      expect(uniforms.map((u) => u.name).sort()).toEqual(Object.keys(pass.uniforms ?? {}).sort());
    }
  });
  it.skipIf(spawnSync("glslangValidator", ["--version"]).status !== 0)("compile as GLSL ES 3.00", () => {
    const dir = mkdtempSync(join(tmpdir(), "ramayan-comfort-"));
    try {
      for (const [i, pass] of passes.entries()) {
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
