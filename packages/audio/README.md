# @aura3d/audio

Web Audio for Aura3D browser games, scenes and animation episodes: one owned `AudioContext`, clips and sources, buses and mixers, positional voices, effects, a sample-backed game sound engine, a procedural synth kit, BS.1770 loudness metering, and timeline/caption/waveform checks.

Inside an Aura3D app, import the same names from `@aura3d/engine/audio`. Route-level helpers built on this package (`createGameAudio`, the `audio.soundscape` / `audio.acoustics` / `audio.reverbZones` / `audio.graph` builders, `createQaOfflineAudio`) live in the `@aura3d/engine` root. Full guide: [docs/audio/README.md](https://github.com/auraoneai/aura3d/blob/main/docs/audio/README.md).

```bash
npm install @aura3d/audio
```

```ts
import { AudioContextManager, createCueBank, createGameSoundEngine } from "@aura3d/audio";

const manager = AudioContextManager.shared();
manager.unlockOnGesture(); // first pointer, key or touch resumes the context

// Synthesised cues: no audio files.
const bank = createCueBank({ cues: { coin: { layers: [{ freq: 1046.5, type: "triangle", dur: 0.14, gain: 0.2 }] } }, manager });
bank.install();
bank.play("coin");

// Sample-backed cues with buses, voice limits, reverb send and a master limiter.
const sound = createGameSoundEngine({
  cues: { hit: { bus: "sfx", asset: { url: "/audio/hit.opus.webm" }, maxVoices: 6 } },
  reverb: "small-room",
  context: manager.context
});
sound.play("hit", { position: [2, 0, -3] });
```

## What it contains

| Area | Exports |
| --- | --- |
| Context lifecycle | `AudioContextManager` (shared manager, gesture unlock, state events), `AudioSystem`, `attachFocusPolicy`, `focusHandlersForMixer` |
| Clips, sources, loading | `AudioClip`, `AudioSource`, `createAudioFilter`, media element / stream / external node adapters, `AudioFileManager`, `probeFormat`, `formatExtension`, `AudioAnalyser` |
| Buses and mixing | `AudioBus`, `AudioMixer`, `createGameMixer` (music/sfx/voice with dialogue ducking), `createAnimationAudioMixer` (voice/music/sfx/ambient), `createMasterChain`, `safetyClipCurve` |
| Spatial | `PositionalEmitter`, `computeDistanceAttenuation`, `computeConeGain`, `computeDopplerShift`, occlusion helpers, `AudioListener`, `syncListener`, `SpatialAudio`, `createSpatialNode`, `SceneAudioBridge` |
| Effects | `FilterEffect`, `ReverbEffect`, `createReverbSend`, `IR_BUDGET_SECONDS`, `PRESET_IR_SECONDS` (impulse responses ship in `assets/ir/`) |
| Game sound | `createGameSoundEngine`, `createStubGameSoundEngine`, `VoicePool`, `createEngineLoop`, `gainsForRpm`, `MusicControllerImpl`, `FootstepPlayer` |
| Synth kit | `createCueBank`, `createStepSequencer`, `createToneLoop`, `createSampleSlices`, `noteFrom`, `midiToHz`, `semitoneHz`, `SCALES`, `scaleSemitones`, `createNoiseSource` |
| Loudness | `measureLoudness`, `gainForTarget`, `MASTERING_TARGETS` (also used by `aura3d sfx admit`) |
| Episode checks | `AudioTimelineTrack`, `createAudioTimelineMixSnapshot`, `validateAudioCaptionSync`, `validateEpisodeAudioAssets`, waveform builders |

## Docs

- [Audio overview](https://github.com/auraoneai/aura3d/blob/main/docs/audio/README.md)
- [Synth kit](https://github.com/auraoneai/aura3d/blob/main/docs/api/audio-synth.md)
- [Animation audio helpers](https://github.com/auraoneai/aura3d/blob/main/docs/audio/animation-audio.md)

## Verification

`tests/unit/audio/`, `tests/unit/audio-synth/`, `tests/unit/game-audio/` and the browser specs `tests/browser/audio-browser.spec.ts`, `tests/browser/audio-live.spec.ts` and `tests/browser/parity-audio.spec.ts`. Export and import consistency: `pnpm verify:exports`, `pnpm verify:imports`.
