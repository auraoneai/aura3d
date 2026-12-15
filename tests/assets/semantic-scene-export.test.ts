import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { GLTFLoader } from "../../packages/assets/src/GLTFLoader";
import { USDLoader } from "../../packages/assets/src/loaders/USDLoader";
import { sceneFromRenderItems } from "../../packages/assets/src/exporters/RenderItemExport";
import { Geometry } from "../../packages/rendering/src/Geometry";
import { Texture } from "../../packages/rendering/src/Texture";
import { TexturedUnlitMaterial } from "../../packages/rendering/src/TexturedUnlitMaterial";
import { LoadContext } from "../../packages/assets/src/LoadContext";
import { composeExportScene, sceneFromGLTFAsset, type AuraExportScene } from "../../packages/assets/src/exporters/ExportContext";
import { exportGLTF } from "../../packages/assets/src/exporters/GLTFExporter";
import { exportUSDZ } from "../../packages/assets/src/exporters/USDZExporter";
import { readIndependentGLTF, readIndependentUSDZ, parseIndependentUSDA, usdWorldMatrix, transformPoint } from "../support/independent-interchange-readers";

const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==", "base64"));
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const matrix = (x: number) => [1,0,0,0, 0,1,0,0, 0,0,1,0, x,0,0,1];

function rig(): AuraExportScene {
  return {
    nodes: [{ name: "Rig", children: [1, 2] }, { name: "Part", mesh: 0, skin: 0 }, { name: "Joint" }], roots: [0],
    upAxis: "Y", metersPerUnit: 1, uvOrigin: "top-left",
    skins: [{ joints: [2], skeleton: 2, inverseBindMatrices: { itemSize: 16, values: new Float32Array(matrix(0)) } }],
    meshes: [{ weights: [0.5], primitives: [{ material: 0, attributes: {
      POSITION: { itemSize: 3, values: new Float32Array([0,0,0, 1,0,0, 0,1,0]) },
      TEXCOORD_0: { itemSize: 2, values: new Float32Array([0,0, 1,0, 0,1]) },
      JOINTS_0: { itemSize: 4, values: new Uint8Array(12) },
      WEIGHTS_0: { itemSize: 4, values: new Float32Array([1,0,0,0, 1,0,0,0, 1,0,0,0]) }
    }, targets: [{ POSITION: { itemSize: 3, values: new Float32Array([0,0,1, 0,0,1, 0,0,1]) } }] }] }],
    materials: [{ name: "fabric", baseColorTexture: "cloth.png", roughness: 0.75 }],
    dependencies: [{ name: "cloth.png", data: png, mimeType: "image/png" }],
    animations: [{ name: "Lift", channels: [{ node: 2, path: "translation", times: { itemSize: 1, values: [0, 1] },
      values: { itemSize: 3, values: [0,0,0, 0,2,0] }, interpolation: "LINEAR" }] }]
  };
}

it.each([true, false])("composes two loaded rigs, then independently reads their joint poses, images and bounds (binary=%s)", async binary => {
  const loader = new GLTFLoader();
  const url = "data:model/gltf-binary;base64," + Buffer.from(exportGLTF(rig(), { binary: true }).data as Uint8Array).toString("base64");
  const asset = await loader.load({ url }, new LoadContext());
  const scene = asset.createScene();
  let composed: AuraExportScene;
  try {
    scene.findByName("Rig")[0]!.transform.setPosition(0, 3, 0);
    composed = composeExportScene({
      nodes: [{ name: "group", children: [1, 2], camera: 0, light: 0 }, { translation: [1,0,0] }, { translation: [5,0,0] }], roots: [0],
      cameras: [{ type: "perspective", perspective: { yfov: 0.9, znear: 0.1 } }], lights: [{ type: "point", intensity: 3 }]
    }, [1, 2].map(parent => ({ parent, scene: sceneFromGLTFAsset(asset, scene) })));
  } finally { scene.dispose(); loader.dispose(asset); }
  const result = exportGLTF(composed, { binary, embedDependencies: binary });
  const files = new Map(result.dependencies.map(dep => [dep.name, dep.data as Uint8Array]));
  const doc = readIndependentGLTF(result.data as Uint8Array, uri => files.get(decodeURIComponent(uri)));
  expect(doc.skins).toHaveLength(2);
  expect(doc.animations).toHaveLength(2);
  expect(doc.json.cameras).toHaveLength(1);
  expect(doc.json.extensions.KHR_lights_punctual.lights).toHaveLength(1);
  expect(doc.images.map(image => hash(image.bytes))).toEqual([hash(png), hash(png)]);
  for (const [index, skin] of doc.skins.entries()) {
    const channel = doc.animations[index]!.channels[0]!;
    const joint = doc.nodes[skin.joints[0]!]!;
    expect(channel.node).toBe(joint.index);
    expect(channel.input).toEqual([0, 1]);
    expect(channel.interpolation).toBe("LINEAR");
    const part = doc.nodes.find(node => node.skin === index)!;
    const mesh = doc.meshes[part.mesh!]!;
    const primitive = mesh.primitives[0]!;
    const pbr = doc.materials[primitive.material!]!.pbrMetallicRoughness;
    expect(pbr.roughnessFactor).toBeCloseTo(0.75);
    expect(doc.json.textures[pbr.baseColorTexture.index].source).toBe(index);
    for (const t of [0, 0.5, 1]) {
      const pose = channel.output[0]!.map((v, i) => v * (1 - t) + channel.output[1]![i]! * t);
      const jointWorld = doc.nodes[joint.parent!]!.world;
      const x = 1 + index * 4;
      expect(transformPoint(jointWorld, pose)).toEqual([x, 3 + 2*t, 0]);
      const points = primitive.attributes.POSITION!.values.map((p, i) => {
        const morphed = p.map((v, j) => v + primitive.targets[0]!.POSITION!.values[i]![j]! * (part.weights ?? mesh.weights)![0]!);
        const bound = transformPoint(skin.inverseBindMatrices![0]!, morphed);
        return transformPoint(jointWorld, bound.map((v, j) => v + pose[j]!));
      });
      expect([0,1,2].map(j => Math.min(...points.map(p => p[j]!)))).toEqual([x, 3 + 2*t, 0.5]);
      expect([0,1,2].map(j => Math.max(...points.map(p => p[j]!)))).toEqual([x + 1, 4 + 2*t, 0.5]);
    }
  }
});

it("packages aligned USDZ instances with transformed UV1 and shared image paths", async () => {
  const scene: AuraExportScene = {
    nodes: [{ name: "Parent", translation: [2,0,0], scale: [2,2,2], children: [1] },
      { mesh: 0, instances: { transforms: [...matrix(1), ...matrix(4)], colors: [1,0,0,1, 0,1,0,1] } }], roots: [0],
    metersPerUnit: 0.1, upAxis: "Y", uvOrigin: "top-left",
    meshes: [{ primitives: [{ material: 0, attributes: {
      POSITION: { itemSize: 3, values: [0,0,0, 1,0,0, 0,1,0] },
      TEXCOORD_0: { itemSize: 2, values: [0,0, 1,0, 0,1] },
      TEXCOORD_1: { itemSize: 2, values: [0,0, 1,0, 0,1] }
    } }] }],
    materials: [{ baseColorTexture: "fabric.png", normalTexture: "fabric.png", gltf: { textures: { baseColorTexture: {
      texCoord: 1, transform: { offset: [0.5,0.25], scale: [0.5,0.25], rotation: Math.PI / 2 }
    } } } }],
    dependencies: [{ name: "fabric.png", data: png, mimeType: "image/png" }]
  };
  const bytes = exportUSDZ(scene).data as Uint8Array;
  const files = readIndependentUSDZ(bytes);
  expect(files).toHaveLength(2);
  expect(files.every(file => file.dataOffset % 64 === 0)).toBe(true);
  expect(hash(files[1]!.data)).toBe(hash(png));
  const stage = parseIndependentUSDA(new TextDecoder().decode(files[0]!.data));
  expect(stage.metadata.metersPerUnit).toBe(0.1);
  expect(stage.metadata.upAxis).toBe("Y");
  const meshes = stage.allPrims().filter(prim => prim.typeName === "Mesh");
  expect(meshes.map(mesh => transformPoint(usdWorldMatrix(mesh, 0), [0,0,0]))).toEqual([[4,0,0], [10,0,0]]);
  for (const mesh of meshes) expect(mesh.properties.get("primvars:st")!.value).toEqual([[0.5,0.75],[0.5,0.25],[0.25,0.75]]);
  const shaders = stage.allPrims().filter(p => p.name === "BaseColorTexture");
  expect(shaders.length).toBeGreaterThanOrEqual(2);
  for (const shader of shaders) {
    expect(shader.properties.get("inputs:file")!.value).toEqual({ asset: files[1]!.name });
    expect(shader.properties.get("inputs:st")!.connect).toContain("Primvar.outputs:result");
  }
  for (const shader of stage.allPrims().filter(p => p.name === "NormalTexture")) {
    expect(shader.properties.get("inputs:st")!.connect).toContain("Primvar_normalTexture");
  }
  const loader = new USDLoader();
  const asset = await loader.load({ url: "data:model/vnd.usdz+zip;base64," + Buffer.from(bytes).toString("base64"), type: "usdz" }, new LoadContext());
  try {
    expect(asset.meshes).toHaveLength(2);
    expect(asset.images.some(image => image.data && hash(new Uint8Array(image.data)) === hash(png))).toBe(true);
    expect(asset.materials.some(material => material.baseColorTexture)).toBe(true);
  } finally { loader.dispose(asset); }
  expect(() => exportUSDZ(scene, { maxBytes: 500 })).toThrow(/maxBytes/);
  expect(() => exportUSDZ(scene, { signal: AbortSignal.abort() })).toThrow(/cancel/i);
});

it("detaches primitive image bytes and preserves texture transforms", () => {
  const geometry = Geometry.box();
  const texture = new Texture({ width: 1, height: 1, data: new Uint8Array([255,0,0,255]), colorSpace: "srgb" });
  const material = new TexturedUnlitMaterial({ texture, textureTransform: { offset: [0.25,0.5] } });
  try {
    const copy = png.slice();
    const snapshot = sceneFromRenderItems([{ geometry, material }], { encodeTexture: source => {
      expect(source).toBe(texture);
      return { name: "red.png", mimeType: "image/png", data: copy };
    } });
    copy.fill(0);
    const doc = readIndependentGLTF(exportGLTF(snapshot, { binary: true }).data as Uint8Array);
    expect(hash(doc.images[0]!.bytes)).toBe(hash(png));
    expect(doc.materials[0]!.pbrMetallicRoughness.baseColorTexture.extensions.KHR_texture_transform.offset).toEqual([0.25,0.5]);
  } finally { material.dispose(); texture.dispose(); geometry.dispose(); }
});
