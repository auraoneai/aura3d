/**
 * Saltwind Highway on Aura3D: boot, fixed-step loop, input, HUD and capture hooks.
 * The simulation (`sim.ts`) is pure; `world.ts` renders it through the public engine surface.
 *
 * Query parameters (all optional): `level=0..2`, `autostart=1`, `autopilot=1`, `manual=1` (the sim only advances
 * through `__AURA_ROADSTER_HOURS__.stepSteps/replay`), `touch=1` (show the touch controls on any device).
 */
import { bindGameTouchControls, createAuraApp, createAuraRouteHealthSnapshot, type AuraApp, createFixedStepLoop, installQaHooks } from "@aura3d/engine";
import { HUD_THEMES, createAutoplayHarness, createGradingLut, createProceduralSfx, summarizeTextureUpgrade, warmPrograms } from "@aura3d/engine/game";
import { labAppOptions, labRenderWorker, readLabFlags } from "../shared/lab-flags";
import { texturesSettled } from "./art/textureGate";
import { DEFAULT_PARAMS, autopilot } from "./autopilot";
import { RoadsterSound, type AudioFrame, type GameSound } from "./audio";
import { LEVELS } from "./data";
import { ACTIONS, ACTION_LABELS, InputState, TOUCH_BUTTONS, keyLabel, loadBindings, promptText, rebind, runInput, saveBindings, touchCode, type Action } from "./input";
import { bestLine, coachLine, createHudWriter, loadResults, nitroLabel, saveResults, speedoArc } from "./hud";
import { SIM_STEP, createRun, defaultCareer, stepRun, type Career, type MedalResult, type Run, type RunEvent, type RunInput } from "./sim";
import { createRoadsterPresenter, viewOf } from "./presentation";
import { buildWorld, warmOpening, type World, type WorldRuntime } from "./world";
import { lookModeFrom } from "./art/look";
import { outputFor } from "./art/output";
import { GROUND_RUSH_PASS_NAME, groundRushPass } from "./art/groundRush";
import { ROAD_PASS_NAME, autoExposureFor, roadPass, streakFor } from "./art/post";

const params = new URLSearchParams(location.search);
let levelIndex = Math.max(0, Math.min(LEVELS.length - 1, Number(params.get("level") ?? 0) | 0));
/** `?autoplay=1` (owner standard, Nov 18) = autostart + autopilot + results -> next route loop; `?autopilot=1` stays an alias. */
const autoplayParam = params.get("autoplay") === "1";
const config = { autostart: params.get("autostart") === "1" || autoplayParam, autopilot: params.get("autopilot") === "1" || autoplayParam, manual: params.get("manual") === "1" };

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`saltwind-highway: #${id} is missing`);
  return el as T;
};
const canvas = $<HTMLCanvasElement>("world");
const storage: Storage | null = (() => { try { return window.localStorage; } catch { return null; } })();

/* Touch devices get on-screen controls; `?touch=1` forces them (QA). */
const touch = params.get("touch") === "1" || (typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches);
document.body.classList.toggle("touch", touch);
/* Reduced motion: no camera shake, no FOV kicks, no pulsing HUD. Defaults to the OS setting; the menu switch is saved. */
const MOTION_KEY = "saltwind-highway:reduced-motion";
let reducedMotion = (() => {
  const saved = storage?.getItem(MOTION_KEY);
  if (saved === "1" || saved === "0") return saved === "1";
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
})();

const sound = new RoadsterSound();
const feelSfx = createProceduralSfx();
let lastInput: RunInput | undefined;

const career: Career = defaultCareer();
career.unlocked = LEVELS.length - 1;
career.results = loadResults(storage);
let run: Run = createRun(levelIndex, career);
/** Best result on this route before the current run (the results card compares against it). */
let previousBest: MedalResult | undefined;
const presenter = createRoadsterPresenter(() => run);
const lifetime = new AbortController();
let app: AuraApp | undefined;
let world: World | undefined;
let runtime: WorldRuntime | undefined;
let ready = false;
/** Enter pressed on the loading screen: start the route as soon as it is ready (no intro rail). */
let startQueued = false;
/** `performance.now()` when the route last became ready (0 while loading); bounds the texture wait. */
let readyAt = 0;
let screen: "home" | "play" | "results" = "home";
let paused = false;
let autopilotOn = config.autopilot;
/** Autoplay harness: feeds the closed-loop pilot and holds the results ~3.5 s before driving the next route. */
const autoplay = createAutoplayHarness<RunInput>({
  bot: { step: () => autopilot(run, DEFAULT_PARAMS) },
  isFinished: () => !config.manual && screen === "results",
  restartDelay: 3.5,
  enabled: config.autopilot,
  onRestart: () => { void nextRoute(levelIndex + 1 < LEVELS.length ? levelIndex + 1 : 0); }
});
let frames = 0;
let simSteps = 0;
/** Sim events of every step since the last rendered frame (audio cues and camera kicks read them once). */
const pendingEvents: RunEvent[] = [];
const MAX_PENDING_EVENTS = 512;
/** Recently played cues, for the QA hook. */
const cueLog: { frame: number; sounds: GameSound[] }[] = [];

/* ------------------------------------------------------------------ input */

const input = new InputState(loadBindings(storage));
let remapping: Action | null = null;

addEventListener("keydown", (e) => {
  if (remapping) {
    e.preventDefault();
    if (e.code !== "Escape") {
      input.bindings = rebind(input.bindings, remapping, e.code);
      saveBindings(input.bindings, storage);
    }
    remapping = null;
    renderControls();
    return;
  }
  if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
  runtime?.skipIntro();
  if (!e.code.startsWith("touch:")) void sound.unlock();
  if (e.repeat) return;
  const action = input.actionOf(e.code);
  if (action === "mute") { toggleMute(); return; }
  if (action === "pause") { togglePause(); return; }
  if (e.code === "KeyI" && !action) { autopilotOn = !autopilotOn; autoplay.enabled = autopilotOn; return; }
  if (e.code === "Enter" && (screen === "home" || screen === "results") && $("controls").classList.contains("hidden")) {
    // Enter before the route is ready (the Drive button is still disabled) queues the start: beginning early ran the
    // countdown under the intro rail boot starts afterwards, so the car was off screen for the whole count (QA, Nov 19).
    if (!ready) { if (screen === "home") startQueued = true; return; }
    begin();
    return;
  }
  input.keydown(e.code);
}, { signal: lifetime.signal });
const isDocumentHidden = (): boolean =>
  typeof document !== "undefined" && (document.visibilityState === "hidden" || document.hidden);

addEventListener("keyup", (e) => input.keyup(e.code), { signal: lifetime.signal });
addEventListener("blur", () => { input.clear(); autoPause(); }, { signal: lifetime.signal });
document.addEventListener("visibilitychange", () => {
  if (isDocumentHidden()) {
    input.clear();
    autoPause();
    loop.stop();
  } else {
    lastRealMs = undefined;
    loop.resetAccumulator();
    loop.start();
  }
  syncAudioSuspend();
}, { signal: lifetime.signal });

/** A run in progress pauses itself when the window loses focus or the tab is hidden (never in QA manual mode). */
function autoPause(): void {
  if (config.manual || autopilotOn || screen !== "play" || paused) return;
  if (run.phase === "running" || run.phase === "countdown") togglePause();
}
function syncAudioSuspend(): void { sound.setSuspended(isDocumentHidden() || paused); }

let touchBinding: ReturnType<typeof bindGameTouchControls> | undefined;
function bindTouch(): void {
  touchBinding = bindGameTouchControls({
    hold: TOUCH_BUTTONS.filter((b) => b.hold).map((b) => ({ elementId: b.id, code: touchCode(b.action) })),
    pulse: TOUCH_BUTTONS.filter((b) => !b.hold).map((b) => ({ elementId: b.id, code: touchCode(b.action), holdMs: 60 }))
  });
  // The first touch is a user gesture: unlock audio from it (synthetic key events are not gestures).
  document.addEventListener("pointerdown", () => { void sound.unlock(); }, { signal: lifetime.signal, passive: true });
}

/* ------------------------------------------------------------------ flow */

function begin(): void {
  void sound.unlock();
  run = createRun(levelIndex, career);
  previousBest = career.results[run.level.id] ? { ...career.results[run.level.id]! } : undefined;
  presenter.reset();
  runtime?.reset(run);
  sound.reset();
  pendingEvents.length = 0;
  screen = "play";
  paused = false;
  autoplay.reset();
  loop.resetAccumulator();
  panels();
  syncAudioSuspend();
}

function togglePause(): void {
  if (screen !== "play") return;
  if (run.phase === "paused") { run.phase = run.beforePause ?? "running"; paused = false; }
  else if (run.phase === "running" || run.phase === "countdown") { run.beforePause = run.phase; run.phase = "paused"; paused = true; input.clear(); }
  panels();
  syncAudioSuspend();
}

function toggleMute(): void {
  sound.setMuted(!sound.muted);
  feelSfx.setMuted(sound.muted);
  const muteBtn = $("mute");
  muteBtn.dataset.muted = sound.muted ? "true" : "false";
  muteBtn.setAttribute("aria-pressed", String(sound.muted));
  const label = muteBtn.querySelector<HTMLElement>(".btn-label");
  if (label) label.textContent = sound.muted ? "Sound off" : "Sound on";
  else muteBtn.textContent = sound.muted ? "Sound off" : "Sound on";
}

function setReducedMotion(on: boolean): void {
  reducedMotion = on;
  try { storage?.setItem(MOTION_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  document.body.classList.toggle("reduced-motion", on);
  runtime?.setReducedMotion(on);
  $("motion").textContent = on ? "Motion: reduced" : "Motion: full";
  $("motion").setAttribute("aria-pressed", String(on));
}

function stepOnce(stepInput: RunInput): void {
  lastInput = stepInput;
  stepRun(run, stepInput, SIM_STEP, career);
  simSteps++;
  input.endStep();
  if (run.events.length) {
    pendingEvents.push(...run.events);
    if (pendingEvents.length > MAX_PENDING_EVENTS) pendingEvents.splice(0, pendingEvents.length - MAX_PENDING_EVENTS);
  }
  if (run.phase === "complete" && screen === "play") {
    saveResults(career, storage);
    runtime?.startFinish();
    screen = "results";
    panels();
  }
}

/** Next route without a page reload: the models are already decoded, so only the scene is rebuilt. Falls back to a reload. */
async function nextRoute(to?: number): Promise<void> {
  const next = Math.max(0, Math.min(LEVELS.length - 1, to ?? levelIndex + 1));
  if (!app || next === levelIndex) return;
  $("loading-status").textContent = "Loading the next route";
  $("loading").classList.remove("hidden");
  ready = false;
  try {
    levelIndex = next;
    world = buildWorld(levelIndex);
    app.setScene(world.scene);
    runtime = world.bind(app);
    runtime.setReducedMotion(reducedMotion);
    applyRoutePost();
    hud.reset();
    history.replaceState(null, "", `?${new URLSearchParams({ ...Object.fromEntries(params), level: String(levelIndex) }).toString()}`);
    buildMenu();
    await settle();
    if (lifetime.signal.aborted) return;
    ready = true;
    readyAt = performance.now();
    $("loading").classList.add("hidden");
    begin();
  } catch (error) {
    if (lifetime.signal.aborted) return;
    console.warn("roadster-hours-port: in-place route change failed, reloading", error);
    location.search = `?level=${levelIndex}&autostart=1${autopilotOn ? "&autoplay=1" : ""}`;
  }
}

/* ------------------------------------------------------------------ HUD */

const fmt = (t: number): string => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, "0")}`;
const hud = createHudWriter((id) => $(id));
let nitroWindowShown = false;
let speedoNitroShown = false;
function buildMenu(): void {
  const level = LEVELS[levelIndex]!;
  $("level-name").textContent = level.name;
  $("level-sub").textContent = level.subtitle;
  $("level-desc").textContent = level.description;
  const best = career.results[level.id];
  $("level-best").textContent = best ? `Best ${fmt(best.time)} · ${best.medal} medal` : "";
  const routes = $("routes");
  routes.textContent = "";
  LEVELS.forEach((l, i) => {
    const a = document.createElement("a");
    a.href = `?level=${i}`;
    a.textContent = l.name;
    if (i === levelIndex) a.setAttribute("aria-current", "true");
    routes.appendChild(a);
  });
  const progress = $("progress");
  progress.querySelectorAll("b").forEach((b) => b.remove());
  for (const gate of level.gates) {
    const tick = document.createElement("b");
    tick.style.left = `${(gate.s / level.length) * 100}%`;
    progress.appendChild(tick);
  }
  renderControls();
}
/** The menu key summary and the remap panel, from the current bindings. */
function renderControls(): void {
  const b = input.bindings;
  const k = (a: Action): string => keyLabel(b[a][0]!);
  const rows: [string, string][] = touch
    ? [["Drive / Brake", "Hold to drive, brake (with steer to drift)"], ["Left / Right", "Steer, and spin in the air"], ["Thrust", "Hold to fly"], ["Nitro", "Tap again when the bar turns green"], ["Roll", "Roll in the air"], ["Recover", "Back to the last relay"]]
    : [[`${k("up")} / ${k("down")}`, `Drive, brake (hold with ${k("left")}/${k("right")} to drift)`], [`${k("left")} / ${k("right")}`, "Steer, and spin in the air"], [k("thrust"), "Thrust"], [k("nitro"), "Nitro (tap again when the bar turns green)"], [`${k("rollLeft")} / ${k("rollRight")}`, "Roll in the air"], [`${k("recover")}, ${k("pause")}, ${k("mute")}`, "Recover, pause, mute"], ["I", "Autopilot on / off"]];
  const keys = $("keys");
  keys.textContent = "";
  for (const [dt, dd] of rows) {
    const t = document.createElement("dt"); t.textContent = dt;
    const d = document.createElement("dd"); d.textContent = dd;
    keys.append(t, d);
  }
  const list = $("remap");
  list.textContent = "";
  for (const a of ACTIONS) {
    const row = document.createElement("div");
    row.className = "remap-row";
    const label = document.createElement("span");
    label.textContent = ACTION_LABELS[a];
    const button = document.createElement("button");
    button.className = "ghost";
    button.type = "button";
    button.textContent = remapping === a ? "Press a key" : b[a].map(keyLabel).join(" / ");
    button.setAttribute("aria-label", `Change the key for ${ACTION_LABELS[a]}`);
    button.addEventListener("click", () => { remapping = a; renderControls(); }, { signal: lifetime.signal });
    row.append(label, button);
    list.appendChild(row);
  }
}
function panels(): void {
  $("menu").classList.toggle("hidden", screen !== "home");
  $("results").classList.toggle("hidden", screen !== "results");
  $("pause").classList.toggle("hidden", !(screen === "play" && paused));
  $("hud").classList.toggle("hidden", screen === "home");
  $("mute").classList.toggle("hidden", !ready);
  $("pause-button").classList.toggle("hidden", !(screen === "play" && !paused));
  sound.setScreen(screen);
  if (screen === "results" && run.result) {
    const level = run.level;
    $("result-time").textContent = fmt(run.result.time);
    $("result-medal").textContent = `${run.result.medal} medal`;
    $("result-score").textContent = run.result.score.toLocaleString();
    $("result-cells").textContent = `${run.result.cells} / ${level.cells.length}`;
    $("result-crashes").textContent = String(run.result.crashes);
    $("result-targets").textContent = `gold ${fmt(level.medal.gold)} · silver ${fmt(level.medal.silver)}`;
    $("result-best").textContent = bestLine(run.result.time, previousBest);
    $("next").classList.toggle("hidden", levelIndex + 1 >= LEVELS.length);
  }
}
function updateHud(): void {
  hud.text("timer", fmt(run.time));
  hud.text("speed", String(Math.round(run.v * 3.6)));
  const arc = speedoArc(run.v * 3.6, run.boosting || run.nitro > 0);
  hud.style("speedo-fill", "stroke-dasharray", arc.dash);
  if (arc.nitro !== speedoNitroShown) { speedoNitroShown = arc.nitro; $("speedo").classList.toggle("nitro", arc.nitro); }
  hud.text("score", Math.round(run.score).toLocaleString());
  hud.text("gate", `Relay ${Math.min(run.nextGate + 1, run.level.gates.length)} / ${run.level.gates.length}`);
  hud.text("act", run.act);
  hud.text("combo", run.comboTime > 0 && run.combo > 1 ? `Combo x${run.combo.toFixed(1)}` : "");
  hud.text("toast", run.toastTime > 0 && run.toast ? promptText(run.toast, touch, input.bindings) : "");
  hud.text("coach", coachLine(run, touch, input.bindings));
  hud.text("count", run.phase === "countdown" ? String(Math.max(1, Math.ceil(run.countdown))) : "");
  hud.style("thrust-fill", "width", `${((run.thrust / run.capacity) * 100).toFixed(1)}%`);
  hud.style("heat-fill", "width", `${run.heat.toFixed(1)}%`);
  hud.text("nitro-label", nitroLabel(run));
  if (run.nitroWindow !== nitroWindowShown) {
    nitroWindowShown = run.nitroWindow;
    $("thrust-bar").classList.toggle("window", run.nitroWindow);
    $("speedo").classList.toggle("window", run.nitroWindow);
  }
  hud.text("heat-label", run.overheated ? "Overheated" : "");
  hud.style("progress-fill", "width", `${Math.min(100, Math.max(0, (run.s / run.level.length) * 100)).toFixed(2)}%`);
  hud.text("phase", run.phase);
}

/* ------------------------------------------------------------------ frame loop */

/** Steps only on the play screen and never in manual mode; frames always render. The loop drains its clock otherwise. */
/**
 * RH47-16 slow-motion on kicker hang time: the loop reads a virtual clock that runs at the shot's time scale, so it runs
 * fewer fixed steps per wall second. Every step is the same SIM_STEP, so the sim and replays are unchanged (PRD D8).
 */
let timeScale = 1;
let virtualMs = 0;
let lastRealMs: number | undefined;
const virtualClock = (realMs: number): number => {
  if (lastRealMs !== undefined) virtualMs += Math.max(0, realMs - lastRealMs) * timeScale;
  lastRealMs = realMs;
  return virtualMs;
};
const loop = createFixedStepLoop({
  now: () => virtualClock(performance.now()),
  schedule: (callback) => requestAnimationFrame((t) => callback(virtualClock(t))),
  cancel: (handle) => cancelAnimationFrame(handle as number),
  stepSeconds: SIM_STEP,
  maxFrameSeconds: 0.05,
  maxCatchUpSteps: 8,
  isActive: () => ready && !isDocumentHidden(),
  step: () => {
    if (config.manual || screen !== "play" || isDocumentHidden()) return;
    stepOnce(autopilotOn && run.phase === "running" ? (autoplay.step(SIM_STEP) ?? autopilot(run, DEFAULT_PARAMS)) : runInput(run, input));
    presenter.afterStep();
  },
  render: (dt) => {
    if (isDocumentHidden()) return;
    render(dt, performance.now() / 1000, !config.manual && screen === "play" && run.phase === "running");
  }
});

/** Two audio frames, swapped every frame (the sound keeps the previous one to diff against). */
const blankFrame = (): AudioFrame => ({
  phase: "", countdown: 0, speed: 0, grounded: true, boosting: false, nitro: 0, nextGate: 0, cells: 0, crashes: 0, cleanLandings: 0,
  nearMisses: 0, combos: 0, vehiclesCleared: 0, throttle: false, gateMiss: false, overheated: false
});
const audioFrames = [blankFrame(), blankFrame()] as const;
let view: Run | undefined;
let barsShown = 0;

/** `live` draws the car and traffic between the last two steps (smooth on 144 Hz displays); everything else draws the exact latest step. */
function render(dt: number, time: number, live = false): void {
  if (!ready || !app || !runtime) return;
  const shown = live ? (view = viewOf(run, presenter.present(loop, true), view)) : run;
  runtime.update(shown, dt, time, canvas.clientWidth / Math.max(1, canvas.clientHeight), pendingEvents);
  const shot = runtime.shot();
  const hitStop = runtime.hitStopScale?.() ?? 1;
  timeScale = live ? (shot ? shot.timeScale : 1) * hitStop : 1;
  const bars = shot ? shot.bars : 0;
  if (bars !== barsShown) { barsShown = bars; document.body.style.setProperty("--shot-bars", bars.toFixed(3)); document.body.classList.toggle("shot-bars", bars > 0); }
  if (removeRoadPass) {
    app.post?.setPassUniform?.(ROAD_PASS_NAME, "u_streak", live ? streakFor(shown.v, run.boosting || run.nitro > 0, reducedMotion) : 0);
    if (!reducedMotion) app.post?.setPassUniform?.(ROAD_PASS_NAME, "u_heatTime", time);
  }
  const rush = runtime.groundRush?.();
  if (removeRushPass && rush) {
    app.post?.setPassUniform?.(GROUND_RUSH_PASS_NAME, "u_rush", live ? rush.strength : 0);
    app.post?.setPassUniform?.(GROUND_RUSH_PASS_NAME, "u_vanish", rush.vanish);
    app.post?.setPassUniform?.(GROUND_RUSH_PASS_NAME, "u_ground", rush.ground);
    app.post?.setPassUniform?.(GROUND_RUSH_PASS_NAME, "u_car", rush.car);
  }
  // The renderer owns particle and light lifetimes, including relay flashes.
  app.step(paused || config.manual ? 0 : dt);
  updateHud();
  if (screen === "results" && !config.manual) autoplay.tick(dt);
  // The step that completes the run switches to the results screen; its events (the finish fanfare) still play here.
  if (screen === "play" || pendingEvents.length) {
    const f = audioFrames[frames & 1];
    f.phase = run.phase; f.countdown = run.countdown; f.speed = run.v; f.grounded = run.grounded; f.boosting = run.boosting; f.nitro = run.nitro;
    f.nextGate = run.nextGate; f.cells = run.cells.size; f.crashes = run.crashes; f.cleanLandings = run.cleanLandings; f.nearMisses = run.nearMisses;
    f.combos = run.combos; f.vehiclesCleared = run.vehiclesCleared; f.throttle = (lastInput?.throttle ?? 0) > 0; f.gateMiss = run.gateMiss; f.overheated = run.overheated;
    const sounds = sound.update(f, pendingEvents);
    if (sounds.length) { cueLog.push({ frame: frames, sounds }); if (cueLog.length > 64) cueLog.shift(); }
    if (live && !sound.muted && !paused && !document.hidden && !sound.sampled) {
      for (const e of pendingEvents) {
        if (e.type === "closePass") feelSfx.play("whoosh", 0.9);
        else if (e.type === "nitro") feelSfx.play("boost", 0.75);
      }
    }
  }
  pendingEvents.length = 0;
  frames++;
}

/** GU47 look (default) or today's (`?look=original`): output, device resolution, look rows. */
const lookMode = lookModeFrom(location.search);
const output = outputFor(lookMode);
document.body.classList.toggle("look-original", lookMode === "original");
/**
 * GU47 phase 4: the 4.3.0 sun-shadow fit (`__A3D_SHADOW_FIT__ = "current"`) on the GU47 looks. The default 4.2.0 fit widens
 * the shadow map to the bounds of every caster, and this course's flanks, sea plane and scenery span kilometres: the probe
 * g22p4-probe (software WebGL2) read a 2048 map covering about 30 km (a car-sized shadow is under one texel), so no shadow
 * ever showed. The 4.3.0 fit covers the camera's near 75 m (art/look.ts `SHADOW`). Same switch and reasoning as
 * examples/ninja-runner-port; `?look=original` and `?shadowfit=legacy` keep the 4.2.0 fit.
 */
if (lookMode !== "original" && new URLSearchParams(location.search).get("shadow") !== "0") (globalThis as { __A3D_SHADOW_FIT__?: string }).__A3D_SHADOW_FIT__ = "current";

/** RH47-07/08: the route's one custom post pass and Halo's auto-exposure, re-applied on every in-place route change. */
let removeRoadPass: (() => void) | undefined;
let removeRushPass: (() => void) | undefined;
function applyRoutePost(): void {
  removeRoadPass?.();
  removeRoadPass = undefined;
  removeRushPass?.();
  removeRushPass = undefined;
  const row = world?.look.row ?? null;
  if (!app || !row || params.get("post") === "0") return;
  const activeBackend = (app.diagnostics() as { backend?: string }).backend;
  const inputs = activeBackend === "webgpu" ? (["color"] as const) : (["color", "depth"] as const);
  removeRoadPass = app.post?.addPostPass(roadPass(row, inputs));
  removeRushPass = app.post?.addPostPass(groundRushPass());
  app.setOutput?.({ autoExposure: autoExposureFor(row) });
}

const isCoarseMobile = (): boolean => {
  if (typeof window === "undefined") return false;
  const coarse = typeof window.matchMedia === "function"
    && (window.matchMedia("(pointer: coarse)").matches || window.matchMedia("(any-pointer: coarse)").matches);
  const narrow = Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 600;
  return coarse || narrow;
};

function effectiveMaxDpr(): number {
  return isCoarseMobile() ? Math.min(output.maxDpr, 1.25) : output.maxDpr;
}

function effectivePixelRatio(): number | { readonly max: number } {
  if (!isCoarseMobile()) return output.pixelRatio;
  return typeof output.pixelRatio === "number"
    ? Math.min(output.pixelRatio, 1.25)
    : { max: Math.min(output.pixelRatio.max, 1.25) };
}

function sizeCanvas(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, effectiveMaxDpr());
  canvas.width = Math.max(2, Math.round(canvas.clientWidth * dpr));
  canvas.height = Math.max(2, Math.round(canvas.clientHeight * dpr));
}

/* ------------------------------------------------------------------ capture hooks */

interface Segment { readonly n: number; readonly input: RunInput }

function snapshot() {
  const r = run;
  return {
    screen: screen === "play" && r.phase === "paused" ? "pause" : screen, phase: r.phase, level: r.level.id, s: r.s, l: r.l, h: r.h, speed: r.v,
    vy: r.vy, thrust: r.thrust, heat: r.heat, grounded: r.grounded, nextGate: r.nextGate, checkpoint: r.checkpoint, time: r.time,
    score: r.score, cells: r.cells.size, crashes: r.crashes, roll: r.roll, cleanLandings: r.cleanLandings, airRolls: r.airRolls,
    drifting: r.drifting, boosting: r.boosting, spin: r.spin, flip: r.flip, airSpins: r.airSpins, airFlips: r.airFlips, combos: r.combos,
    lineupsCleared: r.lineupsCleared, vehiclesCleared: r.vehiclesCleared, overTops: r.overTops, trailerRides: r.trailerRides,
    nearMisses: r.nearMisses, shortcuts: r.shortcuts, nitro: r.nitro, theta: r.theta, wheel: r.wheel, slip: r.slip,
    traffic: r.traffic.map((t) => ({ piece: t.piece, s: t.s, l: t.l, halfLen: t.halfLen, halfWid: t.halfWid, hgt: t.hgt, moving: t.moving })),
    vehicles: runtime?.vehicleInstances ?? null,
    results: { ...career.results }, renderer: { frames }
  };
}

interface FrameStats { width: number; height: number; lumaMean: number; lumaStd: number; colorBuckets: number; hash: string; grid: number[] }

async function readFrame(): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  if (!app) throw new Error("roadster-hours-port: app not ready");
  if (!app.capture) throw new Error("roadster-hours-port: the app exposes no capture");
  const bitmap = await createImageBitmap((await app.capture({ type: "png-blob" })) as Blob);
  const c = document.createElement("canvas");
  c.width = bitmap.width;
  c.height = bitmap.height;
  const g = c.getContext("2d");
  if (!g) throw new Error("roadster-hours-port: no 2d context");
  g.drawImage(bitmap, 0, 0);
  const image = g.getImageData(0, 0, c.width, c.height);
  return { width: c.width, height: c.height, data: image.data };
}

/** Frame statistics from the sanctioned readback: luma spread, distinct colour buckets, a 16x9 luma grid and its FNV-1a hash. */
async function frameStats(): Promise<FrameStats> {
  const { width, height, data } = await readFrame();
  let sum = 0, sumSq = 0;
  const buckets = new Set<number>();
  const gridW = 16, gridH = 9;
  const grid = new Array<number>(gridW * gridH).fill(0);
  const counts = new Array<number>(gridW * gridH).fill(0);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i]!, gch = data[i + 1]!, b = data[i + 2]!;
      const luma = 0.2126 * r + 0.7152 * gch + 0.0722 * b;
      sum += luma; sumSq += luma * luma;
      buckets.add(((r >> 4) << 8) | ((gch >> 4) << 4) | (b >> 4));
      const cell = Math.min(gridH - 1, Math.floor((y / height) * gridH)) * gridW + Math.min(gridW - 1, Math.floor((x / width) * gridW));
      grid[cell]! += luma; counts[cell]! += 1;
    }
  }
  const n = width * height;
  const mean = sum / n;
  const cells = grid.map((v, i) => Math.round(v / Math.max(1, counts[i]!)));
  let hash = 0x811c9dc5;
  for (const v of cells) { hash ^= v & 0xff; hash = Math.imul(hash, 0x01000193) >>> 0; }
  return { width, height, lumaMean: mean, lumaStd: Math.sqrt(Math.max(0, sumSq / n - mean * mean)), colorBuckets: buckets.size, hash: hash.toString(16), grid: cells };
}

async function frameJpeg(width = 640, height = 360, quality = 0.6): Promise<string> {
  const { width: w, height: h, data } = await readFrame();
  const src = document.createElement("canvas");
  src.width = w; src.height = h;
  src.getContext("2d")!.putImageData(new ImageData(data as unknown as Uint8ClampedArray<ArrayBuffer>, w, h), 0, 0);
  const out = document.createElement("canvas");
  out.width = width; out.height = height;
  out.getContext("2d")!.drawImage(src, 0, 0, width, height);
  return out.toDataURL("image/jpeg", quality);
}

const hooks = {
  stats: frameStats,
  frame: frameJpeg,
  get ready() { return ready; },
  snapshot,
  state: () => run,
  begin,
  /** Advance the simulation by `n` fixed steps with an input (or the autopilot); no rendering. */
  stepSteps(n: number, stepInput?: RunInput): number {
    for (let i = 0; i < n && run.phase !== "complete"; i++) stepOnce(stepInput ?? (autopilotOn ? autopilot(run, DEFAULT_PARAMS) : runInput(run, input)));
    return simSteps;
  },
  /** Replay a recorded run-length script from the start of the route; resolves with the final snapshot. */
  replay(segments: readonly Segment[]): ReturnType<typeof snapshot> {
    begin();
    for (const seg of segments) for (let i = 0; i < seg.n && run.phase !== "complete"; i++) stepOnce(seg.input);
    return snapshot();
  },
  setAutopilot(on: boolean): void { autopilotOn = on; autoplay.enabled = on; },
  autoplay: () => autoplay.diag(),
  renderNow(): void { render(0, performance.now() / 1000); },
  batching: () => runtime?.batching() ?? null,
  probeBatchedDraws: () => runtime?.probeBatchedDraws() ?? null,
  diagnostics: () => app?.diagnostics() ?? null,
  appInfo: () => app?.info ?? null,
  /** Texture upgrade status per node: textures upload one material at a time after mount, so an early frame shows white models until these read `textured`. */
  textures: () => summarizeTextureUpgrade(app?.diagnostics()),
  /** RH47-01: true once every textured material has uploaded (`textured === total`, 58 on Sunbreak with the generated models); judged shots wait for it. */
  texturesReady: () => texturesSettled(summarizeTextureUpgrade(app?.diagnostics()), readyAt > 0 ? performance.now() - readyAt : 0),
  lookMode: () => lookMode,
  /**
   * GU47 QA crops for the steady-state capture (E-I crop contract, normalised to the canvas): the chase camera keeps the
   * car low-centre, the road below it, the sky on top and the sea on the left of every route (Halo: the city carpet).
   */
  crops: () => [
    { name: "car", x: 0.4, y: 0.55, w: 0.2, h: 0.25 },
    { name: "road", x: 0.3, y: 0.75, w: 0.4, h: 0.25 },
    { name: "sky", x: 0, y: 0, w: 1, h: 0.3 },
    { name: "sea", x: 0, y: 0.4, w: 0.3, h: 0.3 }
  ],
  /** RH47-13: registered presets and bursts fired on this route. */
  fx: () => runtime?.fx() ?? null,
  /** Cues played on recent frames (QA: proves the finish fanfare and the event cues fire). */
  cues: () => cueLog.map((c) => ({ ...c, sounds: [...c.sounds] })),
  /** ElevenLabs samples decoded / failed and the current music bed (null before the first gesture) */
  audioSamples: () => sound.samplesStatus(),
  /** Switch to the next route in place (no reload). */
  nextRoute,
  setReducedMotion,
  routeHealth: () => (app ? createAuraRouteHealthSnapshot(app, { parityIds: ["SG-01", "SG-02", "SH-02", "SG-03", "SG-05"] }) : null)
};
declare global { interface Window { __AURA_ROADSTER_HOURS__?: typeof hooks; __AURA_ROADSTER_HOURS_ERROR__?: string; skybreak?: { snapshot: typeof snapshot } } }
const qa = installQaHooks("roadster-hours", {
  ready: () => ready,
  state: () => run,
  app: () => app,
  extras: hooks
});
window.skybreak = { snapshot };

/* ------------------------------------------------------------------ boot */

/**
 * Programs and the generated-model textures settle before the first shown frame: `warmPrograms` precompiles, steps until the
 * draw count is stable and waits for pending texture uploads, each wait bounded so a slow device shows the route within about
 * 8 s (software GL can take minutes per texture; those frames then show the untextured fallback until the upload lands).
 */
async function settle(): Promise<void> {
  readyAt = 0;
  if (!app || !runtime) return;
  if ((world?.texturedNodes ?? 0) > 0) $("loading-status").textContent = "Loading models";
  await warmOpening(app, runtime, createRun(levelIndex, career), canvas.clientWidth / Math.max(1, canvas.clientHeight), lifetime.signal);
  if (lifetime.signal.aborted) return;
  await warmPrograms(app, { maxFrames: 4, stableFrames: 2, waitForEnvironment: true, environmentTimeoutMs: 1200, waitForTextures: true, textureTimeoutMs: 2200 });
}

async function boot(): Promise<void> {
  for (const [k, v] of Object.entries(HUD_THEMES.motorsport)) {
    document.documentElement.style.setProperty(k, v);
  }
  sizeCanvas();
  world = buildWorld(levelIndex);
  buildMenu();
  const defaultLab = labAppOptions(readLabFlags(), { backend: "auto", createWorker: labRenderWorker });
  const injectedLab = (window as unknown as { __A3D_LAB_APP_OPTIONS__?: Record<string, unknown> }).__A3D_LAB_APP_OPTIONS__ ?? {};
  const cinemaWarmLut = lookMode === "gu47" ? createGradingLut("cinema-warm") : null;
  const baseOutput = lookMode === "gu47" && cinemaWarmLut
    ? { toneMapping: "agx" as const, exposure: 1.04, dither: true, ...({ lut: { ...cinemaWarmLut, intensity: 0.28 } } as Record<string, unknown>), ...defaultLab.output }
    : { ...output.output, ...defaultLab.output };
  app = createAuraApp(canvas, {
    autoStart: false, resize: false, pixelRatio: effectivePixelRatio(),
    quality: "auto",
    ...(defaultLab.renderer ? { renderer: defaultLab.renderer } : {}),
    ...(defaultLab.worker ? { worker: defaultLab.worker } : {}),
    output: baseOutput,
    scene: world.scene,
    // Lab flags (?backend=, ?gamut=): published by the showcase wrapper when present; merged over standalone defaults.
    ...injectedLab,
    ...(injectedLab.output ? { output: { ...baseOutput, ...(injectedLab.output as Record<string, unknown>) } } : {})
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
    input.clear();
    touchBinding?.dispose();
    sound.dispose();
    feelSfx.setMuted(true);
    qa.uninstall();
    if (window.skybreak?.snapshot === snapshot) delete window.skybreak;
    canvas.dispatchEvent(new Event("roadster-disposed"));
  });
  await app.ready();
  if (lifetime.signal.aborted) return;
  runtime = world.bind(app);
  runtime.setReducedMotion(reducedMotion);
  applyRoutePost();
  await settle();
  if (lifetime.signal.aborted) return;
  ready = true;
  readyAt = performance.now();
  $("loading").classList.add("hidden");
  $<HTMLButtonElement>("start").disabled = false;
  const startNow = config.autostart || startQueued;
  if (!startNow && !config.manual) runtime.startIntro();
  render(0, 0);
  panels();
  if (startNow) begin();
}

$("start").addEventListener("click", begin, { signal: lifetime.signal });
for (const id of ["again", "restart"]) $(id).addEventListener("click", begin, { signal: lifetime.signal });
$("resume").addEventListener("click", togglePause, { signal: lifetime.signal });
$("pause-button").addEventListener("click", togglePause, { signal: lifetime.signal });
$("mute").addEventListener("click", toggleMute, { signal: lifetime.signal });
$("motion").addEventListener("click", () => setReducedMotion(!reducedMotion), { signal: lifetime.signal });
$("controls-open").addEventListener("click", () => { $("controls").classList.remove("hidden"); renderControls(); }, { signal: lifetime.signal });
$("controls-close").addEventListener("click", () => { remapping = null; $("controls").classList.add("hidden"); renderControls(); }, { signal: lifetime.signal });
$("controls-reset").addEventListener("click", () => { input.bindings = loadBindings(null); saveBindings(input.bindings, storage); remapping = null; renderControls(); }, { signal: lifetime.signal });
$("next").addEventListener("click", () => { void nextRoute(); }, { signal: lifetime.signal });
canvas.addEventListener("pointerdown", () => { void sound.unlock(); }, { signal: lifetime.signal });
document.addEventListener("pointerdown", () => runtime?.skipIntro(), { signal: lifetime.signal, passive: true });
addEventListener("resize", sizeCanvas, { signal: lifetime.signal });
setReducedMotion(reducedMotion);
if (touch) bindTouch();
loop.start();

boot().catch((error: unknown) => {
  if (lifetime.signal.aborted) return;
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  qa.reportError(message);
  $("loading-status").textContent = `The route could not load: ${message.slice(0, 300)}`;
  console.error(error);
});
