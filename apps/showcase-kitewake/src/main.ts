import { createFixedStepLoop, installQaHooks } from "@aura3d/engine";
import {
  createAutoplayHarness, createProceduralSfx, createSnapshotInterpolator, installGameBeacon,
  mixNumber, mixVec3, mountTouchControls, readAutoplayFlag, warmPrograms,
  type HudDocument, type HudElement
} from "@aura3d/engine/game";
import { installSafetyNet } from "@aura3d/debug";
import "../../showcase-port-shared/quickbar.css";
import "./styles.css";
import { autoInput, createState, objective, SHARDS_PER_STAGE, step, type Input, type State } from "./sim";
import { createView } from "./view";

const el = (id: string) => document.getElementById(id)!;
const state = createState();
const { app, draw } = createView(el("app"), state);
const input = app.input({
  actions: {
    left: ["KeyA", "ArrowLeft"], right: ["KeyD", "ArrowRight"], far: ["KeyW", "ArrowUp"], near: ["KeyS"],
    jump: ["Space"], run: ["ShiftLeft", "ShiftRight"], dive: ["ArrowDown", "KeyX"], flare: ["KeyF"]
  },
  axes: { x: { negative: "left", positive: "right" }, z: { negative: "far", positive: "near" } },
  bufferMs: 100
});
const touch = mountTouchControls(input, {
  preset: "dpad-4btn",
  bindings: { "stick.left": "left", "stick.right": "right", "stick.up": "far", "stick.down": "near",
    light: "dive", heavy: "flare", special: "run", jump: "jump" }
}, { doc: document as unknown as HudDocument, root: el("app") as unknown as HudElement });
const sfx = createProceduralSfx();
const safety = installSafetyNet({ safety: new URLSearchParams(location.search).has("safety"), app, canvas: document.querySelector("canvas") ?? undefined });
const manual = new URLSearchParams(location.search).has("manual");
let ready = false, paused = false, wide = false, frames = 0;
const beacon = installGameBeacon({ route: "kitewake", getFrame: () => frames, getApp: () => ({ scene: app.scene, diagnostics: () => ({ ...app.diagnostics() }) }) });
const autoplay = createAutoplayHarness<Input>({
  enabled: readAutoplayFlag(location.search), bot: { step: () => autoInput(state) },
  isFinished: () => state.won, restartDelay: 4, onRestart: restart
});
const names = ["Sunbreak", "Rain shelf", "Storm ridge"];
const total = SHARDS_PER_STAGE * names.length;

function label(id: string, value: string) {
  const node = el(id);
  if (node.textContent !== value) node.textContent = value;
}
function hud() {
  label("stage", (state.stage + 1) + " / 3   ·   " + names[state.stage] +
    (state.boss?.hp && state.player.island === 10 ? "   ·   " + state.boss.hp + " hits left" : ""));
  label("goal", objective(state));
  label("score", "◆ " + state.collected + " / " + total);
  const progress = el("progress") as HTMLProgressElement;
  if (progress.value !== state.player.island) progress.value = state.player.island;
  el("overlay").hidden = !paused && !state.won;
  label("pause", paused ? "Resume" : "Pause");
  (el("pause") as HTMLButtonElement).disabled = state.won;
  if (state.won || paused) {
    label("heading", state.won ? "Clear skies" : "Flight paused");
    label("summary", state.won
      ? "Three crossings complete\n" + state.collected + " of " + total + " shards · " + state.falls + " falls · " + state.time.toFixed(1) + " s"
      : "Move with WASD or the stick. Hold jump for height. Hold dive and jump together to vault.\nFire a flare near a lantern or when the sentinel’s core turns mint.");
    label("resume", state.won ? "Fly again" : "Resume");
  }
}
function restart() {
  Object.assign(state, createState());
  paused = false;
  loop.resetAccumulator();
  presenter.reset();
  hud();
}
function pause() {
  if (!state.won) paused = !paused;
  hud();
}
function toggleAuto() {
  autoplay.toggle();
  el("auto").setAttribute("aria-pressed", String(autoplay.enabled));
}
function click(id: string, action: () => void) {
  const button = el(id);
  button.onclick = () => { button.blur(); action(); };
}
click("resume", () => state.won ? restart() : pause());
click("pause", pause);
click("restart", restart);
click("auto", toggleAuto);
click("wide", () => { wide = !wide; el("wide").setAttribute("aria-pressed", String(wide)); });
click("mute", () => { sfx.setMuted(!sfx.muted); label("mute", sfx.muted ? "Sound on" : "Mute"); });
el("auto").setAttribute("aria-pressed", String(autoplay.enabled));
window.addEventListener("keydown", (ev) => {
  if (ev.repeat || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (ev.code === "KeyP" || ev.code === "Escape") pause();
  if (ev.code === "KeyR") restart();
  if (ev.code === "KeyC") el("wide").click();
  if (ev.code === "KeyM") el("mute").click();
  if (ev.code === "Enter" && state.won && !(ev.target instanceof HTMLButtonElement)) restart();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && !paused && !autoplay.enabled && !manual) pause();
});

const copy = <T extends object>(value: T) => ({ ...value });
const presenter = createSnapshotInterpolator<State>({
  snapshot: () => ({ ...state, player: copy(state.player), platforms: state.platforms.map(copy),
    shards: state.shards.map(copy), shots: state.shots.map(copy), boss: state.boss && copy(state.boss) }),
  snap: (a, b) => a.stage !== b.stage || a.falls !== b.falls,
  blend: (a, b, t) => ({
    ...b, time: mixNumber(a.time, b.time, t), player: mixVec3(a.player, b.player, t, copy(b.player)),
    platforms: b.platforms.map((p, i) => mixVec3(a.platforms[i]!, p, t, copy(p))),
    shards: b.shards.map((p, i) => mixVec3(a.shards[i]!, p, t, copy(p))),
    boss: b.boss && a.boss ? mixVec3(a.boss, b.boss, t, copy(b.boss)) : b.boss,
    shots: b.shots.map(p => {
      const old = a.shots.find(q => q.id === p.id);
      return old ? mixVec3(old, p, t, copy(p)) : p;
    })
  })
});
let scripted: Partial<Input> | undefined;
const loop = createFixedStepLoop({
  stepSeconds: 1 / 60, manual, isActive: () => ready && !paused && !state.won,
  step(dt) {
    input.update(dt);
    const jump = input.consume("jump");
    const fire = input.consume("flare");
    const controls = autoplay.step(dt) ?? {
      x: input.axis("x"), z: input.axis("z"), jump: jump || input.held("jump"), run: input.held("run"),
      down: input.held("dive"), fire: fire || input.held("flare")
    };
    const { collected, stage, falls, shotId, won } = state;
    const lit = state.lantern.lit, grounded = state.player.grounded;
    step(state, scripted ? { ...controls, ...scripted } : controls, dt);
    presenter.afterStep();
    if (manual || !navigator.userActivation?.hasBeenActive) return;
    if (state.stage !== stage || state.won !== won || (!lit && state.lantern.lit)) sfx.play("perfect");
    else if (falls !== state.falls) sfx.play("impact");
    else if (collected !== state.collected) sfx.play("pickup");
    else if (state.shotId !== shotId) sfx.play("whoosh", 0.6);
    else if (grounded && state.player.vy > 0) sfx.play("boost", 0.35);
  }
});

const qaState = () => ({ ...state, paused, wide, autoplay: autoplay.diag(), frames });
const qa = installQaHooks<ReturnType<typeof qaState>, Input>("kitewake", {
  ready: () => ready, state: qaState, app: () => app, input,
  stepFrames(n, control) {
    scripted = control;
    try { loop.advance(n); } finally { scripted = undefined; }
    draw(state, wide);
    hud();
  },
  reset: restart
});
app.onFrame(({ dt }) => {
  if (!ready) return;
  touch.update();
  loop.tick(performance.now());
  if (!manual && !paused) autoplay.tick(dt);
  draw(presenter.present(loop, !manual && !paused && !state.won), wide);
  hud();
  safety.sample(++frames);
  beacon.refresh();
});
void app.ready().then(async () => {
  draw(state, wide);
  await warmPrograms(app);
  hud();
  ready = true;
  el("boot-gate").remove();
}).catch((error: unknown) => {
  qa.reportError(error);
  label("boot-gate", "The game could not start. Reload to try again.");
});
window.addEventListener("pagehide", (event) => {
  if (event.persisted) return;
  touch.dispose();
  input.dispose();
  beacon.dispose();
  app.dispose();
}, { once: true });
