# Runtime quality governor (`@aura3d/rendering`)

`createAuraApp` runs a `RuntimeQualityGovernor` by default. It moves quality up and down without remounting the scene.
Source: `packages/rendering/src/quality/RuntimeQualityGovernor.ts`, wired in
`packages/engine/src/agent-api/app/frameLoop.ts`. The classes are exported from `@aura3d/rendering`; apps normally
configure it through `createAuraApp` options (`renderer.quality`, `renderer.targetFrameRate`,
`renderer.runtimeQualityPolicy`).

## When it runs

The governor is on when all of these hold:

- the `A3D_QR_TIERS_GOVERNOR` flag is on (default on; `A3D_QR_TIERS` implies it);
- `renderer.quality` is unset or `"auto"` (a fixed tier such as `"high"`, or `{ tier: "high" }`, turns it off);
- the root `quality` option is unset or `"auto"`;
- adaptive quality is not disabled (`renderer.adaptive: false` or `?aura3d-adaptive=0` turns it off), and no fixed tier is
  requested through `?aura3d-quality=<tier>`.

`renderer.targetFrameRate` sets the budget (`1000 / targetFrameRate` ms); without it the budget is `16.67` ms.
`renderer.runtimeQualityPolicy` selects the automatic policy (`"p95"` by default, or `"p95-120"` in the 6.1 source tree).

```ts
import { createAuraApp, scene } from "@aura3d/engine";

// Governed: auto tier, 60 fps budget, default 6.0 sustained-overrun policy ("p95").
const app = createAuraApp("#app", {
  scene: scene(),
  renderer: { quality: "auto", targetFrameRate: 60 }
});
void app.ready();

// Opt-in 6.1 policy: rolling 120-frame nearest-rank p95 over eligible cost centers.
const strictApp = createAuraApp("#app", {
  scene: scene(),
  renderer: { quality: "auto", targetFrameRate: 60, runtimeQualityPolicy: "p95-120" }
});
void strictApp.ready();
```

## Policies

`RuntimeQualityGovernor` implements three policies selected by `RuntimeQualityGovernorOptions.policy`:

### 1. Default in `createAuraApp`: budgeted trimmed-mean (`policy: "p95"`, 6.0+)

The option value `"p95"` is retained for compatibility; since 6.0 it reacts to sustained frame-time overruns rather than
raw vsync tail jitter:

- **Warm-up and exclusions:** ignores the first 2 s / 90 frames after mount, shader-compile frames (`compiledPrograms`
  delta > 0), and stalls over 100 ms (background tabs, asset decode; a stall restarts the 3 s overrun window).
- **Step down:** every 15 presented frames, averages the last 90 frames after dropping the slowest 5% (`BUDGET_TRIM`).
  When that trimmed mean exceeds `targetFrameMs * 1.15` (`BUDGET_OVERRUN_FACTOR`, 19.2 ms at 60 fps) on every
  evaluation for `sustainDownMs` (default 3000 ms) and at least 3 s after the prior step, the governor steps down one
  rung on the budgeted ladder:
  - Rung 1: drops default contact-hardening sun shadows (`defaultContactHardening: false`; authored contact hardening is untouched).
  - Rung 2: caps `maxPostTier` at `"medium"` (default SSR off; GTAO at 2 directions, half resolution).
  - Rung 3: reduces `renderScale` and `resolutionScale` to `0.85`.
  - Rung 4: caps `maxShadowMapSize` at `2048` and drops default ambient occlusion (`defaultAmbientOcclusion: false`).
- **Effect check:** the first full window at least 3 s after a step-down is compared against the triggering frame time.
  If it is not at least 5% faster (`INEFFECTIVE_STEP_GAIN`), the step is reverted immediately, recorded in
  `visualDefaults.governor.ineffective` (and as a decision with `ineffective: true`), and descent stops for the session.
- **Recovery:** when the trimmed mean stays at or under `targetFrameMs * 1.05` (`BUDGET_RECOVERY_FACTOR`) and p90 stays
  under the overrun threshold for `sustainUpMs` (default 10000 ms), it probes one rung back up. An overrun within
  `bounceWindowMs` (12 s) locks the ceiling (`firstBounceLockMs` = 60 s first time, then for the session).

### 2. Opt-in 6.1 policy: 120-frame p95 (`policy: "p95-120"`)

Select `renderer: { runtimeQualityPolicy: "p95-120" }` (or `new RuntimeQualityGovernor({ policy: "p95-120" })`) for the
strict rolling 120-frame nearest-rank 95th-percentile policy:

- **Window & cadence:** evaluates nearest-rank p95 over 120 eligible presented frames, re-evaluated every 30 frames.
- **Step down / step up:** requires **3 consecutive windows** with `p95 > targetFrameMs` for one reduction, and
  **6 consecutive windows** with `p95 < targetFrameMs * 0.8` for one restoration.
- **Cost-center order:** steps one eligible control at a time in fixed order — `probeCadence` → `particleResolution` →
  `shadowTaps` → `renderScale` — skipping any control marked unavailable in `sample.eligibleCosts` and preserving
  authored overrides. Restorations reverse reductions in stack order.
- **Bounce protection:** repeated failed recoveries lock the ceiling to avoid oscillation.
- **Telemetry:** records `costCenter` and `consecutiveWindows` on `RuntimeQualityDecision`, and `lastP95Ms`,
  `windowFrames`, `overWindows`, `underWindows`, `evaluatedWindows` and `withinBudgetWindows` on
  `RuntimeQualityGovernorStats`.

### 3. Direct thermal constructor (`policy` omitted)

Constructing `new RuntimeQualityGovernor()` without `policy` runs the original 5.5.3 thermal 5-rung ladder
(`RUNTIME_QUALITY_LADDER`):

| Rung | Pixel-ratio cap | Resolution scale | Render scale | Max post tier | Shadow cascades | Shadow map | Performance preset |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | mount tier cap | 1.0 | 1.0 | `ultra` | 4 | 4096 | `high` |
| 1 | 1.5 | 0.92 | 0.9 | `high` | 3 | 2048 | `high` |
| 2 | 1.25 | 0.85 | 0.85 | `medium` | 2 | 1024 | `balanced` |
| 3 | 1.0 | 0.75 | 0.75 | `low` | 1 | 1024 | `low` |
| 4 | 1.0 | 0.67 | 0.67 | `low` | 1 | 512 | `low` |

- Ignores the first 45 frames and first 1 s after mount, gaps over 100 ms plus 5 resume frames, and shader-compile frames.
- Steps down when p75 of the last 30 frames > 18.5 ms and >= 20/30 frames exceed budget (1.5 s cooldown); steps up after
  8 s when the last 180 frames have p75 < 12.5 ms and p90 < 14.5 ms.
- Frames clustered at 33.33 ms with < 5 ms CPU work and no GPU timing are detected as a 30 Hz VSync lock (iOS Low Power
  Mode) and hold the current rung.
- Unless the app locked performance quality, steps also scale particles (`1`, `0.9`, `0.75`, `0.6`, `0.5`) and LOD bias
  (`1`, `1.2`, `1.5`, `2`, `2.5`) by rung; the post tier never rises above the mount tier.

## `RuntimeQualityGovernor` API

| Member | Description |
| --- | --- |
| `new RuntimeQualityGovernor(options?)` | Options: `policy` (`"p95" \| "p95-120"`, omit for thermal), `mountTier` (default `"high"`), `targetFrameMs` (default `16.67`), `warmupFrames` (`45`), `warmupMs` (`1000`), `maxValidDeltaMs` (`100`), `stepDownCooldownMs` (`1500`), `stepUpCooldownMs` (`8000`), `bounceWindowMs` (`12000`), `firstBounceLockMs` (`60000`), `sustainDownMs` (`3000`), `sustainUpMs` (`10000`). |
| `sample(input)` | Feeds one `RuntimeQualitySample` (`nowMs`, `rafDeltaMs`, `cpuBodyMs`, optional `gpuMs`, `compiledPrograms`, `eligibleCosts`) and returns `RuntimeQualityStepResult` (`changed`, `direction`, `previousRung`, `rung`, `vsyncLocked30Hz`, `ceilingRung`, `allocation`, `effectivePostTier`). |
| `notifyVisibilityResume()` | Tells the governor the page became visible so the resume spike is ignored. |
| `rung`, `allocation`, `effectivePostTier`, `vsyncLocked30Hz`, `decisions`, `ineffective`, `stats` | Current state, decision history, reverted ineffective steps and window counters. |
| `effectiveCeilingRung(nowMs)` | The best rung allowed at `nowMs` under any bounce lock. |

Helpers `ensureRuntimeQualityState`, `runtimeQualityStateFor`, `bindRuntimeQualityDevice`, `runtimeQualityDeviceStateFor`
and `clearRuntimeQualityState` attach the current rung allocation to a canvas or device for the renderer to read.
Live app diagnostics expose the active governor state under `app.diagnostics().visualDefaults.governor`.

## `QualityGovernor` (internal feature-step governor)

`QualityGovernor` in `packages/rendering/src/quality/QualityGovernor.ts` is a separate, internal governor used by the
`QualityController`; it is not exported from `@aura3d/rendering`. When render scale is pinned at its floor and frame time is
still over budget, it steps one feature down to the next-lower tier's value, in this order: `ssr`, `ambientOcclusion`,
`volumetricFog`, `shadow.cascades`, `shadow.mapSize`, `bloomMipLevels`, `particleBudget`, `msaaSamples`. It restores steps
last-in first-out after sustained headroom and never steps while locked.

## Boundaries

The governor trades resolution, post-processing, shadows, particles and LOD for frame time. It does not promise a frame rate
on any device. Unit tests (`tests/unit/rendering/quality-governor-engagement.test.ts`,
`tests/unit/rendering/wp05-governor-and-sanitization.test.ts`) verify policy state machines and trace decisions; hardware
frame-rate outcomes require real-device runs. See [claims-and-boundaries](../agents/claims-and-boundaries.md).
