import { expect, it } from "vitest";
import { WorkerPool, type WorkerPoolWorker } from "../../../packages/addons/src/utils/WorkerPool";

class ScheduledWorker extends EventTarget implements WorkerPoolWorker {
  terminated = 0;

  postMessage(message: { type: string; id: number; payload?: number }): void {
    if (message.type !== "task") return;
    queueMicrotask(() => {
      this.dispatchEvent(new MessageEvent("message", {
        data: { type: "result", id: message.id, value: message.payload }
      }));
    });
  }

  terminate(): void { this.terminated++; }
}

it("R187-407: eight jobs settle once across two slots even when an active job is aborted", async () => {
  const workers: ScheduledWorker[] = [];
  const pool = new WorkerPool<number, number>({
    size: 2,
    maxQueue: 6,
    createWorker: () => {
      const worker = new ScheduledWorker();
      workers.push(worker);
      return worker;
    }
  });
  try {
    const controller = new AbortController();
    const delivered: number[] = [];
    const jobs = Array.from({ length: 8 }, (_, i) => pool.run(i, i === 0 ? { signal: controller.signal } : {})
      .then((result) => { delivered.push(result); return result; }));
    const settlement = Promise.allSettled(jobs);
    expect([pool.workerCount, pool.activeCount, pool.pendingCount]).toEqual([2, 2, 6]);
    controller.abort();
    expect(await settlement).toEqual([
      { status: "rejected", reason: expect.objectContaining({ name: "AbortError" }) },
      ...Array.from({ length: 7 }, (_, i) => ({ status: "fulfilled", value: i + 1 }))
    ]);
    expect(delivered.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect([pool.activeCount, pool.pendingCount]).toEqual([0, 0]);
  } finally {
    pool.dispose();
  }
  expect(pool.workerCount).toBe(0);
  expect(workers.map((worker) => worker.terminated)).toEqual([1, 1, 1]);
});
