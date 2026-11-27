#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const routes = [
  ["turbo-drift-circuit", "apps/showcase-turbo-drift-circuit"],
  ["aura-clash-showcase", "apps/aura-clash-showcase"],
  ["blockfall-reactor", "apps/showcase-blockfall-reactor"],
  ["skyline-runner", "apps/showcase-skyline-runner"],
  ["neon-swarm", "apps/showcase-neon-swarm"],
  ["aurora-lander", "apps/showcase-aurora-lander"],
  ["gravity-post", "apps/showcase-gravity-post"],
  ["courier-rush", "apps/showcase-courier-rush"],
  ["pulse-tunnel", "apps/showcase-pulse-tunnel"],
  ["mech-hangar", "apps/showcase-mech-hangar"],
  ["vault-breakers", "apps/showcase-vault-breakers"],
  ["bank-shot", "apps/showcase-bank-shot"],
  ["patrol-wing", "apps/showcase-patrol-wing"],
  ["gallery-shift", "apps/showcase-gallery-shift"],
  ["deep-recovery", "apps/showcase-deep-recovery"],
  ["rooftop-buckets", "apps/showcase-rooftop-buckets"],
  ["neon-corridor-strike", "apps/showcase-neon-corridor-strike"]
];
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-");
const outRoot = process.argv[2] ?? `tests/reports/retired-17-rebuild/real-gpu-matrix-${stamp}`;
const routeCaptureOptions = {
  // Gravity Post's autopilot warps through the first delivery in a few seconds;
  // a 4.2 s first frame often starts after the ship is already docked. Capture
  // the opening flight instead so the two-frame smoke measures motion honestly.
  "gravity-post": { settle: "1200" }
};
const modes = [
  ["desktop", "1280x720"],
  ["mobile", "390x844"]
];
const rows = [];
for (const [id, dir] of routes) {
  const dist = join(dir, "dist");
  for (const [mode, size] of modes) {
    const prefix = join(outRoot, id, `${mode}-autoplay`);
    const row = { id, mode, dir, status: "pending" };
    if (!existsSync(join(dist, "index.html"))) {
      row.status = "missing-dist";
      rows.push(row);
      continue;
    }
    mkdirSync(join(outRoot, id), { recursive: true });
    const args = [
      "tools/release/render-gate/cdp-capture.mjs",
      "--dir", dist,
      "--page", "index.html",
      "--overlay", "public",
      "--out", prefix,
      "--query", "?autoplay=1&capture=1",
      "--settle", routeCaptureOptions[id]?.settle ?? "4200",
      "--interval", "3000",
      "--measure", "1000",
      "--size", size,
      "--gpuFlags", "angle"
    ];
    const run = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 60000 });
    writeFileSync(`${prefix}.stdout.log`, `${run.stdout ?? ""}${run.stderr ?? ""}`);
    row.exit = run.status;
    if (existsSync(`${prefix}.json`)) {
      const evidence = JSON.parse(readFileSync(`${prefix}.json`, "utf8"));
      row.status = run.status === 0 && evidence.exceptions?.length === 0 && evidence.moving === true ? "pass-smoke" : "fail-smoke";
      row.gpuRenderer = evidence.gpuRenderer;
      row.ready = evidence.aura3dReady;
      row.moving = evidence.moving;
      row.diff = evidence.diff;
      row.exceptions = evidence.exceptions?.length ?? 0;
      row.netFailures = evidence.netFailures ?? [];
      row.rafPerSecond = evidence.idle?.rafPerSecond;
      row.drawCallsPerSecond = evidence.idle?.drawCallsPerSecond;
      row.json = `${prefix}.json`;
      row.png = `${prefix}-b.png`;
    } else {
      row.status = "capture-missing";
      row.error = run.error?.message ?? run.stderr?.slice(-500) ?? "no output";
    }
    rows.push(row);
    console.log(`${id} ${mode} ${row.status}`);
  }
}
const summary = {
  createdAt: new Date().toISOString(),
  outRoot,
  routes: routes.length,
  captures: rows.length,
  passSmoke: rows.filter((row) => row.status === "pass-smoke").length,
  failSmoke: rows.filter((row) => row.status === "fail-smoke").length,
  missingDist: rows.filter((row) => row.status === "missing-dist").length,
  captureMissing: rows.filter((row) => row.status === "capture-missing").length,
  rows
};
writeFileSync(join(outRoot, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify({ outRoot, passSmoke: summary.passSmoke, failSmoke: summary.failSmoke, missingDist: summary.missingDist, captureMissing: summary.captureMissing }));
process.exit(summary.failSmoke || summary.missingDist || summary.captureMissing ? 1 : 0);
