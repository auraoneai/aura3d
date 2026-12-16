import { TslNode, constNode, construct, constructMatrix, op, toNode, tslError, type TslInput, type TslType } from "./ir.js";
import { tslAccessors, tslUv } from "./accessors.js";
import { compileGlslFunction } from "./translator.js";

type Numeric = Exclude<TslType, "sampler2D">;
type Inputs<T extends readonly Numeric[], V> = { -readonly [K in keyof T]: V };
export interface PairedExpression {
  readonly stage: "vertex" | "fragment" | "both";
  readonly glsl: string;
  readonly wgsl: string;
}

/** Trusted shader expressions use $0, $1, ... for arguments. The reference also runs on the CPU. */
function code<const T extends readonly Numeric[]>(definition: PairedExpression & {
  readonly inputs: T;
  readonly output: Numeric;
  readonly reference: (...args: Inputs<T, TslNode>) => TslNode;
}): (...values: Inputs<T, TslInput>) => TslNode {
  const { stage, glsl, wgsl, output, reference } = definition;
  const inputs = [...definition.inputs];
  if (!["vertex", "fragment", "both"].includes(stage) || typeof reference !== "function") {
    return tslError("invalid-tsl-graph", "code requires a shader stage and a reference implementation");
  }
  for (const source of [glsl, wgsl]) {
    if (typeof source !== "string" || !source.trim() || /[;{}#]|\/\/|\/\*|\$(?!\d)/.test(source)
      || [...source.matchAll(/\$(\d+)/g)].some(match => Number(match[1]) >= inputs.length)) {
      return tslError("invalid-tsl-graph", "code requires paired GLSL and WGSL expressions with valid argument indices");
    }
    if (stage !== "fragment" && /\b(?:dFdx|dFdy|dpdx|dpdy|fwidth|gl_FragCoord|gl_FrontFacing|textureSample|texture)\b/.test(source)) {
      return tslError("invalid-tsl-graph", "screen derivatives and implicit samples require a fragment expression");
    }
  }
  return (...values) => {
    const args = values.map(toNode);
    if (args.length !== inputs.length || args.some((arg, i) => arg.type !== inputs[i])) {
      return tslError("tsl-type-mismatch", `code requires (${inputs.join(", ")})`);
    }
    const result = reference(...args as Inputs<T, TslNode>);
    if (!(result instanceof TslNode) || result.type !== output) return tslError("tsl-type-mismatch", `code must return ${output}`);
    return new TslNode(output, { k: "call", args, result, block: [], native: { stage, glsl, wgsl } });
  };
}

export function pairedExpression(source: PairedExpression, stage: "vertex" | "fragment", language: "glsl" | "wgsl", args: string[]): string {
  if (source.stage !== "both" && source.stage !== stage) {
    return tslError("invalid-tsl-graph", `Cannot use a ${source.stage}-only function in the ${stage} stage`);
  }
  return source[language].replace(/\$(\d+)/g, (_, i: string) => `(${args[Number(i)]})`);
}

function checked(input: TslInput, type: Numeric): TslNode {
  const node = toNode(input);
  return node.type === type ? node : tslError("tsl-type-mismatch", `Expected ${type}, received ${node.type}`);
}
const scalar = (input: TslInput) => checked(input, "float");

/** Equirectangular UVs in the renderer's +X-centred, +Y-up convention. */
function equirectUV(direction: TslInput): TslNode {
  const d = checked(direction, "vec3").normalize();
  const longitude = d.z.atan2(op("select", d.x.abs().add(d.z.abs()).equal(0), 1, d.x));
  return construct("vec2", [longitude.mul(0.5 / Math.PI).add(0.5).fract(), d.y.clamp(-1, 1).acos().div(Math.PI)]);
}

/** Normalize WGSL function syntax (`fn name(a: vec3<f32>) -> vec3<f32> { let x = ...; }`) to pure GLSL for AST->TSL compilation. */
function wgslTypeToGlsl(type: string): string {
  const clean = type.trim();
  const map: Readonly<Record<string, string>> = {
    f32: "float", i32: "int", u32: "uint", bool: "bool",
    vec2f: "vec2", vec3f: "vec3", vec4f: "vec4",
    vec2i: "ivec2", vec3i: "ivec3", vec4i: "ivec4",
    vec2u: "uvec2", vec3u: "uvec3", vec4u: "uvec4",
    mat2x2f: "mat2", mat3x3f: "mat3", mat4x4f: "mat4"
  };
  if (map[clean]) return map[clean]!;
  const vecMatch = /^vec([234])<\s*(f32|i32|u32|bool)\s*>$/.exec(clean);
  if (vecMatch) {
    const prefix = vecMatch[2] === "i32" ? "ivec" : vecMatch[2] === "u32" ? "uvec" : vecMatch[2] === "bool" ? "bvec" : "vec";
    return `${prefix}${vecMatch[1]}`;
  }
  const matMatch = /^mat([234])x\1<\s*f32\s*>$/.exec(clean);
  if (matMatch) return `mat${matMatch[1]}`;
  return clean;
}

function wgslSourceToGlsl(source: string): string {
  const header = /^\s*fn\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*->\s*([A-Za-z_][\w<>,\s]*)\s*\{([\s\S]*)\}\s*$/.exec(source);
  if (!header) return tslError("invalid-tsl-graph", "wgslFn() expects `fn name(a: T, ...) -> R { ... }`");
  const [, name, rawParams, rawRet, rawBody] = header;
  const params = rawParams!.trim()
    ? rawParams!.split(",").map((param) => {
        const m = /^\s*([A-Za-z_]\w*)\s*:\s*([A-Za-z_][\w<>,\s]*)\s*$/.exec(param);
        if (!m) return tslError("invalid-tsl-graph", `wgslFn() invalid parameter "${param.trim()}"`);
        return `${wgslTypeToGlsl(m[2]!)} ${m[1]}`;
      }).join(", ")
    : "";
  const ret = wgslTypeToGlsl(rawRet!);
  const body = rawBody!
    .replace(/\b(let|var)\s+([A-Za-z_]\w*)\s*:\s*([A-Za-z_][\w<>,\s]*?)\s*=/g, (_, kw: string, id: string, ty: string) =>
      `${kw === "let" ? "const " : ""}${wgslTypeToGlsl(ty)} ${id} =`)
    .replace(/\bvec([234])<\s*f32\s*>/g, "vec$1")
    .replace(/\bvec([234])<\s*i32\s*>/g, "ivec$1")
    .replace(/\bvec([234])<\s*u32\s*>/g, "uvec$1")
    .replace(/\bvec([234])<\s*bool\s*>/g, "bvec$1")
    .replace(/\bvec([234])f\b/g, "vec$1")
    .replace(/\bvec([234])i\b/g, "ivec$1")
    .replace(/\bvec([234])u\b/g, "uvec$1")
    .replace(/\bmat([234])x\1<\s*f32\s*>/g, "mat$1")
    .replace(/\bf32\s*\(/g, "float(")
    .replace(/\bi32\s*\(/g, "int(")
    .replace(/\bu32\s*\(/g, "uint(")
    .replace(/\bselect\s*\(([^,]+),([^,]+),([^)]+)\)/g, "(($3) ? ($2) : ($1))");
  return `${ret} ${name}(${params}) {${body}}`;
}

/** Compile a GLSL function string to a portable TSL callable (emits both GLSL 300 es & WGSL, evaluates on CPU). */
function glslFn(source: string): (...args: TslInput[]) => TslNode {
  try {
    return compileGlslFunction(source, "glslFn.glsl");
  } catch (error) {
    return tslError("invalid-tsl-graph", `glslFn(): ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Compile a WGSL function string to a portable TSL callable (emits both GLSL 300 es & WGSL, evaluates on CPU). */
function wgslFn(source: string): (...args: TslInput[]) => TslNode {
  const glsl = wgslSourceToGlsl(source);
  try {
    return compileGlslFunction(glsl, "wgslFn.wgsl");
  } catch (error) {
    return tslError("invalid-tsl-graph", `wgslFn(): ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** Per-instance interpolated value between `min` and `max` keyed deterministically from `instanceIndex`. */
function range(min: TslInput, max: TslInput): TslNode {
  return op("mix", min, max, op("hash", tslAccessors.instanceIndex));
}

/** Heitz 2016 LTC lookup table UV from unit normal `N`, view vector `V`, and perceptual `roughness`. */
function LTC_Uv(N: TslInput, V: TslInput, roughness: TslInput): TslNode {
  const n = checked(N, "vec3"), v = checked(V, "vec3"), r = scalar(roughness);
  const dotNV = op("saturate", op("dot", n, v));
  const raw = construct("vec2", [r, op("sqrt", op("sub", 1, dotNV))]);
  return op("add", op("mul", raw, 63 / 64), 0.5 / 64);
}

/** Heitz 2016 analytical clipped sphere form factor for a vector irradiance sum `f`. */
function LTC_ClippedSphereFormFactor(f: TslInput): TslNode {
  const fv = checked(f, "vec3");
  const l = op("length", fv);
  return op("max", op("div", op("add", op("mul", l, l), fv.z), op("add", l, 1)), 0);
}

/** Baum / Heitz edge vector form factor between two unit directions `v1` and `v2`. */
function LTC_EdgeVectorFormFactor(v1: TslInput, v2: TslInput): TslNode {
  const a = checked(v1, "vec3"), b = checked(v2, "vec3");
  const x = op("clamp", op("dot", a, b), -1, 1);
  const y = op("abs", x);
  // Cubic rational approximation from Heitz 2016 / Three.js r187 `LTC_EdgeVectorFormFactor`.
  const aTerm = op("add", 0.8543985, op("mul", op("add", 0.4965155, op("mul", 0.0145206, y)), y));
  const bTerm = op("add", 3.4175940, op("mul", op("add", 4.1616724, y), y));
  const v = op("div", aTerm, bTerm);
  const thetaSintheta = op("select", op("greaterThan", x, 0), v, op("sub", op("mul", 0.5, op("inverseSqrt", op("max", op("sub", 1, op("mul", x, x)), 1e-7))), v));
  return op("mul", op("cross", a, b), thetaSintheta);
}

export interface LtcEvaluateParams {
  readonly N: TslInput;
  readonly V: TslInput;
  readonly P: TslInput;
  readonly mInv: TslInput;
  readonly p0: TslInput;
  readonly p1: TslInput;
  readonly p2: TslInput;
  readonly p3: TslInput;
  readonly twoSided?: boolean;
}

/** Heitz 2016 Linearly Transformed Cosines (LTC) rectangular area-light integration. */
function LTC_Evaluate(params: LtcEvaluateParams): TslNode {
  const N = checked(params.N, "vec3").normalize();
  const V = checked(params.V, "vec3").normalize();
  const P = checked(params.P, "vec3");
  const mInv = checked(params.mInv, "mat3");
  const p0 = checked(params.p0, "vec3");
  const p1 = checked(params.p1, "vec3");
  const p2 = checked(params.p2, "vec3");
  const p3 = checked(params.p3, "vec3");

  // Backface check relative to the rectangle plane.
  const rectNormal = op("cross", op("sub", p1, p0), op("sub", p3, p0));
  const behind = op("lessThan", op("dot", op("sub", p0, P), rectNormal), 0);

  // Orthonormal basis around N aligned with V.
  const T1 = op("normalize", op("sub", V, op("mul", N, op("dot", V, N))));
  const T2 = op("cross", N, T1);
  const basis = op("transpose", constructMatrix("mat3", [T1, T2, N]));
  const mat = op("mul", mInv, basis);

  const l0 = op("normalize", op("mul", mat, op("sub", p0, P)));
  const l1 = op("normalize", op("mul", mat, op("sub", p1, P)));
  const l2 = op("normalize", op("mul", mat, op("sub", p2, P)));
  const l3 = op("normalize", op("mul", mat, op("sub", p3, P)));

  const sum = op("add",
    op("add", LTC_EdgeVectorFormFactor(l0, l1), LTC_EdgeVectorFormFactor(l1, l2)),
    op("add", LTC_EdgeVectorFormFactor(l2, l3), LTC_EdgeVectorFormFactor(l3, l0))
  );
  const oriented = params.twoSided ? op("select", behind, op("negate", sum), sum) : sum;
  const formFactor = LTC_ClippedSphereFormFactor(oriented);
  const zero = constNode("float", [0]);
  return params.twoSided ? formFactor : op("select", behind, zero, formFactor);
}

/** Volumetric LTC rectangular area-light solid-angle integration (`LTC_Evaluate_Volume`). */
function LTC_Evaluate_Volume(params: Omit<LtcEvaluateParams, "N" | "V" | "mInv"> & {
  readonly N?: TslInput;
  readonly V?: TslInput;
  readonly mInv?: TslInput;
}): TslNode {
  const P = checked(params.P, "vec3");
  const p0 = checked(params.p0, "vec3");
  const p1 = checked(params.p1, "vec3");
  const p2 = checked(params.p2, "vec3");
  const p3 = checked(params.p3, "vec3");
  const l0 = op("normalize", op("sub", p0, P));
  const l1 = op("normalize", op("sub", p1, P));
  const l2 = op("normalize", op("sub", p2, P));
  const l3 = op("normalize", op("sub", p3, P));
  const sum = op("add",
    op("add", LTC_EdgeVectorFormFactor(l0, l1), LTC_EdgeVectorFormFactor(l1, l2)),
    op("add", LTC_EdgeVectorFormFactor(l2, l3), LTC_EdgeVectorFormFactor(l3, l0))
  );
  return op("div", op("length", sum), 2 * Math.PI);
}

/** Invoke a TSL `Fn` / callable node with arguments (`call(fn, ...args)`). */
function call<T extends readonly TslInput[]>(fn: (...args: T) => TslInput, ...args: T): TslNode {
  if (typeof fn !== "function") return tslError("invalid-tsl-graph", "call() expects a callable TSL function");
  return toNode(fn(...args));
}

/** Parse a pure GLSL expression into a portable TSL node (`glsl(expr, type?)`). */
function glsl(expr: string, type: Exclude<TslType, "sampler2D"> = "float"): TslNode {
  return glslFn(`${type} __a3dGlslExpr() { return (${expr}); }`)();
}

/** Parse a pure WGSL expression into a portable TSL node (`wgsl(expr, type?)`). */
function wgsl(expr: string, type: Exclude<TslType, "sampler2D"> = "float"): TslNode {
  const wgslType = type === "float" ? "f32" : type === "int" ? "i32" : type === "uint" ? "u32"
    : type.startsWith("vec") ? `vec${type[3]}<f32>` : type.startsWith("ivec") ? `vec${type[4]}<i32>`
    : type.startsWith("uvec") ? `vec${type[4]}<u32>` : type.startsWith("bvec") ? `vec${type[4]}<bool>`
    : type.startsWith("mat") ? `mat${type[3]}x${type[3]}<f32>` : type;
  return wgslFn(`fn __a3dWgslExpr() -> ${wgslType} { return (${expr}); }`)();
}

/** Parse a portable shader expression into a TSL node (`expression(expr, type?)`). */
function expression(expr: string, type: Exclude<TslType, "sampler2D"> = "float"): TslNode {
  return glsl(expr, type);
}

/** Lift a pure JavaScript calculation into a TSL node (`js(fn)`). */
function js(fn: (() => TslInput) | TslInput): TslNode {
  return toNode(typeof fn === "function" ? fn() : fn);
}

/** Energy-preserving Oren-Nayar (EON) directional albedo (Three.js r187 `EON_DirectionalAlbedo`). */
function EON_DirectionalAlbedo(roughness: TslInput, NdotV: TslInput): TslNode {
  const r = op("saturate", scalar(roughness));
  const mu = op("saturate", scalar(NdotV));
  const sigma = op("mul", r, r);
  const g = op("add", op("mul", 0.0571085289, mu), op("mul", 0.491881867, op("mul", mu, mu)));
  const e = op("div", 1, op("add", 1, op("mul", 0.4090524, sigma)));
  return op("saturate", op("add", e, op("mul", op("sub", 1, e), g)));
}

export const TSL_STAGE_CORE_NAMES = [
  "code", "equirectUV", "pmremTexture", "shapeCircle",
  "rangeFogFactor", "densityFogFactor", "exponentialHeightFogFactor", "fog"
] as const;

export const TSL_STAGE_EXTRA_NAMES = [
  "glslFn", "wgslFn", "range",
  "LTC_Uv", "LTC_ClippedSphereFormFactor", "LTC_EdgeVectorFormFactor", "LTC_Evaluate", "LTC_Evaluate_Volume",
  "EON_DirectionalAlbedo",
  "call", "glsl", "wgsl", "expression", "js"
] as const;

export const stageFunctions = {
  code, equirectUV,
  glslFn, wgslFn, range,
  LTC_Uv, LTC_ClippedSphereFormFactor, LTC_EdgeVectorFormFactor, LTC_Evaluate, LTC_Evaluate_Volume,
  EON_DirectionalAlbedo,
  call, glsl, wgsl, expression, js,
  /** A prefiltered equirectangular map with evenly spaced perceptual roughness levels. */
  pmremTexture(handle: unknown, direction: TslInput, roughness: TslInput, maxMip: number): TslNode {
    if (!Number.isInteger(maxMip) || maxMip < 0 || maxMip > 31) return tslError("invalid-tsl-graph", "pmremTexture expects a maximum mip index in 0..31");
    const sampler = new TslNode("sampler2D", { k: "uniform", value: handle, specType: "texture2d" });
    return new TslNode("vec4", { k: "texture", sampler, uv: equirectUV(direction), level: scalar(roughness).saturate().mul(maxMip) }).rgb;
  },
  /** Radius and edge feather are in UV units, centred at (0.5, 0.5). */
  shapeCircle(uv: TslInput = tslUv(), radius: TslInput = 0.5, feather: TslInput = 0): TslNode {
    const dist = checked(uv, "vec2").sub(0.5).length();
    const r = scalar(radius), width = scalar(feather);
    return op("select", width.greaterThan(0), dist.smoothstep(r.sub(width.max(1e-6)), r).oneMinus(), dist.step(r));
  },
  rangeFogFactor(near: TslInput, far: TslInput, depth: TslInput = tslAccessors.cameraDepth): TslNode {
    const start = scalar(near);
    return scalar(depth).sub(start).div(scalar(far).sub(start).max(1e-6)).smoothstep(0, 1);
  },
  densityFogFactor(density: TslInput, depth: TslInput = tslAccessors.cameraDepth): TslNode {
    const optical = scalar(density).max(0).mul(scalar(depth).max(0));
    return optical.mul(optical).negate().exp().oneMinus();
  },
  /** Integrate density * exp(-falloff * height) along the camera ray. */
  exponentialHeightFogFactor(density: TslInput, falloff: TslInput, startY: TslInput, endY: TslInput, distance: TslInput): TslNode {
    const k = scalar(falloff).max(0), y = scalar(startY);
    const delta = k.mul(scalar(endY).sub(y));
    const horizontal = delta.abs().lessThan(1e-4);
    const integral = op("select", horizontal, 1, delta.negate().exp().oneMinus().div(op("select", horizontal, 1, delta)));
    return scalar(density).max(0).mul(scalar(distance).max(0)).mul(k.mul(y).negate().exp()).mul(integral).negate().exp().oneMinus();
  },
  fog(color: TslInput, fogColor: TslInput, factor: TslInput): TslNode {
    return checked(color, "vec3").mix(checked(fogColor, "vec3"), scalar(factor).saturate());
  }
};
