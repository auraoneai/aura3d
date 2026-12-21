# Aura3D prompt animation channel

The smallest working example of the AuraVoice-to-Aura3D prompt-animation contract. A single route plans a short episode from a prompt and plays it shot by shot in one `createAuraApp`. Alongside it, the route builds the caption, viseme, audio-stem, dub-map and evidence artifacts that an AuraVoice handoff needs.

This template does not render video files. For rendering, compositing, audio mastering, QC and YouTube upload, scaffold the `animation-studio` template. How the animation templates relate is explained in the [Aura3D animation guide](https://github.com/auraoneai/aura3d/blob/main/docs/animation/README.md).

```bash
npx create-aura3d@latest my-episode --template prompt-animation-channel
cd my-episode && npm install && npm run dev
```

## What is in it

| File | What it does |
| --- | --- |
| `src/episode.ts` | `compilePromptEpisodePlan(...)` builds the plan: story bible, storyboard, shot timeline, dialogue and caption tracks, performance cues, and render queue. It also lists the required character keys (`miko`, `luma`) and the optional prop keys. |
| `src/render-plan.ts` | Builds the following from the plan: render output metadata, the audio stem manifest, a viseme track, caption timing proof, a Spanish dub map, the AuraVoice bridge package, three deterministic screenshot fixture records, prompt-animation evidence, and publish readiness. |
| `src/main.ts` | Mounts one `createAuraApp` with the characters, primitive mouth cards, props, a look preset, and a caption HUD. `createShotPlaybackPlan(...)` and `installShotPlayback(...)` drive the scene nodes from `app.onFrame`. |
| `src/aura-assets.ts` | Empty until you add assets. Each missing character renders as a primitive body until you add its typed GLB. |

## Add characters

```bash
npx @aura3d/cli@latest assets add ./assets/miko.glb --name miko
npx @aura3d/cli@latest assets add ./assets/luma.glb --name luma
npx @aura3d/cli@latest assets validate-animation
```

`src/main.ts` then picks up `assets.miko` and `assets.luma` through the typed path:

```ts
import { model } from "@aura3d/engine";
import { assets } from "./aura-assets";

model(assets.miko);
```

Do not replace this with a string asset id or a raw loader.

## Tests

`npm test` runs the typecheck. `npm run test:browser` runs the `route-health` and `storyboard-playback` specs; run it on a remote runner.

## What it proves

The route produces source evidence. The plan, bridge package, caption timing proof, and readiness report are real objects built from public `@aura3d/engine` exports, and `window.__AURA3D_ANIMATION_TEMPLATE__` exposes them. They do not prove a rendered video, muxed audio, or a publish-ready package. Before claiming any of those, archive the build output, the `assets validate-animation` output, browser evidence, screenshot hashes, and render outputs.

API reference: [prompt animation](https://github.com/auraoneai/aura3d/blob/main/docs/api/prompt-animation.md) and [AuraVoice bridge](https://github.com/auraoneai/aura3d/blob/main/docs/api/auravoice-bridge.md).
