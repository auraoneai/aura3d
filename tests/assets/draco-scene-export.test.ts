import { describe, expect, it, vi } from "vitest";
import { exportDRACO, exportDRACOScene, type AuraDracoEncoder } from "../../packages/assets/src/exporters/DRACOExporter";
import type { AuraExportScene } from "../../packages/assets/src/exporters/ExportContext";

const attributes = {
  POSITION: { itemSize: 3, values: new Float32Array([-1, 0, 0.02, 0.22, 1, 0, 1, 0.14, 0]) },
  TEXCOORD_0: { itemSize: 2, values: [0, 0, 0.5, 1, 1, 0] },
  _SOURCE: { itemSize: 1, values: Uint16Array.of(0, 1, 2) },
  _WEIGHT: { itemSize: 1, values: [0.75, 1, 0.25] }
} as const;
const triangle = { attributes, indices: [0, 1, 2] };
const points = { ...triangle, mode: "points" } as const;
const scene: AuraExportScene = {
  roots: [0], nodes: [{ mesh: 1, translation: [15, 0, 0] }],
  meshes: [{ name: "other", primitives: [points] }, { name: "selected", primitives: [triangle, points] }],
  sourceWarnings: [{ code: "SOURCE", message: "Snapshot warning" }]
};

describe("R187-497 standalone Draco scene export", () => {
  it.each(["triangles", "points"])("reopens %s with all source semantics and at most one quantization step of error", async (mode) => {
    const mesh = mode === "triangles";
    const result = await exportDRACOScene(scene, {
      mesh: mesh ? "selected" : 1, primitive: mesh ? 0 : 1, quantization: { POSITION: 10 }
    });
    expect(result.warnings.map(w => w.code)).toEqual(expect.arrayContaining(["SOURCE", "DRACO_SCENE_OMITTED", "DRACO_LOSSY_QUANTIZATION"]));
    expect(Object.keys(result.attributeIds).sort()).toEqual(Object.keys(attributes).sort());
    const descriptor = JSON.parse(new TextDecoder().decode(result.dependencies[0]!.data as Uint8Array));
    expect(descriptor.mode).toBe(mode);

    // Resolve every ID directly through the reference decoder, including the
    // two GENERIC attributes. Draco can reorder points during compression.
    const specifier = "draco3d";
    const imported = await import(specifier);
    const codec = await (imported.default ?? imported).createDecoderModule();
    const buffer = new codec.DecoderBuffer();
    const decoder = new codec.Decoder();
    const geometry = mesh ? new codec.Mesh() : new codec.PointCloud();
    const samples = new codec.DracoFloat32Array();
    try {
      const data = result.data as Uint8Array;
      buffer.Init(data, data.byteLength);
      expect(decoder.GetEncodedGeometryType(buffer)).toBe(mesh ? codec.TRIANGULAR_MESH : codec.POINT_CLOUD);
      const status = mesh ? decoder.DecodeBufferToMesh(buffer, geometry) : decoder.DecodeBufferToPointCloud(buffer, geometry);
      expect(status.ok()).toBe(true);
      expect(geometry.num_points()).toBe(3);
      if (mesh) expect(geometry.num_faces()).toBe(1);
      expect(geometry.num_attributes()).toBe(Object.keys(attributes).length);
      const read = (name: keyof typeof attributes) => {
        const { id, itemSize } = descriptor.attributes[name];
        expect(id).toBe(result.attributeIds[name]);
        const attribute = decoder.GetAttributeByUniqueId(geometry, id);
        expect(attribute.num_components()).toBe(itemSize);
        expect(decoder.GetAttributeFloatForAllPoints(geometry, attribute, samples)).toBe(true);
        expect(samples.size()).toBe(3 * itemSize);
        return Array.from({ length: samples.size() }, (_, i) => samples.GetValue(i) as number);
      };
      const order = read("_SOURCE");
      expect([...order].sort()).toEqual([0, 1, 2]);
      for (const name of ["POSITION", "TEXCOORD_0", "_WEIGHT"] as const) {
        const { itemSize, values } = attributes[name];
        const errors = read(name).map((value, i) => Math.abs(value - values[order[Math.floor(i / itemSize)]! * itemSize + i % itemSize]!));
        expect(Math.max(...errors)).toBeLessThanOrEqual(name === "POSITION" ? 2 / (2 ** 10 - 1) : 0);
      }
    } finally {
      for (const value of [samples, geometry, decoder, buffer]) codec.destroy(value);
    }
  });

  it("rejects missing, ambiguous and invalid selections and malformed data before loading", async () => {
    const encoder = vi.fn(async () => { throw new Error("must not load"); });
    await expect(exportDRACOScene(scene, { encoder })).rejects.toMatchObject({ code: "DRACO_AMBIGUOUS_MESH" });
    await expect(exportDRACOScene(scene, { encoder, mesh: "absent" })).rejects.toMatchObject({ code: "DRACO_INVALID_MESH" });
    await expect(exportDRACOScene({ ...scene, meshes: [scene.meshes![0]!, scene.meshes![0]!] }, { encoder, mesh: "other" }))
      .rejects.toMatchObject({ code: "DRACO_AMBIGUOUS_MESH" });
    await expect(exportDRACOScene(scene, { encoder, mesh: 1 })).rejects.toMatchObject({ code: "DRACO_AMBIGUOUS_PRIMITIVE" });
    await expect(exportDRACOScene(scene, { encoder, mesh: 1, primitive: -1 })).rejects.toMatchObject({ code: "DRACO_INVALID_PRIMITIVE" });
    await expect(exportDRACO({ ...triangle, indices: [0, 1, 3] }, { encoder })).rejects.toMatchObject({ code: "DRACO_INVALID_INDICES" });
    expect(encoder).not.toHaveBeenCalled();
  });

  it("reports loader failures and cancels pending initialization without encoding late results", async () => {
    const cause = new Error("missing wasm");
    await expect(exportDRACO(triangle, { encoder: async () => { throw cause; } }))
      .rejects.toMatchObject({ code: "DRACO_ENCODER_UNAVAILABLE", cause });
    const early = new AbortController();
    await expect(exportDRACO(triangle, {
      signal: early.signal, encoder: async () => { early.abort(); throw cause; }
    })).rejects.toMatchObject({ code: "EXPORT_CANCELLED" });
    const controller = new AbortController();
    let finish!: (value: AuraDracoEncoder) => void;
    const encoder = vi.fn(() => new Promise<AuraDracoEncoder>(resolve => { finish = resolve; }));
    const result = exportDRACOScene(scene, { mesh: 0, encoder, signal: controller.signal });
    expect(encoder).toHaveBeenCalledWith(controller.signal);
    controller.abort();
    await expect(result).rejects.toMatchObject({ code: "EXPORT_CANCELLED" });
    const encode = vi.fn();
    finish({ encode });
    await Promise.resolve();
    expect(encode).not.toHaveBeenCalled();
  });
});
