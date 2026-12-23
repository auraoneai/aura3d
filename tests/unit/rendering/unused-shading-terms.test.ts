/**
 * Terms a frame does not use stay out of its programs: they cost 1.7% of a Ramayan frame as run-time branches.
 *  - the rough-diffuse model, for a lit material without diffuse roughness or retroreflection;
 *  - fog density noise, while the live fog has none.
 */
import { afterEach, describe, expect, it } from "vitest";
import { ForwardPass } from "../../../packages/rendering/src/ForwardPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { defaultProgramFeatures, PROGRAM_LAMBERT_FEATURE } from "../../../packages/rendering/src/program/MaterialFeatures";
import { LAMBERT_PHYSICAL_LIGHTING_WGSL, PHYSICAL_LIGHTING_WGSL } from "../../../packages/rendering/src/webgpu/PhysicalLighting.wgsl";
import { LAMBERT_BRDF_GLSL } from "../../../packages/rendering/src/program/ProgramGeneratorCore";
import { BRDF_CHUNK_GLSL } from "../../../packages/rendering/src/program/chunks/brdf.glsl";
import { setPrd07ForwardFog } from "../../../packages/rendering/src/atmosphere/fogUniformStore";
import { packV2 } from "../../../packages/rendering/src/atmosphere/HeightFog";
import { prd07FogWgsl } from "../../../packages/rendering/src/atmosphere/shaders/fog.wgsl";
import { PRD07_VIEW_DEPTH_FOG_CHUNK_GLSL } from "../../../packages/rendering/src/atmosphere/shaders/fog.glsl";
import { PRD07_FOG_FEATURE } from "../../../packages/rendering/src/vfx/replayFeatureIdentity";
import { QUALITY_TIERS } from "../../../packages/rendering/src/contracts/quality";
import type { MaterialFeatureContext } from "../../../packages/rendering/src/contracts/materialLobes";
import { validateGlsl } from "../options-truth/helpers/recordingWebGpu";

const flags = { on: () => true } as never;
const context = { flags, tier: QUALITY_TIERS.high } as unknown as MaterialFeatureContext;

describe("rough diffuse", () => {
  it("the forward pass selects the Lambert program only without diffuse roughness and retroreflection, and follows a later change", () => {
    const device = new MockRenderDevice();
    const geometry = Geometry.uvSphere(0.5, 8, 6);
    const material = new PBRMaterial({ name: "plain" });
    const pass = new ForwardPass({ items: [{ geometry, material }] });
    type FeaturesFor = (material: unknown, device: unknown, item: unknown) => { readonly features: Record<string, unknown> };
    const lambert = () => (pass as unknown as { programFeaturesFor: FeaturesFor }).programFeaturesFor(material, device, { geometry, material }).features[PROGRAM_LAMBERT_FEATURE];
    try {
      expect(lambert()).toBe(true);
      material.setParameter("u_diffuseRoughness", 0.4);
      expect(lambert()).toBeUndefined();
      material.setParameter("u_diffuseRoughness", 0);
      expect(lambert()).toBe(true);
      material.setParameter("u_retroreflection", 0.5);
      expect(lambert()).toBeUndefined();
      // The material's own record stays free of it: the native deferred, meshlet and visibility paths admit known bits only.
      material.setParameter("u_retroreflection", 0);
      expect(defaultProgramFeatures(material, context).features).not.toHaveProperty(PROGRAM_LAMBERT_FEATURE);
    } finally { geometry.dispose(); device.dispose(); }
  });

  it("leaves the model out of both backends' light loops and changes nothing else", () => {
    // One line differs, so programs without the bit keep their exact text.
    const lines = (source: string) => source.split("\n");
    const changed = lines(LAMBERT_BRDF_GLSL).filter((line, index) => line !== lines(BRDF_CHUNK_GLSL)[index]);
    expect(changed).toEqual(["  vec3 diffuse = vec3(1.0);"]);
    const body = /fn a3dPhysicalRoughDiffuse\([^)]*\) -> vec3f \{[\s\S]*?\n\}/;
    expect(PHYSICAL_LIGHTING_WGSL).toMatch(body);
    const removed = PHYSICAL_LIGHTING_WGSL.match(body)![0];
    expect(LAMBERT_PHYSICAL_LIGHTING_WGSL.length).toBeLessThan(PHYSICAL_LIGHTING_WGSL.length - 800);
    expect(LAMBERT_PHYSICAL_LIGHTING_WGSL.split("fn a3dPhysicalDirect(")[1]).toBe(PHYSICAL_LIGHTING_WGSL.split("fn a3dPhysicalDirect(")[1]);
    expect(LAMBERT_PHYSICAL_LIGHTING_WGSL).not.toContain(removed.slice(-80));
  });
});

describe("fog density noise", () => {
  afterEach(() => setPrd07ForwardFog(null));
  const publish = (noise?: { scale: number; strength: number }) => setPrd07ForwardFog({
    uniforms: packV2({ mode: "height", density: 0.05, heightDensity: 0.1, heightFalloff: 0.2, ...(noise ? { noise } : {}) }, { fogColor: [1, 1, 1] }),
    volumes: [], sunDirection: [0, 1, 0], sunColor: [1, 1, 1], cameraPosition: [0, 0, 0]
  });
  const select = (tier: keyof typeof QUALITY_TIERS) => PRD07_FOG_FEATURE.select!({ flags, tier: QUALITY_TIERS[tier] } as never);

  it("has a program of its own that is chosen only while the live fog has noise", () => {
    publish();
    const plain = select("low")!;
    expect(PRD07_FOG_FEATURE.defines!(plain)).toEqual({ A3D_FOG: 1 });
    publish({ scale: 0.3, strength: 0.8 });
    const noisy = select("low")!;
    expect(noisy).not.toBe(plain);
    expect(PRD07_FOG_FEATURE.defines!(noisy)).toEqual({ A3D_FOG: 1, A3D_FOG_NOISE: 1 });
    publish({ scale: 0.3, strength: 0 });
    expect(select("low")).toBe(plain);
  });

  it("compiles with and without the noise, and the plain programs do not contain it", () => {
    const glsl = (defines: string) => `#version 300 es\nprecision highp float;\nprecision highp int;\n${defines}\n${PRD07_VIEW_DEPTH_FOG_CHUNK_GLSL}\nin vec3 p; out vec4 o;\nvoid main() { o = vec4(a3dApplyFog(vec3(1.0), p), 1.0); }`;
    for (const defines of ["", "#define A3D_FOG 1", "#define A3D_FOG 1\n#define A3D_FOG_NOISE 1"]) validateGlsl(glsl(defines), `fog ${defines || "none"}`);
    expect(prd07FogWgsl("material", false)).not.toContain("FogNoiseHash");
    expect(prd07FogWgsl("material", false).split("fn a3dPrd07FogVolumesTau")[1]).toBe(prd07FogWgsl().split("fn a3dPrd07FogVolumesTau")[1]);
  });
});
