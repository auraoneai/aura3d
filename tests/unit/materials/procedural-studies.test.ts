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

describe("6.2.1 architectural, industrial, organic PBR presets & environment/VFX TSL nodes", () => {
  it("builds all 9 one-liner PBR presets, registers them on material.presets(), and honours caller overrides", () => {
    const cf = material.carbonFiber();
    expect(cf.name).toBe("carbon fiber");
    expect(cf.color).toBe("#1a1f26");
    expect(cf.roughness).toBe(0.24);
    expect(cf.metallic).toBe(0.35);
    expect(cf.clearcoat).toBe(1);
    expect(cf.clearcoatRoughness).toBe(0.06);
    expect(cf.envMapIntensity).toBe(1.35);
    expect(cf.normal).toMatchObject({ kind: "aura-procedural-texture", texture: "carbon-fiber-twill-normal", scale: 18, strength: 0.72, contrast: 0.85 });

    const dp = material.diamondPlate();
    expect(dp.name).toBe("diamond plate");
    expect(dp.color).toBe("#8e98a4");
    expect(dp.roughness).toBe(0.32);
    expect(dp.metallic).toBe(0.92);
    expect(dp.envMapIntensity).toBe(1.25);
    expect(dp.normal).toMatchObject({ texture: "diamond-plate-normal", scale: 12, strength: 0.88, contrast: 0.9 });

    const br = material.brick();
    expect(br.name).toBe("brick");
    expect(br.color).toBe("#8c4230");
    expect(br.roughness).toBe(0.84);
    expect(br.metallic).toBe(0);
    expect(br.envMapIntensity).toBe(0.52);
    expect(br.normal).toMatchObject({ texture: "brick-masonry-normal", scale: 6, strength: 0.82, contrast: 0.85 });

    const ct = material.ceramicTile();
    expect(ct.name).toBe("ceramic tile");
    expect(ct.color).toBe("#ece9e1");
    expect(ct.roughness).toBe(0.18);
    expect(ct.clearcoat).toBe(0.72);
    expect(ct.clearcoatRoughness).toBe(0.08);
    expect(ct.envMapIntensity).toBe(1.05);
    expect(ct.normal).toMatchObject({ texture: "ceramic-tile-normal", scale: 8, strength: 0.65, contrast: 0.8 });

    const mb = material.marble();
    expect(mb.name).toBe("marble");
    expect(mb.color).toBe("#e9e6df");
    expect(mb.roughness).toBe(0.14);
    expect(mb.clearcoat).toBe(0.65);
    expect(mb.clearcoatRoughness).toBe(0.06);
    expect(mb.envMapIntensity).toBe(1.15);
    expect(mb.roughnessMap).toMatchObject({ texture: "marble-vein-roughness", scale: 3, strength: 0.72, contrast: 0.88 });

    const tz = material.terrazzo();
    expect(tz.name).toBe("terrazzo");
    expect(tz.color).toBe("#d9d3c7");
    expect(tz.roughness).toBe(0.28);
    expect(tz.clearcoat).toBe(0.32);
    expect(tz.clearcoatRoughness).toBe(0.14);
    expect(tz.envMapIntensity).toBe(0.88);
    expect(tz.roughnessMap).toMatchObject({ texture: "terrazzo-aggregate-roughness", scale: 8, strength: 0.68, contrast: 0.85 });

    const wf = material.wovenFabric();
    expect(wf.name).toBe("woven fabric");
    expect(wf.color).toBe("#435368");
    expect(wf.roughness).toBe(0.88);
    expect(wf.sheen).toBe(0.55);
    expect(wf.sheenRoughness).toBe(0.72);
    expect(wf.envMapIntensity).toBe(0.45);
    expect(wf.normal).toMatchObject({ texture: "woven-fabric-normal", scale: 22, strength: 0.58, contrast: 0.75 });

    const bk = material.bark();
    expect(bk.name).toBe("bark");
    expect(bk.color).toBe("#4b392b");
    expect(bk.roughness).toBe(0.92);
    expect(bk.envMapIntensity).toBe(0.38);
    expect(bk.normal).toMatchObject({ texture: "tree-bark-normal", scale: 5, strength: 0.9, contrast: 0.85 });

    const sr = material.sandRipples({ color: "#e5cfa3", roughness: 0.8 });
    expect(sr.name).toBe("sand ripples");
    expect(sr.color).toBe("#e5cfa3");
    expect(sr.roughness).toBe(0.8);
    expect(sr.envMapIntensity).toBe(0.52);
    expect(sr.normal).toMatchObject({ texture: "sand-ripples-normal", scale: 6, strength: 0.68, contrast: 0.78 });

    const allPresets = material.presets();
    for (const key of [
      "carbonFiber",
      "diamondPlate",
      "brick",
      "ceramicTile",
      "marble",
      "terrazzo",
      "wovenFabric",
      "bark",
      "sandRipples"
    ]) {
      expect(allPresets).toHaveProperty(key);
    }
  });

  it("exposes all 9 new helpers on material.proceduralTextures", () => {
    expect(material.proceduralTextures.carbonFiberTwill()).toMatchObject({ kind: "aura-procedural-texture", texture: "carbon-fiber-twill-normal" });
    expect(material.proceduralTextures.diamondPlate()).toMatchObject({ kind: "aura-procedural-texture", texture: "diamond-plate-normal" });
    expect(material.proceduralTextures.brickMasonry()).toMatchObject({ kind: "aura-procedural-texture", texture: "brick-masonry-normal" });
    expect(material.proceduralTextures.ceramicTile()).toMatchObject({ kind: "aura-procedural-texture", texture: "ceramic-tile-normal" });
    expect(material.proceduralTextures.marbleVein()).toMatchObject({ kind: "aura-procedural-texture", texture: "marble-vein-roughness" });
    expect(material.proceduralTextures.terrazzoAggregate()).toMatchObject({ kind: "aura-procedural-texture", texture: "terrazzo-aggregate-roughness" });
    expect(material.proceduralTextures.wovenFabric()).toMatchObject({ kind: "aura-procedural-texture", texture: "woven-fabric-normal" });
    expect(material.proceduralTextures.treeBark()).toMatchObject({ kind: "aura-procedural-texture", texture: "tree-bark-normal" });
    expect(material.proceduralTextures.sandRipples({ scale: 10 })).toMatchObject({ kind: "aura-procedural-texture", texture: "sand-ripples-normal", scale: 10 });
  });

  it("compiles all 4 environment & VFX TSL solid nodes to both GLSL 300 es and WebGPU WGSL within expression budgets", () => {
    const specs = [
      material.node({ colorNode: material.causticsNode(), roughnessNode: 0.16, backend: "wgsl" }),
      material.node({ colorNode: material.slopeCoverNode({ seed: 5 }), roughnessNode: 0.85, backend: "wgsl" }),
      material.node({ colorNode: material.energyShieldNode(), emissiveNode: material.energyShieldNode({ color: "#38e8ff" }), roughnessNode: 0.12, backend: "wgsl" }),
      material.node({ colorNode: material.hologramNode(), roughnessNode: 0.18, backend: "wgsl" })
    ];
    for (const spec of specs) {
      expect(spec.kind).toBe("custom");
      const glsl = spec.custom?.glsl?.fragment ?? "";
      const wgsl = spec.custom?.wgsl?.fragment ?? "";
      expect(glsl.length).toBeGreaterThan(100);
      expect(wgsl.length).toBeGreaterThan(100);
      // Stay far below the 1 MB shader expression limit.
      expect(glsl.length).toBeLessThan(64_000);
      expect(wgsl.length).toBeLessThan(64_000);
    }
  });

  it("evaluates causticsNode, slopeCoverNode, energyShieldNode, and hologramNode to finite in-range RGB values", () => {
    const baseCtx = {
      positionLocal: [0.42, 0.35, -0.28] as [number, number, number],
      positionWorld: [1.35, 0.65, -0.92] as [number, number, number],
      normalWorld: [0, 1, 0] as [number, number, number],
      cameraPosition: [0, 2.2, 3.0] as [number, number, number],
      time: 0.8
    };
    const vec = (out: { readonly value: readonly number[] }): readonly number[] => out.value;

    // 1. causticsNode animates with time and stays in [0, 1]
    const c0 = vec(tsl.evaluate(material.causticsNode(), baseCtx));
    const c1 = vec(tsl.evaluate(material.causticsNode(), { ...baseCtx, time: 2.3 }));
    expect(c0.length).toBe(3);
    expect(c0.every((v) => Number.isFinite(v) && v >= 0 && v <= 1.01)).toBe(true);
    expect(c0).not.toEqual(c1);

    // 2. slopeCoverNode blends snow/cover on upward faces vs rocky base on vertical cliffs
    const up = vec(tsl.evaluate(material.slopeCoverNode({ seed: 2 }), { ...baseCtx, normalWorld: [0, 1, 0] }));
    const cliff = vec(tsl.evaluate(material.slopeCoverNode({ seed: 2 }), { ...baseCtx, normalWorld: [1, 0, 0] }));
    expect(up.every((v) => Number.isFinite(v) && v >= 0 && v <= 1.01)).toBe(true);
    expect(cliff.every((v) => Number.isFinite(v) && v >= 0 && v <= 1.01)).toBe(true);
    // Snow cover (#eef4fa) is brighter than rock base (#5d5a54) on upward slopes.
    expect(up[0]! + up[1]! + up[2]!).toBeGreaterThan(cliff[0]! + cliff[1]! + cliff[2]!);

    // 3. energyShieldNode responds to Fresnel view angle and animated pulse wave
    const shieldCenter = vec(tsl.evaluate(material.energyShieldNode(), {
      ...baseCtx,
      positionWorld: [0, 0, 0],
      normalWorld: [0, 0, 1],
      cameraPosition: [0, 0, 3]
    }));
    const shieldRim = vec(tsl.evaluate(material.energyShieldNode(), {
      ...baseCtx,
      positionWorld: [0, 0, 0],
      normalWorld: [0.98, 0, 0.2],
      cameraPosition: [0, 0, 3]
    }));
    expect(shieldCenter.every((v) => Number.isFinite(v) && v >= 0 && v <= 1.01)).toBe(true);
    expect(shieldRim.every((v) => Number.isFinite(v) && v >= 0 && v <= 1.01)).toBe(true);
    expect(shieldRim[2]!).toBeGreaterThan(shieldCenter[2]!);

    // 4. hologramNode responds to scanline animation and grazing Fresnel silhouette
    const holo0 = vec(tsl.evaluate(material.hologramNode(), baseCtx));
    const holo1 = vec(tsl.evaluate(material.hologramNode(), { ...baseCtx, time: 1.9 }));
    expect(holo0.length).toBe(3);
    expect(holo0.every((v) => Number.isFinite(v) && v >= 0 && v <= 1.01)).toBe(true);
    expect(holo0).not.toEqual(holo1);

    // Validation guards reject non-positive scales / exponents
    expect(() => material.causticsNode({ scale: 0 })).toThrow(RangeError);
    expect(() => material.slopeCoverNode({ noiseScale: -1 })).toThrow(RangeError);
    expect(() => material.energyShieldNode({ hexScale: 0 })).toThrow(RangeError);
    expect(() => material.hologramNode({ scanlines: 0 })).toThrow(RangeError);
  });
});
