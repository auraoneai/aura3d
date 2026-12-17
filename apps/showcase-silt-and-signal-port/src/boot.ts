/**
 * Duneglide on Aura3D: boot, screens, fixed-step loop, input (keyboard, pointer/touch, gamepad), HUD, audio
 * and capture hooks. The simulation lives in `sim.ts` (pure); `world.ts` renders it through the public engine surface.
 *
 * Query parameters (all optional): `chapter=0..6`, `objective=N` (the QA jump: the rider starts 40 m
 * behind the objective's first point), `autopilot=1` (fly the reference controller), `manual=1` (the sim
 * only advances through `__AURA_SILT__.stepFrames` / `replay`), `start=1` (skip the title screen). `objective`, `autopilot`
 * and `manual` are QA modes: straight into play, no pause on Esc / blur / Start. `start=1` alone is player mode without
 * the title (chapter changes and "Fly again" reload with it), so pause, audio and the results card all work.
 */
import "../../showcase-port-shared/hud-tokens.css";
import { createAuraApp, createAuraRouteHealthSnapshot, createFixedStepLoop, effects, installQaHooks, type AuraApp } from "@aura3d/engine";
import { createGradingLut, readAutoplayFlag, updateCompass, warmPrograms } from "@aura3d/engine/game";
import { preloadRiderDriver } from "../../../examples/silt-and-signal-port/art/idolRider";
import { DUNE_IDOL } from "./idol-assets";
import { createSiltPresenter, viewOf } from "../../../examples/silt-and-signal-port/presentation";
import { CHAPTERS } from "../../../examples/silt-and-signal-port/chapters-data";
import { AUTOPLAY_CARD_MS, autopilot, autoplayChapterSearch, autoplayPilot, createAutoplayWatchdog } from "../../../examples/silt-and-signal-port/autopilot";
import { createSiltAudio, type SiltAudio } from "../../../examples/silt-and-signal-port/audio";
import { CHAPTER_COPY, ENDING_COPY, OBJECTIVE_TITLES, SCENE_COPY } from "../../../examples/silt-and-signal-port/copy";
import { STEP, createSim, objectiveOf, stepSim, targetOf, type Input, type Sim, type SimEvent } from "../../../examples/silt-and-signal-port/sim";
import { buildWorld, type World, type WorldRuntime } from "./v640-world";
import { chapterLook, inkPassOptions, liveInkPassOptions, siltLookMode } from "../../../examples/silt-and-signal-port/art/look";
import { FINISH_ORBIT, RAIL_SECONDS, finishOrbitPose, railPose } from "../../../examples/silt-and-signal-port/camera";
import { mountSiltHud } from "../../../examples/silt-and-signal-port/hud-look";
import { mergeInput, objectiveHint, pageFlags, type Device } from "../../../examples/silt-and-signal-port/controls";
import { labAppOptions, labRenderWorker, readLabFlags } from "../../../examples/shared/lab-flags";
import { createLoadingProgress } from "../../../examples/shared/loading-progress";
import { clearJourney, journeyTotals, ratingOf, readJourney, recordOf, writeChapter } from "../../../examples/silt-and-signal-port/journey";

const params = new URLSearchParams(location.search);
const intParam = (key: string, fallback: number, lo: number, hi: number): number => {
  const v = Number(params.get(key));
  return params.has(key) && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.trunc(v))) : fallback;
};
const config = {
  chapter: intParam("chapter", 0, 0, 6),
  objective: intParam("objective", 0, 0, 5),
  /** owner standard: `?autoplay=1` / `?demo=1` is hands-free viewer mode; `?autopilot=1` stays QA flight mode */
  autoplay: readAutoplayFlag(params, { names: ["autoplay", "demo"] }),
  autopilot: readAutoplayFlag(params),
  manual: params.get("manual") === "1",
  /** `norig=1` skips the animation controller (rider stays in the model's rest pose): an A/B for animation problems */
  norig: params.get("norig") === "1",
  /** GU47: `look=original` keeps today's look (no tone mapping, 0.65 exposure, hand rig); the default is the inked poster look */
  look: siltLookMode(params),
  /** `toon=0` turns the cel pass off (A/B against the plain PBR frame) */
  toon: params.get("toon") !== "0",
  /** `camclear=0` turns the chase-camera clearance off (A/B for the camera-inside-scenery check) */
  camClear: params.get("camclear") !== "0",
  /** linear output exposure; the original renders with no tone mapping at exposure 1; 0.65 here brings this PBR rig's mean luma near the original's frames (measured, see evidence README) */
  exposure: Number.isFinite(Number(params.get("exposure"))) && params.has("exposure") ? Number(params.get("exposure")) : undefined as number | undefined
};
config.objective = Math.min(config.objective, CHAPTERS[config.chapter]!.objectives.length - 1);
const { qa, skipTitle: startParam } = pageFlags(params);
const skipTitle = startParam || config.autoplay;

type Mode = "title" | "play" | "paused" | "scene" | "done";
let mode: Mode = qa || skipTitle ? "play" : "title";

const session: Storage | undefined = (() => { try { return window.sessionStorage; } catch { return undefined; } })();
const MUTE_KEY = "duneglide.muted";
const TEXT_KEY = "duneglide.text";
const isCoarseOrMobile = (): boolean =>
  (typeof matchMedia === "function" && (matchMedia("(pointer: coarse)").matches || matchMedia("(any-pointer: coarse)").matches)) ||
  (typeof window !== "undefined" && Math.min(window.innerWidth || 9999, window.innerHeight || 9999) <= 560);
const coarse = isCoarseOrMobile();
const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`silt-and-signal-port: #${id} is missing`);
  return el as T;
};
const canvas = $<HTMLCanvasElement>("world");

let sim: Sim = createSim(config.chapter, config.objective);
const presenter = createSiltPresenter(() => sim);
/** True while a QA hook draws the exact latest step (stepFrames, replay) instead of the interpolated pose. */
let drawLatest = false;
let autoplayTimer: ReturnType<typeof setTimeout> | undefined;
const lifetime = new AbortController();
let app: AuraApp | undefined;
let world: World | undefined;
let runtime: WorldRuntime | undefined;
let ready = false;
let autopilotOn = config.autopilot;
const autoplayWatchdog = createAutoplayWatchdog();
let renderTime = 0;
let frames = 0;
let hudTimer = 0;
let toastTimer = 0;
let playHintElapsed = 0;
let heldInput: Input | null = null;
const down = new Set<string>();
const audio: SiltAudio = createSiltAudio(config.chapter);
if (mode !== "title") audio.setScreen("play");
if (session?.getItem(MUTE_KEY) === "1") audio.setMuted(true);
/** The last device the player used, for the control names in the hint line. */
let device: Device = coarse ? "touch" : "keys";

const chapterName = (index: number): string => CHAPTER_COPY[CHAPTERS[index]!.id]?.name ?? CHAPTERS[index]!.name;
const objectiveTitle = (id: string, fallback: string): string => OBJECTIVE_TITLES[id] ?? fallback;

/* ------------------------------------------------------------------ screens */

const SCREENS: Record<Exclude<Mode, "play">, string> = { title: "title-screen", paused: "pause-screen", scene: "scene-screen", done: "done-screen" };

/* GU47 DG-C1: a 4 s establishing rail with letterbox bars the first time a chapter enters play (inked look, player
 * mode only; reduced motion and QA modes skip it). Any key, pointer or pad button skips it on the next frame. */
let railLeft = 0;
const RAIL_SKIP_BLEND_SECONDS = 0.38;
let railSkipBlendLeft = 0;
let railSkipFrom: { position: [number, number, number]; target: [number, number, number]; up: [number, number, number]; fov: number } | null = null;
let lastPresentedRailPose: { position: [number, number, number]; target: [number, number, number]; up: [number, number, number]; fov: number } | null = null;
let cutNextRender = true;
/** DG-C3: seconds left in the finish orbit (null when none is running). */
let finishLeft: number | null = null;
let railArmed = config.look === "inked" && !qa && !reducedMotion;
let bars: HTMLElement | null = null;
function showBars(on: boolean): void {
  if (!bars) {
    if (!on) return;
    bars = document.createElement("div");
    bars.id = "silt-bars";
    bars.setAttribute("aria-hidden", "true");
    bars.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:4;transition:opacity .35s;box-shadow:inset 0 9vh 0 #0d0b10,inset 0 -9vh 0 #0d0b10";
    document.body.appendChild(bars);
  }
  bars.style.opacity = on ? "1" : "0";
}
function skipRail(): void {
  if (railLeft <= 0) return;
  railLeft = 0;
  showBars(false);
  if (lastPresentedRailPose && !reducedMotion) {
    railSkipFrom = {
      position: [...lastPresentedRailPose.position],
      target: [...lastPresentedRailPose.target],
      up: [...lastPresentedRailPose.up],
      fov: lastPresentedRailPose.fov
    };
    railSkipBlendLeft = RAIL_SKIP_BLEND_SECONDS;
  } else {
    cutNextRender = true;
  }
}

function setMode(next: Mode): void {
  clearTimeout(autoplayTimer);
  if (next !== "play") finishLeft = null;
  if (next === "play") cutNextRender = true;
  if (next === "play" && railArmed) { railArmed = false; railLeft = RAIL_SECONDS; railSkipBlendLeft = 0; railSkipFrom = null; showBars(true); }
  if (next !== "play") { skipRail(); railSkipBlendLeft = 0; railSkipFrom = null; }
  mode = next;
  audio.setScreen(next === "title" ? "title" : next === "done" ? "done" : "play");
  for (const id of Object.values(SCREENS)) $(id).classList.toggle("hidden", SCREENS[next as Exclude<Mode, "play">] !== id);
  $("hud").classList.toggle("hidden", next === "title");
  $("objective-card").classList.toggle("hidden", next === "scene");
  if (next !== "play") {
    playHintElapsed = 0;
    document.getElementById("keys")?.classList.remove("silt-faded");
    down.clear(); pointers.clear(); touch.hold = false; touch.boost = false;
  }
  syncMuteLabels();
}

function syncMuteLabels(): void {
  const label = `Sound: ${audio.muted ? "off" : "on"}`;
  $("mute-button").textContent = label;
  $("pause-mute").textContent = label;
  const text = `Text: ${document.body.classList.contains("text-large") ? "large" : "normal"}`;
  $("text-button").textContent = text;
  $("pause-text").textContent = text;
}

function toggleMute(): void {
  audio.setMuted(!audio.muted);
  try { session?.setItem(MUTE_KEY, audio.muted ? "1" : "0"); } catch { /* blocked */ }
  syncMuteLabels();
}

function toggleTextSize(): void {
  const large = document.body.classList.toggle("text-large");
  try { session?.setItem(TEXT_KEY, large ? "large" : "normal"); } catch { /* blocked */ }
  syncMuteLabels();
}

function toast(text: string): void {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("show");
  toastTimer = 1.6;
}

function openScene(): void {
  const id = sim.state.scene ?? "";
  const lines = SCENE_COPY[id] ?? ["The road goes on."];
  $("scene-chapter").textContent = `${chapterName(sim.state.chapter)}`;
  $("scene-lines").innerHTML = lines.map((line) => `<p>${line.replace(/[<>&]/g, "")}</p>`).join("");
  audio.chime("scene");
  setMode("scene");
  // autoplay: read the scene for AUTOPLAY_CARD_MS, then continue (never parks on a "Continue" card)
  if (config.autoplay) autoplayTimer = setTimeout(continueScene, AUTOPLAY_CARD_MS);
}

/** Results for the whole journey: every chapter flown since the title screen, summed from sessionStorage. */
function openDone(): void {
  $("done-lines").innerHTML = ENDING_COPY.map((line) => `<p>${line}</p>`).join("");
  const totals = journeyTotals(readJourney(session), sim.state.chapter, recordOf(sim));
  const minutes = Math.floor(totals.elapsed / 60), seconds = Math.floor(totals.elapsed % 60);
  const cell = (label: string, value: string | number, wide = false): string => `<div class="cell${wide ? " wide" : ""}"><span class="meta">${label}</span><b>${value}</b></div>`;
  $("done-stats").innerHTML = [
    cell("Time in flight", `${minutes}:${String(seconds).padStart(2, "0")}`),
    cell("Lamps restored", totals.restored),
    cell("Chapters flown", `${totals.chapters} of ${CHAPTERS.length}`),
    cell("Impacts", totals.impacts),
    cell("Rating", ratingOf(totals.impacts), true)
  ].join("");
  setMode("done");
  // autoplay: show the results, then fly the journey again from chapter 1 (loops forever)
  if (config.autoplay) autoplayTimer = setTimeout(() => { if (mode === "done") { clearJourney(session); goToChapter(0); } }, AUTOPLAY_CARD_MS);
}

function goToChapter(chapter: number): void {
  location.search = autoplayChapterSearch(chapter, config.autoplay);
}

function continueScene(): void {
  if (mode !== "scene") return;
  if (sim.state.pendingChapter !== null) {
    writeChapter(session, sim.state.chapter, recordOf(sim));
    goToChapter(sim.state.pendingChapter);
    return;
  }
  sim.state.scene = null;
  setMode("play");
}

/** A journey starts on the title screen: totals from an earlier run are dropped. */
function beginPlay(): void {
  clearJourney(session);
  audio.resume();
  setMode("play");
}

/* ------------------------------------------------------------------ input */

const KEYS = ["KeyW", "KeyS", "KeyA", "KeyD", "KeyE", "KeyQ", "KeyB", "ShiftLeft", "ShiftRight", "Space", "KeyF", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
addEventListener("keydown", (e) => {
  device = "keys";
  skipRail();
  // the first key press is a user gesture: start audio (chapter reloads land straight in play, with no Begin click)
  if (mode !== "title" && !audio.running && !qa) audio.resume();
  if (mode === "title" && (e.code === "Enter" || e.code === "Space")) { e.preventDefault(); beginPlay(); return; }
  if (mode === "scene" && (e.code === "Enter" || e.code === "Space")) { e.preventDefault(); continueScene(); return; }
  if (e.code === "Escape" && !qa) { if (mode === "play") setMode("paused"); else if (mode === "paused") setMode("play"); return; }
  if (KEYS.includes(e.code)) { e.preventDefault(); down.add(e.code); }
  if (e.code === "KeyP") autopilotOn = !autopilotOn;
  if (e.code === "KeyR" && !e.metaKey && !e.ctrlKey && !e.altKey && mode === "play") {
    reset(sim.state.chapter, sim.state.objective);
  }
}, { signal: lifetime.signal });
addEventListener("keyup", (e) => down.delete(e.code), { signal: lifetime.signal });
addEventListener("blur", () => { down.clear(); pointers.clear(); touch.hold = false; touch.boost = false; if (mode === "play" && !qa && !config.autoplay) setMode("paused"); }, { signal: lifetime.signal });

const held = (...codes: string[]): boolean => codes.some((c) => down.has(c));

interface Pointer { startX: number; startY: number; x: number; y: number }
const pointers = new Map<number, Pointer>();
canvas.addEventListener("pointerdown", (e) => {
  skipRail();
  if (e.pointerType === "touch") showTouch();
  if (mode !== "play") return;
  audio.resume();
  try { canvas.setPointerCapture?.(e.pointerId); } catch { /* synthetic or already released pointer */ }
  pointers.set(e.pointerId, { startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY });
}, { signal: lifetime.signal });
canvas.addEventListener("pointermove", (e) => {
  const p = pointers.get(e.pointerId);
  if (p) { p.x = e.clientX; p.y = e.clientY; }
}, { signal: lifetime.signal });
for (const type of ["pointerup", "pointercancel"] as const) canvas.addEventListener(type, (e) => { pointers.delete(e.pointerId); }, { signal: lifetime.signal });

function readPointer(): Partial<Input> {
  const first = pointers.values().next().value as Pointer | undefined;
  if (!first) return {};
  const reach = Math.max(60, Math.min(160, canvas.clientWidth * 0.12));
  return {
    throttle: 1,
    steer: Math.max(-1, Math.min(1, (first.x - first.startX) / reach)),
    lift: Math.max(-1, Math.min(1, -(first.y - first.startY) / reach)),
    boost: pointers.size >= 2
  };
}

/* On-screen buttons for touch players (shown on coarse pointers or after the first touch): Hold sends interact and brake,
 * Boost boosts, Pause pauses. They sit outside the canvas, so they never count as a steering finger. */
const touch = { hold: false, boost: false };
function showTouch(): void {
  device = "touch";
  document.body.classList.add("touch");
}
function bindHoldButton(id: string, key: "hold" | "boost"): void {
  const el = $(id);
  const set = (on: boolean) => (e: PointerEvent): void => {
    e.preventDefault();
    if (on) { showTouch(); audio.resume(); try { el.setPointerCapture?.(e.pointerId); } catch { /* synthetic pointer */ } }
    touch[key] = on && mode === "play";
    el.classList.toggle("down", touch[key]);
  };
  el.addEventListener("pointerdown", set(true), { signal: lifetime.signal });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) el.addEventListener(type, set(false), { signal: lifetime.signal });
  el.addEventListener("contextmenu", (e) => e.preventDefault(), { signal: lifetime.signal });
}

let padStartHeld = false;
let padAnyHeld = false;
function readPad(): Partial<Input> {
  const pads = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
  const pad = Array.from(pads).find((p): p is Gamepad => !!p && p.connected);
  if (!pad) return {};
  const dead = (v: number | undefined): number => (Math.abs(v ?? 0) < 0.15 ? 0 : (v ?? 0));
  const start = !!pad.buttons[9]?.pressed;
  if (start && !padStartHeld && !qa) setMode(mode === "play" ? "paused" : mode === "paused" ? "play" : mode);
  padStartHeld = start;
  const any = pad.buttons.some((b) => b.pressed);
  if (any && !padAnyHeld) { device = "pad"; skipRail(); if (!qa) audio.resume(); }
  padAnyHeld = any;
  const rt = pad.buttons[7]?.value ?? 0;
  return {
    throttle: -dead(pad.axes[1]),
    steer: dead(pad.axes[0]),
    lift: -dead(pad.axes[3]),
    brake: !!pad.buttons[1]?.pressed || (pad.buttons[6]?.value ?? 0) > 0.5,
    boost: !!pad.buttons[0]?.pressed || rt > 0.5,
    interact: !!pad.buttons[2]?.pressed
  };
}

function sampleInput(): Input {
  if (heldInput) return heldInput;
  // ?autopilot=1 (QA) flies the reference controller; ?autoplay=1 and the P toggle in play fly the autoplay pilot
  if (autopilotOn) return qa && !config.autoplay ? autopilot(sim) : autoplayPilot(sim);
  return mergeInput({
    keys: {
      throttle: held("KeyW", "ArrowUp") ? 1 : held("KeyS", "ArrowDown") ? -1 : 0,
      steer: held("KeyD", "ArrowRight") ? 1 : held("KeyA", "ArrowLeft") ? -1 : 0,
      lift: held("KeyE") ? 1 : held("KeyQ") ? -1 : 0,
      brake: held("KeyB"),
      boost: held("ShiftLeft", "ShiftRight", "Space"),
      interact: held("KeyF")
    },
    pad: readPad(),
    pointer: readPointer(),
    touch
  });
}

/* ------------------------------------------------------------------ loop */

type Pose = { position: [number, number, number]; target: [number, number, number]; up: [number, number, number]; fov: number };
let overridePose: Pose | null = null;

function titlePose(): Pose {
  const a = renderTime * 0.12;
  const { x, y, z } = sim.state;
  return { position: [x + Math.sin(a) * 30, y + 9 + Math.sin(a * 0.7) * 2, z + Math.cos(a) * 30], target: [x, y + 1, z], up: [0, 1, 0], fov: 55 };
}

/* GU47 phase 2: the intro rail and finish orbit advance on wall-clock time as well as the loop's clamped frame time, so
 * a slow device (software WebGL2 at a few frames per second) never sits in a 4 s rail for minutes with sequence DOF on. */
let lastRenderWallMs: number | null = null;
function sequenceStep(dt: number): number {
  const now = performance.now();
  const wall = lastRenderWallMs === null ? dt : (now - lastRenderWallMs) / 1000;
  lastRenderWallMs = now;
  return Math.max(dt, wall);
}

function render(dt: number): void {
  if (!app || !runtime) return;
  const seqDt = sequenceStep(dt);
  const live = mode === "play" && !config.manual && !drawLatest;
  const cut = drawLatest || cutNextRender;
  cutNextRender = false;
  runtime.update(live ? viewOf(sim, presenter.present(loop, true)) : sim, dt, renderTime, canvas.clientWidth / Math.max(1, canvas.clientHeight), cut);
  // phase 3: the inked title screen holds the chase framing behind the rider (the camera's own collider-aware eye); the
  // 30 m orbit of the original look left the rider a speck on a field of ground (blind panel)
  let pose = overridePose ?? (mode === "title" && config.look !== "inked" ? titlePose() : null);
  if (!pose && mode === "play" && railLeft > 0) {
    railLeft = Math.max(0, railLeft - seqDt);
    const liveChase = runtime.chasePose?.();
    const eye = liveChase?.position ?? runtime.cameraEye()?.eye ?? [sim.state.x, sim.state.y + 3.12, sim.state.z + 7.8];
    const { x, y, z, yaw } = sim.state;
    const chaseTarget = liveChase?.target ?? [x - Math.sin(yaw) * 15, y + 1.12, z - Math.cos(yaw) * 15];
    const chase = {
      position: [eye[0], eye[1], eye[2]] as [number, number, number],
      target: [chaseTarget[0], chaseTarget[1], chaseTarget[2]] as [number, number, number]
    };
    const rail = railPose(sim, RAIL_SECONDS - railLeft, chase, runtime.sceneryColumns?.() ?? []);
    const fov = liveChase?.fov ?? (canvas.clientHeight > canvas.clientWidth ? 78 : 62);
    const up: [number, number, number] = liveChase ? [...liveChase.up] : [0, 1, 0];
    pose = { position: [...rail.position], target: [...rail.target], up, fov };
    lastPresentedRailPose = pose;
    if (railLeft <= 0) {
      showBars(false);
      lastPresentedRailPose = null;
    }
  } else if (!pose && mode === "play" && railSkipBlendLeft > 0 && railSkipFrom) {
    railSkipBlendLeft = Math.max(0, railSkipBlendLeft - seqDt);
    const liveChase = runtime.chasePose?.();
    if (liveChase && railSkipBlendLeft > 0) {
      const u = 1 - railSkipBlendLeft / RAIL_SKIP_BLEND_SECONDS;
      const ease = u * u * (3 - 2 * u);
      const lerp3 = (a: readonly [number, number, number], b: readonly [number, number, number]): [number, number, number] => [
        a[0] + (b[0] - a[0]) * ease,
        a[1] + (b[1] - a[1]) * ease,
        a[2] + (b[2] - a[2]) * ease
      ];
      const upRaw = lerp3(railSkipFrom.up, liveChase.up);
      const upLen = Math.hypot(upRaw[0], upRaw[1], upRaw[2]) || 1;
      pose = {
        position: lerp3(railSkipFrom.position, liveChase.position),
        target: lerp3(railSkipFrom.target, liveChase.target),
        up: [upRaw[0] / upLen, upRaw[1] / upLen, upRaw[2] / upLen],
        fov: railSkipFrom.fov + (liveChase.fov - railSkipFrom.fov) * ease
      };
    } else {
      railSkipBlendLeft = 0;
      railSkipFrom = null;
      lastPresentedRailPose = null;
    }
  } else if (railLeft <= 0) {
    lastPresentedRailPose = null;
  }
  // DG-P4: sequence DOF only while the intro rail runs
  runtime.setSequence(mode === "play" && (railLeft > 0 || (finishLeft !== null && finishLeft > 0)));
  if (!pose && mode === "play" && finishLeft !== null && finishLeft > 0) {
    finishLeft = Math.max(0, finishLeft - seqDt);
    const orbit = finishOrbitPose(sim, FINISH_ORBIT.seconds - finishLeft, runtime.sceneryColumns?.() ?? []);
    pose = { position: [...orbit.position], target: [...orbit.target], up: [0, 1, 0], fov: orbit.fov };
  }
  if (pose) app.camera?.setPose(pose, { cut: true });
  app.step(0);
  frames++;
}

function onEvents(events: readonly SimEvent[]): void {
  for (const ev of events) {
    audio.chime(ev.type);
    const o = objectiveOf(sim.state);
    if (ev.type === "impact") {
      runtime?.shake(Math.min(1, ev.speed / 40));
      toast(`Impact: speed ${Math.round(ev.speed)} to ${Math.round(Math.abs(sim.flight.speed))}`);
    } else if (ev.type === "point") toast(`${sim.state.point} of ${o.points.length} rings`);
    else if (ev.type === "attach") toast("Hooked on");
    else toast("Objective complete");
  }
}

/** The sim steps only in play mode; in other modes the loop still drains its clock so resuming never bursts. */
const loop = createFixedStepLoop({
  stepSeconds: STEP,
  maxCatchUpSteps: 8,
  manual: config.manual,
  step: () => {
    if (mode !== "play") return;
    // autoplay: an objective the controller cannot finish (wedged on scenery) restarts after AUTOPLAY_STUCK_SECONDS
    if (config.autoplay && autopilotOn && autoplayWatchdog.update(sim, STEP)) reset(sim.state.chapter, sim.state.objective);
    const events = stepSim(sim, sampleInput(), STEP);
    presenter.afterStep();
    if (events.length) onEvents(events);
  },
  render: (dt) => {
    renderTime += dt;
    if (mode === "play") {
      if (!qa || skipTitle) {
        // DG-C3: the inked look flies a 3 s finish orbit (sequence DOF) before the results card; reduced motion cuts
        if (sim.state.completed && finishLeft === null && config.look === "inked" && !reducedMotion) finishLeft = FINISH_ORBIT.seconds;
        if (sim.state.completed && (finishLeft === null || finishLeft <= 0)) { finishLeft = null; openDone(); }
        else if (sim.state.scene) openScene();
      }
      if (!config.manual && railLeft <= 0) {
        playHintElapsed += dt;
        if (playHintElapsed > 4) document.getElementById("keys")?.classList.add("silt-faded");
      }
      audio.update(sim, dt);
    }
    render(dt);
    hudTimer += dt;
    if (hudTimer > 0.08) { hudTimer = 0; updateHud(); }
    if (toastTimer > 0 && (toastTimer -= dt) <= 0) $("toast").classList.remove("show");
  }
});

/* ------------------------------------------------------------------ HUD */

function updateHud(): void {
  const { state, flight } = sim;
  const ch = CHAPTERS[state.chapter]!;
  const o = objectiveOf(state);
  const t = targetOf(state);
  const dist = Math.hypot(state.x - t.x, state.z - t.z);
  $("chapter").textContent = chapterName(state.chapter);
  $("objective-card").classList.toggle("hidden", mode === "scene" || Boolean(state.scene));
  $("objective").textContent = state.completed ? "The journey is complete" : objectiveTitle(o.id, o.title);
  $("distance").textContent = `${dist.toFixed(0)} m`;
  $("steps").textContent = `${state.objective + 1}/${ch.objectives.length} · relay ${state.point + 1}/${o.points.length}`;
  $("speed").textContent = `${Math.abs(flight.speed).toFixed(0)}`;
  $("altitude").textContent = `${state.y.toFixed(0)}`;
  $<HTMLElement>("energy").style.width = `${(flight.energy * 100).toFixed(0)}%`;
  $("mode").textContent = flight.boostMode;
  $("hold").textContent = state.hold > 0 ? `holding ${state.hold.toFixed(1)} s` : "";
  const hint = objectiveHint(sim, device);
  const hintEl = $("hint");
  hintEl.textContent = hint?.text ?? "";
  hintEl.classList.toggle("warn", !!hint?.warn);
  hintEl.classList.toggle("hidden", !hint);
  updateCompass($("compass"), state, t, state.yaw);
  const pip = document.getElementById("silt-tape-pip");
  if (pip) {
    const dx = t.x - state.x, dz = t.z - state.z;
    const rx = dx * Math.cos(state.yaw) - dz * Math.sin(state.yaw);
    const fwd = -dx * Math.sin(state.yaw) - dz * Math.cos(state.yaw);
    const bearing = Math.atan2(rx, fwd);
    const clamped = Math.max(-1, Math.min(1, bearing / (Math.PI * 0.65)));
    pip.style.left = `${(50 + clamped * 44).toFixed(1)}%`;
    const tapeDist = document.getElementById("silt-tape-dist");
    if (tapeDist) tapeDist.textContent = `${dist.toFixed(0)} m`;
    const freq = document.getElementById("silt-freq");
    if (freq) freq.textContent = `SIGNAL · R${String(state.point + 1).padStart(2, "0")} · ${(142.1 + state.chapter * 0.4 + state.point * 0.1).toFixed(1)}MHz`;
    const cardinal = document.querySelector(".silt-tape-cardinal");
    if (cardinal) cardinal.textContent = Math.abs(bearing) < 0.14 ? "On bearing" : bearing > 0 ? "Starboard" : "Port";
  }
}

/* ------------------------------------------------------------------ hooks */

/** One recorded step: [x, y, z, yaw, speed, turn, bank, vertical, energy, objective, point, hold, impacts]. */
type Row = [number, number, number, number, number, number, number, number, number, number, number, number, number];
const row = (): Row => {
  const { state: s, flight: f } = sim;
  return [s.x, s.y, s.z, s.yaw, f.speed, f.turn, f.bank, f.vertical, f.energy, s.objective, s.point, s.hold, f.impacts];
};

function reset(chapter = config.chapter, objective = config.objective, start?: { x?: number; y?: number; z?: number; yaw?: number; clockMs?: number; time?: number }): void {
  const ch = Math.max(0, Math.min(6, Math.trunc(chapter)));
  sim = createSim(ch, Math.max(0, Math.min(CHAPTERS[ch]!.objectives.length - 1, Math.trunc(objective))), undefined, start);
  loop.resetAccumulator();
  presenter.reset();
  runtime?.resetFx?.();
  heldInput = null;
  railSkipBlendLeft = 0;
  railSkipFrom = null;
  lastPresentedRailPose = null;
  cutNextRender = true;
}

/** QA stepping. With no input it samples the live controls (keys, pad, touch buttons or the autopilot) every step. */
function stepFrames(n: number, input?: Input): void {
  for (let i = 0; i < n; i++) {
    const events = stepSim(sim, input ?? sampleInput(), STEP);
    if (events.length) onEvents(events);
  }
  presenter.reset();
  drawLatest = true;
  render(STEP);
  drawLatest = false;
  updateHud();
}

function replay(segments: readonly { steps: number; input: Input }[]): Row[] {
  const trace: Row[] = [];
  for (const seg of segments) for (let i = 0; i < seg.steps; i++) { stepSim(sim, seg.input, STEP); trace.push(row()); }
  presenter.reset();
  drawLatest = true;
  render(STEP);
  drawLatest = false;
  updateHud();
  return trace;
}

let uninstallHooks: (() => void) | undefined;
function installHooks(): void {
  const routeHealth = () => app ? createAuraRouteHealthSnapshot(app, { parityIds: ["SH-02", "SH-01", "SG-05", "ST-01"] }) : null;
  const hooks = installQaHooks("silt", {
    ready: () => ready,
    state: () => structuredClone({ state: sim.state, flight: sim.flight, time: sim.time, steps: sim.steps }),
    stepFrames: (n, input) => stepFrames(n, input as Input | undefined),
    app: () => app,
    routeHealth,
    nodeCount: () => runtime?.nodeCount ?? 0,
    extras: {
      get ready() { return ready; },
      config,
      reset,
      replay,
      applyInput(input: Input | null) { heldInput = input; },
      setAutopilot(on: boolean) { autopilotOn = on; },
      row,
      render: () => { render(0); updateHud(); },
      /** the last chase eye and whether it is inside scenery or under the terrain */
      camera: () => runtime?.cameraEye() ?? null,
      /** a fixed camera pose for evidence frames; passing false returns to the chase camera */
      overview(on: boolean) {
        overridePose = on ? { position: [sim.state.x + 40, sim.state.y + 230, sim.state.z + 190], target: [sim.state.x, 0, sim.state.z - 160], up: [0, 1, 0], fov: 62 } : null;
      },
      /** an arbitrary evidence camera pose (or null for the chase camera) */
      pose(next: Pose | null) { overridePose = next; },
      setMode(next: Mode) { if (next === "done") openDone(); else setMode(next); },
      mode: () => mode,
      info: () => ({ frames, nodeCount: runtime?.nodeCount ?? 0, diagnostics: app?.diagnostics() ?? null, routeHealth: routeHealth(), world: world?.stats ?? null, rider: runtime?.riderAnimation() ?? null, audio: { muted: audio.muted, running: audio.running, samples: audio.samples } }),
      /** GU47: the look in use, runtime VFX stats (wake strength, bursts fired, trails) and the camera feel (FOV kick, roll) */
      look: () => ({ mode: config.look, chapter: config.chapter, fx: runtime?.fxStats() ?? null, camera: runtime?.cameraFeel() ?? null, lightning: runtime?.lightning() ?? null }),
      /** GU47 E-I steady-state crops (normalised to the canvas, read at every shot) */
      crops: qaCrops
    }
  });
  const winQa = window as unknown as { __AURA_QA__?: Record<string, unknown> };
  const previous = winQa.__AURA_QA__;
  const overlay = {
    ...(winQa.__AURA_QA__ ?? {}),
    reset: () => reset(sim.state.chapter, sim.state.objective),
    crops: qaCrops
  };
  winQa.__AURA_QA__ = overlay;
  uninstallHooks = () => {
    hooks.uninstall();
    if (winQa.__AURA_QA__ !== overlay) return;
    if (previous) winQa.__AURA_QA__ = previous;
    else delete winQa.__AURA_QA__;
  };
}

/**
 * GU47 crops for the E-I capture. The chase camera keeps the rider near the frame centre, slightly low, so its box is
 * fixed; ring/board/hud are where the jade accent may appear (DG-M4), sky and bottom rows feed DG-S1 and DG-P1.
 */
function qaCrops(): readonly { name: string; x: number; y: number; w: number; h: number }[] {
  const portrait = canvas.clientHeight > canvas.clientWidth;
  return [
    { name: "rider", x: portrait ? 0.36 : 0.43, y: 0.5, w: portrait ? 0.28 : 0.14, h: 0.22 },
    { name: "board", x: portrait ? 0.34 : 0.42, y: 0.66, w: portrait ? 0.32 : 0.16, h: 0.08 },
    { name: "ring", x: 0.3, y: 0.18, w: 0.4, h: 0.34 },
    { name: "sky", x: 0, y: 0, w: 1, h: 0.18 },
    { name: "bottom", x: 0, y: 0.8, w: 1, h: 0.2 },
    { name: "hud", x: 0, y: 0, w: 1, h: 0.12 }
  ];
}

function wireScreens(): void {
  const names = $("chapter-buttons");
  CHAPTERS.forEach((_, i) => {
    const b = document.createElement("button");
    b.textContent = `${i + 1}. ${chapterName(i)}`;
    b.title = CHAPTER_COPY[CHAPTERS[i]!.id]?.tagline ?? "";
    b.addEventListener("click", () => { if (i === config.chapter) beginPlay(); else { clearJourney(session); goToChapter(i); } }, { signal: lifetime.signal });
    names.appendChild(b);
  });
  $("title-tagline").textContent = CHAPTER_COPY[CHAPTERS[config.chapter]!.id]?.tagline ?? "";
  $("start-button").addEventListener("click", beginPlay, { signal: lifetime.signal });
  $("resume-button").addEventListener("click", () => setMode("play"), { signal: lifetime.signal });
  $("restart-button").addEventListener("click", () => { reset(sim.state.chapter, sim.state.objective); setMode("play"); }, { signal: lifetime.signal });
  $("title-button").addEventListener("click", () => { reset(config.chapter, 0); setMode("title"); }, { signal: lifetime.signal });
  $("scene-next").addEventListener("click", continueScene, { signal: lifetime.signal });
  $("again-button").addEventListener("click", () => { clearJourney(session); goToChapter(0); }, { signal: lifetime.signal });
  $("mute-button").addEventListener("click", () => { audio.resume(); toggleMute(); }, { signal: lifetime.signal });
  $("pause-mute").addEventListener("click", () => { audio.resume(); toggleMute(); }, { signal: lifetime.signal });
  $("text-button").addEventListener("click", toggleTextSize, { signal: lifetime.signal });
  $("pause-text").addEventListener("click", toggleTextSize, { signal: lifetime.signal });
  bindHoldButton("touch-hold", "hold");
  bindHoldButton("touch-boost", "boost");
  $("touch-pause").addEventListener("click", () => { if (mode === "play") setMode("paused"); else if (mode === "paused") setMode("play"); }, { signal: lifetime.signal });
  if (coarse) showTouch();
  if (session?.getItem(TEXT_KEY) === "large") document.body.classList.add("text-large");
}

/**
 * The loading screen stays up until the textured materials have swapped in (or LOADING_CAP_MS of wall time passes), so a
 * slow device does not show the untextured first frames as the title. Only the renderer advances behind it.
 * `warmPrograms` already awaits pending texture upgrades up front; this post-sweep guard caps any remaining tail at
 * 8 s and exits immediately when no textured rows remain pending (never hanging on empty diagnostics).
 */
const LOADING_CAP_MS = 8_000;
// A1: the shared loading-progress helper tracks the textured-material swap (monotonic fraction; no shell or bar element here)
const loadingProgress = createLoadingProgress();
async function hideLoadingWhenSettled(started: number): Promise<void> {
  while (app && !lifetime.signal.aborted) {
    const allRows = (app.diagnostics() as { renderer?: { runtime?: { texturedMaterials?: readonly { status: string }[] } } } | undefined)?.renderer?.runtime?.texturedMaterials ?? [];
    const rows = allRows.filter((r) => r.status !== "none");
    const pending = rows.filter((r) => r.status === "pending").length;
    const elapsed = Date.now() - started;
    if (pending === 0 || elapsed > LOADING_CAP_MS) {
      loadingProgress.done();
      $("loading").classList.add("hidden");
      (window as unknown as { __DUNEGLIDE_LOADED_MS__?: number }).__DUNEGLIDE_LOADED_MS__ = Math.round(elapsed);
      return;
    }
    if (rows.length > 0) loadingProgress.set((rows.length - pending) / rows.length);
    $("loading-status").textContent = `Painting the valley (${rows.length - pending} of ${rows.length} surfaces)`;
    // Let texture uploads settle without flying past objectives or consuming the intro rail under the cover.
    if (!isPageHidden()) app.step(0);
    if (lifetime.signal.aborted) return;
    await new Promise<void>((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        lifetime.signal.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, 80);
      lifetime.signal.addEventListener("abort", finish, { once: true });
    });
  }
}

const isPageHidden = (): boolean =>
  typeof document !== "undefined" && (document.visibilityState === "hidden" || document.hidden);

document.addEventListener("visibilitychange", () => {
  if (isPageHidden()) {
    down.clear();
    pointers.clear();
    touch.hold = false;
    touch.boost = false;
    audio.setHidden(true);
    loop.stop();
  } else {
    audio.setHidden(false);
    if (ready) {
      lastRenderWallMs = null;
      loop.resetAccumulator();
      loop.start();
    }
  }
}, { signal: lifetime.signal });

/** The last boot warm-up (`window.__DUNEGLIDE_WARM__`): programs, HDRI and Idol texture upgrades settled before play. */
let warmResult: Awaited<ReturnType<typeof warmPrograms>> | null = null;
const debug = window as unknown as {
  __DUNEGLIDE_WARM__?: () => typeof warmResult;
  __SILT_HUD_FONTS__?: () => readonly string[];
};
const readWarmResult = () => warmResult;
debug.__DUNEGLIDE_WARM__ = readWarmResult;

async function boot(): Promise<void> {
  // Overlap courier GLB skeleton preload with CPU terrain/world build and GPU mount instead of waiting sequentially after app.ready().
  const riderDriverPreload = preloadRiderDriver(DUNE_IDOL.duneRiderRig.url);
  const size = (): void => {
    const maxDpr = isCoarseOrMobile() ? 1.25 : 1.5;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    canvas.width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    canvas.height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
  };
  size();
  addEventListener("resize", size, { signal: lifetime.signal });
  wireScreens();
  // GU47 DG-H1: the poster HUD (fonts load in the background; the fallback stack shows until they arrive)
  let hudFonts: readonly string[] = [];
  if (config.look === "inked") void mountSiltHud().then((loaded) => { hudFonts = loaded; });
  const readHudFonts = () => hudFonts;
  debug.__SILT_HUD_FONTS__ = readHudFonts;
  const mobileBoot = isCoarseOrMobile();
  // Mobile gets a crisp 1024 single-cascade sun shadow map; desktop gets 2048; 32-tap PCSS is opt-in via ?siltpcss=1.
  world = buildWorld(config.chapter, {
    shadowMapSize: mobileBoot ? 1024 : 2048,
    pcss: params.get("siltpcss") === "1",
    look: config.look,
    low: mobileBoot,
    reducedMotion,
    water: params.get("water") === "graph" ? "graph" : "glsl"
  });
  const look = chapterLook(config.chapter);
  const inked = config.look === "inked";
  // W-8 lab flags (?backend=, ?gamut=p3). WebGPU by default (backend "auto", WebGL2 fallback kept; real-GPU check 2026-11-08 after WebGPU perf round 2: same frame, >= 0.9x WebGL2 fps); ?backend=webgl2 opts out.
  const lab = labAppOptions(readLabFlags(), { backend: "auto", createWorker: labRenderWorker });
  const warmLut = createGradingLut("cinema-warm");
  app = createAuraApp(canvas, {
    autoStart: false,
    resize: false,
    pixelRatio: 1,
    renderer: { mode: "production", qualityProfile: "production", fallback: "safe-basic", ...lab.renderer },
    // WP-29 & DG-P2: AgX tone-mapping + cinema-warm 3D grading LUT in the inked look; the original renders with no tone mapping at 0.65
    output: { ...(inked ? { toneMapping: "agx" as const, exposure: config.exposure ?? look.grade.exposure, lut: { ...warmLut, intensity: 0.52 }, dither: true } : { toneMapping: "none" as const, exposure: config.exposure ?? 0.65, dither: false }), ...lab.output },
    ...(lab.worker ? { worker: lab.worker } : {}),
    scene: world.scene
  });
  // The host can retire the renderer while boot or a frame is still in flight.
  app.onRenderTermination?.(({ state }) => {
    if (state !== "disposed" || lifetime.signal.aborted) return;
    lifetime.abort();
    ready = false;
    loop.stop();
    runtime = undefined;
    app = undefined;
    world = undefined;
    down.clear();
    pointers.clear();
    clearTimeout(autoplayTimer);
    audio.dispose();
    uninstallHooks?.();
    uninstallHooks = undefined;
    if (debug.__DUNEGLIDE_WARM__ === readWarmResult) delete debug.__DUNEGLIDE_WARM__;
    if (debug.__SILT_HUD_FONTS__ === readHudFonts) delete debug.__SILT_HUD_FONTS__;
  });
  await app.ready();
  if (lifetime.signal.aborted) return;
  if (config.toon) {
    const texel = (): number[] => [1 / Math.max(1, canvas.width), 1 / Math.max(1, canvas.height)];
    // WP-29 & DG-P1: depth-only contour silhouettes at runtime so wind-rippled sand & sandstone strata keep clean micro-detail
    const useLegacyBothInk = params.get("ink") === "both";
    app.post?.addPostPass?.(inked
      ? effects.toon(useLegacyBothInk ? inkPassOptions(config.chapter, [canvas.width, canvas.height]) : liveInkPassOptions(config.chapter, [canvas.width, canvas.height]))
      : effects.toon({ name: "silt-cel", bands: 5, bandMix: 0.75, outline: 0.75, size: [canvas.width, canvas.height] }));
    addEventListener("resize", () => app?.post?.setPassUniform?.("silt-cel", "u_texel", texel()), { signal: lifetime.signal });
  }
  runtime = world.bind(app, { animate: !config.norig, clearCamera: config.camClear, reducedMotion, onThunder: (delay, strength) => audio.thunder(delay, strength) });
  setMode(mode);
  installHooks();
  render(0);
  updateHud();
  // Idol wow pass: settle every program before the player can start. The 13 Idol GLBs (about 25 MB) stream in after
  // the mount, so their 1-2K texture upgrades and the chapter HDRI used to land in the first seconds of play; each
  // landing switches materials to new program variants, and draws whose program is still compiling are skipped, so
  // the first acceleration showed seconds of bare dusk clear colour (a frozen orange screen) until the compiles
  // finished. warmPrograms waits for the HDRI and every pending texture upgrade, then steps until the draw count is
  // stable (lessons-learned R2). QA pages keep the old no-wait boot.
  // the rigged courier's skeleton (read from its GLB) is ready before the first posed frame, QA pages included
  await riderDriverPreload;
  if (lifetime.signal.aborted) return;
  if (!qa) {
    $("loading-status").textContent = "Painting the valley";
    warmResult = await warmPrograms(app, { environmentTimeoutMs: 12_000, textureTimeoutMs: 15_000, maxFrames: 12 });
    if (lifetime.signal.aborted) return;
    // Sweep canyon, viaduct, storm, and objective waypoints + one covered wake burst behind
    // #loading so gliding into far valley zones never lazily compiles ~20+ pipelines mid-flight.
    const ch = CHAPTERS[config.chapter]!;
    const routePoints = ch.objectives.flatMap((o) => o.points);
    const sweepPoses: Pose[] = [
      // Wide valley overview covering canal, mesas, cliffs, and far ridge
      { position: [sim.state.x + 60, sim.state.y + 240, sim.state.z + 180], target: [0, 12, -ch.length * 0.45], up: [0, 1, 0], fov: 68 }
    ];
    if (config.chapter === 0) {
      sweepPoses.push(
        // Gatehouse & village canal crossing
        { position: [-18, 42, -165], target: [-34, 6, -262], up: [0, 1, 0], fov: 64 },
        // East & west aqueduct/viaduct arches
        { position: [45, 58, -420], target: [150, 14, -520], up: [0, 1, 0], fov: 66 },
        { position: [-40, 58, -610], target: [-170, 14, -720], up: [0, 1, 0], fov: 66 },
        // Far canyon gate, monoliths, obelisk & pylons
        { position: [0, 72, -1060], target: [0, 16, -1295], up: [0, 1, 0], fov: 68 }
      );
    } else if (routePoints.length > 0) {
      const sampleIdx = [0.25, 0.5, 0.75, 0.95];
      for (const frac of sampleIdx) {
        const pt = routePoints[Math.min(routePoints.length - 1, Math.floor(frac * routePoints.length))]!;
        sweepPoses.push({
          position: [pt.x + 28, Math.max(pt.y + 42, 48), pt.z + 95],
          target: [pt.x, Math.max(pt.y, 4), pt.z - 60],
          up: [0, 1, 0],
          fov: 66
        });
      }
    }
    const vfxIds = ["wake-plume", "wake-plume-sheet", "signal-ripple", "rider-blob"] as const;
    const savedVfx: { node: NonNullable<ReturnType<typeof app.nodes.get>>; pos: [number, number, number]; visible: boolean }[] = [];
    const warmBursts: { stop(): void }[] = [];
    const stepWarm = async (dt: number) => {
      if (typeof app?.stepAsync === "function") await app.stepAsync(dt);
      else app?.step(dt);
    };
    try {
      const rx = sim.state.x, ry = sim.state.y, rz = sim.state.z;
      for (const id of vfxIds) {
        const n = app.nodes.get(id);
        if (!n) continue;
        const p = n.position;
        savedVfx.push({ node: n, pos: [p[0], p[1], p[2]], visible: n.visible });
        n.setPosition(rx, Math.max(ry, 1), rz - 4);
        n.setVisible(true);
      }
      if (app.effects?.burst) {
        for (const kind of ["silt-sand-wake", "silt-canal-spray", "silt-signal-chime", "silt-impact-sand"] as const) {
          try {
            const handle = app.effects.burst(kind, [rx, Math.max(ry, 1), rz - 4], { camera: false, count: 1 });
            if (handle) warmBursts.push(handle);
          } catch { /* preset absent on low/original look */ }
        }
      }
      await stepWarm(1 / 60);
      if (lifetime.signal.aborted) return;
      for (const pose of sweepPoses) {
        app.camera?.setPose(pose, { cut: true });
        await stepWarm(0);
        if (lifetime.signal.aborted) return;
      }
      warmResult = await warmPrograms(app, { waitForEnvironment: false, waitForTextures: false, frames: 0, stableFrames: 2, maxFrames: 4 });
      if (lifetime.signal.aborted) return;
    } finally {
      for (const b of warmBursts) { try { b.stop(); } catch { /* ignore */ } }
      for (const s of savedVfx) {
        s.node.setPosition(s.pos[0], s.pos[1], s.pos[2]);
        s.node.setVisible(s.visible);
      }
      runtime?.resetFx?.();
      if (!lifetime.signal.aborted) {
        cutNextRender = true;
        render(0);
      }
    }
  }
  if (qa) $("loading").classList.add("hidden");
  else await hideLoadingWhenSettled(Date.now());
  if (lifetime.signal.aborted) return;
  lastRenderWallMs = null;
  ready = true;
  if (isPageHidden()) {
    audio.setHidden(true);
  } else {
    loop.start();
  }
}

boot().catch((error) => {
  if (lifetime.signal.aborted) return;
  console.error(error);
  $("loading-status").textContent = `Could not start: ${String((error as Error)?.message ?? error)}`;
});
