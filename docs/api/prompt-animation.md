# Prompt animation API

Prompt animation turns a structured episode plan into a browser-rendered 3D episode: story bible, storyboard, shot timeline, dialogue and caption tracks, viseme cues, performance cues, a render queue, and evidence. The API is data in, data out, so agents and tools get predictable timing and can check every artifact. Back to [docs/animation/README.md](../animation/README.md).

Where it fits:

- The `@aura3d/engine` root exports the plan, playback, caption, viseme, AuraVoice bridge and evidence functions shown below.
- The root `animation` namespace groups the same functions plus render-queue, episode-package, motion-quality and route-proof builders (`animation.renderQueue`, `animation.episodePackage`, `animation.validateEpisodePackage`, `animation.motionQuality`, `animation.validateMotionQuality`, `animation.routeProof`, `animation.validateRouteProof`, `animation.director`).
- `@aura3d/engine/media-node` holds the Node-only side: video export with FFmpeg, PNG sequences, audio muxing, caption files, publishing packages, YouTube metadata and upload, and cloud render adapters.
- The `prompt-animation-channel`, `animation-channel` and `episode-builder` templates are working examples of this API. The `animation-studio` template is the production factory built on it ([docs/animation/README.md](../animation/README.md#the-animation-and-broadcast-factory)).

Use typed assets: add real GLB characters, sets and props through the CLI and pass `assets.x` refs. Do not invent asset URLs or string ids.

```bash
npx @aura3d/cli@latest assets add ./assets/miko.glb --name miko
npx @aura3d/cli@latest assets add ./assets/luma.glb --name luma
```

## Contract artifacts

Packages use the contract id `auravoice-aura3d-prompt-animation/v1`. The artifacts are `episode.plan.json`, `storyboard.json`, `shot-timeline.json`, `dialogue-track.json`, `caption-track.json`, `visemes.json`, `audio-stems.json`, `dub-map.json`, `render-queue.json` and `prompt-animation-evidence.json`. They are data contracts; scenes are still TypeScript against `@aura3d/engine`.

## Minimum flow

`compilePromptEpisodePlan` is the shortest path from prompt-level intent to every artifact a route needs. It returns `episodePlan`, `storyBible`, `storyboard`, `shotTimeline`, `dialogueTrack`, `captionTrack`, `performance`, `renderQueue`, `renderOutputPackage` and `assetSlots`.

```ts
import {
  captionCueAtTime,
  compilePromptEpisodePlan,
  createAuraApp,
  createCaptionTimingProof,
  createShotPlaybackPlan,
  game,
  installShotPlayback,
  lights,
  model,
  scene
} from "@aura3d/engine";
import { assets } from "./aura-assets";

const plan = compilePromptEpisodePlan({
  episodeId: "moon-garden",
  title: "Moon Garden Helpers",
  prompt: "Two robots clean a glowing moon garden.",
  language: "en",
  runtime: {
    duration: 12,
    frameRate: 30,
    resolution: { width: 1280, height: 720 },
    maxTimingDriftFrames: 1,
    reducedMotion: true,
    highContrast: true
  },
  characters: [
    { id: "miko", name: "Miko", role: "hero", voiceId: "auravoice:miko", asset: assets.miko },
    { id: "luma", name: "Luma", role: "sidekick", voiceId: "auravoice:luma", asset: assets.luma }
  ],
  locations: [{ id: "moon-garden", name: "Moon Garden", description: "Glowing plants, caption-safe framing.", mood: "soft neon" }],
  beats: [
    {
      id: "beat-001",
      locationId: "moon-garden",
      summary: "Miko finds glowing weeds and asks Luma for help.",
      visualIntent: "Two robots framed waist-up in a glowing garden.",
      duration: 12,
      characters: ["miko", "luma"],
      dialogue: [
        { speakerId: "miko", text: "These moon weeds are glowing again.", emotion: "curious" },
        { speakerId: "luma", text: "Then we clean them with gentle light.", emotion: "happy" }
      ],
      blockingByCharacterId: { miko: { position: [-0.7, 0, 0] }, luma: { position: [0.7, 0, 0] } }
    }
  ],
  route: "/episodes/moon-garden"
});

const captionProof = createCaptionTimingProof(plan.dialogueTrack, plan.captionTrack, { frameRate: 30, maxAllowedDriftFrames: 1 });
console.log(plan.storyboard.scenes.length, captionProof.status, captionCueAtTime(plan.captionTrack, 3)?.text);
```

## Shot playback in one app

`createShotPlaybackPlan` samples the shot timeline, performance, captions and visemes. `installShotPlayback(app, playback)` registers an `app.onFrame` callback that updates each character node (transform, visibility, clip, primitive mouth shape) and the caption state. The route keeps one `createAuraApp` for the whole episode.

```ts
const playback = createShotPlaybackPlan({
  timeline: plan.shotTimeline,
  performance: plan.performance,
  captions: plan.captionTrack,
  runtimeNodeByCharacterId: { miko: "miko", luma: "luma" },
  loop: true
});

const app = createAuraApp("#app", {
  scene: scene()
    .add(model(assets.miko).runtime(game.runtimeNode("miko", { tags: ["character"] })))
    .add(model(assets.luma).runtime(game.runtimeNode("luma", { tags: ["character"] })))
    .add(lights.studio())
});

const captionOverlay = document.querySelector<HTMLElement>("[data-caption]");
installShotPlayback(app, playback, {
  onCaption(caption) {
    if (captionOverlay) captionOverlay.textContent = caption?.text ?? "";
  }
});
```

Lower-level pieces are on the `animation` namespace: `animation.sampleShotPlaybackPlan`, `animation.applyShotPlaybackFrame`, `animation.captionsFromDialogue`.

## Captions and accessibility

`createCaptionTimingProof` checks caption timing against dialogue without a render. Plans from `compilePromptEpisodePlan` or `animation.director` carry accessibility metadata for captions (line length, minimum cue duration, maximum drift), reduced motion (camera shake, flash frequency) and high contrast. Evidence collection reports these under `accessibility.proof`, and readiness fails if captions, reduced motion, high contrast, flashing safety or child safety do not pass.

## Visemes, phonemes and dubbing

AuraVoice viseme cues can carry `phoneme`, `phonemeId`, `word`, `wordIndex`, `wordStartTime` and `wordEndTime` alongside `lineId`, `speakerId`, `characterId`, `startTime`, `endTime` and `visemeId`. Aura3D keeps these fields and does not invent replacement timing.

- `createPrimitiveMouthVisemeCues` builds cues for a primitive mouth card (the fallback for rigs without blendshapes).
- `createGlbBlendshapeVisemeCue` turns a cue into blendshape weights for a typed GLB face.
- `createAuraVoiceVisemeTrack` collects cues into a track; `sampleVisemeTrack(track, time, characterId)` samples it.
- `defineDubMap` keeps storyboard, shot, line, caption, speaker and character ids stable across languages.

Viseme and bridge details are in [auravoice-bridge.md](auravoice-bridge.md).

## AuraVoice bridge, evidence and readiness

AuraVoice is the timing authority for voice, captions, visemes and audio stems. Build an audio stem manifest and a bridge package from the plan, validate it, sample it, then collect evidence against it:

```ts
import {
  collectPromptAnimationEvidence,
  createAudioStemManifest,
  createAuraVoiceBridgePackage,
  createAuraVoiceVisemeTrack,
  createGlbBlendshapeVisemeCue,
  createPrimitiveMouthVisemeCues,
  createPromptAnimationDeterministicScreenshotFixtureMetadata,
  evaluatePromptAnimationPublishReadiness,
  sampleAuraVoiceBridgeAtTime,
  validateAuraVoiceBridgePackage
} from "@aura3d/engine";

const visemes = createAuraVoiceVisemeTrack({
  episodeId: plan.episodePlan.episodeId,
  language: plan.episodePlan.language,
  frameRate: plan.shotTimeline.frameRate,
  cues: plan.dialogueTrack.lines.flatMap((line) =>
    createPrimitiveMouthVisemeCues({
      characterId: line.speakerId,
      speakerId: line.speakerId,
      lineId: line.lineId,
      startTime: line.startTime,
      endTime: line.endTime
    }).map((cue) => createGlbBlendshapeVisemeCue(cue))
  )
});

const audioStems = createAudioStemManifest({
  episodeId: plan.episodePlan.episodeId,
  duration: plan.dialogueTrack.duration,
  stems: plan.dialogueTrack.lines.map((line) => ({
    id: `audio:${line.lineId}`,
    role: "dialogue",
    path: line.audioFile ?? `assets/audio/${line.language}/${line.lineId}.wav`,
    startTime: line.startTime,
    duration: line.endTime - line.startTime,
    language: line.language
  }))
});

const bridgePackage = createAuraVoiceBridgePackage({
  episodePlan: plan.episodePlan,
  storyboard: plan.storyboard,
  shotTimeline: plan.shotTimeline,
  dialogueTrack: plan.dialogueTrack,
  captionTrack: plan.captionTrack,
  visemes,
  audioStems,
  renderQueue: plan.renderQueue,
  renderOutputPackage: plan.renderOutputPackage
});

const bridgeIssues = validateAuraVoiceBridgePackage(bridgePackage);
const sample = sampleAuraVoiceBridgeAtTime(bridgePackage, 3.25);

const fixtures = createPromptAnimationDeterministicScreenshotFixtureMetadata({ bridgePackage, count: 3, pathPrefix: "artifacts/screenshots" });

const evidence = collectPromptAnimationEvidence({
  bridgePackage,
  screenshots: [
    { id: "shot-001", time: sample.time, path: "artifacts/screenshots/shot-001.png", hash: "sha256:replace-after-capture", width: 1280, height: 720 }
  ],
  routeHealth: { status: "missing" } // "pass" only after a real route-health run
});
const readiness = evaluatePromptAnimationPublishReadiness(evidence);
console.log(bridgeIssues.length, fixtures.length, readiness.ready);
```

Screenshot fixture metadata records the time, frame, expected path, seed, caption and viseme ids for each capture; the hash must come from a real deterministic render. Never publish a placeholder hash.

## Render queue, episode package, motion quality, route proof

These builders are on the `animation` namespace of `@aura3d/engine`. `createAnimationMotionQualityReport`, `createAnimationRouteProof` and `validateAnimationRouteProof` are also exported by `@aura3d/engine/devtools`.

| Builder | Returns | Fails when |
| --- | --- | --- |
| `animation.renderQueue({ episodePlan, shotTimeline, route, viewport?, captureTimes? })` | Per-frame capture items bound to deterministic scene states | (a plan, not a check) |
| `animation.episodePackage({ episodeId, packageId, rootPath, publishTarget, files, ... })` and `animation.validateEpisodePackage(manifest)` | A manifest of the on-disk package and a `pass` / `fail` report | A required role is missing or empty: thumbnail, VTT and SRT captions, metadata, prompt-animation evidence, route proof, asset provenance, render manifest, visual acceptance, motion quality, review notes, plus `video-webm` or `video-mp4`. A manifest flagged `sourceOnly` or `notTrue3D` fails. |
| `animation.motionQuality({ episodeId, frameRate, frames, segments })` and `animation.validateMotionQuality(report)` | A motion report from per-frame hashes and region deltas (head, torso, arm, hand, leg, mouth, prop, background) | Motion is global-only, a dialogue or action segment has fewer than two moving region kinds, or a dialogue segment has no mouth motion |
| `animation.routeProof({ episodeId, route, duration, frameRate, assets, shots, captions, visemes, gestures, render, playback })` and `animation.validateRouteProof(proof)` | A proof that the route rendered characters, captions, visemes and gestures and has play, pause, scrub and shot-jump controls | Source-only or not-true-3D renders, visible debug overlays, or `missing-mouth-motion` visemes |

Rejected as animation proof: one still image with CSS pan, zoom or fake parallax; subtitles over a static frame; a whole scene moving as one flat layer; reports flagged `sourceOnly`, `notTrue3D` or `image-puppet`; placeholder hashes or in-memory encoder summaries presented as video.

## Render/export in Node (`@aura3d/engine/media-node`)

`createVideoExportPipeline({ renderQueue, outputPackage, runtime, audioStems?, encoderAdapter?, readinessMode? })` drives a render queue against your `runtime.captureFrame(item)`, encodes frames, muxes audio and returns a `VideoExportResult`. `createVideoExportPlan` returns the plan without running.

- `readinessMode: "proof"` (the default) runs with an in-memory encoder that records frame metadata only; `output.playableEncodedOutput` is `false`.
- `readinessMode: "publish"` throws unless the encoder adapter produces a real, playable file, and unless audio stems, when given, were muxed.
- `await createFfmpegFrameEncoderAdapter(...)` encodes a playable file when `ffmpeg` is available (`probeFfmpeg` checks); otherwise it reports itself proof-only. `createPngSequenceEncoderAdapter` writes PNG frames and is proof-only unless `publishScopedFallback: true`.

```ts
import { createFfmpegFrameEncoderAdapter, createVideoExportPipeline, type VideoExportRuntime } from "@aura3d/engine/media-node";

declare const runtime: VideoExportRuntime; // your captureFrame(item) implementation

const pipeline = createVideoExportPipeline({
  renderQueue: plan.renderQueue,
  outputPackage: plan.renderOutputPackage,
  runtime,
  audioStems,
  encoderAdapter: await createFfmpegFrameEncoderAdapter({ codec: "h264", frameRate: 30 }),
  readinessMode: "publish"
});
const result = await pipeline.render();
console.log(result.output.playableEncodedOutput);
```

Also in `@aura3d/engine/media-node`:

- `exportCaptionTrackVtt` and `exportCaptionTrackSrt` write caption files.
- `createAudioMuxer` and `createAudioMuxPlan` mux audio.
- `createPublishingPackage` and `validatePublishingPackage` assemble and check a package of video, thumbnail, captions and metadata.
- `generateYouTubeMetadata` drafts YouTube metadata.
- `createYouTubeUploadAdapter` uploads through an `upload` handler you supply. Without one it reports `unsupported` or `missing-credentials` and returns `blocked`. It defaults to `dryRun: true`.
- `createCloudRenderAdapter` with `createCloudRenderJobRequest` submits a render job. Without a `submit` handler it returns `unsupported`.

These adapters never pretend work happened when they are not configured.

## Package and readiness commands

Scaffold a contract example and add typed assets:

```bash
npx create-aura3d@latest my-episode --template prompt-animation-channel
cd my-episode
npx @aura3d/cli@latest assets add ./assets/character.glb --name character
npx @aura3d/cli@latest assets validate-animation
```

Repository gates for this API: `pnpm prompt-animation:docs`, `pnpm prompt-animation:template`, `pnpm prompt-animation:package`, `pnpm prompt-animation:release`. They write reports under `tests/reports/prompt-animation/`.

## Source versus execution readiness

Source-complete examples use public `@aura3d/engine` exports, typed assets from `./aura-assets`, and the contract artifacts above. Source completeness is not publish readiness.

| Gate | Source-complete signal | Execution-required proof |
| --- | --- | --- |
| Episode plan | `compilePromptEpisodePlan(...)` with characters, beats, timing, captions and route | Typecheck and package smoke from a packed public install |
| AuraVoice bridge | `createAuraVoiceBridgePackage`, `validateAuraVoiceBridgePackage`, `sampleAuraVoiceBridgeAtTime` | Bridge JSON with validation output and timing samples |
| Shot playback | `createShotPlaybackPlan` and `installShotPlayback(app, playback)` | Browser route report showing camera cuts, character state, captions and visemes |
| Render queue | `animation.renderQueue(...)` and screenshot fixture metadata | Render execution with screenshot or video artifacts, byte sizes, hashes and stable ids |
| Captions and audio | Caption timing proof, audio stem manifest, dub map, viseme track | Caption files, audio stems, a timing drift report and playback proof |
| Publish readiness | `collectPromptAnimationEvidence` and `evaluatePromptAnimationPublishReadiness` | Archived evidence JSON, screenshot and video hashes, accessibility review, visual approval and deployment proof |

An episode is not publish-ready unless evidence shows: every artifact uses the expected contract version; captions and phoneme-aligned visemes stay within one frame at 30 fps of dialogue timing; no audio, caption, viseme or asset is missing; screenshot hashes come from a deterministic render; and accessibility proof passes.
