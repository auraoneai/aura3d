/**
 * The resolution line of a Radiance picture and the pixel order it declares.
 *
 * A Radiance file ends its header with one line that gives the picture's size and the order its pixels are stored in:
 * two axis terms, each a sign, an axis letter and a length. The first term is the axis that advances once per scanline,
 * the second the axis that advances once per pixel within a scanline. `-Y N +X M` is the common order: N scanlines, the
 * top one first, each M pixels from left to right. A `+Y` term stores the bottom scanline first and a `-X` term stores
 * pixels from right to left. With X as the first term the scanlines are columns. That gives eight orders in all.
 */
export interface RadianceResolution {
  /** Picture width in pixels (the X length). */
  readonly width: number;
  /** Picture height in pixels (the Y length). */
  readonly height: number;
  /** Number of scanlines in the file. */
  readonly scanlineCount: number;
  /** Pixels in each scanline. */
  readonly scanlineLength: number;
  /** `true` when each scanline is a column of the picture (X is the first term). */
  readonly columnMajor: boolean;
  /** `true` when X decreases along its file axis (a `-X` term). */
  readonly flipX: boolean;
  /** `true` when Y increases along its file axis (a `+Y` term), so the file starts at the bottom of the picture. */
  readonly flipY: boolean;
  /** `true` for `-Y N +X M`, whose file order is already top row first, left to right. */
  readonly standard: boolean;
  /** Offset of the first pixel byte in the text the line was found in. */
  readonly dataOffset: number;
}

const RESOLUTION_LINE = /(^|\n)([-+])([XY])\s+(\d+)\s+([-+])([XY])\s+(\d+)[ \t]*\r?\n/;

/**
 * Finds and reads the resolution line in the header text of a Radiance file. Returns `undefined` when the text has no
 * line of that shape, or one that names the same axis twice.
 */
export function parseRadianceResolution(header: string): RadianceResolution | undefined {
  const match = RESOLUTION_LINE.exec(header);
  if (!match || match.index === undefined) return undefined;
  const [, , firstSign, firstAxis, firstLength, secondSign, secondAxis, secondLength] = match;
  if (firstAxis === secondAxis) return undefined;
  const columnMajor = firstAxis === "X";
  const xSign = columnMajor ? firstSign : secondSign;
  const ySign = columnMajor ? secondSign : firstSign;
  const scanlineCount = Number(firstLength);
  const scanlineLength = Number(secondLength);
  const flipX = xSign === "-";
  const flipY = ySign === "+";
  return {
    width: columnMajor ? scanlineCount : scanlineLength,
    height: columnMajor ? scanlineLength : scanlineCount,
    scanlineCount,
    scanlineLength,
    columnMajor,
    flipX,
    flipY,
    standard: !columnMajor && !flipX && !flipY,
    dataOffset: match.index + match[0].length
  };
}

/**
 * Reorders four-byte pixels from the file order a resolution line declares into rows from the top of the picture down,
 * each from left to right. `pixels` holds `scanlineCount` scanlines of `scanlineLength` pixels.
 */
export function orientRadiancePixels(pixels: Uint8Array, resolution: RadianceResolution): Uint8Array {
  if (resolution.standard) return pixels;
  const { width, height, scanlineLength, scanlineCount, columnMajor, flipX, flipY } = resolution;
  const output = new Uint8Array(width * height * 4);
  for (let scanline = 0; scanline < scanlineCount; scanline += 1) {
    for (let position = 0; position < scanlineLength; position += 1) {
      const alongX = columnMajor ? scanline : position;
      const alongY = columnMajor ? position : scanline;
      const x = flipX ? width - 1 - alongX : alongX;
      // Without a `+Y` term the file's Y axis already runs from the top of the picture down.
      const row = flipY ? height - 1 - alongY : alongY;
      const source = (scanline * scanlineLength + position) * 4;
      const target = (row * width + x) * 4;
      output[target] = pixels[source]!;
      output[target + 1] = pixels[source + 1]!;
      output[target + 2] = pixels[source + 2]!;
      output[target + 3] = pixels[source + 3]!;
    }
  }
  return output;
}
