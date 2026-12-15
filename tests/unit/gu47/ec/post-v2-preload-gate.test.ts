import { afterEach, describe, expect, it, vi } from "vitest";
import { createTrustedQrFlags } from "../../../../packages/rendering/src/contracts/core";
import * as rendering from "@aura3d/rendering";
import {
  createPrd03PostSurface,
  createRootPostPipeline,
  Prd03PostSurface,
  resetAuthoredPostContext,
  resetRuntimePostOverrides,
  resolvePostStagePrecedence,
  shouldPreloadPostV2Modules
} from "../../../../packages/engine/src/agent-api/postBridge";
import { effects, lights, primitives, scene } from "../../../../packages/engine/src/agent-api/index";
import { createPlainOutput } from "../../../../packages/engine/src/agent-api/looks/plainLook";
import { QUALITY_TIERS } from "../../../../packages/rendering/src/contracts/quality";

describe("postBridge: deferred v2 module preload gating (P3/P5)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    resetAuthoredPostContext();
    resetRuntimePostOverrides();
  });

  const coreAndPostFlags = createTrustedQrFlags({ A3D_QR_CORE: "v2", A3D_QR_POST: true });
  const postOnlyFlags = createTrustedQrFlags({ A3D_QR_POST: true });
  const postOffFlags = createTrustedQrFlags({ A3D_QR_CORE: "v2", A3D_QR_POST: false });

  const plainCubeScene = () =>
    scene()
      .add(lights.directional({ position: [1, -1, 1], intensity: 2 }))
      .add(primitives.box({ size: [1, 1, 1] }));

  it("does NOT preload v2 modules for effects: false plain direct-path scenes, safe-basic, compat 3.0, or flag-off", () => {
    const spy = vi.spyOn(rendering, "postV2ModulesReady").mockResolvedValue(undefined);
    const plainSnapshot = plainCubeScene().toJSON();

    expect(shouldPreloadPostV2Modules(coreAndPostFlags, { scene: plainSnapshot, effects: false })).toBe(false);
    expect(shouldPreloadPostV2Modules(coreAndPostFlags, { scene: plainCubeScene(), effects: false })).toBe(false);
    expect(shouldPreloadPostV2Modules(coreAndPostFlags, { scene: plainSnapshot, effects: false, output: createPlainOutput() })).toBe(false);
    expect(shouldPreloadPostV2Modules(coreAndPostFlags, { scene: plainSnapshot, quality: "safe-basic" })).toBe(false);
    expect(shouldPreloadPostV2Modules(coreAndPostFlags, { scene: plainSnapshot, compat: { post: "3.0" } })).toBe(false);
    expect(shouldPreloadPostV2Modules(postOffFlags, { scene: plainSnapshot })).toBe(false);
    expect(shouldPreloadPostV2Modules(postOnlyFlags, { scene: plainSnapshot, effects: false })).toBe(false);

    const surface = createPrd03PostSurface({ canvas: undefined } as never, {
      flags: coreAndPostFlags,
      options: { scene: plainSnapshot, effects: false }
    }) as Prd03PostSurface;
    expect(spy).not.toHaveBeenCalled();
    surface.dispose();
  });

  it("DOES preload v2 modules when post-processing is active (defaults, authored effects, non-plain output, or WebGPU)", () => {
    const spy = vi.spyOn(rendering, "postV2ModulesReady").mockResolvedValue(undefined);
    const plainSnapshot = plainCubeScene().toJSON();
    const bloomSnapshot = plainCubeScene().add(effects.bloom({ intensity: 0.5 })).toJSON();

    expect(shouldPreloadPostV2Modules(coreAndPostFlags, { scene: plainSnapshot })).toBe(true);
    expect(shouldPreloadPostV2Modules(coreAndPostFlags, { scene: bloomSnapshot, effects: false })).toBe(true);
    expect(shouldPreloadPostV2Modules(coreAndPostFlags, { scene: plainSnapshot, effects: false, output: { toneMapping: "aces" } })).toBe(true);
    expect(shouldPreloadPostV2Modules(coreAndPostFlags, { scene: plainSnapshot, effects: false, renderer: { backend: "webgpu" } })).toBe(true);

    const surface = createPrd03PostSurface({ canvas: undefined } as never, {
      flags: coreAndPostFlags,
      options: { scene: bloomSnapshot, effects: false }
    }) as Prd03PostSurface;
    expect(spy).toHaveBeenCalledTimes(1);
    surface.dispose();
  });

  it("loads v2 modules on demand when a direct-path surface later calls addPostPass, setEffect, or setEffectEnabled(true)", () => {
    const spy = vi.spyOn(rendering, "postV2ModulesReady").mockResolvedValue(undefined);
    const plainSnapshot = plainCubeScene().toJSON();
    const surface = createPrd03PostSurface({ canvas: undefined } as never, {
      flags: coreAndPostFlags,
      options: { scene: plainSnapshot, effects: false }
    }) as Prd03PostSurface;
    expect(spy).not.toHaveBeenCalled();

    surface.setEffectEnabled("bloom", false);
    expect(spy).not.toHaveBeenCalled();

    surface.setEffect("bloom", { intensity: 0.9 });
    expect(spy).toHaveBeenCalledTimes(1);

    surface.setEffectEnabled("bloom", true);
    expect(spy).toHaveBeenCalledTimes(2);

    const release = surface.addPostPass({
      name: "on-demand-pass",
      insertAt: "before-tonemap",
      fragment: { glsl: "void main() { outColor = texture(u_color, v_uv); }" }
    });
    expect(spy).toHaveBeenCalledTimes(3);
    release();
    surface.dispose();
  });

  it("accepts runtime SAO scale patches via setEffect and reports S2-ssao precedence cleanly", () => {
    vi.spyOn(rendering, "postV2ModulesReady").mockResolvedValue(undefined);
    const surface = createPrd03PostSurface({ canvas: undefined } as never, {
      flags: coreAndPostFlags,
      options: { effects: false }
    }) as Prd03PostSurface;
    expect(() => surface.setEffect("ambientOcclusion", { mode: "sao", scale: 1.5, bias: 0.01 })).not.toThrow();

    const pipeline = createRootPostPipeline({ nodes: [] } as never, undefined, undefined, QUALITY_TIERS.high);
    expect(pipeline.options.ao).toMatchObject({ mode: "sao", scale: 1.5, bias: 0.01 });

    const ssaoA = { kind: "effect", effect: "ambient-occlusion", name: "first-ssao", mode: "ssao" } as never;
    const contactB = { kind: "effect", effect: "contact-occlusion", name: "contact" } as never;
    const precedence = resolvePostStagePrecedence([ssaoA, contactB], [ssaoA, contactB]);
    expect(precedence.diagnostics).toHaveLength(1);
    expect(precedence.diagnostics[0]!.effect).toBe("S2-ssao");
    surface.dispose();
  });
});
