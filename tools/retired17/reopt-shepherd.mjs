#!/usr/bin/env node
// Reopt shepherd: re-optimize idol assets from the generator-original mesh
// (<route>/.aura3d/fal/<game>/<key>/mesh-normalized.glb via --input-override),
// one GPU job at a time under the shared mkdir lock /tmp/a3d-rea.lock.
//
// Ship rule per asset (sliver gate and G-gates untouched):
//   - optimizer row has no error (the --from-generated sliver pre-check passed),
//   - the in-pipeline sliver re-check on the remeshed doc did not flag `sliver-ratio-fail`,
//   - optimizer G1 passes for the requested profile,
//   - the CLI admission table (G1–G11, tools/retired17/gate-asset.mts) has no
//     failing gate that the previous derived passed (no regression).
// Otherwise the previous `derived` block is restored and only the files this run
// wrote are removed; the row is recorded as failed.
//
// Usage: node tools/retired17/reopt-shepherd.mjs <jobs.json> [--out <results.jsonl>]
//   jobs.json: [{ id, route, profile }]
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync, rmSync, rmdirSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
const run = promisify(execFile);

const args = process.argv.slice(2);
const jobsPath = args[0];
const outIdx = args.indexOf('--out');
const outPath = outIdx >= 0 ? args[outIdx + 1] : 'tests/reports/retired-17-rebuild/reopt-shepherd/results.jsonl';
const reportDir = 'tests/reports/retired-17-rebuild/reopt-shepherd';
mkdirSync(reportDir, { recursive: true });
const LOCK = '/tmp/a3d-rea.lock';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Lock ownership: only remove the lock while THIS process holds it, on normal
// release, crash (uncaught error / unhandled rejection), exit, SIGINT, SIGTERM
// or SIGHUP, so a killed run never orphans /tmp/a3d-rea.lock for other agents.
let lockHeld = false;
const releaseLock = () => { if (!lockHeld) return; lockHeld = false; try { rmdirSync(LOCK); } catch {} };
process.on('exit', releaseLock);
for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
  process.on(sig, () => { releaseLock(); console.error(`reopt-shepherd: ${sig}, lock released`); process.exit(code); });
}
process.on('uncaughtException', (e) => { releaseLock(); console.error('reopt-shepherd: uncaught', e); process.exit(1); });
process.on('unhandledRejection', (e) => { releaseLock(); console.error('reopt-shepherd: unhandled rejection', e); process.exit(1); });

async function withLock(fn) {
  for (;;) {
    try { mkdirSync(LOCK); lockHeld = true; break; } catch { await sleep(2000); }
  }
  try { return await fn(); } finally { releaseLock(); }
}

// Triangle count straight from the GLB JSON chunk (indices accessor counts).
function glbTriangles(path) {
  const fd = openSync(path, 'r');
  const head = Buffer.alloc(20);
  readSync(fd, head, 0, 20, 0);
  const jsonLen = head.readUInt32LE(12);
  const json = Buffer.alloc(jsonLen);
  readSync(fd, json, 0, jsonLen, 20);
  closeSync(fd);
  const gltf = JSON.parse(json.toString('utf8'));
  let tris = 0;
  for (const mesh of gltf.meshes ?? []) for (const p of mesh.primitives ?? []) {
    const acc = gltf.accessors[p.indices ?? p.attributes.POSITION];
    tris += Math.floor(acc.count / 3);
  }
  return tris;
}

function readEntry(route, id) {
  const m = JSON.parse(readFileSync(join(route, 'aura.assets.json'), 'utf8'));
  return m.assets.find((a) => a.id === id);
}

function restoreDerived(route, id, derived) {
  const p = join(route, 'aura.assets.json');
  const m = JSON.parse(readFileSync(p, 'utf8'));
  const a = m.assets.find((x) => x.id === id);
  if (derived === undefined) delete a.derived; else a.derived = derived;
  writeFileSync(p, `${JSON.stringify(m, null, 2)}\n`);
}

function derivedFiles(d) {
  if (!d) return [];
  return [d.outputPath, d.mobileUrl && `public${d.mobileUrl}`, d.collisionUrl && `public${d.collisionUrl}`].filter(Boolean);
}

async function gates(route, id) {
  const { stdout } = await run('npx', ['tsx', '--tsconfig', 'tsconfig.base.json', 'tools/retired17/gate-asset.mts', route, id], { maxBuffer: 16 * 1024 * 1024, timeout: 600000 });
  const row = JSON.parse(stdout.trim().split('\n').pop())[0];
  return row.checks ?? [];
}

const jobs = JSON.parse(readFileSync(jobsPath, 'utf8'));
const YIELD_MS = Number(process.env.REOPT_YIELD_MS ?? 15000);
let jobIndex = 0;
for (const job of jobs) {
  if (jobIndex++ > 0) await sleep(YIELD_MS); // let lane agents' GPU self-checks take the lock between jobs
  // GPU window: while /tmp/reopt-shepherd.pause exists (contents = ISO end time), do not take the lock.
  for (;;) {
    let until = 0;
    try { until = Date.parse(readFileSync('/tmp/reopt-shepherd.pause', 'utf8').trim()) || 0; } catch { break; }
    if (Date.now() >= until) break;
    console.log(`paused for GPU window until ${new Date(until).toISOString()}`);
    await sleep(Math.min(30000, until - Date.now()));
  }
  const { id, route, profile } = job;
  if (job.fallbackFor) {
    const prior = readFileSync(outPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.id === job.fallbackFor).pop();
    if (prior?.status === 'ok') { console.log(`skip ${id} fallback (primary ok)`); continue; }
  }
  console.log(`start ${jobIndex}/${jobs.length} ${id} ${new Date().toISOString()}`);
  const started = Date.now();
  const entry = readEntry(route, id);
  // job.noOverride: optimize the manifest `source` (e.g. skinned *.animated.glb rigs
  // whose clips live only in the source) instead of the raw generator mesh.
  let overrideRel = entry.source;
  // job.input === 'committed': optimize the committed manifest source with the
  // normal §6.3 pipeline (no --from-generated, no remesh/bake) — used when the
  // generator-original mesh has no UVs. The sliver gate still applies: the
  // committed source must itself pass it (checked below) or the job fails.
  const committed = job.input === 'committed';
  if (!job.noOverride && !committed) {
    const prov = JSON.parse(readFileSync(join(route, 'assets/idol', `${id}.idol.json`), 'utf8'));
    overrideRel = `.aura3d/fal/${prov.game}/${prov.key ?? id}/mesh-normalized.glb`;
  }
  const rec = { id, route, profile, previousProfile: entry.derived?.profile, input: overrideRel, at: new Date().toISOString() };
  if (!existsSync(join(route, overrideRel))) {
    appendFileSync(outPath, JSON.stringify({ ...rec, status: 'failed', reason: `missing raw input ${overrideRel}` }) + '\n');
    console.log(`FAIL ${id} missing raw input`);
    continue;
  }
  rec.rawTriangles = glbTriangles(join(route, overrideRel));
  if (committed) {
    const { stdout: gs } = await run('npx', ['tsx', '--tsconfig', 'tsconfig.base.json', 'tools/retired17/geom-sanity.mts', join(route, entry.source)], { maxBuffer: 4 << 20, timeout: 300000 });
    rec.committedSourceSliverPct = JSON.parse(gs.trim().split('\n').filter((l) => l.startsWith('{')).pop()).sliverPct;
    if (rec.committedSourceSliverPct > 15) {
      appendFileSync(outPath, JSON.stringify({ ...rec, status: 'failed', reasons: [`committed source fails the sliver gate (${rec.committedSourceSliverPct}% > 15%)`] }) + '\n');
      console.log(`FAIL ${id} committed source sliver ${rec.committedSourceSliverPct}%`);
      continue;
    }
  }
  const prevDerived = entry.derived;
  rec.before = { outputPath: prevDerived?.outputPath, triangles: prevDerived?.measurements?.after?.triangles, fileBytes: prevDerived?.measurements?.after?.fileBytes };
  let prevChecks = [];
  if (prevDerived) {
    try { prevChecks = await gates(route, id); } catch (e) { rec.prevGateError = String(e).slice(0, 200); }
  }
  const reportPath = join(reportDir, `${id}.json`);
  const prevPass = new Set(prevChecks.filter((c) => c.verdict === 'pass').map((c) => c.gate));
  // Texture-cap ladder (G7 remediation via the role profile's texture size, never the budget):
  // profile max first, then halve down to TEXTURE_FLOOR. G2 (texel density) is part of the
  // regression check, so a cap that blurs below the texel floor cannot ship.
  const PROFILE_MAX = { 'hero-character': 2048, 'hero-vehicle': 2048, 'npc-character': 1024, 'crowd-character': 512, 'traffic-vehicle': 1024, 'prop-large': 1024, 'prop-small': 512, backdrop: 2048, weapon: 1024, product: 2048 };
  const TEXTURE_FLOOR = 256;
  const caps = [];
  for (let c = job.textureMax ?? PROFILE_MAX[profile] ?? 1024; c >= TEXTURE_FLOOR; c /= 2) caps.push(c);
  rec.attempts = [];
  let shipped = null;
  let lastReasons = [];
  let fallbackCap = null;
  for (let ci = 0; ci < caps.length; ci++) {
    const cap = caps[ci];
    const att = { textureMax: cap };
    let stdout = '';
    let optimizeError;
    await withLock(async () => {
      try {
        ({ stdout } = await run('npx', ['tsx', '--tsconfig', 'tsconfig.base.json', 'tools/asset-optimize/index.ts',
          '--ids', id, '--manifest', route, '--profile', profile, '--allow-local-small',
          ...(committed ? [] : ['--from-generated', '--blender', '/opt/homebrew/bin/blender', '--input-override', `${id}=${overrideRel}`]),
          '--texture-max', String(cap), ...(job.reduce ? ['--reduce', job.reduce] : []), ...(job.textureCodec ? ['--texture-codec', job.textureCodec] : []), ...(job.normalMax ? ['--normal-max', String(job.normalMax)] : []), ...(job.remeshTargetScale ? ['--remesh-target-scale', String(job.remeshTargetScale)] : []), '--report', reportPath],
          { maxBuffer: 32 * 1024 * 1024, timeout: 1800000, env: { ...process.env, CI: 'true' } }));
      } catch (e) {
        optimizeError = (e.stderr || e.message || String(e)).toString().split('\n').filter((l) => /ERROR|Error|refused|sliver/.test(l)).slice(-3).join(' | ').slice(0, 400);
        stdout = e.stdout ?? '';
      }
    });
    const remeshLine = stdout.split('\n').find((l) => l.startsWith('remesh: method=')) ?? '';
    att.remesh = remeshLine ? Object.fromEntries(remeshLine.replace('remesh: ', '').split(' ').map((kv) => kv.split('='))) : undefined;
    let row;
    try { row = JSON.parse(readFileSync(reportPath, 'utf8')).rows.find((r) => r.id === id); } catch {}
    const flags = row?.flags ?? [];
    att.flags = flags;
    const after = readEntry(route, id).derived;
    const wroteNew = after && after.outputPath !== prevDerived?.outputPath;
    att.after = after && wroteNew ? { outputPath: after.outputPath, triangles: after.measurements?.after?.triangles, fileBytes: after.measurements?.after?.fileBytes, mobileUrl: after.mobileUrl } : undefined;
    const reasons = [];
    if (optimizeError || row?.error) reasons.push(`optimizer: ${row?.error ?? optimizeError}`);
    if (!row?.error && !optimizeError) {
      if (flags.includes('sliver-ratio-fail')) reasons.push('post-remesh sliver re-check failed');
      if (!flags.some((f) => committed || f.startsWith('remesh:quadriflow') || f === 'remesh:simplify-uv-preserving' || f === 'remesh-skipped:skinned')) reasons.push('remesh did not run');
      const g1 = row?.checks?.find((c) => c.gate === 'G1');
      if (g1?.verdict !== 'pass') reasons.push(`optimizer G1 ${g1?.message ?? 'missing'}`);
    }
    let newChecks = [];
    if (!reasons.length && wroteNew) {
      newChecks = await gates(route, id);
      const regressions = newChecks.filter((c) => c.verdict === 'fail' && prevPass.has(c.gate));
      if (regressions.length) reasons.push(`gate regression: ${regressions.map((c) => c.message).join('; ')}`);
      const admG1 = newChecks.find((c) => c.gate === 'G1');
      if (admG1?.verdict === 'fail') reasons.push(`admission ${admG1.message}`);
      // Shading guard: a remeshed derivative that is far more flat-shaded than its
      // source renders as faceted shards (lead review 2026-11-26). Fail it.
      try {
        const { stdout: fs1 } = await run('npx', ['tsx', '--tsconfig', 'tsconfig.base.json', 'tools/retired17/flat-shading.mts', join(route, entry.source), join(route, after.outputPath)], { maxBuffer: 4 << 20, timeout: 300000 });
        const [srcFlat, outFlat] = fs1.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l).flatShadedPct);
        att.flatShaded = { source: srcFlat, output: outFlat };
        if (outFlat !== null && srcFlat !== null && outFlat > Math.max(25, srcFlat + 15)) reasons.push(`faceted output: ${outFlat}% flat-shaded tris vs ${srcFlat}% in source`);
      } catch (e) { reasons.push(`shading check error: ${String(e).slice(0, 120)}`); }
      // World-size guard: derived world extent (quantization/IBM-aware) must be
      // within 2% of the manifest boundsMetadata.size per axis (remesh+bake
      // derivatives shipped 7–19× oversize before this check existed).
      try {
        const want = entry.boundsMetadata?.size;
        if (want) {
          const { stdout: we } = await run('npx', ['tsx', '--tsconfig', 'tsconfig.base.json', 'tools/retired17/world-extent.mts', join(route, after.outputPath)], { maxBuffer: 4 << 20, timeout: 300000 });
          const got = JSON.parse(we.trim().split('\n').filter((l) => l.startsWith('{')).pop()).size;
          att.worldSize = { derived: got, manifest: want };
          const bad = got.some((v, k) => Math.abs(v - want[k]) > Math.max(0.02 * Math.max(...want), 1e-3));
          if (bad) reasons.push(`world size ${got.join('x')} vs manifest ${want.join('x')} (>2%)`);
        }
      } catch (e) { reasons.push(`world size check error: ${String(e).slice(0, 120)}`); }
    }
    att.gates = Object.fromEntries(newChecks.map((c) => [c.gate, c.verdict]));
    att.gateFailures = newChecks.filter((c) => c.verdict === 'fail').map((c) => c.message);
    att.reasons = reasons;
    rec.attempts.push(att);
    const g7Pass = att.gates.G7 === 'pass' || att.gates.G7 === 'waived-by-role';
    const finalCap = ci === caps.length - 1 || cap === fallbackCap;
    if (!reasons.length && (g7Pass || finalCap)) {
      shipped = { att, after, newChecks };
      break;
    }
    if (!reasons.length) fallbackCap = cap; // valid but over G7: a smaller cap may fit
    // Not shipping this attempt: restore the previous derived block, drop this attempt's files.
    if (wroteNew) {
      const keep = new Set(derivedFiles(prevDerived));
      for (const f of derivedFiles(after)) if (!keep.has(f)) rmSync(join(route, f), { force: true });
      restoreDerived(route, id, prevDerived);
    }
    lastReasons = reasons;
    // Hard failures (sliver/remesh/optimizer/G1) do not depend on texture size: stop the ladder.
    if (reasons.some((r) => !r.startsWith('gate regression'))) break;
    // Texel density regressed at this cap: smaller caps only get blurrier. Re-run the last valid cap and ship it.
    if (reasons.some((r) => r.includes('G2')) && fallbackCap !== null) { caps.splice(ci + 1, caps.length, fallbackCap); continue; }
  }
  rec.gatesBefore = Object.fromEntries(prevChecks.map((c) => [c.gate, c.verdict]));
  if (shipped) {
    rec.status = 'ok';
    rec.textureMax = shipped.att.textureMax;
    rec.remesh = shipped.att.remesh;
    rec.flags = shipped.att.flags;
    rec.after = shipped.att.after;
    rec.gatesAfter = shipped.att.gates;
    rec.gateMessagesAfter = shipped.att.gateFailures;
    rec.supersededFiles = derivedFiles(prevDerived).filter((f) => !derivedFiles(shipped.after).includes(f));
  } else {
    rec.status = 'failed';
    rec.reasons = lastReasons;
  }
  rec.ms = Date.now() - started;
  appendFileSync(outPath, JSON.stringify(rec) + '\n');
  console.log(`${rec.status === 'ok' ? 'ok  ' : 'FAIL'} ${id} [${profile}${rec.textureMax ? `@${rec.textureMax}` : ''}] raw=${rec.rawTriangles} remesh=${rec.remesh?.method ?? '-'} tris ${rec.before.triangles ?? '-'}->${rec.after?.triangles ?? '-'} bytes ${rec.before.fileBytes ?? '-'}->${rec.after?.fileBytes ?? '-'} G7=${rec.gatesAfter?.G7 ?? '-'} ${Math.round(rec.ms / 1000)}s ${(rec.reasons ?? []).join(' | ').slice(0, 160)}`);
}
