import type { AuraTypefaceData } from "./TypefaceText.js";

/** Options for converting TrueType outlines in their original font units. */
export interface AuraTTFOptions {
  /** Include only these Unicode characters. By default convert the entire Unicode cmap. */
  readonly characters?: string;
  /** Reverse each contour, preserving counter winding relative to its outer contour. */
  readonly reverseWinding?: boolean;
  readonly signal?: AbortSignal;
}

function check(valid: unknown, message: string): asserts valid {
  if (!valid) throw new RangeError(`TrueType: ${message}`);
}

// All offsets stay relative to a checked table, glyph or subtable, even for sliced input.
class Reader {
  cursor = 0;
  readonly data: DataView;
  constructor(data: DataView) { this.data = data; }
  sub(offset: number, size = this.data.byteLength - offset): Reader {
    check(offset >= 0 && size >= 0 && offset + size <= this.data.byteLength, "invalid table or glyph range");
    return new Reader(new DataView(this.data.buffer, this.data.byteOffset + offset, size));
  }
  skip(n: number): void {
    this.cursor += n;
    check(this.cursor <= this.data.byteLength, "truncated glyph");
  }
  byte(): number { this.skip(1); return this.data.getUint8(this.cursor - 1); }
  word(): number { this.skip(2); return this.data.getUint16(this.cursor - 2); }
  signed(): number { this.skip(2); return this.data.getInt16(this.cursor - 2); }
  u16(offset: number): number { return this.data.getUint16(offset); }
  i16(offset: number): number { return this.data.getInt16(offset); }
  u32(offset: number): number { return this.data.getUint32(offset); }
}

function directory(file: Reader): Map<string, Reader> {
  check(file.data.byteLength >= 12 && [0x10000, 0x74727565].includes(file.u32(0)), "expected an sfnt with TrueType outlines");
  const tables = new Map<string, Reader>();
  const count = file.u16(4);
  check(count <= 256, "too many tables");
  for (let i = 0; i < count; i++) {
    const record = file.sub(12 + 16 * i, 16);
    const tag = String.fromCharCode(record.byte(), record.byte(), record.byte(), record.byte());
    check(!tables.has(tag), `duplicate ${tag} table`);
    tables.set(tag, file.sub(record.u32(8), record.u32(12)));
  }
  return tables;
}

function familyName(name?: Reader): string | undefined {
  if (!name) return undefined;
  for (let i = 0; i < name.u16(2); i++) {
    const record = name.sub(6 + 12 * i, 12);
    if (record.u16(6) !== 1 || ![0, 3].includes(record.u16(0))) continue;
    const value = name.sub(name.u16(4) + record.u16(10), record.u16(8));
    return new TextDecoder("utf-16be").decode(value.data);
  }
  return undefined;
}

function unicodeMap(cmap: Reader, include?: Set<string>): Map<string, number> {
  let selected: Reader | undefined;
  for (let i = 0; i < cmap.u16(2); i++) {
    const record = cmap.sub(4 + i * 8, 8);
    if (record.u16(0) !== 0 && !(record.u16(0) === 3 && [1, 10].includes(record.u16(2)))) continue;
    const sub = cmap.sub(record.u32(4));
    if (sub.u16(0) === 12) { selected = sub.sub(0, sub.u32(4)); break; }
    if (sub.u16(0) === 4) selected = sub.sub(0, sub.u16(2));
  }
  check(selected, "missing Unicode cmap format 4 or 12");
  const map = new Map<string, number>();
  const add = (code: number, glyph: number): void => {
    if (!glyph || (code >= 0xd800 && code <= 0xdfff)) return;
    const character = String.fromCodePoint(code);
    if (include && !include.has(character)) return;
    check(map.size < 131072, "character budget exceeded");
    map.set(character, glyph);
  };
  let previous = -1;
  if (selected.u16(0) === 12) {
    for (let i = 0; i < selected.u32(12); i++) {
      const group = selected.sub(16 + 12 * i, 12);
      const first = group.u32(0), last = group.u32(4), glyph = group.u32(8);
      check(first > previous && first <= last && last <= 0x10ffff, "invalid cmap group");
      for (let code = first; code <= last; code++) add(code, glyph + code - first);
      previous = last;
    }
  } else {
    const n = selected.u16(6) / 2;
    check(Number.isInteger(n) && n > 0 && 16 + 8 * n <= selected.data.byteLength, "invalid cmap segment count");
    for (let i = 0; i < n; i++) {
      const first = selected.u16(16 + 2 * (n + i)), last = selected.u16(14 + 2 * i);
      const delta = selected.i16(16 + 4 * n + 2 * i);
      const address = 16 + 6 * n + 2 * i, offset = selected.u16(address);
      check(first > previous && first <= last, "invalid cmap segment");
      for (let code = first; code <= last && code < 0xffff; code++) {
        const raw = offset ? selected.u16(address + offset + 2 * (code - first)) : code;
        if (!offset || raw) add(code, (raw + delta) & 0xffff);
      }
      previous = last;
    }
  }
  return map;
}

interface Point { x: number; y: number; on: boolean }
interface Outline { points: Point[]; ends: number[] }

function simple(glyph: Reader, count: number, charge: (n: number) => void): Outline {
  const ends: number[] = [];
  for (let i = 0; i < count; i++) {
    const end = glyph.word();
    check(end > (ends[i - 1] ?? -1), "invalid contour endpoints");
    ends.push(end);
  }
  glyph.skip(glyph.word()); // Do not execute font instructions.
  const size = ends[count - 1]! + 1;
  charge(size);
  const flags: number[] = [];
  while (flags.length < size) {
    const flag = glyph.byte(), run = flag & 8 ? glyph.byte() + 1 : 1;
    check(flags.length + run <= size, "flag run exceeds point count");
    for (let i = 0; i < run; i++) flags.push(flag);
  }
  const points = flags.map(flag => ({ x: 0, y: 0, on: !!(flag & 1) }));
  for (const axis of ["x", "y"] as const) {
    const short = axis === "x" ? 2 : 4, same = short << 3;
    let value = 0;
    for (let i = 0; i < size; i++) {
      const flag = flags[i]!;
      if (flag & short) value += glyph.byte() * (flag & same ? 1 : -1);
      else if (!(flag & same)) value += glyph.signed();
      points[i]![axis] = value;
    }
  }
  return { points, ends };
}

function composite(glyph: Reader, read: (id: number) => Outline, charge: (n: number) => void): Outline {
  const points: Point[] = [], ends: number[] = [];
  let flags: number;
  do {
    flags = glyph.word();
    const id = glyph.word(), xy = !!(flags & 2);
    const arg = (): number => {
      if (flags & 1) return xy ? glyph.signed() : glyph.word();
      const value = glyph.byte();
      return xy && value >= 128 ? value - 256 : value;
    };
    let dx = arg(), dy = arg();
    let a = 1, b = 0, c = 0, d = 1;
    const scale = (): number => glyph.signed() / 16384;
    if (flags & 8) a = d = scale();
    else if (flags & 64) { a = scale(); d = scale(); }
    else if (flags & 128) { a = scale(); b = scale(); c = scale(); d = scale(); }
    const part = read(id);
    charge(part.points.length);
    check(points.length + part.points.length <= 16384 && ends.length + part.ends.length <= 1024, "composite too large");
    if (!xy) {
      const anchor = points[dx], child = part.points[dy];
      check(anchor && child, "invalid composite attachment");
      dx = anchor.x - (a * child.x + c * child.y);
      dy = anchor.y - (b * child.x + d * child.y);
    } else {
      check((flags & 0x1800) !== 0x1800, "conflicting offset flags");
      if (flags & 0x800) [dx, dy] = [a * dx + c * dy, b * dx + d * dy];
      if (flags & 4) { dx = Math.round(dx); dy = Math.round(dy); }
    }
    for (const end of part.ends) ends.push(points.length + end);
    for (const { x, y, on } of part.points) points.push({ x: a * x + c * y + dx, y: b * x + d * y + dy, on });
  } while (flags & 32);
  if (flags & 256) glyph.skip(glyph.word());
  return { points, ends };
}

function program({ points, ends }: Outline, reverse: boolean): string {
  const tokens: (string | number)[] = [];
  let first = 0;
  for (const end of ends) {
    const ring = points.slice(first, end + 1);
    first = end + 1;
    if (reverse) ring.reverse();
    // Adjacent off-curve controls imply an on-curve midpoint, including across the seam.
    const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
    const head = ring[0]!, tail = ring[ring.length - 1]!;
    const start = head.on ? head : tail.on ? tail : midpoint(tail, head);
    tokens.push("m", start.x, start.y);
    for (let i = head.on ? 1 : 0; i < ring.length; i++) {
      const point = ring[i]!;
      if (point.on) tokens.push("l", point.x, point.y);
      else {
        const next = ring[i + 1] ?? start;
        const target = next.on ? next : midpoint(point, next);
        tokens.push("q", target.x, target.y, point.x, point.y);
        if (next.on) i++;
      }
    }
    tokens.push("z");
  }
  check(tokens.length <= 65536, "outline exceeds typeface token budget");
  return tokens.join(" ");
}

/**
 * Convert static TrueType glyf outlines to typeface.json data, without installing a platform font.
 * Supports Unicode cmap 4 and 12, quadratic contours and nested composite glyphs.
 *
 * @example
 * import { parseTTF, parseTypeface } from "@aura3d/engine/geometry-tools";
 * const font = parseTypeface(parseTTF(await (await fetch("/font.ttf")).arrayBuffer(), { characters: "Aura" }));
 */
export function parseTTF(input: ArrayBuffer | Uint8Array, options: AuraTTFOptions = {}): AuraTypefaceData {
  options.signal?.throwIfAborted();
  check(input.byteLength <= 64 * 1024 * 1024, "font exceeds 64 MiB");
  check((options.characters?.length ?? 0) <= 262144, "character selection too large");
  const tables = directory(new Reader(input instanceof Uint8Array
    ? new DataView(input.buffer, input.byteOffset, input.byteLength) : new DataView(input)));
  const table = (tag: string): Reader => {
    const data = tables.get(tag);
    check(data, `missing ${tag} table`);
    return data;
  };
  const head = table("head"), hhea = table("hhea"), hmtx = table("hmtx");
  const loca = table("loca"), glyf = table("glyf"), post = tables.get("post");
  const count = table("maxp").u16(4), metrics = hhea.u16(34), resolution = head.u16(18);
  check(head.u32(12) === 0x5f0f3cf5 && resolution >= 16 && resolution <= 16384, "invalid head");
  check(metrics > 0 && metrics <= count && hmtx.data.byteLength >= 2 * (count + metrics), "invalid horizontal metrics");
  const format = head.i16(50);
  check(format === 0 || format === 1, "invalid loca format");
  const offset = (i: number): number => format ? loca.u32(i * 4) : 2 * loca.u16(i * 2);
  const active = new Set<number>();
  let remaining = 2_000_000, visits = 262144;
  const charge = (n: number): void => {
    remaining -= n;
    check(n <= 16384 && remaining >= 0, "point budget exceeded");
  };
  const read = (id: number): Outline => {
    check(id < count, "glyph index out of bounds");
    check(!active.has(id), "cyclic composite glyph");
    check(active.size < 32 && --visits >= 0, "composite traversal budget exceeded");
    const start = offset(id), glyph = glyf.sub(start, offset(id + 1) - start);
    if (!glyph.data.byteLength) return { points: [], ends: [] };
    const contours = glyph.signed();
    glyph.skip(8);
    check(contours >= -1 && contours <= 1024, "invalid contour count");
    if (!contours) return { points: [], ends: [] };
    if (contours > 0) return simple(glyph, contours, charge);
    active.add(id);
    const result = composite(glyph, read, charge);
    active.delete(id);
    return result;
  };
  const glyphs: Record<string, { ha: number; o: string }> = {};
  const mapping = unicodeMap(table("cmap"), options.characters === undefined ? undefined : new Set(options.characters));
  let size = 0;
  for (const [character, id] of mapping) {
    options.signal?.throwIfAborted();
    const o = program(read(id), !!options.reverseWinding);
    size += o.length;
    check(size <= 32 * 1024 * 1024, "outline output budget exceeded");
    glyphs[character] = { ha: hmtx.u16(4 * Math.min(id, metrics - 1)), o };
  }
  const family = familyName(tables.get("name"));
  return {
    resolution, glyphs, ascender: hhea.i16(4), descender: hhea.i16(6),
    ...(family ? { familyName: family } : {}),
    ...(post ? { underlinePosition: post.i16(8), underlineThickness: post.i16(10) } : {}),
    boundingBox: { xMin: head.i16(36), yMin: head.i16(38), xMax: head.i16(40), yMax: head.i16(42) },
  };
}
