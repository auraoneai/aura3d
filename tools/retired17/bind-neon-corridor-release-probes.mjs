#!/usr/bin/env node
// Bind remotely generated Neon Corridor probe PNG/JSON artifacts into the
// route manifest. This only records evidence; it does not promote quality.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(new URL('../..', import.meta.url).pathname);
const routeDir = join(root, 'examples/neon-corridor-strike');
const sourceDir = join(root, 'tests/reports/neon-corridor-strike/release-asset-probes');
const outRel = 'tests/reports/release-asset-probes';
const outDir = join(routeDir, outRel);
const manifestPath = join(routeDir, 'aura.assets.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
mkdirSync(outDir, { recursive: true });

const bound = [];
const missing = [];
for (const asset of manifest.assets ?? []) {
  if (asset.type !== 'model') continue;
  const sourceJson = join(sourceDir, `${asset.id}.json`);
  const sourcePng = join(sourceDir, `${asset.id}.png`);
  if (!existsSync(sourceJson) || !existsSync(sourcePng)) {
    missing.push(asset.id);
    continue;
  }
  const report = JSON.parse(readFileSync(sourceJson, 'utf8'));
  if (!report.renderedProbe || report.renderedProbe.assetHash !== asset.hash) {
    throw new Error(`probe hash mismatch for ${asset.id}: ${report.renderedProbe?.assetHash ?? 'missing'} != ${asset.hash}`);
  }
  const pngRel = `${outRel}/${asset.id}.png`;
  const jsonRel = `${outRel}/${asset.id}.json`;
  const orientationRel = `${outRel}/${asset.id}.orientation.json`;
  copyFileSync(sourcePng, join(routeDir, pngRel));
  copyFileSync(sourceJson, join(routeDir, jsonRel));
  const pngBytes = readFileSync(join(routeDir, pngRel));
  const sha256 = `sha256-${createHash('sha256').update(pngBytes).digest('hex')}`;
  asset.renderedProbe = {
    ...report.renderedProbe,
    url: pngRel,
    sha256,
    assetHash: asset.hash
  };
  const sourceOrientation = join(sourceDir, `${asset.id}.orientation.json`);
  if (existsSync(sourceOrientation)) {
    copyFileSync(sourceOrientation, join(routeDir, orientationRel));
    const orientationDoc = JSON.parse(readFileSync(join(routeDir, orientationRel), 'utf8'));
    const orientation = orientationDoc.orientation ?? orientationDoc;
    orientation.assetHash = asset.hash;
    orientation.renderedProbe = {
      ...(orientation.renderedProbe ?? {}),
      url: asset.renderedProbe.url,
      sha256: asset.renderedProbe.sha256,
      assetHash: asset.hash,
      checkedAt: asset.renderedProbe.checkedAt,
      route: asset.renderedProbe.route
    };
    asset.orientation = {
      ...(asset.orientation ?? {}),
      ...orientation,
      forwardAxis: orientation.forwardAxis ?? asset.orientation?.forwardAxis,
      upAxis: orientation.upAxis ?? asset.orientation?.upAxis,
      messages: [
        ...new Set([
          ...(asset.orientation?.messages ?? []),
          ...(orientation.messages ?? [])
        ])
      ]
    };
  }
  bound.push(asset.id);
}
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify({ bound, missing }, null, 2));
if (missing.length > 0) process.exitCode = 1;
