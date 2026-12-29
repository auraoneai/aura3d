#!/usr/bin/env node
// Flash check of the live games on a real GPU: records each game's canvas and its full-screen HTML layers, then runs
// "aura3d film qa" (WCAG 2.3.1) on what a player would have seen.
//   node tools/real-gpu/flash-check.mjs --base https://auraone.ai/aura3d --out <dir> [--games a,b] [--backends webgpu,webgl2]
//     [--clips 3] [--seconds 15] [--settle 10] [--seed 7] [--sizes 960x540,640x360] [--min-fps 25] [--chrome <path>] [--ffmpeg <path>] [--aura3d <path>]
// One browser at a time. Clips follow each other in one page load, so they show different moments of the same seeded run.
// A software renderer, or a clip under --min-fps at every size, is reported as "not measured", never as passed.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_CHROME, RENDERER_PROBE, connectCdp, launchHeadlessChrome, openPage, pageDiagnostics, sleep } from "../release/render-gate/cdp-browser.mjs";
import { OVERLAY_SAMPLER, compositeLayers, layersAt, parseLayer } from "./flash-overlays.mjs";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const opt = (name, fallback) => { const i = process.argv.indexOf("--" + name); return i < 0 ? fallback : process.argv[i + 1]; };
const list = (name, fallback) => opt(name, fallback).split(",").filter(Boolean);
const base = opt("base", ""), out = opt("out", "");
if (!base || !out) { console.error("usage: flash-check.mjs --base <site> --out <dir> [--games a,b] [--backends webgpu,webgl2] [--clips 3]"); process.exit(2); }
const seconds = Number(opt("seconds", "15")), clips = Number(opt("clips", "3")), settle = Number(opt("settle", "10")), minFps = Number(opt("min-fps", "25"));
const sizes = list("sizes", "960x540,640x360").map((s) => s.split("x").map(Number));
const ffmpeg = opt("ffmpeg", "ffmpeg"), aura3d = opt("aura3d", "aura3d"), wanted = list("games", "");
const games = JSON.parse(readFileSync(join(root, "docs/workflows/game-inventory.json"), "utf8")).games
  .filter((g) => g.kind === "game" && g.status === "live" && (!wanted.length || wanted.includes(g.slug)));

const START = "(async()=>{const c=[...document.querySelectorAll('canvas')].filter(c=>c.clientWidth>300).sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0];if(!c)throw new Error('no canvas');const type=['video/mp4;codecs=avc1.640028','video/webm;codecs=vp9','video/webm'].find(t=>MediaRecorder.isTypeSupported(t));const parts=[],r=new MediaRecorder(c.captureStream(),{mimeType:type,videoBitsPerSecond:8000000});r.ondataavailable=e=>e.data.size&&parts.push(e.data);r.start(1000);" + OVERLAY_SAMPLER + ";await new Promise(s=>setTimeout(s," + seconds * 1000 + "));const log=window.__stopOverlayLog();await new Promise(s=>{r.onstop=s;r.stop()});window.__clip=new Uint8Array(await new Blob(parts).arrayBuffer());return JSON.stringify({type,bytes:window.__clip.length,log})})()";
// The engine catches WebGPU validation errors without logging them, and a rejected draw leaves a wrong picture, so count them here.
const GPU_ERRORS = "(()=>{if(!globalThis.GPUAdapter)return;const m=globalThis.__gpuErrors=new Map(),add=e=>{const t=String(e&&e.message).slice(0,400);m.set(t,(m.get(t)||0)+1)};const r=GPUAdapter.prototype.requestDevice;GPUAdapter.prototype.requestDevice=async function(...a){const d=await r.apply(this,a);d.addEventListener('uncapturederror',e=>add(e.error));return d};const p=GPUDevice.prototype.popErrorScope;GPUDevice.prototype.popErrorScope=function(){return p.call(this).then(e=>{if(e)add(e);return e})}})()";
const CHUNK = 3 * 1024 * 1024;
const part = (o) => "(()=>{const s=window.__clip.subarray(" + o + "," + (o + CHUNK) + ");let t='';for(let i=0;i<s.length;i+=32768)t+=String.fromCharCode.apply(null,s.subarray(i,i+32768));return btoa(t)})()";

const width = 640;

/** Frame times, size and real frame rate of a clip. */
function probeClip(video) {
  const probe = spawnSync(ffmpeg, ["-hide_banner", "-i", video, "-map", "0:v:0", "-vf", "scale=" + width + ":-2,showinfo", "-fps_mode", "passthrough", "-f", "null", "-"], { encoding: "utf8", maxBuffer: 1 << 28 });
  const times = [...probe.stderr.matchAll(/pts_time:\s*([\d.]+)/g)].map((m) => Number(m[1])), size = /\bs:(\d+)x(\d+)/.exec(probe.stderr);
  if (times.length < 2 || !size) return { times, fps: 0 };
  return { times, height: Number(size[2]), fps: +((times.length - 1) / (times.at(-1) - times[0])).toFixed(2) };
}

/** Decodes a clip, draws the logged layers over every frame and scans the result. */
async function scan({ log, dir, video, probe: { times, height, fps } }) {
  if (!height) return { measured: false, reason: "no frames decoded", frames: times.length };
  const duration = times.at(-1) - times[0], bytes = width * height * 3;
  const longestGap = +Math.max(...times.slice(1).map((t, i) => t - times[i])).toFixed(3);
  const frames = mkdtempSync(join(tmpdir(), "flash-frames-")), unmodelled = new Set();
  try {
    const decode = spawn(ffmpeg, ["-v", "error", "-i", video, "-map", "0:v:0", "-vf", "scale=" + width + ":-2", "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { stdio: ["ignore", "pipe", "ignore"] });
    const encode = spawn(ffmpeg, ["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", width + "x" + height, "-r", "30", "-i", "-", "-compression_level", "1", join(frames, "%05d.png")], { stdio: ["pipe", "ignore", "ignore"] });
    let left = Buffer.alloc(0), n = 0;
    for await (const chunk of decode.stdout) {
      left = left.length ? Buffer.concat([left, chunk]) : chunk;
      while (left.length >= bytes) {
        const frame = Buffer.from(left.subarray(0, bytes)); left = left.subarray(bytes);
        const layers = layersAt(log, ((times[n] ?? times.at(-1)) - times[0]) * 1000).map(parseLayer);
        for (const layer of layers) if (layer.unmodelled) unmodelled.add(layer.unmodelled.slice(0, 120));
        compositeLayers(frame, width, height, layers); n++;
        if (!encode.stdin.write(frame)) await new Promise((r) => encode.stdin.once("drain", r));
      }
    }
    encode.stdin.end(); await new Promise((r) => encode.once("close", r));
    const qa = await new Promise((done) => {
      const child = spawn(aura3d, ["film", "qa", frames, "--fps", String(fps), "--json"]), text = { stdout: "", stderr: "" };
      for (const k of ["stdout", "stderr"]) child[k].on("data", (d) => { text[k] += d; });
      child.on("error", (error) => { text.stderr += error.message; done(text); }); child.on("close", () => done(text));
    });
    let report; try { report = JSON.parse(qa.stdout); } catch { return { measured: false, reason: "film qa gave no report: " + qa.stderr.slice(0, 200), fps }; }
    writeFileSync(join(dir, "qa.json"), qa.stdout);
    const violations = report.flash.spans.filter((s) => s.violation);
    for (const [k, s] of [...violations].sort((a, b) => b.peakAreaFraction - a.peakAreaFraction).slice(0, 2).entries()) {
      const from = Math.max(1, Math.min(report.frames - 11, s.startFrame + 1));
      spawnSync(ffmpeg, ["-v", "error", "-y", "-start_number", String(from), "-i", join(frames, "%05d.png"), "-vf", "scale=426:-2,tile=4x3", "-frames:v", "1", "-q:v", "4", join(dir, "violation" + k + ".jpg")]);
    }
    return {
      measured: fps >= minFps, ...(fps >= minFps ? {} : { reason: "under " + minFps + " fps" }), fps, frames: report.frames, seconds: +duration.toFixed(1), longestGap,
      passed: report.passed, violations: violations.length, fullFrame: violations.filter((s) => s.scope === "full-frame").length,
      flaggedSeconds: +(violations.reduce((t, s) => t + s.endFrame - s.startFrame + 1, 0) / fps).toFixed(1), peakGeneral: report.flash.peakGeneral, peakRed: report.flash.peakRed, pops: report.popCount,
      spans: violations.map((s) => ({ kind: s.kind, scope: s.scope, from: +(s.startFrame / fps).toFixed(2), to: +(s.endFrame / fps).toFixed(2), perSecond: s.peakFlashesPerSecond, area: s.peakAreaFraction, box: s.box })),
      overlays: log.length > 1 ? log.length : 0, unmodelledOverlays: [...unmodelled]
    };
  } finally { rmSync(frames, { recursive: true, force: true }); }
}

async function record(game, backend, [w, h]) {
  const row = { game: game.slug, backend, size: w + "x" + h, clips: [] }, chrome = await launchHeadlessChrome({ chrome: opt("chrome", DEFAULT_CHROME), width: w, height: h, gpuFlags: "angle", extraArgs: ["--enable-unsafe-webgpu", "--mute-audio"] });
  try {
    const cdp = await connectCdp(chrome.wsUrl), tab = await openPage(cdp, { width: w, height: h });
    row.renderer = await tab.evalJs(RENDERER_PROBE);
    if (!row.renderer || /swiftshader|llvmpipe|software|basic render/i.test(row.renderer)) throw new Error("software renderer: " + row.renderer);
    if (backend === "webgl2") await tab.cmd("Page.addScriptToEvaluateOnNewDocument", { source: "try{Object.defineProperty(Navigator.prototype,'gpu',{get:()=>undefined,configurable:true});}catch{}" });
    else await tab.cmd("Page.addScriptToEvaluateOnNewDocument", { source: GPU_ERRORS });
    const t0 = Date.now(); await tab.cmd("Page.navigate", { url: base + game.url + "?autoplay=1&seed=" + opt("seed", "7") });
    while (Date.now() - t0 < 110000) { await sleep(1000); row.ready = await tab.evalJs("document.body?.dataset?.aura3dReady??null").catch(() => null); if (row.ready === "true" || row.ready === "error") break; }
    row.readySeconds = Math.round((Date.now() - t0) / 1000); await sleep(settle * 1000);
    for (let k = 0, retries = 0; k < clips; k++) {
      let info;
      try { info = JSON.parse(await tab.evalJs(START, { awaitPromise: true })); } catch (error) {
        // Some games reload the page when a run ends: wait for the new page and take this clip again.
        if (!/navigated|context was destroyed|Cannot find context/i.test(String(error.message)) || ++retries > 3) throw error;
        for (let s = 0; s < 60; s++) { await sleep(1000); if (await tab.evalJs("document.body?.dataset?.aura3dReady==='true'").catch(() => false)) break; }
        await sleep(3000); k--; continue;
      }
      const parts = [], dir = join(out, game.slug + "." + backend, "clip" + k); mkdirSync(dir, { recursive: true });
      for (let o = 0; o < info.bytes; o += CHUNK) parts.push(Buffer.from(await tab.evalJs(part(o)), "base64"));
      const video = join(dir, "clip" + (info.type.includes("mp4") ? ".mp4" : ".webm")); writeFileSync(video, Buffer.concat(parts)); writeFileSync(join(dir, "overlays.json"), JSON.stringify(info.log));
      row.clips.push({ video, log: info.log, dir });
      if (h > sizes.at(-1)[1] && (row.clips.at(-1).probe = probeClip(video)).fps < minFps) break; // too slow at this size
    }
    row.gpuErrors = JSON.parse(await tab.evalJs("JSON.stringify([...(globalThis.__gpuErrors||[])].sort((a,b)=>b[1]-a[1]).slice(0,4))"));
    row.errors = pageDiagnostics(cdp, tab.sessionId).consoleAll.filter((m) => m.type === "error").map((m) => m.text.slice(0, 180)).slice(0, 4);
  } catch (error) { row.fatal = String(error.message).slice(0, 220); } finally { chrome.kill(); }
  for (const clip of row.clips) clip.probe ??= probeClip(clip.video);
  row.fast = row.clips.length === clips && row.clips.every((c) => c.probe.fps >= minFps);
  return row;
}

/** Scans a run's clips, with the browser closed so that the scan does not slow the recording. */
async function judge({ fast, ...row }) {
  const scanned = await Promise.all(row.clips.map(scan));
  return { ...row, clips: scanned, measured: scanned.length === clips && scanned.every((c) => c.measured), passed: !row.gpuErrors?.length && scanned.length === clips && scanned.every((c) => c.measured && c.passed) };
}

mkdirSync(out, { recursive: true });
const rows = [];
for (const game of games) for (const backend of list("backends", "webgpu,webgl2")) {
  let taken; const slower = [];
  for (const size of sizes) { taken = await record(game, backend, size); if (taken.fast || taken.fatal?.startsWith("software")) break; slower.push({ size: taken.size, fps: taken.clips.map((c) => c.probe.fps), fatal: taken.fatal }); }
  const row = { ...await judge(taken), ...(slower.length ? { slower } : {}) };
  rows.push(row); writeFileSync(join(out, "summary.json"), JSON.stringify({ base, generatedAt: new Date().toISOString(), rows }, null, 1));
  console.log([row.game, row.backend, row.size, row.passed ? "PASS" : row.gpuErrors?.length ? "GPU_ERRORS" : row.measured ? "FLASHES" : "NOT_MEASURED", "fps " + row.clips.map((c) => c.fps ?? "-").join("/"), "violations " + row.clips.map((c) => c.violations ?? "-").join("/"), "flagged s " + row.clips.map((c) => c.flaggedSeconds ?? "-").join("/"), row.fatal ?? "", row.errors?.length ? "errors " + row.errors.length : ""].join(" | "));
}
const failed = rows.filter((r) => !r.passed);
console.log("FLASH_CHECK_DONE", rows.length, "runs,", failed.length, "not passed");
process.exit(failed.length ? 1 : 0);
