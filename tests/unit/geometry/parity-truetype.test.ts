import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTTF } from "../../../packages/engine/src/agent-api/geometry/TrueType.js";
import { parseTypeface } from "../../../packages/engine/src/agent-api/geometry/TypefaceText.js";

// Use the existing site asset in place. Expected values measured independently with fontTools TTFont.
const bytes = readFileSync(new URL("../../../marketing/public/fonts/monument-mono.ttf", import.meta.url));

function winding(points: readonly (readonly [number, number])[]): number {
  return Math.sign(points.reduce((sum, [x, y], i) => {
    const [u, v] = points[(i + 1) % points.length]!;
    return sum + x * v - y * u;
  }, 0));
}

describe("R187-606 TrueType outline conversion", () => {
  it("round-trips font units, accented composites, counters, winding and space advance through typeface JSON", () => {
    const data = parseTTF(bytes);
    expect(Object.keys(data.glyphs)).toHaveLength(498);
    expect(data.resolution).toBe(2048);
    expect(data.glyphs[" "]).toEqual({ ha: 1270, o: "" });
    const font = parseTypeface(JSON.parse(JSON.stringify(data)));
    const reversed = parseTypeface(parseTTF(bytes, { characters: "ÓéOB8", reverseWinding: true }));
    for (const [character, shapes, holes, top] of [
      ["Ó", 2, 1, 1769], ["é", 2, 1, 1434], ["O", 1, 1, 1458], ["B", 1, 2, 1434], ["8", 1, 2, 1427],
    ] as const) {
      expect(font.measure(character, 2048).width).toBe(1270);
      const normal = font.generateShapes(character, 2048);
      const reverse = reversed.generateShapes(character, 2048);
      expect(normal).toHaveLength(shapes);
      expect(normal.flatMap(shape => shape.holes)).toHaveLength(holes);
      expect(reverse.flatMap(shape => shape.holes)).toHaveLength(holes);
      expect(Math.max(...normal.flatMap(shape => shape.outline.map(point => point[1])))).toBe(top);
      expect(winding(normal[0]!.outline)).toBe(-winding(reverse[0]!.outline));
    }
  });

  it("accepts sliced input, selects supplementary characters from cmap 12 and deduplicates requests", () => {
    const copy = Buffer.concat([Buffer.alloc(13), bytes]).subarray(13);
    // Replace cmap with one format 12 group mapping U+1F600 to glyph 80 (O).
    const cmap = 18608;
    copy.writeUInt16BE(1, cmap + 2);
    copy.writeUInt16BE(3, cmap + 4);
    copy.writeUInt16BE(10, cmap + 6);
    copy.writeUInt32BE(12, cmap + 8);
    copy.writeUInt32BE(12 << 16, cmap + 12);
    [28, 0, 1, 0x1f600, 0x1f600, 80].forEach((value, i) => copy.writeUInt32BE(value, cmap + 16 + i * 4));
    const data = parseTTF(copy, { characters: "😀😀X" });
    expect(data.glyphs).toEqual({ "😀": parseTTF(bytes, { characters: "O" }).glyphs.O });
  });

  it("refuses recursive components, truncated tables and cancelled work", () => {
    const copy = Buffer.from(bytes);
    // First component of Oacute (glyph 81) now points back to itself.
    copy.writeUInt16BE(81, 24576 + 12);
    expect(() => parseTTF(copy, { characters: "Ó" })).toThrow(/cyclic composite/);
    expect(() => parseTTF(bytes.subarray(0, 500))).toThrow(/range/);
    expect(() => parseTTF(bytes, { signal: AbortSignal.abort(new Error("cancelled")) })).toThrow(/cancelled/);
  });
});
