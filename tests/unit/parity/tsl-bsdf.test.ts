import { describe, expect, it } from "vitest";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index.js";

function createLobe() {
  const registry = tsl.createOperationRegistry();
  const lobe = registry.register({
    id: "studio.ggx@1", inputs: ["vec3", "float", "float"], output: "vec3",
    build: (f0, alpha, mu) => tsl.BRDF_GGX({ f0, alpha, dotNL: 1, dotNV: mu, dotNH: mu.add(1).mul(0.5).sqrt(), dotVH: mu.add(1).mul(0.5).sqrt() })
  });
  return { registry, lobe };
}

describe("R187-010 portable TSL operations", () => {
  it("loads a GGX operation into a fresh registry and matches analytic samples", () => {
    const { registry, lobe } = createLobe();
    const f0 = [0.04, 0.2, 0.8];
    const alpha = 0.25;
    const graph = lobe(f0, alpha, tsl.uv().x);
    const json = registry.serialize(graph);
    expect(json).toContain("studio.ggx@1");
    const other = createLobe().registry;
    const loaded = other.deserialize(json);
    expect(other.serialize(loaded)).toBe(json);
    const result = tsl.compile({ colorNode: loaded });
    expect(result.fragment).toContain("sqrt(");
    expect(result.wgsl?.fragment).toContain("sqrt(");
    expect(result.fragment).toBe(tsl.compile({ colorNode: graph }).fragment);
    for (const mu of [1, 0.5, 1e-6, 0]) {
      const h = Math.sqrt((mu + 1) / 2);
      const d = alpha ** 2 / (Math.PI * (1 + h * h * (alpha ** 2 - 1)) ** 2);
      const v = 0.5 / (mu + Math.hypot(mu, alpha * Math.sqrt(1 - mu * mu)));
      const actual = tsl.evaluate(loaded, { uv: [mu, 0] }).value;
      f0.forEach((f, i) => expect(actual[i]).toBeCloseTo((f + (1 - f) * (1 - h) ** 5) * d * v, 5));
    }
  });

  it("preserves shared uniforms through a larger expression", () => {
    const { registry, lobe } = createLobe();
    const a = tsl.uniform(0.2, { name: "alphaLobe" });
    const graph = lobe(tsl.vec3(tsl.uv(), a), a, tsl.uv().y).mul(a);
    const loaded = registry.deserialize(registry.serialize(graph));
    expect(tsl.compile({ colorNode: loaded }).uniforms).toHaveLength(1);
    expect(tsl.evaluate(loaded, { uv: [0.4, 0.6] })).toEqual(tsl.evaluate(graph, { uv: [0.4, 0.6] }));
  });

  it("rejects duplicate, missing, ill-typed and malformed extensions", () => {
    const { registry, lobe } = createLobe();
    expect(() => registry.register({ id: "studio.ggx@1", inputs: [], output: "float", build: () => tsl.float(0) })).toThrow(/Duplicate/);
    expect(() => lobe(1, 0.5, 0.5)).toThrow(/requires/);
    const bad = registry.register({ id: "wrong", inputs: [], output: "float", build: () => tsl.vec3(1) });
    expect(() => bad()).toThrow(/must return/);
    const json = registry.serialize(lobe(tsl.vec3(0.1), 0.3, 0.2));
    expect(() => tsl.createOperationRegistry().deserialize(json)).toThrow(/Unregistered/);
    expect(() => registry.deserialize('{"version":1,"nodes":[["float","op","add",[0,0]]]}')).toThrow(/reference/);
    expect(() => registry.deserialize('{"version":1,"nodes":[["vec3","builtin","time"]]}')).toThrow(/type/);
    expect(() => registry.deserialize('{"version":1,"nodes":[["float","op","constructor",[]]]}')).toThrow(/Unsupported/);
  });

  it("reduces equal anisotropic widths to GGX and inverts Schlick", () => {
    const alpha = 0.4, dotNV = 0.6, dotNL = 0.8, dotNH = 0.6;
    const same = { alphaT: alpha, alphaB: alpha, dotNV, dotNL, dotNH };
    expect(tsl.evaluate(tsl.D_GGX_Anisotropic({ ...same, dotTH: 0.8, dotBH: 0 })).value[0])
      .toBeCloseTo(tsl.evaluate(tsl.D_GGX({ alpha, dotNH })).value[0]!, 6);
    expect(tsl.evaluate(tsl.V_GGX_SmithCorrelated_Anisotropic({ ...same, dotTV: 0, dotBV: 0.8, dotTL: 0.6, dotBL: 0 })).value[0])
      .toBeCloseTo(tsl.evaluate(tsl.V_GGX_SmithCorrelated({ alpha, dotNV, dotNL })).value[0]!, 6);
    const f = tsl.F_Schlick({ f0: 0.04, dotVH: 0.5 });
    expect(tsl.evaluate(tsl.Schlick_to_F0({ f, dotVH: 0.5 })).value[0]).toBeCloseTo(0.04, 6);
  });

  it("matches smooth diffuse and Charlie sheen at grazing", () => {
    const dotNL = 1, dotNV = 0;
    const diffuse = tsl.BRDF_EON({ dotNL, dotNV, dotLV: 0, diffuseColor: 0.7, roughness: 0 });
    expect(tsl.evaluate(diffuse)).toEqual(tsl.evaluate(tsl.BRDF_Lambert(0.7)));
    const sheen = tsl.BRDF_Sheen({ dotNL, dotNV, dotNH: 0, sheen: 1, roughness: 1 });
    expect(tsl.evaluate(sheen).value[0]).toBeCloseTo(3 / (8 * Math.PI), 6);
  });
});
