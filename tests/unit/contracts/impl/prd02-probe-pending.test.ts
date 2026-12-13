/**
 * ENVIRONMENT_PROBE_PENDING (L4, qr flags `all`): an HDRI environment request
 * whose C-09 factory resolved to the pending stub rejected inside an
 * un-awaited upgrade promise with `ENVIRONMENT_PROBE_PENDING:fromEquirect`.
 * That surfaced as an unhandled rejection or page error on a frame that was
 * already drawing the neutral floor. As three.js PMREM does async, the floor
 * keeps rendering until the probe is ready. The failure is handled (one
 * warning, never an error), the loader resolves the factory when the load
 * runs, and the caller is told the failure is retryable.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolveQrFlags } from "../../../../packages/engine/src/contracts/flags";
import { MockRenderDevice } from "../../../../packages/rendering/src/RenderDevice";
import { Texture } from "../../../../packages/rendering/src/Texture";
import {
  environmentProbeFactorySlot,
  isEnvironmentProbeFactoryPending,
  type EnvironmentProbe
} from "../../../../packages/rendering/src/contracts/environment";
import { createEnvironmentProbeFactory } from "../../../../packages/rendering/src/environment/EnvironmentProbeFactory";
import { EnvironmentCache, defaultProbeLoader } from "../../../../packages/rendering/src/environment/EnvironmentCache";
import {
  bindPrd02EnvironmentProbe,
  environmentProbeOutcome,
  explicitEnvironmentResolution,
  isEnvironmentProbePendingError,
  prd02EnvironmentProbeRequestKey
} from "../../../../packages/engine/src/agent-api/compiler/environment";
import type { AuraEnvironmentNodeV2 } from "../../../../packages/engine/src/agent-api/nodes/environments";
import { environments } from "../../../../packages/engine/src/agent-api/nodes/environments.composite";

const HDR = "fixtures/environment-corpus/hdri/studio_small_08_1k.hdr";
// Lighting off: the slot always hands out the pending stub, whether or not
// the lane has provided it. A3D_QR_LIGHTING is default-on since #1238, so
// flag-off must be explicit.
const LIGHTING_OFF = resolveQrFlags({ options: { A3D_QR_LIGHTING: false } });
const LIGHTING_ON = resolveQrFlags({ options: { A3D_QR_LIGHTING: true } });
const HDRI_RESOLUTION = {
  kind: "neutral-room" as const, probe: { hdri: "studio.hdr" },
  intensity: 1, diffuseIntensity: 1, specularIntensity: 1, rotation: 0,
  background: false as const, ambient: null
};

function stubHdrFetch() {
  const bytes = readFileSync(HDR);
  const fetchSpy = vi.fn(async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
  }));
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

const CAPTURE_RESOLUTION = {
  ...HDRI_RESOLUTION,
  probe: { capture: { include: "all", position: [0, 30, 0], resolution: 128, near: 0.1, far: 5000 } }
} as const;

function stubProbe(source: "neutral" | "capture"): EnvironmentProbe {
  const specularCube = new Texture({ width: 1, height: 1, dimension: "cube", renderAttachment: true });
  return {
    kind: "environment-probe",
    specularCube,
    mipCount: 1,
    faceSize: 128,
    sh9: new Float32Array(27),
    shTexture: null,
    background: null,
    source,
    dispose() { specularCube.dispose(); }
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("environment probe pending: the floor renders, nothing throws into the frame", () => {
  it("does not acquire a baked probe for environments.none()", () => {
    const device = new MockRenderDevice();
    const acquire = vi.spyOn(EnvironmentCache.prototype, "acquire");
    try {
      const resolution = explicitEnvironmentResolution(environments.none().toJSON() as unknown as AuraEnvironmentNodeV2, null)!;
      expect(resolution).toMatchObject({ intensity: 0, diffuseIntensity: 0, specularIntensity: 0, background: false });
      const binding = bindPrd02EnvironmentProbe(resolution, { device, tier: "medium", flags: LIGHTING_ON, onUpgrade: vi.fn() });
      expect(binding.probe.source).toBe("neutral");
      expect(binding.pending).toBeNull();
      expect(acquire).not.toHaveBeenCalled();
      const lit = explicitEnvironmentResolution(environments.neutral().toJSON() as unknown as AuraEnvironmentNodeV2, null)!;
      expect(prd02EnvironmentProbeRequestKey(resolution)).not.toBe(prd02EnvironmentProbeRequestKey(lit));
    } finally {
      device.dispose();
    }
  });
  it("the stub is identifiable, and its HDRI load rejects before fetching", async () => {
    const device = new MockRenderDevice();
    const stub = environmentProbeFactorySlot.get(LIGHTING_OFF)(device);
    expect(isEnvironmentProbeFactoryPending(stub)).toBe(true);
    expect(isEnvironmentProbeFactoryPending(createEnvironmentProbeFactory(device))).toBe(false);
    const fetchSpy = stubHdrFetch();
    await expect(defaultProbeLoader(stub)({ url: "studio.hdr", tier: "medium" })).rejects.toThrow("ENVIRONMENT_PROBE_PENDING:fromEquirect");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a getter loader uses the factory current at load time (late provider)", async () => {
    stubHdrFetch();
    const device = new MockRenderDevice();
    const stub = environmentProbeFactorySlot.get(LIGHTING_OFF)(device);
    let current = stub;
    const loader = defaultProbeLoader(() => current);
    await expect(loader({ url: "studio.hdr", tier: "medium" })).rejects.toSatisfy(isEnvironmentProbePendingError);
    current = createEnvironmentProbeFactory(device);
    const probe = await loader({ url: "studio.hdr", tier: "medium" });
    expect(probe.source).toBe("hdri");
    expect(probe.mipCount).toBeGreaterThan(1);
    // CPU HDR decode + PMREM: ~1.2 s locally, > 5 s on a loaded CI runner.
  }, 30_000);

  it("bind keeps the neutral floor, warns once, never errors, and reports a retryable failure", async () => {
    stubHdrFetch();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const device = new MockRenderDevice();
      const failures: boolean[] = [];
      const upgraded: EnvironmentProbe[] = [];
      for (let frame = 0; frame < 3; frame += 1) {
        const binding = bindPrd02EnvironmentProbe(HDRI_RESOLUTION, {
          device, tier: "medium", flags: LIGHTING_OFF,
          onUpgrade: (p) => upgraded.push(p),
          onUpgradeFailed: (_e, retryable) => failures.push(retryable)
        });
        // The frame draws with the floor immediately.
        expect(binding.probe.source).toBe("neutral");
        expect(binding.probe.specularCube).toBeTruthy();
        await expect(binding.pending!).rejects.toSatisfy(isEnvironmentProbePendingError);
      }
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(upgraded).toEqual([]);
      expect(failures).toEqual([true, true, true]);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0]![0])).toContain("neutral floor");
      expect(error).not.toHaveBeenCalled();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("a capture request with the pending factory binds the floor instead of calling fromScene", () => {
    const device = new MockRenderDevice();
    const cache = new EnvironmentCache(device, environmentProbeFactorySlot.get(LIGHTING_OFF)(device));
    const binding = bindPrd02EnvironmentProbe(
      { ...HDRI_RESOLUTION, probe: { capture: {} } } as never,
      { device, tier: "low", flags: LIGHTING_OFF, cache, captureRequest: { resolution: 128, renderFace: () => {} } }
    );
    expect(binding.probe.source).toBe("neutral");
    expect(binding.pending).toBeNull();
  });

  it("a direct capture owns its probe and releases the neutral floor reference", () => {
    const device = new MockRenderDevice();
    const factory = createEnvironmentProbeFactory(device);
    const cache = new EnvironmentCache(device, factory);
    const floor = cache.neutral("medium");
    expect(cache.refCount(floor)).toBe(1);
    const captured = stubProbe("capture");
    vi.spyOn(environmentProbeFactorySlot, "get").mockReturnValue(() => factory);
    const fromScene = vi.spyOn(factory, "fromScene").mockReturnValue(captured);
    const captureRequest = { resolution: 128 as const, near: 0.1, far: 5000, renderFace: () => {} };
    const binding = bindPrd02EnvironmentProbe(CAPTURE_RESOLUTION, {
      device, tier: "medium", flags: LIGHTING_ON, cache, captureRequest
    });
    expect(fromScene).toHaveBeenCalledWith(captureRequest, { faceSize: 128 });
    expect(binding).toMatchObject({ probe: captured, pending: null, ownsProbe: true });
    expect(binding.fallback).toBeUndefined();
    expect(cache.refCount(floor)).toBe(1);
    expect(environmentProbeOutcome(device, JSON.stringify(CAPTURE_RESOLUTION.probe))).toBe("ready");
    captured.dispose();
    cache.dispose();
  });

  it("a synchronous capture failure keeps the floor and reports a non-retryable fallback", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const device = new MockRenderDevice();
    const factory = createEnvironmentProbeFactory(device);
    vi.spyOn(environmentProbeFactorySlot, "get").mockReturnValue(() => factory);
    const failure = new Error("ENVIRONMENT_CAPTURE_FAILED");
    vi.spyOn(factory, "fromScene").mockImplementation(() => { throw failure; });
    const cache = new EnvironmentCache(device, factory);
    const floor = cache.neutral("medium");
    const onUpgradeFailed = vi.fn();
    const binding = bindPrd02EnvironmentProbe(CAPTURE_RESOLUTION, {
      device, tier: "medium", flags: LIGHTING_ON, cache,
      captureRequest: { resolution: 128, renderFace: () => {} },
      onUpgradeFailed
    });
    expect(binding).toMatchObject({ probe: floor, pending: null, fallback: true });
    expect(binding.ownsProbe).toBeUndefined();
    expect(cache.refCount(floor)).toBe(2);
    expect(onUpgradeFailed).toHaveBeenCalledWith(failure, false);
    expect(environmentProbeOutcome(device, JSON.stringify(CAPTURE_RESOLUTION.probe))).toBe("failed");
    cache.dispose();
  });
});
