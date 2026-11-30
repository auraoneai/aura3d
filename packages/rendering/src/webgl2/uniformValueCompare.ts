/**
 * Last-value comparison for float uniform uploads.
 *
 * `uploadUniforms` keeps a float32 snapshot of the last array uploaded per uniform and skips the GL call when the new
 * value is element-wise equal after the float32 conversion WebGL applies on upload. These loops used to sit inline in
 * the per-uniform callback of `uploadUniforms`, a large function that handles numbers, textures, integer and float
 * arrays in one body. Chrome's sampling heap profile charged that callback about 7 KB per draw of a lit, shadowed
 * material (it compares a 384-float light block and a 128-float shadow kernel among others); with the loops in small
 * functions of their own, one per element kind, the profile charges it nothing. The likely reason is that the inline
 * loops kept their element values as heap numbers. The comparison itself is unchanged.
 */

/** True when `last` equals `data` converted to float32, element by element. `data` is a `Float32Array`. */
function sameAsFloat32Array(last: Float32Array, data: Float32Array, length: number): boolean {
  for (let i = 0; i < length; i += 1) {
    if (last[i] !== Math.fround(data[i]!)) return false;
  }
  return true;
}

/** True when `last` equals `data` converted to float32, element by element. `data` is a plain array or another view. */
function sameAsNumberList(last: Float32Array, data: ArrayLike<number>, length: number): boolean {
  for (let i = 0; i < length; i += 1) {
    // WebGL converts JS number arrays to float32 on upload, just like the snapshot.
    if (last[i] !== Math.fround(data[i]!)) return false;
  }
  return true;
}

/**
 * Whether the float32 snapshot `last` already holds `data` (`length` elements): the previous upload still stands.
 * A NaN element never compares equal, so a value holding NaN is uploaded every time, as before.
 */
export function floatUniformUnchanged(last: Float32Array, data: ArrayLike<number>, length: number): boolean {
  return data instanceof Float32Array ? sameAsFloat32Array(last, data, length) : sameAsNumberList(last, data, length);
}

function copyFloat32Array(last: Float32Array, data: Float32Array, length: number): void {
  for (let i = 0; i < length; i += 1) last[i] = data[i]!;
}

function copyNumberList(last: Float32Array, data: ArrayLike<number>, length: number): void {
  for (let i = 0; i < length; i += 1) last[i] = data[i]!;
}

/** Store `data` (`length` elements) into the float32 snapshot `last`. */
export function storeFloatUniform(last: Float32Array, data: ArrayLike<number>, length: number): void {
  if (data instanceof Float32Array) copyFloat32Array(last, data, length);
  else copyNumberList(last, data, length);
}
