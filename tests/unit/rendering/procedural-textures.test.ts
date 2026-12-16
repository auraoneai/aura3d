import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  generateProceduralMaterialTexture,
  type ProceduralMaterialKind,
  type ProceduralMaterialParams
} from "../../../packages/rendering/src/ProceduralMaterialTextures";
import {
  brickMasonryNormal,
  carbonFiberTwillNormal,
  ceramicTileNormal,
  diamondPlateNormal,
  marbleVeinRoughness,
  sandRipplesNormal,
  terrazzoAggregateRoughness,
  treeBarkNormal,
  wovenFabricNormal
} from "../../../packages/rendering/src/ProceduralMicrostructureTextures";

const ARCHITECTURAL_ORGANIC_KINDS: ReadonlyArray<{
  readonly kind: ProceduralMaterialKind;
  readonly slot: "normal" | "roughness";
  readonly raw: (size: number, params: ProceduralMaterialParams) => Uint8Array;
}> = [
  { kind: "carbon-fiber-twill-normal", slot: "normal", raw: carbonFiberTwillNormal },
  { kind: "diamond-plate-normal", slot: "normal", raw: diamondPlateNormal },
  { kind: "brick-masonry-normal", slot: "normal", raw: brickMasonryNormal },
  { kind: "ceramic-tile-normal", slot: "normal", raw: ceramicTileNormal },
  { kind: "marble-vein-roughness", slot: "roughness", raw: marbleVeinRoughness },
  { kind: "terrazzo-aggregate-roughness", slot: "roughness", raw: terrazzoAggregateRoughness },
  { kind: "woven-fabric-normal", slot: "normal", raw: wovenFabricNormal },
  { kind: "tree-bark-normal", slot: "normal", raw: treeBarkNormal },
  { kind: "sand-ripples-normal", slot: "normal", raw: sandRipplesNormal }
];

function sha256(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function wrapSteps(
  data: Uint8Array,
  width: number,
  height: number
): { wrapMax: number; interiorMax: number; wrapMean: number; interiorMean: number } {
  let wrapMax = 0;
  let interiorMax = 0;
  let wrapSum = 0;
  let interiorSum = 0;
  let wrapN = 0;
  let interiorN = 0;
  const step = (i: number, j: number) =>
    Math.max(
      Math.abs(data[i]! - data[j]!),
      Math.abs(data[i + 1]! - data[j + 1]!),
      Math.abs(data[i + 2]! - data[j + 2]!)
    );
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const right = (y * width + ((x + 1) % width)) * 4;
      const down = (((y + 1) % height) * width + x) * 4;
      for (const [j, isWrap] of [
        [right, x === width - 1],
        [down, y === height - 1]
      ] as Array<[number, boolean]>) {
        const s = step(i, j);
        if (isWrap) {
          wrapMax = Math.max(wrapMax, s);
          wrapSum += s;
          wrapN++;
        } else {
          interiorMax = Math.max(interiorMax, s);
          interiorSum += s;
          interiorN++;
        }
      }
    }
  }
  return {
    wrapMax,
    interiorMax,
    wrapMean: wrapSum / wrapN,
    interiorMean: interiorSum / interiorN
  };
}

describe("6.2.1 seamless toroidal architectural, industrial & organic PBR procedural textures", () => {
  for (const { kind, slot, raw } of ARCHITECTURAL_ORGANIC_KINDS) {
    it(`${kind}: deterministic linear RGBA8 bytes, correct slot, and seed sensitivity`, () => {
      const params: ProceduralMaterialParams = { scale: 8, strength: 0.8, contrast: 0.82, seed: 2026, size: 256 };
      const first = generateProceduralMaterialTexture(kind, params);
      const second = generateProceduralMaterialTexture(kind, params);
      const otherSeed = generateProceduralMaterialTexture(kind, { ...params, seed: 9999 });

      expect(sha256(first.data)).toBe(sha256(second.data));
      expect(sha256(first.data)).not.toBe(sha256(otherSeed.data));
      expect(first.width).toBe(256);
      expect(first.height).toBe(256);
      expect(first.colorSpace).toBe("linear");
      expect(first.slot).toBe(slot);
      expect(first.data.length).toBe(256 * 256 * 4);
      // Every texel has full opaque alpha.
      let nonOpaque = 0;
      for (let i = 3; i < first.data.length; i += 4) {
        if (first.data[i] !== 255) nonOpaque++;
      }
      expect(nonOpaque).toBe(0);
    });

    it(`${kind}: non-flat pixel variance with valid ${slot} channel semantics`, () => {
      const tex = generateProceduralMaterialTexture(kind, {
        scale: 8,
        strength: 0.82,
        contrast: 0.85,
        seed: 42,
        size: 256
      });
      const pixels = tex.width * tex.height;
      if (slot === "normal") {
        let tilted = 0;
        let minZ = 255;
        let maxLenErr = 0;
        let sumX = 0;
        let sumSqX = 0;
        let sumY = 0;
        let sumSqY = 0;
        for (let i = 0; i < tex.data.length; i += 4) {
          const nx = tex.data[i]! / 127.5 - 1;
          const ny = tex.data[i + 1]! / 127.5 - 1;
          const nz = tex.data[i + 2]! / 127.5 - 1;
          if (tex.data[i + 2]! < minZ) minZ = tex.data[i + 2]!;
          const err = Math.abs(Math.hypot(nx, ny, nz) - 1);
          if (err > maxLenErr) maxLenErr = err;
          if (Math.hypot(nx, ny) > 0.04) tilted++;
          sumX += nx;
          sumSqX += nx * nx;
          sumY += ny;
          sumSqY += ny * ny;
        }
        // Tangent-space normal stays strictly upward (+Z) and unit length.
        expect(minZ).toBeGreaterThan(128);
        expect(maxLenErr).toBeLessThan(0.03);
        const varX = sumSqX / pixels - (sumX / pixels) ** 2;
        const varY = sumSqY / pixels - (sumY / pixels) ** 2;
        expect(tilted / pixels).toBeGreaterThan(0.08);
        expect(varX + varY).toBeGreaterThan(0.0008);
      } else {
        let min = 255;
        let max = 0;
        let nonGrey = 0;
        let sum = 0;
        let sumSq = 0;
        for (let i = 0; i < tex.data.length; i += 4) {
          const r = tex.data[i]!;
          const g = tex.data[i + 1]!;
          const b = tex.data[i + 2]!;
          if (r !== g || g !== b) nonGrey++;
          if (r < min) min = r;
          if (r > max) max = r;
          const norm = r / 255;
          sum += norm;
          sumSq += norm * norm;
        }
        // Roughness maps are pure greyscale linear data.
        expect(nonGrey).toBe(0);
        const mean = sum / pixels;
        const std = Math.sqrt(Math.max(0, sumSq / pixels - mean * mean));
        expect(max - min).toBeGreaterThan(40);
        expect(std).toBeGreaterThan(0.03);
      }
    });

    it(`${kind}: true toroidal wrap continuity (raw generator + sealed texture)`, () => {
      const params: ProceduralMaterialParams = { scale: 6, strength: 0.85, contrast: 0.85, seed: 17, size: 256 };
      // 1. Raw generator output wraps seamlessly across N-1 -> 0 with no artificial edge seam.
      const rawData = raw(256, params);
      const steps = wrapSteps(rawData, 256, 256);
      expect(steps.wrapMax).toBeLessThanOrEqual(steps.interiorMax * 1.15 + 2);
      expect(steps.wrapMean).toBeLessThanOrEqual(steps.interiorMean * 1.5 + 1);

      // 2. Sealed output matches edge columns and rows within <= 1/255.
      const { data, width, height } = generateProceduralMaterialTexture(kind, params);
      const maxDiff = (a: number, b: number) =>
        Math.max(
          Math.abs(data[a]! - data[b]!),
          Math.abs(data[a + 1]! - data[b + 1]!),
          Math.abs(data[a + 2]! - data[b + 2]!)
        );
      let maxColDiff = 0;
      for (let y = 0; y < height; y++) {
        maxColDiff = Math.max(maxColDiff, maxDiff(y * width * 4, (y * width + width - 1) * 4));
      }
      let maxRowDiff = 0;
      for (let x = 0; x < width; x++) {
        maxRowDiff = Math.max(maxRowDiff, maxDiff(x * 4, ((height - 1) * width + x) * 4));
      }
      expect(maxColDiff).toBeLessThanOrEqual(1);
      expect(maxRowDiff).toBeLessThanOrEqual(1);
    });
  }

  it("produces 9 distinct texture outputs for identical parameters", () => {
    const hashes = new Set(
      ARCHITECTURAL_ORGANIC_KINDS.map(({ kind }) =>
        sha256(generateProceduralMaterialTexture(kind, { scale: 8, strength: 0.8, seed: 7, size: 256 }).data)
      )
    );
    expect(hashes.size).toBe(ARCHITECTURAL_ORGANIC_KINDS.length);
  });
});
