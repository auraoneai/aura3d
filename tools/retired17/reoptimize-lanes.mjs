#!/usr/bin/env node
// Re-optimization lanes: correct profile per asset + --from-generated remesh/bake pre-stage.
// Dry-run by default; pass --execute to run. Lane index/count slice the job set.
// Usage: node tools/retired17/reoptimize-lanes.mjs <lane> <lanes> [--execute]
import { readFileSync, existsSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);

const routes = [
  'apps/showcase-turbo-drift-circuit','apps/aura-clash-showcase','apps/showcase-blockfall-reactor','apps/showcase-skyline-runner',
  'apps/showcase-neon-swarm','apps/showcase-aurora-lander','apps/showcase-gravity-post','apps/showcase-courier-rush',
  'apps/showcase-pulse-tunnel','apps/showcase-mech-hangar','apps/showcase-vault-breakers','apps/showcase-bank-shot',
  'apps/showcase-patrol-wing','apps/showcase-gallery-shift','apps/showcase-deep-recovery','apps/showcase-rooftop-buckets'
];

// Truthful per-asset profile assignment by design role in each game.
// Hero = player-controlled/centered. Everything else gets the appropriate non-hero profile.
function profileFor(asset) {
  const id = asset.id;
  const role = asset.role ?? '';
  if (/hero|player|courierVan[A-Z]|runnerA$|diverA$|pilotA$|fighterA$|thiefA$/i.test(id)) {
    if (role === 'vehicle') return 'hero-vehicle';
    if (role === 'character') return 'hero-character';
  }
  if (role === 'vehicle') return 'traffic-vehicle';
  if (role === 'character' || role === 'enemy') return 'npc-character';
  if (role === 'track' || role === 'world') return 'world-chunk';
  if (role === 'set-dressing' || role === 'backdrop') return 'backdrop';
  if (role === 'prop') {
    const size = asset.boundsMetadata?.size ?? asset.bounds ?? [0, 0, 0];
    const maxDim = Math.max(...size.map(Math.abs));
    return maxDim >= 1 ? 'prop-large' : 'prop-small';
  }
  return null; // unknown — needs manual review
}

const lane = Number(process.argv[2] ?? 0);
const lanes = Number(process.argv[3] ?? 4);
const execute = process.argv.includes('--execute');
mkdirSync('tests/reports/retired-17-rebuild/reopt-batch', { recursive: true });
const statusPath = `tests/reports/retired-17-rebuild/reopt-batch/lane-${lane}.jsonl`;
const log = (obj) => appendFileSync(statusPath, JSON.stringify(obj) + '\n');

const jobs = [];
for (const route of routes) {
  const mf = `${route}/aura.assets.json`;
  if (!existsSync(mf)) continue;
  const manifest = JSON.parse(readFileSync(mf, 'utf8'));
  for (const asset of manifest.assets ?? []) {
    if (asset.type !== 'model') continue;
    const derivedBytes = asset.derived?.measurements?.after?.fileBytes ?? 0;
    const overBudget = derivedBytes >= 4.5 * 1024 * 1024;
    const neverRemeshed = !(asset.derived?.steps ?? []).some((s) => s.step === 'remesh');
    const idol = asset.provenance?.sourceFamily === 'idol';
    if (!overBudget && !neverRemeshed) continue;
    if (!idol) continue; // acquired assets: remesh pre-stage doesn't apply — separate review
    const profile = profileFor(asset);
    if (!profile) continue;
    jobs.push({ route, id: asset.id, profile });
  }
}
const mine = jobs.filter((_, i) => i % lanes === lane);
console.log(`lane ${lane}: ${mine.length} of ${jobs.length} idol re-optimization jobs${execute ? ' (EXECUTE)' : ' (dry-run)'}`);
if (!execute) {
  const counts = {};
  for (const j of jobs) counts[j.profile] = (counts[j.profile] ?? 0) + 1;
  console.log('profile distribution:', JSON.stringify(counts));
  process.exit(0);
}
for (const job of mine) {
  const started = Date.now();
  try {
    const { stdout } = await run('npx', ['tsx', '--tsconfig', 'tsconfig.base.json', 'tools/asset-optimize/index.ts',
      '--ids', job.id, '--manifest', job.route, '--profile', job.profile, '--allow-local-small', '--from-generated',
      '--blender', '/opt/homebrew/bin/blender', '--report', `tests/reports/retired-17-rebuild/reopt-batch/${job.id}.json`],
      { cwd: process.cwd(), maxBuffer: 8 * 1024 * 1024, timeout: 900000, env: { ...process.env, CI: 'true' } });
    const line = stdout.split('\n').filter((l) => l.includes(job.id) && l.includes('checks=')).pop() ?? '';
    log({ ...job, ok: true, ms: Date.now() - started, line: line.trim() });
    console.log(`ok ${job.id} ${Math.round((Date.now() - started) / 1000)}s ${line.trim().slice(0, 90)}`);
  } catch (error) {
    log({ ...job, ok: false, ms: Date.now() - started, error: String(error).slice(0, 300) });
    console.log(`FAIL ${job.id} ${String(error).slice(0, 120)}`);
  }
}
console.log(`lane ${lane} complete`);
