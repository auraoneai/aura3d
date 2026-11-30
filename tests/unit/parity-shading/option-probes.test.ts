/**
 * Consumer probes for the options documented in docs/api/parity-shading-models.md. Each row of
 * CLASSIC_MATERIAL_OPTION_ROWS names what an option changes on the compiled material; the row's two probe values must
 * give two different observations there. This is not pixel evidence: the rendered checks are
 * tests/browser/parity-shading-models*.spec.ts.
 */
import { describe, expect, it } from "vitest";
import { CLASSIC_MATERIAL_OPTION_ROWS } from "../../../packages/engine/src/agent-api/compiler/optionCoverage";
import { createProductionRuntimePrimitiveEntries } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { upgradeCustomMaterialTextures } from "../../../packages/engine/src/agent-api/compiler/customTextures";
import type { AuraCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { OptionCoverageRow } from "../../../packages/engine/src/contracts/compiler";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { TextureBinding } from "../../../packages/rendering/src";

const asset = (id: string) => ({ kind: "aura-asset-ref", type: "texture", format: "png", id, url: `/aura-option-probe/${id}.png` }) as never;

/** Options a field needs beside it before it has any effect. */
const COMPANIONS: Readonly<Record<string, Record<string, unknown>>> = {
  reflectivity: { envMap: asset("env") },
  refractionRatio: { envMap: asset("env"), envMapMode: "refraction" },
  envMapMode: { envMap: asset("env") },
  combine: { envMap: asset("env") },
  lightMapIntensity: { lightMap: asset("bake") },
  aoMapIntensity: { aoMap: asset("ao") },
  texCoords: { map: asset("colour") },
  normalMapType: { normalMap: asset("normal") },
  normalScale: { normalMap: asset("normal") },
  emissiveIntensity: { emissive: "#ffffff" },
  displacementScale: { displacementMap: asset("height") },
  displacementBias: { displacementMap: asset("height") },
  bumpScale: { bumpMap: asset("height") },
  gradientMapFilter: { gradientMap: asset("ramp") }
};

const BUILDERS: Readonly<Record<string, (options: never) => ReturnType<typeof material.basic>>> = {
  "material.basic": material.basic,
  "material.lambert": material.lambert,
  "material.phong": material.phong,
  "material.toon": material.toon
};

async function observe(row: OptionCoverageRow, value: unknown): Promise<unknown> {
  const spec = BUILDERS[row.builder]!({ ...COMPANIONS[row.field], [row.field]: value } as never);
  const entries = createProductionRuntimePrimitiveEntries([primitives.box({ material: spec }).toJSON()]);
  const compiled = entries[0]!.resources[0]!.material as AuraCustomShaderMaterial;
  try {
    const observation = row.observation!.slice("classicMaterial.".length);
    if (observation === "fragment") return compiled.sources.glsl.fragment;
    if (observation === "cullMode") return compiled.renderState.cullMode;
    if (observation === "blend") return compiled.renderState.blend;
    if (observation.startsWith("uniform.")) return compiled.getParameter(observation.slice("uniform.".length));
    if (observation.startsWith("texture.")) {
      // The real asset path with an injected image loader: each url yields an image of its own size.
      const requested: string[] = [];
      await upgradeCustomMaterialTextures(entries, () => undefined, async (url) => {
        requested.push(url);
        return { width: url.includes("map-b") ? 2 : 1, height: 1, close() { /* owned by the test */ } } as never;
      });
      const binding = compiled.getParameter(observation.slice("texture.".length));
      if (!(binding instanceof TextureBinding) || !binding.texture) throw new Error(`${row.builder}.${row.field}: no texture bound`);
      return { requested: requested.filter((url) => url.includes("/map-")), width: binding.texture.width, colorSpace: binding.texture.colorSpace };
    }
    throw new Error(`No classic material consumer for ${row.observation}`);
  } finally {
    compiled.dispose();
  }
}

const rows = CLASSIC_MATERIAL_OPTION_ROWS.map((row) => [`${row.builder}.${row.field}`, row] as const);

describe("parity: classic material option probes", () => {
  it("covers the four builders", () => {
    expect(rows.length).toBeGreaterThanOrEqual(45);
    expect([...new Set(CLASSIC_MATERIAL_OPTION_ROWS.map((row) => row.builder))].sort()).toEqual(["material.basic", "material.lambert", "material.phong", "material.toon"]);
    for (const [, row] of rows) expect(row.observation).toMatch(/^classicMaterial\.(uniform\.u_\w+|texture\.u_\w+|fragment|cullMode|blend)$/);
  });

  it.each(rows)("%s changes its named consumer", async (_key, row) => {
    const a = await observe(row, row.probeValueA);
    const b = await observe(row, row.probeValueB);
    expect(a).not.toBeUndefined();
    expect(b).not.toBeUndefined();
    expect(a).not.toEqual(b);
  });

  it("pins outcomes, not only a difference", async () => {
    const row = (builder: string, field: string) => CLASSIC_MATERIAL_OPTION_ROWS.find((r) => r.builder === builder && r.field === field)!;
    expect(await observe(row("material.phong", "shininess"), 80)).toBe(80);
    expect(await observe(row("material.basic", "side"), "double")).toBe("none");
    expect(await observe(row("material.basic", "transparent"), true)).toBe(true);
    expect(await observe(row("material.basic", "alphaTest"), 0.5)).toBe(0.5);
    // A colour map asset is uploaded as sRGB; a data map is not.
    expect(await observe(row("material.basic", "map"), row("material.basic", "map").probeValueB)).toMatchObject({ width: 2, colorSpace: "srgb" });
    expect(await observe(row("material.basic", "aoMap"), row("material.basic", "aoMap").probeValueB)).toMatchObject({ width: 2, colorSpace: "linear" });
    expect(await observe(row("material.lambert", "normalMap"), row("material.lambert", "normalMap").probeValueA)).toMatchObject({ width: 1, colorSpace: "linear" });
    expect(await observe(row("material.toon", "gradientMapFilter"), "linear")).toContain("textureLod(u_clGradientMap");
  });
});
