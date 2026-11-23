/**
 * Emberbow — Pure, deterministic 60 Hz simulation across all 4 acts:
 *   Act 1 (valley): Sunlit river valley — Sage counsel, 3 Shrines (Sages' Blessing shield + Spirit),
 *                   3 Sacred Hearth camps (Ford -> Rope Arrow, Meadow -> Wind Arrow, High Shelf -> Ember Arrow),
 *                   burn northern Thorn Gate with Ember Arrow.
 *   Act 2 (forest): Shadow Wood — misty outpost sentries & footmen, sunken Hollow Grove boss fight
 *                   against the Ash-Club Fiend (Dormant -> Roaring -> Stalking -> Attacking -> Staggered -> Enraged).
 *   Act 3a (crag):  Sunset Crag — ascend stone steps to meet the Golden Sun-Eagle and launch into flight.
 *   Act 3b (flight):Canyon Sky-Flight — twin-rope harness beneath the Golden Sun-Eagle, 12 luminous Rings of Light
 *                   (4 rings charge Eagle's Sky Assault Q), 5 cliffside war camps (17 foes incl. boulder Giants),
 *                   and the golden Light of the Way Home beacon to Victory.
 *
 * Zero DOM, zero Math.random, zero Date/performance.now — all draws go through GameRng.
 */
import { GameRng, type ScorePopup } from "@aura3d/engine/game";
import {
  CRAG_HALF_X,
  CRAG_LANDMARKS,
  CRAG_MAX_Z,
  CRAG_MIN_Z,
  FLIGHT_HALF_X,
  FLIGHT_LENGTH,
  FOREST_HALF_X,
  FOREST_LANDMARKS,
  FOREST_MAX_Z,
  FOREST_MIN_Z,
  VALLEY_HALF,
  VALLEY_LANDMARKS,
  getStaticObstacles,
  resolveCircleObstacles,
  terrainHeight,
  type ActId
} from "./terrain";

export const FIXED_DT = 1 / 60;
export const POPUP_LIMIT = 64;

export type ArrowKind = "plain" | "rope" | "wind" | "fire";
export type GamePhase = "title" | "playing" | "victory" | "defeat";

export const ARROW_COST: Readonly<Record<ArrowKind, number>> = {
  plain: 0,
  rope: 15,
  wind: 20,
  fire: 25
};

export const ARROW_LABEL: Readonly<Record<ArrowKind, string>> = {
  plain: "Ash Arrow",
  rope: "Rope Arrow",
  wind: "Gale Arrow",
  fire: "Ember Arrow"
};

export const CONFIG = {
  PLAYER_MAX_HP: 100,
  BLESSING_MAX: 55,
  SPIRIT_BASE_MAX: 100,
  SPIRIT_PER_SHRINE: 15,
  SPIRIT_REGEN_PER_SEC: 4.5,
  FOCUS_MAX: 100,
  FOCUS_DRAIN_PER_SEC: 28,
  FOCUS_REFILL_PER_SEC: 18,
  JOG_SPEED: 6.4,
  SPRINT_SPEED: 10.6,
  AIM_SPEED: 3.3,
  JUMP_SPEED: 8.6,
  GRAVITY: 22.0,
  DODGE_SECONDS: 0.46,
  DODGE_SAFE_SECONDS: 0.36,
  DODGE_COOLDOWN: 0.65,
  DODGE_SPEED: 14.5,
  BOW_DRAW_FULL: 0.52,
  ARROW_SPEED_MIN: 32,
  ARROW_SPEED_MAX: 58,
  ARROW_GRAVITY: 9.2,
  MELEE_STEP_DURATION: 0.32,
  MELEE_REACH: 3.1,
  TAKEDOWN_RANGE: 3.6,
  INTERACT_RANGE: 4.4,
  FLIGHT_CRUISE_SPEED: 22,
  FLIGHT_PRESS_SPEED: 33,
  FLIGHT_BOOST_SPEED: 48,
  FLIGHT_BOOST_DURATION: 1.15,
  FLIGHT_BOOST_COOLDOWN: 2.4,
  FLIGHT_STEER_SPEED: 22,
  FLIGHT_FLAP_IMPULSE: 8.2,
  FLIGHT_FLAP_COOLDOWN: 0.55,
  FLIGHT_DIVE_SPEED: 13.5,
  FLIGHT_SINK_RATE: 1.8,
  FLIGHT_RING_SPIRIT: 25,
  FLIGHT_MIN_Y: 4.5,
  FLIGHT_MAX_Y: 34.0,
  ROPE_ZIP_SPEED: 28,
  ROPE_MAX_RANGE: 48,
  WIND_LIFT_VELOCITY: 12.5,
  BOSS_MAX_HP: 420
} as const;

export interface GameInput {
  readonly moveX: number;      // -1..1 (A/D)
  readonly moveZ: number;      // -1..1 (S/W, +1 forward)
  readonly lookYawDelta: number;
  readonly lookPitchDelta: number;
  readonly sprint: boolean;
  readonly jump: boolean;      // edge or held (Space: jump on ground / wingbeat in flight)
  readonly roll: boolean;      // edge (E: dodge roll on ground / speed burst in flight)
  readonly strike: boolean;    // edge (Q: bow melee on ground / eagle assault in flight)
  readonly act: boolean;       // edge (F: talk/pray/takedown/kindle/ascend)
  readonly aim: boolean;       // held (Right Click / C: over-shoulder zoom + aim focus)
  readonly fireHeld: boolean;  // held (Left Click / J / C: draw bow, release to loose)
  readonly fireTap?: boolean;  // edge fallback so fast taps (<16ms) NEVER drop a shot!
  readonly cycleArrow: boolean; // edge (R tap)
  readonly wheelOpen: boolean;  // held (R hold)
  readonly selectArrow: ArrowKind | null; // direct 1-4 or wheel pick
  readonly toggleMarkers: boolean; // edge (N)
  readonly lockToggle?: boolean;   // edge (Tab: lock-on nearest enemy)
  readonly start: boolean;
  readonly restart: boolean;
  readonly jumpToAct: ActId | null;
}

export const IDLE_INPUT: GameInput = {
  moveX: 0,
  moveZ: 0,
  lookYawDelta: 0,
  lookPitchDelta: 0,
  sprint: false,
  jump: false,
  roll: false,
  strike: false,
  act: false,
  aim: false,
  fireHeld: false,
  fireTap: false,
  cycleArrow: false,
  wheelOpen: false,
  selectArrow: null,
  toggleMarkers: false,
  lockToggle: false,
  start: false,
  restart: false,
  jumpToAct: null
};

export type SimEventKind =
  | "arrowLoose"
  | "arrowHit"
  | "headshot"
  | "fireBlast"
  | "windGust"
  | "ropeZip"
  | "meleeSwing"
  | "meleeHit"
  | "stealthTakedown"
  | "dodge"
  | "pray"
  | "hearthLit"
  | "giftUnlocked"
  | "thornBurn"
  | "bossRoar"
  | "bossSlam"
  | "bossStagger"
  | "bossDefeated"
  | "wingFlap"
  | "flightBoost"
  | "ringPass"
  | "eagleAssault"
  | "campFreed"
  | "playerHurt"
  | "actAdvance"
  | "victory"
  | "defeat";

export interface SimEvent {
  readonly kind: SimEventKind;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly strength: number;
}

export type EnemyKind = "sentry" | "footman" | "giant";
export type EnemyAiState = "guarding" | "closing" | "windup" | "striking" | "resting" | "reeling" | "dead";

export interface EnemyState {
  readonly id: string;
  readonly kind: EnemyKind;
  readonly campId: number;
  x: number;
  y: number;
  z: number;
  readonly homeX: number;
  readonly homeZ: number;
  yaw: number;
  hp: number;
  readonly maxHp: number;
  state: EnemyAiState;
  stateTimer: number;
  awareness: number; // 0..1
  alerted: boolean;
  attackCooldown: number;
  hurtFlash: number;
  hitThisSwing: boolean;
}

export interface CampState {
  readonly id: number;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly reward: ArrowKind | null;
  lit: boolean;
  cleared: boolean;
  fireIntensity: number; // 0..1
}

export interface ShrineState {
  readonly id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  discovered: boolean;
  pulse: number;
}

export interface ProjectileState {
  readonly id: number;
  readonly fromPlayer: boolean;
  readonly kind: ArrowKind | "spear" | "boulder";
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  damage: number;
  age: number;
  active: boolean;
}

export interface BurstFxState {
  readonly id: number;
  readonly kind: "fire" | "wind" | "assault" | "blessing" | "slam" | "hit" | "slash";
  x: number;
  y: number;
  z: number;
  age: number;
  duration: number;
  radius: number;
}

export type BossPhaseState = "dormant" | "roaring" | "stalking" | "windup" | "striking" | "recovering" | "staggered" | "dead";
export type BossAttackKind = "smash" | "sweep" | "leap";

export interface BossState {
  active: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  readonly maxHp: number;
  stagger: number; // 0..100
  enraged: boolean;
  phase: BossPhaseState;
  phaseTimer: number;
  attackKind: BossAttackKind;
  attackCooldown: number;
  hitThisSwing: boolean;
  hurtFlash: number;
  leapStartX: number;
  leapStartZ: number;
  leapTargetX: number;
  leapTargetZ: number;
}

export interface FlightRingState {
  readonly id: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  collected: boolean;
  cooldown: number;
}

export interface WildlifeState {
  readonly id: string;
  readonly kind: "deer" | "goldenDeer" | "peacock";
  x: number;
  y: number;
  z: number;
  readonly homeX: number;
  readonly homeZ: number;
  yaw: number;
  phase: number;
  displaying: number;
}

export interface PlayerState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  bodyYaw: number;
  pitch: number;
  grounded: boolean;
  hp: number;
  maxHp: number;
  blessing: number;
  maxBlessing: number;
  spirit: number;
  maxSpirit: number;
  focus: number;
  aiming: boolean;
  drawing: boolean;
  drawCharge: number; // 0..1
  selectedArrow: ArrowKind;
  unlockedArrows: ArrowKind[];
  dodgeTimer: number;
  dodgeCooldown: number;
  dodgeDirX: number;
  dodgeDirZ: number;
  meleeTimer: number;
  meleeStep: number;
  meleeCooldown: number;
  prayTimer: number;
  hurtTimer: number;
  mercyTimer: number;
  ropeActive: boolean;
  ropeTargetX: number;
  ropeTargetY: number;
  ropeTargetZ: number;
  stridePhase: number;
  speedPlanar: number;
  // Flight-specific harness state
  flightX: number;
  flightY: number;
  flightZ: number;
  flightVy: number;
  flightSpeed: number;
  flightBank: number;
  flightBoostTimer: number;
  flightBoostCooldown: number;
  flightFlapTimer: number;
  flightFlapCooldown: number;
  flightSpirit: number; // 0..100 (4 rings = 100)
  harnessSwayX: number;
  harnessSwayZ: number;
  assaultTimer: number;
  assaultTargetX: number;
  assaultTargetY: number;
  assaultTargetZ: number;
}

export interface ObjectiveTarget {
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly visible: boolean;
}

export interface EmberbowMetrics {
  arrowsLoosed: number;
  arrowsHit: number;
  headshots: number;
  foesFelled: number;
  takedowns: number;
  hearthsLit: number;
  shrinesFound: number;
  ringsPassed: number;
  campsFreed: number;
  score: number;
}

export interface EmberbowSnapshot {
  readonly frame: number;
  readonly t: number;
  readonly act: ActId;
  readonly phase: GamePhase;
  readonly timeScale: number;
  readonly player: Readonly<PlayerState>;
  readonly camps: readonly CampState[];
  readonly shrines: readonly ShrineState[];
  readonly enemies: readonly EnemyState[];
  readonly projectiles: readonly ProjectileState[];
  readonly bursts: readonly BurstFxState[];
  readonly boss: Readonly<BossState>;
  readonly rings: readonly FlightRingState[];
  readonly wildlife: readonly WildlifeState[];
  readonly thornGateOpen: boolean;
  readonly thornBurnProgress: number;
  readonly spokeToSage: boolean;
  readonly cragEagleMet: boolean;
  readonly markersVisible: boolean;
  readonly wheelOpen: boolean;
  readonly lockedEnemyId: string | null;
  readonly aimedEnemyId: string | null;
  readonly promptText: string;
  readonly objectiveText: string;
  readonly dialogueText: string;
  readonly dialogueTimer: number;
  readonly bannerTitle: string;
  readonly bannerSub: string;
  readonly bannerTimer: number;
  readonly waypoint: ObjectiveTarget;
  readonly flightWayHomeActive: boolean;
  readonly flightWayHomeZ: number;
  readonly flightFoesFelled: number;
  readonly flightFoesTotal: number;
  readonly flightCampsFreed: number;
  readonly flightCampsTotal: number;
  readonly metrics: Readonly<EmberbowMetrics>;
  readonly popups: readonly ScorePopup[];
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const wrapAngle = (a: number): number => {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
};
const moveTowardsAngle = (cur: number, target: number, maxStep: number): number => {
  const diff = wrapAngle(target - cur);
  if (Math.abs(diff) <= maxStep) return target;
  return wrapAngle(cur + Math.sign(diff) * maxStep);
};

export class EmberbowSim {
  rng: GameRng;
  frame = 0;
  t = 0;
  act: ActId = "valley";
  phase: GamePhase = "title";
  timeScale = 1;

  player!: PlayerState;
  camps: CampState[] = [];
  shrines: ShrineState[] = [];
  enemies: EnemyState[] = [];
  projectiles: ProjectileState[] = [];
  bursts: BurstFxState[] = [];
  boss!: BossState;
  rings: FlightRingState[] = [];
  wildlife: WildlifeState[] = [];

  thornGateOpen = false;
  thornBurnProgress = 0;
  spokeToSage = false;
  cragEagleMet = false;
  markersVisible = true;
  wheelOpen = false;
  lockedEnemyId: string | null = null;
  aimedEnemyId: string | null = null;

  promptText = "";
  objectiveText = "Speak with the elder sage beneath the banyan";
  dialogueText = "";
  dialogueTimer = 0;
  bannerTitle = "";
  bannerSub = "";
  bannerTimer = 0;

  flightWayHomeActive = false;
  flightWayHomeZ = FLIGHT_LENGTH - 30;
  flightFoesFelled = 0;
  flightFoesTotal = 17;
  flightCampsFreed = 0;
  flightCampsTotal = 5;

  metrics: EmberbowMetrics = {
    arrowsLoosed: 0,
    arrowsHit: 0,
    headshots: 0,
    foesFelled: 0,
    takedowns: 0,
    hearthsLit: 0,
    shrinesFound: 0,
    ringsPassed: 0,
    campsFreed: 0,
    score: 0
  };

  popups: ScorePopup[] = [];
  private popupSeq = 0;
  private nextProjId = 1;
  private nextBurstId = 1;
  private lastEvents: SimEvent[] = [];
  private prevFireHeld = false;
  private prevJump = false;
  private prevRoll = false;
  private prevStrike = false;
  private prevAct = false;
  private prevCycle = false;
  private prevToggleMarkers = false;
  private prevLockToggle = false;
  private lastShrineX: number = VALLEY_LANDMARKS.homeShrine[0];
  private lastShrineZ: number = VALLEY_LANDMARKS.homeShrine[2];
  private seed: number;

  constructor(seed = 20261122) {
    this.seed = seed;
    this.rng = new GameRng(seed);
    this.reset(seed);
  }

  reset(seed = this.seed): void {
    this.seed = seed;
    this.rng = new GameRng(seed);
    this.frame = 0;
    this.t = 0;
    this.phase = "title";
    this.timeScale = 1;
    this.thornGateOpen = false;
    this.thornBurnProgress = 0;
    this.spokeToSage = false;
    this.cragEagleMet = false;
    this.markersVisible = true;
    this.wheelOpen = false;
    this.lockedEnemyId = null;
    this.aimedEnemyId = null;
    this.promptText = "";
    this.dialogueText = "";
    this.dialogueTimer = 0;
    this.bannerTitle = "";
    this.bannerSub = "";
    this.bannerTimer = 0;
    this.popups = [];
    this.popupSeq = 0;
    this.lastEvents = [];
    this.prevFireHeld = false;
    this.prevJump = false;
    this.prevRoll = false;
    this.prevStrike = false;
    this.prevAct = false;
    this.prevCycle = false;
    this.prevToggleMarkers = false;
    this.prevLockToggle = false;
    this.metrics = {
      arrowsLoosed: 0,
      arrowsHit: 0,
      headshots: 0,
      foesFelled: 0,
      takedowns: 0,
      hearthsLit: 0,
      shrinesFound: 0,
      ringsPassed: 0,
      campsFreed: 0,
      score: 0
    };
    this.player = this.createInitialPlayer();
    this.loadAct("valley", false);
  }

  private createInitialPlayer(): PlayerState {
    const sx = VALLEY_LANDMARKS.spawn[0];
    const sz = VALLEY_LANDMARKS.spawn[2];
    return {
      x: sx,
      y: terrainHeight("valley", sx, sz),
      z: sz,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      bodyYaw: 0,
      pitch: 0.08,
      grounded: true,
      hp: CONFIG.PLAYER_MAX_HP,
      maxHp: CONFIG.PLAYER_MAX_HP,
      blessing: CONFIG.BLESSING_MAX,
      maxBlessing: CONFIG.BLESSING_MAX,
      spirit: CONFIG.SPIRIT_BASE_MAX,
      maxSpirit: CONFIG.SPIRIT_BASE_MAX,
      focus: CONFIG.FOCUS_MAX,
      aiming: false,
      drawing: false,
      drawCharge: 0,
      selectedArrow: "plain",
      unlockedArrows: ["plain"],
      dodgeTimer: 0,
      dodgeCooldown: 0,
      dodgeDirX: 0,
      dodgeDirZ: 1,
      meleeTimer: 0,
      meleeStep: 0,
      meleeCooldown: 0,
      prayTimer: 0,
      hurtTimer: 0,
      mercyTimer: 0,
      ropeActive: false,
      ropeTargetX: 0,
      ropeTargetY: 0,
      ropeTargetZ: 0,
      stridePhase: 0,
      speedPlanar: 0,
      flightX: 0,
      flightY: 16,
      flightZ: 0,
      flightVy: 0,
      flightSpeed: CONFIG.FLIGHT_CRUISE_SPEED,
      flightBank: 0,
      flightBoostTimer: 0,
      flightBoostCooldown: 0,
      flightFlapTimer: 0,
      flightFlapCooldown: 0,
      flightSpirit: 0,
      harnessSwayX: 0,
      harnessSwayZ: 0,
      assaultTimer: 0,
      assaultTargetX: 0,
      assaultTargetY: 0,
      assaultTargetZ: 0
    };
  }

  loadAct(act: ActId, unlockAllForJump = false): void {
    this.act = act;
    this.projectiles = [];
    this.bursts = [];
    this.camps = [];
    this.shrines = [];
    this.enemies = [];
    this.rings = [];
    this.wildlife = [];
    this.lockedEnemyId = null;
    this.aimedEnemyId = null;
    this.boss = {
      active: false,
      x: FOREST_LANDMARKS.bossSpawn[0],
      y: FOREST_LANDMARKS.bossSpawn[1],
      z: FOREST_LANDMARKS.bossSpawn[2],
      yaw: Math.PI,
      hp: CONFIG.BOSS_MAX_HP,
      maxHp: CONFIG.BOSS_MAX_HP,
      stagger: 0,
      enraged: false,
      phase: "dormant",
      phaseTimer: 0,
      attackKind: "smash",
      attackCooldown: 1.5,
      hitThisSwing: false,
      hurtFlash: 0,
      leapStartX: 0,
      leapStartZ: 0,
      leapTargetX: 0,
      leapTargetZ: 0
    };

    if (unlockAllForJump && act !== "valley") {
      this.player.unlockedArrows = ["plain", "rope", "wind", "fire"];
      this.player.maxSpirit = CONFIG.SPIRIT_BASE_MAX + CONFIG.SPIRIT_PER_SHRINE * 3;
      this.player.spirit = this.player.maxSpirit;
      this.player.hp = this.player.maxHp;
      this.player.blessing = this.player.maxBlessing;
    }

    this.player.vx = 0;
    this.player.vy = 0;
    this.player.vz = 0;
    this.player.dodgeTimer = 0;
    this.player.meleeTimer = 0;
    this.player.prayTimer = 0;
    this.player.ropeActive = false;
    this.player.drawing = false;
    this.player.drawCharge = 0;

    if (act === "valley") {
      const [sx, , sz] = VALLEY_LANDMARKS.spawn;
      this.player.x = sx;
      this.player.z = sz;
      this.player.y = terrainHeight("valley", sx, sz);
      this.player.yaw = 0;
      this.player.bodyYaw = 0;
      this.player.pitch = 0.03;
      this.lastShrineX = VALLEY_LANDMARKS.homeShrine[0];
      this.lastShrineZ = VALLEY_LANDMARKS.homeShrine[2];

      const makeShrine = (id: string, name: string, pt: readonly [number, number, number]): ShrineState => ({
        id,
        name,
        x: pt[0],
        y: terrainHeight("valley", pt[0], pt[2]),
        z: pt[2],
        discovered: false,
        pulse: 0
      });
      this.shrines = [
        makeShrine("shrine-home", "Hut Shrine", VALLEY_LANDMARKS.homeShrine),
        makeShrine("shrine-meadow", "Meadow Shrine", VALLEY_LANDMARKS.meadowShrine),
        makeShrine("shrine-shelf", "Western Shelf Shrine", VALLEY_LANDMARKS.shelfShrine)
      ];

      const makeCamp = (id: number, name: string, pt: readonly [number, number, number], reward: ArrowKind): CampState => ({
        id,
        name,
        x: pt[0],
        y: terrainHeight("valley", pt[0], pt[2]),
        z: pt[2],
        reward,
        lit: false,
        cleared: false,
        fireIntensity: 0
      });
      this.camps = [
        makeCamp(0, "Ford Hearth", VALLEY_LANDMARKS.fordCamp, "rope"),
        makeCamp(1, "Meadow Hearth", VALLEY_LANDMARKS.meadowCamp, "wind"),
        makeCamp(2, "High-Shelf Hearth", VALLEY_LANDMARKS.highCamp, "fire")
      ];

      // Camp 0 (Ford): 2 sentries + 1 footman
      this.spawnEnemy("v-c0-s0", "sentry", 0, 25.2, -13.5, Math.PI * 0.75);
      this.spawnEnemy("v-c0-s1", "sentry", 0, 31.2, -8.0, -Math.PI * 0.6);
      this.spawnEnemy("v-c0-f0", "footman", 0, 27.6, -7.2, Math.PI);
      // Camp 1 (Meadow): 2 sentries + 2 footmen
      this.spawnEnemy("v-c1-s0", "sentry", 1, -25.8, 18.8, 0.4);
      this.spawnEnemy("v-c1-s1", "sentry", 1, -18.5, 25.0, -0.8);
      this.spawnEnemy("v-c1-f0", "footman", 1, -22.0, 19.2, 0.1);
      this.spawnEnemy("v-c1-f1", "footman", 1, -25.0, 24.8, 1.2);
      // Camp 2 (High Shelf): 2 sentries + 2 footmen
      this.spawnEnemy("v-c2-s0", "sentry", 2, -31.0, -9.5, 0.8);
      this.spawnEnemy("v-c2-s1", "sentry", 2, -37.2, -2.8, -0.5);
      this.spawnEnemy("v-c2-f0", "footman", 2, -32.2, -2.5, 1.4);
      this.spawnEnemy("v-c2-f1", "footman", 2, -36.5, -8.5, 0.4);

      this.wildlife = [
        this.makeWildlife("deer-1", "deer", -1.4, -15.8, -0.75),
        this.makeWildlife("deer-2", "deer", 5.8, -12.5, 0.7),
        this.makeWildlife("deer-gold", "goldenDeer", 22.0, 5.5, 0.2),
        this.makeWildlife("peacock-1", "peacock", VALLEY_LANDMARKS.peacockRock[0], VALLEY_LANDMARKS.peacockRock[2], 0.45),
        this.makeWildlife("peacock-2", "peacock", -13.5, 13.5, 1.1)
      ];
      // Perch opening peacock gracefully atop the mossy foreground granite boulder
      const openingPeacock = this.wildlife.find((w) => w.id === "peacock-1");
      if (openingPeacock) {
        openingPeacock.y = terrainHeight("valley", openingPeacock.x, openingPeacock.z) + 0.84;
      }

      this.sayDialogue("Sunlit River Valley. Three sacred hearths lie cold across the woods.");
      this.showBanner("ACT I · SUNLIT VALLEY", "Relight the three sacred hearths and burn the northern thorns");
    } else if (act === "forest") {
      const [sx, , sz] = FOREST_LANDMARKS.spawn;
      this.player.x = sx;
      this.player.z = sz;
      this.player.y = terrainHeight("forest", sx, sz);
      this.player.yaw = 0;
      this.player.bodyYaw = 0;
      this.player.pitch = 0.05;
      this.lastShrineX = FOREST_LANDMARKS.shrine[0];
      this.lastShrineZ = FOREST_LANDMARKS.shrine[2];

      this.shrines = [
        {
          id: "shrine-forest",
          name: "Grove Shrine",
          x: FOREST_LANDMARKS.shrine[0],
          y: terrainHeight("forest", FOREST_LANDMARKS.shrine[0], FOREST_LANDMARKS.shrine[2]),
          z: FOREST_LANDMARKS.shrine[2],
          discovered: true,
          pulse: 0
        }
      ];

      // Forward guard outpost
      this.spawnEnemy("f-s0", "sentry", 10, -4.5, -14.5, Math.PI);
      this.spawnEnemy("f-s1", "sentry", 10, 4.8, -11.5, Math.PI * 0.9);
      this.spawnEnemy("f-f0", "footman", 10, -1.5, -10.0, Math.PI);
      this.spawnEnemy("f-f1", "footman", 10, 2.2, -6.0, Math.PI);

      this.boss.active = true;
      this.boss.phase = "dormant";
      this.boss.hp = CONFIG.BOSS_MAX_HP;

      this.sayDialogue("The Shadow Wood hushes beneath the canopy. Something ancient waits ahead.");
      this.showBanner("ACT II · SHADOW WOOD", "Clear the trail and defeat the Ash-Club Fiend");
    } else if (act === "crag") {
      const [sx, , sz] = CRAG_LANDMARKS.spawn;
      this.player.x = sx;
      this.player.z = sz;
      this.player.y = terrainHeight("crag", sx, sz);
      this.player.yaw = 0;
      this.player.bodyYaw = 0;
      this.player.pitch = -0.06;
      this.cragEagleMet = false;

      this.sayDialogue("Sunset Crag. Ascend the cliff steps to the Golden Sun-Eagle's eyrie.");
      this.showBanner("ACT III · SUNSET CRAG", "Ascend the crag and speak with the Golden Sun-Eagle");
    } else if (act === "flight") {
      this.player.flightX = 0;
      this.player.flightY = 17;
      this.player.flightZ = 0;
      this.player.flightVy = 0;
      this.player.flightSpeed = CONFIG.FLIGHT_CRUISE_SPEED;
      this.player.flightBank = 0;
      this.player.flightBoostTimer = 0;
      this.player.flightBoostCooldown = 0;
      this.player.flightFlapTimer = 0;
      this.player.flightFlapCooldown = 0;
      this.player.flightSpirit = 25;
      this.player.harnessSwayX = 0;
      this.player.harnessSwayZ = 0;
      this.player.assaultTimer = 0;
      this.player.x = 0;
      this.player.y = 13.8;
      this.player.z = 0;
      this.player.yaw = 0;
      this.player.bodyYaw = 0;
      this.player.pitch = 0.04;
      this.player.hp = this.player.maxHp;
      this.player.blessing = this.player.maxBlessing;
      this.player.spirit = this.player.maxSpirit;

      this.flightWayHomeActive = false;
      this.flightWayHomeZ = FLIGHT_LENGTH - 35;
      this.flightFoesFelled = 0;
      this.flightCampsFreed = 0;

      // 12 golden Rings of Light distributed down the sandstone canyon
      const ringSpecs: readonly [number, number, number][] = [
        [0, 17.5, 58],
        [-7, 19.0, 108],
        [4, 16.5, 162],
        [9, 20.0, 224],
        [-5, 18.0, 290],
        [-11, 21.0, 355],
        [2, 16.5, 422],
        [10, 19.5, 488],
        [-3, 18.0, 554],
        [-9, 21.5, 620],
        [5, 17.5, 688],
        [0, 18.5, 756]
      ];
      this.rings = ringSpecs.map(([rx, ry, rz], idx) => ({
        id: idx,
        x: rx,
        y: ry,
        z: rz,
        radius: 5.4,
        collected: false,
        cooldown: 0
      }));

      // 5 cliffside war camps holding 17 foes (12 sentries + 5 boulder-throwing giants)
      const campSpecs: readonly { x: number; y: number; z: number; name: string; sentries: number }[] = [
        { x: -16, y: 12.5, z: 145, name: "West Spire Camp", sentries: 2 },
        { x: 17, y: 14.0, z: 275, name: "Red Butte Camp", sentries: 3 },
        { x: -18, y: 15.0, z: 410, name: "Wind Arch Camp", sentries: 2 },
        { x: 16, y: 13.5, z: 545, name: "Canyon Watch Camp", sentries: 3 },
        { x: -14, y: 16.0, z: 685, name: "Citadel Rim Camp", sentries: 2 }
      ];
      this.camps = campSpecs.map((c, idx) => ({
        id: idx,
        name: c.name,
        x: c.x,
        y: c.y,
        z: c.z,
        reward: null,
        lit: false,
        cleared: false,
        fireIntensity: 0
      }));

      let foeCount = 0;
      for (const c of this.camps) {
        const spec = campSpecs[c.id]!;
        // 1 boulder-throwing giant per camp
        this.enemies.push({
          id: `fl-c${c.id}-giant`,
          kind: "giant",
          campId: c.id,
          x: c.x,
          y: c.y,
          z: c.z,
          homeX: c.x,
          homeZ: c.z,
          yaw: Math.PI,
          hp: 95,
          maxHp: 95,
          state: "guarding",
          stateTimer: 0,
          awareness: 1,
          alerted: true,
          attackCooldown: 1.6 + (c.id % 3) * 0.4,
          hurtFlash: 0,
          hitThisSwing: false
        });
        foeCount++;
        for (let s = 0; s < spec.sentries; s++) {
          const ang = (s / spec.sentries) * Math.PI * 2 + 0.4;
          const ex = c.x + Math.cos(ang) * 3.8;
          const ez = c.z + Math.sin(ang) * 3.8;
          this.enemies.push({
            id: `fl-c${c.id}-s${s}`,
            kind: "sentry",
            campId: c.id,
            x: ex,
            y: c.y,
            z: ez,
            homeX: ex,
            homeZ: ez,
            yaw: Math.PI,
            hp: 45,
            maxHp: 45,
            state: "guarding",
            stateTimer: 0,
            awareness: 1,
            alerted: true,
            attackCooldown: 2.0 + s * 0.5,
            hurtFlash: 0,
            hitThisSwing: false
          });
          foeCount++;
        }
      }
      this.flightFoesTotal = foeCount; // 17 foes across 5 camps!
      this.flightCampsTotal = this.camps.length;

      this.sayDialogue("Fly through four Rings of Light to charge the Eagle's Assault (Q), and free all 5 canyon camps!");
      this.showBanner("ACT IV · CANYON SKY-FLIGHT", "Fly through golden rings, charge Sky Assault (Q), free all 5 camps");
    }
    this.updateObjective();
  }

  private makeWildlife(id: string, kind: WildlifeState["kind"], x: number, z: number, yaw: number): WildlifeState {
    return { id, kind, x, y: terrainHeight("valley", x, z), z, homeX: x, homeZ: z, yaw, phase: this.rng.next() * Math.PI * 2, displaying: 0 };
  }

  private spawnEnemy(id: string, kind: EnemyKind, campId: number, x: number, z: number, yaw: number): void {
    const maxHp = kind === "sentry" ? 65 : kind === "footman" ? 110 : 95;
    this.enemies.push({
      id,
      kind,
      campId,
      x,
      y: terrainHeight(this.act, x, z),
      z,
      homeX: x,
      homeZ: z,
      yaw,
      hp: maxHp,
      maxHp,
      state: "guarding",
      stateTimer: 0,
      awareness: 0,
      alerted: false,
      attackCooldown: 1.2 + this.rng.next() * 0.8,
      hurtFlash: 0,
      hitThisSwing: false
    });
  }

  private emit(kind: SimEventKind, x: number, y: number, z: number, strength = 1): void {
    this.lastEvents.push({ kind, x, y, z, strength });
  }

  private addPopup(text: string, color: string, _x: number, _y: number, _z: number): void {
    this.popupSeq++;
    this.popups.push({ seq: this.popupSeq, n: 0, text, color, size: 1, at: this.t });
    if (this.popups.length > POPUP_LIMIT) {
      this.popups.splice(0, this.popups.length - POPUP_LIMIT);
    }
  }

  private sayDialogue(text: string, duration = 4.6): void {
    this.dialogueText = text;
    this.dialogueTimer = duration;
  }

  private showBanner(title: string, sub: string, duration = 3.2): void {
    this.bannerTitle = title;
    this.bannerSub = sub;
    this.bannerTimer = duration;
  }

  consumeEvents(): readonly SimEvent[] {
    const out = this.lastEvents;
    this.lastEvents = [];
    return out;
  }

  step(input: GameInput): readonly SimEvent[] {
    this.lastEvents = [];

    if (input.jumpToAct) {
      this.phase = "playing";
      this.loadAct(input.jumpToAct, true);
      this.emit("actAdvance", this.player.x, this.player.y, this.player.z, 1);
    }

    if (input.restart && (this.phase === "victory" || this.phase === "defeat" || this.phase === "playing")) {
      this.reset(this.seed);
      this.phase = "playing";
      return this.lastEvents;
    }

    if (this.phase === "title") {
      if (input.start) {
        this.phase = "playing";
        if (this.act === "valley") {
          this.sayDialogue("Speak with the elder sage beneath the banyan, or cross the river ford to the eastern camp.");
        }
      } else {
        this.t += FIXED_DT;
        this.stepWildlife(FIXED_DT);
      }
      this.prevFireHeld = input.fireHeld;
      this.prevJump = input.jump;
      this.prevRoll = input.roll;
      this.prevStrike = input.strike;
      this.prevAct = input.act;
      this.prevCycle = input.cycleArrow;
      this.prevToggleMarkers = input.toggleMarkers;
      return this.lastEvents;
    }

    if (this.phase === "victory" || this.phase === "defeat") {
      this.t += FIXED_DT;
      return this.lastEvents;
    }

    this.frame++;

    const jumpEdge = input.jump && !this.prevJump;
    const rollEdge = input.roll && !this.prevRoll;
    const strikeEdge = input.strike && !this.prevStrike;
    const actEdge = input.act && !this.prevAct;
    const cycleEdge = input.cycleArrow && !this.prevCycle;
    const markerEdge = input.toggleMarkers && !this.prevToggleMarkers;
    const lockEdge = Boolean(input.lockToggle) && !this.prevLockToggle;

    if (markerEdge) this.markersVisible = !this.markersVisible;
    if (lockEdge) this.toggleLockOn();

    // Arrow selection & radial wheel
    this.wheelOpen = input.wheelOpen && this.player.unlockedArrows.length > 1;
    if (input.selectArrow && this.player.unlockedArrows.includes(input.selectArrow)) {
      this.player.selectedArrow = input.selectArrow;
    } else if (cycleEdge && this.player.unlockedArrows.length > 1) {
      const idx = this.player.unlockedArrows.indexOf(this.player.selectedArrow);
      this.player.selectedArrow = this.player.unlockedArrows[(idx + 1) % this.player.unlockedArrows.length]!;
    }

    // Time dilation: radial arrow wheel (0.28x), Bullet-Time Air-Archery (0.35x), Focus Zoom Aim (0.48x)
    const airAiming = !this.player.grounded && (this.player.drawing || input.fireHeld || input.aim) && this.act !== "flight";
    const wantsSlowAim = (input.aim || airAiming) && this.player.focus > 4;
    if (this.wheelOpen) {
      this.timeScale = 0.28;
    } else if (wantsSlowAim) {
      this.timeScale = airAiming ? 0.35 : 0.48;
      this.player.focus = Math.max(0, this.player.focus - CONFIG.FOCUS_DRAIN_PER_SEC * FIXED_DT);
    } else {
      this.timeScale = 1.0;
      this.player.focus = Math.min(CONFIG.FOCUS_MAX, this.player.focus + CONFIG.FOCUS_REFILL_PER_SEC * FIXED_DT);
    }

    const dt = FIXED_DT * this.timeScale;
    this.t += dt;

    if (this.dialogueTimer > 0) {
      this.dialogueTimer = Math.max(0, this.dialogueTimer - FIXED_DT);
      if (this.dialogueTimer === 0) this.dialogueText = "";
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer = Math.max(0, this.bannerTimer - FIXED_DT);
      if (this.bannerTimer === 0) {
        this.bannerTitle = "";
        this.bannerSub = "";
      }
    }

    // Spirit slow natural recovery
    this.player.spirit = Math.min(this.player.maxSpirit, this.player.spirit + CONFIG.SPIRIT_REGEN_PER_SEC * dt);

    // Camera yaw/pitch integration + 360° enemy Lock-On camera tracking
    const sens = input.aim ? 0.6 : 1.0;
    this.player.yaw = wrapAngle(this.player.yaw + input.lookYawDelta * sens);
    this.player.pitch = clamp(this.player.pitch + input.lookPitchDelta * sens, -0.58, 0.72);
    this.player.aiming = input.aim;
    this.stepLockOn(dt);

    if (this.act === "flight") {
      this.stepFlight(dt, input, jumpEdge, rollEdge, strikeEdge);
    } else {
      this.stepGround(dt, input, jumpEdge, rollEdge, strikeEdge, actEdge);
    }

    this.stepBow(dt, input);
    this.stepProjectiles(dt);
    this.stepBursts(dt);
    if (this.act === "valley") {
      this.stepWildlife(dt);
      this.stepValleyProgress(dt);
    } else if (this.act === "forest") {
      this.stepBoss(dt);
      this.stepForestProgress();
    } else if (this.act === "crag") {
      this.stepCragProgress(actEdge);
    }
    this.stepEnemies(dt);
    this.updateObjective();

    this.prevFireHeld = input.fireHeld;
    this.prevJump = input.jump;
    this.prevRoll = input.roll;
    this.prevStrike = input.strike;
    this.prevAct = input.act;
    this.prevCycle = input.cycleArrow;
    this.prevToggleMarkers = input.toggleMarkers;
    this.prevLockToggle = Boolean(input.lockToggle);
    return this.lastEvents;
  }

  private toggleLockOn(): void {
    if (this.act === "flight") {
      this.lockedEnemyId = null;
      return;
    }
    const p = this.player;
    // Collect all living nearby targets (enemies + active boss) sorted by distance
    const candidates: { id: string; dist: number }[] = [];
    for (const e of this.enemies) {
      if (e.state === "dead") continue;
      const d = Math.hypot(e.x - p.x, e.z - p.z);
      if (d <= 34) candidates.push({ id: e.id, dist: d });
    }
    if (this.act === "forest" && this.boss.active && this.boss.phase !== "dead" && this.boss.phase !== "dormant") {
      const d = Math.hypot(this.boss.x - p.x, this.boss.z - p.z);
      if (d <= 38) candidates.push({ id: "boss-fiend", dist: d });
    }
    if (candidates.length === 0) {
      this.lockedEnemyId = null;
      return;
    }
    candidates.sort((a, b) => a.dist - b.dist);
    if (!this.lockedEnemyId) {
      this.lockedEnemyId = candidates[0]!.id;
    } else {
      const idx = candidates.findIndex((c) => c.id === this.lockedEnemyId);
      if (idx < 0 || idx === candidates.length - 1) {
        this.lockedEnemyId = null;
      } else {
        this.lockedEnemyId = candidates[idx + 1]!.id;
      }
    }
  }

  private stepLockOn(dt: number): void {
    const p = this.player;
    // Compute passive reticle hover target (aimedEnemyId) for crisp crosshair lock feedback
    const fx = Math.sin(p.yaw);
    const fz = Math.cos(p.yaw);
    let bestHoverId: string | null = null;
    let bestHoverDot = Math.cos(0.32);
    for (const e of this.enemies) {
      if (e.state === "dead") continue;
      const dx = e.x - p.x;
      const dz = e.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.8 || d > 44) continue;
      const dot = (dx * fx + dz * fz) / d;
      if (dot > bestHoverDot) {
        bestHoverDot = dot;
        bestHoverId = e.id;
      }
    }
    if (this.act === "forest" && this.boss.active && this.boss.phase !== "dead" && this.boss.phase !== "dormant") {
      const dx = this.boss.x - p.x;
      const dz = this.boss.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.8 && d < 48) {
        const dot = (dx * fx + dz * fz) / d;
        if (dot > bestHoverDot) bestHoverId = "boss-fiend";
      }
    }
    this.aimedEnemyId = this.lockedEnemyId ?? bestHoverId;

    if (!this.lockedEnemyId) return;
    let tx = 0;
    let ty = 0;
    let tz = 0;
    let alive = false;
    if (this.lockedEnemyId === "boss-fiend") {
      if (this.act === "forest" && this.boss.active && this.boss.phase !== "dead") {
        tx = this.boss.x;
        ty = this.boss.y + 2.4;
        tz = this.boss.z;
        alive = true;
      }
    } else {
      const e = this.enemies.find((en) => en.id === this.lockedEnemyId && en.state !== "dead");
      if (e) {
        tx = e.x;
        ty = e.y + 1.35;
        tz = e.z;
        alive = true;
      }
    }
    if (!alive) {
      this.lockedEnemyId = null;
      return;
    }
    const dx = tx - p.x;
    const dz = tz - p.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 40) {
      this.lockedEnemyId = null;
      return;
    }
    const wantYaw = Math.atan2(dx, dz);
    const wantPitch = clamp(-Math.atan2(ty - (p.y + 1.5), Math.max(1.5, dist)), -0.45, 0.55);
    p.yaw = moveTowardsAngle(p.yaw, wantYaw, 9.5 * dt);
    p.pitch += (wantPitch - p.pitch) * Math.min(1, 9.0 * dt);
  }

  private stepGround(
    dt: number,
    input: GameInput,
    jumpEdge: boolean,
    rollEdge: boolean,
    strikeEdge: boolean,
    actEdge: boolean
  ): void {
    const p = this.player;
    p.dodgeCooldown = Math.max(0, p.dodgeCooldown - dt);
    p.meleeCooldown = Math.max(0, p.meleeCooldown - dt);
    p.hurtTimer = Math.max(0, p.hurtTimer - dt);
    p.mercyTimer = Math.max(0, p.mercyTimer - dt);
    if (p.prayTimer > 0) p.prayTimer = Math.max(0, p.prayTimer - dt);

    // Rope Arrow zip flight
    if (p.ropeActive) {
      const dx = p.ropeTargetX - p.x;
      const dy = p.ropeTargetY - p.y;
      const dz = p.ropeTargetZ - p.z;
      const dist = Math.hypot(dx, dy, dz);
      const stepDist = CONFIG.ROPE_ZIP_SPEED * dt;
      if (dist <= stepDist + 0.6) {
        p.x = p.ropeTargetX;
        p.y = Math.max(p.ropeTargetY, terrainHeight(this.act, p.ropeTargetX, p.ropeTargetZ));
        p.z = p.ropeTargetZ;
        p.vy = 2.0;
        p.ropeActive = false;
      } else {
        p.x += (dx / dist) * stepDist;
        p.y += (dy / dist) * stepDist;
        p.z += (dz / dist) * stepDist;
      }
      return;
    }

    // Movement vector in camera-relative right-handed world space:
    // Forward = (sinY, 0, cosY); Screen-RIGHT = cross(Forward, Up(0,1,0)) = (-cosY, 0, sinY)
    const sinY = Math.sin(p.yaw);
    const cosY = Math.cos(p.yaw);
    let mx = -input.moveX * cosY + input.moveZ * sinY;
    let mz = input.moveX * sinY + input.moveZ * cosY;
    const mLen = Math.hypot(mx, mz);
    if (mLen > 1e-4) {
      mx /= mLen;
      mz /= mLen;
    }

    // Dodge roll
    if (rollEdge && p.dodgeCooldown <= 0 && p.prayTimer <= 0) {
      p.dodgeTimer = CONFIG.DODGE_SECONDS;
      p.dodgeCooldown = CONFIG.DODGE_COOLDOWN;
      p.dodgeDirX = mLen > 0.1 ? mx : sinY;
      p.dodgeDirZ = mLen > 0.1 ? mz : cosY;
      p.drawing = false;
      p.drawCharge = 0;
      this.emit("dodge", p.x, p.y, p.z, 1);
    }

    // Bow melee strike combo (Q)
    if (strikeEdge && p.meleeCooldown <= 0 && p.dodgeTimer <= 0 && p.prayTimer <= 0) {
      p.meleeStep = (p.meleeStep % 3) + 1;
      p.meleeTimer = CONFIG.MELEE_STEP_DURATION;
      p.meleeCooldown = 0.36;
      p.drawing = false;
      p.drawCharge = 0;
      this.performMeleeStrike(p.meleeStep);
    }

    // Context interact (F): Stealth takedown -> Shrine -> Hearth -> Sage -> Thorn Gate -> Crag Eagle
    this.promptText = "";
    const interact = this.findGroundInteraction();
    if (interact) {
      this.promptText = interact.prompt;
      if (actEdge && p.dodgeTimer <= 0) {
        interact.execute();
      }
    }

    if (p.dodgeTimer > 0) {
      p.dodgeTimer = Math.max(0, p.dodgeTimer - dt);
      p.vx = p.dodgeDirX * CONFIG.DODGE_SPEED;
      p.vz = p.dodgeDirZ * CONFIG.DODGE_SPEED;
    } else if (p.meleeTimer > 0) {
      p.meleeTimer = Math.max(0, p.meleeTimer - dt);
      p.vx = Math.sin(p.bodyYaw) * 5.2;
      p.vz = Math.cos(p.bodyYaw) * 5.2;
    } else if (p.prayTimer > 0) {
      p.vx = 0;
      p.vz = 0;
    } else {
      const targetSpeed =
        p.aiming || p.drawing
          ? CONFIG.AIM_SPEED
          : input.sprint
            ? CONFIG.SPRINT_SPEED
            : CONFIG.JOG_SPEED;
      const goalVx = mx * targetSpeed * Math.min(1, mLen);
      const goalVz = mz * targetSpeed * Math.min(1, mLen);
      const blend = 1 - Math.exp(-14 * dt);
      p.vx += (goalVx - p.vx) * blend;
      p.vz += (goalVz - p.vz) * blend;
    }

    // Jump
    if (jumpEdge && p.grounded && p.prayTimer <= 0) {
      p.vy = CONFIG.JUMP_SPEED;
      p.grounded = false;
    }

    // Integrate position (with graceful hang-time gravity softening while drawing bow mid-air!)
    p.x += p.vx * dt;
    p.z += p.vz * dt;
    const airDrawHover = !p.grounded && (p.drawing || p.aiming) && p.vy < 1.2 && p.focus > 4;
    p.vy -= CONFIG.GRAVITY * (airDrawHover ? 0.32 : 1.0) * dt;
    p.y += p.vy * dt;

    // Real solid obstacle collision (trees, hermitage hut, boulders, shrines, hearths, gates)
    const obstacles = getStaticObstacles(this.act, this.thornGateOpen, this.boss.phase === "dead");
    const resolved = resolveCircleObstacles(p.x, p.z, 0.56, obstacles);
    if (resolved.collided) {
      p.x = resolved.x;
      p.z = resolved.z;
      // Remove inward velocity component so player slides cleanly along trunks & walls without jitter
      const vn = p.vx * resolved.normalX + p.vz * resolved.normalZ;
      if (vn < 0) {
        p.vx -= vn * resolved.normalX;
        p.vz -= vn * resolved.normalZ;
      }
    }

    // Solid body separation against living ground enemies & boss
    for (const e of this.enemies) {
      if (e.state === "dead") continue;
      const dx = p.x - e.x;
      const dz = p.z - e.z;
      const minD = 1.1;
      const dSq = dx * dx + dz * dz;
      if (dSq < minD * minD && dSq > 1e-6) {
        const d = Math.sqrt(dSq);
        const push = minD - d;
        p.x += (dx / d) * push;
        p.z += (dz / d) * push;
      }
    }
    if (this.act === "forest" && this.boss.active && this.boss.phase !== "dead") {
      const dx = p.x - this.boss.x;
      const dz = p.z - this.boss.z;
      const minD = 2.05;
      const dSq = dx * dx + dz * dz;
      if (dSq < minD * minD && dSq > 1e-6) {
        const d = Math.sqrt(dSq);
        const push = minD - d;
        p.x += (dx / d) * push;
        p.z += (dz / d) * push;
      }
    }

    // Clamp to act bounds
    if (this.act === "valley") {
      const r = Math.hypot(p.x, p.z);
      if (r > VALLEY_HALF - 3) {
        const s = (VALLEY_HALF - 3) / r;
        p.x *= s;
        p.z *= s;
      }
      // Solid thorn gate blocks z > 37.5 until burned open
      if (!this.thornGateOpen && Math.abs(p.x) < 6.5 && p.z > 37.5) {
        p.z = 37.5;
      }
    } else if (this.act === "forest") {
      p.x = clamp(p.x, -FOREST_HALF_X + 3, FOREST_HALF_X - 3);
      p.z = clamp(p.z, FOREST_MIN_Z + 2, FOREST_MAX_Z - 2);
      // Keep inside boss arena once boss wakes until defeated
      if (this.boss.active && this.boss.phase !== "dormant" && this.boss.phase !== "dead") {
        const dx = p.x - FOREST_LANDMARKS.arenaCenter[0];
        const dz = p.z - FOREST_LANDMARKS.arenaCenter[2];
        const d = Math.hypot(dx, dz);
        if (d > 19.5) {
          p.x = FOREST_LANDMARKS.arenaCenter[0] + (dx / d) * 19.5;
          p.z = FOREST_LANDMARKS.arenaCenter[2] + (dz / d) * 19.5;
        }
      }
    } else if (this.act === "crag") {
      p.x = clamp(p.x, -CRAG_HALF_X + 3.5, CRAG_HALF_X - 3.5);
      p.z = clamp(p.z, CRAG_MIN_Z + 2, CRAG_MAX_Z - 4);
    }

    const groundY = terrainHeight(this.act, p.x, p.z);
    if (p.y <= groundY) {
      p.y = groundY;
      p.vy = 0;
      p.grounded = true;
    } else {
      p.grounded = false;
    }

    p.speedPlanar = Math.hypot(p.vx, p.vz);
    // Natural 3rd-person character facing: turn smoothly toward travel direction when moving freely,
    // and snap shoulders straight toward camera aim whenever drawing/aiming/striking!
    if (p.aiming || p.drawing || p.meleeTimer > 0) {
      p.bodyYaw = moveTowardsAngle(p.bodyYaw, p.yaw, 16.0 * dt);
    } else if (p.speedPlanar > 0.45) {
      const moveYaw = Math.atan2(p.vx, p.vz);
      p.bodyYaw = moveTowardsAngle(p.bodyYaw, moveYaw, 11.5 * dt);
    }
    if (p.grounded && p.speedPlanar > 0.35) {
      p.stridePhase += p.speedPlanar * dt * 1.45;
    }
  }

  private performMeleeStrike(step: number): void {
    const p = this.player;
    const dmg = step === 3 ? 56 : step === 2 ? 40 : 30;

    // 360° auto-target closest threatening foe within lunge range so flanking enemies are effortlessly struck!
    let nearestX = p.x + Math.sin(p.yaw) * 2.0;
    let nearestZ = p.z + Math.cos(p.yaw) * 2.0;
    let nearestD = 6.8;
    let foundTarget = false;
    for (const e of this.enemies) {
      if (e.state === "dead") continue;
      const d = Math.hypot(e.x - p.x, e.z - p.z);
      if (d < nearestD) {
        nearestD = d;
        nearestX = e.x;
        nearestZ = e.z;
        foundTarget = true;
      }
    }
    if (this.act === "forest" && this.boss.active && this.boss.phase !== "dead" && this.boss.phase !== "dormant") {
      const d = Math.hypot(this.boss.x - p.x, this.boss.z - p.z);
      if (d < nearestD + 1.2) {
        nearestD = d;
        nearestX = this.boss.x;
        nearestZ = this.boss.z;
        foundTarget = true;
      }
    }
    if (foundTarget && nearestD > 0.1) {
      const targetYaw = Math.atan2(nearestX - p.x, nearestZ - p.z);
      p.bodyYaw = targetYaw;
      p.yaw = moveTowardsAngle(p.yaw, targetYaw, 1.35);
    } else {
      p.bodyYaw = p.yaw;
    }

    const fx = Math.sin(p.bodyYaw);
    const fz = Math.cos(p.bodyYaw);
    this.emit("meleeSwing", p.x + fx * 0.9, p.y + 1.15, p.z + fz * 0.9, 0.85 + step * 0.18);
    // Crisp golden sweeping bow-staff slash arc right in front of hero
    this.spawnBurst("slash", p.x + fx * 1.45, p.y + 1.18, p.z + fz * 1.45, 0.24, step === 3 ? 2.45 : 1.95);

    let hitAny = false;
    for (const e of this.enemies) {
      if (e.state === "dead") continue;
      const dx = e.x - p.x;
      const dz = e.z - p.z;
      const d = Math.hypot(dx, dz);
      // Generous close-quarters 360° sweep (<3.4m) OR wide forward strike cone (<4.6m)
      const dot = d > 0.01 ? (dx * fx + dz * fz) / d : 1;
      if (d <= 3.4 || (d <= 4.6 && dot > -0.1)) {
        this.damageEnemy(e, dmg, step === 3, true);
        const kb = step === 3 ? 1.85 : 1.15;
        const obstacles = getStaticObstacles(this.act, this.thornGateOpen, this.boss.phase === "dead");
        const pushed = resolveCircleObstacles(e.x + (dx / (d || 1)) * kb, e.z + (dz / (d || 1)) * kb, 0.65, obstacles);
        e.x = pushed.x;
        e.z = pushed.z;
        e.y = terrainHeight(this.act, e.x, e.z);
        hitAny = true;
      }
    }

    if (this.act === "forest" && this.boss.active && this.boss.phase !== "dead" && this.boss.phase !== "dormant") {
      const dx = this.boss.x - p.x;
      const dz = this.boss.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d <= CONFIG.MELEE_REACH + 2.6) {
        this.damageBoss(dmg, step === 3);
        hitAny = true;
      }
    }

    if (hitAny) {
      this.emit("meleeHit", p.x + fx * 1.6, p.y + 1.25, p.z + fz * 1.6, step === 3 ? 1.3 : 0.95);
      this.spawnBurst("hit", p.x + fx * 1.6, p.y + 1.25, p.z + fz * 1.6, 0.3, step === 3 ? 1.85 : 1.4);
    }
  }

  private findGroundInteraction(): { prompt: string; execute: () => void } | null {
    const p = this.player;

    // 1. Stealth takedown behind an unalerted sentry
    for (const e of this.enemies) {
      if (e.state === "dead" || e.kind !== "sentry" || e.alerted) continue;
      const d = Math.hypot(e.x - p.x, e.z - p.z);
      if (d <= CONFIG.TAKEDOWN_RANGE) {
        return {
          prompt: "F · Silent Takedown",
          execute: () => {
            this.damageEnemy(e, 200, true, false);
            this.metrics.takedowns++;
            this.metrics.score += 120;
            this.emit("stealthTakedown", e.x, e.y + 1.2, e.z, 1.2);
            this.addPopup("SILENT TAKEDOWN +120", "#f2c96b", e.x, e.y + 2.2, e.z);
          }
        };
      }
    }

    // 2. Shrines (pray to restore HP, Sages' Blessing, and Spirit)
    for (const sh of this.shrines) {
      const d = Math.hypot(sh.x - p.x, sh.z - p.z);
      if (d <= CONFIG.INTERACT_RANGE) {
        return {
          prompt: `F · Pray at ${sh.name}`,
          execute: () => this.prayAtShrine(sh)
        };
      }
    }

    // 3. Cleared Sacred Hearths in Valley
    if (this.act === "valley") {
      for (const camp of this.camps) {
        if (!camp.cleared || camp.lit) continue;
        const d = Math.hypot(camp.x - p.x, camp.z - p.z);
        if (d <= CONFIG.INTERACT_RANGE + 1.0) {
          return {
            prompt: `F · Kindle ${camp.name}`,
            execute: () => this.kindleHearth(camp)
          };
        }
      }

      // 4. Elder Sage under the banyan
      const dSage = Math.hypot(VALLEY_LANDMARKS.sage[0] - p.x, VALLEY_LANDMARKS.sage[2] - p.z);
      if (dSage <= CONFIG.INTERACT_RANGE + 0.8) {
        return {
          prompt: "F · Speak with Elder Sage",
          execute: () => {
            this.spokeToSage = true;
            const litCount = this.camps.filter((c) => c.lit).length;
            if (litCount === 0) {
              this.sayDialogue("Three valley hearths lie dark. Cross the eastern river ford first—each relit hearth grants a sacred arrow.", 6.0);
            } else if (litCount < 3) {
              this.sayDialogue(`${litCount} of 3 hearths burn again. Seek the crimson banners across the meadow and the western cliff shelf.`, 5.5);
            } else if (!this.thornGateOpen) {
              this.sayDialogue("All three hearths blaze! Draw an Ember Arrow and burn the thorns choking the northern valley gate.", 5.5);
            } else {
              this.sayDialogue("The northern path stands open. Step through to confront the Shadow Wood.", 4.5);
            }
          }
        };
      }

      // 5. Thorn Gate if Fire arrow unlocked and standing right by it
      const dGate = Math.hypot(VALLEY_LANDMARKS.thornGate[0] - p.x, VALLEY_LANDMARKS.thornGate[2] - p.z);
      if (dGate <= 6.0 && !this.thornGateOpen && p.unlockedArrows.includes("fire")) {
        return {
          prompt: "F · Ignite Thorn Gate with Ember Arrow",
          execute: () => this.burnThornGate()
        };
      }
    }

    // 6. Crag Golden Sun-Eagle
    if (this.act === "crag") {
      const dEagle = Math.hypot(CRAG_LANDMARKS.eagleNest[0] - p.x, CRAG_LANDMARKS.eagleNest[2] - p.z);
      if (dEagle <= 7.2) {
        return {
          prompt: "F · Take Flight with the Sun-Eagle",
          execute: () => this.launchEagleFlight()
        };
      }
    }

    // 7. Close-quarters combat strike via F when an alerted foe is right beside the player
    for (const e of this.enemies) {
      if (e.state === "dead" || !e.alerted) continue;
      if (Math.hypot(e.x - p.x, e.z - p.z) <= 4.5 && p.meleeCooldown <= 0) {
        return {
          prompt: "Q / F · Bow-Staff Strike",
          execute: () => {
            p.meleeStep = (p.meleeStep % 3) + 1;
            p.meleeTimer = CONFIG.MELEE_STEP_DURATION;
            p.meleeCooldown = 0.34;
            p.drawing = false;
            p.drawCharge = 0;
            this.performMeleeStrike(p.meleeStep);
          }
        };
      }
    }

    return null;
  }

  private prayAtShrine(sh: ShrineState): void {
    const p = this.player;
    p.prayTimer = 0.85;
    if (!sh.discovered) {
      sh.discovered = true;
      this.metrics.shrinesFound++;
      p.maxSpirit += CONFIG.SPIRIT_PER_SHRINE;
      this.metrics.score += 100;
      this.addPopup("SHRINE BLESSED · +15 MAX SPIRIT", "#5ec8ff", sh.x, sh.y + 2.5, sh.z);
    } else {
      this.addPopup("SAGES' BLESSING RESTORED", "#f2c96b", sh.x, sh.y + 2.4, sh.z);
    }
    p.hp = p.maxHp;
    p.blessing = p.maxBlessing;
    p.spirit = p.maxSpirit;
    this.lastShrineX = sh.x;
    this.lastShrineZ = sh.z;
    sh.pulse = 1.0;
    this.emit("pray", sh.x, sh.y + 1.4, sh.z, 1);
    this.spawnBurst("blessing", sh.x, sh.y + 1.2, sh.z, 0.85, 2.2);
    this.sayDialogue("The Sages' Blessing shields you from harm, and your Spirit runs full.", 4.5);
  }

  private kindleHearth(camp: CampState): void {
    if (camp.lit) return;
    camp.lit = true;
    camp.fireIntensity = 1;
    this.metrics.hearthsLit++;
    this.metrics.score += 250;
    this.emit("hearthLit", camp.x, camp.y + 1.4, camp.z, 1.3);
    this.spawnBurst("fire", camp.x, camp.y + 1.2, camp.z, 1.2, 5.2);
    this.addPopup(`${camp.name.toUpperCase()} LIT +250`, "#ff9436", camp.x, camp.y + 2.6, camp.z);

    if (camp.reward && !this.player.unlockedArrows.includes(camp.reward)) {
      this.player.unlockedArrows = [...this.player.unlockedArrows, camp.reward];
      this.player.selectedArrow = camp.reward;
      this.player.spirit = this.player.maxSpirit;
      this.emit("giftUnlocked", camp.x, camp.y + 1.8, camp.z, 1.2);
      const giftLabel = ARROW_LABEL[camp.reward];
      const hint =
        camp.reward === "rope"
          ? "Press R or 2 to equip. Draws you up cliffs and ledges (15 SP)."
          : camp.reward === "wind"
            ? "Press R or 3 to equip. Creates an updraft launching you skyward (20 SP)."
            : "Press R or 4 to equip. Explosive fire that burns the northern Thorn Gate (25 SP).";
      this.showBanner(`GIFT UNLOCKED · ${giftLabel.toUpperCase()}`, hint, 4.0);
      this.sayDialogue(`You received the ${giftLabel}! ${hint}`, 5.5);
    }
  }

  private burnThornGate(): void {
    if (this.thornGateOpen) return;
    this.thornGateOpen = true;
    this.thornBurnProgress = 0.01;
    const [gx, , gz] = VALLEY_LANDMARKS.thornGate;
    const gy = terrainHeight("valley", gx, gz);
    this.metrics.score += 300;
    this.emit("thornBurn", gx, gy + 2.0, gz, 1.4);
    this.spawnBurst("fire", gx, gy + 2.0, gz, 1.4, 7.0);
    this.addPopup("THORN GATE BURNED +300", "#ff7722", gx, gy + 3.5, gz);
    this.sayDialogue("The thorns turn to ash! Step north through the gate into the Shadow Wood.", 5.0);
  }

  private launchEagleFlight(): void {
    this.cragEagleMet = true;
    this.emit("actAdvance", this.player.x, this.player.y, this.player.z, 1.3);
    this.loadAct("flight", false);
  }

  private stepBow(dt: number, input: GameInput): void {
    const p = this.player;
    if (p.dodgeTimer > 0 || p.meleeTimer > 0 || p.prayTimer > 0) {
      p.drawing = false;
      p.drawCharge = 0;
      return;
    }

    if (input.fireHeld && !this.wheelOpen) {
      p.drawing = true;
      p.drawCharge = Math.min(1, p.drawCharge + dt / CONFIG.BOW_DRAW_FULL);
    } else if (this.prevFireHeld && p.drawing) {
      this.looseArrow(p.drawCharge);
      p.drawing = false;
      p.drawCharge = 0;
    } else if (input.fireTap && !this.wheelOpen) {
      // Fast tap completed between two 60 Hz frames: fire immediately so zero clicks/key taps are ever dropped!
      this.looseArrow(0.35);
      p.drawing = false;
      p.drawCharge = 0;
    }
  }

  private looseArrow(charge: number): void {
    const p = this.player;
    let kind: ArrowKind = p.selectedArrow;
    const cost = ARROW_COST[kind];
    if (cost > 0 && p.spirit < cost) {
      this.addPopup("NOT ENOUGH SPIRIT", "#9ec8ff", p.x, p.y + 2.2, p.z);
      kind = "plain";
    } else if (cost > 0) {
      p.spirit -= cost;
    }

    const speed = CONFIG.ARROW_SPEED_MIN + (CONFIG.ARROW_SPEED_MAX - CONFIG.ARROW_SPEED_MIN) * charge;
    const originX = this.act === "flight" ? p.flightX + p.harnessSwayX : p.x;
    const originY = this.act === "flight" ? p.flightY - 2.6 : p.y + 1.48;
    const originZ = this.act === "flight" ? p.flightZ + 0.6 : p.z;

    let dirX = Math.sin(p.yaw) * Math.cos(p.pitch);
    let dirY = -Math.sin(p.pitch);
    let dirZ = Math.cos(p.yaw) * Math.cos(p.pitch);

    // Generous soft aim assist toward locked target or nearest foe within forward cone
    const assistAngle = this.act === "flight" ? 0.46 : 0.36;
    const assistRange = this.act === "flight" ? 130 : 52;
    let bestDot = Math.cos(assistAngle);
    let bestTarget: [number, number, number] | null = null;
    let lockedDir: [number, number, number] | null = null;

    const consider = (id: string, tx: number, ty: number, tz: number): void => {
      const dx = tx - originX;
      const dy = ty - originY;
      const dz = tz - originZ;
      const d = Math.hypot(dx, dy, dz);
      if (d < 1.0 || d > assistRange) return;
      if (this.lockedEnemyId && id === this.lockedEnemyId) {
        lockedDir = [dx / d, dy / d, dz / d];
        return;
      }
      const dot = (dx * dirX + dy * dirY + dz * dirZ) / d;
      if (dot > bestDot) {
        bestDot = dot;
        bestTarget = [dx / d, dy / d, dz / d];
      }
    };

    for (const e of this.enemies) {
      if (e.state === "dead") continue;
      consider(e.id, e.x, e.y + (e.kind === "giant" ? 2.2 : 1.35), e.z);
    }
    if (this.act === "forest" && this.boss.active && this.boss.phase !== "dead" && this.boss.phase !== "dormant") {
      consider("boss-fiend", this.boss.x, this.boss.y + 2.6, this.boss.z);
    }
    if (this.act === "valley" && kind === "fire" && !this.thornGateOpen) {
      const [gx, , gz] = VALLEY_LANDMARKS.thornGate;
      consider("thorn-gate", gx, terrainHeight("valley", gx, gz) + 2.0, gz);
    }
    const picked = (lockedDir ?? bestTarget) as [number, number, number] | null;
    if (picked) {
      const [tx, ty, tz] = picked;
      const pull = lockedDir ? 0.94 : this.act === "flight" ? 0.88 : 0.78;
      dirX = dirX * (1 - pull) + tx * pull;
      dirY = dirY * (1 - pull) + ty * pull;
      dirZ = dirZ * (1 - pull) + tz * pull;
      const l = Math.hypot(dirX, dirY, dirZ) || 1;
      dirX /= l;
      dirY /= l;
      dirZ /= l;
    }

    // Wind arrow fired downward/near player immediately spawns an updraft gust
    if (kind === "wind" && this.act !== "flight") {
      const gx = originX + dirX * 5.0;
      const gz = originZ + dirZ * 5.0;
      const gy = terrainHeight(this.act, gx, gz);
      this.spawnBurst("wind", gx, gy + 0.5, gz, 1.4, 4.8);
      this.emit("windGust", gx, gy + 1.0, gz, 1.2);
      p.vy = CONFIG.WIND_LIFT_VELOCITY;
      p.grounded = false;
      this.addPopup("GALE UPDRAFT!", "#7cf5ff", p.x, p.y + 2.4, p.z);
      for (const e of this.enemies) {
        if (e.state === "dead") continue;
        if (Math.hypot(e.x - gx, e.z - gz) < 6.5) {
          this.damageEnemy(e, 32, false, true);
        }
      }
      this.metrics.arrowsLoosed++;
      return;
    }

    const aerialBonus = this.act !== "flight" && !p.grounded ? 1.3 : 1.0;
    const baseDamage = Math.round((kind === "fire" ? 78 : 34 + Math.round(34 * charge)) * aerialBonus);
    const spawnX = originX + dirX * 1.15;
    const spawnY = originY + dirY * 0.65 + 0.06;
    const spawnZ = originZ + dirZ * 1.15;
    if (aerialBonus > 1) {
      this.addPopup("AERIAL SHOT!", "#ffe07d", spawnX, spawnY + 0.8, spawnZ);
    }
    // Crisp golden bowstring-release flash right at the bow so every shot is immediately visible!
    this.spawnBurst("hit", spawnX, spawnY, spawnZ, 0.16, kind === "fire" ? 0.95 : 0.52);
    this.projectiles.push({
      id: this.nextProjId++,
      fromPlayer: true,
      kind,
      x: spawnX,
      y: spawnY,
      z: spawnZ,
      vx: dirX * speed,
      vy: dirY * speed + (this.act === "flight" ? 1.2 : 1.8),
      vz: dirZ * speed + (this.act === "flight" ? p.flightSpeed * 0.45 : 0),
      damage: baseDamage,
      age: 0,
      active: true
    });
    this.metrics.arrowsLoosed++;
    this.emit("arrowLoose", spawnX, spawnY, spawnZ, kind === "fire" ? 1.3 : 0.75 + charge * 0.5);
  }

  private stepProjectiles(dt: number): void {
    const p = this.player;
    for (const pr of this.projectiles) {
      if (!pr.active) continue;
      pr.age += dt;
      if (pr.age > 3.6) {
        pr.active = false;
        continue;
      }
      const grav = pr.kind === "boulder" ? 7.0 : pr.kind === "spear" ? 6.5 : this.act === "flight" ? 2.5 : CONFIG.ARROW_GRAVITY;
      pr.vy -= grav * dt;
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      pr.z += pr.vz * dt;

      if (pr.fromPlayer) {
        // Check Thorn Gate hit in Valley
        if (this.act === "valley" && pr.kind === "fire" && !this.thornGateOpen) {
          const [gx, , gz] = VALLEY_LANDMARKS.thornGate;
          const gy = terrainHeight("valley", gx, gz);
          if (Math.hypot(pr.x - gx, pr.z - gz) < 6.2 && Math.abs(pr.y - (gy + 2.2)) < 4.5) {
            pr.active = false;
            this.burnThornGate();
            continue;
          }
        }

        // Check Enemy hits
        let hitSomething = false;
        for (const e of this.enemies) {
          if (e.state === "dead") continue;
          const hitR = e.kind === "giant" ? 2.4 : this.act === "flight" ? 2.6 : 1.15;
          const dx = pr.x - e.x;
          const dz = pr.z - e.z;
          const dy = pr.y - (e.y + (e.kind === "giant" ? 1.8 : 1.0));
          if (Math.hypot(dx, dz) <= hitR && Math.abs(dy) <= (e.kind === "giant" ? 2.8 : 1.5)) {
            pr.active = false;
            hitSomething = true;
            const isHead = dy > (e.kind === "giant" ? 1.2 : 0.45);
            const dmg = Math.round(pr.damage * (isHead ? 1.75 : 1.0));
            this.metrics.arrowsHit++;
            if (isHead) this.metrics.headshots++;
            this.damageEnemy(e, dmg, isHead, pr.kind === "fire");
            if (pr.kind === "fire") {
              this.triggerFireBlast(pr.x, pr.y, pr.z);
            }
            break;
          }
        }
        if (hitSomething) continue;

        // Check Boss hit in Act 2
        if (this.act === "forest" && this.boss.active && this.boss.phase !== "dead" && this.boss.phase !== "dormant") {
          const dx = pr.x - this.boss.x;
          const dz = pr.z - this.boss.z;
          const dy = pr.y - (this.boss.y + 1.8);
          if (Math.hypot(dx, dz) <= 2.2 && Math.abs(dy) <= 2.4) {
            pr.active = false;
            const isHead = dy > 0.7;
            const dmg = Math.round(pr.damage * (isHead ? 1.65 : 1.0));
            this.metrics.arrowsHit++;
            if (isHead) this.metrics.headshots++;
            this.damageBoss(dmg, isHead || pr.kind === "fire");
            if (pr.kind === "fire") {
              this.triggerFireBlast(pr.x, pr.y, pr.z);
            }
            continue;
          }
        }

        // Check ground impact
        const gy = terrainHeight(this.act, pr.x, pr.z);
        if (pr.y <= gy) {
          pr.active = false;
          if (pr.kind === "rope" && this.act !== "flight") {
            const dist = Math.hypot(pr.x - p.x, pr.z - p.z);
            if (dist >= 4 && dist <= CONFIG.ROPE_MAX_RANGE) {
              p.ropeActive = true;
              p.ropeTargetX = pr.x;
              p.ropeTargetY = gy + 0.4;
              p.ropeTargetZ = pr.z;
              this.emit("ropeZip", pr.x, gy + 0.5, pr.z, 1.1);
              this.addPopup("ROPE GRAPPLE!", "#f2c96b", pr.x, gy + 1.8, pr.z);
            }
          } else if (pr.kind === "fire") {
            this.triggerFireBlast(pr.x, gy + 0.4, pr.z);
          }
        }
      } else {
        // Enemy spear or boulder hitting player
        const px = this.act === "flight" ? p.flightX : p.x;
        const py = this.act === "flight" ? p.flightY - 2.6 : p.y + 1.0;
        const pz = this.act === "flight" ? p.flightZ : p.z;
        const hitR = pr.kind === "boulder" ? 2.4 : 1.15;
        if (Math.hypot(pr.x - px, pr.y - py, pr.z - pz) <= hitR) {
          pr.active = false;
          this.damagePlayer(pr.damage);
          continue;
        }
        if (pr.y <= terrainHeight(this.act, pr.x, pr.z)) {
          pr.active = false;
        }
      }
    }

    if (this.projectiles.length > 96) {
      this.projectiles = this.projectiles.filter((pr) => pr.active);
    }
  }

  private triggerFireBlast(x: number, y: number, z: number): void {
    this.emit("fireBlast", x, y, z, 1.3);
    this.spawnBurst("fire", x, y, z, 0.85, 5.2);
    for (const e of this.enemies) {
      if (e.state === "dead") continue;
      if (Math.hypot(e.x - x, e.z - z) <= 5.5) {
        this.damageEnemy(e, 42, false, true);
      }
    }
    if (this.act === "forest" && this.boss.active && this.boss.phase !== "dead" && this.boss.phase !== "dormant") {
      if (Math.hypot(this.boss.x - x, this.boss.z - z) <= 6.2) {
        this.damageBoss(38, true);
      }
    }
  }

  private spawnBurst(kind: BurstFxState["kind"], x: number, y: number, z: number, duration: number, radius: number): void {
    this.bursts.push({ id: this.nextBurstId++, kind, x, y, z, age: 0, duration, radius });
    if (this.bursts.length > 36) this.bursts.shift();
  }

  private stepBursts(dt: number): void {
    for (const b of this.bursts) b.age += dt;
    this.bursts = this.bursts.filter((b) => b.age < b.duration);
  }

  private damageEnemy(e: EnemyState, amount: number, headshot: boolean, stagger: boolean): void {
    if (e.state === "dead") return;
    e.hp = Math.max(0, e.hp - amount);
    e.hurtFlash = 0.25;
    e.alerted = true;
    e.awareness = 1;
    // Alert campmates
    for (const mate of this.enemies) {
      if (mate.campId === e.campId && mate.state !== "dead") {
        mate.alerted = true;
        mate.awareness = 1;
      }
    }

    if (e.hp <= 0) {
      e.state = "dead";
      this.metrics.foesFelled++;
      const pts = e.kind === "giant" ? 150 : headshot ? 110 : 75;
      this.metrics.score += pts;
      this.emit(headshot ? "headshot" : "arrowHit", e.x, e.y + 1.4, e.z, headshot ? 1.3 : 1.0);
      this.addPopup(headshot ? `HEADSHOT +${pts}` : `FELLED +${pts}`, headshot ? "#ffe07d" : "#ff9d5c", e.x, e.y + 2.1, e.z);
      if (this.act === "flight") {
        this.flightFoesFelled++;
        this.checkFlightCampCleared(e.campId);
      } else if (this.act === "valley") {
        this.checkValleyCampCleared(e.campId);
      }
    } else {
      if (stagger) {
        e.state = "reeling";
        e.stateTimer = 0.55;
      }
      this.emit(headshot ? "headshot" : "arrowHit", e.x, e.y + 1.3, e.z, headshot ? 1.15 : 0.75);
      this.addPopup(headshot ? `CRIT ${amount}` : `${amount}`, headshot ? "#ffe07d" : "#f7eedb", e.x, e.y + 1.9, e.z);
    }
  }

  private checkValleyCampCleared(campId: number): void {
    const camp = this.camps.find((c) => c.id === campId);
    if (!camp || camp.cleared) return;
    const alive = this.enemies.some((e) => e.campId === campId && e.state !== "dead");
    if (!alive) {
      camp.cleared = true;
      this.sayDialogue(`${camp.name} is clear! Approach the altar and press F to kindle the sacred hearth.`, 5.0);
    }
  }

  private checkFlightCampCleared(campId: number): void {
    const camp = this.camps.find((c) => c.id === campId);
    if (!camp || camp.cleared) return;
    const alive = this.enemies.some((e) => e.campId === campId && e.state !== "dead");
    if (!alive) {
      camp.cleared = true;
      camp.lit = true;
      camp.fireIntensity = 1;
      this.flightCampsFreed++;
      this.metrics.campsFreed++;
      this.metrics.score += 300;
      this.emit("campFreed", camp.x, camp.y + 2.0, camp.z, 1.3);
      this.spawnBurst("fire", camp.x, camp.y + 1.5, camp.z, 1.3, 6.0);
      this.addPopup(`${camp.name.toUpperCase()} FREED +300`, "#f2c96b", camp.x, camp.y + 4.0, camp.z);
      if (this.flightCampsFreed >= this.flightCampsTotal && !this.flightWayHomeActive) {
        this.flightWayHomeActive = true;
        this.flightWayHomeZ = Math.min(FLIGHT_LENGTH - 25, this.player.flightZ + 110);
        this.showBanner("ALL CAMPS FREED!", "Fly into the golden Light of the Way Home ahead", 4.5);
        this.sayDialogue("Every canyon camp is freed! Steer toward the golden Light of the Way Home ahead.", 6.0);
      }
    }
  }

  private damageBoss(amount: number, buildStagger: boolean): void {
    const b = this.boss;
    if (!b.active || b.phase === "dead") return;
    const mult = b.phase === "staggered" ? 1.55 : 1.0;
    const total = Math.round(amount * mult);
    b.hp = Math.max(0, b.hp - total);
    b.hurtFlash = 0.25;
    if (!b.enraged && b.hp <= b.maxHp * 0.5) {
      b.enraged = true;
      this.showBanner("ASH-CLUB FIEND ENRAGED!", "Its strikes grow faster—aim for the head to stagger", 3.2);
      this.emit("bossRoar", b.x, b.y + 2.4, b.z, 1.3);
    }
    if (buildStagger && b.phase !== "staggered" && b.hp > 0) {
      b.stagger += 38;
      if (b.stagger >= 100) {
        b.stagger = 0;
        b.phase = "staggered";
        b.phaseTimer = 2.6;
        this.emit("bossStagger", b.x, b.y + 2.2, b.z, 1.2);
        this.addPopup("FIEND STAGGERED!", "#ffe07d", b.x, b.y + 3.8, b.z);
      }
    }
    if (b.hp <= 0) {
      b.phase = "dead";
      this.metrics.foesFelled++;
      this.metrics.score += 800;
      this.emit("bossDefeated", b.x, b.y + 2.0, b.z, 1.5);
      this.spawnBurst("fire", b.x, b.y + 2.0, b.z, 1.6, 8.0);
      this.addPopup("ASH-CLUB FIEND DEFEATED +800", "#f2c96b", b.x, b.y + 4.0, b.z);
      this.showBanner("THE SHADOW WOOD FALLS SILENT", "Step north through the golden archway to Sunset Crag", 5.0);
      this.sayDialogue("The Terror of the Shadow Wood has fallen. Proceed north to ascend Sunset Crag.", 6.0);
    } else {
      this.emit("arrowHit", b.x, b.y + 2.2, b.z, 1.0);
      this.addPopup(`${total}`, b.phase === "staggered" ? "#ffe07d" : "#ff9d5c", b.x, b.y + 3.4, b.z);
    }
  }

  private damagePlayer(amount: number): void {
    const p = this.player;
    if (p.dodgeTimer > CONFIG.DODGE_SECONDS - CONFIG.DODGE_SAFE_SECONDS || p.mercyTimer > 0) {
      return;
    }
    p.mercyTimer = 0.65;
    p.hurtTimer = 0.35;
    this.emit("playerHurt", p.x, p.y + 1.2, p.z, 1.0);

    // Sages' Blessing shields Rama first before HP takes damage
    if (p.blessing > 0) {
      const absorbed = Math.min(p.blessing, amount);
      p.blessing -= absorbed;
      const leftover = amount - absorbed;
      if (leftover > 0) p.hp = Math.max(0, p.hp - leftover);
      this.addPopup(`WARD -${Math.round(absorbed)}`, "#f2c96b", p.x, p.y + 2.2, p.z);
    } else {
      p.hp = Math.max(0, p.hp - amount);
      this.addPopup(`-${Math.round(amount)} HP`, "#ff5544", p.x, p.y + 2.2, p.z);
    }

    if (p.hp <= 0) {
      if (this.act === "flight") {
        // In flight, recover spirit & respawn slightly back rather than hard-locking, or defeat on 0 HP
        p.hp = p.maxHp;
        p.blessing = p.maxBlessing;
        p.flightZ = Math.max(0, p.flightZ - 45);
        this.sayDialogue("The Sun-Eagle catches you on the updraft and steadies your flight.", 3.5);
      } else {
        // Return to nearest discovered shrine (matches original Regather / Shrine blessing cycle)
        p.hp = p.maxHp;
        p.blessing = p.maxBlessing;
        p.spirit = p.maxSpirit;
        p.x = this.lastShrineX;
        p.z = this.lastShrineZ + 2.2;
        p.y = terrainHeight(this.act, p.x, p.z);
        this.spawnBurst("blessing", p.x, p.y + 1.2, p.z, 1.0, 4.0);
        this.sayDialogue("The shrine's grace gathers you back, blessing and spirit renewed.", 4.0);
      }
    }
  }

  private stepEnemies(dt: number): void {
    const p = this.player;
    const px = this.act === "flight" ? p.flightX : p.x;
    const py = this.act === "flight" ? p.flightY - 2.6 : p.y + 1.0;
    const pz = this.act === "flight" ? p.flightZ : p.z;

    for (const e of this.enemies) {
      if (e.state === "dead") continue;
      e.hurtFlash = Math.max(0, e.hurtFlash - dt);
      e.attackCooldown = Math.max(0, e.attackCooldown - dt);

      const dx = px - e.x;
      const dz = pz - e.z;
      const dist = Math.hypot(dx, dz);

      if (this.act === "flight") {
        // Canyon camps throw boulders (giants) or spears (sentries) when the eagle approaches
        if (dist < 115 && e.z > p.flightZ - 12 && e.attackCooldown <= 0) {
          e.yaw = Math.atan2(dx, dz);
          const isGiant = e.kind === "giant";
          const projSpeed = isGiant ? 34 : 38;
          const leadT = clamp(dist / projSpeed, 0.2, 2.0);
          const tx = px - p.flightBank * 6 * leadT;
          const ty = py + p.flightVy * 0.3 * leadT;
          const tz = pz + p.flightSpeed * leadT * 0.72;
          const vx = tx - e.x;
          const vy = ty - (e.y + 2.2) + 0.5 * 7.0 * leadT * leadT;
          const vz = tz - e.z;
          const inv = 1 / Math.max(0.25, leadT);
          this.projectiles.push({
            id: this.nextProjId++,
            fromPlayer: false,
            kind: isGiant ? "boulder" : "spear",
            x: e.x,
            y: e.y + 2.2,
            z: e.z,
            vx: vx * inv,
            vy: vy * inv,
            vz: vz * inv,
            damage: isGiant ? 26 : 16,
            age: 0,
            active: true
          });
          e.attackCooldown = isGiant ? 3.2 : 2.8;
        }
        continue;
      }

      // Ground enemies (Valley + Shadow Wood)
      if (e.state === "reeling") {
        e.stateTimer -= dt;
        if (e.stateTimer <= 0) e.state = "closing";
        continue;
      }

      const sightRange = e.kind === "sentry" ? 18 : 15;
      if (!e.alerted) {
        const toPlayerYaw = Math.atan2(dx, dz);
        const angleDiff = Math.abs(wrapAngle(toPlayerYaw - e.yaw));
        const canSee = dist < sightRange && angleDiff < 1.05;
        const canHear = dist < 5.5 && p.speedPlanar > 7.5;
        if (canSee || canHear) {
          e.awareness = Math.min(1, e.awareness + dt * (dist < 8 ? 1.8 : 0.85));
          if (e.awareness >= 1) e.alerted = true;
        } else {
          e.awareness = Math.max(0, e.awareness - dt * 0.35);
        }
        continue;
      }

      const targetYaw = Math.atan2(dx, dz);
      e.yaw = moveTowardsAngle(e.yaw, targetYaw, 5.2 * dt);

      if (e.kind === "sentry") {
        if (dist > 14 && dist < 28) {
          const obstacles = getStaticObstacles(this.act, this.thornGateOpen, this.boss.phase === "dead");
          const res = resolveCircleObstacles(e.x + (dx / dist) * 3.1 * dt, e.z + (dz / dist) * 3.1 * dt, 0.6, obstacles);
          e.x = res.x;
          e.z = res.z;
          e.y = terrainHeight(this.act, e.x, e.z);
        }
        if (dist < 24 && e.attackCooldown <= 0) {
          const tFlight = clamp(dist / 26, 0.15, 1.4);
          this.projectiles.push({
            id: this.nextProjId++,
            fromPlayer: false,
            kind: "spear",
            x: e.x,
            y: e.y + 1.5,
            z: e.z,
            vx: dx / tFlight,
            vy: (py - (e.y + 1.5) + 0.5 * 6.5 * tFlight * tFlight) / tFlight,
            vz: dz / tFlight,
            damage: 16,
            age: 0,
            active: true
          });
          e.attackCooldown = 2.4 + this.rng.next() * 0.7;
          e.state = "striking";
          e.stateTimer = 0.35;
        } else if (e.state === "striking") {
          e.stateTimer -= dt;
          if (e.stateTimer <= 0) e.state = "guarding";
        }
      } else {
        // Footman melee AI: closing -> windup -> striking -> resting
        if (e.state === "guarding" || e.state === "closing") {
          if (dist > 2.4 && dist < 26) {
            const spd = dist > 7 ? 5.2 : 3.8;
            const obstacles = getStaticObstacles(this.act, this.thornGateOpen, this.boss.phase === "dead");
            const res = resolveCircleObstacles(e.x + (dx / dist) * spd * dt, e.z + (dz / dist) * spd * dt, 0.65, obstacles);
            e.x = res.x;
            e.z = res.z;
            e.y = terrainHeight(this.act, e.x, e.z);
            e.state = "closing";
          } else if (dist <= 2.5 && e.attackCooldown <= 0) {
            e.state = "windup";
            e.stateTimer = 0.45;
            e.hitThisSwing = false;
          }
        } else if (e.state === "windup") {
          e.stateTimer -= dt;
          if (e.stateTimer <= 0) {
            e.state = "striking";
            e.stateTimer = 0.25;
          }
        } else if (e.state === "striking") {
          e.stateTimer -= dt;
          if (!e.hitThisSwing && dist <= 2.8) {
            e.hitThisSwing = true;
            this.damagePlayer(20);
          }
          if (e.stateTimer <= 0) {
            e.state = "resting";
            e.stateTimer = 0.65;
            e.attackCooldown = 1.4;
          }
        } else if (e.state === "resting") {
          e.stateTimer -= dt;
          if (e.stateTimer <= 0) e.state = "closing";
        }
      }
    }
  }

  private stepBoss(dt: number): void {
    const b = this.boss;
    const p = this.player;
    if (!b.active || b.phase === "dead") return;
    b.hurtFlash = Math.max(0, b.hurtFlash - dt);
    b.attackCooldown = Math.max(0, b.attackCooldown - dt);

    const dx = p.x - b.x;
    const dz = p.z - b.z;
    const dist = Math.hypot(dx, dz);

    if (b.phase === "dormant") {
      if (p.z > 2.5 || dist < 20) {
        b.phase = "roaring";
        b.phaseTimer = 1.35;
        this.emit("bossRoar", b.x, b.y + 2.6, b.z, 1.4);
        this.showBanner("ASH-CLUB FIEND", "Terror of the Shadow Wood", 3.5);
        this.sayDialogue("The Ash-Club Fiend rises! Dodge its club slams (E) and strike its head to stagger it.", 5.0);
      }
      return;
    }

    const speedMult = b.enraged ? 1.28 : 1.0;

    if (b.phase === "roaring") {
      b.yaw = moveTowardsAngle(b.yaw, Math.atan2(dx, dz), 4.0 * dt);
      b.phaseTimer -= dt;
      if (b.phaseTimer <= 0) b.phase = "stalking";
    } else if (b.phase === "staggered") {
      b.phaseTimer -= dt;
      if (b.phaseTimer <= 0) b.phase = "stalking";
    } else if (b.phase === "stalking") {
      b.yaw = moveTowardsAngle(b.yaw, Math.atan2(dx, dz), 3.4 * speedMult * dt);
      if (dist > 3.8) {
        const moveSpd = 4.5 * speedMult;
        b.x += (dx / dist) * moveSpd * dt;
        b.z += (dz / dist) * moveSpd * dt;
        b.y = terrainHeight("forest", b.x, b.z);
      }
      if (b.attackCooldown <= 0 && dist < 14) {
        b.attackKind = dist > 7.5 ? "leap" : this.rng.next() < 0.55 ? "smash" : "sweep";
        b.phase = "windup";
        b.phaseTimer = (b.attackKind === "leap" ? 0.72 : 0.65) / speedMult;
        b.hitThisSwing = false;
        b.leapStartX = b.x;
        b.leapStartZ = b.z;
        b.leapTargetX = p.x;
        b.leapTargetZ = p.z;
      }
    } else if (b.phase === "windup") {
      b.yaw = moveTowardsAngle(b.yaw, Math.atan2(dx, dz), 4.0 * dt);
      b.phaseTimer -= dt;
      if (b.phaseTimer <= 0) {
        b.phase = "striking";
        b.phaseTimer = b.attackKind === "leap" ? 0.42 : 0.28;
      }
    } else if (b.phase === "striking") {
      b.phaseTimer -= dt;
      if (b.attackKind === "leap") {
        const frac = clamp(1 - b.phaseTimer / 0.42, 0, 1);
        b.x = b.leapStartX + (b.leapTargetX - b.leapStartX) * frac;
        b.z = b.leapStartZ + (b.leapTargetZ - b.leapStartZ) * frac;
        b.y = terrainHeight("forest", b.x, b.z) + Math.sin(frac * Math.PI) * 3.8;
      }
      if (!b.hitThisSwing && b.phaseTimer <= 0.14) {
        b.hitThisSwing = true;
        const strikeR = b.attackKind === "leap" ? 5.2 : b.attackKind === "smash" ? 4.6 : 4.2;
        const slamX = b.x + Math.sin(b.yaw) * 1.8;
        const slamZ = b.z + Math.cos(b.yaw) * 1.8;
        const slamY = terrainHeight("forest", slamX, slamZ);
        this.emit("bossSlam", slamX, slamY, slamZ, b.enraged ? 1.4 : 1.15);
        this.spawnBurst("slam", slamX, slamY + 0.2, slamZ, 0.75, strikeR);
        if (Math.hypot(p.x - slamX, p.z - slamZ) <= strikeR) {
          this.damagePlayer(b.enraged ? 34 : 26);
        }
      }
      if (b.phaseTimer <= 0) {
        b.y = terrainHeight("forest", b.x, b.z);
        b.phase = "recovering";
        b.phaseTimer = (b.enraged ? 0.72 : 1.0);
        b.attackCooldown = b.enraged ? 1.15 : 1.65;
      }
    } else if (b.phase === "recovering") {
      b.phaseTimer -= dt;
      if (b.phaseTimer <= 0) b.phase = "stalking";
    }
  }

  private stepFlight(dt: number, input: GameInput, jumpEdge: boolean, rollEdge: boolean, strikeEdge: boolean): void {
    const p = this.player;
    p.flightBoostCooldown = Math.max(0, p.flightBoostCooldown - dt);
    p.flightBoostTimer = Math.max(0, p.flightBoostTimer - dt);
    p.flightFlapCooldown = Math.max(0, p.flightFlapCooldown - dt);
    p.flightFlapTimer = Math.max(0, p.flightFlapTimer - dt);
    p.mercyTimer = Math.max(0, p.mercyTimer - dt);
    p.hurtTimer = Math.max(0, p.hurtTimer - dt);
    if (p.assaultTimer > 0) p.assaultTimer = Math.max(0, p.assaultTimer - dt);

    // Wingbeat lift (Space)
    if (jumpEdge && p.flightFlapCooldown <= 0) {
      p.flightVy = CONFIG.FLIGHT_FLAP_IMPULSE;
      p.flightFlapTimer = 0.42;
      p.flightFlapCooldown = CONFIG.FLIGHT_FLAP_COOLDOWN;
      this.emit("wingFlap", p.flightX, p.flightY, p.flightZ, 1);
    }

    // Burst of speed (E)
    if (rollEdge && p.flightBoostCooldown <= 0) {
      p.flightBoostTimer = CONFIG.FLIGHT_BOOST_DURATION;
      p.flightBoostCooldown = CONFIG.FLIGHT_BOOST_COOLDOWN;
      this.emit("flightBoost", p.flightX, p.flightY, p.flightZ, 1.1);
    }

    // Eagle's Sky Assault (Q) when flightSpirit >= 100
    if (strikeEdge && p.flightSpirit >= 100) {
      const targetCamp = this.camps
        .filter((c) => !c.cleared)
        .sort((a, b) => Math.hypot(a.x - p.flightX, a.z - p.flightZ) - Math.hypot(b.x - p.flightX, b.z - p.flightZ))[0];
      if (targetCamp) {
        p.flightSpirit = 0;
        p.assaultTimer = 1.1;
        p.assaultTargetX = targetCamp.x;
        p.assaultTargetY = targetCamp.y;
        p.assaultTargetZ = targetCamp.z;
        this.emit("eagleAssault", targetCamp.x, targetCamp.y + 2, targetCamp.z, 1.5);
        this.spawnBurst("assault", targetCamp.x, targetCamp.y + 1.5, targetCamp.z, 1.35, 11.0);
        this.addPopup("SUN-EAGLE SKY ASSAULT!", "#ffe07d", targetCamp.x, targetCamp.y + 5.0, targetCamp.z);
        for (const e of this.enemies) {
          if (e.campId === targetCamp.id && e.state !== "dead") {
            this.damageEnemy(e, 500, true, true);
          }
        }
      }
    }

    const goalSpeed =
      p.flightBoostTimer > 0
        ? CONFIG.FLIGHT_BOOST_SPEED
        : input.moveZ > 0.1
          ? CONFIG.FLIGHT_PRESS_SPEED
          : CONFIG.FLIGHT_CRUISE_SPEED;
    p.flightSpeed += (goalSpeed - p.flightSpeed) * (1 - Math.exp(-5.0 * dt));

    // Steering A/D & Dive S (right-handed +Z flight: Screen-RIGHT moveX=+1 moves toward -X & banks right +Z!)
    const steer = clamp(input.moveX, -1, 1);
    p.flightX = clamp(p.flightX - steer * CONFIG.FLIGHT_STEER_SPEED * dt, -FLIGHT_HALF_X, FLIGHT_HALF_X);
    const goalBank = steer * 0.54;
    p.flightBank += (goalBank - p.flightBank) * (1 - Math.exp(-8 * dt));

    const divePull = input.moveZ < -0.1 ? CONFIG.FLIGHT_DIVE_SPEED : 0;
    p.flightVy -= (CONFIG.FLIGHT_SINK_RATE + divePull * 0.85) * dt;
    p.flightVy *= Math.exp(-1.5 * dt);
    p.flightY = clamp(p.flightY + p.flightVy * dt, CONFIG.FLIGHT_MIN_Y, CONFIG.FLIGHT_MAX_Y);
    p.flightZ += p.flightSpeed * dt;

    // Harness pendulum sway beneath the talons
    const goalSwayX = steer * 1.15 + Math.sin(this.t * 3.1) * 0.16;
    const goalSwayZ = -0.35 - (p.flightSpeed - CONFIG.FLIGHT_CRUISE_SPEED) * 0.03;
    p.harnessSwayX += (goalSwayX - p.harnessSwayX) * (1 - Math.exp(-6.5 * dt));
    p.harnessSwayZ += (goalSwayZ - p.harnessSwayZ) * (1 - Math.exp(-6.5 * dt));

    // Sync world player coordinates to hanging archer
    p.x = p.flightX + p.harnessSwayX;
    p.y = p.flightY - 3.1;
    p.z = p.flightZ + p.harnessSwayZ;
    p.yaw = clamp(p.yaw * Math.exp(-2.0 * dt) - steer * 0.02, -0.85, 0.85);
    p.bodyYaw = p.yaw;

    // Check Rings of Light
    for (const r of this.rings) {
      if (r.collected) {
        r.cooldown = Math.max(0, r.cooldown - dt);
        continue;
      }
      if (Math.hypot(p.flightX - r.x, p.flightY - r.y, p.flightZ - r.z) <= r.radius + 2.4) {
        r.collected = true;
        r.cooldown = 15;
        this.metrics.ringsPassed++;
        this.metrics.score += 60;
        p.flightSpirit = Math.min(100, p.flightSpirit + CONFIG.FLIGHT_RING_SPIRIT);
        p.spirit = Math.min(p.maxSpirit, p.spirit + 25);
        this.emit("ringPass", r.x, r.y, r.z, 1);
        this.spawnBurst("blessing", r.x, r.y, r.z, 0.6, 5.2);
        this.addPopup(
          p.flightSpirit >= 100 ? "SKY ASSAULT READY (Q)!" : `LIGHT RING · ${p.flightSpirit}%`,
          "#ffe07d",
          r.x,
          r.y + 1.5,
          r.z
        );
      }
    }

    // Check Way Home golden beacon victory
    if (this.flightWayHomeActive && p.flightZ >= this.flightWayHomeZ - 14) {
      this.phase = "victory";
      this.metrics.score += 1000;
      this.emit("victory", p.flightX, p.flightY, p.flightZ, 1.5);
      this.showBanner("EVERY HEARTH BURNS AGAIN", "The valley rests in peace", 6.0);
      return;
    }

    // Wrap canyon cleanly if camps remain so the player always gets another pass!
    if (p.flightZ > FLIGHT_LENGTH) {
      p.flightZ = 10;
      for (const r of this.rings) r.collected = false;
      this.sayDialogue("The Sun-Eagle wheels around the sandstone spires for another pass over the remaining camps.", 4.0);
    }
  }

  private stepWildlife(dt: number): void {
    const p = this.player;
    const obstacles = getStaticObstacles("valley", this.thornGateOpen, false);
    for (const w of this.wildlife) {
      w.phase += dt;
      if (w.kind === "peacock") {
        const d = Math.hypot(p.x - w.x, p.z - w.z);
        w.displaying = clamp(w.displaying + (d < 10 ? 1.8 : -0.9) * dt, 0, 1);
        w.yaw = Math.atan2(p.x - w.x, p.z - w.z);
      } else {
        const radius = w.kind === "goldenDeer" ? 4.2 : w.id === "deer-1" ? 1.55 : 2.6;
        const speed = w.kind === "goldenDeer" ? 0.36 : 0.22;
        const rawX = w.homeX + Math.cos(w.phase * speed) * radius;
        const rawZ = w.homeZ + Math.sin(w.phase * speed * 1.1) * radius;
        const res = resolveCircleObstacles(rawX, rawZ, 0.6, obstacles);
        const moveD = Math.hypot(res.x - w.x, res.z - w.z);
        if (moveD > 1e-4) {
          w.yaw = moveTowardsAngle(w.yaw, Math.atan2(res.x - w.x, res.z - w.z), 3.5 * dt);
        }
        w.x = res.x;
        w.z = res.z;
        w.y = terrainHeight("valley", w.x, w.z);
      }
    }
  }

  private stepValleyProgress(dt: number): void {
    for (const sh of this.shrines) {
      if (sh.pulse > 0) sh.pulse = Math.max(0, sh.pulse - dt * 0.8);
    }
    // Step through burned northern Thorn Gate after brief burn flash to enter Act 2 (Shadow Wood)
    if (this.thornGateOpen) {
      this.thornBurnProgress = Math.min(1, this.thornBurnProgress + dt * 2.2);
      const [gx, , gz] = VALLEY_LANDMARKS.thornGate;
      if (this.thornBurnProgress >= 0.45 && Math.hypot(this.player.x - gx, this.player.z - gz) < 4.5) {
        this.emit("actAdvance", this.player.x, this.player.y, this.player.z, 1.2);
        this.loadAct("forest", false);
      }
    }
  }

  private stepForestProgress(): void {
    if (this.boss.phase === "dead") {
      const [px, , pz] = FOREST_LANDMARKS.cragPortal;
      if (Math.hypot(this.player.x - px, this.player.z - pz) < 4.8) {
        this.emit("actAdvance", this.player.x, this.player.y, this.player.z, 1.2);
        this.loadAct("crag", false);
      }
    }
  }

  private stepCragProgress(actEdge: boolean): void {
    const [ex, , ez] = CRAG_LANDMARKS.eagleNest;
    const d = Math.hypot(this.player.x - ex, this.player.z - ez);
    if (d < 4.4 || (d < 7.5 && actEdge)) {
      this.launchEagleFlight();
    }
  }

  private updateObjective(): void {
    if (this.act === "valley") {
      const lit = this.camps.filter((c) => c.lit).length;
      if (!this.spokeToSage && lit === 0) {
        this.objectiveText = "Speak with the elder sage beneath the banyan, or cross east to Ford Hearth";
      } else if (lit < 3) {
        const nextCamp = this.camps.find((c) => !c.lit);
        this.objectiveText = nextCamp?.cleared
          ? `Kindle ${nextCamp.name} (${lit}/3 hearths lit)`
          : `Clear & relight ${nextCamp?.name ?? "remaining hearth"} (${lit}/3 hearths lit)`;
      } else if (!this.thornGateOpen) {
        this.objectiveText = "Burn the northern Thorn Gate with an Ember Arrow (R / 4)";
      } else {
        this.objectiveText = "Step north through the open gate into the Shadow Wood";
      }
    } else if (this.act === "forest") {
      if (this.boss.phase === "dead") {
        this.objectiveText = "Step north through the golden archway to Sunset Crag";
      } else if (this.boss.phase === "dormant") {
        this.objectiveText = "Press through the Shadow Wood into the Hollow Grove";
      } else {
        this.objectiveText = `Defeat the Ash-Club Fiend (${Math.ceil(this.boss.hp)}/${this.boss.maxHp} HP)`;
      }
    } else if (this.act === "crag") {
      this.objectiveText = "Climb Sunset Crag and speak with the Golden Sun-Eagle (F)";
    } else {
      if (this.flightWayHomeActive) {
        this.objectiveText = "Fly into the golden Light of the Way Home ahead";
      } else if (this.player.flightSpirit >= 100) {
        this.objectiveText = `Sky Assault READY (Q)! Free canyon camps (${this.flightCampsFreed}/${this.flightCampsTotal})`;
      } else {
        this.objectiveText = `Fly through Rings of Light & free canyon camps (${this.flightCampsFreed}/${this.flightCampsTotal})`;
      }
    }
  }

  currentWaypoint(): ObjectiveTarget {
    if (this.act === "valley") {
      const nextCamp = this.camps.find((c) => !c.lit);
      if (!this.spokeToSage && this.camps.every((c) => !c.lit)) {
        const [sx, , sz] = VALLEY_LANDMARKS.sage;
        return { label: "Elder Sage", x: sx, y: terrainHeight("valley", sx, sz) + 2.4, z: sz, visible: this.markersVisible };
      }
      if (nextCamp) {
        return { label: nextCamp.name, x: nextCamp.x, y: nextCamp.y + 3.2, z: nextCamp.z, visible: this.markersVisible };
      }
      const [gx, , gz] = VALLEY_LANDMARKS.thornGate;
      return {
        label: this.thornGateOpen ? "Shadow Wood" : "Thorn Gate",
        x: gx,
        y: terrainHeight("valley", gx, gz) + 3.6,
        z: gz,
        visible: this.markersVisible
      };
    }
    if (this.act === "forest") {
      if (this.boss.phase === "dead") {
        const [px, , pz] = FOREST_LANDMARKS.cragPortal;
        return { label: "Sunset Crag", x: px, y: terrainHeight("forest", px, pz) + 3.2, z: pz, visible: this.markersVisible };
      }
      return { label: "Hollow Grove", x: this.boss.x, y: this.boss.y + 4.2, z: this.boss.z, visible: this.markersVisible };
    }
    if (this.act === "crag") {
      const [ex, ey, ez] = CRAG_LANDMARKS.eagleNest;
      return { label: "Sun-Eagle", x: ex, y: ey + 3.0, z: ez, visible: this.markersVisible };
    }
    if (this.flightWayHomeActive) {
      return { label: "Way Home", x: 0, y: 18, z: this.flightWayHomeZ, visible: this.markersVisible };
    }
    const nextCamp = this.camps.find((c) => !c.cleared && c.z > this.player.flightZ - 20) ?? this.camps.find((c) => !c.cleared);
    if (nextCamp) {
      return { label: nextCamp.name, x: nextCamp.x, y: nextCamp.y + 4.5, z: nextCamp.z, visible: this.markersVisible };
    }
    return { label: "Way Home", x: 0, y: 18, z: this.flightWayHomeZ, visible: this.markersVisible };
  }

  snapshot(): EmberbowSnapshot {
    return {
      frame: this.frame,
      t: this.t,
      act: this.act,
      phase: this.phase,
      timeScale: this.timeScale,
      player: { ...this.player, unlockedArrows: [...this.player.unlockedArrows] },
      camps: this.camps.map((c) => ({ ...c })),
      shrines: this.shrines.map((s) => ({ ...s })),
      enemies: this.enemies.map((e) => ({ ...e })),
      projectiles: this.projectiles.filter((p) => p.active).map((p) => ({ ...p })),
      bursts: this.bursts.map((b) => ({ ...b })),
      boss: { ...this.boss },
      rings: this.rings.map((r) => ({ ...r })),
      wildlife: this.wildlife.map((w) => ({ ...w })),
      thornGateOpen: this.thornGateOpen,
      thornBurnProgress: this.thornBurnProgress,
      spokeToSage: this.spokeToSage,
      cragEagleMet: this.cragEagleMet,
      markersVisible: this.markersVisible,
      wheelOpen: this.wheelOpen,
      lockedEnemyId: this.lockedEnemyId,
      aimedEnemyId: this.aimedEnemyId,
      promptText: this.promptText,
      objectiveText: this.objectiveText,
      dialogueText: this.dialogueText,
      dialogueTimer: this.dialogueTimer,
      bannerTitle: this.bannerTitle,
      bannerSub: this.bannerSub,
      bannerTimer: this.bannerTimer,
      waypoint: this.currentWaypoint(),
      flightWayHomeActive: this.flightWayHomeActive,
      flightWayHomeZ: this.flightWayHomeZ,
      flightFoesFelled: this.flightFoesFelled,
      flightFoesTotal: this.flightFoesTotal,
      flightCampsFreed: this.flightCampsFreed,
      flightCampsTotal: this.flightCampsTotal,
      metrics: { ...this.metrics },
      popups: this.popups.slice()
    };
  }
}
