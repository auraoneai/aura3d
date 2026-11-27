#!/usr/bin/env node
// Builds tests/reports/retired-17-rebuild/admission-gate-matrix.json from a run.sh output dir.
// 1) tools/retired17/admission-matrix/run.sh /tmp/r17-admission-<stamp>
// 2) node tools/retired17/admission-matrix/build-matrix.mjs /tmp/r17-admission-<stamp> <diagnostic|final> [--out <file>]
// Default --out is the report path above. The provenance/provenanceCorrections/attributionRequired sections are
// copied from the existing report (falls back to provenance-repair.json for corrections). Read-only on manifests.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

import { fileURLToPath } from 'node:url';
const argv = process.argv.slice(2);
const outIdx = argv.indexOf('--out');
const outArg = outIdx >= 0 ? argv.splice(outIdx, 2)[1] : undefined;
const [runDir, label] = argv;
if (!runDir || !['diagnostic', 'final'].includes(label)) { console.error('usage: build-matrix.mjs <runDir> <diagnostic|final> [--out <file>]'); process.exit(2); }
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const REPORT = path.join(REPO, 'tests/reports/retired-17-rebuild/admission-gate-matrix.json');
const provJson = path.join(REPO, 'tools/retired17/admission-matrix/provenance-repair.json');
const ROUTES = ['apps/showcase-turbo-drift-circuit', 'apps/showcase-blockfall-reactor', 'apps/showcase-skyline-runner', 'apps/showcase-neon-swarm', 'apps/showcase-aurora-lander', 'apps/showcase-gravity-post', 'apps/showcase-courier-rush', 'apps/showcase-pulse-tunnel', 'apps/showcase-mech-hangar', 'apps/showcase-vault-breakers', 'apps/showcase-bank-shot', 'apps/showcase-patrol-wing', 'apps/showcase-gallery-shift', 'apps/showcase-deep-recovery', 'apps/showcase-rooftop-buckets', 'apps/aura-clash-showcase', 'examples/neon-corridor-strike'];
const GATES = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10', 'G11'];
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));

const routes = {};
const fleet = Object.fromEntries(GATES.map((g) => [g, { pass: 0, fail: 0, warn: 0, notRun: 0 }]));
const fleetOther = { qualityBelowRelease: 0, missingFile: 0, nonGlbNotGated: 0, provenanceBlocking: 0 };
for (const r of ROUTES) {
  const n = path.basename(r);
  const routeFile = path.join(runDir, `${n}.route.json`);
  const valFile = path.join(runDir, `${n}.validate.json`);
  if (!existsSync(routeFile)) { routes[r] = { error: 'no route validate output' }; continue; }
  const rep = read(routeFile);
  const val = existsSync(valFile) ? read(valFile) : null;
  const manifest = read(path.join(REPO, r, 'aura.assets.json'));
  const byId = new Map(manifest.assets.map((a) => [a.id, a]));
  const counts = Object.fromEntries(GATES.map((g) => [g, { pass: 0, fail: 0, warn: 0, notRun: 0 }]));
  const assets = {};
  for (const a of rep.assets) {
    const entry = byId.get(a.assetId);
    const gates = {};
    for (const g of GATES) {
      const c = a.checks.find((x) => x.gate === g);
      if (!c) { gates[g] = { verdict: 'not-run', reason: entry && entry.format !== 'glb' && entry.format !== 'gltf' ? `format ${entry?.format ?? entry?.type} is not GLB; admission gates apply to GLB/glTF only` : 'no check emitted' }; counts[g].notRun++; continue; }
      gates[g] = { verdict: c.verdict, measured: c.measured ?? null, reason: c.message };
      counts[g][c.verdict === 'pass' ? 'pass' : c.verdict === 'fail' ? 'fail' : 'warn']++;
    }
    const other = a.failures.filter((f) => !/: G\d+:/.test(f) && !/^.*?: G\d+ /.test(f));
    if (a.failures.some((f) => /quality .* is below release/.test(f))) fleetOther.qualityBelowRelease++;
    if (a.failures.some((f) => /missing file/.test(f))) fleetOther.missingFile++;
    if (a.checks.length === 0) fleetOther.nonGlbNotGated++;
    const provWarnings = (val?.warnings ?? []).filter((w) => w.startsWith(`${a.assetId}: durable provenance`) || w.startsWith(`${a.assetId}: temp-path provenance`));
    if (provWarnings.length) fleetOther.provenanceBlocking++;
    assets[a.assetId] = {
      quality: a.quality ?? null, role: a.role ?? null, format: entry?.format ?? null,
      hash: entry?.hash ?? null, derivedHash: entry?.derived?.hash ?? null,
      allGatesPass: a.checks.length > 0 && a.checks.every((c) => c.verdict === 'pass'),
      gates, nonGateFailures: other, provenanceWarnings: provWarnings,
      provenanceStatus: entry?.provenance?.unresolvedReason ? 'unresolved' : (provWarnings.length ? 'incomplete' : 'complete'),
      rendererIssues: a.rendererIssues
    };
  }
  for (const g of GATES) for (const k of Object.keys(counts[g])) fleet[g][k] += counts[g][k];
  routes[r] = {
    routeOk: rep.ok, referencedAssets: rep.assets.length, gateCounts: counts,
    assetsAllGatesPass: Object.values(assets).filter((x) => x.allGatesPass).length,
    routeLevelFailures: rep.failures.filter((f) => !rep.assets.some((a) => a.failures.includes(f))),
    artDirectionIds: rep.artDirectionIds, needsGroupSheet: rep.needsGroupSheet,
    assetValidateRelease: val ? { ok: val.ok, failureCount: (val.failures ?? []).length, warningCount: (val.warnings ?? []).length } : null,
    assets
  };
}
const prov = provJson && existsSync(provJson) ? read(provJson) : null;
const manifestHashes = Object.fromEntries(ROUTES.map((r) => [r, execFileSync('shasum', ['-a', '256', path.join(REPO, r, 'aura.assets.json')], { encoding: 'utf8' }).slice(0, 64)]));
const out = {
  schema: 'aura3d.retired17.admission-gate-matrix/1',
  label,
  labelNote: label === 'diagnostic' ? 'DIAGNOSTIC: infra agent is still re-optimizing asset bytes; verdicts for G1/G2/G3/G6/G7/G9/G11 will change. Re-run on stable bytes before using as admission evidence.' : 'Run on bytes the lead declared stable.',
  generatedAt: new Date().toISOString(),
  method: 'Per route, from the route dir: `npx tsx --tsconfig <repo>/tsconfig.base.json <repo>/packages/aura3d-cli/src/cli.ts assets validate --release --route . --json` (routeGates.validateRouteAssets: read-only G1-G11 table per referenced asset) and `... assets validate --release --json` (durable provenance + release warnings). `assets admit` was NOT used: it has no dry-run and always writes the manifest and typed assets (commands/prd05/admit.ts:145-146). Manifests were sha256-checked before/after each command.',
  manifestSha256AtRun: manifestHashes,
  fleetGateCounts: fleet,
  fleetOther,
  routes
};
const prev = existsSync(REPORT) ? read(REPORT) : {};
for (const k of ['provenance', 'provenanceCorrections', 'attributionRequired']) if (prev[k]) out[k] = prev[k];
if (!out.provenanceCorrections && prov) out.provenanceCorrections = { fieldCorrections: prov.researched.corrections };

// Annotations from the infra agent's reopt-shepherd report. They never change a gate verdict;
// they record why a failing gate is a documented exception, a truthful source failure, or pending evidence.
const SHEPHERD = path.join(REPO, 'tests/reports/retired-17-rebuild/reopt-shepherd-report.json');
if (existsSync(SHEPHERD)) {
  const sh = read(SHEPHERD);
  const shAssets = Array.isArray(sh.assets) ? sh.assets : Object.values(sh.assets ?? {});
  const shById = new Map(shAssets.map((a) => [`${a.route}|${a.id}`, a]));
  const annotate = (route, id, note) => {
    const a = out.routes[route]?.assets?.[id];
    if (!a) return false;
    a.annotations = [...(a.annotations ?? []), note];
    return true;
  };
  const sliverRe = /committed source fails the sliver gate \(([\d.]+)% > 15%\)/;
  const exceptions = { source: 'tests/reports/retired-17-rebuild/reopt-shepherd-report.json truthfulExceptions + assets[].infraRun', documentedExceptions: [], truthfulSourceFailures: [], probePending: [] };
  for (const [key, a] of shById) {
    const [route, id] = key.split('|');
    const sliver = (a.infraRun?.reasons ?? []).map((r) => r.match(sliverRe)).find(Boolean);
    if (sliver) {
      const row = { route, id, gate: 'reopt sliver pre-check (>15% of triangles with min angle <10°)', measuredSliverPct: Number(sliver[1]), rawTriangles: a.infraRun.rawTriangles, input: a.infraRun.input, status: 'truthful failure: committed generator source fails the gate; current derivative kept; gate not loosened' };
      exceptions.truthfulSourceFailures.push({ ...row, inMatrix: annotate(route, id, { kind: 'truthful-source-failure', ...row }) });
    }
  }
  const te = sh.truthfulExceptions ?? {};
  const shelf = shById.get('apps/showcase-courier-rush|courierDepotShelf');
  if (te.courierDepotShelf) {
    const g7 = out.routes['apps/showcase-courier-rush']?.assets?.courierDepotShelf?.gates?.G7;
    const row = { route: 'apps/showcase-courier-rush', id: 'courierDepotShelf', gate: 'G7', verdictUnchanged: g7?.verdict ?? null, measured: g7?.measured ?? null, infraNote: te.courierDepotShelf, fileBytesAfter: shelf?.infraRun?.after?.fileBytes ?? null, status: 'documented exception: G7 still reported as fail; owner/lead decision needed to accept it' };
    exceptions.documentedExceptions.push({ ...row, inMatrix: annotate(row.route, row.id, { kind: 'documented-exception', ...row }) });
  }
  if (te.turboWheelRims) {
    for (const id of ['turboHeroCarCWheel', 'turboRivalCarAWheel']) {
      const row = { route: 'apps/showcase-turbo-drift-circuit', id, gate: 'visual (no G-gate measures it)', infraNote: te.turboWheelRims, status: 'documented visual exception: alloy rim edge artefact visible on close read; must be judged at G9 review' };
      exceptions.documentedExceptions.push({ ...row, inMatrix: annotate(row.route, row.id, { kind: 'documented-exception', ...row }) });
    }
  }
  for (const id of ['turboHeroCarCBody', 'turboRivalCarABody', 'turboHeroCarCWheel', 'turboRivalCarAWheel']) {
    const row = { route: 'apps/showcase-turbo-drift-circuit', id, evidence: 'hash-bound renderedProbe', status: 'probe-pending: remote probe run launched by lead; not counted as a failure here (no G1-G11 gate consumes it)', infraNote: te.turboCutProbes ?? null };
    exceptions.probePending.push({ ...row, inMatrix: annotate(row.route, row.id, { kind: 'probe-pending', ...row }) });
  }
  out.exceptions = exceptions;
}
const outFile = outArg ? path.resolve(outArg) : REPORT;
writeFileSync(outFile, JSON.stringify(out, null, 2) + '\n');
console.error(`wrote ${outFile}`);
console.log(JSON.stringify({ fleet, fleetOther }, null, 1));
