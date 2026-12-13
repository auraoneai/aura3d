import { describe, expect, it, vi } from "vitest";
import { snapshotAuraAssetsOption } from "../../../packages/engine/src/agent-api/app/assetsOptionSnapshot";
import { settleModelLoadBatches } from "../../../packages/engine/src/agent-api/compiler/modelLoadBatches";

function deferred() {
  let resolve!: (value: number) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<number>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

describe("scene model load concurrency", () => {
  it.each([0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])("rejects an invalid limit of %s", (modelLoadConcurrency) => {
    expect(() => snapshotAuraAssetsOption({ modelLoadConcurrency })).toThrow(/modelLoadConcurrency.*positive safe integer/);
  });

  it("snapshots the configured limit and leaves the default unbounded", () => {
    const options = { modelLoadConcurrency: 2, maxTextureSize: 1024 };
    const snapshot = snapshotAuraAssetsOption(options);
    options.modelLoadConcurrency = 1;
    expect(snapshot).toEqual({ modelLoadConcurrency: 2, maxTextureSize: 1024 });
    expect(snapshotAuraAssetsOption({})).toEqual({});
  });

  it.each([2, undefined])("caps in-flight loads at %s and retains input order", async (limit) => {
    const jobs = [deferred(), deferred(), deferred()];
    const load = vi.fn((_node: string, index: number) => jobs[index]!.promise);
    const settled = settleModelLoadBatches(["a", "b", "c"], load, limit);
    expect(load).toHaveBeenCalledTimes(limit ?? 3);
    jobs[1]!.resolve(1);
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(limit ?? 3);
    jobs[0]!.resolve(0);
    jobs[2]!.resolve(2);
    expect(await settled).toEqual([0, 1, 2].map((value) => ({ status: "fulfilled", value })));
    expect(load).toHaveBeenLastCalledWith("c", 2);
  });

  it.each(["failure", "abort"])("settles active work and admits no further actors on %s", async (stop) => {
    const abort = new AbortController();
    const first = deferred();
    const second = deferred();
    const load = vi.fn((index: number) => index === 0 ? first.promise : second.promise);
    const settled = settleModelLoadBatches([0, 1, 2], load, 2, abort.signal);
    const completed = vi.fn();
    void settled.then(completed);
    const reason = new Error("model load stopped");
    if (stop === "abort") { abort.abort(reason); first.resolve(0); }
    else first.reject(reason);
    await Promise.resolve();
    expect(completed).not.toHaveBeenCalled();
    second.resolve(1);
    expect(await settled).toEqual([
      stop === "abort" ? { status: "fulfilled", value: 0 } : { status: "rejected", reason },
      { status: "fulfilled", value: 1 }
    ]);
    expect(load).toHaveBeenCalledTimes(2);
  });
});
