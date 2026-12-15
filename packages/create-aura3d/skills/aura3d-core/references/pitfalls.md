# Known pitfalls (from porting eleven games and rebuilding four)

Every item below cost a debugging session and is now either fixed in 4.1 or has a
rule. Read it before you ship a route, and when a page looks wrong on a real device
but passes in CI.

## Rendering that passes in CI and fails on a player's GPU

- **NaN from `pow` (Apple GPUs).** A custom shader's `pow` call with a base that
  rounds slightly negative returns NaN on Apple silicon; bloom spreads it and the
  page presents black while the engine reports hundreds of draw calls. Use the
  `a3d_math` chunk helpers; 4.1 injects a total `pow` into `material.custom` and
  drops non-finite samples in the output stage and bloom downsample.
- **Software GL is not real-GPU proof.** SwiftShader passed pages that were black or
  missing objects on an M-series Mac. Say "software GL" in reports; install the
  safety net (`installSafetyNet`, `?diag=1`, black-frame self-heal) on shipped
  routes and ask for a `?diag=1` screenshot from a real device.
- **Custom shader colour.** Custom shaders write linear light that the output stage
  sRGB-encodes and ACES tones down: use `#include <colorspace_decode>` and
  `toneMapping: "none"` for authored colours. See `aura3d-materials-environments`.
- **Directional shadow depth range.** With a narrow-fov camera far from the scene
  (fov 15 at 40 m) one small caster used to darken a third of the frame; fixed in
  4.1 by clamping receiver depth to [0, 1] in every directional sampler.
- **Instanced textures.** `instances.mesh` and `batched.mesh` drew textured models
  white before 4.1. A multi-geometry `batched.mesh` also needs the `tiers.batching`
  flag for packed multi-draw; without it the engine now falls back to per-geometry
  instancing.
- **Empty instance arrays.** A zero-length `instances.*`, zero-position points or
  lines, or a zero draw range used to throw on every render and blank the canvas.
  They are now no-ops with `INSTANCES_EMPTY` / `GEOMETRY_EMPTY` diagnostics.

## Assets and the production bridge

- The production bridge refuses `model()` assets whose URL is http(s) or that lack a
  valid `sha256` and provenance, and then draws nothing while the game state keeps
  advancing. Declare models with `defineModelAssets`; check every asset URL returns
  200 on the built site.
- Never run `assets add`, `validate` or `typegen` from the Aura3D repo root while
  other work is open: they rewrite `aura.assets.json`, `src/aura-assets.ts` (a
  100k-line diff) and `public/aura-assets/*`. Admit a game's models from the
  game's own folder.
- Prefix every raw download with the game name: unprefixed `rocks.raw.glb` files
  collide across games.
- A large imported model set blows past upload and budget limits: run
  `assets optimize --role` and keep a game's assets under about 25 MB.

## Bundles, builds and tooling

- Bare side-effect imports of self-registering modules are tree-shaken from
  production bundles unless the root `sideEffects` allowlist covers them (4.1 covers
  `./examples/**`, `./apps/**`, `./templates/**`). Test the production build, not the
  dev server.
- Never `git add -A` in a worktree whose `node_modules` is a symlink, and never run
  `pnpm` there: it tries to remove the linked modules directory. Call the binaries
  directly.
- A deploy upload over 15,000 files fails: deploy from a clean export of a committed
  commit, not the working tree.
- A game that pins post-processing or the compiler off for everyone hides a bug and
  makes the look worse. Fix the bug or let the safety net step down on the one
  machine that breaks.

## Trying the 6.1 candidate

Check the installed engine declarations and lockfile before using these APIs.
An app pinned to 6.0 can keep its existing scene and render loop.

For a preview where the host supplies the clock, `defineStage` creates a
mount function. Each mount owns an independent app. For example, to check
one second of rotation on a supplied canvas, use this timing fixture.

```ts
import { defineStage } from "@aura3d/engine";

const mount = defineStage({
  camera: { fov: 50, position: [2, 2, 4], target: [0, 0, 0] },
  ambient: 1,
  objects: { sample: { shape: "box", color: "#d86a3a", spin: [0, 1, 0] } }
});

export async function checkTiming(canvas: HTMLCanvasElement) {
  const preview = await mount(canvas);
  try {
    preview.frame(0);
    for (let i = 0; i < 60; i++) preview.frame(1 / 60);
  } finally {
    await preview.dispose();
  }
}
```

- Object keys become runtime IDs. Use either `color` or `material` on each
  object. Spin adds radians per second to the initial rotation.
- Supply finite, nonnegative deltas in seconds. Passing an absolute animation
  timestamp here accumulates the whole timestamp on every draw. Cancel the
  host loop and await disposal before reusing the canvas.
- Use the full scene API for models, effects and custom interactions. For
  horizontal water, apply `rippleMaterial` to a subdivided plane, supply a
  linear noise texture and update `water.setUniform?.("waterTime", elapsed)`
  on its runtime node before each step. Here `elapsed` is cumulative seconds.
  Match the sun direction to `skyDomeMaterial` on a large sphere with
  `castShadow: false`. Check the horizon and motion on each target backend.
  See the [complete water scene](https://github.com/auraoneai/aura3d/blob/main/tools/bench-vs-threejs/shader-water/aura/scene.ts).
- **TSL compute & atomics (WebGPU only):** `tsl.compute` builds WGSL compute
  graphs with storage buffers/textures, workgroup arrays, integer atomics and
  barriers for `app.compute.pipeline({ graph })` (`app.compute.dispatchIndirect`
  for GPU-written workgroup counts). Compiling compute or storage graphs for
  WebGL2 fails at compile time with `unsupported-backend`.
- **SSR per-pixel roughness & WebGPU TAA:** forward SSR material guides
  (`#include <a3d_ssr>` for custom GLSL and WGSL twins) run on single-sample
  and 4x MSAA targets on both backends (`POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`
  when absent). Native WebGPU TAA runs only on eligible single-sample frames
  (`webgpuTaaEligible`: `sampleCount === 1`, not `cpu-deterministic`).
- **120-frame p95 quality governor:** opt in with
  `renderer: { quality: "auto", runtimeQualityPolicy: "p95-120" }` to step
  individual eligible cost centers (`probeCadence`, `particleResolution`,
  `shadowTaps`, `renderScale`) on a rolling 120-frame p95 window.

## Upgrading a project to 6.0

6.0 turns production rendering on by default. An unchanged `createAuraApp` or
`createGame` gets GTAO ambient occlusion, bloom and a filmic grade from the
`medium` tier, and contact-hardening sun shadows plus SSR (only in scenes with a
glossy surface) from `high`. Transmission, runtime decals and glTF `MSFT_lod`
work whenever the content carries them. Full guide:
https://github.com/auraoneai/aura3d/blob/main/docs/migration/5-to-6.md

- **Do not add the defaults by hand.** Leave out `effects.ambientOcclusion()`,
  `effects.bloom()`, `effects.colorGrade()` and `shadow: { contactHardening: true }`
  unless you are tuning them; an authored effect replaces the default stage.
- **Opt out per feature:** `effects: { ambientOcclusion | screenSpaceReflections |
  contactHardeningShadows | bloom | grade: false }`, or `effects: false` for all
  five. A/B the same build with `?aura3d-defaults=off`. Read
  `app.diagnostics().visualDefaults` for what is on, opted out or stepped down.
- **Baked-AO GLBs go too dark.** AO on top of a texture's baked AO double-darkens
  creases: `effects: { ambientOcclusion: false }`.
- **Matte floors look wet.** SSR reads each pixel's roughness, except on frames
  without forward material guides (`POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`: deferred,
  splats, scalar volumes, custom shader draws), where a matte floor next to a glossy
  surface can shine: `effects: { screenSpaceReflections: false }`.
- **Your AO or bloom next to a look.** The scene's node wins over the look's same
  stage in any order (`POST_DUPLICATE_STAGE` names the winner); do not strip the
  look's. AO `intensity` takes 0-3 and bloom `intensity` 0-4.
- **Frame cost.** Contact hardening costs frame rate on outdoor sun-shadow scenes
  until the governor's first step. The governor (on `quality: "auto"`) steps down
  only after a sustained overrun, when frame time stays above the target x 1.15
  for 3 s. A route that names `renderer.quality` is not governed.
- **Readiness means a complete frame.** `game.ready()`, first-frame readiness and
  `data-aura3d-ready` settle only after a frame with no draws waiting on shader
  compilation (capped at 15 s). Do not read the marker as "mount finished"; await
  `app.ready()` for that.
- **Worker-rendered apps** (`worker: { createWorker }`) keep the 5.9 behaviour.

## Upgrading a project to 5.9.0

5.9.0 extends r187 parity while retaining 5.8.1 as the compatibility baseline.
See https://github.com/auraoneai/aura3d/blob/main/CHANGELOG.md#590-2026-12-14
for what's new. If upgrading from before 5.8.0, review the changes below.

### Changes introduced in 5.8.0

These are the places a picture or a console line changes. Full before and after code:
https://github.com/auraoneai/aura3d/blob/main/docs/migration/games-update-threejs-parity.md

- **Cones are half as wide.** `primitives.cone`, `instances.cone`, and the
  `"cone"` forms of `batched.mesh().addGeometry` and `instances.mesh` now have a
  base radius of 0.5 (it was 1). Run
  `npx @aura3d/cli@latest codemod cone-radius "src/**/*.ts" --write` to add
  `params: { radius: 1 }` and keep the old width, or leave a cone alone when the
  narrower size is the one you meant. A cone that passes `params.radius` does not
  change. `circle` and `ring` still default to radius 1.
- **Plain scenes use a direct render path.** A scene with no look, output or post
  effect under `quality: "auto"` draws straight to the canvas. If it later calls
  `setOutput`, spawns effects or sets a transparent material it remounts once and
  logs `DIRECT_PATH_REMOUNT:`; start with `quality: "production"` to avoid that.
- **Sharper SMAA edges.** Stored reference screenshots of an SMAA frame, or a
  frame above 2.4 megapixels, differ along edges; refresh them.
- **Wait for a post pass before capturing it on WebGPU.** `app.ready()` waits for
  passes added before it; after `addPostPass` later, `await app.post.whenReady()`
  before a screenshot.
- **Models.** Non-glTF files (OBJ, FBX, USD, PLY, STL and others) load through
  `model(assets.x)` without a `formatRegistry`. Repeated glTF mesh names are kept
  and `asset.meshes[i].name` gets a `#<index>` suffix.
- **Low-level `Renderer` users** match `CONTEXT_LOST` (not
  `TEMPORAL_FRAME_CANCELLED`) for a lost WebGL context, and `await
  app.disposeAsync()` before creating the next app.
- **Claims stay scoped.** The r187 parity matrix is 301 of 798 capabilities
  equivalent, measured on software rendering only; never describe Aura3D as at
  parity with three.js beyond a matrix row.
