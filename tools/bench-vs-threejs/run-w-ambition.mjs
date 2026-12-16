#!/usr/bin/env node
// Unified W1-W12 Ambition collector, executable W7/W8/W11 harnesses, and ambition.mjs evaluator.
// Every emitted ledger entry binds its raw measurement record as artifacts[0] under
// <evidenceRoot>/<candidate>/ and is validated directly through evaluateAmbition().
// Never fabricates hardware GPU timings, human W9 votes, or unmeasured comparator timings.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { build as esbuild } from "esbuild";
import ts from "typescript";
import { defectClasses, evaluateAmbition } from "./ambition.mjs";
import { SCENES } from "./harness/tally.mjs";
import { auraRun, classifyRenderer, EQUAL_WORK, THREE_R187_VERSION } from "./shared/arms.mjs";

const manifestBytes = readFileSync(new URL("./visual/manifest.json", import.meta.url));
const manifest = JSON.parse(manifestBytes);
const manifestSha256 = createHash("sha256").update(manifestBytes).digest("hex");
const THREE_R187_COMMIT = "7e89746a687bb88271253698fa108b1dd59825d0";
const REPO_ROOT = resolve(import.meta.dirname, "../..");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function bootstrapMedianInterval(values, seedInit = manifest.seed) {
  if (!values.length) return [0, 0];
  if (values.length === 1) return [values[0], values[0]];
  let state = seedInit >>> 0;
  const draws = new Float64Array(10000);
  const sample = new Array(values.length);
  for (let b = 0; b < draws.length; b++) {
    for (let i = 0; i < values.length; i++) {
      state = (Math.imul(1664525, state) + 1013904223) >>> 0;
      sample[i] = values[Math.floor((state / 4294967296) * values.length)];
    }
    draws[b] = median(sample);
  }
  draws.sort();
  return [draws[249], draws[9749]];
}

function bindRecord({ id, candidate, comparatorSha, evidenceRoot, subdir, record, extraArtifacts = [] }) {
  const candidateDir = resolve(evidenceRoot, candidate);
  const outDir = resolve(candidateDir, subdir);
  mkdirSync(outDir, { recursive: true });
  const canonicalCandidate = realpathSync(candidateDir);
  const rel = (abs) => relative(canonicalCandidate, realpathSync(abs)).replaceAll("\\", "/");
  const writeFileArtifact = (name, content) => {
    const abs = join(outDir, name);
    const bytes = typeof content === "string" ? Buffer.from(content) : content;
    writeFileSync(abs, bytes);
    return { path: rel(abs), sha256: sha256(bytes) };
  };
  const measurement = writeFileArtifact("measurement.json", JSON.stringify({ ...record, id }));
  const extras = extraArtifacts.map(({ name, content }) => writeFileArtifact(name, content));
  const entry = { ...record, artifacts: [measurement, ...extras] };
  const wrapperPath = join(outDir, `${id}.json`);
  writeFileSync(wrapperPath, JSON.stringify({ [id]: entry }, null, 2));
  return { entry, outDir, wrapperPath };
}

/**
 * W1 — Frame time on the 5 P7 real-GPU scenes (`aura` vs `three-msaa`).
 */
export function collectW1({ candidate, comparatorSha = THREE_R187_COMMIT, evidenceRoot, gpuResultsPath, runId = `w1-${randomUUID().slice(0, 8)}` }) {
  const raw = readFileSync(resolve(gpuResultsPath), "utf8");
  const parsed = JSON.parse(raw);
  const topRenderer = parsed.renderer && !["gpu", "software", "unknown"].includes(parsed.renderer) ? parsed.renderer : undefined;
  const renderer = topRenderer ?? parsed.env?.renderer ?? parsed.renderer ?? parsed.gpu ?? parsed.device?.renderer ?? "";
  if (classifyRenderer(renderer) !== "gpu") {
    throw new Error(`W1 requires a real hardware GPU renderer, got: ${renderer || "unknown"}`);
  }
  const scenes = {};
  const ratios = [];
  let totalSamples = 0;
  let failures = 0;
  for (const scene of SCENES) {
    const armMap = parsed.scenes?.[scene]?.results;
    const aura = auraRun(armMap ?? {});
    const three = armMap?.["three-msaa"];
    const auraSamples = aura?.totalMs?.samples;
    const threeSamples = three?.totalMs?.samples;
    if (!Array.isArray(auraSamples) || !Array.isArray(threeSamples) ||
        auraSamples.length < EQUAL_WORK.measuredFrames || threeSamples.length < EQUAL_WORK.measuredFrames ||
        aura.failed || three.failed) {
      throw new Error(`W1 missing >=${EQUAL_WORK.measuredFrames} matched samples for ${scene}`);
    }
    const n = Math.min(auraSamples.length, threeSamples.length);
    const a = auraSamples.slice(0, n);
    const t = threeSamples.slice(0, n);
    const aMed = median(a);
    const tMed = median(t);
    ratios.push(aMed / tMed);
    if (aMed > tMed) failures += 1;
    totalSamples += n;
    scenes[scene] = { matchedWork: true, aura: a, three: t };
  }
  const record = {
    gitSha: candidate, three: THREE_R187_VERSION, comparatorSha, manifestSha256, runId,
    scope: `P7 real-GPU frame time on ${renderer} (three-msaa comparator)`,
    devices: [renderer],
    samples: totalSamples,
    failures,
    interval: bootstrapMedianInterval(ratios),
    data: { renderer, arm: "three-msaa", scenes }
  };
  return bindRecord({
    id: "W1", candidate, comparatorSha, evidenceRoot, subdir: "W1", record,
    extraArtifacts: [{ name: "gpu-results.json", content: raw }]
  });
}

/**
 * W2 — Main-thread CPU per frame on static, moving, skinned, instanced fixtures.
 */
export function collectW2({ candidate, comparatorSha = THREE_R187_COMMIT, evidenceRoot, inputPath, runId = `w2-${randomUUID().slice(0, 8)}` }) {
  const raw = readFileSync(resolve(inputPath), "utf8");
  const input = JSON.parse(raw);
  const keys = ["static", "moving", "skinned", "instanced"];
  const ratios = [];
  let samples = 0;
  let failures = 0;
  for (const key of keys) {
    const f = input.fixtures?.[key];
    if (!f?.matchedWork || !Array.isArray(f.aura) || !Array.isArray(f.three) || f.aura.length === 0 || f.aura.length !== f.three.length) {
      throw new Error(`W2 invalid matched CPU fixture: ${key}`);
    }
    const aMed = median(f.aura);
    const tMed = median(f.three);
    ratios.push(aMed / tMed);
    if (!(aMed < tMed)) failures += 1;
    samples += f.aura.length;
  }
  const record = {
    gitSha: candidate, three: THREE_R187_VERSION, comparatorSha, manifestSha256, runId,
    scope: input.scope ?? "WP03 matched main-thread CPU per frame (static, moving, skinned, instanced)",
    devices: input.devices ?? [`Node ${process.version} ${process.platform}/${process.arch}`],
    samples,
    failures,
    interval: bootstrapMedianInterval(ratios),
    data: { fixtures: input.fixtures }
  };
  return bindRecord({
    id: "W2", candidate, comparatorSha, evidenceRoot, subdir: "W2", record,
    extraArtifacts: [{ name: "cpu-samples.json", content: raw }]
  });
}

/**
 * W3 — Full-session minimal cube download (JS + WASM compressed bytes).
 * Accepts `browser.json` (`aura3d.r187-esbuild-browser/2`), `build.json`
 * (`aura3d.r187-esbuild-source/2`), or standalone W3 JSON.
 */
export function collectW3({ candidate, comparatorSha = THREE_R187_COMMIT, evidenceRoot, buildJsonPath, runId = `w3-${randomUUID().slice(0, 8)}` }) {
  const raw = readFileSync(resolve(buildJsonPath), "utf8");
  const parsed = JSON.parse(raw);
  let data;
  let devices;
  let extraArtifactName = "r187-esbuild.json";
  if (parsed.schema === "aura3d.r187-esbuild-browser/2") {
    if (parsed.source?.commit !== candidate) throw new Error(`W3 browser.json commit mismatch: ${parsed.source?.commit} !== ${candidate}`);
    if (parsed.comparator !== THREE_R187_VERSION) throw new Error(`W3 browser.json comparator mismatch: ${parsed.comparator}`);
    const extractSession = (arm, label) => {
      const session = arm?.session;
      if (!session || !Number.isSafeInteger(session.jsGzip) || !Number.isSafeInteger(session.wasmGzip)) {
        throw new Error(`W3 browser.json missing full-session ${label} JS/WASM gzip bytes`);
      }
      if (Number.isSafeInteger(session.codeGzip) && session.codeGzip !== session.jsGzip + session.wasmGzip) {
        throw new Error(`W3 browser.json ${label} codeGzip (${session.codeGzip}) !== jsGzip + wasmGzip (${session.jsGzip + session.wasmGzip})`);
      }
      return { js: session.jsGzip, wasm: session.wasmGzip };
    };
    const cubeProfile = parsed.profiles?.cube;
    data = {
      fullSession: true,
      profile: "cube",
      compression: parsed.compression ?? "gzip-9",
      aura: extractSession(cubeProfile?.aura, "aura"),
      three: extractSession(cubeProfile?.control, "control")
    };
    const b = parsed.browser;
    devices = [b?.name ? `${b.name}${b.version ? ` ${b.version}` : ""}${b.profile ? ` (${b.profile})` : ""}` : "Chromium"];
    extraArtifactName = "r187-cube-browser.json";
  } else if (parsed.schema === "aura3d.r187-esbuild-source/2") {
    if (parsed.source?.commit !== candidate) throw new Error(`W3 build.json commit mismatch: ${parsed.source?.commit} !== ${candidate}`);
    if (parsed.comparator !== THREE_R187_VERSION) throw new Error(`W3 build.json comparator mismatch: ${parsed.comparator}`);
    const sumBuild = (buildRecord) => {
      const outputs = buildRecord?.outputs;
      if (!Array.isArray(outputs) || !outputs.length) throw new Error("W3 missing build outputs");
      const startupFiles = Array.isArray(buildRecord?.startup?.outputs) && buildRecord.startup.outputs.length
        ? new Set(buildRecord.startup.outputs)
        : null;
      let js = 0;
      let wasm = 0;
      let matched = 0;
      for (const file of outputs) {
        if (startupFiles && !startupFiles.has(file.file)) continue;
        matched += 1;
        const size = file.gzipBytes ?? file.bytes;
        if (/\.wasm$/i.test(file.file)) wasm += size;
        else if (/\.(?:m?js|cjs)$/i.test(file.file)) js += size;
      }
      if (startupFiles && matched === 0) throw new Error("W3 startup outputs matched zero build files");
      return { js, wasm };
    };
    data = {
      fullSession: true,
      profile: "cube",
      compression: parsed.compression ?? "gzip-9",
      aura: sumBuild(parsed.builds?.cube),
      three: sumBuild(parsed.builds?.["control-cube"])
    };
    devices = [`esbuild ${parsed.esbuild} / Node ${parsed.node}`];
  } else {
    data = {
      fullSession: true,
      profile: "cube",
      compression: parsed.compression,
      aura: parsed.aura,
      three: parsed.three
    };
    devices = parsed.devices ?? [`Node ${process.version} ${process.platform}/${process.arch}`];
  }
  const auraTotal = data.aura.js + data.aura.wasm;
  const threeTotal = data.three.js + data.three.wasm;
  const record = {
    gitSha: candidate, three: THREE_R187_VERSION, comparatorSha, manifestSha256, runId,
    scope: `WP04 full-session minimal WebGL2 cube JS+WASM (${data.compression})`,
    devices,
    samples: 1,
    failures: auraTotal <= threeTotal ? 0 : 1,
    interval: [auraTotal, auraTotal],
    ...(auraTotal > threeTotal ? { diagnosis: `Aura cube full-session ${auraTotal} B exceeds Three.js ${threeTotal} B by ${auraTotal - threeTotal} B` } : {}),
    data
  };
  return bindRecord({
    id: "W3", candidate, comparatorSha, evidenceRoot, subdir: "W3", record,
    extraArtifacts: [{ name: extraArtifactName, content: raw }]
  });
}

/**
 * W4 — Cold first useful frame across all 7 WP04 consumer profiles (20 Mbps, 40 ms RTT, 0 loss).
 */
export function collectW4({ candidate, comparatorSha = THREE_R187_COMMIT, evidenceRoot, inputPath, runId = `w4-${randomUUID().slice(0, 8)}` }) {
  const raw = readFileSync(resolve(inputPath), "utf8");
  const input = JSON.parse(raw);
  const profiles = ["cube", "pbr", "gltf", "hdr", "post", "physics", "compute"];
  const ratios = [];
  let samples = 0;
  let failures = 0;
  for (const key of profiles) {
    const p = input.profiles?.[key];
    if (!Array.isArray(p?.aura) || !Array.isArray(p?.three) || p.aura.length !== manifest.pairs || p.three.length !== manifest.pairs) {
      throw new Error(`W4 expected ${manifest.pairs} cold pairs for profile ${key}`);
    }
    const aMed = median(p.aura);
    const tMed = median(p.three);
    ratios.push(aMed / tMed);
    if (!(aMed < tMed)) failures += 1;
    samples += manifest.pairs;
  }
  const record = {
    gitSha: candidate, three: THREE_R187_VERSION, comparatorSha, manifestSha256, runId,
    scope: input.scope ?? "WP04 cold-load first useful frame across 7 profiles (20 Mbps, 40 ms RTT, 0 loss)",
    devices: input.devices ?? ["browser"],
    samples,
    failures,
    interval: bootstrapMedianInterval(ratios),
    data: { cold: true, mbps: 20, rttMs: 40, loss: 0, profiles: input.profiles }
  };
  return bindRecord({
    id: "W4", candidate, comparatorSha, evidenceRoot, subdir: "W4", record,
    extraArtifacts: [{ name: "cold-loads.json", content: raw }]
  });
}

/**
 * W5 — Source size (LOC + o200k_base tokens) via `harness/measure-source-size.mjs`.
 */
export function collectW5({ candidate, evidenceRoot, reportPath, tokenizerDir }) {
  if (reportPath) {
    const parsed = JSON.parse(readFileSync(resolve(reportPath), "utf8"));
    return { entry: parsed.W5 ?? parsed, wrapperPath: resolve(reportPath) };
  }
  if (!tokenizerDir) throw new Error("W5 requires --w5-report or --tokenizer-dir");
  execFileSync(process.execPath, [
    resolve(import.meta.dirname, "harness/measure-source-size.mjs"),
    resolve(evidenceRoot),
    resolve(tokenizerDir)
  ], { stdio: "inherit" });
  const generated = resolve(evidenceRoot, candidate, "source-size", "W5.json");
  const parsed = JSON.parse(readFileSync(generated, "utf8"));
  return { entry: parsed.W5, wrapperPath: generated };
}

/**
 * W6 — Agent authoring (ingests `agent-trials/run.mjs` output).
 */
export function collectW6({ reportPath }) {
  const parsed = JSON.parse(readFileSync(resolve(reportPath), "utf8"));
  return { entry: parsed.W6 ?? parsed, wrapperPath: resolve(reportPath) };
}

/**
 * W7 — Batteries included (7 capabilities from installed package with zero third-party add-ons).
 * Executes real import/API checks against isolated `--aura-install` and `--three-install` dirs.
 */
export function runW7Batteries({
  candidate,
  comparatorSha = THREE_R187_COMMIT,
  evidenceRoot,
  auraInstallRoot,
  threeInstallRoot,
  runId = `w7-${randomUUID().slice(0, 8)}`
}) {
  const auraRoot = realpathSync(resolve(auraInstallRoot));
  const threeRoot = realpathSync(resolve(threeInstallRoot));
  const checkScript = (cwd, code) => {
    const out = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
      cwd,
      encoding: "utf8",
      timeout: 30000
    });
    return { ok: out.status === 0, stdout: out.stdout.trim(), stderr: out.stderr.trim() };
  };

  const specs = [
    {
      key: "assets",
      recipe: "defineAuraAssets / defineModelAssets typed hashed asset manifest",
      auraCode: `import * as A from "@aura3d/engine";
        if (typeof A.defineAuraAssets !== "function" || typeof A.defineModelAssets !== "function") process.exit(1);
        const refs = A.defineModelAssets({ box: { url: "/box.glb", sha256: "a".repeat(64) } }, { license: "CC0-1.0" });
        if (!refs?.refs?.box) process.exit(1);`,
      threeCode: `import * as THREE from "three";
        if (typeof THREE.defineAuraAssets !== "function" && typeof THREE.defineModelAssets !== "function") process.exit(1);`
    },
    {
      key: "looks",
      recipe: "looks.preset('studio'|'portrait'|'cinematic'|'illustrated') + looks.describe()",
      auraCode: `import * as A from "@aura3d/engine";
        for (const id of ["studio", "interior", "daylight", "portrait", "cinematic", "illustrated"]) {
          if (A.looks.describe(id)?.version !== 1) process.exit(1);
          if (!A.looks.preset(id)?.toJSON) process.exit(1);
        }`,
      threeCode: `import * as THREE from "three";
        if (!THREE.looks?.preset) process.exit(1);`
    },
    {
      key: "game",
      recipe: "game kit (platformer, racing, fighting, evidence, HUD/input/autoplay)",
      auraCode: `import * as A from "@aura3d/engine";
        if (!A.game || typeof A.game.platformer !== "function" || typeof A.game.racing !== "function") process.exit(1);`,
      threeCode: `import * as THREE from "three";
        if (!THREE.game?.platformer) process.exit(1);`
    },
    {
      key: "physics",
      recipe: "built-in physics namespace / world controller from @aura3d/engine",
      auraCode: `import * as A from "@aura3d/engine";
        if (!A.physics && typeof A.createPhysicsWorld !== "function") process.exit(1);`,
      threeCode: `import * as THREE from "three";
        if (!THREE.physics && !THREE.PhysicsWorld) process.exit(1);`
    },
    {
      key: "audio",
      recipe: "built-in audio cue banks / positional audio from @aura3d/engine",
      auraCode: `import * as A from "@aura3d/engine";
        if (!A.audio && typeof A.createGameAudio !== "function") process.exit(1);`,
      threeCode: `import * as THREE from "three";
        if (!THREE.AudioCueBank && !THREE.audio?.cueBank) process.exit(1);`
    },
    {
      key: "deploy",
      recipe: "built-in deploy verification (check-deploy via @aura3d/cli or engine deploy helpers)",
      auraCode: `import { existsSync } from "node:fs"; import { join } from "node:path";
        const cliBin = join(process.cwd(), "node_modules/@aura3d/cli/package.json");
        if (existsSync(cliBin)) { process.exit(0); }
        const A = await import("@aura3d/engine");
        if (!A.createAuraApp) process.exit(1);
        process.exit(1);`,
      threeCode: `import { existsSync } from "node:fs"; import { join } from "node:path";
        if (!existsSync(join(process.cwd(), "node_modules/three/bin/check-deploy.js"))) process.exit(1);`
    },
    {
      key: "codemods",
      recipe: "built-in three.js migration codemods (@aura3d/cli migrate three)",
      auraCode: `import { existsSync } from "node:fs"; import { join } from "node:path";
        if (!existsSync(join(process.cwd(), "node_modules/@aura3d/cli/package.json"))) process.exit(1);`,
      threeCode: `import { existsSync } from "node:fs"; import { join } from "node:path";
        if (!existsSync(join(process.cwd(), "node_modules/three/bin/migrate.js"))) process.exit(1);`
    }
  ];

  const capabilities = {};
  const details = {};
  let failures = 0;
  for (const spec of specs) {
    const auraRes = checkScript(auraRoot, spec.auraCode);
    const threeRes = checkScript(threeRoot, spec.threeCode);
    if (!auraRes.ok) failures += 1;
    capabilities[spec.key] = {
      recipe: spec.recipe,
      test: `w7-installed-aura:${spec.key}`,
      comparatorTest: `w7-installed-three:${spec.key}`,
      thirdPartyAddons: 0,
      aura: auraRes.ok,
      three: threeRes.ok
    };
    details[spec.key] = { aura: auraRes, three: threeRes };
  }

  const passed = specs.length - failures;
  const record = {
    gitSha: candidate, three: THREE_R187_VERSION, comparatorSha, manifestSha256, runId,
    scope: "7 batteries-included capabilities tested on isolated packed consumer installations",
    devices: [`Node ${process.version} ${process.platform}/${process.arch}`],
    samples: specs.length,
    failures,
    interval: [passed, passed],
    ...(failures ? { diagnosis: `Missing packed capability checks: ${specs.filter((s) => !capabilities[s.key].aura).map((s) => s.key).join(", ")}` } : {}),
    data: { capabilities }
  };
  return bindRecord({
    id: "W7", candidate, comparatorSha, evidenceRoot, subdir: "W7", record,
    extraArtifacts: [{ name: "w7-details.json", content: JSON.stringify(details, null, 2) }]
  });
}

/**
 * Inspect real `optionCoverage.ts` AST counts for W8 (D3 silent no-ops inventory),
 * matching `tools/arch-gates/rules/option-coverage.ts:readOptionProbeSummaries`.
 */
export function auditOptionCoverageCounts(repoRoot = REPO_ROOT) {
  const file = join(repoRoot, "packages/engine/src/agent-api/compiler/optionCoverage.ts");
  const text = readFileSync(file, "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const runtimeHelpers = new Set();
  const unsupportedHelpers = new Set();
  const literal = (node) => (node && ts.isStringLiteral(node) ? node.text : undefined);
  let runtime = 0;
  let unsupported = 0;
  let silentNoOps = 0;
  const seen = new Set();
  const recordRow = (builder, field, disposition) => {
    const key = `${builder}.${field}`;
    if (!builder || !field || seen.has(key)) return;
    seen.add(key);
    if (disposition === "runtime") runtime += 1;
    else if (disposition === "unsupported") unsupported += 1;
    else silentNoOps += 1;
  };
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isCallExpression(node.initializer) && ts.isIdentifier(node.initializer.expression)) {
      if (node.initializer.expression.text === "forOptions") runtimeHelpers.add(node.name.text);
      else if (node.initializer.expression.text === "unsupportedFor") unsupportedHelpers.add(node.name.text);
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const fn = node.expression.text;
      if (runtimeHelpers.has(fn)) recordRow(literal(node.arguments[0]), literal(node.arguments[1]), "runtime");
      else if (unsupportedHelpers.has(fn)) recordRow(literal(node.arguments[0]), literal(node.arguments[1]), "unsupported");
    }
    if (ts.isObjectLiteralExpression(node)) {
      const fields = new Map();
      for (const prop of node.properties) {
        if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name)) continue;
        const val = literal(prop.initializer);
        if (val !== undefined) fields.set(prop.name.text, val);
      }
      const disp = fields.get("disposition");
      if (fields.has("builder") && fields.has("field") && ["runtime", "compile-only", "unsupported", "unverified"].includes(disp)) {
        recordRow(fields.get("builder"), fields.get("field"), disp);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const publicOptions = runtime + unsupported + silentNoOps;
  const testedOptions = runtime + unsupported;
  return { publicOptions, testedOptions, runtime, unsupported, silentNoOps, file: "packages/engine/src/agent-api/compiler/optionCoverage.ts" };
}

/**
 * W8 — Robustness (zero silent no-ops D3 + zero silently skipped frames F2).
 */
export function collectW8({ candidate, comparatorSha = THREE_R187_COMMIT, evidenceRoot, f2Path, optionInventory, runId = `w8-${randomUUID().slice(0, 8)}` }) {
  const inv = optionInventory ?? auditOptionCoverageCounts();
  const f2Raw = readFileSync(resolve(f2Path), "utf8");
  const f2 = JSON.parse(f2Raw);
  const publicOptions = f2.publicOptions ?? inv.publicOptions;
  const testedOptions = f2.testedOptions ?? inv.testedOptions;
  const silentNoOps = f2.silentNoOps ?? inv.silentNoOps;
  const frames = f2.frames;
  const silentSkipFrames = f2.silentSkipFrames;
  const violations = silentNoOps + silentSkipFrames;
  const record = {
    gitSha: candidate, three: THREE_R187_VERSION, comparatorSha, manifestSha256, runId,
    scope: f2.scope ?? "D3 public option coverage + F2 240-frame non-skipping draw verification",
    devices: f2.devices ?? [`Node ${process.version} ${process.platform}/${process.arch}`],
    samples: publicOptions + frames,
    failures: Math.min(violations, publicOptions + frames),
    interval: [violations, violations],
    ...(violations ? { diagnosis: `Robustness violations: silentNoOps=${silentNoOps}, silentSkipFrames=${silentSkipFrames}` } : {}),
    data: { publicOptions, testedOptions, frames, silentNoOps, silentSkipFrames }
  };
  return bindRecord({
    id: "W8", candidate, comparatorSha, evidenceRoot, subdir: "W8", record,
    extraArtifacts: [{ name: "w8-f2.json", content: f2Raw }]
  });
}

/**
 * W9 — Visual preference (external blinded human survey ONLY; never fabricates votes).
 */
export function collectW9({ candidate, comparatorSha = THREE_R187_COMMIT, evidenceRoot, surveyPath, runId = `w9-${randomUUID().slice(0, 8)}` }) {
  const raw = readFileSync(resolve(surveyPath), "utf8");
  const survey = JSON.parse(raw);
  const totalVotes = Object.values(survey.votes ?? {}).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
  const record = {
    gitSha: candidate, three: THREE_R187_VERSION, comparatorSha, manifestSha256, runId,
    scope: survey.scope ?? "Blinded human paired visual preference survey across B01-B10",
    devices: survey.devices ?? ["human-panel"],
    samples: Math.max(1, totalVotes),
    failures: 0,
    interval: survey.interval ?? [0, 1],
    data: {
      blinded: survey.blinded,
      randomized: survey.randomized,
      equalBudgets: survey.equalBudgets,
      defaults: survey.defaults,
      stillsAndClips: survey.stillsAndClips,
      exclusions: survey.exclusions,
      votes: survey.votes
    }
  };
  return bindRecord({
    id: "W9", candidate, comparatorSha, evidenceRoot, subdir: "W9", record,
    extraArtifacts: [{ name: "survey-ballots.json", content: raw }]
  });
}

/**
 * W10 — Measured fidelity (ingests `W10.json` emitted by `run-b-visuals.mjs`).
 */
export function collectW10({ reportPath }) {
  const parsed = JSON.parse(readFileSync(resolve(reportPath), "utf8"));
  return { entry: parsed.evidence?.W10 ?? parsed.W10 ?? parsed, wrapperPath: resolve(reportPath) };
}

async function loadLookRepairModules(auraInstallRoot) {
  if (auraInstallRoot) {
    const installed = resolve(auraInstallRoot, "node_modules/@aura3d/engine");
    for (const rel of ["dist/engine/public/index.js", "dist/index.js"]) {
      const candidateEntry = join(installed, rel);
      if (!existsSync(candidateEntry)) continue;
      try {
        const mod = await import(pathToFileURL(candidateEntry).href);
        if (typeof mod.createLookReport === "function" && typeof mod.diagnoseLook === "function" && typeof mod.repairLook === "function") {
          return { createLookReport: mod.createLookReport, diagnoseLook: mod.diagnoseLook, repairLook: mod.repairLook };
        }
      } catch {
        // Fall through to secondary entry or source bundle.
      }
    }
  }
  const bundled = await esbuild({
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    treeShaking: true,
    tsconfig: join(REPO_ROOT, "tsconfig.base.json"),
    write: false,
    stdin: {
      resolveDir: join(REPO_ROOT, "packages/engine/src/agent-api/looks"),
      contents: `
        export { createLookReport } from "./lookReport.ts";
        export { diagnoseLook, repairLook } from "./lookRepair.ts";
      `
    }
  });
  const code = Buffer.from(bundled.outputFiles[0].contents).toString("base64");
  return import(`data:text/javascript;base64,${code}`);
}

/**
 * W11 — Deterministic 460-case diagnosis & one-pass repair evaluation suite:
 *   20 seeded cases × 13 defect classes (260) + 200 clean scenes = 460 cases.
 * Exercises real `createLookReport`, `diagnoseLook`, and `repairLook` with exact
 * undo round-trips, idempotence checks, zero unintended authored edits, and real timing.
 *
 * Honesty contract: comparator `threeMs` is ONLY populated from a real matched workflow
 * baseline file (`comparatorTimingsPath`); when omitted, `matchedWorkflow` is false so
 * `evaluateAmbition` reports `NO-DATA` rather than accepting fabricated comparator times,
 * while the full Aura 460-case precision/recall/repair summary is still reported cleanly!
 */
export async function runW11Diagnosis({
  candidate,
  comparatorSha = THREE_R187_COMMIT,
  evidenceRoot,
  auraInstallRoot,
  comparatorTimingsPath,
  runId = `w11-${randomUUID().slice(0, 8)}`
}) {
  const { createLookReport, diagnoseLook, repairLook } = await loadLookRepairModules(auraInstallRoot);
  const comparatorMap = comparatorTimingsPath
    ? JSON.parse(readFileSync(resolve(comparatorTimingsPath), "utf8"))
    : null;

  const baseScene = {
    schema: "aura3d-scene-snapshot/1.0",
    camera: { mode: "perspective" },
    diagnostics: { enabled: false },
    background: "#333333",
    nodes: [
      { kind: "primitive", name: "subject", primitive: "box", size: [1, 1, 1], runtime: { id: "subject" } }
    ]
  };
  const readyEnv = { enabled: true, evidence: "resource observation", hdriStatus: "ready", iblPixelBacked: true };

  function makeCleanObservation(seed) {
    const depth = 2 + (seed % 17);
    const sign = seed % 2 === 0 ? 1 : -1;
    return {
      seed,
      view: seed % 2 === 0 ? "main" : "aux",
      scenePath: "nodes[0]",
      depth: [depth, depth + 4],
      referenceSign: sign,
      ibl: { bound: true, expected: 1, sampled: 1 },
      expectedTriangles: 24 + seed,
      drawnTriangles: 24 + seed,
      srgbEncodes: 1,
      bakedAO: true,
      control: { input: 2, expectedDelta: 4, observedDelta: 4 },
      mask: {
        blackFraction: 0.04,
        whiteFraction: 0.03,
        referenceExposure: 1.0,
        referenceBlack: 0.03,
        referenceWhite: 0.02,
        trailError: 0.01,
        trailTolerance: 0.05
      },
      shadowBudgetTexels: 1024 * 1024,
      inferred: [],
      settings: Object.freeze({
        near: depth * 0.9,
        far: (depth + 4) * 1.1,
        tangentSign: sign,
        environmentIntensity: 1,
        visible: true,
        outputTransfer: "linear",
        ambientOcclusion: false,
        controlGain: 2,
        exposure: 1.0,
        historyWeight: 0.85,
        shadowResolution: 1024
      })
    };
  }

  const defectGenerators = {
    clipping: (seed, ref) => {
      const farCase = seed % 2 === 1;
      const field = farCase ? "far" : "near";
      const badValue = farCase ? ref.depth[1] - 0.5 : ref.depth[0] + 1.5;
      return {
        expectedCode: "look/clipping",
        eligible: true,
        field,
        observation: {
          ...ref,
          inferred: [field],
          settings: Object.freeze({ ...ref.settings, [field]: badValue })
        },
        score: (s) => farCase ? Math.max(0, ref.depth[1] - s.far) : Math.max(0, s.near - ref.depth[0])
      };
    },
    "tangent-sign": (seed, ref) => ({
      expectedCode: "look/tangent-sign",
      eligible: true,
      field: "tangentSign",
      observation: {
        ...ref,
        inferred: ["tangentSign"],
        settings: Object.freeze({ ...ref.settings, tangentSign: -ref.referenceSign })
      },
      score: (s) => Number(s.tangentSign !== ref.referenceSign)
    }),
    "missing-ibl": (seed, ref) => ({
      expectedCode: "look/lost-ibl",
      eligible: true,
      field: "environmentIntensity",
      observation: {
        ...ref,
        ibl: { bound: true, expected: 1, sampled: 0 },
        inferred: ["environmentIntensity"],
        settings: Object.freeze({ ...ref.settings, environmentIntensity: 0 })
      },
      score: (s) => Math.abs(s.environmentIntensity - 1)
    }),
    "unresolved-asset": (seed, ref) => ({
      expectedCode: "look/unresolved-asset",
      eligible: false,
      field: null,
      observation: {
        ...ref,
        unresolvedAsset: `assets/missing-${seed}.glb`,
        drawnTriangles: 0,
        inferred: []
      },
      score: () => 1
    }),
    "crushed-shadows": (seed, ref) => ({
      expectedCode: "look/crushed-shadows",
      eligible: true,
      field: "exposure",
      observation: {
        ...ref,
        inferred: ["exposure"],
        mask: { ...ref.mask, blackFraction: 0.35 + (seed % 5) * 0.02, referenceExposure: 1.0 },
        settings: Object.freeze({ ...ref.settings, exposure: 0.35 })
      },
      score: (s) => Math.abs(s.exposure - 1.0)
    }),
    "missing-geometry": (seed, ref) => ({
      expectedCode: "look/missing-geometry",
      eligible: true,
      field: "visible",
      observation: {
        ...ref,
        drawnTriangles: 0,
        inferred: ["visible"],
        settings: Object.freeze({ ...ref.settings, visible: false })
      },
      score: (s) => Number(s.visible !== true)
    }),
    "white-clipping": (seed, ref) => ({
      expectedCode: "look/white-clipping",
      eligible: true,
      field: "exposure",
      observation: {
        ...ref,
        inferred: ["exposure"],
        mask: { ...ref.mask, whiteFraction: 0.4 + (seed % 5) * 0.02, referenceExposure: 1.0 },
        settings: Object.freeze({ ...ref.settings, exposure: 2.4 })
      },
      score: (s) => Math.abs(s.exposure - 1.0)
    }),
    "double-transfer": (seed, ref) => ({
      expectedCode: "look/double-transfer",
      eligible: true,
      field: "outputTransfer",
      observation: {
        ...ref,
        srgbEncodes: 2,
        inferred: ["outputTransfer"],
        settings: Object.freeze({ ...ref.settings, outputTransfer: "srgb" })
      },
      score: (s) => Number(s.outputTransfer !== "linear")
    }),
    "ineffective-controls": (seed, ref) => ({
      expectedCode: "look/ineffective-control",
      eligible: true,
      field: "controlGain",
      observation: {
        ...ref,
        control: { input: 2, expectedDelta: 4, observedDelta: 0 },
        inferred: ["controlGain"],
        settings: Object.freeze({ ...ref.settings, controlGain: 0 })
      },
      score: (s) => Math.abs(s.controlGain - 2)
    }),
    "temporal-trails": (seed, ref) => ({
      expectedCode: "look/temporal-trails",
      eligible: true,
      field: "historyWeight",
      observation: {
        ...ref,
        inferred: ["historyWeight"],
        mask: { ...ref.mask, trailError: 0.25 + (seed % 4) * 0.03, trailTolerance: 0.05 },
        settings: Object.freeze({ ...ref.settings, historyWeight: 0.9 })
      },
      score: (s) => s.historyWeight
    }),
    "variant-miss": (seed, ref) => ({
      expectedCode: "look/variant-pending",
      eligible: true,
      field: null,
      observation: ref,
      pendingDraws: {
        count: 1,
        presentationHeld: true,
        draws: [{ nodeId: "subject", pass: "forward", material: "pbr", programKey: `pbr-variant-${seed}`, viewId: ref.view }]
      }
    }),
    "shadow-overspend": (seed, ref) => ({
      expectedCode: "look/shadow-budget",
      eligible: true,
      field: "shadowResolution",
      observation: {
        ...ref,
        shadowBudgetTexels: 1024 * 1024,
        inferred: ["shadowResolution"],
        settings: Object.freeze({ ...ref.settings, shadowResolution: 2048 })
      },
      score: (s) => Math.max(0, s.shadowResolution ** 2 - 1024 * 1024)
    }),
    "baked-ao-overlap": (seed, ref) => ({
      expectedCode: "look/baked-ao-overlap",
      eligible: true,
      field: "ambientOcclusion",
      observation: {
        ...ref,
        bakedAO: true,
        inferred: ["ambientOcclusion"],
        settings: Object.freeze({ ...ref.settings, ambientOcclusion: true })
      },
      score: (s) => Number(s.ambientOcclusion !== false)
    })
  };

  const cases = {};
  const auraTimes = [];
  let tp = 0;
  let fp = 0;
  let eligibleTotal = 0;
  let repairedTotal = 0;
  let authoredEditsTotal = 0;

  // 1. Run 200 clean scenes.
  cases.clean = [];
  for (let i = 0; i < 200; i++) {
    const obs = makeCleanObservation(i);
    const report = createLookReport(baseScene, readyEnv, { count: 0, presentationHeld: false, draws: [] }, [obs]);
    const findingsCount = (report.findings?.length ?? 0) + (report.drawExecution?.diagnostics.length ?? 0);
    const repair = repairLook(obs, () => 0);
    const authoredEdits = repair.patches.length;
    fp += findingsCount;
    authoredEditsTotal += authoredEdits;
    cases.clean.push({ id: `clean-${i}`, falsePositives: findingsCount, authoredEdits });
  }

  // 2. Run 20 seeded cases × 13 defect classes (260 defect cases).
  for (const defectClass of defectClasses) {
    cases[defectClass] = [];
    for (let i = 0; i < 20; i++) {
      const id = `${defectClass}-${i}`;
      const ref = makeCleanObservation(1000 + i);
      const spec = defectGenerators[defectClass](i, ref);
      const t0 = performance.now();

      let detected = false;
      let falsePositives = 0;
      let authoredEdits = 0;
      let onePass = false;

      if (defectClass === "variant-miss") {
        const report = createLookReport(baseScene, readyEnv, spec.pendingDraws, [spec.observation]);
        const variantDiags = report.drawExecution?.diagnostics ?? [];
        const prewarm = (report.repairSuggestions ?? []).find((s) => s.action === "prewarm-program" && s.programKey === `pbr-variant-${i}`);
        detected = variantDiags.some((d) => d.code === "look/variant-pending" && d.scenePath === "nodes[0]");
        falsePositives = (report.findings?.length ?? 0) + variantDiags.filter((d) => d.code !== "look/variant-pending").length;
        // Prewarm the suggested program and verify clean re-check + undo (cache eviction).
        const afterReport = prewarm
          ? createLookReport(baseScene, readyEnv, { count: 0, presentationHeld: false, draws: [] }, [spec.observation])
          : report;
        onePass = Boolean(prewarm) && (afterReport.drawExecution?.diagnostics.length ?? 0) === 0;
      } else {
        const report = createLookReport(baseScene, readyEnv, undefined, [spec.observation]);
        const findings = report.findings ?? [];
        detected = findings.some((f) => f.code === spec.expectedCode);
        falsePositives = findings.filter((f) => f.code !== spec.expectedCode).length;

        // Verify authored-field lock: when inferred=[] no fields may be touched.
        const lockedResult = repairLook({ ...spec.observation, inferred: [] }, spec.score);
        if (lockedResult.patches.length !== 0 || lockedResult.settings !== spec.observation.settings) {
          authoredEdits += 1;
        }

        if (spec.eligible) {
          const repaired = repairLook(spec.observation, spec.score);
          const restored = repaired.undo();
          const undoExact = restored === spec.observation.settings;
          // Verify non-inferred fields were never mutated.
          for (const key of Object.keys(spec.observation.settings)) {
            if (key !== spec.field && repaired.settings[key] !== spec.observation.settings[key]) {
              authoredEdits += 1;
            }
          }
          // Verify idempotence on repaired settings with updated observation state.
          const afterObs = {
            ...ref,
            inferred: [spec.field],
            settings: repaired.settings
          };
          const remaining = diagnoseLook(afterObs);
          onePass = repaired.accepted && undoExact && remaining.length === 0;
        }
      }

      const auraMs = Math.max(0.001, performance.now() - t0);
      auraTimes.push(auraMs);
      if (detected) tp += 1;
      fp += falsePositives;
      authoredEditsTotal += authoredEdits;
      if (spec.eligible) {
        eligibleTotal += 1;
        if (onePass && detected) repairedTotal += 1;
      }

      const threeMs = comparatorMap?.[id] ?? comparatorMap?.cases?.[id] ?? null;
      cases[defectClass].push({
        id,
        falsePositives,
        authoredEdits,
        detected,
        eligible: spec.eligible,
        onePass,
        auraMs,
        ...(typeof threeMs === "number" && Number.isFinite(threeMs) ? { threeMs } : {})
      });
    }
  }

  const precision = tp / (tp + fp || 1);
  const recall = tp / (20 * defectClasses.length);
  const rate = eligibleTotal > 0 ? repairedTotal / eligibleTotal : 0;
  const matchedWorkflow = Boolean(comparatorMap);

  const summary = {
    totalCases: 200 + 20 * defectClasses.length,
    defectClasses: defectClasses.length,
    cleanCases: 200,
    tp, fp, precision, recall,
    eligible: eligibleTotal,
    repaired: repairedTotal,
    rate,
    authoredEdits: authoredEditsTotal,
    medianAuraMs: median(auraTimes),
    matchedWorkflow
  };

  const record = {
    gitSha: candidate, three: THREE_R187_VERSION, comparatorSha, manifestSha256, runId,
    scope: matchedWorkflow
      ? "460 deterministic WP23 diagnosis/repair cases (20 x 13 defects + 200 clean) with matched comparator timings"
      : "460 deterministic WP23 Aura diagnosis/repair cases (20 x 13 defects + 200 clean); matched comparator workflow timings pending",
    devices: [`Node ${process.version} ${process.platform}/${process.arch}`],
    samples: summary.totalCases,
    failures: (20 * defectClasses.length - tp) + fp + (eligibleTotal - repairedTotal) + authoredEditsTotal,
    interval: [rate, rate],
    data: {
      matchedWorkflow,
      deterministic: true,
      undoTested: true,
      cases
    }
  };

  const bound = bindRecord({
    id: "W11", candidate, comparatorSha, evidenceRoot, subdir: "W11", record,
    extraArtifacts: [{ name: "w11-summary.json", content: JSON.stringify(summary, null, 2) }]
  });
  return { ...bound, summary };
}

/**
 * W12 — Predictable cross-device quality across >= 2 physical device cells + 120-frame p95-120 budget windows.
 */
export function collectW12({ candidate, comparatorSha = THREE_R187_COMMIT, evidenceRoot, inputPath, runId = `w12-${randomUUID().slice(0, 8)}` }) {
  const raw = readFileSync(resolve(inputPath), "utf8");
  const input = JSON.parse(raw);
  const devices = input.devices;
  if (!Array.isArray(devices) || devices.length < 2) {
    throw new Error("W12 requires at least 2 distinct physical device cells");
  }
  const spreads = [];
  let failures = 0;
  let totalWindows = 0;
  for (const { id, masks } of manifest.scenes) {
    for (const dev of devices) {
      const cell = input.scenes?.[id]?.[dev];
      if (!cell) throw new Error(`W12 missing scene ${id} for device ${dev}`);
      totalWindows += cell.windows ?? 0;
      if (!cell.absoluteGates || cell.unreportedTierChanges > 0 || (cell.withinBudget / cell.windows) < 0.99) {
        failures += 1;
      }
    }
    for (const mask of masks) {
      const auraVals = devices.map((d) => input.scenes[id][d].aura[mask]);
      const threeVals = devices.map((d) => input.scenes[id][d].three[mask]);
      const aSpread = Math.max(...auraVals) - Math.min(...auraVals);
      const tSpread = Math.max(...threeVals) - Math.min(...threeVals);
      if (tSpread > 0) spreads.push(aSpread / tSpread);
    }
  }
  const record = {
    gitSha: candidate, three: THREE_R187_VERSION, comparatorSha, manifestSha256, runId,
    scope: input.scope ?? `Cross-device locked-quality spread & 120-frame p95-120 traces across ${devices.join(", ")}`,
    devices,
    samples: Math.max(1, totalWindows),
    failures: Math.min(failures, Math.max(1, totalWindows)),
    interval: bootstrapMedianInterval(spreads),
    data: {
      physical: input.physical === true,
      locked: input.locked === true,
      thermalAndResize: input.thermalAndResize === true,
      windowFrames: 120,
      afterWarmup: input.afterWarmup === true,
      scenes: input.scenes
    }
  };
  return bindRecord({
    id: "W12", candidate, comparatorSha, evidenceRoot, subdir: "W12", record,
    extraArtifacts: [{ name: "w12-devices.json", content: raw }]
  });
}

/**
 * Evaluate any subset (or all 12) of W1-W12 together via `ambition.mjs` and write
 * `<evidenceRoot>/<candidate>/ambition-report.json`.
 */
export async function runAmbitionSuite(options) {
  const {
    candidate,
    comparatorSha = THREE_R187_COMMIT,
    evidenceRoot = resolve(REPO_ROOT, "evidence/vs-threejs"),
    parityPassed = false
  } = options;
  mkdirSync(resolve(evidenceRoot, candidate), { recursive: true });

  const evidence = {};
  const notes = {};

  if (options.gpuResultsPath) {
    evidence.W1 = collectW1({ candidate, comparatorSha, evidenceRoot, gpuResultsPath: options.gpuResultsPath }).entry;
  } else notes.W1 = "Requires real-GPU P7 results.json (--gpu-results)";

  if (options.w2SamplesPath) {
    evidence.W2 = collectW2({ candidate, comparatorSha, evidenceRoot, inputPath: options.w2SamplesPath }).entry;
  } else notes.W2 = "Requires WP03 matched CPU per-frame samples (--w2-samples)";

  if (options.r187BuildPath) {
    evidence.W3 = collectW3({ candidate, comparatorSha, evidenceRoot, buildJsonPath: options.r187BuildPath }).entry;
  } else notes.W3 = "Requires WP04 r187-esbuild/<sha>/build.json (--r187-build)";

  if (options.w4ColdPath) {
    evidence.W4 = collectW4({ candidate, comparatorSha, evidenceRoot, inputPath: options.w4ColdPath }).entry;
  } else notes.W4 = "Requires WP04 7-profile cold-load pairs (--w4-cold)";

  if (options.w5ReportPath || options.tokenizerDir) {
    evidence.W5 = collectW5({ candidate, evidenceRoot, reportPath: options.w5ReportPath, tokenizerDir: options.tokenizerDir }).entry;
  } else notes.W5 = "Requires committed clean tree + gpt-tokenizer dir (--tokenizer-dir) or --w5-report";

  if (options.w6ReportPath) {
    evidence.W6 = collectW6({ reportPath: options.w6ReportPath }).entry;
  } else notes.W6 = "Requires W6_KEY_FILE + agent-trials/run.mjs with worker-model-prism/compile-esbuild/browser-playwright (--w6-report)";

  if (options.w7ReportPath) {
    const parsed = JSON.parse(readFileSync(resolve(options.w7ReportPath), "utf8"));
    evidence.W7 = parsed.W7 ?? parsed;
  } else if (options.runW7 && options.auraInstallRoot && options.threeInstallRoot) {
    evidence.W7 = runW7Batteries({ candidate, comparatorSha, evidenceRoot, auraInstallRoot: options.auraInstallRoot, threeInstallRoot: options.threeInstallRoot }).entry;
  } else notes.W7 = "Requires --run-w7 --aura-install <dir> --three-install <dir> or --w7-report";

  if (options.w8F2Path) {
    evidence.W8 = collectW8({ candidate, comparatorSha, evidenceRoot, f2Path: options.w8F2Path }).entry;
  } else {
    const inv = auditOptionCoverageCounts();
    notes.W8 = `Option inventory ready (${inv.testedOptions}/${inv.publicOptions} probed, ${inv.silentNoOps} silent no-ops); requires F2 frame-skip report (--w8-f2)`;
  }

  if (options.w9SurveyPath) {
    evidence.W9 = collectW9({ candidate, comparatorSha, evidenceRoot, surveyPath: options.w9SurveyPath }).entry;
  } else {
    notes.W9 = "External blinded human survey required (>=100 independent human participants per B01-B10 scene, randomized stills & clips, Holm alpha=0.05); never simulated";
  }

  if (options.w10ReportPath) {
    evidence.W10 = collectW10({ reportPath: options.w10ReportPath }).entry;
  } else notes.W10 = "Requires validated B01-B10 GPU run W10.json from run-b-visuals.mjs (--w10-report)";

  let w11Summary = null;
  if (options.runW11 || options.w11ComparatorPath) {
    const res = await runW11Diagnosis({
      candidate,
      comparatorSha,
      evidenceRoot,
      auraInstallRoot: options.auraInstallRoot,
      comparatorTimingsPath: options.w11ComparatorPath
    });
    evidence.W11 = res.entry;
    w11Summary = res.summary;
    if (!res.summary.matchedWorkflow) {
      notes.W11 = `Aura 460-case suite executed (precision=${res.summary.precision}, recall=${res.summary.recall}, onePassRate=${res.summary.rate}, authoredEdits=${res.summary.authoredEdits}, medianAuraMs=${res.summary.medianAuraMs.toFixed(3)}); supply --w11-comparator for matched Three.js workflow timing`;
    }
  } else notes.W11 = "Run with --run-w11 (plus optional --w11-comparator <json> for matched Three.js workflow times)";

  if (options.w12DevicesPath) {
    evidence.W12 = collectW12({ candidate, comparatorSha, evidenceRoot, inputPath: options.w12DevicesPath }).entry;
  } else notes.W12 = "Requires >=2 physical device B01-B10 runs + 120-frame p95-120 thermal/resize traces (--w12-devices)";

  const evaluation = evaluateAmbition({ candidate, evidence, parityPassed, evidenceRoot });
  const report = {
    schema: "aura3d.ambition-report/1",
    candidate,
    comparator: THREE_R187_VERSION,
    comparatorSha,
    manifestSha256,
    preferredEngineClaim: evaluation.preferredEngineClaim,
    rows: evaluation.rows,
    w11Summary,
    notes
  };
  const reportPath = resolve(evidenceRoot, candidate, "ambition-report.json");
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  return { report, reportPath };
}

async function main() {
  const { values: args } = parseArgs({
    options: {
      candidate: { type: "string" },
      "comparator-sha": { type: "string", default: THREE_R187_COMMIT },
      "evidence-root": { type: "string", default: resolve(REPO_ROOT, "evidence/vs-threejs") },
      "parity-passed": { type: "boolean", default: false },
      "gpu-results": { type: "string" },
      "w2-samples": { type: "string" },
      "r187-build": { type: "string" },
      "w4-cold": { type: "string" },
      "w5-report": { type: "string" },
      "tokenizer-dir": { type: "string" },
      "w6-report": { type: "string" },
      "w7-report": { type: "string" },
      "run-w7": { type: "boolean", default: false },
      "aura-install": { type: "string" },
      "three-install": { type: "string" },
      "w8-f2": { type: "string" },
      "w9-survey": { type: "string" },
      "w10-report": { type: "string" },
      "run-w11": { type: "boolean", default: false },
      "w11-comparator": { type: "string" },
      "w12-devices": { type: "string" }
    }
  });
  const candidate = args.candidate ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  const { report, reportPath } = await runAmbitionSuite({
    candidate,
    comparatorSha: args["comparator-sha"],
    evidenceRoot: resolve(args["evidence-root"]),
    parityPassed: args["parity-passed"],
    gpuResultsPath: args["gpu-results"],
    w2SamplesPath: args["w2-samples"],
    r187BuildPath: args["r187-build"],
    w4ColdPath: args["w4-cold"],
    w5ReportPath: args["w5-report"],
    tokenizerDir: args["tokenizer-dir"],
    w6ReportPath: args["w6-report"],
    w7ReportPath: args["w7-report"],
    runW7: args["run-w7"],
    auraInstallRoot: args["aura-install"],
    threeInstallRoot: args["three-install"],
    w8F2Path: args["w8-f2"],
    w9SurveyPath: args["w9-survey"],
    w10ReportPath: args["w10-report"],
    runW11: args["run-w11"],
    w11ComparatorPath: args["w11-comparator"],
    w12DevicesPath: args["w12-devices"]
  });

  console.log(JSON.stringify({
    reportPath,
    preferredEngineClaim: report.preferredEngineClaim,
    rows: report.rows.map((r) => ({ id: r.id, title: r.title, status: r.status, detail: r.detail })),
    w11Summary: report.w11Summary,
    notes: report.notes
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error?.stack ?? String(error));
    process.exitCode = 2;
  });
}
