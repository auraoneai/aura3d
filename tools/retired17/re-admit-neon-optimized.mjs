#!/usr/bin/env node
// Re-admit Neon Corridor's locally simplified generated GLBs without dropping
// their fal/Idol provenance, generation metadata, roles, or suitability text.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const route = 'examples/neon-corridor-strike';
const manifestPath = join(route, 'aura.assets.json');
const before = JSON.parse(readFileSync(manifestPath, 'utf8'));
const ids = process.argv.length > 2 ? process.argv.slice(2) : ['corridorAlarmBeacon','corridorBlastDoor','corridorCrate','corridorPulseRifle','corridorWardenAA'];
const prior = new Map(before.assets.filter((a) => ids.includes(a.id)).map((a) => [a.id, a]));
const results = [];

for (const id of ids) {
  const old = prior.get(id);
  if (!old) throw new Error(`missing prior manifest asset ${id}`);
  const prov = old.provenance ?? {};
  const evidence = [...new Set([...(prov.evidence ?? [])])];
  const optimizedEvidence = 'assets/optimized/' + id + '.glb';
  if (!evidence.includes(optimizedEvidence)) evidence.push(optimizedEvidence);
  const localOnly = 'local-only generated asset: authored through the authenticated fal.ai Idol/HY-Motion pipeline in this repository; local generation metadata and prompts are the durable acquisition record.';
  if (!evidence.some((entry) => entry.includes('local-only generated asset'))) evidence.push(localOnly);
  const optimizationNote = 'Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required.';
  const licenseRaw = `${prov.licenseRaw ?? ''} ${optimizationNote}`.trim();
  const args = [
    'exec','aura3d','assets','add',`assets/optimized/${id}.glb`,
    '--name',id,
    '--type','model',
    '--quality','candidate',
    '--role',old.role ?? 'unknown',
    '--license',prov.license ?? 'LicenseRef-fal-idol-generated',
    '--license-name',prov.licenseName ?? 'fal.ai generated output (speridlabs/idol/max)',
    '--license-url',prov.licenseUrl ?? 'https://fal.ai/models/speridlabs/idol/max',
    '--license-raw',licenseRaw,
    '--source-page',prov.sourcePage ?? 'https://fal.ai/models/speridlabs/idol/max',
    '--author',prov.author ?? 'Generated with speridlabs/idol/max on fal.ai',
    '--source-family',prov.sourceFamily ?? 'idol',
    '--retrieved-at',prov.retrievedAt ?? new Date().toISOString(),
    '--suitability',old.suitabilityReason ?? `${id} is used as a readable generated asset in this route.`
  ];
  for (const entry of evidence) args.push('--provenance-evidence', entry);
  execFileSync('../../node_modules/.bin/tsx', ['--tsconfig','../../tsconfig.base.json','../../packages/aura3d-cli/src/cli.ts',...args.slice(2)], { cwd: route, stdio: 'pipe' });
  results.push({ id, output: 're-admitted' });
}

// `assets add` intentionally drops generation-provider internals from the
// public CLI surface. Restore the truthful durable generation records captured
// before re-admission, and annotate the optimized derivative evidence.
const after = JSON.parse(readFileSync(manifestPath, 'utf8'));
for (const asset of after.assets) {
  const old = prior.get(asset.id);
  if (!old) continue;
  if (old.provenance?.generation) {
    asset.provenance = asset.provenance ?? {};
    asset.provenance.generation = old.provenance.generation;
  }
  asset.provenance = asset.provenance ?? {};
  asset.provenance.evidence = [...new Set([...(asset.provenance.evidence ?? []), `assets/optimized/${asset.id}.glb`])];
  if (!asset.provenance.licenseRaw?.includes('decimate-generated-glb')) {
    asset.provenance.licenseRaw = `${asset.provenance.licenseRaw ?? ''} Runtime GLB simplified locally with meshoptimizer and texture resizing via tools/retired17/decimate-generated-glb.mjs; visual review and rendered probes remain required.`.trim();
  }
}
writeFileSync(manifestPath, `${JSON.stringify(after, null, 2)}\n`);
console.log(JSON.stringify({ results }, null, 2));
