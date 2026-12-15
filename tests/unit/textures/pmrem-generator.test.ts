/**
 * three.js r187 parity (s11): the public PMREM generator. A prefiltered environment's mips must get blurrier with
 * roughness; that is measured here as the variance of each mip (how much contrast survives) and as the angular width
 * of the lobe a single bright light spreads into.
 */
import { describe, expect, it } from "vitest";
import { MockRenderDevice, RenderDeviceError, Texture, createPmremGenerator, pmremMipCount, toHalfFloat, type PrefilteredEnvironment, type RenderTarget } from "../../../packages/rendering/src";
import { faceUvToDir } from "../../../packages/rendering/src/environment/workers/cpuPrefilter";

/** A dark equirect with one small bright disc around +X: a single light source. */
function lightEquirect(width = 128, height = 64): { width: number; height: number; data: Float32Array } {
  const data = new Float32Array(width * height * 3).fill(0.01);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const phi = (x + 0.5) / width * 2 * Math.PI - Math.PI, theta = (y + 0.5) / height * Math.PI;
    const dir = [Math.sin(theta) * Math.cos(phi), Math.cos(theta), Math.sin(theta) * Math.sin(phi)];
    if (dir[0]! > Math.cos(0.12)) data.set([40, 40, 40], (y * width + x) * 3);
  }
  return { width, height, data };
}

/** Solid-angle weighted mean, variance and angular width (degrees, at half of the peak) of the red channel of one mip. */
function mipStatistics(environment: PrefilteredEnvironment, level: number) {
  const mip = environment.readMip(level);
  const size = mip.faceSize;
  let weightSum = 0, sum = 0, sumSquares = 0, peak = 0;
  let peakDir: [number, number, number] = [1, 0, 0];
  const samples: { dir: [number, number, number]; value: number; weight: number }[] = [];
  for (let face = 0; face < 6; face += 1) for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const u = (x + 0.5) / size * 2 - 1, v = (y + 0.5) / size * 2 - 1;
    const weight = (1 + u * u + v * v) ** -1.5; // solid angle of a cube texel, up to a constant
    const value = mip.faces[face]![(y * size + x) * 4]!;
    const dir = faceUvToDir(face, u, v);
    samples.push({ dir, value, weight });
    weightSum += weight; sum += value * weight; sumSquares += value * value * weight;
    if (value > peak) { peak = value; peakDir = dir; }
  }
  const mean = sum / weightSum;
  // Solid angle of everything at least half as bright as the peak, as the half-angle of an equal cone.
  let bright = 0;
  for (const sample of samples) if (sample.value >= peak / 2) bright += sample.weight;
  const fraction = bright / weightSum; // share of the sphere
  const halfAngle = Math.acos(1 - 2 * fraction) * 180 / Math.PI;
  return { faceSize: size, roughness: mip.roughness, mean, variance: sumSquares / weightSum - mean * mean, peak, peakDir, halfAngle };
}

describe("PMREM generator", () => {
  it("prefilters an equirect into a mip chain whose roughness runs from 0 to 1", () => {
    const pmrem = createPmremGenerator();
    const environment = pmrem.fromEquirectangular(lightEquirect(), { faceSize: 128 });
    expect(environment.kind).toBe("aura-prefiltered-environment");
    expect([environment.faceSize, environment.mipCount, environment.source]).toEqual([128, pmremMipCount(128), "equirect"]);
    expect(environment.mipCount).toBe(4);
    expect([environment.texture.dimension, environment.texture.format, environment.texture.mipLevelCount]).toEqual(["cube", "rgba16f", 4]);
    expect(environment.texture).toBe(environment.probe.specularCube);
    expect(environment.probe.sh9).toHaveLength(27);
    const roughness = [0, 1, 2, 3].map((level) => environment.roughnessOfMip(level));
    expect(roughness[0]).toBe(0);
    expect(roughness[3]).toBe(1);
    for (let level = 1; level < 4; level += 1) expect(roughness[level]!).toBeGreaterThan(roughness[level - 1]!);
    // roughnessOfMip and mipOfRoughness are inverses.
    for (let level = 0; level < 4; level += 1) expect(environment.mipOfRoughness(roughness[level]!)).toBeCloseTo(level, 6);
    expect(environment.readMip(2).faceSize).toBe(32);
    environment.dispose();
    pmrem.dispose();
  });

  it("gets blurrier with roughness: variance falls and the light's lobe widens at every mip", () => {
    const pmrem = createPmremGenerator({ samples: 64 });
    const environment = pmrem.fromEquirectangular(lightEquirect(), { faceSize: 128 });
    const stats = [0, 1, 2, 3].map((level) => mipStatistics(environment, level));
    // The numbers the final report quotes.
    console.log("pmrem per-mip:", JSON.stringify(stats.map((entry) => ({ faceSize: entry.faceSize, roughness: +entry.roughness.toFixed(3), variance: +entry.variance.toFixed(4), peak: +entry.peak.toFixed(3), halfAngleDeg: +entry.halfAngle.toFixed(1) }))));
    for (let level = 1; level < stats.length; level += 1) {
      // Each rougher mip keeps less contrast, a lower peak and a wider lobe than the one before it.
      expect(stats[level]!.variance, `variance of mip ${level}`).toBeLessThan(stats[level - 1]!.variance * 0.75);
      expect(stats[level]!.peak, `peak of mip ${level}`).toBeLessThan(stats[level - 1]!.peak);
      // Strictly wider at every mip. The first step is small (roughness 0.18 against a light that is already about
      // 7 degrees wide); the later steps at least double the width, asserted below.
      expect(stats[level]!.halfAngle, `lobe width of mip ${level}`).toBeGreaterThan(stats[level - 1]!.halfAngle);
    }
    expect(stats[2]!.halfAngle / stats[1]!.halfAngle, "lobe width from roughness 0.18 to 0.42").toBeGreaterThan(2);
    expect(stats[3]!.halfAngle / stats[2]!.halfAngle, "lobe width from roughness 0.42 to 1").toBeGreaterThan(2);
    // Mip 0 is the sharp light itself (about 7 degrees); the roughest mip spreads it over tens of degrees.
    expect(stats[0]!.halfAngle).toBeLessThan(10);
    expect(stats[3]!.halfAngle).toBeGreaterThan(30);
    expect(stats[3]!.variance).toBeLessThan(stats[0]!.variance / 50);
    // The blur conserves energy to within the sampling error, and the lobe stays centred on the light.
    for (const entry of stats) {
      expect(entry.mean / stats[0]!.mean, `mean radiance at roughness ${entry.roughness}`).toBeGreaterThan(0.7);
      expect(entry.mean / stats[0]!.mean, `mean radiance at roughness ${entry.roughness}`).toBeLessThan(1.3);
      expect(entry.peakDir[0], `peak direction at roughness ${entry.roughness}`).toBeGreaterThan(0.9);
    }
    environment.dispose();
  });

  it("leaves a constant environment constant at every roughness", () => {
    const environment = createPmremGenerator().fromEquirectangular({ width: 8, height: 4, data: new Float32Array(8 * 4 * 3).fill(0.5) }, { faceSize: 64 });
    for (let level = 0; level < environment.mipCount; level += 1) {
      const stats = mipStatistics(environment, level);
      expect(stats.mean).toBeCloseTo(0.5, 3);
      expect(stats.variance).toBeLessThan(1e-6);
    }
    environment.dispose();
  });

  it("accepts RGBA equirect data and linear float textures, and rejects sources it cannot read", () => {
    const pmrem = createPmremGenerator({ faceSize: 64 });
    const rgba = new Float32Array(8 * 4 * 4).fill(0.25);
    expect(mipStatistics(pmrem.fromEquirectangular({ width: 8, height: 4, data: rgba }), 0).mean).toBeCloseTo(0.25, 3);
    const texture = new Texture({ width: 8, height: 4, format: "rgba32f", data: rgba, generateMipmaps: false });
    expect(mipStatistics(pmrem.fromEquirectangular(texture), 0).mean).toBeCloseTo(0.25, 3);
    const hdr = new Texture({ width: 2, height: 1, format: "rgba16f", data: Uint16Array.from([3, 1.5, 0.75, 1, 3, 1.5, 0.75, 1], toHalfFloat) });
    const hdrEnvironment = pmrem.fromEquirectangular(hdr);
    expect(Array.from(hdrEnvironment.readMip(0).faces[0]!.slice(0, 4))).toEqual([3, 1.5, 0.75, 1]);
    hdrEnvironment.dispose();
    const invalid = expect.objectContaining({ code: "PMREM_SOURCE_INVALID" });
    expect(() => pmrem.fromEquirectangular({ width: 8, height: 4, data: new Float32Array(10) })).toThrowError(invalid);
    expect(() => pmrem.fromEquirectangular(new Texture({ width: 8, height: 4, data: new Uint8Array(8 * 4 * 4) }))).toThrowError(invalid);
    expect(() => pmrem.fromEquirectangular({ width: 8, height: 4, data: rgba }, { faceSize: 100 as never })).toThrowError(invalid);
    expect(() => pmrem.fromEquirectangular({ width: 8, height: 4, data: rgba }, { samples: 0 })).toThrowError(invalid);
  });

  it("prefilters a cube map from float faces, from a cube texture, and resamples to the requested size", () => {
    const pmrem = createPmremGenerator();
    // +X bright, every other face dark.
    const face = (value: number): Float32Array => { const out = new Float32Array(64 * 64 * 4).fill(value); for (let i = 3; i < out.length; i += 4) out[i] = 1; return out; };
    const faces = [face(8), face(0.02), face(0.02), face(0.02), face(0.02), face(0.02)];
    const environment = pmrem.fromCubemap({ faceSize: 64, faces });
    expect([environment.faceSize, environment.source]).toEqual([64, "cube"]);
    const sharp = environment.readMip(0), rough = environment.readMip(environment.mipCount - 1);
    const centre = (data: Float32Array, size: number): number => data[((size >> 1) * size + (size >> 1)) * 4]!;
    expect(centre(sharp.faces[0]!, 64)).toBeCloseTo(8, 2);
    expect(centre(sharp.faces[1]!, 64)).toBeCloseTo(0.02, 3);
    // The rough mip bleeds the bright +X face into its neighbour +Y and stays brightest on +X.
    expect(centre(rough.faces[2]!, rough.faceSize)).toBeGreaterThan(0.1);
    expect(centre(rough.faces[0]!, rough.faceSize)).toBeGreaterThan(centre(rough.faces[2]!, rough.faceSize));
    expect(centre(rough.faces[0]!, rough.faceSize)).toBeLessThan(8);

    const names = ["px", "nx", "py", "ny", "pz", "nz"] as const;
    const half = new Texture({ width: 64, height: 64, dimension: "cube", format: "rgba16f",
      cubeFaces: names.map((name, index) => ({ face: name, mipLevels: [{ width: 64, height: 64, data: Uint16Array.from(faces[index]!, toHalfFloat) }] })) });
    const fromTexture = pmrem.fromCubemap(half, { faceSize: 128 });
    expect(fromTexture.faceSize).toBe(128);
    expect(centre(fromTexture.readMip(0).faces[0]!, 128)).toBeCloseTo(8, 2);

    const invalid = expect.objectContaining({ code: "PMREM_SOURCE_INVALID" });
    expect(() => pmrem.fromCubemap({ faceSize: 64, faces: faces.slice(0, 5) })).toThrowError(invalid);
    expect(() => pmrem.fromCubemap(new Texture({ width: 4, height: 4, format: "rgba32f", data: new Float32Array(64) }))).toThrowError(invalid);
  });

  it("captures a scene through the renderer's six cube faces, blocking and without blocking", async () => {
    // A renderer double: each face is filled with a different radiance, so the capture order and readback are visible.
    const faceRadiance = [4, 0.5, 2, 0.25, 1, 0.125];
    const captured: { face: number; size: number; format: string; viewProjection: number }[] = [];
    const targets: RenderTarget[] = [];
    const device = new MockRenderDevice();
    const fill = (target: RenderTarget): Float32Array => {
      const out = new Float32Array(target.width * target.height * 4);
      const value = faceRadiance[captured.at(-1)!.face]!;
      for (let i = 0; i < out.length; i += 4) out.set([value, value, value, 1], i);
      return out;
    };
    Object.assign(device, {
      readRenderTargetPixelsSync: ({ target }: { target: RenderTarget }) => fill(target),
      readRenderTargetPixels: async ({ target }: { target: RenderTarget }) => fill(target)
    });
    const renderer = {
      device,
      renderProbeFace(source: string, face: number, target: RenderTarget, viewProjection: Float32Array | readonly number[]) {
        expect(source).toBe("the-scene");
        captured.push({ face, size: target.width, format: target.colorTexture.format, viewProjection: viewProjection.length });
        targets.push(target);
      }
    };
    const pmrem = createPmremGenerator();
    const environment = pmrem.fromScene(renderer, "the-scene", { faceSize: 64 });
    expect(pmrem.diagnostics.readbackBytes).toBe(6 * 64 * 64 * 16);
    expect(pmrem.diagnostics.captureMs).toBeGreaterThan(0);
    expect(captured).toEqual([0, 1, 2, 3, 4, 5].map((face) => ({ face, size: 64, format: "rgba16f", viewProjection: 16 })));
    expect(targets.every((target) => target.disposed), "every capture target is released").toBe(true);
    expect(environment.source).toBe("scene");
    const mip0 = environment.readMip(0);
    expect(faceRadiance.map((_, face) => mip0.faces[face]![0])).toEqual(faceRadiance);

    captured.length = 0;
    const later = await pmrem.fromSceneAsync(renderer, "the-scene", { faceSize: 64, position: [1, 2, 3] });
    expect(captured.map((entry) => entry.face)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(later.readMip(0).faces[2]![0]).toBe(2);
    expect(pmrem.diagnostics.readbackBytes).toBe(12 * 64 * 64 * 16);

    // A back end with no blocking readback (WebGPU) refuses fromScene with a typed code and still offers the async form.
    const asyncOnly = { device: Object.assign(new MockRenderDevice(), { readRenderTargetPixels: async ({ target }: { target: RenderTarget }) => new Float32Array(target.width * target.height * 4) }), renderProbeFace() {} };
    expect(() => pmrem.fromScene(asyncOnly, "x")).toThrowError(expect.objectContaining({ code: "PMREM_SYNC_CAPTURE_UNSUPPORTED" }));
    expect((await pmrem.fromSceneAsync(asyncOnly, "x", { faceSize: 64 })).source).toBe("scene");
    expect(() => pmrem.fromScene(renderer, "the-scene", { near: 0 })).toThrowError(expect.objectContaining({ code: "ENVIRONMENT_CAPTURE_RANGE_INVALID" }));
  });

  it("releases a capture target when the scene render throws", () => {
    const targets: RenderTarget[] = [];
    const device = Object.assign(new MockRenderDevice(), { readRenderTargetPixelsSync: () => new Float32Array(64 * 64 * 4) });
    const renderer = { device, renderProbeFace(_source: unknown, face: number, target: RenderTarget) { targets.push(target); if (face === 2) throw new Error("draw failed"); } };
    const pmrem = createPmremGenerator();
    expect(() => pmrem.fromScene(renderer, null, { faceSize: 64 })).toThrow("draw failed");
    expect(pmrem.diagnostics.readbackBytes).toBe(2 * 64 * 64 * 16);
    expect(pmrem.diagnostics.captureMs).toBeGreaterThan(0);
    pmrem.dispose();
    expect(targets).toHaveLength(3);
    expect(targets.every((target) => target.disposed)).toBe(true);
  });

  it("disposes: an environment releases its textures, a disposed generator refuses work", () => {
    const pmrem = createPmremGenerator({ faceSize: 64 });
    const source = { width: 8, height: 4, data: new Float32Array(8 * 4 * 3).fill(1) };
    const environment = pmrem.fromEquirectangular(source);
    const second = pmrem.fromEquirectangular(source);
    expect(environment.id).not.toBe(second.id);
    expect([environment.disposed, environment.texture.disposed]).toEqual([false, false]);
    environment.dispose();
    environment.dispose();
    expect([environment.disposed, environment.texture.disposed, environment.probe.shTexture?.disposed]).toEqual([true, true, true]);
    expect(() => environment.readMip(0)).toThrowError(RenderDeviceError);
    expect(() => environment.readMip(9)).toThrowError(expect.objectContaining({ code: "PMREM_SOURCE_INVALID" }));
    // Disposing the generator does not touch environments it already produced.
    pmrem.dispose();
    expect(second.disposed).toBe(false);
    expect(mipStatistics(second, 0).mean).toBeCloseTo(1, 3);
    expect(() => pmrem.fromEquirectangular(source)).toThrowError(expect.objectContaining({ code: "DISPOSED_RESOURCE" }));
    expect(() => pmrem.fromCubemap({ faceSize: 64, faces: [] })).toThrowError(expect.objectContaining({ code: "DISPOSED_RESOURCE" }));
  });
});
