import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";

const water = {
  r: [[8, 1, 0.6], [16, 2, 0.4]],
  g: [[8, 3, 0.6], [32, 4, 0.4]],
  b: [[4, 5]]
} as const;

describe("texture.tileableNoise", () => {
  // Frozen SHA-256 over the top-down RGBA bytes painted by the independent
  // tools/bench-vs-threejs/shared/noise-canvas.ts reference before GPU upload.
  it.each([
    [7, "bff6007bdaa6aa7cc7f84346fc5017f74b028d0f23b56d7e10f48da88513dc26"],
    [255, "69f2556524ae7b012014e92075235b561d9690a897998c62eb5d4b0367f35e8c"],
    [256, "bb9cb6da6dac49205b137b62a5300076cb494301615a46fbcd9a8ea6fa88d999"]
  ] as const)("matches every canvas texel at size %i", (size, expected) => {
    const handle = texture.tileableNoise(size === 256 ? water : { ...water, size });
    try {
      expect(handle.texture).toMatchObject({ width: size, height: size, colorSpace: "linear", flipY: false, generateMipmaps: true });
      const bytes = handle.texture.data!;
      expect(bytes).toBeInstanceOf(Uint8Array);
      expect(bytes.length).toBe(size * size * 4);
      const hash = createHash("sha256");
      const stride = size * 4;
      for (let y = size - 1; y >= 0; y--) hash.update(bytes.subarray(y * stride, (y + 1) * stride));
      expect(hash.digest("hex")).toBe(expected);
    } finally {
      handle.dispose();
    }
  });

  it("copies missing RGB channels, clamps the sum and accepts a separate alpha field", () => {
    const handle = texture.tileableNoise({ size: 4, r: [[1, 7, 20]], a: [[1, 9, 0]] });
    const independent = texture.tileableNoise({ size: 4, r: [[1, 7]], g: [], b: [[1, 8]] });
    try {
      const pixels = handle.texture.data!;
      const rgb = independent.texture.data!;
      for (let i = 0; i < pixels.length; i += 4) {
        expect([...pixels.slice(i, i + 4)]).toEqual([255, 255, 255, 0]);
        expect(rgb[i + 1]).toBe(0);
        expect(rgb[i + 2]).not.toBe(rgb[i]);
        expect(rgb[i + 3]).toBe(255);
      }
    } finally {
      handle.dispose();
      independent.dispose();
    }
  });

  it("rejects bad dimensions and octave fields before allocating", () => {
    for (const size of [0, 1.5, 2049, NaN]) expect(() => texture.tileableNoise({ size, r: [] })).toThrow(/size/);
    for (const octave of [[0, 1], [1.5, 1], [2, 3.5], [2, 4, -1], [2, 4, Infinity]] as const) {
      expect(() => texture.tileableNoise({ r: [octave] })).toThrow(/period/);
    }
  });
});
