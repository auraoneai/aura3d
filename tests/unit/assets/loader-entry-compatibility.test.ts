import { expect, it } from "vitest";
import * as engine from "../../../packages/engine/src/public/index";
import * as assets from "../../../packages/assets/src/index";
import * as browserAssets from "../../../packages/assets/src/browser-index";
import { geometry } from "../../../packages/assets/src/JSONAssetLoaders";
import { scene } from "../../../packages/assets/src/ObjectDocument";

it.each([["default", assets], ["browser", browserAssets]] as const)(
  "preserves JSON loaders and their aliases on the %s assets entry", (_, entry) => {
    expect(entry.geometry).toBe(geometry);
    expect(entry.geometryJSON).toBe(geometry);
    expect(entry.scene).toBe(scene);
    expect(entry.objectScene).toBe(scene);
    const triangle = entry.geometry.parse({
      attributes: { position: { type: "Float32Array", itemSize: 3, array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } }
    });
    const document = entry.scene.load({
      metadata: { version: 4.7, type: "Object" },
      object: { type: "Scene", uuid: "fixture-scene", children: [{ type: "Group", uuid: "child" }] }
    });
    try {
      expect(triangle.vertexBuffer.vertexCount).toBe(3);
      expect(document.scene.getNodeById("child")).toBeDefined();
    } finally {
      triangle.dispose();
      document.dispose();
    }
  }
);

it("shares the original loaders with engine authoring namespaces", () => {
  expect(engine.geometry.load).toBe(geometry.load);
  expect(engine.geometry.parse).toBe(geometry.parse);
  expect(engine.scene.load).toBe(scene.load);
  expect(engine.geometry.define).toBeTypeOf("function");
  expect(engine.scene).toBeTypeOf("function");
});
