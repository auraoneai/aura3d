/**
 * Consumer probes for the standard-material texture slots (three.js r187 parity, step 8). Each row of
 * STANDARD_SLOT_OPTION_ROWS names the parameter an option writes on the material a primitive is drawn with; the row's
 * two probe values must give two different observations there, through the real frame-input path. A map row's probe
 * values are handle ids: this file creates one real texture handle per id (a 1 x 1 and a 2 x 1 texture). This is not
 * pixel evidence: the rendered checks are tests/browser/parity-standard-slots*.spec.ts.
 */
import { describe, expect, it } from "vitest";
import { STANDARD_SLOT_OPTION_ROWS } from "../../../packages/engine/src/agent-api/compiler/optionCoverage";
import { createProductionRuntimePrimitiveEntries } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { createProductionRuntimeRendererInput } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { qrPrimitiveGeometryOptions } from "../../../packages/engine/src/agent-api/compiler/geometry";
import type { OptionCoverageRow } from "../../../packages/engine/src/contracts/compiler";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { camera } from "../../../packages/engine/src/agent-api/nodes/camera";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import type { AuraPrimitiveNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { TextureBinding, type RenderItem } from "../../../packages/rendering/src";

const qr = qrPrimitiveGeometryOptions(resolveQrFlags({}), undefined, {});
const HANDLES: Readonly<Record<string, ReturnType<typeof texture.data>>> = {
  "slot-a": texture.data({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }),
  "slot-b": texture.data({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]) })
};
const MAP_FIELDS = new Set(["displacementMap", "alphaMap", "lightMap"]);
/** A scalar only acts beside its map. */
const COMPANIONS: Readonly<Record<string, Record<string, unknown>>> = {
  displacementScale: { displacementMap: HANDLES["slot-a"] },
  displacementBias: { displacementMap: HANDLES["slot-a"] },
  lightMapIntensity: { lightMap: HANDLES["slot-a"] }
};
const BUILDERS: Readonly<Record<string, (options: never) => ReturnType<typeof material.pbr>>> = {
  "material.pbr": material.pbr,
  "material.metal": material.metal
};

function observe(row: OptionCoverageRow, probe: unknown): unknown {
  const value = MAP_FIELDS.has(row.field) ? HANDLES[(probe as { readonly id: string }).id] : probe;
  const spec = BUILDERS[row.builder]!({ ...COMPANIONS[row.field], [row.field]: value } as never);
  const node = primitives.box({ name: "probe", material: spec }).toJSON() as unknown as AuraPrimitiveNode;
  const snapshot = scene().camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0] })).add(node as never).toJSON();
  const entries = createProductionRuntimePrimitiveEntries([node], qr);
  const input = createProductionRuntimeRendererInput(snapshot, { width: 640, height: 360 } as HTMLCanvasElement, [], entries, 0, undefined, new Set(), { color: [0, 0, 0], intensity: 0 }, []);
  const item = [...(input.source.collectRenderItems?.() ?? [])][0] as RenderItem;
  const parameter = item.material!.getParameter(row.observation!.slice("standardSlot.".length));
  return parameter instanceof TextureBinding ? `${parameter.texture?.width}x${parameter.texture?.height}` : parameter;
}

describe("standard-material texture slot option probes", () => {
  it("has a row for each of the six options on material.pbr and material.metal", () => {
    expect(STANDARD_SLOT_OPTION_ROWS.map((row) => `${row.builder}.${row.field}`).sort()).toEqual(
      ["material.pbr", "material.metal"].flatMap((builder) => ["displacementMap", "displacementScale", "displacementBias", "alphaMap", "lightMap", "lightMapIntensity"].map((field) => `${builder}.${field}`)).sort()
    );
  });

  it.each(STANDARD_SLOT_OPTION_ROWS.map((row) => [`${row.builder}.${row.field}`, row] as const))("%s reaches its named parameter", (_name, row) => {
    const a = observe(row, row.probeValueA), b = observe(row, row.probeValueB);
    expect(a, `${row.observation} for A`).toBeDefined();
    expect(b, `${row.observation} for B`).toBeDefined();
    expect(a).not.toEqual(b);
  });

  it("pins the values the scalar options write", () => {
    const row = (field: string) => STANDARD_SLOT_OPTION_ROWS.find((candidate) => candidate.builder === "material.pbr" && candidate.field === field)!;
    expect(observe(row("displacementScale"), 0.25)).toBe(0.25);
    expect(observe(row("displacementBias"), -0.25)).toBe(-0.25);
    expect(observe(row("lightMapIntensity"), 2)).toBe(2);
    expect(observe(row("lightMap"), { id: "slot-b" })).toBe("2x1");
  });
});
