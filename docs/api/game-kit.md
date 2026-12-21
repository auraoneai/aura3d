# Game kit: `@aura3d/engine/game`

The game kit is the full game shell for Aura3D routes: lifecycle, pause and results, a DOM HUD, touch controls, juice (camera punch, flash, hit-stop, rumble, particles), game sound and a sound-effect pack. It ships inside the `@aura3d/engine` package as the `./game` subpath. There is no separate package to install.

```ts
import { createGame, sfxUrl } from "@aura3d/engine/game";
```

## Which `createGame`?

| Import | What you get |
| --- | --- |
| `@aura3d/engine/game` | The real kit: HUD, touch, juice, session, sound, evidence beacon. Use this one. |
| `@aura3d/engine` | No game runtime. It throws `AuraGameMigrationError` (`code: "CREATE_GAME_ROOT_UNAVAILABLE"`, `version: 1`, message prefix `CREATE_GAME_ROOT_UNAVAILABLE_V1`) before mounting anything, pointing here. |

Importing `createGame` from `@aura3d/engine/game` is itself the opt-in: the `game` quality-rebuild lane defaults on for this entry point (`A3D_QR_GAME`). An explicit setting still wins, in this order:

1. URL `?a3d-qr=-game`
2. env `A3D_QR=-game` or `A3D_QR_GAME=0`
3. `qualityRebuild: { flags: ["-game"] }` or `"none"` in the options

Passing `qualityRebuild: { flags: ["game"] }`, as the templates do, is still valid and changes nothing.

## Minimal route

```ts
import { createGame, sfxUrl } from "@aura3d/engine/game";

const game = createGame({
  id: "my-route",
  target: "#app",
  scene: buildScene,
  hud: { theme: "motorsport", widgets: [] },
  touch: { preset: "steer-pedals", bindings: { throttle: "throttle", brake: "brake" } },
  sound: { cues: { lap: { id: "lap", asset: { url: sfxUrl("ui.confirm.00") }, volume: 0.7 } } },
  juice: { lap: { shake: 0.2, punch: { fovDeg: 2, ms: 240 } } }
});

game.start();
void game.ready().then(() => { /* mounted */ }); // never a module top-level await: a production build deadlocks on it
```

`game.app` is the mounted Aura app, `game.session` owns pause, time scale, hit-stop and the legal state transitions (`booting`, `loading`, `playing`, `paused`, `transitioning`, `results`, `disposed`), and `game.shell` shows the pause, settings and results menus.

## What is in the kit

- **Session:** `game.session` (`pause`, `resume`, `timeScale`, `scaledDt(dt)`, `hitStop`, `slowMo`), `GameSessionImpl`, `attachSessionLifecycle` (pauses on tab hide and toggles pause on Escape, P and gamepad Start; `createGame` attaches it, so do not bind your own pause action to those keys), `createAccessibility` (reduced motion, reduced flash, high contrast), `loadSettings`, `saveSettings`.
- **HUD:** `mountHud`, `HUD_THEMES` (`arcade-neon`, `motorsport`, `sports-broadcast`, `sci-fi-telemetry`, `fighting`, `tabletop`, `plain`, `storybook`, `ink-scroll`, `sky-expedition`), `createWidget`, `screenFraction`, `registerGameFonts`, `drawCanvasMinimap`, `updateCompass`, `compassBearing`.
- **Menus and screens:** `createGameShell`, `createTitleScreen`, `createLoadingScreen`, `createPauseMenu`, `createSettingsMenu`, `createResultsMenu`, `createAboutMenu`, `createContextLostScreen`, `createMenu`, `runTransition`, `domTransitionDriver`, `wireContextLoss`.
- **Touch and bindings:** `mountTouchControls` with the presets `twin-stick`, `dpad-2btn`, `dpad-4btn`, `steer-pedals`, `aim-drag`, `flight`, `lane-swipe`, `flippers` (`TOUCH_PRESET_GENRE` maps each to a genre); `createBindingStore` for rebindable keys with validation and persistence.
- **Juice:** `createJuice`, `createTweenEngine`, `createOverlayDriver`, `createRumbleDriver`, `createCameraShake`, `createHitStop`, `createFxParticlePass`, `fxPoolSceneNodes`, `FX_PRESETS`, `audioReactive`.
- **Feel and VFX sheets:** `createImpactRig`, `createProceduralSfx`, `ScreenFx`, `drainPopups`, `GameRng` ([game-feel.md](game-feel.md)); `createFlipbookAtlas`, `createGradingLut` ([game-vfx-sheets.md](game-vfx-sheets.md)).
- **Sound:** the `sfx` pack, `SFX_IDS`, `sfxUrl(id)`, `AUDIO_BUSES`.
- **Record and replay:** `game.record()`, `game.replay(recording)`, `createInputRecorder`, `createDeterministicReplayer`, `serializeReplayRecording`, `parseReplayRecording`, `hashReplayState`.
- **Presentation and HMR:** `createPresentationMode`, `shouldEnablePresentationMode`, `emitAiActivity`, `createHotState`, `preserveHotState`.
- **Autoplay:** `createAutoplayHarness`, `readAutoplayFlag` ([game-autoplay.md](game-autoplay.md)).
- **Motion:** `attachToBone`, `faceTowards`, `createLocomotion`, `createHandBounce`, `createTwoHandGrip`, `createImpactWorld`, `clearCameraEye`, `createSmoothFollow3`, `createFixedStepPresenter`, `createSnapshotInterpolator`, `checkDoubleFrame`, `createFootSlideMeter` (the `motion-*.md` pages).
- **First frame and evidence:** `warmPrograms`, `summarizeTextureUpgrade`, `texturedNodesReady`, `installGameBeacon`, `installEvidenceChannel`, `createPerfRing`, `jitterReport`.

Subpaths: `@aura3d/engine/game/art`, `@aura3d/engine/game/capture` (`captureFromUrl`, `lookManifest`, `lookSignature`), `@aura3d/engine/game/util` and `@aura3d/engine/game/styles.css`. `@aura3d/engine/v5/game` exports the same surface for apps built on `@aura3d/engine/v5`.

`game.reset()` clears game-owned particles, tweens and hit-stops, then runs your `onReset` callback; scene, physics, HUD, input and audio state stay yours to restore there.

## Notes

- The kit is built from `packages/game` in this repository. That workspace package is private; the published surface is the subpath.
- `game.shell.showResults(values)` exists on the contract, but the shipped games render their own results DOM. Verify it on your route before relying on it.

## Related pages

- Entry guide with every subsystem: [build-a-browser-game.md](../guides/build-a-browser-game.md). Agent walkthrough: [build-a-game.md](../agents/build-a-game.md).
- Names on one page: `docs/api/game-cheatsheet.md`.
- Deterministic loop and hooks: `docs/api/qa-kit.md`. Safety net: `docs/api/safety-net.md`. Procedural audio: `docs/api/audio-synth.md`. Production GLBs: `docs/api/model-loader.md`. Scatter and merge: `docs/api/scatter-merge.md`. Shader chunks: `docs/api/glsl-chunks.md`. Cel pass: `docs/api/toon.md`. Racket sports: `docs/api/ball-flight.md`, `docs/api/racket-athlete-rig.md`.
