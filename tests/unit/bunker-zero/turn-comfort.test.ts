import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AuraCustomPostPass } from "@aura3d/engine";
import { screenSpeed } from "../../../examples/shared/motion-comfort";
import { customPassFragmentSource } from "../../../packages/rendering/src/post/v2Stages";
import { TURN_CAP, TURN_SMEAR, TurnComfort, capAmount, capped } from "../../../apps/showcase-bunker-zero/src/turnComfort";
import { turnFilm } from "./turnFilm";

const STEP = 1 / 60, ASPECT = 16 / 9, WEAPON = { forward: 0.62, side: 0.26, drop: 0.3 };
function stage() {
  const passes: AuraCustomPostPass[] = [], releases: ReturnType<typeof vi.fn>[] = [], sent = new Map<string, unknown>();
  // No camera and no frame record: what a page has whose app renders in a worker.
  const comfort = new TurnComfort({ post: { addPostPass: (pass) => { passes.push(pass); const release = vi.fn(); releases.push(release); return release; }, setPassUniform: (_pass, key, value) => { sent.set(key, value); } } });
  let yaw = 0;
  const turn = (rate: number, seconds: number, enemy: { at: [number, number, number]; big: boolean } | null = null): void => {
    for (let i = 0; i < seconds * 60; i++) { yaw += rate * STEP; comfort.update(STEP, ASPECT, { pose: { position: [0, 1.55, 0], target: [Math.sin(yaw), 1.55, -Math.cos(yaw)], fov: 66 }, weapon: WEAPON, enemy }); }
  };
  return { comfort, passes, releases, sent, turn };
}

describe("Bunker Zero turn comfort", () => {
  // Floor, seconds of the autopilot's run. All three are over the limit of 0.25 without the fix, and the smear alone does not save them.
  it.each([[1, 20.5, 23], [4, 23.5, 26], [6, 26.5, 31]] as const)("floor %i: a real autopilot turn stays under the flash limit with a margin", (floor, from, to) => {
    expect(turnFilm(floor - 1, from, to, null).area).toBeGreaterThan(0.5);
    const calm = turnFilm(floor - 1, from, to, TURN_SMEAR);
    expect(calm.seconds).toBe(0);
    expect(calm.area).toBeLessThan(0.2);
  }, 120_000);

  it("leaves a slow look round alone, and acts within a quarter of a second of a fast turn", () => {
    const { comfort, sent, turn } = stage();
    turn(0.3, 1);
    expect(screenSpeed(comfort.uniforms, 0.5, 0.5, 8)).toBeLessThan(TURN_SMEAR.from);
    expect(sent.get("u_cap") ?? 0).toBe(0);
    turn(3, 0.25);
    expect(screenSpeed(comfort.uniforms, 0.5, 0.5, 8)).toBeGreaterThan(TURN_SMEAR.full);
    expect(sent.get("u_cap")).toBe(1);
    turn(0, 1.5);
    expect(sent.get("u_cap")).toBe(0);
    expect(screenSpeed(comfort.uniforms, 0.5, 0.5, 8)).toBeLessThan(TURN_SMEAR.from);
  });

  it("caps the brightness below the size of a flash and leaves the dark alone", () => {
    expect([capAmount(TURN_CAP.from), capAmount(TURN_CAP.full)]).toEqual([0, 1]);
    expect(capped(0.03)).toBeCloseTo(0.03, 6);
    for (let l = 0; l < 1; l += 0.01) expect(capped(l + 0.01)).toBeGreaterThanOrEqual(capped(l));
    expect(capped(1)).toBeLessThanOrEqual(TURN_CAP.top);
  });

  it("keeps the weapon and the enemy in sight sharp, but not the wall behind the weapon", () => {
    const { comfort, turn } = stage();
    turn(0, 0.1, { at: [0, 0, -9], big: false });
    const { subject, subjectReach, second, secondReach } = comfort.uniforms;
    expect(subject[0]).toBeGreaterThan(0.5);
    expect(subject[1]).toBeLessThan(0.5);
    expect(subjectReach[0] + subjectReach[1]).toBeLessThan(1.6);
    expect(Math.abs(second![0] - 0.5)).toBeLessThan(0.02);
    expect(secondReach![0]).toBeCloseTo(9, 0);
    turn(0, 0.1);
    expect(comfort.uniforms.second![2]).toBe(0);
  });

  it("adds plain-data passes once, which a render worker can receive, and releases them", () => {
    const { comfort, passes, releases, turn } = stage();
    turn(3, 0.2);
    expect(passes).toHaveLength(5);
    for (const pass of passes) expect(structuredClone(pass)).toEqual(pass);
    comfort.dispose();
    for (const release of releases) expect(release).toHaveBeenCalledTimes(1);
  });

  const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;
  it.skipIf(!has("glslangValidator") || !has("naga"))("compiles in both shader languages, with every WGSL binding used", () => {
    const dir = mkdtempSync(join(tmpdir(), "bunker-turn-"));
    try {
      for (const [i, { name, fragment }] of stage().passes.entries()) {
        for (const [, binding] of fragment.wgsl!.matchAll(/@binding\(\d+\) var(?:<uniform>)? (\w+)/g)) expect(fragment.wgsl!.split(binding!).length, `${name} ${binding}`).toBeGreaterThan(2);
        for (const [tool, file, source] of [["glslangValidator", `${i}.frag`, customPassFragmentSource(fragment.glsl)], ["naga", `${i}.wgsl`, fragment.wgsl!]] as const) {
          writeFileSync(join(dir, file), source);
          const { status, stdout, stderr } = spawnSync(tool, [join(dir, file)], { encoding: "utf8" });
          expect(status, `${name} ${stdout}${stderr}`).toBe(0);
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("is mounted before the warm-up, fed every drawn frame, paused ones too, and dropped with the app", () => {
    const main = readFileSync("apps/showcase-bunker-zero/src/main.ts", "utf8");
    expect(main).toMatch(/async function prepareBootFloor\(signal: AbortSignal\) \{\n\s+turnComfort \?\?= new TurnComfort\(app\);/);
    expect(main).toMatch(/updateTurnComfort\(wallDt\);\n\s+if \(!paused\)/);
    expect(main).toContain("turnComfort?.dispose();");
  });
});
