import { describe, expect, it } from "vitest";
import { RectAreaLight } from "@aura3d/scene";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import "../../../packages/rendering/src/lanes/prd03";
import "../../../packages/rendering/src/lanes/prd04";
import "../../../packages/rendering/src/lanes/prd06";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import type { ProgramFeatures } from "../../../packages/rendering/src/contracts/program";
import { createClusteredForwardLighting } from "../../../packages/rendering/src/ClusteredForwardLighting";
import { collectLight, type CollectedLight } from "../../../packages/rendering/src/LightCollector";
import { rectBudgetCapCells, RECT_CELL_SPAN, RECT_MAX_CELLS, rectQuadratureAxis } from "../../../packages/rendering/src/lighting/RectIntegration";
import { LightUniforms, packedRectSampleBudget } from "../../../packages/rendering/src/LightUniforms";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createGeneratedPbrProgram, type GeneratedPbrDescriptor } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";

const flags = createTrustedQrFlags({});

function authoredRect(width = 2, height = 1): RectAreaLight {
  const rect = new RectAreaLight("budget-panel");
  rect.width = width;
  rect.height = height;
  rect.transform.updateWorld(undefined, true);
  return rect;
}

function collectedRect(overrides: Partial<CollectedLight> = {}): CollectedLight {
  const source = authoredRect();
  return {
    kind: "rect-area",
    color: [1, 1, 1],
    intensity: 4,
    position: [0, 0, 3],
    direction: [0, 0, -1],
    right: [1, 0, 0],
    up: [0, 1, 0],
    range: 12,
    width: 2,
    height: 1,
    spotAngle: 0,
    penumbra: 0,
    castsShadow: false,
    layerMask: 0xffffffff,
    source,
    ...overrides
  };
}

describe("RectAreaLight.sampleBudget authoring", () => {
  it("defaults to the full adaptive budget and round-trips integers >= 4", () => {
    const rect = authoredRect();
    expect(rect.sampleBudget).toBeUndefined();
    rect.sampleBudget = 64;
    expect(rect.sampleBudget).toBe(64);
    rect.sampleBudget = 4;
    expect(rect.sampleBudget).toBe(4);
    rect.sampleBudget = undefined;
    expect(rect.sampleBudget).toBeUndefined();
  });

  it("rejects non-integers, values below four samples and non-finite input", () => {
    const rect = authoredRect();
    for (const bad of [0, 1, 3, 3.999, 4.5, -16, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => { rect.sampleBudget = bad; }, `sampleBudget=${bad}`).toThrow(/sampleBudget must be an integer >= 4/);
    }
    let code: string | undefined;
    try { rect.sampleBudget = 3; } catch (error) { code = (error as { code?: string }).code; }
    expect(code).toBe("VALIDATION_RECT_AREA_LIGHT_SAMPLE_BUDGET");
    expect(rect.sampleBudget).toBeUndefined();
  });

  it("is collected only when set, so untouched lights keep their exact prior shape", () => {
    expect(collectLight(authoredRect())).not.toHaveProperty("sampleBudget");
    const budgeted = authoredRect();
    budgeted.sampleBudget = 32;
    expect(collectLight(budgeted).sampleBudget).toBe(32);
  });
});

describe("rect sample-budget packing", () => {
  it("packs the budget negated and zero for the full adaptive budget", () => {
    expect(packedRectSampleBudget({})).toBe(0);
    expect(packedRectSampleBudget({ sampleBudget: undefined })).toBe(0);
    expect(packedRectSampleBudget({ sampleBudget: 16 })).toBe(-16);
    expect(packedRectSampleBudget({ sampleBudget: 1600 })).toBe(-1600);
  });

  it("writes the negated budget into shadow slot 14 of the uniform block", () => {
    const packed = LightUniforms.pack([collectedRect({ sampleBudget: 48 })]);
    expect(packed.data[14]).toBe(-48);
    expect(packed.data[11]).toBe(3);
    expect(packed.data[12]).toBe(2);
    expect(packed.data[13]).toBe(1);
  });

  it("keeps slot 14 byte-identical to the legacy layout when no budget is set", () => {
    expect(LightUniforms.pack([collectedRect()]).data[14]).toBe(0);
    const shadowed = collectedRect({ kind: "directional", castsShadow: true });
    expect(LightUniforms.pack([shadowed]).data[14]).toBe(1);
  });

  it("writes the negated budget into the clustered light texture", () => {
    const clustered = createClusteredForwardLighting([collectedRect({ sampleBudget: 24 })], 64, 64, undefined, {});
    const data = clustered.lightData.texture?.textureLevels[0]?.data as Float32Array;
    expect(data[14]).toBe(-24);
    expect(data[11]).toBe(3);
    clustered.dispose();
  });

  it("breaks exact-ranking ties when only the budget differs", () => {
    const keyless = LightUniforms.pack([collectedRect({ sampleBudget: 16 }), collectedRect({ sampleBudget: 64 })]);
    expect(keyless.data[14]).toBe(-16);
    expect(keyless.data[LightUniforms.floatsPerLight + 14]).toBe(-64);
  });
});

describe("rectBudgetCapCells grid clamp", () => {
  it("leaves the grid untouched without a budget or when it already fits", () => {
    expect(rectBudgetCapCells(20, 20, undefined)).toEqual([20, 20]);
    expect(rectBudgetCapCells(20, 20, 0)).toEqual([20, 20]);
    expect(rectBudgetCapCells(2, 2, 16)).toEqual([2, 2]);
    expect(rectBudgetCapCells(4, 4, 64)).toEqual([4, 4]);
  });

  it("shrinks both axes in proportion and never exceeds the budget", () => {
    expect(rectBudgetCapCells(20, 20, 4)).toEqual([1, 1]);
    expect(rectBudgetCapCells(20, 20, 16)).toEqual([2, 2]);
    expect(rectBudgetCapCells(20, 20, 100)).toEqual([5, 5]);
    expect(rectBudgetCapCells(20, 20, 256)).toEqual([8, 8]);
    // Extreme aspects cannot stay proportional at tiny budgets; the repair pass still honors the cap.
    expect(rectBudgetCapCells(20, 1, 4)).toEqual([1, 1]);
    expect(rectBudgetCapCells(20, 1, 16)).toEqual([4, 1]);
    for (const budget of [4, 5, 16, 64, 100, 256, 1599]) {
      for (const [cx, cy] of [[20, 20], [20, 1], [1, 20], [13, 7]] as const) {
        const [x, y] = rectBudgetCapCells(cx, cy, budget);
        expect(4 * x * y, `budget=${budget} grid=${cx}x${cy}`).toBeLessThanOrEqual(budget);
        expect(x).toBeGreaterThanOrEqual(1);
        expect(y).toBeGreaterThanOrEqual(1);
        expect(x).toBeLessThanOrEqual(cx);
        expect(y).toBeLessThanOrEqual(cy);
      }
    }
    // Moderate regime keeps the adaptive aspect: 13x7 at budget 100 caps to 6x3.
    expect(rectBudgetCapCells(13, 7, 100)).toEqual([6, 3]);
  });

  it("matches the per-axis cell counts the adaptive heuristic produces", () => {
    // Axis cell counts mirror rectQuadratureAxis; the cap composes with them.
    const extent = 2 * Math.asinh(1 / 0.05);
    const axisCells = Math.min(RECT_MAX_CELLS, Math.max(1, Math.ceil(extent / RECT_CELL_SPAN)));
    const [x] = rectBudgetCapCells(axisCells, axisCells, 64);
    expect(x).toBeLessThanOrEqual(4);
  });
});

// Receiver at the origin, N=+Z, mirroring rect-adaptive-energy.test.ts: the budget-capped grid must keep tracking
// the dense rectangular GGX reference, with error growing gracefully as the cap tightens.
function axisCellCount(half: number, hit: number, scale: number): number {
  const focus = Math.max(-half, Math.min(half, hit));
  const start = -Math.asinh((half + focus) / scale);
  const extent = Math.asinh((half - focus) / scale) - start;
  return Math.min(RECT_MAX_CELLS, Math.max(1, Math.ceil(extent / RECT_CELL_SPAN)));
}

function axisNodes(half: number, hit: number, scale: number, cells: number): [number, number][] {
  const focus = Math.max(-half, Math.min(half, hit));
  const start = -Math.asinh((half + focus) / scale);
  const extent = Math.asinh((half - focus) / scale) - start;
  const step = extent / cells;
  const nodes: [number, number][] = [];
  for (let i = 0; i < cells; i++) {
    for (const sign of [-1, 1]) {
      const q = start + (i + 0.5 + sign / Math.sqrt(12)) * step;
      nodes.push([focus + scale * Math.sinh(q), scale * Math.cosh(q) * step * 0.5]);
    }
  }
  return nodes;
}

function uniformNodes(half: number, count: number): [number, number][] {
  const step = 2 * half / count;
  return Array.from({ length: count }, (_, i) => [(i + 0.5) * step - half, step]);
}

function rectEnergy(roughness: number, angle: number, slide: number, budget?: number, dense = false) {
  const nv = Math.cos(angle), vx = Math.sin(angle);
  const z = 1.5, cx = slide - z * vx / nv;
  const alpha = roughness * roughness, a2 = alpha * alpha;
  const scale = z * Math.min(1, 2 * alpha * Math.max(0.08, nv));
  let xs: [number, number][], ys: [number, number][];
  if (dense) {
    xs = uniformNodes(1, 384);
    ys = uniformNodes(0.4, 160);
  } else {
    let cellX = axisCellCount(1, -slide, scale);
    let cellY = axisCellCount(0.4, 0, scale);
    if (budget !== undefined) [cellX, cellY] = rectBudgetCapCells(cellX, cellY, budget);
    xs = axisNodes(1, -slide, scale, cellX);
    ys = axisNodes(0.4, 0, scale, cellY);
  }
  let energy = 0;
  for (const [x, wx] of xs) for (const [y, wy] of ys) {
    const d2 = (x + cx) ** 2 + y * y + z * z;
    const inv = 1 / Math.sqrt(d2), nl = z * inv;
    const nh2 = (nl + nv) ** 2 / (2 + 2 * (vx * (x + cx) * inv + nv * nl));
    const D = a2 / (Math.PI * (1 + (a2 - 1) * nh2) ** 2);
    const G = 0.5 / (nl * Math.sqrt(a2 + (1 - a2) * nv * nv) + nv * Math.sqrt(a2 + (1 - a2) * nl * nl));
    energy += wx * wy * nl * nl * D * G / d2;
  }
  return energy;
}

describe("budget-capped rect integration energy", () => {
  it("matches the uncapped adaptive grid exactly when the budget fits", () => {
    for (const slide of [-0.9, 0, 0.9]) {
      expect(rectEnergy(0.24, Math.PI / 4, slide, 1600)).toBe(rectEnergy(0.24, Math.PI / 4, slide));
      expect(rectEnergy(0.24, Math.PI / 4, slide)).toBe(rectEnergy(0.24, Math.PI / 4, slide, undefined));
    }
    // The test axis mirror is the canonical quadrature: same nodes for the same adaptive count.
    const scale = 1.5 * Math.min(1, 2 * 0.24 * 0.24 * Math.max(0.08, Math.cos(Math.PI / 4)));
    expect(axisNodes(1, 0.5, scale, axisCellCount(1, 0.5, scale))).toEqual(rectQuadratureAxis(1, 0.5, scale));
  });

  it("tracks dense GGX energy within 3% at a 256-sample budget and degrades gracefully below it", () => {
    let worst256 = 0, worst64 = 0;
    for (const roughness of [0.08, 0.24, 0.65]) {
      for (const degrees of [0, 45, 75, 85]) {
        const angle = degrees * Math.PI / 180;
        for (const slide of [-1.2, -0.9, -0.5, 0, 0.5, 0.9, 1.2]) {
          const reference = rectEnergy(roughness, angle, slide, undefined, true);
          worst256 = Math.max(worst256, Math.abs(rectEnergy(roughness, angle, slide, 256) / reference - 1));
          worst64 = Math.max(worst64, Math.abs(rectEnergy(roughness, angle, slide, 64) / reference - 1));
        }
      }
    }
    expect(worst256).toBeLessThan(0.03);
    expect(worst64).toBeLessThan(0.25);
    expect(worst256).toBeLessThan(worst64);
  });

  it("spends no more samples than the budget anywhere in the sweep", () => {
    for (const slide of [-1.2, -0.5, 0, 0.5, 1.2]) {
      const scale = 1.5 * Math.min(1, 2 * 0.24 * 0.24 * Math.max(0.08, Math.cos(Math.PI / 4)));
      const cellX = axisCellCount(1, -slide, scale);
      const cellY = axisCellCount(0.4, 0, scale);
      const [x, y] = rectBudgetCapCells(cellX, cellY, 64);
      expect(axisNodes(1, -slide, scale, x).length * axisNodes(0.4, 0, scale, y).length).toBeLessThanOrEqual(64);
    }
  });
});

describe("generated shader consumption", () => {
  const litRectLights = { clustered: false, dir: 0, hemisphere: false, point: 0, rect: 2, spot: 0 } as const;

  it("emits the proportional budget clamp into the GLSL rect integration loop", () => {
    const generated = generateProgramImpl(normalizeProgramFeatures({
      pass: "forward", lighting: "lit", lights: litRectLights
    } as Partial<ProgramFeatures>), { flags });
    expect(generated.fragment).toContain("a3dRectSize.z < 0.0");
    expect(generated.fragment).toContain("rectBudgetMaxCells");
    expect(generated.fragment).toContain("sqrt(rectBudgetMaxCells / rectFullCells)");
  });

  it("passes the packed shadow slot into the WGSL rect grid and clamps it there", () => {
    const features = normalizeProgramFeatures({
      lighting: "lit", doubleSided: true, specularAntialiasing: true,
      maps: { baseColor: { uvSet: 0, transform: false } },
      lights: litRectLights,
      shadows: { cascades: 0, contact: false, localShadows: 0, pcfTaps: 4 },
      extensions: [],
      environment: "pmrem-cube",
      features: { "prd02.ibl": true, "prd02.shadowFilter": 3, "prd03.indirectFraction": "indirectFraction" }
    } as Partial<ProgramFeatures>);
    const generated = generateProgramImpl(features, { flags });
    expect(generated.descriptor).toBeDefined();
    const program = createGeneratedPbrProgram(generated.descriptor as GeneratedPbrDescriptor);
    expect(program.fragment).toContain("fn generatedRectGrid(");
    expect(program.fragment).toContain("roughness, spot.z)");
    expect(program.fragment).toContain("budgetMaxCells");
    expect(program.fragment).toContain("sqrt(budgetMaxCells / fullCells)");
  });
});
