import { GLTFLoader, LoadContext } from "@aura3d/assets";
import { expect, it } from "vitest";

it("R187-511: selects the authored default and explicit alternate with independent nodes", async () => {
  const json = {
    asset: { version: "2.0" },
    scene: 1,
    scenes: [{ name: "alternate", nodes: [0] }, { name: "default", nodes: [1] }],
    nodes: [{ name: "alternate-root" }, { name: "default-root" }]
  };
  const url = `data:model/gltf+json;base64,${Buffer.from(JSON.stringify(json)).toString("base64")}`;
  const asset = await new GLTFLoader().load({ url, format: "gltf" }, new LoadContext());
  const defaultScene = asset.createScene();
  const alternate = asset.createScene({ sceneName: "alternate" });
  expect(defaultScene.root.children.map((child) => child.name)).toEqual(["default-root"]);
  expect(alternate.root.children.map((child) => child.name)).toEqual(["alternate-root"]);
  expect(defaultScene.root.children.map((child) => child.userData.gltfNodeIndex)).toEqual([1]);
  expect(alternate.root.children.map((child) => child.userData.gltfNodeIndex)).toEqual([0]);
  const clone = asset.createScene({ sceneIndex: 1 });
  defaultScene.root.children[0]!.transform.setPosition(3, 2, 1);
  expect(clone.root.children[0]!.getWorldPosition()).toEqual([0, 0, 0]);
  expect(() => asset.createScene({ sceneName: "alternate", sceneIndex: 1 })).toThrow(/sceneName.*sceneIndex|sceneIndex.*sceneName/);
});

it("R187-525: rejects a v1 GLB before parsing chunks and accepts the corresponding v2 container", async () => {
  const json = Buffer.from(JSON.stringify({
    asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{ name: "test-root" }], scene: 0
  }));
  const glb = Buffer.alloc(20 + Math.ceil(json.length / 4) * 4, 0x20);
  glb.writeUInt32LE(0x46546c67, 0);
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(glb.length - 20, 12);
  glb.writeUInt32LE(0x4e4f534a, 16);
  json.copy(glb, 20);

  const legacy = Buffer.from(glb);
  legacy.writeUInt32LE(1, 4);
  legacy.writeUInt32LE(0, 16);
  const load = (bytes: Buffer) => new GLTFLoader().load({
    format: "glb", url: `data:model/gltf-binary;base64,${bytes.toString("base64")}`
  }, new LoadContext());
  await expect(load(legacy)).rejects.toThrow("Unsupported GLB version: 1");
  const asset = await load(glb);
  expect(asset.createScene().root.getObjectByName("test-root")).toBeDefined();
});
