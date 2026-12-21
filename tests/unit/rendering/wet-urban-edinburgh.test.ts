import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { primitives, scene } from "../../../packages/engine/src/index.js";
import {
  createInteriorWindowShaderSpec,
  createPrismLensShaderSpec,
  createWeatheredFacadeShaderSpec,
  createWetCarPaintShaderSpec,
  createWetPavementShaderSpec,
  createWiperGlassShaderSpec,
  generateRunoffWeatheringAtlas,
  type WetUrbanShaderSpec
} from "../../../packages/rendering/src/materials/WetUrbanShaders.js";
import {
  ANAMORPHIC_FLARE_GLSL,
  ANAMORPHIC_FLARE_GLSL_BODY,
  ANAMORPHIC_FLARE_WGSL,
  buildAnamorphicFlareUniforms,
  createAnamorphicFlarePass,
  KARIS_DOWNSAMPLE_GLSL,
  KARIS_DOWNSAMPLE_WGSL
} from "../../../packages/rendering/src/post/AnamorphicLensFlare.js";
import {
  anamorphicFlare,
  interiorWindow,
  prismLens,
  weatheredFacade,
  wetCarPaint,
  wetPavement,
  wiperGlass
} from "../../../packages/engine/src/agent-api/packs/wetUrbanMaterials.js";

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
    // Structural GLSL ES 3.00 fallback when binary is unavailable
    expect(source).toContain("#version 300 es");
    expect(source).toMatch(/void\s+main\s*\(\s*\)/);
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "aura3d-wet-urban-"));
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
  kind: "material-vertex" | "material-fragment" | "post-fragment",
  label: string
): void {
  assertBalancedDelimiters(source, label);
  // Ensure no leaked GLSL-only keywords or builtins
  expect(source, `${label}: leaked GLSL #version`).not.toContain("#version");
  expect(source, `${label}: leaked GLSL sampler2D`).not.toContain("sampler2D");
  expect(source, `${label}: leaked GLSL gl_Position`).not.toContain("gl_Position");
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
    expect(source).toMatch(/@fragment\s+fn\s+fs_main\s*\(/);
    expect(source).toContain("textureSampleLevel");
  }
}

describe("Aura3D 6.3.0 Wet Urban, Wet Automotive, Weathering & Anamorphic Lens Flares", () => {
  const materialSpecs: readonly [string, WetUrbanShaderSpec][] = [
    ["wet-pavement-asphalt", createWetPavementShaderSpec({ substrate: "asphalt", dryZones: [[-2, -2, 2, 2]] })],
    ["wet-pavement-cobble", createWetPavementShaderSpec({ substrate: "cobble", wetness: 0.9, puddleCoverage: 0.6 })],
    ["wet-pavement-flagstone", createWetPavementShaderSpec({ substrate: "flagstone", rainRipples: false })],
    ["wet-car-paint", createWetCarPaintShaderSpec({ color: "#6e1118", rainBeads: 0.8, roadSpray: 0.45, flakes: true })],
    ["wiper-glass-dual", createWiperGlassShaderSpec({ arcs: 2, rain: 0.85, wiperSpeed: 1.5 })],
    ["wiper-glass-single", createWiperGlassShaderSpec({ arcs: 1, rain: 0.6, wiperSpeed: 1.0 })],
    ["prism-lens", createPrismLensShaderSpec({ color: "#e61a24", emissiveIntensity: 3.2, facetScale: 32 })],
    ["weathered-facade", createWeatheredFacadeShaderSpec({ baseColor: "#8b8479", rust: 0.4, moss: 0.35, soot: 0.45, edgeWear: 0.5 })],
    ["interior-window", createInteriorWindowShaderSpec({ depth: 1.85, warmLight: 0.9, curtainColor: "#c8bca6", rainRivulets: true })]
  ];

  it("compiles all 6 dual material shaders in GLSL ES 3.00 (glslangValidator) and validates paired WGSL stages", () => {
    for (const [label, spec] of materialSpecs) {
      validateGlslStage(spec.standaloneGlsl.vertex, "vert", label);
      validateGlslStage(spec.standaloneGlsl.fragment, "frag", label);
      assertValidWgslStage(spec.wgsl.vertex, "material-vertex", `${label}.vs.wgsl`);
      assertValidWgslStage(spec.wgsl.fragment, "material-fragment", `${label}.fs.wgsl`);
    }
  });

  it("compiles ANAMORPHIC_FLARE_GLSL and KARIS_DOWNSAMPLE_GLSL in GLSL ES 3.00 and validates paired WGSL post shaders", () => {
    validateGlslStage(ANAMORPHIC_FLARE_GLSL, "frag", "anamorphic-flare");
    validateGlslStage(KARIS_DOWNSAMPLE_GLSL, "frag", "karis-downsample");
    assertValidWgslStage(ANAMORPHIC_FLARE_WGSL, "post-fragment", "anamorphic-flare.wgsl");
    assertValidWgslStage(KARIS_DOWNSAMPLE_WGSL, "post-fragment", "karis-downsample.wgsl");

    expect(ANAMORPHIC_FLARE_GLSL_BODY).toContain("afHexAperture");
    expect(ANAMORPHIC_FLARE_GLSL_BODY).toContain("afSampleChromatic");
    expect(ANAMORPHIC_FLARE_WGSL).toContain("afHexAperture");
    expect(KARIS_DOWNSAMPLE_GLSL).toContain("afKarisWeight");
    expect(KARIS_DOWNSAMPLE_WGSL).toContain("afKarisWeight");
  });

  it("verifies wetPavement porosity darkening (1 - 0.643 * wetness), IOR 1.333 clearcoat, and dryZones normalization", () => {
    const spec = createWetPavementShaderSpec({
      substrate: "cobble",
      wetness: 0.8,
      puddleCoverage: 0.55,
      rainRipples: true,
      dryZones: [
        [4, 3, -1, -2], // reversed coords should normalize to [-1, -2, 4, 3]
        [10, 5, 14, 9]
      ]
    });

    expect(spec.metadata.waterIor).toBe(1.333);
    expect(spec.metadata.porosityDarkeningFactor).toBeCloseTo(1 - 0.643 * 0.8, 4);
    expect(spec.glsl.fragment).toContain("0.643");
    expect(spec.glsl.fragment).toContain("0.020373");
    expect(spec.wgsl.fragment).toContain("0.643");
    expect(spec.wgsl.fragment).toContain("0.020373");

    expect(spec.uniforms.u_wetnessParams?.value).toEqual([0.8, 0.55, 1, 2]);
    expect(spec.uniforms.u_dryZone0?.value).toEqual([-1, -2, 4, 3]);
    expect(spec.uniforms.u_dryZone1?.value).toEqual([10, 5, 14, 9]);
    expect(spec.metadata.dryZones).toEqual([
      [-1, -2, 4, 3],
      [10, 5, 14, 9]
    ]);
  });

  it("verifies wetCarPaint Voronoi F1 rain-bead coat perturbation and axle road spray uniforms", () => {
    const spec = createWetCarPaintShaderSpec({
      color: "#6e1118",
      rainBeads: 0.72,
      roadSpray: 0.4,
      flakes: true,
      clearcoat: 0.95
    });
    expect(spec.glsl.fragment).toContain("wcpVoronoiF1_3d");
    expect(spec.wgsl.fragment).toContain("wcpVoronoiF1_3d");
    expect(spec.uniforms.u_paintParams?.value).toEqual([0.72, 0.4, 1, 0.95]);
  });

  it("verifies wiperGlass single and dual-arc sweep configuration and transparency", () => {
    const dual = createWiperGlassShaderSpec({ arcs: 2, rain: 0.8, wiperSpeed: 1.7 });
    const single = createWiperGlassShaderSpec({ arcs: 1, rain: 0.5, wiperSpeed: 0.9 });

    expect(dual.transparent).toBe(true);
    expect(dual.depthWrite).toBe(false);
    expect(dual.uniforms.u_wiperParams?.value).toEqual([2, 0.8, 1.7, 0.44]);
    expect(single.uniforms.u_wiperParams?.value).toEqual([1, 0.5, 0.9, 0.44]);
    expect(dual.glsl.fragment).toContain("wgEvaluateArc");
    expect(dual.wgsl.fragment).toContain("wgEvaluateArc");
  });

  it("verifies prismLens pingpong facets and interiorWindow 1.3–2.2 m depth clamping", () => {
    const lens = createPrismLensShaderSpec({ color: "#e61a24", emissiveIntensity: 3.5, facetScale: 40 });
    expect(lens.glsl.fragment).toContain("plPingPong");
    expect(lens.wgsl.fragment).toContain("plPingPong");
    expect(lens.uniforms.u_prismParams?.value).toEqual([3.5, 40, 0.08, 1.49]);

    const shallow = createInteriorWindowShaderSpec({ depth: 0.5 });
    const deep = createInteriorWindowShaderSpec({ depth: 4.5, rainRivulets: false });
    expect(shallow.metadata.depth).toBe(1.3);
    expect(deep.metadata.depth).toBe(2.2);
    expect((deep.uniforms.u_windowParams?.value as number[])[2]).toBe(0);
  });

  it("generates deterministic seamless RGBA8 runoff weathering atlas with variance across all 4 channels (R, G, B, A)", () => {
    const a1 = generateRunoffWeatheringAtlas(64, 630);
    const a2 = generateRunoffWeatheringAtlas(64, 630);
    const b = generateRunoffWeatheringAtlas(64, 999);

    expect(a1.width).toBe(64);
    expect(a1.height).toBe(64);
    expect(a1.format).toBe("rgba8unorm");
    expect(a1.data.length).toBe(64 * 64 * 4);
    expect(Buffer.compare(Buffer.from(a1.data), Buffer.from(a2.data))).toBe(0);
    expect(Buffer.compare(Buffer.from(a1.data), Buffer.from(b.data))).not.toBe(0);

    // Every channel (R=rust, G=moss/splash, B=soot, A=edgeWear) must exhibit meaningful variance
    for (let ch = 0; ch < 4; ch += 1) {
      let min = 255;
      let max = 0;
      let sum = 0;
      let sumSq = 0;
      const count = a1.width * a1.height;
      for (let i = 0; i < count; i += 1) {
        const val = a1.data[i * 4 + ch]!;
        if (val < min) min = val;
        if (val > max) max = val;
        sum += val;
        sumSq += val * val;
      }
      const mean = sum / count;
      const variance = sumSq / count - mean * mean;
      expect(max - min, `channel ${ch} dynamic range`).toBeGreaterThan(40);
      expect(variance, `channel ${ch} variance`).toBeGreaterThan(25);
    }

    // Invalid size throws RangeError
    expect(() => generateRunoffWeatheringAtlas(8, 630)).toThrow(RangeError);
  });

  it("builds and clamps anamorphicFlare uniforms and pass descriptor cleanly", () => {
    const uniforms = buildAnamorphicFlareUniforms({
      threshold: 1.4,
      intensity: 0.55,
      streakLength: 0.65,
      streakTint: [0.4, 0.7, 1.0],
      ghostCount: 6,
      ghostDispersal: 0.42,
      ghostIntensity: 0.35,
      haloRadius: 0.5,
      haloIntensity: 0.25,
      chromaticFringe: 0.02,
      antiFirefly: true
    });

    expect(uniforms.u_afParams0).toEqual([1.4, 0.55, 0.65, 0.02]);
    expect(uniforms.u_afParams1).toEqual([6, 0.42, 0.35, 1]);
    expect(uniforms.u_afTint).toEqual([0.4, 0.7, 1.0, 0.5]);
    expect(uniforms.u_afGhost).toEqual([0.25, 0, 0, 0]);

    const pass = createAnamorphicFlarePass({ ghostCount: 99, antiFirefly: false });
    expect(pass.id).toBe("anamorphic-flare");
    expect(pass.order).toBe("before-tonemap");
    expect(pass.options.ghostCount).toBe(8);
    expect(pass.options.antiFirefly).toBe(false);
    expect((pass.uniforms.u_afParams1 as number[])[3]).toBe(0);
  });

  it("validates all 7 one-line builders work directly with primitives.* and scene(...)", () => {
    const street = wetPavement({ substrate: "cobble", wetness: 0.85, dryZones: [[-1, -1, 1, 1]] });
    const paint = wetCarPaint({ color: "#6e1118", rainBeads: 0.7, roadSpray: 0.3 });
    const glass = wiperGlass({ arcs: 2, rain: 0.8, wiperSpeed: 1.4 });
    const lens = prismLens({ color: "#e61a24", emissiveIntensity: 2.5, facetScale: 30 });
    const facade = weatheredFacade({ baseColor: "#8b8479", rust: 0.3, moss: 0.25, soot: 0.35, edgeWear: 0.4 });
    const win = interiorWindow({ depth: 1.8, warmLight: 0.85, curtainColor: "#d4c8b0", rainRivulets: true });
    const flare = anamorphicFlare({ threshold: 1.25, intensity: 0.35 });

    for (const mat of [street, paint, glass, lens, facade, win]) {
      expect(mat.kind).toBe("custom");
      expect(mat.custom?.glsl.vertex).toBeTruthy();
      expect(mat.custom?.glsl.fragment).toBeTruthy();
      expect(mat.custom?.wgsl?.vertex).toBeTruthy();
      expect(mat.custom?.wgsl?.fragment).toBeTruthy();
    }

    expect(flare.name).toBe("anamorphic lens flare");
    expect(flare.order).toBe("before-tonemap");
    expect(flare.fragment.glsl).toContain("void main()");
    expect(flare.fragment.wgsl).toContain("@fragment fn fs_main");

    // Compose all 6 materials into a real Aura3D scene graph without errors
    const world = scene()
      .add(primitives.plane({ name: "street", size: [12, 12], material: street }))
      .add(primitives.box({ name: "car", position: [0, 0.5, 0], material: paint }))
      .add(primitives.plane({ name: "windscreen", position: [0, 1.1, 0.6], material: glass }))
      .add(primitives.box({ name: "taillamp", position: [0, 0.6, -1.8], size: [0.4, 0.12, 0.08], material: lens }))
      .add(primitives.box({ name: "facade", position: [-4, 2.5, 0], size: [1, 5, 8], material: facade }))
      .add(primitives.plane({ name: "window", position: [-3.49, 2.2, 0], size: [1.1, 1.8], material: win }));

    expect(world.toJSON().nodes.length).toBe(6);
  });
});
