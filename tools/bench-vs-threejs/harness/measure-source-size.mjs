// Run from a clean benchmark tree. The interval is exact for the fixed four
// source pairs. It does not estimate the distribution of future applications.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { evaluateAmbition } from "../ambition.mjs";
import { THREE_R187_VERSION } from "../shared/arms.mjs";

const bench = resolve(import.meta.dirname, "..");
const [root, tokenizerDirectory] = process.argv.slice(2);
assert(root && tokenizerDirectory, "Supply evidence root and gpt-tokenizer installation directory");
const git = (...args) => execFileSync("git", args, { cwd: bench, encoding: "utf8" }).trim();
const candidate = git("rev-parse", "HEAD");
assert.equal(git("status", "--porcelain", "--", "."), "", "Commit benchmark sources before measuring");
const dir = resolve(root, candidate, "source-size");
mkdirSync(dir, { recursive: true });
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
function artifact(path, bytes) {
  writeFileSync(join(dir, path), bytes);
  return { path: "source-size/" + path, sha256: digest(bytes) };
}
const metrics = join(dir, "metrics.json");
execFileSync(process.execPath, [join(bench, "harness/static-metrics.mjs"), bench, metrics, resolve(tokenizerDirectory), "--w5"]);
const bytes = readFileSync(metrics);
const data = JSON.parse(bytes);
assert.equal(data.gitSha, candidate);
const files = new Set(Object.values(data.apps).flatMap(entry => entry.files));
const sources = [...files].sort().map(path => {
  const file = readFileSync(join(bench, path));
  assert.deepEqual(file, execFileSync("git", ["show", "HEAD:tools/bench-vs-threejs/" + path], { cwd: bench }));
  return { path, sha256: digest(file) };
});
const pairs = ["baseline", "pbr-shadows", "gltf-viewer", "shader-water"];
const missed = pairs.filter(name => {
  const aura = data.apps[name + "/aura"].scene;
  const three = data.apps[name + "/three"].scene;
  return aura.tokens * 2 > three.tokens || aura.loc * 2 > three.loc;
});
const count = pairs.length - missed.length;
const record = {
  gitSha: candidate, three: THREE_R187_VERSION,
  comparatorSha: "7e89746a687bb88271253698fa108b1dd59825d0", // npm three@0.187.0 gitHead
  manifestSha256: digest(readFileSync(join(bench, "visual/manifest.json"))),
  runId: "source-size-" + digest(bytes), scope: "Four committed scene pairs including imported helpers, excluding shared harness types",
  devices: ["Node " + process.version + " " + process.platform + "/" + process.arch],
  samples: pairs.length, failures: missed.length, interval: [count, count],
  diagnosis: missed.length ? "Over half of reference lines or tokens in " + missed.join(", ") : "All four pairs within bounds",
  data
};
const artifacts = [
  artifact("measurement.json", JSON.stringify({ ...record, id: "W5" })),
  { path: "source-size/metrics.json", sha256: digest(bytes) },
  artifact("sources.json", JSON.stringify(sources, null, 2))
];
const evidence = { W5: { ...record, artifacts } };
const result = evaluateAmbition({ candidate, evidenceRoot: root, evidence }).rows.find(row => row.id === "W5");
assert.notEqual(result.status, "NO-DATA", result.detail);
artifact("W5.json", JSON.stringify(evidence, null, 2));
console.log(result.status, result.measured);
if (result.status !== "PASS") process.exitCode = 1;
