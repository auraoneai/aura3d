# Build a browser game with Aura3D

This is the entry page for game work. It lists every game subsystem Aura3D ships, shows a minimal example for each major genre kit, and links to the reference page for each one. Every code block here is typechecked against the current source.

Aura3D gives you the parts around the renderer that a game needs: a game shell (HUD, touch, pause, results, sound, juice), deterministic genre kits, input with buffering and replay, collision and combat helpers, game feel, record and replay, rollback netcode, physics, navigation, and QA hooks. You write the rules that make your game yours, the level, the art and the camera.

## Pick a starting point

Scaffold a template, then read its README. Each one is a playable route you extend.

| Template | Starts you with | README |
| --- | --- | --- |
| `mini-game` | Platformer on `game.platformer`, typed player asset, buffered jump, score, reset | [mini-game](../../packages/create-aura3d/templates/mini-game/README.md) |
| `racing-starter` | Track route on the racing kit, chase camera, laps | [racing-starter](../../packages/create-aura3d/templates/racing-starter/README.md) |
| `falling-blocks-starter` | Falling-block board on `game.fallingBlocks` | [falling-blocks-starter](../../packages/create-aura3d/templates/falling-blocks-starter/README.md) |
| `fighting-game` | 1v1 on `game.fighting` with a stage preset | [fighting-game](../../packages/create-aura3d/templates/fighting-game/README.md) |
| `arena-shooter` | Top-down arena shooter | [arena-shooter](../../packages/create-aura3d/templates/arena-shooter/README.md) |
| `character-controller` | Third-person character movement and animation | [character-controller](../../packages/create-aura3d/templates/character-controller/README.md) |
| `starter-game` | Smallest game scaffold | [starter-game](../../packages/create-aura3d/templates/starter-game/README.md) |

```bash
npx create-aura3d@latest my-game --template mini-game
cd my-game && npm install && npm run dev
```

## Two layers: the root `game` namespace and `@aura3d/engine/game`

| Layer | Import | What it is |
| --- | --- | --- |
| Gameplay building blocks | `game`, `games`, `gameFeel`, `net` from `@aura3d/engine` | Pure, deterministic kits you step with `dt`: genre rules, input, bodies, collision, combat, camera director, effects, HUD bindings, evidence. They run headless and in tests. |
| Game shell | `createGame` and friends from `@aura3d/engine/game` | Mounts the app and adds the session (pause, time scale, hit-stop), DOM HUD, touch controls, menus, sound, juice, replay, presentation mode, HMR state and autoplay. |
| Shell styles | `import "@aura3d/engine/game/styles.css"` | Default HUD, menu and touch styles. |
| Art direction checks | `@aura3d/engine/game/art` | `defineArtDirection`, `auditArtDirection`, `canvasBlankCheck`, `GAME_GENRES`. |
| Look capture | `@aura3d/engine/game/capture` | `captureFromUrl`, `lookManifest`, `lookSignature`. |
| Small helpers | `@aura3d/engine/game/util` | `clampTimeScale`, `nowSeconds`. |
| Versioned entry | `@aura3d/engine/v5/game` | The same `createGame`, mounted through `@aura3d/engine/v5` with its own physics provider. Use it only if your scene builders come from `@aura3d/engine/v5`. |

`createGame` from the root `@aura3d/engine` is a stub. It throws an `AuraGameMigrationError` with `code: "CREATE_GAME_ROOT_UNAVAILABLE"` before mounting anything. Import it from `@aura3d/engine/game`.

The game shell source lives in `packages/game`, a private workspace package that is not published to npm. The published surface is the `@aura3d/engine/game` subpath.

## Every subsystem at a glance

| Subsystem | Names | From | Reference |
| --- | --- | --- | --- |
| Game shell | `createGame`, `game.start()`, `game.ready()`, `game.session`, `game.shell`, `game.reset()`, `game.dispose()` | `/game` | [game-kit.md](../api/game-kit.md) |
| HUD | `mountHud`, `HUD_THEMES`, `screenFraction`, `drawCanvasMinimap`, `updateCompass` | `/game` | [game-kit.md](../api/game-kit.md) |
| Menus and screens | `createGameShell`, `createTitleScreen`, `createPauseMenu`, `createSettingsMenu`, `createResultsMenu`, `createLoadingScreen`, `createContextLostScreen` | `/game` | [game-kit.md](../api/game-kit.md) |
| Touch and bindings | `mountTouchControls`, `TOUCH_PRESET_GENRE`, `createBindingStore`; root `game.touchControls` | `/game`, root | [game-kit.md](../api/game-kit.md) |
| Sound | `sfx`, `SFX_IDS`, `sfxUrl`, `createProceduralSfx` | `/game` | [game-feel.md](../api/game-feel.md) |
| Juice | `createJuice`, `createTweenEngine`, `createOverlayDriver`, `createRumbleDriver`, `createCameraShake`, `createHitStop`, `FX_PRESETS` | `/game` | [game-kit.md](../api/game-kit.md) |
| Game feel | `gameFeel.create`, `gameFeel.hitStopDefaults`; `createImpactRig`, `ScreenFx`, `drainPopups`, `GameRng` | root, `/game` | [game-feel.md](../api/game-feel.md) |
| VFX sheets and grading | `createFlipbookAtlas`, `createGradingLut` | `/game` | [game-vfx-sheets.md](../api/game-vfx-sheets.md) |
| Genre kits | `game.platformer`, `game.racing`, `game.arcadeKart`, `game.carSoccer`, `game.racketSports`, `game.fallingBlocks`, `game.fighting`, `games.createMiniGolfState` | root | [genre-kits.md](../agents/genre-kits.md), [game-runtime.md](../api/game-runtime.md) |
| Input | `app.input`, `game.input`, `game.inputReplay`, `game.inputReplayDriver`, `game.exportReplay`, `game.importReplay` | root | [game-runtime.md](../api/game-runtime.md#gameinput) |
| Bodies and collision | `game.kinematicBody`, `game.jumpAssist`, `game.collisionWorld`, `game.planarCollisionWorld`, `game.collider.*`, `game.trigger.*` | root | [game-runtime.md](../api/game-runtime.md#gamecollisionworld) |
| Combat | `game.combatWorld`, `game.hitbox`, `game.hurtbox`, `game.guardbox`, `game.pushbox`, `game.combatEvents` | root | [game-runtime.md](../api/game-runtime.md#gamecombatworld) |
| Camera and effects | `game.cameraDirector`, `game.effects`, `game.effectPresets` | root | [game-runtime.md](../api/game-runtime.md#gamecameradirector) |
| HUD bindings, accessibility | `game.hud.*`, `game.accessibility.*`, `game.eventLog` | root | [game-runtime.md](../api/game-runtime.md#hud-source-helpers) |
| Loops | `createFixedStepLoop`, `game.frameLoop`, `game.loop`; `createFixedStepPresenter`, `createSnapshotInterpolator`, `createRenderInterpolator` | root, `/game` | [qa-kit.md](../api/qa-kit.md), [motion-snapshot-interpolator.md](../api/motion-snapshot-interpolator.md) |
| Record and replay | `game.record()`, `game.replay()`, `createInputRecorder`, `createDeterministicReplayer`, `hashReplayState`, `REPLAY_SCHEMA` | `/game` | this page |
| Headless simulation | `game.simulation`, `game.runSimulation`, `game.inspector` | root | [game-runtime.md](../api/game-runtime.md#deterministic-stepping) |
| Netcode | `net.room`, `net.sync`, `net.predict`, `net.syncTest`, `net.rewindHitbox`, `net.fixed`, `net.createLoopbackPair` | root | this page |
| Presentation mode | `createPresentationMode`, `shouldEnablePresentationMode`, `emitAiActivity` | `/game` | this page |
| HMR state | `createHotState`, `preserveHotState` | `/game` | this page |
| Autoplay | `createAutoplayHarness`, `readAutoplayFlag`, `AUTOPLAY_FLAG_NAMES` | `/game` | [game-autoplay.md](../api/game-autoplay.md) |
| Motion helpers | `attachToBone`, `faceTowards`, `createLocomotion`, `createHandBounce`, `createTwoHandGrip`, `createImpactWorld`, `clearCameraEye`, `createSmoothFollow3`, `checkDoubleFrame`, `createFootSlideMeter`, `runMotionGate` | `/game` | [motion helpers](#motion-helpers) |
| Racket and ball sports | `game.racketSports()`: `scoring`, `ballFlight`, `athleteRig` | root | [ball-flight.md](../api/ball-flight.md), [racket-athlete-rig.md](../api/racket-athlete-rig.md) |
| Objective markers | `prefabs.objectiveMarker`, `prefabs.objectiveMarkerPoses` | root | [objective-marker.md](../api/objective-marker.md) |
| Physics | `app.physics`, root `physics` namespace, `@aura3d/engine/physics`, `@aura3d/physics-rapier` | root, subpaths | [physics.md](../concepts/physics.md) |
| Navigation | root `navigation` (`bake`, `path`), `@aura3d/navigation-recast` | root, package | [navigation-recast README](../../packages/navigation-recast/README.md) |
| QA hooks | `installQaHooks`, `readQaParams`, `createCountedRng`, `installQaTelemetryHooks`, `installVirtualGamepads`, `createQaOfflineAudio` | root | [qa-kit.md](../api/qa-kit.md) |
| First frame | `warmPrograms`, `summarizeTextureUpgrade`, `wireContextLoss` | `/game` | [game-kit.md](../api/game-kit.md) |

## The game shell

`createGame` mounts the scene and returns at once. Drive your rules from `game.app.onFrame`, and step them with `game.session.scaledDt(dt)` so pause, slow motion and hit-stop apply.

```ts
import { looks, primitives, scene } from "@aura3d/engine";
import { createGame, sfxUrl } from "@aura3d/engine/game";
import "@aura3d/engine/game/styles.css";

const game = createGame({
  id: "coin-dash",
  target: "#game",
  scene: () =>
    scene()
      .add(looks.preset("outdoor-day"))
      .add(primitives.box({ name: "player" })),
  hud: { theme: "arcade-neon", widgets: [{ id: "score", kind: "score", anchor: "top-left", label: "Score" }] },
  touch: { preset: "dpad-2btn", bindings: { jump: "jump" } },
  sound: { cues: { coin: { id: "coin", asset: { url: sfxUrl("ui.confirm.00") }, volume: 0.7 } } },
  juice: { coin: { shake: 0.2, hitStop: 0.04 } }
});

let score = 0;
game.app.onFrame(({ dt }) => {
  const step = game.session.scaledDt(dt); // honours pause, slow-mo and hit-stop
  if (step > 0) score += 0;
});
game.start();
void game.ready().then(() => {
  score += 10;
  game.hud.set("score", score);
  game.juice.fire("coin");
  game.sound?.cue("coin");
});
```

Never `await game.ready()` at module top level. A production Vite build can deadlock on it and the page stays black.

- HUD themes: `arcade-neon`, `motorsport`, `sports-broadcast`, `sci-fi-telemetry`, `fighting`, `tabletop`, `plain`, `storybook`, `ink-scroll`, `sky-expedition`.
- HUD widget kinds: `score`, `timer`, `meter`, `combo`, `lives`, `objective`, `speedometer`, `prompt`, `minimap`, `indicator`.
- Touch presets: `twin-stick`, `dpad-2btn`, `dpad-4btn`, `steer-pedals`, `aim-drag`, `flight`, `lane-swipe`, `flippers`.
- Session states: `booting`, `loading`, `title`, `playing`, `paused`, `results`, `transitioning`, `context-lost`, `disposed`.

## Genre kits

The kits own motion, rules and events as deterministic code. You own the art, the level, the opponent behaviour, the camera and the HUD. Say "built on the Aura3D platformer kit", not "a complete platformer".

| Kit | Provides | Example |
| --- | --- | --- |
| `game.platformer(level)` | Fixed-step player motion (gravity, coyote time, jump buffer, dash, fast fall), platforms, moving platforms, collectibles, hazards, checkpoints, lives, finish, events | [below](#platformer) |
| `game.racing({ route })` | Route-following vehicle (unicycle or bicycle model), throttle, brake, steer, drift, boost, off-track drag, checkpoints, laps, contact resolution, chase camera snapshot | [below](#racing) |
| `game.arcadeKart({ route })` | Kart physics with drift charge, mini-turbo, boost, rivals, bump and spin hazards; `game.grandPrixRoad` builds the roadway nodes | [genre-kits.md](../agents/genre-kits.md#arcade-kart) |
| `game.carSoccer(options)` | Car and ball physics, boost, hop, kickoff reset, bumps, simple teammate, striker and keeper AI; `game.carSoccerPitch` builds the pitch | [genre-kits.md](../agents/genre-kits.md#car-soccer) |
| `game.racketSports()` | Tennis-style scoring, exact event-time ball flight, athlete rig solver | [genre-kits.md](../agents/genre-kits.md#racket-sports) |
| `game.fallingBlocks(options)` | Seeded seven-piece board, move, rotate, soft and hard drop, hold, lock delay, line clears, score, level, combo, checksum, replay | [below](#falling-blocks) |
| `game.fighting(options)` | Input mapping, moves with frame data, hit and hurt boxes, kinematic bodies, combat world, camera director, hit effects, basic opponent AI; stages from `games.fighting.stagePreset` | [below](#fighting) |
| `games.createMiniGolfState()` | Physics-backed mini golf: shoot, step, reset, metrics; `games.miniGolfScene`, `prefabs.miniGolfHole`, `prefabs.miniGolfCourse` | [below](#mini-golf) |
| `game.locomotion(options)` | Picks idle, run, jump, fall, land and hit clips from motion state | [game-runtime.md](../api/game-runtime.md) |

Platformer and racing routes that bind gameplay to a real level or track asset use the geometry helpers: `game.assetBoundPlatformerLevel`, `game.platformerSceneBinding`, `game.platformerCameraRig`, `game.assetBoundRacingRoute`, `game.racingSceneBinding`, `game.racingCameraRig`, and the presentation node builders (`game.racingRoadMesh`, `game.platformerGroundMesh` and the rest). `game.certifyPlatformerGeometry` and `game.certifyRacingGeometry` check that the car or character contact point sits on the drawn surface. See [game-runtime.md](../api/game-runtime.md#certified-racingplatformer-geometry-contracts).

### Platformer

```ts
import { createAuraApp, game, looks, primitives, scene } from "@aura3d/engine";

const level = game.platformer({
  id: "meadow-1",
  start: { x: 0, y: 1 },
  finish: { x: 12, y: 1 },
  platforms: [{ id: "ground", x: -2, y: 0, width: 16, height: 1 }],
  collectibles: [{ id: "coin-1", x: 4, y: 1.5, value: 50 }],
  checkpoints: [{ id: "mid", x: 6, y: 1 }],
  hazards: [{ id: "spikes", x: 8, y: 1, width: 1, height: 0.3 }]
});

const app = createAuraApp("#app", {
  scene: scene()
    .add(looks.preset("outdoor-day"))
    .add(primitives.capsule({ name: "hero" }).runtime(game.runtimeNode("hero"))),
  ...looks.appOptions("outdoor-day")
});
const input = app.input({
  actions: { left: ["KeyA", "ArrowLeft"], right: ["KeyD", "ArrowRight"], jump: ["Space"], dash: ["ShiftLeft"] },
  axes: { moveX: { negative: "left", positive: "right" } },
  bufferMs: 120
});
const hero = app.nodes.require("hero");

app.onFrame(({ dt }) => {
  input.update(dt);
  const state = level.step(dt, {
    moveX: input.axis("moveX"),
    jumpPressed: input.buffered("jump"),
    jumpHeld: input.held("jump"),
    dashPressed: input.pressed("dash")
  });
  hero.setPosition(state.player.x, state.player.y, 0);
  for (const event of level.consumeEvents()) console.log(event.type);
});
```

### Racing

```ts
import { game } from "@aura3d/engine";

const race = game.racing({
  route: {
    id: "oval",
    closed: true,
    width: 14,
    points: [{ x: 0, y: -30 }, { x: 30, y: 0 }, { x: 0, y: 30 }, { x: -30, y: 0 }],
    checkpoints: [0.25, 0.5, 0.75]
  },
  lapsToWin: 3
});

let snapshot = race.snapshot();
for (let frame = 0; frame < 240; frame += 1) {
  snapshot = race.step(1 / 60, { throttle: true, steer: 0, boost: frame > 120 });
}
for (const event of race.consumeEvents()) if (event.type === "lap") console.log("lap", event.lap);
export const racingResult = { lap: snapshot.lap, lapsToWin: snapshot.lapsToWin };
```

Feed solver-resolved positions back with `race.resolveContact(position)` so barriers and other cars stop the car in gameplay, not only on screen. `race.camera()` returns the chase camera pose.

### Falling blocks

```ts
import { game } from "@aura3d/engine";

const board = game.fallingBlocks({ width: 10, height: 20, seed: 7 });

board.move(-1);
board.rotate(1);
board.hardDrop();
const state = board.tick(30);
export const blocksResult = { score: state.score, lines: state.lines, next: state.queue[0], checksum: board.checksum() };
```

The pieces are `game.fallingBlockPieces` (`I J L O S T Z`). The same seed and actions give the same `checksum()`, and `board.replay()` returns every action with its frame.

### Fighting

```ts
import { createAuraApp, game, games, looks, primitives, scene } from "@aura3d/engine";

const stage = games.fighting.stagePreset("neon-dojo");
const fight = game.fighting({ playerId: "player", opponentId: "opponent", autoListen: true });

const app = createAuraApp("#app", {
  scene: stage.nodes
    .reduce((builder, node) => builder.add(node), scene())
    .add(looks.preset("arena-fight"))
    .add(primitives.capsule({ name: "player" }).runtime(game.runtimeNode("player", { tags: ["fighter"] })))
    .add(primitives.capsule({ name: "opponent" }).runtime(game.runtimeNode("opponent", { tags: ["fighter"] }))),
  ...looks.appOptions("arena-fight")
});
const player = app.nodes.require("player");
const opponent = app.nodes.require("opponent");

app.onFrame(({ dt }) => {
  const snapshot = fight.update(dt);
  player.setPosition(...snapshot.player.position);
  opponent.setPosition(...snapshot.opponent.position);
});
```

Swap the capsules for typed fighter models (`model(assets.playerFighter)`) before you show the route to anyone. The fighting walkthrough is [docs/examples/fighting-game.md](../examples/fighting-game.md).

### Mini golf

Mini golf runs on the physics solver, so load it first.

```ts
import { createAuraApp, games, preloadPhysics } from "@aura3d/engine";

async function main(): Promise<void> {
  await preloadPhysics();
  const golf = games.createMiniGolfState();
  const shot = games.miniGolfPointerShot({ x: 400, y: 500 }, { x: 400, y: 380 });
  golf.shoot(shot);
  const metrics = golf.step(240);
  console.log(metrics);
  createAuraApp("#app", { scene: games.miniGolfScene() });
}
void main();
```

## Apply the genre look

A game with correct mechanics on flat lighting still reads as a prototype. Apply the genre look before you add props, then run the look-dev loop from [art-direction.md](../agents/art-direction.md).

| Genre | Look | The frame should read as |
| --- | --- | --- |
| platformer | `outdoor-day` | blue sky, fog depth, warm key light, gold pickups glowing |
| racing | `golden-hour` | low warm sun, rim light on the car, asphalt reflection |
| fighting, arena | `arena-fight` | spotlight cones, rim light on fighters, dark crowd |
| falling blocks | `neon-arcade` | neon piece colours, glossy board, bloom on line clears |
| character | `outdoor-day` | silhouette against horizon fog, contact shadow |

`looks.preset(id)` adds environment light, key shadow, fog, background and the post grade; spread `looks.appOptions(id)` into `createAuraApp` for its pixel-ratio and quality caps. Capture frames with `aura3d look capture --route / --shots opening,mid,action`, judge them, fix one thing per round.

## Typed assets

Characters, vehicles, arenas and props come from typed assets, not primitives or raw URLs.

```bash
npx @aura3d/cli@latest assets resolve "animated humanoid fighting character" --name playerFighter --profile fighting-character
npx @aura3d/cli@latest assets add ./assets/arena.glb --name arena
```

Import `assets` from `./aura-assets` and mount `model(assets.playerFighter)`. Never write `model("playerFighter")`, a raw `.glb` URL, `new GLTFLoader()` or `import * as THREE`. Clip names come from the asset metadata; drive them with `createAnimationController` (see [animation-runtime-events.md](../api/animation-runtime-events.md)) or `createHumanoidAnimator` from `@aura3d/engine/animation` (see [humanoid-motion.md](../api/humanoid-motion.md)). Asset workflow: [asset-workflow.md](../agents/asset-workflow.md).

## Game feel

The root `gameFeel` kit works without the shell; the shell adds juice per event.

```ts
import { gameFeel } from "@aura3d/engine";

const feel = gameFeel.create({ budgetMs: 2 });
feel.hitStop(gameFeel.hitStopDefaults.heavy);
feel.slowMo(0.4, 300);
const stepMs = feel.effectiveDt(16.7); // scaled frame delta for gameplay
feel.update(16.7);
export const feelResult = { stepMs, snapshot: feel.snapshot() };
```

`feel.damageFlash`, `feel.speedLines` and `feel.landingDust` spawn effects when you pass `effects` or `app`. In the shell, `juice: { hit: { shake, punch, flash, hitStop, rumble, fx } }` maps each game event to camera punch, flash, shake and particles. For hit-stop and camera trauma on real time, zero-asset sound cues, screen flash, score popups and a seeded RNG, use `createImpactRig`, `createProceduralSfx`, `ScreenFx`, `drainPopups` and `GameRng` ([game-feel.md](../api/game-feel.md)).

## Record, replay and determinism

Keep the simulation pure and seeded: no `Math.random`, `Date` or `performance.now` inside it. Then three tools apply.

- `createFixedStepLoop({ step, render })` (root) runs fixed steps with catch-up and exposes `alpha` for render interpolation; `advance(n)` steps it by hand in tests ([qa-kit.md](../api/qa-kit.md)).
- `game.inputReplay(events)` and `game.inputReplayDriver(input, plan)` (root) replay recorded input frames into a `game.input` controller ([game-runtime.md](../api/game-runtime.md#gameinput)).
- `createInputRecorder` and `createDeterministicReplayer` (`/game`) record key, pointer and action events with state checkpoints, then replay headless or in real time and compare checkpoint hashes. A shell game has the same thing as `game.record()` and `game.replay(recording)`.

```ts
import { createDeterministicReplayer, createInputRecorder, hashReplayState } from "@aura3d/engine/game";

const sim = { x: 0 };
const recorder = createInputRecorder({ gameId: "coin-dash", seed: 7, attachDom: false });
for (let frame = 0; frame < 60; frame += 1) {
  if (frame === 10) recorder.recordAction("jump");
  sim.x += 1;
  if (frame % 30 === 0) recorder.checkpoint(sim);
  recorder.advanceFrame();
}
const recording = recorder.stop();

const replay = { x: 0 };
const result = createDeterministicReplayer(recording).runHeadless(() => {
  replay.x += 1;
  return replay;
});
export const replayResult = { deterministic: result.deterministic, hash: hashReplayState(replay) };
```

`serializeReplayRecording` and `parseReplayRecording` store a recording as JSON (`REPLAY_SCHEMA` is `aura3d.game-replay/1`).

## Netcode

The root `net` namespace has rollback and client-server prediction. `net.predict({ mode: "rollback", ... })` runs a GGPO-style session over an `Int32Array` state; `net.predict({ mode: "client-server", ... })` predicts and reconciles a transform and keeps a hitbox history for lag-compensated shots (`net.rewindHitbox`). `net.room` opens a room over a transport (`net.createLoopbackPair` for tests), `net.sync` replicates state columns, `net.fixed` is Q16 fixed-point maths, and `net.syncTest` forces rollbacks every frame to prove the step is bit-exact.

```ts
import { net } from "@aura3d/engine";

// Two-player rollback over an in-memory loopback: state is an Int32Array, inputs are ints.
const step = (state: Int32Array, inputs: readonly number[]) => {
  state[0] = (state[0] ?? 0) + (inputs[0] ?? 0);
  state[1] = (state[1] ?? 0) + (inputs[1] ?? 0);
};
const check = net.syncTest({ initialState: new Int32Array(2), frames: 120, checkDistance: 7, stepFn: step });

const session = net.predict({ mode: "rollback", localPlayerIndex: 0, initialState: new Int32Array(2), stepFn: step });
session.advanceFrame(1, 0);
export const netResult = { deterministic: check.ok, frame: session.getStats().currentFrame };
session.close();
```

There is no hosted relay or matchmaking service; you bring the transport and the server.

## Presentation mode, HMR state and autoplay

```ts
import { createAuraApp, primitives, scene } from "@aura3d/engine";
import { createAutoplayHarness, createHotState, createPresentationMode, emitAiActivity, readAutoplayFlag, shouldEnablePresentationMode } from "@aura3d/engine/game";

const app = createAuraApp("#app", { scene: scene().add(primitives.box({ name: "player" })) });

// Keep tuning state across Vite HMR reloads.
const tuning = createHotState("coin-dash:tuning", { jumpVelocity: 8 }, import.meta.hot);
tuning.patch({ jumpVelocity: 9 });

// ?present=1 turns on a slow orbit camera and a live activity feed.
if (shouldEnablePresentationMode()) {
  const presentation = createPresentationMode(app, { target: [0, 0.5, 0], radius: 6 });
  presentation.start();
  emitAiActivity({ tool: "tune", summary: "Raised jump height", status: "pass" });
}

// ?autoplay=1 lets a bot play, holds the results, then restarts.
const run = { finished: false };
const autoplay = createAutoplayHarness({
  bot: { step: () => ({ moveX: 1 }) },
  isFinished: () => run.finished,
  onRestart: () => { run.finished = false; },
  enabled: readAutoplayFlag()
});
app.onFrame(({ dt }) => {
  const botInput = autoplay.step(dt);
  if (botInput) console.log(botInput.moveX);
  autoplay.tick(dt);
});
```

- Presentation mode orbits the camera, pauses on user input and resumes after `autoResumeIdleMs`. `emitAiActivity` posts a line to its feed from anywhere (it dispatches `PRESENTATION_ACTIVITY_EVENT`).
- `createHotState(id, initial, import.meta.hot)` returns `get`, `set`, `patch`, `reset` and a `version` that counts HMR reloads. `preserveHotState(hot, key, capture, restore)` is the one-line form.
- `readAutoplayFlag` reads `?autoplay`, `?autopilot` or `?demo` (`AUTOPLAY_FLAG_NAMES`). The harness never touches the simulation, so replays stay deterministic ([game-autoplay.md](../api/game-autoplay.md)).

## Physics and navigation

Most genre kits do not need a rigid-body solver: the platformer, racing, falling-block and fighting kits step their own deterministic motion. Reach for physics when objects must push, stack, roll or break.

- `app.physics` on a mounted app: bodies declared with `.physics({...})` on scene nodes, impulses, joints, sensors, raycasts and collision layers (`createCollisionLayers`).
- The root `physics` namespace and `@aura3d/engine/physics` for standalone worlds and the advanced solvers.
- `@aura3d/physics-rapier` is the Rapier backend. Call `await preloadPhysics()` before constructing a world, `game.collisionWorld`, or `games.createMiniGolfState` synchronously.

Read [physics.md](../concepts/physics.md) and the package READMEs for [@aura3d/physics](../../packages/physics/README.md) and [@aura3d/physics-rapier](../../packages/physics-rapier/README.md).

For pathfinding, the root `navigation` namespace bakes a navmesh and answers `navigation.path` queries; `@aura3d/navigation-recast` adds Recast/Detour generation, crowds and offline navmesh import ([README](../../packages/navigation-recast/README.md)).

## Motion helpers

Believable characters and contacts come from small solvers in `@aura3d/engine/game`:

| Need | Names | Page |
| --- | --- | --- |
| Props on a hand or head bone | `attachToBone`, `resolveBone`, `boneAliases` | [motion-attach.md](../api/motion-attach.md) |
| Enemies that face the player | `faceTowards`, `yawToFace`, `facingError` | [motion-facing.md](../api/motion-facing.md) |
| Procedural walk and run | `createLocomotion`, `proceduralLegSwing` | [motion-locomotion.md](../api/motion-locomotion.md) |
| Dribble a ball under the palm | `createHandBounce`, `measureHandBall` | [motion-hand-bounce.md](../api/motion-hand-bounce.md) |
| Two-handed bat, racket or rifle grip | `createTwoHandGrip`, `solveTwoHandGrip`, `measureGrip` | [motion-two-hand-grip.md](../api/motion-two-hand-grip.md) |
| Contact impacts and feedback | `createImpactWorld`, `createImpactFeedback` | [motion-impact.md](../api/motion-impact.md) |
| Follow camera that does not clip walls | `clearCameraEye`, `createCameraClearance` | [motion-camera-clear.md](../api/motion-camera-clear.md) |
| Smooth follow and damping | `createSmoothFollow3`, `smoothDamp` | [motion-smoothing.md](../api/motion-smoothing.md) |
| Draw between fixed steps at 120 and 144 Hz | `createFixedStepPresenter`, `createRecordBlend`, `runMotionGate` | [motion-presenter.md](../api/motion-presenter.md) |
| Snapshot interpolation with a snap rule | `createSnapshotInterpolator`, `mixNumber`, `mixVec3` | [motion-snapshot-interpolator.md](../api/motion-snapshot-interpolator.md) |
| Catch a model drawn twice | `checkDoubleFrame`, `detectCoincidentModels` | [motion-double-frame.md](../api/motion-double-frame.md) |
| Catch sliding feet | `createFootSlideMeter` | [motion-foot-slide.md](../api/motion-foot-slide.md) |

## When a route counts as a playable game

A route is a playable browser game when:

- it imports only published `@aura3d/engine` APIs;
- the primary actors and world are typed assets, not primitive stand-ins;
- keyboard (and touch, on mobile) input visibly changes game state;
- restart returns it to a known state;
- at least one score, fail, completion or round loop changes state;
- desktop and mobile frames show the main subject under the genre look;
- `?autoplay=1` plays a full run, shows the results and loops.

Collect runtime state with `game.evidence(app, { input, bodies, events, hud })` after one stepped frame, publish QA hooks with `installQaHooks`, and run:

```bash
npx @aura3d/cli@latest assets validate-game --profile fighting-character --no-placeholders --require-license
npx @aura3d/cli@latest check-deploy --dist dist
```

Claim labels: [claims-and-boundaries.md](../agents/claims-and-boundaries.md). Checklist before calling a game done: [new-game-checklist.md](../agents/new-game-checklist.md).

## Reference index

- Game shell reference: [game-kit.md](../api/game-kit.md); names on one page: [game-cheatsheet.md](../api/game-cheatsheet.md).
- Root game runtime reference (input, bodies, collision, combat, kits, HUD, evidence): [game-runtime.md](../api/game-runtime.md).
- Genre kit boundaries with runnable examples: [genre-kits.md](../agents/genre-kits.md).
- Agent walkthrough and rules: [build-a-game.md](../agents/build-a-game.md), [build-playbook.md](../agents/build-playbook.md), [game-example-standards.md](../agents/game-example-standards.md), [game-showcase-build.md](../agents/game-showcase-build.md), [lessons-learned.md](../agents/lessons-learned.md).
- QA and feel: [qa-kit.md](../api/qa-kit.md), [game-autoplay.md](../api/game-autoplay.md), [game-feel.md](../api/game-feel.md), [game-vfx-sheets.md](../api/game-vfx-sheets.md).
- Sports and markers: [ball-flight.md](../api/ball-flight.md), [racket-athlete-rig.md](../api/racket-athlete-rig.md), [objective-marker.md](../api/objective-marker.md).
- Characters: [humanoid-motion.md](../api/humanoid-motion.md), [animation-runtime-events.md](../api/animation-runtime-events.md).
- Physics: [physics.md](../concepts/physics.md), [physics runtime](../physics/runtime.md).
- Workflow and example indexes: [docs/workflows/README.md](../workflows/README.md), [docs/examples/README.md](../examples/README.md); the Aura Slam conversion record: [ARCHITECTURE.md](../aura-slam/ARCHITECTURE.md).
- Game workflows: [game-conversion-playbook.md](../workflows/game-conversion-playbook.md), [game-portfolio-consolidation.md](../workflows/game-portfolio-consolidation.md), [elevenlabs-game-audio.md](../workflows/elevenlabs-game-audio.md), [game-names.md](../workflows/game-names.md), [render-gate-motion.md](../workflows/render-gate-motion.md).
- Skills for coding agents: `aura3d-browser-game` and `aura3d-game-art` in `packages/aura3d-cli/skills/`.
