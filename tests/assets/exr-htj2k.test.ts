/**
 * OpenEXR HTJ2K256 / HTJ2K32 decoding. Every fixture in fixtures/formats/exr-htj2k/ was written by OpenEXR 3.4.6
 * (tools/formats-fixtures/exr-htj2k.py) together with a `.ref.exr` holding the reference library's own decode stored
 * uncompressed. HTJ2K is lossless, so Aura's decode must match the reference sample words exactly: every chunk is
 * decoded with the Aura HT decoder and compared word for word with the reference planes, and parseEXR output of the
 * HT file must equal parseEXR output of the reference file. When `exrmaketiled` is installed, tiled htj2k256 and
 * htj2k32 copies are made by the reference tool and checked the same way.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseEXR } from "../../packages/assets/src/EXRLoader";
import { decodeEXRHTChunk, decodeHTCodeblock, decodeHTJ2KCodestream, HTJ2KError } from "../../packages/assets/src/HTJ2KDecoder";
import manifest from "../../fixtures/formats/exr-htj2k/manifest.json";

const dir = path.resolve(__dirname, "../../fixtures/formats/exr-htj2k");
const load = (file: string) => new Uint8Array(readFileSync(file));

interface Channel { name: string; type: number; xs: number; ys: number }
interface File { channels: Channel[]; x0: number; y0: number; width: number; height: number; compression: number; tile?: [number, number]; chunks: { x: number; y: number; w: number; h: number; data: Uint8Array }[] }

/** Minimal single-part, single-level EXR reader for the test oracle (independent of EXRLoader). */
function readEXR(bytes: Uint8Array): File {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 8;
  const str = () => { const s = p; while (bytes[p]) p++; return new TextDecoder().decode(bytes.subarray(s, p++)); };
  const channels: Channel[] = [];
  let box = [0, 0, 0, 0], compression = -1, tile: [number, number] | undefined;
  for (;;) {
    const name = str(); if (!name) break;
    str(); const size = view.getInt32(p, true); p += 4; const start = p;
    if (name === "channels") { while (bytes[p]) { const n = str(); channels.push({ name: n, type: view.getInt32(p, true), xs: view.getInt32(p + 8, true), ys: view.getInt32(p + 12, true) }); p += 16; } }
    if (name === "dataWindow") box = [0, 4, 8, 12].map((o) => view.getInt32(start + o, true));
    if (name === "compression") compression = bytes[start]!;
    if (name === "tiles") tile = [view.getUint32(start, true), view.getUint32(start + 4, true)];
    p = start + size;
  }
  const [x0, y0, x1, y1] = box as [number, number, number, number];
  const width = x1 - x0 + 1, height = y1 - y0 + 1;
  const lines = [1, 1, 1, 16, 32, 16, 32, 32, 32, 256, 256, 32][compression]!;
  const count = tile ? Math.ceil(width / tile[0]) * Math.ceil(height / tile[1]) : Math.ceil(height / lines);
  const chunks: File["chunks"] = [];
  for (let i = 0; i < count; i++) {
    let o = Number(view.getBigUint64(p + i * 8, true));
    if (tile) {
      const tx = view.getInt32(o, true), ty = view.getInt32(o + 4, true); o += 16;
      const size = view.getInt32(o, true);
      chunks.push({ x: tx * tile[0], y: ty * tile[1], w: Math.min(tile[0], width - tx * tile[0]), h: Math.min(tile[1], height - ty * tile[1]), data: bytes.subarray(o + 4, o + 4 + size) });
    } else {
      const y = view.getInt32(o, true) - y0, size = view.getInt32(o + 4, true);
      chunks.push({ x: 0, y, w: width, h: Math.min(lines, height - y), data: bytes.subarray(o + 8, o + 8 + size) });
    }
  }
  return { channels, x0, y0, width, height, compression, ...(tile ? { tile } : {}), chunks };
}
const samples = (start: number, n: number, s: number) => Math.max(0, Math.floor((start + n - 1) / s) - Math.ceil(start / s) + 1);

/** Full-image planes of sample words per channel; HT chunks go through the Aura HT decoder. */
function planes(file: File): Uint32Array[] {
  const out = file.channels.map((c) => new Uint32Array(samples(file.x0, file.width, c.xs) * samples(file.y0, file.height, c.ys)));
  for (const chunk of file.chunks) {
    const dims = file.channels.map((c) => ({ width: samples(file.x0 + chunk.x, chunk.w, c.xs), height: samples(file.y0 + chunk.y, chunk.h, c.ys), bytes: (c.type === 1 ? 2 : 4) as 2 | 4 }));
    const raw = dims.reduce((s, d) => s + d.width * d.height * d.bytes, 0);
    const words: (ArrayLike<number>)[] = dims.map((d) => new Float64Array(d.width * d.height));
    if (chunk.data.length < raw) {
      expect(file.compression === 10 || file.compression === 11).toBe(true);
      decodeEXRHTChunk(chunk.data, dims).forEach((plane, i) => { words[i] = plane; });
    } else {
      // Raw layout: per line, the channels sampled on that line in file order.
      const view = new DataView(chunk.data.buffer, chunk.data.byteOffset, chunk.data.byteLength);
      let o = 0;
      const rows = dims.map(() => 0);
      for (let y = 0; y < chunk.h; y++) file.channels.forEach((c, i) => {
        if ((file.y0 + chunk.y + y) % c.ys) return;
        const d = dims[i]!, plane = words[i] as Float64Array;
        for (let x = 0; x < d.width; x++, o += d.bytes) plane[rows[i]! * d.width + x] = d.bytes === 2 ? view.getUint16(o, true) : view.getUint32(o, true);
        rows[i]!++;
      });
    }
    file.channels.forEach((c, i) => {
      const d = dims[i]!, cw = samples(file.x0, file.width, c.xs);
      const ox = samples(file.x0, chunk.x, c.xs), oy = samples(file.y0, chunk.y, c.ys);
      for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) {
        const v = words[i]![y * d.width + x]!;
        out[i]![(oy + y) * cw + ox + x] = d.bytes === 2 ? v & 0xffff : v >>> 0;
      }
    });
  }
  return out;
}

async function expectBitIdentical(ht: Uint8Array, ref: Uint8Array) {
  const a = readEXR(ht), b = readEXR(ref);
  expect(a.compression === 10 || a.compression === 11).toBe(true);
  expect(b.compression).toBe(0);
  expect(a.channels).toEqual(b.channels);
  // At least one chunk must really be HT-coded (smaller than raw), or the comparison proves nothing.
  expect(a.chunks.some((c) => c.data[0] === 0x48 && c.data[1] === 0x54)).toBe(true);
  const pa = planes(a), pb = planes(b);
  pa.forEach((plane, i) => expect(Buffer.from(plane.buffer).equals(Buffer.from(pb[i]!.buffer)), a.channels[i]!.name).toBe(true));
  // End to end through the loader: identical output for the HT file and the reference decode.
  const buf = (u: Uint8Array) => u.slice().buffer as ArrayBuffer;
  const [da, db] = await Promise.all([parseEXR(buf(ht), { type: "float" }), parseEXR(buf(ref), { type: "float" })]);
  expect(da.width).toBe(db.width);
  expect(Buffer.from((da.data as Float32Array).buffer).equals(Buffer.from((db.data as Float32Array).buffer))).toBe(true);
}

describe("OpenEXR HTJ2K decode is bit-identical to the OpenEXR 3.4.6 reference decode", () => {
  const files = Object.keys(manifest).filter((f) => f.endsWith(".exr") && !f.endsWith(".ref.exr"));
  it("covers htj2k256 and htj2k32 fixtures", () => {
    expect(files.filter((f) => f.startsWith("ht256-")).length).toBeGreaterThanOrEqual(5);
    expect(files.filter((f) => f.startsWith("ht32-")).length).toBeGreaterThanOrEqual(5);
  });
  it.each(files)("%s", async (name) => {
    await expectBitIdentical(load(path.join(dir, name)), load(path.join(dir, name.replace(/\.exr$/, ".ref.exr"))));
  });

  const tool = spawnSync("exrmaketiled", ["-h"], { encoding: "utf8" }).error === undefined;
  it.runIf(tool).each(["htj2k256", "htj2k32"])("exrmaketiled -z %s tiled copies decode to the reference", async (codec) => {
    const tmp = mkdtempSync(path.join(tmpdir(), "aura-exr-ht-"));
    try {
      for (const source of ["ht256-rgba-float", "ht32-odd-mixed"]) {
        const ht = path.join(tmp, `${source}-${codec}.exr`), ref = path.join(tmp, `${source}-none.exr`);
        for (const [z, out] of [[codec, ht], ["none", ref]] as const) {
          const run = spawnSync("exrmaketiled", ["-z", z, "-t", "24", "20", path.join(dir, `${source}.ref.exr`), out], { encoding: "utf8" });
          expect(run.status, run.stderr).toBe(0);
        }
        // The tiled reference is uncompressed and tiled; readEXR handles both, so compare planes directly.
        const a = readEXR(load(ht)), b = readEXR(load(ref));
        expect(a.tile).toEqual([24, 20]);
        const pa = planes(a), pb = planes(b);
        pa.forEach((plane, i) => expect(Buffer.from(plane.buffer).equals(Buffer.from(pb[i]!.buffer))).toBe(true));
      }
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  });
});

describe("HTJ2K codestream guards", () => {
  const sample = () => {
    const file = readEXR(load(path.join(dir, "ht32-rgb-half.exr")));
    const chunk = file.chunks.find((c) => c.data[0] === 0x48)!.data;
    const plen = new DataView(chunk.buffer, chunk.byteOffset).getUint32(2);
    return { chunk, codestream: chunk.slice(6 + plen) };
  };
  it("rejects a bad chunk header, a bad channel map and truncated codestreams with named errors", () => {
    const { chunk, codestream } = sample();
    const dims = [{ width: 64, height: 32, bytes: 2 as const }, { width: 64, height: 32, bytes: 2 as const }, { width: 64, height: 32, bytes: 2 as const }];
    const bad = chunk.slice(); bad[0] = 0;
    expect(() => decodeEXRHTChunk(bad, dims)).toThrow(HTJ2KError);
    expect(() => decodeEXRHTChunk(chunk, dims.slice(0, 2))).toThrow(/channel map/);
    expect(() => decodeHTJ2KCodestream(codestream.subarray(0, 40))).toThrow(HTJ2KError);
    const noSoc = codestream.slice(); noSoc[1] = 0;
    expect(() => decodeHTJ2KCodestream(noSoc)).toThrow(/SOC/);
  });
  it("rejects irreversible quantisation and extra layers by name", () => {
    const { codestream } = sample();
    const find = (m: number) => { for (let i = 0; i + 1 < codestream.length; i++) if (codestream[i] === 0xff && codestream[i + 1] === m) return i; return -1; };
    const qcd = codestream.slice(); qcd[find(0x5c) + 4] = 2; // Sqcd style 2: scalar expounded
    expect(() => decodeHTJ2KCodestream(qcd)).toThrow(/irreversible/);
    const layers = codestream.slice(); layers[find(0x52) + 7] = 2; // COD SGcod layer count
    expect(() => decodeHTJ2KCodestream(layers)).toThrow(/quality layers/);
  });
});

describe("HT refinement passes (OpenJPH writes cleanup-only blocks, so these are hand-assembled)", () => {
  // 2x2 block, one quad. Cleanup: MEL bit 0 (k = 0, so event 1), VLC codeword 0110 (table 0, context 0: rho = 1,
  // u_off = 0) in the upper nibble of byte lcup-2 whose low nibble and byte lcup-1 hold scup = 2. U = 1, so MagSgn
  // carries one bit for sample (0,0): 1 = negative, magnitude (1 + 2) << (p - 1), i.e. Q = 6 in 2^(p-2) units.
  const cleanup = [0x01, 0x62, 0x00];
  // SigProp, LSB first: (0,1) becomes significant, (1,0) not, (1,1) significant; then signs (0,1) +, (1,1) -.
  const spp = 0b10101;
  it("decodes the cleanup pass alone", () => {
    expect(Array.from(decodeHTCodeblock(new Uint8Array(cleanup), 0, 1, 3, 0, 2, 2, false))).toEqual([-6, 0, 0, 0]);
  });
  it("adds SigProp samples at 3 * 2^(p-2) with their signs", () => {
    const q = decodeHTCodeblock(new Uint8Array([...cleanup, spp]), 0, 2, 3, 1, 2, 2, false);
    expect(Array.from(q)).toEqual([-6, 0, 3, -3]);
  });
  it("refines cleanup magnitudes with MagRef bits read from the end of the refinement segment", () => {
    // MagRef byte 0x01: sym 1 for (0,0) moves the bin up (Q 6 -> 7); 0x00 moves it down (6 -> 5).
    expect(Array.from(decodeHTCodeblock(new Uint8Array([...cleanup, spp, 0x01]), 0, 3, 3, 2, 2, 2, false))).toEqual([-7, 0, 3, -3]);
    expect(Array.from(decodeHTCodeblock(new Uint8Array([...cleanup, spp, 0x00]), 0, 3, 3, 2, 2, 2, false))).toEqual([-5, 0, 3, -3]);
  });
  it("refuses more than one HT set of passes", () => {
    expect(() => decodeHTCodeblock(new Uint8Array([...cleanup, spp, 0]), 0, 4, 3, 2, 2, 2, false)).toThrow(/coding passes/);
  });
});
