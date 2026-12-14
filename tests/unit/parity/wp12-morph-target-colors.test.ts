import { describe, expect, it } from "vitest";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { applyMorphTargets, type MorphTargetDelta } from "../../../packages/rendering/src/MorphTarget";
import { morphTargetsToAbsolute, morphTargetsToRelative } from "../../../packages/rendering/src/MorphTargetModes";
import {
  buildMorphTargetTexture,
  MORPH_LAYER_COLOR,
  planMorphTargetTexture
} from "../../../packages/rendering/src/resources/MorphTargetTexture";
import { A3D_PRD06_MORPH_TEXTURE_GLSL } from "../../../packages/rendering/src/shaders/deform/morph.glsl";
import { A3D_PRD06_MORPH_TEXTURE_WGSL } from "../../../packages/rendering/src/shaders/deform/morph.wgsl";
import { GLTFLoader } from "../../../packages/assets/src/GLTFLoader";
import { LoadContext } from "../../../packages/assets/src/LoadContext";
import { sceneFromRenderItems } from "../../../packages/assets/src/exporters/RenderItemExport";
import { Material } from "../../../packages/rendering/src/Material";
import { assertGeometryMorphChannels } from "../../../packages/engine/src/agent-api/geometry/MorphChannels";
import { mergeAuraGeometries, auraGeometryToNonIndexed } from "../../../packages/engine/src/agent-api/RootGeometry";

function createColoredTriangle(): Geometry {
  const format = new VertexFormat([
    { semantic: "position", components: 3, offset: 0, type: "float32" },
    { semantic: "normal", components: 3, offset: 12, type: "float32" },
    { semantic: "color", components: 4, offset: 24, type: "float32" }
  ], 40);
  const vb = new VertexBuffer(format, 3);
  vb.setAttribute(0, "position", [0, 0, 0]);
  vb.setAttribute(1, "position", [1, 0, 0]);
  vb.setAttribute(2, "position", [0, 1, 0]);
  for (let i = 0; i < 3; i += 1) {
    vb.setAttribute(i, "normal", [0, 0, 1]);
    vb.setAttribute(i, "color", [0.2, 0.4, 0.6, 1.0]);
  }
  return new Geometry(vb, null, "triangles");
}

function buildGlbWithColorMorphTarget(): ArrayBuffer {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const colors = new Float32Array([0.1, 0.2, 0.3, 1.0, 0.1, 0.2, 0.3, 1.0, 0.1, 0.2, 0.3, 1.0]);
  const posDelta = new Float32Array([0, 0, 0.5, 0, 0, 0.5, 0, 0, 0.5]);
  const colorDelta = new Float32Array([0.5, 0.25, -0.1, 0.0, 0.5, 0.25, -0.1, 0.0, 0.5, 0.25, -0.1, 0.0]);

  const totalBytes = positions.byteLength + colors.byteLength + posDelta.byteLength + colorDelta.byteLength;
  const bin = new Uint8Array(totalBytes);
  let offset = 0;
  const push = (arr: Float32Array): { byteOffset: number; byteLength: number } => {
    const start = offset;
    bin.set(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), start);
    offset += arr.byteLength;
    return { byteOffset: start, byteLength: arr.byteLength };
  };
  const bvPos = push(positions);
  const bvCol = push(colors);
  const bvPosD = push(posDelta);
  const bvColD = push(colorDelta);

  const gltf = {
    asset: { version: "2.0" },
    buffers: [{ byteLength: totalBytes }],
    bufferViews: [
      { buffer: 0, ...bvPos },
      { buffer: 0, ...bvCol },
      { buffer: 0, ...bvPosD },
      { buffer: 0, ...bvColD }
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: "VEC4" },
      { bufferView: 2, componentType: 5126, count: 3, type: "VEC3", min: [0, 0, 0.5], max: [0, 0, 0.5] },
      { bufferView: 3, componentType: 5126, count: 3, type: "VEC4" }
    ],
    meshes: [{
      name: "ColorMorphMesh",
      extras: { targetNames: ["glow"] },
      weights: [0.5],
      primitives: [{
        attributes: { POSITION: 0, COLOR_0: 1 },
        targets: [{ POSITION: 2, COLOR_0: 3 }]
      }]
    }],
    nodes: [{ name: "Actor", mesh: 0 }],
    scenes: [{ nodes: [0] }],
    scene: 0
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binPad = (4 - (bin.length % 4)) % 4;
  const glbLength = 12 + 8 + jsonBytes.length + jsonPad + 8 + bin.length + binPad;
  const out = new ArrayBuffer(glbLength);
  const view = new DataView(out);
  const bytes = new Uint8Array(out);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, glbLength, true);
  view.setUint32(12, jsonBytes.length + jsonPad, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  bytes.set(jsonBytes, 20);
  for (let i = 0; i < jsonPad; i += 1) bytes[20 + jsonBytes.length + i] = 0x20;
  const binChunkStart = 20 + jsonBytes.length + jsonPad;
  view.setUint32(binChunkStart, bin.length + binPad, true);
  view.setUint32(binChunkStart + 4, 0x004e4942, true); // "BIN\0"
  bytes.set(bin, binChunkStart + 8);
  return out;
}

describe("WP12 morph target colors (morphColors / vertex color morph blending)", () => {
  it("blends RGB and RGBA vertex color morph deltas on CPU via applyMorphTargets", () => {
    const geom = createColoredTriangle();
    const targets: MorphTargetDelta[] = [
      {
        name: "warm",
        positions: [[0, 0, 0], [0, 0, 0], [0, 0, 0]],
        colors: [
          [0.6, -0.2, -0.4],
          [0.6, -0.2, -0.4],
          [0.6, -0.2, -0.4]
        ]
      },
      {
        name: "fade",
        colors: [
          [0.0, 0.2, 0.0, -0.5],
          [0.0, 0.2, 0.0, -0.5],
          [0.0, 0.2, 0.0, -0.5]
        ]
      }
    ];
    const morphed = applyMorphTargets(geom, targets, [0.5, 0.5]);
    const c0 = morphed.vertexBuffer.getAttribute(0, "color");
    expect(c0[0]).toBeCloseTo(0.2 + 0.3, 5);
    expect(c0[1]).toBeCloseTo(0.4 - 0.1 + 0.1, 5);
    expect(c0[2]).toBeCloseTo(0.6 - 0.2, 5);
    expect(c0[3]).toBeCloseTo(1.0 - 0.25, 5);
  });

  it("converts morph color channels between relative and absolute modes", () => {
    const base = {
      positions: [0, 0, 0, 1, 0, 0],
      colors: [0.2, 0.3, 0.4, 1.0, 0.5, 0.5, 0.5, 1.0]
    };
    const absolute = [{
      name: "bright",
      positions: [0, 1, 0, 1, 1, 0],
      colors: [0.8, 0.6, 0.4, 1.0, 1.0, 0.9, 0.8, 0.5]
    }];
    const relative = morphTargetsToRelative(base, absolute);
    expect(Array.from(relative[0]!.colors!)).toEqual(
      expect.arrayContaining([expect.closeTo(0.6, 5), expect.closeTo(0.3, 5), expect.closeTo(0, 5)])
    );
    const roundTripped = morphTargetsToAbsolute(base, relative);
    for (let i = 0; i < absolute[0]!.colors.length; i += 1) {
      expect(roundTripped[0]!.colors![i]).toBeCloseTo(absolute[0]!.colors[i]!, 5);
    }
  });

  it("packs morph color deltas into GPU morph target array texture slot 3 (stride 4)", () => {
    const geom = createColoredTriangle();
    const targets: MorphTargetDelta[] = [{
      name: "tint",
      positions: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
      colors: [
        [0.25, 0.5, 0.75, -0.25],
        [0.1, 0.2, 0.3, 0.0],
        [-0.1, 0.0, 0.1, 0.5]
      ]
    }];
    const layout = planMorphTargetTexture(geom, targets, { maxTextureSize: 1024, maxArrayLayers: 32 });
    expect("fallback" in layout).toBe(false);
    if ("fallback" in layout) return;
    expect(layout.hasColors).toBe(true);
    expect(layout.stride).toBe(MORPH_LAYER_COLOR + 1);

    const built = buildMorphTargetTexture(geom, targets, { maxTextureSize: 1024, maxArrayLayers: 32 }, "rgba32f");
    expect("fallback" in built).toBe(false);
    if ("fallback" in built) return;
    expect(built.hasColors).toBe(true);
    expect(built.stride).toBe(4);
    const data = built.texture.data as Float32Array;
    // Vertex 0, slot 3 (MORPH_LAYER_COLOR): offset = (0 * 4 + 3) * 4 = 12
    expect(data[12]).toBeCloseTo(0.25, 5);
    expect(data[13]).toBeCloseTo(0.5, 5);
    expect(data[14]).toBeCloseTo(0.75, 5);
    expect(data[15]).toBeCloseTo(-0.25, 5);

    // GLSL and WGSL shader chunks expose color morph blending for stride > 3.5.
    expect(A3D_PRD06_MORPH_TEXTURE_GLSL).toContain("a3dApplyMorphColor");
    expect(A3D_PRD06_MORPH_TEXTURE_WGSL).toContain("a3dApplyMorphColor");
  });

  it("preserves morph color channels across Geometry clone, toNonIndexed, JSON, and RootGeometry merge", () => {
    const geom = createColoredTriangle();
    geom.morphTargets = [{
      name: "flush",
      positions: new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0]),
      colors: new Float32Array([0.4, 0, 0, 0, 0.4, 0, 0, 0, 0.4, 0, 0, 0])
    }];

    const cloned = geom.clone();
    expect(Array.from(cloned.morphTargets![0]!.colors!)).toEqual(Array.from(geom.morphTargets[0]!.colors!));

    const roundTrip = Geometry.fromJSON(geom.toJSON());
    expect(Array.from(roundTrip.morphTargets![0]!.colors!)).toEqual(Array.from(geom.morphTargets[0]!.colors!));

    // RootGeometry validation + deindex + merge
    assertGeometryMorphChannels(geom.morphTargets, 3);
    const specA = {
      kind: "aura-custom-geometry" as const,
      positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
      indices: [0, 1, 2],
      morphTargets: [{
        name: "tint",
        positions: [0, 0, 0, 0, 0, 0, 0, 0, 0],
        colors: [0.2, 0, 0, 0.2, 0, 0, 0.2, 0, 0]
      }]
    };
    const deindexed = auraGeometryToNonIndexed(specA);
    expect(deindexed.morphTargets![0]!.colors).toHaveLength(9);

    const merged = mergeAuraGeometries([specA, specA]);
    expect(merged.morphTargets![0]!.colors).toHaveLength(18);
  });

  it("loads glTF COLOR_0 morph targets and exports them via RenderItemExport", async () => {
    const glb = buildGlbWithColorMorphTarget();
    const loader = new GLTFLoader();
    const dataUrl = `data:model/gltf-binary;base64,${Buffer.from(glb).toString("base64")}`;
    const loaded = await loader.load(
      { url: dataUrl, type: "gltf" },
      new LoadContext()
    );
    expect(loaded.meshes).toHaveLength(1);
    const target = loaded.meshes[0]!.morphTargets[0]!;
    expect(target.name).toBe("glow");
    expect(target.colors).toHaveLength(3);
    expect(target.colors![0]![0]).toBeCloseTo(0.5, 5);
    expect(target.colors![0]![1]).toBeCloseTo(0.25, 5);
    expect(target.colors![0]![2]).toBeCloseTo(-0.1, 5);

    const geom = createColoredTriangle();
    const mat = new Material({ name: "m", shaderKey: "pbr" });
    const exported = sceneFromRenderItems([{
      geometry: geom,
      material: mat,
      morphTargets: [{
        name: "glow",
        positions: [[0, 0, 0.5], [0, 0, 0.5], [0, 0, 0.5]],
        colors: [[0.5, 0.25, -0.1, 0], [0.5, 0.25, -0.1, 0], [0.5, 0.25, -0.1, 0]]
      }],
      morphWeights: [0.5]
    }]);
    expect(exported.meshes).toHaveLength(1);
    const colorTarget = exported.meshes![0]!.primitives[0]!.targets![0]!.COLOR_0;
    expect(colorTarget).toBeDefined();
    expect(colorTarget!.itemSize).toBe(4);
    expect(colorTarget!.values[0]).toBeCloseTo(0.5, 5);
  });
});
