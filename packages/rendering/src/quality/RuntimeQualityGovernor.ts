/**
 * WP-05 (`GOV-1`): Zero-remount dynamic thermal & VSync-aware `RuntimeQualityGovernor`.
 *
 * Operates across a 5-rung monotonic degradation ladder (`0` = mount ceiling .. `4` = floor)
 * without ever remounting the scene or invalidating WebGPU `GPURenderPipeline` MSAA caches:
 *  - Skips the first 45 frames and first 1.0 s warmup window.
 *  - Skips `> 100 ms` tab-background / visibility gaps (+ 5 resume settle frames).
 *  - Skips shader-compilation frames (`programCompileCount` delta > 0).
 *  - Detects **iOS Low Power Mode 30 Hz VSync Lock** (`rafDeltaMs` tightly clustered around
 *    `33.33 ms` while `cpuBodyMs < 5.0 ms` and `gpuMs == null`) and holds the current rung
 *    instead of stepping quality down to the floor.
 *  - Asymmetric hysteresis:
 *    - Step down 1 rung when `p75(last 30) > 18.5 ms` AND `>= 20/30` frames exceed budget,
 *      with a `1.5 s` (`1500 ms`) inter-step settle cooldown.
 *    - Step up 1 rung after `8.0 s` (`8000 ms`) post-drop cooldown when `p75(last 180) < 12.5 ms`
 *      AND `p90(last 180) < 14.5 ms`.
 *    - Bounce ceiling lock: if stepping up `R -> R - 1` triggers a step-down within `12.0 s`,
 *      locks ceiling at `R` (`60 s` on first bounce, session-permanent on second bounce).
 *
 * WP23 opt-in `policy: "p95-120"` uses the moving nearest-rank p95 over 120 eligible frames.
 * Re-evaluate every 30 frames. Require three consecutive windows above target for one reduction,
 * six below 80% for one restoration. Respect manual controls, skip unavailable costs and reverse
 * reductions in stack order. Repeated failed recoveries lock the ceiling to avoid oscillation.
 *
 * By default the frame loop runs the budgeted policy (`policy: "p95"`, kept as the option value for compatibility), which since 6.0
 * reacts to a sustained overrun of the app's frame time, not to the p95 tail:
 *  - budget = the app's target frame time (`renderer.targetFrameRate`, default 60 fps = 16.67 ms); overrun threshold
 *    = budget x 1.15 (19.2 ms at 60 fps, i.e. the app running ~15% under its target frame rate, 52 fps);
 *  - every 15 presented frames the frame time of the last 90 (mean after dropping the slowest 5%) is compared with the
 *    threshold; a step down needs it over on every evaluation for 3 s, and 3 s since the previous step (so a step's
 *    effect is measured first). Not the median: vsync quantises frames to 16.7 / 33.3 ms, so a 46 fps route has a
 *    16.7 ms median;
 *  - warm-up (first 2 s / 90 frames), shader-compile frames and > 100 ms stalls (tab switch, asset decode) are not
 *    sampled, and a stall restarts the 3 s window, so loading and streaming hitches never step quality down;
 *  - recovery: frame time at or under budget x 1.05 and the p90 under the threshold for 10 s (10 s after the last step
 *    down) steps one rung back up. A vsync-locked rAF cannot show headroom, so the step up is a probe: if it overruns again
 *    within 12 s the ceiling locks at the lower rung (60 s, then for the session).
 *  - effect check: the first full window at least 3 s after a step down is compared with the frame time that triggered
 *    the step. If it is not at least 5% faster (`INEFFECTIVE_STEP_GAIN`), the step bought nothing (a CPU-bound app
 *    loses quality for no frame time): it is recorded in `ineffective`. When the CPU body alone exceeds the budget it
 *    is reverted at once (an `ineffective` decision) and the governor stops descending for the session; otherwise see
 *    descent below. Recovery steps up still apply.
 *  - severe overrun (frame time over budget x 1.35, under ~44 fps at a 60 fps target): the frame is far from any
 *    vsync-jitter reading, so the governor converges at the pre-6.0 pace instead of taking ~6 s per rung. A window of 30
 *    frames is enough to decide (the window and its latest 30 frames must both be severe), the overrun must hold for 2 s,
 *    and the step's effect is measured on the first 30-frame window at least 1 s later.
 *  - descent: when the effect check finds the frame still over budget, the governor does not restart the sustain period.
 *    A step that helped goes on to the next rung at once; a step that bought nothing on a frame the CPU does not bound
 *    goes straight on to the next rung too (the rungs are cumulative, so the useless reduction stays only while a deeper
 *    rung needs it; if that rung is ineffective too the governor returns to the last useful rung). A GPU-bound route at half rate (Thermal Drift on the 6.0.0 gate: 30 ms, light CPU body)
 *    used to need ~15 s to reach its first rung and ~25 s to reach the resolution rung.
 * The pre-6.0 rule (p95 of 120 frames over budget on three windows) tripped on ordinary vsync jitter: a route presenting
 * 58-60 fps has a p95 just over 16.67 ms, so it stepped the 6.0 defaults down on capable machines and, with the step up
 * gated on p95 < 13.3 ms (impossible under a 60 Hz vsync), never recovered.
 */

import type { AuraQualityTier } from "../contracts/quality";
import { TIER_ORDER, tierIndex } from "./QualityTier";

export type RuntimeQualityRung = 0 | 1 | 2 | 3 | 4;

/** 6.1.3 GPU-fill render-scale adaptation ladder for `"p95-120"` (smooth step-down without disabling visual effects). */
export const P95_120_RENDER_SCALE_LADDER: readonly [number, number, number, number, number] = [1.0, 0.92, 0.85, 0.78, 0.70] as const;

const COST_ORDER = ["probeCadence", "particleResolution", "ssrGtaoRays", "shadowTaps", "renderScale"] as const;
type CostCenter = typeof COST_ORDER[number];
type EligibleCosts = Partial<Record<CostCenter, boolean>>;

export interface RuntimeQualityRungAllocation {
  /** Optional defaults only. Explicit probe cadence and particle batch eligibility take precedence. */
  readonly probeInterval?: number;
  readonly halfResParticles?: boolean;
  readonly rung: RuntimeQualityRung;
  /** Cap applied to devicePixelRatio on resize (`Infinity` = mount tier cap). */
  readonly maxPixelRatioCap: number;
  /** Backing-store resolution scale (`1.0` at ceiling -> `0.67` at floor). */
  readonly resolutionScale: number;
  /** Dynamic render scale passed into the v2 post chain (`1.0` at ceiling). */
  readonly renderScale: number;
  /** Maximum post-processing quality tier allowed at this rung. */
  readonly maxPostTier: AuraQualityTier;
  /** Maximum directional shadow cascade count (`4 -> 3 -> 2 -> 1 -> 1`). */
  readonly maxShadowCascades: 1 | 2 | 3 | 4;
  /** Maximum directional shadow map edge in texels. */
  readonly maxShadowMapSize: 512 | 1024 | 2048 | 4096;
  /** Root performance-quality preset for LOD/particle distance scaling. */
  readonly performancePreset: "high" | "balanced" | "low";
  /**
   * 6.0 visual defaults: whether contact-hardening sun shadows the engine turned on by default may still run at this rung.
   * The most expensive default (48 shadow-map taps per shadowed pixel against 9), so it is the first one stepped down.
   * An authored `shadow.contactHardening: true` is never stepped down. Absent reads as `true`.
   */
  readonly defaultContactHardening?: boolean;
  /**
   * 6.0 visual defaults: whether the default ambient occlusion may still run at this rung (the floor rung drops it). An
   * authored AO node follows the post tier only. Absent reads as `true`.
   */
  readonly defaultAmbientOcclusion?: boolean;
  /** 6.1.3: half-res SSR/GTAO ray step-down active before any visual effect is ever disabled. */
  readonly reducedRayBudget?: boolean;
  /** 6.1.3: adaptive SSR raymarch step cap when `reducedRayBudget` is active (`16` vs full `24`/`32`). */
  readonly ssrMaxSteps?: 16 | 24 | 32;
  /** 6.1.3: adaptive half-res GTAO direction cap when `reducedRayBudget` is active (`2` vs full `4`). */
  readonly gtaoDirections?: 2 | 4;
  /** 6.1.3: adaptive half-res GTAO step cap when `reducedRayBudget` is active. */
  readonly gtaoSteps?: 2 | 4 | 6;
}

export const RUNTIME_QUALITY_LADDER: readonly [
  RuntimeQualityRungAllocation,
  RuntimeQualityRungAllocation,
  RuntimeQualityRungAllocation,
  RuntimeQualityRungAllocation,
  RuntimeQualityRungAllocation
] = [
  {
    rung: 0,
    maxPixelRatioCap: Number.POSITIVE_INFINITY,
    resolutionScale: 1.0,
    renderScale: 1.0,
    maxPostTier: "ultra",
    maxShadowCascades: 4,
    maxShadowMapSize: 4096,
    performancePreset: "high",
    defaultContactHardening: true,
    defaultAmbientOcclusion: true
  },
  {
    rung: 1,
    maxPixelRatioCap: 1.5,
    resolutionScale: 0.92,
    renderScale: 0.9,
    maxPostTier: "high",
    maxShadowCascades: 3,
    maxShadowMapSize: 2048,
    performancePreset: "high",
    defaultContactHardening: false,
    defaultAmbientOcclusion: true
  },
  {
    rung: 2,
    maxPixelRatioCap: 1.25,
    resolutionScale: 0.85,
    renderScale: 0.85,
    maxPostTier: "medium",
    maxShadowCascades: 2,
    maxShadowMapSize: 1024,
    performancePreset: "balanced",
    defaultContactHardening: false,
    defaultAmbientOcclusion: true
  },
  {
    rung: 3,
    maxPixelRatioCap: 1.0,
    resolutionScale: 0.75,
    renderScale: 0.75,
    maxPostTier: "low",
    maxShadowCascades: 1,
    maxShadowMapSize: 1024,
    performancePreset: "low",
    defaultContactHardening: false,
    defaultAmbientOcclusion: false
  },
  {
    rung: 4,
    maxPixelRatioCap: 1.0,
    resolutionScale: 0.67,
    renderScale: 0.67,
    maxPostTier: "low",
    maxShadowCascades: 1,
    maxShadowMapSize: 512,
    performancePreset: "low",
    defaultContactHardening: false,
    defaultAmbientOcclusion: false
  }
] as const;

/**
 * The budgeted (`policy: "p95"`) ladder, most expensive default first: rung 1 drops default contact-hardening sun shadows,
 * rung 2 caps post at medium (screen-space reflections off, GTAO at 2 directions, half resolution), rung 3 renders at
 * 0.85 scale, rung 4 halves the shadow map and drops the default ambient occlusion.
 */
const P95_LADDER: readonly RuntimeQualityRungAllocation[] = [
  RUNTIME_QUALITY_LADDER[0],
  { ...RUNTIME_QUALITY_LADDER[0], rung: 1, defaultContactHardening: false },
  { ...RUNTIME_QUALITY_LADDER[0], rung: 2, maxPostTier: "medium", defaultContactHardening: false },
  { ...RUNTIME_QUALITY_LADDER[0], rung: 3, maxPostTier: "medium", renderScale: 0.85, resolutionScale: 0.85, defaultContactHardening: false },
  { ...RUNTIME_QUALITY_LADDER[0], rung: 4, maxPostTier: "medium", renderScale: 0.85, resolutionScale: 0.85, maxShadowMapSize: 2048, defaultContactHardening: false, defaultAmbientOcclusion: false }
];

export interface RuntimeQualityGovernorOptions {
  /**
   * `"p95-120"` (6.1.3 default for `quality: "auto"`) uses the moving 95th percentile over 120 frames with smooth
   * GPU-fill renderScale stepping `[1.0, 0.92, 0.85, 0.78, 0.70]` and half-res SSR/GTAO ray step-down.
   * `"legacy"` / `"p95"` retains the 6.0 90-frame trimmed mean. `"off"` disables stepping. Omit for thermal control.
   */
  readonly policy?: "p95" | "p95-120" | "legacy" | "off";
  /** Initial tier resolved at mount (`"ultra" | "high" | "medium" | "low"`). Default `"high"`. */
  readonly mountTier?: AuraQualityTier;
  /** Target frame budget in ms. Default `16.67` (`60 fps`, including mobile). */
  readonly targetFrameMs?: number;
  /** Warmup frame count ignored after mount. Default `45`. */
  readonly warmupFrames?: number;
  /** Warmup elapsed duration in ms ignored after mount. Default `1000`. */
  readonly warmupMs?: number;
  /** Maximum valid rAF delta before classifying as a background/tab stall. Default `100`. */
  readonly maxValidDeltaMs?: number;
  /** Minimum cooldown between consecutive step-downs in ms. Default `1500`. */
  readonly stepDownCooldownMs?: number;
  /** Minimum cooldown after a step-down before any step-up in ms. Default `8000`. */
  readonly stepUpCooldownMs?: number;
  /** Window in ms within which a step-down after a step-up counts as a bounce. Default `12000`. */
  readonly bounceWindowMs?: number;
  /** Duration in ms to lock the ceiling on the first bounce (second bounce is permanent). Default `60000`. */
  readonly firstBounceLockMs?: number;
  /** Budgeted policy: how long the frame time must stay over budget x 1.15 before a step down. Default `3000`. */
  readonly sustainDownMs?: number;
  /** Budgeted policy: how long the frame time must stay within budget x 1.05 before a step up. Default `10000`. */
  readonly sustainUpMs?: number;
}

export interface RuntimeQualitySample {
  /** Controls observed in the current scene. When supplied, only true entries are eligible. */
  readonly eligibleCosts?: Readonly<EligibleCosts>;
  /** Wall-clock timestamp in ms (e.g. `performance.now()`). */
  readonly nowMs: number;
  /** Inter-frame rAF delta in ms. */
  readonly rafDeltaMs: number;
  /** Synchronous CPU frame-body work duration in ms. */
  readonly cpuBodyMs: number;
  /** Optional GPU frame duration in ms when timer queries are supported. */
  readonly gpuMs?: number | null;
  /** Optional cumulative compiled shader count to ignore shader-compile spikes. */
  readonly compiledPrograms?: number | null;
}

export interface RuntimeQualityGovernorStats {
  readonly sampled: number;
  readonly warmup: number;
  readonly stall: number;
  readonly compile: number;
  readonly settle: number;
  readonly vsync30: number;
  /** Frame time (trimmed mean) of the last evaluated budget window (budgeted policy). */
  readonly lastMedianMs: number;
  readonly lastP95Ms?: number;
  readonly windowFrames?: number;
  readonly overWindows?: number;
  readonly underWindows?: number;
  /** Cumulative 120-frame evaluation windows completed after warmup (p95-120 policy). */
  readonly evaluatedWindows?: number;
  /** Cumulative 120-frame evaluation windows whose nearest-rank p95 stayed <= targetFrameMs (p95-120 policy). */
  readonly withinBudgetWindows?: number;
}

export interface RuntimeQualityStepResult {
  readonly changed: boolean;
  readonly direction: "down" | "up" | null;
  readonly previousRung: RuntimeQualityRung;
  readonly rung: RuntimeQualityRung;
  readonly vsyncLocked30Hz: boolean;
  readonly ceilingRung: RuntimeQualityRung;
  readonly allocation: RuntimeQualityRungAllocation;
  readonly effectivePostTier: AuraQualityTier;
}

export interface RuntimeQualityDecision {
  readonly timeMs: number;
  /** In strict mode record which single control moved and the number of consecutive qualifying windows. */
  readonly costCenter?: CostCenter;
  readonly consecutiveWindows?: number;
  /** Direction of this step (`"down"` reduces cost, `"up"` restores quality). */
  readonly stepDirection?: "down" | "up";
  /** Active renderScale after this decision (populated in `"p95-120"` mode). */
  readonly renderScale?: number;
  /** p95 frame time of the deciding window. The 6.0 policy decides on medianMs. */
  readonly p95Ms: number;
  /** Frame time of the deciding window (mean of the window without its slowest 5%). */
  readonly medianMs?: number;
  readonly budgetMs: number;
  readonly from: RuntimeQualityRung;
  readonly to: RuntimeQualityRung;
  /** Budgeted policy: this decision reverts a step down that did not make frames meaningfully faster. */
  readonly ineffective?: true;
}

/** Budgeted policy: a step down reverted because the frame time did not improve by `INEFFECTIVE_STEP_GAIN`. */
export interface RuntimeQualityIneffectiveStep {
  /** The rung that was tried and reverted. */
  readonly rung: RuntimeQualityRung;
  /** When the step was tried, and when it was reverted (ms, the sample clock). */
  readonly steppedAtMs: number;
  readonly revertedAtMs: number;
  /** Frame time (trimmed mean) that triggered the step, and the frame time measured at that rung. */
  readonly beforeMs: number;
  readonly afterMs: number;
}

const SHORT_WINDOW = 30;
const LONG_WINDOW = 180;
const POST_STEP_SETTLE_FRAMES = 4;
const RESUME_SKIP_FRAMES = 5;
/** Budgeted policy: frames in the evaluation window, and frames between evaluations. */
const BUDGET_WINDOW = 90;
const P95_WINDOW = 120;
const P95_STRIDE = 30;
const BUDGET_STRIDE = 15;
/** Share of the slowest frames a window drops before averaging (isolated hitches). */
const BUDGET_TRIM = 0.05;
/** Overrun threshold over the target frame time: a ~15% frame-rate drop (16.67 ms -> 19.2 ms, 60 -> 52 fps). */
export const BUDGET_OVERRUN_FACTOR = 1.15;
/** Severe overrun over the target frame time (22.5 ms at 60 fps, under ~44 fps): the fast path in the file header. */
export const BUDGET_SEVERE_OVERRUN_FACTOR = 1.35;
/** Severe overrun: frames a window needs before it can decide, how long the overrun must hold, and the effect delay. */
const SEVERE_MIN_WINDOW = 30;
const SEVERE_SUSTAIN_MS = 2000;
const SEVERE_COOLDOWN_MS = 1000;
/** A frame time at or under target x this (vsync-locked at the target) counts toward a step up. */
export const BUDGET_RECOVERY_FACTOR = 1.05;
/** A step down must cut the frame time by at least this share within the observation window, or it is reverted. */
export const INEFFECTIVE_STEP_GAIN = 0.05;

function percentileSorted(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * q)));
  return sorted[idx] ?? 0;
}

function clampPostTier(mountTier: AuraQualityTier, capTier: AuraQualityTier): AuraQualityTier {
  return TIER_ORDER[Math.min(tierIndex(mountTier), tierIndex(capTier))] ?? "high";
}

export class RuntimeQualityGovernor {
  private readonly mountTier: AuraQualityTier;
  private readonly budgetScale: number;
  private readonly stepDownThresholdMs: number;
  private readonly stepUpP75Ms: number;
  private readonly stepUpP90Ms: number;
  private readonly warmupFrames: number;
  private readonly warmupMs: number;
  private readonly maxValidDeltaMs: number;
  private readonly stepDownCooldownMs: number;
  private readonly stepUpCooldownMs: number;
  private readonly bounceWindowMs: number;
  private readonly firstBounceLockMs: number;
  private readonly disabled: boolean;
  private readonly usesBudget: boolean;
  private readonly strictP95: boolean;
  private readonly reducedCosts: CostCenter[] = [];
  private readonly p95SortScratch = new Float64Array(P95_WINDOW);
  private overWindows = 0;
  private underWindows = 0;
  private evaluatedWindows = 0;
  private withinBudgetWindows = 0;
  private lastP95Ms = 0;
  private strictAllocation: RuntimeQualityRungAllocation = RUNTIME_QUALITY_LADDER[0];
  private lockedStrictCeiling = 0;
  private readonly targetFrameMs: number;
  private readonly sustainDownMs: number;
  private readonly sustainUpMs: number;
  private budgetSamples = 0;
  /** Time of the first evaluation of the current unbroken run over budget (or within it), else null. */
  private overSinceMs: number | null = null;
  private underSinceMs: number | null = null;
  private readonly decisionLog: RuntimeQualityDecision[] = [];
  /** Budgeted policy: the step down whose effect is still to be measured (frame time that triggered it), else null. */
  private pendingEffect: {
    readonly rung: RuntimeQualityRung;
    /** The last rung that helped (a skipped-through ineffective rung keeps its origin). */
    readonly from: RuntimeQualityRung;
    readonly atMs: number;
    readonly beforeMs: number;
    /** Taken on a severe overrun: measured after `SEVERE_COOLDOWN_MS`, not the full step cooldown. */
    readonly severe: boolean;
    /** This step already went on past an ineffective rung; if it is ineffective too, return to `from`. */
    readonly chained: boolean;
  } | null = null;
  /** Severe overrun: the time of the first evaluation of the current unbroken run over the severe threshold, else null. */
  private severeSinceMs: number | null = null;
  private readonly ineffectiveLog: RuntimeQualityIneffectiveStep[] = [];
  /** Budgeted policy: set once a step down proved ineffective on a CPU-bound frame; no further step down this session. */
  private descentStopped = false;
  /**
   * Budgeted policy: the highest rung that proved ineffective while the frame was not CPU-bound. The next step down skips
   * past it, so a GPU-bound route whose first rung buys nothing still reaches the post-tier and resolution rungs.
   */
  private skipThroughRung = 0;
  /** CPU body time per sampled frame, aligned with `longFrameMs` (budgeted policy). */
  private readonly longCpuMs: number[] = [];

  private currentRung: RuntimeQualityRung = 0;
  private mountStartMs: number | null = null;
  private framesSeen = 0;
  private resumeSkipFrames = 0;
  private settleFramesRemaining = 0;
  private lastCompiledPrograms: number | null = null;
  private vsyncLocked = false;

  private readonly shortFrameMs: number[] = [];
  private readonly shortRafMs: number[] = [];
  private readonly shortCpuMs: number[] = [];
  private readonly longFrameMs: number[] = [];

  private lastStepMs = Number.NEGATIVE_INFINITY;
  private lastStepDownMs = Number.NEGATIVE_INFINITY;
  private lastStepUpMs = Number.NEGATIVE_INFINITY;
  private lastStepDirection: "down" | "up" | null = null;
  private lockedCeilingRung: RuntimeQualityRung = 0;
  private ceilingLockUntilMs = Number.NEGATIVE_INFINITY;
  private bounceCount = 0;

  constructor(options: RuntimeQualityGovernorOptions = {}) {
    this.mountTier = options.mountTier ?? "high";
    const targetFrameMs = options.targetFrameMs !== undefined && Number.isFinite(options.targetFrameMs) && options.targetFrameMs > 0 ? options.targetFrameMs : 16.67;
    this.targetFrameMs = targetFrameMs;
    this.disabled = options.policy === "off";
    this.strictP95 = options.policy === "p95-120";
    this.usesBudget = this.strictP95 || options.policy === "p95" || options.policy === "legacy";
    this.budgetScale = targetFrameMs / 16.67;
    this.stepDownThresholdMs = 18.5 * this.budgetScale;
    this.stepUpP75Ms = 12.5 * this.budgetScale;
    this.stepUpP90Ms = 14.5 * this.budgetScale;
    this.warmupFrames = options.warmupFrames ?? (this.usesBudget ? 90 : 45);
    this.warmupMs = options.warmupMs ?? (this.usesBudget ? 2000 : 1000);
    this.maxValidDeltaMs = options.maxValidDeltaMs ?? 100;
    this.stepDownCooldownMs = options.stepDownCooldownMs ?? (this.usesBudget ? 3000 : 1500);
    this.stepUpCooldownMs = options.stepUpCooldownMs ?? (this.usesBudget ? 10000 : 8000);
    this.sustainDownMs = options.sustainDownMs ?? 3000;
    this.sustainUpMs = options.sustainUpMs ?? 10000;
    this.bounceWindowMs = options.bounceWindowMs ?? 12000;
    this.firstBounceLockMs = options.firstBounceLockMs ?? 60000;
  }

  get rung(): RuntimeQualityRung {
    return this.currentRung;
  }

  get vsyncLocked30Hz(): boolean {
    return this.vsyncLocked;
  }

  get allocation(): RuntimeQualityRungAllocation {
    if (this.strictP95) return this.strictAllocation;
    return this.usesBudget ? P95_LADDER[this.currentRung]! : RUNTIME_QUALITY_LADDER[this.currentRung];
  }

  get decisions(): readonly RuntimeQualityDecision[] { return this.decisionLog.slice(); }

  /** Budgeted policy: step downs reverted because they did not make frames meaningfully faster. */
  get ineffective(): readonly RuntimeQualityIneffectiveStep[] { return this.ineffectiveLog.slice(); }

  /** Budgeted policy: true once an ineffective step stopped the descent for this session. */
  get descentHalted(): boolean { return this.descentStopped; }

  /** Sample accounting: frames that fed the budget window, and frames skipped by each guard. */
  get stats(): RuntimeQualityGovernorStats {
    return this.strictP95 ? {
      ...this.sampleStats, lastP95Ms: this.lastP95Ms, windowFrames: P95_WINDOW,
      overWindows: this.overWindows, underWindows: this.underWindows,
      evaluatedWindows: this.evaluatedWindows, withinBudgetWindows: this.withinBudgetWindows
    } : { ...this.sampleStats };
  }
  private readonly sampleStats = { sampled: 0, warmup: 0, stall: 0, compile: 0, settle: 0, vsync30: 0, lastMedianMs: 0 };

  get effectivePostTier(): AuraQualityTier {
    return clampPostTier(this.mountTier, this.allocation.maxPostTier);
  }

  effectiveCeilingRung(nowMs: number): RuntimeQualityRung {
    if (nowMs < this.ceilingLockUntilMs) return this.lockedCeilingRung;
    return 0;
  }

  private effectiveStrictCeiling(nowMs: number): number {
    if (nowMs < this.ceilingLockUntilMs) return this.lockedStrictCeiling;
    return 0;
  }

  /** Notify the governor that page visibility resumed so resumption spikes are ignored. */
  notifyVisibilityResume(): void {
    this.resumeSkipFrames = Math.max(this.resumeSkipFrames, RESUME_SKIP_FRAMES);
    this.shortFrameMs.length = 0;
    this.shortRafMs.length = 0;
    this.shortCpuMs.length = 0;
    if (this.usesBudget) this.resetBudgetWindows();
  }

  private resetBudgetWindows(): void {
    this.longFrameMs.length = 0;
    this.longCpuMs.length = 0;
    this.budgetSamples = 0;
    this.overWindows = 0;
    this.underWindows = 0;
    this.overSinceMs = null;
    this.underSinceMs = null;
    this.severeSinceMs = null;
  }

  private sampleP95Window(nowMs: number, eligible?: Readonly<EligibleCosts>): RuntimeQualityStepResult {
    this.budgetSamples += 1;
    if (this.budgetSamples < P95_WINDOW || (this.budgetSamples - P95_WINDOW) % P95_STRIDE !== 0) return this.unchangedResult(nowMs);
    for (let i = 0; i < P95_WINDOW; i += 1) this.p95SortScratch[i] = this.longFrameMs[i]!;
    this.p95SortScratch.sort();
    const p95Ms = this.p95SortScratch[Math.ceil(P95_WINDOW * 0.95) - 1]!;
    this.lastP95Ms = p95Ms;
    this.evaluatedWindows += 1;
    if (p95Ms <= this.targetFrameMs) this.withinBudgetWindows += 1;
    this.overWindows = p95Ms > this.targetFrameMs ? this.overWindows + 1 : 0;
    this.underWindows = p95Ms < this.targetFrameMs * 0.8 ? this.underWindows + 1 : 0;
    const elapsed = nowMs - this.lastStepMs;
    const sinceLastDown = nowMs - this.lastStepDownMs;
    const interUpCooldown = Math.min(this.stepUpCooldownMs, 5000);
    const down = this.overWindows >= 3 && elapsed >= this.stepDownCooldownMs;
    const up = this.underWindows >= 6
      && sinceLastDown >= this.stepUpCooldownMs
      && elapsed >= interUpCooldown
      && this.reducedCosts.length > this.effectiveStrictCeiling(nowMs);
    if (!down && !up) return this.unchangedResult(nowMs);

    const maxScaleSteps = P95_120_RENDER_SCALE_LADDER.length - 1;
    let currentScaleSteps = 0;
    for (let i = 0; i < this.reducedCosts.length; i += 1) {
      if (this.reducedCosts[i] === "renderScale") currentScaleSteps += 1;
    }
    const costCenter = down
      ? COST_ORDER.find((cost) => {
        if (eligible && !eligible[cost]) return false;
        if (cost === "renderScale") return currentScaleSteps < maxScaleSteps;
        return !this.reducedCosts.includes(cost);
      })
      : this.reducedCosts.pop();
    if (!costCenter) return this.unchangedResult(nowMs);
    if (down) this.reducedCosts.push(costCenter);

    let scaleStep = 0;
    let reducedProbe = false;
    let reducedParticles = false;
    let reducedRays = false;
    let reducedShadows = false;
    for (let i = 0; i < this.reducedCosts.length; i += 1) {
      const entry = this.reducedCosts[i];
      if (entry === "probeCadence") reducedProbe = true;
      else if (entry === "particleResolution") reducedParticles = true;
      else if (entry === "ssrGtaoRays") reducedRays = true;
      else if (entry === "shadowTaps") reducedShadows = true;
      else if (entry === "renderScale") scaleStep += 1;
    }
    const scale = P95_120_RENDER_SCALE_LADDER[Math.min(scaleStep, maxScaleSteps)]!;
    const rung = Math.min(4, this.reducedCosts.length) as RuntimeQualityRung;
    this.strictAllocation = {
      ...RUNTIME_QUALITY_LADDER[0],
      rung,
      probeInterval: reducedProbe ? 2 : 1,
      halfResParticles: reducedParticles,
      defaultContactHardening: !reducedShadows,
      defaultAmbientOcclusion: true,
      reducedRayBudget: reducedRays,
      ...(reducedRays ? { ssrMaxSteps: 16 as const, gtaoDirections: 2 as const, gtaoSteps: 4 as const } : {}),
      renderScale: scale,
      resolutionScale: scale
    };
    return this.stepBudget(nowMs, down ? "down" : "up", {
      p95Ms,
      costCenter,
      stepDirection: down ? "down" : "up",
      renderScale: scale,
      consecutiveWindows: down ? this.overWindows : this.underWindows
    });
  }

  /** Budgeted policy: see the file header. */
  private sampleBudgetWindow(nowMs: number): RuntimeQualityStepResult {
    this.budgetSamples += 1;
    // A full window decides every BUDGET_STRIDE frames; a partial one (from SEVERE_MIN_WINDOW frames) only on a severe overrun.
    if (this.budgetSamples < SEVERE_MIN_WINDOW || (this.budgetSamples - SEVERE_MIN_WINDOW) % BUDGET_STRIDE !== 0) return this.unchangedResult(nowMs);
    const fullWindow = this.budgetSamples >= BUDGET_WINDOW;
    const sorted = [...this.longFrameMs].sort((a, b) => a - b);
    // Trimmed mean, not the median: under vsync a 46 fps route presents mostly 16.7 ms frames with every third one at
    // 33.3 ms, so its median reads 16.7 ms while its real frame time is 21.7 ms.
    const kept = sorted.slice(0, Math.max(1, sorted.length - Math.floor(sorted.length * BUDGET_TRIM)));
    const medianMs = kept.reduce((sum, ms) => sum + ms, 0) / kept.length;
    this.sampleStats.lastMedianMs = Math.round(medianMs * 100) / 100;
    const p90Ms = percentileSorted(sorted, 0.9);
    const p95Ms = percentileSorted(sorted, 0.95);
    const overrunMs = this.targetFrameMs * BUDGET_OVERRUN_FACTOR;
    // Severe reads the latest SEVERE_MIN_WINDOW frames too, so the tail of a loading phase that has already ended does not
    // keep a full window severe.
    const recent = [...this.longFrameMs.slice(-SEVERE_MIN_WINDOW)].sort((x, y) => x - y);
    const recentKept = recent.slice(0, Math.max(1, recent.length - Math.floor(recent.length * BUDGET_TRIM)));
    const recentMs = recentKept.reduce((sum, ms) => sum + ms, 0) / recentKept.length;
    const severeMs = this.targetFrameMs * BUDGET_SEVERE_OVERRUN_FACTOR;
    const severe = medianMs > severeMs && recentMs > severeMs;
    if (!fullWindow && !severe) {
      // A partial window that is not a severe overrun decides nothing (and breaks a severe run).
      this.severeSinceMs = null;
      return this.unchangedResult(nowMs);
    }
    const over = medianMs > overrunMs;
    const under = fullWindow && medianMs <= this.targetFrameMs * BUDGET_RECOVERY_FACTOR && p90Ms <= overrunMs;
    this.overSinceMs = over ? this.overSinceMs ?? nowMs : null;
    this.underSinceMs = under ? this.underSinceMs ?? nowMs : null;
    this.severeSinceMs = severe ? this.severeSinceMs ?? nowMs : null;
    const previousRung = this.currentRung;
    // Effect check: the first window measured at least the step cooldown (severe: SEVERE_COOLDOWN_MS) after a step down.
    const pending = this.pendingEffect;
    if (pending && nowMs - pending.atMs >= (pending.severe ? SEVERE_COOLDOWN_MS : this.stepDownCooldownMs) && (fullWindow || pending.severe)) {
      this.pendingEffect = null;
      if (pending.rung === previousRung && medianMs > pending.beforeMs * (1 - INEFFECTIVE_STEP_GAIN)) {
        // CPU-bound (the CPU body alone exceeds the budget): no rung can help, so stop descending. Otherwise only this
        // rung's reduction bought nothing (a GPU-bound route limited by fill rate, not shadow taps): skip past it.
        const cpuSorted = [...this.longCpuMs].sort((a, b) => a - b);
        const cpuKept = cpuSorted.slice(0, Math.max(1, cpuSorted.length - Math.floor(cpuSorted.length * BUDGET_TRIM)));
        const cpuMs = cpuKept.reduce((sum, ms) => sum + ms, 0) / cpuKept.length;
        const cpuBound = cpuMs >= this.targetFrameMs;
        if (cpuBound) this.descentStopped = true;
        else this.skipThroughRung = Math.max(this.skipThroughRung, pending.rung);
        this.ineffectiveLog.push({
          rung: pending.rung, steppedAtMs: pending.atMs, revertedAtMs: nowMs,
          beforeMs: Math.round(pending.beforeMs * 100) / 100, afterMs: Math.round(medianMs * 100) / 100
        });
        // GPU-bound and still over budget, first ineffective rung of this descent: go straight on to the next rung (it
        // includes this rung's reduction) and measure it against the same frame time; if it fails too, return to
        // `pending.from`. Reverting first would cost another full sustain period before the next step.
        if (!cpuBound && over && !pending.chained && this.nextDownRung(previousRung) <= 4) {
          return this.stepBudget(nowMs, "down", { p95Ms, medianMs }, undefined, { severe, from: pending.from, beforeMs: pending.beforeMs });
        }
        return this.stepBudget(nowMs, "up", { p95Ms, medianMs, ineffective: true }, pending.from);
      }
      // Effective, but the frame is still over budget: the window measured since the step (the step cooldown long, or on a
      // severe overrun 1 s) already shows the overrun holding, so take the next rung now instead of restarting the sustain.
      if (pending.rung === previousRung && over && !this.descentStopped && this.nextDownRung(previousRung) <= 4) {
        return this.stepBudget(nowMs, "down", { p95Ms, medianMs }, undefined, { severe });
      }
    }
    const severeReady = this.severeSinceMs !== null && nowMs - this.severeSinceMs >= Math.min(SEVERE_SUSTAIN_MS, this.sustainDownMs) &&
      nowMs - this.lastStepMs >= Math.min(SEVERE_COOLDOWN_MS, this.stepDownCooldownMs);
    const sustainedReady = fullWindow && this.overSinceMs !== null && nowMs - this.overSinceMs >= this.sustainDownMs && nowMs - this.lastStepMs >= this.stepDownCooldownMs;
    const direction =
      this.nextDownRung(previousRung) <= 4 && !this.descentStopped && !this.pendingEffect && (severeReady || sustainedReady)
        ? "down"
        : previousRung > this.effectiveCeilingRung(nowMs) && this.underSinceMs !== null && nowMs - this.underSinceMs >= this.sustainUpMs &&
            nowMs - this.lastStepDownMs >= this.stepUpCooldownMs
          ? "up"
          : null;
    if (direction === null) return this.unchangedResult(nowMs);
    return this.stepBudget(nowMs, direction, { p95Ms, medianMs }, undefined, direction === "down" && severe ? { severe: true } : undefined);
  }

  /** The rung a budgeted step down from `rung` lands on: one lower, past any rung that proved ineffective. */
  private nextDownRung(rung: RuntimeQualityRung): number {
    return Math.max(rung + 1, this.skipThroughRung + 1);
  }

  private stepBudget(
    nowMs: number,
    direction: "down" | "up",
    measurement: Pick<RuntimeQualityDecision, "p95Ms" | "medianMs" | "costCenter" | "consecutiveWindows" | "ineffective" | "stepDirection" | "renderScale">,
    revertTo?: RuntimeQualityRung,
    /** Step down: a severe-overrun step (fast effect check), or a skip-through that keeps the last useful rung. */
    effect?: { readonly severe?: boolean; readonly from?: RuntimeQualityRung; readonly beforeMs?: number }
  ): RuntimeQualityStepResult {
    const previousRung = this.currentRung;
    this.currentRung = (this.strictP95
      ? Math.min(4, this.reducedCosts.length)
      : direction === "down"
        ? this.nextDownRung(previousRung)
        : revertTo ?? previousRung - 1) as RuntimeQualityRung;
    this.pendingEffect = !this.strictP95 && direction === "down" && measurement.medianMs !== undefined
      ? {
        rung: this.currentRung,
        from: effect?.from ?? previousRung,
        atMs: nowMs,
        beforeMs: effect?.beforeMs ?? measurement.medianMs,
        severe: effect?.severe === true,
        chained: effect?.from !== undefined
      }
      : null;
    if (direction === "down" && this.lastStepDirection === "up" && nowMs - this.lastStepUpMs <= this.bounceWindowMs) {
      this.bounceCount += 1;
      this.lockedCeilingRung = this.currentRung;
      this.lockedStrictCeiling = this.reducedCosts.length;
      this.ceilingLockUntilMs = this.bounceCount >= 2 ? Number.POSITIVE_INFINITY : nowMs + this.firstBounceLockMs;
    }
    this.lastStepMs = nowMs;
    if (direction === "down") this.lastStepDownMs = nowMs;
    else if (!measurement.ineffective) this.lastStepUpMs = nowMs;
    this.lastStepDirection = measurement.ineffective ? null : direction;
    this.settleFramesRemaining = POST_STEP_SETTLE_FRAMES;
    this.resetBudgetWindows();
    if (!this.strictP95 && this.decisionLog.length === 64) this.decisionLog.shift();
    this.decisionLog.push({ timeMs: nowMs, ...measurement, budgetMs: this.targetFrameMs, from: previousRung, to: this.currentRung });
    return { ...this.unchangedResult(nowMs), changed: true, direction, previousRung };
  }

  private unchangedResult(nowMs: number): RuntimeQualityStepResult {
    return {
      changed: false,
      direction: null,
      previousRung: this.currentRung,
      rung: this.currentRung,
      vsyncLocked30Hz: this.vsyncLocked,
      ceilingRung: this.effectiveCeilingRung(nowMs),
      allocation: this.allocation,
      effectivePostTier: this.effectivePostTier
    };
  }

  sample(input: RuntimeQualitySample): RuntimeQualityStepResult {
    const { nowMs, rafDeltaMs, cpuBodyMs, gpuMs, compiledPrograms } = input;
    if (!Number.isFinite(nowMs)) return this.unchangedResult(0);
    if (this.disabled) return this.unchangedResult(nowMs);
    if (this.mountStartMs === null) this.mountStartMs = nowMs;
    this.framesSeen += 1;

    // Track shader compilation spikes before warmup/stall early-outs so baseline stays current.
    let compiledThisFrame = false;
    if (typeof compiledPrograms === "number" && Number.isFinite(compiledPrograms)) {
      if (this.lastCompiledPrograms !== null && compiledPrograms > this.lastCompiledPrograms) {
        compiledThisFrame = true;
      }
      this.lastCompiledPrograms = compiledPrograms;
    }

    // 1. Tab-background / visibility stall guard (> 100 ms or non-positive delta).
    if (!Number.isFinite(rafDeltaMs) || rafDeltaMs <= 0 || rafDeltaMs > this.maxValidDeltaMs) {
      this.sampleStats.stall += 1;
      if (rafDeltaMs > this.maxValidDeltaMs) {
        this.resumeSkipFrames = Math.max(this.resumeSkipFrames, RESUME_SKIP_FRAMES);
        this.shortFrameMs.length = 0;
        this.shortRafMs.length = 0;
        this.shortCpuMs.length = 0;
        if (this.usesBudget) this.resetBudgetWindows();
      }
      return this.unchangedResult(nowMs);
    }

    if (this.resumeSkipFrames > 0) {
      this.sampleStats.stall += 1;
      this.resumeSkipFrames -= 1;
      return this.unchangedResult(nowMs);
    }

    // 2. Mount warmup guard (skip first 45 frames and first 1.0 s).
    if (this.framesSeen <= this.warmupFrames || nowMs - this.mountStartMs < this.warmupMs) {
      this.sampleStats.warmup += 1;
      return this.unchangedResult(nowMs);
    }

    // 3. Shader-compile frame guard & post-step settle guard.
    if (compiledThisFrame) {
      this.sampleStats.compile += 1;
      return this.unchangedResult(nowMs);
    }
    if (this.settleFramesRemaining > 0) {
      this.sampleStats.settle += 1;
      this.settleFramesRemaining -= 1;
      return this.unchangedResult(nowMs);
    }

    const hasGpuMs = typeof gpuMs === "number" && Number.isFinite(gpuMs) && gpuMs >= 0;
    const effectiveMs = hasGpuMs ? gpuMs : rafDeltaMs;
    const safeCpuMs = Number.isFinite(cpuBodyMs) && cpuBodyMs >= 0 ? cpuBodyMs : 0;

    this.shortFrameMs.push(effectiveMs);
    if (this.shortFrameMs.length > SHORT_WINDOW) this.shortFrameMs.shift();
    this.shortRafMs.push(rafDeltaMs);
    if (this.shortRafMs.length > SHORT_WINDOW) this.shortRafMs.shift();
    this.shortCpuMs.push(safeCpuMs);
    if (this.shortCpuMs.length > SHORT_WINDOW) this.shortCpuMs.shift();

    this.longFrameMs.push(effectiveMs);
    if (this.longFrameMs.length > (this.strictP95 ? P95_WINDOW : this.usesBudget ? BUDGET_WINDOW : LONG_WINDOW)) this.longFrameMs.shift();
    if (this.usesBudget) {
      this.longCpuMs.push(safeCpuMs);
      if (this.longCpuMs.length > BUDGET_WINDOW) this.longCpuMs.shift();
    }

    // 4. iOS Low Power Mode 30 Hz VSync Lock Guard:
    // When GPU timestamps are unavailable, Low Power Mode caps rAF to 30 Hz (~33.33 ms)
    // even when CPU + GPU finish in < 5 ms. Detect tight clustering around 33.33 ms with
    // light CPU work (< 5 ms) and hold the current rung instead of stepping to the floor.
    if (!hasGpuMs && this.shortRafMs.length >= SHORT_WINDOW) {
      let near33Count = 0;
      for (const dt of this.shortRafMs) {
        if (dt >= 30.5 && dt <= 36.2) near33Count += 1;
      }
      const sortedRaf = [...this.shortRafMs].sort((a, b) => a - b);
      const sortedCpu = [...this.shortCpuMs].sort((a, b) => a - b);
      const rafIqr = percentileSorted(sortedRaf, 0.75) - percentileSorted(sortedRaf, 0.25);
      const rafMedian = percentileSorted(sortedRaf, 0.5);
      const cpuP75 = percentileSorted(sortedCpu, 0.75);
      this.vsyncLocked =
        cpuP75 < 5.0 &&
        near33Count >= 24 &&
        rafMedian >= 31.0 &&
        rafMedian <= 35.6 &&
        rafIqr <= 3.0;
    } else if (hasGpuMs) {
      this.vsyncLocked = false;
    } else if (this.shortRafMs.length >= 10) {
      // Clear lock promptly if browser returns to 60 Hz (< 22 ms) or CPU work rises >= 5 ms.
      const recent = this.shortRafMs.slice(-10);
      const fastCount = recent.filter((dt) => dt < 22).length;
      const recentCpu = this.shortCpuMs.slice(-10);
      const heavyCpu = recentCpu.filter((c) => c >= 5.0).length;
      if (fastCount >= 6 || heavyCpu >= 6) this.vsyncLocked = false;
    }

    if (this.vsyncLocked) {
      this.sampleStats.vsync30 += 1;
      if (this.usesBudget) this.resetBudgetWindows();
      return this.unchangedResult(nowMs);
    }
    this.sampleStats.sampled += 1;
    if (this.strictP95) return this.sampleP95Window(nowMs, input.eligibleCosts);
    if (this.usesBudget) return this.sampleBudgetWindow(nowMs);

    // 5. Step-down check: p75(last 30) > 18.5 ms AND >= 20/30 frames over budget, 1.5 s settle.
    if (
      this.currentRung < 4 &&
      this.shortFrameMs.length >= SHORT_WINDOW &&
      nowMs - this.lastStepMs >= this.stepDownCooldownMs
    ) {
      let overCount = 0;
      for (const ms of this.shortFrameMs) {
        if (ms > this.stepDownThresholdMs) overCount += 1;
      }
      const sortedShort = [...this.shortFrameMs].sort((a, b) => a - b);
      const p75Short = percentileSorted(sortedShort, 0.75);
      if (overCount >= 20 && p75Short > this.stepDownThresholdMs) {
        const previousRung = this.currentRung;
        const nextRung = (this.currentRung + 1) as RuntimeQualityRung;
        // Bounce ceiling detection: stepped up recently, then forced back down within 12 s.
        if (this.lastStepDirection === "up" && nowMs - this.lastStepUpMs <= this.bounceWindowMs) {
          this.bounceCount += 1;
          this.lockedCeilingRung = nextRung;
          this.ceilingLockUntilMs = this.bounceCount >= 2 ? Number.POSITIVE_INFINITY : nowMs + this.firstBounceLockMs;
        }
        this.currentRung = nextRung;
        this.lastStepMs = nowMs;
        this.lastStepDownMs = nowMs;
        this.lastStepDirection = "down";
        this.settleFramesRemaining = POST_STEP_SETTLE_FRAMES;
        this.shortFrameMs.length = 0;
        this.shortRafMs.length = 0;
        this.shortCpuMs.length = 0;
        this.longFrameMs.length = 0;
        return {
          changed: true,
          direction: "down",
          previousRung,
          rung: this.currentRung,
          vsyncLocked30Hz: this.vsyncLocked,
          ceilingRung: this.effectiveCeilingRung(nowMs),
          allocation: this.allocation,
          effectivePostTier: this.effectivePostTier
        };
      }
    }

    // 6. Step-up check: after 8.0 s post-drop cooldown, p75(last 180) < 12.5 ms & p90 < 14.5 ms.
    const ceiling = this.effectiveCeilingRung(nowMs);
    if (
      this.currentRung > ceiling &&
      this.longFrameMs.length >= LONG_WINDOW &&
      nowMs - this.lastStepDownMs >= this.stepUpCooldownMs &&
      nowMs - this.lastStepMs >= 5000
    ) {
      const sortedLong = [...this.longFrameMs].sort((a, b) => a - b);
      const p75Long = percentileSorted(sortedLong, 0.75);
      const p90Long = percentileSorted(sortedLong, 0.9);
      if (p75Long < this.stepUpP75Ms && p90Long < this.stepUpP90Ms) {
        const previousRung = this.currentRung;
        this.currentRung = (this.currentRung - 1) as RuntimeQualityRung;
        this.lastStepMs = nowMs;
        this.lastStepUpMs = nowMs;
        this.lastStepDirection = "up";
        this.settleFramesRemaining = POST_STEP_SETTLE_FRAMES;
        this.longFrameMs.length = 0;
        return {
          changed: true,
          direction: "up",
          previousRung,
          rung: this.currentRung,
          vsyncLocked30Hz: this.vsyncLocked,
          ceilingRung: ceiling,
          allocation: this.allocation,
          effectivePostTier: this.effectivePostTier
        };
      }
    }

    return this.unchangedResult(nowMs);
  }
}

/**
 * Per-canvas / per-device zero-remount runtime quality state shared between
 * `frameLoop.ts`, `compiler/postprocess.ts`, `postBridge.ts`, and `Prd02ShadowBridge.ts`.
 */
export interface RuntimeQualityCanvasState {
  /** Present only in p95-120 mode. Producers register the optional controls available during this frame. */
  eligibleCosts?: EligibleCosts;
  probeInterval?: number;
  halfResParticles?: boolean;
  rung: RuntimeQualityRung;
  decisions?: readonly RuntimeQualityDecision[];
  /** Budgeted policy: step downs reverted because they did not make frames meaningfully faster (live). */
  ineffective?: readonly RuntimeQualityIneffectiveStep[];
  /** Live sample accounting (diagnostics): `governor.stats`, plus frames the frame loop could not offer it. */
  stats?: () => RuntimeQualityGovernorStats & { readonly notOffered: number; readonly [reason: string]: number };
  pinnedSampleCount?: 1 | 4;
  postTier?: AuraQualityTier;
  renderScale?: number;
  maxPixelRatioCap?: number;
  maxShadowCascades?: 1 | 2 | 3 | 4;
  maxShadowMapSize?: number;
  /** 6.0 visual defaults: `false` once the governor stepped default contact-hardening sun shadows down. */
  defaultContactHardening?: boolean;
  /** 6.0 visual defaults: `false` once the governor stepped the default ambient occlusion down. */
  defaultAmbientOcclusion?: boolean;
  /** 6.1.3: half-res SSR/GTAO ray step-down state before any effect is disabled. */
  reducedRayBudget?: boolean;
  ssrMaxSteps?: 16 | 24 | 32;
  gtaoDirections?: 2 | 4;
  gtaoSteps?: 2 | 4 | 6;
}

export interface ActiveRayBudgetState {
  readonly reducedRayBudget: boolean;
  readonly ssrMaxSteps?: 16 | 24 | 32;
  readonly gtaoDirections?: 2 | 4;
  readonly gtaoSteps?: 2 | 4 | 6;
}

/**
 * 6.1.3: reads live SSR/GTAO half-res ray step-down state from `RuntimeQualityCanvasState` (either directly or derived
 * from the `"p95-120"` decision stack) so post stages lower ray counts before ever disabling an effect.
 */
export function activeRayBudgetFromState(state: RuntimeQualityCanvasState | undefined): ActiveRayBudgetState {
  if (!state) return { reducedRayBudget: false };
  if (state.reducedRayBudget !== undefined) {
    return state.reducedRayBudget
      ? {
        reducedRayBudget: true,
        ssrMaxSteps: state.ssrMaxSteps ?? 16,
        gtaoDirections: state.gtaoDirections ?? 2,
        gtaoSteps: state.gtaoSteps ?? 4
      }
      : { reducedRayBudget: false };
  }
  const decisions = state.decisions;
  if (!decisions || decisions.length === 0) return { reducedRayBudget: false };
  let rayDepth = 0;
  for (let i = 0; i < decisions.length; i += 1) {
    const decision = decisions[i]!;
    if (decision.costCenter !== "ssrGtaoRays") continue;
    const direction = decision.stepDirection ?? (decision.to > decision.from ? "down" : "up");
    rayDepth += direction === "down" ? 1 : -1;
  }
  return rayDepth > 0
    ? { reducedRayBudget: true, ssrMaxSteps: 16, gtaoDirections: 2, gtaoSteps: 4 }
    : { reducedRayBudget: false };
}

const canvasQualityStates = new WeakMap<object, RuntimeQualityCanvasState>();
const deviceQualityStates = new WeakMap<object, RuntimeQualityCanvasState>();

export function ensureRuntimeQualityState(canvas: object): RuntimeQualityCanvasState {
  let state = canvasQualityStates.get(canvas);
  if (!state) {
    state = { rung: 0 };
    canvasQualityStates.set(canvas, state);
  }
  return state;
}

export function runtimeQualityStateFor(canvas: object | null | undefined): RuntimeQualityCanvasState | undefined {
  return canvas ? canvasQualityStates.get(canvas) : undefined;
}

export function bindRuntimeQualityDevice(device: object | null | undefined, state: RuntimeQualityCanvasState): void {
  if (device) deviceQualityStates.set(device, state);
}

export function runtimeQualityDeviceStateFor(device: object | null | undefined): RuntimeQualityCanvasState | undefined {
  return device ? deviceQualityStates.get(device) : undefined;
}

export function clearRuntimeQualityState(canvas: object | null | undefined, device?: object | null): void {
  if (canvas) canvasQualityStates.delete(canvas);
  if (device) deviceQualityStates.delete(device);
}

export interface RuntimeQualityPolicyTraceSummary {
  readonly policy: "p95" | "p95-120";
  readonly finalRung: RuntimeQualityRung;
  readonly ceilingRung: RuntimeQualityRung;
  readonly allocation: RuntimeQualityRungAllocation;
  readonly decisions: readonly RuntimeQualityDecision[];
  readonly ineffective: readonly RuntimeQualityIneffectiveStep[];
  readonly descentHalted: boolean;
  readonly stepDownCount: number;
  readonly stepUpCount: number;
  readonly stats: RuntimeQualityGovernorStats;
  readonly withinBudgetRatio: number | null;
}

export interface RuntimeQualityPolicyComparison {
  readonly trimmedMean90: RuntimeQualityPolicyTraceSummary;
  readonly p95Window120: RuntimeQualityPolicyTraceSummary;
}

function runPolicyTrace(
  policy: "p95" | "p95-120",
  samples: readonly RuntimeQualitySample[] | { readonly count: number; readonly sampleAt: (index: number, rung: RuntimeQualityRung, allocation: RuntimeQualityRungAllocation) => RuntimeQualitySample },
  options: Omit<RuntimeQualityGovernorOptions, "policy"> = {}
): RuntimeQualityPolicyTraceSummary {
  const governor = new RuntimeQualityGovernor({ ...options, policy });
  let lastNowMs = 0;
  let stepDownCount = 0;
  let stepUpCount = 0;
  const isGenerator = "sampleAt" in samples;
  const total = isGenerator ? samples.count : samples.length;
  for (let i = 0; i < total; i += 1) {
    const sample = isGenerator ? samples.sampleAt(i, governor.rung, governor.allocation) : samples[i]!;
    if (Number.isFinite(sample.nowMs)) lastNowMs = sample.nowMs;
    const step = governor.sample(sample);
    if (step.changed) {
      if (step.direction === "down") stepDownCount += 1;
      else if (step.direction === "up") stepUpCount += 1;
    }
  }
  const stats = governor.stats;
  const withinBudgetRatio = stats.evaluatedWindows && stats.evaluatedWindows > 0
    ? (stats.withinBudgetWindows ?? 0) / stats.evaluatedWindows
    : null;
  return {
    policy,
    finalRung: governor.rung,
    ceilingRung: governor.effectiveCeilingRung(lastNowMs),
    allocation: governor.allocation,
    decisions: governor.decisions,
    ineffective: governor.ineffective,
    descentHalted: governor.descentHalted,
    stepDownCount,
    stepUpCount,
    stats,
    withinBudgetRatio
  };
}

/**
 * WP23 side-by-side comparison of the 6.0 90-frame trimmed-mean policy (`"p95"`) and the
 * original 120-frame nearest-rank p95 policy (`"p95-120"`) on identical open-loop or closed-loop traces.
 */
export function compareRuntimeQualityPolicies(
  samples: readonly RuntimeQualitySample[] | { readonly count: number; readonly sampleAt: (index: number, rung: RuntimeQualityRung, allocation: RuntimeQualityRungAllocation) => RuntimeQualitySample },
  options: Omit<RuntimeQualityGovernorOptions, "policy"> = {}
): RuntimeQualityPolicyComparison {
  return {
    trimmedMean90: runPolicyTrace("p95", samples, options),
    p95Window120: runPolicyTrace("p95-120", samples, options)
  };
}
