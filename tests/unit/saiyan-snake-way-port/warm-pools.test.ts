import { expect, it } from "vitest";
import { createAuraRuntimeNodeRegistry } from "../../../packages/engine/src/agent-api/app/runtimeNodes.js";
import { SERPENT_VFX_KINDS } from "../../../examples/saiyan-snake-way-port/art/vfx";
import { buildWorld, GATE_SLOTS, POOLS, STAGE_BOARDS, stepSerpentFrame } from "../../../examples/saiyan-snake-way-port/world";

it("advances effect time while holding explicit zero-time captures", () => {
  const frames: number[] = [];
  const app = { step(dt = 0) { frames.push(dt); } };
  for (const dt of [0, 1 / 60, -1, 2]) stepSerpentFrame(app, dt);
  expect(frames).toEqual([0, 1 / 60, 0, 0.1]);
});

for (const mode of ["script", "original"] as const) {
  it(`warms the ${mode} obstacle pools and restores the authored scene on success or interruption`, async () => {
    const world = buildWorld({ look: { mode, pinnedStage: null } });
    const nodes = createAuraRuntimeNodeRegistry(world.scene.toJSON());
    const obstacle = nodes.require("ent-oni-0-0");
    const sign = mode === "script" ? nodes.require(STAGE_BOARDS[0]!.id + "-text") : undefined;
    const orbs = mode === "script" ? nodes.require("inst-orb-0") : undefined;
    const staged = mode === "script"
      ? [`torii-${GATE_SLOTS - 1}`, "gate-ring-5", "vfx-plasma-5", "vfx-dust-3"].map(id => nodes.require(id))
      : [];
    const before = () => [obstacle.visible, obstacle.position, sign?.visible, sign?.position, ...staged.map(h => [h.visible, h.position])];
    const initial = before();
    let fail = false;
    let draws = 0;
    const route = new AbortController();
    const bursts = new Set<string>();
    let compiled = false;
    const runtime = world.bind({
      camera: {},
      nodes,
      effects: {
        registerPreset() {},
        burst(kind: string, _position: number[], options: unknown) {
          expect(options).toEqual({ camera: false, count: 1, seed: 1 });
          bursts.add(kind);
          return { stop() { bursts.delete(kind); } };
        }
      },
      async precompile() {
        expect(draws).toBe(1);
        expect(bursts).toEqual(new Set(SERPENT_VFX_KINDS));
        compiled = true;
      },
      async stepAsync(dt: number) {
        expect(dt).toBeGreaterThan(0);
        expect(obstacle.visible).toBe(true);
        expect(obstacle.position[1]).toBe(1);
        if (mode === "script") {
          if (draws === 1) expect(compiled).toBe(true);
          for (const slot of staged) {
            expect(slot.visible).toBe(true);
            expect(slot.position[1]).toBe(1);
          }
          expect(sign!.position[1]).toBe(1);
          expect(orbs!.snapshot().instanceMatrices?.length).toBe(16 * POOLS.orb!);
        }
        if (fail) throw new Error("interrupted");
        draws++;
      }
    } as never);
    await runtime.warmPools(route.signal);
    expect(draws).toBe(2);
    expect(before()).toEqual(initial);
    expect(bursts.size).toBe(0);
    fail = true;
    await expect(runtime.warmPools(route.signal)).rejects.toThrow("interrupted");
    expect(before()).toEqual(initial);
    expect(bursts.size).toBe(0);
    expect(orbs?.snapshot().instanceMatrices?.length ?? 0).toBe(0);
  });
}

it("stops submitting boot frames after the route is disposed", async () => {
  const route = new AbortController();
  const world = buildWorld({ look: { mode: "original", pinnedStage: null } });
  let frames = 0;
  const runtime = world.bind({
    camera: {},
    nodes: createAuraRuntimeNodeRegistry(world.scene.toJSON()),
    async stepAsync() { frames++; route.abort(); }
  } as never);
  await runtime.warmPools(route.signal);
  expect(frames).toBe(1);
});
