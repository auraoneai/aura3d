import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as VirtualShadowMapsMod from "../../../packages/rendering/src/shadows/VirtualShadowMaps.js";
import {
  buildBlasBvh,
  buildTlasBvh,
  normalizeRayTracedShadowOptions,
  normalizeShadowAtlasBuddyOptions,
  normalizeVirtualShadowMapOptions,
  packVsmPageEntry,
  RayTracedShadowSystem,
  RT_SHADOW_ANYHIT_GLSL,
  RT_SHADOW_EDGE_DETECT_WGSL,
  RT_SHADOW_TRACE_WGSL,
  ShadowAtlasBuddyAllocator,
  snapSunClipmapOrigin,
  unpackVsmPageEntry,
  VIRTUAL_SHADOWS_SHADER_SOURCES,
  VirtualShadowMapController,
  VSM_CLIPMAP_LEVELS,
  VSM_DESKTOP_POOL_SIZE,
  VSM_FALLBACK_GLSL,
  VSM_LEVEL0_EXTENT_METERS,
  VSM_LEVEL_SCALE_FACTOR,
  VSM_MARK_ALLOC_WGSL,
  VSM_MOBILE_POOL_SIZE,
  VSM_PAGE_TEXELS,
  VSM_RECEIVER_WGSL,
  VSM_VIRTUAL_PAGES_PER_AXIS,
  type ShadowAtlasLightRequest
} from "../../../packages/rendering/src/shadows/VirtualShadowMaps.js";

// Bridge UE5 Pillar 2 exports onto `@aura3d/rendering` until WP-18 wires shared barrels.
vi.mock("@aura3d/rendering", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, ...VirtualShadowMapsMod };
});

import {
  shadowsAtlas,
  shadowsRayTraced,
  shadowsVsm,
  virtualShadowBuilders
} from "../../../packages/engine/src/agent-api/packs/virtualShadows.js";

function assertBalancedDelimiters(source: string, label: string): void {
  let braces = 0;
  let parens = 0;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") braces += 1;
    else if (ch === "}") braces -= 1;
    else if (ch === "(") parens += 1;
    else if (ch === ")") parens -= 1;
    expect(braces, `${label}: negative brace depth at ${i}`).toBeGreaterThanOrEqual(0);
    expect(parens, `${label}: negative paren depth at ${i}`).toBeGreaterThanOrEqual(0);
  }
  expect(braces, `${label}: unclosed braces`).toBe(0);
  expect(parens, `${label}: unclosed parens`).toBe(0);
}

function hasGlslangValidator(): boolean {
  try {
    execFileSync("glslangValidator", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function validateGlslFragment(source: string, label: string): void {
  expect(source).toContain("#version 300 es");
  expect(source).toMatch(/void\s+main\s*\(\s*\)/);
  if (!hasGlslangValidator()) return;
  const dir = mkdtempSync(join(tmpdir(), "aura3d-vsm-glsl-"));
  const file = join(dir, `${label.replace(/[^a-z0-9_-]/gi, "_")}.frag`);
  try {
    writeFileSync(file, source, "utf8");
    execFileSync("glslangValidator", ["-S", "frag", file], { stdio: "pipe", encoding: "utf8" });
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    throw new Error(`glslangValidator failed for ${label}:\n${e.stdout ?? ""}\n${e.stderr ?? ""}\n${e.message ?? ""}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeQuadMesh(x0: number, x1: number, y: number, z0: number, z1: number): { positions: Float32Array; indices: Uint32Array } {
  return {
    positions: new Float32Array([
      x0, y, z0,
      x1, y, z0,
      x1, y, z1,
      x0, y, z1
    ]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3])
  };
}

function makeTranslationMat4(tx: number, ty: number, tz: number): Float32Array {
  return new Float32Array([
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    tx, ty, tz, 1
  ]);
}

describe("UE5 Pillar 2 — Directional Virtual Shadow Maps (VirtualShadowMapController)", () => {
  it("configures exact 6-level clipmap progression L0=16 m -> L5=16.384 km with 64x64 pages x 128x128 texels", () => {
    const desktop = new VirtualShadowMapController({ poolProfile: "desktop" });
    const mobile = new VirtualShadowMapController({ poolProfile: "mobile" });

    expect(VSM_CLIPMAP_LEVELS).toBe(6);
    expect(VSM_VIRTUAL_PAGES_PER_AXIS).toBe(64);
    expect(VSM_PAGE_TEXELS).toBe(128);
    expect(VSM_LEVEL0_EXTENT_METERS).toBe(16);
    expect(VSM_LEVEL_SCALE_FACTOR).toBe(4);
    expect(desktop.config.poolResolution).toBe(VSM_DESKTOP_POOL_SIZE);
    expect(desktop.config.maxPhysicalPages).toBe(1024);
    expect(mobile.config.poolResolution).toBe(VSM_MOBILE_POOL_SIZE);
    expect(mobile.config.maxPhysicalPages).toBe(256);
    expect(desktop.pageTable.length).toBe(6 * 64 * 64);

    const extents = Array.from({ length: 6 }, (_, l) => desktop.getLevelExtent(l));
    expect(extents).toEqual([16, 64, 256, 1024, 4096, 16384]);
  });

  it("maintains bitwise-identical Float64 sun-space snapped origins across sub-texel camera jitter near origin and at 100 km", () => {
    const sunDir = [0.42, 0.81, -0.41] as const;
    const baseNear = [0, 0, 0] as const;
    const refNear = snapSunClipmapOrigin(baseNear, sunDir, 16, 64, 128);
    expect(refNear.pageWorldSize).toBeCloseTo(0.25, 12);
    expect(refNear.texelWorldSize).toBeCloseTo(16 / 8192, 12);

    // Sub-texel and sub-half-page camera jitter must never shift page origin or light VP matrix.
    for (const jitter of [-0.001, -0.0003, 0.0004, 0.0015, 0.05]) {
      const snapped = snapSunClipmapOrigin([jitter, -jitter * 0.5, jitter * 0.7], sunDir, 16, 64, 128);
      expect(snapped.pageOriginX).toBe(refNear.pageOriginX);
      expect(snapped.pageOriginY).toBe(refNear.pageOriginY);
      expect(snapped.pageOriginZ).toBe(refNear.pageOriginZ);
      expect(snapped.snappedSunU).toBe(refNear.snappedSunU);
      expect(snapped.snappedSunV).toBe(refNear.snappedSunV);
      expect(Array.from(snapped.viewProjection)).toEqual(Array.from(refNear.viewProjection));
    }

    // Large-world Float64 precision test (~125 km from origin where Float32 loses sub-texel resolution).
    const farCam = [125_000.01, 64.0, -92_400.02] as const;
    const refFar = snapSunClipmapOrigin(farCam, sunDir, 16, 64, 128);
    const farJittered = snapSunClipmapOrigin(
      [farCam[0] + 0.0005, farCam[1] - 0.0004, farCam[2] + 0.0003],
      sunDir,
      16,
      64,
      128
    );
    expect(farJittered.pageOriginX).toBe(refFar.pageOriginX);
    expect(farJittered.pageOriginY).toBe(refFar.pageOriginY);
    expect(farJittered.snappedSunU).toBe(refFar.snappedSunU);
    expect(farJittered.snappedSunV).toBe(refFar.snappedSunV);
    expect(Array.from(farJittered.viewProjection)).toEqual(Array.from(refFar.viewProjection));
  });

  it("performs dirty-only page invalidation, static cache hits, CoW dynamic overlays, toroidal scrolling, and LRU eviction", () => {
    const vsm = new VirtualShadowMapController({ poolProfile: "desktop" });
    const sunDir = [0, 1, 0] as const; // sunRight = [0, 0, -1], sunUp = [1, 0, 0] or orthonormal
    const requests = [
      { level: 0, pageX: 0, pageY: 32 },  // left boundary page (-halfN) wrapped on +1 X scroll
      { level: 0, pageX: 30, pageY: 30 },
      { level: 0, pageX: 31, pageY: 31 },
      { level: 0, pageX: 32, pageY: 32 }
    ];

    // Frame 1: cold allocation -> all 4 pages dirty.
    const f1 = vsm.update({ cameraPosition: [0, 0, 0], sunDirection: sunDir, requestedPages: requests });
    expect(f1.allocatedPages).toBe(4);
    expect(f1.dirtyPages).toBe(4);
    expect(f1.staticCacheHits).toBe(0);
    expect(vsm.commitRenderedPages()).toBe(4);

    // Frame 2: sub-texel camera jitter -> 0 dirty, 100% static cache hits!
    const f2 = vsm.update({ cameraPosition: [0.0005, 0, -0.0004], sunDirection: sunDir, requestedPages: requests });
    expect(f2.dirtyPages).toBe(0);
    expect(f2.staticCacheHits).toBe(4);
    expect(f2.toroidalInvalidatedPages).toBe(0);

    // Frame 3: dynamic caster AABB overlaps only center page around world origin -> CoW copy only on overlapped page(s).
    const f3 = vsm.update({
      cameraPosition: [0, 0, 0],
      sunDirection: sunDir,
      requestedPages: requests,
      dynamicCasters: [{ min: [0.02, 0, 0.02], max: [0.12, 1, 0.12] }]
    });
    expect(f3.cowCopies).toBeGreaterThan(0);
    expect(f3.dirtyPages).toBeGreaterThan(0);
    expect(f3.dirtyPages).toBeLessThan(4);
    expect(f3.staticCacheHits).toBeGreaterThan(0);
    vsm.commitRenderedPages();

    // Frame 4: dynamic caster departs -> CoW restores static backup without re-rendering static geometry!
    const f4 = vsm.update({ cameraPosition: [0, 0, 0], sunDirection: sunDir, requestedPages: requests });
    expect(f4.cowRestores).toBeGreaterThan(0);
    expect(f4.dirtyPages).toBe(0);
    expect(f4.staticCacheHits).toBe(4);

    // Frame 5: scroll camera by +1 page along sunRight -> toroidal boundary strip invalidates edge, keeps interior cached!
    const origin0 = vsm.getLevelStates()[0]!.origin;
    const step = origin0.pageWorldSize;
    const scrolledCam: readonly [number, number, number] = [
      origin0.sunRight[0] * step,
      origin0.sunRight[1] * step,
      origin0.sunRight[2] * step
    ];
    const f5 = vsm.update({
      cameraPosition: scrolledCam,
      sunDirection: sunDir,
      requestedPages: [
        { level: 0, pageX: 29, pageY: 30 }, // same global page as prev (30,30)
        { level: 0, pageX: 30, pageY: 31 }, // same global page as prev (31,31)
        { level: 0, pageX: 63, pageY: 32 }  // newly exposed wrapped column
      ]
    });
    expect(f5.toroidalInvalidatedPages).toBe(1);
    expect(f5.staticCacheHits).toBeGreaterThanOrEqual(2);

    // Mobile pool LRU eviction test: request 270 distinct pages into 256-page mobile pool.
    const mobileVsm = new VirtualShadowMapController({ poolProfile: "mobile" });
    const batchA = Array.from({ length: 200 }, (_, i) => ({ level: 0, pageX: i % 64, pageY: Math.floor(i / 64) }));
    const batchB = Array.from({ length: 100 }, (_, i) => ({ level: 1, pageX: i % 64, pageY: Math.floor(i / 64) }));
    mobileVsm.update({ cameraPosition: [0, 0, 0], sunDirection: [0.3, 0.9, 0.3], requestedPages: batchA });
    const m2 = mobileVsm.update({ cameraPosition: [0, 0, 0], sunDirection: [0.3, 0.9, 0.3], requestedPages: batchB });
    expect(m2.allocatedPages).toBe(256);
    expect(m2.evictedPages).toBe(44);
  });

  it("round-trips VSM single-u32 page table entries cleanly", () => {
    const packed = packVsmPageEntry({
      physicalIndex: 777,
      allocated: true,
      dirty: true,
      staticCached: true,
      dynamicOverlay: false,
      requested: true
    });
    expect(unpackVsmPageEntry(packed)).toEqual({
      physicalIndex: 777,
      allocated: true,
      dirty: true,
      staticCached: true,
      dynamicOverlay: false,
      requested: true
    });
  });
});

describe("UE5 Pillar 2 — Local-Light Buddy Shadow Atlas (ShadowAtlasBuddyAllocator)", () => {
  it("splits 1->4 and coalesces 4->1 back to a single root node with zero fragmentation", () => {
    const atlas = new ShadowAtlasBuddyAllocator({ atlasSize: 1024, minTileSize: 128, maxTileSize: 512 });
    const res = atlas.updateLights([
      { id: "hero", priority: 10, desiredSize: 512 },
      { id: "midA", priority: 8, desiredSize: 256 },
      { id: "midB", priority: 7, desiredSize: 256 },
      { id: "smallA", priority: 5, desiredSize: 128 },
      { id: "smallB", priority: 4, desiredSize: 128 }
    ]);

    expect(res.stats.allocatedLights).toBe(5);
    expect(res.stats.splitNodeCount).toBeGreaterThan(0);

    // Verify all allocated rects lie inside [0, 1024]^2 and never overlap.
    const allocated = [...res.slots.values()].filter((s) => s.allocated);
    for (let i = 0; i < allocated.length; i += 1) {
      const a = allocated[i]!;
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.y).toBeGreaterThanOrEqual(0);
      expect(a.x + a.size).toBeLessThanOrEqual(1024);
      expect(a.y + a.size).toBeLessThanOrEqual(1024);
      expect(a.uvRect[2]).toBeCloseTo(a.size / 1024, 9);
      for (let j = i + 1; j < allocated.length; j += 1) {
        const b = allocated[j]!;
        const overlaps = a.x < b.x + b.size && a.x + a.size > b.x && a.y < b.y + b.size && a.y + a.size > b.y;
        expect(overlaps, `overlap between ${a.lightId} and ${b.lightId}`).toBe(false);
      }
    }

    // Release every light -> entire quadtree must merge 4->1 back to 1 unsplit root node.
    atlas.releaseAll();
    expect(atlas.isFullyCoalesced()).toBe(true);
    const afterEmpty = atlas.updateLights([{ id: "full", priority: 10, desiredSize: 512 }]);
    expect(afterEmpty.slots.get("full")!.size).toBe(512);
    expect(afterEmpty.stats.allocatedLights).toBe(1);
  });

  it("handles 128 local lights with graceful resolution halving, dirty-only re-rendering, and HOLD hysteresis", () => {
    const atlas = new ShadowAtlasBuddyAllocator({
      atlasSize: 4096,
      minTileSize: 128,
      maxTileSize: 1024,
      holdFrames: 6,
      hysteresisMargin: 0.15
    });

    // 128 lights all requesting 512px (which would require 128 * 512^2 = 33.5M px > 16.7M px atlas!)
    // -> graceful halving must fit all 128 lights cleanly with zero overlaps.
    const lights128: ShadowAtlasLightRequest[] = Array.from({ length: 128 }, (_, i) => ({
      id: `light-${String(i).padStart(3, "0")}`,
      priority: 100 - i * 0.5,
      desiredSize: 512,
      transformHash: i + 1
    }));

    const f1 = atlas.updateLights(lights128);
    expect(f1.stats.requestedLights).toBe(128);
    expect(f1.stats.allocatedLights).toBe(128);
    expect(f1.stats.failOpenLights).toBe(0);
    expect(f1.stats.halvedLights).toBeGreaterThan(0);
    expect(f1.stats.dirtyLights).toBe(128);

    // Verify zero pairwise overlap across all 128 allocated slots.
    const slotsArr = [...f1.slots.values()];
    for (let i = 0; i < slotsArr.length; i += 1) {
      const a = slotsArr[i]!;
      for (let j = i + 1; j < slotsArr.length; j += 1) {
        const b = slotsArr[j]!;
        const overlap = a.x < b.x + b.size && a.x + a.size > b.x && a.y < b.y + b.size && a.y + a.size > b.y;
        expect(overlap).toBe(false);
      }
    }

    // Commit rendered shadows -> steady next frame must have 0 dirty lights, 128 cached hits.
    expect(atlas.commitRendered()).toBe(128);
    const f2 = atlas.updateLights(lights128);
    expect(f2.stats.dirtyLights).toBe(0);
    expect(f2.stats.cachedLights).toBe(128);

    // Minor priority jitter (< hysteresisMargin) with size toggle during HOLD must NOT thrash!
    const jittered = lights128.map((l, idx) => ({
      ...l,
      priority: l.priority + (idx % 2 === 0 ? 0.04 : -0.04),
      desiredSize: idx < 10 ? 1024 : 512
    }));
    const f3 = atlas.updateLights(jittered);
    expect(f3.stats.heldLights).toBeGreaterThan(0);
    expect(f3.stats.dirtyLights).toBe(0);

    // Dirty only 3 specific lights (2 transform moves + 1 manual markDirty) -> exact dirty-only re-render.
    atlas.markDirty("light-000");
    const partialDirty = lights128.map((l, idx) => ({
      ...l,
      transformHash: idx === 5 || idx === 42 ? l.transformHash! + 99 : l.transformHash
    }));
    const f4 = atlas.updateLights(partialDirty);
    expect(f4.stats.dirtyLights).toBe(3);
    expect(f4.stats.cachedLights).toBe(125);
    expect(new Set(f4.dirtyLightIds)).toEqual(new Set(["light-000", "light-005", "light-042"]));
  });

  it("enforces fail-open eviction so evicted and overflow slots return lit (1.0), never black", () => {
    // 512x512 atlas with 128px minTileSize => at most 16 resident slots.
    const atlas = new ShadowAtlasBuddyAllocator({ atlasSize: 512, minTileSize: 128, maxTileSize: 256, holdFrames: 4, hysteresisMargin: 0.15 });
    const base16: ShadowAtlasLightRequest[] = Array.from({ length: 16 }, (_, i) => ({
      id: `base-${i}`,
      priority: 1 + i * 0.1,
      desiredSize: 128
    }));
    const r1 = atlas.updateLights(base16);
    expect(r1.stats.allocatedLights).toBe(16);
    expect(r1.stats.failOpenLights).toBe(0);

    // Introduce 4 high-priority lights -> evicts the 4 lowest-priority base lights cleanly to fail-open.
    const challengers: ShadowAtlasLightRequest[] = Array.from({ length: 4 }, (_, i) => ({
      id: `vip-${i}`,
      priority: 50 + i,
      desiredSize: 128
    }));
    const r2 = atlas.updateLights([...base16, ...challengers]);
    expect(r2.stats.allocatedLights).toBe(16);
    expect(r2.stats.failOpenLights).toBe(4);
    expect(r2.evictedLightIds.length).toBe(4);

    for (const vip of challengers) {
      expect(r2.slots.get(vip.id)!.allocated).toBe(true);
    }
    for (const evictedId of r2.evictedLightIds) {
      const slot = r2.slots.get(evictedId)!;
      expect(slot.allocated).toBe(false);
      expect(slot.failOpen).toBe(true);
      expect(slot.defaultVisibility).toBe(1.0);
      expect(slot.uvRect).toEqual([0, 0, 0, 0]);
      // Even if depth callback would return 0.0 (black), fail-open slot MUST return 1.0 (lit).
      expect(atlas.sampleVisibility(slot, () => 0.0)).toBe(1.0);
    }
  });
});

describe("UE5 Pillar 2 — Hybrid Edge-Sparse Compute Ray-Traced Sun Shadows (RayTracedShadowSystem)", () => {
  it("builds 2-level SAH BVH (TLAS + BLAS) and executes exact any-hit shadow rays across transformed instances", () => {
    const rt = new RayTracedShadowSystem({ sunAngularRadius: 0 });
    const blocker = makeQuadMesh(-1, 1, 5, -1, 1);
    const blas = buildBlasBvh(blocker);
    expect(blas.triangleCount).toBe(2);
    expect(blas.nodes.length).toBeGreaterThanOrEqual(1);

    const tlas = buildTlasBvh([blas], [
      { blasIndex: 0 },
      { blasIndex: 0, transform: makeTranslationMat4(10, 0, 0) }
    ]);
    expect(tlas.instances.length).toBe(2);

    rt.setScene([blocker], [
      { blasIndex: 0 },
      { blasIndex: 0, transform: makeTranslationMat4(10, 0, 0) }
    ]);

    // Directly under instance 0 (at x=0, z=0) looking straight up -> occluded!
    expect(rt.traceShadowRay([0, 0, 0], [0, 1, 0])).toBe(true);
    // Directly under translated instance 1 (at x=10, z=0) looking straight up -> occluded!
    expect(rt.traceShadowRay([10, 0, 0], [0, 1, 0])).toBe(true);
    // Clear sky gap between instances (x=5, z=0) -> unoccluded (lit)!
    expect(rt.traceShadowRay([5, 0, 0], [0, 1, 0])).toBe(false);
    // Ray stops short of blocker (tMax=3 < y=5) -> unoccluded!
    expect(rt.traceShadowRay([0, 0, 0], [0, 1, 0], 1e-4, 3)).toBe(false);
    // Ray starts above blocker (y=6) -> unoccluded!
    expect(rt.traceShadowRay([0, 6, 0], [0, 1, 0])).toBe(false);

    // Multi-triangle (24 triangles) BLAS + 6-instance TLAS exercising deep 8-bin SAH partitioning.
    const posArr: number[] = [];
    const idxArr: number[] = [];
    for (let k = 0; k < 12; k += 1) {
      const baseV = k * 4;
      const x0 = k * 2;
      posArr.push(x0, 5, -0.5, x0 + 1, 5, -0.5, x0 + 1, 5, 0.5, x0, 5, 0.5);
      idxArr.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
    }
    const multiBlas = buildBlasBvh({ positions: new Float32Array(posArr), indices: new Uint32Array(idxArr) });
    expect(multiBlas.nodes.length).toBeGreaterThan(3); // SAH split created internal nodes + leaves
    const multiInsts = Array.from({ length: 6 }, (_, i) => ({ blasIndex: 0, transform: makeTranslationMat4(0, 0, i * 4) }));
    const multiTlas = buildTlasBvh([multiBlas], multiInsts);
    expect(multiTlas.nodes.length).toBeGreaterThan(3);
    rt.setScene([{ positions: new Float32Array(posArr), indices: new Uint32Array(idxArr) }], multiInsts);
    expect(rt.traceShadowRay([6.5, 0, 12], [0, 1, 0])).toBe(true);  // hits quad k=3 on instance i=3 (z=12)
    expect(rt.traceShadowRay([7.5, 0, 12], [0, 1, 0])).toBe(false); // falls in 1m gap between k=3 and k=4
    expect(rt.traceShadowRay([6.5, 0, 14], [0, 1, 0])).toBe(false); // falls in Z gap between instance 3 and 4
  });

  it("reduces traced rays by >75% via edge-mask detection and stabilizes penumbrae with SVGF temporal filter", () => {
    const rt = new RayTracedShadowSystem({
      edgeThreshold: 0.08,
      sunAngularRadius: 0,
      svgfAlpha: 0.25,
      depthRejectThreshold: 0.05
    });
    // Overhead blocker covering world X in [-1.6, 1.6], Z in [-1.6, 1.6] at Y = 4.
    rt.setScene([makeQuadMesh(-1.6, 1.6, 4, -1.6, 1.6)]);

    const width = 64;
    const height = 64;
    const total = width * height;
    const coarse = new Float32Array(total);
    const positions = new Float32Array(total * 3);
    const normals = new Float32Array(total * 3);
    const depths = new Float32Array(total);

    for (let y = 0; y < height; y += 1) {
      const wz = ((y / (height - 1)) - 0.5) * 8; // [-4, +4]
      for (let x = 0; x < width; x += 1) {
        const wx = ((x / (width - 1)) - 0.5) * 8; // [-4, +4]
        const i = y * width + x;
        // Coarse shadow boundary at [-1.6, 1.6]^2 so 3x3 edge band contains both occluded (<=1.6) & lit (>1.6) pixels.
        coarse[i] = Math.abs(wx) <= 1.6 && Math.abs(wz) <= 1.6 ? 0.0 : 1.0;
        positions[i * 3] = wx;
        positions[i * 3 + 1] = 0;
        positions[i * 3 + 2] = wz;
        normals[i * 3] = 0;
        normals[i * 3 + 1] = 1;
        normals[i * 3 + 2] = 0;
        depths[i] = 10 + y * 0.05;
      }
    }

    const edge = rt.detectShadowEdges(coarse, width, height);
    expect(edge.edgePixelCount).toBeGreaterThan(0);
    expect(edge.edgePixelCount).toBeLessThan(total * 0.25);
    expect(edge.rayReductionRatio).toBeGreaterThan(0.75);

    const f1 = rt.evaluateFrame({
      width,
      height,
      coarseVisibility: coarse,
      worldPositions: positions,
      worldNormals: normals,
      linearDepths: depths,
      sunDirection: [0, 1, 0],
      frameIndex: 0
    });
    expect(f1.tracedRays).toBe(edge.edgePixelCount);
    expect(f1.rayReductionRatio).toBeGreaterThan(0.75);
    // Center umbra pixel remains shadowed (0), far corner remains lit (1).
    expect(f1.visibility[32 * width + 32]).toBe(0);
    expect(f1.visibility[0]).toBe(1);

    // Frame 2: flip coarse visibility on an edge pixel where ray-traced result stays 1, verify SVGF blends smoothly.
    const edgeIdx = f1.edgeMask.findIndex((m) => m === 1);
    expect(edgeIdx).toBeGreaterThanOrEqual(0);
    // Remove scene blocker so traced edge rays all become 1.0; SVGF should blend toward 1.0 with alpha=0.25.
    rt.setScene([]);
    const shadowedEdgeIdx = f1.edgeMask.findIndex((m, idx) => m === 1 && f1.rawVisibility[idx] === 0);
    expect(shadowedEdgeIdx).toBeGreaterThanOrEqual(0);
    const f2 = rt.evaluateFrame({
      width,
      height,
      coarseVisibility: coarse,
      worldPositions: positions,
      worldNormals: normals,
      linearDepths: depths,
      sunDirection: [0, 1, 0],
      frameIndex: 1
    });
    expect(f2.rawVisibility[shadowedEdgeIdx]).toBe(1);
    expect(f2.visibility[shadowedEdgeIdx]).toBeCloseTo(0.25, 5);

    // Frame 3: depth disocclusion jump -> SVGF rejects stale history and snaps straight to rawVisibility (1.0).
    const jumpedDepths = new Float32Array(depths);
    jumpedDepths[shadowedEdgeIdx] = depths[shadowedEdgeIdx]! + 5.0;
    const f3 = rt.evaluateFrame({
      width,
      height,
      coarseVisibility: coarse,
      worldPositions: positions,
      worldNormals: normals,
      linearDepths: jumpedDepths,
      sunDirection: [0, 1, 0],
      frameIndex: 2
    });
    expect(f3.visibility[shadowedEdgeIdx]).toBe(1);
  });
});

describe("UE5 Pillar 2 — WGSL + GLSL ES 3.00 Shader Validity", () => {
  it("validates WGSL structural invariants and balanced delimiters for all VSM & RT shadow shaders", () => {
    for (const [key, src] of Object.entries(VIRTUAL_SHADOWS_SHADER_SOURCES)) {
      expect(src.length, `${key} non-empty`).toBeGreaterThan(100);
      assertBalancedDelimiters(src, key);
    }

    // Minimal 1-binding texture_2d_array<u32> VSM page-table contract + fail-open return 1.0.
    expect(VSM_RECEIVER_WGSL).toContain("var vsmPageTable: texture_2d_array<u32>");
    expect(VSM_RECEIVER_WGSL).toContain("textureLoad(vsmPageTable");
    expect(VSM_RECEIVER_WGSL).toContain("@fragment");
    expect(VSM_RECEIVER_WGSL).toContain("return 1.0;");

    expect(VSM_MARK_ALLOC_WGSL).toContain("@compute @workgroup_size(8, 8, 1)");
    expect(VSM_MARK_ALLOC_WGSL).toContain("atomicOr");
    expect(VSM_MARK_ALLOC_WGSL).toContain("atomicAdd");

    expect(RT_SHADOW_EDGE_DETECT_WGSL).toContain("@compute @workgroup_size(8, 8, 1)");
    expect(RT_SHADOW_TRACE_WGSL).toContain("fn traceShadowRay(");
    expect(RT_SHADOW_TRACE_WGSL).toContain("@compute @workgroup_size(8, 8, 1)");
    expect(RT_SHADOW_ANYHIT_GLSL).toContain("bool bvhAnyHit(");

  });

  it("compiles all WebGL2 GLSL ES 3.00 shaders cleanly via glslangValidator", () => {
    validateGlslFragment(VSM_FALLBACK_GLSL, "vsm_fallback");
    validateGlslFragment(RT_SHADOW_ANYHIT_GLSL, "rt_shadow_anyhit");

  });
});

describe("UE5 Pillar 2 — RangeError Guards & Pure Public Engine Builders", () => {
  it("throws RangeError on invalid VSM, Buddy Atlas, and Ray-Traced Shadow options", () => {
    expect(() => normalizeVirtualShadowMapOptions({ levels: 0 })).toThrow(RangeError);
    expect(() => normalizeVirtualShadowMapOptions({ pagesPerAxis: 30 })).toThrow(RangeError);
    expect(() => normalizeVirtualShadowMapOptions({ poolProfile: "ultra" as "desktop" })).toThrow(RangeError);
    expect(() => snapSunClipmapOrigin([Number.NaN, 0, 0], [0, 1, 0], 16)).toThrow(RangeError);
    expect(() => snapSunClipmapOrigin([0, 0, 0], [0, 0, 0], 16)).toThrow(RangeError);

    expect(() => normalizeShadowAtlasBuddyOptions({ atlasSize: 300 })).toThrow(RangeError);
    expect(() => normalizeShadowAtlasBuddyOptions({ atlasSize: 1024, minTileSize: 512, maxTileSize: 256 })).toThrow(RangeError);
    const atlas = new ShadowAtlasBuddyAllocator();
    expect(() => atlas.updateLights([{ id: "dup", priority: 1 }, { id: "dup", priority: 2 }])).toThrow(RangeError);
    expect(() => atlas.updateLights([{ id: "neg", priority: -1 }])).toThrow(RangeError);

    expect(() => normalizeRayTracedShadowOptions({ edgeLow: 0.5, edgeHigh: 0.5 })).toThrow(RangeError);
    expect(() => normalizeRayTracedShadowOptions({ svgfAlpha: 0 })).toThrow(RangeError);
    expect(() => buildBlasBvh({ positions: new Float32Array([0, 1]) })).toThrow(RangeError);
    const rt = new RayTracedShadowSystem();
    expect(() => rt.traceShadowRay([0, 0, 0], [0, 1, 0], 10, 5)).toThrow(RangeError);
    expect(() => shadowsVsm({ intensity: 1.5 })).toThrow(RangeError);
    expect(() => shadowsAtlas({ failOpenVisibility: 0 as 1.0 })).toThrow(RangeError);
    expect(() => shadowsRayTraced({ sunDirection: [0, 0, 0] })).toThrow(RangeError);
  });

  it("accepts the retired post-pass `order` option and reports that it has no effect", () => {
    for (const [builder, node] of [
      ["shadows.vsm", shadowsVsm({ order: "before-tonemap" }).toJSON()],
      ["shadows.rayTraced", shadowsRayTraced({ order: "before-tonemap" }).toJSON()]
    ] as const) {
      expect((node as { readonly ignoredOptions?: readonly string[] }).ignoredOptions).toEqual([expect.stringMatching(`OPTION_IGNORED ${builder}: option "order"`)]);
    }
    expect(shadowsVsm({ levels: 6, sunDirection: [0, 1, 0], pcfRadius: 1 }).toJSON()).not.toHaveProperty("ignoredOptions");
    expect(shadowsRayTraced({ samples: 2, svgfAlpha: 0.3, enabled: true }).toJSON()).not.toHaveProperty("ignoredOptions");
  });

  it("constructs pure scene-graph builders shadowsVsm, shadowsAtlas, and shadowsRayTraced", () => {
    expect(virtualShadowBuilders.vsm).toBe(shadowsVsm);
    expect(virtualShadowBuilders.atlas).toBe(shadowsAtlas);
    expect(virtualShadowBuilders.rayTraced).toBe(shadowsRayTraced);

    const vsmBuilder = shadowsVsm({ poolProfile: "mobile", intensity: 0.9 });
    expect(vsmBuilder.toJSON().kind).toBe("effect");
    expect((vsmBuilder.toJSON() as { effect: string }).effect).toBe("virtual-shadow-maps");
    expect(vsmBuilder.spec.poolProfile).toBe("mobile");
    expect(vsmBuilder.config.maxPhysicalPages).toBe(256);
    expect(vsmBuilder.createController()).toBeInstanceOf(VirtualShadowMapController);
    expect(vsmBuilder.snapOrigin([1, 2, 3], 0).pageWorldSize).toBeCloseTo(0.25, 12);

    const atlasBuilder = shadowsAtlas({ atlasSize: 2048, holdFrames: 6, maxLocalLights: 128 });
    expect(atlasBuilder.toJSON().kind).toBe("effect");
    expect((atlasBuilder.toJSON() as { effect: string }).effect).toBe("shadow-atlas");
    expect(atlasBuilder.failOpenVisibility).toBe(1.0);
    const alloc = atlasBuilder.createAllocator();
    expect(alloc).toBeInstanceOf(ShadowAtlasBuddyAllocator);
    expect(atlasBuilder.sampleSlotVisibility({
      lightId: "evicted", allocated: false, failOpen: true, defaultVisibility: 1.0,
      x: 0, y: 0, size: 0, uvRect: [0, 0, 0, 0], priority: 0, needsRender: false, cached: false, holdUntilFrame: 0
    }, () => 0)).toBe(1.0);

    const rtBuilder = shadowsRayTraced({ edgeThreshold: 0.1, svgfAlpha: 0.2, intensity: 0.85 });
    expect(rtBuilder.toJSON().kind).toBe("effect");
    expect((rtBuilder.toJSON() as { effect: string }).effect).toBe("ray-traced-shadows");
    expect(rtBuilder.spec.intensity).toBe(0.85);
    expect(rtBuilder.createSystem()).toBeInstanceOf(RayTracedShadowSystem);
  });
});
