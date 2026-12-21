/**
 * Area-light shadows through the local atlas: real PCSS (blocker search over the emitter's projected size, penumbra-
 * scaled filter) and two-sided panels rendered as two opposite tiles. Covers the CPU mirrors, the bridge packing,
 * caster selection, program selection on both backends, GLSL (glslangValidator) and WGSL (naga) validity, and the
 * WebGL2 mock ForwardPass binding path, plus the no-rect-shadow regression.
 */
import { describe, expect, it, vi } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "@aura3d/engine";
import "../../../packages/engine/src/lanes/prd02";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import { RectAreaLight } from "@aura3d/scene";
import type { CollectedLight } from "@aura3d/rendering";
import {
  AREA_SHADOW_PCSS_FEATURE, AREA_SHADOW_PCSS_GLSL, AREA_SHADOW_PCSS_WGSL, AREA_SHADOW_MAX_PENUMBRA_TEXELS, AREA_SHADOW_MAX_SEARCH_TEXELS,
  areaEmitterHalfExtents, areaEmitterKernelShape, areaEmitterTileAxes, areaPenumbraScale, areaSearchScale, areaShadowLimits,
  areaShadowTapTier, areaShadowUsesPcss
} from "../../../packages/rendering/src/shadows/AreaShadowPcss";
import { bridgeLocalShadows, prd02LocalShadowLights, RECT_SHADOW_HALF_ANGLE } from "../../../packages/rendering/src/shadows/Prd02ShadowBridge";
import { planLocalShadowAtlas } from "../../../packages/rendering/src/shadows/ShadowAtlas";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { Texture } from "../../../packages/rendering/src/Texture";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import type { ProgramFeatures } from "../../../packages/rendering/src/contracts/program";
import type { QrFlags } from "../../../packages/rendering/src/contracts/core";
import { createGeneratedPbrProgram, GENERATED_PBR_MATERIAL_LAYOUT } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { AREA_LIGHT_SHAPES_FEATURE } from "../../../packages/rendering/src/lighting/AreaLightShapes";
import { portableSurface } from "../../../packages/rendering/src/shaders/portableSurface";
import { createProductionRuntimeCollectedLights } from "../../../packages/engine/src/agent-api/compiler/observations";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { lights as lightBuilders } from "../../../packages/engine/src/agent-api/nodes/lights";
import type { AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";

const programFlags: QrFlags = { values: {}, on: () => true };

function rect(extra: Partial<CollectedLight> = {}): CollectedLight {
  return {
    kind: "rect-area", color: [1, 1, 1], intensity: 4, position: [0, 3, 0], direction: [0, -1, 0], right: [1, 0, 0], up: [0, 0, 1],
    range: 0, spotAngle: 0, penumbra: 0, castsShadow: true, layerMask: 0xffffffff, source: new RectAreaLight("panel"), width: 2, height: 1,
    ...extra
  };
}

describe("area PCSS CPU mirrors", () => {
  it("penumbra grows with the occluder-to-receiver gap and is zero at contact", () => {
    expect(areaPenumbraScale(5, 5)).toBe(0);
    expect(areaPenumbraScale(5, 4)).toBeCloseTo(1 / 20, 9);
    expect(areaPenumbraScale(5, 1)).toBeCloseTo(4 / 5, 9);
    expect(areaPenumbraScale(5, 1)).toBeGreaterThan(areaPenumbraScale(5, 4));
    // A wider emitter widens the kernel in proportion: the shader multiplies the unit-depth axes by this scale.
    expect(areaSearchScale(5, 0.2)).toBeCloseTo((5 - 0.2) / (5 * 0.2), 9);
    expect(areaSearchScale(0.1, 0.2)).toBe(0);
  });

  it("emitter half extents and kernel shape per area shape", () => {
    expect(areaEmitterHalfExtents({ width: 2, height: 1 })).toEqual([1, 0.5]);
    expect(areaEmitterHalfExtents({ width: 2, height: 0.2, areaShape: "tube" })).toEqual([1.1, 0.1]);
    expect(areaEmitterKernelShape({ areaShape: "disc" })).toBe(1);
    expect(areaEmitterKernelShape({ areaShape: "sphere" })).toBe(1);
    expect(areaEmitterKernelShape({ areaShape: "tube" })).toBe(0);
    expect(areaEmitterKernelShape({})).toBe(0);
  });

  it("PCSS is the default; explicit pcf softness, hard and vsm keep their filter", () => {
    expect(areaShadowUsesPcss(rect())).toBe(true);
    expect(areaShadowUsesPcss(rect({ localShadow: { filter: "pcss" } }))).toBe(true);
    expect(areaShadowUsesPcss(rect({ localShadow: { softness: 4, sharedTile: true } }))).toBe(true);
    expect(areaShadowUsesPcss(rect({ localShadow: { filter: "pcf", softness: 3 } }))).toBe(false);
    expect(areaShadowUsesPcss(rect({ localShadow: { filter: "hard" } }))).toBe(false);
    expect(areaShadowUsesPcss({ ...rect(), kind: "spot" })).toBe(false);
  });

  it("tap tiers follow quality tiers and authored filterQuality", () => {
    expect(areaShadowTapTier(rect(), true, false)).toBe("economy");
    expect(areaShadowTapTier(rect(), false, true)).toBe("balanced");
    expect(areaShadowTapTier(rect(), false, false)).toBe("quality");
    expect(areaShadowTapTier(rect({ localShadow: { filterQuality: "economy" } }), false, false)).toBe("economy");
    expect(areaShadowLimits(true, 1, "balanced", true)).toEqual([1, AREA_SHADOW_MAX_SEARCH_TEXELS, AREA_SHADOW_MAX_PENUMBRA_TEXELS, 1 + 2]);
    expect(areaShadowLimits(false, 0, "quality", false)).toEqual([0, 0, 0, 0]);
  });

  it("projects the emitter axes through a real spot tile at unit depth", () => {
    const light = rect();
    const plan = planLocalShadowAtlas([{ lightIndex: 0, kind: "spot", size: 256, position: light.position, direction: light.direction, range: 40, outerAngleRadians: RECT_SHADOW_HALF_ANGLE }], 1024);
    const tile = plan.tiles[0]!;
    const matrices = new Float32Array(96); matrices.set(tile.viewProjection, 0);
    const rects = new Float32Array(24); rects.set([0, 0, 0.25, 0.25], 0);
    const axes = areaEmitterTileAxes(matrices, rects, 0, light.position, light.direction, light.right!, light.up!, areaEmitterHalfExtents(light));
    // 120 degree tile: tan(60 deg) of half width at unit depth; 1 m half axis spans 0.5 / tan(60) of the tile UV.
    const expected = (1 / Math.tan(Math.PI / 3)) * 0.5 * 0.25;
    expect(Math.hypot(axes[0], axes[1])).toBeCloseTo(expected, 4);
    expect(Math.hypot(axes[2], axes[3])).toBeCloseTo(expected / 2, 4);
    // The axes are orthogonal in the tile.
    expect(Math.abs(axes[0] * axes[2] + axes[1] * axes[3])).toBeLessThan(1e-6);
  });
});

/** A bridge frame with tiles planned the way ShadowSystem plans them (tile plan, contiguous tiles in light order). */
function bridgeFrame(entries: ReturnType<typeof prd02LocalShadowLights>) {
  const plan = planLocalShadowAtlas(entries.map(({ input }) => ({ lightIndex: input.shadowIndex, kind: input.kind, size: 256, position: input.position, direction: input.direction, range: input.range, outerAngleRadians: input.outerAngleRadians })), 1024);
  const matrices = new Float32Array(96), data = new Float32Array(24);
  const pairs: number[] = [];
  plan.tiles.forEach((tile, i) => {
    matrices.set(tile.viewProjection, i * 16);
    data.set([tile.allocation.x / 1024, tile.allocation.y / 1024, tile.allocation.width / 1024, tile.allocation.height / 1024], i * 4);
    pairs.push(tile.lightIndex, i);
  });
  const atlasTexture = new Texture({ width: 1024, height: 1024, format: "depth24" });
  return { localShadowMatrices: matrices, localShadowData: data, perLightShadowIndex: new Float32Array(pairs), atlasTexture } as unknown as Parameters<typeof bridgeLocalShadows>[0];
}

function sourceOf(collected: readonly CollectedLight[]) {
  return { collectedLights: collected, items: [] } as unknown as Parameters<typeof prd02LocalShadowLights>[0];
}

describe("two-sided panels render two opposite tiles", () => {
  it("prd02LocalShadowLights emits a front and a back entry for a two-sided rect", () => {
    const panel = rect({ twoSided: true });
    const entries = prd02LocalShadowLights(sourceOf([panel]));
    expect(entries).toHaveLength(2);
    expect(entries[0]!.back).toBeUndefined();
    expect(entries[1]!.back).toBe(true);
    expect(entries[0]!.input.direction).toEqual([0, -1, 0]);
    expect(entries[1]!.input.direction).toEqual([-0, 1, -0]);
    expect(entries.map((e) => e.input.shadowIndex)).toEqual([0, 1]);
    // One-sided panels keep one tile (regression).
    expect(prd02LocalShadowLights(sourceOf([rect()]))).toHaveLength(1);
  });

  it("the bridge gives the panel its front slot, the back tile next to it, and marks the front tile", () => {
    const panel = rect({ twoSided: true });
    const entries = prd02LocalShadowLights(sourceOf([panel]));
    const shadows = bridgeLocalShadows(bridgeFrame(entries), entries);
    expect(shadows.slots.get(panel)).toBe(0);
    expect(shadows.pcss).toBeDefined();
    const pcss = shadows.pcss!;
    expect(pcss[4]).toBe(1); // front tile: two-sided marker
    expect(pcss[12]).toBe(0); // back tile: no marker
    // Both tiles carry emitter axes (the back tile mirrors the panel).
    expect(Math.hypot(pcss[0]!, pcss[1]!)).toBeGreaterThan(0);
    expect(Math.hypot(pcss[8]!, pcss[9]!)).toBeGreaterThan(0);
    // Both tiles get receiver tuning.
    expect(shadows.receivers![0]).toBe(1);
    expect(shadows.receivers![4]).toBe(1);
  });

  it("a back tile that is not right after its front tile is dropped (the receiver addresses front + 1)", () => {
    const panel = rect({ twoSided: true });
    const entries = prd02LocalShadowLights(sourceOf([panel]));
    const frame = bridgeFrame(entries) as unknown as { perLightShadowIndex: Float32Array };
    frame.perLightShadowIndex = new Float32Array([0, 0, 1, 3]);
    const shadows = bridgeLocalShadows(frame as unknown as Parameters<typeof bridgeLocalShadows>[0], entries);
    expect(shadows.slots.get(panel)).toBe(0);
    expect(shadows.pcss![4]).toBe(0);
  });

  it("spot / point lights get no pcss rows (regression: their frames are unchanged)", () => {
    const spot: CollectedLight = { ...rect(), kind: "spot", spotAngle: 0.5, range: 10, source: new RectAreaLight("spot") };
    const entries = prd02LocalShadowLights(sourceOf([spot]));
    expect(bridgeLocalShadows(bridgeFrame(entries), entries).pcss).toBeUndefined();
  });

  it("a hard-filtered one-sided panel keeps its regular filter (no pcss rows)", () => {
    const panel = rect({ localShadow: { filter: "hard" } });
    const entries = prd02LocalShadowLights(sourceOf([panel]));
    expect(bridgeLocalShadows(bridgeFrame(entries), entries).pcss).toBeUndefined();
  });

  it("low tier selects economy taps in the limits row", () => {
    const panel = rect();
    const entries = prd02LocalShadowLights(sourceOf([panel]));
    const pcss = bridgeLocalShadows(bridgeFrame(entries), entries, QUALITY_TIERS.low).pcss!;
    expect(pcss[7]).toBe(2 * 2);
  });

  it("compiled scenes: a two-sided lights.rect with shadow is a caster instead of throwing", () => {
    const snapshot = {
      schema: "aura3d-scene-snapshot/1.0", background: "#000000",
      camera: { mode: "orbit", position: [0, 4, 9], target: [0, 0, 0] }, diagnostics: { enabled: false },
      nodes: [{ kind: "primitive", primitive: "box", name: "floor", size: 1 },
        lightBuilders.rect({ position: [0, 2, 0], target: [0, 0, 0], twoSided: true, shadow: true }).toJSON(),
        lightBuilders.rect({ position: [3, 2, 0], target: [3, 0, 0], twoSided: true }).toJSON()]
    } as unknown as AuraSceneSnapshot;
    const collected = createProductionRuntimeCollectedLights(snapshot, resolveQrFlags({ options: ["compiler", "lighting"] }), { hemisphereAsEnvironment: true });
    const rects = collected.filter((light) => light.kind === "rect-area");
    expect(rects).toHaveLength(2);
    expect(rects[0]!.castsShadow).toBe(true);
    expect(rects[0]!.twoSided).toBe(true);
    // An unrequested panel never takes a caster slot.
    expect(rects[1]!.castsShadow).toBe(false);
  });
});

/* ---------------------------------------------------------------------------------------------------- programs */

const lightsAxis = { clustered: false, dir: 0, hemisphere: false, point: 0, rect: 1, spot: 0 } as const;
const shadowsAxis = { cascades: 0, contact: false, localShadows: 6, pcfTaps: 4 } as const;

function glsl(overrides: Partial<ProgramFeatures> = {}) {
  return generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [], environment: "none", lights: lightsAxis, shadows: shadowsAxis, features: {}, ...overrides }), { flags: programFlags });
}
function wgsl(overrides: Partial<ProgramFeatures> = {}) {
  const generated = generateProgramImpl(normalizeProgramFeatures({
    lighting: "lit", doubleSided: true, maps: {}, extensions: [], environment: "none", lights: lightsAxis, shadows: shadowsAxis, features: {}, ...overrides
  }), { flags: programFlags });
  return createGeneratedPbrProgram(generated.descriptor!);
}

const VARIANTS: readonly [string, Partial<ProgramFeatures>][] = [
  ["pcss plain rect", { features: { [AREA_SHADOW_PCSS_FEATURE]: true } }],
  ["pcss shapes", { features: { [AREA_SHADOW_PCSS_FEATURE]: true, [AREA_LIGHT_SHAPES_FEATURE]: true } }],
  ["pcss clustered + spot", { features: { [AREA_SHADOW_PCSS_FEATURE]: true }, lights: { ...lightsAxis, rect: 4, spot: 2, dir: 8, clustered: true } }],
  ["pcss + cascades", { features: { [AREA_SHADOW_PCSS_FEATURE]: true }, lights: { ...lightsAxis, dir: 1 }, shadows: { ...shadowsAxis, cascades: 2 } }]
];

describe("generated programs", () => {
  it("without the feature both backends keep the plain local-shadow call (regression)", () => {
    const g = glsl();
    expect(g.fragment).toContain("a3dAreaShadow = a3dLocalLightShadow(3.0,");
    expect(g.fragment).not.toContain("u_localShadowPcss");
    expect(g.fragment).toContain("sampler2DShadow u_localShadowAtlas");
    const w = wgsl();
    expect(w.fragment).not.toContain("generatedAreaLightShadow");
    expect(w.fragment).toContain("areaShadow = generatedLocalShadow(3.0, areaRight.w");
  });

  it("the feature switches both backends to area PCSS with two-sided tile selection", () => {
    const g = glsl({ features: { [AREA_SHADOW_PCSS_FEATURE]: true } });
    expect(g.fragment).toContain("a3dAreaShadow = a3dAreaLightShadow(");
    expect(g.fragment).toContain("uniform vec4 u_localShadowPcss[12];");
    expect(g.fragment).toContain("uniform highp sampler2D u_localShadowAtlas");
    const shaped = glsl({ features: { [AREA_SHADOW_PCSS_FEATURE]: true, [AREA_LIGHT_SHAPES_FEATURE]: true } });
    expect(shaped.fragment).toContain("a3dAreaLightShadow(u_lightData[i * 6 + 4].w, a3dRectPosition.xyz, normalize(a3dRectNormalRaw)");
    const w = wgsl({ features: { [AREA_SHADOW_PCSS_FEATURE]: true } });
    expect(w.fragment).toContain("fn generatedAreaShadowTile(");
    expect(w.fragment).toContain("areaShadow = generatedAreaLightShadow(areaRight.w");
    expect(w.fragment).toContain("localShadowPcss: array<vec4f, 12>");
  });

  it("the feature without local shadows or rect lights changes nothing", () => {
    expect(glsl({ features: { [AREA_SHADOW_PCSS_FEATURE]: true }, shadows: { ...shadowsAxis, localShadows: 0 } }).fragment).not.toContain("u_localShadowPcss");
    expect(wgsl({ features: { [AREA_SHADOW_PCSS_FEATURE]: true }, lights: { ...lightsAxis, rect: 0, spot: 1 } }).fragment).not.toContain("generatedAreaShadowTile");
  });

  it("the WGSL material block appends localShadowPcss after the earlier fields (existing offsets stay)", () => {
    const members = GENERATED_PBR_MATERIAL_LAYOUT.members!;
    const index = members.findIndex((member) => member.name === "localShadowPcss");
    const member = members[index]!;
    // Only the packed-cascade fields (vsm-packed-cascades.test.ts) follow it.
    expect(members.slice(index + 1).map((next) => next.name)).toEqual(["csmFar2", "csmStart2", "csmNormal2", "csmRadius2", "csmMatrices2", "contactLayout", "contactSlots"]);
    expect(members[index + 1]!.offset).toBe(member.offset + 12 * 16);
  });

  it("shader chunk sources carry the blocker search and the penumbra scale", () => {
    for (const source of [AREA_SHADOW_PCSS_GLSL, AREA_SHADOW_PCSS_WGSL]) {
      expect(source).toContain("(wr - nearW) / (wr * nearW)");
      expect(source).toContain("(wr - wb) / (wb * wr)");
    }
  });

  const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
  it.runIf(glslang).each(VARIANTS)("GLSL compiles: %s", (_label, overrides) => {
    const program = glsl(overrides);
    const dir = mkdtempSync(join(tmpdir(), "a3d-area-pcss-glsl-"));
    try {
      writeFileSync(join(dir, "s.vert"), program.vertex);
      writeFileSync(join(dir, "s.frag"), program.fragment);
      const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
      expect(res.status, `${res.stdout}${res.stderr}`).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  const naga = spawnSync("naga", ["--version"], { encoding: "utf8" }).status === 0;
  it.runIf(naga).each(VARIANTS)("WGSL validates: %s", (_label, overrides) => {
    const program = wgsl(overrides);
    const dir = mkdtempSync(join(tmpdir(), "a3d-area-pcss-wgsl-"));
    try {
      for (const [stage, source] of [["vertex", program.vertex], ["fragment", program.fragment]] as const) {
        const file = join(dir, `${stage}.wgsl`);
        writeFileSync(file, source);
        expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), stage).not.toThrow();
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("portable graph receivers carry area PCSS too", () => {
  it("graph GLSL / WGSL declare the area shadow over the graph helpers", () => {
    expect(portableSurface.localShadowGlsl).toContain("uniform vec4 u_localShadowPcss[12];");
    expect(portableSurface.localShadowGlsl).toContain("float auraGraphAreaLightShadow(");
    expect(portableSurface.localShadowGlsl).not.toContain("a3dLocalShadowClip(");
    expect(portableSurface.localShadowWgsl).toContain("fn auraGraphAreaLightShadow(");
    expect(portableSurface.localShadowWgsl).not.toContain("material.");
    expect(portableSurface.localShadowWgsl).not.toContain("generated");
  });

  const glslang = spawnSync("glslangValidator", ["--version"]).status === 0;
  it.runIf(glslang)("graph GLSL compiles", () => {
    const fragment = `#version 300 es
precision highp float;
precision highp int;
${portableSurface.localShadowGlsl}
out vec4 color;
void main() { color = vec4(auraGraphAreaLightShadow(1.0, vec3(0.0, 3.0, 0.0), vec3(0.0, -1.0, 0.0), vec3(0.0), vec3(0.0, 1.0, 0.0), vec3(0.0, 1.0, 0.0))); }`;
    const dir = mkdtempSync(join(tmpdir(), "a3d-area-pcss-graph-"));
    try {
      writeFileSync(join(dir, "s.frag"), fragment);
      const res = spawnSync("glslangValidator", [join(dir, "s.frag")], { encoding: "utf8" });
      expect(res.status, `${res.stdout}${res.stderr}`).toBe(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  const naga = spawnSync("naga", ["--version"], { encoding: "utf8" }).status === 0;
  it.runIf(naga)("graph WGSL validates", () => {
    const source = `struct Aura {
  u_localShadowMatrices: array<mat4x4f, 6>, u_localShadowReceivers: array<vec4f, 6>, u_localShadowRects: array<vec4f, 6>,
  u_localShadowTexelScale: array<vec4f, 2>, u_localShadowParams: vec4f, u_localShadowAtlasTexel: vec2f, u_localShadowPcss: array<vec4f, 12>,
};
@group(0) @binding(0) var<uniform> aura: Aura;
@group(0) @binding(1) var u_localShadowAtlasTexture: texture_2d<f32>;
@group(0) @binding(2) var u_localShadowAtlasSampler: sampler;
${portableSurface.localShadowWgsl}
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  return vec4f(auraGraphAreaLightShadow(1.0, vec3f(0.0, 3.0, 0.0), vec3f(0.0, -1.0, 0.0), vec3f(0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, 1.0, 0.0), p.xy));
}`;
    const dir = mkdtempSync(join(tmpdir(), "a3d-area-pcss-graph-wgsl-"));
    try {
      const file = join(dir, "g.wgsl");
      writeFileSync(file, source);
      expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" })).not.toThrow();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("WebGL2 mock device: ForwardPass selects area PCSS and binds the raw atlas + pcss rows", () => {
  async function draw(withPcss: boolean) {
    const { MockRenderDevice } = await import("../../../packages/rendering/src/RenderDevice");
    const { createTrustedQrFlags } = await import("../../../packages/rendering/src/contracts/core");
    const { setRendererQrFlags } = await import("../../../packages/rendering/src/renderer/FrameGraph");
    const { createPrimitiveGeometry } = await import("../../../packages/rendering/src/geometry/Primitives");
    const { PBRMaterial } = await import("../../../packages/rendering/src/PBRMaterial");
    const { ForwardPass } = await import("../../../packages/rendering/src/ForwardPass");
    const { TextureBinding } = await import("../../../packages/rendering/src/TextureBinding");
    const { Sampler } = await import("../../../packages/rendering/src/Sampler");
    const device = new MockRenderDevice();
    const programs = vi.spyOn(device, "createShaderProgram");
    setRendererQrFlags(createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true, A3D_QR_MATERIALS: true, A3D_QR_LIGHTING: true }), device);
    const geometry = createPrimitiveGeometry("box", undefined, { primitiveSegments: "full" });
    const material = new PBRMaterial({ name: "area-shadow-receiver" });
    const light = rect({ twoSided: true });
    const atlas = new Texture({ width: 16, height: 16, format: "depth24" });
    const raw = new TextureBinding({ name: "u_localShadowAtlas", texture: atlas, required: true, sampler: new Sampler({ minFilter: "nearest", magFilter: "nearest" }) });
    const compare = new TextureBinding({ name: "u_localShadowAtlas", texture: atlas, required: true, sampler: new Sampler({ minFilter: "linear", magFilter: "linear", compare: "less-equal" }) });
    const pcss = new Float32Array(48); pcss.set([0.05, 0, 0, 0.025, 1, 32, 40, 0], 0);
    const shadowMap = { texture: new TextureBinding({ name: "unused-shadow", required: false }), lightMatrix: new Float32Array(16), strength: 0,
      localShadows: { slots: new Map([[light, 0]]), texture: compare, rawTexture: raw, atlasSize: 16, matrices: new Float32Array(96), rects: new Float32Array(24),
        texelScale: new Float32Array(8), strength: 1, biasTexels: 1, slopeBiasTexels: 1, normalBiasTexels: 1, ...(withPcss ? { pcss } : {}) } };
    try {
      device.beginFrame(8, 8);
      new ForwardPass({ items: [{ geometry, material }], lights: [light], shadowMap }).execute({ device, width: 8, height: 8 });
      const command = device.drawCommands.at(-1)!;
      const fragment = programs.mock.calls.map(([source]) => source.fragment).find((source) => source.includes("a3dRect")) ?? "";
      return { command, fragment, raw, compare, pcss };
    } finally { material.dispose(); geometry.dispose(); atlas.dispose(); device.dispose(); }
  }

  it("binds the raw atlas and the pcss rows when the bridge provides them", async () => {
    const { command, fragment, raw, pcss } = await draw(true);
    expect(fragment).toContain("a3dAreaLightShadow(");
    expect(command.uniforms!.get("u_localShadowAtlas")).toBe(raw);
    expect(command.uniforms!.get("u_localShadowPcss")).toBe(pcss);
    expect((command.uniforms!.get("u_lightData") as Float32Array)[19]).toBe(1);
  });

  it("without pcss rows the program and bindings are the pre-existing ones (regression)", async () => {
    const { command, fragment, compare } = await draw(false);
    expect(fragment).not.toContain("a3dAreaLightShadow(");
    expect(command.uniforms!.get("u_localShadowAtlas")).toBe(compare);
    expect(command.uniforms!.has("u_localShadowPcss")).toBe(false);
  });
});
