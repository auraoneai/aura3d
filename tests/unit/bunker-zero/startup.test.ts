import { afterEach, describe, expect, it, vi } from "vitest";
import { waitForBunkerStartup } from "../../../apps/showcase-bunker-zero/src/startup";

function deferredFrame() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("Bunker Zero startup", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("prepares the floor before waiting for a drawn frame", async () => {
    const frame = deferredFrame();
    const milestones: string[] = [];
    const startup = waitForBunkerStartup({
      mount: async () => { milestones.push("mounted"); },
      prepare: async () => { milestones.push("prepared"); },
      present: () => {
        milestones.push("waiting for draw");
        return frame.promise;
      }
    }).then(() => { milestones.push("ready"); });

    await vi.waitFor(() => expect(milestones).toEqual(["mounted", "prepared", "waiting for draw"]));
    frame.resolve();
    await startup;
    expect(milestones.at(-1)).toBe("ready");
  });

  it("reports a missing drawn frame without publishing readiness", async () => {
    vi.useFakeTimers();
    const frame = deferredFrame();
    const publish = vi.fn();
    const ready = waitForBunkerStartup({
      mount: async () => undefined,
      prepare: () => undefined,
      present: () => frame.promise
    }, 100).then(publish);
    const failure = expect(ready).rejects.toThrow("Timed out while waiting for the first drawn frame.");

    await vi.advanceTimersByTimeAsync(100);
    await failure;
    frame.resolve();
    await Promise.resolve();
    expect(publish).not.toHaveBeenCalled();
  });

  it("surfaces a renderer failure instead of preparing a floor without it", async () => {
    const error = new Error("WebGL context creation failed");
    const prepare = vi.fn();
    const present = vi.fn();
    await expect(waitForBunkerStartup({
      mount: async () => { throw error; },
      prepare,
      present
    })).rejects.toBe(error);
    expect(prepare).not.toHaveBeenCalled();
    expect(present).not.toHaveBeenCalled();
  });
});
