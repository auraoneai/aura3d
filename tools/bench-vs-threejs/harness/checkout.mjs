import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isR187ClosureOutput } from "../../release/source-identity.mjs";

const benchmarkGeneratedPaths = [
  "tools/bench-vs-threejs/candidate.json",
  "tools/bench-vs-threejs/wp7-record",
  "tools/bench-vs-threejs/wp7-nominify",
  "tools/bench-vs-threejs/results/*.json",
  "tools/bench-vs-threejs/results/*.md",
  "tools/bench-vs-threejs/results/*.png",
  "evidence/vs-threejs/wp7/*/wp7.json"
].map((path) => `:(exclude,glob)${path}`);

export function benchmarkCheckoutCommit(root, expected) {
  const git = (args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const commit = git(["rev-parse", "--verify", "HEAD"]);
  const trackedChanges = git(["status", "--porcelain", "--untracked-files=no"]);
  const untrackedInputs = execFileSync("git", ["ls-files", "-z", "--others", "--exclude-standard", "--", ".", ...benchmarkGeneratedPaths],
    { cwd: root, encoding: "utf8" }).split("\0").some((path) => path && !isR187ClosureOutput(path));
  if (trackedChanges || untrackedInputs) {
    throw new Error("Benchmark evidence requires a clean source checkout. Commit or move the working changes first.");
  }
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
