import { describe, expect, it } from "vitest";
import { pieceSurface, tunedSurface } from "../src/stage-materials";

const base = { roughness: 0.75, metallic: 0.04 };
describe("stage material families", () => {
  it("gives a family its own surface and leaves plain pieces alone", () => {
    expect(pieceSurface(undefined, base)).toEqual(base);
    expect(pieceSurface("wetPavement", base).clearcoat).toBeGreaterThan(0.5);
    expect(pieceSurface("brushedMetal", base).metallic).toBeGreaterThan(0.8);
  });
  it("a control swap removes the material from pieces and hand-tuned surfaces", () => {
    const remap = { wetPavement: "standard" } as const;
    expect(pieceSurface("wetPavement", base, remap)).toEqual({ roughness: 0.78, metallic: 0.04 });
    const floor = { color: "#fff", roughness: 0.24, metallic: 0.14, clearcoat: 0.28, clearcoatRoughness: 0.18 };
    expect(tunedSurface("wetPavement", floor)).toBe(floor);
    expect(tunedSurface("wetPavement", floor, remap)).toEqual({ color: "#fff", roughness: 0.78, metallic: 0.04 });
    expect(tunedSurface("brushedMetal", floor, remap)).toBe(floor);
  });
});
