import { describe, expect, test } from "vitest";
import { decodeHdrTextureData } from "../../../packages/engine/src/agent-api/loadHdrTexture";
import { parseProductionRadianceHDR } from "../../../packages/rendering/src/production-runtime/PBRHDRPipeline";
import { orientRadiancePixels, parseRadianceResolution } from "../../../packages/rendering/src/production-runtime/RadianceResolution";

/**
 * three.js r187 parity, loading step: the pixel orders and scanline encodings of a Radiance `.hdr` file.
 *
 * The files are built here from the Radiance picture format description: a header, a blank line, a resolution line of
 * two signed axis terms, then scanlines that are either flat (four bytes per pixel) or run-length encoded per channel.
 * The picture used is 9 wide and 8 high with a different value in every pixel, so any wrong flip or transposition
 * changes at least one decoded pixel. Both sizes are at least 8 because the format allows run-length encoding only for
 * scanlines of 8 to 32767 pixels, and the column orders make the height the scanline length.
 */
const WIDTH = 9;
const HEIGHT = 8;

/** The picture, top row first: pixel (x, y) is (x + 1, y + 1, 0.5), every value exactly representable in RGBE. */
const picture = (x: number, y: number): [number, number, number] => [x + 1, y + 1, 0.5];

/** RGBE bytes of a linear colour: value = mantissa * 2^(exponent - 136). */
function rgbe(r: number, g: number, b: number): [number, number, number, number] {
  const peak = Math.max(r, g, b);
  if (peak <= 0) return [0, 0, 0, 0];
  const exponent = Math.floor(Math.log2(peak)) + 1;
  const scale = 256 / 2 ** exponent;
  return [Math.round(r * scale), Math.round(g * scale), Math.round(b * scale), exponent + 128];
}

type Sign = "+" | "-";

/** Run-length encodes one scanline: a `2 2 hi lo` marker, then each of the four channels as runs and literals. */
function encodeScanline(pixels: readonly (readonly number[])[]): number[] {
  const out = [2, 2, (pixels.length >> 8) & 0xff, pixels.length & 0xff];
  for (let channel = 0; channel < 4; channel += 1) {
    const values = pixels.map((pixel) => pixel[channel]!);
    for (let index = 0; index < values.length;) {
      let run = 1;
      while (index + run < values.length && values[index + run] === values[index] && run < 127) run += 1;
      if (run >= 2) {
        out.push(128 + run, values[index]!);
        index += run;
      } else {
        const start = index;
        index += 1;
        while (index < values.length && index - start < 128 && !(index + 1 < values.length && values[index] === values[index + 1])) index += 1;
        out.push(index - start, ...values.slice(start, index));
      }
    }
  }
  return out;
}

/**
 * A Radiance file of the picture in the order the resolution line declares. `first` is the axis that advances once per
 * scanline. `encoding` writes flat scanlines or run-length encoded ones.
 */
function radianceFile(first: "X" | "Y", xSign: Sign, ySign: Sign, encoding: "flat" | "rle", format = "32-bit_rle_rgbe"): Uint8Array {
  const columnMajor = first === "X";
  const scanlineCount = columnMajor ? WIDTH : HEIGHT;
  const scanlineLength = columnMajor ? HEIGHT : WIDTH;
  const line = columnMajor ? `${xSign}X ${WIDTH} ${ySign}Y ${HEIGHT}` : `${ySign}Y ${HEIGHT} ${xSign}X ${WIDTH}`;
  const bytes: number[] = [];
  for (let scanline = 0; scanline < scanlineCount; scanline += 1) {
    const pixels: number[][] = [];
    for (let position = 0; position < scanlineLength; position += 1) {
      const alongX = columnMajor ? scanline : position;
      const alongY = columnMajor ? position : scanline;
      // "-X" stores the rightmost pixel first; "+Y" stores the bottom of the picture first.
      const x = xSign === "-" ? WIDTH - 1 - alongX : alongX;
      const y = ySign === "+" ? HEIGHT - 1 - alongY : alongY;
      pixels.push(rgbe(...picture(x, y)));
    }
    bytes.push(...(encoding === "rle" ? encodeScanline(pixels) : pixels.flat()));
  }
  const header = new TextEncoder().encode(`#?RADIANCE\n# built by the parity loading test\nFORMAT=${format}\n\n${line}\n`);
  const file = new Uint8Array(header.length + bytes.length);
  file.set(header);
  file.set(bytes, header.length);
  return file;
}

/** IEEE 754 binary16 to a number. */
function halfToFloat(half: number): number {
  const exponent = (half >> 10) & 0x1f;
  const mantissa = half & 0x3ff;
  if (exponent === 0) return mantissa * 2 ** -24;
  return (1 + mantissa / 1024) * 2 ** (exponent - 15);
}

/** Asserts that a decoded texture (bottom row first) holds the picture. */
function expectPicture(file: Uint8Array, label: string): void {
  const texture = decodeHdrTextureData(file);
  const full = decodeHdrTextureData(file, "float");
  expect(full.data).toBeInstanceOf(Float32Array);
  expect([texture.width, texture.height], label).toEqual([WIDTH, HEIGHT]);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) {
    const offset = ((HEIGHT - 1 - y) * WIDTH + x) * 4;
    expect([...full.data.slice(offset, offset + 4)]).toEqual([...picture(x, y), 1]);
    const actual = [0, 1, 2].map((channel) => halfToFloat(texture.data[offset + channel]!));
    expect(actual, `${label}: pixel (${x}, ${y})`).toEqual(picture(x, y));
  }
}

const ORDERS: readonly ["X" | "Y", Sign, Sign][] = [
  ["Y", "+", "-"], ["Y", "-", "-"], ["Y", "+", "+"], ["Y", "-", "+"],
  ["X", "+", "-"], ["X", "-", "-"], ["X", "+", "+"], ["X", "-", "+"]
];

describe("Radiance .hdr pixel orders and scanline encodings", () => {
  test.each(ORDERS.map(([first, xSign, ySign]) => [first === "X" ? `${xSign}X ${ySign}Y` : `${ySign}Y ${xSign}X`, first, xSign, ySign] as const))(
    "decodes the %s order, flat and run-length encoded, to the same picture", (label, first, xSign, ySign) => {
      expectPicture(radianceFile(first, xSign, ySign, "flat"), `${label} flat`);
      expectPicture(radianceFile(first, xSign, ySign, "rle"), `${label} rle`);
    });

  test("reads the resolution line of each order", () => {
    expect(parseRadianceResolution("#?RADIANCE\n\n-Y 3 +X 9\n")).toMatchObject({ width: 9, height: 3, scanlineCount: 3, scanlineLength: 9, columnMajor: false, flipX: false, flipY: false, standard: true, dataOffset: 22 });
    expect(parseRadianceResolution("#?RADIANCE\n\n+Y 3 +X 9\n")).toMatchObject({ width: 9, height: 3, flipY: true, flipX: false, standard: false });
    expect(parseRadianceResolution("#?RADIANCE\n\n-Y 3 -X 9\n")).toMatchObject({ flipX: true, flipY: false, standard: false });
    expect(parseRadianceResolution("#?RADIANCE\n\n+X 9 -Y 3\n")).toMatchObject({ width: 9, height: 3, scanlineCount: 9, scanlineLength: 3, columnMajor: true, standard: false });
    expect(parseRadianceResolution("#?RADIANCE\n\n-Y 3 -Y 9\n")).toBeUndefined();
    expect(parseRadianceResolution("#?RADIANCE\n\nwidth 9 height 3\n")).toBeUndefined();
  });

  test("leaves the standard order untouched and returns it as the same array", () => {
    const resolution = parseRadianceResolution("\n-Y 1 +X 2\n")!;
    const pixels = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(orientRadiancePixels(pixels, resolution)).toBe(pixels);
  });

  test("the run-length file is smaller than the flat one and both parse to the same bytes", () => {
    // A picture with constant rows compresses; the same pixels come back either way.
    const flat = radianceFile("Y", "+", "-", "flat");
    const rle = radianceFile("Y", "+", "-", "rle");
    expect(parseProductionRadianceHDR(rle).rgbe).toEqual(parseProductionRadianceHDR(flat).rgbe);
    expect(rle.length).toBeLessThan(flat.length);
  });

  test("preserves the pixel offset after a CRLF resolution line", () => {
    const header = new TextEncoder().encode("#?RADIANCE\r\nFORMAT=32-bit_rle_rgbe\r\n\r\n+X 2 -Y 1\r\n");
    const pixels = [32, 10, 13, 129, 0, 0, 128, 129];
    const radiance = parseProductionRadianceHDR(Uint8Array.from([...header, ...pixels]));
    expect([radiance.width, radiance.height]).toEqual([2, 1]);
    expect(radiance.rgbe).toEqual(Uint8Array.from(pixels));
  });

  test("reads a scanline shorter than 8 pixels as flat, as the format requires", () => {
    // Four pixels whose first one is (2, 2, 0, 4): the bytes of a run-length marker, but too short a line to be one.
    const header = new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 4\n");
    const pixels = [2, 2, 0, 4, 128, 0, 0, 129, 0, 128, 0, 129, 0, 0, 128, 129];
    const file = new Uint8Array(header.length + pixels.length);
    file.set(header);
    file.set(pixels, header.length);
    expect(Array.from(parseProductionRadianceHDR(file).rgbe)).toEqual(pixels);
  });

  test("still rejects a file with no resolution line and one in the XYZE colour space", () => {
    const headerOnly = new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n");
    expect(() => decodeHdrTextureData(headerOnly)).toThrow(/could not find a Radiance resolution line/);
    expect(() => decodeHdrTextureData(radianceFile("Y", "+", "-", "flat", "32-bit_rle_xyze"))).toThrow(/requires FORMAT=32-bit_rle_rgbe/);
  });
});

test("undoes cumulative writer exposure before half conversion and preserves full range", () => {
  const file = (exposure: number) => Uint8Array.from([
    ...new TextEncoder().encode(`#?RGBE\nEXPOSURE=2\nEXPOSURE=${exposure}\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X 1\n`),
    128, 1, 0, 149
  ]);
  expect([...decodeHdrTextureData(file(4), "float").data]).toEqual([131072, 1024, 0, 1]);
  expect(decodeHdrTextureData(file(4)).data[0]).toBe(0x7bff);
  expect(() => decodeHdrTextureData(file(0))).toThrow(/exposure/i);
});
