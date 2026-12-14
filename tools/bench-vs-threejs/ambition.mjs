// Competitive outcomes are independent of the release gate. Each evidence.Wn
// contains a candidate-bound ledger entry and its metric-specific data.
// Invalid/incomplete evidence is unmeasured. A complete losing trial is FAIL.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { SCENES } from "./harness/tally.mjs";
import { ARM_KEYS, EQUAL_WORK, classifyRenderer, THREE_R187_VERSION } from "./shared/arms.mjs";
import manifest from "./visual/manifest.json" with { type: "json" };

const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const manifestSha256 = digest(readFileSync(new URL("./visual/manifest.json", import.meta.url)));
const scenes = manifest.scenes.map(scene => scene.id);
const profiles = ["cube", "pbr", "gltf", "hdr", "post", "physics", "compute"];
const kits = ["assets", "looks", "game", "physics", "audio", "deploy", "codemods"];
export const defectClasses = Object.freeze([
  "clipping", "tangent-sign", "missing-ibl", "unresolved-asset", "crushed-shadows",
  "missing-geometry", "white-clipping", "double-transfer", "ineffective-controls",
  "temporal-trails", "variant-miss", "shadow-overspend", "baked-ao-overlap"
]);

class Unmeasured extends Error {}
function requireData(valid, field) {
  if (!valid) throw new Unmeasured("Missing or invalid " + field);
}
const named = value => typeof value === "string" && value.trim().length > 0;
const names = list => Array.isArray(list) && list.length && list.every(named) && new Set(list).size === list.length;
// The first artifact is the raw measurement record: {id, ...input} without
// artifacts. All paths are relative to the exact candidate evidence directory.
function verifyArtifacts(root, id, { artifacts, ...record }) {
  requireData(Array.isArray(artifacts) && names(artifacts.map(a => a?.path)), id + " artifact paths");
  requireData(named(record.runId) && record.manifestSha256 === manifestSha256, id + " run or manifest");
  try {
    const dir = realpathSync(resolve(root, record.gitSha));
    requireData(dir === resolve(realpathSync(root), record.gitSha), id + " candidate directory");
    for (const [index, artifact] of artifacts.entries()) {
      requireData(!isAbsolute(artifact.path) && !artifact.path.split(/[\\/]/).includes(".."), id + " artifact path");
      const path = realpathSync(resolve(dir, artifact.path));
      requireData(path.startsWith(dir + sep) && statSync(path).isFile(), id + " artifact location");
      const bytes = readFileSync(path);
      requireData(bytes.length && digest(bytes) === artifact.sha256, id + " artifact digest");
      if (index === 0) requireData(isDeepStrictEqual(JSON.parse(bytes), { ...record, id }), id + " measurement record");
    }
  } catch (error) {
    if (error instanceof Unmeasured) throw error;
    throw new Unmeasured(id + " artifact unavailable or malformed");
  }
}
function number(value, field, min = 0) {
  requireData(Number.isFinite(value) && value >= min, field);
  return value;
}
function count(value, field, min = 0) {
  requireData(Number.isSafeInteger(value), field);
  return number(value, field, min);
}
function flag(value, field) {
  requireData(typeof value === "boolean", field);
  return value;
}
function median(values, field) {
  requireData(Array.isArray(values) && values.length > 0, field);
  const sorted = Array.from(values, v => number(v, field, Number.MIN_VALUE)).sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : sorted[i - 1] + (sorted[i] - sorted[i - 1]) / 2;
}
function paired(keys, data, measure, check) {
  const rows = keys.map(key => {
    const record = data?.[key];
    const aura = measure(record?.aura, key);
    const three = measure(record?.three, key);
    return { key, aura, three, pass: check(aura, three) };
  });
  return { pass: rows.every(row => row.pass), rows };
}
function frameTime(d) {
  requireData(classifyRenderer(d.renderer) === "gpu" && d.arm === ARM_KEYS.threeMsaa, "real GPU and MSAA comparator");
  const result = paired(SCENES, d.scenes, (samples, key) => {
    const run = d.scenes?.[key];
    requireData(run?.matchedWork === true && run.aura?.length >= EQUAL_WORK.measuredFrames && run.aura.length === run.three?.length, key + " matched samples");
    return median(samples, key);
  }, (a, t) => a <= t);
  const wins = result.rows.filter(r => r.aura <= 0.9 * r.three).length;
  return { ...result, wins, pass: result.pass && wins >= 4 };
}
function cpuTime(d) {
  return paired(["static", "moving", "skinned", "instanced"], d.fixtures, (samples, key) => {
    const run = d.fixtures?.[key];
    requireData(run?.matchedWork === true && run.aura?.length === run.three?.length, key + " matched CPU samples");
    return median(samples, key);
  }, (a, t) => a < t);
}
function download(d) {
  requireData(d.fullSession === true && d.profile === "cube" && named(d.compression), "matched full-session download");
  const bytes = arm => count(arm?.js, "JS bytes", 1) + count(arm?.wasm, "WASM bytes");
  const aura = bytes(d.aura), three = bytes(d.three);
  return { aura, three, pass: aura <= three };
}
function firstUseful(d) {
  requireData(d.cold === true && d.mbps === 20 && d.rttMs === 40 && d.loss === 0, "cold network profile");
  return paired(profiles, d.profiles, (samples, key) => {
    requireData(samples?.length === manifest.pairs, key + " cold pairs");
    return median(samples, key);
  }, (a, t) => a < t);
}
function sourceSize(d) {
  requireData(/^gpt-tokenizer o200k_base(?: \(OpenAI BPE; a proxy: Claude's tokenizer is not public\))?$/.test(d.tokenizer)
    && d.helpersIncluded === true, "real tokenizer and scenario helpers");
  const rows = ["baseline", "pbr-shadows", "gltf-viewer", "shader-water"].map(key => {
    const stats = arm => {
      const m = d.apps?.[key + "/" + arm]?.scene;
      return { loc: count(m?.loc, key + " lines", 1), tokens: count(m?.tokens, key + " tokens", 1) };
    };
    const aura = stats("aura"), three = stats("three");
    return { key, aura, three, pass: 2 * aura.loc <= three.loc && 2 * aura.tokens <= three.tokens };
  });
  return { rows, pass: rows.every(row => row.pass) };
}
function authoring(d) {
  requireData(d.temperature === 0 && d.context === 32000 && d.output === 8000 && d.repairs === 1 &&
    named(d.model) && d.heldOut === true && d.matchedProtocol === true && d.randomized === true, "held-out protocol");
  const tasks = d.tasks;
  requireData(Array.isArray(tasks) && tasks.length === 100 && names(tasks.map(t => t?.id)), "100 unique tasks");
  const categories = ["creation", "change", "debugging", "porting"];
  for (const id of scenes) {
    const subset = tasks.filter(t => t.scene === id);
    requireData(subset.length === 10 && categories.every(c => subset.some(t => t.category === c)) &&
      subset.every(t => categories.includes(t.category)), id + " task stratification");
  }
  function score(key) {
    let first = 0, repaired = 0, full = 0, timeouts = 0, invented = 0;
    for (const task of tasks) {
      const run = task[key];
      requireData(["first", "repaired", "failed", "timeout"].includes(run?.result), task.id + " " + key);
      if (run.result === "timeout") timeouts++;
      if (run.result === "first") first++;
      if (run.result === "repaired") repaired++;
      if (run.result === "first" || run.result === "repaired") {
        if (flag(run.full, "visual and interaction pass")) full++;
        invented += count(run.invented, "invented APIs");
      }
    }
    return { first, repaired, compiled: first + repaired, full, timeouts, invented };
  }
  const aura = score("aura"), three = score("three");
  const sensitivity = { aura: score("curatedAura"), three: score("curatedThree") };
  const points = aura.compiled - three.compiled;
  return { aura, three, sensitivity, points,
    pass: points >= 15 && aura.compiled >= 95 && aura.full >= 90 && aura.invented === 0 };
}
function included(d) {
  const rows = kits.map(key => {
    const item = d.capabilities?.[key];
    requireData(named(item?.recipe) && named(item.test) && named(item.comparatorTest), key + " packed checks");
    const three = flag(item.three, key + " comparator");
    const addons = count(item.thirdPartyAddons, key + " add-ons");
    return { key, three, pass: flag(item.aura, key + " installed result") && addons === 0 };
  });
  return { rows, pass: rows.every(row => row.pass) };
}
function robustness(d) {
  requireData(count(d.publicOptions, "option inventory", 1) === d.testedOptions, "complete option coverage");
  const frames = count(d.frames, "frame count", 1);
  const noOps = count(d.silentNoOps, "silent no-ops");
  const skips = count(d.silentSkipFrames, "silently skipped frames");
  requireData(skips <= frames && noOps <= d.publicOptions, "robustness counts");
  return { frames, options: d.publicOptions, noOps, skips, pass: noOps === 0 && skips === 0 };
}

// Each participant contributes one paired judgment per scene. Resample whole
// participants across scenes, preserving correlation and missing assignments.
function preference(d) {
  requireData(d.blinded === true && d.randomized === true && d.equalBudgets === true &&
    d.defaults === true && d.stillsAndClips === true && named(d.exclusions), "blind survey protocol and exclusions");
  const participants = new Map();
  const rows = scenes.map((key, i) => {
    const votes = d.votes?.[key];
    requireData(Array.isArray(votes) && votes.length >= 100 && names(votes.map(v => v?.participant)), key + " independent votes");
    let ties = 0, total = 0;
    for (const { participant, choice } of votes) {
      requireData(["aura", "three", "tie"].includes(choice), key + " vote");
      const weight = choice === "tie" ? 0.5 : Number(choice === "aura");
      if (choice === "tie") ties++;
      total += weight;
      if (!participants.has(participant)) participants.set(participant, []);
      participants.get(participant).push([i, weight]);
    }
    return { key, ties, n: votes.length, preference: total / votes.length };
  });
  const clusters = [...participants.keys()].sort().map(key => participants.get(key));
  const samples = rows.map(() => new Float64Array(10000));
  let seed = manifest.seed;
  const sum = new Float64Array(rows.length), n = new Uint32Array(rows.length);
  for (let b = 0; b < samples[0].length; b++) {
    sum.fill(0);
    n.fill(0);
    for (let j = 0; j < clusters.length; j++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      for (const [i, weight] of clusters[Math.floor(seed / 2 ** 32 * clusters.length)]) {
        sum[i] += weight;
        n[i]++;
      }
    }
    for (let i = 0; i < rows.length; i++) samples[i][b] = n[i] ? sum[i] / n[i] : 0;
  }
  const order = samples.map((values, i) => {
    values.sort();
    return { i, p: (1 + values.filter(v => v <= 0.5).length) / (values.length + 1) };
  }).sort((a, b) => a.p - b.p);
  let adjusted = 0, wins = 0;
  order.forEach(({ i, p }, rank) => {
    const remaining = order.length - rank;
    adjusted = Math.max(adjusted, Math.min(1, p * remaining));
    const lower = samples[i][Math.floor(samples[i].length * 0.05 / remaining)];
    const win = rows[i].preference >= 0.65 && adjusted <= 0.05 && lower > 0.5;
    Object.assign(rows[i], { lower, holmP: adjusted, win });
    if (win) wins++;
  });
  return { rows, wins, pass: wins >= 8 && rows.every(row => row.preference >= 0.5) };
}
function fidelity(d) {
  requireData(d.matchedWork === true && d.hardwareTiming === true && named(d.pairedIntervals), "matched hardware measurements");
  const rows = scenes.map(key => {
    const s = d.scenes?.[key];
    const absolute = flag(s?.absoluteGates, key + " absolute B gates");
    const metrics = paired(["gpuP95Ms", "memoryMiB", "colorP95DeltaE", "temporalP95Codes"], s, (v, field) => number(v, key + " " + field, ["gpuP95Ms", "memoryMiB"].includes(field) ? Number.MIN_VALUE : 0),
    (a, t) => a <= t).rows;
    const errors = metrics.slice(2);
    const pass = absolute && metrics[0].pass && metrics[1].pass &&
      errors.every(r => r.three < 0.1 ? r.aura <= r.three + 0.1 : r.pass);
    return { key, metrics, pass, win: pass && errors.every(r => r.three >= 0.1 && r.aura <= 0.8 * r.three) };
  });
  const wins = rows.filter(r => r.win).length;
  return { rows, wins, pass: wins >= 8 && rows.every(r => r.pass) };
}
function diagnosis(d) {
  requireData(d.matchedWorkflow === true && d.deterministic === true && d.undoTested === true, "matched repair protocol");
  let tp = 0, fp = 0, eligible = 0, repaired = 0, authoredEdits = 0;
  const aura = [], three = [], ids = [];
  for (const key of [...defectClasses, "clean"]) {
    const cases = d.cases?.[key];
    requireData(Array.isArray(cases) && cases.length === (key === "clean" ? 200 : 20), key + " cases");
    for (const trial of cases) {
      ids.push(trial?.id);
      fp += count(trial?.falsePositives, key + " false positives");
      authoredEdits += count(trial.authoredEdits, key + " authored edits");
      if (key === "clean") continue;
      const detected = flag(trial.detected, key + " detection");
      if (detected) tp++;
      if (flag(trial.eligible, key + " eligibility")) {
        eligible++;
        if (flag(trial.onePass, key + " repair") && detected) repaired++;
      }
      aura.push(trial.auraMs);
      three.push(trial.threeMs);
    }
  }
  requireData(names(ids) && eligible > 0, "unique cases and eligible repairs");
  const precision = tp / (tp + fp || 1), recall = tp / (20 * defectClasses.length);
  const rate = repaired / eligible;
  const auraMs = median(aura, "Aura correction time"), threeMs = median(three, "comparator correction time");
  return { precision, recall, eligible, repaired, rate, authoredEdits, auraMs, threeMs,
    pass: precision >= 0.95 && recall >= 0.9 && rate >= 0.85 && authoredEdits === 0 && auraMs <= 0.7 * threeMs };
}
function quality(d, devices) {
  requireData(devices.length >= 2 && d.physical === true && d.locked === true && d.thermalAndResize === true &&
    d.windowFrames === 120 && d.afterWarmup === true, "physical locked-quality and automatic traces");
  const rows = manifest.scenes.map(({ id: key, masks }) => {
    const cells = devices.map(device => {
      const c = d.scenes?.[key]?.[device];
      const gates = flag(c?.absoluteGates, key + " absolute gates");
      const changes = count(c.unreportedTierChanges, "unreported tier changes");
      const windows = count(c.windows, "automatic windows", 1);
      const within = count(c.withinBudget, "windows in budget");
      requireData(within <= windows, key + " window totals");
      return { device, c, pass: gates && changes === 0 && within / windows >= 0.99 };
    });
    const rois = masks.map(mask => {
      function spread(arm) {
        const values = cells.map(({ c }) => number(c[arm]?.[mask], key + " " + mask + " median DeltaE"));
        return Math.max(...values) - Math.min(...values);
      }
      return { mask, aura: spread("aura"), three: spread("three") };
    });
    const pass = cells.every(cell => cell.pass) && rois.every(r => r.aura <= r.three);
    return { key, rois, pass, win: pass && rois.every(r => r.three > 0 && r.aura <= 0.75 * r.three) };
  });
  const wins = rows.filter(r => r.win).length;
  return { rows, wins, pass: wins >= 8 && rows.every(r => r.pass) };
}

const outcomes = [
  ["Frame time", frameTime, "scenes", ">=4 at least 10% faster, no regression", m => m.wins],
  ["CPU per frame", cpuTime, "fixtures", "4 strictly faster", m => m.rows.filter(r => r.pass).length],
  ["Download", download, "bytes", "<= comparator full session", m => m.aura],
  ["First useful frame", firstUseful, "profiles", "7 strictly faster", m => m.rows.filter(r => r.pass).length],
  ["Source size", sourceSize, "scenes", "4 at most half the lines and tokens", m => m.rows.filter(r => r.pass).length],
  ["Agent authoring", authoring, "percentage points", ">=15 and authoring floors", m => m.points],
  ["Batteries included", included, "capabilities", "7 without external add-ons", m => m.rows.filter(r => r.pass).length],
  ["Robustness", robustness, "violations", "zero silent no-ops and skipped frames", m => m.noOps + m.skips],
  ["Visual preference", preference, "scenes", ">=8 adjusted preference wins, none below 50%", m => m.wins],
  ["Measured fidelity", fidelity, "scenes", ">=8 fidelity wins, all absolute and resource gates", m => m.wins],
  ["Diagnosis and repair", diagnosis, "fraction", ">=0.85 one-pass repairs and diagnosis gates", m => m.rate],
  ["Predictable cross-device quality", quality, "scenes", ">=8 spread wins, all device and window budgets", m => m.wins]
];

export function evaluateAmbition({ candidate, evidence, parityPassed = false,
  evidenceRoot = resolve(import.meta.dirname, "../../evidence/vs-threejs") } = {}) {
  const unknown = Object.keys(evidence ?? {}).filter(key => !outcomes.some((_, i) => key === "W" + (i + 1)));
  const rows = outcomes.map(([title, evaluate, units, threshold, value], index) => {
    const id = "W" + (index + 1);
    const input = evidence?.[id];
    const base = { id, candidate, comparator: THREE_R187_VERSION, manifestSha256,
      cell: input?.scope ?? "unknown", arm: "aura", runId: input?.runId ?? "unknown", metric: title, units, threshold };
    try {
      requireData(!unknown.length, "outcome IDs: " + unknown.join(", "));
      requireData(input?.data, id + " measurements");
      const { gitSha, three, comparatorSha, scope, devices, samples, failures, interval, artifacts } = input;
      requireData(named(candidate) && named(comparatorSha) && /^[a-f0-9]{40}$/.test(candidate) && gitSha === candidate && three === THREE_R187_VERSION &&
        /^[a-f0-9]{40}$/.test(comparatorSha), id + " candidate/comparator identity");
      requireData(named(scope) && names(devices), id + " scope, devices or artifacts");
      requireData(count(failures, "failures") <= count(samples, "samples", 1), id + " sample counts");
      requireData(Array.isArray(interval) && interval.length === 2 && interval.every(Number.isFinite) &&
        interval[0] <= interval[1], id + " confidence interval");
      verifyArtifacts(evidenceRoot, id, input);
      const ledger = { gitSha, three, comparatorSha, scope, devices, samples, failures, interval, artifacts,
        expiresOn: "Any relevant change to source, comparator, protocol, fixtures or devices" };
      const { pass, ...measured } = evaluate(input.data, devices);
      const detail = pass ? scope : named(input.diagnosis) ? input.diagnosis : "Target missed. Diagnosis required.";
      const result = { ...base, value: value(measured), interval95: interval, artifacts,
        status: pass ? "pass" : "fail", ...(!pass && { reason: detail }) };
      return { id, title, status: pass ? "PASS" : "FAIL", measured, ledger, result, claimAvailable: pass, detail };
    } catch (error) {
      if (!(error instanceof Unmeasured)) throw error;
      const result = { ...base, value: null, artifacts: [], status: "unmeasured", reason: error.message };
      return { id, title, status: "NO-DATA", measured: null, detail: error.message, result, claimAvailable: false };
    }
  });
  const commonComparator = new Set(rows.map(row => row.ledger?.comparatorSha)).size === 1;
  return { rows, preferredEngineClaim: parityPassed === true && commonComparator && rows.every(row => row.claimAvailable) };
}
