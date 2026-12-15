# Aura3D API Docs

Public surfaces:

| Package | Purpose | Claim label |
| --- | --- | --- |
| `@aura3d/engine` | Public root app API, scene helpers, typed assets, runtime nodes, input, diagnostics, screenshots, route health | Stable public path when examples import only this package |
| `@aura3d/react` | Optional React adapter over the same scene/model/camera/light concepts | Public adapter |
| `@aura3d/cli` | Asset manifest, add/resolve/search/inspect/validate, typegen, thumbnails, fal.ai generation, format conversion, motion import, doctor, deploy checks | Public asset pipeline |
| `create-aura3d` | Project scaffolder for starter templates | Template scaffold |
| `@aura3d/rendering` | Lower-level renderer, production-runtime, material, postprocess, environment, and visual-quality helpers | Renderer package/internal proof unless surfaced through root tests |

## Capability Labels

Use these labels in API docs and examples:

- `root-public`: imports only `@aura3d/engine` and is backed by a browser route/test.
- `cli-public`: backed by an `@aura3d/cli` command and generated manifest/output.
- `package-public`: exported from a lower-level package, but not necessarily wired
  into root `createAuraApp`.
- `source-evidence`: metadata, diagnostics, or deterministic source/runtime state.
- `pixel-evidence`: browser screenshot/video proves the rendered pixels changed.
- `prototype` or `roadmap`: not yet a public reusable capability.

## Current References

- `docs/api/app-api.md`: `createAuraApp`, lifecycle, renderer boundary, typed assets.
- `docs/api/game-runtime.md`: frame loop, runtime nodes, input, kinematic bodies, combat helpers, evidence.
- `docs/api/animation-runtime-events.md`: animation controller, events, pose/morph source state, evidence gates.
- `docs/api/assets.md`: typed asset registration, catalog search/resolve/add, validation, provenance.
- `docs/api/prompt-animation.md`: prompt-animation/AuraVoice contract artifacts, captions, visemes, render evidence.
- `docs/api/editor-visual-scripting.md`: editor-runtime projects, timelines, visual graphs, deterministic side effects.

## Topic pages added in 4.1

| Page | Covers | Entry point |
| --- | --- | --- |
| [`game-kit.md`](game-kit.md) | Game shell: lifecycle, pause and results, HUD, touch, juice, game sound, sound-effect pack. The real `createGame` is the `./game` subpath. | `@aura3d/engine/game` |
| [`qa-kit.md`](qa-kit.md) | `installQaHooks`, `createFixedStepLoop`, `readQaParams`, `createCountedRng` for deterministic QA and replay. | `@aura3d/engine` |
| [`safety-net.md`](safety-net.md) | Opt-in quality URL switches, black-frame self-heal and the `?diag=1` GPU diagnostics panel. | `@aura3d/debug` |
| [`audio-synth.md`](audio-synth.md) | Procedural cue bank, step sequencer, tone loop and recorded-take slices on the shared `AudioContextManager`. | `@aura3d/audio`, `@aura3d/engine/audio` |
| [`model-loader.md`](model-loader.md) | `defineModelAssets` and `modelsEnabledFromUrl`: hashed same-origin models with a procedural fallback, plus `scene(init)` and `setUniform` behaviour. | `@aura3d/engine` |
| [`glsl-chunks.md`](glsl-chunks.md) | `#include` chunks for `material.custom`: math, noise, sky, fog, triplanar, toon and colour-space helpers. | `material.custom` |
| [`scatter-merge.md`](scatter-merge.md) | Seeded scatter planning (`scatterAlongPath`, `scatterInArea`) and static-mesh baking (`mergeStatic`). Exported from the `@aura3d/engine` root. | `@aura3d/engine` |
| [`engine-api-gaps-5-1.md`](engine-api-gaps-5-1.md) | 5.1 additive gaps: `createGame` renderer/output/worker passthrough, `AuraRendererInfo` export and memory bytes, `effects.particles` shape/wind/curve options, single-route showcase build. | `@aura3d/engine`, `@aura3d/game` |
| [`skinned-actors.md`](skinned-actors.md) | `attachRootRenderSource` and `TypedGLBActor`: draw `cloneSkinned` actors in the app render loop from the root export. | `@aura3d/engine` |
| [`ball-flight.md`](ball-flight.md) | Exact event-time ball flight for racket sports. | `game.racketSports().ballFlight` |
| [`racket-athlete-rig.md`](racket-athlete-rig.md) | Procedural racket-sport athlete: locomotion solver and limb posing. | `game.racketSports().athleteRig` |
| [`cli-asset-tools.md`](cli-asset-tools.md) | `assets optimize`, `assets merge-clips`, `assets validate --skin`, `assets repair-skin`; since 5.6.0 also `assets convert`, `generate`, `normalize`, `slim`, `preview`, `thumbnail` and `animation import` / `generate`. | `@aura3d/cli` |

## Topic pages added in 5.5

| Page | Covers | Entry point |
| --- | --- | --- |
| [`sculpt.md`](sculpt.md) | Procedural sculpting kernel (5.5.6): mesh builders, SDF sculpting, limb chains, fairing, multi-material assembly. | `@aura3d/engine/sculpt` |
| [`motion-camera-clear.md`](motion-camera-clear.md) | `computeCameraClearance` (5.5.6) options and result, plus the `game` clearance and texture-readiness helpers. | `@aura3d/engine`, `@aura3d/engine/game` |
| [`qa-kit.md`](qa-kit.md) | 5.5.5 additions: run telemetry, virtual gamepads, offline audio checks, `createAuraTuneOverlay`. | `@aura3d/engine`, `@aura3d/engine/devtools` |
| [`quality-governor.md`](quality-governor.md) | Runtime quality ladder and stepping policies: 6.0 budgeted trimmed-mean (`"p95"`), 6.1 opt-in 120-frame p95 (`"p95-120"`), and thermal constructor. | `createAuraApp`, `@aura3d/rendering` |

## Topic pages added in 5.6

| Page | Covers | Entry point |
| --- | --- | --- |
| [`humanoid-motion.md`](humanoid-motion.md) | Humanoid and SMPL motion import used by `aura3d animation import` and `animation generate`; runtime clip player (`createHumanoidAnimator`) and pose/quaternion helpers (5.7.0). | `@aura3d/animation` (`@aura3d/engine/animation`) |
| [`cli-reference.md`](cli-reference.md) | Every CLI command, flag and exit code, generated from `aura3d help --json` (includes `assets generate`, `assets convert`, `assets normalize`, `assets slim`, `assets preview`). | `@aura3d/cli` |

## Three.js r187 parity & 6.1 source references

| Page | Covers | Entry point |
| --- | --- | --- |
| [`parity-tsl-webgpu.md`](parity-tsl-webgpu.md) | `tsl.*` (341 supported names across GLSL/WGSL), `material.node`, `tsl.compute` storage/workgroup/atomics, `app.compute.dispatchIndirect`, MaterialX, BSDF, lighting and `tsl.translator`. | `@aura3d/engine` |
| [`parity-postprocessing.md`](parity-postprocessing.md) | `effects.shaderPass` (automatic GLSL→WGSL), `effects.chain`, MRT `outputs`, SMAA, ready-made passes, SSR per-pixel roughness guides (including 4x MSAA) and single-sample WebGPU TAA. | `@aura3d/engine` |
| [`parity-loading.md`](parity-loading.md) | `model.unverifiedUrl`, zero-config Meshopt, `app.loading`, `AudioLoader`, `environments.hdri({ url })`, `texture.loadCube`, `KHR_materials_variants`, `KHR_lights_punctual` and `KHR_xmp_json_ld`. | `@aura3d/engine`, `@aura3d/assets` |
| [`parity-animation-controls.md`](parity-animation-controls.md) | `AnimationMixer`, `AnimationAction` fades/warps/events, `AnimationObjectGroup`, shared `Controls` (`Orbit`, `Arcball`, `Drag`, `Trackball`, `Fly`, `FirstPerson`, `PointerLock`). | `@aura3d/animation`, `@aura3d/controls` |
| [`parity-math-audio-xr.md`](parity-math-audio-xr.md) | `@aura3d/math/three`, `AudioSource` filters/media inputs, `AudioListener` master filter/volume, `PositionalEmitter` and WebXR input/hand/plane/hit-test/depth/light-estimation APIs (simulated sessions). | `@aura3d/engine/math`, `@aura3d/engine/audio`, `@aura3d/engine` |
| [`../migration/6.1.md`](../migration/6.1.md) | Upgrading games and scenes from 6.0 to the 6.1 source tree (`defineStage`, `rippleMaterial`/`skyDomeMaterial`, sprite precompile, renderer types, `aura3d migrate three`). | `@aura3d/engine`, `@aura3d/cli` |

Canonical user commands:

```bash
npx create-aura3d@latest my-scene --template product-viewer
npx @aura3d/cli@latest assets add ./assets/robot.glb --name robot
npx @aura3d/cli@latest check-deploy
```
