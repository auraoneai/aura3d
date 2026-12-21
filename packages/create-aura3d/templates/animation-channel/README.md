# Aura3D animation channel

A working example of the AuraVoice-to-Aura3D prompt-animation contract: one browser route that plans a short episode from a prompt, plays it shot by shot in a single `createAuraApp`, and builds the caption, viseme, audio-stem and evidence artifacts an episode needs. It also shows a deterministic review frame.

This template does not render video files. For rendering, compositing, audio mastering, QC and YouTube upload, scaffold the `animation-studio` template. How the animation templates relate is explained in the [Aura3D animation guide](https://github.com/auraoneai/aura3d/blob/main/docs/animation/README.md).

```bash
npx create-aura3d@latest my-channel --template animation-channel
cd my-channel && npm install && npm run dev
```

## What is in it

| File | What it does |
| --- | --- |
| `src/episode.ts` | `compilePromptEpisodePlan(...)` builds the "Moon Garden Cleanup" plan: story bible, storyboard, shot timeline, dialogue and caption tracks, performance cues and render queue. It also holds YouTube draft metadata and planned music, ambience and SFX cues. |
| `src/render-plan.ts` | Builds the artifacts from the plan: render output metadata, an audio stem manifest, a viseme track (primitive mouth-card cues converted to GLB blendshape cues), caption timing proof, a Spanish dub map, the AuraVoice bridge package, three deterministic screenshot fixture records, prompt-animation evidence and publish readiness. |
| `src/main.ts` | Mounts one `createAuraApp` with the two characters, primitive mouth cards, props, a look preset and a caption HUD. `createShotPlaybackPlan(...)` + `installShotPlayback(...)` drive the nodes from `app.onFrame`. |
| `src/sample-episode-visual.ts` | A review frame sourced from the same shot and caption contract. Open `/?sampleTime=24` to freeze it. |
| `src/aura-assets.ts`, `aura.assets.json` | Typed GLB robots `miko` and `luma`, already admitted. |
| `src/experimental/` | Rejected 2.5D parallax and cutout-puppet experiments, kept only as negative fixtures. Nothing imports them. |

Characters are typed GLBs from `./src/aura-assets`. If a character key is missing, `src/main.ts` falls back to a primitive body so the route still runs.

## Replace the characters

```bash
npx @aura3d/cli@latest assets add ./assets/miko.glb --name miko
npx @aura3d/cli@latest assets add ./assets/luma.glb --name luma
npx @aura3d/cli@latest assets validate-animation
```

Keep the typed path:

```ts
import { model } from "@aura3d/engine";
import { assets } from "./aura-assets";

model(assets.miko);
```

Do not replace this with a string asset id or a raw loader.

## Tests

`npm test` runs the typecheck. The browser specs run on a remote runner with `npm run test:browser`:

- `route-health` and `storyboard-playback` check the route and shot playback.
- `sample-episode-visual` captures the review frame to `tests/reports/prompt-animation/animation-sample-episode.png`.
- The `concept-2-5d`, `puppet-2d` and `image-puppet` specs check that the old `?view=` query strings fall back to the supported route.

`npm run test:negative-failed-puppets` runs only those negative specs.

## What it proves

The route is source evidence: the plan, bridge package, caption timing proof and readiness report are real objects built from public `@aura3d/engine` exports, and `window.__AURA3D_ANIMATION_TEMPLATE__` exposes them for inspection. It does not prove a rendered video, muxed audio or a publish-ready package. Before claiming any of those, archive the build output, `assets validate-animation`, browser evidence, screenshot hashes and render outputs.

API reference: [prompt animation](https://github.com/auraoneai/aura3d/blob/main/docs/api/prompt-animation.md) and [AuraVoice bridge](https://github.com/auraoneai/aura3d/blob/main/docs/api/auravoice-bridge.md).
