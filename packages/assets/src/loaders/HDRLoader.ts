import { decodeRgbeEnvironmentMap } from "@aura3d/rendering";
import { parseProductionRadianceHDR } from "@aura3d/rendering/production-runtime";
import { createThreeCompatFileLoaderDiagnostic } from "./LoaderDiagnostics";

/**
 * muse3jsparity-PRD M3 — loader/decoders-side Radiance HDR (RGBE) decode.
 *
 * Before M3, `HDRLoaderThreeCompat.load()` was diagnostics-only: it reported
 * the file without ever parsing a byte. The real RGBE parse + PMREM chain
 * lives in `packages/rendering`; asset inspection shares that parser:
 *
 * - `isRadianceHDR(bytes)` — magic check (`#?RADIANCE` / `#?RGBE`).
 * - `decodeRadianceHDR(bytes)` — full parse: headers (FORMAT, EXPOSURE),
 *   Y/X resolution, flat + RLE scanlines → linear RGB
 *   floats with exposure applied. Overbright values survive (>1.0
 *   preserved for tone mapping, per the lighting doc HDR section).
 * - `HDRLoaderThreeCompat.loadBytes(uri, bytes)` — decoded metadata folded
 *   back into the migration diagnostic (width/height/format), so compat
 *   reports stop saying "decoded" without decoding.
 */

export interface RadianceHDRImage {
  readonly width: number;
  readonly height: number;
  /** Linear RGB floats, row-major top-to-bottom, exposure applied. */
  readonly data: Float32Array;
  readonly exposure: number;
}

export interface RadianceHDRDecodeDiagnostic {
  readonly uri: string;
  readonly width: number;
  readonly height: number;
  readonly format: "32-bit_rle_rgbe";
  readonly exposure: number;
  readonly maxChannel: number;
  readonly overbrightPixelCount: number;
}

export function isRadianceHDR(bytes: Uint8Array): boolean {
  if (bytes.length < 10) return false;
  const head = decodeAscii(bytes.subarray(0, 10));
  return head.startsWith("#?RADIANCE") || head.startsWith("#?RGBE");
}

export function decodeRadianceHDR(bytes: Uint8Array): RadianceHDRImage {
  if (!isRadianceHDR(bytes)) throw new Error("decodeRadianceHDR requires Radiance HDR magic (#?RADIANCE or #?RGBE).");
  const { width, height, rgbe, exposure } = parseProductionRadianceHDR(bytes);
  const linear = decodeRgbeEnvironmentMap({ width, height, data: rgbe, exposure });
  const data = new Float32Array(width * height * 3);
  for (let src = 0, dst = 0; src < linear.data.length; src += 4, dst += 3) {
    data[dst] = linear.data[src]!;
    data[dst + 1] = linear.data[src + 1]!;
    data[dst + 2] = linear.data[src + 2]!;
  }
  return { width, height, data, exposure };
}

export function describeRadianceHDR(image: Pick<RadianceHDRImage, "width" | "height" | "data" | "exposure">): Omit<RadianceHDRDecodeDiagnostic, "uri"> {
  let maxChannel = 0;
  let overbrightPixelCount = 0;
  const pixels = image.width * image.height;
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    const r = image.data[pixel * 3] ?? 0;
    const g = image.data[pixel * 3 + 1] ?? 0;
    const b = image.data[pixel * 3 + 2] ?? 0;
    const peak = Math.max(r, g, b);
    if (peak > maxChannel) maxChannel = peak;
    if (peak > 1) overbrightPixelCount += 1;
  }
  return { width: image.width, height: image.height, format: "32-bit_rle_rgbe", exposure: image.exposure, maxChannel, overbrightPixelCount };
}

function decodeAscii(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i] ?? 0);
  return text;
}

/**
 * Radiance HDR (`.hdr`, RGBE) inspector, also exported as `HDRLoader`. `loadBytes(uri, bytes)` decodes the
 * whole image and returns its size, exposure, brightest channel value and the number of pixels above 1.0,
 * but not the pixels. It accepts the `#?RADIANCE` and `#?RGBE` signatures, flat and run-length-encoded
 * scanlines, a `-Y`/`+Y` then `-X`/`+X` resolution line and sides up to 16384, and throws on anything else. `load(uri)` only
 * checks that the file exists on disk (Node only).
 *
 * @example
 * import { HDRLoader } from "@aura3d/engine/assets";
 *
 * const bytes = new Uint8Array(await (await fetch("/env/studio.hdr")).arrayBuffer());
 * const report = new HDRLoader().loadBytes("/env/studio.hdr", bytes);
 * console.log(report.width, report.height, report.maxChannel, report.overbrightPixelCount);
 */
export class HDRLoaderThreeCompat {
  load(uri: string) {
    return createThreeCompatFileLoaderDiagnostic("HDRLoaderThreeCompat", uri, { warnings: ["RGBE HDR decoded to linear float environment before PMREM."] });
  }

  loadBytes(uri: string, bytes: Uint8Array): RadianceHDRDecodeDiagnostic & { readonly pixelCount: number } {
    const image = decodeRadianceHDR(bytes);
    const described = describeRadianceHDR(image);
    return { uri, ...described, pixelCount: image.width * image.height };
  }
}
