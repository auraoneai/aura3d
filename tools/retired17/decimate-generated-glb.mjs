#!/usr/bin/env node
// Lossily simplify generated Idol GLBs for runtime use while preserving skins,
// animation clips, UVs and textures. This is a route-source optimization step;
// official derived/admission evidence remains a separate gate.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, simplify, textureCompress, unpartition, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { ensureFiniteTangents } from './glb-tangents.mjs';
import { dirname, resolve } from 'node:path';

function triangles(doc) {
  let total = 0;
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices();
      total += Math.floor((indices ? indices.getCount() : prim.getAttribute('POSITION')?.getCount() ?? 0) / 3);
    }
  }
  return total;
}

export async function decimateGlb({ input, output, targetTriangles, textureSize = 1024, error = 1 }) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.readBinary(new Uint8Array(readFileSync(input)));
  const before = triangles(doc);
  if (before <= targetTriangles) {
    writeFileSync(output, readFileSync(input));
    return { input, output, before, after: before, ratio: 1, unchanged: true };
  }
  const ratio = Math.max(0.02, targetTriangles / before);
  await doc.transform(
    weld({ overwrite: false }),
    simplify({ simplifier: MeshoptSimplifier, ratio, error }),
    prune(),
    textureCompress({ encoder: sharp, resize: [textureSize, textureSize], quality: 88 }),
    unpartition()
  );
  const after = triangles(doc);
  const tangents = ensureFiniteTangents(doc, { regenerateExisting: true });
  const bytes = await io.writeBinary(doc);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, Buffer.from(bytes));
  return { input, output, before, after, ratio, bytes: bytes.byteLength, tangents };
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) {
  const [input, output, target, tex] = process.argv.slice(2);
  if (!input || !output || !target) {
    console.error('usage: decimate-generated-glb.mjs <in.glb> <out.glb> <targetTriangles> [textureSize]');
    process.exit(2);
  }
  const result = await decimateGlb({ input, output, targetTriangles: Number(target), textureSize: Number(tex ?? 1024) });
  console.log(JSON.stringify(result));
}
