/**
 * virtual-clock.ts — ExplainerMotion Part III P3-WP-6: determinism shim for the render page.
 *
 * `scripts/render-live.ts` installs `virtualClockInitScript(...)` with `page.addInitScript({ content })`
 * so it runs before any app code. It replaces:
 *  - `Date.now()` and no-argument `new Date()` / `Date()` → a fixed epoch plus the virtual time
 *    (`new Date(x)` with arguments is untouched);
 *  - `performance.now()` → virtual time in ms;
 *  Until the first `set`, time runs from 0 at the real rate (boot code that waits on elapsed time cannot
 *  hang); from the first `set` on it only moves when the renderer seeks.
 *  - `requestAnimationFrame` / `cancelAnimationFrame` → a queue. Callbacks always receive the virtual
 *    time. `__auraVirtualClock__.set(t)` flushes the queue synchronously, so work an app schedules for a
 *    frame runs before that frame is captured. A real-frame pump forwards callbacks still waiting
 *    (with the virtual timestamp) so engine-internal polls such as parallel shader compiles never
 *    deadlock between seeks;
 *  - `Math.random`, `crypto.getRandomValues` and `crypto.randomUUID` → mulberry32 seeded from
 *    `hash(episodeId, frameIndex)`, reseeded by every `set`.
 *
 * `__auraSeek__` in both hosts calls `window.__auraVirtualClock__?.set(t)` first.
 *
 * The script is a string (not a serialised function) so bundler helpers can never leak into it.
 */

export const VIRTUAL_CLOCK_EPOCH_MS = Date.UTC(2026, 0, 1, 0, 0, 0);

export interface VirtualClockOptions {
  readonly episodeId: string;
  readonly fps: number;
  /** Wall-clock epoch the virtual `Date.now()` starts from (default 2026-01-01T00:00:00Z). */
  readonly epochMs?: number;
}

/** Page-side handle (`window.__auraVirtualClock__`). */
export interface VirtualClockHandle {
  readonly installed: true;
  /** Move virtual time to `t` seconds, reseed randomness for `frameIndex` (default round(t × fps)) and flush queued rAF callbacks. */
  set(t: number, frameIndex?: number): void;
  /** Current virtual time, seconds. */
  now(): number;
  /** Number of rAF callbacks waiting. */
  pending(): number;
}

/** FNV-1a 32-bit over `${episodeId}:${frameIndex}` (the page script uses the same function). */
export function virtualClockSeed(episodeId: string, frameIndex: number): number {
  const s = `${episodeId}:${frameIndex}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Source of the init script. Self-contained ES5-style JS; `opts` is embedded as JSON. */
export function virtualClockInitScript(opts: VirtualClockOptions): string {
  const cfg = JSON.stringify({ episodeId: String(opts.episodeId), fps: opts.fps > 0 ? opts.fps : 30, epochMs: opts.epochMs ?? VIRTUAL_CLOCK_EPOCH_MS });
  return `(function () {
  var g = typeof window !== "undefined" ? window : globalThis;
  if (g.__auraVirtualClock__ && g.__auraVirtualClock__.installed) return;
  var cfg = ${cfg};
  var RealDate = g.Date;
  var realRaf = typeof g.requestAnimationFrame === "function" ? g.requestAnimationFrame.bind(g) : null;
  var tSec = 0;
  var rng = 0;
  var queue = [];
  var nextId = 1;
  var pumping = false;
  var engaged = false;
  var realPerf = g.performance && typeof g.performance.now === "function" ? g.performance.now.bind(g.performance) : function () { return RealDate.now(); };
  var bootStart = realPerf();
  function seed(frameIndex) {
    var s = cfg.episodeId + ":" + frameIndex;
    var h = 0x811c9dc5;
    for (var i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    rng = h >>> 0;
  }
  function random() {
    rng = (rng + 0x6d2b79f5) >>> 0;
    var t = rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function perfMs() { return engaged ? tSec * 1000 : realPerf() - bootStart; }
  function nowMs() { return cfg.epochMs + perfMs(); }
  function flush() {
    var batch = queue;
    queue = [];
    var ts = perfMs();
    for (var i = 0; i < batch.length; i += 1) {
      try { batch[i].cb(ts); } catch (err) { setTimeout(function () { throw err; }, 0); }
    }
  }
  function pump() {
    if (pumping || !realRaf) return;
    pumping = true;
    realRaf(function () { pumping = false; if (queue.length > 0) { flush(); if (queue.length > 0) pump(); } });
  }
  seed(0);

  function VirtualDate() {
    var args = Array.prototype.slice.call(arguments);
    if (!(this instanceof VirtualDate)) return new RealDate(nowMs()).toString();
    if (args.length === 0) return new RealDate(nowMs());
    return new (Function.prototype.bind.apply(RealDate, [null].concat(args)))();
  }
  VirtualDate.prototype = RealDate.prototype;
  VirtualDate.now = function () { return nowMs(); };
  VirtualDate.parse = RealDate.parse;
  VirtualDate.UTC = RealDate.UTC;
  g.Date = VirtualDate;

  if (g.performance) {
    try { Object.defineProperty(g.performance, "now", { configurable: true, writable: true, value: function () { return perfMs(); } }); } catch (e) { /* frozen */ }
  }
  g.requestAnimationFrame = function (cb) {
    var id = nextId++;
    queue.push({ id: id, cb: cb });
    pump();
    return id;
  };
  g.cancelAnimationFrame = function (id) {
    for (var i = 0; i < queue.length; i += 1) if (queue[i].id === id) { queue.splice(i, 1); return; }
  };
  Math.random = random;
  if (g.crypto) {
    var fill = function (arr) {
      var bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      for (var i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(random() * 256);
      return arr;
    };
    try { Object.defineProperty(g.crypto, "getRandomValues", { configurable: true, writable: true, value: fill }); } catch (e) { /* frozen */ }
    try {
      Object.defineProperty(g.crypto, "randomUUID", { configurable: true, writable: true, value: function () {
        var b = fill(new Uint8Array(16));
        b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
        var h = [];
        for (var i = 0; i < 16; i += 1) h.push((b[i] + 0x100).toString(16).slice(1));
        return h.slice(0, 4).join("") + "-" + h.slice(4, 6).join("") + "-" + h.slice(6, 8).join("") + "-" + h.slice(8, 10).join("") + "-" + h.slice(10).join("");
      } });
    } catch (e) { /* frozen */ }
  }
  g.__auraVirtualClock__ = {
    installed: true,
    set: function (t, frameIndex) {
      engaged = true;
      tSec = isFinite(t) && t >= 0 ? t : 0;
      seed(typeof frameIndex === "number" && isFinite(frameIndex) ? Math.round(frameIndex) : Math.round(tSec * cfg.fps));
      flush();
    },
    now: function () { return tSec; },
    pending: function () { return queue.length; }
  };
})();
`;
}
