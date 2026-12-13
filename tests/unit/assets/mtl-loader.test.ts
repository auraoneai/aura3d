import { afterEach, describe, expect, it, vi } from "vitest";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { OBJLoader } from "../../../packages/assets/src/OBJLoader";
import { MTLLoader, parseMTL } from "../../../packages/assets/src/loaders/MTLFormatLoader";
import * as importers from "../../../packages/assets/src/importers";

afterEach(() => vi.unstubAllGlobals());

// Authored here from the MTL statement list: two materials, one with texture statements and options.
const MTL = `# car materials
newmtl paint
Kd 0.8 0.1 0.1
Ns 96
d 0.5
Ke 0.2 0.1 0
map_Kd -o 0.25 0.5 -s 2 4 -clamp on textures/paint.png
norm textures/paint normal.png
illum 2
map_Bump -bm 2.5 textures/bump.png

newmtl glass
Kd 0.2 0.4 0.6
Tr 0.75
`;

describe("MTL material libraries", () => {
  it("parses materials, factors, texture statements and their options", () => {
    const library = parseMTL(MTL, "https://assets.test/models/car.mtl");
    expect(library.materials.map((material) => material.name)).toEqual(["paint", "glass"]);
    const paint = library.get("paint")!;
    expect(paint.baseColor).toEqual([0.8, 0.1, 0.1, 0.5]);
    expect(paint.alphaMode).toBe("BLEND");
    expect(paint.metallic).toBe(0);
    // Ns 96 -> sqrt(2 / 98)
    expect(paint.roughness).toBeCloseTo(Math.sqrt(2 / 98), 10);
    expect(paint.emissive).toEqual([0.2, 0.1, 0]);
    expect(paint.baseColorTexture).toEqual({
      uri: "https://assets.test/models/textures/paint.png", reference: "textures/paint.png", offset: [0.25, 0.5], scale: [2, 4], clamp: true
    });
    // A path may contain spaces; it is the rest of the statement.
    expect(paint.normalTexture?.reference).toBe("textures/paint normal.png");
    expect(paint.normalTexture?.uri).toBe("https://assets.test/models/textures/paint%20normal.png");
    expect(paint.bumpTexture).toEqual({
      uri: "https://assets.test/models/textures/bump.png", reference: "textures/bump.png", offset: [0, 0], scale: [1, 1], clamp: false, bumpFactor: 2.5
    });
    expect(paint.unsupported).toEqual(["MTL illum is not mapped by the native loader"]);
    const glass = library.get("glass")!;
    // Tr is transparency: alpha = 1 - Tr.
    expect(glass.baseColor).toEqual([0.2, 0.4, 0.6, 0.25]);
    expect(glass.alphaMode).toBe("BLEND");
    expect(glass.unsupported).toEqual([]);
    expect(library.textures).toEqual(["https://assets.test/models/textures/paint.png", "https://assets.test/models/textures/paint%20normal.png", "https://assets.test/models/textures/bump.png"]);
    expect(library.get("missing")).toBeUndefined();
  });

  it("uses the documented defaults, handles comments and line continuations, and rejects malformed input", () => {
    const library = parseMTL("newmtl plain # trailing comment\nKd 1 \\\n 0.5 0\n");
    expect(library.get("plain")!.baseColor).toEqual([1, 0.5, 0, 1]);
    expect(library.get("plain")!.alphaMode).toBe("OPAQUE");
    expect(library.get("plain")!.emissive).toBeUndefined();
    expect(parseMTL("").materials).toEqual([]);
    expect(() => parseMTL("newmtl\n")).toThrow(/MTL line 1 newmtl must include a material name/);
    expect(() => parseMTL("newmtl a\nKd 1 0\n")).toThrow(/MTL line 2 Kd must contain three numeric components/);
    expect(() => parseMTL("newmtl a\nmap_Kd -bm 2 a.png\n", "https://assets.test/a.mtl")).toThrow(/bump-map multiplier/);
    // A relative texture path needs the library's URL to resolve against.
    expect(() => parseMTL("newmtl a\nmap_Kd a.png\n")).toThrow(/requires an absolute URI/);
    expect(parseMTL("newmtl a\nmap_Kd https://cdn.test/a.png\n").textures).toEqual(["https://cdn.test/a.png"]);
  });

  it("loads a library by URL without fetching its textures, and is exported from the importers entry", async () => {
    const requests: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => { requests.push(String(input)); return new Response(MTL); }));
    expect(importers.MTLLoader).toBe(MTLLoader);
    expect(importers.parseMTL).toBe(parseMTL);
    const loader = new MTLLoader();
    expect(loader.canLoad({ url: "/models/car.MTL?v=2" })).toBe(true);
    expect(loader.canLoad({ url: "/signed/abc", format: "mtl" })).toBe(true);
    expect(loader.canLoad({ url: "/models/car.obj" })).toBe(false);
    const progress: string[] = [];
    const library = await loader.load({ url: "https://assets.test/models/car.mtl", onProgress: (event) => progress.push(event.phase) }, new LoadContext());
    expect(requests).toEqual(["https://assets.test/models/car.mtl"]);
    expect(library.materials).toHaveLength(2);
    expect(library.get("paint")!.baseColorTexture!.uri).toBe("https://assets.test/models/textures/paint.png");
    expect(progress.at(-1)).toBe("complete");
    expect(loader.parse("newmtl x\nKd 0 1 0\n").get("x")!.baseColor).toEqual([0, 1, 0, 1]);
  });

  it("honours an aborted request and the caller's size limit", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(MTL)));
    const controller = new AbortController();
    controller.abort();
    await expect(new MTLLoader().load({ url: "https://assets.test/a.mtl" }, new LoadContext({ signal: controller.signal }))).rejects.toThrow();
    await expect(new MTLLoader().load({ url: "https://assets.test/a.mtl", maxBytes: 8 }, new LoadContext())).rejects.toThrow(/limit|exceed|bytes|size/i);
  });
});

describe("OBJ objects, groups, materials and relative indices", () => {
  // Two objects. The second has two groups with different materials and addresses
  // its vertices with negative (relative) indices, including a quad.
  const OBJ = ["mtllib lib.mtl",
    "o Left", "v 0 0 0", "v 1 0 0", "v 0 1 0", "usemtl red", "f 1 2 3",
    "o Right", "g wing", "v 5 0 0", "v 6 0 0", "v 5 1 0", "v 6 1 0", "usemtl blue", "f -4 -3 -1 -2",
    "g tip", "usemtl red", "f 4 5 6", ""].join("\n");

  it("preserves bounded mixed topology, per-group opacity and height textures (R187-576)", async () => {
    const loader = new OBJLoader();
    const source = [
      "v 0 0 0", "v 1 0 0", "v 1 1 0", "v 0 1 0",
      "vt 0 0", "vt 1 0", "vt 1 1", "vt 0 1",
      "g surface", "usemtl paint", "f -4/-4 -3/-3 -2/-2 -1/-1",
      "g edge", "usemtl trim", "l -4 -3 -2",
      "g marker", "p -1", "curv 0 1 1 2"
    ].join("\n");
    const height = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";
    const mtl = `newmtl paint\nd 0.5\nbump -bm 2.5 -o 0.25 0.5 -s 2 3 ${height}\nnewmtl trim\nKd 0 1 0\n`;
    const request = { url: `data:model/obj,${encodeURIComponent(source)}`, type: "obj", mtl };
    const limits = { maxSourceAttributes: 4, maxOutputVertices: 11 };
    expect(loader.inspect(source, "mixed", limits).diagnostics).toEqual(["OBJ curv is not mapped by the native loader"]);
    expect(() => loader.inspect(source, "mixed", { ...limits, maxSourceAttributes: 3 })).toThrow(/attribute limit/);
    expect(() => loader.inspect(source, "mixed", { maxOutputVertices: 6_000_001 })).toThrow(/maxOutputVertices/);
    await expect(loader.load({ ...request, geometryLimits: { ...limits, maxOutputVertices: 10 } }, new LoadContext())).rejects.toThrow(/vertex limit/);
    const standalone = parseMTL(mtl).get("paint")!;
    const asset = await loader.load({ ...request, geometryLimits: limits }, new LoadContext());
    try {
      expect(asset.meshes.map(mesh => [mesh.name, mesh.topology, mesh.material, mesh.indices?.length])).toEqual([
        ["surface", "triangles", "paint", 6], ["edge", "lines", "trim", 4], ["marker", "points", "trim", 1]
      ]);
      expect(asset.materials[0]).toMatchObject({
        name: "paint", alphaMode: standalone.alphaMode, baseColorFactor: standalone.baseColor,
        bump: { factor: standalone.bumpTexture?.bumpFactor, texture: { texCoord: 0, transform: {
          offset: standalone.bumpTexture?.offset, scale: standalone.bumpTexture?.scale
        } } }
      });
      expect(asset.materials[1]).toMatchObject({ name: "trim", alphaMode: "OPAQUE" });
      expect(asset.materials[1]?.bump).toBeUndefined();
    } finally { loader.dispose(asset); }
  });

  it("splits one mesh per object and group, binds each to its material, and resolves negative indices", async () => {
    const loader = new OBJLoader();
    const request = { url: `data:model/obj,${encodeURIComponent(OBJ)}`, type: "obj", materialLibraries: { "lib.mtl": "newmtl red\nKd 1 0 0\nnewmtl blue\nKd 0 0 1\n" } };
    const asset = await loader.load(request, new LoadContext());
    try {
      expect(asset.meshes.map((mesh) => mesh.name)).toEqual(["Left", "Right/wing", "Right/tip"]);
      expect(asset.meshes.map((mesh) => mesh.material)).toEqual(["red", "blue", "red"]);
      expect(asset.meshes.map((mesh) => (mesh.indices?.length ?? mesh.positions.length) / 3)).toEqual([1, 2, 1]);
      // f -4 -3 -1 -2 counts back from the last vertex declared so far: vertices 4, 5, 7, 6.
      const wing = asset.meshes[1]!;
      const used = new Set((wing.indices ?? wing.positions.map((_, index) => index)).map((index) => wing.positions[index]!.join(",")));
      expect([...used].sort()).toEqual(["5,0,0", "5,1,0", "6,0,0", "6,1,0"]);
      // "f 4 5 6" in the tip group addresses the same absolute vertices 4, 5, 6.
      const tip = asset.meshes[2]!;
      const tipUsed = new Set((tip.indices ?? tip.positions.map((_, index) => index)).map((index) => tip.positions[index]!.join(",")));
      expect([...tipUsed].sort()).toEqual(["5,0,0", "5,1,0", "6,0,0"]);
      expect(asset.materials.map((material) => `${material.name}:${material.baseColorFactor.join(",")}`)).toEqual(["red:1,0,0,1", "blue:0,0,1,1"]);
      const nodes: string[] = [];
      const scene = asset.createScene();
      scene.traverse((node) => { if (node.renderable) nodes.push(`${node.name}:${node.renderable.material}`); });
      scene.dispose();
      expect(nodes).toEqual(["Left:red", "Right/wing:blue", "Right/tip:red"]);
    } finally { loader.dispose(asset); }
  });

  it("rejects an index that points outside the vertices declared so far", async () => {
    const loader = new OBJLoader();
    const load = (source: string) => loader.load({ url: `data:model/obj,${encodeURIComponent(source)}`, type: "obj" }, new LoadContext());
    await expect(load("v 0 0 0\nv 1 0 0\nv 0 1 0\nf -4 -2 -1\n")).rejects.toThrow();
    await expect(load("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 4\n")).rejects.toThrow();
    await expect(load("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 0 1 2\n")).rejects.toThrow();
  });
});
