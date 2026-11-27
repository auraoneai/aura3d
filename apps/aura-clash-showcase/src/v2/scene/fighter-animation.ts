// apps/aura-clash-showcase/src/v2/scene/fighter-animation.ts — v2 clip drive.
// Wires the generated fighters to the fighting kit: `createFightingGameKit` owns the sim (bodies/combat/AI,
// advanced by `kit.update(dt)` in boot.ts); this module picks a clip per fighter from the kit snapshot and plays it
// through `createHumanoidAnimator` (PRD §4.2.5: lifelike bodies play real clips). The 13 clips are the paid
// HY-Motion dicts converted at $0 by scripts/build-motion-clips.ts into src/fighter-motion.generated.ts; the
// rig driver (`loadIdolHumanoid`) retargets the canonical pose onto each fighter's skinned GLB, and the pose is
// written with `setAnimationPose` (one skinned body per actor, M7). Walk time is distance-driven (M5).
import type { FightingGameSnapshot } from "@aura3d/engine";
import {
  createHumanoidAnimator,
  humanoidLocomotionTime,
  loadIdolHumanoid,
  sampleHumanoidClip,
  type HumanoidAnimator,
  type HumanoidDriver,
  type HumanoidPoseInput
} from "@aura3d/engine/animation";

// The public engine surface exports FightingGameSnapshot but not the
// FightingActorState alias, so derive the identical union from the snapshot.
type FightingActorState = FightingGameSnapshot["states"]["player"];
import { assets } from "../../aura-assets.route";
import { FIGHTER_CLIPS, type FighterClipName } from "../../fighter-motion.generated";
import {
  resolveAuraClashHurtClip,
  selectAuraClashHurtVariant,
  validateAuraClashClipMapReadiness,
  validateAuraClashClipReadiness,
  type AuraClashClipReadiness,
  type AuraClashFighterClipMap
} from "../../gameplay/animation/auraClashClipMaps";

/** Kit state → generated clip name (every value is a key of FIGHTER_CLIPS). */
const GENERATED_FIGHTER_CLIPS = {
  idle: "idle",
  walk: "walk",
  run: "run",
  air: "air",
  down: "down",
  guard: "guard",
  light: "lightPunch",
  heavy: "heavyStrike",
  special: "attack",
  hurt: "hit",
  hurtHeavy: "hit",
  ko: "death"
} as const satisfies AuraClashFighterClipMap;

/** Generated clip durations (seconds), read from the converted clips. */
export const AURA_CLASH_GENERATED_CLIP_DURATIONS: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(FIGHTER_CLIPS).map(([name, clip]) => [name, clip.duration])
);

/**
 * Seconds into the KO clip at which the body is down: the first sample where the hips have dropped 95% of the way to
 * their final height. The KO title rises after this, so the §6.1 signature shows the loser on the deck, not mid-fall.
 */
export const AURA_CLASH_KO_DOWN_SECONDS: number = (() => {
  const clip = FIGHTER_CLIPS[GENERATED_FIGHTER_CLIPS.ko];
  const hipsY = (t: number) => sampleHumanoidClip(clip, t, { loop: false }).hipsOffset?.[1] ?? 0;
  const start = hipsY(0);
  const end = hipsY(clip.duration);
  for (let t = 0; t <= clip.duration; t += 1 / clip.fps) {
    if (Math.abs(hipsY(t) - start) >= 0.95 * Math.abs(end - start)) return t;
  }
  return clip.duration;
})();

/** Rest hip height of a 1.8 m fighter (canonical humanoid ratio), for distance-driven walk time. */
const FIGHTER_HIP_HEIGHT = 1.8 * 0.53;

/**
 * Node yaw for a kit facing value (+1 right / -1 left). Both rigs share the
 * same authored forward, so ONE formula serves both fighters — opposite
 * facings must produce opposite yaws or the pair faces the same way.
 */
export function fighterYawForFacing(facing: number): number {
  return facing * Math.PI / 2;
}

/** Driver states: kit actor states plus hit/death presentation states. */
export type AuraClashFighterAnimState =
  | "idle" | "walk" | "run" | "air" | "down" | "guard" | "attack" | "hit" | "death" | "win";

export interface AuraClashFighterAnimInput {
  readonly state: FightingActorState;
  readonly health: number;
  readonly grounded: boolean;
  /** Body x this frame (metres), for distance-driven walk time. */
  readonly x?: number;
  /** True once the other fighter is knocked out while this one stands: plays the win clip and holds it. */
  readonly won?: boolean;
  /** Player-only: kit has no crouch actor state, so boot passes the raw input. */
  readonly crouch?: boolean;
  /** Damage of the most recent hit taken (combat event), for hurt severity. */
  readonly lastHitDamage?: number;
  /**
   * True when the stun this frame came from a blocked attack. The kit maps blockStun to the same "hitstun" actor
   * state as a clean hit, so boot passes the combat event's blocked signal separately; blocked reactions keep the
   * guard clip and ignore `lastHitDamage`.
   */
  readonly blocked?: boolean;
}

export interface AuraClashFighterAnimSnapshot {
  readonly fighterId: string;
  readonly bound: boolean;
  readonly state: AuraClashFighterAnimState;
  readonly activeClip: string | null;
  /** Clip-local playback time (the spec's motion probe). */
  readonly clipTime: number | null;
  readonly clipDuration: number | null;
  readonly loop: boolean;
  /** Clip whose pose was written to the skinned body this frame (null until the rig driver loads). */
  readonly appliedClipId: string | null;
  readonly readinessOk: boolean;
  readonly missingClips: readonly string[];
  readonly diagnostics: readonly string[];
  readonly lastError: string | null;
}

/** The slice of a runtime model handle this module writes. */
interface PoseTarget {
  setAnimationPose(pose: unknown): unknown;
}

const LOOPING_STATES: ReadonlySet<AuraClashFighterAnimState> = new Set([
  "idle", "walk", "run", "air", "guard"
]);

/**
 * Shortest guard hold (s). The kit's rival AI rolls its guard every frame, so a raw guard can last one frame; holding
 * the clip this long keeps the body from twitching idle -> guard -> idle (each switch repeats the last pose while the
 * cross-fade starts).
 */
const GUARD_MIN_HOLD_SECONDS = 0.25;
/**
 * Shortest idle hold (s) before walk can take over: one frame. The animator's cross-fade weight is 0 on the frame a
 * clip changes, so that frame repeats the previous pose; back-to-back switches (guard -> idle -> walk -> idle, as the
 * kit's states flip frame to frame) would otherwise repeat one pose for 3 frames. Idle always advances on clip time.
 */
const IDLE_MIN_HOLD_SECONDS = 0.03;

interface ActiveClip {
  readonly state: AuraClashFighterAnimState;
  readonly clip: FighterClipName;
  readonly fade: number;
  /** Seconds since this clip was started (driver clock, for one-shot latch). */
  elapsed: number;
}

export class AuraClashFighterAnimation {
  readonly animator: HumanoidAnimator<FighterClipName> = createHumanoidAnimator(FIGHTER_CLIPS);
  readonly readinessOk: boolean;
  readonly missingClips: readonly string[];
  private node: PoseTarget | null = null;
  private driver: HumanoidDriver | null = null;
  private active: ActiveClip = { state: "idle", clip: "idle", fade: 0, elapsed: 0 };
  private prevKitState: FightingActorState | null = null;
  private dead = false;
  /** The win clip has played once this round; the survivor then breathes on the idle loop instead of holding a frame. */
  private celebrated = false;
  private guardStun = false;
  private walked = 0;
  private lastX: number | null = null;
  /** Ground travel this frame (m); a "walk" with no travel (pinned at the stage edge) plays idle, not a frozen stride. */
  private stepTravel = 0;
  private lastPose: HumanoidPoseInput | null = null;
  private appliedClip: FighterClipName | null = null;
  private lastError: string | null = null;

  constructor(
    readonly fighterId: string,
    rigUrl: string,
    private readonly clips: AuraClashFighterClipMap
  ) {
    const readiness = validateAuraClashClipMapReadiness({ fighterId, clipMap: clips, availableClips: Object.keys(FIGHTER_CLIPS) });
    this.readinessOk = readiness.ok;
    this.missingClips = readiness.missingClips;
    // The driver is read from the rig's skin once per URL (cached); poses are written once it resolves.
    void loadIdolHumanoid(rigUrl)
      .then((driver) => { this.driver = driver; })
      .catch((err: unknown) => { this.lastError = err instanceof Error ? err.message : String(err); });
  }

  bind(node: PoseTarget): void {
    this.node = node;
  }

  /** Pose for this frame (canonical); exposed for unit tests. */
  get pose(): HumanoidPoseInput | null {
    return this.lastPose;
  }

  get current(): AuraClashFighterAnimState {
    return this.active.state;
  }

  get currentClip(): FighterClipName {
    return this.active.clip;
  }

  private start(state: AuraClashFighterAnimState, clip: string, fade: number): void {
    this.active = { state, clip: clip as FighterClipName, fade, elapsed: 0 };
  }

  private oneShotDone(): boolean {
    if (LOOPING_STATES.has(this.active.state)) return true;
    return this.active.elapsed >= (FIGHTER_CLIPS[this.active.clip]?.duration ?? 0.4);
  }

  private select(input: AuraClashFighterAnimInput): void {
    const prevKitState = this.prevKitState;
    this.prevKitState = input.state;
    const entered = (s: FightingActorState) => input.state === s && prevKitState !== s;

    // Death latches above everything, plays exactly once and holds its final frame (clamped sampling) until
    // health rises above 0 (round reset restores health).
    if (input.health <= 0) {
      if (!this.dead) {
        this.dead = true;
        this.start("death", this.clips.ko, 0.15);
      }
      return;
    }
    this.dead = false;
    if (input.won === true) {
      if (!this.celebrated) {
        this.celebrated = true;
        this.start("win", "win", 0.25);
      } else if (this.active.state === "win" && this.oneShotDone()) {
        this.start("idle", this.clips.idle, 0.3);
      }
      return;
    }
    this.celebrated = false;
    if (this.active.state === "win") this.start("idle", this.clips.idle, 0.2);

    if (input.state !== "hitstun") this.guardStun = false;
    else if (input.blocked === true) this.guardStun = true;

    // Hit reaction on entering hitstun (severity from damage + grounded); blocked stun keeps the guard clip.
    if (entered("hitstun")) {
      if (this.guardStun) {
        this.start("guard", this.clips.guard, 0.05);
        return;
      }
      const variant = selectAuraClashHurtVariant(input.lastHitDamage ?? 0, input.grounded);
      this.start("hit", resolveAuraClashHurtClip(this.clips, variant, false), 0.05);
      return;
    }
    // Attacks are one-frame kit pulses; start on entry, latch till done.
    if (entered("light") || entered("heavy") || entered("special")) {
      if (this.active.state !== "hit" || this.oneShotDone()) {
        this.start("attack", this.clips[input.state as "light" | "heavy" | "special"], 0.05);
      }
      return;
    }
    if (!this.oneShotDone()) return; // let attack/hit clips finish

    const desired: { state: AuraClashFighterAnimState; clip: string } =
      input.state === "hitstun" && this.guardStun ? { state: "guard", clip: this.clips.guard }
      : input.state === "guard" ? { state: "guard", clip: this.clips.guard }
      : input.state === "jump" ? { state: "air", clip: this.clips.air }
      : input.state === "dash" ? { state: "run", clip: this.clips.run }
      : input.crouch === true && input.grounded ? { state: "down", clip: this.clips.down }
      : input.state === "walk" && (input.x === undefined || this.stepTravel > 1e-4) ? { state: "walk", clip: this.clips.walk }
      : { state: "idle", clip: this.clips.idle };
    // A guard that just went up holds briefly before footwork takes over again (hit and attack entries above still cut it).
    if (this.active.state === "guard" && desired.state !== "guard" && this.active.elapsed < GUARD_MIN_HOLD_SECONDS) return;
    if (this.active.state === "idle" && desired.state === "walk" && this.active.elapsed < IDLE_MIN_HOLD_SECONDS) return;
    if (this.active.clip !== desired.clip) this.start(desired.state, desired.clip, 0.12);
  }

  update(dt: number, input: AuraClashFighterAnimInput): void {
    if (input.x !== undefined) {
      this.stepTravel = this.lastX !== null ? Math.abs(input.x - this.lastX) : 0;
      if (this.lastX !== null) this.walked += this.stepTravel;
      this.lastX = input.x;
    }
    this.active.elapsed += Math.max(0, dt);
    this.select(input);
    const { clip, state, fade } = this.active;
    const loop = LOOPING_STATES.has(state);
    // Walk advances with ground distance so planted feet do not slide (M5); everything else on clip time.
    const pose = state === "walk"
      ? this.animator.update(dt, { clip, time: humanoidLocomotionTime(FIGHTER_CLIPS.walk, this.walked, FIGHTER_HIP_HEIGHT), fade })
      // One-shots play on the latch's own clock: the animator only restarts its clock on a change of clip, so a
      // repeated jab (same clip twice in a string) would otherwise sit clamped on the last frame while the latch waits.
      : loop ? this.animator.update(dt, { clip, loop, fade }) : this.animator.update(dt, { clip, time: this.active.elapsed, fade });
    this.lastPose = pose;
    if (this.driver && this.node) {
      try {
        this.node.setAnimationPose(this.driver.pose(pose));
        this.appliedClip = clip;
      } catch (err) {
        this.lastError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  snapshot(): AuraClashFighterAnimSnapshot {
    const clip = FIGHTER_CLIPS[this.active.clip];
    const loop = LOOPING_STATES.has(this.active.state);
    return {
      fighterId: this.fighterId,
      bound: this.node !== null && this.driver !== null,
      state: this.active.state,
      activeClip: this.active.clip,
      clipTime: loop ? this.animator.time % clip.duration : Math.min(this.active.elapsed, clip.duration),
      clipDuration: clip.duration,
      loop,
      appliedClipId: this.appliedClip,
      readinessOk: this.readinessOk,
      missingClips: this.missingClips,
      diagnostics: this.driver?.map.missing.map((role) => `HUMANOID_ROLE_MISSING: ${role}`) ?? [],
      lastError: this.lastError
    };
  }
}

export interface AuraClashFighterAnimations {
  readonly player: AuraClashFighterAnimation;
  readonly rival: AuraClashFighterAnimation;
  readonly readiness: AuraClashClipReadiness;
  bindNodes(playerNode: PoseTarget | null | undefined, rivalNode: PoseTarget | null | undefined): void;
  update(dt: number, snapshot: FightingGameSnapshot, extras?: {
    readonly playerCrouch?: boolean;
    readonly lastHitDamage?: Readonly<Partial<Record<"p1" | "p2", number>>>;
    readonly blocked?: Readonly<Partial<Record<"p1" | "p2", boolean>>>;
  }): void;
  snapshot(): { readonly p1: AuraClashFighterAnimSnapshot; readonly p2: AuraClashFighterAnimSnapshot; readonly readinessOk: boolean };
}

export function createAuraClashFighterAnimations(): AuraClashFighterAnimations {
  const player = new AuraClashFighterAnimation("p1", assets.clashJadeFighterA.url, GENERATED_FIGHTER_CLIPS);
  const rival = new AuraClashFighterAnimation("p2", assets.clashMagentaFighterA.url, GENERATED_FIGHTER_CLIPS);
  const clipNames = Object.keys(FIGHTER_CLIPS);
  const readiness = validateAuraClashClipReadiness({ playerAvailableClips: clipNames, rivalAvailableClips: clipNames });
  return {
    player, rival, readiness,
    bindNodes(playerNode, rivalNode) {
      if (playerNode) player.bind(playerNode);
      if (rivalNode) rival.bind(rivalNode);
    },
    update(dt, snapshot, extras = {}) {
      const actors = snapshot.combat.actors;
      const healthOf = (id: string) => actors.find((a) => a.id === id)?.health ?? 100;
      const h1 = healthOf("p1");
      const h2 = healthOf("p2");
      player.update(dt, {
        state: snapshot.states.player, health: h1, won: h2 <= 0 && h1 > 0,
        grounded: snapshot.player.grounded, x: snapshot.player.position[0], crouch: extras.playerCrouch,
        lastHitDamage: extras.lastHitDamage?.p1,
        blocked: extras.blocked?.p1
      });
      rival.update(dt, {
        state: snapshot.states.opponent, health: h2, won: h1 <= 0 && h2 > 0,
        grounded: snapshot.opponent.grounded, x: snapshot.opponent.position[0],
        lastHitDamage: extras.lastHitDamage?.p2,
        blocked: extras.blocked?.p2
      });
    },
    snapshot() {
      return { p1: player.snapshot(), p2: rival.snapshot(), readinessOk: readiness.ok };
    }
  };
}
