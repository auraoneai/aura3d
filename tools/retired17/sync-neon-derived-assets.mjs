#!/usr/bin/env node
// Copy the exact derived Neon GLB variants referenced by optimized route
// typegen into every runtime public asset root used by local/dev/prod wrappers.
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const root = resolve(new URL('../..', import.meta.url).pathname);
const example = join(root, 'examples/neon-corridor-strike');
const manifest = JSON.parse(readFileSync(join(example, 'aura.assets.json'), 'utf8'));
const targets = [
  join(example, 'public/aura-assets'),
  join(root, 'apps/showcase-neon-corridor-strike/public/aura-assets'),
  join(root, 'public/aura-assets'),
];
let copied = 0;
const missing = [];
for (const asset of manifest.assets ?? []) {
  const derived = asset.derived;
  if (!derived) continue;
  for (const url of [derived.url, derived.mobileUrl, derived.collisionUrl]) {
    if (!url) continue;
    const rel = url.replace(/^\/aura-assets\//, '');
    const sourcePath = derived.outputPath && url === derived.url
      ? join(example, derived.outputPath)
      : join(example, 'public/aura-assets', rel);
    if (!existsSync(sourcePath)) {
      missing.push(`${asset.id}:${url}`);
      continue;
    }
    for (const target of targets) {
      const out = join(target, rel);
      mkdirSync(dirname(out), { recursive: true });
      copyFileSync(sourcePath, out);
      copied += 1;
    }
  }
}
console.log(JSON.stringify({ copied, missing }, null, 2));
if (missing.length) process.exitCode = 1;
