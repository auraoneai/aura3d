/**
 * Volumetric clouds (`sky.hillaire({ volumetricClouds })`, `world.clouds(...)`) and Hillaire aerial perspective on
 * scene geometry: spec -> uniform mapping, quality budgets, node handling, the corrected Hillaire exposure scale,
 * GLSL compile of every program variant (glslangValidator), WGSL validation (naga, when installed), the WebGL2
 * mock-device path, the WebGPU host-side device path, and the prd07.sky contributor's pass list with and without
 * clouds / aerial perspective. No browser.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import "../../../packages/engine/src";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { sky } from "../../../packages/engine/src/agent-api/nodes/sky";
import { scene } from "../../../packages/engine/src/agent-api/nodes/scene";
import { world } from "../../../packages/engine/src/agent-api/world/index";
import { skyNodeHandler, worldCloudsNodeHandler } from "../../../packages/engine/src/agent-api/compiler/sky";
import { isKnownNodeKind, nodeHandlers } from "../../../packages/engine/src/agent-api/compiler/handlers";
import { generatorOnlyKindMessage } from "../../../packages/engine/src/agent-api/world/generatorOnlyKinds";
import { frameContributors } from "../../../packages/rendering/src/contracts/frameGraph";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { MockRenderDevice, type ShaderSources } from "../../../packages/rendering/src/RenderDevice";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice";
import { Texture } from "../../../packages/rendering/src/Texture";
import type { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { CLOUD_NOISE_BAKE_MARKER, CLOUD_NOISE_SIZE } from "../../../packages/rendering/src/atmosphere/CloudNoise";
import { acesFilmicToneMapping } from "../../../packages/rendering/src/post/ToneOperators";
import { SkyBackgroundPass, skyPassFor } from "../../../packages/rendering/src/atmosphere/SkyBackgroundPass";
import { skyFrame } from "../../../packages/rendering/src/atmosphere/SkyEval";
import {
  HILLAIRE_ATMOSPHERE_PRESETS,
  HILLAIRE_EXPOSURE_CALIBRATION,
  evaluateHillaireLightingProbe,
  evaluateHillaireSky,
  hillaireAtmosphereFrame
} from "../../../packages/rendering/src/atmosphere/HillaireAtmosphere";
import {
  VOLUMETRIC_CLOUDS_PORTABLE_BINDINGS,
  marchVolumetricCloudsCpu,
  packVolumetricCloudsUniforms,
  volumetricCloudsFragmentGlsl,
  volumetricCloudsFrame,
  volumetricCloudsVertexGlsl,
  volumetricCloudsWgsl
} from "../../../packages/rendering/src/atmosphere/VolumetricClouds";
import {
  SKY_AERIAL_MARKER,
  SKY_CLOUDS_BUDGETS,
  SKY_CLOUDS_COMPOSITE_MARKER,
  SkyCloudsRenderer,
  cloudsCompositeFragmentGlsl,
  cloudsCompositeWgsl,
  cloudsResolveFragmentGlsl,
  cloudsConfigFromSpec,
  qualityTierName,
  resolveSkyClouds,
  skyAerialFragmentGlsl,
  skyAerialPortableBindings,
  skyAerialWgsl,
  skyCloudsBudget,
  skyCloudsFrameReport,
  type SkyAerialShaderOptions
} from "../../../packages/rendering/src/atmosphere/SkyClouds";

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const specOf = (builder: { toJSON(): unknown }): Readonly<Record<string, unknown>> =>
  (builder.toJSON() as { spec: Readonly<Record<string, unknown>> }).spec;
const hillaire = (options: Parameters<typeof sky.hillaire>[0] = {}) => specOf(sky.hillaire(options));

const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;
const NAGA = [process.env.NAGA_BIN, "naga", join(homedir(), ".cargo/bin/naga")].find((bin) => bin && spawnSync(bin, ["--version"]).status === 0);

function compileGlsl(vertex: string, fragment: string, label: string): void {
  expect(vertex.startsWith("#version 300 es"), label).toBe(true);
  expect(fragment.startsWith("#version 300 es"), label).toBe(true);
  if (!glslangAvailable) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-clouds-"));
  try {
    writeFileSync(join(dir, "s.vert"), vertex);
    writeFileSync(join(dir, "s.frag"), fragment);
    const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
    expect(res.status, `${label}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Validate a complete WGSL module (bindings already injected by the device) with naga. */
function validateWgsl(code: string, label: string): void {
  if (!NAGA) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-clouds-wgsl-"));
  try {
    writeFileSync(join(dir, "m.wgsl"), code);
    const res = spawnSync(NAGA, [join(dir, "m.wgsl")], { encoding: "utf8" });
    expect(res.status, `${label}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Module = { readonly label: string; readonly code: string };
type RecordedPass = { pipeline?: { readonly descriptor: { readonly fragment: { readonly module: Module }; readonly vertex: { readonly module: Module } } }; vertices?: number };

// The real host-side WebGPUDevice path (bindings struct injection, uniform packing, pipeline creation) over a
// recording native device; it does not compile WGSL or produce pixels (naga validates the emitted modules).
async function nativeFixture() {
  const modules: Module[] = [];
  const submissions: RecordedPass[] = [];
  const native = {
    features: new Set<string>(),
    limits: { maxColorAttachments: 4, maxColorAttachmentBytesPerSample: 32, maxTextureDimension2D: 2048, maxBufferSize: 8_000_000, maxVertexBuffers: 8 },
    queue: { writeBuffer() {}, writeTexture() {}, submit(commands: readonly { readonly passes: readonly RecordedPass[] }[]) { submissions.push(...commands.flatMap((c) => c.passes)); }, onSubmittedWorkDone: async () => {} },
    createBuffer: () => ({ destroy() {} }),
    createTexture: ({ label }: { readonly label?: string }) => {
      const texture = { label, createView: () => ({ texture }), destroy() {} };
      return texture;
    },
    createSampler: () => ({}),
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
        copyTextureToTexture() {},
        finish: () => ({ passes })
      };
    },
    destroy() {}
  } as unknown as WebGPUDeviceLike;
  const device = await WebGPUDevice.create({ adapter: { requestDevice: async () => native }, device: native });
  return { device, modules, submissions };
}

/** Draw labels without the one-time noise-volume bake (CLOUD_NOISE_SIZE slice draws on first use per device). */
const BAKE = "prd07.sky.clouds.noise-bake";
const labelsOf = (draws: readonly { readonly label?: string }[]): (string | undefined)[] => draws.map((d) => d.label).filter((l) => l !== BAKE);

const srgb8 = (v: number): number => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
const display = (rgb: readonly [number, number, number]): number[] => acesFilmicToneMapping(rgb, 1).map(srgb8);
const dirAt = (elevationDeg: number, azimuthDeg = 210): [number, number, number] => {
  const e = (elevationDeg * Math.PI) / 180, a = (azimuthDeg * Math.PI) / 180;
  return [Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a)];
};
const within = (value: readonly number[], lo: readonly number[], hi: readonly number[]): boolean =>
  value.every((v, i) => v >= lo[i]! && v <= hi[i]!);

describe("Hillaire exposure calibration (sky, environment capture and cloud lighting share one scale)", () => {
  it("lands earth noon, golden hour, mars and titan in their target display ranges under the default ACES output", () => {
    // Real-GPU 716c0bd969 (Apple M6, both backends) read Earth noon zenith sRGB 5,47,91: about 1.3 EV dark.
    const noon = hillaireAtmosphereFrame({ preset: "earth", sunElevationDeg: 70 });
    const zenith = display(evaluateHillaireSky(noon, [0, 1, 0], { steps: 16, includeSunDisc: false }));
    const horizon = display(evaluateHillaireSky(noon, dirAt(5), { steps: 16, includeSunDisc: false }));
    expect(within(zenith, [50, 90, 140], [110, 150, 210]), `noon zenith ${zenith}`).toBe(true);
    expect(within(horizon, [140, 170, 190], [215, 230, 245]), `noon horizon ${horizon}`).toBe(true);
    expect(zenith[2]!).toBeGreaterThan(zenith[0]! + 50);

    const golden = hillaireAtmosphereFrame({ preset: "golden-hour" });
    const gZenith = display(evaluateHillaireSky(golden, [0, 1, 0], { steps: 16, includeSunDisc: false }));
    const gSunward = display(evaluateHillaireSky(golden, [golden.sunDirection[0], 0.06, golden.sunDirection[2]], { steps: 16, includeSunDisc: false }));
    expect(within(gZenith, [20, 35, 60], [70, 90, 130]), `golden zenith ${gZenith}`).toBe(true);
    expect(gSunward[0]!, `golden sunward ${gSunward}`).toBeGreaterThan(gSunward[2]! + 15);
    expect(gSunward[0]!).toBeGreaterThan(170);

    const mars = hillaireAtmosphereFrame({ preset: "mars", planet: "mars" });
    const mZenith = display(evaluateHillaireSky(mars, [0, 1, 0], { steps: 16, includeSunDisc: false }));
    expect(within(mZenith, [60, 30, 10], [130, 80, 45]), `mars zenith ${mZenith}`).toBe(true);
    // Butterscotch: R > G > B with a trace of blue (the 5.x dust absorption rendered B = 0 on a real GPU).
    expect(mZenith[0]!).toBeGreaterThan(mZenith[1]!);
    expect(mZenith[1]!).toBeGreaterThan(mZenith[2]!);
    expect(mZenith[0]! - mZenith[2]!).toBeGreaterThan(30);

    const titan = hillaireAtmosphereFrame({ preset: "titan", planet: "titan" });
    const tZenith = display(evaluateHillaireSky(titan, [0, 1, 0], { steps: 16, includeSunDisc: false }));
    expect(within(tZenith, [120, 80, 10], [200, 150, 70]), `titan zenith ${tZenith}`).toBe(true);
    expect(tZenith[0]!).toBeGreaterThan(tZenith[1]!);
    expect(tZenith[1]!).toBeGreaterThan(tZenith[2]!);
  });

  it("applies the 2.5x calibration to every preset and to the builder defaults (sky, IBL probe and sun follow)", () => {
    expect(HILLAIRE_EXPOSURE_CALIBRATION).toBe(2.5);
    expect(HILLAIRE_ATMOSPHERE_PRESETS.earth.exposure).toBeCloseTo(0.14 * 2.5, 6);
    expect(HILLAIRE_ATMOSPHERE_PRESETS["golden-hour"].exposure).toBeCloseTo(0.16 * 2.5, 6);
    expect(HILLAIRE_ATMOSPHERE_PRESETS.mars.exposure).toBeCloseTo(0.16 * 2.5, 6);
    expect(HILLAIRE_ATMOSPHERE_PRESETS.titan.exposure).toBeCloseTo(0.18 * 2.5, 6);
    expect(HILLAIRE_ATMOSPHERE_PRESETS.dusk.exposure).toBeCloseTo(0.22 * 2.5, 6);
    for (const preset of ["earth", "mars", "titan", "dusk", "golden-hour"] as const) {
      expect(hillaire({ preset }).exposure).toBe(HILLAIRE_ATMOSPHERE_PRESETS[preset].exposure);
    }
    // The IBL probe and the sky are the same radiance: zenith sample of the probe = sky program's CPU twin.
    const frame = skyFrame(hillaire({ sunElevationDeg: 60 })).hillaire!;
    const probe = evaluateHillaireLightingProbe(frame);
    expect(probe.zenithRadiance).toEqual(evaluateHillaireSky(frame, [0, 1, 0], { steps: 12, includeSunDisc: false }));
    expect(probe.sunRadiance[0]).toBeGreaterThan(4);
  });
});

describe("cloud spec -> uniforms and quality budgets", () => {
  it("maps the world.clouds spec onto the raymarch frame and its packed uniforms", () => {
    const spec = specOf(world.clouds({ style: "stratus", coverage: 0.8, altitude: 1100, thickness: 500, wind: [3, 0, -2], density: 0.04, color: "#ff8800", lightShafts: false }));
    const config = cloudsConfigFromSpec(spec);
    expect(config).toMatchObject({ style: "stratus", coverage: 0.8, altitude: 1100, thickness: 500, wind: [3, 0, -2], density: 0.04, lightShafts: false, cloudShadows: true });
    expect(config.cloudTint![0]).toBeCloseTo(1, 6);
    expect(config.cloudTint![1]).toBeCloseTo(0.2462, 3);
    const sky0 = skyFrame(hillaire({ sunElevationDeg: 40 }));
    const state = resolveSkyClouds(null, sky0, { id: "deck", spec })!;
    expect(state.source).toBe("node");
    expect(state.nodeId).toBe("deck");
    const packed = packVolumetricCloudsUniforms(state.frame, 12, 0);
    expect(packed.u_cloudLayer).toEqual([1100, 500, 0.8, 0.04]);
    expect(packed.u_wind).toEqual([3, 0, -2, 12]);
    expect(packed.u_cloudMisc[0]).toBe(1);
    expect(packed.u_cloudMisc[2]).toBe(0);
    // Lit by the sky: the Hillaire sun direction, a scene-linear daylight sun, and the sky's zenith/horizon radiance.
    state.frame.sunDirection.forEach((v, i) => expect(v).toBeCloseTo(sky0.hillaire!.sunDirection[i]!, 9));
    expect(state.frame.sunColor[0]).toBeGreaterThan(3);
    expect(state.frame.skyHorizonColor[2]).toBeGreaterThan(state.frame.skyZenithColor[2] * 1.5);
    expect(Object.keys(packed).sort()).toEqual(VOLUMETRIC_CLOUDS_PORTABLE_BINDINGS.map((b) => b.name).filter((n) => n !== "u_invViewProj" && n !== "u_cameraPosition" && n !== "u_cloudNoise").sort());
  });

  it("resolves the sky's coupled deck, lets a world.clouds node win, and returns null without clouds", () => {
    const coupled = hillaire({ volumetricClouds: true });
    const frame = skyFrame(coupled);
    expect(resolveSkyClouds(coupled, frame, null)?.source).toBe("sky");
    expect(resolveSkyClouds(coupled, frame, null)).toBe(resolveSkyClouds(coupled, frame, null));
    expect(resolveSkyClouds(coupled, frame, { spec: specOf(world.clouds({ style: "anvil" })) })?.frame.style).toBe("anvil");
    expect(resolveSkyClouds(hillaire(), skyFrame(hillaire()), null)).toBeNull();
    expect(resolveSkyClouds(null, skyFrame(null), { spec: specOf(world.clouds({ coverage: 0 })) })).toBeNull();
    // Without a sky the deck is lit by a neutral daylight sun.
    const bare = resolveSkyClouds(null, skyFrame(null), { spec: specOf(world.clouds()) })!;
    expect(bare.frame.sunColor[0]).toBeGreaterThan(1);
  });

  it("caps the node's quality with the governor tier", () => {
    expect(qualityTierName(QUALITY_TIERS.low)).toBe("low");
    expect(qualityTierName(QUALITY_TIERS.medium)).toBe("medium");
    expect(qualityTierName(QUALITY_TIERS.high)).toBe("high");
    expect(qualityTierName(QUALITY_TIERS.ultra)).toBe("ultra");
    expect(skyCloudsBudget(QUALITY_TIERS.low, "ultra")).toBe(SKY_CLOUDS_BUDGETS.low);
    expect(skyCloudsBudget(QUALITY_TIERS.ultra, "medium")).toBe(SKY_CLOUDS_BUDGETS.medium);
    expect(skyCloudsBudget(QUALITY_TIERS.ultra, undefined)).toBe(SKY_CLOUDS_BUDGETS.high);
    expect(SKY_CLOUDS_BUDGETS.low.downscale).toBe(4);
    expect(SKY_CLOUDS_BUDGETS.high.downscale).toBe(2);
  });

  it("lights cloud tops bright and leaves the sky-lit underside darker (CPU twin of the raymarch)", () => {
    const sky0 = skyFrame(hillaire({ sunElevationDeg: 60 }));
    const state = resolveSkyClouds(null, sky0, { spec: specOf(world.clouds({ style: "cumulus", coverage: 0.6 })) })!;
    let fromAbove = { radiance: [0, 0, 0] as readonly number[], opacity: 0 };
    let fromBelowAway = { radiance: [0, 0, 0] as readonly number[], opacity: 0 };
    const sun = state.frame.sunDirection;
    for (let i = 0; i < 30; i++) {
      const a = marchVolumetricCloudsCpu(state.frame, [i * 731, 5000, i * 397], [0.1, -1, 0.05], 0, { marchSteps: 32, lightSteps: 4 });
      if (a.opacity > fromAbove.opacity) fromAbove = a;
      const b = marchVolumetricCloudsCpu(state.frame, [i * 731, 2, i * 397], [-sun[0], 0.3, -sun[2]], 0, { marchSteps: 32, lightSteps: 4 });
      if (b.opacity > fromBelowAway.opacity) fromBelowAway = b;
    }
    expect(fromAbove.opacity).toBeGreaterThan(0.9);
    expect(fromBelowAway.opacity).toBeGreaterThan(0.9);
    const top = fromAbove.radiance.map((v) => v / fromAbove.opacity);
    const base = fromBelowAway.radiance.map((v) => v / fromBelowAway.opacity);
    expect(top.every(Number.isFinite) && base.every(Number.isFinite)).toBe(true);
    expect(top[1]!).toBeGreaterThan(base[1]! * 2);
    expect(display(top as [number, number, number])[1]!).toBeGreaterThan(200);
  });
});

describe("node handling", () => {
  it("world.clouds is a mountable scene node with a C-36 handler (no longer generator-only)", () => {
    expect(generatorOnlyKindMessage("world-clouds")).toBeUndefined();
    expect(isKnownNodeKind("world-clouds")).toBe(true);
    expect(nodeHandlers["world-clouds"]).toBe(worldCloudsNodeHandler);
    const s = scene().add(world.clouds({ style: "stratus" })).toJSON();
    expect(s.nodes.map((node) => node.kind)).toEqual(["world-clouds"]);
    const set = vi.fn();
    const feature = vi.fn();
    const degrade = vi.fn();
    const node = s.nodes[0] as unknown as { id: string; spec: unknown };
    worldCloudsNodeHandler.compile(node as never, { degrade } as never, { set, feature } as never);
    expect(set).toHaveBeenCalledWith("prd07.worldClouds", { id: node.id, spec: node.spec });
    expect(feature).toHaveBeenCalledWith("vfx.clouds");
    expect(degrade).not.toHaveBeenCalled();
  });

  it("keeps aerialPerspective off unless it is set, and the sky handler raises no option-ignored warning", () => {
    expect(hillaire().aerialPerspective).toBe(false);
    expect(hillaire({ aerialPerspective: true }).aerialPerspective).toBe(true);
    const degrade = vi.fn();
    skyNodeHandler.compile({ kind: "sky", name: "sky", spec: hillaire({ volumetricClouds: true, aerialPerspective: true }) } as never, { degrade } as never, { set: vi.fn(), feature: vi.fn() } as never);
    expect(degrade).not.toHaveBeenCalled();
  });
});

const AERIAL_VARIANTS: readonly SkyAerialShaderOptions[] = [
  { stage: "multiply", aerial: true, cloudShadows: true },
  { stage: "multiply", aerial: true, cloudShadows: false },
  { stage: "multiply", aerial: false, cloudShadows: true },
  { stage: "add", aerial: true, cloudShadows: false }
];

describe("shader compile (every variant the passes select)", () => {
  it("compiles every GLSL cloud, composite and aerial variant with glslangValidator", () => {
    for (const budget of [...Object.values(SKY_CLOUDS_BUDGETS), { marchSteps: 24, lightSteps: 3 }]) {
      for (const lightShafts of [true, false]) for (const aerialHaze of [true, false]) for (const clipZ of [0.999999, 1e-6]) {
        compileGlsl(volumetricCloudsVertexGlsl(clipZ), volumetricCloudsFragmentGlsl({ clipZ, marchSteps: budget.marchSteps, lightSteps: budget.lightSteps, lightShafts, aerialHaze }),
          `clouds ${budget.marchSteps}x${budget.lightSteps} shafts=${lightShafts} haze=${aerialHaze} z=${clipZ}`);
      }
    }
    compileGlsl(volumetricCloudsVertexGlsl(), cloudsCompositeFragmentGlsl(), "composite");
    compileGlsl(volumetricCloudsVertexGlsl(), cloudsResolveFragmentGlsl(), "resolve");
    const vertex = `#version 300 es\nin vec2 a_pos;\nout vec2 v_clip;\nvoid main() { v_clip = a_pos; gl_Position = vec4(a_pos, 0.0, 1.0); }\n`;
    for (const options of AERIAL_VARIANTS) compileGlsl(vertex, skyAerialFragmentGlsl(options), `aerial ${JSON.stringify(options)}`);
  });

  it("declares every WGSL uniform the stages read", () => {
    const check = (stages: { vertex: string; fragment: string }, bindings: readonly { name: string }[], label: string): void => {
      const declared = new Set(bindings.map((b) => b.name));
      const used = new Set([...`${stages.vertex}\n${stages.fragment}`.matchAll(/\baura\.(\w+)/g)].map((m) => m[1]!));
      expect([...used].filter((name) => !declared.has(name)), label).toEqual([]);
      expect(stages.fragment).toContain("/* @aura3d-bindings */");
    };
    for (const lightShafts of [true, false]) check(volumetricCloudsWgsl({ lightShafts }), VOLUMETRIC_CLOUDS_PORTABLE_BINDINGS, `clouds shafts=${lightShafts}`);
    for (const options of AERIAL_VARIANTS) check(skyAerialWgsl(options), skyAerialPortableBindings(options), `aerial ${JSON.stringify(options)}`);
    expect(cloudsCompositeWgsl(0.999999).fragment).toContain("u_cloudsTexture");
  });
});

describe("WebGL2 mock-device path", () => {
  it("draws the raymarch at reduced resolution then composites it, and applies aerial + cloud shadows in two blends", () => {
    const device = new MockRenderDevice();
    const created: ShaderSources[] = [];
    const create = device.createShaderProgram.bind(device);
    vi.spyOn(device, "createShaderProgram").mockImplementation((sources) => { created.push(sources); return create(sources); });
    const renderer = new SkyCloudsRenderer(device);
    try {
      device.beginFrame(320, 180);
      const state = resolveSkyClouds(hillaire({ volumetricClouds: { style: "cumulus" } }), skyFrame(hillaire({ volumetricClouds: { style: "cumulus" } })), null)!;
      const resolution = renderer.drawClouds({ frame: state.frame, budget: SKY_CLOUDS_BUDGETS.high, invViewProj: IDENTITY, cameraPosition: [0, 2, 0],
        timeSeconds: 3, width: 320, height: 180, clipZ: 0.999999, depthTested: true });
      expect(resolution).toEqual([160, 90]);
      const depth = new Texture({ width: 320, height: 180, format: "depth24" as never });
      renderer.applyAerial(null, {
        hillaire: skyFrame(hillaire()).hillaire!, clouds: state.frame, sceneDepth: depth, depthLinearize: [0.1, 5000, 0, 0],
        invViewProj: IDENTITY, cameraPosition: [0, 2, 0], cameraForward: [0, 0, -1], timeSeconds: 3
      }, { aerial: true, cloudShadows: true });
      // The noise volume is baked once (one draw per slice of a 3D target) before the first raymarch, then reused.
      const bakes = device.drawCommands.filter((d) => d.label === BAKE);
      expect(bakes.length).toBe(CLOUD_NOISE_SIZE);
      expect(bakes.map((d) => (d.uniforms?.get("u_noiseSlice") as number[])[0])).toEqual([...Array(CLOUD_NOISE_SIZE).keys()]);
      const draws = device.drawCommands.filter((d) => d.label !== BAKE);
      expect(labelsOf(draws)).toEqual(["prd07.sky.clouds.march", "prd07.sky.clouds.resolve", "prd07.sky.clouds.composite", "prd07.sky.aerial.multiply", "prd07.sky.aerial.add"]);
      expect(draws[2]!.renderState!.blendMode).toBe("premultiplied");
      expect(draws[2]!.renderState!.depthTest).toBe(true);
      // Temporal resolve: the first frame has no history; the composite reads the resolved target, not the raw march.
      const resolve = draws[1]!;
      expect((resolve.uniforms?.get("u_taaParams") as number[])[1]).toBe(0);
      expect((draws[2]!.uniforms?.get("u_clouds") as TextureBinding).texture).not.toBe((resolve.uniforms?.get("u_current") as TextureBinding).texture);
      expect(draws[0]!.uniforms?.get("u_cloudLayer")).toEqual([...packVolumetricCloudsUniforms(state.frame, 3, 0).u_cloudLayer]);
      const noise = draws[0]!.uniforms?.get("u_cloudNoise") as TextureBinding;
      expect(noise.texture?.dimension).toBe("3d");
      expect([noise.sampler.addressU, noise.sampler.addressV, noise.sampler.addressW]).toEqual(["repeat", "repeat", "repeat"]);
      const multiply = draws[3]!;
      expect(multiply.uniforms?.has("u_cloudLayer")).toBe(true);
      expect((multiply.uniforms?.get("u_cloudNoise") as TextureBinding).texture).toBe(noise.texture);
      expect(multiply.uniforms?.has("u_planetRadii")).toBe(true);
      expect(draws[4]!.uniforms?.has("u_cloudLayer")).toBe(false);
      device.drawCommands.length = 0;
      renderer.drawClouds({ frame: state.frame, budget: SKY_CLOUDS_BUDGETS.high, invViewProj: IDENTITY, cameraPosition: [0, 2, 0],
        timeSeconds: 4, width: 320, height: 180, clipZ: 0.999999, depthTested: true });
      expect(device.drawCommands.map((d) => d.label)).toEqual(["prd07.sky.clouds.march", "prd07.sky.clouds.resolve", "prd07.sky.clouds.composite"]);
      // Second frame: history is valid, the jitter frame index advanced, and the history targets swapped.
      expect((device.drawCommands[1]!.uniforms?.get("u_taaParams") as number[])[1]).toBe(1);
      expect((device.drawCommands[0]!.uniforms?.get("u_cloudMisc") as number[])[3]).toBe(1);
      for (const sources of created) {
        expect(sources.webgpu).toBeUndefined();
        compileGlsl(sources.vertex, sources.fragment, sources.label);
      }
      expect(created.map((s) => s.marker)).toEqual(expect.arrayContaining([SKY_CLOUDS_COMPOSITE_MARKER, SKY_AERIAL_MARKER]));
    } finally {
      renderer.dispose();
    }
  });

  it("draws the coupled cloud deck into environment-capture faces after the sky", () => {
    const device = new MockRenderDevice();
    const pass = new SkyBackgroundPass(device);
    try {
      device.beginFrame(8, 8);
      const face = device.createRenderTarget({ width: 8, height: 8, depth: false });
      pass.setSpec(hillaire({ volumetricClouds: true }), 0);
      pass.renderToCubeFace(0, face, IDENTITY);
      expect(labelsOf(device.drawCommands)).toEqual(["prd07.sky", "prd07.sky.clouds.capture"]);
      device.drawCommands.length = 0;
      pass.setSpec(hillaire(), 0);
      pass.renderToCubeFace(0, face, IDENTITY);
      expect(device.drawCommands.map((d) => d.label)).toEqual(["prd07.sky"]);
    } finally {
      pass.dispose();
    }
  });
});

describe("WebGPU device-code path", () => {
  it("creates native pipelines for the raymarch, composite and aerial programs and their WGSL validates", async () => {
    const f = await nativeFixture();
    const renderer = new SkyCloudsRenderer(f.device);
    try {
      f.device.beginFrame(64, 32);
      const forward = f.device.createRenderTarget({ width: 64, height: 32, format: "rgba16f", depth: "texture" });
      const depthCopy = f.device.createRenderTarget({ width: 64, height: 32, format: "rgba8", depth: "texture" });
      f.device.setRenderTarget(forward);
      const coupled = hillaire({ volumetricClouds: { style: "cumulus", lightShafts: true } });
      const state = resolveSkyClouds(coupled, skyFrame(coupled), null)!;
      renderer.drawClouds({ frame: state.frame, budget: SKY_CLOUDS_BUDGETS.medium, invViewProj: IDENTITY, cameraPosition: [0, 2, 0],
        timeSeconds: 1, width: 64, height: 32, clipZ: 0.999999, depthTested: true });
      expect(f.device.getRenderTarget()).toBe(forward);
      renderer.applyAerial(forward, {
        hillaire: skyFrame(coupled).hillaire!, clouds: state.frame, sceneDepth: depthCopy.depthTexture!, depthLinearize: [0.1, 5000, 0, 0],
        invViewProj: IDENTITY, cameraPosition: [0, 2, 0], cameraForward: [0, 0, -1], timeSeconds: 1
      }, { aerial: true, cloudShadows: true });
      f.device.setRenderTarget(null);
      f.device.endFrame?.();
      const all = f.submissions.filter((record) => record.vertices === 3);
      const isBake = (d: (typeof all)[number]): boolean => d.pipeline!.descriptor.fragment.module.code.includes(CLOUD_NOISE_BAKE_MARKER);
      expect(all.filter(isBake).length).toBe(CLOUD_NOISE_SIZE);
      validateWgsl(all.find(isBake)!.pipeline!.descriptor.fragment.module.code, "noise bake fragment");
      const draws = all.filter((d) => !isBake(d));
      expect(draws.length).toBe(5);
      const fragments = draws.map((d) => d.pipeline!.descriptor.fragment.module.code);
      expect(fragments[0]).toContain("aura3d.volumetric.clouds fragment");
      expect(fragments[1]).toContain("aura3d.volumetric.clouds.resolve fragment");
      expect(fragments[2]).toContain(SKY_CLOUDS_COMPOSITE_MARKER);
      expect(fragments[3]).toContain(`${SKY_AERIAL_MARKER} multiply`);
      expect(fragments[4]).toContain(`${SKY_AERIAL_MARKER} add`);
      for (const draw of draws) {
        const { vertex, fragment } = draw.pipeline!.descriptor;
        validateWgsl(vertex.module.code, `${vertex.module.label} vertex`);
        validateWgsl(fragment.module.code, `${fragment.module.label} fragment`);
      }
    } finally {
      renderer.dispose();
      f.device.dispose();
    }
  });
});

describe("prd07.sky contributor", () => {
  const flags = resolveQrFlags({ options: ["vfx", "vfx.sky"] });
  const contributor = () => frameContributors(flags).find((c) => c.id === "prd07.sky")!;
  const camera = {
    position: [0, 2, 0] as const,
    viewMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -2, 0, 1]),
    projectionMatrix: IDENTITY,
    viewProjectionMatrix: IDENTITY,
    previousViewProjectionMatrix: null,
    near: 0.1,
    far: 5000,
    projection: "perspective" as const
  };
  const ctxFor = (device: MockRenderDevice, source: object, blackboard = new Map<string, unknown>()) => ({
    device, width: 320, height: 180, frameIndex: 1, timeSeconds: 2, camera, source, items: [], tier: QUALITY_TIERS.high, flags,
    sceneDepth: { texture: null, linearize: { near: 0.1, far: 5000, orthographic: false }, available: false }, blackboard
  }) as never;

  it("emits exactly the pre-existing sky passes for skies without clouds or aerial perspective", () => {
    const device = new MockRenderDevice();
    const source = { atmosphere: { sky: hillaire() } };
    const background = contributor().passes!("background", ctxFor(device, source));
    expect(background.map((p) => p.name)).toEqual(["prd07.sky.background"]);
    const late = contributor().passes!("after-opaque", ctxFor(device, source));
    expect(late.map((p) => p.name)).toEqual(["prd07.sky.late"]);
    const preetham = { atmosphere: { sky: specOf(sky.preetham({ sun: { elevationDeg: 30, azimuthDeg: 20 } } as never)) } };
    const bb = new Map<string, unknown>();
    expect(contributor().passes!("background", ctxFor(device, preetham, bb)).map((p) => p.name)).toEqual(["prd07.sky.background"]);
    expect(contributor().passes!("after-opaque", ctxFor(device, preetham, bb))).toEqual([]);
    expect(contributor().passes!("after-opaque", ctxFor(device, {}))).toEqual([]);
    // Executing the cloud-free sky pass draws only the sky program.
    device.beginFrame(320, 180);
    for (const pass of background) pass.execute({ device, width: 320, height: 180 });
    expect(device.drawCommands.map((d) => d.label)).toEqual(["prd07.sky"]);
  });

  it("draws the coupled deck with the sky and reports the clouds pass", () => {
    const device = new MockRenderDevice();
    const bb = new Map<string, unknown>();
    const source = { atmosphere: { sky: hillaire({ volumetricClouds: { style: "cumulus", cloudShadows: false } }) } };
    const background = contributor().passes!("background", ctxFor(device, source, bb));
    device.beginFrame(320, 180);
    for (const pass of background) pass.execute({ device, width: 320, height: 180 });
    expect(labelsOf(device.drawCommands)).toEqual(["prd07.sky", "prd07.sky.clouds.march", "prd07.sky.clouds.resolve", "prd07.sky.clouds.composite"]);
    const late = contributor().passes!("after-opaque", ctxFor(device, source, bb));
    expect(late.map((p) => p.name)).toEqual(["prd07.sky.report"]);
    late[0]!.execute({ device, width: 320, height: 180 });
    expect(skyCloudsFrameReport(device)).toMatchObject({
      clouds: { source: "sky", style: "cumulus", quality: "high", resolution: [160, 90], downscale: 2, marchSteps: 44, cloudShadows: "off" },
      aerialPerspective: "off"
    });
  });

  it("draws a world.clouds node without a sky node, after opaque and depth-tested", () => {
    const device = new MockRenderDevice();
    const source = { "prd07.worldClouds": { id: "deck", spec: specOf(world.clouds({ style: "stratus", cloudShadows: false })) } };
    expect(contributor().passes!("background", ctxFor(device, source))).toEqual([]);
    const late = contributor().passes!("after-opaque", ctxFor(device, source));
    expect(late.map((p) => p.name)).toEqual(["prd07.sky.late", "prd07.sky.report"]);
    device.beginFrame(320, 180);
    late[0]!.execute({ device, width: 320, height: 180 });
    const draws = device.drawCommands.filter((d) => d.label !== BAKE);
    expect(labelsOf(draws)).toEqual(["prd07.sky.clouds.march", "prd07.sky.clouds.resolve", "prd07.sky.clouds.composite"]);
    expect(draws[2]!.renderState!.depthTest).toBe(true);
  });

  it("applies aerial perspective and cloud shadows after opaque when the scene-depth copy exists", () => {
    const device = new MockRenderDevice();
    const depthCopy = device.createRenderTarget({ width: 320, height: 180, depth: "texture" });
    const bb = new Map<string, unknown>([["aura.scene.depth.copy", depthCopy]]);
    const source = { atmosphere: { sky: hillaire({ preset: "golden-hour", aerialPerspective: true, volumetricClouds: true }) } };
    contributor().passes!("background", ctxFor(device, source, bb));
    const late = contributor().passes!("after-opaque", ctxFor(device, source, bb));
    expect(late.map((p) => p.name)).toEqual(["prd07.sky.aerial"]);
    device.beginFrame(320, 180);
    late[0]!.execute({ device, width: 320, height: 180 });
    expect(labelsOf(device.drawCommands)).toEqual(["prd07.sky.aerial.multiply", "prd07.sky.aerial.add"]);
    expect(skyCloudsFrameReport(device).aerialPerspective).toBe("applied");
    // Without the depth copy the frame reports it instead of guessing depth.
    const device2 = new MockRenderDevice();
    const late2 = contributor().passes!("after-opaque", ctxFor(device2, { atmosphere: { sky: hillaire({ aerialPerspective: true }) } }));
    expect(late2.map((p) => p.name)).toEqual(["prd07.sky.late", "prd07.sky.report"]);
    late2[1]!.execute({ device: device2, width: 320, height: 180 });
    expect(skyCloudsFrameReport(device2).aerialPerspective).toBe("depth-unavailable");
    // The sky singleton for the device is shared with environment capture.
    expect(skyPassFor(device).clouds?.source).toBe("sky");
  });
});
