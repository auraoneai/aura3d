---
name: aura3d-animation-studio
description: "Directs the unified Aura3D 6.7.0 Animation & YouTube Broadcast Factory end to end: previs, Audio-First Master Clock, 10 built-in 6.7.0 sets, true createAuraApp Broadcast Stage Host, real-GPU 16:9 and 9:16 streaming image2pipe renders, Remotion hybrid editorial compositing, ExplainerMotion style packs, storyboard, explainer overlays and 3D explainer beats, procedural Foley, -14 LUFS mastering, 11-gate broadcast QC with slop lint and text-safety readcheck, A/B/C thumbnail lab, and Unlisted-first YouTube upload. Use when working in the `animation-studio` template, running `aura3d animation scene <verb>` or `pnpm scene`, editing `dist/scene/working.document.json`, or producing, rendering, compositing, or publishing an animated episode, YouTube Short, or mini-documentary."
when-to-use: Producing an animated episode, Short or explainer in the animation-studio template, from previs through QC and publish, including agent edits of the working document.
compatibility: [node>=22, monorepo, real-gpu, remote-render, prism, network]
related-skills: [aura3d-character-animation, aura3d-art-direction, aura3d-assets, aura3d-evidence-review]
---

# Aura3D 6.7.0 Animation & YouTube Broadcast Factory

You are the director. Every Scene-Tool verb edits one validated `EpisodeDocument`
at `dist/scene/working.document.json` (50-step `undo` history) and rejects edits
that break scene coherence. Shared boundaries and claim labels live in
[../aura3d-core/references/boundaries.md](../aura3d-core/references/boundaries.md).

**Hard guardrails:** `$0` generative video cost (deterministic Aura3D 6.7.0 +
Chromium + FFmpeg + Remotion TSX), `0` Three.js / R3F / `@remotion/three`, `0`
paid `fal.ai` video lane (`fal-music-video`, `fal-media-pipeline`,
`music-video-director`), and `0` local AI weights (no Whisper, Kokoro, ComfyUI,
or ACE-Step — all narration and music flow via AuraVoice / Kiro Prism).

## Look target

Hold one coherent look across every shot: choose the base set, lighting mood,
palette, and post-pass (`kodak-2383`, `tungsten-500t`, `edinburgh-35mm`,
`engraving-hatch`, `painted-valley`, `oil-paint`, `watercolour`, `moebius-ink`)
before blocking. Keep key direction, shadow grounding, contrast, and atmosphere
consistent across cuts so intercut `16:9` and `9:16` shots share one world.

## Establish the contract

1. Run `npx @aura3d/cli@latest --help` and `npx @aura3d/cli@latest animation scene show --dry-run`.
   `aura3d animation scene <verb>` forwards directly to the template's `pnpm scene <verb>` script.
2. Read `src/aura-assets.ts` and `aura.assets.json`. Any custom character or prop
   GLB must be admitted as a typed asset first (load `aura3d-assets`).
3. Live rendering needs the Aura3D monorepo root (Chromium + FFmpeg) and a real
   GPU for `final`. Authoring and `validate` work in any scaffold.
4. Benchmark mode: `npm install && npm run build`, then stop (no render or gates).

## Procedure

### Stage 1 — Previs, 10 Built-In 6.7.0 Sets & Audio-First Master Clock

1. Write four one-line directions (A/B/C/D) differing in tone, set, or framing;
   pick one and sketch a one-line beat sheet before editing.
2. Start from a prompt (`--full` populates cast, shots, dialogue, actions; omit
   for an empty-cast skeleton; clone with `--from <doc.json>`):

   ```sh
   aura3d animation scene new --prompt "Spinning black hole science short" --full
   aura3d animation scene set cosmic-stage
   pnpm scene set-look --style pbr --post kodak-2383 --cosmic kerr-black-hole --vsm on
   ```

   **10 built-in 6.7.0 sets:** 7 upgraded classic sets (`studio`, `garage`,
   `office`, `kitchen`, `moon-garden`, `space-station`, `meadow`) plus 3
   dedicated broadcast stages (`cosmic-stage`, `history-diorama`,
   `broadcast-desk`). Broadcast stages, active `--post` passes, or per-episode
   `dynamicInputs` (real USGS DEM tiles, OSM city blocks, planet/black-hole
   parameters, resolved hero GLBs) automatically mount the true `createAuraApp`
   Broadcast Stage Host with `world.planet`, `world.blackHole`, `world.terrainDem`,
   `world.osmCity`, `sky.nebula`, `effects.warpLines`, `effects.filmStock`, and
   `looks.npr` (preserving the low-level toon host for character-dialogue scenes).
3. Bind cast/props (`cast add --id <id> --query "..."|--file <glb>`, `scale`,
   `prop add`, `dress`, `clear-props`), stage beats (`block`, `gesture`, `camera`,
   `shot add`), and author dialogue lines (`dialogue --line l0 --speaker ... --text "..." --start 0.4`, `retime`).
4. **Audio-First Master Clock** (mandatory for YouTube broadcast; omit for silent
   previs where `audioOwnedBy: "auravoice"` and `engineTts: false`):

   ```sh
   pnpm scene audio-sync --provider elevenlabs --voice <id> --music-stem <id> --repace
   pnpm scene repace --format short --min-shot 1.8 --max-shot 3.5
   ```

   `audio-sync` calls Kiro Prism ElevenLabs (`/with-timestamps`) for long-form
   docs or Cartesia Sonic for daily Shorts plus reusable Eleven Music channel
   stems (automatic `PAID_TIERS` rights check; `--dry-run` estimates cost), writes
   `dist/episodes/audio/beat-sheet.json`, and locks word timestamps. `repace`
   aligns shot cuts to spoken beats (`1.8–3.5s` Shorts; `4–8s` Docs).
5. **ExplainerMotion (explainers, Shorts, docs):** apply a style pack, storyboard
   the script, place Foley, lint pacing, and preflight text safety:

   ```sh
   pnpm scene style apply editorial-relief-map   # style list | show <id>
   pnpm scene storyboard --script narration.txt --format short
   pnpm scene explain3d add --kind globe-arcs --id g1 --start 2 --end 6 --params @arcs.json
   pnpm scene foley auto && pnpm scene lint && pnpm scene readcheck --preflight
   ```

   See [explainer-director](references/explainer-director.md) · [style-packs](references/style-packs.md) · [foley-and-score](references/foley-and-score.md).
6. Run `aura3d animation scene show` and `aura3d animation scene validate`; confirm
   `coherence: PASS` before rendering.

### Stage 2 — Real-GPU Streaming `image2pipe` 3D Plate Render

7. Capture preview windows first, then real-GPU `final` plates (`16:9` `1920x1080`
   and independent `9:16` `1080x1920` portrait framing — never blind center-crop):

   ```sh
   aura3d animation scene render --range 0-12 --aspect 9:16
   AURA_QUALITY=final aura3d animation scene render --aspect both --fps 30 --export-plates --parallel 4 --require-real-gpu
   ```

   Uses O(1)-RAM streaming FFmpeg `image2pipe`, shot-boundary `--parallel`
   sharding (`doc.shots`, never mid-shot), optional `--alpha` premultiplied
   plates, and automatic camera-cut TAA resets. **Zero SwiftShader on final:**
   `--require-real-gpu` enforces Apple Silicon Metal WebGPU or Linux NVIDIA
   ANGLE Vulkan WebGL2 (`dpr=1`, `frameStride=1`, zero Dawn warnings) and emits
   `episode-3d.{mp4,webm}`, captions (`vtt`/`srt`), stills, and `plate-manifest.json`.

### Stage 3 — Remotion Hybrid Editorial, `-14 LUFS` Mix, 11-Gate QC & Upload

8. Configure `editorial/` (9 zero-Three.js compositions: `ShortsVertical`,
   `DocMaster16x9`, `EpisodeCut`, `Demo30`, `Trailer15`, `Hero3D12`, `Data15`,
   `Portrait12`, `Voice20` consuming `<Aura3DPlate>`), add word-highlighted
   captions, local plates (`editorial cutaway`), or public-domain NASA/Wikimedia
   archival cutaways (`editorial fetch-cutaway`), then composite:

   ```sh
   pnpm scene editorial set --composition ShortsVertical --fps 30 --ratios 9:16 --word-highlight on --shorts-safe on
   pnpm scene editorial overlay --id hook --kind title --headline "Inside a Spinning Black Hole" --start 0 --end 2.5
   pnpm scene editorial fetch-cutaway --query "M87 black hole EHT" --id eht-1 --source nasa --layout pip --start 8 --end 13
   pnpm scene compose --composition ShortsVertical --ratio 9:16
   ```

9. Run exact `readcheck`, master audio, pass 11-gate broadcast QC, run the
   thumbnail lab, and upload `Unlisted`-first for YouTube Content ID Checks:

   ```sh
   pnpm scene readcheck && pnpm scene mix && pnpm scene qc
   pnpm scene thumbnail lab --at 1.2,4.5,8   # A/B/C, 168 px legibility, evidence check
   pnpm scene publish --privacy unlisted --dry-run   # revert with --unpublish <videoId>
   ```

   `mix` runs 48 kHz stereo `-14 LUFS` / `-1.0 dBTP` mastering with `120ms`/`280ms`
   look-ahead speech ducking (`<= 33 ms` sync). `qc` checks 11 gates (`ffprobeStream`,
   `realGpuProvenance`, non-duplicate `dHashMotionDelta`, `audioLoudness`, `avSync`,
   `flashSafetyWcag`, `paidTierRights`, `captionsAndVariety`, `textSafety`, `slopLint`,
   `slideshowRisk`). `flashSafetyWcag` also fails on flashing in part of the frame; `aura3d film qa <video>` checks any other film. `scene proof` gates the final render; `scene review` gates public upload.
   Characters: `pnpm scene:determinism` + `tools/animation-studio-gate-suite/index.ts`, then evidence-review.

## Stop and report

- `validate` fails and a Scene-Tool edit cannot repair it: report errors verbatim;
  never hand-edit `working.document.json` to fake a pass.
- No real GPU is available for `final`, or `realGpuProvenance` / `dHashMotionDelta`
  fails: stop and label `prototype` — never ship SwiftShader or frozen-dHash output.
- Any of the 11 broadcast QC gates or 19 animation-studio gates fails: stop, label `prototype`, name it.
- Never substitute Three.js/R3F, paid `fal.ai` video, local AI weights, or static
  CSS pan/zoom stills as Aura3D animation.

## References

- [Animation Studio guide](https://github.com/auraoneai/aura3d/blob/main/docs/animation-studio/guide.md) · [Episode production workflow](https://github.com/auraoneai/aura3d/blob/main/docs/workflows/animation-episode-production.md)
- [Quality gates & limitations](https://github.com/auraoneai/aura3d/blob/main/docs/animation-studio/quality-and-limitations.md) · [AuraVoice bridge contract](https://github.com/auraoneai/aura3d/blob/main/docs/api/auravoice-bridge.md)
- [Scene-Tool CLI source](https://github.com/auraoneai/aura3d/blob/main/packages/create-aura3d/templates/animation-studio/scripts/animation-scene.ts) · [Episode look continuity](references/shot-looks.md) · Rigging & visemes: `aura3d-character-animation`
