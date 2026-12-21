# Aura3D episode builder

This template is the prompt-animation contract example with a guided builder on top. It has the same plan, shot playback and AuraVoice bridge artifacts as `prompt-animation-channel`. It adds an episode-format picker and wizard state, which an agent or a route test can read.

This template does not render video files. For rendering, compositing, audio mastering, QC and YouTube upload, scaffold the `animation-studio` template. How the animation templates relate is explained in the [Aura3D animation guide](https://github.com/auraoneai/aura3d/blob/main/docs/animation/README.md).

```bash
npx create-aura3d@latest my-builder --template episode-builder
cd my-builder && npm install && npm run dev
```

## What is in it

| File | What it does |
| --- | --- |
| `src/builder.ts` | Defines the format choices: short-form (1-3 min), standard (5-7 min), series pilot (10-15 min), educational (3-5 min) and music video (2-4 min). Holds the wizard steps (prompt, format, characters, beats, publish). Prompt and format are always marked complete. Characters, beats and publish are read from the compiled plan and the publish-readiness report. Draws the builder panel (`#episode-builder-panel`). |
| `src/episode.ts` | `compilePromptEpisodePlan(...)` builds the plan: story bible, storyboard, shot timeline, dialogue and caption tracks, performance cues and render queue. |
| `src/render-plan.ts` | Builds, from the plan: render output metadata, the audio stem manifest, the viseme track, caption timing proof, a dub map, the AuraVoice bridge package, screenshot fixture records, evidence, and publish readiness. |
| `src/main.ts` | Mounts one `createAuraApp` with characters, mouth cards, props and a caption HUD, and drives them with `createShotPlaybackPlan(...)` and `installShotPlayback(...)`. It installs the builder panel and writes counts (shots, captions, formats) to `document.body.dataset`. |
| `src/aura-assets.ts` | Empty until you add assets. A missing character renders as a primitive body. |

The format list and wizard state are data for the UI and for tests. Picking a format does not recompile the plan; edit the beats in `src/episode.ts` to change the episode.

## Add characters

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

`npm test` runs the typecheck. `npm run test:browser` runs the `route-health` and `storyboard-playback` specs; run it on a remote runner.

## What it proves

The route is source evidence only. It does not prove a rendered video, muxed audio or a publish-ready package. Before claiming any of those, archive the build output, `assets validate-animation`, browser evidence, screenshot hashes and render outputs.

API reference: [prompt animation](https://github.com/auraoneai/aura3d/blob/main/docs/api/prompt-animation.md).
