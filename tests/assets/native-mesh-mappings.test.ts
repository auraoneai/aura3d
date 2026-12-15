import { describe, expect, it, vi } from "vitest";
import { createGLTFRenderResources } from "../../packages/assets/src/GLTFRenderResources";
import { LoadContext } from "../../packages/assets/src/LoadContext";
import { OBJLoader } from "../../packages/assets/src/OBJLoader";
import { parseMTL } from "../../packages/assets/src/loaders/MTLFormatLoader";
import { parsePLY, PLYLoader, parseSTL, STLLoader } from "../../packages/assets/src/loaders/MeshFormatLoaders";

const url = (input: Uint8Array | string) => `data:application/octet-stream;base64,${Buffer.from(input).toString("base64")}`;
const options = { propertyNameMapping: { px: "x" }, customPropertyMapping: { temperature: ["temp"], velocity: ["vy", "vx"] } };
function pointCloud(binary: boolean) {
  const header = ["ply", `format ${binary ? "binary_big_endian" : "ascii"} 1.0`, "element vertex 2",
    ...["px", "y", "z", "temp", "vx", "vy"].map((name) => "property float " + name), "end_header", ""].join("\n");
  const samples = [0, 1, 2, 0.125, 3, 4, 4, 5, 6, 0.875, -1, -2];
  if (!binary) return header + samples.join(" ");
  const bytes = new Uint8Array(header.length + samples.length * 4);
  bytes.set(new TextEncoder().encode(header));
  const view = new DataView(bytes.buffer);
  samples.forEach((v, i) => view.setFloat32(header.length + i * 4, v));
  return bytes;
}

describe("native mesh attribute and material mappings", () => {
  it.each([false, true])("packs custom point attributes into shader streams (binary %s)", async (binary) => {
    const source = pointCloud(binary);
    const loader = new PLYLoader(undefined, options);
    const mesh = loader.parse(source);
    expect(mesh.elements.vertex!.properties.px!.values).toEqual(new Float32Array([0, 4]));
    expect(mesh.customAttributes.temperature!.values).toEqual(new Float32Array([0.125, 0.875]));
    expect(mesh.customAttributes.velocity!.values).toEqual(new Float32Array([4, 3, -2, -1]));
    expect(mesh.diagnostics).toEqual([]);
    const asset = await loader.load({ url: url(source) }, new LoadContext());
    const resources = await createGLTFRenderResources(asset);
    try {
      const geometry = resources.geometryLibrary.get("ply")!;
      expect(geometry.topology).toBe("points");
      expect(geometry.vertexBuffer.getAttribute(1, "custom:temperature")).toEqual([0.875]);
      expect(geometry.vertexBuffer.getAttribute(0, "custom:velocity")).toEqual([4, 3]);
    } finally { resources.dispose(); loader.dispose(asset); }
  });

  it("rejects missing properties, alias collisions and excessive decoded bytes", () => {
    const source = pointCloud(false);
    expect(() => parsePLY(source, { ...options, customPropertyMapping: { velocity: ["absent"] } })).toThrow(/PLY_MAPPING/);
    expect(() => parsePLY(source, { propertyNameMapping: { px: "y" } })).toThrow(/PLY_MAPPING/);
    expect(() => parsePLY(source, { ...options, maxOutputBytes: 90 })).toThrow(/PLY_ALLOCATION_LIMIT/);
  });

  it("preserves inherited and override Magics patches and alpha without splitting the solid", async () => {
    const bytes = new Uint8Array(184);
    bytes.set([255, 255, ...new TextEncoder().encode("COLOR="), 128, 0, 255, 170]);
    const view = new DataView(bytes.buffer);
    view.setUint32(80, 2, true);
    for (const offset of [84, 134]) {
      view.setFloat32(offset + 8, 1, true);
      view.setFloat32(offset + 24, 1, true);
      view.setFloat32(offset + 40, 1, true);
    }
    view.setUint16(132, 0x8000, true);
    view.setUint16(182, 31 << 5, true);
    const mesh = parseSTL(bytes);
    expect(mesh.groups).toEqual([{ name: "binary", start: 0, count: 6 }]);
    expect(mesh.attributes).toEqual(new Uint16Array([0x8000, 992]));
    expect(mesh.colors![0]).toBeCloseTo(0.21586, 5);
    expect(mesh.colors!.slice(12)).toEqual(new Float32Array(Array(3).fill([0, 1, 0, 2 / 3]).flat()));
    expect(() => parseSTL(bytes, { maxOutputBytes: 240 })).toThrow(/STL_ALLOCATION_LIMIT/);
    const loader = new STLLoader();
    const asset = await loader.load({ url: url(bytes) }, new LoadContext());
    try {
      expect(asset.materials[0]!.alphaMode).toBe("BLEND");
      expect(asset.meshes[0]!.colors[3]![1]).toBe(1);
    } finally { loader.dispose(asset); }
  });

  const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const mtl = ["newmtl mesh", "Ns 48", `map_d -o .25 .5 -s 2 3 -clamp on ${image}`,
    `map_Bump -bm 0.35 ${image}`, "newmtl edge", `bump -bm 1.5 ${image}`].join("\n");
  const obj = ["v 0 0 0", "v 1 0 0", "v 1 1 0", "v 0 1 0", "vt 0 0", "vt 1 0", "vt 1 1", "vt 0 1",
    "g panel", "usemtl mesh", "f -4/1 -3/2 -2/3 -1/4", "g rim", "usemtl edge", "l 1/1 2/2", "g mark", "p 3", "curv 1 2"].join("\n");
  it("uses bounded caller budgets in inspection and acquisition", async () => {
    const loader = new OBJLoader(undefined, { maxVertices: 3 });
    expect(() => loader.inspect(obj)).toThrow(/attribute limit/);
    expect(() => loader.inspect(obj, "mesh", { maxVertices: 4, maxOutputVertices: 8 })).toThrow(/vertex limit/);
    await expect(loader.load({ url: url(obj), mtl, limits: { maxVertices: 4, maxTextureBytes: 3 } }, new LoadContext())).rejects.toThrow();
    await expect(loader.load({ url: url(obj), limits: { maxVertices: Infinity } }, new LoadContext())).rejects.toThrow(/maxVertices/);
    const controller = new AbortController();
    controller.abort();
    await expect(parseMTL(mtl).acquire({ signal: controller.signal })).rejects.toThrow();
  });
  it("renders an alpha-only material and propagates decoder errors", async () => {
    const library = parseMTL(`newmtl mask\nmap_d -clamp on ${image}`);
    await expect(library.acquire({ imageDecoder: () => { throw new Error("bad image"); } })).rejects.toThrow();
    const resources = await library.acquire({ imageDecoder: () => ({ width: 1, height: 1, data: new Uint8Array(4) }) });
    try {
      expect(resources.materialLibrary.get("mask")!.getParameter("u_alphaMapTexture")).toMatchObject({
        sampler: { addressU: "clamp-to-edge", addressV: "clamp-to-edge" }
      });
    } finally { resources.dispose(); }
  });
  it("shares map images between materials with identical standalone and OBJ bindings", async () => {
    const loader = new OBJLoader();
    const asset = await loader.load({ url: url(obj), mtl }, new LoadContext());
    expect(asset.meshes.map((m) => [m.name, m.topology, m.material])).toEqual([
      ["panel", "triangles", "mesh"], ["rim", "lines", "edge"], ["mark", "points", "edge"]]);
    expect(asset.loaderDiagnostics.unsupportedFeatures.join(" ")).toContain("curv");
    expect(asset.images).toHaveLength(1);
    expect(asset.materials[0]!.alphaMode).toBe("BLEND");
    expect(asset.materials[0]!.roughnessFactor).toBeCloseTo(0.2);
    const imageDecoder = vi.fn(() => ({ width: 1, height: 1, data: new Uint8Array([128, 90, 0, 255]) }));
    try {
      for (const resources of [await parseMTL(mtl).acquire({ imageDecoder }), await createGLTFRenderResources(asset, { imageDecoder })]) {
        const paint = resources.materialLibrary.get("mesh")!;
        const edge = resources.materialLibrary.get("edge")!;
        expect(paint.getParameter("u_bumpFactor")).toBeCloseTo(0.35);
        expect(edge.getParameter("u_bumpFactor")).toBe(1.5);
        expect(paint.getParameter("u_alphaMapTextureOffset")).toEqual([0.25, 0.5]);
        expect(paint.getParameter("u_alphaMapTextureScale")).toEqual([2, 3]);
        expect(edge.getParameter("u_alphaMapTexture")).toBeUndefined();
        expect(new Set(resources.textureLibrary.values()).size).toBe(1);
        const texture = [...resources.textureLibrary.values()][0]!;
        const dispose = vi.spyOn(texture, "dispose");
        resources.dispose(); resources.dispose();
        expect(dispose).toHaveBeenCalledTimes(1);
      }
      expect(imageDecoder).toHaveBeenCalledTimes(2);
    } finally { loader.dispose(asset); }
  });
});
