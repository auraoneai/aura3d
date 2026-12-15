// Round a binary32 value to nearest-even binary16, including signed zero,
// infinities and NaNs. Input is rounded to float32 by its typed source first.
const floatScratch = new DataView(new ArrayBuffer(4));
export function floatToHalf(value: number): number {
  floatScratch.setFloat32(0, value, true);
  const n = floatScratch.getUint32(0, true);
  const sign = (n >>> 16) & 0x8000;
  const exp = (n >>> 23) & 0xff;
  const mantissa = n & 0x7fffff;
  if (exp === 255) return sign | 0x7c00 | (mantissa ? 0x0200 : 0);
  const halfExp = exp - 127 + 15;
  if (halfExp >= 31) return sign | 0x7c00;
  if (halfExp < -10) return sign;
  if (halfExp <= 0) {
    const significand = mantissa | 0x800000;
    const shift = 14 - halfExp;
    let rounded = significand >>> shift;
    const remainder = significand & ((1 << shift) - 1);
    const halfway = 1 << (shift - 1);
    if (remainder > halfway || (remainder === halfway && (rounded & 1))) rounded++;
    return sign | rounded;
  }
  let rounded = (halfExp << 10) | (mantissa >>> 13);
  const remainder = mantissa & 0x1fff;
  if (remainder > 0x1000 || (remainder === 0x1000 && (rounded & 1))) rounded++;
  return sign | rounded;
}
