// Outline text geometry from typeface.json fonts (three.js r187 parity: FontLoader, Font.generateShapes,
// TextGeometry).
//
// `text3D` without a font builds each glyph from a 5 x 7 block pattern, and with a loaded font draws
// flat SDF quads. Neither gives extruded text in a real typeface. This module reads the typeface.json
// format (the JSON outline format facetype.js produces and three.js ships its example fonts in), turns
// each glyph outline into contours with holes, and extrudes them with the engine's own extruder, so
// depth, bevel and curve resolution behave like any other extruded shape.
//
// The format: `resolution` font units per em, `glyphs[char] = { ha, o }` where `ha` is the advance
// width and `o` an outline program of space-separated commands: `m x y` (move), `l x y` (line),
// `q x y cx cy` (quadratic to x,y with control cx,cy) and `b x y c1x c1y c2x c2y` (cubic to x,y).

import { extrudeParityMesh, shapeParityMesh } from "@aura3d/rendering";
import { defineAuraCustomGeometry, type AuraCustomGeometrySpec } from "../RootGeometry.js";

/**
 * A typeface.json document, as loaded with `await (await fetch(url)).json()`.
 *
 * @example
 * import type { AuraTypefaceData } from "@aura3d/engine/geometry-tools";
 *
 * // One glyph: a unit square "I" in a font with 1000 units per em.
 * const data: AuraTypefaceData = {
 *   resolution: 1000,
 *   glyphs: { I: { ha: 400, o: "m 100 0 l 300 0 l 300 700 l 100 700 l 100 0" } }
 * };
 */
export interface AuraTypefaceData {
  readonly glyphs: Readonly<Record<string, { readonly ha: number; readonly o?: string; readonly x_min?: number; readonly x_max?: number }>>;
  /** Font units per em. */
  readonly resolution: number;
  readonly familyName?: string;
  readonly ascender?: number;
  readonly descender?: number;
  readonly underlinePosition?: number;
  readonly underlineThickness?: number;
  /** A bounding box; `yMax - yMin + underlineThickness` is the line height three.js uses. */
  readonly boundingBox?: { readonly yMin: number; readonly yMax: number; readonly xMin?: number; readonly xMax?: number };
  readonly lineHeight?: number;
}

/** A closed contour as `[x, y]` points, in world units. */
type Ring = [number, number][];

/**
 * One glyph outline placed on a line: an outer contour and the holes inside it.
 *
 * @example
 * import { parseTypeface } from "@aura3d/engine/geometry-tools";
 * import type { AuraTextShape } from "@aura3d/engine/geometry-tools";
 *
 * const font = parseTypeface({ resolution: 1000, glyphs: { I: { ha: 400, o: "m 100 0 l 300 0 l 300 700 l 100 700 l 100 0" } } });
 * const shapes: readonly AuraTextShape[] = font.generateShapes("I", 1);
 * // shapes[0].outline has 4 points, shapes[0].holes is empty.
 */
export interface AuraTextShape {
  readonly outline: readonly (readonly [number, number])[];
  readonly holes: readonly (readonly (readonly [number, number])[])[];
  /** The character of the text this contour belongs to. */
  readonly character: string;
}

/**
 * Layout options shared by `generateShapes` and `createAuraTextGeometry`.
 *
 * @example
 * import type { AuraTextLayoutOptions } from "@aura3d/engine/geometry-tools";
 *
 * const layout: AuraTextLayoutOptions = { curveSegments: 6, letterSpacing: 0.05, lineHeight: 1.2, align: "center" };
 */
export interface AuraTextLayoutOptions {
  /** Straight segments per curved outline segment. Default 12, three's `curveSegments`. */
  readonly curveSegments?: number;
  /** Extra advance after every glyph, in world units. Default 0. */
  readonly letterSpacing?: number;
  /** Line advance as a multiple of the font's own line height. Default 1. */
  readonly lineHeight?: number;
  /** Horizontal alignment of each line about x = 0. Default `"left"` (the line starts at x = 0). */
  readonly align?: "left" | "center" | "right";
  /** Text layout direction matching three.js r187 Font/TextGeometry (`"ltr"`, `"rtl"`, or vertical `"tb"`). Default `"ltr"`. */
  readonly direction?: "ltr" | "rtl" | "tb";
}

/**
 * A parsed font: glyph lookup, text measurement and outline generation (three's `Font`).
 *
 * @example
 * import { parseTypeface } from "@aura3d/engine/geometry-tools";
 * import type { AuraTypeface } from "@aura3d/engine/geometry-tools";
 *
 * const font: AuraTypeface = parseTypeface({ resolution: 1000, glyphs: { I: { ha: 400, o: "m 100 0 l 300 0 l 300 700 l 100 700 l 100 0" } } });
 * const width = font.measure("III", 2).width; // 3 glyphs x 400 units x 2 / 1000 = 2.4
 */
export interface AuraTypeface {
  readonly familyName: string;
  /** Font units per em. */
  readonly resolution: number;
  /** Line advance in em. */
  readonly lineHeight: number;
  hasGlyph(character: string): boolean;
  /** Characters of `text` (other than line breaks) the font has no glyph for. */
  unsupported(text: string): string[];
  /** Width of the widest line and total height, in world units, for a font size in world units per em. */
  measure(text: string, size?: number, options?: Pick<AuraTextLayoutOptions, "letterSpacing" | "lineHeight" | "direction">): { readonly width: number; readonly height: number; readonly lines: number };
  /** Glyph outlines of `text` laid out on lines, in world units (three's `Font.generateShapes`). */
  generateShapes(text: string, size?: number, options?: AuraTextLayoutOptions): AuraTextShape[];
}

const MAX_TEXT_UNITS = 4096;
const MAX_OUTLINE_TOKENS = 65_536;

function ringArea(ring: readonly (readonly [number, number])[]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

function pointInRing(x: number, y: number, ring: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i]!, b = ring[j]!;
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** A point strictly inside the ring: the midpoint of an edge, nudged along the inward normal. */
function interiorPoint(ring: readonly (readonly [number, number])[]): readonly [number, number] {
  const sign = ringArea(ring) >= 0 ? 1 : -1;
  let best: readonly [number, number] = ring[0]!;
  let longest = -1;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const length = Math.hypot(dx, dy);
    if (length <= longest) continue;
    const step = length * 1e-3;
    const candidate: readonly [number, number] = [(a[0] + b[0]) / 2 - (dy / length) * step * sign, (a[1] + b[1]) / 2 + (dx / length) * step * sign];
    if (!pointInRing(candidate[0], candidate[1], ring)) continue;
    longest = length;
    best = candidate;
  }
  return best;
}

/** Decode one glyph outline program into closed rings in font units. */
function outlineRings(program: string, segments: number, label: string): Ring[] {
  const tokens = program.split(/\s+/).filter((token) => token.length > 0);
  if (tokens.length > MAX_OUTLINE_TOKENS) throw new RangeError(`${label} outline exceeds ${MAX_OUTLINE_TOKENS} tokens.`);
  const rings: Ring[] = [];
  let ring: Ring | undefined;
  let x = 0, y = 0;
  let index = 0;
  const number = (): number => {
    const value = Number(tokens[index]);
    index += 1;
    if (!Number.isFinite(value)) throw new RangeError(`${label} outline has a non-numeric coordinate.`);
    return value;
  };
  const push = (px: number, py: number): void => {
    if (!ring) throw new RangeError(`${label} outline draws before its first move command.`);
    const last = ring[ring.length - 1];
    if (!last || last[0] !== px || last[1] !== py) ring.push([px, py]);
    x = px; y = py;
  };
    const close = (): void => {
      if (!ring) return;
      if (ring.length > 1 && ring[0]![0] === ring[ring.length - 1]![0] && ring[0]![1] === ring[ring.length - 1]![1]) ring.pop();
      // Keep non-degenerate rings including symmetric self-crossing contours whose signed area cancels before splitting.
      if (ring.length >= 3) {
        const hasArea = Math.abs(ringArea(ring)) > 1e-9;
        if (hasArea) rings.push(ring);
        else {
          const split = resolveSelfCrossings([ring]);
          for (const sub of split) rings.push(sub);
        }
      }
      ring = undefined;
    };
  while (index < tokens.length) {
    const command = tokens[index]!;
    index += 1;
    switch (command) {
      case "m": {
        close();
        ring = [];
        x = number(); y = number();
        ring.push([x, y]);
        break;
      }
      case "l":
        push(number(), number());
        break;
      case "q": {
        const ex = number(), ey = number(), cx = number(), cy = number();
        const sx = x, sy = y;
        for (let i = 1; i <= segments; i += 1) {
          const t = i / segments, u = 1 - t;
          push(u * u * sx + 2 * u * t * cx + t * t * ex, u * u * sy + 2 * u * t * cy + t * t * ey);
        }
        break;
      }
      case "b": {
        const ex = number(), ey = number(), c1x = number(), c1y = number(), c2x = number(), c2y = number();
        const sx = x, sy = y;
        for (let i = 1; i <= segments; i += 1) {
          const t = i / segments, u = 1 - t;
          push(u * u * u * sx + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * ex, u * u * u * sy + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ey);
        }
        break;
      }
      case "z":
        close();
        break;
      default:
        throw new RangeError(`${label} outline has an unknown command '${command}'.`);
    }
  }
  close();
  return rings;
}

function segmentIntersection(
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
  d: readonly [number, number],
): [number, number] | undefined {
  const rX = b[0] - a[0], rY = b[1] - a[1];
  const sX = d[0] - c[0], sY = d[1] - c[1];
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) <= 1e-12) return undefined;
  const qpX = c[0] - a[0], qpY = c[1] - a[1];
  const t = (qpX * sY - qpY * sX) / denom;
  const u = (qpX * rY - qpY * rX) / denom;
  const eps = 1e-7;
  if (t > eps && t < 1 - eps && u > eps && u < 1 - eps) {
    return [a[0] + t * rX, a[1] + t * rY];
  }
  return undefined;
}

function dedupeRing(ring: Ring): Ring {
  const out: Ring = [];
  for (const pt of ring) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-9) out.push(pt);
  }
  while (out.length > 1 && Math.hypot(out[0]![0] - out[out.length - 1]![0], out[0]![1] - out[out.length - 1]![1]) <= 1e-9) {
    out.pop();
  }
  return out;
}

/**
 * Split self-crossing rings (e.g. figure-8 / bow-tie glyph contours or cusps) at proper edge
 * intersections into simple non-crossing sub-rings so extrusion and triangulation succeed cleanly.
 */
function resolveSelfCrossings(rings: readonly Ring[]): Ring[] {
  const resolved: Ring[] = [];
  const queue: Ring[] = [...rings];
  let splits = 0;
  const MAX_SPLITS = 128;

  while (queue.length > 0) {
    const ring = dedupeRing(queue.shift()!);
    if (ring.length < 3) continue;
    let found = false;
    if (splits < MAX_SPLITS) {
      const n = ring.length;
      outer: for (let i = 0; i < n; i += 1) {
        const a = ring[i]!, b = ring[(i + 1) % n]!;
        for (let j = i + 2; j < n; j += 1) {
          if (i === 0 && j === n - 1) continue; // adjacent across wrap
          const c = ring[j]!, d = ring[(j + 1) % n]!;
          const p = segmentIntersection(a, b, c, d);
          if (!p) continue;
          const r1: Ring = [p];
          for (let k = i + 1; k <= j; k += 1) r1.push(ring[k]!);
          const r2: Ring = [p];
          for (let k = j + 1; k < n; k += 1) r2.push(ring[k]!);
          for (let k = 0; k <= i; k += 1) r2.push(ring[k]!);
          queue.push(r1, r2);
          splits += 1;
          found = true;
          break outer;
        }
      }
    }
    if (!found && Math.abs(ringArea(ring)) > 1e-9) {
      resolved.push(ring);
    }
  }
  return resolved;
}

/**
 * Group rings into outer contours and their holes by containment depth: a ring inside an even number
 * of other rings is solid, inside an odd number a hole of the smallest ring around it. This does not
 * depend on the winding direction, which differs between TrueType and PostScript sources.
 */
function ringsToShapes(rawRings: readonly Ring[]): { outline: Ring; holes: Ring[] }[] {
  const rings = resolveSelfCrossings(rawRings);
  const probes = rings.map(interiorPoint);
  const areas = rings.map((ring) => Math.abs(ringArea(ring)));
  const parents = rings.map((_, i) => {
    let parent = -1;
    let depth = 0;
    for (let j = 0; j < rings.length; j += 1) {
      if (j === i || areas[j]! <= areas[i]! || !pointInRing(probes[i]![0], probes[i]![1], rings[j]!)) continue;
      depth += 1;
      if (parent === -1 || areas[j]! < areas[parent]!) parent = j;
    }
    return { parent, depth };
  });
  const shapes = new Map<number, { outline: Ring; holes: Ring[] }>();
  rings.forEach((ring, i) => { if (parents[i]!.depth % 2 === 0) shapes.set(i, { outline: ring, holes: [] }); });
  rings.forEach((ring, i) => {
    const { parent, depth } = parents[i]!;
    if (depth % 2 === 1) shapes.get(parent)?.holes.push(ring);
  });
  return [...shapes.values()];
}

/**
 * Parse a typeface.json document into a font (three's `FontLoader.parse`). Glyph outlines are decoded
 * on first use and cached per curve resolution.
 *
 * @example
 * import { parseTypeface } from "@aura3d/engine/geometry-tools";
 * import type { AuraTypefaceData } from "@aura3d/engine/geometry-tools";
 *
 * async function loadFont(url: string) {
 *   const data = (await (await fetch(url)).json()) as AuraTypefaceData;
 *   return parseTypeface(data);
 * }
 * void loadFont("/fonts/helvetiker_regular.typeface.json").then((font) => font.measure("Hello", 1).width);
 */
export function parseTypeface(data: AuraTypefaceData): AuraTypeface {
  if (!data || typeof data !== "object" || !data.glyphs || typeof data.glyphs !== "object") throw new TypeError("parseTypeface requires a typeface.json object with a glyphs table.");
  const resolution = data.resolution;
  if (!Number.isFinite(resolution) || resolution <= 0) throw new RangeError("Typeface resolution must be a positive finite number.");
  const glyphs = data.glyphs;
  const box = data.boundingBox;
  // three.js: (boundingBox.yMax - boundingBox.yMin + underlineThickness) font units per line.
  const lineUnits = box && Number.isFinite(box.yMax) && Number.isFinite(box.yMin)
    ? box.yMax - box.yMin + (Number.isFinite(data.underlineThickness) ? data.underlineThickness! : 0)
    : Number.isFinite(data.lineHeight) ? data.lineHeight! : resolution * 1.2;
  if (!(lineUnits > 0)) throw new RangeError("Typeface line height must be positive.");
  const cache = new Map<string, { outline: Ring; holes: Ring[] }[]>();

  const glyphOf = (character: string) => (Object.prototype.hasOwnProperty.call(glyphs, character) ? glyphs[character] : undefined);
  // A character with no glyph falls back to "?", as three.js does; without that glyph it advances half an em.
  const resolved = (character: string) => glyphOf(character) ?? glyphOf("?");
  const advanceOf = (character: string): number => {
    const glyph = resolved(character);
    if (!glyph) return resolution / 2;
    if (!Number.isFinite(glyph.ha) || glyph.ha < 0) throw new RangeError(`Typeface glyph '${character}' has an invalid advance.`);
    return glyph.ha;
  };
  const shapesOf = (character: string, segments: number) => {
    const glyph = resolved(character);
    if (!glyph?.o) return [];
    const key = `${glyphOf(character) ? character : "?"}|${segments}`;
    let shapes = cache.get(key);
    if (!shapes) {
      shapes = ringsToShapes(outlineRings(glyph.o, segments, `Typeface glyph '${character}'`));
      cache.set(key, shapes);
    }
    return shapes;
  };
  const checkText = (text: string): void => {
    if (typeof text !== "string") throw new TypeError("Text must be a string.");
    if (text.length > MAX_TEXT_UNITS) throw new RangeError(`Text exceeds ${MAX_TEXT_UNITS} UTF-16 units.`);
  };
  const checkSize = (size: number): void => {
    if (!Number.isFinite(size) || size <= 0) throw new RangeError("Text size must be a positive finite number.");
  };
  const spacingOf = (options: Pick<AuraTextLayoutOptions, "letterSpacing" | "lineHeight" | "direction"> | undefined) => {
    const letterSpacing = options?.letterSpacing ?? 0;
    const lineHeight = options?.lineHeight ?? 1;
    const direction = options?.direction ?? "ltr";
    if (!Number.isFinite(letterSpacing) || !Number.isFinite(lineHeight) || lineHeight <= 0) throw new RangeError("Text letterSpacing must be finite and lineHeight positive.");
    if (direction !== "ltr" && direction !== "rtl" && direction !== "tb") throw new RangeError("Text direction must be ltr, rtl or tb.");
    return { letterSpacing, lineHeight, direction };
  };
  const lineWidth = (line: string, scale: number, letterSpacing: number): number => {
    let width = 0;
    let count = 0;
    for (const character of line) { width += advanceOf(character) * scale + letterSpacing; count += 1; }
    return count > 0 ? width - letterSpacing : 0;
  };
  const columnWidth = (line: string, scale: number): number => {
    let maxAdv = 0;
    for (const character of line) maxAdv = Math.max(maxAdv, advanceOf(character) * scale);
    return maxAdv > 0 ? maxAdv : resolution * scale;
  };

  return {
    familyName: data.familyName ?? "",
    resolution,
    lineHeight: lineUnits / resolution,
    hasGlyph: (character) => glyphOf(character) !== undefined,
    unsupported(text) {
      checkText(text);
      const missing = new Set<string>();
      for (const character of text) if (character !== "\n" && character !== "\r" && !glyphOf(character)) missing.add(character);
      return [...missing];
    },
    measure(text, size = 1, options) {
      checkText(text);
      checkSize(size);
      const { letterSpacing, lineHeight, direction } = spacingOf(options);
      const lines = text.replace(/\r\n?/g, "\n").split("\n");
      const scale = size / resolution;
      if (direction === "tb") {
        const stepY = lineUnits * scale * lineHeight;
        const width = lines.reduce((sum, line) => sum + columnWidth(line, scale), 0);
        const height = Math.max(0, ...lines.map((line) => {
          const chars = Array.from(line).length;
          return chars > 0 ? chars * stepY + (chars - 1) * letterSpacing : 0;
        }));
        return { width, height, lines: lines.length };
      }
      return {
        width: Math.max(0, ...lines.map((line) => lineWidth(line, scale, letterSpacing))),
        height: lines.length * lineUnits * scale * lineHeight,
        lines: lines.length
      };
    },
    generateShapes(text, size = 1, options = {}) {
      checkText(text);
      checkSize(size);
      const segments = options.curveSegments ?? 12;
      if (!Number.isInteger(segments) || segments < 1 || segments > 256) throw new RangeError("Text curveSegments must be an integer from 1 to 256.");
      const { letterSpacing, lineHeight, direction } = spacingOf(options);
      const align = options.align ?? "left";
      if (align !== "left" && align !== "center" && align !== "right") throw new RangeError("Text align must be left, center or right.");
      const scale = size / resolution;
      const out: AuraTextShape[] = [];
      const lines = text.replace(/\r\n?/g, "\n").split("\n");
      if (direction === "tb") {
        const stepY = lineUnits * scale * lineHeight;
        const colWidths = lines.map((line) => columnWidth(line, scale));
        const totalWidth = colWidths.reduce((sum, w) => sum + w, 0);
        let colX = align === "center" ? -totalWidth / 2 : align === "right" ? -totalWidth : 0;
        lines.forEach((line, lineIndex) => {
          const colW = colWidths[lineIndex]!;
          let charIndex = 0;
          for (const character of line) {
            const baseline = -charIndex * (stepY + letterSpacing);
            for (const shape of shapesOf(character, segments)) {
              const place = (ring: Ring): [number, number][] => ring.map(([x, y]) => [x * scale + colX, y * scale + baseline]);
              out.push({ outline: place(shape.outline), holes: shape.holes.map(place), character });
            }
            charIndex += 1;
          }
          colX += colW;
        });
        return out;
      }
      lines.forEach((line, lineIndex) => {
        const width = lineWidth(line, scale, letterSpacing);
        const baseline = -lineIndex * lineUnits * scale * lineHeight;
        if (direction === "rtl") {
          let cursor = align === "center" ? width / 2 : align === "right" ? 0 : width;
          for (const character of line) {
            const adv = advanceOf(character) * scale;
            cursor -= adv;
            for (const shape of shapesOf(character, segments)) {
              const place = (ring: Ring): [number, number][] => ring.map(([x, y]) => [x * scale + cursor, y * scale + baseline]);
              out.push({ outline: place(shape.outline), holes: shape.holes.map(place), character });
            }
            cursor -= letterSpacing;
          }
          return;
        }
        let cursor = align === "center" ? -width / 2 : align === "right" ? -width : 0;
        for (const character of line) {
          for (const shape of shapesOf(character, segments)) {
            const place = (ring: Ring): [number, number][] => ring.map(([x, y]) => [x * scale + cursor, y * scale + baseline]);
            out.push({ outline: place(shape.outline), holes: shape.holes.map(place), character });
          }
          cursor += advanceOf(character) * scale + letterSpacing;
        }
      });
      return out;
    }
  };
}

/**
 * Options of `createAuraTextGeometry`: three's `TextGeometry` parameters plus line layout.
 *
 * @example
 * import type { AuraTextGeometryOptions } from "@aura3d/engine/geometry-tools";
 *
 * const options: AuraTextGeometryOptions = { size: 1, depth: 0.2, curveSegments: 8, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02 };
 */
export interface AuraTextGeometryOptions extends AuraTextLayoutOptions {
  /** Font size in world units per em. Default 100, three's default. */
  readonly size?: number;
  /** Extrusion depth in world units. Default 50, three's default. `0` builds flat, single-sided text. */
  readonly depth?: number;
  /** Layers along the depth. Default 1. */
  readonly steps?: number;
  /** Round the front and back edges. Default `false`, as in three's `TextGeometry`. */
  readonly bevelEnabled?: boolean;
  /** How far the bevel extends along the depth, added on both sides. Default 10. */
  readonly bevelThickness?: number;
  /** How far the bevel grows the outline. Default 8. */
  readonly bevelSize?: number;
  /** Offset of the outline where the bevel starts. Default 0. */
  readonly bevelOffset?: number;
  /** Bevel layers. Default 3. */
  readonly bevelSegments?: number;
}

/**
 * Result of `createAuraTextGeometry`.
 *
 * @example
 * import { createAuraTextGeometry, parseTypeface } from "@aura3d/engine/geometry-tools";
 * import type { AuraTextGeometryResult } from "@aura3d/engine/geometry-tools";
 *
 * const font = parseTypeface({ resolution: 1000, glyphs: { I: { ha: 400, o: "m 100 0 l 300 0 l 300 700 l 100 700 l 100 0" } } });
 * const built: AuraTextGeometryResult = createAuraTextGeometry("I", font, { size: 1, depth: 0.2 });
 * // built.shapeCount === 1, built.width === 0.4, built.unsupportedCharacters is empty.
 */
export interface AuraTextGeometryResult {
  /**
   * Non-indexed triangles with normals and UVs. Extruded text has two groups: material index 0 is the
   * front and back faces, index 1 the sides and bevel (three's `TextGeometry` groups).
   */
  readonly geometry: AuraCustomGeometrySpec;
  /** Glyph contours extruded. A character such as "i" or "%" contributes more than one. */
  readonly shapeCount: number;
  /** Characters the font has no glyph for; they were drawn with the font's "?" glyph or skipped. */
  readonly unsupportedCharacters: readonly string[];
  /** Advance width of the widest line and total line height, in world units. */
  readonly width: number;
  readonly height: number;
}

/**
 * Build extruded text from a font's glyph outlines (three's `new TextGeometry(text, { font, ... })`).
 *
 * The text lies in the XY plane with the first line's baseline at y = 0 and extends from z = 0 to
 * z = `depth` (plus `bevelThickness` on both sides when bevelled). Each glyph contour is extruded with
 * the engine's extruder, so the front face is at z = `depth`, facing +Z, and normals are flat per
 * triangle. Add the result to a scene with `geometry.custom`, or with `geometry.multiMaterial` to give
 * the faces and the sides different materials.
 *
 * Limits: one font per call, left-to-right layout by advance width with no kerning, ligatures or
 * bidirectional text (three's `TextGeometry` has the same limits); a contour may have at most 8192
 * vertices. A glyph whose outline crosses itself is rejected with an error that names the character.
 *
 * @example
 * import { createAuraApp, geometry, material, scene } from "@aura3d/engine";
 * import { createAuraTextGeometry, parseTypeface } from "@aura3d/engine/geometry-tools";
 * import type { AuraTypefaceData } from "@aura3d/engine/geometry-tools";
 *
 * async function main() {
 *   const data = (await (await fetch("/fonts/helvetiker_regular.typeface.json")).json()) as AuraTypefaceData;
 *   const text = createAuraTextGeometry("Aura3D", parseTypeface(data), {
 *     size: 1, depth: 0.25, curveSegments: 8, align: "center", bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02
 *   });
 *   createAuraApp(document.querySelector("canvas")!, {
 *     scene: scene().add(geometry.multiMaterial(text.geometry, [material.pbr({ color: "#f2c14e" }), material.pbr({ color: "#7a4f1d" })], { name: "title" }))
 *   });
 * }
 * void main();
 */
export function createAuraTextGeometry(text: string, font: AuraTypeface, options: AuraTextGeometryOptions = {}): AuraTextGeometryResult {
  if (!font || typeof font.generateShapes !== "function") throw new TypeError("createAuraTextGeometry requires a font from parseTypeface.");
  const size = options.size ?? 100;
  const depth = options.depth ?? 50;
  if (!Number.isFinite(depth) || depth < 0) throw new RangeError("Text depth must be a finite number, 0 or more.");
  const shapes = font.generateShapes(text, size, options);
  if (shapes.length === 0) throw new Error("Text contains no glyph outlines to build (empty text, or only spaces and unsupported characters).");
  const measured = font.measure(text, size, options);
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [];
  // Two ranges per shape (faces, sides); regrouped below so each material index is one contiguous range.
  const faces: { positions: number[]; normals: number[]; uvs: number[] } = { positions: [], normals: [], uvs: [] };
  const sides: { positions: number[]; normals: number[]; uvs: number[] } = { positions: [], normals: [], uvs: [] };
  const flat = depth === 0;
  // A font can carry a glyph whose outline crosses itself; name the character instead of failing anonymously.
  const build = <T>(character: string, work: () => T): T => {
    try { return work(); }
    catch (error) {
      throw new RangeError(`Text glyph '${character}' could not be built: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  };
  for (const shape of shapes) {
    const input = { shape: shape.outline, holes: shape.holes };
    if (flat) {
      const mesh = build(shape.character, () => shapeParityMesh({ shape: input }));
      for (const index of mesh.indices ?? []) {
        faces.positions.push(mesh.positions[index * 3]!, mesh.positions[index * 3 + 1]!, mesh.positions[index * 3 + 2]!);
        faces.normals.push(0, 0, 1);
        faces.uvs.push(mesh.uvs![index * 2]!, mesh.uvs![index * 2 + 1]!);
      }
      continue;
    }
    const mesh = build(shape.character, () => extrudeParityMesh({
      shape: input,
      depth,
      steps: options.steps ?? 1,
      bevelEnabled: options.bevelEnabled ?? false,
      bevelThickness: options.bevelThickness ?? 10,
      bevelSize: options.bevelSize ?? 8,
      bevelOffset: options.bevelOffset ?? 0,
      bevelSegments: options.bevelSegments ?? 3
    }));
    for (const group of mesh.groups ?? [{ start: 0, count: mesh.positions.length / 3, materialIndex: 0 }]) {
      const target = group.materialIndex === 1 ? sides : faces;
      for (let vertex = group.start; vertex < group.start + group.count; vertex += 1) {
        target.positions.push(mesh.positions[vertex * 3]!, mesh.positions[vertex * 3 + 1]!, mesh.positions[vertex * 3 + 2]!);
        target.normals.push(mesh.normals![vertex * 3]!, mesh.normals![vertex * 3 + 1]!, mesh.normals![vertex * 3 + 2]!);
        target.uvs.push(mesh.uvs![vertex * 2]!, mesh.uvs![vertex * 2 + 1]!);
      }
    }
  }
  for (const part of [faces, sides]) {
    for (const value of part.positions) positions.push(value);
    for (const value of part.normals) normals.push(value);
    for (const value of part.uvs) uvs.push(value);
  }
  const faceVertices = faces.positions.length / 3, sideVertices = sides.positions.length / 3;
  return {
    geometry: defineAuraCustomGeometry({
      positions: Float32Array.from(positions),
      normals: Float32Array.from(normals),
      uvs: Float32Array.from(uvs),
      indices: [],
      ...(flat ? {} : { groups: [{ start: 0, count: faceVertices, materialIndex: 0 }, { start: faceVertices, count: sideVertices, materialIndex: 1 }] })
    }),
    shapeCount: shapes.length,
    unsupportedCharacters: font.unsupported(text),
    width: measured.width,
    height: measured.height
  };
}
