#!/usr/bin/env node
// Promote Neon Corridor's five probe-evidenced optimized generated assets to
// release quality through the normal admission path while preserving durable
// provenance, generation, orientation, and hash-bound probe evidence.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const route = 'examples/neon-corridor-strike';
const manifestPath = join(route, 'aura.assets.json');
const ids = ['corridorAlarmBeacon','corridorBlastDoor','corridorCrate','corridorPulseRifle','corridorWardenAA'];
const before = JSON.parse(readFileSync(manifestPath, 'utf8'));
const prior = new Map(before.assets.filter((a) => ids.includes(a.id)).map((a) => [a.id, a]));
for (const id of ids) {
  const old = prior.get(id);
  if (!old) throw new Error(`missing prior manifest asset ${id}`);
  if (!old.renderedProbe?.assetHash || old.renderedProbe.assetHash !== old.hash) throw new Error(`${id} lacks hash-bound renderedProbe evidence`);
  const prov = old.provenance ?? {};
  const evidence = [...new Set([...(prov.evidence ?? []), `assets/optimized/${id}.glb`])];
  const args = [
    'exec','aura3d','assets','add',`assets/optimized/${id}.glb`,
    '--name',id,'--type','model','--quality','release','--role',old.role ?? 'unknown',
    '--license',prov.license ?? 'LicenseRef-fal-idol-generated',
    '--license-name',prov.licenseName ?? 'fal.ai generated output (speridlabs/idol/max)',
    '--license-url',prov.licenseUrl ?? 'https://fal.ai/models/speridlabs/idol/max',
    '--license-raw',prov.licenseRaw ?? 'Generated output; local optimized derivative.',
    '--source-page',prov.sourcePage ?? 'https://fal.ai/models/speridlabs/idol/max',
    '--author',prov.author ?? 'Generated with speridlabs/idol/max on fal.ai',
    '--source-family',prov.sourceFamily ?? 'idol',
    '--retrieved-at',prov.retrievedAt ?? new Date().toISOString(),
    '--suitability',old.suitabilityReason ?? `${id} is used as a readable generated asset in this route.`
  ];
  for (const entry of evidence) args.push('--provenance-evidence', entry);
  execFileSync('pnpm', args, { cwd: route, stdio: 'pipe' });
}
const after = JSON.parse(readFileSync(manifestPath, 'utf8'));
for (const asset of after.assets) {
  const old = prior.get(asset.id);
  if (!old) continue;
  asset.renderedProbe = old.renderedProbe;
  asset.orientation = old.orientation;
  asset.provenance = asset.provenance ?? {};
  if (old.provenance?.generation) asset.provenance.generation = old.provenance.generation;
  asset.provenance.evidence = [...new Set([...(asset.provenance.evidence ?? []), ...(old.provenance?.evidence ?? [])])];
}
writeFileSync(manifestPath, `${JSON.stringify(after, null, 2)}\n`);
execFileSync('pnpm', ['exec','aura3d','assets','typegen'], { cwd: route, stdio: 'inherit' });
console.log(JSON.stringify({ promoted: ids }, null, 2));
