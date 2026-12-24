import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";
import type { RenderBuffer, UniformValue } from "../../../packages/rendering/src/RenderDevice";
import type { RenderItem } from "../../../packages/rendering/src/ForwardPass";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { generateProgramImpl, GENERATED_PROGRAM_MARKER } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import {
  STATIC_INSTANCE_BATCH_SYMBOL,
  STATIC_INSTANCE_REVISION_SYMBOL,
  STATIC_INSTANCE_TRANSFORMS_SYMBOL,
  StaticInstanceBatchCache,
  packStaticInstanceColors,
  packStaticInstanceTransforms,
  staticInstanceBatchFor,
  staticInstanceRevisionFor,
  writeFastLinearColor,
  type StaticInstanceGpuDevice,
  type StaticInstanceTransformSpec
} from "../../../packages/rendering/src/renderer/StaticInstanceBatch";
import { instancedMesh } from "../../../packages/engine/src/agent-api/nodes/instancedMesh";
import { coalesceStaticPrimitiveRenderItems, disposeAutoInstancedSceneState } from "../../../packages/engine/src/agent-api/compiler/autoInstancedBatching";
import { createModelMatrix } from "../../../packages/engine/src/agent-api/sceneMath";
import { colorToLinearRgba } from "../../../packages/engine/src/agent-api/colorUtils";
import {
  computeScaleQuantiles,
  parseCliArgs,
  runScaleCurves,
  validateScaleCurves
} from "../../../tools/bench-vs-threejs/harness/scale-curves.mjs";
import { productionTargets } from "../../../tools/bench-vs-threejs/production.mjs";

// Exact hslLinear helper from tools/bench-vs-threejs/forest/aura/scene.ts
function hslLinear(h: number, s: number, l: number): string {
  const q = l <= 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number): number => {
    const u = ((t % 1) + 1) % 1;
    return u < 1 / 6 ? p + (q - p) * 6 * u : u < 1 / 2 ? q : u < 2 / 3 ? p + (q - p) * 6 * (2 / 3 - u) : p;
  };
  return `color(srgb-linear ${channel(h + 1 / 3).toFixed(6)} ${channel(h).toFixed(6)} ${channel(h - 1 / 3).toFixed(6)})`;
}

function createMockGpuDevice() {
  let nextId = 1;
  let createBufferCount = 0;
  let updateBufferCount = 0;
  const created: Array<RenderBuffer & { initialBytes: number }> = [];
  const device: StaticInstanceGpuDevice = {
    generation: 1,
    createBuffer(usage, byteLength, initialData) {
      createBufferCount += 1;
      let disposed = false;
      const buf: RenderBuffer & { initialBytes: number } = {
        id: nextId++,
        usage,
        byteLength,
        initialBytes: initialData?.byteLength ?? 0,
        get disposed() { return disposed; },
        dispose() { disposed = true; }
      };
      created.push(buf);
      return buf;
    },
    updateBuffer() {
      updateBufferCount += 1;
    }
  };
  return {
    device,
    created,
    get createBufferCount() { return createBufferCount; },
    get updateBufferCount() { return updateBufferCount; }
  };
}

function buildForestSpecs() {
  let state = 7;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const TREES = 8000;
  const ROCKS = 2000;
  const trunks: StaticInstanceTransformSpec[] = new Array(TREES);
  const canopies: StaticInstanceTransformSpec[] = new Array(TREES);
  const canopyColors: string[] = new Array(TREES);
  const rocks: StaticInstanceTransformSpec[] = new Array(ROCKS);
  const rockColors: string[] = new Array(ROCKS);
  for (let i = 0; i < TREES; i += 1) {
    const x = (next() - 0.5) * 160;
    const z = (next() - 0.5) * 160;
    const s = 0.7 + next() * 0.9;
    const yaw = next() * Math.PI * 2;
    trunks[i] = { position: [x, 0.6 * s, z], rotation: [0, yaw, 0], scale: s };
    canopies[i] = { position: [x, 2.1 * s, z], rotation: [0, yaw, 0], scale: s };
    canopyColors[i] = hslLinear(0.27 + next() * 0.08, 0.45, 0.2 + next() * 0.12);
  }
  for (let i = 0; i < ROCKS; i += 1) {
    const s = 0.3 + next() * 0.8;
    rocks[i] = {
      position: [(next() - 0.5) * 160, 0.25 * s, (next() - 0.5) * 160],
      rotation: [0, next() * Math.PI * 2, 0],
      scale: s
    };
    rockColors[i] = hslLinear(0.08, 0.05, 0.3 + next() * 0.2);
  }
  return { trunks, canopies, canopyColors, rocks, rockColors };
}

describe("WP-2: StaticInstanceBatch (18,000-instance forest cache)", () => {
  it("packs and uploads 18,000 static forest instances ONCE, hits O(1) < 1 ms on repeat camera frames, and disposes cleanly", () => {
    const { trunks, canopies, canopyColors, rocks, rockColors } = buildForestSpecs();
    const cache = new StaticInstanceBatchCache();
    const mock = createMockGpuDevice();
    const trunkKey = { name: "trunks" };
    const canopyKey = { name: "canopies" };
    const rockKey = { name: "rocks" };

    const trunkBatch = cache.getOrCreate(trunkKey, {
      batchId: "forest:trunks",
      sourceRevision: 1,
      transforms: trunks,
      nodeSize: [0.36, 1.2, 0.36]
    });
    const canopyBatch = cache.getOrCreate(canopyKey, {
      batchId: "forest:canopies",
      sourceRevision: 1,
      transforms: canopies,
      colors: canopyColors,
      nodeSize: [1.8, 2.2, 1.8]
    });
    const rockBatch = cache.getOrCreate(rockKey, {
      batchId: "forest:rocks",
      sourceRevision: 1,
      transforms: rocks,
      colors: rockColors,
      nodeSize: [1, 1, 1]
    });

    expect(trunkBatch.instanceCount + canopyBatch.instanceCount + rockBatch.instanceCount).toBe(18_000);
    expect(trunkBatch.matrices.length).toBe(8000 * 16);
    expect(canopyBatch.colors?.length).toBe(8000 * 4);
    expect(rockBatch.colors?.length).toBe(2000 * 4);
    expect((trunkBatch.matrices as unknown as Record<symbol, unknown>)[STATIC_INSTANCE_TRANSFORMS_SYMBOL]).toBe(true);
    expect(staticInstanceBatchFor(trunkBatch.matrices)).toBe(trunkBatch);
    expect(staticInstanceRevisionFor(canopyBatch.matrices)).toBe(1);

    // Precomputed world bounds span the 160x160 forest scatter.
    expect(trunkBatch.worldBoundsMin[0]).toBeLessThan(-75);
    expect(trunkBatch.worldBoundsMax[0]).toBeGreaterThan(75);
    expect(canopyBatch.worldBoundsMax[1]).toBeGreaterThan(4);

    // Initial GPU upload: 3 matrix buffers + 2 color buffers = 5 buffers, 0 updateBuffer calls.
    const tUpload0 = trunkBatch.ensureGpuBuffers(mock.device);
    const cUpload0 = canopyBatch.ensureGpuBuffers(mock.device);
    const rUpload0 = rockBatch.ensureGpuBuffers(mock.device);
    expect(tUpload0.uploaded).toBe(true);
    expect(cUpload0.uploaded).toBe(true);
    expect(rUpload0.uploaded).toBe(true);
    expect(mock.createBufferCount).toBe(5);
    expect(mock.updateBufferCount).toBe(0);

    // Simulate 60 camera-only frames: unchanged sourceRevision -> 0 re-packs, 0 re-uploads, < 1 ms repeat access!
    const trunkOpts = { batchId: "forest:trunks", sourceRevision: 1, transforms: trunks, nodeSize: [0.36, 1.2, 0.36] as const };
    const canopyOpts = { batchId: "forest:canopies", sourceRevision: 1, transforms: canopies, colors: canopyColors, nodeSize: [1.8, 2.2, 1.8] as const };
    const rockOpts = { batchId: "forest:rocks", sourceRevision: 1, transforms: rocks, colors: rockColors, nodeSize: [1, 1, 1] as const };
    let allSameBatch = true;
    let anyUploaded = false;
    const t0 = performance.now();
    for (let frame = 0; frame < 60; frame += 1) {
      const tb = cache.getOrCreate(trunkKey, trunkOpts);
      const cb = cache.getOrCreate(canopyKey, canopyOpts);
      const rb = cache.getOrCreate(rockKey, rockOpts);
      if (tb !== trunkBatch || cb !== canopyBatch || rb !== rockBatch) allSameBatch = false;
      if (tb.ensureGpuBuffers(mock.device).uploaded || cb.ensureGpuBuffers(mock.device).uploaded || rb.ensureGpuBuffers(mock.device).uploaded) {
        anyUploaded = true;
      }
    }
    const repeatElapsedMs = performance.now() - t0;
    expect(allSameBatch).toBe(true);
    expect(anyUploaded).toBe(false);
    expect(repeatElapsedMs / 60).toBeLessThan(1);
    expect(trunkBatch.packCount).toBe(1);
    expect(trunkBatch.uploadCount).toBe(1);
    expect(canopyBatch.uploadCount).toBe(1);
    expect(rockBatch.uploadCount).toBe(1);
    expect(mock.createBufferCount).toBe(5);
    expect(mock.updateBufferCount).toBe(0);

    // Bumping sourceRevision disposes superseded GPU buffers and uploads once.
    const rockBatchV2 = cache.getOrCreate(rockKey, {
      batchId: "forest:rocks",
      sourceRevision: 2,
      transforms: rocks,
      colors: rockColors,
      nodeSize: [1, 1, 1]
    });
    expect(rockBatchV2).not.toBe(rockBatch);
    expect(rockBatch.disposed).toBe(true);
    expect(rUpload0.matrixBuffer.disposed).toBe(true);
    expect(rUpload0.colorBuffer?.disposed).toBe(true);
    expect(rockBatchV2.ensureGpuBuffers(mock.device).uploaded).toBe(true);
    expect(mock.createBufferCount).toBe(7);

    // Explicit disposal frees all live GPU buffers and is idempotent.
    trunkBatch.dispose();
    canopyBatch.dispose();
    rockBatchV2.dispose();
    trunkBatch.dispose();
    expect(trunkBatch.disposed).toBe(true);
    expect(mock.created.every(buf => buf.disposed)).toBe(true);
  });

  it("matches sceneMath.createModelMatrix and colorToLinearRgba numerically", () => {
    const specs: StaticInstanceTransformSpec[] = [
      { position: [3.25, -1.5, 7.5], rotation: [0, 1.23, 0], scale: 1.4 },
      { position: [-4, 2.5, 0.75], rotation: [0.35, -0.8, 0.6], scale: [1.2, 0.8, 1.5] },
      { position: [1, 2, 3], rotation: [0.2, 0.4, -0.1], scale: 0.9, pivot: [0.25, -0.5, 0.1] }
    ];
    const nodeSize: readonly [number, number, number] = [0.36, 1.2, 0.36];
    const packed = packStaticInstanceTransforms(specs, nodeSize);
    const unitBounds = { min: [-0.5, -0.5, -0.5] as const, max: [0.5, 0.5, 0.5] as const };

    for (let i = 0; i < specs.length; i += 1) {
      const ref = createModelMatrix(
        { kind: "primitive", primitive: "box", size: nodeSize, ...specs[i]! },
        unitBounds,
        false,
        0
      );
      for (let k = 0; k < 16; k += 1) {
        expect(packed[i * 16 + k]).toBeCloseTo(ref[k]!, 5);
      }
    }

    const colorInputs = [
      hslLinear(0.31, 0.45, 0.25),
      "color(srgb-linear 0.125 0.5 0.875 / 0.75)",
      "#6b4a32",
      "#f80",
      0x336699
    ] as const;
    const packedColors = packStaticInstanceColors(colorInputs, colorInputs.length);
    expect(packedColors).toBeDefined();
    for (let i = 0; i < colorInputs.length; i += 1) {
      const inp = colorInputs[i]!;
      const ref = colorToLinearRgba(typeof inp === "number" ? `#${inp.toString(16).padStart(6, "0")}` : inp);
      for (let c = 0; c < 4; c += 1) {
        expect(packedColors![i * 4 + c]).toBeCloseTo(ref[c]!, 5);
      }
    }

    const directOut = new Float32Array(4);
    writeFastLinearColor("#ffffff", directOut, 0);
    expect(Array.from(directOut)).toEqual([1, 1, 1, 1]);
  });
});

describe("WP-2: instancedMesh monotonic sourceRevision & autoInstancedBatching descriptors", () => {
  it("tracks monotonic sourceRevision and caches staticBatchDescriptor across unchanged frames", () => {
    const mesh = instancedMesh("box", undefined, 4);
    expect(mesh.sourceRevision).toBe(1);
    expect(mesh.transformRevision).toBe(1);
    expect(mesh.colorRevision).toBe(0);

    const d1 = mesh.staticBatchDescriptor;
    expect(mesh.staticBatchDescriptor).toBe(d1);
    expect(d1.sourceRevision).toBe(1);
    expect(d1.instanceCount).toBe(4);
    expect(d1.hasColors).toBe(false);
    expect((d1.matrices as unknown as Record<symbol, unknown>)[STATIC_INSTANCE_TRANSFORMS_SYMBOL]).toBe(true);

    // Chained handles share the same underlying state and revision counters.
    const moved = mesh.position(2, 0, -1) as typeof mesh;
    moved.setMatrixAt(0, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 0, 0, 1]);
    expect(mesh.transformRevision).toBe(2);
    expect(mesh.sourceRevision).toBe(2);

    mesh.setColorAt(0, "#34d399");
    expect(mesh.colorRevision).toBe(1);
    expect(mesh.sourceRevision).toBe(3);

    const d2 = mesh.staticBatchDescriptor;
    expect(d2).not.toBe(d1);
    expect(d2.sourceRevision).toBe(3);
    expect(d2.hasColors).toBe(true);
    expect(d2.worldBoundsMax[0]).toBeGreaterThanOrEqual(10);
    expect(mesh.staticBatchDescriptor).toBe(d2);

    mesh.instanceMatrix.needsUpdate = true;
    expect(mesh.sourceRevision).toBe(4);
    mesh.instanceColor.needsUpdate = true;
    expect(mesh.sourceRevision).toBe(5);
    mesh.count = 2;
    expect(mesh.sourceRevision).toBe(6);

    mesh.dispose();
  });

  it("attaches static batch descriptors on forest-shaped instanced items and preserves <= 8 total draws", () => {
    const owner = {
      primitiveEntries: [
        { node: { kind: "primitive", primitive: "plane", name: "ground" } },
        { node: { kind: "primitive", primitive: "cylinder", name: "trunks", instances: [{}] } },
        { node: { kind: "primitive", primitive: "cone", name: "canopies", instances: [{}] } },
        { node: { kind: "primitive", primitive: "sphere", name: "rocks", instances: [{}] } }
      ],
      actorEntries: [],
      itemCache: new Map()
    };
    const geo = Geometry.litCube(1);
    const mat = new PBRMaterial({ baseColor: [0.5, 0.5, 0.5, 1], roughness: 0.9 });
    const trunkMats = packStaticInstanceTransforms([{ position: [1, 0, 2] }, { position: [-3, 0, 4] }]);
    const canopyMats = packStaticInstanceTransforms([{ position: [1, 2, 2] }, { position: [-3, 2, 4] }]);
    const rockMats = packStaticInstanceTransforms([{ position: [5, 0, -2] }]);
    const items: RenderItem[] = [
      { geometry: geo, material: mat, label: "primitive-0:ground:ground", modelMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]), castShadow: false },
      { geometry: geo, material: mat, label: "primitive-1:trunks:trunks", instanceTransforms: trunkMats, castShadow: true },
      { geometry: geo, material: mat, label: "primitive-2:canopies:canopies", instanceTransforms: canopyMats, castShadow: true },
      { geometry: geo, material: mat, label: "primitive-3:rocks:rocks", instanceTransforms: rockMats, castShadow: true }
    ];

    const out1 = coalesceStaticPrimitiveRenderItems(owner as never, { staticBatching: true }, items, () => false, () => false);
    const out2 = coalesceStaticPrimitiveRenderItems(owner as never, { staticBatching: true }, items, () => false, () => false);

    // 4 forward draws + 3 shadow casters = 7 draws <= 8 (forest gate).
    const shadowCasters = out1.filter(item => item.castShadow === true).length;
    expect(out1.length).toBe(4);
    expect(out1.length + shadowCasters).toBe(7);
    expect(out1.length + shadowCasters).toBeLessThanOrEqual(8);

    const d1 = (out1[1] as unknown as Record<symbol, unknown>)[STATIC_INSTANCE_BATCH_SYMBOL];
    const d2 = (out2[1] as unknown as Record<symbol, unknown>)[STATIC_INSTANCE_BATCH_SYMBOL];
    expect(d1).toBeDefined();
    expect(d2).toBe(d1);
    expect((out1[1] as unknown as Record<symbol, unknown>)[STATIC_INSTANCE_REVISION_SYMBOL]).toBe(1);

    disposeAutoInstancedSceneState(owner);
    geo.dispose();
    mat.dispose();
  });

  it("merges still primitives while motion blur is on, and not under TAA", () => {
    const geo = Geometry.litCube(1), mat = new PBRMaterial();
    const at = (x: number): Float32Array => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]);
    const merged = (effect: object): number => {
      const owner = { primitiveEntries: [0, 1, 2].map((index) => ({ node: { kind: "primitive", primitive: "box", name: `post-${index}` } })), actorEntries: [], itemCache: new Map(), liveNodes: [effect] };
      const items: RenderItem[] = [0, 1, 2].map((index) => ({ geometry: geo, material: mat, label: `primitive-${index}:post:post`, modelMatrix: at(index * 2) }));
      const count = coalesceStaticPrimitiveRenderItems(owner as never, { staticBatching: true }, items, () => false, () => false).length;
      disposeAutoInstancedSceneState(owner);
      return count;
    };
    expect(merged({ kind: "effect", effect: "motion-blur" })).toBe(1);
    expect(merged({ kind: "effect", effect: "anti-alias", mode: "taa" })).toBe(3);
    geo.dispose();
    mat.dispose();
  });
});

describe("WP-2: WebGPUDevice static instance caching & multi-pass command-encoder batching", () => {
  const flags: QrFlags = { values: {}, on: () => true };
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

  async function createWebGPUFixture() {
    let encodersCreated = 0;
    let renderPassesBegun = 0;
    let queueSubmits = 0;
    const writes: Array<{ label?: string; byteLength: number }> = [];
    const drawCalls: Array<{ vertexCount: number; instanceCount: number }> = [];

    const native = {
      queue: {
        submit(commands: readonly unknown[]) {
          if (commands.length > 0) queueSubmits += 1;
        },
        onSubmittedWorkDone: async () => {},
        writeTexture() {},
        writeBuffer(buffer: { label?: string }, _offset: number, data: ArrayBuffer | ArrayBufferView, _dataOffset = 0, size?: number) {
          const byteLength = size ?? (data instanceof ArrayBuffer ? data.byteLength : data.byteLength);
          writes.push({ label: buffer.label, byteLength });
        }
      },
      createBuffer: ({ label, size }: { readonly label?: string; readonly size: number }) => ({ label, size, destroy() {} }),
      createTexture: () => ({ createView: () => ({}), destroy() {} }),
      createShaderModule: () => ({}),
      createSampler: () => ({}),
      createRenderPipeline: () => ({ getBindGroupLayout: (index: number) => ({ index }) }),
      createBindGroup: (descriptor: unknown) => ({ descriptor }),
      createCommandEncoder: () => {
        encodersCreated += 1;
        return {
          beginRenderPass: () => {
            renderPassesBegun += 1;
            return {
              setPipeline() {},
              setBindGroup() {},
              setVertexBuffer() {},
              setIndexBuffer() {},
              setViewport() {},
              setScissorRect() {},
              draw(vertexCount: number, instanceCount = 1) {
                drawCalls.push({ vertexCount, instanceCount });
              },
              drawIndexed(indexCount: number, instanceCount = 1) {
                drawCalls.push({ vertexCount: indexCount, instanceCount });
              },
              end() {}
            };
          },
          finish: () => ({})
        };
      },
      destroy() {}
    };

    const device = await WebGPUDevice.create({
      adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike },
      nativeDrawBatching: true
    });
    const features = normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], environment: "none" });
    const generated = generateProgramImpl(features, { flags });
    const shader = device.createShaderProgram({
      label: "generated-pbr",
      marker: GENERATED_PROGRAM_MARKER,
      vertex: generated.vertex,
      fragment: generated.fragment,
      generatedProgram: generated.descriptor!
    });
    const vertices = device.createBuffer("vertex", 72);
    const frame = device.createBuffer("uniform", 304, new Float32Array(76));
    const uniforms = (): Map<string, UniformValue> => new Map<string, UniformValue>([
      ["u_modelMatrix", identity],
      ["u_normalMatrix", identity],
      ["u_baseColor", [0.4, 0.6, 0.3, 1]],
      ["u_metallic", 0],
      ["u_roughness", 0.9]
    ]);
    return {
      device,
      shader,
      vertices,
      frame,
      uniforms,
      writes,
      drawCalls,
      get encodersCreated() { return encodersCreated; },
      get renderPassesBegun() { return renderPassesBegun; },
      get queueSubmits() { return queueSubmits; }
    };
  }

  it("uploads StaticInstanceBatch GPU buffers ONCE and performs zero queue.writeBuffer on static repeat frames", async () => {
    const f = await createWebGPUFixture();
    const cache = new StaticInstanceBatchCache();
    const key = { id: "static-trees" };
    const transforms: StaticInstanceTransformSpec[] = Array.from({ length: 64 }, (_, i) => ({
      position: [i * 2, 0, -i],
      rotation: [0, i * 0.1, 0],
      scale: 1
    }));
    const colors = Array.from({ length: 64 }, () => hslLinear(0.3, 0.45, 0.25));
    const batch = cache.getOrCreate(key, { batchId: "trees", sourceRevision: 1, transforms, colors });

    const firstBind = f.device.bindStaticInstanceBatch(batch);
    expect(firstBind.uploaded).toBe(true);
    expect(firstBind.matrixBuffer.byteLength).toBe(64 * 64);
    expect(firstBind.colorBuffer?.byteLength).toBe(64 * 16);

    const writesAfterFirstUpload = f.writes.length;
    for (let i = 0; i < 10; i += 1) {
      const repeatBind = f.device.bindStaticInstanceBatch(batch);
      expect(repeatBind.uploaded).toBe(false);
      expect(repeatBind.matrixBuffer).toBe(firstBind.matrixBuffer);
      expect(repeatBind.colorBuffer).toBe(firstBind.colorBuffer);
    }
    expect(f.writes.length).toBe(writesAfterFirstUpload);

    // Revision bump uploads once with fresh GPU buffers.
    const batchV2 = cache.getOrCreate(key, { batchId: "trees", sourceRevision: 2, transforms, colors });
    const secondBind = f.device.bindStaticInstanceBatch(batchV2);
    expect(secondBind.uploaded).toBe(true);
    expect(f.writes.length).toBeGreaterThan(writesAfterFirstUpload);

    batchV2.dispose();
    f.device.releaseStaticInstanceBatch(batchV2);
    f.device.dispose();
  });

  it("submits instanced PBR draws via drawStaticInstanceBatch with zero per-frame instance GPU writes", async () => {
    const f = await createWebGPUFixture();
    const instFeatures = normalizeProgramFeatures({
      lighting: "lit",
      maps: {},
      extensions: [],
      environment: "none",
      instancing: { color: true }
    });
    const instGenerated = generateProgramImpl(instFeatures, { flags });
    const instShader = f.device.createShaderProgram({
      label: "generated-instanced-pbr",
      marker: GENERATED_PROGRAM_MARKER,
      vertex: instGenerated.vertex,
      fragment: instGenerated.fragment,
      generatedProgram: instGenerated.descriptor!
    });
    const target = f.device.createRenderTarget({ width: 4, height: 4, format: "rgba16f", depth: false, label: "inst-target" });
    const cache = new StaticInstanceBatchCache();
    const transforms: StaticInstanceTransformSpec[] = Array.from({ length: 64 }, (_, i) => ({
      position: [i * 1.5, 0, -i],
      rotation: [0, i * 0.2, 0],
      scale: 1
    }));
    const colors = Array.from({ length: 64 }, (_, i) => hslLinear(0.25 + (i % 8) * 0.01, 0.45, 0.25));
    const batch = cache.getOrCreate({ id: "canopies" }, { batchId: "forest:canopies", sourceRevision: 1, transforms, colors });

    // Frame 0: uploads instance matrix + color buffers once and draws 64 instances.
    f.device.beginFrame(4, 4);
    f.device.setRenderTarget(target);
    f.device.bindUniformBuffer(f.frame, 0);
    f.device.beginDrawBatch();
    f.device.drawStaticInstanceBatch({
      label: "canopies-draw",
      topology: "triangles",
      vertexBuffer: f.vertices,
      vertexFormat: VertexFormat.P3N3,
      vertexCount: 3,
      shader: instShader,
      uniforms: f.uniforms()
    }, batch);
    f.device.endDrawBatch();
    f.device.endFrame();

    const instanceWritesFrame0 = f.writes.filter(w => w.label?.startsWith("aura3d-vertex-"));
    expect(instanceWritesFrame0.length).toBe(2); // 1 matrix buffer + 1 color buffer
    expect(f.drawCalls.at(-1)).toEqual({ vertexCount: 3, instanceCount: 64 });

    // Frames 1..5: zero vertex/instance buffer uploads across 5 repeat frames.
    const writesBeforeRepeat = f.writes.length;
    for (let frame = 0; frame < 5; frame += 1) {
      f.device.beginFrame(4, 4);
      f.device.setRenderTarget(target);
      f.device.bindUniformBuffer(f.frame, 0);
      f.device.beginDrawBatch();
      f.device.drawStaticInstanceBatch({
        label: "canopies-draw",
        topology: "triangles",
        vertexBuffer: f.vertices,
        vertexFormat: VertexFormat.P3N3,
        vertexCount: 3,
        shader: instShader,
        uniforms: f.uniforms()
      }, batch);
      f.device.endDrawBatch();
      f.device.endFrame();
    }
    const repeatVertexWrites = f.writes.slice(writesBeforeRepeat).filter(w => w.label?.startsWith("aura3d-vertex-"));
    expect(repeatVertexWrites).toHaveLength(0);
    expect(f.drawCalls).toHaveLength(6);
    expect(f.drawCalls.every(call => call.instanceCount === 64)).toBe(true);

    batch.dispose();
    f.device.releaseStaticInstanceBatch(batch);
    f.device.dispose();
  });

  it("batches consecutive render passes across multiple render targets onto ONE WebGPU command encoder", async () => {
    const f = await createWebGPUFixture();
    const shadowTarget = f.device.createRenderTarget({ width: 4, height: 4, format: "rgba16f", depth: false, label: "shadow" });
    const forwardTarget = f.device.createRenderTarget({ width: 4, height: 4, format: "rgba16f", depth: false, label: "forward" });
    const postTarget = f.device.createRenderTarget({ width: 4, height: 4, format: "rgba16f", depth: false, label: "post" });

    const encodersBefore = f.encodersCreated;
    const submitsBefore = f.queueSubmits;
    const passesBefore = f.renderPassesBegun;

    f.device.beginFrame(4, 4);
    f.device.beginPassGroupBatch();
    try {
      f.device.bindUniformBuffer(f.frame, 0);

      f.device.setRenderTarget(shadowTarget);
      f.device.beginDrawBatch();
      f.device.draw({ label: "shadow-draw", topology: "triangles", vertexBuffer: f.vertices, vertexFormat: VertexFormat.P3N3, vertexCount: 3, shader: f.shader, uniforms: f.uniforms() });
      f.device.endDrawBatch();

      f.device.setRenderTarget(forwardTarget);
      f.device.beginDrawBatch();
      f.device.draw({ label: "forward-draw-1", topology: "triangles", vertexBuffer: f.vertices, vertexFormat: VertexFormat.P3N3, vertexCount: 3, shader: f.shader, uniforms: f.uniforms() });
      f.device.draw({ label: "forward-draw-2", topology: "triangles", vertexBuffer: f.vertices, vertexFormat: VertexFormat.P3N3, vertexCount: 3, shader: f.shader, uniforms: f.uniforms() });
      f.device.endDrawBatch();

      f.device.setRenderTarget(postTarget);
      f.device.beginDrawBatch();
      f.device.draw({ label: "post-draw", topology: "triangles", vertexBuffer: f.vertices, vertexFormat: VertexFormat.P3N3, vertexCount: 3, shader: f.shader, uniforms: f.uniforms() });
      f.device.endDrawBatch();

      // Nothing submitted yet while pass group is open.
      expect(f.queueSubmits - submitsBefore).toBe(0);
    } finally {
      f.device.endPassGroupBatch();
      f.device.endFrame();
    }

    // All 3 render-target passes shared ONE WebGPU command encoder & ONE queue.submit()!
    expect(f.encodersCreated - encodersBefore).toBe(1);
    expect(f.queueSubmits - submitsBefore).toBe(1);
    expect(f.renderPassesBegun - passesBefore).toBe(3);
    expect(f.drawCalls).toHaveLength(4);

    f.device.dispose();
  });
});

describe("WP-2: tools/bench-vs-threejs/harness/scale-curves.mjs", () => {
  it("computes exact production-evidence.mjs quantiles (sorted[Math.ceil(n * p) - 1]) and rejects invalid inputs", () => {
    const samples = [3.0, 1.0, 2.0, 1.0, 2.0, 1.0, 2.0, 1.0, 2.0, 1.0, 2.0, 1.0, 2.0, 1.0, 2.0, 1.0, 2.0, 1.0, 2.0, 1.0];
    const q = computeScaleQuantiles(samples);
    expect(q.medianMs).toBe(1.0);
    expect(q.p95Ms).toBe(2.0);
    expect(q.p99Ms).toBe(3.0);
    expect(q.medianMs <= q.p95Ms && q.p95Ms <= q.p99Ms).toBe(true);

    expect(computeScaleQuantiles([4.25])).toMatchObject({ medianMs: 4.25, p95Ms: 4.25, p99Ms: 4.25 });
    expect(() => computeScaleQuantiles([])).toThrow();
    expect(() => computeScaleQuantiles([1, 0, 2])).toThrow();
    expect(() => computeScaleQuantiles([1, -0.5, 2])).toThrow();
    expect(() => computeScaleQuantiles([1, Number.NaN, 2])).toThrow();
  });

  it("writes content-addressed scale curves passing production.mjs:scale and production-evidence.mjs verification", async () => {
    const root = mkdtempSync(join(tmpdir(), "aura-scale-curves-"));
    const candidate = "a".repeat(40);
    const lockfileSha256 = "b".repeat(64);
    const tarballSetSha256 = "c".repeat(64);
    try {
      const parsed = parseCliArgs([
        "--candidate", candidate,
        "--evidence-root", root,
        "--comparator", "0.187.0",
        "--lockfile-sha", lockfileSha256,
        "--tarball-set-sha", tarballSetSha256,
        "--dry-run"
      ]);
      expect(parsed).toMatchObject({ candidate, evidenceRoot: root, comparator: "0.187.0", lockfileSha256, tarballSetSha256, dryRun: true });

      const result = await runScaleCurves({
        candidate,
        evidenceRoot: root,
        comparator: "0.187.0",
        lockfileSha256,
        tarballSetSha256,
        frames: 20,
        warmup: 2,
        dryRun: true
      });

      expect(validateScaleCurves(result.scale).ok).toBe(true);
      expect(result.scale.instances.at(-1)!.size).toBeGreaterThanOrEqual(100_000);
      expect(result.scale.visibleTriangles.at(-1)!.size).toBeGreaterThanOrEqual(10_000_000);
      expect(result.scale.actors.at(-1)!.size).toBeGreaterThanOrEqual(1_000);
      expect(result.scale.particles.at(-1)!.size).toBeGreaterThanOrEqual(1_000_000);

      // Verify every content-addressed raw file matches production-evidence.mjs:51-59.
      const productionDir = join(root, candidate, "production");
      for (const [name, curve] of Object.entries(result.scale) as Array<[string, Array<{ size: number; medianMs: number; p95Ms: number; p99Ms: number; rawSha256: string }>]>) {
        for (const point of curve) {
          const bytes = readFileSync(join(productionDir, point.rawSha256));
          expect(createHash("sha256").update(bytes).digest("hex")).toBe(point.rawSha256);
          const raw = JSON.parse(bytes.toString("utf8"));
          expect(raw.identity).toEqual({ candidate, comparator: "0.187.0", tarballSetSha256, lockfileSha256 });
          expect(raw.key).toBe(`${name}/${point.size}`);
          const sorted = [...raw.frameMs].sort((a: number, b: number) => a - b);
          const q = (p: number) => sorted[Math.ceil(sorted.length * p) - 1];
          expect(point.medianMs).toBe(q(0.5));
          expect(point.p95Ms).toBe(q(0.95));
          expect(point.p99Ms).toBe(q(0.99));
        }
      }

      // Confirm productionTargets marks the `scale` target as PASS.
      const targets = productionTargets(candidate, {
        candidate,
        comparator: "0.187.0",
        lockfileSha256,
        tarballSetSha256,
        scale: result.scale
      });
      const scaleTarget = targets.find((row: { id: string }) => row.id === "scale");
      expect(scaleTarget?.status).toBe("PASS");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
