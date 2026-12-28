/**
 * Provider-neutral PRD-09 C-24 implementation, bound by each entry.
 *
 * - Session time delegates to `app.time` when a C-23 controller is mounted,
 *   else a local `StubTimeController` advanced once per real frame.
 * - Capture context comes from the URL once (captureFromUrl); scene snapshots
 *   authored at createGame/setScene feed the look signature.
 * - Beacon (`__AURA3D_GAME__`) and the lazy evidence channel
 *   (`__AURA3D_GAME_EVIDENCE__[route]`) install only in DOM contexts.
 */

import type {
  normalizeSceneSnapshot,
  StubTimeController,
  createGameAudio,
  bindFeelSound,
  AuraApp,
  AuraAppTarget,
  AuraCreateGameAppOptions,
  AuraSceneBuilder,
  AuraSceneSnapshot,
  AuraTimeController,
  CaptureContext,
  CreateGameOptions,
  Game,
  GameScenario,
  TransitionSpec,
  GameAppRuntime,
  GameAudio,
  GameAudioOptions,
  Hud,
  TouchControls
} from "@aura3d/engine/v5/internal";
type MountedRuntime = GameAppRuntime<AuraApp>;
type RuntimeInput = NonNullable<MountedRuntime["input"]>;
type GameAppFactory = (target: AuraAppTarget, options: AuraCreateGameAppOptions) => MountedRuntime;
import { GameSessionImpl } from "./session/GameSession";
import { awaitGamePresentedDraw } from "./session/presented";
import { attachSessionLifecycle, type LifecycleSound } from "./session/lifecycle";
import { createAccessibility } from "./session/accessibility";
import { captureFromUrl } from "./capture/captureFromUrl";
import { lookSignature, type LookSource } from "./capture/lookSignature";
import { installGameBeacon } from "./evidence/beacon";
import { installEvidenceChannel, createPerfRing, type EvidenceChannelContract, type EvidenceSectionCollect } from "./evidence/channel";
import { GameShellImpl, GameHudImpl } from "./components";
import { createPoolFxLayer, withFxPool, type PoolFxLayer, type PoolNodeHandle } from "./juice/fxPoolLayer";
import { mountHud } from "./hud/HudKit";
import { mountTouchControls, type TouchControlsOptions } from "./touch/TouchControls";
import { createJuice, type Juice, type JuiceCamera, type JuiceEventMap } from "./juice/Juice";
import type { HudDocument, HudElement } from "./hud/dom";
import { createOverlayDriver } from "./juice/overlay";
import { wireContextLoss, type DeviceLossApp } from "./shell/contextLoss";
import { domTransitionDriver } from "./shell/transition";
import { createRumbleDriver } from "./juice/rumble";
import { createTweenEngine } from "./juice/tween";
import {
  createDeterministicReplayer,
  createInputRecorder,
  parseReplayRecording,
  type GameReplayEvent,
  type GameReplayFrameSource,
  type GameReplayRealtimePromise,
  type GameReplayRecorder,
  type GameReplayRecording,
  type GameReplayResult,
  type GameReplayStepContext
} from "./replay/DeterministicReplay";


const currentUrl = (): URL | undefined =>
  typeof location !== "undefined" ? new URL(location.href) : undefined;

const currentRoute = (id: string): string =>
  typeof location !== "undefined" ? location.pathname || id : id;

/** Wait for both the timer and the next paint, with a cancellable owner. */
function sleepThroughPaint(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let frame: number | undefined;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      resolve();
    };
    const abort = (): void => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      if (frame !== undefined && typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame);
      signal?.removeEventListener("abort", abort);
      const error = new Error("Transition wait cancelled.");
      error.name = "AbortError";
      reject(signal?.reason ?? error);
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    if (settled) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (settled) return;
      if (typeof requestAnimationFrame === "function") frame = requestAnimationFrame(finish);
      else finish();
    }, ms);
  });
}

/** Options passed to `game.record(options)` on a `Prd09Game` instance. */
export interface GameRecordMethodOptions {
  readonly fixedDt?: number;
  readonly seed?: number;
  readonly target?: EventTarget | null;
  readonly keyTarget?: EventTarget | null;
  readonly attachDom?: boolean;
  /** Subscribe to the game's frame loop automatically (default `true`). */
  readonly autoAdvance?: boolean;
  readonly app?: GameReplayFrameSource;
  readonly createdAt?: string;
}

/** Options passed to `game.replay(recording, options)` on a `Prd09Game` instance. */
export interface GameReplayMethodOptions {
  /** Call `game.reset()` before starting playback (default `true`). */
  readonly resetBeforeReplay?: boolean;
  /** Playback speed multiplier for realtime playback (default `1`). */
  readonly speed?: number;
  /** Synchronous per-frame simulation callback (runs via `runHeadless`). */
  readonly step?: (ctx: GameReplayStepContext) => unknown;
  /** Run synchronously via `runHeadless` without waiting on realtime frames. */
  readonly headless?: boolean;
  /** Invoked for every replayed input event as its frame arrives. */
  readonly onEvent?: (event: GameReplayEvent) => void;
  /** Invoked on each replayed frame during realtime playback. */
  readonly onFrame?: (ctx: GameReplayStepContext) => unknown;
  /** State getter sampled at checkpoint frames during realtime playback. */
  readonly getState?: () => unknown;
  /** Optional DOM target receiving synthetic KeyboardEvent / PointerEvent dispatch. */
  readonly target?: EventTarget | null;
  /** Optional override for the frame source used during realtime playback. */
  readonly app?: GameReplayFrameSource;
}

/**
 * The game object `createGame` returns: the engine contract's `Game` (app, session, shell, HUD, touch, fx,
 * capture, juice, sound) plus the runtime driver, the input controller, a look signature, deterministic replay
 * (`record()` / `replay()`), and `reset()`.
 */
export interface Prd09Game<TCue extends string, TEvent extends string> extends Game<TCue, TEvent> {
  /** SHA-256 look signature over the last authored snapshot. */
  lookSignature(): Promise<string>;
  /** The canonical look manifest input the signature hashes. */
  lookSource(): LookSource;
  /** The mounted session implementation (also `game.session`). */
  readonly sessionImpl: GameSessionImpl;
  /** The mounted app runtime (the driver `game.ready()` waits on). */
  readonly runtime: MountedRuntime;
  /** The mounted input controller when `options.input` was provided. */
  readonly input: RuntimeInput | undefined;
  /** The juice driver built from `options.juice` (juice.define event map). */
  readonly juice: Juice<TEvent>;
  /** The C-25 audio facade when `options.sound` was provided. */
  readonly sound?: GameAudio<TCue>;
  /**
   * Start a deterministic input & checkpoint recording tied to this game's `id`, `session.seed`,
   * frame loop, and canvas DOM events. Automatically stopped on `game.dispose()`.
   */
  record(options?: GameRecordMethodOptions): GameReplayRecorder;
  /**
   * Deterministically replay a recorded session (object or serialized JSON string).
   * Resets the game first unless `options.resetBeforeReplay === false`.
   */
  replay(recording: GameReplayRecording | string, options?: GameReplayMethodOptions): Promise<GameReplayResult>;
  /**
   * Reset game-owned particles, tweens and hit-stops, then run `onReset`.
   * The runtime is suspended during the callback and resumed only when it was
   * running beforehand and the session is not paused. Scene/node, physics,
   * input, HUD, replay, global time and audio state remain owned by the app;
   * restore them in `onReset`. Independently requested hit-stops remain active.
   * A custom time
   * controller without the optional owner-aware stop methods cannot cancel
   * its delegated global stops on reset.
   * A failing callback does not undo the cleanup.
   * A second reset while one is in flight rejects with GAME_RESET_IN_PROGRESS_V1.
   */
  reset(): Promise<void>;
}

/**
 * Games keep their loop on the main thread. A `worker` with `createWorker` renders the game in that worker (K2: frame
 * callbacks run on the main thread and node changes reach the worker once per frame). `fallback: "main-thread"` alone
 * (the shared lab-flag fragment) is accepted and runs on the main thread. Returns the option to forward, if any.
 */
export function assertGameWorkerRequest(worker: CreateGameOptions<string, string>["worker"]): NonNullable<CreateGameOptions<string, string>["worker"]> | undefined {
  if (worker === undefined) return undefined;
  if (typeof worker?.createWorker === "function") return worker;
  if (worker.fallback === "main-thread") return undefined;
  const error = new Error(
    'createGame worker rendering needs worker.createWorker (a dedicated render worker). Pass worker: { fallback: "main-thread" } to run the game on the main thread.'
  ) as Error & { code: string };
  error.name = "AuraWorkerError";
  error.code = "worker-unsupported";
  throw error;
}

/** createGame options plus the PRD-09 scenario registry (§7.4) and the
 * createGameApp fields a route already owns (input/loop/physics/diagnostics). */
export type Prd09CreateGameOptions<TCue extends string, TEvent extends string> =
  Omit<CreateGameOptions<TCue, TEvent>, "target" | "touch"> & Omit<AuraCreateGameAppOptions, "scene" | "worker"> & {
    /** AuraAppTarget — element, canvas, or CSS selector (unlike the narrower contract type). */
    readonly target: AuraAppTarget;
    readonly touch?: TouchControlsOptions;
    readonly scenarios?: Readonly<Record<string, GameScenario>>;
    /** Wired into the session lifecycle (suspend/dispose/unlock on tab events). */
    readonly soundAdapter?: LifecycleSound;
    /** Route evidence sections + legacy global aliases (C-24 §6.5).
     * In window contexts, `__AURA3D_GAME__` is reserved and cannot be an alias. */
    readonly evidence?: EvidenceChannelContract;
    /**
     * Restore application-owned run state after game-owned effects are cleared.
     * The signal aborts on disposal; asynchronous callbacks must stop their own
     * work when aborted. Scene transitions that wait for presentation must not
     * be awaited here because the runtime is suspended until this returns.
     */
    readonly onReset?: (game: Prd09Game<TCue, TEvent>, context: { readonly signal: AbortSignal }) => void | Promise<void>;
    /**
     * Work to finish before play starts, such as `warmPrograms(app)`. It runs once, from the first `start()` or `ready()`,
     * as soon as the renderer is mounted. Until it settles and two frames in a row then draw with every shader compiled
     * (waiting for shaders at most 5 s), the game stays in `"loading"`, `ready()` stays pending and the page is not marked
     * ready. Set the first scene up before it returns. A failure is logged and play starts anyway; the signal aborts when
     * the game is disposed. Without this option play starts at the first complete frame.
     */
    readonly warmUp?: (game: Prd09Game<TCue, TEvent>, context: { readonly signal: AbortSignal }) => unknown;
  };

/** Structural form of the engine's entry-scoped physics access. */
export interface GamePhysicsWorldAccess {
  preload(): Promise<void>;
  requireReady(): unknown;
}

/** An entry supplies its own access-bound app factory without using a global slot. */
export type GameAppWithPhysicsWorldAccess<TAccess extends GamePhysicsWorldAccess> = (
  access: TAccess,
  target: AuraAppTarget,
  options: AuraCreateGameAppOptions
) => MountedRuntime;

/** Solver-independent functions supplied by each entry. */
export interface GameImplementationBindings {
  readonly normalizeSceneSnapshot: typeof normalizeSceneSnapshot;
  readonly StubTimeController: typeof StubTimeController;
  readonly createGameAudio: typeof createGameAudio;
  readonly bindFeelSound: typeof bindFeelSound;
}

/** @internal Bind a game instance to the app factory and physics access of its entry. */
export function createGameImplWithPhysicsWorldAccess<
  TAccess extends GamePhysicsWorldAccess,
  TCue extends string,
  TEvent extends string
>(
  access: TAccess,
  createGameAppWithAccess: GameAppWithPhysicsWorldAccess<TAccess>,
  bindings: GameImplementationBindings,
  options: Prd09CreateGameOptions<TCue, TEvent>
): Prd09Game<TCue, TEvent> {
  return createGameImplWithGameApp((target, appOptions) => createGameAppWithAccess(access, target, appOptions), bindings, options);
}

export function createGameImplWithGameApp<TCue extends string, TEvent extends string>(
  createGameAppForEntry: GameAppFactory,
  bindings: GameImplementationBindings,
  options: Prd09CreateGameOptions<TCue, TEvent>
): Prd09Game<TCue, TEvent> {
  // A channel alias installs after the beacon. Letting it claim the same key
  // would shadow that beacon and later restore it after the owner is disposed.
  if (typeof window !== "undefined" && options.evidence?.legacyGlobals?.includes("__AURA3D_GAME__")) {
    throw new Error('EVIDENCE_CHANNEL_RESERVED_ALIAS_V1: "__AURA3D_GAME__" is reserved for the game beacon.');
  }
  const { normalizeSceneSnapshot, StubTimeController, createGameAudio, bindFeelSound } = bindings;
  const capture: CaptureContext = captureFromUrl(currentUrl());
  const fallbackTime = new StubTimeController();
  const session = new GameSessionImpl({ seed: capture.seed ?? 0, time: fallbackTime });

  // §6.7: every game scene carries the hidden FX pool nodes (one instanced
  // node per GameFxKind) so `fx.burst` / juice `fx` presets render.
  const authoredScene = withFxPool(normalizeSceneSnapshot(
    options.scene() as AuraSceneBuilder | AuraSceneSnapshot
  ));
  let lookSource: LookSource = authoredScene as unknown as LookSource;

  const {
    id: _id, target: _target, layout: _layout, hud: _hud, touch: _touch, sound: _sound,
    juice: _juice, scenarios: _scenarios, soundAdapter, evidence: _evidence, onReset: _onReset, warmUp,
    worker,
    ...appOptions
  } = options;
  const renderWorker = assertGameWorkerRequest(worker);
  let warmed = !warmUp;
  let releaseRouteReady: (() => void) | undefined;
  const routeReadyAfter = warmUp ? new Promise<void>((resolve) => { releaseRouteReady = resolve; }) : undefined;
  const runtime = createGameAppForEntry(options.target, {
    ...appOptions,
    ...(routeReadyAfter ? { routeReadyAfter } : {}),
    ...(renderWorker ? { worker: { createWorker: renderWorker.createWorker!, ...(renderWorker.fallback ? { fallback: renderWorker.fallback } : {}), ...(renderWorker.disposeTimeoutMs !== undefined ? { disposeTimeoutMs: renderWorker.disposeTimeoutMs } : {}) } } : {}),
    diagnostics: {
      overlay: false,
      performancePanel: false,
      ...(typeof options.diagnostics === "object" ? options.diagnostics : {})
    },
    scene: authoredScene,
    qualityRebuild: options.qualityRebuild as { flags?: readonly string[] }
  });
  const app = runtime.app;
  // Delegate to the real controller when one is mounted on the app.
  if ((app as { time?: AuraTimeController }).time !== undefined) {
    session.bindTimeController((app as { time?: AuraTimeController }).time!);
  }

  const accessibility = createAccessibility(options.id);
  session.setAccessibility(accessibility.values);
  const accessibilityUnsub = accessibility.onChange((v) => session.setAccessibility(v));

  const hasDom = typeof document !== "undefined" && typeof window !== "undefined";

  let disposed = false;
  const disposedError = () => new Error("GAME_DISPOSED_V1: This game has been disposed; create a new game to continue.");
  const assertAlive = () => { if (disposed) throw disposedError(); };
  let signalDisposed!: () => void;
  const disposedSignal = new Promise<void>((resolve) => { signalDisposed = resolve; });
  const whileAlive = <T>(promise: Promise<T>): Promise<T> => Promise.race([
    promise,
    disposedSignal.then(() => { throw disposedError(); })
  ]);

  const makeFxLayer = () => createPoolFxLayer({
    node: (name) => {
      try {
        return app.nodes.get(name) as unknown as PoolNodeHandle | undefined;
      } catch {
        return undefined;
      }
    },
    seed: capture.seed ?? 1
  });
  let ownedFx = makeFxLayer();
  // Keep the public object stable while replacing its particle pool on scene
  // reset. A scene swap must not resurrect particles or stale node handles.
  const fx: PoolFxLayer = {
    get backend() { return ownedFx.backend; },
    get liveCount() { return disposed ? 0 : ownedFx.liveCount; },
    burst(kind, position, options) { assertAlive(); ownedFx.burst(kind, position, options); },
    trail() {
      assertAlive();
      throw new Error("GAME_FX_TRAIL_UNSUPPORTED_V1: The game primitive-pool backend does not render trails. Use a supported particle-pass effect instead.");
    },
    tick(dt) { if (!disposed) ownedFx.tick(dt); },
    reset() { assertAlive(); ownedFx = makeFxLayer(); }
  };

  // §7.7 HUD (mountHud) + §6.11 touch controls mount only in DOM contexts;
  // node/test contexts keep the contract stubs. `target` may be a selector,
  // so the HUD/touch root resolves to the element when one is found.
  const targetEl = hasDom
    ? (typeof options.target === "string"
      ? (document.querySelector(options.target) as HTMLElement | null)
      : options.target instanceof HTMLElement ? options.target : null)
    : null;

  // Canvas descendants are fallback content, not visible overlays. Mount the
  // results screen beside a canvas; container targets use the same root as
  // HUD/touch. A null target has no mounted UI, even if a document exists.
  const canvasTarget = targetEl?.tagName.toLowerCase() === "canvas" ? targetEl : null;
  const resultsRoot = canvasTarget
    ? () => canvasTarget.parentElement as unknown as HudElement | null
    : targetEl as unknown as HudElement | null;

  // §6.2 loading transition: a DOM `.a3g-overlay` (opacity 0 at idle) fades to
  // opaque, the scene swaps, and it fades back only after the runtime presents
  // the new scene's first frame. The fade-out sleep adds one frame so the CSS
  // opacity transition has settled at 1 before the swap.
  const transitionOverlay = hasDom ? createTransitionOverlay() : null;
  const shell = new GameShellImpl(
    session,
    transitionOverlay
      ? domTransitionDriver(transitionOverlay as unknown as HudElement, {
        firstPresentedFrame: (wait) => runtime.firstPresentedFrame(wait).then(() => undefined),
        sleep: (ms, wait) => sleepThroughPaint(ms, wait?.signal)
      })
      : undefined,
    resultsRoot
      ? {
        doc: document as unknown as HudDocument,
        root: resultsRoot,
        canvas: canvasTarget ? canvasTarget as unknown as HudElement : undefined
      }
      : undefined
  );
  const hudRootEl = hasDom ? (targetEl ?? document.body) : null;
  let hudViewportW = 0;
  let hudViewportH = 0;
  let hudViewportObserver: ResizeObserver | null = null;
  if (hudRootEl) {
    const syncHudViewport = () => {
      const r = hudRootEl.getBoundingClientRect?.();
      if (r && r.width > 0 && r.height > 0) {
        hudViewportW = r.width;
        hudViewportH = r.height;
      } else if (typeof window !== "undefined") {
        hudViewportW = window.innerWidth || 0;
        hudViewportH = window.innerHeight || 0;
      }
    };
    syncHudViewport();
    if (typeof ResizeObserver !== "undefined" && typeof Element !== "undefined" && hudRootEl instanceof Element) {
      try {
        hudViewportObserver = new ResizeObserver((entries) => {
          const cr = entries[0]?.contentRect;
          if (cr && cr.width > 0 && cr.height > 0) {
            hudViewportW = cr.width;
            hudViewportH = cr.height;
          } else {
            syncHudViewport();
          }
        });
        hudViewportObserver.observe(hudRootEl);
      } catch {
        hudViewportObserver = null;
      }
    }
  }

  const projectWorldForHud = (
    world: readonly [number, number, number] | { readonly x: number; readonly y: number; readonly z: number }
  ): readonly [number, number] | null => {
    const wx = Array.isArray(world) ? world[0] : (world as { readonly x: number }).x;
    const wy = Array.isArray(world) ? world[1] : (world as { readonly y: number }).y;
    const wz = Array.isArray(world) ? world[2] : (world as { readonly z: number }).z;
    const projApp = app as unknown as {
      camera?: { evidence?: () => { viewProjection?: readonly number[] } };
      viewProjection?: () => ArrayLike<number>;
    };
    const camVp = projApp.camera?.evidence?.().viewProjection;
    const m: ArrayLike<number> | undefined =
      camVp && camVp.length >= 16 ? camVp : projApp.viewProjection?.();
    if (!m || m.length < 16) return null;
    const cw = m[3]! * wx + m[7]! * wy + m[11]! * wz + m[15]!;
    if (!(cw > 1e-6)) return null;
    const vw = hudViewportW > 0 ? hudViewportW : (typeof window !== "undefined" ? window.innerWidth || 1 : 1);
    const vh = hudViewportH > 0 ? hudViewportH : (typeof window !== "undefined" ? window.innerHeight || 1 : 1);
    const ndcX = (m[0]! * wx + m[4]! * wy + m[8]! * wz + m[12]!) / cw;
    const ndcY = (m[1]! * wx + m[5]! * wy + m[9]! * wz + m[13]!) / cw;
    return [(ndcX * 0.5 + 0.5) * vw, (-ndcY * 0.5 + 0.5) * vh];
  };

  const hud: Hud = hasDom && options.hud
    ? (mountHud(
      {
        root: hudRootEl as unknown as HudElement,
        doc: document as unknown as HudDocument,
        project: projectWorldForHud
      },
      options.hud as Parameters<typeof mountHud>[1]
    ) as unknown as Hud)
    : new GameHudImpl();

  // §6.11: touch controls need an input sink. No route passes `input` (all 18
  // v2 boots set `touch` only), so without this the controls never mounted
  // and mobile players got no on-screen controls. Declare each bound action
  // with no keys; the controls drive them through `setAction`.
  const touchInput: RuntimeInput | undefined = runtime.input
    ?? (hasDom && options.touch
      ? runtime.inputController({
        actions: Object.fromEntries(Object.values(options.touch.bindings).map((action) => [action, []]))
      })
      : undefined);

  const isCoarsePointer = (): boolean => {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      try {
        if (window.matchMedia("(pointer: coarse)").matches) return true;
      } catch { /* ignore */ }
    }
    if (typeof navigator !== "undefined" && typeof navigator.maxTouchPoints === "number" && navigator.maxTouchPoints > 0) {
      return true;
    }
    return false;
  };

  const touch: TouchControls | null = hasDom && options.touch && touchInput
    ? mountTouchControls(
      touchInput,
      {
        preset: options.touch.preset,
        bindings: options.touch.bindings,
        show: options.touch.show ?? options.touch.visible,
        haptics: options.touch.haptics,
        scale: options.touch.scale
      },
      {
        doc: document as unknown as HudDocument,
        root: hudRootEl as unknown as HudElement,
        coarsePointer: isCoarsePointer
      }
    )
    : null;

  // C-25: options.sound is a GameAudioOptions<TCue> cue map; the facade owns
  // the browser context and is threaded through the session lifecycle so tab
  // suspend/visibility pauses and disposes it with the game.
  const audioOptions = options.sound as GameAudioOptions<TCue> | undefined;
  const audio: GameAudio<TCue> | undefined =
    !options.soundAdapter && audioOptions
      ? createGameAudio<TCue>({
        ...audioOptions,
        browserContext: audioOptions.browserContext ??
          (hasDom && audioOptions.context === undefined && audioOptions.createContext === undefined),
        qualityRebuild: { flags: options.qualityRebuild?.flags }
      })
      : undefined;
  // Q-09-6 (#213): lane-08 listener glue — the audio listener tracks the
  // PRESENTED camera pose once per frame via bindFeelSound.
  const feelSoundDetach =
    audio !== undefined
      ? bindFeelSound(app as never, audio as never)
      : undefined;
  let soundDisposal: Promise<void> | undefined;
  let mutedBeforeSuspend: boolean | undefined;
  const disposeSound = (): Promise<void> => {
    if (!soundDisposal) {
      try {
        soundDisposal = Promise.resolve(options.soundAdapter ? options.soundAdapter.dispose() : audio?.dispose()).then(() => undefined);
      } catch (error) {
        soundDisposal = Promise.reject(error);
      }
    }
    return soundDisposal;
  };
  const lifecycleSound: LifecycleSound | undefined = options.soundAdapter || audio ? {
    suspend: () => {
      if (options.soundAdapter) options.soundAdapter.suspend();
      else if (audio) {
        if (mutedBeforeSuspend === undefined) mutedBeforeSuspend = audio.evidence.muted;
        audio.setMuted(true);
      }
    },
    dispose: () => { void disposeSound().catch(() => undefined); },
    unlock: () => { if (options.soundAdapter) options.soundAdapter.unlock?.(); else void audio?.unlock(); }
  } : undefined;

  // iOS Safari / mobile gesture audio unlock: capture-phase listener on first
  // pointerdown / touchend / keydown that detaches once AudioContext is running
  // and re-arms automatically if WebKit interrupts/suspends the context.
  const detachGestureAudioUnlock = (() => {
    if (!lifecycleSound || typeof window === "undefined" || typeof window.addEventListener !== "function") {
      return () => {};
    }
    const GESTURE_EVENTS = ["pointerdown", "touchend", "keydown"] as const;
    let armed = false;
    const disarm = () => {
      if (!armed) return;
      armed = false;
      for (const type of GESTURE_EVENTS) {
        window.removeEventListener(type, onGesture, true);
      }
    };
    const onGesture = () => {
      if (disposed) { disarm(); return; }
      if (options.soundAdapter) {
        options.soundAdapter.unlock?.();
        disarm();
        return;
      }
      if (audio) {
        void audio.unlock().then((ev) => {
          if (ev.unlocked) disarm();
        }).catch(() => undefined);
      }
    };
    const arm = () => {
      if (armed || disposed) return;
      if (audio && audio.evidence.unlocked) return;
      armed = true;
      for (const type of GESTURE_EVENTS) {
        window.addEventListener(type, onGesture, { capture: true, passive: true });
      }
    };
    arm();
    const unsubAudioState = (audio as { onStateChange?: (cb: (state: string, isUnlocked: boolean) => void) => () => void } | undefined)
      ?.onStateChange?.((_state, isUnlocked) => {
        if (isUnlocked) disarm();
        else arm();
      });
    const onVisReturn = () => {
      if (disposed) return;
      if (typeof document !== "undefined" && document.visibilityState === "visible" && audio && !audio.evidence.unlocked) {
        arm();
      }
    };
    if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
      document.addEventListener("visibilitychange", onVisReturn);
    }
    return () => {
      disarm();
      unsubAudioState?.();
      if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
        document.removeEventListener("visibilitychange", onVisReturn);
      }
    };
  })();

  let firstFrameAt: number | null = null;
  let scenarioStarted = false;
  // Scene revision counter for the §15 test hook's presentLog.sceneId.
  let sceneRevision = 0;
  const armFirstPresented = () => {
    void runtime.firstPresentedFrame().then(async () => {
      if (disposed) return;
      if (firstFrameAt === null) {
        firstFrameAt = Date.now();
        beacon.refresh();
      }
      // Scenario setup runs after the first presented frame (§7.4).
      if (!scenarioStarted && capture.mode === "scenario" && capture.scenario !== undefined) {
        scenarioStarted = true;
        const scenario = options.scenarios?.[capture.scenario];
        await scenario?.setup(game);
      }
    }).catch((error: unknown) => { if (!disposed) console.error("GAME_FIRST_FRAME_FAILED", error); });
  };
  armFirstPresented();

  const perfRing = createPerfRing();
  // §17 (16.1-8) CPU span: `performance.now()` around the session tick, last
  // 600 frames, read only through the opted-in `spans` evidence section.
  const SPAN_CAP = 600;
  const sessionSpans = new Float32Array(SPAN_CAP);
  let spanHead = 0;
  let spanCount = 0;
  const now = (): number => (typeof performance !== "undefined" ? performance.now() : Date.now());
  // Session time delegates per real frame: dt flowing through the loop is
  // real time; the controller returns the scaled dt routes should simulate on.
  // §15 juice envelopes run on the presented-frame clock, not wall time: the
  // overlay advances by each frame's dt and re-writes inside the frame, so a
  // flash decays over the frames that show it (real dt under rAF; exactly the
  // stepped dt under `__AURA3D_GAME_TEST__.stepFrames`, which runs frames
  // faster than wall time and would otherwise never see the 200 ms decay).
  let overlayClock = 0;
  const overlayFrameCallbacks = new Set<() => void>();
  const tweens = createTweenEngine();
  const advanceSessionTick = (dt: number) => {
    const t0 = now();
    const activeDt = session.paused ? 0 : dt;
    session.tick(activeDt);
    sessionSpans[spanHead] = now() - t0;
    spanHead = (spanHead + 1) % SPAN_CAP;
    spanCount = Math.min(spanCount + 1, SPAN_CAP);
    perfRing.record(dt * 1000);
    overlayClock += Math.max(0, dt);
    const scaledDt = session.paused ? 0 : session.scaledDt(activeDt);
    (touch as (TouchControls & { update?: () => void }) | null)?.update?.();
    tweens.tick(dt, scaledDt);
    fx.tick(scaledDt);
    if (overlayFrameCallbacks.size > 0) {
      const due = [...overlayFrameCallbacks];
      overlayFrameCallbacks.clear();
      for (const cb of due) cb();
    }
  };
  const detachFrame = runtime.onFrame((frame) => {
    if (frame.dt === 0 && typeof (runtime as { onTick?: unknown }).onTick === "function") return;
    advanceSessionTick(frame.dt);
  });
  const detachZeroSubstepTick =
    (runtime as { onTick?: (cb: (tick: { readonly realDt: number; readonly substeps: number }) => void) => () => void })
      .onTick?.((tick) => {
        // During hitStop or slowMo sub-frames where 0 simulation substeps run,
        // advance session real-time timers so hitStop/slowMo decay on real time.
        if (tick.substeps === 0 && tick.realDt > 0) {
          advanceSessionTick(tick.realDt);
        }
      });

  const spanSamples = (): number[] => {
    const out: number[] = [];
    const start = spanCount < SPAN_CAP ? 0 : spanHead;
    for (let i = 0; i < spanCount; i += 1) out.push(sessionSpans[(start + i) % SPAN_CAP]);
    return out;
  };

  // 09-MIG look signature for the opted-in `look` evidence section: hashed
  // asynchronously on first read per scene revision; later reads return it.
  let look: { revision: number; signature: string | null; error: string | null } | null = null;
  const lookSection = () => {
    const revision = sceneRevision;
    if (look === null || look.revision !== revision) {
      const pending = { revision, signature: null as string | null, error: null as string | null };
      look = pending;
      lookSignature(lookSource).then(
        (sig) => { pending.signature = sig; },
        (e: unknown) => { pending.error = String(e); }
      );
    }
    return { revision: look.revision, signature: look.signature, error: look.error };
  };

  // AuraCameraController already carries shake/punch/evidence (JuiceCamera);
  // OverlayApp needs the optional C-38 setOutputOverlay — DOM fallback covers
  // runtimes that do not expose it.
  const overlayApp = (app as { setOutputOverlay?: unknown }).setOutputOverlay
    ? (app as unknown as Parameters<typeof createOverlayDriver>[0]["app"])
    : undefined;

  function createTransitionOverlay(): HTMLElement {
    const host = targetEl ?? document.body;
    const el = document.createElement("div");
    el.className = "a3g-overlay";
    el.setAttribute("aria-hidden", "true");
    el.style.cssText = "position:absolute;inset:0;pointer-events:none;background:#000;opacity:0;z-index:35;";
    if (host !== document.body && getComputedStyle(host).position === "static") host.style.position = "relative";
    host.appendChild(el);
    return el;
  }

  // §7.8 DOM fallback: without the C-05 output overlay (A3D_QR_CORE off) the
  // flash/vignette drive a transparent full-bleed layer over the canvas;
  // without it juice.flash was a silent no-op. Transparent at idle, so idle
  // frames stay pixel-identical (overlay-identity).
  function juiceOverlayElement(): HTMLElement | null {
    if (!hasDom) return null;
    const host = targetEl ?? document.body;
    const el = document.createElement("div");
    el.className = "a3g-juice-overlay";
    el.setAttribute("aria-hidden", "true");
    el.style.cssText = "position:absolute;inset:0;pointer-events:none;background:transparent;z-index:30;";
    if (host !== document.body && getComputedStyle(host).position === "static") host.style.position = "relative";
    host.appendChild(el);
    return el;
  }

  const ownedJuiceOverlay = overlayApp ? undefined : juiceOverlayElement();
  const juice: Juice<TEvent> = createJuice<TEvent, TCue>({
    events: (options.juice ?? {}) as JuiceEventMap<TEvent, TCue>,
    camera: app.camera as unknown as JuiceCamera,
    session,
    fx,
    overlay: createOverlayDriver({
      app: overlayApp,
      domElement: ownedJuiceOverlay,
      now: () => overlayClock,
      schedule: (cb) => {
        overlayFrameCallbacks.add(cb);
        return () => { overlayFrameCallbacks.delete(cb); };
      }
    }),
    tweens,
    rumble: createRumbleDriver(),
    sound: audio ? { cue: (cue) => { void audio.cue(cue); } } : undefined
  });

  const detachLifecycle = attachSessionLifecycle({ session, sound: lifecycleSound });
  let resumeRuntimeAfterPause = false;
  // While reset owns a temporary runtime suspension, a user/visibility pause
  // still needs to remember that play was running before that suspension.
  let resetSuspendedRunning = false;
  let resetSuspensionActive = false;
  const detachPause = session.on("pause", () => {
    const running = runtime.running;
    resumeRuntimeAfterPause = running || resetSuspendedRunning || (resetSuspensionActive && resumeRuntimeAfterPause);
    if (running) runtime.pause();
  });
  const detachResume = session.on("resume", () => {
    if (!disposed && resumeRuntimeAfterPause && !resetSuspensionActive) runtime.resume();
    if (!resetSuspensionActive) resumeRuntimeAfterPause = false;
    if (audio && mutedBeforeSuspend !== undefined) {
      audio.setMuted(mutedBeforeSuspend);
      mutedBeforeSuspend = undefined;
    }
  });

  // §6.2 context loss: the engine owns `webglcontextlost` behind
  // app.onDeviceLost; the shell pauses with reason "context-lost", hides the
  // HUD and shows the ContextLost screen (Reload after 3 s unrecovered).
  const deviceApp = app as unknown as Partial<DeviceLossApp>;
  const contextLoss = hasDom && typeof deviceApp.onDeviceLost === "function" && typeof deviceApp.onDeviceRestored === "function"
    ? wireContextLoss(deviceApp as DeviceLossApp, document as unknown as HudDocument, {
      pause: (reason) => session.pause(reason),
      hideHud: () => hud.setVisible(false),
      showHud: () => hud.setVisible(true),
      mount: (el) => { (targetEl ?? document.body).appendChild(el as Node); },
      onReload: () => location.reload(),
      onResume: () => session.releasePause("context-lost")
    })
    : null;

  let readyPromise: Promise<void> | null = null;
  let readySucceeded = false;
  let readyController: AbortController | undefined;
  let disposal: Promise<void> | undefined;
  let detachTermination: (() => void) | undefined;
  let hostDisposing = false;
  let sceneTail: Promise<void> = Promise.resolve();
  let resetController: AbortController | undefined;
  let channel: { dispose(): void } = { dispose() {} };
  const activeRecorders = new Set<GameReplayRecorder>();
  const activeReplays = new Set<GameReplayRealtimePromise>();
  const defaultReplayDomTarget = (): EventTarget | undefined =>
    canvasTarget ?? (app as { canvas?: EventTarget }).canvas ?? targetEl ?? undefined;

  /** The `warmUp` option. A renderer that failed to mount is left to the presented-frame wait, which reports it. */
  const runWarmUp = async (signal: AbortSignal): Promise<void> => {
    if (session.state === "booting") session.transition("loading");
    try {
      await app.ready();
      if ((await app.readiness({ stage: "renderer", signal })).state !== "ready") return;
    } catch { return; }
    if (signal.aborted || warmed) return;
    warmed = true;
    try { await warmUp!(game, { signal }); } catch (error) {
      if (!signal.aborted) console.warn("[aura3d] createGame warmUp failed; play starts without it.", error);
    }
    // The first frames of the running game can need shaders that the warm-up did not draw.
    const deadline = Date.now() + 5000;
    for (let complete = 0; complete < 2 && Date.now() < deadline && !signal.aborted && !app.renderTermination?.();) {
      try { await runtime.firstPresentedFrame({ signal }); } catch { return; }
      complete = app.diagnostics().renderer?.pendingProgramDraws?.count ? 0 : complete + 1;
    }
  };

  const game: Prd09Game<TCue, TEvent> = {
    id: options.id,
    app,
    runtime,
    input: touchInput,
    session,
    sessionImpl: session,
    shell,
    hud,
    touch,
    fx,
    juice,
    sound: audio,
    capture,
    lookSignature: () => lookSignature(lookSource),
    lookSource: () => lookSource,
    record(recordOptions: GameRecordMethodOptions = {}): GameReplayRecorder {
      assertAlive();
      const autoAdvance = recordOptions.autoAdvance !== false;
      const frameSource = autoAdvance ? (recordOptions.app ?? runtime) : undefined;
      const domTarget = recordOptions.target !== undefined ? recordOptions.target : defaultReplayDomTarget();
      const base = createInputRecorder({
        gameId: options.id,
        seed: recordOptions.seed ?? session.seed,
        fixedDt: recordOptions.fixedDt,
        app: frameSource,
        target: domTarget,
        keyTarget: recordOptions.keyTarget,
        attachDom: recordOptions.attachDom,
        createdAt: recordOptions.createdAt
      });
      const managed: GameReplayRecorder = {
        get active() { return base.active; },
        get frame() { return base.frame; },
        get time() { return base.time; },
        get seed() { return base.seed; },
        get gameId() { return base.gameId; },
        advanceFrame: (dt) => base.advanceFrame(dt),
        recordKey: (code, pressed) => base.recordKey(code, pressed),
        recordAction: (action, value) => base.recordAction(action, value),
        recordPointer: (x, y, button, pressed) => base.recordPointer(x, y, button, pressed),
        checkpoint: (state, summary) => base.checkpoint(state, summary),
        stop: () => {
          activeRecorders.delete(managed);
          return base.stop();
        },
        toJSON: () => base.toJSON()
      };
      activeRecorders.add(managed);
      return managed;
    },
    async replay(
      recordingInput: GameReplayRecording | string,
      replayOptions: GameReplayMethodOptions = {}
    ): Promise<GameReplayResult> {
      if (disposed) throw disposedError();
      const parsed = typeof recordingInput === "string"
        ? parseReplayRecording(recordingInput)
        : recordingInput;
      if (replayOptions.resetBeforeReplay !== false) {
        await game.reset();
        assertAlive();
      }
      const frameSource = replayOptions.app ?? runtime;
      const domTarget = replayOptions.target !== undefined ? replayOptions.target : defaultReplayDomTarget();
      const dispatchEvent = (event: GameReplayEvent): void => {
        if (event.kind === "action" && event.action !== undefined && touchInput !== undefined) {
          const inputSink = touchInput as { setAction?: (action: string, held: boolean) => void };
          if (typeof inputSink.setAction === "function") {
            const held = event.pressed ?? (event.value === undefined ? true : event.value > 0);
            inputSink.setAction(event.action, held);
          }
        }
        replayOptions.onEvent?.(event);
      };
      const replayer = createDeterministicReplayer(parsed, {
        onEvent: dispatchEvent,
        target: domTarget,
        app: frameSource,
        getState: replayOptions.getState,
        onFrame: replayOptions.onFrame
      });
      if (replayOptions.step !== undefined) {
        return replayer.runHeadless(replayOptions.step);
      }
      if (replayOptions.headless === true) {
        return replayer.runHeadless((ctx) => replayOptions.onFrame?.(ctx) ?? replayOptions.getState?.());
      }
      const playback = replayer.playRealtime({
        speed: replayOptions.speed,
        app: frameSource,
        onFrame: replayOptions.onFrame,
        getState: replayOptions.getState
      });
      activeReplays.add(playback);
      try {
        return await playback;
      } finally {
        activeReplays.delete(playback);
      }
    },
    ready(): Promise<void> {
      if (disposed) return Promise.reject(disposedError());
      if (!readyPromise) {
        const controller = new AbortController();
        readyController = controller;
        const work = (async () => {
          if (!warmed) await runWarmUp(controller.signal);
          // T0-30 (#54): `playing` is a *presented* state — wait until a frame
          // that actually drew was presented, never just `app.ready()`. The
          // helper also watches for mount and terminal frame failures.
          await awaitGamePresentedDraw(app, runtime, controller.signal, (isCurrent) => {
            assertAlive();
            if (session.state === "booting") session.transition("loading");
            // State listeners can synchronously lose or replace the mount.
            // Recheck while the readiness subscriptions are still active.
            assertAlive();
            if (!isCurrent()) return false;
            // Mark the committed draw before notifying state listeners: one
            // may synchronously start a new run or schedule a scene change.
            if (readyController === controller) readySucceeded = true;
            if (session.state === "loading" || session.state === "title") {
              session.transition("playing");
            }
            releaseRouteReady?.();
            return true;
          });
        })();
        let attempt!: Promise<void>;
        attempt = whileAlive(work).then(
          () => { if (readyPromise === attempt) readySucceeded = true; },
          (error: unknown) => {
            if (readyPromise === attempt) {
              readyPromise = null;
              readySucceeded = false;
            }
            throw error;
          }
        ).finally(() => {
          if (!controller.signal.aborted) controller.abort();
          if (readyController === controller) readyController = undefined;
        });
        readyPromise = attempt;
      }
      return readyPromise;
    },
    start(): void {
      assertAlive();
      // A successful earlier run does not authorize entering playing after a
      // later title/results restart without checking the current scene again.
      if ((session.state === "title" || session.state === "results") && readySucceeded) {
        readyPromise = null;
        readySucceeded = false;
      }
      if (session.state === "booting" || session.state === "title" || session.state === "results") session.transition("loading");
      else if (session.state !== "loading") return;
      runtime.start();
      // Explicit callers still receive the rejection from ready(); starting a
      // game without awaiting it must not create an unhandled rejection.
      void game.ready().catch(() => undefined);
    },
    setScene(scene: AuraSceneSnapshot, o?: { transition?: TransitionSpec | false }): Promise<void> {
      if (disposed) return Promise.reject(disposedError());
      const operation = sceneTail.then(async () => {
        assertAlive();
        const apply = async () => {
          const next = withFxPool(normalizeSceneSnapshot(scene as AuraSceneBuilder | AuraSceneSnapshot));
          if (readySucceeded) {
            readyPromise = null;
            readySucceeded = false;
          }
          await app.setScene(next);
          assertAlive();
          tweens.cancelAll();
          fx.reset();
          lookSource = next as unknown as LookSource;
          sceneRevision += 1;
          armFirstPresented();
        };
        if (o?.transition) await shell.transition(apply, o.transition);
        else await apply();
      });
      sceneTail = operation.then(() => undefined, () => undefined);
      return whileAlive(operation);
    },
    reset(): Promise<void> {
      if (disposed) return Promise.reject(disposedError());
      if (resetController) return Promise.reject(new Error("GAME_RESET_IN_PROGRESS_V1: A game reset is already in progress."));
      const controller = new AbortController();
      resetController = controller;
      const operation = (async () => {
        // Finish an already requested scene change before touching its pools.
        // The callback may request a subsequent transition-free scene change.
        await sceneTail;
        assertAlive();
        const resumeAfterReset = runtime.running;
        resetSuspensionActive = true;
        try {
          if (resumeAfterReset) {
            resetSuspendedRunning = true;
            runtime.pause();
          }
          session.clearRunHitStops();
          tweens.cancelAll();
          fx.reset();
          // Re-hide the old pool immediately, even when the game was paused
          // and no frame will arrive to tick the newly created pool.
          fx.tick(0);
          await options.onReset?.(game, { signal: controller.signal });
          assertAlive();
        } finally {
          resetSuspensionActive = false;
          resetSuspendedRunning = false;
          if (!disposed && (resumeAfterReset || resumeRuntimeAfterPause) && !session.paused) {
            if (!runtime.running) runtime.resume();
            resumeRuntimeAfterPause = false;
          }
        }
      })();
      return whileAlive(operation).finally(() => {
        if (resetController === controller) resetController = undefined;
      });
    },
    dispose(): Promise<void> {
      if (disposal) return disposal;
      // Publish the result before invoking any user callbacks: a listener can
      // reenter dispose() while the synchronous teardown is still in progress.
      let resolveDisposal!: () => void;
      let rejectDisposal!: (reason: unknown) => void;
      disposal = new Promise<void>((resolve, reject) => {
        resolveDisposal = resolve;
        rejectDisposal = reject;
      });
      const failures: unknown[] = [];
      const pending: Promise<unknown>[] = [];
      const attempt = (cleanup: () => void): void => {
        try { cleanup(); } catch (error) { failures.push(error); }
      };

      disposed = true;
      signalDisposed();
      attempt(() => detachTermination?.());
      attempt(() => { if (resetController && !resetController.signal.aborted) resetController.abort(disposedError()); });
      attempt(() => { if (readyController && !readyController.signal.aborted) readyController.abort(disposedError()); });
      attempt(() => {
        for (const recorder of [...activeRecorders]) recorder.stop();
        activeRecorders.clear();
      });
      attempt(() => {
        for (const playback of [...activeReplays]) playback.cancel();
        activeReplays.clear();
      });
      attempt(detachLifecycle);
      attempt(detachGestureAudioUnlock);
      attempt(() => hudViewportObserver?.disconnect());
      attempt(detachPause);
      attempt(detachResume);
      attempt(() => contextLoss?.dispose());
      attempt(() => feelSoundDetach?.());
      attempt(accessibilityUnsub);
      attempt(() => accessibility.dispose());
      attempt(detachFrame);
      attempt(() => detachZeroSubstepTick?.());
      attempt(() => tweens.cancelAll());
      attempt(() => overlayFrameCallbacks.clear());
      attempt(detachBeacon);
      // The beacon handle owns the descriptor and its restoration. Never read
      // or delete the restored global: it may belong to a different owner.
      attempt(() => beacon.dispose());
      attempt(() => channel.dispose());
      attempt(() => shell.dispose());
      attempt(() => session.transition("disposed"));
      attempt(() => hud.dispose());
      attempt(() => touch?.dispose());
      attempt(() => transitionOverlay?.remove());
      attempt(() => ownedJuiceOverlay?.remove());
      // The host already owns the GPU drain on direct app disposal. In that
      // case GameAppRuntime releases its own loop on the same terminal event.
      if (!hostDisposing) {
        attempt(() => { pending.push(Promise.resolve(app.disposeAsync())); });
        attempt(() => runtime.dispose());
      }
      attempt(() => {
        if (soundGlobal === undefined || typeof window === "undefined") return;
        const globals = window as unknown as Record<string, unknown>;
        if (globals.__AURA3D_GAME_SOUND__ === soundGlobal) delete globals.__AURA3D_GAME_SOUND__;
      });
      attempt(() => { pending.push(disposeSound()); });
      void Promise.allSettled(pending).then((results) => {
        for (const result of results) if (result.status === "rejected") failures.push(result.reason);
        if (failures.length === 0) resolveDisposal();
        else if (failures.length === 1) rejectDisposal(failures[0]);
        else rejectDisposal(new AggregateError(failures, "Game disposal failed.", { cause: failures[0] }));
      }, rejectDisposal);
      return disposal;
    }
  };

  const beacon = installGameBeacon({
    route: currentRoute(options.id),
    getState: () => session.state,
    getFrame: () => runtime.evidence.frame,
    getFirstFrameAt: () => firstFrameAt,
    getApp: () => app as unknown as { scene?: unknown; diagnostics?: () => Record<string, unknown> },
    getSession: () => session
  });
  const detachBeacon = session.on("state", () => beacon.refresh());

  // §15 deterministic-clock hook: compiled-in only for MODE === "test"
  // builds (esbuild `define` in the browser dev server / vite test mode).
  // Dynamic import keeps the module lazy for production bundles, where the
  // gate is false and `window.__AURA3D_GAME_TEST__` stays undefined.
  if (typeof window !== "undefined" && (import.meta as { env?: { MODE?: string } }).env?.MODE === "test") {
    // The lazy import can settle after a fast dispose(); a disposed runtime
    // rejects firstPresentedFrame(), so never install (or re-arm) past it.
    void import("./testHook").then(({ installGameTestHook }) => {
      if (disposed || typeof window === "undefined") return;
      installGameTestHook({ stepper: runtime, getSceneId: () => sceneRevision, isActive: () => !disposed });
    });
  }

  // §20 `audio.webm` tap — one-function global the lane-12 `audio-webm`
  // capture step calls to record the master bus. DOM-gated like the beacon.
  let soundGlobal: { recordMaster(seconds?: number): Promise<Blob | null> } | undefined;
  if (audio && typeof window !== "undefined") {
    soundGlobal = { recordMaster: (seconds?: number) => audio.recordMaster(seconds) };
    (window as { __AURA3D_GAME_SOUND__?: { recordMaster(seconds?: number): Promise<Blob | null> } })
      .__AURA3D_GAME_SOUND__ = soundGlobal;
  }

  try {
    channel = installEvidenceChannel({
      id: options.id,
      builtins: {
        session: () => ({ state: session.state, seed: session.seed, simTime: session.simTime }),
        capture: () => capture,
        perf: () => perfRing.summary(),
        spans: () => ({ session: spanSamples() }),
        look: lookSection
      },
      loader: options.evidence?.sections === undefined
        ? undefined
        : typeof options.evidence.sections === "function"
          ? options.evidence.sections
          : () => Promise.resolve(options.evidence!.sections as Readonly<Record<string, EvidenceSectionCollect>>),
      legacyGlobals: options.evidence?.legacyGlobals
    });
  } catch (error) {
    try { void game.dispose().catch(() => undefined); } catch {}
    throw error;
  }

  detachTermination = app.onRenderTermination?.((event) => {
    if (event.state !== "disposed") return;
    hostDisposing = true;
    // The host cannot await this listener. Keep the original result on
    // game.dispose() so callers can still observe asynchronous cleanup errors.
    void game.dispose().catch(() => undefined);
  });
  return game;
}
