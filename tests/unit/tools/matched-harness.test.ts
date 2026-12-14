import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect } from "vitest";
import { schedule, capturePlan } from "../../../tools/bench-vs-threejs/harness/matched.mjs";
import { mountArm } from "../../../tools/bench-vs-threejs/harness/matched-arm.mjs";
import { manifestSha256 } from "../../../tools/bench-vs-threejs/visual/validate.mjs";
import { pairedInterval, tallyMatched } from "../../../tools/bench-vs-threejs/harness/tally.mjs";

const candidate = "1".repeat(40), hash = "a".repeat(64);
const graphSha256 = { aura: "b".repeat(64), three: "c".repeat(64) };
const seq = {
  id: "B01", cell: "dev", backend: "webgl2", browser: "chrome", device: "device1", quality: "high",
  recipe: "matched", loop: "continuous", seed: 1414, viewport: "low",
  fixtureSha256: hash, assetsSha256: hash, workloadSha256: hash, graphSha256
};

function makeRuns() {
  return [...schedule(seq)].filter(job => job.cache === "cold").map((job, index) => ({
    ...seq, ...job, candidate, runId: String(index), graphSha256: graphSha256[job.arm as keyof typeof graphSha256],
    cleared: true, mbit: 20, rttMs: 40, loss: 0, screenshots: 0, firstDrawMs: 100,
    firstUsefulMs: 200, tokens: 40, peakBytes: 1000, timer: "EXT_disjoint_timer_query_webgl2",
    samples: Array.from({ length: 600 }, (_, i) => ({
      index: i, gpuValid: true, gpuMs: 1, frameMs: job.arm === "aura" ? 9 : 10,
      gpuBytes: 500, timestampMs: i * 12, missingDraws: 0, fallback: false
    }))
  }));
}

it("alternates fresh timed pairs, separates caches, isolates arms and keeps oracle data private", async () => {
  const jobs = [...schedule(seq)];
  expect(jobs).toHaveLength(22);
  expect(jobs.slice(2, 6).map(job => job.arm)).toEqual(["aura", "three", "three", "aura"]);
  expect(jobs.slice(12).every(job => job.cache === "warm")).toBe(true);
  expect(jobs[0]).not.toHaveProperty("graphSha256");
  await expect(mountArm(jobs[0], { aura: {}, three: {} })).rejects.toThrow("mixed");
  const root = mkdtempSync(join(tmpdir(), "aura3d-matched-"));
  try {
    let disposed = 0;
    const plane = { path: "unread", sha256: hash };
    const frames = Array(240).fill({ cameraSha256: hash, display: plane, ids: plane, radiance: plane, motionXY: plane, visibility: plane });
    const plan = { candidate, comparator: "0.187.0", lockfileSha256: hash, tarballSetSha256: hash, manifestSha256,
      sequences: [{ ...seq, recipe: "default", reference: { kind: "analytic", generatorSha256: hash, frames } }] };
    const report = await capturePlan({ candidate, plan, root, partial: true,
      launch: () => ({ identity: { candidate: "stale" }, dispose: () => disposed++ }) });
    expect(report.collected).toBe(false);
    expect(report.failures).toHaveLength(2);
    expect(disposed).toBe(2);
    expect(existsSync(join(report.directory, "failures.jsonl"))).toBe(true);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it("scores paired ratios and retains both batches when the interval straddles the threshold", () => {
  const runs = makeRuns();
  const result = tallyMatched(seq, runs, "cold", candidate);
  expect(result.ok).toBe(true);
  expect(result.rows[0].interval95).toEqual([0.9, 0.9]);
  for (const s of runs[0]!.samples) s.frameMs = 12;
  expect(tallyMatched(seq, runs, "cold", candidate).rerun).toBe(true);
  const second = makeRuns().map((r, i) => ({ ...r, runId: "second" + i, pair: 5 + Math.floor(i / 2) }));
  for (let i = 0; i < second.length; i += 2) [second[i], second[i + 1]] = [second[i + 1]!, second[i]!];
  expect(tallyMatched(seq, [...runs, ...second], "cold", candidate).pairs).toHaveLength(10);
  expect(() => pairedInterval([0.1, 0.2])).toThrow();
});

it("rejects mismatched work, missing pairs, stale runs, duplicate times and invalid GPU timers", () => {
  const runs = makeRuns();
  const check = () => tallyMatched(seq, runs, "cold", candidate);
  runs[1]!.samples[5]!.gpuValid = false;
  expect(check).toThrow("invalid timed sample");
  runs[1]!.samples[5]!.gpuValid = true;
  runs[1]!.samples[5]!.timestampMs = 48;
  expect(check).toThrow("invalid timed sample");
  runs[0]!.workloadSha256 = "stale";
  expect(check).toThrow("unmatched");
  runs[0]!.workloadSha256 = hash;
  runs[0]!.runId = "1";
  runs[1]!.samples[5]!.timestampMs = 60;
  expect(check).toThrow("duplicate");
  runs.pop();
  expect(check).toThrow("pair count");
});

it("rejects replayed log chunks and stale timing summaries before writing extracted results", () => {
  const dir = mkdtempSync(join(tmpdir(), "aura3d-chunks-"));
  const file = join(dir, "run.log"), out = join(dir, "results.json");
  const part = { scene: "baseline", frames: 1, coldLoads: 1, captureSha256: {},
    results: { aura: { cpuMs: { samples: [3], median: 1 } } } };
  const chunk = "BENCH_PART:baseline:0:" + Buffer.from(JSON.stringify(part)).toString("base64");
  try {
    for (const [log, reason] of [[chunk, "stale cpuMs"], [chunk + "\n" + chunk, "duplicate"]] as const) {
      writeFileSync(file, log);
      const result = spawnSync(process.execPath, ["tools/bench-vs-threejs/harness/extract.mjs", out, dir, file], { encoding: "utf8" });
      expect(result.stderr).toContain(reason);
      expect(existsSync(out)).toBe(false);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

it("merges group F paired PBR controls once while preserving other groups", () => {
  const dir = mkdtempSync(join(tmpdir(), "aura3d-paired-"));
  try {
    const out = join(dir, "results.json");
    const logs = [
      { results: { three: { n: 1 }, aura: { n: 2 } } },
      { results: { three: { n: 3 }, "aura-auto": {}, "three-msaa": {} }, imageVsThreeMsaa: { three: 0.2 } }
    ].map((data, i) => {
      const path = join(dir, i + ".log");
      const bytes = Buffer.from(JSON.stringify({ scene: "pbr-viewer", ...data }));
      writeFileSync(path, "BENCH_PART:pbr-viewer:0:" + bytes.toString("base64"));
      return path;
    });
    const args = ["tools/bench-vs-threejs/harness/extract.mjs", out, dir, ...logs];
    expect(spawnSync(process.execPath, args).status).toBe(0);
    expect(JSON.parse(readFileSync(out, "utf8")).scenes["pbr-viewer"].results)
      .toMatchObject({ three: { n: 3 }, aura: { n: 2 } });
    expect(spawnSync(process.execPath, [...args, logs[1]!]).status).not.toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
