# Renderer Postprocess

Postprocess support exists in lower-level rendering packages and selected
runtime paths, but public root examples must distinguish requested effects from
pixel-backed passes.

## Public Root Boundary

`effects.bloom(...)`, ambient/contact occlusion nodes, fog, and renderer
diagnostics can describe postprocess intent in a root `createAuraApp` scene.
That is not enough to claim a pixel-backed postprocess stack. A root route can
claim a rendered postprocess effect only when:

- the route imports only `@aura3d/engine`;
- `createAuraApp(...).diagnostics()` after mount reports a pixel-backed pass
  status for the requested effect;
- before/after screenshots or mode-change screenshots show pixel differences
  caused by the pass;
- evidence records the backend and any fallback state.

## Bloom options and units

`effects.bloom(...)` reads `intensity`, `threshold`, `knee`, `scatter`, `color` and `clampLuminance` (plus the aliases below). Any other field is rejected with `POST_FIELD_UNSUPPORTED`.

- `threshold` is linear HDR, 0 to 64, default 1.0. A value below 1 is honoured but reports `BLOOM_THRESHOLD_BELOW_HDR_WHITE`, because it lets lit diffuse surfaces bloom. Surfaces meant to glow need emissive luminance above the threshold.
- `knee` is a fraction of the threshold, 0 to 1, default 0.25: the width of the soft edge above the threshold.
- `intensity` is 0 to 4, default 0.25. The mip pyramid is normalised by 1/mips, so a constant input E above the threshold adds about `intensity x E` of bloom whatever the mip count.
- `scatter` is the halo spread, 0 to 1, default 0.7. `radius` is read as `scatter` when `scatter` is not set.
- `clampLuminance` is a firefly clamp, default 64. Authoring `maxIntensity` sets `clampLuminance` to that value, so a small `maxIntensity` clamps the bloom input hard.
- `color` tints the bright-pass output.
- The mip count follows the quality tier (low 3, medium 5, high and ultra 6). More mips widen the halo but do not brighten it.

## Root evidence

Measured on software WebGL2. Rerun the specs named below for numbers on the current source.

`tests/browser/createAuraApp-postprocess-contract.spec.ts` retains the measured
root evidence at
`tests/reports/createAuraApp-postprocess-contract/postprocess-contract.json`.
Every entry is an on/off comparison of the same scene where only the effect node
differs, so a measured delta is attributable to the pass.

| Effect | Root status | Basis |
| --- | --- | --- |
| Tone mapping | Root-proven as a neutral always-on pixel-backed pass | The production bridge submits neutral tone mapping and the runtime reports `tone-mapping` in `actualPasses` with `pixelBacked: true`. |
| Bloom | Root-proven | The `bloom` pass runs and changes 4.41% of the frame (mean channel delta 6.4233) versus an identical scene without `effects.bloom(...)`. Visual review also records that the probe's white bars clip aggressively, so this is execution proof rather than a polished quality example. |
| Environment fog | Root-proven | `effects.fog(...)` reaches the forward pass and changes 68.82% of the frame (mean channel delta 15.0343). Visual review records that this probe setting nearly silhouettes the subject, so the screenshot is not used as a quality-parity claim. |
| Ambient / contact occlusion (SSAO) | Root-proven in the receipt scene; near zero in the older probe | The `ssao` pass executes and `ambientOcclusionPass` is true. The earlier probe scene showed a near-zero on/off change, so nothing was claimed from it. The receipt scene (a subject on a floor with a reference bar, `evidence/receipts/effects-ambient-occlusion/<version>.json`, `tests/browser/effects-receipts.spec.ts`) shows the pass darkening the frame where surfaces meet. How strong the effect is depends on the scene's geometry. |
| Vignette | Root-proven | `effects.vignette(...)` darkens the corners and keeps the centre value (`evidence/receipts/effects-vignette/<version>.json`). `smoothness` is the falloff exponent. |
| Contact shadows | Root-proven; real-GPU captures on both backends | `effects.contactShadows(...)` marches a screen-space mask toward every shadow-casting sun, spot and point light (up to 64), and forward lighting multiplies it into those lights. Pass `lights: "sun"` for the directional light only. The tier changes the step count, never which lights are covered. It needs at least one light with `shadow: true` and a shadow caster; otherwise nothing renders and `diagnostics().shadows.contactShadows.unavailable` says why. glTF extension materials (clearcoat, transmission and similar) sample the mask too. Receipt `evidence/receipts/effects-contact-shadows/<version>.json` covers the sun case on software WebGL2: the near-base floor darkens by about 25 luma where the shadow map does not reach, and little changes where it already does. |
| Color grading | Root-proven | `effects.colorGrade(...)` submits the native pass: 99.85% frame delta (mean 34.01) on/off for contrast and saturation. Exposure, vibrance, temperature, tint, lift/gamma/gain, shadows/midtones/highlights and the `.cube` LUT also apply, on both the default chain and the legacy one (`compat: { post: "3.0" }`). Receipt: `tests/reports/root-effects-a3/a3-probe.json`. |
| FXAA | Root-proven | `effects.antiAlias({ mode: "fxaa" })` submits the native pass: 3.27% frame delta (mean 2.50) on/off. `intensity` scales FXAA and SMAA; `"off"` submits nothing. |
| Outline | Root-proven | `effects.outline(...)` submits the native pass: 9.18% frame delta (mean 27.02) on/off, width clamped to the device range 1-6. |
| SSR | Root-proven | `effects.screenSpaceReflections(...)` submits the native pass against renderer-owned depth: 37.49% frame delta (mean 85.92) on/off. Required a real fix: raw GL depth is nonlinear (0.1/1000 defaults park the play area past 0.97), so the native program linearizes depth with near/far uniforms while the CPU byte kernel keeps fixture-unit semantics (documented divergence, proven by the GL-depth contract in `native-outline-pixel.spec.ts`). |
| Depth of field | Root-proven | `effects.depthOfField(...)` submits the native pass against renderer-owned depth: 7.12% frame delta (mean 7.42) on/off. focus is a linear-distance fraction (0 = near, 1 = far); same native/CPU contract split as SSR. |
| Motion blur, TAA | Drawn on both backends; real-GPU captures | Both read renderer-owned velocity, exact for rigid, instanced, skinned, morphed and batched objects. TAA is opt-in below `ultra` (see [temporal anti-aliasing](#temporal-anti-aliasing)). Motion blur runs on `medium` and up and smears moving objects over what is behind them. |

The pass set and `pixelBacked` status are also verified to survive canvas resize
and device-pixel-ratio change across three distinct backing stores, so a resize
cannot silently drop the chain to a direct render.

This contract covers software WebGL2 only. The real-GPU captures for post-processing on WebGL2 and WebGPU come from
`examples/post-chain-verify/` ([capture summary](../../evidence/gpu-verify/6.5.0/summary.json)).

## Temporal anti-aliasing

`effects.antiAlias({ mode: "auto" })`, which is also the default without the node, resolves per tier:

| Tier | Default | Resolve |
| --- | --- | --- |
| `low` | FXAA | none |
| `medium` | 4x MSAA | with TAA requested: cheaper kernel (5 neighbourhood taps) |
| `high` | 4x MSAA | with TAA requested: full kernel (9 taps) |
| `ultra` | TAA | full kernel (9 taps) |

- Turn TAA on with `effects: { antiAlias: "taa" }` or `effects.antiAlias({ mode: "taa" })`. It steadies thin, shimmering
  detail that MSAA cannot.
- If velocity cannot cover a frame, it falls back to 4x MSAA or SMAA and reports `TAA_VELOCITY_COVERAGE`.
- `effects: { antiAlias: false }` or `effects.antiAlias({ mode: "msaa" })` turns TAA off on `ultra`. `mode: "fxaa"` gives you MSAA
  instead on a tier that can multisample (`FXAA_OVERRIDDEN_BY_MSAA`).
- Call `app.camera.cut()` on hard camera cuts so the old image does not smear into the new one.
- TAA has a cost that grows with your scene: a velocity pass draws every object that moved a second time. In one small test
  scene it took about as long as 4x MSAA ([capture summary](../../evidence/gpu-verify/6.5.0/summary.json)); in games with
  hundreds of moving draws it added about a quarter to a third to the frame time in 6.5.0. In Roadster Rush it now adds about 4%
  per drawn frame on WebGPU and 15% on WebGL2. Measure your own scene.
- The velocity pass runs only while TAA or motion blur is on. Motion blur without TAA skips the mask of transparent surfaces and
  the velocity of rigid objects and groups that move less than half a pixel or are out of view. Measured in 6.6.2 in a window at
  60 Hz, it cost no frames in Heatsink and Roadster Rush on WebGPU and about 8% in Roadster Rush on WebGL2. With the frame limit
  off it adds about 5% per drawn frame in Roadster Rush on WebGPU. Measure your own scene before you ship it.

## Depth of field and outlines

Depth of field covers textured, instanced, skinned and transparent draws, MSAA, TAA, sub-viewports and explicit targets on
both backends. It runs after transparent surfaces. A surface with alpha of 0.5 or more writes its own depth, so the lens
focuses on glass rather than through it. Targeted outlines draw on both backends too and keep their hidden-part test on
multisampled targets.

Two root wiring defects were fixed while producing this evidence, both of which
had made a requested effect unprovable:

- `effects.fog(...)` was accepted by the scene builder and reported in
  diagnostics but never submitted as `environmentFog`, so it changed zero pixels
  through the root path.
- Occlusion effects were advertised in `requestedPasses` as `ssao` while no
  `ssao` option was ever submitted, so the advertised pass could not run. The
  option is now submitted, with the public world-space `radius` mapped onto the
  renderer's integer 1-8 sample-kernel range; passing the authored float
  directly made the renderer reject the frame entirely.

## Effect input audit

Every built-in postprocess effect reads only the inputs listed here. Inputs
are produced by the renderer for the current view and frame; an input that is
not available is reported as `POSTPROCESS_INPUT_UNAVAILABLE:<pass>:<input>`
instead of being replaced by a blank texture. Depth is always decoded through
the frame's depth convention (standard, reversed, logarithmic; either clip
range) before any effect sees it.

| Effect | Inputs | WebGL2 | Native WebGPU |
| --- | --- | --- | --- |
| Bloom, tone mapping, color grade, FXAA, SMAA, outline | color (targeted outlines: also scene depth) | yes | yes |
| TAA (spatial & v2 resolve) | color, velocity, linear depth, history, optional reactive | yes | yes on single-sample frames (`webgpuTaaEligible`; resolve in `packages/rendering/src/webgpu/WebGPUTemporal.ts`); MSAA + TAA and `cpu-deterministic` stay ineligible on WebGPU |
| Auto exposure | HDR color, frame time | yes | yes (refusals: `WEBGPU_AUTO_EXPOSURE_*`) |
| Depth of field | color, linear depth | yes | yes |
| Ambient occlusion (GTAO / SSAO) | linear depth (half-res min/max or full-res) | yes | yes (single-sample and 4x MSAA) |
| Screen-space reflections (SSR) | color, linear depth, forward material guides (`a3d.ssrMaterialGuides` normal/F0/metalness/roughness) | yes (single-sample and 4x MSAA; `#include <a3d_ssr>` for custom shaders; falls back to frame-wide roughness hint with `POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`) | yes (single-sample and 4x MSAA; `#include <a3d_ssr>` in WGSL twin; `POST_SSR_MATERIAL_INPUTS_UNAVAILABLE` when guides are absent) |
| Volumetric light (god rays) | color, linear depth | yes | yes |
| Motion blur, chromatic aberration, film grain, contact shadows | color, linear depth (+ dilated velocity for motion blur) | yes | yes |
| Pixelation, halftone, dot screen, glitch, transition, lens dirt, mask, afterimage | color (+ caller texture for transition/lens dirt/mask; history for afterimage) | yes | yes (refusals: `WEBGPU_NATIVE_EFFECT*`) |
| Custom passes (`effects.shaderPass`, `app.post.addPostPass`) | color, depth, velocity, normal, reactive as declared | all five at HDR anchors; color and depth in the display tail | color and linear depth (`u_depthLinear`) at all anchors (via automatic GLSL→WGSL translation or authored WGSL); `velocity`, `normal` and `reactive` reported unavailable |

Unit and mock/software tests cover the native WebGPU SSR (`tests/unit/rendering/native-webgpu-ssr.test.ts`, `ssr-material-guides.test.ts`, `custom-ssr-guides-wgsl.test.ts`) and single-sample TAA (`tests/unit/rendering/native-webgpu-taa-root.test.ts`) routes.

The `normal` input (`u_normal`) is a unit view-space normal reconstructed once
per view and frame from that view's linear depth and inverse projection, with
coverage in `.w` (0 on cleared pixels). It is a depth-derived surface normal,
not a shading normal from normal maps.

A legacy pass that brings its own CPU depth array (`options.depth`) also runs on WebGPU: the array is uploaded to a depth
attachment and re-uploaded only when its contents change. `WEBGPU_NATIVE_CHAIN_REQUIRED` now means the device has no native
presentation at all.

## Public Lower-Level Composer

`@aura3d/rendering` publicly exports `PostProcessComposer`. Its typed pass list
is the canonical public composition surface:

- bloom;
- tone mapping and tone-mapping presets;
- color grading;
- chromatic aberration and film grain;
- depth of field with an explicit depth binding;
- motion blur with an explicit velocity buffer;
- SSAO and SSR with explicit depth bindings;
- TAA with explicit history;
- outline; and
- FXAA.

The composer owns and reuses two ping-pong render targets, accepts a caller
source and optional output target, validates dimensions, exposes diagnostics,
supports resize, and deterministically disposes both owned targets. Stereo
composition is not part of this pass catalog and is no longer listed in the
composer capability report. The composer has no SMAA pass; use `effects.antiAlias({ mode: "smaa" })` in an app.

### Renderer-owned motion inputs

When TAA, temporal reconstruction or motion blur is active and the caller
borrows no `velocity`, `reactive` or expected-depth input, the `Renderer`
passes `motion: "renderer"` and the camera's physical projection to its
per-view `TemporalHistory`. Each view then owns two render-sized surfaces
(`renderer-temporal-object-velocity`, `rgba32f`, or `rgba16f` when only motion
blur reads it; `renderer-temporal-reactive`, `rgba8`) and renders them from the prepared draw list before the forward pass
(`packages/rendering/src/renderer/ObjectMotionPass.ts`):

- velocity `.rg` is current-minus-previous unjittered motion, `.a` the exact
  previous linear view depth of the same surface point, from the committed
  previous projection (`inverse(previousProjection) * previousClip`), so it is
  independent of the standard, reversed or logarithmic depth convention; `3e38`
  where there is no previous surface. Background pixels carry camera-only
  reprojection of the view ray;
- the previous pose is exact for rigid, instanced (per-instance previous
  matrices), skinned (previous joint palette) and morphed (previous weights)
  content; engine batch carriers draw each logical member with its own
  previous model under its lifetime identity;
- reactive is 1 under transparent or particle coverage and where a deformed
  object has history but no previous-pose correspondence.

The frame reports `motionSource: "object"`. `previous-depth-approximation`
remains in `unsupportedMotion` only when the camera supplies no projection
(a bare view-projection). On WebGPU, eligible single-sample frames run the native temporal resolve
(`packages/rendering/src/webgpu/WebGPUTemporal.ts`); unsupported combinations
(such as MSAA + TAA or `cpu-deterministic`) remain refused/ineligible.
Histories, surfaces and per-draw materials are retired with the view.

### Caller-supplied previous depth for temporal resolve

The lower-level `Renderer` temporal options accept the explicit opt-in
`expectedPreviousDepth: "velocity-alpha"` on the WebGL2 v2 postprocess path.
Supply a live, same-device, render-sized, single-sample linear `rgba32f`
velocity render target in the `velocity` option. Its red and green channels
hold current-minus-previous, unjittered UV motion in WebGL texture coordinates;
alpha holds the corresponding signed linear view distance in the **previous
presented camera's** view space. A pixel with no matching previous surface,
including newly visible geometry and uncovered sky, must use `3e38` in alpha.
The producer must populate matching motion and depth for the same frame and
view and keep the target alive and unchanged through submission and commit.

Velocity dilation keeps the selected foreground velocity and its previous
depth together and uses `rgba32f` for the intermediate so the sentinel remains
representable. It also rejects history for a current pixel marked without a
previous surface, even if a neighboring pixel has history. An optional reactive
target must likewise be live, same-device, linear, render-sized, single-sample,
and distinct from the velocity, history and depth attachments. Temporal
reconstruction requires both velocity and reactive inputs. The inputs remain
caller-owned; a change of target, device generation, frame or settings during
preparation or use rejects the frame.

Without this option, velocity alpha is ignored and the existing approximation
compares current linear depth with prior depth. The camera-only fallback keeps
that behavior. The caller is responsible for producing valid data and clearing
the sentinel; attachment validation cannot establish pixel provenance. This
option neither generates per-object velocity nor enables WebGPU temporal
reconstruction. Source and mock checks do not establish device pixel output.

The canonical browser proof is:

```sh
pnpm renderer:postprocessing
```

It renders a 128 by 96 deterministic subject into real WebGL2 render targets,
runs each of the 13 pass variants independently, reads the target back, presents
it to the WebGL backbuffer, and stores an on screenshot plus the shared off
source. Every effect must change at least eight pixels inside the fixed subject
rectangle and have a positive subject-region mean delta. The observed minimum
was SSAO at 183 changed subject pixels and mean delta 1.841; this is deliberately
stronger than counting a full-frame color transform. The implementation and
proof sources are statically checked for CSS filters, box shadows, and text
shadows. Canvas PNG encoding is artifact transport only; no DOM, CSS, 2D canvas,
or overlay implements an effect.

## Verification

Useful focused package checks:

```sh
pnpm renderer:postprocessing
pnpm exec vitest run tests/unit/rendering/postprocess-composer.test.ts tests/unit/rendering/renderer-postprocess-plan.test.ts
```

The aggregate receipt is `tests/reports/postprocessing/report.json` and fails
when any constituent browser receipt is older than 30 minutes. Package-level
proof does not promote unavailable effects into root `createAuraApp`; the root
table above remains authoritative.

## Root asynchronous submission

The `createAuraApp` root safe API provides `await app.stepAsync(dt)` for a
serialized manual frame and `await app.disposeAsync()` for teardown that waits
for pending submissions. `frameMode: "async"` selects asynchronous automatic
frames; the default remains synchronous. Manual stepping awaits renderer mount,
then advances the simulation once and awaits the native renderer submission.
A missing production renderer or invalid delta rejects before simulation advances.

Await the pending step before calling `step()`, `advance()` or `setScene()`;
these synchronous mutations reject while an asynchronous frame owns the resources.
Pause/resume resets temporal history after a pending submission. Automatic resize
is deferred until submissions finish. Disposal prevents queued frames from starting
and releases resources after the active submission settles. A rejected submission
remains visible to its caller and does not poison subsequent manual submissions.

`stepAsync()` performs rendering, not screenshot capture. Call `app.screenshot()`
after awaiting it when readback is required. Native bloom equivalence is checked by
`tests/browser/native-bloom-pyramid.spec.ts` through root imports on both paths.
