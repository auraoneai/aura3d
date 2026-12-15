// Isolated protocol fixtures only. No model, browser, ledger or evidence writes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encryptedCorpus, readCorpus } from "./corpus.mjs";
import { prepare } from "./prepare.mjs";
import { interval, openManifest, order, run, trial } from "./run.mjs";

const hash = s => createHash("sha256").update(s).digest("hex");
const visual = readFileSync(new URL("../visual/manifest.json", import.meta.url));
const modes = ["creation", "change", "debugging", "porting"];
function fixture() {
  const docs = {};
  for (const engine of ["aura", "three"]) {
    for (const curated of [false, true]) {
      const key = curated ? "curated" + engine[0].toUpperCase() + engine.slice(1) : engine;
      docs[key] = { engine, curated, tokens: 2, text: key, published: true, url: "https://example.invalid/" + key };
    }
  }
  return {
    schema: "aura3d.w6/1", heldOut: true, usedForTuning: false, excludedPromptHashes: [hash("solved")],
    three: "0.187.0", gitSha: "a".repeat(40), comparatorSha: "b".repeat(40), manifestSha256: hash(visual),
    model: "unit-test-only", device: "test", runId: "test", orderSeed: 1414, wallMs: 5000, docs,
    tasks: JSON.parse(visual).scenes.flatMap(({ id }) => Array.from({ length: 10 }, (_, i) => ({
      id: id + i, scene: id, prompt: "unit " + id + i, seed: i, category: modes[i % 4]
    })))
  };
}
function open(m) {
  const text = JSON.stringify(m);
  return openManifest(text, hash(text));
}

test("seal, exposure, denominator, categories and sensitivity budgets are enforced before dispatch", () => {
  const m = fixture();
  assert.deepEqual(open(m), m);
  assert.throws(() => openManifest(JSON.stringify(m), hash("other")), /seal mismatch/);
  for (const change of [
    x => x.tasks.pop(), x => x.tasks[1].id = x.tasks[0].id,
    x => x.tasks[3].prompt = "  SoLved ", x => x.tasks[5].prompt = x.tasks[1].prompt,
    x => x.tasks.forEach(t => t.category = "creation"), x => x.tasks[0].scene = "B02",
    x => x.docs.curatedAura.tokens++, x => x.docs.three.engine = "aura", x => x.usedForTuning = true
  ]) {
    const copy = structuredClone(m);
    change(copy);
    assert.throws(() => open(copy));
  }
});

test("order is reproducible with both arms first across scenes", () => {
  const m = fixture();
  const orders = m.tasks.map(t => order(m.orderSeed, t.id));
  assert.deepEqual(orders, m.tasks.map(t => order(m.orderSeed, t.id)));
  assert.equal(new Set(orders.map(o => o.join())).size, 4);
  for (const row of orders) assert.deepEqual([...row].sort(), Object.keys(m.docs).sort());
});

function exercise(mutate = () => {}) {
  const m = fixture();
  const requests = [], receipts = [];
  const result = trial(m, m.tasks[0], "curatedThree", (stage, request, remaining) => {
    assert(remaining > 0 && remaining <= m.wallMs);
    requests.push(request);
    const report = { requestSha256: hash(JSON.stringify(request)), diagnostics: "", ...{
      model: { model: m.model, reset: true, documentationTokens: 2, inputTokens: 200, outputTokens: 20, source: "unit" },
      compile: { sourceSha256: hash("unit"), exitCode: 0, cleanConsumer: true, inventedApis: [], bundleSha256: hash("test") },
      browser: { device: m.device, bundleSha256: hash("test"), browserVersion: "test", trace: "test", ran: true,
        replayed: true, checks: Object.fromEntries(["images", "behavior", "accessibility", "warnings", "performance"]
          .map(key => [key, { pass: true, evidence: "test" }])) }
    }[stage] };
    if (mutate(stage, report, request.attempt) === null) return null;
    return report;
  }, receipt => receipts.push(receipt));
  return { result, requests, receipts };
}

test("compile diagnostics and source feed exactly one fresh repair with arm-only docs", () => {
  const { result, requests, receipts } = exercise((stage, r, i) => {
    if (stage === "compile" && !i) Object.assign(r, { exitCode: 1, diagnostics: "compile failure" });
  });
  assert.deepEqual(result, { result: "repaired", full: true, invented: 0 });
  assert.deepEqual(requests.map(r => r.stage), ["model", "compile", "model", "compile", "browser"]);
  assert.deepEqual(requests[2].previous, { source: "unit", diagnostics: "compile failure" });
  assert.equal(receipts.length, 5);
  for (const r of requests.filter(r => r.stage === "model")) {
    assert.equal(r.documentation, "curatedThree");
    assert.deepEqual([r.reset, r.temperature, r.context, r.output, r.seed], [true, 0, 32000, 8000, 0]);
  }
});

test("runtime failure, timeout and quality failure are separate outcomes", () => {
  const failed = exercise((stage, r) => {
    if (stage === "browser") Object.assign(r, { ran: false, diagnostics: "runtime failure" });
  });
  assert.equal(failed.result.result, "failed");
  assert.equal(failed.requests.length, 6);
  for (const role of ["model", "compile", "browser"]) {
    assert.equal(exercise(stage => stage === role ? null : undefined).result.result, "timeout");
  }
  const quality = exercise((stage, r) => {
    if (stage === "browser") r.checks.accessibility.pass = false;
    if (stage === "compile") r.inventedApis.push("example");
  });
  assert.deepEqual(quality.result, { result: "first", full: false, invented: 1 });
  assert.equal(quality.requests.length, 3);
});

test("stale, incomplete and over-budget reports cannot be scored", () => {
  for (const [role, patch] of [
    ["browser", { bundleSha256: hash("wrong") }], ["browser", { replayed: false }],
    ["browser", { checks: {} }], ["browser", { requestSha256: hash("wrong") }],
    ["compile", { cleanConsumer: false }], ["compile", { sourceSha256: hash("wrong") }],
    ["model", { outputTokens: 8001 }], ["model", { reset: false }], ["model", { model: "changed" }]
  ]) assert.throws(() => exercise((stage, r) => { if (stage === role) Object.assign(r, patch); }));
});

test("paired interval includes timeouts and counts repaired success", () => {
  const rows = fixture().tasks.map(t => ({ ...t, aura: { result: "timeout" }, three: { result: "repaired" } }));
  assert.deepEqual(interval(rows, 123), [-100, -100]);
});

test("encrypted fixture is pinned and an incorrect key cannot open it", () => {
  encryptedCorpus();
  assert.throws(() => readCorpus(Buffer.alloc(31)), /32-byte/);
  assert.throws(() => readCorpus(Buffer.alloc(32)), /authenticate|bad decrypt/);
});

test("a separately resealed substitute corpus fails before worker lookup", t => {
  const dir = mkdtempSync(join(tmpdir(), "w6-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "manifest.json");
  const bytes = JSON.stringify(fixture());
  writeFileSync(file, bytes);
  assert.throws(() => run(file, hash(bytes), dir, "missing"), /task corpus mismatch/);
});

// Exercise the private fixture only on the controller. No evidence is produced.
test("the controller prepares the exact balanced corpus and rejects tuning overlap", {
  skip: !process.env.W6_KEY_FILE && "requires private W6_KEY_FILE"
}, t => {
  const key = readFileSync(process.env.W6_KEY_FILE);
  const dir = mkdtempSync(join(tmpdir(), "w6-controller-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "manifest.json");
  const settings = fixture();
  for (const k of ["schema", "three", "manifestSha256", "tasks"]) delete settings[k];
  const seal = prepare(settings, key, file);
  assert.equal(statSync(file).mode & 0o077, 0);
  const { tasks } = openManifest(readFileSync(file), seal);
  assert.equal(tasks.length, 100);
  assert.throws(() => prepare(settings, key, file), /EEXIST/);
  const exposed = tasks[63].prompt.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  settings.excludedPromptHashes.push(hash(exposed));
  assert.throws(() => prepare(settings, key, join(dir, "leaked.json")), /exposed prompt/);
});
