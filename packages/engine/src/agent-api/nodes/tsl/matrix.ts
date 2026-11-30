/**
 * r187 parity (s12) — CPU arithmetic for TSL matrix values (constant folding and `tsl.evaluate`). Matrices are flat
 * arrays in column-major order, the order GLSL and WGSL constructors take: element (column c, row r) of an n x n
 * matrix is at index `c * n + r`.
 */

/** Matrix product `a * b` of two n x n matrices. */
export function matrixMultiply(a: readonly number[], b: readonly number[], n: number): number[] {
  const out = new Array<number>(n * n).fill(0);
  for (let c = 0; c < n; c += 1) {
    for (let r = 0; r < n; r += 1) {
      let sum = 0;
      for (let k = 0; k < n; k += 1) sum += a[k * n + r]! * b[c * n + k]!;
      out[c * n + r] = sum;
    }
  }
  return out;
}

/** `m * v`: the matrix applied to a column vector. */
export function matrixTimesVector(m: readonly number[], v: readonly number[], n: number): number[] {
  const out = new Array<number>(n).fill(0);
  for (let r = 0; r < n; r += 1) {
    let sum = 0;
    for (let c = 0; c < n; c += 1) sum += m[c * n + r]! * v[c]!;
    out[r] = sum;
  }
  return out;
}

/** `v * m`: a row vector times the matrix, which equals `transpose(m) * v`. */
export function vectorTimesMatrix(v: readonly number[], m: readonly number[], n: number): number[] {
  const out = new Array<number>(n).fill(0);
  for (let c = 0; c < n; c += 1) {
    let sum = 0;
    for (let r = 0; r < n; r += 1) sum += v[r]! * m[c * n + r]!;
    out[c] = sum;
  }
  return out;
}

export function matrixTranspose(m: readonly number[], n: number): number[] {
  const out = new Array<number>(n * n).fill(0);
  for (let c = 0; c < n; c += 1) for (let r = 0; r < n; r += 1) out[r * n + c] = m[c * n + r]!;
  return out;
}

/** The matrix without column `skipColumn` and row `skipRow`. */
function minor(m: readonly number[], n: number, skipColumn: number, skipRow: number): number[] {
  const out: number[] = [];
  for (let c = 0; c < n; c += 1) {
    if (c === skipColumn) continue;
    for (let r = 0; r < n; r += 1) if (r !== skipRow) out.push(m[c * n + r]!);
  }
  return out;
}

/** Determinant by cofactor expansion along the first column (n is 2, 3 or 4). */
export function matrixDeterminant(m: readonly number[], n: number): number {
  if (n === 1) return m[0]!;
  if (n === 2) return m[0]! * m[3]! - m[2]! * m[1]!;
  let sum = 0;
  for (let r = 0; r < n; r += 1) sum += (r % 2 === 0 ? 1 : -1) * m[r]! * matrixDeterminant(minor(m, n, 0, r), n - 1);
  return sum;
}

/** Inverse as the adjugate over the determinant: element (c, r) is the cofactor of element (r, c), divided by det. */
export function matrixInverse(m: readonly number[], n: number): number[] {
  const det = matrixDeterminant(m, n);
  const out = new Array<number>(n * n).fill(0);
  for (let c = 0; c < n; c += 1) {
    for (let r = 0; r < n; r += 1) {
      const cofactor = ((c + r) % 2 === 0 ? 1 : -1) * matrixDeterminant(minor(m, n, r, c), n - 1);
      out[c * n + r] = cofactor / det;
    }
  }
  return out;
}

/** The upper-left 3 x 3 of a 4 x 4 matrix. */
export function matrixUpperLeft3(m: readonly number[]): number[] {
  return [m[0]!, m[1]!, m[2]!, m[4]!, m[5]!, m[6]!, m[8]!, m[9]!, m[10]!];
}
