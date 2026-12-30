import { afterEach, describe, expect, it, vi } from "vitest";
import { createProductionInstanceTransforms } from "../../../packages/engine/src/agent-api/compiler/primitives";
import type { AuraPrimitiveNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { IDOL_TRAFFIC_HUBS, overlayWheelTransforms, writeWheelMatrices, type WheelInstance } from "../../../examples/roadster-hours-port/art/wheels";
import { DEFAULT_PARAMS, autopilot } from "../../../examples/roadster-hours-port/autopilot";
import { LEVELS } from "../../../examples/roadster-hours-port/course";
import { SIM_STEP, createRun, defaultCareer, stepRun } from "../../../examples/roadster-hours-port/sim";
import { buildWorld } from "../../../examples/roadster-hours-port/world";

/**
 * The traffic's spinning wheels are written every frame. Through `setInstances` the engine made a new static batch of each call
 * (more than 16 instances), and on WebGL2 the GPU buffers of the old batches were never freed: about 100 buffers a second.
 */
const OVERLAYS = ["vehicles-idol-tyres", "vehicles-idol-rims", "vehicles-idol-wheel-blur"];

describe("Saltwind traffic wheels (memory)", () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it("packs the same matrices the engine composes from the transform specs", () => {
    const wheels: WheelInstance[] = [];
    let k = 0;
    for (const hubs of Object.values(IDOL_TRAFFIC_HUBS)) wheels.push(...overlayWheelTransforms(hubs!, [3 * k, 0.4, -120 * k], 0.7 * k - 2, [1.1, 0.9, 1.2], 1.9 * k++));
    wheels.push({ position: [0, -80, 0], rotation: [0, 0, 0], scale: [1e-4, 1e-4, 1e-4] });
    expect(wheels.length).toBeGreaterThan(16);
    const engine = createProductionInstanceTransforms(wheels, { kind: "primitive", primitive: "custom" } as unknown as AuraPrimitiveNode);
    const ours = writeWheelMatrices(wheels, new Float32Array(wheels.length * 16));
    let worst = 0;
    engine.forEach((v, i) => { worst = Math.max(worst, Math.abs(v - ours[i]!)); });
    expect(worst).toBeLessThan(1e-4);
  });

  it("writes them as matrices, into the same arrays every frame, and never as new instance lists", () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise(() => undefined));
    let drawn = 0;
    for (const level of LEVELS.keys()) {
      const lists: string[] = [], arrays = new Map<string, Set<unknown>>(), counts = new Map<string, number>();
      const chain = (): unknown => new Proxy(function () { /* no-op */ }, { get: (_t, key) => (key === "then" ? undefined : key === Symbol.toPrimitive ? () => 0 : chain()), apply: () => chain() });
      const handle = (id: string): unknown => new Proxy({}, { get: (_t, key) => {
        if (key === "then") return undefined;
        if (OVERLAYS.includes(id) && key === "setInstances") return () => { lists.push(id); };
        if (OVERLAYS.includes(id) && key === "setInstanceMatrices") return (matrices: Float32Array, count: number) => {
          arrays.set(id, (arrays.get(id) ?? new Set()).add(matrices));
          counts.set(id, count);
          expect(matrices.length).toBe(count * 16);
        };
        return () => handle(id);
      } });
      const app = new Proxy({}, { get: (_t, key) => (key === "camera" ? { setPose() {} } : key === "nodes" ? { require: handle, get: handle } : key === "then" ? undefined : chain()) });
      const runtime = buildWorld(level, "gu47").bind(app as never), career = { ...defaultCareer(), unlocked: LEVELS.length - 1 }, run = createRun(level, career);
      for (let f = 0; f < 240; f++) {
        for (let i = 0; i < 2; i++) stepRun(run, run.phase === "running" ? autopilot(run, DEFAULT_PARAMS) : {}, SIM_STEP, career);
        runtime.update(run, 1 / 60, f / 60, 16 / 9, run.events);
      }
      expect(lists, `route ${level}`).toEqual([]);
      for (const id of counts.keys()) expect(arrays.get(id)!.size, id).toBe(1);
      drawn = Math.max(drawn, ...counts.values());
    }
    expect(drawn).toBeGreaterThan(16);
  }, 60_000);
});
