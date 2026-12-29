import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AuraCustomPostPass } from "@aura3d/engine";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";
import { groundFrame } from "../../../examples/ninja-runner-port/course";
import { RUN_FADE, RunFade } from "../../../examples/ninja-runner-port/runFade";
import { cameraEye } from "../../../examples/ninja-runner-port/scenery";
import { screenSpeed, type ComfortPose } from "../../../examples/shared/motion-comfort";

const STEP = 1 / 60;

/** The chase camera over the street at a steady speed. */
function run(speed: number) {
  let pose: ComfortPose = { position: [0, 0, 0], target: [0, 0, -1], fov: 57 }, s = 60;
  const passes: AuraCustomPostPass[] = [], releases: ReturnType<typeof vi.fn>[] = [], setPassUniform = vi.fn();
  const fade = new RunFade({
    camera: { presented: () => pose },
    post: { addPostPass: (pass) => { passes.push(pass); const release = vi.fn(); releases.push(release); return release; }, setPassUniform }
  });
  const frame = (clones: boolean): void => {
    s += speed * STEP;
    const eye = cameraEye(s, 0), look = groundFrame(s + 12, 0, 1.6), body = groundFrame(s, 0, 0.95);
    pose = { position: [eye.x, eye.y, eye.z], target: [look.x, look.y, look.z], fov: 57 };
    fade.update(STEP, 16 / 9, { x: body.x, y: body.y, z: body.z, halfWidth: 0.65, halfHeight: 1.15, halfDepth: 0.6 }, clones ? [groundFrame(s - 1.05, -2.05, 0.9), groundFrame(s - 1.05, 2.05, 0.9), null] : [null, null, null]);
  };
  for (let i = 0; i < 60; i++) frame(true);
  return { fade, passes, releases, setPassUniform, frame };
}

/** Compressed value to display brightness: AgX and the game's contrast. */
function shown(v: number): number {
  const x = Math.min(1, Math.max(0, (Math.log2(Math.max(v / (1 - v), 1e-10)) + 12.47393) / 16.499999));
  const y = 15.5 * x ** 6 - 40.14 * x ** 5 + 31.96 * x ** 4 - 6.868 * x ** 3 + 0.4298 * x * x + 0.1191 * x - 0.00232;
  return Math.min(1, Math.max(0, (Math.max(0, y) - 0.5) * 1.26 + 0.5)) ** 2.2;
}

describe("shadowstep motion fade", () => {
  it("fades the street under the camera fully and leaves the view ahead and a still view sharp", () => {
    const { uniforms } = run(25).fade;
    for (const [v, depth] of [[0.03, 5.5], [0.1, 6.3], [0.18, 7.5], [0.26, 9.3]] as const) expect(screenSpeed(uniforms, 0.5, v, depth)).toBeGreaterThan(RUN_FADE.full);
    expect(screenSpeed(uniforms, 0.95, 0.55, 9)).toBeGreaterThan(RUN_FADE.full);
    expect(screenSpeed(uniforms, 0.55, 0.56, 70)).toBeLessThan(RUN_FADE.from);
    expect(screenSpeed(run(0).fade.uniforms, 0.5, 0.1, 6)).toBeLessThan(0.01);
  });

  it("leaves less than a flash at any brightness", () => {
    for (let average = 0.04; average < 0.5; average += 0.02) expect(shown(average + RUN_FADE.limit) - shown(average - RUN_FADE.limit)).toBeLessThan(0.1);
  });

  it("keeps the runner and the shadow clones out of it, and drops a clone that is gone", () => {
    const { fade, frame, setPassUniform } = run(25), [left, right, none] = fade.clones;
    expect(fade.uniforms.subject[0]).toBeCloseTo(0.5, 1);
    expect(left![0]).toBeLessThan(0.45);
    expect(right![0]).toBeGreaterThan(0.55);
    for (const clone of [left!, right!]) {
      expect(clone[1]).toBeGreaterThan(0.1); expect(clone[1]).toBeLessThan(0.5);
      expect(clone[2]).toBeGreaterThan(0.02); expect(clone[2]).toBeLessThan(0.12);
      expect(clone[3]).toBeGreaterThan(4); expect(clone[3]).toBeLessThan(7);
    }
    expect(none![2]).toBe(0);
    expect(setPassUniform).toHaveBeenCalledWith("motion-comfort", "u_clone0", left);
    frame(false);
    expect(fade.clones.map((c) => c[2])).toEqual([0, 0, 0]);
  });

  it("adds its passes once and releases them", () => {
    const { fade, passes, releases } = run(25);
    expect(passes).toHaveLength(4);
    expect(passes.filter((p) => p.name === "motion-comfort")).toHaveLength(1);
    fade.dispose();
    for (const release of releases) expect(release).toHaveBeenCalledTimes(1);
  });

  it("uses every WGSL binding it declares, and declares its uniforms in the order they are packed", () => {
    for (const pass of run(25).passes) {
      const wgsl = pass.fragment.wgsl!, bindings = [...wgsl.matchAll(/@binding\(\d+\) var(?:<uniform>)? (\w+)/g)].map((m) => m[1]!);
      expect(bindings.length).toBeGreaterThanOrEqual(3);
      for (const name of bindings) expect(wgsl.match(new RegExp(`\\b${name}\\b`, "g"))!.length, `${pass.name} ${name}`).toBeGreaterThan(1);
    }
    const mix = run(25).passes.at(-1)!, fields = /struct RunFade \{([^}]+)\}/.exec(mix.fragment.wgsl!)![1]!.split(",").map((f) => f.split(":")[0]!.trim()).filter(Boolean);
    expect(fields).toEqual(["header", "travel", "turn", "lens", "subject", "reach", "clone0", "clone1", "clone2"]);
    expect(Object.keys(mix.uniforms!)).toEqual(["u_move", "u_turn", "u_lens", "u_subject", "u_subjectReach", "u_clone0", "u_clone1", "u_clone2"]);
    expect(Object.keys(mix.reads!)).toEqual(["u_average"]);
  });

  it.skipIf(spawnSync("glslangValidator", ["--version"]).status !== 0)("compiles as GLSL ES 3.00", () => {
    const dir = mkdtempSync(join(tmpdir(), "run-fade-"));
    try {
      writeFileSync(join(dir, "mix.frag"), customPassFragmentSource(run(25).passes.at(-1)!.fragment.glsl));
      const { status, stdout } = spawnSync("glslangValidator", [join(dir, "mix.frag")], { encoding: "utf8" });
      expect(status, stdout).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
