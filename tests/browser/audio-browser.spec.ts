import type {} from "./audio-browser-harness";
import { devices, expect, test } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

test.describe("audio browser runtime", () => {
  let server: ExampleDevServer;

  test.beforeAll(async () => {
    server = await startExampleDevServer();
  });

  test.afterAll(async () => {
    await server.close();
  });

  test("unlocks a real browser context and plays a short AudioSource", async ({ page }) => {
    await page.goto(`${server.origin}/tests/browser/audio-browser-harness.html`, { waitUntil: "domcontentloaded" });
    await page.locator("#audio-start").click();
    await page.waitForFunction(
      () => window.__AURA3D_AUDIO_BROWSER_TEST__?.status === "ready" || window.__AURA3D_AUDIO_BROWSER_TEST__?.status === "error",
      undefined,
      { timeout: 10_000 }
    );

    const result = await page.evaluate(() => window.__AURA3D_AUDIO_BROWSER_TEST__);

    expect(result?.status, result?.error).toBe("ready");
    expect(result?.contextState).toBe("running");
    expect(result?.clipDuration).toBeGreaterThan(0);
    expect(result?.sourceStateAfterPlay).toBe("playing");
    expect(result?.sourceStateAfterPause).toBe("paused");
    expect(result?.sourceStateAfterResume).toBe("playing");
    expect(result?.sourceStateAfterStop).toBe("stopped");
    expect(result?.repeatedMounts).toBe(10);
  });

  test("I1: positional emitter, mixer ducking, and footstep hooks run on the real graph", async ({ page }) => {
    await page.goto(`${server.origin}/tests/browser/audio-browser-harness.html`, { waitUntil: "domcontentloaded" });
    await page.locator("#audio-start").click();
    await page.waitForFunction(
      () => window.__AURA3D_AUDIO_BROWSER_TEST__?.status === "ready" || window.__AURA3D_AUDIO_BROWSER_TEST__?.status === "error",
      undefined,
      { timeout: 10_000 }
    );

    const result = await page.evaluate(() => window.__AURA3D_AUDIO_BROWSER_TEST__);

    expect(result?.status, result?.error).toBe("ready");
    expect(result?.positionalConnected).toBe(true);
    expect(result?.positionalAttenuation).toBeCloseTo(1 / 3, 5);
    expect(result?.positionalDopplerAboveOne).toBe(true);
    expect(result?.positionalOcclusion).toBe(0.5);
    expect(result?.mixerDuckedMusic).toBeCloseTo(0.8 * 0.35, 5);
    expect(result?.mixerRestoredMusic).toBeCloseTo(0.8, 5);
    expect(result?.footstepFirst).toBe("step-grass-a");
    expect(result?.footstepFallback).toBe("step-default");
  });

  for (const profile of ["desktop", "mobile Chromium emulation"] as const) {
    test.describe(profile, () => {
      if (profile !== "desktop") {
        const { viewport, screen, deviceScaleFactor, isMobile, hasTouch, userAgent } = devices["Pixel 7"]!;
        test.use({ viewport, screen, deviceScaleFactor, isMobile, hasTouch, userAgent });
      }

      test("preserves borrowed audio and stream playback across a context swap and backgrounding", async ({ page, context, browserName }, testInfo) => {
        await page.goto(`${server.origin}/tests/browser/parity-audio-harness.html`, { waitUntil: "domcontentloaded" });
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.evaluate(async () => {
          const { AudioSource, AudioSystem } = await import("/packages/audio/src/index.ts");
          const button = document.createElement("button");
          button.textContent = "Unlock borrowed audio";
          document.body.append(button);
          button.addEventListener("click", async () => {
            const original = new AudioContext();
            const replacement = new AudioContext();
            const system = new AudioSystem({ context: original, audioSessionType: false, airplayKeepalive: false });
            try {
              await Promise.all([system.unlock(), replacement.resume()]);
              const initialBus = system.mixer.createBus("stream");
              initialBus.setVolume(0.5);
              const streamOutput = original.createMediaStreamDestination();
              const oscillator = original.createOscillator();
              oscillator.connect(streamOutput);
              oscillator.start();
              system.contextManager.setContext(replacement);
              const bus = system.mixer.getBus("stream");
              const source = new AudioSource({ context: replacement, destination: bus.input });
              source.setMediaStreamSource(streamOutput.stream);
              const analyser = replacement.createAnalyser();
              bus.output.connect(analyser);
              const buffer = new Float32Array(analyser.fftSize);
              const track = streamOutput.stream.getAudioTracks()[0]!;
              Reflect.set(window, "__borrowedAudioProbe", {
                sample() {
                  analyser.getFloatTimeDomainData(buffer);
                  let squared = 0;
                  for (const value of buffer) squared += value * value;
                  return {
                    rms: Math.sqrt(squared / buffer.length), visibility: document.visibilityState,
                    original: original.state, replacement: replacement.state, track: track.readyState,
                    volume: bus.volume, rebound: bus.input.context === replacement && bus !== initialBus
                  };
                },
                async dispose() {
                  source.dispose();
                  await system.dispose();
                  const result = { original: original.state, replacement: replacement.state, track: track.readyState };
                  oscillator.stop();
                  track.stop();
                  await Promise.all([original.close(), replacement.close()]);
                  return result;
                }
              });
            } catch (error) {
              await system.dispose();
              await Promise.all([original.close(), replacement.close()]);
              throw error;
            }
          }, { once: true });
        });
        await page.getByRole("button", { name: "Unlock borrowed audio" }).click();
        const read = () => page.evaluate(() => Reflect.get(window, "__borrowedAudioProbe")?.sample());
        await expect.poll(async () => (await read())?.rms ?? 0).toBeGreaterThan(0.05);
        const before = await read();
        expect(before).toMatchObject({ original: "running", replacement: "running", track: "live", volume: 0.5, rebound: true });
        const backgroundTab = await context.newPage();
        try {
          await backgroundTab.goto(`${server.origin}/tests/browser/parity-audio-harness.html`, { waitUntil: "domcontentloaded" });
          if (browserName === "chromium") {
            // Playwright emulates focus on every page, which masks native tab visibility.
            for (const tab of [page, backgroundTab]) {
              const session = await context.newCDPSession(tab);
              await session.send("Emulation.setFocusEmulationEnabled", { enabled: false });
              await session.detach();
            }
          }
          await backgroundTab.bringToFront();
          await expect.poll(read).toMatchObject({ visibility: "hidden", original: "running", replacement: "suspended", track: "live" });
          const hidden = await read();
          await page.bringToFront();
          await expect.poll(read).toMatchObject({ visibility: "visible", original: "running", replacement: "running", track: "live" });
          await expect.poll(async () => (await read())?.rms ?? 0).toBeGreaterThan(0.05);
          const resumed = await read();
          const disposed = await page.evaluate(() => Reflect.get(window, "__borrowedAudioProbe").dispose());
          expect(disposed).toEqual({ original: "running", replacement: "running", track: "live" });
          expect(errors).toEqual([]);
          await testInfo.attach("borrowed-audio-lifecycle", {
            body: JSON.stringify({ before, hidden, resumed, disposed }, null, 2), contentType: "application/json"
          });
        } finally {
          await backgroundTab.close();
        }
      });
    });
  }
});
