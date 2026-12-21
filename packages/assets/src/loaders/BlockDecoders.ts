/**
 * CPU decoders for the ETC1 / ETC2 / EAC and PVRTC1 block formats, used as the RGBA8 fallback when the device lacks
 * the compressed format (no WEBGL_compressed_texture_etc / texture-compression-etc2, or no PVRTC anywhere on WebGPU).
 *
 * ETC1 / ETC2 RGB8, RGB8A1 and RGBA8 (EAC alpha) follow the OpenGL ES 3.0 specification, Annex C (ETC2 / EAC
 * compressed texture image formats): individual, differential, T, H and planar modes, the punch-through alpha
 * variant, and the 11-bit EAC alpha block. PVRTC1 2bpp / 4bpp follow the PowerVR texture compression
 * description (Fenney, "Texture Compression using Low-Frequency Signal Modulation", 2003, and the PVR file format
 * documentation): Morton-ordered 64-bit words, two low-resolution colour images bilinearly upscaled with wrap, and a
 * per-pixel modulation (standard, punch-through, and the 2bpp interpolated modes).
 *
 * All decoders return tightly packed straight RGBA8, rows top to bottom, for the requested width and height.
 */

const WRITE_ORDER = [0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15] as const;
const ETC1_MODIFIERS: readonly (readonly [number, number])[] = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]];
const ETC1_SUBBLOCK: readonly (readonly number[])[] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1],
  [0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1]
];
const ETC2_DISTANCE = [3, 6, 11, 16, 23, 32, 41, 64] as const;
const EAC_MODIFIERS: readonly (readonly number[])[] = [
  [-3, -6, -9, -15, 2, 5, 8, 14], [-3, -7, -10, -13, 2, 6, 9, 12], [-2, -5, -8, -13, 1, 4, 7, 12],
  [-2, -4, -6, -13, 1, 3, 5, 12], [-3, -6, -8, -12, 2, 5, 7, 11], [-3, -7, -9, -11, 2, 6, 8, 10],
  [-4, -7, -8, -11, 3, 6, 7, 10], [-3, -5, -8, -11, 2, 4, 7, 10], [-2, -6, -8, -10, 1, 5, 7, 9],
  [-2, -5, -8, -10, 1, 4, 7, 9], [-2, -4, -8, -10, 1, 3, 7, 9], [-2, -5, -7, -10, 1, 4, 6, 9],
  [-3, -4, -7, -10, 2, 3, 6, 9], [-1, -2, -3, -10, 0, 1, 2, 9], [-4, -6, -8, -9, 3, 5, 7, 8],
  [-3, -5, -7, -9, 2, 4, 6, 8]
];

const clamp255 = (n: number): number => (n < 0 ? 0 : n > 255 ? 255 : n);

/** One 4x4 ETC2 colour block into `out` (16 RGBA texels, row-major). `punchThrough` selects the RGB8A1 variant. */
function decodeEtcColorBlock(d: Uint8Array, p: number, out: Uint8Array, etc2: boolean, punchThrough: boolean): void {
  const b0 = d[p]!, b1 = d[p + 1]!, b2 = d[p + 2]!, b3 = d[p + 3]!;
  const msb = (d[p + 4]! << 8) | d[p + 5]!, lsb = (d[p + 6]! << 8) | d[p + 7]!;
  // In the punch-through variant bit 33 is the "opaque" flag; differential mode is always used for the base colours.
  const opaque = punchThrough ? (b3 & 2) !== 0 : true;
  const diff = punchThrough ? true : (b3 & 2) !== 0;
  const set = (texel: number, r: number, g: number, b: number, a: number): void => {
    const o = texel * 4; out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
  };
  const pixelIndex = (i: number): number => (((msb >> i) & 1) << 1) | ((lsb >> i) & 1);
  const subblocks = (c0: readonly number[], c1: readonly number[]): void => {
    const codes = [b3 >> 5, (b3 >> 2) & 7], table = ETC1_SUBBLOCK[b3 & 1]!;
    for (let i = 0; i < 16; i++) {
      const s = table[i]!, c = s === 0 ? c0 : c1;
      const idx = pixelIndex(i), texel = WRITE_ORDER[i]!;
      if (punchThrough && !opaque && idx === 2) { set(texel, 0, 0, 0, 0); continue; }
      const magnitude = ETC1_MODIFIERS[codes[s]!]![idx & 1]!;
      // In the punch-through variant with the opaque bit clear, the smaller modifier is zero.
      const m = punchThrough && !opaque && (idx & 1) === 0 ? 0 : magnitude;
      const signed = idx & 2 ? -m : m;
      set(texel, clamp255(c[0]! + signed), clamp255(c[1]! + signed), clamp255(c[2]! + signed), 255);
    }
  };
  if (!diff) {
    const ext = (hi: number) => (hi << 4) | hi;
    subblocks([ext(b0 >> 4), ext(b1 >> 4), ext(b2 >> 4)], [ext(b0 & 15), ext(b1 & 15), ext(b2 & 15)]);
    return;
  }
  const signed3 = (v: number) => ((v & 7) ^ 4) - 4;
  const r = b0 >> 3, g = b1 >> 3, b = b2 >> 3;
  const r2 = r + signed3(b0), g2 = g + signed3(b1), bb2 = b + signed3(b2);
  const ext5 = (v: number) => (v << 3) | (v >> 2);
  if (etc2 && (r2 < 0 || r2 > 31)) {
    // T mode.
    const ext4 = (v: number) => (v << 4) | v;
    const c0 = [ext4(((b0 >> 1) & 0xc) | (b0 & 3)), ext4(b1 >> 4), ext4(b1 & 15)];
    const c1 = [ext4(b2 >> 4), ext4(b2 & 15), ext4(b3 >> 4)];
    const dist = ETC2_DISTANCE[((b3 >> 1) & 6) | (b3 & 1)]!;
    const paint = [c0, c1.map((v) => clamp255(v + dist)), c1, c1.map((v) => clamp255(v - dist))];
    for (let i = 0; i < 16; i++) {
      const idx = pixelIndex(i), texel = WRITE_ORDER[i]!;
      if (punchThrough && !opaque && idx === 2) { set(texel, 0, 0, 0, 0); continue; }
      const c = paint[idx]!; set(texel, c[0]!, c[1]!, c[2]!, 255);
    }
    return;
  }
  if (etc2 && (g2 < 0 || g2 > 31)) {
    // H mode.
    const ext4 = (v: number) => (v << 4) | v;
    const c0 = [ext4((b0 >> 3) & 15), ext4(((b0 & 7) << 1) | ((b1 >> 4) & 1)), ext4((b1 & 8) | ((b1 & 3) << 1) | (b2 >> 7))];
    const c1 = [ext4((b2 >> 3) & 15), ext4(((b2 & 7) << 1) | (b3 >> 7)), ext4((b3 >> 3) & 15)];
    const key0 = (c0[0]! << 16) | (c0[1]! << 8) | c0[2]!, key1 = (c1[0]! << 16) | (c1[1]! << 8) | c1[2]!;
    const dist = ETC2_DISTANCE[(b3 & 4) | ((b3 & 1) << 1) | (key0 >= key1 ? 1 : 0)]!;
    const paint = [c0.map((v) => clamp255(v + dist)), c0.map((v) => clamp255(v - dist)), c1.map((v) => clamp255(v + dist)), c1.map((v) => clamp255(v - dist))];
    for (let i = 0; i < 16; i++) {
      const idx = pixelIndex(i), texel = WRITE_ORDER[i]!;
      if (punchThrough && !opaque && idx === 2) { set(texel, 0, 0, 0, 0); continue; }
      const c = paint[idx]!; set(texel, c[0]!, c[1]!, c[2]!, 255);
    }
    return;
  }
  if (etc2 && (bb2 < 0 || bb2 > 31)) {
    // Planar mode: three RGB676 colours O, H, V, bilinear extrapolation. Always opaque.
    const b4 = d[p + 4]!, b5 = d[p + 5]!, b6 = d[p + 6]!, b7 = d[p + 7]!;
    const ext6 = (v: number) => (v << 2) | (v >> 4), ext7 = (v: number) => (v << 1) | (v >> 6);
    const ro = ext6((b0 >> 1) & 63);
    const go = ext7(((b0 & 1) << 6) | ((b1 >> 1) & 63));
    const bo = ext6(((b1 & 1) << 5) | ((b2 & 0x18)) | ((b2 & 3) << 1) | (b3 >> 7));
    const rh = ext6(((b3 >> 2) & 0x1f) << 1 | (b3 & 1));
    const gh = ext7(b4 >> 1);
    const bh = ext6(((b4 & 1) << 5) | (b5 >> 3));
    const rv = ext6(((b5 & 7) << 3) | (b6 >> 5));
    const gv = ext7(((b6 & 0x1f) << 2) | (b7 >> 6));
    const bv = ext6(b7 & 63);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const f = (o: number, h: number, v: number) => clamp255((x * (h - o) + y * (v - o) + 4 * o + 2) >> 2);
      set(y * 4 + x, f(ro, rh, rv), f(go, gh, gv), f(bo, bh, bv), 255);
    }
    return;
  }
  // ETC1 has no T/H/planar modes: an out-of-range differential sum is outside the format; decoders wrap it in
  // 5 bits (the byte arithmetic of the 5-bit-in-8 representation), which is what ETC1 hardware produces.
  subblocks([ext5(r), ext5(g), ext5(b)], [ext5(r2 & 31), ext5(g2 & 31), ext5(bb2 & 31)]);
}

/** 11-bit EAC block (OpenGL ES 3.0 Annex C.1.6) as 8-bit values into channel `channel` of 16 RGBA texels. */
function decodeEacAlphaBlock(d: Uint8Array, p: number, out: Uint8Array, channel: number): void {
  const base = d[p]!, multiplier = d[p + 1]! >> 4, table = EAC_MODIFIERS[d[p + 1]! & 15]!;
  let bits = 0n;
  for (let i = 2; i < 8; i++) bits = (bits << 8n) | BigInt(d[p + i]!);
  for (let i = 0; i < 16; i++) {
    const idx = Number((bits >> BigInt(45 - 3 * i)) & 7n);
    // Index i walks columns (x major): texel (x = i >> 2, y = i & 3).
    const texel = ((i & 3) << 2) | (i >> 2);
    out[texel * 4 + channel] = clamp255(base + multiplier * table[idx]!);
  }
}

export type EtcFormat = "etc1" | "etc2-rgb" | "etc2-rgba1" | "etc2-rgba";

/** Decode ETC1 / ETC2 RGB8 / RGB8A1 / RGBA8 (EAC alpha) blocks to straight RGBA8. */
export function decodeEtc(format: EtcFormat, bytes: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const block = new Uint8Array(64);
  const blocksWide = Math.ceil(width / 4), blocksHigh = Math.ceil(height / 4);
  const stride = format === "etc2-rgba" ? 16 : 8;
  if (bytes.length < blocksWide * blocksHigh * stride) throw new RangeError(`${format} payload is truncated`);
  let pos = 0;
  for (let by = 0; by < blocksHigh; by++) for (let bx = 0; bx < blocksWide; bx++) {
    if (format === "etc2-rgba") {
      decodeEtcColorBlock(bytes, pos + 8, block, true, false);
      decodeEacAlphaBlock(bytes, pos, block, 3);
    } else decodeEtcColorBlock(bytes, pos, block, format !== "etc1", format === "etc2-rgba1");
    pos += stride;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const px = bx * 4 + x, py = by * 4 + y;
      if (px >= width || py >= height) continue;
      out.set(block.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 4), (py * width + px) * 4);
    }
  }
  return out;
}

// ---------------------------------------------------------------- PVRTC1

interface PvrtcWord { a: [number, number, number, number]; b: [number, number, number, number]; weights: Int8Array; punch: number }

function mortonIndex(x: number, y: number, minDim: number): number {
  let offset = 0, shift = 0;
  for (let mask = 1; mask < minDim; mask <<= 1, shift++) offset |= ((y & mask) | ((x & mask) << 1)) << shift;
  return offset | (((x | y) >> shift) << (shift * 2));
}

function pvrtcColors(d: Uint8Array, p: number): Pick<PvrtcWord, "a" | "b"> {
  const ca = d[p + 4]! | (d[p + 5]! << 8), cb = d[p + 6]! | (d[p + 7]! << 8);
  // Colour A is RGB554 / ARGB3443 (its low blue bit is the modulation-mode flag); colour B is RGB555 / ARGB3444.
  // Channels are kept at 5 bits (alpha at 4) for the interpolation.
  const a: [number, number, number, number] = ca & 0x8000
    ? [(ca >> 10) & 31, (ca >> 5) & 31, (ca & 0x1e) | ((ca >> 4) & 1), 15]
    : [((ca >> 7) & 0x1e) | ((ca >> 11) & 1), ((ca >> 3) & 0x1e) | ((ca >> 7) & 1), ((ca << 1) & 0x1c) | ((ca >> 2) & 3), (ca >> 11) & 0xe];
  const b: [number, number, number, number] = cb & 0x8000
    ? [(cb >> 10) & 31, (cb >> 5) & 31, cb & 31, 15]
    : [((cb >> 7) & 0x1e) | ((cb >> 11) & 1), ((cb >> 3) & 0x1e) | ((cb >> 7) & 1), ((cb << 1) & 0x1e) | ((cb >> 3) & 1), (cb >> 11) & 0xe];
  return { a, b };
}

const STANDARD_WEIGHT = [0, 3, 5, 8] as const, PUNCH_WEIGHT = [0, 4, 4, 8] as const;

function pvrtcWeights(d: Uint8Array, p: number, twoBpp: boolean): Pick<PvrtcWord, "weights" | "punch"> {
  const weights = new Int8Array(32);
  let punch = 0;
  const modMode = d[p + 4]! & 1;
  let bits = (d[p]! | (d[p + 1]! << 8) | (d[p + 2]! << 16) | (d[p + 3]! << 24)) >>> 0;
  if (!twoBpp) {
    for (let i = 0; i < 16; i++, bits >>>= 2) {
      if (modMode) { weights[i] = PUNCH_WEIGHT[bits & 3]!; if ((bits & 3) === 2) punch |= 1 << i; }
      else weights[i] = STANDARD_WEIGHT[bits & 3]!;
    }
    return { weights, punch };
  }
  if (!modMode) {
    for (let i = 0; i < 32; i++, bits >>>= 1) weights[i] = bits & 1 ? 8 : 0;
    return { weights, punch };
  }
  // 2bpp interpolated mode: a checkerboard of stored 2-bit weights; the others are filled from neighbours later
  // (-1 vertical, -2 horizontal, -3 both), selected by the low bits of the first and third bytes.
  const fill = d[p]! & 1 ? (d[p + 2]! & 0x10 ? -1 : -2) : -3;
  for (let y = 0, i = 1; y < 4; y++, i = (y & 1) ? i - 1 : i + 1) for (let x = 0; x < 4; x++, i += 2) weights[i] = fill;
  for (let y = 0, i = 0; y < 4; y++, i = (y & 1) ? i + 1 : i - 1) for (let x = 0; x < 4; x++, i += 2, bits >>>= 2) weights[i] = STANDARD_WEIGHT[bits & 3]!;
  weights[0] = (weights[0]! + 3) & 8;
  if (d[p]! & 1) weights[20] = (weights[20]! + 3) & 8;
  return { weights, punch };
}

/**
 * Decode PVRTC1 (2bpp or 4bpp, RGB or RGBA) to straight RGBA8. The format requires power-of-two block counts in
 * both dimensions (PVRTC1 textures are square or power-of-two rectangles); anything else is rejected.
 */
export function decodePvrtc(bytes: Uint8Array, width: number, height: number, twoBpp: boolean): Uint8Array {
  const bw = twoBpp ? 8 : 4;
  const blocksX = Math.max(1, Math.ceil(width / bw)), blocksY = Math.max(1, Math.ceil(height / 4));
  if ((blocksX & (blocksX - 1)) || (blocksY & (blocksY - 1))) throw new RangeError("PVRTC1 requires power-of-two block counts in both dimensions");
  if (bytes.length < blocksX * blocksY * 8) throw new RangeError("PVRTC1 payload is truncated");
  const minDim = Math.min(blocksX, blocksY);
  const words: PvrtcWord[] = new Array(blocksX * blocksY);
  for (let i = 0; i < words.length; i++) words[i] = { ...pvrtcColors(bytes, i * 8), ...pvrtcWeights(bytes, i * 8, twoBpp) };
  const out = new Uint8Array(width * height * 4);
  const interpX = twoBpp ? [[4, 4, 0], [3, 5, 0], [2, 6, 0], [1, 7, 0], [0, 8, 0], [0, 7, 1], [0, 6, 2], [0, 5, 3]] : [[2, 2, 0], [1, 3, 0], [0, 4, 0], [0, 3, 1]];
  const interpY = [[2, 2, 0], [1, 3, 0], [0, 4, 0], [0, 3, 1]];
  // Neighbour lookups for the 2bpp interpolated weights: [neighbour index in the 3x3 window, texel offset].
  const POSYA = [[1, 24], [4, -8], [4, -8], [4, -8]], POSYB = [[4, 8], [4, 8], [4, 8], [7, -24]];
  const POSXL = [[3, 7], [4, -1], [4, -1], [4, -1], [4, -1], [4, -1], [4, -1], [4, -1]];
  const POSXR = [[4, 1], [4, 1], [4, 1], [4, 1], [4, 1], [4, 1], [4, 1], [5, -7]];
  const local: PvrtcWord[] = new Array(9);
  const ca = new Int32Array(4), cb = new Int32Array(4);
  for (let by = 0; by < blocksY; by++) for (let bx = 0; bx < blocksX; bx++) {
    const ys = [by === 0 ? blocksY - 1 : by - 1, by, by === blocksY - 1 ? 0 : by + 1];
    const xs = [bx === 0 ? blocksX - 1 : bx - 1, bx, bx === blocksX - 1 ? 0 : bx + 1];
    for (let cy = 0, c = 0; cy < 3; cy++) for (let cx = 0; cx < 3; cx++, c++) local[c] = words[mortonIndex(xs[cx]!, ys[cy]!, minDim)]!;
    const self = local[4]!;
    for (let y = 0, i = 0; y < 4; y++) for (let x = 0; x < bw; x++, i++) {
      ca.fill(0); cb.fill(0);
      for (let acy = 0, ac = 0; acy < 3; acy++) for (let acx = 0; acx < 3; acx++, ac++) {
        const w = interpX[x]![acx]! * interpY[y]![acy]!;
        if (!w) continue;
        const n = local[ac]!;
        for (let k = 0; k < 4; k++) { ca[k] += n.a[k]! * w; cb[k] += n.b[k]! * w; }
      }
      // Normalise the bilinear sum (weights total 16 for 4bpp, 32 for 2bpp) and expand 5-bit colour / 4-bit
      // alpha to 8 bits by bit replication.
      const shift = twoBpp ? 1 : 0;
      for (let k = 0; k < 3; k++) {
        ca[k] = (ca[k]! >> (1 + shift)) + (ca[k]! >> (6 + shift));
        cb[k] = (cb[k]! >> (1 + shift)) + (cb[k]! >> (6 + shift));
      }
      ca[3] = (ca[3]! >> shift) + (ca[3]! >> (4 + shift));
      cb[3] = (cb[3]! >> shift) + (cb[3]! >> (4 + shift));
      let weight = self.weights[i]!;
      if (twoBpp && weight < 0) {
        const at = (pos: readonly number[]) => local[pos[0]!]!.weights[i + pos[1]!]!;
        if (weight === -1) weight = (at(POSYA[y]!) + at(POSYB[y]!) + 1) >> 1;
        else if (weight === -2) weight = (at(POSXL[x]!) + at(POSXR[x]!) + 1) >> 1;
        else weight = (at(POSYA[y]!) + at(POSYB[y]!) + at(POSXL[x]!) + at(POSXR[x]!) + 2) >> 2;
        self.weights[i] = weight;
      }
      const px = bx * bw + x, py = by * 4 + y;
      if (px >= width || py >= height) continue;
      const o = (py * width + px) * 4;
      const mix = (k: number) => ((ca[k]! * (8 - weight) + cb[k]! * weight) / 8) | 0;
      out[o] = mix(0); out[o + 1] = mix(1); out[o + 2] = mix(2);
      out[o + 3] = (self.punch >> i) & 1 ? 0 : mix(3);
    }
  }
  return out;
}
