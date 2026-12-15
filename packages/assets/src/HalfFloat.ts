const halfScratch = new Float32Array(1);
const halfScratchBits = new Uint32Array(halfScratch.buffer);

/** Convert binary32 to binary16, rounding ties to even. */
export function toHalfFloat(value: number): number {
  halfScratch[0] = value;
  const bits = halfScratchBits[0];
  const sign = (bits >>> 16) & 0x8000;
  const exponent = (bits >>> 23) & 0xff;
  let fraction = bits & 0x7fffff;
  if (exponent === 0xff) return sign | 0x7c00 | (fraction ? 0x200 : 0);
  const halfExponent = exponent - 127 + 15;
  if (halfExponent >= 31) return sign | 0x7c00;
  if (halfExponent < -10) return sign;
  if (halfExponent <= 0) {
    fraction |= 0x800000;
    const shift = 14 - halfExponent;
    const result = fraction >>> shift;
    const remainder = fraction & ((1 << shift) - 1);
    const midpoint = 1 << (shift - 1);
    return sign | (result + Number(remainder > midpoint || (remainder === midpoint && (result & 1) !== 0)));
  }
  const result = (halfExponent << 10) | (fraction >>> 13);
  const remainder = fraction & 0x1fff;
  return sign | (result + Number(remainder > 0x1000 || (remainder === 0x1000 && (result & 1) !== 0)));
}
