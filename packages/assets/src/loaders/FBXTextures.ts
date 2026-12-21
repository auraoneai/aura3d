/**
 * Pixel work for the FBX importer: decode the image formats FBX files reference (PNG, JPEG, BMP, GIF, TGA,
 * TIFF, DDS, PSD), composite layered textures with the FBX blend modes, and build the packed glTF maps
 * (metallic-roughness, occlusion, base colour with opacity, normal from a bump height map). Everything here
 * runs on the CPU in plain TypeScript and returns 8-bit RGBA that is written back as PNG.
 *
 * DDS (through the shared native image decoders) and the baseline JPEG decoder are imported on first use.
 */

/** Straight-alpha 8-bit RGBA pixels, rows top to bottom. */
export interface RGBAImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface FBXTextureLimits {
  /** Largest width or height. */
  readonly maxDimension: number;
  /** Largest decoded pixel count of one image. */
  readonly maxPixels: number;
}

const fail = (reason: string): never => { throw new Error(`FBX_INVALID_TEXTURE: ${reason}`); };

function checkSize(width: number, height: number, limits: FBXTextureLimits): void {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) fail("invalid image dimensions");
  if (width > limits.maxDimension || height > limits.maxDimension || width * height > limits.maxPixels) {
    throw new Error("FBX_LIMIT_TEXTURE_DIMENSION: invalid or oversized texture dimensions");
  }
}

async function inflate(data: Uint8Array, maxBytes: number): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") throw new Error("FBX_UNSUPPORTED_DEFLATE: DecompressionStream is unavailable");
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const chunks: Uint8Array[] = []; let total = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.length;
    if (total > maxBytes) { await reader.cancel(); fail("decompressed image data exceeds its declared size"); }
    chunks.push(part.value);
  }
  const out = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === "undefined") throw new Error("FBX_UNSUPPORTED_DEFLATE: CompressionStream is unavailable");
  return new Uint8Array(await new Response(new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff; for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0;
}

/** Encode RGBA as an 8-bit RGBA PNG (or RGB when every pixel is opaque). */
export async function encodePNG(image: RGBAImage): Promise<Uint8Array> {
  const { width, height, data } = image;
  let opaque = true; for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) { opaque = false; break; }
  const channels = opaque ? 3 : 4, row = width * channels + 1;
  const raw = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < channels; c++) raw[y * row + 1 + x * channels + c] = data[(y * width + x) * 4 + c]!;
  const idat = await deflate(raw);
  const chunks: Uint8Array[] = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10])];
  const chunk = (type: string, body: Uint8Array) => {
    const out = new Uint8Array(12 + body.length), view = new DataView(out.buffer);
    view.setUint32(0, body.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8); view.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length))); chunks.push(out);
  };
  const ihdr = new Uint8Array(13), hv = new DataView(ihdr.buffer);
  hv.setUint32(0, width); hv.setUint32(4, height); ihdr[8] = 8; ihdr[9] = opaque ? 2 : 6;
  chunk("IHDR", ihdr); chunk("IDAT", idat); chunk("IEND", new Uint8Array(0));
  const total = chunks.reduce((n, c) => n + c.length, 0), out = new Uint8Array(total); let offset = 0;
  for (const c of chunks) { out.set(c, offset); offset += c.length; }
  return out;
}

// ---------------------------------------------------------------- PNG

async function decodePNG(bytes: Uint8Array, limits: FBXTextureLimits): Promise<RGBAImage> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8, width = 0, height = 0, depth = 0, type = 0, interlace = 0;
  let palette: Uint8Array | undefined, trns: Uint8Array | undefined;
  const idat: Uint8Array[] = [];
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset), kind = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (offset + 12 + length > bytes.length) fail("truncated PNG chunk");
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (kind === "IHDR") { width = view.getUint32(offset + 8); height = view.getUint32(offset + 12); depth = body[8]!; type = body[9]!; interlace = body[12]!; }
    else if (kind === "PLTE") palette = body;
    else if (kind === "tRNS") trns = body;
    else if (kind === "IDAT") idat.push(body);
    else if (kind === "IEND") break;
    offset += 12 + length;
  }
  checkSize(width, height, limits);
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[type];
  if (!channels || ![1, 2, 4, 8, 16].includes(depth)) fail("unsupported PNG colour type or bit depth");
  const bitsPerPixel = channels! * depth, bpp = Math.max(1, bitsPerPixel >> 3);
  const passes = interlace ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  let expected = 0;
  const geometry = passes.map(([x0, y0, dx, dy]) => {
    const w = Math.ceil((width - x0!) / dx!), h = Math.ceil((height - y0!) / dy!);
    const stride = Math.ceil((w * bitsPerPixel) / 8);
    const size = w > 0 && h > 0 ? (stride + 1) * h : 0; expected += size;
    return { x0: x0!, y0: y0!, dx: dx!, dy: dy!, w, h, stride, size };
  });
  const compressed = new Uint8Array(idat.reduce((n, c) => n + c.length, 0)); let at = 0;
  for (const c of idat) { compressed.set(c, at); at += c.length; }
  const raw = await inflate(compressed, expected);
  if (raw.length !== expected) fail("PNG image data length mismatch");
  const out = new Uint8Array(width * height * 4);
  const maxValue = (1 << Math.min(depth, 8)) - 1;
  let cursor = 0;
  for (const pass of geometry) {
    if (!pass.size) continue;
    let previous = new Uint8Array(pass.stride);
    for (let y = 0; y < pass.h; y++) {
      const filter = raw[cursor]!; const line = raw.slice(cursor + 1, cursor + 1 + pass.stride); cursor += pass.stride + 1;
      for (let i = 0; i < line.length; i++) {
        const a = i >= bpp ? line[i - bpp]! : 0, b = previous[i]!, c = i >= bpp ? previous[i - bpp]! : 0;
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const predictor = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : fail("invalid PNG filter");
        line[i] = (line[i]! + predictor) & 255;
      }
      previous = line;
      for (let x = 0; x < pass.w; x++) {
        const sample = (channel: number): number => {
          if (depth === 16) { const i = (x * channels! + channel) * 2; return line[i]!; }
          if (depth === 8) return line[x * channels! + channel]!;
          const bit = (x * channels! + channel) * depth, byte = line[bit >> 3]!, shift = 8 - depth - (bit & 7);
          return (byte >> shift) & maxValue;
        };
        const raw16 = (channel: number): number => depth === 16 ? (line[(x * channels! + channel) * 2]! << 8) | line[(x * channels! + channel) * 2 + 1]! : sample(channel);
        const scale = (v: number) => depth >= 8 ? v : Math.round((v * 255) / maxValue);
        let r: number, g: number, bl: number, al = 255;
        if (type === 3) {
          const index = sample(0); if (!palette || index * 3 + 2 >= palette.length) fail("PNG palette index out of range");
          r = palette![index * 3]!; g = palette![index * 3 + 1]!; bl = palette![index * 3 + 2]!; al = trns && index < trns.length ? trns[index]! : 255;
        } else if (type === 0 || type === 4) {
          r = g = bl = scale(sample(0)); if (type === 4) al = sample(1);
          if (type === 0 && trns && trns.length >= 2 && raw16(0) === ((trns[0]! << 8) | trns[1]!)) al = 0;
        } else {
          r = sample(0); g = sample(1); bl = sample(2); if (type === 6) al = sample(3);
          if (type === 2 && trns && trns.length >= 6 && raw16(0) === ((trns[0]! << 8) | trns[1]!) && raw16(1) === ((trns[2]! << 8) | trns[3]!) && raw16(2) === ((trns[4]! << 8) | trns[5]!)) al = 0;
        }
        const o = ((pass.y0 + y * pass.dy) * width + pass.x0 + x * pass.dx) * 4;
        out[o] = r; out[o + 1] = g; out[o + 2] = bl; out[o + 3] = al;
      }
    }
  }
  return { width, height, data: out };
}

// ---------------------------------------------------------------- BMP

function decodeBMP(bytes: Uint8Array, limits: FBXTextureLimits): RGBAImage {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 54) fail("truncated BMP header");
  const dataOffset = view.getUint32(10, true), headerSize = view.getUint32(14, true);
  const width = view.getInt32(18, true), rawHeight = view.getInt32(22, true), bits = view.getUint16(28, true);
  const compression = headerSize >= 40 ? view.getUint32(30, true) : 0;
  const height = Math.abs(rawHeight), topDown = rawHeight < 0;
  checkSize(width, height, limits);
  const masks = [0x00ff0000, 0x0000ff00, 0x000000ff, bits === 32 ? 0xff000000 : 0];
  if (compression === 3 || compression === 6) {
    const at = headerSize >= 52 ? 54 : 14 + headerSize;
    for (let i = 0; i < (compression === 6 || headerSize >= 56 ? 4 : 3); i++) masks[i] = view.getUint32((headerSize >= 52 ? 54 : at) + i * 4, true);
  } else if (compression !== 0 && compression !== 1 && compression !== 2) fail(`unsupported BMP compression ${compression}`);
  const colors = view.getUint32(46, true) || (bits <= 8 ? 1 << bits : 0);
  const paletteAt = 14 + headerSize;
  const palette = (i: number): [number, number, number] => {
    if (i >= colors || paletteAt + i * 4 + 2 >= bytes.length) fail("BMP palette index out of range");
    return [bytes[paletteAt + i * 4 + 2]!, bytes[paletteAt + i * 4 + 1]!, bytes[paletteAt + i * 4]!];
  };
  const out = new Uint8Array(width * height * 4);
  const put = (x: number, y: number, r: number, g: number, b: number, a = 255) => {
    const row = topDown ? y : height - 1 - y, o = (row * width + x) * 4; out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
  };
  if (compression === 1 || compression === 2) {
    // RLE8 / RLE4, bottom-up.
    let p = dataOffset, x = 0, y = 0;
    const nib = compression === 2;
    while (p + 1 < bytes.length && y < height) {
      const count = bytes[p++]!, value = bytes[p++]!;
      if (count) {
        for (let i = 0; i < count && x < width; i++, x++) { const idx = nib ? (i & 1 ? value & 15 : value >> 4) : value; put(x, y, ...palette(idx)); }
      } else if (value === 0) { x = 0; y++; }
      else if (value === 1) break;
      else if (value === 2) { x += bytes[p++]!; y += bytes[p++]!; }
      else {
        const n = value;
        for (let i = 0; i < n && x < width; i++, x++) { const b = bytes[p + (nib ? i >> 1 : i)]!; const idx = nib ? (i & 1 ? b & 15 : b >> 4) : b; put(x, y, ...palette(idx)); }
        const used = nib ? (n + 1) >> 1 : n; p += used + (used & 1);
      }
    }
    return { width, height, data: out };
  }
  if (![1, 4, 8, 16, 24, 32].includes(bits)) fail(`unsupported BMP bit depth ${bits}`);
  const stride = Math.ceil((width * bits) / 32) * 4;
  if (dataOffset + stride * height > bytes.length) fail("truncated BMP pixel data");
  const field = (value: number, mask: number): number => {
    if (!mask) return 255;
    let shift = 0; while (!((mask >>> shift) & 1)) shift++;
    const max = mask >>> shift; return Math.round((((value & mask) >>> shift) * 255) / max);
  };
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    const row = dataOffset + y * stride;
    for (let x = 0; x < width; x++) {
      if (bits <= 8) {
        const bit = x * bits, idx = (bytes[row + (bit >> 3)]! >> (8 - bits - (bit & 7))) & ((1 << bits) - 1);
        put(x, y, ...palette(idx));
      } else if (bits === 24) put(x, y, bytes[row + x * 3 + 2]!, bytes[row + x * 3 + 1]!, bytes[row + x * 3]!);
      else {
        const v = bits === 16 ? view.getUint16(row + x * 2, true) : view.getUint32(row + x * 4, true);
        const m = bits === 16 && compression === 0 ? [0x7c00, 0x03e0, 0x001f, 0] : masks;
        const a = m[3] ? field(v, m[3]) : 255; if (m[3] && a) anyAlpha = true;
        put(x, y, field(v, m[0]!), field(v, m[1]!), field(v, m[2]!), a);
      }
    }
  }
  // Many writers leave a 32-bit BMP's alpha byte at zero; treat an all-zero alpha channel as opaque.
  if (bits === 32 && masks[3] && !anyAlpha) for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return { width, height, data: out };
}

// ---------------------------------------------------------------- GIF (first frame)

function decodeGIF(bytes: Uint8Array, limits: FBXTextureLimits): RGBAImage {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint16(6, true), height = view.getUint16(8, true); checkSize(width, height, limits);
  let p = 13; const flags = bytes[10]!;
  let globalTable: Uint8Array | undefined;
  if (flags & 0x80) { const size = 3 * (1 << ((flags & 7) + 1)); globalTable = bytes.subarray(p, p + size); p += size; }
  let transparent = -1;
  const out = new Uint8Array(width * height * 4);
  while (p < bytes.length) {
    const block = bytes[p++]!;
    if (block === 0x21) {
      const label = bytes[p++]!;
      if (label === 0xf9 && bytes[p] === 4) { if (bytes[p + 1]! & 1) transparent = bytes[p + 4]!; }
      while (p < bytes.length && bytes[p]) p += bytes[p]! + 1;
      p++;
    } else if (block === 0x2c) {
      const left = view.getUint16(p, true), top = view.getUint16(p + 2, true), w = view.getUint16(p + 4, true), h = view.getUint16(p + 6, true), f = bytes[p + 8]!; p += 9;
      let table = globalTable;
      if (f & 0x80) { const size = 3 * (1 << ((f & 7) + 1)); table = bytes.subarray(p, p + size); p += size; }
      if (!table) fail("GIF has no colour table");
      const minCode = bytes[p++]!; if (minCode < 2 || minCode > 8) fail("invalid GIF LZW code size");
      const data: number[] = [];
      while (p < bytes.length && bytes[p]) { const n = bytes[p++]!; for (let i = 0; i < n; i++) data.push(bytes[p + i]!); p += n; }
      p++;
      // LZW decode
      const clear = 1 << minCode, end = clear + 1;
      let size = minCode + 1, next = end + 1, prev = -1, bitPos = 0;
      const prefix = new Int32Array(4096), suffix = new Uint8Array(4096), lengths = new Uint16Array(4096);
      for (let i = 0; i < clear; i++) { prefix[i] = -1; suffix[i] = i; lengths[i] = 1; }
      const indices = new Uint8Array(w * h); let written = 0;
      const emit = (code: number) => {
        const len = lengths[code]!; let c = code;
        for (let i = len - 1; i >= 0; i--) { if (written + i < indices.length) indices[written + i] = suffix[c]!; c = prefix[c]!; }
        written += len;
      };
      const first = (code: number) => { let c = code; while (prefix[c]! >= 0) c = prefix[c]!; return suffix[c]!; };
      while (written < indices.length && bitPos + size <= data.length * 8) {
        let code = 0; for (let i = 0; i < size; i++, bitPos++) code |= ((data[bitPos >> 3]! >> (bitPos & 7)) & 1) << i;
        if (code === clear) { size = minCode + 1; next = end + 1; prev = -1; continue; }
        if (code === end) break;
        if (prev < 0) { emit(code); prev = code; continue; }
        if (code < next) {
          emit(code);
          if (next < 4096) { prefix[next] = prev; suffix[next] = first(code); lengths[next] = lengths[prev]! + 1; next++; }
        } else if (code === next && next < 4096) {
          prefix[next] = prev; suffix[next] = first(prev); lengths[next] = lengths[prev]! + 1; next++; emit(code);
        } else fail("corrupt GIF LZW stream");
        if (next === 1 << size && size < 12) size++;
        prev = code;
      }
      const interlaced = (f & 0x40) !== 0;
      const rows: number[] = [];
      if (interlaced) for (const [start, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) for (let y = start!; y < h; y += step!) rows.push(y);
      else for (let y = 0; y < h; y++) rows.push(y);
      rows.forEach((row, r) => {
        for (let x = 0; x < w; x++) {
          const idx = indices[r * w + x]!, X = left + x, Y = top + row; if (X >= width || Y >= height) continue;
          const o = (Y * width + X) * 4;
          out[o] = table![idx * 3] ?? 0; out[o + 1] = table![idx * 3 + 1] ?? 0; out[o + 2] = table![idx * 3 + 2] ?? 0; out[o + 3] = idx === transparent ? 0 : 255;
        }
      });
      return { width, height, data: out };
    } else break;
  }
  return fail("GIF has no image frame");
}

// ---------------------------------------------------------------- PSD (merged composite)

function decodePSD(bytes: Uint8Array, limits: FBXTextureLimits): RGBAImage {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 26 || view.getUint16(4) !== 1) fail("only PSD version 1 is supported");
  const channels = view.getUint16(12), height = view.getUint32(14), width = view.getUint32(18), depth = view.getUint16(22), mode = view.getUint16(24);
  checkSize(width, height, limits);
  if (depth !== 8 && depth !== 16) fail(`unsupported PSD bit depth ${depth}`);
  if (mode !== 1 && mode !== 3) fail(`unsupported PSD colour mode ${mode}; grayscale and RGB are decoded`);
  let p = 26;
  for (let section = 0; section < 3; section++) { const length = view.getUint32(p); p += 4 + length; }
  const compression = view.getUint16(p); p += 2;
  const bytesPer = depth / 8, planeSize = width * height;
  const planes: Uint8Array[] = [];
  if (compression === 0) {
    for (let c = 0; c < channels; c++) {
      const plane = new Uint8Array(planeSize);
      for (let i = 0; i < planeSize; i++) plane[i] = bytes[p + (c * planeSize + i) * bytesPer]!;
      planes.push(plane);
    }
  } else if (compression === 1) {
    const counts: number[] = []; for (let i = 0; i < channels * height; i++) { counts.push(view.getUint16(p)); p += 2; }
    for (let c = 0; c < channels; c++) {
      const plane = new Uint8Array(planeSize * bytesPer);
      for (let y = 0; y < height; y++) {
        const end = p + counts[c * height + y]!; let x = y * width * bytesPer; const rowEnd = x + width * bytesPer;
        while (p < end && x < rowEnd) {
          const n = (bytes[p++]! << 24) >> 24;
          if (n >= 0) { for (let i = 0; i <= n && x < rowEnd; i++) plane[x++] = bytes[p++]!; }
          else if (n !== -128) { const v = bytes[p++]!; for (let i = 0; i < 1 - n && x < rowEnd; i++) plane[x++] = v; }
        }
        p = end;
      }
      planes.push(bytesPer === 1 ? plane : Uint8Array.from({ length: planeSize }, (_, i) => plane[i * 2]!));
    }
  } else fail(`unsupported PSD compression ${compression}`);
  const out = new Uint8Array(planeSize * 4);
  for (let i = 0; i < planeSize; i++) {
    const g = planes[0]![i]!;
    out[i * 4] = g; out[i * 4 + 1] = mode === 3 ? planes[1]![i]! : g; out[i * 4 + 2] = mode === 3 ? planes[2]![i]! : g;
    const alpha = mode === 3 ? planes[3] : planes[1];
    out[i * 4 + 3] = alpha ? alpha[i]! : 255;
  }
  return { width, height, data: out };
}

// ---------------------------------------------------------------- TGA

function decodeTGA(bytes: Uint8Array, limits: FBXTextureLimits): RGBAImage {
  if (bytes.length < 18) fail("truncated TGA header");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const idLength = bytes[0]!, mapType = bytes[1]!, kind = bytes[2]!, mapFirst = view.getUint16(3, true), mapLength = view.getUint16(5, true), mapBits = bytes[7]!;
  const width = view.getUint16(12, true), height = view.getUint16(14, true), bits = bytes[16]!, descriptor = bytes[17]!;
  checkSize(width, height, limits);
  if (![1, 2, 3, 9, 10, 11].includes(kind)) fail(`unsupported TGA image type ${kind}`);
  const mapped = kind === 1 || kind === 9, grey = kind === 3 || kind === 11, rle = kind >= 9;
  let p = 18 + idLength;
  const mapEntry = Math.ceil(mapBits / 8);
  const palette = mapType ? bytes.subarray(p, p + mapLength * mapEntry) : undefined;
  if (mapType) p += mapLength * mapEntry;
  if (mapped && !palette) fail("TGA colour-mapped image has no palette");
  const pixelBytes = Math.ceil(bits / 8);
  if (![1, 2, 3, 4].includes(pixelBytes)) fail(`unsupported TGA pixel depth ${bits}`);
  const alphaBits = descriptor & 15;
  const colour = (at: Uint8Array, o: number, size: number, depth: number): [number, number, number, number] => {
    if (size === 1 && !mapped) return [at[o]!, at[o]!, at[o]!, 255];
    if (size === 2 && grey) return [at[o]!, at[o]!, at[o]!, at[o + 1]!];
    if (size === 2) {
      const v = at[o]! | (at[o + 1]! << 8);
      return [((v >> 10) & 31) * 255 / 31 | 0, ((v >> 5) & 31) * 255 / 31 | 0, (v & 31) * 255 / 31 | 0, depth === 16 && alphaBits && !(v & 0x8000) ? 0 : 255];
    }
    return [at[o + 2]!, at[o + 1]!, at[o]!, size === 4 && (alphaBits || depth === 32) ? at[o + 3]! : 255];
  };
  const pixel = (o: number): [number, number, number, number] => {
    if (!mapped) return colour(bytes, o, pixelBytes, bits);
    const index = (pixelBytes === 1 ? bytes[o]! : bytes[o]! | (bytes[o + 1]! << 8)) - mapFirst;
    if (index < 0 || index >= mapLength) fail("TGA palette index out of range");
    return colour(palette!, index * mapEntry, mapEntry, mapBits);
  };
  const count = width * height, values: Array<[number, number, number, number]> = new Array(count);
  let n = 0;
  if (!rle) {
    if (p + count * pixelBytes > bytes.length) fail("truncated TGA pixel data");
    for (; n < count; n++) values[n] = pixel(p + n * pixelBytes);
  } else {
    while (n < count) {
      if (p >= bytes.length) fail("truncated TGA RLE data");
      const header = bytes[p++]!, run = (header & 127) + 1;
      if (header & 128) { const v = pixel(p); p += pixelBytes; for (let i = 0; i < run && n < count; i++) values[n++] = v; }
      else { for (let i = 0; i < run && n < count; i++) { values[n++] = pixel(p); p += pixelBytes; } }
    }
  }
  // Without an attribute-bits declaration a 32-bit TGA's fourth byte may be padding; all-zero alpha means opaque.
  if (bits === 32 && !alphaBits && values.every(v => v[3] === 0)) for (const v of values) v[3] = 255;
  const right = (descriptor & 0x10) !== 0, top = (descriptor & 0x20) !== 0;
  const out = new Uint8Array(count * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = values[y * width + x]!, ox = right ? width - 1 - x : x, oy = top ? y : height - 1 - y;
    out.set(v, (oy * width + ox) * 4);
  }
  return { width, height, data: out };
}

// ---------------------------------------------------------------- TIFF (baseline strips)

function lzwDecode(input: Uint8Array, expected: number): Uint8Array {
  const out = new Uint8Array(expected); let written = 0;
  let bitPos = 0, size = 9;
  const table: Uint8Array[] = [];
  const reset = () => { table.length = 258; for (let i = 0; i < 256; i++) table[i] = Uint8Array.of(i); size = 9; };
  reset();
  let previous: Uint8Array | undefined;
  const read = () => {
    let code = 0;
    for (let i = 0; i < size; i++, bitPos++) { const byte = input[bitPos >> 3]; if (byte === undefined) return 257; code = (code << 1) | ((byte >> (7 - (bitPos & 7))) & 1); }
    return code;
  };
  for (;;) {
    const code = read();
    if (code === 257) break;
    if (code === 256) { reset(); previous = undefined; continue; }
    let entry: Uint8Array;
    if (code < table.length) entry = table[code]!;
    else if (code === table.length && previous) { entry = new Uint8Array(previous.length + 1); entry.set(previous); entry[previous.length] = previous[0]!; }
    else fail("corrupt TIFF LZW stream");
    for (const b of entry!) { if (written < expected) out[written++] = b; }
    if (previous) { const next = new Uint8Array(previous.length + 1); next.set(previous); next[previous.length] = entry![0]!; table.push(next); }
    previous = entry!;
    // TIFF LZW switches code width one code early.
    if (table.length + 1 >= 1 << size && size < 12) size++;
    if (written >= expected) break;
  }
  return out;
}

async function decodeTIFF(bytes: Uint8Array, limits: FBXTextureLimits): Promise<RGBAImage> {
  const le = bytes[0] === 0x49;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (o: number) => view.getUint16(o, le), u32 = (o: number) => view.getUint32(o, le);
  if (u16(2) !== 42) fail("only classic TIFF (version 42) is decoded");
  const ifd = u32(4), count = u16(ifd);
  const tags = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const o = ifd + 2 + i * 12, tag = u16(o), type = u16(o + 2), n = u32(o + 4);
    const size = ({ 1: 1, 3: 2, 4: 4 } as Record<number, number>)[type];
    if (!size) continue;
    const at = n * size <= 4 ? o + 8 : u32(o + 8);
    if (at + n * size > bytes.length) fail("TIFF tag data out of range");
    tags.set(tag, Array.from({ length: n }, (_, k) => size === 1 ? bytes[at + k]! : size === 2 ? u16(at + k * 2) : u32(at + k * 4)));
  }
  const tag = (id: number, fallback?: number) => tags.get(id)?.[0] ?? fallback;
  const width = tag(256)!, height = tag(257)!; checkSize(width, height, limits);
  if (tags.has(322)) fail("tiled TIFF is not supported; save the texture with strips");
  const samples = tag(277, 1)!, bits = tags.get(258) ?? [1], compression = tag(259, 1)!, photometric = tag(262, 2)!, planar = tag(284, 1)!, predictor = tag(317, 1)!;
  const depth = bits[0]!;
  if (bits.some(b => b !== depth) || ![1, 8, 16].includes(depth)) fail(`unsupported TIFF bits per sample ${bits.join(",")}`);
  if (planar !== 1) fail("planar-separate TIFF is not supported");
  if (![0, 1, 2, 3].includes(photometric)) fail(`unsupported TIFF photometric interpretation ${photometric}`);
  const offsets = tags.get(273) ?? fail("TIFF has no strip offsets"), byteCounts = tags.get(279) ?? fail("TIFF has no strip byte counts");
  const rowsPerStrip = tag(278, height)!, rowBytes = Math.ceil((width * samples * depth) / 8);
  const raw = new Uint8Array(rowBytes * height);
  for (let s = 0; s < offsets!.length; s++) {
    const rows = Math.min(rowsPerStrip, height - s * rowsPerStrip); if (rows <= 0) break;
    const expected = rows * rowBytes, src = bytes.subarray(offsets![s]!, offsets![s]! + byteCounts![s]!);
    let strip: Uint8Array;
    if (compression === 1) strip = src;
    else if (compression === 5) strip = lzwDecode(src, expected);
    else if (compression === 8 || compression === 32946) strip = await inflate(src, expected);
    else if (compression === 32773) {
      strip = new Uint8Array(expected); let i = 0, o = 0;
      while (i < src.length && o < expected) {
        const n = (src[i++]! << 24) >> 24;
        if (n >= 0) { for (let k = 0; k <= n && o < expected; k++) strip[o++] = src[i++]!; }
        else if (n !== -128) { const v = src[i++]!; for (let k = 0; k < 1 - n && o < expected; k++) strip[o++] = v; }
      }
    } else return fail(`unsupported TIFF compression ${compression}`);
    raw.set(strip.subarray(0, expected), s * rowsPerStrip * rowBytes);
  }
  if (predictor === 2 && depth === 8) for (let y = 0; y < height; y++) for (let x = samples; x < width * samples; x++) raw[y * rowBytes + x] = (raw[y * rowBytes + x]! + raw[y * rowBytes + x - samples]!) & 255;
  const map = tags.get(320), extra = tags.get(338)?.[0];
  const out = new Uint8Array(width * height * 4);
  const sampleAt = (y: number, x: number, c: number): number => {
    const index = x * samples + c;
    if (depth === 8) return raw[y * rowBytes + index]!;
    if (depth === 16) return raw[y * rowBytes + index * 2 + (le ? 1 : 0)]!;
    return (raw[y * rowBytes + (index >> 3)]! >> (7 - (index & 7))) & 1 ? 255 : 0;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const o = (y * width + x) * 4;
    if (photometric === 3) {
      if (!map) fail("palette TIFF has no colour map");
      const index = depth === 8 ? raw[y * rowBytes + x]! : sampleAt(y, x, 0) ? 1 : 0, n = map!.length / 3;
      out[o] = map![index]! >> 8; out[o + 1] = map![n + index]! >> 8; out[o + 2] = map![2 * n + index]! >> 8; out[o + 3] = 255;
    } else if (photometric <= 1) {
      let g = sampleAt(y, x, 0); if (photometric === 0) g = 255 - g;
      out[o] = out[o + 1] = out[o + 2] = g; out[o + 3] = samples > 1 ? sampleAt(y, x, 1) : 255;
    } else {
      out[o] = sampleAt(y, x, 0); out[o + 1] = sampleAt(y, x, 1); out[o + 2] = sampleAt(y, x, 2); out[o + 3] = samples > 3 ? sampleAt(y, x, 3) : 255;
      // ExtraSamples 1 = associated (premultiplied) alpha: convert to straight alpha.
      if (samples > 3 && extra === 1 && out[o + 3]! > 0) for (let c = 0; c < 3; c++) out[o + c] = Math.min(255, Math.round((out[o + c]! * 255) / out[o + 3]!));
    }
  }
  return { width, height, data: out };
}

// ---------------------------------------------------------------- dispatch

/** Identify an image by its signature. */
export function sniffImage(bytes: Uint8Array): "png" | "jpeg" | "bmp" | "gif" | "tga" | "tiff" | "dds" | "psd" | "webp" | "exr" | undefined {
  const s = (a: number, b: number) => String.fromCharCode(...bytes.subarray(a, b));
  if (bytes.length >= 8 && bytes[0] === 137 && s(1, 4) === "PNG") return "png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) return "jpeg";
  if (bytes.length >= 2 && s(0, 2) === "BM") return "bmp";
  if (bytes.length >= 6 && (s(0, 6) === "GIF87a" || s(0, 6) === "GIF89a")) return "gif";
  if (bytes.length >= 4 && (s(0, 4) === "II*\0" || s(0, 4) === "MM\0*")) return "tiff";
  if (bytes.length >= 4 && s(0, 4) === "DDS ") return "dds";
  if (bytes.length >= 4 && s(0, 4) === "8BPS") return "psd";
  if (bytes.length >= 12 && s(0, 4) === "RIFF" && s(8, 12) === "WEBP") return "webp";
  if (isEXR(bytes)) return "exr";
  if (bytes.length >= 18 && [1, 2, 3, 9, 10, 11].includes(bytes[2]!) && [8, 15, 16, 24, 32].includes(bytes[16]!)) return "tga";
  return undefined;
}

async function nativeLevel(bytes: Uint8Array, format: "dds", limits: FBXTextureLimits): Promise<RGBAImage> {
  const { parseImageFormat } = await import("./ImageFormatLoaders.js");
  const asset = await parseImageFormat(bytes, format, { maxPixels: limits.maxPixels } as never);
  return levelToRGBA(asset, asset.levels[0], format, limits);
}

/** The six faces (+X, -X, +Y, -Y, +Z, -Z) of a DDS cube map, or undefined for a 2D DDS. */
async function ddsCubeFaces(bytes: Uint8Array, limits: FBXTextureLimits): Promise<RGBAImage[] | undefined> {
  const { parseImageFormat } = await import("./ImageFormatLoaders.js");
  const asset = await parseImageFormat(bytes, "dds", { maxPixels: limits.maxPixels * 6 } as never);
  return asset.cubeFaces?.map(face => levelToRGBA(asset, face.levels[0], "dds", limits));
}

function levelToRGBA(asset: { readonly colorSpace: "srgb" | "linear" }, level: { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint16Array | Float32Array; readonly encoding: string } | undefined, format: string, limits: FBXTextureLimits): RGBAImage {
  if (!level) fail(`${format.toUpperCase()} has no image level`);
  checkSize(level!.width, level!.height, limits);
  const count = level!.width * level!.height, data = new Uint8Array(count * 4);
  if (level!.encoding === "rgba8") data.set((level!.data as Uint8Array).subarray(0, count * 4));
  else if (level!.encoding === "rgba16") for (let i = 0; i < count * 4; i++) data[i] = (level!.data as Uint16Array)[i]! >> 8;
  else if (level!.encoding === "rgba16f" || level!.encoding === "rgba32f") {
    const src = level!.data as Float32Array | Uint16Array;
    const half = (h: number) => { const e = (h >> 10) & 31, m = h & 1023, s = h & 0x8000 ? -1 : 1; return e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15); };
    for (let i = 0; i < count * 4; i++) {
      const v = level!.encoding === "rgba16f" ? half(src[i]!) : src[i]!;
      const linear = Math.max(0, Math.min(1, v));
      data[i] = Math.round((i % 4 === 3 || asset.colorSpace === "srgb" ? linear : linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055) * 255);
    }
  } else fail(`${format.toUpperCase()} GPU block encoding ${level!.encoding} has no CPU decode`);
  return { width: level!.width, height: level!.height, data };
}

/** Decode any image format the FBX importer reads to straight 8-bit RGBA. */
export async function decodeImage(bytes: Uint8Array, limits: FBXTextureLimits): Promise<RGBAImage> {
  const kind = sniffImage(bytes);
  if (kind === "png") return decodePNG(bytes, limits);
  if (kind === "bmp") return decodeBMP(bytes, limits);
  if (kind === "gif") return decodeGIF(bytes, limits);
  if (kind === "psd") return decodePSD(bytes, limits);
  if (kind === "tga") return decodeTGA(bytes, limits);
  if (kind === "tiff") return decodeTIFF(bytes, limits);
  if (kind === "dds") return nativeLevel(bytes, kind, limits);
  if (kind === "jpeg") {
    try {
      const { decodeBaselineJpeg } = await import("./UltraHDRGainMap.js");
      const image = decodeBaselineJpeg(bytes, limits.maxPixels, limits.maxPixels * 4);
      checkSize(image.width, image.height, limits);
      return { width: image.width, height: image.height, data: image.rgba };
    } catch (error) {
      const decoded = await browserDecode(bytes, limits);
      if (decoded) return decoded;
      throw new Error(`FBX_UNSUPPORTED_TEXTURE_FORMAT: JPEG variant needs a browser image decoder (${error instanceof Error ? error.message : String(error)})`);
    }
  }
  if (kind === "webp") {
    const decoded = await browserDecode(bytes, limits);
    if (decoded) return decoded;
    throw new Error("FBX_UNSUPPORTED_TEXTURE_FORMAT: WebP pixel processing needs a browser image decoder");
  }
  throw new Error("FBX_UNSUPPORTED_TEXTURE_FORMAT: expected PNG, JPEG, WebP, GIF, BMP, TGA, TIFF, DDS or PSD bytes");
}

async function browserDecode(bytes: Uint8Array, limits: FBXTextureLimits): Promise<RGBAImage | undefined> {
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas !== "function") return undefined;
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart]), { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  try {
    checkSize(bitmap.width, bitmap.height, limits);
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
    if (!context) return undefined;
    context.drawImage(bitmap, 0, 0);
    return { width: bitmap.width, height: bitmap.height, data: new Uint8Array(context.getImageData(0, 0, bitmap.width, bitmap.height).data.buffer) };
  } finally { bitmap.close(); }
}

// ---------------------------------------------------------------- sampling and composition

/** Bilinear sample with wrap (repeat) addressing at texture coordinate (u, v), v down. Returns 0..1 RGBA. */
function sample(image: RGBAImage, u: number, v: number, out: number[]): void {
  const x = u * image.width - 0.5, y = v * image.height - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const wrap = (n: number, m: number) => ((n % m) + m) % m;
  for (let c = 0; c < 4; c++) out[c] = 0;
  for (const [dx, dy, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]] as const) {
    const o = (wrap(y0 + dy, image.height) * image.width + wrap(x0 + dx, image.width)) * 4;
    for (let c = 0; c < 4; c++) out[c]! += (image.data[o + c]! / 255) * w;
  }
}

/** Resample to a size, or return the image itself when it already matches. */
export function resample(image: RGBAImage, width: number, height: number): RGBAImage {
  if (image.width === width && image.height === height) return image;
  const data = new Uint8Array(width * height * 4), px = [0, 0, 0, 0];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    sample(image, (x + 0.5) / width, (y + 0.5) / height, px);
    for (let c = 0; c < 4; c++) data[(y * width + x) * 4 + c] = Math.round(px[c]! * 255);
  }
  return { width, height, data };
}

/** FbxLayeredTexture::EBlendMode, by enum value. */
export const FBX_BLEND_MODES = [
  "Translucent", "Additive", "Modulate", "Modulate2", "Over", "Normal", "Dissolve", "Darken", "ColorBurn", "LinearBurn",
  "DarkerColor", "Lighten", "Screen", "ColorDodge", "LinearDodge", "LighterColor", "SoftLight", "HardLight", "VividLight",
  "LinearLight", "PinLight", "HardMix", "Difference", "Exclusion", "Subtract", "Divide", "Hue", "Saturation", "Color",
  "Luminosity", "Overlay"
] as const;

const lum = (c: readonly number[]) => 0.3 * c[0]! + 0.59 * c[1]! + 0.11 * c[2]!;
function clipColor(c: number[]): number[] {
  const l = lum(c), n = Math.min(...c.slice(0, 3)), x = Math.max(...c.slice(0, 3));
  return c.map((v, i) => i > 2 ? v : n < 0 ? l + ((v - l) * l) / (l - n) : x > 1 ? l + ((v - l) * (1 - l)) / (x - l) : v);
}
const setLum = (c: readonly number[], l: number) => { const d = l - lum(c); return clipColor([c[0]! + d, c[1]! + d, c[2]! + d]); };
const sat = (c: readonly number[]) => Math.max(c[0]!, c[1]!, c[2]!) - Math.min(c[0]!, c[1]!, c[2]!);
function setSat(c: readonly number[], s: number): number[] {
  const order = [0, 1, 2].sort((a, b) => c[a]! - c[b]!), out = [0, 0, 0];
  const [mn, md, mx] = order as [number, number, number];
  if (c[mx]! > c[mn]!) { out[md] = ((c[md]! - c[mn]!) * s) / (c[mx]! - c[mn]!); out[mx] = s; }
  return out;
}

/** Blend one source colour over a backdrop colour (0..1 RGB) with an FBX blend mode, before alpha compositing. */
export function blendColor(mode: number, b: readonly number[], s: readonly number[]): number[] {
  const per = (f: (cb: number, cs: number) => number) => [0, 1, 2].map(i => Math.max(0, Math.min(1, f(b[i]!, s[i]!))));
  const name = FBX_BLEND_MODES[mode] ?? "Normal";
  switch (name) {
    case "Translucent": case "Over": case "Normal": case "Dissolve": return [s[0]!, s[1]!, s[2]!];
    case "Additive": case "LinearDodge": return per((cb, cs) => cb + cs);
    case "Modulate": return per((cb, cs) => cb * cs);
    case "Modulate2": return per((cb, cs) => 2 * cb * cs);
    case "Darken": return per(Math.min);
    case "Lighten": return per(Math.max);
    case "ColorBurn": return per((cb, cs) => cb >= 1 ? 1 : cs <= 0 ? 0 : 1 - Math.min(1, (1 - cb) / cs));
    case "LinearBurn": return per((cb, cs) => cb + cs - 1);
    case "ColorDodge": return per((cb, cs) => cb <= 0 ? 0 : cs >= 1 ? 1 : Math.min(1, cb / (1 - cs)));
    case "Screen": return per((cb, cs) => cb + cs - cb * cs);
    case "DarkerColor": return lum(s) < lum(b) ? [s[0]!, s[1]!, s[2]!] : [b[0]!, b[1]!, b[2]!];
    case "LighterColor": return lum(s) > lum(b) ? [s[0]!, s[1]!, s[2]!] : [b[0]!, b[1]!, b[2]!];
    case "Multiply" as never: return per((cb, cs) => cb * cs);
    case "Overlay": return per((cb, cs) => cb <= 0.5 ? 2 * cs * cb : 1 - 2 * (1 - cs) * (1 - cb));
    case "HardLight": return per((cb, cs) => cs <= 0.5 ? 2 * cs * cb : 1 - 2 * (1 - cs) * (1 - cb));
    case "SoftLight": return per((cb, cs) => {
      const d = cb <= 0.25 ? ((16 * cb - 12) * cb + 4) * cb : Math.sqrt(cb);
      return cs <= 0.5 ? cb - (1 - 2 * cs) * cb * (1 - cb) : cb + (2 * cs - 1) * (d - cb);
    });
    case "VividLight": return per((cb, cs) => cs <= 0.5 ? (cs <= 0 ? 0 : 1 - Math.min(1, (1 - cb) / (2 * cs))) : (cs >= 1 ? 1 : Math.min(1, cb / (2 * (1 - cs)))));
    case "LinearLight": return per((cb, cs) => cb + 2 * cs - 1);
    case "PinLight": return per((cb, cs) => cs <= 0.5 ? Math.min(cb, 2 * cs) : Math.max(cb, 2 * cs - 1));
    case "HardMix": return per((cb, cs) => (cb + cs >= 1 ? 1 : 0));
    case "Difference": return per((cb, cs) => Math.abs(cb - cs));
    case "Exclusion": return per((cb, cs) => cb + cs - 2 * cb * cs);
    case "Subtract": return per((cb, cs) => cb - cs);
    case "Divide": return per((cb, cs) => cs <= 0 ? 1 : cb / cs);
    case "Hue": return setLum(setSat(s, sat(b)), lum(b));
    case "Saturation": return setLum(setSat(b, sat(s)), lum(b));
    case "Color": return setLum(s, lum(b));
    case "Luminosity": return setLum(b, lum(s));
  }
  return [s[0]!, s[1]!, s[2]!];
}

export interface FBXLayer {
  readonly image: RGBAImage;
  /** FbxLayeredTexture::EBlendMode value. */
  readonly blendMode: number;
  /** Layer alpha, 0..1, multiplied with the texture's own alpha. */
  readonly alpha: number;
}

/**
 * Composite FBX layered-texture layers. Index 0 is the top layer (FBX/Maya order); the bottom layer is drawn
 * first and each layer above is blended with its mode and composited by its alpha (W3C compositing:
 * `Cr = (1 - ab) * Cs + ab * B(Cb, Cs)`, then source-over). Layers are resampled to the largest layer size.
 */
export function compositeLayers(layers: readonly FBXLayer[]): RGBAImage {
  if (!layers.length) fail("layered texture has no layers");
  const width = Math.max(...layers.map(l => l.image.width)), height = Math.max(...layers.map(l => l.image.height));
  const sized = layers.map(l => ({ ...l, image: resample(l.image, width, height) }));
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    let color = [0, 0, 0], alpha = 0;
    for (let li = sized.length - 1; li >= 0; li--) {
      const layer = sized[li]!, d = layer.image.data, o = i * 4;
      const src = [d[o]! / 255, d[o + 1]! / 255, d[o + 2]! / 255];
      let as = (d[o + 3]! / 255) * Math.max(0, Math.min(1, layer.alpha));
      if (FBX_BLEND_MODES[layer.blendMode] === "Dissolve") as = as >= hash01(i) ? 1 : 0;
      if (as <= 0) continue;
      const blended = alpha > 0 ? blendColor(layer.blendMode, color, src) : src;
      const mixed = src.map((cs, c) => (1 - alpha) * cs + alpha * blended[c]!);
      const outAlpha = as + alpha * (1 - as);
      color = mixed.map((cs, c) => (cs * as + color[c]! * alpha * (1 - as)) / outAlpha);
      alpha = outAlpha;
    }
    for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round(Math.max(0, Math.min(1, color[c]!)) * 255);
    out[i * 4 + 3] = Math.round(alpha * 255);
  }
  return { width, height, data: out };
}

function hash01(i: number): number {
  let h = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Grey value of a pixel (Rec. 709 luma of the colour channels). */
const grey = (d: Uint8Array, o: number) => (0.2126 * d[o]! + 0.7152 * d[o + 1]! + 0.0722 * d[o + 2]!) / 255;

export type ScalarSource = "luminance" | "red" | "alpha";
const scalarAt = (image: RGBAImage, o: number, source: ScalarSource) =>
  source === "alpha" ? image.data[o + 3]! / 255 : source === "red" ? image.data[o]! / 255 : grey(image.data, o);

/**
 * Pack glTF metallic-roughness: G = roughness, B = metalness, R = occlusion (or 1). `roughness` maps a scalar
 * from its source image to roughness (for example `1 - gloss`).
 */
export function packMetallicRoughness(inputs: {
  readonly roughness?: { readonly image: RGBAImage; readonly map: (value: number) => number };
  readonly metalness?: { readonly image: RGBAImage };
  readonly occlusion?: { readonly image: RGBAImage };
}): RGBAImage {
  const images = [inputs.roughness?.image, inputs.metalness?.image, inputs.occlusion?.image].filter((x): x is RGBAImage => !!x);
  if (!images.length) fail("no metallic-roughness inputs");
  const width = Math.max(...images.map(i => i.width)), height = Math.max(...images.map(i => i.height));
  const rough = inputs.roughness && resample(inputs.roughness.image, width, height);
  const metal = inputs.metalness && resample(inputs.metalness.image, width, height);
  const occ = inputs.occlusion && resample(inputs.occlusion.image, width, height);
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    data[o] = occ ? Math.round(grey(occ.data, o) * 255) : 255;
    data[o + 1] = rough ? Math.round(Math.max(0, Math.min(1, inputs.roughness!.map(grey(rough.data, o)))) * 255) : 255;
    data[o + 2] = metal ? Math.round(grey(metal.data, o) * 255) : 255;
    data[o + 3] = 255;
  }
  return { width, height, data };
}

/** Replace the base colour alpha with an opacity scalar (resampled to the larger size). */
export function applyOpacity(base: RGBAImage | undefined, baseColor: readonly number[], opacity: RGBAImage, source: ScalarSource, invert: boolean): RGBAImage {
  const width = Math.max(base?.width ?? 0, opacity.width), height = Math.max(base?.height ?? 0, opacity.height);
  const b = base && resample(base, width, height), op = resample(opacity, width, height);
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    for (let c = 0; c < 3; c++) data[o + c] = b ? b.data[o + c]! : 255;
    const value = scalarAt(op, o, source);
    data[o + 3] = Math.round(Math.max(0, Math.min(1, invert ? 1 - value : value)) * (b ? b.data[o + 3]! / 255 : 1) * 255);
  }
  void baseColor;
  return { width, height, data };
}

/**
 * Tangent-space normal map from a bump (height) map: central differences of luminance, scaled by `strength`
 * texels of height per unit gradient, encoded as glTF +Y-up normals (`n * 0.5 + 0.5`).
 */
export function bumpToNormal(height: RGBAImage, strength: number): RGBAImage {
  const { width, height: rows, data: src } = height, data = new Uint8Array(width * rows * 4);
  const h = (x: number, y: number) => grey(src, ((((y % rows) + rows) % rows) * width + (((x % width) + width) % width)) * 4);
  for (let y = 0; y < rows; y++) for (let x = 0; x < width; x++) {
    // Image rows run top to bottom while glTF tangent space +Y points up the texture (toward v = 0 at the top).
    const dx = (h(x + 1, y) - h(x - 1, y)) * 0.5 * strength, dy = (h(x, y - 1) - h(x, y + 1)) * 0.5 * strength;
    const length = Math.hypot(dx, dy, 1), o = (y * width + x) * 4;
    data[o] = Math.round((-dx / length * 0.5 + 0.5) * 255);
    data[o + 1] = Math.round((-dy / length * 0.5 + 0.5) * 255);
    data[o + 2] = Math.round((1 / length * 0.5 + 0.5) * 255);
    data[o + 3] = 255;
  }
  return { width, height: rows, data };
}

/** Bilinear scalar lookup at glTF texture coordinate (u, v) with repeat wrapping; used to bake displacement. */
export function sampleScalar(image: RGBAImage, u: number, v: number, source: ScalarSource = "luminance"): number {
  const px = [0, 0, 0, 0]; sample(image, u, v, px);
  return source === "alpha" ? px[3]! : source === "red" ? px[0]! : 0.2126 * px[0]! + 0.7152 * px[1]! + 0.0722 * px[2]!;
}

// ---------------------------------------------------------------- vector displacement

/** Float RGB vectors per texel (3 floats each), rows top to bottom. */
export interface VectorImage {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

const isEXR = (bytes: Uint8Array) => bytes.length >= 4 && bytes[0] === 0x76 && bytes[1] === 0x2f && bytes[2] === 0x31 && bytes[3] === 0x01;

/**
 * Decode a vector displacement map. OpenEXR maps keep their float RGB values unchanged (the usual Mudbox / Maya
 * export). 8-bit maps are signed-encoded: each channel maps 0..255 to -1..1, so mid-grey (128) is no offset.
 */
export async function decodeVectorMap(bytes: Uint8Array, limits: FBXTextureLimits): Promise<VectorImage> {
  if (isEXR(bytes)) {
    const { parseEXR } = await import("../EXRLoader.js");
    const exr = await parseEXR(bytes.slice().buffer as ArrayBuffer, { type: "float", outputFormat: "rgba" } as never);
    checkSize(exr.width, exr.height, limits);
    const count = exr.width * exr.height, data = new Float32Array(count * 3), src = exr.data as Float32Array;
    for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) data[i * 3 + c] = c < exr.channels ? src[i * exr.channels + c]! : 0;
    return { width: exr.width, height: exr.height, data };
  }
  const image = await decodeImage(bytes, limits), count = image.width * image.height, data = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) data[i * 3 + c] = (image.data[i * 4 + c]! / 255) * 2 - 1;
  return { width: image.width, height: image.height, data };
}

/**
 * Bilinear vector lookup at glTF texture coordinate (u, v), v down. Coordinates repeat (fractional part), and the
 * texel lookup clamps at the image edge so vertices on a UV border do not blend in the opposite side and tear.
 */
export function sampleVector(image: VectorImage, u: number, v: number): [number, number, number] {
  const fract = (n: number) => (n >= 0 && n <= 1 ? n : n - Math.floor(n));
  const x = fract(u) * image.width - 0.5, y = fract(v) * image.height - 0.5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  const wrap = (n: number, m: number) => Math.max(0, Math.min(m - 1, n));
  const out: [number, number, number] = [0, 0, 0];
  for (const [dx, dy, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]] as const) {
    const o = (wrap(y0 + dy, image.height) * image.width + wrap(x0 + dx, image.width)) * 3;
    for (let c = 0; c < 3; c++) out[c] += image.data[o + c]! * w;
  }
  return out;
}

// ---------------------------------------------------------------- environment (reflection) maps

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

/** The layout an environment image was read as. */
export type EnvironmentLayout = "equirect" | "cross-horizontal" | "cross-vertical" | "mirror-ball" | "cube";

/** Direction of equirectangular texel (u, v), v down: the generated environment's convention. */
export function equirectDirection(u: number, v: number): [number, number, number] {
  const phi = (u - 0.5) * 2 * Math.PI, theta = v * Math.PI;
  return [Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta)];
}

/** OpenGL cube-map face and (s, t) (t down) for a direction. Faces: 0 +X, 1 -X, 2 +Y, 3 -Y, 4 +Z, 5 -Z. */
export function cubeFace(d: readonly [number, number, number]): { face: number; s: number; t: number } {
  const [x, y, z] = d, ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  let face: number, sc: number, tc: number, ma: number;
  if (ax >= ay && ax >= az) { face = x > 0 ? 0 : 1; ma = ax; sc = x > 0 ? -z : z; tc = -y; }
  else if (ay >= az) { face = y > 0 ? 2 : 3; ma = ay; sc = x; tc = y > 0 ? z : -z; }
  else { face = z > 0 ? 4 : 5; ma = az; sc = z > 0 ? x : -x; tc = -y; }
  return { face, s: (sc / ma + 1) / 2, t: (tc / ma + 1) / 2 };
}

/** Bilinear sample with clamp-to-edge, 0..1 RGBA, (x, y) in texel units of the sub-rectangle. */
function sampleRect(image: RGBAImage, x0: number, y0: number, w: number, h: number, s: number, t: number, out: number[]): void {
  const x = s * w - 0.5, y = t * h - 0.5, xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  for (let c = 0; c < 4; c++) out[c] = 0;
  for (const [dx, dy, wt] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]] as const) {
    const px = x0 + Math.max(0, Math.min(w - 1, xi + dx)), py = y0 + Math.max(0, Math.min(h - 1, yi + dy));
    const o = (py * image.width + px) * 4;
    for (let c = 0; c < 4; c++) out[c]! += (image.data[o + c]! / 255) * wt;
  }
}

/** Where each face sits in a cross, in face-size cells: [column, row] for +X, -X, +Y, -Y, +Z, -Z. */
const CROSS_HORIZONTAL = [[2, 1], [0, 1], [1, 0], [1, 2], [1, 1], [3, 1]] as const;
const CROSS_VERTICAL = [[2, 1], [0, 1], [1, 0], [1, 2], [1, 1], [1, 3]] as const;

/**
 * Convert an environment image to an equirectangular RGBA image with `tint` (linear RGB) multiplied in. Layout by
 * shape: 2:1 equirectangular, 4:3 horizontal cross, 3:4 vertical cross (its -Z face stored upside down, as in the
 * common vertical-cross convention), 1:1 mirror ball (a chrome sphere photographed along -Z), or a DDS cube map.
 * Multiplication happens in linear light; the result is sRGB-encoded 8-bit, so `clamped` reports any product that
 * exceeded 1 and was clipped.
 */
export async function environmentToEquirect(bytes: Uint8Array, tint: readonly [number, number, number], limits: FBXTextureLimits):
  Promise<{ image: RGBAImage; layout: EnvironmentLayout; clamped: boolean }> {
  let faces: RGBAImage[] | undefined;
  let source: RGBAImage | undefined;
  if (sniffImage(bytes) === "dds") faces = await ddsCubeFaces(bytes, limits);
  if (!faces) source = await decodeImage(bytes, limits);
  const aspect = source ? source.width / source.height : 1;
  const layout: EnvironmentLayout = faces ? "cube" : Math.abs(aspect - 2) < 0.01 ? "equirect" : Math.abs(aspect - 4 / 3) < 0.01 ? "cross-horizontal"
    : Math.abs(aspect - 3 / 4) < 0.01 ? "cross-vertical" : Math.abs(aspect - 1) < 0.01 ? "mirror-ball" : "equirect";
  const faceSize = faces ? faces[0]!.width : layout === "cross-horizontal" ? source!.width / 4 : layout === "cross-vertical" ? source!.width / 3 : 0;
  const height = Math.min(1024, layout === "equirect" ? source!.height : layout === "mirror-ball" ? source!.height : Math.max(2, faceSize * 2));
  const width = height * 2;
  checkSize(width, height, limits);
  const data = new Uint8Array(width * height * 4), px = [0, 0, 0, 0];
  let clamped = false;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = (x + 0.5) / width, v = (y + 0.5) / height;
    if (layout === "equirect") sampleRect(source!, 0, 0, source!.width, source!.height, u, v, px);
    else {
      const d = equirectDirection(u, v);
      if (layout === "mirror-ball") {
        const n = [d[0], d[1], d[2] + 1], l = Math.hypot(...n) || 1;
        sampleRect(source!, 0, 0, source!.width, source!.height, (n[0]! / l + 1) / 2, (1 - n[1]! / l) / 2, px);
      } else {
        const { face, s, t } = cubeFace(d);
        if (faces) sampleRect(faces[face]!, 0, 0, faceSize, faceSize, s, t, px);
        else {
          const cells = layout === "cross-horizontal" ? CROSS_HORIZONTAL : CROSS_VERTICAL;
          const [cx, cy] = cells[face]!;
          const flip = layout === "cross-vertical" && face === 5;
          sampleRect(source!, cx * faceSize, cy * faceSize, faceSize, faceSize, flip ? 1 - s : s, flip ? 1 - t : t, px);
        }
      }
    }
    const o = (y * width + x) * 4;
    for (let c = 0; c < 3; c++) {
      const linear = srgbToLinear(px[c]!) * tint[c]!;
      if (linear > 1.0001) clamped = true;
      data[o + c] = Math.round(linearToSrgb(Math.max(0, Math.min(1, linear))) * 255);
    }
    data[o + 3] = 255;
  }
  return { image: { width, height, data }, layout, clamped };
}

/** Mean of a scalar map (luminance), used when a reflection-strength map must collapse to one factor. */
export function meanLuminance(image: RGBAImage): number {
  let sum = 0;
  for (let i = 0; i < image.data.length; i += 4) sum += (0.2126 * image.data[i]! + 0.7152 * image.data[i + 1]! + 0.0722 * image.data[i + 2]!) / 255;
  return sum / (image.width * image.height);
}
