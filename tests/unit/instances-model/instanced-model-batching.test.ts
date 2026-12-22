/**
 * `instances.model` draw options: per-instance distance LOD with hysteresis, spatial chunks with per-chunk frustum
 * culling, `maxInstancesPerDraw` draw splits, `static` merging, `shadowLod` and the octahedral impostor band, driven
 * through `expandInstancedModelBatch` (the function the production render input calls each frame), plus the geometry
 * kit and the builder normalization.
 */
import { describe, expect, it } from "vitest";
import { Geometry, PBRMaterial, IndexBuffer, RenderPipeline, VertexBuffer, VertexFormat, type RenderItem } from "../../../packages/rendering/src/index.js";
import {
  disposeInstancedModelBatch,
  expandInstancedModelBatch,
  instancedModelBatchStats,
  selectInstanceLevel,
  type AuraInstanceBatchingSpec,
  type InstanceBatchFrameInput
} from "../../../packages/engine/src/instances-model/InstancedModelBatching.js";
import { clusteredLodGeometry, impostorMeshFromItems, mergeInstancedGeometry, triangleCount } from "../../../packages/engine/src/instances-model/InstanceLodGeometry.js";
import { instances, normalizeInstanceBatching } from "../../../packages/engine/src/agent-api/nodes/instances.js";
import { nodeUsesInstancedModelBatching } from "../../../packages/engine/src/agent-api/compiler/instancedModelBatchingSlot.js";
import { perspectiveMat4, lookAtMat4, multiplyMat4 } from "../../../packages/scene/src/MathTypes.js";

const sphere = () => Geometry.uvSphere(0.5, 32, 16);
const translate = (x: number, y: number, z: number, s = 1) => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, x, y, z, 1];
const IDENTITY = translate(0, 0, 0);

function rootsAlongZ(count: number, spacing: number): Float32Array {
  const out = new Float32Array(count * 16);
  for (let i = 0; i < count; i += 1) out.set(translate(0, 0, -i * spacing), i * 16);
  return out;
}

function camera(eye: [number, number, number], target: [number, number, number]): Float32Array {
  const projection = perspectiveMat4(Math.PI / 3, 1, 0.1, 5000);
  return new Float32Array(multiplyMat4(projection, lookAtMat4(eye, target, [0, 1, 0])));
}

function frame(overrides: Partial<InstanceBatchFrameInput> & { spec?: AuraInstanceBatchingSpec }, geometry = sphere()): InstanceBatchFrameInput {
  const template = { geometry, material: new PBRMaterial({ baseColor: [0.2, 0.6, 0.3, 1] }), label: "actor-0:mesh-0:tree", castShadow: true, receiveShadow: true } as RenderItem;
  return {
    name: "trees",
    actor: {} as never,
    lod: undefined,
    spec: {},
    roots: rootsAlongZ(10, 10),
    templates: [template],
    locals: [IDENTITY],
    cameraPosition: [0, 0, 5],
    viewProjection: camera([0, 0, 5], [0, 0, -50]),
    lights: [{ kind: "directional", color: [1, 1, 1], intensity: 3, position: [0, 0, 0], direction: [0, -1, 0], range: 0, spotAngle: 0, penumbra: 0 } as never],
    warn: () => {},
    ...overrides
  };
}

const instanceCount = (items: readonly RenderItem[], match: (item: RenderItem) => boolean) =>
  items.filter(match).reduce((sum, item) => sum + (item.instanceTransforms ? item.instanceTransforms.length / 16 : 1), 0);

describe("level selection", () => {
  it("follows the root-LOD rule with hysteresis and an out-of-range band", () => {
    expect(selectInstanceLevel(5, [10, 30], -1, 0)).toBe(0);
    expect(selectInstanceLevel(20, [10, 30], -1, 0)).toBe(1);
    expect(selectInstanceLevel(31, [10, 30], -1, 0)).toBe(2);
    // Inside the hysteresis band the previous level holds.
    expect(selectInstanceLevel(11, [10, 30], 0, 2)).toBe(0);
    expect(selectInstanceLevel(13, [10, 30], 0, 2)).toBe(1);
    expect(selectInstanceLevel(9, [10, 30], 1, 2)).toBe(1);
    expect(selectInstanceLevel(7, [10, 30], 1, 2)).toBe(0);
  });
});

describe("per-instance LOD", () => {
  it("draws near instances at level 0, mid at reduced level 1 and culls past the last level", () => {
    const key = {};
    const items = expandInstancedModelBatch(key, frame({ lod: { levels: [{ maxDistance: 25 }, { maxDistance: 60 }] } }));
    try {
      const lod0 = items.filter((item) => item.lodLevel === 0);
      const lod1 = items.filter((item) => item.lodLevel === 1);
      // Instances at z=0..-90 seen from z=5: distances 5, 15, 25 | 35, 45, 55 | 65+ culled.
      expect(instanceCount(lod0, () => true)).toBe(3);
      expect(instanceCount(lod1, () => true)).toBe(3);
      expect(triangleCount(lod1[0]!.geometry)).toBeLessThan(triangleCount(lod0[0]!.geometry));
      expect(triangleCount(lod1[0]!.geometry)).toBeGreaterThan(triangleCount(lod0[0]!.geometry) * 0.2);
    } finally { disposeInstancedModelBatch(key); }
  });

  it("gives every draw its own temporal object, whatever key the model's template carries", () => {
    const key = {}, input = frame({ lod: { levels: [{ maxDistance: 25 }, { maxDistance: 60 }] } });
    const items = expandInstancedModelBatch(key, { ...input, templates: input.templates.map((template) => ({ ...template, temporalObjectKey: key })) });
    try {
      expect(items.length).toBeGreaterThan(1);
      expect(new Set(items.map((item) => item.temporalObjectKey)).size).toBe(items.length);
    } finally { disposeInstancedModelBatch(key); }
  });

  it("re-buckets when the camera moves and keeps stable arrays when it does not", () => {
    const key = {};
    const lod = { levels: [{ maxDistance: 25 }, { maxDistance: 1000 }] };
    const geometry = sphere();
    const a = expandInstancedModelBatch(key, frame({ lod }, geometry));
    const b = expandInstancedModelBatch(key, frame({ lod }, geometry));
    try {
      expect(b.map((item) => item.instanceTransforms)).toEqual(a.map((item) => item.instanceTransforms));
      expect(b[0]!.instanceTransforms).toBe(a[0]!.instanceTransforms);
      const moved = expandInstancedModelBatch(key, frame({ lod, cameraPosition: [0, 0, -95], viewProjection: camera([0, 0, -95], [0, 0, 0]) }, geometry));
      // Distances 5 and 15 step up to level 0; the instance at exactly 25 m keeps level 1 (stepping up needs < 25).
      expect(instanceCount(moved.filter((item) => item.lodLevel === 0), () => true)).toBe(2);
    } finally { disposeInstancedModelBatch(key); }
  });
});

describe("chunks, draw splits and culling", () => {
  it("splits into chunk draws and culls chunks outside the frustum", () => {
    const key = {};
    const items = expandInstancedModelBatch(key, frame({ spec: { chunkSize: 20 }, cameraPosition: [0, 0, 5], viewProjection: camera([0, 0, 5], [0, 0, 50]) }));
    try {
      // z = 0..-90 in 20 m cells: 6 chunks, one draw each. Looking away from all of them every chunk is culled from
      // the view (its draws stay for the shadow passes; the renderer culls them from the colour pass by bounds).
      expect(items).toHaveLength(6);
      const stats = instancedModelBatchStats().get("trees")!;
      expect(stats.chunks).toBe(6);
      expect(stats.visibleChunks).toBe(0);
      expect(stats.culled).toBe(10);
    } finally { disposeInstancedModelBatch(key); }
  });

  it("caps every draw at maxInstancesPerDraw", () => {
    const key = {};
    const items = expandInstancedModelBatch(key, frame({ spec: { maxInstancesPerDraw: 3 } }));
    try {
      expect(items).toHaveLength(4);
      expect(items.map((item) => item.instanceTransforms!.length / 16)).toEqual([3, 3, 3, 1]);
    } finally { disposeInstancedModelBatch(key); }
  });
});

describe("static merge", () => {
  it("bakes each chunk into one pre-transformed mesh", () => {
    const key = {};
    const geometry = sphere();
    const items = expandInstancedModelBatch(key, frame({ spec: { static: true } }, geometry));
    try {
      expect(items).toHaveLength(1);
      expect(items[0]!.instanceTransforms).toBeUndefined();
      expect(items[0]!.geometry.vertexBuffer.vertexCount).toBe(geometry.vertexBuffer.vertexCount * 10);
      expect(items[0]!.geometry.bounds.min[2]).toBeCloseTo(-90.5, 3);
    } finally { disposeInstancedModelBatch(key); }
  });

  it("keeps wind-swayed batches instanced", () => {
    const key = {};
    const items = expandInstancedModelBatch(key, frame({ spec: { static: true }, forceInstanced: true }));
    try { expect(items[0]!.instanceTransforms!.length / 16).toBe(10); } finally { disposeInstancedModelBatch(key); }
  });
});

describe("shadowLod and the impostor band", () => {
  it("lod1 gives level-0 draws a coarser shadow geometry", () => {
    const key = {};
    const items = expandInstancedModelBatch(key, frame({ spec: { shadowLod: "lod1" } }));
    try {
      expect(items[0]!.shadowGeometry).toBeDefined();
      expect(triangleCount(items[0]!.shadowGeometry!)).toBeLessThan(triangleCount(items[0]!.geometry));
    } finally { disposeInstancedModelBatch(key); }
  });

  it("impostor draws the far band as octahedral cards that cast; shadowLod impostor adds caster-only cards", () => {
    const key = {};
    const items = expandInstancedModelBatch(key, frame({ spec: { impostor: { atlas: "auto", distance: 25, tileResolution: 8 }, shadowLod: "impostor" } }));
    try {
      const cards = items.filter((item) => item.label?.includes(":impostor:"));
      const proxies = items.filter((item) => item.label?.includes(":impostor-shadow:"));
      const meshes = items.filter((item) => item.lodLevel === 0);
      expect(instanceCount(cards, () => true)).toBe(7);
      expect(cards.every((item) => item.castShadow === true)).toBe(true);
      expect(meshes.every((item) => item.castShadow === false)).toBe(true);
      expect(instanceCount(proxies, () => true)).toBe(3);
      const material = cards[0]!.material as unknown as { getParameter(name: string): unknown; customDepthShaderKey?: string };
      expect(material.customDepthShaderKey).toBeDefined();
      expect(material.getParameter("u_a3dImpGate")).toBe(0);
      expect((proxies[0]!.material as unknown as { getParameter(name: string): unknown }).getParameter("u_a3dImpGate")).toBe(1);
      // Card shading follows the scene sun (direction is light travel; the card wants object-to-sun).
      expect(Array.from(material.getParameter("u_impSunDirection") as number[]).map((v) => Math.round(v) + 0)).toEqual([0, 1, 0]);
    } finally { disposeInstancedModelBatch(key); }
  });
});

describe("geometry kit", () => {
  it("clusters to about the requested ratio and keeps the vertex format", () => {
    const source = sphere();
    const reduced = clusteredLodGeometry(source, 0.5);
    expect(triangleCount(reduced)).toBeLessThanOrEqual(triangleCount(source) * 0.5);
    expect(triangleCount(reduced)).toBeGreaterThan(triangleCount(source) * 0.15);
    expect(reduced.vertexBuffer.format.attributes.map((a) => a.semantic)).toEqual(source.vertexBuffer.format.attributes.map((a) => a.semantic));
  });

  it("never merges vertices of different texture islands, so palette colours stay on their parts", () => {
    // Two spheres in one mesh, each mapped to its own palette cell.
    const part = Geometry.uvSphere(0.5, 32, 16);
    const count = part.vertexBuffer.vertexCount, format = VertexFormat.P3N3T2;
    const buffer = new VertexBuffer(format, count * 2);
    const index: number[] = [];
    for (const [copy, u] of [[0, 0.1], [1, 0.9]] as const) {
      for (let v = 0; v < count; v += 1) for (const { semantic } of format.attributes) {
        const value = semantic === "uv" ? [u, 0.5] : [...part.vertexBuffer.getAttribute(v, semantic)];
        buffer.setAttribute(copy * count + v, semantic, semantic === "position" ? [value[0]! + copy * 0.3, value[1]!, value[2]!] : value);
      }
      for (const i of part.indexBuffer!.data) index.push(i + copy * count);
    }
    const reduced = clusteredLodGeometry(new Geometry(buffer, new IndexBuffer(Uint32Array.from(index), count * 2), "triangles"), 0.2);
    expect(triangleCount(reduced)).toBeLessThan(index.length / 3 * 0.25);
    for (let v = 0; v < reduced.vertexBuffer.vertexCount; v += 1) {
      expect([0.1, 0.9].some((u) => Math.abs(reduced.vertexBuffer.getAttribute(v, "uv")[0]! - u) < 1e-3)).toBe(true);
    }
  });

  it("merges mirrored copies with flipped winding", () => {
    const tri = Geometry.litPlane();
    const merged = mergeInstancedGeometry(tri, new Float32Array([...IDENTITY, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1]));
    const index = merged.indexBuffer!.data;
    const half = index.length / 2;
    const offset = tri.vertexBuffer.vertexCount;
    expect(index[half]! - offset).toBe(index[0]);
    expect(index[half + 1]! - offset).toBe(index[2]);
  });

  it("flattens mesh items into an impostor bake input with albedo", () => {
    const mesh = impostorMeshFromItems([{ geometry: sphere(), material: new PBRMaterial({ baseColor: [1, 0, 0, 1] }), modelMatrix: translate(0, 2, 0) }]);
    expect(mesh).toBeDefined();
    expect(mesh!.colors![0]).toBeCloseTo(1);
    expect(mesh!.colors![1]).toBeCloseTo(0);
    expect(Math.min(...Array.from({ length: mesh!.positions.length / 3 }, (_, i) => mesh!.positions[i * 3 + 1]!))).toBeCloseTo(1.5, 3);
  });
});

describe("builder", () => {
  const asset = { kind: "aura-asset-ref", id: "tree", type: "model", format: "glb", url: "/tree.glb", hash: "sha256-0" } as never;
  const transforms = [{ position: [0, 0, 0] as const }];

  it("normalizes the draw options and validates them", () => {
    expect(normalizeInstanceBatching({ transforms }, 1)).toBeUndefined();
    expect(normalizeInstanceBatching({ transforms, static: true, impostor: "auto", maxInstancesPerDraw: 8 }, 300))
      .toEqual({ static: true, chunkSize: 32, impostor: { atlas: "auto" }, maxInstancesPerDraw: 8 });
    expect(() => normalizeInstanceBatching({ transforms, chunkSize: 0 }, 1)).toThrow(/chunkSize/);
    expect(() => normalizeInstanceBatching({ transforms, maxInstancesPerDraw: 1.5 }, 1)).toThrow(/maxInstancesPerDraw/);
    expect(() => normalizeInstanceBatching({ transforms, lod: { levels: [] } }, 1)).toThrow(/lod/);
    expect(() => normalizeInstanceBatching({ transforms, lod: { levels: [{ maxDistance: 5 }] }, impostor: { distance: 4 } }, 1)).toThrow(/impostor.distance/);
  });

  it("stamps instanceBatching and reports no OPTION_IGNORED notes", () => {
    const node = instances.model(asset, { transforms, lod: { levels: [{ maxDistance: 10 }] }, static: true, shadowLod: "lod1" }).toJSON() as unknown as Record<string, unknown>;
    expect(node.instanceBatching).toEqual({ static: true, shadowLod: "lod1" });
    expect(node.instanceLod).toEqual({ levels: [{ maxDistance: 10 }] });
    expect(node.unappliedOptions).toBeUndefined();
    expect(nodeUsesInstancedModelBatching(node as never)).toBe(true);
  });

  it("regression: a batch with no draw options keeps the plain instanced path", () => {
    const node = instances.model(asset, { transforms }).toJSON() as unknown as Record<string, unknown>;
    expect(node.instanceBatching).toBeUndefined();
    expect(nodeUsesInstancedModelBatching(node as never)).toBe(false);
  });
});

describe("WebGPU GPU-driven path", () => {
  function fakeWebGpu() {
    const submits: unknown[] = [];
    const pipelines: string[] = [];
    const writes: number[] = [];
    let id = 0;
    const native = {
      limits: { maxStorageBuffersPerShaderStage: 8, maxStorageBufferBindingSize: 1 << 27, maxBufferSize: 1 << 28 },
      createShaderModule: (d: { code: string }) => ({ code: d.code }),
      createComputePipeline: (d: { label: string }) => { pipelines.push(d.label); return { getBindGroupLayout: () => ({}) }; },
      createBindGroup: (d: object) => d,
      createCommandEncoder: () => {
        const commands: string[] = [];
        return {
          beginComputePass: (d: { label: string }) => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups: (x: number) => commands.push(`${d.label}:${x}`), end() {} }),
          copyBufferToBuffer: (_a: unknown, _ao: number, _b: unknown, _bo: number, size: number) => commands.push(`copy:${size}`),
          finish: () => commands
        };
      }
    };
    const buffer = (byteLength: number, usage: string) => ({ id: id++, byteLength, usage, dispose() {}, native: { size: byteLength, usage: 0xffff, destroy() {} } });
    const device = {
      kind: "webgpu",
      contextLost: false,
      nativeGpuDevice: native,
      createBuffer: (usage: string, byteLength: number) => buffer(byteLength, usage),
      createIndirectStorageBuffer: (byteLength: number) => buffer(byteLength, "indirect"),
      getNativeStorageBuffer: (b: { native: unknown }) => b.native,
      updateBuffer: (_b: unknown, offset: number) => writes.push(offset),
      resourceInterop: { submit: (commands: unknown[]) => { submits.push(...commands); return submits.length; } }
    };
    return { device: device as never, submits, pipelines, writes };
  }

  it("switches to compute-selected indirect draws once the contributor has seen the WebGPU device", async () => {
    const { INSTANCE_LOD_GPU_CONTRIBUTOR } = await import("../../../packages/engine/src/instances-model/InstancedModelBatching.js");
    const gpu = fakeWebGpu();
    const key = {};
    const geometry = sphere();
    const input = () => frame({ lod: { levels: [{ maxDistance: 25 }, { maxDistance: 60 }] }, spec: { shadowLod: "lod1", maxInstancesPerDraw: 4 } }, geometry);
    try {
      const first = expandInstancedModelBatch(key, input());
      expect(first.every((item) => item.gpuInstances === undefined)).toBe(true);
      INSTANCE_LOD_GPU_CONTRIBUTOR.collect!(first as never, { device: gpu.device } as never);
      const second = expandInstancedModelBatch(key, input());
      expect(second.length).toBeGreaterThan(0);
      expect(second.every((item) => item.gpuInstances?.device === gpu.device)).toBe(true);
      // Two mesh levels x ceil(10 / 4) draws; each keeps the full instance list for bounds and other backends.
      expect(second).toHaveLength(6);
      expect(second.every((item) => item.instanceTransforms!.length === 160 && item.frustumCulled === false)).toBe(true);
      expect(second.filter((item) => item.lodLevel === 0).every((item) => item.shadowGeometry !== undefined && item.gpuInstances!.shadow !== undefined)).toBe(true);
      expect(new Set(second.map((item) => item.gpuInstances!.indirect.offset)).size).toBe(6);
      expect(instancedModelBatchStats().get("trees")!.path).toBe("gpu");
      INSTANCE_LOD_GPU_CONTRIBUTOR.collect!(second as never, { device: gpu.device, rasterViewProjectionMatrix: camera([0, 0, 5], [0, 0, -50]) } as never);
      expect(gpu.pipelines).toEqual(["aura3d-instance-lod-cull", "aura3d-instance-lod-finalize"]);
      expect(gpu.submits).toHaveLength(1);
      const commands = gpu.submits[0] as string[];
      expect(commands[0]).toBe("aura3d-instance-lod-cull:1");
      expect(commands[1]).toBe("aura3d-instance-lod-finalize:1");
      expect(commands.filter((command) => command.startsWith("copy:"))).toHaveLength(4 * 3 * 2); // 4 buckets (2 levels x colour/shadow) x 3 splits x (matrices, colours)
    } finally { disposeInstancedModelBatch(key); }
  });

  it("forward draw commands become indirect for GPU instance streams", async () => {
    const { createForwardDrawCommand } = await import("../../../packages/rendering/src/forward/DrawSubmit.js");
    const indirect = { buffer: { id: 1 } as never, offset: 20 };
    const pipeline = new RenderPipeline({ shader: { disposed: false, reflection: { attributes: new Set() } } as never, vertexFormat: Geometry.litPlane().vertexBuffer.format, topology: "triangles" } as never);
    const command = createForwardDrawCommand(pipeline, Geometry.litPlane(), 10, { start: 0, count: 6 },
      { item: { instanceTransforms: new Float32Array(160) } as never, vertexBuffer: {} as never, indexBuffer: {} as never, drawRange: { start: 0, count: 6 }, uniforms: new Map(), instanceBinding: { count: 10, attributes: [], indirect } });
    expect(command.indirect).toEqual(indirect);
    expect(command.instanceCount).toBeUndefined();
  });
});
