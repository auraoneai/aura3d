import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AuraRuntimeNodeHandle } from "@aura3d/engine";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { CIRCUITS } from "../../../apps/showcase-heatsink/src/data";
import { CIRCUIT_LOOKS } from "../../../apps/showcase-heatsink/src/look";
import { TrackView } from "../../../apps/showcase-heatsink/src/track";
import { HoverWake, WAKE_BUDGETS, WAKE_IDS, wakeCrest, wakeEnds, wakeHalfWidth, wakeMaterial, wakePower, type WakeDrone } from "../../../apps/showcase-heatsink/src/wake";

const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;
const drone = (s: number, extra: Partial<WakeDrone> = {}): WakeDrone => ({ owner: 0, s, x: 0, height: 1.55, speed: 70, boosting: false, ...extra });
function stage(tier: "full" | "mobile" | "minimal" | "off" = "full") {
  const calls: string[] = [], track = new TrackView(), wake = new HoverWake(tier);
  const node = (id: string): AuraRuntimeNodeHandle => {
    const self = { setVisible: (on: boolean) => { calls.push(id + (on ? ":on" : ":off")); return self; }, setInstanceMatrices: () => calls.push(id + ":matrices"), updateAttribute: (name: string) => calls.push(id + ":" + name) };
    return self as unknown as AuraRuntimeNodeHandle;
  };
  wake.bind(node);
  const run = (frames: number, at: (f: number) => readonly (WakeDrone | null)[], reduced = false): void => {
    for (let f = 0; f < frames; f++) { const list = at(f); track.update(CIRCUITS.grand, list[0]?.s ?? 0); wake.update(track, list, 1 / 60, f / 60, reduced); }
  };
  return { calls, wake, run, node };
}
const strongest = (wake: HoverWake): number => { let most = 0; for (const v of wake.mesh.normals) most = Math.max(most, Math.abs(v)); return most; };

describe("Thermal Drift hover wake", () => {
  it("is a low, narrow film that fades at both ends, and needs speed and a low flight", () => {
    for (let q = 0; q <= 21; q += 0.5) {
      expect(wakeCrest(q)).toBeLessThan(0.15);
      expect(wakeHalfWidth(q)).toBeLessThan(1.3);
    }
    expect(wakeEnds(0)).toBe(0);
    expect(wakeEnds(5)).toBe(1);
    expect(wakeEnds(21)).toBe(0);
    expect(wakePower(0, 1.5)).toBe(0);
    expect(wakePower(60, 1.5)).toBe(1);
    expect(wakePower(60, 8)).toBeLessThan(0.3);
  });

  it("follows the drone's own path and keeps every vertex finite over a lap", () => {
    const { wake, run } = stage();
    run(900, (f) => [drone(f * 1.2, { x: 6 * Math.sin(f / 40) }), drone(f * 1.2 + 25, { owner: 1, x: -3 })]);
    expect(wake.mesh.positions.every(Number.isFinite)).toBe(true);
    expect(wake.mesh.normals.every(Number.isFinite)).toBe(true);
    expect(strongest(wake)).toBeGreaterThan(0.5);
    expect(wake.dropCount).toBeGreaterThan(5);
    expect(wake.dropCount).toBeLessThanOrEqual(WAKE_BUDGETS.full.spray);
  });

  it("is gone well before the chase camera, 8.2 m behind the player's drone", () => {
    const { wake, run } = stage();
    run(300, (f) => [drone(f * 1.2)]);
    const { positions, normals } = wake.mesh;
    let near = 0, seen = 0;
    for (let v = 0; v < 16 * 8; v++) {
      const strength = Math.hypot(normals[v * 3]!, normals[v * 3 + 1]!, normals[v * 3 + 2]!);
      if (positions[v * 3 + 2]! > 3.5) near = Math.max(near, strength); else seen = Math.max(seen, strength);
    }
    expect(near).toBeLessThan(1e-6);
    expect(seen).toBeGreaterThan(0.5);
  });

  it("does not stretch a wake across a respawn", () => {
    const { wake, run } = stage();
    run(60, (f) => [drone(f * 1.2)]);
    run(1, () => [drone(900, { x: 5 })]);
    const row = 10 * 8 * 3;
    expect(wake.mesh.normals.slice(row, row + 24).every((v) => v === 0)).toBe(true);
  });

  it("is silent when idle, off on the off tier and smaller on phones", () => {
    const idle = stage();
    idle.run(30, (f) => [drone(f)]);
    idle.wake.reset();
    idle.calls.length = 0;
    idle.run(5, () => [null]);
    expect(idle.calls).toEqual([]);
    const off = stage("off");
    off.calls.length = 0;
    off.run(30, (f) => [drone(f)]);
    expect(off.calls).toEqual([]);
    const phone = stage("mobile");
    phone.run(300, (f) => [drone(f * 1.2)]);
    expect(phone.wake.dropCount).toBeLessThanOrEqual(WAKE_BUDGETS.mobile.spray);
    const calm = stage();
    calm.run(60, (f) => [drone(f * 1.2)], true);
    expect(calm.wake.dropCount).toBe(0);
  });

  it("repeats exactly and takes new nodes after a scene change", () => {
    const a = stage(), b = stage();
    for (const s of [a, b]) s.run(200, (f) => [drone(f * 1.2)]);
    expect([...a.wake.matrices]).toEqual([...b.wake.matrices]);
    a.wake.bind(a.node);
    expect(a.wake.dropCount).toBe(0);
    a.calls.length = 0;
    a.run(30, (f) => [drone(f * 1.2)]);
    expect(a.calls).toContain(WAKE_IDS.sheet + ":on");
  });

  it.skipIf(!has("glslangValidator") || !has("naga"))("compiles as GLSL and as WGSL", () => {
    const spec = (wakeMaterial(CIRCUIT_LOOKS.grand) as unknown as { custom: Parameters<typeof createCustomShaderMaterial>[0] }).custom;
    const mat = createCustomShaderMaterial(spec, "td-wake-test"), dir = mkdtempSync(join(tmpdir(), "td-wake-"));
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
