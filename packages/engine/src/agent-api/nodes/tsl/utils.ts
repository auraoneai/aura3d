/**
 * r187 parity (s12) — the utility and display half of the `tsl` namespace: remapping, rotation, oscillators, small
 * procedural patterns, a `Switch` statement, colour adjustments, transfer functions, tone mapping, blend modes and a
 * derivative-based tangent frame with normal mapping. Everything here is composed from nodes that lower to GLSL 300 es
 * and to WGSL, so one source gives one result on WebGL2 and WebGPU.
 */

import { TSL_DISPLAY_EXTRA_NAMES, tslDisplay, encodeSrgb, decodeSrgb } from "./display.js";
import {
  If,
  TSL_BUILTIN_TYPES,
  TslNode,
  TslUniformArray,
  constNode,
  construct,
  constructMatrix,
  op,
  tslError,
  toNode,
  type TslBuiltinName,
  type TslIfChain,
  type TslInput
} from "./ir.js";

const builtin = (name: TslBuiltinName): TslNode => new TslNode(TSL_BUILTIN_TYPES[name], { k: "builtin", name });
const vec3 = (...args: TslInput[]): TslNode => construct("vec3", args);
const vec2 = (...args: TslInput[]): TslNode => construct("vec2", args);

function requireType(node: TslNode, allowed: readonly string[], what: string): TslNode {
  if (!allowed.includes(node.type)) tslError("tsl-type-mismatch", `${what} must be ${allowed.join(" or ")} (got ${node.type})`);
  return node;
}
const rgbOf = (input: TslInput, what: string): TslNode => requireType(toNode(input), ["vec3"], `${what} colour`);

/** A row-major 3 x 3 matrix applied to a colour: component i is the dot product of row i with the colour. */
type Rows = readonly [readonly [number, number, number], readonly [number, number, number], readonly [number, number, number]];
const rows = (matrix: Rows, color: TslNode): TslNode =>
  vec3(op("dot", constNode("vec3", matrix[0]), color), op("dot", constNode("vec3", matrix[1]), color), op("dot", constNode("vec3", matrix[2]), color));

/** Rec. 709 luminance weights of linear sRGB. */
const REC709 = [0.2126, 0.7152, 0.0722] as const;

function luminance(color: TslInput, coefficients: TslInput = REC709): TslNode {
  return op("dot", rgbOf(color, "luminance()"), requireType(toNode(coefficients), ["vec3"], "luminance() coefficients"));
}

/* Tone mapping: the same operators, constants and order of operations as the engine's CPU reference
 * (packages/rendering/src/post/ToneOperators.ts). Exposure is applied once, before the curve; the result is linear
 * display light. */
const radiance = (color: TslInput, exposure: TslInput, what: string): TslNode => op("max", op("mul", rgbOf(color, what), exposure), 0);

const ACES_IN: Rows = [[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]];
const ACES_OUT: Rows = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];
const TO_WIDE: Rows = [[0.6274, 0.3293, 0.0433], [0.0691, 0.9195, 0.0113], [0.0164, 0.088, 0.8956]];
const FROM_WIDE: Rows = [[1.6605, -0.5876, -0.0728], [-0.1246, 1.1329, -0.0083], [-0.0182, -0.1006, 1.1187]];
const AGX_IN: Rows = [
  [0.856627153315983, 0.0951212405381588, 0.0482516061458583],
  [0.137318972929847, 0.761241990602591, 0.101439036467562],
  [0.11189821299995, 0.0767994186031903, 0.811302368396859]
];
const AGX_OUT: Rows = [
  [1.1271005818144368, -0.11060664309660323, -0.016493938717834573],
  [-0.1413297634984383, 1.157823702216272, -0.016493938717834257],
  [-0.14132976349843826, -0.11060664309660294, 1.2519364065950405]
];
const AGX_MIN_EV = -12.47393;
const AGX_MAX_EV = 4.026069;

function linearToneMapping(color: TslInput, exposure: TslInput = 1): TslNode {
  return op("saturate", op("mul", rgbOf(color, "linearToneMapping()"), exposure));
}

function reinhardToneMapping(color: TslInput, exposure: TslInput = 1): TslNode {
  const value = radiance(color, exposure, "reinhardToneMapping()");
  return op("saturate", op("div", value, op("add", value, 1)));
}

function cineonToneMapping(color: TslInput, exposure: TslInput = 1): TslNode {
  const x = op("max", op("sub", op("mul", rgbOf(color, "cineonToneMapping()"), exposure), 0.004), 0);
  const numerator = op("mul", x, op("add", op("mul", x, 6.2), 0.5));
  const denominator = op("add", op("mul", x, op("add", op("mul", x, 6.2), 1.7)), 0.06);
  return op("pow", op("div", numerator, denominator), 2.2);
}

function acesFilmicToneMapping(color: TslInput, exposure: TslInput = 1): TslNode {
  // The 1 / 0.6 viewing scale is part of the engine's ACES operator.
  const working = rows(ACES_IN, radiance(color, op("div", exposure, 0.6), "acesFilmicToneMapping()"));
  const numerator = op("sub", op("mul", op("add", working, 0.0245786), working), 0.000090537);
  const denominator = op("add", op("mul", op("add", op("mul", working, 0.983729), 0.432951), working), 0.238081);
  return op("saturate", rows(ACES_OUT, op("div", numerator, denominator)));
}

function agxToneMapping(color: TslInput, exposure: TslInput = 1): TslNode {
  const wide = rows(AGX_IN, rows(TO_WIDE, radiance(color, exposure, "agxToneMapping()")));
  const ev = op("log2", op("max", wide, 1e-10));
  const t = op("saturate", op("div", op("sub", ev, AGX_MIN_EV), AGX_MAX_EV - AGX_MIN_EV));
  // Sixth-degree contrast fit, by Horner's rule.
  let contrast: TslNode = op("sub", op("mul", t, 15.5), 40.14);
  for (const coefficient of [31.96, -6.868, 0.4298, 0.1191, -0.00232]) contrast = op("add", op("mul", contrast, t), coefficient);
  const display = op("pow", op("max", rows(AGX_OUT, contrast), 0), 2.2);
  return op("saturate", rows(FROM_WIDE, display));
}

function neutralToneMapping(color: TslInput, exposure: TslInput = 1): TslNode {
  const exposed = radiance(color, exposure, "neutralToneMapping()");
  const darkest = op("min", op("min", exposed.x, exposed.y), exposed.z);
  const blackOffset = op("select", op("lessThan", darkest, 0.08), op("mul", darkest, op("sub", 1, op("mul", darkest, 6.25))), 0.04);
  const shifted = op("sub", exposed, blackOffset);
  const peak = op("max", op("max", shifted.x, shifted.y), shifted.z);
  const knee = 0.76;
  const shoulder = 1 - knee;
  const compressedPeak = op("sub", 1, op("div", shoulder * shoulder, op("sub", op("add", peak, shoulder), knee)));
  // Below the knee `peak` can be zero; the guarded divisor only feeds the branch that is then not selected.
  const scaled = op("mul", shifted, op("div", compressedPeak, op("max", peak, 1e-6)));
  const retention = op("div", 1, op("add", 1, op("mul", op("sub", peak, compressedPeak), 0.15)));
  const compressed = op("add", compressedPeak, op("mul", op("sub", scaled, compressedPeak), retention));
  return op("select", op("lessThan", peak, knee), shifted, compressed);
}

/** Tone operators `toneMapping(name, ...)` accepts. */
export type TslToneOperator = "none" | "linear" | "reinhard" | "cineon" | "aces" | "agx" | "neutral";

function toneMapping(operator: TslToneOperator, color: TslInput, exposure: TslInput = 1): TslNode {
  switch (operator) {
    case "none": return op("mul", rgbOf(color, "toneMapping()"), exposure);
    case "linear": return linearToneMapping(color, exposure);
    case "reinhard": return reinhardToneMapping(color, exposure);
    case "cineon": return cineonToneMapping(color, exposure);
    case "aces": return acesFilmicToneMapping(color, exposure);
    case "agx": return agxToneMapping(color, exposure);
    case "neutral": return neutralToneMapping(color, exposure);
    default: return tslError("invalid-tsl-graph", `toneMapping(): unknown operator "${String(operator)}" (use none, linear, reinhard, cineon, aces, agx or neutral)`);
  }
}

/**
 * The tangent frame of the surface from screen-space derivatives of the world position and the UV set (the cotangent
 * frame): T points where u grows across the surface and B where v grows. With P the position, N the unit normal and
 * d1, d2 the per-pixel changes to the right and upward, T = cross(d2 P, N) * d1 u + cross(N, d1 P) * d2 u, and B the
 * same with v. Both are scaled by one factor so the longer of the two has unit length.
 *
 * The frame is built once and its nodes are shared, so a material that reads the tangent, the bitangent and a normal
 * map computes the derivatives once.
 */
let sharedFrame: { readonly tangent: TslNode; readonly bitangent: TslNode; readonly normal: TslNode; readonly unitTangent: TslNode; readonly unitBitangent: TslNode } | undefined;

function tangentFrame(): NonNullable<typeof sharedFrame> {
  if (sharedFrame) return sharedFrame;
  const position = builtin("positionWorld");
  const uv = builtin("uv");
  const normal = builtin("normalWorld");
  const dp1 = op("dFdx", position);
  const dp2 = op("dFdy", position);
  const duv1 = op("dFdx", uv);
  const duv2 = op("dFdy", uv);
  const dp2perp = op("cross", dp2, normal);
  const dp1perp = op("cross", normal, dp1);
  const tangent = op("add", op("mul", dp2perp, duv1.x), op("mul", dp1perp, duv2.x));
  const bitangent = op("add", op("mul", dp2perp, duv1.y), op("mul", dp1perp, duv2.y));
  const scale = op("inverseSqrt", op("max", op("max", op("dot", tangent, tangent), op("dot", bitangent, bitangent)), 1e-20));
  const scaledTangent = op("mul", tangent, scale);
  const scaledBitangent = op("mul", bitangent, scale);
  sharedFrame = { tangent: scaledTangent, bitangent: scaledBitangent, normal, unitTangent: op("normalize", scaledTangent), unitBitangent: op("normalize", scaledBitangent) };
  return sharedFrame;
}

function normalMap(sample: TslInput, scale: TslInput = 1): TslNode {
  const encoded = toNode(sample);
  const rgb = encoded.type === "vec4" ? encoded.xyz : requireType(encoded, ["vec3"], "normalMap() sample");
  const decoded = op("sub", op("mul", rgb, 2), 1);
  const strength = toNode(scale);
  const xy = op("mul", decoded.xy, strength.type === "vec2" ? strength : requireType(strength, ["float", "int"], "normalMap() scale"));
  const frame = tangentFrame();
  return op("normalize", op("add", op("add", op("mul", frame.tangent, xy.x), op("mul", frame.bitangent, xy.y)), op("mul", frame.normal, decoded.z)));
}

/** A `Switch` statement in progress: add `Case` branches, then an optional `Default`. */
export interface TslSwitchChain {
  /** Runs `body` when the switched value equals any of the listed values; the last argument is the body. */
  Case(...valuesThenBody: [...TslInput[], () => void]): TslSwitchChain;
  /** Runs `body` when no case matched. */
  Default(body: () => void): void;
}

function Switch(value: TslInput): TslSwitchChain {
  const subject = toNode(value);
  if (subject.type !== "int" && subject.type !== "float") tslError("tsl-type-mismatch", `Switch() takes an int or float node (got ${subject.type})`);
  let chain: TslIfChain | undefined;
  const result: TslSwitchChain = {
    Case(...valuesThenBody) {
      const body = valuesThenBody[valuesThenBody.length - 1];
      const values = valuesThenBody.slice(0, -1) as TslInput[];
      if (typeof body !== "function" || values.length === 0) tslError("invalid-tsl-graph", "Switch().Case() takes one or more values followed by a body function");
      let condition: TslNode | undefined;
      for (const candidate of values) {
        // A whole number compared with an int node is an int literal.
        const literal = typeof candidate === "number" && subject.type === "int" && Number.isInteger(candidate) ? constNode("int", [candidate]) : candidate;
        const equal = op("equal", subject, literal);
        condition = condition ? op("or", condition, equal) : equal;
      }
      chain = chain ? chain.ElseIf(condition!, body as () => void) : If(condition!, body as () => void);
      return result;
    },
    Default(body) {
      if (!chain) tslError("invalid-tsl-graph", "Switch().Default() needs at least one Case() before it");
      chain!.Else(body);
    }
  };
  return result;
}

export const TSL_UTIL_EXTRA_NAMES = [
  ...TSL_DISPLAY_EXTRA_NAMES,
  "tangentLocal", "bitangentLocal", "tangentView", "bitangentView", "TBNViewMatrix"
] as const;

/** The names `tslUtils` adds to `tsl` (also listed by `tsl.supportedNames`). */
export const TSL_UTIL_NAMES = [
  "remap", "remapClamp", "rotate", "rotateUV", "oscSine", "oscSquare", "oscTriangle", "oscSawtooth",
  "checker", "matcapUV", "spritesheetUV", "posterize", "array", "Switch",
  "luminance", "grayscale", "saturation", "vibrance", "hue", "sRGBTransferOETF", "sRGBTransferEOTF",
  "premultiplyAlpha", "unpremultiplyAlpha",
  "toneMapping", "linearToneMapping", "reinhardToneMapping", "cineonToneMapping", "acesFilmicToneMapping", "agxToneMapping", "neutralToneMapping",
  "blendBurn", "blendDodge", "blendScreen", "blendOverlay", "blendColor",
  "tangentWorld", "bitangentWorld", "normalMap", "colorPrimaries", "bumpMap", "renderOutput"
] as const;

export const tslUtils = {
  ...tslDisplay,
  /** Prepare scene-linear RGB(A) for the renderer. The display transfer is deferred to its output stage.
   * Leave toneMapping at none when the renderer already applies a tone curve. */
  renderOutput(input: TslInput, options: {
    readonly source?: import("@aura3d/rendering").A3DColorPrimaries;
    readonly toneMapping?: TslToneOperator;
    readonly exposure?: TslInput;
  } = {}): TslNode {
    const linear = tslDisplay.colorPrimaries(input, options.source ?? "srgb", "srgb");
    const exposure = requireType(toNode(options.exposure ?? 1), ["float"], "renderOutput() exposure");
    const rgb = toneMapping(options.toneMapping ?? "none", linear.type === "vec4" ? linear.xyz : linear, exposure);
    return linear.type === "vec4" ? construct("vec4", [rgb, linear.w]) : rgb;
  },
  /**
   * Maps x from the range inLow..inHigh to outLow..outHigh (0..1 by default) without clamping.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.remap(tsl.uv().x, 0.25, 0.75)) });
   */
  remap: (x: TslInput, inLow: TslInput, inHigh: TslInput, outLow: TslInput = 0, outHigh: TslInput = 1): TslNode =>
    op("add", outLow, op("mul", op("div", op("sub", x, inLow), op("sub", inHigh, inLow)), op("sub", outHigh, outLow))),
  /**
   * `remap` with x held inside inLow..inHigh first, so the result stays inside outLow..outHigh.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.remapClamp(tsl.uv().x, 0.25, 0.75, 0.2, 0.8)) });
   */
  remapClamp: (x: TslInput, inLow: TslInput, inHigh: TslInput, outLow: TslInput = 0, outHigh: TslInput = 1): TslNode =>
    op("add", outLow, op("mul", op("saturate", op("div", op("sub", x, inLow), op("sub", inHigh, inLow))), op("sub", outHigh, outLow))),
  /**
   * Rotates a vec2 anticlockwise by an angle in radians.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.rotate(tsl.uv().sub(0.5), tsl.time).add(0.5), 0) });
   */
  rotate: (vector: TslInput, angle: TslInput): TslNode => {
    const v = requireType(toNode(vector), ["vec2"], "rotate() vector");
    const c = op("cos", angle);
    const s = op("sin", angle);
    return vec2(op("sub", op("mul", v.x, c), op("mul", v.y, s)), op("add", op("mul", v.x, s), op("mul", v.y, c)));
  },
  /**
   * Rotates a UV coordinate anticlockwise by an angle in radians about a centre ((0.5, 0.5) by default).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.rotateUV(tsl.uv(), tsl.time), 0) });
   */
  rotateUV: (uv: TslInput, angle: TslInput, center: TslInput = [0.5, 0.5]): TslNode => {
    const offset = op("sub", requireType(toNode(uv), ["vec2"], "rotateUV() uv"), center);
    return op("add", tslUtils.rotate(offset, angle), center);
  },
  /**
   * A sine wave in 0..1 with a period of 1 (of `time` seconds by default); 0.5 at t = 0, rising.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.oscSine(tsl.uv().x.mul(3))) });
   */
  oscSine: (t: TslInput = builtin("time")): TslNode => op("add", op("mul", op("sin", op("mul", t, Math.PI * 2)), 0.5), 0.5),
  /**
   * A square wave with a period of 1: 0 for the first half of each period, 1 for the second.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.oscSquare(tsl.uv().x.mul(3))) });
   */
  oscSquare: (t: TslInput = builtin("time")): TslNode => op("step", 0.5, op("fract", t)),
  /**
   * A triangle wave in 0..1 with a period of 1: 0 at t = 0, 1 at the middle of each period.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.oscTriangle(tsl.uv().x.mul(3))) });
   */
  oscTriangle: (t: TslInput = builtin("time")): TslNode => op("sub", 1, op("abs", op("sub", op("mul", op("fract", t), 2), 1))),
  /**
   * A sawtooth wave in 0..1 with a period of 1: the fractional part of t.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.oscSawtooth(tsl.uv().x.mul(3))) });
   */
  oscSawtooth: (t: TslInput = builtin("time")): TslNode => op("fract", t),
  /**
   * A checkerboard: 0 or 1, changing every half unit of the coordinate (2 x 2 cells per unit square of the first UV set
   * by default).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.checker(tsl.uv().mul(4))) });
   */
  checker: (coordinate: TslInput = builtin("uv")): TslNode => {
    const cell = op("floor", op("mul", requireType(toNode(coordinate), ["vec2"], "checker() coordinate"), 2));
    return op("mod", op("add", cell.x, cell.y), 2);
  },
  /**
   * The UV coordinate for a matcap texture: the view-space normal's x and y mapped from -1..1 to 0..1, as
   * `material.matcap` samples it.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.matcapUV(), 0) });
   */
  matcapUV: (): TslNode => {
    const viewNormal = op("normalize", op("mul", constructMatrix("mat3", [builtin("cameraViewMatrix")]), builtin("normalWorld")));
    return op("add", op("mul", viewNormal.xy, 0.5), 0.5);
  },
  /**
   * The UV coordinate of one frame of a sprite sheet with `columns` x `rows` frames laid out in reading order (frame 0
   * is the top-left cell, with v = 1 at the top of the texture).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.spritesheetUV([4, 2], tsl.uv(), tsl.floor(tsl.time.mul(8))), 0) });
   */
  spritesheetUV: (count: TslInput, uv: TslInput = builtin("uv"), frame: TslInput = 0): TslNode => {
    const grid = requireType(toNode(count), ["vec2"], "spritesheetUV() count");
    const index = op("mod", op("floor", frame), op("mul", grid.x, grid.y));
    const column = op("mod", index, grid.x);
    const row = op("floor", op("div", index, grid.x));
    const cell = vec2(column, op("sub", op("sub", grid.y, 1), row));
    return op("div", op("add", requireType(toNode(uv), ["vec2"], "spritesheetUV() uv"), cell), grid);
  },
  /**
   * Reduces a value to `steps` evenly spaced levels per unit: floor(x * steps) / steps.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.posterize(tsl.vec3(tsl.uv(), 0.5), 4) });
   */
  posterize: (x: TslInput, steps: TslInput): TslNode => op("div", op("floor", op("mul", x, steps)), steps),
  /**
   * A fixed list of nodes of one type. `.element(i)` with a number picks one at authoring time; with an int node it
   * selects at run time.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * const palette = tsl.array([tsl.color("#ff0000"), tsl.color("#00ff00"), tsl.color("#0000ff")]);
   * material.node({ colorNode: palette.element(tsl.int(tsl.uv().x.mul(3))) });
   */
  array: (elements: readonly TslInput[]): TslUniformArray => {
    if (elements.length < 1 || elements.length > 64) tslError("invalid-tsl-graph", "array() needs 1..64 elements");
    const nodes = elements.map((element) => toNode(element));
    const type = nodes[0]!.type;
    if (type === "sampler2D" || nodes.some((node) => node.type !== type)) tslError("tsl-type-mismatch", "array() elements must all have one value type");
    return new TslUniformArray(undefined, type, [], nodes);
  },
  /**
   * A switch statement, valid inside `Fn`: `Switch(value).Case(a, b, () => { ... }).Default(() => { ... })`. The first
   * case whose value equals `value` runs; there is no fall-through.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * const banded = tsl.Fn(() => {
   *   const colour = tsl.vec3(0, 0, 0).toVar();
   *   tsl.Switch(tsl.int(tsl.uv().x.mul(3)))
   *     .Case(0, () => { colour.assign(tsl.vec3(1, 0, 0)); })
   *     .Case(1, () => { colour.assign(tsl.vec3(0, 1, 0)); })
   *     .Default(() => { colour.assign(tsl.vec3(0, 0, 1)); });
   *   return colour;
   * });
   * material.node({ colorNode: banded() });
   */
  Switch,
  /**
   * The luminance of a linear colour: its dot product with the Rec. 709 weights (0.2126, 0.7152, 0.0722), or with the
   * weights passed.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vec3(tsl.luminance(tsl.vec3(tsl.uv(), 0.5))) });
   */
  luminance,
  /**
   * A colour reduced to grey of the same luminance.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.grayscale(tsl.vec3(tsl.uv(), 0.5)) });
   */
  grayscale: (color: TslInput): TslNode => { const y = luminance(color); return vec3(y, y, y); },
  /**
   * Scales a colour's saturation: 0 is grey of the same luminance, 1 leaves it unchanged, above 1 increases it.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.saturation(tsl.vec3(tsl.uv(), 0.5), 0.5) });
   */
  saturation: (color: TslInput, amount: TslInput = 1): TslNode => {
    const rgb = rgbOf(color, "saturation()");
    const y = luminance(rgb);
    return op("mix", vec3(y, y, y), rgb, amount);
  },
  /**
   * Raises the saturation of muted colours more than of vivid ones: each channel moves away from the largest channel
   * by `amount` times three times the gap between the largest channel and the mean.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.vibrance(tsl.vec3(tsl.uv(), 0.5), 0.5) });
   */
  vibrance: (color: TslInput, amount: TslInput = 1): TslNode => {
    const rgb = rgbOf(color, "vibrance()");
    const mean = op("div", op("add", op("add", rgb.x, rgb.y), rgb.z), 3);
    const largest = op("max", op("max", rgb.x, rgb.y), rgb.z);
    const weight = op("mul", op("mul", op("sub", largest, mean), amount), -3);
    return op("mix", rgb, vec3(largest, largest, largest), weight);
  },
  /**
   * Rotates a colour's hue by an angle in radians: the colour is turned about the grey axis (1, 1, 1) of the RGB cube
   * (Rodrigues' rotation formula), which keeps the sum of its channels. A third of a turn takes red to green and green
   * to blue.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.hue(tsl.vec3(1, 0.2, 0.1), tsl.uv().x.mul(tsl.TWO_PI)) });
   */
  hue: (color: TslInput, angle: TslInput): TslNode => {
    const rgb = rgbOf(color, "hue()");
    const axis = constNode("vec3", [Math.sqrt(1 / 3), Math.sqrt(1 / 3), Math.sqrt(1 / 3)]);
    const c = op("cos", angle);
    // v cos(a) + (k x v) sin(a) + k (k . v) (1 - cos(a))
    const turned = op("add", op("mul", rgb, c), op("mul", op("cross", axis, rgb), op("sin", angle)));
    return op("add", turned, op("mul", axis, op("mul", op("dot", axis, rgb), op("sub", 1, c))));
  },
  /**
   * Encodes linear light as sRGB (IEC 61966-2-1): 12.92 x below 0.0031308, else 1.055 x^(1/2.4) - 0.055. A node
   * material's output is encoded by the renderer; use this for values that are stored or compared in sRGB.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.sRGBTransferEOTF(tsl.sRGBTransferOETF(tsl.vec3(tsl.uv(), 0.5))) });
   */
  sRGBTransferOETF: (linear: TslInput): TslNode => {
    const x = rgbOf(linear, "sRGBTransferOETF()");
    return encodeSrgb(x);
  },
  /**
   * Decodes sRGB to linear light (IEC 61966-2-1): x / 12.92 below 0.04045, else ((x + 0.055) / 1.055)^2.4.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.sRGBTransferEOTF(tsl.vec3(tsl.uv(), 0.5)) });
   */
  sRGBTransferEOTF: (encoded: TslInput): TslNode => {
    const x = rgbOf(encoded, "sRGBTransferEOTF()");
    return decodeSrgb(x);
  },
  /**
   * Multiplies a colour's red, green and blue by its alpha.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.premultiplyAlpha(tsl.vec4(1, 0.5, 0, tsl.uv().x)), transparent: true });
   */
  premultiplyAlpha: (color: TslInput): TslNode => {
    const rgba = requireType(toNode(color), ["vec4"], "premultiplyAlpha() colour");
    return construct("vec4", [op("mul", rgba.xyz, rgba.w), rgba.w]);
  },
  /**
   * Divides a colour's red, green and blue by its alpha; a colour with zero alpha is returned as black.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.unpremultiplyAlpha(tsl.vec4(0.5, 0.25, 0, 0.5)), transparent: true });
   */
  unpremultiplyAlpha: (color: TslInput): TslNode => {
    const rgba = requireType(toNode(color), ["vec4"], "unpremultiplyAlpha() colour");
    return construct("vec4", [op("mul", op("div", rgba.xyz, op("max", rgba.w, 1e-6)), op("step", 1e-6, rgba.w)), rgba.w]);
  },
  /**
   * Applies a named tone operator to a linear colour: "none", "linear", "reinhard", "cineon", "aces", "agx" or
   * "neutral". Exposure multiplies the colour before the curve. Use it when the app's own tone mapping is off
   * (`output: { toneMapping: "none" }`), or on a value that is not the final colour.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.toneMapping("aces", tsl.vec3(tsl.uv().mul(4), 0.5), 1.2) });
   */
  toneMapping,
  /**
   * Exposure, then a clamp to 0..1.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.linearToneMapping(tsl.vec3(tsl.uv().mul(2), 0.5), 0.8) });
   */
  linearToneMapping,
  /**
   * Reinhard's operator: x / (1 + x) per channel (Reinhard et al., 2002).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.reinhardToneMapping(tsl.vec3(tsl.uv().mul(4), 0.5)) });
   */
  reinhardToneMapping,
  /**
   * The filmic Cineon fit, returned in linear display light.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.cineonToneMapping(tsl.vec3(tsl.uv().mul(4), 0.5)) });
   */
  cineonToneMapping,
  /**
   * The ACES filmic fit (input transform, rational curve, output transform), the engine's default operator.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.acesFilmicToneMapping(tsl.vec3(tsl.uv().mul(4), 0.5)) });
   */
  acesFilmicToneMapping,
  /**
   * The AgX operator: wide-gamut inset, a log2 exposure window, a contrast curve, and the outset back to sRGB.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.agxToneMapping(tsl.vec3(tsl.uv().mul(4), 0.5)) });
   */
  agxToneMapping,
  /**
   * The Khronos PBR Neutral operator: dark tones kept, highlights compressed and desaturated.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.neutralToneMapping(tsl.vec3(tsl.uv().mul(4), 0.5)) });
   */
  neutralToneMapping,
  /**
   * Colour burn: darkens the base by the blend colour, 1 - (1 - base) / blend, never below 0.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.blendBurn(tsl.vec3(tsl.uv(), 0.5), tsl.vec3(0.5, 0.5, 0.5)) });
   */
  blendBurn: (base: TslInput, blend: TslInput): TslNode =>
    op("max", op("sub", 1, op("div", op("sub", 1, rgbOf(base, "blendBurn() base")), op("max", rgbOf(blend, "blendBurn() blend"), 1e-6))), 0),
  /**
   * Colour dodge: brightens the base by the blend colour, base / (1 - blend), never above 1.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.blendDodge(tsl.vec3(tsl.uv(), 0.5), tsl.vec3(0.5, 0.5, 0.5)) });
   */
  blendDodge: (base: TslInput, blend: TslInput): TslNode =>
    op("min", op("div", rgbOf(base, "blendDodge() base"), op("max", op("sub", 1, rgbOf(blend, "blendDodge() blend")), 1e-6)), 1),
  /**
   * Screen: 1 - (1 - base) * (1 - blend), always at least as bright as either colour.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.blendScreen(tsl.vec3(tsl.uv(), 0.5), tsl.vec3(0.5, 0.5, 0.5)) });
   */
  blendScreen: (base: TslInput, blend: TslInput): TslNode =>
    op("sub", 1, op("mul", op("sub", 1, rgbOf(base, "blendScreen() base")), op("sub", 1, rgbOf(blend, "blendScreen() blend")))),
  /**
   * Overlay: multiply where the base is below 0.5 (2 * base * blend), screen where it is above
   * (1 - 2 * (1 - base) * (1 - blend)).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.blendOverlay(tsl.vec3(tsl.uv(), 0.5), tsl.vec3(0.8, 0.4, 0.2)) });
   */
  blendOverlay: (base: TslInput, blend: TslInput): TslNode => {
    const b = rgbOf(base, "blendOverlay() base");
    const s = rgbOf(blend, "blendOverlay() blend");
    const dark = op("mul", op("mul", b, s), 2);
    const light = op("sub", 1, op("mul", op("mul", op("sub", 1, b), op("sub", 1, s)), 2));
    return op("mix", dark, light, op("step", 0.5, b));
  },
  /**
   * Draws `blend` over `base` (Porter-Duff source-over) for two colours with straight alpha, returning straight alpha:
   * alpha = blend.a + base.a * (1 - blend.a), colour = (blend.rgb * blend.a + base.rgb * base.a * (1 - blend.a)) / alpha.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.blendColor(tsl.vec4(0, 0, 1, 1), tsl.vec4(1, 0, 0, tsl.uv().x)) });
   */
  blendColor: (base: TslInput, blend: TslInput): TslNode => {
    const under = requireType(toNode(base), ["vec4"], "blendColor() base");
    const over = requireType(toNode(blend), ["vec4"], "blendColor() blend");
    const remaining = op("mul", under.w, op("sub", 1, over.w));
    const alpha = op("add", over.w, remaining);
    const rgb = op("div", op("add", op("mul", over.xyz, over.w), op("mul", under.xyz, remaining)), op("max", alpha, 1e-6));
    return construct("vec4", [rgb, alpha]);
  },
  /**
   * The surface tangent in world space (vec3): the direction in which the first UV set's u grows. It is derived per
   * fragment from screen-space derivatives of the world position and the UV set, so no tangent attribute is needed;
   * on a curved surface it is the tangent of the triangle under the pixel. Fragment stage only, and not inside an `If`
   * or `Loop` body.
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.tangentWorld().mul(0.5).add(0.5) });
   */
  tangentWorld: (): TslNode => tangentFrame().unitTangent,
  /**
   * The surface bitangent in world space (vec3): the direction in which the first UV set's v grows (see `tangentWorld`).
   * @example
   * import { material, tsl } from "@aura3d/engine";
   *
   * material.node({ colorNode: tsl.bitangentWorld().mul(0.5).add(0.5) });
   */
  bitangentWorld: (): TslNode => tangentFrame().unitBitangent,
  /** Surface tangent in object-local space (vec3, fragment stage only). */
  tangentLocal: (): TslNode => {
    const invModel = constructMatrix("mat3", [op("inverse", builtin("modelWorldMatrix"))]);
    return op("normalize", op("mul", invModel, tangentFrame().unitTangent));
  },
  /** Surface bitangent in object-local space (vec3, fragment stage only). */
  bitangentLocal: (): TslNode => {
    const invModel = constructMatrix("mat3", [op("inverse", builtin("modelWorldMatrix"))]);
    return op("normalize", op("mul", invModel, tangentFrame().unitBitangent));
  },
  /** Surface tangent in camera view space (vec3, fragment stage only). */
  tangentView: (): TslNode => {
    const viewRot = constructMatrix("mat3", [builtin("cameraViewMatrix")]);
    return op("normalize", op("mul", viewRot, tangentFrame().unitTangent));
  },
  /** Surface bitangent in camera view space (vec3, fragment stage only). */
  bitangentView: (): TslNode => {
    const viewRot = constructMatrix("mat3", [builtin("cameraViewMatrix")]);
    return op("normalize", op("mul", viewRot, tangentFrame().unitBitangent));
  },
  /** View-space TBN basis matrix `mat3(tangentView, bitangentView, normalView)` (fragment stage only). */
  TBNViewMatrix: (): TslNode => {
    const viewRot = constructMatrix("mat3", [builtin("cameraViewMatrix")]);
    const frame = tangentFrame();
    const t = op("normalize", op("mul", viewRot, frame.unitTangent));
    const b = op("normalize", op("mul", viewRot, frame.unitBitangent));
    const n = op("normalize", op("mul", viewRot, frame.normal));
    return constructMatrix("mat3", [t, b, n]);
  },
  /**
   * A world-space normal from a tangent-space normal map sample (rgb in 0..1, as stored in a normal texture): the
   * sample is decoded to -1..1, its x and y scaled by `scale`, and it is taken through the derivative-based tangent
   * frame (see `tangentWorld`). Fragment stage only.
   * @example
   * import { material, texture, tsl } from "@aura3d/engine";
   *
   * const bumps = texture.data({ width: 1, height: 1, data: new Uint8Array([128, 128, 255, 255]), colorSpace: "linear" });
   * const normal = tsl.normalMap(tsl.texture(bumps, tsl.uv()), 1);
   * material.node({ colorNode: tsl.vec3(normal.dot(tsl.vec3(0.3, 0.5, 0.8).normalize()).saturate()) });
   */
  normalMap
};
