# Aura3D Animation Studio Template

This template demonstrates a compact animation production workspace on top of the
AuraVoice-to-Aura3D prompt-animation contract.

It uses:

- `compilePromptEpisodePlan(...)` for prompt-to-episode planning.
- Optional typed GLB characters from `./src/aura-assets` with primitive runtime fallbacks until assets are added.
- `createShotPlaybackPlan(...)` plus `installShotPlayback(...)` so `app.onFrame` updates nodes without recreating the app.
- `createAuraVoiceBridgePackage(...)`, `validateAuraVoiceBridgePackage(...)`, `collectPromptAnimationEvidence(...)`, and `evaluatePromptAnimationPublishReadiness(...)` for source-level AuraVoice/Aura3D handoff declarations.
- Caption HUD and caption timing proof metadata.
- Render queue metadata and three deterministic screenshot fixture records.
- Child-safe, reduced-motion, and high-contrast accessibility proof defaults.
- Primitive-mouth and typed-GLB viseme examples.
- Phoneme/viseme/dub source proof metadata for stable shot, storyboard, caption, line, and word timing ids.
- A source-level studio panel with shot, dialogue, and render timeline tracks.
- Asset library slot metadata for required characters and optional props.
- Render pipeline metadata that agents can inspect before running full browser evidence.
- Template-local episode package scripts that write a deterministic `dist/episodes/moon-garden-001` review folder.

Replace primitive characters with typed GLB assets by running:

```bash
npx @aura3d/cli@latest assets add ./assets/miko.glb --name miko
npx @aura3d/cli@latest assets add ./assets/luma.glb --name luma
npx @aura3d/cli@latest assets validate-animation
```

Then import `assets.miko` and `assets.luma` from `src/aura-assets.ts` and pass them to `model(assets.miko)` and `model(assets.luma)`.

The GLB path must keep typed assets:

```ts
import { model } from "@aura3d/engine";
import { assets } from "./aura-assets";

model(assets.miko);
```

Do not replace this with a string asset id or a raw loader.

This scaffold intentionally does not claim publish readiness from source alone.
Before closing build, route, asset, screenshot, render, or visual-quality gates,
archive the matching `npm run build`, `assets validate-animation`, browser
evidence, screenshot hashes, render outputs, and human or automated review
artifacts.

## Episode package scripts

The template includes the 1.1 Animation Studio command lane:

```bash
npm run episode:plan
npm run episode:preview
npm run episode:render
npm run episode:package
npm run episode:review
npm run episode:verify
```

The package is written to:

```text
dist/episodes/moon-garden-001/
  thumbnail.png
  captions.vtt
  captions.srt
  metadata.json
  route-proof.json
  asset-provenance.json
  render-manifest.json
  visual-acceptance.json
  review-package.md
```

If no browser video encoder adapter is available, `episode:render` writes
`episode.png-sequence-fallback.json` and deterministic PNG frame placeholders
under `frames/`. That fallback proves the package/review workflow, but it is not
publish-ready animation video evidence. A release build must attach a real
WebM/MP4 encoder, use typed character/set assets, and pass human visual review
before claiming the episode is ready to publish.

## ExplainerMotion (explainer videos)

The Scene-Tool CLI (`npm run scene -- <verb>` or `aura3d animation scene <verb>`) also
builds explainer videos. Every verb edits `dist/scene/working.document.json` (or
`$AURA_DOCUMENT`) and `scene undo` reverts it.

```bash
npm run scene -- new --prompt "Why Vancouver builds up" --full
npm run scene -- style apply editorial-relief-map     # 24 packs in style-packs/
npm run scene -- storyboard --script narration.txt --format long-form
npm run scene -- foley auto --replace                 # $0 procedural Foley (16 SFX; `foley contact` adds 6 contact sounds)
npm run scene -- lint                                 # pacing advisories RL001-RL012
npm run scene -- readcheck --preflight --aspect both  # text-safety estimate
npm run scene -- validate
```

Other verbs: `overlay add` (21 data, map and editorial overlay kinds), `explain3d
add|list|remove` (9 Aura3D 3D explainer beat kinds), `bed --procedural <id>` (8 score
beds), `localize --lang es,ja`, `new --from-repo <owner/repo|url|dir>` and `thumbnail lab`.
After `compose`, run `readcheck` without `--preflight` (needs headless Chrome): broadcast
QC gate 9 (`textSafety`) fails without an exact, current readcheck report.

Full guide: [docs/animation-studio/explainer-motion.md](https://github.com/auraoneai/aura3d/blob/main/docs/animation-studio/explainer-motion.md).
Pack authoring rules are in [style-packs/README.md](style-packs/README.md); credits for
ported algorithms and map data are in [asset-licenses.md](asset-licenses.md).
