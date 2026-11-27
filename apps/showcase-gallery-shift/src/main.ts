// Gallery Shift: a two-floor night heist. Rules live in ./round (pure, fixed-step, unit-tested over the salvaged
// gameplay modules with real physics LOS); the scene in ./scene (pure, audited). This module binds input, the fixed
// step, interpolated presentation, the rigged thief/guard clips, HUD and QA hooks.
import { camera, createFixedStepLoop, game, installQaHooks, type AuraRuntimeNodeHandle } from "@aura3d/engine";
import { installSafetyNet } from "@aura3d/debug";
import { createAutoplayHarness, createGame, readAutoplayFlag } from "@aura3d/engine/game";
import { assets } from "./aura-assets.route";
import { FLOOR_LAYOUTS, GAIT_SPEED } from "./gameplay/floor";
import type { ThiefGait, ThiefInput } from "./gameplay/thief";
import { cameraYawAt, CAMERA_HALF_FOV, GUARD_HALF_FOV } from "./gameplay/vision";
import { CAMERA_RANGE, GUARD_RANGE } from "./gameplay/floor";
import { autopilotControls, createRound, drainRoundEvents, FIXED_DT, resetRound, stepRound, thiefPosture, type Round } from "./round";
import {
  buildGalleryScene,
  CAMERA_FOV,
  CAMERA_FOV_PORTRAIT,
  CAMERA_OFFSET,
  CAMERA_OFFSET_PORTRAIT,
  PORTRAIT_ASPECT,
  cameraPropId,
  exhibitId,
  floorGroupId,
  laserBeamId,
  LOOK_ID,
  MAX_CAMERAS,
  MAX_GUARDS
} from "./scene";
import { createGalleryPresenter, type Shown } from "./present-motion";

declare global {
  interface Window {
    __aura3dGameSnapshot?: GalleryShiftEvidence;
    /** `?debug=1` only: the salvaged thief's documented test teleport. */
    __aura3dGalleryDebug?: { readonly teleport: (x: number, z: number) => void };
  }
}

interface GalleryShiftEvidence {
  readonly framed: boolean;
  readonly state: Round["phase"];
  readonly frame: number;
  readonly floor: number;
  readonly detection: number;
  readonly seen: boolean;
  readonly score: number;
  readonly caught: number;
  readonly escaped: number;
  readonly resets: number;
  readonly laserTrips: number;
  readonly guards: readonly { readonly id: string; readonly x: number; readonly z: number; readonly yaw: number; readonly state: string }[];
  readonly thief: { readonly x: number; readonly z: number; readonly gait: string; readonly carrying: boolean; readonly clip: string; readonly posture: string };
  readonly lifted: readonly string[];
  /** §6.1 signature inputs from the live round: a guard's torch cone covers the thief but its sight
   * line is cut (round.ts names the blocking collider), and whether a plinth or case stands between
   * them on the floor plan near the thief. */
  readonly stealth: { readonly hiddenBehind: string | null; readonly coverKind: "plinth" | "case" | "wall" | null; readonly guardLightOn: string | null; readonly plinthBetween: string | null };
  readonly events: readonly string[];
  readonly look: { readonly id: string; readonly category: string };
  readonly drawCalls: number;
  readonly evidence: unknown;
}

const inputOptions = {
  actions: {
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
    up: ["KeyW", "ArrowUp"],
    down: ["KeyS", "ArrowDown"],
    sneak: ["KeyC"],
    sprint: ["ShiftLeft", "ShiftRight"],
    interact: ["KeyE"],
    reset: ["KeyR"]
  },
  bufferMs: 100
} as const;

const routeEvents = game.eventLog({ label: "gallery shift events", maxEvents: 18 });
const hudBindings = [
  { kind: "aura-game-hud-binding", owner: "app", binding: "score", id: "hud:score", label: "score", source: "app-state", valuePath: "appState.score", format: "number", a11yLabel: "score" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "objective", id: "hud:objective", label: "objective", source: "app-state", valuePath: "appState.objective", format: "text", a11yLabel: "current objective" },
  { kind: "aura-game-hud-binding", owner: "app", binding: "event-log", id: "hud:event-log", label: "event log", source: "app-state", valuePath: "appState.events", format: "text", a11yLabel: "game event log", debugOnly: true }
] as const;

const round: Round = createRound();
let latestSnapshot: GalleryShiftEvidence | undefined;
let objective = "";

const galleryGame = createGame({
  id: "gallery-shift",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  scene: () => buildGalleryScene(),
  input: inputOptions,
  hud: {
    theme: "arcade-neon",
    widgets: [
      { id: "score", kind: "score", anchor: "top-left", label: "LOOT" },
      { id: "floor", kind: "score", anchor: "top-left", label: "FLOOR" },
      { id: "alert", kind: "meter", max: 1, anchor: "top-right", label: "DETECTION" } as { id: string; kind: string; anchor: "top-right"; label: string },
      { id: "status", kind: "score", anchor: "top-right", label: "STATUS" },
      { id: "objective", kind: "objective", anchor: "bottom", label: "OBJECTIVE" }
    ]
  },
  touch: {
    preset: "dpad-2btn",
    bindings: { left: "left", right: "right", up: "up", down: "down", dash: "sprint", jump: "interact", attack: "sneak" }
  },
  juice: {
    lift: { flash: { color: "#ffd27a", peak: 0.16, ms: 220 } },
    caught: { shake: 0.25, flash: { color: "#ff2a3c", peak: 0.3, ms: 320 } },
    laser: { flash: { color: "#ff2a3c", peak: 0.22, ms: 260 }, shake: 0.12 },
    escaped: { flash: { color: "#4ce8b0", peak: 0.2, ms: 300 } }
  },
  evidence: { schema: 1, sections: { galleryShift: () => latestSnapshot ?? { status: "unbound" } } }
});
const app = galleryGame.app;
if (!galleryGame.input) throw new Error("gallery-shift failed to create runtime-owned input.");
const input = galleryGame.input;
galleryGame.start();

if (typeof location !== "undefined" && /(?:^\?|&)debug=1(?:&|$)/.test(location.search)) {
  window.__aura3dGalleryDebug = { teleport: (x, z) => round.thief.teleport(x, z) };
}

// ---------------------------------------------------------------- handles --
const floorNodes = FLOOR_LAYOUTS.map((_, i) => app.nodes.require(floorGroupId(i)));
const thiefNode = app.nodes.require("thief");
const guardNodes = Array.from({ length: MAX_GUARDS }, (_, i) => app.nodes.require(`guard-${i}`));
const torchNodes = Array.from({ length: MAX_GUARDS }, (_, i) => app.nodes.require(`guard-torch-${i}`));
const coneNodes = Array.from({ length: MAX_GUARDS }, (_, i) => app.nodes.require(`cone-${i}`));
const camConeNodes = Array.from({ length: MAX_CAMERAS }, (_, i) => app.nodes.require(`cam-cone-${i}`));
const exhibitNodes = new Map<string, AuraRuntimeNodeHandle>(FLOOR_LAYOUTS.flatMap((l) => l.pedestals.map((p) => [p.id, app.nodes.require(exhibitId(p.id))] as const)));
const cameraProps = FLOOR_LAYOUTS.map((l, f) => l.cameras.map((_, i) => app.nodes.require(cameraPropId(f, i))));
const beamNodes = FLOOR_LAYOUTS.map((l, f) => l.lasers.flatMap((laser) => [0, 1].map((k) => app.nodes.require(laserBeamId(f, `${laser.id}-${k}`)))));
const hudRoot = createHud();

// ---------------------------------------------------------------- presentation interpolation --
const presenter = createGalleryPresenter(round);

// ---------------------------------------------------------------- loop --
const params = new URL(location.href).searchParams;
let autoplayEnabled = readAutoplayFlag(params) || params.get("autorun") === "1";
const autoplayHarness = createAutoplayHarness({
  enabled: autoplayEnabled,
  isFinished: () => round.phase !== "playing",
  restartDelay: 3,
  onRestart: () => restart()
});

function playerControls(): ThiefInput {
  return {
    moveX: (input.held("right") ? 1 : 0) - (input.held("left") ? 1 : 0),
    moveZ: (input.held("down") ? 1 : 0) - (input.held("up") ? 1 : 0),
    gait: (input.held("sneak") ? "sneak" : input.held("sprint") ? "sprint" : "walk") as ThiefGait,
    liftHeld: input.held("interact")
  };
}

function step(): void {
  if (round.phase !== "playing") {
    autoplayHarness.enabled = autoplayEnabled;
    if (autoplayEnabled) autoplayHarness.tick(FIXED_DT);
    presenter.afterStep();
    return;
  }
  stepRound(round, autoplayEnabled ? autopilotControls(round) : playerControls());
  for (const event of drainRoundEvents(round)) onRoundEvent(event.type, event.label);
  presenter.afterStep();
}

const loop = createFixedStepLoop({ stepSeconds: FIXED_DT, step: () => step() });
let loopClockMs = 0;

function restart(): void {
  resetRound(round);
  drainRoundEvents(round);
  presenter.reset();
  routeEvents.push({ type: "reset", label: "reset" });
}

function onRoundEvent(type: string, label: string): void {
  routeEvents.push({ type, label, ...(type === "escaped" || type === "floor" ? { severity: "success" as const } : {}) });
  if (type === "lift") {
    galleryGame.juice.fire("lift");
    const id = label.split(":")[1] ?? "";
    const pedestal = round.layout.pedestals.find((p) => p.id === id);
    if (pedestal) galleryGame.fx.burst("spark", [pedestal.x, 1.3, pedestal.z], { count: 22, color: "#ffd27a" });
  } else if (type === "laser") {
    galleryGame.juice.fire("laser");
  } else if (type === "caught") {
    galleryGame.juice.fire("caught");
  } else if (type === "escaped") {
    galleryGame.juice.fire("escaped");
  }
}

let qaReady = false;
let frame = 0;
const safetyNet = installSafetyNet({
  safety: { selfHeal: true, panel: "query" },
  canvas: typeof document === "undefined" ? undefined : document.querySelector<HTMLCanvasElement>("#app canvas") ?? undefined,
  app
});

installQaHooks("gallery-shift", {
  ready: () => qaReady,
  state: () => latestSnapshot ?? { status: "booting" },
  input,
  stepFrames: (frames) => {
    const count = Math.max(1, Math.min(2400, Math.floor(frames)));
    for (let i = 0; i < count; i += 1) step();
    present(1, false, FIXED_DT * count);
    publishEvidence();
    return latestSnapshot;
  },
  reset: () => {
    restart();
    present(1, false, 0);
    publishEvidence();
  },
  begin: () => {
    autoplayEnabled = true;
  },
  app: () => app,
  extras: {
    enableAutoplay: () => {
      autoplayEnabled = true;
    }
  }
});

// Black-frame watch reads the canvas right after the engine draws it (onRender); sampling in onFrame runs before the
// draw and reads a cleared buffer, which walks the self-heal ladder down on a healthy frame.
let renderedFrames = 0;
app.onRender?.(() => {
  renderedFrames += 1;
  safetyNet.sample(renderedFrames);
});

app.onFrame(({ dt }) => {
  input.update(dt);
  if (input.pressed("reset")) restart();
  loopClockMs += Math.min(dt, 0.1) * 1000;
  loop.tick(loopClockMs);
  frame += 1;
  present(loop.alpha, true, dt);
  publishEvidence();
});

void galleryGame.ready().then(() => {
  qaReady = true;
  publishEvidence();
});

// ---------------------------------------------------------------- presentation --
type ThiefClip = "idle" | "sneak" | "walk" | "run" | "crouch" | "steal" | "celebrate" | "captured";
type GuardClip = "idle" | "patrol" | "walk" | "search" | "chase" | "alert" | "capture";
/** Clip ground speeds (m/s at the rig's hip height) read from the HY-Motion import meta (groundSpeedHip x hipHeight x scale). */
const THIEF_CLIP_SPEED: Partial<Record<ThiefClip, number>> = { sneak: 1.233 * 0.552 * 1.72, walk: 1.915 * 0.552 * 1.72, run: 2.781 * 0.552 * 1.72 };
const GUARD_CLIP_SPEED: Partial<Record<GuardClip, number>> = { patrol: 2.231 * 0.535 * 1.84, search: 1.462 * 0.535 * 1.84, chase: 3.996 * 0.535 * 1.84 };

let thiefClip: ThiefClip | "" = "";
const guardClips: (GuardClip | "")[] = Array.from({ length: MAX_GUARDS }, () => "");
let thiefYaw = Math.PI;
let shownFloor = -1;

function present(alpha: number, live: boolean, _dt: number): void {
  const shown = presenter.present(alpha, live);
  if (shownFloor !== round.floorIndex) {
    shownFloor = round.floorIndex;
    floorNodes.forEach((node, i) => node.setVisible(i === round.floorIndex));
    thiefYaw = Math.PI;
  }
  for (const [id, node] of exhibitNodes) node.setVisible(!round.lifted.includes(id));

  // Thief: position, facing (model forward +Z: yaw = atan2(moveX, moveZ)), and clip chosen by pose.
  const snap = round.thief.snapshot();
  if (snap.moving) thiefYaw = Math.atan2(snap.moveX, snap.moveZ);
  thiefNode.setPosition(shown.tx, 0, shown.tz).setRotation(0, thiefYaw, 0);
  const nextThief: ThiefClip = round.phase === "caught" ? "captured"
    : round.phase === "won" ? "celebrate"
    : snap.clip === "lift" ? "steal"
    // Crouch exactly when the sim judges the thief crouched (still in sneak): LOS then targets the lower sight height.
    : thiefPosture(round.thief) === "crouch" ? "crouch"
    : !snap.moving ? "idle"
    : snap.gait === "sneak" ? "sneak"
    : snap.gait === "sprint" ? "run"
    : "walk";
  const thiefRate = THIEF_CLIP_SPEED[nextThief] ? clampRate(snap.speed / THIEF_CLIP_SPEED[nextThief]!) : 1;
  if (nextThief !== thiefClip) {
    thiefClip = nextThief;
    thiefNode.play(nextThief, { loop: nextThief !== "steal" && nextThief !== "captured" && nextThief !== "celebrate", speed: thiefRate, crossfade: 0.15 } as never);
  } else if (THIEF_CLIP_SPEED[nextThief]) {
    thiefNode.play(nextThief, { loop: true, speed: thiefRate } as never);
  }

  // Guards: pooled nodes; hidden beyond the floor's guard count.
  for (let i = 0; i < MAX_GUARDS; i += 1) {
    const guard = round.guards[i];
    const pose = shown.guards[i];
    const visible = Boolean(guard && pose);
    guardNodes[i]!.setVisible(visible);
    torchNodes[i]!.setVisible(visible);
    coneNodes[i]!.setVisible(visible);
    if (!guard || !pose) continue;
    const fx = Math.sin(pose.yaw);
    const fz = Math.cos(pose.yaw);
    guardNodes[i]!.setPosition(pose.x, 0, pose.z).setRotation(0, pose.yaw, 0);
    torchNodes[i]!.setPosition(pose.x + fx * 0.32, 1.15, pose.z + fz * 0.32).setRotation(0, pose.yaw, 0);
    // Cone: apex at the guard, opening along its facing, sized to the real FOV and range.
    const reach = GUARD_RANGE * 0.55;
    const width = Math.tan(GUARD_HALF_FOV) * reach * 2;
    coneNodes[i]!.setPosition(pose.x + fx * reach / 2, 0.04, pose.z + fz * reach / 2).setRotation(-Math.PI / 2, pose.yaw, 0).setScale([width / 2, reach, 0.02]);
    const state = guard.state;
    const next: GuardClip = round.phase === "caught" && round.seen ? "capture"
      : state === "alert" ? "chase"
      : state === "investigate" ? "search"
      : "patrol";
    const rate = GUARD_CLIP_SPEED[next] ? clampRate(guard.speed / GUARD_CLIP_SPEED[next]!) : 1;
    if (next !== guardClips[i]) {
      guardClips[i] = next;
      guardNodes[i]!.play(next, { loop: next !== "capture", speed: rate, crossfade: 0.18 } as never);
    }
  }

  // Security cameras: prop yaw follows the sweep; floor cone shows the swept FOV.
  const cams = round.layout.cameras;
  for (let i = 0; i < MAX_CAMERAS; i += 1) {
    const cam = cams[i];
    camConeNodes[i]!.setVisible(Boolean(cam));
    if (!cam) continue;
    const yaw = cameraYawAt(cam, round.floorTime);
    cameraProps[round.floorIndex]?.[i]?.setRotation(0, yaw, 0);
    const reach = CAMERA_RANGE * 0.6;
    const width = Math.tan(CAMERA_HALF_FOV) * reach * 2;
    camConeNodes[i]!.setPosition(cam.x + Math.sin(yaw) * reach / 2, 0.03, cam.z + Math.cos(yaw) * reach / 2).setRotation(-Math.PI / 2, yaw, 0).setScale([width / 2, reach, 0.02]);
  }

  // Lasers flicker brighter while an alert is live.
  const alarm = round.laserAlert !== null;
  for (const beam of beamNodes[round.floorIndex] ?? []) beam.setEmissive?.("#ff1f3a", alarm ? 4.2 + Math.sin(frame * 0.6) * 1.2 : 2.4);

  syncCamera(shown);
  renderHud();
}

function clampRate(rate: number): number {
  return Math.max(0.55, Math.min(1.8, rate));
}

let cameraInstalled = false;
/** 0 in landscape, 1 in portrait (aspect <= PORTRAIT_ASPECT), blended between. */
function portraitBlend(): number {
  if (typeof window === "undefined" || !window.innerHeight) return 0;
  const aspect = window.innerWidth / window.innerHeight;
  return Math.max(0, Math.min(1, (1 - aspect) / (1 - PORTRAIT_ASPECT)));
}

function syncCamera(shown: Shown): void {
  const k = portraitBlend();
  const mix = (a: number, b: number): number => a + (b - a) * k;
  const offset = [0, 1, 2].map((i) => mix(CAMERA_OFFSET[i]!, CAMERA_OFFSET_PORTRAIT[i]!));
  // Portrait follows the thief more tightly (less of the floor-centre bias) so it stays mid-frame.
  const follow = mix(0.85, 1);
  const pose = {
    position: [shown.tx + offset[0]!, offset[1]!, shown.tz + offset[2]!] as [number, number, number],
    target: [shown.tx * follow, 0.6, shown.tz * follow - mix(1.2, 0.4)] as [number, number, number],
    fov: mix(CAMERA_FOV, CAMERA_FOV_PORTRAIT)
  };
  if (!cameraInstalled) {
    cameraInstalled = true;
    app.camera?.use(camera.rigs.static(pose));
  }
  app.camera?.setPose(pose);
}

function objectiveText(): string {
  const layout = round.layout;
  const left = layout.pedestals.length - round.lifted.length;
  if (round.phase === "caught") return "Caught. Press R to try again.";
  if (round.phase === "won") return `Escaped both floors with ${round.score} loot. Press R to run it again.`;
  const floorName = `Floor ${round.floorIndex + 1} ${layout.name}`;
  if (left > 0) return `${floorName}: lift ${left} exhibit${left === 1 ? "" : "s"} (hold E at a pedestal). Stay out of the cones${layout.lasers.length ? " and beams" : ""}.`;
  return `${floorName}: all exhibits lifted. Reach the north service exit.`;
}

/**
 * Screen-reader mirror of the game state (visually hidden by clip-rect; the visible HUD is the kit `game.hud`), plus
 * a controls legend shown only on fine pointers, bottom-right where no kit widget sits, hidden while touch controls
 * are in use.
 */
function createHud(): HTMLElement {
  const root = document.createElement("div");
  root.id = "gallery-shift-hud";
  root.setAttribute("aria-live", "polite");
  root.setAttribute("role", "status");
  root.style.cssText = "position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0";
  document.body.append(root);
  const style = document.createElement("style");
  style.textContent = [
    ".l5-legend{position:fixed;right:max(14px,env(safe-area-inset-right));bottom:max(14px,env(safe-area-inset-bottom));z-index:4;",
    "font:500 11px/1.35 system-ui,sans-serif;color:rgba(245,251,255,0.72);background:rgba(7,9,13,0.55);border-radius:6px;padding:5px 8px;pointer-events:none;display:none}",
    "@media (pointer: fine){.l5-legend{display:block}}"
  ].join("");
  const legend = document.createElement("div");
  legend.className = "l5-legend";
  legend.setAttribute("aria-hidden", "true");
  legend.textContent = "WASD move · C sneak · Shift sprint · Hold E lift · R reset";
  document.head.append(style);
  document.body.append(legend);
  return root;
}

let lastHud = "";
function renderHud(): void {
  objective = objectiveText();
  galleryGame.hud.set("score", round.score);
  galleryGame.hud.set("alert", round.detection.value);
  galleryGame.hud.set("objective", objective);
  const status = round.phase === "playing" ? (round.seen ? "SEEN" : round.laserAlert ? "ALARM" : "HIDDEN") : round.phase.toUpperCase();
  galleryGame.hud.set("floor", `${round.floorIndex + 1}/2`);
  galleryGame.hud.set("status", status);
  const text = `Gallery Shift. ${status}. Floor ${round.floorIndex + 1} of 2. Loot ${round.score}. Detection ${Math.round(round.detection.value * 100)} percent. ${objective}`;
  if (text !== lastHud) {
    lastHud = text;
    hudRoot.textContent = text;
  }
}

let cachedEvidence: unknown = null;
let cachedDrawCalls = 0;
function publishEvidence(): void {
  if (cachedEvidence === null || frame <= 5 || frame % 8 === 0) {
    cachedEvidence = app.evidence({
      input,
      events: routeEvents,
      hud: hudBindings,
      appState: { score: round.score, objective, events: routeEvents.events().map((e: { readonly label: string }) => e.label) },
      assets: { typedAssets: Object.keys(assets).length, missingAssets: [] },
      source: { expectsGame: true }
    });
    cachedDrawCalls = app.diagnostics().drawCalls;
  }
  const snap = round.thief.snapshot();
  const snapshot: GalleryShiftEvidence = {
    framed: cachedDrawCalls > 0,
    state: round.phase,
    frame: round.frame,
    floor: round.floorIndex + 1,
    detection: round.detection.value,
    seen: round.seen,
    score: round.score,
    caught: round.caught,
    escaped: round.escaped,
    resets: round.resets,
    laserTrips: round.laserTrips,
    guards: round.guards.map((g) => ({ id: g.id, x: g.x, z: g.z, yaw: g.yaw, state: g.state })),
    thief: { x: snap.x, z: snap.z, gait: snap.gait, carrying: snap.carrying, clip: thiefClip, posture: thiefPosture(round.thief) },
    lifted: [...round.lifted],
    stealth: { hiddenBehind: round.cover?.behind ?? null, coverKind: round.cover?.kind ?? null, guardLightOn: round.cover?.guardId ?? null, plinthBetween: round.cover?.plinthBetween ?? null },
    events: round.events.map((e) => e.label),
    look: { id: LOOK_ID, category: "interior" },
    drawCalls: cachedDrawCalls,
    evidence: cachedEvidence
  };
  latestSnapshot = snapshot;
  window.__aura3dGameSnapshot = snapshot;
  Reflect.set(window, "__AURA3D_SHOWCASE_GALLERY_SHIFT__", snapshot);
}

void GAIT_SPEED;
