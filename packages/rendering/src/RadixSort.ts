/** Reuse one workspace for successive sorts. No references to the input survive a sort. */
export class RadixSortScratch<T> {
  readonly counts = new Uint32Array(256);
  readonly values: T[] = [];
  keys = new Uint32Array(0);
  nextKeys = new Uint32Array(0);
  busy = false;
}

/** Stable in-place LSD sort. The key is evaluated once per element before the array is modified. */
export function radixSort<T>(
  values: T[],
  key: (value: T) => number,
  direction: "ascending" | "descending" = "ascending",
  scratch = new RadixSortScratch<T>()
): T[] {
  if (direction !== "ascending" && direction !== "descending") throw new RangeError("Invalid radix sort direction");
  if (scratch.busy || values === scratch.values) throw new Error("Radix sort workspace is in use");
  const length = values.length;
  if (scratch.keys.length < length) {
    scratch.keys = new Uint32Array(length);
    scratch.nextKeys = new Uint32Array(length);
  }
  const { counts } = scratch;
  const mask = direction === "descending" ? -1 : 0;
  scratch.busy = true;
  try {
    let source = values, output = scratch.values;
    let keys = scratch.keys, nextKeys = scratch.nextKeys;
    for (let i = 0; i < length; i++) {
      const k = key(values[i]!);
      if (!Number.isInteger(k) || k < 0 || k > 0xffffffff) throw new RangeError("Radix sort keys must be uint32");
      keys[i] = k ^ mask;
    }
    for (let shift = 0; shift < 32; shift += 8) {
      counts.fill(0);
      for (let i = 0; i < length; i++) counts[(keys[i]! >>> shift) & 255]!++;
      let start = 0;
      for (let bucket = 0; bucket < 256; bucket++) {
        const count = counts[bucket]!;
        counts[bucket] = start;
        start += count;
      }
      for (let i = 0; i < length; i++) {
        const k = keys[i]!;
        const position = counts[(k >>> shift) & 255]!++;
        output[position] = source[i]!;
        nextKeys[position] = k;
      }
      [source, output] = [output, source];
      [keys, nextKeys] = [nextKeys, keys];
    }
    return values;
  } finally {
    scratch.values.length = 0;
    scratch.busy = false;
  }
}
