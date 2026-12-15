// Remote worker only. node run.mjs manifest.json expectedSha256 evidenceRoot modelExe compileExe browserExe
// Supply the seal independently, before recipe tuning. Keep the evidence root private.
// Trusted executables each receive one JSON request on stdin and return one JSON
// receipt on stdout, echoing requestSha256 (hash of exact stdin) and diagnostics.
// They must isolate model/consumer sandboxes from this controller and each other.
// The compiler publishes a content-addressed bundle to the browser worker.
// A worker outage or malformed receipt aborts publication. Consumer failures
// are reported inside successful receipts so they stay in the denominator.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { assertCorpus, corpusSeal } from "./corpus.mjs";
import { evaluateAmbition } from "../ambition.mjs";
import { THREE_R187_VERSION } from "../shared/arms.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const visual = readFileSync(new URL("../visual/manifest.json", import.meta.url));
const fixture = JSON.parse(visual);
const categories = ["creation", "change", "debugging", "porting"];
const arms = ["aura", "three", "curatedAura", "curatedThree"];
const protocol = { temperature: 0, context: 32000, output: 8000, repairs: 1 };
const named = s => typeof s === "string" && s.trim().length > 0;
const sha = s => typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const positive = n => Number.isSafeInteger(n) && n > 0;
const validSeed = n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff;

export function openManifest(bytes, seal) {
  assert.equal(hash(bytes), seal, "held-out manifest seal mismatch");
  const m = JSON.parse(bytes);
  assert.equal(m.schema, "aura3d.w6/1");
  assert.equal(m.manifestSha256, hash(visual));
  assert.equal(m.three, THREE_R187_VERSION);
  for (const id of [m.gitSha, m.comparatorSha]) assert.match(id, /^[a-f0-9]{40}$/);
  assert.match(m.runId, /^[a-zA-Z0-9_-]{1,80}$/);
  assert(named(m.model) && !/latest/i.test(m.model) && named(m.device), "pin model build and device");
  assert(positive(m.wallMs) && m.wallMs <= 2147483647 && validSeed(m.orderSeed));
  assert.equal(m.heldOut, true);
  assert.equal(m.usedForTuning, false);
  assert(Array.isArray(m.excludedPromptHashes) && m.excludedPromptHashes.length &&
    m.excludedPromptHashes.every(sha), "supply normalized solved and tuning prompt hashes");
  const seen = new Set(m.excludedPromptHashes);
  assert(Array.isArray(m.tasks) && m.tasks.length === 100);
  assert.equal(new Set(m.tasks.map(t => t.id)).size, 100);
  for (const t of m.tasks) {
    assert(named(t.id) && named(t.prompt) && validSeed(t.seed) && categories.includes(t.category));
    const key = hash(t.prompt.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase());
    assert(!seen.has(key), "duplicate or exposed prompt");
    seen.add(key);
  }
  for (const { id } of fixture.scenes) {
    const group = m.tasks.filter(t => t.scene === id);
    assert(group.length === 10 && categories.every(c => group.some(t => t.category === c)), id + " stratification");
  }
  for (const arm of arms) {
    const doc = m.docs[arm];
    assert(named(doc.text) && positive(doc.tokens) && doc.tokens < protocol.context);
    assert.equal(doc.engine, arm.toLowerCase().endsWith("aura") ? "aura" : "three");
    assert.equal(doc.published, true);
    assert.equal(doc.curated, arm.startsWith("curated"));
    assert.match(doc.url, /^https:\/\//);
  }
  assert.equal(m.docs.curatedAura.tokens, m.docs.curatedThree.tokens, "curated documentation budget");
  return m;
}

export function order(seed, id) {
  const bit = parseInt(hash(JSON.stringify([seed, id])).slice(0, 2), 16);
  return [arms.slice(0, 2), arms.slice(2)].flatMap((pair, i) => bit & (1 << i) ? pair.reverse() : pair);
}

function invoke(exe, request, timeout) {
  const input = JSON.stringify(request);
  const out = spawnSync(exe, [], { input, timeout, killSignal: "SIGKILL", maxBuffer: 32 << 20 });
  if (out.error?.code === "ETIMEDOUT") return null;
  if (out.error) throw out.error;
  assert.equal(out.status, 0, "worker exited abnormally");
  return JSON.parse(out.stdout);
}

const checks = ["images", "behavior", "accessibility", "warnings", "performance"];
export function trial(m, task, arm, call, save) {
  const doc = m.docs[arm];
  const base = {
    runId: m.runId, taskId: task.id, scene: task.scene, engine: doc.engine,
    revision: doc.engine === "aura" ? m.gitSha : m.comparatorSha,
    curated: doc.curated, manifest: fixture, seed: task.seed
  };
  const deadline = performance.now() + m.wallMs;
  let previous;
  for (let attempt = 0; attempt <= protocol.repairs; attempt++) {
    const request = (stage, fields) => {
      const remaining = Math.floor(deadline - performance.now());
      if (remaining <= 0) {
        save({ stage, attempt, timeout: true });
        return null;
      }
      const payload = { ...base, stage, attempt, ...fields };
      const requestSha256 = hash(JSON.stringify(payload));
      const report = call(stage, payload, remaining);
      const timeout = report === null || performance.now() > deadline;
      save({ stage, attempt, requestSha256, report, timeout });
      if (report === null) return null;
      assert.equal(report.requestSha256, requestSha256, "unbound " + stage + " receipt");
      assert.equal(typeof report.diagnostics, "string");
      return timeout ? null : report;
    };
    const generated = request("model", { ...protocol, model: m.model, reset: true,
      prompt: task.prompt, documentation: doc.text, previous });
    if (!generated) return { result: "timeout" };
    assert.equal(generated.model, m.model);
    assert.equal(generated.reset, true);
    assert.equal(generated.documentationTokens, doc.tokens);
    assert(positive(generated.inputTokens) && generated.inputTokens >= doc.tokens &&
      generated.inputTokens <= protocol.context && Number.isSafeInteger(generated.outputTokens) &&
      generated.outputTokens >= 0 && generated.outputTokens <= protocol.output);
    assert.equal(typeof generated.source, "string");
    const source = generated.source;
    const sourceSha256 = hash(source);
    const compile = request("compile", { source, sourceSha256, cleanConsumer: true });
    if (!compile) return { result: "timeout" };
    assert.equal(compile.sourceSha256, sourceSha256);
    assert.equal(compile.cleanConsumer, true);
    assert(Number.isSafeInteger(compile.exitCode) && compile.exitCode >= 0);
    previous = { source, diagnostics: compile.diagnostics };
    if (compile.exitCode !== 0) {
      assert(named(compile.diagnostics));
      continue;
    }
    assert(named(source) && sha(compile.bundleSha256));
    assert(Array.isArray(compile.inventedApis) && compile.inventedApis.every(named));
    const browser = request("browser", { prompt: task.prompt, sourceSha256, bundleSha256: compile.bundleSha256, device: m.device });
    if (!browser) return { result: "timeout" };
    assert.equal(browser.bundleSha256, compile.bundleSha256);
    assert.equal(browser.device, m.device);
    assert(named(browser.browserVersion) && named(browser.trace));
    assert.equal(typeof browser.ran, "boolean");
    if (!browser.ran) {
      assert(named(browser.diagnostics));
      previous.diagnostics = browser.diagnostics;
      continue;
    }
    assert.equal(browser.replayed, true);
    for (const name of checks) {
      assert.equal(typeof browser.checks[name].pass, "boolean");
      assert(named(browser.checks[name].evidence), "missing browser evidence for " + name);
    }
    // Freeze the first runnable answer even when a quality assertion fails.
    return { result: attempt ? "repaired" : "first", invented: compile.inventedApis.length,
      full: checks.every(name => browser.checks[name].pass) };
  }
  return { result: "failed" };
}

const success = arm => Number(["first", "repaired"].includes(arm.result));
// Stratified paired percentile bootstrap. Each sampled task contributes
// -1, 0 or +1 percentage points to the 100-task difference.
export function interval(tasks, seed) {
  const groups = fixture.scenes.map(({ id }) => tasks.filter(t => t.scene === id)
    .map(t => success(t.aura) - success(t.three)));
  const estimates = Array.from({ length: 10000 }, () => {
    let delta = 0;
    for (const group of groups) {
      for (let i = 0; i < group.length; i++) {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        delta += group[Math.floor(seed / 4294967296 * group.length)];
      }
    }
    return delta;
  }).sort((a, b) => a - b);
  return [estimates[249], estimates[9749]];
}

export function run(file, seal, evidenceRoot, ...workers) {
  const bytes = readFileSync(file);
  const m = openManifest(bytes, seal);
  assertCorpus(m.tasks);
  const paths = workers.map(p => realpathSync(p));
  assert(paths.length === 3 && new Set(paths).size === 3, "supply independent model, compile and browser workers");
  const executables = Object.fromEntries(["model", "compile", "browser"].map((key, i) => [key, paths[i]]));
  for (const path of paths) accessSync(path, constants.X_OK);
  const workerHashes = () => Object.fromEntries(Object.entries(executables)
    .map(([role, path]) => [role, hash(readFileSync(path))]));
  const workersSha256 = workerHashes();
  assert.equal(new Set(Object.values(workersSha256)).size, 3, "duplicate worker implementation");
  mkdirSync(evidenceRoot, { recursive: true });
  const root = realpathSync(evidenceRoot);
  const dir = resolve(root, m.gitSha);
  mkdirSync(dir, { recursive: true });
  assert.equal(realpathSync(dir), dir);
  const prefix = "W6-" + m.runId;
  const out = resolve(dir, prefix);
  mkdirSync(out, { mode: 0o700 });
  function write(name, data) {
    writeFileSync(resolve(out, name), data, { flag: "wx", mode: 0o600 });
    return { path: prefix + "/" + name, sha256: hash(data) };
  }
  const artifacts = [write("held-out.json", bytes)];
  const tasks = m.tasks.map((task, i) => {
    const { id, scene, category } = task;
    const row = { id, scene, category, order: order(m.orderSeed, id) };
    for (const arm of row.order) {
      row[arm] = trial(m, task, arm,
        (stage, request, timeout) => invoke(executables[stage], request, timeout),
        receipt => artifacts.push(write([i, arm, receipt.attempt, receipt.stage].join("-") + ".json", JSON.stringify(receipt))));
    }
    return row;
  });
  assert.deepEqual(workerHashes(), workersSha256, "worker changed during evaluation");
  const count = predicate => tasks.filter(t => predicate(t.aura)).length;
  const failures = count(t => !success(t));
  const diagnosis = [
    "Aura compile/run failures " + failures,
    "including timeouts " + count(t => t.result === "timeout"),
    "runnable answers missing quality checks " + count(t => t.full === false),
    "answers with invented APIs " + count(t => t.invented > 0),
    "Three.js compile/run failures " + tasks.filter(t => !success(t.three)).length
  ].join(", ");
  const record = {
    gitSha: m.gitSha, comparatorSha: m.comparatorSha, three: m.three, runId: m.runId,
    manifestSha256: m.manifestSha256, devices: [m.device], scope: "100 paired held-out tasks, published documentation",
    samples: tasks.length, failures, diagnosis, interval: interval(tasks, m.orderSeed),
    data: { ...protocol, model: m.model, wallMs: m.wallMs, heldOut: true, randomized: true,
      matchedProtocol: true, seal, corpusSeal, workersSha256, tasks }
  };
  artifacts.unshift(write("measurement.json", JSON.stringify({ ...record, id: "W6" })));
  const evidence = { W6: { ...record, artifacts } };
  const result = evaluateAmbition({ candidate: m.gitSha, evidenceRoot: root, evidence }).rows.find(r => r.id === "W6");
  assert.notEqual(result.status, "NO-DATA", result.detail);
  write("W6.json", JSON.stringify(evidence));
  return { path: resolve(out, "W6.json"), status: result.status, measured: result.measured, interval: record.interval };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = run(...process.argv.slice(2));
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== "PASS") process.exitCode = 1;
}
