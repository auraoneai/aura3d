import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { parseEXR } from "../../../packages/assets/src/EXRLoader";
import { decodeRadiance, encodeRadiance } from "../../../tools/bench-vs-threejs/visual/capture.mjs";
import { fixtureIdentity } from "../../../tools/bench-vs-threejs/visual/fixture-identity.mjs";
import { measureRegions, scoreFrame, scoreGates, scoreSeeds, scoreTemporal } from "../../../tools/bench-vs-threejs/visual/score.mjs";
import {
  checkFrame, decodeFrame, manifestSha256, pairedLoads, validatePlan, validateReference, validateRun
} from "../../../tools/bench-vs-threejs/visual/validate.mjs";
import manifest from "../../../tools/bench-vs-threejs/visual/manifest.json";

const width = 32, height = 16, count = width * height;
const masks = ["left", "right"];
const candidate = "a".repeat(40);
const digest = (value: Uint8Array | string) => createHash("sha256").update(value).digest("hex");
const link = (path: string) => ({ path, sha256: digest(path) });
const stamp = { id: "B01", cell: "test", backend: "webgpu", browser: "Chromium", device: "test-device", quality: "native",
  recipe: "matched", loop: "continuous", seed: 1414, fixtureSha256: digest("fixture"), assetsSha256: digest("assets"),
  workloadSha256: digest("work") };
const ref = { cameraSha256: digest("camera"), display: link("ref.png"), radiance: link("ref.exr"),
  ids: link("ref.ids"), motionXY: link("motion"), visibility: link("visibility") };
const seq = { ...stamp, viewport: "desktop", graphSha256: { aura: digest("aura"), three: digest("three") },
  reference: { kind: "analytic", generatorSha256: digest("analytic"), frames: Array.from({ length: 240 }, () => ref) } };
const plan = { candidate, comparator: "0.187.0", manifestSha256, lockfileSha256: digest("lock"),
  tarballSetSha256: digest("packs"), sequences: [seq] };
const receipt = { ...stamp, candidate, manifestSha256, cameraSha256: ref.cameraSha256, graphSha256: seq.graphSha256.aura,
  arm: "aura", runId: "run1", frame: 0, timeUs: 0, display: link("a.png"), radiance: link("a.exr"), ids: link("a.ids"),
  historyReset: true, exposureEV: 0, renderScale: 1, visible: true, missingDraws: 0, fallback: false, errors: [],
  passes: [{ name: "forward", draws: 3, triangles: 24 }],
  timing: { frameMs: 16.5, taskMs: 5, gpuMs: 4, gpuValid: true, gpuBytes: 2048, heapBytes: 1024, compileMs: 0, transferBytes: 0 } };

function chart() {
  const rgb = new Uint8Array(count * 3);
  const linear = new Float32Array(count * 3);
  const ids = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    const left = i % width < width / 2;
    ids[i] = left ? 1 : 2;
    rgb.set(left ? [16, 32, 48] : [173, 228, 249], 3 * i);
    linear.set(left ? [0.01, 0.02, 0.03] : [0.5, 0.75, 1.2], 3 * i);
  }
  return { width, height, rgb, linear, ids, motionXY: new Float32Array(count * 2), visibility: new Uint8Array(count).fill(1) };
}

describe("WP24 lossless display and float guide transport", () => {
  it("preserves highlights and channel order in independently decodable float EXR scanlines", async () => {
    const linear = new Float32Array([0, 0.5, 1.2, 65536, 0, 0.125]);
    const bytes = encodeRadiance(linear, 1, 2);
    expect(decodeRadiance(bytes, 1, 2)).toEqual(linear);
    const parsed = await parseEXR(Uint8Array.from(bytes).buffer, { type: "float" });
    expect(parsed.data).toEqual(new Float32Array([65536, 0, 0.125, 1, 0, 0.5, 1.2, 1]));
    expect(() => decodeRadiance(bytes, 2, 1)).toThrow(/EXR/);
    bytes.writeInt32LE(8, bytes.length - 20);
    expect(() => decodeRadiance(bytes, 1, 2)).toThrow(/scanline/);
    expect(() => encodeRadiance(linear.fill(NaN), 1, 2)).toThrow(/nonfinite/);
  });

  it("fails valid PNGs of the wrong scene and altered or unbound artifacts", async () => {
    const root = mkdtempSync(join(tmpdir(), "r187-visual-"));
    try {
      const write = (path: string, bytes: Uint8Array) => {
        writeFileSync(join(root, path), bytes);
        return { path, sha256: digest(bytes) };
      };
      const frame = chart();
      const png = await sharp(frame.rgb, { raw: { width, height, channels: 3 } }).png().toBuffer();
      const files = { display: write("image.png", png), radiance: write("linear.exr", encodeRadiance(frame.linear, width, height)),
        ids: write("ids", new Uint8Array(frame.ids.buffer)) };
      const read = () => decodeFrame(root, files, width, height);
      expect(scoreFrame(await read(), frame, masks).left.pass).toBe(true);
      const other = await sharp(png).flop().png().toBuffer();
      write("image.png", other);
      await expect(read()).rejects.toThrow(/digest/);
      files.display = write("image.png", other);
      expect(scoreFrame(await read(), frame, masks).right.pass).toBe(false);
      files.display = write("flat.png", await sharp({ create: { width, height, channels: 3, background: "red" } }).png().toBuffer());
      expect(() => scoreFrame({ ...frame, rgb: frame.rgb.fill(0) }, chart(), masks)).toThrow(/blank/);
      const decodedBlank = await read();
      expect(() => scoreFrame(decodedBlank, chart(), masks)).toThrow(/blank/);
      png[35] = png[35]! ^ 1;
      files.display = write("bad.png", png);
      await expect(read()).rejects.toThrow(/corrupt PNG/);
      files.display = link("../bad.png");
      await expect(read()).rejects.toThrow(/unbound/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("WP24 spatial and temporal controls", () => {
  it("scores spatial masks separately and keeps near-boundary errors outside cropped colour metrics", () => {
    const a = chart(), b = chart();
    const result = scoreFrame(a, b, masks);
    expect(result.left).toMatchObject({ pixels: 144, ssim: 1, medianDeltaE: 0, iou: 1, pass: true, boundaryPixels: 96 });
    a.rgb.fill(255, 3 * 15, 3 * 16);
    expect(scoreFrame(a, b, masks).left).toMatchObject({ p95DeltaE: 0, boundaryMeanError: expect.any(Number) });
    expect(scoreFrame(a, b, masks).left.boundaryMeanError).toBeGreaterThan(0);
    a.ids.fill(1);
    expect(scoreFrame(a, b, masks).right.iou).toBe(0);
    b.ids.fill(1);
    expect(() => scoreFrame(a, b, masks)).toThrow(/empty projected/);
    expect(() => scoreFrame(chart(), chart(), ["left"])).toThrow(/unknown projected ID/);
  });

  it("fails radiance-only errors even with identical display pixels", () => {
    const a = chart();
    a.linear.fill(0);
    const result = scoreFrame(a, chart(), masks);
    expect(result.left.maxDark).toBeGreaterThan(0.005);
    expect(result.right.p95Relative).toBe(1);
    expect(result.left.pass || result.right.pass).toBe(false);
    a.linear[0] = Infinity;
    expect(() => scoreFrame(a, chart(), masks)).toThrow(/nonfinite/);
  });

  it("warps the previous error field and penalizes a disocclusion persisting into the second frame", () => {
    const first = chart(), second = chart(), guides = chart();
    for (let i = 0; i < count; i++) {
      if (i % 2 === 0) first.rgb[3 * i] = first.rgb[3 * i]! + 10;
      else second.rgb[3 * i] = second.rgb[3 * i]! + 10;
      if (i % width === 0) guides.visibility[i] = 2;
      else guides.motionXY[i * 2] = 1;
    }
    const previous = scoreTemporal(first, chart(), 2, undefined).state;
    expect(scoreTemporal(second, guides, 2, previous)).toMatchObject({ pass: true, p95: 0 });
    expect(scoreTemporal(second, chart(), 2, previous)).toMatchObject({ pass: false, p95: 10 });
    const pending = scoreTemporal(first, guides, 2, undefined).state;
    expect(scoreTemporal(first, chart(), 2, pending)).toMatchObject({ pass: false, stale: height });
    guides.motionXY[0] = NaN;
    expect(() => scoreTemporal(first, guides, 2, previous)).toThrow(/motion/);
  });

  it("requires all local gates on every registered benchmark, including strict inequality", () => {
    expect(manifest.scenes.map((s) => s.id)).toEqual(Array.from({ length: 10 }, (_, i) => "B" + String(i + 1).padStart(2, "0")));
    for (const scene of manifest.scenes) {
      const values: Record<string, number> = {};
      for (const [k, v] of Object.entries(scene.gates)) values[k] = v[0] === "<" ? 0 : Number(v[1]);
      expect(Object.values(scoreGates(scene, values)).every((v: unknown) => (v as { pass: boolean }).pass)).toBe(true);
      expect(() => scoreGates(scene, {})).toThrow(/incomplete/);
    }
    expect(scoreGates(manifest.scenes[2], { bounceError: 0, depthLeakFraction: 0.001, missingChair: 0 }).depthLeakFraction.pass).toBe(false);
  });
});

describe("WP24 preregistered sequences", () => {
  it("rejects substituted candidates, absent controls, and deliberately shortened inventories", async () => {
    expect(validatePlan(candidate, plan, true).size).toBe(1);
    expect(() => validatePlan(candidate, plan)).toThrow(/missing B01 low/);
    expect(() => validatePlan("0".repeat(40), plan, true)).toThrow(/identity/);
    expect(() => validatePlan(candidate, { ...plan, sequences: [seq, seq] }, true)).toThrow(/duplicate/);
    const result = await validateRun({ candidate, plan, root: ".", partial: true, records: [] });
    expect(result.qualified).toBe(false);
    expect(result.issues.map((issue: { arm: string }) => issue.arm)).toEqual(["aura", "three"]);
  });

  it("requires consecutive 512-sample doubling rounds converged across all ROIs and an independent generator", () => {
    const convergence = [512, 1024, 2048].map((samples) => ({ samples, means: { left: 1, right: 2 } }));
    const control = { ...seq.reference, kind: "converged", convergence };
    expect(() => validateReference(control, masks, [])).not.toThrow();
    expect(() => validateReference(control, masks, [control.generatorSha256])).toThrow(/self-generated/);
    convergence[1]!.means.left = 0.9;
    expect(() => validateReference(control, masks, [])).toThrow(/converged twice/);
    convergence[1]!.samples = 768;
    expect(() => validateReference(control, masks, [])).toThrow(/samples/);
  });

  it("blocks mutated timing, history, scene, graph, camera and output identities", () => {
    expect(checkFrame(receipt, seq, candidate, 0)).toBe(true);
    const mutations = [{ frame: 1 }, { timeUs: 1 }, { historyReset: false }, { id: "B02" }, { graphSha256: digest("other") },
      { assetsSha256: digest("other") }, { workloadSha256: digest("other") }, { cameraSha256: digest("old") },
      { display: ref.display }, { timing: { ...receipt.timing, gpuValid: false } }, { fallback: true }, { missingDraws: 1 },
      { candidate: "f".repeat(40) }, { exposureEV: 1 }, { renderScale: 0.75 }, { visible: false }, { passes: [] }];
    for (const mutation of mutations) expect(() => checkFrame({ ...receipt, ...mutation }, seq, candidate, 0)).toThrow();
    expect(() => checkFrame(receipt, seq, candidate, 1)).toThrow(/duplicate/);
  });
});

describe("WP24 statistical and fixture validation", () => {
  it("binds procedural loader source and detects a missing generated derivative", async () => {
    const root = mkdtempSync(join(tmpdir(), "r187-visual-no-derivative-"));
    try {
      const fx = await fixtureIdentity("B02", root);
      expect(fx.fixtureSha256).toMatch(/^[a-f0-9]{64}$/);
      expect(fx.source).toContainEqual(expect.objectContaining({ path: "B01/studio.mjs" }));
      await expect(fixtureIdentity("B10", root)).rejects.toThrow();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("compares mean, variance and coverage over exactly 16 common seeds", () => {
    const controls = Array.from({ length: 16 }, (_, i) => {
      const frame = chart();
      frame.linear.fill(0.5 + 0.01 * i);
      return { seed: 1414 + i, sample: measureRegions(frame, masks), reference: measureRegions(frame, masks) };
    });
    const equivalent = scoreSeeds(controls, masks, 1414);
    expect(equivalent.left.pass).toBe(true);
    expect(equivalent.left.reference.variance).toBeGreaterThan(0);
    expect(equivalent.left.varianceDifference).toBe(0);
    for (const item of controls) {
      item.sample.left.mean += 0.05;
      item.sample.right.coverage = 0.4;
    }
    const bad = scoreSeeds(controls, masks, 1414);
    expect(bad.left.pass || bad.right.pass).toBe(false);
    controls[1]!.seed = 1414;
    expect(() => scoreSeeds(controls, masks, 1414)).toThrow(/seed/);
  });

  it("fails absent independent load pairs and duplicate timing sessions", async () => {
    const sequences = validatePlan(candidate, plan, true);
    await expect(pairedLoads(sequences, [], candidate)).rejects.toThrow(/missing paired/);
    const load = { ...stamp, runId: "load", cache: "cold" };
    await expect(pairedLoads(sequences, [load, load], candidate)).rejects.toThrow(/duplicate timing/);
  });
});
