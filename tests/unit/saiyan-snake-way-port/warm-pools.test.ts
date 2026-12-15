import { expect, it } from "vitest";
import { createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes.js";
import { buildWorld, POOLS, STAGE_BOARDS, stepSerpentFrame } from "../../../examples/saiyan-snake-way-port/world";

it("advances effect time while holding explicit zero-time captures", () => {
  const frames: number[] = [];
  const app = { step(dt = 0) { frames.push(dt); } };
  for (const dt of [0, 1 / 60, -1, 2]) stepSerpentFrame(app, dt);
  expect(frames).toEqual([0, 1 / 60, 0, 0.1]);
});

for (const mode of ["script", "original"] as const) {
  it(`warms the ${mode} obstacle pools and restores the authored scene on success or interruption`, () => {
    const world = buildWorld({ look: { mode, pinnedStage: null } });
    const nodes = createAuraRuntimeNodeRegistry(world.scene.toJSON());
    const obstacle = nodes.require("ent-oni-0-0");
    const sign = mode === "script" ? nodes.require(STAGE_BOARDS[0]!.id + "-text") : undefined;
    const orbs = mode === "script" ? nodes.require("inst-orb-0") : undefined;
    const before = () => [obstacle.visible, obstacle.position, sign?.visible, sign?.position];
    const initial = before();
    let fail = false;
    let draws = 0;
    let bursts = 0;
    const runtime = world.bind({
      camera: {},
      nodes,
      effects: {
        registerPreset() {},
        burst() {
          bursts++;
          return { stop() { bursts--; } };
        }
      },
      step(dt: number) {
        expect(dt).toBeGreaterThan(0);
        expect(obstacle.visible).toBe(true);
        expect(obstacle.position[1]).toBe(1);
        if (mode === "script") {
          expect(bursts).toBeGreaterThan(0);
          expect(sign!.position[1]).toBe(1);
          expect(orbs!.snapshot().instanceMatrices?.length).toBe(16 * POOLS.orb!);
        }
        if (fail) throw new Error("interrupted");
        draws++;
      }
    } as never);
    runtime.warmPools();
    expect(draws).toBe(2);
    expect(before()).toEqual(initial);
    expect(bursts).toBe(0);
    fail = true;
    expect(() => runtime.warmPools()).toThrow("interrupted");
    expect(before()).toEqual(initial);
    expect(bursts).toBe(0);
    expect(orbs?.snapshot().instanceMatrices?.length ?? 0).toBe(0);
  });
}
