import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuraApp } from "@aura3d/engine";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types";
import { globalShaderSource } from "../../../packages/rendering/src/index";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { SKY_LOOKS, SKY_ORDER } from "../../../apps/showcase-teleoperator/src/look";
import { PUDDLE_GLSL, PUDDLE_WGSL, inPuddle, puddleDistance, wetStreet } from "../../../apps/showcase-teleoperator/src/puddles";
import { INTERSECTION_STRIDE_Z } from "../../../apps/showcase-teleoperator/src/rules";
import { SPRAY_BUDGETS, createRoadSpray } from "../../../apps/showcase-teleoperator/src/roadSpray";
import { buildGridDispatchScene, sfAsphaltMaterial } from "../../../apps/showcase-teleoperator/src/scene";

const DT = 1 / 60;
const spray = (tier: "full" | "small" | "minimal" = "full") => createRoadSpray({ id: "spray", tier, vehicles: 2, inPuddle, mist: [0.3, 0.3, 0.3] });

/** Nodes that record what is written to them. */
function recorder() {
  const log: string[] = [], shown = new Map<string, boolean>(), handles = new Map<string, unknown>();
  let matrices = new Float32Array(0);
  const get = (id: string) => {
    let handle = handles.get(id);
    if (!handle) handles.set(id, handle = {
      setVisible: (on: boolean) => { shown.set(id, on); log.push(id); },
      setPosition: () => { log.push(id); },
      setInstanceMatrices: (m: Float32Array) => { if (id.endsWith("rings")) matrices = m.slice(); log.push(id); },
      updateAttribute: () => { log.push(id); }
    });
    return handle;
  };
  return { log, shown, nodes: { get } as never, rings: () => matrices };
}

/** Drives slot 0 up the avenue in the inner lane and returns the furthest z. */
function drive(s: ReturnType<typeof spray>, nodes: never, speed: number, seconds: number, offsetZ = 0): number {
  let z = 0;
  for (let t = 0; t < seconds; t += DT) {
    z -= speed * DT;
    s.vehicle(0, DT, 3.4, z, 0, -1, speed, 1.8, 3.9);
    s.frame(nodes, DT, 0, 0, offsetZ);
  }
  return z;
}

describe("Grid Dispatch puddles", () => {
  it("lie in the lanes on both sides, never on a crossing, only on the wet skies", () => {
    let left = 0, right = 0;
    for (let z = -2000; z < 0; z += 0.5) for (let x = -10; x <= 10; x += 0.5) {
      if (!inPuddle(x, z)) continue;
      if (x < 0) left++; else right++;
      expect(Math.abs(z - INTERSECTION_STRIDE_Z * Math.round(z / INTERSECTION_STRIDE_Z))).toBeGreaterThan(9.7);
      expect(Math.abs(x)).toBeLessThan(10);
    }
    expect(left).toBeGreaterThan(300);
    expect(right).toBeGreaterThan(300);
    expect(SKY_ORDER.filter((id) => wetStreet(SKY_LOOKS[id]))).toEqual(["golden", "night"]);
  });

  it("the shader twins use the numbers of the tyre test", () => {
    const numbers = (code: string): string[] => code.replace(/vec2(<f32>)?|f32/g, "").match(/\d+\.\d+/g)!;
    expect(numbers(PUDDLE_WGSL)).toEqual(numbers(PUDDLE_GLSL));
    for (const n of ["0.618034", "0.754878", "0.56984"]) expect(PUDDLE_GLSL).toContain(n);
    expect(Number.isFinite(puddleDistance(3.4, -1e6))).toBe(true);
  });

  const tools = ["glslangValidator", "naga"].every((tool) => spawnSync(tool, ["--version"]).status === 0);
  it.skipIf(!tools)("the avenue compiles as GLSL and WGSL", () => {
    const authored = sfAsphaltMaterial(SKY_LOOKS.golden) as unknown as { readonly customMaterial?: AuraCustomMaterialSpec; readonly custom?: AuraCustomMaterialSpec };
    const spec = authored.customMaterial ?? authored.custom ?? (authored as unknown as AuraCustomMaterialSpec);
    const compiled = createCustomShaderMaterial(spec, "avenue"), dir = mkdtempSync(join(tmpdir(), "avenue-"));
    try {
      const pair = globalShaderSource(compiled.shaderKey)!, wgsl = compiled.sources.wgsl!, bind = (code: string) => injectPortableBindings(code, pair.portableBindings ?? []);
      const files = { "a.vert": pair.vertex, "a.frag": pair.fragment, "v.wgsl": bind(wgsl.vertex), "f.wgsl": bind(wgsl.fragment) };
      for (const [name, code] of Object.entries(files)) {
        writeFileSync(join(dir, name), code);
        const r = spawnSync(name.endsWith("wgsl") ? "naga" : "glslangValidator", [join(dir, name)], { encoding: "utf8" });
        expect(r.status, r.stdout + r.stderr).toBe(0);
      }
    } finally {
      compiled.dispose();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("tyre spray and puddle splashes", () => {
  it("throws one splash per puddle and trails mist at city speed", () => {
    const s = spray(), r = recorder(), end = drive(s, r.nodes, 15, 12);
    let puddles = 0;
    for (let row = Math.floor(end / 14); row < 0; row++) for (let z = row * 14; z < row * 14 + 14; z += 0.2) if (inPuddle(2.64, z) || inPuddle(4.16, z)) { puddles++; break; }
    expect(s.splashes).toBeGreaterThan(3);
    expect(s.splashes).toBeLessThanOrEqual(puddles + 1);
    expect(r.shown.get("spray-mist")).not.toBe(false);
    // under the three-a-second flash limit even flat out
    s.clear();
    drive(s, r.nodes, 38, 10);
    expect(s.splashes / 10).toBeLessThan(3);
  });

  it("stays silent when slow, placed or left out, and costs nothing once everything has landed", () => {
    const s = spray(), r = recorder();
    drive(s, r.nodes, 2, 10);
    for (let i = 0; i < 50; i++) s.vehicle(1, DT, 3.4, -i * 40, 0, -1, 20, 1.8, 4);
    for (let i = 0; i < 300; i++) s.vehicle(1, DT, 3.4, -i * 0.3, 0, -1, 20, 1.8, 4, 0);
    expect(s.splashes).toBe(0);
    expect(s.active).toBe(false);
    drive(s, r.nodes, 15, 4);
    for (let i = 0; i < 600; i++) s.frame(r.nodes, DT);
    expect(s.active).toBe(false);
    expect([...r.shown.values()].every((on) => !on)).toBe(true);
    r.log.length = 0;
    s.frame(r.nodes, DT);
    expect(r.log).toEqual([]);
  });

  it("draws world metres shifted into a scrolling street, replays the same after clear", () => {
    const a = spray(), b = spray(), ra = recorder(), rb = recorder();
    drive(a, ra.nodes, 15, 3);
    drive(b, rb.nodes, 15, 3, 100);
    const plain = ra.rings(), moved = rb.rings();
    expect(plain.length).toBe(SPRAY_BUDGETS.full.splash.rings! * 16);
    for (let o = 0; o < plain.length; o += 16) expect(moved[o + 14]! - plain[o + 14]!).toBeCloseTo(100, 3);
    a.clear();
    expect(a.active).toBe(false);
    drive(a, ra.nodes, 15, 3);
    expect([...ra.rings()]).toEqual([...plain]);
  });

  it("shrinks by tier and survives a change of sky", () => {
    expect([spray("full").nodes.length, spray("small").nodes.length, spray("minimal").nodes.length]).toEqual([8, 6, 2]);
    const s = spray(), app = createAuraApp(undefined, { scene: buildGridDispatchScene("golden").addMany([...s.nodes]), autoStart: false });
    try {
      drive(s, app.nodes as never, 15, 2);
      app.setScene(buildGridDispatchScene("night").addMany([...s.nodes]));
      s.clear();
      drive(s, app.nodes as never, 15, 2);
      expect(s.ids.every((id) => app.nodes.has(id))).toBe(true);
      app.setScene(buildGridDispatchScene("noon"));
      expect(() => s.frame(app.nodes, DT)).not.toThrow();
    } finally {
      app.dispose?.();
    }
  });
});
