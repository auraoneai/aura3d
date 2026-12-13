import { describe, expect, it } from "vitest";
import { AnimationMixer, createClipFromMorphTargetSequence } from "@aura3d/animation";
import { boxLineGeometry, createColorMap, curvePresets, hsvToRgb, rgbToHsv, surfacePresets } from "@aura3d/engine/procedural";
import { createAuraTextGeometry, parseTypeface } from "../../../packages/engine/src/public/geometry-tools";

// R187-170-373 acceptance probes for rows whose implementation already exists (BoxLineGeometry,
// ColorConverter, CurveExtras, Lut, MorphAnimMesh, ParametricFunctions, TextGeometry). Each reference
// below is the r187 example source transcribed as an equation, so the comparison is independent of the
// Aura implementation.

const TAU = Math.PI * 2;
type V3 = readonly [number, number, number];
const close3 = (actual: readonly number[], expected: V3, tolerance: number, label: string): void => {
  for (let axis = 0; axis < 3; axis += 1) expect(Math.abs(actual[axis]! - expected[axis]), `${label} axis ${axis}`).toBeLessThanOrEqual(tolerance);
};

describe("R187-244 BoxLineGeometry", () => {
  it("default box is 24 segments over the 12 edges; a 2 by 3 by 4 grid is 48 segments", () => {
    const unit = boxLineGeometry();
    const positions = unit.positions as Float32Array;
    expect(unit.topology).toBe("lines");
    expect(positions.length / 6).toBe(24);
    const edges = new Set<string>();
    for (let i = 0; i < positions.length; i += 6) {
      const a = [...positions.subarray(i, i + 3)].join(","), b = [...positions.subarray(i + 3, i + 6)].join(",");
      edges.add([a, b].sort().join("|"));
    }
    expect(edges.size).toBe(12);
    const grid = boxLineGeometry({ widthSegments: 2, heightSegments: 3, depthSegments: 4 });
    expect((grid.positions as Float32Array).length / 6).toBe(48);
  });
});

describe("R187-247 ColorConverter", () => {
  it("HSV round trips the primaries, secondaries and greys within 1e-6", () => {
    const colors: V3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [0, 1, 1], [1, 0, 1], [0, 0, 0], [0.25, 0.25, 0.25], [0.5, 0.5, 0.5], [1, 1, 1]];
    for (const rgb of colors) {
      const { h, s, v } = rgbToHsv(...rgb);
      close3(hsvToRgb(h, s, v), rgb, 1e-6, rgb.join(","));
      if (rgb[0] === rgb[1] && rgb[1] === rgb[2]) expect([h, s]).toEqual([0, 0]);
    }
  });
});

describe("R187-252 CurveExtras", () => {
  // r187 examples/jsm/curves/CurveExtras.js getPoint, with each class's default scale.
  const s = (t: number) => t * TAU;
  const decorated = (turns: number, r: (a: number) => number, z: (a: number) => number) => (t: number): V3 => {
    const a = s(t);
    return [Math.cos(turns * a) * r(a), Math.sin(turns * a) * r(a), z(a)];
  };
  const torusKnot = (p: number, q: number) => (t: number): V3 => {
    const a = s(t);
    return [(2 + Math.cos(q * a)) * Math.cos(p * a), (2 + Math.cos(q * a)) * Math.sin(p * a), Math.sin(q * a)];
  };
  const cases: { name: string; aura: (t: number) => readonly number[]; three: (t: number) => V3; scale: number; closed: boolean }[] = [
    { name: "GrannyKnot", aura: (t) => curvePresets.grannyKnot(20).point(t), scale: 20, closed: true, three: (t) => {
      const a = s(t);
      return [-0.22 * Math.cos(a) - 1.28 * Math.sin(a) - 0.44 * Math.cos(3 * a) - 0.78 * Math.sin(3 * a),
        -0.1 * Math.cos(2 * a) - 0.27 * Math.sin(2 * a) + 0.38 * Math.cos(4 * a) + 0.46 * Math.sin(4 * a),
        0.7 * Math.cos(3 * a) - 0.4 * Math.sin(3 * a)];
    } },
    { name: "HeartCurve", aura: (t) => curvePresets.heart(5).point(t), scale: 5, closed: true, three: (t) => {
      const a = s(t);
      return [16 * Math.sin(a) ** 3, 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a), 0];
    } },
    { name: "VivianiCurve", aura: (t) => curvePresets.viviani(35).point(t), scale: 35, closed: true, three: (t) => {
      const a = t * 4 * Math.PI;
      return [1 + Math.cos(a), Math.sin(a), 2 * Math.sin(a / 2)];
    } },
    { name: "KnotCurve", aura: (t) => curvePresets.knot(50).point(t), scale: 50, closed: true, three: (t) => {
      const a = s(t);
      return [Math.sin(a), Math.cos(a) * (0.2 + Math.cos(a)), Math.sin(a) * (0.2 + Math.cos(a))];
    } },
    { name: "HelixCurve", aura: (t) => curvePresets.helix({ radius: 30, height: 150, turns: 5 }).point(t), scale: 1, closed: false, three: (t) => {
      const a = s(t) * 150 / 30;
      return [30 * Math.cos(a), 30 * Math.sin(a), 150 * t];
    } },
    { name: "TrefoilKnot", aura: (t) => curvePresets.trefoilKnot(10).point(t), scale: 10, closed: true, three: torusKnot(2, 3) },
    { name: "TorusKnot", aura: (t) => curvePresets.torusKnot({ scale: 10 }).point(t), scale: 10, closed: true, three: torusKnot(3, 4) },
    { name: "CinquefoilKnot", aura: (t) => curvePresets.cinquefoilKnot(10).point(t), scale: 10, closed: true, three: torusKnot(2, 5) },
    { name: "TrefoilPolynomialKnot", aura: (t) => curvePresets.trefoilPolynomialKnot(10).point(t), scale: 10, closed: false, three: (t) => {
      const x = t * 4 - 2;
      return [x ** 3 - 3 * x, x ** 4 - 4 * x * x, x ** 5 / 5 - 2 * x];
    } },
    { name: "FigureEightPolynomialKnot", aura: (t) => curvePresets.figureEightPolynomialKnot().point(t), scale: 1, closed: false, three: (t) => {
      const x = t * 8 - 4;
      return [(2 / 5) * x * (x * x - 7) * (x * x - 10), x ** 4 - 13 * x * x, (1 / 10) * x * (x * x - 4) * (x * x - 9) * (x * x - 12)];
    } },
    { name: "DecoratedTorusKnot4a", aura: (t) => curvePresets.decoratedTorusKnot4a(40).point(t), scale: 40, closed: true,
      three: decorated(2, (a) => 1 + 0.6 * (Math.cos(5 * a) + 0.75 * Math.cos(10 * a)), (a) => 0.35 * Math.sin(5 * a)) },
    { name: "DecoratedTorusKnot4b", aura: (t) => curvePresets.decoratedTorusKnot4b(40).point(t), scale: 40, closed: true,
      three: decorated(2, (a) => 1 + 0.45 * Math.cos(3 * a) + 0.4 * Math.cos(9 * a), (a) => 0.2 * Math.sin(9 * a)) },
    { name: "DecoratedTorusKnot5a", aura: (t) => curvePresets.decoratedTorusKnot5a(40).point(t), scale: 40, closed: true,
      three: decorated(3, (a) => 1 + 0.3 * Math.cos(5 * a) + 0.5 * Math.cos(10 * a), (a) => 0.2 * Math.sin(20 * a)) },
    { name: "DecoratedTorusKnot5c", aura: (t) => curvePresets.decoratedTorusKnot5c(40).point(t), scale: 40, closed: true,
      three: decorated(4, (a) => 1 + 0.5 * (Math.cos(5 * a) + 0.4 * Math.cos(20 * a)), (a) => 0.35 * Math.sin(15 * a)) }
  ];

  it("every mapped preset matches 101 analytic samples within 1e-5 after its declared scaling", () => {
    expect(cases).toHaveLength(Object.keys(curvePresets).length);
    for (const { name, aura, three, scale, closed } of cases) {
      for (let i = 0; i <= 100; i += 1) {
        const t = i / 100, p = three(t);
        close3(aura(t), [p[0] * scale, p[1] * scale, p[2] * scale], 1e-5 * Math.max(1, scale), `${name} t=${t}`);
      }
      const seam = Math.hypot(...aura(0).map((value, axis) => value - aura(1)[axis]!));
      if (closed) expect(seam, name).toBeLessThan(1e-9);
      else expect(seam, name).toBeGreaterThan(1);
    }
  });
});

describe("R187-263 Lut", () => {
  const MAPS: Record<"rainbow" | "cooltowarm" | "blackbody" | "grayscale", [number, number][]> = {
    rainbow: [[0, 0x0000ff], [0.2, 0x00ffff], [0.5, 0x00ff00], [0.8, 0xffff00], [1, 0xff0000]],
    cooltowarm: [[0, 0x3c4ec2], [0.2, 0x9bbcff], [0.5, 0xdcdcdc], [0.8, 0xf6a385], [1, 0xb40426]],
    blackbody: [[0, 0x000000], [0.2, 0x780000], [0.5, 0xe63200], [0.8, 0xffff00], [1, 0xffffff]],
    grayscale: [[0, 0x000000], [0.2, 0x404040], [0.5, 0x7f7f80], [0.8, 0xbfbfbf], [1, 0xffffff]]
  };
  const reference = (stops: [number, number][], alpha: number): V3 => {
    let k = 1;
    while (k < stops.length - 1 && stops[k]![0] < alpha) k += 1;
    const [p0, c0] = stops[k - 1]!, [p1, c1] = stops[k]!;
    const f = (alpha - p0) / (p1 - p0);
    const channel = (shift: number) => ((c0 >> shift) & 255) + ((((c1 >> shift) & 255) - ((c0 >> shift) & 255)) * f);
    return [channel(16), channel(8), channel(0)];
  };

  it("all four ramps match independent stop interpolation at 100 steps within one byte", () => {
    for (const [name, stops] of Object.entries(MAPS) as [keyof typeof MAPS, [number, number][]][]) {
      const map = createColorMap(name, { steps: 100 });
      for (let i = 0; i <= 100; i += 1) close3(map.rgb(i / 100), reference(stops, i / 100), 1, `${name} ${i}`);
      for (const [position, hex] of stops) expect(map.rgb(position)).toEqual([(hex >> 16) & 255, (hex >> 8) & 255, hex & 255]);
      const pixels = map.toPixels();
      expect(pixels.length).toBe(101 * 4);
      expect([...pixels.subarray(0, 3)]).toEqual(map.rgb(0));
      expect([...pixels.subarray(400, 403)]).toEqual(map.rgb(1));
    }
  });
});

describe("R187-267 MorphAnimMesh", () => {
  it("at 12 fps each of three poses reaches unit weight on its key and loops back to pose 1 at 0.25 s", () => {
    const clip = createClipFromMorphTargetSequence("cycle", [{ name: "a" }, { name: "b" }, { name: "c" }], 12);
    expect(clip.duration).toBeCloseTo(0.25, 12);
    const node = { name: "mesh", morphTargetDictionary: { a: 0, b: 1, c: 2 }, morphTargetInfluences: [0, 0, 0] };
    const mixer = new AnimationMixer(undefined, { root: node });
    const action = mixer.clipAction(clip).play();
    const at = (time: number): number[] => { action.time = time; mixer.update(0); return [...node.morphTargetInfluences]; };
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((pose, frame) => at(frame / 12).forEach((weight, i) => expect(weight).toBeCloseTo(pose[i]!, 12)));
    at(0.25 - 1e-9).forEach((weight, i) => expect(weight).toBeCloseTo([1, 0, 0][i]!, 6));
    action.time = 0.2;
    mixer.update(0.05 + 1 / 24);
    at(action.time).forEach((weight, i) => expect(weight).toBeCloseTo([0.5, 0.5, 0][i]!, 6));
  });
});

describe("R187-275 ParametricFunctions", () => {
  it("the Mobius strip matches at (u, 0) and (1 - u, 1) and the Klein bottle follows three's equation off its symmetry lines", () => {
    const strip = surfacePresets.mobius();
    for (let i = 0; i <= 20; i += 1) {
      const u = i / 20, a = strip(u, 0), b = strip(1 - u, 1);
      expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(1e-6);
    }
    // r187 ParametricFunctions.klein(v, u): u in [0, 2pi) along the bottle, v around the tube.
    const klein = (first: number, second: number): V3 => {
      const u = second * Math.PI * 2, v = first * TAU, r = 2 * (1 - Math.cos(u) / 2);
      const x = u < Math.PI ? 3 * Math.cos(u) * (1 + Math.sin(u)) + r * Math.cos(u) * Math.cos(v) : 3 * Math.cos(u) * (1 + Math.sin(u)) + r * Math.cos(v + Math.PI);
      const z = u < Math.PI ? -8 * Math.sin(u) - r * Math.sin(u) * Math.cos(v) : -8 * Math.sin(u);
      return [x, -r * Math.sin(v), z];
    };
    const aura = surfacePresets.klein();
    for (const [u, v] of [[0.13, 0.37], [0.71, 0.82], [0.29, 0.61], [0.94, 0.08], [0.55, 0.49]] as const) close3(aura(u, v), klein(u, v), 1e-9, `klein ${u},${v}`);
  });
});

describe("R187-291 TextGeometry", () => {
  const font = parseTypeface({
    familyName: "Aura Test", resolution: 1000, boundingBox: { yMin: -200, yMax: 1000 }, underlineThickness: 50,
    glyphs: { B: { ha: 700, o: "m 0 0 l 600 0 l 600 1000 l 0 1000 l 0 0 m 150 150 l 150 400 l 450 400 l 450 150 l 150 150 m 150 600 l 150 850 l 450 850 l 450 600 l 150 600" } }
  });

  it("a B with two counters keeps both holes open, cap and side groups partition every face, and missing glyphs are reported", () => {
    const { geometry, unsupportedCharacters } = createAuraTextGeometry("BZ", font, { size: 1, depth: 0.2 });
    const positions = geometry.positions as Float32Array;
    const vertices = positions.length / 3;
    expect(unsupportedCharacters).toEqual(["Z"]);
    const groups = geometry.groups!;
    expect(groups.map((group) => group.materialIndex)).toEqual([0, 1]);
    expect(groups[0]!.start).toBe(0);
    expect(groups[0]!.start + groups[0]!.count).toBe(groups[1]!.start);
    expect(groups[1]!.start + groups[1]!.count).toBe(vertices);
    // Front and back caps cover 0.6 - 2 * 0.075 of area each; the holes are not filled.
    let capArea = 0;
    for (let i = groups[0]!.start; i < groups[0]!.start + groups[0]!.count; i += 3) {
      const p = (k: number) => [positions[(i + k) * 3]!, positions[(i + k) * 3 + 1]!];
      const [a, b, c] = [p(0), p(1), p(2)];
      capArea += Math.abs((b[0]! - a[0]!) * (c[1]! - a[1]!) - (c[0]! - a[0]!) * (b[1]! - a[1]!)) / 2;
    }
    expect(capArea).toBeCloseTo(2 * (0.6 - 2 * 0.3 * 0.25), 6);
    // No cap vertex lies strictly inside either counter.
    for (let i = groups[0]!.start; i < groups[0]!.start + groups[0]!.count; i += 3) {
      const cx = (positions[i * 3]! + positions[i * 3 + 3]! + positions[i * 3 + 6]!) / 3;
      const cy = (positions[i * 3 + 1]! + positions[i * 3 + 4]! + positions[i * 3 + 7]!) / 3;
      const inHole = cx > 0.15 && cx < 0.45 && ((cy > 0.15 && cy < 0.4) || (cy > 0.6 && cy < 0.85));
      expect(inHole).toBe(false);
    }
  });
});
