import { describe, expect, it, vi } from "vitest";
import { SettlingDebris, type DebrisBurst } from "../../../apps/showcase-port-shared/settlingDebris";

const stones: DebrisBurst = { at: [0, 1.2, 0], count: 10, direction: [1, 0.4, 0], speed: [1, 4], size: [0.05, 0.12], color: [0.3, 0.3, 0.3], seconds: 4 };
const node = () => ({ setInstanceMatrices: vi.fn(), setVisible: vi.fn() });
const run = (debris: SettlingDebris, seconds: number) => { for (let i = 0; i < seconds * 60; i++) debris.step(1 / 60); };

describe("settling debris", () => {
  it("never holds more than its tier allows, and throws half as much for reduced motion", () => {
    let limit = 12;
    const debris = new SettlingDebris({ capacity: 32, limit: () => limit, resolve: node, groundAt: () => 0 });
    for (let i = 0; i < 6; i++) debris.burst(stones);
    expect(debris.live).toBe(12);
    debris.clear();
    limit = 0;
    expect(debris.burst(stones)).toBe(0);
    const calm = new SettlingDebris({ capacity: 32, resolve: node, groundAt: () => 0, reducedMotion: () => true });
    expect(calm.burst(stones)).toBe(5);
  });

  it("comes to rest on the ground, stays, then expires and costs nothing", () => {
    const mounted = node();
    const debris = new SettlingDebris({ capacity: 16, resolve: () => mounted, groundAt: () => 0.5, seed: 7 });
    debris.burst(stones);
    expect(debris.flying).toBe(10);
    run(debris, 2.5);
    expect([debris.live, debris.flying]).toEqual([10, 0]);
    for (let i = 0; i < 10; i++) expect(debris.clearance(i)).toBeCloseTo(0, 5);
    const uploads = mounted.setInstanceMatrices.mock.calls.length;
    debris.step(1 / 60);
    expect(mounted.setInstanceMatrices).toHaveBeenCalledTimes(uploads);
    run(debris, 3);
    expect(debris.live).toBe(0);
    expect(mounted.setVisible).toHaveBeenLastCalledWith(false);
    const idle = mounted.setInstanceMatrices.mock.calls.length;
    run(debris, 1);
    expect(mounted.setInstanceMatrices).toHaveBeenCalledTimes(idle);
  });

  it("stays out of solid cells, falls away where there is no ground, and stays empty after dispose", () => {
    const walled = new SettlingDebris({ capacity: 16, resolve: node, groundAt: () => 0, blocked: (x) => x > 0.5 });
    walled.burst(stones);
    run(walled, 2);
    const matrices = (walled as unknown as { matrices: Float32Array }).matrices;
    for (let i = 0; i < 10; i++) expect(matrices[i * 16 + 12]).toBeLessThanOrEqual(0.5);
    const sea = new SettlingDebris({ capacity: 16, resolve: node, groundAt: () => null, lostBelow: -0.5 });
    sea.burst(stones);
    run(sea, 2);
    expect(sea.live).toBe(0);
    walled.dispose();
    expect([walled.live, walled.burst(stones)]).toEqual([0, 0]);
  });
});
