/**
 * Filled text geometry from TrueType outlines, for importers that bake annotation text into a model (3DM).
 *
 * `loadAnnotationFont()` lazily imports the embedded Noto Sans Latin-1 subset (SIL OFL 1.1, see
 * vendor/fonts/noto-sans) so applications that never load annotated files do not download it. The reader is a
 * bounded TrueType `glyf` parser (cmap formats 4 and 12, simple and composite glyphs); quadratic contours are
 * flattened, nested by containment into outer contours and holes, and triangulated with `triangulateShape`.
 */
import { triangulateShape } from "@aura3d/rendering/asset-runtime";

type Vec2 = [number, number];

function check(valid: unknown, message: string): asserts valid {
  if (!valid) throw new RangeError(`TrueType: ${message}`);
}

/** A parsed outline font: glyph contours in font units and horizontal metrics. */
export interface OutlineFont {
  readonly unitsPerEm: number;
  /** Capital-letter height in font units (OS/2 sCapHeight, or 70 % of the em). */
  readonly capHeight: number;
  /** Code point to glyph index. */
  readonly glyphOf: (codePoint: number) => number | undefined;
  readonly advance: (glyph: number) => number;
  /** Flattened closed contours of a glyph in font units. */
  readonly contours: (glyph: number) => readonly Vec2[][];
}

/** Parse a TrueType font. Throws a RangeError on malformed or oversized data. */
export function parseOutlineFont(bytes: Uint8Array): OutlineFont {
  check(bytes.byteLength >= 12 && bytes.byteLength <= 16 * 1024 * 1024, "font size out of range");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => { check(o + 2 <= bytes.byteLength, "truncated font"); return view.getUint16(o); };
  const i16 = (o: number) => { check(o + 2 <= bytes.byteLength, "truncated font"); return view.getInt16(o); };
  const u32 = (o: number) => { check(o + 4 <= bytes.byteLength, "truncated font"); return view.getUint32(o); };
  const tables = new Map<string, { offset: number; length: number }>();
  const count = u16(4);
  for (let i = 0; i < count; i++) {
    const r = 12 + i * 16, tag = String.fromCharCode(bytes[r]!, bytes[r + 1]!, bytes[r + 2]!, bytes[r + 3]!);
    const offset = u32(r + 8), length = u32(r + 12);
    check(offset + length <= bytes.byteLength, `table ${tag} out of bounds`);
    tables.set(tag, { offset, length });
  }
  const table = (tag: string) => { const t = tables.get(tag); check(t, `missing ${tag} table`); return t; };
  const head = table("head"), maxp = table("maxp"), hhea = table("hhea"), hmtx = table("hmtx"), loca = table("loca"), glyf = table("glyf"), cmap = table("cmap");
  const unitsPerEm = u16(head.offset + 18), longLoca = i16(head.offset + 50) === 1, glyphCount = u16(maxp.offset + 4), metrics = u16(hhea.offset + 34);
  check(unitsPerEm >= 16 && unitsPerEm <= 16384 && metrics >= 1 && metrics <= glyphCount, "invalid font header");
  const os2 = tables.get("OS/2");
  const capHeight = os2 && os2.length >= 90 && u16(os2.offset) >= 2 ? i16(os2.offset + 88) : unitsPerEm * 0.7;
  // cmap: prefer a Unicode format 12 subtable, then format 4.
  const map = new Map<number, number>();
  let best: { offset: number; format: number } | undefined;
  for (let i = 0; i < u16(cmap.offset + 2); i++) {
    const r = cmap.offset + 4 + i * 8, platform = u16(r), encoding = u16(r + 2), offset = cmap.offset + u32(r + 4), format = u16(offset);
    if ((platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10))) && (format === 4 || format === 12) && (!best || format > best.format)) best = { offset, format };
  }
  check(best, "missing Unicode cmap format 4 or 12");
  if (best.format === 12) {
    const groups = u32(best.offset + 12);
    check(groups <= 65536, "too many cmap groups");
    for (let g = 0; g < groups; g++) {
      const r = best.offset + 16 + g * 12, first = u32(r), last = u32(r + 4), glyph = u32(r + 8);
      check(last >= first && last - first < 65536, "invalid cmap group");
      for (let c = first; c <= last; c++) map.set(c, glyph + c - first);
    }
  } else {
    const segments = u16(best.offset + 6) / 2, ends = best.offset + 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, ranges = deltas + segments * 2;
    for (let s = 0; s < segments; s++) {
      const end = u16(ends + s * 2), start = u16(starts + s * 2), delta = i16(deltas + s * 2), range = u16(ranges + s * 2);
      for (let c = start; c <= end && c !== 0xffff; c++) {
        const glyph = range === 0 ? (c + delta) & 0xffff : u16(ranges + s * 2 + range + (c - start) * 2);
        if (glyph) map.set(c, range === 0 ? glyph : (glyph + delta) & 0xffff);
      }
    }
  }
  const glyphOffset = (g: number) => longLoca ? u32(loca.offset + g * 4) : u16(loca.offset + g * 2) * 2;
  const cache = new Map<number, Vec2[][]>();
  const outline = (g: number, depth: number): Vec2[][] => {
    check(g < glyphCount && depth < 8, "invalid glyph reference");
    const start = glyf.offset + glyphOffset(g), end = glyf.offset + glyphOffset(g + 1);
    if (end <= start) return [];
    check(end <= glyf.offset + glyf.length, "glyph out of bounds");
    const contourCount = i16(start);
    if (contourCount < 0) {
      // Composite: component glyphs placed with an offset and an optional 2 x 2 transform.
      const out: Vec2[][] = [];
      let p = start + 10, more = true;
      while (more) {
        const flags = u16(p), component = u16(p + 2);
        p += 4;
        let dx: number, dy: number;
        if (flags & 1) { dx = i16(p); dy = i16(p + 2); p += 4; } else { dx = view.getInt8(p); dy = view.getInt8(p + 1); p += 2; }
        check(flags & 2, "point-matched composite glyphs are not supported");
        let a = 1, b = 0, c = 0, d = 1;
        const f2 = (o: number) => i16(o) / 16384;
        if (flags & 8) { a = d = f2(p); p += 2; } else if (flags & 0x40) { a = f2(p); d = f2(p + 2); p += 4; } else if (flags & 0x80) { a = f2(p); b = f2(p + 2); c = f2(p + 4); d = f2(p + 6); p += 8; }
        for (const ring of outline(component, depth + 1)) out.push(ring.map(([x, y]) => [a * x + c * y + dx, b * x + d * y + dy] as Vec2));
        more = (flags & 0x20) !== 0;
      }
      return out;
    }
    check(contourCount <= 512, "too many contours");
    const endPts = Array.from({ length: contourCount }, (_, i) => u16(start + 10 + i * 2));
    const points = contourCount ? endPts[contourCount - 1]! + 1 : 0;
    check(points <= 16384, "too many points");
    let p = start + 10 + contourCount * 2;
    p += 2 + u16(p); // instructions
    const flags: number[] = [];
    while (flags.length < points) {
      check(p < end, "truncated glyph flags");
      const f = bytes[p++]!;
      flags.push(f);
      if (f & 8) { const repeat = bytes[p++]!; for (let r = 0; r < repeat; r++) flags.push(f); }
    }
    const coords = (shortBit: number, sameBit: number) => {
      const out: number[] = [];
      let value = 0;
      for (const f of flags) {
        if (f & shortBit) { const v = bytes[p++]!; value += f & sameBit ? v : -v; }
        else if (!(f & sameBit)) { value += view.getInt16(p); p += 2; }
        out.push(value);
      }
      return out;
    };
    const xs = coords(2, 16), ys = coords(4, 32);
    const rings: Vec2[][] = [];
    let first = 0;
    for (const last of endPts) {
      const pts = Array.from({ length: last - first + 1 }, (_, i) => ({ x: xs[first + i]!, y: ys[first + i]!, on: (flags[first + i]! & 1) === 1 }));
      first = last + 1;
      if (pts.length < 2) continue;
      // Quadratic B-spline contour: implied on-curve midpoints between consecutive off-curve points.
      const startIndex = pts.findIndex((q) => q.on);
      const seq = startIndex >= 0 ? [...pts.slice(startIndex), ...pts.slice(0, startIndex)] : [{ x: (pts[0]!.x + pts[1]!.x) / 2, y: (pts[0]!.y + pts[1]!.y) / 2, on: true }, ...pts];
      const ring: Vec2[] = [[seq[0]!.x, seq[0]!.y]];
      let current = seq[0]!;
      for (let i = 1; i <= seq.length; i++) {
        const q = seq[i % seq.length]!;
        if (q.on) { ring.push([q.x, q.y]); current = q; continue; }
        const next = seq[(i + 1) % seq.length]!;
        const to = next.on ? next : { x: (q.x + next.x) / 2, y: (q.y + next.y) / 2, on: true };
        for (let s = 1; s <= 4; s++) {
          const t = s / 4, u = 1 - t;
          ring.push([u * u * current.x + 2 * u * t * q.x + t * t * to.x, u * u * current.y + 2 * u * t * q.y + t * t * to.y]);
        }
        current = to;
        if (next.on) i++;
      }
      const deduped = ring.filter((v, i) => i === 0 || v[0] !== ring[i - 1]![0] || v[1] !== ring[i - 1]![1]);
      if (deduped.length > 1 && deduped[0]![0] === deduped.at(-1)![0] && deduped[0]![1] === deduped.at(-1)![1]) deduped.pop();
      if (deduped.length >= 3) rings.push(deduped);
    }
    return rings;
  };
  return {
    unitsPerEm, capHeight: capHeight > 0 ? capHeight : unitsPerEm * 0.7,
    glyphOf: (codePoint) => map.get(codePoint),
    advance: (g) => u16(hmtx.offset + Math.min(g, metrics - 1) * 4),
    contours: (g) => { let c = cache.get(g); if (!c) { c = outline(g, 0); cache.set(g, c); } return c; }
  };
}

const ringArea = (ring: readonly Vec2[]) => { let a = 0; for (let i = 0; i < ring.length; i++) { const p = ring[i]!, q = ring[(i + 1) % ring.length]!; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
function contains(ring: readonly Vec2[], point: Vec2): boolean {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  return odd;
}

/** Filled triangles of one glyph: contours nested by containment (even depth = outline, odd = hole). */
export function glyphTriangles(font: OutlineFont, glyph: number): { points: Vec2[]; triangles: [number, number, number][] } {
  const rings = font.contours(glyph).map((ring) => ({ ring, area: Math.abs(ringArea(ring)) })).filter((r) => r.area > 0).sort((a, b) => b.area - a.area);
  const depth = rings.map(() => 0), parent = rings.map(() => -1);
  rings.forEach((r, i) => {
    // Nest only rings wholly inside a larger one; overlapping outlines (the ring of "Å" on the apex of "A") stay separate fills.
    for (let j = i - 1; j >= 0; j--) if (r.ring.every((p) => contains(rings[j]!.ring, p))) { parent[i] = j; depth[i] = depth[j]! + 1; break; }
  });
  const points: Vec2[] = [], triangles: [number, number, number][] = [];
  rings.forEach((outer, i) => {
    if (depth[i]! % 2) return;
    const holes = rings.filter((_, j) => parent[j] === i && depth[j]! % 2 === 1).map((h) => h.ring);
    // triangulateShape expects a counter-clockwise outline and clockwise holes.
    const ccw = (ring: readonly Vec2[], want: boolean) => (ringArea(ring) > 0) === want ? [...ring] : [...ring].reverse();
    const contour = ccw(outer.ring, true), holeRings = holes.map((h) => ccw(h, false));
    const base = points.length;
    points.push(...contour, ...holeRings.flat());
    for (const [a, b, c] of triangulateShape(contour.map(([x, y]) => ({ x, y })), holeRings.map((h) => h.map(([x, y]) => ({ x, y }))))) triangles.push([base + a, base + b, base + c]);
  });
  return { points, triangles };
}

let pending: Promise<OutlineFont> | undefined;
/** The embedded Noto Sans Latin-1 subset, imported on first use. */
export function loadAnnotationFont(): Promise<OutlineFont> {
  pending ??= import("./notoSansLatin1.js").then(({ NOTO_SANS_LATIN1_TTF_BASE64 }) => {
    const binary = atob(NOTO_SANS_LATIN1_TTF_BASE64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return parseOutlineFont(bytes);
  });
  return pending;
}
