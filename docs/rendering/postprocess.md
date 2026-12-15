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

## Prior root evidence (revalidation required for 4.0.0)

The measurements below describe the prior recorded workload, not acceptance of the changing 4.0.0 source. Fresh root browser receipts are required.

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
| Contact shadows | Root-proven on software WebGL2 (4.5.0), with limits | `effects.contactShadows(...)` builds a screen-space mask from scene depth that forward lighting multiplies into the shadow-casting directional light (no SSAO lowering). Receipt `evidence/receipts/effects-contact-shadows/<version>.json`: with the subject outside the shadow map the near-base floor darkens by about 25 luma and the far floor is unchanged; where the shadow map already shadows the receiver it adds little (0.08% of the frame). It needs a directional light with `shadow: true` and a shadow caster: with a spot or point light only, or none, nothing renders and `diagnostics().shadows.contactShadows.unavailable` says why. The glTF extension variants (clearcoat, transmission and similar) do not sample the mask. Software GL only; no real-GPU run. |
| Color grading | Root-proven (2026-09-03) | `effects.colorGrade(...)` submits the native pass: 99.85% frame delta (mean 34.01) on/off. contrast/saturation execute; exposure/shadows/highlights/lut are recorded and warned, never silently accepted. Receipt: `tests/reports/root-effects-a3/a3-probe.json`. |
| FXAA | Root-proven (2026-09-03) | `effects.antiAlias({ mode: "fxaa" })` submits the native pass: 3.27% frame delta (mean 2.50) on/off. TAA has history bindings under verification; `"off"` submits nothing. |
| Outline | Root-proven (2026-09-03) | `effects.outline(...)` submits the native pass: 9.18% frame delta (mean 27.02) on/off, width clamped to the device range 1-6. |
| SSR | Root-proven (2026-09-03) | `effects.screenSpaceReflections(...)` submits the native pass against renderer-owned depth: 37.49% frame delta (mean 85.92) on/off. Required a real fix: raw GL depth is nonlinear (0.1/1000 defaults park the play area past 0.97), so the native program linearizes depth with near/far uniforms while the CPU byte kernel keeps fixture-unit semantics (documented divergence, proven by the GL-depth contract in `native-outline-pixel.spec.ts`). |
| Depth of field | Root-proven (2026-09-03) | `effects.depthOfField(...)` submits the native pass against renderer-owned depth: 7.12% frame delta (mean 7.42) on/off. focus is a linear-distance fraction (0 = near, 1 = far); same native/CPU contract split as SSR. |
| Motion blur, TAA | 4.0.0 implementation under verification | Root velocity/history bindings replace the previous withheld path. Fresh `root-effects-a3.spec.ts` sequence, negative-control, and lifecycle receipts must establish acceptance before these are described as root-proven. |

The pass set and `pixelBacked` status are also verified to survive canvas resize
and device-pixel-ratio change across three distinct backing stores, so a resize
cannot silently drop the chain to a direct render.

No HDR-dependent or native-WebGPU postprocess claim is made from this contract.

The current source also contains an experimental native WebGPU depth-of-field
route for a bounded opaque, full-view scene. Source and mock-device tests cover
untextured built-in unlit triangles and line segments, including supported
normalized unsigned RGBA vertex colors and alpha-tested cutouts. Transparent,
textured, instanced, multisampled, point, and physical-material draws are not
covered by this route. A root-authored effect reaches the native command path
in source tests when anti-aliasing is explicitly set to `"off"`; an automatic
tier that selects multisampling remains unsupported. Shader compilation on a
WebGPU device, rendered pixels, and visual quality have not been established
by those source tests.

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

## Effect input audit (updated for 6.1 source)

Every built-in postprocess effect reads only the inputs listed here. Inputs
are produced by the renderer for the current view and frame; an input that is
not available is reported as `POSTPROCESS_INPUT_UNAVAILABLE:<pass>:<input>`
instead of being replaced by a blank texture. Depth is always decoded through
the frame's depth convention (standard, reversed, logarithmic; either clip
range) before any effect sees it.

| Effect | Inputs | WebGL2 | Native WebGPU |
| --- | --- | --- | --- |
| Bloom, tone mapping, color grade, FXAA, SMAA, outline | color | yes | yes |
| TAA (spatial & v2 resolve) | color, velocity, linear depth, history, optional reactive | yes | yes on single-sample frames (`webgpuTaaEligible`, `validateWebGPUTemporalInputs`, `webgpuTaaResolveUniforms`); MSAA + TAA and `cpu-deterministic` stay ineligible on WebGPU |
| Auto exposure | HDR color, frame time | yes | yes (refusals: `WEBGPU_AUTO_EXPOSURE_*`) |
| Depth of field | color, linear depth | yes | yes for supported combinations (refusals: `WEBGPU_DOF_*`) |
| Ambient occlusion (GTAO / SSAO) | linear depth (half-res min/max or full-res) | yes | yes (single-sample and 4x MSAA v2 GTAO; legacy MSAA SSAO without v2 falls back) |
| Screen-space reflections (SSR) | color, linear depth, forward material guides (`a3d.ssrMaterialGuides` normal/F0/metalness/roughness) | yes (single-sample and 4x MSAA; `#include <a3d_ssr>` for custom shaders; falls back to frame-wide roughness hint with `POST_SSR_MATERIAL_INPUTS_UNAVAILABLE`) | yes (single-sample and 4x MSAA; `#include <a3d_ssr>` in WGSL twin; `POST_SSR_MATERIAL_INPUTS_UNAVAILABLE` when guides are absent) |
| Volumetric light (god rays) | color, linear depth | yes | yes on the fused native route (falls back when combined with non-fused companion passes or `cpu-deterministic`) |
| Motion blur, chromatic aberration, contact shadows | color, linear depth (+ dilated velocity for motion blur) | yes | refused on native depth route (`WEBGPU_POSTPROCESS_UNSUPPORTED` / `DEPTH_POSTPROCESS_UNSUPPORTED` when no caller depth is provided) |
| Pixelation, halftone, dot screen, glitch, transition, lens dirt, mask, afterimage | color (+ caller texture for transition/lens dirt/mask; history for afterimage) | yes | yes (refusals: `WEBGPU_NATIVE_EFFECT*`) |
| Custom passes (`effects.shaderPass`, `app.post.addPostPass`) | color, depth, velocity, normal, reactive as declared | all five at HDR anchors; color and depth in the display tail | color and linear depth (`u_depthLinear`) at all anchors (via automatic GLSL→WGSL translation or authored WGSL); `velocity`, `normal` and `reactive` reported unavailable |

Unit and mock/software tests cover the 6.1 native WebGPU SSR (`tests/unit/rendering/native-webgpu-ssr.test.ts`, `ssr-material-guides.test.ts`, `custom-ssr-guides-wgsl.test.ts`) and single-sample TAA (`tests/unit/rendering/native-webgpu-taa-root.test.ts`) routes; hardware-GPU visual qualification remains open until the 6.1 release candidate passes.

The `normal` input (`u_normal`) is a unit view-space normal reconstructed once
per view and frame from that view's linear depth and inverse projection, with
coverage in `.w` (0 on cleared pixels). It is a depth-derived surface normal,
not a shading normal from normal maps.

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
composer capability report. SMAA is explicitly unsupported.

### Renderer-owned motion inputs (5.0)

When TAA, temporal reconstruction or motion blur is active and the caller
borrows no `velocity`, `reactive` or expected-depth input, the `Renderer`
passes `motion: "renderer"` and the camera's physical projection to its
per-view `TemporalHistory`. Each view then owns two render-sized surfaces
(`renderer-temporal-object-velocity`, `rgba32f`; `renderer-temporal-reactive`,
`rgba8`) and renders them from the prepared draw list before the forward pass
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
(a bare view-projection). On WebGPU, single-sample frames validated through
`validateWebGPUTemporalInputs` and `webgpuTaaResolveUniforms` run the native
temporal resolve (`WEBGPU_TAA_V2_RESOLVE_FRAGMENT`); unsupported combinations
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

Artifacts are under `tests/reports/postprocessing/effects/`; the per-effect
receipt is `tests/reports/postprocessing/comprehensive-effects.json`.

## Current Three.js Comparison

The aggregate comparison is against the exact installed and online-verified
`three@0.185.1` / r185 release. It executes both current Three.js composition
families in Chromium:

- WebGL: actual `WebGLRenderer`, `EffectComposer`, `RenderPass`, and
  `UnrealBloomPass`;
- node postprocessing: actual `WebGPURenderer` forced to its explicit
  `WebGLBackend`, `RenderPipeline`, TSL `pass()`, and `BloomNode`.

The comparison does not hide Aura3D's current performance loss:

| Dimension | Aura3D | Three.js WebGL | Three.js node |
| --- | ---: | ---: | ---: |
| Tested public pass variants / discovered modules | 13 | 30 addon composer/pass modules | 35 TSL display modules |
| Bloom intermediate targets | 2 reusable composer targets | 13 | 11 |
| Minimal comparable bundle, minified / gzip | 26,701 / 8,518 bytes | 321,759 / 73,910 bytes | 464,900 / 131,186 bytes |
| Minimal authored chain | 4 logical lines | 7 logical lines | 7 logical lines |
| Measured bloom-chain median in the recorded run | regenerated by the canonical gate | regenerated by the canonical gate | regenerated by the canonical gate |

Bundle numbers are browser ESM bundles generated from the exact recorded
authoring snippets with the same esbuild settings. Frame numbers are warmed-up,
same-machine browser wall-clock measurements with GPU completion for both Three
paths; they are directional rather than universal rankings. Aura's public
composer currently performs CPU byte-kernel work and readback before WebGL
presentation, so its much slower full bloom chain is a real architectural gap,
not parity. The smaller bundle and two-target reuse are real advantages, but do
not offset that runtime gap for high-resolution production postprocessing.

Quality comparison is bounded. The same 720 by 405 geometry scene gives the
Aura bloom chain versus current Three.js UnrealBloomPass a structural similarity
proxy of 0.846 in the current receipt. Both have bright cores and visible halos,
but Three's multi-resolution bloom is more extensive. The node comparison proves
actual output, halo pixels, targets, and cost; it is not called same-scene pixel
identity. No blanket parity with Three.js's full addon or TSL ecosystem is
claimed.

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

## Historical K1 measurement (2026-09-04; not 4.0.0 performance acceptance)

- Recorded directional same-machine measurement: full bloom chain — bright-extract 640x360 +
  5-mip separable blur pyramid + composite — median **1.30 ms** over 25
  iterations with GPU completion on every iteration
  (`tests/reports/muse3jsparity/perf.json`, `bloomChain`). K1 specs
  10/10 green 2026-09-04 (`root-path-integrity` +
  `game-visual-superiority` + `library-parity-superiority`).
- LOSS: single-machine directional number, not a universal claim; planar
  reflections (B4) retain no per-part files — live capture only
  (`tests/reports/muse3jsparity/game-visual-superiority.json` `b4Note`).

## Root asynchronous submission (4.0.0 implementation)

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
The 4.0.0 integrated browser run must provide fresh pixels and device diagnostics
before asynchronous bloom parity is considered verified.
