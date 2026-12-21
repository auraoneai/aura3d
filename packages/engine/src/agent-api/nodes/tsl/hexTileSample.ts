// `tsl.hexTileSample`: stochastic hex-tiling sampler node. Built on the TSL IR alone so
// `tsl/index.ts` can expose it without importing `proceduralStudiesWave2.ts`, which imports
// the `tsl` namespace back (no-cycles). `proceduralStudiesWave2.ts` re-exports it unchanged.
import { TslNode, construct, op, toNode, type TslInput } from "./ir.js";
import { tslUv } from "./accessors.js";

const vec2 = (...args: TslInput[]): TslNode => construct("vec2", args);
const vec3 = (...args: TslInput[]): TslNode => construct("vec3", args);
const vec4 = (...args: TslInput[]): TslNode => construct("vec4", args);

export interface AuraHexTileSampleOptions {
  /** Blend softness in (0, 1] (default 0.35). */
  readonly blend?: number;
  /** Apply deterministic per-cell random rotation to UVs and mip gradients (default true). */
  readonly rotation?: boolean;
  /** Preserve texture contrast via variance-preserving Heitz-Neyret gain (default true). */
  readonly histogramPreserve?: boolean;
  /** Deterministic lattice seed (default 0). */
  readonly seed?: number;
  /** Optional explicit sampler uniform name. */
  readonly name?: string;
}

/**
 * Portable 3-tap Neyret/MaterialX Stochastic Hex-Tiling TSL node (`vec4`)
 * using explicit screen-space mip gradients (`dFdx`/`dFdy`) and a single shared
 * sampler binding so it lowers identically to WebGL2 GLSL ES 3.00 and WebGPU WGSL.
 */
export function tslHexTileSample(
  tex: unknown,
  uvInput?: TslInput,
  options: AuraHexTileSampleOptions = {}
): TslNode {
  const blend = options.blend ?? 0.35;
  if (typeof blend !== "number" || !Number.isFinite(blend) || blend <= 0 || blend > 1) {
    throw new RangeError(`tsl.hexTileSample: "blend" must be in (0, 1] (got ${String(blend)}).`);
  }
  const seed = options.seed ?? 0;
  if (typeof seed !== "number" || !Number.isFinite(seed)) {
    throw new RangeError(`tsl.hexTileSample: "seed" must be a finite number (got ${String(seed)}).`);
  }
  const enableRot = options.rotation ?? true;
  const histogramPreserve = options.histogramPreserve ?? true;
  if (options.name !== undefined && !/^[A-Za-z_]\w*$/.test(options.name)) {
    throw new RangeError(`tsl.hexTileSample: invalid sampler name "${options.name}".`);
  }

  const uv = uvInput === undefined ? tslUv() : toNode(uvInput);
  if (uv.type !== "vec2") {
    throw new RangeError(`tsl.hexTileSample: uv must be a vec2 node (got ${uv.type}).`);
  }

  const ddx = op("dFdx", uv);
  const ddy = op("dFdy", uv);
  const beta = uv.y.mul(1.1547005383792515);
  const alpha = uv.x.sub(uv.y.mul(0.5773502691896257));
  const ab = vec2(alpha, beta);
  const base = ab.floor();
  const f = ab.sub(base);
  const lower = f.x.add(f.y).lessThanEqual(1.0);

  const c1 = op("select", lower, base, base.add(vec2(1, 1)));
  const c2 = base.add(vec2(1, 0));
  const c3 = base.add(vec2(0, 1));
  const b1 = op("select", lower, toNode(1).sub(f.x).sub(f.y), f.x.add(f.y).sub(1));
  const b2 = op("select", lower, f.x, toNode(1).sub(f.y));
  const b3 = op("select", lower, f.y, toNode(1).sub(f.x));

  const exponent = 1.5 + (1.0 - Math.min(1, Math.max(0.01, blend))) * 14.5;
  const w1Raw = b1.max(1e-6).pow(exponent);
  const w2Raw = b2.max(1e-6).pow(exponent);
  const w3Raw = b3.max(1e-6).pow(exponent);
  const wSum = w1Raw.add(w2Raw).add(w3Raw).max(1e-6);
  const w1 = w1Raw.div(wSum);
  const w2 = w2Raw.div(wSum);
  const w3 = w3Raw.div(wSum);

  const sampler = new TslNode("sampler2D", {
    k: "uniform",
    ...(options.name !== undefined ? { name: options.name } : {}),
    value: tex,
    specType: "texture2d"
  });

  const hash23 = (cell: TslNode): TslNode => {
    const q = cell.add(vec2(seed * 17.13, seed * 31.71));
    return vec3(
      q.dot(vec2(127.1, 311.7)).sin().mul(43758.5453123).fract(),
      q.dot(vec2(269.5, 183.3)).sin().mul(43758.5453123).fract(),
      q.dot(vec2(419.2, 371.9)).sin().mul(43758.5453123).fract()
    );
  };

  const rot2 = (v: TslNode, angle: TslNode): TslNode => {
    const c = angle.cos();
    const s = angle.sin();
    return vec2(v.x.mul(c).sub(v.y.mul(s)), v.x.mul(s).add(v.y.mul(c)));
  };

  const tapCell = (cell: TslNode): TslNode => {
    const r = hash23(cell);
    const uvTap = enableRot ? rot2(uv, r.z.mul(Math.PI * 2)).add(r.xy) : uv.add(r.xy);
    const gx = enableRot ? rot2(ddx, r.z.mul(Math.PI * 2)) : ddx;
    const gy = enableRot ? rot2(ddy, r.z.mul(Math.PI * 2)) : ddy;
    return new TslNode("vec4", { k: "texture", sampler, uv: uvTap, gradients: [gx, gy] });
  };

  const blended = tapCell(c1).mul(w1).add(tapCell(c2).mul(w2)).add(tapCell(c3).mul(w3));
  if (!histogramPreserve) return blended;

  const wVec = vec3(w1, w2, w3);
  const varScale = op("inverseSqrt", wVec.dot(wVec).max(1e-5));
  const preservedRgb = blended.rgb.sub(0.5).mul(varScale).add(0.5).clamp(0, 1);
  return vec4(preservedRgb, blended.a);
}
