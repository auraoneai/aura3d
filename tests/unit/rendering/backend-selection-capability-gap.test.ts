import { describe, expect, it, vi } from "vitest";
import { createSelectedProductionRenderer as publicSelect } from "../../../packages/engine/src/agent-api/compiler/renderer";
import { createProductionRuntimePostprocess } from "../../../packages/engine/src/agent-api/compiler/postprocess";

// Internal hooks (kept off the emitted .d.ts so 5.0.x declarations stay byte-identical).
const createSelectedProductionRenderer = (publicSelect as unknown as Record<symbol, (...args: unknown[]) => ReturnType<typeof publicSelect>>)[
  Symbol.for("@aura3d/root-renderer/select-with-webgpu-gap/v1")] as (...args: unknown[]) => ReturnType<typeof publicSelect>;
void createProductionRuntimePostprocess;
import { resolveBackendOptions } from "../../../packages/engine/src/agent-api/app/rendererOptions";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { effects, primitives, scene } from "../../../packages/engine/src/agent-api/index";

const gap = () => ({ code: "DEPTH_POSTPROCESS_UNSUPPORTED", missing: ["depth-textures"] });
const fakeCreate = () => {
  const requests: string[] = [];
  const create = vi.fn(async (options: { backend?: string }) => {
    requests.push(options.backend!);
    return { device: { kind: options.backend, info: { capabilities: ["native-render-pipeline", "canvas-surface"] } }, dispose() {} } as never;
  });
  return { create, requests };
};

describe("backend selection: scene capability the WebGPU device cannot provide", () => {
  it("falls back to WebGL2 without touching the WebGPU canvas when fallback is allowed", async () => {
    const { create, requests } = fakeCreate();
    const result = await createSelectedProductionRenderer({} as never, resolveBackendOptions({ backend: "auto" } as never), create as never, gap);
    expect(requests).toEqual(["webgl2"]);
    expect(result.selection).toMatchObject({ requested: "auto", active: "webgl2", fallbackReason: "DEPTH_POSTPROCESS_UNSUPPORTED", missingFeatures: ["depth-textures"] });
  });

  it("honors allowFallback: true on an explicit webgpu request", async () => {
    const { create, requests } = fakeCreate();
    const result = await createSelectedProductionRenderer({} as never, resolveBackendOptions({ backend: "webgpu", allowFallback: true } as never), create as never, gap);
    expect(requests).toEqual(["webgl2"]);
    expect(result.selection.active).toBe("webgl2");
  });

  it("throws the capability code, creating nothing, when fallback is not allowed", async () => {
    const { create } = fakeCreate();
    await expect(createSelectedProductionRenderer({} as never, resolveBackendOptions({ backend: "webgpu" } as never), create as never, gap))
      .rejects.toMatchObject({ code: "DEPTH_POSTPROCESS_UNSUPPORTED" });
    await expect(createSelectedProductionRenderer({} as never, resolveBackendOptions({ backend: "auto", allowFallback: false } as never), create as never, gap))
      .rejects.toMatchObject({ code: "DEPTH_POSTPROCESS_UNSUPPORTED" });
    expect(create).not.toHaveBeenCalled();
  });

  it("keeps WebGPU when the scene has no gap, and never consults the gate for a WebGL2 request", async () => {
    const { create, requests } = fakeCreate();
    const gate = vi.fn(() => undefined);
    const result = await createSelectedProductionRenderer({} as never, resolveBackendOptions({ backend: "auto" } as never), create as never, gate);
    expect(requests).toEqual(["webgpu"]);
    expect(result.selection.active).toBe("webgpu");
    const strict = vi.fn(gap);
    await createSelectedProductionRenderer({} as never, resolveBackendOptions({ backend: "webgl2" } as never), create as never, strict);
    expect(strict).not.toHaveBeenCalled();
  });
});

describe("backend selection: fallback is announced and native DoF combinations are pre-checked", () => {
  it("warns once with the requested backend, code and missing features on a capability-gap fallback", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const { create } = fakeCreate();
      await createSelectedProductionRenderer({} as never, resolveBackendOptions({ backend: "webgpu", allowFallback: true } as never), create as never, gap);
      expect(warn.mock.calls.filter(([line]) => String(line).includes("BACKEND_FALLBACK"))).toEqual([
        ["[aura3d] BACKEND_FALLBACK: requested webgpu, using webgl2 (DEPTH_POSTPROCESS_UNSUPPORTED: depth-textures)"]
      ]);
    } finally { warn.mockRestore(); }
  });

  it("warns when WebGPU initialization fails and WebGL2 takes over", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const create = vi.fn(async (options: { backend?: string }) => {
        if (options.backend === "webgpu") throw Object.assign(new Error("no adapter"), { code: "WEBGPU_ADAPTER_UNAVAILABLE" });
        return { device: { kind: "webgl2", info: { capabilities: [] } }, dispose() {} } as never;
      });
      const result = await createSelectedProductionRenderer({} as never, resolveBackendOptions({ backend: "auto" } as never), create as never);
      expect(result.selection).toMatchObject({ active: "webgl2", fallbackReason: "WEBGPU_ADAPTER_UNAVAILABLE" });
      expect(warn).toHaveBeenCalledWith("[aura3d] BACKEND_FALLBACK: requested auto, using webgl2 (WEBGPU_ADAPTER_UNAVAILABLE)");
    } finally { warn.mockRestore(); }
  });

  it("reports the native DoF combination gap from the final post bag before any WebGPU context", () => {
    const dofGap = (Renderer as unknown as Record<symbol, (post: unknown) => { code: string; missing: string[] } | undefined>)[
      Symbol.for("@aura3d/rendering/webgpu-dof-gap/v1")];
    const dof = { focusDistance: 4, aperture: 2.8 };
    const base = { v2: true, pipeline: { antiAliasing: "off", dof } };
    expect(dofGap(base)).toBeUndefined();
    // WP-06 + row 22: every valid combination renders on WebGPU (strict or general scene route); only malformed options are a gap.
    expect(dofGap({ v2: true, pipeline: { antiAliasing: "msaa", dof, vignette: { intensity: 0.3 }, filmGrain: { intensity: 0.1 } } })).toBeUndefined();
    expect(dofGap({ v2: true, pipeline: { antiAliasing: "smaa", dof, lut: {} } })).toBeUndefined();
    expect(dofGap({ v2: true, pipeline: { antiAliasing: "off", dof }, outline: { color: [1, 1, 1, 1] } })).toBeUndefined();
    expect(dofGap({ v2: true, pipeline: { antiAliasing: "taa", dof } })).toBeUndefined();
    expect(dofGap({ v2: true, pipeline: { antiAliasing: "off", dof }, chromaticAberration: { strength: 0.5 }, contactShadow: {} })).toBeUndefined();
    expect(dofGap({ v2: true, pipeline: { antiAliasing: "off", dof: 3 } })).toEqual({ code: "WEBGPU_DOF_INVALID", missing: ["depth-of-field-options"] });
    expect(dofGap({ v2: true, pipeline: { antiAliasing: "off" } })).toBeUndefined();
    expect(dofGap({ pipeline: { dof } })).toBeUndefined();
  });
});

describe("backend selection: the gap check sees context recorded synchronously after the mount starts", () => {
  it("evaluates the WebGPU gap only after a microtask, so post context recorded right after createAuraApp is visible", async () => {
    const { create, requests } = fakeCreate();
    let recorded = false;
    const lateGap = vi.fn(() => recorded ? { code: "WEBGPU_DOF_COMBINATION_UNSUPPORTED", missing: ["vignette"] } : undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const pending = createSelectedProductionRenderer({} as never, resolveBackendOptions({ backend: "webgpu", allowFallback: true } as never), create as never, lateGap);
      recorded = true; // what the C-38 post extension does synchronously after the mount begins
      const result = await pending;
      expect(lateGap).toHaveBeenCalledTimes(1);
      expect(requests).toEqual(["webgl2"]);
      expect(result.selection).toMatchObject({ active: "webgl2", fallbackReason: "WEBGPU_DOF_COMBINATION_UNSUPPORTED", missingFeatures: ["vignette"] });
    } finally { warn.mockRestore(); }
  });
});

describe("backend selection: ambient occlusion is no longer a WebGPU gap", () => {
  it("passes an ambient-occlusion scene through the post pre-check", () => {
    const postGap = (createProductionRuntimePostprocess as unknown as Record<symbol, (snapshot: unknown, canvas: unknown) => unknown>)[
      Symbol.for("@aura3d/root-postprocess/webgpu-post-gap/v1")]!;
    const canvas = { width: 64, height: 64 };
    const ao = scene().add(primitives.box()).add(effects.ambientOcclusion({ radius: 0.5, intensity: 0.4 })).toJSON();
    expect(createProductionRuntimePostprocess(ao, [], 64, 64, true, { canvas: canvas as never }).ssao).toBeTruthy();
    expect(postGap(ao, canvas)).toBeUndefined();
    // A stage without a WebGPU twin is still a gap, and the report names it.
    const ssr = scene().add(primitives.box()).add(effects.ambientOcclusion()).add(effects.screenSpaceReflections()).toJSON();
    expect(postGap(ssr, canvas)).toEqual({ code: "DEPTH_POSTPROCESS_UNSUPPORTED", missing: ["depth-textures", "legacy-ssr"] });
  }, 30_000);
});

describe("backend selection: ambient occlusion on a multisampled forward target", () => {
  it("passes a v2 GTAO scene on msaa, and keeps the gap for a legacy-only ssao on msaa", async () => {
    const { resolveQrFlags } = await import("../../../packages/engine/src/contracts/flags");
    const { recordAuthoredPostContext } = await import("../../../packages/engine/src/agent-api/postBridge");
    const postGap = (createProductionRuntimePostprocess as unknown as Record<symbol, (snapshot: unknown, canvas: unknown) => unknown>)[
      Symbol.for("@aura3d/root-postprocess/webgpu-post-gap/v1")]!;
    const flags = resolveQrFlags({ options: ["post"] });
    // High's tier default is TAA (single-sample); author MSAA to keep the multisampled forward target under test.
    const ao = scene().add(primitives.box()).add(effects.ambientOcclusion({ radius: 0.5, intensity: 0.4 })).add(effects.antiAlias({ mode: "msaa" })).toJSON();
    // Strict v2 (High tier, authored MSAA): 4x forward target and a pipeline.ao stage, which the native GTAO reads multisampled.
    const strict = { width: 640, height: 360 };
    recordAuthoredPostContext({ flags, options: {} }, { canvas: strict } as never);
    const v2 = createProductionRuntimePostprocess(ao, [], 640, 360, true, { canvas: strict as never });
    expect(v2.sampleCount).toBe(4);
    expect((v2.pipeline as { ao?: unknown }).ao).toBeTruthy();
    expect(postGap(ao, strict)).toBeUndefined();
    // compat.post "3.0": the same 4x target but only the legacy ssao pass, which needs single-sample depth.
    const compat = { width: 640, height: 360 };
    recordAuthoredPostContext({ flags, options: { compat: { post: "3.0" } } }, { canvas: compat } as never);
    const legacy = createProductionRuntimePostprocess(ao, [], 640, 360, true, { canvas: compat as never });
    expect(legacy.sampleCount).toBe(4);
    expect(legacy.v2).not.toBe(true);
    expect(postGap(ao, compat)).toEqual({ code: "DEPTH_POSTPROCESS_UNSUPPORTED", missing: ["depth-textures", "legacy-ssao-msaa"] });
  }, 60_000);
});
