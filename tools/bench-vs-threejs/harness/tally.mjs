// Numeric-row tally for the head-to-head benchmark. Mirrors the rows that harness/report.mjs counts in
// "Tally of numeric rows" (sections 1 to 9), so a 4.3.7+ results file is scored the same way as 4.1.2.
//
// Verdict rule (unchanged from the benchmark README): lower is better, within the tolerance is a tie,
// a missing or non-numeric side is unmeasurable.
import { auraRun } from "../shared/arms.mjs";

export const SCENES = ["pbr-viewer", "forest", "skinned-character", "game-loop", "shader-water"];
export const ALL_SCENES = ["baseline", ...SCENES];
export const TIE = 0.05;

export function verdict(three, aura, tol = TIE) {
  if (!Number.isFinite(three) || !Number.isFinite(aura)) return "unmeasurable";
  const base = Math.max(Math.abs(three), Math.abs(aura), 1e-9);
  if (Math.abs(three - aura) / base <= tol) return "tie";
  return aura < three ? "Aura3D better" : "three.js better";
}

/** Successful-response network totals for one run, same definition as report.mjs section 5. */
export function networkOf(run) {
  const reqs = run?.requests;
  if (run?.failed || !Array.isArray(reqs) || !reqs.length) return null;
  const ok = reqs.filter((r) => r.status < 400);
  const js = ok.filter((r) => /\.m?js$/.test(r.path));
  return {
    count: ok.length,
    failed: reqs.length - ok.length,
    bytes: responseBytes(ok),
    jsBytes: responseBytes(js),
    jsCount: js.length
  };
}

function responseBytes(responses) {
  return responses.every((r) => Number.isSafeInteger(r.bytes) && r.bytes >= 0)
    ? responses.reduce((sum, r) => sum + r.bytes, 0)
    : null;
}

/**
 * @param results  parsed results.json (`scenes.<scene>.results.<arm>`)
 * @param statics  parsed static-metrics.json (`apps["<scene>/<three|aura>"].scene`)
 * @returns {{ tally: Record<string, number>, rows: Array<{section: string, scene: string, three: unknown, aura: unknown, verdict: string}>, totalRows: number }}
 */
export function computeTally(results, statics) {
  const tally = { "Aura3D better": 0, "three.js better": 0, tie: 0, unmeasurable: 0 };
  const rows = [];
  const add = (section, scene, three, aura, tol) => {
    const v = verdict(three, aura, tol);
    tally[v] += 1;
    rows.push({ section, scene, three, aura, verdict: v });
  };
  const sceneResults = (scene) => results?.scenes?.[scene]?.results;
  const threeRun = (scene) => sceneResults(scene)?.three;
  const msaaRun = (scene) => sceneResults(scene)?.["three-msaa"];
  const aRun = (scene) => auraRun(sceneResults(scene) ?? {});
  const stat = (scene, lib) => statics?.apps?.[`${scene}/${lib}`]?.scene;

  for (const s of ALL_SCENES) add("1 loc", s, stat(s, "three")?.loc, stat(s, "aura")?.loc, TIE);
  for (const s of ALL_SCENES) add("2 tokens", s, stat(s, "three")?.tokens, stat(s, "aura")?.tokens, TIE);
  for (const s of ALL_SCENES) {
    add("3 modules", s, stat(s, "three")?.distinctModules, stat(s, "aura")?.distinctModules, 0);
    add("3 symbols", s, stat(s, "three")?.distinctSymbols, stat(s, "aura")?.distinctSymbols, TIE);
  }
  for (const [name, key] of [["4a raw", "raw"], ["4b gzip", "gzip"], ["4c brotli", "brotli"]]) {
    for (const s of ALL_SCENES) add(name, s, threeRun(s)?.build?.bundle?.[key], aRun(s)?.build?.bundle?.[key], TIE);
  }
  for (const s of ALL_SCENES) add("4d largest chunk", s, threeRun(s)?.build?.bundle?.largestChunk?.raw, aRun(s)?.build?.bundle?.largestChunk?.raw, TIE);
  for (const s of ALL_SCENES) add("5a requests", s, networkOf(threeRun(s))?.count, networkOf(aRun(s))?.count, 0);
  for (const s of ALL_SCENES) add("5b js bytes", s, networkOf(threeRun(s))?.jsBytes, networkOf(aRun(s))?.jsBytes, TIE);
  for (const s of ALL_SCENES) add("5c total bytes", s, networkOf(threeRun(s))?.bytes, networkOf(aRun(s))?.bytes, TIE);
  for (const s of ALL_SCENES) add("6 ttff", s, threeRun(s)?.ttffMs?.median, aRun(s)?.ttffMs?.median, TIE);
  for (const s of ALL_SCENES) add("7a frame median", s, threeRun(s)?.totalMs?.median, aRun(s)?.totalMs?.median, TIE);
  for (const s of ALL_SCENES) add("7b frame p95", s, threeRun(s)?.totalMs?.p95, aRun(s)?.totalMs?.p95, TIE);
  for (const s of ALL_SCENES) add("7c cpu median", s, threeRun(s)?.cpuMs?.median, aRun(s)?.cpuMs?.median, TIE);
  for (const s of ALL_SCENES) add("7d frame, equal AA", s, msaaRun(s)?.totalMs?.median, aRun(s)?.totalMs?.median, TIE);
  for (const s of ALL_SCENES) add("7e ttff, equal AA", s, msaaRun(s)?.ttffMs?.median, aRun(s)?.ttffMs?.median, TIE);
  for (const s of ALL_SCENES) add("8a draws", s, threeRun(s)?.perFrame?.draws, aRun(s)?.perFrame?.draws, 0.1);
  for (const s of ALL_SCENES) add("8b triangles", s, threeRun(s)?.perFrame?.tris, aRun(s)?.perFrame?.tris, 0.1);
  for (const s of ALL_SCENES) add("8c programs", s, threeRun(s)?.perFrame?.programs, aRun(s)?.perFrame?.programs, 0);
  // Section 9: there is no ground-truth image, so every scene with a correctness block is one unmeasurable row.
  for (const s of SCENES) {
    if (!results?.scenes?.[s]?.correctness) continue;
    tally.unmeasurable += 1;
    rows.push({ section: "9 correctness", scene: s, three: null, aura: null, verdict: "unmeasurable" });
  }
  return { tally, rows, totalRows: rows.length };
}

// The sampling unit is the restarted AB/BA pair, never an individual frame.
// Bootstrap restarted pairs with a fixed seed so repeated reports agree.
function percentile(values, q) {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length * q)];
}

export function pairedInterval(values) {
  if (![5, 10].includes(values.length) || !values.every(Number.isFinite)) throw new Error("need five or ten paired values");
  let state = 1414;
  const medians = [];
  for (let i = 0; i < 10000; i++) {
    const sample = values.map(() => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return values[Math.floor(state * values.length / 4294967296)];
    });
    medians.push(percentile(sample, 0.5));
  }
  return [percentile(medians, 0.025), percentile(medians, 0.975)];
}

export function armOrder(seed, pair) {
  return (seed + pair) % 2 ? ["three", "aura"] : ["aura", "three"];
}

function summarizeLoad(run, backend) {
  const positive = (v) => Number.isFinite(v) && v > 0;
  const count = (v) => Number.isSafeInteger(v) && v >= 0;
  const { samples, firstDrawMs, firstUsefulMs, tokens, peakBytes } = run;
  if (run.failed || run.warmup !== 120 || run.screenshots !== 0 || !positive(firstDrawMs) ||
      !positive(firstUsefulMs) || firstUsefulMs < firstDrawMs || !count(tokens) || !tokens ||
      !count(peakBytes) || !peakBytes || !Array.isArray(samples) || samples.length !== 600 ||
      run.timer !== (backend === "webgl2" ? "EXT_disjoint_timer_query_webgl2" : "timestamp-query") &&
      run.timer !== "hardware") throw new Error("incomplete load or missing GPU timer");
  for (const [i, s] of samples.entries()) {
    if (s.index !== i || s.gpuValid !== true || !(positive(s.gpuMs) && positive(s.frameMs)) ||
        !count(s.gpuBytes) || s.gpuBytes > peakBytes || !s.gpuBytes ||
        !Number.isFinite(s.timestampMs) || s.timestampMs < 0 || (i && s.timestampMs <= samples[i - 1].timestampMs) ||
        s.missingDraws !== 0 || s.fallback !== false) throw new Error("invalid timed sample " + i);
  }
  const times = samples.map((s) => s.frameMs);
  return {
    median: percentile(times, 0.5), p95: percentile(times, 0.95), p99: percentile(times, 0.99),
    gpuP95: percentile(samples.map((s) => s.gpuMs), 0.95), peakBytes, firstUsefulMs, tokens
  };
}

/** One frozen matched sequence, one cache policy, five independently restarted pairs. */
export function tallyMatched(sequence, runs, cache, candidate) {
  const seen = new Set(), pairs = [];
  if (runs.length === 20 && !tallyMatched(sequence, runs.slice(0, 10), cache, candidate).rerun) {
    throw new Error("second batch without indeterminate first batch");
  }
  if (sequence.recipe !== "matched" || !["cold", "warm"].includes(cache) || ![10, 20].includes(runs.length) ||
      !/^[a-f0-9]{40}$/.test(candidate)) throw new Error("invalid matched cell or pair count");
  for (const [index, run] of runs.entries()) {
    const pair = Math.floor(index / 2);
    const arm = armOrder(sequence.seed, pair)[index % 2];
    if (run.arm !== arm || run.pair !== pair || run.cache !== cache || !run.runId || seen.has(run.runId) ||
        run.candidate !== candidate || run.graphSha256 !== sequence.graphSha256[arm] ||
        ["id", "cell", "backend", "browser", "device", "quality", "recipe", "loop", "seed", "viewport",
          "fixtureSha256", "assetsSha256", "workloadSha256"].some((k) => run[k] == null || run[k] !== sequence[k]) ||
        (cache === "cold" && !(run.cleared === true && run.mbit === 20 && run.rttMs === 40 && run.loss === 0)) ||
        (cache === "warm" && run.primed !== true)) throw new Error("stale, duplicate or unmatched load " + index);
    seen.add(run.runId);
    (pairs[pair] ??= {})[arm] = summarizeLoad(run, sequence.backend);
  }
  const limit = sequence.viewport === "mobile" ? 33.33 : 16.67;
  const rows = [];
  for (const [metric, factor, ceiling] of [
    ["median", 1], ["p95", 1.05, limit], ["p99", 1.10, limit * 2], ["peakBytes", 1.10],
    ["firstUsefulMs", 1.10], ["tokens", 1], ["gpuP95", null]
  ]) {
    const ratios = pairs.map(({ aura, three }) => aura[metric] / three[metric]);
    const ratio = percentile(ratios, 0.5);
    const auraMedian = percentile(pairs.map(({ aura }) => aura[metric]), 0.5);
    rows.push({ metric, factor, ceiling, ratio, auraMedian, interval95: pairedInterval(ratios),
      pass: (factor === null || ratio <= factor) && (ceiling === undefined || auraMedian <= ceiling) });
  }
  const indeterminate = rows.some(({ factor, interval95: [lo, hi] }) => factor !== null && lo <= factor && hi > factor);
  const rerun = runs.length === 10 && indeterminate;
  return { cache, pairs, rows, rerun, indeterminate, ok: !rerun && rows.every((row) => row.pass) };
}
