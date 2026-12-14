// Original neutral daylight field shared by the outdoor bench arms. RGBE
// rows run north-to-south. Illumination from the sun is evaluated once, by
// the directional emitter (swept in B04, fixed in B05), never in the IBL.
export const daylight = {
  width: 2048, height: 1024, license: "CC0-1.0", colorSpace: "linear-srgb", whitePoint: "D65",
  patches: [
    { direction: "-X", x: 0, rgb: [192,48,48] }, { direction: "-Z", x: 512, rgb: [48,192,48] },
    { direction: "+X", x: 1024, rgb: [48,48,192] }, { direction: "+Z", x: 1536, rgb: [192,192,48] }
  ],
  sun: { azimuth: 45, elevation: 35, diameter: 1, illuminanceLux: 10000, diskIlluminanceLux: 0 }
};

// Calibrate 10 klux so a Lambertian 18% gray card perpendicular to
// the sun has a scene-linear value of 0.18 at EV 0 before indirect light.
export const directionalIntensity = daylight.sun.illuminanceLux * Math.PI / 10000;

export function skyRow(y) {
  const { width, height, patches } = daylight;
  if (!Number.isInteger(y) || y < 0 || y >= height) throw new RangeError("Invalid sky row");
  const row = new Uint8Array(4 * width);
  const up = Math.cos((y + 0.5) * Math.PI / height);
  // RGB mantissas with a shared exponent of 127. 128 codes = 0.25.
  const radiance = up > 0 ? [140 - 90*up, 157 - 77*up, 178 - 43*up] : [35,34,32];
  for (let c = 0; c < 3; c++) row.fill(Math.round(radiance[c]), c*width, (c+1)*width);
  row.fill(127, 3*width);
  if (y >= height/2 - 32 && y < height/2 - 16) {
    for (const { x, rgb } of patches) for (let c = 0; c < 3; c++) {
      for (let d = -8; d < 8; d++) row[c * width + (x + width + d) % width] = rgb[c];
    }
  }
  return row;
}

// Each channel is a separate stream of Radiance runs (maximum 127 bytes).
export function skyHdr() {
  const { width, height } = daylight;
  const data = [...new TextEncoder().encode("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y " + height + " +X " + width + "\n")];
  for (let y = 0; y < height; y++) {
    data.push(2, 2, width >> 8, width & 255);
    const row = skyRow(y);
    for (let c = 0; c < 4; c++) {
      for (let offset = c * width; offset < (c+1)*width;) {
        let n = 1;
        while (offset+n < (c+1)*width && n < 127 && row[offset+n] === row[offset]) n++;
        data.push(128+n, row[offset]);
        offset += n;
      }
    }
  }
  return Uint8Array.from(data);
}

export function skyFloat() {
  const { width, height } = daylight;
  const linear = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const row = skyRow(y);
    // Comparator data textures place the bottom scanline first.
    let offset = (height - 1 - y) * width * 4;
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 3; c++) linear[offset++] = row[x + c * width] / 512;
      linear[offset++] = 1;
    }
  }
  return linear;
}
