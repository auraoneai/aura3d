import { describe, expect, it } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { validateScene } from "../../../packages/assets/src/exporters/ExportContext";
import { exportGLTF } from "../../../packages/assets/src/exporters/GLTFExporter";
import { exportOBJ } from "../../../packages/assets/src/exporters/OBJExporter";
import { exportPLY } from "../../../packages/assets/src/exporters/PLYExporter";
import { exportSTL } from "../../../packages/assets/src/exporters/STLExporter";
import { exportUSDZ } from "../../../packages/assets/src/exporters/USDZExporter";
import { sceneFromRenderItems } from "../../../packages/assets/src/exporters/RenderItemExport";
import { GLTFLoader, type GLTFAsset } from "../../../packages/assets/src/GLTFLoader";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { OBJLoader } from "../../../packages/assets/src/OBJLoader";
import { parsePLY, parseSTL } from "../../../packages/assets/src/loaders/MeshFormatLoaders";
import { USDLoader } from "../../../packages/assets/src/loaders/USDLoader";

type Vec3 = readonly [number, number, number];
const bytesOf = (data: Blob | Uint8Array): Uint8Array => {
  if (!(data instanceof Uint8Array)) throw new Error("expected bytes");
  return data;
};
const dataUrl = (bytes: Uint8Array, type: string): string => `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
const translate = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
const scale = (x: number, y: number, z: number): number[] => [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1];

function apply(matrix: ArrayLike<number>, point: Vec3): Vec3 {
  return [0, 1, 2].map((row) => matrix[row]! * point[0] + matrix[4 + row]! * point[1] + matrix[8 + row]! * point[2] + matrix[12 + row]!) as unknown as Vec3;
}
function bounds(points: readonly Vec3[]): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const point of points) for (let axis = 0; axis < 3; axis += 1) {
    min[axis] = Math.min(min[axis]!, point[axis]!); max[axis] = Math.max(max[axis]!, point[axis]!);
  }
  return { min, max };
}
function triples(values: ArrayLike<number>): Vec3[] {
  return Array.from({ length: values.length / 3 }, (_, index) => [values[index * 3]!, values[index * 3 + 1]!, values[index * 3 + 2]!] as const);
}
function expectBounds(actual: { min: number[]; max: number[] }, expected: { min: number[]; max: number[] }): void {
  actual.min.forEach((value, axis) => expect(value, `min[${axis}]`).toBeCloseTo(expected.min[axis]!, 4));
  actual.max.forEach((value, axis) => expect(value, `max[${axis}]`).toBeCloseTo(expected.max[axis]!, 4));
}

/** World-space positions and triangle count of a loaded asset's default scene. */
function worldGeometry(asset: GLTFAsset): { points: Vec3[]; triangles: number; vertices: number } {
  const scene = asset.createScene();
  try {
    scene.updateWorldTransforms();
    const points: Vec3[] = [];
    let triangles = 0, vertices = 0;
    scene.traverse((node) => {
      if (!node.renderable) return;
      const mesh = asset.meshes.find((value) => value.name === node.renderable!.geometry)!;
      const count = node.renderable.instanceTransforms ? node.renderable.instanceTransforms.length / 16 : 1;
      for (let instance = 0; instance < count; instance += 1) {
        const local = node.renderable.instanceTransforms?.subarray(instance * 16, instance * 16 + 16);
        for (const point of mesh.positions) points.push(apply(node.transform.worldMatrix, local ? apply(local, point) : point));
        triangles += (mesh.indices?.length ?? mesh.positions.length) / 3;
        vertices += mesh.positions.length;
      }
    });
    return { points, triangles, vertices };
  } finally { scene.dispose(); }
}

/** A red box at x = 3, twice as tall as wide, and a green unlit triangle at the origin. */
function fixture(): { items: RenderItem[]; box: Geometry; triangle: Geometry; expected: { min: number[]; max: number[] }; triangles: number; dispose(): void } {
  const box = Geometry.box();
  const triangle = Geometry.triangle();
  const red = new PBRMaterial({ name: "red-paint", baseColor: [0.8, 0.1, 0.1, 1], metallic: 0.25, roughness: 0.6, emissiveColor: [0.5, 0.25, 0], emissiveStrength: 2 });
  const green = new UnlitMaterial({ name: "green-flat", color: [0.1, 0.9, 0.2, 1], renderState: { cullMode: "none" } });
  const boxMatrix = translate(3, 0, 0);
  const items: RenderItem[] = [
    { geometry: box, material: red, label: "crate", modelMatrix: boxMatrix, geometryMatrix: scale(1, 2, 1) },
    { geometry: triangle, material: green, label: "flag" }
  ];
  const world = [
    ...triples(readPositions(box)).map((point) => apply(boxMatrix, apply(scale(1, 2, 1), point))),
    ...triples(readPositions(triangle))
  ];
  return {
    items, box, triangle, expected: bounds(world), triangles: box.indexBuffer!.data.length / 3 + 1,
    dispose() { box.dispose(); triangle.dispose(); red.dispose(); green.dispose(); }
  };
}
function readPositions(geometry: Geometry): Float32Array {
  const buffer = geometry.getAttributeBuffer("position");
  const out = new Float32Array(buffer.vertexCount * 3);
  for (let vertex = 0; vertex < buffer.vertexCount; vertex += 1) out.set(buffer.getAttribute(vertex, "position").slice(0, 3), vertex * 3);
  return out;
}

describe("sceneFromRenderItems", () => {
  it("snapshots geometry, materials and world matrices into a valid export scene", () => {
    const f = fixture();
    try {
      const scene = sceneFromRenderItems(f.items);
      expect(() => validateScene(scene)).not.toThrow();
      expect(scene.nodes).toHaveLength(2);
      expect(scene.roots).toEqual([0, 1]);
      expect(scene.nodes.map((node) => node.name)).toEqual(["crate", "flag"]);
      expect(scene.meshes).toHaveLength(2);
      const boxPrimitive = scene.meshes![0]!.primitives[0]!;
      expect(boxPrimitive.mode).toBe("triangles");
      expect(boxPrimitive.attributes.POSITION!.values.length).toBe(f.box.vertexBuffer.vertexCount * 3);
      expect(boxPrimitive.indices).toHaveLength(f.box.indexBuffer!.data.length);
      expect(Array.from(boxPrimitive.attributes.POSITION!.values)).toEqual(Array.from(readPositions(f.box)));
      // model * geometry: translate(3,0,0) * scale(1,2,1).
      expect(scene.nodes[0]!.matrix).toEqual([1, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1]);
      expect(scene.nodes[1]!.matrix).toBeUndefined();
      expect(scene.materials).toEqual([
        { name: "red-paint", baseColor: [expect.closeTo(0.8), expect.closeTo(0.1), expect.closeTo(0.1), 1], metallic: 0.25, roughness: expect.closeTo(0.6), emissive: [1, 0.5, 0] },
        { name: "green-flat", baseColor: [expect.closeTo(0.1), expect.closeTo(0.9), expect.closeTo(0.2), 1], unlit: true, doubleSided: true }
      ]);
      expect(scene.metersPerUnit).toBe(1);
      expect(scene.upAxis).toBe("Y");
      // Plain materials bind only the scene's environment textures, which are not a loss.
      expect(scene.sourceWarnings).toEqual([]);
      // The snapshot owns its arrays: it stays readable after the source is disposed.
      f.dispose();
      expect(boxPrimitive.attributes.POSITION!.values.length).toBeGreaterThan(0);
      expect(() => validateScene(scene)).not.toThrow();
    } finally { f.dispose(); }
  });

  it("shares one mesh between items with the same geometry and material, and honours filter and name", () => {
    const box = Geometry.box();
    const material = new PBRMaterial({ baseColor: [1, 1, 1, 1] });
    try {
      const items: RenderItem[] = [
        { geometry: box, material, label: "a" },
        { geometry: box, material, label: "b", modelMatrix: translate(2, 0, 0) },
        { geometry: box, material, label: "gizmo", modelMatrix: translate(9, 0, 0) }
      ];
      const scene = sceneFromRenderItems(items, { filter: (item) => item.label !== "gizmo", name: (item, index) => `${item.label}-${index}` });
      expect(scene.nodes.map((node) => node.name)).toEqual(["a-0", "b-1"]);
      expect(scene.meshes).toHaveLength(1);
      expect(scene.materials).toHaveLength(1);
      expect(scene.nodes.map((node) => node.mesh)).toEqual([0, 0]);
    } finally { box.dispose(); material.dispose(); }
  });

  it("keeps or expands instances, applies a draw range, and reports what a draw list cannot carry", () => {
    const box = Geometry.box();
    const material = new PBRMaterial({ baseColor: [1, 1, 1, 1] });
    try {
      const transforms = new Float32Array([...translate(0, 0, 0), ...translate(4, 0, 0), ...translate(8, 0, 0)]);
      const instanced: RenderItem = { geometry: box, material, label: "row", instanceTransforms: transforms, modelMatrix: translate(0, 10, 0) };
      const kept = sceneFromRenderItems([instanced]);
      expect(kept.nodes).toHaveLength(1);
      expect(kept.nodes[0]!.matrix).toEqual(translate(0, 10, 0));
      expect(Array.from(kept.nodes[0]!.instances!.transforms)).toEqual(Array.from(transforms));
      const expanded = sceneFromRenderItems([instanced], { instances: "expand" });
      expect(expanded.nodes.map((node) => node.name)).toEqual(["row-0", "row-1", "row-2"]);
      expect(expanded.nodes.map((node) => node.matrix)).toEqual([translate(0, 10, 0), translate(4, 10, 0), translate(8, 10, 0)]);
      expect(expanded.nodes.every((node) => node.mesh === 0 && node.instances === undefined)).toBe(true);
      expect(expanded.meshes).toHaveLength(1);

      const tinted = { ...instanced, instanceColors: new Float32Array([1,0,0,1, 0,1,0,0.5, 1,0,0,1]) };
      const colored = sceneFromRenderItems([tinted], { instances: "expand" });
      expect(colored.nodes.map(node => node.mesh)).toEqual([1, 2, 1]);
      expect(colored.sourceWarnings).toEqual([]);
      const retained = sceneFromRenderItems([tinted]);
      const coloredPly = parsePLY(bytesOf(exportPLY(colored).data));
      expect(coloredPly.colors).toEqual(parsePLY(bytesOf(exportPLY(retained).data)).colors);
      expect([...coloredPly.colors!.slice(0, 4)]).toEqual([1, 0, 0, 1]);
      const coloredObj = new TextDecoder().decode(bytesOf(exportOBJ(colored).data));
      expect(coloredObj.match(/^usemtl .+$/gm)).toEqual(["usemtl pbr_tint_1", "usemtl pbr_tint_2", "usemtl pbr_tint_1"]);

      const ranged = sceneFromRenderItems([{ geometry: box, material, drawRange: { start: 6, count: 12 } }]);
      expect(Array.from(ranged.meshes![0]!.primitives[0]!.indices!)).toEqual(Array.from(box.indexBuffer!.data.subarray(6, 18)));

      const lines = Geometry.screenSpaceLineSegments([{ start: [0, 0, 0], end: [1, 0, 0] }]);
      try {
        const skipped = sceneFromRenderItems([{ geometry: lines, label: "overlay" }, { geometry: box, material, skinning: {} as never }]);
        expect(skipped.nodes).toHaveLength(1);
        expect(skipped.sourceWarnings!.map((warning) => warning.code)).toEqual(["CAMERA_FACING_GEOMETRY_SKIPPED", "SKINNING_POSE_LOST"]);
      } finally { lines.dispose(); }
      expect(() => sceneFromRenderItems([{ geometry: box, modelMatrix: [1, 2, 3] }])).toThrow(/items\[0\]\.modelMatrix must have 16 elements/);
    } finally { box.dispose(); material.dispose(); }
    expect(() => sceneFromRenderItems([{ geometry: box }])).toThrow(/disposed/);
  });
});

describe("sceneFromRenderItems material textures", () => {
  it("reports a surface texture it cannot export, and names it", () => {
    const box = Geometry.box();
    const map = new Texture({ width: 1, height: 1, colorSpace: "linear", data: new Uint8Array([128, 128, 255, 255]) });
    const material = new PBRMaterial({ name: "bumpy", baseColor: [1, 1, 1, 1], bumpTexture: new TextureBinding({ name: "bump", texture: map }), bumpFactor: 1 });
    try {
      const scene = sceneFromRenderItems([{ geometry: box, material }]);
      const warning = scene.sourceWarnings!.find((entry) => entry.code === "MATERIAL_TEXTURES_LOST")!;
      expect(warning.path).toBe("materials[0]");
      expect(warning.message).toContain("bumpy");
      expect(warning.message).toContain("u_bumpTexture");
      // The scalar factors are still written.
      expect(scene.materials![0]!.baseColor).toEqual([1, 1, 1, 1]);
    } finally { box.dispose(); material.dispose(); map.dispose(); }
  });
});

describe("exporting a procedurally built scene and reading it back", () => {
  it.each([true, false])("glTF (binary=%s) round-trips counts, bounds, node names and material factors", async (binary) => {
    const f = fixture();
    const loader = new GLTFLoader();
    try {
      const result = exportGLTF(sceneFromRenderItems(f.items), { binary });
      const bytes = bytesOf(result.data);
      expect(result.mimeType).toBe(binary ? "model/gltf-binary" : "model/gltf+json");
      if (binary) expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("glTF");
      else expect(JSON.parse(new TextDecoder().decode(bytes)).asset.version).toBe("2.0");
      const asset = await loader.load({ url: dataUrl(bytes, result.mimeType), type: "gltf" }, new LoadContext());
      try {
        const geometry = worldGeometry(asset);
        expect(geometry.triangles).toBe(f.triangles);
        expect(geometry.vertices).toBe(f.box.vertexBuffer.vertexCount + 3);
        expectBounds(bounds(geometry.points), f.expected);
        expect(asset.meshes).toHaveLength(2);
        const red = asset.materials.find((material) => (material.sourceName ?? material.name) === "red-paint")!;
        expect(red.baseColorFactor[0]).toBeCloseTo(0.8, 5);
        expect(red.metallicFactor).toBeCloseTo(0.25, 5);
        expect(red.roughnessFactor).toBeCloseTo(0.6, 5);
        expect(red.unlit).toBe(false);
        const green = asset.materials.find((material) => (material.sourceName ?? material.name) === "green-flat")!;
        expect(green.unlit).toBe(true);
        expect(green.baseColorFactor[1]).toBeCloseTo(0.9, 5);
        const names: string[] = [];
        const scene = asset.createScene();
        scene.traverse((node) => { if (node.renderable) names.push(node.name); });
        scene.dispose();
        expect(names.sort()).toEqual(["crate", "flag"]);
      } finally { loader.dispose(asset); }
    } finally { f.dispose(); }
  });

  it("glTF keeps instances as EXT_mesh_gpu_instancing and the loader places every copy", async () => {
    const box = Geometry.box();
    const material = new PBRMaterial({ baseColor: [1, 1, 1, 1] });
    const loader = new GLTFLoader();
    try {
      const transforms = new Float32Array([...translate(0, 0, 0), ...translate(4, 0, 0), ...translate(8, 0, 0)]);
      const result = exportGLTF(sceneFromRenderItems([{ geometry: box, material, instanceTransforms: transforms }]), { binary: false });
      const json = JSON.parse(new TextDecoder().decode(bytesOf(result.data)));
      expect(json.extensionsUsed).toContain("EXT_mesh_gpu_instancing");
      expect(json.meshes).toHaveLength(1);
      const asset = await loader.load({ url: dataUrl(bytesOf(result.data), "model/gltf+json"), type: "gltf" }, new LoadContext());
      try {
        const geometry = worldGeometry(asset);
        expect(geometry.triangles).toBe(3 * box.indexBuffer!.data.length / 3);
        expectBounds(bounds(geometry.points), { min: [-0.5, -0.5, -0.5], max: [8.5, 0.5, 0.5] });
      } finally { loader.dispose(asset); }
    } finally { box.dispose(); material.dispose(); }
  });

  it("OBJ round-trips triangle count, bounds and the MTL diffuse colours", async () => {
    const f = fixture();
    const loader = new OBJLoader();
    try {
      const result = exportOBJ(sceneFromRenderItems(f.items, { instances: "expand" }));
      const text = new TextDecoder().decode(bytesOf(result.data));
      expect(text.split("\n").filter((line) => line.startsWith("f ")).length).toBe(f.triangles);
      const mtl = result.dependencies.find((dependency) => dependency.name.endsWith(".mtl"))!;
      const library = new TextDecoder().decode(bytesOf(mtl.data));
      expect(library).toMatch(/newmtl red-paint/);
      expect(library).toMatch(/Kd 0\.8\d* 0\.1\d* 0\.1\d*/);
      // The OBJ names its library with mtllib; hand the loader the MTL the exporter returned beside it.
      const request = { url: dataUrl(bytesOf(result.data), "model/obj"), type: "obj", materialLibraries: { [mtl.name]: library } };
      const asset = await loader.load(request, new LoadContext());
      try {
        const geometry = worldGeometry(asset);
        expect(geometry.triangles).toBe(f.triangles);
        expectBounds(bounds(geometry.points), f.expected);
        const red = asset.materials.find((material) => (material.sourceName ?? material.name) === "red-paint")!;
        expect(red.baseColorFactor[0]).toBeCloseTo(0.8, 4);
        expect(red.baseColorFactor[1]).toBeCloseTo(0.1, 4);
      } finally { loader.dispose(asset); }
    } finally { f.dispose(); }
  });

  it.each([true, false])("STL (binary=%s) round-trips triangle count and bounds", (binary) => {
    const f = fixture();
    try {
      const result = exportSTL(sceneFromRenderItems(f.items, { instances: "expand" }), { binary });
      const mesh = parseSTL(bytesOf(result.data));
      expect(mesh.format).toBe(binary ? "binary" : "ascii");
      expect(mesh.indices.length / 3).toBe(f.triangles);
      expectBounds(bounds(triples(mesh.positions)), f.expected);
    } finally { f.dispose(); }
  });

  it.each(["ascii", "binary_little_endian", "binary_big_endian"] as const)("PLY (%s) round-trips vertex count, triangle count and bounds", (format) => {
    const f = fixture();
    try {
      const result = exportPLY(sceneFromRenderItems(f.items, { instances: "expand" }), { format });
      const mesh = parsePLY(bytesOf(result.data));
      expect(mesh.format).toBe(format);
      expect(mesh.positions.length / 3).toBe(f.box.vertexBuffer.vertexCount + 3);
      expect(mesh.indices.length / 3).toBe(f.triangles);
      expectBounds(bounds(triples(mesh.positions)), f.expected);
    } finally { f.dispose(); }
  });

  it("USDZ round-trips triangle count and bounds through the USD loader", async () => {
    const f = fixture();
    const loader = new USDLoader();
    try {
      const result = exportUSDZ(sceneFromRenderItems(f.items, { instances: "expand" }));
      const bytes = bytesOf(result.data);
      // A USDZ package is a ZIP archive: local file header signature PK\x03\x04.
      expect(Array.from(bytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
      const asset = await loader.load({ url: dataUrl(bytes, "model/vnd.usdz+zip"), type: "usdz" }, new LoadContext());
      try {
        const geometry = worldGeometry(asset);
        expect(geometry.triangles).toBe(f.triangles);
        expectBounds(bounds(geometry.points), f.expected);
      } finally { loader.dispose(asset); }
    } finally { f.dispose(); }
  });

  it("expanding instances writes every copy to a format without instancing", () => {
    const box = Geometry.box();
    const material = new PBRMaterial({ baseColor: [1, 1, 1, 1] });
    try {
      const transforms = new Float32Array([...translate(0, 0, 0), ...translate(4, 0, 0), ...translate(8, 0, 0)]);
      const item: RenderItem = { geometry: box, material, instanceTransforms: transforms };
      const perBox = box.indexBuffer!.data.length / 3;
      const expanded = parseSTL(bytesOf(exportSTL(sceneFromRenderItems([item], { instances: "expand" })).data));
      expect(expanded.indices.length / 3).toBe(3 * perBox);
      expectBounds(bounds(triples(expanded.positions)), { min: [-0.5, -0.5, -0.5], max: [8.5, 0.5, 0.5] });
      // Retained instances must produce the same world-space facets.
      const kept = exportSTL(sceneFromRenderItems([item]));
      expect(parseSTL(bytesOf(kept.data)).positions).toEqual(expanded.positions);
      expect(kept.warnings.map((warning) => warning.code)).not.toContain("UNSUPPORTED_PROPERTY");
    } finally { box.dispose(); material.dispose(); }
  });
});
