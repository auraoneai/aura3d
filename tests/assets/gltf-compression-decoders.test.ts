import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Geometry, Texture } from "@aura3d/rendering";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import {
  GLTFLoader,
  LoadContext,
  createGLTFRenderResources,
  transcodeKTX2BasisTexture,
  createDracoDecoder,
  createMeshoptDecoder,
  type GLTFDracoDecodeDescriptor,
  type GLTFDracoDecoderModule,
  type GLTFDracoNumericArray,
  type GLTFMeshoptDecodeDescriptor,
  type GLTFMeshoptDecoderModule
} from "../../packages/assets/src";

describe("glTF compression decoder hooks", () => {
  it("rejects malformed KTX2 before loading optional transcoder modules", async () => {
    await expect(transcodeKTX2BasisTexture(new Uint8Array([0, 1, 2]))).rejects.toThrow(/KTX2\/Basis input is missing the KTX2 identifier/);
  });
  it("decodes real installed Draco compressed bytes through the public injected helper", async () => {
    interface EncoderModule {
      POSITION: number;
      Mesh: new () => object;
      MeshBuilder: new () => {
        AddFloatAttributeToMesh(mesh: object, type: number, count: number, components: number, values: Float32Array): number;
        AddFacesToMesh(mesh: object, count: number, faces: Uint32Array): void;
      };
      Encoder: new () => { EncodeMeshToDracoBuffer(mesh: object, output: { GetValue(index: number): number }): number };
      DracoInt8Array: new () => { GetValue(index: number): number };
      destroy(object: object): void;
    }
    const specifier = "draco3d";
    const imported = await import(specifier);
    const factory = (imported.default ?? imported) as {
      createEncoderModule(): Promise<EncoderModule>;
      createDecoderModule(): Promise<GLTFDracoDecoderModule>;
    };
    const [encoderModule, decoderModule] = await Promise.all([factory.createEncoderModule(), factory.createDecoderModule()]);
    const mesh = new encoderModule.Mesh();
    const builder = new encoderModule.MeshBuilder();
    const encoder = new encoderModule.Encoder();
    const output = new encoderModule.DracoInt8Array();
    try {
      const attribute = builder.AddFloatAttributeToMesh(mesh, encoderModule.POSITION, 3, 3, new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
      builder.AddFacesToMesh(mesh, 1, new Uint32Array([0, 1, 2]));
      const length = encoder.EncodeMeshToDracoBuffer(mesh, output);
      expect(length).toBeGreaterThan(0);
      const compressed = Uint8Array.from({ length }, (_, index) => output.GetValue(index));
      const decoded = await createDracoDecoder(decoderModule)(compressed, {
        meshIndex: 0, primitiveIndex: 0, bufferViewIndex: 0, attributes: { POSITION: attribute }
      });
      expect(decoded.indices?.length).toBe(3);
      expect(decoded.attributes.POSITION?.map(point => point.join(",")).sort()).toEqual(["0,0,0", "0,1,0", "1,0,0"]);
      await expect(Promise.resolve().then(() => createDracoDecoder(decoderModule)(new Uint8Array([0, 1, 2]), {
        meshIndex: 2, primitiveIndex: 3, bufferViewIndex: 0, attributes: { POSITION: attribute }
      }))).rejects.toThrow(/glTF Draco primitive 2\/3/);
    } finally {
      for (const resource of [output, encoder, builder, mesh]) encoderModule.destroy(resource);
    }
  });
  it("decodes real installed Meshopt compressed bytes through the public injected helper", async () => {
    await MeshoptEncoder.ready;
    const original = new Uint8Array(new Float32Array([-1, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
    const encoded = MeshoptEncoder.encodeGltfBuffer(original, 3, 12, "ATTRIBUTES");
    const decode = createMeshoptDecoder(MeshoptDecoder);
    const descriptor = { bufferViewIndex: 7, count: 3, byteStride: 12, mode: "ATTRIBUTES" as const, filter: "NONE" as const };
    expect(await decode(encoded, descriptor)).toEqual(original);
    await expect(decode(new Uint8Array([0, 1, 2]), descriptor)).rejects.toThrow(/glTF Meshopt bufferView 7: decode failed/);
  });

  const meshoptFormats = [
    { extension: "EXT_meshopt_compression", version: 0 },
    { extension: "KHR_meshopt_compression", version: 1 }
  ] as const;

  async function meshoptTriangle(extension: typeof meshoptFormats[number]["extension"], version: number) {
    await MeshoptEncoder.ready;
    const positions = new Uint8Array(new Float32Array([-1, -1, 0, 1, -1, 0, 0, 1, 0]).buffer);
    const compressed = MeshoptEncoder.encodeGltfBuffer(positions, 3, 12, "ATTRIBUTES", version);
    expect(compressed[0]).toBe(0xa0 | version);
    const json = {
      asset: { version: "2.0" },
      extensionsUsed: [extension],
      extensionsRequired: [extension],
      buffers: [{ byteLength: compressed.byteLength }, { byteLength: positions.byteLength }],
      bufferViews: [{
        buffer: 1, byteLength: positions.byteLength, extensions: {
          [extension]: { buffer: 0, byteLength: compressed.byteLength, count: 3, byteStride: 12, mode: "ATTRIBUTES" }
        }
      }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }]
    };
    return { json, compressed, positions };
  }

  it("rewires genuine KHR Meshopt COLOR and TRIANGLES streams on a marked fallback", async () => {
    const extension = "KHR_meshopt_compression";
    const { json, compressed: positionBytes } = await meshoptTriangle(extension, 1);
    const colorValues = new Float32Array([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1]);
    const colorBytes = MeshoptEncoder.encodeGltfBuffer(MeshoptEncoder.encodeFilterColor(colorValues, 3, 4, 8), 3, 4, "ATTRIBUTES", 1);
    const indexBytes = MeshoptEncoder.encodeGltfBuffer(new Uint8Array(new Uint16Array([0, 2, 1]).buffer), 3, 2, "TRIANGLES");
    const compressed = Buffer.concat([positionBytes, colorBytes, indexBytes]);
    const decoded = createMeshoptDecoder(MeshoptDecoder);
    const document = {
      ...json,
      buffers: [
        { byteLength: compressed.length },
        { byteLength: 54, extensions: { [extension]: { fallback: true } } }
      ],
      bufferViews: [
        json.bufferViews[0],
        { buffer: 1, byteOffset: 36, byteLength: 12, extensions: { [extension]: {
          buffer: 0, byteOffset: positionBytes.length, byteLength: colorBytes.length, count: 3, byteStride: 4, mode: "ATTRIBUTES", filter: "COLOR"
        } } },
        { buffer: 1, byteOffset: 48, byteLength: 6, extensions: { [extension]: {
          buffer: 0, byteOffset: positionBytes.length + colorBytes.length, byteLength: indexBytes.length, count: 3, byteStride: 2, mode: "TRIANGLES"
        } } }
      ],
      accessors: [
        ...json.accessors,
        { bufferView: 1, componentType: 5121, count: 3, type: "VEC4", normalized: true },
        { bufferView: 2, componentType: 5123, count: 3, type: "SCALAR" }
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 }, indices: 2 }] }]
    };
    const asset = await new GLTFLoader({ meshoptDecoder: decoded }).load({ url: dataGLB(document, compressed) }, context());
    const colors = asset.meshes[0]!.colors.flat();
    expect(colors).toHaveLength(colorValues.length);
    for (const [index, expected] of colorValues.entries()) {
      expect(Math.abs(Math.round(colors[index]! * 255) - expected * 255)).toBeLessThanOrEqual(1);
    }
    expect(asset.meshes[0]?.indices).toEqual([0, 2, 1]);
  });

  for (const { extension, version } of meshoptFormats) {
    it.each([
      { glb: false, fallback: false }, { glb: false, fallback: true },
      { glb: true, fallback: false }, { glb: true, fallback: true }
    ])(`decodes ${extension} glb=$glb populated fallback=$fallback`, async ({ glb, fallback }) => {
      const { json, compressed, positions } = await meshoptTriangle(extension, version);
      const buffers = [
        { byteLength: compressed.length, ...(glb ? {} : { uri: dataBuffer(compressed) }) },
        { byteLength: fallback ? positions.length : 1024 ** 3, ...(fallback ? { uri: dataBuffer(positions) } : {}) }
      ];
      const meshoptDecoder = vi.fn(createMeshoptDecoder(MeshoptDecoder));
      const doc = { ...json, buffers };
      const url = glb ? dataGLB(doc, compressed) : dataGLTF(doc);
      const asset = await new GLTFLoader({ meshoptDecoder }).load({ url }, context());
      expect(meshoptDecoder).toHaveBeenCalledExactlyOnceWith(compressed, {
        bufferViewIndex: 0, count: 3, byteStride: 12, mode: "ATTRIBUTES", filter: "NONE"
      });
      expect(asset.meshes[0]?.positions).toEqual([[-1, -1, 0], [1, -1, 0], [0, 1, 0]]);
    });

    it(`skips an unused URI-less fallback marked for required ${extension}`, async () => {
      const { json, compressed } = await meshoptTriangle(extension, version);
      const document = {
        ...json,
        buffers: [...json.buffers, { byteLength: 1024 ** 3, extensions: { [extension]: { fallback: true } } }]
      };
      const meshoptDecoder = vi.fn(createMeshoptDecoder(MeshoptDecoder));
      const asset = await new GLTFLoader({ meshoptDecoder }).load({ url: dataGLB(document, compressed) }, context());
      expect(meshoptDecoder).toHaveBeenCalledTimes(1);
      expect(asset.meshes[0]?.positions).toEqual([[-1, -1, 0], [1, -1, 0], [0, 1, 0]]);
    });
  }

  it("decodes separate EXT and KHR views sharing an unmarked fallback buffer", async () => {
    const ext = await meshoptTriangle("EXT_meshopt_compression", 0);
    const khr = await meshoptTriangle("KHR_meshopt_compression", 1);
    const compressed = Buffer.concat([ext.compressed, khr.compressed]);
    const extensions = [...ext.json.extensionsUsed, ...khr.json.extensionsUsed];
    const view = khr.json.bufferViews[0]!;
    const extension = view.extensions.KHR_meshopt_compression!;
    const document = {
      ...ext.json,
      extensionsUsed: extensions,
      extensionsRequired: extensions,
      buffers: [{ byteLength: compressed.length }, { byteLength: 72 }],
      bufferViews: [
        ext.json.bufferViews[0],
        { ...view, byteOffset: 36, extensions: { KHR_meshopt_compression: { ...extension, byteOffset: ext.compressed.length } } }
      ],
      accessors: [...ext.json.accessors, { ...khr.json.accessors[0]!, bufferView: 1 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }, { attributes: { POSITION: 1 } }] }]
    };
    const meshoptDecoder = vi.fn(createMeshoptDecoder(MeshoptDecoder));
    const asset = await new GLTFLoader({ meshoptDecoder }).load({ url: dataGLB(document, compressed) }, context());
    expect(meshoptDecoder).toHaveBeenCalledTimes(2);
    expect(asset.meshes.map((mesh) => mesh.positions)).toEqual([
      [[-1, -1, 0], [1, -1, 0], [0, 1, 0]],
      [[-1, -1, 0], [1, -1, 0], [0, 1, 0]]
    ]);
  });

  it("rejects unavailable Meshopt buffers unless every view has a valid required compressed source", async () => {
    const extension = "KHR_meshopt_compression";
    const { json, compressed } = await meshoptTriangle(extension, 1);
    const meshoptDecoder = vi.fn(createMeshoptDecoder(MeshoptDecoder));
    const loader = new GLTFLoader({ meshoptDecoder });
    const view = json.bufferViews[0]!;
    const load = (doc: unknown) => loader.load({ url: dataGLB(doc, compressed) }, context());
    await expect(load({ ...json, extensionsRequired: [] })).rejects.toThrow(/no required meshopt fallback/);
    await expect(load({ ...json, bufferViews: [view, { buffer: 1, byteLength: 4 }] })).rejects.toThrow(/no required meshopt fallback/);
    await expect(load({ ...json, bufferViews: [{ ...view, byteOffset: 4 }] })).rejects.toThrow(/invalid fallback byte range/);
    const compressedView = view.extensions[extension]!;
    await expect(load({
      ...json, bufferViews: [{ ...view, extensions: { [extension]: { ...compressedView, buffer: 1 } } }]
    })).rejects.toThrow(/sources bytes from unavailable buffer 1/);
    await expect(load({
      ...json, buffers: [json.buffers[0], { byteLength: 36, extensions: { EXT_meshopt_compression: { fallback: true } } }]
    })).rejects.toThrow(/conflicting meshopt fallback extensions/);
    expect(meshoptDecoder).not.toHaveBeenCalled();
  });

  it("names unsupported, failed readiness and invalid Meshopt descriptors", async () => {
    const descriptor = { bufferViewIndex: 9, count: 3, byteStride: 12, mode: "ATTRIBUTES" as const, filter: "NONE" as const };
    const source = new Uint8Array([1, 2, 3]);
    const unsupported = createMeshoptDecoder({ supported: false, decodeGltfBuffer() {} });
    await expect(unsupported(source, descriptor)).rejects.toThrow(/bufferView 9: decoder is unsupported/);
    const failed = createMeshoptDecoder({ get ready() { return Promise.reject(new Error("wasm initialization failed")); }, decodeGltfBuffer() {} });
    await expect(failed(source, descriptor)).rejects.toThrow(/bufferView 9: decode failed: wasm initialization failed/);
    await expect(createMeshoptDecoder(MeshoptDecoder)(source, { ...descriptor, count: -1 })).rejects.toThrow(/invalid count or byteStride/);
  });
  it("routes EXT_meshopt_compression bufferViews through the configured decoder", async () => {
    const compressed = Buffer.from([0xde, 0xc0, 0xde]);
    const decoded = Buffer.alloc(36);
    new Float32Array(decoded.buffer, decoded.byteOffset, 9).set([-1, 0, 0, 1, 0, 0, 0, 1, 0]);
    const calls: Array<{ readonly source: readonly number[]; readonly descriptor: GLTFMeshoptDecodeDescriptor }> = [];
    const gltf = {
      asset: { version: "2.0" },
      extensionsUsed: ["EXT_meshopt_compression"],
      buffers: [{ uri: `data:application/octet-stream;base64,${compressed.toString("base64")}`, byteLength: compressed.byteLength }],
      bufferViews: [
        {
          buffer: 0,
          byteOffset: 0,
          byteLength: compressed.byteLength,
          extensions: {
            EXT_meshopt_compression: {
              buffer: 0,
              byteOffset: 0,
              byteLength: compressed.byteLength,
              byteStride: 12,
              count: 3,
              mode: "ATTRIBUTES",
              filter: "NONE"
            }
          }
        }
      ],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
      meshes: [{ name: "meshopt-triangle", primitives: [{ attributes: { POSITION: 0 } }] }]
    };

    const asset = await new GLTFLoader({
      meshoptDecoder(source, descriptor) {
        calls.push({ source: [...source], descriptor });
        return decoded;
      }
    }).load({ url: dataGLTF(gltf) }, context());

    expect(calls).toEqual([{
      source: [...compressed],
      descriptor: {
        bufferViewIndex: 0,
        byteStride: 12,
        count: 3,
        mode: "ATTRIBUTES",
        filter: "NONE"
      }
    }]);
    expect(asset.meshes[0]?.name).toBe("meshopt-triangle");
    expect(asset.meshes[0]?.positions).toEqual([[-1, 0, 0], [1, 0, 0], [0, 1, 0]]);
    expect(asset.meshes[0]?.geometry.bounds).toEqual({ min: [-1, 0, 0], max: [1, 1, 0] });
  });

  it("routes KHR_meshopt_compression bufferViews and COLOR filters through the configured decoder", async () => {
    const compressed = Buffer.from([0xca, 0x10, 0x04]);
    const decoded = Buffer.alloc(36);
    new Float32Array(decoded.buffer, decoded.byteOffset, 9).set([
      -1, -1, 0,
      1, -1, 0,
      0, 1, 0
    ]);
    const calls: Array<{ readonly source: readonly number[]; readonly descriptor: GLTFMeshoptDecodeDescriptor }> = [];
    const gltf = {
      asset: { version: "2.0" },
      extensionsUsed: ["KHR_meshopt_compression"],
      buffers: [{ uri: `data:application/octet-stream;base64,${compressed.toString("base64")}`, byteLength: compressed.byteLength }],
      bufferViews: [
        {
          buffer: 0,
          byteOffset: 0,
          byteLength: compressed.byteLength,
          extensions: {
            KHR_meshopt_compression: {
              buffer: 0,
              byteOffset: 0,
              byteLength: compressed.byteLength,
              byteStride: 12,
              count: 3,
              mode: "ATTRIBUTES",
              filter: "COLOR"
            }
          }
        }
      ],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
      meshes: [{ name: "khr-meshopt-color", primitives: [{ attributes: { POSITION: 0 } }] }]
    };

    const asset = await new GLTFLoader({
      meshoptDecoder(source, descriptor) {
        calls.push({ source: [...source], descriptor });
        return decoded;
      }
    }).load({ url: dataGLTF(gltf) }, context());

    expect(calls).toEqual([{
      source: [...compressed],
      descriptor: {
        bufferViewIndex: 0,
        byteStride: 12,
        count: 3,
        mode: "ATTRIBUTES",
        filter: "COLOR"
      }
    }]);
    expect(asset.loaderDiagnostics.extensionsUsed).toContain("KHR_meshopt_compression");
    expect(asset.loaderDiagnostics.unsupportedExtensions).not.toContain("KHR_meshopt_compression");
    expect(asset.loaderDiagnostics.compression.meshopt).toBe(true);
    expect(asset.meshes[0]?.positions).toEqual([[-1, -1, 0], [1, -1, 0], [0, 1, 0]]);
  });

  it("rejects meshopt payloads when no decoder is configured", async () => {
    const compressed = Buffer.from([1, 2, 3]);
    const gltf = {
      asset: { version: "2.0" },
      extensionsUsed: ["EXT_meshopt_compression"],
      buffers: [{ uri: `data:application/octet-stream;base64,${compressed.toString("base64")}`, byteLength: compressed.byteLength }],
      bufferViews: [{
        buffer: 0,
        byteLength: compressed.byteLength,
        extensions: {
          EXT_meshopt_compression: {
            buffer: 0,
            byteLength: compressed.byteLength,
            byteStride: 12,
            count: 3,
            mode: "ATTRIBUTES"
          }
        }
      }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }]
    };

    await expect(new GLTFLoader().load({ url: dataGLTF(gltf) }, context())).rejects.toThrow(/requires a meshoptDecoder/);
  });

  it("adapts the real meshoptimizer decoder API to the glTF loader hook", async () => {
    const compressed = Buffer.from([0x6d, 0x65, 0x73, 0x68]);
    const decoded = Buffer.alloc(36);
    new Float32Array(decoded.buffer, decoded.byteOffset, 9).set([0, 0, 0, 2, 0, 0, 0, 2, 0]);
    const calls: Array<{
      readonly count: number;
      readonly size: number;
      readonly source: readonly number[];
      readonly mode: GLTFMeshoptDecodeDescriptor["mode"];
      readonly filter: GLTFMeshoptDecodeDescriptor["filter"] | undefined;
      readonly readyObserved: boolean;
    }> = [];
    let readyObserved = false;
    const module: GLTFMeshoptDecoderModule = {
      ready: Promise.resolve().then(() => {
        readyObserved = true;
      }),
      decodeGltfBuffer(target, count, size, source, mode, filter) {
        target.set(decoded);
        calls.push({ count, size, source: [...source], mode, filter, readyObserved });
      }
    };
    const gltf = {
      asset: { version: "2.0" },
      extensionsUsed: ["EXT_meshopt_compression"],
      buffers: [{ uri: `data:application/octet-stream;base64,${compressed.toString("base64")}`, byteLength: compressed.byteLength }],
      bufferViews: [{
        buffer: 0,
        byteLength: compressed.byteLength,
        extensions: {
          EXT_meshopt_compression: {
            buffer: 0,
            byteLength: compressed.byteLength,
            byteStride: 12,
            count: 3,
            mode: "ATTRIBUTES",
            filter: "NONE"
          }
        }
      }],
      accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }]
    };

    const asset = await new GLTFLoader({
      meshoptDecoder: createMeshoptDecoder(module)
    }).load({ url: dataGLTF(gltf) }, context());

    expect(calls).toEqual([{
      count: 3,
      size: 12,
      source: [...compressed],
      mode: "ATTRIBUTES",
      filter: "NONE",
      readyObserved: true
    }]);
    expect(asset.meshes[0]?.positions).toEqual([[0, 0, 0], [2, 0, 0], [0, 2, 0]]);
  });

  it("routes KHR_draco_mesh_compression primitives through the configured decoder", async () => {
    const compressed = Buffer.from([0xda, 0xc0]);
    const calls: Array<{ readonly source: readonly number[]; readonly descriptor: GLTFDracoDecodeDescriptor }> = [];
    const gltf = {
      asset: { version: "2.0" },
      extensionsUsed: ["KHR_draco_mesh_compression"],
      buffers: [{ uri: `data:application/octet-stream;base64,${compressed.toString("base64")}`, byteLength: compressed.byteLength }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: compressed.byteLength }],
      accessors: [{ componentType: 5126, count: 3, type: "VEC3" }],
      meshes: [{
        name: "draco-triangle",
        primitives: [{
          attributes: { POSITION: 0 },
          extensions: {
            KHR_draco_mesh_compression: {
              bufferView: 0,
              attributes: { POSITION: 7 }
            }
          }
        }]
      }]
    };

    const asset = await new GLTFLoader({
      dracoDecoder(source, descriptor) {
        calls.push({ source: [...source], descriptor });
        return {
          attributes: {
            POSITION: [[0, 0, 0], [2, 0, 0], [0, 2, 0]]
          },
          indices: [0, 1, 2]
        };
      }
    }).load({ url: dataGLTF(gltf) }, context());

    expect(calls).toEqual([{
      source: [...compressed],
      descriptor: {
        meshIndex: 0,
        primitiveIndex: 0,
        bufferViewIndex: 0,
        attributes: { POSITION: 7 }
      }
    }]);
    expect(asset.meshes[0]?.positions).toEqual([[0, 0, 0], [2, 0, 0], [0, 2, 0]]);
    expect(asset.meshes[0]?.indices).toEqual([0, 1, 2]);
  });

  it("normalizes Draco COLOR_0 attributes using their glTF accessor metadata", async () => {
    const compressed = Buffer.from([0xda, 0xc0, 0x10]);
    const gltf = {
      asset: { version: "2.0" },
      extensionsUsed: ["KHR_draco_mesh_compression"],
      buffers: [{ uri: `data:application/octet-stream;base64,${compressed.toString("base64")}`, byteLength: compressed.byteLength }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: compressed.byteLength }],
      accessors: [
        { componentType: 5126, count: 3, type: "VEC3" },
        { componentType: 5123, count: 3, normalized: true, type: "VEC4" }
      ],
      meshes: [{
        name: "draco-colored-triangle",
        primitives: [{
          attributes: { POSITION: 0, COLOR_0: 1 },
          extensions: {
            KHR_draco_mesh_compression: {
              bufferView: 0,
              attributes: { POSITION: 7, COLOR_0: 8 }
            }
          }
        }]
      }]
    };

    const asset = await new GLTFLoader({
      dracoDecoder() {
        return {
          attributes: {
            POSITION: [[0, 0, 0], [2, 0, 0], [0, 2, 0]],
            COLOR_0: [
              [65535, 32768, 0, 65535],
              [64372, 65535, 32768, 65535],
              [0, 65535, 65535, 65535]
            ]
          },
          indices: [0, 1, 2]
        };
      }
    }).load({ url: dataGLTF(gltf) }, context());

    expect(asset.meshes[0]?.colors[0]).toEqual([
      1,
      32768 / 65535,
      0,
      1
    ]);
    expect(asset.meshes[0]?.colors[1]).toEqual([
      64372 / 65535,
      1,
      32768 / 65535,
      1
    ]);
    expect(asset.meshes[0]?.colors.every((color) => color.every((channel) => channel >= 0 && channel <= 1))).toBe(true);
  });

  it("rejects Draco payloads when no decoder is configured", async () => {
    const compressed = Buffer.from([4, 5, 6]);
    const gltf = {
      asset: { version: "2.0" },
      extensionsUsed: ["KHR_draco_mesh_compression"],
      buffers: [{ uri: `data:application/octet-stream;base64,${compressed.toString("base64")}`, byteLength: compressed.byteLength }],
      bufferViews: [{ buffer: 0, byteLength: compressed.byteLength }],
      accessors: [{ componentType: 5126, count: 3, type: "VEC3" }],
      meshes: [{
        primitives: [{
          attributes: { POSITION: 0 },
          extensions: {
            KHR_draco_mesh_compression: {
              bufferView: 0,
              attributes: { POSITION: 0 }
            }
          }
        }]
      }]
    };

    await expect(new GLTFLoader().load({ url: dataGLTF(gltf) }, context())).rejects.toThrow(/requires a dracoDecoder/);
  });

  it("adapts the real Draco decoder module API to the glTF loader hook", async () => {
    const compressed = Buffer.from([0xd0, 0xac, 0x00]);
    const destroyed: string[] = [];
    const module = createFakeDracoModule(destroyed);
    const gltf = {
      asset: { version: "2.0" },
      extensionsUsed: ["KHR_draco_mesh_compression"],
      buffers: [{ uri: `data:application/octet-stream;base64,${compressed.toString("base64")}`, byteLength: compressed.byteLength }],
      bufferViews: [{ buffer: 0, byteLength: compressed.byteLength }],
      accessors: [{ componentType: 5126, count: 3, type: "VEC3" }],
      meshes: [{
        primitives: [{
          attributes: { POSITION: 0 },
          extensions: {
            KHR_draco_mesh_compression: {
              bufferView: 0,
              attributes: { POSITION: 7 }
            }
          }
        }]
      }]
    };

    const asset = await new GLTFLoader({
      dracoDecoder: createDracoDecoder(module)
    }).load({ url: dataGLTF(gltf) }, context());

    expect(module.decoderSource).toEqual([...compressed]);
    expect(asset.meshes[0]?.positions).toEqual([[0, 0, 0], [3, 0, 0], [0, 3, 0]]);
    expect(asset.meshes[0]?.indices).toEqual([0, 1, 2]);
    expect(destroyed).toEqual([
      "FakeDracoInt32Array",
      "FakeDracoFloat32Array",
      "FakeDracoMesh",
      "FakeDracoDecoderBuffer",
      "FakeDracoDecoder"
    ]);
  });

  it("transcodes a real KTX2/Basis texture into renderer compressed mip levels with RGBA fallback data", async () => {
    const ktx2Bytes = readFileSync(resolve("tests/assets/corpus/ktx2/Rib_N.ktx2"));
    const decoded = await transcodeKTX2BasisTexture(ktx2Bytes, { targetFormat: "etc2-rgba8unorm" });

    expect(decoded.format).toBe("etc2-rgba8unorm");
    expect(decoded.width).toBe(32);
    expect(decoded.height).toBe(32);
    expect(decoded.mipLevels?.length).toBeGreaterThan(1);
    expect(decoded.mipLevels?.[0]?.data.byteLength).toBe(1024);
    expect(decoded.fallbackMipLevels?.[0]?.data.byteLength).toBe(32 * 32 * 4);

    const gltf = {
      asset: { version: "2.0" },
      extensionsUsed: ["KHR_texture_basisu"],
      buffers: [{ uri: `data:application/octet-stream;base64,${ktx2Bytes.toString("base64")}`, byteLength: ktx2Bytes.byteLength }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: ktx2Bytes.byteLength }],
      images: [{ name: "basis-source", bufferView: 0, mimeType: "image/ktx2" }],
      textures: [{ name: "basis-texture", extensions: { KHR_texture_basisu: { source: 0 } } }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
      scenes: [{ nodes: [] }],
      scene: 0
    };

    const asset = await new GLTFLoader().load({ url: dataGLTF(gltf) }, context());
    const resources = await createGLTFRenderResources(asset, { ktx2BasisTargetFormat: "etc2-rgba8unorm" });
    const texture = resources.textureLibrary.get("basis-texture");

    expect(asset.images[0]).toMatchObject({ name: "basis-source", mimeType: "image/ktx2" });
    expect([...new Uint8Array(asset.images[0]?.data ?? new ArrayBuffer(0))]).toEqual([...ktx2Bytes]);
    expect(asset.textures[0]).toMatchObject({ name: "basis-texture", source: 0 });
    expect(texture?.format).toBe("etc2-rgba8unorm");
    expect(texture?.textureLevels.length).toBeGreaterThan(1);
    expect(texture?.fallbackTextureLevels[0]?.data.byteLength).toBe(32 * 32 * 4);
    resources.dispose();
  });

  it("shares decoded renderer textures for glTF texture entries that reference the same image", async () => {
    const asset = await new GLTFLoader().load({ url: dataGLTF(sharedImageTexturesGLTF()) }, context());
    let decodeCount = 0;
    const resources = await createGLTFRenderResources(asset, {
      imageDecoder() {
        decodeCount += 1;
        return { width: 2, height: 2, colorSpace: "srgb", data: new Uint8Array(16).fill(255) };
      }
    });

    const first = resources.materialLibrary.get("first-material")?.getParameter("u_baseColorTexture");
    const second = resources.materialLibrary.get("second-material")?.getParameter("u_baseColorTexture");
    const firstTexture = first && typeof first === "object" && "texture" in first ? first.texture : undefined;
    const secondTexture = second && typeof second === "object" && "texture" in second ? second.texture : undefined;

    expect(decodeCount).toBe(1);
    expect(firstTexture).toBe(secondTexture);
    resources.dispose();
  });

  it("disposes partially-created render resources when texture decode fails", async () => {
    const asset = await new GLTFLoader().load({ url: dataGLTF(twoTexturedMaterialsGLTF()) }, context());
    let disposedGeometryCount = 0;
    const disposedTextureLabels: string[] = [];
    // Count through to the real dispose: 5.0 cleanup verifies `disposed` (a getter
    // that is true only after Geometry's own retirement completes) after each call.
    const realGeometryDispose = Geometry.prototype.dispose;
    const geometryDispose = vi.spyOn(Geometry.prototype, "dispose").mockImplementation(function disposeSpy(this: Geometry) {
      disposedGeometryCount += 1;
      realGeometryDispose.call(this);
    });
    const textureDispose = vi.spyOn(Texture.prototype, "dispose").mockImplementation(function disposeSpy(this: Texture) {
      disposedTextureLabels.push(this.label);
      this.disposed = true;
    });
    let decodeCount = 0;

    try {
      await expect(createGLTFRenderResources(asset, {
        failOnMissingTexture: true,
        imageDecoder() {
          decodeCount += 1;
          if (decodeCount === 2) {
            throw new Error("forced texture decode failure");
          }
          return { width: 1, height: 1, colorSpace: "srgb", data: new Uint8Array([255, 255, 255, 255]) };
        }
      })).rejects.toThrow(/forced texture decode failure/);

      expect(disposedGeometryCount).toBeGreaterThanOrEqual(1);
      expect(disposedTextureLabels).toEqual(["first-texture"]);
    } finally {
      geometryDispose.mockRestore();
      textureDispose.mockRestore();
    }
  });
});

function dataGLTF(gltf: unknown): string {
  return `data:model/gltf+json,${encodeURIComponent(JSON.stringify(gltf))}`;
}

function dataBuffer(bytes: Uint8Array): string {
  return `data:application/octet-stream;base64,${Buffer.from(bytes).toString("base64")}`;
}

function dataGLB(json: unknown, binary: Uint8Array): string {
  const jsonBytes = Buffer.from(JSON.stringify(json));
  const jsonSize = Math.ceil(jsonBytes.length / 4) * 4;
  const binSize = Math.ceil(binary.length / 4) * 4;
  const glb = Buffer.alloc(28 + jsonSize + binSize);
  glb.writeUInt32LE(0x46546c67, 0);
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(jsonSize, 12);
  glb.writeUInt32LE(0x4e4f534a, 16);
  glb.fill(0x20, 20, 20 + jsonSize);
  jsonBytes.copy(glb, 20);
  glb.writeUInt32LE(binSize, 20 + jsonSize);
  glb.writeUInt32LE(0x004e4942, 24 + jsonSize);
  glb.set(binary, 28 + jsonSize);
  return `data:model/gltf-binary;base64,${glb.toString("base64")}`;
}

function context() {
  return new LoadContext();
}

function twoTexturedMaterialsGLTF() {
  const positions = Buffer.alloc(36);
  new Float32Array(positions.buffer, positions.byteOffset, 9).set([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  return {
    asset: { version: "2.0" },
    buffers: [{ uri: `data:application/octet-stream;base64,${positions.toString("base64")}`, byteLength: positions.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: positions.byteLength }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] }],
    images: [
      { name: "first-image", uri: "data:image/png;base64,AA==" },
      { name: "second-image", uri: "data:image/png;base64,AA==" }
    ],
    textures: [
      { name: "first-texture", source: 0 },
      { name: "second-texture", source: 1 }
    ],
    materials: [
      { name: "first-material", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
      { name: "second-material", pbrMetallicRoughness: { baseColorTexture: { index: 1 } } }
    ],
    meshes: [{
      name: "decode-cleanup-triangle",
      primitives: [{ attributes: { POSITION: 0 }, material: 0 }]
    }]
  };
}

function sharedImageTexturesGLTF() {
  return {
    asset: { version: "2.0" },
    images: [{ name: "shared-image", uri: "data:image/png;base64,AA==" }],
    textures: [
      { name: "first-texture", source: 0 },
      { name: "second-texture", source: 0 }
    ],
    materials: [
      { name: "first-material", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
      { name: "second-material", pbrMetallicRoughness: { baseColorTexture: { index: 1 } } }
    ],
    scenes: [{ nodes: [] }],
    scene: 0
  };
}

function createFakeDracoModule(destroyed: string[]): GLTFDracoDecoderModule & { decoderSource: number[] } {
  const state = { decoderSource: [] as number[] };

  class FakeDracoDecoderBuffer {
    Init(data: Uint8Array): void {
      state.decoderSource = [...data];
    }
  }

  class FakeDracoMesh {
    num_points(): number {
      return 3;
    }

    num_faces(): number {
      return 1;
    }
  }

  class FakeDracoAttribute {
    num_components(): number {
      return 3;
    }
  }

  class FakeDracoFloat32Array implements GLTFDracoNumericArray {
    readonly values = [0, 0, 0, 3, 0, 0, 0, 3, 0];

    size(): number {
      return this.values.length;
    }

    GetValue(index: number): number {
      return this.values[index] ?? Number.NaN;
    }
  }

  class FakeDracoInt32Array implements GLTFDracoNumericArray {
    readonly values = [0, 1, 2];

    size(): number {
      return this.values.length;
    }

    GetValue(index: number): number {
      return this.values[index] ?? -1;
    }
  }

  class FakeDracoDecoder {
    GetEncodedGeometryType(): number {
      return 1;
    }

    DecodeBufferToMesh(): { ok(): boolean; error_msg(): string } {
      return { ok: () => true, error_msg: () => "" };
    }

    GetAttributeByUniqueId(_mesh: FakeDracoMesh, uniqueId: number): FakeDracoAttribute | null {
      return uniqueId === 7 ? new FakeDracoAttribute() : null;
    }

    GetAttributeFloatForAllPoints(): boolean {
      return true;
    }

    GetFaceFromMesh(): boolean {
      return true;
    }
  }

  return {
    TRIANGULAR_MESH: 1,
    Decoder: FakeDracoDecoder,
    DecoderBuffer: FakeDracoDecoderBuffer,
    Mesh: FakeDracoMesh,
    DracoFloat32Array: FakeDracoFloat32Array,
    DracoInt32Array: FakeDracoInt32Array,
    destroy(object) {
      destroyed.push(object?.constructor.name ?? "unknown");
    },
    get decoderSource() {
      return state.decoderSource;
    }
  };
}
