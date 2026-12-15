import { mkdirSync, writeFileSync } from "node:fs";
import { expect, type Page } from "@playwright/test";

/**
 * three.js r187 parity (s11): shared driver and assertions for the prefiltered-environment (PMREM) cases.
 *
 * The harness (`parity-pmrem-environment-harness.ts`) lights one metal sphere with nothing but an environment built
 * by `environments.pmrem()` and bound by `environments.prefiltered(...)`: a dim sky (linear 0.05) with one strip light
 * (linear 0.9). Tone mapping is off, so a pixel is the sRGB encoding of the reflected radiance.
 * `parity-pmrem-environment.spec.ts` runs the cases on WebGL2 and `parity-pmrem-environment-webgpu.spec.ts` on WebGPU.
 *
 * Set `PARITY_S11_OUT=<dir>` to save every frame as a PNG and the raw values as JSON.
 */
interface CaseResult {
  readonly id: string; readonly backend: string; readonly errors: readonly string[]; readonly warnings: readonly string[];
  readonly column: readonly number[]; readonly mean: number; readonly peak: number; readonly brightRows: number;
  readonly inner: { readonly max: number; readonly min: number }; readonly dataUrl: string; readonly failure?: string;
}
interface CaptureSummary { readonly source: string; readonly faceSize: number; readonly mipCount: number; readonly sharp: readonly (readonly number[])[]; readonly rough: readonly (readonly number[])[] }
interface FilterDiagnostics { filters: number; workerFilters: number; cacheHits: number; readbackBytes: number; captureMs: number }
export interface PmremResult {
  readonly status: string; readonly error?: string; readonly backend: string;
  readonly environment: { readonly diagnostics: FilterDiagnostics; readonly faceSize: number; readonly mipCount: number; readonly roughness: readonly number[] };
  readonly cases: readonly CaseResult[];
  readonly capture: { readonly diagnostics?: FilterDiagnostics; readonly backend?: string; readonly async?: CaptureSummary; readonly repeated?: CaptureSummary; readonly totalDiagnostics?: FilterDiagnostics; readonly asyncError?: string; readonly sync?: CaptureSummary; readonly syncError?: string; readonly targetsAlive?: number | null; readonly failure?: string };
  readonly disposed: readonly boolean[];
}

export async function runPmremHarness(page: Page, origin: string, backend: "webgl2" | "webgpu"): Promise<PmremResult> {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${origin}/tests/browser/parity-pmrem-environment-harness.html?backend=${backend}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window as unknown as { __PARITY_S11_PMREM__?: unknown }).__PARITY_S11_PMREM__ !== undefined, undefined, { timeout: 360_000 });
  const result = await page.evaluate(() => (window as unknown as { __PARITY_S11_PMREM__: PmremResult }).__PARITY_S11_PMREM__);
  expect(result.status === "error" ? result.error : "", "harness must run to completion").toBe("");
  expect(pageErrors, "no uncaught page error").toEqual([]);
  const out = process.env.PARITY_S11_OUT;
  if (out) {
    mkdirSync(out, { recursive: true });
    for (const entry of result.cases) if (entry.dataUrl) writeFileSync(`${out}/pmrem-${backend}-${entry.id}.png`, Buffer.from(entry.dataUrl.split(",")[1]!, "base64"));
    writeFileSync(`${out}/pmrem-${backend}.json`, JSON.stringify({ ...result, cases: result.cases.map(({ dataUrl: _dataUrl, ...rest }) => rest) }, null, 1));
  }
  return result;
}

/** sRGB encoding (0..255) of a linear value: what an 8-bit frame holds with tone mapping off. */
const srgb = (linear: number): number => Math.round(255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055));

export function assertPmrem(result: PmremResult, backend: "webgl2" | "webgpu"): void {
  const byId = new Map(result.cases.map((entry) => [entry.id, entry]));
  const at = (id: string): CaseResult => {
    const entry = byId.get(id);
    if (!entry) throw new Error(`harness did not report case ${id}`);
    expect(entry.failure ?? "", `${backend} ${id}: the case must mount and draw`).toBe("");
    expect(entry.errors, `${backend} ${id}: renderer errors`).toEqual([]);
    expect(entry.backend, `${backend} ${id}: back end`).toBe(backend);
    return entry;
  };
  const label = (id: string, what: string) => `${backend} ${id}: ${what}`;

  expect([result.environment.faceSize, result.environment.mipCount], "environment size and mip count").toEqual([128, 4]);
  expect([result.environment.roughness[0], result.environment.roughness[3]], "roughness of the first and last mip").toEqual([0, 1]);

  // No environment: a metal sphere with no light has nothing to reflect.
  expect(at("none").inner.max, label("none", "the sphere is black")).toBeLessThanOrEqual(2);

  // Smooth metal mirrors the environment: the strip (linear 0.9) and the sky (linear 0.05), both at close to full contrast.
  const smooth = at("smooth"), medium = at("medium"), rough = at("rough");
  expect(Math.abs(smooth.inner.max - srgb(0.9)), label("smooth", `brightest reflection is the strip (${srgb(0.9)}), got ${smooth.inner.max}`)).toBeLessThanOrEqual(22);
  expect(Math.abs(smooth.inner.min - srgb(0.05)), label("smooth", `darkest reflection is the sky (${srgb(0.05)}), got ${smooth.inner.min}`)).toBeLessThanOrEqual(8);
  expect(smooth.brightRows, label("smooth", "the strip is a thin band")).toBeLessThanOrEqual(8);

  // Rougher metal samples blurrier mips: the strip's peak falls, it spreads over more rows, and the contrast shrinks.
  const contrast = (entry: CaseResult): number => entry.inner.max - entry.inner.min;
  expect(medium.inner.max, label("medium", "peak below the smooth peak")).toBeLessThan(smooth.inner.max - 40);
  expect(rough.inner.max, label("rough", "peak below the medium peak")).toBeLessThan(medium.inner.max - 8);
  expect(medium.brightRows, label("medium", "the strip spreads over more rows")).toBeGreaterThan(smooth.brightRows * 3);
  expect(rough.brightRows, label("rough", "at least as wide as medium")).toBeGreaterThanOrEqual(medium.brightRows);
  expect(contrast(medium), label("medium", "contrast below smooth")).toBeLessThan(contrast(smooth) * 0.6);
  expect(contrast(rough), label("rough", "contrast below medium")).toBeLessThan(contrast(medium) * 0.8);
  // Blur moves energy, it does not remove it: the rough sphere is at least as bright on average as the smooth one.
  expect(rough.mean, label("rough", "mean brightness is kept")).toBeGreaterThanOrEqual(smooth.mean);

  // `intensity` scales the environment: half the radiance in the strip and in the sky.
  const half = at("smooth-half-intensity");
  expect(Math.abs(half.inner.max - srgb(0.45)), label("smooth-half-intensity", `strip at half radiance (${srgb(0.45)}), got ${half.inner.max}`)).toBeLessThanOrEqual(22);
  expect(Math.abs(half.inner.min - srgb(0.025)), label("smooth-half-intensity", `sky at half radiance (${srgb(0.025)}), got ${half.inner.min}`)).toBeLessThanOrEqual(8);

  // A constant environment reflects as that constant everywhere on the sphere.
  const flat = at("flat");
  expect(flat.inner.max - flat.inner.min, label("flat", "uniform reflection")).toBeLessThanOrEqual(2);
  expect(Math.abs(flat.inner.max - srgb(0.5)), label("flat", `reflects linear 0.5 (${srgb(0.5)}), got ${flat.inner.max}`)).toBeLessThanOrEqual(3);

  // Background off by default (the pixels beside the sphere keep the scene background), on when asked (they show the sky).
  expect(smooth.column[124]!, label("smooth", "background stays the scene colour")).toBeLessThanOrEqual(10);
  expect(Math.abs(at("background").column[124]! - srgb(0.05)), label("background", "the environment is the visible background")).toBeLessThanOrEqual(8);
  expect(at("background").inner, label("background", "the sphere is lit the same")).toEqual(smooth.inner);

  // Disposed while a scene still names it: the textures are released, the scene falls back to the neutral room, no error.
  expect(result.disposed, "dispose releases the environment and its cube").toEqual([true, true]);
  const disposed = at("disposed");
  expect(disposed.inner.min, label("disposed", "the neutral room lights the sphere")).toBeGreaterThan(150);

  // fromScene / fromSceneAsync through a renderer: one emissive box (3, 1.5, 0.75) on +X.
  const capture = result.capture;
  expect(capture.failure ?? "", `${backend} scene capture must run`).toBe("");
  expect(capture.asyncError ?? "", `${backend} fromSceneAsync must run`).toBe("");
  expect([capture.async?.source, capture.async?.faceSize, capture.async?.mipCount], `${backend} captured environment`).toEqual(["scene", 64, 3]);
  expect(result.environment.diagnostics).toMatchObject({ filters: 1, workerFilters: 1, cacheHits: 1 });
  expect(capture.repeated, "cached scene survives disposal of the first handle").toEqual(capture.async);
  expect(capture.diagnostics).toMatchObject({ filters: 1, workerFilters: 1, cacheHits: 1, readbackBytes: 6 * 64 * 64 * 16 });
  expect(capture.diagnostics!.captureMs).toBeGreaterThanOrEqual(0);
  expect(capture.targetsAlive, `${backend} capture targets are released`).toBe(0);
  for (const summary of backend === "webgl2" ? [capture.async!, capture.sync!] : [capture.async!]) {
    // Mip 0 is the capture itself: the box's radiance on +X (above 1: the capture is half float), nothing elsewhere.
    summary.sharp[0]!.forEach((value, channel) => expect(Math.abs(value - [3, 1.5, 0.75][channel]!), `+X face holds the box radiance, channel ${channel}`).toBeLessThanOrEqual(0.002));
    for (let face = 1; face < 6; face += 1) expect(Math.max(...summary.sharp[face]!), `face ${face} of mip 0 is empty`).toBeLessThan(0.01);
    // The roughest mip spreads the box: dimmer on +X, light on the four neighbouring faces, none on the opposite face.
    expect(summary.rough[0]![0]!, "rough +X is dimmer than the box").toBeLessThan(1.5);
    expect(summary.rough[0]![0]!, "rough +X still holds light").toBeGreaterThan(0.1);
    for (const face of [2, 3, 4, 5]) expect(summary.rough[face]![0]!, `rough mip bleeds into neighbouring face ${face}`).toBeGreaterThan(0.004);
    expect(summary.rough[1]![0]!, "the opposite face stays dark").toBeLessThan(0.004);
  }
  if (backend === "webgl2") {
    expect(capture.totalDiagnostics?.readbackBytes).toBe(12 * 64 * 64 * 16);
    expect(capture.totalDiagnostics!.captureMs).toBeGreaterThan(capture.diagnostics!.captureMs);
    expect(capture.sync, "blocking capture equals the asynchronous capture").toEqual(capture.async);
  } else {
    // WebGPU cannot block on a readback: the blocking form says so with a typed code.
    expect(capture.syncError, "fromScene on WebGPU").toBe("PMREM_SYNC_CAPTURE_UNSUPPORTED");
  }
}
