import { expect, it, vi } from "vitest";
import { radixSort, RadixSortScratch } from "../../../packages/rendering/src/vfx/ParticleSort";

it("R187-401 stably sorts 65,536 duplicate and boundary uint32 keys in both directions", () => {
  let state = 0xac45db24;
  const palette = [0, 1, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff];
  for (let i = 0; i < 256; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    palette.push(state);
  }
  const values = Array.from({ length: 65536 }, (_, id) => ({
    id, key: palette[(Math.imul(id, 8388593) >>> 0) % palette.length]!
  }));
  const key = vi.fn((value: typeof values[number]) => value.key);
  const scratch = new RadixSortScratch();
  let allocation: ArrayBufferLike | undefined;
  for (const direction of ["ascending", "descending"] as const) {
    const order = radixSort(values, key, direction, scratch);
    const sign = direction === "ascending" ? 1 : -1;
    expect([...order]).toEqual([...values].sort((a, b) => sign * (a.key - b.key)).map(value => value.id));
    if (allocation) expect(order.buffer).toBe(allocation);
    allocation = order.buffer;
  }
  expect(key).toHaveBeenCalledTimes(values.length * 2);
  expect(() => radixSort([0x100000000], value => value)).toThrow(RangeError);
});
