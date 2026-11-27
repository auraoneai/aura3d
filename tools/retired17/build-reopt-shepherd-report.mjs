#!/usr/bin/env node
// Builds tests/reports/retired-17-rebuild/reopt-shepherd-report.json from on-disk evidence:
//   - reopt-batch/lane-*.jsonl (the original 117-asset reopt denominator, last row per id)
//   - reopt-shepherd/results.jsonl (infra re-runs, last row per id)
//   - reopt-shepherd/deletions.jsonl (every deleted hashed GLB)
//   - live manifests (current derived block per asset) + a G1–G11 evaluation per shipped asset
// Usage: node tools/retired17/build-reopt-shepherd-report.mjs [--no-gates]
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

const base = 'tests/reports/retired-17-rebuild';
const lastById = (lines) => { const m = new Map(); for (const r of lines) if (r.id) m.set(r.id, r); return m; };
const readJsonl = (p) => existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];

const laneRows = readdirSync(join(base, 'reopt-batch')).filter((f) => /^lane-\d+\.jsonl$/.test(f)).flatMap((f) => readJsonl(join(base, 'reopt-batch', f)));
const lanes = lastById(laneRows);
const shepherd = lastById(readJsonl(join(base, 'reopt-shepherd/results.jsonl')));
const deletions = readJsonl(join(base, 'reopt-shepherd/deletions.jsonl'));
const withGates = !process.argv.includes('--no-gates');

const ids = new Map();
for (const [id, r] of lanes) ids.set(id, r.route);
for (const [id, r] of shepherd) ids.set(id, r.route);

function gates(route, id) {
  try {
    const out = execFileSync('npx', ['tsx', '--tsconfig', 'tsconfig.base.json', 'tools/retired17/gate-asset.mts', route, id], { encoding: 'utf8', maxBuffer: 16 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
    const row = JSON.parse(out.trim().split('\n').pop())[0];
    return Object.fromEntries((row.checks ?? []).map((c) => [c.gate, c.verdict === 'fail' ? `fail: ${c.message}` : c.verdict]));
  } catch (e) { return { error: String(e).slice(0, 200) }; }
}

const assets = [];
for (const [id, route] of [...ids].sort((a, b) => a[0].localeCompare(b[0]))) {
  const lane = lanes.get(id);
  const s = shepherd.get(id);
  const entry = JSON.parse(readFileSync(join(route, 'aura.assets.json'), 'utf8')).assets.find((a) => a.id === id);
  const d = entry?.derived;
  const row = {
    id, route,
    originalReopt: lane ? { ok: lane.ok, profile: lane.profile, failure: lane.ok ? undefined : 'sliver pre-check (>15% tris min angle <10°) — see reopt-batch/<id>.json' } : undefined,
    infraRun: s ? {
      status: s.status, profile: s.profile, previousProfile: s.previousProfile, input: s.input,
      method: s.flags?.includes('remesh-skipped:skinned') ? 'skinned: meshopt index-only simplify (no Blender)' : s.remesh?.method ? `quadriflow ${s.remesh.method}` : undefined,
      textureMax: s.textureMax, rawTriangles: s.rawTriangles,
      before: s.before, after: s.after, reasons: s.reasons,
      attempts: s.attempts?.map((a) => ({ textureMax: a.textureMax, remesh: a.remesh?.method, triangles: a.after?.triangles, fileBytes: a.after?.fileBytes, G7: a.gates?.G7, reasons: a.reasons?.length ? a.reasons : undefined })),
    } : undefined,
    current: d ? { outputPath: d.outputPath, mobileUrl: d.mobileUrl, profile: d.profile, triangles: d.measurements?.after?.triangles, fileBytes: d.measurements?.after?.fileBytes } : undefined,
  };
  if (withGates && d) row.gatesNow = gates(route, id);
  row.finalStatus = s ? (s.status === 'ok' ? 'ok (re-derived by infra)' : `failed: ${(s.reasons ?? []).join('; ')}`) : lane?.ok ? 'ok (original reopt, not re-run)' : 'failed (original reopt sliver pre-check, not re-run)';
  assets.push(row);
}

const report = {
  schema: 'aura3d.r17.reopt-shepherd/1',
  writtenBy: 'infra',
  generatedAt: new Date().toISOString(),
  denominator: { originalUniqueAssets: lanes.size, originalOk: [...lanes.values()].filter((r) => r.ok).length, originalFailed: [...lanes.values()].filter((r) => !r.ok).length, rowsInReport: assets.length },
  method: {
    sliverRemedy: 'Generator-original Idol model_glb (.aura3d/fal/<game>/<key>/mesh-normalized.glb, re-normalized with the recorded generator params) fed via the optimizer --input-override; the --from-generated sliver pre-check is unchanged and runs on that input.',
    remeshFix: 'tools/asset-optimize/blender/remesh_quadriflow.py: Blender 5.2.1 QuadriFlow returns CANCELLED on dense generator meshes; the old script ignored it and exported the unremeshed input. Now checked; on refusal it retries from a pristine copy pre-reduced (collapse ×16/×8/×4 target, then voxel 64/48/32) and QuadriFlow rebuilds topology; exits 3 if every step is refused. The method is recorded per asset. The in-pipeline sliver re-check runs on the remeshed output.',
    skinFix: 'Skinned inputs skip QuadriFlow and the Blender bake (they stripped skins and duplicated clips as .001); reduced with index-only meshopt simplify. New hard failure in optimizeGLB: output skins and sorted clip names must equal the source (main + mobile).',
    g7: 'Texture-cap ladder per profile max → /2 → … → 256 (never the budget); an attempt that regresses any previously-passing G-gate (incl. G2 texel density) is rolled back.',
    shipRule: 'Ship only when: optimizer has no error, post-remesh sliver re-check passes, optimizer G1 passes, admission G1 passes, and no gate that passed before now fails. Otherwise the previous derived block is restored and the attempt’s files removed.',
    lock: '/tmp/a3d-rea.lock (mkdir) held per optimize job; 15 s yield between jobs.',
  },
  deletions: { count: deletions.length, bytes: deletions.reduce((n, d) => n + d.bytes, 0), files: deletions },
  assets,
};
writeFileSync(join(base, 'reopt-shepherd-report.json'), JSON.stringify(report, null, 1) + '\n');
console.log(`wrote ${base}/reopt-shepherd-report.json: ${assets.length} assets, ${deletions.length} deletions`);
