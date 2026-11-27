#!/usr/bin/env node
// FINAL real-GPU evidence capture for the retired-17 rebuilds (PRD docs/prds/retired-17-games-rebuild-prompt.md §8.2 items 9, 10, 12).
// Headless Chrome (`--headless=new`, temp profile) over loopback CDP; no Playwright, no Docker. Per route, one at a time,
// under the shared mkdir lock /tmp/a3d-rea.lock (and never while /tmp/reopt-shepherd.pause names a future time):
//
//   1. serve <app>/dist with the repo public/ overlay, load ?autoplay=1, wait for the QA hook ready(), record
//      WEBGL_debug_renderer_info (must contain Apple or Metal, otherwise the run is labelled NOT real-GPU and fails);
//   2. desktop 1280x720: a frame every ~3 s until the game's published results state, plus title/early/action/mid/results;
//   3. event-triggered signature frame: an in-page watcher reads the hook state() on every animation frame (~16 ms),
//      evaluates the §6.1 predicate from final-evidence-signatures.json, pauses the app on the frame it fires and
//      signals over a CDP binding; the tool screenshots that frozen frame losslessly, then resumes the app;
//   4. 50 ms burst: 8 frames mid-run with per-pair mean-abs-luma diff (motion.mjs);
//   5. mobile 390x844 (mobile, touch emulation): title, active play, results;
//   6. reduced motion: one frame with prefers-reduced-motion: reduce;
//   7. card-1x.jpg 720x450 and card-2x.jpg 1440x900 centre-cropped from the signature frame;
//   8. everything under <out>/<game>/screens/final/ plus final-evidence.json and meta.json.
//
//   node tools/retired17/final-evidence-capture.mjs --route blockfall-reactor --out /tmp/final-evidence-trial
//     [--route a,b | --all] [--out evidence] [--max-run 300] [--burst-at 15] [--dsf 2] [--mobile-max-run <s>]
//     [--no-mobile] [--no-reduced-motion] [--signature-max 3] [--no-freeze] [--lock-wait 1800] [--gpuFlags angle]
//
// Exit 0 only when every route passes. Unmapped signatures, missing results, console errors or a software renderer fail.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmdirSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { analyzeMotion } from "../release/render-gate/motion.mjs";
import { decodePng } from "../release/render-gate/png.mjs";
import { RENDERER_PROBE, connectCdp, launchHeadlessChrome, openPage, pageDiagnostics, sleep, startStaticServer } from "../release/render-gate/cdp-browser.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback; };
const config = JSON.parse(readFileSync(join(repoRoot, "tools/retired17/final-evidence-signatures.json"), "utf8"));
const routes = flag("all") ? Object.keys(config.games) : (opt("route", "") || "").split(",").filter(Boolean);
if (!routes.length) { console.error("usage: --route <game>[,<game>] | --all  [--out <root>]"); process.exit(2); }
for (const r of routes) if (!config.games[r]) { console.error(`unknown route ${r}; known: ${Object.keys(config.games).join(", ")}`); process.exit(2); }
const outRoot = resolve(opt("out", join(repoRoot, "evidence")));
const MAX_RUN_MS = Number(opt("max-run", 300)) * 1000;
const MOBILE_MAX_RUN_MS = Number(opt("mobile-max-run", opt("max-run", 300))) * 1000;
const BURST_AT_MS = Number(opt("burst-at", 15)) * 1000;
const PERIOD_MS = Number(opt("period", 3)) * 1000;
const DSF = Number(opt("dsf", 2));
const SIGNATURE_MAX = Number(opt("signature-max", 3));
const FREEZE = !flag("no-freeze");
const LOCK = "/tmp/a3d-rea.lock", PAUSE = "/tmp/reopt-shepherd.pause";
const LOCK_WAIT_MS = Number(opt("lock-wait", 1800)) * 1000;
const READY_TIMEOUT_MS = 90000;

// ---------------------------------------------------------------- process hygiene: lock + Chrome always released --
let lockHeld = false, chrome = null, server = null;
const releaseAll = () => { try { chrome?.kill(); } catch {} chrome = null; try { server?.close(); } catch {} server = null; if (lockHeld) { lockHeld = false; try { rmdirSync(LOCK); } catch {} } };
process.on("exit", releaseAll);
for (const [sig, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) process.on(sig, () => { releaseAll(); console.error(`final-evidence: ${sig}, Chrome killed, lock released`); process.exit(code); });
process.on("uncaughtException", (e) => { releaseAll(); console.error("final-evidence: uncaught", e); process.exit(1); });
process.on("unhandledRejection", (e) => { releaseAll(); console.error("final-evidence: unhandled rejection", e); process.exit(1); });

async function waitForGpuWindow() {
  for (;;) {
    let until = 0;
    try { until = Date.parse(readFileSync(PAUSE, "utf8").trim()) || 0; } catch { return; }
    if (Date.now() >= until) return;
    console.log(`reopt-shepherd pause active until ${new Date(until).toISOString()}; waiting`);
    await sleep(Math.min(30000, until - Date.now()));
  }
}
async function takeLock() {
  const t0 = Date.now();
  for (;;) {
    await waitForGpuWindow();
    try { mkdirSync(LOCK); lockHeld = true; return; } catch {}
    if (Date.now() - t0 > LOCK_WAIT_MS) throw new Error(`could not take ${LOCK} within ${LOCK_WAIT_MS / 1000}s`);
    await sleep(2000);
  }
}
const releaseLock = () => { if (lockHeld) { lockHeld = false; try { rmdirSync(LOCK); } catch {} } };

// ---------------------------------------------------------------- in-page watcher --
function hookGlobal(name) { return `__AURA_${name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "")}__`; }
function watcherSource(game, { signature, freeze }) {
  const watchBody = Object.entries(game.watch).map(([k, expr]) => `${JSON.stringify(k)}: (() => { try { return (${expr}); } catch { return undefined; } })()`).join(",\n");
  const sig = signature && game.signature.when ? game.signature.when : null;
  return `(() => {
  const G = ${JSON.stringify(hookGlobal(game.hook))};
  const watch = (s) => ({ ${watchBody} });
  const when = ${sig ? `(c, p) => { try { return !!(${sig}); } catch { return false; } }` : "null"};
  const results = (c, p) => { try { return !!(${game.results}); } catch { return false; } };
  const st = { frame: 0, cur: null, prev: null, sig: [], resultsAt: null, resultsArmed: false, frozen: false, freeze: ${freeze ? "true" : "false"}, readyAt: null, watchErrors: 0 };
  window.__a3dFinal = st;
  const signal = (o) => { try { window.__a3dSignal && window.__a3dSignal(JSON.stringify(o)); } catch {} };
  const raf = window.requestAnimationFrame.bind(window);
  const tick = () => {
    raf(tick);
    const h = window[G];
    if (!h || typeof h.ready !== "function" || typeof h.state !== "function") return;
    let ready = false; try { ready = !!h.ready(); } catch {}
    if (!ready) return;
    if (st.readyAt === null) { st.readyAt = performance.now(); signal({ kind: "ready", t: st.readyAt }); }
    if (st.frozen) return;
    let s; try { s = h.state(); if (typeof s === "function") s = s(); } catch { st.watchErrors++; return; }
    if (!s || typeof s !== "object") return;
    const c = watch(s), p = st.cur;
    st.frame++; st.prev = p; st.cur = c;
    if (!p) return;
    if (when && when(c, p)) {
      const ev = { index: st.sig.length, t: performance.now(), frame: st.frame, c, p };
      st.sig.push(ev);
      if (st.freeze && st.sig.length <= ${SIGNATURE_MAX}) { st.frozen = true; try { h.pause(); } catch {} }
      signal({ kind: "signature", ...ev, frozen: st.frozen });
    }
    if (st.resultsAt === null) {
      if (!results(c, p)) st.resultsArmed = true;
      else if (st.resultsArmed) { st.resultsAt = performance.now(); signal({ kind: "results", t: st.resultsAt, frame: st.frame, c }); }
    }
  };
  raf(tick);
})();`;
}

// ---------------------------------------------------------------- image helpers --
async function writeScaled(buf, file, width, height, quality = 90) {
  mkdirSync(dirname(file), { recursive: true });
  await sharp(buf).resize(width, height, { fit: "fill" }).jpeg({ quality, mozjpeg: true }).toFile(file);
  return file;
}
async function writeCard(buf, file, width, height) {
  mkdirSync(dirname(file), { recursive: true });
  const meta = await sharp(buf).metadata();
  // Centre crop to 16:10, then scale; record the source crop so an upscaled 2x card is visible in the evidence.
  const cropH = Math.min(meta.height, Math.round(meta.width / 1.6)), cropW = Math.round(cropH * 1.6);
  await sharp(buf).resize(width, height, { fit: "cover", position: "centre" }).jpeg({ quality: 90, mozjpeg: true }).toFile(file);
  return { file, width, height, source: [meta.width, meta.height], crop: [cropW, cropH], upscaled: cropW < width };
}
const rel = (p) => p.replace(`${outRoot}/`, "");
const decodeAny = async (buf) => { if (buf[0] === 0x89) return decodePng(buf); const { data, info } = await sharp(buf).removeAlpha().raw().toBuffer({ resolveWithObject: true }); return { width: info.width, height: info.height, rgb: new Uint8Array(data.buffer, data.byteOffset, data.length) }; };

/**
 * 50 ms burst from the compositor screencast (Page.startScreencast streams presented frames with their own timestamps;
 * a full-resolution captureScreenshot takes ~550 ms and cannot hold a 50 ms cadence). Collect ~1.2 s of frames, then pick
 * 8 frames on a 50 ms grid by presentation timestamp. Intervals reported are the real presentation deltas.
 */
async function captureBurst(tab, cdp, dir, t0) {
  const got = [];
  const onMessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.method !== "Page.screencastFrame" || msg.sessionId !== tab.sessionId) return;
    got.push({ ts: msg.params.metadata.timestamp * 1000, buf: Buffer.from(msg.params.data, "base64"), tMs: Date.now() - t0 });
    tab.cmd("Page.screencastFrameAck", { sessionId: msg.params.sessionId }).catch(() => {});
  };
  cdp.ws.addEventListener("message", onMessage);
  await tab.cmd("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: 1280, maxHeight: 720, everyNthFrame: 1 });
  await sleep(1200);
  await tab.cmd("Page.stopScreencast").catch(() => {});
  cdp.ws.removeEventListener("message", onMessage);
  const burst = { method: "Page.startScreencast (compositor frames, presentation timestamps)", sourceFrames: got.length, frames: [], pairs: [], threshold: 0.2 };
  if (got.length < 8) { burst.error = `screencast delivered only ${got.length} frame(s) in 1.2 s`; burst.movingPairs = 0; return burst; }
  const start = got[Math.min(2, got.length - 8)].ts; // skip the first frames (screencast warm-up)
  const picked = [];
  for (let i = 0; i < 8; i++) {
    const target = start + i * 50;
    const cand = got.filter((f) => !picked.includes(f) && (picked.length === 0 || f.ts > picked.at(-1).ts)).reduce((a, f) => (a === null || Math.abs(f.ts - target) < Math.abs(a.ts - target) ? f : a), null);
    if (!cand) break;
    picked.push(cand);
  }
  const decoded = [];
  for (const [i, f] of picked.entries()) {
    const file = join(dir, "burst", `1280-burst-${i}.jpg`);
    mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, f.buf);
    burst.frames.push({ i, tMs: f.tMs, presentedMs: Number((f.ts - start).toFixed(1)), file: rel(file) });
    decoded.push(await decodeAny(f.buf));
  }
  burst.pairs = decoded.slice(1).map((img, i) => { const a = analyzeMotion(decoded[i], img); return { from: i, to: i + 1, dtMs: Number((picked[i + 1].ts - picked[i].ts).toFixed(1)), diff: a.diff, moving: a.moving }; });
  const dts = burst.pairs.map((p) => p.dtMs);
  burst.movingPairs = burst.pairs.filter((p) => p.moving).length;
  burst.meanDiff = Number((burst.pairs.reduce((a, p) => a + (p.diff ?? 0), 0) / Math.max(1, burst.pairs.length)).toFixed(3));
  burst.intervalMs = { target: 50, min: Math.min(...dts), max: Math.max(...dts), mean: Number((dts.reduce((a, b) => a + b, 0) / dts.length).toFixed(1)) };
  burst.cadenceOk = burst.intervalMs.max <= 75 && burst.intervalMs.min >= 25;
  return burst;
}

// ---------------------------------------------------------------- one page run --
async function runPage(cdp, origin, game, { width, height, dsf, mobile = false, touch = false, reducedMotion = false, signature = false, maxRunMs, plan }) {
  const tab = await openPage(cdp, { width, height, deviceScaleFactor: dsf, mobile, touch, reducedMotion });
  await tab.cmd("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
  await tab.cmd("Runtime.addBinding", { name: "__a3dSignal" });
  await tab.cmd("Page.addScriptToEvaluateOnNewDocument", { source: watcherSource(game, { signature, freeze: FREEZE && signature }) });
  const signals = [];
  let wake = null;
  const onMessage = (m) => { const msg = JSON.parse(m.data); if (msg.method === "Runtime.bindingCalled" && msg.sessionId === tab.sessionId && msg.params.name === "__a3dSignal") { signals.push({ ...JSON.parse(msg.params.payload), receivedAt: Date.now() }); wake?.(); } };
  cdp.ws.addEventListener("message", onMessage);
  const navStart = Date.now();
  await tab.cmd("Page.navigate", { url: `${origin}/index.html?autoplay=1` });
  const run = { viewport: [width, height], deviceScaleFactor: dsf, mobile, touch, reducedMotion, frames: [], signatureEvents: [], results: null };
  try {
    // Ready: the QA hook reports ready().
    const readyDeadline = Date.now() + READY_TIMEOUT_MS;
    while (!signals.some((s) => s.kind === "ready") && Date.now() < readyDeadline) await new Promise((r) => { wake = r; setTimeout(r, 200); });
    run.readyMs = signals.find((s) => s.kind === "ready") ? Date.now() - navStart : null;
    run.renderer = await tab.evalJs(RENDERER_PROBE).catch((e) => `probe failed: ${e.message}`);
    run.canvasBacking = await tab.evalJs(`(() => { const c = document.querySelector("canvas"); return c ? [c.width, c.height] : null; })()`).catch(() => null);
    if (reducedMotion) run.reducedMotionMatches = await tab.evalJs(`matchMedia("(prefers-reduced-motion: reduce)").matches`).catch(() => null);
    if (run.readyMs === null) { run.error = `QA hook ${hookGlobal(game.hook)} never reported ready() within ${READY_TIMEOUT_MS / 1000}s`; return run; }
    const t0 = Date.now();
    const state = () => tab.evalJs("window.__a3dFinal && window.__a3dFinal.cur").catch(() => null);
    const shoot = async (label, { format = "jpeg", file, w = width, h = height } = {}) => {
      const t = Date.now() - t0;
      const buf = await tab.shot(format, 92);
      const entry = { label, tMs: t, file: null, state: await state() };
      if (file) entry.file = rel(format === "png" ? (mkdirSync(dirname(file), { recursive: true }), writeFileSync(file, buf), file) : await writeScaled(buf, file, w, h));
      run.frames.push(entry);
      return { buf, entry };
    };
    await plan({ run, tab, t0, signals, shoot, state, waitSignal: () => new Promise((r) => { wake = r; setTimeout(r, 16); }), maxRunMs });
  } finally {
    cdp.ws.removeEventListener("message", onMessage);
    run.watcher = await tab.evalJs("window.__a3dFinal && { frames: window.__a3dFinal.frame, signatureCount: window.__a3dFinal.sig.length, resultsAt: window.__a3dFinal.resultsAt, watchErrors: window.__a3dFinal.watchErrors }").catch(() => null);
    run.diagnostics = pageDiagnostics(cdp, tab.sessionId);
    await tab.closeTab();
  }
  return run;
}

// ---------------------------------------------------------------- per route --
async function captureRoute(id) {
  const game = config.games[id];
  const appDir = join(repoRoot, game.app), dist = join(appDir, "dist");
  const dir = join(outRoot, game.evidenceSlug ?? id, "screens", "final");
  const report = { schema: "aura3d-retired17-final-evidence/1", game: id, displayName: game.displayName ?? null, app: game.app, capturedAt: new Date().toISOString(), outDir: dir, tool: "tools/retired17/final-evidence-capture.mjs", method: "headless Chrome --headless=new, isolated temp profile, loopback CDP, real GPU" };
  if (!existsSync(join(dist, "index.html"))) { report.verdict = { pass: false, failures: [`missing ${game.app}/dist/index.html (run npx vite build in ${game.app})`] }; return report; }
  const distTime = statSync(join(dist, "index.html")).mtimeMs;
  const newer = [];
  const walk = (d) => { for (const n of readdirSync(d, { withFileTypes: true })) { const p = join(d, n.name); if (n.isDirectory()) walk(p); else if (statSync(p).mtimeMs > distTime) newer.push(p.replace(`${appDir}/`, "")); } };
  for (const sub of ["src", "public", "index.html"]) { const p = join(appDir, sub); if (existsSync(p)) statSync(p).isDirectory() ? walk(p) : statSync(p).mtimeMs > distTime && newer.push(sub); }
  report.dist = { builtAt: new Date(distTime).toISOString(), staleSources: newer.slice(0, 20), stale: newer.length > 0 };
  report.signatureConfig = game.signature;
  mkdirSync(dir, { recursive: true });

  await takeLock();
  report.lock = { path: LOCK, takenAt: new Date().toISOString() };
  try {
    server = await startStaticServer({ dir: dist, overlay: join(repoRoot, "public") });
    chrome = await launchHeadlessChrome({ width: 1280, height: 720, gpuFlags: opt("gpuFlags") });
    const cdp = await connectCdp(chrome.wsUrl);
    const mapped = game.signature.status !== "unmapped";

    // ---- desktop autoplay run --------------------------------------------------
    report.desktop = await runPage(cdp, server.origin, game, {
      width: 1280, height: 720, dsf: DSF, signature: mapped, maxRunMs: MAX_RUN_MS,
      plan: async ({ run, tab, t0, signals, shoot, waitSignal, maxRunMs }) => {
        await shoot("title", { file: join(dir, "1280-01-title.jpg") });
        let nextPeriodic = PERIOD_MS, burstDone = false, handled = 0, sigShots = 0;
        while (Date.now() - t0 < maxRunMs) {
          await waitSignal();
          for (; handled < signals.length; handled++) {
            const s = signals[handled];
            if (s.kind === "signature") {
              const ev = { index: s.index, pageFrame: s.frame, watched: s.c, previous: s.p, frozen: s.frozen, latencyMs: s.receivedAt - (t0 + 0), tMs: null, file: null };
              if (s.frozen && sigShots < SIGNATURE_MAX) {
                const n = String(sigShots + 1).padStart(2, "0");
                const { entry } = await shoot(`signature-${n}`, { format: "png", file: join(dir, "signature", `1280-signature-${n}.png`) });
                ev.tMs = entry.tMs; ev.file = entry.file; sigShots++;
                await tab.evalJs(`(() => { const h = window[${JSON.stringify(hookGlobal(game.hook))}]; h.resume(); window.__a3dFinal.frozen = false; return true; })()`);
              } else ev.tMs = s.receivedAt - t0;
              run.signatureEvents.push(ev);
            } else if (s.kind === "results" && !run.results) {
              run.results = { tMs: Date.now() - t0, pageFrame: s.frame, watched: s.c };
            }
          }
          if (run.results) break;
          const t = Date.now() - t0;
          if (!burstDone && t >= BURST_AT_MS) {
            burstDone = true;
            run.burst = await captureBurst(tab, cdp, dir, t0);
            nextPeriodic = Math.max(nextPeriodic, Date.now() - t0 + 200);
          }
          if (Date.now() - t0 >= nextPeriodic) {
            const sec = ((Date.now() - t0) / 1000).toFixed(1).padStart(5, "0");
            await shoot("periodic", { file: join(dir, "timeline", `1280-t${sec}s.jpg`) });
            nextPeriodic += PERIOD_MS;
          }
        }
        if (run.results) {
          await shoot("results-edge", { file: join(dir, "timeline", `1280-results-edge.jpg`) });
          await sleep(800); // results overlay settles; autoplay restarts after 2.5-3 s
          await shoot("results", { file: join(dir, "1280-05-results.jpg") });
        } else run.resultsTimeout = `no results state within ${maxRunMs / 1000}s (predicate: ${game.results})`;
      }
    });
    const d = report.desktop;
    const periodic = d.frames.filter((f) => f.label === "periodic");
    if (periodic.length) {
      const early = periodic[0];
      copyFileSync(join(outRoot, early.file), join(dir, "1280-02-early.jpg"));
      d.frames.push({ ...early, label: "early", file: rel(join(dir, "1280-02-early.jpg")), from: early.file });
      const midT = (d.results?.tMs ?? periodic.at(-1).tMs) / 2;
      const mid = periodic.reduce((a, f) => (Math.abs(f.tMs - midT) < Math.abs(a.tMs - midT) ? f : a));
      copyFileSync(join(outRoot, mid.file), join(dir, "1280-04-mid.jpg"));
      d.frames.push({ ...mid, label: "mid", file: rel(join(dir, "1280-04-mid.jpg")), from: mid.file });
    }
    const sigFrame = d.signatureEvents.find((e) => e.file);
    if (sigFrame) {
      const buf = readFileSync(join(outRoot, sigFrame.file));
      await writeScaled(buf, join(dir, "1280-03-action.jpg"), 1280, 720);
      d.frames.push({ label: "action", tMs: sigFrame.tMs, file: rel(join(dir, "1280-03-action.jpg")), from: sigFrame.file });
      report.cards = { from: sigFrame.file, x1: await writeCard(buf, join(dir, "card-1x.jpg"), 720, 450), x2: await writeCard(buf, join(dir, "card-2x.jpg"), 1440, 900) };
      for (const k of ["x1", "x2"]) report.cards[k].file = rel(report.cards[k].file);
    }
    report.renderer = d.renderer;
    report.realGpu = typeof d.renderer === "string" && /apple|metal/i.test(d.renderer) && !/swiftshader|llvmpipe|software/i.test(d.renderer);

    // ---- mobile run --------------------------------------------------------------
    if (!flag("no-mobile")) report.mobile = await runPage(cdp, server.origin, game, {
      width: 390, height: 844, dsf: 1, mobile: true, touch: true, maxRunMs: MOBILE_MAX_RUN_MS,
      plan: async ({ run, t0, signals, shoot, waitSignal, maxRunMs }) => {
        await shoot("title", { file: join(dir, "390-01-title.jpg") });
        let active = false;
        while (Date.now() - t0 < maxRunMs) {
          await waitSignal();
          if (!active && Date.now() - t0 >= Math.min(8000, BURST_AT_MS)) { active = true; await shoot("active-play", { file: join(dir, "390-02-action.jpg") }); }
          const r = signals.find((s) => s.kind === "results");
          if (r) { run.results = { tMs: Date.now() - t0, pageFrame: r.frame, watched: r.c }; break; }
        }
        if (run.results) { await sleep(800); await shoot("results", { file: join(dir, "390-03-results.jpg") }); }
        else run.resultsTimeout = `no results state within ${maxRunMs / 1000}s`;
      }
    });
    if (report.mobile) report.mobile.touchLayout = "captured for visual review (clipping/occlusion/target size are reviewer judgements, §8.2.10)";

    // ---- reduced motion ----------------------------------------------------------
    if (!flag("no-reduced-motion")) report.reducedMotion = await runPage(cdp, server.origin, game, {
      width: 1280, height: 720, dsf: 1, reducedMotion: true, maxRunMs: 0,
      plan: async ({ shoot }) => { await sleep(4000); await shoot("reduced-motion", { file: join(dir, "1280-reduced-motion.jpg") }); }
    });
    cdp.close();
  } finally {
    releaseAll();
    report.lock.releasedAt = new Date().toISOString();
  }

  // ---- diagnostics + verdict ---------------------------------------------------
  const runs = ["desktop", "mobile", "reducedMotion"].filter((k) => report[k]);
  const consoleErrors = [], exceptions = [], failedRequests = [], safety = [];
  for (const k of runs) {
    const dg = report[k].diagnostics;
    for (const c of dg.consoleAll) { if (c.type === "error" || c.type === "assert") consoleErrors.push(`[${k}] ${c.text}`); if (/SAFETY_/.test(c.text)) safety.push(`[${k}] ${c.text}`); }
    for (const l of dg.logAll) { if (l.level === "error") consoleErrors.push(`[${k}] ${l.text}${l.url ? ` (${l.url})` : ""}`); if (/SAFETY_/.test(l.text)) safety.push(`[${k}] ${l.text}`); }
    exceptions.push(...dg.exceptions.map((e) => `[${k}] ${e}`));
    failedRequests.push(...dg.netFailures.map((e) => `[${k}] ${e}`));
    report[k].consoleTail = dg.consoleAll.slice(-40).map((c) => `${c.type}: ${c.text}`);
    delete report[k].diagnostics;
  }
  Object.assign(report, { consoleErrors, exceptions, failedRequests, safetyLines: safety });
  const sigEvents = report.desktop?.signatureEvents ?? [];
  report.signature = game.signature.status === "unmapped"
    ? { status: "unmapped", detected: false, reason: game.signature.reason }
    : { status: game.signature.status, detected: sigEvents.length > 0, captured: sigEvents.some((e) => e.file), events: sigEvents.length, firstFile: sigEvents.find((e) => e.file)?.file ?? null, missing: game.signature.missing ?? [] };
  const failures = [];
  if (!report.realGpu) failures.push(`NOT real-GPU: renderer "${report.renderer}"`);
  if (report.desktop?.error) failures.push(`desktop: ${report.desktop.error}`);
  if (!report.desktop?.results) failures.push(`desktop: ${report.desktop?.resultsTimeout ?? "results not reached"}`);
  if (report.mobile && !report.mobile.results) failures.push(`mobile: ${report.mobile.resultsTimeout ?? report.mobile.error ?? "results not reached"}`);
  if (report.signature.status === "unmapped") failures.push(`signature unmapped: ${report.signature.reason}`);
  else if (!report.signature.captured) failures.push(`signature event "${game.signature.event}" ${report.signature.detected ? "fired but was not captured" : "never fired"} (predicate: ${game.signature.when})`);
  if (!report.desktop?.burst) failures.push("50 ms burst not captured (run ended before --burst-at)");
  else if (report.desktop.burst.error) failures.push(`burst: ${report.desktop.burst.error}`);
  else if (!report.desktop.burst.cadenceOk) failures.push(`burst cadence off 50 ms: ${JSON.stringify(report.desktop.burst.intervalMs)}`);
  else if (report.desktop.burst.movingPairs < report.desktop.burst.pairs.length) failures.push(`burst: ${report.desktop.burst.pairs.length - report.desktop.burst.movingPairs}/${report.desktop.burst.pairs.length} pairs below motion threshold`);
  if (report.reducedMotion && report.reducedMotion.reducedMotionMatches !== true) failures.push("reduced-motion emulation did not take effect");
  if (consoleErrors.length) failures.push(`${consoleErrors.length} console error(s)`);
  if (exceptions.length) failures.push(`${exceptions.length} page exception(s)`);
  if (failedRequests.length) failures.push(`${failedRequests.length} failed request(s)`);
  if (safety.length) failures.push(`${safety.length} SAFETY_* line(s)`);
  if (report.dist.stale) failures.push(`dist older than ${report.dist.staleSources.length}+ source file(s): rebuild before final capture`);
  const partial = report.signature.status === "partial" ? ["signature is a published proxy; see signature.missing"] : [];
  report.verdict = { pass: failures.length === 0, failures, notes: partial };
  writeFileSync(join(dir, "final-evidence.json"), `${JSON.stringify(report, null, 2)}\n`);
  const states = [...new Set((report.desktop?.frames ?? []).map((f) => f.file).filter((f) => f && /\/1280-0\d-/.test(f)).map((f) => f.split("/").pop().replace(/^1280-|\.jpg$/g, "")))].sort();
  writeFileSync(join(dir, "meta.json"), `${JSON.stringify({ meta: { [game.evidenceSlug ?? id]: { source: `tools/retired17/final-evidence-capture.mjs, headless Chrome over loopback CDP, renderer: ${report.renderer}`, states, results: report.desktop?.results ? `captured at ${(report.desktop.results.tMs / 1000).toFixed(1)} s from the published results state` : "not reached", errors: consoleErrors.length + exceptions.length ? `${consoleErrors.length} console error(s), ${exceptions.length} exception(s)` : "none", capturedAt: report.capturedAt.slice(0, 10) } } }, null, 2)}\n`);
  return report;
}

const summary = [];
for (const id of routes) {
  console.log(`== ${id}`);
  let report;
  try { report = await captureRoute(id); }
  catch (e) { releaseAll(); report = { game: id, verdict: { pass: false, failures: [`capture crashed: ${e.message}`] } }; }
  summary.push({ game: id, pass: report.verdict.pass, renderer: report.renderer ?? null, signature: report.signature ?? null, failures: report.verdict.failures, out: report.outDir ?? null });
  console.log(JSON.stringify(summary.at(-1), null, 1));
}
mkdirSync(outRoot, { recursive: true });
writeFileSync(join(outRoot, "final-evidence-summary.json"), `${JSON.stringify({ createdAt: new Date().toISOString(), routes: summary }, null, 2)}\n`);
releaseLock();
process.exit(summary.every((r) => r.pass) ? 0 : 1);
