/**
 * Audit rows 10/11/34: A3D_QR_WORLD and A3D_QR_LOOKS are default-on, so world.terrain / grass / scatter / biome /
 * timeOfDay, environments.outdoor/room/space/underwater and looks.preset render with no qualityRebuild flags.
 *
 * Covers: default flag resolution and kill switches; the Path S terrain and grass programs (GLSL compiled with
 * glslangValidator, the injected portable WGSL validated with naga when installed); WebGL2 mock-device draws of the
 * terrain and grass passes; WebGPU host-side program creation; scatter lowering to instances.model; and a world-free
 * scene staying unchanged (no world passes).
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { terrainPathSShaderSources, grassPathSShaderSources } from "../../../packages/rendering/src/world";
import { splatBakeShaderSources } from "../../../packages/rendering/src/world/terrain/SplatBake";
import { createNativeShaderSources } from "../../../packages/rendering/src/WebGPUDevice";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { terrainRecordFor, worldTerrain } from "../../../packages/engine/src/agent-api/world/terrain";
import { worldSpline } from "../../../packages/engine/src/agent-api/world/spline";
import { grassGrowthMask, worldGrass, worldScatter } from "../../../packages/engine/src/agent-api/world/scatter";
import { grassRecords, scatterRecords } from "../../../packages/engine/src/agent-api/compiler/world";
import { multiplyMat4, perspectiveMat4 } from "@aura3d/scene";
import { grassChunkRing } from "../../../packages/rendering/src/world/vegetation/GrassField";
import { grassChunkGrows, grassNodeIds, grassOpaquePass, grassProgramStatus, syncGrassNodes, unregisterGrassNode } from "../../../packages/engine/src/production-runtime/world/GrassRuntime";
import { terrainAfterOpaquePass, terrainProgramStatus } from "../../../packages/engine/src/production-runtime/world/TerrainRuntime";
import { lowerScatterNode, scatterPlacementTransforms } from "../../../packages/engine/src/agent-api/world/scatterLowering";
import { worldEnvBuilders, takeWorldEnvDegradations } from "../../../packages/engine/src/agent-api/nodes/environments.world";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts";
import type { AuraAssetRef } from "../../../packages/engine/src/agent-api/nodes/types";

const hasGlslang = spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).status === 0;
const nagaBin = [process.env.NAGA_BIN, `${process.env.HOME}/.cargo/bin/naga`, "naga"].find(
  (bin) => bin && spawnSync(bin, ["--version"], { stdio: "ignore" }).status === 0
);

function compileGlsl(vertex: string, fragment: string, label: string): void {
  if (!hasGlslang) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-world-glsl-"));
  try {
    writeFileSync(join(dir, "s.vert"), vertex);
    writeFileSync(join(dir, "s.frag"), fragment);
    const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
    expect(res.status, `${label}\n${res.stdout}${res.stderr}`).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function validateWgsl(source: string, label: string): void {
  if (!nagaBin) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-world-wgsl-"));
  try {
    const file = join(dir, "s.wgsl");
    writeFileSync(file, source);
    const res = spawnSync(nagaBin, [file], { encoding: "utf8" });
    expect(res.status, `${label}\n${res.stdout}${res.stderr}`).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const tree = { kind: "model", id: "tree-a", url: "/tree-a.glb" } as unknown as AuraAssetRef<"model">;

function camera() {
  const vp = new Float32Array(16);
  vp[0] = 1; vp[5] = 1; vp[10] = 1; vp[15] = 1;
  return { position: [0, 2, 0] as [number, number, number], viewProjectionMatrix: vp, viewMatrix: vp };
}

function passCtx() {
  return { camera: camera(), tier: QUALITY_TIERS.high, timeSeconds: 1.5, flags: resolveQrFlags({}), blackboard: new Map() } as never;
}

/** The chunks (origin x, origin z, size, seed) one Path S grass draw covers. */
function grassDrawChunks(command: { readonly instanceCount?: number; readonly uniforms?: ReadonlyMap<string, unknown> }): number[][] {
  const chunks = command.uniforms!.get("u_grassChunks") as Float32Array;
  return Array.from({ length: command.instanceCount! / (command.uniforms!.get("u_grassBladeCount") as number) }, (_, i) => Array.from(chunks.subarray(i * 4, i * 4 + 4)));
}

describe("default flags (rows 10/11/34)", () => {
  it("WORLD (+ TERRAIN, BIOME, WIND, WATER) and LOOKS are on with no source; kill switches still win", () => {
    const flags = resolveQrFlags({ env: {} });
    for (const name of ["A3D_QR_WORLD", "A3D_QR_WORLD_TERRAIN", "A3D_QR_WORLD_BIOME", "A3D_QR_WORLD_WIND", "A3D_QR_WORLD_WATER", "A3D_QR_LOOKS"] as const) {
      expect(flags.on(name), name).toBe(true);
    }
    // A game route that declares only ["game"] (showcase-cross-hop) keeps the world lane.
    expect(resolveQrFlags({ options: ["game"], env: {} }).on("A3D_QR_WORLD_TERRAIN")).toBe(true);
    expect(resolveQrFlags({ options: ["-world"], env: {} }).on("A3D_QR_WORLD_TERRAIN")).toBe(false);
    expect(resolveQrFlags({ options: ["-world.biome"], env: {} }).on("A3D_QR_WORLD_BIOME")).toBe(false);
    expect(resolveQrFlags({ options: "none", env: {} }).on("A3D_QR_LOOKS")).toBe(false);
  });

  it("environments.outdoor/room/space/underwater emit biome nodes, not the studio fallback", () => {
    takeWorldEnvDegradations();
    expect(worldEnvBuilders.outdoor().toJSON()).toMatchObject({ kind: "biome", biome: "outdoor-day", scope: "environment" });
    expect(worldEnvBuilders.room().toJSON()).toMatchObject({ kind: "biome", biome: "interior-neutral" });
    expect(worldEnvBuilders.space().toJSON()).toMatchObject({ kind: "biome", biome: "space" });
    expect(worldEnvBuilders.underwater().toJSON()).toMatchObject({ kind: "biome", biome: "underwater" });
    expect(takeWorldEnvDegradations()).toEqual([]);
  });
});

describe("Path S terrain and grass programs", () => {
  for (const [label, make] of [["terrain", terrainPathSShaderSources], ["grass", grassPathSShaderSources], ["splat bake", splatBakeShaderSources]] as const) {
    it(`${label}: GLSL compiles (glslangValidator) and carries the marker`, () => {
      const sources = make();
      expect(sources.vertex).toContain(sources.marker);
      expect(sources.fragment).toContain(sources.marker);
      compileGlsl(sources.vertex, sources.fragment, label);
    });

    it(`${label}: the injected portable WGSL validates (naga) and declares every binding`, () => {
      const sources = make();
      const native = createNativeShaderSources(sources);
      expect(native.uniformLayout).toBe("portable");
      expect(native.vertex).toContain(sources.marker);
      validateWgsl(native.vertex, `${label}.vertex`);
      validateWgsl(native.fragment, `${label}.fragment`);
      for (const binding of sources.portableBindings!) {
        if (binding.kind === "texture2d") expect(native.vertex).toContain(`${binding.name}Texture`);
      }
    });
  }

  it("the grass program no longer splices the uncompiled a3d_prd10_grass / A3DWind chunks", () => {
    const { vertex } = grassPathSShaderSources();
    expect(vertex).not.toContain("A3DWind");
    expect(vertex).not.toMatch(/instance \* 1013904223\.0/);
  });
});

describe("terrain + grass draw by default (WebGL2 mock device)", () => {
  it("terrain pass compiles its program and submits an instanced draw", () => {
    const terrain = worldTerrain({
      id: "dflt-terrain", size: [64, 64], height: { kind: "procedural", seed: 3 },
      layers: [{ name: "grass-meadow", preset: "grass-meadow" }]
    });
    void terrain;
    const device = new MockRenderDevice();
    device.beginFrame(64, 64);
    const draws: string[] = [];
    const draw = device.draw.bind(device);
    device.draw = ((command: { label?: string }) => { draws.push(command.label ?? ""); return draw(command as never); }) as typeof device.draw;
    const pass = terrainAfterOpaquePass(passCtx());
    pass.execute({ device, width: 64, height: 64 } as never);
    expect(terrainProgramStatus(device)).toEqual({ compiled: true, failure: null });
    expect(draws).toContain("prd10.terrain.dflt-terrain");
  });

  it("a compiled world.grass({ heightAt, bounds }) node syncs into the pass and draws chunks", () => {
    const grass = worldGrass({ id: "dflt-grass", heightAt: () => 0.1, bounds: { min: [-8, -8], max: [8, 8] }, resolution: 9 });
    const node = grass.toJSON();
    grassRecords.set(node.id, node);
    try {
      expect(syncGrassNodes()).toBe(true);
      expect(grassNodeIds()).toContain("dflt-grass");
      const device = new MockRenderDevice();
      device.beginFrame(64, 64);
      const draws: { label: string; instances: number; indexCount?: number }[] = [];
      const draw = device.draw.bind(device);
      device.draw = ((command: { label?: string; instanceCount?: number; indexCount?: number }) => {
        draws.push({ label: command.label ?? "", instances: command.instanceCount ?? 1, indexCount: command.indexCount });
        return draw(command as never);
      }) as typeof device.draw;
      grassOpaquePass(passCtx()).execute({ device, width: 64, height: 64 } as never);
      expect(grassProgramStatus(device)).toEqual({ compiled: true, failure: null });
      const mine = draws.filter((d) => d.label === "prd10.grass.dflt-grass");
      expect(mine.length).toBeGreaterThan(0);
      expect(mine.every((d) => d.instances > 0 && d.indexCount === 15)).toBe(true);
      // Low tier draws cards (6 indices) instead of skipping (density 0 default).
      const low = { ...(passCtx() as object), tier: QUALITY_TIERS.low } as never;
      draws.length = 0;
      grassOpaquePass(low).execute({ device, width: 64, height: 64 } as never);
      expect(draws.some((d) => d.label === "prd10.grass.dflt-grass" && d.indexCount === 6)).toBe(true);
    } finally {
      grassRecords.delete(node.id);
      syncGrassNodes();
      unregisterGrassNode(node.id);
    }
    expect(grassNodeIds()).not.toContain("dflt-grass");
  });

  it("world.grass draws only the chunks in view, 64 to a draw", () => {
    const node = worldGrass({ id: "wide-grass", heightAt: () => 0, bounds: { min: [-200, -200], max: [200, 200] }, resolution: 9, density: { low: 4, medium: 4, high: 4, ultra: 4 }, radius: { low: 100, medium: 100, high: 100, ultra: 100 } }).toJSON();
    grassRecords.set(node.id, node);
    try {
      syncGrassNodes();
      const draw = (viewProjectionMatrix: Float32Array) => {
        const device = new MockRenderDevice();
        device.beginFrame(64, 64);
        const ctx = passCtx() as unknown as { camera: object };
        grassOpaquePass({ ...ctx, camera: { ...ctx.camera, position: [0, 2, 0], viewProjectionMatrix } } as never).execute({ device, width: 64, height: 64 } as never);
        return device.drawCommands.filter((d) => d.label === "prd10.grass.wide-grass");
      };
      const ring = grassChunkRing([0, 0], 100, 8);
      // A map view over the whole ring keeps every chunk, and packs them.
      const all = draw(Float32Array.from([0.005, 0, 0, 0, 0, 0, 0.001, 0, 0, 0.005, 0, 0, 0, 0, 0, 1]));
      expect(all).toHaveLength(Math.ceil(ring.length / 64));
      expect(all.flatMap(grassDrawChunks)).toEqual(ring.map((c) => [c.originX, c.originZ, c.size, c.seed]));
      expect(all.reduce((sum, d) => sum + d.instanceCount!, 0)).toBe(ring.length * 256);
      // A 60 degree view down -z from the middle keeps about a sixth of the ring, all of it ahead of the camera.
      const view = multiplyMat4(perspectiveMat4(Math.PI / 3, 1, 0.1, 200), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -2, 0, 1] as never);
      const ahead = draw(Float32Array.from(view as unknown as number[])).flatMap(grassDrawChunks);
      expect(ahead.length).toBeLessThan(ring.length * 0.3);
      const inView = ring.filter((c) => c.originZ + 4 < -8 && Math.abs(c.originX + 4) < Math.tan(Math.PI / 6) * -(c.originZ + 4));
      const kept = new Set(ahead.map((c) => c.slice(0, 2).join()));
      expect(inView.every((c) => kept.has([c.originX, c.originZ].join()))).toBe(true);
      expect(ahead.every((c) => c[1]! < 8)).toBe(true);
    } finally { grassRecords.delete(node.id); syncGrassNodes(); }
  });

  it("world.grass keeps excluded ground bare, honours onLayers and the authored blade heights, and skips empty chunks", () => {
    const square = (r: number) => ({ kind: "polygon" as const, points: [[-r, -r], [r, -r], [r, r], [-r, r]] as [number, number][] });
    const path = worldSpline([[-20, 3, 14], [0, 0, 14], [20, -3, 14]]);
    const node = worldGrass({ id: "masked-grass", heightAt: () => 0, bounds: { min: [-20, -20], max: [20, 20] }, resolution: 9,
      bladeHeight: [0.05, 0.12], tipColor: "#808080", exclude: [square(10), { kind: "circle", center: [15, -15], radius: 2 }, { kind: "spline", spline: path, width: 3 }] }).toJSON();
    const record = terrainRecordFor(node.options.terrain.id)!;
    const mask = grassGrowthMask(node.options, record)!;
    const grows = (x: number, z: number) => mask.data[Math.floor((z + 20) / 40 * mask.rows) * mask.columns + Math.floor((x + 20) / 40 * mask.columns)] === 255;
    expect([grows(0, 0), grows(9.5, -9.5), grows(15, -15), grows(-12, 14), grows(12, 15)]).toEqual([false, false, false, false, false]);
    expect([grows(11, 0), grows(15, -12), grows(-12, 17), grows(0, 11.5)]).toEqual([true, true, true, true]);
    // An 8 m chunk inside the bare square, one outside the bounds, one on its edge.
    const chunk = (originX: number, originZ: number) => grassChunkGrows({ originX, originZ, size: 8 }, record, mask);
    expect([chunk(-8, -8), chunk(24, 0), chunk(8, 0)]).toEqual([false, false, true]);

    grassRecords.set(node.id, node);
    try {
      syncGrassNodes();
      const device = new MockRenderDevice();
      device.beginFrame(64, 64);
      grassOpaquePass(passCtx()).execute({ device, width: 64, height: 64 } as never);
      const draws = device.drawCommands.filter((d) => d.label === "prd10.grass.masked-grass");
      expect(draws.length).toBeGreaterThan(0);
      expect(draws.flatMap(grassDrawChunks).map((c) => c.slice(0, 2).join())).not.toContain("0,0");
      const height = draws[0]!.uniforms!.get("u_grassBladeHeight") as Float32Array;
      expect([height[0], height[1]].map((v) => +v!.toFixed(3))).toEqual([0.05, 0.12]);
      // Blades are lit-scene linear colour: sRGB mid grey is 0.216.
      expect((draws[0]!.uniforms!.get("u_tipColor") as Float32Array)[0]).toBeCloseTo(0.2159, 3);
    } finally { grassRecords.delete(node.id); syncGrassNodes(); }

    const terrain = worldTerrain({ id: "layered", size: [40, 40], height: { kind: "procedural", seed: 3 }, layers: [{ name: "grass-meadow", preset: "grass-meadow" }] });
    const only = (range: [number, number]) => grassGrowthMask({ onLayers: { "grass-meadow": range } }, terrainRecordFor(terrain.handle.id)!)!.data;
    expect(only([0.4, 1]).every((v) => v === 255)).toBe(true);
    expect(only([0, 0.2]).every((v) => v === 0)).toBe(true);
    expect(grassGrowthMask({}, terrainRecordFor(terrain.handle.id)!)).toBeNull();
  });

  it("WebGPU: both Path S programs resolve native WGSL instead of WGSL_PROGRAM_MISSING", () => {
    expect(() => createNativeShaderSources(terrainPathSShaderSources())).not.toThrow();
    expect(() => createNativeShaderSources(grassPathSShaderSources())).not.toThrow();
  });
});

describe("world.scatter lowers to instances.model", () => {
  it("rule-driven scatter: one instances.model per asset with the planned transforms", () => {
    const result = worldScatter({
      id: "dflt-scatter", seed: 5,
      surface: { kind: "area", shape: { kind: "polygon", points: [[-10, -10], [10, -10], [10, 10], [-10, 10]] }, y: 0 },
      layers: [{ assets: [{ asset: tree }], density: 4 }]
    });
    const lowered = lowerScatterNode(result.node as never)!;
    expect(lowered).toHaveLength(1);
    const model = lowered[0] as unknown as { kind: string; asset: unknown; instances?: { transforms?: unknown[] } };
    expect(model.kind).toBe("model");
    expect(result.instanceCount).toBeGreaterThan(0);
    expect(JSON.stringify(model)).toContain("tree-a");
    expect(scatterRecords.has("dflt-scatter")).toBe(false); // lowering is pure; the handler owns records
  });

  it("explicit placements round-trip yaw, scale and position", () => {
    const yaw = 0.6, k = 1.4;
    const c = Math.cos(yaw) * k, s = Math.sin(yaw) * k;
    const t = scatterPlacementTransforms({ asset: tree, matrices: Float32Array.from([c, 0, s, 3, 0, k, 0, 1, -s, 0, c, -2]) });
    expect(t).toHaveLength(1);
    expect(t[0]!.position).toEqual([3, 1, -2]);
    expect((t[0]!.rotation as unknown as number[])[1]).toBeCloseTo(yaw, 5);
    expect(t[0]!.scale).toBeCloseTo(k, 5);
  });

  it("non-scatter nodes are not lowered (regression)", () => {
    expect(lowerScatterNode({ kind: "primitive", primitive: "box" } as never)).toBeUndefined();
  });
});
