/**
 * `sky.hillaire(...)` is drawn by the Hillaire (EGSR 2020) multi-scattering atmosphere program on both backends:
 * the C-36 sky handler admits the model, SkyEval resolves the atmosphere frame (CPU radiance for fog colour and the
 * fog sun term), and SkyBackgroundPass selects the Hillaire GLSL program on WebGL2 and its WGSL twin on WebGPU
 * (background fog included). No browser: GLSL is compiled with glslangValidator when it is installed, WGSL goes
 * through the real host-side WebGPUDevice program path with a recording native device.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { sky } from "../../../packages/engine/src/agent-api/nodes/sky";
import { skyNodeHandler } from "../../../packages/engine/src/agent-api/compiler/sky";
import { SkyBackgroundPass, skyUniforms, type SkyFogState } from "../../../packages/rendering/src/atmosphere/SkyBackgroundPass";
import { evaluateSky, hillaireSpecFromSky, skyFrame, skyProgramDefines, skyProgramKey } from "../../../packages/rendering/src/atmosphere/SkyEval";
import { skyHorizonRadiance } from "../../../packages/rendering/src/atmosphere/HeightFog";
import { A3D_MAX_FOG_VOLUMES } from "../../../packages/rendering/src/atmosphere/FogVolumes";
import {
  HILLAIRE_SHADER_MARKER,
  HILLAIRE_SKY_FOG_PORTABLE_BINDINGS,
  HILLAIRE_SKY_PORTABLE_BINDINGS,
  evaluateHillaireSky,
  hillaireAtmosphereFrame,
  hillaireSkyFragmentGlsl,
  hillaireSkyVertexGlsl,
  hillaireSkyWgsl
} from "../../../packages/rendering/src/atmosphere/HillaireAtmosphere";
import { MockRenderDevice, type ShaderSources } from "../../../packages/rendering/src/RenderDevice";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const specOf = (builder: { toJSON(): unknown }): Readonly<Record<string, unknown>> =>
  (builder.toJSON() as { spec: Readonly<Record<string, unknown>> }).spec;
const hillaire = (options: Parameters<typeof sky.hillaire>[0] = {}) => specOf(sky.hillaire(options));

const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;

function compileGlsl(vertex: string, fragment: string, label: string): void {
  expect(vertex.startsWith("#version 300 es")).toBe(true);
  expect(fragment.startsWith("#version 300 es")).toBe(true);
  // Uniform redeclarations and preprocessor guards (the fog chunk's #ifndef A3D_PRD07_FOG_ENV_UNIFORMS) are
  // checked by the real compiler; a textual scan cannot see which guarded declarations survive.
  if (!glslangAvailable) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-hillaire-"));
  try {
    writeFileSync(join(dir, "s.vert"), vertex);
    writeFileSync(join(dir, "s.frag"), fragment);
    const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
    expect(res.status, `${label}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function validFog(): SkyFogState {
  return {
    uniforms: { fogA: [0.002, 0, 0, 0], fogB: [0, 1, 0, 0], fogColor: [0.6, 0.7, 0.8], fogAbsorption: [0, 0, 0], fogMode: 2, fogNear: 0, fogFar: 0 },
    volumes: new Float32Array(A3D_MAX_FOG_VOLUMES * 8),
    sunColor: [1, 1, 1],
    cameraPosition: [0, 2, 0],
    backgroundDistance: 800
  };
}

type Module = { readonly label: string; readonly code: string };
type RecordedPass = { pipeline?: { readonly descriptor: { readonly fragment: { readonly module: Module } } }; vertices?: number };

// Same recording native device as native-sky-gradient-webgpu.test.ts: the real host-side WebGPUDevice path
// (bindings struct, uniform packing, pipeline creation); it does not compile WGSL or produce pixels.
async function nativeFixture() {
  const modules: Module[] = [];
  const submissions: RecordedPass[] = [];
  const native = {
    features: new Set<string>(),
    limits: { maxColorAttachments: 4, maxColorAttachmentBytesPerSample: 32, maxTextureDimension2D: 1024, maxBufferSize: 8_000_000, maxVertexBuffers: 8 },
    queue: { writeBuffer() {}, writeTexture() {}, submit(commands: readonly { readonly passes: readonly RecordedPass[] }[]) { submissions.push(...commands.flatMap((c) => c.passes)); }, onSubmittedWorkDone: async () => {} },
    createBuffer: () => ({ destroy() {} }),
    createTexture: ({ label }: { readonly label?: string }) => {
      const texture = { label, createView: () => ({ texture }), destroy() {} };
      return texture;
    },
    createShaderModule(descriptor: Module) { modules.push(descriptor); return descriptor; },
    createBindGroupLayout: (descriptor: object) => descriptor,
    createPipelineLayout: (descriptor: object) => descriptor,
    createRenderPipeline(descriptor: object) { return { descriptor, getBindGroupLayout: () => ({}) }; },
    createBindGroup: () => ({}),
    createCommandEncoder() {
      const passes: RecordedPass[] = [];
      return {
        beginRenderPass() {
          const pass: RecordedPass = {};
          passes.push(pass);
          return {
            setPipeline(pipeline: RecordedPass["pipeline"]) { pass.pipeline = pipeline; },
            setBindGroup() {}, setVertexBuffer() {}, setViewport() {}, setScissorRect() {}, setBlendConstant() {}, setStencilReference() {},
            draw(count: number) { pass.vertices = count; }, end() {}
          };
        },
        finish: () => ({ passes })
      };
    },
    destroy() {}
  } as unknown as WebGPUDeviceLike;
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native }, device: native });
  return { device, modules, submissions };
}

describe("sky.hillaire wiring", () => {
  it("is admitted by the C-36 sky handler instead of being degraded as an unknown model", () => {
    const spec = hillaire({ planet: "mars", sunElevationDeg: 20 });
    const degrade = vi.fn();
    const set = vi.fn();
    const feature = vi.fn();
    skyNodeHandler.compile({ kind: "sky", name: "sky", spec } as never, { degrade } as never, { set, feature } as never);
    expect(degrade).not.toHaveBeenCalled();
    expect(set).toHaveBeenCalledWith("atmosphere", { sky: spec });
    expect(feature).toHaveBeenCalledWith("vfx.sky");
  });

  it("resolves the builder spec into the Hillaire atmosphere frame and its CPU radiance", () => {
    const spec = hillaire({ preset: "golden-hour", sunElevationDeg: 8, sunAzimuthDeg: 120, turbidity: 2, groundAlbedo: "#808080" });
    const frame = skyFrame(spec);
    expect(frame.model).toBe("hillaire");
    const expected = hillaireAtmosphereFrame(hillaireSpecFromSky(spec));
    expect(frame.hillaire).toEqual(expected);
    expect(frame.hillaire!.preset).toBe("golden-hour");
    expect(frame.hillaire!.sunElevationDeg).toBe(8);
    expect(frame.hillaire!.sunAzimuthDeg).toBe(120);
    expect(frame.hillaire!.groundAlbedo[0]).toBeCloseTo((128 / 255) ** 2.2, 6);
    const horizon = evaluateSky(frame, [0, 0.05, 1]);
    expect(horizon).toEqual(evaluateHillaireSky(expected, [0, 0.05, 1], { steps: 12, includeSunDisc: false }));
    expect(horizon.every((c) => Number.isFinite(c) && c > 0)).toBe(true);
    // Fog `color: "sky"` reads the same 8-azimuth horizon table.
    const fogColor = skyHorizonRadiance(spec, 0.4);
    expect(fogColor).not.toBeNull();
    expect(fogColor!.every((c) => Number.isFinite(c) && c > 0)).toBe(true);
    const defines = skyProgramDefines(frame, { fog: true });
    expect(defines).toMatchObject({ model: "HILLAIRE", clouds: false, moon: false, fog: true });
    expect(skyProgramKey(defines)).toContain("prd07.sky.HILLAIRE");
  });

  it("maps planets, stars and unknown profile names safely", () => {
    expect(skyFrame(hillaire({ planet: "titan" })).hillaire!.planet).toBe("titan");
    const night = skyFrame(hillaire({ sunElevationDeg: -15, stars: { count: 1800, brightness: 2 } }));
    expect(night.hillaire!.starDensity).toBeCloseTo(1.4, 6);
    expect(night.hillaire!.starIntensity).toBeGreaterThan(0);
    expect(night.showStars).toBe(true);
    expect(skyFrame(hillaire({ stars: false })).hillaire!.starDensity).toBe(0);
    const unknown = skyFrame({ model: "hillaire", planet: "pluto", preset: "nope" } as never);
    expect(unknown.hillaire!.planet).toBe("earth");
  });

  it("packs exactly the Hillaire program inputs", () => {
    const frame = skyFrame(hillaire({ sunElevationDeg: 30 }));
    const uniforms = skyUniforms(frame, IDENTITY, 0);
    expect([...uniforms.keys()].sort()).toEqual(HILLAIRE_SKY_PORTABLE_BINDINGS.map((b) => b.name).sort());
    expect(uniforms.get("u_sunDirection")).toEqual(frame.hillaire!.sunDirection);
  });

  it("compiles the Hillaire GLSL program variants the pass selects (stars x fog x far plane)", () => {
    for (const stars of [true, false]) for (const fog of [true, false]) for (const clipZ of [0.999999, 0]) {
      compileGlsl(hillaireSkyVertexGlsl(clipZ), hillaireSkyFragmentGlsl({ clipZ, stars, fog }), `hillaire stars=${stars} fog=${fog} z=${clipZ}`);
    }
    expect(hillaireSkyFragmentGlsl({ fog: true })).toContain("a3dApplyFog(exposed, u_cameraPosition + d * u_fogBackgroundDistance)");
    const wgsl = hillaireSkyWgsl({ fog: true });
    expect(wgsl.fragment).toContain("skyApplyFog(exposed, d)");
    const used = new Set([...`${wgsl.vertex}\n${wgsl.fragment}`.matchAll(/\baura\.(\w+)/g)].map((m) => m[1]!));
    const declared = new Set(HILLAIRE_SKY_FOG_PORTABLE_BINDINGS.map((b) => b.name));
    expect([...used].filter((name) => !declared.has(name))).toEqual([]);
  });

  it("draws sky.hillaire with the Hillaire GLSL program on the WebGL2 path, with and without background fog", () => {
    const device = new MockRenderDevice();
    const created: ShaderSources[] = [];
    const create = device.createShaderProgram.bind(device);
    vi.spyOn(device, "createShaderProgram").mockImplementation((sources) => { created.push(sources); return create(sources); });
    const pass = new SkyBackgroundPass(device);
    try {
      device.beginFrame(4, 4);
      pass.setSpec(hillaire({ sunElevationDeg: 25 }), 0);
      pass.drawSky(IDENTITY);
      pass.setFog(validFog());
      pass.drawSky(IDENTITY, true);
      expect(created).toHaveLength(2);
      for (const sources of created) {
        expect(sources.marker).toBe(HILLAIRE_SHADER_MARKER);
        expect(sources.webgpu).toBeUndefined();
        compileGlsl(sources.vertex, sources.fragment, sources.label);
      }
      expect(created[1]!.fragment).toContain("a3dApplyFog");
      const draws = device.drawCommands.filter((draw) => draw.label === "prd07.sky");
      expect(draws).toHaveLength(2);
      expect(draws[1]!.uniforms?.get("u_fogBackgroundDistance")).toBe(800);
      expect(draws[0]!.uniforms?.get("u_planetRadii")).toEqual(skyUniforms(pass.skyFrame, IDENTITY, 0).get("u_planetRadii"));
    } finally {
      pass.dispose();
    }
  });

  it("draws sky.hillaire natively on WebGPU (background, cube capture and fog) instead of rejecting the model", async () => {
    const f = await nativeFixture();
    const previous = f.device.createRenderTarget({ width: 4, height: 4, format: "rgba16f", depth: true });
    const face = f.device.createRenderTarget({ width: 4, height: 4, depth: false });
    const pass = new SkyBackgroundPass(f.device);
    try {
      f.device.beginFrame(4, 4);
      f.device.setRenderTarget(previous);
      pass.setSpec(hillaire({ preset: "dusk", stars: true }), 1);
      pass.drawSky(IDENTITY);
      pass.renderToCubeFace(0, face, IDENTITY);
      expect(f.device.getRenderTarget()).toBe(previous);
      pass.setFog(validFog());
      pass.drawSky(IDENTITY);
      const draws = f.submissions.filter((record) => record.vertices === 3);
      expect(draws).toHaveLength(3);
      const fragments = draws.map((draw) => draw.pipeline!.descriptor.fragment.module.code);
      for (const code of fragments) {
        expect(code).toContain(HILLAIRE_SHADER_MARKER);
        expect(code).toContain("@group(0) @binding(0) var<uniform> aura");
      }
      expect(fragments[2]).toContain("skyApplyFog");
    } finally {
      pass.dispose();
      f.device.dispose();
    }
  });
});

describe("sky.hillaire volumetricClouds disclosure", () => {
  it("reports the coupled cloud deck as option-ignored while still drawing the atmosphere", () => {
    const spec = hillaire({ volumetricClouds: { style: "cumulus", coverage: 0.5 } });
    const degrade = vi.fn();
    const set = vi.fn();
    skyNodeHandler.compile({ kind: "sky", name: "sky", spec } as never, { degrade } as never, { set, feature: vi.fn() } as never);
    expect(set).toHaveBeenCalledWith("atmosphere", { sky: spec });
    expect(degrade).toHaveBeenCalledWith(expect.objectContaining({ code: "option-ignored", message: expect.stringContaining("volumetricClouds") }));
  });
});
