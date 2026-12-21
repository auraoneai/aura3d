# Audio in Aura3D

Aura3D audio is a Web Audio layer for browser games, scenes and animation episodes. It has two public entry points:

- **`@aura3d/engine/audio`**: the full `@aura3d/audio` package re-exported through the engine (the same names; `@aura3d/audio` is also published on its own). It covers context ownership, clips and sources, buses and mixers, spatial voices, effects, a sample-backed game sound engine, a procedural synth kit, loudness metering, and timeline/caption/waveform checks for episodes.
- **`@aura3d/engine`** (root): route-level helpers built on that package: `createGameAudio`, the `audio` namespace (`soundscape`, `acoustics`, `reverbZones`, `graph`), the offline QA harness `createQaOfflineAudio` / `analyzeQaAudioSamples`, and `createAudioStemManifest` for episode packages.

Game routes usually start from the game kit's sound options and `sfxUrl` ids in `@aura3d/engine/game` (see [game-kit.md](../api/game-kit.md)); drop to `@aura3d/engine/audio` when you need direct control.

| Doc | What it covers |
| --- | --- |
| [audio-synth.md](../api/audio-synth.md) | Procedural cue bank, step sequencer, tone loops and sprite-sheet takes (`createCueBank`, `createStepSequencer`, `createToneLoop`, `createSampleSlices`). |
| [animation-audio.md](animation-audio.md) | Episode helpers: the voice/music/SFX/ambient mixer, episode audio readiness, caption sync, timeline mix snapshots, review waveforms. |
| [qa-kit.md](../api/qa-kit.md) | `createQaOfflineAudio` and `analyzeQaAudioSamples` for deterministic headless audio checks. |
| [../animation/README.md](../animation/README.md) | Character animation and the Animation & YouTube Broadcast Factory (voice timing, visemes, broadcast mix). |

## Context ownership and lifecycle

One `AudioContext` per page, owned by `AudioContextManager`. Every other part of the stack (mixers, the synth kit, the game sound engine, `createGameAudio({ browserContext: true })`) uses a manager's context rather than constructing its own.

- `AudioContextManager.shared()` returns the page-wide manager; `new AudioContextManager({ context })` wraps one you supply (tests, `OfflineAudioContext`).
- `manager.unlockOnGesture()` resumes the context on the first pointer, key or touch event and returns a remover; `unlock()`, `suspend()`, `resume()`, `state`, `onStateChange(listener)` and `dispose()` cover the rest of the lifecycle. The manager also listens for `visibilitychange` and `pagehide`.
- `AudioSystem` pairs a manager with an `AudioMixer` (`system.mixer`). When `system.contextManager.setContext(next)` swaps the context, the mixer is rebuilt on the new context with its bus routes, volumes and mute state.
- `attachFocusPolicy(window, gameMixer, "duck-on-blur" | "mute-on-blur" | "none")` ducks or mutes a game mixer while the page is blurred; `focusHandlersForMixer` returns the same handlers without attaching them.

## Clips, sources and loading

- `AudioClip` wraps a decoded `AudioBuffer` (`duration`, `channels`, `sampleRate`).
- `AudioSource` plays a clip, a media element, a media stream or an arbitrary node: `play`, `stop`, `pause`, `resume`, `playSprite(offset, duration)`, `fade`, `setVolume`, `setPlaybackRate(rate, rampMs)`, `setDetune`, `setLoopRegion`, and a filter chain (`setFilters`). `createAudioFilter(context, options)` builds a `BiquadFilterNode`.
- `createMediaElementAudioSourceAdapter`, `createMediaStreamAudioSourceAdapter` and `createExternalAudioNodeAdapter` wrap `<audio>`/`<video>`, `MediaStream` and foreign nodes with explicit ownership rules.
- `AudioFileManager` fetches and decodes audio into clips with caching, byte/entry budgets, integrity and origin checks, progress callbacks, leases (`acquire`) and a security-context generation that invalidates cached data when authentication changes. `probeFormat` / `formatExtension` pick between the Opus-in-WebM and AAC-in-M4A encodings that packs ship.
- `AudioAnalyser` / `createAudioAnalyser` read frequency and time-domain data from any node.

## Buses and mixers

- `AudioMixer` owns a `master` bus and named buses (`createBus`, `getBus`, `listBuses`, `evidence()`); each `AudioBus` has `input`, `output`, `setVolume`, `mute`.
- `createGameMixer(context, options)` builds `music`, `sfx` and `voice` buses with dialogue ducking (`setDialogueActive`, default ducking ratio `0.35`) and one mute switch, and returns a `GameMixerEvidence` snapshot from every setter.
- `createAnimationAudioMixer(context, options)` builds `voice`, `music`, `sfx` and `ambient` buses for episodes (see [animation-audio.md](animation-audio.md)).
- `createMasterChain` is the game sound engine's master stage: headroom gain, an optional glue compressor, a limiter with a `-1` dBFS default ceiling, a makeup trim that cancels the browser compressor's automatic makeup gain, and a `WaveShaperNode` safety clip (`safetyClipCurve`).

```ts
import { AudioContextManager, AudioMixer, attachFocusPolicy, createGameMixer } from "@aura3d/engine/audio";

const manager = AudioContextManager.shared();
manager.unlockOnGesture();
const mixer = new AudioMixer(manager.context);
const sfxBus = mixer.createBus("sfx");
sfxBus.setVolume(0.8);

const game = createGameMixer(manager.context, { musicVolume: 0.6 });
game.setDialogueActive(true); // ducks music
attachFocusPolicy(window, game, "mute-on-blur");
```

## Spatial audio

- `PositionalEmitter` is a positioned voice: distance model and attenuation (`refDistance`, `maxDistance`, `rolloffFactor`), a directional cone, Doppler, occlusion (a number or an `OcclusionHook` callback), a filter chain and HRTF or equal-power panning. Call `update(listenerPosition, listenerVelocity?)` each frame; `evidence()` reports the resolved gain, pose and whether it fell back to software attenuation.
- Pure helpers for the same math: `computeDistanceAttenuation`, `computeConeGain`, `computeDopplerShift`, `resolveOcclusion`, `applyOcclusionToGain`, `occlusionLowpassFrequency`.
- `AudioListener` owns the listener transform (`setTransform`, `sync()`), a master volume and a master filter. `syncListener(listener, now, pose)` writes a pose to a native `AudioListener`, using the `positionX…upZ` params where they exist and `setPosition`/`setOrientation` otherwise.
- `SpatialAudio` is a lighter panner wrapper; `SceneAudioBridge` binds scene nodes to the listener, `SpatialAudio` sources or `PositionalEmitter`s and copies their world transforms on `update()`.

```ts
import { AudioClip, AudioContextManager, AudioListener, PositionalEmitter } from "@aura3d/engine/audio";

declare const buffer: AudioBuffer; // decoded audio, for example from AudioFileManager
const context = AudioContextManager.shared().context;
const listener = new AudioListener({ context });
const emitter = new PositionalEmitter({
  context,
  clip: new AudioClip({ buffer }),
  listener,
  position: { x: 4, y: 0, z: -2 },
  attenuation: { model: "inverse", refDistance: 1, maxDistance: 40 },
  loop: true
});
emitter.play();

function frame(listenerPos: { x: number; y: number; z: number }): void {
  listener.setTransform(listenerPos);
  listener.sync();
  emitter.update(listenerPos);
}
```

## Effects

- `FilterEffect` and `ReverbEffect` implement the `AudioEffect` contract for source and bus chains.
- `createReverbSend` is the game sound engine's convolver send. Presets are `small-room`, `hall`, `street`, `hangar`, `underwater`; the impulse responses are generated files shipped in the package (`packages/audio/assets/ir/`, lengths in `PRESET_IR_SECONDS`). The send is off on the `low` quality tier and the IR length is capped per tier by `IR_BUDGET_SECONDS`.

## Game sound engine

`createGameSoundEngine({ cues, buses?, music?, reverb?, tier?, master?, seed?, context? })` plays sample-backed cues through `music`, `sfx`, `ui`, `ambience` and `voice` buses into the master chain. Every cue needs an `asset` or a `play(ctx, destination)` callback; it throws for a cue with neither.

- `play(cue, { position?, velocity?, volumeDb?, rate? })` returns a handle (`stop`, `setPosition`, `setOcclusion`), or `null` when the cue is suppressed. Cues carry `bus`, `volumeDb`, pitch and gain jitter, `maxVoices`, `cooldownMs`, `loop`, `priority` and `spatial`; a `VoicePool` enforces a per-tier voice cap with priority stealing.
- `loop(cue)`, `engine({ onLoad, offLoad?, idleRpm, maxRpm })` for RPM-crossfaded vehicle engine layers (`createEngineLoop`, `gainsForRpm`), and `music` (`MusicControllerImpl`: tracks of stems, crossfades, intensity, quantised stingers).
- `setListener(pose)`, `setBusVolume`, `setMuted`, `duck(bus, ratio, ms)`, `unlock`, `suspend`, `resume`, `recordMaster(seconds)`, `setSecurityContext`, `dispose`.
- `proof()` reads live node state: context state, voices played and live, bus gains, asset vs. synth cue counts, limiter engagement and errors.

`createStubGameSoundEngine` is the silent contract implementation with the same shape (every call is a no-op, `proof().contextState` is `"none"`).

`FootstepPlayer` maps foot-plant events (`{ foot, surface }`) to surface-tagged cue ids, round-robin per surface; sounding the cue stays with the caller.

```ts
import { createGameSoundEngine } from "@aura3d/engine/audio";

const sound = createGameSoundEngine({
  cues: {
    hit: { bus: "sfx", asset: { url: "/packs/game-sfx-core/impact.hit.00.opus.webm" }, pitchJitterSemitones: 0.5, maxVoices: 6 },
    wind: { bus: "ambience", asset: { url: "/packs/game-sfx-core/ambience.wind.00.opus.webm" }, loop: true }
  },
  reverb: "small-room",
  tier: "high"
});

await sound.unlock();
sound.play("hit", { position: [2, 0, -3] });
sound.loop("wind");
sound.duck("music", 0.4, 600);
```

The asset URLs above are illustrative; real pack ids come from `sfxUrl(id)` / `SFX_IDS` in `@aura3d/engine/game` or from your own `aura3d sfx admit` pack.

## Loudness and mastering targets

`measureLoudness({ channels, sampleRate })` returns integrated loudness (LUFS, K-weighted and gated per ITU-R BS.1770) and true peak (dBTP, 4x oversampled) in plain TypeScript. `MASTERING_TARGETS` holds the per-class targets (one-shots: `-1` dBTP peak; loops and ambience: `-20` LUFS; music: `-16` LUFS) and `gainForTarget(measurement, class)` returns the gain that reaches the target without pushing the true peak over `-1` dBTP.

### `aura3d sfx admit`

```bash
npx @aura3d/cli@latest sfx admit ./incoming --pack game-sfx-core --dry-run
```

Admits a directory of source audio into `assets/packs/<pack>/`. `<dir>/sources.json` must give every file a `license`, `sourceUrl` and `author` (and optionally `id` and a mastering `class`). For each file the command measures loudness with `measureLoudness`, applies `gainForTarget`, transcodes to Opus-in-WebM and AAC-in-M4A with `ffmpeg` (required on `PATH`), and appends an entry with hash, licence and loudness provenance to the pack's `manifest.json`.

## Procedural synth kit

`createCueBank`, `createStepSequencer`, `createToneLoop`, `createSampleSlices` and the note helpers (`noteFrom`, `midiToHz`, `semitoneHz`, `SCALES`, `scaleSemitones`, `createNoiseSource`) generate sound in code with no files. See [audio-synth.md](../api/audio-synth.md).

## Episode timeline, captions and waveforms

`AudioTimelineTrack`, `createAudioTimelineMixSnapshot`, `defaultAudioTimelineBusForRole`, `validateAudioCaptionSync`, `validateEpisodeAudioAssets`, `createAudioWaveform`, `createAudioWaveformPath`, `createAudioWaveformReviewData`, `sampleAudioWaveformAtTime` and `audioWaveformPeakRange`. See [animation-audio.md](animation-audio.md).

## Root engine audio surface

These live in `@aura3d/engine`, not in `@aura3d/engine/audio`.

### `createGameAudio`

`createGameAudio({ cues, buses?, ducking?, footsteps?, reverb?, irBase?, context? | createContext? | browserContext? })` is the route-facing controller the game kit uses. `reverb` picks the sound engine's reverb send preset (`"small-room"`, `"hall"`, ...; default `"none"`: no send and no impulse-response fetch); `irBase` sets where the impulse responses load from (default `"assets/ir/"`, resolved against the page), so pass a root-absolute or absolute base when the route is served from a subpath. It runs on `createGameSoundEngine` and keeps an `evidence` snapshot (enabled, muted, unlocked, context state, played and suppressed cue counts, bus levels, listener position, playing nodes). Methods: `unlock`, `cue`, `playPositional`, `setListener`, `setListenerPosition`, `setOcclusion`, `onFootPlant`, `setCueLevel`, `stopCue`, `setDialogueActive`, `setBusVolume`, `setMuted`, `onCue`, `recordMaster`, `dispose`. It also works with no audio context (headless routes), in which case cues are counted as suppressed.

### The `audio` namespace

| Member | What it builds |
| --- | --- |
| `audio.soundscape(options?)` | A zero-asset procedural ambience synthesiser (wind, waterfall, footsteps, impacts, generative chords on a chosen scale) with a limiter and stereo delay bus. `wake()` / `attachWakeOnFirstInput()` start live playback on the page's shared `AudioContextManager` context; `renderOfflinePcm` / `renderOfflineWav` render the same events deterministically to 48 kHz stereo for film takes. |
| `audio.acoustics(options?)` | Ray-traced acoustics over triangles, planes or wall panels with material presets: direct-path occlusion with a Butterworth low-pass, impulse responses, knife-edge diffraction, retarded-time Doppler, Eyring RT60 and first-order ambisonics rotation; CPU or WebGPU dispatch descriptors. |
| `audio.reverbZones({ zones, portals? })` | Box or convex reverb zones (presets `cathedral`, `studio`, `hallway`, `cavern`, `courtyard`) with portals; `evaluate(listener, source?)` returns blended RT60, wet mix, early reflections and FDN/plate parameters. |
| `audio.graph(patch \| { preset })` | A DSP node graph compiled for one `AudioWorklet` (cycles allowed), with presets `pad`, `pluck`, `ambientDrone`, `feedbackDelay`, `renderBlock`, `setParam`, `triggerGate`, state-preserving `hotSwap` and `diff`. |

These builders return data and engines you drive yourself; `audio.acoustics`, `audio.reverbZones` and `audio.graph` compute parameters and audio blocks but do not wire themselves into `createGameSoundEngine`. Unit coverage: `tests/unit/rendering/raytraced-acoustics-graph.test.ts`.

```ts
import { audio } from "@aura3d/engine";

const scape = audio.soundscape({ offlineClock: true, seed: 7 });
const events = [{ kind: "wind" as const, timeSeconds: 0, durationSeconds: 4 }, ...scape.generateChordProgression(4, 72)];
const wav = scape.renderOfflineWav(events, 4);

const zones = audio.reverbZones({
  zones: [{ id: "hall", preset: "cathedral", shape: { kind: "box", min: [-10, 0, -10], max: [10, 12, 10] } }]
});
const reverb = zones.evaluate([0, 1.6, 0]);
```

`aura3d render take <route> --take <name> --mp4 out.mp4 --audio` uses the same soundscape to render a WAV and mux it into the exported take.

### QA and episode stems

- `createQaOfflineAudio(options?)` gives a deterministic `OfflineAudioContext`-backed context to pass as `createGameAudio({ context })`; `render()` returns `QaAudioTelemetry` (peak and RMS dBFS, clipped samples, silent-window ratio, onset count, `silent`). `analyzeQaAudioSamples(channels, sampleRate)` runs the same analysis on PCM you already have. See [qa-kit.md](../api/qa-kit.md).
- `createAudioStemManifest({ episodeId, stems })` writes the `audio-stems` artifact of a prompt-animation episode package (stem roles `narration`, `dialogue`, `music`, `ambience`, `sfx`). See [prompt-animation.md](../api/prompt-animation.md).

## Tests

Package behaviour is covered under `tests/unit/audio/` (context ownership, file manager, game sound engine, loudness, master chain, reverb formats, spatial attenuation, voice pool), `tests/unit/audio-synth/`, `tests/unit/game-audio/`, and browser specs `tests/browser/audio-browser.spec.ts`, `tests/browser/audio-live.spec.ts` and `tests/browser/parity-audio.spec.ts`.

## Limits

- Aura3D does not run text-to-speech or generate music; voice and music for episodes come from external providers (AuraVoice in the animation pipeline).
- `measureLoudness` uses 48 kHz reference filter coefficients; other sample rates are approximated.
- Evidence snapshots report target gains and node state, not metered output, unless an analyser is attached.
