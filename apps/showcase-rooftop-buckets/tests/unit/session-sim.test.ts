// Rooftop Buckets simulation tests (lane l4): shot physics contact, the five-heat
// rules, win/fail, deterministic reset, the autoplay loop reaching a terminal
// state inside the harness budget, the drawn hoop matching the sim rim, and
// the shooter/defender clip choices (no frozen or bind-pose athlete).
import { describe, expect, it } from "vitest";
import { COURT_SPOTS, HOOP_BASE_POSITION } from "../../src/gameplay/court";
import { initialHoopState, updateHoop, type HoopState } from "../../src/gameplay/rim";
import { calculateLaunchVelocity, createBallAtSpot, stepBall, type BallState } from "../../src/gameplay/shot";
import { advanceHeat, BUZZER_SECONDS, heatConfig, heatProgress, initialBuzzerState, initialScoreState, recordShotOutcome, stepBuzzer, updateClocks, type GameScoreState } from "../../src/gameplay/scoring";
import { defenderClipFor, JUMP_SHOT_SECONDS, REACTION_SECONDS, RELEASE_SECONDS, shooterClipFor } from "../../src/gameplay/athletes";
import { AUTOPILOT_DRIBBLE_SECONDS, AUTOPILOT_GATHER_SECONDS, DRIBBLE_HAND_HEIGHT, dribbleBallHeight, stepAutopilot } from "../../src/gameplay/autopilot";
import { BALL_RADIUS } from "../../src/gameplay/hoop-sim";
import { BALL_ORIGIN_DROP, BALL_SCALE, HVAC_UNITS, WATER_TANKS, buildCrowd, crowdAt } from "../../src/scene";
import manifest from "../../aura.assets.json";

/** tests/browser/retired17-gameplay-evidence.spec.ts maxFrames for rooftop-buckets. */
const HARNESS_FRAME_BUDGET = 14_400;
const DT = 1 / 60;

/** Mirrors src/main.ts stepGame with the autopilot on (same modules, same order). */
function runAutoplay(maxFrames: number) {
  let score: GameScoreState = initialScoreState(1);
  let hoop: HoopState = initialHoopState(1);
  let spotIndex = 1;
  let ball: BallState = createBallAtSpot(COURT_SPOTS[spotIndex]!, false);
  let elapsed = 0;
  let rims = 0;
  let swishes = 0;
  const heatsReached = new Set<number>([1]);
  let frame = 0;
  let reactionTimer = 0;
  let held = 0;
  /** Frames the parked ball spent dribbling (not gathering, not in flight). */
  let dribbleFrames = 0;
  let parkedFrames = 0;
  let heldAtRelease: number[] = [];
  for (; frame < maxFrames; frame += 1) {
    if (score.state === "victory" || score.state === "game-over") break;
    elapsed += DT;
    reactionTimer = Math.max(0, reactionTimer - DT);
    if (!ball.inFlight && score.state === "playing") {
      parkedFrames += 1;
      if (score.madeSpotIds.includes(COURT_SPOTS[spotIndex]!.id)) {
        spotIndex = (spotIndex + 1) % COURT_SPOTS.length;
        ball = createBallAtSpot(COURT_SPOTS[spotIndex]!, score.heat === 5);
      }
      const step = stepAutopilot(held, reactionTimer, DT);
      held = step.heldSeconds;
      if (step.action === "dribble") dribbleFrames += 1;
      if (step.action === "release") {
        heldAtRelease.push(held);
        held = 0;
        const spot = COURT_SPOTS[spotIndex]!;
        const vel = calculateLaunchVelocity(spot, spot.sweetPower, 0, hoop);
        ball = { ...ball, vx: vel.vx, vy: vel.vy, vz: vel.vz, inFlight: true, settled: false, flightTimer: 0 };
      }
    }
    if (score.state === "heat-cleared") {
      score = advanceHeat(score);
      heatsReached.add(score.heat);
      if (score.heat === 2) spotIndex = 0;
      hoop = initialHoopState(score.heat);
      ball = createBallAtSpot(COURT_SPOTS[spotIndex]!, score.heat === 5);
    }
    hoop = updateHoop(hoop, score.heat, elapsed, COURT_SPOTS[spotIndex]!.x);
    if (ball.inFlight) {
      const { ball: next, events } = stepBall(ball, hoop, DT);
      ball = next;
      if (events.clankedRim) rims += 1;
      if (events.swishedNet) swishes += 1;
      if (events.settled) {
        const spot = COURT_SPOTS[spotIndex]!;
        const { state } = recordShotOutcome(score, ball.result ?? "brick", spot.points, score.heat === 5, spot.id);
        score = state;
        reactionTimer = REACTION_SECONDS;
        if (score.state === "playing") ball = createBallAtSpot(spot, score.heat === 5);
      }
    }
    const { state: clocked, event } = updateClocks(score, DT, ball.inFlight);
    score = clocked;
    if (event.isClockViolation && score.state === "playing") ball = createBallAtSpot(COURT_SPOTS[spotIndex]!, score.heat === 5);
  }
  heldAtRelease = heldAtRelease.slice();
  return { score, frame, rims, swishes, heatsReached, dribbleFrames, parkedFrames, heldAtRelease };
}

describe("rooftop-buckets shot physics", () => {
  it("a sweet-power free throw flies, reaches the rim plane and settles with a result", () => {
    const spot = COURT_SPOTS[1]!;
    const hoop = initialHoopState(1);
    const vel = calculateLaunchVelocity(spot, spot.sweetPower, 0, hoop);
    let ball: BallState = { ...createBallAtSpot(spot, false), vx: vel.vx, vy: vel.vy, vz: vel.vz, inFlight: true, settled: false, flightTimer: 0 };
    let apex = 0;
    let frames = 0;
    while (ball.inFlight && frames < 600) {
      ball = stepBall(ball, hoop, DT).ball;
      apex = Math.max(apex, ball.y);
      frames += 1;
    }
    expect(ball.inFlight).toBe(false);
    expect(apex).toBeGreaterThan(HOOP_BASE_POSITION.y);
    expect(ball.result).not.toBeNull();
  });
});

describe("rooftop-buckets rules: heats, win and fail", () => {
  it("heat 1 clears at 6 points and the clock running out ends the session", () => {
    let s = initialScoreState(1);
    for (let i = 0; i < 3; i += 1) s = recordShotOutcome(s, "swish", 2, false, 2).state;
    expect(s.score).toBeGreaterThanOrEqual(heatConfig(1).target);
    expect(s.state).toBe("heat-cleared");
    let fail = initialScoreState(1);
    let over = false;
    for (let t = 0; t < heatConfig(1).duration + 2 && !over; t += 0.5) {
      const r = updateClocks(fail, 0.5, false);
      fail = r.state;
      over = r.event.isGameOver;
    }
    expect(over).toBe(true);
    expect(fail.state).toBe("game-over");
  });

  it("the gold ball in heat 5 wins the session", () => {
    let s = initialScoreState(5);
    const { state, event } = recordShotOutcome(s, "swish", 2, true, 2);
    s = state;
    expect(event.isGoldWin).toBe(true);
    expect(s.state).toBe("victory");
  });

  it("reset is deterministic: two fresh sessions are identical", () => {
    expect(initialScoreState(1)).toEqual(initialScoreState(1));
    expect(initialHoopState(1)).toEqual(initialHoopState(1));
  });
});

describe("rooftop-buckets autoplay", () => {
  it("reaches victory or game over under the harness budget, deterministically, with real contacts", () => {
    const run = runAutoplay(HARNESS_FRAME_BUDGET);
    expect(["victory", "game-over"]).toContain(run.score.state);
    console.info(`[rooftop-buckets] autoplay ${run.score.state} at frame ${run.frame} (budget ${HARNESS_FRAME_BUDGET}), heats ${[...run.heatsReached].join(",")}, makes ${run.score.makes}, rims ${run.rims}`);
    expect(run.frame).toBeLessThan(HARNESS_FRAME_BUDGET);
    expect(run.score.makes + run.score.misses).toBeGreaterThan(0);
    const again = runAutoplay(HARNESS_FRAME_BUDGET);
    expect(again.frame).toBe(run.frame);
    expect(again.score).toEqual(run.score);
  });

  it("the autopilot dribbles and gathers before every release, so the shooter is never frozen between shots", () => {
    // Root cause of the frozen 50 ms burst: the autopilot released on the step the ball
    // was re-spotted, so the ball was in the air almost all the time and the shooter held
    // the clamped release pose with nothing in hand.
    const run = runAutoplay(HARNESS_FRAME_BUDGET);
    expect(run.score.state).toBe("victory");
    expect(run.heldAtRelease.length).toBeGreaterThan(5);
    for (const held of run.heldAtRelease) expect(held).toBeGreaterThanOrEqual(AUTOPILOT_DRIBBLE_SECONDS + AUTOPILOT_GATHER_SECONDS - 1e-9);
    // Between shots the parked ball is mostly dribbling (the rest is reaction and gather).
    expect(run.dribbleFrames / run.parkedFrames).toBeGreaterThan(0.25);
    expect(stepAutopilot(0, 0.5, DT).action).toBe("wait");
    expect(stepAutopilot(0, 0, DT).action).toBe("dribble");
    expect(stepAutopilot(AUTOPILOT_DRIBBLE_SECONDS + 0.1, 0, DT).action).toBe("gather");
    expect(stepAutopilot(AUTOPILOT_DRIBBLE_SECONDS + AUTOPILOT_GATHER_SECONDS, 0, DT).action).toBe("release");
  });

  it("the dribbled ball bounces between the deck and the hand and moves every 50 ms", () => {
    expect(dribbleBallHeight(0)).toBeCloseTo(DRIBBLE_HAND_HEIGHT, 6);
    let lo = Infinity, hi = -Infinity;
    for (let t = 0; t < 2; t += 0.05) {
      const y = dribbleBallHeight(t);
      lo = Math.min(lo, y); hi = Math.max(hi, y);
      expect(Math.abs(dribbleBallHeight(t + 0.05) - y)).toBeGreaterThan(0.01);
    }
    expect(lo).toBeLessThan(BALL_RADIUS + 0.05);
    expect(hi).toBeGreaterThan(DRIBBLE_HAND_HEIGHT - 0.05);
  });
});

describe("rooftop-buckets ball and HUD (signature frame shows the ball; SCORE counts the session)", () => {
  it("the ball GLB is already 0.24 m, so it draws at world scale 1 and matches the solver radius", () => {
    // The scene used scale 0.24 on an already-regulation GLB: a 5.8 cm ball no frame could show.
    const ball = (manifest as { assets: { id: string; bounds: number[]; boundsMetadata: { min: number[] } }[] }).assets.find((a) => a.id === "rooftopBall")!;
    const drawnDiameter = Math.max(...ball.bounds) * BALL_SCALE;
    expect(drawnDiameter).toBeCloseTo(BALL_RADIUS * 2, 2);
    // The GLB origin sits at the bottom of the ball; the drawn centre lands on the solver centre.
    expect(ball.boundsMetadata.min[1]).toBe(0);
    expect(BALL_ORIGIN_DROP).toBeCloseTo(Math.max(...ball.bounds) / 2, 3);
  });

  it("heat progress uses each heat's own objective, and the session score banks across heats", () => {
    let s = initialScoreState(2);
    s = recordShotOutcome(s, "swish", 2, false, 1).state;
    expect(s.score).toBe(2);
    expect(heatProgress(s)).toEqual({ value: 1, target: 3, unit: "spots" });
    let banked = 0;
    let h = initialScoreState(1);
    for (let i = 0; i < 3; i += 1) h = recordShotOutcome(h, "swish", 2, false, 2).state;
    expect(h.state).toBe("heat-cleared");
    banked += h.score;
    h = advanceHeat(h);
    // advanceHeat starts each heat's score at 0: the HUD shows banked + heat score.
    expect(h.score).toBe(0);
    expect(banked + h.score).toBe(6);
    expect(heatProgress(initialScoreState(5))).toEqual({ value: 0, target: 1, unit: "gold" });
  });
});

describe("rooftop-buckets presentation contracts", () => {
  it("the procedural rooftop plant (tanks, HVAC) stands off the court and outside every shot lane", () => {
    const props = [...WATER_TANKS.map(([x, z]) => [x, z] as const), ...HVAC_UNITS.map(([x, z]) => [x, z] as const)];
    for (const [x, z] of props) expect(Math.abs(x) > 8.6 || z < -4.4).toBe(true);
    for (const [x, z] of props) for (const spot of COURT_SPOTS) {
      // Lane from each spot to the game rim never passes within 2 m of a rooftop prop.
      const t = Math.max(0, Math.min(1, ((x - spot.x) * (HOOP_BASE_POSITION.x - spot.x) + (z - spot.z) * (HOOP_BASE_POSITION.z - spot.z)) / ((HOOP_BASE_POSITION.x - spot.x) ** 2 + (HOOP_BASE_POSITION.z - spot.z) ** 2)));
      const px = spot.x + (HOOP_BASE_POSITION.x - spot.x) * t;
      const pz = spot.z + (HOOP_BASE_POSITION.z - spot.z) * t;
      expect(Math.hypot(x - px, z - pz)).toBeGreaterThan(2);
    }
  });

  it("the varied crowd differs fan to fan in size, colour and pose", () => {
    const crowd = buildCrowd();
    expect(crowd.bodies.length).toBeGreaterThan(25);
    expect(new Set(crowd.shirts).size).toBeGreaterThan(5);
    expect(new Set(crowd.skins).size).toBeGreaterThan(3);
    expect(new Set(crowd.bodies.map((b) => b.scale[1].toFixed(2))).size).toBeGreaterThan(10);
    expect(new Set(crowd.bodies.map((b) => (b.rotation?.[1] ?? 0).toFixed(2))).size).toBeGreaterThan(10);
    // Fans bob on their own phases: across any 50 ms most of them move.
    const a = crowdAt(crowd, 4.0), b = crowdAt(crowd, 4.05);
    const moved = a.heads.filter((h, k) => Math.hypot(h.position[0] - b.heads[k]!.position[0], h.position[1] - b.heads[k]!.position[1]) > 0.002).length;
    expect(moved / a.heads.length).toBeGreaterThan(0.5);
  });

  it("every spot's sweet power drops the shot in the open and pressure heats", () => {
    for (const heat of [1, 3]) {
      for (const spot of COURT_SPOTS) {
        let hoop = updateHoop(initialHoopState(heat), heat, 1, spot.x);
        const v = calculateLaunchVelocity(spot, spot.sweetPower, 0, hoop);
        let ball: BallState = { ...createBallAtSpot(spot, false), vx: v.vx, vy: v.vy, vz: v.vz, inFlight: true, settled: false, flightTimer: 0 };
        let t = 1;
        for (let f = 0; f < 900 && ball.inFlight; f += 1) {
          t += DT;
          hoop = updateHoop(hoop, heat, t, spot.x);
          ball = stepBall(ball, hoop, DT).ball;
        }
        expect(["swish", "rim-in", "bank"], `heat ${heat} spot ${spot.id}`).toContain(ball.result);
      }
    }
  });

  it("the shooter always plays a real clip: dribble, jump shot, release, celebrate, disappointment", () => {
    const base = { inFlight: false, flightTime: 0, charging: false, reactionTimer: 0, reactionMade: false, terminal: null } as const;
    expect(shooterClipFor(base).clip).toBe("dribble");
    expect(shooterClipFor({ ...base, charging: true }).clip).toBe("dribble");
    expect(shooterClipFor({ ...base, inFlight: true, flightTime: 0.1 }).clip).toBe("jumpShot");
    expect(shooterClipFor({ ...base, inFlight: true, flightTime: JUMP_SHOT_SECONDS + 0.1 }).clip).toBe("release");
    // A long flight never holds the clamped last release frame.
    expect(shooterClipFor({ ...base, inFlight: true, flightTime: JUMP_SHOT_SECONDS + RELEASE_SECONDS + 0.1 }).clip).toBe("rebound");
    expect(shooterClipFor({ ...base, reactionTimer: 1, reactionMade: true }).clip).toBe("celebrate");
    expect(shooterClipFor({ ...base, reactionTimer: 1, reactionMade: false }).clip).toBe("disappointment");
    expect(shooterClipFor({ ...base, terminal: "victory" }).clip).toBe("celebrate");
    expect(shooterClipFor({ ...base, terminal: "game-over" }).clip).toBe("disappointment");
  });

  it("the defender slides, contests, blocks and rebounds from the hoop telegraph", () => {
    expect(defenderClipFor("inactive", false).clip).toBe("defensiveSlide");
    expect(defenderClipFor("windup", false).clip).toBe("contest");
    expect(defenderClipFor("contest", true).clip).toBe("jumpBlock");
    expect(defenderClipFor("recover", true).clip).toBe("rebound");
  });
});

describe("rooftop-buckets finale buzzer (signature: swish on the gold ball as the buzzer sounds)", () => {
  it("sounds on the exact step the gold ball swishes in heat 5, holds for BUZZER_SECONDS, then stops", () => {
    let hoop = initialHoopState(5);
    const spot = COURT_SPOTS[1]!;
    let ball = createBallAtSpot(spot, true);
    const vel = calculateLaunchVelocity(spot, spot.sweetPower, 0, hoop);
    ball = { ...ball, vx: vel.vx, vy: vel.vy, vz: vel.vz, inFlight: true, settled: false, flightTimer: 0 };
    let buzzer = initialBuzzerState();
    let elapsed = 0, firedAt = -1, scoredAt = -1, resultAtFire: string | null = null, soundingSteps = 0;
    for (let f = 0; f < 600 && ball.inFlight; f += 1) {
      elapsed += DT;
      hoop = updateHoop(hoop, 5, elapsed, spot.x);
      const had = ball.hasScored;
      ball = stepBall(ball, hoop, DT).ball;
      if (!had && ball.hasScored) scoredAt = f;
      const step = stepBuzzer(buzzer, 5, ball.isGold && !had && ball.hasScored, false, DT);
      buzzer = step.buzzer;
      if (step.fired) { firedAt = f; resultAtFire = ball.result; }
      if (buzzer.sounding) soundingSteps += 1;
      if (f < scoredAt || scoredAt < 0) expect(buzzer.sounding).toBe(false);
    }
    expect(scoredAt).toBeGreaterThan(0);
    expect(firedAt).toBe(scoredAt);
    expect(resultAtFire).toBe("swish");
    let n = 0;
    while (buzzer.sounding && n < 600) { buzzer = stepBuzzer(buzzer, 5, false, false, DT).buzzer; n += 1; if (buzzer.sounding) soundingSteps += 1; }
    // Sounding from the fire step until BUZZER_SECONDS have elapsed (one-step tolerance).
    expect(Math.abs(soundingSteps * DT - BUZZER_SECONDS)).toBeLessThanOrEqual(DT + 1e-9);
    expect(stepBuzzer(buzzer, 5, true, true, DT).fired).toBe(false); // once per session
  });
  it("never sounds before the finale, and sounds when the finale clock runs out", () => {
    for (let heat = 1; heat < 5; heat += 1) expect(stepBuzzer(initialBuzzerState(), heat, true, true, DT).fired).toBe(false);
    let s = initialScoreState(5);
    let buzzer = initialBuzzerState();
    let fired = false;
    for (let f = 0; f < 60 * 20 && !fired; f += 1) {
      const { state, event } = updateClocks(s, DT, false);
      const step = stepBuzzer(buzzer, s.heat, false, event.isGameOver || event.isGoldWin, DT);
      s = state; buzzer = step.buzzer; fired = step.fired;
    }
    expect(fired).toBe(true);
    expect(s.state).toBe("game-over");
  });
});
