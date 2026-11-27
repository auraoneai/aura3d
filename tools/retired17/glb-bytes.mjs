#!/usr/bin/env node
// Byte breakdown of a GLB: geometry vs each texture slot (baseColor, normal, ORM, occlusion, emissive).
// Usage: node tools/retired17/glb-bytes.mjs <file.glb> [...]   → one JSON line per file
import { readFileSync } from 'node:fs';

export function glbBreakdown(path) {
  const buf = readFileSync(path);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const viewBytes = (i) => gltf.bufferViews?.[i]?.byteLength ?? 0;
  const imageBytes = new Map();
  (gltf.images ?? []).forEach((img, i) => imageBytes.set(i, img.bufferView !== undefined ? viewBytes(img.bufferView) : 0));
  const texSource = (t) => {
    const tex = gltf.textures?.[t];
    if (!tex) return undefined;
    return tex.extensions?.KHR_texture_basisu?.source ?? tex.source;
  };
  const slots = {};
  const counted = new Set();
  const imageMeta = {};
  const add = (slot, info) => {
    if (!info) return;
    const src = texSource(info.index);
    if (src === undefined) return;
    const img = gltf.images[src];
    imageMeta[src] = { mimeType: img.mimeType, bytes: imageBytes.get(src) };
    if (counted.has(src)) { slots[`${slot}(shared)`] = (slots[`${slot}(shared)`] ?? 0); return; }
    counted.add(src);
    slots[slot] = (slots[slot] ?? 0) + (imageBytes.get(src) ?? 0);
  };
  for (const m of gltf.materials ?? []) {
    add('baseColor', m.pbrMetallicRoughness?.baseColorTexture);
    add('orm', m.pbrMetallicRoughness?.metallicRoughnessTexture);
    add('normal', m.normalTexture);
    add('occlusion', m.occlusionTexture);
    add('emissive', m.emissiveTexture);
  }
  const imageTotal = [...imageBytes.values()].reduce((a, b) => a + b, 0);
  const unslotted = [...imageBytes.entries()].filter(([i]) => !counted.has(i)).reduce((a, [, b]) => a + b, 0);
  if (unslotted) slots.unslotted = unslotted;
  return {
    file: path,
    fileBytes: buf.length,
    geometryAndOtherBytes: buf.length - imageTotal,
    textureBytes: imageTotal,
    slots,
    images: (gltf.images ?? []).map((img, i) => ({ i, mimeType: img.mimeType, bytes: imageBytes.get(i) })),
    extensionsUsed: gltf.extensionsUsed ?? [],
  };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  for (const f of process.argv.slice(2)) console.log(JSON.stringify(glbBreakdown(f)));
}
