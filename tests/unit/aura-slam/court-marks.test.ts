import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AuraApp } from "@aura3d/engine";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { CourtMarks, MARK_BUDGETS, MARK_IDS, MARK_LOOKS, courtMarksSpec, type MarkState } from "../../../apps/showcase-top-tennis/src/courtMarks";
import { createMatchEngine } from "../../../examples/aura-slam/sim/create";
import { humanPolicy, mulberry32 } from "../../browser/aura-slam-policy";

const light = { sunDir: [0.3, 0.8, 0.5], sunHex: "#fff4e0", isNight: false } as const;
const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;
function stage(venue: string, tier: "full" | "mobile" | "minimal" | "off" = "full", calm = false) {
  const calls: string[] = [], added: string[] = [];
  const app = { nodes: {
    add: (n: { toJSON?: () => { name?: string }; name?: string }) => { added.push(String(n.toJSON?.().name ?? n.name)); },
    get: (id: string) => ({ setVisible: (on: boolean) => calls.push(id + (on ? ":on" : ":off")), updateAttribute: (name: string) => calls.push(id + ":" + name), setInstanceMatrices: () => calls.push(id + ":matrices"), setMaterial: () => calls.push(id + ":material"), setUniform: () => calls.push(id + ":uniform") })
  } } as unknown as AuraApp;
  const marks = new CourtMarks(tier, () => calm);
  marks.mount(app, venue, light);
  return { app, marks, calls, added };
}
/** Runs right at 5 m/s for a second, then stops dead. */
const dash = (s: ReturnType<typeof stage>, frames = 90): void => {
  for (let f = 0; f < frames; f++) s.marks.update(s.app, { mode: "playing", player: { x: (Math.min(f, 60) / 60) * (5 / 5.5) - 0.4, y: 0.9 }, ai: { x: 0, y: -0.9 } }, 1 / 60);
};

describe("Aura Slam court marks", () => {
  it("leaves one slide, footprints and thrown clay when a player brakes", () => {
    const s = stage("clay");
    dash(s, 66);
    expect(s.marks.slides).toBe(1);
    expect(s.marks.count).toBeGreaterThan(5);
    expect(s.marks.puffs.count).toBeGreaterThan(4);
    expect(s.marks.bits.count).toBeGreaterThan(6);
    expect(s.marks.positions.every(Number.isFinite)).toBe(true);
  });

  it("reads clearly on the default hard court: dark rubber, pale felt, both far from the court's own brightness", () => {
    const luma = (hex: string): number => { const n = Number.parseInt(hex.slice(1), 16), l = (s: number): number => { const c = ((n >> s) & 255) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * l(16) + 0.7152 * l(8) + 0.0722 * l(0); };
    const look = MARK_LOOKS.hard!, court = luma("#2b678e"), over = (hex: string): number => court + (luma(hex) - court) * look.cutAlpha;
    const contrast = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    expect(contrast(over(look.cut), court)).toBeGreaterThan(2);
    expect(contrast(over(look.ball!), court)).toBeGreaterThan(2);
    const s = stage("hard");
    dash(s, 66);
    expect(s.marks.slides).toBe(1);
    expect(s.marks.count).toBe(1);
  });

  it("keeps the hard court tidy: a few short thin scuffs that never pile up, and no footprints", () => {
    const { long, wide, apart } = MARK_LOOKS.hard!.scuff!;
    // the dark part covers about 0.62 of the mark: no longer than a shoe and a little drag, and about a hand's width at most
    expect(long * 2 * 0.62).toBeLessThanOrEqual(0.36);
    expect(wide * 2 * 0.62).toBeLessThanOrEqual(0.11);
    const engine = (createMatchEngine as unknown as (o: object) => { state: MarkState; step(dt: number): void })({ difficulty: "beginner", venue: "hard" });
    const rng = mulberry32(7), s = stage("hard"), scuffs = new Map<string, readonly [number, number]>();
    for (let t = 0; t < 60 * 60; t++) { humanPolicy(engine as never, rng, t); engine.step(1 / 60); s.marks.update(s.app, engine.state, 1 / 60); }
    let balls = 0;
    for (let i = 0; i < MARK_BUDGETS.full.marks; i++) {
      if (!(s.marks.normals[i * 12 + 1]! > 0)) continue;
      const kind = Math.floor(s.marks.uvs[i * 8 + 1]!), P = s.marks.positions, o = i * 12;
      if (kind === 0) balls++;
      else scuffs.set(String(i), [(P[o]! + P[o + 6]!) / 2, (P[o + 2]! + P[o + 8]!) / 2]);
      expect(kind).toBeLessThan(2);
    }
    const at = [...scuffs.values()];
    for (let a = 0; a < at.length; a++) for (let b = 0; b < a; b++) expect(Math.hypot(at[a]![0] - at[b]![0], at[a]![1] - at[b]![1])).toBeGreaterThan(apart - 1e-3);
    console.log("one minute of hard court:", at.length, "scuffs,", balls, "ball marks");
    expect(at.length).toBeGreaterThan(2);
    expect(at.length).toBeLessThan(30);
    expect(balls).toBeGreaterThan(5);
  });

  it("marks one ball skid per bounce, along the ball's flight", () => {
    const s = stage("grass"), state = { mode: "playing", ball: { vx: 1, vy: 0 }, marks: [{ x: 0.2, y: 0.4, life: 4 }] } as MarkState;
    for (let f = 0; f < 5; f++) s.marks.update(s.app, state, 1 / 60);
    expect(s.marks.count).toBe(1);
    expect(s.marks.positions[3]! - s.marks.positions[0]!).toBeGreaterThan(0.4);
  });

  it("does not draw a slide when the players change ends", () => {
    const s = stage("clay");
    for (let f = 0; f < 10; f++) s.marks.update(s.app, { mode: "playing", player: { x: 0, y: f < 5 ? 0.9 : -0.9 } }, 1 / 60);
    expect(s.marks.slides).toBe(0);
  });

  it("clears for a new match, a menu and a new venue, and fades on swept courts only", () => {
    const s = stage("clay");
    dash(s);
    s.marks.relight(s.app, "clay", light);
    expect(s.marks.count).toBeGreaterThan(0);
    s.marks.relight(s.app, "beach", light);
    expect(s.marks.count).toBe(0);
    dash(s);
    const beach = s.marks.count;
    expect(beach).toBeGreaterThan(0);
    for (let f = 0; f < 20 * (MARK_LOOKS.beach!.seconds + 2); f++) s.marks.update(s.app, { mode: "paused" }, 0.05);
    expect(s.marks.count).toBe(0);
    dash(s);
    s.marks.update(s.app, { mode: "menu" }, 1 / 60);
    expect(s.marks.count).toBe(0);
  });

  it("is silent when nothing happens", () => {
    const s = stage("clay");
    dash(s);
    for (let f = 0; f < 600; f++) s.marks.update(s.app, { mode: "playing", player: { x: 0.509, y: 0.9 }, ai: { x: 0, y: -0.9 } }, 1 / 60);
    s.calls.length = 0;
    for (let f = 0; f < 30; f++) s.marks.update(s.app, { mode: "playing", player: { x: 0.509, y: 0.9 }, ai: { x: 0, y: -0.9 } }, 1 / 60);
    expect(s.calls).toEqual([]);
  });

  it("keeps to its tiers, throws less under reduced motion and mounts nothing when off", () => {
    expect(stage("clay").added).toHaveLength(3);
    expect(stage("clay", "minimal").added).toHaveLength(1);
    expect(stage("clay", "off").added).toHaveLength(0);
    const loud = stage("clay"), calm = stage("clay", "full", true);
    dash(loud, 66); dash(calm, 66);
    expect(calm.marks.puffs.count).toBeLessThan(loud.marks.puffs.count);
  });

  it("over a real clay match it fills up without passing its budget and never changes the match", () => {
    const play = (withMarks: boolean) => {
      const engine = (createMatchEngine as unknown as (o: object) => { state: MarkState; step(dt: number): void; snapshot(): unknown })({ difficulty: "pro", venue: "clay" });
      const rng = mulberry32(7), s = stage("clay");
      for (let t = 0; t < 60 * 60; t++) { humanPolicy(engine as never, rng, t); engine.step(1 / 60); if (withMarks) s.marks.update(s.app, engine.state, 1 / 60); }
      return { s, snapshot: JSON.stringify(engine.snapshot()) };
    };
    const a = play(true), b = play(false);
    expect(a.snapshot).toBe(b.snapshot);
    expect(a.s.marks.slides).toBeGreaterThan(8);
    expect(a.s.marks.count).toBeLessThanOrEqual(MARK_BUDGETS.full.marks);
    expect(a.s.calls).toContain(MARK_IDS.marks + ":on");
    console.log("one minute of clay:", a.s.marks.slides, "slides,", a.s.marks.count, "marks");
  });

  it.skipIf(!has("glslangValidator") || !has("naga"))("compiles as GLSL and as WGSL", () => {
    const mat = createCustomShaderMaterial(courtMarksSpec("clay", light) as never, "slam-marks-test"), dir = mkdtempSync(join(tmpdir(), "slam-marks-"));
    try {
      const pair = globalShaderSource(mat.shaderKey)!, { wgsl } = mat.sources;
      const file = (name: string, source: string): string => { const path = join(dir, name); writeFileSync(path, source); return path; };
      const check = (tool: string, args: string[]): void => { const r = spawnSync(tool, args, { encoding: "utf8" }); expect(r.status, r.stdout + r.stderr).toBe(0); };
      check("glslangValidator", [file("p.vert", pair.vertex), file("p.frag", pair.fragment)]);
      check("naga", [file("v.wgsl", injectPortableBindings(wgsl!.vertex, pair.portableBindings ?? []))]);
      check("naga", [file("f.wgsl", injectPortableBindings(wgsl!.fragment, pair.portableBindings ?? []))]);
    } finally { mat.dispose(); rmSync(dir, { recursive: true, force: true }); }
  });
});
