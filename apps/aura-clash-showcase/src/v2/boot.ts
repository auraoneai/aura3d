// apps/aura-clash-showcase/src/v2/boot.ts — Aura Clash v2 shell (T2.1).
// §6.9.3 S-presentation: the fighting sim is the engine's
// createFightingGameKit (kinematic bodies + combat world + opponent AI +
// camera director); the route owns the arena, lighting, fighting rig, VFX
// glue, HUD and evidence. Positions/facing sync from kit bodies each frame
// and embedded GLB clips are driven from kit actor states via
// scene/fighter-animation.ts (kept src/gameplay clip maps, exact clip names).
import { createAutoplayHarness, createGame, createImpactRig, lookManifest, readAutoplayFlag } from "@aura3d/game";
import { installSafetyNet } from "@aura3d/debug";
import { camera, createFightingGameKit, installQaHooks, scene } from "@aura3d/engine";
import type { FightingGameSnapshot } from "@aura3d/engine";
import { auraClashEnvironment, auraClashLights } from "./scene/lighting";
import { auraClashWorldNodes, BRAZIER_FLAME_NODES, KO_TITLE_HEIGHT, KO_TITLE_NODE, P1_NODE, P2_NODE, HIT_FLASH_NODE } from "./scene/world";
import { createAuraClashFightingRig } from "./scene/camera";
import { auraClashFxFrame } from "./scene/fx";
import { AURA_CLASH_KO_DOWN_SECONDS, createAuraClashFighterAnimations, fighterYawForFacing } from "./scene/fighter-animation";
import { publishAuraClashEvidence } from "./evidence";
import { FIGHT_ACTIONS, auraClashAutopilotWants, createAuraClashAutopilot, resetAuraClashAutopilot } from "./autopilot";
import { applyAuraClashScenario } from "./scenarios";
import { assets } from "../aura-assets.route";

const ROUTE_FLAG = "A3D_QR_ROUTE_AURA_CLASH" as const;
const EXPOSURE_EV = -0.3;
// A classic 99-count clock: the paced autopilot round runs ~30-50 s, so the KO always lands before time.
const ROUND_SECONDS = 99;
/** Seed for the rival AI rolls (kit `random`), so an autoplay round replays the same fight. */
const FIGHT_SEED = 0xc1a5;
const audioCueLog: string[] = [];
const pushCue = (cue: string) => {
  audioCueLog.push(cue);
  if (audioCueLog.length > 64) audioCueLog.shift();
};

const target = document.getElementById("app") ?? document.body;

// --- Fighting sim: kinematic bodies + combat world + AI opponent. --------
let fightRng = FIGHT_SEED >>> 0;
/** mulberry32 for the kit's rival AI (guard and jab rolls); reseeded on every round restart. */
function fightRandom(): number {
  fightRng = (fightRng + 0x6d2b79f5) >>> 0;
  let t = fightRng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const kit = createFightingGameKit({
  playerId: "p1",
  opponentId: "p2",
  opponentAi: true,
  random: fightRandom,
  target: window,
  stage: { width: 6.8 }
});

const fighterAnimations = createAuraClashFighterAnimations();

const round = { number: 1, timeLeft: ROUND_SECONDS };
let latestSnapshot: FightingGameSnapshot = kit.snapshot();
let hitStopUntilMs = 0;
let koPlayed = false;
/** Real-time hit-stop + camera trauma + FOV kick on every contact (createImpactRig, lessons M2); the rig reads it. */
const impact = createImpactRig();
/** Real seconds since the knockout (-1 before it); the ceremony clock. */
let koTitleAge = -1;
/** The in-world "K O" starts rising once the loser's KO clip has the body on the deck. */
const KO_TITLE_DELAY_SECONDS = AURA_CLASH_KO_DOWN_SECONDS;
/** Seconds for the in-world "K O" to finish rising; the §6.1 signature is the risen title over the downed fighter. */
const KO_TITLE_RISE_SECONDS = 0.35;
/** Ceremony age at which the title has fully risen. */
const KO_TITLE_RISEN_AGE = KO_TITLE_DELAY_SECONDS + KO_TITLE_RISE_SECONDS;
/**
 * Risen title centre height (m), on the -0.9 m plane behind the fight line. From the default fight camera the cap
 * band (1.9-2.5 m) projects to 10-26% of frame height at 1280x720 and 720x450 (the closest dolly) and 13-38% at
 * 390x844 (which dollies back with separation): over the standing winner's head (27-40%) and under the HUD strip.
 */
const KO_TITLE_Y = 2.2;
const KO_TITLE_Z = -0.9;
/** Title width (m) at full scale: K + gap + O at KO_TITLE_HEIGHT (scene/world.ts koTitleNode). */
const KO_TITLE_WIDTH = KO_TITLE_HEIGHT * (0.85 + 0.3 + 0.84);
/**
 * The neon sign practicals stand at x ±2.85 (scene/world.ts). The emissive sign draws over the title when they
 * overlap on screen, so the title's centre stays far enough inside them that its full width clears both signs.
 */
const KO_TITLE_MAX_ABS_X = 2.85 - 0.16 / 2 - KO_TITLE_WIDTH / 2 - 0.1;
/**
 * Scale that keeps the title inside 80% of the frame width on narrow screens. The fight camera at 390x844 frames
 * about 2 m across the title plane at the closest dolly, so the 1.2 m title would crowd the edges.
 */
function koTitleX(): number {
  // Centred on the fighters' live midpoint (the point the fight camera frames), kept clear of the neon signs.
  const mid = (latestSnapshot.player.position[0] + latestSnapshot.opponent.position[0]) / 2;
  return Math.max(-KO_TITLE_MAX_ABS_X, Math.min(KO_TITLE_MAX_ABS_X, mid));
}

function koTitleFit(): number {
  const canvas = typeof document === "undefined" ? null : document.querySelector<HTMLCanvasElement>("#app canvas");
  const aspect = canvas && canvas.clientHeight > 0 ? canvas.clientWidth / canvas.clientHeight : 16 / 9;
  // Closest dolly: 1.8 m subject at half of a 32° frame -> 6.28 m to the fight line, 7.18 m to the title plane.
  const frameWidth = 2 * Math.tan(16 * Math.PI / 180) * 7.18 * aspect;
  return Math.min(1, (0.8 * frameWidth) / KO_TITLE_WIDTH);
}
/** The fighting kit's default rules.maxMeter (createFightingGameKit; the route does not override it). */
const AURA_CLASH_MAX_METER = 100;
let presentClock = 0;

const game = createGame({
  id: "aura-clash-showcase",
  target,
  layout: "full-bleed",
  // FLAG-3: a bare {nodes:[...]} object is not an AuraSceneSnapshot — the real
  // impl normalizes via the scene() builder (schema/background/camera/…), so
  // build the snapshot the same way every other v2 route does.
  scene: () =>
    scene()
      .background("#070b12")
      .camera(
        // Static fallback only — the fighting rig drives the live camera;
        // keep the same 32° fov solve so the first frame matches the rig's.
        camera.orbit({ target: [0, 1, 0], distance: 6.3, fov: 32 })
      )
      .addMany(auraClashWorldNodes())
      .addMany(auraClashLights())
      .add(auraClashEnvironment()),
  hud: {
    theme: "fighting",
    maxScreenFraction: 0.15,
    widgets: [
      { id: "health-p1", kind: "prompt", anchor: "top-left", label: "MARA VOLT" },
      { id: "timer", kind: "prompt", anchor: "top" },
      { id: "health-p2", kind: "prompt", anchor: "top-right", label: "ROOK ATLAS" },
      { id: "round", kind: "prompt", anchor: "bottom-left" },
      { id: "meter", kind: "prompt", anchor: "bottom-right" }
    ]
  },
  touch: {
    preset: "dpad-4btn",
    bindings: {
      left: "moveLeft", right: "moveRight", block: "guard",
      light: "light", heavy: "heavy", special: "special", jump: "jump"
    }
  },
  sound: {
    cues: {
      hit: { asset: assets.auraClashHitSfx, variants: 6 },
      whoosh: { asset: assets.auraClashDashSfx, variants: 3 },
      blocked: { asset: assets.auraClashGuardSfx, variants: 2 },
      special: { asset: assets.auraClashSpecialSfx, variants: 2 },
      jump: { asset: assets.auraClashJumpSfx, variants: 2 },
      announcer: { asset: assets.auraClashKoSfx, variants: 2 },
      "round-start": { asset: assets.auraClashDrawSfx, variants: 1 },
      win: { asset: assets.auraClashWinSfx, variants: 1 }
    }
  },
  juice: {
    "hit-stop": { duration: 0.07, scope: "actors" },
    "ko-slow-mo": { scale: 0.35, ms: 1100 }
  },
});

// Pause/resume with tab visibility (menu/user toggles from P + Esc).
document.addEventListener("visibilitychange", () => {
  if (document.hidden) game.session.pause("visibility");
  else game.session.resume();
});
window.addEventListener("keydown", (ev) => {
  if (ev.code === "Escape" || ev.code === "KeyP") {
    game.session.paused ? game.session.resume() : game.session.pause("user");
  }
});

const rigFeel: { offset: readonly [number, number, number]; fovDeltaDeg: number } = { offset: [0, 0, 0], fovDeltaDeg: 0 };
const rig = createAuraClashFightingRig({ feel: () => rigFeel });

function processAuraClashFrame(sdt: number): void {
  // Fighter pose sync: kit bodies → runtime nodes; clip selection below.
  const p1 = game.app.nodes.get(P1_NODE);
  if (p1) {
    const pos = latestSnapshot.player.position;
    p1.setPosition(pos[0], pos[1], pos[2]);
    p1.setRotation(0, fighterYawForFacing(latestSnapshot.player.facing ?? 1), 0);
  }
  const p2 = game.app.nodes.get(P2_NODE);
  if (p2) {
    const pos = latestSnapshot.opponent.position;
    p2.setPosition(pos[0], pos[1], pos[2]);
    p2.setRotation(0, fighterYawForFacing(latestSnapshot.opponent.facing ?? -1), 0);
  }

  // Combat events → fx + juice + audio intents. The frame call runs even
  // with no events so the hit-flash window expires on schedule.
  const events = kit.combat.consumeEvents();
  auraClashFxFrame({
    game: { fx: game.fx, session: game.session },
    app: game.app,
    hitFlash: game.app.nodes.get(HIT_FLASH_NODE)
  }, events);
  // Frame-local reaction signals (consume-on-use): hit/blocked events and
  // the stun they cause land in the same kit update, so damage/blocked are
  // built fresh per frame and can never leak stale severity into a later hit.
  const frameHitDamage: Partial<Record<"p1" | "p2", number>> = {};
  const frameBlocked: Partial<Record<"p1" | "p2", boolean>> = {};
  if (events.length > 0) {
    for (const ev of events) {
      if (ev.type === "hit") {
        pushCue("hit");
        if (ev.targetId === "p1" || ev.targetId === "p2") {
          frameHitDamage[ev.targetId] = ev.damage ?? 0;
        }
        hitStopUntilMs = performance.now() + 95;
        const heavy = (ev.damage ?? 0) >= 12;
        impact.trigger({ freezeSeconds: heavy ? 0.09 : 0.05, trauma: heavy ? 0.34 : 0.18, fovKickDeg: heavy ? -1.4 : -0.6 });
      } else if (ev.type === "whiff") {
        pushCue("whoosh");
      } else if (ev.type === "blocked") {
        pushCue("blocked");
        impact.trigger({ freezeSeconds: 0.03, trauma: 0.08 });
        if (ev.targetId === "p1" || ev.targetId === "p2") {
          frameBlocked[ev.targetId] = true;
        }
      } else if (ev.type === "knockout" && !koPlayed) {
        koPlayed = true;
        koTitleAge = 0;
        impact.trigger({ freezeSeconds: 0.14, trauma: 0.5, fovKickDeg: -2.5 });
        pushCue("announcer");
        pushCue("win");
      } else if (ev.type === "round-reset") {
        koPlayed = false;
        koTitleAge = -1;
        round.number += 1;
        round.timeLeft = ROUND_SECONDS;
      }
    }
  }
  // Clip drive: kit actor states + health → embedded GLB clips on both rigs. After the KO the clips run on real
  // time in presentAuraClashCeremony instead (the session clock stops under the KO freeze and round lock).
  if (!koPlayed) {
    fighterAnimations.update(sdt, latestSnapshot, {
      playerCrouch: kit.input.held("crouch"),
      lastHitDamage: frameHitDamage,
      blocked: frameBlocked
    });
  }

  round.timeLeft = Math.max(0, round.timeLeft - sdt);
  if (koPlayed && round.timeLeft <= 0) { /* next round handled by round-reset */ }

  // HUD (fight theme: slanted bars read health; meter reads stock).
  const snap = latestSnapshot;
  const a1 = snap.combat.actors.find((a) => a.id === "p1");
  const a2 = snap.combat.actors.find((a) => a.id === "p2");
  game.hud.set("health-p1", `${Math.max(0, Math.round(a1?.health ?? 100))}`);
  game.hud.set("health-p2", `${Math.max(0, Math.round(a2?.health ?? 100))}`);
  game.hud.set("timer", `${Math.ceil(round.timeLeft)}`);
  game.hud.set("round", `ROUND ${round.number}`);
  // The fighting kit's meter runs 0..rules.maxMeter (default 100) and is not clamped on gain, so show it as a
  // share of that maximum, capped at full.
  game.hud.set("meter", `${Math.round(Math.min(1, Math.max(0, (a1?.meter ?? 0) / AURA_CLASH_MAX_METER)) * 100)}%`);
}

/**
 * §6.1 KO freeze: the in-world "K O" rises over the stage after a knockout and holds until the round resets; the
 * brazier flames flicker on presentation time and flare on the KO. Presentation only: the kit sim never reads it.
 */
function presentAuraClashCeremony(dt: number): void {
  presentClock += dt;
  // After the KO the fight sim is frozen, but the bodies are not: the loser plays the death clip and holds its last
  // frame, the winner plays its win clip and settles to idle, all on real frame time. The kit is never stepped here.
  if (koPlayed) fighterAnimations.update(dt, latestSnapshot, { playerCrouch: false });
  const ko = game.app.nodes.get(KO_TITLE_NODE);
  if (koTitleAge >= 0) {
    koTitleAge += dt;
    const rise = Math.min(1, Math.max(0, koTitleAge - KO_TITLE_DELAY_SECONDS) / KO_TITLE_RISE_SECONDS);
    const ease = 1 - (1 - rise) * (1 - rise);
    // Parked under the deck until the loser is down, then rises from behind the fighters and grows to full size.
    if (koTitleAge < KO_TITLE_DELAY_SECONDS) ko?.setPosition(0, -6, KO_TITLE_Z);
    // Centred on the fighters' live midpoint, the point the fight camera frames (the KO knockback moves it after the hit).
    else ko?.setPosition(koTitleX(), KO_TITLE_Y - 0.9 * (1 - ease), KO_TITLE_Z).setScale((0.6 + ease * 0.4) * koTitleFit());
  } else {
    ko?.setPosition(0, -6, KO_TITLE_Z);
  }
  for (let i = 0; i < BRAZIER_FLAME_NODES.length; i += 1) {
    const flare = koTitleAge >= KO_TITLE_DELAY_SECONDS && koTitleAge < KO_TITLE_DELAY_SECONDS + 1.2 ? 1.5 : 1;
    const flicker = 1 + Math.sin(presentClock * 11 + i * 1.7) * 0.08 + Math.sin(presentClock * 23 + i) * 0.05;
    game.app.nodes.get(BRAZIER_FLAME_NODES[i]!)?.setScale([0.32 * flare * flicker, 0.22 * flare * (2 - flicker), 0.32 * flare * flicker]);
  }
}

const auraParams = new URL(location.href).searchParams;
let autoplayEnabled = readAutoplayFlag(auraParams) || auraParams.get("autorun") === "1";
/** Exchange-paced bot: footwork in neutral, commit a short string, guard the return, back out (./autopilot). */
const autopilot = createAuraClashAutopilot();

// Fighting actions shared by the autopilot and the on-screen touch controls.
// The kit owns its own input controller (createFightingGameKit) while the
// createGame touch preset writes to the runtime-owned input controller — two
// separate instances. Forwarding merges both sources into kit.input through
// the override layer (setAction), which composes with physical keyboard state
// instead of clobbering it; writes only happen on edges so keyboard-only play
// is untouched.
const mergedInputWrites = new Map<string, boolean>();

function autopilotWants(): Record<string, boolean> | null {
  if (!autoplayEnabled) return null;
  return auraClashAutopilotWants(latestSnapshot, autopilot);
}

function applyAuraClashAutopilot(): void {
  const wants = autopilotWants();
  const pad = game.input as { held?: (action: string) => boolean } | undefined;
  for (const action of FIGHT_ACTIONS) {
    const touchHeld = typeof pad?.held === "function" ? Boolean(pad.held(action)) : false;
    const merged = Boolean(wants?.[action]) || touchHeld;
    if ((mergedInputWrites.get(action) ?? false) !== merged) {
      mergedInputWrites.set(action, merged);
      kit.input.setAction(action, merged);
    }
  }
}

function resetAuraClashCombat(): void {
  fightRng = FIGHT_SEED >>> 0;
  resetAuraClashAutopilot(autopilot);
  kit.bodies.player.position = [-1.25, 0, 0];
  kit.bodies.player.velocity = [0, 0, 0];
  kit.bodies.opponent.position = [1.25, 0, 0];
  kit.bodies.opponent.velocity = [0, 0, 0];
  kit.combat.reset([
    { id: "p1", team: "p1", position: kit.bodies.player.position, facing: 1 },
    { id: "p2", team: "p2", position: kit.bodies.opponent.position, facing: -1, guarding: false }
  ]);
  latestSnapshot = kit.snapshot();
}

function resetAuraClashRound(): void {
  // combat.reset emits round-reset, and processAuraClashFrame increments the
  // round when it consumes that event. A full match reset therefore starts at
  // zero so the consumed event lands the next presented round on one.
  round.number = 0;
  round.timeLeft = ROUND_SECONDS;
  koPlayed = false;
  resetAuraClashCombat();
}

const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => latestSnapshot.combat.roundLocked || round.timeLeft <= 0,
  restartDelay: 2.5,
  onRestart: resetAuraClashCombat
});

function advanceAuraClashAutoplay(dt: number): void {
  autoplayHarness.enabled = autoplayEnabled;
  autoplayHarness.tick(dt);
}

const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: typeof document === "undefined" ? undefined : document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app: game.app
});

let qaReady = false;
installQaHooks("aura-clash-showcase", {
  ready: () => qaReady,
  state: () => ({ ...latestSnapshot, route: { round: round.number, timeLeft: round.timeLeft, koPlayed, koTitle: { age: koTitleAge, risen: koTitleAge >= KO_TITLE_RISEN_AGE }, autopilot: autoplayEnabled ? { phase: autopilot.phase, exchanges: autopilot.exchanges } : null } }),
  input: kit.input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) {
      applyAuraClashAutopilot();
      latestSnapshot = kit.update(1 / 60);
      advanceAuraClashAutoplay(1 / 60);
      processAuraClashFrame(1 / 60);
      presentAuraClashCeremony(1 / 60);
    }
  },
  reset: () => {
    resetAuraClashRound();
    impact.reset();
    koTitleAge = -1;
    processAuraClashFrame(0);
  },
  begin: () => {
    autoplayEnabled = true;
  },
  app: () => game.app,
  extras: {
    enableAutoplay: () => {
      autoplayEnabled = true;
    }
  }
});

game.app.onFrame?.(({ dt }) => {
  // The impact rig steps on REAL frame time so its freeze always ends (M2); its scale multiplies the session dt.
  const feel = impact.step(dt);
  rigFeel.offset = feel.shakeOffset;
  rigFeel.fovDeltaDeg = feel.fovDeltaDeg;
  const sdt = game.session.scaledDt(feel.simDt);
  // The KO ceremony is presentation on real frame time: the session clock stops during the KO freeze and round
  // lock, and the title must still finish rising (and the braziers keep flickering) while it is stopped.
  if (!game.session.paused) presentAuraClashCeremony(Math.min(dt, 0.1));
  if (sdt <= 0 || game.session.paused) return;
  applyAuraClashAutopilot();
  latestSnapshot = kit.update(sdt);
  advanceAuraClashAutoplay(sdt);
  processAuraClashFrame(sdt);

});

let frame = 0;
game.app.onRender?.(() => {
  frame += 1;
  safetyNet.sample(frame);
});
game.start();
void game.ready().then(() => {
  qaReady = true;
  fighterAnimations.bindNodes(game.app.nodes.get(P1_NODE), game.app.nodes.get(P2_NODE));
  game.app.camera?.use?.(rig, { blend: 0.4 });
    game.app.setOutput?.({ preset: "arena-fight",  toneMapping: "aces", exposure: 2 ** EXPOSURE_EV });

  const scenario = new URL(location.href).searchParams.get("scenario");
  if (scenario) {
    applyAuraClashScenario(scenario, {
      setActor: (id, patch) => kit.combat.setActor(id, patch),
      placeFighter: (id, x) => {
        const body = id === "p1" ? kit.bodies.player : kit.bodies.opponent;
        body.position = [x, 0, 0];
      },
      setRound: (n, t) => { round.number = n; round.timeLeft = t; }
    });
  }

  publishAuraClashEvidence({
    game,
    app: () => game.app,
    snapshot: () => latestSnapshot,
    // T2.2-post: appliedLook derives from the C-31 runtime manifest, not literals.
    appliedLook: { preset: "arena-fight", ...lookManifest(game.lookSource()) },
    animation: () => fighterAnimations.snapshot(),
    audioCueLog: () => audioCueLog,
    hitStopActive: () => performance.now() < hitStopUntilMs,
    roundInfo: () => ({ round: round.number, timeLeft: round.timeLeft }),
    bootedAtMs: performance.now(),
    frameCount: () => frame
  });

  // C-24 beacon: live getters so audits/specs read the mounted app + session.
  (window as unknown as Record<string, unknown>).__AURA3D_GAME__ = {
    route: game.id,
    get app() { return game.app; },
    get scene() { return game.app.scene; },
    get state() { return game.session.state; },
    get session() { return game.session; },
    get frame() { return frame; },
    firstFrameAt: performance.now(),
    sessionStartedAt: performance.now()
  };
});
