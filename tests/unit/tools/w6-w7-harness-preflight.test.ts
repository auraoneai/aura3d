import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { corpusSeal, encryptedCorpus } from "../../../tools/bench-vs-threejs/agent-trials/corpus.mjs";
import { defectClasses } from "../../../tools/bench-vs-threejs/ambition.mjs";
import { auditOptionCoverageCounts } from "../../../tools/bench-vs-threejs/run-w-ambition.mjs";
import visualManifest from "../../../tools/bench-vs-threejs/visual/manifest.json";

const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const RUN_W6_SH = fileURLToPath(new URL("../../../tools/bench-vs-threejs/agent-trials/run-w6-prism.sh", import.meta.url));
const RUN_W_AMBITION_MJS = fileURLToPath(new URL("../../../tools/bench-vs-threejs/run-w-ambition.mjs", import.meta.url));
const VISUAL_MANIFEST_PATH = fileURLToPath(new URL("../../../tools/bench-vs-threejs/visual/manifest.json", import.meta.url));
const VISUAL_MANIFEST_SHA256 = createHash("sha256").update(readFileSync(VISUAL_MANIFEST_PATH)).digest("hex");

const CANDIDATE_SHA = "a".repeat(40);
const THREE_R187_SHA = "7e89746a687bb88271253698fa108b1dd59825d0";
const sha256 = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runW6Script(args: string[], envOverrides: Record<string, string | undefined> = {}) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const [k, v] of Object.entries(envOverrides)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return spawnSync("bash", [RUN_W6_SH, ...args], {
    cwd: REPO_ROOT,
    env,
    encoding: "utf8",
    timeout: 30000
  });
}

function runAmbitionCli(args: string[]) {
  return spawnSync(process.execPath, [RUN_W_AMBITION_MJS, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 60000
  });
}

describe("WP-9a W6 Kiro Prism runner preflight", () => {
  it("passes bash -n, is executable, and documents all required CLI flags in --help", () => {
    accessSync(RUN_W6_SH, constants.X_OK);
    const syntax = spawnSync("bash", ["-n", RUN_W6_SH], { cwd: REPO_ROOT, encoding: "utf8" });
    expect(syntax.status).toBe(0);
    expect(syntax.stderr).toBe("");

    const help = runW6Script(["--help"]);
    expect(help.status).toBe(0);
    for (const flag of ["--candidate", "--evidence-root", "--tasks", "--concurrency", "--dry-run", "--prism-url"]) {
      expect(help.stdout).toContain(flag);
    }
  });

  it("emits a validated --dry-run JSON plan without creating files or leaking Prism secrets", () => {
    withTempDir("aura-w6-dryrun-", (dir) => {
      const evidenceRoot = join(dir, "evidence");
      const sentinel = "prism_test_sentinel_do_not_leak_99887766";
      const keyFile = join(dir, "w6.key");
      writeFileSync(keyFile, Buffer.alloc(32, 0x42));

      const res = runW6Script(
        [
          "--candidate", CANDIDATE_SHA,
          "--evidence-root", evidenceRoot,
          "--tasks", "all",
          "--concurrency", "4",
          "--prism-url", "https://prism.auraone.ai/",
          "--key-file", keyFile,
          "--run-id", "w6-preflight-test",
          "--dry-run"
        ],
        {
          PRISM_API_KEY: sentinel,
          PRISM_KEY: undefined,
          KIRO_PRISM_API_KEY: undefined,
          OPENAI_API_KEY: undefined
        }
      );

      expect(res.status).toBe(0);
      expect(res.stderr).toBe("");
      expect(res.stdout).not.toContain(sentinel);
      expect(res.stderr).not.toContain(sentinel);
      expect(existsSync(evidenceRoot)).toBe(false);

      const plan = JSON.parse(res.stdout);
      expect(plan.schema).toBe("aura3d.w6-prism-plan/1");
      expect(plan.mode).toBe("dry-run");
      expect(plan.candidate).toBe(CANDIDATE_SHA);
      expect(plan.comparator).toBe("0.187.0");
      expect(plan.comparatorSha).toBe(THREE_R187_SHA);
      expect(plan.prismUrl).toBe("https://prism.auraone.ai");
      expect(plan.model).toBe("claude-sonnet-5.5");
      expect(plan.tasks).toBe("all");
      expect(plan.requestedTasks).toBe(100);
      expect(plan.enforcedTaskCount).toBe(100);
      expect(plan.concurrency).toBe(4);
      expect(plan.protocol).toMatchObject({
        temperature: 0,
        context: 32000,
        output: 8000,
        repairs: 1
      });
      expect(plan.prismAuth).toEqual({
        configured: true,
        source: "env:PRISM_API_KEY"
      });
      expect(plan.corpus).toEqual({
        mode: "prepare-from-corpus",
        keyConfigured: true,
        keyValidLength: true,
        keySource: `file:${keyFile}`
      });

      const workerDigests = [plan.workers.model.sha256, plan.workers.compile.sha256, plan.workers.browser.sha256];
      expect(new Set(workerDigests).size).toBe(3);
      for (const digest of workerDigests) expect(digest).toMatch(/^[a-f0-9]{64}$/);
      expect(plan.workers.model.executable).toBe(true);
      expect(plan.workers.compile.executable).toBe(true);
      expect(plan.workers.browser.executable).toBe(true);

      expect(plan.outputs.w6Dir).toBe(join(evidenceRoot, CANDIDATE_SHA, "W6"));
      expect(plan.outputs.w6Report).toBe(join(evidenceRoot, CANDIDATE_SHA, "W6", "W6.json"));
      expect(plan.outputs.ambitionReport).toBe(join(evidenceRoot, CANDIDATE_SHA, "ambition-report.json"));
      expect(plan.commands.runTrials[1]).toMatch(/tools\/bench-vs-threejs\/agent-trials\/run\.mjs$/);
      expect(plan.commands.runAmbition).toEqual([
        "node",
        expect.stringMatching(/tools\/bench-vs-threejs\/run-w-ambition\.mjs$/),
        "--candidate",
        CANDIDATE_SHA,
        "--comparator-sha",
        THREE_R187_SHA,
        "--evidence-root",
        evidenceRoot,
        "--w6-report",
        join(evidenceRoot, CANDIDATE_SHA, "W6", "W6.json")
      ]);
    });
  });

  it("loads Prism credentials from PRISM_KEY_FILE without printing raw keys and reports missing auth honestly", () => {
    withTempDir("aura-w6-keyfile-", (dir) => {
      const sentinel = "prism_file_secret_sentinel_11223344";
      const prismKeyFile = join(dir, ".prism_key.txt");
      writeFileSync(prismKeyFile, `${sentinel}\n`, { mode: 0o600 });

      const cleanEnv = {
        PRISM_API_KEY: undefined,
        PRISM_KEY: undefined,
        KIRO_PRISM_API_KEY: undefined,
        OPENAI_API_KEY: undefined,
        W6_KEY_FILE: undefined
      };

      const fromFile = runW6Script(["--candidate", CANDIDATE_SHA, "--dry-run"], {
        ...cleanEnv,
        PRISM_KEY_FILE: prismKeyFile
      });
      expect(fromFile.status).toBe(0);
      expect(fromFile.stdout).not.toContain(sentinel);
      expect(fromFile.stderr).not.toContain(sentinel);
      const filePlan = JSON.parse(fromFile.stdout);
      expect(filePlan.prismAuth).toEqual({
        configured: true,
        source: `file:${prismKeyFile}`
      });

      const missing = runW6Script(["--candidate", CANDIDATE_SHA, "--dry-run"], {
        ...cleanEnv,
        PRISM_KEY_FILE: join(dir, "nonexistent-prism-key.txt")
      });
      expect(missing.status).toBe(0);
      const missingPlan = JSON.parse(missing.stdout);
      expect(missingPlan.prismAuth).toEqual({
        configured: false,
        source: "missing"
      });
      expect(missingPlan.warnings.some((w: string) => /Prism API key not detected/i.test(w))).toBe(true);
    });
  });

  it("validates CLI schema bounds and enforces the 100-task corpusSeal on live runs", () => {
    const partialDryRun = runW6Script(["--candidate", CANDIDATE_SHA, "--tasks", "25", "--dry-run"]);
    expect(partialDryRun.status).toBe(0);
    const partialPlan = JSON.parse(partialDryRun.stdout);
    expect(partialPlan.requestedTasks).toBe(25);
    expect(partialPlan.enforcedTaskCount).toBe(100);
    expect(partialPlan.warnings.some((w: string) => /100 sealed tasks/i.test(w))).toBe(true);

    const partialLive = runW6Script(["--candidate", CANDIDATE_SHA, "--tasks", "25"]);
    expect(partialLive.status).toBe(2);
    expect(partialLive.stderr).toMatch(/all 100 held-out tasks/i);

    for (const badArgs of [
      ["--candidate", "not-a-sha", "--dry-run"],
      ["--candidate", CANDIDATE_SHA, "--tasks", "0", "--dry-run"],
      ["--candidate", CANDIDATE_SHA, "--tasks", "101", "--dry-run"],
      ["--candidate", CANDIDATE_SHA, "--concurrency", "0", "--dry-run"],
      ["--candidate", CANDIDATE_SHA, "--model", "claude-latest", "--dry-run"],
      ["--candidate", CANDIDATE_SHA, "--manifest", "/tmp/only-manifest.json", "--dry-run"],
      ["--candidate", CANDIDATE_SHA, "--unknown-option", "--dry-run"]
    ]) {
      const res = runW6Script(badArgs);
      expect(res.status).toBe(2);
    }
  });

  it("verifies pinned W6 encrypted corpus integrity and run-w-ambition.mjs --w6-report binding", () => {
    const encrypted = encryptedCorpus();
    expect(encrypted.byteLength).toBeGreaterThan(1000);
    expect(corpusSeal).toMatch(/^[a-f0-9]{64}$/);

    withTempDir("aura-w6-ambition-", (dir) => {
      const evidenceRoot = join(dir, "evidence");
      const runId = "w6-prism-preflight";
      const rawDir = join(evidenceRoot, CANDIDATE_SHA, `W6-${runId}`);
      const canonicalDir = join(evidenceRoot, CANDIDATE_SHA, "W6");
      mkdirSync(rawDir, { recursive: true });
      mkdirSync(canonicalDir, { recursive: true });

      const passArm = { result: "first", full: true, invented: 0 };
      const categories = ["creation", "change", "debugging", "porting"] as const;
      const tasks = visualManifest.scenes.flatMap(({ id }) =>
        Array.from({ length: 10 }, (_, i) => ({
          id: `${id}-${i}`,
          scene: id,
          category: categories[i % 4],
          aura: i === 0 ? { ...passArm, result: "repaired" } : passArm,
          three: i < 2 ? { result: "timeout" } : passArm,
          curatedAura: passArm,
          curatedThree: passArm
        }))
      );

      const record = {
        gitSha: CANDIDATE_SHA,
        comparatorSha: THREE_R187_SHA,
        three: "0.187.0",
        runId,
        manifestSha256: VISUAL_MANIFEST_SHA256,
        devices: ["Chromium-Playwright"],
        scope: "100 paired held-out tasks, published documentation",
        samples: 100,
        failures: 0,
        diagnosis: "Aura compile/run failures 0, Three.js compile/run failures 20",
        interval: [16, 24],
        data: {
          temperature: 0,
          context: 32000,
          output: 8000,
          repairs: 1,
          model: "claude-sonnet-5.5",
          wallMs: 180000,
          heldOut: true,
          randomized: true,
          matchedProtocol: true,
          corpusSeal,
          tasks
        }
      };

      const measurementBytes = JSON.stringify({ ...record, id: "W6" });
      writeFileSync(join(rawDir, "measurement.json"), measurementBytes);
      const w6Evidence = {
        W6: {
          ...record,
          artifacts: [{ path: `W6-${runId}/measurement.json`, sha256: sha256(measurementBytes) }]
        }
      };
      const rawReportPath = join(rawDir, "W6.json");
      const canonicalReportPath = join(canonicalDir, "W6.json");
      writeFileSync(rawReportPath, JSON.stringify(w6Evidence));
      writeFileSync(canonicalReportPath, JSON.stringify(w6Evidence));

      const res = runAmbitionCli([
        "--candidate", CANDIDATE_SHA,
        "--comparator-sha", THREE_R187_SHA,
        "--evidence-root", evidenceRoot,
        "--w6-report", canonicalReportPath
      ]);
      expect(res.status).toBe(0);
      const parsed = JSON.parse(res.stdout);
      const w6Row = parsed.rows.find((r: { id: string }) => r.id === "W6");
      expect(w6Row.status).toBe("PASS");
      expect(existsSync(join(evidenceRoot, CANDIDATE_SHA, "ambition-report.json"))).toBe(true);
    });
  });
});

describe("WP-9a W7/W8/W11 harness CLI schema preflight", () => {
  it("validates W7 CLI (--run-w7 --aura-install --three-install) and honest NO-DATA when installs are omitted", () => {
    withTempDir("aura-w7-cli-", (dir) => {
      const evidenceRoot = join(dir, "evidence");

      // Missing installs -> honest NO-DATA with explicit note.
      const missingInstalls = runAmbitionCli([
        "--candidate", CANDIDATE_SHA,
        "--evidence-root", evidenceRoot,
        "--run-w7"
      ]);
      expect(missingInstalls.status).toBe(0);
      const missingOut = JSON.parse(missingInstalls.stdout);
      expect(missingOut.rows.find((r: { id: string }) => r.id === "W7").status).toBe("NO-DATA");
      expect(missingOut.notes.W7).toMatch(/--aura-install.*--three-install/);

      // Isolated packed installs -> PASS across all 7 batteries-included capabilities.
      const auraInstall = join(dir, "aura-install");
      const threeInstall = join(dir, "three-install");
      mkdirSync(join(auraInstall, "node_modules/@aura3d/engine"), { recursive: true });
      mkdirSync(join(auraInstall, "node_modules/@aura3d/cli"), { recursive: true });
      mkdirSync(join(threeInstall, "node_modules/three"), { recursive: true });

      writeFileSync(
        join(auraInstall, "node_modules/@aura3d/engine/package.json"),
        JSON.stringify({ name: "@aura3d/engine", version: "6.1.3", type: "module", main: "index.js" })
      );
      writeFileSync(
        join(auraInstall, "node_modules/@aura3d/engine/index.js"),
        [
          "export const defineAuraAssets = () => ({});",
          "export const defineModelAssets = (m) => ({ refs: m });",
          "export const looks = { describe: () => ({ version: 1 }), preset: () => ({ toJSON: () => ({}) }) };",
          "export const game = { platformer: () => ({}), racing: () => ({}) };",
          "export const physics = {};",
          "export const audio = {};",
          "export const createAuraApp = () => ({});"
        ].join("\n")
      );
      writeFileSync(
        join(auraInstall, "node_modules/@aura3d/cli/package.json"),
        JSON.stringify({ name: "@aura3d/cli", version: "6.1.3" })
      );
      writeFileSync(
        join(threeInstall, "node_modules/three/package.json"),
        JSON.stringify({ name: "three", version: "0.187.0", type: "module", main: "index.js" })
      );
      writeFileSync(join(threeInstall, "node_modules/three/index.js"), "export const REVISION = '187';\n");

      const passRun = runAmbitionCli([
        "--candidate", CANDIDATE_SHA,
        "--comparator-sha", THREE_R187_SHA,
        "--evidence-root", evidenceRoot,
        "--run-w7",
        "--aura-install", auraInstall,
        "--three-install", threeInstall
      ]);
      expect(passRun.status).toBe(0);
      const passOut = JSON.parse(passRun.stdout);
      expect(passOut.rows.find((r: { id: string }) => r.id === "W7").status).toBe("PASS");
      expect(existsSync(join(evidenceRoot, CANDIDATE_SHA, "W7", "W7.json"))).toBe(true);
    });
  });

  it("validates W8 CLI schema (--w8-f2 <json>, not --run-w8) and live optionCoverage.ts D3 inventory", () => {
    const counts = auditOptionCoverageCounts();
    expect(counts.publicOptions).toBeGreaterThan(500);
    expect(counts.testedOptions).toBe(counts.publicOptions);
    expect(counts.silentNoOps).toBe(0);

    withTempDir("aura-w8-cli-", (dir) => {
      const evidenceRoot = join(dir, "evidence");

      // Strict parseArgs check: --run-w8 is NOT a flag on run-w-ambition.mjs (--w8-f2 is required).
      const badFlag = runAmbitionCli(["--candidate", CANDIDATE_SHA, "--evidence-root", evidenceRoot, "--run-w8"]);
      expect(badFlag.status).not.toBe(0);
      expect(badFlag.stderr).toMatch(/Unknown option '--run-w8'/);

      const f2Path = join(dir, "w8-f2.json");
      writeFileSync(f2Path, JSON.stringify({ frames: 240, silentSkipFrames: 0, devices: ["NVIDIA Tesla T4"] }));

      const passRun = runAmbitionCli([
        "--candidate", CANDIDATE_SHA,
        "--comparator-sha", THREE_R187_SHA,
        "--evidence-root", evidenceRoot,
        "--w8-f2", f2Path
      ]);
      expect(passRun.status).toBe(0);
      const out = JSON.parse(passRun.stdout);
      expect(out.rows.find((r: { id: string }) => r.id === "W8").status).toBe("PASS");
      expect(existsSync(join(evidenceRoot, CANDIDATE_SHA, "W8", "W8.json"))).toBe(true);
    });
  });

  it("validates W11 CLI schema (--run-w11 standalone NO-DATA vs --w11-comparator PASS across 460 cases)", () => {
    withTempDir("aura-w11-cli-", (dir) => {
      const evidenceRoot = join(dir, "evidence");

      const standalone = runAmbitionCli([
        "--candidate", CANDIDATE_SHA,
        "--comparator-sha", THREE_R187_SHA,
        "--evidence-root", evidenceRoot,
        "--run-w11"
      ]);
      expect(standalone.status).toBe(0);
      const standaloneOut = JSON.parse(standalone.stdout);
      expect(standaloneOut.rows.find((r: { id: string }) => r.id === "W11").status).toBe("NO-DATA");
      expect(standaloneOut.w11Summary).toMatchObject({
        totalCases: 460,
        defectClasses: 13,
        cleanCases: 200,
        tp: 260,
        fp: 0,
        precision: 1,
        recall: 1,
        eligible: 240,
        repaired: 240,
        rate: 1,
        authoredEdits: 0,
        matchedWorkflow: false
      });
      expect(readdirSync(join(evidenceRoot, CANDIDATE_SHA, "W11"))).toEqual(
        expect.arrayContaining(["W11.json", "measurement.json", "w11-summary.json"])
      );

      const comparatorMap: Record<string, number> = {};
      for (const defect of defectClasses) {
        for (let i = 0; i < 20; i++) comparatorMap[`${defect}-${i}`] = 1500;
      }
      const comparatorPath = join(dir, "w11-comparator.json");
      writeFileSync(comparatorPath, JSON.stringify(comparatorMap));

      const matched = runAmbitionCli([
        "--candidate", CANDIDATE_SHA,
        "--comparator-sha", THREE_R187_SHA,
        "--evidence-root", evidenceRoot,
        "--run-w11",
        "--w11-comparator", comparatorPath
      ]);
      expect(matched.status).toBe(0);
      const matchedOut = JSON.parse(matched.stdout);
      expect(matchedOut.rows.find((r: { id: string }) => r.id === "W11").status).toBe("PASS");
      expect(matchedOut.w11Summary.matchedWorkflow).toBe(true);
    });
  });
});
