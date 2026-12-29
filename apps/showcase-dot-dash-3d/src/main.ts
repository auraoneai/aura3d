/** Glint Courier — circuit-board chase (PRD: docs/prd/dot-dash-3d.md). */
import { audio, createFixedStepLoop, game, installQaHooks } from "@aura3d/engine";
import {
  createAutoplayHarness, createGame, createImpactRig, readAutoplayFlag, warmPrograms
} from "@aura3d/engine/game";
import {
  buildScene, bindApp, syncVisuals, warmTunnelEchoes, wx, wz, cameraPose, setMotionPrefs, tileToScreen,
  CYBER_NEON_LUT, spawnSparkBurst, createActorInterpolator, OX, OZ
} from "./game/world";
import { ARCADE } from "./game/look";
import { registerVfxPack, VFX_KINDS, warmBoardEffects, type VfxPrefs } from "./game/vfx";
import { st, frame, startRun, bootToTitle, evidenceExtra, GHOST_LABEL, GHOST_TINT, AUTOPLAY_RESULTS_SECONDS } from "./game/sim";
import { mountUI, tickUI, isPaused, autoPause } from "./game/hud";
import { FRUIT_LABEL, MAZE_ORDER, type MazeId } from "./game/mazes";
import { createGlintShards, glintBurst, glintTier, GLINT_SHARDS_NODE, PELLET_SHARD, SURGE_SHARD, type GlintEvent } from "./game/glintShards";
import type { DebrisHandle } from "../../showcase-port-shared/settlingDebris";
import { idx, type FruitKind } from "./game/grid";
import { createLoadingProgress } from "../../showcase-port-shared/loading-progress";
import { labAppOptions, readLabFlags } from "../../showcase-port-shared/lab-flags";
import { publishBackendReport } from "../../showcase-port-shared/backend-report";
import "../../showcase-port-shared/quickbar.css";
import "./styles.css";
import { installBlackFrameGuard } from "@aura3d/debug";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";

installBlackFrameGuard();

const params = new URLSearchParams(window.location.search);
const AUTOSTART = params.get("autostart") !== "0";
const PROBE = params.get("probe"); // capture-bisect: "dom" mounts the shell without the engine

if (PROBE === "dom") {
  document.addEventListener("DOMContentLoaded", () => {
    import("./game/hud").then(({ mountUI, tickUI }) => {
      mountUI();
      tickUI();
      (window as unknown as Record<string, unknown>).__AURA3D_DOT_DASH__ = { status: "probe-dom" };
    });
  });
} else {

const inputOptions = {
  actions: {
    up: ["KeyW", "ArrowUp"],
    down: ["KeyS", "ArrowDown"],
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
    dash: ["Space"],
    camera: ["KeyV"],
    reset: ["KeyR"],
    autoplay: ["KeyP"]
  },
  bufferMs: 140
} as const;

const deviceRatio = typeof devicePixelRatio === "number" && devicePixelRatio > 0 ? devicePixelRatio : 1;
const isCoarsePointer = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
const dprParam = Number(params.get("dpr") ?? 0);
const pixelRatioMax = dprParam > 0 ? dprParam : Math.min(isCoarsePointer ? 1.35 : 2, deviceRatio);
const isPageHidden = (): boolean =>
  typeof document !== "undefined" && (document.visibilityState === "hidden" || document.hidden);

const pack = (id: string): string => `/packs/dot-dash-3d/${id}.{format}`;
const g = createGame({
  id: "dot-dash-3d",
  target: "#app",
  pixelRatio: { max: pixelRatioMax, min: 1 },
  // Lab flags ?gamut=p3 (Display-P3 canvas) and ?backend=. WebGPU is the default (backend "auto", WebGL2 fallback kept);
  // AgX tone mapping + exposure 1.02 + dither prevent high-chroma emissive clipping.
  ...(() => {
    const { output, renderer } = labAppOptions(readLabFlags(), { backend: "auto" });
    return {
      output: {
        toneMapping: ARCADE.toneMapping,
        neutralCurve: ARCADE.neutralCurve,
        exposure: ARCADE.exposure,
        dither: true,
        ...(output ?? {})
      },
      ...(renderer ? { renderer } : {})
    };
  })(),
  diagnostics: { overlay: false, performancePanel: false },
  scene: buildScene,
  input: inputOptions,
  hud: { theme: "arcade-neon", widgets: [] },
  touch: {
    preset: "dpad-2btn",
    bindings: {
      "stick.up": "up", "stick.down": "down", "stick.left": "left", "stick.right": "right",
      left: "left", right: "right", jump: "dash", dash: "dash"
    }
  },
  sound: {
    request: { credentials: "omit" },
    cues: {
      // ElevenLabs pack (audio/elevenlabs.spec.json); `{format}` is resolved by the sound engine's Opus/AAC probe.
      // `dot` fires on every pellet: three takes rotated by cueDot().
      dot: { id: "dot", asset: { url: pack("dot-1") }, volume: 0.14 },
      "dot-2": { id: "dot-2", asset: { url: pack("dot-2") }, volume: 0.14 },
      "dot-3": { id: "dot-3", asset: { url: pack("dot-3") }, volume: 0.14 },
      orb: { id: "orb", asset: { url: pack("orb") }, volume: 0.75 },
      ghost: { id: "ghost", asset: { url: pack("ghost") }, volume: 0.8 },
      fruit: { id: "fruit", asset: { url: pack("fruit") }, volume: 0.75 },
      fruitSpawn: { id: "fruitSpawn", asset: { url: pack("fruit-spawn") }, volume: 0.5 },
      death: { id: "death", asset: { url: pack("death") }, volume: 0.8 },
      clear: { id: "clear", asset: { url: pack("clear") }, volume: 0.8 },
      ready: { id: "ready", asset: { url: pack("ready") }, volume: 0.6 },
      dash: { id: "dash", asset: { url: pack("dash") }, volume: 0.55 },
      eyes: { id: "eyes", asset: { url: pack("eyes") }, volume: 0.45 },
      hum: { id: "hum", asset: { url: pack("hum") }, volume: 0.16, loop: true },
      music: { id: "music", asset: { url: pack("music-bed") }, volume: 0.3, loop: true, bus: "music" },
      "music-title": { id: "music-title", asset: { url: pack("music-title") }, volume: 0.3, loop: true, bus: "music" }
    }
  },
  juice: {
    orb: { punch: { fovDeg: 2.4, ms: 300 }, flash: { color: "#45e8ff", peak: 0.22, ms: 320 }, rumble: { weak: 0.5, ms: 220 } },
    ghost: { punch: { fovDeg: 1.8, ms: 200 }, flash: { color: "#ffffff", peak: 0.16, ms: 200 }, rumble: { weak: 0.4, ms: 140 } },
    fruit: { punch: { fovDeg: 1.6, ms: 240 }, flash: { color: "#ffd23d", peak: 0.18, ms: 260 } },
    death: { hitStop: 0.09, shake: 0.6, flash: { color: "#ff4d5e", peak: 0.4, ms: 480 }, rumble: { strong: 0.9, ms: 400 } },
    clear: { punch: { fovDeg: 2.8, ms: 520 }, flash: { color: "#ffd23d", peak: 0.24, ms: 480 }, rumble: { weak: 0.6, ms: 380 } },
    dash: { punch: { fovDeg: 1.6, ms: 190 } },
    ready: { punch: { fovDeg: 1.4, ms: 240 }, flash: { color: "#ffffff", peak: 0.1, ms: 220 } }
  },
  qualityRebuild: { flags: ["game", "materials"] },
  warmUp: () => warmUpBoard(),
  // `?worker=1` (lab, default off): render in a worker; the game loop stays on the main thread. Fallback kept.
  ...(({ worker }) => (worker ? { worker } : {}))(labAppOptions(readLabFlags(), createWorkerRendererWorker)),
  evidence: {
    schema: 1,
    sections: {
      dotDash: () => (window as unknown as Record<string, unknown>).__AURA3D_DOT_DASH__ ?? { status: "unbound" }
    }
  }
});

const app = g.app;
if (isCoarsePointer && !(dprParam > 0)) {
  try { app.setPixelRatio?.(pixelRatioMax); } catch { /* optional */ }
}
let appReady = false;
let disposed = false;
// A1: shared loading/readiness helper drives the engine shell loading progress.
const loading = createLoadingProgress({ shell: g.shell });
loading.set(0.1, "Building board");
const autoplay = createAutoplayHarness({
  enabled: readAutoplayFlag(window.location.search),
  isFinished: () => st.mode === "gameover" || st.mode === "win",
  restartDelay: AUTOPLAY_RESULTS_SECONDS,
  onRestart: () => {
    startRun("quick", st.mode === "win" ? MAZE_ORDER[0]! : st.mazeId);
  }
});
st.autopilot = autoplay.enabled;
bindApp(app);
g.start();
if (isPageHidden()) {
  try { app.pause(); } catch { /* */ }
}

// Remote-capture freeze: stop the production rAF after N ms so headless
// SwiftShader can composite a still frame (see tools/remote-capture.sh).
const FREEZE_MS = Number(params.get("freeze") ?? 0);
let captureFrozen = false;
if (FREEZE_MS > 0) setTimeout(() => {
  if (disposed) return;
  captureFrozen = true;
  try { g.session?.pause?.("user"); } catch { /* */ }
  try { app.pause(); } catch { /* */ }
}, FREEZE_MS);

const rawInput = g.input;
const keysHeld = new Set<string>();
const keysPressed = new Set<string>();
const ACTION_CODES: Record<string, readonly string[]> = {
  up: ["KeyW", "ArrowUp"],
  down: ["KeyS", "ArrowDown"],
  left: ["KeyA", "ArrowLeft"],
  right: ["KeyD", "ArrowRight"],
  dash: ["Space"],
  camera: ["KeyV"],
  reset: ["KeyR"],
  autoplay: ["KeyP"]
};
const onCaptureKeyDown = (e: KeyboardEvent): void => {
  if ((document.activeElement as HTMLElement | null)?.tagName === "INPUT") return;
  if (/^(Key[WASDVRP]|Arrow(Up|Down|Left|Right)|Space)$/.test(e.code)) {
    if (!keysHeld.has(e.code)) keysPressed.add(e.code);
    keysHeld.add(e.code);
    if (e.code === "Space" || e.code.startsWith("Arrow")) e.preventDefault();
  }
};
const onCaptureKeyUp = (e: KeyboardEvent): void => {
  keysHeld.delete(e.code);
};
window.addEventListener("keydown", onCaptureKeyDown, { capture: true });
document.addEventListener("keydown", onCaptureKeyDown, { capture: true });
window.addEventListener("keyup", onCaptureKeyUp, { capture: true });
document.addEventListener("keyup", onCaptureKeyUp, { capture: true });
window.addEventListener("blur", () => {
  keysHeld.clear();
  keysPressed.clear();
  autoPause();
});
document.addEventListener("visibilitychange", () => {
  if (disposed) return;
  if (isPageHidden()) {
    autoPause();
    try { app.pause(); } catch { /* */ }
  } else if (!captureFrozen) {
    try { app.resume(); } catch { /* */ }
  }
});

// Swipe on the board (touch): a flick of 24 px or more queues that direction like a key press (buffered turn).
let swipeFrom: { x: number; y: number; id: number } | null = null;
const SWIPE_CODES = { left: "ArrowLeft", right: "ArrowRight", up: "ArrowUp", down: "ArrowDown" } as const;
const appEl = document.getElementById("app");
appEl?.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse") return;
  swipeFrom = { x: e.clientX, y: e.clientY, id: e.pointerId };
});
appEl?.addEventListener("pointerup", (e) => {
  const from = swipeFrom;
  swipeFrom = null;
  if (!from || from.id !== e.pointerId) return;
  const dx = e.clientX - from.x, dy = e.clientY - from.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
  const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up");
  keysPressed.add(SWIPE_CODES[dir]);
});
appEl?.addEventListener("pointercancel", () => { swipeFrom = null; });

const hasCode = (set: Set<string>, action: string): boolean => {
  const codes = ACTION_CODES[action];
  if (!codes) return false;
  for (const c of codes) if (set.has(c)) return true;
  return false;
};
const consumeCode = (action: string): boolean => {
  const codes = ACTION_CODES[action];
  if (!codes) return false;
  let found = false;
  for (const c of codes) {
    if (keysPressed.has(c)) {
      keysPressed.delete(c);
      found = true;
    }
  }
  return found;
};

const input = {
  held: (a: string) => (rawInput ? rawInput.held(a) : false) || hasCode(keysHeld, a),
  consume: (a: string) => (rawInput ? rawInput.consume(a) : false) || consumeCode(a),
  pressed: (a: string) => (rawInput ? rawInput.pressed(a) : false) || hasCode(keysPressed, a)
};

const eventLog = game.eventLog({ label: "glint courier events", maxEvents: 40 });
mountUI();

// Reduced motion / reduced flash: the session settings, or the OS preference when the session has none.
const motionQuery = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
let vfxPrefs: VfxPrefs = { reducedMotion: false, reducedFlash: false };
// `reducedMotion` is a boolean (a function would always read as true); the rig is rebuilt when the setting changes.
let impactRig = createImpactRig({ reducedMotion: vfxPrefs.reducedMotion });
const syncMotionPrefs = (): void => {
  const session = g.session as unknown as { reducedMotion?: boolean; reducedFlash?: boolean } | undefined;
  const osReduce = motionQuery?.matches === true;
  const next = { reducedMotion: session?.reducedMotion === true || osReduce, reducedFlash: session?.reducedFlash === true || osReduce };
  setMotionPrefs(next);
  // DD47-V1: the preset pack follows the settings (halved counts on reduced motion, no flicker on reduced flash)
  if (next.reducedMotion !== vfxPrefs.reducedMotion || next.reducedFlash !== vfxPrefs.reducedFlash || !vfxRegistered) {
    if (next.reducedMotion !== vfxPrefs.reducedMotion) impactRig = createImpactRig({ reducedMotion: next.reducedMotion });
    vfxPrefs = next;
    vfxRegistered = safeRegister(next);
  }
};
let vfxRegistered = false;
function safeRegister(prefs: VfxPrefs): boolean {
  try { return registerVfxPack(app.effects, prefs); } catch { return false; }
}
/** Fires one pack preset at a tile (effects are optional: a missing runtime never breaks the game). */
function fx(kind: string, x: number, y: number, h = 0.4): void {
  if (!vfxRegistered) return;
  try { app.effects?.burst(kind, [wx(x), h, wz(y)]); } catch { /* effects optional */ }
}
/** Crystal shards left on the board by pickups (glintShards.ts); emptied whenever a board is dealt again. */
const shards = createGlintShards({
  resolve: () => app.nodes?.get(GLINT_SHARDS_NODE) as unknown as DebrisHandle | undefined,
  tier: () => glintTier({ webgpu: app.backend === "webgpu", coarse: isCoarsePointer, low: app.quality?.tier === "low" }),
  reducedMotion: () => vfxPrefs.reducedMotion,
  wallAt: (x, z) => {
    const m = st.maze, tx = Math.round(x - OX), ty = Math.round(z - OZ);
    return tx >= 0 && ty >= 0 && tx < m.width && ty < m.height && m.wall[idx(m.width, tx, ty)] === true;
  }
});
let shardBoard = st.dots;
const scatter = (kind: GlintEvent, x: number, y: number, color: string): void => { shards.burst(glintBurst(kind, [wx(x), 0.35, wz(y)], color)); };
syncMotionPrefs();
motionQuery?.addEventListener?.("change", syncMotionPrefs);
try { (g.session as unknown as { on?(e: "settings", cb: () => void): void }).on?.("settings", syncMotionPrefs); } catch { /* optional */ }

// Score pop-ups: "+200" floats up from the tile that scored (sentry disabled, cache gem).
const popHost = document.getElementById("dd-popups");
function popScore(x: number, y: number, points: number): void {
  if (!popHost) return;
  const at = tileToScreen(x, y);
  if (!at) return;
  const el = document.createElement("div");
  el.className = "dd-pop";
  el.textContent = `+${points}`;
  el.style.left = `${at.x}px`;
  el.style.top = `${at.y}px`;
  popHost.appendChild(el);
  setTimeout(() => el.remove(), 950);
}

// QA hooks (window.__AURA_DOT_DASH_3D__): state for specs and capture tools; `sim()` is the live simulation object.
const hooks = installQaHooks("dot-dash-3d", {
  ready: () => appReady,
  state: () => evidenceExtra(),
  app: () => app,
  begin: () => startRun("quick", "classic"),
  extras: { sim: () => st, pose: () => cameraPose(), sync: () => syncVisuals(0) }
});

// ambient hum loop + music bed — start on first user gesture (audio unlock)
let humStarted = false;
const DOT_TAKES = ["dot", "dot-2", "dot-3"] as const;
let dotTurn = 0;

/** Aura3D 6.4.1 MetaSounds procedural arcade synth DSP graph triggered on pellet, power-orb, fruit & sentry events. */
const arcadeSynthGraph = audio.graph({
  preset: "pluck",
  frequency: 523.25,
  rt60: 0.72,
  gain: 0.58
});
const ARCADE_PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0] as const;
let arcadeSynthRms = 0;
function triggerArcadeSynth(freqHz: number, cutoffHz: number, gain: number): void {
  arcadeSynthGraph.setParam("osc", "frequency", freqHz);
  arcadeSynthGraph.setParam("flt", "frequency", cutoffHz);
  arcadeSynthGraph.setParam("out", "gain", gain);
  arcadeSynthGraph.triggerGate("env", true);
  const block = arcadeSynthGraph.renderBlock();
  arcadeSynthGraph.triggerGate("env", false);
  let sumSq = 0;
  for (let i = 0; i < block.length; i++) sumSq += block[i]! * block[i]!;
  arcadeSynthRms = Math.sqrt(sumSq / Math.max(1, block.length));
}

/** Rotate the pellet takes (deterministic, never the same file twice in a row). */
function cueDot(): void {
  const freq = ARCADE_PENTATONIC_HZ[dotTurn % ARCADE_PENTATONIC_HZ.length]!;
  triggerArcadeSynth(freq, 2600, 0.48);
  g.sound?.cue(DOT_TAKES[dotTurn++ % DOT_TAKES.length]!);
}
/** `music-title` on the title card, `music` everywhere else; looping cues keep one voice, so re-cueing is safe. */
let musicNow: "music" | "music-title" | null = null;
function syncMusic(): void {
  if (!humStarted || !g.sound) return;
  const next = st.mode === "title" ? "music-title" : "music";
  if (next === musicNow) return;
  if (musicNow) g.sound.stopCue?.(musicNow, 500);
  musicNow = next;
  void g.sound.cue(next).catch(() => { musicNow = null; });
}
const tryHum = (): void => {
  if (humStarted) return;
  try { g.sound?.cue("hum"); humStarted = true; } catch { /* audio locked */ }
  syncMusic();
};
document.addEventListener("pointerdown", tryHum, { once: false });
document.addEventListener("keydown", tryHum, { once: false });

// Boot directly into live gameplay by default (autopilot off unless ?autoplay=1 or ?demo=1)
if (AUTOSTART) {
  const mode = params.get("mode");
  const maze = (params.get("maze") ?? "classic") as MazeId;
  startRun(mode === "school" ? "school" : mode === "circuit" ? "circuit" : "quick", maze);
  syncVisuals(0);
  tickUI();
} else {
  // ?autostart=0 opens the title menu (the sim starts in "play" with an empty board otherwise)
  bootToTitle();
  tickUI();
}

// A host can retire the app directly. Stop the game runtime's separate frame
// scheduler before it can step the disposed renderer again.
app.onRenderTermination?.(({ state }) => {
  if (state !== "disposed") return;
  disposed = true;
  appReady = false;
  shards.dispose();
  document.removeEventListener("pointerdown", tryHum);
  document.removeEventListener("keydown", tryHum);
  hooks.uninstall();
  void g.dispose();
});

/** The game's `warmUp`: play, the end of the loading box and the page's ready flag wait for it. */
async function warmUpBoard(): Promise<void> {
  if (disposed) return;
  // Idol wow pass: the courier, hunter and pylon GLBs (about 27 MB, all mounted at boot; hunters parked off-board)
  // stream in after the mount, so their texture upgrades and new program variants used to compile in the first seconds
  // of play (draws skipped: a frozen board). Settle every program, the IBL and every texture upgrade before the loop
  // runs and the loading screen hides (lessons-learned R2).
  loading.set(0.9, "Polishing the board");
  try {
    // Initial placement can race the node registry. Compile against the mounted board.
    syncVisuals(0);
    await warmBoardEffects(app, vfxPrefs, () => disposed, async () => {
      await warmTunnelEchoes(async () => {
        await warmPrograms(app, { environmentTimeoutMs: 20_000, textureTimeoutMs: 30_000, maxFrames: 24 });
        if (disposed) return;
        // A normal board uses the overhead key. A dash or interception adds
        // a point light. Chained interceptions can overlap both a dash
        // and a surge, which uses the three-to-four light shader bucket.
        try {
          await app.precompile?.(undefined, { anticipatedDirectLights: [
            { directional: 1 }, { directional: 1, point: 1 }, { directional: 1, point: 2 }, { directional: 1, point: 4 }
          ] });
        } catch { /* Generated light variants are optional on older renderers. */ }
      }, () => disposed);
    });
  } catch { /* warm-up is best effort; the game still starts */ }
  if (disposed) return;
  loading.done("Ready");
  appReady = true;
  // A2: backend selection + readiness report for diagnostics and capture tools (read-only).
  void publishBackendReport(app as Parameters<typeof publishBackendReport>[0], ((window as unknown as Record<string, unknown>).__AURA3D_DOT_DASH_BACKEND__ = {}) as Record<string, unknown>).catch(() => { /* optional */ });
  if (!vfxRegistered) vfxRegistered = safeRegister(vfxPrefs);
  syncVisuals(0);
  tickUI();
}

let frames = 0;
let lastMode = st.mode;
let lastMaze = st.mazeId;
let humDucked = false;
let simClockMs = 0;

const presenter = createActorInterpolator();

function handleStepEvents(): void {
  const ev = st.events;
  if (ev.dot) {
    cueDot();
    spawnSparkBurst(st.player.px, st.player.py, ARCADE.pellet, 0.68);
    scatter("dot", st.player.px, st.player.py, PELLET_SHARD);
  }
  if (ev.orb) {
    triggerArcadeSynth(261.63, 3400, 0.78);
    g.sound?.cue("orb");
    g.juice?.fire("orb");
    impactRig.trigger({ freezeSeconds: 0.042, trauma: 0.34, fovKickDeg: 2.8 });
    spawnSparkBurst(st.player.px, st.player.py, "#ffb23e", 1.25);
    scatter("orb", st.player.px, st.player.py, SURGE_SHARD);
    fx(VFX_KINDS.surgeRing, st.player.px, st.player.py, 0.3);
  }
  if (ev.ghostEat) {
    triggerArcadeSynth(440 * (1 + Math.min(st.chain, 4) * 0.25), 3800, 0.76);
    g.sound?.cue("ghost");
    g.juice?.fire("ghost");
    impactRig.trigger({ freezeSeconds: 0.055, trauma: 0.44, fovKickDeg: 2.4 });
    const eaten = st.ghosts.find((gh) => gh.id === ev.ghostEat!.ghost);
    if (eaten) {
      fx(VFX_KINDS.shortCircuit, eaten.px, eaten.py, 0.45);
      spawnSparkBurst(eaten.px, eaten.py, "#5ff3ff", 1.35);
      scatter("sentry", eaten.px, eaten.py, GHOST_TINT[eaten.id]);
    }
    eventLog.push({ type: "ghost-eat", label: `${GHOST_LABEL[ev.ghostEat.ghost]} +${ev.ghostEat.points}` });
  }
  if (ev.fruit) {
    triggerArcadeSynth(987.77, 4400, 0.72);
    fx(VFX_KINDS.solderSpark, st.player.px, st.player.py);
    spawnSparkBurst(st.player.px, st.player.py, "#ffd27a", 1.15);
    scatter("fruit", st.player.px, st.player.py, "#ff2e6e");
    impactRig.trigger({ freezeSeconds: 0.025, trauma: 0.2, fovKickDeg: 1.6 });
    g.sound?.cue("fruit");
    g.juice?.fire("fruit");
    eventLog.push({ type: "fruit", label: `${FRUIT_LABEL[ev.fruit.kind as FruitKind]} +${ev.fruit.points}` });
  }
  if (ev.fruitSpawn) g.sound?.cue("fruitSpawn");
  if (ev.dash) {
    g.sound?.cue("dash");
    g.juice?.fire("dash");
    fx(VFX_KINDS.solderSpark, st.player.px, st.player.py, 0.3);
  }
  if (ev.ready) {
    g.sound?.cue("ready");
    presenter.reset();
  }
  if (ev.eyesHome) g.sound?.cue("eyes");
  if (ev.death) {
    g.sound?.cue("death");
    g.juice?.fire("death");
    scatter("death", st.player.px, st.player.py, ARCADE.courier);
    impactRig.trigger({ freezeSeconds: 0.085, trauma: 0.75, fovKickDeg: -2.2 });
    if (vfxRegistered) fx(VFX_KINDS.blownFuse, st.player.px, st.player.py, 0.5);
    else {
      try {
        app.effects?.burst("debris", [wx(st.player.px), 0.5, wz(st.player.py)], { count: 44, speed: 6.2, scale: 0.95, color: "#ff5a6e" });
      } catch { /* effects optional */ }
    }
    eventLog.push({ type: "death", label: `caught @${st.score}` });
  }
  if (ev.clear) { g.sound?.cue("clear"); g.juice?.fire("clear"); }
  if (ev.extraLife) { g.sound?.cue("orb"); eventLog.push({ type: "extra-life", label: `extra life @${st.score}` }); }
  for (const p of ev.points) popScore(p.x, p.y, p.points);
}

const simLoop = createFixedStepLoop({
  stepSeconds: 1 / 60,
  minFrameSeconds: 0.0001,
  maxFrameSeconds: 0.05,
  step(stepSeconds) {
    // P toggles the computer player (autoplay); any direction key hands control back to the player
    if (consumeCode("autoplay")) {
      st.autopilot = autoplay.toggle();
      if (st.autopilot && (st.mode === "gameover" || st.mode === "win")) st.endT = 0;
    }
    frame(stepSeconds, input);
    if (autoplay.enabled !== st.autopilot) autoplay.enabled = st.autopilot;
    keysPressed.clear();
    handleStepEvents();
    presenter.afterStep();
  }
});

app.onFrame(({ dt }) => {
  if (!appReady) return;
  const d = Math.min(Math.max(dt, 1 / 240), 0.05);
  frames++;

  // Advance real-time hit-stop & camera trauma on REAL frame `d`, never frozen simDt.
  const feel = impactRig.step(d);

  if (!isPaused()) {
    if (st.mazeId !== lastMaze) {
      lastMaze = st.mazeId;
      simLoop.resetAccumulator();
      presenter.reset();
    }
    if (!feel.frozen && feel.simDt > 0) {
      simClockMs += feel.simDt * 1000;
      simLoop.tick(simClockMs);
    }
    autoplay.tick(d);

    const blended = presenter.present(simLoop, st.mode === "play" && !feel.frozen);
    if (st.dots !== shardBoard) {
      shardBoard = st.dots;
      shards.clear();
    }
    shards.step(feel.frozen ? 0 : d);
    syncVisuals(d, blended, { shakeOffset: feel.shakeOffset, fovDeltaDeg: feel.fovDeltaDeg });
  }
  if (st.mode !== lastMode) syncMusic();
  lastMode = st.mode;

  // duck the looped hum while the board is paused
  const pausedNow = isPaused();
  if (pausedNow !== humDucked && humStarted) {
    humDucked = pausedNow;
    try { (g.sound as unknown as { setCueLevel?(c: string, l: { volume: number }, ms?: number): void } | undefined)?.setCueLevel?.("hum", { volume: pausedNow ? 0.2 : 1 }, 220); } catch { /* audio optional */ }
  }

  tickUI();

  const w = window as unknown as Record<string, unknown>;
  const payload = {
    status: "live",
    frame: frames,
    paused: isPaused(),
    lutSize: CYBER_NEON_LUT.size,
    audioGraph: { worklet: arcadeSynthGraph.workletProcessorName, rms: +arcadeSynthRms.toFixed(4) },
    ...evidenceExtra(),
    input: { actions: Object.keys(inputOptions.actions), buffered: true }
  };
  w.__AURA3D_DOT_DASH__ = payload;
  w.__gameEvidence = payload;
  const prevEv = (w.__AURA3D_GAME_EVIDENCE__ && typeof w.__AURA3D_GAME_EVIDENCE__ === "object")
    ? (w.__AURA3D_GAME_EVIDENCE__ as Record<string, unknown>)
    : {};
  w.__AURA3D_GAME_EVIDENCE__ = {
    ...prevEv,
    ...payload
  };
});
}
