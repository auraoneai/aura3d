/**
 * Serpentine Sky Run showcase entry (`apps/showcase-serpentine-sky-run-port`):
 * boots the shared simulation & world from `examples/saiyan-snake-way-port/`
 * and mounts the Aura3D 6.4.2 Living Canyon layer (`world.flock`, `world.leaves`, `effects.shockwave`).
 */
import "../../showcase-port-shared/diag";
import "../../showcase-port-shared/worker-lab";
import "../../showcase-port-shared/hud-tokens.css";
import "../../../examples/saiyan-snake-way-port/hud.css";
import { createAuraApp, createAuraRouteHealthSnapshot, createFixedStepLoop, installQaHooks, type AuraApp } from "@aura3d/engine";
import { HUD_THEMES, createAutoplayHarness, warmPrograms } from "@aura3d/engine/game";
import {
  RUNGS, STEP, ROAD_LENGTH, KM_TOTAL, STAGES, createRun, expandScript, qaSnapshot, stepRun, type InputSegment, type RunInput, type RunState
} from "../../../examples/saiyan-snake-way-port/sim";
import { DROWSE_ALERT, daysStatusLabel, drowseCue, finalScore, gapAhead, gustCue, onboardingPrompt } from "../../../examples/saiyan-snake-way-port/hud";
import { createRunInput } from "../../../examples/saiyan-snake-way-port/input";
import { autoplayRequested, createAutoplay } from "../../../examples/saiyan-snake-way-port/autoplay";
import { createLoadingProgress } from "../../../examples/shared/loading-progress";
import { labAppOptions, labRenderWorker, readLabFlags } from "../../../examples/shared/lab-flags";
import { createRenderGuard } from "../../../examples/saiyan-snake-way-port/renderGuard";
import { createSerpentPresenter } from "../../../examples/saiyan-snake-way-port/presentation";
import { createSfx } from "../../../examples/saiyan-snake-way-port/sfx";
import { hexCss, runnerIndexForLook, runnerStylesForLook } from "../../../examples/saiyan-snake-way-port/styles";
import { buildWorld, loadRunner, stepSerpentFrame, type WorldRuntime } from "../../../examples/saiyan-snake-way-port/world";
import { STAGE_LOOK, lookParams } from "../../../examples/saiyan-snake-way-port/art/colorScript";
import { serpentCrops } from "../../../examples/saiyan-snake-way-port/art/crops";
import { createSerpentLivingCanyon, type SerpentLivingCanyon } from "./livingCanyon";

export const QA_HOOK_NAME = "serpentine-sky-run";

const params = new URLSearchParams(location.search);
const config = { autostart: params.get("autostart") === "1" || autoplayRequested(location.search), manual: params.get("manual") === "1" };
const autoplay = createAutoplay();
const AUTOPLAY_RESULTS_SECONDS = 3;
const autoplayHarness = createAutoplayHarness<RunInput>({
  bot: { step: () => autoplay.next(state) },
  isFinished: () => resultsShown && !config.manual,
  restartDelay: AUTOPLAY_RESULTS_SECONDS,
  onRestart: () => startRun(false),
  enabled: autoplayRequested(location.search)
});
const look = lookParams(location.search);
const runnerStyles = runnerStylesForLook(look.mode);
for (const [k, v] of Object.entries(HUD_THEMES["sky-expedition"])) document.documentElement.style.setProperty(k, v);
if (look.mode === "script") document.documentElement.classList.add("serpent-hud");

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`serpentine-sky-run: #${id} is missing`);
  return el as T;
};
const canvas = $<HTMLCanvasElement>("world");
const sfx = createSfx();

let state: RunState = createRun();
const lifetime = new AbortController();
const { signal } = lifetime;
let app: AuraApp | undefined;
let runtime: WorldRuntime | undefined;
let livingCanyon: SerpentLivingCanyon | undefined;
let ready = false;
let started = config.autostart;
let paused = false;
let renderTime = 0;
const presenter = createSerpentPresenter(() => state);
let last = 0;
let rafId = 0;
let steps = 0;
const guard = createRenderGuard();
let outroT = 0;
let counting = 0;
let resultsShown = false;
let barsShown = 0;
let runnerIndex = 0;

/* ------------------------------------------------------------------ best score */

const BEST_KEY = "serpentine-sky-run.best";
const BEST_S_KEY = "serpentine-sky-run.best-distance";
const MUTE_KEY = "serpentine-sky-run.muted";
const SEEN_KEY = "serpentine-sky-run.onboarding";
function loadBest(): number {
  try { return Number(localStorage.getItem(BEST_KEY)) || 0; } catch { return 0; }
}
function saveBest(value: number): void {
  try { localStorage.setItem(BEST_KEY, String(Math.round(value))); } catch { /* storage unavailable */ }
}
let best = loadBest();
const loadNumber = (key: string): number => { try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; } };
const saveValue = (key: string, value: string): void => { try { localStorage.setItem(key, value); } catch { /* storage unavailable */ } };
let bestS = loadNumber(BEST_S_KEY);
const seenPrompts = new Set<string>((() => { try { return (localStorage.getItem(SEEN_KEY) ?? "").split(",").filter(Boolean); } catch { return []; } })());
const touchDevice = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
const reducedMotion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

/* ------------------------------------------------------------------ runner select */

const RUNNER_KEY = "serpentine-sky-run.runner";
function loadRunnerIndex(): number {
  try {
    return runnerIndexForLook(look.mode, localStorage.getItem(RUNNER_KEY));
  } catch { return runnerIndexForLook(look.mode, null); }
}
function selectRunner(index: number, persist = true): void {
  runnerIndex = (index + runnerStyles.length) % runnerStyles.length;
  if (persist) { try { localStorage.setItem(RUNNER_KEY, String(runnerIndex)); } catch { /* storage unavailable */ } }
  const style = runnerStyles[runnerIndex]!;
  runtime?.setRunnerStyle(style);
  $("badge").style.background = `radial-gradient(circle at 35% 30%, ${hexCss(style.skin)}, ${hexCss(style.gi)} 70%)`;
  document.querySelectorAll<HTMLElement>("#runners .runner").forEach((el, i) => el.classList.toggle("selected", i === runnerIndex));
}
function buildRunnerCards(): void {
  const host = $("runners");
  runnerStyles.forEach((style, i) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "runner ghost";
    const swatch = document.createElement("span");
    swatch.className = "swatch";
    for (const hex of [style.gi, style.belt, style.aura]) {
      const dot = document.createElement("i");
      dot.style.background = hexCss(hex);
      swatch.append(dot);
    }
    const name = document.createElement("span");
    name.className = "rname";
    name.textContent = style.name;
    const tag = document.createElement("span");
    tag.className = "rtag meta";
    tag.textContent = style.tagline;
    card.append(swatch, name, tag);
    card.addEventListener("click", () => selectRunner(i), { signal });
    host.append(card);
  });
  runnerIndex = loadRunnerIndex();
  selectRunner(runnerIndex, false);
}

/* ------------------------------------------------------------------ input */

const input = createRunInput({ flying: () => state.puff > 0, blocked: () => counting > 0 });
const GAME_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space", "KeyA", "KeyD", "KeyW", "KeyS", "ShiftLeft", "ShiftRight", "KeyE", "KeyP", "Escape", "KeyM", "KeyR", "Enter", "KeyO"]);
addEventListener("keydown", (e) => {
  if (!GAME_KEYS.has(e.code)) return;
  e.preventDefault();
  sfx.unlock();
  if (e.code === "KeyM") { toggleMute(); return; }
  if (e.code === "KeyO") { const on = autoplayHarness.toggle(); autoplay.reset(); input.clear(); if (on && !started) startRun(false); return; }
  if (e.code === "Escape" || e.code === "KeyP") { if (started && !resultsShown && counting <= 0) paused = !paused; return; }
  if (!started && (e.code === "ArrowLeft" || e.code === "KeyA")) { selectRunner(runnerIndex - 1); return; }
  if (!started && (e.code === "ArrowRight" || e.code === "KeyD")) { selectRunner(runnerIndex + 1); return; }
  if (!started && (e.code === "Space" || e.code === "Enter")) { startRun(true); return; }
  if (resultsShown) { if (e.code === "KeyR" || e.code === "Enter" || e.code === "Space") startRun(true); return; }
  input.keyDown(e.code);
}, { signal });
addEventListener("keyup", (e) => { input.keyUp(e.code); }, { signal });
addEventListener("blur", () => input.clear(), { signal });
document.addEventListener("visibilitychange", () => {
  input.clear();
  if (isDocHidden()) {
    stopTick();
    if (started && !resultsShown && counting <= 0) paused = true;
    updateHud();
    return;
  }
  last = 0;
  loop.resetAccumulator();
  scheduleTick();
}, { signal });
addEventListener("pagehide", () => {
  input.clear();
  stopTick();
}, { signal });
addEventListener("pageshow", () => {
  last = 0;
  loop.resetAccumulator();
  scheduleTick();
}, { signal });

canvas.addEventListener("pointerdown", (e) => {
  sfx.unlock();
  if (e.pointerType === "mouse") return;
  input.pointerDown(e.pointerId, e.clientX, e.clientY, canvas.clientWidth);
}, { signal });
canvas.addEventListener("pointermove", (e) => { if (e.pointerType !== "mouse") input.pointerMove(e.pointerId, e.clientX, e.clientY, canvas.clientWidth); }, { signal });
canvas.addEventListener("pointercancel", (e) => input.pointerCancel(e.pointerId), { signal });
canvas.addEventListener("pointerup", (e) => {
  if (e.pointerType === "mouse") return;
  if (!started || counting > 0) { input.pointerCancel(e.pointerId); return; }
  if (resultsShown) { input.pointerCancel(e.pointerId); startRun(true); return; }
  input.pointerUp(e.pointerId, e.clientX, e.clientY);
}, { signal });
for (const [id, key] of [["t-surge", "ShiftLeft"], ["t-fly", "KeyE"], ["t-slide", "KeyS"]] as const) {
  $(id).addEventListener("pointerdown", (e) => { e.preventDefault(); sfx.unlock(); if (started && !resultsShown && counting <= 0) input.tap(key); }, { signal });
}

function takeInput(): RunInput {
  const human = input.take();
  return autoplayHarness.enabled ? (autoplayHarness.step(STEP) ?? {}) : human;
}

/* ------------------------------------------------------------------ mute */

let muted = false;
function toggleMute(): void {
  muted = sfx.toggleMute();
  saveValue(MUTE_KEY, muted ? "1" : "0");
  const btn = $("mute-btn");
  btn.setAttribute("aria-pressed", String(muted));
  btn.setAttribute("aria-label", muted ? "Unmute sound" : "Mute sound");
  btn.textContent = muted ? "SOUND OFF" : "SOUND ON";
}

/* ------------------------------------------------------------------ HUD */

const cache = new Map<string, string>();
function setText(id: string, text: string): void {
  if (cache.get(id) === text) return;
  cache.set(id, text);
  $(id).textContent = text;
}
function setHidden(id: string, hidden: boolean): void { $(id).classList.toggle("hidden", hidden); }

const fmt = (n: number): string => Math.round(n).toLocaleString("en-US");
const distanceKm = (): number => Math.max(0, (state.s / ROAD_LENGTH) * KM_TOTAL);

const RESULT_DELAY: Readonly<Record<string, number>> = { fall: 2.6, leap: 3.6, over: 1.1 };

function phaseLabel(): string {
  switch (state.phase) {
    case "run": return state.atEnd ? "END OF THE ROAD" : "OUTBOUND";
    case "fall": return "FALLING";
    case "leap": return "THE LEAP";
    case "over": return "RUN OVER";
    default: return String(state.phase).toUpperCase();
  }
}

function showResults(): void {
  resultsShown = true;
  const final = finalScore(state);
  const score = final.total;
  if (state.s > bestS) { bestS = state.s; saveValue(BEST_S_KEY, String(Math.round(bestS))); }
  const isBest = score > best;
  if (isBest) { best = score; saveBest(best); }
  const reached = state.phase === "leap";
  setText("results-title", reached ? "YOU REACHED THE TAIL" : state.phase === "fall" ? "YOU FELL" : "RUN OVER");
  setText("results-sub", reached
    ? "One million kilometres of road behind you, and a jump at the end of it."
    : (state.phase === "fall" ? state.fallWhy || "OFF THE ROAD" : state.ended || "TOO LATE") + (isBest ? "  ·  new best score" : ""));
  setText("r-km", fmt(distanceKm()));
  setText("r-score", fmt(score));
  setText("r-days", fmt(final.daysLeft));
  setText("r-bonus", final.daysBonus > 0 ? `+${fmt(final.daysBonus)}` : "0");
  setText("r-bonus-note", reached ? `${fmt(final.daysLeft)} days left pay ${fmt(final.daysBonus)} points` : "Days left only pay out at the tail");
  setText("r-best", fmt(best));
  setText("best-title", fmt(best));
  if (reached) sfx.fanfare();
}

function updateHud(): void {
  const rung = RUNGS[state.auraRung] as { mult: number };
  setText("km", fmt(distanceKm()));
  const progressPct = Math.round(Math.max(0, Math.min(1, state.s / ROAD_LENGTH)) * 100);
  ($("km-fill") as HTMLElement).style.width = `${progressPct}%`;
  const pipsHost = document.getElementById("stage-pips");
  if (pipsHost) {
    if (pipsHost.childElementCount === 0) {
      for (const stage of STAGES) {
        const pip = document.createElement("span");
        pip.className = "stage-pip";
        pip.style.left = `${(stage.from / ROAD_LENGTH) * 100}%`;
        pip.setAttribute("data-from", String(stage.from));
        pipsHost.appendChild(pip);
      }
    }
    const stageIdx = STAGES.reduce((acc, st, i) => (state.s >= st.from ? i : acc), 0);
    if (cache.get("stage-pips") !== String(stageIdx)) {
      cache.set("stage-pips", String(stageIdx));
      Array.from(pipsHost.children).forEach((el, i) => {
        el.classList.toggle("done", i < stageIdx);
        el.classList.toggle("active", i === stageIdx);
      });
    }
  }
  setText("ki-num", String(Math.round(Math.max(0, Math.min(1, state.ki / state.kiMax)) * 100)));
  setText("strain-num", String(Math.round(state.strain * 100)));
  setText("days", fmt(state.days));
  $("days-card").setAttribute("aria-label", daysStatusLabel(state.days, started && !resultsShown && state.phase === "run"));
  setText("score", fmt(state.score));
  setText("mult", `×${rung.mult}`);
  $("surge-chip").classList.toggle("hot", state.auraRung > 0);
  ($("ki-bar") as HTMLElement).style.width = `${Math.round(Math.max(0, Math.min(1, state.ki / state.kiMax)) * 100)}%`;
  ($("strain-bar") as HTMLElement).style.width = `${Math.round(state.strain * 100)}%`;
  setText("banner", state.bannerT > 0 ? state.banner : "");
  setText("sub", state.bannerT > 0 ? state.bannerSub : "");
  const bannerFade = state.bannerT <= 0 ? 0 : Math.min(1, Math.max(0, (state.bannerT - 0.85) / 0.4));
  $("banner").style.opacity = bannerFade.toFixed(2);
  $("sub").style.opacity = bannerFade.toFixed(2);
  const drowse = drowseCue(state);
  const gust = gustCue(state);
  const gap = started && counting <= 0 ? gapAhead(state) : null;
  const prompt = started && counting <= 0 && !resultsShown && !config.manual ? onboardingPrompt(state, seenPrompts, gap, touchDevice) : null;
  if (prompt && !activePrompt) { activePrompt = prompt.id; promptText = prompt.text; promptT = 2.4; }
  setText("toast", state.toastT > 0 ? state.toast : drowse.warn ? DROWSE_ALERT : "");
  ($("drowsefx") as HTMLElement).style.opacity = started ? String(drowse.fade) : "0";
  ($("drowse-bar") as HTMLElement).style.width = `${Math.round(drowse.meter * 100)}%`;
  setHidden("drowse-row", !(started && drowse.meter > 0));
  setHidden("gust", !gust);
  if (gust) setText("gust", gust.dir < 0 ? "\u2190 GUST" : "GUST \u2192");
  setHidden("gap-warn", gap === null);
  setText("prompt", activePrompt ? promptText : "");
  setText("charges", `${state.vitalseed > 0 ? `VITAL SEED \u00d7${state.vitalseed}` : ""}${state.vitalseed > 0 && state.poleCharges > 0 ? " \u00b7 " : ""}${state.poleCharges > 0 ? `STAFF \u00d7${state.poleCharges}` : ""}`);
  const bestMark = $("best-mark");
  bestMark.style.left = `${Math.round(Math.max(0, Math.min(1, bestS / ROAD_LENGTH)) * 1000) / 10}%`;
  bestMark.classList.toggle("hidden", bestS <= 0);
  setText("phase", phaseLabel());
  setHidden("title", started);
  setHidden("hud", !started || resultsShown);
  setHidden("paused", !paused);
  setHidden("results", !resultsShown);
  setHidden("count", counting <= 0);
  if (counting > 0) setText("count", counting > 2.6 ? "3" : counting > 1.6 ? "2" : counting > 0.6 ? "1" : "GO");
  const fast = Math.max(0, Math.min(reducedMotion?.matches ? 0.18 : 0.42, (state.speed - 48) / 95 + (state.auraRung > 0 ? 0.12 : 0)));
  $("speedfx").style.opacity = started && state.phase === "run" ? String(fast.toFixed(2)) : "0";
  $("fallfx").style.opacity = state.phase === "fall" ? String(Math.min(1, outroT / 1.2).toFixed(2)) : "0";
}

/* ------------------------------------------------------------------ sound & shockwave cues */

let prev = { grounded: true, vy: 0, stumble: 0, rung: 0, puff: 0, pulse: 0, phase: "run", surge: "off" };
function cues(): void {
  if (!started || counting > 0) {
    prev = { grounded: state.grounded, vy: state.vy, stumble: state.stumble, rung: state.auraRung, puff: state.puff, pulse: state.kiPulse, phase: state.phase, surge: state.surge };
    return;
  }
  if (state.kiPulse > prev.pulse + 0.3) sfx.pickup(state.kiChain);
  if (prev.grounded && !state.grounded && state.vy > 0 && state.phase === "run") sfx.jump();
  if (!prev.grounded && state.grounded && state.phase === "run") sfx.land();
  if (state.stumble > prev.stumble + 0.3) sfx.hit();
  const boosted = state.auraRung > prev.rung || (state.surge !== "off" && prev.surge === "off");
  const launchedFlight = state.puff > 0 && prev.puff <= 0;
  if (state.auraRung > prev.rung) sfx.surge(state.auraRung);
  if (launchedFlight) sfx.whoosh();
  if ((boosted || launchedFlight) && livingCanyon && !reducedMotion?.matches) {
    livingCanyon.triggerShockwave(livingCanyon.runnerWorldPos(state));
  }
  if (state.phase !== prev.phase) { if (state.phase === "fall") sfx.fall(); else if (state.phase === "leap") sfx.whoosh(); else if (state.phase === "over") sfx.hit(); }
  prev = { grounded: state.grounded, vy: state.vy, stumble: state.stumble, rung: state.auraRung, puff: state.puff, pulse: state.kiPulse, phase: state.phase, surge: state.surge };
}

/* ------------------------------------------------------------------ loop */

let activePrompt: string | null = null;
let promptT = 0;
let promptText = "";

function agePrompt(dt: number): void {
  if (!activePrompt || promptT <= 0) return;
  promptT -= dt;
  if (promptT <= 0) {
    seenPrompts.add(activePrompt);
    saveValue(SEEN_KEY, [...seenPrompts].join(","));
    activePrompt = null;
  }
}

function render(dt: number, blend = false): void {
  if (!app || !runtime || guard.failed) return;
  try {
    const alpha = blend ? Math.min(1, loop.accumulator / STEP) : 1;
    const sampled = blend && alpha < 1 ? presenter.present({ alpha }, true) : undefined;
    runtime.setTitle?.(!started);
    runtime.update(state, dt, renderTime + (alpha < 1 ? loop.accumulator : 0), canvas.clientWidth / Math.max(1, canvas.clientHeight), outroT, sampled);
    livingCanyon?.step(dt, state, Boolean(reducedMotion?.matches), canvas.clientWidth / Math.max(1, canvas.clientHeight));
    const bars = Math.round((runtime.shot?.bars ?? 0) * 100) / 100;
    if (bars !== barsShown) { document.getElementById("cinebars")?.style.setProperty("--bars", String(bars)); barsShown = bars; }
    stepSerpentFrame(app, dt);
    guard.ok();
  } catch (error) {
    if (guard.fail(error) === "fatal") reportError(error);
    else if (guard.total === 1 || guard.consecutive === 1) console.warn("serpentine-sky-run: frame skipped after a render error", error);
  }
}

function advance(inStep: RunInput): void {
  stepRun(state, inStep, STEP);
  presenter.afterStep();
  steps++;
  renderTime += STEP;
}

const stepping = (): boolean => counting <= 0 && started && !paused && !config.manual && !resultsShown;

const loop = createFixedStepLoop({
  stepSeconds: STEP,
  maxFrameSeconds: 0.1,
  minFrameSeconds: 0,
  maxCatchUpSteps: 8,
  isActive: () => ready && stepping(),
  step() {
    advance(takeInput());
  }
});

const isDocHidden = (): boolean => document.visibilityState === "hidden" || document.hidden === true;

function stopTick(): void {
  if (rafId !== 0) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

function scheduleTick(): void {
  if (!signal.aborted && rafId === 0 && !isDocHidden()) {
    rafId = requestAnimationFrame(tick);
  }
}

function tick(now: number): void {
  rafId = 0;
  if (signal.aborted || isDocHidden()) return;
  scheduleTick();
  const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
  last = now;
  loop.tick(now);
  if (!ready) return;
  if (counting > 0 && !paused) {
    counting = Math.max(0, counting - dt);
    renderTime += dt;
  } else if (!stepping() && !paused) renderTime += dt;
  if (started && !paused && counting <= 0 && state.phase !== "run" && !config.manual) outroT += dt;
  if (started && !resultsShown && state.phase !== "run" && outroT > (RESULT_DELAY[state.phase] ?? 1.5)) { showResults(); autoplayHarness.reset(); }
  if (!config.manual) autoplayHarness.tick(dt);
  cues();
  if (stepping()) agePrompt(dt);
  render(dt, stepping());
  updateHud();
}

function begin(): void {
  state = createRun();
  presenter.reset();
  steps = 0;
  loop.resetAccumulator();
  started = true;
  paused = false;
  counting = 0;
  outroT = 0;
  resultsShown = false;
  autoplay.reset();
  autoplayHarness.reset();
  livingCanyon?.reset();
  runtime?.resetCamera();
}

function startRun(withCountdown: boolean): void {
  begin();
  input.clear();
  if (withCountdown) counting = 3.6;
}

function reportError(error: unknown): void {
  if (signal.aborted) return;
  const base = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const code = (error as { code?: unknown })?.code;
  const details = (error as { details?: unknown })?.details;
  const message = `${base}${typeof code === "string" ? ` [${code}]` : ""}${details ? ` ${JSON.stringify(details).slice(0, 6000)}` : ""}`;
  qa.reportError(message);
  $("loading-status").textContent = `The road could not load: ${message.slice(0, 300)}`;
  $("loading").classList.remove("hidden");
  console.error(error);
}

/* ------------------------------------------------------------------ capture hooks */

const qa = installQaHooks(QA_HOOK_NAME, {
  ready: () => ready,
  state: () => qaSnapshot(state, steps),
  app: () => app,
  routeHealth: () => (app ? createAuraRouteHealthSnapshot(app, { parityIds: ["SH-02", "SG-05", "SG-06", "SG-07", "SC-01", "SR-02"] }) : null),
  nodeCount: () => runtime?.nodeCount ?? 0,
  extras: {
    get ready() { return ready; },
    raw: () => JSON.parse(JSON.stringify(state)) as RunState,
    reset: () => { begin(); render(0); return qaSnapshot(state, steps); },
    stepFrames: (n: number, inStep: RunInput = {}) => {
      for (let i = 0; i < n && state.phase === "run" && !state.atEnd; i++) advance(inStep);
      render(0);
      return qaSnapshot(state, steps);
    },
    runSegments: (segments: readonly InputSegment[], maxSteps: number = Number.POSITIVE_INFINITY) => {
      begin();
      for (const inStep of expandScript(segments)) {
        if (steps >= maxSteps) break;
        advance(inStep);
        if (state.phase !== "run" || state.atEnd) break;
      }
      render(0);
      return { steps, final: qaSnapshot(state, steps) };
    },
    start: () => { begin(); render(0); return qaSnapshot(state, steps); },
    setState: (patch: Partial<RunState>) => { Object.assign(state, patch); render(0); return qaSnapshot(state, steps); },
    outro: (seconds: number) => { outroT = seconds; render(0); return qaSnapshot(state, steps); },
    meta: () => ({
      steps, renderTime, entityNodes: runtime?.entityNodes ?? 0, nodeCount: runtime?.nodeCount ?? 0, visibilityWrites: runtime?.visibilityWrites ?? 0,
      renderErrors: guard.total, renderFailed: guard.failed, lastRenderError: guard.lastError,
      look: runtime?.look ?? null, vfxFired: runtime?.vfxFired ?? 0
    }),
    crops: () => serpentCrops(canvas.clientWidth / Math.max(1, canvas.clientHeight)),
    input: () => ({ held: [...input.held], taps: [...input.taps] }),
    capture: async () => {
      if (!app?.capture) throw new Error("not ready");
      const blob = (await app.capture({ type: "png-blob" })) as Blob;
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    },
  }
});

function sizeCanvas(): void {
  const dpr = config.manual ? 1 : Math.min(window.devicePixelRatio || 1, touchDevice ? 1.35 : 1.5);
  canvas.width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
  canvas.height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
}

let warmResult: Awaited<ReturnType<typeof warmPrograms>> | null = null;
const warmHost = window as unknown as { __IDOL_WARM__?: () => typeof warmResult };
const readWarm = () => warmResult;
warmHost.__IDOL_WARM__ = readWarm;

async function boot(): Promise<void> {
  sizeCanvas();
  const loadingStatus = $("loading-status");
  const loadingLabel = loadingStatus.textContent ?? "";
  const loading = createLoadingProgress({ ...(document.getElementById("loading-bar") ? { element: $("loading-bar") } : {}), onProgress: (fraction) => { loadingStatus.textContent = fraction >= 1 ? loadingLabel : `${loadingLabel} ${Math.round(fraction * 100)}%`; } });
  const runner = await loading.track(loadRunner(canvas, look.mode, runnerStyles[runnerIndex]?.id), 3);
  const world = buildWorld({ canvas, runner, look });
  livingCanyon = createSerpentLivingCanyon();
  for (const node of livingCanyon.nodes) world.scene.add(node);

  const lab = labAppOptions(readLabFlags(), { backend: "auto", createWorker: labRenderWorker });
  app = createAuraApp(canvas, {
    autoStart: false,
    resize: false,
    pixelRatio: 1,
    renderer: { quality: "auto", ...lab.renderer },
    output: { ...(look.mode === "original" ? { toneMapping: "none" as const, dither: false } : { toneMapping: "agx" as const, exposure: STAGE_LOOK[look.pinnedStage ?? 0]!.exposure, dither: true }), ...lab.output },
    ...(lab.worker ? { worker: lab.worker } : {}),
    scene: world.scene
  });
  app.onRenderTermination?.(event => {
    if (event.state !== "disposed") return;
    lifetime.abort();
    ready = false;
    runtime = undefined;
    livingCanyon?.unbind();
    livingCanyon = undefined;
    app = undefined;
    qa.uninstall();
    stopTick();
    input.clear();
    if (warmHost.__IDOL_WARM__ === readWarm) delete warmHost.__IDOL_WARM__;
    sfx.dispose();
  });
  await loading.track(app.ready(), 1);
  if (signal.aborted) return;
  runtime = world.bind(app);
  livingCanyon.bind(app);
  runtime.setReducedMotion(Boolean(reducedMotion?.matches));
  reducedMotion?.addEventListener?.("change", (e) => runtime?.setReducedMotion(e.matches), { signal });
  selectRunner(runnerIndex, false);
  if (new URLSearchParams(location.search).get("manual") !== "1") {
    $("loading-status").textContent = "Lacquering the road…";
    warmResult = await warmPrograms(app, { environmentTimeoutMs: 20_000, textureTimeoutMs: 30_000, maxFrames: 24 });
    if (signal.aborted) return;
    await runtime.warmPools(signal);
    if (signal.aborted) return;
  }
  ready = true;
  loading.done();
  $("loading").classList.add("hidden");
  setText("best-title", fmt(best));
  render(0);
  updateHud();
  if (config.autostart) begin();
}

buildRunnerCards();
canvas.addEventListener("webglcontextlost", () => { guard.contextLost(); reportError(new Error("WebGL context lost")); }, { signal });
$("mute-btn").addEventListener("click", () => { sfx.unlock(); toggleMute(); }, { signal });
if (loadNumber(MUTE_KEY) === 1) toggleMute();
$("pause-btn").addEventListener("click", () => { if (started && !resultsShown && counting <= 0) paused = !paused; }, { signal });
$("start").addEventListener("click", () => { sfx.unlock(); startRun(true); }, { signal });
$("again").addEventListener("click", () => startRun(true), { signal });
$("resume").addEventListener("click", () => { paused = false; }, { signal });
$("restart").addEventListener("click", () => startRun(true), { signal });
addEventListener("resize", sizeCanvas, { signal });
scheduleTick();
boot().catch(reportError);
