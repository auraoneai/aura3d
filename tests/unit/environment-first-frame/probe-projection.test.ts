import { expect, it } from "vitest";
import { Texture } from "../../../packages/rendering/src/Texture";
import {
  CUBE_FACE_ORDER, downsampleRgba, floatToHalf, halfToFloat, Prd02EnvironmentProbe, probeToEquirectTexture
} from "../../../packages/rendering/src/environment/probeBuild";
import { sampleCube } from "../../../packages/rendering/src/environment/workers/cpuPrefilter";

it.each([
  ["rgba16f", false], ["rgba32f", false], ["rgba16f", true]
] as const)("projects %s to exactly the sampled RGB and every reference mip (special values: %s)", (format, includeSpecial) => {
  const size = 8 as 128;
  const cubeFaces = CUBE_FACE_ORDER.map((face, index) => {
    const values = Float32Array.from({ length: size * size * 4 }, (_, i) => index * 10 + i / 31);
    const data = format === "rgba16f" ? Uint16Array.from(values, floatToHalf) : values;
    if (includeSpecial && data instanceof Uint16Array) {
      // Include signed values, subnormals, infinity and NaN. Lower mips must
      // average the original samples before the encoder clamps them.
      const special = [0x8000, 0xbc00, 0x0001, 0x7bff, 0x7c00, 0xfc00, 0x7e0a, 0xfe01];
      for (let i = 0; i < data.length; i += 4) data[i] = special[(i / 4 + index) % special.length]!;
    }
    return { face, mipLevels: [{ width: size, height: size, data }] };
  });
  const probe = new Prd02EnvironmentProbe({
    specularCube: new Texture({ width: size, height: size, format, cubeFaces }),
    mipCount: 1, faceSize: size, sh9: new Float32Array(27), shTexture: null, background: null, source: "hdri"
  });
  // The reference decodes the full cube, samples with the canonical direction,
  // and downsamples float pixels before rounding each level to half.
  const faces = cubeFaces.map(face => {
    const data = face.mipLevels[0]!.data;
    return data instanceof Uint16Array ? Float32Array.from(data, halfToFloat) : data;
  });
  try {
    for (const [width, height] of [[16, 8], [17, 11], [4, 1], [1, 5]] as const) {
      const result = probeToEquirectTexture(probe, { width, height });
      try {
        const pixels = new Float32Array(width * height * 4);
        for (let y = 0; y < height; y++) {
          const theta = ((y + 0.5) / height) * Math.PI;
          for (let x = 0; x < width; x++) {
            const phi = ((x + 0.5) / width) * 2 * Math.PI - Math.PI;
            const rgb = sampleCube({ faceSize: size, faces }, [
              -Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta)
            ]);
            pixels.set([...rgb, 1], (y * width + x) * 4);
          }
        }
        let level: ReturnType<typeof downsampleRgba> = { width, height, data: pixels };
        let index = 0;
        for (;;) {
          const mip = result.mipLevels[index++]!;
          expect([mip.width, mip.height]).toEqual([level.width, level.height]);
          expect(mip.data).toEqual(Uint16Array.from(level.data, floatToHalf));
          if (level.width === 1 && level.height === 1) break;
          level = downsampleRgba(level.data, level.width, level.height);
        }
        expect(result.mipLevels).toHaveLength(index);
      } finally { result.dispose(); }
    }
  } finally { probe.dispose(); }
});
