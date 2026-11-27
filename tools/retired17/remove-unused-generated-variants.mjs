#!/usr/bin/env node
/** Remove generated skinned alternate rigs that are admitted but never referenced by gameplay source.
 * They otherwise force release validation to certify unused defective idols. This edits manifests only;
 * byte pruning is a separate explicit `assets prune` step. */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const removals = new Map(Object.entries({
  'apps/showcase-skyline-runner': ['skylineRunnerB', 'skylineRunnerC'],
  'apps/showcase-courier-rush': ['courierRunnerB'],
  'apps/showcase-deep-recovery': ['deepDiverB'],
  'apps/showcase-gallery-shift': ['galleryGuardB', 'galleryThiefB'],
  'apps/showcase-mech-hangar': ['mechPilotB'],
  'apps/showcase-rooftop-buckets': ['rooftopDefenderB', 'rooftopShooterB'],
  'examples/neon-corridor-strike': ['corridorWardenAB', 'corridorWardenAC', 'corridorWardenBA', 'corridorWardenBB'],
}));

let changed = 0;
for (const [app, ids] of removals) {
  const file = join(app, 'aura.assets.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  const before = manifest.assets.length;
  const missing = [];
  for (const id of ids) if (!manifest.assets.some((asset) => asset.id === id)) missing.push(id);
  if (missing.length) throw new Error(`${app}: expected unused ids missing from manifest: ${missing.join(', ')}`);
  manifest.assets = manifest.assets.filter((asset) => !ids.includes(asset.id));
  if (manifest.assets.length !== before - ids.length) throw new Error(`${app}: unexpected removal count`);
  writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  changed += ids.length;
  console.log(`${app}: removed ${ids.length} unused generated alternates (${before} -> ${manifest.assets.length})`);
}
console.log(`removed ${changed} unused generated alternates from manifests; run typegen/validate before pruning bytes`);
