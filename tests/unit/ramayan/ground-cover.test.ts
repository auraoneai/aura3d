import { describe, expect, it, vi } from "vitest";
import { FOREST_COVER_ID, FOREST_FLOOR, GroundCover } from "../../../apps/showcase-ramayan/src/art/groundCover";
import { EmberbowSim } from "../../../apps/showcase-ramayan/src/sim";
import { buildActScene } from "../../../apps/showcase-ramayan/src/world";

function stage() {
  const setVisible = vi.fn(), row = { nodeName: FOREST_FLOOR, status: "pending" }, diagnostics = vi.fn(() => ({ renderer: { runtime: { texturedMaterials: [row] } } }));
  return { row, setVisible, diagnostics, app: { diagnostics, nodes: { get: (id: string) => (id === FOREST_COVER_ID ? { setVisible } : undefined) } } as never };
}
const run = (cover: GroundCover, app: never, seconds: number): void => { for (let i = 0; i < seconds * 60; i++) cover.frame(app, 1 / 60); };

describe("the forest floor's cover", () => {
  it("stays until the texture is drawn, then goes once and costs nothing", () => {
    const { row, setVisible, diagnostics, app } = stage(), cover = new GroundCover();
    run(cover, app, 3);
    expect(setVisible).not.toHaveBeenCalled();
    expect(diagnostics.mock.calls.length).toBeLessThanOrEqual(31);
    row.status = "textured";
    run(cover, app, 0.3);
    expect(setVisible).not.toHaveBeenCalled();
    run(cover, app, 1);
    expect(setVisible.mock.calls).toEqual([[false]]);
    expect(cover.lifted).toBe(true);
    const looks = diagnostics.mock.calls.length;
    run(cover, app, 2);
    expect(diagnostics).toHaveBeenCalledTimes(looks);
  });

  it("keeps the ground covered when the texture fails", () => {
    const { row, setVisible, app } = stage();
    row.status = "fallback";
    run(new GroundCover(), app, 5);
    expect(setVisible).not.toHaveBeenCalled();
  });

  it("is mounted in the forest only, over the textured floor", () => {
    const sim = new EmberbowSim(7);
    expect(buildActScene(sim).meta.groundCover).toBeUndefined();
    sim.loadAct("forest", true);
    const { scene, meta } = buildActScene(sim), text = JSON.stringify(scene.toJSON());
    expect(meta.groundCover).toBeInstanceOf(GroundCover);
    expect(text).toContain(`"${FOREST_COVER_ID}"`);
    expect(text).toContain(`"${FOREST_FLOOR}"`);
  });
});
