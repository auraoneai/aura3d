import { describe, expect, it } from "vitest";
import { normalizeCreateAppRendererOptions, parseQualityRendererOptions } from "../../../packages/engine/src/agent-api/app/rendererOptions";
import { cameras } from "../../../packages/engine/src/agent-api/nodes/cameras";
import { ParticleBatchPass } from "../../../packages/rendering/src/vfx/ParticleBatchPass";
import { bindRuntimeQualityDevice, ensureRuntimeQualityState } from "../../../packages/rendering/src/quality/RuntimeQualityGovernor";
import type { RenderDevice } from "../../../packages/rendering/src/RenderDevice";

describe("WP23 runtime control precedence", () => {
  it("defaults to p95-120 (opt-out), validates legacy/off overrides, and preserves trial locks", () => {
    expect(normalizeCreateAppRendererOptions(undefined).runtimeQualityPolicy).toBe("p95-120");
    expect(normalizeCreateAppRendererOptions({ runtimeQualityPolicy: "legacy" }).runtimeQualityPolicy).toBe("legacy");
    expect(normalizeCreateAppRendererOptions({ runtimeQualityPolicy: "p95" }).runtimeQualityPolicy).toBe("p95");
    const options = { runtimeQualityPolicy: "p95-120" } as const;
    expect(normalizeCreateAppRendererOptions(options).runtimeQualityPolicy).toBe("p95-120");
    expect(parseQualityRendererOptions(options, "?aura3d-adaptive=0").adaptive).toBe(false);
    expect(parseQualityRendererOptions({ ...options, quality: "high" }, null).requested).toBe("high");
    expect(() => normalizeCreateAppRendererOptions({ runtimeQualityPolicy: "bad" } as never)).toThrow("QUALITY_OPTION_INVALID");
  });

  it("distinguishes an explicitly authored every-frame probe from the inferred default", () => {
    expect(cameras.cube().toJSON()).toMatchObject({ updateEvery: 1, defaultCadence: true });
    expect(cameras.cube({ updateEvery: 1 }).toJSON()).not.toHaveProperty("defaultCadence");
  });

  it("applies half resolution only where the composite is supported and no manual lock is set", () => {
    const state = ensureRuntimeQualityState({});
    const device = { kind: "webgl2", getRenderTarget: () => null } as unknown as RenderDevice;
    const gpu = { kind: "webgpu", getRenderTarget: () => null } as unknown as RenderDevice;
    bindRuntimeQualityDevice(device, state);
    bindRuntimeQualityDevice(gpu, state);
    const pass = new ParticleBatchPass(device);
    expect(pass.lowResActive).toBe(false);
    state.halfResParticles = true;
    expect(pass.lowResActive).toBe(true);
    expect(new ParticleBatchPass(gpu).lowResActive).toBe(false);
    pass.setLowResEnabled(false);
    expect(pass.lowResActive).toBe(false);
    pass.setLowResEnabled(true);
    state.halfResParticles = false;
    expect(pass.lowResActive).toBe(true);
  });
});
