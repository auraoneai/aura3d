/**
 * The shared KTX2 pool rejects work beyond its job/byte bound by design. Its
 * registry caller must queue extra textures instead, so a route with many
 * compressed models mounts rather than failing with "queue is full".
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { admitKTX2TranscodeJobs, createKTX2TranscodeWorkerPool } from "../../../packages/assets/src/KTX2TranscodeWorker";

type Message = { type: string; id: number; buffer?: ArrayBuffer };
class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  readonly sent: Message[] = [];
  terminated = false;
  constructor(readonly url: string) { FakeWorker.instances.push(this); }
  postMessage(message: Message): void {
    this.sent.push(message);
    if (message.type === "init") queueMicrotask(() => this.receive({ type: "ready", id: 0 }));
  }
  receive(data: object): void { this.onmessage?.({ data } as MessageEvent); }
  terminate(): void { this.terminated = true; }
}

function stubWorker(): void {
  vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(
    url.endsWith(".wasm")
      ? new Response(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]), { headers: { "content-type": "application/wasm" } })
      : new Response("var BASIS = function() {};", { headers: { "content-type": "text/javascript" } })
  )));
  vi.stubGlobal("Worker", FakeWorker);
  FakeWorker.instances = [];
}

const resultFor = (tag: number) => ({ width: 1, height: 1, isUASTC: true, hasAlpha: true, levels: [{ width: 1, height: 1, data: new Uint8Array([tag, 0, 0, 255]) }] });
const transcodes = (worker: FakeWorker) => worker.sent.filter((message) => message.type === "transcode");

afterEach(() => vi.unstubAllGlobals());

describe("KTX2 transcode admission", () => {
  it("queues more registry textures than the pool's maxJobs and resolves all of them in order", async () => {
    const { createAssetDecoderRegistry } = await import("../../../packages/assets/src/AssetDecoderRegistry");
    stubWorker();
    const registry = createAssetDecoderRegistry({ basePath: "/aura-decoders/", capabilities: { astc: false, bptc: false, etc2: false, s3tc: false, s3tcSrgb: false }, maxTextureSize: 64, workerCount: 1 });
    const decoder = (await registry.require(["ktx2"])).imageDecoder!;
    const bytes = new Uint8Array(readFileSync("tests/assets/native-fixtures/ktx2-red-4x4.ktx2"));
    const count = 40; // pool default maxJobs is 32
    const settled: number[] = [];
    const pending = Array.from({ length: count }, (_, index) =>
      Promise.resolve(decoder({ mimeType: "image/ktx2", data: bytes.buffer.slice(0) } as never, index, {} as never)).then((decoded) => { settled.push(index); return decoded; }));
    const outcomes = Promise.allSettled(pending);
    await vi.waitFor(() => expect(transcodes(FakeWorker.instances[0]!).length).toBeGreaterThan(0));
    const worker = FakeWorker.instances[0]!;
    for (let answered = 0; answered < count; answered += 1) {
      await vi.waitFor(() => expect(transcodes(worker).length).toBeGreaterThan(answered));
      worker.receive({ type: "transcode", id: transcodes(worker)[answered]!.id, result: resultFor(answered) });
    }
    const results = await outcomes;
    const failures = results.filter((outcome) => outcome.status === "rejected").map((outcome) => String((outcome as PromiseRejectedResult).reason));
    expect(failures).toEqual([]);
    expect(settled).toEqual(Array.from({ length: count }, (_, index) => index));
    expect(transcodes(worker)).toHaveLength(count);
    registry.dispose();
  });

  it("keeps submissions under a small pool's bound and drains them FIFO", async () => {
    stubWorker();
    const pool = admitKTX2TranscodeJobs(createKTX2TranscodeWorkerPool("/aura-decoders/basis/", 1, { maxJobs: 2, maxPendingBytes: 8 }), { maxInFlight: 2, maxInFlightBytes: 8 });
    const order: number[] = [];
    const pending = [0, 1, 2, 3, 4].map((tag) => pool.transcode({ bytes: new Uint8Array([tag, 1, 2]), transcoderFormat: 13 }).then(() => order.push(tag)));
    await vi.waitFor(() => expect(transcodes(FakeWorker.instances[0]!).length).toBe(1));
    const worker = FakeWorker.instances[0]!;
    for (let answered = 0; answered < 5; answered += 1) {
      await vi.waitFor(() => expect(transcodes(worker).length).toBe(answered + 1));
      const message = transcodes(worker)[answered]!;
      expect(new Uint8Array(message.buffer!)[0]).toBe(answered);
      worker.receive({ type: "transcode", id: message.id, result: resultFor(answered) });
    }
    await Promise.all(pending);
    expect(order).toEqual([0, 1, 2, 3, 4]);
    pool.dispose();
  });

  it("removes an aborted waiter with AbortError and gives its slot to the next request", async () => {
    stubWorker();
    const pool = admitKTX2TranscodeJobs(createKTX2TranscodeWorkerPool("/aura-decoders/basis/", 1, { maxJobs: 2 }), { maxInFlight: 1 });
    const first = pool.transcode({ bytes: new Uint8Array([1]), transcoderFormat: 13 });
    const controller = new AbortController();
    const aborted = pool.transcode({ bytes: new Uint8Array([2]), transcoderFormat: 13, signal: controller.signal });
    const third = pool.transcode({ bytes: new Uint8Array([3]), transcoderFormat: 13 });
    await vi.waitFor(() => expect(transcodes(FakeWorker.instances[0]!).length).toBe(1));
    controller.abort();
    await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    const worker = FakeWorker.instances[0]!;
    worker.receive({ type: "transcode", id: transcodes(worker)[0]!.id, result: resultFor(1) });
    await expect(first).resolves.toEqual(resultFor(1));
    await vi.waitFor(() => expect(transcodes(worker).length).toBe(2));
    const next = transcodes(worker)[1]!;
    expect(new Uint8Array(next.buffer!)[0]).toBe(3);
    worker.receive({ type: "transcode", id: next.id, result: resultFor(3) });
    await expect(third).resolves.toEqual(resultFor(3));
    pool.dispose();
  });

  it("rejects queued waiters when the admitted pool is disposed", async () => {
    stubWorker();
    const pool = admitKTX2TranscodeJobs(createKTX2TranscodeWorkerPool("/aura-decoders/basis/", 1), { maxInFlight: 1 });
    const first = pool.transcode({ bytes: new Uint8Array([1]), transcoderFormat: 13 }).catch((error: Error) => error);
    const queued = pool.transcode({ bytes: new Uint8Array([2]), transcoderFormat: 13 });
    pool.dispose();
    await expect(queued).rejects.toThrow(/disposed/);
    expect(await first).toBeInstanceOf(Error);
  });
});
