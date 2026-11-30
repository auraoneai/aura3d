import { describe, expect, it } from "vitest";
import { generateSmaaAreaData, SMAA_MAX_RUN } from "../../../packages/rendering/src/post/smaa/textures";

/*
 * three.js r187 parity (s10): the SMAA repair.
 *
 * What this file checks and what it does not: it restates the pass's rules as plain arithmetic and checks them
 * against geometry (the area a straight boundary cuts off each pixel of a stair-step run), on the real lookup
 * data. It is a model of the shader, not the shader: it would still pass if the GLSL went back to its old form.
 * The check that runs the real pass on both back ends, and that fails without the repair, is the rendered one in
 * tests/browser/parity-post.spec.ts and parity-post-webgpu.spec.ts ("SMAA smooths a slanted edge").
 */

/** Share of the pixel at `index` of a run of `length` pixels that a boundary cuts off: it enters the run half a
 * pixel on one side and leaves half a pixel on the other. Computed by integrating the boundary across the pixel. */
function exactCoverage(index: number, length: number, samples = 2000): number {
  let area = 0;
  for (let i = 0; i < samples; i += 1) {
    const x = index + (i + 0.5) / samples;
    // Height of the boundary above the run's edge line, from +0.5 at the start to -0.5 at the end.
    const height = 0.5 - x / length;
    area += Math.max(0, height) / samples;
  }
  return area;
}

/** The pass's rule: 0.5 * (1 - lookup) for a pixel `negative` and `positive` pixels from the two ends of its run. */
function passCoverage(negative: number, positive: number): number {
  const lookup = generateSmaaAreaData()[negative + (SMAA_MAX_RUN + 1) * positive]! / 255;
  return 0.5 * (1 - lookup);
}

describe("SMAA coverage rule", () => {
  it("matches the area a straight boundary cuts off each pixel of a run, on the near half of the run", () => {
    for (const length of [2, 3, 4, 5, 7, 9, 12, 17]) {
      for (let index = 0; index < Math.floor(length / 2); index += 1) {
        const negative = index, positive = length - 1 - index;
        if (negative > SMAA_MAX_RUN || positive > SMAA_MAX_RUN) continue;
        // 8-bit lookup: within 1/255 of a half.
        expect(Math.abs(passCoverage(negative, positive) - exactCoverage(index, length)), `run of ${length}, pixel ${index}`).toBeLessThan(0.004);
      }
    }
  });

  it("is largest at the end of a run, falls to zero at its middle and never exceeds a half", () => {
    expect(passCoverage(0, 8)).toBeCloseTo(0.5 * (1 - 1 / 9), 2);
    expect(passCoverage(0, 1)).toBeCloseTo(0.25, 2);
    for (let half = 0; half <= SMAA_MAX_RUN; half += 1) expect(passCoverage(half, half), `middle of a run of ${2 * half + 1}`).toBe(0);
    for (let positive = 0; positive <= SMAA_MAX_RUN; positive += 1) for (let negative = 0; negative <= SMAA_MAX_RUN; negative += 1) {
      expect(passCoverage(negative, positive)).toBeLessThanOrEqual(0.5);
      expect(passCoverage(negative, positive)).toBeGreaterThanOrEqual(0);
      if (negative + 1 <= positive) expect(passCoverage(negative + 1, positive - 1), "coverage shrinks towards the middle").toBeLessThanOrEqual(passCoverage(negative, positive));
    }
  });

  it("the total a run blends equals the triangle the boundary cuts off on that side", () => {
    // Half of a run of length L: a triangle of base L / 2 and height 1 / 2, area L / 8. Runs up to 9 pixels fit
    // the lookup's range of eight pixels each way.
    for (const length of [4, 6, 8, 9]) {
      let total = 0;
      for (let index = 0; index < length / 2; index += 1) total += passCoverage(index, length - 1 - index);
      expect(Math.abs(total - length / 8), `run of ${length}`).toBeLessThan(0.02);
    }
  });
});

/*
 * The three stages restated on a small black-and-white image (1 = white), following the shader step by step, so
 * the rules can be checked on shapes whose true coverage is known. Edges: a pixel has a "left" edge when it differs
 * from its left neighbour and a "lower" edge when it differs from the pixel below it (y grows upward here).
 */
type Image = readonly (readonly number[])[];
const at = (image: Image, x: number, y: number): number => image[y]?.[x] ?? Number.NaN;
function smaa(image: Image): number[][] {
  const height = image.length, width = image[0]!.length;
  const inside = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height;
  const edge = (x: number, y: number, vertical: boolean): boolean => {
    if (!inside(x, y)) return false;
    const other = vertical ? at(image, x - 1, y) : at(image, x, y - 1);
    return !Number.isNaN(other) && other !== at(image, x, y);
  };
  const crossing = (x: number, y: number, vertical: boolean): number => {
    // Toward the neighbour across the edge: left for a left edge, down for a lower edge.
    const [nx, ny] = vertical ? [-1, 0] : [0, -1];
    const own = edge(x, y, !vertical), other = edge(x + nx, y + ny, !vertical);
    if (own && !other) return edge(x - nx, y - ny, !vertical) ? 0 : 1;
    if (other && !own) return edge(x + 2 * nx, y + 2 * ny, !vertical) ? 0 : 2;
    return 0;
  };
  const weights = (x: number, y: number, vertical: boolean): readonly [number, number] => {
    if (!edge(x, y, vertical)) return [0, 0];
    const [tx, ty] = vertical ? [0, 1] : [1, 0];
    let negative = 0, positive = 0;
    for (let i = 1; i <= SMAA_MAX_RUN; i += 1) { if (!edge(x - tx * i, y - ty * i, vertical)) break; negative = i; }
    for (let i = 1; i <= SMAA_MAX_RUN; i += 1) { if (!edge(x + tx * i, y + ty * i, vertical)) break; positive = i; }
    if (negative === SMAA_MAX_RUN && positive === SMAA_MAX_RUN) return [0, 0];
    const negativeEnd = negative < SMAA_MAX_RUN ? crossing(x - tx * negative, y - ty * negative, vertical) : 0;
    const positiveEnd = positive < SMAA_MAX_RUN ? crossing(x + tx * (positive + 1), y + ty * (positive + 1), vertical) : 0;
    if (negative === positive) {
      const corner = 0.125 / (negative + positive + 1);
      return [corner * (Number(negativeEnd === 1) + Number(positiveEnd === 1)), corner * (Number(negativeEnd === 2) + Number(positiveEnd === 2))];
    }
    const nearEnd = negative < positive ? negativeEnd : positiveEnd;
    const coverage = passCoverage(negative, positive);
    return nearEnd === 1 ? [coverage, 0] : nearEnd === 2 ? [0, coverage] : [0, 0];
  };
  const out = image.map((row) => [...row]);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const left = weights(x, y, true)[0], down = weights(x, y, false)[0];
    const right = inside(x + 1, y) ? weights(x + 1, y, true)[1] : 0, up = inside(x, y + 1) ? weights(x, y + 1, false)[1] : 0;
    const sum = left + right + down + up;
    if (sum <= 0) continue;
    const scale = 1 / Math.max(sum, 1);
    const pick = (dx: number, dy: number): number => inside(x + dx, y + dy) ? at(image, x + dx, y + dy) : at(image, x, y);
    out[y]![x] = at(image, x, y) * (1 - Math.min(sum, 1)) + scale * (left * pick(-1, 0) + right * pick(1, 0) + down * pick(0, -1) + up * pick(0, 1));
  }
  return out;
}

/** White where the pixel centre lies below the line through (0, intercept) with the given slope. */
function halfPlane(width: number, height: number, slope: number, intercept: number): number[][] {
  return Array.from({ length: height }, (_row, y) => Array.from({ length: width }, (_cell, x) => (y + 0.5 < intercept + slope * (x + 0.5) ? 1 : 0)));
}
/** Exact share of each pixel below that line. */
function halfPlaneCoverage(width: number, height: number, slope: number, intercept: number, samples = 64): number[][] {
  return Array.from({ length: height }, (_row, y) => Array.from({ length: width }, (_cell, x) => {
    let covered = 0;
    for (let i = 0; i < samples; i += 1) {
      const edgeY = intercept + slope * (x + (i + 0.5) / samples);
      covered += Math.min(1, Math.max(0, edgeY - y)) / samples;
    }
    return covered;
  }));
}
const meanError = (a: Image, b: Image, margin: number): number => {
  let sum = 0, count = 0;
  for (let y = margin; y < a.length - margin; y += 1) for (let x = margin; x < a[0]!.length - margin; x += 1) { sum += Math.abs(at(a, x, y) - at(b, x, y)); count += 1; }
  return sum / count;
};

describe("SMAA on shapes with known coverage", () => {
  /*
   * A one-sample-per-pixel image does not record where inside a pixel the boundary crosses, so a reconstruction
   * assumes it crosses each run at its middle. The true boundary can be up to half a pixel away from that, which
   * is why the error left over depends on where the line sits (its intercept): zero when the assumption holds,
   * about half of the aliased error in the worst placement. The checks below sweep the placement.
   */
  it.each([[1 / 3, "1 in 3"], [1 / 4, "1 in 4"], [1 / 5, "1 in 5"], [-1 / 4, "falling 1 in 4"], [1 / 7, "1 in 7"], [2 / 5, "2 in 5"]])(
    "moves a slanted edge (slope %s, %s) towards its true coverage for every placement, and changes nothing away from it", (slope) => {
      const width = 48, height = 32;
      const ratios: number[] = [];
      for (let phase = 0; phase < 10; phase += 1) {
        const intercept = (slope > 0 ? 8 : 22) + phase / 10 + 0.05;
        const image = halfPlane(width, height, slope, intercept);
        const truth = halfPlaneCoverage(width, height, slope, intercept);
        const result = smaa(image);
        // Interior of the image only: the image border ends runs artificially.
        const before = meanError(image, truth, 9), after = meanError(result, truth, 9);
        ratios.push(after / before);
        for (let y = 9; y < height - 9; y += 1) for (let x = 9; x < width - 9; x += 1) {
          const exact = at(truth, x, y);
          if (exact === 0 || exact === 1) expect(result[y]![x], `pixel ${x}, ${y} is not on the edge`).toBe(image[y]![x]);
        }
      }
      const mean = ratios.reduce((sum, ratio) => sum + ratio, 0) / ratios.length;
      // Never worse than the aliased image, and on average less than half its error.
      expect(Math.max(...ratios), `worst placement leaves ${(Math.max(...ratios) * 100).toFixed(0)}% of the aliased error`).toBeLessThan(0.8);
      expect(mean, `mean over placements leaves ${(mean * 100).toFixed(0)}% of the aliased error`).toBeLessThan(0.5);
    });

  it("is exact when the boundary crosses each run at its middle", () => {
    // Slope 1 in 5 through (1, 8.5): runs of five pixels, each crossed at its centre.
    const image = halfPlane(48, 32, 1 / 5, 8.3);
    const truth = halfPlaneCoverage(48, 32, 1 / 5, 8.3);
    expect(meanError(smaa(image), truth, 9)).toBeLessThan(0.0005);
    expect(meanError(image, truth, 9)).toBeGreaterThan(0.015);
  });

  it("leaves an axis-aligned rectangle exactly as it is, corners included", () => {
    const image = Array.from({ length: 20 }, (_row, y) => Array.from({ length: 24 }, (_cell, x) => (x >= 6 && x < 17 && y >= 5 && y < 14 ? 1 : 0)));
    expect(smaa(image)).toEqual(image);
  });

  it("leaves a long straight edge and a flat image alone", () => {
    const straight = Array.from({ length: 12 }, (_row, y) => Array.from({ length: 40 }, () => (y < 6 ? 1 : 0)));
    expect(smaa(straight)).toEqual(straight);
    const flat = Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => 1));
    expect(smaa(flat)).toEqual(flat);
  });

  it("blends only the pixel the boundary crosses: on a step, one side changes and the pixel across the edge does not", () => {
    // White below a line rising one pixel every four: within a run, the first pixels are short of the true edge.
    const image = halfPlane(40, 20, 1 / 4, 6.2);
    const result = smaa(image);
    let changedPairs = 0;
    for (let y = 9; y < 11; y += 1) for (let x = 9; x < 31; x += 1) {
      if (image[y]![x] === image[y - 1]![x]) continue; // not a horizontal edge between (x, y) and (x, y - 1)
      const upperChanged = result[y]![x] !== image[y]![x], lowerChanged = result[y - 1]![x] !== image[y - 1]![x];
      expect(upperChanged && lowerChanged, `both pixels across the edge at ${x}, ${y} changed`).toBe(false);
      if (upperChanged || lowerChanged) changedPairs += 1;
    }
    expect(changedPairs).toBeGreaterThan(6);
  });
});
