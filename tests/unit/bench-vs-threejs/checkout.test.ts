import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
    mkdirSync(results, { recursive: true });
    mkdirSync(wp7Results, { recursive: true });
    writeFileSync(join(results, "run-1.json"), "{}");
    writeFileSync(join(results, "run-1.md"), "Report");
    writeFileSync(join(results, "run-1.baseline.png"), "");
    writeFileSync(join(wp7Results, "wp7.json"), "{}");
    expect(benchmarkCheckoutCommit(root, head)).toBe(head);
    git(["add", "tools/bench-vs-threejs/results/run-1.json"]);
    expect(() => benchmarkCheckoutCommit(root, head)).toThrow("clean source checkout");
    git(["restore", "--staged", "tools/bench-vs-threejs/results/run-1.json"]);

    writeFileSync(source, "modified engine source");
    expect(() => benchmarkCheckoutCommit(root, head)).toThrow("clean source checkout");
    git(["add", "engine.ts"]);
    expect(() => benchmarkCheckoutCommit(root, head)).toThrow("clean source checkout");
    git(["restore", "--source=HEAD", "--staged", "--worktree", "engine.ts"]);
    writeFileSync(join(root, "new-build-input.ts"), "untracked build input");
    expect(() => benchmarkCheckoutCommit(root, head)).toThrow("clean source checkout");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
