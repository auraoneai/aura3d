import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { cachedBotanicalTree, createMeadowInteractiveGrass } from "../../../examples/where-the-wind-wanders-port/art/wave3Meadow";
import { SAIL_RADIUS } from "../../../examples/where-the-wind-wanders-port/camera-clearance";
import { GRASS, MeadowKick } from "../../../examples/where-the-wind-wanders-port/meadowKick";
import { COTTAGE_TINT, IDOL_SAIL_REACH, PETAL_SHADE, PORTRAIT_SAIL_SCALE, clearingTree, isPortrait } from "../../../examples/where-the-wind-wanders-port/phoneView";
import { buildTerrain } from "../../../examples/where-the-wind-wanders-port/terrain";
import { PrintTrail, groundSampler } from "../../../examples/where-the-wind-wanders-port/waterTrail";
import { windSpec } from "../../../examples/where-the-wind-wanders-port/world";
import { BEFORE, NOW, phoneFilm } from "./phoneFilm";

type Spec = Parameters<typeof createCustomShaderMaterial>[0] & { readonly uniforms: Record<string, { readonly value: unknown }>; readonly glsl: { readonly fragment: string }; readonly wgsl: { readonly fragment: string } };
const custom = (material: unknown): Spec => (material as { custom: Spec }).custom;
const tree = cachedBotanicalTree("aspen", "spring", 419);

describe("the walk on a phone", () => {
  it("is for frames taller than wide only, and every switch rests at 0", () => {
    expect([390 / 844, 0.99, 1, 4 / 3, 16 / 9].map(isPortrait)).toEqual([true, true, false, false, false]);
    expect(windSpec().uniforms!.turfCalm).toEqual({ type: "f32", value: 0 });
    for (const material of [tree.leavesMaterial, tree.barkMaterial]) {
      const now = custom(clearingTree(material));
      expect(now.uniforms.u_nearClear!.value).toBe(0);
      // The engine's shader still fits: only the guarded line is new, in both languages.
      expect(now.glsl.fragment).toContain("if (u_nearClear > 0.0 &&");
      expect(now.wgsl.fragment).toContain("if (aura.u_nearClear > 0.0 &&");
      expect(now.glsl.fragment.replace(/\n  if \(u_nearClear > 0\.0[^\n]+/, "")).toBe(custom(material).glsl.fragment);
      expect(now.wgsl.fragment.replace(/\n  if \(aura\.u_nearClear > 0\.0[^\n]+/, "")).toBe(custom(material).wgsl.fragment);
    }
    expect(clearingTree({ custom: { glsl: { vertex: "", fragment: "x" } } })).toEqual({ custom: { glsl: { vertex: "", fragment: "x" } } });
  });

  it("draws the sails no further out than the camera steers round them", () => {
    expect(IDOL_SAIL_REACH * PORTRAIT_SAIL_SCALE).toBeCloseTo(SAIL_RADIUS, 6);
  });

  it("presses soft prints close to the turf, and the old ones again in a wide frame", () => {
    const sample = groundSampler(buildTerrain()), prints = new PrintTrail(4, sample), g = new Float32Array(7);
    for (let i = 0; i < 4; i++) prints.press(-12 + i, 6, 0.4);
    const wide = [prints.positions.slice(), prints.normals.slice(), prints.tint.slice()], darkest = (): number => {
      let low = 1;
      for (let v = 0; v < prints.tint.length; v += 3) { sample(prints.positions[v]!, prints.positions[v + 2]!, g); low = Math.min(low, prints.tint[v + 1]! / g[5]!); }
      return low;
    };
    expect(darkest()).toBeLessThan(0.3);
    prints.setSoft(true);
    expect(darkest()).toBeGreaterThan(0.7);
    expect(darkest()).toBeLessThan(0.8);
    prints.setSoft(false);
    expect([prints.positions, prints.normals, prints.tint]).toEqual(wide);
  });

  it("deepens the petals, not the grass, and tones the cottage down without a hue of its own", () => {
    const wide = new MeadowKick("full"), phone = new MeadowKick("full");
    phone.petalShade = PETAL_SHADE;
    for (const kick of [wide, phone]) kick.kick(-12, 4, 0);
    expect(phone.matrices).toEqual(wide.matrices);
    for (let i = 0; i < 26; i++) expect(phone.rgba[i * 4]! / wide.rgba[i * 4]!).toBeCloseTo(i % 4 === 3 ? 1 : PETAL_SHADE, 5);
    // Still far redder than the blades round them.
    expect(phone.rgba[0]! / phone.rgba[1]!).toBeGreaterThan((GRASS[0] / GRASS[1]) * 2);
    const [r, , b] = [1, 3, 5].map((i) => parseInt(COTTAGE_TINT.slice(i, i + 2), 16)) as [number, number, number];
    expect(r - b).toBeLessThan(12);
  });

  it.skipIf(spawnSync("glslangValidator", ["--version"]).status !== 0)("compiles the changed programs as GLSL ES 3.00", () => {
    const grass = createMeadowInteractiveGrass(0.4).node.toJSON() as unknown as { material: unknown }, dir = mkdtempSync(join(tmpdir(), "phone-view-"));
    try {
      for (const [name, spec] of [["leaves", custom(clearingTree(tree.leavesMaterial))], ["bark", custom(clearingTree(tree.barkMaterial))], ["foliage", windSpec()], ["grass", custom(grass.material)]] as const) {
        const material = createCustomShaderMaterial(spec, `phone-${name}`);
        writeFileSync(join(dir, `${name}.frag`), material.sources.glsl.fragment);
        material.dispose();
        const { status, stdout } = spawnSync("glslangValidator", [join(dir, `${name}.frag`)], { encoding: "utf8" });
        expect(status, `${name}: ${stdout}`).toBe(0);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("flashed where the recording did: on the first steps, and past the trees by the jetty", () => {
    expect(phoneFilm(0, 4, BEFORE).area).toBeGreaterThan(0.25);
    expect(phoneFilm(21, 25, BEFORE).area).toBeGreaterThan(0.25);
  }, 60_000);

  it.each([[0, 6], [21, 26.5], [27, 32]] as const)("does not from %s to %s s, petals and all", (from, to) => {
    const { area, spans } = phoneFilm(from, to, NOW, { petals: true });
    expect(spans).toEqual([]);
    expect(area).toBeLessThan(0.18);
  }, 60_000);
});
