import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FilmScanner } from "../../../packages/aura3d-cli/src/film-qa/scanner";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { LOOKS } from "../../../examples/roadster-hours-port/look";
import { strataSpec, terrainSpec } from "../../../examples/roadster-hours-port/materials";
import { WALL_CALM, WALL_GREY, WALL_KEEP } from "../../../examples/roadster-hours-port/shaders";

const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;
type Rgb = readonly [number, number, number];
/** Light and dark rock bands as displayed (sRGB), read from the real-GPU frames of Redline that failed the flash check. */
const WALLS: Readonly<Record<string, readonly [Rgb, Rgb]>> = { sunlit: [[207, 118, 74], [174, 83, 54]], shaded: [[119, 43, 20], [86, 13, 4]] };
const linear = (v: number): number => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const encode = (v: number): number => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

/** Bands crossing every spot six times a second; `margin` widens their contrast beyond what was read. */
function passes(pair: readonly [Rgb, Rgb], near: boolean, margin = 1.25): boolean {
  const scanner = new FilmScanner(64, 48, 60), frame = new Uint8Array(64 * 48 * 3);
  const [a, b] = pair.map((c) => c.map(linear)) as [number[], number[]];
  const state = (k: number): number[] => {
    const share = 0.5 + (k - 0.5) * margin * (near ? WALL_KEEP : 1), c = a.map((v, i) => Math.max(0, b[i]! + (v - b[i]!) * share));
    const grey = 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
    return c.map((v) => encode(near ? v + (grey - v) * WALL_GREY : v));
  };
  const light = state(1), dark = state(0);
  for (let f = 0; f < 120; f++) {
    for (let y = 0; y < 48; y++) for (let x = 0, c = ((y / 24 + f / 10) % 1) < 0.5 ? light : dark; x < 64; x++) frame.set(c, (y * 64 + x) * 3);
    scanner.push(frame);
  }
  return scanner.finish("walls").passed;
}

describe("Saltwind canyon walls (flash safety)", () => {
  it.each(Object.keys(WALLS))("the %s wall fails the scanner at full contrast and passes near the camera", (name) => {
    expect(passes(WALLS[name]!, false)).toBe(false);
    expect(passes(WALLS[name]!, true)).toBe(true);
  });

  it("keeps the rock bands on distant walls", () => {
    expect(WALL_CALM[0]).toBeGreaterThanOrEqual(50);
    expect(WALL_CALM[1]).toBeLessThanOrEqual(200);
  });

  it.skipIf(!has("glslangValidator") || !has("naga"))("terrain and strata compile as GLSL and as WGSL", () => {
    for (const [name, spec] of [["terrain", terrainSpec(LOOKS.redline!)], ["strata", strataSpec(LOOKS.redline!)]] as const) {
      const mat = createCustomShaderMaterial(spec, "rh-walls-" + name), dir = mkdtempSync(join(tmpdir(), "rh-walls-"));
      try {
        const pair = globalShaderSource(mat.shaderKey)!, { wgsl } = mat.sources;
        const file = (path: string, source: string): string => { writeFileSync(join(dir, path), source); return join(dir, path); };
        const check = (tool: string, args: string[]): void => { const r = spawnSync(tool, args, { encoding: "utf8" }); expect(r.status, name + r.stdout + r.stderr).toBe(0); };
        check("glslangValidator", [file("p.vert", pair.vertex), file("p.frag", pair.fragment)]);
        check("naga", [file("v.wgsl", injectPortableBindings(wgsl!.vertex, pair.portableBindings ?? []))]);
        check("naga", [file("f.wgsl", injectPortableBindings(wgsl!.fragment, pair.portableBindings ?? []))]);
      } finally { mat.dispose(); rmSync(dir, { recursive: true, force: true }); }
    }
  });
});
