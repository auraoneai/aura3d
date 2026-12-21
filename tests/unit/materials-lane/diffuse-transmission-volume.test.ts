/**
 * KHR_materials_diffuse_transmission combined with KHR_materials_volume (previously refused on both backends with
 * GENERATED_DIFFUSE_TRANSMISSION_SOURCE_UNSUPPORTED): the diffusely transmitted light is attenuated by Beer-Lambert over
 * the volume thickness scaled by the node transform, with or without specular transmission, textured or not, rigid and
 * instanced. Both programs validate (glslangValidator / naga) and carry the attenuation.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { lobeTextureSphere } from "./support/lobeTextureSphere";
import { materialsRootDevice } from "./support/rootDevice";
import { fakeGlCanvas, preprocess } from "./support/fakeGlApp";
import { splitLinkedProgram, validateGlsl, validateWgsl } from "./support/shaderValidate";

afterEach(() => vi.unstubAllGlobals());

const SETS = [
  ["KHR_materials_diffuse_transmission", "KHR_materials_volume"],
  ["KHR_materials_diffuse_transmission", "KHR_materials_volume", "KHR_materials_transmission"]
] as const;

describe.each(["webgpu", "webgl2"] as const)("diffuse transmission into a volume on %s", (backend) => {
  for (const set of SETS) it(set.join(" + "), { timeout: 120_000 }, async () => {
    const recorder = backend === "webgpu" ? materialsRootDevice() : fakeGlCanvas();
    const { camera, createAuraApp, lights, model, scene } = await import("../../../packages/engine/src/public/index");
    const url = `data:model/gltf+json;base64,${lobeTextureSphere(set).toString("base64")}`;
    const app = createAuraApp(recorder.canvas, {
      scene: scene().camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0] }))
        .add(lights.directional({ position: [0, 0, -4], target: [0, 0, 0], intensity: 2 }))
        .add(model(model.unverifiedUrl(url, { format: "gltf" }), { name: "sphere", scaleMode: "world" })),
      renderer: { backend, allowFallback: false }, autoStart: false, resize: false, diagnostics: false, pixelRatio: 1, strict: true
    });
    try {
      await app.ready();
      for (let frame = 0; frame < 3; frame += 1) await app.stepAsync(1 / 60);
      expect((app.diagnostics() as { errors?: readonly unknown[] }).errors ?? []).toEqual([]);
      if (backend === "webgpu") {
        const program = (recorder as ReturnType<typeof materialsRootDevice>).modules.filter((code) => code.includes("generatedDiffuseVolumeAttenuation")).sort((a, b) => b.length - a.length)[0];
        expect(program, "diffuse-volume WGSL").toBeDefined();
        expect(program).toMatch(/diffuseTransmissionColor \*= generatedDiffuseVolumeAttenuation\(diffuseVolumeThickness\)/);
        expect(program).toMatch(/textureSample\w*\(u_volumeThicknessTextureTexture/);
        const validation = validateWgsl(program!);
        expect(validation.ok, validation.ok ? "" : validation.log).toBe(true);
      } else {
        const sources = (recorder as ReturnType<typeof fakeGlCanvas>).programSources;
        const program = sources.filter((source) => source.includes("a3dDtThickness")).sort((a, b) => b.length - a.length)[0];
        expect(program, "diffuse-volume GLSL").toBeDefined();
        const { vertex, fragment } = splitLinkedProgram(program!);
        const active = preprocess(fragment, "frag");
        expect(active).toMatch(/a3dDiffuseTransmissionColor \*= a3dVolumeAttenuation\(a3dDtThickness, u_volumeAttenuationColor, u_volumeAttenuationDistance\)/);
        expect(active).toMatch(/texture\w*\s*\(\s*u_volumeThicknessTexture/);
        const validation = validateGlsl(vertex, fragment);
        expect(validation.ok, validation.ok ? "" : validation.log).toBe(true);
      }
    } finally { app.dispose(); }
  });
});
