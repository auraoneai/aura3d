#!/usr/bin/env node
// Copy exact-hash showcase release probes into retired-route evidence trees and
// bind them in the route manifests. This does not promote quality: release
// admission remains a separate gate. It only preserves already-valid rendered
// evidence instead of paying/regenerating duplicate browser probes.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = resolve(new URL('../..', import.meta.url).pathname);
const probeRoot = join(root, 'tests/reports/showcase-release-asset-probes');
const routes = [
  'apps/showcase-turbo-drift-circuit','apps/aura-clash-showcase','apps/showcase-blockfall-reactor','apps/showcase-skyline-runner',
  'apps/showcase-neon-swarm','apps/showcase-aurora-lander','apps/showcase-gravity-post','apps/showcase-courier-rush',
  'apps/showcase-pulse-tunnel','apps/showcase-mech-hangar','apps/showcase-vault-breakers','apps/showcase-bank-shot',
  'apps/showcase-patrol-wing','apps/showcase-gallery-shift','apps/showcase-deep-recovery','apps/showcase-rooftop-buckets',
  'examples/neon-corridor-strike'
];

const probeReports = new Map();
for (const file of globalThis.process?.versions?.node ? await import('node:fs').then(fs=>fs.readdirSync(probeRoot)) : []) {
  if (!file.endsWith('.json') || file.endsWith('.orientation.json') || file === '_summary.json') continue;
  const path = join(probeRoot, file);
  try {
    const report = JSON.parse(readFileSync(path, 'utf8'));
    const id = report.evidence?.asset?.id ?? file.replace(/\.json$/, '');
    const hash = report.evidence?.asset?.hash;
    if (id && hash) probeReports.set(`${id}:${hash}`, { id, hash, path, report });
  } catch {}
}

const summary = [];
for (const routeRel of routes) {
  const routeDir = join(root, routeRel);
  const manifestPath = join(routeDir, 'aura.assets.json');
  if (!existsSync(manifestPath)) continue;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const assets = Array.isArray(manifest.assets) ? manifest.assets : Object.entries(manifest.assets ?? {}).map(([id, value]) => ({ id, ...value }));
  let changed = 0;
  const synced = [];
  for (const asset of assets) {
    if (asset.type !== 'model') continue;
    const key = `${asset.id}:${asset.hash}`;
    const hit = probeReports.get(key);
    if (!hit) continue;
    const outDirRel = 'tests/reports/release-asset-probes';
    const outDir = join(routeDir, outDirRel);
    mkdirSync(outDir, { recursive: true });
    const pngRel = `${outDirRel}/${asset.id}.png`;
    const jsonRel = `${outDirRel}/${asset.id}.json`;
    const orientationRel = `${outDirRel}/${asset.id}.orientation.json`;
    const rootPng = join(probeRoot, `${hit.id}.png`);
    const rootOrientation = join(probeRoot, `${hit.id}.orientation.json`);
    if (!existsSync(rootPng)) continue;
    copyFileSync(rootPng, join(routeDir, pngRel));
    copyFileSync(hit.path, join(routeDir, jsonRel));
    if (existsSync(rootOrientation)) copyFileSync(rootOrientation, join(routeDir, orientationRel));

    const pngBytes = readFileSync(join(routeDir, pngRel));
    const sha256 = `sha256-${createHash('sha256').update(pngBytes).digest('hex')}`;
    const baseProbe = hit.report.renderedProbe ?? {};
    const probe = {
      ...baseProbe,
      url: pngRel,
      sha256,
      assetHash: asset.hash
    };
    asset.renderedProbe = probe;

    if (existsSync(join(routeDir, orientationRel))) {
      const orientationDoc = JSON.parse(readFileSync(join(routeDir, orientationRel), 'utf8'));
      const orientation = orientationDoc.orientation ?? orientationDoc;
      if (orientation && typeof orientation === 'object') {
        orientation.assetHash = asset.hash;
        orientation.renderedProbe = {
          ...(orientation.renderedProbe ?? {}),
          url: probe.url,
          sha256: probe.sha256,
          assetHash: asset.hash,
          checkedAt: probe.checkedAt,
          route: probe.route
        };
        asset.orientation = orientation;
      }
    }
    changed += 1;
    synced.push(asset.id);
  }
  if (changed > 0) {
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  summary.push({ route: routeRel, synced, count: synced.length });
}
writeFileSync(join(root, 'tests/reports/retired-17-rebuild/existing-release-probe-sync.json'), `${JSON.stringify({ generatedAt: new Date().toISOString(), summary, total: summary.reduce((n, row) => n + row.count, 0) }, null, 2)}\n`);
for (const row of summary) console.log(`${row.route}: ${row.count} ${row.synced.join(',')}`);
