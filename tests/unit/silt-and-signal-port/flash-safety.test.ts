import { describe, expect, it } from "vitest";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { BEACON_GLOW, BEACON_NEAR, beaconLevel, beaconMaterials, tintedColor } from "../../../examples/silt-and-signal-port/beaconCalm";
import { SILT_HUD_CSS } from "../../../examples/silt-and-signal-port/hud-look";
import { buildWorld } from "../../../examples/silt-and-signal-port/world";

type Node = { name?: string; receiveShadow?: boolean; material?: { color?: string; opacity?: number; depthWrite?: boolean; emissiveIntensity?: number }; children?: Node[] };
const flatten = (nodes: readonly Node[]): Node[] => nodes.flatMap((n) => [n, ...flatten(n.children ?? [])]);
const nodes = (): Node[] => flatten((buildWorld(0, { look: "inked" }).scene.toJSON() as unknown as { nodes: Node[] }).nodes);
const encode = (v: number): number => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
/** Two grey levels taking turns `perSecond` times a second, through the real scanner. */
function passes(a: number, b: number, perSecond = 6): boolean {
  const scanner = new FilmScanner(32, 24, 60), frame = new Uint8Array(32 * 24 * 3);
  for (let f = 0; f < 120; f++) { frame.fill(encode(((f * perSecond) / 60) % 1 < 0.5 ? a : b)); scanner.push(frame); }
  return scanner.finish("duneglide").passed;
}

describe("Duneglide flash safety", () => {
  it("sinks the signal ring's glow to a veil before the camera flies through it", () => {
    expect(beaconLevel(0)).toBe(0);
    expect(beaconLevel(BEACON_NEAR[0])).toBe(0);
    expect(beaconLevel(BEACON_NEAR[1])).toBe(beaconMaterials("rim", "#2fae86").length - 1);
    let last = -1;
    for (let d = 0; d <= 200; d += 2) { const l = beaconLevel(d); expect(l).toBeGreaterThanOrEqual(last); last = l; }
    // the rim (0.72) and the grass around it (0.19), read from the real-GPU frames that failed, then the veil over the same grass
    expect(passes(0.72, 0.19)).toBe(false);
    const { near } = BEACON_GLOW.rim;
    expect(passes(0.19 + (0.45 - 0.19) * near[1], 0.19)).toBe(true);
  });

  it("changes neither program nor depth between glow levels", () => {
    for (const part of ["rim", "halo"] as const) for (const m of beaconMaterials(part, "#2fae86") as unknown as NonNullable<Node["material"]>[]) {
      expect(m.opacity).toBeLessThan(1);
      expect(m.depthWrite).toBe(true);
    }
    const rim = nodes().find((n) => n.name === "beacon-rim")!;
    expect(rim.material!.emissiveIntensity).toBeCloseTo(BEACON_GLOW.rim.far[0], 5);
  });

  it("swaps a tree for a see-through copy that is lit and covers like the tree", () => {
    const copies = nodes().filter((n) => /^tree-fade-/.test(n.name ?? ""));
    expect(copies.length).toBe(8);
    for (const c of copies) { expect(c.receiveShadow, c.name).toBe(true); expect(c.material!.depthWrite, c.name).toBe(true); }
    expect(tintedColor("#38a68c", "#ffffff")).toBe("#38a68c");
    expect(tintedColor("#ffffff", "#54ccb0")).toBe("#54ccb0");
    expect(Number.parseInt(tintedColor("#38a68c", "#54ccb0").slice(3, 5), 16)).toBeLessThan(0xa6);
  });

  it("keeps the windows of the plaster houses dusty instead of black", () => {
    const dark = nodes().find((n) => n.name === "window-dark");
    if (dark) expect(Number.parseInt(dark.material!.color!.slice(1, 3), 16)).toBeGreaterThan(0x60);
  });

  it("gives the screen vignette explicit stops, so the flash checker can draw it", () => {
    expect(SILT_HUD_CSS).toContain("rgba(22, 14, 10, 0.08) 0%, rgba(14, 10, 8, 0.64) 100%");
  });
});
