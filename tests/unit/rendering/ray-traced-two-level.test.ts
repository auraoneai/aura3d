/**
 * shadows.rayTraced, second pass: two-level BVH (TLAS over per-mesh BLAS, instanced casters as TLAS instances),
 * LOD under the triangle budget, CPU skinning / morphing with BLAS refit, borrowed GPU-only vertex streams (readback and
 * bounds proxy), and alpha-tested / alpha-hashed leaves. The two-level CPU mirror `traceSunShadowScene` reads the exact
 * arrays uploaded to the textures, so agreement with brute force over world triangles checks the packing too.
 */
import { describe, expect, it, vi } from "vitest";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { IndexBuffer } from "../../../packages/rendering/src/IndexBuffer";
import { VertexBuffer } from "../../../packages/rendering/src/VertexBuffer";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial";
import { Texture } from "../../../packages/rendering/src/Texture";
import { Sampler } from "../../../packages/rendering/src/Sampler";
import type { RenderItem } from "../../../packages/rendering/src/ForwardPass";
import {
  RT_DEFORMED_TRIANGLE_BUDGET, RT_STACK_SIZE, bruteForceAnyHit, buildSunShadowBvh, collectTraceTriangles, invertAffine, lodTargets,
  refitSunShadowBvh, releaseSunShadowScene, sunShadowSceneFor, traceSunShadowBvh, traceSunShadowScene, warnRayTracedPartialOnce
} from "../../../packages/rendering/src/shadows/RayTracedSunShadows";
import { decimateMesh, deformMesh, readCasterMesh, RT_BORROWED_REFRESH_FRAMES } from "../../../packages/rendering/src/shadows/RayTracedGeometry";
import { alphaUv, packAlphaAtlas, sampleAlphaAtlas, traceAlphaMaterial } from "../../../packages/rendering/src/shadows/RayTracedAlpha";

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function translation(x: number, y: number, z: number): Float32Array {
  return new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
}

function caster(label: string, x: number, extra: Partial<RenderItem> = {}): RenderItem {
  return { label, geometry: Geometry.litCube(1), material: new UnlitMaterial(), modelMatrix: translation(x, 0.5, 0), ...extra };
}

function randomRays(count: number, seed: number, spread = 24): { origin: number[]; dir: number[] }[] {
  const random = rng(seed);
  return Array.from({ length: count }, () => {
    const origin = [(random() - 0.5) * spread, random() * 2 - 1.5, (random() - 0.5) * spread];
    const d = [random() - 0.5, random() * 0.9 + 0.1, random() - 0.5];
    const l = Math.hypot(d[0]!, d[1]!, d[2]!);
    return { origin, dir: d.map((v) => v / l) };
  });
}

/** A triangle strip ribbon along +y, skinned to two joints (bottom joint 0, top joint 1). */
function skinnedRibbon(segments: number): Geometry {
  const vertices = new VertexBuffer(VertexFormat.P3J4W4, (segments + 1) * 2);
  for (let i = 0; i <= segments; i += 1) {
    const y = i / segments * 2;
    const top = i / segments;
    for (let side = 0; side < 2; side += 1) {
      const v = i * 2 + side;
      vertices.setAttribute(v, "position", [side === 0 ? -0.5 : 0.5, y, 0]);
      vertices.setAttribute(v, "joints", [0, 1, 0, 0]);
      vertices.setAttribute(v, "weights", [1 - top, top, 0, 0]);
    }
  }
  const indices: number[] = [];
  for (let i = 0; i < segments; i += 1) indices.push(i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2);
  return new Geometry(vertices, new IndexBuffer(indices, (segments + 1) * 2));
}

function quadWithUv(): Geometry {
  const vertices = new VertexBuffer(VertexFormat.P3N3T2, 4);
  const corners: [number, number, number, number, number][] = [[-1, 0, -1, 0, 0], [1, 0, -1, 1, 0], [1, 0, 1, 1, 1], [-1, 0, 1, 0, 1]];
  corners.forEach(([x, y, z, u, v], index) => {
    vertices.setAttribute(index, "position", [x, y, z]);
    vertices.setAttribute(index, "normal", [0, 1, 0]);
    vertices.setAttribute(index, "uv", [u, v]);
  });
  return new Geometry(vertices, new IndexBuffer([0, 1, 2, 0, 2, 3], 4));
}

/** 8x8 rgba8 map: alpha 255 in the left half (u < 0.5), 0 in the right half. */
function halfMap(): Texture {
  const data = new Uint8Array(8 * 8 * 4);
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) {
    const i = (y * 8 + x) * 4;
    data.set([255, 255, 255, x < 4 ? 255 : 0], i);
  }
  return new Texture({ width: 8, height: 8, format: "rgba8", colorSpace: "linear", mipLevels: [{ width: 8, height: 8, data }] });
}

describe("two-level BVH: TLAS over BLAS", () => {
  it("traces the packed two-level scene exactly like brute force over the flattened world triangles", () => {
    const random = rng(11);
    const items: RenderItem[] = [];
    const cube = Geometry.litCube(1);
    for (let i = 0; i < 40; i += 1) {
      const s = 0.4 + random();
      const angle = random() * Math.PI;
      const c = Math.cos(angle), n = Math.sin(angle);
      // Rotated, non-uniformly scaled, translated: the object-space ray must keep the world-space t.
      items.push(caster(`c${i}`, 0, {
        geometry: cube,
        modelMatrix: new Float32Array([c * s, 0, -n * s, 0, 0, s * 1.7, 0, 0, n * s * 0.6, 0, c * s * 0.6, 0, (random() - 0.5) * 18, random() * 3, (random() - 0.5) * 18, 1])
      }));
    }
    const device = {};
    const scene = sunShadowSceneFor(device, items, 1e6);
    expect(scene.blasCount).toBe(1);
    expect(scene.instanceCount).toBe(40);
    expect(scene.triangleCount).toBe(12);
    const flat = collectTraceTriangles(items, 1e6);
    let hits = 0;
    for (const { origin, dir } of randomRays(3000, 5)) {
      const expected = bruteForceAnyHit(flat.positions, flat.triangleCount, origin, dir, 100);
      if (expected) hits += 1;
      expect(traceSunShadowScene(scene.packed, origin, dir, 100)).toBe(expected);
    }
    expect(hits).toBeGreaterThan(200);
    releaseSunShadowScene(device);
  });

  it("keeps a 50 000-instance crowd as one BLAS instead of excluding it, and the TLAS stays within the stack", () => {
    const transforms = new Float32Array(50_000 * 16);
    for (let i = 0; i < 50_000; i += 1) transforms.set(translation((i % 250) * 1.5, 0, Math.floor(i / 250) * 1.5), i * 16);
    const crowd = caster("crowd", 0, { instanceTransforms: transforms });
    const device = {};
    const scene = sunShadowSceneFor(device, [crowd], 100);
    expect(scene.excluded).toEqual([]);
    expect(scene.blasCount).toBe(1);
    expect(scene.instanceCount).toBe(50_000);
    expect(scene.triangleCount).toBe(12);
    expect(scene.depth).toBeLessThanOrEqual(RT_STACK_SIZE);
    // A ray straight down onto instance (10, 3) hits; one between rows misses.
    expect(traceSunShadowScene(scene.packed, [15, -1, 4.5], [0, 1, 0], 100)).toBe(true);
    expect(traceSunShadowScene(scene.packed, [15.75, -1, 4.5], [0, 1, 0], 100)).toBe(false);
    releaseSunShadowScene(device);
  });

  it("decimates meshes over maxTriangles instead of dropping them (LOD), and reports the approximation", () => {
    const sphereLike = Geometry.litCube(1);
    // A dense grid mesh (20 000 triangles) that alone exceeds the 5 000 budget.
    const n = 100;
    const vertices = new VertexBuffer(VertexFormat.P3, (n + 1) * (n + 1));
    for (let z = 0; z <= n; z += 1) for (let x = 0; x <= n; x += 1) vertices.setAttribute(z * (n + 1) + x, "position", [x / n * 4 - 2, Math.sin(x / 7) * 0.2, z / n * 4 - 2]);
    const indices: number[] = [];
    for (let z = 0; z < n; z += 1) for (let x = 0; x < n; x += 1) {
      const a = z * (n + 1) + x;
      indices.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1);
    }
    const dense: RenderItem = { label: "dense", geometry: new Geometry(vertices, new IndexBuffer(indices, (n + 1) * (n + 1))), material: new UnlitMaterial(), modelMatrix: translation(0, 2, 0) };
    const small = caster("small", 5, { geometry: sphereLike });
    const device = {};
    const scene = sunShadowSceneFor(device, [dense, small], 5000);
    expect(scene.excluded).toEqual([]);
    expect(scene.triangleCount).toBeLessThanOrEqual(5000);
    expect(scene.triangleCount).toBeGreaterThan(1000);
    expect(scene.approximated).toEqual([{ label: "dense", reason: "lod" }]);
    // The LOD still blocks a vertical ray through the sheet's interior and the small cube is intact.
    expect(traceSunShadowScene(scene.packed, [0.3, 0, 0.3], [0, 1, 0], 100)).toBe(true);
    expect(traceSunShadowScene(scene.packed, [5, -1, 0], [0, 1, 0], 100)).toBe(true);
    expect(traceSunShadowScene(scene.packed, [3, 0, 3], [0, 1, 0], 100)).toBe(false);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warnRayTracedPartialOnce(scene.excluded, scene.approximated);
    expect(warn.mock.calls.map((call) => String(call[0])).join("\n")).toContain("RAY_TRACED_SHADOWS_APPROXIMATED: lod (1: dense)");
    warn.mockRestore();
    releaseSunShadowScene(device);
  });

  it("lodTargets shares the budget proportionally with a floor, and decimateMesh meets its target", () => {
    expect(lodTargets([100, 300], 1000)).toEqual([100, 300]);
    const shared = lodTargets([10_000, 30_000], 4000);
    expect(shared.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(4000);
    expect(shared[1]! / shared[0]!).toBeCloseTo(3, 0);
    const n = 60;
    const positions = new Float64Array((n + 1) * (n + 1) * 3);
    for (let z = 0; z <= n; z += 1) for (let x = 0; x <= n; x += 1) positions.set([x, 0, z], (z * (n + 1) + x) * 3);
    const indices: number[] = [];
    for (let z = 0; z < n; z += 1) for (let x = 0; x < n; x += 1) { const a = z * (n + 1) + x; indices.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1); }
    const mesh = { positions, vertexCount: (n + 1) * (n + 1), indices: Uint32Array.from(indices), triangleCount: n * n * 2 };
    const lod = decimateMesh(mesh, 800);
    expect(lod.triangleCount).toBeLessThanOrEqual(800);
    expect(lod.triangleCount).toBeGreaterThan(200);
    expect(decimateMesh(mesh, 1e6).indices).toBe(mesh.indices);
  });

  it("a moved instance rewrites only the TLAS rows (region upload) and keeps every BLAS", () => {
    const a = caster("a", 0), b = caster("b", 3, { geometry: Geometry.litCube(0.5) });
    const device = {};
    const first = sunShadowSceneFor(device, [a, b], 1e6);
    const update = vi.spyOn(first.nodes, "updateMip");
    (b.modelMatrix as Float32Array)[13] = 4;
    const moved = sunShadowSceneFor(device, [a, b], 1e6);
    expect(moved.blasRebuilt).toBe(false);
    expect(moved.nodes).toBe(first.nodes);
    expect(update).toHaveBeenCalledTimes(1);
    expect((update.mock.calls[0]![2] as { region: { y: number } }).region.y).toBe(0);
    expect(traceSunShadowScene(moved.packed, [3, 0, 0], [0, 1, 0], 100)).toBe(true);
    expect(traceSunShadowScene(moved.packed, [3, 4.5, 0], [1, 0, 0], 0.1)).toBe(false);
    releaseSunShadowScene(device);
  });
});

describe("skinned and morphed casters: CPU deformation and BLAS refit", () => {
  it("refit keeps the topology and matches a fresh build on moved triangles", () => {
    const random = rng(3);
    const tris = new Float32Array(400 * 9).map(() => (random() - 0.5) * 10);
    const bvh = buildSunShadowBvh(tris, 400);
    const moved = bvh.triangles.map((v, i) => v + Math.sin(i) * 0.4);
    const nodes = bvh.nodes.slice();
    refitSunShadowBvh(nodes, bvh.nodeCount, moved);
    for (let n = 0; n < bvh.nodeCount; n += 1) {
      expect(nodes[n * 8 + 3]).toBe(bvh.nodes[n * 8 + 3]);
      expect(nodes[n * 8 + 7]).toBe(bvh.nodes[n * 8 + 7]);
    }
    const refitted = { nodes, nodeCount: bvh.nodeCount, triangles: moved };
    for (const { origin, dir } of randomRays(1500, 9, 12)) {
      expect(traceSunShadowBvh(refitted, origin, dir, 100)).toBe(bruteForceAnyHit(moved, 400, origin, dir, 100));
    }
  });

  it("a skinned caster is traced in its current pose and refitted when the palette changes", () => {
    const geometry = skinnedRibbon(8);
    const palette = new Float32Array(32);
    palette.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 0);
    palette.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 16);
    const item: RenderItem = { label: "arm", geometry, material: new UnlitMaterial(), modelMatrix: translation(0, 0, 0), skinning: { jointCount: 2, matrices: palette } };
    const device = {};
    const rest = sunShadowSceneFor(device, [item], 1e6);
    expect(rest.excluded).toEqual([]);
    expect(rest.blasCount).toBe(1);
    // Rest pose: the ribbon top reaches y = 2 at x in [-0.5, 0.5].
    expect(traceSunShadowScene(rest.packed, [0, 1.9, -1], [0, 0, 1], 5)).toBe(true);
    expect(traceSunShadowScene(rest.packed, [3, 1.9, -1], [0, 0, 1], 5)).toBe(false);
    // Joint 1 translates +3 in x: the top bends over to x = 3.
    palette.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 0, 0, 1], 16);
    const posed = sunShadowSceneFor(device, [{ ...item, skinning: { jointCount: 2, matrices: palette } }], 1e6);
    expect(posed.refitted + (posed.blasRebuilt ? 1 : 0)).toBeGreaterThan(0);
    expect(traceSunShadowScene(posed.packed, [3, 1.95, -1], [0, 0, 1], 5)).toBe(true);
    expect(traceSunShadowScene(posed.packed, [0, 1.95, -1], [0, 0, 1], 5)).toBe(false);
    // Agreement with brute force over the CPU-skinned full-resolution reference.
    const flat = collectTraceTriangles([{ ...item, skinning: { jointCount: 2, matrices: palette } }], 1e6);
    for (const { origin, dir } of randomRays(800, 4, 6)) {
      const o = [origin[0]! * 0.4 + 1.5, origin[1]! + 1, -1];
      const d = [dir[0]! * 0.2, dir[1]! * 0.2, 1];
      expect(traceSunShadowScene(posed.packed, o, d, 5)).toBe(bruteForceAnyHit(flat.positions, flat.triangleCount, o, d, 5));
    }
    releaseSunShadowScene(device);
  });

  it("refits in place (no BLAS rebuild) for small motion, and deformMesh applies morph deltas", () => {
    const geometry = skinnedRibbon(4);
    const palette = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const item: RenderItem = { label: "arm", geometry, material: new UnlitMaterial(), skinning: { jointCount: 2, matrices: palette } };
    const device = {};
    sunShadowSceneFor(device, [item], 1e6);
    const moved = palette.slice();
    moved[28] = 0.1;
    const next = sunShadowSceneFor(device, [{ ...item, skinning: { jointCount: 2, matrices: moved } }], 1e6);
    expect(next.refitted).toBe(1);
    expect(next.blasRebuilt).toBe(false);
    releaseSunShadowScene(device);

    const mesh = readCasterMesh({ ...item, skinning: undefined }, null, {}, 0)!;
    const out = new Float64Array(mesh.positions.length);
    const morphTargets = [{ positions: Array.from({ length: mesh.vertexCount }, () => [0, 0, 1] as const) }];
    deformMesh(mesh, { ...item, skinning: undefined, morphTargets, morphWeights: [0.5] }, null, Uint32Array.from([0, 3]), out);
    expect(Array.from(out.subarray(0, 3))).toEqual([-0.5, 0, 0.5]);
    expect(out[3 * 3 + 2]).toBe(0.5);
  });

  it("shares RT_DEFORMED_TRIANGLE_BUDGET among deformed casters with a per-caster LOD", () => {
    const geometry = skinnedRibbon(2000); // 4000 triangles
    const palette = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const items = Array.from({ length: 24 }, (_, i): RenderItem => ({ label: `npc${i}`, geometry, material: new UnlitMaterial(), modelMatrix: translation(i * 2, 0, 0), skinning: { jointCount: 2, matrices: palette } }));
    const device = {};
    const scene = sunShadowSceneFor(device, items, 1e6);
    expect(scene.excluded).toEqual([]);
    expect(scene.instanceCount).toBe(24);
    expect(scene.triangleCount).toBeLessThanOrEqual(RT_DEFORMED_TRIANGLE_BUDGET);
    expect(scene.approximated.filter((entry) => entry.reason === "deformed-lod")).toHaveLength(24);
    for (let i = 0; i < 24; i += 1) expect(traceSunShadowScene(scene.packed, [i * 2, 1, -1], [0, 0, 1], 5)).toBe(true);
    releaseSunShadowScene(device);
  });
});

describe("borrowed GPU-only vertex streams", () => {
  function borrowedItem(device: MockRenderDevice | object, bytes: Float32Array, revision = 0): RenderItem {
    const format = VertexFormat.P3;
    const gpu = "createBuffer" in device ? (device as MockRenderDevice).createBuffer("vertex", bytes.byteLength, bytes) : null;
    const stream = {
      ownership: "borrowed", format, vertexCount: bytes.length / 3, byteLength: bytes.byteLength, bufferSlot: 0, revision,
      uploadedBuffer: gpu, borrowedBounds: { min: [-1, 0, -1], max: [1, 0.5, 1] }, data: new ArrayBuffer(0)
    };
    const geometry = {
      topology: "triangles", vertexBuffer: stream, indexBuffer: null, bounds: stream.borrowedBounds,
      getAttributeBuffer: () => stream
    } as unknown as Geometry;
    return { label: "gpu-mesh", geometry, material: new UnlitMaterial(), modelMatrix: translation(0, 1, 0) };
  }

  it("reads the stream back with device.readBuffer and traces its real triangles", () => {
    const device = new MockRenderDevice();
    const triangle = new Float32Array([-1, 0, -1, 1, 0, -1, 0, 0, 1]);
    const item = borrowedItem(device, triangle);
    const scene = sunShadowSceneFor(device, [item], 1e6, 0);
    expect(scene.excluded).toEqual([]);
    expect(scene.approximated).toEqual([]);
    expect(scene.triangleCount).toBe(1);
    expect(traceSunShadowScene(scene.packed, [0, 0, 0], [0, 1, 0], 10)).toBe(true);
    expect(traceSunShadowScene(scene.packed, [0.9, 0, 0.9], [0, 1, 0], 10)).toBe(false);
    // Readback is throttled; within the refresh window the cached bytes serve.
    const read = vi.spyOn(device, "readBuffer");
    sunShadowSceneFor(device, [item], 1e6, RT_BORROWED_REFRESH_FRAMES - 1);
    expect(read).not.toHaveBeenCalled();
    sunShadowSceneFor(device, [item], 1e6, RT_BORROWED_REFRESH_FRAMES);
    expect(read).toHaveBeenCalledTimes(1);
    releaseSunShadowScene(device);
  });

  it("without readback, traces the stream's bounds box and reports bounds-proxy", () => {
    const item = borrowedItem({}, new Float32Array([-1, 0, -1, 1, 0, -1, 0, 0, 1]));
    const device = {};
    const scene = sunShadowSceneFor(device, [item], 1e6);
    expect(scene.excluded).toEqual([]);
    expect(scene.approximated).toEqual([{ label: "gpu-mesh", reason: "bounds-proxy" }]);
    expect(scene.triangleCount).toBe(12);
    expect(traceSunShadowScene(scene.packed, [0.9, 0, 0.9], [0, 1, 0], 10)).toBe(true);
    releaseSunShadowScene(device);
  });
});

describe("alpha-tested and alpha-hashed leaves", () => {
  function cutout(texture: Texture | null, cutoff = 0.5, extra: Partial<RenderItem> = {}): RenderItem {
    const material = new TexturedPBRMaterial(texture ? { baseColorTexture: texture } : {});
    material.setParameter("u_alphaCutoff", cutoff);
    return { label: "leaf", geometry: quadWithUv(), material, modelMatrix: translation(0, 1, 0), ...extra };
  }

  it("maps the material: cutoff, base-color map and its UV transform", () => {
    const material = traceAlphaMaterial(cutout(halfMap()))!;
    expect(material.mode).toBe(1);
    expect(material.cutoff).toBe(0.5);
    expect(material.uvSet).toBe(0);
    expect(material.texture).not.toBeNull();
    expect(traceAlphaMaterial(caster("opaque", 0))).toBeNull();
    expect(alphaUv({ offset: [0.25, 0], scale: [2, 1], rotation: 0, linear: [0, 0, 0, 0] }, 0.5, 0.5)).toEqual([1.25, 0.5]);
    expect(alphaUv({ offset: [0, 0], scale: [1, 1], rotation: 0, linear: [1, 0, 0, 0] }, 0.25, 0.5)).toEqual([0.5, 0.5]);
  });

  it("ignores hits on the transparent half of the map and keeps the opaque half", () => {
    const device = {};
    const scene = sunShadowSceneFor(device, [cutout(halfMap())], 1e6);
    expect(scene.alphaInstances).toBe(1);
    expect(scene.alphaCell).toBe(256);
    // Quad spans x in [-1, 1] at y = 1 with u = (x + 1) / 2: left half (x < 0) is opaque.
    expect(traceSunShadowScene(scene.packed, [-0.5, 0, 0], [0, 1, 0], 10)).toBe(true);
    expect(traceSunShadowScene(scene.packed, [0.5, 0, 0], [0, 1, 0], 10)).toBe(false);
    releaseSunShadowScene(device);
  });

  it("applies the texture transform (offset 0.5 swaps the halves with repeat wrap)", () => {
    const material = new TexturedPBRMaterial({ baseColorTexture: halfMap(), baseColorSampler: new Sampler({ addressU: "repeat", addressV: "repeat" }) });
    material.setParameter("u_alphaCutoff", 0.5);
    const item: RenderItem = { label: "leaf", geometry: quadWithUv(), material, modelMatrix: translation(0, 1, 0) };
    expect(traceAlphaMaterial(item)!.wrap).toEqual([0, 0]);
    (item.material as TexturedPBRMaterial).setParameter("u_baseColorTextureOffset", [0.5, 0]);
    const device = {};
    const scene = sunShadowSceneFor(device, [item], 1e6);
    expect(traceSunShadowScene(scene.packed, [-0.5, 0, 0], [0, 1, 0], 10)).toBe(false);
    expect(traceSunShadowScene(scene.packed, [0.5, 0, 0], [0, 1, 0], 10)).toBe(true);
    releaseSunShadowScene(device);
  });

  it("base alpha below the cutoff with no map lets every ray through; per-instance alpha multiplies in", () => {
    const item = cutout(null, 0.5);
    (item.material as TexturedPBRMaterial).setParameter("u_baseColor", [1, 1, 1, 0.3]);
    const device = {};
    expect(traceSunShadowScene(sunShadowSceneFor(device, [item], 1e6).packed, [0, 0, 0], [0, 1, 0], 10)).toBe(false);
    const instanced = cutout(null, 0.5, {
      modelMatrix: translation(0, 0, 0),
      instanceTransforms: new Float32Array([...translation(0, 1, 0), ...translation(5, 1, 0)]),
      instanceColors: new Float32Array([1, 1, 1, 1, 1, 1, 1, 0.2])
    });
    const scene = sunShadowSceneFor(device, [instanced], 1e6);
    expect(traceSunShadowScene(scene.packed, [0, 0, 0], [0, 1, 0], 10)).toBe(true);
    expect(traceSunShadowScene(scene.packed, [5, 0, 0], [0, 1, 0], 10)).toBe(false);
    releaseSunShadowScene(device);
  });

  it("an alpha-hashed caster at 50% alpha blocks about half the rays", () => {
    const item = cutout(null, 0);
    const material = item.material as TexturedPBRMaterial;
    material.setParameter("u_baseColor", [1, 1, 1, 0.5]);
    (material as unknown as { renderState: { alphaHash?: boolean } }).renderState.alphaHash = true;
    const device = {};
    const scene = sunShadowSceneFor(device, [item], 1e6);
    let blocked = 0;
    const random = rng(2);
    for (let i = 0; i < 2000; i += 1) if (traceSunShadowScene(scene.packed, [random() * 1.8 - 0.9, 0, random() * 1.8 - 0.9], [0, 1, 0], 10, i)) blocked += 1;
    expect(blocked / 2000).toBeGreaterThan(0.4);
    expect(blocked / 2000).toBeLessThan(0.6);
    releaseSunShadowScene(device);
  });

  it("atlas bilinear sampling mirrors the cell layout and wrap modes", () => {
    const map = { width: 2, height: 1, alpha: new Uint8Array([255, 0]) };
    const atlas = packAlphaAtlas([map, map]);
    expect(atlas.cell).toBe(256);
    expect(sampleAlphaAtlas(atlas.data, atlas.cell, 1, [1, 1], 0.1, 0.5)).toBeCloseTo(1, 5);
    expect(sampleAlphaAtlas(atlas.data, atlas.cell, 1, [1, 1], 0.9, 0.5)).toBeCloseTo(0, 5);
    expect(sampleAlphaAtlas(atlas.data, atlas.cell, 0, [0, 0], 1.1, 0.5)).toBeCloseTo(1, 5);
    expect(sampleAlphaAtlas(atlas.data, atlas.cell, 0, [2, 0], 1.1, 0.5)).toBeCloseTo(0, 5);
  });
});

describe("exclusions left", () => {
  it("only surfaces without triangles and unreadable skin streams remain excluded", () => {
    const points: RenderItem = { label: "pts", geometry: Geometry.points([[0, 0, 0]]), material: new UnlitMaterial(), castShadow: true };
    const noJoints = caster("nojoints", 0, { skinning: { jointCount: 1, matrices: new Float32Array(16) } as never });
    const device = {};
    const scene = sunShadowSceneFor(device, [points, noJoints], 1e6);
    expect(scene.excluded).toEqual([{ label: "pts", reason: "not-triangles" }, { label: "nojoints", reason: "deformed" }]);
    releaseSunShadowScene(device);
  });

  it("invertAffine inverts rotation, scale and translation", () => {
    const m = new Float64Array([0, 2, 0, 0, -3, 0, 0, 0, 0, 0, 1, 0, 4, 5, 6, 1]);
    const inv = invertAffine(m)!;
    const p = [1, 2, 3];
    const w = [m[0]! * p[0]! + m[4]! * p[1]! + m[8]! * p[2]! + m[12]!, m[1]! * p[0]! + m[5]! * p[1]! + m[9]! * p[2]! + m[13]!, m[2]! * p[0]! + m[6]! * p[1]! + m[10]! * p[2]! + m[14]!];
    const back = [inv[0]! * w[0]! + inv[4]! * w[1]! + inv[8]! * w[2]! + inv[12]!, inv[1]! * w[0]! + inv[5]! * w[1]! + inv[9]! * w[2]! + inv[13]!, inv[2]! * w[0]! + inv[6]! * w[1]! + inv[10]! * w[2]! + inv[14]!];
    back.forEach((value, index) => expect(value).toBeCloseTo(p[index]!, 9));
    expect(invertAffine(new Float64Array(16))).toBeNull();
  });
});
