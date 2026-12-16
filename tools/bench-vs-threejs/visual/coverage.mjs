#!/usr/bin/env node
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { requirements as expectedRequirements, registerRows } from "./requirements.mjs";
import { formatCsv } from "../../parity/csv.mjs";
import { archiveSet } from "../archives.mjs";
import { THREE_R187_VERSION } from "../shared/arms.mjs";
import { loadValidatedReleasePlan } from "../../release/exact-release-plan.mjs";

const root = resolve(import.meta.dirname, "../../..");
export const MATRIX_BLOB = "722b2ead64ce4e7f3eb651307b0801ada8e1589b";
const matrixFields = ["area", "group", "capability", "threejs_reference", "status", "aura3d_reference", "gap", "effort", "value"];
const gitSha = /^[a-f0-9]{40}$/;
const sha256 = /^[a-f0-9]{64}$/;
const hasText = (value) => typeof value === "string" && value.trim().length > 0;
const textList = (value) => Array.isArray(value) && value.length > 0 && value.every(hasText);
const values = (value) => Array.isArray(value) ? value : [];
const closed = new Set(["existing-verified", "implemented-verified", "audit-corrected"]);
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function frozenInventory() {
  const register = registerRows();
  if (register.length !== 798 || register.some((row) => matrixFields.some((field) => !Object.hasOwn(row, field)))) {
    throw new Error("unexpected parity source register shape");
  }
  const matrix = Buffer.from(formatCsv([matrixFields, ...register.map((row) => matrixFields.map((field) => row[field]))]));
  const blob = createHash("sha1").update(`blob ${matrix.length}\0`).update(matrix).digest("hex");
  if (blob !== MATRIX_BLOB) throw new Error(`frozen matrix differs: ${blob}`);
  return register.map((row, i) => {
    const id = `R187-${String(i + 1).padStart(3, "0")}`;
    if (row.id !== id) throw new Error(`${id}: source register changed its frozen row`);
    const original = Object.fromEntries(matrixFields.map((field) => [field, row[field]]));
    return { id, original, source: row, requirement: row.change, workPackage: row.work_package, owner: row.owner };
  });
}

export function seedLedger(inventory, candidate, scope = expectedRequirements()) {
  const children = new Map(scope.rows.map(row => [row.id, row.children]));
  const unresolved = ({id, requirement}) => ({id, requirement, disposition:"unresolved"});
  if (!gitSha.test(candidate ?? "")) throw new Error("expected a full Git candidate SHA");
  return {
    candidate,
    matrixBlob: MATRIX_BLOB,
    obligations: scope.obligations.map(unresolved),
    rows: inventory.map((row) => ({ ...structuredClone(row), disposition: "unresolved",
      children: children.get(row.id).map(unresolved) }))
  };
}

function indexed(rows, label, problems) {
  const index = new Map();
  for (const row of values(rows)) {
    if (!hasText(row?.id)) problems.push(`${label}: blank ID`);
    else if (index.has(row.id)) problems.push(`${label}: duplicate ID ${row.id}`);
    else index.set(row.id, row);
  }
  return index;
}

const validCell = (cell) => hasText(cell?.backend) && hasText(cell.platform);
const cellKey = (cell) => JSON.stringify([cell.backend, cell.platform]);
const receiptFields = [
  "backend", "platform", "candidate", "lockfileSha256", "tarballSetSha256", "comparator",
  "testId", "status", "command", "fixtureSha256", "browser", "os", "gpu", "driver",
  "viewport", "quality", "timestamp"
];

function validMeasurement(value) {
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "boolean") return true;
  if (typeof value === "string") return hasText(value);
  if (!value || typeof value !== "object") return false;
  const items = Object.values(value);
  return items.length > 0 && items.every(validMeasurement);
}

function checkEvidence(entry, scope, identity, readArtifact, problems) {
  const id = entry.id;
  const required = new Map();
  for (const cell of values(scope.requiredCells)) {
    if (!validCell(cell) || required.has(cellKey(cell))) problems.push(`${id}: invalid or duplicate required cell`);
    else required.set(cellKey(cell), cell);
  }
  if (!required.size && entry.disposition !== "audit-corrected") problems.push(`${id}: no required test cells registered`);
  const assigned = values(entry.testIds);
  const measured = new Set();
  if (new Set(assigned).size !== assigned.length) problems.push(id + ": duplicate assigned test ID");
  const passed = new Set();
  const seen = new Set();
  for (const evidence of values(entry.evidence)) {
    if (!validCell(evidence)) {
      problems.push(`${id}: evidence has no backend/platform cell`);
      continue;
    }
    const key = cellKey(evidence);
    const label = `${id} ${evidence.backend}/${evidence.platform}`;
    const testCell = JSON.stringify([key, evidence.testId]);
    if (seen.has(testCell)) problems.push(`${label}: duplicate test cell`);
    seen.add(testCell);
    if (evidence.backend !== "CPU" && /swiftshader|llvmpipe|software rasterizer|lavapipe|microsoft basic render/i.test(evidence.gpu)) {
      problems.push(`${label}: software renderer in physical cell`);
      continue;
    }
    if (evidence.candidate !== identity.candidate || evidence.lockfileSha256 !== identity.lockfileSha256 ||
        evidence.tarballSetSha256 !== identity.tarballSetSha256 || evidence.comparator !== THREE_R187_VERSION) {
      problems.push(`${label}: evidence identity mismatch`);
      continue;
    }
    if (evidence.status === "unsupported" && !required.has(key)) {
      if (!hasText(evidence.reason) || !hasText(evidence.capabilityProbe)) {
        problems.push(`${label}: optional unsupported cell requires a reason and capability probe`);
      }
      continue;
    }
    const viewport = evidence.viewport;
    const valid = textList(evidence.command) && hasText(evidence.fixtureSha256) && sha256.test(evidence.fixtureSha256) &&
      [evidence.browser, evidence.os, evidence.gpu, evidence.driver, evidence.quality].every(hasText) &&
      [viewport?.width, viewport?.height, viewport?.dpr].every((n) => Number.isFinite(n) && n > 0) &&
      hasText(evidence.timestamp) && Number.isFinite(Date.parse(evidence.timestamp)) && assigned.includes(evidence.testId);
    if (!valid) {
      problems.push(`${label}: incomplete evidence metadata`);
      continue;
    }
    let artifact;
    try {
      if (hasText(evidence.artifact) && sha256.test(evidence.artifactSha256 ?? "")) {
        const bytes = readArtifact(evidence.artifact, identity.candidate);
        if (hash(bytes) === evidence.artifactSha256) artifact = bytes;
      }
    } catch {
      // The error below identifies the affected row and cell.
    }
    if (artifact === undefined) {
      problems.push(`${label}: missing or mismatched artifact`);
      continue;
    }
    let receipt;
    try {
      receipt = JSON.parse(artifact.toString());
    } catch {
      // A hashed artifact must also be a readable receipt.
    }
    if (receipt?.requirementId !== id || !receiptFields.every((field) => isDeepStrictEqual(receipt[field], evidence[field]))) {
      problems.push(`${label}: receipt does not match evidence`);
    } else if (receipt.status === "pass") {
      if (identity.strict) {
        try {
          const input = readArtifact(receipt.input);
          const output = readArtifact(receipt.output, identity.candidate);
          const result = JSON.parse(output.toString());
          if (!input.length || hash(input) !== evidence.fixtureSha256 || hash(output) !== receipt.outputSha256 ||
              result.testId !== evidence.testId || result.requirementId !== id ||
              result.candidate !== identity.candidate || result.status !== "pass" ||
              result.lockfileSha256 !== identity.lockfileSha256 || result.tarballSetSha256 !== identity.tarballSetSha256 ||
              result.comparator !== THREE_R187_VERSION || result.fixtureSha256 !== evidence.fixtureSha256 ||
              !isDeepStrictEqual(result.backend, evidence.backend) || result.platform !== evidence.platform ||
              !values(result.assertions).length || !result.assertions.every(a => hasText(a.name) &&
                validMeasurement(a.expected) && validMeasurement(a.actual) &&
                (a.tolerance === undefined ? isDeepStrictEqual(a.actual, a.expected)
                  : [a.tolerance, a.actual, a.expected].every(Number.isFinite) &&
                    a.tolerance >= 0 && Math.abs(a.actual - a.expected) <= a.tolerance))) {
            throw new Error("invalid measurement");
          }
        } catch {
          problems.push(`${label}: missing or invalid raw fixture, output or assertions`);
          continue;
        }
      }
      passed.add(key);
      measured.add(evidence.testId);
    }
    else problems.push(`${label}: evidence status is ${receipt.status ?? "missing"}`);
  }
  for (const [key, cell] of required) {
    if (!passed.has(key)) problems.push(`${id}: missing passing result for ${cell.backend}/${cell.platform}`);
  }
  for (const testId of assigned) {
    if (!measured.has(testId)) problems.push(id + ": no verified result for assigned test " + testId);
  }
  if (!passed.size) problems.push(`${id}: no verified passing evidence`);
}

function isIncluded(commit, candidate) {
  if (commit === candidate) return true;
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", commit, candidate], { cwd: root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

export function validateCoverage({ inventory, requirements, ledger, identity, readArtifact }) {
  const problems = [];
  const commits = new Map();
  // The release catalog is an object. Never let a shortened inventory turn
  // off its child/obligation checks. Array scopes are focused fixture slices.
  const strict = inventory.length === 798 || !Array.isArray(requirements);
  if (strict) {
    const original = frozenInventory();
    if (!isDeepStrictEqual(inventory, original)) problems.push("inventory differs from frozen register");
    inventory = original;
  }
  const expected = indexed(inventory, "inventory", problems);
  if (strict) {
    const frozen = expectedRequirements();
    if (!isDeepStrictEqual(requirements, frozen)) problems.push("requirements differ from pinned catalogs");
    requirements = frozen.rows;
    identity = { ...identity, strict: true };
    const other = indexed(ledger?.obligations, "obligations", problems);
    for (const scope of frozen.obligations) {
      const item = other.get(scope.id);
      if (!item || item.requirement !== scope.requirement || !closed.has(item.disposition) || !textList(item.testIds)) {
        problems.push(scope.id + ": missing or unresolved obligation");
      } else {
        if (item.disposition === "audit-corrected" && !hasText(item.correction)) problems.push(scope.id + ": missing audit correction");
        checkEvidence(item, scope, identity, readArtifact, problems);
      }
      other.delete(scope.id);
    }
    for (const id of other.keys()) problems.push("unknown obligation " + id);
  }
  const scopes = indexed(requirements, "requirements", problems);
  const rows = indexed(ledger?.rows, "ledger", problems);
  if (!gitSha.test(identity?.candidate ?? "") || !sha256.test(identity?.lockfileSha256 ?? "") ||
      !sha256.test(identity?.tarballSetSha256 ?? "")) {
    problems.push("expected candidate, lockfile SHA-256 and tarball set SHA-256");
  }
  if (ledger?.matrixBlob !== MATRIX_BLOB || ledger?.candidate !== identity?.candidate) problems.push("ledger identity mismatch");
  for (const id of [...rows.keys(), ...scopes.keys()]) if (!expected.has(id)) problems.push(`unknown row ${id}`);
  for (const [id, baseline] of expected) {
    const row = rows.get(id);
    if (!row) { problems.push(`missing row ${id}`); continue; }
    if (["original", "source", "owner", "workPackage", "requirement"].some(field => !isDeepStrictEqual(row[field], baseline[field]))) {
      problems.push(`${id}: frozen row identity or content differs`);
    }
    if (strict && baseline.original.status === "na" && !hasText(row.applicabilityRationale)) {
      problems.push(id + ": missing applicability rationale");
    }
    const scope = scopes.get(id);
    const children = indexed(row.children, id, problems);
    const requiredChildren = indexed(scope?.children, `${id} required children`, problems);
    for (const child of requiredChildren.keys()) {
      if (!child.startsWith(`${id}/`) || !hasText(child.slice(id.length + 1))) {
        problems.push(`${id}: child ID ${child} must be scoped to its parent`);
      }
    }
    for (const child of children.keys()) if (!requiredChildren.has(child)) problems.push(`${id}: unexpected child ${child}`);
    for (const child of requiredChildren.keys()) if (!children.has(child)) problems.push(`${id}: missing child ${child}`);
    if (!closed.has(row.disposition)) {
      problems.push(`${id}: ${row.disposition === "unresolved" ? "unresolved" : "blank or invalid disposition"}`);
      continue;
    }
    if (!Array.isArray(scope?.children) || !Array.isArray(scope?.requiredCells)) {
      problems.push(`${id}: required children and cells have not been registered`);
      continue;
    }
    if (![row.requirement, row.workPackage, row.owner, row.publicApi].every(hasText) ||
        !hasText(row.implementationCommit) || !gitSha.test(row.implementationCommit) || !textList(row.testIds) ||
        !textList(row.documentation) || !textList(row.migration)) {
      problems.push(`${id}: incomplete closure metadata`);
    }
    if (identity?.strict && hasText(row.implementationCommit) && gitSha.test(row.implementationCommit) && gitSha.test(identity.candidate ?? "")) {
      const commit = row.implementationCommit;
      if (!commits.has(commit)) commits.set(commit, isIncluded(commit, identity.candidate));
      if (!commits.get(commit)) problems.push(`${id}: implementation commit is outside the candidate history`);
    }
    if (row.disposition === "audit-corrected" && !hasText(row.correction)) problems.push(`${id}: missing audit correction`);
    if (row.disposition === "audit-corrected" || scope.requiredCells.length || !requiredChildren.size) {
      checkEvidence(row, scope, identity ?? {}, readArtifact, problems);
    }
    for (const [childId, childScope] of requiredChildren) {
      const child = children.get(childId);
      if (!child) continue;
      if (child.requirement !== childScope.requirement || !hasText(child.requirement) || !closed.has(child.disposition) ||
          !Array.isArray(childScope.requiredCells) || !textList(child.testIds)) {
        problems.push(`${childId}: incomplete child closure`);
        continue;
      }
      if (child.disposition === "audit-corrected" && !hasText(child.correction)) problems.push(`${childId}: missing audit correction`);
      checkEvidence(child, childScope, identity ?? {}, readArtifact, problems);
    }
  }
  return problems;
}

function readArtifact(path, candidate) {
  if (!hasText(path) || isAbsolute(path) || path.includes("\\") || path.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error("artifact path must be repository-relative and canonical");
  }
  const realRoot = realpathSync(root);
  const expected = resolve(realRoot, path);
  const file = realpathSync(expected);
  // Source fixtures can be tracked files. Results must be produced in this
  // candidate's evidence tree, with no aliases into an older run.
  if (candidate && (!path.startsWith(`evidence/vs-threejs/${candidate}/`) || file !== expected)) {
    throw new Error("result artifact is outside the candidate evidence tree");
  }
  const within = relative(realRoot, file);
  if (within === ".." || within.startsWith("../") || within.startsWith("..\\") || isAbsolute(within)) throw new Error("artifact is outside the repository");
  return readFileSync(file);
}

function candidateIdentity(planPath) {
  const candidate = execFileSync("git", ["rev-parse", "--verify", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const lockfileSha256 = hash(readFileSync(resolve(root, "pnpm-lock.yaml")));
  const plan = loadValidatedReleasePlan(root, resolve(planPath));
  if (!plan?.packOnly || plan.dryRun || plan.commit !== candidate || plan.source?.commit !== candidate ||
      plan.lockfileSha256 !== lockfileSha256 || plan.source?.lockfileSha256 !== lockfileSha256) {
    throw new Error("closure requires a pack-only release plan for the current candidate and lockfile");
  }
  const archives = archiveSet(plan.packages);
  return { candidate, lockfileSha256, tarballSetSha256: hash(JSON.stringify(archives)) };
}

// Counts describe submitted dispositions only. A failed validation never
// promotes a claimed disposition to an installed-candidate acceptance.
export function dispositionCounts(inventory, ledger) {
  const duplicates = new Set();
  const rows = new Map();
  for (const row of values(ledger?.rows)) {
    if (rows.has(row?.id)) duplicates.add(row?.id);
    rows.set(row?.id, row);
  }
  const byOwner = new Map();
  const totals = {};
  for (const { id, owner } of inventory) {
    const claimed = rows.get(id)?.disposition;
    const key = duplicates.has(id) ? "duplicate" : !rows.has(id) ? "missing"
      : closed.has(claimed) || claimed === "unresolved" ? claimed : "invalid";
    const counts = byOwner.get(owner) ?? {};
    counts[key] = (counts[key] ?? 0) + 1;
    byOwner.set(owner, counts);
    totals[key] = (totals[key] ?? 0) + 1;
  }
  return { totals, byOwner: Object.fromEntries(byOwner) };
}

function main(args) {
  const { values: options } = parseArgs({ args, options: {
    ledger: { type: "string" }, candidate: { type: "string" }, seed: { type: "boolean" },
    requirements: { type: "string" }, "candidate-plan": { type: "string" }, report: { type: "string" }
  } });
  if (!options.ledger) throw new Error("--ledger is required");
  if (!options.seed && (!options.requirements || !options["candidate-plan"])) {
    throw new Error("--requirements and --candidate-plan are required");
  }
  const inventory = frozenInventory();
  const identity = options["candidate-plan"] ? candidateIdentity(options["candidate-plan"]) : null;
  if (identity && options.candidate !== undefined && options.candidate !== identity.candidate) {
    throw new Error("--candidate does not match the verified pack-only candidate");
  }
  const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
  const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
  const ledger = options.seed ? seedLedger(inventory, identity?.candidate ?? options.candidate) : readJson(options.ledger);
  const dispositions = dispositionCounts(inventory, ledger);
  if (options.seed) {
    writeJson(options.ledger, ledger);
    console.log(`Seeded ${inventory.length} unresolved rows at ${options.ledger}`);
    console.log(JSON.stringify({ candidate: ledger.candidate, dispositions }));
    return 0;
  }
  const problems = validateCoverage({
    inventory, ledger, requirements: readJson(options.requirements), identity, readArtifact
  });
  const summary = { ...identity, comparator: THREE_R187_VERSION, ok: problems.length === 0, dispositions };
  if (options.report) {
    const rerun = ["node", "tools/bench-vs-threejs/visual/coverage.mjs", "--ledger", options.ledger,
      "--requirements", options.requirements, "--candidate-plan", options["candidate-plan"]];
    const failures = problems.map(observed => {
      const match = observed.match(/^((?:R187-\d{3}|WP\d{2})[^ :]*)(?: ([^ :]+\/[^ :]+))?:/);
      const missing = observed.match(/missing passing result for (.+)$/);
      return { requirement: match?.[1] ?? "inventory", cell: match?.[2] ?? missing?.[1] ?? null, observed,
        expected: "Complete pinned requirement and passing candidate evidence", rerun };
    });
    writeJson(options.report, { ...summary, failures });
  }
  for (const problem of problems) console.error(problem);
  console.log(JSON.stringify(summary));
  console.log(problems.length ? `Parity closure failed with ${problems.length} issue(s)` : `Validated closure for ${inventory.length} rows`);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`parity coverage: ${error.message}`);
    process.exitCode = 2;
  }
}
