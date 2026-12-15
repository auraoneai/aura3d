#!/usr/bin/env node
// W6 isolated browser verification worker. Loads a content-addressed bundle from
// W6_BUNDLE_STORE in a fresh Playwright headless Chromium page, replays pointer/key
// interaction, and checks images, behavior, accessibility, warnings, and performance.
// Env:
//   W6_BUNDLE_STORE  directory containing <bundleSha256>.mjs bundles
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import { join, resolve } from "node:path";

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function startBundleServer(bundleBytes) {
  const html = `<!doctype html><meta charset="utf-8"><title>W6 Trial</title>
<style>html,body,#app{margin:0;width:100%;height:100%;overflow:hidden}</style>
<div id="app"></div><script type="module" src="/bundle.mjs"></script>`;
  const server = http.createServer((req, res) => {
    if (req.url === "/bundle.mjs") {
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      res.end(bundleBytes);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  });
  return new Promise((resolveServer, rejectServer) => {
    server.once("error", rejectServer);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolveServer({
        url: `http://127.0.0.1:${addr.port}/`,
        close: () => new Promise((res) => server.close(() => res()))
      });
    });
  });
}

async function main() {
  const raw = readFileSync(0);
  const requestSha256 = sha256(raw);
  const request = JSON.parse(raw.toString("utf8"));
  if (request.stage !== "browser") throw new Error("expected stage=browser");

  const store = process.env.W6_BUNDLE_STORE;
  if (!store) throw new Error("W6_BUNDLE_STORE is required");
  const bundlePath = join(resolve(store), `${request.bundleSha256}.mjs`);
  const bundleBytes = readFileSync(bundlePath);
  if (sha256(bundleBytes) !== request.bundleSha256) throw new Error("bundleSha256 mismatch");

  const { chromium } = await import("playwright");
  const server = await startBundleServer(bundleBytes);
  const browser = await chromium.launch({
    headless: true,
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist"]
  });
  try {
    const browserVersion = browser.version();
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const errors = [];
    const warnings = [];
    page.on("pageerror", (err) => errors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") errors.push(msg.text());
      else if (msg.type() === "warning") warnings.push(msg.text());
    });

    await page.goto(server.url, { waitUntil: "networkidle", timeout: 15000 });
    await page.waitForTimeout(1000);
    await page.mouse.move(640, 360);
    await page.mouse.down();
    await page.mouse.move(720, 340, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(500);

    const probe = await page.evaluate(async () => {
      const canvases = [...document.querySelectorAll("canvas")];
      const canvas = canvases[0];
      const rect = canvas?.getBoundingClientRect();
      const visible = Boolean(canvas && rect && rect.width > 0 && rect.height > 0);
      const controls = [...document.querySelectorAll("button,input,select,a")];
      const clipped = controls.filter((el) => {
        const r = el.getBoundingClientRect();
        return r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight;
      }).length;
      const samples = [];
      let prev = performance.now();
      for (let i = 0; i < 12; i++) {
        const now = await new Promise((res) => requestAnimationFrame(res));
        samples.push(now - prev);
        prev = now;
      }
      samples.sort((a, b) => a - b);
      const medianMs = samples[Math.floor(samples.length / 2)] ?? 0;
      return { visible, canvasCount: canvases.length, clipped, medianMs };
    });

    const shot = await page.screenshot({ type: "png" });
    const { default: sharp } = await import("sharp");
    const { data } = await sharp(shot).raw().toBuffer({ resolveWithObject: true });
    let nonUniform = false;
    for (let i = 3; i < data.length; i += 3) {
      if (data[i] !== data[0] || data[i + 1] !== data[1] || data[i + 2] !== data[2]) {
        nonUniform = true;
        break;
      }
    }

    const ran = errors.length === 0 && probe.visible;
    const trace = sha256(JSON.stringify({ bundleSha256: request.bundleSha256, probe, errors, warnings }));
    if (!ran) {
      process.stdout.write(JSON.stringify({
        requestSha256,
        diagnostics: errors.join("\n") || "no visible canvas rendered",
        bundleSha256: request.bundleSha256,
        device: request.device,
        browserVersion,
        trace,
        ran: false
      }));
      return;
    }

    process.stdout.write(JSON.stringify({
      requestSha256,
      diagnostics: warnings.join("\n"),
      bundleSha256: request.bundleSha256,
      device: request.device,
      browserVersion,
      trace,
      ran: true,
      replayed: true,
      checks: {
        images: { pass: nonUniform, evidence: `png:${sha256(shot).slice(0, 16)} nonUniform=${nonUniform}` },
        behavior: { pass: probe.visible && errors.length === 0, evidence: `canvases=${probe.canvasCount} errors=${errors.length}` },
        accessibility: { pass: probe.clipped === 0, evidence: `clippedControls=${probe.clipped}` },
        warnings: { pass: warnings.length === 0 && errors.length === 0, evidence: `warnings=${warnings.length} errors=${errors.length}` },
        performance: { pass: probe.medianMs > 0 && probe.medianMs <= 50, evidence: `medianFrameMs=${probe.medianMs.toFixed(2)}` }
      }
    }));
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((error) => {
  process.stderr.write((error?.stack ?? String(error)) + "\n");
  process.exitCode = 1;
});
