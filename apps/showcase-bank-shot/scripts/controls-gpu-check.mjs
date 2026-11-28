#!/usr/bin/env node
// Real-GPU interactive check for the Bank Shot camera/aim/shoot controls over loopback CDP (no Playwright, no Docker).
// Headless Chrome (--headless=new, temp profile, ANGLE/Metal), attaches to the EXISTING page target (a second tab is
// reported hidden and rAF stops), serves <dist> with the repo public/ overlay, and holds /tmp/a3d-rea.lock.
//
//   node apps/showcase-bank-shot/scripts/controls-gpu-check.mjs --dist apps/showcase-bank-shot/dist --out /tmp/bank-gpu [--only perf,desktop,touch,autoplay,sweep]
//
// Writes <out>/report.json and PNG frames under <out>/frames/.
import { mkdirSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { RENDERER_PROBE, connectCdp, launchHeadlessChrome, sleep, startStaticServer } from "../../../tools/release/render-gate/cdp-browser.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : d; };
const dist = resolve(opt("dist", join(repo, "apps/showcase-bank-shot/dist")));
const out = resolve(opt("out", "/tmp/bank-gpu"));
const only = new Set((opt("only", "perf,desktop,touch,autoplay,sweep")).split(","));
const perfSeconds = Number(opt("perf-seconds", 20));
const autoplaySeconds = Number(opt("autoplay-seconds", 60));
mkdirSync(join(out, "frames"), { recursive: true });

const LOCK = "/tmp/a3d-rea.lock";
let lock = false, chrome = null, server = null;
const release = () => { try { chrome?.kill(); } catch {} try { server?.close(); } catch {} if (lock) { lock = false; try { rmdirSync(LOCK); } catch {} } };
process.on("exit", release);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { release(); process.exit(130); });
for (let i = 0; ; i += 1) {
  try { mkdirSync(LOCK); lock = true; break; } catch { if (i > 900) throw new Error("lock busy"); await sleep(2000); }
}

server = await startStaticServer({ dir: dist, overlay: join(repo, "public") });
chrome = await launchHeadlessChrome({ gpuFlags: "angle", width: 1440, height: 900 });
const cdp = await connectCdp(chrome.wsUrl);
const { targetInfos } = await cdp.send("Target.getTargets");
const pageTarget = targetInfos.find((t) => t.type === "page");
const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: pageTarget.targetId, flatten: true });
const cmd = (m, p = {}) => cdp.send(m, p, sessionId);
await cmd("Page.enable"); await cmd("Runtime.enable"); await cmd("Log.enable");
await cmd("Emulation.setFocusEmulationEnabled", { enabled: true });
await cmd("Page.bringToFront");
const exceptions = [];
cdp.ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  if (msg.sessionId !== sessionId) return;
  if (msg.method === "Runtime.exceptionThrown") exceptions.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
  if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error" && !/favicon|404/.test(msg.params.entry.text)) exceptions.push(`log: ${msg.params.entry.text}`);
});
const js = async (expression) => {
  const r = await cmd("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const shot = async (name) => {
  const buf = Buffer.from((await cmd("Page.captureScreenshot", { format: "png" })).data, "base64");
  const file = join(out, "frames", `${name}.png`);
  writeFileSync(file, buf);
  return file;
};
const S = "window.__aura3dGameSnapshot";
const snap = () => js(`(() => { const s = ${S}; return s ? { phase: s.state, aim: s.aim, camera: s.camera, shots: s.table.shotCount, cue: s.balls.cue, frame: s.frame, drawCalls: s.drawCalls, inFlight: s.currentShot.inFlight } : null; })()`);
const hook = "window.__AURA_BANK_SHOT__";

async function load({ width, height, dsf = 1, mobile = false, touch = false, query = "" }) {
  await cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dsf, mobile });
  await cmd("Emulation.setTouchEmulationEnabled", touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  await cmd("Emulation.setEmitTouchEventsForMouse", { enabled: false });
  await cmd("Page.navigate", { url: `${server.origin}/index.html${query}` });
  const t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    const ok = await js(`Boolean(${hook} && ${hook}.ready && ${hook}.ready() && ${S} && ${S}.framed)`).catch(() => false);
    if (ok) break;
    await sleep(300);
  }
  await sleep(1500);
  return Date.now() - t0;
}
async function waitAiming(ms = 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ok = await js(`(() => { const s = ${S}; return s.state === "aiming" && !s.currentShot.inFlight && s.camera.mode !== "shot"; })()`);
    if (ok) return true;
    await sleep(200);
  }
  return false;
}
const mouse = (type, x, y, extra = {}) => cmd("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, pointerType: "mouse", ...extra });
async function mouseDrag(x0, y0, dx, dy, { steps = 12, button = "left", modifiers = 0 } = {}) {
  const buttons = button === "right" ? 2 : 1;
  await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0, modifiers });
  await cmd("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button, buttons, clickCount: 1, modifiers });
  for (let i = 1; i <= steps; i += 1) {
    await cmd("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0 + (dx * i) / steps, y: y0 + (dy * i) / steps, button, buttons, modifiers });
    await sleep(8);
  }
  await cmd("Input.dispatchMouseEvent", { type: "mouseReleased", x: x0 + dx, y: y0 + dy, button, buttons: 0, clickCount: 1, modifiers });
  await sleep(500);
}
const key = async (code, keyName, type) => cmd("Input.dispatchKeyEvent", { type, code, key: keyName, windowsVirtualKeyCode: keyName === " " ? 32 : keyName.toUpperCase().charCodeAt(0) });
async function holdKey(code, keyName, ms) { await key(code, keyName, "keyDown"); await sleep(ms); await key(code, keyName, "keyUp"); await sleep(200); }
const touchEv = (type, pts) => cmd("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1, radiusX: 4, radiusY: 4, force: 1 })) });
async function frameStats(seconds) {
  return js(`new Promise((res) => { const ts = []; const t0 = performance.now(); const f0 = ${S}.frame; const tick = (t) => { ts.push(t); if (t - t0 < ${seconds * 1000}) requestAnimationFrame(tick); else { const d = []; for (let i = 1; i < ts.length; i++) d.push(ts[i] - ts[i - 1]); d.sort((a, b) => a - b); const q = (p) => d[Math.min(d.length - 1, Math.floor(p * d.length))]; const s = ${S}; res({ frames: d.length, fps: d.length / ((ts[ts.length - 1] - ts[0]) / 1000), p50: q(0.5), p95: q(0.95), p99: q(0.99), max: d[d.length - 1], drawCalls: s.drawCalls, gameFrames: s.frame - f0 }); } }; requestAnimationFrame(tick); })`);
}
const struck = (a, b) => b.shots > a.shots || b.inFlight || (b.cue && b.cue.speed > 0.05) || b.camera.mode === "shot";
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const report = { dist, renderer: null, runs: {}, exceptions };
const check = (run, name, pass, detail) => { const r = (report.runs[run] ??= {}); (r.checks ??= []).push({ name, pass: Boolean(pass), detail }); console.log(`${pass ? "PASS" : "FAIL"} [${run}] ${name} ${JSON.stringify(detail ?? "")}`); };

try {
  // ---------------------------------------------------------------- perf (idle aiming + autoplay) --
  if (only.has("perf")) {
    await load({ width: 1440, height: 900, dsf: 1 });
    report.renderer = await js(RENDERER_PROBE);
    report.runs.perf = { idle: await frameStats(perfSeconds) };
    await load({ width: 1440, height: 900, dsf: 1, query: "?autoplay=1" });
    report.runs.perf.autoplay = await frameStats(perfSeconds);
    console.log("perf", JSON.stringify(report.runs.perf));
  }

  // ---------------------------------------------------------------- desktop --
  if (only.has("desktop")) {
    for (const [w, h, dsf] of [[1440, 900, 1], [2155, 1123, 2]]) {
      const run = `desktop-${w}x${h}@${dsf}`;
      await load({ width: w, height: h, dsf });
      report.renderer ??= await js(RENDERER_PROBE);
      const cx = w * 0.5, cy = h * 0.45;
      let a = await snap();
      if (w === 1440) (report.runs[run] ??= {}).frames = { behindCue: await shot(`${run}-behind-cue`) };
      // 1) left drag: yaw and aim together
      await mouseDrag(cx, cy, 160, 0);
      let b = await snap();
      const dAim = angDiff(a.aim.aimAngle, b.aim.aimAngle);
      check(run, "left drag rotates aim", Math.abs(dAim) > 0.3, { dAim });
      check(run, "camera follows aim (stays behind cue)", Math.abs(angDiff(b.camera.yawDeg * Math.PI / 180, b.aim.aimAngle)) < 0.05, { yaw: b.camera.yawDeg, aim: b.aim.aimAngle });
      check(run, "drag did not strike", b.shots === a.shots && !b.inFlight, { shots: b.shots });
      // vertical drag pitches
      await mouseDrag(cx, cy, 0, -120);
      const c0 = await snap();
      check(run, "vertical drag changes pitch", Math.abs(c0.camera.pitchDeg - b.camera.pitchDeg) > 8, { from: b.camera.pitchDeg, to: c0.camera.pitchDeg });
      // 2) shift-drag looks, aim unchanged
      a = await snap();
      await mouseDrag(cx, cy, 200, 0, { modifiers: 8 });
      b = await snap();
      check(run, "shift-drag looks round, aim unchanged", Math.abs(angDiff(a.aim.aimAngle, b.aim.aimAngle)) < 1e-9 && Math.abs(b.camera.lookOffsetDeg) > 20, { aim0: a.aim.aimAngle, aim1: b.aim.aimAngle, look: b.camera.lookOffsetDeg });
      // right-drag looks too
      a = b;
      await mouseDrag(cx, cy, -120, 0, { button: "right" });
      b = await snap();
      check(run, "right-drag looks round, aim unchanged", Math.abs(angDiff(a.aim.aimAngle, b.aim.aimAngle)) < 1e-9 && Math.abs(b.camera.lookOffsetDeg - a.camera.lookOffsetDeg) > 15, { look0: a.camera.lookOffsetDeg, look1: b.camera.lookOffsetDeg });
      if (w === 1440) report.runs[run].frames.look = await shot(`${run}-look`);
      // C re-centres
      await holdKey("KeyC", "c", 80);
      await sleep(900);
      b = await snap();
      check(run, "C re-centres behind the cue", Math.abs(b.camera.lookOffsetDeg) < 1e-6 && Math.abs(angDiff(b.camera.yawDeg * Math.PI / 180, b.aim.aimAngle)) < 0.05, { look: b.camera.lookOffsetDeg });
      // 3) wheel zoom
      a = await snap();
      await cmd("Input.dispatchMouseEvent", { type: "mouseWheel", x: cx, y: cy, deltaX: 0, deltaY: 400 });
      await sleep(700);
      b = await snap();
      check(run, "wheel down zooms out", b.camera.distance > a.camera.distance + 0.2, { from: a.camera.distance, to: b.camera.distance });
      await cmd("Input.dispatchMouseEvent", { type: "mouseWheel", x: cx, y: cy, deltaX: 0, deltaY: -900 });
      await sleep(700);
      const c = await snap();
      check(run, "wheel up zooms in", c.camera.distance < b.camera.distance - 0.3, { from: b.camera.distance, to: c.camera.distance });
      check(run, "page did not scroll", (await js("window.scrollY")) === 0, null);
      // 4) A/D still turn the aim
      a = await snap();
      await holdKey("KeyD", "d", 400);
      b = await snap();
      check(run, "D turns the aim", Math.abs(angDiff(a.aim.aimAngle, b.aim.aimAngle)) > 0.2, { d: angDiff(a.aim.aimAngle, b.aim.aimAngle) });
      await holdKey("KeyA", "a", 400);
      const b2 = await snap();
      check(run, "A turns the aim back", angDiff(b.aim.aimAngle, b2.aim.aimAngle) < -0.2, { d: angDiff(b.aim.aimAngle, b2.aim.aimAngle) });
      // 5) click-hold charges, Esc cancels
      await mouse("mouseMoved", cx, cy, { buttons: 0 });
      await mouse("mousePressed", cx, cy);
      await sleep(450);
      a = await snap();
      check(run, "click-hold charges", a.aim.charging && a.aim.charge > 0.05, { charge: a.aim.charge });
      if (w === 1440) report.runs[run].frames.charging = await shot(`${run}-charging-meter`);
      await key("Escape", "Escape", "keyDown"); await key("Escape", "Escape", "keyUp");
      await sleep(100);
      await mouse("mouseReleased", cx, cy);
      await sleep(300);
      b = await snap();
      const paused = await js("window.__AURA_BANK_SHOT__ && document.querySelector('.a3g-pause, [data-a3g-pause]') ? 'menu' : 'none'");
      check(run, "Esc cancels the charge; release then does not strike", !b.aim.charging && b.shots === a.shots && !b.inFlight, { shots: b.shots, paused });
      // right-click cancels
      await mouse("mousePressed", cx, cy);
      await sleep(400);
      await cmd("Input.dispatchMouseEvent", { type: "mousePressed", x: cx, y: cy, button: "right", buttons: 3, clickCount: 1 });
      await cmd("Input.dispatchMouseEvent", { type: "mouseReleased", x: cx, y: cy, button: "right", buttons: 1, clickCount: 1 });
      await mouse("mouseReleased", cx, cy);
      await sleep(300);
      const rc = await snap();
      check(run, "right-click cancels a charge", !rc.aim.charging && rc.shots === a.shots, { shots: rc.shots });
      // 6) click-hold-release strikes
      a = await snap();
      await mouse("mousePressed", cx, cy);
      await sleep(700);
      await mouse("mouseReleased", cx, cy);
      await sleep(150);
      b = await snap();
      check(run, "click-hold-release strikes", struck(a, b), { inFlight: b.inFlight, cueSpeed: b.cue?.speed, mode: b.camera.mode });
      await sleep(900);
      const post = await snap();
      check(run, "post-shot camera opens up", post.camera.mode === "shot" && post.camera.pitchDeg > a.camera.pitchDeg + 5, { mode: post.camera.mode, pitch: post.camera.pitchDeg });
      if (w === 1440) report.runs[run].frames.postShot = await shot(`${run}-post-shot`);
      let back = await waitAiming(30000);
      if (!back) {
        // A scratch leaves ball in hand: the raised placement view, then a click places the ball and aiming resumes.
        const p = await snap();
        if (p.phase === "ball-in-hand") {
          check(run, "ball in hand uses the raised placement view", p.camera.mode === "place" && p.camera.pitchDeg > 45, { pitch: p.camera.pitchDeg });
          if (w === 1440) report.runs[run].frames.ballInHand = await shot(`${run}-ball-in-hand`);
          await mouseDrag(cx - 200, cy + 60, 30, 0);
          await mouse("mousePressed", cx - 170, cy + 60); await sleep(60); await mouse("mouseReleased", cx - 170, cy + 60);
          back = await waitAiming(10000);
          check(run, "drag + click places the cue ball", back, null);
        }
      }
      await sleep(1500);
      const c2 = await snap();
      check(run, "camera returns behind the cue at the player's pitch and zoom", back && c2.camera.mode === "aim" && Math.abs(c2.camera.pitchDeg - a.camera.userPitchDeg) < 1 && Math.abs(c2.camera.distance - a.camera.userDistance) < 0.05 && Math.abs(angDiff(c2.camera.yawDeg * Math.PI / 180, c2.aim.aimAngle)) < 0.05, { userPitch: a.camera.userPitchDeg, pitch: c2.camera.pitchDeg, userDistance: a.camera.userDistance, distance: c2.camera.distance, mode: c2.camera.mode });
      // 7) Space hold/release strikes
      if (c2.phase === "aiming") {
        a = c2;
        await holdKey("Space", " ", 500);
        await sleep(0);
        b = await snap();
        check(run, "Space hold/release strikes", struck(a, b), { inFlight: b.inFlight, cueSpeed: b.cue?.speed });
      }
    }
  }

  // ---------------------------------------------------------------- touch --
  if (only.has("touch")) {
    for (const [w, h, dsf, label] of [[390, 844, 3, "iphone"], [1024, 1366, 2, "ipad"], [412, 915, 2.625, "android"]]) {
      const run = `touch-${label}-${w}x${h}@${dsf}`;
      await load({ width: w, height: h, dsf, mobile: true, touch: true });
      // Show the touch controls (first touch reveals them).
      await touchEv("touchStart", [[w * 0.5, h * 0.3]]); await touchEv("touchEnd", []);
      await sleep(600);
      const layout = await js(`(() => { const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return b.width ? { x: b.left, y: b.top, w: b.width, h: b.height } : null; }; return { strike: r('.a3g-tc[data-control="charge"]'), stick: r('.a3g-tc[data-control="stick"]'), strip: r('.bank-strip'), look: r('.bank-look'), cue: r('.bank-behind'), credit: r('.a3d-credit'), touchClass: document.documentElement.classList.contains("bank-touch") }; })()`);
      report.runs[run] = { layout, checks: [], frames: { defaultView: await shot(`${run}-default`) } };
      check(run, "touch controls visible", layout.touchClass && layout.strike && layout.strip && layout.look, layout);
      const cx = w * 0.5, cy = h * 0.42;
      let a = await snap();
      // one-finger drag rotates, never strikes (long still hold first)
      await touchEv("touchStart", [[cx, cy]]);
      await sleep(900);
      for (let i = 1; i <= 12; i += 1) { await touchEv("touchMove", [[cx + i * 10, cy]]); await sleep(16); }
      await sleep(400);
      await touchEv("touchEnd", []);
      await sleep(500);
      let b = await snap();
      check(run, "one-finger drag rotates aim", Math.abs(angDiff(a.aim.aimAngle, b.aim.aimAngle)) > 0.2, { d: angDiff(a.aim.aimAngle, b.aim.aimAngle) });
      check(run, "one-finger drag (with a long hold) never strikes", b.shots === a.shots && !b.inFlight && !b.aim.charging, { shots: b.shots });
      // pinch zoom
      a = b;
      await touchEv("touchStart", [[cx - 40, cy], [cx + 40, cy]]);
      for (let i = 1; i <= 10; i += 1) { await touchEv("touchMove", [[cx - 40 - i * 10, cy], [cx + 40 + i * 10, cy]]); await sleep(16); }
      await touchEv("touchEnd", []);
      await sleep(700);
      b = await snap();
      check(run, "pinch out zooms in", b.camera.distance < a.camera.distance - 0.2, { from: a.camera.distance, to: b.camera.distance });
      // two-finger drag looks
      a = b;
      await touchEv("touchStart", [[cx - 50, cy], [cx + 50, cy]]);
      for (let i = 1; i <= 12; i += 1) { await touchEv("touchMove", [[cx - 50 + i * 12, cy], [cx + 50 + i * 12, cy]]); await sleep(16); }
      await touchEv("touchEnd", []);
      await sleep(700);
      b = await snap();
      check(run, "two-finger drag looks, aim unchanged", Math.abs(angDiff(a.aim.aimAngle, b.aim.aimAngle)) < 1e-9 && Math.abs(b.camera.lookOffsetDeg) > 10, { look: b.camera.lookOffsetDeg });
      // CUE button re-centres
      const cue = layout.cue;
      if (cue) { await touchEv("touchStart", [[cue.x + cue.w / 2, cue.y + cue.h / 2]]); await touchEv("touchEnd", []); await sleep(900); }
      const rc = await snap();
      check(run, "CUE button re-centres", Math.abs(rc.camera.lookOffsetDeg) < 1e-6, { look: rc.camera.lookOffsetDeg });
      // fine strip
      const strip = layout.strip;
      a = rc;
      await touchEv("touchStart", [[strip.x + 20, strip.y + strip.h / 2]]);
      for (let i = 1; i <= 10; i += 1) { await touchEv("touchMove", [[strip.x + 20 + i * 10, strip.y + strip.h / 2]]); await sleep(16); }
      await touchEv("touchEnd", []);
      await sleep(300);
      b = await snap();
      const fine = angDiff(a.aim.aimAngle, b.aim.aimAngle);
      check(run, "fine strip turns aim at ~0.2x", Math.abs(fine) > 0.02 && Math.abs(fine) < 0.15, { fine, expectFull: 100 * 0.25 * Math.PI / 180 });
      // STRIKE drag-off cancels
      const st = layout.strike;
      const sx = st.x + st.w / 2, sy = st.y + st.h / 2;
      a = b;
      await touchEv("touchStart", [[sx, sy]]);
      await sleep(400);
      await touchEv("touchMove", [[sx - st.w - 60, sy - 80]]);
      await sleep(100);
      await touchEv("touchEnd", []);
      await sleep(400);
      b = await snap();
      check(run, "dragging off STRIKE cancels", b.shots === a.shots && !b.aim.charging, { shots: b.shots });
      report.runs[run].frames.controls = await shot(`${run}-controls`);
      // STRIKE hold/release strikes
      a = b;
      await touchEv("touchStart", [[sx, sy]]);
      await sleep(600);
      await touchEv("touchEnd", []);
      await sleep(150);
      b = await snap();
      check(run, "STRIKE hold/release strikes", struck(a, b), { inFlight: b.inFlight, cueSpeed: b.cue?.speed, mode: b.camera.mode });
      const vv = await js("({ scrollY: window.scrollY, scale: window.visualViewport ? window.visualViewport.scale : 1, docScroll: document.scrollingElement.scrollTop })");
      check(run, "page did not scroll or zoom", vv.scrollY === 0 && vv.docScroll === 0 && Math.abs(vv.scale - 1) < 1e-6, vv);
      if (label === "iphone") { await sleep(1000); report.runs[run].frames.postShot = await shot(`${run}-post-shot`); }
    }
  }

  // ---------------------------------------------------------------- 60 s autoplay --
  if (only.has("autoplay")) {
    await load({ width: 1440, height: 900, dsf: 1, query: "?autoplay=1" });
    const s0 = await snap();
    const ex0 = exceptions.length;
    const stats = await frameStats(autoplaySeconds);
    const s1 = await snap();
    const aimFollow = await js(`(() => { const s = ${S}; return { mode: s.camera.mode, yaw: s.camera.yawDeg, aim: s.aim.aimAngle }; })()`);
    report.runs.autoplay = { stats, shots: [s0.shots, s1.shots], frames: [s0.frame, s1.frame], exceptions: exceptions.length - ex0, aimFollow };
    check("autoplay", "frames climb", s1.frame > s0.frame + autoplaySeconds * 30, { f0: s0.frame, f1: s1.frame });
    check("autoplay", "shots played", s1.shots > s0.shots + 3, { shots: [s0.shots, s1.shots] });
    check("autoplay", "0 exceptions", exceptions.length === ex0, exceptions.slice(ex0));
    report.runs.autoplay.frames.overhead = undefined;
  }

  // ---------------------------------------------------------------- clipping sweep --
  if (only.has("sweep")) {
    await load({ width: 1440, height: 900, dsf: 1 });
    const rows = [];
    const frames = {};
    for (const zoom of ["min", "max"]) {
      for (let yaw = 0; yaw < 360; yaw += 15) {
        const r = await js(`(() => { const c = window.__AURA_BANK_SHOT__.cameraGoal({ yawDeg: ${yaw}, pitchDeg: 0, distance: ${zoom === "min" ? 0 : 99}, snap: true, settleFrames: 60 }); return c; })()`);
        const [x, y, z] = r.eye;
        const inRoom = x >= -4.6 - 1e-6 && x <= 3.5 + 1e-6 && y >= -0.44 - 1e-6 && y <= 2.35 + 1e-6 && z >= -2.6 - 1e-6 && z <= 4.0 + 1e-6;
        const overTable = Math.abs(x) < 1.71 && Math.abs(z) < 1.11;
        const aboveRail = !overTable || y >= 0.102 - 1e-6;
        rows.push({ zoom, yaw, eye: r.eye, pitch: r.pitchDeg, distance: r.distance, clearance: r.clearance, lampHidden: r.lampOccluding, inRoom, overTable, aboveRail });
        if ([0, 90, 180, 270].includes(yaw)) {
          await sleep(250);
          frames[`${zoom}-${yaw}`] = await shot(`sweep-minpitch-${zoom}zoom-yaw${yaw}`);
        }
      }
    }
    // overhead
    await js(`window.__AURA_BANK_SHOT__.cameraGoal({ yawDeg: 0, pitchDeg: 90, distance: 99, snap: true, settleFrames: 60 })`);
    await sleep(250);
    frames.overhead = await shot("overhead-maxzoom");
    report.runs.sweep = { rows, frames, checks: [] };
    check("sweep", "eye inside the room for all 48 poses", rows.every((r) => r.inRoom), rows.filter((r) => !r.inRoom));
    check("sweep", "eye above the rail inside the table footprint", rows.every((r) => r.aboveRail), rows.filter((r) => !r.aboveRail));
    check("sweep", "no NaN eye", rows.every((r) => r.eye.every(Number.isFinite)), null);
  }
} finally {
  report.exceptions = exceptions;
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2));
  const all = Object.values(report.runs).flatMap((r) => r.checks ?? []);
  console.log(`\n${all.filter((c) => c.pass).length}/${all.length} checks pass, ${exceptions.length} exceptions, renderer ${report.renderer}`);
  release();
}
