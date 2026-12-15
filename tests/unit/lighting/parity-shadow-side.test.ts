/**
 * three.js r187 parity, step 9: `material.shadowSide`.
 *
 * The shadow pass always culled the faces the material's own `side` culls. `shadowSide` now names the faces drawn into
 * shadow maps: it lowers to `renderState.shadowCullMode`, which a depth pass that renders shadow casters uses in
 * place of the material's cull mode. Other depth passes (depth prepass, outlines) keep the material's faces.
 * Rendered pixels on both back ends are in tests/browser/parity-lights-shadows.spec.ts.
 */
import { describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd02";
import { identityMat4 } from "@aura3d/scene";
import { material } from "../../../packages/engine/src/agent-api/nodes/material";
import { primitives } from "../../../packages/engine/src/agent-api/nodes/primitives";
import { modelRenderStateOverrides } from "../../../packages/engine/src/agent-api/compiler/modelRenderState";
import { applyMaterialRenderOptions, lowerMaterialRenderOptions } from "../../../packages/engine/src/agent-api/compiler/materialRenderState";
import { createProductionPrimitiveMaterial, productionPrimitiveMaterialPoolKey } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import type { AuraMaterialSpec, AuraPrimitiveNode } from "../../../packages/engine/src/agent-api/nodes/types";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { DepthPass } from "../../../packages/rendering/src/DepthPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import type { ShadowCasterVariantKey } from "../../../packages/rendering/src/contracts/shadows";
import { createLeanCoreShaderLibrary } from "../../../packages/rendering/src/ShaderLibraryCore";
import { ensurePrd02DepthFeatures, prd02DepthFeatures, registerPrd02DepthShader } from "../../../packages/rendering/src/shadows/Prd02DepthShaderLibrary";
import { renderPipelineStateKey } from "../../../packages/rendering/src/contracts/blend";

const boxNode = (spec: AuraMaterialSpec): AuraPrimitiveNode => primitives.box({ name: "probe", material: spec }).toJSON() as AuraPrimitiveNode;

describe("shadowSide lowers to the cull mode of the shadow pass", () => {
  it("names the faces that cast, so the pass culls the others", () => {
    expect(lowerMaterialRenderOptions({ shadowSide: "front" }).shadowCullMode).toBe("back");
    expect(lowerMaterialRenderOptions({ shadowSide: "back" }).shadowCullMode).toBe("front");
    expect(lowerMaterialRenderOptions({ shadowSide: "double" }).shadowCullMode).toBe("none");
    expect(lowerMaterialRenderOptions({})).toEqual({});
    expect(() => lowerMaterialRenderOptions({ shadowSide: "both" as never }, "material.pbr")).toThrow(/material\.pbr: shadowSide must be one of front, back, double/);
  });

  it("leaves the material's visible faces alone", () => {
    const base = { blend: false, depthWrite: true, cullMode: "back" as const };
    const state = applyMaterialRenderOptions(base, { shadowSide: "back" });
    expect(state.cullMode).toBe("back");
    expect(state.shadowCullMode).toBe("front");
    expect(applyMaterialRenderOptions(base, {})).toBe(base);
  });

  it("reaches the materials the compiler builds for material.pbr, material.lambert and material.custom", () => {
    const pbr = createProductionPrimitiveMaterial(boxNode(material.pbr({ shadowSide: "back" })));
    const plain = createProductionPrimitiveMaterial(boxNode(material.pbr({})));
    const lambert = createProductionPrimitiveMaterial(boxNode(material.lambert({ shadowSide: "double" })));
    const custom = createCustomShaderMaterial({ glsl: { fragment: "out vec4 outColor; void main() { outColor = vec4(1.0); }" }, shadowSide: "front" }, "probe");
    try {
      expect(pbr.renderState.shadowCullMode).toBe("front");
      expect(pbr.renderState.cullMode).toBe("back");
      expect(plain.renderState.shadowCullMode).toBeUndefined();
      expect(lambert.renderState.shadowCullMode).toBe("none");
      expect(custom.renderState.shadowCullMode).toBe("back");
    } finally {
      for (const built of [pbr, plain, lambert, custom]) built.dispose();
    }
  });

  it("is part of the pooled-material key and not of the forward pipeline key", () => {
    expect(productionPrimitiveMaterialPoolKey(boxNode(material.pbr({ shadowSide: "back" }))))
      .not.toBe(productionPrimitiveMaterialPoolKey(boxNode(material.pbr({}))));
    const state = { depthTest: true, depthWrite: true, cullMode: "back" as const, blend: false, depthCompare: "less-equal" as const };
    expect(renderPipelineStateKey({ ...state, shadowCullMode: "front" } as never)).toBe(renderPipelineStateKey(state));
  });
});

describe("the depth pass applies shadowCullMode only when it renders shadow casters", () => {
  const library = createLeanCoreShaderLibrary();
  ensurePrd02DepthFeatures();
  registerPrd02DepthShader(library);
  const variant = (doubleSided: boolean) => (): ShadowCasterVariantKey => ({
    skinning: 0, skinningTexture: false, morphTargets: false, instanced: false, batched: false, alphaTest: false, alphaHash: false, doubleSided, features: {}
  });

  /** Cull modes of the depth draws of one caster with the given material state. */
  function cullModes(options: { readonly cullMode?: "none" | "back" | "front"; readonly shadowCullMode?: "none" | "back" | "front"; readonly shadowCasterSide?: boolean; readonly variant?: boolean; readonly topology?: "lines" }): string[] {
    const built = new PBRMaterial({ renderState: { ...(options.cullMode ? { cullMode: options.cullMode } : {}), ...(options.shadowCullMode ? { shadowCullMode: options.shadowCullMode } : {}) } });
    const device = new MockRenderDevice();
    const caster = { geometry: options.topology === "lines" ? Geometry.lineSegments([[0, 0, 0], [1, 0, 0]]) : Geometry.litCube(1), material: built, modelMatrix: Float32Array.from(identityMat4()), label: "caster" } as unknown as RenderItem;
    device.beginFrame(32, 32);
    new DepthPass({
      casters: [caster],
      shaderLibrary: library,
      viewProjectionMatrix: Float32Array.from(identityMat4()),
      ...(options.variant ? { variantResolver: variant(options.cullMode === "none"), depthVariantFeatures: prd02DepthFeatures() } : {}),
      ...(options.shadowCasterSide === undefined ? {} : { shadowCasterSide: options.shadowCasterSide })
    }).execute({ device, width: 32, height: 32 } as never);
    const modes = device.drawCommands.map((command) => command.renderState?.cullMode ?? "unset");
    device.endFrame();
    built.dispose();
    return modes;
  }

  for (const withVariant of [false, true]) {
    const path = withVariant ? "variant depth program" : "lean depth program";
    it(`${path}: a shadow pass culls by shadowCullMode`, () => {
      expect(cullModes({ shadowCasterSide: true, variant: withVariant })).toEqual(["back"]);
      expect(cullModes({ shadowCullMode: "front", shadowCasterSide: true, variant: withVariant })).toEqual(["front"]);
      expect(cullModes({ shadowCullMode: "none", shadowCasterSide: true, variant: withVariant })).toEqual(["none"]);
      expect(cullModes({ cullMode: "none", shadowCullMode: "back", shadowCasterSide: true, variant: withVariant })).toEqual(["back"]);
    });

    it(`${path}: a depth pass that is not a shadow pass keeps the material's faces`, () => {
      expect(cullModes({ shadowCullMode: "front", variant: withVariant })).toEqual(["back"]);
      expect(cullModes({ shadowCullMode: "front", shadowCasterSide: false, variant: withVariant })).toEqual(["back"]);
      expect(cullModes({ cullMode: "none", shadowCullMode: "front", variant: withVariant })).toEqual(["none"]);
    });
  }

  it("a named imported override invalidates a prepared caster without invalidating a depth prepass", () => {
    const [leaf] = modelRenderStateOverrides(undefined, [{ target: "Leaf", side: "front", shadowSide: "back" }], "model");
    expect(leaf!.materialName).toBe("Leaf");
    const built = new PBRMaterial({ renderState: leaf!.renderState });
    const geometry = Geometry.triangle(), device = new MockRenderDevice();
    const context = { device, width: 16, height: 16 };
    const casters = [{ geometry, material: built }];
    try {
      device.beginFrame(16, 16);
      const shadow = new DepthPass({ casters, shadowCasterSide: true });
      const depth = new DepthPass({ casters, clippingPass: "depth" });
      const previous = shadow.prepare(context), unchanged = depth.prepare(context);
      Object.assign(built.renderState, { shadowCullMode: "none" });
      expect(() => shadow.executePrepared(context, previous)).toThrow(/stale/i);
      previous.dispose();
      depth.executePrepared(context, unchanged);
      shadow.execute(context);
      expect(device.drawCommands.map(draw => draw.renderState?.cullMode)).toEqual(["back", "none"]);
      device.endFrame();
    } finally { geometry.dispose(); built.dispose(); device.dispose(); }
  });

  it("line casters are never culled", () => {
    expect(cullModes({ shadowCullMode: "front", shadowCasterSide: true, topology: "lines" })).toEqual(["none"]);
  });
});
