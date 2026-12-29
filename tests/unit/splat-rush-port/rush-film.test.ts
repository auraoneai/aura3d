import { describe, expect, it } from "vitest";
import { PAINT_LANE_HALF, PaintComfort, paintBox, thrownPaint } from "../../../examples/splat-rush-port/paintComfort";
import { rushFilm } from "./rushFilm";

describe("Splat Rush: the ball, its trail and the thrown paint stay sharp", () => {
  // 34 s of the autopilot's run. Keeping only a box round the ball sharp gave 0.18 of the window but smeared the paint (0.18
  // of its pixels sharp) and the trail (0.35); paint at every gate, 20 drops a hit, all sharp, flashed at 0.44.
  it("keeps the paint and the near trail readable and stays under the flash limit with a margin", () => {
    const film = rushFilm(20261023, 0, 34, "ball and paint");
    expect(film.seconds).toBe(0);
    expect(film.area).toBeLessThan(0.18);
    // A still shows thrown paint more often than not; it was one in four.
    expect(film.shown).toBeGreaterThan(0.5);
    expect(film.paint).toBeGreaterThan(0.5);
    expect(film.trail).toBeGreaterThan(0.95);
  }, 300_000);

  it("keeps the paint area to the ball's lanes, and lets it go once the paint has landed", () => {
    const matrices = new Float32Array(32), box = paintBox();
    const drop = (i: number, x: number, y: number, z: number): void => { matrices.set([0.3, 0, 0, 0, 0, 0.3, 0, 0, 0, 0, 0.3, 0, x, y, z, 1], i * 16); };
    drop(0, -3.5, 0.9, -2); drop(1, 0.4, 0.7, -1);
    expect(thrownPaint(matrices, 2, null, box)).toBe(true);
    const sent = new Map<string, readonly number[]>();
    const comfort = new PaintComfort({ camera: { presented: () => ({ position: [0, 5, 9], target: [0, 0, -10], fov: 55 }) }, post: { addPostPass: () => () => undefined, setPassUniform: (_p, key, value) => { sent.set(key, value as readonly number[]); } } });
    comfort.update(1 / 60, 16 / 9, 0, { x: 0, y: 0.6, z: 0, scale: 1 }, box);
    const [u, , w] = sent.get("u_second")!, [lens] = sent.get("u_lens")!;
    expect((u! - w! - 0.5) * 2 * lens! * 11.5).toBeGreaterThan(-PAINT_LANE_HALF - 0.4);
    drop(0, -3.5, 0.05, -2); drop(1, 0.4, 0.05, -1);
    expect(thrownPaint(matrices, 2, null, box)).toBe(false);
  });
});
