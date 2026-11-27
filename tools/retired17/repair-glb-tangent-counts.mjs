#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const bad = [];
function scanGlb(file, repair = false) {
  const input = fs.readFileSync(file);
  if (input.length < 20 || input.readUInt32LE(0) !== 0x46546c67) return { changed: false, mismatches: 0 };
  const jsonLength = input.readUInt32LE(12);
  if (input.readUInt32LE(16) !== 0x4e4f534a) return { changed: false, mismatches: 0 };
  const json = JSON.parse(input.subarray(20, 20 + jsonLength).toString("utf8"));
  let mismatches = 0;
  for (const mesh of json.meshes ?? []) {
    for (const primitive of mesh.primitives ?? []) {
      const attrs = primitive.attributes ?? {};
      const position = json.accessors?.[attrs.POSITION];
      const tangent = json.accessors?.[attrs.TANGENT];
      if (position && tangent && tangent.count !== position.count) {
        mismatches += 1;
        if (repair) delete attrs.TANGENT;
      }
    }
  }
  if (!repair || mismatches === 0) return { changed: false, mismatches };
  let jsonText = JSON.stringify(json);
  while ((Buffer.byteLength(jsonText) + 3) % 4 !== 0) jsonText += " ";
  let jsonBuffer = Buffer.from(jsonText, "utf8");
  while (jsonBuffer.length % 4 !== 0) jsonBuffer = Buffer.concat([jsonBuffer, Buffer.from(" ")]);
  const rest = input.subarray(20 + jsonLength);
  const output = Buffer.alloc(12 + 8 + jsonBuffer.length + rest.length);
  input.copy(output, 0, 0, 12);
  output.writeUInt32LE(output.length, 8);
  output.writeUInt32LE(jsonBuffer.length, 12);
  output.writeUInt32LE(0x4e4f534a, 16);
  jsonBuffer.copy(output, 20);
  rest.copy(output, 20 + jsonBuffer.length);
  return { changed: true, mismatches, output };
}
function walk(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!["node_modules", "dist", ".git"].includes(entry.name)) walk(file, files);
    } else if (entry.name.endsWith(".glb")) files.push(file);
  }
  return files;
}
const glbs = [...walk("apps"), ...walk("examples")];
for (const file of glbs) {
  const scan = scanGlb(file);
  if (scan.mismatches && file.includes(`${path.sep}assets${path.sep}motion${path.sep}`)) bad.push(file);
}
const touched = [];
for (const source of bad) {
  const appDir = source.split(`${path.sep}assets${path.sep}motion${path.sep}`)[0];
  const manifestPath = path.join(appDir, "aura.assets.json");
  if (!fs.existsSync(manifestPath)) throw new Error(`missing manifest for ${source}`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const relSource = path.relative(appDir, source).split(path.sep).join("/");
  const entry = manifest.assets.find((asset) => asset.source === relSource);
  if (!entry) throw new Error(`manifest entry not found for ${relSource}`);
  const repaired = scanGlb(source, true);
  if (!repaired.changed) throw new Error(`no repair produced for ${source}`);
  fs.writeFileSync(source, repaired.output);
  const digest = crypto.createHash("sha256").update(repaired.output).digest("hex");
  const oldOutput = path.join(appDir, entry.outputPath);
  const ext = path.extname(entry.outputPath);
  const stem = entry.outputPath.slice(0, entry.outputPath.length - ext.length).replace(/\.[0-9a-f]{8}$/, "");
  const relOutput = `${stem}.${digest.slice(0, 8)}${ext}`;
  const newOutput = path.join(appDir, relOutput);
  fs.mkdirSync(path.dirname(newOutput), { recursive: true });
  fs.writeFileSync(newOutput, repaired.output);
  if (oldOutput !== newOutput && fs.existsSync(oldOutput)) fs.rmSync(oldOutput);
  entry.outputPath = relOutput.split(path.sep).join("/");
  entry.url = `/aura-assets/${path.basename(relOutput)}`;
  entry.hash = `sha256-${digest}`;
  entry.sizeBytes = repaired.output.length;
  entry.integrity = { ...(entry.integrity ?? {}), version: 1, digest: entry.hash };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  touched.push({ appDir, asset: entry.id, source: relSource, output: entry.outputPath, mismatches: repaired.mismatches });
}
console.log(JSON.stringify({ scanned: glbs.length, repairedSources: bad.length, touched }, null, 2));
