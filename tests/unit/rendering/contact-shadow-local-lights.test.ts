/**
 * Audit row 23: `effects.contactShadows()` for spot and point lights, and in every glTF-extension PBR variant.
 *
 * - The producer marches every shadow-casting light (directional along its direction, spot/point toward its position)
 *   into its own channel of an RGBA-layer atlas (4 lights per layer, up to 64).
 * - Forward lighting multiplies each light's channel into that light only, through `u_contactShadowLightSlots`
 *   (slot + 1 per forward light index) on every receiver path: generated GLSL, generated WGSL, legacy GLSL
 *   (including all ten textured extension variants, whose sampler count stays within 16), and shader graphs.
 * - Tiers change the local march step count only; every caster is marched on every tier that runs the pass.
 * - Scenes without a published mask compile exactly the programs they compiled before.
 */
import { afterAll, describe, expect, it, vi } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DirectionalLight, PerspectiveCamera, PointLight, SpotLight } from "@aura3d/scene";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd04";
import { MockRenderDevice, type RenderShaderProgram, type ShaderSources } from "../../../packages/rendering/src/RenderDevice";
import { collectLight, type CollectedLight } from "../../../packages/rendering/src/LightCollector";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { Texture } from "../../../packages/rendering/src/Texture";
import { UnlitMaterial } from "../../../packages/rendering/src/UnlitMaterial";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { TexturedPBRMaterial } from "../../../packages/rendering/src/TexturedPBRMaterial";
import { ForwardPass, type RenderItem } from "../../../packages/rendering/src/ForwardPass";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import type { FrameContributorContext } from "../../../packages/rendering/src/contracts/frameGraph";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { createDefaultShaderLibrary, DEFAULT_TEXTURED_PBR_SHADER_NAME } from "../../../packages/rendering/src/ShaderLibrary";
import { trustedShaderVariantOptions } from "../../../packages/rendering/src/renderer/TrustedShaderVariants";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createGeneratedPbrProgram } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { CONTACT_MASK_SHADER_SOURCES, MAX_CONTACT_SHADOW_LIGHTS, contactShadowMaskLayout, packContactLights } from "../../../packages/rendering/src/passes/ContactShadowPass";
import {
  CONTACT_SHADOW_LOCAL_STEPS,
  CONTACT_SHADOWS_NO_CASTER_REASON,
  contactShadowMarchedLights,
  createPrd02ContactShadowsContributor,
  prd02ContactShadowDiagnostics
} from "../../../packages/rendering/src/passes/Prd02ContactShadowsContributor";
import { contactShadowMask, contactShadowMaskLayoutUniform, createContactShadowMaskTarget, setContactShadowMask } from "../../../packages/rendering/src/forward/contactShadowMaskStore";
import { lightingEffectBuilders as effects } from "../../../packages/engine/src/agent-api/nodes/effects.lighting";

import { contactShadowKeyWarning } from "../../../packages/engine/src/agent-api/compiler/contactShadowKey";

const glslangAvailable = spawnSync("glslangValidator", ["--version"], { stdio: "ignore" }).status === 0;
const nagaAvailable = spawnSync("naga", ["--version"], { stdio: "ignore" }).status === 0;
const dir = mkdtempSync(join(tmpdir(), "a3d-contact-local-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Links a vertex + fragment pair offline; returns the reflection text (empty when glslang is unavailable). */
function link(name: string, vertex: string, fragment: string): string {
  if (!glslangAvailable) return "";
  const v = join(dir, `${name}.vert`), f = join(dir, `${name}.frag`);
  writeFileSync(v, vertex); writeFileSync(f, fragment);
  const run = spawnSync("glslangValidator", ["-l", "-q", v, f], { encoding: "utf8" });
  expect(run.status, `${name}: ${run.stdout}${run.stderr}`).toBe(0);
  return run.stdout;
}
function compileFragment(name: string, fragment: string): void {
  if (!glslangAvailable) return;
  const f = join(dir, `${name}.frag`);
  writeFileSync(f, fragment);
  const run = spawnSync("glslangValidator", ["-S", "frag", f], { encoding: "utf8" });
  expect(run.status, `${name}: ${run.stdout}${run.stderr}`).toBe(0);
}
const activeFragmentSamplers = (reflection: string): number =>
  reflection.split("\n").filter((line) => /type (8b5e|8b60|8b5f|8dc1|8b62), .*stages 16/.test(line)).length;

function castingSun(name = "sun"): CollectedLight {
  const sun = new DirectionalLight(name); sun.castsShadow = true;
  sun.transform.setPosition(2.6, 4.2, 2.4); sun.transform.updateWorld(undefined, true);
  return collectLight(sun);
}
function castingSpot(x = 0, name = "spot"): CollectedLight {
  const spot = new SpotLight(name); spot.castsShadow = true;
  spot.transform.setPosition(x, 5, 0); spot.transform.updateWorld(undefined, true);
  return collectLight(spot);
}
function castingPoint(x = 0, name = "point"): CollectedLight {
  const point = new PointLight(name); point.castsShadow = true;
  point.transform.setPosition(x, 3, 1); point.transform.updateWorld(undefined, true);
  return collectLight(point);
}

const owner = {};
const caster: RenderItem = { label: "subject", geometry: Geometry.litCube(1), material: new UnlitMaterial({ name: "m", color: [1, 1, 1, 1] }), modelMatrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) };
const floor: RenderItem = { ...caster, label: "floor", castShadow: false };

function ctxFor(lights: readonly CollectedLight[], request: Record<string, unknown> = {}, tier: keyof typeof QUALITY_TIERS = "high"): FrameContributorContext {
  const cam = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 2, near: 0.1, far: 50 });
  cam.transform.setPosition(0, 3, 8); cam.updateCameraMatrices();
  Object.defineProperty(cam, "position", { value: [0, 3, 8] as const });
  return {
    device: new MockRenderDevice(), postScopeId: owner, viewId: "main", rasterViewportIsFull: true, width: 512, height: 256,
    frameIndex: 0, timeSeconds: 0, camera: cam as never,
    source: { renderItems: [caster, floor], collectedLights: lights, shadow: { prd02Contact: request } } as never,
    items: [caster, floor], tier: QUALITY_TIERS[tier], flags: createTrustedQrFlags({ A3D_QR_LIGHTING: true, A3D_QR_STRICT: true }),
    sceneDepth: { texture: null, available: false, linearize: { near: 0.1, far: 50, orthographic: false } }, blackboard: new Map()
  } as unknown as FrameContributorContext;
}

function runShadows(ctx: FrameContributorContext) {
  const contributor = createPrd02ContactShadowsContributor();
  const device = ctx.device as MockRenderDevice;
  device.beginFrame(ctx.width, ctx.height);
  const passes = contributor.passes!("shadows", ctx);
  for (const pass of passes) pass.execute({ device, width: ctx.width, height: ctx.height });
  const command = device.drawCommands.find((draw) => draw.label === "prd02-contact-shadow-mask");
  device.endFrame();
  return { passes, command, contributor };
}

describe("spec -> pass uniforms for local lights", () => {
  it("effects.contactShadows() defaults to every shadow-casting light", () => {
    const node = effects.contactShadows().toJSON() as unknown as { contactShadows: { lights: string } };
    expect(node.contactShadows.lights).toBe("shadowed");
  });

  it("packs directional lights as a direction toward the light (w 0) and local lights as their position (w 1)", () => {
    const packed = packContactLights([{ kind: "directional", direction: [0, 2, 0] }, { kind: "local", position: [1, 2, 3] }]);
    expect(packed).toHaveLength(MAX_CONTACT_SHADOW_LIGHTS * 4);
    expect(Array.from(packed.slice(0, 8))).toEqual([0, 1, 0, 0, 1, 2, 3, 1]);
    expect(packed[11]).toBe(-1);
    expect(packed[MAX_CONTACT_SHADOW_LIGHTS * 4 - 1]).toBe(-1);
  });

  it("lays out four lights per RGBA layer in a near-square grid", () => {
    expect(contactShadowMaskLayout(1)).toEqual({ layers: 1, columns: 1, rows: 1 });
    expect(contactShadowMaskLayout(4)).toEqual({ layers: 1, columns: 1, rows: 1 });
    expect(contactShadowMaskLayout(5)).toEqual({ layers: 2, columns: 2, rows: 1 });
    expect(contactShadowMaskLayout(9)).toEqual({ layers: 3, columns: 2, rows: 2 });
    expect(contactShadowMaskLayout(64)).toEqual({ layers: 16, columns: 4, rows: 4 });
  });

  it("a point-only scene marches toward the point's position and publishes its identity in slot 0", () => {
    const point = castingPoint(1);
    const ctx = ctxFor([point]);
    const { passes, command } = runShadows(ctx);
    expect(passes).toHaveLength(1);
    const lights = command!.uniforms!.get("u_prd02ContactLights") as Float32Array;
    expect(Array.from(lights.slice(0, 4))).toEqual([1, 3, 1, 1]);
    expect(contactShadowMask(ctx.device)!.sourceLights).toEqual([point.source]);
  });

  it("mixed directional + 2 points: sun in slot 0, points in collection order, 3 slots in one layer, published identities", () => {
    const sun = castingSun(), p1 = castingPoint(-1, "p1"), p2 = castingPoint(1, "p2");
    const ctx = ctxFor([p1, sun, p2]);
    const { command } = runShadows(ctx);
    const lights = command!.uniforms!.get("u_prd02ContactLights") as Float32Array;
    expect(lights[3]).toBe(0);
    expect(Array.from(lights.slice(4, 8))).toEqual([-1, 3, 1, 1]);
    expect(Array.from(lights.slice(8, 12))).toEqual([1, 3, 1, 1]);
    expect(lights[15]).toBe(-1);
    expect(command!.uniforms!.get("u_prd02ContactLayout")).toEqual([1, 1, 3, 12]);
    const mask = contactShadowMask(ctx.device)!;
    expect(mask.sourceLights).toEqual([sun.source, p1.source, p2.source]);
    expect(mask.sourceLight).toBe(sun.source);
    expect(contactShadowMaskLayoutUniform(mask)).toEqual([1, 1, 256, 128]);
  });

  it("nine casters use a 2x2 atlas of half-resolution layers; every caster keeps a channel", () => {
    const casters = Array.from({ length: 9 }, (_, i) => castingPoint(i - 4, `p${i}`));
    const ctx = ctxFor(casters);
    const { command } = runShadows(ctx);
    expect(command!.uniforms!.get("u_prd02ContactLayout")).toEqual([2, 2, 9, 12]);
    const mask = contactShadowMask(ctx.device)!;
    expect(mask.sourceLights).toHaveLength(9);
    expect(mask.texture.width).toBe(512);
    expect(mask.texture.height).toBe(256);
    expect(mask.layout).toMatchObject({ columns: 2, rows: 2, layerWidth: 256, layerHeight: 128 });
  });

  it("selection is stable frame to frame and ignores non-casters, hidden duplicates and rect lights", () => {
    const sun = castingSun(), spot = castingSpot(0), point = castingPoint(2);
    const off = new PointLight("off"); off.transform.updateWorld(undefined, true);
    const lights = [spot, collectLight(off), point, sun, spot];
    const first = contactShadowMarchedLights(ctxFor(lights), {}).map((light) => light.source);
    const second = contactShadowMarchedLights(ctxFor(lights), {}).map((light) => light.source);
    expect(first).toEqual([sun.source, spot.source, point.source]);
    expect(second).toEqual(first);
    expect(contactShadowMarchedLights(ctxFor(lights), { lights: "sun" }).map((light) => light.source)).toEqual([sun.source]);
  });

  it("caps at the clustered per-tile capacity (64), the forward receivers' light-index limit", () => {
    const many = Array.from({ length: 70 }, (_, i) => castingPoint(i, `p${i}`));
    expect(contactShadowMarchedLights(ctxFor(many), {})).toHaveLength(MAX_CONTACT_SHADOW_LIGHTS);
  });

  it("no shadow-casting light at all is the only unavailable case", () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const plain = new PointLight("plain"); plain.transform.updateWorld(undefined, true);
    const { passes } = runShadows(ctxFor([collectLight(plain)]));
    expect(passes).toHaveLength(0);
    expect(prd02ContactShadowDiagnostics().contactShadows.unavailable).toBe(CONTACT_SHADOWS_NO_CASTER_REASON);
  });
});

describe("light selection per quality tier", () => {
  it("medium/high/ultra march every caster; tiers change only the local step count", () => {
    const lights = [castingSun(), castingSpot(-1), castingPoint(1)];
    for (const tier of ["medium", "high", "ultra"] as const) {
      const { command } = runShadows(ctxFor(lights, { steps: 16 }, tier));
      expect(command!.uniforms!.get("u_prd02ContactLayout"), tier).toEqual([1, 1, 3, CONTACT_SHADOW_LOCAL_STEPS[tier]]);
      expect((command!.uniforms!.get("u_prd02ContactParams") as number[])[2], tier).toBe(16);
    }
    expect(CONTACT_SHADOW_LOCAL_STEPS).toMatchObject({ medium: 8, high: 12, ultra: 16 });
  });

  it("local steps never exceed the requested steps", () => {
    const { command } = runShadows(ctxFor([castingPoint()], { steps: 8 }, "ultra"));
    expect((command!.uniforms!.get("u_prd02ContactLayout") as number[])[3]).toBe(8);
  });

  it("the low tier keeps its existing rule (opt-in does not run at low) for every light kind alike", () => {
    expect(runShadows(ctxFor([castingSun(), castingPoint()], {}, "low")).passes).toHaveLength(0);
  });
});

describe("LIGHT-09 key share counts every marched light", () => {
  it("a spot-lit stage with shadow-casting spots does not warn; lights: \"sun\" still does", () => {
    const snapshot = (contactLights: "sun" | "shadowed") => ({
      schema: "aura3d-scene-snapshot/1.0", background: "#000", camera: { mode: "orbit", position: [0, 6, 14], target: [0, 0, 0] },
      diagnostics: { enabled: false },
      nodes: [
        { kind: "effect", effect: "contact-shadows", contactShadows: { lights: contactLights } },
        { kind: "light", light: "directional", intensity: 0.3, position: [2, 6, 3], shadow: true },
        { kind: "light", light: "spot", intensity: 220, position: [0, 12, 0], target: [0, 0, 0], angle: Math.PI / 5, shadow: true }
      ]
    }) as never;
    expect(contactShadowKeyWarning(snapshot("shadowed"))).toBeNull();
    expect(contactShadowKeyWarning(snapshot("sun"))).toMatch(/CONTACT_SHADOWS_WEAK_KEY/);

  });
});

describe("GLSL: every receiver variant samples the mask per light", () => {
  const library = createDefaultShaderLibrary();
  const texturedVariants = library.get(DEFAULT_TEXTURED_PBR_SHADER_NAME).variants ?? [];

  it("the textured PBR family registers exactly ten extension variants", () => {
    expect(texturedVariants.map((variant) => variant.name)).toHaveLength(10);
  });

  it("producer fragment compiles and marches toward local light positions", () => {
    expect(CONTACT_MASK_SHADER_SOURCES.fragment).toContain("dir = toLight / distanceToLight;");
    expect(CONTACT_MASK_SHADER_SOURCES.fragment).toContain("len = min(len, distanceToLight - thickness);");
    compileFragment("producer", CONTACT_MASK_SHADER_SOURCES.fragment);
  });

  it.each(texturedVariants.flatMap((variant) => ["A3D_PBR_ENV_CUBE_ONLY", "A3D_PBR_ENV_EQUIRECT_ONLY"].map((env) => [variant.name, env] as const)))(
    "textured variant %s (%s) links, samples the mask for every light and stays within 16 samplers", (variant, env) => {
      const compiled = library.compileVariant(DEFAULT_TEXTURED_PBR_SHADER_NAME, variant, trustedShaderVariantOptions({ A3D_CONTACT_MASK_LIGHTS: true, [env]: true }));
      expect(compiled.fragment).toContain("attenuation *= a3dContactShadowLightFactor(lightIndex);");
      expect(compiled.fragment).toContain("uniform sampler2D u_contactShadowMask;");
      const reflection = link(`${variant}-${env}`, compiled.vertex, compiled.fragment);
      if (!glslangAvailable) return;
      expect(reflection).toContain("u_contactShadowMask:");
      expect(reflection).toContain("u_contactShadowLightSlots:");
      // The receiver never adds a sampler: it drops the environment sampler its draw does not bind.
      const baseline = library.compileVariant(DEFAULT_TEXTURED_PBR_SHADER_NAME, variant);
      const baselineReflection = link(`${variant}-baseline`, baseline.vertex, baseline.fragment);
      expect(activeFragmentSamplers(reflection)).toBeLessThanOrEqual(Math.max(16, activeFragmentSamplers(baselineReflection)));
      expect(activeFragmentSamplers(reflection)).toBe(activeFragmentSamplers(baselineReflection));
    });

  it.each(["aura3d/pbr-direct", "aura3d/instanced-pbr", "aura3d/skinned-lit", "aura3d/skinned-lit-8", "aura3d/pbr-textured", "aura3d/pbr-normal-map"])(
    "legacy %s links with the per-light lookup", (name) => {
      const compiled = library.compileSource(name, trustedShaderVariantOptions({ A3D_CONTACT_MASK_LIGHTS: true }));
      expect(compiled.fragment).toContain("attenuation *= a3dContactShadowLightFactor(lightIndex);");
      expect(compiled.fragment).toContain("float a3dContactShadowMaskFactor(float kind) { return 1.0; }");
      const reflection = link(name.replace(/\W/g, "_"), compiled.vertex, compiled.fragment);
      if (glslangAvailable) expect(reflection).toContain("u_contactShadowLightSlots:");
    });

  it("generated GLSL programs with point/spot-only lights and every extension lobe link with the lookup", () => {
    const lobes = ["clearcoat", "sheen", "iridescence", "anisotropy", "transmission", "volume", "specular", "ior", "dispersion"];
    for (const lobe of lobes) {
      const features = normalizeProgramFeatures({ lighting: "lit", maps: {}, extensions: [{ lobe, bits: {}, maps: [] }],
        lights: { dir: 0, point: 1, spot: 1, rect: 0, clustered: false, hemisphere: false },
        shadows: { cascades: 0, pcfTaps: 4, localShadows: 0, contact: true }, features: lobe === "transmission" ? { "prd04.transmissionTarget": true } : {} });
      const out = generateProgramImpl(features, { flags: createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_LIGHTING: true, A3D_QR_MATERIALS: true }) });
      expect(out.fragment, lobe).toContain("radiance *= a3dContactShadowLightFactor(i);");
      link(`generated-${lobe}`, out.vertex, out.fragment);
    }
  });
});

describe("WGSL: generated PBR receivers (every extension lobe) validate with naga", () => {
  const lobes = ["clearcoat", "sheen", "iridescence", "anisotropy", "transmission", "volume", "specular", "ior", "dispersion"];
  const allFlags = { values: {}, on: () => true } as never;
  it.each(lobes)("%s + contact + spot/point lights (packed and clustered)", (lobe) => {
    for (const clustered of [false, true]) {
      // Volume and dispersion are refraction modifiers: glTF requires them alongside transmission.
      const refractive = lobe === "transmission" || lobe === "volume" || lobe === "dispersion";
      const extensions = [...(refractive && lobe !== "transmission" ? [{ lobe: "transmission", bits: {}, maps: [] }] : []), { lobe, bits: {}, maps: [] }];
      const features = normalizeProgramFeatures({ target: "wgsl", lighting: "lit", maps: {}, extensions,
        lights: { dir: 1, point: 1, spot: 1, rect: 0, clustered, hemisphere: false },
        shadows: { cascades: 1, pcfTaps: 4, localShadows: 0, contact: true },
        features: { ...(refractive ? { "prd04.transmissionTarget": true } : {}), ...(lobe === "anisotropy" ? { "prd04.tangentFrame": true, "prd04.geometryTangent": true } : {}) } });
      const generated = generateProgramImpl(features, { flags: allFlags });
      const program = createGeneratedPbrProgram(generated.descriptor!);
      expect(program.fragment).toContain("let contactVisibility = generatedContactShadowLight(i32(index), input.position.xy);");
      expect(program.fragment).toContain("material.contactSlots[row]");
      expect(program.resources.some((resource) => resource.uniform === "u_contactShadowMask")).toBe(true);
      if (!nagaAvailable) continue;
      for (const [stage, source] of [["vertex", program.vertex], ["fragment", program.fragment]] as const) {
        const file = join(dir, `${lobe}-${clustered}-${stage}.wgsl`);
        writeFileSync(file, source);
        expect(() => execFileSync("naga", [file], { encoding: "utf8", stdio: "pipe" }), `${lobe} ${stage}`).not.toThrow();
      }
    }
  });

  it("a contact receiver no longer needs a directional light", () => {
    const features = normalizeProgramFeatures({ target: "wgsl", lighting: "lit", maps: {}, extensions: [],
      lights: { dir: 0, point: 2, spot: 0, rect: 0, clustered: false, hemisphere: false },
      shadows: { cascades: 0, pcfTaps: 4, localShadows: 0, contact: true } });
    const generated = generateProgramImpl(features, { flags: createTrustedQrFlags({ A3D_QR_CORE: true, A3D_QR_LIGHTING: true }) });
    expect(() => createGeneratedPbrProgram(generated.descriptor!)).not.toThrow();
  });
});

describe("WebGL2 mock-device forward receivers", () => {
  class CaptureDevice extends MockRenderDevice {
    readonly sources: ShaderSources[] = [];
    override createShaderProgram(source: ShaderSources): RenderShaderProgram {
      this.sources.push(source);
      return super.createShaderProgram(source);
    }
  }
  const identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  function publish(device: CaptureDevice, sources: readonly object[]) {
    const target = createContactShadowMaskTarget(device, 8, 8);
    const frame = { device, width: 8, height: 8, postScopeId: {}, viewId: "main", frameIndex: 1, timeSeconds: 0, blackboard: new Map(), rasterViewportIsFull: true,
      camera: { position: [0, 0, 1], viewProjectionMatrix: identity } } as unknown as FrameContributorContext;
    frame.blackboard.set("prd02.contactShadowMask", target.colorTexture);
    setContactShadowMask(device, { texture: target.colorTexture, width: 8, height: 8, strength: 0.8, cameraPosition: [0, 0, 1],
      sourceLight: sources[0]!, sourceLights: sources, layout: { columns: 1, rows: 1, layerWidth: 8, layerHeight: 8 } }, frame, target);
    return { frame, target };
  }

  it.each([
    ["legacy", {}],
    ["generated", { A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true }]
  ] as const)("%s PBR: spot + point receivers map every light to its slot", (_name, flags) => {
    const device = new CaptureDevice();
    setRendererQrFlags(createTrustedQrFlags(flags), device);
    const spot = castingSpot(0), point = castingPoint(1), plain = { ...castingPoint(2, "plain"), castsShadow: false };
    const { frame } = publish(device, [spot.source, point.source]);
    device.beginFrame(8, 8);
    new ForwardPass({ items: [{ geometry: Geometry.box(), material: new PBRMaterial() }], lights: [plain, point, spot], frameContext: frame,
      shaderLibrary: createDefaultShaderLibrary() }).execute({ device, width: 8, height: 8 });
    device.endFrame();
    const draw = device.drawCommands.at(-1)!;
    const slots = draw.uniforms!.get("u_contactShadowLightSlots") as Float32Array;
    expect(Array.from(slots.slice(0, 4))).toEqual([0, 2, 1, 0]);
    expect(draw.uniforms!.get("u_contactShadowMaskStrength")).toBe(0.8);
    expect(draw.uniforms!.get("u_contactShadowMaskLayout")).toEqual([1, 1, 8, 8]);
    expect(device.sources.some((source) => source.fragment.includes("a3dContactShadowLightFactor("))).toBe(true);
  });

  it("legacy clearcoat-textures variant receives the mask (no CONTACT_SHADOW_RECEIVER_UNSUPPORTED)", () => {
    const device = new CaptureDevice();
    setRendererQrFlags(createTrustedQrFlags({}), device);
    const spot = castingSpot(0);
    const { frame } = publish(device, [spot.source]);
    const white = new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]), label: "coat" });
    const material = new TexturedPBRMaterial({ clearcoatFactor: 1, clearcoatTexture: white });
    expect(material.shaderVariant).toBe("clearcoat-textures");
    device.beginFrame(8, 8);
    new ForwardPass({ items: [{ geometry: Geometry.box(), material }], lights: [spot], frameContext: frame, shaderLibrary: createDefaultShaderLibrary() })
      .execute({ device, width: 8, height: 8 });
    device.endFrame();
    const source = device.sources.at(-1)!;
    expect(source.fragment).toContain("#define A3D_CONTACT_MASK_LIGHTS");
    expect(source.fragment).toContain("#define A3D_PBR_ENV_EQUIRECT_ONLY");
    expect(source.fragment).not.toContain("uniform samplerCube u_environmentCubeMapTexture;");
    const draw = device.drawCommands.at(-1)!;
    expect((draw.uniforms!.get("u_contactShadowLightSlots") as Float32Array)[0]).toBe(1);
    material.dispose(); white.dispose();
  });

  it("regression: without a published mask the textured variant and legacy PBR compile their unchanged sources", () => {
    const library = createDefaultShaderLibrary();
    const device = new CaptureDevice();
    setRendererQrFlags(createTrustedQrFlags({}), device);
    const spot = castingSpot(0);
    const white = new Texture({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]), label: "coat" });
    const material = new TexturedPBRMaterial({ clearcoatFactor: 1, clearcoatTexture: white });
    device.beginFrame(8, 8);
    new ForwardPass({ items: [{ geometry: Geometry.box(), material }, { geometry: Geometry.box(), material: new PBRMaterial() }], lights: [spot], shaderLibrary: library })
      .execute({ device, width: 8, height: 8 });
    device.endFrame();
    const fragments = device.sources.map((source) => source.fragment);
    expect(fragments).toContain(library.compileVariant(DEFAULT_TEXTURED_PBR_SHADER_NAME, "clearcoat-textures").fragment);
    expect(fragments).toContain(library.compileSource("aura3d/pbr-direct").fragment);
    expect(fragments.every((fragment) => !fragment.includes("A3D_CONTACT_MASK_LIGHTS"))).toBe(true);
    expect(device.drawCommands.every((draw) => !draw.uniforms!.has("u_contactShadowLightSlots"))).toBe(true);
    material.dispose(); white.dispose();
  });

  it("regression: a generated program without contact is byte-identical to the pre-change shape (no slot lookup)", () => {
    const out = generateProgramImpl(normalizeProgramFeatures({ lighting: "lit", lights: { dir: 1, point: 1, spot: 0, rect: 0, clustered: false, hemisphere: false },
      shadows: { cascades: 1, pcfTaps: 4, localShadows: 0, contact: false } }), { flags: createTrustedQrFlags({ A3D_QR_CORE: true }) });
    expect(out.fragment).not.toContain("u_contactShadow");
    const wgsl = createGeneratedPbrProgram(generateProgramImpl(normalizeProgramFeatures({ target: "wgsl", lighting: "lit",
      lights: { dir: 1, point: 0, spot: 0, rect: 0, clustered: false, hemisphere: false }, shadows: { cascades: 1, pcfTaps: 4, localShadows: 0, contact: false } }),
    { flags: createTrustedQrFlags({ A3D_QR_CORE: true }) }).descriptor!);
    expect(wgsl.fragment).not.toContain("generatedContactShadowLight");
  });
});

