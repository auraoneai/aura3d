import { describe, expect, it } from "vitest";
import { createGame, restartGame, startGame, stepGame, toolHint } from "../../../apps/showcase-abyssal-greenhouse/src/sim";
import {
  EMPTY_INPUT,
  FIXED_DT,
  MAX_SECONDS,
  SEED_DEFAULT,
  assertInvariants,
  fingerprint,
  invariantErrors
} from "../../../apps/showcase-abyssal-greenhouse/src/contract";
import { createRecorder, recordInput, replay } from "../../../apps/showcase-abyssal-greenhouse/src/replay";
import { botInput } from "../../../apps/showcase-abyssal-greenhouse/src/bot";

const botRun = (seed = SEED_DEFAULT) => {
  const state = createGame(seed);
  startGame(state);
  for (let i = 0; i < MAX_SECONDS * 60 && state.status === "playing"; i += 1) {
    stepGame(state, { ...EMPTY_INPUT, autoplay: true });
  }
  return { state };
};

describe("abyssal-greenhouse deterministic conservatory sim", () => {
  it("runs exactly the engine 1/60 fixed step with a bounded dive", () => {
    expect(FIXED_DT).toBe(1 / 60);
    const state = createGame();
    startGame(state);
    stepGame(state, EMPTY_INPUT);
    stepGame(state, EMPTY_INPUT);
    expect(state.elapsed).toBeCloseTo(2 / 60, 10);
    expect(MAX_SECONDS).toBe(330);
  });

  it("is bit-identical across identical seeded bot dives", () => {
    const a = botRun().state;
    const b = botRun().state;
    expect(fingerprint(a)).toBe(fingerprint(b));
    expect(a.score).toBe(b.score);
  });

  it("resets bit-for-bit through restartGame", () => {
    const a = createGame(777);
    startGame(a);
    for (let i = 0; i < 600; i += 1) stepGame(a, EMPTY_INPUT);
    restartGame(a, 777);
    expect(fingerprint(a)).toBe(fingerprint(createGame(777)));
  });

  it("restores all three habitats through the authored bot within the dive budget", () => {
    const { state } = botRun();
    expect(state.status).toBe("won");
    expect(state.chambers.every((room) => room.status === "restored")).toBe(true);
    expect(state.elapsed).toBeLessThan(MAX_SECONDS);
    expect(state.oxygen).toBeGreaterThan(0);
    expect(state.score).toBeGreaterThan(0);
    expect(state.scoreBreakdown.restoration).toBe(3000);
    expect(state.finishedBeds).toBeGreaterThanOrEqual(6);
  });

  it("never breaks a conservation invariant during a full bot dive", () => {
    const state = createGame();
    startGame(state);
    for (let i = 0; i < MAX_SECONDS * 60 && state.status === "playing"; i += 1) {
      stepGame(state, { ...EMPTY_INPUT, autoplay: true });
      if (state.tick % 60 === 0) expect(invariantErrors(state)).toEqual([]);
    }
    expect(() => assertInvariants(state)).not.toThrow();
  });

  it("replays a dense recorded input stream to the identical fingerprint", () => {
    const seed = SEED_DEFAULT;
    const state = createGame(seed);
    startGame(state);
    const recorder = createRecorder(seed);
    recorder.recording.inputs.length = 0;
    for (let i = 0; i < MAX_SECONDS * 60 && state.status === "playing"; i += 1) {
      const input = botInput(state);
      recordInput(recorder, state.tick, input);
      stepGame(state, input);
    }
    expect(state.status).toBe("won");
    expect(recorder.recording.inputs.length).toBeGreaterThan(1000);
    const result = replay(recorder.recording);
    expect(result.errors).toEqual([]);
    expect(result.hash).toBe(fingerprint(state));
    expect(result.snapshots.length).toBeGreaterThan(0);
  });

  it("rejects malformed recordings without throwing", () => {
    expect(replay({ version: 2, seed: SEED_DEFAULT, inputs: [] }).errors[0]).toMatch(/identity/);
    expect(replay({ version: 1, seed: SEED_DEFAULT, inputs: [{ tick: 5, input: EMPTY_INPUT }, { tick: 2, input: EMPTY_INPUT }] }).errors).toContain("Unordered or invalid recording tick.");
  });

  it("ends lost when the dive reserves expire with no progress", () => {
    const state = createGame();
    startGame(state);
    for (let i = 0; i < MAX_SECONDS * 60 + 120 && state.status === "playing"; i += 1) stepGame(state, EMPTY_INPUT);
    expect(state.status).toBe("lost");
    expect(state.chambers.some((room) => room.status !== "restored")).toBe(true);
  });

  it("surfaces contextual tool guidance for nearby machinery", () => {
    const state = createGame();
    startGame(state);
    const pump = state.pumps[0]!;
    state.player.x = pump.position.x + 1;
    state.player.z = pump.position.z + 1;
    const hint = toolHint(state);
    expect(hint.tool).toBe("repair");
    expect(hint.title).toContain("PUMP");
    expect(hint.progress).toBe(0);
  });
});
