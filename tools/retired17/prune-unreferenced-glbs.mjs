#!/usr/bin/env node
// Prune hashed derived-GLB copies that nothing references (infra, retired-17).
// A file in <route>/public/aura-assets named <id>.<hash8>[.mobile|.collision].glb is kept
// when its basename appears in ANY of: <route>/aura.assets.json, <route>/src/** (incl. typegen
// modules), <route>/tests/**, <route>/index.html, <route>/*.{ts,js,mjs,json}, or repo-wide
// tests/browser, tools/ and evidence/ text files (rg). Everything else is deleted and logged
// (route, file, bytes, sha256) to tests/reports/retired-17-rebuild/reopt-shepherd/deletions.jsonl.
// Dry-run unless --execute. Usage: node tools/retired17/prune-unreferenced-glbs.mjs <route> [...] [--execute]
import { readFileSync, readdirSync, statSync, rmSync, appendFileSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const execute = args.includes('--execute');
const routes = args.filter((a) => !a.startsWith('--'));
const log = 'tests/reports/retired-17-rebuild/reopt-shepherd/deletions.jsonl';
const HASHED = /\.[0-9a-f]{8}(\.mobile|\.collision)?\.glb$/;

function textOf(paths) {
  const existing = paths.filter((p) => existsSync(p));
  if (!existing.length) return '';
  try {
    return execFileSync('rg', ['--no-ignore', '-o', '-I', '--no-filename', '-g', '!node_modules', '-g', '!dist', '-g', '!**/public/aura-assets/**', '-g', '!*.glb', '-e', '[A-Za-z0-9_-]+\\.[0-9a-f]{8}(\\.mobile|\\.collision)?\\.glb', ...existing], { encoding: 'utf8', maxBuffer: 256 << 20 });
  } catch (e) { if (e.status === 1) return ''; throw e; }
}

const summary = [];
for (const route of routes) {
  const dir = join(route, 'public/aura-assets');
  const manifest = readFileSync(join(route, 'aura.assets.json'), 'utf8');
  const routeFiles = readdirSync(route).filter((f) => /\.(ts|js|mjs|json|html)$/.test(f)).map((f) => join(route, f));
  const refs = new Set(textOf([join(route, 'src'), join(route, 'tests'), ...routeFiles, 'tests/browser', 'tools', 'evidence']).split('\n').filter(Boolean));
  let kept = 0, keptBytes = 0, del = 0, delBytes = 0;
  const deleted = [];
  for (const f of readdirSync(dir)) {
    if (!HASHED.test(f)) continue;
    const p = join(dir, f);
    const bytes = statSync(p).size;
    if (manifest.includes(f) || refs.has(f)) { kept++; keptBytes += bytes; continue; }
    const sha256 = createHash('sha256').update(readFileSync(p)).digest('hex');
    deleted.push({ route, file: `public/aura-assets/${f}`, bytes, sha256 });
    del++; delBytes += bytes;
    if (execute) {
      rmSync(p);
      appendFileSync(log, JSON.stringify({ route, file: `public/aura-assets/${f}`, bytes, sha256, reason: 'hashed copy referenced by no manifest field, route src/tests/config, or repo tests/tools/evidence', at: new Date().toISOString() }) + '\n');
    }
  }
  summary.push({ route, execute, kept, keptBytes, deleted: del, deletedBytes: delBytes, files: deleted.map((d) => `${basename(d.file)} ${d.bytes}`) });
}
console.log(JSON.stringify(summary, null, 1));
