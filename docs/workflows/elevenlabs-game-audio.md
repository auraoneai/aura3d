# ElevenLabs game audio (music + sound effects) for the live games

Owner request (2026-11-27): give every live game new, professional music and sound effects made with ElevenLabs through
Prism. This is the shared brief every audio agent follows.

## Tool

`npx tsx --tsconfig tsconfig.base.json tools/audio/elevenlabs-game-audio.mts <route-dir> [--dry-run] [--only id,id] [--force]`

- Reads `<route-dir>/audio/elevenlabs.spec.json` (shape below) and calls Prism's ElevenLabs pool
  (`https://prism.auraone.ai/v1/voice/elevenlabs/v1/music` and `/v1/sound-generation`). The Prism key comes from
  `PRISM_KEY` or `~/prism/.prism_key.txt`; never print, copy or commit it.
- Masters every file with `@aura3d/audio` loudness math: one-shots to −1 dBTP, loops and ambience to −20 LUFS, music to
  −16 LUFS. Loops get 20/30 ms edge fades; one-shots get leading silence trimmed.
- Writes `assets/packs/<game>/<id>.opus.webm` and `<id>.m4a`. The site serves them at `/packs/<game>/<id>.{format}`;
  the sound engine's `{format}` probe picks the encoding per browser (`public/packs` links to `assets/packs`, and
  `marketing/scripts/build-showcase-routes.mjs` copies `packs` into the build).
- Writes `<route-dir>/audio/elevenlabs.manifest.json` with prompt, model, Prism key id, duration, loudness, gain and
  sha256 of every file. Re-runs skip entries whose prompt and parameters did not change; `--force` regenerates.
- A Prism HTTP 409 (`outcome_unknown`) means a charge may have happened: the tool stops. Do not resend it blindly.

## Spec shape

```json
{
  "game": "<catalog slug, lower-case>",
  "music": [{ "id": "music-main", "seconds": 120, "loop": true, "prompt": "..." }],
  "sfx": [{ "id": "jump", "seconds": 0.5, "influence": 0.6, "prompt": "...", "loop": false, "class": "one-shot" }]
}
```

`class` is `one-shot` (default), `loop` or `ambience`. `seconds` for sfx is 0.5–30. Music `seconds` is 3–600; use
90–150 s beds with `loop: true` so the bed does not repeat noticeably.

## What "professional" means here

- **Music:** one main gameplay bed per game, plus a title/menu bed and a short results sting only where the game has
  those screens. Genre and instrumentation must fit the game's art direction (`apps/<route>/art/direction.ts` or
  `assets/art-direction/*.json`) and the PRD look row. Prompts state genre, instrumentation, tempo (BPM), mood, energy
  and "instrumental, seamless loop, mixed as a background bed under game sound effects, no vocals". Never name a real
  artist, band, song, film, game or brand.
- **Sound effects:** replace every cue the game actually plays (its `sound.cues` map, its synth cue bank, or its sample
  table). Read the game's code to list them; do not invent cues the game never triggers. Prompts describe the source,
  material, size, distance and room ("close-mic, dry", "large concrete hall"), and keep one sonic palette per game.
  Short UI cues (menu tick, confirm) stay short (0.3–0.6 s).
- **Mix:** set per-cue `volume` so music sits under effects; a one-shot that fires often (footsteps, ticks) gets a
  lower volume and, where the API allows, 2–3 variants (`step-1`, `step-2`, `step-3`) chosen at random to avoid the
  machine-gun effect.

## Wiring per audio style

1. **`createGame({ sound: { cues } })` games** (iron-crown, pips-big-leap, bunker-zero, dot-dash-3d, cross-hop,
   vault-breakers, bank-shot, patrol-wing, blockfall-reactor): point each cue's `asset.url` at
   `/packs/<game>/<id>.{format}`; keep cue ids and the code that calls them. Add the music bed as a looping cue on the
   `music` bus if the cue spec supports a bus, otherwise as a `loop: true` cue started where the game already starts
   its bed.
2. **`GameSoundEngine` / runner-kit `createGameSound` games** (shape-shift-sprint, number-surge, splat-turf,
   polarity-orbs, beat-hopper): these synthesize cues and step-sequence their own music. Replace synthesized cues with
   sample assets (`SoundCueSpec.asset`) and the sequencer bed with the ElevenLabs bed. Beat-hopper and number-surge
   drive gameplay from a beat clock: keep their sim timing. If the bed must stay on the beat, generate the bed at the
   exact BPM the sim uses and say so in the prompt, or keep the sequencer and add the ElevenLabs bed only where it is
   not tied to the sim. Report which.
3. **Raw Web Audio synth games** (roadster-rush, heatsink, teleoperator, aura-hoops-3d, aura-diamond-3d, aura-fc-3d,
   aura-links-3d, slingshot-siege, top-tennis, ramayan): add a small sample player (fetch + `decodeAudioData` +
   `AudioBufferSourceNode`, sharing the game's existing `AudioContext` and master gain, unlocked on the first gesture
   exactly like today) and swap the synthesized cues for samples. Keep continuous synth layers that track game state
   (engine pitch with speed) unless a looped sample with `playbackRate` tied to the same state does it better.
4. **Port games** (`apps/showcase-*-port`, code in `examples/<name>-port/audio.ts`): same as 3; their `audio.ts` already
   loads an ambient `.wav` with fetch + decode. Swap the oscillator cue bank for samples and the ambient loop for the
   new bed. Games with no `audio.ts` (serpentine-sky-run-port, cloud-runner-port) get a minimal sample player wired to
   their existing event points.

Mute toggles, hidden-tab suspension and the first-gesture unlock must keep working.

## Rules

- No secrets in code, logs or commits. No third-party audio. ElevenLabs output from the paid Prism pool only.
- Budget: the Prism pool reports the ElevenLabs Growing Business key with about 5.29 M characters left. Generate each
  file once; iterate only on files that sound wrong. Stop and report if a call returns 402/quota.
- Don't touch `packages/engine/src/agent-api/GameRuntimeCore.ts` (recent input fix) or other games' folders.
- Audio files live in `assets/packs/<game>/`. Do not add an LFS rule for them: the shared `game-sfx-core` pack in the
  same tree is stored as plain git blobs.
- Verify per game: route `tsc`, route unit tests, `node tools/game-checks/run.mjs <slug>` at 0 errors, `npx vite build`,
  and a real-GPU headless check that the page loads with 0 errors and that the new audio URLs return 200 and decode
  (`AudioContext.decodeAudioData` in the page). Report what you heard you cannot verify (listening is the owner's call).
- No git commits, resets or checkouts; the lead commits.
