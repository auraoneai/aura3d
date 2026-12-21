# Game feel: hit-stop, shake, procedural SFX, screen fx, score popups and a seeded RNG

Aura3D has two game-feel layers:

- **`@aura3d/engine/game` feel kit** (this page's main section): `createImpactRig`, `createProceduralSfx`, `ScreenFx`, `flashStrength`, `vignetteOpacity`, `REDUCED_FLASH_CAP`, `drainPopups`, `POPUP_LIMIT` and `GameRng`, plus the procedural VFX sheets `createFlipbookAtlas` and `createGradingLut` ([game-vfx-sheets.md](game-vfx-sheets.md)). These are the pieces the live games share for contact feel.
- **Root `gameFeel` namespace** on `@aura3d/engine` (section below): `gameFeel.create(options)` and `gameFeel.hitStopDefaults`, a frame-budgeted kit for slow-mo, hit-stop, damage flash, speed lines and landing dust that spawns real scene effects.

The juice layer of `createGame` (`createJuice`, camera punch, flash, rumble, particles) is on [game-kit.md](game-kit.md); the motion-side `createHitStop`, `createCameraShake` and `createImpactFeedback` are on [motion-impact.md](motion-impact.md).

## `@aura3d/engine/game` feel kit

The rig runs on real frame time, so a hit-stop never freezes the game for good ([lessons-learned.md](../agents/lessons-learned.md) M2); everything here is presentation-side except `GameRng`, which the simulation owns.

```ts
import { createImpactRig, createProceduralSfx, drainPopups, flashStrength, GameRng, ScreenFx, type ScorePopup } from "@aura3d/engine/game";

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const rng = new GameRng(20261101);          // sim: every gameplay draw goes through rng.next()
const sim = { x: 0, popups: [] as ScorePopup[] };
const rig = createImpactRig();              // presentation
const sfx = createProceduralSfx();
const fx = new ScreenFx();
let popupSeq = 0;

export function onHit(strength: number): void {
  rig.trigger({ freezeSeconds: 0.045, trauma: 0.5 * strength, fovKickDeg: 3 });
  sfx.play("impact", strength);
  fx.flash("#ffd36b", flashStrength(0.4, reducedMotion));
}

// each rendered frame, with the REAL frame delta
export function frame(realDt: number, baseEye: [number, number, number], baseFov: number) {
  const f = rig.step(realDt);
  sim.x += f.simDt * (1 + rng.next());      // simDt is 0 while the hit-stop holds
  const { fresh, nextSeq } = drainPopups(sim.popups, popupSeq);
  popupSeq = nextSeq;
  for (const popup of fresh) console.log(popup.text); // show each popup once
  const [sx, sy, sz] = f.shakeOffset;
  return { eye: [baseEye[0] + sx, baseEye[1] + sy, baseEye[2] + sz], fov: baseFov + f.fovDeltaDeg, roll: f.shakeRoll };
}
```

- **`createImpactRig({ reducedMotion? })`.** `trigger({ freezeSeconds, trauma, fovKickDeg })` caps the freeze at 0.14 s, clamps trauma to 1 and the FOV kick to -8..10 degrees. `step(realDt)` clamps `realDt` to 0..0.1 s and returns `{ simDt, frozen, shakeOffset, shakeRoll, fovDeltaDeg }`; the shake (1.8/s decay, 0.22 m, 0.04 rad) comes from `createCameraShake`, the freeze from `createHitStop(0)`, and the FOV kick decays at `exp(-9.5 dt)` to exactly 0. Reduced motion (default: the `prefers-reduced-motion` query) zeroes shake and FOV but keeps the freeze. `reset()` after a restart.
- **`createProceduralSfx()`.** Six zero-asset cues (`pickup`, `perfect`, `impact`, `boost`, `whoosh`, `tick`), one oscillator and envelope each, on the shared `AudioContextManager` (unlocked on first use). `play(cue, intensity)` is a silent no-op headless, while the page is hidden or while `setMuted(true)`.
- **`ScreenFx`.** Three click-through fixed layers: `flash(color, strength)` (screen blend, 0.35 s fade), `reveal(color, instant?)` / `clearReveal()` (a disc that grows from 50% 62% over the frame), and `vignette(multiplier, boost, color, seconds, steady?)`. `flashStrength` caps a flash at `REDUCED_FLASH_CAP` (0.1) under reduced motion; `vignetteOpacity` is 0 below x2 and at most 0.5. The event-to-flash mapping stays in the game.
- **`drainPopups(list, nextSeq)`.** A sim keeps the last `POPUP_LIMIT` (64) `ScorePopup`s and never clears them; reading by index stalls once the list is full, so the HUD drains by `seq` and keeps the returned `nextSeq`.
- **`GameRng`.** A seeded counted stream over `createCountedRng`: `next()` draws, `count` says how many draws a run took, so a replay mismatch shows up as a count difference.
- **Prove it.** A unit test steps the rig through a hit sequence on real time and asserts the sim resumes (`frozen` false within 0.15 s) and that `simDt` is never frozen by game time; `node tools/game-checks/run.mjs <slug>` flags hit-stop timers counted on game time (`hitstop-time`).

## Root `gameFeel` (`@aura3d/engine`)

`gameFeel.create(options?)` returns a `GameFeel` kit. Every trigger returns a receipt (`{ accepted, reason?, effectId? }`) instead of faking success, and `update(dtMs)` reports per-update cost against `budgetMs` (default 2 ms).

| Member | What it does |
| --- | --- |
| `slowMo(scale, durationMs)`, `hitStop(durationMs)` | Time effects. With `time` (an app's `app.time`) attached, `hitStop` forwards to `app.time.hitStop(seconds, { scope: "global" })`; detached, step gameplay with `effectiveDt(dtMs)`. |
| `damageFlash(color, position?)`, `speedLines(intensity, position?)`, `landingDust(position)` | Pixel effects. They need an `effects` port (the root `game.effects(...)` controller satisfies it) or `app` with a bound feel bus; without either they return `accepted: false`. |
| `update(dtMs)`, `snapshot()` | Advance and read the `aura-game-feel` snapshot (time scale, frozen, active effects, budget telemetry). |
| `nodes()`, `clear()`, `setEnabled(enabled)`, `effectsWired` | Scene nodes to add, reset, toggle, and whether pixel effects are wired. |

`gameFeel.hitStopDefaults` holds the fighting-kit durations in seconds: `light` 0.045, `heavy` 0.07, `special` 0.1, `default` 0.06.

```ts
import { game, gameFeel } from "@aura3d/engine";

const feel = gameFeel.create({ effects: game.effects({ poolSize: 32 }) });

export function onHeavyHit(position: [number, number, number]): void {
  feel.hitStop(gameFeel.hitStopDefaults.heavy * 1000); // milliseconds
  feel.damageFlash("#ff5a3c", position);
}

export function frame(dtMs: number): number {
  feel.update(dtMs);
  return feel.effectiveDt(dtMs); // step gameplay with this while detached from app.time
}
```
