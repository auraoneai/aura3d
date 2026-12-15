import { expect, it, vi } from "vitest";
import { InstancePool, warmEmptyPools } from "../../../apps/showcase-roadster-rush/src/render/instancePool";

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

it("releases every staged slot if a shader fails to compile", async () => {
  const pools = [makePool(), makePool()];
  await expect(warmEmptyPools(pools.map(p => p.pool), async () => { throw new Error("compile failed"); })).rejects.toThrow("compile failed");
  for (const { pool, handle } of pools) {
    expect(pool.count).toBe(0);
    expect(handle.setVisible).toHaveBeenLastCalledWith(false);
  }
});
