/**
 * three.js r187 parity, step 9: contact-hardening sun shadows (PCSS).
 *
 * `filter: "pcss"` drew the fixed PCF kernel and `lightSize` was never read. `shadow.contactHardening: true` now makes
 * `material.pbr` receivers search the shadow map for occluders and widen the penumbra with their distance, with
 * `lightSize` as the light's angular diameter. Rendered penumbra widths on both back ends are in
 * tests/browser/parity-lights-shadows.spec.ts.
 */
import { afterEach, describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import "../../../packages/rendering/src/lanes/prd02";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { PerspectiveCamera, identityMat4, orthographicMat4 } from "@aura3d/scene";
import { MockRenderDevice, type RenderShaderProgram, type UniformValue } from "../../../packages/rendering/src/RenderDevice";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import type { CollectedLight } from "../../../packages/rendering/src/LightCollector";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import { setRendererQrFlags } from "../../../packages/rendering/src/renderer/FrameGraph";
import { executePrd02BridgedShadowMap, prd02ShadowConfig } from "../../../packages/rendering/src/shadows/Prd02ShadowBridge";
import { CONTACT_HARDENING_MAX_RADIUS_TEXELS, contactHardeningReceiver } from "../../../packages/rendering/src/shadows/ContactHardening";
import { graphPcssGlsl, graphPcssWgsl } from "../../../packages/rendering/src/shadows/GraphPcss";
import { sunShadowFilter } from "../../../packages/rendering/src/shadows/ReceiverFilter";
import { applyForwardShadowMapUniforms } from "../../../packages/rendering/src/forward/Lighting";
import { generateProgramImpl } from "../../../packages/rendering/src/program/ProgramGenerator";
import { normalizeProgramFeatures, SHADOW_CONTACT_HARDENING_FEATURE } from "../../../packages/rendering/src/program/ProgramFeatures";
import { createGeneratedPbrProgram, GENERATED_PBR_MATERIAL_LAYOUT, GENERATED_PBR_MATERIAL_OFFSETS, packGeneratedPbrMaterialUniforms } from "../../../packages/rendering/src/webgpu/GeneratedPbrProgram";
import { DEFAULT_CONTACT_HARDENING_LIGHT_SIZE, resolveContactHardening, resolveShadowSystemConfig } from "../../../packages/engine/src/agent-api/compiler/shadows";
import type { AuraSceneSnapshot } from "@aura3d/engine";

const FLAGS_ON = resolveQrFlags({ options: { A3D_QR_LIGHTING: true } });
const GEN_FLAGS = resolveQrFlags({ options: { A3D_QR_CORE: true, A3D_QR_LIGHTING: true } });
const BASE = resolveQrFlags({ options: ["none"] });
afterEach(() => setRendererQrFlags(BASE));

describe("contact hardening: light size to receiver radius", () => {
  // An orthographic light box 16 world units wide and 40 deep, drawn into a 1024 map.
  const matrix = orthographicMat4(-8, 8, -8, 8, 0, 40);
  const texelWorld = 16 / 1024;

  it("the radius per unit of map depth is half the penumbra the light size gives over the depth range", () => {
    const receiver = contactHardeningReceiver(matrix, texelWorld, { lightSize: 0.1 })!;
    // A depth gap of 1 is 40 world units; the penumbra is 0.1 x 40 = 4 world units = 256 texels, radius 128.
    expect(receiver.radiusPerDepth).toBeCloseTo(128, 3);
    expect(receiver.minRadius).toBe(1);
    expect(receiver.maxRadius).toBe(CONTACT_HARDENING_MAX_RADIUS_TEXELS);
    expect(contactHardeningReceiver(matrix, texelWorld, { lightSize: 0.2 })!.radiusPerDepth).toBeCloseTo(256, 3);
    expect(contactHardeningReceiver(matrix, texelWorld / 2, { lightSize: 0.1 })!.radiusPerDepth).toBeCloseTo(256, 3);
  });

  it("softness sets the radius at the contact point, and a light without size has no receiver", () => {
    expect(contactHardeningReceiver(matrix, texelWorld, { lightSize: 0.1, minRadiusTexels: 3 })!.minRadius).toBe(3);
    expect(contactHardeningReceiver(matrix, texelWorld, { lightSize: 0.1, minRadiusTexels: 99 })!.minRadius).toBe(CONTACT_HARDENING_MAX_RADIUS_TEXELS);
    expect(contactHardeningReceiver(matrix, texelWorld, { lightSize: 0 })).toBeUndefined();
    expect(contactHardeningReceiver(matrix, texelWorld, { lightSize: Number.NaN })).toBeUndefined();
    expect(contactHardeningReceiver(new Float32Array(16), texelWorld, { lightSize: 0.1 })).toBeUndefined();
  });
});

describe("contact hardening: engine option to shadow config", () => {
  const snapshot = { schema: "aura3d-scene-snapshot/1.0", background: "#000000", camera: { mode: "orbit", position: [0, 2, 5], target: [0, 0, 0] }, nodes: [], diagnostics: { enabled: false } } as unknown as AuraSceneSnapshot;
  const config = (shadowOptions: Record<string, unknown>) =>
    resolveShadowSystemConfig(snapshot, [{ shadowRequested: true, shadowOptions: shadowOptions as never }], "high");

  it("enables PCSS with either spelling, unless explicitly disabled", () => {
    expect(config({ filter: "pcss", lightSize: 0.3 }).contactHardening).toEqual({ lightSize: 0.3 });
    expect(config({ filter: "pcss", contactHardening: false })).toMatchObject({ filter: "pcf" });
    expect(config({ filter: "pcss", softness: 0 })).toMatchObject({ filter: "hard" });
    expect(config({ filter: "pcss", maxRadiusTexels: 4, filterQuality: "economy" })).toMatchObject({
      filterQuality: "economy", contactHardening: { maxRadiusTexels: 4, lightSize: 0.05 }
    });
    expect(() => config({ filter: "pcss", maxRadiusTexels: 33 })).toThrow(/SHADOW_RADIUS_CAP_INVALID/);
    expect(config({}).contactHardening).toBeUndefined();
    expect(config({ contactHardening: false, lightSize: 0.3 }).contactHardening).toBeUndefined();
  });

  it("accepts the directional balanced tier and keeps invalid quality checks", () => {
    expect(config({ filter: "pcss", filterQuality: "balanced" }).filterQuality).toBe("balanced");
    expect(() => config({ filter: "pcss", filterQuality: "unknown" })).toThrow(/SHADOW_FILTER_QUALITY_INVALID/);
  });

  it("carries the light size, with a default", () => {
    expect(config({ contactHardening: true, lightSize: 0.12 }).contactHardening).toEqual({ lightSize: 0.12 });
    expect(config({ contactHardening: true }).contactHardening).toEqual({ lightSize: DEFAULT_CONTACT_HARDENING_LIGHT_SIZE });
  });

  it("rejects a non-boolean flag and a light size that is not a positive number", () => {
    expect(() => resolveContactHardening({ contactHardening: "yes" })).toThrow(/SHADOW_CONTACT_HARDENING_INVALID/);
    for (const bad of [0, -1, Number.NaN, "0.1"]) expect(() => resolveContactHardening({ contactHardening: true, lightSize: bad })).toThrow(/SHADOW_LIGHT_SIZE_INVALID/);
  });
});

describe("contact hardening: the bridge hands the receiver values to the forward pass", () => {
  const sun = { kind: "directional", color: [1, 1, 1], intensity: 2, position: [6, 12, 4], direction: [-0.5, -0.7, -0.5], range: 0, spotAngle: 0, penumbra: 0, castsShadow: true, layerMask: 1, source: { id: "sun", name: "sun", visible: true } } as unknown as CollectedLight;
  const shadows = (extra: Record<string, unknown>) => ({ enabled: true, mapSize: 1024, cascades: 1, maxDistance: 150, splitLambda: 0.75, blend: 0.1, filter: "pcf", strength: 1, bias: 0, normalBias: 1.5, sceneRadius: 20, fit: { center: [0, 0, 0], halfExtents: [8, 8], depth: 40 }, ...extra });
  function bridged(extra: Record<string, unknown>) {
    const device = new MockRenderDevice();
    const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 1, near: 0.1, far: 80 });
    camera.transform.setPosition(0, 12, 24);
    camera.updateCameraMatrices();
    device.beginFrame(256, 256);
    const map = executePrd02BridgedShadowMap({ device, source: { shadow: { enabled: true, prd02Shadows: shadows(extra) }, collectedLights: [sun] } as never, items: [{ geometry: Geometry.triangle(), modelMatrix: identityMat4(), label: "caster" } as RenderItem], camera, flags: FLAGS_ON });
    device.endFrame();
    return map!;
  }

  it("a config with contactHardening yields pcss values scaled by the map's texel and depth range", () => {
    const map = bridged({ contactHardening: { lightSize: 0.1 } });
    expect(map.pcss).toBeDefined();
    // Box 16 wide in a 1024 map, 40 deep: radius per unit depth = 0.1 x 40 / (2 x 16 / 1024) = 128.
    expect(map.pcss!.radiusPerDepth).toBeCloseTo(128, 1);
    expect(bridged({ contactHardening: { lightSize: 0.1 }, softness: 2.5 }).pcss!.minRadius).toBe(2.5);
  });

  it("enables PCSS by name, suppresses it for hard shadows and respects the economy cap", () => {
    expect(bridged({}).pcss).toBeUndefined();
    expect(bridged({ filter: "pcss" }).pcss).toBeDefined();
    expect(bridged({ filter: "pcss", softness: 0 }).pcss).toBeUndefined();
    expect(bridged({ filter: "pcss", filterQuality: "economy", contactHardening: { lightSize: 0.2, maxRadiusTexels: 6 } }).pcss)
      .toMatchObject({ economy: true, maxRadius: 6 });
    expect(bridged({ contactHardening: { lightSize: 0.1 }, filter: "hard" }).pcss).toBeUndefined();
    expect(prd02ShadowConfig({ shadow: { prd02Shadows: shadows({ contactHardening: { lightSize: 0.1 }, filter: "hard" }) } }, FLAGS_ON, QUALITY_TIERS.high, 80).contactHardening).toBeUndefined();
  });

  it("binds u_shadowPcss only on programs that declare it, and zero when the map has none or the item opts out", () => {
    const names = ["u_shadowMapTexture", "u_shadowMapEnabled", "u_shadowMapMatrix", "u_shadowMapStrength", "u_shadowMapBias", "u_shadowMapSlopeBias", "u_shadowMapTexelSize", "u_shadowPcfSampleCount", "u_shadowPcfSamples"];
    const shader = (extra: readonly string[]) => ({ reflection: { uniforms: new Map([...names, ...extra].map((name) => [name, {}])) } }) as unknown as RenderShaderProgram;
    const item = { label: "floor" } as RenderItem;
    const bind = (map: ReturnType<typeof bridged> | undefined, target: RenderItem, extra: readonly string[]) => {
      const uniforms = new Map<string, UniformValue>();
      applyForwardShadowMapUniforms(map, target, shader(extra), uniforms);
      return uniforms.get("u_shadowPcss");
    };
    const soft = bridged({ contactHardening: { lightSize: 0.1 } });
    // `receiveShadow: false` is honoured on the lighting path (the renderer's flag scope), as for the fixed kernel.
    setRendererQrFlags(FLAGS_ON);
    for (const [filterQuality, code, taps, blockerTaps] of [
      ["balanced", 2, 20, 8], ["economy", 1, 24, 8], ["quality", 0, 48, 16]
    ] as const) {
      const options = { filter: "pcss" as const, filterQuality, contactHardening: { lightSize: 0.1 } };
      const map = bridged(options);
      expect(bind(map, item, ["u_shadowPcss"])).toEqual([map.pcss!.radiusPerDepth, 1, 32, code]);
      expect(sunShadowFilter(options)).toMatchObject({ taps, blockerTaps, fallbackTaps: code ? 9 : 25 });
    }
    expect(bind(soft, item, ["u_shadowPcss"])).toEqual([soft.pcss!.radiusPerDepth, 1, 32, 0]);
    expect(bind(soft, item, [])).toBeUndefined();
    expect(bind(bridged({}), item, ["u_shadowPcss"])).toEqual([0, 0, 0, 0]);
    expect(bind(soft, { ...item, receiveShadow: false } as RenderItem, ["u_shadowPcss"])).toEqual([0, 0, 0, 0]);
    expect(bind(undefined, item, ["u_shadowPcss"])).toEqual([0, 0, 0, 0]);
  });
});

describe("contact hardening: a program variant, not part of the default programs", () => {
  const base = {
    lighting: "lit", maps: {}, extensions: [], environment: "none",
    lights: { dir: 1, point: 0, spot: 0, rect: 0, clustered: false, hemisphere: false },
    shadows: { cascades: 1, pcfTaps: 4, localShadows: 0, contact: false }
  } as const;
  const plain = normalizeProgramFeatures(base);
  const variant = normalizeProgramFeatures({ ...base, features: { [SHADOW_CONTACT_HARDENING_FEATURE]: true } });
  const glsl = (features: typeof plain) => generateProgramImpl(features, { flags: GEN_FLAGS });
  const wgsl = (features: typeof plain) => createGeneratedPbrProgram(generateProgramImpl(features, { flags: GEN_FLAGS }).descriptor!);
  /** Shader text without the lines that identify the variant: the program id comment and the feature's #define. */
  const body = (source: string) => source.split("\n").filter((line) => !line.startsWith("// a3d-generated-program:") && line !== "#define A3D_SHADOW_CONTACT_HARDENING 1").join("\n");

  it("GLSL: a shadowed program without the feature has no contact-hardening text at all", () => {
    const fragment = glsl(plain).fragment;
    for (const name of ["u_shadowPcss", "a3dForwardShadowFactorPcss", "a3dShadowDiskTap", "a3dForwardLightShadowPcss"]) expect(fragment).not.toContain(name);
    expect(fragment).toContain("radiance *= a3dForwardLightShadow(u_lightData[i * 6 + 2].w, u_lightData[i * 6 + 3].z, v_worldPosition, N, L);");
  });

  it("GLSL: the variant adds the blocker search and routes the light loop through it", () => {
    const fragment = glsl(variant).fragment;
    expect(fragment).toContain("uniform vec4 u_shadowPcss;");
    expect(fragment).toContain("float a3dForwardShadowFactorPcss(vec3 worldPosition, vec3 normal)");
    expect(fragment).toContain("radiance *= a3dForwardLightShadowPcss(u_lightData[i * 6 + 2].w, u_lightData[i * 6 + 3].z, v_worldPosition, N, L);");
    // The variant is the plain program plus the chunk and the one changed call; its vertex stage differs only in the
    // lines that name the variant (the program id comment and the feature's #define).
    expect(fragment.length).toBeGreaterThan(glsl(plain).fragment.length);
    expect(body(glsl(variant).vertex)).toBe(body(glsl(plain).vertex));
  });

  it("GLSL: the feature needs a shadow map; without one the program is the unshadowed program", () => {
    const unshadowed = { ...base, shadows: { cascades: 0, pcfTaps: 4, localShadows: 0, contact: false } } as const;
    const withFeature = glsl(normalizeProgramFeatures({ ...unshadowed, features: { [SHADOW_CONTACT_HARDENING_FEATURE]: true } })).fragment;
    expect(body(withFeature)).toBe(body(glsl(normalizeProgramFeatures(unshadowed)).fragment));
    expect(withFeature).not.toContain("A3D_SHADOW_CONTACT_HARDENING");
    expect(withFeature).not.toContain("u_shadowPcss");
  });

  it("WGSL: without the feature the program has no contact-hardening text, and the material block keeps its size", () => {
    const program = wgsl(plain);
    for (const name of ["generatedForwardShadowPcss", "generatedShadowDiskTap", "shadowPcss"]) expect(program.fragment).not.toContain(name);
    expect(program.fragment).toContain("light.radiance *= generatedForwardShadow(input.worldPosition, n, light.direction);");
    expect(program.materialBinding.byteLength).toBe(GENERATED_PBR_MATERIAL_LAYOUT.size);
    expect(GENERATED_PBR_MATERIAL_OFFSETS.shadowPcss).toBeUndefined();
    expect(wgsl(variant).materialBinding.byteLength).toBe(program.materialBinding.byteLength);
  });

  it("selects 8+12 taps in forward and graph programs without changing the radius cap", () => {
    expect(glsl(variant).fragment).toContain("u_shadowPcss.w > 1.5 ? 12 : blockers * 2");
    expect(wgsl(variant).fragment).toContain("select(blockers * 2, 12, material.shadowSamples[1].w > 0.5)");
    for (const cascades of [false, true]) {
      const binding = cascades ? "u_graphCascadePcss[cascade]" : "u_shadowPcss";
      expect(graphPcssGlsl(cascades)).toContain(binding + ".w > 1.5 ? 12 : blockers * 2");
      expect(graphPcssWgsl(cascades)).toContain("select(blockers * 2, 12, aura." + binding + ".w > 1.5)");
      expect(graphPcssWgsl(cascades)).not.toContain("material.shadowSamples");
    }
    for (const code of [0, 1, 2]) {
      const bytes = packGeneratedPbrMaterialUniforms(new Map<string, UniformValue>([["u_shadowPcss", [128, 1, 6, code]]]));
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      expect(view.getFloat32(GENERATED_PBR_MATERIAL_OFFSETS.shadowSamples! + 12, true)).toBe(code ? -6 : 6);
      expect(view.getFloat32(GENERATED_PBR_MATERIAL_OFFSETS.shadowSamples! + 28, true)).toBe(code === 2 ? 1 : 0);
    }
  });

  it("WGSL: the variant reads its values from the two free components of localShadowTexel", () => {
    const program = wgsl(variant);
    expect(program.fragment).toContain("if (shadowKind <= 0.5 && material.localShadowTexel.z > 0.0) { light.radiance *= generatedForwardShadowPcss(input.worldPosition, n, input.position.xy); }");
    expect(program.fragment).toContain("let limits = vec3f(material.localShadowTexel.z, material.localShadowTexel.w, abs(signedCap));");
    const economy = packGeneratedPbrMaterialUniforms(new Map<string, UniformValue>([["u_shadowPcss", [128, 1, 6, 1]]]));
    expect(new DataView(economy.buffer, economy.byteOffset).getFloat32(GENERATED_PBR_MATERIAL_OFFSETS.shadowSamples! + 12, true)).toBe(-6);
    const read = (bytes: Uint8Array) => {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      return [0, 1, 2, 3].map((index) => view.getFloat32(GENERATED_PBR_MATERIAL_OFFSETS.localShadowTexel! + index * 4, true));
    };
    const packed = packGeneratedPbrMaterialUniforms(new Map<string, UniformValue>([["u_shadowPcss", [128, 2, 32, 0]], ["u_localShadowAtlasTexel", [0.25, 0.5]]]));
    expect(read(packed)).toEqual([0.25, 0.5, 128, 2]);
    // No contact hardening: the same bytes as before the feature existed (z and w zero).
    const unset = packGeneratedPbrMaterialUniforms(new Map<string, UniformValue>([["u_localShadowAtlasTexel", [0.25, 0.5]]]));
    expect(read(unset)).toEqual([0.25, 0.5, 0, 0]);
    expect(unset.byteLength).toBe(packed.byteLength);
  });
});

describe("contact hardening: the receiver-plane depth gradient", () => {
  // The CPU form of `a3dShadowPlaneDepthGradient`: depth change of a plane per unit of shadow-map UV.
  function gradient(m: ArrayLike<number>, normal: readonly [number, number, number]): [number, number] {
    const row = (r: number): [number, number, number] => [m[r]!, m[4 + r]!, m[8 + r]!];
    const cross = (a: readonly number[], b: readonly number[]): [number, number, number] => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];
    const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;
    const [u, v, d] = [row(0), row(1), row(2)];
    const vCrossN = cross(v, normal);
    const det = dot(u, vCrossN);
    return [dot(d, vCrossN) / det, dot(d, cross(normal, u)) / det];
  }

  it("predicts the depth of other points of the plane from their shadow-map offset", () => {
    // A light looking down -z of its own space, tilted 60 degrees off the plane's normal.
    const angle = Math.PI / 3;
    const view = [1, 0, 0, 0, 0, Math.cos(angle), Math.sin(angle), 0, 0, -Math.sin(angle), Math.cos(angle), 0, 0, 0, 0, 1];
    const projection = orthographicMat4(-8, 8, -8, 8, 0.1, 40);
    const m = new Float32Array(16);
    for (let c = 0; c < 4; c += 1) for (let r = 0; r < 4; r += 1) m[c * 4 + r] = [0, 1, 2, 3].reduce((sum, k) => sum + projection[k * 4 + r]! * view[c * 4 + k]!, 0);
    const normal = [0, 1, 0] as const;
    const project = (p: readonly [number, number, number]) => [0, 1, 2].map((r) => (m[r]! * p[0] + m[4 + r]! * p[1] + m[8 + r]! * p[2] + m[12 + r]!) * 0.5 + 0.5);
    const origin = project([0, 0, 0]);
    const g = gradient(m, normal);
    for (const point of [[1, 0, 0], [0, 0, 2], [-3, 0, 1.5], [2, 0, -4]] as const) {
      const [u, v, depth] = project(point);
      // The shader works in clip units for the matrix rows and in UV for the offsets: both halve, so the ratio holds.
      const predicted = origin[2]! + g[0] * (u! - origin[0]!) + g[1] * (v! - origin[1]!);
      expect(predicted).toBeCloseTo(depth!, 5);
    }
    // A plane facing the light has no gradient: every point has the same depth.
    const facing = gradient(orthographicMat4(-8, 8, -8, 8, 0.1, 40), [0, 0, 1]);
    expect(Math.abs(facing[0])).toBeLessThan(1e-9);
    expect(Math.abs(facing[1])).toBeLessThan(1e-9);
  });
});
