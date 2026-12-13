import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";
import type { GLTFDracoDecoderModule, GLTFDracoDecoderBuffer, GLTFDracoMesh, GLTFDracoStatus } from "../../../packages/assets/src/GLTFCompressionDecoders";
import { createDracoEncoder, exportDRACOFromScene, type AuraDracoEncoderModule } from "../../../packages/assets/src/exporters/DRACOExporter";
import type { AuraExportScene } from "../../../packages/assets/src/exporters/ExportContext";

type Decoder = InstanceType<GLTFDracoDecoderModule["Decoder"]> & {
  DecodeBufferToPointCloud(buffer: GLTFDracoDecoderBuffer, cloud: GLTFDracoMesh): GLTFDracoStatus;
};
type DecoderModule = Omit<GLTFDracoDecoderModule, "Decoder"> & {
  Decoder: new () => Decoder;
  PointCloud: new () => GLTFDracoMesh;
  POINT_CLOUD: number;
  destroy(object: unknown): void;
};
const draco = createRequire(import.meta.url)("draco3d") as {
  createEncoderModule(): Promise<AuraDracoEncoderModule>;
  createDecoderModule(): Promise<DecoderModule>;
};
const sourcePositions = [[0, 0, 0], [1, 0.3, 0], [0.25, 1, 0.1]];
const attributes = {
  POSITION: { itemSize: 3 as const, values: sourcePositions.flat() },
  _ID: { itemSize: 1 as const, values: Uint8Array.of(10, 20, 30) }
};
const scene: AuraExportScene = {
  roots: [0, 1], nodes: [{ mesh: 0 }, { mesh: 1 }],
  meshes: [
    { primitives: [{ mode: "triangles", attributes }] },
    { primitives: [{ mode: "points", attributes, indices: [2, 0, 1] }] }
  ]
};

it.each([0, 1])("R187-497 independently decodes the selected primitive of mesh %i", async (mesh) => {
  const loadEncoder = vi.fn(async () => createDracoEncoder(await draco.createEncoderModule()));
  const quantization = { POSITION: 10 };
  const result = await exportDRACOFromScene(scene, { mesh }, { loadEncoder, quantization });
  expect(loadEncoder).toHaveBeenCalledTimes(1);
  expect(Object.keys(result.attributeIds).sort()).toEqual(["POSITION", "_ID"]);
  expect(new Set(Object.values(result.attributeIds)).size).toBe(2);
  expect(JSON.parse(new TextDecoder().decode(result.dependencies[0]!.data as Uint8Array))).toMatchObject({
    mode: mesh === 0 ? "triangles" : "points",
    attributes: {
      POSITION: { id: result.attributeIds.POSITION, itemSize: 3, componentType: "Float32Array" },
      _ID: { id: result.attributeIds._ID, itemSize: 1, componentType: "Uint8Array" }
    }
  });

  const d = await draco.createDecoderModule();
  const decoder = new d.Decoder();
  const buffer = new d.DecoderBuffer();
  const geometry = mesh === 0 ? new d.Mesh() : new d.PointCloud();
  try {
    if (!(result.data instanceof Uint8Array)) throw new Error("expected Draco bytes");
    buffer.Init(result.data, result.data.byteLength);
    expect(decoder.GetEncodedGeometryType(buffer)).toBe(mesh === 0 ? d.TRIANGULAR_MESH : d.POINT_CLOUD);
    const status = mesh === 0 ? decoder.DecodeBufferToMesh(buffer, geometry) : decoder.DecodeBufferToPointCloud(buffer, geometry);
    expect(status.ok(), status.error_msg()).toBe(true);
    expect(geometry.num_points()).toBe(3);
    if (mesh === 0) expect(geometry.num_faces()).toBe(1);
    const read = (id: number, components: number): number[][] => {
      const attribute = decoder.GetAttributeByUniqueId(geometry, id);
      expect(attribute?.num_components()).toBe(components);
      const values = new d.DracoFloat32Array();
      try {
        expect(decoder.GetAttributeFloatForAllPoints(geometry, attribute!, values)).toBe(true);
        return Array.from({ length: geometry.num_points() }, (_, point) =>
          Array.from({ length: components }, (_, component) => values.GetValue(point * components + component)));
      } finally { d.destroy(values); }
    };
    const ids = read(result.attributeIds._ID!, 1).flat();
    expect([...ids].sort((a, b) => a - b)).toEqual([10, 20, 30]);
    const positions = read(result.attributeIds.POSITION!, 3);
    const maxError = Math.max(...positions.flatMap((position, i) =>
      position.map((component, j) => Math.abs(component - sourcePositions[ids[i]! / 10 - 1]![j]!))));
    expect(maxError).toBeLessThanOrEqual(1 / ((1 << quantization.POSITION) - 1));
  } finally { d.destroy(geometry); d.destroy(buffer); d.destroy(decoder); }
});

it("rejects an invalid selection before loading the codec", async () => {
  const loadEncoder = vi.fn(() => { throw new Error("codec unavailable"); });
  await expect(exportDRACOFromScene(scene, { mesh: 0, primitive: 1 }, { loadEncoder })).rejects.toMatchObject({ code: "DRACO_INVALID_PRIMITIVE" });
  expect(loadEncoder).not.toHaveBeenCalled();
  await expect(exportDRACOFromScene(scene, { mesh: 0 }, { loadEncoder })).rejects.toMatchObject({ code: "DRACO_ENCODER_UNAVAILABLE" });
  expect(loadEncoder).toHaveBeenCalledTimes(1);
});
