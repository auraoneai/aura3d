import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraCustomMaterialSpec } from "../../../packages/engine/src/agent-api/nodes/types";
import { globalShaderSource } from "../../../packages/rendering/src/index";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { groundSpec } from "../../../apps/showcase-roadster-rush/src/art/ground";
import { hexToUnit } from "../../../apps/showcase-roadster-rush/src/art/look";
import { APEX_PLUME_SCROLL } from "../../../apps/showcase-roadster-rush/src/art/plume";
import { rushFor, towerGlassSpec } from "../../../apps/showcase-roadster-rush/src/render/towers";
import { APEX_PLAYER_WAKE, HERO_WAKE, PLAYER_WAKE_COLOR, TAIL_RIBBON_COLOR, WakeTrail, heroWakeIntensity, packEnds, wakeIntensity, wakeSpec, type WakeSegment } from "../../../apps/showcase-roadster-rush/src/render/wakes";

const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;
function compile(tool: string, files: Readonly<Record<string, string>>): void {
  const dir = mkdtempSync(join(tmpdir(), "flash-shader-"));
  try {
    for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source);
    const paths = Object.keys(files).map((name) => join(dir, name));
    for (const args of tool === "naga" ? paths.map((path) => [path]) : [paths]) {
      const r = spawnSync(tool, args, { encoding: "utf8" });
      expect(r.status, r.stdout + r.stderr).toBe(0);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const linear = (hex: string): number[] => hexToUnit(hex).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
const uniform = (spec: { readonly uniforms?: object }, name: string): unknown => ((spec.uniforms as Record<string, { value: unknown }>)[name])!.value;
const options = { life: APEX_PLAYER_WAKE.life, headWidth: APEX_PLAYER_WAKE.headWidth, tailWidth: APEX_PLAYER_WAKE.tailWidth };

/** Ribbon strength `back` metres behind the nozzle, read from the segments as the shader does. */
function strengthAt(segments: readonly WakeSegment[], nozzleZ: number, back: number): number {
  for (const s of segments) {
    const newer = s.center[2] + s.axis[2] / 2, older = s.center[2] - s.axis[2] / 2, k = (nozzleZ + back - newer) / (older - newer);
    if (k >= 0 && k <= 1) return s.strength + (s.endStrength - s.strength) * k;
  }
  return 0;
}

describe("Apex Overdrive flash safety (WCAG 2.3.1)", () => {
  it("the hero's ribbons keep a steady brightness while their points stream past the camera", () => {
    const trail = new WakeTrail(options.life, APEX_PLAYER_WAKE.segments), out: WakeSegment[] = [];
    const seen: Record<string, number[]> = { 1: [], 3: [], 6: [] };
    for (let i = 0; i < 240; i++) {
      const t = i / 120, z = -50 * t;
      trail.sample(0, 0.5, z, t);
      trail.segmentsFrom([0, 0.5, z], t, options, 1, out);
      if (t > 1) for (const back of [1, 3, 6]) seen[back]!.push(strengthAt(out, z, back));
    }
    for (const values of Object.values(seen)) {
      expect(Math.min(...values)).toBeGreaterThan(0.3);
      expect(Math.max(...values) - Math.min(...values)).toBeLessThan(0.02);
    }
  });

  it("packs both ends of a segment into one instance scale", () => {
    for (const [newer, older] of [[1, 0.8], [0.34, 0.05], [0, 0], [0.999, 1], [0.14, 0.14]] as const) {
      const packed = Math.fround(packEnds(newer, older));
      expect(packed).toBeGreaterThan(0);
      expect(Math.floor(packed) / 1000).toBeCloseTo(newer, 3);
      expect((packed - Math.floor(packed) - 0.1) / 0.8).toBeCloseTo(older, 3);
    }
  });

  it("the hero's ribbons glow softly, end before they pass under the lens and are not a saturated red", () => {
    for (const night of [1, 1.7]) expect(heroWakeIntensity(night)).toBeLessThan(wakeIntensity(night) * 0.4);
    const spec = wakeSpec(PLAYER_WAKE_COLOR, 0, [40, 90], true);
    expect(uniform(spec, "wakeNear")).toEqual([...HERO_WAKE.near]);
    expect(uniform(wakeSpec("#ff2a3c", 1, [140, 320]), "wakeNear")).toEqual([0, 0]);
    const [r, g, b] = linear(TAIL_RIBBON_COLOR) as [number, number, number], core = HERO_WAKE.core / heroWakeIntensity(1);
    expect((r + core) / (r + g + b + 3 * core)).toBeLessThan(0.8);
  });

  it("plumes breathe and scroll under three times a second", () => {
    // the noise repeats once a cell, the Rocket Send bands 9 / 2 pi times per scroll unit
    expect((APEX_PLUME_SCROLL * 9) / (2 * Math.PI)).toBeLessThan(3);
  });

  it("near city lights and tower windows are fully settled at road speed, and still at rest", () => {
    expect(rushFor(0)).toBe(0);
    expect(rushFor(18)).toBe(1);
    for (const source of [groundSpec(), towerGlassSpec("slab")]) for (const code of [source.glsl.fragment, source.wgsl!.fragment]) expect(code).toMatch(/blurNear = .*rush/);
  });

  it.skipIf(!has("glslangValidator") || !has("naga"))("the changed programs compile as GLSL and WGSL", () => {
    const specs = { wake: wakeSpec(PLAYER_WAKE_COLOR, 0, [40, 90], true), ground: groundSpec(), tower: towerGlassSpec("stepped") };
    for (const [name, spec] of Object.entries(specs)) {
      const material = createCustomShaderMaterial(spec as AuraCustomMaterialSpec, `apex-flash-${name}`);
      try {
        const pair = globalShaderSource(material.shaderKey)!;
        compile("glslangValidator", { "p.vert": pair.vertex, "p.frag": pair.fragment });
        const wgsl = material.sources.wgsl!;
        compile("naga", { "v.wgsl": injectPortableBindings(wgsl.vertex, pair.portableBindings ?? []), "f.wgsl": injectPortableBindings(wgsl.fragment, pair.portableBindings ?? []) });
      } finally {
        material.dispose();
      }
    }
  });
});
