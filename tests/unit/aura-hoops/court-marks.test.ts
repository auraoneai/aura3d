import { describe, expect, it, vi } from "vitest";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types.js";
import { checkWgslTwin } from "../apps/wgslTwinChecks.js";
import { BALL_GAP_SECONDS, COURT_MARK_BUDGETS, COURT_MARK_NODES, CourtMarks, PRINT_SECONDS, SCUFF_STREAKS, markSpec, scuffColor, streakGeometry } from "../../../apps/showcase-aura-hoops-3d/src/courtMarks";

const DRY = { wet: false, floor: "#c4843d" }, WET = { wet: true, floor: "#1d222c" }, DT = 1 / 60;
const still = Object.freeze({ x: 0, y: 1, z: 0 });
function fakeNodes() {
  const nodes = new Map<string, Record<string, ReturnType<typeof vi.fn>>>();
  const get = (id: string) => {
    if (!nodes.has(id)) nodes.set(id, { setVisible: vi.fn(), setInstanceMatrices: vi.fn(), updateAttribute: vi.fn(), setPosition: vi.fn() });
    return nodes.get(id)!;
  };
  return { nodes, lookup: { get: get as never } };
}
const body = (x: number, y = 0, vx = 0) => Object.freeze({ x, y, z: 0, vx, vz: 0 });
const draw = (m: CourtMarks, lookup: { get: never }, seconds: number) => { for (let i = 0; i < seconds * 60; i++) m.frame(lookup, DT, false); };
/** A jump to `height` and back down, on the spot. */
function jump(m: CourtMarks, height: number): void {
  for (let i = 0; i <= 40; i++) m.observe([body(0, Math.max(0, Math.sin((i / 40) * Math.PI) * height))], still, DT);
  m.observe([body(0)], still, DT);
}

describe("Aura Hoops court marks", () => {
  it("stays within every tier's budget and throws nothing on minimal", () => {
    for (const tier of ["full", "small", "minimal"] as const) {
      const m = new CourtMarks(tier), b = COURT_MARK_BUDGETS[tier];
      expect(m.mount(DRY)).toHaveLength(tier === "minimal" ? 2 : 3);
      for (let i = 0; i < 6000; i++) m.observe([body((i * 5 * DT) , 0, 5)], still, DT);
      for (let i = 0; i < 40; i++) jump(m, 1.1);
      expect(m.prints.live, tier).toBe(b.prints);
      expect(m.scuffs.live, tier).toBe(b.scuffs);
      expect(m.dust.count, tier).toBeLessThanOrEqual(b.dust);
    }
    expect([COURT_MARK_BUDGETS.minimal.dust, COURT_MARK_BUDGETS.minimal.drops, COURT_MARK_BUDGETS.minimal.sheets]).toEqual([0, 0, 0]);
  });

  it("marks a landing with chalk on a dry court and with water on the wet one", () => {
    const dry = new CourtMarks("full"), wet = new CourtMarks("full");
    dry.mount(DRY);
    wet.mount(WET);
    jump(dry, 1.1);
    jump(wet, 1.1);
    expect([dry.events, dry.scuffs.live, dry.splash]).toEqual([1, 1, null]);
    expect(dry.dust.count).toBeGreaterThan(10);
    expect([wet.events, wet.scuffs.live, wet.dust.count]).toEqual([1, 0, 0]);
    expect(wet.splash!.field.active).toBe(true);
  });

  it("scuffs the floor and throws dust at a hard stop, along the run", () => {
    const m = new CourtMarks("full");
    m.mount(DRY);
    for (let i = 0; i < 90; i++) m.observe([body(i * 4 * DT, 0, 4)], still, DT);
    expect([m.scuffs.live, m.dust.count]).toEqual([0, 0]);
    m.observe([body(6, 0, 0)], still, DT);
    expect(m.scuffs.live).toBe(1);
    expect(m.dust.count).toBeGreaterThan(5);
    // The streaks' long axis (the matrix's z column) lies along x, the way the player ran.
    expect(Math.abs(m.scuffs.matrices[8]!)).toBeGreaterThan(0.95);
  });

  it("draws a scuff as unbroken streaks with soft edges in both shader languages", () => {
    const g = streakGeometry(SCUFF_STREAKS) as unknown as { indices: ArrayLike<number>; uvs: ArrayLike<number> };
    for (const { line, half } of SCUFF_STREAKS) {
      expect(half * 2).toBeGreaterThan(0.2);
      for (let k = 1; k < line.length; k++) expect(Math.hypot(line[k]![0] - line[k - 1]![0], line[k]![1] - line[k - 1]![1])).toBeLessThan(0.35);
    }
    expect(g.indices.length).toBe(SCUFF_STREAKS.reduce((sum, s) => sum + (s.line.length - 1) * 6, 0));
    const spec = markSpec();
    for (const source of [spec.glsl!.fragment!, spec.wgsl!.fragment!]) expect(source).toMatch(/1\.0 - across \* across[\s\S]*smoothstep\(0\.0, 0\.3[\s\S]*smoothstep\(0\.7, 1\.0/);
  });

  it("has a WGSL twin that matches the GLSL program", () => checkWgslTwin("hoops-shoe-marks", markSpec() as AuraCustomMaterialSpec, true));

  it("is dark rubber on a bright floor and pale on a dark one", () => {
    expect(Math.max(...scuffColor([0.55, 0.23, 0.05]))).toBeLessThan(0.05);
    expect(Math.min(...scuffColor([0.008, 0.011, 0.027]))).toBeGreaterThan(0.2);
  });

  it("does not take a new check for a step, and marks a fast dribble at most twice a second", () => {
    const m = new CourtMarks("full");
    m.mount(DRY);
    m.observe([body(0, 0.9)], still, DT);
    m.observe([body(5, 0)], still, DT);
    expect([m.events, m.prints.live]).toEqual([0, 0]);
    for (let i = 0; i < 300; i++) m.observe([], { x: 0, y: 0.13 + Math.abs(Math.sin((i * DT * Math.PI) / 0.3)) * 0.8, z: 0 }, DT);
    expect(m.events).toBeGreaterThan(4);
    expect(m.events).toBeLessThanOrEqual(5 / BALL_GAP_SECONDS);
  });

  it("fades out, then costs nothing", () => {
    const m = new CourtMarks("full"), { nodes, lookup } = fakeNodes();
    m.mount(DRY);
    draw(m, lookup, 1);
    jump(m, 1.1);
    draw(m, lookup, PRINT_SECONDS + 1);
    expect(m.active).toBe(false);
    const scuffs = nodes.get(COURT_MARK_NODES.scuffs)!, dust = nodes.get(COURT_MARK_NODES.dust)!, calls = [scuffs.setInstanceMatrices!.mock.calls.length, dust.updateAttribute!.mock.calls.length];
    expect(scuffs.setVisible).toHaveBeenLastCalledWith(false);
    draw(m, lookup, 1);
    expect([scuffs.setInstanceMatrices!.mock.calls.length, dust.updateAttribute!.mock.calls.length]).toEqual(calls);
  });

  it("is swept by a new match or court, and stays empty after disposal", () => {
    const m = new CourtMarks("full");
    m.mount(DRY);
    jump(m, 1.1);
    m.clear();
    expect(m.active).toBe(false);
    jump(m, 1.1);
    m.mount(WET);
    expect(m.active).toBe(false);
    m.dispose();
    jump(m, 1.1);
    expect(m.active).toBe(false);
  });
});
