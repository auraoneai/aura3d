import { afterEach, describe, expect, it, vi } from "vitest";

// Count evaluations of on-demand parser modules. A vitest module factory
// runs the first time the module is imported, so the counters prove that a
// parser is imported by the first load of its format and not before.
const imports = vi.hoisted(() => ({ fbx: 0, legacy: 0 }));
const objImports = vi.hoisted(() => ({ count: 0 }));
vi.mock("../../../packages/assets/src/builtin-formats/obj", async (original) => { objImports.count++; return original(); });
vi.mock("../../../packages/assets/src/builtin-formats/fbx", async (original) => { imports.fbx += 1; return original(); });
vi.mock("../../../packages/assets/src/builtin-formats/legacy", async (original) => { imports.legacy += 1; return original(); });

import { createBuiltinFormatRegistry } from "../../../packages/assets/src/BuiltinFormatRegistry";
import {
  assertBuiltinModelFormatMetadata, BUILTIN_MODEL_FORMATS, findBuiltinModelFormat, isBuiltinModelFormat, resolveBuiltinModelFormat
} from "../../../packages/assets/src/BuiltinModelFormats";
import { createDefaultFormatRegistry } from "../../../packages/assets/src/FormatRegistry";
import type { GLTFAsset } from "../../../packages/assets/src/GLTFLoader";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { loadRenderableAsset } from "../../../packages/assets/src/loadRenderableAsset";
import { NATIVE_FORMAT_CATALOG } from "../../../packages/assets/src/loaders/NativeFormatCatalog";
import { readFileSync } from "node:fs";
import { CATALOG_SCENE_FIXTURES } from "../../fixtures/native-capabilities/catalog-scenes";

/** The repository's native conformance fixtures; the 3MF entry is a real stored-ZIP package. */
const MANIFEST = JSON.parse(readFileSync("tests/fixtures/native-capabilities/manifest.json", "utf8")) as {
  readonly fixtures: readonly { readonly id: string; readonly format: string; readonly dataBase64: string; readonly expected: { readonly outcome: string } }[];
};
const fixtureBytes = (id: string): Uint8Array => Uint8Array.from(Buffer.from(MANIFEST.fixtures.find((fixture) => fixture.id === id)!.dataBase64, "base64"));

/** One independently encoded MD2 triangle and frame (IDP2 version 8), with no skins or GL commands. */
function triangleMD2(): Uint8Array {
  const headerSize = 68, uvOffset = headerSize, triangleOffset = uvOffset + 3 * 4, frameOffset = triangleOffset + 12, frameSize = 40 + 3 * 4, endOffset = frameOffset + frameSize;
  const bytes = new Uint8Array(endOffset);
  const view = new DataView(bytes.buffer);
  [0x32504449, 8, 16, 16, frameSize, 0, 3, 3, 1, 0, 1, headerSize, uvOffset, triangleOffset, frameOffset, endOffset, endOffset]
    .forEach((value, index) => view.setInt32(index * 4, value, true));
  [[0, 0], [16, 0], [0, 16]].forEach(([u, v], index) => { view.setInt16(uvOffset + index * 4, u!, true); view.setInt16(uvOffset + index * 4 + 2, v!, true); });
  [0, 1, 2].forEach((index) => {
    view.setUint16(triangleOffset + index * 2, index, true);
    view.setUint16(triangleOffset + 6 + index * 2, index, true);
    view.setFloat32(frameOffset + index * 4, 1, true);
  });
  bytes.set(new TextEncoder().encode("frame0"), frameOffset + 24);
  bytes.set([0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0], frameOffset + 40);
  return bytes;
}

afterEach(() => vi.unstubAllGlobals());

// Every fixture is one triangle (0,0,0) (2,0,0) (0,1,0), written here from the format's public description.
const OBJ = "o tri\nv 0 0 0\nv 2 0 0\nv 0 1 0\nf 1 2 3\n";
const PLY = ["ply", "format ascii 1.0", "element vertex 3", "property float x", "property float y", "property float z",
  "element face 1", "property list uchar int vertex_indices", "end_header", "0 0 0", "2 0 0", "0 1 0", "3 0 1 2", ""].join("\n");
const FBX = `FBXHeaderExtension: { FBXVersion: 7400 }
GlobalSettings: { Properties70: { P: "UnitScaleFactor", "double", "Number", "", 100 } }
Objects: {
 Geometry: 1, "Geometry::Tri", "Mesh" {
  Vertices: *9 { a: 0,0,0,2,0,0,0,1,0 }
  PolygonVertexIndex: *3 { a: 0,1,-3 }
 }
 Model: 2, "Model::Tri", "Mesh" { }
}
Connections: { C: "OO", 1,2 }
`;
const VRML = "#VRML V2.0 utf8\nShape { geometry IndexedFaceSet { coord Coordinate { point [ 0 0 0, 2 0 0, 0 1 0 ] } coordIndex [ 0, 1, 2, -1 ] } }\n";

function binarySTL(): Uint8Array {
  const bytes = new Uint8Array(84 + 50);
  const view = new DataView(bytes.buffer);
  view.setUint32(80, 1, true);
  [0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 1, 0].forEach((value, index) => view.setFloat32(84 + index * 4, value, true));
  return bytes;
}

/** One occupied cell, MagicaVoxel version 200. */
function oneVoxel(): Uint8Array {
  const bytes = new Uint8Array(64);
  const view = new DataView(bytes.buffer);
  const tag = (offset: number, value: string) => { for (let index = 0; index < value.length; index += 1) bytes[offset + index] = value.charCodeAt(index); };
  tag(0, "VOX "); view.setUint32(4, 200, true);
  tag(8, "MAIN"); view.setUint32(16, 44, true);
  tag(20, "SIZE"); view.setUint32(24, 12, true); view.setUint32(32, 1, true); view.setUint32(36, 1, true); view.setUint32(40, 1, true);
  tag(44, "XYZI"); view.setUint32(48, 8, true); view.setUint32(56, 1, true);
  bytes.set([0, 0, 0, 1], 60);
  return bytes;
}

function serve(files: Readonly<Record<string, string | Uint8Array>>): ReturnType<typeof vi.fn> {
  const nativeFetch = globalThis.fetch;
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("data:")) return nativeFetch(input, init);
    const body = files[new URL(url).pathname];
    return Promise.resolve(body === undefined ? new Response("missing", { status: 404 }) : new Response(typeof body === "string" ? body : Uint8Array.from(body).buffer as ArrayBuffer));
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function summarize(asset: GLTFAsset): { vertices: number; min: number[]; max: number[] } {
  const points = asset.meshes.flatMap((mesh) => mesh.positions);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const point of points) for (let axis = 0; axis < 3; axis += 1) {
    min[axis] = Math.min(min[axis]!, point[axis]!); max[axis] = Math.max(max[axis]!, point[axis]!);
  }
  return { vertices: points.length, min, max };
}

describe("built-in model format registry", () => {
  it("registers glTF and every built-in parser of the native catalog without importing one", () => {
    const registry = createBuiltinFormatRegistry();
    const catalog = NATIVE_FORMAT_CATALOG.filter((entry) => entry.rootModel && entry.codec === "built-in");
    expect(BUILTIN_MODEL_FORMATS.map((entry) => entry.id).sort()).toEqual(catalog.map((entry) => entry.id).sort());
    expect(registry.list()).toEqual(["gltf", ...BUILTIN_MODEL_FORMATS.map((entry) => entry.id)]);
    expect(registry.list()).not.toContain("rhino");
    for (const entry of catalog) {
      // The data-only table must agree with the catalog the parsers are documented by.
      expect(findBuiltinModelFormat(entry.id)?.extensions, entry.id).toEqual(entry.extensions);
      for (const extension of entry.extensions) {
        const adapter = registry.select({ url: `/models/part.${extension.toUpperCase()}?v=1#a` });
        expect(adapter.id, extension).toBe(entry.id);
        expect(typeof adapter.buildGLTFResources, extension).toBe("function");
      }
    }
    expect(registry.select({ url: "/models/robot.glb" }).id).toBe("gltf");
    expect(imports).toEqual({ fbx: 0, legacy: 0 });
  });

  it("leaves the glTF-only registry unchanged for applications that pass it explicitly", () => {
    expect(createDefaultFormatRegistry().list()).toEqual(["gltf"]);
  });

  it("shares one OBJ initialization and keeps the glTF-only registry isolated (551)", async () => {
    const fetch = serve({ "/a.obj": OBJ, "/b.obj": OBJ });
    const registry = createBuiltinFormatRegistry();
    const first = await loadRenderableAsset("https://assets.test/a.obj", { formatRegistry: registry });
    const second = await loadRenderableAsset("https://assets.test/b.obj", { formatRegistry: registry });
    try {
      expect([first.selectedFormat, second.selectedFormat]).toEqual(["obj", "obj"]);
      expect(objImports.count).toBe(1);
      const before = fetch.mock.calls.length;
      await expect(loadRenderableAsset("https://assets.test/a.obj", { formatRegistry: createDefaultFormatRegistry() })).rejects.toThrow();
      expect(fetch.mock.calls.length).toBe(before);
      expect(objImports.count).toBe(1);
    } finally {
      await first.dispose?.();
      await second.dispose?.();
    }
  });

  it("imports a parser module on the first load of its format, once", async () => {
    serve({ "/a.stl": binarySTL(), "/a.fbx": FBX, "/b.fbx": FBX, "/a.wrl": VRML });
    const registry = createBuiltinFormatRegistry();
    const stl = await registry.load<GLTFAsset>({ url: "https://assets.test/a.stl" }, new LoadContext());
    expect(summarize(stl.asset).vertices).toBe(3);
    expect(imports).toEqual({ fbx: 0, legacy: 0 });
    const first = await registry.load<GLTFAsset>({ url: "https://assets.test/a.fbx" }, new LoadContext());
    expect(imports).toEqual({ fbx: 1, legacy: 0 });
    const second = await registry.load<GLTFAsset>({ url: "https://assets.test/b.fbx" }, new LoadContext());
    const other = await createBuiltinFormatRegistry().load<GLTFAsset>({ url: "https://assets.test/a.fbx" }, new LoadContext());
    expect(imports).toEqual({ fbx: 1, legacy: 0 });
    const vrml = await registry.load<GLTFAsset>({ url: "https://assets.test/a.wrl" }, new LoadContext());
    expect(imports).toEqual({ fbx: 1, legacy: 1 });
    for (const lease of [stl, first, second, other, vrml]) await lease.dispose();
  });

  it.each([
    ["obj", "/tri.obj", OBJ, [0, 0, 0], [2, 1, 0]],
    ["stl", "/tri.stl", binarySTL(), [0, 0, 0], [2, 1, 0]],
    ["ply", "/tri.ply", PLY, [0, 0, 0], [2, 1, 0]],
    // UnitScaleFactor 100 is centimetres per unit times 100: one unit is one metre.
    ["fbx", "/tri.fbx", FBX, [0, 0, 0], [2, 1, 0]],
    ["vrml", "/tri.wrl", VRML, [0, 0, 0], [2, 1, 0]]
  ] as const)("loads %s through loadRenderableAsset with no registry: 3 vertices and the authored bounds", async (id, path, source, min, max) => {
    const fetchMock = serve({ [path]: source });
    const loaded = await loadRenderableAsset(`https://assets.test${path}`);
    try {
      expect(loaded.kind).toBe("native-format");
      expect(loaded.selectedFormat).toBe(id);
      expect(loaded.format?.gltfRenderable).toBe(true);
      const asset = loaded.format!.asset as GLTFAsset;
      const summary = summarize(asset);
      expect(summary.vertices).toBe(3);
      summary.min.forEach((value, axis) => expect(value).toBeCloseTo(min[axis]!, 5));
      summary.max.forEach((value, axis) => expect(value).toBeCloseTo(max[axis]!, 5));
      expect(asset.createScene().collectRenderables()).toHaveLength(1);
      expect(fetchMock.mock.calls.some(([input]) => String(input) === `https://assets.test${path}`)).toBe(true);
      await loaded.dispose!();
      expect(asset.disposed).toBe(true);
      expect(loaded.format?.disposed).toBe(true);
    } finally { await loaded.dispose?.(); }
  });

  // The repository's catalog fixtures (SVG, VTK, COLLADA, USDA, VRML, LDraw), each one triangle.
  it.each(CATALOG_SCENE_FIXTURES.map((fixture) => [fixture.format, fixture] as const))("loads the catalog %s fixture through the on-demand parser", async (_format, fixture) => {
    const registry = createBuiltinFormatRegistry();
    const lease = await registry.load<GLTFAsset>({ url: `data:${fixture.mediaType},${encodeURIComponent(fixture.source)}`, format: fixture.format }, new LoadContext(), { format: fixture.format });
    try {
      expect(lease.format).toBe(findBuiltinModelFormat(fixture.format)!.id);
      expect(lease.gltfRenderable).toBe(true);
      expect(summarize(lease.asset).vertices).toBeGreaterThanOrEqual(3);
      expect(lease.asset.createScene().collectRenderables().length).toBeGreaterThan(0);
    } finally { await lease.dispose(); }
  });

  // Point and toolpath formats that share the scientific parser module with VTK.
  it.each([
    ["xyz", "0 0 0\n1 0 0\n0 1 0\n", 3],
    ["pcd", ["# .PCD v0.7", "VERSION 0.7", "FIELDS x y z", "SIZE 4 4 4", "TYPE F F F", "COUNT 1 1 1", "WIDTH 3", "HEIGHT 1", "VIEWPOINT 0 0 0 1 0 0 0", "POINTS 3", "DATA ascii", "0 0 0", "1 0 0", "0 1 0", ""].join("\n"), 3],
    ["gcode", "G21\nG90\nG1 X0 Y0 Z0\nG1 X10 Y0 Z0\nG1 X10 Y10 Z0\n", 2]
  ] as const)("loads %s through the on-demand parser", async (format, source, minimumVertices) => {
    serve({ [`/part.${format}`]: source });
    const loaded = await loadRenderableAsset(`https://assets.test/part.${format}`);
    try {
      expect(loaded.selectedFormat).toBe(format);
      const asset = loaded.format!.asset as GLTFAsset;
      expect(summarize(asset).vertices).toBeGreaterThanOrEqual(minimumVertices);
      expect(asset.createScene().collectRenderables().length).toBeGreaterThan(0);
    } finally { await loaded.dispose?.(); }
  });

  it("loads the repository 3MF package and an MD2 file through the on-demand parsers", async () => {
    serve({ "/part.3mf": fixtureBytes("triangle-3mf-stored"), "/actor.md2": triangleMD2() });
    for (const [path, id] of [["/part.3mf", "model3mf"], ["/actor.md2", "md2"]] as const) {
      const loaded = await loadRenderableAsset(`https://assets.test${path}`);
      try {
        expect(loaded.selectedFormat, path).toBe(id);
        const asset = loaded.format!.asset as GLTFAsset;
        expect(summarize(asset).vertices, path).toBe(3);
        expect(asset.createScene().collectRenderables(), path).toHaveLength(1);
      } finally { await loaded.dispose?.(); }
    }
  });

  it("still loads glTF through the same default path", async () => {
    const positions = new Uint8Array(new Float32Array([0, 0, 0, 2, 0, 0, 0, 1, 0]).buffer);
    const gltf = JSON.stringify({
      asset: { version: "2.0" },
      buffers: [{ uri: `data:application/octet-stream;base64,${Buffer.from(positions).toString("base64")}`, byteLength: positions.length }],
      bufferViews: [{ buffer: 0, byteLength: positions.length }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [2, 1, 0] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0
    });
    serve({ "/tri.gltf": gltf });
    const loaded = await loadRenderableAsset("https://assets.test/tri.gltf");
    try {
      expect(loaded.kind).toBe("gltf");
      expect(summarize(loaded.gltf!).vertices).toBe(3);
    } finally { await loaded.dispose?.(); }
  });

  it("keeps the real adapter's version proof: a declared VOX version must match the file", async () => {
    serve({ "/one.vox": oneVoxel() });
    const registry = createBuiltinFormatRegistry({ formats: ["vox"] });
    const request = { url: "https://assets.test/one.vox" };
    const matching = await registry.load<GLTFAsset>(request, new LoadContext(), { formatMetadata: { adapter: "vox", version: "200" } });
    expect(summarize(matching.asset).vertices).toBeGreaterThan(0);
    await matching.dispose();
    await expect(registry.load(request, new LoadContext(), { formatMetadata: { adapter: "vox", version: "150" } })).rejects.toThrow(/VOX_VERSION_MISMATCH/);
    expect(() => registry.select(request, { formatMetadata: { adapter: "vox", version: "201" } })).toThrow(/Format version 201 is not supported/);
  });

  it("restricts formats, applies limits, extends an existing registry and rejects unknown names", async () => {
    const only = createBuiltinFormatRegistry({ formats: ["stl", ".OBJ", "glb"] });
    expect(only.list()).toEqual(["gltf", "obj", "stl"]);
    expect(() => only.select({ url: "/a.fbx" })).toThrow(/No native format adapter/);
    expect(() => createBuiltinFormatRegistry({ formats: ["3dm"] })).toThrow(/Not a built-in model format: 3dm/);
    expect(() => createBuiltinFormatRegistry({ limits: { maxFileBytes: 0 } })).toThrow(/maxFileBytes must be a positive safe integer/);

    const existing = createDefaultFormatRegistry();
    const generation = existing.generation;
    expect(createBuiltinFormatRegistry({ registry: existing, formats: ["ply"] })).toBe(existing);
    expect(existing.list()).toEqual(["gltf", "ply"]);
    expect(existing.generation).toBe(generation + 1);
    // Installing again does not collide with what is already registered.
    expect(createBuiltinFormatRegistry({ registry: existing }).list()).toHaveLength(BUILTIN_MODEL_FORMATS.length + 1);

    serve({ "/tri.stl": binarySTL(), "/tri.obj": OBJ, "/tri.ply": PLY, "/tri.fbx": FBX });
    // The file limit applies to every format, including the ones whose parser takes it from the request.
    const tiny = createBuiltinFormatRegistry({ limits: { maxFileBytes: 20 } });
    for (const name of ["tri.stl", "tri.obj", "tri.ply", "tri.fbx"]) {
      await expect(tiny.load({ url: `https://assets.test/${name}` }, new LoadContext()), name).rejects.toThrow(/limit|exceed|bytes|size/i);
    }
    // The same files load when the limit allows them.
    const roomy = createBuiltinFormatRegistry({ limits: { maxFileBytes: 4096 } });
    for (const name of ["tri.stl", "tri.obj", "tri.ply", "tri.fbx"]) {
      const lease = await roomy.load<GLTFAsset>({ url: `https://assets.test/${name}` }, new LoadContext());
      expect(summarize(lease.asset).vertices, name).toBe(3);
      await lease.dispose();
    }
    // A lower limit on the request is kept; the registry limit does not raise it.
    await expect(roomy.load({ url: "https://assets.test/tri.obj", maxBytes: 10 }, new LoadContext())).rejects.toThrow(/limit|exceed|bytes|size/i);
  });

  it("resolves and validates built-in formats from the data-only table", () => {
    expect(resolveBuiltinModelFormat({ url: "/models/part.stl?v=2" })?.id).toBe("stl");
    expect(resolveBuiltinModelFormat({ url: "/signed/9f3a", format: "fbx" })?.id).toBe("fbx");
    expect(resolveBuiltinModelFormat({ url: "/signed/9f3a", adapter: "collada" })?.id).toBe("collada");
    expect(resolveBuiltinModelFormat({ url: "/models/robot.glb" })).toBeUndefined();
    expect(resolveBuiltinModelFormat({ url: "/models/robot.glb", format: "glb" })).toBeUndefined();
    expect(resolveBuiltinModelFormat({ url: "data:model/stl;base64,AAAA" })).toBeUndefined();
    expect(findBuiltinModelFormat("chair.STL")?.id).toBe("stl");
    expect(findBuiltinModelFormat("dae")?.id).toBe("collada");
    expect(isBuiltinModelFormat("fbx")).toBe(true);
    expect(isBuiltinModelFormat(".GLB")).toBe(true);
    expect(isBuiltinModelFormat("3dm")).toBe(false);
    expect(isBuiltinModelFormat("blend")).toBe(false);
    const vox = findBuiltinModelFormat("vox")!;
    expect(() => assertBuiltinModelFormatMetadata(vox, { version: "200" })).not.toThrow();
    expect(() => assertBuiltinModelFormatMetadata(vox, { version: "201" })).toThrow(/Format version 201 is not supported by adapter vox/);
    expect(() => assertBuiltinModelFormatMetadata(vox, { adapter: "stl" })).toThrow(/No native format adapter registered for stl/);
    expect(() => assertBuiltinModelFormatMetadata(findBuiltinModelFormat("stl")!, { mediaType: "model/obj" })).toThrow(/Media type model\/obj is not supported by adapter stl/);
    expect(() => assertBuiltinModelFormatMetadata(findBuiltinModelFormat("stl")!, { mediaType: "model/stl" })).not.toThrow();
  });
});
