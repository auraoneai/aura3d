// Minimal loopback-CDP browser driver for capture.mjs (A3D_LOOKDEV_DRIVER=cdp).
//
// Local macOS runs cannot use Playwright (repo policy) and the Playwright
// bundled Chromium falls back to SwiftShader headless. This driver launches the
// installed Google Chrome with `--headless=new` and an isolated temp
// `--user-data-dir` (never a visible window), and exposes the small page API
// capture.mjs uses: newPage({deviceScaleFactor}), page.setViewportSize, goto,
// waitForFunction, evaluate, locator(sel).screenshot({path,type,quality}),
// page.close, browser.close. Same transport as
// tools/release/render-gate/cdp-capture.mjs. The SwiftShader refusal in
// capture.mjs still runs unchanged on top of it.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launchCdpBrowser({ chrome, args = [] } = {}) {
  const binary = chrome ?? process.env.A3D_LOOKDEV_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  const profile = mkdtempSync(join(tmpdir(), "a3d-lookdev-cdp-"));
  const proc = spawn(binary, [
    `--user-data-dir=${profile}`, "--remote-debugging-port=0", "--headless=new", "--no-first-run",
    "--no-default-browser-check", "--hide-scrollbars", ...args, "about:blank"
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const t = setTimeout(() => reject(new Error("cdp-driver: chrome did not start")), 30_000);
    proc.stderr.on("data", (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(t); resolve(m[1]); }
    });
    proc.on("exit", (code) => { clearTimeout(t); reject(new Error(`cdp-driver: chrome exited ${code}`)); });
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.addEventListener("open", r); ws.addEventListener("error", j); });
  let nextId = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
    } else if (msg.method) {
      for (const l of listeners) l(msg);
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const shutdown = () => {
    try { ws.close(); } catch {}
    try { proc.kill("SIGKILL"); } catch {}
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  };
  process.once("exit", shutdown);

  async function newPage({ deviceScaleFactor = 1 } = {}) {
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const cmd = (m, p) => send(m, p, sessionId);
    await cmd("Page.enable");
    await cmd("Runtime.enable");
    // Record every compressed-texture upload's internal-format enum so captures
    // can report which KTX2 target the GPU actually received (read-only hook;
    // it never calls getError, so engine error handling is unaffected).
    await cmd("Page.addScriptToEvaluateOnNewDocument", { source: `
      window.__a3dCompressedUploads = [];
      for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) { if (!C) continue;
        for (const f of ["compressedTexImage2D", "compressedTexSubImage2D", "compressedTexImage3D"]) { const o = C.prototype[f]; if (!o) continue;
          C.prototype[f] = function (...a) { const fmt = f === "compressedTexSubImage2D" ? a[6] : a[2];
            const list = window.__a3dCompressedUploads; if (list.length < 400) list.push({ fn: f, format: "0x" + Number(fmt).toString(16), w: a[3], h: a[4] }); return o.apply(this, a); }; }
        for (const f of ["texImage2D", "texSubImage2D", "texStorage2D"]) { const o = C.prototype[f]; if (!o) continue;
          C.prototype[f] = function (...a) { window.__a3dUncompressedUploads = (window.__a3dUncompressedUploads ?? 0) + 1;
            if (f === "texStorage2D" && window.__a3dCompressedUploads.length < 400) window.__a3dCompressedUploads.push({ fn: f, format: "0x" + Number(a[2]).toString(16), w: a[3], h: a[4] });
            return o.apply(this, a); }; } }
    ` });
    let viewport = { width: 1280, height: 720 };
    const consoleLines = [];
    listeners.add((msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === "Runtime.consoleAPICalled" && consoleLines.length < 200) consoleLines.push(`${msg.params.type}: ${msg.params.args.map((x) => x.value ?? x.description ?? "").join(" ")}`.slice(0, 400));
      if (msg.method === "Runtime.exceptionThrown" && consoleLines.length < 200) consoleLines.push(`exception: ${msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text}`.slice(0, 400));
    });
    const applyMetrics = () => cmd("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor, mobile: false });
    await applyMetrics();
    const evaluateValue = async (expression) => {
      const r = await cmd("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`cdp-driver evaluate: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    };
    const asCall = (fn, arg) => `(${fn.toString()})(${arg === undefined ? "" : JSON.stringify(arg)})`;
    return {
      async setViewportSize(size) { viewport = { width: size.width, height: size.height }; await applyMetrics(); },
      async goto(url) {
        const fired = new Promise((resolve) => {
          const l = (msg) => { if (msg.sessionId === sessionId && msg.method === "Page.domContentEventFired") { listeners.delete(l); resolve(); } };
          listeners.add(l);
        });
        const nav = await cmd("Page.navigate", { url });
        if (nav.errorText) throw new Error(`cdp-driver goto ${url}: ${nav.errorText}`);
        await Promise.race([fired, sleep(60_000).then(() => { throw new Error(`cdp-driver goto timeout ${url}`); })]);
      },
      async waitForFunction(fn, { timeout = 30_000 } = {}) {
        const until = Date.now() + timeout;
        while (Date.now() < until) {
          if (await evaluateValue(asCall(fn)).catch(() => false)) return;
          await sleep(100);
        }
        throw new Error(`cdp-driver waitForFunction timeout after ${timeout} ms`);
      },
      evaluate: (fn, arg) => evaluateValue(asCall(fn, arg)),
      locator(selector) {
        return {
          async screenshot({ path, type = "png", quality } = {}) {
            const rect = await evaluateValue(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`);
            if (!rect || rect.width === 0 || rect.height === 0) throw new Error(`cdp-driver: ${selector} not visible`);
            const { data } = await cmd("Page.captureScreenshot", {
              format: type === "jpeg" ? "jpeg" : "png",
              ...(type === "jpeg" && quality !== undefined ? { quality } : {}),
              clip: { ...rect, scale: 1 },
              captureBeyondViewport: false
            });
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, Buffer.from(data, "base64"));
          }
        };
      },
      consoleMessages: () => consoleLines.slice(),
      async close() { await send("Target.closeTarget", { targetId }).catch(() => {}); }
    };
  }

  return { newPage, async close() { shutdown(); } };
}
