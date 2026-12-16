/**
 * The Bellkeeper's Walk on Aura3D: boot, fixed-step loop, input, HUD and capture hooks.
 * The simulation lives in `sim.ts` (pure); `world.ts` draws it through the public engine surface.
 *
 * Query parameters (GU47 adds `look=original` for the 4.6 look and `found=0..3|epilogue` to pin the daylight key): `manual=1` (the sim only advances through `__AURA_WIND__.stepFrames`; no title
 * card, no sound), `start=1` (skip the title card), `quality=low`, `autoplay=1` (alias `autopilot=1`: the computer walks to the letters and
 * the bell, shows the result, plays the voyage and starts again, forever; key O toggles it). The hooks mirror the capture harness: `applyInput(keys, act)` then
 * `stepFrames(n)`, or `runScript(segments)` to replay a recorded key script; `realtime(seconds)` advances the game clock
 * (captions, the bell-to-epilogue wait, the voyage) without drawing a frame per tick.
 *
 * Two clocks: the sim runs on fixed steps; captions, the epilogue wait and the voyage run on the game clock, which only
 * moves while the walk runs (not on the title card, not while paused, not in a hidden tab).
 */
import "../../apps/showcase-port-shared/hud-tokens.css";
import { createAuraApp, createAuraRouteHealthSnapshot, createFixedStepLoop, installQaHooks, looks, type AuraApp } from "@aura3d/engine";
import { readAutoplayFlag, warmPrograms } from "@aura3d/engine/game";
import { CAMERA_FOLLOW, CAMERA_OFFSET, LETTERS, VIRTUAL_STEP_MS, createState, expandScript, nearbyInteraction, stepFrame, type Action, type FrameInput, type ScriptSegment, type WindState } from "./sim";
import { createCaptionQueue } from "./captions";
import { footstepCell } from "./locomotion";
import { createWindPresenter, createWindRenderClock, viewOf } from "./presentation";
import { buildWorld, type WorldRuntime } from "./world";
import { createAudio } from "./audio";
import { STORY, createUi, renderWaxSealPips } from "./ui";
import { lookPostFor, parseFoundParam, resolveLook, resolveStylizedLook } from "./daylight";
import { PAPER_PASS_NAME, paperPass, paperScale, warmGradingLut } from "./paper-pass";
import { createAutopilot, createAutoplaySession } from "./autopilot";

import { labAppOptions, labRenderWorker, readLabFlags } from "../shared/lab-flags";

const params = new URLSearchParams(location.search);
// WebGPU by default (real-GPU check 2026-11-08: same frame, >= 0.9x WebGL2 fps); ?backend=webgl2 opts out.
const lab = labAppOptions(readLabFlags(), { backend: "auto", createWorker: labRenderWorker });
const manual = params.get("manual") === "1";
const lowQuality = params.get("quality") === "low";
/** `?found=0..3|bell|epilogue` pins the daylight key for captures (presentation only, the sim is untouched). The game boots the
 * 4.6 look; `?look=gu47` opts into the GU47 look, which a bell or epilogue pin also keeps (`resolveLook`, blind-panel fallback). */
const daylightKey = parseFoundParam(params.get("found"));
const originalLook = resolveLook(params.get("look"), daylightKey) === "original";
const stylizedLookMode = resolveStylizedLook(params.get("look"));
const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`where-the-wind-wanders-port: #${id} is missing`);
  return el as T;
};
const canvas = $<HTMLCanvasElement>("world");

const PARITY_IDS = ["SH-02", "SG-03", "SG-05", "SM-02", "ST-01", "SR-02"];
let state: WindState = createState();
let app: AuraApp | undefined;
/** True once the gouache paper pass is registered (High, GU47 look). */
let paperOn = false;
let runtime: WorldRuntime | undefined;
let ready = false;
const lifetime = new AbortController();
const { signal } = lifetime;
let renderTime = 0;
const renderDelta = createWindRenderClock();
const presenter = createWindPresenter(() => state);
let frames = 0;
const held = new Set<string>();
let pendingAct: Action = null;
let toastTimer = 0;
let journalTimer = 0;
let touchKeys = "";
/** Autoplay: `?autoplay=1` (alias `?autopilot=1`, `?demo=1`) starts straight into a hands-free walk; key O toggles it in play. */
let autopilotOn = !manual && readAutoplayFlag(location.search);
const pilot = createAutopilot();
const autoSession = createAutoplaySession({ resultsSeconds: 3, voyageSeconds: 9 });
let started = manual || params.get("start") === "1" || autopilotOn;
let paused = false;
let lastStrideCell = 0;
let lastHopPhase = "idle";
let completeClock = 0;
let epilogueClock: number | null = null;
const audio = createAudio(!manual);
if (started) audio.setScreen("walk");
const ui = createUi();
const captions = createCaptionQueue({ show: (text) => ui.showCaption(text), hide: () => ui.showCaption(null) });
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
/** Seconds after the bell before the boat leaves; the epilogue lines' times on the game clock. */
const EPILOGUE_DELAY = 9;
const INTRO_CUES = [0, 5.6, 11.2];
const EPILOGUE_CUES = [{ at: 0, seconds: 6 }, { at: 6.5, seconds: 6 }, { at: 13, seconds: 7 }];

declare global {
  interface Window {
    __AURA_WIND__?: unknown;
    __AURA_WIND_ERROR__?: string;
  }
}

const KEY_LETTER: Record<string, string> = { KeyW: "W", ArrowUp: "W", KeyA: "A", ArrowLeft: "A", KeyS: "S", ArrowDown: "S", KeyD: "D", ArrowRight: "D" };
const heldKeys = (): string => ["W", "A", "S", "D"].filter((l) => [...held].some((code) => KEY_LETTER[code] === l) || touchKeys.includes(l)).join("");

const MESSAGES: Record<string, string> = {
  "letter:oak": "A letter beneath the old oak.",
  "letter:mill": "A letter caught by the windmill.",
  "letter:water": "A letter by the water. The jetty creaks softly.",
  "bell:locked": "Three letters will give the bell its song.",
  "bell:complete": "The bell sings across the valley.",
  hint: "Look around. A letter may be near an oak, a windmill or the water."
};

function showToast(text: string): void {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("on");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove("on"), 3500);
}

function handleMessage(m: string): void {
  if (m.startsWith("letter:")) {
    const index = LETTERS.findIndex((l) => `letter:${l.id}` === m);
    if (index >= 0) {
      ui.addLetter(index);
      // autoplay: the journal never stays open over the walk (closes ~4 s after a letter)
      if (autopilotOn) { window.clearTimeout(journalTimer); journalTimer = window.setTimeout(() => { if (autopilotOn) ui.toggleJournal(false); }, 4000); }
      // #wwui-caption narrates the letter discovery; suppress duplicate #toast for the same event
      captions.say(STORY.letters[index]!.text, 11);
      audio.chime(index);
    }
  } else if (m === "bell:locked") {
    // #wwui-caption displays STORY.locked; skip redundant #toast
    captions.say(STORY.locked, 4);
  } else if (m === "bell:complete") {
    // #wwui-caption displays STORY.complete; skip redundant #toast
    captions.say(STORY.complete, 9);
    audio.bell();
  } else {
    showToast(MESSAGES[m] ?? m);
  }
}

function updateHud(): void {
  const bells = state.complete ? 1 : 0;
  const sealsEl = document.getElementById("seals");
  if (sealsEl) sealsEl.innerHTML = renderWaxSealPips(state.found, LETTERS.length);
  $("found").innerHTML = `<span class="hud-metric">${state.found.length} / ${LETTERS.length}</span> discovered · <span class="hud-metric">${bells} / 1</span> bell`;
  $("complete").classList.toggle("hidden", !state.complete);
  for (const m of state.messages) handleMessage(m);
}

function beginWalk(): void {
  if (started && !ui.titleVisible) return;
  started = true;
  ui.hideTitle();
  audio.setScreen("walk");
  audio.resume();
  ui.setSound(audio.muted, audio.started);
  captions.play(STORY.intro.map((text, i) => ({ text, at: INTRO_CUES[i] ?? i * 5.6, seconds: 5 })));
  runtime?.playSequence("intro");
}

/** WW47-C1: letterbox bars while a camera sequence runs (DOM, so they never touch the frame's pixels or post). */
const bars = document.createElement("div");
bars.setAttribute("aria-hidden", "true");
bars.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:5;transition:box-shadow .6s ease";
document.body.appendChild(bars);
function updateBars(): void {
  const on = runtime?.sequence != null;
  bars.style.boxShadow = on ? "inset 0 9vh 0 0 #1b140e, inset 0 -9vh 0 0 #1b140e" : "inset 0 0 0 0 #1b140e";
}

function startEpilogue(): void {
  epilogueClock = 0;
  ui.showEpilogue(true);
  captions.play(STORY.epilogue.map((text, i) => ({ text, ...EPILOGUE_CUES[i]! })));
}

/** "Keep wandering the valley": fade, put the traveller and boat back at the jetty, carry on walking. */
function leaveEpilogue(): void {
  if (epilogueClock === null) return;
  captions.clear();
  epilogueClock = null;
  completeClock = -1e9;
  ui.showEpilogue(false);
  ui.fade(() => { runtime?.setEpilogue(null); render(VIRTUAL_STEP_MS); });
}

/** Back to a fresh valley: no letters, the bell silent, the traveller at the start. */
function resetWalk(): void {
  state = createState(); presenter.reset(); renderTime = 0; epilogueClock = null; completeClock = 0; lastStrideCell = 0; lastHopPhase = "idle";
  captions.clear(); held.clear(); touchKeys = ""; pendingAct = null;
  ui.clearLetters(); ui.showEpilogue(false); runtime?.reset(); updateHud(); render(VIRTUAL_STEP_MS);
}

/** "Walk again": fade, start a new walk from the title card. */
function walkAgain(): void {
  captions.clear();
  epilogueClock = null;
  ui.showEpilogue(false);
  ui.fade(() => {
    resetWalk();
    if (paused) { paused = false; ui.setPaused(false); audio.setPaused(false); }
    started = false;
    ui.showTitle();
    audio.setScreen("title");
  });
}

/** Autoplay end of walk: the result for ~3 s, the voyage, then a fresh walk (no title card), looping forever. */
function autoplayClock(dt: number): void {
  const phase = autoSession.tick(state, dt);
  if (phase === "voyage" && epilogueClock === null) { startEpilogue(); runtime?.setEpilogue(0); runtime?.cutToVoyage(); }
  if (phase === "restart") {
    captions.clear();
    epilogueClock = null;
    ui.showEpilogue(false);
    ui.fade(() => { runtime?.setEpilogue(null); resetWalk(); pilot.reset(); autoSession.reset(); });
  }
}

function setAutopilot(on: boolean): void {
  autopilotOn = on;
  pilot.reset();
  autoSession.reset();
  held.clear();
  touchKeys = "";
  showToast(on ? "Autopilot on: the keeper walks herself (O to stop)" : "Autopilot off");
  if (on && ui.titleVisible) beginWalk();
}

function setPaused(value: boolean): void {
  if (!started || ui.titleVisible) return;
  paused = value;
  ui.setPaused(paused);
  audio.setPaused(paused);
  held.clear();
  touchKeys = "";
}

/** Game-clock work for `dt` seconds of walking: captions, the wait after the bell, the voyage. */
function advanceGameClock(dt: number): void {
  if (state.complete && epilogueClock === null) {
    completeClock += dt;
    if (completeClock > EPILOGUE_DELAY) startEpilogue();
  }
  if (epilogueClock !== null) {
    epilogueClock += dt;
    runtime?.setEpilogue(epilogueClock);
  }
  captions.tick(dt);
}

/** The reach prompt: what E (or Act) would do here. */
function updatePrompt(): void {
  if (!started || paused || epilogueClock !== null || ui.titleVisible) { ui.setPrompt(null); return; }
  const near = nearbyInteraction(state.pos, state.found);
  ui.setPrompt(near.letter >= 0 ? "letter" : near.bell && !state.complete ? (state.found.length === LETTERS.length ? "bell" : "bell-locked") : null);
}

function advance(frame: FrameInput, dtMs = VIRTUAL_STEP_MS, tickTime = true): void {
  stepFrame(state, frame, dtMs, runtime?.rails);
  if (tickTime) renderTime += dtMs / 1000;
  const cell = footstepCell(state.stride);
  if (state.moved && state.hop.phase === "idle" && cell !== lastStrideCell) audio.footstep();
  lastStrideCell = cell;
  if (state.hop.phase !== lastHopPhase) {
    if (state.hop.phase === "takeoff") audio.hop();
    else if (state.hop.phase === "landing") audio.land();
    lastHopPhase = state.hop.phase;
  }
  updateHud();
  // in manual mode no frame is drawn per step, but the follow camera must still ease step by step as it does live
  if (manual && runtime) runtime.update(state, dtMs / 1000, renderTime, canvas.clientWidth / Math.max(1, canvas.clientHeight));
}

/** `live` draws the pose between the last two steps (smooth on 120 and 144 Hz displays); everything else draws the exact latest step. */
function render(dtMs: number, live = false): void {
  if (!app || !runtime) return;
  runtime.update(live ? viewOf(state, presenter.present(loop, true)) : state, dtMs / 1000, renderTime, canvas.clientWidth / Math.max(1, canvas.clientHeight));
  updateBars();
  app.step(renderDelta(renderTime));
  frames++;
}

function isDocumentHidden(): boolean {
  return typeof document !== "undefined" && (document.visibilityState === "hidden" || document.hidden);
}

function isCoarseMobile(): boolean {
  if (typeof window === "undefined") return false;
  return (
    Boolean(window.matchMedia?.("(pointer: coarse)").matches) ||
    Math.min(window.innerWidth || 1280, window.innerHeight || 720) <= 820
  );
}

const loop = createFixedStepLoop({
  manual,
  stepSeconds: VIRTUAL_STEP_MS / 1000,
  maxFrameSeconds: 0.1,
  minFrameSeconds: 0,
  isActive: () => ready && started && !paused && !isDocumentHidden(),
  step() {
    // autoplay drives the same input path as the keys (a held key or a pressed act still wins for that step)
    const auto = autopilotOn && epilogueClock === null && !state.complete ? pilot.next(state, VIRTUAL_STEP_MS / 1000) : null;
    const keys = heldKeys() || auto?.keys || "";
    const act = pendingAct ?? auto?.act ?? null;
    advance({ keys: epilogueClock === null ? keys : "", act: epilogueClock === null ? act : null }, VIRTUAL_STEP_MS, false);
    presenter.afterStep();
    pendingAct = null;
  }
});

window.addEventListener("keydown", (e) => {
  audio.resume();
  // any key skips a running camera sequence; the next frame shows the follow camera
  if (runtime?.sequence && !ui.titleVisible) runtime.skipSequence();
  // arrows and Space walk and hop: they must not scroll a page that hosts the game
  if (e.code in KEY_LETTER || e.code === "Space") e.preventDefault();
  if (e.repeat) return;
  if (e.code === "Enter") {
    if (ui.titleVisible) beginWalk();
    else if (epilogueClock !== null) leaveEpilogue();
    return;
  }
  if (e.code === "KeyM") { audio.setMuted(!audio.muted); ui.setSound(audio.muted, audio.started); return; }
  if (e.code === "KeyO") { setAutopilot(!autopilotOn); return; }
  if (!started) return;
  if (e.code === "KeyJ") { ui.toggleJournal(); return; }
  if (e.code === "Escape" || e.code === "KeyP") { setPaused(!paused); return; }
  if (paused || epilogueClock !== null) return;
  if (e.code in KEY_LETTER) held.add(e.code);
  if (e.code === "KeyE") pendingAct = "E";
  if (e.code === "Space") { pendingAct = "Space"; e.preventDefault(); }
}, { signal });
window.addEventListener("keyup", (e) => { held.delete(e.code); }, { signal });
window.addEventListener("blur", () => held.clear(), { signal });
window.addEventListener("pointerdown", () => audio.resume(), { once: true, signal });
window.addEventListener("pointerdown", () => { if (runtime?.sequence && !ui.titleVisible) runtime.skipSequence(); }, { signal });
ui.onBegin(() => { if (!signal.aborted) beginWalk(); });
ui.onContinue(() => { if (!signal.aborted) leaveEpilogue(); });
ui.onWalkAgain(() => { if (!signal.aborted) walkAgain(); });
ui.onPause(() => { if (!signal.aborted) setPaused(!paused); });
let last = performance.now();
let rafId = 0;

function scheduleTick(): void {
  if (signal.aborted) return;
  if (!rafId && !manual && !isDocumentHidden()) {
    rafId = requestAnimationFrame(tick);
  }
}

function stopTick(): void {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

document.addEventListener("visibilitychange", () => {
  const hidden = isDocumentHidden();
  audio.setHidden(hidden);
  held.clear();
  if (hidden) {
    stopTick();
  } else {
    last = performance.now();
    loop.resetAccumulator();
    scheduleTick();
  }
}, { signal });
ui.onToggleSound(() => { if (signal.aborted) return; audio.resume(); audio.setMuted(!audio.muted); ui.setSound(audio.muted, audio.started); });
ui.onTouch((k) => { touchKeys = k; }, (a) => { if (started && !paused && epilogueClock === null) pendingAct = a; });
if (started) { ui.hideTitle(); }

function tick(now: number): void {
  rafId = 0;
  if (signal.aborted) return;
  if (isDocumentHidden()) {
    audio.setHidden(true);
    return;
  }
  scheduleTick();
  const dtMs = Math.min(100, now - last);
  last = now;
  loop.tick(now);
  if (!ready || manual) return;
  if (!started || paused) {
    if (!paused) renderTime += dtMs / 1000;
    updatePrompt();
    render(VIRTUAL_STEP_MS);
    return;
  }
  if (autopilotOn) autoplayClock(dtMs / 1000);
  advanceGameClock(dtMs / 1000);
  updatePrompt();
  renderTime += dtMs / 1000;
  audio.update(state.pos, renderTime);
  render(dtMs, true);
}

function sizeCanvas(): void {
  const maxDpr = isCoarseMobile() ? 1.25 : 1.5;
  const dpr = Math.min(maxDpr, devicePixelRatio || 1);
  canvas.width = Math.max(2, Math.round(canvas.clientWidth * dpr));
  canvas.height = Math.max(2, Math.round(canvas.clientHeight * dpr));
  // the paper grain is anchored to drawing-buffer pixels: re-fit it after a resize or rotation (the pass is registered once at boot)
  if (paperOn) app?.post?.setPassUniform?.(PAPER_PASS_NAME, "u_paperScale", paperScale(canvas.width, canvas.height));
}

const hooks = installQaHooks("wind", {
  ready: () => ready,
  state: () => JSON.parse(JSON.stringify({ step: state.step, pos: state.pos, facing: state.facing, stride: state.stride, found: state.found, complete: state.complete, hop: state.hop })),
  app: () => app,
  routeHealth: () => (app ? createAuraRouteHealthSnapshot(app, { parityIds: PARITY_IDS }) : null),
  extras: {
    /** GU47 E-I crop contract (normalised to the canvas): fixed regions of the follow framing used by the WP-33 acceptance. */
    crops: () => [
      { name: "sky", x: 0, y: 0, w: 1, h: 0.3 },
      { name: "meadow", x: 0.1, y: 0.55, w: 0.8, h: 0.35 },
      { name: "traveller", x: 0.38, y: 0.4, w: 0.24, h: 0.4 },
      { name: "horizon", x: 0, y: 0.25, w: 1, h: 0.2 }
    ],
    /** The daylight key on screen (WW47-L1) and the running camera sequence (WW47-C1). */
    get daylight() { const d = runtime?.daylight; return d ? { key: d.key, blend: d.blend, sunDir: d.sunDir } : null; },
    get sequence() { return runtime?.sequence ?? null; },
    /** The hero's current animation command and the render clock (null without the hero model); motion specs derive foot slide from it. */
    heroRig(): { renderTime: number; animation: unknown } | null {
      const hero = app?.nodes.get?.("hero");
      const snap = hero?.snapshot?.() as { animation?: unknown } | undefined;
      return snap ? { renderTime, animation: snap.animation ?? null } : null;
    },
    async pixels(): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
      render(VIRTUAL_STEP_MS);
      const out = document.createElement("canvas");
      out.width = 320;
      out.height = 180;
      const ctx = out.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("2d context unavailable");
      ctx.drawImage(canvas, 0, 0, out.width, out.height);
      const img = ctx.getImageData(0, 0, out.width, out.height);
      return { width: img.width, height: img.height, data: img.data };
    },
    applyInput(keys: string, act: Action = null): void { advance({ keys, act }); render(VIRTUAL_STEP_MS); },
    stepFrames(n: number, keys = ""): void { for (let i = 0; i < n; i++) advance({ keys, act: null }); render(VIRTUAL_STEP_MS); },
    /** Replay a recorded key script. Returns the per-step trajectory so a test can compare it with the reference. */
    runScript(segments: readonly ScriptSegment[]): { xs: number[]; zs: number[]; found: number[]; complete: boolean } {
      const xs: number[] = [];
      const zs: number[] = [];
      for (const frame of expandScript(segments)) {
        advance(frame);
        xs.push(state.pos.x);
        zs.push(state.pos.z);
      }
      render(VIRTUAL_STEP_MS);
      return { xs, zs, found: [...state.found], complete: state.complete };
    },
    reset(): void { resetWalk(); },
    /** Advance the game clock by `seconds` in 0.1 s ticks (captions, the wait after the bell, the voyage), then draw once. */
    realtime(seconds: number): void {
      const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
      for (let t = 0; t < seconds - 1e-9; t += 0.1) {
        const dt = Math.min(0.1, seconds - t);
        advanceGameClock(dt); renderTime += dt;
        // ease the cameras as the real-time loop would, without drawing
        runtime?.update(state, dt, renderTime, aspect);
      }
      updatePrompt();
      render(VIRTUAL_STEP_MS);
    },
    get caption() { return captions.current; },
    get bellAngle() { return runtime?.bellAngle ?? null; },
    get audioState() { return audio.snapshot; },
    /** ElevenLabs samples decoded / failed and the current music bed (null before the first gesture) */
    get audioSamples() { return audio.samples; },
    get reducedMotion() { return reducedMotion.matches; },
    /** Capture hook: place the traveller somewhere and settle the follow camera on it (resets the run). */
    teleport(x: number, z: number): void {
      state = createState();
      state.pos = { x, z };
      state.cam = { bx: x + CAMERA_FOLLOW.x, bz: z + CAMERA_FOLLOW.z, vx: x + CAMERA_FOLLOW.x + CAMERA_OFFSET.x, vz: z + CAMERA_FOLLOW.z + CAMERA_OFFSET.z };
      runtime?.snap(state);
      presenter.reset();
      render(VIRTUAL_STEP_MS);
    },
    /** Capture hook: show the voyage epilogue at `seconds` (null returns to the follow camera). */
    epilogue(seconds: number | null): void {
      runtime?.setEpilogue(seconds);
      ui.showEpilogue(seconds !== null);
      render(VIRTUAL_STEP_MS);
    },
    get diagnostics() { return app ? app.diagnostics() : null; },
    get frames() { return frames; },
    get foliageCards() { return runtime?.foliageCards ?? 0; },
    get nodeCount() { return runtime?.nodeCount ?? 0; },
    get stats() { return runtime?.stats ?? null; },
    /** Autoplay state (QA): on/off and the leg being walked (0 oak, 1 mill, 2 shore, 3 bell, -1 done). */
    get autoplay() { return { on: autopilotOn, leg: pilot.leg }; },
    setAutoplay(on: boolean): void { setAutopilot(on); },
    async frame(width = 480, height = 270, quality = 0.72): Promise<string> {
      render(VIRTUAL_STEP_MS);
      const out = document.createElement("canvas");
      out.width = width;
      out.height = height;
      const ctx = out.getContext("2d");
      if (!ctx) throw new Error("2d context unavailable");
      ctx.drawImage(canvas, 0, 0, width, height);
      return out.toDataURL("image/jpeg", quality);
    }
  }
});

function reportError(error: unknown): void {
  if (signal.aborted) return;
  const base = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const code = (error as { code?: unknown })?.code;
  const details = (error as { details?: unknown })?.details;
  const message = `${base}${typeof code === "string" ? ` [${code}]` : ""}${details ? ` ${JSON.stringify(details).slice(0, 6000)}` : ""}`;
  if (!window.__AURA_WIND_ERROR__) window.__AURA_WIND_ERROR__ = message;
  $("loading-status").textContent = `The valley could not load: ${message.slice(0, 300)}`;
  $("loading").classList.remove("hidden");
  console.error(error);
}

/** Load progress on the loading card: all valley characters, structures, and props are procedural multi-material @aura3d/engine sculptures. */
function watchModelLoads(): () => void {
  $("loading-status").textContent = "Drawing the valley…";
  return () => {};
}

/** The last boot warm-up (`window.__IDOL_WARM__`): programs, HDRI and Idol texture uploads settled before play. */
let warmResult: Awaited<ReturnType<typeof warmPrograms>> | null = null;
if (typeof window !== "undefined") (window as unknown as { __IDOL_WARM__?: () => typeof warmResult }).__IDOL_WARM__ = () => warmResult;

async function boot(): Promise<void> {
  sizeCanvas();
  const stopWatching = watchModelLoads();
  const world = buildWorld({ density: lowQuality ? 0.5 : 1, reducedMotion: () => reducedMotion.matches, look: originalLook ? "original" : "gu47", daylightKey, quality: lowQuality ? "low" : "high", sequences: !started, titleVisible: () => ui.titleVisible });
  app = createAuraApp(canvas, {
    autoStart: false,
    resize: false,
    pixelRatio: 1,
    // WW47-P1: renderer.quality replaces the deprecated qualityProfile (?look=original keeps the 4.6 options)
    // lab flags (?backend=, ?gamut=) are EXPERIMENTAL and default OFF: with none present these spreads add nothing
    renderer: { ...(originalLook ? { mode: "production" as const, qualityProfile: "production" as const, fallback: "safe-basic" as const } : { mode: "production" as const, quality: lowQuality ? "low" as const : "high" as const, fallback: "safe-basic" as const }), ...lab.renderer },
    output: originalLook
      ? { toneMapping: "aces", exposure: 1.25, dither: false, ...lab.output }
      : { toneMapping: "agx", exposure: 1.08, dither: true, ...lab.output },
    ...(lab.worker ? { worker: lab.worker } : {}),
    scene: world.scene
  });
  app.onRenderTermination?.(event => {
    if (event.state !== "disposed") return;
    lifetime.abort();
    stopTick();
    ready = false;
    runtime = undefined;
    app = undefined;
    hooks.uninstall();
    stopWatching();
    window.clearTimeout(toastTimer);
    window.clearTimeout(journalTimer);
    audio.setHidden(true);
  });
  await app.ready();
  if (signal.aborted) return;
  runtime = world.bind(app);
  // WW47-P3: the gouache paper + warm cinema LUT pass (High only, not on the original look)
  if (!originalLook && !lowQuality) {
    paperOn = true;
    warmGradingLut();
  }
  if (paperOn) app.post?.addPostPass?.(paperPass(canvas.width, canvas.height, lookPostFor(daylightKey ?? 0).paper));
  if (stylizedLookMode) app.post?.addPostPass?.(looks.stylized(stylizedLookMode).postPass);
  // Idol wow pass (first-seconds stall): settle every shader program, the HDRI and the Idol GLB texture uploads before
  // play, so no draw is skipped while a program compiles in the first seconds (lessons-learned R2). `?manual=1` QA keeps
  // the no-wait boot.
  if (new URLSearchParams(location.search).get("manual") !== "1") {
    $("loading-status").textContent = "Painting the valley…";
    warmResult = await warmPrograms(app, { environmentTimeoutMs: 20_000, textureTimeoutMs: 30_000, maxFrames: 24 });
  }
  if (signal.aborted) return;
  stopWatching();
  ready = true;
  $("loading").classList.add("hidden");
  updateHud();
  if (!isDocumentHidden()) render(VIRTUAL_STEP_MS);
  scheduleTick();
}

addEventListener("resize", sizeCanvas, { signal });
scheduleTick();
boot().catch(reportError);
