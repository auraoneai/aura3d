# Aura3D PR 1414 Full Parity and Production Readiness

**Engineering implementation brief — full Three.js r187 parity and production readiness**

**Suggested implementation PR title:** `feat: complete Three.js r187 parity and production readiness`

**Repository:** [auraoneai/aura3d](https://github.com/auraoneai/aura3d). **Starting point:** [PR #1413](https://github.com/auraoneai/aura3d/pull/1413), reviewed at commit `c7d895c65ee35769b586fd5b36d8b44c42505ad3`. **Comparison baseline:** Three.js `0.187.0` / `r187`. **Prepared:** November 30, 2026.

**Status:** This PR commits the complete implementation and acceptance specification and its capability backlog. Engine implementation and verification remain to be completed against this specification. The reviewed baseline is PR #1413 at commit `c7d895c65ee35769b586fd5b36d8b44c42505ad3`; #1413 merged into `main` as `f7efb8f2c2224a0b65409c3e8642dd1c8c6a6b80` on November 30, 2026. This documentation branch starts from that merge. Aura3D 5.8.0 has since shipped from that work (release commit `61acb5b51`, tag `v5.8.0`) and `main` now includes the 5.8.0 game pass at `bf5bded23`; the comparison inventory stays frozen at r187 and #1413 head `c7d895c65`, while implementation starts from current `main` (see "Changes since the baseline: Aura3D 5.8.0").

**Companion:** [Complete capability backlog — all 450 recorded unresolved rows](./PR-1414-COMPLETE-CAPABILITY-BACKLOG.md). That appendix preserves every original row, gap description, classification and source reference. It is part of this specification.

The work is to finish the entire audited capability surface, make it usable through the published package, and establish reproducible production evidence. Low-priority capabilities remain included. The implementation may be delivered as organized commits within one draft integration PR, with smaller supporting branches where useful. A work package is complete only when its behavior, integration, public API, documentation and required verification are complete.

This brief is based on repository and source review. It does not assert that tests were executed during preparation.

## Outcome and definition of completion

A developer must be able to build the applications represented by the frozen r187 comparison using Aura3D, obtain the required visual and behavioral results, and ship the installed package with dependable performance, resource lifetime and documentation.

For this PR, “10/10” means an auditable release standard:

1. Every applicable capability in the frozen inventory has a working, documented public implementation or a documented native equivalent with the same required behavior.

2. Every one of the 450 originally unresolved rows has an evidence-backed final disposition. All 301 rows originally marked equivalent are checked for regressions and unsupported claims.

3. Ordinary scenes meet the existing performance gates. Additional bundle, allocation, scale and hardware gates cover costs the current checks miss.

4. WebGL2 and WebGPU implementations satisfy their documented contracts on supported hardware. Backend or platform limits are explicit and tested.

5. Examples, types, migration tools, runtime validation and generated references describe the same package that is actually shipped.

6. No mandatory test, hardware result or benchmark arm is missing. No user-facing option is silently ignored.

7. A clean consumer can install the candidate tarballs and reproduce the essential examples without monorepo aliases, private imports or undeclared resources.

This is capability and production parity against a fixed reference. It does not establish identical source syntax, universal performance superiority, or equality with the entire third-party Three.js ecosystem. Native Aura APIs are acceptable when they preserve the required semantics and have a clear migration path. A row concerning extension hooks or subclassability still requires equivalent extension power; changing a class into a function cannot excuse lost behavior.

Keep the 47 original not-applicable rows visible. Do not move real gaps into that category to improve the score. Correct genuine audit errors using pinned upstream evidence, record the old and new interpretation, and show any denominator change. Do not implement nonexistent upstream behavior simply to satisfy a mistaken spreadsheet description.

A truthful “unsupported” diagnostic is necessary where a feature is not implemented, but it does not close a capability that this release is required to provide.

## Frozen baseline and scope

The pinned matrix contains **798 rows: 301 equivalent, 364 weaker, 86 missing and 47 not applicable**. The recorded unresolved backlog is therefore **450 rows**. These are audit classifications, not 450 independently revalidated missing implementations. Several entries already lag the code. The historical applicable denominator is 751; the ratio of rows marked equivalent is not a product-quality score. Source: [frozen parity matrix](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/comparisons/threejs-r187-parity/matrix.csv).

| Subsystem | Equivalent | Weaker | Missing | Not applicable | Recorded unresolved |
| --- | ---: | ---: | ---: | ---: | ---: |
| Renderers | 18 | 45 | 11 | 11 | 56 |
| Materials and shading | 22 | 50 | 8 | 4 | 58 |
| Lights and shadows | 38 | 27 | 4 | 4 | 31 |
| Geometry and scene graph | 99 | 55 | 32 | 13 | 87 |
| Textures | 8 | 17 | 8 | 1 | 25 |
| Loaders and formats | 35 | 88 | 6 | 3 | 94 |
| Animation | 18 | 5 | 0 | 2 | 5 |
| Cameras and controls | 6 | 11 | 1 | 0 | 12 |
| Post-processing | 22 | 34 | 3 | 6 | 37 |
| Math | 15 | 11 | 4 | 1 | 15 |
| Audio | 1 | 4 | 0 | 1 | 4 |
| XR | 8 | 6 | 6 | 1 | 12 |
| Helpers | 11 | 11 | 3 | 0 | 14 |
| **Total** | **301** | **364** | **86** | **47** | **450** |

The unresolved priorities are **58 high, 161 medium, 228 low and 3 unclassified**. Priority controls execution order, not inclusion.

### Existing work must be reconciled

The starting evidence contains specific discrepancies:

| Recorded assertion | Source at the pinned head | Required action |
| --- | --- | --- |
| Imported-model material render state is missing | [modelRenderState.ts](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/packages/engine/src/agent-api/compiler/modelRenderState.ts) implements the override path | Verify rendered behavior and every supported draw variant; update the audit |
| WebGPU neutral tone mapping ignores the Khronos curve | [NativeToneNeutral.ts](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/packages/rendering/src/webgpu/NativeToneNeutral.ts) implements the curve | Re-run output tests on the final candidate; retain the fix |
| Render targets expose only a few formats | [texture parity documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-textures-render-targets.md) describes expanded formats and APIs | Check actual backend behavior and installed exports |
| Math, audio and helper APIs are absent | Existing exports and implementation contain several listed APIs | Validate semantics and public access before deciding what needs new code |
| Adding nodes leaves retained handles usable | The [runtime handle characterization test](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tests/unit/agent-api/runtime-node-handle-after-scene-replacing-add.test.ts) records silently ineffective retained handles | Repair the registry contract and turn the defect characterization into a passing regression test |

The LDraw conditional-line-material, WoodNodeMaterial and UniformsLib rows have incomplete or misplaced audit fields. Repair those descriptions and classifications from evidence.

Preserve historical reports. Re-run measurements at the final candidate rather than overwriting the old results or presenting results from different revisions as a single current baseline.

### Changes since the baseline: Aura3D 5.8.0

Aura3D 5.8.0 was published on December 1, 2026 from the #1413 work. The frozen inventory, row identities and comparator do not change. The following 5.8.0 facts change the starting state for WP00/WP01 and must be reconciled rather than rediscovered:

| 5.8.0 change | Where | Effect on this brief |
| --- | --- | --- |
| Six bundle budgets re-baselined to measured 5.8.0 sizes plus 3%, and the frozen continuity baseline in `tools/release/budget-continuity.mjs` raised to match (engine core gzip 2,016,772 → 2,133,681; presets/effects 41,632 → 53,162; input 17,235 → 17,452; product-viewer 1,770,454 → 1,852,585; cinematic-scene 1,777,187 → 1,882,483; mini-game 1,879,039 → 1,963,564) | `tools/bundle-size/index.ts`, `budget-continuity.mjs`, CHANGELOG 5.8.0 | Treat the 5.8.0 budgets as current hard limits and the 5.7.2 values as the WP04 recovery target. The re-baseline is recorded debt, not a precedent: under this brief a further increase still does not close a gap. About 65 KB of non-glTF loader modules sit in a critical chunk although their parsers are dynamic imports; WP04 owns finding why |
| `api-diff` reached 0 breaking changes for a minor release by restoring 5.7 declarations (optional `AuraLightingRuntime.setShadowAutoUpdate` / `requestShadowUpdate`, optional QA `input`/`pause`/`resume`, `BatchedMeshState.geometries` typed as before with holes in private storage, optional `TslCompileResult.wgsl`, material builders and `RenderTargetDescriptor.format` kept assignable) and by narrow tested classifier recognizers in `tools/public-surface-diff/index.ts` | api-diff report, `tests/unit/tools/public-surface-diff-minor.test.ts` | WP17 inherits these compatibility shims. A declared type that hides run-time holes (`BatchedMeshState.geometries` after `deleteGeometry`) is a documented exception that WP11 must resolve in the next major. New recognizers must keep their must-still-fail tests |
| Agent-written provenance reviews (owner-delegated) for `ConvexHull.ts`, `MeshCompression.ts`, `mutable/Plane.ts`, `mutable/index.ts`, the aura-slam audio module and 27 runtime-audit candidates (Idol motion tables, the Perlin reference permutation, `LoaderUtils`, a `PoseMixer` comment) | `docs/prds/aura3d-native-provenance-record.json` | WP19 requires a human confirmation of these entries before a parity claim; the Perlin entry carries an open public-domain verification item |
| Spot-shadow tiles of 2048 or 4096 px gave a fractional scissor and `RENDERER_MOUNT_FAILED`; fixed by flooring `maxAtlas / 3` | `packages/rendering/src/shadows/LocalShadowBlocks.ts`, `tests/unit/lighting/parity-local-shadow-blocks.test.ts` | WP06 adds every shadow `mapSize` and atlas-size combination to its parameter tests |
| The unit cone is half as wide (base radius 0.5); `aura3d codemod cone-radius` keeps old widths | CHANGELOG 5.8.0, migration guide | Already in WP17's behavior-change inventory; use the codemod as the model for the other behavior changes |
| The 35 live games were audited and upgraded against 5.8.0 on a real GPU (Daytona macOS sandbox, Apple Paravirtual Metal) | commit `bf5bded23` | Produced the field findings listed under "Field findings from the 5.8.0 game pass" |

## Implementation work packages

The following twenty work packages cover the full appendix and the cross-cutting release work. Each row receives one accountable owner and all necessary secondary work-package links. Areas shared by materials, renderers and textures are integrated once; ownership must not leave a gap between teams.

### WP00 — Freeze the inventory and make closure evidence enforceable

Create a machine-readable completion ledger from the original matrix. Retain the frozen source CSV and its blob identity `722b2ead64ce4e7f3eb651307b0801ada8e1589b`. This brief assigns `R187-001` through `R187-798` by original data-row ordinal, excluding the header. These identifiers are new tracking IDs; never renumber them after sorting.

Each ledger entry must include the original identity tuple, original classification and gap text, corrected requirement, owning work package, public API/import path, implementation commit, test IDs, supported backend/platform cells, evidence artifacts, documentation and migration links, and final disposition.

Allowed dispositions are:

- **Existing implementation verified:** inherited code passes the required public-consumer and semantic checks.

- **Implemented and verified in this PR:** new or completed code passes the same checks.

- **Audit corrected with evidence:** the original comparison was factually wrong or duplicated another requirement; show the pinned upstream behavior and the exact correction.

- **Unresolved:** implementation, integration or mandatory evidence remains absent; this blocks the full-completion claim.

Expand aggregate rows into child requirements. For example, a node-library row covering many accessors requires a checklist of those accessors and their semantics. One representative function cannot close the family.

Add a coverage validator that detects missing IDs, duplicate IDs, dropped children, blank dispositions, evidence from a different candidate, and absent required backend results. Add focused negative tests proving these conditions fail the gate. Distinguish unsupported platform capabilities from untested supported capabilities.

**Acceptance:** all 798 original rows are accounted for; all 450 original unresolved rows have complete child coverage and a verifiable disposition; no genuine unresolved applicable requirement remains.

### WP01 — Reconcile branches and preserve inherited fixes

Begin from the actual integrated result of #1413. If that PR changes or merges after this brief, record the new parent commit and review its delta before applying the frozen requirements. Rebase or update the integration branch normally; retain this brief's original snapshot for audit history.

Inspect the available work branches and compare ancestry and patch identity before reusing work. The review found branches named `wip/parity-d1-game`, `wip/parity-s02-bundle`, `wip/parity-s04-materials`, `wip/parity-s05-loading`, `wip/parity-s07b-addons`, `wip/parity-s08-shading`, `wip/parity-s09-lights`, `wip/parity-s11-textures`, `wip/parity-s12-webgpu` and `wip/parity-s13-math-audio-xr`. Discover their current refs rather than assuming these names or old PR narrative labels identify the same commits.

Maintain a branch-disposition table: already integrated, integrated now, superseded, or rejected with reason. Resolve conflicts against current behavior and tests. Do not merge every branch blindly or add a second implementation of an API that already exists.

Capture main, inherited #1413 and candidate results separately. Retain improvements in direct rendering, loader laziness, lifecycle, material state, tone mapping, math and helper APIs where they pass. Identify tests which currently assert a defect and convert them only alongside the behavior repair.

**Acceptance:** every relevant branch or patch has a recorded disposition; the candidate contains one coherent implementation; inherited changes are tested but not counted twice as new functionality.

### WP02 — Renderer correctness, runtime identity and resource lifetime

Close the renderer rows assigned to core rendering, plus the cross-cutting runtime defects.

**Stable runtime objects.** Repair the registry behavior documented by the [retained-node-handle test](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tests/unit/agent-api/runtime-node-handle-after-scene-replacing-add.test.ts). Adding or removing an unrelated node must preserve the identity and live binding of surviving node handles. Empty-to-drawable transitions and supported remounts must preserve that contract. For removed nodes or deliberate scene replacement, define rebinding or explicit invalidation; stale writes must never appear successful while affecting no rendered object.

Test retained handles through transforms, parenting, visibility, material edits, animation, picking and worker updates. Verify the rendered result. Repeatedly looking up a handle is not a repair for the registry contract.

**Renderer behavior.** Complete custom sorting, render order, sort disabling, viewport/scissor, clear color/depth/stencil, layer/mip/face selection, copy/readback, explicit initialization, multidraw and supported multiview. Complete logarithmic/reverse-depth and exposure/tone-map/output controls across relevant paths. Keep target and texture details coordinated with WP08.

**Path transitions.** Preserve the existing direct rendering path. Adding or removing post effects, HDR requirements, transmission, environments, custom shaders or output settings must correctly switch paths without losing scene handles, physics, animation time, events or resources. Quality modes must report omitted content and cannot silently reduce work in a parity benchmark.

**Alternate renderers and capabilities.** Finish CSS2D/CSS3D transforms, layout, depth/occlusion and interaction, plus the SVG/projector behavior actually supported by r187. Complete standalone capability/error helpers and render-bundle invalidation. Check linear/sRGB transfer, dark ramps, HDR output and neutral-tone selection with numerical and rendered references.

**Lifecycle.** Cover multiple canvases and apps, owned and borrowed contexts/resources, state reset, lost WebGL contexts, lost WebGPU devices, recreation, resize, DPR changes, background/resume, asynchronous compilation and late asset completion. Disposing an app must stop callbacks and release owned resources exactly once.

**Failure isolation.** A failed custom shader or invalid WGSL stage must identify the material/pass and preserve healthy rendering where recovery is supported. Validate asynchronously before submission; do not suppress errors globally. GPU timing must handle unavailable/disjoint results and device loss without blocking or leaking queries.

**Acceptance:** actual rendered tests for every state transition; zero silently ineffective public operations; no callbacks after disposal; resource counts return to their expected baseline after repeated lifecycle cycles. Preserve the plain-scene first-frame draw and allocation gates.

### WP03 — Rendering cost, batching and large-scene performance

Use profiling to remove work that repeats when the scene is unchanged. The reviewed [Renderer.ts](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/packages/rendering/src/Renderer.ts) calls synchronous program warm-up collection during rendering; collection builds feature data even when programs are cached. Extend the existing [render-input caches](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/packages/engine/src/agent-api/compiler/renderInput.ts) rather than introducing a competing cache system.

Reuse program requirements, render queues, material/geometry features, lighting preparation and target configuration by revision. Invalidate correctly for material slots, geometry layout, lights/shadows, environment, clipping, fog, output/depth settings, backend and device generation. Preserve prewarming for initially offscreen objects and later arriving assets. Reuse arrays and typed buffers; keep existing on-demand scheduling, explicit stepping, callbacks, physics and time semantics.

Finish instanced and batched shadow/depth submission. The [benchmark methodology](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tools/bench-vs-threejs/METHODOLOGY.md) records a forest path with 287 draws versus seven in the comparator, and an alternative Aura path with eight draws. Confirm the current candidate first, then eliminate duplicated submissions while preserving the same transforms, alpha tests, shadows, clipping, culling and image. **Proposed target for that frozen fixture: no more than eight draws**, conditional on equivalent rendered work.

Measure static, moving-object, skinned, morphing, instanced, transparent and postprocessed scenes. Include scale sweeps toward 100,000 instances, 10 million visible triangles, 1,000 animated actors and 1 million particles where applicable. These are stress workloads, not an unmeasured promise of 60 FPS on every device. Fix assets, animation complexity, draw organization, visibility, resolution and quality. Publish capacity curves and failure thresholds.

Report median, p95 and p99 frame time, CPU and genuinely measured GPU time, first useful frame, allocation churn, GC pauses, live resources and memory over time. Allocation means bytes allocated during the interval, including collected objects; heap remaining after GC is a different metric.

**Acceptance:** retain all existing numeric gates; satisfy the hardware comparison on identical work; demonstrate correct invalidation; no major recurring preparation on unchanged frames. Freeze new allocation and scale budgets in a committed benchmark manifest before optimizing against them. For the minimal static fixture, use a proposed allocation target of no more than twice the matched Three.js measured churn, with the exact measurement floor and method fixed beforehand. Report all cold runs and the preregistered aggregate; never select the fastest run.

### WP04 — Minimal packages, optional features and complete download accounting

Measure the production consumer, not only an entry chunk. The #1413 narrative reports an approximately 1.517 MB gzip Vite entry; the historical [software benchmark report](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tools/bench-vs-threejs/results/AFTER-r187-software-gl.md) measures 2,936,526 gzip bytes across 61 JavaScript files for the cube session at an earlier commit. The [bundle analysis](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-bundle-size.md) uses another build snapshot and accounting scope. These figures cannot be treated as one final-candidate result.

Build seven clean consumers from packed candidate tarballs: minimal WebGL2 cube; PBR and shadows; glTF and its required decoding; HDR/environment processing; postprocessing; physics/game; WebGPU and compute. Measure entry bytes, all session JavaScript, WASM, assets, request count, parse/evaluate time and first useful frame. Pin build tools and compression settings.

Trace actual imports and initialization. Separate optional physics, decoders, advanced shader tooling, postprocessing, authoring tools and backend-specific initialization where feasible. A dynamic import still counts as eager when startup immediately invokes it. A cube that requests no physics must not download or initialize the physics engine. Preserve synchronous API contracts or introduce a documented compatible loading path; do not silently make existing operations asynchronous.

Validate package exports, side-effects metadata, tree shaking, types and worker/decoder URLs in production builds and non-root deployments. Keep the advertised default entry useful; an obscure minimal entry cannot be the sole basis for claiming that ordinary Aura usage is lightweight.

**Acceptance:** no unused optional systems in the minimal consumer's downloaded graph; all necessary deferred downloads counted through scenario completion; the existing eight-request first-load gate retained, counting all successful requests recorded by the harness. **Proposed additional target:** total JavaScript plus required WASM for the matched minimal scene is no more than twice the equivalent Three.js consumer's compressed total, using identical build/accounting settings. This is a new PR1414 requirement, not a reported current result. Freeze explicit budgets for the other six profiles after the baseline is reproduced, and preserve stricter existing repository budgets. A missed budget remains an open gap; increasing it is not a fix. The 5.8.0 re-baseline is the one recorded exception; WP04 reports progress back toward the 5.7.2 values.

### WP05 — Complete materials and shading

Own all 58 recorded unresolved material rows, including the low-priority material and utility families. Reconcile existing fixes against [material-option documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-material-options.md) and [shading-model documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-shading-models.md) before adding code.

Make every supported property work through the full chain: public builder and type, compiler, runtime material, render state, shader/pipeline and actual pixels. Cover primitives, imported models, material overrides, skinning, morphs, instancing, batching and live edits.

Complete transmission, volume, attenuation and dispersion after reproducing the recorded grey/unchanged-output probes. Finish clearcoat, sheen, anisotropy, iridescence, specular and IOR, including all texture slots, UV sets/transforms, channel selection, color spaces and combined use. Finish displacement, light maps, alpha behavior, object-space normals and the remaining standard-PBR options.

Complete side/shadow-side, depth functions/writes, color masks, stencil, custom blend equations/factors, polygon offset, vertex colors, flat shading, wireframe, tone-mapping opt-out, premultiplied alpha, alpha hash/to-coverage and supported two-sided single-pass behavior. Existing imported-model overrides must be validated on all applicable draw paths.

Complete basic, Lambert, Phong, toon, matcap, depth, normal and distance materials on imported and animated geometry. Instanced material variants must retain efficient native instancing where supported. Finish custom/raw shader uniforms, cache keys, invalidation, extension hooks and lifecycle.

Retain the complete long tail: subsurface scattering, procedural wood, LDraw conditional lines, toon variants, assignable velocity/depth/distance materials, customizable volume rendering, node-material variants/registry and uniform utilities.

**Acceptance:** paired property-on/off tests show the intended regional and numerical effect; fixed reference scenes meet documented tolerances; combinations such as skinning plus morphing plus material overrides work. A generated shader, changed uniform or nonempty image alone cannot establish material equivalence. Unsupported input must raise a precise error while the required implementation remains open.

### WP06 — Lights, shadows and environments

Own all 31 recorded unresolved rows. Use [lighting and shadow evidence](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-lights-shadows.md) as a starting inventory and re-run it on the integrated candidate.

Complete point/spot intensity, power, distance and decay; runtime targets; spherical-harmonic probes; cube-to-probe generation; and environment helper integration. Verify clustered, photometric and projected lights across the supported backends and materials.

Finish directional, point and spot shadow behavior across standard, classic, custom and node materials. Cover live bias/normal-bias/softness controls, map and camera settings, shadow side, alpha-hash casters, imported-model overrides, custom depth/distance materials and one-shot/frozen update policies. Resolve the interaction of PCSS selection and contact-hardening options; implement the remaining baseline-supported filtering and VSM/blur controls.

Make shadow capacity and light limits depend on actual supported capabilities. Exceeding a limit must produce an actionable diagnostic or documented fallback; requested lights and shadows cannot silently disappear.

Include progressive lightmaps, planar shadow meshes, grounded/debug/color environments, cascade/shadow helpers and lens flare occluded by scene geometry. Compare the actual r187 behavior: area-light shadows are not required merely because an area-light API exists.

Re-inventory scenes affected by corrected decay and sampler/material defaults. Provide migration images and explicit adjustments for applications that depended on old output, while retaining the corrected physical behavior.

**Acceptance:** moving lights/casters produce correct images; penumbra changes track occluder separation; frozen shadows avoid unnecessary submissions; parameter edits quantitatively affect lighting; all promised material and clustering combinations render. Preserve current equivalent lighting rows and color-management behavior.

### WP07 — Asset loading, format support and export

Own all 94 recorded unresolved loader/format rows. The complete appendix, [loading documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-loading.md) and [format documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-model-formats.md) define the inventory. Match the r187 subset of each format rather than promising every feature of an external format standard.

**glTF first.** Honor nearest/linear/mipmap/anisotropy sampler semantics, including transitions and shared textures. Finish per-texture UV selection on skinned meshes, extension maps, morph positions/normals/tangents, material variants through the runtime API, WebGPU material bindings and skinned-unlit rendering. Exercise scene hierarchies, transforms, cameras, lights, animation and supported extension combinations.

Prove Draco, Meshopt and Basis/KTX2 support with genuinely compressed assets. An uncompressed RGBA KTX2 fixture does not verify Basis transcoding. Provide standalone decoder APIs where required, worker distribution, non-root asset paths, cancellation and useful decoder errors.

Unify loading-manager URL modification, headers, credentials, base paths, handlers, cancellation, progress and caching across models, textures, environments, audio and workers. Complete loader hooks and serialization loaders. Eliminate accepted settings that affect models but silently fail for other assets.

**Keep all remaining formats in scope.** This includes every listed FBX, OBJ/MTL, USD, COLLADA, 3MF, AMF, Rhino, LWO, BVH, MD2/MDD, LDraw, KMZ, NRRD, PCD/PDB, PLY/STL, SVG, TDS, VOX, VRML, VTK, XYZ, G-code and MaterialX requirement; HDR/EXR/cube-HDR, DDS/KTX/PVR/TGA/TIFF/JXL/UltraHDR; fonts and LUTs; and every listed exporter. Reconcile already added parsers before implementation.

Export from a public scene/application representation that retains images, hierarchy, materials, skins, clips, cameras and lights as needed. A flattened render-list snapshot cannot substitute for lost semantic data.

**Acceptance:** versioned, licensed real fixtures plus synthetic edge cases; structure and transform assertions; rendered reference checks; animated and compressed combinations; export–reimport semantic round trips; bounded errors on malformed/truncated files; cancellation and missing-dependency tests. A registered file extension with no successfully loaded fixture remains unverified. Run the assets from the installed package, including its actual workers and decoders.

### WP08 — Textures, render targets and environment processing

Own all 25 recorded texture rows and the related renderer-target rows. The [texture/render-target document](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-textures-render-targets.md) already describes expanded format and update support. Verify the implementation rather than rebuilding from the stale three-format audit.

Test advertised color/depth/stencil, integer and packed formats against actual backend capabilities. Cover filtering, blending, multisampling, attachment compatibility, readback precision, mips, layers and cube faces. Reject unsupported combinations with named errors.

Complete compressed arrays/cubes, cube depth, external and video-frame sources, framebuffer copies, shared-source ownership, texture mapping modes, color-space metadata and comparison sampling. Preserve HDR values above one and correct source/decode color behavior.

Finish efficient subregion updates. The current documentation reports that WebGPU can upload a whole mip for a small edit; verify and implement the intended region upload. Pixel correctness and transferred-byte accounting are both required.

Verify standalone renderer draws into the new target types and PMREM scene capture on WebGPU, including the recorded low-level black-PBR case. Make environment filtering usable without avoidable main-thread stalls. CPU PMREM already exists; select worker/GPU execution where needed for comparable cost and preserve ownership/caching.

**Acceptance:** exact integer/channel checks, HDR and color-space round trips, face/layer/mip tests, actual bytes uploaded for partial updates, shared texture disposal, resize/rebind and device-loss recreation. Test cube captures as inputs to reflective materials. Capability boundaries must match the platform; claiming a format in an enum does not prove it can be rendered, filtered or read.

### WP09 — Post-processing, shared buffers and composability

Own all 37 recorded unresolved rows. Build on the chain and custom-pass work in [post-processing documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-postprocessing.md).

Expose scene-generated normal, depth, velocity, reactive and material/roughness/ID buffers where required. User-defined multiple outputs from a fullscreen post pass do not by themselves provide multiple outputs from scene materials. Integrate animated, instanced and morphed geometry on both backends.

Make builtin AO, reflections, DoF, TAA and motion blur composable with arbitrary scene/camera passes, public targets, persistent history, geometry stencil masks and supported worker rendering. Complete matrix/array uniforms, custom vertex stages and explicit GLSL/WGSL contracts. Validate custom shaders before submission and isolate failures.

Finish the audited SSAO/GTAO/SAO/SSGI paths, SSR with correct material/Fresnel/roughness inputs, denoisers, DoF, SMAA, SSAA, temporal upscaling, outlines including animated geometry, OIT and selective effects. Include stereo/anaglyph/parallax, texture/cube passes, scene transitions, LUT/tone-map integration and all remaining stylized-effect options.

Temporal state must reset correctly on camera cuts, resize, target changes and device loss. Dynamic insertion/removal of passes must not leak render targets or retain invalid history.

**Acceptance:** pass-order tests, mask isolation, actual buffer inspection, material-dependent reflection tests, moving actors and camera sequences, correct history invalidation and resource cleanup. Temporal features require frame sequences or videos, not a still screenshot. Preserve working LUT and tone-map APIs already present at the starting commit.

### WP10 — Node materials, shader tooling, WebGPU and compute

Own all node/shader/compute renderer rows and the linked material rows. The [TSL and WebGPU documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-tsl-webgpu.md) reports 181 supported names but also describes differences between lit and unlit paths. Count complete semantics and working compositions, not exported names.

Complete the frozen node families: statements/control flow, functions/overloads/structures, context/property/cache/bypass semantics, integer/unsigned/Boolean vectors, matrices and matrix uniforms, derivatives, tangents, normal mapping, noise/hash/bitwise operations, and required constructor/operator behavior.

Provide instance, skin, morph, camera, viewport, depth, material, environment and all required UV accessors. Finish cube/3D/array textures; explicit LOD, bias, gradients and loads; dimensions; triplanar/PMREM sampling; and lighting/shadow/material-slot integration.

Complete compute/storage resources, workgroups, barriers, atomics, dispatch/readback and indirect execution wherever the reference and supported backend provide them. Include graph serialization/loaders, MaterialX families, display/post nodes, line/point/sprite/volume node materials, GPU utility/sort families, shader libraries and the audited parser/transpiler/encoder utilities.

Use one coherent typed graph representation. Plain JavaScript must receive the same runtime validation as TypeScript users: a field rejected by types must not be silently ignored at runtime. Native extension APIs must preserve the extensibility represented by upstream node-class rows.

Resolve the WebGPU mip-zero workaround for texture sampling inside divergent control flow. Use legal gradient/LOD semantics that preserve the intended result; do not disable validation or force unrelated filtering globally. Backend-specific raw GLSL/WGSL code requires a clear backend contract.

**Acceptance:** every child node requirement compiles and renders or dispatches through public installed APIs; compare numeric and image results across applicable backends, lit/unlit paths, textures, animation and instancing. Include serialization round trips, malformed graphs, shader diagnostics and cache invalidation. Compiler-only tests cannot close rendering rows.

### WP11 — Geometry, scene graph, instancing and picking

Own all 87 recorded unresolved geometry rows, coordinating runtime identity with WP02. The full appendix and [geometry/addon/helper documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-geometry-addons-helpers.md) define the long tail.

Complete primitive arcs/ranges/caps and dimension conventions; shape/path/topology and UV utilities; half-float, interleaved and normalized integer attributes; externally owned buffers; and capability-aware attribute limits that reserve shader locations correctly. Connect custom per-instance attributes to public builders and actual shader inputs on both backends.

Finish batch sorting/custom sort, per-object culling, stable member identity, geometry replacement/deletion, supported instance morph/LOD behavior and correct edited bounds. Preserve groups, draw ranges, attributes, morph metadata and material assignments through serialization.

Complete raycasting for indexed/nonindexed meshes, animated and instanced content, batches, lines, points and sprites, including object/instance/index identity, near/far, layers and recursion. Verify upstream semantics before declaring a gap. The r187 [Sprite implementation](https://github.com/mrdoob/three.js/blob/r187/src/objects/Sprite.js) intersects the quad without texture alpha testing; the [Points implementation](https://github.com/mrdoob/three.js/blob/r187/src/objects/Points.js) uses the raycaster threshold rather than rendered point size. Correct the audit if it demands behavior absent from the comparator.

Finish fat lines/wireframes, line conversions, scene event dispatch and supported background/environment/fog/serialization behavior. Document how callbacks or other nonserializable state are handled; never silently drop supported state.

Retain curves, noise, color conversion/LUTs, parametric surfaces, box lines, NURBS, octrees, planar reflectors/refractors, water/flow maps, typeface extrusion, volume slicing, Gaussian splats, MD2/morph helpers, roller-coaster/city generators, GPU computation/deformation, meshlet utilities, scene/LDraw/sort utilities, UV/shadow debugging, selection overlays, HTML meshes/interaction, timers, uniforms/groups and 3D Tiles plugin requirements.

**Acceptance:** attribute edits change the intended rendered vertices/instances; culling/picking remain correct after edits; transparency order is stable; ownership/disposal is explicit; public geometry utilities match reference semantics. Preserve legitimate native APIs and provide migration mappings where signatures differ.

### WP12 — Animation, skinning, morphing, retargeting and IK

Own the five unresolved animation rows and regress the 18 originally equivalent rows. Use [animation/control documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-animation-controls.md) and the detailed matrix requirements.

Complete attached/detached skin binding, bind matrices/inverses, normalization, pose and world-space behavior. Provide full skeleton/bone scene integration or an equivalent adapter, with actual GPU bone-texture upload and lifecycle.

Finish position, normal, tangent and supported color morphs, relative/absolute conversion, and the correct uniform/texture/CPU execution paths. Complete retargeting options involving world transforms, loaded hierarchy cloning, target naming and independent skeletons. Finish CCD IK agreement through the actor path and a real rendered helper.

Keep mixer/action behavior, interpolation, clip blending and lifecycle intact. Verify combined animation, skinning, morphing, material overrides and instancing where supported.

**Acceptance:** loaded glTF actors, multiple roots, scaled/transformed parents, nonidentity bind poses, two independently animated clones, numeric bone/weight comparisons and visible deformation. WebGPU morph-normal/tangent tests must inspect shading rather than silhouette alone. Disposal must release animation bindings and owned GPU resources.

### WP13 — Cameras, controls and input

Own all 12 recorded unresolved camera/control rows. Reproduce the matrix's ArrayCamera observation: the last WebGL2 viewport can disappear after the first frame for the recorded material path. Resolve the actual cause and verify ordinary unlit and animated materials on both backends. Exercise at least three consecutive frames with independent viewport edits.

Complete CubeCamera capture, HDR targets, mip generation and efficient GPU copy/attachment paths where supported. A six-face CPU readback/reupload is insufficient proof of a production capture path. Test the result on reflective scene materials.

Finish real TransformControls gizmos with translation, rotation, scale, local/world space, snapping, pointer capture and cancellation. Rendering test boxes around reported segments does not prove the library draws its controls.

Complete Arcball focus/options/events, true trackball/fly rotation, DragControls rotate/group/recursive options, FirstPerson input semantics, pointer-lock target rebinding on reconnect, Orbit camera-up changes, touchscreen Map/Orbit behavior and HTML-in-3D interactions. Preserve intentional native defaults with a documented mapping.

**Acceptance:** perspective/orthographic/view-offset/zoom/near/far cases; mouse, wheel, keyboard and touch; headed pointer lock/unlock; canceled drags; reconnect/disconnect; listener cleanup; multiview rendering and reflective cube-capture use. Controls must remain correct after runtime scene edits and device/layout changes.

### WP14 — Math, helpers and geometry-tool integration

Own all 15 unresolved math rows and 14 helper rows. Several listed APIs already exist, including interpolants and mutable math classes; verify their installed exports before changing implementation.

Check all required math methods against r187: chaining and mutation semantics, clone/copy independence, degenerate/empty bounds, projection conventions, plane serialization, MathUtils operations/constants, and argument-order differences. Test interpolant endpoints, irregular/duplicate keys, reused buffers and quaternion normalization.

Complete live camera/light/box/skeleton helpers that follow the actual scene objects. Finish shaded light-probe spheres/grids, texture-content quads, audio cones, plane glyphs, solid arrowheads and view-gizmo interaction. Verify updates after animation, transforms, visibility and disposal. If the supported capture contract includes a DOM helper, implement and test the capture path explicitly.

Resolve helper behavior in worker apps according to the promised API. Finish MikkTSpace tangent integration with standard normal-mapped custom geometry; returning a tangent attribute for custom shaders alone does not prove standard-material shading uses it.

**Acceptance:** package-level differential math tests and rendered helper tests; helpers track their bound objects across runtime changes; capture, interaction and worker behavior match documentation; no duplicated math implementations introduced merely to match a class name. Source inventory: [geometry/addon/helper documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-geometry-addons-helpers.md).

### WP15 — Audio and browser lifecycle

Own all four unresolved audio rows and preserve the equivalent row. Existing AudioSource filters, listener controls and context replacement must be verified rather than assumed absent.

Complete buffer, media-element, media-stream and node-source behavior; playback-control flags; play/pause/stop/resume; rate/detune; loop points; gain and filtering. Replace/remove filters while playing without duplicate graph connections. Finish listener input/filter/master-volume chains and scene attachment, positional distance/cone/panning semantics and live transforms.

Specify ownership for borrowed contexts, streams and nodes. Context replacement must reconnect correctly; disposal must preserve external resources that the app does not own. Test gesture unlock, suspended/resumed contexts, background/visibility changes and mobile-browser lifecycle.

**Acceptance:** numerical signal tests using OfflineAudioContext or an equivalent real audio graph for gain/filter/routing; live supported-browser tests for gesture and session behavior; correct positional updates and cleanup. Mocks alone cannot certify audio output. Preserve any native adapter-based equivalent with a usable documented migration path.

### WP16 — XR, input models, AR integration and supported hardware

Own all 12 unresolved XR rows and regress the eight equivalent rows. Existing XRInputRig work already supplies grip/ray/hand nodes, primitive visuals and pinch behavior. Validate it after the runtime-registry repair in WP02.

Complete profile-based controller models with driven buttons/axes, skinned hand models, pinch/pointer behavior, estimated-light/environment application, detected-plane geometry and material depth occlusion. Raw callbacks that deliver data do not close rows requiring integrated rendering.

Finish composition layers, multiview and WebGPU XR integration wherever the referenced API is supported on the tested platform. Implement capability negotiation and a useful non-XR fallback. Test source disconnect/reconnect, reference-space reset, session enter/exit, background/resume and resource recovery.

**Acceptance:** real supported headset/browser results for claimed hardware behavior, together with deterministic mock/emulator coverage for edge cases. Missing hardware evidence stays unresolved; changing a row to not applicable cannot turn an untested supported capability into a pass. APIs unsupported by both implementations on a platform are reported as platform limitations with the tested fallback. Publish exact device, browser, OS and feature negotiation results.

### WP17 — Public API, documentation, migration, React and agent authoring

Finish the developer experience using the installed package as the source of truth. Every public export needs an accurate reference entry, parameters/defaults, lifetime rules, supported backend/platform behavior and at least one executable usage example or a justified grouping with a tested example. An internal implementation without a public import path does not close a public capability row.

Regenerate declarations, export manifests, API reference, package README examples, bundle reports, `aura.exports.json`, `llms*.txt` and relevant skills. Re-run documentation extraction, typechecking and example execution. Resolve stale or broken examples rather than retaining an impressive example count. Validate links and decoder/worker/asset URLs.

Provide migration mappings for every applicable audited Three.js capability. Distinguish source compatibility, automated semantic conversion and documented manual conversion. A codemod must preserve scene behavior or produce an actionable diagnostic; renaming a symbol and calling it exact is insufficient. Zero pending mappings and zero applicable capabilities without a usable migration route. Retain legitimate approximate translations only with documented limitations and successful behavior tests.

Create a proposed evaluation suite of at least 100 representative Three.js-to-Aura ports across rendering, assets, animation, controls, shaders, post, audio and XR where automation is possible. Cover every audited capability through these ports plus focused fixtures. Record visual/behavioral equivalence, manual changes, generated diagnostics and package imports. The number is a new acceptance target, not an existing completed test count.

Verify the existing React integration's mount/update/unmount lifecycle, StrictMode behavior, events, async assets, resize, cleanup and SSR-safe import/hydration boundaries where supported. Describe how a React application migrates; do not promise arbitrary React Three Fiber plugin compatibility without an implemented and tested adapter.

For agent authoring, publish accurate machine-readable exports/options and executable recipes. Evaluate at least 100 held-out tasks against the final docs/package, with a fixed model/version, context and retry budget. Require at least 95% successful compile-and-run outcomes after the permitted repair budget, zero invented supported APIs in accepted results and full disclosure of failures. These are proposed new targets. Keep agent success separate from capability completeness; passing 95 tasks cannot excuse an unresolved library feature.

Inventory behavior changes: cone dimensions, unresolved circle/ring conventions, nearest sampling, light decay, tone mapping, material defaults and lifecycle. Provide before/after images, explicit source migrations and compatibility options where appropriate. Update affected applications deliberately.

**Acceptance:** reference/export/type alignment is complete; all shipped examples pass; every applicable capability has a usable migration path; React/agent evaluation is reproducible. API and documentation claims must match runtime behavior for both JavaScript and TypeScript.

### WP18 — Cross-browser hardware proof and application regression

Define the hardware matrix before claiming completion. Include representative Apple Silicon, Windows integrated and discrete graphics, Android Adreno and Mali, iPhone/iPad Safari, and supported XR hardware for the XR claims. Record exact devices, OS/browser versions, GPU/driver/adapter and capability results at test time. Test the release's supported browser set on the relevant platforms rather than asserting unverified availability.

Run WebGL2 throughout supported cells. Run WebGPU where actually supported, with a tested fallback or clear unsupported result elsewhere. Software renderers and emulators provide useful deterministic checks but cannot stand in for hardware evidence.

Exercise the six benchmark scenarios and the existing five-scene P7 subset; advanced material and graph combinations; compressed and animated assets; loss/recovery; resize/DPR; multiview; asynchronous loading/cancellation; error isolation; resource ownership; color/depth accuracy; and input/lifecycle behavior. Use real headset sessions and real browser audio policies where applicable.

Rebuild the full current examples/showcase/application roster from the repository. #1413 describes 35 showcase games, but the release checklist must use the current inventory. Run representative interaction paths, screenshot/sequence comparisons, startup checks and load/render/dispose cycles. Compare corrected visuals intentionally rather than regenerating all snapshots indiscriminately.

Use controlled soak runs: repeated creation/disposal cycles and sustained animated scenes, with documented duration and workload. Verify live resource counts stabilize after warm-up and returns to baseline, and memory does not grow monotonically from leaked objects. Do not infer GPU memory usage from JavaScript heap alone.

**Acceptance:** all mandatory supported hardware cells are present and pass; image tolerances are justified before evaluating the candidate; regressions have diagnoses and fixes. If a hardware runner is unavailable, continue all other authorized work and leave that cell explicitly blocked. The release remains unverified until the cell is completed.

### WP19 — Clean package, release candidate and claim reconciliation

Run the repository's real build, type, unit, browser, package and release checks against the final integrated candidate. The #1413 report includes inherited typecheck/unit failures; those are evidence to investigate, not a waiver for a production-ready release. Fix failures within required release gates or correct demonstrably obsolete tests with documented reasoning. Do not remove required tests, suppress errors or relabel failures solely to obtain green output.

Run the existing `verify:npm-release`, `check:release` and relevant source/dist, export, tarball, documentation, benchmark, graph and claim-lineage checks, using the current package scripts. Retain the no-Three-runtime-dependency requirement: Three.js is a comparator/test dependency, not a hidden implementation behind Aura exports.

Install candidate tarballs in clean consumers. Verify entry points, types, optional exports, package files, production bundling, decoder/WASM/worker distribution, subpath assets and browser startup. Test supported build modes; source aliases inside the monorepo are not release evidence.

Review the provenance/digest changes identified by #1413 and current repository policy. Preserve attribution/licenses and complete generated skill/reference synchronization. Follow the checked-in remote runner and release workflow; use existing scripts rather than invented command names. Read applicable repository and local policy when implementation begins.

Produce a candidate version recommendation and changelog based on actual compatibility changes. This brief does not prescribe an arbitrary major version. Prepare a reviewable release candidate; merging, publishing and deployment follow the owner's existing authorization and release policy.

**Acceptance:** required checks pass on the final candidate and matching tarballs; generated artifacts are current; claims point to those results; the remaining-applicable-gap count is zero after documented audit corrections. Any unresolved required result blocks the full-parity release claim.

## Required gates and benchmark rules

### Preserve the existing thresholds

The following are existing requirements from [gate.mjs](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tools/bench-vs-threejs/gate.mjs) and [frame-cost.spec.ts](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tests/browser/frame-cost.spec.ts). They remain minimum requirements; the full ledger and added production gates are stronger.

| Gate | Required result |
| --- | --- |
| P1 — cube steady-state total frame | Median no more than 5 ms |
| P2 — CPU inside the cube frame | Median no more than 0.5 ms |
| P3 — benchmark navigation to first frame | No more than 500 ms |
| Frame-cost mount to first frame | No more than 500 ms; preserve this distinct timing interval |
| P4 — draw submissions | Cube no more than one; PBR fixture no more than 25 |
| Plain first-frame resources | Zero framebuffer allocations; zero renderbuffer allocations; no more than one linked program and two shaders |
| P5 — first-load requests | No more than eight successful requests counted by the existing harness |
| P6 — software forest | Completes within five minutes and no more than three times the matched Three.js MSAA frame time |
| P7 — real-GPU performance | Aura no slower than the equivalent Three.js MSAA arm on every required P7 scene |
| Q1 — skinned exposure | Mean luma within 10%, supplemented with local/material fidelity checks |
| Q2 — console | Zero unexpected warnings/errors, with every required scene present |
| D1 — hello-cube source | No more than 12 lines and 210 tokens under the existing counting method |
| D2 — shader-water source | No more than 80 lines and 1,386 tokens under the existing counting method |
| D3 — silent no-ops | Zero |
| C1 — capability audit | Zero unresolved required partial/experimental capabilities |
| M1 — existing codemod count gate | Preserve the existing maximums of 100 approximate, 20 none and zero pending; additionally require a usable verified migration route for every applicable capability |
| T1 — existing benchmark tally | Preserve the at-most-30 Three.js-better-row gate; additionally require complete mandatory data and the stricter performance/fidelity gates |

The new requirements in this brief include complete row/child coverage, the proposed eight-draw forest target, the proposed twice-comparator minimal-download and static-allocation budgets, clean consumers, complete hardware evidence and the authoring/migration evaluations. Label them as new requirements in reports. Do not present them as measurements already achieved.

### Fix the gate logic before using it as proof

The reviewed gate has five relevant weaknesses: Q2 can pass with some scenes missing; its broad GL Driver Message filter can hide unexpected GPU warnings or errors; C1 treats removal from public copy as resolution; T1 can pass without complete measurable coverage; and default exit behavior enforces T1 plus explicitly claimed targets rather than automatically enforcing every release requirement. Source: [gate implementation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tools/bench-vs-threejs/gate.mjs).

For this release, commit an explicit mandatory-target and evidence manifest. All its targets must be evaluated and pass. Missing results, wrong candidate hashes, failed scenes, absent comparator arms and required skipped hardware cells must produce a blocking result. Adding a narrower claim list cannot bypass the manifest.

Remove “removed from public copy” as closure for a required capability. Documentation correction remains useful, but the corresponding implementation requirement stays open. Limit Q2 exemptions to the documented harness-origin readPixels stall notice. Unexpected driver warnings/errors and page errors must block release. Keep focused negative tests proving each missing-data, claim-removal or unexpected-error case blocks completion.

### Compare the same work

Use the pinned comparator and preserve the established historical procedure: 640 × 360, DPR 1, declared tone mapping, ten warm-up frames, sixty measured frames and three cold loads, with recorded scenario exceptions. Add realistic desktop/mobile resolutions as separate profiles. Preserve the original frame-cost aggregation rather than choosing the fastest load.

Match geometry, triangle visibility, textures, animation time, skinning/morph work, camera, lights, shadows, tone mapping, antialiasing, post effects and output quality. Check actual GPU work; an arm labelled MSAA is not valid if a path transition bypasses its promised settings. Report automatic/default behavior and quality-matched behavior separately when they differ.

Predeclare run order, repetition count, warm-up and noise handling. Publish raw samples, median/p95/p99 and relevant counters. Rerun inconclusive results; do not hide a failed run by reporting a favorable repeat. Rounded zero CPU samples cannot support meaningful speed ratios.

Q1's whole-image luma can hide local errors. Add object/material-region comparisons, dark/color ramps, alpha/transmission checks, numeric shader/reference values and temporal sequences. For the existing direct-versus-HDR comparison, preserve the documented mean-error tolerance of 2/255 and interior maximum of 6/255, with separately bounded silhouettes. Other scenes need their own preregistered tolerances. Source: [render-path evidence](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-render-path.md).

Each evidence artifact must identify candidate commit, package/tarball hashes, lockfile, comparator version, command, fixture hash, backend, browser/OS/GPU/driver, viewport/DPR, quality settings and timestamp. Preserve raw data and enough scripts/assets to reproduce the result.

## Beating Three.js: win targets

The completion contract above is capability parity. Parity alone does not make Aura3D the better choice; several parity gates deliberately concede ground (minimal download and allocation up to twice the comparator, up to 30 benchmark rows where Three.js wins, "no slower" on P7). This section adds separately reported **win targets**. They are proposed new targets, not current results. Missing a win target does not block the parity claim, but no public "beats Three.js" or "faster than Three.js" wording may ship until the matching target passes on the final candidate with the evidence rules above (and the honest-claims test stays green).

| Target | Proposed win condition | Measured by |
| --- | --- | --- |
| W1 — frame time | On the P7 real-GPU scenes, Aura median frame time at least 10% lower than the matched Three.js arm on at least four of the five scenes, and no scene slower | existing P7 harness, raw samples |
| W2 — CPU per frame | Aura main-thread CPU per frame lower than Three.js on the static, moving, skinned and instanced fixtures | WP03 fixtures |
| W3 — download | Minimal WebGL2 consumer total JS+WASM no larger than the matched Three.js consumer (the parity floor stays at twice) | WP04 clean consumers |
| W4 — first useful frame | Lower than Three.js on the seven WP04 profiles, cold load, same network profile | WP04 clean consumers |
| W5 — source size | Hello-cube, PBR-shadows, glTF-viewer and shader-water scenes in no more than 50% of the lines and tokens of the idiomatic Three.js version | existing D1/D2 counting method, extended |
| W6 — agent authoring | On the same 100 held-out tasks, Aura compile-and-run success at least 15 points higher than Three.js with the same fixed model, context budget and retries | WP17 evaluation, run twice (Aura docs, Three.js docs) |
| W7 — batteries included | Each of the following works from the installed package with no third-party add-on, and each has a test: typed hashed assets, look presets, game kit (loop, HUD, input, autoplay), physics, audio cue banks, deploy checks, codemods | capability tests |
| W8 — robustness | Zero silent no-ops across every public option (D3) and zero frames with silently skipped draws (see F2), where the matched Three.js scenario is not held to the same bar | WP02, WP17 |

Areas where Aura already leads (W7) must not regress while parity work lands; WP18 reruns their tests at every integration.

## Field findings from the 5.8.0 game pass

Upgrading the 35 live games against 5.8.0 on a real GPU (December 1, 2026) found defects and costs that the audit rows do not capture. Each becomes a requirement under the named work package:

| ID | Finding | Evidence | Requirement |
| --- | --- | --- | --- |
| F1 | `environments.hdri({ texture: <plain object> })` was accepted and never loaded the HDRI; the scene silently used the fallback environment. Heatsink looked flat for months; switching Bunker Zero to the working `url` form turned its tuned scene into black silhouettes | Heatsink fix in `bf5bded23`; Bunker Zero A/B captures | WP08/WP17: a texture-like option that cannot be resolved must throw or report a named diagnostic (D3). Add a test per environment input form |
| F2 | On WebGPU, Iron Crown sometimes renders one frame where every lit material is black and only additive effects draw, on the first spawn of a special move's effects; seen on an M4 Max and on a cloud Mac, with or without reduced motion | Iron Crown burst captures | WP02/WP10: pipeline compilation for newly needed variants must not silently drop draws. Precompile likely variants, hold the previous frame, or report the skipped draws; add a frame-sequence test that spawns new light/material variants mid-scene |
| F3 | Contact-hardening sun shadows cost about 30% of frame rate (Pips Big Leap, WebGPU, 1280×720; 48 shadow samples per pixel); each extra shadow-casting spot or point light cost 20–50% (Bank Shot, Top Tennis, Aura FC, Last Train, Vault Breakers) | game-pass captures | WP06/WP03: frame-cost budgets per shadow feature on the P7 hardware; a cheaper contact-hardening variant tied to the quality tier; per-light update-on-change for static casters |
| F4 | Point-light shadows draw every caster into all six cube faces | Last Train trial | WP03/WP06: per-face caster culling before point shadows count as production-ready |
| F5 | Many game roads and terrains use custom or portable shader materials that do not receive contact hardening or the new shadow options | runner, Strange Orbit, Serpentine, Roadster Hours, Cloud Runner | WP05/WP10: custom and node materials receive the same shadow/lighting features through a documented include or node, or the limitation is a named diagnostic |
| F6 | The shared art-direction audit (`packages/game/src/art/audit.ts`) allows one shadowed light per genre, so games cannot adopt multiple shadowed lights without failing their own tests | Last Train, Aura Hoops, Aura Links | WP17: the game kit's art rules follow the engine's supported shadow budget, with a per-genre override |
| F7 | Cross Hop runs at 7–37 fps with the page CPU near 1000 ms/s while the GPU is mostly idle; the game's own code is about 1% of CPU. Top engine costs: `createProductionRuntimeRendererInputOwned` 5.3%, `referencedFrameBindings` 4.5%, instance model matrices 7.4%, `runtimeNodes` snapshot/`setInstances` 6.9%, GC 4.3% | CPU profile from the game pass | WP03: add Cross Hop (or an equivalent instanced, many-node scene) as a frame-cost fixture; it must reach the hardware target with unchanged-frame preparation removed |
| F8 | Engine-level fixes reached all 35 games through the site build, and the game pass ran entirely on a cloud Mac with real Metal | `bf5bded23` | WP18: keep the full-roster boot/autoplay smoke (ready, 0 exceptions, 0 failed requests, motion) as a mandatory gate on every integration |

## Integration order and accountable ownership

Provision hardware and clean-consumer runners during the baseline stage so missing access is discovered early. Assign one integration owner and one accountable owner per work package and ledger row. Do not allow shared infrastructure to become unowned.

| Stage | Work packages | Exit condition |
| --- | --- | --- |
| 1 — Baseline and reconciliation | WP00, WP01; begin WP18 runner preparation | Frozen inventory, source corrections, branch dispositions and reproducible starting results |
| 2 — Core behavior and ordinary-scene cost | WP02, WP03, WP04 | Stable handles/lifecycle, correct render transitions, meaningful benchmark and package measurements |
| 3 — Shared rendering substrate | WP05, WP08, WP10, geometry portions of WP11 | Coherent materials, textures, targets, attributes, node contracts and shader diagnostics |
| 4 — Complete application capabilities | WP06, WP07, WP09, remaining WP11, WP12–WP16 | Every capability family implemented and integrated; no low-priority backlog omitted |
| 5 — Public consumer and developer experience | WP17, continuous WP18 | Public exports/docs/migration and full applications exercise the candidate package |
| 6 — Final integrated candidate | WP18, WP19 and WP00 closure validation | All required tests, devices, budgets, claims and per-row evidence pass on matching artifacts |

Some stages run in parallel when their dependencies are satisfied. Perform targeted checks as features land, then run the integrated release gates after the batch is coherent. A work package cannot close solely on an isolated branch or internal-source test.

Maintain a concise progress report with completed row IDs, unresolved requirements, newly discovered defects, evidence links and the next dependency to resolve. Report hardware blockers immediately and continue independent implementation. Do not repeatedly ask the owner to approve ordinary debugging, integration or reversible corrections already inside the authorized scope.

There is no credible fixed delivery estimate before WP00/WP01 establishes how much of the 450-row audit is already implemented. Report estimates by work package after reconciliation, with dependencies and uncertainty. Completing a subset is useful progress but does not satisfy this full-scope release.

### Phasing and hardware provisioning

The full specification remains one completion contract, but it ships in two releases so that working improvements reach users without waiting for the long tail:

| Release | Scope | Claim allowed |
| --- | --- | --- |
| 5.9 (minor, no breaking API) | Stages 1–2 (WP00–WP04), the 58 high-priority rows, F1–F8, W1–W4 measurement, recovery toward the 5.7.2 bundle budgets | "N of 450 rows closed with evidence"; no parity or "beats" wording unless the matching gate passes |
| 6.0 (major allowed) | Stages 3–6, all remaining rows, the hardware matrix, W5–W8 | The completion statement, only when every checkbox is true |

Hardware runners are provisioned in stage 1, not discovered at the end:

| Cell | Available now | Needed |
| --- | --- | --- |
| Apple Silicon, Chrome/Safari, WebGL2 + WebGPU | Owner M4 Max; Daytona macOS sandboxes (Apple Paravirtual Metal, verified for headless Chrome WebGL2/WebGPU) | Real-device Safari runs on macOS for the Safari cell |
| NVIDIA discrete, Linux/Windows | Daytona Linux GPU sandboxes (RTX 4090, L40S) for Chrome on Linux | A Windows host with integrated and discrete GPUs |
| Android Adreno and Mali, iPhone/iPad Safari | None | Physical devices or a device cloud; a new SaaS subscription is an owner decision |
| XR headset | None | A supported headset and browser for every claimed XR behavior |

Until a cell is provisioned it stays explicitly blocked, as this brief already requires.

## Deliverables and final review checklist

This PR commits the engineering brief and complete capability backlog. Produce the remaining implementation and verification deliverables using the repository's established report conventions.

| Deliverable | Required contents |
| --- | --- |
| Engineering brief | [This committed specification](./PR-1414-FULL-PARITY-AND-PRODUCTION.md) |
| Capability backlog | [All 450 original unresolved rows](./PR-1414-COMPLETE-CAPABILITY-BACKLOG.md), including their original descriptions and references |
| Frozen baseline | Original CSV, source commit/blob identity and comparator pin |
| Completion ledger | Every original row and child requirement, owner, disposition, implementation and evidence |
| Branch/integration record | What was inherited, integrated, superseded or rejected |
| Capability tests | Public-consumer semantics, backend rendering/compute and relevant negative cases |
| Performance report | Comparable before/after raw data, CPU/GPU/latency/allocations, draw counts, scale curves |
| Bundle report | Seven installed-consumer profiles with complete JS/WASM/asset accounting |
| Hardware report | Device/browser/driver matrix, all mandatory results and reproducible commands |
| Fidelity report | Numeric/image/sequence comparisons and justified tolerances |
| Migration report | Complete mappings, executable ports, behavior changes and affected-app adjustments |
| Documentation package | Generated types/exports/reference/examples, machine-readable context and skills |
| Release candidate evidence | Tarball identities, clean-install checks, complete gate output and proposed changelog/version |
| Win-target report | W1–W8 results with raw data, labelled as passed, failed or not yet measured; the only basis for any "beats Three.js" wording |
| Field-finding closure | F1–F8 each with its fix commit, test and evidence, or an explicit open status |

Final checklist:

- [ ] The original 798-row inventory is intact and traceable.

- [ ] All 450 original unresolved rows have evidence-backed dispositions and complete child coverage.

- [ ] No genuine applicable capability remains weaker, missing or unverified.

- [ ] The 301 originally equivalent rows have been regression checked.

- [ ] Every audit correction is justified against pinned upstream behavior; no hidden denominator reduction.

- [ ] All required public APIs work from clean installed packages.

- [ ] WebGL2/WebGPU behavior and platform boundaries match the documented contract.

- [ ] All required performance, bundle, allocation, fidelity and lifecycle gates pass.

- [ ] Every required hardware cell is present; software/emulator results are labelled accurately.

- [ ] No silent no-ops, missing evidence or narrowed claim list can pass the release gate.

- [ ] The complete current application/example roster has been checked and affected scenes migrated.

- [ ] Documentation, export manifests, types, examples, codemods and agent recipes agree with runtime behavior.

- [ ] Required build, type, unit, browser, provenance and package/release checks pass.

- [ ] Field findings F1–F8 from the 5.8.0 game pass are closed with evidence or listed as open conditions.

- [ ] The 5.8.0 compatibility shims, budget re-baseline and agent-written provenance reviews are reconciled; a person has confirmed the provenance entries.

- [ ] Win targets W1–W8 are reported separately; public superiority wording appears only for targets that passed.

- [ ] The PR description links to the final candidate's evidence, distinguishes inherited/new work and discloses any remaining condition.

**Completion statement to use only after implementation and verification:** “The release closes every applicable requirement in the frozen Three.js r187 parity inventory, including all 450 originally unresolved rows, with documented audit corrections and per-capability evidence. The installed candidate passes the required performance, fidelity, lifecycle, migration and hardware gates.”

If any checkbox remains false, report the exact gap. Do not use that completion statement.

## Implementation handoff

Implement this full specification against the integrated successor of PR #1413. Start by reading applicable repository instructions and establishing the current head. Preserve the frozen r187 comparison and the complete companion backlog.

Reconcile existing implementations and work branches; repair the evidence gates; then complete every work package and every required child capability. Use native Aura implementations with documented public APIs and clear migration mappings. Keep optional systems out of minimal consumers, preserve verified #1413 improvements and resolve underlying runtime defects.

Work autonomously through routine implementation, integration, tests, documentation and candidate preparation within the owner's authorization. Produce concrete code and evidence, not only a revised roadmap. Do not stop after high-priority or medium-priority rows; all recorded priorities remain included. If an external resource such as a hardware runner is unavailable, finish independent work and identify the exact remaining verification condition.

Deliver the complete candidate and the evidence package above. Make the final review about working behavior and reproducible results.

## Primary source index

- [PR #1413 description and state](https://github.com/auraoneai/aura3d/pull/1413).

- [Frozen r187 parity matrix](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/comparisons/threejs-r187-parity/matrix.csv).

- [Complete 450-row backlog](./PR-1414-COMPLETE-CAPABILITY-BACKLOG.md).

- [Repository instructions](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/AGENTS.md).

- [Benchmark gate](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tools/bench-vs-threejs/gate.mjs), [methodology](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tools/bench-vs-threejs/METHODOLOGY.md) and [historical software results](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tools/bench-vs-threejs/results/AFTER-r187-software-gl.md).

- [Frame-cost tests](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tests/browser/frame-cost.spec.ts), [render-path report](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-render-path.md) and [bundle analysis](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-bundle-size.md).

- [Material options](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-material-options.md), [shading models](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-shading-models.md), [lights/shadows](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-lights-shadows.md).

- [Loading](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-loading.md), [formats](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-model-formats.md), [textures/targets](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-textures-render-targets.md), [post-processing](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-postprocessing.md).

- [TSL/WebGPU](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-tsl-webgpu.md), [animation/controls](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-animation-controls.md), [geometry/addons/helpers](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-geometry-addons-helpers.md).

- [Runtime handle defect characterization](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tests/unit/agent-api/runtime-node-handle-after-scene-replacing-add.test.ts), [imported model render state](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/packages/engine/src/agent-api/compiler/modelRenderState.ts), [native WebGPU neutral tone mapping](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/packages/rendering/src/webgpu/NativeToneNeutral.ts).

- Official pinned upstream references are retained per row in the appendix; audit corrections must resolve those references at r187.

Repository source links in this brief are pinned to the reviewed commit unless explicitly identified as a live PR or repository link. Historical benchmark numbers are illustrative evidence of the remaining questions, not freshly measured candidate results.
