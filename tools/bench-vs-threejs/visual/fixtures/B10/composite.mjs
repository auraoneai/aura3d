// Top-left linear RGB and raw R32UI attachments from independent, synchronized
// mounts. The unshadowed mount disables shadow reception on the floor only.
// DOM IDs come exclusively from differences in real composited screenshots.
export function composeMobileFrame(lit, unshadowed, overlays) {
  const { width, height, visible, textHidden, safeEdge, visiblePng } = overlays;
  const n = width * height;
  const control = lit.mobileControl;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0 ||
      n > 16_777_216 || ![visible, textHidden, safeEdge].every(a => a instanceof Uint8Array && a.length === n * 4) ||
      !(visiblePng instanceof Uint8Array) || !visiblePng.length) throw new Error("B10 invalid overlay planes");
  if (lit.mobilePass !== "lit" || unshadowed.mobilePass !== "unshadowed" ||
      !Number.isInteger(lit.frame) || lit.frame < 0 || lit.frame >= 240 || !lit.camera ||
      lit.timeUs !== Math.round(lit.frame * 1e6 / 60) ||
      lit.frame !== unshadowed.frame || lit.timeUs !== unshadowed.timeUs ||
      JSON.stringify(lit.camera) !== JSON.stringify(unshadowed.camera) ||
      control?.frame !== lit.frame || JSON.stringify(control) !== JSON.stringify(unshadowed.mobileControl) ||
      control.text !== (lit.frame < 144 ? "Graphite trim" : "Gold trim") ||
      ![lit, unshadowed].every(s => s.ids instanceof Uint32Array && s.ids.length === n &&
        s.radiance instanceof Float32Array && s.radiance.length === n * 3)) {
    throw new Error("B10 mismatched companion captures");
  }
  const { dpr, label, rect, safe, insets } = control;
  const valid = b => b && [b.top, b.bottom, b.left, b.right].every(Number.isFinite) &&
    b.left >= 0 && b.top >= 0 && b.left < b.right && b.top < b.bottom &&
    b.right * dpr <= width && b.bottom * dpr <= height;
  const contains = (a,b) => a.left <= b.left && a.top <= b.top && a.right >= b.right && a.bottom >= b.bottom;
  if (!Number.isFinite(dpr) || dpr <= 0 || ![label, rect, safe, insets].every(valid) ||
      !contains(insets, safe) || !contains(safe, rect) || !contains(rect, label)) throw new Error("B10 clipped control");
  const ids = new Uint32Array(n);
  const counts = [0,0,0,0,0];
  let sides = 0;
  for (let p = 0; p < n; ++p) {
    const input = lit.ids[p];
    if (input !== unshadowed.ids[p] || (input !== 0 && input !== 3 && input !== 4)) {
      throw new Error("B10 inconsistent receiver IDs");
    }
    const a = 4*p, b = 3*p;
    if (visible[a+3] !== 255 || textHidden[a+3] !== 255 || safeEdge[a+3] !== 255) {
      throw new Error("B10 nonopaque overlay screenshot");
    }
    let glyph = false, edge = false, shadow = false;
    for (let k=0; k<3; ++k) {
      glyph ||= visible[a+k] !== textHidden[a+k];
      edge ||= visible[a+k] !== safeEdge[a+k];
      const on = lit.radiance[b+k], off = unshadowed.radiance[b+k];
      if (!Number.isFinite(on) || !Number.isFinite(off)) throw new Error("B10 nonfinite radiance");
      const tolerance = 1e-5 * Math.max(1, Math.abs(on), Math.abs(off));
      if (on - off > tolerance || (input !== 3 && off - on > tolerance)) {
        throw new Error("B10 non-shadow radiance change");
      }
      shadow ||= off - on > tolerance;
    }
    const x = (p % width + 0.5)/dpr, y = (Math.floor(p / width) + 0.5)/dpr;
    let id = shadow ? 3 : input === 4 ? 4 : 0;
    if (glyph) {
      // Antialiasing can touch one CSS pixel outside a text Range.
      if (edge || x < label.left-1 || x > label.right+1 || y < label.top-1 || y > label.bottom+1) {
        throw new Error("B10 label capture changed unrelated pixels");
      }
      id = 2;
    } else if (edge) {
      const left = x - insets.left, right = insets.right - x;
      const top = y - insets.top, bottom = insets.bottom - y;
      const depth = Math.min(left, right, top, bottom);
      if (depth < -1 || depth > 5) throw new Error("B10 safe-area capture changed unrelated pixels");
      if (left <= 5) sides |= 1;
      if (right <= 5) sides |= 2;
      if (top <= 5) sides |= 4;
      if (bottom <= 5) sides |= 8;
      id = 1;
    } else if (x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom) {
      // The opaque control occludes the underlying receiver.
      id = 0;
    }
    ids[p] = id;
    ++counts[id];
  }
  if (sides !== 15 || counts.slice(1).includes(0)) throw new Error("B10 missing projected coverage");
  const [,safeEdges,labels,contact,trim] = counts;
  return { ...lit, display: visiblePng, ids, mobileCoverage: { safeEdges, labels, contact, trim } };
}
