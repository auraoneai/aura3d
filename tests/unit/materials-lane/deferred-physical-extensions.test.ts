/**
 * WebGPU native deferred path: KHR_materials_diffuse_roughness (R187-530), factor-only KHR_materials_iridescence
 * (R187-535) through a fourth G-buffer attachment, and transmission frames whose opaque set stays deferred.
 * The mock device records orchestration and bindings only; the WGSL itself is validated with naga.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PHYSICAL_LIGHTING_WGSL } from "../../../packages/rendering/src/webgpu/PhysicalLighting.wgsl";
import { createHash } from "node:crypto";
import { createAuraApp, effects, lights, material, primitives, scene } from "../../../packages/engine/src/public/index";
import { DeferredPipeline, deferredPipelineShaderSources, nativeDrawingSceneFromRenderItems, prepareNativeDrawing, type NativeDrawingScene } from "../../../packages/rendering/src/webgpu/DeferredPipeline";
import { VisibilityBufferPipeline } from "../../../packages/rendering/src/webgpu/VisibilityBufferPipeline";
import { admitNativeDeferredFeatures } from "../../../packages/rendering/src/renderer/NativeDeferredAdmission";
import { PRD04_MATERIAL_LOBES } from "../../../packages/rendering/src/materials/lobes";
import { A3D_PRD04_IRIDESCENCE_WGSL } from "../../../packages/rendering/src/shaders/physical-wgsl/iridescence.wgsl";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { rootDevice } from "./deferredMockDevice";

afterEach(() => vi.unstubAllGlobals());

type RendererProbe = { drawingPathDiagnostics: { requested: string; active: string; fallbackReason?: string }; transmissionDiagnostics(): readonly { targetActive: boolean; sourceCopied: boolean }[] };
const rendererOf = (app: unknown) => (app as Record<symbol, RendererProbe>)[Symbol.for("a3d.prd01.renderer")];

async function mount(subject: ReturnType<typeof primitives.box>, extra: { limits?: Record<string, number>; allowFallback?: boolean } = {}) {
  const fixture = rootDevice();
  if (extra.limits) (fixture.native as unknown as { limits: Record<string, number> }).limits = extra.limits;
  const render = vi.spyOn(DeferredPipeline.prototype, "render");
  const app = createAuraApp(fixture.canvas, {
    scene: scene().add(lights.directional({ intensity: 1 })).add(effects.antiAlias({ mode: "off" }))
      .add(primitives.box({ name: "plain" })).add(subject),
    renderer: { backend: "webgpu", drawingPath: { mode: "deferred", allowFallback: extra.allowFallback ?? false }, shaderFailures: "throw" },
    autoStart: false, resize: false, diagnostics: false, pixelRatio: 1, strict: false
  });
  await app.ready();
  fixture.labels.length = 0;
  await app.stepAsync(0);
  const scene0 = (render.mock.calls.at(-1)?.[0] as { scene: NativeDrawingScene } | undefined)?.scene;
  return { fixture, app, render, scene: scene0, dispose: () => { app.dispose(); render.mockRestore(); } };
}

describe("R187-530 diffuse roughness on the WebGPU deferred path", () => {
  it("keeps a translated material.pbr({ diffuseRoughness }) on the native deferred path with the packed value", async () => {
    // A translated object used to fall back ("custom per-item matrices"): the submitted float32 MVP differed from
    // the float64 recomputation in the last bits.
    const run = await mount(primitives.box({ name: "rough", position: [1.25, 0.5, -0.75], material: material.pbr({ diffuseRoughness: 0.6 }) }));
    try {
      expect(rendererOf(run.app).drawingPathDiagnostics).toMatchObject({ requested: "deferred", active: "deferred", triangles: 24 });
      const rough = run.scene!.materials.find((entry) => entry.diffuseRoughness !== undefined)!;
      expect(rough).toMatchObject({ shading: "physical", diffuseRoughness: 0.6 });
      const upload = new Float32Array(run.fixture.uploads.filter((entry) => entry.label === "aura-native-materials").at(-1)!.data.buffer);
      const index = run.scene!.materials.indexOf(rough);
      const packed = -upload[index * 8 + 3]!;
      expect(packed).toBeGreaterThan(0);
      expect((packed >>> 12) / 4095).toBeCloseTo(0.6, 3);
      expect(deferredPipelineShaderSources().probe).toContain("material.diffuseRoughness = clamp(e.a - 3.0, 0.0, 1.0)");
      expect(deferredPipelineShaderSources().probe).toContain("a3dPhysicalRoughDiffuse(n, v, l, material.diffuseRoughness");
    } finally { run.dispose(); }
  });
});

describe("R187-535 iridescence on the WebGPU deferred path", () => {
  it("carries factor, film IOR and thickness through a fourth G-buffer attachment", async () => {
    const run = await mount(primitives.box({ name: "film", position: [1, 0, 0], material: material.pbr({ iridescence: 0.8, iridescenceIOR: 1.4, iridescenceThicknessRange: [100, 520] }) }));
    try {
      expect(rendererOf(run.app).drawingPathDiagnostics).toMatchObject({ requested: "deferred", active: "deferred" });
      const film = run.scene!.materials.find((entry) => entry.iridescence)!;
      expect(film.iridescence).toEqual({ factor: 0.8, ior: expect.closeTo(1.4, 6), thickness: 520 });
      const index = run.scene!.materials.indexOf(film);
      const upload = new Float32Array(run.fixture.uploads.filter((entry) => entry.label === "aura-deferred-films").at(-1)!.data.buffer);
      expect(upload.length).toBe(run.scene!.materials.length * 4);
      expect(Array.from(upload.slice(index * 4, index * 4 + 4)).map((value) => Math.fround(value))).toEqual([Math.fround(0.8), Math.fround(1.4), 520, 0]);
      const other = 1 - index;
      expect(Array.from(upload.slice(other * 4, other * 4 + 4))).toEqual([0, 0, 0, 0]);
      expect(run.fixture.labels).toContain("aura-deferred-shared-depth-film-geometry");
      expect(run.fixture.labels).toContain("aura-deferred-probe-film-resolve");
      const geometryPass = run.fixture.passes.find((pass) => (pass.colorAttachments as unknown[] | undefined)?.length === 4);
      expect(geometryPass).toBeDefined();
      expect(run.fixture.bindGroups.some((group) => group.entries?.some((entry) => entry.binding === 9))).toBe(true);
    } finally { run.dispose(); }
  });

  it("reports a named forward fallback when the device cannot hold a 32-byte G-buffer", async () => {
    const run = await mount(primitives.box({ name: "film", position: [1, 0, 0], material: material.pbr({ iridescence: 1 }) }),
      { limits: { maxColorAttachments: 4, maxColorAttachmentBytesPerSample: 28 }, allowFallback: true });
    try {
      expect(rendererOf(run.app).drawingPathDiagnostics).toMatchObject({ requested: "deferred", active: "forward",
        fallbackReason: expect.stringMatching(/Iridescent deferred materials require 4 color attachments and 32 bytes per sample/) });
    } finally { run.dispose(); }
  });

  it("admits the factor-only lobe and keeps textured film on the forward renderer", () => {
    const lobe = PRD04_MATERIAL_LOBES.find((entry) => entry.id === "iridescence")!;
    expect(admitNativeDeferredFeatures({}, [], [{ lobe: "iridescence", maps: [], bits: { film: true } }], PRD04_MATERIAL_LOBES).reason).toBeUndefined();
    expect(admitNativeDeferredFeatures({}, [], [{ lobe: "iridescence", maps: ["iridescence"], bits: {} }], PRD04_MATERIAL_LOBES).reason)
      .toBe("material lobe iridescence requires the full forward renderer");
    expect(lobe.glTFExtension).toBe("KHR_materials_iridescence");
  });

  it("uses the production thin-film WGSL and the forward program's mixing", () => {
    const sources = deferredPipelineShaderSources();
    const production = A3D_PRD04_IRIDESCENCE_WGSL.split("fn a3dPrd04IridescenceInit")[0]!;
    for (const key of ["physical-film", "probe-film", "physical-film-msaa", "probe-film-msaa"]) {
      expect(sources[key]).toContain(production);
      expect(sources[key]).toContain("a3dDeferredFilmDirect(irFilm, n, view, l, frame.light.xyz, roughness)");
    }
    expect(sources["probe-film"]).toContain("ambient += a3dDeferredFilmProbe(irFilm");
    expect(sources["physical-film"]).not.toContain("a3dDeferredFilmProbe");
    expect(sources["probe-film-msaa"]).toContain("textureLoad(filmData, xy, i32(sampleIndex))");
    // Same equations as GeneratedPbrProgram: film F0 from the Schlick inverse, strength-weighted Fresnel swap.
    expect(sources["physical-film"]).toContain("film.f0 = clamp((film.fresnel - vec3f(grazing)) / (1.0 - grazing)");
    expect(sources["physical-film"]).toContain("let mixed = mix(fresnel, film.fresnel, film.strength)");
  });

  it("validates film data and refuses film on the visibility path instead of dropping it", () => {
    const base = { positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), triangleMaterials: new Uint32Array([0]) };
    const physical = { baseColor: [1, 1, 1, 1] as const, shading: "physical" as const, metallic: 0, roughness: 0.5 };
    expect(prepareNativeDrawing({ ...base, materials: [physical] }, undefined, true).films).toBeUndefined();
    expect(prepareNativeDrawing({ ...base, materials: [{ ...physical, iridescence: { factor: 0, ior: 1.3, thickness: 400 } }] }, undefined, true).films).toBeUndefined();
    expect(() => prepareNativeDrawing({ ...base, materials: [{ ...physical, iridescence: { factor: 2, ior: 1.3, thickness: 400 } }] }, undefined, true)).toThrow(/iridescence.factor/);
    expect(() => prepareNativeDrawing({ ...base, materials: [{ baseColor: [1, 1, 1, 1], iridescence: { factor: 1, ior: 1.3, thickness: 400 } }] }, undefined, true)).toThrow(/requires a physical material/);
    const scene = nativeDrawingSceneFromRenderItems([{ geometry: Geometry.litTriangle(), material: new PBRMaterial({ iridescenceFactor: 1, iridescenceIor: 1.5, iridescenceThicknessMaximum: 300 } as never) }], { physicalModel: "generated-metallic-roughness" });
    expect(scene.materials[0]!.iridescence).toEqual({ factor: 1, ior: 1.5, thickness: 300 });
    const device = { limits: {}, queue: { writeBuffer() {}, submit() {}, onSubmittedWorkDone: async () => {} }, createBuffer: () => ({ destroy() {} }), createTexture: () => ({ createView: () => ({}), destroy() {} }), createShaderModule: () => ({}), createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }), createBindGroup: () => ({}), createCommandEncoder: () => ({ beginRenderPass: () => ({}), finish: () => ({}) }) };
    const visibility = new VisibilityBufferPipeline(device, { outputFormat: "rgba16float" });
    const shared = { colorView: {}, depthAttachmentView: {}, depthSampleView: {}, colorFormat: "rgba16float", depthFormat: "depth32float", width: 1, height: 1, sampleCount: 1, loadOp: "clear" as const, clearColor: [0, 0, 0, 1] as const, depthClearValue: 1, stencilClearValue: 0, submit() {} };
    expect(() => visibility.render({ scene, viewProjection: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], surface: { view: shared.colorView, width: 1, height: 1 },
      deferredAttachments: shared, light: { direction: [0, 0, 1], color: [1, 1, 1], ambient: [0, 0, 0] }, physical: { cameraPosition: [0, 0, 3], probe: {} as never } })).toThrow(/Iridescent materials require the deferred or forward renderer/);
    visibility.dispose();
  });
});

describe("transmission frames on the WebGPU deferred path", () => {
  it("draws the opaque set natively, captures it, then draws the glass forward", async () => {
    const run = await mount(primitives.box({ name: "glass", position: [0, 0, 1], material: material.pbr({ transmission: 1 }) }));
    try {
      const renderer = rendererOf(run.app);
      expect(renderer.drawingPathDiagnostics).toMatchObject({ requested: "deferred", active: "deferred", triangles: 12 });
      // Only the opaque box reaches the native scene.
      expect(run.scene!.materials).toHaveLength(1);
      expect(renderer.transmissionDiagnostics()).toMatchObject([{ targetActive: true, sourceCopied: true }]);
      const labels = run.fixture.labels;
      const resolve = labels.indexOf("aura-deferred-probe-resolve");
      const copy = labels.indexOf("a3d-prd04-transmission-copy-pipeline");
      const glass = labels.findIndex((label, index) => index > copy && label.startsWith("a3d-program:"));
      expect(resolve).toBeGreaterThanOrEqual(0);
      expect(copy).toBeGreaterThan(resolve);
      expect(glass).toBeGreaterThan(copy);
    } finally { run.dispose(); }
  });

  it("keeps a renderOrder-interleaved transmission frame on the native path", async () => {
    const fixture = rootDevice();
    const app = createAuraApp(fixture.canvas, {
      scene: scene().add(lights.directional({ intensity: 1 })).add(effects.antiAlias({ mode: "off" }))
        .add(primitives.box({ name: "glass", renderOrder: 0, material: material.pbr({ transmission: 1 }) }))
        .add(primitives.box({ name: "early", renderOrder: -1, position: [-1, 0, 0] }))
        .add(primitives.box({ name: "late", renderOrder: 2, position: [1, 0, 0] })),
      renderer: { backend: "webgpu", drawingPath: { mode: "deferred", allowFallback: false }, shaderFailures: "throw" },
      autoStart: false, resize: false, diagnostics: false, pixelRatio: 1, strict: false
    });
    try {
      await app.ready(); fixture.labels.length = 0; await app.stepAsync(0);
      const path = rendererOf(app).drawingPathDiagnostics;
      expect(path).toMatchObject({ requested: "deferred", active: "deferred", triangles: 12 });
      expect(path).not.toHaveProperty("fallbackReason");
      // The early box draws natively; the glass and the late box draw after the capture, in render order.
      const copy = fixture.labels.indexOf("a3d-prd04-transmission-copy-pipeline");
      expect(fixture.labels.indexOf("aura-deferred-probe-resolve")).toBeLessThan(copy);
      expect(fixture.labels.slice(copy).filter((label) => label.startsWith("a3d-program:")).length).toBeGreaterThanOrEqual(1);
    } finally { app.dispose(); }
  });
});

describe("deferred frames without these features are unchanged", () => {
  it("keeps the shipped WGSL byte-identical and allocates no film resources", async () => {
    const sources = deferredPipelineShaderSources();
    // The shared physical-lighting WGSL (PHYSICAL_LIGHTING_WGSL) changes with the diffuse model (EON since the
    // materials lane); hash the pipeline's own code around it (less the Kulla-Conty
    // switch line), which the film work must leave untouched.
    const sha = (text: string) => createHash("sha256").update(text.replace(PHYSICAL_LIGHTING_WGSL, "/*PHYSICAL_LIGHTING_WGSL*/")
      .replace(/ {2}if \(frame\.camera\.w > 0\.5\) \{ let averageDfg[^\n]*\n/, "")).digest("hex");
    // Hashes of the 716c0bd969 pipeline code: the non-film variants must not move.
    expect(sha(sources.physical!)).toBe("3e5741b6485e867294d930edde9dd90af7138f7a16a687ab913ed8af56e16f68");
    expect(sha(sources.probe!)).toBe("0649ff83e69bb5688fc4b528f275e19c90f9be6626469e04dce0a81251b4842d");
    expect(sha(sources["physical-msaa"]!)).toBe("dd7c91edab72574f0bc04553fabc1b07584dba3782c0c1ca482a224bb699fb77");
    expect(sha(sources["probe-msaa"]!)).toBe("f0d997f9dd43ca4893b510961f22eb2cbf1a44e44c5126d8be316875867c2159");
    expect(sha(sources.geometry!)).toBe("7643d4367f8e72aac21f0259b72af0e16577350d211ce5faa5c763da8fd68927");
    const run = await mount(primitives.box({ name: "second", position: [1, 0, 0], material: material.pbr({ roughness: 0.3, metallic: 0.5 }) }));
    try {
      expect(rendererOf(run.app).drawingPathDiagnostics).toMatchObject({ active: "deferred" });
      expect(run.fixture.uploads.some((entry) => entry.label === "aura-deferred-films")).toBe(false);
      expect(run.fixture.labels.filter((label) => label.startsWith("aura-deferred"))).toEqual(["aura-deferred-shared-depth-geometry", "aura-deferred-probe-resolve"]);
      expect(run.fixture.passes.some((pass) => (pass.colorAttachments as unknown[] | undefined)?.length === 4)).toBe(false);
      const materials = new Float32Array(run.fixture.uploads.filter((entry) => entry.label === "aura-native-materials").at(-1)!.data.buffer);
      expect(materials.length).toBe(16);
      // Per material: base rgb, metallic, emissive rgb, 3 + roughness (the pre-extension layout).
      const second = run.scene!.materials.findIndex((entry) => entry.metallic === 0.5);
      expect(Array.from(materials.slice(second * 8, second * 8 + 8))).toEqual(
        [...run.scene!.materials[second]!.baseColor.slice(0, 3), 0.5, 0, 0, 0, 3.3].map((value) => Math.fround(value)));
    } finally { run.dispose(); }
  });

  it("every deferred WGSL variant validates with naga", () => {
    const probe = spawnSync("naga", ["--version"], { encoding: "utf8" });
    if (probe.error || probe.status !== 0) return; // naga absent on this machine
    const dir = mkdtempSync(join(tmpdir(), "a3d-deferred-wgsl-"));
    try {
      for (const [name, source] of Object.entries(deferredPipelineShaderSources())) {
        const file = join(dir, `${name}.wgsl`);
        writeFileSync(file, source);
        const result = spawnSync("naga", [file], { encoding: "utf8" });
        expect(result.status, `${name}: ${result.stderr}`).toBe(0);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("hybrid native frames", () => {
  it.each([
    ["clearcoat", { clearcoat: 1, clearcoatRoughness: 0.05 }],
    ["sheen", { sheen: 1, sheenColor: "#ff2020" }],
    ["specular / ior", { ior: 2.2 }],
    ["anisotropy", { anisotropy: 0.8 }],
    ["diffuse transmission", { diffuseTransmission: 0.5 }]
  ] as const)("draws a %s item forward into the native attachments and stays active:deferred", async (_name, options) => {
    const run = await mount(primitives.box({ name: "lobe", position: [1, 0, 0], material: material.pbr(options as never) }));
    try {
      const path = rendererOf(run.app).drawingPathDiagnostics as Record<string, unknown>;
      expect(path).toMatchObject({ requested: "deferred", active: "deferred", triangles: 12, hybridForwardItems: 1 });
      expect(path).not.toHaveProperty("fallbackReason");
      expect(run.scene!.materials).toHaveLength(1);
      const labels = run.fixture.labels;
      const resolve = labels.indexOf("aura-deferred-probe-resolve");
      expect(resolve).toBeGreaterThanOrEqual(0);
      const program = labels.findIndex((label, index) => index > resolve && label.startsWith("a3d-program:"));
      expect(program).toBeGreaterThan(resolve);
      expect(labels.indexOf("webgpu-tone-pipeline")).toBeGreaterThan(program);
    } finally { run.dispose(); }
  });

  it("keeps a TAA scene on the native path with renderer-owned motion first", async () => {
    const fixture = rootDevice();
    const render = vi.spyOn(DeferredPipeline.prototype, "render");
    const app = createAuraApp(fixture.canvas, {
      scene: scene().add(lights.directional({ intensity: 1 })).add(primitives.box({ name: "a" })),
      effects: { antiAlias: "taa" },
      renderer: { backend: "webgpu", drawingPath: { mode: "deferred", allowFallback: false }, shaderFailures: "throw" },
      autoStart: false, resize: false, diagnostics: false, pixelRatio: 1, strict: false
    });
    try {
      await app.ready();
      const jitter: number[][] = [];
      for (let frame = 0; frame < 3; frame++) {
        fixture.labels.length = 0;
        await app.stepAsync(1 / 60);
        jitter.push(Array.from((render.mock.calls.at(-1)![0] as { viewProjection: ArrayLike<number> }).viewProjection).slice(8, 10));
      }
      expect(rendererOf(app).drawingPathDiagnostics).toMatchObject({ requested: "deferred", active: "deferred" });
      const labels = fixture.labels;
      expect(labels.lastIndexOf("renderer-object-motion-pipeline")).toBeLessThan(labels.indexOf("aura-deferred-shared-depth-geometry"));
      expect(labels.indexOf("webgpu-taa-v2-resolve-pipeline")).toBeGreaterThan(labels.indexOf("aura-deferred-probe-resolve"));
      // The native raster carries the TAA sub-pixel jitter: successive frames project differently.
      expect(new Set(jitter.map((value) => value.join(","))).size).toBe(3);
    } finally { app.dispose(); render.mockRestore(); }
  });

  it("routes value splat and volume lists with HDR post to the native opaque pass", () => {
    type Selector = { selectDrawingPath(input: unknown, camera: undefined, views: undefined): { deferredInFrame?: boolean; diagnostics: { active: string; fallbackReason?: string } } };
    const make = async () => {
      const fixture = rootDevice();
      const app = createAuraApp(fixture.canvas, { scene: scene().add(primitives.box()), renderer: { backend: "webgpu", drawingPath: { mode: "deferred", allowFallback: false }, shaderFailures: "throw" }, autoStart: false, resize: false, diagnostics: false, pixelRatio: 1, strict: false });
      await app.ready();
      return { app, renderer: rendererOf(app) as unknown as Selector };
    };
    return make().then(({ app, renderer }) => {
      try {
        for (const key of ["gaussianSplats", "scalarVolumes"]) {
          const selected = renderer.selectDrawingPath({ renderItems: [], postprocess: { targetFormat: "rgba16f" }, [key]: [{}] }, undefined, undefined);
          expect(selected.deferredInFrame, key).toBe(true);
        }
        // The root app's core output keeps a post-less source on the HDR graph as well.
        expect(renderer.selectDrawingPath({ renderItems: [], gaussianSplats: [{}] }, undefined, undefined).deferredInFrame).toBe(true);
      } finally { app.dispose(); }
    });
  });
});
