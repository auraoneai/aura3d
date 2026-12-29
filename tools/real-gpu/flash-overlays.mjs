// Full-screen HTML layers for flash-check.mjs. A game's screen flash, vignette or reveal is a DOM element over the canvas, so a
// recording of the canvas alone misses it. OVERLAY_SAMPLER runs in the page and logs those layers on every animation frame;
// parseLayer and compositeLayers draw them back over the recorded frames.

/** Page script: starts logging and returns a stop function through window.__stopOverlayLog(). Times are ms since the start. */
export const OVERLAY_SAMPLER = "(" + (() => {
  const canvas = [...document.querySelectorAll("canvas")].filter((c) => c.width > 300).sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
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
      now.push({ id: e.id || e.className || e.tagName, color: clear ? "" : s.backgroundColor, image: s.backgroundImage === "none" ? "" : s.backgroundImage.slice(0, 300), opacity: +opacity.toFixed(3), blend: s.mixBlendMode, clip: s.clipPath === "none" ? "" : s.clipPath, rect: [r.left / innerWidth, r.top / innerHeight, r.right / innerWidth, r.bottom / innerHeight].map((v) => +v.toFixed(3)) });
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
 * One logged layer as something that can be drawn: a flat colour, or a two-stop radial gradient (the kit's vignette), clipped to a
 * box and optionally a circle. Returns { unmodelled } for backgrounds this does not understand, so a report can name them.
 */
export function parseLayer(layer) {
  const circle = /circle\(([\d.]+)% at ([\d.]+)% ([\d.]+)%\)/.exec(layer.clip ?? "");
  const base = { opacity: layer.opacity, blend: layer.blend, rect: layer.rect, circle: circle ? circle.slice(1).map((v) => Number(v) / 100) : null };
  if (layer.image) {
    const stops = [...layer.image.matchAll(/(rgba?\([^)]+\)|transparent)\s*([\d.]+)%/g)].map((m) => ({ color: rgba(m[1]) ?? [0, 0, 0, 0], at: Number(m[2]) / 100 }));
    if (/^radial-gradient\(/.test(layer.image) && stops.length === 2) return { ...base, stops };
    return { unmodelled: layer.image };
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
        // An ellipse to the farthest corner reaches 100% at the corner: sqrt(2) times the half sizes.
        const d = Math.hypot((u - 0.5) * 2, (v - 0.5) * 2) / Math.SQRT2, [a, z] = layer.stops, k = Math.max(0, Math.min(1, (d - a.at) / (z.at - a.at)));
        color = [z.color[0], z.color[1], z.color[2], a.color[3] + (z.color[3] - a.color[3]) * k];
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
