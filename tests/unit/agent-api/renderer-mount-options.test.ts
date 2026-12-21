// `createAuraApp({ renderer: { strictMount, compile, debug, resolution, msaa } })`: each option's consumer.
import { describe, expect, it, vi } from "vitest";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { createDegradationSink } from "../../../packages/engine/src/agent-api/compiler/degradation";
import { resolveRendererCompileOption, runMountPrecompile } from "../../../packages/engine/src/agent-api/app/frameLoop";
import { applyRendererDebug, resolveRendererDebugOption } from "../../../packages/engine/src/agent-api/compiler/rendererDebug";
import { applyRendererMsaa, resolveRendererMsaaOption } from "../../../packages/engine/src/agent-api/app/rendererMsaa";
import { automaticResolutionScaleFloor, resolveAppPixelRatio } from "../../../packages/engine/src/agent-api/app/pixelRatio";
import { canvasContextHasMsaa } from "../../../packages/engine/src/agent-api/app/renderPath";
import { installWebGPUDebugAids } from "../../../packages/rendering/src/webgpu/DebugAids";
import { runtimeQualityStateFor, resolvePostAntiAlias, QUALITY_TIERS } from "@aura3d/rendering";
import type { MutableDiagnostics } from "../../../packages/engine/src/agent-api/diagnostics";

const FLAGS = resolveQrFlags({ options: ["none"] });
const diagnostics = (): MutableDiagnostics => ({ warnings: [], errors: [] } as unknown as MutableDiagnostics);

describe("renderer.strictMount: mount-scoped strict degradation", () => {
  it("throws while the mount is in progress and records once it has finished", () => {
    let mounting = true;
    const recorded: string[] = [];
    const sink = createDegradationSink({ strict: () => mounting, onDegradation: (d) => recorded.push(d.code) });
    expect(() => sink({ code: "capability-degraded", message: "during mount" })).toThrow(expect.objectContaining({ code: "capability-degraded" }));
    mounting = false;
    expect(() => sink({ code: "capability-degraded", message: "after mount" })).not.toThrow();
    expect(recorded).toEqual(["capability-degraded"]);
  });

  it("a boolean strict keeps its old behaviour", () => {
    expect(() => createDegradationSink({ strict: true })({ code: "option-ignored", message: "x" })).toThrow();
    expect(() => createDegradationSink({ strict: false })({ code: "option-ignored", message: "x" })).not.toThrow();
  });
});

describe("renderer.compile: pre-first-frame warmup", () => {
  it("normalises the option", () => {
    expect(resolveRendererCompileOption(undefined)).toBeUndefined();
    expect(resolveRendererCompileOption(false)).toBeUndefined();
    expect(resolveRendererCompileOption(true)).toEqual({ timeoutMs: 15_000 });
    expect(resolveRendererCompileOption({ anticipatedDirectLights: [{ point: 2 }], timeoutMs: 500 })).toEqual({ anticipatedDirectLights: [{ point: 2 }], timeoutMs: 500 });
    expect(() => resolveRendererCompileOption("yes")).toThrow(TypeError);
  });

  it("runs renderer.precompile and records the result", async () => {
    const precompile = vi.fn(async () => ({ compiledPrograms: 7, durationMs: 12, fallbackReasons: ["target-requires-live-frame"] }));
    const state = diagnostics();
    await runMountPrecompile({ precompile }, { renderer: { compile: { anticipatedDirectLights: [{ spot: 1 }] } } }, FLAGS, state);
    expect(precompile).toHaveBeenCalledWith(0, { anticipatedDirectLights: [{ spot: 1 }], timeoutMs: 15_000 });
    expect(state.rendererMount?.precompile).toEqual({ status: "compiled", compiledPrograms: 7, durationMs: 12, fallbackReasons: ["target-requires-live-frame"] });
    expect(state.warnings).toEqual([]);
  });

  it("does nothing when compile is unset", async () => {
    const precompile = vi.fn();
    const state = diagnostics();
    await runMountPrecompile({ precompile }, {}, FLAGS, state);
    expect(precompile).not.toHaveBeenCalled();
    expect(state.rendererMount).toBeUndefined();
  });

  it("a failure warns, or fails the mount under strictMount", async () => {
    const precompile = async () => { throw new Error("pipeline boom"); };
    const lax = diagnostics();
    await runMountPrecompile({ precompile }, { renderer: { compile: true } }, FLAGS, lax);
    expect(lax.rendererMount?.precompile?.status).toBe("failed");
    expect(lax.warnings.join(" ")).toContain("RENDERER_PRECOMPILE_FAILED");
    const strict = diagnostics();
    await expect(runMountPrecompile({ precompile }, { renderer: { compile: true, strictMount: true } }, FLAGS, strict))
      .rejects.toMatchObject({ code: "renderer-mount-failed" });
    // strictMount: false overrides an app-wide strict.
    const overridden = diagnostics();
    await expect(runMountPrecompile({ precompile }, { strict: true, renderer: { compile: true, strictMount: false } }, FLAGS, overridden)).resolves.toBeUndefined();
  });
});

describe("renderer.debug", () => {
  it("normalises the option", () => {
    expect(resolveRendererDebugOption(undefined)).toEqual({ labels: false, validation: false });
    expect(resolveRendererDebugOption(true)).toEqual({ labels: true, validation: true });
    expect(resolveRendererDebugOption({ validation: true })).toEqual({ labels: false, validation: true });
  });

  it("WebGL2 reports labels unsupported and validation active", () => {
    const report = applyRendererDebug(true, "webgl2", {}, () => {});
    expect(report).toMatchObject({ backend: "webgl2", labels: "unsupported", validation: "active", validationErrors: 0 });
    expect(applyRendererDebug(undefined, "webgl2", {}, () => {})).toBeUndefined();
  });

  it("WebGPU wraps passes in debug groups and reports validation scope errors", async () => {
    const calls: string[] = [];
    let listener: ((event: { error?: { message?: string } }) => void) | undefined;
    const native = {
      createCommandEncoder: (descriptor?: { label?: string }) => ({
        beginRenderPass: (pass: { label?: string }) => ({
          pushDebugGroup: (label: string) => calls.push(`push:${label}`),
          popDebugGroup: () => calls.push("pop"),
          end: () => calls.push(`end:${pass.label ?? descriptor?.label}`)
        })
      }),
      pushErrorScope: () => calls.push("scope"),
      popErrorScope: async () => ({ message: "bad bind group" }),
      addEventListener: (_type: string, fn: typeof listener) => { listener = fn; },
      removeEventListener: () => { listener = undefined; }
    };
    const errors: string[] = [];
    const aids = installWebGPUDebugAids(native, { labels: true, validation: true, onError: (m) => errors.push(m) });
    expect(aids.labels).toBe("active");
    expect(aids.validation).toBe("active");
    aids.beginFrame();
    const encoder = native.createCommandEncoder({ label: "forward" }) as unknown as { beginRenderPass(d: { label?: string }): { end(): void } };
    encoder.beginRenderPass({ label: "opaque" }).end();
    aids.endFrame();
    await Promise.resolve(); await Promise.resolve();
    expect(calls).toEqual(["scope", "push:opaque", "pop", "end:opaque"]);
    listener?.({ error: { message: "lost texture" } });
    expect(errors).toEqual(["WEBGPU_VALIDATION_ERROR: bad bind group", "WEBGPU_VALIDATION_ERROR (uncaptured): lost texture"]);
    expect(aids.errorCount).toBe(2);
    aids.dispose();
    expect(listener).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(native, "createCommandEncoder")).toBe(true);
  });

  it("the engine routes WebGPU device errors into diagnostics", () => {
    const setDebugAids = vi.fn(() => ({ labels: "active" as const, validation: "active" as const, errorCount: 3 }));
    const onError = () => {};
    const report = applyRendererDebug({ labels: true }, "webgpu", { setDebugAids }, onError);
    expect(setDebugAids).toHaveBeenCalledWith({ labels: true, validation: false, onError });
    expect(report).toMatchObject({ backend: "webgpu", labels: "active", validation: "off", validationErrors: 3 });
  });
});

describe("renderer.resolution", () => {
  const base = { option: undefined, profilePixelRatio: 1.5, maxPixelRatio: 2, devicePixelRatio: 3, legacyDevicePixelRatio: () => 2 };
  it("pixelRatio and maxPixelRatio set the backing ratio; a top-level pixelRatio still wins", () => {
    expect(resolveAppPixelRatio({ ...base, flagOn: true })).toBe(2);
    expect(resolveAppPixelRatio({ ...base, flagOn: true, resolution: { maxPixelRatio: 1.25 } })).toBe(1.25);
    expect(resolveAppPixelRatio({ ...base, flagOn: true, resolution: { pixelRatio: 0.75 } })).toBe(0.75);
    expect(resolveAppPixelRatio({ ...base, flagOn: false, resolution: { pixelRatio: "device", maxPixelRatio: 2.5 } })).toBe(2.5);
    expect(resolveAppPixelRatio({ ...base, flagOn: true, option: 1, resolution: { pixelRatio: 0.75 } })).toBe(1);
    expect(() => resolveAppPixelRatio({ ...base, flagOn: true, resolution: { pixelRatio: -1 } })).toThrow(RangeError);
  });

  it("floors the governed scale at minRenderScale and one backing pixel per CSS pixel", () => {
    expect(automaticResolutionScaleFloor(undefined, 2)).toBe(0.5);
    expect(automaticResolutionScaleFloor({ minRenderScale: 0.8 }, 2)).toBe(0.8);
    expect(automaticResolutionScaleFloor({ allowSubCssResolution: true }, 2)).toBe(0);
    expect(automaticResolutionScaleFloor({ allowSubCssResolution: true, minRenderScale: 0.3 }, 2)).toBe(0.3);
  });
});

describe("renderer.msaa", () => {
  it("normalises the option", () => {
    expect(resolveRendererMsaaOption(undefined)).toBeUndefined();
    expect(resolveRendererMsaaOption(true)).toBe(4);
    expect(resolveRendererMsaaOption(false)).toBe(1);
    expect(resolveRendererMsaaOption({ samples: 4 })).toBe(4);
    expect(() => resolveRendererMsaaOption(8)).toThrow(RangeError);
  });

  it("pins the sample count the post chain resolves and reports a fallback", () => {
    const canvas = {};
    let submitted: { authored: { resolvedAntiAlias: { sampleCount: number; reason?: string } } } | null = null;
    const warnings: string[] = [];
    const report = applyRendererMsaa(canvas, 4, () => submitted, (m) => warnings.push(m))!;
    expect(runtimeQualityStateFor(canvas)?.pinnedSampleCount).toBe(4);
    // The pin drives resolvePostAntiAlias even on a tier whose default is no MSAA (low).
    const resolved = resolvePostAntiAlias({ settings: QUALITY_TIERS.low, tier: "low", authored: "auto", renderPixels: 100, velocity: { moving: 0, movingWithHistory: 0 }, pinnedSampleCount: 4 } as never);
    expect(resolved.sampleCount).toBe(4);
    expect(report.resolved).toBeNull();
    submitted = { authored: { resolvedAntiAlias: { sampleCount: 1, reason: "msaa-pixel-guard" } } };
    expect({ ...report }).toEqual({ requested: 4, resolved: 1, reason: "msaa-pixel-guard" });
    expect(warnings).toEqual(["MSAA_REQUEST_UNAVAILABLE: renderer.msaa asked for 4x; the frame resolved 1x (msaa-pixel-guard)."]);
  });

  it("msaa: 1 records a canvas context without MSAA (keeps it off the direct path)", () => {
    const canvas = {};
    applyRendererMsaa(canvas, 1, () => null, () => {});
    expect(runtimeQualityStateFor(canvas)?.pinnedSampleCount).toBe(1);
    expect(canvasContextHasMsaa(canvas)).toBe(false);
  });
});
