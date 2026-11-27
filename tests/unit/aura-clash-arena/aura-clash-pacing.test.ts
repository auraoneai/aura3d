// Pacing contract for the Parapet Duel ?autoplay=1 round: a seeded round is a fight of several exchanges at a human
// pace (not a 7 s rush), and neither fighter's body sits in a frozen pose before the KO.
import { describe, expect, it } from "vitest";
import { createFightingGameKit } from "@aura3d/engine";
import type { FightingGameSnapshot } from "@aura3d/engine";
import { FIGHT_ACTIONS, auraClashAutopilotWants, createAuraClashAutopilot } from "../../../apps/aura-clash-showcase/src/v2/autopilot";
import { AuraClashFighterAnimation } from "../../../apps/aura-clash-showcase/src/v2/scene/fighter-animation";

const CLIPS = { idle: "idle", walk: "walk", run: "run", air: "air", down: "down", guard: "guard", light: "lightPunch", heavy: "heavyStrike", special: "attack", hurt: "hit", ko: "death" };
/** boot.ts ROUND_SECONDS. */
const ROUND_FRAMES = 99 * 60;

function seeded(seed: number): () => number {
  let r = seed >>> 0;
  return () => {
    r = (r + 0x6d2b79f5) >>> 0;
    let t = r;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface RoundTrace {
  readonly frames: number;
  readonly locked: boolean;
  readonly hits: number;
  readonly hitFrames: readonly number[];
  readonly exchanges: number;
  readonly frozenRuns: { readonly p1: number; readonly p2: number };
  readonly final: FightingGameSnapshot;
  readonly hash: string;
}

/** The boot.ts frame order: autopilot wants -> kit.update -> consume events -> clip drive. */
function playRound(seed: number): RoundTrace {
  const kit = createFightingGameKit({ playerId: "p1", opponentId: "p2", opponentAi: true, stage: { width: 6.8 }, autoListen: false, random: seeded(seed) });
  const bot = createAuraClashAutopilot();
  const anims = { p1: new AuraClashFighterAnimation("p1", "/unit-rig.glb", CLIPS), p2: new AuraClashFighterAnimation("p2", "/unit-rig.glb", CLIPS) };
  let snap = kit.snapshot();
  let hits = 0;
  const hitFrames: number[] = [];
  const lastPose = { p1: "", p2: "" };
  const still = { p1: 0, p2: 0 };
  const frozenRuns = { p1: 0, p2: 0 };
  const hash: string[] = [];
  let frame = 0;
  for (; frame < ROUND_FRAMES; frame += 1) {
    const wants = auraClashAutopilotWants(snap, bot);
    for (const action of FIGHT_ACTIONS) kit.input.setAction(action, wants[action]);
    snap = kit.update(1 / 60);
    const damage: Partial<Record<"p1" | "p2", number>> = {};
    for (const ev of kit.combat.consumeEvents()) {
      if (ev.type === "hit") { hits += 1; hitFrames.push(frame); if (ev.targetId === "p1" || ev.targetId === "p2") damage[ev.targetId] = ev.damage ?? 0; }
    }
    const health = (id: string) => snap.combat.actors.find((a) => a.id === id)?.health ?? 100;
    anims.p1.update(1 / 60, { state: snap.states.player, health: health("p1"), grounded: snap.player.grounded, x: snap.player.position[0], lastHitDamage: damage.p1 });
    anims.p2.update(1 / 60, { state: snap.states.opponent, health: health("p2"), grounded: snap.opponent.grounded, x: snap.opponent.position[0], lastHitDamage: damage.p2 });
    if (snap.combat.roundLocked) break;
    // A body is frozen when its pose does not change for 3 consecutive frames (one 50 ms burst pair).
    for (const id of ["p1", "p2"] as const) {
      const pose = JSON.stringify(anims[id].pose);
      still[id] = pose === lastPose[id] ? still[id] + 1 : 0;
      if (still[id] >= 3) frozenRuns[id] += 1;
      lastPose[id] = pose;
    }
    if (frame % 30 === 0) hash.push(`${snap.player.position[0].toFixed(4)},${snap.opponent.position[0].toFixed(4)},${snap.combat.actors.map((a) => a.health).join("/")}`);
  }
  return { frames: frame, locked: snap.combat.roundLocked, hits, hitFrames, exchanges: bot.exchanges, frozenRuns, final: snap, hash: hash.join("|") };
}

describe("parapet duel seeded autoplay round", () => {
  const seeds = [0xc1a5, 1, 2, 7, 42, 99];

  it("lasts at least 20 s, reaches the KO before the clock, and is made of several exchanges", () => {
    for (const seed of seeds) {
      const round = playRound(seed);
      expect(round.locked, `seed ${seed}`).toBe(true);
      expect(Math.min(...round.final.combat.actors.map((a) => a.health)), `seed ${seed}`).toBeLessThanOrEqual(0);
      expect(round.frames / 60, `seed ${seed} round seconds`).toBeGreaterThanOrEqual(20);
      expect(round.frames, `seed ${seed}`).toBeLessThan(ROUND_FRAMES);
      expect(round.exchanges, `seed ${seed} exchanges`).toBeGreaterThanOrEqual(4);
      expect(round.hits, `seed ${seed}`).toBeGreaterThanOrEqual(8);
      // Hits come in separated exchanges: at least four gaps of 1.5 s+ between consecutive hits.
      const gaps = round.hitFrames.slice(1).map((f, i) => f - round.hitFrames[i]!).filter((g) => g >= 90);
      expect(gaps.length, `seed ${seed} exchange gaps`).toBeGreaterThanOrEqual(4);
    }
  });

  it("neither fighter sits in a frozen pose at any point before the KO", () => {
    for (const seed of seeds) {
      const round = playRound(seed);
      expect(round.frozenRuns, `seed ${seed}`).toEqual({ p1: 0, p2: 0 });
    }
  });

  it("the same seed replays the same fight", () => {
    const a = playRound(0xc1a5);
    const b = playRound(0xc1a5);
    expect(a.frames).toBe(b.frames);
    expect(a.hash).toBe(b.hash);
  });
});
