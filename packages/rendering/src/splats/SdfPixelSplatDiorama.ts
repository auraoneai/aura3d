/**
 * Aura3D 6.4.0 (WP-12) — SDF Pixel-Splat Diorama Baker & Crisp Pixel-Art Shaders.
 *
 * Converts a declarative JS SDF primitive + CSG scene into oriented flat Gaussian splats
 * on the zero-isosurface using an adaptive octree baker with:
 * - Primitives (`sphere`, `box`, `roundBox`, `cylinder`, `torus`, `capsule`)
 * - CSG operators (`union`, `smoothUnion`, `subtract`, `intersect`)
 * - Exact 4-tap tetrahedral unit normals & multi-step `computeSdfAo` in `[0, 1]`
 * - Retro/diorama palette quantization (`endesga32`, `pico8`, `sweetie16`, `gameboy`, `pastel-diorama`, `lospec-warm`)
 * - Splat shadow-map casting flags & depth-only shadow shaders
 * - Dual WebGPU WGSL + WebGL2 GLSL ES 3.00 crisp integer pixel-art outline + 4×4 Bayer dither shaders.
 *
 * Pure module: zero top-level side effects, zero Three.js.
 */

import type { GaussianSplatPackedCloud, SplatBounds3 } from "./GaussianSplatEngine.js";

export type SdfVec3 = readonly [number, number, number];
export type SdfRgb = readonly [number, number, number];

export interface SdfEvalSample {
  readonly distance: number;
  readonly color: SdfRgb;
  readonly materialId: number;
}

export interface SdfSphereNode {
  readonly op: "sphere";
  readonly center?: SdfVec3;
  readonly radius: number;
  readonly color?: SdfRgb | string;
  readonly materialId?: number;
}

export interface SdfBoxNode {
  readonly op: "box";
  readonly center?: SdfVec3;
  readonly halfExtents: SdfVec3;
  readonly rotation?: SdfVec3;
  readonly color?: SdfRgb | string;
  readonly materialId?: number;
}

export interface SdfRoundBoxNode {
  readonly op: "roundBox";
  readonly center?: SdfVec3;
  readonly halfExtents: SdfVec3;
  readonly radius: number;
  readonly rotation?: SdfVec3;
  readonly color?: SdfRgb | string;
  readonly materialId?: number;
}

export interface SdfCylinderNode {
  readonly op: "cylinder";
  readonly center?: SdfVec3;
  readonly radius: number;
  readonly halfHeight: number;
  readonly rotation?: SdfVec3;
  readonly color?: SdfRgb | string;
  readonly materialId?: number;
}

export interface SdfTorusNode {
  readonly op: "torus";
  readonly center?: SdfVec3;
  readonly majorRadius: number;
  readonly minorRadius: number;
  readonly rotation?: SdfVec3;
  readonly color?: SdfRgb | string;
  readonly materialId?: number;
}

export interface SdfCapsuleNode {
  readonly op: "capsule";
  readonly a: SdfVec3;
  readonly b: SdfVec3;
  readonly radius: number;
  readonly color?: SdfRgb | string;
  readonly materialId?: number;
}

export interface SdfUnionNode {
  readonly op: "union";
  readonly children: readonly SdfSceneNode[];
}

export interface SdfSmoothUnionNode {
  readonly op: "smoothUnion";
  readonly k: number;
  readonly children: readonly SdfSceneNode[];
}

export interface SdfSubtractNode {
  readonly op: "subtract";
  readonly a: SdfSceneNode;
  readonly b: SdfSceneNode;
  readonly k?: number;
}

export interface SdfIntersectNode {
  readonly op: "intersect";
  readonly a: SdfSceneNode;
  readonly b: SdfSceneNode;
  readonly k?: number;
}

export type SdfPrimitiveNode =
  | SdfSphereNode
  | SdfBoxNode
  | SdfRoundBoxNode
  | SdfCylinderNode
  | SdfTorusNode
  | SdfCapsuleNode;

export type SdfCsgNode = SdfUnionNode | SdfSmoothUnionNode | SdfSubtractNode | SdfIntersectNode;
export type SdfSceneNode = SdfPrimitiveNode | SdfCsgNode;

export interface SdfCustomScene {
  readonly evaluate: (x: number, y: number, z: number) => number | SdfEvalSample;
  readonly bounds?: SplatBounds3;
}

export type SdfSceneInput = SdfSceneNode | SdfCustomScene | ((x: number, y: number, z: number) => number | SdfEvalSample);

export type SdfPixelPaletteName =
  | "endesga32"
  | "pico8"
  | "sweetie16"
  | "gameboy"
  | "pastel-diorama"
  | "lospec-warm";

export interface SdfAoOptions {
  readonly steps?: number;
  readonly stepSize?: number;
  readonly decay?: number;
  readonly strength?: number;
}

export interface SdfPixelDioramaShaderOptions {
  readonly pixelHeight?: number;
  readonly outline?: boolean;
  readonly castShadows?: boolean;
  readonly ditherStrength?: number;
  readonly outlineThresholdDepth?: number;
  readonly outlineThresholdNormal?: number;
  readonly paletteSteps?: number;
}

export interface SdfDioramaUniformSpec {
  readonly type: "f32" | "i32" | "vec2" | "vec3" | "vec4" | "texture2d";
  readonly value?: number | readonly number[];
}

export interface SdfSplatShadowSpec {
  readonly enabled: boolean;
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly glsl: { readonly vertex: string; readonly fragment: string };
}

export interface SdfPixelDioramaShaderSpec {
  readonly pixelHeight: number;
  readonly outline: boolean;
  readonly castShadows: boolean;
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly shadow: SdfSplatShadowSpec;
  readonly uniforms: Readonly<Record<string, SdfDioramaUniformSpec>>;
}

export interface SdfPixelSplatDioramaOptions {
  /** Target splat count budget (default 40000, valid range [16, 250000]). */
  readonly splats?: number;
  /** Built-in palette name or custom RGB/hex swatch list (default "endesga32"). */
  readonly palette?: SdfPixelPaletteName | string | readonly (SdfRgb | string)[];
  /** Virtual integer pixel height (default 180, valid range [32, 1080]). */
  readonly pixelHeight?: number;
  /** Crisp depth + normal pixel-art outline pass (default true). */
  readonly outline?: boolean;
  /** Emit shadow-casting flags and splat shadow-map shaders (default true). */
  readonly castShadows?: boolean;
  /** Optional explicit world AABB for octree baking; auto-inferred from SDF nodes when omitted. */
  readonly bounds?: SplatBounds3;
  /** Maximum adaptive octree subdivision depth in [2, 8] (default auto-derived from `splats`). */
  readonly maxDepth?: number;
  /** Number of directional SDF AO march steps in [1, 16] (default 5). */
  readonly aoSteps?: number;
  /** Flat surfel normal-axis thickness ratio in (0, 1] (default 0.08). */
  readonly flatness?: number;
}

export interface BakedSdfPixelDiorama {
  readonly cloud: GaussianSplatPackedCloud;
  /** Unit-length surface normals (`count * 3`). */
  readonly normals: Float32Array;
  /** Multi-step SDF ambient occlusion per splat in `[0, 1]` (`count`). */
  readonly ao: Float32Array;
  readonly paletteIndices: Uint16Array;
  readonly paletteName: string;
  readonly paletteColors: readonly SdfRgb[];
  readonly pixelHeight: number;
  readonly outline: boolean;
  readonly castShadows: boolean;
  readonly octreeCellsVisited: number;
  readonly octreeMaxDepth: number;
  readonly shaders: SdfPixelDioramaShaderSpec;
}

/* ========================================================================= */
/* Palettes & Color Helpers                                                  */
/* ========================================================================= */

function hexToRgb(hex: string): SdfRgb {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new RangeError(`Invalid hex color "${hex}". Expected #rrggbb.`);
  const n = Number.parseInt(m[1]!, 16);
  return [((n >> 16) & 0xff) / 255, ((n >> 8) & 0xff) / 255, (n & 0xff) / 255];
}

function parseRgb(input: SdfRgb | string | undefined, fallback: SdfRgb = [0.78, 0.78, 0.78]): SdfRgb {
  if (input === undefined) return fallback;
  if (typeof input === "string") return hexToRgb(input);
  if (input.length === 3 && input.every((c) => typeof c === "number" && Number.isFinite(c))) {
    return [clamp01(input[0]), clamp01(input[1]), clamp01(input[2])];
  }
  throw new RangeError("Color must be a #rrggbb string or finite [r, g, b] tuple.");
}

const SQRT3 = Math.sqrt(3);

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

const RAW_PALETTE_HEX: Readonly<Record<SdfPixelPaletteName, readonly string[]>> = {
  pico8: [
    "#000000", "#1d2b53", "#7e2553", "#008751", "#ab5236", "#5f574f", "#c2c3c7", "#fff1e8",
    "#ff004d", "#ffa300", "#ffec27", "#00e436", "#29adff", "#83769c", "#ff77a8", "#ffccaa"
  ],
  sweetie16: [
    "#1a1c2c", "#5d275d", "#b13e53", "#ef7d57", "#ffcd75", "#a7f070", "#38b764", "#257179",
    "#29366f", "#3b5dc9", "#41a6f6", "#73eff7", "#f4f4f4", "#94b0c2", "#566c86", "#333c57"
  ],
  gameboy: ["#0f380f", "#306230", "#8bac0f", "#9bbc0f"],
  "pastel-diorama": [
    "#2d2a32", "#54494b", "#8d7b68", "#c8b6a6", "#f1dec9", "#a4907c", "#7aa874", "#c7e9b0",
    "#f7db6a", "#ebb02d", "#d864a9", "#7b8fa1", "#567189", "#cfb997", "#e8a0bf", "#fdf4f5"
  ],
  "lospec-warm": [
    "#1f102a", "#4a2440", "#873e4c", "#c86552", "#ee9e63", "#f8d88a", "#fff7d6", "#719468",
    "#3c645b", "#283c4c", "#4d6e87", "#97b4c0"
  ],
  endesga32: [
    "#be4a2f", "#d77643", "#ead4aa", "#e4a672", "#b86f50", "#733e39", "#3e2731", "#a22633",
    "#e43b44", "#f77622", "#feae34", "#fee761", "#63c74d", "#3e8948", "#265c42", "#193c3e",
    "#124e89", "#0099db", "#2ce8f5", "#ffffff", "#c0cbdc", "#8b9bb4", "#5a6988", "#3a4466",
    "#262b44", "#181425", "#ff0044", "#68386c", "#b55088", "#f6757a", "#e8b796", "#c28569"
  ]
};

export const SDF_PIXEL_PALETTES: Readonly<Record<SdfPixelPaletteName, readonly SdfRgb[]>> = Object.freeze(
  Object.fromEntries(
    (Object.keys(RAW_PALETTE_HEX) as SdfPixelPaletteName[]).map((k) => [k, Object.freeze(RAW_PALETTE_HEX[k].map(hexToRgb))])
  ) as Record<SdfPixelPaletteName, readonly SdfRgb[]>
);

export function resolveSdfPixelPalette(
  palette: SdfPixelPaletteName | string | readonly (SdfRgb | string)[] = "endesga32"
): { readonly name: string; readonly colors: readonly SdfRgb[] } {
  if (typeof palette === "string") {
    const key = palette.trim().toLowerCase() as SdfPixelPaletteName;
    const found = SDF_PIXEL_PALETTES[key];
    if (!found) {
      throw new RangeError(
        `Unknown SDF pixel palette "${palette}". Expected ${Object.keys(SDF_PIXEL_PALETTES).join(" | ")} or an RGB array.`
      );
    }
    return { name: key, colors: found };
  }
  if (!Array.isArray(palette) || palette.length === 0) {
    throw new RangeError("Custom SDF pixel palette must be a non-empty array of RGB colors.");
  }
  return { name: "custom", colors: palette.map((c) => parseRgb(c)) };
}

/** Nearest perceptual-weighted sRGB swatch quantization. */
export function quantizeColorToPalette(
  rgb: SdfRgb,
  palette: readonly SdfRgb[]
): { readonly color: SdfRgb; readonly index: number } {
  if (palette.length === 0) throw new RangeError("Palette must contain at least one color.");
  let bestIdx = 0;
  let bestDist = Infinity;
  const r = clamp01(rgb[0]), g = clamp01(rgb[1]), b = clamp01(rgb[2]);
  for (let i = 0; i < palette.length; i++) {
    const sw = palette[i]!;
    const dr = r - sw[0], dg = g - sw[1], db = b - sw[2];
    const rMean = 0.5 * (r + sw[0]);
    const dist = (2 + rMean) * dr * dr + 4 * dg * dg + (3 - rMean) * db * db;
    if (dist < bestDist) { bestDist = dist; bestIdx = i; }
  }
  return { color: palette[bestIdx]!, index: bestIdx };
}

/* ========================================================================= */
/* SDF Primitive & CSG Builders + Exact Evaluator                            */
/* ========================================================================= */

export const sdfSphere = (opts: Omit<SdfSphereNode, "op">): SdfSphereNode => ({ op: "sphere", ...opts });
export const sdfBox = (opts: Omit<SdfBoxNode, "op">): SdfBoxNode => ({ op: "box", ...opts });
export const sdfRoundBox = (opts: Omit<SdfRoundBoxNode, "op">): SdfRoundBoxNode => ({ op: "roundBox", ...opts });
export const sdfCylinder = (opts: Omit<SdfCylinderNode, "op">): SdfCylinderNode => ({ op: "cylinder", ...opts });
export const sdfTorus = (opts: Omit<SdfTorusNode, "op">): SdfTorusNode => ({ op: "torus", ...opts });
export const sdfCapsule = (opts: Omit<SdfCapsuleNode, "op">): SdfCapsuleNode => ({ op: "capsule", ...opts });
export const sdfUnion = (children: readonly SdfSceneNode[]): SdfUnionNode => ({ op: "union", children });
export const sdfSmoothUnion = (k: number, children: readonly SdfSceneNode[]): SdfSmoothUnionNode => ({ op: "smoothUnion", k, children });
export const sdfSubtract = (a: SdfSceneNode, b: SdfSceneNode, k = 0): SdfSubtractNode => ({ op: "subtract", a, b, k });
export const sdfIntersect = (a: SdfSceneNode, b: SdfSceneNode, k = 0): SdfIntersectNode => ({ op: "intersect", a, b, k });

function invRotateEulerXYZ(x: number, y: number, z: number, rot?: SdfVec3): readonly [number, number, number] {
  if (!rot || (rot[0] === 0 && rot[1] === 0 && rot[2] === 0)) return [x, y, z];
  const cz = Math.cos(-rot[2]), sz = Math.sin(-rot[2]);
  const x1 = x * cz - y * sz, y1 = x * sz + y * cz, z1 = z;
  const cy = Math.cos(-rot[1]), sy = Math.sin(-rot[1]);
  const x2 = x1 * cy + z1 * sy, y2 = y1, z2 = -x1 * sy + z1 * cy;
  const cx = Math.cos(-rot[0]), sx = Math.sin(-rot[0]);
  return [x2, y2 * cx - z2 * sx, y2 * sx + z2 * cx];
}

function evalNode(node: SdfSceneNode, x: number, y: number, z: number): SdfEvalSample {
  switch (node.op) {
    case "sphere": {
      const c = node.center ?? [0, 0, 0];
      const d = Math.hypot(x - c[0], y - c[1], z - c[2]) - node.radius;
      return { distance: d, color: parseRgb(node.color), materialId: node.materialId ?? 0 };
    }
    case "box": {
      const c = node.center ?? [0, 0, 0];
      const [px, py, pz] = invRotateEulerXYZ(x - c[0], y - c[1], z - c[2], node.rotation);
      const qx = Math.abs(px) - node.halfExtents[0];
      const qy = Math.abs(py) - node.halfExtents[1];
      const qz = Math.abs(pz) - node.halfExtents[2];
      const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
      const inside = Math.min(Math.max(qx, Math.max(qy, qz)), 0);
      return { distance: out + inside, color: parseRgb(node.color), materialId: node.materialId ?? 0 };
    }
    case "roundBox": {
      const c = node.center ?? [0, 0, 0];
      const [px, py, pz] = invRotateEulerXYZ(x - c[0], y - c[1], z - c[2], node.rotation);
      const r = Math.max(0, node.radius);
      const qx = Math.abs(px) - Math.max(0, node.halfExtents[0] - r);
      const qy = Math.abs(py) - Math.max(0, node.halfExtents[1] - r);
      const qz = Math.abs(pz) - Math.max(0, node.halfExtents[2] - r);
      const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
      const inside = Math.min(Math.max(qx, Math.max(qy, qz)), 0);
      return { distance: out + inside - r, color: parseRgb(node.color), materialId: node.materialId ?? 0 };
    }
    case "cylinder": {
      const c = node.center ?? [0, 0, 0];
      const [px, py, pz] = invRotateEulerXYZ(x - c[0], y - c[1], z - c[2], node.rotation);
      const dx = Math.hypot(px, pz) - node.radius;
      const dy = Math.abs(py) - node.halfHeight;
      const d = Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
      return { distance: d, color: parseRgb(node.color), materialId: node.materialId ?? 0 };
    }
    case "torus": {
      const c = node.center ?? [0, 0, 0];
      const [px, py, pz] = invRotateEulerXYZ(x - c[0], y - c[1], z - c[2], node.rotation);
      const qx = Math.hypot(px, pz) - node.majorRadius;
      const d = Math.hypot(qx, py) - node.minorRadius;
      return { distance: d, color: parseRgb(node.color), materialId: node.materialId ?? 0 };
    }
    case "capsule": {
      const pax = x - node.a[0], pay = y - node.a[1], paz = z - node.a[2];
      const bax = node.b[0] - node.a[0], bay = node.b[1] - node.a[1], baz = node.b[2] - node.a[2];
      const denom = bax * bax + bay * bay + baz * baz;
      const h = denom > 1e-12 ? clamp((pax * bax + pay * bay + paz * baz) / denom, 0, 1) : 0;
      const d = Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - node.radius;
      return { distance: d, color: parseRgb(node.color), materialId: node.materialId ?? 0 };
    }
    case "union": {
      if (node.children.length === 0) return { distance: Infinity, color: [0.5, 0.5, 0.5], materialId: 0 };
      let best = evalNode(node.children[0]!, x, y, z);
      for (let i = 1; i < node.children.length; i++) {
        const cur = evalNode(node.children[i]!, x, y, z);
        if (cur.distance < best.distance) best = cur;
      }
      return best;
    }
    case "smoothUnion": {
      if (node.children.length === 0) return { distance: Infinity, color: [0.5, 0.5, 0.5], materialId: 0 };
      const k = Math.max(0, node.k);
      let acc = evalNode(node.children[0]!, x, y, z);
      for (let i = 1; i < node.children.length; i++) {
        const b = evalNode(node.children[i]!, x, y, z);
        if (k <= 1e-6) {
          if (b.distance < acc.distance) acc = b;
        } else {
          const h = clamp(0.5 + (0.5 * (b.distance - acc.distance)) / k, 0, 1);
          const dist = b.distance * (1 - h) + acc.distance * h - k * h * (1 - h);
          const col: SdfRgb = [
            b.color[0] * (1 - h) + acc.color[0] * h,
            b.color[1] * (1 - h) + acc.color[1] * h,
            b.color[2] * (1 - h) + acc.color[2] * h
          ];
          acc = { distance: dist, color: col, materialId: h > 0.5 ? acc.materialId : b.materialId };
        }
      }
      return acc;
    }
    case "subtract": {
      const a = evalNode(node.a, x, y, z);
      const b = evalNode(node.b, x, y, z);
      const k = Math.max(0, node.k ?? 0);
      if (k <= 1e-6) {
        return { distance: Math.max(a.distance, -b.distance), color: a.color, materialId: a.materialId };
      }
      const h = clamp(0.5 - (0.5 * (a.distance + b.distance)) / k, 0, 1);
      const dist = a.distance * (1 - h) + -b.distance * h + k * h * (1 - h);
      return { distance: dist, color: a.color, materialId: a.materialId };
    }
    case "intersect": {
      const a = evalNode(node.a, x, y, z);
      const b = evalNode(node.b, x, y, z);
      const k = Math.max(0, node.k ?? 0);
      if (k <= 1e-6) {
        const useA = a.distance >= b.distance;
        return { distance: Math.max(a.distance, b.distance), color: useA ? a.color : b.color, materialId: useA ? a.materialId : b.materialId };
      }
      const h = clamp(0.5 - (0.5 * (b.distance - a.distance)) / k, 0, 1);
      const dist = b.distance * (1 - h) + a.distance * h + k * h * (1 - h);
      return {
        distance: dist,
        color: [
          b.color[0] * (1 - h) + a.color[0] * h,
          b.color[1] * (1 - h) + a.color[1] * h,
          b.color[2] * (1 - h) + a.color[2] * h
        ],
        materialId: h > 0.5 ? a.materialId : b.materialId
      };
    }
  }
}

export function evaluateSdf(scene: SdfSceneInput, x: number, y: number, z: number): SdfEvalSample {
  if (typeof scene === "function") {
    const r = scene(x, y, z);
    return typeof r === "number" ? { distance: r, color: [0.8, 0.8, 0.8], materialId: 0 } : r;
  }
  if ("evaluate" in scene && typeof scene.evaluate === "function") {
    const r = scene.evaluate(x, y, z);
    return typeof r === "number" ? { distance: r, color: [0.8, 0.8, 0.8], materialId: 0 } : r;
  }
  return evalNode(scene as SdfSceneNode, x, y, z);
}

/** Exact 4-tap tetrahedral SDF gradient normalized to unit length. */
export function computeSdfNormal(scene: SdfSceneInput, x: number, y: number, z: number, eps = 1e-3): SdfVec3 {
  const d0 = evaluateSdf(scene, x + eps, y - eps, z - eps).distance;
  const d1 = evaluateSdf(scene, x - eps, y - eps, z + eps).distance;
  const d2 = evaluateSdf(scene, x - eps, y + eps, z - eps).distance;
  const d3 = evaluateSdf(scene, x + eps, y + eps, z + eps).distance;
  const nx = d0 - d1 - d2 + d3;
  const ny = -d0 - d1 + d2 + d3;
  const nz = -d0 + d1 - d2 + d3;
  const len = Math.hypot(nx, ny, nz);
  if (!Number.isFinite(len) || len < 1e-12) return [0, 1, 0];
  return [nx / len, ny / len, nz / len];
}

/** Multi-step directional SDF ambient occlusion strictly clamped to `[0, 1]`. */
export function computeSdfAo(
  scene: SdfSceneInput,
  x: number,
  y: number,
  z: number,
  nx: number,
  ny: number,
  nz: number,
  options: SdfAoOptions = {}
): number {
  const steps = options.steps ?? 5;
  const stepSize = options.stepSize ?? 0.08;
  const decay = options.decay ?? 0.65;
  const strength = options.strength ?? 1.8;
  if (!Number.isInteger(steps) || steps < 1 || steps > 16) {
    throw new RangeError(`aoSteps must be an integer in [1, 16], received ${String(steps)}.`);
  }
  if (!Number.isFinite(stepSize) || stepSize <= 0) throw new RangeError("stepSize must be positive finite.");
  if (!Number.isFinite(decay) || decay <= 0 || decay > 1) throw new RangeError("decay must be in (0, 1].");
  if (!Number.isFinite(strength) || strength < 0) throw new RangeError("strength must be non-negative finite.");

  let occ = 0;
  let weight = 1;
  for (let i = 1; i <= steps; i++) {
    const h = stepSize * i;
    const d = evaluateSdf(scene, x + nx * h, y + ny * h, z + nz * h).distance;
    occ += Math.max(0, h - d) * weight;
    weight *= decay;
  }
  return clamp01(1 - occ * strength);
}

/* ========================================================================= */
/* Bounding Box Inference & Adaptive Octree Zero-Isosurface Splat Baker      */
/* ========================================================================= */

function inferNodeBounds(node: SdfSceneNode): SplatBounds3 {
  const pad = 0.15;
  const boxFromCenterHalf = (c: SdfVec3, hx: number, hy: number, hz: number): SplatBounds3 => ({
    min: [c[0] - hx - pad, c[1] - hy - pad, c[2] - hz - pad],
    max: [c[0] + hx + pad, c[1] + hy + pad, c[2] + hz + pad]
  });
  switch (node.op) {
    case "sphere": return boxFromCenterHalf(node.center ?? [0, 0, 0], node.radius, node.radius, node.radius);
    case "box":
    case "roundBox": {
      const r = Math.hypot(node.halfExtents[0], node.halfExtents[1], node.halfExtents[2]);
      return node.rotation
        ? boxFromCenterHalf(node.center ?? [0, 0, 0], r, r, r)
        : boxFromCenterHalf(node.center ?? [0, 0, 0], node.halfExtents[0], node.halfExtents[1], node.halfExtents[2]);
    }
    case "cylinder": {
      const r = Math.hypot(node.radius, node.halfHeight);
      return node.rotation
        ? boxFromCenterHalf(node.center ?? [0, 0, 0], r, r, r)
        : boxFromCenterHalf(node.center ?? [0, 0, 0], node.radius, node.halfHeight, node.radius);
    }
    case "torus": {
      const e = node.majorRadius + node.minorRadius;
      return node.rotation
        ? boxFromCenterHalf(node.center ?? [0, 0, 0], e, e, e)
        : boxFromCenterHalf(node.center ?? [0, 0, 0], e, node.minorRadius, e);
    }
    case "capsule": {
      const r = node.radius + pad;
      return {
        min: [Math.min(node.a[0], node.b[0]) - r, Math.min(node.a[1], node.b[1]) - r, Math.min(node.a[2], node.b[2]) - r],
        max: [Math.max(node.a[0], node.b[0]) + r, Math.max(node.a[1], node.b[1]) + r, Math.max(node.a[2], node.b[2]) + r]
      };
    }
    case "subtract":
      return inferNodeBounds(node.a);
    case "intersect": {
      const ba = inferNodeBounds(node.a), bb = inferNodeBounds(node.b);
      return {
        min: [Math.max(ba.min[0], bb.min[0]), Math.max(ba.min[1], bb.min[1]), Math.max(ba.min[2], bb.min[2])],
        max: [Math.min(ba.max[0], bb.max[0]), Math.min(ba.max[1], bb.max[1]), Math.min(ba.max[2], bb.max[2])]
      };
    }
    case "union":
    case "smoothUnion": {
      if (node.children.length === 0) return { min: [-1, -1, -1], max: [1, 1, 1] };
      const kPad = node.op === "smoothUnion" ? Math.max(0, node.k) : 0;
      let b = inferNodeBounds(node.children[0]!);
      for (let i = 1; i < node.children.length; i++) {
        const c = inferNodeBounds(node.children[i]!);
        b = {
          min: [Math.min(b.min[0], c.min[0]), Math.min(b.min[1], c.min[1]), Math.min(b.min[2], c.min[2])],
          max: [Math.max(b.max[0], c.max[0]), Math.max(b.max[1], c.max[1]), Math.max(b.max[2], c.max[2])]
        };
      }
      return {
        min: [b.min[0] - kPad, b.min[1] - kPad, b.min[2] - kPad],
        max: [b.max[0] + kPad, b.max[1] + kPad, b.max[2] + kPad]
      };
    }
  }
}

function validateBounds(bounds: SplatBounds3): SplatBounds3 {
  for (let i = 0; i < 3; i++) {
    const lo = bounds.min[i]!, hi = bounds.max[i]!;
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) {
      throw new RangeError(`SDF bounds axis ${i} must satisfy finite min < max, received [${lo}, ${hi}].`);
    }
  }
  return bounds;
}

/** Build unit quaternion `[qx, qy, qz, qw]` rotating local `+Z` `(0,0,1)` onto unit normal `n`. */
function quatFromNormalZ(nx: number, ny: number, nz: number): readonly [number, number, number, number] {
  const dot = nz; // dot((0,0,1), n)
  if (dot > 0.999999) return [0, 0, 0, 1];
  if (dot < -0.999999) return [1, 0, 0, 0];
  // cross((0,0,1), n) = (-ny, nx, 0)
  const qx = -ny, qy = nx, qz = 0, qw = 1 + dot;
  const inv = 1 / Math.hypot(qx, qy, qz, qw);
  return [qx * inv, qy * inv, qz * inv, qw * inv];
}

/**
 * Adaptive octree zero-isosurface baker producing oriented flat Gaussian splats with unit normals,
 * multi-step `computeSdfAo`, palette quantization, shadow-casting flags & dual WGSL/GLSL pixel-art shaders.
 */
export function bakeSdfPixelSplatDiorama(
  sdfScene: SdfSceneInput,
  options: SdfPixelSplatDioramaOptions = {}
): BakedSdfPixelDiorama {
  const targetSplats = options.splats ?? 40_000;
  if (!Number.isInteger(targetSplats) || targetSplats < 16 || targetSplats > 250_000) {
    throw new RangeError(`splats must be an integer in [16, 250000], received ${String(targetSplats)}.`);
  }
  const pixelHeight = options.pixelHeight ?? 180;
  if (!Number.isInteger(pixelHeight) || pixelHeight < 32 || pixelHeight > 1080) {
    throw new RangeError(`pixelHeight must be an integer in [32, 1080], received ${String(pixelHeight)}.`);
  }
  const aoSteps = options.aoSteps ?? 5;
  if (!Number.isInteger(aoSteps) || aoSteps < 1 || aoSteps > 16) {
    throw new RangeError(`aoSteps must be an integer in [1, 16], received ${String(aoSteps)}.`);
  }
  const flatness = options.flatness ?? 0.08;
  if (!Number.isFinite(flatness) || flatness <= 0 || flatness > 1) {
    throw new RangeError(`flatness must be in (0, 1], received ${String(flatness)}.`);
  }
  const outline = options.outline ?? true;
  const castShadows = options.castShadows ?? true;
  const { name: paletteName, colors: paletteColors } = resolveSdfPixelPalette(options.palette ?? "endesga32");

  const rawBounds: SplatBounds3 =
    options.bounds ??
    (typeof sdfScene === "object" && sdfScene !== null && "bounds" in sdfScene && sdfScene.bounds
      ? sdfScene.bounds
      : typeof sdfScene === "object" && sdfScene !== null && "op" in sdfScene
        ? inferNodeBounds(sdfScene)
        : { min: [-2, -2, -2], max: [2, 2, 2] });
  const bounds = validateBounds(rawBounds);

  const autoMaxDepth = clamp(Math.ceil(Math.log2(Math.sqrt(targetSplats)) + 1), 3, 7);
  const maxDepth = options.maxDepth ?? autoMaxDepth;
  if (!Number.isInteger(maxDepth) || maxDepth < 2 || maxDepth > 8) {
    throw new RangeError(`maxDepth must be an integer in [2, 8], received ${String(maxDepth)}.`);
  }

  // Root cube spanning the largest AABB extent so octree cells remain isotropic.
  const cx0 = 0.5 * (bounds.min[0] + bounds.max[0]);
  const cy0 = 0.5 * (bounds.min[1] + bounds.max[1]);
  const cz0 = 0.5 * (bounds.min[2] + bounds.max[2]);
  const rootHalf = 0.5 * Math.max(
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2]
  );

  interface OctreeCell { cx: number; cy: number; cz: number; half: number; }
  let frontier: OctreeCell[] = [{ cx: cx0, cy: cy0, cz: cz0, half: rootHalf }];
  let cellsVisited = 0;
  let reachedDepth = 0;

  for (let depth = 0; depth < maxDepth; depth++) {
    const next: OctreeCell[] = [];
    const childHalf = rootHalf / (1 << (depth + 1));
    const cullThreshold = childHalf * SQRT3 * 1.18;
    for (let i = 0; i < frontier.length; i++) {
      const cell = frontier[i]!;
      for (let oct = 0; oct < 8; oct++) {
        const nx = cell.cx + (oct & 1 ? childHalf : -childHalf);
        const ny = cell.cy + (oct & 2 ? childHalf : -childHalf);
        const nz = cell.cz + (oct & 4 ? childHalf : -childHalf);
        cellsVisited++;
        const d = evaluateSdf(sdfScene, nx, ny, nz).distance;
        if (Math.abs(d) <= cullThreshold) next.push({ cx: nx, cy: ny, cz: nz, half: childHalf });
      }
    }
    if (next.length === 0) break;
    frontier = next;
    reachedDepth = depth + 1;
    if (frontier.length >= targetSplats * 1.25) break;
  }

  // Deterministic selection / surface Newton projection onto d = 0 isosurface.
  const stepStride = frontier.length > targetSplats ? frontier.length / targetSplats : 1;
  const candidateCount = Math.min(frontier.length, targetSplats);
  const eps = Math.max(1e-4, (rootHalf / (1 << Math.max(1, reachedDepth))) * 0.08);
  const aoStepSize = Math.max(0.02, (rootHalf * 2) * 0.035);

  const posList: number[] = [];
  const scaleList: number[] = [];
  const rotList: number[] = [];
  const colorList: number[] = [];
  const normalList: number[] = [];
  const aoList: number[] = [];
  const palList: number[] = [];

  for (let k = 0; k < candidateCount; k++) {
    const cell = frontier[Math.min(frontier.length - 1, Math.floor(k * stepStride))]!;
    let px = cell.cx, py = cell.cy, pz = cell.cz;
    let sample = evaluateSdf(sdfScene, px, py, pz);
    // Up to 5 damped Newton-Raphson projection iterations onto the exact zero-isosurface.
    for (let it = 0; it < 5; it++) {
      const [nx, ny, nz] = computeSdfNormal(sdfScene, px, py, pz, eps);
      const step = clamp(sample.distance, -cell.half * 1.5, cell.half * 1.5) * 0.9;
      px -= step * nx;
      py -= step * ny;
      pz -= step * nz;
      sample = evaluateSdf(sdfScene, px, py, pz);
      if (Math.abs(sample.distance) < eps * 0.25) break;
    }
    if (Math.abs(sample.distance) > Math.max(eps * 2, cell.half * 0.25)) continue;

    const [nx, ny, nz] = computeSdfNormal(sdfScene, px, py, pz, eps);
    const [qx, qy, qz, qw] = quatFromNormalZ(nx, ny, nz);
    const ao = computeSdfAo(sdfScene, px, py, pz, nx, ny, nz, { steps: aoSteps, stepSize: aoStepSize });
    const shadedRgb: SdfRgb = [
      sample.color[0] * (0.45 + 0.55 * ao),
      sample.color[1] * (0.45 + 0.55 * ao),
      sample.color[2] * (0.45 + 0.55 * ao)
    ];
    const quant = quantizeColorToPalette(shadedRgb, paletteColors);
    const tangentRadius = cell.half * 1.35;

    posList.push(px, py, pz);
    scaleList.push(tangentRadius, tangentRadius, tangentRadius * flatness);
    rotList.push(qx, qy, qz, qw);
    colorList.push(quant.color[0], quant.color[1], quant.color[2]);
    normalList.push(nx, ny, nz);
    aoList.push(ao);
    palList.push(quant.index);
  }

  const count = aoList.length;
  const positions = new Float32Array(posList);
  const scales = new Float32Array(scaleList);
  const rotations = new Float32Array(rotList);
  const opacities = new Float32Array(count).fill(1);
  const colors = new Float32Array(colorList);
  const normals = new Float32Array(normalList);
  const ao = new Float32Array(aoList);
  const paletteIndices = new Uint16Array(palList);

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    const x = positions[i * 3]!, y = positions[i * 3 + 1]!, z = positions[i * 3 + 2]!;
    if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
    if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
  }
  const bakedBounds: SplatBounds3 = count > 0 ? { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] } : bounds;

  const cloud: GaussianSplatPackedCloud = {
    count,
    format: "rdx",
    positions,
    scales,
    rotations,
    opacities,
    colors,
    shDegree: 0,
    shCoeffs: new Float32Array(0),
    bounds: bakedBounds,
    normals,
    ao,
    castShadow: castShadows
  };

  const shaders = createSdfPixelDioramaShaderSpec({
    pixelHeight,
    outline,
    castShadows,
    paletteSteps: paletteColors.length
  });

  return {
    cloud,
    normals,
    ao,
    paletteIndices,
    paletteName,
    paletteColors,
    pixelHeight,
    outline,
    castShadows,
    octreeCellsVisited: cellsVisited,
    octreeMaxDepth: reachedDepth,
    shaders
  };
}

/* ========================================================================= */
/* Dual WGSL + GLSL ES 3.00 Pixel-Art Outline, Bayer Dither & Shadow Shaders */
/* ========================================================================= */

export const SDF_PIXEL_DIORAMA_VERTEX_WGSL = /* wgsl */ `
struct PixelDioramaUniforms {
  viewProj: mat4x4<f32>,
  viewport: vec4<f32>,       // fullWidth, fullHeight, pixelWidth, pixelHeight
  lightDirAndOutline: vec4<f32>, // lightDir.xyz, outlineEnabled (0 or 1)
  styleParams: vec4<f32>,    // ditherStrength, depthThreshold, normalThreshold, paletteSteps
};

struct VsOut {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@group(0) @binding(0) var<uniform> uDiorama: PixelDioramaUniforms;

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VsOut {
  var out: VsOut;
  let pos = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  let p = pos[vid % 3u];
  out.position = vec4<f32>(p, 0.0, 1.0);
  out.uv = p * 0.5 + 0.5;
  return out;
}
`;

export const SDF_PIXEL_DIORAMA_FRAGMENT_WGSL = /* wgsl */ `
struct PixelDioramaUniforms {
  viewProj: mat4x4<f32>,
  viewport: vec4<f32>,
  lightDirAndOutline: vec4<f32>,
  styleParams: vec4<f32>,
};

struct FsIn {
  @builtin(position) fragCoord: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@group(0) @binding(0) var<uniform> uDiorama: PixelDioramaUniforms;
@group(0) @binding(1) var colorTex: texture_2d<f32>;
@group(0) @binding(2) var normalAoTex: texture_2d<f32>;
@group(0) @binding(3) var depthTex: texture_2d<f32>;
@group(0) @binding(4) var nearestSampler: sampler;

fn bayer4x4(p: vec2<i32>) -> f32 {
  let lut = array<f32, 16>(
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  let x = p.x & 3;
  let y = p.y & 3;
  return (lut[y * 4 + x] + 0.5) / 16.0 - 0.5;
}

@fragment
fn fs_main(inp: FsIn) -> @location(0) vec4<f32> {
  let pixelRes = max(vec2<f32>(1.0), uDiorama.viewport.zw);
  let pixelCoord = floor(inp.uv * pixelRes);
  let snappedUv = (pixelCoord + vec2<f32>(0.5)) / pixelRes;
  let texel = vec2<f32>(1.0) / pixelRes;

  let base = textureSample(colorTex, nearestSampler, snappedUv);
  let nAo = textureSample(normalAoTex, nearestSampler, snappedUv);
  let centerN = normalize(nAo.xyz * 2.0 - 1.0);
  let ao = clamp(nAo.w, 0.0, 1.0);
  let centerD = textureSample(depthTex, nearestSampler, snappedUv).r;

  let ndl = max(0.0, dot(centerN, normalize(uDiorama.lightDirAndOutline.xyz)));
  let lit = (0.35 + 0.65 * ndl) * (0.45 + 0.55 * ao);
  let dither = bayer4x4(vec2<i32>(pixelCoord)) * uDiorama.styleParams.x;
  let steps = max(2.0, uDiorama.styleParams.w);
  let quantColor = floor(clamp(base.rgb * lit + dither / steps, vec3<f32>(0.0), vec3<f32>(1.0)) * steps + 0.5) / steps;

  var finalRgb = quantColor;
  if (uDiorama.lightDirAndOutline.w > 0.5) {
    let dL = textureSample(depthTex, nearestSampler, snappedUv - vec2<f32>(texel.x, 0.0)).r;
    let dR = textureSample(depthTex, nearestSampler, snappedUv + vec2<f32>(texel.x, 0.0)).r;
    let dU = textureSample(depthTex, nearestSampler, snappedUv + vec2<f32>(0.0, texel.y)).r;
    let dD = textureSample(depthTex, nearestSampler, snappedUv - vec2<f32>(0.0, texel.y)).r;
    let depthEdge = max(max(dL - centerD, dR - centerD), max(dU - centerD, dD - centerD));

    let nL = normalize(textureSample(normalAoTex, nearestSampler, snappedUv - vec2<f32>(texel.x, 0.0)).xyz * 2.0 - 1.0);
    let nU = normalize(textureSample(normalAoTex, nearestSampler, snappedUv + vec2<f32>(0.0, texel.y)).xyz * 2.0 - 1.0);
    let normalEdge = max(1.0 - dot(centerN, nL), 1.0 - dot(centerN, nU));

    if (depthEdge > uDiorama.styleParams.y) {
      finalRgb = finalRgb * 0.22;
    } else if (normalEdge > uDiorama.styleParams.z) {
      finalRgb = finalRgb * 0.58;
    }
  }
  return vec4<f32>(finalRgb, base.a);
}
`;

export const SDF_PIXEL_DIORAMA_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;

out vec2 vUv;

void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0;
  gl_Position = vec4(p, 0.0, 1.0);
  vUv = p * 0.5 + 0.5;
}
`;

export const SDF_PIXEL_DIORAMA_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;

uniform sampler2D uColorTex;
uniform sampler2D uNormalAoTex;
uniform sampler2D uDepthTex;
uniform vec4 uViewport;           // fullWidth, fullHeight, pixelWidth, pixelHeight
uniform vec4 uLightDirAndOutline; // lightDir.xyz, outlineEnabled (0 or 1)
uniform vec4 uStyleParams;        // ditherStrength, depthThreshold, normalThreshold, paletteSteps

in vec2 vUv;
out vec4 fragColor;

float bayer4x4(ivec2 p) {
  int idx = (p.y & 3) * 4 + (p.x & 3);
  float v = 0.0;
  if (idx == 1) v = 8.0; else if (idx == 2) v = 2.0; else if (idx == 3) v = 10.0;
  else if (idx == 4) v = 12.0; else if (idx == 5) v = 4.0; else if (idx == 6) v = 14.0; else if (idx == 7) v = 6.0;
  else if (idx == 8) v = 3.0; else if (idx == 9) v = 11.0; else if (idx == 10) v = 1.0; else if (idx == 11) v = 9.0;
  else if (idx == 12) v = 15.0; else if (idx == 13) v = 7.0; else if (idx == 14) v = 13.0; else if (idx == 15) v = 5.0;
  return (v + 0.5) / 16.0 - 0.5;
}

void main() {
  vec2 pixelRes = max(vec2(1.0), uViewport.zw);
  vec2 pixelCoord = floor(vUv * pixelRes);
  vec2 snappedUv = (pixelCoord + vec2(0.5)) / pixelRes;
  vec2 texel = vec2(1.0) / pixelRes;

  vec4 base = texture(uColorTex, snappedUv);
  vec4 nAo = texture(uNormalAoTex, snappedUv);
  vec3 centerN = normalize(nAo.xyz * 2.0 - 1.0);
  float ao = clamp(nAo.w, 0.0, 1.0);
  float centerD = texture(uDepthTex, snappedUv).r;

  float ndl = max(0.0, dot(centerN, normalize(uLightDirAndOutline.xyz)));
  float lit = (0.35 + 0.65 * ndl) * (0.45 + 0.55 * ao);
  float dither = bayer4x4(ivec2(pixelCoord)) * uStyleParams.x;
  float steps = max(2.0, uStyleParams.w);
  vec3 quantColor = floor(clamp(base.rgb * lit + dither / steps, vec3(0.0), vec3(1.0)) * steps + 0.5) / steps;

  vec3 finalRgb = quantColor;
  if (uLightDirAndOutline.w > 0.5) {
    float dL = texture(uDepthTex, snappedUv - vec2(texel.x, 0.0)).r;
    float dR = texture(uDepthTex, snappedUv + vec2(texel.x, 0.0)).r;
    float dU = texture(uDepthTex, snappedUv + vec2(0.0, texel.y)).r;
    float dD = texture(uDepthTex, snappedUv - vec2(0.0, texel.y)).r;
    float depthEdge = max(max(dL - centerD, dR - centerD), max(dU - centerD, dD - centerD));

    vec3 nL = normalize(texture(uNormalAoTex, snappedUv - vec2(texel.x, 0.0)).xyz * 2.0 - 1.0);
    vec3 nU = normalize(texture(uNormalAoTex, snappedUv + vec2(0.0, texel.y)).xyz * 2.0 - 1.0);
    float normalEdge = max(1.0 - dot(centerN, nL), 1.0 - dot(centerN, nU));

    if (depthEdge > uStyleParams.y) {
      finalRgb *= 0.22;
    } else if (normalEdge > uStyleParams.z) {
      finalRgb *= 0.58;
    }
  }
  fragColor = vec4(finalRgb, base.a);
}
`;

export const SDF_PIXEL_SHADOW_VERTEX_WGSL = /* wgsl */ `
struct ShadowUniforms {
  lightViewProj: mat4x4<f32>,
  modelMatrix: mat4x4<f32>,
};

struct ShadowSplat {
  positionRadius: vec4<f32>, // xyz, discRadius
  normalPad: vec4<f32>,      // nx, ny, nz, opacity
};

struct ShadowOut {
  @builtin(position) position: vec4<f32>,
  @location(0) localDisc: vec2<f32>,
};

@group(0) @binding(0) var<uniform> uShadow: ShadowUniforms;
@group(0) @binding(1) var<storage, read> shadowSplats: array<ShadowSplat>;

@vertex
fn vs_shadow(@builtin(vertex_index) vid: u32, @builtin(instance_index) iid: u32) -> ShadowOut {
  var out: ShadowOut;
  let corners = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0)
  );
  let quad = corners[vid % 6u];
  let sp = shadowSplats[iid];
  let n = normalize(sp.normalPad.xyz);
  let up = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(n.y) > 0.9);
  let t = normalize(cross(up, n));
  let b = cross(n, t);
  let worldPos = (uShadow.modelMatrix * vec4<f32>(sp.positionRadius.xyz + (t * quad.x + b * quad.y) * sp.positionRadius.w, 1.0));
  out.position = uShadow.lightViewProj * worldPos;
  out.localDisc = quad;
  return out;
}
`;

export const SDF_PIXEL_SHADOW_FRAGMENT_WGSL = /* wgsl */ `
@fragment
fn fs_shadow(@location(0) localDisc: vec2<f32>) -> @location(0) vec4<f32> {
  if (dot(localDisc, localDisc) > 1.0) { discard; }
  return vec4<f32>(1.0);
}
`;

export const SDF_PIXEL_SHADOW_VERTEX_GLSL = /* glsl */ `#version 300 es
precision highp float;

layout(location = 0) in vec2 aQuadCorner;
layout(location = 1) in vec4 aPositionRadius;
layout(location = 2) in vec4 aNormalOpacity;

uniform mat4 uLightViewProj;
uniform mat4 uModelMatrix;

out vec2 vLocalDisc;

void main() {
  vec3 n = normalize(aNormalOpacity.xyz);
  vec3 up = abs(n.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 t = normalize(cross(up, n));
  vec3 b = cross(n, t);
  vec3 localPos = aPositionRadius.xyz + (t * aQuadCorner.x + b * aQuadCorner.y) * aPositionRadius.w;
  gl_Position = uLightViewProj * uModelMatrix * vec4(localPos, 1.0);
  vLocalDisc = aQuadCorner;
}
`;

export const SDF_PIXEL_SHADOW_FRAGMENT_GLSL = /* glsl */ `#version 300 es
precision highp float;

in vec2 vLocalDisc;
out vec4 fragColor;

void main() {
  if (dot(vLocalDisc, vLocalDisc) > 1.0) discard;
  fragColor = vec4(1.0);
}
`;

export function createSdfPixelDioramaShaderSpec(options: SdfPixelDioramaShaderOptions = {}): SdfPixelDioramaShaderSpec {
  const pixelHeight = options.pixelHeight ?? 180;
  if (!Number.isInteger(pixelHeight) || pixelHeight < 32 || pixelHeight > 1080) {
    throw new RangeError(`pixelHeight must be an integer in [32, 1080], received ${String(pixelHeight)}.`);
  }
  const outline = options.outline ?? true;
  const castShadows = options.castShadows ?? true;
  const ditherStrength = options.ditherStrength ?? 0.65;
  const depthThreshold = options.outlineThresholdDepth ?? 0.015;
  const normalThreshold = options.outlineThresholdNormal ?? 0.35;
  const paletteSteps = options.paletteSteps ?? 16;

  if (!Number.isFinite(ditherStrength) || ditherStrength < 0 || ditherStrength > 2) {
    throw new RangeError(`ditherStrength must be in [0, 2], received ${String(ditherStrength)}.`);
  }
  if (!Number.isFinite(depthThreshold) || depthThreshold <= 0) {
    throw new RangeError("outlineThresholdDepth must be positive finite.");
  }
  if (!Number.isFinite(normalThreshold) || normalThreshold <= 0 || normalThreshold > 2) {
    throw new RangeError("outlineThresholdNormal must be in (0, 2].");
  }

  const pixelWidth = Math.round((pixelHeight * 16) / 9);
  return {
    pixelHeight,
    outline,
    castShadows,
    wgsl: { vertex: SDF_PIXEL_DIORAMA_VERTEX_WGSL, fragment: SDF_PIXEL_DIORAMA_FRAGMENT_WGSL },
    glsl: { vertex: SDF_PIXEL_DIORAMA_VERTEX_GLSL, fragment: SDF_PIXEL_DIORAMA_FRAGMENT_GLSL },
    shadow: {
      enabled: castShadows,
      wgsl: { vertex: SDF_PIXEL_SHADOW_VERTEX_WGSL, fragment: SDF_PIXEL_SHADOW_FRAGMENT_WGSL },
      glsl: { vertex: SDF_PIXEL_SHADOW_VERTEX_GLSL, fragment: SDF_PIXEL_SHADOW_FRAGMENT_GLSL }
    },
    uniforms: {
      uViewport: { type: "vec4", value: [1280, 720, pixelWidth, pixelHeight] },
      uLightDirAndOutline: { type: "vec4", value: [0.45, 0.78, 0.43, outline ? 1 : 0] },
      uStyleParams: { type: "vec4", value: [ditherStrength, depthThreshold, normalThreshold, paletteSteps] },
      uColorTex: { type: "texture2d" },
      uNormalAoTex: { type: "texture2d" },
      uDepthTex: { type: "texture2d" }
    }
  };
}
