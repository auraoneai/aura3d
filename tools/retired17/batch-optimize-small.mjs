#!/usr/bin/env node
// Batch-optimize all sub-5MB model assets across retired-17 routes (sanctioned --allow-local-small lane).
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
const lane = Number(process.argv[2] ?? 0);
const lanes = Number(process.argv[3] ?? 3);
mkdirSync('tests/reports/retired-17-rebuild/optimize-batch', { recursive: true });
const statusPath = `tests/reports/retired-17-rebuild/optimize-batch/lane-${lane}.jsonl`;
const log = (obj) => appendFileSync(statusPath, JSON.stringify(obj) + '\n');
const jobs = [];
for (const route of routes) {
  const mf = `${route}/aura.assets.json`;
  if (!existsSync(mf)) continue;
  const manifest = JSON.parse(readFileSync(mf, 'utf8'));
  for (const asset of manifest.assets ?? []) {
    if (asset.type !== 'model') continue;
    if ((asset.sizeBytes ?? 0) >= 5 * 1024 * 1024) continue;
    if (asset.derived?.url) continue; // already optimized
    jobs.push({ route, id: asset.id });
  }
}
const mine = jobs.filter((_, i) => i % lanes === lane);
console.log(`lane ${lane}: ${mine.length} assets of ${jobs.length} total`);
for (const job of mine) {
  const started = Date.now();
  try {
    const { stdout } = await run('npx', ['tsx', '--tsconfig', 'tsconfig.base.json', 'tools/asset-optimize/index.ts',
      '--ids', job.id, '--manifest', job.route, '--allow-local-small', '--report', `tests/reports/retired-17-rebuild/optimize-batch/${job.id}.json`],
      { cwd: process.cwd(), maxBuffer: 8 * 1024 * 1024, timeout: 600000 });
    const line = stdout.split('\n').filter((l) => l.includes(job.id) && l.includes('checks=')).pop() ?? '';
    log({ ...job, ok: true, ms: Date.now() - started, line: line.trim() });
    console.log(`ok ${job.id} ${Math.round((Date.now() - started) / 1000)}s ${line.trim().slice(0, 90)}`);
  } catch (error) {
    log({ ...job, ok: false, ms: Date.now() - started, error: String(error).slice(0, 300) });
    console.log(`FAIL ${job.id} ${String(error).slice(0, 120)}`);
  }
}
console.log(`lane ${lane} complete`);
