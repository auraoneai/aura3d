type Point = readonly [number, number];
type Position = readonly [number, number, number];
interface Triangle {
  readonly vertices: readonly [number, number, number];
  readonly points: readonly [Position, Position, Position];
}

/**
 * Least squares conformal maps. The two real equations per triangle are
 * (z2-z1)w0 + (z0-z2)w1 + (z1-z0)w2 = 0 in a local complex plane z.
 * Scale by inverse sqrt(double area) to integrate squared gradient error.
 * Pin two separated vertices and use conjugate gradients on the remaining
 * normal equations. No dense matrix is formed.
 */
export function solveLSCM(faces: Triangle[], initial: Map<number, Point>, cancel: () => void): Map<number, Point> | undefined {
  const ids = Array.from(initial.keys());
  const offsets = new Map(ids.map((id, i) => [id, i * 2]));
  const x = Float64Array.from(ids.flatMap(id => [...initial.get(id)!]));
  const farthest = (start: number) => {
    let best = 0, result = start;
    for (let i = 0; i < x.length; i += 2) {
      const distance = Math.hypot(x[i]! - x[start]!, x[i + 1]! - x[start + 1]!);
      if (distance > best) { best = distance; result = i; }
    }
    return result;
  };
  const pinA = farthest(0), pinB = farthest(pinA);
  if (pinA === pinB) return;
  const rows = faces.map(({ points: [a, b, c], vertices }) => {
    const bx = b[0] - a[0], by = b[1] - a[1], bz = b[2] - a[2];
    const cx = c[0] - a[0], cy = c[1] - a[1], cz = c[2] - a[2];
    const base = Math.hypot(bx, by, bz);
    const along = (bx * cx + by * cy + bz * cz) / base;
    const area = Math.hypot(by * cz - bz * cy, bz * cx - bx * cz, bx * cy - by * cx);
    const height = area / base, s = 1 / Math.sqrt(area);
    return {
      indices: vertices.map(v => offsets.get(v)!),
      re: [(along - base) * s, -along * s, base * s],
      im: [height * s, -height * s, 0]
    };
  });
  const apply = (input: Float64Array, out: Float64Array) => {
    out.fill(0);
    for (const { indices, re, im } of rows) {
      let u = 0, v = 0;
      for (let k = 0; k < 3; k++) {
        const i = indices[k]!;
        u += re[k]! * input[i]! - im[k]! * input[i + 1]!;
        v += im[k]! * input[i]! + re[k]! * input[i + 1]!;
      }
      for (let k = 0; k < 3; k++) {
        const i = indices[k]!;
        out[i] = out[i]! + re[k]! * u + im[k]! * v;
        out[i + 1] = out[i + 1]! + re[k]! * v - im[k]! * u;
      }
    }
    out[pinA] = out[pinA + 1] = out[pinB] = out[pinB + 1] = 0;
  };
  const dot = (a: Float64Array, b: Float64Array) => a.reduce((sum, value, i) => sum + value * b[i]!, 0);
  const product = new Float64Array(x.length);
  apply(x, product);
  const residual = product.map(v => -v);
  const direction = residual.slice();
  let norm = dot(residual, residual);
  const threshold = Math.max(norm * 1e-18, dot(x, x) * 1e-26);
  for (let step = 0; norm > threshold && step < Math.min(512, 2 * x.length); step++) {
    if ((step & 15) === 0) cancel();
    apply(direction, product);
    const alpha = norm / dot(direction, product);
    if (!(alpha > 0) || !Number.isFinite(alpha)) return;
    for (let i = 0; i < x.length; i++) {
      x[i] = x[i]! + alpha * direction[i]!;
      residual[i] = residual[i]! - alpha * product[i]!;
    }
    const next = dot(residual, residual);
    for (let i = 0; i < x.length; i++) direction[i] = residual[i]! + next / norm * direction[i]!;
    norm = next;
  }
  if (!(norm <= threshold) || !x.every(Number.isFinite)) return;
  return new Map(ids.map((id, i) => [id, [x[2 * i]!, x[2 * i + 1]!] as Point]));
}
