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

  test("R187-749 transfers managed routes and listeners while preserving borrowed playback", async ({ page }) => {
    await page.locator("body").click();
    const result = await page.evaluate(async () => {
      const { AudioClip, AudioSource, AudioSystem } = await import("/packages/audio/src/index.ts");
      type Context = NonNullable<ConstructorParameters<typeof AudioSystem>[0]>["context"];
      const track = () => {
        const context = new AudioContext();
        const routes = new Map<AudioNode, Set<AudioNode>>();
        const createGain = context.createGain.bind(context);
        context.createGain = () => {
          const gain = createGain();
          const links = new Set<AudioNode>();
          routes.set(gain, links);
          const connect = gain.connect.bind(gain);
          const disconnect = gain.disconnect.bind(gain);
          gain.connect = ((node: AudioNode) => { const result = connect(node); links.add(node); return result; }) as GainNode["connect"];
          gain.disconnect = ((node?: AudioNode) => {
            if (node) { disconnect(node); links.delete(node); }
            else { disconnect(); links.clear(); }
          }) as GainNode["disconnect"];
          return gain;
        };
        const stateListeners = new Set<unknown>();
        const add = context.addEventListener.bind(context);
        const remove = context.removeEventListener.bind(context);
        context.addEventListener = ((type: string, callback: EventListener, options?: boolean | AddEventListenerOptions) => {
          if (type === "statechange") stateListeners.add(callback);
          add(type, callback, options);
        }) as AudioContext["addEventListener"];
        context.removeEventListener = ((type: string, callback: EventListener, options?: boolean | EventListenerOptions) => {
          if (type === "statechange") stateListeners.delete(callback);
          remove(type, callback, options);
        }) as AudioContext["removeEventListener"];
        const close = context.close.bind(context);
        let closes = 0;
        context.close = () => { closes += 1; return close(); };
        return { context, routes, stateListeners, close, closeCount: () => closes };
      };
      const a = track(), b = track(), owned = track();
      const system = new AudioSystem({ context: a.context as Context, audioSessionType: false });
      const own = new AudioSystem({ createContext: () => owned.context as NonNullable<Context>, audioSessionType: false });
      const gestureListeners = new Set<() => void>();
      const target = {
        addEventListener: (_type: string, listener: () => void) => gestureListeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) => gestureListeners.delete(listener)
      };
      system.contextManager.unlockOnGesture(target, ["click"]);
      const oldBus = system.mixer.createBus("music");
      const buffer = a.context.createBuffer(1, a.context.sampleRate, a.context.sampleRate);
      const playback = new AudioSource({ context: a.context as NonNullable<Context>, clip: new AudioClip({ buffer }), loop: true });
      try {
        await a.context.resume();
        playback.play();
        system.contextManager.setContext(b.context as NonNullable<Context>);
        const bus = system.mixer.getBus("music");
        const moved = {
          oldManaged: a.routes.get(oldBus.output)?.size,
          newManaged: b.routes.get(bus.output)?.has(system.mixer.master.input),
          masterDestinations: b.routes.get(system.mixer.master.output)?.size,
          trackContinues: playback.state === "playing" && a.routes.get(playback.gain)?.has(a.context.destination),
          oldListeners: a.stateListeners.size, newListeners: b.stateListeners.size
        };
        void own.mixer;
        await system.dispose();
        await own.dispose();
        return {
          ...moved, borrowedCloses: [a.closeCount(), b.closeCount()], ownedCloses: owned.closeCount(),
          residualListeners: [a.stateListeners.size, b.stateListeners.size, owned.stateListeners.size, gestureListeners.size]
        };
      } finally {
        playback.dispose();
        await system.dispose();
        await own.dispose();
        await Promise.all([a.close(), b.close()]);
      }
    });
    expect(result).toEqual({
      oldManaged: 0, newManaged: true, masterDestinations: 1, trackContinues: true,
      oldListeners: 0, newListeners: 1, borrowedCloses: [0, 0], ownedCloses: 1, residualListeners: [0, 0, 0, 0]
    });
  });

  test("R187-751 reports spatial fallback and preserves disabled-Doppler pitch", async ({ page }) => {
    const result = await page.evaluate(async () => {
      const { AudioClip, PositionalEmitter } = await import("/packages/audio/src/index.ts");
      const sampleRate = 48_000;
      const context = new OfflineAudioContext(1, sampleRate, sampleRate);
      const buffer = context.createBuffer(1, sampleRate, sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.sin(2 * Math.PI * 400 * i / sampleRate);
      const createFilter = context.createBiquadFilter;
      context.createBiquadFilter = () => { throw new Error("filter unavailable"); };
      const emitter = new PositionalEmitter({
        context: context as unknown as ConstructorParameters<typeof PositionalEmitter>[0]["context"],
        clip: new AudioClip({ buffer }), doppler: { enabled: false }, velocity: { x: 100, y: 0, z: 0 }
      });
      context.createBiquadFilter = createFilter;
      try {
        emitter.source.playbackRate = 1.25;
        emitter.play();
        const evidence = emitter.update({ x: 1, y: 0, z: 0 });
        const signal = (await context.startRendering()).getChannelData(0);
        let rises = 0;
        for (let i = 4_801; i <= 28_800; i += 1) if (signal[i - 1] <= 0 && signal[i] > 0) rises += 1;
        return { error: evidence.spatializationError, connected: evidence.connected, shift: evidence.dopplerShift, pitch: rises * 2 };
      } finally { emitter.dispose(); }
    });
    expect(result).toMatchObject({ error: "filter unavailable", connected: false, shift: 1 });
    expect(Math.abs(result.pitch - 500)).toBeLessThanOrEqual(2);
  });

  test("R187-752 removing a voice leaves a separate mixer bus audible", async ({ page }) => {
    const observations = await page.evaluate(async () => {
      const { AudioClip, AudioMixer, AudioSource } = await import("/packages/audio/src/index.ts");
      const context = new OfflineAudioContext(1, 24_000, 48_000);
      const like = context as unknown as ConstructorParameters<typeof AudioMixer>[0];
      const mixer = new AudioMixer(like);
      const createVoice = (bus: string, level: number) => {
        const buffer = context.createBuffer(1, 24_000, context.sampleRate);
        buffer.getChannelData(0).fill(level);
        return new AudioSource({ context: like, clip: new AudioClip({ buffer }), destination: mixer.createBus(bus).input });
      };
      const keep = createVoice("keep", 0.2);
      const remove = createVoice("remove", 0.1);
      keep.play();
      remove.play();
      const held = context.suspend(0.25);
      const render = context.startRendering();
      await held;
      remove.dispose();
      await context.resume();
      try {
        const samples = (await render).getChannelData(0);
        return { before: samples[6_000], after: samples[18_000] };
      } finally {
        keep.dispose();
        mixer.dispose();
      }
    });
    expect(observations.before).toBeCloseTo(0.3, 5);
    expect(observations.after).toBeCloseTo(0.2, 5);
  });
});
