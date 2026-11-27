#!/usr/bin/env node
// Prepare Neon generated static-prop sources for the release optimizer:
// bind real Blender-baked AO into crate/rifle and pre-cap texture dimensions
// where the role budget requires smaller source maps. This mutates only the
// intermediate assets/optimized GLBs; originals remain under assets/idol.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(new URL('../asset-optimize/package.json', import.meta.url));
const { NodeIO } = await import(require.resolve('@gltf-transform/core'));
const { textureCompress, TextureResizeFilter } = await import(require.resolve('@gltf-transform/functions'));
const sharp = (await import(require.resolve('sharp'))).default;

const root = new URL('../../', import.meta.url).pathname;
const specs = [
  { id: 'corridorCrate', cap: 512, ao: 'tmp/neon-ao-bake/corridorCrate.ao.png' },
  { id: 'corridorPulseRifle', cap: 512, ao: 'tmp/neon-ao-bake/corridorPulseRifle.ao.png' },
  { id: 'corridorBlastDoor', cap: 1024, ao: 'tmp/neon-ao-bake/corridorBlastDoor.ao.png' },
  { id: 'corridorAlarmBeacon', cap: 128, ao: 'tmp/neon-ao-bake/corridorAlarmBeacon.ao.png' },
];
const io = new NodeIO();
const only = process.argv.length > 2 ? new Set(process.argv.slice(2)) : undefined;
for (const spec of specs) {
  if (only && !only.has(spec.id)) continue;
  const file = `${root}examples/neon-corridor-strike/assets/optimized/${spec.id}.glb`;
  const doc = await io.read(file);
  await doc.transform(textureCompress({
    encoder: sharp,
    targetFormat: 'png',
    resize: [spec.cap, spec.cap],
    resizeFilter: TextureResizeFilter.LANCZOS3,
  }));
  if (spec.ao) {
    const aoBytes = readFileSync(`${root}${spec.ao}`);
    let texture = doc.getRoot().listMaterials()[0]?.getOcclusionTexture();
    if (!texture) texture = doc.createTexture(`${spec.id}-baked-occlusion`).setMimeType('image/png');
    texture.setImage(new Uint8Array(aoBytes)).setMimeType('image/png').setName(`${spec.id}-baked-occlusion`);
    for (const material of doc.getRoot().listMaterials()) {
      material.setOcclusionTexture(texture);
      material.setOcclusionStrength(1);
    }
  }
  await io.write(file, doc);
  console.log(`${spec.id}: prepared cap=${spec.cap}${spec.ao ? ' with baked AO' : ''}`);
}
