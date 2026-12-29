import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AuraCustomPostPass } from "@aura3d/engine";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";
import { groundFrame } from "../../../examples/ninja-runner-port/course";
import { RUN_SMEAR, RunFade } from "../../../examples/ninja-runner-port/runFade";
import { PUDDLES, puddleInView } from "../../../examples/ninja-runner-port/streetFx";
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
  const frame = (clones: boolean, shake = 0): void => {
    s += speed * STEP;
    const eye = cameraEye(s, 0), look = groundFrame(s + 12, 0, 1.6), body = groundFrame(s, 0, 0.95);
    pose = { position: [eye.x + shake, eye.y + shake, eye.z], target: [look.x + shake, look.y + shake, look.z], fov: 57 };
    fade.update(STEP, 16 / 9, { x: body.x, y: body.y, z: body.z, halfWidth: 0.65, halfHeight: 1.15, halfDepth: 0.6 }, clones ? [groundFrame(s - 1.05, -2.05, 0.9), groundFrame(s - 1.05, 2.05, 0.9), null] : [null, null, null]);
  };
  for (let i = 0; i < 60; i++) frame(true);
  return { fade, passes, releases, setPassUniform, frame };
}

describe("shadowstep motion fade", () => {
  it("fades the street under the camera fully and leaves the view ahead and a still view sharp", () => {
    const { uniforms } = run(25).fade;
    for (const [v, depth] of [[0.03, 5.5], [0.1, 6.3], [0.18, 7.5], [0.26, 9.3]] as const) expect(screenSpeed(uniforms, 0.5, v, depth)).toBeGreaterThan(RUN_SMEAR.full);
    expect(screenSpeed(uniforms, 0.95, 0.55, 9)).toBeGreaterThan(RUN_SMEAR.full);
    expect(screenSpeed(uniforms, 0.55, 0.56, 70)).toBeLessThan(RUN_SMEAR.from);
    expect(screenSpeed(run(0).fade.uniforms, 0.5, 0.1, 6)).toBeLessThan(0.01);
  });

  it("leaves less than a flash between the brightest and the darkest detail, and never smears more than 3.5% of the view", () => {
    // Compressed value to display brightness: AgX and the game's contrast.
    const shown = (v: number): number => {
      const x = Math.min(1, Math.max(0, (Math.log2(Math.max(v / (1 - v), 1e-10)) + 12.47393) / 16.499999));
      const y = 15.5 * x ** 6 - 40.14 * x ** 5 + 31.96 * x ** 4 - 6.868 * x ** 3 + 0.4298 * x * x + 0.1191 * x - 0.00232;
      return Math.min(1, Math.max(0, (Math.max(0, y) - 0.5) * 1.26 + 0.5)) ** 2.2;
    };
    const { bright, dark } = RUN_SMEAR.limit;
    for (let around = 0.05; around < 0.45; around += 0.005) expect(shown(around + bright) - shown(Math.max(0.001, around - dark))).toBeLessThan(0.1);
    expect(RUN_SMEAR.smear.longest).toBeLessThanOrEqual(0.035);
  });

  it("does not switch on and off while a hit shakes the camera", () => {
    const { fade, frame } = run(25);
    let turns = 0, way = 0, low = screenSpeed(fade.uniforms, 0.9, 0.55, 12), high = low;
    for (let i = 0; i < 90; i++) {
      frame(true, 0.12 * Math.exp(-i / 25) * Math.sin(i * 2.4));
      const speed = Math.min(RUN_SMEAR.full, Math.max(RUN_SMEAR.from, screenSpeed(fade.uniforms, 0.9, 0.55, 12)));
      low = Math.min(low, speed); high = Math.max(high, speed);
      const step = (RUN_SMEAR.full - RUN_SMEAR.from) * 0.4;
      if (way <= 0 && speed - low > step) { way = 1; turns++; low = high = speed; } else if (way >= 0 && high - speed > step) { way = -1; turns++; low = high = speed; }
    }
    expect(turns).toBeLessThanOrEqual(2);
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

  it("covers the nearest puddle and no dry street, and keeps it until it has left the view", () => {
    const p = PUDDLES[5]!, pass = vi.fn();
    let pose: ComfortPose = { position: [0, 0, 0], target: [0, 0, -1], fov: 57 };
    const fade = new RunFade({ camera: { presented: () => pose }, post: { addPostPass: () => () => undefined, setPassUniform: pass } });
    // Further back than this the puddle before it is still on the screen.
    for (const back of [8, 5, 1, -1]) {
      const s = p.s - back, eye = cameraEye(s, 0), look = groundFrame(s + 12, 0, 1.6), body = groundFrame(s, 0, 0.95), spot = puddleInView(s, eye)!;
      pose = { position: [eye.x, eye.y, eye.z], target: [look.x, look.y, look.z], fov: 57 };
      fade.update(STEP, 16 / 9, { x: body.x, y: body.y, z: body.z, halfWidth: 0.65, halfHeight: 1.15, halfDepth: 0.6 }, [null, null, null], spot);
      expect(Math.hypot(spot.x - groundFrame(p.s, p.lat).x, spot.z - groundFrame(p.s, p.lat).z)).toBeLessThan(1e-6);
      // The shader's own test, on street points put into camera space the long way round.
      const f = [look.x - eye.x, look.y - eye.y, look.z - eye.z], n = Math.hypot(...f), [fx, fy, fz] = f.map((v) => v / n) as [number, number, number], flat = Math.hypot(fx, fz);
      const [middle, along, across] = fade.puddle, dot = (a: readonly number[], b: readonly number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
      const reach = (ds: number, dl: number): number => {
        const at = groundFrame(p.s + ds * p.along, p.lat + dl * p.across), d = [at.x - eye.x, at.y - eye.y, at.z - eye.z];
        const seen = [(d[0]! * -fz + d[2]! * fx) / flat, (-d[0]! * fy * fx - d[2]! * fy * fz) / flat + d[1]! * flat, dot(d, [fx, fy, fz])].map((v, k) => v - middle[k]!);
        return Math.hypot(dot(seen, along), dot(seen, across));
      };
      expect(middle[2]).toBeGreaterThan(0);
      for (const [a, b] of [[0, 0], [1.1, 0], [-1.1, 0], [0, 1.1], [0, -1.1]] as const) expect(reach(a, b)).toBeLessThan(0.9);
      for (const [a, b] of [[1.45, 0], [-1.45, 0], [0, 1.45], [0, -1.45]] as const) expect(reach(a, b)).toBeGreaterThan(1);
    }
    expect(pass).toHaveBeenCalledWith("motion-comfort", "u_puddle", fade.puddle[0]);
    fade.update(STEP, 16 / 9, { x: 0, y: 0, z: -5, halfWidth: 0.65, halfHeight: 1.15, halfDepth: 0.6 }, [null, null, null]);
    expect(fade.puddle[0][2]).toBe(0);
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
    expect(fields).toEqual(["header", "travel", "turn", "lens", "subject", "reach", "clone0", "clone1", "clone2", "puddle", "along", "across"]);
    expect(Object.keys(mix.uniforms!)).toEqual(["u_move", "u_turn", "u_lens", "u_subject", "u_subjectReach", "u_clone0", "u_clone1", "u_clone2", "u_puddle", "u_puddleAlong", "u_puddleAcross"]);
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
