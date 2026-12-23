/**
 * AUDIT row 37: `createReflectionSurface` planar-reflector / refractor-glass / water-refraction are live on both
 * backends. The surface owns its captures (`LiveReflectionSurface`), renders them through `Renderer.renderProbeFace`
 * (mirror: oblique near-plane clip; refraction: frustum whose near plane is the pane), and draws one paired GLSL /
 * WGSL program that distorts, blurs and absorbs them in the shader. GLSL is compiled with glslangValidator and the
 * WGSL the real WebGPUDevice emits is validated with naga, when those tools are installed.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { ForwardPass, type RenderItem } from "../../../packages/rendering/src/ForwardPass";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { createReflectionSurface } from "../../../packages/rendering/src/ReflectionSurfaces";
import {
  LiveReflectionSurface,
  createLiveReflectionPaneGeometry,
  fitLiveReflectionPaneFrustum,
  liveReflectionPaneAxes,
  liveReflectionSurfaceUniforms,
  resolveLiveReflectionSurfaceOptions,
  type LiveReflectionSurfaceKind
} from "../../../packages/rendering/src/LiveReflectionSurface";
import { liveReflectionSurfaceShader, sampleLiveReflectionWaterField } from "../../../packages/rendering/src/LiveReflectionSurfaceShader";
import { multiplyPlanarMatrices } from "../../../packages/rendering/src/PlanarReflection";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import type { CollectedLight } from "../../../packages/rendering/src/LightCollector";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { takePrd02BridgedShadowFrame } from "../../../packages/rendering/src/shadows/Prd02ShadowBridge";
import { bindLiveQualityTier } from "../../../packages/rendering/src/quality/liveTier";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { reflectionCaptureQuality } from "../../../packages/rendering/src/quality/reflectionCaptureQuality";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import "../../../packages/rendering/src/lanes/prd02";

function sunLight(): CollectedLight {
  return {
    kind: "directional", color: [1, 1, 1], intensity: 2, position: [3, 4, 3],
    direction: [-0.5, -0.7, -0.5], range: 0, spotAngle: 0, penumbra: 0,
    castsShadow: true, layerMask: 1, source: { id: "sun", name: "sun", visible: true }
  } as unknown as CollectedLight;
}

const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;
const nagaAvailable = spawnSync("naga", ["--version"], { encoding: "utf8" }).status === 0;

function compileGlsl(vertex: string, fragment: string, label: string): void {
  if (!glslangAvailable) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-live-reflection-"));
  try {
    writeFileSync(join(dir, "s.vert"), vertex);
    writeFileSync(join(dir, "s.frag"), fragment);
    const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
    expect(res.status, `${label}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function project(matrix: ArrayLike<number>, p: readonly [number, number, number]): [number, number, number] {
  const x = matrix[0]! * p[0] + matrix[4]! * p[1] + matrix[8]! * p[2] + matrix[12]!;
  const y = matrix[1]! * p[0] + matrix[5]! * p[1] + matrix[9]! * p[2] + matrix[13]!;
  const z = matrix[2]! * p[0] + matrix[6]! * p[1] + matrix[10]! * p[2] + matrix[14]!;
  const w = matrix[3]! * p[0] + matrix[7]! * p[1] + matrix[11]! * p[2] + matrix[15]!;
  return [x / w, y / w, z / w];
}

const cubeAt = (x: number, y: number, z: number, label: string): RenderItem => ({
  geometry: Geometry.litCube(1),
  material: new UnlitMaterial({ color: [1, 0.1, 0.1, 1] }),
  modelMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]),
  label
});

describe("live reflection surface options and uniforms", () => {
  it("defaults each kind and maps optics to the program uniforms", () => {
    const water = resolveLiveReflectionSurfaceOptions({ kind: "water-refraction", id: "pond" });
    expect(water).toMatchObject({ size: [12, 12], normal: [0, 1, 0], resolution: 512, distortion: 1, waveSpeed: 1, ior: 1.333 });
    const glass = resolveLiveReflectionSurfaceOptions({ kind: "refractor-glass", id: "pane", thickness: 0.4, absorption: 2, roughness: 0.3, tint: [0.8, 0.9, 1] });
    expect(glass).toMatchObject({ size: [3, 2], normal: [0, 0, 1], position: [0, 1, 0], resolution: 256 });
    const { axisU, axisV } = liveReflectionPaneAxes(glass.normal, glass.up);
    const frame = { centre: glass.position, axisU, axisV, size: glass.size };
    const u = liveReflectionSurfaceUniforms(glass, { frame, facing: 1, near: 2, far: 1000, normal: glass.normal, flipV: true });
    expect(u.u_rsOptics).toEqual([0.35, 0.3, 2, 0.4]);
    expect(u.u_rsFlags).toEqual([1, 1, 1, 8]);
    expect(u.u_rsTint).toEqual([0.8, 0.9, 1, 1]);
    expect(u.u_rsWaves![3]).toBeCloseTo(0.04, 6);
    expect(u.u_rsDepthRange).toBeUndefined();
    const mirror = resolveLiveReflectionSurfaceOptions({ kind: "planar-reflector", id: "m" });
    const mu = liveReflectionSurfaceUniforms(mirror, { frame, facing: 1, near: 1, far: 100, normal: mirror.normal, flipV: false });
    // The mirror capture is taken from the far side of the plane, so its image runs the other way along U.
    expect(mu.u_rsFlags).toEqual([0, -1, 0, 8]);
    const wu = liveReflectionSurfaceUniforms(water, { frame, facing: -1, near: 3, far: 500, normal: water.normal, flipV: false });
    expect(wu.u_rsDepthRange).toEqual([3, 500, 40, 2]);
    expect(wu.u_rsAbsorption).toEqual([0.45, 0.09, 0.06]);
    expect(() => resolveLiveReflectionSurfaceOptions({ kind: "water-refraction", id: "x", roughness: 2 })).toThrow(/roughness/);
    expect(() => resolveLiveReflectionSurfaceOptions({ kind: "cube-probe" as never, id: "x" })).toThrow(/kind/);
  });

  it("fits the capture frustum to the pane with its near plane in the plane", () => {
    const { axisU, axisV } = liveReflectionPaneAxes([0, 1, 0], [0, 0, -1]);
    const frame = { centre: [0, 0, 0] as const, axisU, axisV, size: [4, 2] as const };
    const fit = fitLiveReflectionPaneFrustum([1, 3, 5], frame, 200)!;
    expect(fit.facing).toBe(1);
    expect(fit.near).toBeCloseTo(3, 6);
    const vp = multiplyPlanarMatrices(fit.projectionMatrix, fit.viewMatrix);
    // Pane corners land on the NDC corners and on the near plane (z = -1).
    const corner = project(vp, [2, 0, -1]);
    expect(corner[0]).toBeCloseTo(1, 5);
    expect(corner[1]).toBeCloseTo(1, 5);
    expect(corner[2]).toBeCloseTo(-1, 5);
    expect(fitLiveReflectionPaneFrustum([1, 0, 5], frame, 200)).toBeUndefined();
  });
});

describe("water ripple field", () => {
  const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

  it("keeps slopes water-like and gives both signs of light focusing", () => {
    let peak = 0, square = 0, low = Infinity, high = -Infinity, count = 0;
    for (let x = -10; x < 10; x += 0.17) for (let y = -8; y < 8; y += 0.19) {
      const [sx, sy, focus] = sampleLiveReflectionWaterField(x, y, 3.7, 2.5);
      const slope = Math.hypot(sx, sy);
      peak = Math.max(peak, slope); square += slope * slope; count += 1;
      low = Math.min(low, focus); high = Math.max(high, focus);
    }
    // 6.5.0 summed to a peak of about 1.0 (45 degree waves), which mirrored the sky in half of the surface.
    expect(peak).toBeLessThan(0.4);
    expect(Math.sqrt(square / count)).toBeGreaterThan(0.05);
    expect(low).toBeLessThan(-0.2);
    expect(high).toBeGreaterThan(0.2);
  });

  it("moves with time, scales with the wavelength and drops waves smaller than a pixel", () => {
    const at = sampleLiveReflectionWaterField(1.3, -2.1, 0, 2.5);
    expect(sampleLiveReflectionWaterField(1.3, -2.1, 0.7, 2.5)).not.toEqual(at);
    const scaled = sampleLiveReflectionWaterField(2.6, -4.2, 0, 5);
    at.forEach((value, i) => near(value, scaled[i]!));
    sampleLiveReflectionWaterField(1.3, -2.1, 0, 2.5, 50).forEach((value) => near(value, 0));
  });

  it("puts the same field in both shader languages, for water only", () => {
    const water = liveReflectionSurfaceShader("water");
    const numbers = (source: string) => {
      const body = source.slice(source.indexOf("rsWaterField"));
      return body.slice(0, body.indexOf("return s;")).match(/\d+\.\d+/g);
    };
    expect(numbers(water.glsl.fragment)!.length).toBeGreaterThan(60);
    expect(numbers(water.wgsl!.fragment)).toEqual(numbers(water.glsl.fragment));
    for (const source of [water.glsl.fragment, water.wgsl!.fragment]) expect(source).toContain(" focus = clamp(field.z * ");
    const pane = liveReflectionSurfaceShader("pane");
    expect(pane.glsl.fragment + pane.wgsl!.fragment).not.toContain("rsWaterField");
  });
});

describe("live reflection surface captures (mock renderer)", () => {
  async function run(kind: LiveReflectionSurfaceKind) {
    const renderer = await Renderer.create({ backend: "mock", width: 32, height: 32 });
    const faces = vi.spyOn(renderer, "renderProbeFace");
    const surface = createReflectionSurface({ id: kind, kind, renderer, size: [6, 6], live: { resolution: 16 } });
    return { renderer, faces, surface };
  }

  it("planar-reflector renders the mirrored eye through an oblique-clipped frustum and draws its program", async () => {
    const { renderer, faces, surface } = await run("planar-reflector");
    try {
      expect(surface.report.status).toBe("implemented");
      expect(surface.report.trueReflection).toBe(true);
      expect(surface.report.unsupportedRequests).toEqual([]);
      const above = cubeAt(0, 1, 0, "above");
      const below = cubeAt(0, -2, 0, "below");
      const update = surface.update!({ renderItems: [above, below] }, [0, 2, 6])!;
      expect(faces).toHaveBeenCalledTimes(1);
      const [source, , target, vp, options] = faces.mock.calls[0]!;
      expect((source as { renderItems: RenderItem[] }).renderItems).toEqual([above, below]);
      expect(target.depthTexture).toBeDefined();
      expect(options?.cameraPosition).toEqual([0, -2, 6]);
      // Geometry above the mirror is inside the clip volume; geometry below is clipped by the oblique near plane.
      expect(Math.abs(project(vp, [0, 1, 0])[2])).toBeLessThanOrEqual(1);
      expect(project(vp, [0, -2, 0])[2]).toBeLessThan(-1);
      expect(update.facing).toBe(1);
      expect((update.item.material as { name?: string } | undefined)?.name).toMatch(/^live-reflection-pane-/);
      expect(surface.item).toBe(update.item);
      // The item renders through the forward pass with the live capture bound.
      renderer.render({ renderItems: [update.item], cameraPolicy: "require", cameraPosition: [0, 2, 6] }, {
        viewProjectionMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
      });
      const draw = (renderer.device as MockRenderDevice).drawCommands.find((d) => d.label?.includes("live planar-reflector"));
      expect(draw).toBeDefined();
      expect((draw!.uniforms!.get("u_rsCapture") as { texture?: unknown }).texture).toBe(target.colorTexture);
      expect(draw!.uniforms!.get("u_rsFlags")).toEqual([0, -1, 0, 8]);
    } finally {
      surface.dispose!();
      renderer.dispose();
    }
  });

  it("refractor-glass captures the scene behind the pane from the eye", async () => {
    const { renderer, faces, surface } = await run("refractor-glass");
    try {
      const update = surface.update!({ renderItems: [cubeAt(0, 1, -3, "behind")] }, [0, 1, 5])!;
      expect(faces).toHaveBeenCalledTimes(1);
      const [, , target, vp, options] = faces.mock.calls[0]!;
      expect(options?.cameraPosition).toEqual([0, 1, 5]);
      expect(project(vp, [0, 1, 0])[2]).toBeCloseTo(-1, 4);
      expect(Math.abs(project(vp, [0, 1, -3])[2])).toBeLessThan(1);
      expect(update.item.label).toContain("live refractor-glass r1");
      expect(target.depthTexture).toBeDefined();
    } finally {
      surface.dispose!();
      renderer.dispose();
    }
  });

  it("water-refraction takes both captures and binds the refraction depth for absorption", async () => {
    const { renderer, faces, surface } = await run("water-refraction");
    try {
      const update = surface.update!({ renderItems: [cubeAt(0, -2, 0, "bed")] }, [0, 3, 6])!;
      expect(faces).toHaveBeenCalledTimes(2);
      const refraction = faces.mock.calls[1]!;
      expect(refraction[4]?.cameraPosition).toEqual([0, 3, 6]);
      expect((update.item.material as { name?: string } | undefined)?.name).toMatch(/^live-reflection-water-/);
      const params = (update.item.material as { getParameter(n: string): unknown });
      expect((params.getParameter("u_rsRefractionDepth") as { texture?: unknown }).texture).toBe(refraction[2].depthTexture);
      expect(params.getParameter("u_rsDepthRange")).toEqual([3, 1000, 40, 2]);
      // A second frame reuses the captures and program.
      const again = surface.update!({ renderItems: [] }, [0, 3, 6])!;
      expect(again.item.material).toBe(update.item.material);
      expect(again.revision).toBe(2);
    } finally {
      surface.dispose!();
      renderer.dispose();
    }
  });

  it("keeps descriptor-only surfaces honest and existing capture bindings working", () => {
    for (const kind of ["planar-reflector", "refractor-glass", "water-refraction"] as const) {
      const report = createReflectionSurface({ id: kind, kind }).report;
      expect(report.status).toBe("helper");
      expect(report.trueReflection).toBe(false);
      expect(report.unsupportedRequests.join(" ")).not.toMatch(/not implemented/);
    }
  });
});

describe("live reflection surface programs", () => {
  it("compiles both GLSL variants", () => {
    for (const variant of ["pane", "water"] as const) {
      const { glsl } = liveReflectionSurfaceShader(variant);
      compileGlsl(glsl.vertex, glsl.fragment, variant);
    }
  });

  it("draws through the WebGL2 forward path with every binding the program declares", () => {
    const device = new MockRenderDevice();
    const target = device.createRenderTarget({ width: 8, height: 8, format: "rgba8", depth: "texture" });
    try {
      for (const kind of ["planar-reflector", "water-refraction"] as const) {
        const material = liveMaterialFor(kind, target);
        device.beginFrame(8, 8);
        new ForwardPass({ items: [{ geometry: paneGeometry(), material }], shaderLibrary: createDefaultShaderLibrary(), cameraPosition: [0, 2, 4] })
          .execute({ device, width: 8, height: 8 });
        device.endFrame();
        const draw = device.drawCommands.at(-1)!;
        expect(draw.uniforms!.get("u_cameraPosition")).toBeDefined();
        expect(draw.uniforms!.get("u_rsTexel")).toEqual([1 / 16, 1 / 16, 16, 16]);
      }
    } finally {
      target.dispose();
      device.dispose();
    }
  });

  it("emits valid WGSL through the real WebGPU device path", async () => {
    const f = await nativeFixture();
    const target = f.device.createRenderTarget({ width: 8, height: 8, format: "rgba16f", depth: "texture" });
    try {
      for (const kind of ["refractor-glass", "water-refraction"] as const) {
        const material = liveMaterialFor(kind, target);
        f.device.beginFrame(8, 8);
        new ForwardPass({ items: [{ geometry: paneGeometry(), material }], shaderLibrary: createDefaultShaderLibrary(), cameraPosition: [0, 2, 4] })
          .execute({ device: f.device, width: 8, height: 8 });
        f.device.endFrame();
      }
      const modules = f.modules.filter((m) => m.code.includes("rsWaveSlope") || m.code.includes("RsOut"));
      expect(modules.length).toBeGreaterThanOrEqual(3);
      expect(modules.some((m) => m.code.includes("texture_depth_2d"))).toBe(true);
      if (!nagaAvailable) return;
      const dir = mkdtempSync(join(tmpdir(), "a3d-live-reflection-wgsl-"));
      try {
        modules.forEach((module, index) => {
          const file = join(dir, `${index}.wgsl`);
          writeFileSync(file, module.code);
          expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), module.label).not.toThrow();
        });
      } finally { rmSync(dir, { recursive: true, force: true }); }
    } finally {
      target.dispose();
      f.device.dispose();
    }
  });
});

const paneGeometry = (): Geometry => createLiveReflectionPaneGeometry();

function liveMaterialFor(kind: LiveReflectionSurfaceKind, target: { readonly colorTexture: unknown; readonly depthTexture?: unknown }) {
  const surface = Object.create(LiveReflectionSurface.prototype) as Record<string, unknown>;
  Object.assign(surface, {
    options: resolveLiveReflectionSurfaceOptions({ kind, id: kind, resolution: 16 }),
    mirrorTarget: target, refractionTarget: target, material: null
  });
  const material = (surface.ensureMaterial as () => import("../../../packages/rendering/src/LiveReflectionSurface").LiveReflectionSurfaceMaterial).call(surface);
  const options = surface.options as ReturnType<typeof resolveLiveReflectionSurfaceOptions>;
  const { axisU, axisV } = liveReflectionPaneAxes(options.normal, options.up);
  for (const [name, value] of Object.entries(liveReflectionSurfaceUniforms(options, {
    frame: { centre: options.position, axisU, axisV, size: options.size }, facing: 1, near: 2, far: 100, normal: options.normal, flipV: false
  }))) material.setParameter(name, value);
  return material;
}

type Module = { readonly label: string; readonly code: string };
async function nativeFixture() {
  const modules: Module[] = [];
  const native = {
    features: new Set<string>(["float32-filterable"]),
    limits: { maxColorAttachments: 4, maxColorAttachmentBytesPerSample: 32, maxTextureDimension2D: 1024, maxBufferSize: 8_000_000, maxVertexBuffers: 8, maxSampledTexturesPerShaderStage: 16, maxSamplersPerShaderStage: 16, maxBindingsPerBindGroup: 64, maxUniformBufferBindingSize: 65536 },
    queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: async () => {} },
    createBuffer: () => ({ destroy() {} }),
    createTexture: ({ label }: { readonly label?: string }) => {
      const texture = { label, createView: () => ({ texture }), destroy() {} };
      return texture;
    },
    createSampler: () => ({}),
    createShaderModule(descriptor: Module) { modules.push(descriptor); return descriptor; },
    createBindGroupLayout: (descriptor: object) => descriptor,
    createPipelineLayout: (descriptor: object) => descriptor,
    createRenderPipeline(descriptor: object) { return { descriptor, getBindGroupLayout: () => ({}) }; },
    createBindGroup: () => ({}),
    createCommandEncoder() {
      return {
        beginRenderPass() {
          return {
            setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {}, setViewport() {}, setScissorRect() {}, setBlendConstant() {}, setStencilReference() {},
            draw() {}, drawIndexed() {}, end() {}
          };
        },
        copyTextureToTexture() {}, copyBufferToBuffer() {},
        finish: () => ({})
      };
    },
    destroy() {}
  } as unknown as WebGPUDeviceLike;
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native }, device: native });
  return { device, modules };
}

describe("live reflection captures are shadowed like the main view", () => {
  it("renders the frame's sun cascades fitted to the capture and binds them to the capture draws", async () => {
    setRendererQrFlags(resolveQrFlags({ options: { A3D_QR_LIGHTING: true } }));
    const renderer = await Renderer.create({ backend: "mock", width: 32, height: 32 });
    try {
      const faces = vi.spyOn(renderer, "renderProbeFace");
      const surface = createReflectionSurface({ id: "shadowed", kind: "planar-reflector", renderer, size: [6, 6], live: { resolution: 16 } });
      const caster = { ...cubeAt(0, 1.5, 0, "caster"), material: new PBRMaterial({ name: "caster" }) };
      const receiver = { ...cubeAt(0, 0.2, 0, "receiver"), material: new PBRMaterial({ name: "receiver" }) };
      const device = renderer.device as MockRenderDevice;
      const before = device.drawCommands.length;
      surface.update!({
        renderItems: [caster, receiver],
        collectedLights: [sunLight()],
        shadow: { enabled: true, prd02Shadows: { enabled: true, mapSize: 1024, cascades: 2, maxDistance: 60, splitLambda: 0.75, blend: 0.1, filter: "pcf", strength: 1, bias: 0, normalBias: 0.02, sceneRadius: 6 } } as never
      }, [0, 3, 6]);
      const options = faces.mock.calls[0]![4]!;
      expect(options.shadow?.cameraPosition).toEqual([0, -3, 6]);
      // The shadow camera is the un-clipped pane frustum (the oblique raster matrix would skew the cascade fit).
      expect(Array.from(options.shadow!.viewProjectionMatrix)).not.toEqual(Array.from(faces.mock.calls[0]![3]));
      const captureDraws = device.drawCommands.slice(before).filter((draw) => draw.label === "receiver" || draw.label === "caster");
      expect(captureDraws.length).toBeGreaterThan(0);
      const shadowed = captureDraws.filter((draw) => [...(draw.uniforms?.keys() ?? [])].some((name) => /^u_(shadowMap|graphCascade)/.test(name)
        && (draw.uniforms!.get(name) as { texture?: unknown } | undefined)?.texture !== undefined));
      expect(shadowed.length).toBe(captureDraws.length);
      // The capture never publishes a bridged frame for the main view's shadow contributor.
      expect(takePrd02BridgedShadowFrame(device)).toBeNull();
      surface.dispose!();
    } finally {
      renderer.dispose();
      setRendererQrFlags(resolveQrFlags({ options: ["none"] }));
    }
  });

  it("captures without frame shadows stay unshadowed (no shadow option, no passes)", async () => {
    const renderer = await Renderer.create({ backend: "mock", width: 16, height: 16 });
    try {
      const faces = vi.spyOn(renderer, "renderProbeFace");
      const surface = createReflectionSurface({ id: "plain", kind: "refractor-glass", renderer, live: { resolution: 16 } });
      surface.update!({ renderItems: [cubeAt(0, 1, -3, "behind")] }, [0, 1, 5]);
      expect(faces.mock.calls[0]![4]!.shadow).toBeUndefined();
      surface.dispose!();
    } finally { renderer.dispose(); }
  });
});

describe("reflection capture quality tiers", () => {
  it("maps tiers to capture resolution and cadence", () => {
    expect(reflectionCaptureQuality(512, "ultra")).toEqual({ resolution: 512, interval: 1 });
    expect(reflectionCaptureQuality(512, "high")).toEqual({ resolution: 512, interval: 1 });
    expect(reflectionCaptureQuality(512, undefined)).toEqual({ resolution: 512, interval: 1 });
    const medium = reflectionCaptureQuality(512, "medium");
    expect(medium).toMatchObject({ resolution: 256, interval: 1 });
    expect(medium.note).toMatch(/tier "medium" captures at 256 px \(authored 512\)/);
    const low = reflectionCaptureQuality(512, "low");
    expect(low).toMatchObject({ resolution: 128, interval: 2 });
    expect(low.note).toMatch(/every 2 frames/);
    // Floors at 64 px, never above the authored size.
    expect(reflectionCaptureQuality(128, "low").resolution).toBe(64);
    expect(reflectionCaptureQuality(32, "low").resolution).toBe(32);
    const governed = reflectionCaptureQuality(512, "low", 3);
    expect(governed.interval).toBe(6);
    expect(governed.note).toMatch(/quality governor stretches capture cadence to every 6 frames/);
  });

  it("scales a live surface on a low tier, skips captures between due frames and says so", async () => {
    const flags = resolveQrFlags({ options: { A3D_QR_TIERS: true } });
    const renderer = await Renderer.create({ backend: "mock", width: 16, height: 16 });
    setRendererQrFlags(flags, renderer.device);
    const unbind = bindLiveQualityTier(flags, { tier: "low", settings: QUALITY_TIERS.low });
    const messages: string[] = [];
    try {
      const faces = vi.spyOn(renderer, "renderProbeFace");
      const surface = createReflectionSurface({ id: "lowtier", kind: "planar-reflector", renderer, live: { resolution: 512, onDiagnostic: (m) => messages.push(m) } });
      const first = surface.update!({ renderItems: [] }, [0, 2, 6])!;
      expect(first.quality).toMatchObject({ resolution: 128, interval: 2 });
      expect(first.captured).toBe(true);
      expect(faces.mock.calls[0]![2].width).toBe(128);
      expect((first.item.material as { getParameter(n: string): unknown }).getParameter("u_rsTexel")).toEqual([1 / 128, 1 / 128, 128, 128]);
      const second = surface.update!({ renderItems: [] }, [0, 2, 6])!;
      expect(second.captured).toBe(false);
      expect(second.revision).toBe(1);
      const third = surface.update!({ renderItems: [] }, [0, 2, 6])!;
      expect(third.captured).toBe(true);
      expect(faces).toHaveBeenCalledTimes(2);
      expect(messages).toEqual([expect.stringMatching(/^REFLECTION_QUALITY_REDUCED: planar-reflector "lowtier": quality tier "low" captures at 128 px/)]);
      surface.dispose!();
    } finally {
      unbind();
      renderer.dispose();
    }
  });
});
