import "./styles.css";
import { createFixedStepLoop, installQaHooks, readQaParams } from "@aura3d/engine";
import { createGame, readAutoplayFlag } from "@aura3d/engine/game";
import { labAppOptions, parseLabFlags } from "../../showcase-port-shared/lab-flags";
import { DEFAULT_SEED, EMPTY_INPUT, PLAYER_START, TUNING, type SimInput } from "./game/contract";
import { createSoundglassSim } from "./game/sim";
import { buildSoundglassScene } from "./game/art";
import { createSoundglassRig } from "./game/rig";
import { mountSoundglassHud } from "./game/hud";
import { createSoundglassAudio } from "./game/audio";
import { autoplayInput } from "./game/autoplay";
import { compactInputRecords, replayInputs } from "./game/input";

const params = readQaParams({ seed: { type: "number", default: DEFAULT_SEED }, manual: { type: "flag" }, warmup: { type: "number", default: 0 } });
const sim = createSoundglassSim(params.seed);
const audio = createSoundglassAudio();
let paused = params.manual;
let muted = false;
let reducedMotion = false;
try {
  muted = localStorage.getItem("soundglass-muted") === "1";
  reducedMotion = localStorage.getItem("soundglass-reduced-motion") === "1";
  if (localStorage.getItem("soundglass-reduced-motion") === null) reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
} catch { reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches; }
if (muted) audio.setMuted(true);
document.documentElement.dataset.motion = reducedMotion ? "reduced" : "full";
let autoplay = readAutoplayFlag(location.search);
let ready = false;
let pendingThrow = false;
let pendingInteract = false;
let failedToBoot = "";
const pressed = new Set<string>();
const inputs: { frame: number; input: SimInput }[] = [];
let lastInput: SimInput = EMPTY_INPUT;
const stepEvents: string[] = [];
let busy = false;
let nextThrowPitch = 0;
let frames = 0;
let lastHudAt = 0;

function restart() {
  sim.reset(); pressed.clear(); pendingThrow = false; pendingInteract = false; inputs.length = 0; lastInput = EMPTY_INPUT; stepEvents.length = 0;
  paused = params.manual;
  game.session.resume();
}
// M and the HUD mute control share exactly one sound adapter state.
function toggleMute() {
  muted = !muted; audio.setMuted(muted);
  try { localStorage.setItem("soundglass-muted", muted ? "1" : "0"); } catch { /* optional */ }
}
const hud = mountSoundglassHud({
  pause() { paused = true; game.session.pause(); },
  resume() { paused = false; game.session.resume(); },
  restart,
  throw() { if (!paused) { pendingThrow = true; audio.unlock(); } },
  interact() { if (!paused) { pendingInteract = true; audio.unlock(); } },
  mute: toggleMute,
  motion() { reducedMotion = !reducedMotion; document.documentElement.dataset.motion = reducedMotion ? "reduced" : "full"; try { localStorage.setItem("soundglass-reduced-motion", reducedMotion ? "1" : "0"); } catch { /* optional */ } },
  help() { /* dismiss is persisted by the field-notes control */ }
});
const game = createGame({
  id: "soundglass",
  // `?backend=webgpu` draws with WebGPU; without a flag the engine's default backend is used.
  ...labAppOptions(parseLabFlags(location.search)),
  target: "#app",
  pixelRatio: 1,
  diagnostics: { overlay: false, performancePanel: false },
  hud: { theme: "plain", widgets: [] },
  layout: "full-bleed",
  scene: buildSoundglassScene
});
const rig = createSoundglassRig(game.app);
let previousPhase = "playing";
let lastSoundId = 0;
let lastChimes = 0;
function advance(input: SimInput) {
  const before = sim.state();
  const thrownBefore = before.bells.filter((b) => b.active).length;
  const events = sim.step(input);
  inputs.push({ frame: sim.state().frame, input: { ...input } });
  lastInput = input;
  stepEvents.push(...events);
  const state = sim.state();
  if (state.bells.filter((b) => b.active).length > thrownBefore) nextThrowPitch = state.bells.at(-1)?.pitch ?? 0;
  for (const sound of state.sounds) {
    if (sound.id <= lastSoundId) continue;
    if (sound.kind === "bell") { audio.bell(sound.id % 3 / 3); soundUpdates++; }
    if (sound.kind === "resonance") audio.chime(state.chimes[0] ? 0 : 1);
    if (sound.kind === "door") audio.door();
    if (sound.kind === "hurry" && moving) audio.footstep();
    lastSoundId = Math.max(lastSoundId, sound.id);
  }
  if (state.chimes.filter(Boolean).length !== lastChimes) lastChimes = state.chimes.filter(Boolean).length;
  if (state.phase === "won" && previousPhase !== "won") audio.success();
  if (state.phase === "lost" && previousPhase !== "lost") audio.failure();
  previousPhase = state.phase;
  if (state.phase !== "playing") game.session.pause();
  return events;
}
let moving = false;
let soundUpdates = 0;
nextThrowPitch = 0; // retained provenance for a replayed throw's spectral variant.
function currentInput(): SimInput {
  const touch = hud.getInput();
  pendingInteract && audio.unlock();
  if (autoplay) return autoplayInput(sim.state());
  const moveX = (pressed.has("KeyD") || pressed.has("ArrowRight") ? 1 : 0) - (pressed.has("KeyA") || pressed.has("ArrowLeft") ? 1 : 0) + touch.moveX;
  const moveZ = (pressed.has("KeyS") || pressed.has("ArrowDown") ? 1 : 0) - (pressed.has("KeyW") || pressed.has("ArrowUp") ? 1 : 0) + touch.moveZ;
  moving = Math.hypot(moveX, moveZ) > 0.04;
  const state = sim.state();
  const result: SimInput = { moveX, moveZ, hurry: pressed.has("ShiftLeft") || pressed.has("ShiftRight"), throw: pendingThrow || pressed.has("KeyQ"), interact: pendingInteract, aimX: state.lastAim.x, aimZ: state.lastAim.z };
  return result;
}
// The run advances in fixed 60 Hz steps, driven manually from the app's frame
// callback (the cross-hop pattern) so pause/ready gating never banks time.
const loop = createFixedStepLoop({
  stepSeconds: 1 / 60,
  step: () => {
    advance(currentInput());
    pendingThrow = false; pendingInteract = false;
  },
  isActive: () => ready && !paused && sim.state().phase === "playing",
  schedule: () => 0,
  cancel: () => undefined
});
window.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement) return;
  audio.unlock();
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(event.code)) event.preventDefault();
  if (event.repeat) return;
  if (event.code === "Escape" || event.code === "KeyP") { if (paused && sim.state().phase === "playing") { paused = false; game.session.resume(); } else { paused = true; game.session.pause(); } return; }
  if (event.code === "KeyM") { toggleMute(); return; }
  if (event.code === "KeyR") { restart(); return; }
  if (event.code === "Tab" && sim.state().phase !== "playing") return;
  if (event.code === "Space") pendingThrow = true;
  if (event.code === "KeyE") pendingInteract = true;
  pressed.add(event.code);
});
window.addEventListener("keyup", (event) => pressed.delete(event.code));
window.addEventListener("blur", () => { pressed.clear(); paused = true; game.session.pause(); });
document.addEventListener("visibilitychange", () => { if (document.hidden) { pressed.clear(); paused = true; game.session.pause(); } });
let lastWallNow = -1;
let virtualSimMs = 0;
game.app.onFrame(() => {
  frames++;
  rig.render(sim.state());
  const wallNow = performance.now();
  if (lastWallNow < 0) lastWallNow = wallNow;
  virtualSimMs += Math.min(100, Math.max(0, wallNow - lastWallNow));
  lastWallNow = wallNow;
  loop.tick(virtualSimMs);
  if (performance.now() - lastHudAt > 95) { hud.render(sim.state(), { paused, muted, reducedMotion, help: false }); lastHudAt = performance.now(); }
});
const errors: string[] = [];
const warnings: string[] = [];
const report = (step: string, error: unknown) => { const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error); errors.push(`${step}: ${message}`); failedToBoot = message; };
const qa = installQaHooks("soundglass", {
  ready: () => ready && !failedToBoot,
  seed: params.seed,
  state: () => ({ ...sim.state(), paused, autoplay, pitchVariant: nextThrowPitch, routeLocalAcoustics: true }),
  stepFrames: (n) => {
    const count = Math.max(0, Math.min(300000, Math.floor(n)));
    loop.resetAccumulator();
    for (let i = 0; i < count; i++) advance(currentInput());
    rig.render(sim.state()); hud.render(sim.state(), { paused, muted, reducedMotion, help: false });
  },
  reset: () => { restart(); loop.resetAccumulator(); lastSoundId = 0; rig.render(sim.state()); },
  app: () => game.app,
  extras: {
    metrics: () => ({ ...rig.metrics(), frames, audioCues: soundUpdates, simulationFrame: sim.state().frame, fixedStepHz: 60 }),
    errors: () => [...errors],
    warnings: () => [...warnings],
    enableAutoplay: () => { autoplay = true; }
  }
});
void game.ready().then(() => {
  ready = true;
  if (params.manual) game.session.pause();
  if (params.warmup > 0) qa.hooks.stepFrames(Math.round(params.warmup));
  rig.render(sim.state()); hud.render(sim.state(), { paused, muted, reducedMotion, help: false });
}).catch((error: unknown) => report("ready", error));
Object.defineProperty(window, "__SOUNDGLASS_REPLAY__", { value: {
  begin(frame = 0) { restart(); if (frame > 0) qa.hooks.stepFrames(frame); },
  get records() { return compactInputRecords(inputs); },
  play(records = compactInputRecords(inputs), endFrame = sim.state().frame) { restart(); replayInputs(sim, records, 0, endFrame); rig.render(sim.state()); return sim.state(); }
} });
game.start();
window.addEventListener("pagehide", () => { audio.dispose(); hud.dispose(); game.dispose(); }, { once: true });
