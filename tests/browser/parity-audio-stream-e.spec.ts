import { expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.describe("Stream E native browser audio acceptance", () => {
  let server: ExampleDevServer;
  test.beforeAll(async () => { server = await startExampleDevServer(); });
  test.afterAll(async () => { await server.close(); });
  test.beforeEach(async ({ page }) => {
    await page.goto(`${server.origin}/tests/browser/parity-audio-harness.html`, { waitUntil: "domcontentloaded" });
  });

  test("R187-747 disposing a stream source does not stop the native borrowed track", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { AudioSource } = await import("/packages/audio/src/index.ts");
      const context = new AudioContext();
      const { stream } = context.createMediaStreamDestination();
      const track = stream.getAudioTracks()[0];
      try {
        const source = new AudioSource({ context: context as unknown as ConstructorParameters<typeof AudioSource>[0]["context"] });
        source.setMediaStreamSource(stream);
        const before = track.readyState;
        source.dispose();
        return { before, after: track.readyState };
      } finally {
        track.stop();
        await context.close();
      }
    });
    expect(result).toEqual({ before: "live", after: "live" });
  });

  test("R187-750 listener timeDelta follows the native playback clock", async ({ page }) => {
    const observations = await page.evaluate(async () => {
      const { AudioListener } = await import("/packages/audio/src/index.ts");
      const context = new OfflineAudioContext(2, 24_000, 48_000);
      const listener = new AudioListener({ context: context as unknown as NonNullable<ConstructorParameters<typeof AudioListener>[0]>["context"] });
      const first = context.suspend(0.125);
      const second = context.suspend(0.375);
      const render = context.startRendering();
      const position = { x: 0, y: 0, z: 0 };
      try {
        await first;
        listener.setTransform(position);
        const start = context.currentTime;
        const initial = listener.timeDelta;
        await context.resume();
        await second;
        listener.setTransform(position);
        return { initial, delta: listener.timeDelta, elapsed: context.currentTime - start };
      } finally {
        await context.resume();
        await render;
        listener.dispose();
      }
    });
    expect(observations.initial).toBe(0);
    expect(observations.elapsed).toBeGreaterThan(0);
    expect(observations.delta).toBeCloseTo(observations.elapsed, 12);
  });
});
