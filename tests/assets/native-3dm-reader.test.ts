import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { LoadContext } from "../../packages/assets/src/LoadContext";
import { createNative3dmDecoder, crc32 } from "../../packages/assets/src/loaders/Rhino3dmNative";
import { DEFAULT_RHINO_IMPORT_LIMITS, inspectRhinoArchive, parseRhinoArchive, RhinoLoader } from "../../packages/assets/src/loaders/RhinoLoader";
import { createBuiltinFormatRegistry } from "../../packages/assets/src/BuiltinFormatRegistry";

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`../../fixtures/formats/3dm/${name}`, import.meta.url)));
const decode = (bytes: Uint8Array, limits = DEFAULT_RHINO_IMPORT_LIMITS) =>
  createNative3dmDecoder().decode(bytes, { limits, archiveVersion: inspectRhinoArchive(bytes).version });

describe("built-in 3DM reader on rhino3dm-written archives", () => {
  // fixtures/formats/3dm/scene-v{5..8}.3dm are written by the MIT rhino3dm (openNURBS) writer
  // (tools/formats-fixtures/models-row40.mjs), independent of this reader.
  it.each(["scene-v5.3dm", "scene-v6.3dm", "scene-v7.3dm", "scene-v8.3dm"])("reads meshes, Brep render meshes, materials and units of %s", async (name) => {
    const { document } = await decode(fixture(name));
    expect(document.metersPerUnit).toBe(0.001);
    expect(document.materials?.map((m) => m.name)).toEqual(["Orange", "Blue"]);
    expect(document.materials![0]!.diffuse![0]).toBeCloseTo(1); // sRGB 255,128,0 -> linear
    expect(document.materials![0]!.diffuse![1]).toBeCloseTo(0.2158, 3);
    expect(document.unsupportedObjects).toEqual([{ type: "curve", count: 1 }]);
    const byName = new Map(document.objects.map((o) => [o.name, o]));
    const grid = byName.get("ColorGrid")!;
    expect(grid.mesh!.positions).toHaveLength(64);
    expect(grid.mesh!.faces).toHaveLength(49);
    expect(grid.mesh!.positions[0]).toEqual([-500, -500, 0]);
    expect(grid.mesh!.positions[63]).toEqual([500, 500, 0]);
    // Vertex colours: red ramps with i, green with j, blue 64; alpha opaque.
    expect(grid.mesh!.colors![7]).toEqual([1, 0, 64 / 255, 1]);
    expect(grid.mesh!.colors![56]).toEqual([0, 1, 64 / 255, 1]);
    // Rhino v-up texture space is flipped to glTF v-down.
    expect(grid.mesh!.texcoords![0]).toEqual([0, 1]);
    expect(grid.mesh!.normals![0]).toEqual([0, 0, 1]);
    const pyramid = byName.get("Pyramid")!;
    expect(pyramid.materialIndex).toBe(0);
    expect(pyramid.mesh!.faces.map((f) => f.length)).toEqual([4, 3, 3, 3, 3]);
    const box = document.objects.findIndex((o) => o.name === "BrepBox");
    const faces = document.objects.filter((o) => o.parentIndex === box);
    expect(faces).toHaveLength(6);
    expect(faces.every((f) => f.materialIndex === 1 && f.mesh!.positions.length === 9)).toBe(true);
  });

  it("loads through RhinoLoader by default and through the built-in model format registry", async () => {
    const bytes = fixture("scene-v8.3dm");
    const url = `data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}`;
    const loader = new RhinoLoader();
    const asset = await loader.load({ url, type: "3dm" }, new LoadContext());
    expect(asset.rhino).toMatchObject({ archiveVersion: 80, metersPerUnit: 0.001 });
    expect(asset.meshes.length).toBeGreaterThanOrEqual(8);
    expect(asset.loaderDiagnostics.unsupportedFeatures.join(" ")).toMatch(/Unsupported 3DM curve: 1 object/);
    const grid = asset.meshes.find((m) => m.colors.length > 0)!;
    expect(grid.colors[7]).toEqual([1, 0, expect.closeTo(64 / 255, 6), 1]);
    loader.dispose(asset);

    const registry = createBuiltinFormatRegistry({ formats: ["3dm"] });
    const lease = await registry.load({ url, format: "3dm" }, new LoadContext());
    expect(lease.format).toBe("rhino");
    const resources = await lease.createGLTFRenderResources();
    expect(resources.scene.collectRenderables().length).toBeGreaterThanOrEqual(8);
    await lease.dispose();
  });
});

// ------------------------------------------------------------------ independent minimal writer
// Writes the openNURBS chunk layout for a version 80 archive with uncompressed and zlib mesh
// buffers, an instance definition placed twice, a hidden object and a layer material.
const u32 = (v: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b; };
const i32 = (v: number) => { const b = Buffer.alloc(4); b.writeInt32LE(v); return b; };
const i64 = (v: number) => { const b = Buffer.alloc(8); b.writeBigInt64LE(BigInt(v)); return b; };
const f64 = (...v: number[]) => Buffer.concat(v.map((x) => { const b = Buffer.alloc(8); b.writeDoubleLE(x); return b; }));
const f32 = (...v: number[]) => Buffer.concat(v.map((x) => { const b = Buffer.alloc(4); b.writeFloatLE(x); return b; }));
const byte = (v: number) => Buffer.of(v);
const long = (typecode: number, content: Buffer) => {
  const body = typecode & 0x8000 ? Buffer.concat([content, u32(crc32(content))]) : content;
  return Buffer.concat([u32(typecode), i64(body.length), body]);
};
const short = (typecode: number, value: number) => Buffer.concat([u32(typecode), i64(value)]);
const anon = (major: number, minor: number, content: Buffer) => long(0x40008000, Buffer.concat([i32(major), i32(minor), content]));
const wstr = (s: string) => s ? Buffer.concat([u32(s.length + 1), Buffer.from(s + "\0", "utf16le")]) : u32(0);
const uuid = (n: number) => Buffer.concat([u32(n), Buffer.alloc(12)]);
const uuidText = (n: number) => `${n.toString(16).padStart(8, "0")}-0000-0000-0000-000000000000`;
const object = (classId: string, data: Buffer) => {
  const hex = classId.replaceAll("-", "");
  const id = Buffer.concat([u32(parseInt(hex.slice(0, 8), 16)), Buffer.from([...Buffer.from(hex.slice(8, 12), "hex")].reverse()), Buffer.from([...Buffer.from(hex.slice(12, 16), "hex")].reverse()), Buffer.from(hex.slice(16), "hex")]);
  return long(0x00027ffa, Buffer.concat([long(0x0002fffb, id), long(0x0002fffc, data), short(0x80027fff, 0)]));
};
// WriteCompressedBuffer: size, CRC32 of the raw bytes, method, then raw bytes or a CRC'd chunk of zlib data.
const compressed = (data: Buffer, zlib: boolean) => data.length
  ? Buffer.concat([u32(data.length), u32(crc32(data)), byte(zlib ? 1 : 0), zlib ? long(0x40008000, deflateSync(data)) : data])
  : u32(0);
function mesh(points: number[][], faces: number[][], zlib: boolean, colors?: number[][]): Buffer {
  const header = Buffer.concat([byte(0x38), i32(points.length), i32(faces.length), f64(0, 1, 0, 1, 0, 1, 0, 1, 1, 1), f32(0, 0, 0, 0, 0, 0), f32(0, 0, 0, 0, 0, 0), f32(0, 0, 0, 0), i32(-1), byte(0), byte(0), byte(0), byte(0), byte(0)]);
  const faceArray = Buffer.concat([i32(4), ...faces.map((f) => Buffer.concat((f.length === 3 ? [...f, f[2]!] : f).map(u32)))]);
  const bufs = [
    compressed(f32(...points.flat()), zlib), compressed(Buffer.alloc(0), zlib), compressed(Buffer.alloc(0), zlib), compressed(Buffer.alloc(0), zlib),
    compressed(colors ? Buffer.concat(colors.map((c) => Buffer.from([...c, 0]))) : Buffer.alloc(0), zlib)
  ];
  return Buffer.concat([header, faceArray, ...bufs]);
}
function attributes(id: number, name: string, options: { layer?: number; material?: number; source?: number; visible?: boolean; mode?: number } = {}): Buffer {
  const items = [byte(1), wstr(name)];
  if (options.material !== undefined) items.push(byte(4), i32(options.material));
  if (options.visible === false) items.push(byte(11), byte(0));
  if (options.mode !== undefined) items.push(byte(12), byte(options.mode));
  if (options.source !== undefined) items.push(byte(16), byte(options.source));
  return long(0x02008072, Buffer.concat([byte(0x20), uuid(id), i32(options.layer ?? 0), ...items, byte(0)]));
}
const record = (classId: string, data: Buffer, attrs: Buffer) => long(0x20008070, Buffer.concat([short(0x82000071, 32), object(classId, data), attrs, short(0x8200007f, 0)]));
const MESH = "4ed7d4e4-e947-11d3-bfe5-0010830122f0", IREF = "f9cfb638-b9d4-4340-87e3-c56e7865d96a";
const table = (typecode: number, records: Buffer[]) => long(typecode, Buffer.concat([...records, short(0xffffffff, 0)]));

function writeArchive(options: { corruptCompressed?: boolean; cycle?: boolean } = {}): Uint8Array {
  const tri = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
  // 40 points so the zlib path carries a realistic buffer.
  const strip = Array.from({ length: 40 }, (_, i) => [i % 2, Math.floor(i / 2), 0]);
  const stripFaces = Array.from({ length: 19 }, (_, i) => [i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2]);
  const material = Buffer.concat([anon(1, 0, Buffer.concat([
    anon(1, 0, Buffer.concat([u32(8), wstr("Green")])), // ON_ModelComponent attributes: name bit only
    uuid(0), Buffer.from([0, 0, 0, 0]), Buffer.from([0, 255, 0, 0]), Buffer.alloc(16), f64(1, 0, 128, 0.25),
    anon(1, 0, i32(0))
  ]))]);
  const layer = Buffer.concat([byte(0x11), i32(0), i32(0), i32(0), i32(-1), i32(0), Buffer.alloc(4), Buffer.alloc(4), f64(0, 0), wstr("Default"), byte(1)]);
  const layerHidden = Buffer.concat([byte(0x11), i32(0), i32(1), i32(0), i32(-1), i32(0), Buffer.alloc(4), Buffer.alloc(4), f64(0, 0), wstr("Hidden"), byte(0)]);
  const idef = (id: number, name: string, members: number[]) => object("26f8bff6-2618-417f-a158-153d64a94989", anon(1, 0, Buffer.concat([
    long(0x40008002, Buffer.concat([i32(1), i32(0), byte(0), byte(1), uuid(id), byte(0), byte(0), byte(1), wstr(name)])),
    u32(0), anon(1, 0, Buffer.concat([u32(4), f64(1), wstr("")])), wstr(""), wstr(""), wstr(""), f64(0, 0, 0, 1, 1, 1),
    byte(1), i32(members.length), ...members.map(uuid), byte(0)
  ])));
  const xform = (tx: number, ty: number, tz: number) => f64(1, 0, 0, tx, 0, 1, 0, ty, 0, 0, 1, tz, 0, 0, 0, 1);
  const iref = (definition: number, x: number) => Buffer.concat([byte(0x10), uuid(definition), xform(x, 0, 0), f64(0, 0, 0, 1, 1, 1)]);
  const archive = Buffer.concat([
    Buffer.from("3D Geometry File Format       80", "ascii"),
    long(0x00000001, Buffer.from("aura3d test writer\0")),
    table(0x10000014, [short(0xa0000026, 2420412516)]),
    table(0x10000015, [long(0x20008031, Buffer.concat([i32(102), i32(4), f64(0.001, 0.01, 0), i32(0), i32(3), f64(1), wstr("")]))]),
    table(0x10000010, [long(0x20008040, object("60b5dbbc-e660-11d3-bfe4-0010830122f0", material))]),
    table(0x10000011, [
      long(0x20008050, object("95809813-e985-11d3-bfe5-0010830122f0", layer)),
      long(0x20008050, object("95809813-e985-11d3-bfe5-0010830122f0", layerHidden))
    ]),
    table(0x10000021, options.cycle
      ? [long(0x20008076, idef(100, "Loop", [12]))]
      : [long(0x20008076, idef(100, "Tile", [11]))]),
    table(0x10000013, [
      record(MESH, mesh(strip, stripFaces, true, strip.map((_, i) => [255, i * 6, 0])), attributes(1, "Strip")),
      record(MESH, mesh(tri, [[0, 1, 2]], false), attributes(11, "TileMember", { mode: 3, source: 3 })),
      ...(options.cycle ? [record(IREF, iref(100, 0), attributes(12, "Self", { mode: 3 }))] : []),
      record(IREF, iref(100, 5), attributes(20, "TileA", { material: 0, source: 1 })),
      record(IREF, iref(100, 9), attributes(21, "TileB")),
      record(MESH, mesh(tri, [[0, 1, 2]], false), attributes(30, "Hidden", { visible: false })),
      record(MESH, mesh(tri, [[0, 1, 2]], false), attributes(31, "OnHiddenLayer", { layer: 1 }))
    ]),
    long(0x00007fff, i64(0).subarray(0, 0))
  ]);
  const bytes = new Uint8Array(archive);
  if (options.corruptCompressed) {
    // Flip a byte inside the deflate payload of the first mesh's point buffer.
    const at = Buffer.from(bytes).indexOf(Buffer.from([0x78, 0x9c])) + 8;
    bytes[at] ^= 0xff;
  }
  return bytes;
}

describe("built-in 3DM reader on extrusions", () => {
  it("draws an ON_Extrusion from its mesh cache", async () => {
    const { document } = await decode(fixture("extrusion-v8.3dm"));
    expect(document.metersPerUnit).toBe(1);
    expect(document.unsupportedObjects).toEqual([]);
    const box = document.objects.find((o) => o.name === "ExtrudedBox")!;
    expect(box.mesh!.positions).toHaveLength(8);
    expect(box.mesh!.faces).toHaveLength(6);
    expect(box.mesh!.positions[6]).toEqual([1, 2, 3]);
  });
});

describe("built-in 3DM reader on independently written archives", () => {
  it("expands blocks with transforms and inherited materials, decompresses zlib buffers and skips hidden objects", async () => {
    const { document } = await decode(writeArchive());
    expect(document.metersPerUnit).toBe(1);
    const names = document.objects.map((o) => o.name);
    expect(names).toEqual(["Strip", "TileA", "TileMember", "TileB", "TileMember"]);
    const strip = document.objects[0]!;
    expect(strip.mesh!.positions).toHaveLength(40);
    expect(strip.mesh!.positions[39]).toEqual([1, 19, 0]);
    expect(strip.mesh!.colors![10]).toEqual([1, 60 / 255, 0, 1]);
    expect(strip.mesh!.faces).toHaveLength(19);
    // TileA uses the object material and passes it to the member through "material from parent".
    expect(document.objects[1]).toMatchObject({ materialIndex: 0, transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 0, 0, 1] });
    expect(document.objects[2]).toMatchObject({ parentIndex: 1, materialIndex: 0 });
    expect(document.objects[3]!.transform![12]).toBe(9);
    expect(document.objects[4]).toMatchObject({ parentIndex: 3 });
    expect(document.objects[4]!.materialIndex).toBeUndefined();
    expect(document.materials).toEqual([{ name: "Green", diffuse: [0, 1, 0], shininess: expect.closeTo(128 / 255, 6), transparency: 0.25 }]);
    expect(document.unsupportedObjects).toEqual([{ type: "hidden object", count: 2 }]);

    const parsed = await parseRhinoArchive(writeArchive(), createNative3dmDecoder());
    const gltf = JSON.parse(decodeURIComponent(parsed.gltfUrl.split(",")[1]!));
    expect(gltf.materials[0]).toMatchObject({ alphaMode: "BLEND", pbrMetallicRoughness: { baseColorFactor: [0, 1, 0, 0.75] } });
  });

  it("rejects corrupt compression, cycles, truncation, unsupported versions and limits with stable codes", async () => {
    await expect(decode(writeArchive({ corruptCompressed: true }))).rejects.toMatchObject({ code: expect.stringMatching(/RHINO_BAD_(COMPRESSION|CRC)/) });
    await expect(decode(writeArchive({ cycle: true }))).rejects.toMatchObject({ code: "RHINO_PARENT_CYCLE" });
    const bytes = writeArchive();
    await expect(decode(bytes.subarray(0, bytes.length - 12))).rejects.toMatchObject({ code: expect.stringMatching(/RHINO_(TRUNCATED|BAD_CHUNK)/) });
    await expect(decode(bytes, { ...DEFAULT_RHINO_IMPORT_LIMITS, maxVertices: 10 })).rejects.toMatchObject({ code: "RHINO_GEOMETRY_LIMIT" });
    const v3 = new Uint8Array(bytes); v3.set(Buffer.from("       3"), 24);
    await expect(decode(v3)).rejects.toMatchObject({ code: "RHINO_UNSUPPORTED_VERSION" });
    const badClass = new Uint8Array(fixture("scene-v8.3dm"));
    const at = Buffer.from(badClass).indexOf(Buffer.from([0xfb, 0xff, 0x02, 0x00])) + 12;
    badClass[at] ^= 0x01;
    await expect(decode(badClass)).rejects.toMatchObject({ code: "RHINO_BAD_CRC" });
  });
});
