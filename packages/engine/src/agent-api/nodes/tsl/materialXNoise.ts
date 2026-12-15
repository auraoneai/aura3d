/**
 * MaterialX lattice noise. Use finite vec2/vec3 coordinates with representable
 * neighboring cells (|coordinate| < 2^23 per octave). Integer selectors and
 * octave counts are authoring-time parameters, keeping unused branches out
 * of the shader. All continuous controls accept dynamic expressions.
 */
import { constNode, construct, op, toNode, tslError, type TslInput as Input, type TslNode as Node } from "./ir.js";

const int = (n: number) => constNode("int", [n | 0]);
const and = (a: Node, mask: number) => op("bitAnd", a, int(mask));
const xor = (a: Node, b: Node) => op("bitXor", a, b);
const select = (test: Node, a: Input, b: Input) => op("select", test, a, b);
const v3 = (...args: Input[]) => construct("vec3", args);
const rotate = (a: Node, k: number) => op("bitOr", op("shiftLeft", a, int(k)),
  and(op("shiftRight", a, int(32 - k)), 2 ** k - 1));

// Bob Jenkins lookup3. The bitwise cast at the end also wraps the CPU's
// double-precision subtraction to a signed 32-bit word.
function finish(a: Node, b: Node, c: Node): Node {
  for (const k of [14, 11, 25, 16, 4, 14, 24]) {
    [a, b, c] = [b, xor(c, b).sub(rotate(b, k)), a];
  }
  return and(b, -1);
}

function lattice(p: Node, channels: boolean) {
  const volume = p.type === "vec3";
  const seed = int(0xdeadbeef + 13 + 4 * ((volume ? 3 : 2) + Number(channels)));
  let a = seed.add(op("toInt", p.x)), b = seed.add(op("toInt", p.y));
  let c = volume ? seed.add(op("toInt", p.z)) : seed;
  if (volume && channels) {
    for (const k of [4, 6, 8, 16, 19, 4]) {
      [a, b, c] = [b, c.add(b), xor(a.sub(c), rotate(c, k))];
    }
  }
  return (lane: number) => volume ? finish(a.add(int(lane)), b, c) : finish(a, b, c.add(int(lane)));
}

function cell(p: Node, vector: boolean) {
  const hash = lattice(p.floor(), vector);
  const sample = (lane: number) => {
    const h = hash(lane);
    // Recover the unsigned value without cancellation near -1.
    return op("toFloat", and(h, 0x7fffffff)).add(select(h.lessThan(int(0)), 2147483648, 0)).div(4294967295);
  };
  return vector ? v3(sample(0), sample(1), sample(2)) : sample(0);
}

function gradient(delta: Node, hash: Node) {
  const volume = delta.type === "vec3";
  const h = and(hash, volume ? 15 : 7);
  const { x, y } = delta;
  const u = select(h.lessThan(int(volume ? 8 : 4)), x, y);
  const v = volume
    ? select(h.lessThan(int(4)), y, select(h.equal(int(12)).or(h.equal(int(14))), x, delta.z))
    : select(h.lessThan(int(4)), y, x).mul(2);
  const signed = (value: Node, bit: number) => select(and(h, bit).equal(int(0)), value, value.negate());
  return signed(u, 1).add(signed(v, 2));
}

function perlin(p: Node, vector: boolean) {
  const volume = p.type === "vec3";
  const base = p.floor(), t = p.fract();
  const w = t.mul(t).mul(t).mul(t.mul(t.mul(6).sub(15)).add(10));
  const corner = (x: number, y: number, z: number) => {
    const offset = volume ? [x, y, z] : [x, y];
    const h = lattice(base.add(offset), false)(0);
    const d = t.sub(offset), first = gradient(d, h);
    return vector ? v3(first, gradient(d, op("shiftRight", h, int(8))), gradient(d, op("shiftRight", h, int(16)))) : first;
  };
  const row = (y: number, z: number) => corner(0, y, z).mix(corner(1, y, z), w.x);
  const plane = (z: number) => row(0, z).mix(row(1, z), w.y);
  return volume ? plane(0).mix(plane(1), w.z).mul(0.982) : plane(0).mul(0.6616);
}

function point(input: Input, dim?: number): Node {
  const p = toNode(input);
  if (p.type !== "vec2" && p.type !== "vec3") return tslError("tsl-type-mismatch", "MaterialX noise needs vec2 or vec3 coordinates");
  if (dim === 2 && p.type === "vec3") return p.xy;
  return dim === 3 && p.type === "vec2" ? v3(p, 0) : p;
}

function check(value: number, max: number, name: string) {
  if (!Number.isInteger(value) || value < 0 || value > max) {
    tslError("invalid-tsl-graph", `${name} must be an integer in 0..${max}`);
  }
}

function fractal(p: Node, lanes: number, octaves: number, lacunarity: Input, diminish: Input) {
  check(octaves, 16, "octaves");
  const accumulate = (position: Node, vector: boolean) => {
    let sum = vector ? v3(0) : toNode(0), weight = toNode(1);
    for (let i = 0; i < octaves; i++) {
      sum = sum.add(perlin(position, vector).mul(weight));
      position = position.mul(lacunarity);
      weight = weight.mul(diminish);
    }
    return sum;
  };
  const base = accumulate(p, lanes >= 3);
  if (lanes === 1 || lanes === 3) return base;
  return construct(lanes === 2 ? "vec2" : "vec4", [base, accumulate(p.add([19, 193, 17]), false)]);
}

/** 3x3 or 3x3x3 search. Jitter in [0,1]. Metrics 0 Euclidean, 1 squared,
 * 2 Manhattan, 3 Chebyshev. Style 1 returns the nearest cell's identifier. */
function worley(p: Node, jitter: Input, style: number, metric: number, lanes: number) {
  check(style, 1, "Worley style");
  check(metric, 3, "Worley metric");
  const volume = p.type === "vec3", origin = p.floor(), local = p.fract();
  let nearest = origin, first = toNode(100), second = first, third = first;
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of volume ? [-1, 0, 1] : [0]) {
    const offset = volume ? [x, y, z] : [x, y];
    const candidate = origin.add(offset);
    const sample = cell(candidate, true);
    const random = volume ? sample : sample.xy;
    const diff = random.sub(0.5).mul(jitter).add(0.5).add(offset).sub(local);
    const abs = diff.abs(), dz = volume ? abs.z : 0;
    const distance = metric === 2 ? abs.x.add(abs.y).add(dz)
      : metric === 3 ? abs.x.max(abs.y).max(dz) : diff.dot(diff);
    if (style === 1) nearest = select(distance.lessThan(first), candidate, nearest);
    if (lanes > 2) third = third.min(distance.max(second));
    if (lanes > 1) second = second.min(distance.max(first));
    first = first.min(distance);
  }
  if (style === 1) return cell(nearest, lanes === 3);
  const result = lanes === 1 ? first : lanes === 2 ? construct("vec2", [first, second]) : v3(first, second, third);
  return metric === 0 ? result.sqrt() : result;
}

export function materialXNoise(uv: Node, rotate2: (p: Input, angle: Input) => Node, rotate3: (p: Input, angle: Input, axis: Input) => Node) {
  const noise = (lanes: number) => (input: Input = uv, amplitude: Input = 1, pivot: Input = 0) => {
    const p = point(input), base = perlin(p, lanes > 1);
    const value = lanes === 4 ? construct("vec4", [base, perlin(p.add(p.type === "vec2" ? [19, 73] : [19, 73, 29]), false)]) : base;
    return value.mul(amplitude).add(pivot);
  };
  const fbm = (lanes: number, dim = 3) =>
    (input: Input = uv, octaves = 3, lacunarity: Input = 2, diminish: Input = 0.5, amplitude: Input = 1) =>
      fractal(point(input, dim), lanes, octaves, lacunarity, diminish).mul(amplitude);
  const scalar = (dim: number) => (input: Input = uv, jitter: Input = 1, style = 0) =>
    worley(point(input, dim), jitter, style, 0, 1);
  const unified = (dim: number) => (kind: number, input: Input = uv, freq: Input = 1, offset: Input = 0,
    jitter: Input = 1, low: Input = 0, high: Input = 1, clampOutput = false, octaves = 1,
    lacunarity: Input = 2, diminish: Input = 0.5, style = 0) => {
    check(kind, 3, "noise type");
    const p = point(input, dim).mul(freq).add(offset), angle = toNode(jitter).sub(1).mul(90000);
    const q = dim === 2 ? rotate2(p, angle) : rotate3(p, angle, [0.1, 1, 0]);
    const value = kind === 0 ? perlin(q, false).mul(0.5).add(0.5)
      : kind === 1 ? cell(q, false) : kind === 2 ? worley(p, jitter, style, 0, 1)
      : fractal(dim === 2 ? v3(p, angle) : q, 1, octaves, lacunarity, diminish);
    const mapped = value.mul(op("sub", high, low)).add(low);
    return clampOutput ? mapped.clamp(low, high) : mapped;
  };
  return {
    mx_noise_float: noise(1), mx_noise_vec3: noise(3), mx_noise_vec4: noise(4),
    mx_cell_noise_float: (p: Input = uv) => cell(point(p), false),
    mx_cell_noise_vec3: (p: Input = uv) => cell(point(p), true),
    /** Octaves are integers in [0,16]. 3D variants extend a vec2 with z=0. */
    mx_fractal_noise_float_2d: fbm(1, 2),
    mx_fractal_noise_float: fbm(1), mx_fractal_noise_vec2: fbm(2),
    mx_fractal_noise_vec3: fbm(3), mx_fractal_noise_vec4: fbm(4),
    mx_worley_noise_float: scalar(3), mx_worley_noise_float_2d: scalar(2), mx_worley_noise_float_3d: scalar(3),
    mx_worley_noise_vec2: (p: Input = uv, jitter: Input = 1) => worley(point(p), jitter, 0, 1, 2),
    mx_worley_noise_vec3: (p: Input = uv, jitter: Input = 1, metric = 1) => worley(point(p), jitter, 0, metric, 3),
    mx_worley_noise_vec3_style: (p: Input = uv, jitter: Input = 1, style = 0, metric = 0) => worley(point(p), jitter, style, metric, 3),
    /** 0 Perlin, 1 cell, 2 Worley, 3 fractal. Clamp requires low <= high. */
    mx_unifiednoise2d: unified(2), mx_unifiednoise3d: unified(3)
  };
}
