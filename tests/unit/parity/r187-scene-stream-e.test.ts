import { describe, expect, it } from "vitest";
import { Skeleton } from "@aura3d/animation";
import { createCornerFramedCamera, frameCorners, PerspectiveCamera, Renderable, Scene, SceneNode } from "@aura3d/scene";
import { Vector3, Matrix4 } from "@aura3d/math";
import { Geometry, MockRenderDevice, Renderer, UnlitMaterial } from "../../../packages/rendering/src";

describe("R187 scene stream E", () => {
  it("R187-433: applies ancestor visibility and camera layers independently without changing child metadata", async () => {
    const scene = new Scene();
    const parent = scene.createNode("parent");
    const child = scene.createNode("child");
    const sibling = scene.createNode("sibling");
    scene.root.addChild(parent).addChild(sibling);
    parent.addChild(child);
    parent.layers.set(7);
    child.layers.set(1);
    sibling.layers.set(0);
    child.userData.source = { id: 42 };
    const sourceMetadata = child.userData.source;
    for (const node of [child, sibling]) node.renderable = new Renderable({ geometry: "triangle", material: "unlit" });
    const geometry = Geometry.triangle();
    const material = new UnlitMaterial();
    const renderer = await Renderer.create({ backend: "mock", width: 4, height: 4 });
    const camera = new PerspectiveCamera();
    camera.transform.setPosition(0, 0, 5);
    const source = { scene, geometryLibrary: { triangle: geometry }, materialLibrary: { unlit: material }, frustumCulling: false };
    const drawn = () => {
      renderer.render({ source, camera });
      return (renderer.device as MockRenderDevice).drawCommands.map(command => command.label).sort();
    };
    try {
      camera.layerMask = 3;
      parent.visible = false;
      expect(drawn()).toEqual(["sibling"]);
      camera.layers.set(1);
      expect(drawn()).toEqual([]);
      parent.visible = true;
      expect(drawn()).toEqual(["child"]);
      camera.layers.set(0);
      expect(drawn()).toEqual(["sibling"]);
      expect(child.userData.source).toBe(sourceMetadata);
      expect(child.userData).toEqual({ source: { id: 42 } });
      expect(child.layers.mask).toBe(2);
    } finally {
      renderer.dispose();
      material.dispose();
      geometry.dispose();
      scene.dispose();
    }
  });

  it("R187-434: resolves the first matching sibling and restricts IDs to the subtree", () => {
    const parent = new SceneNode({ name: "parent" });
    const first = new SceneNode({ name: "shared" });
    const second = new SceneNode({ name: "shared" });
    const outside = new SceneNode({ name: "shared" });
    parent.addChild(first);
    parent.addChild(second);
    expect(parent.getObjectByName("shared")).toBe(first);
    expect(parent.getObjectById(parent.id)).toBe(parent);
    expect(parent.getObjectById(second.id)).toBe(second);
    expect(parent.getObjectById(outside.id)).toBeUndefined();
  });

  it("R187-435: aims object +Z and camera -Z at a world target under a rotated parent", () => {
    const parent = new SceneNode();
    parent.transform.setRotation(0, Math.SQRT1_2, 0, Math.SQRT1_2);
    const target = [5, 2, -4] as const;
    for (const [node, z] of [[new SceneNode(), 1], [new PerspectiveCamera(), -1]] as const) {
      parent.addChild(node);
      node.transform.setPosition(1, 0, 2);
      node.lookAt(target);
      const eye = node.getWorldPosition();
      const forward = node.localToWorld([0, 0, z]).map((value, i) => value - eye[i]!);
      const delta = target.map((value, i) => value - eye[i]!);
      const dot = forward.reduce((sum, value, i) => sum + value * delta[i]!, 0);
      expect(dot / (Math.hypot(...forward) * Math.hypot(...delta))).toBeGreaterThan(0.99999);
    }
  });

  it("R187-383: estimates FOV without moving the near plane and frames the portal corners", () => {
    const camera = createCornerFramedCamera({ near: 0.1, far: 100 });
    camera.transform.setPosition(0, 1, 4);
    const corners = [[-1, 0, 0], [1, 0, 0], [-1, 2, 0], [1, 2, 0]] as const;
    frameCorners(camera, corners[0], corners[1], corners[2], { estimateViewFrustum: true });
    expect(camera.near).toBe(0.1);
    const projection = new Matrix4([...camera.projectionMatrix]).multiply(new Matrix4([...camera.viewMatrix]));
    for (const [index, corner] of corners.entries()) {
      const point = projection.transformPoint(new Vector3(...corner));
      expect(Math.abs(point.x - (corner[0]))).toBeLessThanOrEqual(1e-5);
      expect(Math.abs(point.y - (index < 2 ? -1 : 1))).toBeLessThanOrEqual(1e-5);
    }
  });

  it("R187-439: verifies all 65 packed bone matrices against an independent translation-chain oracle", () => {
    const skeleton = new Skeleton(Array.from({ length: 65 }, (_, i) => ({
      name: `joint-${i}`,
      parentIndex: i - 1,
      translation: [0, 0.25, 0] as const
    })));
    skeleton.calculateInverses();
    const clone = skeleton.clone();
    clone.bones[0]!.translation = [2.5, 0.25, 0];
    clone.bones[32]!.translation = [0, 0.25, 0.5];
    const { data, size } = clone.computeBoneTexture();
    expect(size).toBe(20);
    for (let bone = 0; bone < 65; bone++) {
      const expected = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 2.5, 0, bone >= 32 ? 0.5 : 0, 1];
      for (const [component, value] of expected.entries()) {
        expect(Math.abs(data[bone * 16 + component]! - value)).toBeLessThanOrEqual(1e-5);
      }
    }
    expect(data.subarray(65 * 16).every((value) => value === 0)).toBe(true);
    expect(skeleton.bones[0]!.translation).toEqual([0, 0.25, 0]);
    expect(skeleton.bones[32]!.translation).toEqual([0, 0.25, 0]);
    clone.pose();
    expect(clone.computeBoneTexture()).toEqual(skeleton.computeBoneTexture());
  });
});
