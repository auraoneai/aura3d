/**
 * Gap row 15: "the textures of these extensions were not rendered". A loaded glTF sphere sets every texture of
 * KHR_materials_clearcoat, _sheen, _specular, _iridescence, _anisotropy, _transmission, _volume and
 * _diffuse_transmission (odd slots on TEXCOORD_1), rigid and skinned. Mounted through `createAuraApp` on a recording
 * WebGPU device and a recording WebGL2 context, the lit program the sphere draws with must sample every one of those
 * textures (WGSL `textureSample*`, GLSL `texture*` after the preprocessor removes disabled branches), the WGSL must
 * validate with naga and the GLSL must compile with glslangValidator. The fake WebGL2 context reports 16 fragment
 * texture units, as Chrome on Apple GPUs does, so a program that needs more fails here as it would there.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOBE_TEXTURE_SLOTS, lobeTextureSphere } from "./support/lobeTextureSphere";
import { materialsRootDevice } from "./support/rootDevice";
import { fakeGlCanvas, preprocess } from "./support/fakeGlApp";
import { splitLinkedProgram, validateGlsl, validateWgsl } from "./support/shaderValidate";

afterEach(() => vi.unstubAllGlobals());

const GROUPS = [
  ["KHR_materials_clearcoat", "KHR_materials_sheen", "KHR_materials_specular"],
  ["KHR_materials_iridescence", "KHR_materials_anisotropy"],
  ["KHR_materials_transmission", "KHR_materials_volume"],
  ["KHR_materials_diffuse_transmission"]
] as const;
/** glTF texture property -> the shader resource the renderer samples it through. */
const UNIFORM: Readonly<Record<string, string>> = {
  clearcoatTexture: "u_clearcoatTexture", clearcoatRoughnessTexture: "u_clearcoatRoughnessTexture", clearcoatNormalTexture: "u_clearcoatNormalTexture",
  sheenColorTexture: "u_sheenColorTexture", sheenRoughnessTexture: "u_sheenRoughnessTexture",
  iridescenceTexture: "u_iridescenceTexture", iridescenceThicknessTexture: "u_iridescenceThicknessTexture",
  anisotropyTexture: "u_anisotropyTexture", specularTexture: "u_specularTexture", specularColorTexture: "u_specularColorTexture",
  transmissionTexture: "u_transmissionTexture", thicknessTexture: "u_volumeThicknessTexture",
  diffuseTransmissionTexture: "u_diffuseTransmissionTexture", diffuseTransmissionColorTexture: "u_diffuseTransmissionColorTexture"
};
const slotsOf = (group: readonly string[]) => group.flatMap((name) => Object.keys(LOBE_TEXTURE_SLOTS[name]!).map((property) => ({ property, uniform: UNIFORM[property]! })));

async function mount(backend: "webgpu" | "webgl2", group: readonly string[], skinned: boolean) {
  const recorder = backend === "webgpu" ? materialsRootDevice() : fakeGlCanvas();
  const { camera, createAuraApp, lights, model, scene } = await import("../../../packages/engine/src/public/index");
  const url = `data:model/gltf+json;base64,${lobeTextureSphere(group, { skinned }).toString("base64")}`;
  const app = createAuraApp(recorder.canvas, {
    scene: scene().camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0] }))
      .add(lights.directional({ position: [2, 3, 4], target: [0, 0, 0], intensity: 2 }))
      .add(model(model.unverifiedUrl(url, { format: "gltf" }), { name: "sphere", scaleMode: "world" })),
    renderer: { backend, allowFallback: false },
    autoStart: false, resize: false, diagnostics: false, pixelRatio: 1, strict: true
  });
  await app.ready();
  for (let frame = 0; frame < 4; frame += 1) await app.stepAsync(1 / 60);
  return { app, recorder };
}

describe.each(["webgpu", "webgl2"] as const)("every physical-extension texture is sampled on %s", (backend) => {
  for (const skinned of [false, true]) for (const group of GROUPS) {
    it(`${skinned ? "skinned" : "rigid"}: ${group.join(" + ")}`, { timeout: 120_000 }, async () => {
      const { app, recorder } = await mount(backend, group, skinned);
      try {
        expect((app.diagnostics() as { errors?: readonly unknown[] }).errors ?? []).toEqual([]);
        const slots = slotsOf(group);
        if (backend === "webgpu") {
          const modules = (recorder as ReturnType<typeof materialsRootDevice>).modules;
          const program = modules.filter((code) => slots.some(({ uniform }) => code.includes(uniform))).sort((a, b) => b.length - a.length)[0];
          expect(program, "lit WGSL program").toBeDefined();
          for (const { property, uniform } of slots) {
            expect(program, `${property} sampled`).toMatch(new RegExp(`textureSample\\w*\\(\\s*${uniform}(?:Texture)?\\b`));
          }
          const validation = validateWgsl(program!);
          expect(validation.ok, validation.ok ? "" : validation.log).toBe(true);
        } else {
          const sources = (recorder as ReturnType<typeof fakeGlCanvas>).programSources;
          const program = sources.filter((source) => slots.some(({ uniform }) => source.includes(uniform))).sort((a, b) => b.length - a.length)[0];
          expect(program, "lit GLSL program").toBeDefined();
          const { vertex, fragment } = splitLinkedProgram(program!);
          const active = preprocess(fragment, "frag");
          for (const { property, uniform } of slots) {
            expect(active, `${property} sampled`).toMatch(new RegExp(`\\btexture\\w*\\s*\\(\\s*${uniform}\\b`));
          }
          const validation = validateGlsl(vertex, fragment);
          expect(validation.ok, validation.ok ? "" : validation.log).toBe(true);
        }
      } finally { app.dispose(); }
    });
  }
});

/** `material.pbr` map option -> the shader resource it binds. */
const PBR_MAPS: Readonly<Record<string, string>> = {
  clearcoatMap: "u_clearcoatTexture", clearcoatRoughnessMap: "u_clearcoatRoughnessTexture", clearcoatNormalMap: "u_clearcoatNormalTexture",
  sheenColorMap: "u_sheenColorTexture", sheenRoughnessMap: "u_sheenRoughnessTexture", iridescenceMap: "u_iridescenceTexture",
  iridescenceThicknessMap: "u_iridescenceThicknessTexture", anisotropyMap: "u_anisotropyTexture", specularIntensityMap: "u_specularTexture",
  specularColorMap: "u_specularColorTexture", transmissionMap: "u_transmissionTexture", thicknessMap: "u_volumeThicknessTexture",
  diffuseRoughnessMap: "u_diffuseRoughnessTexture"
};
const PBR_GROUPS = [
  ["clearcoatMap", "clearcoatRoughnessMap", "clearcoatNormalMap", "sheenColorMap", "sheenRoughnessMap"],
  ["iridescenceMap", "iridescenceThicknessMap", "anisotropyMap"],
  ["specularIntensityMap", "specularColorMap", "diffuseRoughnessMap"],
  ["transmissionMap", "thicknessMap"]
] as const;

describe.each(["webgpu", "webgl2"] as const)("every material.pbr lobe map is sampled on %s", (backend) => {
  for (const group of PBR_GROUPS) {
    it(group.join(" + "), { timeout: 120_000 }, async () => {
      const recorder = backend === "webgpu" ? materialsRootDevice() : fakeGlCanvas();
      const { camera, createAuraApp, lights, material, primitives, scene, texture } = await import("../../../packages/engine/src/public/index");
      const map = () => texture.data({ width: 2, height: 2, data: new Uint8Array(16).fill(200) });
      const spec = material.pbr({
        color: "#888888", roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.2, sheen: 1, sheenColor: "#ff8080", iridescence: 1,
        anisotropy: 0.7, specularIntensity: 1, specularColor: "#ffffff", diffuseRoughness: 0.5,
        ...(group.includes("transmissionMap" as never) ? { transmission: 1, thickness: 0.5 } : {}),
        ...Object.fromEntries(group.map((key) => [key, map()]))
      });
      const app = createAuraApp(recorder.canvas, {
        scene: scene().camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0] }))
          .add(lights.directional({ position: [2, 3, 4], target: [0, 0, 0], intensity: 2 }))
          .add(primitives.sphere({ name: "sphere", material: spec })),
        renderer: { backend, allowFallback: false },
        autoStart: false, resize: false, diagnostics: false, pixelRatio: 1, strict: true
      });
      try {
        await app.ready();
        for (let frame = 0; frame < 4; frame += 1) await app.stepAsync(1 / 60);
        expect((app.diagnostics() as { errors?: readonly unknown[] }).errors ?? []).toEqual([]);
        const sources = backend === "webgpu" ? (recorder as ReturnType<typeof materialsRootDevice>).modules : (recorder as ReturnType<typeof fakeGlCanvas>).programSources;
        const program = sources.filter((source) => group.some((key) => source.includes(PBR_MAPS[key]!))).sort((a, b) => b.length - a.length)[0];
        expect(program, "lit program").toBeDefined();
        const text = backend === "webgpu" ? program! : preprocess(splitLinkedProgram(program!).fragment, "frag");
        for (const key of group) {
          const pattern = backend === "webgpu" ? new RegExp(`textureSample\\w*\\(\\s*${PBR_MAPS[key]}(?:Texture)?\\b`) : new RegExp(`\\btexture\\w*\\s*\\(\\s*${PBR_MAPS[key]}\\b`);
          expect(text, `${key} sampled`).toMatch(pattern);
        }
      } finally { app.dispose(); }
    });
  }
});
