#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const routes = [
  "apps/showcase-turbo-drift-circuit",
  "apps/aura-clash-showcase",
  "apps/showcase-blockfall-reactor",
  "apps/showcase-skyline-runner",
  "apps/showcase-neon-swarm",
  "apps/showcase-aurora-lander",
  "apps/showcase-gravity-post",
  "apps/showcase-courier-rush",
  "apps/showcase-pulse-tunnel",
  "apps/showcase-mech-hangar",
  "apps/showcase-vault-breakers",
  "apps/showcase-bank-shot",
  "apps/showcase-patrol-wing",
  "apps/showcase-gallery-shift",
  "apps/showcase-deep-recovery",
  "apps/showcase-rooftop-buckets",
  "examples/neon-corridor-strike"
];
const rootOut = "public/aura-assets";
fs.mkdirSync(rootOut, { recursive: true });
const rows = [];
for (const route of routes) {
  const manifestPath = path.join(route, "aura.assets.json");
  if (!fs.existsSync(manifestPath)) continue;
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  for (const asset of manifest.assets ?? []) {
    if (!asset.outputPath) continue;
    const source = path.join(route, asset.outputPath);
    if (!fs.existsSync(source)) {
      rows.push({ route, asset: asset.id, status: "missing-source", source });
      continue;
    }
    const target = path.join(rootOut, path.basename(asset.outputPath));
    const sourceHash = crypto.createHash("sha256").update(fs.readFileSync(source)).digest("hex");
    const targetHash = fs.existsSync(target) ? crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex") : null;
    if (sourceHash !== targetHash) {
      fs.copyFileSync(source, target);
      rows.push({ route, asset: asset.id, status: targetHash ? "updated" : "copied", file: target });
    }
    const thumb = source.replace(/\.(glb|wav|mp3|ogg|webm|png|jpg|jpeg|ktx2)$/i, ".thumb.png");
    if (fs.existsSync(thumb)) {
      const thumbTarget = path.join(rootOut, path.basename(thumb));
      if (!fs.existsSync(thumbTarget) || !fs.readFileSync(thumb).equals(fs.readFileSync(thumbTarget))) fs.copyFileSync(thumb, thumbTarget);
    }
  }
}
console.log(JSON.stringify({ changed: rows.filter((row) => row.status === "copied" || row.status === "updated").length, missing: rows.filter((row) => row.status === "missing-source").length, rows }, null, 2));
process.exit(rows.some((row) => row.status === "missing-source") ? 1 : 0);
