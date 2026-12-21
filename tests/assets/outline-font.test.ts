import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { glyphTriangles, loadAnnotationFont, parseOutlineFont } from "../../packages/assets/src/fonts/OutlineFont";
import { NOTO_SANS_LATIN1_SHA256, NOTO_SANS_LATIN1_TTF_BASE64 } from "../../packages/assets/src/fonts/notoSansLatin1";

const ttf = readFileSync(new URL("../../fixtures/third-party/fonts/noto-sans/NotoSans-Regular-Latin1.ttf", import.meta.url));
const area = (pts: readonly (readonly number[])[], tris: readonly (readonly number[])[]) =>
  tris.reduce((s, [a, b, c]) => s + Math.abs((pts[b]![0]! - pts[a]![0]!) * (pts[c]![1]! - pts[a]![1]!) - (pts[c]![0]! - pts[a]![0]!) * (pts[b]![1]! - pts[a]![1]!)) / 2, 0);
const shoelace = (c: readonly (readonly number[])[]) => c.reduce((s, p, i) => { const q = c[(i + 1) % c.length]!; return s + p[0]! * q[1]! - q[0]! * p[1]!; }, 0) / 2;

describe("embedded Noto Sans outline font", () => {
  it("embeds the fixture font byte for byte", () => {
    expect(createHash("sha256").update(ttf).digest("hex")).toBe(NOTO_SANS_LATIN1_SHA256);
    expect(Buffer.from(NOTO_SANS_LATIN1_TTF_BASE64, "base64").equals(ttf)).toBe(true);
  });

  it("parses metrics and maps ASCII, lowercase and Latin-1", () => {
    const font = parseOutlineFont(new Uint8Array(ttf));
    expect(font.unitsPerEm).toBe(1000);
    expect(font.capHeight).toBe(714);
    for (const ch of "AZaz09(:)°±Øé") expect(font.glyphOf(ch.codePointAt(0)!), ch).toBeGreaterThan(0);
    expect(font.glyphOf(0x4e00)).toBeUndefined();
    expect(font.advance(font.glyphOf(0x6d)!)).toBeGreaterThan(font.advance(font.glyphOf(0x69)!));
  });

  it("fills glyphs with their counters left open", () => {
    const font = parseOutlineFont(new Uint8Array(ttf));
    for (const ch of "oa8B&@%é") {
      const g = font.glyphOf(ch.codePointAt(0)!)!;
      const contours = font.contours(g);
      const { points, triangles } = glyphTriangles(font, g);
      expect(triangles.length, ch).toBeGreaterThan(10);
      // Signed contour areas cancel over holes: the filled area equals |sum of outline areas - hole areas|.
      const expected = Math.abs(contours.reduce((s, c) => s + shoelace(c), 0));
      expect(area(points, triangles) / expected, ch).toBeCloseTo(1, 2);
    }
    const o = font.contours(font.glyphOf(0x6f)!);
    expect(o.length).toBe(2);
    const solidO = Math.abs(shoelace(o[0]!)) + Math.abs(shoelace(o[1]!));
    const { points, triangles } = glyphTriangles(font, font.glyphOf(0x6f)!);
    expect(area(points, triangles)).toBeLessThan(solidO * 0.7);
  });

  it("loads lazily and caches", async () => {
    const a = loadAnnotationFont(), b = loadAnnotationFont();
    expect(a).toBe(b);
    expect((await a).glyphOf(0x52)).toBeGreaterThan(0);
  });
});
