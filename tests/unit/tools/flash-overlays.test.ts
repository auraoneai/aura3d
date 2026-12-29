import { describe, expect, it } from "vitest";
import { compositeLayers, layersAt, parseLayer } from "../../../tools/real-gpu/flash-overlays.mjs";

const full = { rect: [0, 0, 1, 1], blend: "normal", clip: "", image: "", opacity: 1 };
const grey = (value: number, pixels = 100) => Buffer.alloc(pixels * 3, value);

describe("flash-check HTML layers", () => {
  it("draws a screen-blended flash as the browser does, and a plain colour at its opacity", () => {
    const flash = grey(100), panel = grey(100);
    compositeLayers(flash, 10, 10, [parseLayer({ ...full, blend: "screen", color: "rgb(255, 211, 107)", opacity: 0.5 })]);
    expect([...flash.subarray(0, 3)]).toEqual([178, 164, 133]);
    compositeLayers(panel, 10, 10, [parseLayer({ ...full, color: "rgba(0, 0, 0, 0.5)", opacity: 0.5 })]);
    expect(panel[0]).toBe(75);
  });

  it("clips a reveal to its circle and leaves the middle of a vignette clear", () => {
    const reveal = grey(0), vignette = grey(0);
    compositeLayers(reveal, 10, 10, [parseLayer({ ...full, color: "rgb(255, 255, 255)", clip: "circle(20% at 50% 50%)" })]);
    expect([reveal[(5 * 10 + 5) * 3], reveal[0]]).toEqual([255, 0]);
    compositeLayers(vignette, 10, 10, [parseLayer({ ...full, image: "radial-gradient(at center center, rgba(0, 0, 0, 0) 52%, rgb(255, 58, 140) 135%)" })]);
    expect(vignette[(5 * 10 + 5) * 3]).toBe(0);
    expect(vignette[0]).toBeGreaterThan(80);
  });

  it("names a background it cannot draw instead of ignoring it, and picks the layers on screen at a time", () => {
    expect(parseLayer({ ...full, image: "linear-gradient(red, blue)" })).toEqual({ unmodelled: "linear-gradient(red, blue)" });
    const log = [[0, []], [100, ["a"]], [250, []]];
    expect([layersAt(log, 50), layersAt(log, 100), layersAt(log, 249), layersAt(log, 400)]).toEqual([[], ["a"], ["a"], []]);
  });
});
