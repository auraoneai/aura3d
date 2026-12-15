/** Cross Hop — endless lane-hopper showcase (PRD: docs/prd/cross-hop.md). */
import { game, createFixedStepLoop } from "@aura3d/engine";
import { createGame, createGradingLut, createImpactRig, createProceduralSfx, warmPrograms } from "@aura3d/engine/game";
import { buildScene, probeScene, bindApp, step, syncVisuals, stageGameplayResources, st, startRun, evidenceExtra, setPaused, setReducedMotion, setLookMode, setP4Dress, getLookMode, deathEffect, dioramaView, mountSpectators, setCameraImpact, SIM_STEP } from "./game/core";
import { qaCrops } from "./game/qa";
import { modelProgressFraction, modelLabel, MODEL_PROGRESS_CEIL } from "./game/loadingUx";
import { defaultLookFor, p4DressFor } from "./game/look";
import { mountUI, tickUI, setUiSound, setUiHop, type HopAction } from "./game/ui";
import "../../showcase-port-shared/hud-tokens.css";
import "../../showcase-port-shared/quickbar.css";
import { createLoadingProgress } from "../../showcase-port-shared/loading-progress";
import { labAppOptions, parseLabFlags } from "../../showcase-port-shared/lab-flags";
import "./styles.css";
import { installBlackFrameGuard } from "@aura3d/debug";
import { createWorkerRendererWorker } from "@aura3d/engine/worker";

/** ElevenLabs sample pack for this route; `{format}` is resolved by the sound engine's format probe. */
const packUrl = (id: string): string => `/packs/cross-hop/${id}.{format}`;

installBlackFrameGuard();

const params = new URLSearchParams(window.location.search);
// `?autoplay=1` (AUTOPLAY addendum), with `?autopilot=1` and `?demo=1` as aliases: a run starts and the computer hops.
const AUTOPLAY = params.get("autoplay") === "1" || params.get("autopilot") === "1" || params.get("demo") === "1";
const AUTOSTART = params.get("autostart") !== "0";

const inputOptions = {
  actions: {
    up: ["KeyW", "ArrowUp", "Space", "Enter"],
    down: ["KeyS", "ArrowDown"],
    left: ["KeyA", "ArrowLeft"],
    right: ["KeyD", "ArrowRight"],
    reset: ["KeyR"]
  },
  bufferMs: 140
} as const;

const PROBE = params.get("probe") ? parseInt(params.get("probe")!, 10) : 0;

/** CH-15: honour `prefers-reduced-motion` (or `?reducedMotion=1`): no camera shake, FOV punch or screen flash. */
const REDUCED_MOTION = params.get("reducedMotion") === "1" ||
  (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
setReducedMotion(REDUCED_MOTION);
/**
 * GU47 phase 2 (blind panel): the 4.6 look is the default again. A three-judge blind panel preferred the 4.6.2 frames
 * over the tabletop diorama for all seven variants (steep top-down camera, no horizon, haze band, muddy palettes), so
 * the diorama is opt-in through `?look=diorama`; `?look=original` still names the 4.6 look explicitly.
 */
/**
 * GU47 phase 3 (4.7.1): the vivid look (the 4.6 chase camera with a shadowed sun, gradient sky, flat floor and
 * per-theme grade) is the default for the views a blind panel picked over 4.6.2 (`VIVID_DEFAULT_THEMES`, by starting
 * theme). Since phase 6 (4.7.4) that is every theme. `?look=vivid`, `?look=original` and `?look=diorama` force a look.
 */
const THEME_PARAM = params.get("theme");
setLookMode(defaultLookFor(params.get("look"), THEME_PARAM !== null ? parseInt(THEME_PARAM, 10) : null));
setP4Dress(p4DressFor(getLookMode(), THEME_PARAM !== null ? parseInt(THEME_PARAM, 10) : null));
const DIORAMA = getLookMode() === "diorama";
if (DIORAMA) document.body.classList.add("ch-diorama");

type JuiceSpec = { hitStop?: number; shake?: number; punch?: unknown; flash?: unknown; rumble?: unknown };
const JUICE: Record<string, JuiceSpec> = {
  hop: { punch: { fovDeg: 1.4, ms: 130 } },
  coin: { punch: { fovDeg: 1.6, ms: 160 }, flash: { color: "#ffd94a", peak: 0.12, ms: 160 }, rumble: { weak: 0.3, ms: 90 } },
  splat: { hitStop: 0.07, shake: 0.5, flash: { color: "#ff4757", peak: 0.3, ms: 300 }, rumble: { strong: 0.8, ms: 320 } },
  splash: { shake: 0.25, flash: { color: "#4a9fe8", peak: 0.28, ms: 340 }, rumble: { weak: 0.5, ms: 200 } },
  burn: { shake: 0.3, flash: { color: "#ff6a1f", peak: 0.32, ms: 360 }, rumble: { strong: 0.7, ms: 280 } },
  hawk: { shake: 0.4, punch: { fovDeg: 3.4, ms: 380 }, flash: { color: "#1a1a2e", peak: 0.3, ms: 320 }, rumble: { strong: 0.8, ms: 340 } },
  rescue: { punch: { fovDeg: 2.6, ms: 320 }, flash: { color: "#ff9ed2", peak: 0.22, ms: 300 }, rumble: { strong: 0.6, ms: 300 } },
  theme: { punch: { fovDeg: 2, ms: 280 }, flash: { color: "#ffffff", peak: 0.14, ms: 240 } }
};
/** Reduced motion keeps rumble and hit-stop and drops shake, FOV punch and flash. */
function tameJuice(j: Record<string, JuiceSpec>): Record<string, JuiceSpec> {
  const out: Record<string, JuiceSpec> = {};
  for (const [k, v] of Object.entries(j)) {
    const { shake: _s, punch: _p, flash: _f, ...rest } = v;
    out[k] = rest;
  }
  return out;
}

// 5.0.2 lab flags (EXPERIMENTAL, all off by default): ?backend=auto|webgpu, ?gamut=p3 and ?worker=1 (worker rendering,
// main-thread fallback kept). No depth flag is wired. Without a flag `labAppOptions` is `{}` and nothing changes.
const LAB = parseLabFlags(window.location.search);
// WebGPU by default (real-GPU check 2026-11-08: same frame, >= 0.9x WebGL2 fps); ?backend=webgl2 opts out.
const { renderer: labRenderer, output: labOutput, worker: labWorker } = labAppOptions(LAB, { backend: "auto", createWorker: createWorkerRendererWorker });

const coarsePointerQuery = typeof window !== "undefined" && typeof window.matchMedia === "function"
  ? window.matchMedia("(pointer: coarse)")
  : null;

function isCoarseViewport(): boolean {
  if (coarsePointerQuery?.matches) return true;
  return (navigator.maxTouchPoints ?? 0) > 0 && window.innerWidth <= 900;
}

function computeMaxPixelRatio(): number {
  return isCoarseViewport() ? 1.35 : 2;
}

const BROADCAST_CRISP_LUT = createGradingLut("broadcast-crisp", 16);

const g = createGame({
  ...(labRenderer ? { renderer: labRenderer } : {}),
  pixelRatio: { max: computeMaxPixelRatio(), min: 1 },
  output: {
    toneMapping: "neutral",
    neutralCurve: "khronos",
    exposure: 1.0,
    lut: { texture: BROADCAST_CRISP_LUT.texture, size: BROADCAST_CRISP_LUT.size, intensity: 0.24 },
    dither: true,
    ...(labOutput ?? {})
  } as never,
  ...(labWorker ? { worker: labWorker } : {}),
  id: "cross-hop",
  target: "#app",
  diagnostics: { overlay: false, performancePanel: false },
  scene: PROBE > 0 ? () => probeScene(PROBE) : buildScene,
  input: inputOptions,
  // CH47-17: the tabletop HUD theme (Suisse Works, E-J) in the diorama look.
  hud: { theme: DIORAMA ? "tabletop" : "arcade-neon", widgets: [] },
  touch: {
    preset: "lane-swipe",
    bindings: { "swipe-up": "up", "swipe-down": "down", "swipe-left": "left", "swipe-right": "right", tap: "up" }
  },
  sound: {
    cues: {
      // ElevenLabs-made samples (audio/elevenlabs.spec.json, assets/packs/cross-hop). Hop and land fire on
      // every step, so they have numbered variants picked at random (see playCue()).
      hop: { id: "hop", asset: { url: packUrl("hop-1") }, volume: 0.36 },
      "hop-2": { id: "hop-2", asset: { url: packUrl("hop-2") }, volume: 0.36 },
      "hop-3": { id: "hop-3", asset: { url: packUrl("hop-3") }, volume: 0.36 },
      land: { id: "land", asset: { url: packUrl("land-1") }, volume: 0.28 },
      "land-2": { id: "land-2", asset: { url: packUrl("land-2") }, volume: 0.28 },
      coin: { id: "coin", asset: { url: packUrl("coin") }, volume: 0.55 },
      splat: { id: "splat", asset: { url: packUrl("splat") }, volume: 0.75 },
      splash: { id: "splash", asset: { url: packUrl("splash") }, volume: 0.7 },
      burn: { id: "burn", asset: { url: packUrl("burn") }, volume: 0.65 },
      hawk: { id: "hawk", asset: { url: packUrl("hawk") }, volume: 0.75 },
      horn: { id: "horn", asset: { url: packUrl("horn") }, volume: 0.55 },
      rescue: { id: "rescue", asset: { url: packUrl("rescue") }, volume: 0.75 },
      theme: { id: "theme", bus: "music", asset: { url: packUrl("theme") }, volume: 0.55 },
      "run-over": { id: "run-over", bus: "music", asset: { url: packUrl("sting-run-over") }, volume: 0.45 },
      music: { id: "music", bus: "music", loop: true, asset: { url: packUrl("music-bed") }, volume: 0.26 },
      ui: { id: "ui", asset: { url: packUrl("ui") }, volume: 0.4 }
    }
  },
  juice: (REDUCED_MOTION ? tameJuice(JUICE) : JUICE) as never,
  qualityRebuild: { flags: ["game"] },
  evidence: {
    schema: 1,
    sections: {
      crossHop: () => (window as unknown as Record<string, unknown>).__AURA3D_CROSS_HOP__ ?? { status: "unbound" }
    }
  }
});

const app = g.app;
/** Hop and land variants, picked at random so every step does not sound identical. */
function playCue(cue: "hop" | "land"): void {
  // A locked audio context cannot play footsteps. Queuing every hop in an
  // unattended demo otherwise starts stale one-shots at unlock or disposal.
  if (!g.sound?.evidence.unlocked || (st.autopilot && navigator.userActivation?.hasBeenActive === false)) return;
  const k = 1 + Math.floor(Math.random() * (cue === "hop" ? 3 : 2));
  void g.sound?.cue(k === 1 ? cue : (`${cue}-${k}` as "hop-2" | "hop-3" | "land-2"));
}
// A1: feed the engine loading screen from the shared helper (the game's one load promise is `g.ready()`).
const loading = createLoadingProgress({ shell: g.shell });
loading.set(0.05, "Loading Cross Hop");
// 5.8.0 `app.loading`: the bar follows the app's own model loads (items started, loaded, failed) instead of the 5.0.3
// resource-timing watcher. Idol pass: the items are the Idol GLBs the scene mounts (critters, fleet, wheels, river movers,
// trees, hawk); a load counts once it has been fetched and parsed, not just downloaded.
const appLoading = app.loading;
const showModelProgress = (): void => {
  if (!appLoading) return;
  const settled = appLoading.itemsLoaded + appLoading.itemsFailed;
  loading.set(modelProgressFraction(settled, appLoading.itemsTotal), modelLabel(settled, appLoading.itemsTotal));
};
const stopWatchingModels = appLoading?.subscribe({ onStart: showModelProgress, onProgress: showModelProgress, onError: showModelProgress }) ?? (() => undefined);
showModelProgress();
/** Resolves once no model load is in flight (after at least one started, or 2 s with none), or after `capMs` so a slow link never blocks play. */
function idolModelsLoaded(capMs: number): Promise<void> {
  const t0 = performance.now();
  return new Promise((resolve) => {
    const poll = (): void => {
      const waited = performance.now() - t0;
      if (signal.aborted || !appLoading || waited > capMs || (!appLoading.loading && (appLoading.itemsTotal > 0 || waited > 2000))) resolve();
      else setTimeout(poll, 50);
    };
    // First check after a tick: a model added by `mountSpectators` starts loading after the node is added.
    setTimeout(poll, 50);
  });
}
bindApp(app);
g.start();
void g.sound?.cue("music");

const rawInput = g.input;
const uiQueuedUntil: Record<HopAction, number> = { up: 0, down: 0, left: 0, right: 0 };
const input = {
  buffered: (d: string, _w: number) => {
    const key = d as HopAction;
    if (key in uiQueuedUntil && uiQueuedUntil[key] > performance.now()) return true;
    return rawInput ? rawInput.buffered(d) : false;
  },
  consume: (d: string) => {
    const key = d as HopAction;
    if (key in uiQueuedUntil) uiQueuedUntil[key] = 0;
    return rawInput ? rawInput.consume(d) : false;
  }
};

const eventLog = game.eventLog({ label: "cross hop events", maxEvents: 40 });
const impactRig = createImpactRig({ reducedMotion: REDUCED_MOTION });
const procSfx = createProceduralSfx();

const lifetime = new AbortController();
const { signal } = lifetime;
mountUI(document.getElementById("hud") ?? document.body, signal);
setUiSound(() => g.sound?.cue("ui"));
setUiHop((dir) => {
  uiQueuedUntil[dir] = performance.now() + 180;
});

let appReady = false;
app.onRenderTermination?.(({ state }) => {
  if (state !== "disposed") return;
  appReady = false;
  lifetime.abort();
  stopWatchingModels();
});

if (AUTOSTART) {
  st.autopilot = AUTOPLAY;
  const themeParam = params.get("theme");
  startRun(
    params.get("mode") === "tour" ? "tour" : "quick",
    null,
    params.get("seed") ? parseInt(params.get("seed")!, 10) : undefined,
    themeParam !== null ? parseInt(themeParam, 10) : undefined
  );
  syncVisuals(1);
  tickUI();
} else {
  // `?autostart=0` opens on the title menu instead of a run that was never started.
  st.mode = "title";
  tickUI();
}

/** 5.0.3 A1: "Ready" means the first frame is on screen (`app.readiness`), not just that the renderer mounted. Bounded so a hidden tab never stalls the run. */
async function readyForPlay(): Promise<void> {
  await g.ready();
  if (signal.aborted) return;
  // Idol pass (first-seconds fix): every Idol GLB of the first scene and the first seconds of play is mounted by
  // buildScene (the vehicle, wheel, river and tree pools are parked below the floor until used); the diorama look's
  // spectator critters are mounted here too. Wait for their downloads, then settle every program, the HDRI and every
  // texture upgrade before the loop runs (appReady) and the loading screen hides: a draw whose program is still
  // compiling is skipped, which froze the first seconds of play on the clear colour (lessons-learned R2).
  mountSpectators();
  await idolModelsLoaded(30_000);
  if (signal.aborted) return;
  loading.set(MODEL_PROGRESS_CEIL, "Drawing the first frame");
  stopWatchingModels();
  const outcome = await Promise.race([
    app.readiness({ stage: "first-frame" }).catch(() => undefined),
    new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 4000))
  ]);
  if (signal.aborted) return;
  if (outcome && outcome.state === "failed") console.warn(`[cross-hop] first frame not reached: ${outcome.code}`);
  syncVisuals(1);
  const restoreResources = stageGameplayResources();
  try {
    await warmPrograms(app, { environmentTimeoutMs: 20_000, textureTimeoutMs: 30_000, maxFrames: 24 });
  } finally {
    if (!signal.aborted) restoreResources();
  }
}

void loading.track(readyForPlay(), 1, "Ready").then(() => {
  if (signal.aborted) return;
  loading.done("Ready");
  appReady = true;
  syncVisuals(1);
  document.body.dataset.aura3dReady = "true";
}).catch((error: unknown) => {
  if (signal.aborted && error instanceof Error && error.message.startsWith("GAME_DISPOSED_V1:")) return;
  throw error;
});

// CH-E7: hold the run while the tab is hidden or the window loses focus.
document.addEventListener("visibilitychange", () => { if (document.hidden) setPaused(true); }, { signal });
window.addEventListener("blur", () => setPaused(true), { signal });

function syncViewportAndTouch(): void {
  const coarse = isCoarseViewport();
  const dpr = typeof window.devicePixelRatio === "number" && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
  app.setPixelRatio?.(Math.max(1, Math.min(coarse ? 1.35 : 2, dpr)));
  (g as unknown as { touch?: { setVisible?: (v: boolean) => void } }).touch?.setVisible?.(coarse);
  if (appReady) syncVisuals(loop.alpha);
}
window.addEventListener("resize", syncViewportAndTouch, { signal });
window.addEventListener("orientationchange", syncViewportAndTouch, { signal });
window.visualViewport?.addEventListener("resize", syncViewportAndTouch, { signal });
coarsePointerQuery?.addEventListener?.("change", syncViewportAndTouch, { signal });
queueMicrotask(syncViewportAndTouch);

let frames = 0;
let prevDead = false, prevHop = false, prevCoins = 0, prevTheme = 0, prevRescues = 0, prevRailAlert = false, prevNearMisses = 0;

function fireTransitions(): void {
  if (st.hop.active && !prevHop) { playCue("hop"); g.juice.fire("hop"); }
  if (!st.hop.active && prevHop) playCue("land");
  prevHop = st.hop.active;
  if (st.coins !== prevCoins) { if (st.coins > prevCoins) { g.sound?.cue("coin"); g.juice.fire("coin"); } prevCoins = st.coins; }
  if (st.themeIdx !== prevTheme) { g.sound?.cue("theme"); g.juice.fire("theme"); prevTheme = st.themeIdx; }
  // CH-14: rescue pod pickup and the rail horn as a crossing ahead starts its warning.
  if (st.rescues !== prevRescues) { g.sound?.cue("rescue"); g.juice.fire("rescue"); prevRescues = st.rescues; }
  if (st.railAlert && !prevRailAlert) g.sound?.cue("horn");
  prevRailAlert = st.railAlert;
  if (st.nearMisses !== prevNearMisses) {
    if (st.nearMisses > prevNearMisses) {
      impactRig.trigger({ freezeSeconds: 0.052, trauma: 0.24, fovKickDeg: 1.8 });
      procSfx.play("whoosh", 0.92);
      eventLog.push({ type: "near-miss", label: `Near miss #${st.nearMisses} @${st.score}` });
    }
    prevNearMisses = st.nearMisses;
  }
  if (!prevDead && st.dead) {
    const cueMap = { squashed: "splat", flattened: "splat", drowned: "splash", burned: "burn", snatched: "hawk" } as const;
    const c = cueMap[st.dead.kind];
    g.sound?.cue(c);
    g.sound?.cue("run-over");
    g.juice.fire(c);
    if (st.dead.kind === "squashed" || st.dead.kind === "flattened") {
      impactRig.trigger({ freezeSeconds: 0.065, trauma: 0.36, fovKickDeg: 2.3 });
    }
    deathEffect(st.dead.kind, [st.playerCol, 0.6, -st.playerRow * 1.15]);
    eventLog.push({ type: "death", label: `${st.dead.label} @${st.score}` });
  }
  prevDead = !!st.dead;
}

// CH-E1: the run advances in fixed 60 Hz steps (collision is tested every step, whatever the display rate) and is
// drawn between the last two steps (`loop.alpha`). Real frame time drives `impactRig.step(realDt)` so near-miss
// micro-freezes pause sim time without freezing their own countdown.
const loop = createFixedStepLoop({
  stepSeconds: SIM_STEP,
  step: (dt) => { step(dt, input); fireTransitions(); },
  isActive: () => appReady && !st.paused,
  schedule: () => 0,
  cancel: () => undefined
});

let lastBeacon = -Infinity;
let lastWallNow = -1;
let virtualSimMs = 0;
app.onFrame(() => {
  if (!appReady) return;
  frames++;
  const wallNow = performance.now();
  const realDt = lastWallNow < 0 ? SIM_STEP : Math.min(0.1, Math.max(0, (wallNow - lastWallNow) / 1000));
  lastWallNow = wallNow;
  const impact = impactRig.step(realDt);
  setCameraImpact(impact.shakeOffset, impact.fovDeltaDeg);
  virtualSimMs += impact.simDt * 1000;
  loop.tick(virtualSimMs);
  syncVisuals(loop.alpha);
  tickUI();

  // CH-E3: the evidence beacon is rebuilt at most every 250 ms instead of every frame.
  const now = wallNow;
  if (now - lastBeacon < 250) return;
  lastBeacon = now;
  const extra = evidenceExtra();
  (window as unknown as Record<string, unknown>).__AURA3D_CROSS_HOP__ = {
    status: "live",
    frame: frames,
    ...extra,
    input: { actions: Object.keys(inputOptions.actions), buffered: true },
    look: { id: extra.state ? (extra.state as Record<string, unknown>).theme : "title" }
  };
  (window as unknown as Record<string, unknown>).__gameEvidence = (window as unknown as Record<string, unknown>).__AURA3D_CROSS_HOP__;
  // GU47 QA crops for E-I's capture (normalised 0..1, follow the camera): player, river, sky band, bottom band.
  const qa = ((window as unknown as Record<string, unknown>).__AURA_QA__ ??= {}) as Record<string, unknown>;
  qa.crops = qaCrops(DIORAMA ? dioramaView.bandCenter : 0.62, DIORAMA);
});
