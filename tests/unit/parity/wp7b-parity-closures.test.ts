import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lane-exports/prd02";
import "../../../packages/rendering/src/lane-exports/prd03";
import "../../../packages/rendering/src/lane-exports/prd04";
import "../../../packages/rendering/src/lane-exports/prd05";
import "../../../packages/rendering/src/lane-exports/prd07";
import "../../../packages/rendering/src/lane-exports/prd08";
import "../../../packages/rendering/src/lane-exports/prd11";
import "../../../packages/engine/src/lanes/prd02";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { registerFrameContributor } from "../../../packages/rendering/src/contracts/frameGraph";
import { evaluateSH9Irradiance } from "../../../packages/rendering/src/contracts/environment";
import type { RenderSource } from "../../../packages/rendering/src/contracts/renderSource";
import { depthBindingError } from "../../../packages/rendering/src/DepthBinding";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { TemporalHistory } from "../../../packages/rendering/src/TemporalHistory";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import {
  DEFAULT_EXTENDED_LOCAL_SHADOW_SLOTS,
  DEFAULT_LOCAL_SHADOW_BLOCK_SLOTS,
  MAX_LOCAL_SHADOW_BLOCK_SLOTS,
  isPointCasterClipped,
  planLocalShadowBlocks,
  preserveClippedPointShadowCasters,
  resolveLocalShadowBlockSlotLimit,
  type LocalShadowBlockLight
} from "../../../packages/rendering/src/shadows/LocalShadowBlocks";
import {
  decodeTextureStorage,
  expandLuminanceAlphaToRGBA,
  expandPackedRGBA,
  expandRGBToRGBA,
  isColorTextureFormat,
  isTextureFormatData,
  listAllColorTextureFormats,
  listColorTextureFormats,
  packRGB565,
  textureFormatInfo,
  unpackRGB565
} from "../../../packages/rendering/src/textures/TextureFormatInfo";
import { orthographicMat4, perspectiveMat4 } from "@aura3d/scene";
import { createAppAssetEventScope } from "../../../packages/engine/src/agent-api/assetEvents";
import {
  applyHemisphereLightPatch,
  bindPrd02EnvironmentProbe,
  clearRuntimeHemispherePatch,
  createProductionRuntimeEnvironment,
  environmentKnobKey,
  patchRuntimeHemisphereGroundColor,
  prd02HemisphereTerm,
  runtimeHemisphereGroundColor
} from "../../../packages/engine/src/agent-api/compiler/environment";
import { bindAppLoading, createAppLoading } from "../../../packages/engine/src/agent-api/loading/appLoading";
import { lights } from "../../../packages/engine/src/agent-api/nodes/lights";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import { tsl } from "../../../packages/engine/src/agent-api/nodes/tsl/index";
import { readGlsl, writeGraph, writeShaders } from "../../../packages/engine/src/agent-api/nodes/tsl/translator";
import tslFamilies from "../../../tools/bench-vs-threejs/visual/tsl-families.json";
import { submitXREye } from "../../../packages/engine/src/agent-api/xr/xrLightFrame";
import { createAuraXRRuntime } from "../../../packages/engine/src/agent-api/xr/xrRuntime";
import type { A3DXRFrameLike } from "../../../packages/input/src/WebXRSessionController";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function createFakeWebGPUDevice() {
  let textureId = 0;
  let encodersCreated = 0;
  let queueSubmits = 0;
  const writes: Array<{ label?: string; bytes: Uint8Array }> = [];
  const bindGroups: Array<{ label?: string; entries: readonly { binding: number; resource: unknown }[] }> = [];

  const native = {
    features: new Set<string>(["float32-filterable"]),
    limits: {
      maxTextureDimension2D: 4096,
      maxTextureArrayLayers: 256,
      maxUniformBufferBindingSize: 65536
    },
    queue: {
      submit(commands: readonly unknown[]) {
        if (commands.length > 0) queueSubmits += 1;
      },
      onSubmittedWorkDone: async () => {},
      writeTexture() {},
      writeBuffer(
        buffer: { label?: string },
        _offset: number,
        data: ArrayBuffer | ArrayBufferView,
        dataOffset = 0,
        size?: number
      ) {
        const view = data instanceof ArrayBuffer
          ? new Uint8Array(data, dataOffset, size ?? (data.byteLength - dataOffset))
          : new Uint8Array(data.buffer, data.byteOffset + dataOffset, size ?? (data.byteLength - dataOffset));
        writes.push({ label: buffer.label, bytes: new Uint8Array(view) });
      }
    },
    createBuffer: ({ label, size }: { readonly label?: string; readonly size: number }) => ({ label, size, destroy() {} }),
    createTexture: (desc?: { label?: string; width?: number; height?: number; format?: string; usage?: number }) => {
      const id = ++textureId;
      return {
        id,
        label: desc?.label,
        width: desc?.width ?? 4,
        height: desc?.height ?? 4,
        format: desc?.format ?? "rgba8unorm",
        usage: desc?.usage ?? 0x17,
        createView: (viewDesc?: unknown) => ({ textureId: id, label: desc?.label, viewDesc }),
        destroy() {}
      };
    },
    createShaderModule: () => ({}),
    createSampler: (desc?: unknown) => ({ desc }),
    createRenderPipeline: () => ({ getBindGroupLayout: (index: number) => ({ index }) }),
    createBindGroup: (descriptor: { label?: string; entries: readonly { binding: number; resource: unknown }[] }) => {
      bindGroups.push(descriptor);
      return { descriptor };
    },
    pushErrorScope() {},
    popErrorScope: async () => null,
    createCommandEncoder: () => {
      encodersCreated += 1;
      return {
        beginRenderPass: () => ({
          setPipeline() {},
          setBindGroup() {},
          setVertexBuffer() {},
          setIndexBuffer() {},
          setViewport() {},
          setScissorRect() {},
          draw() {},
          drawIndexed() {},
          end() {}
        }),
        copyTextureToTexture() {},
        finish: () => ({})
      };
    },
    destroy() {}
  };

  return {
    native,
    writes,
    bindGroups,
    get encodersCreated() { return encodersCreated; },
    get queueSubmits() { return queueSubmits; }
  };
}

describe("WP-7b: R187-710 WebGPU native post transition uniform & texture forwarding", () => {
  it("forwards from, mask, and softness on WebGPU transition effects identically to WebGL2", async () => {
    const fake = createFakeWebGPUDevice();
    const device = await WebGPUDevice.create({
      adapter: { requestDevice: async () => fake.native as unknown as WebGPUDeviceLike }
    });
    const source = device.createRenderTarget({ width: 4, height: 4, format: "rgba8", depth: false, label: "src" });
    const toTex = new Texture({ width: 4, height: 4, format: "rgba8", data: new Uint8Array(64).fill(200), usage: ["sampled", "copy-dst"], label: "to" });
    const fromTex = new Texture({ width: 4, height: 4, format: "rgba8", data: new Uint8Array(64).fill(50), usage: ["sampled", "copy-dst"], label: "from" });
    const maskTex = new Texture({ width: 4, height: 4, format: "rgba8", data: new Uint8Array(64).fill(128), usage: ["sampled", "copy-dst"], label: "mask" });

    try {
      const output = device.executeWebGPUNativeEffects(source, [{
        kind: "transition",
        texture: toTex,
        from: fromTex,
        mask: maskTex,
        progress: 0.4,
        softness: 0.15
      }]);
      expect(output).toBeDefined();

      // Find the 112-byte native effect uniform write containing kind=5 (transition).
      const transitionUniform = fake.writes.find((w) => {
        if (w.bytes.byteLength !== 112) return false;
        const dv = new DataView(w.bytes.buffer, w.bytes.byteOffset, w.bytes.byteLength);
        return dv.getUint32(8, true) === 5;
      });
      expect(transitionUniform).toBeDefined();
      const dv = new DataView(transitionUniform!.bytes.buffer, transitionUniform!.bytes.byteOffset, transitionUniform!.bytes.byteLength);
      expect(dv.getFloat32(36, true)).toBeCloseTo(0.4, 5); // progress
      // nativeScreenControls for transition lives at byte offset 64: [hasMask, softness, 0, ...]
      expect(dv.getFloat32(64, true)).toBe(1); // hasMask
      expect(dv.getFloat32(68, true)).toBeCloseTo(0.15, 5); // softness

      // Verify the bind group binds distinct texture views for source, to, from, and mask.
      const transitionGroup = fake.bindGroups.find((g) => g.entries.length >= 7);
      expect(transitionGroup).toBeDefined();
      const viewEntries = transitionGroup!.entries
        .filter((e) => e.resource && typeof e.resource === "object" && "textureId" in (e.resource as object))
        .map((e) => (e.resource as { textureId: number }).textureId);
      // 5 views: [source, auxiliary(to), sceneMask(fallback=source), from, reveal(mask)]
      expect(viewEntries).toHaveLength(5);
      expect(new Set([viewEntries[0], viewEntries[1], viewEntries[3], viewEntries[4]]).size).toBe(4);

      output.dispose();
    } finally {
      source.dispose();
      toTex.dispose();
      fromTex.dispose();
      maskTex.dispose();
      device.dispose();
    }
  });

  it("rejects non-sampled from/mask textures and forwards afterimage cutoff on WebGPU", async () => {
    const fake = createFakeWebGPUDevice();
    const device = await WebGPUDevice.create({
      adapter: { requestDevice: async () => fake.native as unknown as WebGPUDeviceLike }
    });
    const source = device.createRenderTarget({ width: 4, height: 4, format: "rgba8", depth: false });
    const toTex = new Texture({ width: 4, height: 4, format: "rgba8", data: new Uint8Array(64), usage: ["sampled", "copy-dst"] });
    const unsampled = new Texture({ width: 4, height: 4, format: "rgba8", data: new Uint8Array(64), usage: ["copy-src", "copy-dst"] });
    try {
      expect(() => device.executeWebGPUNativeEffects(source, [{
        kind: "transition",
        texture: toTex,
        from: unsampled,
        progress: 0.5
      }])).toThrow(/sampled usage/);

      const scope = {};
      const out = device.executeWebGPUNativeEffects(
        source,
        [{ kind: "afterimage", decay: 0.8, cutoff: 0.2 }],
        { scopeId: scope, viewId: "main", frameId: 1 }
      );
      const afterimageUniform = fake.writes.find((w) => {
        if (w.bytes.byteLength !== 112) return false;
        const dv = new DataView(w.bytes.buffer, w.bytes.byteOffset, w.bytes.byteLength);
        return dv.getUint32(8, true) === 7;
      });
      expect(afterimageUniform).toBeDefined();
      const dv = new DataView(afterimageUniform!.bytes.buffer, afterimageUniform!.bytes.byteOffset, afterimageUniform!.bytes.byteLength);
      expect(dv.getFloat32(64, true)).toBeCloseTo(0.2, 5); // cutoff
      out.dispose();
    } finally {
      source.dispose();
      toTex.dispose();
      unsampled.dispose();
      device.dispose();
    }
  });
});

describe("WP-7b: R187-758 WebGPUDevice.withXRLighting", () => {
  it("binds XR estimated key light, Aura-basis SH9, and borrowed cube reflection on WebGPUDevice and cleans up on throw", async () => {
    const fake = createFakeWebGPUDevice();
    const device = await WebGPUDevice.create({
      adapter: { requestDevice: async () => fake.native as unknown as WebGPUDeviceLike }
    });
    const authored: RenderSource = { environmentLighting: { color: [1, 1, 1], intensity: 0.3 } };
    const cubeViewCalls: unknown[] = [];
    const nativeCube = {
      width: 64,
      height: 64,
      mipLevelCount: 3,
      format: "rgba16float",
      usage: 0x04,
      createView(desc?: unknown) {
        cubeViewCalls.push(desc);
        return { kind: "cube-view", desc };
      },
      destroy() {}
    };

    try {
      let seenCube: Texture | undefined;
      device.withXRLighting(
        authored,
        {
          direction: [0, 2, 0],
          intensity: [4, 2, 0],
          sphericalHarmonics: [2, 0, 0, 0.5, 0, 0, 0, 0, 0, -0.5, ...Array(17).fill(0)],
          reflectionCubeMap: nativeCube
        },
        (overlay) => {
          const lightsList = Array.from(overlay.collectedLights ?? []);
          expect(lightsList[0]).toMatchObject({ direction: [0, -1, 0], color: [1, 0.5, 0], intensity: 4 });
          const env = overlay.environmentLighting || undefined;
          expect(env).toMatchObject({ environmentMapIntensity: 1, environmentMapSpecularIntensity: 1, environmentMapMipCount: 3 });
          seenCube = env!.environmentCubeMapTexture!.texture ?? undefined;
          expect(seenCube!.dimension).toBe("cube");
          expect(seenCube!.borrowedWebGPU).toBe(true);
          expect(cubeViewCalls[0]).toEqual({ dimension: "cube", baseArrayLayer: 0, arrayLayerCount: 6 });
          const sh = env!.environmentProbe!.sh9;
          expect(evaluateSH9Irradiance(sh, [0, 1, 0])[0]).toBeCloseTo(2 * (0.886227 + 1.023328 * 0.25), 4);
          expect(evaluateSH9Irradiance(sh, [1, 0, 0])[0]).toBeCloseTo(2 * (0.886227 - 1.023328 * 0.25), 4);
        }
      );
      // Borrowed cube texture is disposed immediately after submit returns.
      expect(seenCube?.disposed).toBe(true);

      // Denied reflections retain diffuse SH9 with zero specular and still dispose temp cube when submit throws.
      let deniedCube: Texture | undefined;
      expect(() => device.withXRLighting(
        authored,
        { direction: null, intensity: null, sphericalHarmonics: Array(27).fill(1) },
        (overlay) => {
          const env = overlay.environmentLighting || undefined;
          expect(env).toMatchObject({ environmentMapSpecularIntensity: 0, environmentMapIntensity: 1 });
          expect(env?.environmentCubeMapTexture).toBeUndefined();
          deniedCube = env!.environmentProbe!.specularCube;
          throw new Error("submit-failed");
        }
      )).toThrow("submit-failed");
      expect(deniedCube?.disposed).toBe(true);

      // Integration through submitXREye + createAuraXRRuntime.
      const canvas = {};
      const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      let tick!: (time: number, frame: A3DXRFrameLike) => void;
      const session = {
        requestReferenceSpace: async () => ({}),
        updateRenderState() {},
        end: async () => {},
        requestLightProbe: async () => ({}),
        requestAnimationFrame(cb: typeof tick) { tick = cb; return 1; }
      };
      let xrDraws = 0;
      const xrBridge = {
        setExternalFramebuffer() {},
        setViewport() {},
        withXRLighting: device.withXRLighting.bind(device)
      };
      const runtime = createAuraXRRuntime({
        key: canvas,
        getDevice: () => xrBridge,
        getGL: () => ({}),
        xr: { requestSession: async () => session },
        layerConstructor: class { framebuffer = {}; framebufferWidth = 32; framebufferHeight = 32; },
        bindingConstructor: class {
          createProjectionLayer(): never { throw new Error(); }
          getViewSubImage(): never { throw new Error(); }
          getReflectionCubeMap() { return nativeCube; }
        },
        renderFrame() {
          submitXREye(canvas, xrBridge, authored, (src) => {
            xrDraws += 1;
            expect(src.environmentLighting && src.environmentLighting.environmentProbe?.sh9).toBeDefined();
          });
        }
      });
      await runtime.enter("immersive-ar", { lightEstimation: true });
      try {
        tick(10, {
          getViewerPose: () => ({ views: [{ eye: "left", projectionMatrix: matrix, transform: { matrix } }] }),
          getLightEstimate: () => ({
            primaryLightDirection: [0, 1, 0],
            primaryLightIntensity: [1, 1, 1],
            sphericalHarmonicsCoefficients: Array(27).fill(0.5)
          })
        });
        expect(xrDraws).toBe(1);
      } finally {
        await runtime.exit();
      }
    } finally {
      device.dispose();
    }
  });
});

describe("WP-7b: R187-714 Weighted OIT under default engine flags & WP-2 Renderer multi-pass batching hook", () => {
  it("activates weighted OIT even when default stock engine contributors & inert features are enabled", async () => {
    const defaultLikeFlags = createTrustedQrFlags({
      A3D_QR_CORE: true,
      A3D_QR_CORE_GENERATOR: true,
      A3D_QR_CORE_OUTPUT: false,
      A3D_QR_LIGHTING: true,
      A3D_QR_POST: true,
      A3D_QR_POST_VELOCITY_MRT: true,
      A3D_QR_MATERIALS: true,
      A3D_QR_MATERIALS_TRANSMISSION: true,
      A3D_QR_ASSETS: true,
      A3D_QR_ANIMATION: true,
      A3D_QR_VFX: true,
      A3D_QR_VFX_FOG: true,
      A3D_QR_CAMERA: true,
      A3D_QR_WORLD_WIND: true,
      A3D_QR_TIERS_GOVERNOR: true
    });
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4, qrFlags: defaultLikeFlags });
    const device = renderer.device as MockRenderDevice;
    Object.defineProperty(device.info, "capabilities", {
      configurable: true,
      value: [...device.info.capabilities!, "hdr-render-targets", "float-blending"]
    });
    const geometry = Geometry.triangle();
    const opaque = new UnlitMaterial({ name: "opaque-default-flags" });
    const alpha = new UnlitMaterial({
      name: "alpha-default-flags",
      color: [0.2, 0.8, 1.0, 0.5],
      renderState: { blend: true, blendMode: "alpha", depthWrite: false, cullMode: "none" }
    });
    const source = {
      cameraPolicy: "identity" as const,
      shadow: false as const,
      environmentLighting: false as const,
      transparencyMode: "weighted" as const,
      renderItems: [{ geometry, material: opaque }, { geometry, material: alpha }],
      postprocess: { sampleCount: 1, ssao: {}, execution: "cpu-deterministic" as const }
    };
    try {
      for (let i = 0; i < 8 && renderer.transparencyDiagnostics?.mode !== "weighted"; i++) {
        renderer.render(source);
      }
      expect(renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });

      // Async path also enters weighted OIT under default flags.
      await renderer.renderAsync(source);
      expect(renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });

      // Declarative scene({ transparencyMode: "weighted" }) carries the mode cleanly.
      expect(scene({ transparencyMode: "weighted" }).toJSON().transparencyMode).toBe("weighted");

      // A custom frame contributor is not replayed (its passes run once in the graph, after the weighted
      // composite for after-transparent), so it keeps OIT and still runs exactly once.
      const ran = vi.fn();
      const unregister = registerFrameContributor({
        id: "custom.third-party.overlay",
        owner: "prd07",
        flag: "A3D_QR_LIGHTING",
        phases: ["after-transparent"],
        passes: () => [{ name: "custom.third-party.overlay", reads: ["aura.scene.color"], writes: ["custom.overlay"], execute: ran }]
      });
      try {
        renderer.render(source);
        expect(renderer.transparencyDiagnostics).toEqual({ mode: "weighted" });
        expect(ran).toHaveBeenCalledTimes(1);
      } finally {
        unregister();
      }
    } finally {
      renderer.dispose();
      geometry.dispose();
      opaque.dispose();
      alpha.dispose();
    }
  });

  it("wraps sync and async WebGPU frames with beginPassGroupBatch / endPassGroupBatch and never leaks depth", async () => {
    const fake = createFakeWebGPUDevice();
    const device = await WebGPUDevice.create({
      adapter: { requestDevice: async () => fake.native as unknown as WebGPUDeviceLike },
      nativeDrawBatching: true
    });
    const beginSpy = vi.spyOn(device, "beginPassGroupBatch");
    const endSpy = vi.spyOn(device, "endPassGroupBatch");
    const flags = createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: false, A3D_QR_CORE_OUTPUT: false });
    const renderer = new Renderer(
      device,
      { backend: "webgpu", width: 4, height: 4, qrFlags: flags, shaderLibrary: createDefaultShaderLibrary() },
      new TemporalHistory()
    );
    const target = device.createRenderTarget({ width: 4, height: 4, format: "rgba8", depth: true });
    try {
      renderer.render({ cameraPolicy: "identity", shadow: false, environmentLighting: false, renderItems: [], renderTarget: target });
      expect(beginSpy).toHaveBeenCalledTimes(1);
      expect(endSpy).toHaveBeenCalledTimes(1);
      expect(device.passGroupBatchDepth).toBe(0);

      await renderer.renderAsync({ cameraPolicy: "identity", shadow: false, environmentLighting: false, renderItems: [], renderTarget: target });
      expect(beginSpy).toHaveBeenCalledTimes(2);
      expect(endSpy).toHaveBeenCalledTimes(2);
      expect(device.passGroupBatchDepth).toBe(0);
    } finally {
      target.dispose();
      renderer.dispose();
      device.dispose();
    }
  });
});

describe("WP-7b: R187-193 & R187-490/492 Environment hemisphere groundColor patches & HDRI loading scope", () => {
  it("applies runtime hemisphere groundColor patches across prd02HemisphereTerm, environmentKnobKey, and explicitLightFillFree", () => {
    const hemi = lights.hemisphere({ color: "#ffffff", groundColor: "#112233", intensity: 1 });
    const snap = scene().add(hemi).toJSON();
    const lightNode = snap.nodes.find((n) => n.kind === "light" && n.light === "hemisphere")!;
    if (lightNode.kind !== "light") throw new Error("expected light node");

    const beforeKey = environmentKnobKey(snap);
    const beforeTerm = prd02HemisphereTerm(snap)!;
    const beforeEnv = createProductionRuntimeEnvironment(snap);
    expect(beforeTerm.ground[0]).toBeLessThan(0.05);

    patchRuntimeHemisphereGroundColor(lightNode, "#ff0000");
    expect(runtimeHemisphereGroundColor(lightNode)).toBe("#ff0000");
    const patchedKey = environmentKnobKey(snap);
    expect(patchedKey).not.toBe(beforeKey);
    const patchedTerm = prd02HemisphereTerm(snap)!;
    expect(patchedTerm.ground[0]).toBeCloseTo(1, 3);
    expect(patchedTerm.ground[1]).toBeCloseTo(0, 3);
    const patchedEnv = createProductionRuntimeEnvironment(snap);
    expect(patchedEnv.lighting.color[0]).toBeGreaterThan(beforeEnv.lighting.color[0] * 0.9);

    const applied = applyHemisphereLightPatch(lightNode, { skyColor: "#0000ff", groundColor: "#00ff00", intensity: 2 });
    expect(applied.color).toBe("#0000ff");
    const term2 = prd02HemisphereTerm(snap)!;
    expect(term2.sky[2]).toBeCloseTo(2, 3);
    expect(term2.ground[1]).toBeCloseTo(2, 3);

    clearRuntimeHemispherePatch(lightNode);
    expect(runtimeHemisphereGroundColor(lightNode)).toBeUndefined();
    expect(environmentKnobKey(snap)).toBe(beforeKey);
  });

  it("routes declarative environments.hdri through resolveAppRequest and app.loading progress/error tracking", async () => {
    const events: string[] = [];
    const scope = createAppAssetEventScope({
      onAssetError: (e) => events.push(`assetError:${e.url}`)
    });
    const loading = createAppLoading({
      baseUrl: "https://cdn.example.com/envs",
      urlModifier: (u) => `${u}?token=secret`,
      headers: { "X-Env-Test": "wp7b" },
      onStart: (url, loaded, total) => events.push(`start:${url}:${loaded}/${total}`),
      onError: (url) => events.push(`error:${url}`),
      onLoad: () => events.push("load")
    }, scope.signal);
    bindAppLoading(scope, loading);

    const seenRequests: Array<{ url: string; headers: Headers }> = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      seenRequests.push({ url, headers: new Headers(init?.headers) });
      return new Response(null, { status: 404, statusText: "Not Found" });
    }));

    const device = new MockRenderDevice();
    const flags = createTrustedQrFlags({ A3D_QR_LIGHTING: true });
    try {
      const binding = bindPrd02EnvironmentProbe(
        { kind: "explicit", probe: { hdri: "studio.hdr" }, diffuseIntensity: 1, specularIntensity: 1 } as never,
        { device, tier: "high", flags, loadingScope: scope, preloadOnly: true }
      );
      await expect(binding.pending).rejects.toThrow();

      // Verify URL rewrite via baseUrl + urlModifier AND custom request headers.
      expect(seenRequests).toHaveLength(1);
      expect(seenRequests[0]!.url).toBe("https://cdn.example.com/envs/studio.hdr?token=secret");
      expect(seenRequests[0]!.headers.get("X-Env-Test")).toBe("wp7b");

      // Verify app.loading tracked the item and redacted the query string.
      expect(loading.api.itemsTotal).toBe(1);
      expect(loading.api.itemsFailed).toBe(1);
      expect(loading.api.loading).toBe(false);
      expect(loading.api.items()[0]).toMatchObject({
        url: "https://cdn.example.com/envs/studio.hdr",
        status: "error"
      });
      expect(events).toContain("start:https://cdn.example.com/envs/studio.hdr:0/1");
      expect(events).toContain("error:https://cdn.example.com/envs/studio.hdr");
      expect(events).toContain("load");
      expect(events).toContain("assetError:https://cdn.example.com/envs/studio.hdr");
    } finally {
      scope.dispose();
      device.dispose();
    }
  });
});

describe("WP-7b: R187-226 LocalShadowBlocks raised slot cap & clipped point casters", () => {
  const makePoint = (lightIndex: number, size = 512, clipPlanes?: readonly (readonly [number, number, number, number])[]): LocalShadowBlockLight => ({
    lightIndex,
    kind: "point",
    size,
    position: [lightIndex * 2, 3, 0],
    direction: [0, -1, 0],
    range: 20,
    ...(clipPlanes ? { clipPlanes } : {})
  });

  it("preserves legacy 6-slot default, scales to 16+ slots bounded by device uniform limits, and preserves clipped point casters", () => {
    const seven = Array.from({ length: 7 }, (_, i) => makePoint(i));
    const legacy = planLocalShadowBlocks(seven);
    expect(legacy.slotLimit).toBe(DEFAULT_LOCAL_SHADOW_BLOCK_SLOTS);
    expect(legacy.slots).toHaveLength(6);
    expect(legacy.dropped).toEqual([6]);

    // With device uniform limits, raises to 16+ slots and adaptively scales faces to fit all 16 point lights.
    const sixteen = Array.from({ length: 16 }, (_, i) => makePoint(i, 512, i === 0 ? [[0, 2, 0, -4]] : undefined));
    const extended = planLocalShadowBlocks(sixteen, {
      deviceUniformLimits: { maxUniformBufferBindingSize: 65536, backend: "webgpu" }
    });
    expect(extended.slotLimit).toBe(DEFAULT_EXTENDED_LOCAL_SHADOW_SLOTS);
    expect(extended.slots).toHaveLength(16);
    expect(extended.dropped).toEqual([]);
    expect(extended.tiles).toHaveLength(16 * 6);
    expect(extended.slots[0]!.clipped).toBe(true);
    expect(extended.slots[0]!.clipPlanes).toEqual([[0, 1, 0, -2]]); // normalized
    expect(isPointCasterClipped(sixteen[0]!)).toBe(true);
    expect(preserveClippedPointShadowCasters(sixteen, { backend: "webgpu" })).toHaveLength(16);
    expect(preserveClippedPointShadowCasters(sixteen, { backend: "webgpu", preserveClipped: false })).toHaveLength(15);

    // Bounded by tight device uniform buffer limits & upper ceiling.
    expect(resolveLocalShadowBlockSlotLimit({ deviceUniformLimits: { maxUniformBufferBindingSize: 1024 } })).toBe(8);
    expect(resolveLocalShadowBlockSlotLimit({ maxSlots: 64, deviceUniformLimits: { maxUniformBufferBindingSize: 65536 } })).toBe(MAX_LOCAL_SHADOW_BLOCK_SLOTS);
  });
});

describe("WP-7b: R187-466 TextureFormatInfo snorm, 16-bit unorm/snorm, rgb565 & CPU expanders", () => {
  it("preserves 32 core formats in listColorTextureFormats() and registers all 10 extended formats with exact decode", () => {
    expect(listColorTextureFormats()).toHaveLength(32);
    expect(listColorTextureFormats({ includeExtended: true })).toHaveLength(42);
    expect(listAllColorTextureFormats()).toHaveLength(42);

    const added = [
      "r8snorm", "rg8snorm", "rgba8snorm",
      "r16unorm", "rg16unorm", "rgba16unorm",
      "r16snorm", "rg16snorm", "rgba16snorm",
      "rgb565"
    ] as const;

    for (const fmt of added) {
      expect(isColorTextureFormat(fmt)).toBe(true);
      const info = textureFormatInfo(fmt)!;
      expect(info).toBeDefined();
      expect(info.webgpu.length).toBeGreaterThan(0);
      expect(info.gl.internalFormat.length).toBeGreaterThan(0);
    }

    // snorm8 decode: -128 clamps to -1.0, 127 -> 1.0, missing alpha -> 1.0.
    const r8snormInfo = textureFormatInfo("r8snorm")!;
    const sn8Data = new Int8Array([-128, 127]);
    expect(isTextureFormatData("r8snorm", sn8Data)).toBe(true);
    const decodedSn8 = decodeTextureStorage(r8snormInfo, new Uint8Array(sn8Data.buffer), 2, 1, 2, false);
    expect(decodedSn8).toBeInstanceOf(Float32Array);
    expect(decodedSn8[0]).toBeCloseTo(-1, 5);
    expect(decodedSn8[3]).toBe(1);
    expect(decodedSn8[4]).toBeCloseTo(1, 5);

    // 16-bit unorm & snorm decode + Texture allocation.
    const rg16uInfo = textureFormatInfo("rg16unorm")!;
    const u16Data = new Uint16Array([0, 65535]);
    const u16Tex = new Texture({ width: 1, height: 1, format: "rg16unorm", data: u16Data });
    expect(u16Tex.format).toBe("rg16unorm");
    u16Tex.dispose();
    const decodedU16 = decodeTextureStorage(rg16uInfo, new Uint8Array(u16Data.buffer), 1, 1, 4, false);
    expect(decodedU16[0]).toBeCloseTo(0, 5);
    expect(decodedU16[1]).toBeCloseTo(1, 5);
    expect(decodedU16[3]).toBe(1);

    const rgba16sInfo = textureFormatInfo("rgba16snorm")!;
    const s16Data = new Int16Array([-32768, 0, 32767, 16384]);
    const decodedS16 = decodeTextureStorage(rgba16sInfo, new Uint8Array(s16Data.buffer), 1, 1, 8, false);
    expect(decodedS16[0]).toBeCloseTo(-1, 5);
    expect(decodedS16[1]).toBeCloseTo(0, 5);
    expect(decodedS16[2]).toBeCloseTo(1, 5);
    expect(decodedS16[3]).toBeCloseTo(16384 / 32767, 4);

    // rgb565 pack/unpack, decodeTextureStorage, expandPackedRGBA, RGB & LuminanceAlpha expanders.
    const word = packRGB565(1, 0.5, 0);
    const [r, g, b] = unpackRGB565(word);
    expect(r).toBeCloseTo(1, 4);
    expect(g).toBeCloseTo(32 / 63, 4);
    expect(b).toBeCloseTo(0, 4);

    const rgb565Bytes = new Uint8Array(new Uint16Array([word]).buffer);
    const decoded565 = decodeTextureStorage(textureFormatInfo("rgb565")!, rgb565Bytes, 1, 1, 2, false);
    expect(decoded565[0]).toBeCloseTo(1, 4);
    expect(decoded565[1]).toBeCloseTo(32 / 63, 4);
    expect(decoded565[2]).toBeCloseTo(0, 4);
    expect(decoded565[3]).toBe(1);

    const expanded565 = expandPackedRGBA(new Uint16Array([word]), "rgb565");
    expect(Array.from(expanded565)).toEqual([255, Math.round((32 / 63) * 255), 0, 255]);
    expect(Array.from(expandRGBToRGBA(new Uint8Array([10, 20, 30]), 1, 1))).toEqual([10, 20, 30, 255]);
    expect(Array.from(expandLuminanceAlphaToRGBA(new Uint8Array([80, 200]), 1, 1, "luminance-alpha"))).toEqual([80, 80, 80, 200]);
    expect(Array.from(expandLuminanceAlphaToRGBA(new Uint8Array([90]), 1, 1, "luminance"))).toEqual([90, 90, 90, 255]);
    expect(Array.from(expandLuminanceAlphaToRGBA(new Uint8Array([77]), 1, 1, "alpha"))).toEqual([0, 0, 0, 77]);
  });
});

describe("WP-7b: R187-455 texture.depth() formats and hardware shadow compare modes", () => {
  it("supports depth16/depth24/depth32f/depth24stencil8/depth32fstencil8 and all compare modes", () => {
    const defaultDepth = texture.depth({ width: 64, height: 64 });
    expect(defaultDepth.depthFormat).toBe("depth24");
    expect(defaultDepth.compare).toBeUndefined();
    expect(defaultDepth.minFilter).toBe("nearest");
    expect(defaultDepth.texture.depthAttachment).toEqual({
      format: "depth24",
      precision: "fixed",
      stencil: false,
      aspect: "depth-only",
      comparison: false
    });
    defaultDepth.dispose();

    const cases = [
      ["depth16", "depth16", "fixed", false],
      ["depth24", "depth24", "fixed", false],
      ["depth32f", "depth32f", "float", false],
      ["depth24stencil8", "depth24-stencil8", "fixed", true],
      ["depth32fstencil8", "depth32f-stencil8", "float", true]
    ] as const;

    for (const [inputFmt, canonical, precision, stencil] of cases) {
      const h = texture.depth({ width: 32, height: 32, format: inputFmt, compare: "lequal" });
      expect(h.depthFormat).toBe(canonical);
      expect(h.compare).toBe("less-equal");
      expect(h.compareFunction).toBe("less-equal");
      expect(h.minFilter).toBe("linear");
      expect(h.magFilter).toBe("linear");
      expect(h.texture.depthAttachment).toEqual({
        format: canonical,
        precision,
        stencil,
        aspect: "depth-only",
        comparison: true
      });
      const binding = new TextureBinding({ name: "u_shadowMap", texture: h.texture, sampler: h.toSampler() });
      expect(depthBindingError("depth2d-compare", binding)).toBeNull();
      h.dispose();
    }

    const compareModes = [
      ["less", "less"],
      ["lequal", "less-equal"],
      ["greater", "greater"],
      ["gequal", "greater-equal"],
      ["equal", "equal"],
      ["notequal", "not-equal"],
      ["always", "always"],
      ["never", "never"]
    ] as const;
    for (const [mode, canonical] of compareModes) {
      const h = texture.depth({ width: 16, height: 16, compare: mode });
      expect(h.compare).toBe(canonical);
      expect(h.toSampler().compareFunction).toBe(canonical);
      h.dispose();
    }

    expect(() => texture.depth({ width: 16, height: 16, format: "depth64" as never })).toThrow(/Unsupported depth texture format/);
    expect(() => texture.depth({ width: 16, height: 16, compare: "bad" as never })).toThrow(/Unsupported depth compare mode/);
  });
});

describe("WP-7b: WP10 TSL node library expansion (GLSL + WGSL + CPU)", () => {
  it("supports new accessors: cameraNear/Far, reflectVector, vertexIndex, uv3, tangentLocal/View, viewportTexture", () => {
    const near = 0.25;
    const far = 250;
    const persp = perspectiveMat4(Math.PI / 3, 16 / 9, near, far);
    expect(tsl.evaluate(tsl.cameraNear, { cameraProjectionMatrix: persp }).value[0]).toBeCloseTo(near, 4);
    expect(tsl.evaluate(tsl.cameraFar, { cameraProjectionMatrix: persp }).value[0]).toBeCloseTo(far, 2);

    const ortho = orthographicMat4(-10, 10, -10, 10, 0.5, 50);
    expect(tsl.evaluate(tsl.cameraNear, { cameraProjectionMatrix: ortho }).value[0]).toBeCloseTo(0.5, 4);
    expect(tsl.evaluate(tsl.cameraFar, { cameraProjectionMatrix: ortho }).value[0]).toBeCloseTo(50, 3);

    // reflectVector: ray (0, -1, 0) reflecting off normal (0, 1, 0) -> (0, 1, 0).
    const refl = tsl.evaluate(tsl.reflectVector, {
      cameraPosition: [0, 2, 0],
      positionWorld: [0, 0, 0],
      normalWorld: [0, 1, 0]
    });
    expect(refl.value[0]).toBeCloseTo(0, 5);
    expect(refl.value[1]).toBeCloseTo(1, 5);
    expect(refl.value[2]).toBeCloseTo(0, 5);

    expect(tsl.evaluate(tsl.vertexIndex, { vertexIndex: 42 }).value[0]).toBe(42);
    expect(tsl.evaluate(tsl.uv3, { uv3: [0.3, 0.7] }).value).toEqual([0.3, 0.7]);

    const compiled = tsl.compile({
      colorNode: tsl.vec3(
        tsl.cameraNear.add(tsl.vertexIndex).mul(0.001).add(tsl.uv3.x),
        tsl.reflectVector.y.add(tsl.tangentLocal().x).add(tsl.bitangentLocal().y),
        tsl.viewportTexture().r.add(tsl.TBNViewMatrix().mul(tsl.vec3(0, 0, 1)).z)
      )
    });
    expect(compiled.vertex).toContain("gl_VertexID");
    expect(compiled.vertex).toContain("a_uv3");
    expect(compiled.wgsl!.vertex).toContain("@builtin(vertex_index)");
    expect(compiled.wgsl!.vertex).toContain("@location(14) uv3");
    // 6.4.3: viewportTexture() without a handle reads the renderer's opaque scene capture.
    expect(compiled.fragment).toContain("auraGraphViewportColor(");
    expect(compiled.wgsl!.fragment).toContain("u_graphBackdropTexture");
  });

  it("supports new math packing/unpacking, bitcast uint, and bit-counting ops on GLSL, WGSL, and CPU", () => {
    const halfRoundtrip = tsl.evaluate(tsl.unpackHalf2x16(tsl.packHalf2x16(tsl.vec2(1.5, -0.25))));
    expect(halfRoundtrip.value[0]).toBeCloseTo(1.5, 3);
    expect(halfRoundtrip.value[1]).toBeCloseTo(-0.25, 3);

    const snormRoundtrip = tsl.evaluate(tsl.unpackSnorm2x16(tsl.packSnorm2x16(tsl.vec2(-0.5, 0.75))));
    expect(snormRoundtrip.value[0]).toBeCloseTo(-0.5, 3);
    expect(snormRoundtrip.value[1]).toBeCloseTo(0.75, 3);

    const unormRoundtrip = tsl.evaluate(tsl.unpackUnorm2x16(tsl.packUnorm2x16(tsl.vec2(0.2, 0.8))));
    expect(unormRoundtrip.value[0]).toBeCloseTo(0.2, 3);
    expect(unormRoundtrip.value[1]).toBeCloseTo(0.8, 3);

    const unorm4 = tsl.evaluate(tsl.unpackUnorm4x8(tsl.packUnorm4x8(tsl.vec4(0, 0.25, 0.5, 1))));
    expect(unorm4.value[0]).toBeCloseTo(0, 2);
    expect(unorm4.value[3]).toBeCloseTo(1, 2);

    const snorm4 = tsl.evaluate(tsl.unpackSnorm4x8(tsl.packSnorm4x8(tsl.vec4(-1, 0, 0.5, 1))));
    expect(snorm4.value[0]).toBeCloseTo(-1, 2);
    expect(snorm4.value[3]).toBeCloseTo(1, 2);

    expect(tsl.evaluate(tsl.bitcast(tsl.bitcast(3.5, "uint"), "float")).value[0]).toBeCloseTo(3.5, 5);
    expect(tsl.evaluate(tsl.countOneBits(tsl.uint(0b10110100))).value[0]).toBe(4);
    expect(tsl.evaluate(tsl.countLeadingZeros(tsl.uint(0x00ff0000))).value[0]).toBe(8);
    expect(tsl.evaluate(tsl.countTrailingZeros(tsl.uint(0x00000040))).value[0]).toBe(6);

    // Compile non-constant packing & bit ops to BOTH GLSL 300 es & WGSL.
    const u = tsl.uniform(0.5, { name: "uVal" });
    const packed = tsl.packHalf2x16(tsl.vec2(u, 0.25));
    const bits = tsl.countOneBits(packed).add(tsl.countLeadingZeros(packed)).add(tsl.countTrailingZeros(packed));
    const packed4 = tsl.unpackUnorm4x8(tsl.packUnorm4x8(tsl.vec4(u, 0.2, 0.4, 1.0)));
    const compiled = tsl.compile({
      colorNode: tsl.vec3(tsl.unpackHalf2x16(packed).x, tsl.float(bits).div(96), packed4.z)
    });
    expect(compiled.fragment).toContain("packHalf2x16");
    expect(compiled.fragment).toContain("tslCountOneBitsU");
    expect(compiled.fragment).toContain("tslPackUnorm4x8");
    expect(compiled.wgsl!.fragment).toContain("pack2x16float");
    expect(compiled.wgsl!.fragment).toContain("countOneBits");
    expect(compiled.wgsl!.fragment).toContain("pack4x8unorm");
  });

  it("supports typed constructors (uint, ivec2..4, uvec2..4, bvec2..4) and flow control (Break, Continue, Discard, Return, bypass, cache, isolate, mrt, outputStruct)", () => {
    const iv = tsl.ivec3(1.9, -2.7, 3);
    const uv = tsl.uvec2(4, 5);
    const bv = tsl.bvec2(true, false);
    expect(tsl.evaluate(iv).value).toEqual([1, -2, 3]);
    expect(tsl.evaluate(uv).value).toEqual([4, 5]);
    expect(tsl.evaluate(bv).value).toEqual([1, 0]);

    // Loop with Continue (skip i==1) and Break (stop at i==4): sum of 0 + 2 + 3 = 5.
    const sumLoop = tsl.Fn(() => {
      const acc = tsl.int(0).toVar();
      tsl.Loop(10, ({ i }) => {
        tsl.If(i.equal(tsl.int(1)), () => { tsl.Continue(); });
        tsl.If(i.equal(tsl.int(4)), () => { tsl.Break(); });
        acc.addAssign(i);
      });
      return acc;
    });
    expect(tsl.evaluate(sumLoop()).value[0]).toBe(5);

    // Early Return inside Fn from inside If and Loop.
    const earlyRet = tsl.Fn((x) => {
      tsl.If(x.lessThan(0), () => {
        tsl.Return(tsl.float(-1));
      });
      tsl.Loop(5, ({ i }) => {
        tsl.If(tsl.float(i).greaterThanEqual(x), () => {
          tsl.Return(tsl.float(i).mul(10));
        });
      });
      return tsl.float(99);
    });
    expect(tsl.evaluate(earlyRet(-3)).value[0]).toBe(-1);
    expect(tsl.evaluate(earlyRet(2.5)).value[0]).toBe(30);
    expect(tsl.evaluate(earlyRet(10)).value[0]).toBe(99);

    // Discard + bypass + cache + isolate + mrt + outputStruct.
    const uX = tsl.uniform(2, { name: "uX" });
    const withDiscard = tsl.Fn((v) => {
      tsl.Discard(v.lessThan(0));
      return tsl.vec3(v, 0.5, 0.25);
    });
    const compiled = tsl.compile({
      colorNode: tsl.bypass(
        tsl.isolate(() => tsl.cache(withDiscard(earlyRet(uX)))),
        tsl.float(sumLoop())
      )
    });
    expect(compiled.fragment).toContain("break;");
    expect(compiled.fragment).toContain("continue;");
    expect(compiled.fragment).toContain("discard;");
    expect(compiled.fragment).toContain("tslRetDone");
    expect(compiled.wgsl!.fragment).toContain("break;");
    expect(compiled.wgsl!.fragment).toContain("continue;");
    expect(compiled.wgsl!.fragment).toContain("discard;");
    expect(compiled.wgsl!.fragment).toContain("tslRetDone");

    const targets = tsl.mrt({ output: tsl.vec4(1, 0, 0, 1), normal: tsl.vec3(0, 1, 0) });
    expect(targets.kind).toBe("mrt");
    expect(targets.get("normal").type).toBe("vec3");
    const merged = targets.merge({ roughness: tsl.float(0.5) });
    expect(merged.get("roughness").type).toBe("float");

    const outS = tsl.outputStruct(tsl.vec4(1, 1, 1, 1), tsl.vec3(0, 0, 1));
    expect(outS.kind).toBe("outputStruct");
    expect(outS.get(1).type).toBe("vec3");
  });

  it("supports stageFunctions (glslFn, wgslFn, range, LTC_Evaluate, EON_DirectionalAlbedo) & display (viewportDepthTexture, depthPass, cdl, depth conversions)", () => {
    const doubleGlsl = tsl.glslFn("vec3 boost(vec3 c, float k) { return c * k + vec3(0.1); }");
    expect(tsl.evaluate(doubleGlsl(tsl.vec3(0.2, 0.4, 0.6), 2)).value.map((v) => Number(v.toFixed(3)))).toEqual([0.5, 0.9, 1.3]);

    const doubleWgsl = tsl.wgslFn("fn tint(c: vec3<f32>, k: f32) -> vec3<f32> { let s: f32 = k * 0.5; return c * s; }");
    expect(tsl.evaluate(doubleWgsl(tsl.vec3(0.4, 0.6, 0.8), 2)).value.map((v) => Number(v.toFixed(3)))).toEqual([0.4, 0.6, 0.8]);

    // range(min, max) deterministic per instanceIndex.
    const r0 = tsl.evaluate(tsl.range(0, 10), { instanceIndex: 0 }).value[0]!;
    const r1 = tsl.evaluate(tsl.range(0, 10), { instanceIndex: 1 }).value[0]!;
    expect(r0).toBeGreaterThanOrEqual(0);
    expect(r0).toBeLessThanOrEqual(10);
    expect(r0).not.toBe(r1);

    // LTC_Evaluate on a front-facing quad above P=(0,0,0), N=(0,1,0).
    const ltc = tsl.LTC_Evaluate({
      N: [0, 1, 0],
      V: [0, 0.7071, 0.7071],
      P: [0, 0, 0],
      mInv: tsl.mat3(1),
      p0: [-1, 2, -1],
      p1: [1, 2, -1],
      p2: [1, 2, 1],
      p3: [-1, 2, 1],
      twoSided: true
    });
    const ltcVal = tsl.evaluate(ltc).value[0]!;
    expect(ltcVal).toBeGreaterThan(0);
    expect(ltcVal).toBeLessThanOrEqual(1);
    expect(tsl.evaluate(tsl.EON_DirectionalAlbedo(0.5, 0.8)).value[0]!).toBeGreaterThan(0);

    // Depth conversion round-trips.
    const z = tsl.evaluate(tsl.perspectiveDepthToViewZ(0.5, 0.1, 100)).value[0]!;
    expect(tsl.evaluate(tsl.viewZToPerspectiveDepth(z, 0.1, 100)).value[0]).toBeCloseTo(0.5, 5);
    const oz = tsl.evaluate(tsl.orthographicDepthToViewZ(0.25, 1, 11)).value[0]!;
    expect(oz).toBeCloseTo(-3.5, 5);
    expect(tsl.evaluate(tsl.viewZToOrthographicDepth(oz, 1, 11)).value[0]).toBeCloseTo(0.25, 5);
    expect(tsl.evaluate(tsl.viewZToReversedPerspectiveDepth(-0.1, 0.1, 100)).value[0]).toBeCloseTo(1, 4);

    // ASC CDL grading & depthPass / toonOutlinePass.
    const graded = tsl.evaluate(tsl.cdl(tsl.vec3(0.5, 0.5, 0.5), [2, 2, 2], [0, 0, 0], [1, 1, 1], 1));
    expect(graded.value[0]).toBeCloseTo(1, 5);
    const dPass = tsl.depthPass("myDepth", { near: 0.1, far: 50 });
    expect(dPass.name).toBe("myDepth");
    expect(dPass.inputs).toContain("depth");
    expect(dPass.fragment.glsl).toContain("u_depthLinear");
    const oPass = tsl.toonOutlinePass("myOutline");
    expect(oPass.inputs).toContain("color");
    expect(oPass.inputs).toContain("depth");

    const compiled = tsl.compile({
      colorNode: doubleWgsl(doubleGlsl(tsl.cdl(tsl.vec3(tsl.viewportDepthTexture(), tsl.range(0, 1), ltc)), 1), 2)
    });
    expect(compiled.fragment).toContain("tslViewportDepthTexture");
    expect(compiled.wgsl!.fragment).toContain("u_tslViewportDepthTextureTexture");
  });

  it("expands GLSL translator with if/else, bounded for loops, and sampler2D texture() calls", () => {
    const src = `
      uniform sampler2D u_map;
      uniform float u_gain;
      void main() {
        vec4 tex = texture(u_map, v_uv);
        float acc = 0.0;
        for (int i = 0; i < 4; i++) {
          if (i == 2) continue;
          acc += 0.25;
        }
        vec3 col = tex.rgb * acc;
        if (u_gain > 0.5) {
          col = col * u_gain;
        } else {
          col = col * 0.5;
        }
        outColor = vec4(col, 1.0);
      }
    `;
    const graph = writeGraph(readGlsl(src, "loop-if.glsl"), [], { u_gain: 2.0 });
    const shaders = writeShaders(graph);
    expect(shaders.fragment).toContain("texture(u_map");
    expect(shaders.wgsl.fragment).toContain("textureSample(u_mapTexture");
    // acc = 3 * 0.25 = 0.75; tex = [1, 0.5, 0.2, 1]; gain = 2.0 -> [1.5, 0.75, 0.3, 1.0].
    const evaluated = tsl.evaluate(graph.colorNode, {
      uv: [0.5, 0.5],
      textures: () => [1, 0.5, 0.2, 1]
    });
    expect(evaluated.value[0]).toBeCloseTo(1.5, 5);
    expect(evaluated.value[1]).toBeCloseTo(0.75, 5);
    expect(evaluated.value[2]).toBeCloseTo(0.3, 5);
    expect(evaluated.value[3]).toBeCloseTo(1, 5);
  });

  it("lists every newly added TSL export in tsl.supportedNames and resolves all supportedNames", () => {
    const required = [
      "cameraNear", "cameraFar", "reflectVector", "vertexIndex", "uv3", "tangentLocal", "bitangentLocal",
      "tangentWorld", "bitangentWorld", "viewportTexture",
      "packHalf2x16", "unpackHalf2x16", "packSnorm2x16", "unpackSnorm2x16", "packUnorm2x16", "unpackUnorm2x16",
      "bitcast", "countOneBits", "countLeadingZeros", "countTrailingZeros",
      "bypass", "cache", "isolate", "mrt", "outputStruct", "Break", "Continue", "Discard", "Return",
      "glslFn", "wgslFn", "range", "LTC_Evaluate",
      "viewportDepthTexture", "depthPass", "renderOutput", "cdl",
      "uint", "ivec2", "ivec3", "ivec4", "uvec2", "uvec3", "uvec4", "bvec2", "bvec3", "bvec4"
    ];
    for (const name of required) {
      expect(tsl.supportedNames, `missing ${name}`).toContain(name);
      expect((tsl as unknown as Record<string, unknown>)[name], `undefined ${name}`).toBeDefined();
    }
    for (const name of tsl.supportedNames) {
      expect((tsl as unknown as Record<string, unknown>)[name], `supportedNames entry ${name}`).toBeDefined();
    }

    // 100% name coverage for R187-003 (20/20), R187-005 (64/64), and R187-009 (132/132) from tsl-families.json!
    const supported = new Set<string>(tsl.supportedNames);
    expect(supported.size).toBe(tsl.supportedNames.length);
    for (const familyKey of ["R187-003", "R187-005", "R187-009"] as const) {
      const names = (tslFamilies as Record<string, readonly string[]>)[familyKey]!;
      const missing = names.filter((n) => !supported.has(n));
      expect(missing, `${familyKey} missing names`).toEqual([]);
    }

    // Verify numeric CPU evaluation + GLSL/WGSL compilation of the remaining R187-003 / R187-005 / R187-009 additions.
    const packedU8 = tsl.pack4xU8Clamp(tsl.uvec4(10, 20, 300, 40));
    expect(tsl.evaluate(tsl.unpack4xU8(packedU8)).value).toEqual([10, 20, 255, 40]);
    const packedI8 = tsl.pack4xI8Clamp(tsl.ivec4(-200, -10, 15, 200));
    expect(tsl.evaluate(tsl.unpack4xI8(packedI8)).value).toEqual([-128, -10, 15, 127]);
    expect(tsl.evaluate(tsl.dot4U8Packed(tsl.pack4xU8(tsl.uvec4(1, 2, 3, 4)), tsl.pack4xU8(tsl.uvec4(5, 6, 7, 8)))).value[0]).toBe(70);
    expect(tsl.evaluate(tsl.dot4I8Packed(tsl.pack4xI8(tsl.ivec4(-1, 2, -3, 4)), tsl.pack4xI8(tsl.ivec4(5, 6, 7, 8)))).value[0]).toBe(18);
    expect(tsl.evaluate(tsl.transformNormalByViewMatrix(tsl.vec3(0, 1, 0), tsl.mat4(1))).value).toEqual([0, 1, 0]);
    expect(tsl.evaluate(tsl.transformNormalByInverseViewMatrix(tsl.vec3(0, 0, 1), tsl.mat4(1))).value).toEqual([0, 0, 1]);

    const logZ = tsl.evaluate(tsl.logarithmicDepthToViewZ(0.5, 0.1, 100)).value[0]!;
    expect(tsl.evaluate(tsl.viewZToLogarithmicDepth(logZ, 0.1, 100)).value[0]).toBeCloseTo(0.5, 5);
    const backNegated = tsl.evaluate(tsl.negateOnBackSide(tsl.vec3(0, 1, 0)), { frontFacing: false }).value;
    expect(backNegated[0]).toBeCloseTo(0, 6);
    expect(backNegated[1]).toBeCloseTo(-1, 6);
    expect(backNegated[2]).toBeCloseTo(0, 6);
    expect(tsl.evaluate(tsl.directionToFaceDirection(tsl.vec3(0, 1, 0)), { frontFacing: true }).value).toEqual([0, 1, 0]);
    expect(tsl.evaluate(tsl.convertColorSpace(tsl.vec3(0.5, 0.5, 0.5), "srgb", "srgb-linear")).value[0]).toBeCloseTo(0.214, 2);

    const vol = tsl.evaluate(tsl.LTC_Evaluate_Volume({
      P: [0, 0, 0],
      p0: [-1, 2, -1],
      p1: [1, 2, -1],
      p2: [1, 2, 1],
      p3: [-1, 2, 1]
    })).value[0]!;
    expect(vol).toBeGreaterThan(0);
    expect(tsl.evaluate(tsl.glsl("1.5 + 2.5")).value[0]).toBeCloseTo(4, 5);
    expect(tsl.evaluate(tsl.wgsl("2.0 * 3.0")).value[0]).toBeCloseTo(6, 5);
    expect(tsl.evaluate(tsl.expression("10.0 - 3.5")).value[0]).toBeCloseTo(6.5, 5);
    expect(tsl.evaluate(tsl.call(tsl.Fn((a) => a.mul(3)), 4)).value[0]).toBeCloseTo(12, 5);
    expect(tsl.evaluate(tsl.js(() => 7.5)).value[0]).toBeCloseTo(7.5, 5);
  });
});
