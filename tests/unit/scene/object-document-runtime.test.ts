import { it, expect } from "vitest";
import { Scene, PerspectiveCamera, PointLight, serializeScene, type SceneDrawCallback } from "@aura3d/scene";
import { scene as objectScenes } from "../../../packages/engine/src/agent-api/nodes/scene";
// scene.load is installed by `@aura3d/assets/object-document` (or the full engine surface) since the 6.1.3 lean split.
import "../../../packages/assets/src/ObjectDocument";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { createEnvironmentProbeFactory } from "../../../packages/rendering/src/environment/EnvironmentProbeFactory";
import { rendererQrFlags, setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { collectEnvironmentBackground, collectEnvironmentFog, collectEnvironmentLighting } from "../../../packages/rendering/src/renderer/Background";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";

function fixture() {
  const mesh = { type: "Mesh", geometry: "box", material: "blue" };
  return {
    metadata: { type: "Object", version: 4.7 },
    geometries: [{ type: "BoxGeometry", uuid: "box" }],
    materials: [{ type: "MeshStandardMaterial", uuid: "blue", color: 0x123456 }],
    animations: [{ uuid: "clip", name: "slide", tracks: [{ type: "vector", name: "a.position", times: [0, 1], values: [0, 0, 0, 1, 2, 3] }] }],
    object: { type: "Scene", uuid: "room", animations: ["clip"], children: [
      { type: "Group", uuid: "group", matrix: [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 2, 3, 4, 1],
        children: [{ ...mesh, uuid: "a", position: [2, 0, 1] }, { ...mesh, uuid: "b", layers: 4 }] },
      { type: "PerspectiveCamera", uuid: "eye", fov: 65, aspect: 1.6 },
      { type: "PointLight", uuid: "lamp", color: 0x808080, intensity: 2, distance: 6 }
    ] }
  };
}

it("R187-436/494 restores and re-exports a linked hierarchy, clips and shared resources", () => {
  const first = objectScenes.load(fixture());
  const second = objectScenes.load(JSON.parse(JSON.stringify(first)));
  for (const asset of [first, second]) {
    const { scene, geometryLibrary, materialLibrary } = asset;
    const a = scene.getNodeById("a")!, b = scene.getNodeById("b")!;
    expect(asset.unsupported).toEqual([]);
    expect(geometryLibrary.size).toBe(1);
    expect(materialLibrary.size).toBe(1);
    expect(geometryLibrary.get(a.renderable!.geometry)).toBe(geometryLibrary.get(b.renderable!.geometry));
    expect(materialLibrary.get(a.renderable!.material)).toBe(materialLibrary.get(b.renderable!.material));
    expect(b.layerMask).toBe(4);
    [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 2, 5, 5, 1].forEach((v, i) => expect(a.transform.worldMatrix[i]).toBeCloseTo(v, 5));
    expect(scene.getNodeById("eye")).toBeInstanceOf(PerspectiveCamera);
    expect(scene.getNodeById("lamp")).toBeInstanceOf(PointLight);
    expect(asset.animationLibrary.get("clip")!.tracks[0]!.sample(0.5)).toEqual([0.5, 1, 1.5]);
    a.onBeforeShadow = () => {};
    expect(() => asset.toJSON()).toThrow("object.children[0].children[0].onBeforeShadow");
    expect(() => serializeScene(scene)).toThrow("root.children[0].children[0].children[0].onBeforeShadow");
    asset.dispose();
  }
});

it("rejects invalid versions, duplicate and dangling IDs and reports unsupported fields", () => {
  const doc = fixture();
  expect(() => objectScenes.load({ ...doc, materials: [] })).toThrow("Unresolved reference object.children[0].children[0].material");
  expect(() => objectScenes.load({ ...doc, geometries: [...doc.geometries, ...doc.geometries] })).toThrow("Duplicate");
  expect(() => objectScenes.load({ ...doc, metadata: { version: 5, type: "Object" } })).toThrow("version");
  const loaded = objectScenes.load({ ...doc, object: { ...doc.object, unknown: true } });
  expect(loaded.unsupported).toEqual(["object.unknown"]);
  loaded.dispose();
});

it("R187-437 keeps lighting and fog stable as live sky blur changes", () => {
  const saved = rendererQrFlags();
  setRendererQrFlags(resolveQrFlags({ options: { A3D_QR_LIGHTING: true } }));
  try {
    const environmentProbe = createEnvironmentProbeFactory(new MockRenderDevice()).neutral("medium");
    const scene = new Scene().setEnvironment({ rotation: Math.PI, intensity: 2 }).setBackground({ rotation: -Math.PI / 2, intensity: 3 })
      .setFog({ mode: "linear", near: 2, far: 12, density: 0.02, color: [1, 1, 1] });
    const source = { scene, environmentProbe };
    const first = collectEnvironmentLighting(source)!;
    expect(first.environmentMapRotation).toBeCloseTo(0.5);
    expect(first.environmentMapIntensity).toBe(2);
    scene.setBackground({ blur: 0.8 });
    expect(collectEnvironmentBackground(source)).toMatchObject({ intensity: 3, blurriness: 0.8, rotation: -0.25 });
    expect(collectEnvironmentLighting(source)).toEqual(first);
    expect(collectEnvironmentFog(source)).toBe(scene.fog);
    expect(() => scene.setBackground({ blur: 2 })).toThrow();
    expect(scene.clone().background?.blur).toBe(0.8);
  } finally { setRendererQrFlags(saved); }
});

it("R187-438 pairs color and shadow draw callbacks by group and skips hidden and culled nodes", async () => {
  const renderer = await Renderer.create({ backend: "mock", width: 32, height: 32 });
  const scene = new Scene();
  const geometry = Geometry.box();
  geometry.groups = [{ start: 0, count: 18, materialIndex: 0 }, { start: 18, count: 18, materialIndex: 1 }];
  const material = new UnlitMaterial();
  const camera = scene.createPerspectiveCamera();
  camera.transform.setPosition(0, 0, 5);
  scene.root.addChild(camera);
  const events: string[] = [];
  const record = (phase: string): SceneDrawCallback => (host, node, context) => {
    expect(host).toBe(renderer);
    expect(context.camera).toBe(camera);
    expect(context.object).toBe(node);
    events.push([node.name, context.pass, context.group!.materialIndex, phase].join("-"));
  };
  for (const name of ["box", "hidden", "culled"]) {
    const node = scene.createMesh({ name, renderable: { geometry: "box", material: "m" } });
    node.visible = name !== "hidden";
    if (name === "culled") node.transform.setPosition(1000, 0, 0);
    node.onBeforeRender = node.onBeforeShadow = record("before");
    node.onAfterRender = node.onAfterShadow = record("after");
    scene.root.addChild(node);
  }
  try {
    const light = scene.createLight("directional");
    light.castsShadow = true;
    light.transform.setPosition(0, 4, 4);
    scene.root.addChild(light);
    renderer.render({ scene, geometryLibrary: { box: geometry }, materialLibrary: { m: material }, shadow: { size: 64 } }, camera);
    expect(events).toEqual(["shadow", "color"].flatMap(pass => [0, 1].flatMap(group =>
      ["before", "after"].map(phase => `box-${pass}-${group}-${phase}`))));
  } finally { renderer.dispose(); scene.dispose(); geometry.dispose(); material.dispose(); }
});
