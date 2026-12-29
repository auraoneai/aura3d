import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AuraCustomPostPass } from "@aura3d/engine";
import { screenSpeed, type ComfortPose } from "../../../../examples/shared/motion-comfort";
import { FLIGHT_DT } from "../../src/gameplay/flight";
import { PatrolSortie } from "../../src/gameplay/sortie";
import { createPatrolRig, patrolPoseFor } from "../../src/scene";
import { TURN_SMEAR, TurnComfort } from "../../src/turnComfort";
import { CLIFF_BEDDING, ISLAND_GROUND_PALETTE, islandGroundMaterial } from "../../src/world-materials";

const STEP = 1 / 60, ASPECT = 16 / 9;
type Point = [number, number, number];

function stage() {
  const at = { pose: { position: [0, 20, 0], target: [0, 20, 10], fov: 65 } as ComfortPose }, passes: AuraCustomPostPass[] = [], releases: ReturnType<typeof vi.fn>[] = [], setPassUniform = vi.fn();
  const comfort = new TurnComfort({ camera: { presented: () => at.pose }, post: { addPostPass: (pass) => { passes.push(pass); const release = vi.fn(); releases.push(release); return release; }, setPassUniform } });
  return { at, comfort, passes, releases, setPassUniform };
}

describe("patrol wing cliffs", () => {
  it("bed their rock without near-black cracks, alike in both shader languages", () => {
    const linear = (code: number): number => { const c = code / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const luma = (hex: string): number => [0.2126, 0.7152, 0.0722].reduce((sum, w, i) => sum + w * linear(parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16)), 0);
    const { base, wide, fine, crack, face } = CLIFF_BEDDING, light = luma(ISLAND_GROUND_PALETTE.rock) * 1.09, dark = luma(ISLAND_GROUND_PALETTE.rockDark), rock = (share: number): number => dark + (light - dark) * share;
    expect((rock(base + wide + fine) * face) / (rock(base) * crack)).toBeLessThan(2.6);
    const { glsl, wgsl } = (islandGroundMaterial() as unknown as { custom: { glsl: { fragment: string }; wgsl?: { fragment: string } } }).custom;
    for (const source of [glsl.fragment, wgsl!.fragment]) {
      expect(source).not.toMatch(/CLIFF_|TERRAIN_BUMP_/);
      expect(source).toContain(`mix(${crack.toFixed(2)}, ${face.toFixed(2)}, crevice)`);
      expect(source).toContain(`${base.toFixed(2)} + ${wide.toFixed(2)} * bandA + ${fine.toFixed(2)} * bandB`);
    }
  });
});

describe("patrol wing turn comfort", () => {
  it("smears the whole horizon in the hard turns of a real patrol, and leaves level flight sharp", async () => {
    const sortie = await PatrolSortie.createAsync(1), { at, comfort } = stage();
    const state = { position: [...sortie.flight.position] as Point, forward: [...sortie.flight.forward] as Point, up: [...sortie.flight.up] as Point };
    const rig = createPatrolRig(state), every = Math.round(STEP / FLIGHT_DT);
    let turning = 0, level = 0;
    for (let i = 0, last = [0, 0, 1], steady = 0; i < 7200 && sortie.active; i++) {
      sortie.step({} as never, false, true);
      state.position = [...sortie.flight.position]; state.forward = [...sortie.flight.forward]; state.up = [...sortie.flight.up];
      const pose = rig.update!({ dt: FLIGHT_DT } as never);
      if (i % every) continue;
      at.pose = pose as unknown as ComfortPose;
      comfort.update(every * FLIGHT_DT, ASPECT, state.position, sortie.swarm.liveDrones());
      const way = [0, 1, 2].map((k) => pose.target[k]! - pose.position[k]!), length = Math.hypot(...way), cos = way.reduce((sum, v, k) => sum + (v / length) * last[k]!, 0);
      const rate = Math.acos(Math.min(1, cos)) / (every * FLIGHT_DT);
      last = way.map((v) => v / length);
      if (i === 0) continue;
      steady = rate < 0.1 ? steady + 1 : 0;
      const ahead = [0.1, 0.5, 0.9].map((u) => screenSpeed(comfort.uniforms, u, 0.5, 300));
      if (rate > 2) { turning++; expect(Math.min(...ahead)).toBeGreaterThan(TURN_SMEAR.full); }
      if (steady > 60) { level++; expect(Math.max(...ahead)).toBeLessThan(TURN_SMEAR.from); }
    }
    expect(turning).toBeGreaterThan(60);
    expect(level).toBeGreaterThan(600);
  });

  it("keeps the plane and the nearest drone sharp, and no drone when none is up", () => {
    const { at, comfort } = stage(), plane: Point = [0, 20, 0];
    at.pose = patrolPoseFor({ position: plane, forward: [0, 0, 1], up: [0, 1, 0] }) as unknown as ComfortPose;
    comfort.update(STEP, ASPECT, plane, [{ position: [3, 20, 30] }, { position: [-2, 19, 8] }]);
    const { subject, second, secondReach } = comfort.uniforms;
    expect(Math.abs(subject[0] - 0.5)).toBeLessThan(0.02);
    expect(subject[2]).toBeGreaterThan(0.05);
    expect(secondReach![0]).toBeGreaterThan(12); expect(secondReach![0]).toBeLessThan(16);
    comfort.update(STEP, ASPECT, plane, []);
    expect(second![2]).toBe(0);
  });

  it("clears when the game is paused in a turn, adds its passes once and releases them", () => {
    const { at, comfort, passes, releases } = stage();
    for (let i = 0; i < 30; i++) { const a = i * STEP * 3; at.pose = { position: [0, 20, 0], target: [Math.sin(a) * 10, 20, Math.cos(a) * 10], fov: 65 }; comfort.update(STEP, ASPECT, [0, 18, 6], []); }
    expect(screenSpeed(comfort.uniforms, 0.5, 0.5, 100)).toBeGreaterThan(TURN_SMEAR.full);
    for (let i = 0; i < 45; i++) comfort.update(STEP, ASPECT, [0, 18, 6], []);
    expect(screenSpeed(comfort.uniforms, 0.5, 0.5, 100)).toBeLessThan(TURN_SMEAR.from);
    expect(passes).toHaveLength(4);
    comfort.dispose();
    for (const release of releases) expect(release).toHaveBeenCalledTimes(1);
  });

  it.skipIf(spawnSync("glslangValidator", ["--version"]).status !== 0)("compiles at this strength, with a WGSL twin that uses every binding", async () => {
    const { customPassFragmentSource } = await import("../../../../packages/rendering/src/post/v2Stages");
    const dir = mkdtempSync(join(tmpdir(), "patrol-comfort-"));
    try {
      for (const [i, { name, fragment }] of stage().passes.entries()) {
        for (const [, binding] of fragment.wgsl!.matchAll(/@binding\(\d+\) var(?:<uniform>)? (\w+)/g)) expect(fragment.wgsl!.split(binding!).length, `${name} ${binding}`).toBeGreaterThan(2);
        writeFileSync(join(dir, `${i}.frag`), customPassFragmentSource(fragment.glsl));
        const { status, stdout } = spawnSync("glslangValidator", [join(dir, `${i}.frag`)], { encoding: "utf8" });
        expect(status, stdout).toBe(0);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
