#!/usr/bin/env node
/**
 * Generates the small, licence-clear EXR, PVR and NRRD fixtures under fixtures/formats/{exr,pvr,nrrd}/ with
 * independently written encoders (no third-party encoder, no Aura3D decoder code), and a manifest.json per format
 * with each file's SHA-256, byte length and the analytic pattern the file encodes.
 *
 *   node tools/formats-fixtures/exr-pvr-nrrd.mjs           write the fixtures
 *   node tools/formats-fixtures/exr-pvr-nrrd.mjs --check   regenerate in memory and fail if any committed byte differs
 *
 * EXR (OpenEXR 2.0 single-part scanline, written per the OpenEXR file layout and compressor specifications):
 *   NONE, RLE, ZIPS, ZIP, PIZ (bitmap + LUT + 2D Haar wavelet + canonical Huffman) and PXR24 (float24 + byte planes +
 *   zlib). Pixels follow `exrPattern` below: the top half is an 8-step grey wedge 2^-4 .. 2^3, the bottom half a
 *   red-to-blue ramp from 0 to 16 with green 0.25. That gives HDR values above 1 for exposure checks.
 * PVR v3: 8x8 RGBA8 sRGB (two mips), 4x4 UNORM16 linear, 8x8 BC1 (DXT1) opaque 2x2 block colours.
 * NRRD: a 24^3 uint8 radial scalar field (bright core, two shells) as raw and gzip encodings, LPS space.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync, gzipSync } from "node:zlib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const outRoot = path.join(root, "fixtures/formats");
const check = process.argv.includes("--check");

// ---------------------------------------------------------------- half / float24 helpers
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
/** IEEE 754 binary16 bits, round to nearest even (independent implementation). */
export function toHalf(value) {
  f32[0] = value;
  const x = u32[0], sign = (x >>> 16) & 0x8000, exp = (x >>> 23) & 0xff, mant = x & 0x7fffff;
  if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0);
  let e = exp - 127 + 15;
  if (e >= 0x1f) return sign | 0x7c00;
  if (e <= 0) {
    if (e < -10) return sign;
    const m = (mant | 0x800000) >>> 0, shift = 14 - e;
    let h = m >>> shift; const rem = m & ((1 << shift) - 1), half = 1 << (shift - 1);
    if (rem > half || (rem === half && (h & 1))) h++;
    return sign | h;
  }
  let h = (e << 10) | (mant >>> 13);
  const rem = mant & 0x1fff;
  if (rem > 0x1000 || (rem === 0x1000 && (h & 1))) h++;
  return sign | h;
}
export function fromHalf(h) {
  const s = h & 0x8000 ? -1 : 1, e = (h >>> 10) & 0x1f, m = h & 0x3ff;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}
/** OpenEXR PXR24 float -> 24-bit conversion (round to nearest, keep exponent on overflow). */
function floatToFloat24(value) {
  f32[0] = value;
  const bits = u32[0], s = bits & 0x80000000, e = bits & 0x7f800000, m = bits & 0x007fffff;
  let i;
  if (e === 0x7f800000) { if (m) { const mm = m >>> 8; i = (e >>> 8) | mm | (mm === 0 ? 1 : 0); } else i = e >>> 8; }
  else { i = ((e | m) + (m & 0x80)) >>> 8; if (i >= 0x7f8000) i = (e | m) >>> 8; }
  return ((s >>> 8) | i) >>> 0;
}

// ---------------------------------------------------------------- EXR pattern
/** Linear RGB at pixel (x, y), y = 0 is the top row (EXR data-window order). */
export function exrPattern(x, y, width, height) {
  if (y < height / 2) { const v = 2 ** (Math.floor((x * 8) / width) - 4); return [v, v, v]; }
  const t = width > 1 ? x / (width - 1) : 0;
  return [16 * t, 0.25, 16 * (1 - t)];
}

// ---------------------------------------------------------------- byte writer
class Writer {
  constructor() { this.parts = []; this.length = 0; }
  bytes(b) { this.parts.push(Uint8Array.from(b)); this.length += b.length; return this; }
  u8(v) { return this.bytes([v & 255]); }
  i32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setInt32(0, v, true); return this.bytes(b); }
  u32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v >>> 0, true); return this.bytes(b); }
  u64(v) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); return this.bytes(b); }
  f32(v) { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, v, true); return this.bytes(b); }
  str(s) { return this.bytes([...Buffer.from(s, "latin1"), 0]); }
  done() { const out = new Uint8Array(this.length); let o = 0; for (const p of this.parts) { out.set(p, o); o += p.length; } return out; }
}

// ---------------------------------------------------------------- EXR compressors
const COMPRESSION = { none: 0, rle: 1, zips: 2, zip: 3, piz: 4, pxr24: 5 };
const LINES = { none: 1, rle: 1, zips: 1, zip: 16, piz: 32, pxr24: 16 };

function reorderPredict(raw) {
  const t = new Uint8Array(raw.length);
  let a = 0, b = (raw.length + 1) >> 1;
  for (let i = 0; i < raw.length; i++) t[(i & 1) === 0 ? a++ : b++] = raw[i];
  for (let i = t.length - 1; i > 0; i--) t[i] = (t[i] - t[i - 1] + 384) & 255;
  return t;
}
function rle(input) {
  const out = [];
  let i = 0;
  while (i < input.length) {
    let run = 1;
    while (i + run < input.length && input[i + run] === input[i] && run < 128) run++;
    if (run >= 3) { out.push(run - 1, input[i]); i += run; continue; }
    let start = i, n = 0;
    while (i < input.length && n < 127) {
      if (i + 2 < input.length && input[i] === input[i + 1] && input[i + 1] === input[i + 2]) break;
      i++; n++;
    }
    out.push((256 - n) & 255, ...input.subarray(start, start + n));
  }
  return Uint8Array.from(out);
}

class BitWriter {
  constructor() { this.bytes = []; this.cur = 0; this.n = 0; this.bits = 0; }
  write(value, count) { // value is a BigInt or number, written MSB first
    const v = BigInt(value);
    for (let i = count - 1; i >= 0; i--) {
      this.cur = (this.cur << 1) | Number((v >> BigInt(i)) & 1n);
      this.n++; this.bits++;
      if (this.n === 8) { this.bytes.push(this.cur); this.cur = 0; this.n = 0; }
    }
  }
  finish() { if (this.n) { this.bytes.push(this.cur << (8 - this.n)); this.cur = 0; this.n = 0; } return Uint8Array.from(this.bytes); }
}

/** Huffman code lengths (standard two-queue construction); every symbol with freq > 0 gets a code. */
function huffmanLengths(freq) {
  const nodes = [];
  for (let s = 0; s < freq.length; s++) if (freq[s] > 0) nodes.push({ w: freq[s], s });
  if (nodes.length === 1) return new Map([[nodes[0].s, 1]]);
  const heap = nodes.map((n, i) => ({ ...n, id: i, kids: null }));
  let id = heap.length;
  const pq = [...heap];
  while (pq.length > 1) {
    pq.sort((a, b) => a.w - b.w || a.id - b.id);
    const a = pq.shift(), b = pq.shift();
    pq.push({ w: a.w + b.w, id: id++, kids: [a, b] });
  }
  const lengths = new Map();
  const walk = (n, d) => { if (n.kids) { walk(n.kids[0], d + 1); walk(n.kids[1], d + 1); } else lengths.set(n.s, d); };
  walk(pq[0], 0);
  for (const l of lengths.values()) if (l > 58) throw new Error("Huffman length exceeds 58");
  return lengths;
}
/** OpenEXR canonical code assignment (hufCanonicalCodeTable). */
function canonicalCodes(lengths, max) {
  const counts = new Array(59).fill(0n);
  for (const l of lengths.values()) counts[l]++;
  const next = new Array(59).fill(0n);
  let c = 0n;
  for (let n = 58; n > 0; n--) { next[n] = c; c = (c + counts[n]) >> 1n; }
  const codes = new Map();
  for (let s = 0; s <= max; s++) { const l = lengths.get(s); if (l) codes.set(s, next[l]++); }
  return codes;
}
function hufCompress(words) {
  const freq = new Array(65537).fill(0);
  for (const w of words) freq[w]++;
  let im = 0; while (!freq[im]) im++;
  let iM = 65535; while (!freq[iM]) iM--;
  iM++; freq[iM] = 1; // run-length code symbol, never emitted by this encoder
  const lengths = huffmanLengths(freq);
  const codes = canonicalCodes(lengths, iM);
  const table = new BitWriter();
  for (let s = im; s <= iM;) {
    const l = lengths.get(s) ?? 0;
    if (l === 0) {
      let run = 0;
      while (s + run <= iM && !(lengths.get(s + run) ?? 0) && run < 6 + 255) run++;
      if (run >= 6) { table.write(63, 6); table.write(run - 6, 8); s += run; continue; }
      if (run >= 2) { table.write(57 + run, 6); s += run; continue; }
      table.write(0, 6); s++; continue;
    }
    table.write(l, 6); s++;
  }
  const tableBytes = table.finish();
  const data = new BitWriter();
  for (const w of words) data.write(codes.get(w), lengths.get(w));
  const dataBits = data.bits;
  const dataBytes = data.finish();
  const w = new Writer().u32(im).u32(iM).u32(tableBytes.length).u32(dataBits).u32(0).bytes(tableBytes).bytes(dataBytes);
  return w.done();
}
function wenc14(a, b) { const as = (a << 16) >> 16, bs = (b << 16) >> 16; return [((as + bs) >> 1) & 0xffff, (as - bs) & 0xffff]; }
function wenc16(a, b) {
  const ao = (a + 32768) & 0xffff; let m = (ao + b) >> 1; const d = ao - b;
  if (d < 0) m = (m + 32768) & 0xffff;
  return [m & 0xffff, d & 0xffff];
}
function wav2Encode(data, start, nx, ox, ny, oy, maxValue) {
  const wenc = maxValue < (1 << 14) ? wenc14 : wenc16;
  const n = Math.min(nx, ny);
  let p = 1, p2 = 2;
  while (p2 <= n) {
    const oy1 = oy * p, oy2 = oy * p2, ox1 = ox * p, ox2 = ox * p2;
    let py = start;
    const ey = start + oy * (ny - p2);
    for (; py <= ey; py += oy2) {
      let px = py;
      const ex = py + ox * (nx - p2);
      for (; px <= ex; px += ox2) {
        const p01 = px + ox1, p10 = px + oy1, p11 = p10 + ox1;
        const [i00, i01] = wenc(data[px], data[p01]);
        const [i10, i11] = wenc(data[p10], data[p11]);
        [data[px], data[p10]] = wenc(i00, i10);
        [data[p01], data[p11]] = wenc(i01, i11);
      }
      if (nx & p) { const p10 = px + oy1; [data[px], data[p10]] = wenc(data[px], data[p10]); }
    }
    if (ny & p) {
      let px = py;
      const ex = py + ox * (nx - p2);
      for (; px <= ex; px += ox2) { const p01 = px + ox1; [data[px], data[p01]] = wenc(data[px], data[p01]); }
    }
    p = p2; p2 <<= 1;
  }
}
/** PIZ for one chunk: `planar` holds per-channel rows (channel-major), each channel `width*lines*words` u16. */
function pizCompress(channels, lines, width) {
  const total = channels.reduce((s, c) => s + width * lines * c.words, 0);
  const words = new Uint16Array(total);
  let o = 0;
  for (const c of channels) { words.set(c.data, o); o += c.data.length; }
  const bitmap = new Uint8Array(8192);
  for (const w of words) bitmap[w >> 3] |= 1 << (w & 7);
  bitmap[0] &= ~1;
  let minNZ = 8191, maxNZ = 0;
  for (let i = 0; i < 8192; i++) if (bitmap[i]) { minNZ = Math.min(minNZ, i); maxNZ = Math.max(maxNZ, i); }
  const lut = new Uint16Array(65536);
  let k = 0;
  for (let i = 0; i < 65536; i++) if (i === 0 || (bitmap[i >> 3] & (1 << (i & 7)))) lut[i] = k++;
  const maxValue = k - 1;
  for (let i = 0; i < words.length; i++) words[i] = lut[words[i]];
  o = 0;
  for (const c of channels) {
    for (let j = 0; j < c.words; j++) wav2Encode(words, o + j, width, c.words, lines, width * c.words, maxValue);
    o += c.data.length;
  }
  const huf = hufCompress(words);
  const w = new Writer();
  const header = new Uint8Array(4);
  const dv = new DataView(header.buffer);
  if (minNZ <= maxNZ) { dv.setUint16(0, minNZ, true); dv.setUint16(2, maxNZ, true); w.bytes(header).bytes(bitmap.subarray(minNZ, maxNZ + 1)); }
  else { dv.setUint16(0, 8191, true); dv.setUint16(2, 0, true); w.bytes(header); }
  return w.i32(huf.length).bytes(huf).done();
}

/**
 * Encode one scanline EXR. `channels` are { name, type: "half" | "float" | "uint", sample(x, y) } and are sorted by
 * name as the format requires. `lineOrder` 0 = increasing Y (chunks stored top to bottom), 1 = decreasing Y.
 */
export function encodeEXR({ width, height, channels, compression, lineOrder = 0, xmin = 0, ymin = 0 }) {
  const chans = [...channels].sort((a, b) => (a.name < b.name ? -1 : 1));
  const pixelType = { uint: 0, half: 1, float: 2 };
  const size = (c) => (c.type === "half" ? 2 : 4);
  const header = new Writer().u32(20000630).u32(2);
  const attr = (name, type, body) => header.str(name).str(type).i32(body.length).bytes(body);
  const chlist = new Writer();
  for (const c of chans) chlist.str(c.name).i32(pixelType[c.type]).u8(0).bytes([0, 0, 0]).i32(1).i32(1);
  chlist.u8(0);
  attr("channels", "chlist", chlist.done());
  attr("compression", "compression", [COMPRESSION[compression]]);
  const box = new Writer().i32(xmin).i32(ymin).i32(xmin + width - 1).i32(ymin + height - 1).done();
  attr("dataWindow", "box2i", box);
  attr("displayWindow", "box2i", box);
  attr("lineOrder", "lineOrder", [lineOrder]);
  attr("pixelAspectRatio", "float", new Writer().f32(1).done());
  attr("screenWindowCenter", "v2f", new Writer().f32(0).f32(0).done());
  attr("screenWindowWidth", "float", new Writer().f32(1).done());
  header.u8(0);
  const head = header.done();
  const linesPerChunk = LINES[compression];
  const chunkCount = Math.ceil(height / linesPerChunk);
  const chunks = [];
  for (let c = 0; c < chunkCount; c++) {
    const y0 = c * linesPerChunk, lines = Math.min(linesPerChunk, height - y0);
    // Uncompressed layout: per line, per channel, width samples (little-endian).
    const raw = new Uint8Array(lines * width * chans.reduce((s, ch) => s + size(ch), 0));
    const dv = new DataView(raw.buffer);
    let o = 0;
    for (let y = y0; y < y0 + lines; y++) for (const ch of chans) for (let x = 0; x < width; x++) {
      const v = ch.sample(x, y);
      if (ch.type === "half") { dv.setUint16(o, toHalf(v), true); o += 2; }
      else if (ch.type === "float") { dv.setFloat32(o, v, true); o += 4; }
      else { dv.setUint32(o, v >>> 0, true); o += 4; }
    }
    let packed;
    if (compression === "none") packed = raw;
    else if (compression === "rle") packed = rle(reorderPredict(raw));
    else if (compression === "zips" || compression === "zip") packed = new Uint8Array(deflateSync(reorderPredict(raw), { level: 9 }));
    else if (compression === "piz") {
      const planar = chans.map((ch) => {
        const words = size(ch) / 2, data = new Uint16Array(width * lines * words);
        let p = 0;
        for (let y = y0; y < y0 + lines; y++) {
          // Locate this channel's row in `raw`.
          let off = (y - y0) * width * chans.reduce((s, cc) => s + size(cc), 0);
          for (const cc of chans) { if (cc === ch) break; off += width * size(cc); }
          for (let i = 0; i < width * words; i++) data[p++] = dv.getUint16(off + i * 2, true);
        }
        return { words, data };
      });
      packed = pizCompress(planar, lines, width);
    } else if (compression === "pxr24") {
      const out = [];
      for (let y = y0; y < y0 + lines; y++) for (const ch of chans) {
        const n = ch.type === "half" ? 2 : ch.type === "float" ? 3 : 4;
        const planes = Array.from({ length: n }, () => new Uint8Array(width));
        let prev = 0;
        for (let x = 0; x < width; x++) {
          const v = ch.sample(x, y);
          const bits = ch.type === "half" ? toHalf(v) : ch.type === "float" ? floatToFloat24(v) : v >>> 0;
          const diff = (bits - prev) >>> 0;
          prev = bits;
          for (let b = 0; b < n; b++) planes[b][x] = (diff >>> (8 * (n - 1 - b))) & 255;
        }
        for (const pl of planes) out.push(...pl);
      }
      packed = new Uint8Array(deflateSync(Uint8Array.from(out), { level: 9 }));
    }
    // A block that does not shrink is stored uncompressed, as OpenEXR writers do.
    if (packed.length >= raw.length) packed = raw;
    chunks.push({ y: ymin + y0, data: packed });
  }
  const order = lineOrder === 1 ? [...chunks.keys()].reverse() : [...chunks.keys()];
  const tableStart = head.length, dataStart = tableStart + chunkCount * 8;
  const offsets = new Array(chunkCount);
  const body = new Writer();
  for (const index of order) {
    offsets[index] = dataStart + body.length;
    body.i32(chunks[index].y).i32(chunks[index].data.length).bytes(chunks[index].data);
  }
  const table = new Writer();
  for (const off of offsets) table.u64(off);
  return new Writer().bytes(head).bytes(table.done()).bytes(body.done()).done();
}

/**
 * Multipart / tiled writer (OpenEXR 2.0 multi-part layout): each part is { name, width, height, channels,
 * compression: "none" | "zip", tiles?: { size, mipmap } }. Scanline parts use the compression's line count; tiled
 * parts write every mip level (round down) of a MIPMAP_LEVELS pyramid, the level-n sample(x, y) being called with
 * level-n coordinates and the level index as a third argument. `multipart` false writes a single-part file.
 */
export function encodeEXRParts(parts, multipart = parts.length > 1) {
  const pixelType = { uint: 0, half: 1, float: 2 };
  const size = (c) => (c.type === "half" ? 2 : 4);
  const anyTiled = parts.some((p) => p.tiles);
  const header = new Writer().u32(20000630).u32(2 | (multipart ? 0x1000 : 0) | (!multipart && anyTiled ? 0x200 : 0));
  const plans = parts.map((part) => {
    const chans = [...part.channels].sort((a, b) => (a.name < b.name ? -1 : 1));
    const blocks = [];
    if (part.tiles) {
      const levels = part.tiles.mipmap ? Math.floor(Math.log2(Math.max(part.width, part.height))) + 1 : 1;
      for (let l = 0; l < levels; l++) {
        const lw = Math.max(1, Math.floor(part.width / 2 ** l)), lh = Math.max(1, Math.floor(part.height / 2 ** l));
        for (let ty = 0; ty * part.tiles.size < lh; ty++) for (let tx = 0; tx * part.tiles.size < lw; tx++) {
          const x0 = tx * part.tiles.size, y0 = ty * part.tiles.size;
          blocks.push({ tile: [tx, ty, l, l], x0, y0, w: Math.min(part.tiles.size, lw - x0), h: Math.min(part.tiles.size, lh - y0), level: l });
        }
      }
    } else {
      const lines = LINES[part.compression];
      for (let y0 = 0; y0 < part.height; y0 += lines) blocks.push({ y: y0, x0: 0, y0, w: part.width, h: Math.min(lines, part.height - y0), level: 0 });
    }
    return { part, chans, blocks };
  });
  for (const { part, chans, blocks } of plans) {
    const attr = (name, type, body) => header.str(name).str(type).i32(body.length).bytes(body);
    const chlist = new Writer();
    for (const c of chans) chlist.str(c.name).i32(pixelType[c.type]).u8(0).bytes([0, 0, 0]).i32(1).i32(1);
    chlist.u8(0);
    attr("channels", "chlist", chlist.done());
    if (multipart) attr("chunkCount", "int", new Writer().i32(blocks.length).done());
    attr("compression", "compression", [COMPRESSION[part.compression]]);
    const box = new Writer().i32(0).i32(0).i32(part.width - 1).i32(part.height - 1).done();
    attr("dataWindow", "box2i", box);
    attr("displayWindow", "box2i", box);
    attr("lineOrder", "lineOrder", [0]);
    if (multipart) attr("name", "string", Buffer.from(part.name, "latin1"));
    attr("pixelAspectRatio", "float", new Writer().f32(1).done());
    attr("screenWindowCenter", "v2f", new Writer().f32(0).f32(0).done());
    attr("screenWindowWidth", "float", new Writer().f32(1).done());
    if (part.tiles) attr("tiles", "tiledesc", new Writer().u32(part.tiles.size).u32(part.tiles.size).u8(part.tiles.mipmap ? 1 : 0).done());
    if (multipart) attr("type", "string", Buffer.from(part.tiles ? "tiledimage" : "scanlineimage", "latin1"));
    header.u8(0);
  }
  if (multipart) header.u8(0);
  const head = header.done();
  const total = plans.reduce((sum, p) => sum + p.blocks.length, 0);
  const body = new Writer();
  const offsets = [];
  const dataStart = head.length + total * 8;
  plans.forEach(({ part, chans, blocks }, partIndex) => {
    for (const block of blocks) {
      const raw = new Uint8Array(block.h * block.w * chans.reduce((s, ch) => s + size(ch), 0));
      const dv = new DataView(raw.buffer);
      let o = 0;
      for (let y = block.y0; y < block.y0 + block.h; y++) for (const ch of chans) for (let x = block.x0; x < block.x0 + block.w; x++) {
        const v = ch.sample(x, y, block.level);
        if (ch.type === "half") { dv.setUint16(o, toHalf(v), true); o += 2; }
        else if (ch.type === "float") { dv.setFloat32(o, v, true); o += 4; }
        else { dv.setUint32(o, v >>> 0, true); o += 4; }
      }
      let packed = part.compression === "zip" ? new Uint8Array(deflateSync(reorderPredict(raw), { level: 9 })) : raw;
      if (packed.length >= raw.length) packed = raw;
      offsets.push(dataStart + body.length);
      if (multipart) body.i32(partIndex);
      if (block.tile) for (const v of block.tile) body.i32(v); else body.i32(block.y);
      body.i32(packed.length).bytes(packed);
    }
  });
  const table = new Writer();
  for (const off of offsets) table.u64(off);
  return new Writer().bytes(head).bytes(table.done()).bytes(body.done()).done();
}

// ---------------------------------------------------------------- PVR v3
function pvr({ width, height, channelBits, channelType, colorSpace, levels, pixelFormatLo = 0, pixelFormatHi, flags = 0, surfaces = 1, faces = 1, metadata = new Uint8Array(0), mips }) {
  const w = new Writer().u32(0x03525650).u32(flags);
  if (pixelFormatHi === 0) w.u32(pixelFormatLo).u32(0);
  else w.u32(0x61626772).u32(channelBits);
  w.u32(colorSpace === "srgb" ? 1 : 0).u32(channelType).u32(height).u32(width).u32(1).u32(surfaces).u32(faces).u32(mips ?? levels.length).u32(metadata.length);
  w.bytes(metadata);
  for (const level of levels) w.bytes(level);
  return w.done();
}
/** PVR v3 metadata block: FourCC "PVR\x03", key, data. */
function pvrMeta(key, data) { return new Writer().u32(0x03525650).u32(key).u32(data.length).bytes(data).done(); }
/**
 * One solid-colour PVRTC1 4bpp RGB word: colour A = colour B = the RGB555 opaque colour, modulation all 0 (colour A).
 * Neighbour interpolation of identical words is the same colour, so the texture is uniform at the 5-bit value.
 */
function pvrtcSolid4(r5, g5, b5) {
  const color = 0x8000 | (r5 << 10) | (g5 << 5) | b5;
  const a = 0x8000 | (r5 << 10) | (g5 << 5) | (b5 & 0x1e); // colour A has a 4-bit blue; its bit 0 is the mode flag (0)
  const bytes = new Uint8Array(8), dv = new DataView(bytes.buffer);
  dv.setUint32(0, 0, true); dv.setUint16(4, a, true); dv.setUint16(6, color, true);
  return bytes;
}
function rgb565(r, g, b) { return ((Math.round(r * 31 / 255) << 11) | (Math.round(g * 63 / 255) << 5) | Math.round(b * 31 / 255)) & 0xffff; }
/** One solid-colour BC1 block: color0 > color1 selects 4-colour mode, all indices 0 => color0 everywhere. */
function bc1Solid(r, g, b) {
  const c0 = rgb565(r, g, b), c1 = 0;
  const bytes = new Uint8Array(8), dv = new DataView(bytes.buffer);
  dv.setUint16(0, Math.max(c0, 1), true); dv.setUint16(2, c1, true); dv.setUint32(4, 0, true);
  return bytes;
}
export const PVR_RGBA8_COLORS = [[230, 40, 40, 255], [40, 200, 60, 255], [40, 80, 230, 255], [240, 220, 40, 255]];
export const PVR_BC1_COLORS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]];

// ---------------------------------------------------------------- NRRD
export function nrrdField(x, y, z, n) {
  const c = (n - 1) / 2, r = Math.hypot(x - c, y - c, z - c) / c;
  if (r < 0.3) return 250;
  if (r > 0.55 && r < 0.65) return 160;
  if (r > 0.85 && r < 0.95) return 90;
  return 0;
}
function nrrd(encoding, n) {
  const data = new Uint8Array(n * n * n);
  let o = 0;
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) data[o++] = nrrdField(x, y, z, n);
  const payload = encoding === "gzip" ? new Uint8Array(gzipSync(data, { level: 9, mtime: 0 })) : data;
  // gzip header bytes 4..7 are mtime; node writes 0 when not provided. OS byte is platform dependent; pin it.
  if (encoding === "gzip") payload[9] = 255;
  const header = `NRRD0004\n# Aura3D generated fixture (CC0): radial core + two shells\ntype: uint8\ndimension: 3\nspace: left-posterior-superior\nsizes: ${n} ${n} ${n}\nspace directions: (1,0,0) (0,1,0) (0,0,1)\nkinds: domain domain domain\nencoding: ${encoding}\nspace origin: (0,0,0)\n\n`;
  return new Writer().bytes(Buffer.from(header, "latin1")).bytes(payload).done();
}

// ---------------------------------------------------------------- build
const sha = (b) => createHash("sha256").update(b).digest("hex");
function rgbChannels(width, height, type, alpha = false) {
  const ch = ["R", "G", "B"].map((name, i) => ({ name, type, sample: (x, y) => exrPattern(x, y, width, height)[i] }));
  if (alpha) ch.push({ name: "A", type, sample: (x) => (x < width / 2 ? 1 : 0.5) });
  return ch;
}
const files = { exr: {}, pvr: {}, nrrd: {} };
const describe = (fmt, name, bytes, info) => { files[fmt][name] = { bytes, info }; };

for (const compression of ["none", "rle", "zips", "zip", "piz", "pxr24"]) {
  describe("exr", `pattern-${compression}-half.exr`, encodeEXR({ width: 64, height: 32, channels: rgbChannels(64, 32, "half"), compression }),
    { width: 64, height: 32, compression, type: "half", pattern: "exrPattern" });
}
describe("exr", "pattern-piz-float.exr", encodeEXR({ width: 64, height: 32, channels: rgbChannels(64, 32, "float"), compression: "piz" }),
  { width: 64, height: 32, compression: "piz", type: "float", pattern: "exrPattern" });
describe("exr", "pattern-pxr24-float.exr", encodeEXR({ width: 64, height: 32, channels: rgbChannels(64, 32, "float"), compression: "pxr24" }),
  { width: 64, height: 32, compression: "pxr24", type: "float", pattern: "exrPattern (float24-rounded)" });
describe("exr", "pattern-zip-float-rgba.exr", encodeEXR({ width: 64, height: 32, channels: rgbChannels(64, 32, "float", true), compression: "zip" }),
  { width: 64, height: 32, compression: "zip", type: "float", alpha: "1 for x < 32, else 0.5", pattern: "exrPattern" });
// Odd dimensions, multi-chunk (37 rows: two PIZ chunks, three ZIP chunks), a data window offset, mixed pixel types
// with a uint channel, and decreasing line order.
const oddW = 61, oddH = 37;
const mixed = () => [
  { name: "B", type: "half", sample: (x, y) => exrPattern(x, y, oddW, oddH)[2] },
  { name: "G", type: "float", sample: (x, y) => exrPattern(x, y, oddW, oddH)[1] },
  { name: "R", type: "half", sample: (x, y) => exrPattern(x, y, oddW, oddH)[0] },
  { name: "id", type: "uint", sample: (x, y) => x * 1000 + y }
];
for (const compression of ["piz", "zip", "rle", "pxr24"]) {
  describe("exr", `odd-mixed-${compression}.exr`, encodeEXR({ width: oddW, height: oddH, channels: mixed(), compression, lineOrder: compression === "zip" ? 1 : 0, xmin: 3, ymin: -2 }),
    { width: oddW, height: oddH, compression, dataWindow: [3, -2, 3 + oddW - 1, -2 + oddH - 1], lineOrder: compression === "zip" ? "decreasing" : "increasing", channels: "B half, G float, R half, id uint = x*1000+y", pattern: "exrPattern" });
}

// HDRI selection fixtures: a two-part file (part 0 "warm" constant (4, 2, 1), part 1 "cool" constant (0.5, 1, 4) with a
// "sky" layer (sky.R/G/B = 8, 8, 8) beside its root RGB), and a tiled mipmapped panorama whose level n is the constant
// 2^n grey (level 0 = 1, level 1 = 2, level 2 = 4 ...), so a level selection is visible as exposure.
const constant = (r, g, b) => ["R", "G", "B"].map((name, i) => ({ name, type: "half", sample: () => [r, g, b][i] }));
describe("exr", "parts-warm-cool.exr", encodeEXRParts([
  { name: "warm", width: 64, height: 32, compression: "zip", channels: constant(4, 2, 1) },
  { name: "cool", width: 64, height: 32, compression: "none", channels: [...constant(0.5, 1, 4), ...["R", "G", "B"].map((c) => ({ name: `sky.${c}`, type: "half", sample: () => 8 }))] }
]), { parts: ["warm (4,2,1) zip", "cool (0.5,1,4) none + layer sky (8,8,8)"], width: 64, height: 32 });
describe("exr", "mip-levels-grey.exr", encodeEXRParts([
  { name: "mip", width: 64, height: 32, compression: "zip", tiles: { size: 16, mipmap: true },
    channels: ["R", "G", "B"].map((name) => ({ name, type: "half", sample: (_x, _y, level) => 2 ** level })) }
], false), { width: 64, height: 32, tiles: "16x16 MIPMAP_LEVELS round-down", levels: "level n = constant grey 2^n (7 levels)" });
// Incomplete offset table (all zero entries), as left by an interrupted writer or a combining tool: readers rebuild
// it by walking the chunks. Same pixels as pattern-zip-half.exr.
{
  const bytes = encodeEXR({ width: 64, height: 32, channels: rgbChannels(64, 32, "half"), compression: "zip" }).slice();
  const dv = new DataView(bytes.buffer);
  let at = 8;
  const cstr = () => { const s = at; while (bytes[at] !== 0) at++; at++; return at - s - 1; };
  while (cstr() > 0) { cstr(); at += 4 + dv.getInt32(at, true); }
  for (let i = 0; i < 2; i++) dv.setBigUint64(at + i * 8, 0n, true);
  describe("exr", "pattern-zip-half-no-offsets.exr", bytes, { width: 64, height: 32, compression: "zip", pattern: "exrPattern", note: "zeroed offset table" });
}

const rgba8 = new Uint8Array(8 * 8 * 4);
for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) rgba8.set(PVR_RGBA8_COLORS[(y < 4 ? 0 : 2) + (x < 4 ? 0 : 1)], (y * 8 + x) * 4);
const rgba8Mip = new Uint8Array(4 * 4 * 4);
for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) rgba8Mip.set(PVR_RGBA8_COLORS[(y < 2 ? 0 : 2) + (x < 2 ? 0 : 1)], (y * 4 + x) * 4);
describe("pvr", "quadrants-rgba8-srgb.pvr", pvr({ width: 8, height: 8, channelBits: 0x08080808, channelType: 0, colorSpace: "srgb", levels: [rgba8, rgba8Mip], pixelFormatHi: 1 }),
  { width: 8, height: 8, mips: 2, encoding: "rgba8", colorSpace: "srgb", quadrants: "TL red, TR green, BL blue, BR yellow (sRGB 8-bit)" });
const u16 = new Uint8Array(4 * 4 * 8), u16v = new DataView(u16.buffer);
for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
  const o = (y * 4 + x) * 8, v = Math.round((x / 3) * 65535);
  u16v.setUint16(o, v, true); u16v.setUint16(o + 2, Math.round((y / 3) * 65535), true); u16v.setUint16(o + 4, 16384, true); u16v.setUint16(o + 6, 65535, true);
}
describe("pvr", "ramp-unorm16-linear.pvr", pvr({ width: 4, height: 4, channelBits: 0x10101010, channelType: 4, colorSpace: "linear", levels: [u16], pixelFormatHi: 1 }),
  { width: 4, height: 4, encoding: "rgba16 unorm", colorSpace: "linear", pattern: "R = x/3, G = y/3, B = 0.25, A = 1 (linear)" });
const bc1 = new Uint8Array(4 * 8);
// 8x8 = 2x2 blocks in row-major block order.
PVR_BC1_COLORS.forEach((c, i) => bc1.set(bc1Solid(...c), i * 8));
describe("pvr", "quadrants-bc1.pvr", pvr({ width: 8, height: 8, channelType: 0, colorSpace: "linear", levels: [bc1], pixelFormatLo: 7, pixelFormatHi: 0 }),
  { width: 8, height: 8, encoding: "bc1", colorSpace: "linear", quadrants: "TL red, TR green, BL blue, BR white (565 endpoints)" });

// ETC1: blocks from Android's etc1tool (independent encoder) for the same 8x8 quadrant image as the RGBA8 fixture.
const etc1Blocks = new Uint8Array(readFileSync(path.join(root, "tools/formats-fixtures/sources/quadrants-8x8.etc1")));
describe("pvr", "quadrants-etc1.pvr", pvr({ width: 8, height: 8, channelType: 0, colorSpace: "linear", levels: [etc1Blocks], pixelFormatLo: 6, pixelFormatHi: 0 }),
  { width: 8, height: 8, encoding: "etc1 (etc1tool blocks)", quadrants: "TL (230,40,40) TR (40,200,60) BL (40,80,230) BR (240,220,40), ETC1 quantized (+-12)" });
// The same ETC1 blocks are valid ETC2 RGB8 (ETC2 is a superset: no out-of-range differential sums here).
describe("pvr", "quadrants-etc2.pvr", pvr({ width: 8, height: 8, channelType: 0, colorSpace: "linear", levels: [etc1Blocks], pixelFormatLo: 22, pixelFormatHi: 0 }),
  { width: 8, height: 8, encoding: "etc2-rgb", quadrants: "same as quadrants-etc1.pvr" });
// PVRTC1 4bpp, 8x8 (2x2 words, Morton order): uniform colour (31, 16, 4) in RGB555, i.e. sRGB-stored (255, 132, 33).
describe("pvr", "solid-pvrtc4.pvr", pvr({ width: 8, height: 8, channelType: 0, colorSpace: "linear",
  levels: [new Uint8Array([...pvrtcSolid4(31, 16, 4), ...pvrtcSolid4(31, 16, 4), ...pvrtcSolid4(31, 16, 4), ...pvrtcSolid4(31, 16, 4)])], pixelFormatLo: 2, pixelFormatHi: 0 }),
  { width: 8, height: 8, encoding: "pvrtc1-4-rgb", color: "uniform (255, 132, 33) +-2" });
// Premultiplied sRGB RGBA8, flag 2: left half straight (230,40,40) at alpha 128 stored as round(c*128/255);
// right half opaque (40,200,60).
{
  const px = new Uint8Array(8 * 8 * 4);
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const o = (y * 8 + x) * 4;
    if (x < 4) px.set([Math.round(230 * 128 / 255), Math.round(40 * 128 / 255), Math.round(40 * 128 / 255), 128], o);
    else px.set([40, 200, 60, 255], o);
  }
  describe("pvr", "premultiplied-srgb.pvr", pvr({ width: 8, height: 8, channelBits: 0x08080808, channelType: 0, colorSpace: "srgb", levels: [px], pixelFormatHi: 1, flags: 2 }),
    { width: 8, height: 8, premultiplied: true, pixels: "left half straight (230,40,40) a=128 (+-2 after straightening), right half opaque (40,200,60)" });
}
// Orientation metadata y = up: rows are stored bottom first. Stored top row is blue/yellow, so after the flip the
// displayed image equals quadrants-rgba8-srgb.pvr (TL red, TR green, BL blue, BR yellow).
{
  const flipped = new Uint8Array(8 * 8 * 4);
  for (let y = 0; y < 8; y++) flipped.set(rgba8.subarray((7 - y) * 32, (8 - y) * 32), y * 32);
  describe("pvr", "orientation-flip-y.pvr", pvr({ width: 8, height: 8, channelBits: 0x08080808, channelType: 0, colorSpace: "srgb", levels: [flipped], pixelFormatHi: 1,
    metadata: pvrMeta(3, Uint8Array.of(0, 1, 0)) }),
    { width: 8, height: 8, orientation: "x right, y up, z in", displayed: "same as quadrants-rgba8-srgb.pvr after the flip" });
}
// Cube map, 4x4 faces in file order +X -X +Y -Y +Z -Z, each a distinct solid colour.
const CUBE_COLORS = [[255, 0, 0], [0, 255, 255], [0, 255, 0], [255, 0, 255], [0, 0, 255], [255, 255, 0]];
describe("pvr", "cube-faces.pvr", pvr({ width: 4, height: 4, channelBits: 0x08080808, channelType: 0, colorSpace: "srgb", pixelFormatHi: 1, faces: 6, mips: 1,
  levels: CUBE_COLORS.map((c) => new Uint8Array(16 * 4).map((_, i) => (i % 4 === 3 ? 255 : c[i % 4]))) }),
  { width: 4, height: 4, faces: "+X red, -X cyan, +Y green, -Y magenta, +Z blue, -Z yellow" });
// Texture array: 3 surfaces of 4x4, solid red, green, blue.
describe("pvr", "array-3-layers.pvr", pvr({ width: 4, height: 4, channelBits: 0x08080808, channelType: 0, colorSpace: "srgb", pixelFormatHi: 1, surfaces: 3, mips: 1,
  levels: [[255, 0, 0], [0, 255, 0], [0, 0, 255]].map((c) => new Uint8Array(16 * 4).map((_, i) => (i % 4 === 3 ? 255 : c[i % 4]))) }),
  { width: 4, height: 4, layers: "0 red, 1 green, 2 blue" });

// Multi-file detached data: a .nhdr naming 4 gzip slab files via a printf range (each holds 6 z-slices of the
// same 24^3 field), and an int32 variant (values x1000 + 17, so float32 conversion is exact) and a float64 one.
{
  const n = 24, field = new Uint8Array(n * n * n);
  let o = 0;
  for (let z = 0; z < n; z++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) field[o++] = nrrdField(x, y, z, n);
  const slab = (n * n * n) / 4;
  for (let i = 0; i < 4; i++) {
    const gz = new Uint8Array(gzipSync(field.subarray(i * slab, (i + 1) * slab), { level: 9, mtime: 0 })); gz[9] = 255;
    describe("nrrd", `shells-slab${i}.raw.gz`, gz, { slab: i, of: "shells-multi.nhdr" });
  }
  const nhdr = `NRRD0004\n# Aura3D generated fixture (CC0): shells field split into 4 gzip slabs\ntype: uint8\ndimension: 3\nspace: left-posterior-superior\nsizes: ${n} ${n} ${n}\nspace directions: (1,0,0) (0,1,0) (0,0,1)\nkinds: domain domain domain\nencoding: gzip\nspace origin: (0,0,0)\ndata file: shells-slab%d.raw.gz 0 3 1 2\n`;
  describe("nrrd", "shells-multi.nhdr", new Uint8Array(Buffer.from(nhdr, "latin1")), { sizes: [n, n, n], files: 4, subdim: 2, field: "same samples as shells-raw.nrrd" });
  const ints = new Uint8Array(n * n * n * 4), iv = new DataView(ints.buffer);
  for (let i = 0; i < field.length; i++) iv.setInt32(i * 4, field[i] * 1000 + 17, true);
  const ihdr = `NRRD0004\n# Aura3D generated fixture (CC0): shells field as int32 = value*1000+17\ntype: int32\ndimension: 3\nspace: left-posterior-superior\nsizes: ${n} ${n} ${n}\nspace directions: (1,0,0) (0,1,0) (0,0,1)\nendian: little\nencoding: raw\nspace origin: (0,0,0)\n\n`;
  describe("nrrd", "shells-int32.nrrd", new Writer().bytes(Buffer.from(ihdr, "latin1")).bytes(ints).done(), { sizes: [n, n, n], type: "int32", values: "nrrdField*1000+17 (17..250017)" });
  const dbl = new Uint8Array(n * n * n * 8), dv = new DataView(dbl.buffer);
  for (let i = 0; i < field.length; i++) dv.setFloat64(i * 8, field[i] / 250, true);
  const dhdr = `NRRD0004\n# Aura3D generated fixture (CC0): shells field as float64 = value/250\ntype: double\ndimension: 3\nspace: left-posterior-superior\nsizes: ${n} ${n} ${n}\nspace directions: (1,0,0) (0,1,0) (0,0,1)\nendian: little\nencoding: gzip\nspace origin: (0,0,0)\n\n`;
  const dgz = new Uint8Array(gzipSync(dbl, { level: 9, mtime: 0 })); dgz[9] = 255;
  describe("nrrd", "shells-float64.nrrd", new Writer().bytes(Buffer.from(dhdr, "latin1")).bytes(dgz).done(), { sizes: [n, n, n], type: "double", values: "nrrdField/250 (0..1)" });
}
describe("nrrd", "shells-raw.nrrd", nrrd("raw", 24), { sizes: [24, 24, 24], type: "uint8", encoding: "raw", space: "left-posterior-superior", field: "nrrdField: 250 core r<0.3, 160 shell 0.55-0.65, 90 shell 0.85-0.95" });
describe("nrrd", "shells-gzip.nrrd", nrrd("gzip", 24), { sizes: [24, 24, 24], type: "uint8", encoding: "gzip", space: "left-posterior-superior", field: "same as shells-raw.nrrd" });

let mismatches = 0;
for (const [fmt, entries] of Object.entries(files)) {
  const dir = path.join(outRoot, fmt);
  mkdirSync(dir, { recursive: true });
  const manifest = {};
  for (const [name, { bytes, info }] of Object.entries(entries)) {
    manifest[name] = { sha256: sha(bytes), bytes: bytes.length, licence: "CC0-1.0 (generated by tools/formats-fixtures/exr-pvr-nrrd.mjs)", ...info };
    const file = path.join(dir, name);
    if (check) { if (!existsSync(file) || sha(readFileSync(file)) !== manifest[name].sha256) { console.error(`stale: ${fmt}/${name}`); mismatches++; } }
    else writeFileSync(file, bytes);
  }
  const text = JSON.stringify(manifest, null, 2) + "\n";
  const mfile = path.join(dir, "manifest.json");
  if (check) { if (!existsSync(mfile) || readFileSync(mfile, "utf8") !== text) { console.error(`stale: ${fmt}/manifest.json`); mismatches++; } }
  else writeFileSync(mfile, text);
}
if (check && mismatches) process.exit(1);
console.log(check ? "fixtures up to date" : `wrote ${Object.values(files).reduce((s, e) => s + Object.keys(e).length, 0)} fixtures to ${path.relative(root, outRoot)}`);
