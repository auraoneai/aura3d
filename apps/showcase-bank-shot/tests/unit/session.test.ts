// Bank Shot simulation tests: rules, deterministic reset, objective/win-fail,
// physics contact, and the autoplay freeze regression (lane l4).
import { describe, expect, it } from "vitest";
import { createBankSession, MAX_SHOT_FRAMES, REST_SPEED } from "../../src/gameplay/session";
import { RulesEngine } from "../../src/gameplay/rules";
import { CUE_SPOT, createTableSimulation } from "../../src/gameplay/table";

/** The retired evidence harness budget for bank-shot (tests/browser/retired17-gameplay-evidence.spec.ts). */
const HARNESS_FRAME_BUDGET = 18_000;

function runAutoplayRack(maxFrames: number) {
  const session = createBankSession();
  let frame = 0;
  for (; frame < maxFrames; frame += 1) {
    session.autopilotTick();
    session.stepFrame(1 / 60);
    if (session.rules.phase === "rack-won" || session.rules.phase === "rack-lost") break;
  }
  return { session, frame };
}

describe("bank-shot session: turn hand-back (autoplay freeze regression)", () => {
  it("a ball released at 0.06 m/s comes to rest and the turn comes back", () => {
    // Root cause pinned: shots used to resolve at 0.08 m/s while the next strike
    // required the cue under 0.05 m/s, and physics only stepped during a shot,
    // so a ball creeping between the two thresholds froze forever.
    const session = createBankSession();
    const cue = session.sim.debugBallBody(0)!;
    cue.wake();
    cue.setPosition([CUE_SPOT[0], cue.position[1], CUE_SPOT[1]]);
    cue.setVelocity([0.06, 0, 0]);
    expect(session.canStrike()).toBe(false);
    let frames = 0;
    while (!session.canStrike() && frames < 600) {
      session.stepFrame(1 / 60);
      frames += 1;
    }
    expect(session.canStrike()).toBe(true);
    expect(frames).toBeLessThan(600);
  });

  it("a struck shot never resolves while the cue ball is still above the strike threshold", () => {
    const session = createBankSession();
    session.cue.beginCharge();
    session.cue.updateCharge(1);
    expect(session.strike()).toBe(true);
    let frames = 0;
    while (session.inFlight && frames < MAX_SHOT_FRAMES + 5) {
      session.stepFrame(1 / 60);
      frames += 1;
    }
    expect(session.inFlight).toBe(false);
    expect(session.rules.shotCount).toBe(1);
    if (frames < MAX_SHOT_FRAMES) expect(session.sim.allAtRest(REST_SPEED)).toBe(true);
    // The turn is playable again (aiming or ball-in-hand), never stuck.
    expect(["aiming", "ball-in-hand", "rack-lost", "rack-won"]).toContain(session.rules.phase);
  });
});

describe("bank-shot session: autoplay reaches results", () => {
  it("one deterministic autoplay rack ends far under the harness frame budget", () => {
    const first = runAutoplayRack(HARNESS_FRAME_BUDGET);
    const second = runAutoplayRack(HARNESS_FRAME_BUDGET);
    expect(["rack-won", "rack-lost"]).toContain(first.session.rules.phase);
    // Recorded for the lane report: the measured rack length in fixed frames.
    console.info(`[bank-shot] autoplay rack ended ${first.session.rules.phase} at frame ${first.frame} (budget ${HARNESS_FRAME_BUDGET})`);
    expect(first.frame).toBeLessThan(HARNESS_FRAME_BUDGET / 4);
    // Determinism: same seedless physics + same bot => same ending and frame.
    expect(second.frame).toBe(first.frame);
    expect(second.session.sim.poseHash()).toBe(first.session.sim.poseHash());
    expect(second.session.rules.score).toBe(first.session.rules.score);
  });

  it("the autoplay results loop continues: after a terminal rack the next rack is playable", () => {
    const { session } = runAutoplayRack(HARNESS_FRAME_BUDGET);
    session.continueAfterRack();
    expect(session.rules.phase).toBe("aiming");
    expect(session.sim.liveBallCount()).toBe(16);
    let frames = 0;
    while (session.rules.shotCount === 0 && frames < 600) {
      session.autopilotTick();
      session.stepFrame(1 / 60);
      frames += 1;
    }
    expect(session.rules.shotCount + (session.inFlight ? 1 : 0)).toBeGreaterThan(0);
  });
});

describe("bank-shot session: physics contact and reset", () => {
  it("the break makes a legal first contact and reports ball-ball impacts", () => {
    let impacts = 0;
    let firstContactFacts = 0;
    const session = createBankSession({
      onImpact: (impact) => { if (impact.kind === "ball-ball") impacts += 1; },
      onShotFact: (fact) => { if (fact.type === "cue-first-contact") firstContactFacts += 1; }
    });
    session.cue.beginCharge();
    session.cue.updateCharge(1);
    expect(session.strike()).toBe(true);
    for (let i = 0; i < MAX_SHOT_FRAMES && session.inFlight; i += 1) session.stepFrame(1 / 60);
    expect(firstContactFacts).toBe(1);
    expect(impacts).toBeGreaterThan(0);
    expect(session.lastShotRecord?.firstContact).toBe(1);
  });

  it("reset restores a hash-identical rack, score and clock", () => {
    const fresh = createTableSimulation().poseHash();
    const session = createBankSession();
    session.cue.beginCharge();
    session.cue.updateCharge(1);
    session.strike();
    for (let i = 0; i < 120; i += 1) session.stepFrame(1 / 60);
    session.reset();
    expect(session.sim.poseHash()).toBe(fresh);
    expect(session.rules.score).toBe(0);
    expect(session.rules.phase).toBe("aiming");
    expect(session.rules.clockMs).toBe(new RulesEngine(1).clockMs);
  });

  it("the rack clock expiring loses the rack (fail state)", () => {
    let expired = 0;
    const session = createBankSession({ onClockExpired: () => { expired += 1; } });
    session.stepFrame(session.rules.clockMs / 1000 + 1);
    expect(session.rules.phase).toBe("rack-lost");
    expect(expired).toBe(1);
  });
});

describe("bank-shot rules: objective, win and fail", () => {
  const shot = (rules: RulesEngine, record: Parameters<RulesEngine["resolveShot"]>[0]) => {
    expect(rules.beginShot()).toBe(true);
    const outcome = rules.resolveShot(record);
    rules.finishResolution();
    return outcome;
  };

  it("clearing the suit then the 8 wins the rack with the 8-ball bonus", () => {
    const rules = new RulesEngine(1);
    shot(rules, { firstContact: 1, cushionAfterContact: true, potted: [1, 2, 3, 4, 5, 6, 7] });
    expect(rules.suit).toBe("solids");
    const outcome = shot(rules, { firstContact: 8, cushionAfterContact: true, potted: [8] });
    expect(outcome.rackWon).toBe(true);
    expect(rules.phase).toBe("rack-won");
  });

  it("an early 8 loses, three fouls lose, a scratch gives ball-in-hand", () => {
    const early = new RulesEngine(1);
    expect(shot(early, { firstContact: 1, cushionAfterContact: true, potted: [8] }).rackLost).toBe(true);
    const fouls = new RulesEngine(1);
    expect(shot(fouls, { firstContact: 1, cushionAfterContact: true, potted: [0] }).ballInHand).toBe(true);
    expect(fouls.phase).toBe("ball-in-hand");
    fouls.confirmBallInHand();
    shot(fouls, { firstContact: null, cushionAfterContact: false, potted: [] });
    fouls.confirmBallInHand();
    expect(shot(fouls, { firstContact: 8, cushionAfterContact: true, potted: [] }).lossReason).toBe("three fouls");
  });
});

describe("bank-shot session: what is drawn matches the phase (final-evidence state mismatch)", () => {
  // Root cause pinned: the shot stayed "in flight" for ~7 s while the last ball crept
  // under 0.3 m/s (sub-pixel per frame), and the autopilot aimed and struck in one
  // frame so the cue was never drawn. Every in-flight second must now show a ball
  // moving at drawable speed, and the bot must hold a visible aim + draw-back.
  const DRAWABLE_SPEED = 0.2; // m/s: ~3 px/frame at the default camera
  it("while a shot is in flight, some ball moves at drawable speed in every 1 s window", () => {
    const session = createBankSession();
    let maxInFlightSecondStill = 0;
    let windowFrames = 0;
    let windowMoved = false;
    let shots = 0;
    for (let frame = 0; frame < 6000 && shots < 6; frame += 1) {
      const wasInFlight = session.inFlight;
      session.autopilotTick();
      session.stepFrame(1 / 60);
      if (wasInFlight && !session.inFlight) shots += 1;
      if (!session.inFlight || session.rules.phase !== "shooting") { windowFrames = 0; windowMoved = false; continue; }
      const fastest = Math.max(...session.sim.ballInfos().filter((b) => b.live).map((b) => b.speed));
      if (fastest > DRAWABLE_SPEED) windowMoved = true;
      windowFrames += 1;
      if (windowFrames === 60) {
        if (!windowMoved) maxInFlightSecondStill += 1;
        windowFrames = 0;
        windowMoved = false;
      }
      if (session.rules.phase.startsWith("rack-")) break;
    }
    expect(shots).toBeGreaterThan(0);
    expect(maxInFlightSecondStill).toBe(0);
  });

  it("the autopilot swings the cue onto its line and draws back over several frames before striking", () => {
    const session = createBankSession();
    session.cue.aimBy(-1.2); // start off-line so the swing is visible
    const angles: number[] = [];
    const charges: number[] = [];
    let frames = 0;
    while (!session.inFlight && frames < 240) {
      session.autopilotTick(1 / 60);
      if (!session.inFlight) { angles.push(session.cue.aimAngle); charges.push(session.cue.state().charge); }
      session.stepFrame(1 / 60);
      frames += 1;
    }
    expect(session.inFlight).toBe(true);
    expect(frames).toBeGreaterThan(20);
    expect(new Set(angles.map((a) => a.toFixed(3))).size).toBeGreaterThan(10);
    expect(Math.max(...charges)).toBeGreaterThan(0.3);
  });

  it("stepFrame runs real time: 1 s of 1/144 s frames advances the cue ball like 1 s of 1/60 s frames", () => {
    const travel = (hz: number) => {
      const session = createBankSession();
      session.cue.beginCharge();
      session.cue.updateCharge(0.4);
      expect(session.strike()).toBe(true);
      const p0 = session.sim.poses()[0]!.position;
      for (let i = 0; i < hz; i += 1) session.stepFrame(1 / hz);
      const p1 = session.sim.poses()[0]!.position;
      return Math.hypot(p1[0] - p0[0], p1[2] - p0[2]);
    };
    const at60 = travel(60);
    expect(at60).toBeGreaterThan(0.5);
    expect(Math.abs(travel(144) / at60 - 1)).toBeLessThan(0.03);
  });
});
