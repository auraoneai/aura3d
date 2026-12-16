import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeSceneSnapshot, scene, StubTimeController } from "../../../packages/engine/src";
import {
  REPLAY_SCHEMA,
  createDeterministicReplayer,
  createGameImpl,
  createInputRecorder,
  hashReplayState,
  parseReplayRecording,
  serializeReplayRecording,
  type GameReplayEvent,
  type GameReplayRecording
} from "@aura3d/engine/game";
import {
  createGameImplWithGameApp,
  type GameImplementationBindings,
  type Prd09CreateGameOptions
} from "../../../packages/game/src/createGameCore";

const bindings: GameImplementationBindings = {
  normalizeSceneSnapshot,
  StubTimeController,
  createGameAudio: (() => {
    throw new Error("unexpected audio creation");
  }) as GameImplementationBindings["createGameAudio"],
  bindFeelSound: (() => {
    throw new Error("unexpected sound binding");
  }) as GameImplementationBindings["bindFeelSound"]
};

interface SimState {
  x: number;
  y: number;
  vy: number;
  score: number;
  spawns: number[];
  heldRight: boolean;
}

function createInitialSim(): SimState {
  return { x: 0, y: 0, vy: 0, score: 0, spawns: [], heldRight: false };
}

function stepSim(
  sim: SimState,
  dt: number,
  events: readonly GameReplayEvent[],
  rngNext: () => number,
  gravity = -9.81
): SimState {
  for (const ev of events) {
    if (ev.kind === "key" && ev.code === "ArrowRight") {
      sim.heldRight = Boolean(ev.pressed);
    }
    if (ev.kind === "action" && ev.action === "jump" && sim.y <= 0) {
      sim.vy = 5.5 * (ev.value ?? 1);
    }
    if (ev.kind === "pointer" && ev.pressed === true) {
      sim.score += Math.round((ev.x ?? 0) + (ev.y ?? 0));
    }
  }
  if (sim.heldRight) sim.x += 4.2 * dt;
  sim.vy += gravity * dt;
  sim.y = Math.max(0, sim.y + sim.vy * dt);
  if (sim.y === 0 && sim.vy < 0) sim.vy = 0;

  // Deterministic RNG draw each frame.
  const roll = rngNext();
  if (roll > 0.72) {
    sim.spawns.push(Math.floor(rngNext() * 100));
    sim.score += 10;
  }
  return {
    x: sim.x,
    y: sim.y,
    vy: sim.vy,
    score: sim.score,
    spawns: [...sim.spawns],
    heldRight: sim.heldRight
  };
}

function makeMockGame(options: Pick<Prd09CreateGameOptions<string, string>, "onReset"> = {}) {
  const frameCallbacks = new Set<(frame: { dt: number; frame: number; time: number }) => void>();
  const setAction = vi.fn();
  const time = new StubTimeController();
  const app = {
    time,
    nodes: { get: () => undefined },
    camera: { shake: { add() {} }, punch: { trigger() {} }, evidence: () => ({ layers: [] }) },
    setScene: vi.fn(async () => {}),
    disposeAsync: vi.fn(async () => {})
  };
  let frameIndex = 0;
  let elapsed = 0;
  const runtime = {
    app,
    input: { setAction },
    evidence: { frame: 0 },
    running: false,
    paused: true,
    start: vi.fn(() => {
      runtime.running = true;
      runtime.paused = false;
    }),
    pause: vi.fn(() => {
      runtime.running = false;
      runtime.paused = true;
    }),
    resume: vi.fn(() => {
      runtime.running = true;
      runtime.paused = false;
    }),
    onFrame: (cb: (frame: { dt: number; frame: number; time: number }) => void) => {
      frameCallbacks.add(cb);
      return () => {
        frameCallbacks.delete(cb);
      };
    },
    firstPresentedFrame: () => new Promise<number>(() => {}),
    dispose: vi.fn(() => {
      runtime.running = false;
      runtime.paused = true;
      frameCallbacks.clear();
    })
  };
  const game = createGameImplWithGameApp(() => runtime as never, bindings, {
    id: "replay-demo",
    target: null,
    autoStart: false,
    scene: () => scene(),
    ...options
  });
  const tick = (dt = 1 / 60) => {
    frameIndex += 1;
    elapsed += dt;
    runtime.evidence.frame = frameIndex;
    for (const cb of [...frameCallbacks]) cb({ dt, frame: frameIndex, time: elapsed });
  };
  return { game, runtime, setAction, tick, frameCallbacks };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("hashReplayState", () => {
  it("produces identical 64-bit hex hashes regardless of nested object key order", () => {
    const a = {
      z: [1, { b: true, a: "hero" }],
      a: { nested: { y: 2, x: 1 }, empty: null }
    };
    const b = {
      a: { empty: null, nested: { x: 1, y: 2 } },
      z: [1, { a: "hero", b: true }]
    };
    const hashA = hashReplayState(a);
    const hashB = hashReplayState(b);
    expect(hashA).toMatch(/^[0-9a-f]{16}$/);
    expect(hashA).toBe(hashB);
  });

  it("rounds floating-point drift cleanly and handles NaN, Infinity, typed arrays, and cycles safely", () => {
    expect(hashReplayState({ v: 0.1 + 0.2 })).toBe(hashReplayState({ v: 0.3 }));
    expect(hashReplayState({ v: -0 })).toBe(hashReplayState({ v: 0 }));
    expect(hashReplayState({ v: Math.sin(Math.PI) })).toBe(hashReplayState({ v: 0 }));
    expect(hashReplayState({ v: 1.0001 })).not.toBe(hashReplayState({ v: 1.0002 }));

    const hNaN = hashReplayState({ v: Number.NaN });
    const hInf = hashReplayState({ v: Number.POSITIVE_INFINITY });
    const hNegInf = hashReplayState({ v: Number.NEGATIVE_INFINITY });
    const hNull = hashReplayState({ v: null });
    expect(new Set([hNaN, hInf, hNegInf, hNull]).size).toBe(4);

    expect(hashReplayState(new Float32Array([1, 2, 3]))).toBe(hashReplayState([1, 2, 3]));
    expect(hashReplayState(new Map([["b", 2], ["a", 1]]))).toBe(hashReplayState(new Map([["a", 1], ["b", 2]])));
    expect(hashReplayState(new Set([3, 1, 2]))).toBe(hashReplayState(new Set([1, 2, 3])));

    const cyclic: Record<string, unknown> = { name: "node" };
    cyclic.self = cyclic;
    expect(() => hashReplayState(cyclic)).not.toThrow();
    expect(hashReplayState(cyclic)).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("createInputRecorder, serialization, and deterministic replay", () => {
  it("records inputs, survives JSON roundtrip, and replays bit-identically across independent runs", async () => {
    const fixedDt = 1 / 60;
    const seed = 424242;
    const recorder = createInputRecorder({
      gameId: "arena-runner",
      seed,
      fixedDt,
      attachDom: false,
      createdAt: "2026-12-16T00:00:00.000Z"
    });

    // Record a 60-frame live run using the same GameRng algorithm.
    const { GameRng } = await import("@aura3d/engine/game");
    const liveRng = new GameRng(seed);
    const liveSim = createInitialSim();
    const liveEventsByFrame = new Map<number, GameReplayEvent[]>();
    const pushLive = (ev: GameReplayEvent | undefined) => {
      if (!ev) return;
      const list = liveEventsByFrame.get(ev.frame) ?? [];
      list.push(ev);
      liveEventsByFrame.set(ev.frame, list);
    };

    for (let f = 0; f < 60; f += 1) {
      if (f === 2) pushLive(recorder.recordKey("ArrowRight", true));
      if (f === 10) pushLive(recorder.recordAction("jump", 1));
      if (f === 25) pushLive(recorder.recordPointer(120, 80, 0, true));
      if (f === 40) pushLive(recorder.recordKey("ArrowRight", false));
      const snap = stepSim(liveSim, fixedDt, liveEventsByFrame.get(f) ?? [], () => liveRng.next());
      if (f === 0 || f === 29 || f === 59) {
        recorder.checkpoint(snap, { frame: f, score: snap.score });
      }
      recorder.advanceFrame();
    }

    expect(recorder.active).toBe(true);
    const recording = recorder.stop();
    expect(recorder.active).toBe(false);
    // Recording after stop() is ignored.
    expect(recorder.recordKey("Space", true)).toBeUndefined();
    expect(Object.isFrozen(recording)).toBe(true);
    expect(Object.isFrozen(recording.events)).toBe(true);
    expect(Object.isFrozen(recording.checkpoints)).toBe(true);
    expect(recording.schema).toBe(REPLAY_SCHEMA);
    expect(recording.frameCount).toBe(60);
    expect(recording.events).toHaveLength(4);
    expect(recording.checkpoints).toHaveLength(3);

    // JSON roundtrip must preserve the recording verbatim.
    const json = serializeReplayRecording(recording);
    expect(json).toBe(recorder.toJSON());
    const parsed = parseReplayRecording(json);
    expect(parsed).toEqual(recording);

    // Two independent headless replay runs must be 100% bit-identical.
    const runOnce = (rec: GameReplayRecording) => {
      const sim = createInitialSim();
      let finalSnap: SimState | undefined;
      let rngCount = 0;
      const replayer = createDeterministicReplayer(rec);
      const result = replayer.runHeadless(({ dt, events, rng }) => {
        finalSnap = stepSim(sim, dt, events, () => rng.next());
        rngCount = rng.count;
        return finalSnap;
      });
      return { result, finalSnap, rngCount };
    };

    const run1 = runOnce(parsed);
    const run2 = runOnce(parsed);
    expect(run1.result).toEqual({
      ok: true,
      gameId: "arena-runner",
      seed,
      framesReplayed: 60,
      eventsDispatched: 4,
      checkpointsMatched: 3,
      checkpointsTotal: 3,
      deterministic: true,
      mismatches: []
    });
    expect(run2.result).toEqual(run1.result);
    expect(run1.finalSnap).toEqual(run2.finalSnap);
    expect(run1.rngCount).toBe(liveRng.count);
    expect(run2.rngCount).toBe(liveRng.count);
    expect(hashReplayState(run1.finalSnap)).toBe(recording.checkpoints[2]!.hash);
  });

  it("detects checkpoint divergence when replay simulation drifts", () => {
    const fixedDt = 1 / 60;
    const recorder = createInputRecorder({ gameId: "drift-test", seed: 77, fixedDt, attachDom: false });
    recorder.recordAction("jump", 1);
    const recordedState = { x: 1.5, y: 2.0, score: 100 };
    recorder.checkpoint(recordedState, { label: "mid-air" });
    recorder.advanceFrame();
    recorder.checkpoint({ x: 3.0, y: 1.5, score: 110 }, { label: "landing" });
    recorder.advanceFrame();
    const recording = recorder.stop();

    const replayer = createDeterministicReplayer(recording);
    const result = replayer.runHeadless(({ frame }) => {
      if (frame === 0) return { x: 1.5, y: 2.0, score: 100 };
      // Divergent state on frame 1!
      return { x: 3.0, y: 1.5, score: 999 };
    });

    expect(result.ok).toBe(false);
    expect(result.deterministic).toBe(false);
    expect(result.checkpointsMatched).toBe(1);
    expect(result.checkpointsTotal).toBe(2);
    expect(result.mismatches).toHaveLength(1);
    expect(result.mismatches[0]).toEqual({
      frame: 1,
      expectedHash: hashReplayState({ x: 3.0, y: 1.5, score: 110 }),
      actualHash: hashReplayState({ x: 3.0, y: 1.5, score: 999 }),
      summary: { label: "landing" }
    });
  });

  it("verifies post-loop final checkpoints recorded at frame === frameCount", () => {
    const recorder = createInputRecorder({ gameId: "post-loop", seed: 9, attachDom: false });
    recorder.recordAction("boost", 1);
    recorder.advanceFrame();
    recorder.advanceFrame();
    // Recorded after 2 frames advanced (frame === 2 === frameCount).
    recorder.checkpoint({ ticks: 2 });
    const rec = recorder.stop();
    expect(rec.frameCount).toBe(2);

    const replayer = createDeterministicReplayer(rec);
    const res = replayer.runHeadless(({ frame }) => ({ ticks: frame + 1 }));
    expect(res.ok).toBe(true);
    expect(res.checkpointsMatched).toBe(1);
    expect(res.checkpointsTotal).toBe(1);
  });

  it("captures DOM key/pointer events, detaches on stop, and dispatches synthetic events in stepFrame", () => {
    const target = new EventTarget();
    const recorder = createInputRecorder({ gameId: "dom-capture", seed: 1, target, attachDom: true });

    const keyDown = new Event("keydown") as Event & { code: string; repeat: boolean };
    keyDown.code = "KeyW";
    keyDown.repeat = false;
    target.dispatchEvent(keyDown);

    const keyRepeat = new Event("keydown") as Event & { code: string; repeat: boolean };
    keyRepeat.code = "KeyW";
    keyRepeat.repeat = true;
    target.dispatchEvent(keyRepeat);

    const ptrDown = new Event("pointerdown") as Event & { clientX: number; clientY: number; button: number };
    ptrDown.clientX = 64;
    ptrDown.clientY = 96;
    ptrDown.button = 0;
    target.dispatchEvent(ptrDown);

    recorder.advanceFrame();

    const keyUp = new Event("keyup") as Event & { code: string };
    keyUp.code = "KeyW";
    target.dispatchEvent(keyUp);
    recorder.advanceFrame();

    const recording = recorder.stop();
    // Dispatching after stop() must not be captured.
    target.dispatchEvent(keyDown);
    expect(recording.events).toHaveLength(3);
    expect(recording.events[0]).toMatchObject({ frame: 0, kind: "key", code: "KeyW", pressed: true });
    expect(recording.events[1]).toMatchObject({ frame: 0, kind: "pointer", x: 64, y: 96, button: 0, pressed: true });
    expect(recording.events[2]).toMatchObject({ frame: 1, kind: "key", code: "KeyW", pressed: false });

    const replayTarget = new EventTarget();
    const seenTypes: string[] = [];
    replayTarget.addEventListener("keydown", (e) => seenTypes.push(e.type));
    replayTarget.addEventListener("keyup", (e) => seenTypes.push(e.type));
    replayTarget.addEventListener("pointerdown", (e) => seenTypes.push(e.type));

    const onEvent = vi.fn();
    const replayer = createDeterministicReplayer(recording, { target: replayTarget, onEvent });
    const f0 = replayer.stepFrame();
    expect(f0).toHaveLength(2);
    const f1 = replayer.stepFrame();
    expect(f1).toHaveLength(1);
    expect(onEvent).toHaveBeenCalledTimes(3);
    expect(seenTypes).toEqual(["keydown", "pointerdown", "keyup"]);
    expect(replayer.done).toBe(true);
  });

  it("supports playRealtime via app.onFrame with configurable speed and cancel()", async () => {
    const callbacks = new Set<(frame: { dt: number }) => void>();
    const fakeApp = {
      onFrame: (cb: (frame: { dt: number }) => void) => {
        callbacks.add(cb);
        return () => callbacks.delete(cb);
      }
    };
    const emitFrame = (dt = 1 / 60) => {
      for (const cb of [...callbacks]) cb({ dt });
    };

    const recorder = createInputRecorder({ gameId: "rt-demo", seed: 5, fixedDt: 1 / 60, attachDom: false });
    for (let i = 0; i < 6; i += 1) {
      recorder.recordAction("tick", i);
      recorder.checkpoint({ step: i });
      recorder.advanceFrame();
    }
    const recording = recorder.stop();

    // 2x speed finishes 6 frames in 3 ticks of 1/60s.
    const replayer = createDeterministicReplayer(recording, { app: fakeApp });
    const playback = replayer.playRealtime({
      speed: 2,
      onFrame: ({ frame }) => ({ step: frame })
    });
    expect(callbacks.size).toBe(1);
    emitFrame(1 / 60);
    emitFrame(1 / 60);
    emitFrame(1 / 60);
    const result = await playback;
    expect(result.ok).toBe(true);
    expect(result.framesReplayed).toBe(6);
    expect(result.checkpointsMatched).toBe(6);
    expect(callbacks.size).toBe(0);

    // Cancel mid-flight cleanly resolves with cancelled: true and detaches listener.
    const cancelPlayback = replayer.playRealtime({ speed: 1, onFrame: ({ frame }) => ({ step: frame }) });
    expect(callbacks.size).toBe(1);
    emitFrame(1 / 60);
    cancelPlayback.cancel();
    const cancelledResult = await cancelPlayback;
    expect(cancelledResult.ok).toBe(false);
    expect(cancelledResult.cancelled).toBe(true);
    expect(cancelledResult.framesReplayed).toBe(1);
    expect(callbacks.size).toBe(0);
  });

  it("rejects malformed or invalid replay JSON in parseReplayRecording", () => {
    expect(() => parseReplayRecording("{not json")).toThrow(/REPLAY_INVALID_JSON_V1/);
    expect(() => parseReplayRecording(JSON.stringify({ schema: "wrong/1" }))).toThrow(/REPLAY_INVALID_SCHEMA_V1/);
    expect(() =>
      parseReplayRecording(
        JSON.stringify({
          schema: REPLAY_SCHEMA,
          gameId: "ok",
          seed: 1,
          fixedDt: 0,
          createdAt: "2026-01-01T00:00:00.000Z",
          frameCount: 0,
          events: [],
          checkpoints: []
        })
      )
    ).toThrow(/REPLAY_INVALID_FIELD_V1/);
    expect(() =>
      parseReplayRecording(
        JSON.stringify({
          schema: REPLAY_SCHEMA,
          gameId: "ok",
          seed: 1,
          fixedDt: 1 / 60,
          createdAt: "2026-01-01T00:00:00.000Z",
          frameCount: 1,
          events: [{ frame: 0, time: 0, kind: "bogus" }],
          checkpoints: []
        })
      )
    ).toThrow(/REPLAY_INVALID_EVENT_V1/);
  });
});

describe("Prd09Game record() and replay() integration", () => {
  it("records via game.record(), stops on dispose(), and replays JSON via game.replay() with reset", async () => {
    const onReset = vi.fn();
    const h = makeMockGame({ onReset });
    try {
      const recorder = h.game.record({ attachDom: false });
      expect(recorder.gameId).toBe("replay-demo");
      expect(recorder.seed).toBe(h.game.session.seed);

      recorder.recordAction("fire", 1);
      recorder.checkpoint({ fired: true, tick: 0 });
      h.tick(1 / 60);
      recorder.checkpoint({ fired: false, tick: 1 });
      h.tick(1 / 60);

      const json = recorder.toJSON();
      const rec = recorder.stop();
      expect(rec.frameCount).toBe(2);

      // Headless replay parses JSON string and invokes reset() by default.
      const headlessResult = await h.game.replay(json, {
        step: ({ frame, events }) => ({
          fired: events.some((e) => e.kind === "action" && e.action === "fire"),
          tick: frame
        })
      });
      expect(onReset).toHaveBeenCalledTimes(1);
      expect(headlessResult.ok).toBe(true);
      expect(headlessResult.deterministic).toBe(true);
      expect(headlessResult.checkpointsMatched).toBe(2);
      expect(h.setAction).toHaveBeenCalledWith("fire", true);

      // resetBeforeReplay: false skips onReset; realtime replay drives via runtime.onFrame.
      const rtPromise = h.game.replay(rec, {
        resetBeforeReplay: false,
        onFrame: ({ frame, events }) => ({
          fired: events.some((e) => e.kind === "action" && e.action === "fire"),
          tick: frame
        })
      });
      await Promise.resolve();
      h.tick(1 / 60);
      h.tick(1 / 60);
      const rtResult = await rtPromise;
      expect(onReset).toHaveBeenCalledTimes(1);
      expect(rtResult.ok).toBe(true);
      expect(rtResult.framesReplayed).toBe(2);

      // Active recorder stops cleanly on game.dispose().
      const activeRec = h.game.record({ attachDom: false });
      expect(activeRec.active).toBe(true);
      await h.game.dispose();
      expect(activeRec.active).toBe(false);
    } finally {
      await h.game.dispose();
    }
  });

  it("works end-to-end with real createGameImpl from @aura3d/engine/game", async () => {
    const game = createGameImpl({
      id: "real-replay-e2e",
      target: null,
      autoStart: false,
      scene: () => scene()
    });
    try {
      const rec = game.record({ attachDom: false, seed: 2026 });
      rec.recordKey("Space", true);
      rec.checkpoint({ frame: 0, pressed: true });
      game.runtime.step(1 / 60);
      rec.recordKey("Space", false);
      rec.checkpoint({ frame: 1, pressed: false });
      game.runtime.step(1 / 60);
      const recording = rec.stop();
      expect(recording.gameId).toBe("real-replay-e2e");
      expect(recording.seed).toBe(2026);
      expect(recording.frameCount).toBe(2);

      const res = await game.replay(serializeReplayRecording(recording), {
        step: ({ frame, events }) => ({
          frame,
          pressed: events.some((e) => e.kind === "key" && e.code === "Space" && e.pressed === true)
        })
      });
      expect(res.ok).toBe(true);
      expect(res.deterministic).toBe(true);
      expect(res.checkpointsMatched).toBe(2);
    } finally {
      await game.dispose();
    }
  });
});
