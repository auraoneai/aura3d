import { expect, it, vi } from "vitest";
import { InstancePool, warmEmptyPools, warmPoolCapacity } from "../../../apps/showcase-roadster-rush/src/render/instancePool";

function makePool() {
  const handle = { setInstances: vi.fn(), setVisible: vi.fn() };
  const pool = new InstancePool(handle as unknown as ConstructorParameters<typeof InstancePool>[0], 4);
  return { pool, handle };
}

it("draws only one parked vehicle while warming and leaves live traffic alone", async () => {
  const parked = makePool();
  const active = makePool();
  parked.pool.commit();
  active.pool.add(1, 0, -6);
  active.pool.commit();
  await warmEmptyPools([parked.pool, active.pool], async () => {
    expect(parked.pool.count).toBe(1);
    expect(parked.handle.setVisible).toHaveBeenLastCalledWith(true);
    expect(parked.handle.setInstances.mock.calls[0]![0]).toHaveLength(1);
  });
  expect(parked.pool.count).toBe(0);
  expect(parked.handle.setVisible).toHaveBeenLastCalledWith(false);
  expect(active.pool.count).toBe(1);
  expect(active.handle.setInstances).toHaveBeenCalledOnce();
  expect(active.handle.setVisible).not.toHaveBeenCalled();
});

it("submits colours only while a tint is set, one per drawn instance", () => {
  const { pool, handle } = makePool();
  pool.add(0, 1, -3); pool.add(0, 1, -90);
  pool.commit();
  expect(handle.setInstances.mock.lastCall).toHaveLength(1);
  pool.tint = (y, z) => `${y}|${z}`;
  pool.commit();
  expect(handle.setInstances.mock.lastCall![1]).toEqual(["1|-3", "1|-90"]);
  pool.tint = undefined;
  pool.commit();
  expect(handle.setInstances.mock.lastCall).toHaveLength(1);
});

it("releases every staged slot if a shader fails to compile", async () => {
  const pools = [makePool(), makePool()];
  await expect(warmEmptyPools(pools.map(p => p.pool), async () => { throw new Error("compile failed"); })).rejects.toThrow("compile failed");
  for (const { pool, handle } of pools) {
    expect(pool.count).toBe(0);
    expect(handle.setVisible).toHaveBeenLastCalledWith(false);
  }
});

it.each([false, true])("uploads the traffic peak once and restores the exact start grid (draw failure %s)", async fail => {
  const active = makePool();
  const empty = makePool();
  active.pool.add(2, 1, -4);
  active.pool.commit();
  empty.pool.commit();
  const warm = warmPoolCapacity([active.pool, empty.pool], async () => {
    for (const { pool, handle } of [active, empty]) {
      expect(handle.setInstances.mock.lastCall![0]).toHaveLength(pool.capacity);
    }
    if (fail) throw new Error("upload failed");
  });
  if (fail) await expect(warm).rejects.toThrow("upload failed");
  else await warm;
  expect(active.pool.count).toBe(1);
  expect(active.handle.setInstances.mock.lastCall![0]).toEqual([expect.objectContaining({ position: [2, 1, -4] })]);
  expect(empty.pool.count).toBe(0);
  expect(empty.handle.setVisible).toHaveBeenLastCalledWith(false);
});
