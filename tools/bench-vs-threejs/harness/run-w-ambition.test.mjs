import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { defectClasses, evaluateAmbition } from "../ambition.mjs";
import {
  auditOptionCoverageCounts,
  collectW1,
  collectW2,
  collectW3,
  collectW4,
  collectW8,
  collectW9,
  collectW12,
  runAmbitionSuite,
  runW7Batteries,
  runW11Diagnosis
} from "../run-w-ambition.mjs";
import { SCENES } from "./tally.mjs";
import manifest from "../visual/manifest.json" with { type: "json" };

const candidate = "a".repeat(40);
const comparatorSha = "7e89746a687bb88271253698fa108b1dd59825d0";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

test("auditOptionCoverageCounts parses optionCoverage.ts AST with zero silent no-ops", () => {
  const counts = auditOptionCoverageCounts();
  assert.ok(counts.publicOptions > 500, `expected >500 options, got ${counts.publicOptions}`);
  assert.equal(counts.publicOptions, counts.testedOptions);
  assert.equal(counts.silentNoOps, 0);
});

test("runW11Diagnosis executes all 460 deterministic cases (13 defects x 20 + 200 clean) and enforces honest comparator timing", async () => {
  const evidenceRoot = mkdtempSync(join(tmpdir(), "aura-w11-test-"));
  try {
    // 1. Standalone Aura run without comparator timings -> 100% precision/recall/repair, NO-DATA in ambition.mjs (never fabricates threeMs).
    const standalone = await runW11Diagnosis({ candidate, comparatorSha, evidenceRoot });
    assert.equal(standalone.summary.totalCases, 460);
    assert.equal(standalone.summary.defectClasses, 13);
    assert.equal(standalone.summary.cleanCases, 200);
    assert.equal(standalone.summary.tp, 260);
    assert.equal(standalone.summary.fp, 0);
    assert.equal(standalone.summary.precision, 1);
    assert.equal(standalone.summary.recall, 1);
    assert.equal(standalone.summary.eligible, 240);
    assert.equal(standalone.summary.repaired, 240);
    assert.equal(standalone.summary.rate, 1);
    assert.equal(standalone.summary.authoredEdits, 0);
    assert.equal(standalone.summary.matchedWorkflow, false);

    const noDataEval = evaluateAmbition({ candidate, evidenceRoot, evidence: { W11: standalone.entry } }).rows.find((r) => r.id === "W11");
    assert.equal(noDataEval.status, "NO-DATA");

    // 2. With real matched comparator timings -> PASS in ambition.mjs!
    const comparatorMap = {};
    for (const key of defectClasses) {
      for (let i = 0; i < 20; i++) comparatorMap[`${key}-${i}`] = 1500;
    }
    const compPath = join(evidenceRoot, "w11-comparator.json");
    writeFileSync(compPath, JSON.stringify(comparatorMap));
    const matched = await runW11Diagnosis({ candidate, comparatorSha, evidenceRoot, comparatorTimingsPath: compPath });
    const passEval = evaluateAmbition({ candidate, evidenceRoot, evidence: { W11: matched.entry } }).rows.find((r) => r.id === "W11");
    assert.equal(passEval.status, "PASS");
    assert.equal(passEval.measured.precision, 1);
    assert.equal(passEval.measured.recall, 1);
    assert.equal(passEval.measured.rate, 1);
    assert.equal(passEval.measured.authoredEdits, 0);
  } finally {
    rmSync(evidenceRoot, { recursive: true, force: true });
  }
});

test("W1, W2, W3, W4, W7, W8, W9, W12 collectors bind valid artifacts accepted by evaluateAmbition", () => {
  const dir = mkdtempSync(join(tmpdir(), "aura-w-all-"));
  try {
    const evidenceRoot = join(dir, "evidence");
    mkdirSync(join(evidenceRoot, candidate), { recursive: true });

    // W1
    const gpuResultsPath = join(dir, "gpu-results.json");
    writeFileSync(gpuResultsPath, JSON.stringify({
      renderer: "NVIDIA Tesla T4",
      scenes: Object.fromEntries(SCENES.map((s) => [s, {
        results: {
          "aura-auto": { failed: false, totalMs: { samples: Array(60).fill(8.5) } },
          "three-msaa": { failed: false, totalMs: { samples: Array(60).fill(10.0) } }
        }
      }]))
    }));
    const w1 = collectW1({ candidate, comparatorSha, evidenceRoot, gpuResultsPath });

    // W2
    const w2Path = join(dir, "w2.json");
    writeFileSync(w2Path, JSON.stringify({
      devices: ["Apple M4 Max"],
      fixtures: Object.fromEntries(["static", "moving", "skinned", "instanced"].map((k) => [k, {
        matchedWork: true, aura: [0.3, 0.3, 0.31], three: [0.55, 0.54, 0.56]
      }]))
    }));
    const w2 = collectW2({ candidate, comparatorSha, evidenceRoot, inputPath: w2Path });

    // W3 (r187-esbuild build.json format)
    const buildJsonPath = join(dir, "build.json");
    writeFileSync(buildJsonPath, JSON.stringify({
      schema: "aura3d.r187-esbuild-source/2",
      source: { commit: candidate },
      comparator: "0.187.0",
      compression: "gzip-9",
      esbuild: "0.25.11",
      node: process.version,
      builds: {
        cube: { outputs: [{ file: "dist/cube.js", gzipBytes: 120000 }] },
        "control-cube": { outputs: [{ file: "dist/control-cube.js", gzipBytes: 145000 }] }
      }
    }));
    const w3 = collectW3({ candidate, comparatorSha, evidenceRoot, buildJsonPath });

    // W4
    const w4Path = join(dir, "w4.json");
    writeFileSync(w4Path, JSON.stringify({
      devices: ["NVIDIA Tesla T4"],
      profiles: Object.fromEntries(["cube", "pbr", "gltf", "hdr", "post", "physics", "compute"].map((p) => [p, {
        aura: [210, 215, 205, 212, 208], three: [280, 290, 275, 285, 288]
      }]))
    }));
    const w4 = collectW4({ candidate, comparatorSha, evidenceRoot, inputPath: w4Path });

    // W7 (stub packed installs)
    const auraInstall = join(dir, "aura-pkg");
    const threeInstall = join(dir, "three-pkg");
    mkdirSync(join(auraInstall, "node_modules/@aura3d/engine"), { recursive: true });
    mkdirSync(join(auraInstall, "node_modules/@aura3d/cli"), { recursive: true });
    mkdirSync(join(threeInstall, "node_modules/three"), { recursive: true });
    writeFileSync(join(auraInstall, "node_modules/@aura3d/engine/package.json"), JSON.stringify({ name: "@aura3d/engine", version: "6.0.0", type: "module", main: "index.js" }));
    writeFileSync(join(auraInstall, "node_modules/@aura3d/engine/index.js"), `
      export const defineAuraAssets = () => ({});
      export const defineModelAssets = (m) => ({ refs: m });
      export const looks = { describe: () => ({ version: 1 }), preset: () => ({ toJSON: () => ({}) }) };
      export const game = { platformer: () => ({}), racing: () => ({}) };
      export const physics = {};
      export const audio = {};
      export const createAuraApp = () => ({});
    `);
    writeFileSync(join(auraInstall, "node_modules/@aura3d/cli/package.json"), JSON.stringify({ name: "@aura3d/cli", version: "6.0.0" }));
    writeFileSync(join(threeInstall, "node_modules/three/package.json"), JSON.stringify({ name: "three", version: "0.187.0", type: "module", main: "index.js" }));
    writeFileSync(join(threeInstall, "node_modules/three/index.js"), "export const REVISION = '187';\n");
    const w7 = runW7Batteries({ candidate, comparatorSha, evidenceRoot, auraInstallRoot: auraInstall, threeInstallRoot: threeInstall });

    // W8
    const w8Path = join(dir, "w8-f2.json");
    writeFileSync(w8Path, JSON.stringify({ frames: 240, silentSkipFrames: 0, devices: ["NVIDIA Tesla T4"] }));
    const w8 = collectW8({ candidate, comparatorSha, evidenceRoot, f2Path: w8Path });

    // W9 (external human survey)
    const w9Path = join(dir, "w9-survey.json");
    writeFileSync(w9Path, JSON.stringify({
      blinded: true, randomized: true, equalBudgets: true, defaults: true, stillsAndClips: true,
      exclusions: "exclusions.json",
      votes: Object.fromEntries(manifest.scenes.map((s) => [s.id, Array.from({ length: 100 }, (_, i) => ({
        participant: `p-${i}`, choice: i < 75 ? "aura" : "tie"
      }))]))
    }));
    const w9 = collectW9({ candidate, comparatorSha, evidenceRoot, surveyPath: w9Path });

    // W12
    const w12Path = join(dir, "w12.json");
    writeFileSync(w12Path, JSON.stringify({
      devices: ["Apple M4 Max", "NVIDIA Tesla T4"],
      physical: true, locked: true, thermalAndResize: true, afterWarmup: true,
      scenes: Object.fromEntries(manifest.scenes.map(({ id, masks }) => [id, {
        "Apple M4 Max": {
          absoluteGates: true, unreportedTierChanges: 0, windows: 100, withinBudget: 100,
          aura: Object.fromEntries(masks.map((m) => [m, 0.2])),
          three: Object.fromEntries(masks.map((m) => [m, 0.2]))
        },
        "NVIDIA Tesla T4": {
          absoluteGates: true, unreportedTierChanges: 0, windows: 100, withinBudget: 99,
          aura: Object.fromEntries(masks.map((m) => [m, 0.5])),
          three: Object.fromEntries(masks.map((m) => [m, 1.2]))
        }
      }]))
    }));
    const w12 = collectW12({ candidate, comparatorSha, evidenceRoot, inputPath: w12Path });

    const evaluated = evaluateAmbition({
      candidate,
      evidenceRoot,
      evidence: { W1: w1.entry, W2: w2.entry, W3: w3.entry, W4: w4.entry, W7: w7.entry, W8: w8.entry, W9: w9.entry, W12: w12.entry }
    });
    for (const id of ["W1", "W2", "W3", "W4", "W7", "W8", "W9", "W12"]) {
      const row = evaluated.rows.find((r) => r.id === id);
      assert.equal(row.status, "PASS", `${id} failed: ${row.detail}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("runAmbitionSuite writes ambition-report.json and keeps W9 honestly NO-DATA without an external human survey", async () => {
  const evidenceRoot = mkdtempSync(join(tmpdir(), "aura-suite-"));
  try {
    const { report, reportPath } = await runAmbitionSuite({
      candidate,
      comparatorSha,
      evidenceRoot,
      runW11: true
    });
    assert.ok(existsSync(reportPath));
    assert.equal(report.preferredEngineClaim, false);
    assert.equal(report.rows.find((r) => r.id === "W9").status, "NO-DATA");
    assert.match(report.notes.W9, /human survey/i);
    assert.equal(report.w11Summary.tp, 260);
    assert.equal(report.w11Summary.fp, 0);
    assert.equal(report.w11Summary.rate, 1);
    const persisted = JSON.parse(readFileSync(reportPath, "utf8"));
    assert.equal(persisted.manifestSha256, sha256(readFileSync(new URL("../visual/manifest.json", import.meta.url))));
  } finally {
    rmSync(evidenceRoot, { recursive: true, force: true });
  }
});
