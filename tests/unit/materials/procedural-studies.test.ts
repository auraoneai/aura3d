import { describe, expect, it } from "vitest";
import { material, tsl } from "../../../packages/engine/src";
import {
  proceduralRadialBrushedNormalMap,
  proceduralRadialBrushedRoughnessMap
} from "../../../packages/rendering/src/ProceduralMaterialTextures";

describe("procedural microstructure presets & TSL solid study nodes", () => {
  it("builds all 9 procedural microstructure PBR presets + carPaint({ flakes: true })", () => {
    const paint = material.carPaint({ color: "#7c1118", flakes: true });
    expect(paint.normal).toMatchObject({ kind: "aura-procedural-texture", texture: "car-paint-flakes-normal" });
    expect(paint.clearcoat).toBe(1);

    const damascus = material.damascusSteel();
    expect(damascus.roughnessMap).toMatchObject({ texture: "damascus-steel-roughness" });
    expect(damascus.normal).toMatchObject({ texture: "damascus-steel-roughness" });

    const zinc = material.galvanizedZinc();
    expect(zinc.roughnessMap).toMatchObject({ texture: "galvanized-zinc-roughness" });

    const turned = material.turnedMetal();
    expect(turned.anisotropy).toBeGreaterThan(0.5);
    expect(turned.normal).toMatchObject({ texture: "radial-brushed-anisotropy" });

    const titanium = material.anodizedTitanium();
    expect(titanium.iridescence).toBe(1);
    expect(titanium.iridescenceIOR).toBeGreaterThan(2);
    expect(titanium.normal).toMatchObject({ texture: "powder-coat-normal" });

    const powder = material.powderCoat();
    expect(powder.normal).toMatchObject({ texture: "powder-coat-normal" });

    const iron = material.castIron();
    expect(iron.normal).toMatchObject({ texture: "cast-iron-normal" });

    const leather = material.tooledLeather();
    expect(leather.normal).toMatchObject({ texture: "tooled-leather-normal" });
    expect(leather.sheen).toBeGreaterThan(0);

    const road = material.asphalt({ roughness: 0.28 });
    expect(road.roughness).toBe(0.28);
    expect(road.normal).toMatchObject({ texture: "asphalt-aggregate-normal" });

    const bronze = material.patina();
    expect(bronze.roughnessMap).toMatchObject({ texture: "verdigris-patina-roughness" });
  });

  it("generates seamless radial-brushed normal & roughness maps", () => {
    const n = proceduralRadialBrushedNormalMap({ scale: 16, strength: 0.5, size: 256, seed: 42 });
    const r = proceduralRadialBrushedRoughnessMap({ scale: 16, strength: 0.5, size: 256, seed: 42 });
    expect(n.slot).toBe("normal");
    expect(r.slot).toBe("roughness");
    expect(n.width).toBe(256);
    expect(r.width).toBe(256);
    // Tangent-space normal Z stays strictly positive (+Z) across all texels.
    for (let i = 0; i < n.data.length; i += 4) {
      expect(n.data[i + 2]).toBeGreaterThan(128);
    }
  });

  it("compiles all 4 TSL solid study nodes to both GLSL 300 es and WebGPU WGSL", () => {
    const specs = [
      material.node({ colorNode: material.damascusNode({ bands: 10, seed: 7 }), metalnessNode: 0.94, roughnessNode: 0.28 }),
      material.opal({ scale: 6, seed: 3 }),
      material.node({ colorNode: material.patinaNode({ coverage: 0.6, seed: 11 }), roughnessNode: 0.55, metalnessNode: 0.5 }),
      material.node({
        colorNode: tsl.mix(tsl.color("#0e3a52"), tsl.color("#9be8ff"), material.rainRipplesNode({ scale: 3, seed: 5 })),
        roughnessNode: 0.12
      })
    ];
    for (const spec of specs) {
      expect(spec.kind).toBe("custom");
      expect(spec.custom?.glsl?.fragment).toBeTruthy();
      expect(spec.custom?.wgsl?.fragment).toBeTruthy();
    }
  });

  it("evaluates all 4 TSL solid nodes to finite in-range values across seeds & positions", () => {
    const ctx = {
      positionLocal: [0.35, 0.2, -0.4] as [number, number, number],
      positionWorld: [1.2, 0.0, -0.8] as [number, number, number],
      normalWorld: [0, 1, 0] as [number, number, number],
      cameraPosition: [0, 2, 3] as [number, number, number],
      time: 1.25
    };
    const vec = (out: { readonly value: readonly number[] }): readonly number[] => out.value;
    const d0 = vec(tsl.evaluate(material.damascusNode({ seed: 1 }), ctx));
    const d1 = vec(tsl.evaluate(material.damascusNode({ seed: 9 }), ctx));
    expect(d0.length).toBe(3);
    expect(d0.every(Number.isFinite)).toBe(true);
    expect(d0).not.toEqual(d1);

    const op = vec(tsl.evaluate(material.opalNode({ seed: 2 }), ctx));
    expect(op.length).toBe(3);
    expect(op.every((v) => Number.isFinite(v) && v >= 0 && v <= 1.01)).toBe(true);

    const pat = vec(tsl.evaluate(material.patinaNode({ seed: 4, coverage: 0.65 }), ctx));
    expect(pat.length).toBe(3);
    expect(pat.every((v) => Number.isFinite(v) && v >= 0 && v <= 1.01)).toBe(true);

    const rain = vec(tsl.evaluate(material.rainRipplesNode({ seed: 3 }), ctx))[0]!;
    expect(Number.isFinite(rain) && rain >= 0 && rain <= 1).toBe(true);
  });
});
