import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build as viteBuild } from "vite";
import { describe, expect, it } from "vitest";
import {
  MockRenderDevice,
  STYLISED_SKY_EARTH_RADIUS,
  STYLISED_SKY_SHADER_SOURCES,
  STYLISED_SKY_TOD_TABLE,
  STYLISED_SKY_WEATHERS,
  STYLISED_SKY_WEATHER_PRESETS,
  VOLUMETRIC_FIRE_KINDS,
  VOLUMETRIC_FIRE_LOOP_SECONDS,
  VOLUMETRIC_FIRE_PRESETS,
  VOLUMETRIC_FIRE_SHADER_SOURCES,
  bakeStylisedSkyErosionVolume,
  bakeStylisedSkyWeatherMap,
  buildStylisedSkyUniforms,
  buildVolumetricFireState,
  computeStylisedSkyCelestial,
  evaluateStylisedSkyPalette,
  fireFlicker,
  fireWindBend,
  morphStylisedSkyWeather,
  sampleStylisedSkyCloudShadow
} from "@aura3d/rendering";
import {
  AuraColorParseError,
  effects,
  scene,
  sky,
  type AuraPrimitiveNode
} from "@aura3d/engine";
import type { AuraGroupNode } from "../../../packages/engine/src/agent-api/nodes/types.ts";
import { AuraCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial";
import { createProductionRuntimePrimitiveEntries } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { WebGPUDevice } from "@aura3d/rendering/webgpu";
import { sceneConsumesClock } from "../../../packages/engine/src/agent-api/app/timeConsumers";
import { auraConsumer } from "../../../tools/packed-consumer-check/r187-profiles.js";
import { attributeBundle, ONE_CUBE_CONSUMER } from "../../../tools/bundle-size/attribution.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");

describe("MIT patch/fire VolumetricFireShader (dual GLSL ES 3.00 + WGSL)", () => {
  it("provides paired GLSL 300 es and WGSL shader sources with Aura3D portable bindings", () => {
    expect(VOLUMETRIC_FIRE_LOOP_SECONDS).toBe(16);
    expect(VOLUMETRIC_FIRE_SHADER_SOURCES.glsl.vertex).toContain("vFireLocal");
    expect(VOLUMETRIC_FIRE_SHADER_SOURCES.glsl.fragment).toContain("marchFire");
    expect(VOLUMETRIC_FIRE_SHADER_SOURCES.glsl.fragment).toContain("uTime");
    expect(VOLUMETRIC_FIRE_SHADER_SOURCES.wgsl.vertex).toContain("/* @aura3d-bindings */");
    expect(VOLUMETRIC_FIRE_SHADER_SOURCES.wgsl.vertex).toContain("a3dZeroToOneProjection");
    expect(VOLUMETRIC_FIRE_SHADER_SOURCES.wgsl.vertex).toContain("@vertex fn vs_main");
    expect(VOLUMETRIC_FIRE_SHADER_SOURCES.wgsl.fragment).toContain("/* @aura3d-bindings */");
    expect(VOLUMETRIC_FIRE_SHADER_SOURCES.wgsl.fragment).toContain("aura.u_time");
    expect(VOLUMETRIC_FIRE_SHADER_SOURCES.wgsl.fragment).toContain("@fragment fn fs_main");
  });

  it("keeps periodic harmonic flicker seamless across loop wrap and wind bend monotonic", () => {
    expect(fireFlicker(0)).toBeCloseTo(fireFlicker(1), 10);
    expect(fireFlicker(0.25)).toBeCloseTo(fireFlicker(1.25), 10);
    for (let i = 0; i <= 32; i++) {
      const f = fireFlicker(i / 32);
      expect(f).toBeGreaterThan(0.75);
      expect(f).toBeLessThan(1.25);
    }
    expect(fireWindBend(0)).toBe(0);
    expect(fireWindBend(2)).toBeGreaterThan(fireWindBend(1));
  });

  it.each(VOLUMETRIC_FIRE_KINDS)("builds valid uniforms and bounds for preset %s", (kind) => {
    const built = buildVolumetricFireState({ kind, scale: 1.2, intensity: 1.1, wind: [0.4, -0.2] });
    expect(built.kind).toBe(kind);
    expect(VOLUMETRIC_FIRE_PRESETS[kind]).toBeDefined();
    for (const vec of Object.values(built.uniforms)) {
      for (const n of vec) expect(Number.isFinite(n)).toBe(true);
    }
    expect(built.bounds.worldSize).toBeGreaterThan(0);
    expect(built.bounds.cylinderSize.every((v) => v > 0 && Number.isFinite(v))).toBe(true);
    expect(built.bounds.lightIntensity).toBeGreaterThan(0);
    expect(built.bounds.lightDistance).toBeGreaterThanOrEqual(3.5);
  });

  it("encodes distinct archetype parameters (jet blue, candle blue foot, bonfire stack rows, wind lean)", () => {
    const jet = buildVolumetricFireState({ kind: "jet" });
    expect(jet.uniforms.fireE[1]).toBe(1);
    expect(jet.uniforms.fireB[2]).toBe(0);
    expect(jet.bounds.defaultLightColor).toBe("#9dbcff");

    const candle = buildVolumetricFireState({ kind: "candle" });
    expect(candle.uniforms.fireE[2]).toBe(1);
    expect(candle.uniforms.fireD[3]).toBeGreaterThan(0.5);

    const bonfire = buildVolumetricFireState({ kind: "bonfire" });
    expect(bonfire.uniforms.fireH[0]).toBeGreaterThan(0);

    const calm = buildVolumetricFireState({ kind: "campfire", wind: 0 });
    const windy = buildVolumetricFireState({ kind: "campfire", wind: [0.9, 0.3] });
    expect(windy.uniforms.fireBound[2]).toBeGreaterThan(calm.uniforms.fireBound[2]);
    expect(windy.uniforms.fireBound[0]).toBeGreaterThan(0);
    expect(windy.uniforms.fireBound[1]).toBeGreaterThan(0);
  });

  it("rejects invalid kind, scale, intensity, and wind", () => {
    expect(() => buildVolumetricFireState({ kind: "plasma" as never })).toThrow(RangeError);
    expect(() => buildVolumetricFireState({ scale: 0 })).toThrow(RangeError);
    expect(() => buildVolumetricFireState({ intensity: -1 })).toThrow(RangeError);
    expect(() => buildVolumetricFireState({ wind: Number.NaN })).toThrow(RangeError);
  });
});

describe("MIT patch/stylised-sky StylisedSkyShader (dual GLSL ES 3.00 + WGSL)", () => {
  it("provides paired GLSL 300 es and WGSL shader sources with Aura3D portable bindings", () => {
    expect(STYLISED_SKY_EARTH_RADIUS).toBe(6371000);
    expect(STYLISED_SKY_TOD_TABLE).toHaveLength(6);
    expect(STYLISED_SKY_SHADER_SOURCES.glsl.vertex).toContain("vSkyDir");
    expect(STYLISED_SKY_SHADER_SOURCES.glsl.fragment).toContain("a3dPhaseMie");
    expect(STYLISED_SKY_SHADER_SOURCES.glsl.fragment).toContain("uTime");
    expect(STYLISED_SKY_SHADER_SOURCES.wgsl.vertex).toContain("/* @aura3d-bindings */");
    expect(STYLISED_SKY_SHADER_SOURCES.wgsl.vertex).toContain("a3dZeroToOneProjection");
    expect(STYLISED_SKY_SHADER_SOURCES.wgsl.vertex).toContain("@vertex fn vs_main");
    expect(STYLISED_SKY_SHADER_SOURCES.wgsl.fragment).toContain("/* @aura3d-bindings */");
    expect(STYLISED_SKY_SHADER_SOURCES.wgsl.fragment).toContain("aura.u_time");
    expect(STYLISED_SKY_SHADER_SOURCES.wgsl.fragment).toContain("@fragment fn fs_main");
  });

  it("interpolates the 24-hour palette smoothly across night, dawn, noon, dusk, and wraparound", () => {
    const deepNight = evaluateStylisedSkyPalette(-25);
    expect(deepNight.star).toBe(1);
    expect(deepNight.int).toBe(0);

    const horizonSun = evaluateStylisedSkyPalette(0);
    expect(horizonSun.hor[0]).toBeGreaterThan(horizonSun.hor[2]);
    expect(horizonSun.star).toBeCloseTo(0.25, 5);

    const midMorning = evaluateStylisedSkyPalette(19);
    expect(midMorning.int).toBeGreaterThan(1.6);
    expect(midMorning.int).toBeLessThan(2.6);
    expect(midMorning.star).toBe(0);

    const midnight = computeStylisedSkyCelestial(0);
    const wrapMidnight = computeStylisedSkyCelestial(24);
    expect(midnight.sunElevationDeg).toBeCloseTo(wrapMidnight.sunElevationDeg, 8);
    expect(midnight.nightFactor).toBe(1);
    expect(midnight.sunDir[1]).toBeLessThan(0);

    const noon = computeStylisedSkyCelestial(12);
    expect(noon.nightFactor).toBe(0);
    expect(noon.sunDir[1]).toBeGreaterThan(0.8);
    expect(Math.hypot(...noon.sunDir)).toBeCloseTo(1, 6);
    expect(Math.hypot(...noon.moonDir)).toBeCloseTo(1, 6);
  });

  it.each(STYLISED_SKY_WEATHERS)("supports weather state %s with finite packed uniforms", (weather) => {
    const built = buildStylisedSkyUniforms({ hour: 14.5, weather, windSpeed: 22, cloudScale: 1.2 });
    expect(built.weather).toBe(weather);
    expect(STYLISED_SKY_WEATHER_PRESETS[weather]).toBeDefined();
    for (const vec of Object.values(built.uniforms)) {
      expect(vec).toHaveLength(4);
      for (const n of vec) expect(Number.isFinite(n)).toBe(true);
    }
    expect(built.fogColor.every((c) => Number.isFinite(c) && c >= 0)).toBe(true);
  });

  it("morphs smoothly across weather states and differentiates clear/fair/overcast/rain/storm", () => {
    const clear = STYLISED_SKY_WEATHER_PRESETS.clear;
    const storm = STYLISED_SKY_WEATHER_PRESETS.storm;
    const mid = morphStylisedSkyWeather("clear", "storm", 0.5);
    expect(mid.grey).toBeCloseTo((clear.grey + storm.grey) * 0.5, 6);
    expect(mid.height).toBeCloseTo((clear.height + storm.height) * 0.5, 6);
    expect(mid.rain).toBeCloseTo(0.5, 6);
    expect(mid.wispTint[0]).toBeCloseTo((clear.wispTint[0] + storm.wispTint[0]) * 0.5, 6);

    expect(morphStylisedSkyWeather("fair", "rain", -2)).toEqual(STYLISED_SKY_WEATHER_PRESETS.fair);
    expect(morphStylisedSkyWeather("fair", "rain", 3)).toEqual(STYLISED_SKY_WEATHER_PRESETS.rain);
    expect(STYLISED_SKY_WEATHER_PRESETS.rain.rain).toBeGreaterThan(0);
    expect(STYLISED_SKY_WEATHER_PRESETS.storm.rain).toBe(1);
    expect(STYLISED_SKY_WEATHER_PRESETS.overcast.grey).toBeGreaterThan(STYLISED_SKY_WEATHER_PRESETS.fair.grey);
  });

  it("bakes deterministic procedural tiling 2D weather maps and 3D erosion volumes with zero external assets", () => {
    const mapA = bakeStylisedSkyWeatherMap(32);
    const mapB = bakeStylisedSkyWeatherMap(32);
    expect(mapA.width).toBe(32);
    expect(mapA.height).toBe(32);
    expect(mapA.format).toBe("rgba8");
    expect(mapA.data.byteLength).toBe(32 * 32 * 4);
    expect(mapA.data).toEqual(mapB.data);

    // Every channel (.r macro, .g puffs, .b wisps, .a erosion) has genuine spatial variance.
    for (let ch = 0; ch < 4; ch++) {
      let min = 255;
      let max = 0;
      for (let i = ch; i < mapA.data.length; i += 4) {
        const v = mapA.data[i]!;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      expect(max - min).toBeGreaterThan(30);
    }

    const volA = bakeStylisedSkyErosionVolume(16);
    const volB = bakeStylisedSkyErosionVolume(16);
    expect(volA.data.byteLength).toBe(16 * 16 * 16);
    expect(volA.data).toEqual(volB.data);
    let vmin = 255;
    let vmax = 0;
    for (const v of volA.data) {
      if (v < vmin) vmin = v;
      if (v > vmax) vmax = v;
    }
    expect(vmax - vmin).toBeGreaterThan(40);
  });

  it("computes analytical ground cloud shadows in [0, 1] responsive to cover and daylight", () => {
    const clear = buildStylisedSkyUniforms({ hour: 12, weather: "clear", coverage: 0 });
    expect(sampleStylisedSkyCloudShadow([0, 0, 0], clear.uniforms, 0, 1)).toBe(1);

    // Pre-dawn twilight: sun is below the horizon and still active lightDir -> daylight === 0 -> shadow === 1.
    const preDawn = buildStylisedSkyUniforms({ hour: 5.8, weather: "storm", coverage: 1 });
    expect(preDawn.celestial.lightDir[1]).toBeLessThan(-0.005);
    expect(sampleStylisedSkyCloudShadow([0, 0, 0], preDawn.uniforms, 0, 1)).toBe(1);

    const fairNoon = buildStylisedSkyUniforms({ hour: 12, weather: "fair", coverage: 0.55 });
    let minFair = 1;
    let maxFair = 0;
    for (let i = 0; i < 24; i++) {
      const s = sampleStylisedSkyCloudShadow([i * 900, 0, i * 650], fairNoon.uniforms, 0, 1);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(1);
      if (s < minFair) minFair = s;
      if (s > maxFair) maxFair = s;
    }
    expect(minFair).toBeLessThan(0.95);
    expect(maxFair).toBeGreaterThan(minFair);

    const stormNoon = buildStylisedSkyUniforms({ hour: 12, weather: "storm", coverage: 1 });
    const stormShadow = sampleStylisedSkyCloudShadow([0, 0, 0], stormNoon.uniforms, 0, 1);
    expect(stormShadow).toBeGreaterThanOrEqual(0);
    expect(stormShadow).toBeLessThan(0.5);
  });
});

describe("Engine builders: effects.fire(...) and sky.stylised(...)", () => {
  it("builds volumetric fire groups with custom shader + optional point light and compiles on GLSL + WGSL", () => {
    const device = new MockRenderDevice();
    for (const kind of VOLUMETRIC_FIRE_KINDS) {
      const withLight = effects.fire({ kind, position: [1, 0, -2], scale: 1.1, intensity: 1.2, wind: [0.2, 0.1] }).toJSON() as AuraGroupNode;
      expect(withLight.kind).toBe("group");
      expect(withLight.position).toEqual([1, 0, -2]);
      expect(withLight.children).toHaveLength(2);
      expect(withLight.children[0]?.kind).toBe("primitive");
      expect(withLight.children[1]?.kind).toBe("light");

      const volume = withLight.children[0] as AuraPrimitiveNode;
      expect(volume.material?.kind).toBe("custom");
      const compiled = new AuraCustomShaderMaterial(volume.material!.custom!, { name: `fire-${kind}` });
      try {
        expect(compiled.compile(device).ok).toBe(true);
        expect(compiled.sources.wgsl?.vertex).toContain("/* @aura3d-bindings */");
        expect(compiled.sources.wgsl?.fragment).toContain("/* @aura3d-bindings */");
      } finally {
        compiled.dispose();
      }
    }

    const noLight = effects.fire({ kind: "brazier", light: false, color: "#44ffcc" }).toJSON() as AuraGroupNode;
    expect(noLight.children).toHaveLength(1);
    const tintedVolume = noLight.children[0] as AuraPrimitiveNode;
    const tintUniform = tintedVolume.material?.custom?.uniforms?.fireTint as { value: number[] };
    expect(tintUniform.value[3]).toBeGreaterThan(0.5);
    expect(sceneConsumesClock([noLight])).toBe(true);

    expect(() => effects.fire({ color: "not-a-valid-color" })).toThrow(AuraColorParseError);
  });

  it("builds stylised sky domes with zero textures for all 5 weather states and compiles through runtime entries", () => {
    const device = new MockRenderDevice();
    for (const weather of STYLISED_SKY_WEATHERS) {
      const node = sky.stylised({ hour: 17.4, weather, coverage: 0.5, windSpeed: 15, cloudScale: 1.1 }).toJSON();
      expect(node.kind).toBe("primitive");
      expect(node.primitive).toBe("sphere");
      expect(node.castShadow).toBe(false);
      expect(node.receiveShadow).toBe(false);
      expect(node.frustumCulled).toBe(false);
      expect(node.renderOrder).toBe(-100);
      expect(node.material?.kind).toBe("custom");
      expect(node.material?.custom?.side).toBe("back");
      expect(node.material?.custom?.depthWrite).toBe(false);

      const uniforms = node.material?.custom?.uniforms ?? {};
      for (const spec of Object.values(uniforms)) {
        const type = typeof spec === "string" ? spec : spec.type;
        expect(type).toBe("vec4");
      }

      expect(sceneConsumesClock([node])).toBe(true);
      const entries = createProductionRuntimePrimitiveEntries([node]);
      expect(entries).toHaveLength(1);
      const mat = entries[0]!.resources[0]!.material as AuraCustomShaderMaterial;
      try {
        expect(mat.compile(device).ok).toBe(true);
      } finally {
        mat.dispose();
      }
    }

    const world = scene().add(sky.stylised({ hour: 8.5, weather: "fair" })).add(effects.fire({ kind: "campfire" })).toJSON();
    expect(world.nodes).toHaveLength(2);
    expect(sceneConsumesClock(world.nodes)).toBe(true);
  });

  it("wires volumetric dock braziers cleanly into apps/ember-courier/src/stage.ts with zero extra assets", async () => {
    const { buildStage } = await import("../../../apps/ember-courier/src/stage.ts");
    const snapshot = buildStage().toJSON();
    const fireGroups = snapshot.nodes.filter(
      (node): node is AuraGroupNode =>
        node.kind === "group" && typeof node.name === "string" && node.name.startsWith("dock brazier ")
    );
    expect(fireGroups).toHaveLength(6);
    const fireLights = fireGroups.flatMap((g) => g.children.filter((c) => c.kind === "light"));
    expect(fireLights).toHaveLength(2);
    expect(sceneConsumesClock(snapshot.nodes)).toBe(true);
  });

  it("injects WebGPU portable WGSL uniform blocks cleanly via WebGPUDevice for both fire and sky", async () => {
    const fireGroup = effects.fire({ kind: "brazier", wind: [0.3, -0.1] }).toJSON() as AuraGroupNode;
    const fireNode = fireGroup.children[0] as AuraPrimitiveNode;
    const skyNode = sky.stylised({ hour: 17.5, weather: "storm", coverage: 0.7 }).toJSON();

    for (const [label, node] of [["volumetric-fire", fireNode], ["stylised-sky", skyNode]] as const) {
      const mat = new AuraCustomShaderMaterial(node.material!.custom!, { name: label });
      const modules: string[] = [];
      const fakeAdapter = {
        features: new Set<string>(),
        limits: {},
        requestDevice: async () => ({
          features: new Set<string>(),
          limits: {},
          lost: new Promise(() => {}),
          createShaderModule: ({ code }: { code: string }) => {
            expect(code).not.toContain("/* @aura3d-bindings */");
            expect(code).toContain("var<uniform> aura:");
            modules.push(code);
            return { getCompilationInfo: async () => ({ messages: [] }) };
          },
          createBuffer: () => ({ destroy() {}, getMappedRange: () => new ArrayBuffer(256), unmap() {} }),
          queue: { writeBuffer() {}, submit() {} }
        })
      };
      const gpu = await WebGPUDevice.create({
        gpu: { requestAdapter: async () => fakeAdapter } as unknown as NonNullable<Parameters<typeof WebGPUDevice.create>[0]>["gpu"]
      });
      try {
        const compiled = mat.compile(gpu);
        expect(compiled.diagnostics).toEqual([]);
        expect(compiled.ok).toBe(true);
        expect(modules.length).toBeGreaterThanOrEqual(2);
      } finally {
        mat.dispose();
        gpu.dispose();
      }
    }
  });
});

/** Gzip KB of the static startup closure of a consumer bundled by Vite against the built package. */
async function builtStartupKB(source: string): Promise<number> {
  const outDir = mkdtempSync(join(tmpdir(), "aura-patch-cube-"));
  try {
    const entryFile = join(outDir, "patch-cube-consumer.ts");
    const distDir = join(outDir, "dist");
    writeFileSync(entryFile, source, "utf8");
    const builtPublicEntry = join(REPO_ROOT, "dist", "engine", "public", "index.js");
    // The production-bundle half measures the built package (run `pnpm build` first, as the release host does).
    expect(existsSync(builtPublicEntry), `Missing built entry ${builtPublicEntry}; run pnpm build first`).toBe(true);
    const built = await viteBuild({
      root: outDir,
      logLevel: "silent",
      resolve: {
        alias: [{ find: /^@aura3d\/engine$/, replacement: builtPublicEntry }]
      },
      build: {
        outDir: distDir,
        emptyOutDir: true,
        minify: "esbuild",
        rollupOptions: {
          input: entryFile,
          treeshake: true,
          external: ["@dimforge/rapier3d-compat", "recast-navigation", "recast-navigation/generators"],
          output: {
            entryFileNames: "cube.mjs",
            chunkFileNames: "chunk-[name]-[hash].mjs"
          }
        }
      }
    });
    const rollOutput = Array.isArray(built) ? built[0] : built;
    const chunks = rollOutput && "output" in rollOutput ? rollOutput.output : [];
    type RollupChunk = Extract<(typeof chunks)[number], { readonly type: "chunk" }>;
    const chunkMap = new Map<string, RollupChunk>();
    let entryChunk: RollupChunk | undefined;
    for (const item of chunks) {
      if (item.type === "chunk") {
        chunkMap.set(item.fileName, item);
        if (item.isEntry) entryChunk = item;
      }
    }
    expect(entryChunk).toBeTruthy();

    const startup = new Set<string>();
    const queue = [entryChunk!.fileName];
    while (queue.length > 0) {
      const current = queue.pop()!;
      if (startup.has(current)) continue;
      startup.add(current);
      for (const imp of chunkMap.get(current)?.imports ?? []) queue.push(imp);
    }

    let startupGzip = 0;
    const leaked: string[] = [];
    for (const file of startup) {
      startupGzip += gzipSync(readFileSync(join(distDir, file)), { level: 9 }).length;
      for (const modId of Object.keys(chunkMap.get(file)?.modules ?? {})) {
        const input = modId.replaceAll("\\", "/");
        if (
          input.includes("VolumetricFireShader") ||
          input.includes("StylisedSkyShader") ||
          input.includes("volumetricFire") ||
          input.includes("stylisedSky") ||
          input.includes("/dist/rendering/") ||
          input.includes("/packages/rendering/")
        ) {
          leaked.push(input);
        }
      }
    }

    expect(leaked).toEqual([]);
    return Number((startupGzip / 1024).toFixed(2));
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

const STAGE_CUBE_CONSUMER = `import { defineStage } from "@aura3d/engine";
defineStage({ background: "#000000", camera: { fov: 45, position: [2, 2, 4], target: [0, 0, 0] }, ambient: 1,
  objects: { cube: { shape: "box", color: "#d86a3a" } } })("#app");`;

describe("Minimal WebGL2 cube startup cost guardrail (0 B regression)", () => {
  it("keeps VolumetricFireShader, StylisedSkyShader, effects.fire, and sky.stylised completely off the minimal cube critical path", async () => {
    const report = await attributeBundle({ stdin: ONE_CUBE_CONSUMER });
    const bytesOf = (path: string): number => report.modules.find((m) => m.path === path)?.bytes ?? 0;

    expect(bytesOf("packages/rendering/src/vfx/VolumetricFireShader.ts")).toBe(0);
    expect(bytesOf("packages/rendering/src/atmosphere/StylisedSkyShader.ts")).toBe(0);
    expect(bytesOf("packages/engine/src/agent-api/packs/volumetricFire.ts")).toBe(0);
    expect(bytesOf("packages/engine/src/agent-api/packs/stylisedSky.ts")).toBe(0);

    // `defineStage` boots on the direct WebGL2 kernel and imports the full-app path only for scenes that need it.
    expect(await builtStartupKB(STAGE_CUBE_CONSUMER)).toBeLessThanOrEqual(34.87);
    // `createAuraApp` returns its app synchronously whatever the scene is, so it also carries the facade that answers
    // `app.nodes`, `app.input`, `app.loading`, `app.physics` and the rest before the full runtime has loaded.
    expect(await builtStartupKB(auraConsumer("cube"))).toBeLessThanOrEqual(50); // the ceiling cube-barrel-treeshake.test.ts sets for this consumer
  }, 180_000);
});
