#!/usr/bin/env node
// §6.5 truthful re-export preparation for idol assets whose committed sources are
// collapse-decimated delivery derivatives:
//   1. read <app>/assets/idol/<key>.idol.json -> game + settings
//   2. read <app>/.aura3d/fal/<game>/<key>/{idol-result,done-idol}.json -> model_glb.url
//   3. download the generator-original mesh (mesh.glb) into the gitignored work dir
//   4. re-normalize it with the EXACT generator parameters (settings.front/size/yawDeg)
//      -> mesh-normalized.glb, and report bounds + sliver ratio vs the committed asset
// Usage: node tools/retired17/prepare-raw-inputs.mjs [--only id,id] [--concurrency N]
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const only = opt('only', '').split(',').filter(Boolean);
const concurrency = Number(opt('concurrency', '4'));

// job list: id|route pairs — rebuilt from the retry manifest written by collect-reopt-failures or argv
const jobsFile = opt('jobs', 'tests/reports/retired-17-rebuild/reopt-batch/retry-jobs.json');
const jobs = JSON.parse(readFileSync(jobsFile, 'utf8')).filter((j) => !only.length || only.includes(j.id));

async function prepareOne(job) {
  const { id, route } = job;
  const provPath = join(route, 'assets/idol', `${id}.idol.json`);
  if (!existsSync(provPath)) return { id, route, error: `no provenance at ${provPath}` };
  const prov = JSON.parse(readFileSync(provPath, 'utf8'));
  const game = prov.game;
  const key = prov.key ?? id;
  const wd = join(route, '.aura3d/fal', game, key);
  if (!existsSync(wd)) return { id, route, error: `no workdir ${wd}` };
  let meshUrl, expectedSize;
  for (const jf of ['idol-result.json', 'done-idol.json']) {
    const p = join(wd, jf);
    if (existsSync(p)) {
      const r = JSON.parse(readFileSync(p, 'utf8'));
      const res = r.result ?? r;
      if (res.model_glb?.url) { meshUrl = res.model_glb.url; expectedSize = res.model_glb.file_size; break; }
    }
  }
  if (!meshUrl) return { id, route, error: 'no model_glb url in workdir json' };
  const meshPath = join(wd, 'mesh.glb');
  const normPath = join(wd, 'mesh-normalized.glb');
  const out = { id, route, wd, meshPath, normPath, meshUrl };
  // download
  if (!existsSync(meshPath) || (expectedSize && statSync(meshPath).size !== expectedSize)) {
    const dl = await run('curl', ['-sS', '--max-time', '300', '-o', meshPath, meshUrl], { timeout: 320000 }).catch((e) => ({ error: e }));
    if (dl.error) return { ...out, error: `download failed: ${String(dl.error).slice(0, 120)}` };
    if (!existsSync(meshPath) || statSync(meshPath).size < 1000000) return { ...out, error: `download too small/missing (${existsSync(meshPath) ? statSync(meshPath).size : 0}b)` };
    out.downloaded = statSync(meshPath).size;
  } else {
    out.downloaded = 0;
    out.meshBytes = statSync(meshPath).size;
  }
  // normalize (skip when fresh)
  if (!existsSync(normPath) || statSync(normPath).mtimeMs < statSync(meshPath).mtimeMs) {
    const norm = await run('npx', ['tsx', 'tools/retired17/normalize-raw.mjs', meshPath, normPath, provPath],
      { cwd: process.cwd(), timeout: 600000, maxBuffer: 4 * 1024 * 1024 }).catch((e) => ({ error: e }));
    if (norm.error) return { ...out, error: `normalize failed: ${String(norm.error).slice(0, 200)}` };
    try {
      out.normalized = JSON.parse(norm.stdout.trim().split('\n').pop()).normalized;
    } catch { out.normalizedStdout = norm.stdout.slice(-200); }
  }
  out.ready = existsSync(normPath);
  return out;
}

const results = [];
let idx = 0;
async function worker() {
  while (idx < jobs.length) {
    const job = jobs[idx++];
    const r = await prepareOne(job);
    results.push(r);
    console.log(`${r.ready ? 'ready' : 'FAIL'} ${r.id}${r.downloaded ? ` dl=${(r.downloaded / 1e6).toFixed(0)}MB` : ''}${r.error ? ` ${r.error}` : ''}`);
  }
}
await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));
writeFileSync(opt('out', 'tests/reports/retired-17-rebuild/reopt-batch/raw-input-prep.json'), JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 1));
const fails = results.filter((r) => !r.ready);
console.log(`prep done: ${results.length - fails.length}/${results.length} ready`);
process.exit(fails.length ? 1 : 0);
