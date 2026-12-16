/** JPEG codecs supply the decoded gain plane and the secondary image's metadata. */
export interface UltraHDRGainMap {
  readonly width: number;
  readonly height: number;
  /** Normalized gain samples as interleaved gray, RGB or RGBA bytes. */
  readonly data: Uint8Array;
  /** Adobe hdrgm XMP packet or ISO 21496-1 binary metadata after its APP2 identifier. */
  readonly metadata: string | Uint8Array;
}

interface Channel {
  min: number;
  max: number;
  gamma: number;
  sdrOffset: number;
  hdrOffset: number;
}

function iso(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 5 || view.getUint16(0) !== 0) throw new Error("Invalid ISO 21496-1 version");
  const flags = bytes[4]!;
  const count = flags & 128 ? 3 : 1;
  if (flags & 63 || !(flags & 64)) throw new Error("Only base-color-space ISO 21496-1 SDR gain maps are supported");
  if (bytes.length < 21 + 40 * count) throw new Error("Truncated ISO 21496-1 gain map");
  let cursor = 5;
  function value(signed = false) {
    const numerator = signed ? view.getInt32(cursor) : view.getUint32(cursor);
    const denominator = view.getUint32(cursor + 4);
    cursor += 8;
    if (!denominator) throw new Error("Invalid ISO 21496-1 denominator");
    return numerator / denominator;
  }
  const low = value(), high = value();
  const channels: Channel[] = Array.from({ length: count }, () => ({
    min: value(true), max: value(true), gamma: value(), sdrOffset: value(true), hdrOffset: value(true)
  }));
  return { low, high, channels };
}

function xmp(packet: string) {
  if (packet.length > 65536 || !packet.includes("http://ns.adobe.com/hdr-gain-map/1.0/")) throw new Error("Invalid gain map XMP");
  const text = (key: string) => {
    const attr = packet.match(new RegExp(String.raw`\b[\w.-]+:${key}\s*=\s*["']([^"']*)["']`));
    if (attr) return attr[1]!.trim();
    return packet.match(new RegExp(String.raw`<[\w.-]+:${key}\s*>([\s\S]*?)<\/[\w.-]+:${key}\s*>`))?.[1]?.trim();
  };
  if (text("Version") !== "1.0" || !/^false$/i.test(text("BaseRenditionIsHDR") ?? "False")) {
    throw new Error("Expected XMP version 1.0 with an SDR base");
  }
  function values(key: string, fallback?: number) {
    const raw = text(key);
    if (raw === undefined && fallback !== undefined) return [fallback];
    if (!raw) throw new Error("Missing gain map " + key);
    const items = Array.from(raw.matchAll(/<[\w.-]+:li\s*>([^<>]+)<\/[\w.-]+:li>/g), match => match[1]!.trim());
    if (items.length && items.length !== 3) throw new Error("Expected three gain map values");
    return (items.length ? items : [raw]).map(item => {
      if (!item || !Number.isFinite(Number(item))) throw new Error("Invalid gain map " + key);
      return Number(item);
    });
  }
  const min = values("GainMapMin", 0), max = values("GainMapMax"), gamma = values("Gamma", 1);
  const sdr = values("OffsetSDR", 1 / 64), hdr = values("OffsetHDR", 1 / 64);
  const channels: Channel[] = [0, 1, 2].map(i => ({
    min: min[i] ?? min[0]!, max: max[i] ?? max[0]!, gamma: gamma[i] ?? gamma[0]!,
    sdrOffset: sdr[i] ?? sdr[0]!, hdrOffset: hdr[i] ?? hdr[0]!
  }));
  return { low: values("HDRCapacityMin", 0)[0]!, high: values("HDRCapacityMax")[0]!, channels };
}

/** Base pixels are scene-linear SDR RGBA. Display headroom is a ratio to SDR white. */
export function applyUltraHDRGainMap(base: Float32Array, width: number, height: number, map: UltraHDRGainMap, headroom: number) {
  const { width: w, height: h, data, metadata } = map;
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 || w > width || h > height || !(data instanceof Uint8Array)) {
    throw new Error("Invalid gain plane");
  }
  const stride = data.length / (w * h);
  if (![1, 3, 4].includes(stride)) throw new Error("Invalid gain plane length");
  const { low, high, channels } = typeof metadata === "string" ? xmp(metadata) : iso(metadata);
  if (!(headroom >= 1 && Number.isFinite(headroom) && low >= 0 && high > low)) throw new Error("Invalid display or gain map headroom");
  if (channels.some(c => c.gamma <= 0 || c.max < c.min || c.sdrOffset < 0 || c.hdrOffset < 0)) throw new Error("Invalid gain map channel");
  const weight = Math.min(1, Math.max(0, (Math.log2(headroom) - low) / (high - low)));
  const output = base.slice();
  if (!weight) return output;
  for (let y = 0; y < height; y++) {
    const v = Math.max(0, (y + 0.5) * h / height - 0.5);
    const y0 = Math.floor(v), y1 = Math.min(y0 + 1, h - 1), dy = v - y0;
    for (let x = 0; x < width; x++) {
      const u = Math.max(0, (x + 0.5) * w / width - 0.5);
      const x0 = Math.floor(u), x1 = Math.min(x0 + 1, w - 1), dx = u - x0;
      for (let c = 0; c < 3; c++) {
        const k = stride === 1 ? 0 : c;
        const p = channels[c] ?? channels[0]!;
        const top = data[(y0 * w + x0) * stride + k]! * (1 - dx) + data[(y0 * w + x1) * stride + k]! * dx;
        const bottom = data[(y1 * w + x0) * stride + k]! * (1 - dx) + data[(y1 * w + x1) * stride + k]! * dx;
        const sample = (top * (1 - dy) + bottom * dy) / 255;
        const gain = p.min + (p.max - p.min) * sample ** (1 / p.gamma);
        const i = (y * width + x) * 4 + c;
        output[i] = (base[i]! + p.sdrOffset) * 2 ** (weight * gain) - p.hdrOffset;
        if (!Number.isFinite(output[i])) throw new Error("Gain map produced non-finite radiance");
      }
    }
  }
  return output;
}

export interface ParsedUltraHDRContainer {
  readonly primaryJpeg: Uint8Array;
  readonly gainMapJpeg: Uint8Array;
  readonly metadata: string | Uint8Array;
  readonly metadataFormat: "xmp" | "iso-21496-1";
}

export interface DecodedUltraHDRResult {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
  readonly gainMapWidth: number;
  readonly gainMapHeight: number;
  readonly gainMapFormat: "xmp" | "iso-21496-1";
  readonly displayHeadroom: number;
}

const XMP_PREFIX = "http://ns.adobe.com/xap/1.0/\0";
const ISO_PREFIX = "urn:iso:std:iso:ts:21496:-1\0";
const MPF_PREFIX = "MPF\0";
const utf8Decoder = new TextDecoder("utf-8", { fatal: false });

function matchesAscii(bytes: Uint8Array, offset: number, literal: string): boolean {
  if (offset + literal.length > bytes.length) return false;
  for (let i = 0; i < literal.length; i++) {
    if (bytes[offset + i] !== literal.charCodeAt(i)) return false;
  }
  return true;
}

interface JpegMetadataScan {
  eoiEnd: number;
  xmpPackets: string[];
  isoPayloads: Uint8Array[];
  mpfEntries: Array<{ offset: number; size: number }>;
}

/** Walk markers of a single JPEG image starting at `startOffset` until EOI (`FF D9`). */
function scanJpegEnvelope(bytes: Uint8Array, startOffset: number): JpegMetadataScan {
  if (startOffset + 4 > bytes.length || bytes[startOffset] !== 0xff || bytes[startOffset + 1] !== 0xd8) {
    throw new Error("Invalid JPEG start-of-image marker");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const xmpPackets: string[] = [];
  const isoPayloads: Uint8Array[] = [];
  const mpfEntries: Array<{ offset: number; size: number }> = [];
  let pos = startOffset + 2;

  while (pos + 1 < bytes.length) {
    if (bytes[pos] !== 0xff) {
      throw new Error("Malformed JPEG marker alignment");
    }
    while (pos < bytes.length && bytes[pos] === 0xff) pos++;
    if (pos >= bytes.length) break;
    const marker = bytes[pos++]!;
    if (marker === 0xd9) {
      return { eoiEnd: pos, xmpPackets, isoPayloads, mpfEntries };
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (pos + 2 > bytes.length) throw new Error("Truncated JPEG segment header");
    const segLen = view.getUint16(pos, false);
    if (segLen < 2 || pos + segLen > bytes.length) throw new Error("Truncated JPEG segment payload");
    const payloadStart = pos + 2;
    const payloadEnd = pos + segLen;

    if (marker === 0xe1 && matchesAscii(bytes, payloadStart, XMP_PREFIX)) {
      const xml = utf8Decoder.decode(bytes.subarray(payloadStart + XMP_PREFIX.length, payloadEnd));
      xmpPackets.push(xml);
    } else if (marker === 0xe2) {
      if (matchesAscii(bytes, payloadStart, ISO_PREFIX)) {
        isoPayloads.push(bytes.subarray(payloadStart + ISO_PREFIX.length, payloadEnd));
      } else if (matchesAscii(bytes, payloadStart, MPF_PREFIX)) {
        const tiffStart = payloadStart + 4;
        if (tiffStart + 8 <= payloadEnd) {
          const little = bytes[tiffStart] === 0x49 && bytes[tiffStart + 1] === 0x49;
          const big = bytes[tiffStart] === 0x4d && bytes[tiffStart + 1] === 0x4d;
          if (little || big) {
            const magic = view.getUint16(tiffStart + 2, little);
            const ifdRel = view.getUint32(tiffStart + 4, little);
            const ifdOffset = tiffStart + ifdRel;
            if (magic === 42 && ifdOffset + 2 <= payloadEnd) {
              const count = view.getUint16(ifdOffset, little);
              for (let i = 0; i < count; i++) {
                const entryOff = ifdOffset + 2 + i * 12;
                if (entryOff + 12 > payloadEnd) break;
                const tag = view.getUint16(entryOff, little);
                const byteCount = view.getUint32(entryOff + 4, little);
                const valOffset = view.getUint32(entryOff + 8, little);
                if (tag === 0xb002 && byteCount >= 16) {
                  const tableStart = tiffStart + valOffset;
                  const numImages = Math.floor(byteCount / 16);
                  for (let idx = 0; idx < numImages; idx++) {
                    const row = tableStart + idx * 16;
                    if (row + 16 > payloadEnd) break;
                    const size = view.getUint32(row + 4, little);
                    const relImgOffset = view.getUint32(row + 8, little);
                    const absOffset = idx === 0 && relImgOffset === 0 ? startOffset : tiffStart + relImgOffset;
                    mpfEntries.push({ offset: absOffset, size });
                  }
                }
              }
            }
          }
        }
      }
    }

    pos = payloadEnd;
    if (marker === 0xda) {
      // Skip entropy-coded scan data until next non-stuffed, non-RST marker.
      while (pos + 1 < bytes.length) {
        if (bytes[pos] === 0xff) {
          let next = bytes[pos + 1]!;
          if (next === 0x00) { pos += 2; continue; }
          while (pos + 1 < bytes.length && bytes[pos + 1] === 0xff) pos++;
          next = bytes[pos + 1]!;
          if (next >= 0xd0 && next <= 0xd7) { pos += 2; continue; }
          break;
        }
        pos++;
      }
    }
  }
  throw new Error("Missing JPEG end-of-image marker");
}

/** Parse an UltraHDR (MPF / XMP GContainer / ISO 21496-1) multi-picture JPEG container. */
export function parseUltraHDRContainer(bytes: Uint8Array): ParsedUltraHDRContainer {
  const primary = scanJpegEnvelope(bytes, 0);
  const primaryJpeg = bytes.subarray(0, primary.eoiEnd);

  // Locate secondary gain-map JPEG: prefer MPF APP2 directory, then XMP GContainer Item:Length, then post-EOI SOI scan.
  let gainStart = -1;
  let gainEnd = -1;
  if (primary.mpfEntries.length >= 2) {
    for (let i = 1; i < primary.mpfEntries.length; i++) {
      const entry = primary.mpfEntries[i]!;
      if (entry.size >= 4 && entry.offset >= primary.eoiEnd && entry.offset + entry.size <= bytes.length &&
          bytes[entry.offset] === 0xff && bytes[entry.offset + 1] === 0xd8) {
        gainStart = entry.offset;
        gainEnd = entry.offset + entry.size;
        break;
      }
    }
  }
  if (gainStart < 0) {
    for (const xml of primary.xmpPackets) {
      const itemMatch = xml.match(/Item:Semantic\s*=\s*["']GainMap["'][^>]*Item:Length\s*=\s*["'](\d+)["']|Item:Length\s*=\s*["'](\d+)["'][^>]*Item:Semantic\s*=\s*["']GainMap["']/i);
      const lenStr = itemMatch?.[1] ?? itemMatch?.[2];
      if (lenStr) {
        const len = Number(lenStr);
        const cand = bytes.length - len;
        if (cand >= primary.eoiEnd && cand + 4 <= bytes.length && bytes[cand] === 0xff && bytes[cand + 1] === 0xd8) {
          gainStart = cand;
          gainEnd = bytes.length;
          break;
        }
      }
    }
  }
  if (gainStart < 0) {
    for (let i = primary.eoiEnd; i + 3 < bytes.length; i++) {
      if (bytes[i] === 0xff && bytes[i + 1] === 0xd8) {
        gainStart = i;
        break;
      }
    }
  }
  if (gainStart < 0) {
    throw new Error("UltraHDR container does not contain a secondary gain-map JPEG image");
  }
  const secondary = scanJpegEnvelope(bytes, gainStart);
  const gainMapJpeg = bytes.subarray(gainStart, gainEnd > gainStart ? Math.min(gainEnd, secondary.eoiEnd) : secondary.eoiEnd);

  // Extract ISO 21496-1 or Adobe hdrgm XMP metadata (prefer secondary gain-map image per spec).
  const isoCandidate =
    secondary.isoPayloads.find((p) => p.length >= 21) ??
    primary.isoPayloads.find((p) => p.length >= 21);
  const xmpCandidate =
    secondary.xmpPackets.find((p) => p.includes("http://ns.adobe.com/hdr-gain-map/1.0/")) ??
    primary.xmpPackets.find((p) => p.includes("http://ns.adobe.com/hdr-gain-map/1.0/"));

  if (isoCandidate) {
    return { primaryJpeg, gainMapJpeg, metadata: isoCandidate, metadataFormat: "iso-21496-1" };
  }
  if (xmpCandidate) {
    return { primaryJpeg, gainMapJpeg, metadata: xmpCandidate, metadataFormat: "xmp" };
  }
  throw new Error("UltraHDR container is missing hdrgm XMP or ISO 21496-1 gain-map metadata");
}

// --- Built-in pure-TS baseline DCT JPEG (SOF0) decoder for headless/Node & fallback use (0 B WASM) ---

const JPEG_ZIGZAG = new Uint8Array([
  0, 1, 8, 16, 9, 2, 3, 10,
  17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34,
  27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36,
  29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46,
  53, 60, 61, 54, 47, 55, 62, 63,
]);

const IDCT_COS = new Float64Array(64);
for (let u = 0; u < 8; u++) {
  const alpha = u === 0 ? 1 / Math.SQRT2 : 1;
  for (let x = 0; x < 8; x++) {
    IDCT_COS[u * 8 + x] = 0.5 * alpha * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  }
}

interface HuffmanTable {
  minCode: Int32Array;
  maxCode: Int32Array;
  valPtr: Int32Array;
  values: Uint8Array;
}

function buildHuffmanTable(counts: Uint8Array, values: Uint8Array): HuffmanTable {
  const minCode = new Int32Array(17);
  const maxCode = new Int32Array(17).fill(-1);
  const valPtr = new Int32Array(17);
  let code = 0;
  let ptr = 0;
  for (let len = 1; len <= 16; len++) {
    const count = counts[len - 1]!;
    if (count > 0) {
      valPtr[len] = ptr;
      minCode[len] = code;
      code += count;
      maxCode[len] = code - 1;
      ptr += count;
    }
    code <<= 1;
  }
  return { minCode, maxCode, valPtr, values };
}

function idct8x8(block: Float64Array, temp: Float64Array, out: Uint8Array): void {
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      let sum = 0;
      for (let u = 0; u < 8; u++) sum += block[y * 8 + u]! * IDCT_COS[u * 8 + x]!;
      temp[y * 8 + x] = sum;
    }
  }
  for (let x = 0; x < 8; x++) {
    for (let y = 0; y < 8; y++) {
      let sum = 0;
      for (let v = 0; v < 8; v++) sum += temp[v * 8 + x]! * IDCT_COS[v * 8 + y]!;
      const val = Math.round(sum + 128);
      out[y * 8 + x] = val < 0 ? 0 : val > 255 ? 255 : val;
    }
  }
}

interface DecodedJpegImage {
  width: number;
  height: number;
  components: number;
  rgba: Uint8Array;
}

/** Decode baseline sequential DCT JPEG (SOF0, 8-bit, 1 or 3 components) in pure TypeScript. */
export function decodeBaselineJpeg(bytes: Uint8Array, maxPixels: number, maxDecodedBytes: number): DecodedJpegImage {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new Error("Invalid JPEG header");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const quantTables: Array<Uint16Array | undefined> = [undefined, undefined, undefined, undefined];
  const dcTables: Array<HuffmanTable | undefined> = [undefined, undefined, undefined, undefined];
  const acTables: Array<HuffmanTable | undefined> = [undefined, undefined, undefined, undefined];
  let width = 0, height = 0, restartInterval = 0;
  interface Comp { id: number; h: number; v: number; qId: number; dcId: number; acId: number; dcPred: number }
  const comps: Comp[] = [];
  let pos = 2;

  while (pos + 1 < bytes.length) {
    if (bytes[pos] !== 0xff) throw new Error("Invalid JPEG marker stream");
    while (pos < bytes.length && bytes[pos] === 0xff) pos++;
    if (pos >= bytes.length) break;
    const marker = bytes[pos++]!;
    if (marker === 0xd9) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue;
    if (pos + 2 > bytes.length) throw new Error("Truncated JPEG marker segment");
    const segLen = view.getUint16(pos, false);
    if (segLen < 2 || pos + segLen > bytes.length) throw new Error("Truncated JPEG marker payload");
    const end = pos + segLen;
    pos += 2;

    if (marker === 0xdb) {
      // DQT
      while (pos < end) {
        const info = bytes[pos++]!;
        const precision = info >> 4;
        const tableId = info & 0x0f;
        if (tableId > 3 || (precision !== 0 && precision !== 1)) throw new Error("Invalid JPEG DQT table");
        const qt = new Uint16Array(64);
        for (let i = 0; i < 64; i++) {
          qt[i] = precision === 0 ? bytes[pos++]! : (pos += 2, view.getUint16(pos - 2, false));
        }
        quantTables[tableId] = qt;
      }
    } else if (marker === 0xc0) {
      // SOF0 Baseline DCT
      const precision = bytes[pos++]!;
      if (precision !== 8) throw new Error("Unsupported JPEG bit precision");
      height = view.getUint16(pos, false); pos += 2;
      width = view.getUint16(pos, false); pos += 2;
      const numComps = bytes[pos++]!;
      if (width < 1 || height < 1 || width * height > maxPixels) throw new Error("JPEG image exceeds pixel limit");
      if (width * height * 4 > maxDecodedBytes) throw new Error("JPEG image exceeds decoded byte limit");
      if (numComps !== 1 && numComps !== 3) throw new Error("Unsupported JPEG component count");
      comps.length = 0;
      for (let i = 0; i < numComps; i++) {
        const id = bytes[pos++]!;
        const hv = bytes[pos++]!;
        const qId = bytes[pos++]!;
        const h = hv >> 4, v = hv & 0x0f;
        if (h < 1 || h > 4 || v < 1 || v > 4 || qId > 3) throw new Error("Invalid JPEG SOF component");
        comps.push({ id, h, v, qId, dcId: 0, acId: 0, dcPred: 0 });
      }
    } else if (marker === 0xc2) {
      throw new Error("Progressive JPEG requires browser ImageBitmap decoder");
    } else if (marker === 0xc4) {
      // DHT
      while (pos < end) {
        const info = bytes[pos++]!;
        const cls = info >> 4;
        const tableId = info & 0x0f;
        if (cls > 1 || tableId > 3) throw new Error("Invalid JPEG DHT header");
        const counts = bytes.subarray(pos, pos + 16);
        pos += 16;
        let total = 0;
        for (let i = 0; i < 16; i++) total += counts[i]!;
        if (pos + total > end) throw new Error("Truncated JPEG DHT symbols");
        const vals = bytes.subarray(pos, pos + total);
        pos += total;
        const table = buildHuffmanTable(counts, vals);
        if (cls === 0) dcTables[tableId] = table;
        else acTables[tableId] = table;
      }
    } else if (marker === 0xdd) {
      restartInterval = view.getUint16(pos, false);
      pos = end;
    } else if (marker === 0xda) {
      // SOS
      if (!width || !height || !comps.length) throw new Error("JPEG SOS before SOF0");
      const scanComps = bytes[pos++]!;
      const ordered: Comp[] = [];
      for (let i = 0; i < scanComps; i++) {
        const compId = bytes[pos++]!;
        const sel = bytes[pos++]!;
        const comp = comps.find((c) => c.id === compId);
        if (!comp) throw new Error("Unknown JPEG SOS component");
        comp.dcId = sel >> 4;
        comp.acId = sel & 0x0f;
        ordered.push(comp);
      }
      pos = end;

      let bitBuf = 0;
      let bitCount = 0;
      const nextByte = (): number => {
        if (pos >= bytes.length) return 0;
        const b = bytes[pos++]!;
        if (b === 0xff) {
          while (pos < bytes.length && bytes[pos] === 0xff) pos++;
          if (pos >= bytes.length) return 0;
          const next = bytes[pos++]!;
          if (next === 0x00) return 0xff;
          // Hit a marker (e.g. EOI/RST): rewind so caller can observe it and pad with zeros.
          pos -= 2;
          return 0;
        }
        return b;
      };
      const readBits = (n: number): number => {
        while (bitCount < n) {
          bitBuf = (bitBuf << 8) | nextByte();
          bitCount += 8;
        }
        bitCount -= n;
        return (bitBuf >>> bitCount) & ((1 << n) - 1);
      };
      const decodeHuff = (table: HuffmanTable): number => {
        let code = 0;
        for (let len = 1; len <= 16; len++) {
          code = (code << 1) | readBits(1);
          if (table.maxCode[len]! >= 0 && code <= table.maxCode[len]!) {
            return table.values[table.valPtr[len]! + (code - table.minCode[len]!)]!;
          }
        }
        throw new Error("Invalid JPEG Huffman code");
      };
      const extend = (v: number, bits: number): number =>
        bits === 0 ? 0 : v < (1 << (bits - 1)) ? v - ((1 << bits) - 1) : v;

      const maxH = Math.max(...comps.map((c) => c.h));
      const maxV = Math.max(...comps.map((c) => c.v));
      const mcuW = maxH * 8;
      const mcuH = maxV * 8;
      const mcusX = Math.ceil(width / mcuW);
      const mcusY = Math.ceil(height / mcuH);

      const rgba = new Uint8Array(width * height * 4);
      const dctBlock = new Float64Array(64);
      const idctTemp = new Float64Array(64);
      const blockPixels = new Uint8Array(64);
      const mcuPlanes = comps.map((c) => new Uint8Array(c.h * 8 * c.v * 8));
      let mcuCounter = 0;

      for (let my = 0; my < mcusY; my++) {
        for (let mx = 0; mx < mcusX; mx++) {
          if (restartInterval > 0 && mcuCounter > 0 && mcuCounter % restartInterval === 0) {
            bitBuf = 0;
            bitCount = 0;
            for (const c of ordered) c.dcPred = 0;
            if (pos + 1 < bytes.length && bytes[pos] === 0xff && bytes[pos + 1]! >= 0xd0 && bytes[pos + 1]! <= 0xd7) {
              pos += 2;
            }
          }
          mcuCounter++;

          for (const comp of ordered) {
            const cIdx = comps.indexOf(comp);
            const plane = mcuPlanes[cIdx]!;
            const qt = quantTables[comp.qId];
            const dcT = dcTables[comp.dcId];
            const acT = acTables[comp.acId];
            if (!qt || !dcT || !acT) throw new Error("Missing JPEG quantization or Huffman table");

            const planeW = comp.h * 8;
            for (let by = 0; by < comp.v; by++) {
              for (let bx = 0; bx < comp.h; bx++) {
                dctBlock.fill(0);
                const dcLen = decodeHuff(dcT);
                const dcDiff = extend(readBits(dcLen), dcLen);
                comp.dcPred += dcDiff;
                dctBlock[0] = comp.dcPred * qt[0]!;

                for (let k = 1; k < 64; ) {
                  const rs = decodeHuff(acT);
                  if (rs === 0x00) break; // EOB
                  if (rs === 0xf0) { k += 16; continue; } // ZRL
                  const run = rs >> 4;
                  const size = rs & 0x0f;
                  k += run;
                  if (k >= 64) break;
                  const val = extend(readBits(size), size);
                  dctBlock[JPEG_ZIGZAG[k]!] = val * qt[k]!;
                  k++;
                }

                idct8x8(dctBlock, idctTemp, blockPixels);
                for (let ry = 0; ry < 8; ry++) {
                  const dstOff = (by * 8 + ry) * planeW + bx * 8;
                  plane.set(blockPixels.subarray(ry * 8, ry * 8 + 8), dstOff);
                }
              }
            }
          }

          // Write MCU pixels to RGBA output
          const baseX = mx * mcuW;
          const baseY = my * mcuH;
          const limY = Math.min(mcuH, height - baseY);
          const limX = Math.min(mcuW, width - baseX);
          if (comps.length === 1) {
            const p0 = mcuPlanes[0]!;
            const w0 = comps[0]!.h * 8;
            for (let py = 0; py < limY; py++) {
              const dstRow = (baseY + py) * width + baseX;
              const sy = Math.floor((py * comps[0]!.v) / maxV) * w0;
              for (let px = 0; px < limX; px++) {
                const yVal = p0[sy + Math.floor((px * comps[0]!.h) / maxH)]!;
                const outIdx = (dstRow + px) * 4;
                rgba[outIdx] = yVal;
                rgba[outIdx + 1] = yVal;
                rgba[outIdx + 2] = yVal;
                rgba[outIdx + 3] = 255;
              }
            }
          } else {
            const c0 = comps[0]!, c1 = comps[1]!, c2 = comps[2]!;
            const p0 = mcuPlanes[0]!, p1 = mcuPlanes[1]!, p2 = mcuPlanes[2]!;
            const w0 = c0.h * 8, w1 = c1.h * 8, w2 = c2.h * 8;
            for (let py = 0; py < limY; py++) {
              const dstRow = (baseY + py) * width + baseX;
              const sy0 = Math.floor((py * c0.v) / maxV) * w0;
              const sy1 = Math.floor((py * c1.v) / maxV) * w1;
              const sy2 = Math.floor((py * c2.v) / maxV) * w2;
              for (let px = 0; px < limX; px++) {
                const Y = p0[sy0 + Math.floor((px * c0.h) / maxH)]!;
                const Cb = p1[sy1 + Math.floor((px * c1.h) / maxH)]! - 128;
                const Cr = p2[sy2 + Math.floor((px * c2.h) / maxH)]! - 128;
                const r = Math.round(Y + 1.402 * Cr);
                const g = Math.round(Y - 0.344136 * Cb - 0.714136 * Cr);
                const b = Math.round(Y + 1.772 * Cb);
                const outIdx = (dstRow + px) * 4;
                rgba[outIdx] = r < 0 ? 0 : r > 255 ? 255 : r;
                rgba[outIdx + 1] = g < 0 ? 0 : g > 255 ? 255 : g;
                rgba[outIdx + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
                rgba[outIdx + 3] = 255;
              }
            }
          }
        }
      }

      return { width, height, components: comps.length, rgba };
    } else {
      pos = end;
    }
  }
  throw new Error("JPEG image missing SOS scan data");
}

async function decodeJpegPlane(bytes: Uint8Array, maxPixels: number, maxDecodedBytes: number): Promise<DecodedJpegImage> {
  if (typeof createImageBitmap === "function" && typeof OffscreenCanvas === "function") {
    try {
      const bitmap = await createImageBitmap(new Blob([bytes.slice()], { type: "image/jpeg" }), {
        colorSpaceConversion: "none",
        premultiplyAlpha: "none",
      });
      try {
        const { width, height } = bitmap;
        if (width < 1 || height < 1 || width * height > maxPixels) throw new Error("JPEG image exceeds pixel limit");
        if (width * height * 4 > maxDecodedBytes) throw new Error("JPEG image exceeds decoded byte limit");
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0);
          const img = ctx.getImageData(0, 0, width, height);
          return { width, height, components: 4, rgba: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) };
        }
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall through to pure-TS baseline JPEG decoder below.
    }
  }
  return decodeBaselineJpeg(bytes, maxPixels, maxDecodedBytes);
}

function srgbByteToLinear(byte: number): number {
  const s = byte / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

/**
 * Built-in UltraHDR MPF/JPEG decoder: parses the primary SDR JPEG + secondary gain-map JPEG
 * and hdrgm XMP / ISO 21496-1 metadata, decodes both planes, converts SDR to scene-linear
 * RGBA floats, and applies the gain map at `displayHeadroom` (default 4.0).
 */
export async function decodeUltraHDR(
  bytes: Uint8Array,
  options: { maxPixels: number; maxDecodedBytes: number; displayHeadroom?: number; signal?: AbortSignal },
): Promise<DecodedUltraHDRResult> {
  options.signal?.throwIfAborted();
  const container = parseUltraHDRContainer(bytes);
  const headroom = options.displayHeadroom ?? 4;
  if (!(headroom >= 1 && Number.isFinite(headroom))) {
    throw new Error("Invalid display or gain map headroom");
  }
  const primary = await decodeJpegPlane(container.primaryJpeg, options.maxPixels, options.maxDecodedBytes);
  options.signal?.throwIfAborted();
  const gain = await decodeJpegPlane(container.gainMapJpeg, options.maxPixels, options.maxDecodedBytes);
  options.signal?.throwIfAborted();

  const floatBytes = primary.width * primary.height * 16;
  const gainBytes = gain.components === 1 ? gain.width * gain.height : gain.width * gain.height * 4;
  if (floatBytes + gainBytes > options.maxDecodedBytes) {
    throw new Error("UltraHDR decoded planes exceed decoded-byte limit");
  }

  const baseLinear = new Float32Array(primary.width * primary.height * 4);
  for (let i = 0; i < baseLinear.length; i += 4) {
    baseLinear[i] = srgbByteToLinear(primary.rgba[i]!);
    baseLinear[i + 1] = srgbByteToLinear(primary.rgba[i + 1]!);
    baseLinear[i + 2] = srgbByteToLinear(primary.rgba[i + 2]!);
    baseLinear[i + 3] = primary.rgba[i + 3]! / 255;
  }

  let gainData: Uint8Array;
  if (gain.components === 1) {
    gainData = new Uint8Array(gain.width * gain.height);
    for (let i = 0; i < gainData.length; i++) gainData[i] = gain.rgba[i * 4]!;
  } else {
    gainData = gain.rgba;
  }

  const hdr = applyUltraHDRGainMap(
    baseLinear,
    primary.width,
    primary.height,
    { width: gain.width, height: gain.height, data: gainData, metadata: container.metadata },
    headroom,
  );
  return {
    width: primary.width,
    height: primary.height,
    data: hdr,
    gainMapWidth: gain.width,
    gainMapHeight: gain.height,
    gainMapFormat: container.metadataFormat,
    displayHeadroom: headroom,
  };
}
