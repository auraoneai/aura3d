import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HILLAIRE_ATMOSPHERE_GLSL,
  HILLAIRE_ATMOSPHERE_PRESETS,
  HILLAIRE_ATMOSPHERE_WGSL,
  HILLAIRE_SKY_PORTABLE_BINDINGS,
  evaluateAerialPerspective,
  evaluateHillaireLightingProbe,
  evaluateHillaireSky,
  evaluateHillaireSkySH,
  evaluateMultiScatterTransfer,
  evaluateTransmittance,
  henyeyGreensteinPhase,
  hillaireAtmosphereFrame,
  hillaireSkyFragmentGlsl,
  hillaireSkyVertexGlsl,
  hillaireSkyWgsl,
  hillaireSunDirection,
  packHillaireUniforms,
  rayleighPhase
} from "../../../packages/rendering/src/atmosphere/HillaireAtmosphere.js";
import {
  CLOUD_SHADOW_GLSL,
  CLOUD_SHADOW_WGSL,
  VOLUMETRIC_CLOUD_PRESETS,
  VOLUMETRIC_CLOUDS_PORTABLE_BINDINGS,
  beerPowderAttenuation,
  cloudHeightProfile,
  dualLobeHGPhase,
  evaluateCloudDensity3D,
  ignBlueNoise,
  packVolumetricCloudsUniforms,
  sampleCloudShadowAt,
  tileablePerlinWorley3D,
  volumetricCloudsFragmentGlsl,
  volumetricCloudsFrame,
  volumetricCloudsVertexGlsl,
  volumetricCloudsWgsl
} from "../../../packages/rendering/src/atmosphere/VolumetricClouds.js";
import { skyHillaire, worldClouds } from "../../../packages/engine/src/agent-api/world/clouds.js";
import { toSceneNode } from "../../../packages/engine/src/agent-api/nodes/builder.js";

const glslangAvailable = spawnSync("glslangValidator", ["--version"]).status === 0;

function validateGlslPair(vertex: string, fragment: string, label: string): void {
  expect(vertex.startsWith("#version 300 es")).toBe(true);
  expect(fragment.startsWith("#version 300 es")).toBe(true);
  for (const [stage, src] of [["vertex", vertex], ["fragment", fragment]] as const) {
    const uniforms = [...src.matchAll(/^\s*uniform\s+\w+\s+(\w+)\s*(?:\[\d+\])?\s*;/gm)].map((m) => m[1]!);
    expect(new Set(uniforms).size, `${label} ${stage} has duplicate uniform`).toBe(uniforms.length);
  }
  if (!glslangAvailable) return;
  const dir = mkdtempSync(join(tmpdir(), "a3d-atmo-"));
  try {
    writeFileSync(join(dir, "s.vert"), vertex);
    writeFileSync(join(dir, "s.frag"), fragment);
    const res = spawnSync("glslangValidator", [join(dir, "s.vert"), join(dir, "s.frag")], { encoding: "utf8" });
    expect(`${res.stdout}${res.stderr}`.trim(), label).not.toMatch(/ERROR/);
    expect(res.status, `${label}: ${res.stdout}${res.stderr}`).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertWgslBindings(wgsl: { readonly vertex: string; readonly fragment: string }, bindings: readonly { readonly name: string }[]): void {
  expect(wgsl.vertex).toContain("/* @aura3d-bindings */");
  expect(wgsl.fragment).toContain("/* @aura3d-bindings */");
  expect(wgsl.vertex).toMatch(/@vertex\s+fn\s+vs_main/);
  expect(wgsl.fragment).toMatch(/@fragment\s+fn\s+fs_main/);
  const declared = new Set(bindings.map((b) => b.name));
  const used = new Set([...`${wgsl.vertex}\n${wgsl.fragment}`.matchAll(/\baura\.(\w+)/g)].map((m) => m[1]!));
  expect(used.size).toBeGreaterThan(0);
  for (const name of used) {
    expect([name, declared.has(name)]).toEqual([name, true]);
  }
}

describe("HillaireAtmosphere (EGSR 2020 physical multi-scattering sky)", () => {
  it("generates valid GLSL 300 es + WGSL stages matching portable bindings", () => {
    validateGlslPair(hillaireSkyVertexGlsl(), hillaireSkyFragmentGlsl({ steps: 16, stars: true }), "hillaire-sky-stars");
    validateGlslPair(hillaireSkyVertexGlsl(), hillaireSkyFragmentGlsl({ steps: 12, stars: false }), "hillaire-sky-nostars");
    assertWgslBindings(hillaireSkyWgsl({ steps: 16, stars: true }), HILLAIRE_SKY_PORTABLE_BINDINGS);
    assertWgslBindings(hillaireSkyWgsl({ steps: 12, stars: false }), HILLAIRE_SKY_PORTABLE_BINDINGS);
    expect(HILLAIRE_ATMOSPHERE_GLSL).toContain("a3dHillaireAerialPerspective");
    expect(HILLAIRE_ATMOSPHERE_WGSL).toContain("a3dHillaireAerialPerspective");
  });

  it("provides physically distinct Earth, Mars, Titan, Dusk, and Golden-Hour optical presets", () => {
    expect(Object.keys(HILLAIRE_ATMOSPHERE_PRESETS).sort()).toEqual(["dusk", "earth", "golden-hour", "mars", "titan"]);

    const earth = hillaireAtmosphereFrame({ preset: "earth", sunElevationDeg: 45 });
    const earthZenith = evaluateHillaireSky(earth, [0, 1, 0], { includeSunDisc: false });
    expect(earthZenith[2]).toBeGreaterThan(earthZenith[0]); // Rayleigh blue zenith

    const mars = hillaireAtmosphereFrame({ preset: "mars", sunElevationDeg: 35 });
    const marsZenith = evaluateHillaireSky(mars, [0, 1, 0], { includeSunDisc: false });
    expect(marsZenith[0]).toBeGreaterThan(marsZenith[2]); // dusty ochre-red Martian sky

    const titan = hillaireAtmosphereFrame({ preset: "titan", sunElevationDeg: 35 });
    const titanZenith = evaluateHillaireSky(titan, [0, 1, 0], { includeSunDisc: false });
    expect(titanZenith[0]).toBeGreaterThan(titanZenith[1]);
    expect(titanZenith[1]).toBeGreaterThan(titanZenith[2]); // dense orange tholin haze

    const dusk = hillaireAtmosphereFrame({ preset: "dusk" });
    expect(dusk.starIntensity).toBeGreaterThan(0);
    expect(dusk.sunElevationDeg).toBeLessThan(0);

    const golden = hillaireAtmosphereFrame({ preset: "golden-hour" });
    const goldenSunT = evaluateTransmittance(golden.cameraAltitudeKm, golden.sunDirection[1], golden);
    expect(goldenSunT[0]).toBeGreaterThan(goldenSunT[2]); // low sun reddens naturally via Rayleigh + ozone extinction
  });

  it("maintains strict physical bounds on transmittance, multi-scatter, aerial perspective, and ground-to-orbit sky", () => {
    const earth = hillaireAtmosphereFrame({ preset: "earth", sunElevationDeg: 30 });

    const tZenith = evaluateTransmittance(0.05, 1.0, earth);
    const tHorizon = evaluateTransmittance(0.05, 0.05, earth);
    const tOrbit = evaluateTransmittance(200.0, 0.5, earth);
    const tPlanetHit = evaluateTransmittance(0.05, -0.5, earth);

    for (const t of [tZenith, tHorizon, tOrbit, tPlanetHit]) {
      for (const ch of t) {
        expect(Number.isFinite(ch)).toBe(true);
        expect(ch).toBeGreaterThanOrEqual(0);
        expect(ch).toBeLessThanOrEqual(1);
      }
    }
    // Zenith is clearer than horizon; orbit has near-unity transmittance; hitting planet occludes.
    expect(tZenith[2]).toBeGreaterThan(tHorizon[2]);
    expect(tOrbit[0]).toBeGreaterThan(0.99);
    expect(tPlanetHit).toEqual([0, 0, 0]);

    // Multi-scatter transfer stays finite & non-negative.
    const ms = evaluateMultiScatterTransfer(1.0, 0.5, earth);
    for (const ch of ms) {
      expect(Number.isFinite(ch)).toBe(true);
      expect(ch).toBeGreaterThanOrEqual(0);
      expect(ch).toBeLessThan(10);
    }

    // Phase functions satisfy positivity and forward anisotropy.
    expect(rayleighPhase(1)).toBeGreaterThan(rayleighPhase(0));
    expect(henyeyGreensteinPhase(1, 0.8)).toBeGreaterThan(henyeyGreensteinPhase(0, 0.8));
    expect(henyeyGreensteinPhase(0, 0.8)).toBeGreaterThan(henyeyGreensteinPhase(-1, 0.8));

    // Aerial perspective decreases transmittance monotonically with distance.
    const ap0 = evaluateAerialPerspective(earth, [0, 0.05, 1], 0);
    const apNear = evaluateAerialPerspective(earth, [0, 0.05, 1], 5);
    const apFar = evaluateAerialPerspective(earth, [0, 0.05, 1], 40);
    expect(ap0.transmittance).toEqual([1, 1, 1]);
    expect(ap0.inscatter).toEqual([0, 0, 0]);
    expect(apFar.transmittance[2]).toBeLessThan(apNear.transmittance[2]);
    expect(apFar.inscatter[2]).toBeGreaterThan(apNear.inscatter[2]);

    // Ground-to-orbit sky evaluation remains finite and bounded.
    const orbitFrame = hillaireAtmosphereFrame({ preset: "earth", sunElevationDeg: 20, cameraAltitudeKm: 220 });
    const limbRad = evaluateHillaireSky(orbitFrame, [0, -0.22, 0.975]);
    for (const ch of limbRad) {
      expect(Number.isFinite(ch)).toBe(true);
      expect(ch).toBeGreaterThanOrEqual(0);
    }
  });

  it("evaluates L2 spherical harmonics, PMREM proxies, and dynamic time-of-day lighting probes", () => {
    const noon = evaluateHillaireLightingProbe(hillaireAtmosphereFrame({ preset: "earth", sunElevationDeg: 60 }));
    const golden = evaluateHillaireLightingProbe(hillaireAtmosphereFrame({ preset: "earth", sunElevationDeg: 6 }));
    const night = evaluateHillaireLightingProbe(hillaireAtmosphereFrame({ preset: "earth", sunElevationDeg: -12 }));

    expect(noon.shL2).toHaveLength(9);
    expect(noon.pmremMipRadiance).toHaveLength(5);
    expect(noon.sunColorHex).toMatch(/^#[0-9a-f]{6}$/);
    expect(noon.skyColorHex).toMatch(/^#[0-9a-f]{6}$/);
    expect(noon.groundColorHex).toMatch(/^#[0-9a-f]{6}$/);

    // DC band of L2 SH is positive in daytime.
    expect(noon.shL2[0][2]).toBeGreaterThan(0);
    // Smooth time-of-day falloff: noon > golden hour > night.
    expect(noon.sunIntensity).toBeGreaterThan(golden.sunIntensity);
    expect(golden.sunIntensity).toBeGreaterThan(night.sunIntensity);
    expect(night.sunIntensity).toBe(0);

    // Uniform packing matches portable binding fields cleanly.
    const packed = packHillaireUniforms(hillaireAtmosphereFrame({ preset: "earth" }));
    expect(packed.u_planetRadii).toHaveLength(4);
    expect(packed.u_sunDirection).toHaveLength(3);
    expect(evaluateHillaireSkySH(hillaireAtmosphereFrame({ preset: "mars" }), 24)).toHaveLength(9);
  });
});

describe("VolumetricClouds (3D raymarched clouds, Beer Shadow Maps & crepuscular shafts)", () => {
  it("generates valid GLSL 300 es + WGSL stages and drop-in Beer cloud shadow snippets", () => {
    validateGlslPair(
      volumetricCloudsVertexGlsl(),
      volumetricCloudsFragmentGlsl({ marchSteps: 32, lightSteps: 5, lightShafts: true, aerialHaze: true }),
      "volumetric-clouds-full"
    );
    validateGlslPair(
      volumetricCloudsVertexGlsl(),
      volumetricCloudsFragmentGlsl({ marchSteps: 24, lightSteps: 4, lightShafts: false, aerialHaze: false }),
      "volumetric-clouds-minimal"
    );
    assertWgslBindings(volumetricCloudsWgsl({ marchSteps: 32, lightSteps: 5, lightShafts: true, aerialHaze: true }), VOLUMETRIC_CLOUDS_PORTABLE_BINDINGS);
    assertWgslBindings(volumetricCloudsWgsl({ marchSteps: 24, lightSteps: 4, lightShafts: false, aerialHaze: false }), VOLUMETRIC_CLOUDS_PORTABLE_BINDINGS);

    // Compile-verify the standalone drop-in CLOUD_SHADOW_GLSL snippet under glslangValidator.
    const shadowFrag = `#version 300 es
precision highp float;
in vec2 v_clip;
layout(location=0) out vec4 o_color;
${CLOUD_SHADOW_GLSL}
void main() {
  float s = a3dSampleCloudShadow(vec3(v_clip.x * 1000.0, 0.0, v_clip.y * 1000.0), normalize(vec3(0.3, 0.6, -0.7)), 1.5, vec4(1500.0, 1400.0, 0.55, 0.05), vec3(12.0, 0.0, 4.0));
  o_color = vec4(vec3(s), 1.0);
}
`;
    validateGlslPair(volumetricCloudsVertexGlsl(), shadowFrag, "cloud-shadow-snippet");
    expect(CLOUD_SHADOW_WGSL).toContain("fn a3dSampleCloudShadow(");
  });

  it("supports all 4 cloud presets, seamless 3D Perlin-Worley tiling, dual-lobe HG, Beer-Powder, and blue noise", () => {
    expect(Object.keys(VOLUMETRIC_CLOUD_PRESETS).sort()).toEqual(["anvil", "cumulus", "stratus", "stylised"]);

    // Anvil has taller thickness than stratus; stratus has higher default coverage than cumulus.
    expect(VOLUMETRIC_CLOUD_PRESETS.anvil.thickness).toBeGreaterThan(VOLUMETRIC_CLOUD_PRESETS.stratus.thickness);
    expect(VOLUMETRIC_CLOUD_PRESETS.stratus.coverage).toBeGreaterThan(VOLUMETRIC_CLOUD_PRESETS.cumulus.coverage);

    // Seamless period-8 tiling of procedural 3D Perlin-Worley noise.
    const a = tileablePerlinWorley3D(1.37, 2.41, 3.19);
    const b = tileablePerlinWorley3D(1.37 + 8, 2.41 + 8, 3.19 + 8);
    expect(Math.abs(a - b)).toBeLessThan(1e-6);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThanOrEqual(1);

    // Height profiles stay within [0, 1] and taper at top & bottom boundaries.
    for (let styleIdx = 0; styleIdx < 4; styleIdx++) {
      expect(cloudHeightProfile(0, styleIdx, 0.8)).toBe(0);
      expect(cloudHeightProfile(1, styleIdx, 0.8)).toBe(0);
      expect(cloudHeightProfile(0.4, styleIdx, 0.8)).toBeGreaterThan(0.5);
    }

    // Dual-lobe HG peaks toward the sun and remains strictly positive.
    expect(dualLobeHGPhase(1.0)).toBeGreaterThan(dualLobeHGPhase(0.0));
    expect(dualLobeHGPhase(-1.0)).toBeGreaterThan(0);

    // Beer-Powder attenuation stays finite & positive.
    const bp = beerPowderAttenuation(1.2, 0.9, 0.85, 0.85);
    expect(Number.isFinite(bp)).toBe(true);
    expect(bp).toBeGreaterThan(0);

    // Blue-noise jitter stays in [0, 1).
    for (let i = 0; i < 16; i++) {
      const n = ignBlueNoise(i * 13, i * 29, i);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }

    // Density evaluates cleanly inside and 0 outside cloud bounds.
    const frame = volumetricCloudsFrame({ style: "cumulus", coverage: 0.7 });
    expect(evaluateCloudDensity3D(0, frame.altitude - 100, 0, 0, frame)).toBe(0);
    expect(evaluateCloudDensity3D(0, frame.altitude + frame.thickness + 100, 0, 0, frame)).toBe(0);
    const packed = packVolumetricCloudsUniforms(frame, 12.5, 3);
    expect(packed.u_cloudLayer).toEqual([frame.altitude, frame.thickness, frame.coverage, frame.density]);
  });

  it("sampleCloudShadowAt returns deterministic Beer transmittance strictly bounded in [0, 1]", () => {
    const sunDir = hillaireSunDirection(42, 35);
    const cfg = { style: "cumulus" as const, coverage: 0.85, altitude: 1400, thickness: 1500, wind: [25, 0, 10] as const };

    // Deterministic across identical calls.
    const s1 = sampleCloudShadowAt(450, -320, 12.5, sunDir, cfg);
    const s2 = sampleCloudShadowAt(450, -320, 12.5, sunDir, cfg);
    expect(s1).toBe(s2);

    // Strictly bounded in [0, 1] across a spatial grid, with actual cloud shadows cast.
    let minShadow = 1;
    let maxShadow = 0;
    for (let gx = -4000; gx <= 4000; gx += 800) {
      for (let gz = -4000; gz <= 4000; gz += 800) {
        const v = sampleCloudShadowAt(gx, gz, 0, sunDir, cfg);
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
        minShadow = Math.min(minShadow, v);
        maxShadow = Math.max(maxShadow, v);
      }
    }
    expect(minShadow).toBeLessThan(0.95);
    expect(maxShadow).toBeGreaterThan(minShadow);

    // Wind advection shifts the shadow pattern over time.
    const t0 = sampleCloudShadowAt(1200, 800, 0, sunDir, cfg);
    const tLater = sampleCloudShadowAt(1200, 800, 120, sunDir, cfg);
    expect(tLater).not.toBe(t0);

    // Edge cases: clear sky, disabled shadows, or sun below horizon return full 1.0.
    expect(sampleCloudShadowAt(0, 0, 0, sunDir, { coverage: 0 })).toBe(1);
    expect(sampleCloudShadowAt(0, 0, 0, sunDir, { coverage: 0.9, cloudShadows: false })).toBe(1);
    expect(sampleCloudShadowAt(0, 0, 0, [0.5, -0.3, 0.5], cfg)).toBe(1);
  });
});

describe("Agent API builders: worldClouds & skyHillaire", () => {
  it("worldClouds builds a valid world-clouds node with preset defaults, clamping, and builder chaining", () => {
    const builder = worldClouds({
      style: "anvil",
      coverage: 0.65,
      altitude: 1600,
      thickness: 3200,
      wind: [20, 0, -5],
      cloudShadows: true,
      lightShafts: true,
      aerialHaze: true
    }).name("storm-deck");

    const node = toSceneNode(builder as never) as unknown as {
      kind: string;
      name: string;
      spec: Record<string, unknown>;
    };
    expect(node.kind).toBe("world-clouds");
    expect(node.name).toBe("storm-deck");
    expect(node.spec).toMatchObject({
      style: "anvil",
      coverage: 0.65,
      altitude: 1600,
      thickness: 3200,
      wind: [20, 0, -5],
      cloudShadows: true,
      lightShafts: true,
      aerialHaze: true
    });

    // Coverage clamps cleanly to [0, 1].
    expect(worldClouds({ coverage: 2.5 }).toJSON().spec.coverage).toBe(1);
    expect(worldClouds({ coverage: -0.5 }).toJSON().spec.coverage).toBe(0);

    // Invalid style throws TypeError.
    expect(() => worldClouds({ style: "invalid" as never })).toThrow(TypeError);
  });

  it("skyHillaire builds a valid Aura sky node with planet presets, stars, and coupled volumetricClouds", () => {
    const earthSky = toSceneNode(
      skyHillaire({
        sunElevationDeg: 18,
        sunAzimuthDeg: 45,
        planet: "earth",
        turbidity: 1.8,
        ozone: 1.2,
        stars: true,
        volumetricClouds: { style: "stylised", coverage: 0.55, lightShafts: true }
      })
    ) as unknown as {
      kind: string;
      name: string;
      captureEnvironment: boolean;
      affectsFog: boolean;
      spec: Record<string, unknown>;
    };

    expect(earthSky.kind).toBe("sky");
    expect(earthSky.name).toBe("sky");
    expect(earthSky.captureEnvironment).toBe(true);
    expect(earthSky.affectsFog).toBe(true);
    expect(earthSky.spec).toMatchObject({
      model: "hillaire",
      planet: "earth",
      sun: { elevationDeg: 18, azimuthDeg: 45 },
      turbidity: 1.8,
      ozone: 1.2,
      stars: { enabled: true, count: 900, brightness: 1 },
      volumetricClouds: { style: "stylised", coverage: 0.55, lightShafts: true }
    });

    // Boolean volumetricClouds: true resolves default cumulus clouds.
    const marsSky = skyHillaire({ planet: "mars", volumetricClouds: true }).toJSON() as unknown as {
      spec: { planet: string; volumetricClouds: { style: string } | null };
    };
    expect(marsSky.spec.planet).toBe("mars");
    expect(marsSky.spec.volumetricClouds?.style).toBe("cumulus");

    // Dusk preset enables stars automatically.
    const duskSky = skyHillaire({ preset: "dusk" }).toJSON() as unknown as {
      spec: { preset: string; stars: { enabled: boolean } };
    };
    expect(duskSky.spec.preset).toBe("dusk");
    expect(duskSky.spec.stars.enabled).toBe(true);

    // Invalid planet throws TypeError.
    expect(() => skyHillaire({ planet: "pluto" as never })).toThrow(TypeError);
  });
});
