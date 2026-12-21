/**
 * ETC1 / ETC2 / EAC and PVRTC1 CPU decoders against an independent decoder. tests/fixtures/block-oracle/etc-pvrtc.json
 * holds random block payloads and the RGBA8 that texture2ddecoder 1.0.6 (MIT, a separate C++ implementation) decodes
 * them to; random bits exercise every mode (individual, differential, T, H, planar, punch-through, EAC, PVRTC
 * standard / punch-through / 2bpp interpolated). Aura's decode must match byte for byte.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { decodeEtc, decodePvrtc, type EtcFormat } from "../../packages/assets/src/loaders/BlockDecoders";

const oracle = JSON.parse(readFileSync(path.resolve(__dirname, "../fixtures/block-oracle/etc-pvrtc.json"), "utf8")) as {
  cases: { format: string; width: number; height: number; data: string; rgba: string }[];
};
const b64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

describe("ETC / PVRTC CPU decoders", () => {
  it.each(oracle.cases.map((c) => [`${c.format} ${c.width}x${c.height}`, c] as const))("%s matches the independent decoder", (_name, c) => {
    const data = b64(c.data);
    const out = c.format.startsWith("pvrtc")
      ? decodePvrtc(data, c.width, c.height, c.format === "pvrtc-2")
      : decodeEtc(c.format as EtcFormat, data, c.width, c.height);
    const expected = b64(c.rgba);
    // ETC2 RGB8A1 punch-through texels decode to RGBA (0, 0, 0, 0) per the OpenGL ES 3.0 specification (Annex C);
    // texture2ddecoder keeps their RGB and clears only alpha, so compare alpha only where the oracle is transparent.
    if (c.format === "etc2-rgba1") for (let i = 0; i < expected.length; i += 4) if (expected[i + 3] === 0) {
      expect(out.subarray(i, i + 4)).toEqual(Uint8Array.of(0, 0, 0, 0));
      out[i] = expected[i]!; out[i + 1] = expected[i + 1]!; out[i + 2] = expected[i + 2]!;
    }
    let first = -1;
    for (let i = 0; i < out.length; i++) if (out[i] !== expected[i]) { first = i; break; }
    expect(first, first < 0 ? "" : `first mismatch at texel ${first >> 2} channel ${first & 3}: ${out[first]} vs ${expected[first]}`).toBe(-1);
  });
  it("rejects non-power-of-two PVRTC1 block counts and truncated payloads", () => {
    expect(() => decodePvrtc(new Uint8Array(64), 12, 8, false)).toThrow(/power-of-two/);
    expect(() => decodeEtc("etc1", new Uint8Array(4), 4, 4)).toThrow(/truncated/);
  });
});
