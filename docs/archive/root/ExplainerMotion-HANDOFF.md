# ExplainerMotion — Agent Handoff

**Repo:** `auraoneai/aura3d` (local `/Users/gurbakshchahal/platforms/A-LIVE/aura3d`), branch `main`
**Commit:** `9cd5d9a154` — "feat(animation-studio): ExplainerMotion …" (140 files, +27,965 / −236), pushed to `origin/main`
**Spec it implements:** [`ExplainerMotion-PRD.md`](ExplainerMotion-PRD.md) (WP-0 … WP-12)
**Template root (abbreviated `T/` below):** `packages/create-aura3d/templates/animation-studio/`

---

## 1. What this is

ExplainerMotion adds explainer-video tooling to the Aura3D Animation Studio template. It was
designed after auditing `doorlessai/explainer-video` (MIT, commit `54a75ec`). We re-implemented
its useful *ideas* natively in Aura3D/TypeScript/Remotion and rejected everything else:

| Taken (re-implemented, not copied) | Rejected |
| --- | --- |
| Style-pack schema idea → 24 original packs | All Three.js code and the 132 demo scene HTML files (Aura3D-only rule) |
| Readcheck text-collision/edge thresholds → QC gate 9 | YouTube channel names / "inspired by @…" branding |
| Python SFX + music-bed synthesis → pure TypeScript | Their demo images (EOX, NASA, Wikimedia) |
| Canvas charts/maps/sketch FX → frame-pure SVG Remotion overlays | edge-tts and the sponsored TTS adapter (narration stays on Kiro Prism) |
| Thumbnail A/B/C + evidence rules → `thumbnail lab` | Their Playwright screenshot renderer (ours is better) |
| Repo ingestion → `new --from-repo` | |
| Director/retention playbook → `storyboard` + `lint` + skill reference | |

Things the source can't do that we added: Aura3D-native 3D explainer beats, localized episode
variants, MCP tools, and freshness/aspect checks on the text-safety gate.

Every new command edits the same `dist/scene/working.document.json` (or `$AURA_DOCUMENT`) and is
undoable with `pnpm scene undo`. `aura3d animation scene <verb>` == `pnpm scene <verb>`.

---

## 2. Features and where they live

### 2.1 Schema (WP-0) — `T/src/episode-document.ts`, mirrored in `T/editorial/src/types.ts`
All additions are optional, so older documents still validate.
- New types: `StylePackCategory`, `CaptionPresetId` (8), `TransitionStyleId` (10), `ScoreBedId` (8),
  `FoleySfxId` (16), `FoleyTrigger`, `SoundEvent`, `ExplainerOverlayKind` (21) + `EXPLAINER_OVERLAY_KINDS`,
  `OverlayDataPayload` (11 data types) + `EXPLAINER_KIND_DATA_TYPES`, `NormalizedBox`, `FontToken`,
  `StylePalette`, `StyleTypography`, `ThumbnailLayoutId` (7), `Explainer3DKind` (9) + `Explainer3DParams`
  + `Explainer3DBeat`, `SourcePayload`.
- New fields:
  - `EditorialOverlayCard`: `data`, `box`, `portraitBox`.
  - `EditorialSpec`: `captionPreset`, `beatPunch`, `palette`, `typography`; `transitionStyle` widened.
  - `BroadcastAudioSpec`: `proceduralBed`, `foley`.
  - `ThumbnailSpec`: `hooks`, `layouts`, `vertical`.
  - `EpisodeDocument`: `stylePackId`, `soundEvents`, `explainer3d`, `locale`, `sourcePayload`.
  - `Aura3DPlateManifest`: `labelBoxesPath`.
- `validateExplainerMotionFields()` is called from `validateEpisodeDocumentShape`. It checks payload↔kind,
  box ranges, sound-event times, 3D beat windows and overlaps, and the BCP-47 locale.
- `T/src/animation-episode-validator.ts`: the coherence validator now accepts the 21 overlay kinds and
  the 10 transitions.

### 2.2 Style packs (WP-1)
- `T/style-packs/*.json`: 24 packs (schema `aura3d.style-pack/1.0`). Each sets palette, typography,
  set template and post pass, camera grammar, caption preset, transition, preferred overlays, 3D kinds,
  score bed, Foley trigger map, a 6-beat shot grammar, pacing rules and thumbnail layouts.
  - Ids: `before-after-split`, `chain-reaction`, `chalkboard-logic`, `city-scale-compare`,
    `countdown-bar-race`, `data-skyline`, `editorial-relief-map`, `engineering-cutaway`,
    `flat-vector-cosmos`, `flight-radar-replay`, `halftone-editorial`, `isometric-case-room`,
    `kinetic-type-poster`, `launch-day-reel`, `noir-dossier`, `orbital-network`, `paper-storybook`,
    `product-turntable`, `quiz-countdown`, `receipt-unroll`, `silicon-descent`, `spatial-saas-tour`,
    `tungsten-docu-essay`, `war-room-campaign`.
- `T/src/style-pack.ts`:
  - Loading and checks: `loadStylePacks`, `validateStylePack` (hex colours, ink/paper WCAG ≥ 4.5,
    enums, and a forbidden-attribution regex `/@handle|inspired by|subscribers/i`).
  - `applyStylePack(doc, pack, {keepSet, keepEditorial, keepAudio})`:
    - It is pure and idempotent, and never touches cast, shots, dialogue or blocking.
    - It keeps a user-chosen composition when that composition already fits the document's aspect.
- `T/scripts/style-pack-cli.ts`: `style list|show|apply|validate`.

### 2.3 Director brain (WP-9)
- `T/src/director/concepts.ts`: `classifyBeat` sorts a beat into 11 concept types (trend, compare,
  geo, layers, software, scale, timeline, quote, …). Also `CONCEPT_TO_VISUAL`, `extractOverlayData`,
  and an embedded country/city centroid table.
- `T/src/director/hooks.ts`: 6 opening-hook formulas (price-paradox, divergence-gap, myth-redaction,
  scale-shock, chokepoint-zoom, meta-interrupt).
- `T/scripts/storyboard.ts`: `storyboard --script <f> [--style] [--format short|long-form] [--llm] [--dry-run]`.
  - Turns a script into contiguous shots with portrait framing, overlays with data, 3D beats, a
    dialogue skeleton and sound events.
  - `--llm` goes through Kiro Prism, with a rule-based fallback.
- `T/scripts/pacing-lint.ts`: `lint [--strict]`, advisories RL001–RL012. Advisories never block QC.

### 2.4 Explainer overlay kit + captions/transitions (WP-4, WP-5) — `T/editorial/src/components/`
- `explainer/`: all 21 kinds rendered as frame-pure SVG/React. Every text node carries a `data-rc`
  role for readcheck.
  - `charts.tsx`: line, bar, bar-race, donut, counter.
  - `maps.tsx`: map-route, map-pin.
  - `diagrams.tsx`: flow, iso-stack, timeline, compare-split.
  - `editorial-marks.tsx`: highlighter, stamp, strike, quote, receipt, window-terminal.
  - `sketch.tsx`: sketch-circle, red-yarn, polaroid, halftone-panel.
  - Pure helpers live in `geo.ts` and `layout.ts`; `index.ts` exports `renderExplainerOverlay`.
- `T/editorial/src/data/world-110m.json`: Natural Earth 1:110m land (public domain), plus a country list.
- `captions/CaptionPresets.tsx` (`CaptionLayer`, 7 presets) with `caption-logic.ts`.
- `transitions/Transitions.tsx` (7 new transitions, flash ≤ 0.6 opacity and ≤ 2/s) with
  `transition-logic.ts`, and `BeatPunch.tsx`.
- `KineticOverlays.tsx`: `OverlayDeck` now dispatches explainer kinds, and the existing cards carry `data-rc`.
- `design-tokens.ts`: `FONT_TOKENS`, `resolvePalette`, `resolveFonts`, `resolveEditorialStyle`.
- Scenes wired up: `DocMaster16x9`, `ShortsVertical`, `EpisodeCut`, `Data15`. Output is unchanged for
  documents without the new fields.
- `T/scripts/compose-editorial.ts`: `buildCompositionProps` forwards `captionPreset`, `beatPunch`,
  `palette`, `typography` and `soundEvents`.

### 2.5 3D explainer beats (WP-6) — `T/src/explainer3d/`
- Nine kinds:
  - `globe-arcs`: `world.planet` + `lines.fat` + labels.
  - `data-columns`: `charts.dataBars3D`.
  - `cutaway`: `clipping`.
  - `exploded-view`: per-part model offsets.
  - `scale-stack`: `instances`.
  - `chain-reaction`: physics baked once at 1/120 s, then sampled by time, so seeking and parallel renders stay deterministic.
  - `monument-type`: `text3D`.
  - `label-leaders`: labels with leader lines.
  - `terrain-route`: `world.terrainDem`.
- `math.ts` and `validate.ts` are engine-free and unit-tested. `index.ts` exports
  `createExplainer3DRig` (async), `planExplainer3DBeats` and `bindExplainer3DPlan`.
- `T/src/broadcast-stage-host.ts` mounts the rigs and exports `collectProjectedLabelBoxes(t)`.
- `T/src/scene-player.ts`: having any `explainer3d` beat forces the `aura-app` host.
- `T/scripts/render-live.ts` writes `label-boxes.json` and sets `labelBoxesPath`.
  `T/scripts/render-parallel.ts` merges shard label boxes (`mergeSliceLabelBoxes`).
- `T/scripts/explain3d-cli.ts`: `explain3d add|list|remove`.

### 2.6 Procedural Foley and score (WP-3) — `T/src/audio/`
- `foley-synth.ts`: 16 SFX, 48 kHz stereo, seeded, peak −1 dBFS.
- `score-beds.ts`: 8 beds, low-passed at 4 kHz with a speech dip and loop crossfade (a 60 s bed takes about 0.15–0.4 s to render).
- `foley-auto.ts`: `autoPlaceFoley` places cues from cuts, chapters, overlays, 3D beats and punches.
  Cues are ≥ 0.25 s apart, ≤ 1 per 0.6 s, and resolved by priority.
- `prng.ts`: `mulberry32`, `hashSeed`.
- `T/scripts/foley.ts`: `foley auto|add|list|clear|render-bank` and `bed --procedural <id>`.
- `T/scripts/mix-broadcast.ts`: SFX bus (`sfxClips`, ducked −4 dB under speech); procedural bed fallback.
- `T/scripts/audio-prism.ts`:
  - `--procedural-bed <id>` writes the bed with provenance `source: "procedural"`, which counts as rights-clean.
  - Unknown flags and `--help` no longer fall through to a paid synthesis.

### 2.7 Text-safety readcheck + QC gate 9 (WP-2)
- `T/src/readcheck/core.ts`: rules are the 14 px edge pad, safe zones (16:9 x96–1824/y72–988;
  9:16 x72–1008/y140–1700), the Shorts right rail, a 28 px minimum height, and a collision limit of
  > 32 % of the smaller box. Also `textFingerprint(doc)`.
- `T/scripts/readcheck.ts`: `readcheck [--preflight] [--aspect] [--samples] [--json]` writes `dist/episodes/qc/readcheck.json`.
  - Exact mode measures real Remotion DOM boxes (via `T/editorial/scripts/readcheck-probe.ts` +
    `ReadcheckProbe.tsx`) and 3D label boxes.
  - Preflight uses font-advance estimates.
- `T/scripts/qc-broadcast.ts`: schema `aura3d.broadcast-qc/1.1`, with 9 gates and pacing `advisories`.
  - The `textSafety` gate requires an exact, passing report that matches the episode id and text
    fingerprint and covers the video's aspect.
  - `--readcheck <json>` and `--allow-missing-readcheck` are available.
- Studio UI: `T/studio/src/state/types.ts` and `EditorialPanel.tsx` show gate 9.

### 2.8 Thumbnail lab, launch films, localization (WP-7, WP-8, WP-10)
- `T/scripts/thumbnail-lab.ts`: `thumbnail lab [--hooks|--llm-hooks] [--at] [--layouts] [--vertical]`.
  - Produces 3 variants plus a contact sheet at 168/320/1280 px.
  - Checks:
    - Evidence: a hook with a number not found in the script is marked `unsupported-claim`.
    - 168 px legibility and WCAG contrast.
    - A clear bottom-right corner and size < 2 MB.
    - A dHash distinctness check between variants.
  - `thumbnail-compose.ts` gained `layoutId` support.
- `T/scripts/ingest-source.ts`: GitHub, local directory or HTTPS URL.
  - HTTPS only, ≤ 3 redirects, 8 s timeout, 2 MB cap.
  - Private and loopback hosts are refused, and auth headers are dropped on cross-host redirects.
- `T/src/director/launch-film.ts`: `buildLaunchFilmDocument` builds a 6-beat launch film; `scene new --from-repo <x>`.
- `T/scripts/localize.ts`: `localize --lang es,ja [--voice-map] [--dry-run]`.
  - Translates via Prism while masking numbers, units, URLs and names.
  - Writes `dist/scene/locales/<lang>.document.json`.

### 2.9 Integration, MCP, tooling (WP-11)
- `T/scripts/animation-scene.ts` gained these verbs: `style`, `storyboard`, `lint`, `readcheck`,
  `foley`, `bed`, `explain3d`, `localize`, `overlay add`, `new --from-repo`, `thumbnail lab`.
  - `editorial set` gained `--caption-preset`, `--beat-punch` and the new transitions.
  - `editorial overlay` gained `--data`, `--box` and `--portrait-box`.
  - `audio-sync` forwards `--procedural-bed`.
- `T/scripts/lib/doc-store.ts`: shared load/save/undo helpers (honours `AURA_DOCUMENT`).
- `T/package.json` scripts: `scene:readcheck`, `scene:lint`, `broadcast:foley`, `broadcast:thumbnail-lab`.
- `T/tsconfig.explainer.json`: scoped typecheck for the new modules. `T/tsconfig.json` excludes the
  engine-bound 3D rigs.
- `@aura3d/mcp`:
  - `packages/aura3d-mcp/src/tools.ts` adds `animation_style_packs_list`, `animation_style_pack_get`
    and `animation_explainer_catalog`.
  - The data is in `packages/aura3d-mcp/src/style-packs.data.ts`, generated by `tools/style-packs/sync.mjs [--check]`.
- `T/asset-licenses.md`: MIT credit for the ported algorithms and the Natural Earth PD credit.

---

## 3. All Markdown docs (read these)

| Doc | Purpose |
| --- | --- |
| [`ExplainerMotion-PRD.md`](ExplainerMotion-PRD.md) | The full spec: decisions, schemas, file-by-file plan, WP-0..12, acceptance checklist |
| [`docs/animation-studio/explainer-motion.md`](docs/animation-studio/explainer-motion.md) | **User guide** for every new verb, with an end-to-end example |
| [`docs/animation-studio/quality-and-limitations.md`](docs/animation-studio/quality-and-limitations.md) | New "Broadcast QC — 9 gates" section (gate 9 rules and limits) |
| [`docs/animation-studio/README.md`](docs/animation-studio/README.md) | Studio overview; now links to ExplainerMotion |
| [`packages/aura3d-cli/skills/aura3d-animation-studio/SKILL.md`](packages/aura3d-cli/skills/aura3d-animation-studio/SKILL.md) | Canonical agent skill (step 5 ExplainerMotion, 9-gate QC, thumbnail lab) |
| [`…/references/explainer-director.md`](packages/aura3d-cli/skills/aura3d-animation-studio/references/explainer-director.md) | Director doctrine: brief test, no-text test, type budget, hook formulas, concept→visual table, RL codes |
| [`…/references/style-packs.md`](packages/aura3d-cli/skills/aura3d-animation-studio/references/style-packs.md) | Catalog table of the 24 packs and how to pick one |
| [`…/references/foley-and-score.md`](packages/aura3d-cli/skills/aura3d-animation-studio/references/foley-and-score.md) | SFX ids and gains, score beds, mixing behaviour |
| [`…/references/shot-looks.md`](packages/aura3d-cli/skills/aura3d-animation-studio/references/shot-looks.md) | Pre-existing look-continuity reference (unchanged) |
| [`packages/create-aura3d/templates/animation-studio/style-packs/README.md`](packages/create-aura3d/templates/animation-studio/style-packs/README.md) | How to author a pack: schema and naming/attribution policy |
| [`packages/create-aura3d/templates/animation-studio/asset-licenses.md`](packages/create-aura3d/templates/animation-studio/asset-licenses.md) | MIT attribution for ported algorithms; Natural Earth PD credit |
| [`AnimationFactory-PRD.md`](AnimationFactory-PRD.md) | Prior PRD for the base Animation & YouTube Broadcast Factory this builds on |
| [`docs/animation-studio/guide.md`](docs/animation-studio/guide.md), [`docs/workflows/animation-episode-production.md`](docs/workflows/animation-episode-production.md) | Pre-existing studio guide and episode workflow (unchanged) |

The skill files are mirrored by `pnpm skills:sync` into `packages/create-aura3d/skills/`,
`.agents/skills/`, `.claude/skills/` and `.cursor/skills/`. **Edit only the
`packages/aura3d-cli/skills/` copy.**

---

## 4. How to run and verify

Run the CLI from the **repo root**, because bare `tsx` inside the template picks up a stale engine `dist`:

```sh
pnpm exec tsx --tsconfig tsconfig.base.json packages/create-aura3d/templates/animation-studio/scripts/animation-scene.ts <verb> ...
```

Authoring smoke test (no GPU, no network):
`new --prompt "…" --full` → `style apply editorial-relief-map` →
`storyboard --script T/tests/fixtures/explainer-vancouver.txt --format long-form` → `foley auto --replace`
→ `lint` → `readcheck --preflight --aspect both` → `explain3d add …` → `validate`. This ends in `coherence: PASS`.

Checks (all green at `9cd5d9a154`):

```sh
(cd T && npx tsc -p tsconfig.explainer.json && npx tsc --noEmit -p tsconfig.json)
(cd T/editorial && npx tsc --noEmit -p .)
node tools/style-packs/sync.mjs --check
pnpm vitest run T/tests tests/unit/tools/animation-studio-gate-suite.test.ts tests/unit/tools/animation-studio-gates.test.ts \
  tests/unit/create-aura3d tests/unit/tools/animation-studio-clean-room.test.ts tests/unit/aura3d-mcp \
  tests/unit/animation/animation-studio-building-blocks.test.ts      # 472 tests, 39 files
```

New test files: `T/tests/{style-packs,director,readcheck,foley-score,explainer-overlays,explainer3d,thumbnail-lab,ingest-source,localize}.test.ts`,
plus additions to `tests/unit/aura3d-mcp/{tools,protocol}.test.ts`. The fixture `T/tests/fixtures/explainer-vancouver.txt` is
force-added because the repo `.gitignore` ignores `fixtures/`.

---

## 5. Known limits and open items

1. **Nothing has been rendered on a real GPU or in a browser yet.** Overlays, transitions, 3D rigs and exact
   readcheck have only unit or type-level proof. PRD Phase B is still open:
   - Daytona/remote real-GPU render of one `editorial-relief-map` 16:9 episode and one `flat-vector-cosmos` 9:16 episode.
   - Then compose → exact `readcheck` → `mix` → `qc` with 9/9 gates.
   - A per-pack style gallery on Cloudflare Pages.
2. **`scene qc` now fails without a fresh exact readcheck.** This is by design. Run `scene readcheck` after `compose`, or pass `--allow-missing-readcheck`.
3. **Exact readcheck needs headless Chrome** plus `@remotion/bundler` and `@remotion/renderer` (pinned 4.0.543 in
   `T/editorial/package.json`). Run it on the remote render host. Preflight mode is an estimate only.
4. **Labels are not in the plate pixels.** Engine `labels.*` are DOM overlays, so the canvas capture
   doesn't contain them; `label-boxes.json` records where they would sit. Text baked into geometry (`monument-type`) isn't measured as text.
5. **Storyboard never auto-places some kinds:** `cutaway` and `exploded-view` need a real asset key, and
   `polaroid` and `halftone-panel` need an image. Add these manually.
6. **Localization:** CJK font stacks and the RTL alignment flag are written to a `<lang>.locale.json`
   sidecar. The editorial layer does not yet read `doc.locale` automatically.
7. **Parameter meanings chosen during implementation** (documented in `T/src/explainer3d/types.ts`):
   - chain-reaction `triggerAtSec` is relative to the beat start.
   - `pieceSize` is `[w, h, thickness]`.
   - terrain-route points are in 0..1 tile coordinates.
   - label-leaders `worldPos` is relative to the beat anchor.
   - arc `altitude` is a fraction of the planet radius.
8. **Not part of this work:**
   - Another session is doing a docs reorganisation in the same checkout (staged `docs/archive/*` renames, a root
     `package.json` `check:doc-surface` script, 59 stale skill mirrors). None of it is in `9cd5d9a154`.
   - The pre-existing `pnpm-lock.yaml` modification was also left alone.
