# ExplainerMotion — Style Packs, Text-Safety QC, Procedural Foley, Explainer Overlay Kit & 3D-Native Explainer Primitives for the Aura3D Animation Studio — AI-Agent Handoff PRD

> **Execution Policy:** Authorized for immediate autonomous product code implementation (`CODE_COMPLETE_GO`).
> **Blueprint Discipline:** Treat this PRD as a read-only engineering blueprint during execution—do not commit status-table churn or add new checkboxes/work packages mid-run (frozen denominator).

**Source audit:** `doorlessai/explainer-video` @ `54a75ec` (MIT, © 2026 Crazy Mei), cloned to `/tmp/explainer-src/repo` — ~7.9k lines of core (`core/runtime/*.js`, `core/render/*.mjs`, `core/audio/*.py`, `core/mcp/server.mjs`), 132 `styles/*/{style.json,STYLE.md,demo/}`, skill playbooks under `skills/explainer-video/references/`.
**Target:** `packages/create-aura3d/templates/animation-studio/` (Aura3D 6.4.2 Animation & YouTube Broadcast Factory), its Remotion `editorial/` layer, `@aura3d/cli` skill `aura3d-animation-studio`, and `@aura3d/mcp`.

---

## 1. Executive Summary & Autonomous Decisions

- **Objective:** Absorb every reusable *idea and tool* from `explainer-video` into the Aura3D Animation Studio as first-class, Aura3D-native features — a validated **Style Pack** system (24 original packs), a **Text-Safety Readcheck** QC gate spanning 3D labels *and* 2D overlays, a **$0 procedural Foley + score engine** with automatic event placement, an **Explainer Overlay Kit** (charts, maps, routes, stamps, sketch FX, terminals), caption presets and beat-synced transitions, a **Thumbnail Lab** (A/B/C × 5 hooks with 168 px legibility + evidence checks), **repo/URL → launch film** ingestion, and a **Director brain** (`storyboard` + retention `lint`). Then go beyond the source with things it structurally cannot do: **3D-native explainer primitives** (globe arcs on `world.planet`, `charts.dataBars3D` columns, clipping cutaways, exploded views, baked-physics chain reactions, `text3D` monument type, 3D-anchored label leaders), **localized episode variants**, and agent access via **MCP tools**.
- **End-to-end outcome:** `aura3d animation scene new --prompt "Why Vancouver builds up" --full && pnpm scene style apply editorial-relief-map && pnpm scene storyboard --script narration.txt && pnpm scene audio-sync … && pnpm scene readcheck && pnpm scene render … && pnpm scene compose … && pnpm scene mix && pnpm scene qc && pnpm scene thumbnail lab …` produces a styled, Foley-scored, text-safe, dual-aspect explainer at `$0` generative-video cost, with every step undoable through the existing 50-step `EpisodeDocument` history.

### What we take vs. what we leave (binding)

| Source asset (`explainer-video`) | Decision | Aura3D landing spot |
| :--- | :--- | :--- |
| `styles/*/style.json` + `STYLE.md` schema (palette, BGM, shot table, type rules, dual-aspect safe zones) | **Adopt the schema idea; author 24 original packs** | `style-packs/*.json` + `scripts/style-pack.ts` (`WP-1`) |
| `core/render/readcheck.mjs` (text out-of-frame + pairwise IoU > 0.32 + blank/frozen frame) | **Port & extend** to 3D projected labels + Remotion DOM overlays | `scripts/readcheck.ts`, QC gate 9 `textSafety` (`WP-2`) |
| `core/audio/synth_audio.py` (14 SFX + 6 BGM beds, NumPy) + `mix_master.py` events track | **Port algorithms to pure TS** (no Python/NumPy dep), add auto-placement | `src/audio/foley-synth.ts`, `src/audio/score-beds.ts`, `scripts/foley.ts` (`WP-3`) |
| `core/runtime/primitives.js` + `sketch-fx.js` (charts, world map, route arcs, pins, iso prisms, flow edges, highlighter, stamp, window chrome, chalk/marker/halftone/red-yarn/polaroid/paper-cutout) | **Re-implement as Remotion components** (Canvas→SVG/React, frame-pure) | `editorial/src/components/explainer/*` (`WP-4`) |
| `core/runtime/cinema.js` + `cinema-fx.js` (styled captions, cut transitions, beat camera, impact flash) | **Re-implement** as caption presets, transitions, beat punch | `editorial/src/components/captions/*`, `transitions/*` (`WP-5`) |
| `skills/.../scripts/thumbnail.mjs` + `references/thumbnails.md` | **Re-implement** on our `sharp` thumbnail compositor | `scripts/thumbnail-lab.ts` (`WP-7`) |
| `core/repo-ingest.mjs` | **Re-implement** in TS with timeouts/size caps | `scripts/ingest-source.ts`, `scene new --from-repo` (`WP-8`) |
| `references/director-playbook.md`, `retention-hooks.md`, `dual-aspect-qa.md` | **Rewrite as Aura3D doctrine + executable lint** | `scripts/storyboard.ts`, `scripts/pacing-lint.ts`, skill references (`WP-9`, `WP-12`) |
| `core/mcp/server.mjs` (style list / spec / studio app) | **Re-implement** inside `@aura3d/mcp` | `packages/aura3d-mcp/src/tools.ts` (`WP-11`) |
| `core/scripts/i18n-packs.mjs` (8-language README packs) | **Upgrade to full episode localization** | `scripts/localize.ts` (`WP-10`) |
| `core/runtime/three-helpers.js`, `physical-world.js`, `shaders.js`, every `styles/*/demo/*.html` | **REJECT** — Three.js (Aura3D exclusivity) | Physical-world *lighting presets* re-expressed as Style Pack `set`/`lookPostPass` choices only |
| "Inspired by @Vox / @kurzgesagt / …" channel naming, channel subscriber counts | **REJECT** — trademark/likeness risk in a public SDK | Generic descriptive pack names; lint forbids `@handle` / "inspired by" strings |
| Demo imagery (EOX Sentinel, NASA Black Marble, Wikimedia photos) | **REJECT copying** | Existing `scripts/fetch-cutaways.ts` (PD/CC filter + provenance) |
| `tts_align.py` (edge-tts) + `openspeaker-tts.mjs` (sponsored) | **REJECT** | Narration stays on `scripts/audio-prism.ts` (Kiro Prism ElevenLabs/Cartesia) |
| `core/render/render-video.mjs` (Playwright screenshot loop) | **REJECT** — ours is strictly better (real-GPU streaming `image2pipe`, shot-sharded parallel) | — |

### Autonomous Decisions Resolved from Codebase

1. **Canonical home:** All new runtime/CLI code lives in `packages/create-aura3d/templates/animation-studio/` (scripts, `src/`, `editorial/`, `style-packs/`), dispatched through the existing verb switch in `scripts/animation-scene.ts` (which `aura3d animation scene <verb>` already forwards to via `packages/aura3d-cli/src/cli.ts:516`). **No new npm package.** Zero changes to `packages/aura3d-cli/src/cli.ts` are required for new verbs.
2. **Additive, backward-compatible schema:** Every `EpisodeDocument` addition is optional. Existing documents, all 17 `tools/animation-studio-*` gates, and `tests/broadcast-pipeline.test.ts` / `tests/editorial-and-641.test.ts` must stay green unchanged. `Aura3DPlateManifest.schema` stays `"aura3d.plate-manifest/1.1"` (one new optional field). `BroadcastQcReport.schema` bumps to `"aura3d.broadcast-qc/1.1"` because a gate key is added.
3. **QC becomes 9 gates, pacing stays advisory:** `textSafety` is a **blocking** gate 9 in `scripts/qc-broadcast.ts:BroadcastQcReport.gates`. Retention/pacing findings are reported under a new non-blocking `advisories` array — style taste never blocks a ship. All "8-gate" copy in the skill/docs is updated to "9-gate".
4. **Pure-TS audio synthesis (no Python):** The source requires NumPy/SciPy; the template is a Node/tsx project. Port all 14 SFX and 6 beds to deterministic `Float32Array` generators (seeded `mulberry32`, 48 kHz stereo), reusing `encodeWavFloat32Stereo` from `scripts/mix-broadcast.ts:306`. Add 2 original beds (`cosmic_drift`, `archive_strings`) for our `cosmic-stage` / `history-diorama` wedges → **8 beds, 16 SFX** (add `impact_thud`, `swell_reverse`).
5. **Procedural bed is a first-class rights-clean source:** Extend `MusicProvenance.source` to `"stem-library" | "eleven-music" | "procedural"`. `procedural` is `paidTierVerified: true` by construction (self-generated, no third-party rights). Prism Eleven Music remains the default for broadcast; `procedural` is the `$0` fallback and the previs default.
6. **Readcheck is exact, not heuristic:** 2D overlay boxes are measured from the real Remotion DOM (a `ReadcheckProbe` component logs `getBoundingClientRect()` for `[data-rc]` nodes; collected via `@remotion/renderer` `renderStill({ onBrowserLog })`). 3D label boxes come from the plate render (engine label projection, same data `packages/engine/src/agent-api/LabelTelemetry.ts:collectLabelTelemetry` consumes) written to `label-boxes.json`. A cheap **preflight** mode (`scene readcheck --preflight`) uses per-font advance tables for authoring-time feedback without a browser. Thresholds ported verbatim from source: edge pad `14 px`, alpha floors `0.45`/`0.55`, collision `> 0.32` of the smaller box; safe zones per aspect are **ours** (already in editorial `shortsSafeArea`): 16:9 `x 96–1824, y 72–988`; 9:16 `x 72–1008, y 140–1700` (+ right-rail exclusion `x > 948` for `y 1100–1700` when `shortsSafeArea`).
7. **Pin Remotion renderer deps:** Add `@remotion/bundler@4.0.543` and `@remotion/renderer@4.0.543` to `editorial/package.json` (matches existing `remotion@4.0.543` / `@remotion/cli@4.0.543` pins). No `@remotion/three`.
8. **Overlay kit is frame-pure SVG/React, not Canvas:** Every new overlay is a pure function of `useCurrentFrame()` + props (no `Math.random`, no `Date.now`, seeded RNG only), registers text via `data-rc` attributes, and respects `shortsSafeArea`. World geometry ships as **Natural Earth 1:110m land + country outlines (public domain)**, pre-simplified to ≤ 60 KB JSON at `editorial/src/data/world-110m.json` — *not* the source's hand-traced `WORLD_LANDMASSES`.
9. **3D-native primitives run in the existing Broadcast Stage Host:** `doc.explainer3d` beats force `renderHost: "aura-app"` resolution in `src/broadcast-stage-host.ts` and are built from public engine namespaces only (`world.planet`, `charts.dataBars3D`, `lines`, `clipping`, `labels`, `text3D`, `instances`, `physics`). Physics is **bake-then-sample**: simulate at fixed `1/120 s` once at mount for the beat window, store transforms, sample by `t` — keeping `seekTo(t)` determinism and shot-sharded `--parallel` renders correct. Missing physics backend → validation error carrying `PHYSICS_BACKEND_INSTALL_COMMAND`.
10. **Style Packs are original and lint-guarded:** 24 packs with descriptive names (e.g. `editorial-relief-map`, `noir-dossier`), no YouTube channel names, handles, subscriber counts, or "inspired by" text. `scripts/style-pack.ts validate` rejects `/@[A-Za-z0-9_]{3,}|inspired by|subscribers/i` in any string field.
11. **Prism for all LLM work, always optional:** `storyboard --llm`, `thumbnail lab --llm-hooks`, and `localize` route through Kiro Prism (`https://prism.auraone.ai`, same client conventions as `scripts/audio-prism.ts`). Every LLM path has a deterministic rule-based fallback and a `--dry-run` cost estimate. No local model weights.
12. **Attribution:** Algorithms ported from MIT source are credited in `packages/create-aura3d/templates/animation-studio/asset-licenses.md` under a new "Ported algorithms (MIT)" section with the upstream copyright line. No source files are vendored verbatim.
13. **Evidence-honest thumbnails:** A thumbnail hook containing a number must match a number present in `doc.dialogue` text or overlay `metricValue`; otherwise `thumbnail lab` flags it `unsupported-claim` and excludes it from the recommended set (ported from source's "no invented prices/outcomes" rule, made executable).

---

## 2. Current Codebase State & System Architecture

### Existing entry points (verified)

| Concern | Path : Symbol | Notes |
| :--- | :--- | :--- |
| Document model | `src/episode-document.ts:EpisodeDocument` (L550) | `set`, `shots`, `dialogue`, `editorial?: EditorialSpec`, `audioMaster?: BroadcastAudioSpec`, `youtube?` |
| Sets / looks | `src/episode-document.ts:SetTemplate641Id` (10 ids), `SetLookPostPassId` (9 incl. `none`), `Set641EnhancementSpec` (L156: `templateId`, `renderHost`, `cosmicPreset`, `dioramaArchetype`, `lookPostPass`, `dynamicInputs`, `seed`) | Style Packs set these |
| Editorial model | `src/episode-document.ts:EditorialOverlayCard` (L399; 7 kinds), `EditorialSpec` (L428; `transitionStyle: "onetake-carry" \| "cut" \| "cross-dissolve"`, `wordHighlightCaptions`, `shortsSafeArea`), `ThumbnailSpec` (L421) | Mirrored in `editorial/src/types.ts:OverlayCardKind` |
| Plate manifest | `src/episode-document.ts:Aura3DPlateManifest` (L471, schema `1.1`) | Add `labelBoxesPath?` |
| Verb dispatcher | `scripts/animation-scene.ts` switch (L519–1234): `new show block camera gesture dress clear-props set set-look audio-sync repace editorial cast scale shot prop dialogue retime undo validate render compose mix qc thumbnail publish help` | New verbs added here |
| Broadcast stage host | `src/broadcast-stage-host.ts` (`createAuraApp` host, `app.post.addPostPass`) | Mounts `explainer3d` beats |
| Audio master clock | `scripts/audio-prism.ts:BroadcastBeatSheet` (L190), `MusicProvenance` (L182), `runAudioPrism` (L1133), `repaceShotsToDialogue` (L666) | Extend provenance source |
| Mixer | `scripts/mix-broadcast.ts:mixBroadcastBuffers` (L237), `MixBroadcastBuffersOptions` (L68: `speechClips`, `bedStereo`, duck params), `encodeWavFloat32Stereo` (L306), `mixBroadcastAudio` (L556) | Add SFX bus |
| QC | `scripts/qc-broadcast.ts:BroadcastQcReport` (L124, 8 gates), `runBroadcastQc` (L806), `computePerceptualDHash` (L160), `evaluateShotVariety` (L474) | Add gate 9 + advisories |
| Thumbnail | `scripts/thumbnail-compose.ts:compositeBroadcastThumbnail` (L223), `buildThumbnailOverlaySvg` (L118), `extractFrameFromVideo` (L191), `THUMBNAIL_WIDTH/HEIGHT` 1280×720, `MAX_THUMBNAIL_BYTES` 2 MB | Lab wraps these |
| Remotion editorial | `editorial/src/root.tsx` (9 compositions), `editorial/src/components/KineticOverlays.tsx:OverlayDeck` (L1240, kind dispatch), `WordHighlightCaptions` (L763), `editorial/src/design-tokens.ts` (`COLORS`, `FONT_DISPLAY`, `FONT_MONO`, `progress`, `windowEnvelope`, `secToFrame`) | Overlay kit plugs into `OverlayDeck` |
| Compose | `scripts/compose-editorial.ts:buildCompositionProps` (L553), `runComposeEditorial` (L839); renders via `remotion render` CLI | Readcheck uses `@remotion/renderer` directly |
| Engine primitives | `packages/engine/src/agent-api/nodes/charts.ts:charts` (`dataBars3D`, themes, `visualQA`), `nodes/labels.ts:labels`, `nodes/lines.ts:lines` (`line, loop, segments, fat, conditional, distance`), `nodes/clipping.ts:clipping`, `nodes/text3d.ts`, `nodes/instances.ts`, `LabelTelemetry.ts:collectLabelTelemetry` (L73), `physics` namespace + `PHYSICS_BACKEND_INSTALL_COMMAND` | 3D explainer kit consumes these |
| MCP | `packages/aura3d-mcp/src/tools.ts`, `protocol.ts` | New tools |
| Skill | `packages/aura3d-cli/skills/aura3d-animation-studio/{SKILL.md,references/shot-looks.md}`; manifest `packages/aura3d-cli/skills/manifest.json` | Regenerate via `pnpm skills:sync` |
| Docs | `docs/animation-studio/{guide.md,quality-and-limitations.md,quickstart.md,README.md,studio-app.md}` | Add `explainer-motion.md` |
| Tests | `packages/create-aura3d/templates/animation-studio/tests/*.test.ts` (vitest, included by root `vitest.config` L63), `tests/unit/tools/animation-studio-gate-suite.test.ts`, `tests/unit/create-aura3d/animation-studio-template.test.ts` | New tests colocated |

### Target data flow

```text
Topic / script / repo URL
   │
   ├─ scene new [--from-repo owner/repo]  ──► ingest-source.ts ─► SourcePayload
   ├─ scene style apply <pack>            ──► style-pack.ts ─► set/look/editorial/audio defaults (+ stylePackId)
   ├─ scene storyboard --script f [--llm] ──► storyboard.ts ─► shots + overlays + explainer3d + soundEvents
   ├─ scene audio-sync (existing)         ──► beat-sheet.json (word clock) ─► repace
   ├─ scene foley auto                    ──► soundEvents (cuts/overlays/punches → SFX)
   ├─ scene lint                          ──► pacing advisories (RL001–RL012)
   ├─ scene readcheck --preflight         ──► font-table text boxes vs safe zones
   │
   ├─ scene render (existing) ── broadcast-stage-host mounts explainer3d beats ─► plates + label-boxes.json
   ├─ scene compose (existing) ── OverlayDeck: explainer kit + caption preset + transitions + beat punch
   ├─ scene readcheck                     ──► exact DOM boxes (renderStill probe) ∪ label-boxes.json
   ├─ scene mix (existing + SFX bus + procedural bed fallback)
   ├─ scene qc (9 gates + advisories)
   ├─ scene thumbnail lab                 ──► A/B/C × hooks, 168 px check, contact.html, evidence.json
   ├─ scene localize --lang es,ja         ──► per-locale documents → audio-sync → readcheck
   └─ scene publish (existing, Unlisted-first)
```

### Runtime constraints (binding)
- Aura3D exclusivity: zero `three`, `@react-three/*`, `@remotion/three` anywhere in the template or editorial.
- Determinism: every visual and audio generator is a pure function of `(t | frame, seed, spec)`.
- Remote-first heavy work: real-GPU `final` renders and Remotion compose run on the existing remote paths (`tools/remote-acr/run.sh`, Daytona macOS per repo memory); unit tests run locally (no browser).
- No local Docker, no local model weights; LLM/TTS via Kiro Prism only.

---

## 3. Data Model, API & Interface Contracts

### 3.1 `src/episode-document.ts` additions (all optional)

```ts
// ---- Style packs --------------------------------------------------------
export type StylePackCategory =
  | "product" | "shorts" | "science" | "documentary" | "history" | "data" | "engineering" | "storybook";

export type CaptionPresetId =
  | "word-highlight"      // existing behaviour (default)
  | "cinema-yellow" | "bold-box" | "karaoke-pop" | "editorial-serif" | "typewriter" | "outline-impact" | "lower-ticker";

export type TransitionStyleId =
  | "onetake-carry" | "cut" | "cross-dissolve"          // existing
  | "flash" | "whip-pan" | "paper-tear" | "ink-wipe" | "glitch" | "iris" | "push-slide";

export type ScoreBedId =
  | "editorial_pulse" | "minimal_pad" | "cyber_grid" | "docu_drone" | "bento_warm" | "finance_drive"
  | "cosmic_drift" | "archive_strings";

export type FoleySfxId =
  | "whoosh" | "pop" | "click" | "keystroke" | "marker" | "riser" | "sub_drop" | "chime"
  | "radar_ping" | "paper_flip" | "data_tick" | "glitch" | "shutter" | "stamp" | "impact_thud" | "swell_reverse";

export type FoleyTrigger =
  | "shot-cut" | "chapter" | "overlay:title" | "overlay:metric" | "overlay:counter" | "overlay:stamp"
  | "overlay:highlighter" | "overlay:map-route" | "overlay:map-pin" | "overlay:window-terminal"
  | "overlay:bar-chart" | "overlay:line-chart" | "overlay:strike" | "explainer3d:enter" | "punch";

export interface SoundEvent {
  readonly id: string;
  readonly t: number;             // seconds, episode clock
  readonly sfx: FoleySfxId;
  readonly gain?: number;          // linear 0..1, default per-sfx table
  readonly pan?: number;           // -1..1
  readonly seed?: number;
  readonly punch?: boolean;        // also drives editorial beat punch (WP-5)
  readonly source: "manual" | "auto" | "storyboard";
}

// ---- Explainer overlay data payloads -----------------------------------
export type ExplainerOverlayKind =
  | "line-chart" | "bar-chart" | "bar-race" | "donut" | "counter" | "compare-split"
  | "map-route" | "map-pin" | "flow" | "iso-stack" | "timeline"
  | "highlighter" | "stamp" | "strike" | "quote" | "receipt"
  | "window-terminal" | "sketch-circle" | "red-yarn" | "polaroid" | "halftone-panel";

export type OverlayDataPayload =
  | { readonly type: "series"; readonly labels: readonly string[]; readonly values: readonly number[]; readonly unit?: string; readonly highlightIndex?: number }
  | { readonly type: "multi-series"; readonly labels: readonly string[]; readonly series: readonly { readonly name: string; readonly values: readonly number[]; readonly color?: string }[] }
  | { readonly type: "segments"; readonly segments: readonly { readonly label: string; readonly value: number; readonly color?: string }[] }
  | { readonly type: "counter"; readonly from: number; readonly to: number; readonly prefix?: string; readonly suffix?: string; readonly decimals?: number }
  | { readonly type: "geo"; readonly points: readonly { readonly id: string; readonly label?: string; readonly lon: number; readonly lat: number }[]; readonly routes?: readonly { readonly from: string; readonly to: string }[]; readonly focus?: { readonly lon: number; readonly lat: number; readonly zoom: number } }
  | { readonly type: "graph"; readonly nodes: readonly { readonly id: string; readonly label: string }[]; readonly edges: readonly { readonly from: string; readonly to: string; readonly label?: string }[] }
  | { readonly type: "layers"; readonly layers: readonly { readonly label: string; readonly color?: string }[] }
  | { readonly type: "events"; readonly events: readonly { readonly at: string; readonly label: string }[] }
  | { readonly type: "lines"; readonly lines: readonly string[]; readonly prompt?: string }       // terminal, receipt, quote
  | { readonly type: "compare"; readonly left: { readonly label: string; readonly value?: string }; readonly right: { readonly label: string; readonly value?: string } }
  | { readonly type: "image"; readonly imagePath: string; readonly sourceCredit?: string };

// EditorialOverlayCard: widen kind + add payload
export interface EditorialOverlayCard {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly kind: "title" | "chapter" | "lower-third" | "date-stamp" | "callout" | "metric" | "end-card" | ExplainerOverlayKind;
  readonly headline: string;
  readonly subtext?: string;
  readonly metricValue?: string;
  readonly position?: "top-left" | "top-right" | "bottom-left" | "bottom-center" | "center";
  readonly data?: OverlayDataPayload;
  /** Normalized 0..1 frame-space box overriding `position` (both aspects re-flow via safe zone). */
  readonly box?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly portraitBox?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

// EditorialSpec: add
//   readonly transitionStyle?: TransitionStyleId;        (widened)
//   readonly captionPreset?: CaptionPresetId;
//   readonly beatPunch?: { readonly enabled: boolean; readonly scale?: number; readonly frames?: number };
//   readonly palette?: StylePalette;                     (overrides COLORS accent/ink/paper)
//   readonly typography?: StyleTypography;

// BroadcastAudioSpec: add
//   readonly proceduralBed?: ScoreBedId;                 (used when no musicBedId / Prism unavailable / previs)
//   readonly foley?: { readonly auto: boolean; readonly busGainDb?: number; readonly duckUnderSpeechDb?: number };

// ThumbnailSpec: add
//   readonly hooks?: readonly string[];                  (≤ 5)
//   readonly layouts?: readonly ThumbnailLayoutId[];      (≤ 3)
//   readonly vertical?: boolean;

// ---- 3D explainer beats -------------------------------------------------
export type Explainer3DKind =
  | "globe-arcs" | "data-columns" | "cutaway" | "exploded-view" | "scale-stack"
  | "chain-reaction" | "monument-type" | "label-leaders" | "terrain-route";

export interface Explainer3DBeat {
  readonly id: string;
  readonly kind: Explainer3DKind;
  readonly startSec: number;
  readonly endSec: number;
  readonly anchor?: Vec3;                 // world-space origin of the rig
  readonly seed?: number;
  readonly params: Explainer3DParams;     // discriminated by kind, see 3.3
}

// EpisodeDocument: add
//   readonly stylePackId?: string;
//   readonly soundEvents?: readonly SoundEvent[];
//   readonly explainer3d?: readonly Explainer3DBeat[];
//   readonly locale?: string;              // BCP-47; default "en"
//   readonly sourcePayload?: SourcePayload; // from --from-repo

// Aura3DPlateManifest: add
//   readonly labelBoxesPath?: string;      // relative path to label-boxes.json
```

`validateEpisodeDocumentShape` (L688) gains checks: overlay `data.type` matches kind (table in `WP-4`), `soundEvents[].t ∈ [0, duration]`, `explainer3d` windows within duration and non-overlapping per `kind` (overlap across kinds allowed), `chain-reaction` requires physics backend, `locale` is a valid BCP-47 tag.

### 3.2 Style Pack schema — `style-packs/<id>.json`

```ts
export interface StylePalette { readonly ink: string; readonly paper: string; readonly accent: string; readonly accent2?: string; readonly shadow?: string; readonly extra?: readonly string[] } // #RRGGBB
export type FontToken = "display-grotesk" | "editorial-serif" | "serif-italic" | "mono" | "rounded" | "condensed-impact" | "handwritten";
export interface StyleTypography { readonly display: FontToken; readonly body: FontToken; readonly label?: FontToken; readonly typeBudgetPerBeat: 1 | 2 | 3 }

export interface StylePack {
  readonly schema: "aura3d.style-pack/1.0";
  readonly id: string;                          // kebab-case, == filename
  readonly title: string;
  readonly tagline: string;
  readonly category: StylePackCategory;
  readonly supports: readonly ("16:9" | "9:16")[];
  readonly palette: StylePalette;
  readonly typography: StyleTypography;
  readonly set: {
    readonly templateId: SetTemplate641Id;
    readonly lookPostPass: SetLookPostPassId;
    readonly cosmicPreset?: CosmicStagePreset;
    readonly dioramaArchetype?: DioramaArchetype;
    readonly vsmShadows?: boolean;
    readonly atmosphericVfx?: boolean;
    readonly clearColor?: string;
  };
  readonly camera: {
    readonly grammar: "motivated-push" | "orbit-reveal" | "locked-ortho" | "rail-dolly" | "handheld-doc" | "crane-scale";
    readonly shotLengthSec: { readonly short: readonly [number, number]; readonly longForm: readonly [number, number] };
  };
  readonly editorial: {
    readonly composition16x9: EditorialCompositionId;
    readonly composition9x16: EditorialCompositionId;
    readonly captionPreset: CaptionPresetId;
    readonly transition: TransitionStyleId;
    readonly preferredOverlays: readonly ExplainerOverlayKind[];
    readonly beatPunch: boolean;
  };
  readonly explainer3d?: readonly Explainer3DKind[];
  readonly audio: {
    readonly proceduralBed: ScoreBedId;
    readonly foleyMap: Partial<Record<FoleyTrigger, { readonly sfx: FoleySfxId; readonly gain: number }>>;
  };
  readonly shotGrammar: readonly { readonly beat: "hook" | "setup" | "build" | "reveal" | "payoff" | "cta"; readonly camera: string; readonly graphic: string }[];
  readonly rules: { readonly darkUiAllowed: boolean; readonly holdAfterPunchSec: number; readonly maxOnscreenTextItems: number };
  readonly thumbnail: { readonly layouts: readonly ThumbnailLayoutId[]; readonly accent: string };
}
```

**24 original packs (ids → set / post / bed / signature):**

| # | id | category | set · post | bed | signature primitives |
|---|---|---|---|---|---|
| 1 | `editorial-relief-map` | documentary | `history-diorama` (DEM) · `engraving-hatch` | `editorial_pulse` | `terrain-route`, `map-pin`, `highlighter` |
| 2 | `flat-vector-cosmos` | science | `cosmic-stage` · `moebius-ink` | `cosmic_drift` | `globe-arcs`, `counter`, `label-leaders` |
| 3 | `noir-dossier` | documentary | `broadcast-desk` · `kodak-2383` | `docu_drone` | `polaroid`, `red-yarn`, `stamp`, `timeline` |
| 4 | `isometric-case-room` | documentary | `office` (locked-ortho) · `none` | `docu_drone` | `label-leaders`, `flow` |
| 5 | `engineering-cutaway` | engineering | `studio` · `none` | `minimal_pad` | `cutaway`, `label-leaders` |
| 6 | `silicon-descent` | engineering | `studio` · `tungsten-500t` | `cyber_grid` | `exploded-view`, `iso-stack` |
| 7 | `orbital-network` | science | `cosmic-stage` (`earth-saturn-rings`) · `none` | `cyber_grid` | `globe-arcs`, `map-route` |
| 8 | `city-scale-compare` | data | `meadow` · `kodak-2383` | `finance_drive` | `scale-stack`, `counter` |
| 9 | `paper-storybook` | storybook | `meadow` · `watercolour` | `bento_warm` | `sketch-circle`, `quote` |
| 10 | `halftone-editorial` | documentary | `studio` · `engraving-hatch` | `editorial_pulse` | `halftone-panel`, `highlighter`, `strike` |
| 11 | `kinetic-type-poster` | shorts | `studio` · `none` | `finance_drive` | `monument-type`, `counter` |
| 12 | `chalkboard-logic` | science | `studio` · `none` | `minimal_pad` | `sketch-circle`, `flow` |
| 13 | `war-room-campaign` | history | `history-diorama` · `kodak-2383` | `archive_strings` | `terrain-route`, `map-route`, `timeline` |
| 14 | `data-skyline` | data | `studio` · `none` | `finance_drive` | `data-columns`, `bar-race` |
| 15 | `product-turntable` | product | `studio` · `kodak-2383` | `minimal_pad` | `label-leaders`, `title` |
| 16 | `spatial-saas-tour` | product | `broadcast-desk` · `none` | `cyber_grid` | `window-terminal`, `flow` |
| 17 | `launch-day-reel` | product | `broadcast-desk` · `none` | `bento_warm` | `counter`, `window-terminal`, `compare-split` |
| 18 | `receipt-unroll` | shorts | `studio` · `none` | `editorial_pulse` | `receipt`, `stamp` |
| 19 | `countdown-bar-race` | shorts | `studio` · `none` | `finance_drive` | `bar-race`, `counter` |
| 20 | `quiz-countdown` | shorts | `studio` · `none` | `cyber_grid` | `counter`, `stamp` (9:16-first) |
| 21 | `before-after-split` | product | `studio` · `none` | `editorial_pulse` | `compare-split`, `highlighter` |
| 22 | `chain-reaction` | engineering | `garage` · `none` | `bento_warm` | `chain-reaction`, `counter` |
| 23 | `tungsten-docu-essay` | documentary | `history-diorama` · `tungsten-500t` | `archive_strings` | `quote`, `timeline`, `date-stamp` |
| 24 | `flight-radar-replay` | documentary | `cosmic-stage` (`earth`) · `none` | `docu_drone` | `map-route`, `globe-arcs`, `counter` |

### 3.3 `Explainer3DParams` (discriminated by `kind`)

```ts
type Explainer3DParams =
  | { kind: "globe-arcs"; planet: DynamicPlanetPreset; arcs: { fromLonLat: [number, number]; toLonLat: [number, number]; color?: string; altitude?: number }[]; pins?: { lonLat: [number, number]; label: string }[]; cameraOrbitDeg?: number }
  | { kind: "data-columns"; dataset: number[][]; rowLabels?: string[]; colLabels?: string[]; theme?: "dark-analytics" | "light-analytics" | "neon-analytics"; growSec?: number }
  | { kind: "cutaway"; assetKey: string; plane: { normal: Vec3; fromOffset: number; toOffset: number }; capColor?: string }
  | { kind: "exploded-view"; assetKey: string; axis: Vec3; maxSpread: number; partOrder?: string[]; labels?: { part: string; label: string }[] }
  | { kind: "scale-stack"; unitAssetKey?: string; unitSize: Vec3; count: number; layout: "tower" | "grid" | "pile"; referenceAssetKey?: string }
  | { kind: "chain-reaction"; pieces: number; path: "line" | "arc" | "spiral"; spacing: number; pieceSize: Vec3; triggerAtSec: number }
  | { kind: "monument-type"; text: string; depth: number; material?: "concrete" | "brass" | "marble" | "neon"; riseSec?: number }
  | { kind: "label-leaders"; anchors: { worldPos: Vec3; text: string; side?: "left" | "right" | "auto" }[] }
  | { kind: "terrain-route"; demTile?: string; route: [number, number][]; lineColor?: string; flyover?: boolean };
```

### 3.4 Readcheck report — `dist/episodes/qc/readcheck.json`

```ts
export interface ReadcheckBox { readonly text: string; readonly role: string; readonly source: "overlay" | "caption" | "label3d"; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number; readonly alpha: number }
export interface ReadcheckIssue {
  readonly code: "RC_OUT_OF_FRAME" | "RC_OUTSIDE_SAFE_ZONE" | "RC_COLLISION" | "RC_SHORTS_RAIL" | "RC_TOO_SMALL" | "RC_PAGE_ERROR";
  readonly t: number; readonly aspect: "16:9" | "9:16"; readonly message: string; readonly boxes: readonly ReadcheckBox[];
}
export interface ReadcheckReport {
  readonly schema: "aura3d.readcheck/1.0";
  readonly mode: "preflight" | "exact";
  readonly passed: boolean;
  readonly samplesPerAspect: number;
  readonly aspects: Partial<Record<"16:9" | "9:16", { readonly passed: boolean; readonly issues: readonly ReadcheckIssue[]; readonly boxCount: number }>>;
}
```

Rules: `RC_OUT_OF_FRAME` (box beyond frame minus 14 px, alpha ≥ 0.45); `RC_OUTSIDE_SAFE_ZONE` (role ≠ `background`); `RC_COLLISION` (both alpha ≥ 0.55, roles ≠ `stamp`, overlap / min-area > 0.32); `RC_SHORTS_RAIL` (9:16 + `shortsSafeArea`, box intersects right rail); `RC_TOO_SMALL` (box height < 28 px at 1080 short side → unreadable on mobile). Samples: `max(12, shots.length × 2)` per aspect, always including each overlay's mid-time and each shot's first frame + 0.3 s.

### 3.5 QC changes — `scripts/qc-broadcast.ts`

```ts
export interface BroadcastQcReport {
  readonly schema: "aura3d.broadcast-qc/1.1";
  // …existing fields
  readonly gates: { /* 8 existing */ readonly textSafety: BroadcastQcGateBase & { readonly readcheckPath: string | null; readonly issueCount: number } };
  readonly advisories: readonly PacingAdvisory[];   // from WP-9, never affects `passed`
}
export interface BroadcastQcOptions { /* existing */ readonly readcheckPath?: string; readonly allowMissingReadcheck?: boolean }
```

`textSafety` passes when `readcheck.json` exists with `mode: "exact"` and `passed: true`. Missing report → fail unless `allowMissingReadcheck` (set only by `allowPreview`).

### 3.6 Pacing advisories (`scripts/pacing-lint.ts`)

| Code | Rule (ported from director playbook, made measurable) |
|---|---|
| `RL001` | Hook: first 3.5 s has no title-card-only shot (an overlay `title` with no camera motion and no `explainer3d` beat) |
| `RL002` | Hook: at least one motion source (camera move, `explainer3d`, or animated overlay) starts ≤ 0.5 s |
| `RL003` | Type budget: concurrent text items ≤ `stylePack.rules.maxOnscreenTextItems` (default 2) |
| `RL004` | Progressive build: no > 3 overlays sharing the same `startSec` (±0.05 s) |
| `RL005` | Earned hold: after a `stamp`/`counter`/`metric` lands, next overlay starts ≥ `holdAfterPunchSec` (default 0.8 s) later |
| `RL006` | Cadence: shot length within the pack/format band (Shorts 1.8–3.5 s, long-form 4–8 s) |
| `RL007` | Variety: ≤ 2 consecutive shots with the same overlay kind |
| `RL008` | Dark-UI monoculture: if `darkUiAllowed=false`, warn when > 60 % of overlays are `callout`/`metric` cards on dark backgrounds |
| `RL009` | Silent beats: SFX density ≤ 1 per 0.6 s; no SFX within 0.25 s of another |
| `RL010` | Payoff: last 15 % of runtime has an `end-card` or CTA overlay |
| `RL011` | Captions: no caption line > 42 chars (16:9) / 28 chars (9:16) |
| `RL012` | Portrait reframe: 9:16 shots without `cameraPortrait` while an `explainer3d` beat is active |

```ts
export interface PacingAdvisory { readonly code: `RL${string}`; readonly severity: "info" | "warn"; readonly t?: number; readonly shotId?: string; readonly message: string; readonly fix?: string }
```

### 3.7 Source ingestion — `scripts/ingest-source.ts`

```ts
export interface SourcePayload {
  readonly kind: "github" | "local" | "url";
  readonly name: string; readonly tagline: string; readonly url?: string;
  readonly stars?: number; readonly language?: string; readonly license?: string;
  readonly installCommand?: string; readonly features: readonly string[];   // ≤ 5, from README H2/H3 or bullet list
  readonly ogImagePath?: string;                                           // downloaded into public/ingest/
  readonly fetchedAt: string;
}
export async function ingestSource(input: string, opts?: { timeoutMs?: number; maxBytes?: number; token?: string }): Promise<SourcePayload>;
```
GitHub via REST `GET /repos/{o}/{r}` + `/readme` (optional `GITHUB_TOKEN` env), local dir via `package.json` / `pyproject.toml` / `Cargo.toml` / `go.mod` + README, URL via `og:*`/`<title>`/`meta description`. Timeout 8 s, max 2 MB per response, HTTPS only, redirects ≤ 3. Install command inference ported from `repo-ingest.mjs:inferInstallCommand`.

### 3.8 New CLI verbs (`scripts/animation-scene.ts`)

| Verb | Synopsis |
|---|---|
| `style list [--category c] [--json]` | List packs |
| `style show <id>` | Print pack summary + shot grammar |
| `style apply <id> [--keep-set] [--keep-editorial] [--keep-audio]` | Apply defaults onto working doc (undoable) |
| `style validate [<id>\|--all]` | Schema + lint (no channel names) |
| `storyboard --script <file> [--style <id>] [--format short\|long-form] [--llm] [--dry-run]` | Script → beats → shots/overlays/explainer3d/soundEvents |
| `lint [--strict] [--json]` | Pacing advisories (exit 1 only with `--strict` and any `warn`) |
| `readcheck [--preflight] [--aspect 16:9\|9:16\|both] [--samples n]` | Text-safety report |
| `foley auto [--replace]` · `foley add --t <s> --sfx <id> [--gain g] [--pan p] [--punch]` · `foley list` · `foley clear` · `foley render-bank` | Sound events + WAV bank |
| `bed --procedural <ScoreBedId>` | Set `audioMaster.proceduralBed` |
| `overlay add --kind <ExplainerOverlayKind> --id <id> --start s --end s --headline "…" [--data <json\|@file>] [--box x,y,w,h] [--portrait-box …]` | Explainer overlay authoring (alias under existing `editorial overlay`) |
| `explain3d add --kind <Explainer3DKind> --id <id> --start s --end s --params <json\|@file>` · `explain3d list` · `explain3d remove --id` | 3D explainer beats |
| `new --from-repo <owner/repo\|url\|dir> [--style launch-day-reel]` | Source → launch film skeleton |
| `thumbnail lab [--hooks @hooks.json] [--llm-hooks] [--at 1.2,4.5,8] [--layouts 3,2,7] [--vertical] [--out dir]` | A/B/C thumbnail lab |
| `localize --lang es,pt-BR,ja [--voice-map @voices.json] [--dry-run]` | Locale variants |

### 3.9 MCP tools (`packages/aura3d-mcp/src/tools.ts`)

| Tool | Input | Output |
|---|---|---|
| `animation_style_packs_list` | `{ category?: string; query?: string }` | `{ packs: { id, title, tagline, category, supports }[] }` |
| `animation_style_pack_get` | `{ id: string }` | full `StylePack` JSON |
| `animation_explainer_catalog` | `{}` | overlay kinds + data payload schema, explainer3d kinds + params schema, SFX ids, bed ids, caption presets, transitions |

Data embedded from `packages/aura3d-mcp/src/style-packs.data.ts` (committed, **not** `*.generated.ts` — see repo memory on gitignored generated files), produced by `tools/style-packs/sync.mjs` with a `--check` mode.

---

## 4. File-by-File Breakdown (Mandatory)

Paths relative to `packages/create-aura3d/templates/animation-studio/` unless they start with `packages/`, `tools/`, `docs/`, or `tests/` at repo root.

| File Path | Action | Owner | Exact Symbol / Schema / Logic Changes |
| :--- | :--- | :--- | :--- |
| `src/episode-document.ts` | `MODIFY` | `WP-0` | All §3.1 types; widen `EditorialOverlayCard.kind`, `EditorialSpec.transitionStyle`; add fields to `EditorialSpec`, `BroadcastAudioSpec`, `ThumbnailSpec`, `EpisodeDocument`, `Aura3DPlateManifest`; extend `validateEpisodeDocumentShape` |
| `editorial/src/types.ts` | `MODIFY` | `WP-0` | Mirror `OverlayCardKind`, `OverlayDataPayload`, `CaptionPresetId`, `TransitionStyleId`, `SoundEvent` (subset), `StylePalette`, `StyleTypography`; add `readcheckProbe?: boolean`, `soundEvents?` to `EditorialCompositionProps` |
| `src/style-pack.ts` | `CREATE` | `WP-1` | `StylePack` types (§3.2), `loadStylePacks(dir)`, `validateStylePack(pack): string[]`, `FORBIDDEN_ATTRIBUTION_RE`, `applyStylePack(doc, pack, opts): EpisodeDocument` (pure) |
| `style-packs/*.json` (24 files) | `CREATE` | `WP-1` | Packs from §3.2 table, each fully populated incl. 6-beat `shotGrammar` |
| `style-packs/README.md` | `CREATE` | `WP-1` | Authoring rules, schema link, naming/attribution policy |
| `scripts/style-pack-cli.ts` | `CREATE` | `WP-1` | `runStyleVerb(argv)` for `list/show/apply/validate` (uses existing document load/save + history helpers from `animation-scene.ts`) |
| `editorial/src/components/readcheck/ReadcheckProbe.tsx` | `CREATE` | `WP-2` | When `readcheckProbe`, after layout (`useLayoutEffect` + `delayRender/continueRender`) collect `[data-rc]` rects (opacity/visibility filtered, scaled to composition px) and `console.log("__AURA_RC__" + JSON.stringify({frame, boxes}))` |
| `editorial/src/root.tsx` | `MODIFY` | `WP-2` | Mount `<ReadcheckProbe/>` inside every composition when `props.readcheckProbe` |
| `editorial/src/components/KineticOverlays.tsx` | `MODIFY` | `WP-2` (attrs only) → `WP-4` (dispatch) | `WP-2`: add `data-rc="<role>"` to text nodes of `LowerThird`, `ChapterSlate`, `DateStampBadge`, `MetricBadge`, `WordHighlightCaptions`, `BrandBug`, title/callout/end-card. `WP-4`: `OverlayDeck` dispatches `ExplainerOverlayKind` to `editorial/src/components/explainer/index.ts:renderExplainerOverlay` |
| `editorial/package.json` | `MODIFY` | `WP-2` | Add `@remotion/bundler@4.0.543`, `@remotion/renderer@4.0.543` |
| `editorial/scripts/readcheck-probe.ts` | `CREATE` | `WP-2` | `probeOverlayBoxes({ compositionId, inputProps, frames, aspect }): Promise<Map<frame, ReadcheckBox[]>>` via `bundle()` (cached in `dist/.remotion-bundle`) + `selectComposition` + `renderStill({ onBrowserLog })` |
| `src/readcheck/core.ts` | `CREATE` | `WP-2` | Pure: `overlapRatio`, `SAFE_ZONES`, `evaluateReadcheckSnapshot(boxes, aspect, opts): ReadcheckIssue[]`, `pickSampleTimes(doc, aspect)`, `estimateTextBox(text, fontToken, sizePx)` (preflight advance tables) |
| `scripts/readcheck.ts` | `CREATE` | `WP-2` | `runReadcheck({ preflight, aspects, samples })` → merges overlay boxes + `label-boxes.json`, writes `dist/episodes/qc/readcheck.json` |
| `src/broadcast-stage-host.ts` | `MODIFY` | `WP-2` (label export) + `WP-6` (explainer mount) | `WP-2`: `collectProjectedLabelBoxes(t)` → screen-space boxes for all `labels.*` nodes; `WP-6`: `mountExplainer3DBeats(app, doc)`, per-frame `updateExplainer3D(t)` |
| `scripts/render-live.ts` | `MODIFY` | `WP-2` | Sample `collectProjectedLabelBoxes` at readcheck sample times; write `label-boxes.json`; set `plateManifest.labelBoxesPath` |
| `scripts/qc-broadcast.ts` | `MODIFY` | `WP-2` | Gate 9 `textSafety`, schema `1.1`, `advisories` (calls `runPacingLint` from `WP-9` via import; until merged, empty array), options `readcheckPath`, `allowMissingReadcheck`; `paidTierRights` accepts `musicProvenance.source === "procedural"` |
| `src/audio/prng.ts` | `CREATE` | `WP-3` | `mulberry32(seed)`, `gaussian(rng)` |
| `src/audio/foley-synth.ts` | `CREATE` | `WP-3` | `SFX_DEFAULT_GAIN`, `synthSfx(id, { seed, pan, sampleRate }): Float32Array` (stereo interleaved) for 16 ids; helpers `adsr`, `softClip`, `stereoPan`, biquad LP/HP/BP (RBJ cookbook) |
| `src/audio/score-beds.ts` | `CREATE` | `WP-3` | `synthScoreBed(id, durationSec, { seed, sampleRate }): Float32Array`; 8 beds, low-passed ≤ 4 kHz shelf and −3 dB 200 Hz–4 kHz dip to clear speech |
| `src/audio/foley-auto.ts` | `CREATE` | `WP-3` | `autoPlaceFoley(doc, foleyMap): SoundEvent[]` — triggers from shots, chapters, overlay starts, explainer3d starts; spacing ≥ 0.25 s, density ≤ 1/0.6 s, risers end at chapter boundary |
| `scripts/foley.ts` | `CREATE` | `WP-3` | `runFoleyVerb(argv)` (`auto/add/list/clear/render-bank`), `renderFoleyBank(doc, outDir)` caching `dist/episodes/audio/foley/<sfx>-<seed>.wav` |
| `scripts/mix-broadcast.ts` | `MODIFY` | `WP-3` | `MixBroadcastBuffersOptions.sfxClips?: SpeechPlacementInput[]`, `sfxBusGain?`, `sfxDuckUnderSpeechDb?` (default −4 dB, same envelope as bed); `mixBroadcastAudio` loads `doc.soundEvents`, synthesizes bank, uses `synthScoreBed(audioMaster.proceduralBed)` when beat-sheet has no `musicBedPath` |
| `scripts/audio-prism.ts` | `MODIFY` | `WP-3` | `MusicProvenance.source` adds `"procedural"`; `--procedural-bed <id>` flag writes procedural bed WAV + provenance (`paidTierVerified: true`) without Prism music call |
| `editorial/src/data/world-110m.json` | `CREATE` | `WP-4` | Natural Earth 1:110m land + admin-0 (PD), simplified, `[lon,lat]` rings, ≤ 60 KB |
| `editorial/src/components/explainer/geo.ts` | `CREATE` | `WP-4` | `projectEquirect`, `projectOrthographic(lon,lat,center,zoom)`, `greatCircle(a,b,n)` |
| `editorial/src/components/explainer/charts.tsx` | `CREATE` | `WP-4` | `LineChartOverlay`, `BarChartOverlay`, `BarRaceOverlay` (stable rank interpolation), `DonutOverlay`, `CounterOverlay` (tabular-nums) |
| `editorial/src/components/explainer/maps.tsx` | `CREATE` | `WP-4` | `MapRouteOverlay` (stroke-dashoffset arc draw + moving head), `MapPinOverlay` (drop + label chip) |
| `editorial/src/components/explainer/diagrams.tsx` | `CREATE` | `WP-4` | `FlowOverlay` (layered DAG layout, packet dots along edges), `IsoStackOverlay`, `TimelineOverlay`, `CompareSplitOverlay` |
| `editorial/src/components/explainer/editorial-marks.tsx` | `CREATE` | `WP-4` | `HighlighterOverlay`, `StampOverlay` (overshoot spring + ink bleed), `StrikeOverlay`, `QuoteOverlay`, `ReceiptOverlay` (unroll), `WindowTerminalOverlay` (typewriter w/ caret, deterministic per-char timing) |
| `editorial/src/components/explainer/sketch.tsx` | `CREATE` | `WP-4` | `SketchCircleOverlay` (seeded jitter path), `RedYarnOverlay` (catenary sag), `PolaroidOverlay`, `HalftonePanelOverlay` (SVG pattern dots) |
| `editorial/src/components/explainer/index.ts` | `CREATE` | `WP-4` | `renderExplainerOverlay(card, ctx)`, `EXPLAINER_KIND_DATA_TYPES` (kind → allowed `data.type`) |
| `editorial/src/components/captions/CaptionPresets.tsx` | `CREATE` | `WP-5` | `CaptionLayer` switching on `captionPreset`; `word-highlight` delegates to existing `WordHighlightCaptions` |
| `editorial/src/components/transitions/Transitions.tsx` | `CREATE` | `WP-5` | `ShotTransition` for `flash/whip-pan/paper-tear/ink-wipe/glitch/iris/push-slide` at `plateManifest.shots[].startSec` (duration 6–10 frames, flash luminance capped for WCAG 2.3.1) |
| `editorial/src/components/transitions/BeatPunch.tsx` | `CREATE` | `WP-5` | Wraps `<Aura3DPlate>`: scale 1.0→`scale` (default 1.035)→1.0 over `frames` (default 8) at `soundEvents.punch` |
| `editorial/src/scenes/{DocMaster16x9,ShortsVertical,EpisodeCut,Data15}.tsx` | `MODIFY` | `WP-5` | Use `CaptionLayer`, `ShotTransition`, `BeatPunch`; apply `editorial.palette`/`typography` over `COLORS` |
| `editorial/src/design-tokens.ts` | `MODIFY` | `WP-5` | `FONT_TOKENS: Record<FontToken, string>` (system stacks; no new webfont downloads), `resolvePalette(palette?)` |
| `src/explainer3d/types.ts` | `CREATE` | `WP-6` | Re-export §3.3; `Explainer3DRig { update(t: number): void; dispose(): void; labelNodes(): AuraLabelNode[] }` |
| `src/explainer3d/globe-arcs.ts` | `CREATE` | `WP-6` | `world.planet` + `lines.fat` great-circle tubes lifted by `altitude`, draw-on via segment count from `t`, pins via `labels` |
| `src/explainer3d/data-columns.ts` | `CREATE` | `WP-6` | `charts.dataBars3D` with per-column grow easing; axis labels via `labels` |
| `src/explainer3d/cutaway.ts` | `CREATE` | `WP-6` | `clipping` plane offset lerp; cap color fill |
| `src/explainer3d/exploded-view.ts` | `CREATE` | `WP-6` | Child mesh offsets along `axis` by part order, staggered |
| `src/explainer3d/scale-stack.ts` | `CREATE` | `WP-6` | `instances` stacked by layout, count revealed over time |
| `src/explainer3d/chain-reaction.ts` | `CREATE` | `WP-6` | Bake rigid-body sim at mount (fixed 1/120 s, max 20 s), store `Float32Array` transforms, `update(t)` samples; seed-stable |
| `src/explainer3d/monument-type.ts` | `CREATE` | `WP-6` | `text3D` extruded, rise + shadow grounding |
| `src/explainer3d/label-leaders.ts` | `CREATE` | `WP-6` | `labels` + `lines.line` leader from anchor to label; side auto by projected x |
| `src/explainer3d/terrain-route.ts` | `CREATE` | `WP-6` | Uses existing `world.terrainDem` input path; route polyline draped + optional flyover camera rail |
| `src/explainer3d/index.ts` | `CREATE` | `WP-6` | `createExplainer3DRig(app, beat)`, `validateExplainer3DBeat(beat)` |
| `scripts/explain3d-cli.ts` | `CREATE` | `WP-6` | `runExplain3dVerb(argv)` |
| `scripts/thumbnail-lab.ts` | `CREATE` | `WP-7` | `THUMBNAIL_LAYOUTS` (7: big-number-left, face-right-text-left, split-contrast, center-hook, corner-stamp, arrow-reveal, no-text), `deriveHooks(doc)`, `checkHookEvidence(hook, doc)`, `checkLegibility168(png, layoutBoxes)`, `variantDistinctness(hashes)` (reuse `computePerceptualDHash`), `runThumbnailLab(opts)` → `variants/{A,B,C}.{png,jpg}`, `contact.html`, `evidence.json`, `hooks.txt` |
| `scripts/thumbnail-compose.ts` | `MODIFY` | `WP-7` | Export `buildThumbnailOverlaySvg` layout param `layoutId`, `width/height` override for vertical 1080×1920 |
| `scripts/ingest-source.ts` | `CREATE` | `WP-8` | §3.7 |
| `src/director/launch-film.ts` | `CREATE` | `WP-8` | `buildLaunchFilmDocument(payload, pack): EpisodeDocument` — 6 beats: hook(counter stars/name) → problem → install (`window-terminal`) → 3 features (`flow`/`compare-split`) → proof → CTA (`end-card`) |
| `src/director/concepts.ts` | `CREATE` | `WP-9` | `ConceptKind` (11), `classifyBeat(text): ConceptKind` (lexicon: years/%/currency → trend/market, "vs/than/instead" → compare, country names from `world-110m` → geo, "layer/inside/made of" → layers, "install/run/code" → software, "chance/odds" → probability, "bigger/size/times" → scale, "because/leads to" → cause-effect, dates → timeline, quotes → quote), `CONCEPT_TO_VISUAL` (per pack preference: overlay kind or explainer3d kind) |
| `src/director/hooks.ts` | `CREATE` | `WP-9` | `HOOK_FORMULAS` (price-paradox, divergence-gap, myth-redaction, scale-shock, chokepoint-zoom, meta-interrupt) → overlay/explainer3d recipe for beat 0 |
| `scripts/storyboard.ts` | `CREATE` | `WP-9` | `runStoryboard({ script, style, format, llm, dryRun })`: sentence split → beats (merge to cadence band) → classify → map → shots/overlays/explainer3d/soundEvents (`source: "storyboard"`), estimate durations with `estimateSpeechDuration`; `--llm` Prism JSON-schema classification with rule fallback |
| `scripts/pacing-lint.ts` | `CREATE` | `WP-9` | `runPacingLint(doc, pack?): PacingAdvisory[]` (§3.6), CLI printer |
| `scripts/localize.ts` | `CREATE` | `WP-10` | `runLocalize({ langs, voiceMap, dryRun })`: clone doc → Prism translate dialogue/overlay/thumbnail text (glossary keeps numbers/units/proper nouns verbatim) → `dist/scene/locales/<lang>.document.json` → print `audio-sync` commands per locale; CJK/RTL font tokens; caption char limits scaled (CJK ×0.55) |
| `scripts/animation-scene.ts` | `MODIFY` | `WP-11` (integration) | New `case` arms: `style`, `storyboard`, `lint`, `readcheck`, `foley`, `bed`, `overlay`, `explain3d`, `localize`; `new --from-repo`; `thumbnail lab` sub-verb; help text lines |
| `package.json` (template) | `MODIFY` | `WP-11` | Scripts: `scene:readcheck`, `scene:lint`, `broadcast:foley`, `broadcast:thumbnail-lab` |
| `asset-licenses.md` | `MODIFY` | `WP-11` | "Ported algorithms (MIT)" section + Natural Earth PD credit |
| `packages/aura3d-mcp/src/tools.ts` | `MODIFY` | `WP-11` | Register 3 tools (§3.9) |
| `packages/aura3d-mcp/src/style-packs.data.ts` | `CREATE` | `WP-11` | Committed data module (packs + catalog) |
| `tools/style-packs/sync.mjs` | `CREATE` | `WP-11` | Writes `style-packs.data.ts` from `style-packs/*.json`; `--check` exits 1 on drift |
| `packages/aura3d-cli/skills/aura3d-animation-studio/SKILL.md` | `MODIFY` | `WP-12` | Add Stage 1b "Style & storyboard", readcheck before render, foley in mix, 9-gate QC, thumbnail lab; description mentions style packs / readcheck / foley |
| `packages/aura3d-cli/skills/aura3d-animation-studio/references/explainer-director.md` | `CREATE` | `WP-12` | Physical-consequence brief, 2-second no-text test, type budget, 6 hook formulas, concept→visual table, pacing codes |
| `packages/aura3d-cli/skills/aura3d-animation-studio/references/style-packs.md` | `CREATE` | `WP-12` | 24-pack catalog table + when-to-use |
| `packages/aura3d-cli/skills/aura3d-animation-studio/references/foley-and-score.md` | `CREATE` | `WP-12` | SFX ids, gains, trigger map, beds |
| `docs/animation-studio/explainer-motion.md` | `CREATE` | `WP-12` | User guide for all new verbs with one end-to-end example |
| `docs/animation-studio/quality-and-limitations.md` | `MODIFY` | `WP-12` | Gate 9 `textSafety`, advisories, readcheck limits |
| `tests/style-packs.test.ts` | `CREATE` | `WP-1` | All 24 validate; forbidden-attribution regex; `applyStylePack` idempotent & preserves cast/shots |
| `tests/readcheck.test.ts` | `CREATE` | `WP-2` | `overlapRatio`, safe zones per aspect, shorts rail, sample-time picker, preflight estimate monotonic |
| `tests/foley-score.test.ts` | `CREATE` | `WP-3` | Each SFX: finite, peak ≤ 0.98, non-silent RMS, deterministic by seed; beds: length exact, spectral energy > 4 kHz below threshold; `autoPlaceFoley` spacing/density; mixer with `sfxClips` length + no clipping |
| `tests/explainer-overlays.test.ts` | `CREATE` | `WP-4` | `greatCircle` endpoints; `EXPLAINER_KIND_DATA_TYPES` exhaustive vs `ExplainerOverlayKind`; bar-race rank interpolation stable; counter formatting |
| `tests/explainer3d.test.ts` | `CREATE` | `WP-6` | `validateExplainer3DBeat` per kind; chain-reaction bake determinism (same seed → identical transform buffer hash) using a stub physics stepper |
| `tests/thumbnail-lab.test.ts` | `CREATE` | `WP-7` | Evidence check rejects invented numbers; legibility rejects tiny text; distinctness rejects near-dup |
| `tests/ingest-source.test.ts` | `CREATE` | `WP-8` | Slug/URL parse, install inference, README feature extraction (fixtures; no network) |
| `tests/director.test.ts` | `CREATE` | `WP-9` | `classifyBeat` table, storyboard on fixture script yields cadence-band shots, each RL rule fires on a crafted doc |
| `tests/localize.test.ts` | `CREATE` | `WP-10` | Glossary protection (numbers/units preserved), locale doc paths, CJK caption limit (Prism mocked) |

---

## 5. Detailed Implementation Tasklist (Phased & Parallelizable)

**Wave 0 (sequential, small):** `WP-0`. **Wave 1 (parallel, disjoint files):** `WP-1`, `WP-2`, `WP-3`, `WP-4`, `WP-6`, `WP-7`, `WP-8`. **Wave 2 (parallel):** `WP-5` (depends on `WP-4` dispatch shape), `WP-9` (depends on `WP-1`, `WP-4` kinds), `WP-10`. **Wave 3 (sequential):** `WP-11` integration, then `WP-12` docs/skills.

### `WP-0`: Schema foundation *(Wave 0 — owns `src/episode-document.ts`, `editorial/src/types.ts`)*
1. Add every type in §3.1 verbatim; keep existing unions as prefixes of widened unions so existing literals type-check.
2. Extend `validateEpisodeDocumentShape` with the checks listed under §3.1; return errors, never throw.
3. Mirror into `editorial/src/types.ts`; add `readcheckProbe?: boolean` and `soundEvents?: readonly SoundEvent[]` to `EditorialCompositionProps`.
4. Run template `tsc --noEmit` + existing `tests/editorial-and-641.test.ts` to prove backward compatibility.

### `WP-1`: Style Pack system *(Wave 1 — owns `src/style-pack.ts`, `style-packs/**`, `scripts/style-pack-cli.ts`, `tests/style-packs.test.ts`)*
1. Implement loader (sorted by `category`, then `id`), validator (hex colors, id == filename, `supports` non-empty, `shotGrammar` covers `hook` + `payoff`, forbidden attribution regex over every string via deep walk, `set.templateId ∈ SetTemplate641Id`, `lookPostPass ∈ SetLookPostPassId`).
2. `applyStylePack(doc, pack, { keepSet, keepEditorial, keepAudio })`: sets `set.enhancement641.{templateId,lookPostPass,cosmicPreset,dioramaArchetype,vsmShadows,atmosphericVfx}` (unless `keepSet`), `editorial.{captionPreset,transitionStyle,palette,typography,beatPunch,accentColor=palette.accent}` and default `composition` by doc aspect (unless `keepEditorial`), `audioMaster.proceduralBed` + `foley.auto=true` (unless `keepAudio`), `stylePackId`. Never touches cast, shots, dialogue, blocking. Pure; returns new doc.
3. Author all 24 JSON packs. Palettes must pass WCAG contrast ≥ 4.5 for `ink` on `paper` and `paper` on `ink` (validator enforces).
4. CLI: `list` table (id, category, supports, title), `show` (pack + shot grammar table), `apply` (load working doc → push history → save → print diff summary), `validate`.
5. Edge cases: unknown id → exit 2 with nearest-match suggestion (Levenshtein ≤ 3); pack supports only `9:16` but doc composition 16:9 → warn and still apply; re-apply same pack → no-op diff.

### `WP-2`: Text-Safety Readcheck + QC gate 9 *(Wave 1 — owns `src/readcheck/**`, `scripts/readcheck.ts`, `editorial/scripts/readcheck-probe.ts`, `editorial/src/components/readcheck/**`, `editorial/src/root.tsx`, `data-rc` attributes in `KineticOverlays.tsx`, label export in `src/broadcast-stage-host.ts` + `scripts/render-live.ts`, `scripts/qc-broadcast.ts`, `editorial/package.json`, `tests/readcheck.test.ts`)*
1. Pure core (`src/readcheck/core.ts`): thresholds from Decision 6; `pickSampleTimes`; `estimateTextBox` using per-token average advance (em) tables (`display-grotesk 0.56`, `editorial-serif 0.52`, `mono 0.60`, `condensed-impact 0.46`, `handwritten 0.55`, CJK glyphs 1.0).
2. Probe component: tag text nodes with `data-rc` role; collect rects only when `opacity ≥ 0.25`, `display ≠ none`; log once per frame.
3. `readcheck-probe.ts`: bundle once (cache key = hash of `editorial/src/**` mtime list), `selectComposition` with `inputProps = buildCompositionProps(...) + { readcheckProbe: true }`, `renderStill` per sampled frame (`imageFormat: "jpeg"`, `scale: 0.5` → rescale boxes ×2), parse `__AURA_RC__` lines from `onBrowserLog`; surface page errors as `RC_PAGE_ERROR`.
4. Plate labels: in the broadcast stage host, project every `labels` node (reuse the engine projection feeding `collectLabelTelemetry`), emit `{ t, boxes[] }` at requested sample times; `render-live.ts` writes `label-boxes.json` next to `plate-manifest.json` and sets `labelBoxesPath`. Low-level (legacy toon) host emits an empty array.
5. `scripts/readcheck.ts`: `--preflight` uses `estimateTextBox` on overlay/caption specs only (no browser); exact mode requires composed editorial inputs; merge sources; evaluate; write report; exit 1 on failure.
6. QC: add `textSafety` gate, schema `1.1`, `advisories` passthrough, `procedural` provenance acceptance. Update console PASS line to "all 9 gates green".
7. Edge cases: no overlays and no labels → pass with `boxCount: 0`; 9:16 not rendered → only evaluate rendered aspects; captions with `wordHighlightCaptions` measured as whole line box.

### `WP-3`: Procedural Foley & Score *(Wave 1 — owns `src/audio/**`, `scripts/foley.ts`, `scripts/mix-broadcast.ts`, `scripts/audio-prism.ts` provenance edit, `tests/foley-score.test.ts`)*
1. Port the 14 SFX recipes from `core/audio/synth_audio.py:synth_sfx` semantically (noise bursts + band sweeps for `whoosh`; damped sine + click for `pop`; filtered noise ticks for `keystroke`; rising saw + noise for `riser`; 50→30 Hz pitch-drop sine for `sub_drop`; inharmonic partials for `chime`; ping + echo taps for `radar_ping`; etc.), plus `impact_thud` (low sine + noise transient) and `swell_reverse` (reversed exponential noise swell). 48 kHz stereo, peak-normalized to −1 dBFS then default gain table.
2. Port 6 beds from `synth_bgm` (chord progressions, pluck/pad voices, gentle pulse) + 2 originals; enforce a 4 kHz low-pass and a 200 Hz–4 kHz −3 dB dip; seamless loop crossfade (250 ms) for durations beyond one phrase.
3. `autoPlaceFoley`: walk shots (cut → `foleyMap["shot-cut"]`, skip first shot), chapters, overlays by kind, explainer3d starts, `punch` events; resolve collisions by priority (`stamp` > `pop` > `whoosh` > `data_tick`), enforce spacing/density.
4. Mixer: SFX bus summed after bed ducking; SFX ducked by `duckUnderSpeechDb` using the existing speech envelope; final soft-knee limiter unchanged; loudness normalization unchanged (−14 LUFS / −1.0 dBTP).
5. `audio-prism.ts --procedural-bed`: writes `dist/episodes/audio/music/procedural-<id>.wav`, sets `musicBedPath`, `provenance.musicProvenance = { source: "procedural", paidTierVerified: true }`.
6. Edge cases: `soundEvents` beyond duration clipped; `seed` omitted → hash of event id; silent episodes (`allowSilent`) still accept SFX-only mixes.

### `WP-4`: Explainer Overlay Kit *(Wave 1 — owns `editorial/src/components/explainer/**`, `editorial/src/data/**`, `OverlayDeck` dispatch arm in `KineticOverlays.tsx`, `tests/explainer-overlays.test.ts`)*
1. Build each component frame-pure, reading `card.startSec/endSec` via `windowEnvelope` (in/out 0.35 s) and `secToFrame`; text nodes carry `data-rc`.
2. Layout: if `card.box`/`portraitBox` present use it (normalized × frame size, clamped into safe zone); else default per-kind layout for each aspect (portrait stacks vertically; wide charts become horizontal bars in 9:16).
3. Charts: nice-number axis ticks; `highlightIndex` gets accent; line draw via `strokeDasharray` progress with live tip chip showing interpolated value; bar race interpolates value then re-sorts with rank lerp (no jumps).
4. Maps: orthographic globe or equirect crop from `focus`; route arcs via `greatCircle` projected, draw-on progress, head dot; pins drop with spring and label chip.
5. Diagrams: flow uses longest-path layering (≤ 12 nodes) with packets moving along edges at deterministic phase; iso stack draws prisms with stagger; timeline with tick reveals.
6. Editorial marks: highlighter sweeps behind headline text (leads text by 3 frames); stamp overshoot spring 1.6→1.0 + rotation −8°; strike-through draws then replacement word fades in above; receipt unrolls line-by-line with running total; terminal types at 28 chars/s with blinking caret (blink by frame parity).
7. Sketch: seeded jitter paths (`mulberry32(card.id hash)`), yarn catenary between two anchors, polaroid tilt + drop shadow, halftone `<pattern>` dots scaled by luminance mask.
8. `OverlayDeck`: route `ExplainerOverlayKind` to `renderExplainerOverlay`; unknown kind → render nothing + `console.warn` once.
9. Edge cases: empty series → render headline only; > 12 bars → top 12 + "others"; geo point outside view → clamp + arrow indicator.

### `WP-5`: Captions, transitions, beat punch, palette *(Wave 2 — owns `editorial/src/components/captions/**`, `editorial/src/components/transitions/**`, listed scene files, `design-tokens.ts`)*
1. `CaptionLayer` presets: `cinema-yellow` (yellow fill, black 4 px stroke, bottom third), `bold-box` (white on black pill), `karaoke-pop` (active word scale 1.12 + accent), `editorial-serif` (italic serif, no box), `typewriter` (char reveal synced to word timestamps), `outline-impact` (condensed caps, heavy outline, 9:16 center), `lower-ticker`. All respect `shortsSafeArea`.
2. Transitions at shot boundaries from `plateManifest.shots`; `flash` peak luminance delta limited so `flashSafetyWcag` never trips (≤ 2 flashes/s, cap 0.6 white opacity).
3. `BeatPunch` from `soundEvents.filter(punch)`; disabled when `beatPunch.enabled=false`.
4. Palette/typography override `COLORS`/fonts via `resolvePalette`, `FONT_TOKENS`.

### `WP-6`: 3D-native explainer primitives *(Wave 1 — owns `src/explainer3d/**`, `scripts/explain3d-cli.ts`, explainer mount section of `src/broadcast-stage-host.ts`, `tests/explainer3d.test.ts`)*
1. Host integration: if `doc.explainer3d?.length`, force `aura-app` host; on mount create rigs; on each frame call `rig.update(t)` with visibility = `t ∈ [startSec−0.5, endSec+0.5]` (pre-roll for fades); dispose on teardown.
2. Each rig uses only public engine namespaces listed in Decision 9; all animation `f(t)`; no wall-clock.
3. `chain-reaction`: build pieces along path, bake with physics backend at mount; store per-piece pos/quat arrays at 120 Hz; `update(t)` lerps/slerps between samples. If backend missing → `validateExplainer3DBeat` error with install command.
4. Label nodes from rigs are returned by `labelNodes()` so `WP-2` label export includes them.
5. Camera: rigs expose `suggestedCamera(t)`; `storyboard` (WP-9) writes it into the shot's `camera` / `cameraPortrait` (independent portrait framing — never center-crop).
6. Edge cases: `assetKey` not in `src/aura-assets.ts` → validation error naming `aura3d assets resolve`; overlapping same-kind beats rejected.

### `WP-7`: Thumbnail Lab *(Wave 1 — owns `scripts/thumbnail-lab.ts`, layout additions in `scripts/thumbnail-compose.ts`, `tests/thumbnail-lab.test.ts`)*
1. Frames: `--at` list or auto-pick 3 frames maximizing dHash distance among shot mid-points.
2. Hooks: `--hooks` file, else `deriveHooks(doc)` (numbers + contrast words from dialogue/overlays, ≤ 4 words, uppercase), else `--llm-hooks` via Prism (5 hooks, JSON).
3. Compose 3 variants (distinct frame × layout × hook); vertical 1080×1920 with `--vertical`.
4. Checks per variant: evidence (Decision 13), legibility (downscale to 168 px wide; hook cap-height ≥ 9 px; WCAG contrast ≥ 4.5 vs sampled background under text box), lower-right 20 %×18 % clear of text, size < 2 MB, pairwise dHash Hamming ≥ 10.
5. Outputs + `contact.html` (side-by-side at 168/320/1280 px, desktop + mobile mock frames).

### `WP-8`: Source ingestion & launch film *(Wave 1 — owns `scripts/ingest-source.ts`, `src/director/launch-film.ts`, `tests/ingest-source.test.ts`)*
1. Implement §3.7 with `fetch` + `AbortController`; streaming size cap; README feature extraction (first 5 H2/H3 headings that aren't Install/License/Contributing, else first 5 bullets).
2. `buildLaunchFilmDocument`: apply `launch-day-reel` pack defaults (or `--style`), 6 beats, 20 s (9:16) / 30 s (16:9), overlays with `data`, `sourcePayload` stored.
3. Edge cases: private repo/404 → actionable error; rate-limited → suggest `GITHUB_TOKEN`; no README → tagline from description only.

### `WP-9`: Director brain — storyboard + pacing lint *(Wave 2 — owns `src/director/{concepts,hooks}.ts`, `scripts/storyboard.ts`, `scripts/pacing-lint.ts`, `tests/director.test.ts`)*
1. Sentence segmentation (abbrev-safe), merge into beats sized to the cadence band using `estimateSpeechDuration`.
2. Classify each beat; map to visual via active pack's `preferredOverlays` / `explainer3d` order, falling back to `CONCEPT_TO_VISUAL` defaults; extract data payloads (numbers → series/counter, countries → geo points from `world-110m` centroids, "X vs Y" → compare).
3. Beat 0: choose hook formula by first-beat concept (trend → divergence-gap, market → price-paradox, scale → scale-shock, geo → chokepoint-zoom, else meta-interrupt).
4. Write shots/overlays/explainer3d/dialogue skeleton (`dialogue` lines from sentences; real timing comes later from `audio-sync` + `repace`), then `autoPlaceFoley`. Single history push.
5. `--llm`: Prism chat with JSON schema `{ beats: [{ text, concept, visual, data? }] }`; validate; on any failure fall back to rules and print why.
6. Pacing lint per §3.6; `--strict` for CI use.

### `WP-10`: Localization *(Wave 2 — owns `scripts/localize.ts`, `tests/localize.test.ts`)*
1. Glossary-protected translation (mask numbers, units, `@`/URLs, proper nouns from `sourcePayload`/cast names) via Prism; `--dry-run` prints char counts + cost estimate.
2. Write per-locale docs; set `locale`; swap font tokens for CJK (`"PingFang SC","Noto Sans CJK"` system stacks), RTL flag for `ar`/`he` (caption alignment mirrored).
3. Print per-locale next steps (`audio-sync --voice <voiceMap[lang]>`, `readcheck`, `render`, `compose`), since locale timing differs.

### `WP-11`: Integration *(Wave 3 — owns `scripts/animation-scene.ts`, template `package.json`, `asset-licenses.md`, `packages/aura3d-mcp/src/{tools.ts,style-packs.data.ts}`, `tools/style-packs/sync.mjs`)*
1. Add verb arms delegating to each WP's `run*Verb(argv)`; extend help; `new --from-repo`; `thumbnail lab`.
2. Generate MCP data via `node tools/style-packs/sync.mjs`; register tools; add `--check` to the existing skills/derived-output check path if one aggregates generators (else leave standalone).
3. Licenses/attribution text.
4. End-to-end dry run on a fixture: `new --prompt … --full` → `style apply editorial-relief-map` → `storyboard --script fixtures/vancouver.txt` → `foley auto` → `lint` → `readcheck --preflight` → `validate` (coherence PASS).

### `WP-12`: Skill & docs *(Wave 3 — owns skill files + `docs/animation-studio/*` listed)*
1. Update SKILL.md (keep under existing length budget enforced by `pnpm check:skills`), add 3 references, update docs; "8-gate" → "9-gate" everywhere in the skill/docs.
2. `pnpm skills:sync && pnpm check:skills`.

---

## 6. UI/UX & Edge-Case Specifications

- **CLI output density:** tables with fixed-width columns; every verb supports `--json`; errors are one line + one fix hint.
- **Overlay visual states:** enter (0.35 s ease-out-expo), hold, exit (0.35 s); empty data → headline-only card; overflow → truncation with ellipsis *and* a readcheck `RC_TOO_SMALL`/collision surfaced rather than silent shrink below 28 px.
- **Dual aspect:** every overlay, caption preset, transition, and explainer3d rig is verified in both 16:9 and 9:16; portrait never center-crops (uses `portraitBox` / `cameraPortrait`).
- **Accessibility:** captions on by default for Shorts; WCAG 2.3.1 flash limits respected by `flash`/`glitch` transitions; palette contrast enforced at pack validation.
- **Design tokens:** reuse `editorial/src/design-tokens.ts` (`COLORS`, `FONT_DISPLAY`, `FONT_MONO`, easing curves); numbers in counters/charts use `font-variant-numeric: tabular-nums`.
- **3D:** Aura3D only (`@aura3d/engine` public namespaces). No Three.js anywhere.

---

## 7. Verification & Acceptance Checklist (`- [ ]`)

### Phase A — `CODE_COMPLETE_GO` Gate (Required)
- [ ] **File & Symbol Completeness:** every Section 4 file exists with the listed symbols; zero `TODO`/stub/placeholder in production paths; 24 style packs validate.
- [ ] **Template typecheck:** `pnpm --dir packages/create-aura3d/templates/animation-studio exec tsc --noEmit`
- [ ] **Editorial typecheck:** `pnpm --dir packages/create-aura3d/templates/animation-studio/editorial exec tsc --noEmit`
- [ ] **MCP typecheck:** `pnpm --filter @aura3d/mcp exec tsc --noEmit`
- [ ] **New unit tests:** `pnpm vitest run packages/create-aura3d/templates/animation-studio/tests/style-packs.test.ts packages/create-aura3d/templates/animation-studio/tests/readcheck.test.ts packages/create-aura3d/templates/animation-studio/tests/foley-score.test.ts packages/create-aura3d/templates/animation-studio/tests/explainer3d.test.ts packages/create-aura3d/templates/animation-studio/tests/thumbnail-lab.test.ts packages/create-aura3d/templates/animation-studio/tests/ingest-source.test.ts packages/create-aura3d/templates/animation-studio/tests/director.test.ts packages/create-aura3d/templates/animation-studio/tests/localize.test.ts packages/create-aura3d/templates/animation-studio/tests/explainer-overlays.test.ts` (covered by root `vitest.config` include glob L63)
- [ ] **Regression (unchanged must stay green):** `pnpm vitest run packages/create-aura3d/templates/animation-studio/tests/broadcast-pipeline.test.ts packages/create-aura3d/templates/animation-studio/tests/editorial-and-641.test.ts tests/unit/tools/animation-studio-gate-suite.test.ts tests/unit/tools/animation-studio-gates.test.ts tests/unit/create-aura3d/animation-studio-template.test.ts`
- [ ] **Derived outputs:** `node tools/style-packs/sync.mjs --check && pnpm skills:sync && pnpm check:skills`
- [ ] **Exclusivity scan:** `rg -n "from ['\"]three['\"]|@react-three|@remotion/three" packages/create-aura3d/templates/animation-studio --glob '!node_modules'` returns nothing.
- [ ] **Attribution scan:** `pnpm --dir packages/create-aura3d/templates/animation-studio scene style validate --all` passes (no channel names/handles).
- [ ] **Authoring dry run:** fixture flow in `WP-11` step 4 ends with `validate` → `coherence: PASS` and `readcheck --preflight` → `passed: true`.
- (Max 2 fix attempts per in-scope failure; pre-existing/flaky failures reported honestly with output.)

### Phase B — Live Acceptance (only when requested)
- [ ] Real-GPU (Daytona macOS Metal / remote NVIDIA) render of one `editorial-relief-map` 16:9 + one `flat-vector-cosmos` 9:16 episode → compose → `readcheck` exact → `mix` (procedural bed + auto foley) → `qc` with **9/9 gates green** and `realGpuProvenance` true.
- [ ] Style gallery: one hero still per pack per supported aspect, published on `aura3d.auraone.ai` via Cloudflare Pages (site-only fast lane).
- [ ] Thumbnail lab contact sheet reviewed at 168 px for both episodes.

---

## 8. Out of Scope & Guardrails

- **Explicitly out of scope (`Separate work`):** porting any `explainer-video` demo scene HTML; Three.js anything; edge-tts / OpenSpeaker; their Playwright screenshot renderer; their gallery site/i18n READMEs; YouTube channel imitation branding; new npm package or `@aura3d/cli` version bump (template + skill ship via the normal batched release); `apps/animation-studio-web` UI for style browsing (follow-up); paid `fal.ai` video (remains purged).
- **Execution invariants:** zero `AskQuestion` prompts, zero human sign-off gates, zero external LLM/Prism critic loops, zero local Docker; heavy browser/GPU work remote; all LLM calls via Kiro Prism with deterministic fallbacks; determinism (`f(t, seed)`) for every visual/audio generator; additive schema only.
