// three.js r187 parity (s04b): the per-material render-state options on imported models.
//
//   1. `model(asset, { material })` and `materialOverrides` lower to the loader's load-time render-state overrides.
//   2. The loader applies them to a glTF material (`renderStateForGLTFMaterial`), per material name and for all.
//   3. `flatShading` reaches the loaded materials as the program flag, and is cleared again.
// Rendered pixels on both back ends are in tests/browser/parity-material-render-state*.spec.ts.
import { describe, expect, it } from "vitest";
import { model } from "../../../packages/engine/src/agent-api/nodes/model";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { applyModelTintBridge } from "../../../packages/engine/src/agent-api/compiler/modelMaterials";
import { modelRenderStateOverrides } from "../../../packages/engine/src/agent-api/compiler/modelRenderState";
import { applyMaterialOverrides, lowerModelMaterialOverrides, snapshotMaterials, type TypedGLBActorMaterialOverride } from "../../../packages/engine/src/production-runtime/ModelMaterialOverrides";
import { renderStateForGLTFMaterial, type GLTFMaterialRenderStateOverride } from "../../../packages/assets/src/GLTFRenderResources";
import type { GLTFMaterialAsset } from "../../../packages/assets/src/GLTFLoader";
import { Material, type RenderState } from "../../../packages/rendering/src/Material";
import { validateRenderState, DEFAULT_RENDER_STATE } from "../../../packages/rendering/src/Material";
import type { AuraAssetRef, AuraModelNode } from "../../../packages/engine/src/agent-api/nodes/types";
import type { AuraModelMaterialOverride } from "../../../packages/engine/src/contracts/materials";

const asset = { kind: "aura-asset-ref", id: "probe", type: "model", format: "glb", url: "/probe.glb", bounds: [1, 1, 1] } as unknown as AuraAssetRef<"model">;
const node = (options: Parameters<typeof model>[1]): AuraModelNode => model(asset, options).toJSON() as AuraModelNode;
/** The load-time render-state overrides the model compiler hands to the loader. */
const loaderOverrides = (options: Parameters<typeof model>[1]): GLTFMaterialRenderStateOverride[] =>
  ((applyModelTintBridge(node(options)).materialOverrides ?? []) as readonly unknown[])
    .filter((entry): entry is GLTFMaterialRenderStateOverride => typeof entry === "object" && entry !== null && "renderState" in entry);
/** A glTF material as the loader sees it, opaque and single-sided unless said otherwise. */
const gltfMaterial = (name: string, extra: Partial<GLTFMaterialAsset> = {}): GLTFMaterialAsset => ({
  name, alphaMode: "OPAQUE", doubleSided: false, baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1, ...extra
}) as unknown as GLTFMaterialAsset;
/** The render state the loader gives `name` under a model's options, validated as a real material would be. */
const loadedState = (name: string, options: Parameters<typeof model>[1], extra: Partial<GLTFMaterialAsset> = {}): RenderState =>
  validateRenderState({ ...DEFAULT_RENDER_STATE, ...renderStateForGLTFMaterial(gltfMaterial(name, extra), loaderOverrides(options)) });

describe("imported models: render-state options on the whole model", () => {
  it("enables blending for an alpha map without replacing named render-state options", () => {
    const alphaMap = texture.data({ width: 1, height: 1, data: new Uint8Array([0, 128, 0, 255]) });
    const options = {
      material: material.pbr({ alphaMap }),
      materialOverrides: [{ target: "Decal", depthWrite: true, side: "double" }]
    } as const;
    expect(loadedState("Body", options)).toMatchObject({ blend: true, depthWrite: false, cullMode: "back" });
    expect(loadedState("Decal", options)).toMatchObject({ blend: true, depthWrite: true, cullMode: "none" });
    expect(loadedState("Body", { material: { alphaMap, unlit: true } })).toMatchObject({ blend: false, depthWrite: true });
  });

  it("a model without the options hands the loader no render-state override", () => {
    expect(loaderOverrides({})).toEqual([]);
    expect(loaderOverrides({ material: material.pbr({ color: "#ff0000", roughness: 0.4 }) })).toEqual([]);
    expect(loadedState("Body", { material: material.pbr({ color: "#ff0000" }) })).toEqual(validateRenderState({ ...DEFAULT_RENDER_STATE, cullMode: "back", blend: false, depthWrite: true }));
  });

  it("carries depthFunc, polygonOffset, colorWrite, stencil and depthTest to every loaded material", () => {
    const options = { material: material.pbr({ depthFunc: "always", polygonOffset: { factor: -2, units: -4 }, colorWrite: [true, false, true, true], stencil: { func: "equal", ref: 2 }, depthTest: false }) } as const;
    for (const name of ["Body", "Glass", ""]) {
      const state = loadedState(name, options);
      expect(state.depthCompareV2, name).toBe("always");
      expect(state.polygonOffset, name).toEqual({ factor: -2, units: -4 });
      expect(state.colorWrite, name).toEqual([true, false, true, true]);
      expect(state.stencil, name).toMatchObject({ compare: "equal", reference: 2 });
      expect(state.depthTest, name).toBe(false);
    }
  });

  it("resets inherited culling and transparency and resolves each shadow side independently", () => {
    const sides = { front: "back", back: "front", double: "none" } as const;
    for (const side of ["front", "back", "double"] as const) {
      for (const shadowSide of ["front", "back", "double"] as const) {
        expect(loadedState("Leaf", { materialOverrides: [{ target: "Leaf", side, shadowSide }] }))
          .toMatchObject({ cullMode: sides[side], shadowCullMode: sides[shadowSide] });
      }
    }
    expect(loadedState("Leaf", { material: material.pbr({ side: "front" }) }, { doubleSided: true }).cullMode).toBe("back");
    const options = { material: material.pbr({ doubleSided: true, opacity: 0.5 }),
      materialOverrides: [{ target: "Leaf", doubleSided: false, alphaHash: true }] };
    expect(loadedState("Leaf", options)).toMatchObject({ cullMode: "back", alphaHash: true, depthWrite: true, blend: false });
    expect(loadedState("Body", options)).toMatchObject({ cullMode: "none", blend: true });
  });

  it("side and depthWrite override what the file says", () => {
    expect(loadedState("Body", {}).cullMode).toBe("back");
    expect(loadedState("Body", { material: material.pbr({ side: "back" }) }).cullMode).toBe("front");
    expect(loadedState("Body", { material: material.pbr({ side: "double" } as never) }).cullMode).toBe("none");
    expect(loadedState("Body", { material: material.pbr({ doubleSided: true }) }).cullMode).toBe("none");
    // A double-sided glTF material can be made single-sided.
    expect(loadedState("Leaf", {}, { doubleSided: true }).cullMode).toBe("none");
    expect(loadedState("Leaf", { materialOverrides: [{ side: "front" }] }, { doubleSided: true }).cullMode).toBe("back");
    expect(loadedState("Body", { material: material.pbr({ depthWrite: false }) }).depthWrite).toBe(false);
  });

  it("a custom blend equation makes the loaded material blended, without depth write unless asked", () => {
    const state = loadedState("Body", { material: material.pbr({ blendEquation: { src: "one", dst: "one" } }) });
    expect(state).toMatchObject({ blend: true, depthWrite: false, blendMode: { kind: "custom", color: { equation: "add", src: "one", dst: "one" } } });
    const writes = loadedState("Body", { material: material.pbr({ blendEquation: { src: "one", dst: "one" }, depthWrite: true }) });
    expect(writes).toMatchObject({ blend: true, depthWrite: true, blendedDepthWrite: "allow" });
  });

  it("keeps the alpha blending opacity below 1 asked for, and adds the options to it", () => {
    expect(loadedState("Body", { material: material.pbr({ opacity: 0.5 }) })).toMatchObject({ blend: true, depthWrite: false });
    const state = loadedState("Body", { material: material.pbr({ opacity: 0.5, depthFunc: "always" }) });
    expect(state).toMatchObject({ blend: true, depthWrite: false, depthCompareV2: "always" });
  });

  it("leaves out the options a preset filled in itself: they describe the preset, not the imported surface", () => {
    // material.glass() defaults to a double-sided, transmissive look; only what the app authors reaches the model.
    const preset = material.glass();
    expect(loadedState("Body", { material: preset }).cullMode).toBe("back");
    expect(loadedState("Body", { material: material.glass({ depthFunc: "always" }) }).depthCompareV2).toBe("always");
  });
});

describe("imported models: render-state options per material name", () => {
  const overrides: readonly AuraModelMaterialOverride[] = [
    { target: "Decal", polygonOffset: { factor: -1, units: -1 } },
    { target: /^Glass/, colorWrite: false },
    { target: ["Visor", "Lens"], depthTest: false }
  ];

  it("applies each entry to the materials it names and to no other", () => {
    expect(loadedState("Decal", { materialOverrides: overrides }).polygonOffset).toEqual({ factor: -1, units: -1 });
    expect(loadedState("GlassDome", { materialOverrides: overrides }).colorWrite).toEqual([false, false, false, false]);
    expect(loadedState("Visor", { materialOverrides: overrides }).depthTest).toBe(false);
    expect(loadedState("Lens", { materialOverrides: overrides }).depthTest).toBe(false);
    const other = loadedState("Body", { materialOverrides: overrides });
    expect(other.polygonOffset ?? null).toBeNull();
    expect(other.colorWrite).toEqual([true, true, true, true]);
    expect(other.depthTest).toBe(true);
  });

  it("a later entry wins over an earlier one, and a named entry adds to the whole-model options", () => {
    const options = {
      material: material.pbr({ depthFunc: "always" }),
      materialOverrides: [{ target: "Decal", polygonOffset: { factor: -1, units: -1 } }, { target: "Decal", polygonOffset: { factor: -3, units: -3 } }]
    } as const;
    const decal = loadedState("Decal", options);
    expect(decal.polygonOffset).toEqual({ factor: -3, units: -3 });
    expect(decal.depthCompareV2).toBe("always");
    expect(loadedState("Body", options).depthCompareV2).toBe("always");
    expect(loadedState("Body", options).polygonOffset ?? null).toBeNull();
  });

  it("\"*\" and an entry without a target reach every material; a global pattern is matched statelessly", () => {
    expect(loadedState("Anything", { materialOverrides: [{ target: "*", depthFunc: "never" }] }).depthCompareV2).toBe("never");
    expect(loadedState("Anything", { materialOverrides: [{ depthFunc: "never" }] }).depthCompareV2).toBe("never");
    const states = modelRenderStateOverrides(undefined, [{ target: /Glass/g, colorWrite: false }], "probe");
    for (const name of ["Glass", "Glass", "Glass"]) expect(renderStateForGLTFMaterial(gltfMaterial(name), states).colorWrite).toEqual([false, false, false, false]);
  });

  it("lets named trim restore the default color writes, depth comparison and polygon offset", () => {
    const options = {
      material: material.pbr({ colorWrite: false, depthFunc: "always", polygonOffset: { factor: -1, units: -1 } }),
      materialOverrides: [{ target: "Trim", colorWrite: true, depthFunc: "less-equal", polygonOffset: {} }]
    } as const;
    expect(loadedState("Trim", options)).toMatchObject({
      colorWrite: [true, true, true, true], depthCompare: "less-equal", depthCompareV2: "less-equal", polygonOffset: null
    });
    expect(loadedState("Body", options)).toMatchObject({
      colorWrite: [false, false, false, false], depthCompareV2: "always", polygonOffset: { factor: -1, units: -1 }
    });
  });

  it("keeps the blending of a matching opacity rule when another rule restores color writes", () => {
    const options = {
      material: material.pbr({ colorWrite: false }),
      materialOverrides: [{ target: /^Trim/, opacity: 0.5 }, { target: "TrimFront", colorWrite: true }]
    } as const;
    expect(loadedState("TrimFront", options)).toMatchObject({
      blend: true, depthWrite: false, colorWrite: [true, true, true, true]
    });
    expect(loadedState("TrimBack", options)).toMatchObject({
      blend: true, depthWrite: false, colorWrite: [false, false, false, false]
    });
    expect(loadedState("Body", options)).toMatchObject({ blend: false, depthWrite: true });
  });

  it("preserves first-match precedence for standalone glTF overrides", () => {
    const state = renderStateForGLTFMaterial(gltfMaterial("Trim"), [
      { materialName: "Trim", renderState: { colorWrite: [false, false, false, false] } },
      { materialName: /^Trim/, renderState: { blend: true, depthWrite: false } }
    ]);
    expect(state).toMatchObject({ blend: false, depthWrite: true, colorWrite: [false, false, false, false] });
  });

  it("allows an explicit depth write on a material blended by an earlier rule", () => {
    const materialOverrides = [
      { target: "*", opacity: 0.5 },
      { target: "Trim", depthWrite: true }
    ] as const;
    expect(loadedState("Trim", { materialOverrides })).toMatchObject({
      blend: true, depthWrite: true, blendedDepthWrite: "allow"
    });
  });

  it("restores the file's blend and depth defaults when a later match sets opacity to 1", () => {
    const options = {
      material: material.pbr({ opacity: 0.5 }),
      materialOverrides: [{ target: /^Trim/, opacity: 0.25 }, { target: "TrimFront", opacity: 1 }]
    } as const;
    expect(loadedState("TrimFront", options)).toMatchObject({ blend: false, depthWrite: true });
    expect(loadedState("TrimFront", options, { alphaMode: "BLEND", baseColorFactor: [1, 1, 1, 0.4] }))
      .toMatchObject({ blend: true, depthWrite: false });
    expect(loadedState("TrimBack", options)).toMatchObject({ blend: true, depthWrite: false });
    expect(loadedState("Body", options)).toMatchObject({ blend: true, depthWrite: false });
  });

  it("retains a matching custom blend equation when opacity is restored", () => {
    const materialOverrides = [
      { target: "*", opacity: 0.5, blendEquation: { src: "one", dst: "one" }, depthWrite: true },
      { target: "Trim", opacity: 1 }
    ] as const;
    expect(loadedState("Trim", { materialOverrides })).toMatchObject({
      blend: true, depthWrite: true, blendedDepthWrite: "allow", blendMode: { kind: "custom" }
    });
  });

  it.each([{ target: "*" }, { target: ["unmatched", "*"] }] as const)("uses the same wildcard for opacity and blending ($target)", ({ target }) => {
    const options = {
      material: material.pbr({ opacity: 0.5 }),
      materialOverrides: [{ target, opacity: 1 }]
    };
    const renderState = loadedState("Body", options);
    const surface = new Material({
      name: "Body", shaderKey: "unused", renderState, parameters: { u_baseColor: [1, 1, 1, 1] }
    });
    const lowered = (applyModelTintBridge(node(options)).materialOverrides ?? []) as readonly (TypedGLBActorMaterialOverride | GLTFMaterialRenderStateOverride)[];
    applyMaterialOverrides(snapshotMaterials([surface]), [surface], lowered.filter((entry): entry is TypedGLBActorMaterialOverride => !("renderState" in entry)));
    expect(surface.getParameter("u_baseColor")).toEqual([1, 1, 1, 1]);
    expect(surface.renderState).toMatchObject({ blend: false, depthWrite: true });
    surface.dispose();
  });

  it("validates the options when the node is compiled and names the entry", () => {
    expect(() => applyModelTintBridge(node({ materialOverrides: [{ target: "Decal", depthFunc: "sometimes" as never }] }))).toThrow(/materialOverrides\[0\].*depthFunc must be one of/);
    expect(() => applyModelTintBridge(node({ material: material.pbr({ stencil: { ref: 999 } }) }))).toThrow(/\.material.*stencil\.ref/);
    expect(() => applyModelTintBridge(node({ materialOverrides: [{ side: "inside" as never }] }))).toThrow(/side must be front, back, or double/);
    expect(() => applyModelTintBridge(node({ materialOverrides: [{ alphaHash: 1 as never }] }))).toThrow(/alphaHash must be a boolean/);
  });
});

describe("imported models: flatShading", () => {
  const loaded = () => [new Material({ name: "Rock", shaderKey: "probe/rock", parameters: { u_baseColorFactor: [1, 1, 1, 1] } }), new Material({ name: "Moss", shaderKey: "probe/moss", parameters: { u_baseColorFactor: [1, 1, 1, 1] } })];
  const flat = (entry: Material) => entry.getParameter("u_flatShading") === 1;

  it("writes the flat-normal flag on the materials an override names, and clears it again", () => {
    const materials = loaded();
    const snapshot = snapshotMaterials(materials);
    applyMaterialOverrides(snapshot, materials, lowerModelMaterialOverrides(undefined, [{ target: "Rock", flatShading: true }]));
    expect(materials.map(flat)).toEqual([true, false]);
    applyMaterialOverrides(snapshot, materials, lowerModelMaterialOverrides(undefined, [{ flatShading: true }]));
    expect(materials.map(flat)).toEqual([true, true]);
    applyMaterialOverrides(snapshot, materials, []);
    expect(materials.map(flat)).toEqual([false, false]);
    for (const entry of materials) entry.dispose();
  });

  it("model(asset, { material: material.pbr({ flatShading }) }) flat-shades the whole model; a named entry can turn it off", () => {
    const materials = loaded();
    const snapshot = snapshotMaterials(materials);
    applyMaterialOverrides(snapshot, materials, lowerModelMaterialOverrides(material.pbr({ flatShading: true }), [{ target: "Moss", flatShading: false }]));
    expect(materials.map(flat)).toEqual([true, false]);
    for (const entry of materials) entry.dispose();
  });
});

describe("R187 imported fog overrides", () => {
  it("resolves targeted overrides after model defaults, then restores each original variant", () => {
    const body = new Material({ name: "Body", shaderKey: "pbr" });
    const glass = new Material({ name: "Glass", shaderKey: "pbr", fog: false });
    const mats = [body, glass];
    const snapshot = snapshotMaterials(mats);
    const options = { material: material.pbr({ fog: false }), materialOverrides: [{ target: "Glass", fog: true }] };
    expect(() => applyModelTintBridge(node(options))).not.toThrow();
    const overrides = lowerModelMaterialOverrides(options.material, options.materialOverrides);
    applyMaterialOverrides(snapshot, mats, overrides);
    expect(mats.map(m => m.fog)).toEqual([false, true]);
    const revisions = mats.map(m => m.getFeatureRevision());
    applyMaterialOverrides(snapshot, mats, overrides);
    expect(mats.map(m => m.getFeatureRevision())).toEqual(revisions);
    applyMaterialOverrides(snapshot, mats, []);
    expect(mats.map(m => m.fog)).toEqual([true, false]);
    for (const m of mats) m.dispose();
  });
});
