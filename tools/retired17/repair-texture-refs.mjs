#!/usr/bin/env node
/**
 * Truthful texture-reference repair: re-derives the manifest `textures` array
 * from the actual GLB binary image inventory. Never invents entries — empty only
 * when the GLB truly has no images.
 * Usage: node tools/retired17/repair-texture-refs.mjs [--write]
 */
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const WRITE = process.argv.includes('--write');
const ROUTE_RE = /turbo|aura-clash|blockfall|skyline|neon-swarm|aurora|gravity|courier|pulse|mech|vault|bank-shot|patrol|gallery|deep-rec|rooftop|neon-corridor/;

function glbImageCount(file) {
  const buf = readFileSync(file);
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) return null;
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  return (json.images ?? []).length;
}

function* manifestPaths(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const p = path.join(dir, entry.name, 'aura.assets.json');
    if (existsSync(p)) yield p;
  }
}

let repaired = 0, untextured = 0, missingFile = 0;
for (const mf of [...manifestPaths('apps'), ...manifestPaths('examples')]) {
  if (!ROUTE_RE.test(mf)) continue;
  const manifest = JSON.parse(readFileSync(mf, 'utf8'));
  const base = path.dirname(mf);
  let dirty = false;
  for (const asset of manifest.assets ?? []) {
    if (asset.type !== 'model') continue;
    if (Array.isArray(asset.textures) && asset.textures.length > 0) continue;
    const hash = (asset.hash ?? '').replace('sha256-', '').replace('sha256:', '').slice(0, 8);
    const glb = path.join(base, 'public/aura-assets', `${asset.id}.${hash}.glb`);
    if (!existsSync(glb)) { missingFile += 1; continue; }
    const count = glbImageCount(glb);
    if (count === null) { missingFile += 1; continue; }
    if (count === 0) { untextured += 1; continue; } // genuinely untextured — leave absent, validation warning is truthful
    asset.textures = Array.from({ length: count }, (_, i) => `image-${i}`);
    dirty = true; repaired += 1;
  }
  if (dirty && WRITE) writeFileSync(mf, JSON.stringify(manifest, null, 2) + '\n');
}
console.log(JSON.stringify({ mode: WRITE ? 'write' : 'dry-run', repaired, genuinelyUntextured: untextured, fileMissing: missingFile }));
