import { expect, it } from "vitest";
import { createAutoplay } from "../../../examples/saiyan-snake-way-port/autoplay";
import { STEP, createRun, stepRun } from "../../../examples/saiyan-snake-way-port/sim";
import { buildWorld } from "../../../examples/saiyan-snake-way-port/world";

/** The world runtime on a recording app, driven by the autopilot. */
it("the autopilot's run lays drifts and throws stones and dust through the world runtime", () => {
  const writes = new Map<string, number>(), first = new Map<string, number>(), added: string[] = [];
  let now = 0;
  const handle = (id: string): unknown => new Proxy({}, {
    get: (_t, key) => key === "updateAttribute" || key === "setInstanceMatrices"
      ? () => { writes.set(id, (writes.get(id) ?? 0) + 1); if (!first.has(id)) first.set(id, now); return handle(id); }
      : key === "position" || key === "rotation" ? [0, 0, 0] : key === "visible" ? true : () => handle(id)
  });
  const app = {
    scene: {}, camera: { setPose: () => undefined }, diagnostics: () => ({ backend: "webgpu" }),
    nodes: { require: handle, get: handle, has: () => false, remove: () => undefined, add: (n: { toJSON(): { runtime?: { id?: string } } }) => { const id = n.toJSON().runtime!.id!; added.push(id); return handle(id); } }
  };
  const runtime = buildWorld({ look: { mode: "script", pinnedStage: null } }).bind(app as never);
  const S = createRun(), pilot = createAutoplay();
  for (let i = 0; i < 60 * 15; i++) {
    now = i / 60;
    stepRun(S, pilot.next(S), STEP);
    runtime.update(S, STEP, now, 16 / 9);
  }
  const own = ["serpent-dust", "serpent-rubble", "serpent-stones"];
  console.log("RUBBLE_RUN", JSON.stringify(own.map((id) => [id, first.get(id)?.toFixed(2), writes.get(id)])), "s", S.s.toFixed(0));
  expect(added.sort()).toEqual(own);
  expect(writes.get("serpent-rubble")).toBeGreaterThan(5);
  expect(writes.get("serpent-rubble")).toBeLessThan(60);
  expect(writes.get("serpent-stones")).toBeGreaterThan(100);
  expect(writes.get("serpent-dust")).toBeGreaterThan(100);
}, 60_000);
