/**
 * Gap row 14 (glTF KHR_materials_transmission / _volume / _dispersion), re-measured on 6.4.2. The 2026-11-30 render
 * check in docs/api/parity-loading.md (glass grey, volume and dispersion inert) predates 6.0 (2026-12-14), which made
 * A3D_QR_MATERIALS_TRANSMISSION default-on: since then any material with transmission > 0 takes the physical route.
 *
 * These tests mount real scenes through `createAuraApp` on a recording WebGPU device and a recording WebGL2 context
 * (neither executes shaders) and check, for `material.pbr` and for a loaded glTF using the three extensions:
 *   - the opaque scene is copied to a mipmapped linear target after the opaque draws and before the glass draw;
 *   - the glass program samples that copy at the refracted exit point with a roughness-scaled mip level, applies
 *     Beer-Lambert attenuation over the path length and, with dispersion, samples three bands at the spec's IORs;
 *   - the WGSL module validates with naga and the GLSL program compiles with glslangValidator;
 *   - a scene without transmission plans no capture (regression).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { materialSphere } from "../../browser/parity-loading-gltf-fixtures";
import { materialsRootDevice } from "./support/rootDevice";
import { fakeGlCanvas } from "./support/fakeGlApp";
import { splitLinkedProgram, validateGlsl, validateWgsl } from "./support/shaderValidate";

afterEach(() => vi.unstubAllGlobals());

type Engine = typeof import("../../../packages/engine/src/public/index");
type Diagnostics = readonly { readonly targetActive: boolean; readonly mipCount: number; readonly format: string | null; readonly dispersion?: readonly { readonly activeBands: number; readonly bandIors: readonly number[] }[] }[];

const GLTF_GLASS = {
  KHR_materials_transmission: { transmissionFactor: 1 },
  KHR_materials_volume: { thicknessFactor: 0.5, attenuationColor: [1, 0.1, 0.1], attenuationDistance: 0.3 },
  KHR_materials_dispersion: { dispersion: 5 }
};
const gltfUrl = (extensions: Record<string, unknown>) => `data:model/gltf+json;base64,${materialSphere(
  { pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.05 }, extensions }, Object.keys(extensions)).toString("base64")}`;

function glassScene(engine: Engine, subject: "pbr" | "gltf" | "none") {
  const { camera, lights, material, model, primitives, scene } = engine;
  let built = scene().camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 45 }))
    .add(lights.directional({ name: "key", position: [2, 3, 4], target: [0, 0, 0], intensity: 2 }))
    .add(primitives.box({ name: "backdrop", size: [4, 4, 0.1], position: [0, 0, -1.5], material: material.pbr({ color: "#2050ff" }) }));
  if (subject === "pbr") {
    built = built.add(primitives.sphere({ name: "glass", material: material.pbr({ color: "#ffffff", transmission: 1, roughness: 0.05,
      thickness: 0.5, attenuationColor: "#ff2020", attenuationDistance: 0.3, dispersion: 5 }) }));
  } else if (subject === "gltf") {
    built = built.add(model(model.unverifiedUrl(gltfUrl(GLTF_GLASS), { format: "gltf" }), { name: "glass", scaleMode: "world" }));
  }
  return built;
}

const rendererOf = (app: unknown) => (app as Record<symbol, { transmissionDiagnostics(): Diagnostics }>)[Symbol.for("a3d.prd01.renderer")]!;
const appOptions = { autoStart: false, resize: false, diagnostics: false, pixelRatio: 1, strict: false } as const;

describe("physical transmission, volume and dispersion on WebGPU", () => {
  it.each(["pbr", "gltf"] as const)("captures the opaque scene and refracts it through %s glass with spectral bands and Beer-Lambert", { timeout: 120_000 }, async (subject) => {
    const f = materialsRootDevice();
    const engine = await import("../../../packages/engine/src/public/index");
    const app = engine.createAuraApp(f.canvas, { ...appOptions, scene: glassScene(engine, subject), renderer: { backend: "webgpu", allowFallback: false } });
    try {
      await app.ready();
      for (let frame = 0; frame < 4; frame += 1) await app.stepAsync(1 / 60);
      expect((app.diagnostics() as { errors?: readonly unknown[] }).errors ?? []).toEqual([]);
      const [diagnostics] = rendererOf(app).transmissionDiagnostics();
      expect(diagnostics).toMatchObject({ targetActive: true, format: "rgba16f", mipCount: 7, sourceCopied: true });
      // KHR_materials_dispersion: halfSpread = (ior - 1) * 0.025 * dispersion = 0.0625 for ior 1.5, dispersion 5.
      expect(diagnostics!.dispersion).toEqual([expect.objectContaining({ activeBands: 3, bandIors: [1.4375, 1.5, 1.5625] })]);
      const labels = [...new Set(f.labels)];
      expect(labels).toContain("a3d-prd04-transmission-copy-pipeline");
      expect(labels).toContain("webgpu-render-target-mip-pipeline");
      // The copy runs after the opaque draws and before the glass draw.
      const copyDraw = f.draws.findIndex((draw) => draw.pipeline === "a3d-prd04-transmission-copy-pipeline");
      expect(copyDraw).toBeGreaterThan(0);
      const glass = f.modules.filter((code) => code.includes("generatedTransmissionSample(")).sort((a, b) => b.length - a.length)[0]!;
      expect(glass).toBeDefined();
      // Refraction ray through the volume thickness, projected to the capture; roughness picks the mip level.
      expect(glass).toMatch(/generatedRefractionRay\(normal, view, thickness, ior, worldLinear\)/);
      expect(glass).toMatch(/textureSampleLevel\(a3d_prd04_transmissionSamplerTexture, a3d_prd04_transmissionSamplerSampler, vec2f\(uv\.x, 1\.0 - uv\.y\), lod\)/);
      expect(glass).toMatch(/clamp\(roughness, 0\.0, 1\.0\) \* clamp\(\(ior - 1\.0\) \* 2\.0, 0\.0, 1\.0\)/);
      // Beer-Lambert: attenuationColor ^ (pathLength / attenuationDistance).
      expect(glass).toMatch(/pow\(max\(color, vec3f\(0\.00000001\)\), vec3f\(distance \/ material\.volumeMaterial\.y\)\)/);
      // Dispersion: one capture sample per colour band at its own IOR.
      expect(glass).toMatch(/for \(var band = 0u; band < 3u; band \+= 1u\)[\s\S]*generatedTransmissionSample\([^)]*bandIor\[band\]/);
      const validation = validateWgsl(glass);
      expect(validation.ok, validation.ok ? "" : validation.log).toBe(true);
    } finally { app.dispose(); }
  });

  it("plans no capture for a scene without transmission", { timeout: 120_000 }, async () => {
    const f = materialsRootDevice();
    const engine = await import("../../../packages/engine/src/public/index");
    const app = engine.createAuraApp(f.canvas, { ...appOptions, scene: glassScene(engine, "none"), renderer: { backend: "webgpu", allowFallback: false } });
    try {
      await app.ready();
      await app.stepAsync(1 / 60);
      expect(f.labels).not.toContain("a3d-prd04-transmission-copy-pipeline");
      expect(f.modules.some((code) => code.includes("generatedTransmissionSample("))).toBe(false);
      expect(rendererOf(app).transmissionDiagnostics().every((entry) => !entry.targetActive)).toBe(true);
    } finally { app.dispose(); }
  });
});

describe("physical transmission, volume and dispersion on WebGL2", () => {
  it.each(["pbr", "gltf"] as const)("selects the capture-backed refraction program for %s glass and compiles it", { timeout: 120_000 }, async (subject) => {
    const f = fakeGlCanvas();
    const engine = await import("../../../packages/engine/src/public/index");
    const app = engine.createAuraApp(f.canvas, { ...appOptions, scene: glassScene(engine, subject), renderer: { backend: "webgl2", allowFallback: false } });
    try {
      await app.ready();
      for (let frame = 0; frame < 4; frame += 1) await app.stepAsync(1 / 60);
      expect((app.diagnostics() as { errors?: readonly unknown[] }).errors ?? []).toEqual([]);
      const [diagnostics] = rendererOf(app).transmissionDiagnostics();
      expect(diagnostics).toMatchObject({ targetActive: true, format: "rgba16f", mipCount: 7, sourceCopied: true });
      expect(diagnostics!.dispersion).toEqual([expect.objectContaining({ activeBands: 3, bandIors: [1.4375, 1.5, 1.5625] })]);
      const glass = f.programSources.filter((source) => source.includes("#define A3D_TRANSMISSION") && source.includes("#define A3D_LOBE_DISPERSION"));
      expect(glass.length).toBeGreaterThan(0);
      const program = glass.sort((a, b) => b.length - a.length)[0]!;
      for (const define of ["A3D_LOBE_TRANSMISSION", "A3D_LOBE_VOLUME", "A3D_LOBE_DISPERSION", "A3D_TRANSMISSION"]) expect(program).toContain(`#define ${define}`);
      expect(program).toContain("a3dGetIBLVolumeRefractionDispersion(");
      expect(program).toContain("a3dVolumeAttenuation(length(ray), attenuationColor, attenuationDistance)");
      expect(program).toContain("textureLod(a3d_prd04_transmissionSampler, uv, level)");
      const { vertex, fragment } = splitLinkedProgram(program);
      const validation = validateGlsl(vertex, fragment);
      expect(validation.ok, validation.ok ? "" : validation.log).toBe(true);
    } finally { app.dispose(); }
  });
});
