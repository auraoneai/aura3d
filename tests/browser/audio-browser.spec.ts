import type {} from "./audio-browser-harness";
import { devices, expect, test, type CDPSession } from "@playwright/test";
import { startExampleDevServer, type ExampleDevServer } from "./example-dev-server";

// Use a Chromium target outside Playwright's managed browser contexts. Playwright
// enables focus emulation in its own CDP session, keeping background tabs visible.
async function attachNativeTab(browser: CDPSession, targetId: string) {
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId });
  let nextId = 0;
  const pending = new Map<number, { resolve(result: unknown): void; reject(error: Error): void }>();
  const errors: string[] = [];
  const receive = (event: { sessionId: string; message: string }) => {
    if (event.sessionId !== sessionId) return;
    const message = JSON.parse(event.message);
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      errors.push(details.exception?.description ?? details.text);
    }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    if (message.error) request.reject(new Error(message.error.message));
    else request.resolve(message.result);
  };
  browser.on("Target.receivedMessageFromTarget", receive);
  async function send<T>(method: string, params: object = {}): Promise<T> {
    const id = ++nextId;
    try {
      const result = new Promise<unknown>((resolve, reject) => pending.set(id, { resolve, reject }));
      const message = JSON.stringify({ id, method, params });
      const [, response] = await Promise.all([browser.send("Target.sendMessageToTarget", { sessionId, message }), result]);
      return response as T;
    } finally {
      pending.delete(id);
    }
  }
  async function evaluate<T>(fn: () => T | Promise<T>): Promise<T> {
    const response = await send<{ result: { value: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>("Runtime.evaluate", {
      expression: `(${fn.toString()})()`, awaitPromise: true, returnByValue: true
    });
    const error = response.exceptionDetails;
    if (error) throw new Error(error.exception?.description ?? error.text);
    return response.result.value;
  }
  return { send, evaluate, errors, detach: () => browser.off("Target.receivedMessageFromTarget", receive) };
}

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
      test("preserves borrowed audio and stream playback across a context swap and backgrounding", async ({ browser }, testInfo) => {
        const devtools = await browser.newBrowserCDPSession();
        const { browserContextId } = await devtools.send("Target.createBrowserContext", { disposeOnDetach: true });
        try {
          const createTab = () => devtools.send("Target.createTarget", { url: "about:blank", browserContextId });
          const { targetId } = await createTab();
          const page = await attachNativeTab(devtools, targetId);
          try {
            await page.send("Runtime.enable");
            if (profile !== "desktop") {
              const { viewport, deviceScaleFactor, userAgent } = devices["Pixel 7"]!;
              await page.send("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor, mobile: true });
              await page.send("Emulation.setTouchEmulationEnabled", { enabled: true });
              await page.send("Emulation.setUserAgentOverride", { userAgent });
            }
            await page.send("Page.navigate", { url: `${server.origin}/tests/browser/parity-audio-harness.html` });
            await expect.poll(() => page.evaluate(() => Boolean(document.querySelector('[data-testid="parity-audio-harness"]')))).toBe(true);
            await page.evaluate(async () => {
              const { AudioSource, AudioSystem } = await import("/packages/audio/src/index.ts");
              const button = document.createElement("button");
              button.id = "unlock-borrowed-audio";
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
            await page.send("Page.bringToFront");
            const point = await page.evaluate(() => {
              const rect = document.getElementById("unlock-borrowed-audio")!.getBoundingClientRect();
              return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
            });
            for (const type of ["mousePressed", "mouseReleased"]) {
              await page.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
            }
            const read = () => page.evaluate(() => Reflect.get(window, "__borrowedAudioProbe")?.sample());
            await expect.poll(async () => (await read())?.rms ?? 0).toBeGreaterThan(0.05);
            const before = await read();
            expect(before).toMatchObject({ original: "running", replacement: "running", track: "live", volume: 0.5, rebound: true });
            const backgroundTab = await createTab();
            await devtools.send("Target.activateTarget", backgroundTab);
            await expect.poll(read).toMatchObject({ visibility: "hidden", original: "running", replacement: "suspended", track: "live" });
            const hidden = await read();
            await page.send("Page.bringToFront");
            await expect.poll(read).toMatchObject({ visibility: "visible", original: "running", replacement: "running", track: "live" });
            await expect.poll(async () => (await read())?.rms ?? 0).toBeGreaterThan(0.05);
            const resumed = await read();
            const disposed = await page.evaluate(() => Reflect.get(window, "__borrowedAudioProbe").dispose());
            expect(disposed).toEqual({ original: "running", replacement: "running", track: "live" });
            expect(page.errors).toEqual([]);
            await testInfo.attach("borrowed-audio-lifecycle", {
              body: JSON.stringify({ before, hidden, resumed, disposed }, null, 2), contentType: "application/json"
            });
          } finally {
            page.detach();
          }
        } finally {
          await devtools.send("Target.disposeBrowserContext", { browserContextId });
          await devtools.detach();
        }
      });
    });
  }
});
