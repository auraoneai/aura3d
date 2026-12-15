// invariant: Starting the draw loop before inactive floors are hidden exposes the unprepared scene on the first frame.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { waitForBunkerStartup, type BunkerStartupState } from "../../../apps/showcase-bunker-zero/src/startup";

function deferredFrame() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("Bunker Zero startup", () => {
  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as { __bzStartup?: BunkerStartupState }).__bzStartup;
  });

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

  it("publishes __bzStartup across every phase and records errors on failure", async () => {
    const host: { __bzStartup?: BunkerStartupState } = {};
    const seen: string[] = [];
    const frame = deferredFrame();

    const ok = waitForBunkerStartup({
      target: host,
      mount: async () => { seen.push(host.__bzStartup?.phase ?? "missing"); },
      prepare: () => { seen.push(host.__bzStartup?.phase ?? "missing"); },
      present: () => {
        seen.push(host.__bzStartup?.phase ?? "missing");
        return frame.promise;
      }
    });

    await vi.waitFor(() => expect(host.__bzStartup?.phase).toBe("present"));
    frame.resolve();
    await ok;
    expect(seen).toEqual(["mount", "prepare", "present"]);
    expect(host.__bzStartup).toMatchObject({ phase: "ready", phaseLabel: "ready", error: null });

    const failedHost: { __bzStartup?: BunkerStartupState } = {};
    await expect(waitForBunkerStartup({
      target: failedHost,
      mount: async () => undefined,
      prepare: () => { throw new Error("shader compile failed"); },
      present: async () => undefined
    })).rejects.toThrow("shader compile failed");
    expect(failedHost.__bzStartup).toMatchObject({
      phase: "error",
      phaseLabel: "preparing the boot floor",
      error: "shader compile failed"
    });
  });

  it("reports a missing drawn frame without publishing readiness", async () => {
    vi.useFakeTimers();
    const frame = deferredFrame();
    const publish = vi.fn();
    const host: { __bzStartup?: BunkerStartupState } = {};
    const ready = waitForBunkerStartup({
      target: host,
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
    expect(host.__bzStartup).toMatchObject({
      phase: "error",
      phaseLabel: "waiting for the first drawn frame",
      error: "Timed out while waiting for the first drawn frame."
    });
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

  it("defers the continuous draw loop until prepareBootFloor has hidden inactive floors", () => {
    const main = readFileSync("apps/showcase-bunker-zero/src/main.ts", "utf8");
    const createGameIdx = main.indexOf("const mg = createGame({");
    const startupIdx = main.indexOf("void waitForBunkerStartup({");
    expect(createGameIdx).toBeGreaterThan(-1);
    expect(startupIdx).toBeGreaterThan(createGameIdx);
    const beforeStartup = main.slice(createGameIdx, startupIdx);
    expect(beforeStartup).toContain("autoStart: false");
    expect(beforeStartup).not.toContain("mg.start()");
    const startupBlock = main.slice(startupIdx);
    expect(startupBlock.indexOf("mg.start()")).toBeGreaterThan(startupBlock.indexOf("present:"));
    expect(startupBlock.indexOf("mg.start()")).toBeLessThan(startupBlock.indexOf("mg.ready()"));
  });

  it("logs structured startup diagnostics instead of swallowing page.evaluate errors into null", () => {
    const spec = readFileSync("tests/browser/audit-fix/bunker-zero.spec.ts", "utf8");
    expect(spec).toContain("bzStartup: liveWindow.__bzStartup ?? null");
    expect(spec).toContain("evaluateError:");
    expect(spec).not.toContain(".catch(() => null)");
  });
});
