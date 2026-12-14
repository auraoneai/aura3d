// Run from a full checkout with the origin/parity and origin/wip tracking refs.
import { strict as assert } from "node:assert";
import { test } from "node:test";
import { integration } from "./integration.mjs";

const audit = "751be33c7a312de653df509ef78331d72a65b850";
const candidate = "7d75537a53b2f4cdd56de951509dfb51b227c7dc";

test("the WP01 inventory reproduces with a pinned main and candidate", () => {
  const report = integration({ main: audit, candidate });
  assert.deepEqual(report.problems, []);
  assert.equal(report.candidate, candidate);
  assert.deepEqual(report.auditToMain, []);
  assert.ok(report.mainToCandidate.includes("Aura3DPRD-6.1.md"));
  assert.deepEqual(report, integration({ main: audit, candidate }));
  const integrated = report.branches.filter(b => b.disposition === "already integrated");
  assert.equal(integrated.length, 18);
  for (const b of integrated) {
    assert.equal(b.tip, b.base);
    assert.deepEqual(b.patches, []);
  }
  const superseded = report.branches.filter(b => b.disposition === "superseded");
  assert.equal(superseded.length, 10);
  for (const b of superseded) {
    assert.deepEqual(b.patches, ["+ " + b.tip]);
    assert.equal(b.tip, b.historicalDecision.tip);
    assert.ok(b.adopted.length);
    assert.ok(b.paths.length);
  }
  const branch = name => superseded.find(b => b.ref === "origin/wip/parity-" + name);
  assert.deepEqual(branch("s07b-addons").differsAtCandidate, []);
  assert.equal(branch("s05-loading").differsAtCandidate.length, 3);
  assert.deepEqual(branch("s12-webgpu").adopted, ["ac15d75600f787551f756dfbe83106f090cf29ab"]);
  assert.equal(report.regressionStatus, "unverified");
  assert.equal(new Set(report.changes.map(c => c.revision)).size, report.changes.length);
  for (const change of report.changes) {
    assert.match(change.rollback, /^[a-f0-9]{40}$/);
    assert.notEqual(change.revision, change.rollback);
    assert.ok(change.regressions.length);
    assert.deepEqual(change.missing, []);
    for (const file of [...change.sources, ...change.regressions]) {
      assert.equal(change.snapshots.candidate[file], change.snapshots.audit[file]);
    }
  }
});

test("refuse a candidate that predates main or a main that predates the audit", () => {
  assert.throws(() => integration({ main: candidate, candidate: audit }), /not an ancestor/);
  assert.throws(() => integration({ main: audit + "^", candidate }), /not an ancestor/);
});
