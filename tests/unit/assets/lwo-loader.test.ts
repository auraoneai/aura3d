import { afterEach, describe, expect, it, vi } from "vitest";
import { createBuiltinFormatRegistry } from "../../../packages/assets/src/BuiltinFormatRegistry";
import type { GLTFAsset } from "../../../packages/assets/src/GLTFLoader";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { parseLWO } from "../../../packages/assets/src/loaders/LWOLoader";

const ascii = (s: string) => [...new TextEncoder().encode(s)];
const string = (s: string) => [...ascii(s), 0, ...(s.length % 2 ? [] : [0])];
const u16 = (v: number) => [v >> 8, v & 255];
const u32 = (v: number) => [...u16(v >>> 16), ...u16(v)];
const floats = (...values: number[]) => values.flatMap(v => {
  const data = new ArrayBuffer(4);
  new DataView(data).setFloat32(0, v);
  return [...new Uint8Array(data)];
});
function chunk(tag: string, body: number[], short = false) {
  return [...ascii(tag), ...(short ? u16 : u32)(body.length), ...body, ...(body.length % 2 ? [0] : [])];
}
const form = (tag: string, body: number[]) => chunk("FORM", [...ascii(tag), ...body]);

function fixture(version: string, image = false, tail: number[] = [], parent = 4) {
  const v3 = version === "LWO3";
  const object = (tag: string, body: number[]) => v3 ? form(tag, [...u32(0), ...u32(0), ...body]) : chunk(tag, body);
  const field = (tag: string, body: number[]) => chunk(tag, body, !v3);
  const map = (type: string, width: number, values: number[], seam = false) =>
    chunk(seam ? "VMAD" : "VMAP", [...ascii(type), ...u16(width), ...string("map"), ...u16(0), ...(seam ? u16(1) : []), ...floats(...values)]);
  const points = chunk("PNTS", floats(1, 0, 3, 2, 0, 3, 2, 1, 3, 1, 1, 3));
  const clip = string("textures/tile.png");
  return Uint8Array.from(form(version, [
    ...chunk("JUNK", [23]), ...chunk("TAGS", [...string("red"), ...string("blue")]),
    ...object("SURF", [...string("red"), ...string(""), ...field("COLR", [...floats(1, 0, 0), ...u16(0)]),
      ...(image ? field("BLOK", field("IMAG", u16(7))) : [])]),
    ...object("SURF", [...string("blue"), ...string(""), ...field("COLR", [...floats(0, 0, 1), ...u16(0)])]),
    ...(image ? object("CLIP", [...u32(7), ...(v3 ? object("STIL", clip) : field("STIL", clip))]) : []),
    ...chunk("LAYR", [...u16(4), ...u16(0), ...floats(1, 0, 3), ...string("base")]), ...points,
    ...chunk("POLS", [...ascii("FACE"), ...[3, 0, 1, 2, 3, 0, 2, 3].flatMap(u16)]),
    ...chunk("PTAG", [...ascii("SURF"), ...[0, 0, 1, 1].flatMap(u16)]),
    ...map("TXUV", 2, [0, 0]), ...map("TXUV", 2, [1, 1], true),
    ...map("RGB ", 3, [1, 0, 0]), ...map("RGB ", 3, [0, 1, 0], true),
    ...chunk("LAYR", [...u16(9), ...u16(0), ...floats(2, 0, 4), ...string("tip"), ...u16(parent)]), ...points,
    ...chunk("POLS", [...ascii("FACE"), ...u16(4), ...u32(0xff000000), ...[1, 2, 3].flatMap(u16)]), ...tail
  ]));
}

const url = "https://assets.test/model/a.lwo";
function serve(bytes: Uint8Array, image?: Uint8Array) {
  const native = globalThis.fetch;
  const mock = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
    if (String(input).startsWith("data:")) return native(input, options);
    if (String(input) === url) return new Response(Uint8Array.from(bytes).buffer);
    if (image && String(input) === "https://assets.test/model/textures/tile.png") return new Response(Uint8Array.from(image).buffer);
    return new Response("missing", { status: 404 });
  });
  vi.stubGlobal("fetch", mock);
  return mock;
}
afterEach(() => vi.unstubAllGlobals());

describe.each(["LWO2", "LWO3"])("%s LightWave object", version => {
  it("preserves parent-relative pivots, material groups, UV and vertex color seams", () => {
    const { gltf, polygonCount, dependencies } = parseLWO(fixture(version, true));
    expect(polygonCount).toBe(3);
    expect(dependencies).toEqual(["textures/tile.png"]);
    expect(gltf.scenes?.[0]?.nodes).toEqual([0]);
    expect(gltf.nodes?.[0]).toMatchObject({ translation: [1, 0, -3], children: [1] });
    expect(gltf.nodes?.[1]?.translation).toEqual([1, 0, -1]);
    expect(gltf.materials?.[0]?.pbrMetallicRoughness?.baseColorTexture?.index).toBe(0);
    expect(gltf.materials?.[1]?.pbrMetallicRoughness?.baseColorFactor).toEqual([0, 0, 1, 1]);
    const bytes = Buffer.from(gltf.buffers![0]!.uri!.split(",")[1]!, "base64");
    const read = (mesh: number, primitive: number, name: string, width: number) => {
      const index = gltf.meshes![mesh]!.primitives[primitive]!.attributes[name]!;
      const accessor = gltf.accessors![index]!;
      const offset = gltf.bufferViews![accessor.bufferView!]!.byteOffset!;
      return Array.from({ length: width }, (_, i) => bytes.readFloatLE(offset + 4 * i));
    };
    expect(read(0, 0, "TEXCOORD_0", 2)).toEqual([0, 1]);
    expect(read(0, 1, "TEXCOORD_0", 2)).toEqual([1, 0]);
    expect(read(0, 0, "COLOR_0", 4)).toEqual([1, 0, 0, 1]);
    expect(read(0, 1, "COLOR_0", 4)).toEqual([0, 1, 0, 1]);
    expect(read(1, 0, "POSITION", 3)).toEqual([-1, 0, 1]);
  });

  it("loads through the built-in adapter and releases the resulting glTF asset", async () => {
    serve(fixture(version));
    const lease = await createBuiltinFormatRegistry().load<GLTFAsset>({ url }, new LoadContext());
    expect(lease.asset.url).toBe(url);
    expect(lease.asset.meshes.map(mesh => mesh.positions.length)).toEqual([3, 3, 6]);
    expect(lease.asset.meshes[0]?.colors[0]).toEqual([1, 0, 0, 1]);
    expect(lease.asset.meshes[1]?.colors[0]).toEqual([0, 1, 0, 1]);
    expect(lease.asset.meshes[1]?.texcoords[0]).toEqual([1, 0]);
    await lease.dispose();
    expect(lease.asset.disposed).toBe(true);
  });

  it("rejects truncated nested chunks before any image request and never publishes partial output", async () => {
    const mock = serve(fixture(version, true, [...ascii("COLR"), ...u32(128), 0, 0]));
    await expect(createBuiltinFormatRegistry().load({ url }, new LoadContext())).rejects.toThrow(/truncated/);
    expect(mock).toHaveBeenCalledTimes(1);
    const valid = fixture(version);
    for (let i = 0; i < valid.length; i++) expect(() => parseLWO(valid.subarray(0, i))).toThrow(/LWO_INVALID/);
  });

  it("bounds geometry and rejects cyclic hierarchy", () => {
    expect(() => parseLWO(fixture(version), { maxElements: 8 })).toThrow(/limit/);
    expect(() => parseLWO(fixture(version), { maxDecodedBytes: 32 })).toThrow(/limit/);
    expect(() => parseLWO(fixture(version, false, [], 9))).toThrow(/cycle/);
  });

  it("embeds the resolved still image into the loaded surface", async () => {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
    serve(fixture(version, true), png);
    const lease = await createBuiltinFormatRegistry().load<GLTFAsset>({ url }, new LoadContext());
    expect(lease.asset.textures.length).toBe(1);
    await lease.dispose();
  });

  it("resolves images against the object URL and honors cancellation before fetch", async () => {
    const mock = serve(fixture(version, true));
    const registry = createBuiltinFormatRegistry();
    await expect(registry.load({ url, signal: AbortSignal.abort() }, new LoadContext())).rejects.toThrow();
    expect(mock).not.toHaveBeenCalled();
    await expect(registry.load({ url }, new LoadContext())).rejects.toThrow(/404/);
    expect(mock.mock.calls.map(([input]) => String(input))).toEqual([url, "https://assets.test/model/textures/tile.png"]);
  });
});
