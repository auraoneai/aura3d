import { base, environment, geometry, meshoptModule, profiles, type Profile } from "./r187-profiles";

export interface Transfer {
  path: string;
  startedMs: number;
  bytes: number;
  gzipBytes: number;
  optional: boolean;
}

export interface TraceSpan {
  name: string;
  pid: number;
  tid: number;
  ts: number;
  dur: number;
}

/** A v8.parse event may nest in compileModule and several tasks can overlap
 * across threads. Union intervals per thread before summing thread time. */
function milliseconds(events: readonly TraceSpan[]): number | null {
  if (!events.length) return null;
  const end = new Map<string, number>();
  let total = 0;
  for (const event of events.slice().sort((a, b) => a.ts - b.ts)) {
    const key = event.pid + "/" + event.tid;
    const last = end.get(key) ?? event.ts;
    const next = event.ts + event.dur;
    if (next > last) total += next - Math.max(last, event.ts);
    end.set(key, Math.max(next, last));
  }
  return total / 1000;
}

export function scriptCosts(trace: readonly TraceSpan[]) {
  const samples = trace.filter(span => Number.isFinite(span.ts) && Number.isFinite(span.dur) && span.dur > 0);
  const parsing = samples.filter(span => /^(?:v8\.(?:compile|parse)|V8\.(?:Parse|Compile)|ParseScript|CompileScript)/iu.test(span.name));
  const evaluating = samples.filter(span => /^(?:Evaluate(?:Script|Module)|v8\.(?:run|evaluateModule)|V8\.Execute)$/iu.test(span.name));
  return { parseCompileMs: milliseconds(parsing), evaluateMs: milliseconds(evaluating),
    samples: [...parsing, ...evaluating] };
}

function sumRequests(rows: readonly Transfer[]) {
  const output = {
    requests: rows.length, js: 0, wasm: 0, assets: 0, html: 0, jsGzip: 0, wasmGzip: 0, assetsGzip: 0, htmlGzip: 0
  };
  for (const row of rows) {
    const kind = row.path === base ? "html" : /\.m?js$/u.test(row.path) ? "js" : row.path.endsWith(".wasm") ? "wasm" : "assets";
    output[kind] += row.bytes;
    output[`${kind}Gzip` as const] += row.gzipBytes;
  }
  return { ...output, codeGzip: output.jsGzip + output.wasmGzip, totalGzip: output.jsGzip + output.wasmGzip + output.assetsGzip + output.htmlGzip };
}

/** Use actual HTTP transfers, including repeats and deferred loads. Embedded
 * WASM is already in JS bytes. Count initialization separately, never inflate
 * transfer bytes by adding decoded buffers a second time. */
export function account(profile: Profile, entry: string, rows: readonly Transfer[], firstUsefulMs: number, wasmCalls: number) {
  if (!Number.isFinite(firstUsefulMs) || firstUsefulMs <= 0 || !Number.isInteger(wasmCalls) || wasmCalls < 0) {
    throw new Error("Missing frame or WASM instrumentation");
  }
  for (const row of rows) {
    if (!row.path.startsWith(base) || !Number.isFinite(row.startedMs) || row.startedMs < 0 ||
        !Number.isSafeInteger(row.bytes) || row.bytes < 1 || !Number.isSafeInteger(row.gzipBytes) || row.gzipBytes < 1) {
      throw new Error("Invalid session transfer " + row.path);
    }
  }
  const initial = rows.filter(row => row.startedMs <= firstUsefulMs);
  const primary = initial.find(row => row.path === entry);
  if (!primary || !initial.some(row => row.path === base)) throw new Error("Missing cold navigation or entry");
  const errors: string[] = [];
  const optional = rows.filter(row => row.optional).map(row => row.path);
  if (profile === "cube" && (optional.length || wasmCalls || rows.some(row => row.path.endsWith(".wasm")))) errors.push("Optional adapter, decoder or WASM in cube session");
  if (profile === "cube" && rows.length > 8) errors.push("P5 exceeds eight requests");
  if (profile === "physics" && !wasmCalls) errors.push("Solver WASM not observed");
  for (const file of profile === "gltf" ? [geometry, meshoptModule] : profile === "hdr" ? [environment] : []) {
    if (!initial.some(row => row.path === base + "dist/" + file)) errors.push("Required asset missing before first frame: " + file);
  }
  return { entry: primary, firstUsefulMs, wasmCalls, optional, initial: sumRequests(initial), session: sumRequests(rows), errors };
}

export type Costs = ReturnType<typeof account>;
export type Matrix = Record<Profile, { aura: Costs; control: Costs }>;
export type Budget = Pick<Costs["session"], "requests" | "codeGzip" | "totalGzip">;

export function budgetCaps(matrix: Matrix): Record<string, Budget> {
  return Object.fromEntries(profiles.filter(p => p !== "cube").map(profile => {
    const { requests, codeGzip, totalGzip } = matrix[profile].aura.session;
    return [profile, { requests, codeGzip, totalGzip }];
  }));
}

export function evaluateConsumers(matrix: Matrix, caps?: Record<string, Budget>) {
  const problems: string[] = [];
  const firstFrameDeltaMs: Record<string, number> = {};
  for (const profile of profiles) {
    const pair = matrix[profile];
    if (!pair?.aura || !pair.control) throw new Error("Missing paired profile " + profile);
    const { aura, control } = pair;
    for (const arm of ["aura", "control"] as const) {
      for (const error of pair[arm].errors) problems.push(`${profile}/${arm}: ${error}`);
    }
    firstFrameDeltaMs[profile] = aura.firstUsefulMs - control.firstUsefulMs;
    if (profile !== "cube") {
      for (const key of ["requests", "codeGzip", "totalGzip"] as const) {
        const limit = caps?.[profile]?.[key];
        if (!limit || !Number.isSafeInteger(limit) || limit < 1) problems.push(`No frozen ${profile} budget for ${key}`);
        else if (aura.session[key] > limit) problems.push(`${profile} ${key}: ${aura.session[key]} exceeds ${limit}`);
      }
    }
  }
  const ratio = matrix.cube.aura.session.codeGzip / matrix.cube.control.session.codeGzip;
  if (!Number.isFinite(ratio) || ratio <= 0 || ratio > 2) problems.push("WP04 cube JS + WASM exceeds 2x control or has invalid data");
  // Samples for the paired W analysis. A single cold run cannot establish a win.
  return { problems, minimalCodeRatio: ratio, firstFrameDeltaMs };
}

/** Historical static paths use tools/bundle-size, never the browser's full
 * session. These are measurements and the 5.8 ceilings from known-limits.md. */
const history = {
  "core-agent-api": [2_016_772, 2_133_681, 2_198_000],
  "presets-effects": [41_632, 53_162, 55_000],
  "template-product-viewer": [1_770_454, 1_852_585, 1_909_000],
  "template-cinematic-scene": [1_777_187, 1_882_483, 1_939_000],
  "template-mini-game": [1_879_039, 1_963_564, 2_023_000]
} as const;

interface SizeReport {
  schema: string;
  pass: boolean;
  candidate: { status: string; source: { commit: string }; releasePlan: { sha256: string } };
  targets: { id: string; enforced: boolean; budget: number; gzipBytes: number; sizeLimitPassed: boolean }[];
}
export function criticalPathProgress(report: SizeReport, commit: string, planSha256: string) {
  if (report.schema !== "aura3d-real-bundle-size" || report.candidate?.status !== "bound" ||
      report.candidate.source.commit !== commit || report.candidate.releasePlan.sha256 !== planSha256) {
    throw new Error("Wrong critical-path candidate");
  }
  const rows = Object.entries(history).map(([id, [v572, v580, ceiling]]) => {
    const matches = report.targets.filter(row => row.id === id);
    if (matches.length !== 1) throw new Error("Missing or duplicate target " + id);
    const { gzipBytes, enforced, budget, sizeLimitPassed } = matches[0];
    if (!Number.isSafeInteger(gzipBytes) || gzipBytes < 1 || !Number.isSafeInteger(budget) || budget < 1) {
      throw new Error("Invalid budget data " + id);
    }
    const pass = enforced === true && sizeLimitPassed === true && gzipBytes <= budget && budget <= ceiling;
    return { id, v572, v580, ceiling, budget, gzipBytes, pass, delta572: gzipBytes - v572, delta580: gzipBytes - v580 };
  });
  return { pass: report.pass === true && rows.every(row => row.pass), rows };
}
