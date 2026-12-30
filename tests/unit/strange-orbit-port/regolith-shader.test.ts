import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { globalShaderSource } from "../../../packages/rendering/src";
import { injectPortableBindings } from "../../../packages/rendering/src/WebGPUDevice";
import { IDOL_BIKE_CLEARCOAT_OVERRIDES, IDOL_RIDER_OVERRIDES, PORTRAIT_BIKE_OVERRIDES, PORTRAIT_RIDER_OVERRIDES, createIdolBikeBodyNode } from "../../../apps/showcase-strange-orbit-port/src/art/idolModels";
import { boostWarpSpec, lunarDustSpec, planetRingSpec, regolithSpec, ringCalmFor, trackSpec } from "../../../apps/showcase-strange-orbit-port/src/materials";

const has = (tool: string): boolean => spawnSync(tool, ["--version"]).status === 0;

describe("the player's bike on a phone", () => {
  it("only loses shine: no tint, no transparency, the same metal and edge colour", () => {
    for (const [wide, phone] of [[IDOL_BIKE_CLEARCOAT_OVERRIDES[0], PORTRAIT_BIKE_OVERRIDES[0]], [IDOL_RIDER_OVERRIDES[0], PORTRAIT_RIDER_OVERRIDES[0]]] as const) {
      expect(Object.keys(phone).sort()).toEqual(Object.keys(wide).sort());
      expect([phone.metallic, phone.rim.color, phone.rim.power]).toEqual([wide.metallic, wide.rim.color, wide.rim.power]);
      expect(phone.roughness).toBeGreaterThan(wide.roughness);
      expect(phone.clearcoat).toBeLessThan(wide.clearcoat);
      expect(phone.rim.intensity).toBeLessThan(wide.rim.intensity);
    }
  });

  it("can be reached by id inside its group, and the glass ghost is left alone", () => {
    const { children } = createIdolBikeBodyNode({ id: "rider-0-model", key: "cgBikeMotoSol", castShadow: true }).toJSON() as unknown as { children: { runtime?: { id: string }; materialOverrides?: unknown }[] };
    expect(children[0]!.runtime?.id).toBe("rider-0-model-idol");
    expect(children[0]!.materialOverrides).toEqual(IDOL_BIKE_CLEARCOAT_OVERRIDES);
  });
});

describe("the planet ring on a phone", () => {
  it("evens out the fine stripes in portrait only, alike in both shader languages", () => {
    expect([16 / 9, 4 / 3, 1].map(ringCalmFor)).toEqual([0, 0, 0]);
    const calm = ringCalmFor(390 / 844), { glsl, wgsl, uniforms } = planetRingSpec([-880, 70, 120], 260, 330, 530);
    expect(uniforms!.ringCalm).toEqual({ type: "f32", value: 0 });
    for (const [source, name] of [[glsl!.fragment, "ringCalm"], [wgsl!.fragment, "aura.u_ringCalm"]] as const) expect(source!.split(`, 0.5, ${name})`)).toHaveLength(3);
    for (const [source, name] of [[glsl!.fragment, "ringCalm"], [wgsl!.fragment, "aura.u_ringCalm"]] as const) {
      expect(source).toContain(`gap = 1.0 - 0.85 * ${name};`);
      expect(source!.match(/1\.0 - 0\.(?:88|68) \* gap \* exp/g)).toHaveLength(2);
    }
    // The wide gap is under half as deep, and still the darkest line of the ring.
    const gap = 0.88 * (1 - 0.85 * calm);
    expect(gap / 0.88).toBeLessThan(0.5);
    expect(1 - gap).toBeLessThan((0.55 + 0.45 * (0.5 - 0.5 * (1 - calm))) / (0.55 + 0.45 * (0.5 + 0.5 * (1 - calm))));
    // Light of the ring (tone times cover) over dark sky at the crest and in the trough of a stripe.
    const light = (band: number): number => { const b = band + (0.5 - band) * calm, cover = (0.55 + 0.45 * b) * 0.88; return 0.12 + (0.85 * (0.62 + 0.46 * b) * 1.26 - 0.12) * cover; };
    const wide = (0.12 + (0.85 * 1.08 * 1.26 - 0.12) * 0.88) - (0.12 + (0.85 * 0.62 * 1.26 - 0.12) * 0.55 * 0.88);
    expect((light(1) - light(0)) / wide).toBeLessThan(0.35);
    expect(light(1) - light(0)).toBeGreaterThan(0.1);
  });
});

describe.skipIf(!has("glslangValidator") || !has("naga"))("Craterline's changed programs", () => {
  for (const [name, spec] of [["regolith", regolithSpec(1)], ["speed-lines", boostWarpSpec()], ["dust", lunarDustSpec()], ["planet-ring", planetRingSpec([-880, 70, 120], 260, 330, 530)], ["road", trackSpec("gouache")], ["road-original", trackSpec("original")]] as const) {
    it(name + " compiles as GLSL and as WGSL", () => {
      const material = createCustomShaderMaterial(spec, "so-live-" + name), dir = mkdtempSync(join(tmpdir(), "so-wgsl-"));
      try {
        const run = (tool: string, files: Record<string, string>, together: boolean): void => {
          const paths = Object.entries(files).map(([file, source]) => { const path = join(dir, file); writeFileSync(path, source); return path; });
          for (const args of together ? [paths] : paths.map((path) => [path])) {
            const r = spawnSync(tool, args, { encoding: "utf8" });
            expect(r.status, r.stdout + r.stderr).toBe(0);
          }
        };
        const pair = globalShaderSource(material.shaderKey)!, { glsl, wgsl } = material.sources;
        run("glslangValidator", { "p.vert": glsl.vertex, "p.frag": glsl.fragment }, true);
        run("naga", { "v.wgsl": injectPortableBindings(wgsl!.vertex, pair.portableBindings ?? []), "f.wgsl": injectPortableBindings(wgsl!.fragment, pair.portableBindings ?? []) }, false);
      } finally { material.dispose(); rmSync(dir, { recursive: true, force: true }); }
    });
  }
});
