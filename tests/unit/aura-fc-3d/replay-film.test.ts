import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REPLAY_SOFTEN, createPanCalm, createPitchComfort } from "../../../apps/showcase-aura-fc-3d/src/game/panCalm";
import { replayFilm } from "./replayFilm";

describe("goal replays", () => {
  // Match 11 scores at least once in 100 s. Treated like open play its replays flash (0.66 of the window) and smear.
  it("stay sharp and far under the flash limit", () => {
    const film = replayFilm(11, 100, true);
    expect(film.goals).toBeGreaterThan(0);
    expect(film.least).toBe(1);
    expect(film.seconds).toBe(0);
    expect(film.area).toBeLessThan(0.12);
  }, 300_000);

  it("give the smear a camera that does not move, and soften the stands from the first frame", () => {
    const sent = new Map<string, unknown>();
    let k = 0;
    const comfort = createPitchComfort({ camera: { presented: () => ({ position: [0, 3, 12], target: [k++ * 0.5, 1, 0], fov: 34 }) }, post: { addPostPass: () => () => undefined, setPassUniform: (_p, key, value) => { sent.set(key, value); } } });
    for (let i = 0; i < 30; i++) comfort.update(1 / 60, 16 / 9, 0, 0, true);
    expect(sent.get("u_turn")).toEqual([0, 0]);
    expect(sent.get("u_move")).toEqual([0, 0, 0]);
    expect(createPanCalm().step([0, 3, 12], [0, 1, 0], 1 / 60, true, true)).toBe(REPLAY_SOFTEN);
    const main = readFileSync("apps/showcase-aura-fc-3d/src/main.ts", "utf8");
    expect(main).toContain('panCalm.step(posedEye, cam.target, dt, cut, cam.mode === "replay")');
    expect(main).toContain('pitchComfort.update(dt, aspect, shownBall.x, shownBall.z, cam.mode === "replay")');
  });
});
