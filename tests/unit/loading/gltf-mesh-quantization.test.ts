import { describe, expect, it } from "vitest";
import { GLTFLoader, LoadContext } from "@aura3d/assets";
import { GltfBuilder } from "../../browser/parity-loading-gltf-fixtures";

/**
 * three.js r187 parity, loading step: `KHR_mesh_quantization`. Every component type the extension allows for POSITION,
 * NORMAL, TANGENT and TEXCOORD_n is loaded from a synthetic document and compared with the values the specification
 * defines: a normalized integer c becomes max(c / MAX, -1) for signed types and c / MAX for unsigned ones; a
 * non-normalized integer keeps its value.
 */
type Ints = Int8Array | Uint8Array | Int16Array | Uint16Array;
interface Attribute { readonly data: Ints; readonly normalized?: boolean }

function document(attributes: { position: Attribute; normal?: Attribute; tangent?: Attribute; uv?: Attribute }, declare = true): string {
  const builder = new GltfBuilder();
  const stride = (data: Ints, width: number) => Math.ceil((data.BYTES_PER_ELEMENT * width) / 4) * 4;
  const add = (attribute: Attribute, type: "VEC2" | "VEC3" | "VEC4", width: number, minMax = false) =>
    builder.accessor(attribute.data, type, { ...(attribute.normalized ? { normalized: true } : {}), minMax, byteStride: stride(attribute.data, width) });
  const primitive: Record<string, number> = { POSITION: add(attributes.position, "VEC3", 3, true) };
  if (attributes.normal) primitive.NORMAL = add(attributes.normal, "VEC3", 3);
  if (attributes.tangent) primitive.TANGENT = add(attributes.tangent, "VEC4", 4);
  if (attributes.uv) primitive.TEXCOORD_0 = add(attributes.uv, "VEC2", 2);
  const json = builder.build({
    ...(declare ? { extensionsUsed: ["KHR_mesh_quantization"], extensionsRequired: ["KHR_mesh_quantization"] } : {}),
    scenes: [{ nodes: [0] }],
    nodes: [{ name: "Quantized", mesh: 0 }],
    meshes: [{ name: "QuantizedMesh", primitives: [{ attributes: primitive }] }]
  });
  return `data:model/gltf+json;base64,${json.toString("base64")}`;
}

async function loadMesh(url: string) {
  const asset = await new GLTFLoader().load({ url, format: "gltf" }, new LoadContext());
  return asset.meshes[0]!;
}

const close = (actual: readonly (readonly number[])[], expected: readonly (readonly number[])[]) => {
  expect(actual.length).toBe(expected.length);
  actual.forEach((row, index) => row.forEach((value, component) => expect(value, `row ${index} component ${component}`).toBeCloseTo(expected[index]![component]!, 6)));
};

describe("KHR_mesh_quantization accessor types", () => {
  const positions: readonly [string, Ints, number][] = [
    ["BYTE", new Int8Array([-127, 0, 127, 64, -64, 1, 0, 0, 0]), 127],
    ["UNSIGNED_BYTE", new Uint8Array([0, 128, 255, 10, 20, 30, 1, 2, 3]), 255],
    ["SHORT", new Int16Array([-32767, 0, 32767, 1000, -1000, 5, 0, 0, 0]), 32767],
    ["UNSIGNED_SHORT", new Uint16Array([0, 32768, 65535, 1000, 2000, 3000, 1, 2, 3]), 65535]
  ];

  for (const [name, data, max] of positions) {
    it(`reads ${name} positions as plain integers and, when normalized, divided by ${max}`, async () => {
      const rows = (scale: number) => [0, 1, 2].map((vertex) => [0, 1, 2].map((component) => data[vertex * 3 + component]! / scale));
      close((await loadMesh(document({ position: { data } }))).positions, rows(1));
      close((await loadMesh(document({ position: { data, normalized: true } }))).positions, rows(max));
    });
  }

  it("reads normalized BYTE and SHORT normals and tangents", async () => {
    const position = { data: new Int16Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) };
    const byteMesh = await loadMesh(document({
      position,
      normal: { data: new Int8Array([0, 0, 127, 127, 0, 0, 0, -127, 0]), normalized: true },
      tangent: { data: new Int8Array([127, 0, 0, 127, 0, 127, 0, -127, 127, 0, 0, 127]), normalized: true }
    }));
    close(byteMesh.normals, [[0, 0, 1], [1, 0, 0], [0, -1, 0]]);
    close(byteMesh.tangents, [[1, 0, 0, 1], [0, 1, 0, -1], [1, 0, 0, 1]]);
    const shortMesh = await loadMesh(document({
      position,
      normal: { data: new Int16Array([0, 0, 32767, 32767, 0, 0, 0, -32767, 0]), normalized: true },
      tangent: { data: new Int16Array([32767, 0, 0, 32767, 0, 32767, 0, -32767, 32767, 0, 0, 32767]), normalized: true }
    }));
    close(shortMesh.normals, [[0, 0, 1], [1, 0, 0], [0, -1, 0]]);
    close(shortMesh.tangents, [[1, 0, 0, 1], [0, 1, 0, -1], [1, 0, 0, 1]]);
  });

  it("clamps the most negative normalized value to -1", async () => {
    const mesh = await loadMesh(document({
      position: { data: new Int16Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) },
      normal: { data: new Int8Array([-128, 0, 0, -128, 0, 0, -128, 0, 0]), normalized: true }
    }));
    close(mesh.normals, [[-1, 0, 0], [-1, 0, 0], [-1, 0, 0]]);
  });

  it("reads texture coordinates in every integer type, normalized or not", async () => {
    const position = { data: new Int16Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) };
    const cases: readonly [string, Ints, number][] = [
      ["BYTE", new Int8Array([0, 127, 64, 32, 127, 0]), 127],
      ["UNSIGNED_BYTE", new Uint8Array([0, 255, 128, 64, 255, 0]), 255],
      ["SHORT", new Int16Array([0, 32767, 4096, 1024, 32767, 0]), 32767],
      ["UNSIGNED_SHORT", new Uint16Array([0, 65535, 4096, 1024, 65535, 0]), 65535]
    ];
    for (const [name, data, max] of cases) {
      const rows = (scale: number) => [0, 1, 2].map((vertex) => [data[vertex * 2]! / scale, data[vertex * 2 + 1]! / scale]);
      close((await loadMesh(document({ position, uv: { data, normalized: true } }))).texcoords, rows(max));
      close((await loadMesh(document({ position, uv: { data } }))).texcoords, rows(1));
      expect(name).toBeTruthy();
    }
  });

  it("rejects integer positions in a document that does not declare the extension", async () => {
    await expect(loadMesh(document({ position: { data: new Int16Array([0, 0, 0, 1, 0, 0, 0, 1, 0]) } }, false)))
      .rejects.toThrow(/declare KHR_mesh_quantization/);
  });
});

describe("KHR_mesh_quantization morph targets", () => {
  it("reads SHORT and normalized BYTE morph-target displacements", async () => {
    const builder = new GltfBuilder();
    const position = builder.accessor(new Int16Array([0, 0, 0, 100, 0, 0, 0, 100, 0]), "VEC3", { minMax: true, byteStride: 8 });
    // Target 0: plain SHORT displacements. Target 1: normalized BYTE displacements (-1..1).
    const shortTarget = builder.accessor(new Int16Array([0, 0, 50, 0, 0, -50, 10, 20, 30]), "VEC3", { minMax: true, byteStride: 8 });
    const byteTarget = builder.accessor(new Int8Array([127, 0, 0, 0, -127, 0, 0, 0, 64]), "VEC3", { normalized: true, minMax: true, byteStride: 4 });
    const json = builder.build({
      extensionsUsed: ["KHR_mesh_quantization"],
      extensionsRequired: ["KHR_mesh_quantization"],
      scenes: [{ nodes: [0] }],
      nodes: [{ name: "Quantized", mesh: 0 }],
      meshes: [{ name: "QuantizedMesh", weights: [0, 0], primitives: [{ attributes: { POSITION: position }, targets: [{ POSITION: shortTarget }, { POSITION: byteTarget }] }] }]
    });
    const mesh = await loadMesh(`data:model/gltf+json;base64,${json.toString("base64")}`);
    expect(mesh.morphTargets).toHaveLength(2);
    close(mesh.morphTargets[0]!.positions, [[0, 0, 50], [0, 0, -50], [10, 20, 30]]);
    close(mesh.morphTargets[1]!.positions, [[1, 0, 0], [0, -1, 0], [0, 0, 64 / 127]]);
  });
});
