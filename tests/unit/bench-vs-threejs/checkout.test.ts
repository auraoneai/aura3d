import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { expect, it } from "vitest";
import { benchmarkCheckoutCommit } from "../../../tools/bench-vs-threejs/harness/checkout.mjs";

it("only attributes a benchmark to the matching clean Git checkout", () => {
  const root = mkdtempSync(join(tmpdir(), "aura3d-benchmark-checkout-"));
  const git = (args: string[], input?: string) => execFileSync("git", args, { cwd: root, encoding: "utf8", input }).trim();
  try {
    git(["init", "-q"]);
    const source = join(root, "engine.ts");
    writeFileSync(source, "committed source");
    git(["add", "engine.ts"]);
    const tree = git(["write-tree"]);
    const author = "Fixture <fixture@example.test> 1700000000 +0000";
    const head = git(["hash-object", "-w", "-t", "commit", "--stdin"], `tree ${tree}\nauthor ${author}\ncommitter ${author}\n\nFixture\n`);
    git(["update-ref", "HEAD", head]);

    expect(benchmarkCheckoutCommit(root, head)).toBe(head);
    expect(() => benchmarkCheckoutCommit(root, "a".repeat(40))).toThrow("marker does not match");
    const results = join(root, "tools/bench-vs-threejs/results");
    const wp7Results = join(root, "evidence/vs-threejs/wp7/run-1");
    const closureResults = join(root, "evidence/vs-threejs", head, "receipts");
    const previousResults = join(root, "evidence/vs-threejs", "f".repeat(40), "receipts");
    mkdirSync(results, { recursive: true });
    mkdirSync(wp7Results, { recursive: true });
    mkdirSync(closureResults, { recursive: true });
    mkdirSync(previousResults, { recursive: true });
    writeFileSync(join(results, "run-1.json"), "{}");
    writeFileSync(join(results, "run-1.md"), "Report");
    writeFileSync(join(results, "run-1.baseline.png"), "");
    writeFileSync(join(wp7Results, "wp7.json"), "{}");
    writeFileSync(join(closureResults, "frame.json"), "{}");
    writeFileSync(join(previousResults, "old-frame.json"), "{}");
    expect(benchmarkCheckoutCommit(root, head)).toBe(head);
    const closureReceipt = `evidence/vs-threejs/${head}/receipts/frame.json`;
    git(["add", closureReceipt]);
    expect(() => benchmarkCheckoutCommit(root, head)).toThrow("clean source checkout");
    git(["restore", "--staged", closureReceipt]);

    writeFileSync(source, "modified engine source");
    expect(() => benchmarkCheckoutCommit(root, head)).toThrow("clean source checkout");
    git(["add", "engine.ts"]);
    expect(() => benchmarkCheckoutCommit(root, head)).toThrow("clean source checkout");
    git(["restore", "--source=HEAD", "--staged", "--worktree", "engine.ts"]);
    writeFileSync(join(root, "new-build-input.ts"), "untracked build input");
    expect(() => benchmarkCheckoutCommit(root, head)).toThrow("clean source checkout");
    rmSync(join(root, "new-build-input.ts"));
    mkdirSync(join(root, "evidence/vs-threejs/candidate"));
    writeFileSync(join(root, "evidence/vs-threejs/candidate/input.json"), "{}");
    expect(() => benchmarkCheckoutCommit(root, head)).toThrow("clean source checkout");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("routes a benchmark line selector to legacy staging and keeps native checks gated", () => {
  const root = mkdtempSync(join(tmpdir(), "aura3d-benchmark-launch-"));
  try {
    const runner = join(root, "tools/remote-acr/run.sh");
    mkdirSync(join(root, "tools/remote-acr"), { recursive: true });
    copyFileSync(new URL("../../../tools/remote-acr/run.sh", import.meta.url), runner);
    writeFileSync(join(root, "rsync"), "#!/bin/sh\nprintf '%s\\n' 'fixture reached staging'\nexit 86\n", { mode: 0o755 });
    const env = {
      PATH: [root, process.env.PATH].join(delimiter),
      TMPDIR: root,
      AZ_WRAPPER: "/nonexistent",
      RUN_ID: "candidate-fixture",
      SPECS: "tests/browser/bench-vs-threejs.spec.ts:42"
    };
    const legacy = spawnSync("bash", [runner], { env, encoding: "utf8" });
    expect(legacy.status).toBe(86);
    expect(legacy.stdout).toContain("fixture reached staging");
    const native = spawnSync("bash", [runner], {
      env: { ...env, SPECS: "tests/browser/native-cross-browser.spec.ts" },
      encoding: "utf8"
    });
    expect(native.status).toBe(2);
    expect(native.stderr).toContain("native acceptance requires a code-complete gate");
    expect(native.stdout).not.toContain("fixture reached staging");

    const soakSelector = "tests/browser/resource-soak-u1.spec.ts:42";
    const soak = spawnSync("bash", [runner], { env: { ...env, SPECS: soakSelector }, encoding: "utf8" });
    expect(soak.status).toBe(2);
    expect(soak.stderr).toContain("native SPECS must contain only exact browser spec paths");
    expect(soak.stdout).not.toContain("fixture reached staging");

    const taskRunner = readFileSync(new URL("../../../tools/remote-acr/task-run.sh", import.meta.url), "utf8");
    const remoteSoak = spawnSync("bash", {
      input: taskRunner.replace("cd /repo\n", ""), // The container sets /repo; this fixture uses its isolated working directory.
      cwd: root,
      env: { PATH: env.PATH, AURA3D_SPECS: soakSelector, AURA3D_RUN_ID: env.RUN_ID },
      encoding: "utf8"
    });
    expect(remoteSoak.status).toBe(2);
    expect(remoteSoak.stderr).toContain("invalid browser project");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
