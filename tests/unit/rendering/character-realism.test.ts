import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { createCustomShaderMaterial } from "../../../packages/engine/src/agent-api/compiler/customMaterial.js";
import { postEffectBuilders } from "../../../packages/engine/src/agent-api/nodes/effects.post.js";
import type { AuraCustomMaterialSpec, AuraCustomUniformSpec } from "../../../packages/engine/src/agent-api/nodes/types.js";
import {
  buildSeparableSSSUniforms,
  computeCorneaF0,
  computeFurRootToTipAo,
  computeFurShellHeight,
  computeFurStrandRadius,
  computeIrisParallaxOffset,
  computeSeparableSSSKernel,
  createFurShellsShaderSpec,
  createHairKajiyaKayFringePassSpec,
  createHairKajiyaKayShaderSpec,
  createRealisticEyeShaderSpec,
  createSeparableSSSPass,
  createSubsurfaceShaderSpec,
  createVelvetShaderSpec,
  evaluateCharlieNdf,
  evaluateCharlieSheenBrdf,
  evaluateKajiyaKayLobe,
  evaluateNeubeltVisibility,
  evaluateSinglePassSubsurface,
  SEPARABLE_SSS_GLSL,
  SEPARABLE_SSS_GLSL_BODY,
  SEPARABLE_SSS_WGSL,
  shiftHairTangent,
  SUBSURFACE_PRESETS,
  type CharacterRealismShaderSpec,
  type SubsurfacePreset
} from "../../../packages/rendering/src/materials/CharacterRealismShaders.js";

function findGlslangValidator(): string | null {
  try {
    const bin = execFileSync("which", ["glslangValidator"], { encoding: "utf8" }).trim();
    return bin || null;
  } catch {
    return null;
  }
}

function validateGlslStage(source: string, stage: "vert" | "frag", label: string): void {
  const validator = findGlslangValidator();
  if (!validator) {
    expect(source).toContain("#version 300 es");
    expect(source).toMatch(/void\s+main\s*\(\s*\)/);
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "aura3d-char-realism-"));
  const filePath = join(dir, `${label}.${stage}`);
  try {
    writeFileSync(filePath, source, "utf8");
    execFileSync(validator, ["-S", stage, filePath], { encoding: "utf8", stdio: "pipe" });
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
  kind: "material-vertex" | "material-fragment" | "post-fragment-depth",
  label: string
): void {
  assertBalancedDelimiters(source, label);
  expect(source, `${label}: leaked GLSL #version`).not.toContain("#version");
  expect(source, `${label}: leaked GLSL sampler2D`).not.toContain("sampler2D");
  expect(source, `${label}: leaked GLSL gl_Position`).not.toContain("gl_Position");
  expect(source, `${label}: leaked GLSL gl_InstanceID`).not.toContain("gl_InstanceID");
  expect(source, `${label}: leaked GLSL gl_FrontFacing`).not.toContain("gl_FrontFacing");
  expect(source, `${label}: leaked GLSL inversesqrt`).not.toContain("inversesqrt");
  expect(source, `${label}: leaked GLSL atan(`).not.toMatch(/\batan\s*\(/);
  expect(source, `${label}: leaked GLSL mod(`).not.toMatch(/\bmod\s*\(/);

  if (kind === "material-vertex") {
    expect(source).toContain("/* @aura3d-bindings */");
    expect(source).toMatch(/@vertex\s+fn\s+vs_main\s*\(/);
    expect(source).toContain("@builtin(position)");
  } else if (kind === "material-fragment") {
    expect(source).toContain("/* @aura3d-bindings */");
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
    expect(source).toContain("@location(0) vec4<f32>");
  } else {
    expect(source).toMatch(/@group\(0\)\s+@binding\(0\)\s+var<uniform>/);
    expect(source).toMatch(/@group\(0\)\s+@binding\(1\)\s+var\s+\w+:\s*sampler/);
    expect(source).toMatch(/@group\(0\)\s+@binding\(2\)\s+var\s+\w+:\s*texture_2d<f32>/);
    expect(source).toMatch(/@group\(0\)\s+@binding\(3\)\s+var\s+\w+:\s*texture_2d<f32>/);
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
    expect(source).toContain("textureSampleLevel");
    expect(source).toContain("textureLoad");
  }
}

function assertUniformParity(spec: CharacterRealismShaderSpec, label: string): void {
  const glslCombined = `${spec.glsl.vertex}\n${spec.glsl.fragment}`;
  const wgslCombined = `${spec.wgsl.vertex}\n${spec.wgsl.fragment}`;
  for (const [name, u] of Object.entries(spec.uniforms)) {
    expect(glslCombined, `${label}: GLSL missing uniform ${name}`).toContain(name);
    if (u.type === "texture2d") {
      expect(wgslCombined, `${label}: WGSL missing ${name}Texture`).toContain(`${name}Texture`);
      expect(wgslCombined, `${label}: WGSL missing ${name}Sampler`).toContain(`${name}Sampler`);
    } else {
      expect(wgslCombined, `${label}: WGSL missing aura.${name}`).toContain(`aura.${name}`);
    }
  }
}

describe("Aura3D 6.4.0 WP-05 Character Realism Quartet", () => {
  const allMaterialSpecs: readonly [string, CharacterRealismShaderSpec][] = [
    ["fur-shells-default", createFurShellsShaderSpec({ layers: 16, length: 0.05, density: 72, taper: 1.8, droop: 0.4 })],
    ["fur-shells-combflow", createFurShellsShaderSpec({ layers: 24, hasCombFlow: true, combStrength: 0.8, rootColor: "#24160e", tipColor: "#c89b6d" })],
    ["hair-dual-pass-core", createHairKajiyaKayShaderSpec({ fringeMode: "dual-pass", primaryShift: -0.1, secondaryShift: 0.16 })],
    ["hair-dual-pass-fringe", createHairKajiyaKayFringePassSpec({ primaryShift: -0.1, secondaryShift: 0.16 })],
    ["hair-a2c", createHairKajiyaKayShaderSpec({ fringeMode: "alpha-to-coverage", strandRoughness: 0.34 })],
    ["realistic-eye", createRealisticEyeShaderSpec({ irisColor: "#2b7a78", limbusColor: "#0a151c", pupilDilation: 0.35, corneaIor: 1.376, irisDepthMm: 2.6, tearWetness: 0.85 })],
    ["sss-skin", createSubsurfaceShaderSpec({ preset: "skin" })],
    ["sss-jade", createSubsurfaceShaderSpec({ preset: "jade" })],
    ["sss-wax", createSubsurfaceShaderSpec({ preset: "wax" })],
    ["sss-marble", createSubsurfaceShaderSpec({ preset: "marble" })],
    ["sss-foliage", createSubsurfaceShaderSpec({ preset: "foliage" })],
    ["velvet-burgundy", createVelvetShaderSpec({ color: "#3b0a2a", sheenColor: "#e6a4cc", fuzzRoughness: 0.38, subsurface: 0.25 })]
  ];

  it("compiles all dual material shaders in GLSL ES 3.00 (glslangValidator) and validates paired WGSL stages & uniform parity", () => {
    for (const [label, spec] of allMaterialSpecs) {
      validateGlslStage(spec.standaloneGlsl.vertex, "vert", label);
      validateGlslStage(spec.standaloneGlsl.fragment, "frag", label);
      assertValidWgslStage(spec.wgsl.vertex, "material-vertex", `${label}.vs.wgsl`);
      assertValidWgslStage(spec.wgsl.fragment, "material-fragment", `${label}.fs.wgsl`);
      assertUniformParity(spec, label);
    }
  });

  it("compiles Jimenez 2-pass Separable SSS GLSL ES 3.00 and validates paired depth-aware WGSL stages", () => {
    validateGlslStage(SEPARABLE_SSS_GLSL, "frag", "separable-sss");
    assertValidWgslStage(SEPARABLE_SSS_WGSL, "post-fragment-depth", "separable-sss.wgsl");

    const pass = createSeparableSSSPass({ width: 0.018, falloff: [1.0, 0.37, 0.30], strength: [0.48, 0.41, 0.28] });
    validateGlslStage(pass.horizontal.glsl, "frag", "separable-sss-h");
    validateGlslStage(pass.vertical.glsl, "frag", "separable-sss-v");
    assertValidWgslStage(pass.horizontal.wgsl, "post-fragment-depth", "separable-sss-h.wgsl");
    assertValidWgslStage(pass.vertical.wgsl, "post-fragment-depth", "separable-sss-v.wgsl");
    expect(SEPARABLE_SSS_GLSL_BODY).toContain("u_depthLinear");
    expect(SEPARABLE_SSS_GLSL_BODY).toContain("sssAccumPair");
    expect(SEPARABLE_SSS_WGSL).toContain("u_depthLinear");
    expect(SEPARABLE_SSS_WGSL).toContain("sssAccumPair");

    // Verify full Aura3D postEffectBuilders.shaderPass contract for both horizontal & vertical passes
    for (const dirPass of pass.passes) {
      const built = postEffectBuilders.shaderPass({
        name: dirPass.id,
        order: dirPass.order,
        glsl: dirPass.fragmentBodyGlsl,
        wgsl: dirPass.wgsl,
        uniforms: dirPass.uniforms,
        inputs: dirPass.inputs
      });
      expect(built.inputs).toEqual(["color", "depth"]);
      expect(built.fragment.glsl).toContain("void main()");
      expect(built.fragment.wgsl).toContain("@fragment fn fs_main");
    }
  });

  it("validates every dual material spec through Aura3D's PortableShaderMaterial reflection pipeline with 0 diagnostics", () => {
    for (const [label, spec] of allMaterialSpecs) {
      const uniforms: Record<string, AuraCustomUniformSpec> = {};
      for (const [name, u] of Object.entries(spec.uniforms)) {
        uniforms[name] = (
          u.type === "texture2d"
            ? { type: "texture2d" }
            : { type: u.type, value: Array.isArray(u.value) ? [...u.value] : u.value }
        ) as AuraCustomUniformSpec;
      }
      const custom: AuraCustomMaterialSpec = {
        glsl: { vertex: spec.glsl.vertex, fragment: spec.glsl.fragment },
        wgsl: { vertex: spec.wgsl.vertex, fragment: spec.wgsl.fragment },
        uniforms,
        ...(spec.transparent !== undefined ? { transparent: spec.transparent } : {}),
        ...(spec.depthWrite !== undefined ? { depthWrite: spec.depthWrite } : {}),
        ...(spec.doubleSided ? { side: "double" as const } : {})
      };
      const compiled = createCustomShaderMaterial(custom, label);
      expect(compiled.diagnostics, `${label}: portable shader diagnostics`).toEqual([]);
      expect(compiled.sources.wgsl?.vertex).toContain("/* @aura3d-bindings */");
      expect(compiled.sources.wgsl?.fragment).toContain("/* @aura3d-bindings */");
    }
  });

  describe("1. GPU Shell Fur (furShells)", () => {
    it("enforces shell layer bounds [4, 32], density [4, 512], length (0, 0.5], taper [0, 4], and droop [0, 1] with RangeError", () => {
      // Valid boundary values
      expect(createFurShellsShaderSpec({ layers: 4 }).metadata.layers).toBe(4);
      expect(createFurShellsShaderSpec({ layers: 32 }).metadata.layers).toBe(32);

      // Invalid layers -> RangeError
      expect(() => createFurShellsShaderSpec({ layers: 3 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ layers: 33 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ layers: 0 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ layers: -4 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ layers: 12.5 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ layers: Number.NaN })).toThrow(RangeError);

      // Invalid density -> RangeError
      expect(() => createFurShellsShaderSpec({ density: 0 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ density: 2 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ density: 1024 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ density: Number.POSITIVE_INFINITY })).toThrow(RangeError);

      // Invalid length / taper / droop -> RangeError
      expect(() => createFurShellsShaderSpec({ length: 0 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ length: -0.05 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ length: 1.2 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ taper: -0.1 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ taper: 5 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ droop: -0.1 })).toThrow(RangeError);
      expect(() => createFurShellsShaderSpec({ droop: 1.5 })).toThrow(RangeError);
    });

    it("clamps instanced shell layer indices monotonically and computes quadratic tapered cylinder cutouts & root-to-tip AO", () => {
      expect(computeFurShellHeight(-5, 16)).toBe(0);
      expect(computeFurShellHeight(0, 16)).toBe(0);
      expect(computeFurShellHeight(15, 16)).toBe(1);
      expect(computeFurShellHeight(99, 16)).toBe(1);
      expect(() => computeFurShellHeight(0, 2)).toThrow(RangeError);
      expect(() => computeFurShellHeight(0, 64)).toThrow(RangeError);

      // Base shell is solid; higher shells taper quadratically and clip past strandHeight
      expect(computeFurStrandRadius(0, 0.7, 1.6)).toBe(0.5);
      const rLow = computeFurStrandRadius(0.2, 0.8, 1.6);
      const rMid = computeFurStrandRadius(0.5, 0.8, 1.6);
      const rTip = computeFurStrandRadius(0.75, 0.8, 1.6);
      const rClip = computeFurStrandRadius(0.85, 0.8, 1.6);
      expect(rLow).toBeGreaterThan(rMid);
      expect(rMid).toBeGreaterThan(rTip);
      expect(rTip).toBeGreaterThan(0);
      expect(rClip).toBe(0);

      // Root-to-tip AO increases monotonically from 0.22 to 1.0
      const aoRoot = computeFurRootToTipAo(0);
      const aoMid = computeFurRootToTipAo(0.5);
      const aoTip = computeFurRootToTipAo(1);
      expect(aoRoot).toBeCloseTo(0.22, 6);
      expect(aoMid).toBeGreaterThan(aoRoot);
      expect(aoTip).toBeCloseTo(1.0, 6);

      // Comb flow variant exposes u_combFlow texture2d uniform; default variant is zero-texture
      const plain = createFurShellsShaderSpec({ layers: 12 });
      const combed = createFurShellsShaderSpec({ layers: 12, hasCombFlow: true, combStrength: 0.9 });
      expect(plain.uniforms.u_combFlow).toBeUndefined();
      expect(combed.uniforms.u_combFlow?.type).toBe("texture2d");
      expect(combed.glsl.vertex).toContain("gl_InstanceID");
      expect(combed.wgsl.vertex).toContain("@builtin(instance_index)");
    });
  });

  describe("2. Kajiya-Kay / Scheuermann Hair (hairKajiyaKay)", () => {
    it("shifts hair tangents accurately and evaluates dual shifted Kajiya-Kay specular lobes", () => {
      const T: readonly [number, number, number] = [0, -1, 0];
      const N: readonly [number, number, number] = [0, 0, 1];
      const t1 = shiftHairTangent(T, N, -0.15);
      const t2 = shiftHairTangent(T, N, 0.22);

      // Unit-length normalized shifted tangents
      expect(Math.hypot(t1[0], t1[1], t1[2])).toBeCloseTo(1, 6);
      expect(Math.hypot(t2[0], t2[1], t2[2])).toBeCloseTo(1, 6);
      // Primary shift moves toward -N, secondary shift moves toward +N
      expect(t1[2]).toBeLessThan(0);
      expect(t2[2]).toBeGreaterThan(0);

      // Peak specular occurs when H is perpendicular to shifted tangent (dot(T, H) == 0 -> sinTH == 1)
      const peak = evaluateKajiyaKayLobe([0, -1, 0], [0, 0, 1], [0, 0, 1], 80);
      const offAxis = evaluateKajiyaKayLobe([0, -1, 0], [0, 0.7, 0.714], [0, 0, 1], 80);
      expect(peak).toBeCloseTo(1.0, 5);
      expect(offAxis).toBeLessThan(peak);
      expect(offAxis).toBeGreaterThan(0);

      // Shifted lobes separate highlights at grazing view angles
      const L: readonly [number, number, number] = [0, 0.4, 0.9165];
      const V: readonly [number, number, number] = [0, -0.2, 0.9798];
      const s1 = evaluateKajiyaKayLobe(t1, L, V, 96);
      const s2 = evaluateKajiyaKayLobe(t2, L, V, 48);
      expect(s1).toBeGreaterThan(0);
      expect(s2).toBeGreaterThan(0);
      expect(s1).not.toBeCloseTo(s2, 3);
    });

    it("supports both dual-pass and alpha-to-coverage fringe modes and throws RangeError on invalid options", () => {
      const dualCore = createHairKajiyaKayShaderSpec({ fringeMode: "dual-pass" });
      const dualFringe = createHairKajiyaKayFringePassSpec();
      const a2c = createHairKajiyaKayShaderSpec({ fringeMode: "alpha-to-coverage" });

      expect(dualCore.transparent).toBe(false);
      expect(dualCore.depthWrite).toBe(true);
      expect(dualCore.alphaToCoverage).toBe(false);
      expect(dualCore.doubleSided).toBe(true);

      expect(dualFringe.id).toBe("hair-kajiya-kay-fringe");
      expect(dualFringe.transparent).toBe(true);
      expect(dualFringe.depthWrite).toBe(false);

      expect(a2c.alphaToCoverage).toBe(true);
      expect(a2c.transparent).toBe(false);
      expect(a2c.depthWrite).toBe(true);
      expect(a2c.glsl.fragment).toContain("fwidth");
      expect(a2c.wgsl.fragment).toContain("fwidth");

      expect(() => createHairKajiyaKayShaderSpec({ fringeMode: "invalid" as never })).toThrow(RangeError);
      expect(() => createHairKajiyaKayShaderSpec({ primaryShift: 2.5 })).toThrow(RangeError);
      expect(() => createHairKajiyaKayShaderSpec({ secondaryShift: -2.0 })).toThrow(RangeError);
      expect(() => createHairKajiyaKayShaderSpec({ strandRoughness: 0.005 })).toThrow(RangeError);
      expect(() => createHairKajiyaKayShaderSpec({ strandRoughness: 1.5 })).toThrow(RangeError);
    });
  });

  describe("3. Zero-Texture Procedural Parallax Eyeball (realisticEye)", () => {
    it("is 100% zero-texture with Voronoi iris, collarette, limbal ring, cornea IOR 1.376, refraction parallax & tear meniscus", () => {
      const spec = createRealisticEyeShaderSpec();
      expect(spec.metadata.zeroTexture).toBe(true);
      expect(spec.metadata.corneaIor).toBe(1.376);
      expect(spec.metadata.corneaF0).toBeCloseTo(computeCorneaF0(1.376), 5);
      expect(computeCorneaF0(1.376)).toBeCloseTo(((1.376 - 1) / (1.376 + 1)) ** 2, 8);

      // Zero texture2d uniforms
      for (const u of Object.values(spec.uniforms)) {
        expect(u.type).not.toBe("texture2d");
      }

      // Required anatomical & optical constructs present in both GLSL and WGSL twins
      for (const src of [spec.glsl.fragment, spec.wgsl.fragment]) {
        expect(src).toContain("eyeVoronoi");
        expect(src).toContain("collaretteBand");
        expect(src).toContain("limbalMask");
        expect(src).toContain("pupilRad");
        expect(src).toContain("refract(");
        expect(src).toContain("meniscusBand");
        expect(src).toContain("corneaF0");
      }

      // Concave iris parallax math verification
      const straight = computeIrisParallaxOffset([0, 0, 1], 1.376, 2.4, 0.2);
      expect(straight[0]).toBeCloseTo(0, 8);
      expect(straight[1]).toBeCloseTo(0, 8);

      const zeroDepth = computeIrisParallaxOffset([0.6, 0, 0.8], 1.376, 0, 0.2);
      expect(zeroDepth[0]).toBeCloseTo(0, 8);

      const angledCenter = computeIrisParallaxOffset([0.6, 0, 0.8], 1.376, 2.4, 0.1);
      const angledRim = computeIrisParallaxOffset([0.6, 0, 0.8], 1.376, 2.4, 0.9);
      expect(angledCenter[0]).toBeLessThan(0); // concave refraction shifts opposite view X
      expect(Math.abs(angledCenter[0])).toBeGreaterThan(Math.abs(angledRim[0])); // deepest at center, shallow at limbus

      // Higher IOR bends ray closer to normal -> smaller tangent parallax shift
      const higherIor = computeIrisParallaxOffset([0.6, 0, 0.8], 1.8, 2.4, 0.1);
      expect(Math.abs(higherIor[0])).toBeLessThan(Math.abs(angledCenter[0]));
    });

    it("throws RangeError on invalid corneaIor, pupilDilation, irisDepthMm, or tearWetness", () => {
      expect(() => createRealisticEyeShaderSpec({ corneaIor: 0.8 })).toThrow(RangeError);
      expect(() => createRealisticEyeShaderSpec({ corneaIor: 3.0 })).toThrow(RangeError);
      expect(() => createRealisticEyeShaderSpec({ corneaIor: Number.NaN })).toThrow(RangeError);
      expect(() => createRealisticEyeShaderSpec({ pupilDilation: 0.02 })).toThrow(RangeError);
      expect(() => createRealisticEyeShaderSpec({ pupilDilation: 0.95 })).toThrow(RangeError);
      expect(() => createRealisticEyeShaderSpec({ irisDepthMm: -0.5 })).toThrow(RangeError);
      expect(() => createRealisticEyeShaderSpec({ irisDepthMm: 12 })).toThrow(RangeError);
      expect(() => createRealisticEyeShaderSpec({ tearWetness: -0.1 })).toThrow(RangeError);
      expect(() => createRealisticEyeShaderSpec({ tearWetness: 1.5 })).toThrow(RangeError);
    });
  });

  describe("4. Single-Pass Subsurface Scattering (subsurface)", () => {
    it("supports all 5 presets (skin, jade, wax, marble, foliage) with physically distinct profiles", () => {
      const presets: readonly SubsurfacePreset[] = ["skin", "jade", "wax", "marble", "foliage"];
      for (const preset of presets) {
        const profile = SUBSURFACE_PRESETS[preset];
        expect(profile).toBeDefined();
        const spec = createSubsurfaceShaderSpec({ preset });
        expect(spec.metadata.preset).toBe(preset);
        expect(spec.uniforms.u_sssParams0?.value).toEqual([
          profile.thickness,
          profile.distortion,
          profile.power,
          profile.scale
        ]);
        expect(spec.doubleSided).toBe(preset === "foliage");
        expect(spec.metadata.screenSpaceDiffusion).toBe(preset === "skin");
      }

      // Wrapped diffuse remains positive at the N.L == 0 terminator
      const terminator = evaluateSinglePassSubsurface([0, 1, 0], [1, 0, 0], [0, 1, 0], { preset: "skin" });
      expect(terminator.wrappedDiffuse[0]).toBeGreaterThan(0);
      // Human skin red channel transmits more strongly than blue channel
      const backlit = evaluateSinglePassSubsurface([0, 0, 1], [0, 0, -1], [0, 0, 1], { preset: "skin" });
      expect(backlit.backlighting[0]).toBeGreaterThan(backlit.backlighting[1]);
      expect(backlit.backlighting[1]).toBeGreaterThan(backlit.backlighting[2]);

      // Thicker slab attenuates backlighting transmittance monotonically
      const thinJade = evaluateSinglePassSubsurface([0, 0, 1], [0, 0, -1], [0, 0, 1], { preset: "jade", thickness: 0.4 });
      const thickJade = evaluateSinglePassSubsurface([0, 0, 1], [0, 0, -1], [0, 0, 1], { preset: "jade", thickness: 3.5 });
      expect(thinJade.backlighting[1]).toBeGreaterThan(thickJade.backlighting[1]);

      // Invalid preset / params throw RangeError
      expect(() => createSubsurfaceShaderSpec({ preset: "plastic" as never })).toThrow(RangeError);
      expect(() => createSubsurfaceShaderSpec({ preset: "skin", thickness: 0 })).toThrow(RangeError);
      expect(() => createSubsurfaceShaderSpec({ preset: "skin", thickness: 25 })).toThrow(RangeError);
      expect(() => createSubsurfaceShaderSpec({ preset: "wax", distortion: -0.1 })).toThrow(RangeError);
      expect(() => createSubsurfaceShaderSpec({ preset: "wax", distortion: 3.0 })).toThrow(RangeError);
    });
  });

  describe("5. Jimenez 2-Pass Separable Screen-Space SSS (separableSSS)", () => {
    it("normalizes horizontal and vertical kernel weights to sum exactly to 1.0 per RGB channel", () => {
      const configs = [
        {},
        { width: 0.025, falloff: [1.0, 0.37, 0.30] as const, strength: [0.48, 0.41, 0.28] as const },
        { width: 0.01, falloff: [0.9, 0.5, 0.2] as const, strength: [1.0, 1.0, 1.0] as const },
        { width: 0.04, falloff: "#ff5e4d", strength: "#7a6847" },
        { width: 0.02, strength: [0, 0, 0] as const }
      ];

      for (const cfg of configs) {
        const pass = createSeparableSSSPass(cfg);
        expect(pass.passes).toHaveLength(2);
        expect(pass.horizontal.direction).toEqual([1, 0]);
        expect(pass.vertical.direction).toEqual([0, 1]);
        expect(pass.horizontal.inputs).toEqual(["color", "depth"]);
        expect(pass.vertical.inputs).toEqual(["color", "depth"]);
        expect(pass.kernel).toHaveLength(11);

        // Verify symmetry and exact per-channel sum == 1.0 on full 11-tap kernel
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        for (let i = 0; i < pass.kernel.length; i += 1) {
          const tap = pass.kernel[i]!;
          const mirror = pass.kernel[pass.kernel.length - 1 - i]!;
          expect(tap.offset).toBeCloseTo(-mirror.offset, 12);
          expect(tap.weight[0]).toBeCloseTo(mirror.weight[0], 12);
          expect(tap.weight[1]).toBeCloseTo(mirror.weight[1], 12);
          expect(tap.weight[2]).toBeCloseTo(mirror.weight[2], 12);
          expect(tap.weight[0]).toBeGreaterThanOrEqual(0);
          expect(tap.weight[1]).toBeGreaterThanOrEqual(0);
          expect(tap.weight[2]).toBeGreaterThanOrEqual(0);
          sumR += tap.weight[0];
          sumG += tap.weight[1];
          sumB += tap.weight[2];
        }
        expect(sumR).toBeCloseTo(1.0, 12);
        expect(sumG).toBeCloseTo(1.0, 12);
        expect(sumB).toBeCloseTo(1.0, 12);

        // Verify packed uniform weights (center + 2 * 5 symmetric pairs) also sum to 1.0 per channel
        for (const dirPass of pass.passes) {
          const u = dirPass.uniforms;
          for (let ch = 0; ch < 3; ch += 1) {
            const packedSum =
              u.u_sssKernel0![ch]! +
              2 *
                (u.u_sssKernel1![ch]! +
                  u.u_sssKernel2![ch]! +
                  u.u_sssKernel3![ch]! +
                  u.u_sssKernel4![ch]! +
                  u.u_sssKernel5![ch]!);
            expect(packedSum).toBeCloseTo(1.0, 12);
          }
        }
      }

      // Red channel scatters wider than green and blue under default human skin profile
      const skinKernel = computeSeparableSSSKernel({ falloff: [1.0, 0.37, 0.30], strength: [1, 1, 1] }, 11);
      const variance = (ch: 0 | 1 | 2): number =>
        skinKernel.reduce((acc, tap) => acc + tap.weight[ch] * tap.offset * tap.offset, 0);
      expect(variance(0)).toBeGreaterThan(variance(1));
      expect(variance(1)).toBeGreaterThan(variance(2));

      // Verify uniform direction vector packing
      const hUniforms = buildSeparableSSSUniforms({ width: 0.02 }, [1, 0]);
      const vUniforms = buildSeparableSSSUniforms({ width: 0.02 }, [0, 1]);
      expect(hUniforms.u_sssParams?.slice(0, 3)).toEqual([1, 0, 0.02]);
      expect(vUniforms.u_sssParams?.slice(0, 3)).toEqual([0, 1, 0.02]);

      // Invalid options throw RangeError
      expect(() => createSeparableSSSPass({ width: 0 })).toThrow(RangeError);
      expect(() => createSeparableSSSPass({ width: -0.01 })).toThrow(RangeError);
      expect(() => createSeparableSSSPass({ width: 10 })).toThrow(RangeError);
      expect(() => createSeparableSSSPass({ strength: [1.5, 0.2, 0.1] })).toThrow(RangeError);
      expect(() => computeSeparableSSSKernel({}, 10)).toThrow(RangeError);
      expect(() => computeSeparableSSSKernel({}, 3)).toThrow(RangeError);
    });
  });

  describe("6. Charlie Microfiber Velvet Sheen (velvet)", () => {
    it("enforces Estevez-Kulla Charlie NDF & Neubelt visibility bounds and grazing microfiber peak", () => {
      // Grazing (nDotH -> 0) must exceed normal-incidence (nDotH == 1) for velvet sheen
      for (const r of [0.05, 0.25, 0.5, 1.0]) {
        const dGrazing = evaluateCharlieNdf(r, 0.0);
        const dMid = evaluateCharlieNdf(r, 0.5);
        const dNormal = evaluateCharlieNdf(r, 1.0);
        expect(Number.isFinite(dGrazing)).toBe(true);
        expect(Number.isFinite(dNormal)).toBe(true);
        expect(dGrazing).toBeGreaterThan(dMid);
        expect(dMid).toBeGreaterThan(dNormal);
        expect(dNormal).toBeGreaterThan(0);
      }

      // Neubelt visibility is symmetric, strictly >= 0.25, and bounded near double-grazing
      expect(evaluateNeubeltVisibility(1, 1)).toBeCloseTo(0.25, 8);
      expect(evaluateNeubeltVisibility(0.3, 0.7)).toBeCloseTo(evaluateNeubeltVisibility(0.7, 0.3), 12);
      const vGraze = evaluateNeubeltVisibility(0, 0);
      expect(Number.isFinite(vGraze)).toBe(true);
      expect(vGraze).toBeGreaterThan(0.25);

      // Full Charlie sheen BRDF evaluation scales linearly with sheenColor
      const brdf = evaluateCharlieSheenBrdf(0.42, 0.3, 0.6, 0.15, [0.8, 0.4, 0.6]);
      expect(brdf[0]).toBeCloseTo(brdf[1] * 2, 10);
      expect(brdf[2]).toBeGreaterThan(brdf[1]);

      // Spec metadata & uniforms
      const spec = createVelvetShaderSpec({ color: "#0b3d1e", sheenColor: "#54c272", fuzzRoughness: 0.35, subsurface: 0.3 });
      expect(spec.uniforms.u_velvetParams?.value).toEqual([0.35, 0.3, 1.0, 0.85]);
      expect(spec.glsl.fragment).toContain("velD_Charlie");
      expect(spec.glsl.fragment).toContain("velV_Neubelt");
      expect(spec.wgsl.fragment).toContain("velD_Charlie");
      expect(spec.wgsl.fragment).toContain("velV_Neubelt");

      // Invalid bounds throw RangeError
      expect(() => createVelvetShaderSpec({ fuzzRoughness: 0.01 })).toThrow(RangeError);
      expect(() => createVelvetShaderSpec({ fuzzRoughness: 1.2 })).toThrow(RangeError);
      expect(() => createVelvetShaderSpec({ fuzzRoughness: Number.NaN })).toThrow(RangeError);
      expect(() => createVelvetShaderSpec({ subsurface: -0.05 })).toThrow(RangeError);
      expect(() => createVelvetShaderSpec({ subsurface: 1.5 })).toThrow(RangeError);
      expect(() => evaluateCharlieNdf(0.0, 0.5)).toThrow(RangeError);
    });
  });

  describe("Architectural hygiene (zero Three.js, zero TODOs, public builder module contract)", () => {
    it("contains zero Three.js references and exposes all 6 WP-05 public builders in characterRealism.ts", () => {
      const shadersSrc = readFileSync(
        resolve(process.cwd(), "packages/rendering/src/materials/CharacterRealismShaders.ts"),
        "utf8"
      );
      const buildersSrc = readFileSync(
        resolve(process.cwd(), "packages/engine/src/agent-api/packs/characterRealism.ts"),
        "utf8"
      );

      for (const [file, src] of [
        ["CharacterRealismShaders.ts", shadersSrc],
        ["characterRealism.ts", buildersSrc]
      ] as const) {
        expect(src, `${file}: must not import three`).not.toMatch(/from\s+["']three["']/);
        expect(src, `${file}: must not contain TODO/FIXME`).not.toMatch(/\b(?:TODO|FIXME)\b/);
      }

      for (const fnName of [
        "export function materialFurShells",
        "export function materialHairKajiyaKay",
        "export function materialRealisticEye",
        "export function materialSubsurface",
        "export function effectsSeparableSSS",
        "export function materialVelvet"
      ]) {
        expect(buildersSrc).toContain(fnName);
      }
      expect(buildersSrc).toContain('from "@aura3d/rendering"');
    });
  });
});
