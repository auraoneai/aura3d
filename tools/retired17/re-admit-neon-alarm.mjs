#!/usr/bin/env node
// Re-admit the procedurally generated Neon alarm beacon with truthful CC0
// local provenance (NOT fal/Idol — this asset is authored by
// tools/retired17/generate-neon-alarm-beacon.py in this repository).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const route = 'examples/neon-corridor-strike';
const manifestPath = join(route, 'aura.assets.json');
const before = JSON.parse(readFileSync(manifestPath, 'utf8'));
const old = before.assets.find((a) => a.id === 'corridorAlarmBeacon');
if (!old) throw new Error('missing corridorAlarmBeacon');
const evidence = [...new Set([...(old.provenance?.evidence ?? [])])];
for (const entry of [
  'assets/optimized/corridorAlarmBeacon.glb',
  'tools/retired17/generate-neon-alarm-beacon.py',
  'local-only generated asset: authored procedurally in this repository by tools/retired17/generate-neon-alarm-beacon.py with Blender-generated PBR textures; the generator script and output GLB are the durable acquisition record.',
]) if (!evidence.includes(entry)) evidence.push(entry);
const args = [
  'assets','add','assets/optimized/corridorAlarmBeacon.glb',
  '--name','corridorAlarmBeacon','--type','model','--quality','candidate','--role',old.role ?? 'prop',
  '--license','CC0-1.0','--license-name','CC0 1.0 Universal','--license-url','https://creativecommons.org/publicdomain/zero/1.0/',
  '--license-raw','Procedurally authored in-repository (Blender Python); no third-party content.',
  '--source-page','https://github.com/auraoneai/aura3d/blob/main/tools/retired17/generate-neon-alarm-beacon.py',
  '--author','AuraOne procedural asset pipeline','--source-family','local-procedural',
  '--retrieved-at',old.provenance?.retrievedAt ?? new Date().toISOString(),
  '--suitability',old.suitabilityReason ?? 'Wall-mounted alarm beacon prop procedurally authored for the Neon Corridor Strike route.'
];
for (const entry of evidence) args.push('--provenance-evidence', entry);
execFileSync('../../node_modules/.bin/tsx', ['--tsconfig','../../tsconfig.base.json','../../packages/aura3d-cli/src/cli.ts',...args], { cwd: route, stdio: 'pipe' });
const after = JSON.parse(readFileSync(manifestPath, 'utf8'));
const asset = after.assets.find((a) => a.id === 'corridorAlarmBeacon');
asset.provenance = asset.provenance ?? {};
asset.provenance.evidence = [...new Set([...(asset.provenance.evidence ?? []), ...evidence])];
writeFileSync(manifestPath, `${JSON.stringify(after, null, 2)}\n`);
console.log('alarm re-admitted with CC0 local-procedural provenance');
