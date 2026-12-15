import { TslNode, construct, op, toNode, tslError, type TslInput, type TslType } from "./ir.js";
import { tslAccessors, tslUv } from "./accessors.js";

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

export const stageFunctions = {
  code, equirectUV,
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
