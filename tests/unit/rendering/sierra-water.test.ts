import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  SIERRA_ABSORPTION,
  SIERRA_BEAM_LOSS,
  SIERRA_DIFFUSE_LOSS,
  SIERRA_RETURN_FIT,
  SIERRA_WAVE_PERIODS,
  createSierraBuoyancyProbe,
  createSierraSpectralSlopeAtlas,
  createSierraSurfaceAtlas,
  generateSierraWaveSeeds,
  getCachedSierraSpectralSlopeAtlas,
  getCachedSierraSurfaceAtlas,
  sampleFourPointBuoyancy,
  sierraDispersion,
  sierraWindSpread
} from "../../../packages/rendering/src/world/water/SierraWaterSpectrum";
import {
  MAX_WAKE_RIPPLES,
  MAX_WAKE_TRAILS,
  WaterWakeField
} from "../../../packages/rendering/src/world/water/WaterWakeField";
import { underwaterShaderSources, waterShaderSources } from "../../../packages/rendering/src/world/water/WaterMaterial";
import { reflectShaderSources } from "../../../packages/rendering/src/ShaderReflection";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { VertexFormat } from "../../../packages/rendering/src/VertexFormat";
import type { UniformValue } from "../../../packages/rendering/src/RenderDevice";
import { clearWaterRecords, waterRecordFor, worldWater } from "../../../packages/engine/src/agent-api/world/water";

function channelStats(data: Uint8Array, channel: number): { mean: number; std: number; min: number; max: number } {
  const count = data.length / 4;
  let sum = 0;
  let min = 255;
  let max = 0;
  for (let i = channel; i < data.length; i += 4) {
    const v = data[i]!;
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const mean = sum / count;
  let sq = 0;
  for (let i = channel; i < data.length; i += 4) {
    const d = data[i]! - mean;
    sq += d * d;
  }
  return { mean, std: Math.sqrt(sq / count), min, max };
}

function hasGlslang(): boolean {
  try {
    execFileSync("glslangValidator", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("SierraWaterSpectrum constants, dispersion, wind spread & atlases", () => {
  it("exports measured Sierra optical and wave-band constants", () => {
    expect(SIERRA_WAVE_PERIODS).toEqual([26.4, 5.82]);
    expect(SIERRA_ABSORPTION).toEqual([0.298, 0.058, 0.044]);
    expect(SIERRA_BEAM_LOSS).toBe(0.22);
    expect(SIERRA_DIFFUSE_LOSS).toBe(0.03);
    expect(SIERRA_RETURN_FIT).toEqual([0.47459, 5.8254, 2.6168, 29.6214]);
  });

  it("evaluates gravity-capillary dispersion and directional wind spread", () => {
    expect(sierraDispersion(0)).toBe(0);
    expect(sierraDispersion(1)).toBeCloseTo(Math.sqrt(9.81 + 0.000074), 8);
    // Monotonic increase across gravity and capillary regimes
    expect(sierraDispersion(0.5)).toBeLessThan(sierraDispersion(5));
    expect(sierraDispersion(5)).toBeLessThan(sierraDispersion(100));
    // Downwind > crosswind > upwind near the spectral peak
    const kPeak = (2 * Math.PI) / 4.6;
    expect(sierraWindSpread(1, kPeak, 0)).toBeGreaterThan(sierraWindSpread(0, kPeak, 0));
    expect(sierraWindSpread(1, kPeak, 0)).toBeGreaterThan(sierraWindSpread(-1, kPeak, 0));
    // Shorter waves show bimodal Grainger spread (positive energy off-axis)
    expect(sierraWindSpread(Math.cos(Math.PI / 5), kPeak * 4, 1)).toBeGreaterThan(0.05);
  });

  it("generates deterministic wave seeds normalized to target band RMS slopes", () => {
    const n = 64;
    const a = generateSierraWaveSeeds(n, false);
    const b = generateSierraWaveSeeds(n, false);
    const lake = generateSierraWaveSeeds(n, true);
    expect(a.length).toBe(4 * n * n);
    expect(a).toEqual(b);
    expect(lake).not.toEqual(a);
    // Band 0 & Band 1 both carry non-zero energy
    let energy0 = 0;
    let energy1 = 0;
    for (let i = 0; i < a.length; i += 4) {
      energy0 += a[i]! * a[i]! + a[i + 1]! * a[i + 1]!;
      energy1 += a[i + 2]! * a[i + 2]! + a[i + 3]! * a[i + 3]!;
    }
    expect(energy0).toBeGreaterThan(0);
    expect(energy1).toBeGreaterThan(0);
  });

  it("builds a deterministic, seamlessly periodic 256x256 surface atlas with slopes and Voronoi bubble edges", () => {
    const size = 256;
    const first = createSierraSurfaceAtlas(size);
    const second = createSierraSurfaceAtlas(size);
    expect(first.length).toBe(size * size * 4);
    expect(first).toEqual(second);
    expect(getCachedSierraSurfaceAtlas(size)).toBe(getCachedSierraSurfaceAtlas(size));

    const r = channelStats(first, 0);
    const g = channelStats(first, 1);
    const b = channelStats(first, 2);
    const a = channelStats(first, 3);
    // Centered non-flat RG slopes
    expect(r.mean).toBeGreaterThan(118);
    expect(r.mean).toBeLessThan(138);
    expect(r.std).toBeGreaterThan(8);
    expect(g.mean).toBeGreaterThan(118);
    expect(g.mean).toBeLessThan(138);
    expect(g.std).toBeGreaterThan(8);
    // Multi-octave intensity & Voronoi bubble edge distance
    expect(b.std).toBeGreaterThan(15);
    expect(a.min).toBeLessThan(15);
    expect(a.max).toBeGreaterThan(140);
    expect(a.std).toBeGreaterThan(25);

    // Toroidal wrap continuity: seam differences should match interior adjacent pixel differences
    let seamDiffX = 0;
    let interiorDiffX = 0;
    let seamDiffY = 0;
    let interiorDiffY = 0;
    for (let y = 0; y < size; y += 1) {
      const left = (y * size) * 4;
      const right = (y * size + (size - 1)) * 4;
      const midA = (y * size + 64) * 4;
      const midB = (y * size + 65) * 4;
      seamDiffX += Math.abs(first[left + 3]! - first[right + 3]!);
      interiorDiffX += Math.abs(first[midA + 3]! - first[midB + 3]!);
    }
    for (let x = 0; x < size; x += 1) {
      const top = x * 4;
      const bot = ((size - 1) * size + x) * 4;
      const midA = (64 * size + x) * 4;
      const midB = (65 * size + x) * 4;
      seamDiffY += Math.abs(first[top + 3]! - first[bot + 3]!);
      interiorDiffY += Math.abs(first[midA + 3]! - first[midB + 3]!);
    }
    expect(seamDiffX / size).toBeLessThan((interiorDiffX / size) * 1.6);
    expect(seamDiffY / size).toBeLessThan((interiorDiffY / size) * 1.6);
  });

  it("builds a deterministic 2-band directional spectral slope atlas in RGBA8", () => {
    const size = 128;
    const a = createSierraSpectralSlopeAtlas(size);
    const b = createSierraSpectralSlopeAtlas(size);
    expect(a.length).toBe(size * size * 4);
    expect(a).toEqual(b);
    expect(getCachedSierraSpectralSlopeAtlas(size)).toBe(getCachedSierraSpectralSlopeAtlas(size));

    for (let ch = 0; ch < 4; ch += 1) {
      const stats = channelStats(a, ch);
      expect(stats.mean).toBeGreaterThan(115);
      expect(stats.mean).toBeLessThan(141);
      expect(stats.std).toBeGreaterThan(6);
      expect(stats.min).toBeGreaterThanOrEqual(0);
      expect(stats.max).toBeLessThanOrEqual(255);
    }
  });
});

describe("Sierra CPU buoyancy probe and four-point hull solver", () => {
  it("evaluates finite dynamic surface heights and gradients with zero GPU readback", () => {
    const probe = createSierraBuoyancyProbe(64);
    const slope: [number, number] = [0, 0];
    const h0 = probe(2.5, -3.1, 1.25, slope);
    const h1 = probe(2.5, -3.1, 2.75);
    expect(Number.isFinite(h0)).toBe(true);
    expect(Number.isFinite(h1)).toBe(true);
    expect(h0).not.toBe(h1);
    expect(Number.isFinite(slope[0])).toBe(true);
    expect(Number.isFinite(slope[1])).toBe(true);
    expect(Math.hypot(slope[0], slope[1])).toBeGreaterThan(0);
  });

  it("returns flat equilibrium and accurate pitch/roll/normal on tilted surfaces", () => {
    const flat = sampleFourPointBuoyancy(() => 1.75, 5, -2, 0, 4, 2, 0.4);
    expect(flat.height).toBeCloseTo(1.75, 8);
    expect(flat.pitch).toBeCloseTo(0, 8);
    expect(flat.roll).toBeCloseTo(0, 8);
    expect(flat.normal[0]).toBeCloseTo(0, 8);
    expect(flat.normal[1]).toBeCloseTo(1, 8);
    expect(flat.normal[2]).toBeCloseTo(0, 8);

    // Wave rising along +Z: yaw=0 faces +Z so bow is higher -> positive pitch, zero roll
    const pitched = sampleFourPointBuoyancy((_x, z) => 0.25 * z, 0, 0, 0, 4, 2, 0);
    expect(pitched.height).toBeCloseTo(0, 8);
    expect(pitched.pitch).toBeCloseTo(Math.atan(0.25), 6);
    expect(pitched.roll).toBeCloseTo(0, 8);
    expect(pitched.normal[2]).toBeLessThan(0);
    expect(Math.hypot(...pitched.normal)).toBeCloseTo(1, 6);

    // Wave rising along +X: yaw=0 has starboard at +X -> zero pitch, positive roll
    const rolled = sampleFourPointBuoyancy((x) => 0.2 * x, 0, 0, 0, 4, 2, 0);
    expect(rolled.pitch).toBeCloseTo(0, 8);
    expect(rolled.roll).toBeCloseTo(Math.atan(0.2), 6);
    expect(rolled.normal[0]).toBeLessThan(0);
    expect(Math.hypot(...rolled.normal)).toBeCloseTo(1, 6);
  });
});

describe("WaterWakeField ripple decay and Kelvin V-wake trail packing", () => {
  it("packs ripples with zero-allocation buffer reuse and expires old ripples", () => {
    const field = new WaterWakeField();
    field.addRipple(3, -4, 1.2, 0.35, 10.0);
    const u1 = field.packUniforms(10.5);
    expect(u1.wakeRipples.length).toBe(MAX_WAKE_RIPPLES * 4);
    expect(u1.wakeTrails.length).toBe(MAX_WAKE_TRAILS * 4);
    expect(u1.wakeMeta.length).toBe(MAX_WAKE_TRAILS * 4);
    expect(u1.wakeRipples[0]).toBe(3);
    expect(u1.wakeRipples[1]).toBe(-4);
    expect(u1.wakeRipples[2]).toBe(10.0);
    expect(u1.wakeRipples[3]).toBeCloseTo(1.2, 5);
    expect(field.activeRippleCount).toBe(1);

    // Same pre-allocated buffers returned on subsequent packs
    const u2 = field.packUniforms(16.0);
    expect(u2.wakeRipples).toBe(u1.wakeRipples);
    expect(u2.wakeTrails).toBe(u1.wakeTrails);
    expect(u2.wakeMeta).toBe(u1.wakeMeta);
    // Ripple expired after > 4.5 s
    expect(u2.wakeRipples[3]).toBe(0);
    expect(field.activeRippleCount).toBe(0);
  });

  it("tracks moving hulls, sheds stationary Kelvin V-wake trail segments, and fades after clearWake", () => {
    const field = new WaterWakeField();
    field.setWake("boat-1", 0, 0, 0, 1, 6, 1.8, 1.0);
    field.setWake("boat-1", 0, 2.0, 0, 1, 6, 1.8, 1.3);
    field.setWake("boat-1", 0.5, 4.0, 0.25, 0.97, 6, 1.8, 1.6);
    const packed = field.packUniforms(1.6);
    expect(field.activeTrailCount).toBeGreaterThanOrEqual(3);

    // Verify at least one packed trail has positive speed, beam, and active weight
    let activeCount = 0;
    for (let i = 0; i < MAX_WAKE_TRAILS; i += 1) {
      if (packed.wakeMeta[i * 4 + 3]! > 0) {
        activeCount += 1;
        expect(packed.wakeMeta[i * 4]).toBeGreaterThan(0);
        expect(packed.wakeMeta[i * 4 + 1]).toBeCloseTo(1.8, 5);
      }
    }
    expect(activeCount).toBeGreaterThanOrEqual(3);

    field.clearWake("boat-1");
    const faded = field.packUniforms(9.0);
    let remaining = 0;
    for (let i = 0; i < MAX_WAKE_TRAILS; i += 1) {
      if (faded.wakeMeta[i * 4 + 3]! > 0) remaining += 1;
    }
    expect(remaining).toBe(0);
  });
});

describe("Sierra GLSL + WGSL water shaders & portable bindings", () => {
  const variants = {
    "surface (scene=true, planar=false)": waterShaderSources({ hasScene: true, planar: false }),
    "surface (scene=true, planar=true)": waterShaderSources({ hasScene: true, planar: true }),
    "surface (scene=false, planar=false)": waterShaderSources({ hasScene: false, planar: false }),
    underwater: underwaterShaderSources()
  };

  it.each(Object.entries(variants))("%s: computes footprint derivatives BEFORE discard in both GLSL and WGSL", (_name, src) => {
    const glslFrag = src.fragment;
    const wgslFrag = src.webgpu!.fragment;

    const glslDiscard = glslFrag.indexOf("if (v_shore < 0.0) discard;");
    expect(glslDiscard).toBeGreaterThan(0);
    expect(glslFrag.indexOf("dFdx(v_xz)")).toBeGreaterThan(0);
    expect(glslFrag.indexOf("dFdx(v_xz)")).toBeLessThan(glslDiscard);
    expect(glslFrag.indexOf("dFdy(v_xz)")).toBeLessThan(glslDiscard);

    const wgslDiscard = wgslFrag.indexOf("if (in.shore < 0.0) { discard; }");
    expect(wgslDiscard).toBeGreaterThan(0);
    expect(wgslFrag.indexOf("dpdx(in.xz)")).toBeGreaterThan(0);
    expect(wgslFrag.indexOf("dpdx(in.xz)")).toBeLessThan(wgslDiscard);
    expect(wgslFrag.indexOf("dpdy(in.xz)")).toBeLessThan(wgslDiscard);
  });

  it.each(Object.entries(variants))("%s: declares Sierra & wake uniforms in portableBindings, GLSL, and WGSL", (_name, src) => {
    const bindings = src.portableBindings ?? [];
    const byName = new Map(bindings.map((b) => [b.name, b]));
    expect(byName.get("u_sierraParams")).toEqual({ name: "u_sierraParams", kind: "vec4" });
    expect(byName.get("u_sunGlint")).toEqual({ name: "u_sunGlint", kind: "float" });
    expect(byName.get("u_wakeRipples")).toEqual({ name: "u_wakeRipples", kind: "vec4", arrayLength: 16 });
    expect(byName.get("u_wakeTrails")).toEqual({ name: "u_wakeTrails", kind: "vec4", arrayLength: 16 });
    expect(byName.get("u_wakeMeta")).toEqual({ name: "u_wakeMeta", kind: "vec4", arrayLength: 16 });

    const glslUniforms = reflectShaderSources(src).uniforms;
    for (const u of ["u_sierraParams", "u_sunGlint", "u_wakeRipples", "u_wakeTrails", "u_wakeMeta"]) {
      expect(glslUniforms.has(u)).toBe(true);
    }

    const wgsl = src.webgpu!.fragment;
    expect(wgsl).toContain("aura.u_sierraParams");
    expect(wgsl).toContain("aura.u_wakeRipples");
    expect(wgsl).toContain("aura.u_wakeTrails");
    expect(wgsl).toContain("aura.u_wakeMeta");
  });

  it.runIf(hasGlslang())("compiles every GLSL ES 3.00 stage cleanly with glslangValidator", () => {
    const dir = mkdtempSync(join(tmpdir(), "a3d-sierra-water-"));
    const failures: string[] = [];
    for (const [name, src] of Object.entries(variants)) {
      for (const [stage, code] of [["vert", src.vertex], ["frag", src.fragment]] as const) {
        const file = join(dir, `${name.replace(/[^a-z]+/g, "-")}.${stage}`);
        writeFileSync(file, code);
        try {
          execFileSync("glslangValidator", [file], { stdio: "pipe" });
        } catch (error) {
          failures.push(`${name} ${stage}: ${String((error as { stdout?: Buffer }).stdout ?? error).slice(0, 400)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("builds and draws on WebGPUDevice with Sierra + wake portable uniforms", async () => {
    const native = {
      queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
      createBuffer: ({ size }: { readonly size: number }) => ({ size, destroy() {} }),
      createTexture: () => ({ createView: () => ({}), destroy() {} }),
      createSampler: () => ({}),
      createShaderModule: (descriptor: { readonly code: string }) => ({ descriptor }),
      createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createBindGroup: () => ({}),
      createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}),
      createCommandEncoder: () => ({
        beginRenderPass: () => ({
          setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {},
          draw() {}, drawIndexed() {}, end() {}
        }),
        finish: () => ({})
      }),
      destroy() {}
    };
    const device = await WebGPUDevice.create({
      adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike },
      device: native as unknown as WebGPUDeviceLike
    });
    const format = new VertexFormat([
      { semantic: "position", components: 3, offset: 0, shaderName: "a_position" },
      { semantic: "uv", components: 1, offset: 12, shaderName: "a_shore" }
    ]);
    try {
      const sources = variants["surface (scene=true, planar=false)"];
      const shader = device.createShaderProgram(sources);
      const tex = new Texture({ width: 4, height: 4, colorSpace: "linear", data: new Uint8Array(64) });
      const vb = device.createBuffer("vertex", 16 * 3);
      const target = device.createRenderTarget({ width: 4, height: 4, depth: true });
      const wake = new WaterWakeField();
      wake.addRipple(1, 2, 1.0, 0.35, 1.0);
      wake.setWake("skiff", 0, 0, 0, 1, 5, 1.5, 1.0);
      const packed = wake.packUniforms(1.2);
      const uniforms = new Map<string, UniformValue>();
      for (const b of sources.portableBindings ?? []) {
        if (b.kind === "texture2d") uniforms.set(b.name, new TextureBinding({ name: b.name, texture: tex }));
        else if (b.name === "u_sierraParams") uniforms.set(b.name, new Float32Array([1.0, 0.08, 1.0, 1.0]));
        else if (b.name === "u_wakeRipples") uniforms.set(b.name, packed.wakeRipples);
        else if (b.name === "u_wakeTrails") uniforms.set(b.name, packed.wakeTrails);
        else if (b.name === "u_wakeMeta") uniforms.set(b.name, packed.wakeMeta);
        else if (b.kind === "mat4") uniforms.set(b.name, new Float32Array(16));
        else if (b.kind === "vec4") uniforms.set(b.name, new Float32Array(4 * (b.arrayLength ?? 1)));
        else if (b.kind === "vec3") uniforms.set(b.name, new Float32Array(3));
        else if (b.kind === "vec2") uniforms.set(b.name, new Float32Array(2));
        else uniforms.set(b.name, 1.0);
      }
      device.beginFrame(4, 4);
      device.setRenderTarget(target);
      expect(() => device.draw({
        label: "sierra-water-webgpu-test",
        topology: "triangles",
        vertexBuffer: vb,
        vertexFormat: format,
        vertexCount: 3,
        shader,
        renderState: { depthTest: true, depthWrite: true, depthCompare: "less-equal", cullMode: "back", blend: true },
        uniforms
      })).not.toThrow();
      device.endFrame();
      tex.dispose();
    } finally {
      device.dispose();
    }
  });
});

describe("world.water Sierra options and AuraWaterHandle interactive API", () => {
  afterEach(() => clearWaterRecords());

  it("enables Sierra optics by default, supports classic opt-out, validates options, and drives wakes/buoyancy", () => {
    const lake = worldWater({
      id: "sierra-lake",
      kind: "lake",
      shape: { kind: "circle", center: [0, 0], radius: 15 },
      height: 2.0,
      clarity: 1.4,
      turbidity: 0.05,
      windStrength: 1.2,
      sunGlint: 1.5,
      wake: true
    });
    const record = waterRecordFor("sierra-lake")!;
    expect(record.options.optics).toBeUndefined(); // defaults to "sierra" at runtime
    lake.handle.ripple(1, 2, 0.9, 0.4);
    lake.handle.setWake("kayak", 0, 0, 0, 1, 4.5, 1.1);
    const packed = record.wakeField!.packUniforms(1.0);
    expect(packed.wakeRipples[3]).toBeCloseTo(0.9, 5);
    expect(packed.wakeMeta[0]).toBeCloseTo(4.5, 5);
    lake.handle.clearWake("kayak");

    const buoy = lake.handle.sampleBuoyancy(0, 0, 1.0, 4.0, 1.5, 0);
    expect(Number.isFinite(buoy.height)).toBe(true);
    expect(Number.isFinite(buoy.pitch)).toBe(true);
    expect(Number.isFinite(buoy.roll)).toBe(true);
    expect(Math.hypot(...buoy.normal)).toBeCloseTo(1, 5);
    expect(buoy.normal[1]).toBeGreaterThan(0.5);

    const classic = worldWater({
      id: "classic-pool",
      kind: "pool",
      shape: { kind: "circle", center: [0, 0], radius: 5 },
      optics: "classic",
      wake: false
    });
    classic.handle.ripple(0, 0);
    expect(waterRecordFor("classic-pool")!.wakeField!.activeRippleCount).toBe(0);

    expect(() => worldWater({ kind: "lake", shape: { kind: "circle", center: [0, 0], radius: 5 }, clarity: 0 })).toThrow(/clarity/);
    expect(() => worldWater({ kind: "lake", shape: { kind: "circle", center: [0, 0], radius: 5 }, turbidity: 1.5 })).toThrow(/turbidity/);
    expect(() => worldWater({ kind: "lake", shape: { kind: "circle", center: [0, 0], radius: 5 }, optics: "bogus" as never })).toThrow(/optics/);
  });
});
