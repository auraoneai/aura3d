/** Single fixed-Huffman DEFLATE block inside a zlib stream (RFC 1950/1951).
 * Keep the synchronous browser exporter bounded: one candidate per hash,
 * 32 KiB history in the input itself and no output larger than the raw block.
 * OpenEXR stores the original unpredicted bytes when compression loses. */
const lengths = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
function reverse(value: number, bits: number): number {
  let code = 0;
  while (bits--) { code = (code << 1) | (value & 1); value >>>= 1; }
  return code;
}
const codes = Array.from({ length: 286 }, (_, symbol) => {
  const bits = symbol < 144 ? 8 : symbol < 256 ? 9 : symbol < 280 ? 7 : 8;
  const value = symbol < 144 ? 48 + symbol : symbol < 256 ? 400 + symbol - 144
    : symbol < 280 ? symbol - 256 : 192 + symbol - 280;
  return { value: reverse(value, bits), bits };
});

export function compressEXRZip(input: Uint8Array): Uint8Array | undefined {
  if (input.length < 9) return;
  const output = new Uint8Array(input.length);
  output.set([0x78, 0x01]);
  let pending = 0, bits = 0, position = 2;
  function write(value: number, count: number): void {
    pending |= value << bits;
    bits += count;
    while (bits >= 8) {
      output[position++] = pending & 255;
      pending >>>= 8;
      bits -= 8;
    }
  }
  function symbol(index: number): void {
    const code = codes[index]!;
    write(code.value, code.bits);
  }
  write(3, 3); // final block, fixed Huffman
  const history = new Int32Array(Math.min(input.length, 8192));
  for (let i = 0; i < input.length;) {
    if (position + 5 >= output.length) return;
    let length = 0, distance = 0;
    if (i + 2 < input.length) {
      const key = ((input[i]! * 251 + input[i + 1]!) * 251 + input[i + 2]!) % history.length;
      const candidate = history[key]! - 1;
      history[key] = i + 1;
      distance = i - candidate;
      if (candidate >= 0 && distance <= 32768) {
        const limit = Math.min(258, input.length - i);
        while (length < limit && input[candidate + length] === input[i + length]) length++;
      }
    }
    if (length < 3) { symbol(input[i++]!); continue; }
    let index = 0;
    while (index < 28 && length >= lengths[index + 1]!) index++;
    symbol(257 + index);
    if (index >= 8 && index < 28) write(length - lengths[index]!, (index >> 2) - 1);

    const offset = distance - 1;
    const extra = Math.max(0, 30 - Math.clz32(offset));
    const distanceCode = (extra << 1) + (offset >>> extra);
    write(reverse(distanceCode, 5), 5);
    write(offset & ((1 << extra) - 1), extra);
    i += length;
  }
  symbol(256);
  if (bits) write(0, 8 - bits);
  if (position + 4 >= output.length) return;
  let a = 1, b = 0;
  for (const byte of input) { a = (a + byte) % 65521; b = (b + a) % 65521; }
  new DataView(output.buffer).setUint32(position, (b << 16) | a);
  return output.subarray(0, position + 4);
}
