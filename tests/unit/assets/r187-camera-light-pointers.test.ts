import { describe, expect, it, vi } from "vitest";
import { TexturedPBRMaterial, Texture } from "@aura3d/rendering";
import { OrthographicCamera, PerspectiveCamera, identityMat4 } from "@aura3d/scene";
import { GLTFLoader, gltfRuntimeMaterialKey } from "../../../packages/assets/src/GLTFLoader";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { sceneFromGLTFAsset } from "../../../packages/assets/src/exporters/ExportContext";
import { createGLTFSceneAnimationRuntime } from "../../../packages/assets/src/GLTFAnimationRuntime";
import { bindMaterialLobeUniforms } from "../../../packages/rendering/src/materials/PhysicalFeatures";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { GENERATED_PBR_MATERIAL_OFFSETS, packGeneratedPbrMaterialUniforms } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { collectEmbeddedModelLights, composeEmbeddedLights } from "../../../packages/engine/src/agent-api/compiler/modelEmbeddedLights";
import { createGLBActorAnimationMaterialResolver } from "../../../packages/engine/src/production-runtime/actor/TypedGLBActorAnimation";

const fixture = async () => {
  const data = new Float32Array([0, 2, 0.5, 1.5, 0, 0, 1, 0.5, 1, 2]);
  const pointers = ["/cameras/0/perspective/yfov",
    "/materials/1/extensions/KHR_materials_clearcoat/clearcoatTexture/extensions/KHR_texture_transform/offset",
    "/materials/1/extensions/KHR_materials_emissive_strength/emissiveStrength"];
  const material = { name: "Paint", emissiveFactor: [1, 0, 0], extensions: {
    KHR_materials_clearcoat: { clearcoatFactor: 1, clearcoatTexture: { index: 0, extensions: { KHR_texture_transform: { offset: [0, 0] } } } },
    KHR_materials_emissive_strength: { emissiveStrength: 1 }
  } };
  const document = {
    asset: { version: "2.0" }, extensionsRequired: ["KHR_animation_pointer"],
    extensionsUsed: ["KHR_animation_pointer", "KHR_materials_clearcoat", "KHR_texture_transform", "KHR_materials_emissive_strength", "KHR_lights_punctual"],
    extensions: { KHR_lights_punctual: { lights: [{ type: "point", intensity: 100 }, { type: "spot", intensity: 100, spot: { outerConeAngle: 0.5 } }] } },
    images: [{ uri: "data:image/png;base64,AQ==" }], textures: [{ source: 0 }], materials: [material, material],
    cameras: [{ type: "perspective", perspective: { yfov: 0.5, znear: 0.1 } },
      { type: "orthographic", orthographic: { xmag: 8, ymag: 4, znear: 0, zfar: 100 } }],
    nodes: [{ camera: 0 }, { camera: 0 }, { camera: 1 }, ...[0, 1].map((light) => ({ extensions: { KHR_lights_punctual: { light } } }))],
    scenes: [{ nodes: [0, 1, 2, 3, 4] }], scene: 0,
    buffers: [{ byteLength: data.byteLength, uri: `data:application/octet-stream;base64,${Buffer.from(data.buffer).toString("base64")}` }],
    bufferViews: [{ buffer: 0, byteLength: data.byteLength }],
    accessors: [0, 8, 16, 32].map((byteOffset, i) => ({ bufferView: 0, byteOffset, componentType: 5126, count: 2, type: i === 2 ? "VEC2" : "SCALAR" })),
    animations: [{ name: "Lens", samplers: pointers.map((_, i) => ({ input: 0, output: i + 1 })),
      channels: pointers.map((pointer, sampler) => ({ sampler, target: { path: "pointer", extensions: { KHR_animation_pointer: { pointer } } } })) }]
  };
  return new GLTFLoader().load({ type: "gltf", url: `data:model/gltf+json,${encodeURIComponent(JSON.stringify(document))}` }, new LoadContext());
};

describe("R187 glTF camera and illumination", () => {
  it("projects signed orthographic extents and a distant marker without exporting a synthetic far", async () => {
    const asset = await fixture();
    const scene = asset.createScene();
    try {
      const cameras = scene.collectCameras();
      for (const camera of cameras) camera.updateCameraMatrices();
      const ortho = cameras.find((camera) => camera instanceof OrthographicCamera)!;
      expect(ortho.near).toBe(0);
      expect(ortho.projectionMatrix[0]! * 4).toBeCloseTo(0.5, 5);
      expect(ortho.projectionMatrix[5]! * 2).toBeCloseTo(0.5, 5);
      const lens = cameras.find((camera) => camera instanceof PerspectiveCamera)!;
      expect(lens.far).toBe(Infinity);
      const m = lens.projectionMatrix;
      expect((-10000 * m[10]! + m[14]!) / 10000).toBeLessThan(1);
      expect(sceneFromGLTFAsset(asset, scene).cameras?.[0]?.perspective).not.toHaveProperty("zfar");
    } finally { scene.dispose(); new GLTFLoader().dispose(asset); }
  });

  it("animates both camera instances and only the second duplicate material across contracts", async () => {
    const asset = await fixture();
    const scene = asset.createScene();
    const texture = new Texture({ width: 1, height: 1, data: new Uint8Array(4) });
    const [first, second, alias] = [0, 1, 2].map(() => new TexturedPBRMaterial({ clearcoatTexture: texture, clearcoatFactor: 1, emissiveColor: [1, 0, 0] })) as [TexturedPBRMaterial, TexturedPBRMaterial, TexturedPBRMaterial];
    const name = asset.materials[1]!.name;
    const materialLibrary = new Map([["Paint", first], [name, second], [gltfRuntimeMaterialKey(name, { instanced: true }), alias]]);
    const runtime = createGLTFSceneAnimationRuntime({ scene, asset, clips: asset.animations,
      resolveAnimationMaterial: createGLBActorAnimationMaterialResolver({ materialLibrary }, asset) });
    try {
      expect(asset.requiredTextureAnimationTargets?.[0]?.materialIndex).toBe(1);
      for (const time of [0, 1, 2]) {
        expect(runtime.applyClipByName("Lens", time)).toMatchObject({ cameraTracksApplied: 1, materialTracksApplied: 2, missingTargets: [] });
        for (const camera of scene.collectCameras().filter((node) => node instanceof PerspectiveCamera)) {
          expect(camera.projectionMatrix[5]).toBeCloseTo(1 / Math.tan((0.5 + time / 2) / 2), 5);
        }
        for (const material of [second, alias]) {
          expect(material.getParameter("u_emissiveStrength")).toBe(1 + time / 2);
          expect(material.getParameter("u_clearcoatTextureOffset")).toEqual([time / 2, time / 4]);
          const uniforms = new Map(material.getParameters());
          bindMaterialLobeUniforms([{ lobe: "clearcoat", maps: ["clearcoat"], bits: { map: true } }], material,
            createTrustedQrFlags({}), (key, value) => { if (!uniforms.has(key)) uniforms.set(key, value); });
          const bytes = packGeneratedPbrMaterialUniforms(uniforms);
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          const read = (field: string, index: number) => view.getFloat32(GENERATED_PBR_MATERIAL_OFFSETS[field]! + index * 4, true);
          expect(read("emissive", 0) * read("emissive", 3)).toBeCloseTo(1 + time / 2, 5);
          // WGSL stores the third column of mat3 after two padded vec3 columns.
          expect([read("coatTransform", 8), read("coatTransform", 9)]).toEqual([time / 2, time / 4]);
        }
        expect(first.getParameter("u_emissiveStrength")).toBe(1);
        expect(first.getParameter("u_clearcoatTextureOffset")).toEqual([0, 0]);
      }
      const write = alias.setParameter.bind(alias);
      vi.spyOn(alias, "setParameter").mockImplementation((parameter, value) => {
        write(parameter, value);
        if (parameter === "u_emissiveStrength" && value === 1) throw new Error("alias failure");
      });
      expect(() => runtime.applyAnimationValues("alias", 0, new Map([[`material:${name}.emissiveStrength`, 1]]))).toThrow("alias failure");
      for (const material of [second, alias]) expect(material.getParameter("u_emissiveStrength")).toBe(2);
    } finally {
      runtime.dispose(); scene.dispose(); first.dispose(); second.dispose(); alias.dispose(); texture.dispose(); new GLTFLoader().dispose(asset);
    }
  });

  it("uses the drawn instance matrices and selects a single indexed spot caster", async () => {
    const asset = await fixture();
    const scene = asset.createScene();
    try {
      const matrices = new Float32Array([...identityMat4(), ...identityMat4()]);
      matrices[14] = 2;
      matrices[30] = 4;
      const lights = collectEmbeddedModelLights({ pipeline: { resources: { scene } } }, identityMat4(),
        { mode: "replace", shadows: [{ light: 1, instance: 1 }] }, matrices);
      const external = [lights[0]!];
      expect(composeEmbeddedLights(external, lights, external, true)).toEqual(lights);
      expect(composeEmbeddedLights(external, lights, external, false)).toHaveLength(6);
      expect(lights.map((light) => light.position[2])).toEqual([2, 2, 4, 4]);
      expect(lights.map((light) => light.intensity / light.position[2] ** 2)).toEqual([25, 25, 6.25, 6.25]);
      expect(lights.filter((light) => light.castsShadow)).toMatchObject([{ kind: "spot", spotAngle: 0.5, direction: [0, 0, -1] }]);
    } finally { scene.dispose(); new GLTFLoader().dispose(asset); }
  });
});
