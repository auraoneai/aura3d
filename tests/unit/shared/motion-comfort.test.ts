import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";
import { COMFORT, LONG_SMEAR, MotionComfort, SHORT_SMEAR, SMEAR, STEP_LIMIT, comfortPasses, contrastKept, screenSpeed, type ComfortPose } from "../../../examples/shared/motion-comfort";

/** A camera host the tests drive: a pose, a pass registry and the engine's stage trace. */
function host() {
  let pose: ComfortPose = { position: [0, 2, 6], target: [0, 1, -4], fov: 50 };
  const releases: ReturnType<typeof vi.fn>[] = [], setPassUniform = vi.fn(), stagesRan: string[] = [];
  const app = {
    camera: { presented: () => pose },
    post: { addPostPass: () => { const release = vi.fn(); releases.push(release); return release; }, setPassUniform },
    diagnostics: () => ({ post: { stagesRan } })
  };
  return { app, releases, setPassUniform, stagesRan, move: (next: ComfortPose) => { pose = next; } };
}
const STEP = 1 / 60, HERO = { x: 0, y: 1, z: 0, halfWidth: 0.6, halfHeight: 0.9, halfDepth: 1 };

describe("motion comfort", () => {
  it("leaves a still view and a slow pan sharp, and softens a fast turn and the near view of a run", () => {
    const h = host(), comfort = new MotionComfort(h.app);
    for (let i = 0; i < 30; i++) comfort.update(STEP, 16 / 9, HERO);
    expect(contrastKept(screenSpeed(comfort.uniforms, 0.9, 0.5, 4))).toBe(1);
    // A slow pan (0.3 rad/s) keeps its contrast: the picture must not look soft at normal speed.
    for (let i = 0; i < 60; i++) { const a = i * STEP * 0.3; h.move({ position: [0, 2, 6], target: [Math.sin(a) * 10, 1, 6 - Math.cos(a) * 10], fov: 50 }); comfort.update(STEP, 16 / 9, HERO); }
    expect(contrastKept(screenSpeed(comfort.uniforms, 0.9, 0.5, 4))).toBeGreaterThan(0.9);
    // A fast turn (3 rad/s) fades everything that sweeps.
    for (let i = 0; i < 30; i++) { const a = 0.3 + i * STEP * 3; h.move({ position: [0, 2, 6], target: [Math.sin(a) * 10, 1, 6 - Math.cos(a) * 10], fov: 50 }); comfort.update(STEP, 16 / 9, HERO); }
    expect(contrastKept(screenSpeed(comfort.uniforms, 0.9, 0.5, 4))).toBeCloseTo(COMFORT.keep, 2);
    // A run forward at 9 m/s: the near ground at the frame edge fades, the far view ahead stays sharp.
    const run = host(), ahead = new MotionComfort(run.app);
    for (let i = 0; i < 40; i++) { const z = 6 - i * STEP * 9; run.move({ position: [0, 2, z], target: [0, 1, z - 10], fov: 50 }); ahead.update(STEP, 16 / 9, HERO); }
    expect(contrastKept(screenSpeed(ahead.uniforms, 0.95, 0.1, 2.5))).toBeLessThan(0.5);
    expect(contrastKept(screenSpeed(ahead.uniforms, 0.55, 0.55, 60))).toBe(1);
  });

  it("treats a world that scrolls past a still camera like a camera that runs through it", () => {
    const h = host(), comfort = new MotionComfort(h.app);
    for (let i = 0; i < 40; i++) comfort.update(STEP, 16 / 9, HERO, [0, 0, -9]);
    expect(contrastKept(screenSpeed(comfort.uniforms, 0.95, 0.1, 2.5))).toBeLessThan(0.5);
    expect(contrastKept(screenSpeed(comfort.uniforms, 0.55, 0.55, 60))).toBe(1);
  });

  it("finds the hero on screen, and treats a jump of the camera as a cut", () => {
    const h = host(), comfort = new MotionComfort(h.app);
    comfort.update(STEP, 16 / 9, HERO);
    const [u, v, hw, hh] = comfort.uniforms.subject;
    expect(u).toBeCloseTo(0.5, 2);
    expect(v).toBeGreaterThan(0.4); expect(v).toBeLessThan(0.6);
    expect(hw).toBeGreaterThan(0.02); expect(hh).toBeGreaterThan(0.05);
    expect(comfort.uniforms.subjectReach[0]).toBeCloseTo(6, 0);
    h.move({ position: [40, 2, 6], target: [40, 1, -4], fov: 50 });
    comfort.update(STEP, 16 / 9, HERO);
    expect(Math.hypot(...comfort.uniforms.move, ...comfort.uniforms.turn)).toBe(0);
  });

  it("registers its passes once, writes uniforms by name, reports whether they ran, and releases them once", () => {
    const h = host(), comfort = new MotionComfort(h.app);
    expect(h.releases).toHaveLength(4);
    comfort.update(STEP, 16 / 9, null);
    expect(h.setPassUniform).toHaveBeenCalledWith("motion-comfort", "u_move", expect.any(Array));
    expect(comfort.status()).toBe("skipped");
    h.stagesRan.push("custom:prd03.custom.motion-comfort@before-tonemap"); // the name the engine reports
    expect(comfort.status()).toBe("running");
    const page = globalThis as { __AURA_MOTION_COMFORT__?: () => string };
    expect(page.__AURA_MOTION_COMFORT__?.()).toBe("running");
    comfort.dispose(); comfort.dispose();
    expect(page.__AURA_MOTION_COMFORT__).toBeUndefined();
    for (const release of h.releases) expect(release).toHaveBeenCalledTimes(1);
    expect(comfort.status()).toBe("absent");
    h.setPassUniform.mockClear();
    comfort.update(STEP, 16 / 9, null);
    expect(h.setPassUniform).not.toHaveBeenCalled();
    expect(new MotionComfort({}).status()).toBe("absent");
  });

  const passes = [...comfortPasses(new MotionComfort({}).uniforms), comfortPasses(new MotionComfort({}, { subjects: 2 }).uniforms)[3]!,
    ...[1, 2].map((subjects) => comfortPasses(new MotionComfort({}, { subjects: subjects as 1 | 2 }).uniforms, SHORT_SMEAR)[3]!)];
  it("keeps the WGSL uniform order in step with the GLSL uniforms", () => {
    const mix = passes[3]!;
    expect(Object.keys(mix.uniforms ?? {})).toEqual(["u_move", "u_turn", "u_lens", "u_subject", "u_subjectReach"]);
    expect(mix.fragment.wgsl).toMatch(/header: vec4<f32>, travel: vec4<f32>, turn: vec4<f32>, lens: vec4<f32>, subject: vec4<f32>, reach: vec4<f32>/);
    for (const pass of passes) expect(pass.fragment.wgsl).toContain("fs_main");
  });

  it("keeps two subjects sharp when asked, and accepts one, several or none", () => {
    const h = host(), comfort = new MotionComfort(h.app, { subjects: 2 });
    comfort.update(STEP, 16 / 9, [{ ...HERO, x: -1.5 }, { ...HERO, x: 1.5 }]);
    expect(comfort.uniforms.subject[0]).toBeLessThan(0.45);
    expect(comfort.uniforms.second![0]).toBeGreaterThan(0.55);
    expect(h.setPassUniform).toHaveBeenCalledWith("motion-comfort", "u_second", comfort.uniforms.second);
    comfort.update(STEP, 16 / 9, HERO);
    expect(comfort.uniforms.subject[2]).toBeGreaterThan(0);
    expect(comfort.uniforms.second![2]).toBe(0);
    comfort.update(STEP, 16 / 9, null);
    expect([comfort.uniforms.subject[2], comfort.uniforms.second![2]]).toEqual([0, 0]);
    const plain = host(), one = new MotionComfort(plain.app);
    one.update(STEP, 16 / 9, [HERO, HERO]);
    expect(one.uniforms.second).toBeUndefined();
    expect(plain.setPassUniform.mock.calls.map(([, key]) => key)).toEqual(["u_move", "u_turn", "u_lens", "u_subject", "u_subjectReach"]);
    const mix = passes[4]!;
    expect(Object.keys(mix.uniforms ?? {}).slice(5)).toEqual(["u_second", "u_secondReach"]);
    expect(mix.fragment.wgsl).toMatch(/reach: vec4<f32>, second: vec4<f32>, secondReach: vec4<f32>/);
  });

  it("smears along the motion and takes only brightness, never colour, from the surroundings", () => {
    expect(STEP_LIMIT.dark).toBeGreaterThan(STEP_LIMIT.bright);
    expect(SMEAR.behind).toBeLessThan(0.3);
    for (const { fragment } of passes.slice(3)) for (const source of [fragment.glsl, fragment.wgsl!]) {
      const main = source.slice(source.indexOf(source === fragment.glsl ? "void main" : "fn fs_main"));
      // The wide average reaches the picture through its luminance alone, or everything turns to pale fog.
      expect(main.match(/u_average/g)).toHaveLength(1);
      expect(main).toMatch(/around = dot\(texture\w+\(u_average.*LUMA\)/);
      // A still or slow pixel leaves before anything is read or changed.
      expect(main.search(/fade <= 0\.001/)).toBeLessThan(main.indexOf("for ("));
    }
  });

  it("offers a short smear that starts later, reads less and stays shorter still beside the hero, and leaves the default alone", () => {
    expect(SHORT_SMEAR.smear.seconds).toBeLessThanOrEqual(LONG_SMEAR.smear.seconds * 0.6);
    expect(SHORT_SMEAR.smear.longest).toBeLessThanOrEqual(0.07);
    expect(SHORT_SMEAR.smear.taps).toBeLessThanOrEqual(LONG_SMEAR.smear.taps / 2);
    expect(SHORT_SMEAR.from).toBeGreaterThan(LONG_SMEAR.from);
    expect(contrastKept(0.25, SHORT_SMEAR)).toBe(1);
    expect(contrastKept(0.25)).toBeLessThan(1);
    // Less smear needs a tighter limit, or the flashes come back.
    expect(SHORT_SMEAR.limit.bright).toBeLessThan(LONG_SMEAR.limit.bright / 2);
    const added: { fragment: { glsl: string } }[] = [], app = { post: { addPostPass: (pass: never) => { added.push(pass); return () => undefined; } } };
    new MotionComfort(app, { strength: SHORT_SMEAR }).dispose();
    expect(added[3]!.fragment.glsl).toContain("beside");
    expect(passes[3]!.fragment.glsl).not.toContain("beside");
    expect(passes[3]!.fragment.wgsl).not.toContain("beside");
  });

  it("uses every binding it declares, or WebGPU rejects the pass and the average stays black", () => {
    for (const pass of passes) {
      const wgsl = pass.fragment.wgsl!.replace(/\/\/.*/g, "");
      const declared = [...wgsl.matchAll(/@binding\((\d+)\) var(?:<[^>]*>)?\s+(\w+)/g)];
      expect(declared.map(([, slot]) => Number(slot)), pass.name).toEqual(declared.map((_, i) => i));
      // The code `fs_main` reaches, helpers included: WebGPU only counts what the entry point can run.
      const functions = new Map([...wgsl.matchAll(/fn (\w+)\([\s\S]*?\n?\}(?=\s*(?:\n\n|\n(?:fn|@fragment|\/\/)|$))/g)].map(([code, name]) => [name!, code]));
      const reached = new Set(["fs_main"]);
      for (const name of reached) for (const other of functions.keys()) if (new RegExp(`\\b${other}\\(`).test(functions.get(name)!)) reached.add(other);
      const body = [...reached].map((name) => functions.get(name)).join("\n");
      for (const [, , name] of declared) expect(body, `${pass.name} never uses ${name}`).toMatch(new RegExp(`\\b${name}\\b`));
    }
  });

  it.skipIf(spawnSync("glslangValidator", ["--version"]).status !== 0)("compiles as GLSL ES 3.00", () => {
    const dir = mkdtempSync(join(tmpdir(), "motion-comfort-"));
    try {
      for (const [i, pass] of passes.entries()) {
        writeFileSync(join(dir, `${i}.frag`), customPassFragmentSource(pass.fragment.glsl));
        const { status, stdout } = spawnSync("glslangValidator", [join(dir, `${i}.frag`)], { encoding: "utf8" });
        expect(status, stdout).toBe(0);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it.skipIf(spawnSync("naga", ["--version"]).status !== 0)("validates as WGSL with a fullscreen vertex stage", () => {
    const dir = mkdtempSync(join(tmpdir(), "motion-comfort-wgsl-"));
    try {
      for (const [i, pass] of passes.entries()) {
        const file = join(dir, `${i}.wgsl`);
        writeFileSync(file, `@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> { return vec4<f32>(f32(i), 0.0, 0.0, 1.0); }\n${pass.fragment.wgsl}`);
        const { status, stdout, stderr } = spawnSync("naga", [file], { encoding: "utf8" });
        expect(status, `${pass.name}: ${stdout}${stderr}`).toBe(0);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
