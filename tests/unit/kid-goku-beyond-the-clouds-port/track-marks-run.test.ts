import { expect, it } from "vitest";
import { createAutopilot } from "../../../examples/kid-goku-beyond-the-clouds-port/autopilot";
import { CUMULUS_RIDGE } from "../../../examples/kid-goku-beyond-the-clouds-port/chapter";
import { Game } from "../../../examples/kid-goku-beyond-the-clouds-port/game";
import { buildWorld } from "../../../examples/kid-goku-beyond-the-clouds-port/world";

/** The world runtime on a recording app: how many times each marks node was written, second by second. */
it("the autopilot's run writes the groove, prints and craters through the world runtime", () => {
  const writes = new Map<string, number>(), added: string[] = [], first = new Map<string, number>();
  let now = 0;
  const handle = (id: string): unknown => new Proxy({}, {
    get: (_t, key) => key === "updateAttribute" || key === "setInstanceMatrices"
      ? () => { if (id.startsWith("track-")) { writes.set(id, (writes.get(id) ?? 0) + 1); if (now > 1.4 && !first.has(id)) first.set(id, now); } }
      : key === "position" || key === "rotation" ? [0, 0, 0] : key === "visible" ? true : () => handle(id)
  });
  const app = {
    scene: {}, camera: { setPose: () => undefined }, diagnostics: () => ({ backend: "webgpu" }), quality: { tier: "high" },
    nodes: { require: handle, get: handle, has: () => false, remove: () => undefined, add: (n: { toJSON(): { runtime?: { id?: string } } }) => { const id = n.toJSON().runtime!.id!; added.push(id); return handle(id); } }
  };
  const runtime = buildWorld(CUMULUS_RIDGE, undefined, undefined).bind(app as never);
  const game = new Game(CUMULUS_RIDGE, 0, 0), pilot = createAutopilot(true);
  for (let i = 0; i < 60 * 25; i++) {
    now = i / 60;
    pilot.tick(game, 1 / 60);
    runtime.update(game, 1 / 60, 16 / 9, game.frame(1 / 60, pilot.input(game)));
  }
  console.log("CUMULUS_MARKS", JSON.stringify([...first].map(([id, t]) => [id, +t.toFixed(2)])), JSON.stringify([...writes]), "s", game.state.s.toFixed(0));
  expect(added.sort()).toEqual(["track-clods", "track-craters", "track-dust", "track-grooves", "track-prints"]);
  expect(first.get("track-grooves")).toBeLessThan(4);
  expect(first.get("track-prints")).toBeLessThan(14);
  for (const id of added) expect(writes.get(id) ?? 0, id).toBeGreaterThan(5);
}, 60_000);
