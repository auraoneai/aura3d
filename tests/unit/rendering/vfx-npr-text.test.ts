import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import * as GpuComputeParticlesMod from "../../../packages/rendering/src/vfx/GpuComputeParticles.js";
import * as EnergyCombatVfxMod from "../../../packages/rendering/src/vfx/EnergyCombatVfx.js";
import * as AudioReactiveDriverMod from "../../../packages/rendering/src/vfx/AudioReactiveDriver.js";
import * as PixelVfxCatalogMod from "../../../packages/rendering/src/vfx/PixelVfxCatalog.js";
import * as NprStylizedLooksMod from "../../../packages/rendering/src/post/NprStylizedLooks.js";
import * as OpticalFilmPostMod from "../../../packages/rendering/src/post/OpticalFilmPost.js";
import * as GpuSlugMsdfTextMod from "../../../packages/rendering/src/text/GpuSlugMsdfText.js";

const {
  GPU_PARTICLE_PRESET_NAMES,
  GPU_PARTICLES_COMPUTE_WGSL,
  GPU_PARTICLES_RENDER_WGSL,
  GPU_PARTICLES_RENDER_STANDALONE_VERTEX_GLSL,
  GPU_PARTICLES_RENDER_STANDALONE_FRAGMENT_GLSL,
  GpuComputeParticleSystem,
  resolveDepthBufferCollision,
  sampleParticleCurlNoise
} = GpuComputeParticlesMod;

const {
  FORCE_FIELD_MAX_HITS,
  ForceFieldEffect,
  createForceFieldShaderSpec,
  createDissolveMaterialSpec,
  evaluateDissolveMask,
  createBlueprintWireframeSpec,
  buildBarycentricWireframeAttributes,
  VolumetricLaserEffect,
  ShockwaveEffect
} = EnergyCombatVfxMod;

const {
  AUDIO_BAND_NAMES,
  AudioReactiveAnalyzer,
  generateSyntheticBeatPcm
} = AudioReactiveDriverMod;

const {
  PIXEL_VFX_FAMILIES,
  PIXEL_VFX_PRESETS,
  PIXEL_VFX_PRESET_COUNT,
  PIXEL_VFX_PRESET_MAP,
  GLSL_STUDIES_CATALOG,
  GLSL_STUDIES_COUNT,
  getPixelVfxPreset,
  listPixelVfxPresetsByFamily,
  renderPixelVfxFrame,
  renderPixelVfxFlipbook,
  bakeGlslStudyFlipbookSheet
} = PixelVfxCatalogMod;

const {
  NPR_LOOK_PRESET_IDS,
  NPR_LOOK_PRESETS,
  NPR_SHADER_BUNDLES,
  ANIME_INVERTED_HULL_SHADERS,
  PS1_VERTEX_SNAP_SHADERS,
  buildNprLookUniforms,
  getNprLookPreset,
  getNprShaderBundle,
  evaluateWorldPinnedCellAnchor,
  generateOilImpastoSplatField,
  createPixelArt3DPass,
  createCrtMonitorPass
} = NprStylizedLooksMod;

const {
  BOKEH_DOF_GLSL,
  BOKEH_DOF_WGSL,
  BOKEH_TILE_COC_GLSL,
  BOKEH_TILE_COC_WGSL,
  HALATION_GLSL,
  HALATION_WGSL,
  BokehDofPass,
  HalationPass,
  computePhysicalCoC,
  createBokehDofPass,
  createHalationPass
} = OpticalFilmPostMod;

const {
  TABULAR_DIGIT_ADVANCE_EM,
  GPU_SLUG_TEXT_STANDALONE_VERTEX_GLSL,
  GPU_SLUG_TEXT_STANDALONE_FRAGMENT_GLSL,
  GPU_SLUG_TEXT_VERTEX_WGSL,
  GPU_SLUG_TEXT_FRAGMENT_WGSL,
  GPU_MSDF_TEXT_STANDALONE_VERTEX_GLSL,
  GPU_MSDF_TEXT_STANDALONE_FRAGMENT_GLSL,
  GPU_MSDF_TEXT_VERTEX_WGSL,
  GPU_MSDF_TEXT_FRAGMENT_WGSL,
  getGpuGlyphMetrics,
  evaluateSlugWinding,
  buildGpuTextLayout,
  layoutGpuTextInBox
} = GpuSlugMsdfTextMod;

import * as VfxNprTextPackMod from "../../../packages/engine/src/agent-api/nodes/vfxNprTextPack.js";

// Provide WP-11 exports via `@aura3d/rendering` for testing `vfxNprTextPack.ts` before WP-18 barrel wiring
vi.mock("@aura3d/rendering", async (importOriginal) => {
  const [actual, m1, m2, m3, m4, m5, m6, m7] = await Promise.all([
    importOriginal<Record<string, unknown>>(),
    import("../../../packages/rendering/src/vfx/GpuComputeParticles.js"),
    import("../../../packages/rendering/src/vfx/EnergyCombatVfx.js"),
    import("../../../packages/rendering/src/vfx/AudioReactiveDriver.js"),
    import("../../../packages/rendering/src/vfx/PixelVfxCatalog.js"),
    import("../../../packages/rendering/src/post/NprStylizedLooks.js"),
    import("../../../packages/rendering/src/post/OpticalFilmPost.js"),
    import("../../../packages/rendering/src/text/GpuSlugMsdfText.js")
  ]);
  return { ...actual, ...m1, ...m2, ...m3, ...m4, ...m5, ...m6, ...m7 };
});

function findGlslangValidator(): string | null {
  try {
    const bin = execFileSync("which", ["glslangValidator"], { encoding: "utf8" }).trim();
    return bin || null;
  } catch {
    return null;
  }
}

const GLSLANG = findGlslangValidator();

function validateGlslStage(source: string, stage: "vert" | "frag", label: string): void {
  expect(source, `${label}: missing #version 300 es`).toContain("#version 300 es");
  expect(source, `${label}: missing void main()`).toMatch(/void\s+main\s*\(\s*\)/);
  if (!GLSLANG) return;
  const dir = mkdtempSync(join(tmpdir(), "aura3d-wp11-"));
  const filePath = join(dir, `${label}.${stage}`);
  try {
    writeFileSync(filePath, source, "utf8");
    execFileSync(GLSLANG, ["-S", stage, filePath], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; message?: string };
    throw new Error(
      `glslangValidator failed for ${label}.${stage}:\n${err.stdout ?? ""}\n${err.stderr ?? ""}\n${err.message ?? ""}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertBalancedDelimiters(source: string, label: string): void {
  let braces = 0;
  let parens = 0;
  for (const ch of source) {
    if (ch === "{") braces += 1;
    else if (ch === "}") braces -= 1;
    else if (ch === "(") parens += 1;
    else if (ch === ")") parens -= 1;
    expect(braces, `${label}: negative brace depth`).toBeGreaterThanOrEqual(0);
    expect(parens, `${label}: negative paren depth`).toBeGreaterThanOrEqual(0);
  }
  expect(braces, `${label}: unbalanced braces`).toBe(0);
  expect(parens, `${label}: unbalanced parens`).toBe(0);
}

function assertValidWgslStage(
  source: string,
  kind: "compute" | "material-vertex" | "material-fragment" | "post-fragment" | "render-combined",
  label: string
): void {
  assertBalancedDelimiters(source, label);
  expect(source, `${label}: leaked #version`).not.toContain("#version");
  expect(source, `${label}: leaked sampler2D`).not.toContain("sampler2D");
  expect(source, `${label}: leaked gl_Position`).not.toContain("gl_Position");
  expect(source, `${label}: leaked inversesqrt`).not.toContain("inversesqrt");
  expect(source, `${label}: leaked GLSL atan(`).not.toMatch(/\batan\s*\(/);
  expect(source, `${label}: leaked GLSL mod(`).not.toMatch(/\bmod\s*\(/);

  if (kind === "compute") {
    expect(source).toMatch(/@compute\s+@workgroup_size\(\d+\)/);
    expect(source).toMatch(/fn\s+cs_main\s*\(/);
  } else if (kind === "material-vertex") {
    expect(source).toContain("/* @aura3d-bindings */");
    expect(source).toMatch(/@vertex\s+fn\s+vs_main\s*\(/);
    expect(source).toContain("@builtin(position)");
  } else if (kind === "material-fragment") {
    expect(source).toContain("/* @aura3d-bindings */");
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
    expect(source).toContain("@location(0) vec4<f32>");
  } else if (kind === "render-combined") {
    expect(source).toMatch(/@vertex\s+fn\s+vs_main\s*\(/);
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
  } else {
    expect(source).toMatch(/@group\(0\)\s+@binding\(0\)\s+var<uniform>/);
    expect(source).toMatch(/@group\(0\)\s+@binding\(1\)\s+var\s+\w+:\s*sampler/);
    expect(source).toMatch(/@group\(0\)\s+@binding\(2\)\s+var\s+\w+:\s*texture_2d<f32>/);
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
    expect(source).toContain("textureSampleLevel");
  }
}

/** Builds a simple orthographic top-down viewProj / invViewProj looking straight down -Y from y=10 onto plane y=0. */
function createTopDownOrthoDepthBuffer(width: number, height: number, planeY = 0) {
  // World -> NDC: ndcX = x / 5, ndcY = -z / 5, ndcZ = (10 - y) / 20
  // Column-major 4x4:
  const viewProj = new Float32Array([
    0.2, 0,    0,     0,
    0,   0,   -0.05,  0,
    0,  -0.2,  0,     0,
    0,   0,    0.5,   1
  ]);
  // Inverse: x = 5 * ndcX, y = 10 - 20 * ndcZ, z = -5 * ndcY
  const invViewProj = new Float32Array([
    5,  0,  0, 0,
    0,  0, -5, 0,
    0, -20, 0, 0,
    0,  10, 0, 1
  ]);
  const linearDepth = new Float32Array(width * height);
  // Camera at (0, 10, 0) looking straight down (0, -1, 0): plane y = planeY sits at constant depth = 10 - planeY
  linearDepth.fill(10 - planeY);
  return {
    kind: "depth-texture" as const,
    width,
    height,
    linearDepth,
    viewProj,
    invViewProj,
    cameraPos: [0, 10, 0] as const,
    cameraForward: [0, -1, 0] as const
  };
}

describe("WP-11: Signature VFX, Audio-Reactive, 244 Pixel VFX, NPR Looks, Optical Film Post & GPU Slug/MSDF Text", () => {
  /* ----------------------------------------------------------------------- */
  /* 1. GpuComputeParticles                                                  */
  /* ----------------------------------------------------------------------- */
  describe("1. GpuComputeParticles", () => {
    it("supports all 4 presets with deterministic seeding & curl-noise turbulence", () => {
      for (const preset of GPU_PARTICLE_PRESET_NAMES) {
        const a = new GpuComputeParticleSystem({ preset, count: 64, seed: 424242 });
        const b = new GpuComputeParticleSystem({ preset, count: 64, seed: 424242 });
        a.step(1 / 60);
        b.step(1 / 60);
        expect(Array.from(a.storageBuffer)).toEqual(Array.from(b.storageBuffer));

        const packed = a.packInstanceBuffer();
        expect(packed.instanceCount).toBe(64);
      }
      const curl = sampleParticleCurlNoise(1.25, 2.5, -0.75);
      expect(Math.hypot(curl[0], curl[1], curl[2])).toBeGreaterThan(0);
    });

    it("reflects particle velocity with bounce & tangential friction against scene depth-buffer geometry", () => {
      const depthBuf = createTopDownOrthoDepthBuffer(32, 32, 0);
      // Particle dropping onto y=0 with vx=4.0, vy=-10.0, vz=0
      const res = resolveDepthBufferCollision(
        0.5, -0.05, 0.25,
        0.5,  0.15, 0.25,
        4.0, -10.0, 0.0,
        0.6, 0.25, 0.8,
        depthBuf
      );
      expect(res.collided).toBe(true);
      expect(res.ny).toBeGreaterThan(0.95);
      expect(res.vy).toBeCloseTo(6.0, 1); // -(-10) * 0.6
      expect(res.vx).toBeCloseTo(3.0, 1); // 4.0 * (1 - 0.25)

      // Full system stepping onto depth buffer + bounce sub-emitter firing
      const sys = new GpuComputeParticleSystem({
        preset: "sparks",
        count: 16,
        curlNoise: 0,
        drag: 0,
        gravity: [0, -10, 0],
        depthCollision: { bounce: 0.7, friction: 0.2, thickness: 1.0 },
        subEmitters: { enabled: true, onBounce: true, spawnCount: 2 },
        looping: false
      });
      sys.setParticleState(0, [0, 0.05, 0], [5, -6, 0], 3.0, 0.08);
      const stats = sys.step(0.02, depthBuf);
      expect(stats.bounceCount).toBeGreaterThanOrEqual(1);
      expect(stats.subEmittedCount).toBeGreaterThanOrEqual(2);
      const p0 = sys.getParticleState(0);
      expect(p0.bounced).toBe(true);
      expect(p0.velocity[1]).toBeGreaterThan(0);
    });

    it("enforces RangeError guards on invalid particle parameters", () => {
      expect(() => new GpuComputeParticleSystem({ count: 0 })).toThrow(RangeError);
      expect(() => new GpuComputeParticleSystem({ count: 1.5 })).toThrow(RangeError);
      expect(() => new GpuComputeParticleSystem({ preset: "invalid" as never })).toThrow(RangeError);
      expect(() => new GpuComputeParticleSystem({ softDepthFade: -1 })).toThrow(RangeError);
      expect(() => new GpuComputeParticleSystem({ depthCollision: { bounce: -0.1 } })).toThrow(RangeError);
      expect(() => new GpuComputeParticleSystem({ depthCollision: { friction: 1.5 } })).toThrow(RangeError);
      const sys = new GpuComputeParticleSystem({ count: 8 });
      expect(() => sys.step(-0.01)).toThrow(RangeError);
      expect(() => sys.getParticleState(99)).toThrow(RangeError);
    });
  });

  /* ----------------------------------------------------------------------- */
  /* 2. EnergyCombatVfx                                                      */
  /* ----------------------------------------------------------------------- */
  describe("2. EnergyCombatVfx", () => {
    it("manages ForceFieldEffect .hit() expanding ripple ring queue & pattern variants", () => {
      const ff = new ForceFieldEffect({
        radius: 3.0,
        pattern: "hex",
        depthIntersect: true,
        rippleSpeed: 4.0,
        rippleDuration: 0.5
      });

      const h1 = ff.hit([1, 0.5, 0], 1.2);
      expect(h1.radius).toBe(0);
      expect(ff.getActiveHits().length).toBe(1);

      ff.update(0.25);
      const mid = ff.getActiveHits()[0]!;
      expect(mid.radius).toBeCloseTo(1.0, 5);
      expect(mid.age).toBeCloseTo(0.25, 5);

      const uniforms = ff.getUniforms();
      expect((uniforms.u_hitOrigin0!.value as number[])[3]).toBeCloseTo(1.0, 5);
      expect((uniforms.u_hitParam0!.value as number[])[3]).toBe(1);

      // Enqueue > FORCE_FIELD_MAX_HITS hits -> ring buffer caps cleanly at 8
      for (let i = 0; i < FORCE_FIELD_MAX_HITS + 4; i++) {
        ff.hit([i * 0.2, 0, 0], 1.0);
      }
      expect(ff.getActiveHits().length).toBe(FORCE_FIELD_MAX_HITS);

      // Advance past rippleDuration -> all ripples expire cleanly
      ff.update(0.6);
      expect(ff.getActiveHits().length).toBe(0);

      for (const pattern of ["hex", "grid", "plasma"] as const) {
        const spec = createForceFieldShaderSpec({ pattern });
        expect(spec.metadata.pattern).toBe(pattern);
      }
    });

    it("evaluates Dissolve (noise/vertical/sphere), BlueprintWireframe, VolumetricLaser & ShockwaveEffect", () => {
      // Dissolve
      for (const mode of ["noise", "vertical", "sphere"] as const) {
        const dSpec = createDissolveMaterialSpec({ progress: 0.5, mode, edgeWidth: 0.1, emberIntensity: 5 });
        expect(dSpec.mode).toBe(mode);
      }
      const vertDissolve = createDissolveMaterialSpec({ progress: 0.5, mode: "vertical", verticalRange: [0, 2] });
      expect(evaluateDissolveMask([0, 0.05, 0], vertDissolve).discarded).toBe(true);
      expect(evaluateDissolveMask([0, 1.95, 0], vertDissolve).discarded).toBe(false);

      // Blueprint wireframe barycentric attributes
      const bp = createBlueprintWireframeSpec({ thickness: 1.5, dash: true, glow: 2.0 });
      expect(bp.dash).toBe(true);
      const attrs = buildBarycentricWireframeAttributes([0, 0, 0, 1, 0, 0, 0, 1, 0]);
      expect(attrs.triangleCount).toBe(1);
      expect(Array.from(attrs.barycentric)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);

      // Volumetric laser beam + hit sparks
      const laser = new VolumetricLaserEffect({
        from: [0, 1, 0],
        direction: [0, 0, 10],
        maxRange: 25,
        hitSparks: true
      });
      laser.setRay([0, 1, 0], [0, 0, 1], 12);
      expect(laser.length).toBe(12);
      expect(laser.hasHit).toBe(true);
      expect(laser.endpoint).toEqual([0, 1, 12]);
      const sparks = laser.update(0.016);
      expect(sparks.length).toBeGreaterThan(0);

      // Shockwave ring
      const sw = new ShockwaveEffect({ origin: [0, 0, 0], maxRadius: 8, distortion: 0.5, duration: 0.5 });
      expect(sw.isActive()).toBe(true);
      sw.update(0.25);
      expect(sw.getCurrentRadius()).toBeGreaterThan(5);
      expect(sw.getCurrentDistortion()).toBeCloseTo(0.25, 5);
      sw.update(0.3);
      expect(sw.isActive()).toBe(false);
    });

    it("throws RangeError for invalid EnergyCombatVfx arguments", () => {
      expect(() => new ForceFieldEffect({ pattern: "triangles" as never })).toThrow(RangeError);
      expect(() => new ForceFieldEffect({ radius: 0 })).toThrow(RangeError);
      expect(() => new ForceFieldEffect().hit([NaN, 0, 0], 1)).toThrow(RangeError);
      expect(() => createDissolveMaterialSpec({ progress: 1.5 })).toThrow(RangeError);
      expect(() => createDissolveMaterialSpec({ progress: 0.5, mode: "radial" as never })).toThrow(RangeError);
      expect(() => createBlueprintWireframeSpec({ thickness: 0 })).toThrow(RangeError);
      expect(() => new VolumetricLaserEffect({ from: [0, 0, 0], direction: [0, 0, 0] })).toThrow(RangeError);
      expect(() => new ShockwaveEffect({ origin: [0, 0, 0], duration: 0 })).toThrow(RangeError);
    });
  });

  /* ----------------------------------------------------------------------- */
  /* 3. AudioReactiveDriver                                                  */
  /* ----------------------------------------------------------------------- */
  describe("3. AudioReactiveDriver", () => {
    it("detects beat onsets and locks BPM on a synthetic 132 BPM kick-pulse track", () => {
      const callbackBeats: AudioReactiveDriverMod.AudioBeatEvent[] = [];
      const analyzer = new AudioReactiveAnalyzer({
        source: "offline",
        bands: AUDIO_BAND_NAMES,
        fftSize: 1024,
        sampleRate: 44100,
        beatThreshold: 1.45,
        minBeatIntervalMs: 250,
        onBeat: (ev) => callbackBeats.push(ev)
      });

      const pcm = generateSyntheticBeatPcm({ bpm: 132, sampleRate: 44100, durationSec: 4.5 });
      const result = analyzer.analyzePcmTrack(pcm, 512);

      // 4.5s at 132 BPM (~2.2 beats/s, offset 0.15s) => ~8-10 onsets
      expect(result.beats.length).toBeGreaterThanOrEqual(7);
      expect(callbackBeats.length).toBe(result.beats.length);
      expect(result.estimatedBpm).toBeGreaterThanOrEqual(127);
      expect(result.estimatedBpm).toBeLessThanOrEqual(137);

      const frame = result.lastFrame!;
      expect(frame.binCount).toBe(512);
      expect(frame.textureDataU8.length).toBe(512 * 4);
      expect(frame.textureDataF32.length).toBe(512 * 4);
      expect(frame.uniformData.length).toBe(8);
      expect(frame.textureDataU8.some((v) => v > 0)).toBe(true);
      expect(frame.textureDataF32.some((v) => v > 0)).toBe(true);
      expect(frame.bands.sub + frame.bands.bass).toBeGreaterThan(0);
    });

    it("supports live AnalyserNode attachment and enforces RangeError guards", () => {
      const mockAnalyser = {
        fftSize: 256,
        frequencyBinCount: 128,
        context: { sampleRate: 48000 },
        getByteFrequencyData(arr: Uint8Array) {
          arr.fill(180);
        },
        getFloatTimeDomainData(arr: Float32Array) {
          for (let i = 0; i < arr.length; i++) arr[i] = Math.sin(i * 0.1) * 0.5;
        }
      };
      const analyzer = new AudioReactiveAnalyzer({ source: mockAnalyser, bands: ["bass", "high"] });
      const frame = analyzer.updateFromAnalyser(0.1);
      expect(frame.rms).toBeGreaterThan(0.2);
      expect(frame.bands.bass).toBeGreaterThan(0.1);
      expect(frame.bands.sub).toBe(0); // not enabled in active bands

      expect(() => new AudioReactiveAnalyzer({ fftSize: 300 })).toThrow(RangeError);
      expect(() => new AudioReactiveAnalyzer({ beatThreshold: 0.5 })).toThrow(RangeError);
      expect(() => new AudioReactiveAnalyzer({ bands: [] })).toThrow(RangeError);
      expect(() => new AudioReactiveAnalyzer({ bands: ["ultra" as never] })).toThrow(RangeError);
      expect(() => generateSyntheticBeatPcm({ bpm: 999 })).toThrow(RangeError);
    });
  });

  /* ----------------------------------------------------------------------- */
  /* 4. PixelVfxCatalog                                                      */
  /* ----------------------------------------------------------------------- */
  describe("4. PixelVfxCatalog (244 Presets + glsl-studies Baker)", () => {
    it("contains exactly 244 unique procedural presets across all 11 families", () => {
      expect(PIXEL_VFX_PRESET_COUNT).toBe(244);
      expect(PIXEL_VFX_PRESETS.length).toBe(244);
      expect(PIXEL_VFX_PRESET_MAP.size).toBe(244);
      expect(PIXEL_VFX_FAMILIES.length).toBe(11);

      let sum = 0;
      for (const family of PIXEL_VFX_FAMILIES) {
        const items = listPixelVfxPresetsByFamily(family);
        expect(items.length).toBeGreaterThanOrEqual(21);
        sum += items.length;
      }
      expect(sum).toBe(244);
    });

    it("renders deterministic non-empty RGBA frames for every family & bakes 41 glsl-studies flipbooks", () => {
      for (const family of PIXEL_VFX_FAMILIES) {
        const preset = listPixelVfxPresetsByFamily(family)[0]!;
        const frameA = renderPixelVfxFrame(preset, Math.floor(preset.frames / 2));
        const frameB = renderPixelVfxFrame(preset.id, Math.floor(preset.frames / 2));
        expect(frameA.width).toBe(32);
        expect(frameA.height).toBe(32);
        expect(frameA.data.length).toBe(32 * 32 * 4);
        expect(frameA.nonEmptyPixels).toBeGreaterThan(20);
        expect(Array.from(frameA.data)).toEqual(Array.from(frameB.data));
      }

      const scaled = renderPixelVfxFrame("explosion-fireball", 3, { palette: "cyber", size: 16, scale: 2 });
      expect(scaled.width).toBe(32);
      expect(scaled.height).toBe(32);
      expect(scaled.palette).toBe("cyber");

      const flipbook = renderPixelVfxFlipbook("slash-crescent-arc", { size: 16, fps: 24 });
      expect(flipbook.frameCount).toBe(getPixelVfxPreset("slash-crescent-arc").frames);
      expect(flipbook.uvRects.length).toBe(flipbook.frameCount);
      expect(flipbook.data.length).toBe(flipbook.width * flipbook.height * 4);

      expect(GLSL_STUDIES_COUNT).toBe(41);
      expect(GLSL_STUDIES_CATALOG.length).toBe(41);
      const bakedStudy = bakeGlslStudyFlipbookSheet(GLSL_STUDIES_CATALOG[0]!.id, { size: 16 });
      expect(bakedStudy.studyIndex).toBe(1);
      expect(bakedStudy.frameCount).toBe(16);
      expect(bakedStudy.columns).toBe(4);
      expect(bakedStudy.rows).toBe(4);
      expect(bakedStudy.data.some((v) => v > 0)).toBe(true);
    });

    it("throws RangeError for unknown presets, studies, palettes, or invalid frame parameters", () => {
      expect(() => getPixelVfxPreset("does-not-exist")).toThrow(RangeError);
      expect(() => renderPixelVfxFrame("explosion-fireball", -1)).toThrow(RangeError);
      expect(() => renderPixelVfxFrame("explosion-fireball", 0, { palette: "neon-invalid" })).toThrow(RangeError);
      expect(() => renderPixelVfxFrame("explosion-fireball", 0, { size: 4 })).toThrow(RangeError);
      expect(() => bakeGlslStudyFlipbookSheet("study-999")).toThrow(RangeError);
    });
  });

  /* ----------------------------------------------------------------------- */
  /* 5. NprStylizedLooks                                                     */
  /* ----------------------------------------------------------------------- */
  describe("5. NprStylizedLooks (All 7 Presets incl. Oil Impasto + PixelArt3D + CRT)", () => {
    it("provides all 7 NPR look presets including world-pinned oil-impasto-strokes", () => {
      expect(NPR_LOOK_PRESET_IDS).toEqual([
        "moebius-ink",
        "engraving-hatch",
        "comic-halftone",
        "sumi-e-wash",
        "anime-cel",
        "oil-impasto-strokes",
        "ps1-retro"
      ]);

      for (const id of NPR_LOOK_PRESET_IDS) {
        const preset = getNprLookPreset(id);
        expect(preset.id).toBe(id);
        expect(preset.shaderBundle.id).toBe(id);
        const uniforms = buildNprLookUniforms(id);
        expect(Object.keys(uniforms).length).toBeGreaterThan(0);
      }

      // Oil impasto world-pinned guarantees: cell anchor depends ONLY on 3D worldPos, never camera
      expect(NPR_LOOK_PRESETS["oil-impasto-strokes"].worldPinned).toBe(true);
      const cell1 = evaluateWorldPinnedCellAnchor([1.32, 0.45, -2.18], 0.24);
      const cell2 = evaluateWorldPinnedCellAnchor([1.32, 0.45, -2.18], 0.24);
      expect(cell1).toEqual(cell2);

      // 3D world-pinned brushstroke splat field orthogonal curvature/light tangent basis
      const splats = generateOilImpastoSplatField(
        new Float32Array([0, 0, 0, 1, 0.5, -0.5]),
        new Float32Array([0, 1, 0, 0, 0, 1]),
        new Float32Array([0.8, 0.3, 0.2, 0.2, 0.5, 0.9]),
        { strokeLength: 0.2, aspectRatio: 3.0 }
      );
      expect(splats.count).toBe(2);
      // Verify tangent orthogonal to normal for every splat
      for (let i = 0; i < splats.count; i++) {
        const dotTN =
          splats.tangents[i * 3]! * splats.normals[i * 3]! +
          splats.tangents[i * 3 + 1]! * splats.normals[i * 3 + 1]! +
          splats.tangents[i * 3 + 2]! * splats.normals[i * 3 + 2]!;
        expect(Math.abs(dotTN)).toBeLessThan(1e-5);
      }

      // Anime inverted-hull & PS1 vertex-snap companion materials present
      expect(NPR_LOOK_PRESETS["anime-cel"].companionMaterial).toBe(ANIME_INVERTED_HULL_SHADERS);
      expect(ANIME_INVERTED_HULL_SHADERS.side).toBe("back");
      expect(NPR_LOOK_PRESETS["ps1-retro"].companionMaterial).toBe(PS1_VERTEX_SNAP_SHADERS);
    });

    it("configures pixelArt3D (far-side crease outlines + unlinedLayer) and crtMonitor (grille/slot/shadow)", () => {
      const pxPass = createPixelArt3DPass({
        height: 180,
        palette: 16,
        farSideOutlines: true,
        unlinedLayer: "ui-vfx"
      });
      expect(pxPass.options.height).toBe(180);
      expect(pxPass.options.palette).toBe(16);
      expect(pxPass.options.farSideOutlines).toBe(true);
      expect(pxPass.options.unlinedLayer).toBe("ui-vfx");
      expect((pxPass.uniforms.u_paGrid as number[])[3]).toBe(1);

      for (const mask of ["grille", "slot", "shadow"] as const) {
        const crt = createCrtMonitorPass({
          curvature: 0.22,
          scanlines: 0.5,
          phosphorMask: mask,
          vhsChroma: 0.3
        });
        expect(crt.options.phosphorMask).toBe(mask);
        const expectedCode = mask === "grille" ? 0 : mask === "slot" ? 1 : 2;
        expect((crt.uniforms.u_crtParams0 as number[])[2]).toBe(expectedCode);
      }
    });

    it("throws RangeError for invalid NPR presets & options", () => {
      expect(() => getNprLookPreset("watercolor-fake" as never)).toThrow(RangeError);
      expect(() => getNprShaderBundle("unknown" as never)).toThrow(RangeError);
      expect(() => createPixelArt3DPass({ height: 10 })).toThrow(RangeError);
      expect(() => createPixelArt3DPass({ unlinedLayer: "   " })).toThrow(RangeError);
      expect(() => createCrtMonitorPass({ phosphorMask: "pentile" as never })).toThrow(RangeError);
      expect(() => createCrtMonitorPass({ curvature: 5 })).toThrow(RangeError);
    });
  });

  /* ----------------------------------------------------------------------- */
  /* 6. OpticalFilmPost                                                      */
  /* ----------------------------------------------------------------------- */
  describe("6. OpticalFilmPost (BokehDofPass + HalationPass)", () => {
    it("computes physically accurate signed Circle of Confusion & Bokeh uniforms", () => {
      const dof = createBokehDofPass({
        focusDistance: 5.0,
        fStop: 2.0,
        blades: 6,
        anamorphic: 2.0,
        chromaticDispersion: 0.25,
        maxBlurPx: 20
      });

      // Exact zero CoC at focus plane; opposite signs near vs far
      expect(dof.evaluateCoC(5.0)).toBeCloseTo(0, 6);
      const nearCoC = dof.evaluateCoC(2.5);
      const farCoC = dof.evaluateCoC(15.0);
      expect(nearCoC).toBeLessThan(0);
      expect(farCoC).toBeGreaterThan(0);
      expect(Math.abs(nearCoC)).toBeLessThanOrEqual(20);
      expect(Math.abs(farCoC)).toBeLessThanOrEqual(20);

      // Lower fStop -> wider aperture -> larger CoC magnitude
      const wide = computePhysicalCoC(12.0, { focusDistance: 5.0, fStop: 1.4 });
      const stopped = computePhysicalCoC(12.0, { focusDistance: 5.0, fStop: 8.0 });
      expect(wide).toBeGreaterThan(stopped);

      expect((dof.uniforms.u_bokehParams0 as number[])[3]).toBe(6);
      expect((dof.uniforms.u_bokehParams1 as number[])[0]).toBe(2.0);
      expect((dof.uniforms.u_bokehParams1 as number[])[1]).toBe(0.25);

      dof.update({ focusDistance: 10.0, blades: 9 });
      expect(dof.evaluateCoC(10.0)).toBeCloseTo(0, 6);
      expect(dof.options.blades).toBe(9);
    });

    it("computes red-emulsion film halation emission & uniforms", () => {
      const hal = createHalationPass({ strength: 0.6, threshold: 1.0, radius: 16 });
      // Dark/midtone pixel below threshold-knee produces zero halation
      expect(hal.evaluateHalationEmission([0.2, 0.2, 0.2])).toEqual([0, 0, 0]);
      // Bright neutral HDR highlight produces strong red-dominant photochemical halation
      const emit = hal.evaluateHalationEmission([3.0, 3.0, 3.0]);
      expect(emit[0]).toBeGreaterThan(emit[1]);
      expect(emit[1]).toBeGreaterThan(emit[2]);
      expect(emit[0]).toBeGreaterThan(0.2);

      expect((hal.uniforms.u_halParams as number[])[0]).toBeCloseTo(0.6, 5);
      expect((hal.uniforms.u_halParams as number[])[2]).toBe(16);
    });

    it("throws RangeError on invalid BokehDof / Halation options", () => {
      expect(() => new BokehDofPass({ focusDistance: 0 })).toThrow(RangeError);
      expect(() => new BokehDofPass({ focusDistance: 5, blades: 2 })).toThrow(RangeError);
      expect(() => new BokehDofPass({ focusDistance: 5, blades: 6.5 })).toThrow(RangeError);
      expect(() => new BokehDofPass({ focusDistance: 5, fStop: -1 })).toThrow(RangeError);
      expect(() => computePhysicalCoC(-2, { focusDistance: 5 })).toThrow(RangeError);
      expect(() => new HalationPass({ threshold: 0 })).toThrow(RangeError);
      expect(() => new HalationPass({ radius: 200 })).toThrow(RangeError);
    });
  });

  /* ----------------------------------------------------------------------- */
  /* 7. GpuSlugMsdfText                                                      */
  /* ----------------------------------------------------------------------- */
  describe("7. GpuSlugMsdfText (1-Draw Analytic Slug + MSDF/SDF + Tabular + CSS Box)", () => {
    it("evaluates analytic Slug quadratic Bezier winding crisply at infinite zoom", () => {
      const zero = getGpuGlyphMetrics("0");
      expect(zero.curves.length).toBeGreaterThanOrEqual(8);

      // Center of '0' is inside the inner hole -> winding == 0 (hollow)
      const cx = zero.advanceEm * 0.5;
      const hole = evaluateSlugWinding(cx, 0.40, zero.curves, 0.01);
      expect(hole.winding).toBe(0);
      expect(hole.coverage).toBeLessThan(0.05);

      // Point on left ring wall of '0' -> solid inside both at 1x and 10,000x zoom
      const wall1x = evaluateSlugWinding(0.09, 0.40, zero.curves, 0.01);
      const wall10000x = evaluateSlugWinding(0.09, 0.40, zero.curves, 0.000001);
      expect(Math.abs(wall1x.winding)).toBe(1);
      expect(wall1x.coverage).toBeGreaterThan(0.9);
      expect(wall10000x.coverage).toBeGreaterThan(0.99);

      // Outside bounding box -> winding == 0
      const outside = evaluateSlugWinding(-0.5, 0.40, zero.curves, 0.01);
      expect(outside.winding).toBe(0);
      expect(outside.coverage).toBe(0);
    });

    it("packs 1-draw-call layouts with strict tabular digit alignment & Unicode support", () => {
      const tabA = buildGpuTextLayout({ content: "1111", backend: "slug", tabular: true, size: 2.0 });
      const tabB = buildGpuTextLayout({ content: "8888", backend: "slug", tabular: true, size: 2.0 });
      const tabC = buildGpuTextLayout({ content: "0947", backend: "slug", tabular: true, size: 2.0 });

      expect(tabA.drawCalls).toBe(1);
      expect(tabA.quadCount).toBe(4);
      expect(tabA.width).toBeCloseTo(4 * TABULAR_DIGIT_ADVANCE_EM * 2.0, 5);
      expect(tabA.width).toBeCloseTo(tabB.width, 6);
      expect(tabA.width).toBeCloseTo(tabC.width, 6);
      for (const g of tabC.glyphs) {
        expect(g.advance).toBeCloseTo(TABULAR_DIGIT_ADVANCE_EM * 2.0, 6);
      }

      // Proportional (tabular: false): '1111' is narrower than '8888'
      const propA = buildGpuTextLayout({ content: "1111", backend: "msdf", tabular: false, size: 2.0 });
      const propB = buildGpuTextLayout({ content: "8888", backend: "sdf", tabular: false, size: 2.0 });
      expect(propA.width).toBeLessThan(propB.width);
      expect(propA.drawCalls).toBe(1);
      expect(propB.drawCalls).toBe(1);

      // Unicode code points + HTML/CSS box layout helper
      const uni = buildGpuTextLayout({ content: "Score +120 × 2 € 日本", backend: "slug" });
      expect(uni.quadCount).toBeGreaterThan(10);
      expect(uni.curveBuffer.length).toBe(uni.totalCurves * 8);

      const boxed = layoutGpuTextInBox("HELLO WORLD 12345", {
        width: 5.0,
        height: 2.0,
        padding: 0.4,
        textAlign: "center",
        verticalAlign: "middle",
        fontSize: 0.8,
        tabular: true,
        overflow: "clip"
      });
      expect(boxed.innerBox.width).toBeCloseTo(4.2, 5);
      expect(boxed.layout.lineCount).toBeGreaterThanOrEqual(2);
      expect(boxed.overflowY).toBe(true);
      expect(boxed.clipped).toBe(true);
    });

    it("throws RangeError on invalid GpuSlugMsdfText arguments", () => {
      expect(() => buildGpuTextLayout({ content: "hi", backend: "bitmap" as never })).toThrow(RangeError);
      expect(() => buildGpuTextLayout({ content: "hi", size: 0 })).toThrow(RangeError);
      expect(() => buildGpuTextLayout({ content: "hi", lineHeight: 0 })).toThrow(RangeError);
      expect(() => layoutGpuTextInBox("hi", { width: 1.0, padding: 0.6 })).toThrow(RangeError);
    });
  });

  /* ----------------------------------------------------------------------- */
  /* 8. Dual GLSL ES 3.00 (glslangValidator) & WebGPU WGSL Validation        */
  /* ----------------------------------------------------------------------- */
  describe("8. Dual GLSL ES 3.00 + WGSL Shader Compilation & Structural Validity", () => {
    it("compiles all GLSL ES 3.00 vertex & fragment shaders via glslangValidator and validates all WGSL stages", () => {
      // 1. GpuComputeParticles
      validateGlslStage(GPU_PARTICLES_RENDER_STANDALONE_VERTEX_GLSL, "vert", "gpu-particles");
      validateGlslStage(GPU_PARTICLES_RENDER_STANDALONE_FRAGMENT_GLSL, "frag", "gpu-particles");
      assertValidWgslStage(GPU_PARTICLES_COMPUTE_WGSL, "compute", "gpu-particles-compute");
      assertValidWgslStage(GPU_PARTICLES_RENDER_WGSL, "render-combined", "gpu-particles-render");

      // 2. EnergyCombatVfx (all 5 effects)
      const energySpecs = [
        createForceFieldShaderSpec({ pattern: "hex" }),
        createDissolveMaterialSpec({ progress: 0.4, mode: "noise" }),
        createBlueprintWireframeSpec({ dash: true }),
        new VolumetricLaserEffect({ from: [0, 0, 0], direction: [0, 0, 1] }).toShaderSpec(),
        new ShockwaveEffect({ origin: [0, 0, 0] }).toShaderSpec()
      ];
      for (const spec of energySpecs) {
        validateGlslStage(spec.standaloneGlsl.vertex, "vert", spec.id);
        validateGlslStage(spec.standaloneGlsl.fragment, "frag", spec.id);
        assertValidWgslStage(spec.wgsl.vertex, "material-vertex", `${spec.id}-wgsl-vert`);
        assertValidWgslStage(spec.wgsl.fragment, "material-fragment", `${spec.id}-wgsl-frag`);
      }

      // 3. NprStylizedLooks (all 9 post shaders + 2 companion material shaders)
      for (const [id, bundle] of Object.entries(NPR_SHADER_BUNDLES)) {
        validateGlslStage(bundle.glsl, "frag", `npr-${id}`);
        assertValidWgslStage(bundle.wgsl, "post-fragment", `npr-${id}-wgsl`);
      }
      for (const companion of [ANIME_INVERTED_HULL_SHADERS, PS1_VERTEX_SNAP_SHADERS]) {
        validateGlslStage(companion.standaloneGlsl.vertex, "vert", companion.id);
        validateGlslStage(companion.standaloneGlsl.fragment, "frag", companion.id);
        assertValidWgslStage(companion.wgsl.vertex, "material-vertex", `${companion.id}-wgsl-vert`);
        assertValidWgslStage(companion.wgsl.fragment, "material-fragment", `${companion.id}-wgsl-frag`);
      }

      // 4. OpticalFilmPost (Tiled CoC + Bokeh DoF + Halation)
      validateGlslStage(BOKEH_TILE_COC_GLSL, "frag", "bokeh-tile-coc");
      validateGlslStage(BOKEH_DOF_GLSL, "frag", "bokeh-dof");
      validateGlslStage(HALATION_GLSL, "frag", "film-halation");
      assertValidWgslStage(BOKEH_TILE_COC_WGSL, "post-fragment", "bokeh-tile-coc-wgsl");
      assertValidWgslStage(BOKEH_DOF_WGSL, "post-fragment", "bokeh-dof-wgsl");
      assertValidWgslStage(HALATION_WGSL, "post-fragment", "film-halation-wgsl");

      // 5. GpuSlugMsdfText (Slug + MSDF/SDF)
      validateGlslStage(GPU_SLUG_TEXT_STANDALONE_VERTEX_GLSL, "vert", "gpu-slug-text");
      validateGlslStage(GPU_SLUG_TEXT_STANDALONE_FRAGMENT_GLSL, "frag", "gpu-slug-text");
      validateGlslStage(GPU_MSDF_TEXT_STANDALONE_VERTEX_GLSL, "vert", "gpu-msdf-text");
      validateGlslStage(GPU_MSDF_TEXT_STANDALONE_FRAGMENT_GLSL, "frag", "gpu-msdf-text");
      assertValidWgslStage(GPU_SLUG_TEXT_VERTEX_WGSL, "material-vertex", "gpu-slug-text-wgsl-vert");
      assertValidWgslStage(GPU_SLUG_TEXT_FRAGMENT_WGSL, "material-fragment", "gpu-slug-text-wgsl-frag");
      assertValidWgslStage(GPU_MSDF_TEXT_VERTEX_WGSL, "material-vertex", "gpu-msdf-text-wgsl-vert");
      assertValidWgslStage(GPU_MSDF_TEXT_FRAGMENT_WGSL, "material-fragment", "gpu-msdf-text-wgsl-frag");
    }, 20_000);
  });

  /* ----------------------------------------------------------------------- */
  /* 9. Package 10 Public Builders (`vfxNprTextPack.ts`)                     */
  /* ----------------------------------------------------------------------- */
  describe("9. vfxNprTextPack public builders (all 14 Package 10 APIs)", () => {
    it("exports strictly unique runtime symbols across all 7 rendering files (zero barrel collisions for WP-18)", () => {
      const modules = [
        ["GpuComputeParticles", GpuComputeParticlesMod],
        ["EnergyCombatVfx", EnergyCombatVfxMod],
        ["AudioReactiveDriver", AudioReactiveDriverMod],
        ["PixelVfxCatalog", PixelVfxCatalogMod],
        ["NprStylizedLooks", NprStylizedLooksMod],
        ["OpticalFilmPost", OpticalFilmPostMod],
        ["GpuSlugMsdfText", GpuSlugMsdfTextMod]
      ] as const;
      const seen = new Map<string, string>();
      for (const [modName, mod] of modules) {
        for (const key of Object.keys(mod)) {
          if (key === "default") continue;
          expect(seen.has(key), `Duplicate export "${key}" between ${seen.get(key)} and ${modName}`).toBe(false);
          seen.set(key, modName);
        }
      }
      expect(seen.size).toBeGreaterThan(50);
    });

    it("constructs all 14 Package 10 builders cleanly with validated specs & passes", () => {
      const pack = VfxNprTextPackMod;

      const particles = pack.effectsGpuParticles({ count: 32, preset: "explosion-debris", depthCollision: { bounce: 0.5, friction: 0.3 } });
      expect(particles.step(1 / 60).aliveCount).toBe(32);

      const audio = pack.effectsAudioReactive({ source: "game-audio", bands: ["sub", "bass", "mid", "high"], beatThreshold: 1.4 });
      expect(audio.analyzer.binCount).toBe(512);

      const shield = pack.materialForceField({ radius: 2.5, pattern: "hex", color: "#22d3ee", depthIntersect: true });
      expect(shield.kind).toBe("custom");
      expect(shield.hit([1, 0, 0], 1.1).strength).toBeCloseTo(1.1, 5);
      expect(shield.update(0.1).length).toBe(1);

      const dissolve = pack.materialDissolve({ progress: 0.35, mode: "sphere", edgeColor: "#ff5500" });
      expect(dissolve.kind).toBe("custom");

      const bp = pack.materialBlueprintWireframe({ lineColor: "#38bdf8", fillColor: "#082f49", dash: true });
      expect(bp.kind).toBe("custom");

      const laser = pack.effectsLaser({ from: [0, 1, 0], direction: [0, 0, 1], color: "#ef4444", hitSparks: true });
      expect(laser.toJSON().kind).toBe("primitive");

      const shock = pack.effectsShockwave({ origin: [0, 0.1, 0], maxRadius: 5, distortion: 0.4, duration: 0.5 });
      expect(shock.toJSON().kind).toBe("primitive");

      const pvfx = pack.effectsPixelVfx("explosion-fireball", { palette: "fire", fps: 18, scale: 1 });
      expect(pvfx.flipbook.frameCount).toBe(12);
      expect(pvfx.renderFrame(2).nonEmptyPixels).toBeGreaterThan(10);

      const oilLook = pack.looksNprPreset("oil-impasto-strokes", { strokeWorldSize: 0.22 });
      expect(oilLook.preset.worldPinned).toBe(true);
      expect(oilLook.postPass.fragment.wgsl).toContain("fs_main");

      const animeLook = pack.looksNprPreset("anime-cel");
      expect(animeLook.companionMaterial?.kind).toBe("custom");

      const px3d = pack.looksPixelArt3D({ height: 240, palette: 32, farSideOutlines: true, unlinedLayer: "hud" });
      expect(px3d.unlinedLayer).toBe("hud");

      const crt = pack.effectsCrtMonitor({ curvature: 0.2, scanlines: 0.45, phosphorMask: "slot", vhsChroma: 0.2 });
      expect(crt.crtOptions.phosphorMask).toBe("slot");

      const dof = pack.effectsBokehDof({ focusDistance: 6, fStop: 1.8, blades: 7, anamorphic: 1.6 });
      expect(dof.evaluateCoC(6)).toBeCloseTo(0, 6);

      const hal = pack.effectsHalation({ strength: 0.5, threshold: 1.0, radius: 12, tint: "#ff3b14" });
      expect(hal.evaluateHalationEmission([2.5, 2.5, 2.5])[0]).toBeGreaterThan(0);

      const txt = pack.textGpu({ content: "0042", backend: "slug", tabular: true, size: 1.5, color: "#ffffff" });
      expect(txt.drawCalls).toBe(1);
      expect(txt.layout.width).toBeCloseTo(txt.reshape("9988").width, 6);
    });
  });
});
