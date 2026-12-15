import type { AuraEXRDeepOptions, AuraEXRParseOptions } from "@aura3d/assets/browser";

export interface EnvironmentExrOptions extends Omit<AuraEXRParseOptions, "type"> {
  /** Composite deep point samples under the decoder's hard ceilings or lower limits. */
  readonly deep?: Pick<AuraEXRDeepOptions, "maxSamples" | "maxSamplesPerPixel" | "maxSampleBytes">;
}

/** Decode directly to linear floats. Convert device rows to top-down panorama order. */
export async function decodeExrEnvironment(buffer: ArrayBuffer, options: EnvironmentExrOptions = {}) {
  const { parseEXR, parseDeepEXR, compositeDeepEXR } = await import("./lazy/assetsBrowserLazy.js");
  const { deep, ...selection } = options;
  const image = await (async () => {
    if (!deep) return parseEXR(buffer, { ...selection, type: "float" });
    if (selection.layer || (selection.outputFormat && selection.outputFormat !== "rgba")) {
      throw new Error("Deep EXR compositing requires root RGBA channels");
    }
    const samples = await parseDeepEXR(buffer, { ...selection, ...deep });
    return { width: samples.width, height: samples.height, channels: 4, data: compositeDeepEXR(samples) };
  })();
  const { width, height, channels } = image;
  if (!(image.data instanceof Float32Array)) throw new Error("EXR decoder did not return float pixels");
  const data = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const start = (height - y - 1) * width * channels;
    if (channels === 4) {
      data.set(image.data.subarray(start, start + width * 4), y * width * 4);
      continue;
    }
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      data[offset] = image.data[start + x * channels]!;
      // Match texture.load: expand a single luminance channel into RGB.
      data[offset + 1] = channels === 2 ? image.data[start + x * channels + 1]! : data[offset]!;
      if (channels === 1) data[offset + 2] = data[offset]!;
      data[offset + 3] = 1;
    }
  }
  if (!data.every(Number.isFinite)) throw new Error("HDRI pixels must be finite");
  return { width, height, data };
}
