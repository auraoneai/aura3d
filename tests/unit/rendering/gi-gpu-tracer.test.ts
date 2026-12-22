/**
 * WebGPU compute scene tracing (gi-gpu lane): WGSL validation, packed-buffer kernel emulation against the CPU
 * tracer, DDGI blend parity, device-code paths on a recording mock GPUDevice (bind groups, dispatch grids, copies),
 * device-loss and device-limit fallbacks, textured / alpha-tested materials, BVH refit and the uncapped
 * large-scene path.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DDGIProbeField, sampleDdgiAtlas } from "../../../packages/rendering/src/lighting/DdgiProbeField";
import { SceneRayTracer, traceLightsFromCollected, type SceneTraceLight } from "../../../packages/rendering/src/lighting/SceneRayTracer";
import {
  buildSceneTraceGeometry, sampleSceneTraceAlbedo, sceneTraceSurface, traceMeshesFromRenderItems, SCENE_TRACE_MATERIAL_FLOATS,
  type SceneTraceGeometry, type SceneTraceMesh
} from "../../../packages/rendering/src/lighting/SceneTraceGeometry";
import { buildSceneBvh, refitSceneBvh, type SceneBvh } from "../../../packages/rendering/src/lighting/SceneBvh";
import {
  albedoBlitWgsl, dispatchGrid, GpuSceneTracer, packGpuBvhNodes, packGpuBvhTriangles, packGpuBvhUvs, packSceneTraceLights, GPU_TRACE_TRIANGLE_BYTES
} from "../../../packages/rendering/src/lighting/GpuSceneTracer";
import {
  ddgiTraceWgsl, DDGI_BLEND_WGSL, DDGI_GUTTER_WGSL, LIGHTMAP_GATHER_WGSL, RADIANCE_CACHE_CLEAR_WGSL, RADIANCE_CACHE_PUBLISH_WGSL,
  RADIANCE_CACHE_RELIGHT_WGSL, VOXEL_MIP_WGSL
} from "../../../packages/rendering/src/shaders/scene-trace/sceneTrace.wgsl";
import { DDGI_SAMPLE_WGSL } from "../../../packages/rendering/src/shaders/advanced-lighting/native-ddgi";
import { octahedralDecode } from "../../../packages/rendering/src/lighting/DiffuseGI";
import { sphericalFibonacci } from "../../../packages/rendering/src/lighting/SceneRayTracer";
import { Texture } from "../../../packages/rendering/src/Texture";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial";
import { advancedLightingItemBinding } from "../../../packages/rendering/src/lighting/AdvancedLightingBindings";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { effectsGlobalIllumination } from "../../../packages/engine/src/agent-api/packs/stylizedAndLighting";
import { lightingBakeLightMap, lightingRadianceCache, effectsVoxelReflections } from "../../../packages/engine/src/agent-api/packs/nextGenLighting";
import { createSceneLightingDriver, SYNC_BVH_TRIANGLES } from "../../../packages/engine/src/agent-api/compiler/sceneLightingDriver";
import { ADVANCED_LIGHTING_PREPARE_FRAME, type AdvancedLightingPrepareFrame } from "../../../packages/engine/src/agent-api/compiler/advancedLightingBridge";
import type { AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";

type V3 = [number, number, number];

function boxMesh(min: readonly number[], max: readonly number[], albedo: V3, emission?: V3): SceneTraceMesh {
  const [x0, y0, z0] = min as V3, [x1, y1, z1] = max as V3;
  const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 4, 7, 3], [1, 2, 6, 5], [0, 1, 5, 4], [3, 7, 6, 2]];
  const positions: number[] = [];
  for (const [a, b, c, d] of faces) for (const v of [a, b, c, a, c, d]) positions.push(...p[v!]!);
  return { positions, albedo, ...(emission ? { emission } : {}) };
}

function cornell(): SceneTraceMesh[] {
  const white: V3 = [0.8, 0.8, 0.8];
  return [
    boxMesh([-2, -0.1, -2], [2, 0, 2], white), boxMesh([-2, 3, -2], [2, 3.1, 2], white), boxMesh([-2, 0, -2.1], [2, 3, -2], white),
    boxMesh([-2.1, 0, -2], [-2, 3, 2], [0.8, 0.05, 0.05]), boxMesh([2, 0, -2], [2.1, 3, 2], [0.05, 0.8, 0.05])
  ];
}

const LIGHTS: SceneTraceLight[] = [
  { kind: "point", color: [1, 1, 1], intensity: 25, position: [0, 2.6, 0.5], direction: [0, -1, 0], range: 8, spotAngle: 0, penumbra: 0, castsShadow: true, decay: 2 },
  { kind: "rect", color: [1, 0.9, 0.8], intensity: 6, position: [0, 2.95, 0], direction: [0, -1, 0], range: 0, spotAngle: 0, penumbra: 0, castsShadow: true, decay: 2,
    right: [0.3, 0, 0], up: [0, 0, 0.3], twoSided: false }
];

/** A 2x2 sRGB checker texture; texel (1, 0) is transparent. */
function checker(): Texture {
  return new Texture({ width: 2, height: 2, colorSpace: "srgb", label: "checker", data: new Uint8Array([
    255, 0, 0, 255, 0, 0, 255, 0,
    0, 255, 0, 255, 255, 255, 255, 255
  ]) });
}

// ------------------------------------------------------------------------------------------------------------
// CPU emulation of the WGSL kernels over the packed GPU buffers (sceneTrace / sceneSurfaceAt / sceneDirect).

class PackedSceneEmulator {
  readonly nodes: Float32Array; readonly nodeWords: Uint32Array;
  readonly tris: Float32Array; readonly triWords: Uint32Array;
  readonly uvs: Float32Array; readonly materials: Float32Array; readonly lights: Float32Array; readonly lightCount: number;
  constructor(readonly geometry: SceneTraceGeometry, bvh: SceneBvh, lights: readonly SceneTraceLight[]) {
    this.nodes = packGpuBvhNodes(bvh); this.nodeWords = new Uint32Array(this.nodes.buffer);
    this.tris = packGpuBvhTriangles(bvh, geometry); this.triWords = new Uint32Array(this.tris.buffer);
    this.uvs = packGpuBvhUvs(bvh, geometry); this.materials = geometry.materials;
    this.lights = packSceneTraceLights(lights); this.lightCount = lights.length;
  }
  private albedo(m: number, u: number, v: number): number[] { return sampleSceneTraceAlbedo(this.geometry.atlas, this.materials, m, u, v); }
  private slotUv(slot: number, u: number, v: number): [number, number] {
    const a = slot * 8, w = 1 - u - v, uv = this.uvs;
    return [w * uv[a]! + u * uv[a + 2]! + v * uv[a + 4]!, w * uv[a + 1]! + u * uv[a + 3]! + v * uv[a + 5]!];
  }
  private cutout(slot: number, u: number, v: number): boolean {
    const m = this.triWords[slot * 12 + 7]!;
    const cutoff = this.materials[m * SCENE_TRACE_MATERIAL_FLOATS + 7]!;
    if (!(cutoff > 0) || this.materials[m * SCENE_TRACE_MATERIAL_FLOATS + 3]! < 0) return false;
    const [tu, tv] = this.slotUv(slot, u, v);
    return this.albedo(m, tu, tv)[3]! < cutoff;
  }
  trace(o: V3, dIn: V3, maxT: number, anyHit: boolean): { t: number; slot: number; u: number; v: number } | null {
    const len = Math.hypot(...dIn);
    const d = dIn.map((c) => c / len) as V3;
    const inv = d.map((c) => Math.abs(c) > 1e-9 ? 1 / c : 1e9);
    const slab = (n: number, tMax: number) => {
      const t1 = [0, 1, 2].map((a) => (this.nodes[n * 8 + a]! - o[a]!) * inv[a]!), t2 = [0, 1, 2].map((a) => (this.nodes[n * 8 + 4 + a]! - o[a]!) * inv[a]!);
      const tmin = Math.max(...[0, 1, 2].map((a) => Math.min(t1[a]!, t2[a]!))), tmax = Math.min(...[0, 1, 2].map((a) => Math.max(t1[a]!, t2[a]!)));
      return tmax >= Math.max(1e-5, tmin) && tmin < tMax ? tmin : Infinity;
    };
    const stack = [0];
    let best: { t: number; slot: number; u: number; v: number } | null = null;
    let bestT = maxT;
    while (stack.length) {
      const node = stack.pop()!;
      if (slab(node, bestT) === Infinity) continue;
      const first = this.nodeWords[node * 8 + 3]!, count = this.nodeWords[node * 8 + 7]!;
      if (count > 0) {
        for (let slot = first; slot < first + count; slot += 1) {
          const t0 = slot * 12;
          const v0 = [this.tris[t0]!, this.tris[t0 + 1]!, this.tris[t0 + 2]!], e1 = [this.tris[t0 + 4]!, this.tris[t0 + 5]!, this.tris[t0 + 6]!], e2 = [this.tris[t0 + 8]!, this.tris[t0 + 9]!, this.tris[t0 + 10]!];
          const p = [d[1] * e2[2]! - d[2] * e2[1]!, d[2] * e2[0]! - d[0] * e2[2]!, d[0] * e2[1]! - d[1] * e2[0]!];
          const det = e1[0]! * p[0]! + e1[1]! * p[1]! + e1[2]! * p[2]!;
          if (Math.abs(det) < 1e-8) continue;
          const tv = [o[0] - v0[0]!, o[1] - v0[1]!, o[2] - v0[2]!];
          const u = (tv[0]! * p[0]! + tv[1]! * p[1]! + tv[2]! * p[2]!) / det;
          if (u < 0 || u > 1) continue;
          const q = [tv[1]! * e1[2]! - tv[2]! * e1[1]!, tv[2]! * e1[0]! - tv[0]! * e1[2]!, tv[0]! * e1[1]! - tv[1]! * e1[0]!];
          const v = (d[0] * q[0]! + d[1] * q[1]! + d[2] * q[2]!) / det;
          if (v < 0 || u + v > 1) continue;
          const t = (e2[0]! * q[0]! + e2[1]! * q[1]! + e2[2]! * q[2]!) / det;
          if (t > 1e-5 && t < bestT && !this.cutout(slot, u, v)) { bestT = t; best = { t, slot, u, v }; if (anyHit) return best; }
        }
      } else {
        const dl = slab(first, bestT), dr = slab(first + 1, bestT);
        if (dl < dr) { if (dr < Infinity) stack.push(first + 1); if (dl < Infinity) stack.push(first); }
        else { if (dl < Infinity) stack.push(first); if (dr < Infinity) stack.push(first + 1); }
      }
    }
    return best;
  }
  surface(hit: { slot: number; u: number; v: number }, dir: V3): { albedo: number[]; emission: number[]; normal: V3; backface: boolean } {
    const t0 = hit.slot * 12;
    const e1 = [this.tris[t0 + 4]!, this.tris[t0 + 5]!, this.tris[t0 + 6]!], e2 = [this.tris[t0 + 8]!, this.tris[t0 + 9]!, this.tris[t0 + 10]!];
    const n = [e1[1]! * e2[2]! - e1[2]! * e2[1]!, e1[2]! * e2[0]! - e1[0]! * e2[2]!, e1[0]! * e2[1]! - e1[1]! * e2[0]!];
    const l = Math.hypot(n[0]!, n[1]!, n[2]!);
    const g = n.map((c) => c / l) as V3;
    const backface = g[0] * dir[0] + g[1] * dir[1] + g[2] * dir[2] > 0;
    const m = this.triWords[t0 + 7]!;
    let albedo = [0, 1, 2].map((c) => this.materials[m * 16 + c]!);
    if (this.materials[m * 16 + 3]! >= 0) { const tex = this.albedo(m, ...this.slotUv(hit.slot, hit.u, hit.v)); albedo = albedo.map((c, i) => c * tex[i]!); }
    return { albedo, emission: [4, 5, 6].map((c) => this.materials[m * 16 + c]!), normal: backface ? g.map((c) => -c) as V3 : g, backface };
  }
  direct(point: V3, n: V3): V3 {
    const origin: V3 = [point[0] + n[0] * 1e-3, point[1] + n[1] * 1e-3, point[2] + n[2] * 1e-3];
    const sum: V3 = [0, 0, 0];
    const rect = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]];
    for (let i = 0; i < this.lightCount; i += 1) {
      const L = Array.from(this.lights.subarray(i * 24, i * 24 + 24));
      const kind = L[3]!, dirL = [L[4]!, L[5]!, L[6]!], range = L[7]!, intensity = L[11]!, right = [L[12]!, L[13]!, L[14]!], up = [L[16]!, L[17]!, L[18]!];
      const decay = L[20]!, casts = L[21]! > 0.5, twoSided = L[22]! > 0.5;
      let e = 0;
      if (kind === 0) {
        const to: V3 = [-dirL[0]!, -dirL[1]!, -dirL[2]!];
        const ndl = n[0] * to[0] + n[1] * to[1] + n[2] * to[2];
        if (ndl > 0 && (!casts || !this.trace(origin, to, 1e6 - 1e-3, true))) e = intensity * ndl;
      } else {
        const samples = kind === 3 ? rect : [[0, 0]];
        for (const [sx, sy] of samples) {
          const lp = [0, 1, 2].map((a) => L[a]! + right[a]! * sx! + up[a]! * sy!);
          const dl = [lp[0]! - point[0], lp[1]! - point[1], lp[2]! - point[2]];
          const dist = Math.hypot(dl[0]!, dl[1]!, dl[2]!);
          const to = dl.map((c) => c / dist) as V3;
          let f = 1 / Math.max(dist ** decay, 1e-4);
          if (range > 0) { const r = dist / range; if (r >= 1) continue; const w = 1 - r ** 4; f *= w * w; }
          if (kind === 3) {
            const c = -(to[0] * dirL[0]! + to[1] * dirL[1]! + to[2] * dirL[2]!);
            const facing = twoSided ? Math.abs(c) : Math.max(0, c);
            if (facing <= 0) continue;
            f *= facing / samples.length;
          }
          const ndl = n[0] * to[0] + n[1] * to[1] + n[2] * to[2];
          if (ndl <= 0) continue;
          if (casts && this.trace(origin, to, Math.max(1e-3, dist - 1e-3), true)) continue;
          e += intensity * f * ndl;
        }
      }
      for (let c = 0; c < 3; c += 1) sum[c] += L[8 + c]! * e;
    }
    return sum;
  }
}

/** Textured, alpha-tested quad floating inside the Cornell box. */
function texturedScene(): SceneTraceMesh[] {
  const quad: SceneTraceMesh = {
    positions: [-0.5, 1, -0.5, 0.5, 1, -0.5, 0.5, 1, 0.5, -0.5, 1, -0.5, 0.5, 1, 0.5, -0.5, 1, 0.5],
    uvs: [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1],
    albedo: [1, 1, 1], albedoTexture: { texture: checker(), wrap: 1 }, alphaCutoff: 0.5
  };
  return [...cornell(), quad];
}

describe("scene trace geometry and CPU tracer", () => {
  it("keeps every triangle (no truncation) and builds the BVH off the same buffers the GPU uploads", () => {
    const geometry = buildSceneTraceGeometry(cornell());
    expect(geometry.triangleCount).toBe(60);
    const tracer = new SceneRayTracer(geometry);
    expect(tracer.truncated).toBe(false);
    expect(tracer.triangleCount).toBe(60);
  });

  it("samples base-colour textures (sRGB decoded) and lets rays through alpha cut-outs", () => {
    const geometry = buildSceneTraceGeometry(texturedScene());
    const tracer = new SceneRayTracer(geometry);
    // Ray straight down at the opaque red texel (u < 0.5, v < 0.5) hits the quad.
    const red = tracer.trace([-0.25, 2, -0.25], [0, -1, 0])!;
    expect(red.distance).toBeCloseTo(1, 4);
    expect(red.albedo[0]).toBeGreaterThan(0.6);
    expect(red.albedo[1]).toBeLessThan(0.2);
    // Through the transparent texel (u > 0.5, v < 0.5) the ray reaches the floor.
    const through = tracer.trace([0.25, 2, -0.25], [0, -1, 0])!;
    expect(through.distance).toBeCloseTo(2, 4);
    expect(tracer.visible([0.25, 2, -0.25], [0, -1, 0], 1.5)).toBe(true);
    expect(tracer.visible([-0.25, 2, -0.25], [0, -1, 0], 1.5)).toBe(false);
    // A material's constant colour multiplies the texture.
    const surface = sceneTraceSurface(geometry, geometry.triangleCount - 1, 0.1, 0.1);
    expect(surface.albedo.every((c) => c >= 0 && c <= 1)).toBe(true);
  });

  it("flattens textured render items with their UVs and every instance (no instance cap)", () => {
    const texture = checker();
    const item: RenderItem = { geometry: Geometry.box({ textured: true }), material: new TexturedPBRMaterial({ baseColorTexture: texture }),
      instanceTransforms: new Float32Array(5000 * 16).map((_, i) => (i % 16 === 0 || i % 16 === 5 || i % 16 === 10 || i % 16 === 15 ? 1 : i % 16 === 12 ? Math.floor(i / 16) * 2 : 0)),
      instanceCount: 5000 } as RenderItem;
    const meshes = traceMeshesFromRenderItems([item]);
    expect(meshes).toHaveLength(5000);
    expect(meshes[0]!.albedoTexture?.texture).toBe(texture);
    expect(meshes[0]!.uvs?.length).toBe(item.geometry.vertexBuffer.vertexCount * 2);
    const geometry = buildSceneTraceGeometry(meshes);
    expect(geometry.unreadableTextures).toEqual([]);
    expect(geometry.atlas.layers).toBe(1);
  });

  it("evaluates rect-area lights over their area, one-sided unless twoSided", () => {
    const tracer = new SceneRayTracer(cornell());
    const rect = LIGHTS[1]!;
    const below = tracer.directIrradiance([0, 0.001, 0], [0, 1, 0], [rect]);
    expect(below[0]).toBeGreaterThan(0);
    const behind = tracer.directIrradiance([0, 3.0, 0], [0, -1, 0], [{ ...rect, position: [0, 2.5, 0], direction: [0, -1, 0] }]);
    expect(behind[0]).toBe(0);
    const traced = traceLightsFromCollected([{ kind: "rect-area", color: [1, 1, 1], intensity: 2, position: [0, 2, 0], direction: [0, -1, 0],
      right: [1, 0, 0], up: [0, 0, 1], width: 2, height: 1, range: 0, spotAngle: 0, penumbra: 0, castsShadow: true } as never]);
    expect(traced[0]).toMatchObject({ kind: "rect", intensity: 4, right: [1, 0, 0], up: [0, 0, 0.5] });
  });

  it("refits a moved scene to the same hits as a fresh build", () => {
    const meshes = cornell();
    const geometry = buildSceneTraceGeometry(meshes);
    const bvh = buildSceneBvh(geometry.positions, geometry.materialIds);
    const moved = buildSceneTraceGeometry(meshes.map((m) => ({ ...m, positions: Array.from(m.positions, (v, i) => i % 3 === 0 ? v + 0.3 : v) })));
    expect(moved.topologyKey).toBe(geometry.topologyKey);
    refitSceneBvh(bvh, moved.positions);
    const refit = new SceneRayTracer(moved, bvh), fresh = new SceneRayTracer(moved);
    for (let i = 0; i < 64; i += 1) {
      const dir = [Math.sin(i * 1.7), Math.cos(i * 0.9), Math.sin(i * 2.3 + 1)] as V3;
      const a = refit.trace([0.3, 1.5, 0], dir), b = fresh.trace([0.3, 1.5, 0], dir);
      expect(a?.distance ?? -1).toBeCloseTo(b?.distance ?? -1, 4);
    }
  });
});

describe("WGSL kernels", () => {
  const kernels: Record<string, string> = {
    blitFragment: albedoBlitWgsl(false), blitFragmentUnfilterable: albedoBlitWgsl(true).replace("fn blitFragment(", "fn blitFragmentUnfilterable("),
    ddgiTrace: ddgiTraceWgsl(DDGI_SAMPLE_WGSL), ddgiBlend: DDGI_BLEND_WGSL, ddgiGutters: DDGI_GUTTER_WGSL, cacheRelight: RADIANCE_CACHE_RELIGHT_WGSL,
    cacheClear: RADIANCE_CACHE_CLEAR_WGSL, cachePublish: RADIANCE_CACHE_PUBLISH_WGSL, voxelMip: VOXEL_MIP_WGSL, lightmapGather: LIGHTMAP_GATHER_WGSL
  };
  const naga = [join(homedir(), ".cargo/bin/naga"), "naga"].find((candidate) => spawnSync(candidate, ["--version"]).status === 0);

  it.skipIf(!naga)("validate with naga", () => {
    const folder = mkdtempSync(join(tmpdir(), "gi-gpu-wgsl-"));
    try {
      for (const [name, code] of Object.entries(kernels)) {
        const file = join(folder, `${name}.wgsl`);
        writeFileSync(file, code);
        const result = spawnSync(naga!, [file], { encoding: "utf8" });
        expect(`${name}: ${result.status === 0 ? "ok" : result.stderr + result.stdout}`).toBe(`${name}: ok`);
      }
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  it("stay within 8 storage buffers per stage and declare every entry point", () => {
    for (const [name, code] of Object.entries(kernels)) {
      expect(code).toContain(`fn ${name}(`);
      expect((code.match(/var<storage/g) ?? []).length).toBeLessThanOrEqual(8);
    }
  });

  it("emulated over the packed GPU buffers, trace exactly like the CPU tracer (hits, materials, textures, cut-outs, lights)", () => {
    const geometry = buildSceneTraceGeometry(texturedScene());
    const bvh = buildSceneBvh(geometry.positions, geometry.materialIds);
    const cpu = new SceneRayTracer(geometry, bvh);
    const gpu = new PackedSceneEmulator(geometry, bvh, LIGHTS);
    let hits = 0;
    for (let i = 0; i < 400; i += 1) {
      const origin: V3 = [Math.sin(i) * 1.5, 0.3 + (i % 23) / 9, Math.cos(i * 1.3) * 1.5];
      const dir: V3 = [Math.sin(i * 2.1), Math.cos(i * 0.7) - 0.3, Math.sin(i * 0.37 + 2)];
      const a = cpu.trace(origin, dir);
      const raw = gpu.trace(origin, dir, 1e6, false);
      expect(Boolean(raw)).toBe(Boolean(a));
      if (!a || !raw) continue;
      hits += 1;
      expect(raw.t).toBeCloseTo(a.distance, 4);
      const len = Math.hypot(...dir);
      const s = gpu.surface(raw, dir.map((c) => c / len) as V3);
      expect(s.backface).toBe(a.backface);
      for (let c = 0; c < 3; c += 1) {
        expect(s.albedo[c]!).toBeCloseTo(a.albedo[c]!, 5);
        expect(s.normal[c]).toBeCloseTo(a.normal[c]!, 4);
      }
      if (!a.backface) {
        const direct = gpu.direct(a.point as V3, a.normal as V3), reference = cpu.directIrradiance(a.point, a.normal, LIGHTS);
        for (let c = 0; c < 3; c += 1) expect(direct[c]).toBeCloseTo(reference[c]!, 3);
      }
    }
    expect(hits).toBeGreaterThan(300);
  });

  it("emulated DDGI blend + gutter kernels reproduce the CPU probe field atlas", () => {
    const options = { probeCount: [3, 2, 3] as [number, number, number], origin: [-1.5, 0.5, -1.5] as V3, spacing: [1.5, 1.5, 1.5] as V3, raysPerProbe: 32, hysteresis: 0.7 };
    const cpuField = new DDGIProbeField(options), gpuField = new DDGIProbeField(options);
    const tracer = new SceneRayTracer(cornell());
    const v = gpuField.volume;
    const initial = gpuField.renderData();
    const width = initial.texture.width, height = initial.texture.height;
    const state = new Float32Array(initial.texture.getMipLevel(0)!.data as Float32Array);
    const updates = new Uint32Array(v.totalProbes);
    for (let frame = 1; frame <= 3; frame += 1) {
      // Rays use the previous atlas (as the trace kernel reads the state buffer); the CPU field does the same.
      const layout = { ...initial, revision: 0 };
      const dirs = sphericalFibonacci(32, (frame * 2.399963) % (2 * Math.PI));
      const rays = new Float32Array(v.totalProbes * 32 * 4);
      for (let probe = 0; probe < v.totalProbes; probe += 1) {
        const pos = v.probeWorldPosition(...v.probeCoords(probe));
        for (let r = 0; r < 32; r += 1) {
          const d: V3 = [dirs[r * 3]!, dirs[r * 3 + 1]!, dirs[r * 3 + 2]!];
          const hit = tracer.trace(pos as V3, d);
          const o = (probe * 32 + r) * 4;
          if (!hit) { rays.set([...gpuField.skyRadiance, 1e6], o); continue; }
          if (hit.backface) { rays.set([0, 0, 0, -hit.distance * 0.2], o); continue; }
          const direct = tracer.directIrradiance(hit.point, hit.normal, [LIGHTS[0]!]);
          const ind = sampleDdgiAtlas(state, width, layout, hit.point, hit.normal);
          for (let c = 0; c < 3; c += 1) rays[o + c] = hit.emission[c]! + hit.albedo[c]! / Math.PI * (direct[c]! + ind[c]! * ind[3]!);
          rays[o + 3] = hit.distance;
        }
      }
      // ddgiBlend
      for (let probe = 0; probe < v.totalProbes; probe += 1) {
        let backfaces = 0;
        for (let r = 0; r < 32; r += 1) if (rays[(probe * 32 + r) * 4 + 3]! < 0) backfaces += 1;
        const active = backfaces / 32 > 0.25 ? 0 : 1;
        const blend = (updates[probe]! & 0x7fffffff) === 0 ? 1 : 1 - v.hysteresis;
        const [ix, iy, iz] = v.probeCoords(probe);
        for (const irradiance of [true, false]) {
          const oct = irradiance ? v.irradianceOctSize : v.visibilityOctSize;
          const tx = (ix + iz * v.probeCount[0]) * (oct + 2), ty = iy * (oct + 2) + (irradiance ? 0 : v.irradianceAtlasHeight);
          for (let y = 0; y < oct; y += 1) for (let x = 0; x < oct; x += 1) {
            const d = octahedralDecode([((x + 0.5) / oct) * 2 - 1, ((y + 0.5) / oct) * 2 - 1]);
            let w = 0, a = 0, b = 0, c = 0;
            for (let r = 0; r < 32; r += 1) {
              const cos = d[0] * dirs[r * 3]! + d[1] * dirs[r * 3 + 1]! + d[2] * dirs[r * 3 + 2]!;
              if (cos <= 0) continue;
              const o = (probe * 32 + r) * 4;
              if (irradiance) { w += cos; a += cos * rays[o]!; b += cos * rays[o + 1]!; c += cos * rays[o + 2]!; }
              else { const weight = cos ** 16, dist = Math.min(Math.abs(rays[o + 3]!), Math.hypot(...v.spacing) * 1.5); w += weight; a += weight * dist; b += weight * dist * dist; }
            }
            const index = ((ty + y + 1) * width + tx + x + 1) * 4;
            if (w <= 1e-8) { state[index + 3] = irradiance ? active : 1; continue; }
            const next = irradiance ? [Math.sqrt(Math.PI * a / w), Math.sqrt(Math.PI * b / w), Math.sqrt(Math.PI * c / w)] : [a / w, b / w, 0];
            for (let k = 0; k < 3; k += 1) state[index + k] = state[index + k]! * (1 - blend) + next[k]! * blend;
            state[index + 3] = irradiance ? active : 1;
          }
          // ddgiGutters
          const n = oct, last = n + 1;
          const copy = (sx: number, sy: number, dx: number, dy: number) => {
            const s = ((ty + sy) * width + tx + sx) * 4, dd = ((ty + dy) * width + tx + dx) * 4;
            for (let k = 0; k < 4; k += 1) state[dd + k] = state[s + k]!;
          };
          for (let i = 1; i <= n; i += 1) { const m = n + 1 - i; copy(m, 1, i, 0); copy(m, n, i, last); copy(1, m, 0, i); copy(n, m, last, i); }
          copy(n, n, 0, 0); copy(1, n, last, 0); copy(n, 1, 0, last); copy(1, 1, last, last);
        }
        updates[probe] = (((updates[probe]! & 0x7fffffff) + 1) & 0x7fffffff) | (active ? 0 : 0x80000000);
      }
      cpuField.update(tracer, [LIGHTS[0]!], 1e9);
    }
    const reference = cpuField.renderData().texture.getMipLevel(0)!.data as Float32Array;
    let maxDiff = 0;
    for (let i = 0; i < state.length; i += 1) maxDiff = Math.max(maxDiff, Math.abs(state[i]! - reference[i]!));
    expect(maxDiff).toBeLessThan(1e-4);
    expect(cpuField.lastRelativeChange).toBeLessThan(1);
  });
});

// ------------------------------------------------------------------------------------------------------------
// Device-code paths on a recording mock GPUDevice.

interface MockLog {
  buffers: { size: number; usage: number; label?: string; destroyed: boolean }[];
  pipelines: { entry: string; code: string }[];
  groups: { label?: string; layout: { entry: string; index: number }; entries: { binding: number; resource: unknown }[] }[];
  dispatches: { entry: string; x: number; y: number; groups: Map<number, unknown> }[];
  textureCopies: { size: readonly number[]; bytesPerRow: number }[];
  renderPasses: { descriptor: object; pipeline: { entry: string } | null; groups: Map<number, unknown>; viewport: number[]; draws: number }[];
  textureReadbacks: { origin: number[]; size: number[]; bytesPerRow: number }[];
  submits: number;
}

function mockGpu(limits: Record<string, number> = {}) {
  const log: MockLog = { buffers: [], pipelines: [], groups: [], dispatches: [], textureCopies: [], renderPasses: [], textureReadbacks: [], submits: 0 };
  let lose: (info: unknown) => void = () => {};
  const device = {
    limits,
    lost: new Promise((resolve) => { lose = resolve; }),
    createBuffer: (d: { size: number; usage: number; label?: string }) => {
      const buffer = { ...d, destroyed: false, fill: 0, destroy() { buffer.destroyed = true; }, mapAsync: async () => {},
        getMappedRange: () => new Uint8Array(d.size).fill(buffer.fill).buffer, unmap() {} };
      log.buffers.push(buffer);
      return buffer;
    },
    createTexture: (d: { size: number[]; format: string; usage: number }) => ({ width: d.size[0]!, height: d.size[1]!, depthOrArrayLayers: d.size[2] ?? 1, dimension: "2d",
      sampleCount: 1, format: d.format, usage: d.usage, mipLevelCount: 1, createView: () => ({ view: d.format }), destroy() {} }),
    createShaderModule: (d: { code: string }) => d,
    createComputePipeline: (d: { compute: { module: { code: string }; entryPoint: string } }) => {
      const pipeline = { entry: d.compute.entryPoint, code: d.compute.module.code, getBindGroupLayout: (index: number) => ({ entry: d.compute.entryPoint, index }) };
      log.pipelines.push(pipeline);
      return pipeline;
    },
    createBindGroup: (d: MockLog["groups"][number]) => { log.groups.push(d); return d; },
    createSampler: (d: object) => ({ sampler: d }),
    createBindGroupLayout: (d: object) => ({ layoutDescriptor: d }),
    createPipelineLayout: (d: object) => d,
    createRenderPipeline: (d: { fragment: { module: { code: string }; entryPoint: string }; layout: { bindGroupLayouts: unknown[] } }) => {
      const pipeline = { entry: d.fragment.entryPoint, code: d.fragment.module.code, getBindGroupLayout: (index: number) => d.layout.bindGroupLayouts[index] };
      log.pipelines.push(pipeline);
      return pipeline;
    },
    createCommandEncoder: () => ({
      beginRenderPass: (descriptor: object) => {
        const pass = { descriptor, pipeline: null as { entry: string } | null, groups: new Map<number, unknown>(), viewport: [] as number[], draws: 0 };
        log.renderPasses.push(pass);
        return {
          setPipeline(p: { entry: string }) { pass.pipeline = p; }, setBindGroup(i: number, g: unknown) { pass.groups.set(i, g); },
          setViewport(...v: number[]) { pass.viewport = v; }, setScissorRect() {}, draw() { pass.draws += 1; }, end() {}
        };
      },
      copyTextureToBuffer(source: { origin: number[] }, destination: { buffer: { fill?: number }; bytesPerRow: number }, size: number[]) {
        log.textureReadbacks.push({ origin: source.origin, size, bytesPerRow: destination.bytesPerRow });
        destination.buffer.fill = 0x40;
      },
      beginComputePass: () => {
        let current: { entry: string } | null = null;
        let bound = new Map<number, unknown>();
        return {
          setPipeline(p: { entry: string }) { current = p; bound = new Map(); },
          setBindGroup(i: number, g: unknown) { bound.set(i, g); },
          dispatchWorkgroups(x: number, y = 1) { log.dispatches.push({ entry: current!.entry, x, y, groups: new Map(bound) }); },
          end() {}
        };
      },
      copyBufferToTexture(source: { bytesPerRow: number }, _d: unknown, size: readonly number[]) { log.textureCopies.push({ size, bytesPerRow: source.bytesPerRow }); },
      copyBufferToBuffer() {},
      finish: () => ({})
    }),
    queue: { writeBuffer() {}, writeTexture() {}, submit() { log.submits += 1; }, onSubmittedWorkDone: async () => {} }
  };
  let generation = 1;
  const owner = {
    kind: "webgpu", contextLost: false, disposed: false,
    get generation() { return generation; },
    nativeGpuDevice: device,
    nativeRequests: [] as Texture[],
    getNativeTexture(texture: Texture) {
      this.nativeRequests.push(texture);
      if (texture.label === "unsampleable") throw new Error("no native copy");
      return { width: texture.width, height: texture.height, depthOrArrayLayers: 1, dimension: "2d", sampleCount: 1,
        format: texture.format === "bc3-rgba-unorm" ? "bc3-rgba-unorm-srgb" : "rgba8unorm", usage: 4, mipLevelCount: texture.mipLevelCount,
        createView: () => ({ source: texture.label }), destroy() {} };
    },
    borrowSampledTexture: (o: { native: { width: number; height: number; format: string } }) =>
      new Texture({ width: o.native.width, height: o.native.height, format: "rgba32f", colorSpace: "linear", usage: ["sampled"], generateMipmaps: false, label: "borrowed" })
  };
  return { device, owner, log, lose: (info: unknown) => lose(info), bump: () => { generation += 1; } };
}

/** Bindings each kernel's WGSL declares for a group. */
function declaredBindings(code: string, group: number): number[] {
  return [...code.matchAll(new RegExp(`@group\\(${group}\\) @binding\\((\\d+)\\)`, "g"))].map((m) => Number(m[1])).sort((a, b) => a - b);
}

function roomItems(): RenderItem[] {
  const white = new PBRMaterial({ baseColor: [0.8, 0.8, 0.8, 1] }), red = new PBRMaterial({ baseColor: [0.8, 0.05, 0.05, 1] }), green = new PBRMaterial({ baseColor: [0.05, 0.8, 0.05, 1] });
  const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number, material: PBRMaterial): RenderItem =>
    ({ geometry: Geometry.litCube(1), material, modelMatrix: [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0, x, y, z, 1] });
  return [box(4, 0.1, 4, 0, -0.05, 0, white), box(4, 0.1, 4, 0, 3.05, 0, white), box(4, 3, 0.1, 0, 1.5, -2.05, white),
    box(0.1, 3, 4, -2.05, 1.5, 0, red), box(0.1, 3, 4, 2.05, 1.5, 0, green)];
}

const POINT = { kind: "point", color: [1, 1, 1], intensity: 25, position: [0, 2.6, 0.5], direction: [0, -1, 0], range: 8, spotAngle: 0, penumbra: 0, castsShadow: true } as never;

function drive(nodes: AuraSceneNode[], owner: object, items = roomItems(), warnings: string[] = []) {
  const driver = createSceneLightingDriver({ nodes, tier: "high", eligible: () => true, warn: (m) => warnings.push(m) })!;
  const source = driver.wrapSource({ collectRenderItems: () => items, collectedLights: [POINT] });
  const prepare = (source as never as Record<symbol, AdvancedLightingPrepareFrame>)[ADVANCED_LIGHTING_PREPARE_FRAME];
  const run = (frameIndex: number) => {
    const frame = { device: owner as never, postScopeId: {}, viewId: "main", frameIndex };
    return { frame, out: prepare(items, frame, "before-batching") };
  };
  return { driver, run, warnings };
}

describe("WebGPU device-code path (mock GPUDevice)", () => {
  const ddgiNode = () => effectsGlobalIllumination({ model: "ddgi", maxUpdateMs: 2, probeGrid: { probeCount: [6, 4, 6], origin: [-1.8, 0.25, -1.8], spacing: [0.72, 0.85, 0.72] } }).toJSON() as unknown as AuraSceneNode;

  it("uploads the scene, dispatches DDGI trace/blend/gutter over every probe each frame and binds the GPU atlas", () => {
    const gpu = mockGpu();
    const { driver, run, warnings } = drive([ddgiNode()], gpu.owner);
    const { frame, out } = run(1);
    const report = driver.report();
    expect(report.backend).toBe("webgpu-compute");
    expect(report.ddgi).toMatchObject({ probes: 144, probesPerFrame: 144, raysPerFrame: 64, triangles: 60 });
    const kernels = gpu.log.dispatches.map((d) => d.entry);
    expect(kernels).toEqual(["ddgiTrace", "ddgiBlend", "ddgiGutters"]);
    const [trace, blend, gutter] = gpu.log.dispatches;
    expect([trace!.x, trace!.y]).toEqual(dispatchGrid(144 * 64));
    expect([blend!.x, gutter!.x]).toEqual([144, 144]);
    // Every bind group set on a dispatch matches the kernel's declared bindings for that group.
    for (const dispatch of gpu.log.dispatches) {
      const code = gpu.log.pipelines.find((p) => p.entry === dispatch.entry)!.code;
      for (const [index, group] of dispatch.groups) {
        const g = group as MockLog["groups"][number];
        expect(g.layout).toEqual({ entry: dispatch.entry, index });
        expect(g.entries.map((e) => e.binding).sort((a, b) => a - b)).toEqual(declaredBindings(code, index));
      }
    }
    // The packed atlas reaches the borrowed texture (rows padded to 256 bytes) and every lit draw samples it.
    const atlas = gpu.log.textureCopies.at(-1)!;
    expect(atlas.bytesPerRow % 256).toBe(0);
    const binding = advancedLightingItemBinding(out[0]!, frame)!;
    expect(binding.kind).toBe("ddgi");
    expect(binding.uniforms.u_a3dNativeDdgiTexture).toBeDefined();
    expect(((binding.uniforms.u_a3dNativeDdgiTexture as { texture: Texture }).texture).label).toBe("borrowed");
    expect(gpu.log.submits).toBe(1);
    // Scene buffers: 48 bytes per triangle.
    expect(gpu.log.buffers.find((b) => b.label === "aura3d-scene-trace:triangles")!.size).toBe(60 * GPU_TRACE_TRIANGLE_BYTES);
    run(2);
    expect(gpu.log.dispatches.filter((d) => d.entry === "ddgiTrace")).toHaveLength(2);
    expect(warnings).toEqual([]);
    driver.dispose();
  });

  it("times the GI compute passes with timestamp queries, and says so when only queue completion is available", async () => {
    const plain = mockGpu();
    const untimed = drive([ddgiNode()], plain.owner);
    untimed.run(1);
    expect(untimed.driver.report().gpu!.gpuTiming).toBe("queue-completion");
    untimed.driver.dispose();

    const gpu = mockGpu();
    const device = gpu.device as unknown as { features: Set<string>; createQuerySet(d: { count: number }): object;
      createBuffer(d: { size: number; usage: number; label?: string }): { getMappedRange(): ArrayBuffer }; createCommandEncoder(): Record<string, unknown> };
    const passes: { timestampWrites?: { beginningOfPassWriteIndex: number; endOfPassWriteIndex: number } }[] = [];
    let resolved = 0;
    device.features = new Set(["timestamp-query"]);
    device.createQuerySet = (d) => ({ ...d, destroy() {} });
    const createBuffer = device.createBuffer.bind(device), createEncoder = device.createCommandEncoder.bind(device);
    device.createBuffer = (d) => {
      const buffer = createBuffer(d);
      // The DDGI passes ran for 1.5 ms while the queue took far longer.
      if (d.label === "aura3d-scene-trace:timer-read") buffer.getMappedRange = () => {
        const stamps = new BigUint64Array(d.size / 8);
        stamps[0] = 1_000_000n; stamps[1] = 2_500_000n;
        return stamps.buffer;
      };
      return buffer;
    };
    device.createCommandEncoder = () => {
      const encoder = createEncoder() as { beginComputePass(descriptor: object): object };
      const begin = encoder.beginComputePass;
      return { ...encoder, beginComputePass: (descriptor: object) => { passes.push(descriptor); return begin(descriptor); },
        resolveQuerySet: (_set: unknown, _first: number, count: number) => { resolved = count; } };
    };
    const { driver, run, warnings } = drive([ddgiNode()], gpu.owner);
    run(1);
    expect(driver.report().gpu).toMatchObject({ lastGpuMs: null, gpuTiming: "timestamp" });
    expect(passes[0]!.timestampWrites).toMatchObject({ beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 });
    expect(resolved).toBe(2 * passes.length);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(driver.report().gpu!.lastGpuMs).toBeCloseTo(1.5, 6);
    expect(warnings).toEqual([]);
    driver.dispose();
  });

  it("relights the radiance cache with one full pass per frame and builds the voxel pyramid on the GPU", () => {
    const gpu = mockGpu();
    const node = lightingRadianceCache({ bounds: { min: [-2.2, -0.2, -2.2], max: [2.2, 3.2, 2.2] }, resolution: 32, bounces: 2 }).toJSON() as unknown as AuraSceneNode;
    const { driver, run } = drive([node], gpu.owner);
    const { frame, out } = run(1);
    const kernels = gpu.log.dispatches.map((d) => d.entry);
    expect(kernels.slice(0, 3)).toEqual(["cacheClear", "cacheRelight", "cachePublish"]);
    expect(kernels.filter((k) => k === "voxelMip")).toHaveLength(5); // 32 → 16 → 8 → 4 → 2 → 1
    const relight = gpu.log.dispatches.find((d) => d.entry === "cacheRelight")!;
    const cells = driver.report().radianceCache!.surfaceCells;
    expect(cells).toBeGreaterThan(0);
    expect([relight.x, relight.y]).toEqual(dispatchGrid(cells));
    expect(advancedLightingItemBinding(out[0]!, frame)?.kind).toBe("voxel");
    expect(gpu.log.textureCopies.at(-1)!.size[0]).toBe(1024);
    run(2);
    expect(driver.report().radianceCache!.completedPasses).toBe(2);
    expect(gpu.log.dispatches.filter((d) => d.entry === "cacheClear")).toHaveLength(1);
    driver.dispose();
  });

  it("updates an owned voxel reflection volume on the GPU", () => {
    const gpu = mockGpu();
    const node = effectsVoxelReflections({ bounds: { min: [-4, -0.2, -4], max: [4, 3, 4.5] }, resolution: 32 }).toJSON() as unknown as AuraSceneNode;
    const { driver, run } = drive([node], gpu.owner);
    run(1);
    expect(driver.report().voxelReflections).toMatchObject({ sharedWithRadianceCache: false });
    expect(gpu.log.dispatches.some((d) => d.entry === "cacheRelight")).toBe(true);
    driver.dispose();
  });

  it("bakes lightmaps with progressive GPU gather passes", async () => {
    const gpu = mockGpu();
    const node = lightingBakeLightMap({ samples: 16, resolution: 16, budgetMs: 100 }).toJSON() as unknown as AuraSceneNode;
    const items = roomItems();
    const { withAdvancedLightingOrigin } = await import("../../../packages/engine/src/agent-api/compiler/advancedLightingBridge");
    const named = items.map((item, i) => withAdvancedLightingOrigin(item, { name: `part-${i}` }));
    const { driver, run } = drive([node], gpu.owner, named);
    run(1);
    expect(gpu.log.dispatches.filter((d) => d.entry === "lightmapGather").length).toBeGreaterThan(0);
    for (let f = 2; f < 6; f += 1) { run(f); await new Promise((resolve) => setTimeout(resolve, 0)); }
    const maps = driver.report().lightmaps;
    expect(maps.length).toBe(5);
    expect(maps.every((m) => m.state === "refining" || m.state === "complete")).toBe(true);
    expect(maps.every((m) => m.samples >= 8)).toBe(true);
    driver.dispose();
  });

  it("falls back to the CPU tracer with a diagnostic when the device is lost", async () => {
    const gpu = mockGpu();
    const { driver, run, warnings } = drive([ddgiNode()], gpu.owner);
    run(1);
    gpu.lose({ reason: "destroyed", message: "test loss" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { frame, out } = run(2);
    expect(warnings.some((w) => w.startsWith("GI_GPU_TRACER_LOST: device lost (test loss)"))).toBe(true);
    expect(driver.report().backend).toBe("cpu");
    expect(advancedLightingItemBinding(out[0]!, frame)?.kind).toBe("ddgi");
    expect(driver.report().ddgi!.convergedProbes).toBeGreaterThan(0);
    driver.dispose();
  });

  it("uses the CPU tracer with a diagnostic when the device has no compute pipelines", () => {
    const gpu = mockGpu();
    const owner = { ...gpu.owner, nativeGpuDevice: { ...gpu.device, createComputePipeline: undefined } };
    const { driver, run, warnings } = drive([ddgiNode()], owner);
    run(1);
    expect(warnings[0]).toMatch(/^GI_GPU_TRACER_UNAVAILABLE/);
    expect(driver.report().backend).toBe("cpu");
    driver.dispose();
  });

  it("reports the exact device limit when a scene exceeds the storage binding size, and still traces every triangle", () => {
    const gpu = mockGpu({ maxStorageBufferBindingSize: 48 * 50, maxBufferSize: 1 << 30 });
    const { driver, run, warnings } = drive([ddgiNode()], gpu.owner);
    run(1);
    expect(warnings).toContain("GI_GPU_SCENE_LIMIT: the scene's 60 triangles need 2880 bytes of GPU storage; this device's storage binding limit is 2400 bytes (50 triangles). All triangles are traced on the CPU tracer instead.");
    expect(driver.report()).toMatchObject({ backend: "cpu", ddgi: { triangles: 60 } });
    driver.dispose();
  });

  it("WebGL2 / mock devices keep the CPU path (no GPU objects)", () => {
    const gpu = mockGpu();
    const { driver, run } = drive([ddgiNode()], { ...gpu.owner, kind: "webgl2" });
    run(1);
    expect(driver.report().backend).toBe("cpu");
    expect(gpu.log.pipelines).toHaveLength(0);
    driver.dispose();
  });
});

/** A BC3 (compressed, GPU-only: no CPU texels, no decoded fallback) 8x8 texture with its 4x4 mip. */
function compressedTexture(label = "bc3-albedo"): Texture {
  return new Texture({ width: 8, height: 8, format: "bc3-rgba-unorm", colorSpace: "srgb", label, generateMipmaps: false,
    mipLevels: [{ width: 8, height: 8, data: new Uint8Array(64) }, { width: 4, height: 4, data: new Uint8Array(16) }] });
}

function compressedItem(texture: Texture): RenderItem {
  return { geometry: Geometry.box({ textured: true }), material: new TexturedPBRMaterial({ baseColorTexture: texture }),
    modelMatrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1] };
}

describe("albedo textures without CPU texels", () => {
  const node = () => effectsGlobalIllumination({ model: "ddgi", probeGrid: { probeCount: [2, 2, 2] } }).toJSON() as unknown as AuraSceneNode;

  it("give a compressed texture a pending tile instead of the constant colour", () => {
    const texture = compressedTexture();
    const geometry = buildSceneTraceGeometry(traceMeshesFromRenderItems([compressedItem(texture)]));
    expect(geometry.unreadableTextures).toEqual([]);
    expect(geometry.pendingTextures).toEqual([{ texture, layer: 0, x: 0, y: 0, size: 256 }]);
    expect(geometry.materials[3]).toBe(0);
  });

  it("WebGPU: blits the compressed texture into its texture-array tile on the GPU, reads it back and re-converges on the landed texels", async () => {
    const gpu = mockGpu();
    const texture = compressedTexture();
    const items = [...roomItems(), compressedItem(texture)];
    const { driver, run, warnings } = drive([node()], gpu.owner, items);
    run(1);
    expect(gpu.owner.nativeRequests).toContain(texture);
    const blit = gpu.log.renderPasses.find((pass) => pass.pipeline?.entry === "blitFragment")!;
    expect(blit.draws).toBe(1);
    expect(blit.viewport).toEqual([0, 0, 256, 256, 0, 1]);
    const attachment = (blit.descriptor as { colorAttachments: { view: unknown; loadOp: string }[] }).colorAttachments[0]!;
    expect(attachment.loadOp).toBe("load");
    // Bind group: the native source view, a sampler and the lod parameters; the shader validated with naga.
    const group = blit.groups.get(0) as MockLog["groups"][number];
    expect(group.entries.map((e) => e.binding)).toEqual([0, 1, 2]);
    expect(group.entries[0]!.resource).toEqual({ source: "bc3-albedo" });
    expect(gpu.log.textureReadbacks[0]).toMatchObject({ origin: [0, 0, 0], size: [256, 256, 1], bytesPerRow: 1024 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    run(2);
    // The readback landed: the next build carries the texels on the CPU (byte 0x40 everywhere).
    const geometry = buildSceneTraceGeometry(traceMeshesFromRenderItems([compressedItem(texture)]));
    expect(geometry.pendingTextures).toEqual([]);
    expect(geometry.atlas.data[0]).toBe(0x40);
    expect(driver.report().bvh?.site).toBe("refit");
    expect(warnings.filter((w) => w.startsWith("GI_TEXTURE"))).toEqual([]);
    driver.dispose();
  });

  it("WebGL2: reads the texture back once through the device and rebuilds when it lands", async () => {
    const texture = compressedTexture("bc3-webgl");
    const reads: { texture: Texture; size: number }[] = [];
    const device = { kind: "webgl2", disposed: false, contextLost: false, generation: 1,
      readTextureTexels: async (t: Texture, size: number) => { reads.push({ texture: t, size }); return new Uint8Array(size * size * 4).fill(0x80); } };
    const { driver, run, warnings } = drive([node()], device, [...roomItems(), compressedItem(texture)]);
    run(1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(reads).toEqual([{ texture, size: 256 }]);
    run(2);
    expect(driver.report()).toMatchObject({ backend: "cpu", bvh: { site: "refit" } });
    const geometry = buildSceneTraceGeometry(traceMeshesFromRenderItems([compressedItem(texture)]));
    expect(geometry.pendingTextures).toEqual([]);
    expect(geometry.atlas.data[0]).toBe(0x80);
    run(3);
    expect(reads).toHaveLength(1);
    expect(warnings).toEqual([]);
    driver.dispose();
  });

  it("keeps GI_TEXTURE_UNREADABLE only for a texture the device cannot sample at all", async () => {
    const gpu = mockGpu();
    const texture = compressedTexture("unsampleable");
    const { driver, run, warnings } = drive([node()], gpu.owner, [...roomItems(), compressedItem(texture)]);
    run(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warnings).toContain(`GI_TEXTURE_UNREADABLE: "unsampleable" cannot be sampled by this device (no native copy); rays hitting it use the material's constant base colour.`);
    run(2);
    const geometry = buildSceneTraceGeometry(traceMeshesFromRenderItems([compressedItem(texture)]));
    expect(geometry.unreadableTextures).toEqual(["unsampleable"]);
    expect(geometry.pendingTextures).toEqual([]);
    driver.dispose();
  });
});

describe("WebGL2 texel readback", () => {
  const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
  it.skipIf(!glslang)("GLSL compiles with glslangValidator", async () => {
    const { TEXEL_READBACK_VERTEX_GLSL, TEXEL_READBACK_FRAGMENT_GLSL } = await import("../../../packages/rendering/src/webgl2/TextureTexelReadback");
    const folder = mkdtempSync(join(tmpdir(), "gi-gpu-glsl-"));
    try {
      writeFileSync(join(folder, "r.vert"), TEXEL_READBACK_VERTEX_GLSL);
      writeFileSync(join(folder, "r.frag"), TEXEL_READBACK_FRAGMENT_GLSL);
      const result = spawnSync("glslangValidator", [join(folder, "r.vert"), join(folder, "r.frag")], { encoding: "utf8" });
      expect(result.status, result.stdout).toBe(0);
    } finally { rmSync(folder, { recursive: true, force: true }); }
  });

  it("draws into its own RGBA8 framebuffer, reads through a pixel-pack buffer after the fence and returns rows top first", async () => {
    const { readTextureTexelsWebGL2 } = await import("../../../packages/rendering/src/webgl2/TextureTexelReadback");
    const calls: string[] = [];
    let polls = 0;
    const fixed: Record<string, number> = { TIMEOUT_EXPIRED: 1, ALREADY_SIGNALED: 2, WAIT_FAILED: 3, FRAMEBUFFER_COMPLETE: 9 };
    const gl = new Proxy({}, {
      get(_t, key: string) {
        if (/^[A-Z_0-9]+$/.test(key)) return fixed[key] ?? 100 + key.length;
        return (...args: unknown[]) => {
          calls.push(key);
          if (key === "checkFramebufferStatus") return 9;
          if (key === "clientWaitSync") return polls++ === 0 ? 1 : 2;
          if (key === "getShaderParameter" || key === "getProgramParameter") return true;
          if (key === "isContextLost") return false;
          if (key === "getBufferSubData") { const out = args[2] as Uint8Array; for (let row = 0; row < 2; row += 1) out.fill(row === 0 ? 10 : 20, row * 8, row * 8 + 8); }
          return {};
        };
      }
    }) as unknown as WebGL2RenderingContext;
    const queue: (() => void)[] = [];
    const promise = readTextureTexelsWebGL2(gl, { handle: {} as WebGLTexture, width: 64, height: 64, mipLevelCount: 7, filterable: true }, 2, (cb) => queue.push(cb));
    expect(calls).toEqual(expect.arrayContaining(["texStorage2D", "framebufferTexture2D", "bindSampler", "drawArrays", "readPixels", "fenceSync"]));
    expect(calls.indexOf("readPixels")).toBeGreaterThan(calls.indexOf("drawArrays"));
    expect(calls).not.toContain("getBufferSubData");
    while (queue.length) queue.shift()!();
    const rows = await promise;
    expect(polls).toBe(2);
    expect(Array.from(rows.subarray(0, 8))).toEqual(new Array(8).fill(20));
    expect(Array.from(rows.subarray(8, 16))).toEqual(new Array(8).fill(10));
    expect(calls).toContain("deleteFramebuffer");
  });
});

describe("large scenes", () => {
  it("trace a million-triangle scene without truncation and fit the default WebGPU limits", () => {
    const N = 1 << 20;
    const positions = new Float32Array(N * 9);
    for (let i = 0; i < N; i += 1) {
      const x = (i % 1024) * 0.1, z = Math.floor(i / 1024) * 0.1;
      positions.set([x, 0, z, x + 0.1, 0, z, x, 0, z + 0.1], i * 9);
    }
    const geometry = buildSceneTraceGeometry([{ positions, albedo: [0.5, 0.5, 0.5] }]);
    expect(geometry.triangleCount).toBe(N);
    const bvh = buildSceneBvh(geometry.positions, geometry.materialIds);
    const tracer = new SceneRayTracer(geometry, bvh);
    expect(tracer.truncated).toBe(false);
    // The last triangle (beyond the old 262,144 cap) is hit.
    expect(tracer.trace([102.33, 1, 102.33], [0, -1, 0])?.distance).toBeCloseTo(1, 4);
    expect(new GpuSceneTracer(mockGpu().device as never, mockGpu().owner as never).capacity(N, bvh.nodeCount)).toBeNull();
    expect(N).toBeGreaterThan(SYNC_BVH_TRIANGLES);
  }, 120_000);
});

describe("GPU lightmap gather sample schedule", () => {
  it("interleaved passes (i = pass + passes * k) cover every one of the N stratified samples exactly once, so the final map equals the CPU N-sample bake", async () => {
    const { gatherIndirectIrradiance } = await import("../../../packages/rendering/src/lighting/SceneRayTracer");
    for (const [N, S] of [[64, 8], [16, 8], [12, 8], [8, 8], [1, 8]] as const) {
      const passes = Math.ceil(N / Math.min(S, N));
      const seen = new Array(N).fill(0);
      for (let pass = 0; pass < passes; pass += 1) for (let s = 0; s < Math.min(S, N); s += 1) { const i = pass + passes * s; if (i < N) seen[i] += 1; }
      expect(seen.every((count) => count === 1)).toBe(true);
    }
    // The emulated kernel (packed buffers) summed over all passes matches gatherIndirectIrradiance for the same texel seed.
    const geometry = buildSceneTraceGeometry(cornell());
    const bvh = buildSceneBvh(geometry.positions, geometry.materialIds);
    const tracer = new SceneRayTracer(geometry, bvh), gpu = new PackedSceneEmulator(geometry, bvh, [LIGHTS[0]!]);
    const N = 32, S = 8, passes = N / S, sky: V3 = [0.25, 0.3, 0.38], k = 6;
    const point: V3 = [-1.8, 0, 0.3], n: V3 = [0, 1, 0];
    const { tangentFrame, cosineHemisphere, fract, radicalInverse } = await import("../../../packages/rendering/src/lighting/SceneRayTracer");
    const [t, b] = tangentFrame(n);
    const origin: V3 = [point[0], point[1] + 2e-3, point[2]];
    const rotation = fract((k + 1) * 0.6180339887);
    const sum = [0, 0, 0];
    for (let pass = 0; pass < passes; pass += 1) for (let s = 0; s < S; s += 1) {
      const i = pass + passes * s;
      const dir = cosineHemisphere(n, t, b, fract((i + 0.5) / N + rotation), fract(radicalInverse(i) + rotation * 0.7548776662)) as V3;
      const hit = gpu.trace(origin, dir, 20, false);
      if (!hit) { for (let c = 0; c < 3; c += 1) sum[c] += sky[c]!; continue; }
      const surface = gpu.surface(hit, dir);
      if (surface.backface) continue;
      const p = [0, 1, 2].map((a) => origin[a]! + dir[a]! / Math.hypot(...dir) * hit.t) as V3;
      const direct = gpu.direct(p, surface.normal);
      for (let c = 0; c < 3; c += 1) sum[c] += surface.emission[c]! + surface.albedo[c]! / Math.PI * direct[c]!;
    }
    const reference = gatherIndirectIrradiance(tracer, [LIGHTS[0]!], point, n, N, sky, 20, k + 1);
    for (let c = 0; c < 3; c += 1) expect(sum[c]! * Math.PI / N).toBeCloseTo(reference[c]!, 3);
  });
});

describe("DDGI convergence (ddgi-room verify configuration)", () => {
  it("updating every probe each frame, as the GPU path does, the per-update change stays <= 2% from the 2nd frame", () => {
    const tracer = new SceneRayTracer(cornell());
    const field = new DDGIProbeField({ probeCount: [6, 4, 6], origin: [-1.8, 0.25, -1.8], spacing: [0.72, 0.85, 0.72], raysPerProbe: 64 });
    const changes: number[] = [];
    for (let frame = 0; frame < 12; frame += 1) { field.update(tracer, [LIGHTS[0]!], 1e9); changes.push(field.lastRelativeChange); }
    expect(changes[0]).toBe(1);
    // 10 consecutive frames at or below 0.02 starting at frame 2: converged ~12 frames (200 ms at 60 Hz) after start.
    expect(changes.slice(1, 11).every((c) => c <= 0.02)).toBe(true);
  });
});

describe("BVH build off the main thread", () => {
  it("ships a self-contained builder to the worker (its source evaluates alone and matches the direct build)", async () => {
    const { buildPathTraceBvhBuffers } = await import("../../../packages/rendering/src/pathtracing/WebGpuPathTracer");
    const isolated = new Function(`return (${buildPathTraceBvhBuffers.toString()});`)() as typeof buildPathTraceBvhBuffers;
    const geometry = buildSceneTraceGeometry(cornell());
    const a = isolated(geometry.positions, geometry.materialIds, 4), b = buildSceneBvh(geometry.positions, geometry.materialIds);
    expect(Array.from(a.nodeBuffer)).toEqual(Array.from(b.nodeBuffer));
    expect(Array.from(a.triangleBuffer)).toEqual(Array.from(b.triangleBuffer));
  });

  it("installs a large scene once its asynchronous build resolves, keeping the frame loop running meanwhile", async () => {
    const gpu = mockGpu();
    const node = effectsGlobalIllumination({ model: "ddgi", probeGrid: { probeCount: [2, 2, 2] } }).toJSON() as unknown as AuraSceneNode;
    const dense: RenderItem = { geometry: Geometry.litPlane({ widthSegments: 300, heightSegments: 240, textured: true }), material: new PBRMaterial({}) };
    const { driver, run } = drive([node], gpu.owner, [dense]);
    run(1);
    expect(driver.report().bvh).toMatchObject({ state: "building" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    run(2);
    expect(driver.report().bvh).toMatchObject({ state: "ready", triangles: 144000 });
    expect(driver.report().backend).toBe("webgpu-compute");
    expect(gpu.log.dispatches.some((d) => d.entry === "ddgiTrace")).toBe(true);
    driver.dispose();
  });
});

describe("regression: scenes without GI", () => {
  it("create no driver and no GPU work", () => {
    const plain = [{ kind: "effect", effect: "bloom" }, { kind: "primitive", primitive: "box" }] as unknown as AuraSceneNode[];
    expect(createSceneLightingDriver({ nodes: plain, tier: "high", eligible: () => true, warn() {} })).toBeNull();
  });
});
