import { expect, it, vi } from "vitest";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { SceneLoader } from "../../../packages/assets/src/SceneLoader";

it("R187-480 imports a two-clip URL with frame time, paths and interpolation intact", async () => {
  const document = [
    { name: "step", fps: 24, duration: -1, tracks: [
      { name: ".position", type: "vector", times: [0, 48], values: [0, 0, 0, 2, 4, 6] },
      { name: "sign.visible", type: "bool", times: [0, 48], values: [true, false] }
    ] },
    { name: "swing", fps: 30, duration: 1, tracks: [
      { name: "door.quaternion", type: "quaternion", times: [0, 30], values: [0, 0, 0, 1, 0, 0, 1, 0], interpolation: 2301 }
    ] }
  ];
  const fetchFixture = vi.fn(() => Promise.resolve(Response.json(document)));
  vi.stubGlobal("fetch", fetchFixture);
  try {
    const { clips } = SceneLoader;
    const [step, swing] = await clips.load("poses.json", new LoadContext({ baseUrl: "https://fixture.invalid/animation/" }));
    expect(fetchFixture.mock.calls).toHaveLength(1);
    expect(fetchFixture).toHaveBeenCalledWith("https://fixture.invalid/animation/poses.json", expect.anything());
    expect([step!.duration, swing!.duration]).toEqual([2, 1]);
    expect(step!.tracks.map(track => track.target)).toEqual(["position", "sign.visible"]);
    expect(swing!.tracks.map(track => track.target)).toEqual(["door.quaternion"]);
    for (let i = 0; i <= 2; i++) {
      expect(step!.tracks[0]!.sample(i)).toEqual([i, i * 2, i * 3]);
      expect(step!.tracks[1]!.sample(i)).toBe(i < 2);
      const quaternion = swing!.tracks[0]!.sample(i / 2) as number[];
      const angle = i * Math.PI / 4;
      [0, 0, Math.sin(angle), Math.cos(angle)].forEach((value, axis) =>
        expect(Math.abs(quaternion[axis]! - value)).toBeLessThanOrEqual(1e-5));
    }
    expect(clips.parse(document[0])).toHaveLength(1);
    expect(clips.parse(step!.toJSON())[0]!.toJSON()).toEqual(step!.toJSON());
  } finally { vi.unstubAllGlobals(); }
});
