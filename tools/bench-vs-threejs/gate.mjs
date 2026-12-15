#!/usr/bin/env node
// Benchmark gate for the vs-three.js benchmark targets. Reads a results file produced by
// the bench harness and prints PASS / FAIL / NO-DATA for every target.
//
//   node tools/bench-vs-threejs/gate.mjs --results <results.json> --static <static-metrics.json>
//        [--gpu-results <results.json taken on a real GPU>] [--audit <capability-audit.md>]
//        [--mappings <mappings.ts>] [--extra <json>] [--candidate <commit SHA>] [--claim P1,P2,...|all] [--json <out.json>]
//
// Exit codes: 0 gate holds; 1 gate failed; 2 bad input.
//   - Every target in required-targets.json must be PASS. --claim annotates the report.
//   - Speed targets P1 to P6 are software-GL numbers unless the results file's renderer says otherwise.
//     P7 reads only --gpu-results and refuses a software renderer; without it P7 is NO-DATA and every speed
//     statement keeps the "software WebGL2" qualifier.
//   - D3 (silent no-ops) comes from --extra {"silentNoOps": <n>} (the option-coverage test count).
import ts from "typescript";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ALL_SCENES, SCENES, computeTally, networkOf } from "./harness/tally.mjs";
import { ARM_KEYS, THREE_R187_VERSION, auraRun, classifyRenderer, pickAuraArm } from "./shared/arms.mjs";
import { isHarnessReadPixels } from "./shared/console.mjs";
import { verifiedProduction } from "./production-evidence.mjs";
import { productionTargets } from "./production.mjs";
import { evaluateAmbition } from "./ambition.mjs";
import requiredTargets from "./required-targets.json" with { type: "json" };

const REPO_ROOT = resolve(import.meta.dirname, "..", "..");
export const T1_MAX_THREE_BETTER = 30;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const fmt = (v, d = 1) => (v === null || v === undefined ? "n/a" : Number(v).toLocaleString("en-US", { maximumFractionDigits: d }));

function result(id, title, target, status, measured, detail = "", basis = "") {
  return { id, title, target, status, measured, detail, basis };
}

/** One comparison "measured <= limit": NO-DATA when measured is missing. */
function atMost(id, title, target, measured, limit, unit, basis, detail = "") {
  const m = num(measured);
  if (m === null) return result(id, title, target, "NO-DATA", null, detail || "metric missing from results", basis);
  return result(id, title, target, m <= limit ? "PASS" : "FAIL", `${fmt(m, 2)}${unit}`, detail, basis);
}

/** Pull `mapping:` / `fidelity:` counts out of the codemod table without evaluating TypeScript. */
export function countCodemodRows(source) {
  const file = ts.createSourceFile("mappings.ts", source, ts.ScriptTarget.Latest);
  const arrays = [];
  for (const statement of file.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (declaration.initializer && ts.isArrayLiteralExpression(declaration.initializer)) {
          arrays.push({ name: declaration.name.getText(file), rows: declaration.initializer.elements });
        }
      }
    } else if (ts.isExpressionStatement(statement) && ts.isArrayLiteralExpression(statement.expression)) {
      arrays.push({ rows: statement.expression.elements });
    }
  }
  const table = arrays.find(a => a.name === "THREE_TO_A3D_MAPPINGS") ?? arrays[0];
  const out = { exact: 0, approximate: 0, none: 0, pending: 0 };
  for (const row of table?.rows ?? []) {
    const field = key => ts.isObjectLiteralExpression(row) && row.properties.find(
      p => ts.isPropertyAssignment(p) && p.name.text === key);
    const label = field("mapping") || field("fidelity");
    const value = label && ts.isStringLiteral(label.initializer) ? label.initializer.text : "pending";
    out[Object.hasOwn(out, value) ? value : "pending"]++;
  }
  return out;
}

// Preserve the four original C1 obligations even when an audit is shortened.
// Match the stable API names, allowing the documented TSL export count to grow.
const requiredAuditGroups = [
  ["tsl / compute / WebGPU", /^tsl\b.*\bcompute\b.*\bWebGPU\b/i],
  ["xr", /^xr$/i],
  ["React adapter", /^React adapter @aura3d\/react$/i],
  ["migrate three", /^migrate three codemod$/i],
];

/** Partial and experimental labels remain open until the capability is resolved. */
export function countUnresolvedAuditRows(markdown) {
  const rows = [];
  const counts = requiredAuditGroups.map(() => 0);
  let recognized = 0;
  for (const line of markdown.split("\n")) {
    if (!line.startsWith("|")) continue;
    const cells = line.split("|").slice(1, -1).map((c) => c.trim());
    if (cells.length < 3) continue;
    const label = cells[1].replace(/[*`]/g, "").toLowerCase();
    if (!/^(shipped|partial|experimental)\b/.test(label)) continue;
    recognized += 1;
    const name = cells[0].replace(/[*`]/g, "").replace(/\s+/g, " ").trim();
    for (const [idx, [, pattern]] of requiredAuditGroups.entries()) {
      if (pattern.test(name)) counts[idx]++;
    }
    if (!/^shipped\b/.test(label)) rows.push({ capability: cells[0], label });
  }
  const invalidGroups = requiredAuditGroups.filter((_, i) => counts[i] !== 1).map(([name]) => name);
  return { total: rows.length, unresolved: rows, rows, recognized, invalidGroups };
}

const SOFTWARE_BASIS = "software WebGL2";
const fullSha = /^[a-f0-9]{40}$/;

function requiredArms(scenes, scnames, armKeys) {
  const missing = [];
  const failed = [];
  for (const name of scnames) {
    const scene = scenes?.[name];
    for (const key of armKeys(scene?.results)) {
      const run = scene?.results?.[key];
      const label = `${name}/${key ?? "Aura3D"}`;
      if (!run) missing.push(label);
      else if (scene.failed || run.failed) failed.push(label);
    }
  }
  return { missing, failed };
}

function candidateIdentity(candidate, results, gpuResults, statics, extra) {
  const title = "Benchmark inputs identify the release candidate";
  const target = `matching commit and three.js ${THREE_R187_VERSION}`;
  if (!fullSha.test(candidate ?? "")) return result("E1", title, target, "NO-DATA", null, "supply --candidate with the full release commit SHA");

  const missing = [];
  const mismatched = [];
  const check = (label, actual, expected) => {
    if (actual === undefined || actual === null || actual === "") missing.push(label);
    else if (actual !== expected) mismatched.push(label);
  };
  const checkBuild = (label, installed) => {
    check(`${label} candidate`, installed?.gitSha, candidate);
    check(`${label} comparator`, installed?.three, THREE_R187_VERSION);
  };
  for (const [label, data, scenes] of [["software", results, ALL_SCENES], ["GPU", gpuResults, SCENES]]) {
    if (!data) { missing.push(`${label} results`); continue; }
    checkBuild(label, data?.installed);
    for (const scene of scenes) {
      const run = data?.scenes?.[scene];
      checkBuild(`${label}/${scene}`, run?.installed);
      check(`${label}/${scene} Aura3D arm`, pickAuraArm(run?.results), ARM_KEYS.auraAuto);
      check(`${label}/${scene} renderer`, run?.env?.renderer, data?.env?.renderer);
    }
  }
  check("static metrics candidate", statics?.gitSha, candidate);
  check("option coverage candidate", extra?.gitSha, candidate);
  const detail = [
    mismatched.length && `mismatched: ${mismatched.join(", ")}`,
    missing.length && `missing: ${missing.join(", ")}`
  ].filter(Boolean).join(" | ");
  const status = mismatched.length ? "FAIL" : missing.length ? "NO-DATA" : "PASS";
  return result("E1", title, target, status, candidate, detail, "benchmark provenance");
}

export function evaluateGate({ results, statics, gpuResults = null, candidate = null, auditMarkdown = null, mappingsSource = null, extra = {} }) {
  const out = [];
  const renderer = results?.env?.renderer;
  const rendererKind = classifyRenderer(renderer);
  const basis = rendererKind === "gpu" ? `real GPU (${renderer})` : rendererKind === "software" ? SOFTWARE_BASIS : "renderer unknown";
  const scene = (name) => results?.scenes?.[name]?.results;
  const aura = (name) => auraRun(scene(name) ?? {});
  const threeMsaa = (name) => scene(name)?.[ARM_KEYS.threeMsaa];
  const base = aura("baseline");
  const pbr = aura("pbr-viewer");

  out.push(atMost("P1", "Steady-state frame, one cube", "<= 5 ms", base?.totalMs?.median, 5, " ms", basis, `three.js 4x MSAA ${fmt(threeMsaa("baseline")?.totalMs?.median)} ms`));
  out.push(atMost("P2", "CPU inside frame(), one cube", "<= 0.5 ms", base?.cpuMs?.median, 0.5, " ms", basis, `three.js ${fmt(scene("baseline")?.three?.cpuMs?.median, 2)} ms`));
  out.push(atMost("P3", "Time to first frame, one cube", "<= 500 ms", base?.ttffMs?.median, 500, " ms", basis, `three.js ${fmt(scene("baseline")?.three?.ttffMs?.median)} ms`));

  const cubeDraws = num(base?.perFrame?.draws);
  const pbrDraws = num(pbr?.perFrame?.draws);
  if (cubeDraws === null || pbrDraws === null) out.push(result("P4", "Draw calls, one cube / PBR viewer", "1 / <= 25", "NO-DATA", null, "draw counts missing", basis));
  else out.push(result("P4", "Draw calls, one cube / PBR viewer", "1 / <= 25", cubeDraws <= 1 && pbrDraws <= 25 ? "PASS" : "FAIL", `${cubeDraws} / ${pbrDraws}`, "", basis));

  out.push(atMost("P5", "Requests on first load, one cube", "<= 8", networkOf(base)?.count, 8, "", basis));

  // P6: forest 10k completes, <= 5 minutes, <= 3x three.js 4x MSAA.
  {
    const forest = aura("forest");
    const comparator = threeMsaa("forest");
    const msaa = num(comparator?.totalMs?.median);
    const own = num(forest?.totalMs?.median);
    const wall = num(forest?.wallMs);
    const title = "Forest 10k completes on software GL";
    const target = "<= 5 min and <= 3x three.js 4x MSAA";
    if (!forest || forest.failed || own === null) {
      out.push(result("P6", title, target, "FAIL", "did not complete", forest?.failed ? (forest.errors ?? []).join(" | ").slice(0, 160) : "no Aura3D forest result", basis));
    } else if (comparator?.failed) {
      out.push(result("P6", title, target, "FAIL", null, "three.js 4x MSAA forest did not complete", basis));
    } else if (rendererKind !== "software" || wall === null || wall <= 0 || msaa === null || msaa <= 0 || own <= 0) {
      out.push(result("P6", title, target, "NO-DATA", null, "requires a recorded software GL wall time and both frame timings", basis));
    } else {
      const ratio = own / msaa;
      out.push(result("P6", title, target, wall <= 300000 && ratio <= 3 ? "PASS" : "FAIL", `${fmt(wall / 1000, 0)} s, ${fmt(ratio, 2)}x`, "", basis));
    }
  }

  // P7: real GPU, all five scenes, aura <= three.js 4x MSAA. Never fed from a software run.
  {
    if (!gpuResults) out.push(result("P7", "Real GPU: steady-state frame, five scenes", "<= three.js 4x MSAA on every scene", "NO-DATA", null, "no real-GPU results; speed claims keep the software WebGL2 qualifier", "real GPU"));
    else if (classifyRenderer(gpuResults?.env?.renderer) !== "gpu") out.push(result("P7", "Real GPU: steady-state frame, five scenes", "<= three.js 4x MSAA on every scene", "NO-DATA", null, `refused: renderer is ${classifyRenderer(gpuResults?.env?.renderer)} (${gpuResults?.env?.renderer ?? "none"})`, "real GPU"));
    else {
      const arms = requiredArms(gpuResults.scenes, SCENES, (sr) => [pickAuraArm(sr), ARM_KEYS.threeMsaa]);
      const per = SCENES.map((s) => {
        const sr = gpuResults.scenes?.[s]?.results;
        return { scene: s, aura: num(auraRun(sr ?? {})?.totalMs?.median), three: num(sr?.[ARM_KEYS.threeMsaa]?.totalMs?.median) };
      });
      const missing = per.filter((p) => p.aura === null || p.three === null);
      const slower = per.filter((p) => p.aura !== null && p.three !== null && p.aura > p.three);
      const status = arms.failed.length || slower.length ? "FAIL" : missing.length ? "NO-DATA" : "PASS";
      const detail = [
        arms.failed.length && `failed: ${arms.failed.join(", ")}`,
        missing.length && `missing timings: ${missing.map((p) => p.scene).join(", ")}`,
        slower.length && `slower on: ${slower.map((p) => p.scene).join(", ")}`
      ].filter(Boolean).join(" | ");
      out.push(result("P7", "Real GPU: steady-state frame, five scenes", "<= three.js 4x MSAA on every scene", status, per.map((p) => `${p.scene} ${fmt(p.aura)}/${fmt(p.three)}`).join("; "), detail, `real GPU (${gpuResults.env.renderer})`));
    }
  }

  // Q1: skinned character mean luma within 10% (same nominal lights).
  {
    const luma = results?.scenes?.["skinned-character"]?.correctness?.meanLuma;
    const t = num(luma?.three?.[0]);
    const a = num(luma?.aura?.[0]);
    if (t === null || a === null) out.push(result("Q1", "Exposure: skinned character mean luma", "within 10%", "NO-DATA", null, "mean luma missing", basis));
    else {
      const diff = Math.abs(a - t) / t;
      out.push(result("Q1", "Exposure: skinned character mean luma", "within 10%", diff <= 0.1 ? "PASS" : "FAIL", `three.js ${fmt(t)} vs Aura3D ${fmt(a)} (${fmt(diff * 100)}%)`, "", basis));
    }
  }

  // Q2: no console warnings or errors from the Aura3D side on the five bench scenes. Chrome's own readPixels driver notices come from the harness and are excluded.
  {
    const kinds = new Map();
    const missing = [];
    const failed = [];
    for (const [label, data] of [["software", results], ["GPU", gpuResults]]) {
      if (label === "GPU" && !data) continue;
      const arms = requiredArms(data?.scenes, SCENES, (sr) => [pickAuraArm(sr)]);
      missing.push(...arms.missing.map((arm) => `${label}/${arm}`));
      failed.push(...arms.failed.map((arm) => `${label}/${arm}`));
      for (const s of SCENES) {
        const run = auraRun(data?.scenes?.[s]?.results);
        if (!run) continue;
        if (!Array.isArray(run.console) || run.console.some((m) => typeof m?.type !== "string" || typeof m.text !== "string")) {
          missing.push(`${label}/${s}/console`);
          continue;
        }
        for (const m of run.console) {
          if (!/^(warning|warn|error|pageerror)$/.test(m.type) || isHarnessReadPixels(m)) continue;
          const key = `${m.type}: ${m.text.replace(/\s+/g, " ").slice(0, 60)}`;
          kinds.set(key, (kinds.get(key) ?? 0) + 1);
        }
      }
    }
    const total = [...kinds.values()].reduce((a, b) => a + b, 0);
    const status = total || failed.length ? "FAIL" : missing.length ? "NO-DATA" : "PASS";
    const detail = [
      ...[...kinds.keys()].slice(0, 4),
      failed.length && `failed: ${failed.join(", ")}`,
      missing.length && `missing: ${missing.join(", ")}`
    ].filter(Boolean).join(" | ");
    out.push(result("Q2", "Console warnings on the five bench scenes", "0", status, `${total} message(s), ${kinds.size} kind(s)`, detail, basis));
  }

  const statOf = (s) => statics?.apps?.[`${s}/aura`]?.scene;
  {
    const s = statOf("baseline");
    const status = s ? (s.loc <= 12 && s.tokens <= 210 ? "PASS" : "FAIL") : "NO-DATA";
    out.push(result("D1", "Source: hello cube lines / tokens", "<= 12 / <= 210", status, s ? `${s.loc} / ${s.tokens}` : null, status === "NO-DATA" ? "static metrics missing" : "", "source"));
  }
  {
    const s = statOf("shader-water");
    const status = s ? (s.loc <= 80 && s.tokens <= 1386 ? "PASS" : "FAIL") : "NO-DATA";
    out.push(result("D2", "Source: shader water lines / tokens", "<= 80 / <= 1,386", status, s ? `${s.loc} / ${s.tokens}` : null, status === "NO-DATA" ? "static metrics missing" : "", "source"));
  }
  out.push(atMost("D3", "Silent no-ops in the documented API", "0", extra?.silentNoOps, 0, "", "option-coverage test", "pass --extra with silentNoOps from tests/unit/agent-api/option-coverage.test.ts"));

  if (auditMarkdown === null) out.push(result("C1", "Partial and experimental audit rows", "0 unresolved", "NO-DATA", null, "audit file not found", "docs"));
  else {
    const audit = countUnresolvedAuditRows(auditMarkdown);
    const status = !audit.recognized ? "NO-DATA" : audit.unresolved.length ? "FAIL" : audit.invalidGroups.length ? "NO-DATA" : "PASS";
    const detail = audit.unresolved.map(r => r.capability);
    if (audit.invalidGroups.length) detail.unshift("missing or duplicate C1 groups: " + audit.invalidGroups.join(", "));
    out.push(result("C1", "Partial and experimental audit rows", "0 unresolved", status, `${audit.unresolved.length} of ${audit.total} unresolved`, audit.recognized ? detail.slice(0, 5).join("; ") : "no capability rows found", "docs"));
  }

  if (mappingsSource === null) out.push(result("M1", "Codemod rows approximate / none / pending", "<= 100 / <= 20 / 0", "NO-DATA", null, "mappings file not found", "source"));
  else {
    const c = countCodemodRows(mappingsSource);
    out.push(result("M1", "Codemod rows approximate / none / pending", "<= 100 / <= 20 / 0", c.exact + c.approximate + c.none + c.pending === 0 ? "NO-DATA" : c.approximate <= 100 && c.none <= 20 && c.pending === 0 ? "PASS" : "FAIL", `${c.approximate} / ${c.none} / ${c.pending}`, `exact ${c.exact}`, "source"));
  }

  const { tally, rows, totalRows } = computeTally(results, statics);
  const { missing, failed } = requiredArms(results?.scenes, ALL_SCENES, (sr) => [pickAuraArm(sr), ARM_KEYS.threePlain, ARM_KEYS.threeMsaa]);
  const unmeasured = rows.filter((r) => r.section !== "9 correctness" && r.verdict === "unmeasurable");
  const status = failed.length || tally["three.js better"] > T1_MAX_THREE_BETTER ? "FAIL" : missing.length || unmeasured.length ? "NO-DATA" : "PASS";
  const detail = [
    `Aura3D better ${tally["Aura3D better"]}, tie ${tally.tie}, unmeasurable ${tally.unmeasurable}`,
    failed.length && `failed: ${failed.join(", ")}`,
    missing.length && `missing: ${missing.join(", ")}`,
    unmeasured.length && `${unmeasured.length} required metrics unmeasured (e.g. ${unmeasured[0]?.scene}: ${unmeasured[0]?.section})`
  ].filter(Boolean).join(" | ");
  out.push(result("T1", "Benchmark tally: three.js better rows", `<= ${T1_MAX_THREE_BETTER}`, status, `${tally["three.js better"]} of ${totalRows}`, detail, basis));
  out.push(candidateIdentity(candidate, results, gpuResults, statics, extra));

  return { targets: out, tally, totalRows, basis, auraArm: pickAuraArm(scene("baseline") ?? {}) };
}

/** Missing or failing mandatory targets block every invocation. */
export function gateExitCode(targets, claims = []) {
  const byId = new Map(targets.map((t) => [t.id, t]));
  const failures = requiredTargets.filter((id) => byId.get(id)?.status !== "PASS");
  for (const { id } of targets) {
    if (byId.has(id) && targets.filter(t => t.id === id).length > 1 && !failures.includes(id)) failures.push(id);
  }
  for (const id of claims) {
    if (!byId.has(id)) failures.push(`${id} (unknown target)`);
    else if (byId.get(id).status !== "PASS" && !failures.includes(id)) failures.push(id);
  }
  return { code: failures.length ? 1 : 0, failures };
}

export function parseClaims(spec, targets) {
  if (!spec) return [];
  if (spec === "all") return targets.map((t) => t.id);
  return String(spec).split(",").map((s) => s.trim()).filter(Boolean);
}

export function formatReport(report, claims = []) {
  const lines = [`Benchmark gate (${report.basis}; Aura3D arm: ${report.auraArm ?? "none"})`, ""];
  for (const t of report.targets) {
    const claimed = claims.includes(t.id) ? " [claimed]" : "";
    lines.push(`${t.status.padEnd(7)} ${t.id.padEnd(3)} ${t.title}${claimed}`);
    lines.push(`        measured ${t.measured ?? "n/a"} | target ${t.target}${t.basis ? ` | ${t.basis}` : ""}${t.detail ? ` | ${t.detail}` : ""}`);
  }
  const count = (s) => report.targets.filter((t) => t.status === s).length;
  lines.push("", `PASS ${count("PASS")}  FAIL ${count("FAIL")}  NO-DATA ${count("NO-DATA")}`);
  return lines.join("\n");
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (!a.startsWith("--")) throw new Error(`unexpected argument ${a}`);
    const key = a.slice(2);
    const value = argv[(i += 1)];
    if (value === undefined) throw new Error(`--${key} needs a value`);
    args[key] = value;
  }
  return args;
}

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const readIfExists = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);

export function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
    if (!args.results || !args.static) throw new Error("--results and --static are required");
    if (args.candidate && !fullSha.test(args.candidate)) throw new Error("--candidate requires a full Git commit SHA");
  } catch (error) {
    console.error(`bench gate: ${error.message}`);
    return 2;
  }
  let report;
  try {
    const extra = args.extra ? readJson(resolve(args.extra)) : {};
    report = evaluateGate({
      results: readJson(resolve(args.results)),
      statics: readJson(resolve(args.static)),
      gpuResults: args["gpu-results"] ? readJson(resolve(args["gpu-results"])) : null,
      candidate: args.candidate ?? null,
      auditMarkdown: readIfExists(resolve(args.audit ?? `${REPO_ROOT}/docs/comparisons/aura3d-capability-audit.md`)),
      mappingsSource: readIfExists(resolve(args.mappings ?? `${REPO_ROOT}/packages/aura3d-cli/src/migrate-three/mappings.ts`)),
      extra
    });
    report.candidate = args.candidate ?? null;
    const evidenceRoot = resolve(args["evidence-root"] ?? REPO_ROOT + "/evidence/vs-threejs");
    report.production = productionTargets(args.candidate, verifiedProduction(args.candidate, extra.production, evidenceRoot));
    report.ambition = evaluateAmbition({ candidate: args.candidate, evidence: extra.ambition, evidenceRoot });
  } catch (error) {
    console.error(`bench gate: ${error.message}`);
    return 2;
  }
  const mandatory = [...report.targets, ...report.production];
  const outcomes = [...mandatory, ...report.ambition.rows];
  const claims = parseClaims(args.claim, outcomes);
  // Named competitive claims can add criteria but never remove production requirements.
  const { code, failures } = gateExitCode(outcomes, [...new Set([...claims, ...report.production.map(t => t.id)])]);
  console.log(formatReport({ ...report, targets: mandatory }, claims));
  for (const row of report.ambition.rows) console.log(row.id, row.status, row.title, row.detail);
  if (args.json) writeFileSync(resolve(args.json), JSON.stringify({ ...report, claims, failures, exit: code }, null, 2));
  console.log(code === 0 ? "\nGATE OK" : `\nGATE FAILED: ${failures.join(", ")}`);
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
