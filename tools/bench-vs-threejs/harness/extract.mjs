#!/usr/bin/env node
/* Reassemble the base64 parts the benchmark spec prints into ACR run logs and merge them into one results file.
   Usage: node extract.mjs <outJson> <framesDir> <acr-run.log> [more logs...] */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { captureDigest } from "../visual/capture.mjs";

const [outJson, framesDir, ...logs] = process.argv.slice(2);
const frames = new Map();
const aux = new Map(); // BENCH_AUX chunks: CPU profiles and the forest stall run (groups G and H), one JSON file each
const put = (map, key, idx, chunk) => { if (!map.has(key)) map.set(key, new Map()); map.get(key).set(idx, chunk); };
const join64 = (map) => [...map.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]).join("");
const merged = { scenes: {}, env: null, installed: null };
for (const log of logs) {
  const text = readFileSync(log, "utf8").replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
  const parts = new Map();
  for (const m of text.matchAll(/BENCH_PART:([A-Za-z0-9_-]+):(\d+):([A-Za-z0-9+/=]+)/g)) put(parts, m[1], Number(m[2]), m[3]);
  for (const m of text.matchAll(/BENCH_AUX:([A-Za-z0-9_-]+):(\d+):([A-Za-z0-9+/=]+)/g)) put(aux, m[1], Number(m[2]), m[3]);
  const legacy = new Map();
  const png = new Map();
  for (const m of text.matchAll(/BENCH_(FRAME|PNG):([A-Za-z0-9_-]+):(\d+):([A-Za-z0-9+/=]+)/g)) {
    put(m[1] === "PNG" ? png : legacy, m[2], Number(m[3]), m[4]);
  }
  for (const [name, chunks] of legacy) frames.set(`${name}.jpg`, Buffer.from(join64(chunks), "base64"));
  for (const [scene, chunks] of parts) {
    mergePart(scene, JSON.parse(Buffer.from(join64(chunks), "base64").toString("utf8")), png, log);
  }
  if (png.size) throw new Error(`unregistered benchmark PNG: ${png.keys().next().value} in ${log}`);
}

function mergePart(scene, part, png, log) {
  const key = `${scene}@${log}`;
  if (part.scene !== scene) throw new Error(`benchmark part scene does not match: ${key}`);
  if (merged.installed && !["aura", "three", "vite", "gitSha", "fixtureCommit"].every((field) => merged.installed[field] === part.installed?.[field])) {
    throw new Error(`cannot merge benchmark parts with different installed inputs: ${key}`);
  }
  if (merged.env && merged.env.renderer !== part.env?.renderer) {
    throw new Error(`cannot merge benchmark parts with different renderers: ${key}`);
  }
  const have = merged.scenes[part.scene];
  const expectedCaptures = new Set();
  for (const [arm, result] of Object.entries(part.results)) {
    for (const tag of ["a", "b"]) {
      const name = `${scene}-${arm}-${tag}`;
      expectedCaptures.add(name);
      const digest = part.captureSha256?.[name];
      if (have?.captureSha256) delete have.captureSha256[name];
      frames.delete(`${name}.png`);
      if (part.captureSha256 === undefined) continue; // Older logs have only JPEG previews.
      const chunks = png.get(name);
      if (!chunks && digest === undefined && result.failed) continue;
      if (!chunks || !/^[a-f0-9]{64}$/.test(digest ?? "")) {
        throw new Error(`missing benchmark PNG or digest: ${name} in ${log}`);
      }
      const bytes = Buffer.from(join64(chunks), "base64");
      if (captureDigest(bytes) !== digest) throw new Error(`benchmark PNG digest mismatch: ${name} in ${log}`);
      png.delete(name);
      frames.set(`${name}.png`, bytes);
    }
  }
  for (const name of Object.keys(part.captureSha256 ?? {})) {
    if (!expectedCaptures.has(name)) throw new Error(`unexpected benchmark PNG digest: ${name} in ${log}`);
  }
  if (have) {
    Object.assign(have.results, part.results);
    if (part.captureSha256) Object.assign(have.captureSha256 ??= {}, part.captureSha256);
    if (part.correctness) have.correctness = part.correctness;
    // Present only when a group measured `three-msaa` next to other arms (group F, the local group L).
    if (part.imageVsThreeMsaa && Object.keys(part.imageVsThreeMsaa).length) have.imageVsThreeMsaa = part.imageVsThreeMsaa;
  } else merged.scenes[part.scene] = part;
  merged.env ??= part.env;
  merged.installed ??= part.installed;
}
if (!Object.keys(merged.scenes).length && !aux.size) throw new Error("no BENCH_PART or BENCH_AUX chunks found in the logs");
if (Object.keys(merged.scenes).length) writeFileSync(outJson, JSON.stringify(merged, null, 2));
for (const [name, chunks] of aux) writeFileSync(join(dirname(outJson), `aux-${name}.json`), JSON.stringify(JSON.parse(Buffer.from(join64(chunks), "base64").toString("utf8")), null, 2));
mkdirSync(framesDir, { recursive: true });
for (const [name, bytes] of frames) writeFileSync(join(framesDir, name), bytes);
console.log(`wrote ${outJson}: ${Object.keys(merged.scenes).join(", ")}; ${frames.size} frames`);
