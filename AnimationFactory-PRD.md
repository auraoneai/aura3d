# Unified Aura3D Animation & YouTube Broadcast Factory (Animation Studio + Motion Studio + Broadcast Pipeline on Aura3D 6.4.1) — AI-Agent Handoff PRD

> **Execution Policy:** Authorized for immediate autonomous product code implementation (`CODE_COMPLETE_GO`).
> **Blueprint Discipline:** Treat this PRD as a read-only engineering blueprint during execution—do not commit status-table churn or add new checkboxes/work packages mid-run (frozen denominator).

---

## 1. Executive Summary & Autonomous Decisions

- **Objective:** Unify the three video/episode subsystems scattered across this repository—**Aura3D Animation Studio** (`packages/create-aura3d/templates/animation-studio/` + `apps/animation-studio-web/`), **Motion Studio** (`motion-studio/`, Remotion 2D compositor), and the **Broadcast Audio/Mixing/QC/Thumbnail/YouTube toolchain** proven inside `apps/veer-wonder-world/tools/`—into one canonical, general-purpose **Aura3D 6.4.1 Animation & Faceless YouTube Broadcast Factory** capable of producing both **YouTube Shorts (`9:16`, `1080×1920`)** and **Long-Form Mini-Documentaries / Episodes (`16:9`, `1920×1080`)** at **$0 generative-video cost** (`$0.25–$1.80` total marginal cost per Short / `$3.20–$9.50` per 10-min doc including TTS/music via Kiro Prism).

- **Autonomous Decisions Resolved from Codebase Audit:**
  1. **Zero Paid Generative Video APIs (`fal.ai` Video Lane Purged):** Delete `motion-studio/recipes/fal-music-video/`, `motion-studio/skills/fal-media-pipeline/`, `motion-studio/skills/music-video-director/`, and `motion-studio/schemas/shot_list.schema.json`. All 3D video frames, camera choreography, kinetic captions, and MP4/WebM renders execute at **$0 generative-video cost** via deterministic Aura3D 6.4.1 + headless Chromium + streaming FFmpeg + Remotion TSX. *(Optional static 3D prop admission via existing `aura3d assets generate --provider idol` remains untouched inside `@aura3d/cli` and is never required by the factory.)*
  2. **100% Aura3D 6.4.1 Exclusivity (Zero `Three.js` / `R3F` / `@remotion/three`):** Remove `three`, `@react-three/fiber`, `@remotion/three`, and `@types/three` from `motion-studio/recipes/remotion-starter/` and `motion-studio/recipes/aura3d-parity/`. Replace `<ThreeCanvas>` in `Hero3D12` with `<Aura3DPlate>` consuming deterministic Aura3D 6.4.1 plates.
  3. **Canonical Home & Full Backward Compatibility:** Keep `packages/create-aura3d/templates/animation-studio/` as the canonical tracked factory root (keeping `npx create-aura3d@latest <app> --template animation-studio`, `aura3d animation scene <verb>`, and all 17 `tools/animation-studio-*` gates 100% intact and green). House the merged Remotion editorial compositor at `packages/create-aura3d/templates/animation-studio/editorial/` and generalized broadcast scripts under `scripts/`. Keep `motion-studio/` (locally excluded via `.git/info/exclude`) clean, `fal.ai`-free, `three`-free, and pointed at the unified factory.
  4. **Hybrid 80/20 Broadcast Pipeline (Aura3D Hero 3D Plates + Remotion Editorial):** Never rebuild After Effects inside WebGL (DOM overlays do not appear in canvas captures). Render crisp, deterministic 3D plates (including optional transparent alpha plates via `output: { alphaMode: "premultiplied" }`) in Aura3D 6.4.1, and composite word-level kinetic captions, lower thirds, historical date stamps, orbital/data callouts, archival media cutaways, and channel end cards in **Remotion (`editorial/`)**. Keep native Chromium + streaming FFmpeg (`image2pipe`) as the **100% MIT / free-at-any-scale** core 3D video renderer so Remotion remains an optional editorial layer (free for individuals & teams ≤3 seats).
  5. **Audio-First Master Clock (Kiro Prism ElevenLabs `/with-timestamps` + Cartesia Sonic + Eleven Music):** Always synthesize narration *before* 3D frame capture when running broadcast mode (`audioOwnedBy: "auravoice"` / `"prism"`, `engineTts: false`, zero local AI weights). Use **ElevenLabs** (`/v1/voice/elevenlabs/.../with-timestamps`) for long-form documentary warmth and **Cartesia Sonic** (`/v1/voice/cartesia/...`) or ElevenLabs Flash for fast daily Shorts, plus reusable **Eleven Music** channel stem beds (`$0.15/min`, `PAID_TIERS` commercial-rights provenance check enforced automatically). Exact character/word timestamps drive shot cuts, camera beats, word-highlighted Shorts captions, and optional lip-sync at `<= 33 ms` A/V sync.
  6. **Real-GPU Enforcement & Killing the SwiftShader Illusion (Critical):** Auditing `apps/veer-wonder-world/tools/render-episode.mjs` and its QC receipts revealed that CPU SwiftShader throttled `deviceScaleFactor` to `0.25` and `swRasterStride` to `600–1200`, producing **identical perceptual dHashes across sampled frames** while QC reported `passed: true`. Production renders (`AURA_QUALITY=final`) MUST require a real GPU—either **Apple Silicon Metal WebGPU** (`0.3–1.5 ms/frame`) or **Cloud Linux NVIDIA L4 ANGLE Vulkan WebGL2** (`2.0–12.3 ms/frame`, `--use-gl=angle --use-angle=vulkan --disable-vulkan-surface`)—refuse `SwiftShader`, `dpr < 1`, or `frameStride > 1`, target `1920×1080` (16:9) & `1080×1920` (9:16) @ `30fps` (both under `MSAA_PIXEL_GUARD`'s `2.4M px` threshold at DPR 1), and pass a mandatory **Non-Duplicate dHash Motion Delta Gate** in `qc-broadcast.ts`.
  7. **Streaming `image2pipe` + Shot-Boundary Parallel Sharding (Fixes 10-Min RAM OOM):** Replace in-memory frame buffering (`createFfmpegFrameEncoderAdapter` buffering all frames in RAM before `finalize()`) with direct streaming `ffmpeg -f image2pipe` for O(1) memory across 18,000-frame 10-minute documentaries, and shard `scripts/render-parallel.ts` on **exact shot boundaries** (`doc.shots`) so TAA/particles never glitch mid-shot before lossless `ffmpeg -f concat -c copy`.
  8. **Independent `16:9` & `9:16` Native Portrait Camera Framing:** Never rely solely on blind center-cropping 16:9 into 9:16 Shorts. Add native `--aspect 16:9|9:16|both` capture and per-shot optional `cameraPortrait` specs so Shorts render with true vertical aperture composition (`PerspectiveCamera.ts`) and YouTube Shorts UI safe-area margins.
  9. **Ranked YouTube Content Wedges & Built-In Stages (7 → 10 Sets):** Upgrade all 7 classic Animation Studio sets (`studio`, `garage`, `office`, `kitchen`, `moon-garden`, `space-station`, `meadow`) to Aura3D 6.4.1 visual quality AND add **3 dedicated YouTube Broadcast Stages**:
     - **`cosmic-stage` (Launch Wedge #1 — Space, Astronomy & Science Mini-Docs + Shorts, `$4–$10+` RPM):** Bruneton planets (`world.planet` Earth/Saturn/Mars + rings), Kerr/Schwarzschild black hole (`world.blackHole`), `sky.nebula`, `effects.warpLines`, `world.floatingOrigin`, `effects.filmStock("kodak-2383")`. Zero likeness wall.
     - **`history-diorama` (Launch Wedge #2 — "History Today" Living 3D Tabletop Dioramas, batchable 30 days ahead):** Walnut/obsidian war-room tabletop, eroded relief / USGS DEM terrain slab (`world.erodeHeightfield` / `world.terrainDem`), glowing tactical splines/pins, miniature Sierra water coast, subtle volumetric fire beacons, dramatic relic pedestal, and optional `looks.npr("engraving-hatch")` / `effects.filmStock("kodak-2383")` looks + Remotion archival PiP cutaways.
     - **`broadcast-desk` (Optional Wedge #3 — Stylized 3D Virtual Studio):** Stylized newsroom/commentary desk framing a clean 2D screen plate for Remotion graphics/charts—explicitly zero celebrity 3D likenesses.
  10. **Honest Character/Morph & YouTube Policy Guardrails:** `0 / 847` GLBs in `aura.assets.json` ship ARKit-52 facial blendshapes and `idol` bans third-party likenesses (`IDOL_TERMS`). Therefore: (a) wire full `ArkitFaceRigController` / `setMorphTargets()` runtime support in `ShotTimeline.ts` + `SceneDirectorRuntime` so any future commissioned ARKit-52 hero rig works immediately, while (b) keeping Wedges #1 & #2 completely independent of realistic talking-head acting, (c) adding an **Anti-Inauthentic-Content Shot-Variety Check** in `qc-broadcast.ts`, and (d) uploading via `scripts/publish-youtube.ts` as **`Unlisted` first** (`madeForKids: false`, configurable `containsSyntheticMedia: true`, zero manual human-signature gate) so YouTube Studio's automated Checks confirm zero Content ID collisions before going public.
  11. **Veer Wonder World Alignment (Light Touch Only):** Keep `apps/veer-wonder-world/` as a standalone bespoke toddler co-play app; only bump `apps/veer-wonder-world/tools/published-deps.json` from `5.7.2` → `6.4.1`.
  12. **True `createAuraApp` Broadcast Stage Host (No Watered-Down PBR Stand-Ins):** `scene-player.ts` historically instantiates low-level `new Renderer(...)` + raw `RenderItem[]`. To ship Aura3D 6.4.1's real visual moat (`world.blackHole` Schwarzschild/Kerr deflection LUT & Einstein lensing, `world.planet` Bruneton Rayleigh/Mie transmittance LUT & Saturnian rings, `sky.nebula`, `effects.warpLines`, `world.terrainDem` USGS 3DEP GeoTIFF, `world.osmCity`, `world.water`, `effects.fire`, `looks.npr`, `looks.stylized`, `effects.filmStock`), add `src/broadcast-stage-host.ts` backed by `createAuraApp({ autoStart: false, preserveDrawingBuffer: true, resolution: { dynamic: false } })` + real `app.post.addPostPass(...)`. Automatically activate it for `cosmic-stage`, `history-diorama`, `broadcast-desk`, `renderHost: "aura-app"`, `dynamicInputs`, or active `lookPostPass`, while preserving the legacy low-level `Renderer` path for existing character-dialogue toon scenes so all 17 `tools/animation-studio-*` gates stay 100% green.
  13. **Dynamic Per-Episode Scene Inputs, Archival Cutaway Fetcher & Beat-to-Shot Auto-Repacer (Eliminating Week-1 Template Fatigue):**
      - Support per-episode `dynamicInputs` on `Set641EnhancementSpec` (`demTile` → real `world.terrainDem` elevation data for Normandy/Rome/Olympus Mons/lunar craters, `osmCity` → real `world.osmCity`, custom `planetParams`/`blackHoleParams`, and `heroAssets` via `aura3d assets resolve`).
      - Ship `scripts/fetch-cutaways.ts` (`animation-scene editorial fetch-cutaway`) querying public-domain **NASA Images API** & **Wikimedia Commons API** (filtering strictly for PD/CC0/CC-BY with automatic `sourceCredit` & `cutaway-provenance.json`) plus optional Kiro Prism editorial stills (`--source prism-image`).
      - Ship `repaceShotsToDialogue()` (auto-run by `audio-prism.ts` and callable via `animation-scene repace`) re-slicing `doc.shots` onto exact TTS sentence/clause word timestamps with **`1.8–3.5s`** visual cut cadence for `ShortsVertical` (`9:16`) and **`4.0–8.0s`** for `DocMaster16x9` (`16:9`).

---

## 2. Current Codebase State & System Architecture

### Verified Existing Assets & Gaps Across the Repo
- **Animation Studio Template (`packages/create-aura3d/templates/animation-studio/`):**
  - Already on `@aura3d/{engine,animation,assets,cli}@6.4.1`, **but uses 0 of the 6.3–6.4.1 visual systems** (`set-templates.ts` builds all 7 sets from raw cubes/spheres/cylinders; `apps/animation-studio-web/dist/` is stale since June 2026).
  - `scripts/render-live.ts` is hardcoded to `16:9` (`1920×1080` @ 24fps final / `480×270` @ 8fps preview) and buffers all frames in RAM via `createFfmpegFrameEncoderAdapter`.
  - `scripts/render-parallel.ts` splits blindly by `duration / N` (splitting mid-shot) and only concatenates `.webm`.
- **Engine `ShotTimeline` Runtime Gap (`packages/engine/src/agent-api/ShotTimeline.ts`):**
  - `applyShotPlaybackFrame` (`lines 305–320`) updates node transforms, plays clips, and fires captions—**but does NOT apply `shot.camera` to `app.camera`, does NOT call `app.camera.cut()` (causing TAA ghosting across hard cuts), does NOT drive `node.setMorphTargets()` for visemes/ARKit weights, and does NOT auto-wire `app.post.addPostPass(...)`** for `looks.stylized` / `looks.npr` / `effects.filmStock`.
- **Existing Proven Broadcast Tools (`apps/veer-wonder-world/tools/` — Coupled to Toddler Schema):**
  - `gen-audio.ts` (Kiro Prism ElevenLabs `/with-timestamps` + Eleven Music + `PAID_TIERS` check), `render-episode.mjs` (streaming `ffmpeg -f image2pipe` + 16:9/9:16 + `.srt`, but SwiftShader-throttled), `mix-episode.mjs` (sample-exact 48 kHz `-14 LUFS` 120ms/280ms look-ahead ducking mixer), `qc-episode.mjs` (10-gate QC + WCAG 2.3.1 flash tracker, missing dHash motion delta), `thumbnail.mjs` (`1280×720` `< 2 MB` sharp+SVG compositor), `publish-youtube.mjs` (YouTube Data API v3 uploader + synthetic disclosure, hardcoded `madeForKids: true` + manual human-signature gate).
- **Motion Studio (`motion-studio/`, excluded via `.git/info/exclude`):**
  - `recipes/remotion-starter/` imports `three@0.178.0`, `@react-three/fiber@9.1.2`, `@remotion/three@4.0.543`.
  - `recipes/aura3d-parity/` is pinned to `@aura3d/engine@5.5.1` + `three@0.178.0` + `webgl2`.
  - `recipes/fal-music-video/` & `skills/{fal-media-pipeline,music-video-director}/` contain the paid `fal.ai` video lane (**to be deleted**).

### Target Unified 3-Stage Animation & Broadcast Factory Architecture

```text
Topic / Script / Prompt (Director Agent: Claude Code / Codex / Cursor)
                             │
                             ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ STAGE 1: Audio-First Master Clock (Optional for Silent Previz, Mandatory    │
│          for YouTube Broadcast — Kiro Prism, Zero Local AI Weights)          │
│ - scripts/audio-prism.ts: ElevenLabs /with-timestamps (long-form) or         │
│   Cartesia Sonic (daily Shorts) + Eleven Music channel stems (PAID_TIERS)    │
│ - Emits: dist/episodes/audio/beat-sheet.json (exact word timestamps, cues)   │
│ - Locks EpisodeDocument shot timings & word-level caption windows            │
└────────────────────────────────────┬─────────────────────────────────────────┘
                                     ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ STAGE 2: Aura3D 6.4.1 Real-GPU 3D Stage & Plate Renderer ($0 / MIT Core)     │
│ - 10 Deterministic 6.4.1 Sets: 7 classic + cosmic-stage, history-diorama,    │
│   broadcast-desk (Bruneton planets, Kerr black hole, USGS DEM, world.tree,   │
│   7-blade WebGPU+WebGL2 grass, Sierra water, aurora, VSM shadows, filmStock) │
│ - SceneDirectorRuntime + ShotTimeline glue: Cinemachine/rail camera,         │
│   mandatory camera.cut() TAA reset, resolution.dynamic=false, post-passes    │
│ - Native 16:9 (1920x1080) & independent 9:16 (1080x1920) @ 30fps + alpha     │
│ - Streaming ffmpeg -f image2pipe (O(1) RAM) + shot-boundary parallel shards  │
│ - Strict Real-GPU Guard (Apple Metal WebGPU / NVIDIA L4 ANGLE Vulkan WebGL2) │
│ - Output: episode-3d.{mp4,webm}, frames/seq/, captions.{vtt,srt},            │
│           plate-manifest.json (Aura3DPlateManifest)                          │
└────────────────────────────────────┬─────────────────────────────────────────┘
                                     ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ STAGE 3: Hybrid Remotion Editorial + Audio Master + Broadcast QC + YouTube   │
│ - editorial/ (Remotion TSX, 0 Three.js, 0 fal.ai): <Aura3DPlate> +           │
│   9 compositions (EpisodeCut, ShortsVertical, DocMaster16x9, Demo30,         │
│   Trailer15, Hero3D12, Data15, Portrait12, Voice20), word-highlighted        │
│   kinetic Shorts captions, Shorts UI safe areas, archival PiP/split cutaways │
│ - scripts/mix-broadcast.ts: 48 kHz stereo, 120ms/280ms ducking, -14 LUFS     │
│ - scripts/qc-broadcast.ts: FFprobe, Non-Duplicate dHash Motion Delta Gate,   │
│   Real-GPU proof, <=33ms A/V sync, WCAG 2.3.1 flash, PAID_TIERS, variety     │
│ - scripts/thumbnail-compose.ts (1280x720 <2MB) + scripts/publish-youtube.ts  │
│   (Unlisted pre-check upload, auto-chapters, .srt, synthetic disclosure)     │
└──────────────────────────────────────────────────────────────────────────────┘
```

### Binding Runtime Constraints
- **Zero `Three.js` / `R3F` / `@remotion/three`** anywhere in `animation-studio/` or `motion-studio/` (`pnpm verify:no-three-runtime` MUST pass).
- **Zero `fal.ai` paid generative video** (`fal-client`, `FAL_KEY`, `fal-music-video`, `fal-media-pipeline`, `music-video-director`) anywhere in `animation-studio/` or `motion-studio/`.
- **Zero local AI weights** (no Whisper, Kokoro, ComfyUI, ACE-Step). Audio/TTS/Music flows exclusively via AuraVoice / Kiro Prism (`engineTts: false`).
- **Clean-room rendering invariant (`scene-player.ts:19-27`):** Import `Geometry`, `PBRMaterial`, `TextureBinding` strictly from `@aura3d/engine/renderer` / `@aura3d/engine/scene` (never standalone `@aura3d/rendering` / `@aura3d/scene`) so tarball clean-room installs never hit duplicate-class `MaterialBindingError`.
- **WebGPU + WebGL2 dual-backend safety:** Never use GLSL-only `GrassRuntime` (`world.grass`) inside Animation Studio sets—use the WebGPU+WebGL2 native 1-draw `instances.custom` 7-blade sculpted grass pattern (`0` Dawn validation warnings). Keep `1920×1080` / `1080×1920` @ DPR 1 (under `2.4M px` `MSAA_PIXEL_GUARD`).
- **Deterministic frame stepping:** All 3D sets, planets, black holes, wind, water, aurora, camera rails, and Remotion animations advance strictly from explicit `time` / `frame` (zero `Date.now()` / `Math.random()`).

---

## 3. Data Model, API & Interface Contracts

### 3.1 Extended `EpisodeDocument` Schema (`src/episode-document.ts`)

Every new field is strictly **optional** so all legacy `EpisodeDocument` files (`working.document.json`, `moon-garden.example.ts`, `empty-document.ts`) and all 17 `tools/animation-studio-*` gates pass with zero breaking changes:

```ts
export type SetTemplate641Id =
  | "studio"
  | "garage"
  | "office"
  | "kitchen"
  | "moon-garden"
  | "space-station"
  | "meadow"
  | "cosmic-stage"
  | "history-diorama"
  | "broadcast-desk";

export type SetMaterialFamily =
  | "standard"
  | "velvet"
  | "subsurface"
  | "carPaint"
  | "galvanizedZinc"
  | "wetPavement"
  | "brushedMetal"
  | "ceramic"
  | "wood"
  | "meadowClover";

export type SetLookPostPassId =
  | "none"
  | "kodak-2383"
  | "tungsten-500t"
  | "edinburgh-35mm"
  | "engraving-hatch"
  | "painted-valley"
  | "oil-paint"
  | "watercolour"
  | "moebius-ink";

export interface DynamicSceneInputsSpec {
  /** Real-world USGS 3DEP / GeoTIFF / elevation tile for world.terrainDem (e.g. Normandy, Rome, Olympus Mons). */
  readonly demTile?: {
    readonly source: string;
    readonly locationName?: string;
    readonly boundsMeters?: readonly [number, number];
    readonly verticalExaggeration?: number;
    readonly autoBiome?: "temperate" | "alpine" | "desert" | "volcanic" | "mars" | "lunar";
  };
  /** Real-world OpenStreetMap urban block for world.osmCity explainers. */
  readonly osmCity?: {
    readonly source: string;
    readonly locationName?: string;
    readonly buildingHeightScale?: number;
  };
  /** Parametric planet overrides for world.planet. */
  readonly planetParams?: {
    readonly preset?: "earth" | "mars" | "saturn" | "titan" | "exoplanet";
    readonly rings?: boolean;
    readonly cloudCoverage?: number;
    readonly nightLights?: boolean;
    readonly axialTiltDeg?: number;
  };
  /** Parametric Kerr/Schwarzschild overrides for world.blackHole. */
  readonly blackHoleParams?: {
    readonly spin?: number;
    readonly inclinationDeg?: number;
    readonly diskTempK?: number;
    readonly warpLines?: boolean;
  };
  /** Topic-specific hero GLB models resolved via aura3d assets resolve / catalog. */
  readonly heroAssets?: readonly {
    readonly id: string;
    readonly query?: string;
    readonly url: string;
    readonly position?: Vec3;
    readonly scale?: number;
  }[];
}

export interface Set641EnhancementSpec {
  readonly templateId: SetTemplate641Id;
  /** Render host selector: "aura-app" uses full createAuraApp (world.* + app.post); "low-level" preserves legacy Renderer; "auto" picks aura-app for broadcast stages / lookPostPass / dynamicInputs. */
  readonly renderHost?: "auto" | "aura-app" | "low-level";
  readonly vsmShadows?: boolean;
  readonly botanicalFoliage?: boolean;
  readonly lushGrass?: boolean;
  readonly crystalWater?: boolean;
  readonly auroraNightSky?: boolean;
  readonly atmosphericVfx?: boolean;
  /** Space stage hero mode (cosmic-stage). */
  readonly cosmicPreset?: "earth-saturn-rings" | "kerr-black-hole" | "mars-orbit" | "nebula-deep";
  /** History diorama archetype (history-diorama) to avoid repetitive daily templates. */
  readonly dioramaArchetype?: "tactical-map" | "artifact-pedestal" | "architectural-relief" | "naval-coast" | "timeline-zoom";
  /** Optional 6.4.1 post-processing film/NPR pass mounted via SceneDirectorRuntime / broadcast-stage-host. */
  readonly lookPostPass?: SetLookPostPassId;
  /** Per-episode real-world DEM/OSM/planet/black-hole/hero-asset overrides preventing Week-1 template fatigue. */
  readonly dynamicInputs?: DynamicSceneInputsSpec;
  readonly seed?: number;
}

export interface ShotCameraRailSpec {
  readonly from: Vec3;
  readonly to: Vec3;
  readonly lookAtFrom?: Vec3;
  readonly lookAtTo?: Vec3;
  readonly fovFrom?: number;
  readonly fovTo?: number;
  readonly ease?: "linear" | "smoothstep" | "ease-in-out";
}

export interface ShotPortraitCameraSpec {
  readonly presetId?: CameraPresetId;
  readonly cameraSubject?: Vec3;
  readonly fov?: number;
  readonly rail?: ShotCameraRailSpec;
}

// Extended on existing ShotSpec:
export interface ShotSpec {
  // ...existing fields unchanged (shotId, presetId, startTime, endTime, cameraSubject)...
  readonly cameraRail?: ShotCameraRailSpec;
  /** Independent 9:16 vertical camera framing (never blind center-crop). */
  readonly cameraPortrait?: ShotPortraitCameraSpec;
  /** Hard cuts automatically invoke camera.cut() / TemporalHistory reset. */
  readonly transitionIn?: "cut" | "fade" | "onetake-carry";
  /** Optional documentary chapter title (auto-emits YouTube chapter timestamps). */
  readonly chapterTitle?: string;
}

export interface WordTimestamp {
  readonly word: string;
  readonly startTime: number;
  readonly endTime: number;
}

// Extended on existing DialogueLine:
export interface DialogueLine {
  // ...existing fields unchanged (lineId, speakerId, text, startTime, endTime)...
  readonly audioFile?: string;
  /** Word-level timestamps from ElevenLabs /with-timestamps or Cartesia Sonic. */
  readonly words?: readonly WordTimestamp[];
}

export type EditorialCompositionId =
  | "EpisodeCut"
  | "ShortsVertical"
  | "DocMaster16x9"
  | "Demo30"
  | "Trailer15"
  | "Hero3D12"
  | "Data15"
  | "Portrait12"
  | "Voice20";

export interface EditorialOverlayCard {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly kind: "title" | "chapter" | "lower-third" | "date-stamp" | "callout" | "metric" | "end-card";
  readonly headline: string;
  readonly subtext?: string;
  readonly metricValue?: string;
  readonly position?: "top-left" | "top-right" | "bottom-left" | "bottom-center" | "center";
}

export interface EditorialCutawayCard {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  /** Local image path (public-domain NASA/Wikimedia archival or optional editorial still). */
  readonly imagePath: string;
  readonly layout: "pip" | "split" | "full-frame";
  readonly caption?: string;
  readonly sourceCredit?: string;
}

export interface ThumbnailSpec {
  readonly title: string;
  readonly subtitle?: string;
  readonly atSec?: number;
  readonly accentColor?: string;
}

export interface EditorialSpec {
  readonly composition: EditorialCompositionId;
  readonly fps: 24 | 30 | 60;
  readonly aspectRatios: readonly ("16:9" | "9:16")[];
  readonly brandTitle?: string;
  readonly accentColor?: string;
  readonly burnCaptions?: boolean;
  /** Highlight spoken words one-by-one when DialogueLine.words[] is present. */
  readonly wordHighlightCaptions?: boolean;
  /** Reserve YouTube Shorts right-rail & bottom-bar safe margins in 9:16 compositions. */
  readonly shortsSafeArea?: boolean;
  readonly transitionStyle?: "onetake-carry" | "cut" | "cross-dissolve";
  readonly overlays: readonly EditorialOverlayCard[];
  readonly cutaways?: readonly EditorialCutawayCard[];
  readonly thumbnail?: ThumbnailSpec;
  readonly plateSource?: string;
}

export interface BroadcastAudioSpec {
  readonly voiceProvider: "elevenlabs" | "cartesia";
  readonly voiceId: string;
  readonly modelId?: string;
  /** Path or stem ID for Eleven Music background bed (reusable channel stems preferred). */
  readonly musicBedId?: string;
  readonly musicPrompt?: string;
  readonly targetLufs?: number; // default -14
  readonly truePeakDbtp?: number; // default -1.0
  readonly duckAttackMs?: number; // default 120
  readonly duckReleaseMs?: number; // default 280
}

export interface YouTubeReleaseSpec {
  readonly format: "short" | "long-form";
  readonly title: string;
  readonly description: string;
  readonly tags: readonly string[];
  readonly categoryId?: string; // e.g. "27" Education / "28" Science & Tech
  readonly madeForKids?: boolean; // default false
  readonly containsSyntheticMedia?: boolean; // default true
  readonly privacyStatus?: "unlisted" | "private" | "public"; // default "unlisted"
  readonly publishAt?: string; // ISO-8601 UTC when scheduling
}

// Extended on existing SetPiece, SetSpec, and EpisodeDocument:
export interface SetPiece {
  // ...existing fields unchanged...
  readonly materialFamily?: SetMaterialFamily;
  readonly replacedBy641?: boolean;
}
export interface SetSpec {
  // ...existing fields unchanged...
  readonly enhancement641?: Set641EnhancementSpec;
}
export interface EpisodeDocument {
  // ...existing fields unchanged...
  readonly editorial?: EditorialSpec;
  readonly audioMaster?: BroadcastAudioSpec;
  readonly youtube?: YouTubeReleaseSpec;
}
```

### 3.2 Deterministic Aura3D → Remotion Plate Manifest (`dist/episodes/scene/plate-manifest.json`)

```ts
export interface Aura3DPlateManifest {
  readonly schema: "aura3d.plate-manifest/1.1";
  readonly engineVersion: "6.4.1";
  readonly backend: "webgpu" | "webgl2";
  readonly glRenderer: string; // UNMASKED_RENDERER_WEBGL or WebGPU adapter description
  readonly realGpuVerified: boolean;
  readonly dpr: number;
  readonly frameStride: number; // MUST be 1 on final broadcast renders
  readonly aspect: "16:9" | "9:16";
  readonly alphaMode?: "opaque" | "premultiplied";
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly frameCount: number;
  readonly videoWebm?: string;
  readonly videoMp4: string;
  readonly framePattern?: string; // e.g. "frames/seq/frame-%04d.png"
  readonly stills: {
    readonly first: string;
    readonly dialogue: string;
    readonly action: string;
    readonly final: string;
  };
  readonly captionsVtt: string;
  readonly captionsSrt: string;
  readonly dialogue: readonly {
    readonly id: string;
    readonly speaker: string;
    readonly text: string;
    readonly startSec: number;
    readonly endSec: number;
    readonly words?: readonly WordTimestamp[];
  }[];
  readonly shots: readonly {
    readonly shotId: string;
    readonly startSec: number;
    readonly endSec: number;
    readonly chapterTitle?: string;
  }[];
  readonly audioOwnedBy: "auravoice" | "prism";
  readonly engineTts: false;
}
```

### 3.3 Broadcast Beat Sheet & QC Contracts

- **`dist/episodes/audio/beat-sheet.json` (`BroadcastBeatSheet`):** Written by `scripts/audio-prism.ts`, holding per-line MP3 paths, exact `durationSec`, ElevenLabs/Cartesia `words: WordTimestamp[]`, `musicBedPath`, and `provenance` (`provider`, `prismKey`, `tier`, `paidTierVerified: boolean`, `date`).
- **`dist/episodes/broadcast/qc.json` (`BroadcastQcReport`):** Written by `scripts/qc-broadcast.ts`, with 8 explicit boolean gates (`ffprobeStream`, `realGpuProvenance`, `dHashMotionDelta`, `audioLoudness`, `avSync`, `flashSafetyWcag`, `paidTierRights`, `captionsAndVariety`) + `passed: boolean`.

### 3.4 Unified Scene-Tool CLI Contracts (`scripts/animation-scene.ts` & `aura3d animation scene`)

Preserve 100% of existing verbs (`new`, `show`, `cast`, `prop`, `set`, `block`, `camera`, `gesture`, `dress`, `clear-props`, `shot`, `dialogue`, `retime`, `scale`, `undo`, `validate`, `render`) and add 10 unified 6.4.1 / Editorial / Broadcast verbs:

| CLI Command | Arguments | Behavior & Validation |
| :--- | :--- | :--- |
| `animation-scene set-look` | `--style <toon\|pbr>` `[--post <SetLookPostPassId>]` `[--cosmic <preset>]` `[--diorama <archetype>]` `[--vsm on\|off]` `[--foliage on\|off]` `[--water on\|off]` `[--aurora on\|off]` | Mutates `doc.set.inShaderCel` and `doc.set.enhancement641` via `validateEpisodeDocument`. |
| `animation-scene audio-sync` | `[--provider elevenlabs\|cartesia]` `[--voice <id>]` `[--music-stem <id>]` `[--music-prompt "..."]` `[--dry-run]` | Calls Kiro Prism TTS `/with-timestamps` + optional Eleven Music bed (`PAID_TIERS` enforced), emits `beat-sheet.json`, and updates `doc.dialogue` (`startTime`, `endTime`, `words[]`) + `doc.duration` as the Audio-First Master Clock. |
| `animation-scene editorial set` | `--composition <EditorialCompositionId>` `[--fps 24\|30\|60]` `[--ratios 16:9,9:16]` `[--brand "..."]` `[--captions on\|off]` `[--word-highlight on\|off]` `[--shorts-safe on\|off]` | Configures `doc.editorial` cleanly and persists to `working.document.json` + undo history. |
| `animation-scene editorial overlay` | `--id <id> --kind <title\|chapter\|lower-third\|date-stamp\|callout\|metric\|end-card> --headline "..." --start <s> --end <s>` `[--remove --id <id>]` | Adds/updates/removes an `EditorialOverlayCard`; rejects `endSec <= startSec`. |
| `animation-scene editorial cutaway` | `--id <id> --image <path> --layout <pip\|split\|full-frame> --start <s> --end <s>` `[--caption "..."]` `[--credit "..."]` `[--remove --id <id>]` | Adds/updates/removes an archival or editorial `EditorialCutawayCard`. |
| `animation-scene editorial fetch-cutaway` | `--query "..." --id <id> --start <s> --end <s>` `[--source nasa\|wikimedia\|prism-image]` `[--layout pip\|split\|full-frame]` `[--dry-run]` | Fetches public-domain NASA Images / Wikimedia Commons (PD/CC0/CC-BY) or optional Kiro Prism editorial still into `dist/episodes/cutaways/`, logs `cutaway-provenance.json`, and attaches the cutaway with `sourceCredit`. |
| `animation-scene repace` | `[--format short\|long-form]` `[--min-shot <s>]` `[--max-shot <s>]` | Re-slices `doc.shots` onto exact TTS sentence/clause word timestamps (`1.8–3.5s` cadence for Shorts, `4.0–8.0s` for Docs) with varied camera presets/rails and `transitionIn: "cut"`. |
| `animation-scene render` *(extended)* | Existing flags + `[--aspect 16:9\|9:16\|both]` `[--fps 24\|30\|60]` `[--export-plates]` `[--alpha]` `[--parallel <N>]` `[--require-real-gpu]` `[--allow-swiftshader]` | Streams frames directly to `ffmpeg -f image2pipe` (O(1) RAM) or shards cleanly on shot boundaries (`--parallel N`), enforcing real-GPU guard on `final`. |
| `animation-scene compose` | `[--composition <id>] [--ratio 16:9\|9:16\|both] [--render-plates]` | Ensures `plate-manifest.json` exists per requested aspect ratio, runs Remotion (`editorial/`) into `dist/episodes/editorial/<comp>-<ratio>.mp4`, and writes `editorial-summary.json`. |
| `animation-scene mix` | `[--video <mp4>] [--beat-sheet <json>] [--out <mp4>]` | Runs `scripts/mix-broadcast.ts`: sample-exact 48 kHz look-ahead ducking (`120ms`/`280ms`, `-18 dB` base bed), EBU R128 `-14 LUFS` / `-1.0 dBTP` mastering, and FFmpeg A/V mux (`<= 33 ms` sync). |
| `animation-scene qc` | `[--dir <dir>] [--allow-swiftshader] [--allow-silent]` | Runs `scripts/qc-broadcast.ts` 8-gate broadcast QC including **Non-Duplicate dHash Motion Delta**, real-GPU provenance, WCAG flash safety, `-14 LUFS`, `PAID_TIERS`, and shot-variety guard. |
| `animation-scene thumbnail` | `[--at <sec>] [--from-frame <png>] [--title "..."] [--subtitle "..."] [--out <png>]` | Runs `scripts/thumbnail-compose.ts` producing a `1280×720` `< 2 MB` YouTube thumbnail PNG. |
| `animation-scene publish` | `[--dir <dir>] [--privacy unlisted\|private\|public] [--publish-at <iso>] [--dry-run] [--unpublish <videoId>]` | Runs `scripts/publish-youtube.ts` (requires `qc.json` `passed: true`, defaults `unlisted` + `madeForKids: false` + auto-chapters + `.srt` + thumbnail; zero manual human-signature gate). |

### 3.5 Studio Dev-Server API Endpoints (`studio/vite.config.ts`)

| Endpoint | Method | Request / Response |
| :--- | :--- | :--- |
| `/api/editorial` | `GET` | Returns `{ editorial, audioMaster, youtube, plateManifest16x9, plateManifest9x16, qcReport, outputs: { mp416x9?, mp49x16?, masterMp4?, thumbnailPng? } }` |
| `/api/editorial/compose` | `POST` | Body `{ composition?, ratio?: "16:9"\|"9:16"\|"both", renderPlates?: boolean }` → spawns `animation-scene compose`, returns `{ ok, output, artifacts, ms }` |
| `/api/broadcast/run` | `POST` | Body `{ step: "audio-sync" \| "mix" \| "qc" \| "thumbnail" \| "publish-dry-run", options?: Record<string, unknown> }` → invokes the corresponding CLI verb safely and returns `{ ok, output, report, ms }` |
| `/api/document`, `/api/history`, `/api/scene`, `/api/render`, `/api/render-progress`, `/preview/*` | Existing | Preserved unchanged; `/preview/*` extended with HTTP Range support for `dist/episodes/{editorial,broadcast}/*.{mp4,png}`. |

---

## 4. File-by-File Breakdown (Mandatory)

| File Path | Action | Owner (`WP-#`) | Exact Symbol / Schema / Logic Changes |
| :--- | :--- | :--- | :--- |
| `motion-studio/recipes/fal-music-video/` | `DELETE` | `WP-1` | Delete entire paid `fal.ai` generative video pipeline (`ai-music-video-recipe-fal.md`, `research.md`, `scripts/*`). |
| `motion-studio/skills/fal-media-pipeline/` | `DELETE` | `WP-1` | Delete paid `fal.ai` video specialist skill directory. |
| `motion-studio/skills/music-video-director/` | `DELETE` | `WP-1` | Delete `fal.ai` music-video director skill directory. |
| `motion-studio/schemas/shot_list.schema.json` | `DELETE` | `WP-1` | Remove `fal.ai`-specific shot-list schema (replaced by `EpisodeDocument` + `EditorialSpec`). |
| `motion-studio/recipes/aura3d-parity/package.json` | `MODIFY` | `WP-1` | Bump `@aura3d/engine` `5.5.1` → `6.4.1`; remove `three` dependency. |
| `motion-studio/recipes/aura3d-parity/scene-aura3d-entry.mjs` | `MODIFY` | `WP-1` | Upgrade to `backend: "auto"` (WebGPU + WebGL2), Aura3D 6.4.1 PBR/area lights + deterministic `window.renderFrame(seconds)`. |
| `motion-studio/recipes/aura3d-parity/scene-three.html` | `DELETE` | `WP-1` | Delete Three.js reference HTML. |
| `motion-studio/recipes/aura3d-parity/compare.mjs` | `MODIFY` | `WP-1` | Rewrite parity check to assert Aura3D 6.4.1 WebGPU vs WebGL2 determinism (`0` Three.js, `0` Dawn errors). |
| `motion-studio/recipes/remotion-starter/package.json` | `MODIFY` | `WP-1` | Remove `three`, `@react-three/fiber`, `@remotion/three`, `@types/three`. |
| `motion-studio/recipes/remotion-starter/src/scenes/hero3d.tsx` | `MODIFY` | `WP-1` | Replace `<ThreeCanvas>` with pure Aura3D 6.4.1 `<Aura3DPlate>` consumer (`0` Three.js imports). |
| `packages/engine/src/agent-api/ShotTimeline.ts` | `MODIFY` | `WP-2` | Extend `ShotPlaybackRuntimeApp` (optional `camera?: { setPose?, setFov?, cut? }` and `nodes.get().setMorphTargets?`), update `applyShotPlaybackFrame` to apply `shot.camera` pose/FOV, automatically call `app.camera.cut()` on `shotId` change (resetting TAA `TemporalHistory`), and drive `node.setMorphTargets(update.mouth.blendshapeWeights)` when available—100% backward compatible. |
| `packages/create-aura3d/templates/animation-studio/src/episode-document.ts` | `MODIFY` | `WP-2` | Add `SetTemplate641Id` (10 sets), `SetMaterialFamily`, `SetLookPostPassId`, `Set641EnhancementSpec`, `ShotCameraRailSpec`, `ShotPortraitCameraSpec`, `WordTimestamp`, `EditorialCompositionId` (9 compositions), `EditorialOverlayCard`, `EditorialCutawayCard`, `ThumbnailSpec`, `EditorialSpec`, `BroadcastAudioSpec`, `YouTubeReleaseSpec`; extend `ShotSpec`, `DialogueLine`, `SetPiece`, `SetSpec`, `EpisodeDocument`. |
| `packages/create-aura3d/templates/animation-studio/src/animation-episode-validator.ts` | `MODIFY` | `WP-2` | Validate optional `editorial`, `cutaways`, `audioMaster`, `youtube`, `cameraPortrait`, `cameraRail`, and `enhancement641` + add non-breaking anti-inauthentic-content shot-variety diagnostics. |
| `packages/create-aura3d/templates/animation-studio/src/set-templates.ts` | `MODIFY` | `WP-2` | Upgrade all 7 classic sets (`studio`, `garage`, `office`, `kitchen`, `moon-garden`, `space-station`, `meadow`) with `enhancement641`/`materialFamily`/`replacedBy641`, AND add 3 new YouTube Broadcast sets: **`cosmic-stage`**, **`history-diorama`**, and **`broadcast-desk`** (with prompt keywords & walkable bounds). |
| `packages/create-aura3d/templates/animation-studio/src/set-641-builder.ts` | `CREATE` | `WP-2` | Export `buildSet641RenderItems(setSpec, timeSec, opts)` using `@aura3d/engine/renderer` & `@aura3d/engine/procedural` (single-copy clean-room safe!) for all **10 sets**: 7 upgraded classic sets (botanical `world.tree`, 1-draw WebGPU+WebGL2 7-blade clover grass, crystal turquoise water, silky aurora ribbons, VSM/softbox studio, galvanized garage, sunlit office, ceramic/wood kitchen) + **`cosmic-stage`** (Bruneton Earth/Saturn+rings, Kerr black hole accretion disk & Einstein ring, deep nebula + warp lines), **`history-diorama`** (walnut/obsidian war-room tabletop, eroded relief DEM terrain slab, glowing tactical splines/pins, miniature Sierra water coast, relic pedestal, volumetric flame beacons), and **`broadcast-desk`** (stylized desk, warm key/rim softboxes, crisp compositable monitor frame). |
| `packages/create-aura3d/templates/animation-studio/src/studio/scene-tools.ts` | `MODIFY` | `WP-2` | Add immutable tools `setLookConfig`, `setEditorialConfig`, `upsertEditorialOverlay`, `removeEditorialOverlay`, `upsertEditorialCutaway`, `removeEditorialCutaway`, `applyAudioBeatSheet`. |
| `packages/create-aura3d/templates/animation-studio/src/studio/scene-tool-registry.ts` | `MODIFY` | `WP-2` | Register all new editorial/look/audio tools in `SCENE_TOOL_REGISTRY`. |
| `packages/create-aura3d/templates/animation-studio/src/examples/pilot-black-hole-short.ts` | `CREATE` | `WP-2` | Runnable v1 Pilot A (`9:16`, 50s Short): *"What Really Happens If You Fall Into a Spinning Black Hole?"* (`cosmic-stage`, `kerr-black-hole`, independent portrait rails, `ShortsVertical` kinetic captions). |
| `packages/create-aura3d/templates/animation-studio/src/examples/pilot-saturn-earth-doc.ts` | `CREATE` | `WP-2` | Runnable v1 Pilot B (`16:9`, 180s Mini-Doc segment): *"What Earth Would Look Like With Saturn's Rings"* (`cosmic-stage`, `earth-saturn-rings`, ground-to-orbit rail, `DocMaster16x9` scale callouts + chapter titles + thumbnail spec). |
| `packages/create-aura3d/templates/animation-studio/src/examples/pilot-history-diorama-short.ts` | `CREATE` | `WP-2` | Runnable Wedge #2 smoke fixture (`9:16`, 45s Short): *"History Today: Living 3D Tabletop Diorama"* (`history-diorama`, `engraving-hatch`/`kodak-2383`, tactical map splines + archival PiP cutaway slot). |
| `packages/create-aura3d/templates/animation-studio/src/broadcast-stage-host.ts` | `CREATE` | `WP-3` | True `createAuraApp({ autoStart: false, preserveDrawingBuffer: true, resolution: { dynamic: false } })` Broadcast Stage Host mounting genuine 6.4.1 `world.planet` (Bruneton transmittance LUT + Saturnian rings), `world.blackHole` (Schwarzschild/Kerr lensing + Doppler accretion disc), `sky.nebula`, `effects.warpLines`, `world.floatingOrigin`, `world.terrainDem` / `world.erodeHeightfield`, `world.osmCity`, `world.water`, `effects.fire`, `world.tree`, and real `app.post.addPostPass(...)` (`effects.filmStock`, `looks.npr`, `looks.stylized`) with deterministic `__auraSeek__` / `app.stepAsync` + `camera.cut()` TAA resets and `dynamicInputs` support. |
| `packages/create-aura3d/templates/animation-studio/src/scene-director-runtime.ts` | `CREATE` | `WP-3` | ~450 LOC `SceneDirectorRuntime`: binds `EpisodeDocument` / `ShotTimelineArtifact` → deterministic `cameraRail` / `cameraPortrait` / `CinemachineDirector` evaluation, automatic `cut` detection resetting TAA/temporal history on shot boundaries, `resolution.dynamic: false` lock, 6.4.1 `looks.stylized` / `looks.npr` / `effects.filmStock` post-pass mounting (`lookPostPass`), and `ArkitFaceRigController` / `setMorphTargets()` lip-sync bridge. |
| `packages/create-aura3d/templates/animation-studio/src/scene-player.ts` | `MODIFY` | `WP-3` | Mount `SceneDirectorRuntime` + `buildSet641RenderItems` (honoring `replacedBy641` & `materialFamily`), enable WebGPU-first (`backend: "auto"`) with clean WebGL2 fallback, expose `glRenderer` & `aspect` (`16:9`/`9:16`) + optional `alphaMode: "premultiplied"` in `__AURA_LIVE_ROUTE_READY__`, enhance character materials cleanly without breaking `forceOpaqueAcrossRenderItems`, and preserve 100% `__auraSeek__` determinism. |
| `packages/create-aura3d/templates/animation-studio/scripts/render-core.ts` | `MODIFY` | `WP-3` | Add streaming `createStreamingFfmpegPipe({ width, height, fps, outPath, format, alpha })` (`ffmpeg -f image2pipe -c:v mjpeg` / `png` → `libx264 -pix_fmt yuv420p -crf 18 -movflags +faststart` or `libvpx-vp9` with O(1) RAM!), `writeCaptionsVttSrt(dialogue, outDir)` (supporting word-level grouping), and `computePerceptualDHash(rgbaOrPngBuffer)` (`8×8` grayscale 64-bit dHash + Hamming distance). |
| `packages/create-aura3d/templates/animation-studio/scripts/render-live.ts` | `MODIFY` | `WP-3` | Support `--aspect 16:9\|9:16\|both`, `--fps 24\|30\|60`, `--export-plates`, `--alpha`, `--format webm\|mp4\|both`, `--require-real-gpu` (default on `final`), `--allow-swiftshader`. Use streaming `createStreamingFfmpegPipe` (fixing 10-min OOM!), detect `UNMASKED_RENDERER_WEBGL` / WebGPU adapter and **fail fast** if `SwiftShader`, `dpr < 1`, or `frameStride > 1` on `final`, configure Apple Metal WebGPU or Linux NVIDIA ANGLE Vulkan WebGL2 flags cleanly, assert `dawnWarnings === 0`, and emit `plate-manifest.json` (`Aura3DPlateManifest`). |
| `packages/create-aura3d/templates/animation-studio/scripts/render-parallel.ts` | `MODIFY` | `WP-3` | Shard workers along **exact `doc.shots` boundaries** (never mid-shot!), support `--aspect` & `--format mp4\|webm\|both`, concatenate losslessly with `ffmpeg -f concat -c copy`, and merge per-slice metadata into one unified `plate-manifest.json`. |
| `packages/create-aura3d/templates/animation-studio/editorial/package.json` | `CREATE` | `WP-4` | Zero-Three.js, zero-`fal.ai` Remotion editorial package (`remotion`, `@remotion/cli`, `react`, `react-dom`, `typescript`). |
| `packages/create-aura3d/templates/animation-studio/editorial/tsconfig.json` | `CREATE` | `WP-4` | Strict TypeScript config for Remotion TSX compositions. |
| `packages/create-aura3d/templates/animation-studio/editorial/remotion.config.ts` | `CREATE` | `WP-4` | Deterministic Remotion config (`png`, overwrite, frame-accurate concurrency). |
| `packages/create-aura3d/templates/animation-studio/editorial/src/index.ts` | `CREATE` | `WP-4` | Remotion `registerRoot(EditorialRoot)`. |
| `packages/create-aura3d/templates/animation-studio/editorial/src/root.tsx` | `CREATE` | `WP-4` | Registers all **9 compositions**: `EpisodeCut`, `ShortsVertical`, `DocMaster16x9`, `Demo30`, `Trailer15`, `Hero3D12`, `Data15`, `Portrait12`, `Voice20` typed with `Aura3DPlateManifest` + `EditorialSpec`. |
| `packages/create-aura3d/templates/animation-studio/editorial/src/components/Aura3DPlate.tsx` | `CREATE` | `WP-4` | Frame-accurate Aura3D 6.4.1 plate player (`<Img>` over PNG plates or `<OffthreadVideo>` over `episode-3d.mp4`, transparent alpha overlay support, native `9:16` plate preference with smart `subjectX` fallback pan if only a `16:9` plate exists). Zero Three.js. |
| `packages/create-aura3d/templates/animation-studio/editorial/src/components/KineticOverlays.tsx` | `CREATE` | `WP-4` | `AnimatedLine`, `OneTakeWipe`, `LowerThird`, `ChapterSlate`, `DateStampBadge`, `MetricBadge`, `WordHighlightCaptions` (driven by exact `WordTimestamp[]` with YouTube Shorts safe-area padding!), `ArchivalCutawayLayer` (`pip`/`split`/`full-frame` + source credit), `BrandBug`—all strictly driven by `useCurrentFrame()`. |
| `packages/create-aura3d/templates/animation-studio/editorial/src/scenes/ShortsVertical.tsx` | `CREATE` | `WP-4` | Dedicated `1080×1920` YouTube Shorts composition: native `9:16` `<Aura3DPlate>`, rapid 0–2s hook badge, word-by-word highlighted kinetic captions inside Shorts safe area (avoiding right-rail icons & bottom title bar), archival PiP cutaway cards. |
| `packages/create-aura3d/templates/animation-studio/editorial/src/scenes/DocMaster16x9.tsx` | `CREATE` | `WP-4` | Dedicated `1920×1080` YouTube Long-Form Documentary composition: `<Aura3DPlate>`, chapter title slates, scientific/historical scale callouts & date stamps, archival `pip`/`split` cutaway cards with source attribution, subtle lower thirds, optional burned subtitles, and YouTube 20s end-card safe zones. |
| `packages/create-aura3d/templates/animation-studio/editorial/src/scenes/EpisodeCut.tsx` | `CREATE` | `WP-4` | 3D narrative episode master composition (`<Aura3DPlate>` + title/end cards + timed dialogue captions + overlays). |
| `packages/create-aura3d/templates/animation-studio/editorial/src/scenes/{Hero3D12,Demo30,Trailer15,Data15,Portrait12,Voice20}.tsx` | `CREATE` | `WP-4` | Ported & upgraded zero-Three.js compositions from `motion-studio/recipes/remotion-starter/` consuming `<Aura3DPlate>` and `KineticOverlays`. |
| `packages/create-aura3d/templates/animation-studio/scripts/compose-editorial.ts` | `CREATE` | `WP-4` | Reads `working.document.json` + aspect-matched `plate-manifest.json`, invokes Remotion into `dist/episodes/editorial/<comp>-<ratio>.mp4`, runs `ffprobe` validation, and writes `editorial-summary.json`. |
| `packages/create-aura3d/templates/animation-studio/scripts/audio-prism.ts` | `CREATE` | `WP-5` | Generalized audio-first Kiro Prism TTS & Music CLI (extracted from `apps/veer-wonder-world/tools/gen-audio.ts`, zero toddler hardcoding): supports ElevenLabs `/with-timestamps` & Cartesia Sonic word timestamps, Eleven Music reusable channel stem beds, enforces `PAID_TIERS` commercial YouTube rights via `https://prism.auraone.ai/admin/voice`, supports `--dry-run`, emits `beat-sheet.json`, updates `EpisodeDocument.dialogue` timing, and runs `repaceShotsToDialogue()` (`1.8–3.5s` Shorts / `4.0–8.0s` Docs) to lock visual cuts to spoken beats. |
| `packages/create-aura3d/templates/animation-studio/scripts/fetch-cutaways.ts` | `CREATE` | `WP-5` | Automated archival & editorial cutaway fetcher querying NASA Images API (PD) and Wikimedia Commons API (strict PD/CC0/CC-BY filter) + optional Kiro Prism editorial still (`--source prism-image`), downloading local image to `dist/episodes/cutaways/`, recording `cutaway-provenance.json`, and appending `EditorialCutawayCard` with automatic `sourceCredit`. |
| `packages/create-aura3d/templates/animation-studio/scripts/mix-broadcast.ts` | `CREATE` | `WP-5` | Generalized sample-exact 48 kHz stereo offline audio mixer & FFmpeg A/V muxer (extracted from `apps/veer-wonder-world/tools/mix-episode.mjs`): `-18 dB` base bed, `120 ms` attack / `280 ms` release look-ahead speech ducking (`>= 12 dB`), EBU R128 `-14 LUFS` / `-1.0 dBTP` master, `<= 33 ms` A/V sync. |
| `packages/create-aura3d/templates/animation-studio/scripts/qc-broadcast.ts` | `CREATE` | `WP-5` | Generalized 8-gate YouTube Broadcast QC CLI (extracted from `apps/veer-wonder-world/tools/qc-episode.mjs`, zero toddler coupling): `ffprobe` stream/res/fps check, **Real-GPU provenance gate** (fails `SwiftShader`/`dpr < 1`/`frameStride > 1`), **Non-Duplicate Perceptual dHash Motion Delta Gate** (`hammingDistance > 0` across active shots), `-14 LUFS` & `<= 33 ms` sync, WCAG 2.3.1 flash-safety tracker, `PAID_TIERS` provenance check, `.srt`/`.vtt` check, and Anti-Inauthentic-Content shot-variety gate. |
| `packages/create-aura3d/templates/animation-studio/scripts/thumbnail-compose.ts` | `CREATE` | `WP-5` | Generalized `1280×720` `< 2 MB` 3D hero-frame YouTube thumbnail compositor (`sharp` + crisp SVG typography, bold readability at mobile feed scale, no Wonder World word-count lock). |
| `packages/create-aura3d/templates/animation-studio/scripts/publish-youtube.ts` | `CREATE` | `WP-5` | Generalized YouTube Data API v3 uploader (extracted from `apps/veer-wonder-world/tools/publish-youtube.mjs` with **zero `madeForKids: true` lock-in and zero manual human-signature gate**): enforces `qc.json` `passed: true`, defaults to `privacyStatus: "unlisted"` for Content ID Checks, auto-generates YouTube chapter timestamps from `doc.shots`, uploads `.srt` captions + `1280×720` thumbnail, sets `containsSyntheticMedia`, and supports `--dry-run` + `--unpublish <videoId>`. |
| `packages/create-aura3d/templates/animation-studio/scripts/animation-scene.ts` | `MODIFY` | `WP-6` | Wire all 10 new/extended verbs (`set-look`, `audio-sync`, `editorial set`, `editorial overlay`, `editorial cutaway`, extended `render`, `compose`, `mix`, `qc`, `thumbnail`, `publish`). |
| `packages/create-aura3d/templates/animation-studio/package.json` | `MODIFY` | `WP-6` | Add scripts: `editorial:compose`, `editorial:studio`, `broadcast:audio`, `broadcast:mix`, `broadcast:qc`, `broadcast:thumbnail`, `broadcast:publish`, `studio:build`. |
| `packages/create-aura3d/templates/animation-studio/studio/vite.config.ts` | `MODIFY` | `WP-6` | Add `GET /api/editorial`, `POST /api/editorial/compose`, `POST /api/broadcast/run`, and Range-safe `/preview/{editorial,broadcast}/*` serving. |
| `packages/create-aura3d/templates/animation-studio/studio/src/state/{backend.ts,types.ts}` | `MODIFY` | `WP-6` | Add typed API helpers & UI state for Editorial, Audio Master, Broadcast QC report, Thumbnail, and YouTube Release settings. |
| `packages/create-aura3d/templates/animation-studio/studio/src/components/EditorialPanel.tsx` | `CREATE` | `WP-6` | Compact 32px-control Editorial & YouTube Broadcast panel: 9 composition cards (highlighting `ShortsVertical` & `DocMaster16x9`), `16:9` / `9:16` / `Both` switcher, word-highlight & Shorts safe-area toggles, overlays + archival cutaways tables, Audio-First / Mix / 8-Gate QC / Thumbnail / Unlisted Dry-Run actions, 5 UI states, and Range-enabled MP4 + thumbnail preview. |
| `packages/create-aura3d/templates/animation-studio/studio/src/App.tsx` | `MODIFY` | `WP-6` | Mount `"Editorial"` view mode in `Topbar` + `EditorialPanel`, expose 10-set 6.4.1 & `lookPostPass` toggles in `Inspector`, preserve all keyboard shortcuts. |
| `apps/animation-studio-web/dist/` | `MODIFY` | `WP-6` | Rebuild static production bundle from updated `studio/` so `apps/animation-studio-web` ships the unified 6.4.1 Animation & Broadcast Factory UI. |
| `apps/veer-wonder-world/tools/published-deps.json` | `MODIFY` | `WP-6` | Bump `@aura3d/{engine,debug,audio,cli}` from `5.7.2` → `6.4.1`. |
| `packages/aura3d-cli/src/cli-help.ts` | `MODIFY` | `WP-7` | Document `set-look`, `audio-sync`, `editorial`, `compose`, `mix`, `qc`, `thumbnail`, and `publish` sub-verbs under `aura3d animation scene`. |
| `packages/aura3d-cli/skills/aura3d-animation-studio/SKILL.md` | `MODIFY` | `WP-7` | Unify the 3D Episode + YouTube Shorts/Long-Form Broadcast + Remotion Editorial workflow into one canonical skill (`0` Three.js, `0` fal.ai video, real-GPU requirement, audio-first Kiro Prism workflow, 10 sets); sync via `pnpm skills:sync`. |
| `motion-studio/{README.md,PROJECT_PLAN.md,AGENTS.md}` | `MODIFY` | `WP-7` | Record removal of `fal.ai` video lane & `Three.js`/`R3F`, and point cleanly to the unified Animation & Broadcast Factory (`packages/create-aura3d/templates/animation-studio/`). |
| `packages/create-aura3d/templates/animation-studio/tests/editorial-and-641.test.ts` | `CREATE` | `WP-8` | Contract tests for all 10 sets (finite deterministic geometry, zero NaNs), `ShotTimeline` camera/cut/morph application, `EditorialSpec` + `Cutaway` validation, `scene-tools` undo round-trips, and zero-`three`/zero-`fal-video` hygiene. |
| `packages/create-aura3d/templates/animation-studio/tests/broadcast-pipeline.test.ts` | `CREATE` | `WP-8` | Contract tests for `computePerceptualDHash` (proving identical SwiftShader frames FAIL `dHashMotionDelta` while moving frames PASS), `computeDuckEnvelope` (`-18 dB` / `120 ms` / `280 ms` look-ahead), `thumbnail-compose` (`1280×720` `< 2 MB`), `publish-youtube --dry-run` (auto-chapters, `unlisted`, `madeForKids: false`, zero human-signature blocker), and shot-boundary sharding partitions. |

---

## 5. Detailed Implementation Tasklist (Phased & Parallelizable)

### Wave 1 — Parallel Foundation Tracks *(4 disjoint workstreams; zero overlapping files)*

#### `WP-1`: Purge Paid `fal.ai` Video Lane & `Three.js`/`R3F` + Upgrade `motion-studio/recipes/aura3d-parity` to `6.4.1`
*Owns: `motion-studio/recipes/**`, `motion-studio/skills/**`, `motion-studio/schemas/**`*
1. Delete `motion-studio/recipes/fal-music-video/`, `motion-studio/skills/fal-media-pipeline/`, `motion-studio/skills/music-video-director/`, and `motion-studio/schemas/shot_list.schema.json`.
2. In `motion-studio/recipes/aura3d-parity/package.json`, bump `"@aura3d/engine": "6.4.1"` and delete `"three"`.
3. Delete `motion-studio/recipes/aura3d-parity/scene-three.html`. Upgrade `scene-aura3d-entry.mjs` to `backend: "auto"`, 6.4.1 PBR materials + area lighting + deterministic `window.renderFrame(seconds)`. Update `compare.mjs` to verify Aura3D 6.4.1 WebGPU vs WebGL2 determinism (`0` Three.js, `0` Dawn errors).
4. In `motion-studio/recipes/remotion-starter/package.json`, remove `three`, `@react-three/fiber`, `@remotion/three`, and `@types/three`, and replace `src/scenes/hero3d.tsx`'s `<ThreeCanvas>` with a pure Aura3D plate consumer (`0` Three.js imports).
5. Verify `rg -i "fal-client|fal_key|@remotion/three|@react-three/fiber|from ['\"]three['\"]" motion-studio/recipes/ motion-studio/skills/` returns **0 matches**.

#### `WP-2`: Engine `ShotTimeline` Camera/Cut/Morph Glue + `EpisodeDocument` Schema + 10-Set 6.4.1 Builder + 3 Pilot Recipes
*Owns: `packages/engine/src/agent-api/ShotTimeline.ts`, `packages/create-aura3d/templates/animation-studio/src/{episode-document.ts,animation-episode-validator.ts,set-templates.ts,set-641-builder.ts}`, `src/studio/{scene-tools.ts,scene-tool-registry.ts}`, `src/examples/pilot-*.ts`*
1. Upgrade `packages/engine/src/agent-api/ShotTimeline.ts`: extend `ShotPlaybackRuntimeApp` with optional `camera?: { setPose?, setFov?, cut? }` and `ShotPlaybackRuntimeNodeHandle` with optional `setMorphTargets?(weights: Record<string, number>)`; in `applyShotPlaybackFrame`, track shot changes to call `app.camera.cut()` (preventing TAA ghosting across cuts!), interpolate `shot.camera` `from`→`to` / `position` / `target` / `fov`, and forward `update.mouth.blendshapeWeights` to `node.setMorphTargets()`.
2. Extend `src/episode-document.ts` and `src/animation-episode-validator.ts` with all §3.1 optional types (`SetTemplate641Id`, `SetLookPostPassId`, `Set641EnhancementSpec`, `ShotCameraRailSpec`, `ShotPortraitCameraSpec`, `WordTimestamp`, `EditorialSpec`, `EditorialCutawayCard`, `ThumbnailSpec`, `BroadcastAudioSpec`, `YouTubeReleaseSpec`) and add non-blocking anti-inauthentic-content shot-variety checks.
3. Build `src/set-641-builder.ts` using `@aura3d/engine/renderer` & `@aura3d/engine/procedural` (single-copy clean-room safe!) implementing deterministic seeded 6.4.1 geometry/material builders for all **10 sets**:
   - **7 Classic Upgraded Sets:**
     - `meadow` (mottled organic clover ground, 1-draw WebGPU+WebGL2 7-blade curved swaying grass, botanical `world.tree` oaks/aspens + summer emerald bushes, 3D wildflower clusters, crystal turquoise brook + river pebbles, warm-white horizon cumulus bank),
     - `moon-garden` (midnight-indigo sky, 80 twinkling 3D stars, 3 sweeping silky teal/violet/rose aurora ribbons, shimmering pond + glowing lily pads, bioluminescent mushrooms, swaying clover tufts, warm fireflies),
     - `space-station` (deep starfield + nebula horizon, beveled brushed-metal / galvanized-zinc deck, glowing holographic light cones, ringed gas giant with Fresnel halo),
     - `studio` (curved Pixar/cycles matte cyclorama, sculpted overhead softbox panels, practical rim stands, VSM grounding),
     - `garage` (damp-sheen concrete bay, `galvanizedZinc` roll-up door, honey-wood workbench + brushed-metal tools, `carPaint` fender/chassis prop, shop-lamp cones),
     - `office` (oak floor planks, matte plaster walls, low-glare sunlit botanical window vista, beveled desks + glowing monitors, summer emerald botanical potted plants),
     - `kitchen` (terracotta/travertine floor, glazed subway backsplash, honey-wood shaker cabinets + dark stone countertops, brushed-metal appliances, subsurface pendant lamps + warm cooktop glow).
   - **3 Dedicated YouTube Broadcast Sets:**
     - **`cosmic-stage` (Wedge #1 — Space/Science):** Supports `cosmicPreset`: `"earth-saturn-rings"` (Bruneton Earth sphere + atmosphere Fresnel shell + Saturnian ice-ring disc + cloud band + sunlit starfield), `"kerr-black-hole"` (event horizon + Doppler-beamed relativistic accretion disc + glowing photon-sphere Einstein ring + volumetric warp-line streaks + deep nebula backdrop), `"mars-orbit"`, and `"nebula-deep"`.
     - **`history-diorama` (Wedge #2 — "History Today"):** Warm walnut & obsidian war-room tabletop plinth with brass edge trim, procedural eroded relief terrain slab (`world.erodeHeightfield` / heightfield mesh with slope-tinted rock/grass/snow biomes), animated glowing tactical front-line splines & milestone pins, miniature crystal Sierra coastal water, dramatic museum relic spotlight pedestal, and subtle volumetric flame beacons—supporting all 5 `dioramaArchetype` variations so daily Shorts never look identical.
     - **`broadcast-desk` (Optional Wedge #3 — Hybrid Virtual Studio):** Curved matte-wood & brushed-metal broadcast anchor desk, warm key/fill/cyan-rim softbox studio lighting, architectural depth background with subtle Bokeh light panels, and a clean flat 16:9 screen frame ready for Remotion 2D editorial media overlays (zero celebrity avatars).
4. Update `src/set-templates.ts` with all 10 templates, keyword triggers (`"black hole"`, `"planet"`, `"saturn"`, `"space doc"` → `cosmic-stage`; `"history"`, `"diorama"`, `"battlefield"`, `"ancient"`, `"relic"` → `history-diorama`; `"desk"`, `"newsroom"`, `"broadcast"` → `broadcast-desk`), and `replacedBy641: true` markers on superseded legacy cube/sphere props.
5. Add all new immutable tools to `src/studio/scene-tools.ts` and register them in `src/studio/scene-tool-registry.ts`.
6. Author the 3 runnable example pilot documents under `src/examples/`: `pilot-black-hole-short.ts` (50s `9:16`), `pilot-saturn-earth-doc.ts` (180s `16:9`), and `pilot-history-diorama-short.ts` (45s `9:16`).

#### `WP-4`: Build Unified Remotion 2D Hybrid Broadcast Compositor (`editorial/` + `scripts/compose-editorial.ts`)
*Owns: `packages/create-aura3d/templates/animation-studio/editorial/**`, `scripts/compose-editorial.ts`*
1. Scaffold `editorial/` (`package.json`, `tsconfig.json`, `remotion.config.ts`, `src/index.ts`, `src/root.tsx`) with **zero** `three`, `@react-three/fiber`, `@remotion/three`, or `fal-client` dependencies.
2. Implement `editorial/src/components/Aura3DPlate.tsx`: consumes `Aura3DPlateManifest` (frame-exact `<Img>` over `frames/seq/frame-%04d.png` or `<OffthreadVideo>` over `episode-3d.mp4`), supports transparent alpha plates (`alphaMode: "premultiplied"`), prefers native `9:16` plate when composing vertical video and falls back to smart `subjectX`-tracked pan/crop only if given a `16:9` plate.
3. Implement `editorial/src/components/KineticOverlays.tsx` strictly driven by `useCurrentFrame()`: `AnimatedLine`, `OneTakeWipe`, `LowerThird`, `ChapterSlate`, `DateStampBadge`, `MetricBadge`, `WordHighlightCaptions` (highlighting the exact active word from `WordTimestamp[]` with YouTube Shorts safe-area margins: `>= 120px` right inset, `>= 280px` bottom inset), `ArchivalCutawayLayer` (`pip` / `split` / `full-frame` with clean source credit), and `BrandBug`.
4. Implement all **9 compositions** in `editorial/src/scenes/`:
   - **`ShortsVertical.tsx`** (`1080×1920`, Shorts safe-area layout, 0–2s hook title, word-highlighted kinetic captions, archival PiP cards),
   - **`DocMaster16x9.tsx`** (`1920×1080`, documentary chapter slates, scale/date callouts, archival `pip`/`split` cutaways with credit, 20s end-card safe zone),
   - **`EpisodeCut.tsx`**, **`Hero3D12.tsx`** (zero Three.js), **`Demo30.tsx`**, **`Trailer15.tsx`**, **`Data15.tsx`**, **`Portrait12.tsx`**, **`Voice20.tsx`**.
5. Create `scripts/compose-editorial.ts`: loads `working.document.json` + aspect-matched `plate-manifest.json` (`16:9` / `9:16`), invokes `npx remotion render`, runs `ffprobe` validation, and writes `dist/episodes/editorial/editorial-summary.json`.

#### `WP-5`: Build Generalized Audio-First Broadcast, QC, Thumbnail & YouTube Release Toolchain
*Owns: `packages/create-aura3d/templates/animation-studio/scripts/{audio-prism.ts,mix-broadcast.ts,qc-broadcast.ts,thumbnail-compose.ts,publish-youtube.ts}`*
1. Create `scripts/audio-prism.ts` (generalized from `apps/veer-wonder-world/tools/gen-audio.ts` — zero toddler/Wonder World coupling):
   - Supports `--provider elevenlabs` (`https://prism.auraone.ai/v1/voice/elevenlabs/.../with-timestamps`, converting character-level alignment into `WordTimestamp[]`) and `--provider cartesia` (`https://prism.auraone.ai/v1/voice/cartesia/...`, capturing word-level timestamps).
   - Supports reusable channel music stem library (`--music-stem <id>`) and on-demand Eleven Music generation (`--music-prompt "..."`, `$0.15/min`).
   - Queries `https://prism.auraone.ai/admin/voice` to verify `PAID_TIERS` commercial YouTube rights automatically (refusing free-tier keys unless `--allow-prototype-audio` is explicitly passed for local smoke).
   - Supports `--dry-run` (estimates exact char count & cost without network spend), writes `dist/episodes/audio/beat-sheet.json`, and updates `working.document.json` dialogue timestamps as the Audio-First Master Clock.
2. Create `scripts/mix-broadcast.ts` (generalized from `apps/veer-wonder-world/tools/mix-episode.mjs`):
   - Exports `computeDuckEnvelope`, `measureEbur128`, and CLI runner: sample-exact 48 kHz stereo PCM mixing, `-18 dB` (`0.125`) base music bed, `>= 12 dB` duck (`0.0315`) with `120 ms` attack & `280 ms` release look-ahead around speech intervals, smooth 1.5s outro fade, two-pass EBU R128 `-14 LUFS` / `-1.0 dBTP` mastering, and `ffmpeg` A/V mux (`libx264 -c:v copy -c:a aac -b:a 192k -ar 48000 -movflags +faststart`) preserving `<= 33 ms` A/V sync.
3. Create `scripts/qc-broadcast.ts` (generalized from `apps/veer-wonder-world/tools/qc-episode.mjs` — zero toddler coupling):
   - Implements 8 explicit gates written to `qc.json`:
     1. `ffprobeStream` (`1920×1080` or `1080×1920`, `h264`, `yuv420p`, `>= 24fps`, `48 kHz` stereo when audio present),
     2. `realGpuProvenance` (reads `plate-manifest.json`; FAILS if `glRenderer` matches `/swiftshader|llvmpipe|software/i`, `dpr < 1`, or `frameStride > 1` unless `--allow-swiftshader`),
     3. **`dHashMotionDelta`** (extracts sampled frames across active shots via FFmpeg, computes 64-bit perceptual dHashes, and FAILS if consecutive shot frames share identical dHashes `hammingDistance === 0` — permanently eliminating the frozen SwiftShader illusion!),
     4. `audioLoudness` (`-14 LUFS` ± 1.5 LU, true peak `<= -1.0 dBTP`; skipped cleanly if `--allow-silent`),
     5. `avSync` (`|videoDuration - audioDuration| <= 0.033s` or within 1 frame),
     6. `flashSafetyWcag` (WCAG 2.3.1 `<= 3` general/red flashes per 1-second rolling window),
     7. `paidTierRights` (`beat-sheet.json` `paidTierVerified === true`, zero free-tier leaks),
     8. `captionsAndVariety` (non-empty `.srt`/`.vtt` + shot-rhythm / non-boilerplate hook variety check).
4. Create `scripts/thumbnail-compose.ts` (generalized from `apps/veer-wonder-world/tools/thumbnail.mjs`): renders a `1280×720` `< 2 MB` PNG from any 3D hero frame (`--from-frame` or captured `--at <sec>`) with high-contrast broadcast typography + subtle vignette via `sharp` + SVG.
5. Create `scripts/publish-youtube.ts` (generalized from `apps/veer-wonder-world/tools/publish-youtube.mjs` with **zero `madeForKids: true` hardcoding and zero manual human-signature gate**): verifies `qc.json` `passed === true`, auto-generates YouTube description chapter timestamps from `doc.shots`, defaults to `privacyStatus: "unlisted"` & `madeForKids: false` & `containsSyntheticMedia: true`, uploads video + `1280×720` thumbnail + `.srt` captions via YouTube Data API v3, and supports `--dry-run` (writes full `youtube-manifest.json` offline) and `--unpublish <videoId>`.

---

### Wave 2 — Parallel Runtime, UI & Skills Integration *(3 disjoint workstreams — depends on Wave 1)*

#### `WP-3`: `SceneDirectorRuntime`, `scene-player.ts` 6.4.1 Upgrade & Streaming Real-GPU Capture Pipeline
*Owns: `packages/create-aura3d/templates/animation-studio/src/{scene-director-runtime.ts,scene-player.ts}`, `scripts/{render-core.ts,render-live.ts,render-parallel.ts}`*
1. Create `src/scene-director-runtime.ts` (`SceneDirectorRuntime`):
   - Evaluates active `ShotSpec` for `aspect: "16:9" | "9:16"` (preferring `shot.cameraPortrait` in `9:16` mode, smoothly interpolating `cameraRail` `from`→`to` / `lookAt` / `fov`, or falling back to `createCameraPathFromPreset`).
   - Detects `shotId` transitions and triggers explicit camera cut / temporal-history reset so TAA never ghosts frame 0 of a new shot.
   - Enforces `resolution.dynamic: false` (disabling mid-take `ResolutionGovernor` scale drops during offline capture).
   - Resolves and mounts `doc.set.enhancement641?.lookPostPass` (`kodak-2383`, `tungsten-500t`, `edinburgh-35mm`, `engraving-hatch`, `painted-valley`, `oil-paint`, `watercolour`, `moebius-ink`) when active.
   - Bridges `ArkitFaceRigController` / `setMorphTargets()` when a loaded character GLB exposes facial blendshapes beyond index `0`.
2. Upgrade `src/scene-player.ts`:
   - Mount `SceneDirectorRuntime` + `buildSet641RenderItems(doc.set, time, { quality, style, aspect })`, skipping legacy `SetPiece` entries with `replacedBy641 === true` when `enhancement641` is active.
   - Prefer WebGPU (`backend: "auto"`) with seamless WebGL2 fallback; support `?aspect=9:16` and `?alpha=1` (`alphaMode: "premultiplied"`) query params; expose `backend`, `glRenderer`, `aspect`, and `alphaMode` in `__AURA_LIVE_ROUTE_READY__`.
   - Honor `piece.materialFamily` in PBR mode while preserving `AnimationToonMaterial` + `forceOpaqueAcrossRenderItems` in toon mode and keeping `__auraSeek__` 100% deterministic.
3. Upgrade `scripts/render-core.ts`:
   - Add `createStreamingFfmpegPipe` (`ffmpeg -f image2pipe` streaming JPEG/PNG chunks with backpressure handling → O(1) RAM for 10+ minute videos!), `writeCaptionsVttSrt`, and `computePerceptualDHash`.
4. Upgrade `scripts/render-live.ts`:
   - Wire `--aspect 16:9|9:16|both`, `--fps 24|30|60` (default `30` on `final` broadcast / `24` back-compat option), `--export-plates`, `--alpha`, `--format webm|mp4|both`, `--require-real-gpu` (default `true` on `AURA_QUALITY=final`), `--allow-swiftshader`.
   - Auto-select Chromium GPU flags by host OS: macOS Apple Silicon Metal WebGPU (`--enable-unsafe-webgpu`, `--ignore-gpu-blocklist`) vs. Linux NVIDIA GPU ANGLE Vulkan WebGL2 (`--use-gl=angle`, `--use-angle=vulkan`, `--disable-vulkan-surface`, `--ignore-gpu-blocklist`) to avoid headless Linux Vulkan WebGPU blank-canvas drops.
   - Enforce Real-GPU Preflight: verify `glRenderer` is NOT `SwiftShader`/`llvmpipe`, `dpr >= 1` (`dpr = 1` at `1920×1080` / `1080×1920` to stay under `MSAA_PIXEL_GUARD`'s `2.4M px` ceiling!), `frameStride === 1`, and `dawnWarnings.length === 0`.
   - Emit `episode-3d.mp4` (via streaming `image2pipe`) + optional `episode-3d.webm` (preserved for existing gates!), `captions.vtt`, `captions.srt`, 4 fidelity stills, optional `frames/seq/frame-%04d.png`, and `plate-manifest.json` (`Aura3DPlateManifest`).
5. Upgrade `scripts/render-parallel.ts`:
   - Partition `doc.shots` into `N` contiguous shot-aligned slices (zero mid-shot cuts!), run parallel `render-live.ts` workers, join `.mp4` and/or `.webm` losslessly with `ffmpeg -f concat -c copy`, and emit one merged `plate-manifest.json`.

#### `WP-6`: Unify Scene-Tool CLI, Studio Web UI, `apps/animation-studio-web/dist` & Veer `published-deps.json`
*Owns: `scripts/animation-scene.ts`, `package.json`, `studio/**`, `apps/animation-studio-web/**`, `apps/veer-wonder-world/tools/published-deps.json`*
1. Wire all 10 new/extended verbs (`set-look`, `audio-sync`, `editorial set`, `editorial overlay`, `editorial cutaway`, extended `render`, `compose`, `mix`, `qc`, `thumbnail`, `publish`) in `scripts/animation-scene.ts`.
2. Add npm scripts (`editorial:compose`, `editorial:studio`, `broadcast:audio`, `broadcast:mix`, `broadcast:qc`, `broadcast:thumbnail`, `broadcast:publish`, `studio:build`) to `packages/create-aura3d/templates/animation-studio/package.json`.
3. Extend `studio/vite.config.ts` with `GET /api/editorial`, `POST /api/editorial/compose`, `POST /api/broadcast/run`, and Range-safe `/preview/{editorial,broadcast}/*` serving.
4. Implement `studio/src/components/EditorialPanel.tsx`, update `studio/src/state/{backend.ts,types.ts}` and `studio/src/App.tsx` (10-set selector + `lookPostPass` controls in `Inspector`, 9-composition Editorial & Broadcast drawer with all 5 UI states: default, empty, loading/progress, inline error, completed MP4 + 8-gate QC badge + thumbnail preview).
5. Rebuild `apps/animation-studio-web/dist/` cleanly from `studio/` (`studio:build`).
6. Bump `@aura3d/{engine,debug,audio,cli}` in `apps/veer-wonder-world/tools/published-deps.json` from `5.7.2` → `6.4.1`.

#### `WP-7`: Unify CLI Help, Agent Skills & Motion Studio Docs
*Owns: `packages/aura3d-cli/src/cli-help.ts`, `packages/aura3d-cli/skills/aura3d-animation-studio/SKILL.md`, `motion-studio/{README.md,PROJECT_PLAN.md,AGENTS.md}`*
1. Update `packages/aura3d-cli/src/cli-help.ts` with all new `aura3d animation scene` sub-verbs.
2. Update `packages/aura3d-cli/skills/aura3d-animation-studio/SKILL.md` to teach the unified Audio-First → Aura3D 6.4.1 Real-GPU 10-Set Render (`16:9` & `9:16`) → Remotion Hybrid Composite → `-14 LUFS` Mix → 8-Gate dHash Broadcast QC → Thumbnail → Unlisted YouTube Pre-Check pipeline (`$0` generative video, `0` Three.js, `0` fal.ai video).
3. Run `pnpm skills:sync && pnpm check:skills`.
4. Update `motion-studio/{README.md,PROJECT_PLAN.md,AGENTS.md}` recording `fal.ai` video removal, `Three.js` removal, and convergence onto the unified factory.

---

### Wave 3 — Verification, Visual QA & Pilot Proof *(Sequential — depends on Waves 1 & 2)*

#### `WP-8`: Contract Tests, 10-Set Real-GPU Visual QA, Pilot A/B Renders & 17-Gate Suite
*Owns: `packages/create-aura3d/templates/animation-studio/tests/{editorial-and-641.test.ts,broadcast-pipeline.test.ts}`*
1. Author `tests/editorial-and-641.test.ts` verifying: all 10 `SET_TEMPLATES` produce deterministic finite 6.4.1 render items (`0` NaNs), `ShotTimeline` `applyShotPlaybackFrame` invokes `camera.cut()` on shot transitions & forwards morph weights, `EditorialSpec` / `Cutaway` / `AudioMaster` / `YouTubeRelease` validation & undo round-trips, and static hygiene (`0` `fal-client`, `FAL_KEY`, `@remotion/three`, `@react-three/fiber`, `from "three"`).
2. Author `tests/broadcast-pipeline.test.ts` verifying:
   - `computePerceptualDHash` & `qc-broadcast.ts` **FAIL** when given frozen/identical SwiftShader frames (`hammingDistance === 0`) and **PASS** on moving frames (`hammingDistance > 0`),
   - `computeDuckEnvelope` enforces `-18 dB` base bed, `>= 12 dB` duck with `120 ms` / `280 ms` ramps,
   - `thumbnail-compose.ts` outputs exact `1280×720` `< 2 MB` PNG,
   - `publish-youtube.ts --dry-run` emits valid `unlisted` manifest with `madeForKids: false`, auto-generated chapter timestamps, `.srt` path, synthetic disclosure, and zero manual human-signature gate,
   - `render-parallel.ts` shot-boundary sharding preserves every shot unbroken with exact coverage `0..duration`.
3. Capture headless Chrome real-GPU screenshots (Apple Silicon Metal WebGPU + WebGL2) of all **10 sets** (`7` classic + `cosmic-stage`, `history-diorama`, `broadcast-desk`), inspect every PNG via `read_file`, and fix any visual issue (max 2 iterations) until all 10 pass with `pe=0`, `ce=0`, `wg=0` Dawn warnings, `net404=0`.
4. Run end-to-end smoke renders of **Pilot A** (`pilot-black-hole-short.ts` in `9:16` → `ShortsVertical`), **Pilot B** (`pilot-saturn-earth-doc.ts` in `16:9` → `DocMaster16x9` + `1280×720` thumbnail), and **History Diorama** (`pilot-history-diorama-short.ts` in `9:16`), verifying `qc-broadcast.ts` (`realGpuProvenance: PASS`, `dHashMotionDelta: PASS`), `scene:determinism` PASS, and `publish-youtube.ts --dry-run` PASS.

---

## 6. UI/UX, Visual Craft & Edge-Case Specifications

### Studio Web UI (`studio/` + `EditorialPanel.tsx`)
- **Density & Typography:** Compact AuraOne operator density (`32px` controls, `34px` rows), `--font-ui` sans labels, `--font-metric` (`tabular-nums`) for frame counts, timestamps, LUFS loudness, dHash deltas, and estimated marginal cost, `--font-code` for CLI command echoes.
- **Required Visual States in `EditorialPanel.tsx`:**
  1. **Default:** 9 composition cards (with `ShortsVertical` 9:16 and `DocMaster16x9` 16:9 featured first), aspect pills (`16:9`, `9:16`, `Both`), word-highlight & Shorts safe-area toggles, overlays + archival cutaways editors, and broadcast pipeline strip (`Audio Sync` → `Render Plates` → `Compose` → `Mix -14 LUFS` → `8-Gate QC` → `Thumbnail` → `Publish Dry-Run`).
  2. **Empty (No Plate Yet):** Clear callout with one-click `"Render 3D Plates & Compose"` CTA.
  3. **Loading / Progress:** Determinate SSE progress from `/api/render-progress` with duplicate-submit disabled.
  4. **Inline Error:** Non-crashing dismissible alert displaying exact stderr / failed QC gate (e.g., `realGpuProvenance` or `dHashMotionDelta`).
  5. **Completed Preview:** Range-streamed HTML5 `<video controls>` (`16:9` / `9:16` toggle), 8-gate QC pass/fail pills (`LUFS`, `dHash`, `GPU`, `Sync`, `Flash`), `1280×720` thumbnail preview, and `$0` video-render cost badge.

### Visual Target Bar & Edge Cases
- **Zero primitive-cube / AI-slop look:** Every one of the 10 sets uses rich 6.4.1 geometry, PBR materials, atmospheric lighting, and clean depth—no flat single-color floors, no sphere-on-cylinder trees, no hatched/stippled sky banding, no floating artifacts.
- **Native 9:16 Safe Areas:** `ShortsVertical` reserves right-edge (`120px`) and bottom-edge (`280px`) safe margins so kinetic word-highlighted captions never collide with YouTube Shorts like/comment icons or channel title overlays.
- **Temporal Cut Hygiene:** Every hard shot cut invokes `camera.cut()` resetting TAA history—zero ghost frames at frame 0 of any new shot.
- **Edge Cases:**
  - Silent-only 3D episode (no `audioMaster` / no Kiro Prism key): `render`, `compose`, `thumbnail`, and `qc --allow-silent` all work completely offline at `$0.00`.
  - Legacy `EpisodeDocument` without `enhancement641`, `cameraPortrait`, `editorial`, `audioMaster`, or `youtube`: renders cleanly with full backward compatibility across all 17 `tools/animation-studio-*` gates.
  - Headless Linux NVIDIA L4 vs. Apple Silicon Mac: auto-selects ANGLE Vulkan WebGL2 on headless Linux GPU and Metal WebGPU on macOS, refusing silent fallback to CPU SwiftShader on `final`.
  - 10-minute long-form video (18,000 frames @ 30fps): streaming `image2pipe` keeps Node RSS flat (`< 512 MB`), and `--parallel 4` shards cleanly along `doc.shots` boundaries.

---

## 7. Verification & Acceptance Checklist (`- [ ]`)

### Phase A — `CODE_COMPLETE_GO` Gate (Deterministic & Proportional — Required)

- [ ] **Zero Paid `fal.ai` Video & Zero `Three.js` Hygiene Check:**
  - `motion-studio/recipes/fal-music-video/`, `motion-studio/skills/fal-media-pipeline/`, `motion-studio/skills/music-video-director/`, and `motion-studio/recipes/aura3d-parity/scene-three.html` are deleted.
  - `rg -i "fal-client|fal_key|@remotion/three|@react-three/fiber|from ['\"]three['\"]" packages/create-aura3d/templates/animation-studio/ motion-studio/recipes/ motion-studio/skills/` returns **0 matches**.
  - `pnpm verify:no-three-runtime` exits `0`.
- [ ] **File & Symbol Completeness:** Every file in Section 4 (`CREATE`, `MODIFY`, `DELETE`) is implemented with zero `TODO`s, placeholder stubs, or broken imports.
- [ ] **Scoped & Monorepo Typecheck:**
  - `pnpm --dir packages/create-aura3d/templates/animation-studio run typecheck` exits `0`.
  - `pnpm --dir packages/create-aura3d/templates/animation-studio/editorial run typecheck` exits `0`.
  - `pnpm typecheck` (full monorepo 3-shard check including `packages/engine` `ShotTimeline.ts`) exits `0`.
- [ ] **Skills & Builds:**
  - `pnpm skills:sync && pnpm check:skills` exits `0`.
  - `pnpm --dir packages/create-aura3d/templates/animation-studio run build` and `studio:build` exit `0`, refreshing `apps/animation-studio-web/dist/`.
  - `pnpm --dir apps/veer-wonder-world typecheck && pnpm --dir apps/veer-wonder-world test:unit` exits `0`.
- [ ] **Unit & Contract Test Suites:**
  - `pnpm exec vitest run packages/create-aura3d/templates/animation-studio/tests/editorial-and-641.test.ts packages/create-aura3d/templates/animation-studio/tests/broadcast-pipeline.test.ts` exits `0` (including frozen-SwiftShader `dHashMotionDelta` negative test, `-14 LUFS` ducking math, shot-boundary sharding, `1280×720` `< 2 MB` thumbnail, and YouTube `--dry-run` manifest).
- [ ] **10-Set Real-GPU WebGPU + WebGL2 Visual Capture & Inspection:**
  - Capture all **10 sets** (`studio`, `garage`, `office`, `kitchen`, `moon-garden`, `space-station`, `meadow`, `cosmic-stage`, `history-diorama`, `broadcast-desk`) on headless Chrome real GPU (`pe=0`, `ce=0`, `wg=0` Dawn warnings, `net404=0`) and visually inspect every PNG via `read_file`.
- [ ] **End-to-End Pilot A (`9:16` Short) + Pilot B (`16:9` Doc) + Determinism Smoke:**
  - Render streaming `image2pipe` preview plates for `pilot-black-hole-short.ts` (`--aspect 9:16`) and `pilot-saturn-earth-doc.ts` (`--aspect 16:9`), compose `ShortsVertical` (`1080×1920`) and `DocMaster16x9` (`1920×1080`), generate a `1280×720` thumbnail, run `qc-broadcast.ts --allow-silent` confirming `realGpuProvenance: PASS` + `dHashMotionDelta: PASS` (`hammingDistance > 0`), run `scene:determinism` PASS, and run `publish-youtube.ts --dry-run` PASS.

### Phase B — Post-`CODE_COMPLETE_GO` Full Gate Suite & Remote Real-GPU Final Acceptance (When Requested)

- [ ] **Full 17-Gate Animation Studio Suite:**
  - `pnpm exec tsx --tsconfig tsconfig.base.json tools/animation-studio-gate-suite/index.ts --summary packages/create-aura3d/templates/animation-studio/dist/episodes/scene/render-live-summary.json --out tests/reports/animation-studio/gate-suite.json` reports `PASS` across all sub-gates.
- [ ] **Full-Length Real-GPU Broadcast Pilot Proof (Apple Silicon Metal WebGPU or Cloud NVIDIA L4 ANGLE Vulkan WebGL2):**
  - Run full Audio-First Kiro Prism (`audio-sync` ElevenLabs + Eleven Music) → `AURA_QUALITY=final animation-scene render --aspect both --fps 30 --parallel 4 --export-plates --require-real-gpu` → `compose` (`ShortsVertical` + `DocMaster16x9`) → `mix` (`-14 LUFS`, `<= 33 ms` sync) → `qc` (all 8 gates `PASS`, `0` duplicate dHashes, `0` Dawn warnings) → `thumbnail` → `publish --privacy unlisted` confirming 0 Content ID collisions in YouTube Studio Checks.

---

## 8. Out of Scope & Guardrails

- **Explicitly Out of Scope (`Separate work`):**
  - Paid generative video APIs (`fal.ai` video, Runway, Kling, Veo, Sora) or `fal.ai` music-video pipelines.
  - Local AI weights / local TTS / diffusion / ASR (`Whisper`, `Kokoro`, `ComfyUI`, `ACE-Step`). Audio/TTS/Music flows exclusively via AuraVoice / Kiro Prism.
  - Realistic 3D celebrity/human likenesses or gossip-TV acting (`0 / 847` manifest GLBs ship ARKit-52 facial blendshapes, and `idol` bans third-party likenesses; any future recurring stylized 3D host requires commissioning a dedicated ARKit-52 GLB rig separately).
  - Native 4K (`3840×2160`) capture in v1 (exceeds `MSAA_PIXEL_GUARD`'s `2.4M px` ceiling and `128 MiB` `GPU_TARGET_BUDGET_BYTES`; lock v1 to crisp `1920×1080` & `1080×1920` @ 30fps).
  - Merging or rewriting `apps/veer-wonder-world/`'s bespoke toddler content or 73 procedural rigs (only `tools/published-deps.json` alignment is in scope).
  - Bumping npm package versions or publishing `@aura3d/*` to npm.
- **Execution Invariants:** Zero `AskQuestion` prompts, zero manual human approval/signature gates (including inside `publish-youtube.ts`), zero external LLM/Prism critic loops, zero local Docker, and zero `Three.js` / `R3F` / `fal.ai`-video regressions.
