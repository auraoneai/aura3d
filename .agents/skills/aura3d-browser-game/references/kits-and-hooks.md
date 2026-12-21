# Kits and hooks for browser games

Eleven ports and a tennis rebuild each copied the same shell code. The pieces below
are now library surface: start from them instead of hand-rolling a HUD, an input
store, a fixed-step loop, QA hooks or a synth. Every name here is verified against
`docs/api/*.md` and the source; if an import fails, the installed version is older
than these docs: stop and report instead of re-creating the kit.

## Pick the piece

| Need | Use | Import |
| --- | --- | --- |
| Lifecycle, pause, results, DOM HUD, touch controls, juice, game sound | the game kit: `createGame`, `mountHud`, `createJuice`, `sfxUrl` | `@aura3d/engine/game` |
| Deterministic fixed-step simulation and automated checks | `createFixedStepLoop`, `installQaHooks`, `readQaParams`, `createCountedRng` | `@aura3d/engine` |
| Procedural sound cues, a mute key, ducking, step sequencer, engine drone | `createCueBank`, `createStepSequencer`, `createToneLoop`, `noteFrom`, `SCALES` | `@aura3d/engine/audio` |
| Recorded takes (several hits in one sprite sheet) | `createSampleSlices` | `@aura3d/engine/audio` |
| Rebindable keys with validation and persistence | `createBindingStore` | `@aura3d/engine/game` |
| Racket and ball sports | `game.racketSports()`: `ballFlight`, `scoring`, `athleteRig` | `@aura3d/engine` |
| A black-frame safety net and a GPU diagnostics panel | `installSafetyNet` | `@aura3d/debug` |
| `?autoplay=1` flag and the results-hold-then-restart loop | `readAutoplayFlag`, `createAutoplayHarness` | `@aura3d/engine/game` |
| Draw a fixed-step sim between steps, with a snap rule | `createSnapshotInterpolator`, `mixNumber`, `mixVec3` | `@aura3d/engine/game` |
| Hit-stop, camera trauma, FOV kick, zero-asset cues, screen flash, score popups, seeded RNG | `createImpactRig`, `createProceduralSfx`, `ScreenFx`, `drainPopups`, `GameRng` | `@aura3d/engine/game` |
| Flipbook VFX sheets and grading LUTs with no image files | `createFlipbookAtlas`, `createGradingLut` | `@aura3d/engine/game` |
| Humanoid clip playback with cross-fades and distance-driven feet | `createHumanoidAnimator`, `humanoidLocomotionTime` | `@aura3d/engine/animation` |
| Deterministic record and replay with checkpoint hashes | `game.record()`, `game.replay()`, `createInputRecorder`, `createDeterministicReplayer` | `@aura3d/engine/game` |
| State that survives Vite HMR; `?present=1` orbit and activity feed | `createHotState`, `preserveHotState`, `createPresentationMode`, `emitAiActivity` | `@aura3d/engine/game` |
| Rollback or client-server netcode | `net.predict`, `net.room`, `net.syncTest` | `@aura3d/engine` |
| A painted game sky; a soft or arena-fixed sun shadow | `sky.gradient({ mid, haze, sun: { glow } })`, key `shadow: { softness, fit }` | `@aura3d/engine` |

`createGame` from `@aura3d/engine` throws `AuraGameMigrationError` (`CREATE_GAME_ROOT_UNAVAILABLE_V1`) before mounting anything.
The real kit is the `@aura3d/engine/game` entry, and importing it turns the `game`
quality-rebuild lane on by default. Do not add a `qualityRebuild` flag list by hand.

## Deterministic replay and QA hooks

A browser spec, a capture tool and the live smoke all drive the page through
`window.__AURA_<NAME>__`. Install it once with `installQaHooks(name, options)` and
keep the `state` hook plain data: never put engine objects in it.

```ts
import { createFixedStepLoop, installQaHooks, readQaParams } from "@aura3d/engine";

const config = readQaParams({ seed: { type: "number", default: 1 }, manual: { type: "flag" } });
const loop = createFixedStepLoop({
  manual: config.manual,
  isActive: () => ready,
  step: () => sim.advance(readInput()),
  render: () => draw()
});
const qa = installQaHooks("my-game", {
  ready: () => ready,
  seed: config.seed,
  state: () => sim.snapshot(),
  stepFrames: (n, input) => { for (let i = 0; i < n; i++) sim.advance(input); draw(); },
  reset: (seed) => { sim = new Sim(seed ?? config.seed); draw(); },
  app: () => app
});
loop.start();
```

Rules that came out of the ports:

- Keep the simulation a pure fixed-timestep module with a seedable RNG
  (`createCountedRng` exposes a draw counter so a replay can assert it). It never
  touches the DOM, `Math.random`, `Date` or `performance.now`.
- Record a scripted input run from the original or the reference build in two
  independent sessions, derive the tolerance from their spread, and replay it as a
  unit test. The Crayon ports match to 1e-6 or better; Aura Slam matches the
  original engine bit for bit.
- Anything that advances inside the render callback (autoplay, assist swings)
  makes extra renders change the game: render once per step in manual mode.
- Read `?manual=1`, `?warmup=`, `?seed=` through `readQaParams`, not by hand.

Telemetry and harnesses (root `@aura3d/engine`; signatures in
[the QA kit](https://github.com/auraoneai/aura3d/blob/main/docs/api/qa-kit.md)):

- `installQaTelemetryHooks` is `installQaHooks` plus the `hooks.checkState`,
  `hooks.measureFrame`, `hooks.telemetry` and `hooks.resetTelemetry` methods:
  non-finite state paths (`findNonFinitePaths`), GPU-flushed frame time, and a
  stuck flag when the drawn pixels stay identical while input keeps arriving.
  `createQaRunMonitor` is the same monitor without the hooks.
- `installVirtualGamepads()` gives four scripted `"standard"` pads
  (`hold`, `setAxis`, replay tokens such as `"Pad1A"`) for gamepad specs.
- `createQaOfflineAudio()` locks an `OfflineAudioContext` to the sim clock and
  `analyzeQaAudioSamples` measures peak/RMS dBFS, clipped samples, silence and
  onset counts, so audio specs run headless.
- Dev-only feel tuning: `createAuraTuneOverlay({ id, schema })` from
  `@aura3d/engine/devtools` puts tuning constants on live sliders (`?tune`);
  its `overlay.diffBlock` method prints the changes to paste back into source.

## Autoplay, interpolation and feel

The 30 live games each carried their own copy of these; the copies are now library
calls and every live game uses them. Use them instead of writing your own.

```ts
import { createFixedStepLoop } from "@aura3d/engine";
import { createAutoplayHarness, createImpactRig, createSnapshotInterpolator, GameRng, mixNumber, readAutoplayFlag } from "@aura3d/engine/game";

const rng = new GameRng(seed);                          // the sim's only randomness
const rig = createImpactRig();                          // hit-stop + trauma on REAL frame time
const autopilot = readAutoplayFlag(location.search);    // ?autoplay=1, ?autopilot=1, ?demo
const autoplay = createAutoplayHarness({ bot: { step: () => botInput(sim) }, isFinished: () => sim.over, restartDelay: 3, onRestart: restart });
const presenter = createSnapshotInterpolator({
  snapshot: () => ({ x: sim.x }),
  blend: (a, b, t) => ({ x: mixNumber(a.x, b.x, t) }),
  snap: { distance: 5, position: (s) => s.x }           // a teleport shows the new step
});
const loop = createFixedStepLoop({
  step: (dt) => { sim.advance(autopilot ? autoplay.step(dt)! : keys(), rng); presenter.afterStep(); },
  render: (frame) => { const f = rig.step(frame); if (autopilot) autoplay.tick(frame); draw(presenter.present(loop, true), f); }
});
```

- Every game supports `?autoplay=1`; the bot stays game code and feeds the same
  input path as the keys. Fold `autoplay.diag()` into the QA hook state.
- `rig.trigger({ freezeSeconds, trauma, fovKickDeg })` on a hit; the freeze always
  ends because the rig counts real time (lessons-learned M2).
- Sound: `createProceduralSfx().play("impact", strength)` for zero-asset cues next
  to `createCueBank`; flashes through `ScreenFx` with `flashStrength` (reduced motion caps it).

## Leaving and reopening a game

When a route unmounts, cancel your own animation frames, timers and input
listeners, then `await game.dispose()` before mounting the next session.
The game also starts teardown if the host app reports disposal. Await the
game's disposal promise even in that case so cleanup failures reach the caller.
For a standalone engine app use `await app.disposeAsync()`.

If the host can disappear first, put your own cleanup in an idempotent
function. Register it with `app.onRenderTermination?.(({ state }) => {
if (state === "disposed") stopInputsAndTimers() })` and call it from route
teardown too. Keep pause and resume separate from permanent disposal.

Exercise the production route twice. Leave once while loading and once during
play. Reopen on the same canvas, verify a single input advances the new session
once, and check that the old session no longer advances or plays sound.

## Production safety net

For any route you ship, install the safety net and keep `?diag=1` working. It is
opt-in: with `safety` unset the handle is inert and only parses the switches.

```ts
import { installSafetyNet } from "@aura3d/debug";

const net = installSafetyNet({ safety: true, canvas, app });
const { post, shadow, env, quality } = net.switches; // read before building the scene
// after each drawn frame: net.sample(framesDrawn);
```

`?post=0 ?shadow=0 ?env=0 ?sky=0 ?aa=0 ?quality=low ?tm=aces ?heal=0 ?diag=1` are
the switches; your game decides what each one changes. A canvas that stays black
for about 23 samples reloads one rung down (`no-aa`, `no-post`, `aces-tone`,
`no-env`, `no-shadow`, `low-quality`), logs `SAFETY_BLACK_FRAME`, and the next page
logs `SAFETY_COMPAT_MODE`. Never replace this with a blanket `qualityRebuild` pin
that disables post-processing for every player. `createBlackFrameWatch` is the
watch inside it, exported for custom wiring.

Frame-rate drops are handled separately: `createAuraApp` runs
`RuntimeQualityGovernor` by default (5 rungs, no remount) unless a fixed
`renderer.quality` tier or `renderer.adaptive: false` turns it off
([quality governor](https://github.com/auraoneai/aura3d/blob/main/docs/api/quality-governor.md)).

## Sound

`createCueBank({ cues, muteKey })` sits on the page's single `AudioContextManager`,
so the one-owner rule holds: never write `new AudioContext(`. Call `bank.install()`
for first-gesture unlock and the mute key, then `bank.play(id, { level })`. Bind
`play` to simulation events, not to key presses, so replays sound the same.

## Racket sports

`game.racketSports().ballFlight(config)` is exact event-time flight (bounce, net,
tape, boards) in court units with a different axis convention from the simple
`stepBallPhysics` (z up, net at y = 0). `scoring` is a pure game, match and
tiebreak state machine that defaults to tennis. `athleteRig` has `locomotion`,
`applyLimbs` and `solveKnee`. Line calls, AI and costumes stay game code.

## Converting an existing game

Follow the order used for Aura Slam: capture a deterministic reference, write the
typed contract, transcribe the pure simulation behind differential tests, port
render, input, audio and UI behind that contract, then gate on replay, matching
frames, a real-input play-through and a production-build check before swapping the
route. See `docs/aura-slam/ARCHITECTURE.md` and
`docs/workflows/game-conversion-playbook.md`.
