import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createImpactRig } from "@aura3d/engine/game";
import { describe, expect, it } from "vitest";
import { AUTOPLAY_PILOT, Autopilot } from "../../../apps/showcase-shape-shift-sprint/src/autopilot";
import { ChaseCamera, shakeOffset } from "../../../apps/showcase-shape-shift-sprint/src/presentation";
import { IDLE, ShapeShiftSim } from "../../../apps/showcase-shape-shift-sprint/src/sim";
import { SPRINT_SMEAR, sharpSubject } from "../../../apps/showcase-shape-shift-sprint/src/smear";
import { LONG_SMEAR, MotionComfort, comfortPasses, screenSpeed, type ComfortPose, type ComfortStrength, type ComfortUniforms } from "../../../examples/shared/motion-comfort";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";

const smooth = (a: number, b: number, v: number): number => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
/** Spots over the scenery beside the road: across, up, metres away. */
const SPOTS = [0.1, 0.2, 0.3, 0.7, 0.8, 0.9].flatMap((u) => [0.55, 0.65, 0.75].flatMap((v) => [14, 25, 45, 80].map((z) => [u, v, z] as const)));

/** What the pass is sent, frame by frame, in the hands-free run between two moments. */
function record(seed: number, from: number, to: number): ComfortUniforms[] {
  const sim = new ShapeShiftSim(seed), pilot = new Autopilot(AUTOPLAY_PILOT), chase = new ChaseCamera(), rig = createImpactRig({ reducedMotion: false }), out: ComfortUniforms[] = [];
  let pose: ComfortPose = { position: [0, 14, 17], target: [0, 0.55, -10], fov: 55 }, matches = 0;
  const comfort = new MotionComfort({ camera: { presented: () => pose }, post: { addPostPass: () => () => undefined, setPassUniform: () => undefined } }, { strength: SPRINT_SMEAR });
  for (let i = 0; i < 30; i++) { sim.advance(IDLE); chase.step(sim); }
  for (let f = 0; f < to * 60; f++) {
    sim.advance(pilot.next(sim, f)); pilot.observe(sim); chase.step(sim);
    if (sim.o.matches > matches) { matches = sim.o.matches; rig.trigger({ trauma: 0.2, fovKickDeg: 3 }); }
    const kick = rig.step(1 / 60), p = chase.at(1), s = shakeOffset(sim.elapsed, sim.o.shakeTimer), x = s.x + kick.shakeOffset[0], y = s.y + kick.shakeOffset[1];
    pose = { position: [p.x + x, p.y + y, p.z + kick.shakeOffset[2]], target: [p.lookX + x * 0.5, p.lookY + y * 0.25, p.lookZ], fov: 55 + kick.fovDeltaDeg };
    comfort.update(1 / 60, 16 / 9, sharpSubject(sim.player, false), [0, 0, -sim.o.speed]);
    const { move, turn, lens } = comfort.uniforms;
    if (f >= from * 60) out.push({ ...comfort.uniforms, move: [...move], turn: [...turn], lens: [...lens] } as ComfortUniforms);
  }
  comfort.dispose();
  return out;
}

/** The most often the strength at one spot rose or fell by 0.3 or more within a second, wherever between 0 and 1 that was. */
function changes(run: readonly ComfortUniforms[], { from, full }: ComfortStrength): number {
  let most = 0;
  for (const [u, v, z] of SPOTS) {
    const at: number[] = [];
    let low = 1, high = 0, way = 0;
    run.forEach((uniforms, f) => {
      const now = smooth(from, full, screenSpeed(uniforms, u, v, z));
      low = Math.min(low, now); high = Math.max(high, now);
      if (way <= 0 && now - low >= 0.3) { way = 1; high = now; } else if (way >= 0 && high - now >= 0.3) { way = -1; low = now; } else return;
      at.push(f);
      while (at[0]! <= f - 60) at.shift();
      most = Math.max(most, at.length);
    });
  }
  return most;
}

describe("shape shift sprint motion smear", () => {
  it.each([[7, 40, 75], [20261101, 10, 45]] as const)("holds its strength while the camera swings from lane to lane (seed %d)", (seed, from, to) => {
    const run = record(seed, from, to), before = changes(run, LONG_SMEAR), now = changes(run, SPRINT_SMEAR);
    console.log("STRENGTH changes at one spot in a second, seed", seed, "shared", before, "here", now);
    // the control: the shared strength, which the GPU clips caught flickering
    expect(before).toBeGreaterThan(5);
    expect(now).toBeLessThanOrEqual(2);
  });

  it("keeps the shared smear length, passes and reads", () => {
    expect(SPRINT_SMEAR.smear).toEqual(LONG_SMEAR.smear);
    expect(sharpSubject({ x: 1, z: 0, scale: 1 }, false).halfWidth).toBeCloseTo(1.2, 9);
    expect(sharpSubject({ x: 1, z: 0, scale: 1 }, true).halfDepth).toBeGreaterThan(400);
  });

  const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;
  it.skipIf(!has("glslangValidator") || !has("naga"))("compiles as GLSL and as WGSL with a start below zero", () => {
    const uniforms: ComfortUniforms = { move: [0, 0, 0], turn: [0, 0], lens: [1, 1], subject: [0.5, 0.5, 0, 0], subjectReach: [4, 1], second: [0.5, 0.5, 0, 0], secondReach: [4, 1] }, passes = comfortPasses(uniforms, SPRINT_SMEAR), dir = mkdtempSync(join(tmpdir(), "sprint-smear-"));
    try {
      expect(passes).toHaveLength(4);
      const { glsl, wgsl } = passes[3]!.fragment, frag = join(dir, "mix.frag"), twin = join(dir, "mix.wgsl");
      // The first of each pair is the 16:9 value, the second the portrait one.
      for (const source of [glsl, wgsl!]) expect(source).toContain("smoothstep(mix(-1.000, -1.000, narrow), mix(0.500, 0.500, narrow), speed)");
      writeFileSync(frag, customPassFragmentSource(glsl)); writeFileSync(twin, wgsl!);
      for (const [tool, file] of [["glslangValidator", frag], ["naga", twin]] as const) { const r = spawnSync(tool, [file], { encoding: "utf8" }); expect(r.status, r.stdout + r.stderr).toBe(0); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
