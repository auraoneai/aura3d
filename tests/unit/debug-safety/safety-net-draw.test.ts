import { afterEach, describe, expect, it, vi } from "vitest";
import { installSafetyNet } from "../../../packages/debug/src/index";

/** A canvas without preserveDrawingBuffer: its pixels exist only in the task that drew them, and read as opaque black later. */
function page(scene: "lit" | "black", drawsOn: (tick: number) => boolean) {
  let nowMs = 0;
  let buffer: "empty" | "lit" | "black" = "empty";
  class FakeGL {
    constructor(public canvas: unknown) {}
    drawElements(): void { buffer = scene; }
    bindFramebuffer(): void {}
    getExtension(): unknown { return null; }
  }
  const original = FakeGL.prototype.drawElements;
  vi.stubGlobal("WebGL2RenderingContext", FakeGL);
  vi.stubGlobal("HTMLCanvasElement", undefined);
  const canvas = { width: 800, height: 600 };
  const gl = new FakeGL(canvas);
  const navigate = vi.fn();
  const store = new Map<string, string>();
  const net = installSafetyNet({
    safety: { selfHeal: true, panel: false, watch: {
      now: () => nowMs, navigate, currentUrl: () => "https://x.test/g/", isHidden: () => false, log: () => {},
      storage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => void store.set(key, value) },
      readProbe: () => new Uint8ClampedArray(48 * 32 * 4).map((_, i) => (i % 4 === 3 ? 255 : buffer === "lit" ? 90 : 0))
    } },
    canvas: canvas as unknown as HTMLCanvasElement, search: ""
  });
  return {
    net, navigate, restored: () => FakeGL.prototype.drawElements === original,
    /** The game loop reports every display tick; the renderer draws on some of them. */
    async run(ticks: number) {
      for (let tick = 1; tick <= ticks; tick += 1) {
        nowMs += 8;
        buffer = "empty";
        if (drawsOn(tick)) gl.drawElements();
        await Promise.resolve();
        net.sample(tick);
      }
    }
  };
}

describe("installSafetyNet judges only the ticks that drew", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps a healthy game that draws on every second tick of a fast display", async () => {
    const odd = page("lit", (tick) => tick % 2 === 1);
    await odd.run(6000);
    expect(odd.navigate).not.toHaveBeenCalled();
    expect(odd.net.report().observed).toMatchObject({ healthy: true, blackSamples: 0, calls: 3000 });
    odd.net.dispose();
    expect(odd.restored()).toBe(true);
  });

  it("still reloads a game whose drawn frames are black", async () => {
    const broken = page("black", (tick) => tick % 2 === 1);
    await broken.run(6000);
    expect(broken.navigate).toHaveBeenCalledTimes(1);
    expect(broken.navigate.mock.calls[0]![0]).toContain("aa=0");
  });
});
