/**
 * Aura3D 6.4.0 — 1-Draw-Call WebGPU WGSL + WebGL2 GLSL ES 3.00 Analytic Slug
 * Quadratic Bezier Winding & MSDF/SDF 3D GPU Typography Engine.
 *
 * Features:
 * - Lengyel-style analytic quadratic Bezier horizontal-ray winding evaluation (infinite zoom crispness)
 * - 3-channel MSDF median & single-channel SDF dual WGSL + GLSL ES 3.00 shaders
 * - Unicode code-point metrics with tabular monospaced counter spacing (`tabular: true`)
 * - 1-draw-call batched quad geometry + packed curve storage buffer (`drawCalls: 1`)
 * - CSS/HTML box layout bridge (`layoutGpuTextInBox`) with padding, alignment & overflow detection
 *
 * Zero top-level side effects; zero Three.js dependencies.
 */

export type GpuTextBackend = "slug" | "msdf" | "sdf";
export type GpuTextAlign = "left" | "center" | "right";
export type GpuTextVerticalAlign = "top" | "middle" | "bottom";
export type GpuTextOverflowMode = "visible" | "clip" | "ellipsis";

export interface SlugQuadraticCurve {
  readonly p0: readonly [number, number];
  readonly p1: readonly [number, number];
  readonly p2: readonly [number, number];
}

export interface GpuGlyphMetrics {
  readonly codePoint: number;
  readonly char: string;
  /** Natural proportional advance width in em units. */
  readonly advanceEm: number;
  /** Bearing X in em units. */
  readonly bearingXEm: number;
  /** Visual bounding box in em units `[minX, minY, maxX, maxY]`. */
  readonly bboxEm: readonly [number, number, number, number];
  /** Closed quadratic Bezier contours in normalized glyph em space. */
  readonly curves: readonly SlugQuadraticCurve[];
}

export interface GpuTextLayoutOptions {
  readonly content: string;
  readonly backend?: GpuTextBackend;
  /** Font identifier or asset reference string (default `"aura-sans-slug"`). */
  readonly font?: string;
  /** Lock decimal digits `0-9` to strictly uniform cell width so counters never jitter (default `false`). */
  readonly tabular?: boolean;
  /** Em size in world units (default `1.0`). */
  readonly size?: number;
  /** RGB text colour in linear space (default `[1, 1, 1]`). */
  readonly color?: readonly [number, number, number];
  /** Additional letter spacing in em units (default `0`). */
  readonly letterSpacing?: number;
  /** Line height multiplier in em units (default `1.25`). */
  readonly lineHeight?: number;
  /** Optional word-wrap line width limit in world units. */
  readonly maxWidth?: number;
  /** Horizontal alignment (default `"left"`). */
  readonly align?: GpuTextAlign;
  /** Screen-space outline width in em units for MSDF/SDF/Slug stroke (default `0`). */
  readonly outlineWidth?: number;
  /** Optional outline colour RGB (default `[0, 0, 0]`). */
  readonly outlineColor?: readonly [number, number, number];
}

export interface GpuTextGlyphInstance {
  readonly codePoint: number;
  readonly char: string;
  readonly lineIndex: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly advance: number;
  readonly curveOffset: number;
  readonly curveCount: number;
  readonly uvRect: readonly [number, number, number, number];
}

export interface GpuTextShaderBundle {
  readonly backend: GpuTextBackend;
  readonly glsl: { readonly vertex: string; readonly fragment: string };
  readonly standaloneGlsl: { readonly vertex: string; readonly fragment: string };
  readonly wgsl: { readonly vertex: string; readonly fragment: string };
  readonly uniforms: Readonly<Record<string, { readonly type: "f32" | "vec3" | "vec4"; readonly value: number | readonly number[] }>>;
}

export interface GpuTextLayout {
  readonly backend: GpuTextBackend;
  readonly font: string;
  readonly content: string;
  readonly tabular: boolean;
  readonly size: number;
  readonly color: readonly [number, number, number];
  readonly align: GpuTextAlign;
  readonly lineHeight: number;
  readonly width: number;
  readonly height: number;
  readonly lineCount: number;
  readonly glyphCount: number;
  readonly quadCount: number;
  /** Guaranteed 1-draw-call batched quad mesh regardless of character count. */
  readonly drawCalls: 1;
  readonly glyphs: readonly GpuTextGlyphInstance[];
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs: Float32Array;
  /** Per-vertex `[curveOffset, curveCount, glyphWEm, glyphHEm]` metadata. */
  readonly glyphMeta: Float32Array;
  readonly indices: Uint32Array;
  /** Packed quadratic Bezier storage buffer (`8` floats per curve: `p0.xy, p1.xy, p2.xy, 0, 0`). */
  readonly curveBuffer: Float32Array;
  readonly totalCurves: number;
  readonly shaderBundle: GpuTextShaderBundle;
}

export interface CssBoxSpec {
  readonly width: number;
  readonly height?: number;
  readonly padding?: number;
  readonly paddingTop?: number;
  readonly paddingRight?: number;
  readonly paddingBottom?: number;
  readonly paddingLeft?: number;
  readonly textAlign?: GpuTextAlign;
  readonly verticalAlign?: GpuTextVerticalAlign;
  readonly fontSize?: number;
  readonly lineHeight?: number;
  readonly tabular?: boolean;
  readonly overflow?: GpuTextOverflowMode;
  readonly backend?: GpuTextBackend;
  readonly color?: readonly [number, number, number];
}

export interface CssBoxLayoutResult {
  readonly layout: GpuTextLayout;
  readonly contentBox: { readonly width: number; readonly height: number };
  readonly innerBox: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly offsetX: number;
  readonly offsetY: number;
  readonly overflowX: boolean;
  readonly overflowY: boolean;
  readonly clipped: boolean;
}

/** Strict uniform em advance for tabular digits `0-9` when `tabular: true`. */
export const TABULAR_DIGIT_ADVANCE_EM = 0.62;

/** Floats per quadratic Bezier curve in the GPU storage/data buffer (`2 × vec4<f32>`). */
export const SLUG_CURVE_STRIDE_FLOATS = 8;

function assertFiniteRange(value: number, min: number, max: number, name: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`GpuSlugMsdfText: ${name} must be finite in [${min}, ${max}], got ${String(value)}.`);
  }
  return value;
}

function assertColor3(
  v: readonly [number, number, number] | undefined,
  fallback: readonly [number, number, number],
  name: string
): readonly [number, number, number] {
  if (v === undefined) return fallback;
  if (!Array.isArray(v) || v.length !== 3) {
    throw new RangeError(`GpuSlugMsdfText: ${name} must be a 3-element RGB tuple.`);
  }
  return Object.freeze([
    assertFiniteRange(v[0], 0, 10, `${name}[0]`),
    assertFiniteRange(v[1], 0, 10, `${name}[1]`),
    assertFiniteRange(v[2], 0, 10, `${name}[2]`)
  ] as const);
}

/* ========================================================================= */
/* Procedural Closed Quadratic Bezier Glyph Contours (ASCII + Unicode)       */
/* ========================================================================= */

function lineSeg(x0: number, y0: number, x1: number, y1: number): SlugQuadraticCurve {
  return Object.freeze({
    p0: Object.freeze([x0, y0] as const),
    p1: Object.freeze([(x0 + x1) * 0.5, (y0 + y1) * 0.5] as const),
    p2: Object.freeze([x1, y1] as const)
  });
}

function rectLoop(x0: number, y0: number, x1: number, y1: number, ccw = true): SlugQuadraticCurve[] {
  if (ccw) {
    return [lineSeg(x0, y0, x1, y0), lineSeg(x1, y0, x1, y1), lineSeg(x1, y1, x0, y1), lineSeg(x0, y1, x0, y0)];
  }
  return [lineSeg(x0, y0, x0, y1), lineSeg(x0, y1, x1, y1), lineSeg(x1, y1, x1, y0), lineSeg(x1, y0, x0, y0)];
}

/** 8-segment smooth quadratic Bezier ellipse contour (`ccw = true` outer, `ccw = false` inner hole). */
function ellipseLoop(cx: number, cy: number, rx: number, ry: number, ccw = true): SlugQuadraticCurve[] {
  const k = Math.SQRT1_2;
  const pts: readonly [number, number][] = [
    [cx + rx, cy],
    [cx + rx, cy + ry],
    [cx + rx * k, cy + ry * k],
    [cx, cy + ry],
    [cx - rx, cy + ry],
    [cx - rx * k, cy + ry * k],
    [cx - rx, cy],
    [cx - rx, cy - ry],
    [cx - rx * k, cy - ry * k],
    [cx, cy - ry],
    [cx + rx, cy - ry],
    [cx + rx * k, cy - ry * k]
  ];
  // 4-quadrant rational-approximated quadratic octagon (C1 smooth tangents at cardinal points)
  const q: readonly [number, number, number, number, number, number][] = [
    [cx + rx, cy, cx + rx, cy + ry * 0.55, cx + rx * k, cy + ry * k],
    [cx + rx * k, cy + ry * k, cx + rx * 0.55, cy + ry, cx, cy + ry],
    [cx, cy + ry, cx - rx * 0.55, cy + ry, cx - rx * k, cy + ry * k],
    [cx - rx * k, cy + ry * k, cx - rx, cy + ry * 0.55, cx - rx, cy],
    [cx - rx, cy, cx - rx, cy - ry * 0.55, cx - rx * k, cy - ry * k],
    [cx - rx * k, cy - ry * k, cx - rx * 0.55, cy - ry, cx, cy - ry],
    [cx, cy - ry, cx + rx * 0.55, cy - ry, cx + rx * k, cy - ry * k],
    [cx + rx * k, cy - ry * k, cx + rx, cy - ry * 0.55, cx + rx, cy]
  ];
  void pts;
  const out: SlugQuadraticCurve[] = [];
  if (ccw) {
    for (const [x0, y0, x1, y1, x2, y2] of q) {
      out.push(Object.freeze({ p0: [x0, y0] as const, p1: [x1, y1] as const, p2: [x2, y2] as const }));
    }
  } else {
    for (let i = q.length - 1; i >= 0; i--) {
      const [x0, y0, x1, y1, x2, y2] = q[i]!;
      out.push(Object.freeze({ p0: [x2, y2] as const, p1: [x1, y1] as const, p2: [x0, y0] as const }));
    }
  }
  return out;
}

const PROPORTIONAL_ADVANCES: Readonly<Record<string, number>> = {
  " ": 0.30,
  "!": 0.28,
  ".": 0.26,
  ",": 0.26,
  ":": 0.28,
  ";": 0.28,
  "'": 0.22,
  '"': 0.38,
  "i": 0.26,
  "l": 0.26,
  "I": 0.30,
  "1": 0.44,
  "0": 0.60,
  "2": 0.58,
  "3": 0.58,
  "4": 0.60,
  "5": 0.58,
  "6": 0.60,
  "7": 0.56,
  "8": 0.62,
  "9": 0.60,
  "m": 0.82,
  "w": 0.78,
  "M": 0.84,
  "W": 0.90,
  "+": 0.58,
  "-": 0.46,
  "×": 0.58,
  "÷": 0.58,
  "=": 0.58,
  "%": 0.78
};

function buildGlyphCurves(ch: string, advance: number): readonly SlugQuadraticCurve[] {
  if (ch === " " || ch === "\t") return Object.freeze([]);
  const w = Math.max(0.24, advance - 0.08);
  const padX = 0.04;
  const x0 = padX;
  const x1 = padX + w;
  const cx = (x0 + x1) * 0.5;
  const stroke = Math.min(0.11, w * 0.26);

  switch (ch) {
    case "0":
    case "O":
    case "o": {
      const top = ch === "o" ? 0.58 : 0.78;
      const rx = w * 0.46;
      const ry = top * 0.48;
      return Object.freeze([
        ...ellipseLoop(cx, ry + 0.02, rx, ry, true),
        ...ellipseLoop(cx, ry + 0.02, Math.max(0.05, rx - stroke), Math.max(0.08, ry - stroke), false)
      ]);
    }
    case "1":
    case "I":
    case "l":
      return Object.freeze([
        ...rectLoop(cx - stroke * 0.55, 0.02, cx + stroke * 0.55, 0.78, true),
        ...rectLoop(x0 + w * 0.12, 0.02, x1 - w * 0.12, 0.02 + stroke * 0.75, true)
      ]);
    case "8":
      return Object.freeze([
        ...ellipseLoop(cx, 0.22, w * 0.45, 0.20, true),
        ...ellipseLoop(cx, 0.22, Math.max(0.04, w * 0.45 - stroke), 0.10, false),
        ...ellipseLoop(cx, 0.58, w * 0.40, 0.19, true),
        ...ellipseLoop(cx, 0.58, Math.max(0.04, w * 0.40 - stroke), 0.09, false)
      ]);
    case "+":
      return Object.freeze([
        ...rectLoop(x0, 0.36, x1, 0.36 + stroke, true),
        ...rectLoop(cx - stroke * 0.5, 0.14, cx + stroke * 0.5, 0.68, true)
      ]);
    case "-":
    case "−":
      return Object.freeze(rectLoop(x0, 0.36, x1, 0.36 + stroke, true));
    case "=":
      return Object.freeze([
        ...rectLoop(x0, 0.26, x1, 0.26 + stroke * 0.85, true),
        ...rectLoop(x0, 0.48, x1, 0.48 + stroke * 0.85, true)
      ]);
    case ".":
      return Object.freeze(ellipseLoop(cx, 0.08, stroke * 0.65, stroke * 0.65, true));
    case ":":
      return Object.freeze([
        ...ellipseLoop(cx, 0.14, stroke * 0.6, stroke * 0.6, true),
        ...ellipseLoop(cx, 0.48, stroke * 0.6, stroke * 0.6, true)
      ]);
    default: {
      // Deterministic sculpted geometric glyph contour seeded by Unicode code point
      const cp = ch.codePointAt(0) ?? 63;
      const top = cp >= 97 && cp <= 122 ? 0.58 : 0.78;
      const variant = cp % 4;
      if (variant === 0) {
        return Object.freeze([
          ...rectLoop(x0, 0.02, x0 + stroke, top, true),
          ...rectLoop(x0, top - stroke, x1, top, true),
          ...rectLoop(x0, top * 0.46, x1 - stroke * 0.5, top * 0.46 + stroke, true)
        ]);
      }
      if (variant === 1) {
        return Object.freeze([
          ...rectLoop(x0, 0.02, x1, top, true),
          ...rectLoop(x0 + stroke, 0.02 + stroke, x1 - stroke, top - stroke, false)
        ]);
      }
      if (variant === 2) {
        return Object.freeze([
          ...rectLoop(x0, 0.02, x0 + stroke, top, true),
          ...rectLoop(x1 - stroke, 0.02, x1, top, true),
          ...rectLoop(x0, top * 0.45, x1, top * 0.45 + stroke, true)
        ]);
      }
      return Object.freeze([
        ...ellipseLoop(cx, top * 0.5 + 0.02, w * 0.46, top * 0.46, true),
        ...ellipseLoop(cx, top * 0.5 + 0.02, Math.max(0.05, w * 0.46 - stroke), Math.max(0.06, top * 0.46 - stroke), false)
      ]);
    }
  }
}

export function getGpuGlyphMetrics(char: string): GpuGlyphMetrics {
  const cp = char.codePointAt(0) ?? 0x20;
  const advanceEm =
    PROPORTIONAL_ADVANCES[char] ??
    (cp >= 0x4e00 && cp <= 0x9fff ? 0.92 : cp >= 65 && cp <= 90 ? 0.64 : 0.56);
  const curves = buildGlyphCurves(char, advanceEm);
  return Object.freeze({
    codePoint: cp,
    char,
    advanceEm,
    bearingXEm: 0.04,
    bboxEm: Object.freeze([0, 0, advanceEm, 0.85] as const),
    curves
  });
}

/* ========================================================================= */
/* Analytic Slug Quadratic Bezier Winding Evaluator (CPU Reference)          */
/* ========================================================================= */

/**
 * Evaluates Lengyel's analytic Slug quadratic Bezier horizontal-ray winding number
 * and anti-aliased pixel coverage `[0, 1]` at `(px, py)` in em space.
 * Supports arbitrary zoom (`pixelSizeEm` down to `1e-7`) with razor-sharp edges.
 */
export function evaluateSlugWinding(
  px: number,
  py: number,
  curves: readonly SlugQuadraticCurve[],
  pixelSizeEm = 0.02
): { readonly winding: number; readonly coverage: number } {
  const invPixel = 1 / Math.max(pixelSizeEm, 1e-7);
  let winding = 0;
  let signedCoverage = 0;

  for (let i = 0; i < curves.length; i++) {
    const c = curves[i]!;
    const p0x = c.p0[0] - px;
    const p0y = c.p0[1] - py;
    const p1x = c.p1[0] - px;
    const p1y = c.p1[1] - py;
    const p2x = c.p2[0] - px;
    const p2y = c.p2[1] - py;

    // Exact Lengyel 0x2E74 root eligibility table:
    // bit 0 => downward root t1 = (by - sqrt(D))/ay contributes -1
    // bit 1 => upward root   t2 = (by + sqrt(D))/ay contributes +1
    const shift = (p0y > 0 ? 1 : 0) | (p1y > 0 ? 2 : 0) | (p2y > 0 ? 4 : 0);
    const code = (0x2e74 >> (shift * 2)) & 3;
    if (code === 0) continue;

    // Quadratic B(t) = (p0 - 2*p1 + p2) * t^2 - 2*(p0 - p1)*t + p0
    const ay = p0y - 2 * p1y + p2y;
    const by = p0y - p1y;
    const cy = p0y;
    const ax = p0x - 2 * p1x + p2x;
    const bx = p0x - p1x;
    const cx = p0x;

    let t1: number;
    let t2: number;
    if (Math.abs(ay) < 1e-7) {
      t1 = Math.abs(by) > 1e-9 ? cy / (2 * by) : -1;
      t2 = t1;
    } else {
      const disc = Math.sqrt(Math.max(0, by * by - ay * cy));
      t1 = (by - disc) / ay;
      t2 = (by + disc) / ay;
    }

    // Root 1: downward crossing (B'y(t1) = -2*sqrt(D) <= 0) -> -1
    if ((code & 1) !== 0 && t1 >= 0 && t1 <= 1) {
      const xHit = (ax * t1 - 2 * bx) * t1 + cx;
      if (xHit > 0) winding -= 1;
      signedCoverage -= Math.min(1, Math.max(0, xHit * invPixel + 0.5));
    }
    // Root 2: upward crossing (B'y(t2) = +2*sqrt(D) >= 0) -> +1
    if ((code & 2) !== 0 && t2 >= 0 && t2 <= 1) {
      const xHit = (ax * t2 - 2 * bx) * t2 + cx;
      if (xHit > 0) winding += 1;
      signedCoverage += Math.min(1, Math.max(0, xHit * invPixel + 0.5));
    }
  }

  const coverage = Math.min(1, Math.max(0, Math.abs(signedCoverage)));
  return { winding, coverage };
}

/* ========================================================================= */
/* Dual WGSL + GLSL ES 3.00 Shaders (Analytic Slug + MSDF/SDF)               */
/* ========================================================================= */

const WGSL_TEXT_RASTER_PRELUDE = /* wgsl */ `override a3dZeroToOneProjection: bool = false;
fn a3dRasterPosition(clip: vec4<f32>) -> vec4<f32> {
  return vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
}
`;

export const GPU_SLUG_TEXT_VERTEX_GLSL = /* glsl */ `
in vec4 a_glyphMeta; // x: curveOffset, y: curveCount, z: glyphW, w: glyphH
out vec2 vEmCoord;
out vec4 vGlyphMeta;

void main() {
  vEmCoord = vec2(uv.x * a_glyphMeta.z, uv.y * a_glyphMeta.w);
  vGlyphMeta = a_glyphMeta;
  vec4 world = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const GPU_SLUG_TEXT_FRAGMENT_GLSL = /* glsl */ `
in vec2 vEmCoord;
in vec4 vGlyphMeta;
out vec4 outColor;

vec4 slugFetchCurve(int idx, int halfSlot) {
  int texel = idx * 2 + halfSlot;
  int w = max(textureSize(u_slugCurveTex, 0).x, 1);
  return texelFetch(u_slugCurveTex, ivec2(texel % w, texel / w), 0);
}

void main() {
  int startIdx = int(vGlyphMeta.x + 0.5);
  int count = int(vGlyphMeta.y + 0.5);
  vec2 emPx = max(fwidth(vEmCoord), vec2(1e-5));
  float invPx = 1.0 / emPx.x;

  float cov = 0.0;
  for (int i = 0; i < 64; i++) {
    if (i >= count) break;
    vec4 d0 = slugFetchCurve(startIdx + i, 0);
    vec4 d1 = slugFetchCurve(startIdx + i, 1);
    vec2 p0 = d0.xy - vEmCoord;
    vec2 p1 = d0.zw - vEmCoord;
    vec2 p2 = d1.xy - vEmCoord;

    int shift = (p0.y > 0.0 ? 1 : 0) | (p1.y > 0.0 ? 2 : 0) | (p2.y > 0.0 ? 4 : 0);
    int code = (0x2E74 >> (shift * 2)) & 3;
    if (code == 0) continue;

    vec2 a = p0 - 2.0 * p1 + p2;
    vec2 b = p0 - p1;
    vec2 c = p0;
    float t1;
    float t2;
    if (abs(a.y) < 1e-6) {
      t1 = abs(b.y) > 1e-7 ? c.y / (2.0 * b.y) : -1.0;
      t2 = t1;
    } else {
      float disc = sqrt(max(b.y * b.y - a.y * c.y, 0.0));
      t1 = (b.y - disc) / a.y;
      t2 = (b.y + disc) / a.y;
    }
    if ((code & 1) != 0 && t1 >= 0.0 && t1 <= 1.0) {
      float xHit = (a.x * t1 - 2.0 * b.x) * t1 + c.x;
      cov -= clamp(xHit * invPx + 0.5, 0.0, 1.0);
    }
    if ((code & 2) != 0 && t2 >= 0.0 && t2 <= 1.0) {
      float xHit = (a.x * t2 - 2.0 * b.x) * t2 + c.x;
      cov += clamp(xHit * invPx + 0.5, 0.0, 1.0);
    }
  }

  float alpha = clamp(abs(cov), 0.0, 1.0);
  if (alpha <= 0.004) discard;
  outColor = vec4(u_textColor * alpha, alpha);
}
`;

export const GPU_SLUG_TEXT_STANDALONE_VERTEX_GLSL = `#version 300 es
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
${GPU_SLUG_TEXT_VERTEX_GLSL}`;

export const GPU_SLUG_TEXT_STANDALONE_FRAGMENT_GLSL = `#version 300 es
precision highp float;
uniform sampler2D u_slugCurveTex;
uniform vec3 u_textColor;
uniform vec3 u_outlineColor;
uniform vec4 u_textParams;
${GPU_SLUG_TEXT_FRAGMENT_GLSL}`;

export const GPU_SLUG_TEXT_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_TEXT_RASTER_PRELUDE}
struct SlugTextVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vEmCoord: vec2<f32>,
  @location(1) vGlyphMeta: vec4<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(3) a_glyphMeta: vec4<f32>
) -> SlugTextVarying {
  let _keepN = a_normal.x * 0.0;
  var out: SlugTextVarying;
  out.vEmCoord = vec2<f32>(a_uv.x * a_glyphMeta.z, a_uv.y * a_glyphMeta.w);
  out.vGlyphMeta = a_glyphMeta;
  let world = aura.u_modelMatrix * vec4<f32>(a_position + vec3<f32>(_keepN), 1.0);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

export const GPU_SLUG_TEXT_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
struct SlugCurveItem {
  p01: vec4<f32>,
  p2Pad: vec4<f32>,
};
@group(1) @binding(0) var<storage, read> u_slugCurves: array<SlugCurveItem>;

@fragment fn fs_main(
  @location(0) vEmCoord: vec2<f32>,
  @location(1) vGlyphMeta: vec4<f32>
) -> @location(0) vec4<f32> {
  let startIdx = u32(vGlyphMeta.x + 0.5);
  let count = u32(vGlyphMeta.y + 0.5);
  let emPx = max(fwidth(vEmCoord), vec2<f32>(1e-5));
  let invPx = 1.0 / emPx.x;

  var cov = 0.0;
  for (var i: u32 = 0u; i < 64u; i = i + 1u) {
    if (i >= count) { break; }
    let item = u_slugCurves[startIdx + i];
    let p0 = item.p01.xy - vEmCoord;
    let p1 = item.p01.zw - vEmCoord;
    let p2 = item.p2Pad.xy - vEmCoord;

    let shift = select(0u, 1u, p0.y > 0.0) | select(0u, 2u, p1.y > 0.0) | select(0u, 4u, p2.y > 0.0);
    let code = (0x2E74u >> (shift * 2u)) & 3u;
    if (code == 0u) { continue; }

    let a = p0 - 2.0 * p1 + p2;
    let b = p0 - p1;
    let c = p0;
    var t1 = -1.0;
    var t2 = -1.0;
    if (abs(a.y) < 1e-6) {
      t1 = select(-1.0, c.y / (2.0 * b.y), abs(b.y) > 1e-7);
      t2 = t1;
    } else {
      let disc = sqrt(max(b.y * b.y - a.y * c.y, 0.0));
      t1 = (b.y - disc) / a.y;
      t2 = (b.y + disc) / a.y;
    }
    if ((code & 1u) != 0u && t1 >= 0.0 && t1 <= 1.0) {
      let xHit = (a.x * t1 - 2.0 * b.x) * t1 + c.x;
      cov = cov - clamp(xHit * invPx + 0.5, 0.0, 1.0);
    }
    if ((code & 2u) != 0u && t2 >= 0.0 && t2 <= 1.0) {
      let xHit = (a.x * t2 - 2.0 * b.x) * t2 + c.x;
      cov = cov + clamp(xHit * invPx + 0.5, 0.0, 1.0);
    }
  }

  let alpha = clamp(abs(cov), 0.0, 1.0);
  if (alpha <= 0.004) { discard; }
  return vec4<f32>(aura.u_textColor * alpha, alpha);
}
`;

export const GPU_MSDF_TEXT_VERTEX_GLSL = /* glsl */ `
out vec2 vTextUv;

void main() {
  vTextUv = uv;
  vec4 world = modelMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

export const GPU_MSDF_TEXT_FRAGMENT_GLSL = /* glsl */ `
in vec2 vTextUv;
out vec4 outColor;

float msdfMedian(float r, float g, float b) {
  return max(min(r, g), min(max(r, g), b));
}

void main() {
  vec4 tex = texture(u_msdfAtlas, vTextUv);
  float isMsdf = u_textParams.x;
  float sd = (isMsdf > 0.5 ? msdfMedian(tex.r, tex.g, tex.b) : tex.a) - 0.5;
  float pxDist = sd / max(fwidth(sd), 1e-4);
  float fillAlpha = clamp(pxDist + 0.5, 0.0, 1.0);

  float outlineW = u_textParams.y;
  float outlineAlpha = outlineW > 0.001
    ? clamp((sd + outlineW) / max(fwidth(sd), 1e-4) + 0.5, 0.0, 1.0)
    : fillAlpha;
  if (outlineAlpha <= 0.004) discard;
  vec3 col = mix(u_outlineColor, u_textColor, fillAlpha);
  outColor = vec4(col * outlineAlpha, outlineAlpha);
}
`;

export const GPU_MSDF_TEXT_STANDALONE_VERTEX_GLSL = `#version 300 es
precision highp float;
in vec3 position;
in vec3 normal;
in vec2 uv;
uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;
${GPU_MSDF_TEXT_VERTEX_GLSL}`;

export const GPU_MSDF_TEXT_STANDALONE_FRAGMENT_GLSL = `#version 300 es
precision highp float;
uniform sampler2D u_msdfAtlas;
uniform vec3 u_textColor;
uniform vec3 u_outlineColor;
uniform vec4 u_textParams;
${GPU_MSDF_TEXT_FRAGMENT_GLSL}`;

export const GPU_MSDF_TEXT_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
${WGSL_TEXT_RASTER_PRELUDE}
struct MsdfTextVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vTextUv: vec2<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> MsdfTextVarying {
  let _keepN = a_normal.x * 0.0;
  var out: MsdfTextVarying;
  out.vTextUv = a_uv;
  let world = aura.u_modelMatrix * vec4<f32>(a_position + vec3<f32>(_keepN), 1.0);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * world);
  return out;
}
`;

export const GPU_MSDF_TEXT_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@group(1) @binding(0) var u_msdfSampler: sampler;
@group(1) @binding(1) var u_msdfAtlas: texture_2d<f32>;

fn msdfMedian(r: f32, g: f32, b: f32) -> f32 {
  return max(min(r, g), min(max(r, g), b));
}

@fragment fn fs_main(@location(0) vTextUv: vec2<f32>) -> @location(0) vec4<f32> {
  let tex = textureSample(u_msdfAtlas, u_msdfSampler, vTextUv);
  let isMsdf = aura.u_textParams.x;
  let sd = select(tex.a, msdfMedian(tex.r, tex.g, tex.b), isMsdf > 0.5) - 0.5;
  let fw = max(fwidth(sd), 1e-4);
  let fillAlpha = clamp(sd / fw + 0.5, 0.0, 1.0);
  let outlineW = aura.u_textParams.y;
  let outlineAlpha = select(fillAlpha, clamp((sd + outlineW) / fw + 0.5, 0.0, 1.0), outlineW > 0.001);
  if (outlineAlpha <= 0.004) { discard; }
  let col = mix(aura.u_outlineColor, aura.u_textColor, fillAlpha);
  return vec4<f32>(col * outlineAlpha, outlineAlpha);
}
`;

export function createGpuTextShaderBundle(
  backend: GpuTextBackend,
  color: readonly [number, number, number] = [1, 1, 1],
  outlineColor: readonly [number, number, number] = [0, 0, 0],
  outlineWidth = 0
): GpuTextShaderBundle {
  if (backend !== "slug" && backend !== "msdf" && backend !== "sdf") {
    throw new RangeError(`GpuSlugMsdfText: invalid backend "${String(backend)}". Expected "slug" | "msdf" | "sdf".`);
  }
  const uniforms = Object.freeze({
    u_textColor: Object.freeze({ type: "vec3" as const, value: [color[0], color[1], color[2]] as const }),
    u_outlineColor: Object.freeze({ type: "vec3" as const, value: [outlineColor[0], outlineColor[1], outlineColor[2]] as const }),
    u_textParams: Object.freeze({ type: "vec4" as const, value: [backend === "msdf" ? 1 : 0, outlineWidth, backend === "slug" ? 1 : 0, 0] as const })
  });
  if (backend === "slug") {
    return Object.freeze({
      backend,
      glsl: Object.freeze({ vertex: GPU_SLUG_TEXT_VERTEX_GLSL, fragment: GPU_SLUG_TEXT_FRAGMENT_GLSL }),
      standaloneGlsl: Object.freeze({
        vertex: GPU_SLUG_TEXT_STANDALONE_VERTEX_GLSL,
        fragment: GPU_SLUG_TEXT_STANDALONE_FRAGMENT_GLSL
      }),
      wgsl: Object.freeze({ vertex: GPU_SLUG_TEXT_VERTEX_WGSL, fragment: GPU_SLUG_TEXT_FRAGMENT_WGSL }),
      uniforms
    });
  }
  return Object.freeze({
    backend,
    glsl: Object.freeze({ vertex: GPU_MSDF_TEXT_VERTEX_GLSL, fragment: GPU_MSDF_TEXT_FRAGMENT_GLSL }),
    standaloneGlsl: Object.freeze({
      vertex: GPU_MSDF_TEXT_STANDALONE_VERTEX_GLSL,
      fragment: GPU_MSDF_TEXT_STANDALONE_FRAGMENT_GLSL
    }),
    wgsl: Object.freeze({ vertex: GPU_MSDF_TEXT_VERTEX_WGSL, fragment: GPU_MSDF_TEXT_FRAGMENT_WGSL }),
    uniforms
  });
}

/* ========================================================================= */
/* 1-Draw-Call GPU Text Layout Builder (`buildGpuTextLayout`)                */
/* ========================================================================= */

function isAsciiDigit(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return ch.length === 1 && c >= 48 && c <= 57;
}

/**
 * Builds a complete 1-draw-call batched 3D GPU text layout (`GpuTextLayout`)
 * supporting `"slug" | "msdf" | "sdf"`, Unicode code points, word-wrapping,
 * horizontal alignment, and strictly monospaced `tabular: true` counter digits.
 */
export function buildGpuTextLayout(options: GpuTextLayoutOptions): GpuTextLayout {
  if (!options || typeof options.content !== "string") {
    throw new RangeError("buildGpuTextLayout: content must be a string.");
  }
  const backend: GpuTextBackend = options.backend ?? "slug";
  if (backend !== "slug" && backend !== "msdf" && backend !== "sdf") {
    throw new RangeError(`buildGpuTextLayout: unsupported backend "${String(backend)}".`);
  }
  const align: GpuTextAlign = options.align ?? "left";
  if (align !== "left" && align !== "center" && align !== "right") {
    throw new RangeError(`buildGpuTextLayout: unsupported align "${String(align)}".`);
  }

  const size = assertFiniteRange(options.size ?? 1.0, 0.001, 10000, "size");
  const letterSpacing = assertFiniteRange(options.letterSpacing ?? 0, -0.5, 4, "letterSpacing");
  const lineHeight = assertFiniteRange(options.lineHeight ?? 1.25, 0.5, 8, "lineHeight");
  const maxWidth = options.maxWidth !== undefined ? assertFiniteRange(options.maxWidth, 0.01, 1e6, "maxWidth") : undefined;
  const outlineWidth = assertFiniteRange(options.outlineWidth ?? 0, 0, 0.5, "outlineWidth");
  const color = assertColor3(options.color, [1, 1, 1], "color");
  const outlineColor = assertColor3(options.outlineColor, [0, 0, 0], "outlineColor");
  const tabular = options.tabular ?? false;
  const font = options.font ?? "aura-sans-slug";

  const advanceOf = (ch: string): { readonly advance: number; readonly metrics: GpuGlyphMetrics; readonly xShift: number } => {
    const metrics = getGpuGlyphMetrics(ch);
    if (tabular && isAsciiDigit(ch)) {
      const cell = TABULAR_DIGIT_ADVANCE_EM;
      const xShift = (cell - metrics.advanceEm) * 0.5;
      return { advance: (cell + letterSpacing) * size, metrics, xShift: xShift * size };
    }
    return { advance: (metrics.advanceEm + letterSpacing) * size, metrics, xShift: 0 };
  };

  // Split into wrapped lines
  interface ShapedChar {
    readonly ch: string;
    readonly metrics: GpuGlyphMetrics;
    readonly advance: number;
    readonly xShift: number;
  }
  interface ShapedLine {
    readonly chars: ShapedChar[];
    width: number;
  }

  const rawLines = options.content.split(/\r?\n/);
  const lines: ShapedLine[] = [];

  for (const rawLine of rawLines) {
    const cps = Array.from(rawLine);
    if (cps.length === 0) {
      lines.push({ chars: [], width: 0 });
      continue;
    }
    let current: ShapedLine = { chars: [], width: 0 };
    for (const ch of cps) {
      const info = advanceOf(ch);
      if (maxWidth !== undefined && current.chars.length > 0 && current.width + info.advance > maxWidth) {
        lines.push(current);
        current = { chars: [], width: 0 };
      }
      current.chars.push({ ch, metrics: info.metrics, advance: info.advance, xShift: info.xShift });
      current.width += info.advance;
    }
    lines.push(current);
  }

  const maxLineWidth = lines.reduce((acc, l) => Math.max(acc, l.width), 0);
  const lineStepY = size * lineHeight;
  const totalHeight = Math.max(size, lines.length * lineStepY);

  // Deduplicate Slug curve blocks per distinct code point
  const curvePool: SlugQuadraticCurve[] = [];
  const curveRangeByChar = new Map<string, { readonly offset: number; readonly count: number }>();

  const glyphs: GpuTextGlyphInstance[] = [];
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]!;
    let cursorX =
      align === "center"
        ? (maxLineWidth - line.width) * 0.5
        : align === "right"
          ? maxLineWidth - line.width
          : 0;
    const baselineY = -li * lineStepY;

    for (const item of line.chars) {
      const m = item.metrics;
      if (m.curves.length > 0) {
        let range = curveRangeByChar.get(item.ch);
        if (!range) {
          range = { offset: curvePool.length, count: m.curves.length };
          for (const curve of m.curves) curvePool.push(curve);
          curveRangeByChar.set(item.ch, range);
        }
        const quadW = m.advanceEm * size;
        const quadH = 0.85 * size;
        const cellIdx = m.codePoint & 255;
        const col = cellIdx & 15;
        const row = cellIdx >> 4;
        glyphs.push(
          Object.freeze({
            codePoint: m.codePoint,
            char: item.ch,
            lineIndex: li,
            x: cursorX + item.xShift,
            y: baselineY,
            width: quadW,
            height: quadH,
            advance: item.advance,
            curveOffset: range.offset,
            curveCount: range.count,
            uvRect: Object.freeze([col / 16, row / 16, (col + 1) / 16, (row + 1) / 16] as const)
          })
        );
      }
      cursorX += item.advance;
    }
  }

  const quadCount = glyphs.length;
  const positions = new Float32Array(quadCount * 4 * 3);
  const normals = new Float32Array(quadCount * 4 * 3);
  const uvs = new Float32Array(quadCount * 4 * 2);
  const glyphMeta = new Float32Array(quadCount * 4 * 4);
  const indices = new Uint32Array(quadCount * 6);

  for (let i = 0; i < quadCount; i++) {
    const g = glyphs[i]!;
    const vBase = i * 4;
    const x0 = g.x;
    const y0 = g.y;
    const x1 = g.x + g.width;
    const y1 = g.y + g.height;

    const verts: readonly [number, number, number, number][] = [
      [x0, y0, backend === "slug" ? 0 : g.uvRect[0], backend === "slug" ? 0 : g.uvRect[1]],
      [x1, y0, backend === "slug" ? 1 : g.uvRect[2], backend === "slug" ? 0 : g.uvRect[1]],
      [x1, y1, backend === "slug" ? 1 : g.uvRect[2], backend === "slug" ? 1 : g.uvRect[3]],
      [x0, y1, backend === "slug" ? 0 : g.uvRect[0], backend === "slug" ? 1 : g.uvRect[3]]
    ];

    const glyphWEm = g.width / size;
    const glyphHEm = g.height / size;

    for (let k = 0; k < 4; k++) {
      const vi = vBase + k;
      const [vx, vy, u, v] = verts[k]!;
      positions[vi * 3] = vx;
      positions[vi * 3 + 1] = vy;
      positions[vi * 3 + 2] = 0;
      normals[vi * 3] = 0;
      normals[vi * 3 + 1] = 0;
      normals[vi * 3 + 2] = 1;
      uvs[vi * 2] = u;
      uvs[vi * 2 + 1] = v;
      glyphMeta[vi * 4] = g.curveOffset;
      glyphMeta[vi * 4 + 1] = g.curveCount;
      glyphMeta[vi * 4 + 2] = glyphWEm;
      glyphMeta[vi * 4 + 3] = glyphHEm;
    }

    const iBase = i * 6;
    indices[iBase] = vBase;
    indices[iBase + 1] = vBase + 1;
    indices[iBase + 2] = vBase + 2;
    indices[iBase + 3] = vBase;
    indices[iBase + 4] = vBase + 2;
    indices[iBase + 5] = vBase + 3;
  }

  // Pack Slug curve storage buffer (`8` floats / `2 × vec4` per curve)
  const curveBuffer = new Float32Array(curvePool.length * SLUG_CURVE_STRIDE_FLOATS);
  for (let i = 0; i < curvePool.length; i++) {
    const c = curvePool[i]!;
    const o = i * SLUG_CURVE_STRIDE_FLOATS;
    curveBuffer[o] = c.p0[0];
    curveBuffer[o + 1] = c.p0[1];
    curveBuffer[o + 2] = c.p1[0];
    curveBuffer[o + 3] = c.p1[1];
    curveBuffer[o + 4] = c.p2[0];
    curveBuffer[o + 5] = c.p2[1];
    curveBuffer[o + 6] = 0;
    curveBuffer[o + 7] = 0;
  }

  return Object.freeze({
    backend,
    font,
    content: options.content,
    tabular,
    size,
    color,
    align,
    lineHeight,
    width: maxLineWidth,
    height: totalHeight,
    lineCount: lines.length,
    glyphCount: Array.from(options.content).filter((ch) => ch !== "\n" && ch !== "\r").length,
    quadCount,
    drawCalls: 1,
    glyphs: Object.freeze(glyphs),
    positions,
    normals,
    uvs,
    glyphMeta,
    indices,
    curveBuffer,
    totalCurves: curvePool.length,
    shaderBundle: createGpuTextShaderBundle(backend, color, outlineColor, outlineWidth)
  });
}

/* ========================================================================= */
/* HTML / CSS Box Layout Bridge (`layoutGpuTextInBox`)                       */
/* ========================================================================= */

/**
 * Computes CSS box-model padding, horizontal/vertical alignment, wrapping & overflow
 * clipping for positioning a 1-draw-call `GpuTextLayout` inside a 3D panel or HUD card.
 */
export function layoutGpuTextInBox(content: string, box: CssBoxSpec): CssBoxLayoutResult {
  if (typeof content !== "string") {
    throw new RangeError("layoutGpuTextInBox: content must be a string.");
  }
  if (!box || typeof box !== "object") {
    throw new RangeError("layoutGpuTextInBox: box descriptor is required.");
  }
  const boxW = assertFiniteRange(box.width, 0.05, 1e6, "box.width");
  const boxH = box.height !== undefined ? assertFiniteRange(box.height, 0.05, 1e6, "box.height") : undefined;
  const padAll = assertFiniteRange(box.padding ?? 0, 0, boxW * 0.49, "box.padding");
  const padTop = assertFiniteRange(box.paddingTop ?? padAll, 0, 1e5, "box.paddingTop");
  const padRight = assertFiniteRange(box.paddingRight ?? padAll, 0, 1e5, "box.paddingRight");
  const padBottom = assertFiniteRange(box.paddingBottom ?? padAll, 0, 1e5, "box.paddingBottom");
  const padLeft = assertFiniteRange(box.paddingLeft ?? padAll, 0, 1e5, "box.paddingLeft");
  const innerWidth = boxW - padLeft - padRight;
  if (innerWidth <= 0.01) {
    throw new RangeError("layoutGpuTextInBox: horizontal padding leaves no positive inner width.");
  }

  const align = box.textAlign ?? "left";
  const vAlign = box.verticalAlign ?? "top";
  if (vAlign !== "top" && vAlign !== "middle" && vAlign !== "bottom") {
    throw new RangeError(`layoutGpuTextInBox: invalid verticalAlign "${String(vAlign)}".`);
  }
  const overflow = box.overflow ?? "visible";
  if (overflow !== "visible" && overflow !== "clip" && overflow !== "ellipsis") {
    throw new RangeError(`layoutGpuTextInBox: invalid overflow "${String(overflow)}".`);
  }

  const layout = buildGpuTextLayout({
    content,
    backend: box.backend ?? "slug",
    size: box.fontSize ?? 1.0,
    lineHeight: box.lineHeight ?? 1.25,
    tabular: box.tabular ?? false,
    maxWidth: innerWidth,
    align,
    color: box.color
  });

  const resolvedHeight = boxH ?? (layout.height + padTop + padBottom);
  const innerHeight = Math.max(0.01, resolvedHeight - padTop - padBottom);
  const overflowX = layout.width > innerWidth + 1e-4;
  const overflowY = boxH !== undefined && layout.height > innerHeight + 1e-4;

  const offsetX =
    align === "center"
      ? padLeft + (innerWidth - layout.width) * 0.5
      : align === "right"
        ? padLeft + (innerWidth - layout.width)
        : padLeft;

  const offsetY =
    vAlign === "middle"
      ? padTop + (innerHeight - layout.height) * 0.5
      : vAlign === "bottom"
        ? padTop + (innerHeight - layout.height)
        : padTop;

  return Object.freeze({
    layout,
    contentBox: Object.freeze({ width: boxW, height: resolvedHeight }),
    innerBox: Object.freeze({ x: padLeft, y: padTop, width: innerWidth, height: innerHeight }),
    offsetX,
    offsetY,
    overflowX,
    overflowY,
    clipped: overflow !== "visible" && (overflowX || overflowY)
  });
}
