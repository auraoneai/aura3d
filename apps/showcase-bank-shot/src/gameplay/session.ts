/**
 * Bank Shot session loop: one frame of play over the table sim, the rules engine
 * and the cue controller. Shared by the browser frame loop, the QA `stepFrames`
 * hook and the headless unit tests, so all three advance the same state.
 *
 * Physics steps every frame, not only while a shot is in flight: a shot
 * resolves once every ball is under REST_SPEED, and the table keeps settling
 * afterwards so the next shot is never blocked by a ball that is still
 * creeping. Pots that land after resolution count toward the next shot record.
 */
import { CueController, type StrikeCommand } from "./cue";
import { RulesEngine, type ShotOutcome, type ShotRecord } from "./rules";
import {
  BALL_RADIUS,
  CUE_SPOT,
  POCKET_CENTERS,
  createTableSimulation,
  createTableSimulationAsync,
  hashString,
  type BallInfo,
  type ImpactEvent,
  type PotEvent,
  type ShotFactEvent,
  type TableSimulation
} from "./table";

/** Same speed `cueAtRest()` uses: a shot only resolves when the next one is allowed. */
export const REST_SPEED = 0.05;
/** Frames every ball must stay under REST_SPEED before the shot resolves. */
export const REST_FRAMES = 18;
/** Hard cap (15 s) so a ball that never sleeps cannot hold the turn forever. */
export const MAX_SHOT_FRAMES = 900;
/** Fixed physics step (s). `stepFrame(dt)` runs as many of these as real time owes. */
export const FIXED_STEP = 1 / 60;
/** Most fixed steps one display frame may run (a long hitch drops time instead of spiralling). */
export const MAX_STEPS_PER_FRAME = 6;
/** Autopilot aim swing: seconds the bot takes to turn the cue onto its line (eased). */
export const AUTOPILOT_AIM_SECONDS = 0.4;
/** Autopilot settle on the line before the draw-back starts (s). */
export const AUTOPILOT_HOLD_SECONDS = 0.05;
/** Autopilot draw-back runs this many times faster than a held Space bar (a full draw in ~0.4 s). */
export const AUTOPILOT_DRAW_RATE = 2.75;

export interface BankSessionHooks {
  onStrike?(command: StrikeCommand): void;
  onShotFact?(fact: ShotFactEvent): void;
  onImpact?(impact: ImpactEvent): void;
  onPot?(pot: PotEvent): void;
  onOutcome?(outcome: ShotOutcome, record: ShotRecord & { readonly hash: string }): void;
  onClockExpired?(): void;
}

export interface AutopilotShot {
  readonly angle: number;
  readonly power: number;
  readonly target: number | null;
  readonly pocket: string | null;
}

export interface BankSession {
  readonly sim: TableSimulation;
  readonly rules: RulesEngine;
  readonly cue: CueController;
  readonly ghost: { x: number; z: number };
  readonly inFlight: boolean;
  readonly shootingFrames: number;
  readonly lastShotRecord: (ShotRecord & { readonly hash: string }) | null;
  readonly pendingPots: readonly number[];
  /** Aiming, no shot in flight, and the whole table at rest. */
  canStrike(): boolean;
  /** Strike with the cue controller's current release command. */
  strike(): boolean;
  /**
   * One display frame of `dtSeconds` real time: accumulates it and runs one fixed
   * 1/60 s physics step (with shot resolution) per FIXED_STEP owed, at most
   * MAX_STEPS_PER_FRAME, then sets the sim's render interpolation alpha. A call
   * with dt = 1/60 runs exactly one step.
   */
  stepFrame(dtSeconds: number): void;
  /** Leftover accumulator as a fraction of a fixed step (0..1): the render interpolation alpha. */
  readonly alpha: number;
  /** Place the cue ball at the ghost spot (or the nearest free spot) during ball-in-hand. */
  placeBallInHand(): boolean;
  /** Computer player: places ball-in-hand, or swings the cue onto its line, draws back and strikes over several frames. */
  autopilotTick(dtSeconds?: number): AutopilotShot | null;
  /** After rack-won: next rack, or full rerack once the session is complete. After rack-lost: rerack. */
  continueAfterRack(): void;
  /** R key: full session reset. */
  reset(): void;
}

const TWO_R = BALL_RADIUS * 2;

function segmentClear(ax: number, az: number, bx: number, bz: number, balls: readonly BallInfo[], skip: ReadonlySet<number>): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  for (const ball of balls) {
    if (!ball.live || skip.has(ball.number)) continue;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((ball.x - ax) * dx + (ball.z - az) * dz) / len2)) : 0;
    if (Math.hypot(ax + dx * t - ball.x, az + dz * t - ball.z) < TWO_R + 0.004) return false;
  }
  return true;
}

/**
 * Ghost-ball shot choice: for every legal target and pocket, aim the cue at the
 * spot that sends the target straight at the pocket, keep the ones with a clear
 * line and a cut under 65 degrees, and take the easiest. Falls back to a firm
 * straight hit on the nearest legal ball, which still makes a legal contact.
 */
export function chooseAutopilotShot(sim: TableSimulation, legal: readonly number[]): AutopilotShot | null {
  const balls = sim.ballInfos();
  const cue = balls.find((ball) => ball.number === 0 && ball.live);
  if (!cue) return null;
  let best: (AutopilotShot & { readonly cost: number }) | null = null;
  for (const target of balls) {
    if (!target.live || target.number === 0 || !legal.includes(target.number)) continue;
    for (const pocket of POCKET_CENTERS) {
      const px = pocket.x - target.x;
      const pz = pocket.z - target.z;
      const pocketDistance = Math.hypot(px, pz);
      if (pocketDistance < 1e-6) continue;
      const ux = px / pocketDistance;
      const uz = pz / pocketDistance;
      const gx = target.x - ux * TWO_R;
      const gz = target.z - uz * TWO_R;
      const cx = gx - cue.x;
      const cz = gz - cue.z;
      const cueDistance = Math.hypot(cx, cz);
      if (cueDistance < 1e-6) continue;
      const cut = Math.acos(Math.max(-1, Math.min(1, (cx * ux + cz * uz) / cueDistance)));
      if (cut > (65 * Math.PI) / 180) continue;
      const skipCue = new Set([0, target.number]);
      if (!segmentClear(cue.x, cue.z, gx, gz, balls, skipCue)) continue;
      if (!segmentClear(target.x, target.z, pocket.x, pocket.z, balls, skipCue)) continue;
      const cost = cut * 1.6 + cueDistance * 0.35 + pocketDistance * 0.5;
      if (!best || cost < best.cost) {
        const power = Math.min(0.92, Math.max(0.38, 0.3 + 0.2 * (cueDistance + pocketDistance) + cut * 0.25));
        best = { angle: Math.atan2(cz, cx), power, target: target.number, pocket: pocket.id, cost };
      }
    }
  }
  if (best) return { angle: best.angle, power: best.power, target: best.target, pocket: best.pocket };
  let nearest: BallInfo | null = null;
  for (const ball of balls) {
    if (!ball.live || ball.number === 0 || !legal.includes(ball.number)) continue;
    if (!nearest || Math.hypot(ball.x - cue.x, ball.z - cue.z) < Math.hypot(nearest.x - cue.x, nearest.z - cue.z)) nearest = ball;
  }
  if (!nearest) return null;
  return { angle: Math.atan2(nearest.z - cue.z, nearest.x - cue.x), power: 0.8, target: nearest.number, pocket: null };
}

export async function createBankSessionAsync(hooks: BankSessionHooks = {}): Promise<BankSession> {
  const sim = await createTableSimulationAsync();
  return createBankSession(hooks, sim);
}

export function createBankSession(hooks: BankSessionHooks = {}, preloadedSim?: TableSimulation): BankSession {
  const sim = preloadedSim ?? createTableSimulation();
  const rules = new RulesEngine(1);
  const cue = new CueController();
  const ghost = { x: CUE_SPOT[0], z: CUE_SPOT[1] };
  let inFlight = false;
  let restFrames = 0;
  let shootingFrames = 0;
  let pots: number[] = [];
  let lastShotRecord: (ShotRecord & { readonly hash: string }) | null = null;
  // Autopilot stroke in progress: the chosen shot, where the swing started, frames into it.
  let stroke: { readonly shot: AutopilotShot; readonly fromAngle: number; t: number } | null = null;
  let accumulator = 0;

  const drainEvents = (): void => {
    for (const fact of sim.consumeShotFactEvents()) hooks.onShotFact?.(fact);
    for (const impact of sim.consumeImpacts()) hooks.onImpact?.(impact);
    for (const pot of sim.consumePotEvents()) {
      pots.push(pot.ball);
      hooks.onPot?.(pot);
    }
  };

  const freeGhostSpot = (): void => {
    if (sim.canPlaceCue(ghost.x, ghost.z)) return;
    for (let radius = 0.05; radius <= 0.8; radius += 0.05) {
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) {
        const x = CUE_SPOT[0] + Math.cos(a) * radius;
        const z = CUE_SPOT[1] + Math.sin(a) * radius;
        if (sim.canPlaceCue(x, z)) {
          ghost.x = x;
          ghost.z = z;
          return;
        }
      }
    }
  };

  const resolve = (): void => {
    const facts = sim.shotFacts();
    const record: ShotRecord = { firstContact: facts.firstContact, cushionAfterContact: facts.cushionAfterContact, potted: [...pots] };
    lastShotRecord = { ...record, hash: hashString(JSON.stringify(record)) };
    const outcome = rules.resolveShot(record);
    rules.finishResolution();
    inFlight = false;
    pots = [];
    restFrames = 0;
    if (outcome.foul && !outcome.rackLost) {
      ghost.x = CUE_SPOT[0];
      ghost.z = CUE_SPOT[1];
      freeGhostSpot();
    }
    hooks.onOutcome?.(outcome, lastShotRecord);
  };

  const session: BankSession = {
    sim,
    rules,
    cue,
    ghost,
    get inFlight() { return inFlight; },
    get shootingFrames() { return shootingFrames; },
    get lastShotRecord() { return lastShotRecord; },
    get pendingPots() { return pots; },
    get alpha() { return accumulator / FIXED_STEP; },
    canStrike() {
      return rules.phase === "aiming" && !inFlight && sim.cueAtRest() && sim.allAtRest(REST_SPEED);
    },
    strike() {
      if (!session.canStrike()) {
        cue.cancelCharge();
        return false;
      }
      const command = cue.strike();
      if (!command || !rules.beginShot()) return false;
      if (!sim.strike(command.power, command.angle, command.spin)) {
        rules.finishResolution();
        return false;
      }
      inFlight = true;
      restFrames = 0;
      shootingFrames = 0;
      hooks.onStrike?.(command);
      return true;
    },
    stepFrame(dtSeconds: number) {
      const dt = Number.isFinite(dtSeconds) ? Math.max(0, dtSeconds) : 0;
      accumulator += dt;
      let steps = 0;
      // 1e-9 s slack so dt = 1/60 is always exactly one step despite float rounding.
      while (accumulator >= FIXED_STEP - 1e-9 && steps < MAX_STEPS_PER_FRAME) {
        accumulator = Math.max(0, accumulator - FIXED_STEP);
        steps += 1;
        sim.stepFixed(1);
        drainEvents();
        if (inFlight && rules.phase === "shooting") {
          shootingFrames += 1;
          restFrames = sim.allAtRest(REST_SPEED) ? restFrames + 1 : 0;
          if (restFrames >= REST_FRAMES || shootingFrames >= MAX_SHOT_FRAMES) resolve();
        }
      }
      if (accumulator >= FIXED_STEP) accumulator = 0;
      sim.interpolationAlpha = accumulator / FIXED_STEP;
      if (rules.tickClock(dt * 1000)) {
        inFlight = false;
        hooks.onClockExpired?.();
      }
    },
    placeBallInHand() {
      if (rules.phase !== "ball-in-hand") return false;
      if (!sim.canPlaceCue(ghost.x, ghost.z)) freeGhostSpot();
      if (!sim.restoreCueAt(ghost.x, ghost.z)) return false;
      return rules.confirmBallInHand();
    },
    autopilotTick(dtSeconds = FIXED_STEP) {
      if (inFlight) { stroke = null; return null; }
      if (rules.phase === "ball-in-hand") {
        stroke = null;
        if (sim.allAtRest(REST_SPEED)) session.placeBallInHand();
        return null;
      }
      if (!session.canStrike()) { stroke = null; return null; }
      if (!stroke) {
        const shot = chooseAutopilotShot(sim, rules.legalFirstContact());
        if (!shot) return null;
        cue.cancelCharge();
        stroke = { shot, fromAngle: cue.aimAngle, t: 0 };
      }
      const dt = Number.isFinite(dtSeconds) ? Math.min(0.1, Math.max(0, dtSeconds)) : FIXED_STEP;
      stroke.t += dt;
      const { shot, fromAngle } = stroke;
      let delta = shot.angle - fromAngle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      // 1) eased swing onto the line, 2) a short settle, 3) draw back to the shot's power, 4) strike.
      const t = Math.min(1, stroke.t / AUTOPILOT_AIM_SECONDS);
      const eased = t * t * (3 - 2 * t);
      let turn = fromAngle + delta * eased - cue.aimAngle;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      cue.aimBy(turn);
      if (stroke.t < AUTOPILOT_AIM_SECONDS + AUTOPILOT_HOLD_SECONDS) return null;
      if (!cue.charging) cue.beginCharge();
      cue.updateCharge(dt * AUTOPILOT_DRAW_RATE);
      if (cue.state().charge < Math.min(1, shot.power)) return null;
      stroke = null;
      return session.strike() ? shot : null;
    },
    continueAfterRack() {
      if (rules.phase === "rack-won" && !rules.sessionComplete) {
        if (rules.advanceRack() !== null) {
          sim.resetRack();
          inFlight = false;
          pots = [];
          stroke = null;
          return;
        }
      }
      session.reset();
    },
    reset() {
      rules.rerack();
      sim.resetRack();
      cue.cancelCharge();
      inFlight = false;
      pots = [];
      restFrames = 0;
      shootingFrames = 0;
      lastShotRecord = null;
      stroke = null;
      accumulator = 0;
      sim.interpolationAlpha = 0;
      ghost.x = CUE_SPOT[0];
      ghost.z = CUE_SPOT[1];
    }
  };
  return session;
}
