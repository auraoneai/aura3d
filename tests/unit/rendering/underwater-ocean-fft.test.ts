import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_UNDERWATER_ABSORPTION,
  DiveEntryShockController,
  SNELLS_WINDOW_CONE_DEG,
  SNELLS_WINDOW_CRITICAL_ANGLE_DEG,
  SNELLS_WINDOW_CRITICAL_ANGLE_RAD,
  WATER_IOR,
  createUnderwaterKelpShaderSources,
  createUnderwaterPostShaderSources,
  evaluateBeerLambertTransmittance,
  evaluateChromaticCaustics,
  evaluateSnellsWindow,
  evaluateSplitWaterlineMeniscus,
  evaluateVolumetricSunbeamCaustics,
  generateUnderwaterBiome,
  stepUnderwaterBiome
} from "../../../packages/rendering/src/world/water/UnderwaterBiome.js";
import {
  BEAUFORT_PRESETS,
  BuoyantCameraRig,
  InteractiveWaterTank,
  OceanFftCascadeSimulator,
  createInteractiveTankComputeWgsl,
  createInteractiveTankShaderSources,
  createOceanFftComputeShaders,
  createOceanFftSurfaceShaderSources,
  evaluateBreakwaterSpray,
  evaluateJonswapSpectrum,
  evaluatePhillipsSpectrum,
  evaluateShoreBreaker,
  resolveOceanPreset,
  stockhamIfft1d,
  stockhamIfft2d,
  type OceanCascadeCount
} from "../../../packages/rendering/src/world/water/OceanFftCompute.js";
import {
  VolumetricWaterfallSystem,
  createStylizedWaterShaderSources,
  createVolumetricWaterfallShaderSources,
  evaluateStylizedWaterBand,
  packStylizedWaterUniforms,
  resolveStylizedWaterConfig
} from "../../../packages/rendering/src/world/water/StylizedWaterShader.js";
import { reflectShaderSources } from "../../../packages/rendering/src/ShaderReflection.js";
import { WebGPUDevice, type WebGPUDeviceLike } from "../../../packages/rendering/src/WebGPUDevice.js";
import type { ShaderSources } from "../../../packages/rendering/src/RenderDevice.js";

function hasGlslang(): boolean {
  try {
    execFileSync("glslangValidator", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function naiveIdft1d(reIn: Float64Array, imIn: Float64Array): { re: Float64Array; im: Float64Array } {
  const n = reIn.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let x = 0; x < n; x += 1) {
    let sr = 0;
    let si = 0;
    for (let k = 0; k < n; k += 1) {
      const angle = (2 * Math.PI * k * x) / n;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      sr += reIn[k]! * c - imIn[k]! * s;
      si += reIn[k]! * s + imIn[k]! * c;
    }
    re[x] = sr;
    im[x] = si;
  }
  return { re, im };
}

describe("UnderwaterBiome — Snell's window, Beer-Lambert absorption, meniscus, dive shock & biome life", () => {
  it("computes Snell's window critical angle (~48.6° half-angle / ~97.2° cone) and wave-broken sky islands", () => {
    expect(WATER_IOR).toBeCloseTo(1.333, 6);
    expect(SNELLS_WINDOW_CRITICAL_ANGLE_RAD).toBeCloseTo(Math.asin(1 / 1.333), 8);
    expect(SNELLS_WINDOW_CRITICAL_ANGLE_DEG).toBeCloseTo(48.6, 1);
    expect(SNELLS_WINDOW_CONE_DEG).toBeCloseTo(97.2, 1);

    // Straight up: inside Snell's window with high sky transmission
    const zenith = evaluateSnellsWindow([0, 1, 0], [0, 1, 0]);
    expect(zenith.insideWindow).toBe(true);
    expect(zenith.incidenceAngleRad).toBeCloseTo(0, 6);
    expect(zenith.skyTransmission).toBeGreaterThan(0.95);
    expect(zenith.refractedSkyDir[1]).toBeCloseTo(1, 6);

    // Just inside the 48.6° critical cone (48.0°) vs just outside (49.2°)
    const degToRad = Math.PI / 180;
    const insideDeg = 48.0 * degToRad;
    const outsideDeg = 49.2 * degToRad;
    const insideSample = evaluateSnellsWindow([Math.sin(insideDeg), Math.cos(insideDeg), 0], [0, 1, 0]);
    const outsideSample = evaluateSnellsWindow([Math.sin(outsideDeg), Math.cos(outsideDeg), 0], [0, 1, 0]);
    expect(insideSample.insideWindow).toBe(true);
    expect(insideSample.sinT2).toBeLessThan(1);
    expect(insideSample.skyTransmission).toBeGreaterThan(0);

    expect(outsideSample.insideWindow).toBe(false);
    expect(outsideSample.sinT2).toBeGreaterThan(1);
    expect(outsideSample.fresnelReflectance).toBe(1);
    expect(outsideSample.skyTransmission).toBe(0);
    expect(outsideSample.tirFactor).toBe(1);
    expect(outsideSample.refractedSkyDir).toEqual([0, 0, 0]);

    // Wave-broken Snell's window: a 53° ray escapes into a sky island when local wave normal tilts 12° toward it
    const ray53 = [Math.sin(53 * degToRad), Math.cos(53 * degToRad), 0] as const;
    const flat53 = evaluateSnellsWindow(ray53, [0, 1, 0]);
    const tiltedToward = [Math.sin(12 * degToRad), Math.cos(12 * degToRad), 0] as const;
    const waveIsland53 = evaluateSnellsWindow(ray53, tiltedToward);
    expect(flat53.insideWindow).toBe(false);
    expect(waveIsland53.insideWindow).toBe(true);
    expect(waveIsland53.skyTransmission).toBeGreaterThan(0.4);

    // Conversely, a 43° ray (inside flat window) falls into TIR when local wave normal tilts away by 12°
    const ray43 = [Math.sin(43 * degToRad), Math.cos(43 * degToRad), 0] as const;
    const tiltedAway = [-Math.sin(12 * degToRad), Math.cos(12 * degToRad), 0] as const;
    expect(evaluateSnellsWindow(ray43, [0, 1, 0]).insideWindow).toBe(true);
    expect(evaluateSnellsWindow(ray43, tiltedAway).insideWindow).toBe(false);
  });

  it("enforces strict Beer-Lambert RGB depth absorption monotonicity and spectral ordering", () => {
    const t0 = evaluateBeerLambertTransmittance(0, DEFAULT_UNDERWATER_ABSORPTION);
    expect(t0).toEqual([1, 1, 1]);

    const depths = [0, 1, 3, 8, 16, 30];
    let prev = t0;
    for (let i = 1; i < depths.length; i += 1) {
      const cur = evaluateBeerLambertTransmittance(depths[i]!, DEFAULT_UNDERWATER_ABSORPTION);
      expect(cur[0]).toBeLessThan(prev[0]);
      expect(cur[1]).toBeLessThan(prev[1]);
      expect(cur[2]).toBeLessThan(prev[2]);
      expect(cur[0]).toBeGreaterThan(0);
      // Clear water absorbs red fastest, then green, leaving blue deepest
      expect(cur[0]).toBeLessThan(cur[1]);
      expect(cur[1]).toBeLessThan(cur[2]);
      prev = cur;
    }

    // Turbidity increases attenuation; higher clarity reduces attenuation
    const clear5 = evaluateBeerLambertTransmittance(5, DEFAULT_UNDERWATER_ABSORPTION, 0.0, 1.0);
    const turbid5 = evaluateBeerLambertTransmittance(5, DEFAULT_UNDERWATER_ABSORPTION, 0.4, 1.0);
    const ultraClear5 = evaluateBeerLambertTransmittance(5, DEFAULT_UNDERWATER_ABSORPTION, 0.0, 2.0);
    expect(turbid5[1]).toBeLessThan(clear5[1]);
    expect(ultraClear5[1]).toBeGreaterThan(clear5[1]);
  });

  it("evaluates split-waterline meniscus, dive-entry lens shock, chromatic caustics, sunbeams, and biome life", () => {
    const above = evaluateSplitWaterlineMeniscus({ cameraY: 1.0, waterHeightAtLens: 0.0 });
    expect(above.submersionFraction).toBe(0);
    expect(above.isSplitLens).toBe(false);

    const split = evaluateSplitWaterlineMeniscus({
      cameraY: 0.0,
      waterHeightAtLens: 0.0,
      lensRadiusMeters: 0.065,
      waveSlopeRight: 0.12,
      timeSeconds: 1.2
    });
    expect(split.submersionFraction).toBeCloseTo(0.5, 5);
    expect(split.isSplitLens).toBe(true);
    const topPx = split.samplePixel(0.5, 0.9);
    const midPx = split.samplePixel(0.5, 0.5);
    const botPx = split.samplePixel(0.5, 0.1);
    expect(topPx.submergedWeight).toBeLessThan(0.05);
    expect(botPx.submergedWeight).toBeGreaterThan(0.95);
    expect(midPx.meniscusBand).toBeGreaterThan(0.5);

    const shock = new DiveEntryShockController({ durationSeconds: 1.2, bubbleCount: 16 });
    expect(shock.update(false, 0.016, 0).active).toBe(false);
    const entry = shock.update(true, 0.08, -4.5);
    expect(entry.active).toBe(true);
    expect(entry.contrastDip).toBeGreaterThan(0.05);
    expect(entry.radialBloomGlow).toBeGreaterThan(0.2);
    expect(entry.bubbleBurstIntensity).toBeGreaterThan(0.5);
    expect(entry.bubbles.length).toBe(16);
    const later = shock.update(true, 0.45, -1.0);
    expect(later.bubbles[0]!.uvY).toBeGreaterThan(entry.bubbles[0]!.uvY);
    const ended = shock.update(true, 1.5, 0);
    expect(ended.active).toBe(false);
    expect(ended.contrastDip).toBe(0);

    // Chromatic differential-area caustics & GPU-Gems Ch. 2 sunbeams
    const cSub = evaluateChromaticCaustics([1.2, -3.5, -0.8], 0, [0.3, 0.9, 0.25], 2.4, 1.2);
    expect(cSub.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
    expect(cSub[0] + cSub[1] + cSub[2]).toBeGreaterThan(0);
    expect(evaluateChromaticCaustics([0, 1.0, 0], 0, [0.3, 0.9, 0.25], 2.4)).toEqual([0, 0, 0]);

    const beams = evaluateVolumetricSunbeamCaustics([0, -4, 0], [0.25, 0.35, 0.9], 18, 0, [0.3, 0.9, 0.25], 2.4);
    expect(beams.every((v) => Number.isFinite(v) && v >= 0)).toBe(true);
    expect(beams[1] + beams[2]).toBeGreaterThan(0);

    // Deterministic biome population + stepping
    const biome = generateUnderwaterBiome({
      kelpCount: 20,
      bubbleCount: 24,
      planktonCount: 30,
      mantaCount: 3,
      fishBoidCount: 18,
      waterHeight: 0,
      seed: 42
    });
    expect(biome.kelp.length).toBe(20);
    expect(biome.bubbles.length).toBe(24);
    expect(biome.plankton.length).toBe(30);
    expect(biome.mantaRays.length).toBe(3);
    expect(biome.fishSchool.length).toBe(18);
    const initialMantaX = biome.mantaRays[0]!.x;
    for (let step = 0; step < 30; step += 1) {
      stepUnderwaterBiome(biome, 1 / 30, step / 30);
    }
    expect(biome.mantaRays[0]!.x).not.toBeCloseTo(initialMantaX, 3);
    for (const b of biome.bubbles) {
      expect(Number.isFinite(b.y)).toBe(true);
      expect(b.y).toBeLessThanOrEqual(biome.waterHeight);
    }
    for (const f of biome.fishSchool) {
      expect(Number.isFinite(f.x) && Number.isFinite(f.y) && Number.isFinite(f.z)).toBe(true);
    }
  });
});

describe("OceanFftCompute — Stockham IFFT, 1–4 cascades, Beaufort 0–10, shore breakers, ripple tank & buoyant camera", () => {
  it("matches naive 1D & 2D inverse DFT with exact Stockham auto-sort IFFT", () => {
    const n = 16;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      re[i] = Math.sin(i * 1.3 + 0.4);
      im[i] = Math.cos(i * 0.7 - 0.2);
    }
    const ref = naiveIdft1d(re, im);
    stockhamIfft1d(re, im, n, false);
    for (let i = 0; i < n; i += 1) {
      expect(re[i]).toBeCloseTo(ref.re[i]!, 10);
      expect(im[i]).toBeCloseTo(ref.im[i]!, 10);
    }

    // 2D impulse at DC (0, 0) => constant 1 everywhere
    const gRe = new Float64Array(64);
    const gIm = new Float64Array(64);
    gRe[0] = 1;
    stockhamIfft2d(gRe, gIm, 8, false);
    for (let i = 0; i < 64; i += 1) {
      expect(gRe[i]).toBeCloseTo(1, 10);
      expect(gIm[i]).toBeCloseTo(0, 10);
    }
  });

  it("produces finite positive spectrum energy across 1–4 cascades, Beaufort 0–10, sea states & WebGL2 Sierra fallback", () => {
    expect(BEAUFORT_PRESETS.length).toBe(11);
    expect(evaluatePhillipsSpectrum(0.2, 0.1, 10, 0.8, 0.6)).toBeGreaterThan(0);
    expect(evaluateJonswapSpectrum(1.1, 10, 120_000)).toBeGreaterThan(0);

    // 1..4 cascades all carry finite positive energy and produce finite spatial FFT fields
    for (const cascades of [1, 2, 3, 4] as readonly OceanCascadeCount[]) {
      const sim = new OceanFftCascadeSimulator({
        cascades,
        resolution: 16,
        seaState: "windsea",
        spectrum: "jonswap",
        seed: 77
      });
      expect(sim.cascades.length).toBe(cascades);
      for (let c = 0; c < cascades; c += 1) {
        const energy = sim.computeSpectrumEnergy(c);
        expect(Number.isFinite(energy)).toBe(true);
        expect(energy).toBeGreaterThan(0);
      }
      const sample = sim.sampleOceanAt(12.5, -7.3, 1.8);
      expect(Number.isFinite(sample.height)).toBe(true);
      expect(sample.displacement.every(Number.isFinite)).toBe(true);
      expect(Math.hypot(...sample.normal)).toBeCloseTo(1, 5);
      expect(sample.normal[1]).toBeGreaterThan(0);
      expect(Number.isFinite(sample.jacobian)).toBe(true);
      expect(sample.foam).toBeGreaterThanOrEqual(0);
      expect(sample.foam).toBeLessThanOrEqual(1);
    }

    // Beaufort 0..10: strictly monotonic total spectral energy + Phillips check
    let prevEnergy = -1;
    for (let b = 0; b <= 10; b += 1) {
      const sim = new OceanFftCascadeSimulator({
        cascades: 2,
        resolution: 16,
        beaufort: b,
        spectrum: b % 2 === 0 ? "jonswap" : "phillips",
        seed: 100
      });
      const e = sim.totalSpectrumEnergy();
      expect(Number.isFinite(e)).toBe(true);
      expect(e).toBeGreaterThan(0);
      expect(e).toBeGreaterThan(prevEnergy);
      prevEnergy = e;
    }

    // Named sea states + fractional Beaufort interpolation
    expect(resolveOceanPreset({ seaState: "harbor" }).beaufort).toBe(2);
    expect(resolveOceanPreset({ seaState: "windsea" }).beaufort).toBe(5);
    expect(resolveOceanPreset({ seaState: "squall" }).beaufort).toBe(8);
    const mid = resolveOceanPreset({ beaufort: 4.5 });
    expect(mid.windSpeedMps).toBeGreaterThan(BEAUFORT_PRESETS[4]!.windSpeedMps);
    expect(mid.windSpeedMps).toBeLessThan(BEAUFORT_PRESETS[5]!.windSpeedMps);

    // WebGL2 graceful Sierra analytical fallback
    const fallbackSim = new OceanFftCascadeSimulator({
      cascades: 3,
      resolution: 16,
      seaState: "squall",
      backend: "webgl2"
    });
    expect(fallbackSim.usingSierraFallback).toBe(true);
    const fbSample = fallbackSim.sampleOceanAt(4.2, -3.5, 2.0);
    expect(Number.isFinite(fbSample.height)).toBe(true);
    expect(Math.hypot(...fbSample.normal)).toBeCloseTo(1, 5);
  });

  it("evaluates plunging curling shore breakers, depth fade, beach swash foam & breakwater spray", () => {
    const deep = evaluateShoreBreaker(20.0, 40.0, 1.5, { breakDepthMeters: 2.6 });
    expect(deep.energyFade).toBe(0);
    expect(deep.plungeProgress).toBe(0);
    expect(deep.curlDisplacement).toEqual([0, 0, 0]);
    expect(deep.swashFoam).toBe(0);

    const surf = evaluateShoreBreaker(1.4, 0.0, 0.0, {
      breakDepthMeters: 2.6,
      barrelCurlStrength: 0.9,
      shoreDirection: [0, 1]
    });
    expect(surf.energyFade).toBe(1);
    expect(surf.shoalingFactor).toBeGreaterThan(1);
    expect(surf.plungeProgress).toBeGreaterThan(0.5);
    expect(surf.curlDisplacement[2]).toBeGreaterThan(0.2);
    expect(surf.curlDisplacement[1]).toBeGreaterThan(0.2);
    expect(surf.tubeFoam).toBeGreaterThan(0.3);

    const swash = evaluateShoreBreaker(0.12, 0.2, 2.0, { breakDepthMeters: 2.6, swashFoam: true });
    expect(swash.swashFoam).toBeGreaterThan(0.25);

    const sprayHit = evaluateBreakwaterSpray(2.2, 6.0, 0.8, 12.0, 1.0);
    const sprayFar = evaluateBreakwaterSpray(2.2, 6.0, 12.0, 12.0, 1.0);
    expect(sprayHit.sprayHeightMeters).toBeGreaterThan(2.0);
    expect(sprayHit.horizontalThrowMeters).toBeGreaterThan(1.0);
    expect(sprayHit.sheetOpacity).toBeGreaterThan(0.3);
    expect(sprayFar.sprayHeightMeters).toBe(0);
    expect(sprayFar.sheetOpacity).toBe(0);
  });

  it("propagates 2D wave-equation ripples radially, remains CFL-stable under damping, and computes refractive caustics", () => {
    const tank = new InteractiveWaterTank({
      resolution: 48,
      worldSize: 12,
      waveSpeed: 3.0,
      damping: 0.975,
      boundary: "absorbing",
      refractiveCaustics: true
    });

    tank.injectImpulse(0.5, 0.5, 0.8, 2.2);
    expect(tank.heightAt(0.5, 0.5)).toBeGreaterThan(0.6);
    expect(Math.abs(tank.heightAt(0.68, 0.5))).toBeLessThan(0.02);

    // Advance until wave ring reaches (0.68, 0.5) (~2.16 m away at 3.0 m/s -> ~0.72 s)
    let peakAtRing = 0;
    let energyEarly = 0;
    for (let i = 0; i < 60; i += 1) {
      tank.step(1 / 60);
      if (i === 5) energyEarly = tank.computeTotalEnergy();
      peakAtRing = Math.max(peakAtRing, Math.abs(tank.heightAt(0.68, 0.5)));
    }
    expect(peakAtRing).toBeGreaterThan(0.04);

    // Refractive caustics & RGBA8 packing
    const caustics = tank.computeRefractiveCaustics();
    expect(caustics.length).toBe(48 * 48);
    let maxCaustic = 0;
    for (let i = 0; i < caustics.length; i += 1) {
      expect(Number.isFinite(caustics[i]!)).toBe(true);
      expect(caustics[i]!).toBeGreaterThan(0);
      if (caustics[i]! > maxCaustic) maxCaustic = caustics[i]!;
    }
    expect(maxCaustic).toBeGreaterThan(1.0);
    const rgba = tank.packRgba8HeightNormal();
    expect(rgba.length).toBe(48 * 48 * 4);

    // Stress-test damping stability over many steps including large dt (auto CFL substepping)
    for (let i = 0; i < 120; i += 1) {
      tank.step(0.05);
    }
    const energyLate = tank.computeTotalEnergy();
    expect(Number.isFinite(energyLate)).toBe(true);
    expect(energyLate).toBeLessThan(energyEarly * 0.25);
  });

  it("drives 4- and 9-probe hydrostatic buoyant camera heave, pitch/roll restoring moments & dive transitions", () => {
    // 1. Flat equilibrium
    const flatRig = new BuoyantCameraRig({ heightAt: () => 2.5, probes: 9, eyeHeight: 1.2 });
    for (let i = 0; i < 90; i += 1) flatRig.step(1 / 60, i / 60);
    expect(flatRig.state.heave).toBeCloseTo(2.5, 2);
    expect(flatRig.state.position[1]).toBeCloseTo(3.7, 2);
    expect(Math.abs(flatRig.state.pitch)).toBeLessThan(1e-4);
    expect(Math.abs(flatRig.state.roll)).toBeLessThan(1e-4);
    expect(flatRig.state.probeHeights.length).toBe(9);

    // 2. Pitch response on wave rising along +Z (bow higher than stern -> positive pitch)
    const pitchRig = new BuoyantCameraRig({ heightAt: (_x, z) => 0.25 * z, probes: 9, hullLength: 4, hullBeam: 2 });
    for (let i = 0; i < 150; i += 1) pitchRig.step(1 / 60, i / 60);
    expect(pitchRig.state.pitch).toBeCloseTo(Math.atan(0.25), 2);
    expect(Math.abs(pitchRig.state.roll)).toBeLessThan(1e-3);

    // 3. Roll response on wave rising along +X (starboard higher than port -> positive roll)
    const rollRig = new BuoyantCameraRig({ heightAt: (x) => 0.22 * x, probes: 9, hullLength: 4, hullBeam: 2 });
    for (let i = 0; i < 150; i += 1) rollRig.step(1 / 60, i / 60);
    expect(rollRig.state.roll).toBeCloseTo(Math.atan(0.22), 2);
    expect(Math.abs(rollRig.state.pitch)).toBeLessThan(1e-3);

    // 4. 9-probe quadrature senses central dome curvature more accurately than 4 perimeter probes
    const domeHeight = (x: number, z: number) => Math.exp(-(x * x + z * z) * 0.5);
    const rig4 = new BuoyantCameraRig({ heightAt: domeHeight, probes: 4, hullLength: 4, hullBeam: 2 });
    const rig9 = new BuoyantCameraRig({ heightAt: domeHeight, probes: 9, hullLength: 4, hullBeam: 2 });
    expect(rig4.state.probeHeights.length).toBe(4);
    expect(rig9.state.waterlineHeight).toBeGreaterThan(rig4.state.waterlineHeight);

    // 5. Dive transition with allowDive: true vs surface lock with allowDive: false
    const diveRig = new BuoyantCameraRig({ heightAt: () => 0, probes: 9, allowDive: true, eyeHeight: 1.2 });
    diveRig.setDiveTarget(5.0);
    for (let i = 0; i < 120; i += 1) diveRig.step(1 / 60, i / 60);
    expect(diveRig.state.submerged).toBe(true);
    expect(diveRig.state.diveBlend).toBeGreaterThan(0.9);
    expect(diveRig.state.submersionDepth).toBeGreaterThan(4.5);

    const surfaceOnlyRig = new BuoyantCameraRig({ heightAt: () => 0, probes: 4, allowDive: false, eyeHeight: 1.2 });
    surfaceOnlyRig.setDiveTarget(5.0);
    for (let i = 0; i < 60; i += 1) surfaceOnlyRig.step(1 / 60, i / 60);
    expect(surfaceOnlyRig.state.submerged).toBe(false);
    expect(surfaceOnlyRig.state.position[1]).toBeGreaterThan(0.5);
  });
});

describe("StylizedWaterShader & VolumetricWaterfallSystem — CPU evaluators & dual GLSL/WGSL twins", () => {
  it("quantizes stylized cel depth bands and pulses concentric shoreline foam rings", () => {
    const cfg = resolveStylizedWaterConfig({
      depthBands: 4,
      maxDepthMeters: 8,
      shoreFoamRings: 3,
      shoreFoamWidth: 2.0,
      specularShape: "star",
      parallaxCausticLayers: 3
    });
    const b0 = evaluateStylizedWaterBand(0.1, cfg, 0.0);
    const b1 = evaluateStylizedWaterBand(2.5, cfg, 0.0);
    const b2 = evaluateStylizedWaterBand(5.0, cfg, 0.0);
    const b3 = evaluateStylizedWaterBand(7.9, cfg, 0.0);
    expect(b0.bandIndex).toBe(0);
    expect(b1.bandIndex).toBe(1);
    expect(b2.bandIndex).toBe(2);
    expect(b3.bandIndex).toBe(3);
    expect(b0.shoreFoamMask).toBeGreaterThan(0.5);
    expect(b3.shoreFoamMask).toBe(0);

    const uniforms = packStylizedWaterUniforms(cfg, 3.25);
    expect(uniforms.u_stylizedParams0[0]).toBe(4);
    expect(uniforms.u_stylizedParams1[0]).toBe(1); // star
    expect(uniforms.u_time).toBe(3.25);
  });

  it("evaluates volumetric waterfall Henyey-Greenstein backlit spray, depth-soft fade, shadow self-lighting & proxy mesh", () => {
    const wf = new VolumetricWaterfallSystem({
      width: 6,
      height: 14,
      depth: 4,
      volumetricMist: true,
      backlitSpray: true,
      shadowReceivers: true,
      depthSoftFade: 2.0,
      backscatterAnisotropy: 0.65
    });

    // Forward sunlit scattering >> backward scattering
    const forward = wf.evaluatePhaseHenyeyGreenstein(0.92);
    const backward = wf.evaluatePhaseHenyeyGreenstein(-0.92);
    expect(forward).toBeGreaterThan(backward * 5);

    // Depth-soft scene intersection fade
    expect(wf.evaluateDepthSoftFactor(10.0, 10.0)).toBe(0);
    expect(wf.evaluateDepthSoftFactor(11.0, 10.0)).toBeCloseTo(0.5, 6);
    expect(wf.evaluateDepthSoftFactor(14.0, 10.0)).toBe(1);

    // Shadow receiver visibility modulates backlit spray radiance
    const lit = wf.evaluateBacklitSpraySample([0, 4, 2.0], [0, 0, -1], [0, 0.2, -0.98], 1.0, 1.0);
    const shadowed = wf.evaluateBacklitSpraySample([0, 4, 2.0], [0, 0, -1], [0, 0.2, -0.98], 0.0, 1.0);
    expect(lit.density).toBeGreaterThan(0);
    expect(lit.backlitRadiance[0]).toBeGreaterThan(shadowed.backlitRadiance[0]);

    const geom = wf.createVolumeProxyGeometry();
    expect(geom.vertexCount).toBe(24);
    expect(geom.triangleCount).toBe(12);
    expect(geom.indices.length).toBe(36);
    expect(geom.positions.length).toBe(72);

    const packed = wf.packUniforms(2.0);
    expect((packed.u_volumetricFlags as Float32Array)[3]).toBeCloseTo(2.0, 5);
  });

  const allShaderTwins: readonly [string, ShaderSources][] = [
    ["underwater-post", createUnderwaterPostShaderSources()],
    ["underwater-kelp", createUnderwaterKelpShaderSources()],
    ["ocean-fft-surface", createOceanFftSurfaceShaderSources()],
    ["interactive-tank", createInteractiveTankShaderSources()],
    ["stylized-water", createStylizedWaterShaderSources()],
    ["volumetric-waterfall", createVolumetricWaterfallShaderSources()]
  ];

  it.each(allShaderTwins)("%s: reflects GLSL uniforms matching portableBindings and carries valid WGSL twin", (_name, src) => {
    expect(src.vertex).toContain("#version 300 es");
    expect(src.fragment).toContain("#version 300 es");
    expect(src.webgpu?.vertex).toContain("@vertex");
    expect(src.webgpu?.fragment).toContain("@fragment");
    expect(src.webgpu?.vertex).toContain("/* @aura3d-bindings */");
    expect(src.webgpu?.fragment).toContain("/* @aura3d-bindings */");

    const reflected = reflectShaderSources(src);
    const bindings = src.portableBindings ?? [];
    expect(bindings.length).toBeGreaterThan(0);
    for (const b of bindings) {
      expect(reflected.uniforms.has(b.name)).toBe(true);
    }
  });

  it("exports valid WebGPU compute WGSL shaders for Stockham IFFT ocean and interactive ripple tank", () => {
    const fftCompute = createOceanFftComputeShaders();
    for (const code of Object.values(fftCompute)) {
      expect(code).toContain("@compute");
      expect(code).toContain("@workgroup_size");
      expect(code).toContain("fn main");
    }
    const tankCompute = createInteractiveTankComputeWgsl();
    expect(tankCompute).toContain("@compute @workgroup_size(8, 8, 1)");
    expect(tankCompute).toContain("prevHeight");
    expect(tankCompute).toContain("nextHeight");
  });

  it.runIf(hasGlslang())("compiles every GLSL ES 3.00 stage cleanly with glslangValidator", () => {
    const dir = mkdtempSync(join(tmpdir(), "a3d-wp09-shaders-"));
    const failures: string[] = [];
    try {
      for (const [name, src] of allShaderTwins) {
        for (const [stage, code] of [["vert", src.vertex], ["frag", src.fragment]] as const) {
          const file = join(dir, `${name}.${stage}`);
          writeFileSync(file, code);
          try {
            execFileSync("glslangValidator", [file], { stdio: "pipe" });
          } catch (error) {
            failures.push(`${name} ${stage}: ${String((error as { stdout?: Buffer }).stdout ?? error).slice(0, 400)}`);
          }
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(failures).toEqual([]);
  });

  it("creates WebGPU shader programs cleanly for every WP-09 dual shader source", async () => {
    const native = {
      queue: { writeBuffer() {}, writeTexture() {}, submit() {}, onSubmittedWorkDone: () => Promise.resolve() },
      createBuffer: ({ size }: { readonly size: number }) => ({ size, destroy() {} }),
      createTexture: () => ({ createView: () => ({}), destroy() {} }),
      createSampler: () => ({}),
      createShaderModule: (descriptor: { readonly code: string }) => ({ descriptor }),
      createRenderPipeline: () => ({ getBindGroupLayout: () => ({}) }),
      createBindGroup: () => ({}),
      createBindGroupLayout: () => ({}),
      createPipelineLayout: () => ({}),
      createCommandEncoder: () => ({
        beginRenderPass: () => ({
          setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {},
          draw() {}, drawIndexed() {}, end() {}
        }),
        finish: () => ({})
      }),
      destroy() {}
    };
    const device = await WebGPUDevice.create({
      adapter: { requestDevice: async () => native as unknown as WebGPUDeviceLike },
      device: native as unknown as WebGPUDeviceLike
    });
    try {
      for (const [, src] of allShaderTwins) {
        expect(() => device.createShaderProgram(src)).not.toThrow();
      }
    } finally {
      device.dispose();
    }
  });
});

describe("RangeError input validation across WP-09 modules", () => {
  it("throws RangeError on invalid UnderwaterBiome inputs", () => {
    expect(() => evaluateBeerLambertTransmittance(-1)).toThrow(RangeError);
    expect(() => evaluateBeerLambertTransmittance(2, [-0.1, 0.1, 0.1])).toThrow(RangeError);
    expect(() => evaluateBeerLambertTransmittance(2, DEFAULT_UNDERWATER_ABSORPTION, 1.5)).toThrow(RangeError);
    expect(() => evaluateBeerLambertTransmittance(2, DEFAULT_UNDERWATER_ABSORPTION, 0, 0)).toThrow(RangeError);
    expect(() => evaluateSnellsWindow([0, 1, 0], [0, 1, 0], 1.0)).toThrow(RangeError);
    expect(() => evaluateSnellsWindow([0, 0, 0], [0, 1, 0])).toThrow(RangeError);
    expect(() => evaluateSplitWaterlineMeniscus({ cameraY: 0, waterHeightAtLens: 0, lensRadiusMeters: 0 })).toThrow(RangeError);
    expect(() => new DiveEntryShockController({ durationSeconds: 0 })).toThrow(RangeError);
    expect(() => generateUnderwaterBiome({ kelpCount: -5 })).toThrow(RangeError);
  });

  it("throws RangeError on invalid OceanFftCompute, InteractiveWaterTank & BuoyantCameraRig inputs", () => {
    expect(() => resolveOceanPreset({ beaufort: -1 })).toThrow(RangeError);
    expect(() => resolveOceanPreset({ beaufort: 11 })).toThrow(RangeError);
    expect(() => resolveOceanPreset({ beaufort: Number.NaN })).toThrow(RangeError);
    expect(() => resolveOceanPreset({ seaState: "tsunami" as never })).toThrow(RangeError);
    expect(() => new OceanFftCascadeSimulator({ cascades: 0 as never })).toThrow(RangeError);
    expect(() => new OceanFftCascadeSimulator({ cascades: 5 as never })).toThrow(RangeError);
    expect(() => new OceanFftCascadeSimulator({ resolution: 30 })).toThrow(RangeError);
    expect(() => evaluateShoreBreaker(-1, 0, 0)).toThrow(RangeError);
    expect(() => evaluateShoreBreaker(1, 0, 0, { breakDepthMeters: 0 })).toThrow(RangeError);
    expect(() => new InteractiveWaterTank({ resolution: 4 })).toThrow(RangeError);
    expect(() => new InteractiveWaterTank({ damping: 0 })).toThrow(RangeError);
    expect(() => new InteractiveWaterTank({ damping: 1.2 })).toThrow(RangeError);
    expect(() => new BuoyantCameraRig({ heightAt: () => 0, probes: 6 as never })).toThrow(RangeError);
    expect(() => new BuoyantCameraRig({ heightAt: () => 0, heaveDamping: -1 })).toThrow(RangeError);
  });

  it("throws RangeError on invalid StylizedWaterShader & VolumetricWaterfallSystem inputs", () => {
    expect(() => resolveStylizedWaterConfig({ depthBands: 1 })).toThrow(RangeError);
    expect(() => resolveStylizedWaterConfig({ depthBands: 9 })).toThrow(RangeError);
    expect(() => resolveStylizedWaterConfig({ shoreFoamRings: 0 })).toThrow(RangeError);
    expect(() => resolveStylizedWaterConfig({ specularThreshold: 1.0 })).toThrow(RangeError);
    expect(() => resolveStylizedWaterConfig({ parallaxCausticLayers: 4 as never })).toThrow(RangeError);
    expect(() => new VolumetricWaterfallSystem({ width: 0 })).toThrow(RangeError);
    expect(() => new VolumetricWaterfallSystem({ height: -4 })).toThrow(RangeError);
    expect(() => new VolumetricWaterfallSystem({ depthSoftFade: 0 })).toThrow(RangeError);
    expect(() => new VolumetricWaterfallSystem({ raymarchSteps: 4 })).toThrow(RangeError);
    expect(() => new VolumetricWaterfallSystem({ backscatterAnisotropy: 0.99 })).toThrow(RangeError);
  });
});
