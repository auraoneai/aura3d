import { describe, expect, it } from "vitest";
import {
  boxLineGeometry,
  createColorMap,
  createPerlinNoise3D,
  createSimplexNoise3D,
  curvePresets,
  gosperCurve,
  hilbertCurve2D,
  hilbertCurve3D,
  hsvToRgb,
  parametricSurface,
  randomPointInTriangle,
  rgbToHsv,
  sampleCurve,
  seededRandom,
  surfacePresets,
  sweepGeometry,
  type ProceduralVec3
} from "@aura3d/engine/procedural";

// three.js r187 parity: ImprovedNoise, CurveExtras, ParametricFunctions, GeometryUtils (hilbert, gosper,
// randomPointInTriangle), BoxLineGeometry, Lut and ColorConverter. Expected values come from each
// algorithm's definition, not from another implementation's output.

const f32 = (value: unknown): Float32Array => value as Float32Array;
const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((v, i) => v - b[i]!));
/** Component-wise equality to 12 decimals (treats -0 as 0 and absorbs one rounding step). */
const expectClose = (actual: readonly number[], expected: readonly number[]): void => {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((value, i) => expect(actual[i]).toBeCloseTo(value, 12));
};

describe("createPerlinNoise3D (ImprovedNoise)", () => {
  const noise = createPerlinNoise3D();

  it("matches the published check value of Perlin's reference implementation", () => {
    expect(noise(3.14, 42, 7)).toBe(0.13691995878400012);
  });

  it("is 0 on the integer lattice, bounded, continuous and periodic with the 256-cell table", () => {
    for (const p of [[0, 0, 0], [1, 2, 3], [-4, 17, 255], [100, -100, 50]] as const) expect(noise(p[0], p[1], p[2])).toBe(0);
    let min = Infinity, max = -Infinity, steepest = 0;
    const random = seededRandom(11);
    for (let i = 0; i < 4000; i += 1) {
      const x = random() * 40 - 20, y = random() * 40 - 20, z = random() * 40 - 20;
      const value = noise(x, y, z);
      min = Math.min(min, value); max = Math.max(max, value);
      steepest = Math.max(steepest, Math.abs(noise(x + 1e-4, y, z) - value) / 1e-4);
      expect(noise(x + 256, y, z)).toBeCloseTo(value, 9);
    }
    expect(min).toBeGreaterThanOrEqual(-1);
    expect(max).toBeLessThanOrEqual(1);
    expect(min).toBeLessThan(-0.5);
    expect(max).toBeGreaterThan(0.5);
    // The gradient of Perlin noise is bounded: no jumps.
    expect(steepest).toBeLessThan(4);
    // Continuous across cell borders (the quintic fade has zero first and second derivative there).
    expect(Math.abs(noise(2 - 1e-7, 0.4, 0.6) - noise(2 + 1e-7, 0.4, 0.6))).toBeLessThan(1e-6);
  });

  it("a seed selects a different, repeatable field, and it is a different function from simplex noise", () => {
    const a = createPerlinNoise3D(5), b = createPerlinNoise3D(5), c = createPerlinNoise3D(6);
    expect(a(1.3, 2.7, 0.2)).toBe(b(1.3, 2.7, 0.2));
    expect(a(1.3, 2.7, 0.2)).not.toBe(c(1.3, 2.7, 0.2));
    expect(a(1.3, 2.7, 0.2)).not.toBe(noise(1.3, 2.7, 0.2));
    expect(a(3, 4, 5)).toBe(0);
    expect(noise(0.5, 0.5, 0.5)).not.toBeCloseTo(createSimplexNoise3D(0)(0.5, 0.5, 0.5), 3);
    expect(() => createPerlinNoise3D(Number.NaN)).toThrow(/seed/);
  });
});

describe("curvePresets (CurveExtras)", () => {
  it("closed presets return to their start and open presets do not", () => {
    for (const [name, make] of Object.entries(curvePresets)) {
      const curve = (make as (arg?: never) => ReturnType<typeof curvePresets.heart>)();
      const start = curve.point(0), end = curve.point(1);
      expect(start.every(Number.isFinite), name).toBe(true);
      if (curve.closed) expect(distance(start, end), name).toBeLessThan(1e-9);
      else expect(distance(start, end), name).toBeGreaterThan(1);
    }
    expect(Object.keys(curvePresets)).toHaveLength(14);
  });

  it("each preset satisfies the equation of its curve", () => {
    // Torus knots lie on the torus (sqrt(x^2 + y^2) - 2)^2 + z^2 = 1.
    for (const knot of [curvePresets.trefoilKnot(), curvePresets.cinquefoilKnot(), curvePresets.torusKnot({ p: 3, q: 7 })]) {
      for (let i = 0; i < 50; i += 1) {
        const [x, y, z] = knot.point(i / 50);
        expect((Math.hypot(x, y) - 2) ** 2 + z * z).toBeCloseTo(1, 9);
      }
    }
    // Viviani's curve lies on the sphere of radius 2 and on the cylinder (x - 1)^2 + y^2 = 1.
    for (let i = 0; i < 50; i += 1) {
      const [x, y, z] = curvePresets.viviani().point(i / 50);
      expect(x * x + y * y + z * z).toBeCloseTo(4, 9);
      expect((x - 1) ** 2 + y * y).toBeCloseTo(1, 9);
    }
    // The limacon knot: its distance from the X axis is |0.2 + cos a| and x = sin a.
    for (let i = 0; i < 50; i += 1) {
      const angle = (i / 50) * Math.PI * 2;
      const [x, y, z] = curvePresets.knot().point(i / 50);
      expect(x).toBeCloseTo(Math.sin(angle), 12);
      expect(Math.hypot(y, z)).toBeCloseTo(Math.abs(0.2 + Math.cos(angle)), 12);
    }
    // Helix: constant radius, height linear in t, the requested number of turns.
    const helix = curvePresets.helix({ radius: 2, height: 6, turns: 3 });
    for (let i = 0; i <= 30; i += 1) {
      const [x, y, z] = helix.point(i / 30);
      expect(Math.hypot(x, y)).toBeCloseTo(2, 9);
      expect(z).toBeCloseTo((6 * i) / 30, 9);
    }
    expect(helix.point(1 / 3)[0]).toBeCloseTo(2, 9);
    // Heart: symmetric about the Y axis, in the XY plane, 32 wide, cusp at the top centre.
    const heart = curvePresets.heart();
    for (let i = 1; i < 40; i += 1) {
      const a = heart.point(i / 80), b = heart.point(1 - i / 80);
      expect(a[0]).toBeCloseTo(-b[0], 9);
      expect(a[1]).toBeCloseTo(b[1], 9);
      expect(a[2]).toBe(0);
    }
    expect(heart.point(0.25)[0]).toBeCloseTo(16, 9);
    expectClose(heart.point(0), [0, 5, 0]);
    // Polynomial long knots at s = 0 (t = 0.5) and their published end values.
    expectClose(curvePresets.trefoilPolynomialKnot().point(0.5), [0, 0, 0]);
    expectClose(curvePresets.trefoilPolynomialKnot().point(1), [2, 0, 32 / 5 - 4]);
    expectClose(curvePresets.figureEightPolynomialKnot().point(0.5), [0, 0, 0]);
    // Decorated torus knots: the radius modulation at a = 0 is 1 + the sum of the cosine amplitudes.
    expect(curvePresets.decoratedTorusKnot4a().point(0)[0]).toBeCloseTo(1 + 0.6 + 0.45, 12);
    expect(curvePresets.decoratedTorusKnot4b().point(0)[0]).toBeCloseTo(1 + 0.45 + 0.4, 12);
    expect(curvePresets.decoratedTorusKnot5a().point(0)[0]).toBeCloseTo(1 + 0.3 + 0.5, 12);
    expect(curvePresets.decoratedTorusKnot5c().point(0)[0]).toBeCloseTo(1 + 0.5 + 0.2, 12);
  });

  it("scales uniformly, validates options and sweeps into a closed tube", () => {
    const unit = curvePresets.grannyKnot().point(0.3), big = curvePresets.grannyKnot(3).point(0.3);
    unit.forEach((value, axis) => expect(big[axis]).toBeCloseTo(value * 3, 12));
    expect(() => curvePresets.heart(0)).toThrow(/scale/);
    expect(() => curvePresets.torusKnot({ p: 0 })).toThrow(/positive integer/);
    expect(() => curvePresets.helix({ radius: -1 })).toThrow(/helix/);
    const samples = sampleCurve(curvePresets.trefoilKnot(), 200);
    expect(samples.points).toHaveLength(201);
    const tube = sweepGeometry({ path: curvePresets.trefoilKnot(0.5), steps: 120, radius: 0.1, radialSegments: 8 });
    const positions = f32(tube.positions);
    expect(positions.every(Number.isFinite)).toBe(true);
    // The tube stays within the knot's extent (torus of radii 1 and 0.5 at this scale) plus its radius.
    for (let i = 0; i < positions.length; i += 3) {
      expect(Math.hypot(positions[i]!, positions[i + 1]!)).toBeLessThanOrEqual(1.5 + 0.11);
      expect(Math.abs(positions[i + 2]!)).toBeLessThanOrEqual(0.5 + 0.11);
    }
  });
});

describe("surfacePresets (ParametricFunctions)", () => {
  it("sphere and torus satisfy their implicit equations and build valid meshes", () => {
    const sphere = surfacePresets.sphere(2), torus = surfacePresets.torus(3, 0.5);
    for (let i = 0; i <= 10; i += 1) for (let j = 0; j <= 10; j += 1) {
      const p = sphere(i / 10, j / 10), q = torus(i / 10, j / 10);
      expect(Math.hypot(...p)).toBeCloseTo(2, 9);
      expect((Math.hypot(q[0], q[2]) - 3) ** 2 + q[1] * q[1]).toBeCloseTo(0.25, 9);
    }
    const mesh = parametricSurface({ fn: sphere, uSegments: 24, vSegments: 12, wrapU: true });
    const positions = f32(mesh.positions), normals = f32(mesh.normals);
    // Normals are radial, to within the grid's sampling.
    let aligned = 0;
    for (let i = 0; i < positions.length; i += 3) {
      const dot = (positions[i]! * normals[i]! + positions[i + 1]! * normals[i + 1]! + positions[i + 2]! * normals[i + 2]!) / 2;
      if (Math.abs(Math.abs(dot) - 1) < 1e-3) aligned += 1;
    }
    expect(aligned).toBe(positions.length / 3);
    expect(mesh.bounds!.max[1]).toBeCloseTo(2, 5);
    expect(surfacePresets.plane(4, 2)(0.5, 0.5)).toEqual([2, 0, 1]);
  });

  it("the Mobius strip joins itself with a half twist and its centre line is a circle", () => {
    const strip = surfacePresets.mobius(2, 1);
    for (let i = 0; i <= 10; i += 1) {
      const u = i / 10;
      // Going once around (v: 0 -> 1) lands on the opposite side of the strip (u -> 1 - u).
      const a = strip(u, 0), b = strip(1 - u, 1);
      expect(distance(a, b)).toBeLessThan(1e-9);
      const centre = strip(0.5, i / 10);
      expect(Math.hypot(centre[0], centre[1])).toBeCloseTo(2, 9);
      expect(centre[2]).toBeCloseTo(0, 9);
    }
    // The strip is `width` across everywhere.
    for (const v of [0, 0.2, 0.5, 0.9]) expect(distance(strip(0, v), strip(1, v))).toBeCloseTo(1, 9);
    expect(() => surfacePresets.mobius(0)).toThrow(/radius/);
    const mesh = parametricSurface({ fn: strip, uSegments: 4, vSegments: 48 });
    expect(f32(mesh.positions).every(Number.isFinite)).toBe(true);
  });

  it("the solid Mobius band and the Klein bottle are closed in both parameters", () => {
    const band = surfacePresets.mobius3d(2.25, 0.125, 0.65);
    for (let i = 0; i <= 8; i += 1) {
      const t = i / 8;
      // Around the tube: periodic in v.
      expect(distance(band(t, 0), band(t, 1))).toBeLessThan(1e-9);
      // Once around the circle the tube has turned half a turn: v shifts by half.
      expect(distance(band(0, t), band(1, (t + 0.5) % 1))).toBeLessThan(1e-9);
    }
    const klein = surfacePresets.klein();
    for (let i = 0; i <= 8; i += 1) {
      const t = i / 8;
      // Around the tube: periodic in u.
      expect(distance(klein(0, t), klein(1, t))).toBeLessThan(1e-9);
      // The bottle closes with its tube reversed: v = 0 and v = 1 are the same circle run the other way.
      expect(distance(klein(t, 0), klein((1.5 - t) % 1, 1))).toBeLessThan(1e-9);
    }
    // Two points of the standard parametrisation: the base of the bottle and the top of the handle.
    // At v = 0 the tube radius is 1 around x = 3; at v = 0.5 it is 3 around x = -3.
    expectClose(klein(0, 0), [4, 0, 0]);
    expectClose(klein(0, 0.5), [-3 - 3, 0, 0]);
    const mesh = parametricSurface({ fn: klein, uSegments: 24, vSegments: 48, wrapU: true });
    expect(f32(mesh.positions).every(Number.isFinite)).toBe(true);
    expect(mesh.bounds!.max[0] - mesh.bounds!.min[0]).toBeGreaterThan(5);
  });
});

describe("space-filling curves and box lines (GeometryUtils, BoxLineGeometry)", () => {
  it("a 2D Hilbert curve visits every cell once, moving one cell at a time", () => {
    for (const order of [1, 2, 3, 5]) {
      const points = hilbertCurve2D({ order, size: 2 ** order });
      const cells = 2 ** order;
      expect(points).toHaveLength(cells * cells);
      const seen = new Set(points.map(([x, y]) => `${x},${y}`));
      expect(seen.size).toBe(cells * cells);
      for (let i = 1; i < points.length; i += 1) expect(distance(points[i]!, points[i - 1]!)).toBeCloseTo(1, 12);
      for (const [x, y] of points) {
        expect(Math.abs(x)).toBeLessThan(cells / 2);
        expect(Math.abs(y)).toBeLessThan(cells / 2);
        // Cell centres.
        expect(Math.abs((x + cells / 2) % 1)).toBeCloseTo(0.5, 12);
      }
    }
    expect(hilbertCurve2D({ order: 1, size: 2, center: [10, 20] })[0]).toEqual([9.5, 19.5]);
    expect(() => hilbertCurve2D({ order: 0 })).toThrow(/order/);
    expect(() => hilbertCurve2D({ size: 0 })).toThrow(/size/);
  });

  it("a 3D Hilbert curve visits every cell of the cube once through face neighbours", () => {
    for (const order of [1, 2, 3]) {
      const points = hilbertCurve3D({ order, size: 2 ** order });
      expect(points).toHaveLength(8 ** order);
      expect(new Set(points.map((p) => p.join(","))).size).toBe(8 ** order);
      for (let i = 1; i < points.length; i += 1) expect(distance(points[i]!, points[i - 1]!)).toBeCloseTo(1, 12);
    }
    expect(() => hilbertCurve3D({ order: 7 })).toThrow(/order/);
  });

  it("the Gosper curve has 7^order unit steps on a hexagonal lattice and never revisits a point", () => {
    expect(gosperCurve({ order: 0 })).toEqual([[0, 0], [1, 0]]);
    for (const order of [1, 2, 3, 4]) {
      const points = gosperCurve({ order, step: 0.5 });
      expect(points).toHaveLength(7 ** order + 1);
      for (let i = 1; i < points.length; i += 1) expect(distance(points[i]!, points[i - 1]!)).toBeCloseTo(0.5, 12);
      expect(new Set(points.map(([x, y]) => `${x.toFixed(9)},${y.toFixed(9)}`)).size).toBe(points.length);
    }
    // Each order scales the end-to-end distance by sqrt(7), the Gosper island's scaling factor.
    const span = (order: number) => { const p = gosperCurve({ order }); return distance(p[0]!, p[p.length - 1]!); };
    expect(span(1)).toBeCloseTo(Math.sqrt(7), 9);
    expect(span(3)).toBeCloseTo(Math.sqrt(7) ** 3, 9);
    expect(() => gosperCurve({ order: 8 })).toThrow(/order/);
  });

  it("random points in a triangle are inside it and uniformly spread", () => {
    const a: ProceduralVec3 = [0, 0, 0], b: ProceduralVec3 = [4, 0, 0], c: ProceduralVec3 = [0, 2, 0];
    const random = seededRandom(3);
    let nearA = 0, sumX = 0, sumY = 0;
    const count = 20_000;
    for (let i = 0; i < count; i += 1) {
      const [x, y, z] = randomPointInTriangle(a, b, c, random);
      expect(z).toBe(0);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(x / 4 + y / 2).toBeLessThanOrEqual(1 + 1e-12);
      // The sub-triangle scaled by 1/2 about A has a quarter of the area.
      if (x / 4 + y / 2 <= 0.5) nearA += 1;
      sumX += x; sumY += y;
    }
    expect(nearA / count).toBeGreaterThan(0.24);
    expect(nearA / count).toBeLessThan(0.26);
    // The mean is the centroid.
    expect(sumX / count).toBeCloseTo(4 / 3, 1);
    expect(sumY / count).toBeCloseTo(2 / 3, 1);
    expect(randomPointInTriangle(a, b, c, seededRandom(9))).toEqual(randomPointInTriangle(a, b, c, seededRandom(9)));
  });

  it("box line geometry draws one loop per division on every axis", () => {
    const edges = boxLineGeometry({ width: 2, height: 4, depth: 6 });
    const positions = f32(edges.positions);
    expect(edges.topology).toBe("lines");
    // 3 axes x 2 planes x 4 segments, 2 vertices each.
    expect(positions.length / 3).toBe(48);
    expect(edges.bounds).toEqual({ min: [-1, -2, -3], max: [1, 2, 3] });
    // Every vertex is a box corner.
    for (let i = 0; i < positions.length; i += 3) {
      expect(Math.abs(positions[i]!)).toBe(1);
      expect(Math.abs(positions[i + 1]!)).toBe(2);
      expect(Math.abs(positions[i + 2]!)).toBe(3);
    }
    const grid = boxLineGeometry({ width: 6, height: 3, depth: 6, widthSegments: 12, heightSegments: 6, depthSegments: 12 });
    const gridPositions = f32(grid.positions);
    expect(gridPositions.length / 3).toBe((13 + 7 + 13) * 8);
    // Every segment lies on the surface of the box: both ends share a coordinate at an extreme.
    let total = 0;
    for (let i = 0; i < gridPositions.length; i += 6) {
      const p = [gridPositions[i]!, gridPositions[i + 1]!, gridPositions[i + 2]!], q = [gridPositions[i + 3]!, gridPositions[i + 4]!, gridPositions[i + 5]!];
      const onFace = [3, 1.5, 3].some((half, axis) => Math.abs(p[axis]!) === half && p[axis] === q[axis]);
      expect(onFace).toBe(true);
      total += distance(p, q);
    }
    // 13 loops of perimeter 2(3 + 6), 7 loops of 2(6 + 6), 13 loops of 2(6 + 3).
    expect(total).toBeCloseTo(13 * 18 + 7 * 24 + 13 * 18, 6);
    expect(() => boxLineGeometry({ width: 0 })).toThrow(/dimensions/);
    expect(() => boxLineGeometry({ widthSegments: 1.5 })).toThrow(/segments/);
  });
});

describe("createColorMap and HSV conversion (Lut, ColorConverter)", () => {
  it("maps the range ends and the stops to their colours", () => {
    const rainbow = createColorMap("rainbow", { steps: 10 });
    expect(rainbow.css(0)).toBe("#0000ff");
    expect(rainbow.css(0.2)).toBe("#00ffff");
    expect(rainbow.css(0.5)).toBe("#00ff00");
    expect(rainbow.css(0.8)).toBe("#ffff00");
    expect(rainbow.css(1)).toBe("#ff0000");
    // Halfway between the stops at 0 and 0.2 (blue to cyan).
    expect(rainbow.rgb(0.1)).toEqual([0, 128, 255]);
    // Out-of-range values clamp.
    expect(rainbow.css(-5)).toBe("#0000ff");
    expect(rainbow.css(5)).toBe("#ff0000");
    expect(createColorMap("blackbody", { min: 300, max: 1500 }).css(900)).toBe("#e63200");
    expect(createColorMap("grayscale").css(1)).toBe("#ffffff");
    expect(createColorMap("cooltowarm").css(0)).toBe("#3c4ec2");
  });

  it("quantises to steps + 1 entries and converts to linear RGBA for vertex colours", () => {
    const two = createColorMap([[0, 0x000000], [1, 0xffffff]], { steps: 2, min: 10, max: 20 });
    expect([10, 12, 13, 17, 18, 20].map((value) => two.css(value))).toEqual(["#000000", "#000000", "#808080", "#808080", "#ffffff", "#ffffff"]);
    const mid = two.color(15);
    // The table entry is sRGB 0.5 (not rounded to a byte), which is 0.2140 in linear light.
    expect(mid[0]).toBeCloseTo(0.2140411, 6);
    expect(mid[3]).toBe(1);
    expect(two.color(20)).toEqual([1, 1, 1, 1]);
    const packed = two.colors([10, 15, 20]);
    expect(packed).toHaveLength(12);
    expect(packed[4]).toBeCloseTo(0.2140411, 6);
    expect(Array.from(two.toPixels())).toEqual([0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
    expect(Array.from(two.toPixels(5).filter((_, i) => i % 4 === 0))).toEqual([0, 128, 128, 255, 255]);
    // Stops read as linear values: colour() returns the interpolated channel unconverted (three's Lut.getColor).
    const linear = createColorMap([[0, 0x000000], [1, 0xffffff]], { steps: 2, min: 10, max: 20, stopColorSpace: "linear" });
    expect(linear.color(15)).toEqual([0.5, 0.5, 0.5, 1]);
    expect(linear.css(15)).toBe("#808080");
    expect(Array.from(linear.colors([10, 15, 20]))).toEqual([0, 0, 0, 1, 0.5, 0.5, 0.5, 1, 1, 1, 1, 1]);
    // The table is not rounded to bytes: a third of the way from 0 to 255 is exactly 1/3 in linear mode.
    expect(createColorMap([[0, 0x000000], [1, 0xffffff]], { steps: 3, stopColorSpace: "linear" }).color(1 / 3)[0]).toBeCloseTo(1 / 3, 12);
  });

  it("rejects malformed maps", () => {
    expect(() => createColorMap("viridis" as never)).toThrow(/unknown colour map/);
    expect(() => createColorMap([[0, 0]])).toThrow(/two stops/);
    expect(() => createColorMap([[0, 0], [0.5, 0xffffff]])).toThrow(/start at 0 and end at 1/);
    expect(() => createColorMap([[0, 0], [0.6, 1], [0.4, 2], [1, 3]])).toThrow(/increase/);
    expect(() => createColorMap("rainbow", { min: 1, max: 1 })).toThrow(/min < max/);
    expect(() => createColorMap("rainbow", { steps: 0 })).toThrow(/steps/);
    expect(() => createColorMap("rainbow", { stopColorSpace: "p3" as never })).toThrow(/stopColorSpace/);
    expect(() => createColorMap("rainbow").css(Number.NaN)).toThrow(/number/);
  });

  it("converts HSV to RGB and back", () => {
    expectClose(hsvToRgb(0, 1, 1), [1, 0, 0]);
    expectClose(hsvToRgb(1 / 3, 1, 1), [0, 1, 0]);
    expectClose(hsvToRgb(2 / 3, 1, 1), [0, 0, 1]);
    expectClose(hsvToRgb(1 / 12, 1, 1), [1, 0.5, 0]);
    expectClose(hsvToRgb(0.4, 0, 0.3), [0.3, 0.3, 0.3]);
    expectClose(hsvToRgb(0.5, 1, 0.5), [0, 0.5, 0.5]);
    // Hue wraps; saturation and value clamp.
    expectClose(hsvToRgb(1.25, 2, 1), hsvToRgb(0.25, 1, 1));
    expectClose(hsvToRgb(-0.75, 1, 5), hsvToRgb(0.25, 1, 1));
    const orange = rgbToHsv(1, 0.5, 0);
    expectClose([orange.h, orange.s, orange.v], [1 / 12, 1, 1]);
    expect(rgbToHsv(0.2, 0.2, 0.2)).toEqual({ h: 0, s: 0, v: 0.2 });
    expect(rgbToHsv(0, 0, 0)).toEqual({ h: 0, s: 0, v: 0 });
    const random = seededRandom(21);
    for (let i = 0; i < 500; i += 1) {
      const rgb = [random(), random(), random()] as const;
      const { h, s, v } = rgbToHsv(rgb[0], rgb[1], rgb[2]);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
      const back = hsvToRgb(h, s, v);
      rgb.forEach((channel, c) => expect(back[c]).toBeCloseTo(channel, 12));
    }
    expect(() => hsvToRgb(Number.NaN, 1, 1)).toThrow(/finite/);
  });
});
