// Full-screen HTML layers for flash-check.mjs. A game's screen flash, vignette or reveal is a DOM element over the canvas, so a
// recording of the canvas alone misses it. OVERLAY_SAMPLER runs in the page and logs those layers on every animation frame;
// parseLayer and compositeLayers draw them back over the recorded frames.

/** Page script: starts logging and returns a stop function through window.__stopOverlayLog(). Times are ms since the start. */
export const OVERLAY_SAMPLER = "(" + (() => {
  const canvas = [...document.querySelectorAll("canvas")].filter((c) => c.clientWidth > 300).sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
  const log = [], t0 = performance.now(), screen = () => innerWidth * innerHeight;
  let layers = [], on = true, tick = 0, last = "";
  const z = (e) => { const v = Number(getComputedStyle(e).zIndex); return Number.isFinite(v) ? v : 0; };
  // Layers that can cover a fifth of the screen, painted above the canvas, bottom first. Text and buttons are not modelled.
  const find = () => {
    layers = [...document.querySelectorAll("body *")].filter((e) => {
      if (e === canvas || e.contains(canvas) || /^(CANVAS|SCRIPT|STYLE|SVG|IMG|VIDEO)$/i.test(e.tagName)) return false;
      const r = e.getBoundingClientRect();
      if (r.width * r.height < screen() * 0.2) return false;
      return z(e) > z(canvas) || Boolean(canvas.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING);
    }).sort((a, b) => z(a) - z(b));
  };
  const frame = () => {
    if (!on) return;
    if (tick++ % 15 === 0) find();
    const now = [];
    for (const e of layers) {
      const s = getComputedStyle(e);
      if (s.display === "none" || s.visibility === "hidden") continue;
      let opacity = 1;
      for (let p = e; p && p !== document.body; p = p.parentElement) opacity *= Number(getComputedStyle(p).opacity);
      const clear = /^rgba\(.*, 0\)$|^transparent$/.test(s.backgroundColor);
      if (opacity < 0.004 || (clear && s.backgroundImage === "none")) continue;
      const r = e.getBoundingClientRect();
      now.push({ id: e.id || e.className || e.tagName, color: clear ? "" : s.backgroundColor, image: s.backgroundImage === "none" ? "" : s.backgroundImage.slice(0, 1000), opacity: +opacity.toFixed(3), blend: s.mixBlendMode, clip: s.clipPath === "none" ? "" : s.clipPath, rect: [r.left / innerWidth, r.top / innerHeight, r.right / innerWidth, r.bottom / innerHeight].map((v) => +v.toFixed(3)) });
    }
    const key = JSON.stringify(now);
    if (key !== last) { last = key; log.push([+(performance.now() - t0).toFixed(1), now]); }
    requestAnimationFrame(frame);
  };
  frame();
  window.__stopOverlayLog = () => { on = false; return log; };
}).toString() + ")()";

const rgba = (text) => { const v = (/rgba?\(([^)]+)\)/.exec(text)?.[1] ?? "").split(/[,/\s]+/).filter(Boolean).map(Number); return v.length >= 3 ? [v[0], v[1], v[2], v[3] ?? 1] : null; };

/**
 * One logged layer as something that can be drawn: a flat colour, or one radial gradient (a vignette) with its stops in percent,
 * clipped to a box and optionally a circle. Returns { unmodelled } for backgrounds this does not understand, so a report can name them.
 */
export function parseLayer(layer) {
  const circle = /circle\(([\d.]+)% at ([\d.]+)% ([\d.]+)%\)/.exec(layer.clip ?? "");
  const base = { opacity: layer.opacity, blend: layer.blend, rect: layer.rect, circle: circle ? circle.slice(1).map((v) => Number(v) / 100) : null };
  if (layer.image) {
    const gradient = /^radial-gradient\((?:(circle|ellipse)?\s*(?:at (center center|[\d.]+% [\d.]+%))?\s*,)?((?:\s*(?:rgba?\([^)]+\)|transparent) (?:[\d.]+%|0px),?)+)\)$/.exec(layer.image);
    const stops = [...(gradient?.[3] ?? "").matchAll(/(rgba?\([^)]+\)|transparent) ([\d.]+)/g)].map((m) => ({ color: rgba(m[1]) ?? [0, 0, 0, 0], at: Number(m[2]) / 100 }));
    if (stops.length < 2) return { unmodelled: layer.image };
    const center = /^[\d.]/.test(gradient[2] ?? "") ? gradient[2].split(" ").map((v) => parseFloat(v) / 100) : [0.5, 0.5];
    return { ...base, stops, center, round: gradient[1] === "circle" };
  }
  const color = rgba(layer.color ?? "");
  return color ? { ...base, color } : { unmodelled: layer.color };
}

/** Draws parsed layers over an RGB24 frame in place. Blend modes other than screen are drawn as normal. */
export function compositeLayers(rgb, width, height, layers) {
  for (const layer of layers) {
    if (layer.unmodelled !== undefined) continue;
    const [l, t, r, b] = layer.rect, x0 = Math.max(0, Math.floor(l * width)), x1 = Math.min(width, Math.ceil(r * width)), y0 = Math.max(0, Math.floor(t * height)), y1 = Math.min(height, Math.ceil(b * height));
    const w = (r - l) * width, h = (b - t) * height;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const u = (x + 0.5 - l * width) / w, v = (y + 0.5 - t * height) / h;
      if (layer.circle) {
        // CSS resolves the radius percentage against sqrt(w^2 + h^2) / sqrt(2).
        const [radius, cx, cy] = layer.circle;
        if (Math.hypot((u - cx) * w, (v - cy) * h) > radius * Math.hypot(w, h) / Math.SQRT2) continue;
      }
      let color = layer.color;
      if (layer.stops) {
        // Both shapes reach 100% at the farthest corner; an ellipse is sqrt(2) times the distances to the farthest sides.
        const [cx, cy] = layer.center, fx = Math.max(cx, 1 - cx), fy = Math.max(cy, 1 - cy);
        const d = layer.round ? Math.hypot((u - cx) * w, (v - cy) * h) / Math.hypot(fx * w, fy * h) : Math.hypot((u - cx) / fx, (v - cy) / fy) / Math.SQRT2;
        let i = 1; while (i < layer.stops.length - 1 && d > layer.stops[i].at) i++;
        const a = layer.stops[i - 1], z = layer.stops[i], k = Math.max(0, Math.min(1, (d - a.at) / Math.max(1e-6, z.at - a.at)));
        // CSS mixes the stops with their colours already multiplied by alpha.
        const mixed = a.color[3] * (1 - k) + z.color[3] * k;
        color = [0, 1, 2].map((c) => mixed > 0 ? (a.color[c] * a.color[3] * (1 - k) + z.color[c] * z.color[3] * k) / mixed : 0); color.push(mixed);
      }
      const alpha = color[3] * layer.opacity, at = (y * width + x) * 3;
      if (alpha <= 0) continue;
      for (let c = 0; c < 3; c++) {
        const under = rgb[at + c], top = layer.blend === "screen" ? 255 - (255 - under) * (255 - color[c]) / 255 : color[c];
        rgb[at + c] = Math.round(under + (top - under) * alpha);
      }
    }
  }
}

/** The layers on screen at a time, from the sampler's change log. */
export function layersAt(log, ms) {
  let current = [];
  for (const [at, layers] of log) { if (at > ms) break; current = layers; }
  return current;
}
