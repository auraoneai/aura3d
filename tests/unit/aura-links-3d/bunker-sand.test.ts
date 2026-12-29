import { describe, expect, it, vi } from "vitest";
import { BunkerSand, SAND_LIFT, ballDish, ballFurrow, clubScoop, landingCrater, sandBudget, sandStyle, writeSand } from "../../../apps/showcase-aura-links-3d/src/game/bunkerSand";
import { COURSES, buildHoleTerrain } from "../../../apps/showcase-aura-links-3d/src/game/courses";
import { SplashField } from "../../../apps/showcase-cross-hop/src/game/liquidSplash";

const course = COURSES.stAuroras, hole = course.holes[0]!, terrain = buildHoleTerrain(course, hole), bunkers = hole.layout.bunkers;
const [x, z] = bunkers[0]!.center;

describe("bunker sand", () => {
  it("presses a crater with a raised ridge, and shows the whole ball where it stops", () => {
    const sand = new BunkerSand(terrain, bunkers, "full"), flat = sand.surfaceAt(x, z);
    expect(sand.mark(landingCrater(x, z, true))).toBe(0);
    expect(flat - sand.surfaceAt(x, z)).toBeCloseTo(0.15, 2);
    let ridge = 0;
    for (let r = 0.4; r < 0.8; r += 0.02) ridge = Math.max(ridge, sand.surfaceAt(x + r, z) - terrain.height(x + r, z) - SAND_LIFT);
    expect(ridge).toBeGreaterThan(0.045);
    const rest: [number, number] = [x + 0.9, z + 0.3];
    sand.mark(ballFurrow([x, z], rest), ballDish(...rest));
    expect(sand.surfaceAt(...rest)).toBeLessThanOrEqual(terrain.height(...rest) + 0.005);
  });

  it("draws the crater with fine rings, keeps the bunker's outline and rakes clean", () => {
    const sand = new BunkerSand(terrain, bunkers, "full"), before = sand.positions.slice(), per = sand.verticesPerBunker;
    const hit: [number, number] = [x + bunkers[0]!.radius * 0.6, z];
    sand.mark(landingCrater(...hit, true));
    let inside = 0;
    for (let v = 0; v < per; v++) {
      const px = sand.positions[v * 3]!, pz = sand.positions[v * 3 + 2]!, from = Math.hypot(px - x, pz - z);
      expect(from).toBeLessThanOrEqual(bunkers[0]!.radius + 1e-3);
      if (v >= per - 65) expect(from).toBeCloseTo(bunkers[0]!.radius, 3);
      if (Math.hypot(px - hit[0], pz - hit[1]) < 0.46) inside++;
    }
    expect(inside).toBeGreaterThan(250);
    expect(sand.positions.slice(per * 3)).toEqual(before.slice(per * 3));
    for (let v = 0; v < per; v++) {
      expect(sand.normals[v * 3 + 1]!).toBeGreaterThan(0.3);
      expect(Math.hypot(sand.normals[v * 3]!, sand.normals[v * 3 + 1]!, sand.normals[v * 3 + 2]!)).toBeCloseTo(1, 4);
    }
    sand.rake();
    expect(sand.marked).toBe(false);
    expect(sand.positions).toEqual(before);
  });

  it("ignores marks outside a bunker, writes one bunker only and stays inside its triangle budget", () => {
    const sand = new BunkerSand(terrain, bunkers, "full"), updateAttribute = vi.fn();
    writeSand(sand, { updateAttribute }, sand.mark(landingCrater(terrain.tee[0], terrain.tee[2], true)));
    expect(updateAttribute).not.toHaveBeenCalled();
    writeSand(sand, { updateAttribute }, sand.mark(clubScoop(...bunkers[1]!.center, 0)));
    const [name, update] = updateAttribute.mock.calls[0]! as [string, { array: Float32Array; offset: number }];
    expect([name, update.offset, update.array.length]).toEqual(["position", sand.verticesPerBunker, sand.verticesPerBunker * 3]);
    expect(() => writeSand(sand, null, 0)).not.toThrow();
    const triangles = (tier: "full" | "small" | "minimal") => new BunkerSand(terrain, bunkers, tier).indices.length / 3 / bunkers.length;
    expect(triangles("full")).toBeLessThan(3000);
    expect(triangles("small")).toBeLessThan(1600);
    expect(triangles("minimal")).toBeLessThan(1000);
  });

  it("throws a sheet forward from a bunker shot, and the grains lie on the sand before they go", () => {
    const sand = new BunkerSand(terrain, bunkers, "full");
    const field = new SplashField(sandBudget("full"), sandStyle([0.8, 0.65, 0.36], 9.81), (px, pz) => sand.surfaceAt(px, pz));
    field.throwUp({ x, y: sand.surfaceAt(x, z), z, strength: 1.25, pushX: 0, pushZ: 2.6, arc: 2.1, surface: false });
    expect(field.liveSheets + field.liveDrops).toBeGreaterThan(0);
    for (let i = 0; i < 30; i++) field.step(1 / 60);
    let ahead = 0, count = 0;
    for (let o = 0; o < field.drops.length; o += 11) if (field.drops[o + 7] !== Infinity) { count++; if (field.drops[o + 2]! > z) ahead++; }
    expect(count).toBeGreaterThan(80);
    expect(ahead / count).toBeGreaterThan(0.9);
    for (let i = 0; i < 90; i++) field.step(1 / 60);
    expect(field.liveDrops).toBeGreaterThan(80);
    expect([field.liveRings, field.liveFoam]).toEqual([0, 0]);
    for (let i = 0; i < 200; i++) field.step(1 / 60);
    expect(field.active).toBe(false);
  });
});
