# Known pitfalls (from porting and rebuilding the live games)

Every item below cost a debugging session and now has a fix in the engine or a
rule. Read it before you ship a route, and when a page looks wrong on a real
device but passes in CI.

## Rendering that passes in CI and fails on a player's GPU

- **NaN from `pow` (Apple GPUs).** A custom shader's `pow` call with a base that
  rounds slightly negative returns NaN on Apple silicon, and bloom spreads it.
  Use the `a3d_math` chunk helpers. The engine injects a total `pow` into
  `material.custom` and drops non-finite samples in the output stage and the
  bloom downsample.
- **Software GL is not real-GPU proof.** SwiftShader passed pages that were black
  or missing objects on an M-series Mac. Say "software GL" in reports; install
  the safety net (`installSafetyNet` from `@aura3d/debug`, `?diag=1`, black-frame
  self-heal) on shipped routes and ask for a `?diag=1` screenshot from a real
  device.
- **Custom shader colour.** Custom shaders write linear light that the output
  stage sRGB-encodes and tone-maps: use `#include <colorspace_decode>` and
  `toneMapping: "none"` for authored colours. See `aura3d-materials-environments`.
- **Batched multi-geometry meshes.** A multi-geometry `batched.mesh` needs the
  `tiers.batching` flag for packed multi-draw; without it the engine falls back
  to per-geometry instancing.
- **Empty instance arrays.** A zero-length `instances.*`, zero-position points or
  lines, or a zero draw range are no-ops that report `INSTANCES_EMPTY` /
  `GEOMETRY_EMPTY` diagnostics.

## Assets and the production bridge

- The production bridge refuses `model()` assets whose URL is http(s) or that
  lack a valid `sha256` and provenance, and then draws nothing while the game
  state keeps advancing. Declare models with `defineModelAssets`; check every
  asset URL returns 200 on the built site.
- Never run `assets add`, `validate` or `typegen` from the Aura3D repo root while
  other work is open: they rewrite `aura.assets.json`, `src/aura-assets.ts` and
  `public/aura-assets/*`. Admit a game's models from the game's own folder.
- Prefix every raw download with the game name: unprefixed `rocks.raw.glb` files
  collide across games.
- A large imported model set blows past upload and budget limits: run
  `assets optimize --role` and keep a game's assets under about 25 MB.

## Bundles, builds and tooling

- Bare side-effect imports of self-registering modules are tree-shaken from
  production bundles unless the root `sideEffects` allowlist covers them (it
  covers `./examples/**`, `./apps/**`, `./templates/**`). Test the production
  build, not the dev server.
- Never `git add -A` in a worktree whose `node_modules` is a symlink, and never
  run `pnpm` there: it tries to remove the linked modules directory. Call the
  binaries directly.
- A deploy upload over 15,000 files fails: deploy from a clean export of a
  committed commit, not the working tree.
- A game that pins post-processing or the compiler off for everyone hides a bug
  and makes the look worse. Fix the bug or let the safety net step down on the
  one machine that breaks.

## Host-clocked previews with defineStage

For a preview where the host supplies the clock, `defineStage` creates a mount
function. Each mount owns an independent app. For example, to check one second
of rotation on a supplied canvas:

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
  timestamp here accumulates the whole timestamp on every draw. Cancel the host
  loop and await disposal before reusing the canvas.
- Use the full scene API for models, effects and custom interactions. For
  horizontal water, apply `rippleMaterial` to a subdivided plane, supply a
  linear noise texture and update `water.setUniform?.("waterTime", elapsed)` on
  its runtime node before each step (`elapsed` is cumulative seconds). Match the
  sun direction to `skyDomeMaterial` on a large sphere with `castShadow: false`.
  See the [complete water scene](https://github.com/auraoneai/aura3d/blob/main/tools/bench-vs-threejs/shader-water/aura/scene.ts).

## Rendering features with backend limits

- **TSL compute and atomics (WebGPU only):** `tsl.compute` builds WGSL compute
  graphs with storage buffers and textures, workgroup arrays, integer atomics and
  barriers for `app.compute.pipeline({ graph })` (`app.compute.dispatchIndirect`
  for GPU-written workgroup counts). Compiling compute or storage graphs for
  WebGL2 fails at compile time with `unsupported-backend`.
- **SSR per-pixel roughness and TAA:** forward SSR material guides
  (`#include <a3d_ssr>` for custom GLSL and WGSL twins) run on single-sample and
  4x MSAA targets on both backends (`POST_SSR_MATERIAL_INPUTS_UNAVAILABLE` when
  absent). TAA is opt-in (`effects: { antiAlias: "taa" }`; default only on `ultra`)
  and draws every moving object twice. Call `app.camera.cut()` on hard cuts so frames do not smear.
- **Physics-FX nodes step themselves:** `physics.particleFluids`, `physics.fluidSurface`, `physics.whitewater`, `physics.mpm`,
  `physics.rope`, `physics.destructible`, `effects.cloth` and similar advance with
  the app and collide with `app.physics`. Do not step them in `onFrame`;
  `physics.vehicle` is the exception, because it needs driver input.
- **`physics.mpm` (sand, snow, mud, wet sand):** until a WebGPU device is attached
  it holds at most `cpuParticleCap` particles (default 4096, at most 8192), so a
  large `emitBlock` before the first frame is cut short. Check the count it returns,
  or emit after the first frame. WebGL2 runs it on the CPU, 2 substeps at most. Colliders thinner than about 1.5 grid cells leak:
  raise `gridResolution` or thicken them. Use a box floor, not a plane. Each
  material in a node draws in its own colour; `color` paints the node's own one.
- **`physics.fluidSurface` and `physics.whitewater` (`prototype`)** run on the CPU on
  both backends: small scenes only, with faint reflection noise on curved water. Keep `bounds` close to the liquid, and add the
  whitewater after the liquid at the same position. Limits and samples:
  https://github.com/auraoneai/aura3d/blob/main/docs/concepts/physics.md
- **120-frame p95 quality governor:** opt in with
  `renderer: { quality: "auto", runtimeQualityPolicy: "p95-120" }` to step
  individual cost centers (`probeCadence`, `particleResolution`, `shadowTaps`,
  `renderScale`) on a rolling 120-frame p95 window.

## Visual defaults

An unchanged `createAuraApp` or `createGame` gets GTAO ambient occlusion, bloom
and a filmic grade from the `medium` tier, and contact-hardening sun shadows plus
SSR (only in scenes with a glossy surface) from `high`. Transmission, runtime
decals and glTF `MSFT_lod` work whenever the content carries them. Upgrade guide
for older projects:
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
  without forward material guides (`POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`:
  deferred, splats, scalar volumes, custom shader draws), where a matte floor
  next to a glossy surface can shine: `effects: { screenSpaceReflections: false }`.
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

## Geometry, paths and capture

Before and after code for each item:
https://github.com/auraoneai/aura3d/blob/main/docs/migration/games-update-threejs-parity.md

- **Razor-sharp edges look fake.** `bevelAuraMesh(mesh, { width, segments })` from
  `@aura3d/engine/geometry-tools` rounds the sharp edges of any closed mesh. An open
  mesh comes back unchanged, so check `diagnostics` for `target-unreachable`.

- **Cones have base radius 0.5.** `primitives.cone`, `instances.cone`, and the
  `"cone"` forms of `batched.mesh().addGeometry` and `instances.mesh` match
  `cylinder`. Pass `params: { radius: 1 }` for a radius-1 cone, or run
  `npx @aura3d/cli@latest codemod cone-radius "src/**/*.ts" --write` on code
  written for the older width. `circle` and `ring` default to radius 1.
- **Plain scenes use a direct render path.** A scene with no look, output or
  post effect under `quality: "auto"` draws straight to the canvas. If it later
  calls `setOutput`, spawns effects or sets a transparent material it remounts
  once and logs `DIRECT_PATH_REMOUNT:`; start with `quality: "production"` to
  avoid that.
- **Wait for a post pass before capturing it on WebGPU.** `app.ready()` waits for
  passes added before it; after `addPostPass` later, `await app.post.whenReady()`
  before a screenshot.
- **Models.** Non-glTF files (OBJ, FBX, USD, PLY, STL and others) load through
  `model(assets.x)` without a `formatRegistry`. Repeated glTF mesh names are kept
  and `asset.meshes[i].name` gets a `#<index>` suffix.
- **Low-level `Renderer` users** match `CONTEXT_LOST` for a lost WebGL context,
  and `await app.disposeAsync()` before creating the next app.
- **Claims stay scoped.** Describe three.js comparisons by the parity matrix row
  that backs them, never as overall parity.
