// Runs inside the tested page, on Android Chrome, iOS WKWebView and iOS Safari. Records what the page really did:
// graphics backend, time to ready, frame pacing, errors and whether a touch reached the game.
// Installed before the page's own scripts where the browser allows it; "late" is true when it was added afterwards.
(() => {
  if (window.__a3dProbe) return;
  const late = document.readyState === "complete" || document.readyState === "interactive";
  const s = { late, readyMs: null, readyState: null, contexts: [], adapter: null, errors: [], warnings: [], taps: [], readyLog: [] };
  const push = (list, item, cap) => { if (list.length < cap) list.push(item); };
  const text = (v) => { try { return String(v && v.stack || v && v.message || v).slice(0, 4000); } catch { return "unprintable"; } };

  const glInfo = (gl) => {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return { renderer: gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER), vendor: gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : gl.VENDOR) };
  };
  const adapterInfo = (a) => { const i = a.info || {}; return { vendor: i.vendor, architecture: i.architecture, device: i.device, description: i.description }; };
  const note = (canvas, type, ctx) => {
    if (!ctx || type === "2d" || type === "bitmaprenderer" || s.contexts.some((c) => c.canvas.deref() === canvas)) return;
    push(s.contexts, { canvas: new WeakRef(canvas), type, ctx: new WeakRef(ctx) }, 12); // weak: the probe must not keep a page's memory alive
  };
  // "#a3d-no-webgpu" at the end of a tested address hides WebGPU, to compare the two backends on one phone.
  if (location.hash === "#a3d-no-webgpu") Object.defineProperty(Navigator.prototype, "gpu", { get: () => undefined, configurable: true });
  if (!late) {
    for (const Canvas of [window.HTMLCanvasElement, window.OffscreenCanvas]) {
      if (!Canvas) continue;
      const original = Canvas.prototype.getContext;
      Canvas.prototype.getContext = function (type, ...rest) { const ctx = original.call(this, type, ...rest); note(this, type, ctx); return ctx; };
    }
    for (const [level, list] of [["error", s.errors], ["warn", s.warnings]]) {
      const original = console[level];
      console[level] = function (...args) { push(list, "console." + level + ": " + args.map(text).join(" ").slice(0, 5000), 40); return original.apply(this, args); };
    }
  }
  const gpuError = (where, e) => push(s.errors, "WebGPU " + where + ": " + String(e && e.message || e).slice(0, 600), 40);
  const watchDevice = (adapter) => {
    const request = adapter.requestDevice;
    adapter.requestDevice = async function (...args) {
      const device = await request.apply(this, args);
      device.addEventListener("uncapturederror", (e) => gpuError("uncaptured error", e.error));
      device.lost.then((info) => gpuError("device lost (" + info.reason + ")", info));
      const pop = device.popErrorScope;
      device.popErrorScope = async function () { const e = await pop.call(this); if (e) gpuError("scoped error", e); return e; };
      return device;
    };
  };
  if (navigator.gpu && !late) {
    const request = navigator.gpu.requestAdapter;
    navigator.gpu.requestAdapter = async function (...args) { const a = await request.apply(this, args); if (a) { s.adapter = adapterInfo(a); watchDevice(a); } return a; };
  }
  window.addEventListener("error", (e) => push(s.errors, e.message ? "error: " + e.message + " @" + e.filename + ":" + e.lineno : "resource failed: " + (e.target && (e.target.src || e.target.href)), 40), true);
  window.addEventListener("unhandledrejection", (e) => push(s.errors, "unhandled rejection: " + text(e.reason), 40));
  const describe = (n) => n && n.tagName ? n.tagName.toLowerCase() + (n.id ? "#" + n.id : "") + (typeof n.className === "string" && n.className ? "." + n.className.trim().split(/\s+/).slice(0, 2).join(".") : "") : String(n);
  for (const type of ["pointerdown", "touchstart", "click"]) {
    window.addEventListener(type, (e) => {
      const p = e.touches ? e.touches[0] : e;
      push(s.taps, { type, trusted: e.isTrusted, target: describe(e.target), x: Math.round(p ? p.clientX : -1), y: Math.round(p ? p.clientY : -1) }, 30);
    }, { capture: true, passive: true });
  }
  setInterval(() => {
    const v = document.body && document.body.dataset.aura3dReady;
    if (s.readyLog.at(-1)?.value !== v) push(s.readyLog, { value: v, ms: Math.round(performance.now()) }, 20);
    if (s.readyMs !== null || v !== "true" && v !== "error") return;
    s.readyState = v; s.readyMs = Math.round(performance.now());
  }, 50);

  const biggest = () => [...document.querySelectorAll("canvas")].map((c) => ({ c, r: c.getBoundingClientRect() })).sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0];
  const diagnostics = () => {
    const d = (window.__AURA3D_ROUTE_READY__ || {}).diagnostics;
    return d ? { errors: (d.errors || []).slice(0, 10).map(text), warnings: (d.warnings || []).slice(0, 10).map(text), degradations: (d.degradations || []).slice(0, 20).map((x) => x.code + ": " + String(x.message).slice(0, 300)) } : null;
  };
  const state = () => {
    const main = biggest();
    if (late && main && !s.contexts.length) {
      // getContext returns the existing context for its own type and null for any other.
      for (const type of ["webgpu", "webgl2", "webgl"]) { let ctx = null; try { ctx = main.c.getContext(type); } catch {} if (ctx) { note(main.c, type, ctx); break; } }
    }
    const body = document.body;
    return {
      url: location.href, title: document.title, userAgent: navigator.userAgent, late: s.late, secure: window.isSecureContext, hasWebGPU: !!navigator.gpu,
      visibility: document.visibilityState, readyState: s.readyState, readyMs: s.readyMs, readyData: body ? body.dataset.aura3dReady || null : null,
      bodyData: body ? Object.fromEntries(Object.entries(body.dataset).map(([k, v]) => [k, String(v).slice(0, 200)])) : {},
      contexts: s.contexts.map((c) => {
        const canvas = c.canvas.deref(), ctx = c.ctx.deref();
        if (!canvas || !ctx) return { type: c.type, released: true };
        const out = { type: c.type, width: canvas.width, height: canvas.height, attached: !!canvas.isConnected };
        if (c.type !== "webgpu") { try { Object.assign(out, glInfo(ctx), { lost: ctx.isContextLost() }); } catch (e) { out.error = text(e); } }
        return out;
      }),
      adapter: s.adapter, viewport: [innerWidth, innerHeight], dpr: devicePixelRatio, canvas: main ? [Math.round(main.r.width), Math.round(main.r.height)] : null,
      errors: s.errors, warnings: s.warnings, readyLog: s.readyLog, diagnostics: diagnostics(), taps: s.taps,
      badResponses: performance.getEntriesByType("resource").filter((r) => r.responseStatus >= 400).slice(0, 20).map((r) => r.responseStatus + " " + r.name),
      visibleText: body ? body.innerText.replace(/\s+/g, " ").slice(0, 300) : ""
    };
  };
  // Counts animation frames: how often the page could draw. A game that skips draws would show fewer new images than this.
  const fps = (ms) => new Promise((resolve) => {
    const gaps = []; let first = 0, last = 0;
    const stop = setTimeout(() => done(performance.now()), ms + 4000);
    const done = (now) => {
      clearTimeout(stop);
      const sorted = [...gaps].sort((a, b) => a - b), span = first ? now - first : 0;
      resolve({ fps: span ? Math.round(gaps.length / span * 10000) / 10 : 0, frames: gaps.length, ms: Math.round(span), p95Ms: Math.round((sorted[Math.floor(sorted.length * 0.95)] || 0) * 10) / 10, worstMs: Math.round(sorted.at(-1) || 0) });
    };
    const tick = (now) => { if (!first) first = now; else gaps.push(now - last); last = now; if (now - first >= ms) done(now); else requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
  const gpu = async () => { if (!s.adapter && navigator.gpu) { try { const a = await navigator.gpu.requestAdapter(); if (a) s.adapter = adapterInfo(a); } catch {} } return s.adapter; };
  window.__a3dProbe = { state, fps, gpu, clearTaps: () => { s.taps.length = 0; } };
})();
