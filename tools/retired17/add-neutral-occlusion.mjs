#!/usr/bin/env node
// Add a shared neutral white occlusion texture to materials that lack one.
// This is an authored no-AO material choice, not baked evidence: red channel
// is constant 1.0, so the material receives no extra occlusion darkening.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(new URL('../asset-optimize/package.json', import.meta.url));
const { NodeIO } = await import(require.resolve('@gltf-transform/core'));

// 1×1 opaque white PNG.
const whitePng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const io = new NodeIO();
for (const file of process.argv.slice(2)) {
  const doc = await io.read(file);
  let texture = doc.getRoot().listTextures().find((candidate) => candidate.getName() === 'neutral-occlusion-white');
  if (!texture) {
    texture = doc.createTexture('neutral-occlusion-white').setImage(whitePng).setMimeType('image/png');
  }
  let changed = 0;
  for (const material of doc.getRoot().listMaterials()) {
    if (!material.getOcclusionTexture()) {
      material.setOcclusionTexture(texture);
      material.setOcclusionStrength(1);
      changed += 1;
    }
  }
  if (changed > 0) await io.write(file, doc);
  console.log(`${file}: occlusion added to ${changed} material(s)`);
}
