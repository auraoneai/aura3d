import { describe, expect, it } from "vitest";
import {
  createOddHourSim,
  canPresentCase,
  evidenceForSuspect,
  anomalousEvidenceForSuspect
} from "../../../apps/showcase-odd-hour/src/sim";
import {
  DEFAULT_SEED,
  EVENING_FRAMES,
  EVENING_SECONDS,
  FIXED_DT,
  MAX_CLOCK_CHARGE,
  MAX_EVENINGS,
  type OddHourInput,
  type ResidentId
} from "../../../apps/showcase-odd-hour/src/contract";
import { anomalyWindowAt, echoOrderForSeed, residentPoseAt, RESIDENTS } from "../../../apps/showcase-odd-hour/src/residents";

/** Drive one investigation: observe the echo in two anomaly windows, then accuse. */
const solveInvestigation = (sim: ReturnType<typeof createOddHourSim>, echo: ResidentId) => {
  let observed = 0;
  let guard = 0;
  while (sim.state().phase === "playing" && guard < EVENING_FRAMES * MAX_EVENINGS) {
    guard += 1;
    const state = sim.state();
    const window = anomalyWindowAt(state.eveningSecond);
    if (window && observed < 2) {
      const before = state.evidence.filter((entry) => entry.anomalous).length;
      sim.step({ select: echo, inspect: true });
      const after = sim.state().evidence.filter((entry) => entry.anomalous).length;
      if (after > before) observed += 1;
      if (observed >= 2) {
        sim.step({ accuse: echo });
        return;
      }
    } else {
      sim.step({});
    }
  }
};

describe("odd-hour deterministic time-loop detective sim", () => {
  it("runs exactly the engine 1/60 fixed step across a 60-second evening", () => {
    expect(FIXED_DT).toBe(1 / 60);
    expect(EVENING_FRAMES).toBe(EVENING_SECONDS * 60);
    const sim = createOddHourSim(DEFAULT_SEED);
    sim.step({ begin: true });
    sim.step({});
    sim.step({});
    // The begin step itself runs the first playing frame.
    expect(sim.state().frame).toBe(3);
    expect(sim.state().eveningSecond).toBeCloseTo(3 / 60, 10);
  });

  it("derives echo identity deterministically from the seed", () => {
    expect(echoOrderForSeed(DEFAULT_SEED)).toEqual(echoOrderForSeed(DEFAULT_SEED));
    expect(echoOrderForSeed(DEFAULT_SEED)).not.toEqual(echoOrderForSeed(DEFAULT_SEED + 1));
    const order = echoOrderForSeed(DEFAULT_SEED);
    expect(new Set(order).size).toBe(5);
  });

  it("poses residents purely from authored keyframes at any evening second", () => {
    for (const resident of RESIDENTS) {
      const a = residentPoseAt(resident, 30, "mara", 0);
      const b = residentPoseAt(resident, 30, "mara", 0);
      expect(a).toEqual(b);
      expect(Number.isFinite(a.x + a.z)).toBe(true);
    }
    // Only the echo carries anomaly offsets during a communal window.
    const echo = residentPoseAt(RESIDENTS[0]!, 10, "mara", 0);
    const other = residentPoseAt(RESIDENTS[1]!, 10, "mara", 0);
    expect(echo.anomaly).toBe("anticipation");
    expect(other.anomaly).toBeNull();
  });

  it("wins all three investigations through observe-and-accuse play", () => {
    const sim = createOddHourSim(DEFAULT_SEED);
    const echoes = echoOrderForSeed(DEFAULT_SEED);
    sim.step({ begin: true });
    for (let investigation = 0; investigation < 3; investigation += 1) {
      solveInvestigation(sim, echoes[investigation]!);
      expect(sim.state().phase).toBe("revelation");
      expect(sim.state().lastJudgement).toBe("correct");
      sim.step({ continue: true });
    }
    const final = sim.state();
    expect(final.phase).toBe("won");
    expect(final.solved).toBe(3);
    expect(final.charge).toBe(MAX_CLOCK_CHARGE);
    expect(final.totalEvenings).toBeLessThanOrEqual(MAX_EVENINGS);
  });

  it("records anomalous evidence only for the echo during communal windows", () => {
    const sim = createOddHourSim(DEFAULT_SEED);
    const echo = echoOrderForSeed(DEFAULT_SEED)[0]!;
    sim.step({ begin: true });
    while (sim.state().eveningSecond < 8) sim.step({});
    sim.step({ select: echo, inspect: true });
    const mine = anomalousEvidenceForSuspect(sim.state(), echo);
    expect(mine.length).toBe(1);
    expect(mine[0]!.moment).toBe("anticipation");
    // A non-echo resident observed in the same window reads as routine, not anomaly.
    const witness = echo === "tomas" ? "sera" : "tomas";
    sim.step({ select: witness, inspect: true });
    expect(anomalousEvidenceForSuspect(sim.state(), witness).length).toBe(0);
    expect(evidenceForSuspect(sim.state(), witness).length).toBe(1);
    expect(canPresentCase(sim.state(), witness)).toBe(false);
  });

  it("spends a clock charge on a wrong accusation and denies thin cases", () => {
    const sim = createOddHourSim(DEFAULT_SEED);
    const echoes = echoOrderForSeed(DEFAULT_SEED);
    sim.step({ begin: true });
    // Thin case: no observations yet — accusation must be denied without charge.
    const denied = sim.step({ accuse: "sera" });
    expect(denied.some((event) => event.type === "denied")).toBe(true);
    expect(sim.state().charge).toBe(MAX_CLOCK_CHARGE);
    expect(sim.state().lastJudgement).toBe("illegal");
    // Build two windows of evidence against an innocent resident: coincidence misleads.
    const innocent = echoes[0] === "sera" ? "oren" : "sera";
    for (const moment of [8, 28]) {
      while (sim.state().eveningSecond < moment) sim.step({});
      sim.step({ select: innocent, inspect: true });
    }
    expect(canPresentCase(sim.state(), innocent)).toBe(true);
    const wrong = sim.step({ accuse: innocent });
    expect(wrong.some((event) => event.type === "wrong")).toBe(true);
    expect(sim.state().charge).toBe(MAX_CLOCK_CHARGE - 1);
    expect(sim.state().lastJudgement).toBe("wrong");
  });

  it("loses after five evenings pass without a complete case", () => {
    const sim = createOddHourSim(DEFAULT_SEED);
    sim.step({ begin: true });
    let events: readonly { type: string }[] = [];
    for (let i = 0; i < EVENING_FRAMES * MAX_EVENINGS + 60 && sim.state().phase === "playing"; i += 1) {
      events = sim.step({});
    }
    expect(sim.state().phase).toBe("lost");
    expect(sim.state().totalEvenings).toBe(MAX_EVENINGS);
  });

  it("is bit-identical across identical input scripts through the replay runner", () => {
    const echo = echoOrderForSeed(DEFAULT_SEED)[0]!;
    const simA = createOddHourSim(DEFAULT_SEED);
    const script: OddHourInput[] = [];
    const drive = (input: OddHourInput) => {
      script.push(input);
      simA.step(input);
    };
    drive({ begin: true });
    while (simA.state().eveningSecond < 8) drive({});
    drive({ select: echo, inspect: true });
    const simB = createOddHourSim(DEFAULT_SEED);
    const replayed = simB.replay(script);
    expect(JSON.stringify(replayed)).toBe(JSON.stringify(simA.state()));
  });

  it("resets to the identical initial contract under the same seed", () => {
    const sim = createOddHourSim(DEFAULT_SEED);
    const fresh = JSON.stringify(sim.state());
    sim.step({ begin: true });
    for (let i = 0; i < 600; i += 1) sim.step({});
    sim.reset(DEFAULT_SEED);
    expect(JSON.stringify(sim.state())).toBe(fresh);
  });
});
