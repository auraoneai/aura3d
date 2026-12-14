#!/usr/bin/env node
// WP01. Read only committed objects. Preserve --main when replaying after a push.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const root = resolve(import.meta.dirname, "../..");
const audit = "751be33c7a312de653df509ef78331d72a65b850";
const inherited = "f7efb8f2c2224a0b65409c3e8642dd1c8c6a6b80";
const originalMain = "d36f6811b322c669fd67d93dc7dd418044f154ea";
const executionBase = "709ea6eaa8d2073e6e78465e9a2db29cd6d94994";
const parity = "docs/comparisons/threejs-r187-parity";
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 16 << 20 }).trimEnd();
const commit = ref => git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}");
const lines = text => text ? text.split("\n") : [];
const diff = (a, b, paths = []) => git("diff", "--no-renames", "--name-only", "-z", a, b, "--", ...paths).split("\0").filter(Boolean);
const cherry = (a, b) => lines(git("cherry", a, b));
const engine = "packages/engine/src/";
const rendering = "packages/rendering/src/";

// Each adoption is one entry even if it addresses several inventory items.
const adoptions = [
  ["actor split and lazy clone", "200f34845", "s02-bundle", [
    engine + "agent-api/characters/clone.ts", engine + "production-runtime/actor/TypedGLBActorSeams.ts",
    engine + "production-runtime/actor/TypedGLBActorAnimationSeams.ts",
  ], ["unit/engine/glb-actor-eager-seams", "unit/engine/native-clone-credential-cache", "unit/consumer-bundle/one-cube-critical-path", "browser/parity-bundle-lazy-model"]],
  ["async cube camera", "b5450bdd2", null, [rendering + "CubeCamera.ts"], ["browser/parity-cube-camera", "browser/parity-cube-camera-webgpu"]],
  ["authored cube capture", "1bfb3409e", null, [rendering + "CubeCamera.ts"], ["unit/rendering/parity-cube-camera"]],
  ["direct canvas preflight", "46cd971c1", null, [rendering + "ForwardPass.ts"], ["unit/rendering/transient-light-program-fallback"]],
  ["material wireframe", "fe7d8bb54", "s04-materials", [engine + "agent-api/compiler/materialShadingFlags.ts"], ["unit/materials/material-wireframe"]],
  ["HDR orientation", "635838295", "s05-loading", [rendering + "production-runtime/RadianceResolution.ts"], ["unit/loading/hdr-radiance-orientations"]],
  ["shader derivatives", "ac15d7560", "s12-webgpu", [rendering + "program/ShaderGraphCompiler.ts"], ["unit/rendering/native-shader-graph-extra-ops", "unit/parity/tsl-lit-lowering"]],
  ["GLTF extensions and inventory reconciliation", "25681f1cc", ["d1-game", "s02-bundle", "s07b-addons", "s09-lights", "s11-textures", "s13-math-audio-xr"],
    ["packages/assets/src/GLTFExtensionSupport.ts", "packages/assets/src/GLTFLoader.ts", "docs/api/parity-bundle-size.md"],
    ["assets/gltf-extension-support", "browser/parity-lights-shadows", "unit/math/parity-math-classes"]],
  ["surface slots", "e930ba12b", "s08-shading", [engine + "agent-api/compiler/materialStandardSlots.ts"], ["unit/parity-shading/standard-pbr-option-probes", "browser/parity-standard-slots"]],
  ["off-center cube probes", "7ad9f37ab", null, [rendering + "ReflectionProbe.ts"], ["unit/environments/cube-camera-probe", "browser/parity-pmrem-environment-webgpu"]],
];

function blobs(sha, paths) {
  return Object.fromEntries(git("ls-tree", "-z", sha, "--", ...paths).split("\0").filter(Boolean).map(row => {
    const [meta, path] = row.split("\t");
    return [path, meta.split(" ")[2]];
  }));
}

export function integration({ candidate = "HEAD", main = "origin/main" } = {}) {
  candidate = commit(candidate);
  main = commit(main);
  for (const [a, b] of [[inherited, executionBase], [originalMain, executionBase], [executionBase, audit], [audit, main], [main, candidate]]) {
    if (git("merge-base", a, b) !== a) throw new Error(`${a} is not an ancestor of ${b}`);
  }
  const matrix = git("rev-parse", executionBase + ":" + parity + "/matrix.csv");
  if (matrix !== "722b2ead64ce4e7f3eb651307b0801ada8e1589b" || diff(originalMain, executionBase, ["packages", "apps", "tests", "tools"]).length) {
    throw new Error("WP01 execution baseline mismatch");
  }
  const inventory = git("show", audit + ":" + parity + "/plan/WP01-INTEGRATION.md");
  const problems = [];
  const changes = adoptions.map(([name, sha, refs, sources, tests]) => {
    const revision = commit(sha);
    const rollback = commit(revision + "^");
    if (git("merge-base", revision, audit) !== revision) throw new Error("Unexpected adoption " + revision);
    const regressions = tests.map(t => "tests/" + t + (t.startsWith("browser/") ? ".spec.ts" : ".test.ts"));
    const paths = [...sources, ...regressions];
    const snapshots = Object.fromEntries(Object.entries({ inherited, audit, main, candidate }).map(([key, ref]) => [key, blobs(ref, paths)]));
    const missing = paths.filter(path => !snapshots.candidate[path]);
    if (missing.length) problems.push(...missing);
    return { name, revision, rollback, refs: refs ? [refs].flat() : [], sources, regressions, snapshots, missing,
      disposition: missing.length ? "missing" : git("merge-base", revision, inherited) === revision ? "inherited" : "recovered-before-audit" };
  });
  const expected = new Map();
  const roster = inventory.split("\n").find(line => line.startsWith("All 18 surviving"));
  for (const [, suffix] of roster.matchAll(/`([a-z0-9]+-[a-z0-9-]+)`/g)) expected.set("origin/parity/" + suffix, null);
  for (const [, suffix, tip, replay, reason] of inventory.matchAll(/^\| ([\w-]+) \| `([a-f0-9]+)` \| (\w+) \| (.+) \|$/gm)) {
    expected.set("origin/wip/parity-" + suffix, { suffix, tip: commit(tip), replay, reason });
  }
  if (expected.size !== 28) throw new Error("Incomplete WP01 branch inventory");
  const refs = lines(git("for-each-ref", "--sort=refname", "--format=%(refname:short) %(objectname)", "refs/remotes/origin/parity/", "refs/remotes/origin/wip/parity-*"));
  const branches = refs.map(line => {
    const [ref, tip] = line.split(" ");
    const decision = expected.get(ref);
    expected.delete(ref);
    const base = git("merge-base", main, tip);
    const patches = cherry(main, tip);
    const candidatePatches = main === candidate ? patches : cherry(candidate, tip);
    const adopted = changes.filter(c => c.refs.includes(decision?.suffix)).map(c => c.revision);
    let disposition = "unresolved";
    if (base === tip) disposition = "already integrated";
    else if (git("merge-base", candidate, tip) === tip) disposition = "integrated now";
    else if (decision?.tip === tip && adopted.length && patches.length === 1 && patches[0].endsWith(tip)) disposition = "superseded";
    if (disposition === "unresolved") problems.push(ref);
    const paths = diff(base, tip);
    const overlap = (sha) => paths.length ? diff(tip, sha, paths) : [];
    return { ref, tip, base, patches, candidatePatches, paths, differsAtMain: overlap(main), differsAtCandidate: overlap(candidate),
      disposition, historicalDecision: decision, adopted };
  });
  for (const name of expected.keys()) problems.push("Missing tracking ref " + name);
  return { workPackage: "WP01", candidate, main, inherited, audit, originalMain, executionBase, matrix,
    auditToMain: diff(audit, main), mainToCandidate: diff(main, candidate), branches, changes, problems,
    regressionStatus: "unverified", scope: "Committed Git ancestry and file identities only" };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values } = parseArgs({ options: { candidate: { type: "string" }, main: { type: "string" }, stdout: { type: "boolean" } } });
  const report = integration(values);
  const output = JSON.stringify(report, null, 2) + "\n";
  if (values.stdout) process.stdout.write(output);
  else {
    const dir = resolve(root, "evidence/vs-threejs", report.candidate);
    mkdirSync(dir, { recursive: true });
    if (report.problems.length) {
      writeFileSync(resolve(dir, "integration.failed-" + randomUUID() + ".json"), output, { flag: "wx" });
    } else {
      writeFileSync(resolve(dir, "integration.json"), output);
    }
  }
  if (report.problems.length) {
    console.error(report.problems);
    process.exitCode = 1;
  }
}
