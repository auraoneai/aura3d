// Shared loopback-CDP plumbing for real-GPU captures: a static file server on 127.0.0.1, a headless Chrome with an
// isolated temp profile, and a flat-session CDP client. Used by cdp-capture.mjs and tools/retired17/final-evidence-capture.mjs.
// No Playwright, no Docker: Chrome's own DevTools protocol over a loopback WebSocket.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, statSync, rmSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { tmpdir } from "node:os";

export const DEFAULT_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
export const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".glb": "model/gltf-binary", ".ktx2": "image/ktx2", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".svg": "image/svg+xml", ".hdr": "application/octet-stream" };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Serve `dir` on 127.0.0.1; files missing from it fall back to `overlay` (e.g. the monorepo `public/` tree the deploy copies in). */
export async function startStaticServer({ dir, overlay, port = 0 }) {
  const root = normalize(dir);
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    let file = normalize(join(root, decodeURIComponent(url.pathname)));
    if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file) && overlay) { const alt = normalize(join(overlay, decodeURIComponent(url.pathname))); if (alt.startsWith(normalize(overlay)) && existsSync(alt) && statSync(alt).isFile()) file = alt; }
    if (!existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(Number(port), "127.0.0.1", r));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => { try { server.close(); server.closeAllConnections?.(); } catch {} } };
}

/** Launch headless Chrome (`--headless=new`, temp profile, DevTools on a random loopback port). `kill()` is idempotent. */
export async function launchHeadlessChrome({ chrome = DEFAULT_CHROME, width = 1280, height = 720, gpuFlags, extraArgs = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), "a3d-cdp-"));
  const proc = spawn(chrome, [`--user-data-dir=${profile}`, "--remote-debugging-port=0", "--headless=new", "--no-first-run", "--no-default-browser-check", ...(gpuFlags === "angle" ? ["--use-angle=metal", "--enable-gpu-rasterization", "--ignore-gpu-blocklist"] : []), "--autoplay-policy=no-user-gesture-required", `--window-size=${width},${height}`, ...extraArgs, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let killed = false;
  const kill = () => { if (killed) return; killed = true; try { proc.kill("SIGKILL"); } catch {} try { rmSync(profile, { recursive: true, force: true }); } catch {} };
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const t = setTimeout(() => { kill(); reject(new Error("chrome did not start")); }, 30000);
    proc.stderr.on("data", (d) => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); resolve(m[1]); } });
    proc.on("exit", (code) => { clearTimeout(t); if (!killed) reject(new Error(`chrome exited early (${code})`)); });
  });
  return { proc, wsUrl, profile, kill };
}

/**
 * Flat-session CDP client. Every event is kept in `events` with its `sessionId`. Auto-attached children (workers) get
 * Runtime/Log enabled and are mapped to their parent page session in `parentOf`, so per-page diagnostics include them.
 */
export async function connectCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
  let id = 0;
  const pending = new Map(), events = [], pageSessions = new Set(), parentOf = new Map();
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const i = ++id; pending.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); });
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const { resolve, reject } = pending.get(msg.id); pending.delete(msg.id); msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result); return; }
    if (!msg.method) return;
    events.push(msg);
    if (msg.method === "Target.attachedToTarget" && !pageSessions.has(msg.params.sessionId)) {
      const child = msg.params.sessionId;
      if (msg.sessionId) parentOf.set(child, msg.sessionId);
      for (const method of ["Runtime.enable", "Log.enable"]) send(method, {}, child).catch(() => {});
      send("Runtime.runIfWaitingForDebugger", {}, child).catch(() => {});
    }
  });
  const close = () => { try { ws.close(); } catch {} };
  return { ws, send, events, pageSessions, parentOf, close };
}

/** Open a new tab attached as a flat session, with Page/Runtime/Log/Network enabled and the device metrics applied. */
export async function openPage(cdp, { width, height, deviceScaleFactor = 1, mobile = false, touch = false, reducedMotion = false, perf = false } = {}) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  cdp.pageSessions.add(sessionId);
  const cmd = (method, params) => cdp.send(method, params, sessionId);
  await cmd("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await cmd("Page.enable"); await cmd("Runtime.enable"); await cmd("Log.enable"); await cmd("Network.enable");
  if (perf) await cmd("Performance.enable");
  await cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile });
  if (touch) await cmd("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  if (reducedMotion) await cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  const evalJs = async (expression, { awaitPromise = false } = {}) => {
    const r = await cmd("Runtime.evaluate", { expression, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  /** Screenshot -> Buffer. format "png" | "jpeg". */
  const shot = async (format = "png", quality = 90) => Buffer.from((await cmd("Page.captureScreenshot", format === "jpeg" ? { format, quality } : { format })).data, "base64");
  const closeTab = () => cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  return { targetId, sessionId, cmd, evalJs, shot, closeTab };
}

/** The UNMASKED_RENDERER_WEBGL string from a fresh WebGL2 context in the page (null if no WebGL2, "n/a" if the extension is hidden). */
export const RENDERER_PROBE = `(() => { const c = document.createElement("canvas"); const gl = c.getContext("webgl2"); if (!gl) return null; const e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : "n/a"; })()`;

/** Console, log, exception and network failures for one page session (and its auto-attached workers). */
export function pageDiagnostics(cdp, sessionId) {
  const mine = (e) => e.sessionId === sessionId || cdp.parentOf.get(e.sessionId) === sessionId;
  const tag = (e) => (e.sessionId === sessionId ? "" : "[worker] ");
  const evs = cdp.events.filter(mine);
  const text = (args) => args.map((a) => a.value ?? a.description ?? "").join(" ");
  const consoleAll = evs.filter((e) => e.method === "Runtime.consoleAPICalled").map((e) => ({ type: e.params.type, text: `${tag(e)}${text(e.params.args)}` }));
  const logAll = evs.filter((e) => e.method === "Log.entryAdded").map((e) => ({ level: e.params.entry.level, text: `${tag(e)}${e.params.entry.text}`, url: e.params.entry.url }));
  const exceptions = evs.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text);
  const urls = new Map(evs.filter((e) => e.method === "Network.requestWillBeSent").map((e) => [e.params.requestId, e.params.request.url]));
  const netFailures = evs.filter((e) => e.method === "Network.loadingFailed" || (e.method === "Network.responseReceived" && e.params.response.status >= 400))
    .map((e) => e.method === "Network.loadingFailed" ? `${e.params.errorText} ${urls.get(e.params.requestId) ?? ""}`.trim() : `${e.params.response.status} ${e.params.response.url}`);
  return { consoleAll, logAll, exceptions, netFailures };
}
