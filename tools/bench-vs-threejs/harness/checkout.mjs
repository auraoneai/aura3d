import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const benchmarkControls = ["candidate.json", "wp7-record", "wp7-nominify"]
  .map((name) => `:(exclude)tools/bench-vs-threejs/${name}`);

export function benchmarkCheckoutCommit(root, expected) {
  const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const commit = git(["rev-parse", "--verify", "HEAD"]);
  const status = git(["status", "--porcelain", "--untracked-files=all", "--", ".", ...benchmarkControls]);
  if (status) throw new Error("Benchmark evidence requires a clean source checkout. Commit or move the working changes first.");
  if (expected !== undefined && commit !== expected) throw new Error("Benchmark candidate marker does not match the checked-out commit.");
  return commit;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const root = process.argv[2] ?? ".";
    const marker = process.argv[3];
    const expected = marker ? JSON.parse(readFileSync(marker, "utf8")).gitSha : undefined;
    if (marker && typeof expected !== "string") throw new Error("Benchmark candidate marker has no Git commit.");
    console.log(benchmarkCheckoutCommit(root, expected));
  } catch (error) {
    console.error(`FATAL: ${error.message}`);
    process.exitCode = 2;
  }
}
