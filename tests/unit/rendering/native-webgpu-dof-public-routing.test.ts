import { describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { createCubeCamera } from "../../../packages/rendering/src/CubeCamera";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { Renderer, type CameraLike } from "../../../packages/rendering/src/Renderer";
import type { NativeWebGPUDofFrame } from "../../../packages/rendering/src/RenderDevice";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import type { WebGPUDevice, WebGPUDeviceLike, WebGPULike, WebGPURenderPassDescriptorLike, WebGPURenderPipelineDescriptorLike } from "../../../packages/rendering/src/WebGPUDevice";

// Native-shaped source test: records submitted commands, without claiming that
// the WGSL was compiled or that any physical GPU pixels were observed.
type Pipeline = { readonly descriptor: WebGPURenderPipelineDescriptorLike; getBindGroupLayout(index: number): object };
type Pass = { readonly descriptor: WebGPURenderPassDescriptorLike; pipeline?: Pipeline; draws: number };

async function fixture(clearColor: readonly [number, number, number, number] = [0, 0, 0, 1], post = false) {
  const passes: Pass[] = [];
  const submissions: Pass[][] = [];
  const textures: object[] = [];
  let failNextDepthSubmission = false;
  const texture = (descriptor: { readonly label?: string; readonly format?: string }) => {
    const resource = { label: descriptor.label, format: descriptor.format, createView(viewDescriptor?: object) { return { resource, viewDescriptor }; }, destroy() {} };
    textures.push(resource); return resource;
  };
  const native = {
    features: new Set<string>(),
    limits: { maxColorAttachments: 4, maxColorAttachmentBytesPerSample: 32, maxTextureDimension2D: 1024, maxBufferSize: 8_000_000, maxVertexBuffers: 8 },
    queue: { writeBuffer() {}, writeTexture() {}, submit(commands: readonly { readonly passes: Pass[] }[]) {
      if (failNextDepthSubmission && commands.some(command => command.passes.some(pass => entry(pass) === "fs_linear_depth"))) {
        failNextDepthSubmission = false;
        throw new Error("injected depth submission failure");
      }
      for (const command of commands) submissions.push(command.passes);
    }, onSubmittedWorkDone: () => Promise.resolve() },
    createBuffer: () => ({ destroy() {} }),
    createTexture: texture,
    createShaderModule: (descriptor: object) => descriptor,
    createRenderPipeline(descriptor: WebGPURenderPipelineDescriptorLike): Pipeline { return { descriptor, getBindGroupLayout: (index: number) => ({ index }) }; },
    createBindGroupLayout: (descriptor: object) => ({ descriptor }),
    createPipelineLayout: (descriptor: object) => ({ descriptor }),
    createBindGroup: (descriptor: object) => ({ descriptor }),
    createSampler: () => ({}),
    createCommandEncoder() {
      const encoded: Pass[] = [];
      return { copyTextureToTexture() {}, beginRenderPass(descriptor: WebGPURenderPassDescriptorLike) {
        const pass: Pass = { descriptor, draws: 0 }; passes.push(pass); encoded.push(pass);
        return { setPipeline(pipeline: Pipeline) { pass.pipeline = pipeline; }, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {},
          setViewport() {}, setScissorRect() {}, setBlendConstant() {}, setStencilReference() {}, draw() { pass.draws++; }, drawIndexed() { pass.draws++; }, end() {} };
      }, finish: () => ({ passes: encoded }) };
    }, destroy() {}
  } as unknown as WebGPUDeviceLike;
  const gpu = { requestAdapter: async () => ({ requestDevice: async () => native }) } as WebGPULike;
  const context = { configure() {}, getCurrentTexture: () => texture({ label: "canvas", format: "bgra8unorm" }) };
  const canvas = { width: 8, height: 8, getContext: () => context } as unknown as HTMLCanvasElement;
  const renderer = await Renderer.create({ backend: "webgpu", webgpu: gpu, canvas, width: 8, height: 8, clearColor,
    qrFlags: createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_CORE_OUTPUT: false, A3D_QR_POST: post }) });
  const geometry = Geometry.triangle();
  const material = new UnlitMaterial({ color: [0.2, 0.4, 0.6, 1] });
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const projection = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1.2, -1, 0, 0, -2.2, 0]);
  const camera: CameraLike = { viewMatrix: identity, projectionMatrix: projection, viewProjectionMatrix: projection,
    projectionMetadata: { kind: "perspective", near: 1, far: 11, mode: "standard", clipRange: "minus-one-to-one" } };
  const pipeline = { dof: { focusDistance: 3 }, antiAliasing: "off" as const, toneMapping: "none" as const, exposure: 1,
    depthRange: { near: 1, far: 11, projection: "perspective" as const } };
  const source = { renderItems: [{ geometry, material }], cameraPolicy: "require" as const, frustumCulling: false,
    shadow: { enabled: false }, postprocess: { v2: true, toneMapping: false as const, pipeline } };
  return { renderer, geometry, material, camera, source, pipeline, passes, submissions, textures,
    failNextDepth() { failNextDepthSubmission = true; },
    close() { renderer.dispose(); geometry.dispose(); material.dispose(); } };
}

const entry = (pass: Pass): string | undefined => pass.pipeline?.descriptor.fragment?.entryPoint;

describe("native depth of field through the public renderer", () => {
  it.each([false, true])("only retains idle scene lens targets for explicitly recurring shots (opt-in=%s)", async keepDofTargetsWarm => {
    const f = await fixture();
    const device = f.renderer.device as WebGPUDevice;
    const input = device.createRenderTarget({ width: 8, height: 8, format: "rgba16f", depth: "texture" });
    const allocations = vi.spyOn(device, "createRenderTarget");
    const lens = { camera: { near: 1, far: 100, orthographic: false }, maxGeometryDepthMeters: 100, skyDepthMeters: 101, options: { focusDistance: 4 } };
    const present = (enabled: boolean, warm = keepDofTargetsWarm) => device.presentLdrPostprocess(input, {
      passes: [{ name: "tone-mapping", options: { operator: "reinhard" } }],
      keepDofTargetsWarm: warm, ...(enabled ? { nativeSceneDepthOfField: lens } : {})
    });
    try {
      present(true);
      const targets = allocations.mock.results.map(r => r.value).filter(t => t.label?.includes("dof-"));
      expect(targets).toHaveLength(7);
      for (let frame = 0; frame < 15; frame++) present(false);
      expect(targets.every(t => t.disposed === !keepDofTargetsWarm)).toBe(true);
      present(true);
      expect(allocations.mock.calls.filter(([d]) => d.label?.includes("dof-"))).toHaveLength(keepDofTargetsWarm ? 7 : 14);
      for (let frame = 0; frame < 15; frame++) present(false, false);
      expect(targets.every(t => t.disposed)).toBe(true);
    } finally { input.dispose(); f.close(); }
  });

  it("bounds opted-in idle lens storage and releases it immediately on resize", async () => {
    const f = await fixture();
    const device = f.renderer.device as WebGPUDevice;
    const large = device.createRenderTarget({ width: 1024, height: 1024, format: "rgba16f", depth: "texture" });
    const small = device.createRenderTarget({ width: 8, height: 8, format: "rgba16f", depth: "texture" });
    const allocations = vi.spyOn(device, "createRenderTarget");
    const post = { passes: [{ name: "tone-mapping" as const, options: { operator: "reinhard" } }], keepDofTargetsWarm: true };
    try {
      device.presentLdrPostprocess(large, { ...post,
        nativeSceneDepthOfField: { camera: { near: 1, far: 100, orthographic: false }, maxGeometryDepthMeters: 100,
          skyDepthMeters: 101, options: { focusDistance: 4 } } });
      const targets = allocations.mock.results.map(r => r.value).filter(t => t.label?.includes("dof-"));
      expect(targets).toHaveLength(7);
      for (let frame = 0; frame < 15; frame++) device.presentLdrPostprocess(large, post);
      const retained = targets.filter(t => !t.disposed);
      expect(retained.length).toBeGreaterThan(0);
      expect(retained.reduce((sum, t) => sum + t.width * t.height * (t.colorTexture.format === "rgba16f" ? 8 : 16), 0))
        .toBeLessThanOrEqual(32 * 1024 * 1024);
      device.presentLdrPostprocess(small, post);
      expect(targets.every(t => t.disposed)).toBe(true);
    } finally { large.dispose(); small.dispose(); f.close(); }
  });

  it.each([false, true])("clears paired coverage and submits the real ordered HDR path (async=%s)", async asynchronous => {
    const f = await fixture();
    const begin = vi.spyOn(f.renderer.device, "beginNativeDepthOfFieldFrame" as never);
    try {
      const diagnostics = asynchronous ? await f.renderer.renderAsync(f.source, f.camera) : f.renderer.render(f.source, f.camera);
      expect(diagnostics.nativeDepthOfField).toEqual({ requested: true, depthPreparation: "submitted", effect: "submitted", pixelValidation: "not-established" });
      // Single-sample depth is sampleable (native SSAO/GTAO); DoF still routes through its own frame proof.
      expect(f.renderer.device.info.capabilities).toContain("depth-textures");
      expect(diagnostics.postprocessTextures).toBe(3);
      const clears = f.passes.filter(pass => pass.descriptor.colorAttachments?.[0]?.loadOp === "load" && pass.descriptor.colorAttachments?.[1]?.loadOp === "clear");
      expect(clears).toHaveLength(1);
      expect(clears[0]!.descriptor.colorAttachments![1]!.clearValue).toEqual([0, 0, 0, 0]);
      const draws = f.passes.filter(pass => pass.draws > 0);
      const scene = draws.find(pass => pass.pipeline?.descriptor.fragment?.targets.length === 2);
      expect(scene?.pipeline?.descriptor.fragment?.targets[0]?.format).toBe("rgba16float");
      expect(scene?.pipeline?.descriptor.fragment?.targets[1]).toMatchObject({ format: "rgba8unorm", writeMask: 1 });
      const names = draws.map(entry), depth = names.indexOf("fs_linear_depth");
      expect(depth).toBeGreaterThan(names.indexOf(entry(scene!)));
      expect(names.slice(depth, depth + 7)).toEqual(["fs_linear_depth", "fs_dof_prefilter", "fs_dof_prefilter_coc", "fs_dof_near_tile",
        "fs_dof_gather", "fs_dof_gather_influence", "fs_dof_composite"]);
      const frame = begin.mock.results[0]!.value as { isCurrent(): boolean };
      expect(frame.isCurrent()).toBe(false);
    } finally { f.close(); }
  });

  it("creates a fresh frame proof and clears reused coverage every frame", async () => {
    const f = await fixture();
    const begin = vi.spyOn(f.renderer.device, "beginNativeDepthOfFieldFrame" as never);
    try {
      f.renderer.render(f.source, f.camera);
      f.renderer.render(f.source, f.camera);
      expect(begin).toHaveBeenCalledTimes(2);
      expect(begin.mock.results[0]!.value).not.toBe(begin.mock.results[1]!.value);
      expect(f.passes.filter(pass => pass.descriptor.colorAttachments?.[0]?.loadOp === "load" && pass.descriptor.colorAttachments?.[1]?.loadOp === "clear")).toHaveLength(2);
    } finally { f.close(); }
  });

  it("keeps submission evidence per issuance when an authored frame ID is reused", async () => {
    const f = await fixture();
    const begin = vi.spyOn(f.renderer.device, "beginNativeDepthOfFieldFrame" as never);
    try {
      const input = { source: f.source, camera: f.camera, frameId: 7 };
      expect(f.renderer.render(input).nativeDepthOfField).toMatchObject({ depthPreparation: "submitted", effect: "submitted" });
      f.failNextDepth();
      expect(() => f.renderer.render(input)).toThrow("injected depth submission failure");
      expect(begin).toHaveBeenCalledTimes(2);
      const first = begin.mock.results[0]!.value as NativeWebGPUDofFrame;
      const second = begin.mock.results[1]!.value as NativeWebGPUDofFrame;
      expect(first).not.toBe(second);
      expect(f.renderer.device.getNativeDepthOfFieldFrameSubmission?.(first)).toEqual({ depthSubmitted: true, effectSubmitted: true });
      expect(f.renderer.device.getNativeDepthOfFieldFrameSubmission?.(second)).toEqual({ depthSubmitted: false, effectSubmitted: false });
    } finally { f.close(); }
  });

  // The general scene route: no coverage attachment or frame proof; the device linearizes the frame's own depth.
  const sceneDof = ["fs_ao_linear_depth", "fs_dof_prefilter", "fs_dof_prefilter_coc", "fs_dof_near_tile", "fs_dof_gather", "fs_dof_gather_influence", "fs_dof_composite"];
  const drawnNames = (passes: readonly Pass[]) => passes.filter(pass => pass.draws > 0).map(entry);

  it.each([false, true])("serves transparent surfaces through the scene route instead of rejecting them (async=%s)", async asynchronous => {
    const f = await fixture();
    const begin = vi.spyOn(f.renderer.device, "beginNativeDepthOfFieldFrame" as never);
    try {
      f.material.color = [0.2, 0.4, 0.6, 0.5];
      const diagnostics = asynchronous ? await f.renderer.renderAsync(f.source, f.camera) : f.renderer.render(f.source, f.camera);
      expect(begin).not.toHaveBeenCalled();
      expect(diagnostics.nativeDepthOfField).toBeUndefined();
      const names = drawnNames(f.passes), start = names.indexOf("fs_ao_linear_depth");
      expect(names.slice(start, start + sceneDof.length)).toEqual(sceneDof);
      expect(names).not.toContain("fs_linear_depth");
      expect(names.indexOf("fs_tone")).toBeGreaterThan(start);
      // The forward pass keeps a single color attachment (no coverage plane).
      expect(f.passes.filter(pass => pass.draws > 0).some(pass => pass.pipeline?.descriptor.fragment?.targets.length === 2)).toBe(false);
    } finally { f.close(); }
  });

  it("seeds and reuses WebGPU TAA before DoF and reseeds on resize", async () => {
    const f = await fixture(undefined, true);
    try {
      const postprocess = { ...f.source.postprocess, sampleCount: 1 as const, temporal: { sceneKey: "main" }, taa: { blend: 0.9 },
        pipeline: { ...f.pipeline, antiAliasing: "taa" as const, taa: {} } };
      const source = { ...f.source, postprocess };
      const first = f.renderer.render(source, f.camera);
      expect(first.temporalViews?.[0]?.resetReason).toBe("initial");
      const second = await f.renderer.renderAsync(source, f.camera);
      expect(second.temporalViews?.[0]).toBeDefined();
      expect(second.temporalViews?.[0]?.resetReason).toBeUndefined();
      f.renderer.resize(12, 8);
      expect(f.renderer.render(source, f.camera).temporalViews?.[0]?.resetReason).toBe("resize");
      f.renderer.resetTemporalHistory("camera-cut");
      expect(f.renderer.render(source, f.camera).temporalViews?.[0]?.resetReason).toBe("camera-cut");
      expect(f.renderer.device.kind).toBe("webgpu");
      expect(drawnNames(f.passes).filter(name => name === "fs_taa_v2_resolve" || name === "fs_dof_composite"))
        .toEqual(Array(4).fill(["fs_taa_v2_resolve", "fs_dof_composite"]).flat());
    } finally { f.close(); }
  });

  it("serves frames without projection metadata through the scene route; skips DoF (no throw) next to TAA", async () => {
    const f = await fixture();
    try {
      const noMetadata = { ...f.camera, projectionMetadata: undefined };
      expect(() => f.renderer.render(f.source, noMetadata)).not.toThrow();
      expect(drawnNames(f.passes)).toContain("fs_dof_composite");
      f.passes.length = 0;
      const withTaa = { ...f.source, postprocess: { ...f.source.postprocess, toneMapping: { operator: "aces" as const }, pipeline: { ...f.pipeline, taa: {} } } };
      expect(() => f.renderer.render(withTaa, f.camera)).not.toThrow();
      expect(drawnNames(f.passes).filter(name => name?.startsWith("fs_dof_"))).toEqual([]);
    } finally { f.close(); }
  });

  it("serves a nonopaque clear through the scene route; still rejects a partial viewport", async () => {
    const f = await fixture([0, 0, 0, 0]);
    try {
      expect(() => f.renderer.render(f.source, f.camera)).not.toThrow();
      expect(drawnNames(f.passes)).toContain("fs_dof_composite");
    } finally { f.close(); }
    const g = await fixture();
    try {
      expect(() => g.renderer.render({ source: g.source, camera: g.camera, viewport: { x: 0, y: 0, width: 4, height: 4 } }))
        .toThrowError(expect.objectContaining({ code: "NATIVE_DOF_FRAME_UNSUPPORTED" }));
      expect(g.passes.some(pass => pass.draws > 0)).toBe(false);
    } finally { g.close(); }
  });

  it("requires an explicit true native capability before allocating a frame", async () => {
    const f = await fixture();
    try {
      vi.spyOn(f.renderer.device, "canPresentNativeDepthOfField" as never).mockReturnValue(1 as never);
      expect(() => f.renderer.render(f.source, f.camera)).toThrowError(expect.objectContaining({ code: "NATIVE_DOF_FRAME_UNSUPPORTED" }));
      expect(f.passes.some(pass => pass.draws > 0)).toBe(false);
    } finally { f.close(); }
  });

  it.each([false, true])("runs native depth of field independently on each view before composition (async=%s)", async asynchronous => {
    const f = await fixture();
    const begin = vi.spyOn(f.renderer.device, "beginNativeDepthOfFieldFrame" as never);
    try {
      const present = vi.spyOn(f.renderer.device as WebGPUDevice, "presentLdrPostprocess");
      const projection = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0.1, 0, -1.2, -1, 0, 0, -4.4, 0]);
      const right: CameraLike = { ...f.camera, projectionMatrix: projection, viewProjectionMatrix: projection,
        projectionMetadata: { ...f.camera.projectionMetadata!, near: 2, far: 22 } };
      const views = [
        { id: "left", viewport: { x: 0, y: 0, width: 4, height: 8 }, camera: f.camera },
        { id: "right", viewport: { x: 4, y: 0, width: 4, height: 8 }, camera: right, cameraCut: true }
      ];
      const input = { source: f.source, views };
      if (asynchronous) await f.renderer.renderAsync(input);
      else f.renderer.render(input);
      expect(begin).not.toHaveBeenCalled();
      expect(drawnNames(f.passes).filter(name => name === "fs_dof_composite")).toHaveLength(2);
      const eyes = present.mock.calls.map(([, options]) => options);
      expect(eyes.map(eye => eye.nativeSceneDepthOfField?.camera)).toEqual([
        { near: 1, far: 11, orthographic: false }, { near: 2, far: 22, orthographic: false }
      ]);
      expect(eyes[0]!.outputTarget).not.toBe(eyes[1]!.outputTarget);
      expect(eyes[0]!.postFrameContext?.viewId).not.toBe(eyes[1]!.postFrameContext?.viewId);
      expect(eyes.map(eye => !!eye.postFrameContext?.cameraCut)).toEqual([false, true]);
      // A view that disables postprocessing does not request native DoF.
      const plain = { source: f.source, views: views.map(view => ({ ...view, postprocess: false as const })) };
      expect(() => f.renderer.render(plain)).not.toThrow();
    } finally { f.close(); }
  });
});

it("publishes only complete GPU HDR cube chains and preserves the prior texture on an async copy failure", async () => {
  const f = await fixture();
  const device = f.renderer.device as WebGPUDevice;
  const copy = vi.spyOn(device, "copyRenderTarget");
  const read = vi.spyOn(device, "readPixels");
  const readAsync = vi.spyOn(device, "readPixelsAsync");
  const attachmentRead = vi.spyOn(device, "readRenderTarget");
  const cube = createCubeCamera(f.renderer, { resolution: 4, exclude: f.source.renderItems[0] });
  try {
    const result = await cube.updateAsync(f.source.renderItems);
    expect(result.texture.format).toBe("rgba16f");
    expect(result.texture.dimension).toBe("cube");
    expect(result.texture.mipLevelCount).toBe(3);
    expect(cube.renderTargets).toHaveLength(6);
    expect(cube.renderTargets.every(face => face.colorTexture === result.texture && !face.disposed)).toBe(true);
    expect(copy.mock.calls.map(([call]) => [call.destinationMipLevel, call.destinationLayer])).toEqual(
      Array.from({ length: 18 }, (_, index) => [Math.floor(index / 6), index % 6]));
    expect(read).not.toHaveBeenCalled();
    expect(readAsync).not.toHaveBeenCalled();
    expect(attachmentRead).not.toHaveBeenCalled();
    cube.position = [1, 0, 0];
    copy.mockRejectedValueOnce(new Error("copy failed"));
    await expect(cube.updateAsync(f.source.renderItems)).rejects.toThrow("copy failed");
    expect(cube.revision).toBe(1);
    expect(cube.texture).toBe(result.texture);
    expect(result.texture.disposed).toBe(false);
    await cube.updateAsync(f.source.renderItems);
    expect(cube.revision).toBe(2);
    expect(result.texture.disposed).toBe(true);
  } finally { cube.dispose(); f.close(); }
});
