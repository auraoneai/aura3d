/**
 * lights.area shapes / textured / anisotropic (AUDIT row 13): builder → node → collected light → packed uniforms,
 * program selection and sources (GLSL + WGSL), GLSL compile (glslangValidator), WGSL validation (naga), the CPU
 * mirror of the shader silhouette integral against the Heitz LTC reference, and the plain-rect regression.
 */
import { describe, expect, it, vi } from "vitest";
import { spawnSync, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "@aura3d/engine";
import "../../../packages/engine/src/lanes/prd02";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import "../../../packages/rendering/src/lanes/prd04";
import { RectAreaLight } from "@aura3d/scene";
import type { CollectedLight } from "@aura3d/rendering";
import { lightsArea } from "../../../packages/engine/src/agent-api/packs/nextGenLighting";
import { createProductionRuntimeCollectedLights } from "../../../packages/engine/src/agent-api/compiler/observations";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";
import type { AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";
import { LightUniforms } from "../../../packages/rendering/src/LightUniforms";
import {
  AREA_LIGHT_SHAPES_FEATURE, AREA_LIGHT_TEXTURE_FEATURE, areaLightProgramFeatures, areaLightSilhouetteFormFactor, AREA_SHAPE_CELL_SPAN,
  packedAreaLightFlags, resetAreaLightTextureWarnings, resolveAreaLightTextures
} from "../../../packages/rendering/src/lighting/AreaLightShapes";
import { evaluateLtcAreaLight, normalizeAreaLightSpec, type LtcAreaLightShape } from "../../../packages/rendering/src/lighting/LtcAreaLights";
import { Texture } from "../../../packages/rendering/src/Texture";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import type { ProgramFeatures } from "../../../packages/rendering/src/contracts/program";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";
import { createGeneratedPbrProgram } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { forwardShadedLights } from "../../../packages/rendering/src/ForwardPass";

const FLAGS = resolveQrFlags({ options: ["compiler", "lighting"] });
const programFlags: QrFlags = { values: {}, on: () => true };

function collect(nodes: readonly unknown[]): readonly CollectedLight[] {
  const snapshot = {
    schema: "aura3d-scene-snapshot/1.0", background: "#000000",
    camera: { mode: "orbit", position: [0, 4, 9], target: [0, 0, 0] }, diagnostics: { enabled: false },
    nodes: [{ kind: "primitive", primitive: "box", name: "floor", size: 1 }, ...nodes]
  } as unknown as AuraSceneSnapshot;
  return createProductionRuntimeCollectedLights(snapshot, FLAGS, { hemisphereAsEnvironment: true });
}
const rectOf = (lights: readonly CollectedLight[]) => lights.find((light) => light.kind === "rect-area")!;
const nodeOf = (builder: { toJSON(): unknown }) => builder.toJSON() as Record<string, unknown>;

describe("lights.area → node → collected light → packed uniforms", () => {
  const base = { position: [0, 3, 0] as const, direction: [0, -1, 0] as const, intensity: 5 };

  it("a plain rect keeps its cheap packing (up.w 0) and draws its width along the authored right axis", () => {
    const node = nodeOf(lightsArea({ ...base, shape: "rect", size: [2, 1] }));
    expect(node.light).toBe("rect");
    expect(node.areaShape).toBeUndefined();
    expect(node.anisotropy).toBeUndefined();
    const light = rectOf(collect([node]));
    // Facing straight down, the frame used to fall back to one that swapped width and height.
    const down = rectOf(collect([nodeOf(lightsArea({ ...base, shape: "rect", size: [2, 0.6], direction: [0, -1, 0], up: [0, 0, 1] }))]));
    expect(Math.abs(LightUniforms.pack([down]).data[16]!)).toBeCloseTo(1, 6);
    expect(light.areaShape).toBeUndefined();
    expect(light.width).toBe(2);
    expect(light.height).toBe(1);
    const data = LightUniforms.pack([light]).data;
    expect(data[23]).toBe(0);
    expect(Math.hypot(data[20]!, data[21]!, data[22]!)).toBeCloseTo(1, 6);
    expect(areaLightProgramFeatures([light])).toEqual({});
  });

  it.each([
    ["disc", [0.5, 0.25], [1, 0.5], 1],
    ["sphere", [0.3, 0.3], [0.6, 0.6], 2],
    ["tube", [2, 0.1], [2, 0.2], 3]
  ] as const)("%s packs its bounding rectangle and shape code", (shape, size, packed, code) => {
    const node = nodeOf(lightsArea({ ...base, shape, size }));
    expect(node.areaShape).toBe(shape);
    expect(node.width).toBeCloseTo(packed[0], 6);
    expect(node.height).toBeCloseTo(packed[1], 6);
    const light = rectOf(collect([node]));
    expect(light.areaShape).toBe(shape);
    expect(light.width).toBeCloseTo(packed[0], 6);
    expect(light.height).toBeCloseTo(packed[1], 6);
    const data = LightUniforms.pack([light]).data;
    expect(data[11]).toBe(3);
    expect(data[12]).toBeCloseTo(packed[0], 6);
    expect(data[13]).toBeCloseTo(packed[1], 6);
    expect(data[23]).toBe(2 * code);
    expect(packedAreaLightFlags({ ...light, twoSided: true })).toBe(1 + 2 * code);
    expect(areaLightProgramFeatures([light])).toEqual({ [AREA_LIGHT_SHAPES_FEATURE]: true });
  });

  it("a tube's axis is the builder's right axis and survives into the packed right vector", () => {
    const builder = lightsArea({ ...base, shape: "tube", size: [3, 0.1], up: [0, 0, 1] });
    const light = rectOf(collect([nodeOf(builder)]));
    const right = builder.spec.right;
    expect(light.right![0]).toBeCloseTo(right[0], 5);
    expect(light.right![1]).toBeCloseTo(right[1], 5);
    expect(light.right![2]).toBeCloseTo(right[2], 5);
  });

  it("anisotropy packs as the length of up (2 + a) and selects the area program", () => {
    const node = nodeOf(lightsArea({ ...base, shape: "rect", size: [2, 1], anisotropic: true, anisotropy: 0.6 }));
    expect(node.anisotropy).toBe(0.6);
    const light = rectOf(collect([node]));
    expect(light.anisotropy).toBe(0.6);
    const data = LightUniforms.pack([light]).data;
    expect(Math.hypot(data[20]!, data[21]!, data[22]!)).toBeCloseTo(2.6, 5);
    expect(data[23]).toBe(0);
    expect(areaLightProgramFeatures([light])).toEqual({ [AREA_LIGHT_SHAPES_FEATURE]: true });
    // anisotropic: true without a value uses the documented default 0.5.
    expect(nodeOf(lightsArea({ ...base, shape: "rect", size: [1, 1], anisotropic: true })).anisotropy).toBe(0.5);
  });

  it("a textured light carries its live texture, sets the texture flag and selects the texture program", () => {
    const handle = texture.data({ width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]), format: "rgba8", colorSpace: "linear" });
    const node = nodeOf(lightsArea({ ...base, shape: "disc", size: [0.5, 0.5], textured: handle }));
    expect(node.areaTexture).toBe(handle);
    const light = rectOf(collect([node]));
    expect(light.areaTexture?.texture).toBeInstanceOf(Texture);
    expect(light.areaTexture!.averageColor[0]).toBeCloseTo(0.5, 3);
    expect(light.areaTexture!.averageColor[2]).toBeCloseTo(0.5, 3);
    expect(LightUniforms.pack([light]).data[23]).toBe(2 + 8);
    expect(areaLightProgramFeatures([light])).toEqual({ [AREA_LIGHT_SHAPES_FEATURE]: true, [AREA_LIGHT_TEXTURE_FEATURE]: true });
  });

  it("a disposed / missing texture handle fails loudly instead of rendering untextured", () => {
    const node = { ...nodeOf(lightsArea({ ...base, shape: "rect", size: [1, 1] })), areaTexture: { kind: "aura-texture-ref", id: "gone" } };
    expect(() => collect([node])).toThrow(/AREA_LIGHT_TEXTURE_UNAVAILABLE/);
  });
});

describe("more textured area lights than texture slots", () => {
  function textured(name: string, shape: "rect" | "sphere" = "rect"): CollectedLight {
    const tex = new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]), format: "rgba8" });
    return {
      kind: "rect-area", color: [1, 1, 1], intensity: 1, position: [0, 2, 0], direction: [0, -1, 0], range: 0,
      spotAngle: 0, penumbra: 0, castsShadow: false, layerMask: 1, source: new RectAreaLight(name), width: 1, height: 1,
      areaShape: shape, areaTexture: { texture: tex, averageColor: [0.2, 0.4, 0.8] }
    };
  }

  it("keeps the first texture and replaces the others by their average colour with a one-time warning", () => {
    resetAreaLightTextureWarnings();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const lights = [textured("a"), textured("b"), textured("ball", "sphere")];
    const resolved = resolveAreaLightTextures(lights);
    expect(resolved[0]).toBe(lights[0]);
    expect(resolved[1]!.areaTexture).toBeUndefined();
    expect(resolved[1]!.color).toEqual([0.2, 0.4, 0.8]);
    expect(resolved[2]!.areaTexture).toBeUndefined();
    resolveAreaLightTextures(lights);
    const messages = warn.mock.calls.map((call) => String(call[0]));
    expect(messages.filter((m) => m.startsWith("AREA_LIGHT_TEXTURE_LIMIT")).length).toBe(1);
    expect(messages.filter((m) => m.startsWith("AREA_LIGHT_TEXTURE_SHAPE")).length).toBe(1);
    // The forward pass applies the same resolution to the lights it shades.
    expect(forwardShadedLights(lights, undefined)[1]!.areaTexture).toBeUndefined();
    warn.mockRestore();
  });

  it("returns the light list itself when nothing is textured (regression: no copies, same identity)", () => {
    const plain: CollectedLight[] = [{ ...textured("x"), areaTexture: undefined, areaShape: undefined }];
    expect(resolveAreaLightTextures(plain)).toBe(plain);
    expect(forwardShadedLights(plain, undefined)).toBe(plain);
  });
});

describe("shader silhouette integral vs the Heitz LTC reference (diffuse form factor)", () => {
  const surface = { position: [0.3, 0, 0.2] as const, normal: [0, 1, 0] as const, viewDir: [0, 0.6, 0.8] as const, roughness: 0.5 };
  const cases: readonly { shape: LtcAreaLightShape; size: readonly [number, number]; position: readonly [number, number, number] }[] = [
    { shape: "rect", size: [1.2, 0.8], position: [0, 2, 0] },
    { shape: "disc", size: [0.6, 0.4], position: [0, 2, 0] },
    { shape: "sphere", size: [0.4, 0.4], position: [0.5, 1.5, -0.3] },
    { shape: "tube", size: [2, 0.08], position: [0, 1.6, 0] }
  ];
  it.each(cases)("$shape", ({ shape, size, position }) => {
    const spec = normalizeAreaLightSpec({ shape, position, direction: [0, -1, 0], up: [0, 0, 1], size });
    const reference = evaluateLtcAreaLight({ ...surface, diffuseColor: [1, 1, 1], specularF0: [0, 0, 0] }, spec).diffuseFormFactor;
    const packedSize: [number, number] = shape === "rect" ? [size[0], size[1]] : shape === "disc" ? [2 * size[0], 2 * size[1]]
      : shape === "tube" ? [size[0], 2 * size[1]] : [2 * size[0], 2 * size[0]];
    const mirror = areaLightSilhouetteFormFactor({ shape, position, normal: spec.direction, right: spec.right, up: spec.up, size: packedSize }, surface.position, surface.normal);
    expect(reference).toBeGreaterThan(0);
    // The LTC tube is a line integral with half-sphere caps and the disc a 16-gon: agreement within 12 %.
    expect(Math.abs(mirror - reference) / reference).toBeLessThan(0.12);
  });

  it("a sphere's silhouette disc matches the exact point-to-sphere form factor", () => {
    // Exact irradiance from a uniform sphere above a facing plane at distance d: (R / d)^2 (form factor).
    const R = 0.5, d = 2;
    const mirror = areaLightSilhouetteFormFactor({ shape: "sphere", position: [0, d, 0], normal: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1], size: [2 * R, 2 * R] }, [0, 0, 0], [0, 1, 0], 384);
    expect(mirror).toBeCloseTo((R / d) ** 2, 2);
  });
});

/* ---------------------------------------------------------------------------------------------------- programs */

const lightsAxis = { clustered: false, dir: 0, hemisphere: false, point: 0, rect: 1, spot: 0 } as const;
const shadowsAxis = { cascades: 0, contact: false, localShadows: 0, pcfTaps: 4 } as const;

function glslFeatures(overrides: Partial<ProgramFeatures> = {}): ProgramFeatures {
  return normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], environment: "none", lights: lightsAxis, shadows: shadowsAxis, features: {}, ...overrides });
}

function wgslProgram(overrides: Partial<ProgramFeatures> = {}) {
  const generated = generateProgramImpl(normalizeProgramFeatures({
    lighting: "lit", doubleSided: true, maps: {}, extensions: [], environment: "none", lights: lightsAxis, shadows: shadowsAxis, features: {}, ...overrides
  }), { flags: programFlags });
  return createGeneratedPbrProgram(generated.descriptor!);
}

const VARIANTS: readonly [string, Partial<ProgramFeatures>][] = [
  ["shapes", { features: { [AREA_LIGHT_SHAPES_FEATURE]: true } }],
  ["shapes+texture", { features: { [AREA_LIGHT_SHAPES_FEATURE]: true, [AREA_LIGHT_TEXTURE_FEATURE]: true } }],
  ["shapes+texture+local shadows", { features: { [AREA_LIGHT_SHAPES_FEATURE]: true, [AREA_LIGHT_TEXTURE_FEATURE]: true }, lights: { ...lightsAxis, point: 1 }, shadows: { ...shadowsAxis, localShadows: 6 } }],
  ["shapes clustered", { features: { [AREA_LIGHT_SHAPES_FEATURE]: true }, lights: { ...lightsAxis, rect: 4, dir: 8, clustered: true } }],
  ["plain rect + local shadows", { lights: { ...lightsAxis, spot: 1 }, shadows: { ...shadowsAxis, localShadows: 6 } }]
];

describe("generated programs", () => {
  it("plain rect GLSL / WGSL carry no area-shape code (regression)", () => {
    const glsl = generateProgramImpl(glslFeatures(), { flags: programFlags });
    expect(glsl.fragment).not.toContain("a3dAreaCoverage");
    expect(glsl.fragment).not.toContain("u_areaLightTexture");
    expect(glsl.fragment).toContain("a3dRectSampleArea");
    const wgsl = wgslProgram();
    expect(wgsl.fragment).not.toContain("generatedAreaFrame");
    expect(wgsl.resources.some((r) => r.uniform === "u_areaLightTexture")).toBe(false);
  });

  it("the shapes feature switches both backends to the silhouette integral; texture only when selected", () => {
    const glsl = generateProgramImpl(glslFeatures({ features: { [AREA_LIGHT_SHAPES_FEATURE]: true } }), { flags: programFlags });
    expect(glsl.fragment).toContain("a3dAreaRowHalf(a3dAreaShape");
    expect(glsl.fragment).toContain("a3dAreaAnisoRatio");
    expect(glsl.fragment).not.toContain("u_areaLightTexture");
    const textured = generateProgramImpl(glslFeatures({ features: { [AREA_LIGHT_SHAPES_FEATURE]: true, [AREA_LIGHT_TEXTURE_FEATURE]: true } }), { flags: programFlags });
    expect(textured.fragment).toContain("uniform sampler2D u_areaLightTexture;");
    expect(textured.fragment).toContain("textureLod(u_areaLightTexture");
    const wgsl = wgslProgram({ features: { [AREA_LIGHT_SHAPES_FEATURE]: true, [AREA_LIGHT_TEXTURE_FEATURE]: true } });
    expect(wgsl.fragment).toContain("generatedAreaFrame(");
    expect(wgsl.fragment).toContain("generatedAreaAnisoRatio(");
    expect(wgsl.fragment).toContain("textureSampleLevel(u_areaLightTextureTexture");
    expect(wgsl.resources.some((r) => r.uniform === "u_areaLightTexture")).toBe(true);
  });

  it("no sample falls outside the silhouette, and lights that cannot reach the surface are skipped", () => {
    const glsl = generateProgramImpl(glslFeatures({ features: { [AREA_LIGHT_SHAPES_FEATURE]: true } }), { flags: programFlags }).fragment;
    const wgsl = wgslProgram({ features: { [AREA_LIGHT_SHAPES_FEATURE]: true } }).fragment;
    expect(glsl).not.toContain("Cover <= 0.0");
    expect(wgsl).not.toContain("cover <= 0.0");
    expect(glsl).toContain("if (dot(rectDelta, N) + a3dAreaReach <= 0.0) continue;");
    expect(wgsl).toContain("if (dot(delta, n) + areaReach <= 0.0) { continue; }");
    // Same rows as the shaders for a rough floor under a disc: rows of the disc at the shared cell span, against the
    // dense silhouette integral.
    const node = (index: number) => Math.floor(index / 2) + (index & 1 ? 0.78867513459 : 0.21132486541);
    const axis = (half: number, focus: number, scale: number): [number, number][] => {
      const f = Math.max(-half, Math.min(half, focus)), start = -Math.asinh((half + f) / scale), extent = Math.asinh((half - f) / scale) - start;
      const count = 2 * Math.max(1, Math.ceil(extent / AREA_SHAPE_CELL_SPAN)), step = extent * 2 / count;
      return Array.from({ length: count }, (_, i) => { const q = start + node(i) * step; return [f + scale * Math.sinh(q), scale * Math.cosh(q) * step * 0.5]; });
    };
    for (const [x, height, roughness] of [[0, 2.2, 1], [1.4, 1.2, 0.6], [2.5, 0.8, 0.5]] as const) {
      const radius = 0.6, scale = height * Math.min(1, 2 * roughness * roughness);
      let sum = 0, samples = 0;
      for (const [v, wv] of axis(radius, 0, scale)) for (const [u, wu] of axis(Math.sqrt(radius * radius - v * v), x, scale)) {
        const d2 = (u - x) ** 2 + v * v + height * height;
        sum += wu * wv * height * height / (d2 * d2); samples += 1;
      }
      const exact = areaLightSilhouetteFormFactor({ shape: "disc", position: [0, height, 0], normal: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1], size: [2 * radius, 2 * radius] }, [x, 0, 0], [0, 1, 0], 512);
      expect(Math.abs(sum / Math.PI / exact - 1), `x ${x}`).toBeLessThan(0.06);
      expect(samples).toBeLessThanOrEqual(24);
    }
  });

  it("local-shadowed programs shadow each rect light once (call shape shared with the local-shadow lane)", () => {
    const glsl = generateProgramImpl(glslFeatures({ features: { [AREA_LIGHT_SHAPES_FEATURE]: true }, lights: { ...lightsAxis, point: 1 }, shadows: { ...shadowsAxis, localShadows: 6 } }), { flags: programFlags });
    expect(glsl.fragment).toContain("a3dAreaShadow = a3dLocalLightShadow(3.0,");
    const wgsl = wgslProgram({ lights: { ...lightsAxis, point: 1 }, shadows: { ...shadowsAxis, localShadows: 6 } });
    expect(wgsl.fragment).toContain("areaShadow = generatedLocalShadow(3.0, areaRight.w");
  });

  const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
  it.runIf(glslang).each(VARIANTS)("GLSL compiles: %s", (_label, overrides) => {
    const program = generateProgramImpl(glslFeatures(overrides), { flags: programFlags });
    const dir = mkdtempSync(join(tmpdir(), "a3d-area-glsl-"));
    try {
      writeFileSync(join(dir, "s.vert"), program.vertex);
      writeFileSync(join(dir, "s.frag"), program.fragment);
      const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
      expect(res.status, `${res.stdout}${res.stderr}`).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  const naga = spawnSync("naga", ["--version"], { encoding: "utf8" }).status === 0;
  it.runIf(naga).each(VARIANTS)("WGSL validates: %s", (_label, overrides) => {
    const program = wgslProgram(overrides);
    const dir = mkdtempSync(join(tmpdir(), "a3d-area-wgsl-"));
    try {
      for (const [stage, source] of [["vertex", program.vertex], ["fragment", program.fragment]] as const) {
        const file = join(dir, `${stage}.wgsl`);
        writeFileSync(file, source);
        expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), stage).not.toThrow();
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("WebGL2 mock device: ForwardPass selects, binds and packs area lights", () => {
  async function draw(light: CollectedLight) {
    const { MockRenderDevice } = await import("../../../packages/rendering/src/RenderDevice");
    const { createTrustedQrFlags } = await import("../../../packages/rendering/src/contracts/core");
    const { setRendererQrFlags } = await import("../../../packages/rendering/src/renderer/FrameGraph");
    const { createPrimitiveGeometry } = await import("../../../packages/rendering/src/geometry/Primitives");
    const { PBRMaterial } = await import("../../../packages/rendering/src/PBRMaterial");
    const { ForwardPass } = await import("../../../packages/rendering/src/ForwardPass");
    const device = new MockRenderDevice();
    const programs = vi.spyOn(device, "createShaderProgram");
    setRendererQrFlags(createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_MATERIALS: true, A3D_QR_LIGHTING: true }), device);
    const geometry = createPrimitiveGeometry("box", undefined, { primitiveSegments: "full" });
    const material = new PBRMaterial({ name: "area-receiver" });
    try {
      device.beginFrame(8, 8);
      new ForwardPass({ items: [{ geometry, material }], lights: [light] }).execute({ device, width: 8, height: 8 });
      const command = device.drawCommands.at(-1)!;
      const fragment = programs.mock.calls.map(([source]) => source.fragment).find((source) => source.includes("a3dRect")) ?? "";
      return { command, fragment, data: command.uniforms!.get("u_lightData") as Float32Array };
    } finally { material.dispose(); geometry.dispose(); device.dispose(); }
  }
  const baseLight = (extra: Partial<CollectedLight>): CollectedLight => ({
    kind: "rect-area", color: [1, 1, 1], intensity: 4, position: [0, 2, 0], direction: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1],
    range: 0, spotAngle: 0, penumbra: 0, castsShadow: false, layerMask: 0xffffffff, source: new RectAreaLight("area"), width: 1, height: 1, ...extra
  });

  it("plain rect: plain program, plain packing", async () => {
    const { fragment, data } = await draw(baseLight({}));
    expect(fragment).toContain("a3dRectSampleArea");
    expect(fragment).not.toContain("a3dAreaCoverage");
    expect(data[23]).toBe(0);
  });

  it("textured disc: area program with the emission texture bound", async () => {
    const tex = new Texture({ width: 2, height: 2, data: new Uint8Array(16).fill(255), format: "rgba8" });
    const { command, fragment, data } = await draw(baseLight({ areaShape: "disc", areaTexture: { texture: tex, averageColor: [1, 1, 1] } }));
    expect(fragment).toContain("a3dAreaRowHalf(a3dAreaShape");
    expect(fragment).toContain("uniform sampler2D u_areaLightTexture;");
    expect(data[23]).toBe(2 + 8);
    const binding = command.uniforms!.get("u_areaLightTexture") as { texture?: Texture };
    expect(binding?.texture).toBe(tex);
  });
});
