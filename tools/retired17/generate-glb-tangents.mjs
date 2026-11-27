#!/usr/bin/env node
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { ensureFiniteTangents } from './glb-tangents.mjs';
const [input, output] = process.argv.slice(2);
if (!input || !output) throw new Error('usage: generate-glb-tangents.mjs in.glb out.glb');
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const doc = await io.read(input);
const result = ensureFiniteTangents(doc, { regenerateExisting: false });
if (!result.generated) throw new Error('no normal-mapped primitive needed tangents');
await io.write(output, doc);
console.log(JSON.stringify({ ...result, output }));
