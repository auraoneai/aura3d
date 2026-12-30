import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../../packages/rendering/src/index";
import { agxToneMapping } from "../../../../packages/rendering/src/post/ToneOperators";
import { createNativeShaderSources } from "../../../../packages/rendering/src/WebGPUDevice";
import { PORTRAIT_WOOD, WALL_BROWN, vintageMahoganyWainscotShaderSpec } from "../../src/art/hallShaders";

type V = [number, number, number];
const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;
const luma = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
const MIX = /wood = mix\(wood, vec3(?:<f32>)?\(([^)]+)\) \* dot\(wood, vec3(?:<f32>)?\(([^)]+)\)\), ([\d.]+) \* \(1\.0 - smoothstep\(([\d.]+), ([\d.]+), (?:aura\.u_)?projectionMatrix\[1\]\[1\] \/ (?:aura\.u_)?projectionMatrix\[0\]\[0\]\)\)\);/;
const numbers = (source: string): number[] => MIX.exec(source)!.slice(1).flatMap((part) => part.split(",").map(Number));

/** The wood colour as the shader mixes it, from the numbers in its source. */
function shaded(source: string, wood: V, aspect: number): V {
  const [r, g, b, , , , share, full, none] = numbers(source) as [number, number, number, number, number, number, number, number, number];
  const t = Math.min(1, Math.max(0, (aspect - full) / (none - full))), k = share * (1 - t * t * (3 - 2 * t)), light = luma(wood);
  return wood.map((v, i) => v * (1 - k) + [r, g, b][i]! * light * k) as V;
}

/** The scanner's red measure of a lit colour, through the tone curve, contrast, saturation and vibrance of this game. */
function redStep(lit: V): number {
  const display = agxToneMapping(lit, 0.98).map((v) => Math.min(1, Math.max(0, (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 1.15 - 0.075)));
  const l = luma(display), away = Math.min(1, display.reduce((sum, v) => sum + Math.abs(v - l), 0)), saturation = 1.15 + 0.22 * (1 - away);
  const [r, g, b] = display.map((v) => { const c = Math.min(1, Math.max(0, l + (v - l) * saturation)); return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as V;
  return (r - g - b) * 320;
}

describe("bank shot wall wood on a phone", () => {
  const spec = vintageMahoganyWainscotShaderSpec(), sources = [spec.glsl!.fragment!, spec.wgsl!.fragment!];
  const woods: V[] = [[0.12, 0.044, 0.019], [0.185, 0.066, 0.026], [0.24, 0.094, 0.037]];

  it("leaves 16:9, and every frame at least as wide as high, exactly as it was", () => {
    for (const source of sources) for (const wood of woods) for (const aspect of [16 / 9, 4 / 3, 1]) expect(shaded(source, wood, aspect)).toEqual(wood);
  });

  it("is browner in portrait at the same brightness, still warm, and far less of a red step", () => {
    for (const source of sources) for (const wood of woods) {
      const brown = shaded(source, wood, 390 / 844), light: V = [0.6, 0.42, 0.22];
      expect(luma(brown)).toBeCloseTo(luma(wood), 4);
      expect(brown[0]).toBeGreaterThan(brown[1] * 1.4);
      expect(brown[1]).toBeGreaterThan(brown[2] * 1.4);
      const lit = (c: V): V => c.map((v, i) => v * light[i]!) as V;
      expect(redStep(lit(brown))).toBeLessThan(redStep(lit(wood)) * 0.75);
    }
    expect(numbers(sources[0]!)).toEqual(numbers(sources[1]!));
    expect(PORTRAIT_WOOD.full).toBeGreaterThan(390 / 844);
  });

  it("is a little browner in every frame at the same brightness, so a lit strip is less of a red step", () => {
    const mahogany: V[] = [[0.068, 0.024, 0.012], [0.185, 0.066, 0.026], [0.285, 0.118, 0.046]], light: V = [0.6, 0.42, 0.22];
    for (const source of sources) {
      const tones = [...source.matchAll(/mahog(?:Dark|Rich|Gold) = vec3(?:<f32>)?\(([^)]+)\)/g)].map((m) => m[1]!.split(",").map(Number) as V);
      expect(tones).toHaveLength(3);
      tones.forEach((tone, i) => {
        const was = mahogany[i]!, lit = (c: V): V => c.map((v, k) => v * light[k]!) as V;
        expect(luma(tone)).toBeCloseTo(luma(was), 3);
        expect(tone[0]).toBeGreaterThan(tone[1] * 1.8);
        expect(tone[0]).toBeLessThan(was[0]);
        if (i > 0) expect(redStep(lit(tone))).toBeLessThan(redStep(lit(was)) * 0.9);
      });
    }
    // On the recorded widescreen clip 0.2 of the way left up to 0.15 of the window flashing in red, 0.4 under 0.05.
    expect(WALL_BROWN).toBeGreaterThanOrEqual(0.4);
  });

  it("compiles in both shader languages as the engine builds them", () => {
    const folder = mkdtempSync(join(tmpdir(), "bank-wood-")), shader = createCustomShaderMaterial(spec);
    try {
      const pair = globalShaderSource(shader.shaderKey)!, native = createNativeShaderSources({ ...pair, label: "wainscot" });
      expect(native.fragment).toContain("u_projectionMatrix");
      const check = (tool: string, args: string[]): void => { const { status, stdout, stderr } = spawnSync(tool, args, { cwd: folder, encoding: "utf8" }); expect(status, stdout + stderr).toBe(0); };
      writeFileSync(join(folder, "wood.vert"), pair.vertex);
      writeFileSync(join(folder, "wood.frag"), pair.fragment);
      if (has("glslangValidator")) check("glslangValidator", ["-l", "wood.vert", "wood.frag"]);
      if (has("naga")) for (const source of [native.vertex, native.fragment]) { writeFileSync(join(folder, "wood.wgsl"), source); check("naga", ["wood.wgsl"]); }
    } finally { shader.dispose(); rmSync(folder, { recursive: true, force: true }); }
  });
});
