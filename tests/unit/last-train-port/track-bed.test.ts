import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { RouteData, SimData, Tables } from "../../../examples/last-train-port/sim";
import { TRACK_BED, buildWorld, hexToRgb, trackBedColor } from "../../../examples/last-train-port/world";

const data: SimData = {
  route: JSON.parse(readFileSync("examples/last-train-port/data/route.json", "utf8")) as RouteData,
  tables: JSON.parse(readFileSync("examples/last-train-port/data/tables.json", "utf8")) as Tables
};
const PHONE = 390 / 844, WIDE = 16 / 9;
const light = (hex: string): number => { const [r, g, b] = hexToRgb(hex).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
type Node = { name?: string; runtime?: { id?: string }; material?: { color?: string }; children?: Node[] };
const find = (nodes: readonly Node[], name: string): Node | undefined => { for (const n of nodes) { const hit = n.name === name ? n : find(n.children ?? [], name); if (hit) return hit; } return undefined; };

describe("track bed on a phone held upright (flash safety)", () => {
  it("is darker there, still lighter than the sleepers, and unchanged in a wide frame", () => {
    const nodes = (buildWorld(data, "bands").scene.toJSON() as unknown as { nodes: Node[] }).nodes, bed = find(nodes, "track-bed")!, sleepers = light(find(nodes, "sleepers")!.material!.color!);
    expect(bed.runtime?.id).toBe("track-bed");
    expect(bed.material!.color).toBe("#6d6255");
    for (const aspect of [WIDE, 4 / 3, 1]) expect(trackBedColor(aspect)).toBe("#6d6255");
    // on the recorded clip 0.8 of the light was already enough
    expect(light(trackBedColor(PHONE)) / light("#6d6255")).toBeLessThan(0.7);
    expect(light(trackBedColor(PHONE))).toBeGreaterThan(sleepers * 1.5);
  }, 30_000);

  it("is written once per change, and again after a scene swap brings the wide bed back", () => {
    const written: string[] = [];
    const app = {
      effects: { runtime: "off", registerPreset() {}, spawn() {} }, camera: { setPose() {} }, setScene() { written.push("swap"); },
      nodes: {
        require(id: string) { return this.get(id); },
        get: (id: string) => ({ setPosition() {}, setRotation() {}, setVisible() {}, setInstances() {}, setLight() {}, setUniform() {}, updateAttribute() {}, setMaterial(m: { color: string }) { if (id === "track-bed") written.push(m.color); } })
      }
    };
    const runtime = buildWorld(data, "bands").bind(app as never, data);
    const sim = { leg: 0, distance: 0, speed: 0, roll: 0, rollVelocity: 0, phase: "docked", timeOfDay: "day", comfort: 100, score: 0, trips: [], attempt: { id: 1, status: "active", fares: 0, tips: 0, bonuses: 0, lost: 0, catches: 0, streak: 0, grade: "Gold" } };
    const show = (seconds: number, aspect: number | undefined, leg = 0): void => runtime.update({ ...sim, leg } as never, seconds, aspect === undefined ? {} : { aspect });
    show(0.1, WIDE); show(0.2, undefined);
    expect(written).toEqual([]);
    show(0.3, PHONE); show(0.4, PHONE);
    expect(written).toEqual([TRACK_BED.portrait]);
    show(0.5, PHONE, 3); show(0.6, PHONE, 3);
    expect(written).toEqual([TRACK_BED.portrait, "swap", TRACK_BED.portrait]);
    show(0.7, WIDE, 3);
    expect(written.at(-1)).toBe(TRACK_BED.wide);
  }, 30_000);
});
