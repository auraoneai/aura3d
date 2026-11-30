import { describe, expect, test } from "vitest";
import { GLTFLoader } from "../../../packages/assets/src/GLTFLoader";
import { createGLTFRenderResources } from "../../../packages/assets/src/GLTFRenderResources";
import { LoadContext } from "../../../packages/assets/src/LoadContext";

/**
 * Two glTF meshes may carry the same name (many exporters repeat "Primitive", "Mesh" or "Cube"). Each must keep its
 * own geometry: mesh A is a 10-wide quad at z = 5 (4 vertices), mesh B a 7-tall triangle (3 vertices) on a node at x = 20.
 */
function gltfWithTwoMeshes(nameA: string | undefined, nameB: string | undefined, primitivesPerMesh = 1): string {
  const quad = [0, 0, 5, 10, 0, 5, 10, 1, 5, 0, 1, 5];
  const triangle = [0, 0, 0, 1, 0, 0, 0, 7, 0];
  const quadIndices = [0, 1, 2, 0, 2, 3];
  const bytes = Buffer.alloc(quad.length * 4 + triangle.length * 4 + quadIndices.length * 2);
  quad.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
  triangle.forEach((value, index) => bytes.writeFloatLE(value, 48 + index * 4));
  quadIndices.forEach((value, index) => bytes.writeUInt16LE(value, 84 + index * 2));
  const primitive = (position: number, indices?: number) => ({ attributes: { POSITION: position }, ...(indices === undefined ? {} : { indices }) });
  const repeat = <T>(value: T): T[] => Array.from({ length: primitivesPerMesh }, () => value);
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ name: "node-a", mesh: 0 }, { name: "node-b", mesh: 1, translation: [20, 0, 0] }],
    meshes: [
      { ...(nameA === undefined ? {} : { name: nameA }), primitives: repeat(primitive(0, 2)) },
      { ...(nameB === undefined ? {} : { name: nameB }), primitives: repeat(primitive(1)) }
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: "VEC3", min: [0, 0, 5], max: [10, 1, 5] },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 7, 0] },
      { bufferView: 2, componentType: 5123, count: 6, type: "SCALAR" }
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48, target: 34962 },
      { buffer: 0, byteOffset: 48, byteLength: 36, target: 34962 },
      { buffer: 0, byteOffset: 84, byteLength: 12, target: 34963 }
    ],
    buffers: [{ byteLength: bytes.length, uri: `data:application/octet-stream;base64,${bytes.toString("base64")}` }]
  };
  return `data:model/gltf+json;base64,${Buffer.from(JSON.stringify(json)).toString("base64")}`;
}

async function load(nameA: string | undefined, nameB: string | undefined, primitivesPerMesh = 1) {
  const asset = await new GLTFLoader().load({ url: gltfWithTwoMeshes(nameA, nameB, primitivesPerMesh), format: "gltf" }, new LoadContext());
  const resources = await createGLTFRenderResources(asset);
  /** Vertex count of the geometry each scene node draws, by glTF node name (a multi-primitive mesh adds child nodes). */
  const verticesByNode = new Map<string, number[]>();
  for (const { node, renderable } of resources.scene.collectRenderables()) {
    const owner = node.name === "node-a" || node.name === "node-b" ? node.name : node.parent!.name;
    const geometry = resources.geometryLibrary.get(renderable.geometry);
    verticesByNode.set(owner, [...(verticesByNode.get(owner) ?? []), geometry ? geometry.vertexBuffer.vertexCount : -1]);
  }
  return { asset, resources, verticesByNode };
}

describe("glTF meshes that share a name", () => {
  test("control: distinctly named meshes keep both geometries", async () => {
    const { resources, verticesByNode } = await load("A", "B");

    expect(resources.bounds.max).toEqual([21, 7, 5]);
    expect(resources.bounds.min).toEqual([0, 0, 0]);
    expect(verticesByNode.get("node-a")).toEqual([4]);
    expect(verticesByNode.get("node-b")).toEqual([3]);
  });

  test("two meshes with the same name keep both geometries", async () => {
    const { asset, resources, verticesByNode } = await load("Primitive", "Primitive");

    expect(resources.geometryLibrary.size).toBe(2);
    expect(resources.bounds.max).toEqual([21, 7, 5]);
    expect(resources.bounds.min).toEqual([0, 0, 0]);
    expect(verticesByNode.get("node-a")).toEqual([4]);
    expect(verticesByNode.get("node-b")).toEqual([3]);
    // The first mesh keeps the authored name; later ones get a distinct key.
    expect(asset.meshes.map((mesh) => mesh.name)).toEqual(["Primitive", "Primitive#1"]);
    expect(new Set(asset.meshes.map((mesh) => mesh.name)).size).toBe(asset.meshes.length);
  });

  test("same-named meshes with several primitives each keep every primitive", async () => {
    const { asset, resources, verticesByNode } = await load("Body", "Body", 2);

    expect(asset.meshes).toHaveLength(4);
    expect(new Set(asset.meshes.map((mesh) => mesh.name)).size).toBe(4);
    expect(resources.geometryLibrary.size).toBe(4);
    expect(verticesByNode.get("node-a")).toEqual([4, 4]);
    expect(verticesByNode.get("node-b")).toEqual([3, 3]);
    expect(resources.bounds.max).toEqual([21, 7, 5]);
  });

  test("the scene nodes of a multi-primitive mesh keep the authored name a developer addresses", async () => {
    const { asset, resources } = await load("Body", "Body", 2);
    const childNames = resources.scene.collectRenderables().map(({ node }) => node.name).sort();

    expect(childNames).toEqual(["Body-primitive-0", "Body-primitive-0", "Body-primitive-1", "Body-primitive-1"]);
    expect(asset.meshes.map((mesh) => mesh.authoredName)).toEqual([undefined, undefined, "Body-primitive-0", "Body-primitive-1"]);
    // Every renderable resolves to a mesh of the asset through its geometry key.
    const byKey = new Map(asset.meshes.map((mesh) => [mesh.name, mesh]));
    for (const { renderable } of resources.scene.collectRenderables()) expect(byKey.has(renderable.geometry)).toBe(true);
    expect(new Set(resources.scene.collectRenderables().map(({ renderable }) => renderable.geometry)).size).toBe(4);
  });

  test("a generated name cannot shadow a mesh that is authored with that name", async () => {
    // Mesh 0 is unnamed (generated "mesh-0"); mesh 1 is authored as "mesh-0".
    const { asset, verticesByNode } = await load(undefined, "mesh-0");

    expect(new Set(asset.meshes.map((mesh) => mesh.name)).size).toBe(2);
    expect(verticesByNode.get("node-a")).toEqual([4]);
    expect(verticesByNode.get("node-b")).toEqual([3]);
  });

  test("uniquely named meshes keep their authored names unchanged", async () => {
    const { asset } = await load("Hull", "Mast");

    expect(asset.meshes.map((mesh) => mesh.name)).toEqual(["Hull", "Mast"]);
  });
});
