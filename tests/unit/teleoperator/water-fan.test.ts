import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAuraApp, scene } from "@aura3d/engine";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types";
import { globalShaderSource } from "../../../packages/rendering/src/index";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { GRID_SPRAY } from "../../../apps/showcase-teleoperator/src/puddles";
import { createRoadSpray } from "../../../apps/showcase-teleoperator/src/roadSpray";
import { FAN, createWaterFan, fanTint, waterFanMaterial } from "../../../apps/showcase-teleoperator/src/waterFan";
import { streakAt } from "./sprayFilm";

const MIST = [0.46, 0.45, 0.47] as const, ROWS = 6;

describe("Grid Dispatch water fan", () => {
  const cover = (row: number): { readonly mean: number; readonly rim: number; readonly dark: number } => {
    let sum = 0, count = 0, rim = 0, dark = 1;
    for (let seed = 0; seed < 25; seed++) for (let x = -0.95; x < 1; x += 0.1) for (let y = -0.95; y < 1; y += 0.1) {
      const [tone, a] = streakAt(seed, row, ROWS, x, y, 1, 1);
      sum += a; count++; dark = Math.min(dark, tone);
    }
    for (let seed = 0; seed < 25; seed++) for (let k = -1; k <= 1; k += 0.1) rim = Math.max(rim, streakAt(seed, row, ROWS, k, 1, 1, 1)[1], streakAt(seed, row, ROWS, 1, k, 1, 1)[1]);
    return { mean: sum / count, rim, dark };
  };

  it("is see-through, thins out towards the top, ends without an edge and has no dark side", () => {
    const rows = Array.from({ length: ROWS }, (_, row) => cover(row));
    expect(rows[0]!.mean).toBeLessThan(rows[ROWS - 1]!.mean * 0.75);
    for (const { mean, rim, dark } of rows) {
      expect(mean).toBeLessThan(0.3);
      expect(rim).toBeLessThan(0.02);
      expect(dark).toBeGreaterThan(0.85);
    }
    // nothing is left on the water line, and it is never brighter than the mist
    expect(streakAt(3, 5, ROWS, 0, 0, 0, 1)[1]).toBe(0);
    fanTint(MIST).forEach((v, k) => expect(v).toBeLessThanOrEqual(MIST[k]!));
  });

  it("puts one streak on every point of the moving sheet, drawn along the water's path", () => {
    const fan = createWaterFan("fan", 1, 2, ROWS, MIST), sheet = new Float32Array(3 * ROWS * 3);
    for (let i = 0; i < 3 * ROWS; i++) sheet.set([Math.floor(i / ROWS), 1 - (i % ROWS) / 5, 0], i * 3);
    fan.follow(sheet);
    for (let i = 0; i < 3 * ROWS; i++) for (let corner = 0; corner < 4; corner++) {
      const o = i * 12 + corner * 3;
      expect([...fan.centres.slice(o, o + 3)]).toEqual([...sheet.slice(i * 3, i * 3 + 3)]);
      expect(fan.axes[o + 1]).toBeCloseTo(FAN.length, 5);
    }
    fan.follow(new Float32Array(sheet.length)); // a sheet that has not left the road yet
    expect([...fan.axes].every(Number.isFinite)).toBe(true);
  });

  it("replaces the lit sheet only where a game asks for it, under the same node ids, and draws in a real scene", () => {
    const inPuddle = (_x: number, z: number): boolean => z < -3 && z > -6;
    const make = (o: object) => createRoadSpray({ id: "s", tier: "full", vehicles: 1, inPuddle, mist: MIST, ...o });
    const thin = make(GRID_SPRAY), lit = make({});
    expect(thin.ids).toEqual(lit.ids);
    expect(JSON.stringify(lit.nodes)).not.toContain("fanColor");
    expect(JSON.stringify(thin.nodes)).toContain("fanColor");
    const app = createAuraApp(undefined, { scene: scene().addMany([...thin.nodes]), autoStart: false });
    try {
      for (let i = 0, z = 0; i < 60; i++) { z -= 0.25; thin.vehicle(0, 1 / 60, 3, z, 0, -1, 15, 1.83, 3.9); thin.frame(app.nodes as never, 1 / 60); }
      expect(thin.splashes).toBeGreaterThan(0);
      expect(() => thin.setMist(app.nodes as never, [0.17, 0.18, 0.22])).not.toThrow();
    } finally {
      app.dispose?.();
    }
  });

  const tools = ["glslangValidator", "naga"].every((tool) => spawnSync(tool, ["--version"]).status === 0);
  it.skipIf(!tools)("compiles as GLSL and WGSL", () => {
    const authored = waterFanMaterial(MIST) as unknown as { readonly customMaterial?: AuraCustomMaterialSpec; readonly custom?: AuraCustomMaterialSpec };
    const compiled = createCustomShaderMaterial(authored.customMaterial ?? authored.custom ?? (authored as unknown as AuraCustomMaterialSpec), "fan"), dir = mkdtempSync(join(tmpdir(), "fan-"));
    try {
      const pair = globalShaderSource(compiled.shaderKey)!, wgsl = compiled.sources.wgsl!, bind = (code: string) => injectPortableBindings(code, pair.portableBindings ?? []);
      for (const [name, code] of Object.entries({ "a.vert": pair.vertex, "a.frag": pair.fragment, "v.wgsl": bind(wgsl.vertex), "f.wgsl": bind(wgsl.fragment) })) {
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
