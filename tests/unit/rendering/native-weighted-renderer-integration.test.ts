import { describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PerspectiveCamera } from "@aura3d/scene";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Renderer, type RendererPostProcessOptions } from "../../../packages/rendering/src/Renderer";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { WebGL2Device } from "../../../packages/rendering/src/WebGL2Device";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { registerFrameContributor } from "../../../packages/rendering/src/contracts/frameGraph";
import { TemporalHistory } from "../../../packages/rendering/src/TemporalHistory";
import { collectTransparency, PRD01_RENDERER } from "../../../packages/engine/src/lanes/prd01/diagnostics";
import { fakeWebGLCanvas } from "./static-unlit-fake-webgl";
import { markPostV2Presented, markTaaHistoryWritten } from "../../../packages/rendering/src/renderer/postSkipped";

const flags = createTrustedQrFlags({
  A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_CORE_OUTPUT: false,
  A3D_QR_MATERIALS: false, A3D_QR_LIGHTING: false, A3D_QR_POST: false
});

async function fixture(floatBlend = true) {
  const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4, qrFlags: flags });
  const device = renderer.device as MockRenderDevice;
  const originalDraw = device.draw.bind(device);
  const draws: Array<{ label: string | undefined; uniforms: Map<string, unknown>; depthTest: boolean; depthWrite: boolean }> = [];
  const spy = vi.spyOn(device, "draw").mockImplementation((command) => {
    draws.push({ label: command.label, uniforms: new Map(command.uniforms), depthTest: command.renderState?.depthTest ?? true, depthWrite: command.renderState?.depthWrite ?? true });
    return originalDraw(command);
  });
  Object.defineProperty(device.info, "capabilities", { configurable: true,
    value: [...device.info.capabilities!, "hdr-render-targets", ...(floatBlend ? ["float-blending"] : [])] });
  const geometry = Geometry.triangle();
  const opaque = new UnlitMaterial({ name: "opaque" });
  const alpha = new UnlitMaterial({ name: "transparent", color: [1, 0.2, 0.1, 0.5],
    renderState: { blend: true, blendMode: "alpha", depthWrite: false, cullMode: "none" } });
  const source = { cameraPolicy: "identity" as const, shadow: false as const, environmentLighting: false as const,
    transparencyMode: "weighted" as const, renderItems: [{ geometry, material: opaque }, { geometry, material: alpha }],
    postprocess: { sampleCount: 1, ssao: {}, execution: "cpu-deterministic" as const } };
  return { renderer, device, geometry, opaque, alpha, source, draws,
    dispose() { spy.mockRestore(); renderer.dispose(); geometry.dispose(); opaque.dispose(); alpha.dispose(); } };
}

describe("renderer weighted transparency integration", () => {
  it.each([false, true])("reports float blending only when the WebGL extension exists (%s)", (available) => {
    const f = fakeWebGLCanvas();
    const getExtension = f.gl.getExtension.bind(f.gl);
    vi.spyOn(f.gl, "getExtension").mockImplementation((name) => name === "EXT_float_blend" && available ? {} as never : getExtension(name));
    const device = WebGL2Device.create({ canvas: f.canvas });
    try { expect(device.info.capabilities?.includes("float-blending")).toBe(available); }
    finally { device.dispose(); }
  });

  it.each([false, true])("renders eligible transparent items in weighted phases (async=%s)", async (asynchronous) => {
    const f = await fixture();
    try {
      let weighted = false;
      for (let i = 0; i < 8 && !weighted; i++) {
        f.draws.length = 0;
        if (asynchronous) await f.renderer.renderAsync(f.source); else f.renderer.render(f.source);
        weighted = f.draws.some((command) => command.label === "weighted-transparency-composite");
      }
      expect(weighted).toBe(true);
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
      const weightedDraws = f.draws.filter((command) => command.uniforms.has("u_a3dOpaqueDepth"));
      expect(weightedDraws).toHaveLength(2);
      expect(weightedDraws.every((command) => command.depthTest === false && command.depthWrite === false)).toBe(true);
      expect(f.draws.some((command) => command.label === "weighted-transparency-composite")).toBe(true);
    } finally { f.dispose(); }
  });

  it("allocates a single-sample depth target for a bare weighted source and a private HDR target for a direct-canvas frame", async () => {
    const f = await fixture();
    try {
      const { postprocess: _postprocess, ...source } = f.source;
      for (let i = 0; i < 8 && f.renderer.transparencyDiagnostics?.mode !== "weighted"; i++) f.renderer.render(source);
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
      // postprocess: false is a direct-canvas frame. Weighted blending renders it into the renderer's private
      // HDR colour+depth target and presents it through the core output pass.
      for (let i = 0; i < 8; i++) {
        f.draws.length = 0;
        f.renderer.render({ ...source, postprocess: false });
        if (f.draws.some((command) => command.label === "weighted-transparency-composite")) break;
      }
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted", output: "private-hdr-target" });
      const labels = f.draws.map((command) => command.label);
      expect(labels).toContain("weighted-transparency-composite");
      expect(labels.lastIndexOf("weighted-transparency-composite")).toBeLessThan(labels.length - 1);
    } finally { f.dispose(); }
  });

  it.each(["EXT_color_buffer_float", "EXT_color_buffer_half_float"])("reports half-float blending from %s and runs weighted without EXT_float_blend", async (extension) => {
    const canvas = fakeWebGLCanvas();
    const getExtension = canvas.gl.getExtension.bind(canvas.gl);
    vi.spyOn(canvas.gl, "getExtension").mockImplementation((name) => name === extension ? {} as never : name === "EXT_float_blend" || name.startsWith("EXT_color_buffer") ? null : getExtension(name));
    const device = WebGL2Device.create({ canvas: canvas.canvas });
    try {
      expect(device.info.capabilities).toContain("half-float-blending");
      expect(device.info.capabilities).not.toContain("float-blending");
    } finally { device.dispose(); }
    const f = await fixture(false);
    Object.defineProperty(f.device.info, "capabilities", { configurable: true, value: [...f.device.info.capabilities!, "half-float-blending"] });
    try {
      for (let i = 0; i < 8 && f.renderer.transparencyDiagnostics?.mode !== "weighted"; i++) f.renderer.render(f.source);
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
    } finally { f.dispose(); }
  });

  it("uses the existing sorted draw when float blending is unavailable", async () => {
    const f = await fixture(false);
    try {
      for (let i = 0; i < 4; i++) { f.draws.length = 0; f.renderer.render(f.source); }
      expect(f.draws.some((command) => command.label === "weighted-transparency-composite")).toBe(false);
      expect(f.draws.some((command) => command.uniforms.has("u_a3dOpaqueDepth"))).toBe(false);
      expect(f.draws.map((command) => command.label)).toEqual(["opaque", "transparent"]);
      expect(f.renderer.transparencyDiagnostics).toMatchObject({ mode: "sorted", code: "WEIGHTED_TRANSPARENCY_FLOAT_BLEND_UNSUPPORTED" });
    } finally { f.dispose(); }
  });

  it("honours an explicit renderOrder with ordered weighted buckets", async () => {
    const f = await fixture();
    const other = new UnlitMaterial({ name: "ordered", color: [0, 1, 0, 0.5],
      renderState: { blend: true, blendMode: "alpha", depthWrite: false, cullMode: "none" } });
    try {
      const input = { ...f.source, renderItems: [...f.source.renderItems, { geometry: f.geometry, material: other, renderOrder: 1 }] };
      for (let i = 0; i < 8 && f.renderer.transparencyDiagnostics?.mode !== "weighted"; i++) { f.draws.length = 0; f.renderer.render(input); }
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
      const labels = f.draws.map((command) => command.label);
      // Bucket 0 (transparent) is accumulated and composited before bucket 1 (ordered).
      const composites = labels.flatMap((label, index) => label === "weighted-transparency-composite" ? [index] : []);
      expect(composites).toHaveLength(2);
      expect(labels.indexOf("transparent")).toBeLessThan(composites[0]!);
      expect(labels.indexOf("ordered")).toBeGreaterThan(composites[0]!);
      expect(labels.lastIndexOf("ordered")).toBeLessThan(composites[1]!);
    } finally { f.dispose(); other.dispose(); }
  });

  it("invokes onBeforeRender/onAfterRender once per item per frame and runs weighted on a 4x target", async () => {
    const f = await fixture();
    const before = vi.fn(), after = vi.fn();
    try {
      const items = [{ geometry: f.geometry, material: f.opaque }, { geometry: f.geometry, material: f.alpha, onBeforeRender: before, onAfterRender: after }];
      for (let i = 0; i < 8 && f.renderer.transparencyDiagnostics?.mode !== "weighted"; i++) { f.draws.length = 0; f.renderer.render({ ...f.source, renderItems: items }); }
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
      before.mockClear(); after.mockClear();
      f.draws.length = 0;
      f.renderer.render({ ...f.source, renderItems: items });
      expect(before).toHaveBeenCalledTimes(1);
      expect(after).toHaveBeenCalledTimes(1);
      expect(f.draws.filter((command) => command.uniforms.has("u_a3dOpaqueDepth"))).toHaveLength(2);
      const msaa = { ...f.source, postprocess: { ...f.source.postprocess, sampleCount: 4 } };
      for (let i = 0; i < 8 && !f.draws.some((command) => command.label === "weighted-transparency-composite"); i++) { f.draws.length = 0; f.renderer.render(msaa); }
      f.draws.length = 0; f.renderer.render(msaa);
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
      expect(f.draws.some((command) => command.label === "weighted-transparency-composite")).toBe(true);
    } finally { f.dispose(); }
  });

  it("draws additive and multiply blends in their own order-independent pass and reports them", async () => {
    const f = await fixture();
    const additive = new UnlitMaterial({ name: "additive", color: [0.2, 0.4, 1, 0.5], renderState: { blend: true, blendMode: "additive", depthWrite: false, cullMode: "none" } });
    const multiply = new UnlitMaterial({ name: "multiply", color: [0.5, 0.5, 0.5, 1], renderState: { blend: true, blendMode: "multiply", depthWrite: false, cullMode: "none" } });
    try {
      const mixed = { ...f.source, renderItems: [...f.source.renderItems, { geometry: f.geometry, material: additive, label: "additive" }, { geometry: f.geometry, material: multiply, label: "multiply" }] };
      for (let i = 0; i < 8 && f.renderer.transparencyDiagnostics?.mode !== "weighted"; i++) { f.draws.length = 0; f.renderer.render(mixed); }
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted", orderIndependent: 2 });
      const labels = f.draws.map((command) => command.label);
      expect(labels.indexOf("additive")).toBeGreaterThan(labels.lastIndexOf("weighted-transparency-composite"));
      const only = { ...f.source, renderItems: [f.source.renderItems[0]!, { geometry: f.geometry, material: additive, label: "additive" }] };
      f.renderer.render(only);
      // No `code`: nothing fell back, there was nothing to weight. `app.diagnostics().transparency` names it "order-independent".
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "sorted", orderIndependent: 1 });
      const transparencyOf = (transparencyDiagnostics: unknown) => collectTransparency({ [PRD01_RENDERER]: { transparencyDiagnostics } } as never);
      expect(transparencyOf(f.renderer.transparencyDiagnostics)).toEqual({ requested: "weighted", mode: "order-independent", orderIndependent: 1 });
      expect(transparencyOf({ mode: "sorted", code: "X" })).toEqual({ requested: "weighted", mode: "sorted", code: "X" });
    } finally { f.dispose(); additive.dispose(); multiply.dispose(); }
  });

  it("retires only the weighted resources of disposed output-target views", async () => {
    const f = await fixture();
    const originalCreate = f.device.createRenderTarget.bind(f.device);
    const owned: ReturnType<MockRenderDevice["createRenderTarget"]>[] = [];
    const spy = vi.spyOn(f.device, "createRenderTarget").mockImplementation((descriptor) => {
      const target = originalCreate(descriptor);
      if (descriptor.label?.startsWith("scene-weighted-transparency-")) owned.push(target);
      return target;
    });
    const first = f.device.createRenderTarget({ width: 4, height: 4, format: "rgba8", depth: false });
    const second = f.device.createRenderTarget({ width: 4, height: 4, format: "rgba8", depth: false });
    const renderUntilWeighted = (target: typeof first): void => {
      for (let i = 0; i < 8; i++) {
        f.renderer.render({ ...f.source, renderTarget: target });
        if (f.renderer.transparencyDiagnostics?.mode === "weighted") return;
      }
      throw new Error("weighted programs did not become ready");
    };
    try {
      renderUntilWeighted(first);
      expect(owned).toHaveLength(2);
      const firstResources = owned.slice();
      renderUntilWeighted(second);
      expect(owned).toHaveLength(4);
      const secondResources = owned.slice(2);
      renderUntilWeighted(first);
      expect(owned).toHaveLength(4);
      expect(firstResources.every((target) => !target.disposed)).toBe(true);
      expect(secondResources.every((target) => !target.disposed)).toBe(true);

      first.dispose();
      renderUntilWeighted(second);
      expect(firstResources.every((target) => target.disposed)).toBe(true);
      expect(secondResources.every((target) => !target.disposed)).toBe(true);
      expect(owned).toHaveLength(4);

      second.dispose();
      f.renderer.render(f.source);
      expect(secondResources.every((target) => target.disposed)).toBe(true);
    } finally {
      first.dispose(); second.dispose(); spy.mockRestore(); f.dispose();
    }
  });

  it("releases its weighted resources when another renderer shares the device", async () => {
    const f = await fixture();
    const originalCreate = f.device.createRenderTarget.bind(f.device);
    const owned: ReturnType<MockRenderDevice["createRenderTarget"]>[] = [];
    const spy = vi.spyOn(f.device, "createRenderTarget").mockImplementation((descriptor) => {
      const target = originalCreate(descriptor);
      if (descriptor.label?.startsWith("scene-weighted-transparency-")) owned.push(target);
      return target;
    });
    const other = new Renderer(f.device, { backend: "mock", width: 4, height: 4, qrFlags: flags,
      shaderLibrary: createDefaultShaderLibrary() }, new TemporalHistory());
    try {
      for (let i = 0; i < 8; i++) {
        f.renderer.render(f.source);
        if (f.renderer.transparencyDiagnostics?.mode === "weighted") break;
      }
      expect(f.renderer.transparencyDiagnostics?.mode).toBe("weighted");
      expect(owned).toHaveLength(2);
      const firstResources = owned.slice();
      for (let i = 0; i < 8; i++) {
        other.render(f.source);
        if (other.transparencyDiagnostics?.mode === "weighted") break;
      }
      expect(other.transparencyDiagnostics?.mode).toBe("weighted");
      expect(owned).toHaveLength(4);
      const otherResources = owned.slice(2);
      expect(owned.every((target) => !target.disposed)).toBe(true);
      f.renderer.dispose();
      expect(firstResources.every((target) => target.disposed)).toBe(true);
      expect(otherResources.every((target) => !target.disposed)).toBe(true);
      expect(f.device.disposed).toBe(false);
      expect(() => other.render(f.source)).not.toThrow();
      expect(other.transparencyDiagnostics?.mode).toBe("weighted");
    } finally {
      spy.mockRestore(); other.dispose(); f.dispose();
    }
  });
  it("admits generated lit (PBR) alpha surfaces into the weighted phases", async () => {
    const f = await fixture();
    const lit = new PBRMaterial({ name: "lit-transparent", baseColor: [0.2, 0.6, 1, 0.5],
      renderState: { blend: true, blendMode: "alpha", depthWrite: false, cullMode: "none" } } as ConstructorParameters<typeof PBRMaterial>[0]);
    const box = Geometry.box();
    try {
      const input = { ...f.source, renderItems: [...f.source.renderItems, { geometry: box, material: lit, label: "lit-transparent" }] };
      for (let i = 0; i < 8 && f.renderer.transparencyDiagnostics?.mode !== "weighted"; i++) { f.draws.length = 0; f.renderer.render(input); }
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
      const weighted = f.draws.filter((command) => command.uniforms.has("u_a3dOpaqueDepth"));
      expect(weighted.filter((command) => command.label === "lit-transparent")).toHaveLength(2);
    } finally { f.dispose(); lit.dispose(); box.dispose(); }
  });

  it("runs weighted on multisampled frames (resolved opaque depth) and in every view of a multi-view frame", async () => {
    const f = await fixture();
    try {
      const msaa = { ...f.source, postprocess: { ...f.source.postprocess, sampleCount: 4 } };
      for (let i = 0; i < 8 && f.renderer.transparencyDiagnostics?.mode !== "weighted"; i++) { f.draws.length = 0; f.renderer.render(msaa); }
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
      // The 4x frame reads the resolved single-sample scene depth copy.
      const weighted = f.draws.filter((command) => command.uniforms.has("u_a3dOpaqueDepth"));
      expect(weighted.length).toBeGreaterThanOrEqual(2);
      const view = { camera: { viewMatrix: Array.from({ length: 16 }, (_, i) => (i % 5 === 0 ? 1 : 0)), projectionMatrix: Array.from({ length: 16 }, (_, i) => (i % 5 === 0 ? 1 : 0)) },
        viewport: { x: 0, y: 0, width: 2, height: 4 } };
      const multi = { ...f.source, views: [view, { ...view, viewport: { x: 2, y: 0, width: 2, height: 4 } }] } as never;
      let composites = 0;
      for (let i = 0; i < 8 && composites < 2; i++) {
        f.draws.length = 0; f.renderer.render(multi);
        composites = f.draws.filter((command) => command.label === "weighted-transparency-composite").length;
      }
      expect(composites).toBe(2);
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
    } finally { f.dispose(); }
  });

  it("runs weighted on temporal (TAA) frames: the jittered projection drives the weighted draws", async () => {
    // TAA with transparents is the PostGraph v2 temporal path (transparents feed the reactive mask). As
    // tests/unit/rendering/temporal-history-lifecycle.test.ts, the mock has no GPU presentation, so the postprocess
    // executor is replaced by one that records the TAA history write for the frame.
    const v2Flags = createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_CORE_OUTPUT: false,
      A3D_QR_MATERIALS: false, A3D_QR_LIGHTING: false, A3D_QR_POST: true });
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4, qrFlags: v2Flags });
    const device = renderer.device as MockRenderDevice;
    Object.defineProperty(device.info, "capabilities", { configurable: true,
      value: [...device.info.capabilities!, "hdr-render-targets", "float-blending"] });
    (device as MockRenderDevice & { presentLdrPostprocess?: () => void }).presentLdrPostprocess = () => undefined;
    const internals = renderer as unknown as { executePostprocess(options: RendererPostProcessOptions): void };
    vi.spyOn(internals, "executePostprocess").mockImplementation((options) => {
      const frame = options.postFrameContext!;
      markTaaHistoryWritten(frame.scopeId, frame.viewId, frame.frameId);
      markPostV2Presented(frame.scopeId, frame.viewId, frame.frameId);
    });
    const geometry = Geometry.triangle();
    const opaque = new UnlitMaterial({ name: "opaque" });
    const alpha = new UnlitMaterial({ name: "transparent", color: [1, 0.2, 0.1, 0.5],
      renderState: { blend: true, blendMode: "alpha", depthWrite: false, cullMode: "none" } });
    const opaqueKey = {}, alphaKey = {};
    const source = { cameraPolicy: "identity" as const, shadow: false as const, environmentLighting: false as const, transparencyMode: "weighted" as const,
      renderItems: [{ geometry, material: opaque, temporalObjectKey: opaqueKey, label: "opaque" }, { geometry, material: alpha, temporalObjectKey: alphaKey, label: "transparent" }],
      postprocess: { v2: true, sampleCount: 1, execution: "auto" as const, toneMapping: { operator: "linear" as const },
        pipeline: { antiAliasing: "taa" as const }, temporal: { sceneKey: "weighted-taa" }, taa: { blend: 0.9 } } };
    const draws: (string | undefined)[] = [];
    const mvps: number[][] = [];
    const opaqueMvps: number[][] = [];
    const draw = device.draw.bind(device);
    vi.spyOn(device, "draw").mockImplementation((command) => {
      draws.push(command.label);
      if (command.label === "transparent" && command.uniforms?.has("u_a3dOpaqueDepth")) mvps.push(Array.from(command.uniforms.get("u_modelViewProjection") as ArrayLike<number>));
      if (command.label === "opaque") opaqueMvps.push(Array.from(command.uniforms?.get("u_modelViewProjection") as ArrayLike<number> ?? []));
      return draw(command);
    });
    try {
      // The temporal history module loads on demand; wait for it so every frame below is a real TAA frame.
      await (renderer as unknown as { ensureTemporalHistory(): Promise<unknown> }).ensureTemporalHistory();
      let frame = 0;
      for (let i = 0; i < 8 && renderer.transparencyDiagnostics?.mode !== "weighted"; i++) {
        renderer.render({ source, frameId: ++frame } as never);
        renderer.finishTemporalFrame(frame);
      }
      expect(renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
      draws.length = 0; mvps.length = 0; opaqueMvps.length = 0;
      renderer.render({ source, frameId: ++frame } as never);
      expect(renderer.finishTemporalFrame(frame)).toBe(true);
      expect(renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
      expect(draws).toContain("weighted-transparency-composite");
      // TAA jitters the weighted draws like every other draw: the identity-camera MVP carries a sub-pixel offset.
      // The weighted draws use the frame's temporal items: the same (jittered when history is valid) raster
      // camera as the opaque draw, and the temporal report counts the transparent item with velocity coverage.
      expect(mvps.length).toBe(2);
      expect(mvps[0]).toEqual(opaqueMvps.at(-1));
      expect((renderer as unknown as { temporalViews: Map<string, { coverage: { items: number; withVelocity: number } }> })
        .temporalViews.get("single")?.coverage).toMatchObject({ items: 2, withVelocity: 2 });
    } finally { renderer.dispose(); geometry.dispose(); opaque.dispose(); alpha.dispose(); }
  });

  it("draws contributor transparent queue items (splats, volumes, particles) once, sorted around the weighted composite", async () => {
    const f = await fixture();
    const order: string[] = [];
    const unregister = registerFrameContributor({
      id: "test.queue", owner: "prd07", flag: "A3D_QR_CORE", phases: ["transparent"],
      transparentItems: () => [
        { sortDepth: 1e6, draw: () => { order.push("far-queue"); } },
        { sortDepth: -1e6, draw: () => { order.push("near-queue"); } }
      ]
    });
    const draw = f.device.draw.bind(f.device);
    const spy = vi.spyOn(f.device, "draw").mockImplementation((command) => {
      if (command.label === "weighted-transparency-composite") order.push("composite");
      return draw(command);
    });
    try {
      for (let i = 0; i < 8 && f.renderer.transparencyDiagnostics?.mode !== "weighted"; i++) { order.length = 0; f.renderer.render(f.source); }
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
      expect(order).toEqual(["far-queue", "composite", "near-queue"]);
    } finally { spy.mockRestore(); unregister(); f.dispose(); }
  });

  it.each([["reversed", 1], ["logarithmic", 0]] as const)("runs weighted with %s depth, testing and weighting in that convention", async (mode, reversedUniform) => {
    const f = await fixture();
    const camera = new PerspectiveCamera({ near: 0.1, far: 100, depth: { mode } });
    const { cameraPolicy: _policy, ...source } = f.source;
    const input = { ...source, frustumCulling: false };
    try {
      for (let i = 0; i < 8 && f.renderer.transparencyDiagnostics?.mode !== "weighted"; i++) { f.draws.length = 0; f.renderer.render(input as never, camera); }
      expect(f.device.getDepthConvention().mode).toBe(mode);
      expect(f.renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
      const weighted = f.draws.filter((command) => command.uniforms.has("u_a3dOpaqueDepth"));
      expect(weighted).toHaveLength(2);
      expect(weighted.every((command) => command.uniforms.get("u_a3dTransparencyReversedDepth") === reversedUniform)).toBe(true);
    } finally { f.dispose(); }
  });
});
