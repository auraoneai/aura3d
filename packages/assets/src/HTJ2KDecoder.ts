/**
 * Independently written HTJ2K (ITU-T T.814 | ISO/IEC 15444-15) decoder for OpenEXR's HTJ2K256 / HTJ2K32
 * compressors, which code every chunk as one JPEG 2000 Part 1 codestream through OpenJPH with fixed parameters:
 * one tile at the origin, one quality layer, the reversible 5/3 wavelet, HT code-blocks, the reversible colour
 * transform (RCT) when the chunk holds an R/G/B triple, and the binary-complement non-linearity (NLT type 3) for
 * half and float channels.
 *
 * Supported codestream subset (anything else is rejected with an error naming the feature):
 * - SIZ with zero image/tile offsets and a single tile; any component count, bit depth up to 38, any subsampling;
 * - COD/COC with the 5/3 reversible transform, HT code-blocks (style bit 0x40, optionally vertically causal),
 *   one layer, any progression order (with one precinct per resolution all five orders coincide on r/c), and default
 *   or whole-resolution precincts; SOP / EPH markers;
 * - QCD/QCC without quantisation (reversible); NLT type 3; CAP, CPF, TLM, PLM, PLT, COM and other segments skipped;
 * - several tile-parts of the single tile.
 * Code-blocks: the HT cleanup pass (MEL, VLC with the T.814 code tables, U-VLC with extensions, MagSgn), and the
 * SigProp and MagRef refinement passes, including placeholder passes. Magnitudes are kept in doubles, so the decode
 * is exact for every precision OpenEXR writes (up to Kmax = 38 for 32-bit channels).
 *
 * The bit-level procedures follow the standard; their arrangement mirrors OpenJPH 0.26.3 (BSD-2-Clause,
 * Copyright (c) 2019 Aous Naman, Kakadu Software, University of New South Wales), the codec OpenEXR uses, so a
 * decode is bit-identical to the OpenEXR reference library's.
 */
import { HT_VLC_TABLE0, HT_VLC_TABLE1 } from "./HTJ2KTables";

/** Decoder failure: corrupt or unsupported codestream. */
export class HTJ2KError extends Error {
  constructor(message: string) { super(`HTJ2K: ${message}`); this.name = "HTJ2KError"; }
}
function fail(message: string): never { throw new HTJ2KError(message); }

// ------------------------------------------------------------------ code tables (T.814 Annex C)

function buildVlc(rows: readonly number[]): Uint16Array {
  const out = new Uint16Array(1024);
  for (let i = 0; i < 1024; i++) {
    const cwd = i & 0x7f, cq = i >> 7;
    for (let j = 0; j < rows.length; j += 7) {
      const [c_q, rho, u_off, e_k, e_1, code, len] = rows.slice(j, j + 7) as [number, number, number, number, number, number, number];
      if (c_q === cq && code === (cwd & ((1 << len) - 1))) out[i] = (rho << 4) | (u_off << 3) | (e_k << 12) | (e_1 << 8) | len;
    }
  }
  return out;
}
let tables: { vlc0: Uint16Array; vlc1: Uint16Array; uvlc0: Uint16Array; uvlc1: Uint16Array; bias: Uint8Array } | undefined;
function codeTables() {
  if (tables) return tables;
  // U-VLC prefix decode (T.814 Table 3): index = next 3 bits; value = prefix length | suffix length << 2 | u_pfx << 5.
  const dec = [3 | (5 << 2) | (5 << 5), 1 | (1 << 5), 2 | (2 << 5), 1 | (1 << 5), 3 | (1 << 2) | (3 << 5), 1 | (1 << 5), 2 | (2 << 5), 1 | (1 << 5)];
  const uvlc0 = new Uint16Array(320), uvlc1 = new Uint16Array(256), bias = new Uint8Array(320);
  const pack = (tp: number, ts: number, s0: number, u0: number, u1: number) => tp | (ts << 3) | (s0 << 7) | (u0 << 10) | (u1 << 13);
  for (let i = 0; i < 320; i++) {
    const mode = i >> 6;
    let vlc = i & 0x3f;
    if (mode === 0) continue;
    if (mode <= 2) {
      const d = dec[vlc & 7]!;
      const tp = d & 3, ts = (d >> 2) & 7;
      uvlc0[i] = pack(tp, ts, mode === 1 ? ts : 0, mode === 1 ? d >> 5 : 0, mode === 1 ? 0 : d >> 5);
    } else if (mode === 3) {
      const d0 = dec[vlc & 7]!; vlc >>= d0 & 3;
      const d1 = dec[vlc & 7]!;
      if ((d0 & 3) === 3) {
        // u_q0 prefix "000"/"001" (u > 2): the second quad's u is 1 + one bit, without a prefix of its own.
        const s0 = (d0 >> 2) & 7;
        uvlc0[i] = pack((d0 & 3) + 1, s0, s0, d0 >> 5, (vlc & 1) + 1);
        bias[i] = 4;
      } else {
        const s0 = (d0 >> 2) & 7;
        uvlc0[i] = pack((d0 & 3) + (d1 & 3), s0 + ((d1 >> 2) & 7), s0, d0 >> 5, d1 >> 5);
      }
    } else {
      // Both u_off set and the MEL u-pair event is 1: both u values are at least 3 (offset 2 + 1).
      const d0 = dec[vlc & 7]!; vlc >>= d0 & 3;
      const d1 = dec[vlc & 7]!;
      const s0 = (d0 >> 2) & 7;
      uvlc0[i] = pack((d0 & 3) + (d1 & 3), s0 + ((d1 >> 2) & 7), s0, (d0 >> 5) + 2, (d1 >> 5) + 2);
      bias[i] = 10;
    }
  }
  for (let i = 0; i < 256; i++) {
    const mode = i >> 6;
    let vlc = i & 0x3f;
    if (mode === 0) continue;
    if (mode <= 2) {
      const d = dec[vlc & 7]!;
      const tp = d & 3, ts = (d >> 2) & 7;
      uvlc1[i] = pack(tp, ts, mode === 1 ? ts : 0, mode === 1 ? d >> 5 : 0, mode === 1 ? 0 : d >> 5);
    } else {
      const d0 = dec[vlc & 7]!; vlc >>= d0 & 3;
      const d1 = dec[vlc & 7]!;
      const s0 = (d0 >> 2) & 7;
      uvlc1[i] = pack((d0 & 3) + (d1 & 3), s0 + ((d1 >> 2) & 7), s0, d0 >> 5, d1 >> 5);
    }
  }
  tables = { vlc0: buildVlc(HT_VLC_TABLE0), vlc1: buildVlc(HT_VLC_TABLE1), uvlc0, uvlc1, bias };
  return tables;
}

// ------------------------------------------------------------------ bit readers

const POW2 = Array.from({ length: 64 }, (_, i) => 2 ** i);

/** MEL bitstream: forward, MSB first; a byte after 0xFF carries 7 bits; the last byte shares its low nibble with VLC. */
class MelDecoder {
  private pos: number; private left: number; private cur = 0; private avail = 0; private unstuff = false;
  private k = 0; private zeros = 0; private one = false;
  private static readonly E = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 4, 5];
  constructor(private readonly data: Uint8Array, start: number, size: number) { this.pos = start; this.left = size; }
  private bit(): number {
    if (this.avail === 0) {
      let d = 0xff;
      if (this.left > 0) { d = this.data[this.pos++]!; if (this.left === 1) d |= 0x0f; this.left--; }
      this.cur = d; this.avail = this.unstuff ? 7 : 8; this.unstuff = d === 0xff;
    }
    return (this.cur >> --this.avail) & 1;
  }
  /** The next MEL event (T.814 7.3.3): runs of zeros, terminated or not by a one. */
  event(): number {
    for (;;) {
      if (this.zeros > 0) { this.zeros--; return 0; }
      if (this.one) { this.one = false; return 1; }
      const e = MelDecoder.E[this.k]!;
      if (this.bit()) { this.zeros = 1 << e; this.k = Math.min(this.k + 1, 12); }
      else {
        let run = 0;
        for (let i = 0; i < e; i++) run = (run << 1) | this.bit();
        this.zeros = run; this.one = true; this.k = Math.max(this.k - 1, 0);
      }
    }
  }
}

/** LSB-first readers. `backward` walks bytes from the end (VLC, MagRef); `fill` is fed past the end. */
class BitReader {
  private acc = 0; private bits = 0;
  constructor(private readonly data: Uint8Array, private pos: number, private left: number,
    private readonly backward: boolean, private readonly fill: number, private unstuff: boolean,
    /** Forward streams unstuff after 0xFF; backward streams after a byte above 0x8F when the next 7 LSBs are 1. */
    private readonly forwardRule: boolean) {}
  /** VLC starts with the upper nibble of its last byte. */
  static vlc(data: Uint8Array, lcup: number, scup: number): BitReader {
    const r = new BitReader(data, lcup - 3, scup - 2, true, 0, false, false);
    const d = data[lcup - 2]!;
    let nib = d >> 4;
    r.bits = (nib & 7) === 7 ? 3 : 4;
    if (r.bits === 3) nib &= 7;
    r.acc = nib; r.unstuff = (d | 0x0f) > 0x8f;
    return r;
  }
  private refill(): void {
    let d = this.fill;
    if (this.left > 0) { d = this.data[this.pos]!; this.pos += this.backward ? -1 : 1; this.left--; }
    let n = 8;
    if (this.forwardRule) { if (this.unstuff) { n = 7; d &= 0x7f; } this.unstuff = d === 0xff; }
    else { if (this.unstuff && (d & 0x7f) === 0x7f) { n = 7; d &= 0x7f; } this.unstuff = d > 0x8f; }
    this.acc += d * POW2[this.bits]!; this.bits += n;
  }
  peek(n: number): number {
    while (this.bits < n) this.refill();
    return this.acc % POW2[n]!;
  }
  advance(n: number): void {
    while (this.bits < n) this.refill();
    this.acc = Math.floor(this.acc / POW2[n]!); this.bits -= n;
  }
  read(n: number): number { const v = this.peek(n); this.advance(n); return v; }
}

const bitLength = (x: number): number => x < 4294967296 ? 32 - Math.clz32(x) : 32 + 32 - Math.clz32(Math.floor(x / 4294967296));
const popcount = (x: number): number => { x = x - ((x >>> 1) & 0x55555555); x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };

// ------------------------------------------------------------------ HT code-block decoding

/**
 * Decode one HT code-block into signed "Q" values: magnitude in units of 2^(p-2) of the cleanup bitplane p, with the
 * bin centre included (cleanup: 4u+2; SigProp: 3; MagRef: +-1), as OpenJPH's sample layout. Callers convert with
 * {@link dequantize}.
 */
export function decodeHTCodeblock(coded: Uint8Array, missingMsbs: number, passes: number, len1: number, len2: number,
  width: number, height: number, stripeCausal: boolean): Float64Array {
  const { vlc0, vlc1, uvlc0, uvlc1, bias } = codeTables();
  const out = new Float64Array(width * height);
  if (passes > 1 && len2 === 0) passes = 1;
  if (passes > 3) fail(`a code-block with ${passes} coding passes (more than one HT set) is not supported`);
  if (len1 < 2) fail("code-block cleanup segment is shorter than 2 bytes");
  const lcup = len1;
  const scup = (coded[lcup - 1]! << 4) + (coded[lcup - 2]! & 0xf);
  if (scup < 2 || scup > lcup || scup > 4079) fail("invalid MEL/VLC segment length");
  const mmsbp2 = missingMsbs + 2;
  const qw = Math.ceil(width / 2), qh = Math.ceil(height / 2);
  const stride = qw + 3;
  const qt = new Uint16Array((qh + 1) * stride); // quad info (rho, u_off, e_k, e_1, cwd_len) per quad
  const qu = new Uint16Array((qh + 1) * stride); // U (initial row) or u (other rows) per quad
  const at = (qy: number, qx: number) => qy * stride + qx;

  const mel = new MelDecoder(coded, lcup - scup, scup - 1);
  const vlc = BitReader.vlc(coded, lcup, scup);
  // Initial quad row.
  {
    let cq = 0;
    for (let x = 0, qx = 0; x < width; qx += 2) {
      let t0 = vlc0[cq + (vlc.peek(7))]!;
      if (cq === 0 && mel.event() === 0) t0 = 0;
      qt[at(0, qx)] = t0;
      x += 2;
      cq = ((t0 & 0x10) << 3) | ((t0 & 0xe0) << 2);
      vlc.advance(t0 & 7);
      let t1 = 0;
      if (x < width) {
        t1 = vlc0[cq + vlc.peek(7)]!;
        if (cq === 0 && mel.event() === 0) t1 = 0;
      }
      qt[at(0, qx + 1)] = t1;
      x += 2;
      cq = ((t1 & 0x10) << 3) | ((t1 & 0xe0) << 2);
      vlc.advance(t1 & 7);
      let mode = ((t0 & 8) << 3) | ((t1 & 8) << 4);
      if (mode === 0xc0 && mel.event() === 1) mode += 0x40;
      const idx = mode + vlc.peek(6);
      let entry = uvlc0[idx]!;
      const b = bias[idx]!;
      vlc.advance(entry & 7); entry >>= 3;
      let len = entry & 0xf;
      const tmp = vlc.read(len);
      entry >>= 4; len = entry & 7; entry >>= 3;
      let u0 = (entry & 7) + (tmp & ((1 << len) - 1));
      let u1 = (entry >> 3) + (tmp >> len);
      if (u0 - (b & 3) > 32) u0 += vlc.read(4) << 2;
      if (u1 - (b >> 2) > 32) u1 += vlc.read(4) << 2;
      qu[at(0, qx)] = u0 + 1; // kappa = 1 in the initial row
      qu[at(0, qx + 1)] = u1 + 1;
    }
  }
  // Other quad rows (contexts from the row above, T.814 eqn 2).
  for (let qy = 1; qy < qh; qy++) {
    let cq = 0;
    const above = (qx: number) => qt[at(qy - 1, qx)]!;
    for (let x = 0, qx = 0; x < width; qx += 2) {
      cq |= (above(qx) & 0xa0) << 2;
      cq |= (above(qx + 1) & 0x20) << 4;
      let t0 = vlc1[cq + vlc.peek(7)]!;
      if (cq === 0 && mel.event() === 0) t0 = 0;
      qt[at(qy, qx)] = t0;
      x += 2;
      cq = ((t0 & 0x40) << 2) | ((t0 & 0x80) << 1);
      cq |= above(qx) & 0x80;
      cq |= (above(qx + 1) & 0xa0) << 2;
      cq |= (above(qx + 2) & 0x20) << 4;
      vlc.advance(t0 & 7);
      let t1 = 0;
      if (x < width) {
        t1 = vlc1[cq + vlc.peek(7)]!;
        if (cq === 0 && mel.event() === 0) t1 = 0;
      }
      qt[at(qy, qx + 1)] = t1;
      x += 2;
      cq = ((t1 & 0x40) << 2) | ((t1 & 0x80) << 1);
      cq |= above(qx + 1) & 0x80;
      vlc.advance(t1 & 7);
      const mode = ((t0 & 8) << 3) | ((t1 & 8) << 4);
      let entry = uvlc1[mode + vlc.peek(6)]!;
      vlc.advance(entry & 7); entry >>= 3;
      let len = entry & 0xf;
      const tmp = vlc.read(len);
      entry >>= 4; len = entry & 7; entry >>= 3;
      let u0 = (entry & 7) + (tmp & ((1 << len) - 1));
      let u1 = (entry >> 3) + (tmp >> len);
      if (u0 > 32) u0 += vlc.read(4) << 2;
      if (u1 > 32) u1 += vlc.read(4) << 2;
      qu[at(qy, qx)] = u0;
      qu[at(qy, qx + 1)] = u1;
    }
  }

  // MagSgn: magnitudes and signs of significant samples, quad by quad.
  const magsgn = new BitReader(coded, 0, lcup - scup, false, 0xff, false, true);
  let vAbove = new Float64Array(width + 4); // v_n of the bottom sample per column of the previous quad row
  let vHere = new Float64Array(width + 4);
  const sample = (inf: number, bit: number, U: number): { q: number; v: number } => {
    if (!(inf & (1 << (4 + bit)))) return { q: 0, v: 0 };
    const m = U - ((inf >> (12 + bit)) & 1);
    const ms = magsgn.peek(Math.max(m, 1));
    magsgn.advance(m);
    const sign = ms % 2; // the sign is the first MagSgn bit, even when m is 0
    const v = (m > 0 ? ms % POW2[m]! : 0) + ((inf >> (8 + bit)) & 1) * POW2[m]!;
    const vn = v % 2 === 1 ? v : v + 1; // bin centre
    const q = (vn + 2) * 2;
    return { q: sign ? -q : q, v: vn };
  };
  for (let qy = 0; qy < qh; qy++) {
    vHere.fill(0);
    const y = qy * 2;
    for (let qx = 0; qx < qw; qx++) {
      const inf = qt[at(qy, qx)]!;
      let U = qu[at(qy, qx)]!;
      if (qy > 0) {
        let gamma = inf & 0xf0; gamma &= gamma - 0x10;
        const x0 = qx * 2;
        const emax = bitLength(Math.max(vAbove[x0]!, vAbove[x0 + 1]!, vAbove[x0 + 2]!, vAbove[x0 + 3]!, 2)) - 1;
        U += gamma ? emax : 1;
      }
      if (U > mmsbp2) fail("code-block magnitude exponent exceeds its missing-MSB bound (corrupt codestream)");
      const x = qx * 2;
      for (let bit = 0; bit < 4; bit++) {
        const sx = x + (bit >> 1), sy = y + (bit & 1);
        if (sx >= width) break;
        const { q, v } = sample(inf, bit, U);
        if (sy < height) out[sy * width + sx] = q;
        if (bit & 1) vHere[sx + 1] = v; // bottom samples feed the next row's exponent context
      }
    }
    // OpenJPH keeps v_n pairs as (right column of quad k-1, left column of quad k); vAbove[c+1] is column c.
    const t = vAbove; vAbove = vHere; vHere = t;
  }

  if (passes > 1) {
    // Cleanup significance per 4x4 group: bit (column * 4 + row).
    const groups = Math.ceil(width / 4) + 2, stripes = Math.ceil(height / 4) + 1;
    const sigma = new Uint16Array(groups * stripes);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (out[y * width + x] !== 0) sigma[(y >> 2) * groups + (x >> 2)] |= 1 << (((x & 3) << 2) | (y & 3));
    }
    const sig32 = (stripe: number, g: number) => (sigma[stripe * groups + g]! | (sigma[stripe * groups + g + 1]! << 16)) >>> 0;
    // SigProp (T.814 7.4).
    const prevRow = new Uint16Array(groups + 1);
    const spp = new BitReader(coded, lcup, len2, false, 0, false, true);
    for (let y = 0; y < height; y += 4) {
      let pattern = 0xffff;
      if (height - y < 4) { pattern = 0x7777; if (height - y < 3) { pattern = 0x3333; if (height - y < 2) pattern = 0x1111; } }
      let prev = 0;
      const stripe = y >> 2;
      for (let x = 0, g = 0; x < width; x += 4, g++) {
        const s = Math.max(x + 4 - width, 0);
        pattern = pattern >>> (s * 4);
        const ps = (prevRow[g]! | (prevRow[g + 1]! << 16)) >>> 0;
        const ns = sig32(stripe + 1, g);
        let u = (ps & 0x88888888) >>> 3;
        if (!stripeCausal) u = (u | ((ns & 0x11111111) << 3)) >>> 0;
        const cs = sig32(stripe, g);
        let mbr = (cs | ((cs & 0x77777777) << 1) | ((cs & 0xeeeeeeee) >>> 1) | u) >>> 0;
        const t = mbr;
        mbr = (mbr | (t << 4) | (t >>> 4) | (prev >>> 12)) >>> 0;
        mbr &= pattern; mbr &= ~cs;
        let newSig = mbr >>> 0;
        if (newSig) {
          let cwd = spp.peek(32);
          let cnt = 0;
          const inv = ~cs & pattern;
          let colMask = 0xf;
          for (let i = 0; i < 16; i += 4, colMask <<= 4) {
            if ((colMask & newSig) === 0) continue;
            let sampleMask = 0x1111 & colMask;
            const masks = [0x33, 0x76, 0xec, 0xc8];
            for (let r = 0; r < 4; r++, sampleMask <<= 1) {
              if (newSig & sampleMask) {
                newSig &= ~sampleMask;
                if (cwd % 2) newSig |= (masks[r]! << i) & inv;
                cwd = Math.floor(cwd / 2); cnt++;
              }
            }
          }
          if (newSig) {
            colMask = 0xf;
            for (let c = 0; c < 4; c++, colMask <<= 4) {
              if ((colMask & newSig) === 0) continue;
              let sampleMask = 0x1111 & colMask;
              for (let r = 0; r < 4; r++, sampleMask <<= 1) {
                if (newSig & sampleMask) {
                  const sx = x + c, sy = y + r;
                  if (sx < width && sy < height) out[sy * width + sx] = cwd % 2 ? -3 : 3;
                  cwd = Math.floor(cwd / 2); cnt++;
                }
              }
            }
          }
          spp.advance(cnt);
        }
        newSig = (newSig | cs) >>> 0;
        prevRow[g] = newSig & 0xffff;
        const t2 = newSig;
        newSig = (newSig | ((t2 & 0x7777) << 1) | ((t2 & 0xeeee) >>> 1)) >>> 0;
        prev = ((newSig | u) & 0xf000) >>> 0;
      }
    }
    if (passes > 2) {
      // MagRef (T.814 7.5): one bit per sample that was significant in the cleanup pass, read backwards.
      const mrp = new BitReader(coded, lcup + len2 - 1, len2, true, 0, true, false);
      for (let y = 0; y < height; y += 4) {
        const stripe = y >> 2;
        for (let i = 0; i < width; i += 8) {
          let cwd = mrp.peek(32);
          const sig = sig32(stripe, i >> 2);
          if (sig) {
            let colMask = 0xf;
            for (let j = 0; j < 8; j++, colMask = (colMask << 4) >>> 0) {
              if (!(sig & colMask)) continue;
              let sampleMask = (0x11111111 & colMask) >>> 0;
              for (let k = 0; k < 4; k++, sampleMask = (sampleMask << 1) >>> 0) {
                if (sig & sampleMask) {
                  const idx = (y + k) * width + i + j;
                  const q = out[idx]!;
                  const refined = Math.abs(q) + (cwd % 2 ? 1 : -1);
                  out[idx] = q < 0 ? -refined : refined;
                  cwd = Math.floor(cwd / 2);
                }
              }
            }
          }
          mrp.advance(popcount(sig));
        }
      }
    }
  }
  return out;
}

/** Reversible reconstruction: integer sample = sign * floor(|Q| * 2^(Kmax - P - 3)). */
export function dequantize(q: Float64Array, kMax: number, missingMsbs: number, out: Float64Array, outOffset: number, outStride: number, width: number, height: number): void {
  const scale = 2 ** (kMax - missingMsbs - 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = q[y * width + x]!;
    if (v === 0) continue;
    const m = Math.floor(Math.abs(v) * scale);
    out[outOffset + y * outStride + x] = v < 0 ? -m : m;
  }
}

// ------------------------------------------------------------------ codestream

interface Siz { width: number; height: number; comps: { depth: number; signed: boolean; xs: number; ys: number }[] }
interface CodingStyle { levels: number; xcb: number; ycb: number; style: number; transform: number; precincts?: number[] }

class ByteReader {
  constructor(readonly b: Uint8Array, public pos = 0) {}
  u8() { if (this.pos >= this.b.length) fail("codestream is truncated"); return this.b[this.pos++]!; }
  u16() { return (this.u8() << 8) | this.u8(); }
  u32() { return ((this.u16() * 65536) + this.u16()); }
}

/** Decoded components of one HTJ2K codestream: reconstructed integer samples per component, rows top first. */
export interface HTJ2KImage {
  readonly components: readonly { readonly width: number; readonly height: number; readonly depth: number; readonly signed: boolean; readonly data: Float64Array }[];
}

/** Decode a JPEG 2000 codestream (SOC ... EOC) of the subset OpenEXR's HT compressor writes. */
export function decodeHTJ2KCodestream(bytes: Uint8Array, maxSamples = 1 << 26): HTJ2KImage {
  const r = new ByteReader(bytes);
  if (r.u16() !== 0xff4f) fail("missing SOC marker");
  let siz: Siz | undefined;
  let cod: (CodingStyle & { sop: boolean; eph: boolean; progression: number; layers: number; mct: number }) | undefined;
  const coc = new Map<number, CodingStyle>();
  let qcd: { guard: number; exps: number[] } | undefined;
  const qcc = new Map<number, { guard: number; exps: number[] }>();
  const nlt = new Map<number, number>();
  let nltAll: number | undefined;
  const tileData: Uint8Array[] = [];
  const readSP = (seg: ByteReader, scod: number): CodingStyle => {
    const levels = seg.u8(), xcb = seg.u8() + 2, ycb = seg.u8() + 2, style = seg.u8(), transform = seg.u8();
    const precincts = scod & 1 ? Array.from({ length: levels + 1 }, () => seg.u8()) : undefined;
    return { levels, xcb, ycb, style, transform, ...(precincts ? { precincts } : {}) };
  };
  const readQ = (seg: ByteReader, end: number) => {
    const sq = seg.u8(), style = sq & 0x1f;
    if (style !== 0) fail("quantised (irreversible) sub-bands are not supported; OpenEXR HTJ2K is reversible");
    const exps: number[] = [];
    while (seg.pos < end) exps.push(seg.u8() >> 3);
    return { guard: sq >> 5, exps };
  };
  const compIndex = (seg: ByteReader) => (siz && siz.comps.length > 256 ? seg.u16() : seg.u8());
  for (;;) {
    const marker = r.u16();
    if (marker === 0xffd9) break; // EOC
    if (marker === 0xff90) {
      // SOT: one tile, possibly in several tile-parts.
      const start = r.pos - 2;
      r.u16(); const isot = r.u16(), psot = r.u32(); r.u8(); r.u8();
      if (isot !== 0) fail("more than one tile is not supported");
      // Tile-part header: COD/COC/QCD/QCC may be overridden here; skip everything up to SOD.
      for (;;) {
        const m = r.u16();
        if (m === 0xff93) break;
        const len = r.u16(), end = r.pos + len - 2;
        const seg = new ByteReader(bytes.subarray(0, end), r.pos);
        if (m === 0xff52) { const scod = seg.u8(); seg.u8(); seg.u16(); seg.u8(); cod = { ...cod!, ...readSP(seg, scod) }; }
        else if (m === 0xff5c) qcd = readQ(seg, end);
        r.pos = end;
      }
      const end = psot === 0 ? bytes.length - 2 : start + psot;
      if (end > bytes.length) fail("tile-part extends past the codestream");
      tileData.push(bytes.subarray(r.pos, end));
      r.pos = end;
      if (psot === 0) break;
      continue;
    }
    const len = r.u16(), end = r.pos + len - 2;
    if (end > bytes.length) fail("marker segment extends past the codestream");
    const seg = new ByteReader(bytes.subarray(0, end), r.pos);
    switch (marker) {
      case 0xff51: { // SIZ
        seg.u16();
        const xsiz = seg.u32(), ysiz = seg.u32(), xo = seg.u32(), yo = seg.u32(), xt = seg.u32(), yt = seg.u32(), xto = seg.u32(), yto = seg.u32();
        if (xo || yo || xto || yto) fail("image or tile offsets are not supported");
        if (xt < xsiz || yt < ysiz) fail("more than one tile is not supported");
        const n = seg.u16();
        const comps = Array.from({ length: n }, () => { const s = seg.u8(); return { depth: (s & 0x7f) + 1, signed: (s & 0x80) !== 0, xs: seg.u8(), ys: seg.u8() }; });
        if (comps.some((c) => c.depth > 38 || c.xs < 1 || c.ys < 1)) fail("component depth above 38 bits or invalid subsampling");
        if (xsiz * ysiz > maxSamples) fail("image exceeds the sample limit");
        siz = { width: xsiz, height: ysiz, comps };
        break;
      }
      case 0xff52: { // COD
        const scod = seg.u8(), progression = seg.u8(), layers = seg.u16(), mct = seg.u8();
        cod = { ...readSP(seg, scod), sop: (scod & 2) !== 0, eph: (scod & 4) !== 0, progression, layers, mct };
        break;
      }
      case 0xff53: { const c = compIndex(seg); const scoc = seg.u8(); coc.set(c, readSP(seg, scoc)); break; }
      case 0xff5c: qcd = readQ(seg, end); break;
      case 0xff5d: { const c = compIndex(seg); qcc.set(c, readQ(seg, end)); break; }
      case 0xff76: { // NLT
        const c = seg.u16(); seg.u8(); const type = seg.u8();
        if (type !== 0 && type !== 3) fail(`non-linearity type ${type} is not supported`);
        if (c === 0xffff) nltAll = type; else nlt.set(c, type);
        break;
      }
      default: break; // CAP, CPF, TLM, PLM, CRG, COM and others carry nothing this decoder needs.
    }
    r.pos = end;
  }
  if (!siz || !cod || !qcd) fail("codestream lacks SIZ, COD or QCD");
  const sizV: Siz = siz, codV = cod;
  if (codV.layers !== 1) fail(`${codV.layers} quality layers are not supported`);
  const data = concat(tileData);
  const tcomps = sizV.comps.map((c, ci) => {
    const style = coc.get(ci) ?? codV;
    if (style.transform !== 1) fail("only the reversible 5/3 wavelet is supported");
    if ((style.style & 0x40) === 0 || (style.style & 0x80)) fail("only HT code-blocks are supported (no Part 1 or mixed blocks)");
    if (style.style & 0x37) fail(`code-block style 0x${style.style.toString(16)} options are not supported`);
    const q = qcc.get(ci) ?? qcd;
    if (q.exps.length < 3 * style.levels + 1) fail("QCD lists fewer sub-bands than decomposition levels");
    const width = Math.ceil(sizV.width / c.xs), height = Math.ceil(sizV.height / c.ys);
    const D = style.levels;
    const resolutions = Array.from({ length: D + 1 }, (_, res) => {
      const scale = 2 ** (D - res);
      const rw = Math.ceil(width / scale), rh = Math.ceil(height / scale);
      if (style.precincts) {
        const pp = style.precincts[res]!;
        if (2 ** (pp & 0xf) < rw || 2 ** (pp >> 4) < rh) fail("user-defined precinct partitions are not supported");
      }
      const level = res === 0 ? D : D - res + 1;
      const bandDefs = res === 0 ? [{ xo: 0, yo: 0, index: 0 }] : [{ xo: 1, yo: 0, index: 3 * (D - level) + 1 }, { xo: 0, yo: 1, index: 3 * (D - level) + 2 }, { xo: 1, yo: 1, index: 3 * (D - level) + 3 }];
      const xcb = res === 0 ? style.xcb : style.xcb, ycb = style.ycb;
      const bands = bandDefs.map(({ xo, yo, index }) => {
        const bw = Math.ceil((width - (res === 0 ? 0 : 2 ** (level - 1) * xo)) / 2 ** level);
        const bh = Math.ceil((height - (res === 0 ? 0 : 2 ** (level - 1) * yo)) / 2 ** level);
        const w = Math.max(0, res === 0 ? Math.ceil(width / 2 ** D) : bw), h = Math.max(0, res === 0 ? Math.ceil(height / 2 ** D) : bh);
        const cbw = 2 ** xcb, cbh = 2 ** ycb;
        const nx = w ? Math.ceil(w / cbw) : 0, ny = h ? Math.ceil(h / cbh) : 0;
        return { w, h, nx, ny, cbw, cbh, kMax: q.guard + q.exps[index]! - 1, coeff: new Float64Array(w * h) };
      });
      return { rw, rh, bands };
    });
    return { width, height, D, resolutions, stripeCausal: (style.style & 0x08) !== 0, depth: c.depth, signed: c.signed, nlt: nlt.get(ci) ?? nltAll ?? 0 };
  });

  // Packets: one layer, one precinct per resolution. LRCP / RLCP / RPCL iterate resolution then component;
  // PCRL / CPRL component then resolution.
  const maxRes = Math.max(...tcomps.map((c) => c.D)) + 1;
  const order: [number, number][] = [];
  if (codV.progression <= 2) { for (let res = 0; res < maxRes; res++) for (let c = 0; c < tcomps.length; c++) if (res <= tcomps[c]!.D) order.push([res, c]); }
  else if (codV.progression <= 4) { for (let c = 0; c < tcomps.length; c++) for (let res = 0; res <= tcomps[c]!.D; res++) order.push([res, c]); }
  else fail(`progression order ${codV.progression} is unknown`);
  let pos = 0;
  for (const [res, ci] of order) {
    const comp = tcomps[ci]!;
    const bands = comp.resolutions[res]!.bands;
    if (codV.sop && data[pos] === 0xff && data[pos + 1] === 0x91) pos += 6;
    const hdr = new PacketHeaderReader(data, pos);
    const blocks: { band: (typeof bands)[number]; bx: number; by: number; mm: number; passes: number; len1: number; len2: number }[] = [];
    let present: boolean | undefined;
    for (const band of bands) {
      if (!band.nx || !band.ny) continue;
      if (present === undefined) { present = hdr.bit() === 1; if (!present) break; }
      const levels = 1 + Math.max(log2ceil(band.nx), log2ceil(band.ny));
      const inc = new TagTree(band.nx, band.ny, levels), zbp = new TagTree(band.nx, band.ny, levels);
      for (let by = 0; by < band.ny; by++) for (let bx = 0; bx < band.nx; bx++) {
        if (!inc.included(bx, by, hdr)) continue;
        let mm = zbp.value(bx, by, hdr);
        if (mm > band.kMax) fail("missing MSBs exceed Kmax (corrupt packet header)");
        let passes = 1;
        if (hdr.bit()) {
          passes = 2;
          if (hdr.bit()) {
            let b = hdr.bits(2); passes = 3 + b;
            if (b === 3) { b = hdr.bits(5); passes = 6 + b; if (b === 31) passes = 37 + hdr.bits(7); }
          }
        }
        const placeholder = Math.floor((passes - 1) / 3);
        mm += placeholder;
        passes -= placeholder * 3;
        let lblock = 3;
        while (hdr.bit()) lblock++;
        const len1 = hdr.bits(lblock + bitLength(placeholder + 1) - 1);
        if (len1 < 2) fail("HT cleanup segment shorter than 2 bytes");
        const len2 = passes > 1 ? hdr.bits(lblock + (passes > 2 ? 1 : 0)) : 0;
        blocks.push({ band, bx, by, mm, passes, len1, len2 });
      }
    }
    if (present === undefined) hdr.bit(); // a packet whose bands are all empty still carries its empty bit
    pos = hdr.terminate();
    if (codV.eph) { if (data[pos] !== 0xff || data[pos + 1] !== 0x92) fail("expected EPH marker"); pos += 2; }
    for (const blk of blocks) {
      const n = blk.len1 + blk.len2;
      if (pos + n > data.length) fail("code-block data extends past the tile");
      const band = blk.band;
      const x0 = blk.bx * band.cbw, y0 = blk.by * band.cbh;
      const w = Math.min(band.cbw, band.w - x0), h = Math.min(band.cbh, band.h - y0);
      const q = decodeHTCodeblock(data.subarray(pos, pos + n), blk.mm, blk.passes, blk.len1, blk.len2, w, h, comp.stripeCausal);
      dequantize(q, band.kMax, blk.mm, band.coeff, y0 * band.w + x0, band.w, w, h);
      pos += n;
    }
  }

  // Inverse 5/3 DWT, resolution by resolution.
  const images = tcomps.map((comp) => {
    const ll = comp.resolutions[0]!.bands[0]!;
    let cur: Float64Array = ll.coeff, cw = ll.w, ch = ll.h;
    for (let res = 1; res <= comp.D; res++) {
      const { rw, rh, bands: [hl, lh, hh] } = comp.resolutions[res]!;
      cur = synthesize2D(cur, cw, ch, hl!.coeff, lh!.coeff, hh!.coeff, rw, rh);
      cw = rw; ch = rh;
    }
    return { width: comp.width, height: comp.height, data: cur, depth: comp.depth, signed: comp.signed, nlt: comp.nlt };
  });
  // Inverse RCT, then the per-component output conversion (OpenJPH tile::pull).
  if (codV.mct === 1) {
    if (images.length < 3) fail("RCT requires three components");
    const [y, cb, cr] = images;
    for (let i = 0; i < y!.data.length; i++) {
      const g = y!.data[i]! - Math.floor((cb!.data[i]! + cr!.data[i]!) / 4);
      const rr = cr!.data[i]! + g, bb = cb!.data[i]! + g;
      y!.data[i] = rr; cb!.data[i] = g; cr!.data[i] = bb;
    }
  }
  for (const img of images) {
    const shift = 2 ** (img.depth - 1);
    const d = img.data;
    if (img.signed && img.nlt === 3) { for (let i = 0; i < d.length; i++) if (d[i]! < 0) d[i] = -d[i]! - (shift + 1); }
    else if (!img.signed) for (let i = 0; i < d.length; i++) d[i] = d[i]! + shift;
  }
  return { components: images.map(({ width, height, depth, signed, data: samples }) => ({ width, height, depth, signed, data: samples })) };
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const log2ceil = (x: number) => { let n = 0; while ((1 << n) < x) n++; return n; };

/** Packet header bits: MSB first; after a 0xFF byte the next byte carries 7 bits (Part 1 B.10.1). */
class PacketHeaderReader {
  private cur = 0; private avail = 0; private unstuff = false;
  constructor(private readonly data: Uint8Array, private pos: number) {}
  bit(): number {
    if (this.avail === 0) {
      if (this.pos >= this.data.length) fail("packet header is truncated");
      const t = this.data[this.pos++]!;
      this.cur = t; this.avail = this.unstuff ? 7 : 8; this.unstuff = t === 0xff;
    }
    return (this.cur >> --this.avail) & 1;
  }
  bits(n: number): number { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + this.bit(); return v; }
  /** Byte-align: a header ending in 0xFF is followed by one stuffing byte. */
  terminate(): number { if (this.unstuff) this.pos++; return this.pos; }
}

/** Tag trees for inclusion (single layer) and missing MSBs, laid out as OpenJPH's. */
class TagTree {
  private readonly value_: Uint32Array[]; private readonly known: Uint8Array[];
  constructor(private readonly w: number, private readonly h: number, private readonly levels: number) {
    this.value_ = []; this.known = [];
    for (let l = 0; l <= levels; l++) {
      const lw = Math.max(1, Math.ceil(w / 2 ** l)), lh = Math.max(1, Math.ceil(h / 2 ** l));
      this.value_.push(new Uint32Array(lw * lh)); this.known.push(new Uint8Array(lw * lh));
    }
  }
  private idx(x: number, y: number, l: number) { return (x >> l) + (y >> l) * Math.ceil(this.w / 2 ** l); }
  /** Inclusion in layer 0: walk from the root; a 0 bit at any node excludes the block. */
  included(x: number, y: number, hdr: PacketHeaderReader): boolean {
    for (let cl = this.levels; cl > 0; cl--) {
      const l = cl - 1, i = this.idx(x, y, l);
      if (this.value_[l]![i] === 1) return false;
      if (!this.known[l]![i]) {
        const bit = hdr.bit();
        this.value_[l]![i] = 1 - bit; this.known[l]![i] = 1;
        if (bit === 0) return false;
      }
    }
    return true;
  }
  /** Full tag-tree value (number of missing MSBs). */
  value(x: number, y: number, hdr: PacketHeaderReader): number {
    let v = 0;
    for (let lp1 = this.levels; lp1 > 0; lp1--) {
      const cur = lp1 - 1;
      v = this.value_[lp1]![lp1 === this.levels ? 0 : this.idx(x, y, lp1)]!;
      const i = this.idx(x, y, cur);
      if (!this.known[cur]![i]) {
        let bit = 0;
        while (bit === 0) { bit = hdr.bit(); v += 1 - bit; }
        this.value_[cur]![i] = v; this.known[cur]![i] = 1;
      }
    }
    return this.value_[0]![this.idx(x, y, 0)]!;
  }
}

/** 1D reversible 5/3 synthesis of a signal starting at an even coordinate (Part 1 F.3.8, OpenJPH lifting). */
function synthesize1D(low: Float64Array, high: Float64Array, n: number, out: Float64Array): void {
  if (n === 1) { out[0] = low[0]!; return; }
  const nl = (n + 1) >> 1, nh = n >> 1;
  const L = low, H = high;
  for (let i = 0; i < nl; i++) {
    const a = H[Math.max(i - 1, 0)]!, b = H[Math.min(i, nh - 1)]!;
    L[i] = L[i]! - Math.floor((2 + a + b) / 4);
  }
  for (let i = 0; i < nh; i++) {
    const a = L[i]!, b = L[Math.min(i + 1, nl - 1)]!;
    H[i] = H[i]! + Math.floor((a + b) / 2);
  }
  for (let i = 0; i < nl; i++) out[2 * i] = L[i]!;
  for (let i = 0; i < nh; i++) out[2 * i + 1] = H[i]!;
}

/** 2D synthesis: horizontal on the low and high rows, then vertical (2D_SR, Part 1 F.3.2). */
function synthesize2D(ll: Float64Array, lw: number, lh: number, hl: Float64Array, lhBand: Float64Array, hh: Float64Array, w: number, h: number): Float64Array {
  const wl = (w + 1) >> 1, wh = w >> 1, hlRows = (h + 1) >> 1, hhRows = h >> 1;
  if (lw !== wl || lh !== hlRows) fail("sub-band sizes are inconsistent");
  const rows = new Float64Array(w * h);
  const lowBuf = new Float64Array(wl), highBuf = new Float64Array(wh), line = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const isLow = (y & 1) === 0, r = y >> 1;
    if (isLow ? r >= hlRows : r >= hhRows) continue;
    for (let x = 0; x < wl; x++) lowBuf[x] = isLow ? ll[r * wl + x]! : lhBand[r * wl + x]!;
    for (let x = 0; x < wh; x++) highBuf[x] = isLow ? hl[r * wh + x]! : hh[r * wh + x]!;
    synthesize1D(lowBuf, highBuf, w, line);
    // Store low rows first, then high rows, for the vertical pass.
    rows.set(line, (isLow ? r : hlRows + r) * w);
  }
  const out = new Float64Array(w * h);
  const colLow = new Float64Array(hlRows), colHigh = new Float64Array(hhRows), col = new Float64Array(h);
  for (let x = 0; x < w; x++) {
    for (let r = 0; r < hlRows; r++) colLow[r] = rows[r * w + x]!;
    for (let r = 0; r < hhRows; r++) colHigh[r] = rows[(hlRows + r) * w + x]!;
    synthesize1D(colLow, colHigh, h, col);
    for (let y = 0; y < h; y++) out[y * w + x] = col[y]!;
  }
  return out;
}

/**
 * Decode one OpenEXR HTJ2K chunk (OpenEXRCore internal_ht: "HT" magic, big-endian payload length, channel map
 * mapping codestream component i to file channel map[i], then the codestream). Returns, per file channel, the
 * decoded raw sample words (half bits or 32-bit words) in row-major order.
 */
export function decodeEXRHTChunk(chunk: Uint8Array, channels: readonly { readonly width: number; readonly height: number; readonly bytes: 2 | 4 }[]): readonly Float64Array[] {
  if (chunk.length < 8 || chunk[0] !== 0x48 || chunk[1] !== 0x54) fail("chunk does not start with the OpenEXR HTJ2K header");
  const plen = ((chunk[2]! << 24) >>> 0) + (chunk[3]! << 16) + (chunk[4]! << 8) + chunk[5]!;
  if (plen < 2 || 6 + plen > chunk.length) fail("invalid HTJ2K chunk header length");
  const n = (chunk[6]! << 8) | chunk[7]!;
  if (n !== channels.length || 8 + 2 * n > 6 + plen) fail("HTJ2K channel map does not match the part's channels");
  const map = Array.from({ length: n }, (_, i) => (chunk[8 + 2 * i]! << 8) | chunk[9 + 2 * i]!);
  if (new Set(map).size !== n || map.some((f) => f >= n)) fail("HTJ2K channel map is not a permutation");
  const image = decodeHTJ2KCodestream(chunk.subarray(6 + plen));
  if (image.components.length !== n) fail("codestream component count differs from the channel count");
  const out: Float64Array[] = new Array(n);
  image.components.forEach((component, cs) => {
    const file = map[cs]!, ch = channels[file]!;
    if (component.width !== ch.width || component.height !== ch.height) fail(`component ${cs} is ${component.width}x${component.height}, channel expects ${ch.width}x${ch.height}`);
    if (component.depth !== ch.bytes * 8) fail(`component ${cs} has ${component.depth} bits for a ${ch.bytes * 8}-bit channel`);
    out[file] = component.data;
  });
  return out;
}
