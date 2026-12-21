# Audio synth kit (`@aura3d/audio`, also `@aura3d/engine/audio`)

The synth kit generates game sound in code: a cue bank of oscillator and noise layers, a lookahead step sequencer for music, continuous tone loops for drones and beds, and a sprite-sheet player for recorded takes. It needs no audio files for synthesised cues.

It sits on the page's single `AudioContextManager`, so the one-`AudioContext`-owner rule holds: the kit never constructs a context itself. For sample-backed game audio, use [`createGameSoundEngine`](../audio/README.md#game-sound-engine); for the overview of the whole audio package, see [docs/audio/README.md](../audio/README.md).

```ts
import { createCueBank, createStepSequencer, createToneLoop, noteFrom, SCALES, scaleSemitones } from "@aura3d/engine/audio";

const note = noteFrom(523.25); // C5
const bank = createCueBank({
  cues: {
    coin: { layers: [{ freq: note(12), type: "triangle", dur: 0.14, gain: 0.2, slideTo: note(19) }] },
    // A layer function reads the level you pass to play(): the pitch climbs with a combo.
    match: { layers: ({ level }) => [{ freq: note(scaleSemitones(SCALES.pentatonic, level)), type: "triangle", dur: 0.16 }] },
    crash: {
      layers: [
        { freq: 190, type: "sawtooth", dur: 0.32, slideTo: 55 },
        { kind: "noise", dur: 0.26, gain: 0.11, freq: 430, q: 0.7, slideTo: 110 }
      ],
      priority: 1,
      duckMusic: { amount: 0.6, ms: 700 }
    }
  },
  muteKey: "KeyM" // default; `false` turns the binding off
});

bank.install(); // first pointerdown/keydown/touchstart unlocks audio, M toggles mute
bank.play("coin");
bank.play("match", { level: combo });
```

## Cues

A cue is a list of layers. A **tone layer** is an oscillator with an exponential attack/decay envelope, an optional pitch glide (`slideTo`), `delay`, `detune` and an optional filter. A **noise layer** is deterministic filtered noise (`kind: "noise"`, an LCG, never `Math.random`: a simulation's random stream stays untouched) with an optional cutoff sweep. `layers` may be a function of `{ level, pitch, gain }`.

Per-cue limits: `priority` (cues with `priority > 0` may use 1.5x the voice budget), `cooldownMs`, `maxConcurrent`, and `duckMusic` (dip the music bus while the cue sounds).

`play()` returns `false` when the bank is locked, muted, cooling down or over budget, so callers never need to check state.

## Bank

| Member | Purpose |
| --- | --- |
| `unlock()` | Create the graph and resume the context. Call from a gesture; safe to repeat. Resolves `false` if the context cannot start. |
| `install(target?, { unlockEvents, onMuteChange })` | Wire first-gesture unlock and the mute key. Ignores `event.repeat`, modified keys and key presses inside form fields. Returns a remover. |
| `setMuted` / `toggleMute` / `muted` | Master mute with a short fade. A mute set before `unlock()` is honoured. |
| `setMusicLevel(level, timeConstant)` | Music bus level with a smooth transition. |
| `duck(amount, ms)` | Dip the music bus, then recover to the remembered level. |
| `voice({ at, dur, freq, ... })` | Schedule one oscillator voice at an absolute time (sequencers use it). |
| `dispose()` | Remove listeners and close the context through the manager. |

Options: `cues`, `manager` or `context` (inject for tests/offline), `masterGain`, `sfxGain`, `musicGain`, `maxVoices` (default 24), `noiseSeed`, `now`.

## Music and beds

- `createStepSequencer(bank, { bpm, stepsPerBeat, step })` is a lookahead scheduler on the music bus: your `step(index, at, stepSeconds, voice)` callback schedules notes at sample-accurate times. `start()`, `stop()`, `setBpm()`. `stepsPerBeat` defaults to 2 (eighth notes) and `lookahead` to 0.2 s.
- `createToneLoop(bank, { voices, noise, filter, bus })` is a continuous, parameter-driven bed (engine drone, wind, pad). Call `start()`, then `set({ pitch, cutoff, gain, noiseGain })` each frame to move it smoothly; it starts silent until driven.

```ts
const seq = createStepSequencer(bank, {
  bpm: 132,
  step: (index, at, stepSeconds, voice) => {
    if (index % 2 === 0) voice({ at, dur: stepSeconds * 0.9, gain: 0.12, freq: note(scaleSemitones(SCALES.minorPentatonic, index % 5)) });
  }
});
seq.start();

const drone = createToneLoop(bank, { voices: [{ freq: 55, type: "sawtooth" }], filter: { type: "lowpass", freq: 600 } });
drone.start();
drone.set({ pitch: 1.2, cutoff: 900 });
```

## Recorded takes: `createSampleSlices`

For sounds that are recorded rather than synthesised (a racket hit, a footstep) several takes sit back to back in one sprite sheet. `createSampleSlices(bank, { sprites })` plays one slice per call on the bank's buses:

```ts
import { createCueBank, createSampleSlices } from "@aura3d/engine/audio";

const bank = createCueBank({ cues: {}, sfxGain: 1 });
const slices = createSampleSlices(bank, {
  sprites: {
    hit: {
      url: "/audio/racket.wav",
      offsets: [0, 0.3, 0.6], // three 0.24 s takes in one file
      duration: 0.24,
      fallback: (ctx) => makeSyntheticHit(ctx) // played whole if the sheet never loads
    }
  },
  random: Math.random // optional; default is a seeded LCG
});
slices.preload(); // start fetching while a menu is open
bank.install(); // first gesture unlocks the context
// after bank.unlock(): slices.buildFallbacks() right away, slices.prepare() decodes the sheets
slices.play("hit", { gain: 0.6, pan: -0.2, lowpass: 4400, rate: 1.01 });
```

A play never repeats the previous take of the same sprite (`(previous + 1 + floor(random * (takes - 1))) % takes`), plays only that slice, and builds `source -> low-pass (if `lowpass`) -> gain -> panner (if `pan`) -> bus`. Before the sheet is decoded, or if it fails, the `fallback` buffer is played whole. `play()` returns the take index (`-1` for the fallback) or `null` when nothing sounded (locked, muted, not running, no buffer). `stopAll()` silences sounding takes; `setBuffer(name, buffer)` supplies an already-decoded sheet.

Sprite URLs, offsets and durations are copied when the slices are created; create a new instance to change them. Preloading can start before audio unlock, and overlapping calls wait for the same downloads. A failed download remains absent until the instance is invalidated.

If a sheet may depend on cookies or other authorization, its owner must call `slices.setSecurityContext(generation)` whenever that authorization changes, including on sign-out. Use a non-secret, nonempty generation string, or omit it to clear on sign-out. Every call invalidates the previous downloads and decoded buffers, stops and disconnects active slice voices, and allows a fresh `preload()` or `prepare()`; even reusing the same string invalidates. The instance cannot detect cookie changes or changes hidden inside a custom fetch function, so callers must signal them. This explicit lifecycle does not provide automatic isolation when those calls are missed. Custom fetch functions may accept a second argument containing an abort signal; late responses are discarded even if they ignore it.

Call `slices.dispose()` before disposing its bank to stop voices and invalidate pending work. Disposal is idempotent and leaves the bank under its owner's control.

How a game maps a contact to gain, pan, filter and rate stays in the game; the kit only plays slices. `CuePlayParams.data` carries a free-form payload to a cue's layer function (a frequency, a contact record).

## Notes

`midiToHz`, `semitoneHz`, `noteFrom(baseHz)`, `SCALES` (major, minor, pentatonic, minorPentatonic), `scaleSemitones(scale, degree)` (wraps by octaves, both directions) and `createNoiseSource(seed)`.

## Relation to the rest of the audio stack

- `createGameSoundEngine` (same package) plays authored audio assets with spatial voices, a reverb send and a master limiter. This kit is for games that generate their sounds in code; both share the same `AudioContextManager`.
- `createGameAudio` (`@aura3d/engine` root) is the route-facing controller used by the game kit; its cues may also be procedural (`play` callback).
- `audio.soundscape` (`@aura3d/engine` root) is a separate zero-asset ambience synthesiser with an offline WAV renderer for film takes.

See [docs/audio/README.md](../audio/README.md) for the full map.

## Examples in the repo

- `examples/shared/runner-kit/audio-kit.ts` wraps `createCueBank`, `createStepSequencer` and `setMusicLevel` for the runner ports (`examples/splat-rush-port/audio.ts` uses it).
- `examples/aura-slam/audio/audio.ts` is built on the bank, `createSampleSlices` and the `data` payload. `tests/unit/aura-slam/audio.test.ts` replays the original game's audio against a recording fake context and compares gains, pans, filters, rates and takes.
- Kit tests: `tests/unit/audio-synth/synth.test.ts`, `tests/unit/audio-synth/sample-slices.test.ts`.
