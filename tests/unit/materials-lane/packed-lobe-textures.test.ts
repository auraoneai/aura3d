/**
 * A glTF material whose extension textures all reference one packed image (every lobe at once: clearcoat, sheen,
 * specular, iridescence, anisotropy, transmission, volume, diffuse transmission). Each slot samples it with its own
 * UV transform and channel, through a shared sampler. The loader decodes the image once per colour space (sRGB for
 * the colour slots, linear for the data slots), so the programs declare exactly two lobe samplers for 14 slots and
 * fit WebGL2's 16 fragment texture units (previously "exceed the supported 16-sampler variant budget").
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { lobeTextureSphere } from "./support/lobeTextureSphere";
import { materialsRootDevice } from "./support/rootDevice";
import { fakeGlCanvas, preprocess } from "./support/fakeGlApp";
import { splitLinkedProgram, validateGlsl, validateWgsl } from "./support/shaderValidate";

afterEach(() => vi.unstubAllGlobals());

const ALL = ["KHR_materials_clearcoat", "KHR_materials_sheen", "KHR_materials_specular", "KHR_materials_iridescence", "KHR_materials_anisotropy",
  "KHR_materials_transmission", "KHR_materials_volume", "KHR_materials_diffuse_transmission"] as const;
const SLOTS = ["clearcoat", "clearcoatRoughness", "clearcoatNormal", "sheenColor", "sheenRoughness", "specular", "specularColor", "iridescence",
  "iridescenceThickness", "anisotropy", "transmission", "volumeThickness", "diffuseTransmission", "diffuseTransmissionColor"] as const;

describe.each(["webgpu", "webgl2"] as const)("packed extension textures on %s", (backend) => {
  it("every lobe reads the one packed image through a shared sampler", { timeout: 120_000 }, async () => {
    const recorder = backend === "webgpu" ? materialsRootDevice() : fakeGlCanvas();
    const { camera, createAuraApp, lights, model, scene } = await import("../../../packages/engine/src/public/index");
    const url = `data:model/gltf+json;base64,${lobeTextureSphere(ALL, { packed: true }).toString("base64")}`;
    const app = createAuraApp(recorder.canvas, {
      scene: scene().camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0] }))
        .add(lights.directional({ position: [2, 3, 4], target: [0, 0, 0], intensity: 2 }))
        .add(model(model.unverifiedUrl(url, { format: "gltf" }), { name: "sphere", scaleMode: "world" })),
      renderer: { backend, allowFallback: false }, autoStart: false, resize: false, diagnostics: false, pixelRatio: 1, strict: true
    });
    try {
      await app.ready();
      for (let frame = 0; frame < 3; frame += 1) await app.stepAsync(1 / 60);
      expect((app.diagnostics() as { errors?: readonly unknown[] }).errors ?? []).toEqual([]);
      if (backend === "webgpu") {
        const program = (recorder as ReturnType<typeof materialsRootDevice>).modules.filter((code) => code.includes("generatedTransmissionSample") || code.includes("coatSample")).sort((a, b) => b.length - a.length)[0]!;
        const declared = [...program.matchAll(/var (u_\w+TextureTexture): texture_2d/g)].map((match) => match[1]!).filter((name) => SLOTS.some((slot) => name === `u_${slot}TextureTexture`));
        expect(declared).toHaveLength(2);
        // Every slot still samples (through an owner's binding), with its own transform.
        const samples = declared.reduce((sum, name) => sum + [...program.matchAll(new RegExp(`textureSample\\w*\\(${name}, `, "g"))].length, 0);
        expect(samples).toBeGreaterThanOrEqual(SLOTS.length);
        const validation = validateWgsl(program);
        expect(validation.ok, validation.ok ? "" : validation.log).toBe(true);
      } else {
        const sources = (recorder as ReturnType<typeof fakeGlCanvas>).programSources;
        const program = sources.filter((source) => source.includes("u_clearcoatTexture")).sort((a, b) => b.length - a.length)[0]!;
        const { vertex, fragment } = splitLinkedProgram(program);
        const active = preprocess(fragment, "frag");
        const declared = [...active.matchAll(/uniform\s+(?:highp\s+|mediump\s+|lowp\s+)?sampler2D\s+(u_\w+Texture)\s*;/g)].map((m) => m[1]!).filter((name) => SLOTS.some((slot) => name === `u_${slot}Texture`));
        expect(declared).toHaveLength(2);
        const samples = declared.reduce((sum, name) => sum + [...active.matchAll(new RegExp(`\\btexture\\s*\\(\\s*${name}\\b`, "g"))].length, 0);
        expect(samples).toBeGreaterThanOrEqual(SLOTS.length);
        const validation = validateGlsl(vertex, fragment);
        expect(validation.ok, validation.ok ? "" : validation.log).toBe(true);
      }
    } finally { app.dispose(); }
  });
});
