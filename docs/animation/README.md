# Aura3D animation

This is the entry doc for character animation and for the Animation & YouTube Broadcast Factory. It maps what exists in the code today, where it lives, and which doc to read next.

Aura3D animation has three layers:

| Layer | Where | What it gives you |
| --- | --- | --- |
| Runtime primitives | `@aura3d/engine/animation` (source `packages/animation`, also published as `@aura3d/animation`) | Tracks, clips, mixers, layers, skeletons and skinning palettes, blend trees, state machines, root motion, retargeting, IK solvers, foot IK and foot lock, spring bones, inertialized transitions, motion matching, active ragdoll, ARKit/VRM/Oculus face rigs, humanoid motion import |
| App runtime | `@aura3d/engine` root | `model(assets.x)` nodes that play clips by name, the node `animation` API (layers, root motion, `addClipsFrom` retargeting, IK, sockets), `createAnimationController`, morph targets and visemes, the `animation` namespace for prompt-animation contracts |
| Production templates and CLI | `create-aura3d` templates and the `aura3d animation` commands | Prompt-to-episode contract examples, and the `animation-studio` factory that renders, composites, masters, checks and uploads an episode |

Audio is a neighbour: see [docs/audio/README.md](../audio/README.md).

## Character animation docs

| Doc | Covers |
| --- | --- |
| [concepts/animation.md](../concepts/animation.md) | The package boundary and current limits |
| [api/animation-root.md](../api/animation-root.md) | Layers, root motion, retargeting and IK on a `model(...)` node |
| [api/animation-runtime-events.md](../api/animation-runtime-events.md) | `createAnimationController`, clip events into gameplay, viseme and blendshape sync |
| [api/humanoid-motion.md](../api/humanoid-motion.md) | Humanoid clip import, `createHumanoidAnimator`, the engine behind `animation import` / `animation generate` |
| [api/skinned-actors.md](../api/skinned-actors.md) | `cloneSkinned` actors drawn through `attachRootRenderSource` |
| [api/character-assembly.md](../api/character-assembly.md) | Body plus parts plans (`assets assemble-character`, `characterAssembly`) |
| [controllers.md](controllers.md) | The package `AnimationController` versus the engine `createAnimationController` |
| [believable-motion.md](believable-motion.md) | Inertialized transitions, foot IK and foot lock, spring bones, event tracks, morph targets |
| [runtime-support.md](runtime-support.md) | What the runtime supports and what evidence a claim needs |
| [timeline-editor-integration.md](timeline-editor-integration.md) | Clip timelines and the `@aura3d/engine/editor-runtime` timeline model |
| [external-character-corpus.md](external-character-corpus.md) | The checked character fixtures |
| [rendering/animation.md](../rendering/animation.md) | Rendered-pixel proof for named clip playback |

The agent skill for this area is `aura3d-character-animation` (`packages/aura3d-cli/skills/aura3d-character-animation/SKILL.md`).

A minimal clip on a typed GLB, with names taken from the asset's inspected metadata:

```ts
import { createAuraApp, lights, model, scene } from "@aura3d/engine";
import { assets } from "./aura-assets";

const app = createAuraApp("#app", {
  scene: scene().add(model(assets.robot).runtime({ id: "robot" })).add(lights.studio())
});
await app.ready();
app.nodes.require("robot").play("Run", { loop: true, crossFade: 0.2 });
```

Get clip, bone and morph names from `npx @aura3d/cli@latest assets inspect ./robot.glb --animation --skeleton --morphs` or `aura3d animation inspect-clips ./robot.glb`. Do not guess them.

## Sequencing motion in code: `timeline`

`timeline.sequence` places items relative to each other instead of by absolute seconds, and `timeline.ease` evaluates a named
ease. Both are pure functions of time, so the same frame always gives the same value.

```ts
import { createAuraApp, primitives, scene, timeline } from "@aura3d/engine";

const intro = timeline.sequence([
  { id: "rise", duration: 1, ease: "back.out" },
  { id: "turn", duration: 2, at: "-=0.5", ease: "power2.inOut" } // starts half a second before "rise" ends
]);

const app = createAuraApp("#app", {
  scene: scene().add(primitives.box({ name: "logo" }).runtime({ id: "logo" }))
});
app.onFrame(({ time }) => {
  const logo = app.nodes.get("logo");
  logo?.setPosition(0, intro.progress("rise", time) - 1, 0);
  logo?.setRotation(0, intro.progress("turn", time) * Math.PI, 0);
});
```

`at` takes seconds, `"<"` or `">"` (start or end of the previous item), `"+=x"` or `"-=x"`, or a label. Items can hold
`children` and a `stagger` for many instances (`progress(id, time, index)`). Eases: `linear`, `power1` to `power4` and `sine`,
`back.out`, `elastic.out`, `expo.out`, `steps(n)` and `cubic-bezier(...)`.

## The animation and broadcast factory

### The four animation templates

All four templates scaffold with `npx create-aura3d@latest <dir> --template <name>`. They share the prompt-animation contract `auravoice-aura3d-prompt-animation/v1` from `@aura3d/engine`.

| Template | What it is | Scripts beyond `dev` / `build` / `test` |
| --- | --- | --- |
| `animation-studio` | The production factory. A coding agent edits one validated `EpisodeDocument` through the Scene-Tool CLI, then renders, composites, mixes, checks and uploads it. | `scene`, `episode:render-3d`, `editorial:compose`, `broadcast:audio`, `broadcast:mix`, `broadcast:qc`, `broadcast:thumbnail`, `broadcast:publish`, `studio`, `scene:determinism` and more |
| `prompt-animation-channel` | A one-route contract example. `compilePromptEpisodePlan` builds the plan; `createShotPlaybackPlan` + `installShotPlayback` play it in one `createAuraApp`; `render-plan.ts` builds the AuraVoice bridge package and evidence. | none (`test:browser` runs remotely) |
| `animation-channel` | The same contract example plus a deterministic review frame at `/?sampleTime=24` (`src/sample-episode-visual.ts`), with typed robot GLBs already admitted. Rejected 2.5D and puppet experiments sit in `src/experimental/` as negative fixtures. | `test:negative-failed-puppets` |
| `episode-builder` | The same contract example plus a format picker (short-form, standard, series pilot, educational, music video) and wizard state (`src/builder.ts`). | none |

The three contract examples do not render video files. They show the plan, playback and evidence APIs in a browser route. Start new episode work in `animation-studio`.

### The `aura3d animation` commands

`aura3d animation` has two kinds of verbs. Full flags are in [api/cli-reference.md](../api/cli-reference.md).

Verbs that run in the CLI itself:

| Command | What it does |
| --- | --- |
| `aura3d animation import <src> --onto rigged.glb --out hero.glb` | Retargets `.bvh`, `.fbx`, `.glb` clips or HY-Motion `motion.json` onto a rigged humanoid GLB as glTF animation clips, checks each clip, then runs the skin check on the output. |
| `aura3d animation generate "<prompt>" --onto rigged.glb --out hero.glb` | Text-to-motion on fal.ai (HY-Motion, paid, `--dry-run` prints the estimate), then retargets through `animation import`. |
| `aura3d animation inspect-clips <model.glb>` | Prints clip duration, channels and root motion as JSON. |
| `aura3d animation validate-hero <model.glb>` | Checks a character GLB against the `hero-character` or `template-hero` profile. |

Verbs that run an npm script of the current project (`ANIMATION_SCRIPT_BY_VERB` in `packages/aura3d-cli/src/cli-help.ts`). They forward every later argument, and `--dry-run` prints the resolved command as JSON instead of running it:

| Command | Runs script |
| --- | --- |
| `aura3d animation scene <verb>` | `scene` (the `animation-studio` Scene-Tool CLI) |
| `aura3d animation render` | `scene render` |
| `aura3d animation plan` / `preview` / `package` / `review` / `verify` | none: exit 2 and name the replacement (`scene new`, `scene render --range 0-6`, `scene compose` + `scene mix`, `scene qc`, `scene validate` + `scene qc`) |

`aura3d animation scene <verb>` is the full Scene-Tool CLI in an `animation-studio` project; the shorthand verbs above only point at it.

### Scene-Tool verbs (`animation-studio`)

`pnpm scene <verb>` and `aura3d animation scene <verb>` run `scripts/animation-scene.ts`. Every editing verb loads `dist/scene/working.document.json` (or `AURA_DOCUMENT`), applies one validated edit and saves it; `undo` steps back.

| Group | Verbs |
| --- | --- |
| Author | `new --prompt "..." [--full]`, `show`, `validate`, `undo`, `set <templateId>`, `set-look`, `cast add`, `prop add`, `scale`, `block`, `camera`, `gesture`, `dress`, `clear-props`, `shot add/remove/retime`, `dialogue`, `retime` |
| Audio clock | `audio-sync` (narration and music through Kiro Prism; needs `PRISM_API_KEY` unless `--dry-run`), `repace` (re-times shots to the spoken beats) |
| Editorial | `editorial set`, `editorial overlay`, `editorial cutaway`, `editorial fetch-cutaway` |
| ExplainerMotion | `style list/show/apply/validate`, `storyboard --script <file>`, `lint`, `readcheck`, `foley auto/add/list/clear/render-bank`, `bed --procedural <id>`, `explain3d add/list/remove`, `localize --lang <tags>`, `overlay add --kind <kind> --data <json>`, `new --from-repo <owner/repo\|url\|dir>`, `thumbnail lab` |
| Output | `render`, `compose`, `mix`, `qc`, `thumbnail`, `publish` |

The ExplainerMotion verbs add explainer-video tooling to the same document: 24 style packs, a script-to-shots storyboard, 21 data, map and editorial overlay kinds, 9 Aura3D 3D explainer beat kinds, procedural Foley (16 SFX) and score beds (8), a text-safety check, an A/B/C thumbnail lab, launch films from a repository and localized variants. See [animation-studio/explainer-motion.md](../animation-studio/explainer-motion.md).

Built-in sets: `studio`, `garage`, `office`, `kitchen`, `moon-garden`, `space-station`, `meadow`, `cosmic-stage`, `history-diorama`, `broadcast-desk`. `set-look --post` takes `none`, `kodak-2383`, `tungsten-500t`, `edinburgh-35mm`, `engraving-hatch`, `painted-valley`, `oil-paint`, `watercolour` or `moebius-ink`.

### Render, composite, master, QC, upload

Each output verb wraps one script in the template's `scripts/` folder. Paths are relative to the project.

1. **Audio (optional).** `scene audio-sync` runs `audio-prism.ts`. It writes `dist/episodes/audio/beat-sheet.json` and updates dialogue timing and `duration` in the document, so audio sets the clock. `mix` and the audio QC gates need this beat sheet. Without it, a render is silent.
2. **Render.** `scene render` runs `render-live.ts`, or `render-parallel.ts` with `--parallel N`, which splits the episode at shot boundaries and joins the slices with FFmpeg. Headless Chromium captures the episode route and streams frames into FFmpeg. Output goes to `dist/episodes/scene/` by default: `episode-3d.mp4` and/or `.webm`, `captions.vtt`, `captions.srt`, stills, and `plate-manifest.json` (with `--export-plates`). Quality is `preview` unless `AURA_QUALITY=final`. A `final` render refuses software GPUs (SwiftShader, llvmpipe) unless `--allow-swiftshader` is passed. The render server resolves the engine from the Aura3D monorepo checkout, so run renders inside the monorepo.
3. **Composite.** `scene compose` runs `compose-editorial.ts`. It reads the plate manifest for each aspect ratio and renders plates first if they are missing. It then renders a Remotion composition from the template's `editorial/` project (`EpisodeCut`, `ShortsVertical`, `DocMaster16x9`, `Demo30`, `Trailer15`, `Hero3D12`, `Data15`, `Portrait12` or `Voice20`) to `dist/episodes/editorial/<composition>-<16x9|9x16>.mp4`, checks it with ffprobe, and writes `editorial-summary.json`.
4. **Master.** `scene mix` runs `mix-broadcast.ts`. It mixes speech stems and an optional music bed from the beat sheet at 48 kHz stereo (falling back to the document's procedural bed when the beat sheet has none), adds the document's Foley `soundEvents` on an SFX bus ducked 4 dB under speech, ducks the music under speech, and masters to a loudness target (defaults `-14` LUFS and `-1.0` dBTP, overridable). With `--video <mp4>` it muxes the master onto that video as `dist/episodes/broadcast/episode-master.mp4`. Without `--video` it writes only `master.wav` and `mix-report.json`.
5. **QC.** `scene qc` runs `qc-broadcast.ts` on `dist/episodes/broadcast/` (or `--dir`). It finds the MP4, runs eleven gates and writes `qc.json` (`aura3d.broadcast-qc/1.2`). The gates are stream format, real-GPU provenance from the plate manifest, dHash motion between sampled frames, loudness, A/V sync, WCAG flash safety, the paid-tier rights flag in the beat sheet (a procedural bed counts as rights-clean), captions with shot variety, `textSafety`, `slopLint` (floor rules of `scene slop`) and `slideshowRisk`. Gate 9 (`textSafety`) needs an exact `scene readcheck` report, run after `compose`, that covers the video's aspect, was probed on the same composition, and matches the current document's episode id and text; preflight reports and stale reports fail. `qc.json` also lists the `lint` pacing advisories (`RL001`–`RL014`), which never change the verdict. `--allow-silent`, `--allow-swiftshader` and `--allow-preview` relax the matching gates, and `--allow-missing-readcheck` tolerates a missing readcheck report.
6. **Thumbnail.** `scene thumbnail` runs `thumbnail-compose.ts`. It takes a still from `--from-frame` or from `--video` at `--at`, adds the title text, and writes a 1280x720 PNG under 2 MiB to `dist/episodes/broadcast/thumbnail.png`. `scene thumbnail lab` instead makes three variants with a contact sheet, checks each at 168 px, and marks hooks whose numbers are not in the script or overlays as `unsupported-claim`.
7. **Upload.** `scene publish` runs `publish-youtube.ts`. It refuses to run unless `qc.json` has `passed: true`. It builds `youtube-manifest.json` with chapters from shots and overlays, and defaults to `unlisted` privacy (`private` when `--publish-at` is set). `--dry-run` stops before any network call. A real upload needs `YOUTUBE_ACCESS_TOKEN`, or `YOUTUBE_CLIENT_ID` + `YOUTUBE_CLIENT_SECRET` + `YOUTUBE_REFRESH_TOKEN`. `--unpublish <videoId>` sets a video back to private.

```bash
npx create-aura3d@latest my-episode --template animation-studio && cd my-episode && pnpm install
pnpm scene new --prompt "two robots argue on a space station" --full
pnpm scene validate
pnpm scene render --aspect 16:9 --export-plates          # preview quality
pnpm scene compose --composition EpisodeCut --ratio 16:9
pnpm scene publish --dry-run                             # after audio-sync, mix, qc and thumbnail
```

The full factory reference is in [docs/animation-studio/](../animation-studio/README.md): [quickstart](../animation-studio/quickstart.md), [guide](../animation-studio/guide.md), [studio app](../animation-studio/studio-app.md), [quality gates and limits](../animation-studio/quality-and-limitations.md), and [ExplainerMotion](../animation-studio/explainer-motion.md). The agent skill is `aura3d-animation-studio`. The step-by-step workflow is [workflows/animation-episode-production.md](../workflows/animation-episode-production.md).

### Engine APIs under the factory

The contract and evidence APIs are exported from `@aura3d/engine` and documented in [api/prompt-animation.md](../api/prompt-animation.md) and [api/auravoice-bridge.md](../api/auravoice-bridge.md). They include `compilePromptEpisodePlan`, shot playback, captions, visemes, the AuraVoice bridge package, and the `animation` namespace (`animation.renderQueue`, `animation.episodePackage`, `animation.motionQuality`, `animation.routeProof`). Node-only encoding, captions, publishing packages and the YouTube upload adapter are in `@aura3d/engine/media-node`. Audio buses, caption-sync checks and loudness measurement are in `@aura3d/engine/audio` ([docs/audio/animation-audio.md](../audio/animation-audio.md)).
