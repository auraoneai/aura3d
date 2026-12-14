# Aura3D · Full rendering parity and production readiness

**PR #1414 · Engineering audit and implementation specification · 13 December 2026**

[Current execution status](#current-execution-status--remaining-work) · [Current inventory](#current-inventory) · [Hardware observations](#hardware-observations) · [Effect decisions](#effect-decisions) · [Delivery order](#delivery-order) · [Implementation work packages](#implementation-work-packages) · [Visual benchmarks](#visual-benchmarks) · [Competitive targets](#competitive-targets) · [Deliverables](#deliverables-and-final-review-checklist)

## Current Execution Status & Remaining Work

This is an execution checkpoint, not a change to the frozen audit or a parity qualification. A merged implementation does not close a row without its required candidate evidence.

**Merged.** [PR #1419](https://github.com/auraoneai/aura3d/pull/1419) landed on `main` at `1bfb3409e`.

- **Release evidence:** Hardened the benchmark gate, closure validator and source identity checks; normalized declaration paths in the public API comparator; added the packed-consumer esbuild checks, including the stock WebGL2 cube; adjusted ACR runner timeouts and browser selection.
- **Renderer and runtime:** Fixed retained runtime handle identity, HDRI validation and orientation/pole sampling, WebGL2 dark-ramp precision, and authored WebGPU cube-camera capture. Extended precompile and offscreen/multiview frame hold; wired point and spot light decay and WebGPU indirect compute dispatch.
- **Materials, assets and packaging:** Landed sampler and PMREM corrections, material parity fixes, glTF/COLLADA/KTX2/Meshopt fixes, asset import preflight, and Rapier/Recast optional-peer deferral.

**Release target: 5.9.0 (minor).** [PR #1437](https://github.com/auraoneai/aura3d/pull/1437) landed the version bump. All 32 follow-up PRs (#1420–#1451) are merged through `fe0ff1515`. This checkpoint is not a release approval or a parity claim.

| PR | Merge on `main` | Title |
| --- | --- | --- |
| [#1420](https://github.com/auraoneai/aura3d/pull/1420) | `46cd971c1` | fix(rendering): preflight direct-to-canvas forward programs & update r187 parity plan |
| [#1421](https://github.com/auraoneai/aura3d/pull/1421) | `fe7d8bb54` | feat(materials): port material-level wireframe from wip/parity-s04-materials |
| [#1422](https://github.com/auraoneai/aura3d/pull/1422) | `635838295` | feat(loading): port full Radiance HDR axis/sign support from wip/parity-s05-loading |
| [#1423](https://github.com/auraoneai/aura3d/pull/1423) | `ac15d7560` | feat(webgpu): port shader-graph dFdx/dFdy and TSL fwidth from wip/parity-s12-webgpu |
| [#1424](https://github.com/auraoneai/aura3d/pull/1424) | `25681f1cc` | docs(parity): reconcile non-runtime wip/parity-* docs, tests, and matrix rows |
| [#1425](https://github.com/auraoneai/aura3d/pull/1425) | `e930ba12b` | feat(shading): port PBR displacement, alpha, and light-map slots from wip/parity-s08-shading |
| [#1426](https://github.com/auraoneai/aura3d/pull/1426) | `e8eb6533c` | fix(xr,migration): align XR handle tests and migration codemod suite with main |
| [#1427](https://github.com/auraoneai/aura3d/pull/1427) | `7ad9f37ab` | fix(rendering): verify cube-camera roughness blur and off-center probes |
| [#1428](https://github.com/auraoneai/aura3d/pull/1428) | `6ebdb4b8c` | perf(bench): instrument unmeasurable r187 metrics and close top perf gaps |
| [#1429](https://github.com/auraoneai/aura3d/pull/1429) | `2f2afb7ef` | feat(geometry,animation): close open WP11/WP12 parity gaps |
| [#1430](https://github.com/auraoneai/aura3d/pull/1430) | `38e6ffe6d` | feat(postprocess): close open WP09 post-processing parity gaps |
| [#1431](https://github.com/auraoneai/aura3d/pull/1431) | `4242d89d6` | feat(engine,rendering): close open WP22/WP23 character & diagnostics gaps |
| [#1432](https://github.com/auraoneai/aura3d/pull/1432) | `ca3642a95` | feat(cameras,math): close open WP13/WP14 parity gaps |
| [#1433](https://github.com/auraoneai/aura3d/pull/1433) | `8d6233d32` | docs(api): regenerate docs/api/public-api.md from verified ACR candidate plan |
| [#1434](https://github.com/auraoneai/aura3d/pull/1434) | `e6683c6aa` | feat(audio,xr): close open WP15/WP16 parity gaps |
| [#1435](https://github.com/auraoneai/aura3d/pull/1435) | `37fed6e41` | feat(parity): advance WP24 reproducible evidence and update plan status |
| [#1436](https://github.com/auraoneai/aura3d/pull/1436) | `6da0665bd` | feat(rendering): close open WP20/WP21 frame resource & environment gaps |
| [#1437](https://github.com/auraoneai/aura3d/pull/1437) | `43be8ec36` | chore(release): bump release target to 5.9.0 (minor) |
| [#1438](https://github.com/auraoneai/aura3d/pull/1438) | `0892a370e` | feat(looks): close remaining WP22/WP23 stylized rendering and diagnostics gaps |
| [#1439](https://github.com/auraoneai/aura3d/pull/1439) | `f680f4d74` | feat(controls): close remaining WP13/WP14 DragControls and camera gaps |
| [#1440](https://github.com/auraoneai/aura3d/pull/1440) | `f79eca06f` | feat(audio-xr): close remaining WP15/WP16 audio context and XR gaps |
| [#1441](https://github.com/auraoneai/aura3d/pull/1441) | `1a0718b09` | feat(geometry-animation): close remaining WP11/WP12 batch sorting and morph gaps |
| [#1443](https://github.com/auraoneai/aura3d/pull/1443) | `9baf58e05` | fix(bunker-zero): resolve startup hang before first presented frame |
| [#1442](https://github.com/auraoneai/aura3d/pull/1442) | `c6ecac928` | fix(api): restore 5.8.1 backward compatibility for 5.9.0 minor release |
| [#1444](https://github.com/auraoneai/aura3d/pull/1444) | `29955eb27` | docs(api): regenerate public-api.md for 5.9.0 candidate |
| [#1445](https://github.com/auraoneai/aura3d/pull/1445) | `78778e4ba` | fix(api): resolve remaining 7 minor api-diff breaks and verify-imports |
| [#1446](https://github.com/auraoneai/aura3d/pull/1446) | `79b4aa4c2` | docs(api): sync public-api.md with final 5.9.0 minor candidate |
| [#1447](https://github.com/auraoneai/aura3d/pull/1447) | `480983aac` | docs(parity): update PR-1414 plan status through PR #1446 |
| [#1448](https://github.com/auraoneai/aura3d/pull/1448) | `250088731` | fix(bunker-zero): ensure /apps/showcase-bunker-zero/ route is served in ACR |
| [#1449](https://github.com/auraoneai/aura3d/pull/1449) | `cee988e56` | fix(bench-gate): close D1, narrow C1 and M1-none with verified audit and codemod updates |
| [#1450](https://github.com/auraoneai/aura3d/pull/1450) | `bbffc5e8b` | Cull dense instanced casters outside fixed WebGL2 shadow boxes |
| [#1451](https://github.com/auraoneai/aura3d/pull/1451) | `fe0ff1515` | fix(bunker-zero): defer draw loop until boot floor prep and publish __bzStartup |

**Packed-candidate evidence.**

- `public-surface-diff` against 5.8.1 passed under `minor` with **0 breaking changes** after #1442 and #1445. `verify:imports` passed on the #1445 candidate.
- ACR `packed-a` run `ch9w4` on `78778e4ba` reported **14/15 green**. #1446 synced [`public-api.md`](../../../api/public-api.md) to that candidate (124 packages, 0 violations), addressing the remaining `api-docs` check for **15/15 green** across the packed run and docs sync. This does not denote a new ACR run on `79b4aa4c2`.
- `pnpm pack:check --r187-esbuild` passed on `78778e4ba` for the stock WebGL2 cube and all four historical esbuild profiles.

**Implementation follow-ups.** WP11–WP16 and WP20–WP24 follow-ups merged in #1435–#1441. WP24 now retains ordered CPU and total frame samples with p99 and checks the exact lossless PNGs from ACR logs against the SHA-256 digests in each scene part. This checks transport integrity, not visual correctness. #1443 fixed the Bunker Zero startup deadlock by preparing the boot floor before waiting for the first presented frame.

#1448 stages the Bunker Zero route when its Playwright spec runs on ACR. #1449 closes D1, updates three verified C1 audit rows and reduces M1 rows without a codemod from 42 to 14. #1450 culls instances outside fixed WebGL2 shadow boxes and removes per-instance allocation from camera culling. #1451 starts the Bunker Zero draw loop after boot-floor prep and publishes `window.__bzStartup` diagnostics. These merges do not supersede the candidate-bound evidence above.

The bundle snapshot `parity-s02-bundle` remains superseded by the GLB actor split and lazy clone import on `main`; only its second-pass measurements and write-up in `docs/api/parity-bundle-size.md` remain absent.

### Resume in this order

1. [ ] Retain the verified 5.9.0 candidate plan, archives and gate reports with the release evidence. If the candidate changes, rerun the packed checks against the new plan rather than carrying forward results for `78778e4ba`.
2. [ ] Complete the WP24 visual manifest, paired fixtures and independent references, scoring, and full per-frame receipt validation. Rerun the mandatory gate on the candidate; #1428 instrumented missing metrics, but the historical result (64 Three.js wins against a limit of 30; 18 unmeasurable metrics) is not a passing result.
3. [ ] Qualify all 798 rows against the frozen r187 inventory, run the migration checks on the candidate, and retain real-hardware GPU evidence for the required backends and device cells. Include the cube-camera coverage added in #1427 and verify that Bunker Zero presents its first frame on the candidate.

## Executive decision

Aura3D can ship visually striking scenes. A fresh hardware capture of Vesper GT shows coherent body highlights, detailed wheels and a readable studio silhouette. A developer still cannot depend on getting the same material response by moving a sphere from preview lighting to a custom stage. **Fix the path from authored intent to the presented frame first.** Adding more presets on top of the existing switches would multiply the combinations that can fail.

- **Current position.** Of 798 historical comparisons, 244 have a substantive implementation covering the reviewed requirement at source level, 469 have partial behavior, 50 lack the required path and 35 have a proposed exclusion. The 519 incomplete rows include 107 previously called equivalent. Those 107 are reclassifications, with no presumption about when a defect was introduced. No source count is a hardware parity score.
- **What limits fidelity.** Environment input can turn into a neutral room, metal can receive its roughness factor twice, a named model override can vanish and ordinary transmissive surfaces can lose the capture they need. A flat depth buffer cannot describe normal-map ripples. Camera-only reprojection cannot supply a moving arm’s velocity. A convincing still can hide missing draws, wrong shadows, disocclusion trails and a stale reflection after a cut.
- **Fastest visible return.** First land the B02 striped-sphere test and F1 environment cards. Derive feature demand after material resolution, prune inactive volume variants, pack neutral texture channels, preserve overrides and linear precision. Fix shader mount failures, variant readiness and stale handles. Repair water resource identity and zero-height immersion in B05 before tuning foam. Retake the exact same images after each change.
- **Highest leverage.** One authoritative surface description, one capability and resource plan per view, one shared lighting and deformation contract, and one end-of-frame record of what actually ran. Use them for shadows, planar views, refraction, SSR, GI, denoising, history, XR and diagnostics. Preserve the cheap single-draw route when none are needed.
- **Reason to choose Aura3D.** A typed asset, a physical surface, a camera and a look should yield a well-framed, lit, responsive first frame. A developer should get a precise explanation and a reversible fix for every deviation. Prove this with cold consumers, blind scene judgments, matched GPU costs and held-out agent tasks. The existing short cube and water recipes are promising. The historical benchmark tally, missing device results and new material captures rule out a broad superiority claim.
- **Decision rule.** Require all applicable child contracts, F1–F8, production gates and B01–B10, then W1–W12 for a broad win on this named suite. Publish narrower wins only within their measured conditions. No finite inventory establishes superiority over every future custom shader.

### Scope and evidence boundary

This revision replaces the plan at [5c2f03995](https://github.com/auraoneai/aura3d/tree/5c2f039951d38b9ffe176736ccf3b3bffc17f826/docs/comparisons/threejs-r187-parity/plan). It audits [main d36f6811b](https://github.com/auraoneai/aura3d/tree/d36f6811b322c669fd67d93dc7dd418044f154ea), including 5.8.1 and subsequent application changes. The [original backlog](./PR-1414-COMPLETE-CAPABILITY-BACKLOG.md) retains the old gap text. The [source register](./source-audit.csv) is the implementation queue. All unqualified file offsets refer to audited main. Earlier report links retain their revision. New APIs, estimates, budgets and benchmarks below are proposals until implemented and measured. This assignment ends with documentation and diagnostic evidence. Engine edits, release and deployment belong to the execution phase.

Evidence has four independent levels. **Source** means inspected behavior, including partial wiring or a missing path in the reviewed surface. **CPU** adds a specific executed test or probe. **Software pixels** cover only the recorded renderer, scene and commit. **Device** covers only the recorded adapter, build and exercised path. A full result requires candidate-bound consumer tests, pixels or behavior and timing on every applicable cell. The audit covers all matrix rows and cross-system production paths. It does not imply that every repository file was read, every negative finding is a proof of absence in arbitrary custom code, or every row was rendered on both backends.

## Outcome and definition of completion

A developer must be able to build the applications represented by the frozen r187 comparison using Aura3D, obtain the required visual and behavioral results, and ship the installed package with dependable performance, resource lifetime and documentation.

The release standard has seven requirements.

1. Every applicable capability in the frozen inventory has a working, documented public implementation or a documented native equivalent with the same required behavior.

2. Every one of the 450 originally unresolved rows has an evidence-backed final disposition. All 301 rows originally marked equivalent are checked for regressions and unsupported claims.

3. Ordinary scenes meet the existing performance gates. Additional bundle, allocation, scale and hardware gates cover costs the current checks miss.

4. WebGL2 and WebGPU implementations satisfy their documented contracts on supported hardware. Backend or platform limits are explicit and tested.

5. Examples, types, migration tools, runtime validation and generated references describe the same package that is actually shipped.

6. No mandatory test, hardware result or benchmark arm is missing. No user-facing option is silently ignored.

7. A clean consumer can install the candidate tarballs and reproduce the essential examples without monorepo aliases, private imports or undeclared resources.

This is capability and production parity against a fixed reference. It does not establish identical source syntax, universal performance superiority, or equality with the entire third-party Three.js ecosystem. Native Aura APIs are acceptable when they preserve the required semantics and have a clear migration path. A row concerning extension hooks or subclassability still requires equivalent extension power. Changing a class into a function cannot excuse lost behavior.

Keep the 47 original not-applicable rows visible. Do not move real gaps into that category to improve the score. Correct genuine audit errors using pinned upstream evidence, record the old and new interpretation, and show any denominator change. Do not implement nonexistent upstream behavior simply to satisfy a mistaken spreadsheet description.

A truthful “unsupported” diagnostic is necessary where a feature is not implemented, but it does not close a capability that this release is required to provide.

## Frozen baseline and scope

The pinned matrix contains **798 rows: 301 equivalent, 364 weaker, 86 missing and 47 not applicable**. The recorded unresolved backlog is therefore **450 rows**. These are audit classifications, not 450 independently revalidated missing implementations. Several entries already lag the code. The historical applicable denominator is 751. The ratio of rows marked equivalent is not a product-quality score. Source: [frozen parity matrix](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/comparisons/threejs-r187-parity/matrix.csv).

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

## Current inventory

[Download the 798-row implementation register](./source-audit.csv). Read by original ordinal below. Each row retains the original comparator and links behavior to files, a correction, a regression oracle and a responsible package. The CSV carries the full frozen tuple and original gap. Line anchors in the register were checked against 570 tracked files at the audited revision.

[R187-001–169](./R187-001-169.md) · [R187-170–373](./R187-170-373.md) · [R187-374–541](./R187-374-541.md) · [R187-542–715](./R187-542-715.md) · [R187-716–798](./R187-716-798.md)

**Present** means the inspected implementation covers the named behavior. **Partial** includes approximations, public access gaps, ineffective parameters, platform differences and unproven wiring. **Absent** means the required native path was missing in the inspected scope. **Excluded** proposes a comparator correction or inapplicable mechanism, pending upstream evidence at closure. No row is marked release verified. Source confidence varies. Use the observation and required test together.

| History or area | Present | Partial | Absent | Excluded | Total |
|---|---:|---:|---:|---:|---:|
| equivalent | 193 | 107 | 0 | 1 | 301 |
| weaker | 36 | 324 | 3 | 1 | 364 |
| missing | 14 | 27 | 45 | 0 | 86 |
| na | 1 | 11 | 2 | 33 | 47 |

The original 450 include 50 present, 351 partial, 48 absent and one proposed exclusion. Fourteen original NA rows merit product work or verification. The proposed applicable count is 763 versus the historical 751. Preserve both until WP00 resolves exclusions. The 519 current implementation gaps and the 450 historical gaps overlap and must never be added.

| History or area | Present | Partial | Absent | Excluded | Total |
|---|---:|---:|---:|---:|---:|
| renderers (WebGL and WebGPU) | 15 | 53 | 6 | 11 | 85 |
| materials and shading | 13 | 62 | 7 | 2 | 84 |
| lights and shadows | 16 | 49 | 6 | 2 | 73 |
| geometry | 80 | 95 | 13 | 11 | 199 |
| textures | 9 | 20 | 4 | 1 | 34 |
| loaders and asset formats | 37 | 87 | 4 | 4 | 132 |
| animation | 14 | 10 | 0 | 1 | 25 |
| cameras and controls | 3 | 15 | 0 | 0 | 18 |
| post-processing | 14 | 46 | 5 | 0 | 65 |
| math | 28 | 2 | 0 | 1 | 31 |
| audio | 1 | 4 | 0 | 1 | 6 |
| XR | 2 | 13 | 5 | 1 | 21 |
| helpers | 12 | 13 | 0 | 0 | 25 |
| Total | 244 | 469 | 50 | 35 | 798 |

### Integration history and decision record

The original review at `c7d895c65ee35769b586fd5b36d8b44c42505ad3` preceded [#1413](https://github.com/auraoneai/aura3d/pull/1413), merged as `f7efb8f2c2224a0b65409c3e8642dd1c8c6a6b80`. The 5.8.0 release at `61acb5b51` and the 35-game pass at `bf5bded23` are historical. The 5.8.1 release at [4a08b0ee0](https://github.com/auraoneai/aura3d/commit/4a08b0ee0) changed water refraction, depth, caustics and glitter and added Tidebound. Subsequent asset, rig and deck placement revisions changed the output again. The [audited head](https://github.com/auraoneai/aura3d/commit/d36f6811b) reports 86 assets across 20 games. The roster now advertises **36 games** in `llms.txt:17`. Regenerate the exact roster on every candidate. Asset changes, camera changes and code changes require separate before/after records.

The frozen matrix blob is identical on the PR and audited main. Keep [historical updates](../updates/) and [the matrix](../matrix.csv) read-only. R187-086 (conditional LDraw edges), 093 (procedural wood) and 168 (shared uniform groups) have misplaced effort-like gap text and blank priority. All three specific paths are absent on review. See the corresponding register entries for expected semantics. Keep R187-073 merge and clone separate from preset availability.

All 18 reviewed `origin/parity/` refs were ancestors of audited main. The ten `origin/wip/parity-` tips below each returned a distinct patch via git cherry. A distinct patch proves neither that the fix is needed nor that it is safe to apply. Reject wholesale replay of each tip. Retain applicable behavior through the specified tests.

| Suffix and tip | Disposition and retained work |
|---|---|
| d1-game 7f13945a3 | Reject replay of the mixed patch. WP07 verifies GLTF changes independently from game integration |
| s02-bundle de383d5d4 | Re-evaluate lazy edges against the actual WP04 downloaded graph |
| s04-materials a57d630b6 | Use WP05 override, map and render-state fixtures before porting any behavior |
| s05-loading 7fbfddc9f | Compare HDR decoder and URL cases under WP07/08 |
| s07b-addons 6b383432a | Preserve CSV observations as history only |
| s08-shading 14b5a3eb5 | Resolve material variants through the shared surface tests |
| s09-lights 9ac34e710 | Retain useful tests and docs only after F3–F6 and decay checks |
| s11-textures e352ea749 | Preserve CSV observations as history only |
| s12-webgpu 0b65d8608 | Recheck graph semantics under WP10 with actual pipeline compilation |
| s13-math-audio-xr 1859c233d | Reconcile tests and docs against WP14–16 implementations |

### Historical discrepancies and retained controls

These comparisons use the historical #1413 revision. The source register supersedes their preliminary assessments.

| Recorded assertion | Source at the pinned head | Required action |
| --- | --- | --- |
| Imported-model material render state is missing | [modelRenderState.ts](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/packages/engine/src/agent-api/compiler/modelRenderState.ts) implements the override path | Verify rendered behavior and every supported draw variant. Update the audit |
| WebGPU neutral tone mapping ignores the Khronos curve | [NativeToneNeutral.ts](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/packages/rendering/src/webgpu/NativeToneNeutral.ts) implements the curve | Re-run output tests on the final candidate. Retain the fix |
| Render targets expose only a few formats | [texture parity documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-textures-render-targets.md) describes expanded formats and APIs | Check actual backend behavior and installed exports |
| Math, audio and helper APIs are absent | Existing exports and implementation contain several listed APIs | Validate semantics and public access before deciding what needs new code |
| Adding nodes leaves retained handles usable | The [runtime handle characterization test](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tests/unit/agent-api/runtime-node-handle-after-scene-replacing-add.test.ts) records silently ineffective retained handles | Repair the registry contract and turn the defect characterization into a passing regression test |

The current register supplies the corrected requirements for R187-086, 093 and 168.

Preserve historical reports. Re-run measurements at the final candidate rather than overwriting the old results or presenting results from different revisions as a single current baseline.

### Changes since the baseline: Aura3D 5.8.0

Aura3D 5.8.0 was published on December 1, 2026 from the #1413 work. The frozen inventory, row identities and comparator do not change. The following 5.8.0 facts change the starting state for WP00/WP01 and must be reconciled rather than rediscovered:

| 5.8.0 change | Where | Effect on this brief |
| --- | --- | --- |
| Six bundle budgets re-baselined to measured 5.8.0 sizes plus 3%, and the frozen continuity baseline in `tools/release/budget-continuity.mjs` raised to match (engine core gzip 2,016,772 → 2,133,681. Presets/effects 41,632 → 53,162. Input 17,235 → 17,452. Product-viewer 1,770,454 → 1,852,585. Cinematic-scene 1,777,187 → 1,882,483. Mini-game 1,879,039 → 1,963,564) | `tools/bundle-size/index.ts`, `budget-continuity.mjs`, CHANGELOG 5.8.0 | Treat the 5.8.0 budgets as current hard limits and the 5.7.2 values as the WP04 recovery target. The re-baseline is recorded debt, not a precedent: under this brief a further increase still does not close a gap. About 65 KB of non-glTF loader modules sit in a critical chunk although their parsers are dynamic imports. WP04 owns finding why |
| `api-diff` reached 0 breaking changes for a minor release by restoring 5.7 declarations (optional `AuraLightingRuntime.setShadowAutoUpdate` / `requestShadowUpdate`, optional QA `input`/`pause`/`resume`, `BatchedMeshState.geometries` typed as before with holes in private storage, optional `TslCompileResult.wgsl`, material builders and `RenderTargetDescriptor.format` kept assignable) and by narrow tested classifier recognizers in `tools/public-surface-diff/index.ts` | api-diff report, `tests/unit/tools/public-surface-diff-minor.test.ts` | WP17 inherits these compatibility shims. A declared type that hides run-time holes (`BatchedMeshState.geometries` after `deleteGeometry`) is a documented exception that WP11 must resolve in the next major. New recognizers must keep their must-still-fail tests |
| Agent-written provenance reviews (owner-delegated) for `ConvexHull.ts`, `MeshCompression.ts`, `mutable/Plane.ts`, `mutable/index.ts`, the aura-slam audio module and 27 runtime-audit candidates (Idol motion tables, the Perlin reference permutation, `LoaderUtils`, a `PoseMixer` comment) | `docs/prds/aura3d-native-provenance-record.json` | WP19 verifies source identity, licenses, attribution and digests by automated checks. The Perlin entry carries an open public-domain verification item |
| Spot-shadow tiles of 2048 or 4096 px gave a fractional scissor and `RENDERER_MOUNT_FAILED`. Fixed by flooring `maxAtlas / 3` | `packages/rendering/src/shadows/LocalShadowBlocks.ts`, `tests/unit/lighting/parity-local-shadow-blocks.test.ts` | WP06 adds every shadow `mapSize` and atlas-size combination to its parameter tests |
| The unit cone is half as wide (base radius 0.5). `aura3d codemod cone-radius` keeps old widths | CHANGELOG 5.8.0, migration guide | Already in WP17's behavior-change inventory. Use the codemod as the model for the other behavior changes |
| The 35 live games were audited and upgraded against 5.8.0 on a real GPU (Daytona macOS sandbox, Apple Paravirtual Metal) | commit `bf5bded23` | Produced the field findings listed under "Field findings from the 5.8.0 game pass" |

## Hardware observations

### Glass across two native backends

13 December UTC, remote Linux x86-64, two vCPUs, NVIDIA Tesla T4, 580.196.07, headless Chrome 140.0.7339.207. ANGLE Vulkan reports NVIDIA, WebGPU reports NVIDIA Turing and fallback false. Exclude software adapters. This is the published `@aura3d/engine@5.8.1` consumer with fallback disabled. It exercises neither a new candidate nor a Three.js arm. [Samples, adapter records and warnings](./evidence/samples.json) · [Exact scene and capture scripts](./evidence/probes.md).

![Glass controls by material, transmission and dispersion](./evidence/glass.png)

Each row shows transmission/dispersion 0/0, 1/0 and 1/8 at 640×360, DPR 1. The left column uses explicit thickness zero, the others 1.2. Black left-hand WebGPU cells are transparent failed mounts, excluded from pixel deltas. Count RGB pixels changing by at least one code in [210,430) × [70,290), 48,400 pixels. Compare only within a row. Timing pairs use 1/0 then 1/8, final diagnostic draw count, median synchronous step and p95 rAF interval in ms after ten initial frames of 72. These include scheduling and concurrent load. GPU timestamps were null.

| Backend and builder | 0/0 → 1/0 | 1/0 → 1/8 | Draws | Step | Interval |
|---|---:|---:|---:|---:|---:|
| webgl2 physical | 0 | 0 | 18/18 | 7.5/12.5 | 55.5/70.2 |
| webgl2 glass | 0 | 0 | 18/18 | 7.85/7.3 | 85.6/57.2 |
| webgl2 studioGlass | 46638 | 25714 | 19/19 | 13.35/9.3 | 90/79.2 |
| webgpu physical | failed mount | 0 | 19/19 | 11.8/11.8 | 63.2/53.2 |
| webgpu glass | failed mount | 0 | 19/19 | 9.0/12.9 | 45.8/63.6 |
| webgpu studioGlass | failed mount | 25712 | 20/20 | 14.1/13.6 | 48.1/57.8 |

**Two separate defects.** Both ordinary builders emit `TRANSMISSION_DEGRADED`. Neither changes a single measured pixel when dispersion changes. The studio variant adds one draw and gives strong channel separation on both APIs. This demonstrates sensitivity, with no proof of physically correct refraction. The glass opacity still reveals straight stripes. Alpha blending alone cannot supply a bent ray.

With transmission zero and thickness 1.2, all three WebGPU builders emitted `RENDERER_MOUNT_FAILED` and recorded 0 draws on 72/72 steps each. Setting thickness explicitly to zero repeated the failure on 35/35 steps each. Omitting thickness restored 19 draws on the physical control. Both glass helpers still failed in the omission run. Trace `packages/engine/src/agent-api/nodes/material.ts:1218,1428`, `compiler/primitives.ts:1065` and `compiler/textures.ts:1518`. Presence survives the zero. `packages/rendering/src/materials/PhysicalFeatures.ts:545` and `materials/lobes.ts:229` key volume by presence, then `webgpu/GeneratedPbrProgram.ts:431` rejects volume without transmission. This is a program-generation failure before successful drawing. WP05 must retain authored data for animation while deriving active lobes from effective factors, maps and animatable ranges. Test omitted, zero, positive, textured and animated transitions across all three builders and glTF. Require a visible opaque control, no failed mounts, no degraded transmission on valid input, and zero stale program reuse.

**Capture correction.** The original WebGPU page screenshots were black even on six drawing cases. Same-step canvas readback on step 35 recovered those six images. The figure uses this method on both APIs. The probe requested each backend explicitly. Its optional renderer backend field was absent in the serialized diagnostics. Adapter identity, backend-specific warnings and draw paths support attribution. Require an explicit active-backend receipt for release. Use an actual presented-frame sequence as a second independent check before closing F2. A draw counter, readback or page screenshot alone cannot resolve presentation.

To replay remotely, install engine 5.8.1, esbuild 0.25.11 and playwright-core 1.55.0 under Node 22.19.0. Run the following per listing pair in separate directories, substituting glass, snap, paired and omit for NAME. The capture JSON identifies original PNG hashes. The displayed RGB files use the same pixels with alpha removed for the contact sheet. The original lock SHA-256 was `a400f0d0227fbae0ed0fac7198a1743874e52f603ff08ad649ea4afe7b78a475`. Original minified bundle SHA-256 was `de6f8787f96cf80f3c0829bff53af73732dc2756881cf2fc2ca7688ac305397b`. Plain bundling needed explicit externalization here. WP04 must trace these edges and test a stock bundler before generalizing the result.

```sh
esbuild NAME.mjs --bundle --format=esm --outfile=bundle.js --minify --loader:.wasm=file --external:recast-navigation '--external:node:*' --external:@dimforge/rapier3d-compat
node NAME.cjs
```

### Current application sample

[Page contact sheet](./evidence/routes.jpg). These are live route observations. Default run entry filenames matched the corresponding checked-out marketing HTML for all nine sampled routes. Matching an entry name does not bind every served asset to main. The captures include menus, overlays and incomplete boots. Vesper and Ember show lit geometry. Iron Crown shows both fighters. Cross Hop’s dark playfield warrants a presentation trace. Bunker, Links and Tidebound timed out during default screenshot capture. No route establishes gameplay completion.

960×540 at DPR 1, except the 390×844 desktop portrait probe. GL probe and portrait hide navigator.gpu. GL and GPU indicate observed WebGL2 and WebGPU draw calls anywhere before sample end. Dash means no instrumented calls, which can also miss workers and bundles. N counts rAF intervals. Draws are the median wrapped submissions per interval. Task is CDP TaskDuration / wall time for one thread. Utilization and peak device MiB are sampled device-wide at 250 ms. Heap is final JS MiB. First is earliest wrapped draw in ms from navigation, load is loadEventEnd and bytes sum resource transferSize. Neither timestamp measures an interactive, meaningful frame.

| Run | App | API | N | rAF p50 ms | p95 | Draws | Task % | GPU % median | Device MiB | Heap | First | Load | Bytes |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| default | vesper-gt | GL | 120 | 33.3 | 66.6 | 25.0 | 100 | 0 | 233 | 219.3 | 20008 | 1206 | 25527216 |
| default | vault-breakers | GL | 25 | 216.7 | 299.9 | 433 | 100 | 8 | 179 | 169.3 | 14942 | 610 | 11482960 |
| default | bunker-zero | — | 30 | 133.3 | 549.9 | 0.0 | 99 | 0 | 62 | 320.4 | — | 753 | 57758609 |
| default | aura-links-3d | — | 5 | 149.9 | 3266.6 | 0 | 100 | 2 | 80 | 493.2 | — | 987 | 99531150 |
| default | tidebound | — | 25 | 116.7 | 1133.3 | 0 | 100 | 3 | 101 | 282.1 | — | 1878 | 26588928 |
| default | ember-courier | GL | 44 | 133.3 | 200 | 265.0 | 100 | 5 | 356 | 95.3 | 13813 | 1192 | 8723706 |
| default | heatsink | GPU | 36 | 83.3 | 1083.3 | 155.0 | 100 | 7.0 | 524 | 202.5 | 20237 | 1267 | 30826400 |
| default | iron-crown | GPU | 19 | 16.8 | 133.3 | 0 | 97 | 0 | 61 | 128.7 | 13289 | 859 | 26127756 |
| default | cross-hop | GPU | 33 | 150 | 300.1 | 229 | 100 | 9 | 750 | 253.2 | 14694 | 723 | 31862608 |
| GL probe | bunker-zero | — | 22 | 141.65 | 250 | 0.0 | 98 | 0 | 83 | 154.4 | — | 772 | 57758609 |
| GL probe | aura-links-3d | — | 23 | 150 | 233.2 | 0 | 99 | 0.0 | 33 | 223.2 | — | 1284 | 82402539 |
| GL probe | tidebound | GL | 1 | 266.7 | 266.7 | 234 | 100 | 2 | 565 | 298.6 | 17296 | 712 | 26600063 |
| GL probe | heatsink | GL | 30 | 16.75 | 133.3 | 0.0 | 99 | 0 | 429 | 200.5 | 33456 | 1809 | 30667898 |
| GL probe | iron-crown | GL | 15 | 216.6 | 433.3 | 94 | 100 | 16 | 462 | 176.4 | 13380 | 851 | 26127456 |
| portrait | pips-big-leap | — | 21 | 133.4 | 299.9 | 0 | 97 | 0.0 | 116 | 63.9 | — | 1545 | 20027955 |

The short windows, saturated main thread, instrumentation, concurrent jobs, late starts, failed captures and missing arms preclude speed rankings. One interval cannot characterize Tidebound. Cross Hop warrants F7 profiling before shader tuning. The gap between load and first submission makes the first useful frame a separate release metric. Repeat isolated, cache-controlled and interaction-driven runs per WP24. None of these rows counts as P7, physical mobile or an accepted B-scene.

### Existing comparison and test evidence

The historical [software contact sheets](https://github.com/auraoneai/aura3d/tree/d36f6811b322c669fd67d93dc7dd418044f154ea/tools/bench-vs-threejs/results) show why a luma average is inadequate. Compare the bright truck halo and floor separation, the forest’s distant canopy density, the skinned character’s horizon and the size of the water sun disk. Isolate tone curve, fog, bloom threshold, geometry and framing before grading. The old software water arm at 26.3 ms versus 41.9 ms MSAA also faced a 12.4 ms non-MSAA arm and different triangle counts. Report the three conditions together.

Re-evaluating the existing results with the current gate returned **exit 1, seven pass, five fail, three no-data**. [Full output](./evidence/gate.txt). This mixes historical SwiftShader input, saved static metrics and current documentation and mappings. No new software frame was timed. P2 was 0.9 ms against 0.5, P4 had 27 viewer draws against 25, C1 retained seven unresolved entries, M1 recorded 168 approximate and 42 none. T1 favored Three.js on 64, Aura on 23, tied 15 and could not measure 23. P5, P7 and D3 were missing. D1 at 12 lines/208 tokens and D2 at 66/1211 meet the old absolute limits. They leave W5 open.

```sh
node tools/bench-vs-threejs/gate.mjs --results tools/bench-vs-threejs/results/AFTER-r187-software-gl.json --static evidence/vs-threejs/candidate/static-metrics.json --claim all --json /tmp/aura1414-gate.json
```

Eleven focused CPU test runs recorded **3,411 passing executions and two skipped Naga checks**. Suites may overlap. [Test inventory](./evidence/unit-runs.md) and [CPU reproduction listings with results](./evidence/cpu-probes.md). Probes in WP02–WP16 explain defects that green unit suites allow. Require both shader validation and real rendered controls when a test currently checks only strings, metadata or a mock.

## Effect decisions

### What the comparator actually supplies

At the research cutoff, [latest npm metadata](https://registry.npmjs.org/three/latest) and the [stable release](https://github.com/mrdoob/three.js/releases/tag/r187) agreed on 0.187.0, [source 7e89746a6](https://github.com/mrdoob/three.js/tree/7e89746a687bb88271253698fa108b1dd59825d0). No newer stable delta was identified. Preserve that source even after the moving endpoints advance. Store subsequent upstream deltas separately with first version, upstream path, semantics, fixture and owner. WP20–24 add production requirements outside the historical score.

- **Core.** [Physical materials](https://threejs.org/docs/pages/MeshPhysicalMaterial.html) combine clearcoat, film, anisotropy, sheen, transmission and dispersion at higher per-pixel cost. [PMREM](https://threejs.org/docs/pages/PMREMGenerator.html) supplies roughness-dependent environment sampling. [WebGPURenderer](https://threejs.org/docs/pages/WebGPURenderer.html) can run via WebGL2. Report the actual backend. Core support for a hook does not include every effect built with it.
- **Official add-ons and examples.** [GLTFLoader](https://threejs.org/docs/pages/GLTFLoader.html) delegates compression and distinguishes external extensions. [SSR](https://github.com/mrdoob/three.js/blob/r187/examples/webgpu_postprocessing_ssr.html) benefits from [normal and material inputs](https://threejs.org/docs/pages/SSRNode.html). [SSGI](https://github.com/mrdoob/three.js/blob/r187/examples/webgpu_postprocessing_ssgi.html) trades slice and step count for variance and uses temporal filtering. [TRAA](https://threejs.org/docs/pages/TRAANode.html) requires motion and depth and calls for MSAA off. [God rays](https://github.com/mrdoob/three.js/blob/r187/examples/webgpu_postprocessing_godrays.html), [skin](https://github.com/mrdoob/three.js/blob/r187/examples/webgpu_materials_sss.html) and [particle compute](https://github.com/mrdoob/three.js/blob/r187/examples/webgpu_compute_particles.html) need separate fixtures. [GPUComputationRenderer](https://threejs.org/docs/pages/GPUComputationRenderer.html) uses texture ping-pong for GL. That work differs from arbitrary storage compute.
- **Third party.** [Drei transmission](https://drei.docs.pmnd.rs/shaders/mesh-transmission-material) illustrates the extra render needed for local buffers and the trade between reuse and mutual visibility. [Postprocessing](https://github.com/pmndrs/postprocessing) illustrates combining compatible effects. Test these as separate ecosystem outcomes with their dependency and pass costs included. Keep all competing code outside Aura distributions, shipped examples and generated applications.
- **Authored production work.** [Bruno Simon’s interactive world](https://bruno-simon.com/) combines [quality-dependent DOF and bloom](https://github.com/brunosimon/folio-2025/blob/70764a94756cc4de564e493c8ba46c4b5fe03ed1/sources/Game/Rendering.js#L83), [tip-weighted grass motion](https://github.com/brunosimon/folio-2025/blob/70764a94756cc4de564e493c8ba46c4b5fe03ed1/sources/Game/World/Grass.js#L175) and [terrain-related water ripples](https://github.com/brunosimon/folio-2025/blob/70764a94756cc4de564e493c8ba46c4b5fe03ed1/sources/Game/World/WaterSurface.js#L94). The [earlier experience](https://2019.bruno-simon.com/) uses [art-directed matcaps](https://github.com/brunosimon/folio-2019/blob/master/src/javascript/World/Materials.js). These are production source studies. The palette, interaction choreography, mesh silhouettes and authored masks are part of the result. Test original assets and equivalent techniques without copying a project.

### Reproduction, access, cost and advantage

Each row answers the reproduction and public-access questions first. “Partial” means a useful subset can be authored. “Internal” requires lower-level integration. “Missing” applies to the specified result through the reviewed path. GL/GPU means WebGL2/WebGPU. Except for the explicitly measured glass response, consistent output and comparable cost on both remain unverified for every family. The third column identifies what to instrument or why a matched run currently fails. The last two columns define the engineering change, easier authoring and a measurable advantage experiment. See the register for exact symbols, tests and individual limitations. C = core, A = official add-on or example, S = custom technique, E = ecosystem.

| Target and reference | Current public reach and visible risk | Backend and cost question | Native change and authoring shortcut | Better result to test |
|---|---|---|---|---|
| C HDR, depth, exposure, neutral and display conversion | Partial renderer options. Early quantization can crush shadows | Check direct, HDR and post routes on each API, count resolves | WP02/20 declare output once and inspect the ramp | B03 fewer lost dark codes at equal cost |
| C metal and dielectric, packed maps, relief | Partial physical builders. Single-map roughness changes highlight width | Shared packing feeds both generators. Track variants | WP05/08 normalize factors once, offer calibrated paint | B01 narrower highlight error and no tint recompiles |
| C coat, brushed tangent, sheen, thin film and layered paint | Physical inputs exist. R187-151 graph cannot drive every lobe | Compare generated GLSL/WGSL, sampler limits and tangent signs | WP05/10 expose masked energy-conserving layers, separate coat normal, flake and weave recipes | B01/B06 smaller angular color and energy error |
| C/A/E thick glass, refraction and dispersion | Partial. Hardware degradation on ordinary builders | Device evidence above. Track mip generation and overlapped draws | WP05/20 infer capture, use bounded local layers for nested glass, inspect missing rays | B02 lower fringe error and fewer copies |
| C area lights, decay, cookies, IES and emissive meshes | Partial lights. Bright pixels need a bounce source to light a wall | Fixed exponent and list overflow risks. Inspect light bins and LTC sampling | WP06 physical units, rectangular intensity calibration and optional emissive sampling | B03 lower flux error across light count changes |
| C PMREM, HDR sky, probes, indirect and baked light | Partial. Invalid references can flatten contrast. Dynamic cube update can stale | GPU sync capture fails. Count cube faces and filter latency | WP06/08 share oriented radiance, blend local box probes and second-UV irradiance, one environment recipe | B01/B03 lower seam error during swaps |
| A SSAO, GTAO, contact shadows and SSGI | AO and contacts partial. R187-655 lacks diffuse transfer | GL resolution can diverge. Track rays, history and depth bandwidth | WP09 add horizon integration, bent normals, diffuse trace, confidence and fallback, avoid double AO on bakes | B03 lower red-wall and corner error |
| C/A soft, contact-hardening, cascades, multiple points and spots | Partial. Wrong receiver or cube path costs entire faces | Both require seam tests, PCF tap and tile budgets | WP06 unified visibility and automatic dirty-face plan | B04 less edge swimming at equal taps |
| A SSR, rough metals, off-screen mirrors and portals | Partial SSR, planar and capture hooks. Fixed material response | GL history differs from GPU. Track ray steps and extra views | WP09/13/20 hierarchical depth, hit confidence, planar clip, probe miss, mirror preset | B03 fewer reflection holes during pans |
| A/E bloom, dirt, flares and shafts | Public mip bloom. Partial lens occlusion and depth rays | Compare HDR taps with shadowed volume on each API | WP09/21 occlude source, threshold before tone, add flare visibility and shaft recipe | B07 zero flare through opaque walls |
| A physical DOF and motion blur | Partial depth stages. Moving subjects can remain sharp | GPU camera blur misses object motion. Measure gather taps | WP09/13 use sensor, aperture, shutter, foreground dilation, velocity and focus target | B06 blur width and occlusion error |
| A LUT, grading, vignette, grain and film | Public film and grade subsets. Chain order can grade twice | Check working space and LUT interpolation on each path | WP09/23 declare LUT domain, merge compatible display passes, seeded grain | B02 lower chart error with fewer writes |
| C/A MSAA, FXAA and SMAA | Selectable paths. Requested mode alone cannot verify actual samples | Inspect attachments, resolve, area/search textures, luma edges | WP02/09 single AA policy with explicit overrides and sample inspector | B08 lower diagonal error per millisecond |
| A TAA, temporal upscaling and reconstruction | Partial lower-level history. Public GPU planning can reject TAA | Track jitter, exposure, velocity, reactive mask and scale changes | WP09/20 history rejection, variance clip, lock scale in comparisons | B04/B09 less flicker and shorter ghost trails |
| A/S waves, ocean, river, foam, caustics and immersion | Partial world water. Flow, sun and SSR selection can miss shaders | GL/GPU branch mismatch and copy hazards | WP11/21 shared wave query, current map, shoreline mask, optical depth preset | B05 lower waterline and submerged color error |
| A/S terrain, vegetation, wind and skies | Generators and sky paths. Dense independent meshes limit detail | Measure LOD, overdraw, precision and shadow transitions | WP11/21 slope masks, tile streaming and anchored wind with shared sun | B04/B09 fewer pop events at fixed density |
| A/S clouds, atmosphere, fog and scattered light | Plane clouds and internal froxels. Limited parallax | Compare view-depth reconstruction, slice count and shadow reuse | WP21 physical sky tables and volume preset with explicit low tier | B04 less horizon drift and transmission error |
| S rain, snow, dust, smoke, sparks, fire and lightning | Weather and CPU emitters exist. No general proof of GPU simulation | Separate CPU instances, GL textures and GPU storage | WP21 effect timeline ties light, wetness, soft particles and trails | B07 lower cost per visible particle without clipped intersections |
| A/S explosions, energy ribbons and distortion | Internal simulation and ribbon components need composition | Track overdraw, indirect draws and opaque reads | WP21 typed emitter graph with depth fade, force field, flipbook and heat haze | B07 fewer passes at equal coverage |
| C/A/S GLSL, WGSL, node graphs, compute, procedural textures | Partial custom and graph contracts. Stages reject operations | Compare derivatives, storage, mip and workgroup limits | WP10 shared typed lowering and mapped errors, generated dual-target templates | B08/B09 lower compile stalls and zero silent skips |
| C/S batching, displacement, LOD and dynamic geometry | Public primitives and instances. Edits can leave stale bounds | Measure CPU copies, upload spans and shadow duplicates | WP03/11 adaptive pre-subdivision or compute mesh generation, error-bounded simplification, stable IDs | B09 same visible detail with less preparation |
| C/A rigs, facial morphs, IK, blending and retargeting | Partial. Imported influences and shader names risk deformation loss | Compare lit GL/GPU, palette bytes, bounds and tangent deformation | WP07/12/22 joint remap, pose cache and facial controls in one actor | B06 lower landmark and foot drift |
| A/S skin, eyes, hair and cloth | Skin approximation. Missing R187-150 SSS graph. Cards need custom treatment | Count alpha overdraw, diffusion taps and tangent reads | WP22 optical thickness, dual highlights and textile profiles | B06 lower ear, hair and textile error |
| A glTF, GLB, compressed maps, meshes and export | Partial. Decoder success can still yield wrong material or streams | Track decode, GPU target selection, worker copies and resident bytes | WP07/08 preflight semantic import and loss report, portable export | B01/B06 fewer round-trip differences and faster first frame |
| C/A film cameras, transitions, stereo and XR | Partial controls and session APIs. Stale eye or hand data possible | Compare eye histories, projection and input latency on hardware | WP13/16 camera tracks, focus pulls, isolated per-eye passes and tracked pose event | B03/XR zero cross-eye bleed and lag |
| C/A/S toon, matcap, painterly shading, contours and hatching | Toon and selection paths. Deforming hulls and stroke controls limited | Compare IDs, masks, ink history and pass fusion | WP09/22 world-anchored strokes, ramps and hidden-edge ink preset | B08 fewer broken contours and crawling strokes |

### Isolate cause before changing the look

Freeze source mesh, texture channels, tangent basis, physical scale, camera, world transforms, exposure and light units. Start unlit with ID, UV, mip and normal views. Wrong silhouettes here belong to asset or geometry work. Inject a known grey card, chrome ball and direct-only lamp. Swap a measured HDR probe with ambient disabled. Compare linear diffuse, specular, coat, emission and visibility before touching a grade. A wrong direct response identifies a shader or light issue. Correct direct and wrong indirect isolate filtering, occlusion or capture. Correct HDR and wrong presentation isolate post order, transfer or defaults. Repeat through a public recipe and low-level path to expose API and documentation faults.

Run paired toggles for every high-risk interaction, then a combined shot. Include cutout hair × skinning × cascades, clearcoat × normal mip × SSR, glass × water × bloom, emissive particle × new light × cold variant, instancing × negative scale × picking, and portal × XR × temporal history. Keep authored overrides locked. If a correctly rendered model still looks flat, compare bevel radius, UV density, painted highlights, key-to-fill ratio, silhouette separation and camera compression one variable at a time. Report asset improvements separately from engine improvements.

## Field findings from the 5.8.0 game pass

Upgrading the 35 live games against 5.8.0 on a real GPU (December 1, 2026) found defects and costs that the audit rows do not capture. Each becomes a requirement under the named work package:

| ID | Finding | Evidence | Requirement |
| --- | --- | --- | --- |
| F1 | `environments.hdri({ texture: <plain object> })` was accepted and never loaded the HDRI. The scene silently used the fallback environment. Heatsink looked flat for months. Switching Bunker Zero to the working `url` form turned its tuned scene into black silhouettes | Heatsink fix in `bf5bded23`. Bunker Zero A/B captures | WP08/WP17: a texture-like option that cannot be resolved must throw or report a named diagnostic (D3). Add a test per environment input form |
| F2 | On WebGPU, Iron Crown sometimes renders one frame where every lit material is black and only additive effects draw, on the first spawn of a special move's effects. Seen on an M4 Max and on a cloud Mac, with or without reduced motion | Iron Crown burst captures | WP02/WP10: pipeline compilation for newly needed variants must not silently drop draws. Precompile likely variants, hold the previous frame, or report the skipped draws. Add a frame-sequence test that spawns new light/material variants mid-scene |
| F3 | Contact-hardening sun shadows cost about 30% of frame rate (Pips Big Leap, WebGPU, 1280×720. 48 shadow samples per pixel). Each extra shadow-casting spot or point light cost 20–50% (Bank Shot, Top Tennis, Aura FC, Last Train, Vault Breakers) | game-pass captures | WP06/WP03: frame-cost budgets per shadow feature on the P7 hardware. A cheaper contact-hardening variant tied to the quality tier. Per-light update-on-change for static casters |
| F4 | Point-light shadows draw every caster into all six cube faces | Last Train trial | WP03/WP06: per-face caster culling before point shadows count as production-ready |
| F5 | Many game roads and terrains use custom or portable shader materials that do not receive contact hardening or the new shadow options | runner, Strange Orbit, Serpentine, Roadster Hours, Cloud Runner | WP05/WP10: custom and node materials receive the same shadow/lighting features through a documented include or node, or the limitation is a named diagnostic |
| F6 | The shared art-direction audit (`packages/game/src/art/audit.ts`) was reported to allow one shadowed light per genre, so games cannot adopt multiple shadowed lights without failing their own tests | Last Train, Aura Hoops, Aura Links | WP17: the game kit's art rules follow the engine's supported shadow budget, with a per-genre override |
| F7 | Cross Hop runs at 7–37 fps with the page CPU near 1000 ms/s while the GPU is mostly idle. The game's own code is about 1% of CPU. Top engine costs: `createProductionRuntimeRendererInputOwned` 5.3%, `referencedFrameBindings` 4.5%, instance model matrices 7.4%, `runtimeNodes` snapshot/`setInstances` 6.9%, GC 4.3% | CPU profile from the game pass | WP03: add Cross Hop (or an equivalent instanced, many-node scene) as a frame-cost fixture. It must reach the hardware target with unchanged-frame preparation removed |
| F8 | Engine-level fixes reached all 35 games through the site build, and the game pass ran entirely on a cloud Mac with real Metal | `bf5bded23` | WP18: keep the full-roster boot/autoplay smoke (ready, 0 exceptions, 0 failed requests, motion) as a mandatory gate on every integration |

### Current disposition of field reports

The historical observations above remain original reproduction leads. These revisions control implementation.

| ID | Current evidence and next closure |
|---|---|
| F1 | Open. Heatsink now has a typed asset. Bunker still casts an unbranded nested input. WP06 has exact file offsets. Require identical radiance and chrome cards for URL and typed input, explicit rejection of malformed input and no lost key after exposure retuning |
| F2 | Open. A unit test accepts a skipped draw. The T4 mount failure is a separate defect. Instrument first special, pipeline eviction, reduced motion and concurrent capture for 240 frames, no missing actor pixels |
| F3 | Open. Earlier percentages describe particular games. Reproduce the 9, 20 and 48 tap variants under identical blocker coverage with one, two and four lights. Require the chosen tier to meet B04 and preserve penumbra width within 1 px of the high-quality control |
| F4 | Partial. Block selection already changes face culling. Place one small caster per octant then isolate a single face. Require exactly the intersecting faces including seam overlap and no resubmission of a clean static cube |
| F5 | Partial. Sun support does not ensure contact hardening and local visibility on every shader family. Use the WP06 split road with every material path and a moving camera |
| F6 | Historical blanket rule corrected. The current genre exception at audit.ts:74 allows three in specific spot-key cases. Resolve by measured face budget and test both qualified and unqualified overrides |
| F7 | Open. Caches and static pool skips exist. T4 recorded 229 median wrapped draws and 150 ms median rAF over 33 intervals in Cross Hop on a busy host. Reprofile isolated before attributing proportions. B09 must show zero unchanged writes and matched workload speed |
| F8 | Open. The old 35-game evidence predates Tidebound. Rebuild every current route, verify ready, first interaction, autoplay, motion masks, zero exceptions and failed requests, then teardown. Record 36 distinct game IDs at this pin plus all examples and other applications |

## Delivery order

WP01 owns integration. Assign each implementation to the named team function in the table. The active implementation agent assumes each unassigned function. Owner designates responsibility for evidence, with no manual approval dependency. Each row inherits its primary package’s prerequisites, relevant cross-cutting work, listed fixtures, acceptance gates and lifetime budget. The following numbers refer to WP IDs. Sequence by prerequisites even where numeric order differs.

1. **Baseline.** WP00/01, provision WP18 and start WP24. Lock controls, fix false passes and capture before images and allocation graphs. Keep default and quality-matched baselines distinct.
2. **Immediate defects.** WP02 runtime, WP05 inactive volume and texture packing, WP06 environment validation, WP07 import regressions, WP10 shader identifiers, WP11 water, WP14 interpolation and WP15 borrowed resources. Apply minimal fixes against failing controls before broader rewrites. WP03/04 profile concurrently.
3. **Shared architecture.** WP20 on stable WP02, then WP08/10 and WP11 attribute contracts. Connect WP05 surfaces, WP07 resources, WP12 deformation and WP13 views. Exit on pass inspection, finite depth and successful device recovery.
4. **Advanced rendering.** WP06, WP09, WP16, WP21 and WP22. Complete all remaining child capabilities including helpers, interaction, audio, math, import and export. Validate mixed scenes, then repeat WP03/04 optimization under locked quality.
5. **Authoring and differentiation.** WP23 and WP17 deliver presets, recommendations, packed recipes, migration and held-out trials. WP18 runs continuously. Measure W1–W12 independently and close remaining device and performance gaps.
6. **Candidate.** WP18/19 and WP00/24 validate one integrated revision. Report open IDs, failing artifacts, exact dependencies, inherited versus new behavior and next action at every integration. Continue independent work when a device cell is unavailable.

| Package | Accountable function | Start after WP | Primary rows / partial or absent | Priority · shared size | Required scenes |
|---|---|---|---:|---|---|
| WP00 | Evidence | – | 0 / 0 | P0 · M | all |
| WP01 | Integration | 00 | 0 / 0 | P0 · M | all |
| WP02 | Renderer | 01 | 29 / 16 | P0 · XL | all |
| WP03 | Performance | 02 | 6 / 4 | P1 · XL | B09 |
| WP04 | Packaging | 01 | 0 / 0 | P1 · L | B10 |
| WP05 | Surfaces | 02 20 | 68 / 55 | P0 · XL | B01 B02 |
| WP06 | Lighting | 05 08 | 77 / 55 | P0 · XL | B03 B04 |
| WP07 | Assets | 05 08 | 135 / 91 | P0 · XL | B01 B06 |
| WP08 | Textures | 02 20 | 48 / 35 | P0 · XL | B02 B03 |
| WP09 | Compositing | 05 08 20 | 68 / 52 | P0 · XL | B03 B08 |
| WP10 | Shaders | 02 20 | 52 / 49 | P0 · XL | B07 B08 |
| WP11 | Geometry | 02 | 162 / 86 | P0 · XL | B05 B09 |
| WP12 | Motion | 11 | 33 / 14 | P0 · XL | B06 |
| WP13 | Camera | 02 | 21 / 18 | P1 · L | B03 B10 |
| WP14 | Utilities | 11 | 69 / 20 | P0 · L | B08 B09 |
| WP15 | Sound | 02 | 6 / 4 | P0 · M | B08 |
| WP16 | XR | 13 20 | 23 / 20 | P0 · XL | B03 XR |
| WP17 | SDK | 00 04 | 1 / 0 | P1 · XL | all |
| WP18 | Device lab | 00 | 0 / 0 | P0 · XL | all |
| WP19 | Release | 17 18 | 0 / 0 | P1 · L | all |
| WP20 | Frame resources | 02 | 0 / 0 | P0 · XL | all |
| WP21 | Worlds | 06 09 11 | 0 / 0 | P1 · XL | B04 B05 B07 |
| WP22 | Characters | 05 09 12 | 0 / 0 | P1 · XL | B06 B08 |
| WP23 | Authoring | 04 20 | 0 / 0 | P1 · L | all |
| WP24 | Benchmarks | 00 | 0 / 0 | P0 · L | all |

**Sizing.** Row estimates are planning bands for incremental engineering after prerequisites. S ≤3 days, M 4–10, L 11–30, XL requires decomposition beyond 30. Retain recorded effort where available as a starting point. Impute missing sizes as S for verification or exclusion, M for partial and L for absent. Specific findings override those defaults. Package bands describe shared work and overlap with child tasks. Re-estimate from measured throughput after each batch. Summing the child bands would count shared work multiple times.

**Priority.** P0 is a broken frame, invalid input accepted silently, data loss, invalid evidence or immediate resource risk. The CSV flags critical renderer families first. Named P0 findings in the brief take precedence within any row. P1 includes historical high-value work and challenged equivalent or excluded assumptions. P2 covers normal delivery including unspecified priorities, P3 lower-value completion. No priority removes a requirement. WP numbers denote engineering work. Gate P1–P7 below refers exclusively to benchmark checks.

**Phase A, code complete.** Implement native public exports, types, diagnostics, migration, executable examples, positive and negative semantic tests, generated references and fixture wiring. Record commit, before/after and package ownership. Preserve unrelated verified improvements. Phase A cannot claim device acceptance.

**Phase B, release evidence.** Build and install the exact candidate, run all hardware and clean-consumer cells, reproducibly score the frozen work, close every gap and reconcile release text. Proposed 5.9 minor scope retains compatibility, original stages 1–2 including WP00–04, all 58 original high-priority gaps, F1–F8, W1–W4 measurement and recovery toward 5.7.2 budgets, plus required portions of WP20/24. Report verified N of 450 only. Proposed 6.0 finishes all packages, hardware, migration and W5–W12 evaluation, allowing deliberate breaking changes with migrations. Reconfirm actual version from release history and API diff. Do not defer a required fix solely to protect a version label.

**Hardware coverage.** Arrange remote Apple Silicon Chrome and native Safari, Windows integrated and discrete, Linux NVIDIA, physical Android Adreno and Mali, iPhone and iPad Safari and supported XR headset sessions at the start. Include supported Firefox and Edge cells. Record supported, unsupported with capability probe, failed and unmeasured separately. The earlier virtual Metal run and this T4 diagnostic cover only their named cells. No candidate cell is green here. Provision temporary runners under the current cost policy and verify removal after collecting artifacts.

## Implementation work packages

The original twenty packages and WP20–24 cover the full appendix and the cross-cutting release work. Each row receives one accountable owner and all necessary secondary work-package links. Areas shared by materials, renderers and textures are integrated once. Ownership must not leave a gap between teams.

### WP00 — Freeze the inventory and make closure evidence enforceable

Promote the [source register](./source-audit.csv) into a candidate-specific completion ledger. Create `tools/bench-vs-threejs/visual/coverage.mjs` and validate one-to-many evidence against `evidence/vs-threejs/<sha>/closure.json`. Retain the frozen source CSV and its blob identity `722b2ead64ce4e7f3eb651307b0801ada8e1589b`. This brief assigns `R187-001` through `R187-798` by original data-row ordinal, excluding the header. These identifiers are new tracking IDs. Never renumber them after sorting.

Each ledger entry must include the original identity tuple, original classification and gap text, corrected requirement, owning work package, public API/import path, implementation commit, test IDs, supported backend/platform cells, evidence artifacts, documentation and migration links, and final disposition.

Allowed dispositions are:

- **Existing implementation verified:** inherited code passes the required public-consumer and semantic checks.

- **Implemented and verified in the implementation PR:** new or completed code passes the same checks.

- **Audit corrected with evidence:** the original comparison was factually wrong or duplicated another requirement. Show the pinned upstream behavior and the exact correction.

- **Unresolved:** implementation, integration or mandatory evidence remains absent. This blocks the full-completion claim.

Expand aggregate rows into child requirements. For example, a node-library row covering many accessors requires a checklist of those accessors and their semantics. One representative function cannot close the family.

Add a coverage validator that detects missing IDs, duplicate IDs, dropped children, blank dispositions, evidence from a different candidate, and absent required backend results. Add focused negative tests proving these conditions fail the gate. Distinguish unsupported platform capabilities from untested supported capabilities.

**Acceptance:** all 798 original rows are accounted for. All 450 original unresolved rows have complete child coverage and a verifiable disposition. No genuine unresolved applicable requirement remains.

### WP01 — Reconcile branches and preserve inherited fixes

Use the integration decision record above as the starting inventory. On a new main revision refresh ancestry, git cherry and overlapping file diffs for every surviving work branch. Keep the frozen review base separate.

Maintain a branch-disposition table: already integrated, integrated now, superseded, or rejected with reason. Resolve conflicts against current behavior and tests. Do not merge every branch blindly or add a second implementation of an API that already exists.

Capture main, inherited #1413 and candidate results separately. Retain improvements in direct rendering, loader laziness, lifecycle, material state, tone mapping, math and helper APIs where they pass. Identify tests which currently assert a defect and convert them only alongside the behavior repair.

**Acceptance:** every relevant branch or patch has a recorded disposition. The candidate contains one coherent implementation. Inherited changes are tested but not counted twice as new functionality.

### WP02 — Renderer correctness, runtime identity and resource lifetime

Close the renderer rows assigned to core rendering, plus the cross-cutting runtime defects.

**Stable runtime objects.** Repair the registry behavior documented by the [retained-node-handle test](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tests/unit/agent-api/runtime-node-handle-after-scene-replacing-add.test.ts). Adding or removing an unrelated node must preserve the identity and live binding of surviving node handles. Empty-to-drawable transitions and supported remounts must preserve that contract. For removed nodes or deliberate scene replacement, define rebinding or explicit invalidation. Stale writes must never appear successful while affecting no rendered object.

Test retained handles through transforms, parenting, visibility, material edits, animation, picking and worker updates. Verify the rendered result. Repeatedly looking up a handle is not a repair for the registry contract.

**Renderer behavior.** Complete custom sorting, render order, sort disabling, viewport/scissor, clear color/depth/stencil, layer/mip/face selection, copy/readback, explicit initialization, multidraw and supported multiview. Complete logarithmic/reverse-depth and exposure/tone-map/output controls across relevant paths. Keep target and texture details coordinated with WP08.

**Path transitions.** Preserve the existing direct rendering path. Adding or removing post effects, HDR requirements, transmission, environments, custom shaders or output settings must correctly switch paths without losing scene handles, physics, animation time, events or resources. Quality modes must report omitted content and cannot silently reduce work in a parity benchmark.

**Alternate renderers and capabilities.** Finish CSS2D/CSS3D transforms, layout, depth/occlusion and interaction, plus the SVG/projector behavior actually supported by r187. Complete standalone capability/error helpers and render-bundle invalidation. Check linear/sRGB transfer, dark ramps, HDR output and neutral-tone selection with numerical and rendered references.

**Lifecycle.** Cover multiple canvases and apps, owned and borrowed contexts/resources, state reset, lost WebGL contexts, lost WebGPU devices, recreation, resize, DPR changes, background/resume, asynchronous compilation and late asset completion. Disposing an app must stop callbacks and release owned resources exactly once.

**Failure isolation.** A failed custom shader or invalid WGSL stage must identify the material/pass and preserve healthy rendering where recovery is supported. Validate asynchronously before submission. Do not suppress errors globally. GPU timing must handle unavailable/disjoint results and device loss without blocking or leaking queries.

**Acceptance:** actual rendered tests for every state transition. Zero silently ineffective public operations. No callbacks after disposal. Resource counts return to their expected baseline after repeated lifecycle cycles. Preserve the plain-scene first-frame draw and allocation gates.

#### WP02, WP03, WP08 and WP10 · From authored scene to complete frame

**P0 · F2 · WP02 with WP10 · L.** In Iron Crown, `apps/showcase-iron-crown/src/game/vfx.ts:128` filters flash lights by user preference. The precompile path at `packages/engine/src/agent-api/compiler/renderer.ts:1611` sees the current views and skips capture work. In `packages/rendering/src/ForwardPass.ts:3137`, `readyLightVariantFallback` can reuse a compatible larger light bucket. Increasing capacity can exhaust those candidates. Projected lights, photometric lights, weighted transparency, native depth of field and selective bloom further constrain reuse. An ordinary generated draw can then return early at `packages/rendering/src/ForwardPass.ts:2179`. The passing test at `tests/unit/rendering/transient-light-program-fallback.test.ts:98` explicitly expects zero draws while the sun-plus-flash variant compiles. This demonstrates a mechanism consistent with the reported black frame. Confirm causality by correlating program keys, skipped item IDs and image sequences on hardware.

Extend `app.precompile` with anticipated light capacities, pass types and effect combinations. Budget variant count and GPU memory per scene. Validate binding compatibility before borrowing. Preflight required draws before presenting any pass, retain the last complete frame on a miss and report held frames, missing programs and affected IDs. Keep simulation and temporal history advancement distinct. Replay first spawn, eviction and restoration with motion and flash preferences varied independently. Require zero partial frames, zero holds on declared warm paths and at most one held frame at p95 on unexpected transitions. Force long compilation separately to verify explicit timeout reporting and recovery.

**P0 · WP02 · M.** The remount at `packages/engine/src/agent-api/app/runtimeNodes.ts:648` reaches the reset at `packages/engine/src/agent-api/app/createAuraAppCore.ts:2431`. Replacing the handle map leaves retained writers disconnected. `tests/unit/agent-api/runtime-node-handle-after-scene-replacing-add.test.ts:52` exercises successful writes with no visible change. Preserve surviving handle identity through registry indirection and an atomic binding swap. Reject removed or reused IDs with a generation-specific error. Exercise 100 add/remove cycles across both add paths. Every retained transform must match its projected marker on the next frame, with zero retained removed entries.

**P0 · WP08 after WP02 · L.** Both render paths at `packages/engine/src/agent-api/compiler/renderer.ts:1552` and line 1586 reach `packages/engine/src/agent-api/compiler/paritySurfaces.ts:337`. Cube capture calls `packages/rendering/src/ReflectionProbe.ts:119` synchronously. `packages/rendering/src/WebGPUDevice.ts:4705` throws `WEBGPU_SYNC_READBACK_UNSUPPORTED` and the caller warns without publishing a fresh cube. Route through GPU-resident faces or the existing `captureAsync` at line 141. Restore the view and target on all exits, discard superseded captures and publish after all six writes. Double buffering costs 24 MiB for two 512² RGBA16F cubes before depth and mips. Budget face updates and prefiltering separately. `packages/rendering/src/environment/PmremGenerator.ts:418` already supports async scene capture with face readback and CPU preparation. Move filtering onto the GPU. Restore the missing radiance assertion documented in `tests/browser/parity-pmrem-environment-webgpu.spec.ts:13`. Verify six independently animated walls, correct face orientation, nonblack reflected swatches and roughness blur at each capture interval.

**P0 · WP02 · M.** At `packages/engine/src/agent-api/compiler/postprocess.ts:206` the v2 no-tone route can quantize to RGBA8 before sRGB conversion. Preserve linear precision to final transfer or fuse transfer into the final write. RGBA16F adds about 7.9 MiB per 1080p color surface. Tighten `tests/browser/output-dark-ramp.spec.ts:73` to one code value across both backends, then repeat with transparency, bloom and exposure to catch double conversion.

**P1 · F7 · WP03 after WP02 · L.** Cross Hop skips unchanged static pools at `apps/showcase-cross-hop/src/game/core.ts:2259` but submits complete dynamic arrays. `packages/engine/src/agent-api/app/runtimeNodes.ts:2017` validates and copies transforms and colors and invalidates dense matrices. Build a dirty-span `setInstanceRange` on the dense matrix path at line 2042 with explicit buffer ownership. Preserve the existing per-app caches in `packages/engine/src/agent-api/compiler/renderInput.ts:688`, cache pivot masks by topology and key warmup feature scans at `packages/rendering/src/Renderer.ts:5987` by generation. Cache `referencedFrameBindings` by source and layout across validation and construction at `packages/rendering/src/PortableShaderMaterial.ts:585`. Its frequency needs fresh profiling. Replay 0%, 1% and 100% changed instances with equal visibility and draw counts. Record allocations, GC, uploaded bytes, CPU preparation and GPU time. Require no unchanged instance uploads or matrix rebuilds, proportional sparse writes and the P7 frame budget. Keep the software cube targets in `tests/browser/frame-cost.spec.ts:27` separate. Whole-frame WebGPU timing needs a delayed query ring because `packages/rendering/src/quality/DeviceProbe.ts:129` reports it unavailable.

**P1 · WP10 after WP02 resource ownership · XL.** Preserve graph compute at `packages/engine/src/agent-api/nodes/compute.ts:249` and WebGPU storage sharing at `packages/engine/src/agent-api/nodes/shaderGraph.ts:590`. Add indirect dispatch alongside direct dispatch at `packages/rendering/src/compute/ComputeContext.ts:1147`. Unify lit and unlit lowering, including the rejected operations at `packages/engine/src/agent-api/nodes/material.ts:929` and explicit mip-zero branches at `packages/engine/src/agent-api/nodes/tsl/emitWgsl.ts:255`. Validate stage, derivatives, storage access and layout once per compiled graph. Require exact histogram counts, zero CPU copies into the resulting draw, matched minification and displaced shadows, and named errors for unsupported GL compute. Track compile latency and variant count alongside image results.

### WP03 — Rendering cost, batching and large-scene performance

Use profiling to remove work that repeats when the scene is unchanged. The reviewed [Renderer.ts](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/packages/rendering/src/Renderer.ts) calls synchronous program warm-up collection during rendering. Collection builds feature data even when programs are cached. Extend the existing [render-input caches](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/packages/engine/src/agent-api/compiler/renderInput.ts) rather than introducing a competing cache system.

Reuse program requirements, render queues, material/geometry features, lighting preparation and target configuration by revision. Invalidate correctly for material slots, geometry layout, lights/shadows, environment, clipping, fog, output/depth settings, backend and device generation. Preserve prewarming for initially offscreen objects and later arriving assets. Reuse arrays and typed buffers. Keep existing on-demand scheduling, explicit stepping, callbacks, physics and time semantics.

Finish instanced and batched shadow/depth submission. The [benchmark methodology](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tools/bench-vs-threejs/METHODOLOGY.md) records a forest path with 287 draws versus seven in the comparator, and an alternative Aura path with eight draws. Confirm the current candidate first, then eliminate duplicated submissions while preserving the same transforms, alpha tests, shadows, clipping, culling and image. **Proposed target for that frozen fixture: no more than eight draws**, conditional on equivalent rendered work.

Measure static, moving-object, skinned, morphing, instanced, transparent and postprocessed scenes. Include scale sweeps toward 100,000 instances, 10 million visible triangles, 1,000 animated actors and 1 million particles where applicable. These are stress workloads, not an unmeasured promise of 60 FPS on every device. Fix assets, animation complexity, draw organization, visibility, resolution and quality. Publish capacity curves and failure thresholds.

Report median, p95 and p99 frame time, CPU and genuinely measured GPU time, first useful frame, allocation churn, GC pauses, live resources and memory over time. Allocation means bytes allocated during the interval, including collected objects. Heap remaining after GC is a different metric.

**Acceptance:** retain all existing numeric gates. Satisfy the hardware comparison on identical work. Demonstrate correct invalidation. No major recurring preparation on unchanged frames. Freeze new allocation and scale budgets in a committed benchmark manifest before optimizing against them. For the minimal static fixture, use a proposed allocation target of no more than twice the matched Three.js measured churn, with the exact measurement floor and method fixed beforehand. Report all cold runs and the preregistered aggregate. Never select the fastest run.

### WP04 — Minimal packages, optional features and complete download accounting

Measure the production consumer, not only an entry chunk. The #1413 narrative reports an approximately 1.517 MB gzip Vite entry. The historical [software benchmark report](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tools/bench-vs-threejs/results/AFTER-r187-software-gl.md) measures 2,936,526 gzip bytes across 61 JavaScript files for the cube session at an earlier commit. The [bundle analysis](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-bundle-size.md) uses another build snapshot and accounting scope. These figures cannot be treated as one final-candidate result.

Build seven clean consumers from packed candidate tarballs: minimal WebGL2 cube. PBR and shadows. GlTF and its required decoding. HDR/environment processing. Postprocessing. Physics/game. WebGPU and compute. Measure entry bytes, all session JavaScript, WASM, assets, request count, parse/evaluate time and first useful frame. Pin build tools and compression settings.

Trace actual imports and initialization. Separate optional physics, decoders, advanced shader tooling, postprocessing, authoring tools and backend-specific initialization where feasible. A dynamic import still counts as eager when startup immediately invokes it. A cube that requests no physics must not download or initialize the physics engine. Preserve synchronous API contracts or introduce a documented compatible loading path. Do not silently make existing operations asynchronous.

Validate package exports, side-effects metadata, tree shaking, types and worker/decoder URLs in production builds and non-root deployments. Keep the advertised default entry useful. An obscure minimal entry cannot be the sole basis for claiming that ordinary Aura usage is lightweight.

**Acceptance:** no unused optional systems in the minimal consumer's downloaded graph. All necessary deferred downloads counted through scenario completion. The existing eight-request first-load gate retained, counting all successful requests recorded by the harness. **Proposed additional target:** total JavaScript plus required WASM for the matched minimal scene is no more than twice the equivalent Three.js consumer's compressed total, using identical build/accounting settings. This is a new PR1414 requirement, not a reported current result. Freeze explicit budgets for the other six profiles after the baseline is reproduced, and preserve stricter existing repository budgets. A missed budget remains an open gap. Increasing it is not a fix. The 5.8.0 re-baseline is the one recorded exception. WP04 reports progress back toward the 5.7.2 values.

**Packing regression.** Extend the clean consumer matrix to the exact esbuild probe above. Record the module edges for recast-navigation, node builtins and Rapier. Verify unused backends and physics require no resolver aliases for a plain cube, no node polyfill and zero optional requests. Use the existing Vite profiles as separate controls.

Run the source build check with `pnpm pack:check --r187-esbuild --candidate-plan <path>`. The check uses esbuild 0.25.11 and runs the four documented listings with their historical flags, plus a root-import WebGL2 cube with stock resolution. It retains the consumer lockfile and build report under `tests/reports/r187-esbuild/<commit>/`. The report records diagnostics, dependency edges, output hashes and compressed sizes. Add `--retain-r187-cube` for the browser check. On the remote Playwright runner, run `pnpm exec tsx tools/packed-consumer-check/r187-cube-browser.ts tests/reports/r187-esbuild/<commit>/build.json` with the build report, consumer lockfile, and retained bundle in that directory. The probe verifies the hashes and saves the Chromium version, startup requests, and rendered cube screenshot alongside the build report.

### WP05 — Complete materials and shading

Own all 58 recorded unresolved material rows, including the low-priority material and utility families. Reconcile existing fixes against [material-option documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-material-options.md) and [shading-model documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-shading-models.md) before adding code.

Make every supported property work through the full chain: public builder and type, compiler, runtime material, render state, shader/pipeline and actual pixels. Cover primitives, imported models, material overrides, skinning, morphs, instancing, batching and live edits.

Complete transmission, volume, attenuation and dispersion after reproducing the recorded grey/unchanged-output probes. Finish clearcoat, sheen, anisotropy, iridescence, specular and IOR, including all texture slots, UV sets/transforms, channel selection, color spaces and combined use. Finish displacement, light maps, alpha behavior, object-space normals and the remaining standard-PBR options.

Complete side/shadow-side, depth functions/writes, color masks, stencil, custom blend equations/factors, polygon offset, vertex colors, flat shading, wireframe, tone-mapping opt-out, premultiplied alpha, alpha hash/to-coverage and supported two-sided single-pass behavior. Existing imported-model overrides must be validated on all applicable draw paths.

Complete basic, Lambert, Phong, toon, matcap, depth, normal and distance materials on imported and animated geometry. Instanced material variants must retain efficient native instancing where supported. Finish custom/raw shader uniforms, cache keys, invalidation, extension hooks and lifecycle.

Retain the complete long tail: subsurface scattering, procedural wood, LDraw conditional lines, toon variants, assignable velocity/depth/distance materials, customizable volume rendering, node-material variants/registry and uniform utilities.

**Acceptance:** paired property-on/off tests show the intended regional and numerical effect. Fixed reference scenes meet documented tolerances. Combinations such as skinning plus morphing plus material overrides work. A generated shader, changed uniform or nonempty image alone cannot establish material equivalence. Unsupported input must raise a precise error while the required implementation remains open.

#### WP05 · Product materials, glass and authored state

**P0 · Keep glass physical when an artist adds lights · M.** The same bottle can lose refraction when moved from an automatically lit preview to an authored stage. A source probe built a sphere with transmission 1, thickness 1.2, IOR 1.5 and dispersion 8. Both `material.physical` and `material.glass` retained the transmission and dispersion uniforms. With default flags, the transmission flag was false on the original snapshot and true after `withColdStartLook`. The `material.studioGlass` control enabled it in both cases.

Follow `packages/engine/src/agent-api/app/createAuraAppCore.ts:354` into `nodes/scene.ts:34` and `packages/engine/src/contracts/flags.ts:225`. The scene scan looks for a studio hint. The geometry-only path in `agent-api/looks/coldStartLook.ts:144` adds that hint, while an authored light disqualifies the scene. `packages/rendering/src/Renderer.ts:4174` gates capture and `ForwardPass.ts:3059` can warn about degraded rendering or throw in strict mode. Both shader generators contain dispersive rays. This explains a path to an unchanged dispersion image. The specific cause of any historical image failure still needs a capture trace.

Have WP02 resolve transmission demand from visible, effective materials after overrides and late model loads. Honor explicit disable and report the reason in the app diagnostics. With WP08 and WP09, retain one resolved opaque color pyramid per active view and isolate it across cameras, resize and disposal. Record copy bandwidth, mip bytes, GPU time for one versus three rays and zero capture work on opaque frames. Extend the low-level `tests/browser/transmission-refraction-harness.ts` with a public app test on each backend. Compare a striped backdrop through all three builders, with and without authored lights. Require two or more interior stripe transitions, RGB edge positions within one pixel of a three-ray calculation at dispersion 0, 8 and 40, and attenuation within 3% of Beer–Lambert.

**P0 · Preserve the roughness of painted metal · S.** With only a metalness map and roughness 0.5, `compositeMetallicRoughnessPixels` returned green 128. Both bitmap and procedural paths use the helper in `packages/engine/src/agent-api/compiler/textures.ts:1312` and `:1408`. The material retains 0.5 at line 1497. Multiplication in `packages/rendering/src/program/ProgramGenerator.ts:1101` and `webgpu/GeneratedPbrProgram.ts:1344` implies roughness 0.251 before filtering corrections. That risks an unexpectedly sharp reflection. Pack missing channels as 255 and apply factors once. Remove redundant scalar dimensions from composite cache keys. Forward the declared `texTransforms.metallicRoughness` through the binding at line 1544. Verify uniform, single-map and equivalent packed-map panels under a moving softbox. Require equal sampled factors within one byte and highlight widths within one pixel, including after UV rotation.

**P1 · Make authored overrides predictable · M.** In a direct call to `modelRenderStateOverrides`, global `colorWrite: false` plus named `colorWrite: true` returned only the global rule. Resolve presence before stripping defaults in `packages/engine/src/contracts/materialRenderState.ts:140` and `agent-api/compiler/modelRenderState.ts:95`. Carry fog opt-out through textured construction as well as plain primitives. Test a car body writing depth only, with visible named trim, fog and a shadow receiver. Check color, depth and shadow masks separately after load, replacement and reset. Share the resolved surface description with WP06 and WP10 so classic, graph and physical passes agree on cutouts and displaced silhouettes. Cache pipeline changes separately from parameter edits. Require zero new programs on a tint edit.

**P2 · Fill specific authoring gaps · L.** Prioritize graph outputs that can reuse existing physical lobes. Keep optional specialists independently loadable. The [r187 normal helper](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/shaders/NormalMapShader.js) converts height to normals, so test animated height targets. The [upstream node barrel](https://github.com/mrdoob/three.js/blob/r187/src/materials/nodes/NodeMaterials.js#L3) exposes the observer through [Three.WebGPU](https://github.com/mrdoob/three.js/blob/r187/src/Three.WebGPU.js#L3). Cover change observation and disposal as public behavior.

**Evidence boundary.** The 18 focused Vitest files passed 314 tests. The simulated WebGPU path in `tests/unit/rendering/native-transmission-capture.test.ts` warned that generated programs use the base feature record for the mapped volume variant. Verify bound resources and pixels on hardware before closing that path. The probes above establish CPU behavior and shader arithmetic only.

### WP06 — Lights, shadows and environments

Own all 31 recorded unresolved rows. Use [lighting and shadow evidence](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-lights-shadows.md) as a starting inventory and re-run it on the integrated candidate.

Complete point/spot intensity, power, distance and decay. Runtime targets. Spherical-harmonic probes. Cube-to-probe generation. And environment helper integration. Verify clustered, photometric and projected lights across the supported backends and materials.

Finish directional, point and spot shadow behavior across standard, classic, custom and node materials. Cover live bias/normal-bias/softness controls, map and camera settings, shadow side, alpha-hash casters, imported-model overrides, custom depth/distance materials and one-shot/frozen update policies. Resolve the interaction of PCSS selection and contact-hardening options. Implement the remaining baseline-supported filtering and VSM/blur controls.

Make shadow capacity and light limits depend on actual supported capabilities. Exceeding a limit must produce an actionable diagnostic or documented fallback. Requested lights and shadows cannot silently disappear.

Include progressive lightmaps, planar shadow meshes, grounded/debug/color environments, cascade/shadow helpers and lens flare occluded by scene geometry. Compare the actual r187 behavior: area-light shadows are not required merely because an area-light API exists.

Re-inventory scenes affected by corrected decay and sampler/material defaults. Provide migration images and explicit adjustments for applications that depended on old output, while retaining the corrected physical behavior.

**Acceptance:** moving lights/casters produce correct images. Penumbra changes track occluder separation. Frozen shadows avoid unnecessary submissions. Parameter edits quantitatively affect lighting. All promised material and clustering combinations render. Preserve current equivalent lighting rows and color-management behavior.

#### WP06 · Light transport, environment fidelity and shadow budgets

**P0 · F1 · An HDRI can disappear before any upload · S.** Heatsink's `circuitSky` uses a typed texture in `apps/showcase-heatsink/src/scene.ts:325` backed by `apps/showcase-heatsink/src/aura-assets.ts:40`. Bunker Zero passes a nested unbranded object via `as never` in `apps/showcase-bunker-zero/src/main.ts:268`. In `packages/engine/src/agent-api/nodes/environments.ts:123` only a top-level URL creates a new asset. The HDRI case in `packages/engine/src/agent-api/compiler/environment.ts:505–511` requires an aura-asset-ref and returns undefined on this input, permitting neutral-room fallback. Correct the call to `environments.hdri({ url: BZ_HDRI_URL, intensity: boot.environmentIntensity, background: false })`. Reject invalid illumination and reflection objects at construction and swap with a named diagnostic, retain the last good probe, and report requested identity, resolved probe, decoded range, prefilter state and fallback reason. Require typed and URL calls to converge on the same decoded radiance and chrome-ball image within 1% with no sky background. Force malformed and failed loads separately. A valid call site still needs runtime load proof.

**P0 · Lost controls · M.** The frame handoff in `packages/engine/src/agent-api/compiler/compileScene.ts:2207` retains background visibility but loses resolved per-probe display controls. Direct image rotation instead reaches a turns-based shader with a value documented as radians. Normalize orientation once for background, diffuse harmonics and specular reflection, retaining independent overrides per [r187 Scene](https://github.com/mrdoob/three.js/blob/r187/src/scenes/Scene.js). Test labeled polar and equatorial landmarks, matte and chrome cards with separate gains and a camera cut during swap. Preload and blend two probe radiances before tone mapping. Account for two resident probes during transition and release the losing lease on cancellation. Match [view depth](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/fog_vertex.glsl.js) and [fog response](https://github.com/mrdoob/three.js/blob/r187/src/renderers/shaders/ShaderChunk/fog_fragment.glsl.js) on a wide-angle wall so fog cannot hide lighting errors at the edges.

**P0 · Direct-light correctness · M then L.** `packages/engine/src/agent-api/compiler/lights.ts:269–289` collects decay, but `packages/rendering/src/program/chunks/lights_legacy.glsl.ts:72` and `packages/rendering/src/webgpu/GeneratedPbrProgram.ts:602` retain squared attenuation. The expected failure at `tests/browser/parity-lights-shadows-checks.ts:359` should become a passing exponent sweep. Rebaseline deliberately authored non-default settings such as `apps/showcase-iron-crown/src/game/arena.ts:398`. Then share a per-view light record with stable occurrence ID, decay, profile, projection and shadow slot across all material families. Above 16 direct lights, `packages/rendering/src/forward/Lighting.ts:662` changes routes. The 64 px bins in `packages/rendering/src/ClusteredForwardLighting.ts:184–236` can discard a bright late arrival, and modulation can disappear. Compare [depth-sliced clustering](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/lighting/ClusteredLighting.js) against CPU bins, instrument overflow and spill, and measure list-build time and uploads. Require ≤2% radiance change when adding a dark seventeenth lamp and order-independent output at 65 coincident lights. Fail loudly if the device cannot retain mandatory profiles.

**P0 · F3 and F4 · Attribute cost before raising defaults · M–L.** In `packages/rendering/src/shadows/ShadowSystem.ts:335` local face culling depends on the block plan. An explicit maxShadowedLights or local camera selects that route. The legacy point path can spend all six tiles on one light. The earlier software measurements in `docs/api/parity-lights-shadows.md:117–125` recorded six draws with two requested point lights and one casting by default, versus two draws for one caster light and four for both under explicit block budgets. Promote per-face culling only after matching uncropped masks across moving seams, skinned bounds and WebGPU edge clipping. Keep an explicit compatibility mode. Use per-light dirty tracking for automatic updates and preserve deliberate freeze semantics. Record submitted, culled, reused and dropped views separately.

Re-run the 256 px wall sweep from `docs/api/parity-lights-shadows.md:249` on each real backend. Historical software widths were 4, 7, 11 and 15 px against 1 px fixed. The blocker search requires contactHardening and can cost 48 reads per shaded pixel against nine default, with no extra caster draws. Update the stale generic comments in `packages/engine/src/contracts/lighting.ts:75–95`. Compare hard, fixed PCF, an 8+12 candidate and 16+32 reference at equal coverage. Isolate contact masks, cascades, practicals, IBL and volumetrics one at a time and combined. Report CPU and GPU p50/p95, bytes, draws and temporal edge error. Earlier percentage costs remain hypotheses. Preserve image quality and explain any change in light count before claiming speedup.

**P0 · F5 and F6 · Consistent receivers and scene budgets · L.** `packages/rendering/src/ForwardPass.ts:2461` limits graph local reads with packed blocks. Classic shade code in `packages/engine/src/agent-api/nodes/material.classic.ts:590` samples the key, and custom GLSL uses the sun include in `packages/engine/src/agent-api/compiler/customMaterial.ts:678`. A paired custom depth vertex program covers casting only. Build one visibility interface shared with graph and custom programs. Test a road split across PBR, classic, graph and custom receivers under two points and a sun, requiring ≤1 px shadow displacement, ≤2% normalized visibility error and no seam when block packing activates. `auditArtDirection` in `packages/game/src/art/audit.ts:37–74` allows three shadowed lights only for spot-key stealth and underwater-salvage scenes, one otherwise. Separate aesthetic guidance from renderer capacity. Audit the resolved key, eligible practicals, total face budget, actual drops and measured device cost. Include a three-spot scene outside those genres and a six-face point with a starved key.

**P1 · Fidelity and scale · L per subsystem.** Repair ignored intensity and signed bias before adding [variance moments and blur](https://github.com/mrdoob/three.js/blob/r187/src/renderers/webgl/WebGLShadowMap.js). A 2048² RG16F moment target plus scratch costs 32 MiB before depth. Retain the unsupported point diagnostic and migrate the deprecated PCFSoft alias to PCF. Replace 2×2 rectangle sampling in `packages/rendering/src/program/ProgramGenerator.ts:902` and `packages/rendering/src/webgpu/GeneratedPbrProgram.ts:618` with a validated area integral. Require a continuous moving highlight on polished panels within 5% of dense integration. Add [batched probe capture](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/lighting/LightProbeGrid.js) over the existing SH grid, with resumable jobs, bounded GPU residency and restored shadow fits after cancellation. Bind the sky disk to a position-driven directional key and [two fitted cascades](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/lights/SunLightShadow.js). Share capture invalidation with water and reflective materials, and exercise one sunset shot through an interior doorway to reveal leaks, mismatched highlights and stale probes.

### WP07 — Asset loading, format support and export

Own all 94 recorded unresolved loader/format rows. The complete appendix, [loading documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-loading.md) and [format documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-model-formats.md) define the inventory. Match the r187 subset of each format rather than promising every feature of an external format standard.

**glTF first.** Honor nearest/linear/mipmap/anisotropy sampler semantics, including transitions and shared textures. Finish per-texture UV selection on skinned meshes, extension maps, morph positions/normals/tangents, material variants through the runtime API, WebGPU material bindings and skinned-unlit rendering. Exercise scene hierarchies, transforms, cameras, lights, animation and supported extension combinations.

Prove Draco, Meshopt and Basis/KTX2 support with genuinely compressed assets. An uncompressed RGBA KTX2 fixture does not verify Basis transcoding. Provide standalone decoder APIs where required, worker distribution, non-root asset paths, cancellation and useful decoder errors.

Unify loading-manager URL modification, headers, credentials, base paths, handlers, cancellation, progress and caching across models, textures, environments, audio and workers. Complete loader hooks and serialization loaders. Eliminate accepted settings that affect models but silently fail for other assets.

**Keep all remaining formats in scope.** This includes every listed FBX, OBJ/MTL, USD, COLLADA, 3MF, AMF, Rhino, LWO, BVH, MD2/MDD, LDraw, KMZ, NRRD, PCD/PDB, PLY/STL, SVG, TDS, VOX, VRML, VTK, XYZ, G-code and MaterialX requirement. HDR/EXR/cube-HDR, DDS/KTX/PVR/TGA/TIFF/JXL/UltraHDR. Fonts and LUTs. And every listed exporter. Reconcile already added parsers before implementation.

Export from a public scene/application representation that retains images, hierarchy, materials, skins, clips, cameras and lights as needed. A flattened render-list snapshot cannot substitute for lost semantic data.

**Acceptance:** versioned, licensed real fixtures plus synthetic edge cases. Structure and transform assertions. Rendered reference checks. Animated and compressed combinations. Export–reimport semantic round trips. Bounded errors on malformed/truncated files. Cancellation and missing-dependency tests. A registered file extension with no successfully loaded fixture remains unverified. Run the assets from the installed package, including its actual workers and decoders.

**R187-479 · P1 · M.** Dispatch by vkFormat before Basis. Validate dimensions and level budgets, then unpack raw levels directly or with bounded Zstd. Match both chains below down to 1×1 byte for byte. Reject incorrect declared sizes before GPU allocation.

#### WP07 — Preserve the authored scene from file to frame (476–541)

**Fix three reproducible import errors first.** A CPU probe called `GLTFLoader.load` with inline glTF 2.0, then examined `asset.createScene()` and `createGLTFRenderResources(asset)`. These are current source observations before any browser or GPU draw.

| Fixture | Observed output | Implementation and acceptance |
|---|---|---|
| White opaque PBR triangle, metallic 0, roughness 0.1, transmission 1, no volume or maps, default options | `u_baseColor` became [0.028, 0.036, 0.044, 1], `u_roughness` 0.72 and `u_transmissionFactor` 0. A shader-only fix cannot recover the original values. | In `packages/assets/src/GLTFRenderResources.ts:2602`, remove the authored-value overrides in `usesUnbackedScalarTransmission`, `renderPbrBaseColorFactor`, `renderPbrRoughnessFactor` and `pbrExtensionScalarOptions`. Keep fallback selection in WP05. Verify values before drawing and a moving checkerboard behind glass afterward. |
| One triangle, eight identity-bind joints, WEIGHTS_0 [0.25,0,0,0], WEIGHTS_1 [0,0,0,0.75] | Parsed sum 1.75. Geometry attributes were position, normal, joints and weights. The last joint cannot affect this stream. | Normalize once across both sets at `packages/assets/src/GLTFLoader.ts:1132`. Extend `createGeometry` at `packages/assets/src/GLTFRenderResources.ts:1829` and WP12 palette, bounds, velocity and shadow paths. Allocate the extra streams only for affected meshes. |
| Orthographic camera, xmag 8, ymag 4, near 0.25, far 120 | Left, right, top and bottom were −4, 4, 2 and −2. Near 0 rejected. | Change `createCameraNodeForGLTFNode` and orthographic validation in `packages/assets/src/GLTFLoader.ts:5466` and 2502. [r187 uses full signed magnitudes](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js#L4109-L4115). WP13 should pin the source camera before comparing framing. |

**Keep sampler and material intent intact.** The historical software quad recorded [188,190,137] versus [255,255,0] in `updates/s05-loading-games.md`. Two independent paths need correction. The WebGL2 sampler at `packages/rendering/src/webgl2/Samplers.ts:272` applies anisotropy while `packages/rendering/src/WebGPUDevice.ts:13051` checks linear filtering. Separately, `createNormalMapSampler` replaces nearest filtering on both devices. Use one descriptor for asset, upload and shader selection. Retest the historical nearest roster and newly added models. Build a per-primitive plan of material slot, UV set, transform, color space, tangent source and sampler. Cache by all fields, including deformation and active variant. Allocate only used sets. The current tangent generator can select the secondary normal-map UV at `GLTFRenderResources.ts:1794`, so the blanket UV0 warning at line 1211 is stale. Recompute diagnostics from the selected plan.

**Expose actual completion.** In `packages/engine/src/production-runtime/actor/TypedGLBActorMaterials.ts:112`, resolve the current actor per handle use. The factory captures a possibly absent actor and the setter drops the resource promise. Add an awaitable switch reporting applied, unknown, superseded or disposed, publish the new bindings atomically and preserve the previous visible material on failure. Keep load-time selection. Extend `tests/browser/parity-loading-gltf-checks.ts:390` beyond its separate initial loads to switch one live model under motion. Line 382 restricts the deformed unlit test to WebGL2. Remove that restriction when WP10 implements the missing generated vertex path.

**Treat formats as independent contracts.** Header inspection of `tests/fixtures/gltf/ktx2-spheres.glb` found Vulkan format 37, 4×4, one mip, supercompression 0. The deployed-decoder test in `tests/browser/parity-loading-decoders.spec.ts:151` checks readiness and subject pixels. Separately, `tests/unit/parity/gltf-decoders.test.ts:521` genuinely encodes and transcodes an 8×8 Basis glTF image to RGBA within eight codes per channel. A CPU probe repacked each mip with Node Zstd, read back both KTX2 schemes with ktx-parse and independently verified decompressed bytes and lengths. `transcodeKTX2BasisTexture` produced identical RGBA8 bytes for all four 8×8 through 1×1 UASTC levels. A three-level raw VK_FORMAT_R8G8B8A8_UNORM chain failed with `Invalid KTX2 mip dimensions` under both schemes 0 and 2 at `packages/assets/src/KTX2TranscodeDriver.ts:132`. [r187 maps raw format 37](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/KTX2Loader.js#L1005) and [decompresses each raw Zstd mip](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/KTX2Loader.js#L1133-L1171). Add raw dispatch before Basis and test both chains through the installed browser decoder, checking format, sampled colors and worker cleanup.

**Correct comparator scope.** [r187 rejects legacy GLB](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js#L1945-L1949), [loads the AVIF extension image directly](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js#L1611-L1640) and [lists pointer and variant support as external](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/GLTFLoader.js#L108-L113). Keep optional fallback and richer animation in the product plan. [EXR export includes ZIP and ZIPS](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/exporters/EXRExporter.js#L1271-L1275). [KTX2 export accepts a live render target](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/exporters/KTX2Exporter.js#L154-L172). Prioritize those actual differences over elective codec packaging.

**Delivery sequence and estimates.** Allow 1–2 engineer-weeks for the three import regressions and sampler policy with WP05, WP08 and WP12, then 3–5 for the slot plan, live variants and extension hooks with WP10. In parallel allow 2–3 for shared request resolution and deployment with WP04. Resolve once before caching, feed the same resolved identity to the worker and aggregate bytes separately from logical completion. Budget 3–5 for semantic export with WP11 and WP17. Add `app.exportScene({time, signal})` through an opt-in module. Snapshot original resources and live overrides before draw-list flattening. Reuse images by digest, keep transforms and animation channels, stream instance expansion within a byte budget and return structured loss warnings. Require no extra exporter or codec bytes in the minimal entry and no new steady-frame allocations when export is idle.

**Verification boundary.** Eleven selected Vitest files passed 247 tests on the audited source. They cover public loader, decoder, native exporter, render-item export, glTF instance export, required texture transform, pointer and variant, geometry attribute, shader graph persistence, cube URL and loader utility contracts. These CPU results coexist with the three failures above. Hardware comparison still requires the matched automotive, glass and character runs on each backend.

#### WP07 — From decoded assets to visible materials (542–607)

**Fix a load failure before tuning shaders.** At `d36f6811b`, the Node decoder registry decoded a real Meshopt v1 triangle (37 bytes, header 0xa1) with populated fallback data, in both GLB and JSON glTF. Remove only the URI of the required extension’s 36-byte placeholder and both fail with `glTF buffer 1 is missing a uri and no GLB BIN chunk is available`. The v0 EXT control (61 bytes, 0xa0) passed both populated cases and the GLB placeholder case. Its JSON placeholder failed. That is **five successes in eight CPU cases**. `packages/assets/src/GLTFLoader.ts:4162` special-cases EXT plus BIN before `prepareBufferViews` can handle both names. [Khronos permits URI-less fallbacks](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Khronos/KHR_meshopt_compression#fallback-buffers).

P0, 2–4 engineering days. In `loadBuffer` prevalidate the graph of view references and required extension ownership, skip unavailable fallback storage only when all consumers resolve through compressed views, then validate decoded sizes. Reject mixed, contradictory or out-of-bounds references. Add the eight cases to `tests/assets/gltf-compression-decoders.test.ts`. Encode the three float32 positions (−1,−1,0), (1,−1,0), (0,1,0) using a 12-byte stride, ATTRIBUTES and NONE. Keep buffer 0 as the compressed stream, view 0 targeting buffer 1 with and without fallback URI. Assert actual decoder invocation and exact positions. Add genuine COLOR and index streams. Track peak bytes so the placeholder path never allocates an unused full-size buffer.

**Make discovery agree with loading.** The CPU probe called `createAssetImportPreflightReport` on every extension in `BUILTIN_MODEL_FORMATS` and compared it with `createBuiltinFormatRegistry().select({url}).id`. All **27** non-glTF suffixes selected a parser but reported no adapter. Seventeen were blocked, five required conversion and five were labeled supported. GLB and glTF agreed. A second probe supplied the AMF, 3DS and KMZ samples from `tests/assets/native-legacy-scene-formats.test.ts` and a two-atom PDB with one bond through the shared default URL loader. They emitted 1, 1, 1 and 2 renderables respectively and all disposed. KMZ retained its image with a UV binding approximation. These are CPU submissions only.

P0, 2–3 days. In `packages/assets/src/AssetImportPreflight.ts:98`, use the active resolver from `loadRenderableAsset.ts:61` and the data-only table in `BuiltinModelFormats.ts:31`. Return parser ID, selected adapter, decoder requirements, projected losses and suggested action. Add a bounded optional header check. Update `tests/unit/assets/asset-import-preflight.test.ts:125` so its old DCC conversion expectation cannot hide support. Require 29/29 routing matches under application defaults and repeat with an explicitly glTF-only registry. Inspecting suffixes must load zero parser chunks.

**Restore attributes before grading the look.** `createScientificGLTF` in `packages/assets/src/loaders/ScientificFormatLoaders.ts:932–945` emits position streams and a shared gray material. Loading three XYZRGB rows for red, green and blue returned nine extra values, an empty mesh color array and a [0.8, 0.8, 0.8, 1] factor. This also explains why richer point, bond, cell and toolpath semantics disappear after correct parsing. P1, 1–2 weeks after WP11 attribute layout. Replace position-only projection with typed streams for linear color, normals, intensity, labels and cell or segment groups. Require explicit interpretation of ambiguous channels, retain original source arrays and calculate peak projection memory including temporary base64 and JSON copies. Compare emitted streams and unlit swatches before enabling lighting and post. Use [r187 PCD fields](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/PCDLoader.js#L16-L21) and [XYZRGB](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/loaders/XYZLoader.js#L13-L14) as references.

**Separate image decoding from display.** P1, 2–4 weeks with WP05, WP08 and WP09. Carry orientation, color transfer, channel roles, mip and face layouts into texture upload. Check a skinned product with transformed base, ORM and thickness maps on distinct sets, a six-face HDR environment and a grading ramp. Capture raw decoded values, uploaded samples, lit linear output, then the graded frame. The real Basis unit at `tests/unit/parity/gltf-decoders.test.ts:521` exercises a transcode. The earlier sphere test uses vkFormat 37 and cannot certify packaged browser workers. Require real ETC1S and UASTC on both device paths. For LUTs, reuse the existing .cube backends. For outline fonts, reuse `parseTypeface` and `createAuraTextGeometry`, fix stale CLI migration text and add binary outline input separately. Budget large binary stage readers and optional codecs in independent lazy chunks. Keep the [r187 add-on loader inventory](https://github.com/mrdoob/three.js/tree/r187/examples/jsm/loaders) as the comparison limit, including USDC and beam lattices. Neither missing constellation handling nor a second TIFF page alone establishes an r187 deficit.

**Verification boundary.** The focused Vitest run passed 603/603 tests in 27 files using one worker, including the older preflight expectation. The additional source probes above tested conditions those green checks missed. Neither the probes nor these suites measure hardware pixels, browser decoder packaging, memory pressure or comparative frame cost.

### WP08 — Textures, render targets and environment processing

Own all 25 recorded texture rows and the related renderer-target rows. The [texture/render-target document](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-textures-render-targets.md) already describes expanded format and update support. Verify the implementation rather than rebuilding from the stale three-format audit.

Test advertised color/depth/stencil, integer and packed formats against actual backend capabilities. Cover filtering, blending, multisampling, attachment compatibility, readback precision, mips, layers and cube faces. Reject unsupported combinations with named errors.

Complete compressed arrays/cubes, cube depth, external and video-frame sources, framebuffer copies, shared-source ownership, texture mapping modes, color-space metadata and comparison sampling. Preserve HDR values above one and correct source/decode color behavior.

Finish efficient subregion updates. The current documentation reports that WebGPU can upload a whole mip for a small edit. Verify and implement the intended region upload. Pixel correctness and transferred-byte accounting are both required.

Verify standalone renderer draws into the new target types and PMREM scene capture on WebGPU, including the recorded low-level black-PBR case. Make environment filtering usable without avoidable main-thread stalls. CPU PMREM already exists. Select worker/GPU execution where needed for comparable cost and preserve ownership/caching.

**Acceptance:** exact integer/channel checks, HDR and color-space round trips, face/layer/mip tests, actual bytes uploaded for partial updates, shared texture disposal, resize/rebind and device-loss recreation. Test cube captures as inputs to reflective materials. Capability boundaries must match the platform. Claiming a format in an enum does not prove it can be rendered, filtered or read.

#### WP08 — Textures, copies and environment lighting (442–475)

**First fix the public defaults.** Direct TypeScript probes at this revision exposed four discrepancies before any GPU work. In `packages/engine/src/agent-api/nodes/texture.ts:983`, a 1×1×2 `rgba8-srgb` array explicitly requesting sRGB reported linear. A six-face Float32 cube reported sRGB, which conflicts with WebGL2 upload validation in `packages/rendering/src/webgl2/TextureUpload.ts:907`. A one-texel `r32ui` texture defaulted to linear mip filtering in 2D and linear filtering in 3D. After changing the input byte of an expanded R8 texture from 22 to 55 and setting `needsUpdate`, the backing byte still read 22. Use one descriptor validator across factories, uploads and material binding. Default integer fetches to nearest and float radiance to linear color. Define which inputs stay live and provide an explicit replacement path for converted copies. Verify midgray 128 decodes once to 0.21586 ± 0.001 on color maps and stays 0.50196 ± 0.001 on scalar maps.

**Make transfer cost observable.** `mergeTextureUpdate` in `packages/rendering/src/Texture.ts:763` copies the full backing store. WebGL2 at `TextureUpload.ts:1148` can exploit a consecutive revision while `packages/rendering/src/WebGPUDevice.ts:11835` traverses whole subresources. Journal dirty rectangles per mip, layer and consumer generation. A 16×16 R8 edit on 64×64 should submit 256 payload bytes, preserve every surrounding byte and avoid a 4,096-byte CPU clone. Record alignment padding separately. Test skipped revisions and device loss against the full reference image. Keep borrowed same-device textures distinct from decoded video frames, as in [r187 ExternalTexture](https://github.com/mrdoob/three.js/blob/r187/src/textures/ExternalTexture.js).

**Exercise the renderer through materials.** Extend `copyRenderTargetColorRegion` at `WebGPUDevice.ts:4332` and the copy path at `packages/rendering/src/WebGL2Device.ts:3682` with explicit source and destination subresources, bounds checks and resolve policy. Pair the direct-device checks in `tests/browser/parity-render-target-formats-cases.ts:95` with standalone draws of adjacent unlit and reflective swatches. Read back each face, mip and layer before and after resize, rebind and restoration. Reject unsupported depth copies and comparison sampling before submission. Isolate the historical black-PBR report by comparing captured radiance, filtered cube and final swatch independently on each backend.

**Connect HDR loading to PMREM.** A 2×1 RGBA16F input backed by eight Uint16 elements failed the Float32 requirement in `packages/rendering/src/environment/PmremGenerator.ts:366`. Decode half floats without clipping. Scene capture at line 418 performs six sequential readbacks before CPU filtering in `packages/rendering/src/environment/probeBuild.ts:141`. Add `fromEquirectangularAsync` with worker or GPU filtering, cache by source revision and filter settings, and invalidate on disposal. Extend `tests/browser/parity-pmrem-environment-cases.ts:109` to both backends. Aim for +X radiance [3, 1.5, 0.75] within 0.002 at mip zero, decreasing highlight variance with roughness, no repeat filtering for identical inputs and no filtering task above 50 ms on the main thread.

**Estimate and evidence.** Allow 1–2 engineer-weeks for descriptors and source ownership with WP07, 2–3 for uploads and target copies after backend capability checks, and 2–3 for asynchronous filtering and integrated scene coverage. Two serial Vitest runs passed 263 tests across 21 suites covering formats, ownership, loading, residency, uploads and PMREM. These are CPU and mock checks. GPU pixels, transfer counters and timing targets remain unverified.

### WP09 — Post-processing, shared buffers and composability

Own all 37 recorded unresolved rows. Build on the chain and custom-pass work in [post-processing documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-postprocessing.md).

Expose scene-generated normal, depth, velocity, reactive and material/roughness/ID buffers where required. User-defined multiple outputs from a fullscreen post pass do not by themselves provide multiple outputs from scene materials. Integrate animated, instanced and morphed geometry on both backends.

Make builtin AO, reflections, DoF, TAA and motion blur composable with arbitrary scene/camera passes, public targets, persistent history, geometry stencil masks and supported worker rendering. Complete matrix/array uniforms, custom vertex stages and explicit GLSL/WGSL contracts. Validate custom shaders before submission and isolate failures.

Finish the audited SSAO/GTAO/SAO/SSGI paths, SSR with correct material/Fresnel/roughness inputs, denoisers, DoF, SMAA, SSAA, temporal upscaling, outlines including animated geometry, OIT and selective effects. Include stereo/anaglyph/parallax, texture/cube passes, scene transitions, LUT/tone-map integration and all remaining stylized-effect options.

Temporal state must reset correctly on camera cuts, resize, target changes and device loss. Dynamic insertion/removal of passes must not leak render targets or retain invalid history.

**Acceptance:** pass-order tests, mask isolation, actual buffer inspection, material-dependent reflection tests, moving actors and camera sequences, correct history invalidation and resource cleanup. Temporal features require frame sequences or videos, not a still screenshot. Preserve working LUT and tone-map APIs already present at the starting commit.

#### WP09 — Post-processing, temporal reconstruction and reflections (651–715)

**Progress:** The chain preserves authored tone-map anchors and rejects conflicting anchors. The graph planner no longer marks implemented SSR, TAA, DoF and motion blur stages as phase-deferred; this is a logical plan, not evidence that a particular frame drew them. Ultra GTAO now uses full-resolution trace and denoise targets on WebGL2 and WebGPU, and the chain rejects known same-frame buffer cycles before registration. The public WebGPU TAA route and unified capability plan remain open.

**P0 · Make the requested frame reproducible (1–2 engineer-weeks).** Three TypeScript probes reproduced disagreements without rendering a frame. At 640×360 with post v2 and Ultra, `effects.antiAlias({mode:"taa"})` compiles to TAA, then `webgpuDepthStagesMissing` reports TAA even with native SSR advertised (`packages/engine/src/agent-api/compiler/postprocess.ts:504`). The lower-level resolve at `packages/rendering/src/WebGPUDevice.ts:7922` does not establish that a public app can reach it. The default `planPostGraph` lists SSR, TAA, depth of field and motion blur in both stages and skipped because of its phase cutoff (`packages/rendering/src/post/PostGraph.ts:600`). Finally, wrapping a `pass.toneMap` in a default chain changes its insertion point from before to after tone mapping (`packages/engine/src/agent-api/post/postChain.ts:306`). Preserve authored anchors, reject conflicting ones and compile one capability plan for selection, allocation and execution. Expose requested, resolved and actually drawn stages, attachments and fallback causes per view. Verify exactly one transfer on a linear HDR ramp. Check actual dimensions against Ultra GTAO, which requests full size in `packages/rendering/src/post/PostQualityTiers.ts:97` while GL allocates half size at `packages/rendering/src/post/v2Stages.ts:1555`.

**P1 · Supply the missing scene data (4–6 engineer-weeks shared with renderer, materials and animation).** A ripple in a normal map should move a reflected highlight even when depth stays flat. A running actor should blur with a stationary camera. GL custom passes reconstruct normals from depth (`v2Stages.ts:1524`), WebGPU custom passes cannot bind normals, velocity or reactive masks (`WebGPUDevice.ts:8082`), and WebGPU motion blur uses camera reprojection (`packages/rendering/src/webgpu/WebGPUDepthEffects.ts:520`). Connect `ObjectMotionPass` at `packages/rendering/src/renderer/ObjectMotionPass.ts:390` and `TemporalHistory` at `packages/rendering/src/TemporalHistory.ts:1520` to typed `pass.scene` outputs and `pass.reproject` in `packages/rendering/src/contracts/post.ts`. Declare unjittered UV velocity, per-view previous depth, object identity, history validity and exposure. Invalidate on cuts, scale or projection changes, target reuse and device loss. A candidate layout uses RGBA16F for octahedral shading normal, roughness and metalness, RGBA8 for RGB F0 and scalar F90, RG16F motion, R8 reactive mask and R32UI ID. That adds 21 bytes/pixel or 41.5 MiB at 1080p before HDR, depth, histories and MSAA. Allocate only requested channels, reuse nonoverlapping intermediates and count auxiliary draws when attachments exceed active device limits. An effects-off frame must allocate zero additional targets.

**P1 · Restore material response and indirect light (4–8 further engineer-weeks).** The GLSL and WGSL traces in `packages/rendering/src/post/shaders/ssr.glsl.ts:165` and `packages/rendering/src/post/shaders/ssr.wgsl.ts:121` apply a common roughness and fixed normal-incidence term. GL can read TAA history, while WGSL reads current HDR. Implement material-specific rays, thickness and hit confidence, roughness-filtered hits, rejected-history replacement and probe fallback. Add optional stochastic GGX sampling with [r187 SSR](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/tsl/display/SSRNode.js) and [environment importance sampling](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/tsl/display/ImportanceSampledEnvironment.js) as behavioral references. Cache distributions by environment revision. Reuse depth, radiance and denoising for diffuse screen-space bounce. Keep a transformed planar mirror available when reflected objects leave the viewport. Compare mirror geometry, rough metals, glass and a red wall independently so bloom cannot mask missing reflections or diffuse transfer.

**P2 · Complete the authoring surface (4–7 further engineer-weeks, provisional).** Extend `effects.chain` with typed scene, mask, branch, history and composite operations. Serialize resource references for workers and reject same-frame cycles before submission. Use those operations for live transitions, selection outlines and independent color and opacity blending. Prioritize missing estimators, supersampling and guide-aware filters ahead of the stylistic controls in rows 701–710. Preserve the simple preset route. Record shader variants, passes, bandwidth and transient memory for each preset.

**Acceptance remains open.** Run 120 deterministic frames per backend with a fixed-camera moving skinned actor, a camera pan across alternating metal and dielectric swatches, a disocclusion, a hard cut and a resize. Capture intermediate buffers, final output, active backend, draw counts, peak bytes and p50/p95 GPU time. Require motion error ≤0.5 px, shading normals within 2°, reflection energy within 5% of a converged reference, zero history reuse after reset and a 10±1 px blur footprint at 20 px/frame and half shutter. Repeat with each effect isolated and combined. Thirteen selected unit suites produced 235 passing tests with two Naga-dependent cases skipped (`tests/unit/rendering/native-post-shaders.test.ts:320` and `:336`). Those results and the SwiftShader suite at `tests/browser/parity-post-webgpu.spec.ts:13` leave real-device image and timing comparisons unverified.

### WP10 — Node materials, shader tooling, WebGPU and compute

Own all node/shader/compute renderer rows and the linked material rows. The [TSL and WebGPU documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-tsl-webgpu.md) reports 181 supported names but also describes differences between lit and unlit paths. Count complete semantics and working compositions, not exported names.

Complete the frozen node families: statements/control flow, functions/overloads/structures, context/property/cache/bypass semantics, integer/unsigned/Boolean vectors, matrices and matrix uniforms, derivatives, tangents, normal mapping, noise/hash/bitwise operations, and required constructor/operator behavior.

Provide instance, skin, morph, camera, viewport, depth, material, environment and all required UV accessors. Finish cube/3D/array textures. Explicit LOD, bias, gradients and loads. Dimensions. Triplanar/PMREM sampling. And lighting/shadow/material-slot integration.

Complete compute/storage resources, workgroups, barriers, atomics, dispatch/readback and indirect execution wherever the reference and supported backend provide them. Include graph serialization/loaders, MaterialX families, display/post nodes, line/point/sprite/volume node materials, GPU utility/sort families, shader libraries and the audited parser/transpiler/encoder utilities.

Use one coherent typed graph representation. Plain JavaScript must receive the same runtime validation as TypeScript users: a field rejected by types must not be silently ignored at runtime. Native extension APIs must preserve the extensibility represented by upstream node-class rows.

Resolve the WebGPU mip-zero workaround for texture sampling inside divergent control flow. Use legal gradient/LOD semantics that preserve the intended result. Do not disable validation or force unrelated filtering globally. Backend-specific raw GLSL/WGSL code requires a clear backend contract.

**Acceptance:** every child node requirement compiles and renders or dispatches through public installed APIs. Compare numeric and image results across applicable backends, lit/unlit paths, textures, animation and instancing. Include serialization round trips, malformed graphs, shader diagnostics and cache invalidation. Compiler-only tests cannot close rendering rows.

### WP11 — Geometry, scene graph, instancing and picking

Own all 87 recorded unresolved geometry rows, coordinating runtime identity with WP02. The full appendix and [geometry/addon/helper documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-geometry-addons-helpers.md) define the long tail.

Complete primitive arcs/ranges/caps and dimension conventions. Shape/path/topology and UV utilities. Half-float, interleaved and normalized integer attributes. Externally owned buffers. And capability-aware attribute limits that reserve shader locations correctly. Connect custom per-instance attributes to public builders and actual shader inputs on both backends.

Finish batch sorting/custom sort, per-object culling, stable member identity, geometry replacement/deletion, supported instance morph/LOD behavior and correct edited bounds. Preserve groups, draw ranges, attributes, morph metadata and material assignments through serialization.

Complete raycasting for indexed/nonindexed meshes, animated and instanced content, batches, lines, points and sprites, including object/instance/index identity, near/far, layers and recursion. Verify upstream semantics before declaring a gap. The r187 [Sprite implementation](https://github.com/mrdoob/three.js/blob/r187/src/objects/Sprite.js) intersects the quad without texture alpha testing. The [Points implementation](https://github.com/mrdoob/three.js/blob/r187/src/objects/Points.js) uses the raycaster threshold rather than rendered point size. Correct the audit if it demands behavior absent from the comparator.

Finish fat lines/wireframes, line conversions, scene event dispatch and supported background/environment/fog/serialization behavior. Document how callbacks or other nonserializable state are handled. Never silently drop supported state.

Retain curves, noise, color conversion/LUTs, parametric surfaces, box lines, NURBS, octrees, planar reflectors/refractors, water/flow maps, typeface extrusion, volume slicing, Gaussian splats, MD2/morph helpers, roller-coaster/city generators, GPU computation/deformation, meshlet utilities, scene/LDraw/sort utilities, UV/shadow debugging, selection overlays, HTML meshes/interaction, timers, uniforms/groups and 3D Tiles plugin requirements.

**Acceptance:** attribute edits change the intended rendered vertices/instances. Culling/picking remain correct after edits. Transparency order is stable. Ownership/disposal is explicit. Public geometry utilities match reference semantics. Preserve legitimate native APIs and provide migration mappings where signatures differ.

#### WP11 · Water, generated environments and editable geometry

**P0 · Water frame resources · L · WP02, WP08–09.** Trace `worldWater` in `packages/engine/src/agent-api/world/water.ts:109` to `packages/engine/src/production-runtime/world/WaterRuntime.ts:312–374`. Planar draws currently replay terrain only, all planes share a reflection key and a single refracting surface can activate scene sampling on every water body. In `packages/rendering/src/world/water/SceneCopyFallback.ts:136–154` a shared pair suppresses the copy, yet water reads private keys. The fallback requests GLSL-only programs with the marker `prd10.sceneCopy`. Direct submission to `createNativeShaderSources` in `packages/rendering/src/WebGPUDevice.ts:13265` reaches `WGSL_PROGRAM_MISSING`. Exercise that path on hardware before quantifying impact.

Use one typed scene color and depth pair per view with explicit depth encoding, viewport and origin. Provide a native WGSL copy when sharing is impossible. Resolve refraction per surface, redraw eligible tagged layers with clipping and key reflection captures by app, view, plane and layer mask. Expose requested mode, active mode and fallback reason. Budget 23.7 MiB per 1080p single-sample RGBA16F color plus packed RGBA8 depth pair before planar targets. Pool by size and release on resize, disposal and context loss.

**P1 · Water appearance · L · WP06, WP10.** Compare [Water](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Water.js), [Water2](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Water2.js) and [Water2Mesh](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/objects/Water2Mesh.js). In `WaterRuntime.ts:405–425` the runtime binds flow, fixed sunlight and a fixed horizon. Analytic normals in `packages/rendering/src/world/water/shaders/water.ts:49` and `packages/rendering/src/world/water/WaterMaterial.ts:212` ignore the supplied flow. The GLSL and WGSL branches at lines 82 and 284 distinguish planar reflection only, so selecting SSR yields no distinct screen trace. They also differ in highlight shape, reflection weighting and surface caustics. Both underwater paths at lines 306 and 361 divide by water height, which can be zero in Tidebound (`apps/showcase-tidebound/src/game/art.ts:2017`).

Keep the existing wave controls. Add a linear RG flow map, two phase-offset normal inputs, scene sun and environment, explicit SSR sampling and common caustics, distortion and opacity controls in a shared material graph. Derive immersion from bounded wave-relative depth using the same query as the public handle. Use a finite optical path independent of world elevation. Capture two pools including one at zero height, a moving tagged buoy, opposing currents and a submerged checkerboard on both backends. Vary each option separately. Require finite output through a wave crossing, unchanged pixels in the disabled pool when refraction toggles elsewhere, reflection of the buoy only in eligible layers and the temporal and luminance tolerances in R187-297–299. Preserve Tidebound's motion check in `tests/browser/tidebound.spec.ts:139` as a smoke test.

**P1 · Seeded environments · L.** Compare [terrain](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/generators/TerrainGenerator.js) and [forest](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/generators/ForestGenerator.js). In `packages/addons/src/generators/EnvironmentGenerators.ts:332–439`, bilinear heights feed placement, each tree emits full geometry and branches use fixed levels. Share a versioned height, slope and erosion grid with placement masks. Cache recursive trunk and canopy prototypes and emit stable instance IDs for trees and street assets. Cap prototype count and per-tile instance bytes. Across near and far views of a seeded hillside district require stable placement hashes, no trees on excluded slopes or road cells and draw counts bounded by visible prototype, material and pass combinations per tile. Track memory as density doubles.

**P1 · Geometry preservation · M.** Retain the curve, surface, Perlin, line and color helpers exported by `packages/engine/src/agent-api/procedural/index.ts:19` and the outline route in `packages/engine/src/public/geometry-tools.ts:67`. Validate normalized integer attributes, sparse edits and morph groups through both device paths. Instrument actual upload ranges and verify two distant vec3 edits transfer 24 payload bytes after warmup. Read back the changed silhouette and stencil holes of a beveled B. Seven focused unit suites passed 112 tests covering procedural presets, typeface text, geometry attributes, native objects and generators, animation clips, water programs and render-target restoration. The water tests use device doubles. GPU compilation and pixel equivalence remain unverified by those suites.

#### WP11 · Mesh editing, curves and primitive compilation

**P0 · Moving geometry · M.** Validate geometry at the point all channels are present. In a CPU source probe, `Geometry.triangle()` with +Z base normals, one vertex displaced +10 on X and a +X normal delta still reported maximum X 0.5 and radius 0.7071. After a Z quarter-turn the position delta moved to Y but the normal delta stayed on X. This can misplace a highlight or clip an expression if consumers rely on those local bounds. [Reference bounding volumes include position morphs](https://github.com/mrdoob/three.js/blob/r187/src/core/BufferGeometry.js#L643-L817). Check the separate skinned bounds path before attributing any observed cull to this issue.

Update `packages/rendering/src/geometry/GeometryOps.ts` in applyGeometryMatrix4 and computeGeometryBoundingSphere and `packages/rendering/src/Geometry.ts` in refreshBounds. Share the inverse-transpose and base normal length correction in `packages/engine/src/agent-api/RootGeometry.ts:754`, which currently rejects tangent deltas without an authored base. Convert absolute morph channels once. Cache conservative envelopes per geometry revision, and combine with WP12 pose bounds. WP02 should publish the same revision to culling, picking, velocity, color and shadow draws. Require no disappearances or hit discontinuities in an animated face crossing the frustum on each backend. Track CPU cost per changed mesh and require no morph scans on static frames.

**P0 · Parameter loss · S.** The public `AuraPrimitiveParams.path` explicitly covers extrusion. With a 2×1 rectangle, no bevel, eight steps and a path from the origin to Z=4, the factory produced Z extent 1 via `path` and 4 via `extrudePath`. Canonicalize once in `packages/engine/src/agent-api/nodes/primitives.ts`, enforce exclusive aliases, and pass the resolved value through `compiler/geometry.ts:461` to `packages/rendering/src/geometry/Primitives.ts:397`. Add the lower-level `curveSegments` option to both type surfaces. Preserve the explicit linear-mode rejection. Under identical lighting and material, require equal geometry hashes, UVs and cap/wall IDs for both aliases on a curved product handle.

**P1 · Authoring geometry · M.** Derive parameter validation and cache keys from one schema for the 16 kinds. Arc starts affect both silhouette and UV origin. Carry [sphere limits](https://github.com/mrdoob/three.js/blob/r187/src/geometries/SphereGeometry.js#L31), [tube and ring ranges](https://github.com/mrdoob/three.js/blob/r187/src/geometries/TorusGeometry.js#L31), cap slots and body subdivisions through ordinary, instanced and batched paths. Keep existing unit sizes when omitted. Add grouped surfaces as an opt-in to avoid extra draws in single-material scenes. Preserve the 128-entry, 32 MiB CPU template bounds, and keep opaque path data out of the shared cache.

**P1 · Logos and lettering · M.** A Shape clone returned a Path without holes. Override the inherited clone in `packages/math/src/curves/Shape.ts` and preserve ArcCurve identity. Extend `ShapePath.toShapes` with a fill-rule option matching [r187 nesting](https://github.com/mrdoob/three.js/blob/r187/src/extras/core/ShapePath.js#L217-L311). Keep winding-based legacy calls deterministic. Test concentric same-direction paths, concave outlines and an island inside a hole. Check projected glyph masks, mesh areas and cap/wall incidence before and after cloning. Arbitrary self-intersections and SVG string parsing are distinct import concerns.

**P1 · Scaled instance rendering · L.** Have WP10 resolve a collision-free vertex layout from shader inputs and adapter limits. Add typed `instanceAttributes` to `packages/engine/src/agent-api/nodes/instances.ts` and `instancedMesh.ts`. Retain GL divisors and use indexed fetch or bounded expansion for WebGPU divisors above one. Charge expansion to actual upload and resident bytes. In `packages/rendering/src/geometry/GeometryAttribute.ts:458` resolve the stream before comparing stride. A retained position view reported false then true on two consecutive interleaving reads after adding a color attribute. Require first-read correctness and verify named attributes modify only the intended leaves in an instanced forest, including shadow coverage, stable selection and single-record upload cost.

**Evidence boundary.** The scoped 17-file geometry, clock and curve Vitest run passed 273 tests. Existing coverage includes `tests/unit/geometry/geometry-attribute-api.test.ts:464` for position deltas and `tests/unit/parity/geometry-counts.test.ts:133` for the grouped cylinder helper. Extend these tests to the normal delta and the scene factory, which emitted no groups for box or cylinder. Source probes and numerical tests establish CPU behavior only.

#### WP11 · Geometry utilities, picking and editable scenes

**P0 · Camera and seams · M.** CPU probes at this checkout exposed two visible risks. With a camera at (0, 1, 4) facing a square spanning (−1, 0, 0) to (1, 2, 0), `frameCorners(..., true)` in `packages/scene/src/CameraUtils.ts:89` changed near from 0.1 to 4 and left vertical FOV at 1.0472 radians. A foreground prop can disappear. The [reference helper](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/utils/CameraUtils.js) estimates FOV while preserving near. Keep legacy calls and add explicit projection options. Verify projected corners and a foreground depth marker in an off-axis portal. In `packages/engine/src/agent-api/geometry/GeometryUtilities.ts:757`, a right-angle fold at crease threshold 2 radians produced a shared (0, 0.7071, 0.7071) normal only with shared indices. Duplicated corners stayed +Z and +Y. Add position-based adjacency before tangent generation, retain UV splits and isolate intentionally disconnected shells. Compare a moving grazing highlight across both encodings.

**P0 · Stroke selection · L.** `segmentsForData` in `packages/engine/src/agent-api/compiler/lines.ts:386` applies indices. `intersectLineNode` in `packages/engine/src/agent-api/SceneQueryGraphPrimitives.ts:114` walks consecutive positions. A CPU ray down −Z at y = 0.25 missed a horizontal line at both 0.2 and 2 world-unit widths with tolerance 0.01. Use one segment iterator for compilation, live edits, bounds and queries. Apply [width-aware selection](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/lines/LineSegments2.js) to expanded strokes. Preserve [point thresholds](https://github.com/mrdoob/three.js/blob/r187/src/objects/Points.js) and [sprite quad UVs](https://github.com/mrdoob/three.js/blob/r187/src/objects/Sprite.js). The rotated sprite probe returned (0.25, 0.25) at that pivot. A two-triangle CPU wireframe already produced five edges. Reuse those pairs for wide wires. Render an edited indexed route, disconnected segments and a wire overlay on both backends at DPR 1 and 2. Require matching hit IDs, no phantom bridges and width error at most one pixel.

**P1 · Instance identity and deformation · L.** Coordinate WP02 object IDs with WP12 joint and morph evaluation. A CPU Mesh accepted a named blink weight of 0.75. Exercise rendered deformation, bounds and hits together after an edit. In `packages/engine/src/agent-api/nodes/batchedState.ts:321`, deletion leaves holes behind a dense Geometry array type. Use geometryAt now and expose optional slots at the next major. Carry one member permutation through sorting, culling, worker snapshots, morph streams and hit IDs. Measure CPU time, uploads and retained GPU bytes for 1000 members through delete, replace, compact and reload. Reject any stale selection or surviving allocation after disposal.

**P2 · Tools and scale · M per utility family, L for GPU flow and meshlet LOD.** Start with public geometry converters and diagnostics. The [curve utilities](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/utils/GeometryUtils.js) have native counterparts, including 64 distinct order-two Hilbert cells in the CPU probe. Compare ordered coordinates after axis conversion before promising identical traversal. Route compressed extraction to WP08 once. Budget curve frame textures, hierarchy storage and extra shadow passes separately. Compare GPU deformation with sampled CPU vertices and clustered draws with unculled PBR frames on a moving camera path. These CPU observations establish no GPU image or timing result.

### WP12 — Animation, skinning, morphing, retargeting and IK

Own the five unresolved animation rows and regress the 18 originally equivalent rows. Use [animation/control documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-animation-controls.md) and the detailed matrix requirements.

Complete attached/detached skin binding, bind matrices/inverses, normalization, pose and world-space behavior. Provide full skeleton/bone scene integration or an equivalent adapter, with actual GPU bone-texture upload and lifecycle.

Finish position, normal, tangent and supported color morphs, relative/absolute conversion, and the correct uniform/texture/CPU execution paths. Complete retargeting options involving world transforms, loaded hierarchy cloning, target naming and independent skeletons. Finish CCD IK agreement through the actor path and a real rendered helper.

Keep mixer/action behavior, interpolation, clip blending and lifecycle intact. Verify combined animation, skinning, morphing, material overrides and instancing where supported.

**Acceptance:** loaded glTF actors, multiple roots, scaled/transformed parents, nonidentity bind poses, two independently animated clones, numeric bone/weight comparisons and visible deformation. WebGPU morph-normal/tangent tests must inspect shading rather than silhouette alone. Disposal must release animation bindings and owned GPU resources.

#### Animation, camera and interaction findings (608–650)

**Fix generated deformation and reflection capture first.** Both can break the final image even when animation and camera math pass. Source probes and 386 passing tests across 26 targeted Vitest files provide CPU evidence only. No new browser or GPU result is claimed here.

- **WP12, small shader repair followed by large rendering work.** The generated lit morph variants for four-weight skinning with normals, tangent-only morphs and eight-weight skinning with normals and tangents all emitted the [WGSL reserved identifiers](https://www.w3.org/TR/WGSL/#reserved-words) `attribute` and `target` in `packages/rendering/src/webgpu/GeneratedPbrProgram.ts:1139` and `:1165`. The assertion at `tests/unit/rendering/native-generated-pbr.test.ts:130` preserves the spelling. Replace that assertion with compilation diagnostics. The influence fixture at `tests/browser/parity-morph-influences-checks.ts:81` uses MorphUnlitMaterial. Add a lit, skinned face with moving highlight, normal map and shadow receiver. Compare silhouette and shadow edges within one pixel of CPU reference across 120 frames. Record active deformation path, joint uploads, fallback count and frame times. Require the requested GPU path for GPU credit. Add color deltas and shared palette lifetime after shader validation.
- **WP13, large renderer and material dependency.** The public surface compiler at `packages/engine/src/agent-api/compiler/paritySurfaces.ts:337` reaches synchronous capture in `packages/rendering/src/ReflectionProbe.ts:119`. WebGPU rejects synchronous readback at `packages/rendering/src/WebGPUDevice.ts:4705`. The compiler catches the failure and the async browser fixture uses internal imports. Make a native cube render target and roughness filter prerequisites for a public capture promise. Keep the previous cube live until all six faces and filtered levels succeed, restore renderer state in a finally block and report failures to the caller. Test a spinning emissive marker reflected by chrome and rough spheres on both backends. Instrument face versions, filtering time, peak texture bytes and zero host readbacks. Exercise loss on face four and require no mixed generation or leaked target.

**Repair observable CPU differences in parallel.** Small isolated fixes include preserving custom interpolation on optimization, typed conversion and [subclip origin](https://github.com/mrdoob/three.js/blob/r187/src/animation/AnimationUtils.js). Medium changes include keying action identity and eviction by blend mode and exposing standalone accumulation. [Three r187 exports PropertyMixer](https://github.com/mrdoob/three.js/blob/r187/src/Three.Core.js), so internal blend kernels leave a public capability gap. Recheck through an installed engine consumer. For rigs, unify actor constraints and standalone CCD against one skeleton pose and shared bind rules before comparing cloned characters under different parent scales.

**Projection and control acceptance.** Reproduce the off-center [orthographic](https://github.com/mrdoob/three.js/blob/r187/src/cameras/OrthographicCamera.js) and zoom-dependent [perspective](https://github.com/mrdoob/three.js/blob/r187/src/cameras/PerspectiveCamera.js) failures in 637–638 before tuning image comparisons. Preserve the existing portal near-plane option separately from [FOV estimation](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/utils/CameraUtils.js). This is small math work with broad screenshot impact. Then replay a medium-sized editor fixture with four simultaneous views, a skinned selection, nested transforms and a spatial DOM panel. Use identical materials across views and backends. The fixture at `tests/browser/parity-array-camera-checks.ts:52` describes a material workaround, so verify the original failure independently. Require one event lifecycle per gesture, stable pointer ownership and correct occlusion. Full HTML texture interaction is a separate large task dependent on browser support, UV picking and texture lifetime. Report overlay-only runs separately.

### WP13 — Cameras, controls and input

Own all 12 recorded unresolved camera/control rows. Reproduce the matrix's ArrayCamera observation: the last WebGL2 viewport can disappear after the first frame for the recorded material path. Resolve the actual cause and verify ordinary unlit and animated materials on both backends. Exercise at least three consecutive frames with independent viewport edits.

Complete CubeCamera capture, HDR targets, mip generation and efficient GPU copy/attachment paths where supported. A six-face CPU readback/reupload is insufficient proof of a production capture path. Test the result on reflective scene materials.

Finish real TransformControls gizmos with translation, rotation, scale, local/world space, snapping, pointer capture and cancellation. Rendering test boxes around reported segments does not prove the library draws its controls.

Complete Arcball focus/options/events, true trackball/fly rotation, DragControls rotate/group/recursive options, FirstPerson input semantics, pointer-lock target rebinding on reconnect, Orbit camera-up changes, touchscreen Map/Orbit behavior and HTML-in-3D interactions. Preserve intentional native defaults with a documented mapping.

**Acceptance:** perspective/orthographic/view-offset/zoom/near/far cases. Mouse, wheel, keyboard and touch. Headed pointer lock/unlock. Canceled drags. Reconnect/disconnect. Listener cleanup. Multiview rendering and reflective cube-capture use. Controls must remain correct after runtime scene edits and device/layout changes.

### WP14 — Math, helpers and geometry-tool integration

Own all 15 unresolved math rows and 14 helper rows. Several listed APIs already exist, including interpolants and mutable math classes. Verify their installed exports before changing implementation.

Check all required math methods against r187: chaining and mutation semantics, clone/copy independence, degenerate/empty bounds, projection conventions, plane serialization, MathUtils operations/constants, and argument-order differences. Test interpolant endpoints, irregular/duplicate keys, reused buffers and quaternion normalization.

Complete live camera/light/box/skeleton helpers that follow the actual scene objects. Finish shaded light-probe spheres/grids, texture-content quads, audio cones, plane glyphs, solid arrowheads and view-gizmo interaction. Verify updates after animation, transforms, visibility and disposal. If the supported capture contract includes a DOM helper, implement and test the capture path explicitly.

Resolve helper behavior in worker apps according to the promised API. Finish MikkTSpace tangent integration with standard normal-mapped custom geometry. Returning a tangent attribute for custom shaders alone does not prove standard-material shading uses it.

**Acceptance:** package-level differential math tests and rendered helper tests. Helpers track their bound objects across runtime changes. Capture, interaction and worker behavior match documentation. No duplicated math implementations introduced merely to match a class name. Source inventory: [geometry/addon/helper documentation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-geometry-addons-helpers.md).

#### WP14 · Mathematical behavior, geometry and visual inspection

**P0 · Sample integrity · S.** Keep the immutable math entry and standalone interpolants. The mutable subpath `@aura3d/math/three` re-exports native classes at `packages/math/src/three/index.ts:23`. Compare packed exports with pinned r187 method fixtures, including return identity, argument order, degenerate bounds, serialization and both depth conventions. In a source probe, `new CubicInterpolant([0,1,1,2],[0,3,4,8],1)` evaluated at 0, 0.5, 1, 1.5 and 2 returned NaN, −∞, NaN, −∞ and 8. Linear returned 0, 1.5, 4, 6 and 8. Equal neighboring times enter tangent denominators at `packages/math/src/Interpolant.ts:276`. Build a last-value index for duplicate runs on construction and invalidation. Preserve source arrays and result buffers. Require finite output matching deduplicated samples on forward and reverse seeks. Test any clip conversion separately.

**P0 · Mirrored normal maps · M.** `packages/engine/src/agent-api/geometry/MikkTSpaceTangents.ts:87` emits expanded corners and float4 tangents, flipping handedness by default. `packages/engine/src/agent-api/RootGeometry.ts:268` reserves tangent attribute names and the public geometry spec lacks a matching base stream. `packages/rendering/src/ForwardPass.ts:3295` validates a location 3 float4. Add optional `AuraCustomGeometrySpec.tangents`, validate four finite values per vertex, carry it through WP11 uploads and select the authored WP05 shader variant at `packages/rendering/src/program/ProgramGenerator.ts:1074`. Retain derivative fallback for absent data. Budget 16 additional bytes per expanded corner plus expansion of existing streams. Compare a mirrored seam and asymmetric normal texture to equivalent glTF under rotating light on both backends. Verify handedness converts once, the authored variant runs and p95 normal error stays below 1° away from edges.

**P1 · Diagnostic accuracy · L.** A 4×1 rectangle aimed along [0,y,√(1−y²)] produced absolute width-axis dot products of 1, 0 and 1 at y = 0.9, 0.98 and 1 between `descriptorToAuraLightData` and `glyphBasis`. Share the resolved frame across `packages/engine/src/agent-api/compiler/lights.ts:1297` and `packages/engine/src/agent-api/nodes/helperGlyphs.ts:36`. The same compiler at line 554 reduces probe lighting to two samples. Preserve all nine RGB coefficients through WP06 and instance [shaded probe helpers](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/helpers/LightProbeHelper.js) using that data. Check lateral lobes against R187-741. Add [clip sampling and markers](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/helpers/AnimationPathHelper.js), [live physics geometry](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/helpers/RapierHelper.js) and GPU texture previews without readback.

At `packages/engine/src/agent-api/nodes/liveHelpers.ts:130`, worker binding rejects and failed readers can retain obsolete lines. Publish frame-tagged poses and bounds only for subscribed helpers, clear missing targets and release on disposal. Extend `tests/browser/parity-helpers-checks.ts:115` across both backends with moving rigs, camera resize, visibility changes and repeated disposal. Require projected endpoints within 1 px and zero stale lines or retained subscriptions. Test the sibling canvas in `viewGizmo.ts:341` separately and offer explicit composite capture.

### WP15 — Audio and browser lifecycle

Own all four unresolved audio rows and preserve the equivalent row. Existing AudioSource filters, listener controls and context replacement must be verified rather than assumed absent.

Complete buffer, media-element, media-stream and node-source behavior. Playback-control flags. Play/pause/stop/resume. Rate/detune. Loop points. Gain and filtering. Replace/remove filters while playing without duplicate graph connections. Finish listener input/filter/master-volume chains and scene attachment, positional distance/cone/panning semantics and live transforms.

Specify ownership for borrowed contexts, streams and nodes. Context replacement must reconnect correctly. Disposal must preserve external resources that the app does not own. Test gesture unlock, suspended/resumed contexts, background/visibility changes and mobile-browser lifecycle.

**Acceptance:** numerical signal tests using OfflineAudioContext or an equivalent real audio graph for gain/filter/routing. Live supported-browser tests for gesture and session behavior. Correct positional updates and cleanup. Mocks alone cannot certify audio output. Preserve any native adapter-based equivalent with a usable documented migration path.

#### WP15 · Audio graph and browser lifecycle

**Follow-up implementation:** Context replacement stages and migrates managed mixer, listener, source and emitter routes. Incompatible borrowed nodes reject the swap before it commits. Offline signal and desktop/mobile lifecycle evidence remain open.

**P0 · Resource ownership · M.** In a stub probe, injecting running context A, calling `setContext(B)` then disposing closed B alone. `packages/audio/src/AudioContextManager.ts:387` moves state observers and line 534 closes the current context. `AudioSystem.ts:12` caches the original mixer. Revise the close expectation at `tests/unit/audio/parity-audio-filters-listener.test.ts:575`. Default injected resources to borrowed. Build replacement managed routes before switching, reject incompatible external nodes atomically and disconnect only owned edges. Apply rollback to source and listener filters. Report spatialization failures at `packages/audio/src/PositionalEmitter.ts:279` and preserve authored rate when Doppler is disabled. Expose the resolved emitter pose for WP14.

**P1 · Signal proof · M.** Extend `tests/browser/parity-audio.spec.ts` with offline 48 kHz impulses and tones, rate changes, cone rotations and 100 filter swaps. Failed replacements must preserve RMS within 0.5 dB and leave one audible route. Use `tests/browser/audio-browser.spec.ts` on desktop and mobile for gesture unlock, background, resume, stream continuity and context swaps. Require zero borrowed closes, duplicate routes or leaked listeners. The 12 focused WP14–15 unit files passed 746 tests on the audited source. Installed exports, GPU overlays and browser audio remain separate checks.

### WP16 — XR, input models, AR integration and supported hardware

Own all 12 unresolved XR rows and regress the eight equivalent rows. Existing XRInputRig work already supplies grip/ray/hand nodes, primitive visuals and pinch behavior. Validate it after the runtime-registry repair in WP02.

Complete profile-based controller models with driven buttons/axes, skinned hand models, pinch/pointer behavior, estimated-light/environment application, detected-plane geometry and material depth occlusion. Raw callbacks that deliver data do not close rows requiring integrated rendering.

Finish composition layers, multiview and WebGPU XR integration wherever the referenced API is supported on the tested platform. Implement capability negotiation and a useful non-XR fallback. Test source disconnect/reconnect, reference-space reset, session enter/exit, background/resume and resource recovery.

**Acceptance:** real supported headset/browser results for claimed hardware behavior, together with deterministic mock/emulator coverage for edge cases. Missing hardware evidence stays unresolved. Changing a row to not applicable cannot turn an untested supported capability into a pass. APIs unsupported by both implementations on a platform are reported as platform limitations with the tested fallback. Publish exact device, browser, OS and feature negotiation results.

#### WP16 · Stereo presentation, tracked input and AR

**Follow-up implementation:** Stable rig slots, authored controller responses and skinned hand bone poses, plane meshes and native hit anchors, and negotiated CPU/GPU depth samples are covered by mocks. Presentation reports WebGL stereo or flat fallback for unavailable multiview and WebGPU XR requests. Real multiview and WebGPU submission, material depth occlusion, and supported hardware evidence remain open.

**Correct the reference.** The [r187 fallback helper](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/webxr/WebGLXRFallback.js) switches a WebGPU app into a GL renderer when the XR GPU binding is missing. A usable flat experience on devices without WebXR remains a separate product requirement. The [common XRManager](https://github.com/mrdoob/three.js/blob/r187/src/renderers/common/XRManager.js#L735-L795) has GPU projection support and disables multiview on that path. Its [GL multiview branch](https://github.com/mrdoob/three.js/blob/r187/src/renderers/common/XRManager.js#L1252-L1265) and [quad and cylinder creators](https://github.com/mrdoob/three.js/blob/r187/src/renderers/common/XRManager.js#L907-L1065) correct the attribution in R187-763 and 770. Preserve equirectangular layers as additional scope. [Text2D](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/webxr/Text2D.js) is an ordinary textured plane. Keep R187-754 excluded from XR counting and exercise its world-space recipe with R187-448.

**P0 · Eye isolation and input timing · L.** Validate the registry changes in WP02 first. In `packages/engine/src/agent-api/xr/xrRuntime.ts:193`, the runtime samples poses, advances simulation once, draws each view at line 268 and only then emits frame at line 281. The rig subscribes at `packages/engine/src/agent-api/xr/XRInputRig.ts:576`. On the automatic path, a moving hand can be drawn one pose behind while the camera uses the current pose. Add a synchronous pose event before simulation, migrate rig and scene helpers, preserve the frame completion event and invalidate on reset, visibility loss, exit or remount. Clear pinch and joint radius caches on tracking loss. Keep source-to-slot ownership stable across reordering.

Propagate a session generation, eye, target identity and viewport from `xrViewOverride.ts` via `packages/engine/src/agent-api/compiler/renderer.ts:1551`. Within `packages/rendering/src/Renderer.ts`, the default single-view history key at line 2791 conflates eyes, and transmission rejects an external framebuffer at lines 4502 and 5400. On the direct-to-shared-target route, the clear at line 4439 can erase the previous eye. `packages/rendering/src/webgl2/ContextLifecycle.ts:281` resets the scissor while preserving the viewport, and line 348 clears the bound buffer. This is a source-level risk requiring a two-eye readback. Scope clears to each eye, allocate view-local copies and histories via WP08–09, then release them on exit. Measure the extra targets by eye and format. Reuse scene simulation, geometry and valid shared shadows across eyes.

**P1 · Models and AR · L.** Extend the public rig with admitted controller assets, skinned hands and a joint-driven hit cursor via WP07, WP11 and WP12. Match [profile response animation](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/webxr/XRControllerModelFactory.js), [pointer intersection](https://github.com/mrdoob/three.js/blob/r187/examples/jsm/webxr/OculusHandPointerModel.js) and [full hit-pose placement](https://github.com/mrdoob/three.js/blob/r187/examples/webxr_ar_hittest.html#L151-L164). Bind samples from `packages/input/src/WebXRSessionController.ts:523` before drawing. Feed estimated light and reflection data through WP06, retain stable plane meshes and write calibrated depth before virtual geometry. Use the negotiated native texture in-frame or a pooled CPU upload. Disable ungranted features with diagnostics. Restore authored lights and discard stale depth on tracking loss.

**P2 · Negotiated backends · XL.** Add session feature and presentation probes in `packages/engine/src/agent-api/app/createAuraAppCore.ts:2301` before locking a canvas. Implement projection subimage leases through WP10 in `packages/rendering/src/WebGPUDevice.ts`. Preserve GL stereo and opt into multiview only for compatible passes. Report requested and active modes, grants, scale, foveation, fallback reason and actual render extent. Never hold borrowed textures past their frame. Reuse the existing scene and input state on backend transitions.

**Acceptance.** Extend `tests/unit/agent-api/native-xr-frame-loop.test.ts`, `tests/unit/input/native-xr-frames.test.ts` and the rig tests with the row probes. The injected comparison in `tests/browser/head-to-head-xr-interaction.spec.ts:15` targets r185. `tests/browser/parity-xr-input-rig.spec.ts:68` manually updates a rig outside an immersive session. The emulator spec cited by `packages/engine/src/agent-api/xr/index.ts:9` is absent. Add `tests/browser/xr-stereo-presentation.spec.ts` for stereo pixels, moving hands, eye-exclusive markers, glass, depth, TAA and context recovery on direct and HDR paths. Require zero cross-eye marker pixels, zero stale input frames and one simulation tick per XR frame. On supported headsets log device, OS, browser, adapter, feature grants, per-eye images, frame timings and resource counts over 20 reconnects. For a proposed 90 Hz profile target p95 submission time under 11.11 ms with fewer than 1% missed refreshes over 60 seconds. Report other refresh rates separately. Neither matched headset cost nor hardware fidelity has been established.

### WP17 — Public API, documentation, migration, React and agent authoring

Finish the developer experience using the installed package as the source of truth. Every public export needs an accurate reference entry, parameters/defaults, lifetime rules, supported backend/platform behavior and at least one executable usage example or a justified grouping with a tested example. An internal implementation without a public import path does not close a public capability row.

Regenerate declarations, export manifests, API reference, package README examples, bundle reports, `aura.exports.json`, `llms*.txt` and relevant skills. Re-run documentation extraction, typechecking and example execution. Resolve stale or broken examples rather than retaining an impressive example count. Validate links and decoder/worker/asset URLs.

Provide migration mappings for every applicable audited Three.js capability. Distinguish source compatibility, automated semantic conversion and documented manual conversion. A codemod must preserve scene behavior or produce an actionable diagnostic. Renaming a symbol and calling it exact is insufficient. Zero pending mappings and zero applicable capabilities without a usable migration route. Retain legitimate approximate translations only with documented limitations and successful behavior tests.

Create a proposed evaluation suite of at least 100 representative Three.js-to-Aura ports across rendering, assets, animation, controls, shaders, post, audio and XR where automation is possible. Cover every audited capability through these ports plus focused fixtures. Record visual/behavioral equivalence, manual changes, generated diagnostics and package imports. The number is a new acceptance target, not an existing completed test count.

Verify the existing React integration's mount/update/unmount lifecycle, StrictMode behavior, events, async assets, resize, cleanup and SSR-safe import/hydration boundaries where supported. Describe how a React application migrates. Do not promise arbitrary React Three Fiber plugin compatibility without an implemented and tested adapter.

For agent authoring, publish accurate machine-readable exports/options and executable recipes. Evaluate at least 100 held-out tasks against the final docs/package, with a fixed model/version, context and retry budget. Require at least 95% successful compile-and-run outcomes after the permitted repair budget, zero invented supported APIs in accepted results and full disclosure of failures. These are proposed new targets. Keep agent success separate from capability completeness. Passing 95 tasks cannot excuse an unresolved library feature.

Inventory behavior changes: cone dimensions, unresolved circle/ring conventions, nearest sampling, light decay, tone mapping, material defaults and lifecycle. Provide before/after images, explicit source migrations and compatibility options where appropriate. Update affected applications deliberately.

**Acceptance:** reference/export/type alignment is complete. All shipped examples pass. Every applicable capability has a usable migration path. React/agent evaluation is reproducible. API and documentation claims must match runtime behavior for both JavaScript and TypeScript.

### WP18 — Cross-browser hardware proof and application regression

Define the hardware matrix before claiming completion. Include representative Apple Silicon, Windows integrated and discrete graphics, Android Adreno and Mali, iPhone/iPad Safari, and supported XR hardware for the XR claims. Record exact devices, OS/browser versions, GPU/driver/adapter and capability results at test time. Test the release's supported browser set on the relevant platforms rather than asserting unverified availability.

Run WebGL2 throughout supported cells. Run WebGPU where actually supported, with a tested fallback or clear unsupported result elsewhere. Software renderers and emulators provide useful deterministic checks but cannot stand in for hardware evidence.

Exercise the six benchmark scenarios and the existing five-scene P7 subset. Advanced material and graph combinations. Compressed and animated assets. Loss/recovery. Resize/DPR. Multiview. Asynchronous loading/cancellation. Error isolation. Resource ownership. Color/depth accuracy. And input/lifecycle behavior. Use real headset sessions and real browser audio policies where applicable.

Rebuild the full current examples/showcase/application roster from the repository. #1413 describes 35 showcase games, but the release checklist must use the current inventory. Run representative interaction paths, screenshot/sequence comparisons, startup checks and load/render/dispose cycles. Compare corrected visuals intentionally rather than regenerating all snapshots indiscriminately.

Use controlled soak runs: repeated creation/disposal cycles and sustained animated scenes, with documented duration and workload. Verify live resource counts stabilize after warm-up and returns to baseline, and memory does not grow monotonically from leaked objects. Do not infer GPU memory usage from JavaScript heap alone.

**Acceptance:** all mandatory supported hardware cells are present and pass. Image tolerances are justified before evaluating the candidate. Regressions have diagnoses and fixes. If a hardware runner is unavailable, continue all other authorized work and leave that cell explicitly blocked. The release remains unverified until the cell is completed.

### WP19 — Clean package, release candidate and claim reconciliation

Run the repository's real build, type, unit, browser, package and release checks against the final integrated candidate. The #1413 report includes inherited typecheck/unit failures. Those are evidence to investigate, not a waiver for a production-ready release. Fix failures within required release gates or correct demonstrably obsolete tests with documented reasoning. Do not remove required tests, suppress errors or relabel failures solely to obtain green output.

Run the existing `verify:npm-release`, `check:release` and relevant source/dist, export, tarball, documentation, benchmark, graph and claim-lineage checks, using the current package scripts. Retain the no-Three-runtime-dependency requirement: Three.js is a comparator/test dependency, not a hidden implementation behind Aura exports.

Install candidate tarballs in clean consumers. Verify entry points, types, optional exports, package files, production bundling, decoder/WASM/worker distribution, subpath assets and browser startup. Test supported build modes. Source aliases inside the monorepo are not release evidence.

Review the provenance/digest changes identified by #1413 and current repository policy. Preserve attribution/licenses and complete generated skill/reference synchronization. Follow the checked-in remote runner and release workflow. Use existing scripts rather than invented command names. Read applicable repository and local policy when implementation begins.

Produce a candidate version recommendation and changelog based on actual compatibility changes. This brief does not prescribe an arbitrary major version. Prepare a reviewable release candidate. Merging, publishing and deployment follow the owner's existing authorization and release policy.

**Acceptance:** required checks pass on the final candidate and matching tarballs. Generated artifacts are current. Claims point to those results. The remaining-applicable-gap count is zero after documented audit corrections. Any unresolved required result blocks the full-parity release claim.

### WP20 — Shared frame resources and presentation

**P0 · XL · Frame resources after WP02.** Create `packages/rendering/src/renderer/ViewResourcePlan.ts` and `packages/engine/src/agent-api/compiler/resolveFrameFeatures.ts`. Modify the existing Renderer, ForwardPass, WebGPUDevice, PostGraph, ObjectMotionPass, TemporalHistory and compiler paths in WP02/09. Retain the existing backend adapters and direct path. The plan is the sole compiled description used by them. Its inputs are resolved surface features, view, device limits, requested effects and quality. Its outputs are typed reads, writes, load/store policy, sample count, resolve, lifetime, optional alternatives, pipeline keys and byte estimates.

1. Resolve imported, primitive, graph and override state into a surface with channel provenance, units, transform, alpha coverage, tangent convention, displacement and current/previous deformation. Keep vertex and alpha logic identical for color, depth, shadows, normals, selection and velocity. Classify changes as scalar, binding, layout or topology. Only the last two can require relinking. Test factor animation across zero.
2. Key leases by device generation, application, view or eye, subview, attachment role, format, dimensions, sample count and revision. Compute last use and alias only compatible nonoverlapping transient leases. Histories and borrowed targets never alias. Reject feedback, uninitialized reads, multisample mismatches and same-frame cycles at plan construction. Name the view and both passes.
3. Schedule simulation once, visibility, preflight, shadow and independent subviews, opaque depth and radiance, material guides, indirect and specular resolves, capture pyramid, ordered transmissive layers, transparent and volumetric composition, temporal reconstruction, lens and HDR effects, single tone and display transfer, UI. Bind per-stage linearity and premultiplication. Use previous complete radiance or a probe at recursion limits. Refract opaque first, then at most two declared nested layers by default with independent ping-pong. Report deeper overlap and allow explicit budget expansion. Keep sorted and weighted transparency distinct. Never sample a target being written.
4. Canonical depth is positive eye distance in meters. Keep native depth plus conversion coefficients, projection, jitter and convention. Test orthographic, perspective, reverse, logarithmic, portal and oblique projections. Canonical UV is top left, velocity is current minus previous unjittered UV. Apply jitter exactly once. Resolve guide IDs and velocities from the frontmost covered sample. Never average integer IDs. Track per-pixel validity and reject material or depth discontinuities.
5. Keep history per view and frame generation. Reset on camera cut, time discontinuity, FOV or viewport change, incompatible scale or format, object reuse, backend change or loss. Compensate continuous exposure changes. On missing critical programs present a prior complete frame with a counted hold, or a declared loading frame before first readiness. Commit histories only after successful submission. Restore state on throw, cancellation and loss.
6. Extend `app.diagnostics()` with requested, resolved, executed, reason, draw IDs, compile events, passes, bytes, CPU and GPU availability. Expose optional `app.inspectFrame({view, outputs})` via a lazy diagnostic entry. Return immutable descriptors and async copies, never a stale live device handle. Normal frames incur no readbacks.

Create `tests/browser/view-resource-plan.spec.ts`. Run two applications, two cameras, a mirror and two pools through 100 resize/remount cycles. Force the lowest supported color attachment limit, an unsupported float format, a lost device and an interrupted compile. Require exact dependency order, no sampling from the wrong generation, no extra direct-path targets and ≤1 pixel depth-edge disagreement across backends. Report transient peak against the WP09 layout, draws and clears introduced by splitting a pass. Allocation failure selects a declared lower plan only outside locked comparisons.

**Partial implementation (item 5):** The runtime render graph restores the caller's render target when a synchronous or asynchronous pass fails. This does not close the history, held-presentation or device-loss gates.

### WP21 — Coherent environments and cinematic effects

**P1 · XL · Worlds after WP06/09/11, with P0 water repairs independent of the new effects.** Create `packages/engine/src/agent-api/world/environmentProfile.ts` and `packages/rendering/src/atmosphere/MediumIntegrator.ts`. Extend world water and existing weather APIs with a versioned profile for sun direction, illuminance, sky, visibility in meters, wind vector, height query, water level and seed. Share immutable time and coordinates across surfaces, vegetation, particle simulation and shadows. Artist overrides remain explicit.

- **Water.** Implement WP11 corrections first. Add bounded wave spectra with common CPU buoyancy and shader derivatives, shore-depth foam, advected river normals, transmittance exp(−absorption × path), Fresnel energy split and caustics projected onto submerged receivers. Use thickness from resolved scene depth, clamp near the camera and cross-fade when crossing the wave. Separate camera submersion from surface UV distortion. Permit analytic waves on GL and spectral compute on GPU as separately measured tiers. B05 checks displacement, optical depth and reflection content.
- **Air and vegetation.** `packages/rendering/src/atmosphere/CloudLayer.ts:2` projects noise on a plane. Preserve the cheap layer. Extend `VolumetricFogPass.ts:56,291,321` with transmittance and multiple-scattering lookup tables, height density, shadowed injection, phase anisotropy and reprojected light accumulation. Use camera-relative coordinates, tiled erosion and slope masks, shared bend functions and previous wind time. Add a bounded 3D cloud density tier with empty-space skipping, cloud shadows and depth-aware upsampling. Validate clear, sunset, overcast and storm at fixed radiometry. Never add fog twice to a reflection.
- **Effects.** `packages/engine/src/production-runtime/effects/WeatherVolume.ts:1` feeds CPU weather and splash instances. `production-runtime/RootGpuParticleWorkload.ts:21` demonstrates a specialized route. Reuse `packages/rendering/src/vfx/ParticleGpuSim.ts:329`, `ProceduralVolumeEmitter.ts:171`, `RibbonPass.ts:34` and `LowResParticles.ts:44`. Create `packages/engine/src/agent-api/nodes/emitterGraph.ts` for seeded spawn, curl forces, collision, color and opacity curves, ribbons, flipbooks, light events and distortion. Bound spawns, reuse slots and share storage directly with draw on GPU. Offer GL texture simulation for supported operations and explicit CPU limits otherwise. Fade at depth intersections, resolve smoke before additive sparks, provide a reactive mask and stop emission cleanly. Count CPU simulation, GPU integration, overdraw, uploads and composite separately.

Create `tests/browser/world-profile.spec.ts` for B04/B05/B07. Require deterministic replay after rewind, zero weather below sealed roofs, visible ground splashes within one frame, no particles from dead emitters and no retained buffers after 100 start/stop cycles. Benchmark full and half resolution, verify transmittance within 3% on homogeneous media and report cost per million covered samples. No mandatory volume allocation in a clear scene.

**Partial implementation (Water / WP11 prerequisites):** The water scene-copy pass has a native WGSL path; it can reuse a shared color copy and packs the shared native depth copy before binding it. Refraction is selected per surface. Camera submersion follows the Gerstner surface inside the water footprint, and underwater attenuation uses a bounded view-ray length instead of dividing by water elevation. Device-double tests cover these paths; the B05 GPU and pixel gates, reflection isolation, and the rest of the environment work remain open.

### WP22 — Character and stylized rendering

**P1 · XL · Characters after WP05/09/12.** The skin preset at `packages/rendering/src/MaterialPresets.ts:209` and R187-150 do not provide a complete SSS pipeline. R187-695 rejects deforming hulls. Extend `packages/engine/src/agent-api/nodes/material.ts` and create `packages/rendering/src/materials/CharacterSurface.ts` plus `packages/rendering/src/post/CharacterDiffusion.ts`. Add opt-in `material.skin`, `material.hairCards` and textile profiles through the resolved surface contract, with explicit length units. Preserve existing preset names through aliases where necessary.

1. Model skin as diffuse with a controlled backlight and separate oil specular. Use millimeter-scale per-channel diffusion profiles, thickness and a depth/normal/object-guided separable filter on diffuse only. Keep a cheaper wrapped tier labeled. Prevent leakage from adjacent props. Model cornea and tear highlights separately from iris parallax.
2. Carry strand tangent and two shifted anisotropic highlights through hair cards. Use stable coverage, coverage-preserving mips and the same alpha and deformation in shadow and motion. Give cloth weave direction, sheen, fuzz and separate interior normals. Test backlight and grazing angles. Count transparent fill and diffusion bytes.
3. Extend `packages/engine/src/agent-api/nodes/effects.toon.ts:404`, `packages/addons/src/effects/OutlineOutput.ts:114` and `packages/rendering/src/renderer/OutlineTargets.ts:43`. Add light-space ramps, palette LUT, width in display pixels, visible and hidden inks, tangent-aligned hatching, world-anchored noise and optional painterly edge-aware filtering. Deform hulls with the lit vertex program. Expose a single expandable look with per-object accents.

Create `tests/browser/character-surface.spec.ts` covering B06/B08, mirrored UVs, hair behind glass and a teleport. Require no cross-ID diffusion beyond one pixel, stable highlight direction under camera orbit, no T-pose during a clip change and zero stale outline pixels after a cut. Keep all passes absent in the base cube.

### WP23 — Defaults, diagnostics and agent repair

**P1 · L · Authoring after WP04/20, integrated with WP17.** Extend `packages/engine/src/agent-api/looks/lookPresets.ts:111`, `lookGrade.ts:19`, `lookLint.ts:145`, `coldStartLook.ts:144` and `structuralQA.ts`. A rule about absent IBL cannot prove the probe reached a shader. Join the authored snapshot to the WP20 execution record and optional downsampled masks. Create `lookReport.ts` in the same directory. Export versioned reports via the existing app and CLI diagnostics.

- **Presets.** Expand `looks.preset` with versioned studio, interior, daylight, portrait, cinematic and illustrated profiles. For an unlit, unframed asset derive bounds from animation extremes, fit with 10% safe margin, choose a three-quarter view, place a grounded key and fill, neutral linear probe, physical decay, shadow bias by scale and one documented exposure and transform. Keep framed scenes, intentional silhouettes and artist grading locked. Start with no decorative bloom, grain, vignette or AO until a selected profile requests them. Never reinterpret a scalar texture as color. Display the expanded settings and their source.
- **Diagnostics.** Detect clipping, bad tangent signs, black or missing IBL, unresolved assets, crushed shadows, missing geometry, white clipping, double transfer, nonresponsive controls, temporal trails, variant misses and shadow overspend. Emit code, severity, scene path, view, evidence, units, confidence, expected impact, reversible typed patch and estimated GPU or byte cost. Distinguish intentional darkness with explicit scene intent. Automatically apply only deterministic corrections to inferred fields, compare before and after against the same seed, roll back on regression and suppress repeat suggestions. Require idempotence, an undo round trip and zero changed authored fields.
- **Runtime policy.** In automatic mode select a tier using measured capabilities, maintain a 120-frame moving p95 and lower one cost center after three over-budget windows. Restore after six windows below 80% budget, with cooldown and no quality oscillation on repeat traces. Prefer probe cadence, particle resolution and tap count before render scale. Preserve mandatory content. Record every decision and lock quality for matched trials.
- **Agent workflow.** Resolve typed assets, validate options and imports against packed declarations, compile, inspect a deterministic frame and feed the smallest actionable diagnostic back to the generator. Include image mask, preset expansion, device limits and reproduction seed. Test clean prompts, incomplete assets, invalid parameters and conflicting looks in `tests/browser/look-report.spec.ts`. Score W6/W9/W11. Keep diagnostics and optional capture code outside the default download.

### WP24 — Reproducible comparisons and evidence

**P0 · L · Benchmarks after WP00, in parallel with repairs.** Create `tools/bench-vs-threejs/visual/manifest.json`, `capture.mjs`, `score.mjs` and `validate.mjs` in that directory. Extend `tools/bench-vs-threejs/gate.mjs` and `harness/tally.mjs`. Add `tests/unit/tools/visual-manifest.test.ts`. Use the existing isolated comparator harness, with no new competing runtime dependency. Never import its code into Aura. Each fixture has a paired loader, an independent analytic or converged reference, a default recipe and a matched recipe. Hash the compiled graph and assets. Write manifests before opening results.

Create one record per scene × arm × fixture revision × browser × device × backend × quality × seed × load × frame. Store time origin, visibility, actual draws and triangles by pass, frame and task durations, GPU query validity, memory, compile and transfer counters, lifecycle, output IDs, image digests and errors. Use lossless PNG for display, float EXR for radiance, raw typed guides and JSONL timing. Fail validation for any missing key, extra substitution, mismatched asset, unsupported claimed backend, stale reference, blank target, hidden fallback, changed exposure or missing child. Verify by mutating one valid receipt per failure. Keep incomplete samples in the report. No database, hosted service or runtime analytics endpoint is required.

## Required gates and benchmark rules

### Preserve the existing thresholds

The following are existing requirements from [gate.mjs](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tools/bench-vs-threejs/gate.mjs) and [frame-cost.spec.ts](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tests/browser/frame-cost.spec.ts). They remain minimum requirements. The full ledger and added production gates are stronger.

| Gate | Required result |
| --- | --- |
| P1 — cube steady-state total frame | Median no more than 5 ms |
| P2 — CPU inside the cube frame | Median no more than 0.5 ms |
| P3 — benchmark navigation to first frame | No more than 500 ms |
| Frame-cost mount to first frame | No more than 500 ms. Preserve this distinct timing interval |
| P4 — draw submissions | Cube no more than one. PBR fixture no more than 25 |
| Plain first-frame resources | Zero framebuffer allocations. Zero renderbuffer allocations. No more than one linked program and two shaders |
| P5 — first-load requests | No more than eight successful requests counted by the existing harness |
| P6 — software forest | Completes within five minutes and no more than three times the matched Three.js MSAA frame time |
| P7 — real-GPU performance | Aura no slower than the equivalent Three.js MSAA arm on every required P7 scene |
| Q1 — skinned exposure | Mean luma within 10%, supplemented with local/material fidelity checks |
| Q2 — console | Zero unexpected warnings/errors, with every required scene present |
| D1 — hello-cube source | No more than 12 lines and 210 tokens under the existing counting method |
| D2 — shader-water source | No more than 80 lines and 1,386 tokens under the existing counting method |
| D3 — silent no-ops | Zero |
| C1 — capability audit | Zero unresolved required partial/experimental capabilities |
| M1 — existing codemod count gate | Preserve the existing maximums of 100 approximate, 20 none and zero pending. Additionally require a usable verified migration route for every applicable capability |
| T1 — existing benchmark tally | Preserve the at-most-30 Three.js-better-row gate. Additionally require complete mandatory data and the stricter performance/fidelity gates |

The new requirements in this brief include complete row/child coverage, the proposed eight-draw forest target, the proposed twice-comparator minimal-download and static-allocation budgets, clean consumers, complete hardware evidence and the authoring/migration evaluations. Label them as new requirements in reports. Do not present them as measurements already achieved.

### Fix the gate logic before using it as proof

The reviewed gate has five relevant weaknesses: Q2 can pass with some scenes missing. Its broad GL Driver Message filter can hide unexpected GPU warnings or errors. C1 treats removal from public copy as resolution. T1 can pass without complete measurable coverage. And default exit behavior enforces T1 plus explicitly claimed targets rather than automatically enforcing every release requirement. Source: [gate implementation](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/tools/bench-vs-threejs/gate.mjs).

For this release, commit an explicit mandatory-target and evidence manifest. All its targets must be evaluated and pass. Missing results, wrong candidate hashes, failed scenes, absent comparator arms and required skipped hardware cells must produce a blocking result. Adding a narrower claim list cannot bypass the manifest.

Remove “removed from public copy” as closure for a required capability. Documentation correction remains useful, but the corresponding implementation requirement stays open. Limit Q2 exemptions to the documented harness-origin readPixels stall notice. Unexpected driver warnings/errors and page errors must block release. Keep focused negative tests proving each missing-data, claim-removal or unexpected-error case blocks completion.

### Compare the same work

Use the pinned comparator and preserve the established historical procedure: 640 × 360, DPR 1, declared tone mapping, ten warm-up frames, sixty measured frames and three cold loads, with recorded scenario exceptions. Add realistic desktop/mobile resolutions as separate profiles. Preserve the original frame-cost aggregation rather than choosing the fastest load.

Match geometry, triangle visibility, textures, animation time, skinning/morph work, camera, lights, shadows, tone mapping, antialiasing, post effects and output quality. Check actual GPU work. An arm labelled MSAA is not valid if a path transition bypasses its promised settings. Report automatic/default behavior and quality-matched behavior separately when they differ.

Predeclare run order, repetition count, warm-up and noise handling. Publish raw samples, median/p95/p99 and relevant counters. Rerun inconclusive results. Do not hide a failed run by reporting a favorable repeat. Rounded zero CPU samples cannot support meaningful speed ratios.

Q1's whole-image luma can hide local errors. Add object/material-region comparisons, dark/color ramps, alpha/transmission checks, numeric shader/reference values and temporal sequences. For the existing direct-versus-HDR comparison, preserve the documented mean-error tolerance of 2/255 and interior maximum of 6/255, with separately bounded silhouettes. Other scenes need their own preregistered tolerances. Source: [render-path evidence](https://github.com/auraoneai/aura3d/blob/c7d895c65ee35769b586fd5b36d8b44c42505ad3/docs/api/parity-render-path.md).

Each evidence artifact must identify candidate commit, package/tarball hashes, lockfile, comparator version, command, fixture hash, backend, browser/OS/GPU/driver, viewport/DPR, quality settings and timestamp. Preserve raw data and enough scripts/assets to reproduce the result.

## Visual benchmarks

**Proposed qualification suite. All ten are open.** The T4 diagnostic is an executed subset of B02, with application observations informing fixture choices. No complete matched arm, production benchmark score, preference result or physical-mobile speed claim exists in this audit. Fixture construction belongs to the implementation phase. Lock the following before optimization.

### Reproducible protocol

1. Use audited-main assets where specified, otherwise build the described original fixtures once and share their bytes. Hash scene, textures, decoder versions, environment, clip, camera matrices, code, seed, quality and reference frames. Record license and transformations. Use meters, Y up, right-handed world, origin at subject base, camera looking at subject center unless specified. Orbit starts at +Z toward +X. Pin vertical FOV, near 0.05 m, far 500 m unless noted. Bake per-frame transforms to JSON at 60 Hz. Seed PCG32 with 1414, stream 187. Use identical visibility, poses, UVs, LOD, alpha coverage, clipping, materials, light shapes, intensities and shadow resolutions.
2. Use linear sRGB working space, D65 white, 18% grey reference, EV offset zero, common neutral transform and single sRGB output. Use identical 2048×1024 linear radiance sky with labeled cardinal patches and a 1° sun at 35° elevation, 45° azimuth, 10 klux directional equivalent for daylight. Disable disk contribution to direct lighting when using a separate sun. Studio uses neutral room radiance, 2 × 1 m rectangular key at (−2,3,2), 1,000 cd/m², fill at (2,2,1) at one quarter and a 0.25 × 2 m white rim behind. Freeze maps, PMREM resolution, filtering and light units. Use matched 2048 shadow maps, 4× MSAA where supported for spatial trials and single sample for temporal trials. Run default, matched and feature-isolation variants separately. Include comparator core, declared add-on and custom arms where necessary. Reject a comparison when the effective work differs.
3. Use desktop 1920×1080 DPR 1 and mobile 390×844 DPR 2 at native drawable resolution. Add a 1280×720 low-tier cell and lock render scale to one for native trials. Use 240-frame loops. At frames 0/60/120/180/239 acquire lossless final and intermediate outputs. Capture **every** frame for temporal analysis. In a second loop inject a cut at 120 and resize at 180. Preserve exact timestamps for both arms. Compare against analytic controls and a common offline converged reference where physically defined, doubling samples from 512 until ROI mean changes under 0.5% twice. Use deterministic authored targets for stylized shots. Never grade against the candidate itself.
4. Build masks from shared projected IDs, crop two pixels inward for interior comparisons, measure boundaries independently in a ±3 px band. Fail empty or missing masks. Require each named interior ROI SSIM ≥0.97 on display luma (11×11 Gaussian σ1.5), median CIEDE2000 ≤2 and p95 ≤5 in D65 Lab, p95 linear relative error ≤5% above 0.1 reference luminance, absolute error ≤0.005 below it and silhouette IoU ≥0.99 on matched deterministic controls. For stochastic effects use 16 common seeds and compare mean radiance plus variance and coverage. Score artistic defaults separately under W9. Report comparator error against the same target. A known reference defect requires a documented oracle correction applied to both arms.
5. Warp static visible pixels by ground-truth motion. Compute temporal residual as the frame difference of candidate-minus-reference after warp. Require p95 absolute residual ≤3/255, newly exposed pixels within 5/255 in two frames, no pre-cut history in the first reset frame, no NaNs or missing required draws. Report disocclusion, fine foliage, specular shimmer, ghost-trail length and dropped/held frames independently. One good frame cannot offset a failed sequence.
6. Run five independently restarted AB/BA pairs per cell, alternating first arm with the seed. For each cold load use cleared caches at 20 Mbit/s, 40 ms RTT, zero loss. Separate warm-cache results. Time first draw and first **useful** frame, defined as all mandatory subjects visible at the requested quality, required maps ready and input acknowledged. Warm 120 frames, then measure 600 per load without screenshots. Include compilation, uploads and stalls in cold results. Record raw runs including failures. Log CPU wall, task time, allocation sampling, GC, pipeline compile time and variant count. Use delayed disjoint-checked GL timer queries or WebGPU timestamp queries, OS GPU utilization and process/device memory plus an allocation ledger. Never derive GPU duration from rAF. A missing timer requires equivalent hardware tooling or remains unmeasured.
7. For each scene report median, p95, p99, boot bytes and requests, all pass draws, visible triangles, GPU peak and steady MiB, CPU heap and allocations, artist steps, handwritten lines and tokens, imports, custom shader lines, time to first valid result and repairs. Use the existing D1 counting rules, include all scenario-specific helpers and report any prebuilt content separately. For each matched cell require median frame no slower, p95 ≤1.05× comparator, p99 ≤1.10×, peak memory and first useful frame ≤1.10×, no extra visible omissions and no increase in authored tokens. Profile any higher draw count by pass. Target desktop p95 ≤16.67 ms and mobile ≤33.33 ms at the declared tier, p99 ≤2× target, and no sustained drift above 5% over a 30-minute soak after warmup. Preserve all stricter legacy thresholds. Provide capacity curves for stress cases beyond the base workloads.
8. Pair by run, bootstrap paired runs 10,000 times with fixed seed and report 95% intervals. For superiority use the unfavorable interval endpoint, include every required device and rerun indeterminate cells with a preregistered second batch of five pairs, keeping both batches. Do not pool unrelated devices or treat frames as independent trials. Record thermal state, refresh cap, browser flags and invalid samples. Compare uncapped workload time separately when presentation is refresh-limited.

### Fixture definitions and local gates

Every B row inherits the complete protocol. Distances are meters, angles degrees. The final column adds per-shot gates. Each interaction has a control with the named feature disabled.

| ID and owner | Shared scene and motion over four seconds | Regions, toggles and acceptance |
|---|---|---|
| B01 automotive · Surfaces | `marketing/public/models/vesper-gt/coupe.glb` normalized to 4.6 m length. Studio, turntable 120°, camera radius 6, height 1.4, FOV 34. Swap paint at 60, rotate light at 120, isolate trim at 180 | Hood coat, wheel tangents, trim and glass. Sweep roughness 0.1/0.35/0.7. Highlight centroid and width within 1 px, zero changed excluded trim IDs, coat energy within 3% |
| B02 product · Surfaces | Studio, 10 cm gemstone, brushed ring and 20 cm thick-walled vessel, stripe card 0.3 m behind. Radius 0.7, FOV 28, 90° orbit. Focus rack through three pieces. Repeat the published sphere control at its original scale | RGB edge, absorption ramp, metal anisotropy, inner wall. Test 1/3 rays, thickness 0/2/8 mm, IOR 1/1.5/2.4. At least two interior transitions in stripe control, fringe within 1 px, absorption within 3%, no failed valid mount |
| B03 architecture · Lighting | 8×6×3 room, 2×2 window, red wall, grey steps, mirror, portal and four 500 lm practicals. Dolly (0,1.6,2) to (2,1.6,−2), FOV 60. Move a chair behind view and open a door at 90 | Corners, contact, off-screen chair, red bounce, window and portal. Baked, direct, GI and reflection arms. Bounce within 5%, depth leaks below 0.1% of edge pixels, no missing chair in planar view |
| B04 exterior · Worlds | 256 m hillside, 2,048 trees from `apps/showcase-aura-links-3d/assets/idol/linksIdolClumpAlpine.glb`, 100k grass blades, wind 3 m/s, fog visibility 80 m. Track 20 m at height 2, FOV 55. Sweep sun 35° to 8° | Grass tips, roots, cascade boundaries, distant trees and sky. Root drift <1 mm, transmittance within 3%, shadow edge discontinuity ≤1 px, zero visible LOD holes |
| B05 ocean · Worlds | 128 m zero-height water, adjacent raised pool and river, skiff from `apps/showcase-tidebound/assets/meshy/tbMeshySkiff.glb`, buoy and tiled floor. Camera moves from (0,2,6) to (0,−1,2), FOV 62. Reverse current at 120 | Shore foam, buoy, waterline, caustic centroid and submerged chart. Heights within 1 cm of CPU, crossing within one frame, zero nonfinite values or changes in the disabled pool, RGB attenuation within 3% |
| B06 character · Motion | Use `apps/showcase-tidebound/assets/meshy/tbMeshyAngler.glb` for clip continuity plus an original 80-joint calibration bust with eight weights, 12 facial targets, hair cards and woven collar. Studio backlight, FOV 32, radius 1.4. Walk to stop, blink, turn and reach | Ear transmission, eyes, hair edge, cloth, planted foot and shadow. Landmarks within 1 px, foot slide ≤1 cm per planted interval, normal p95 ≤2°, half-shutter 20 px/frame movement blurs 10±1 px |
| B07 cinematic effects · Worlds | Dark 12 m stage, 65,536 seeded sparks, 4,096 smoke quads, 64 ribbons, occluding wall, animated heat distortion. FOV 48, radius 8. Burst at 60 adds a light, pass behind wall at 120, stop at 180 | Spark count, smoke boundary, flare and unlit control. Spawn IDs exact, coverage within 2%, zero partial frames, clipped wall flare or unbounded growth. Stress sweep to 1M separately |
| B08 stylized game · Characters | Original 12×12 tile courtyard, 32 animated actors, three-band ramp, ink, hatching, emissive pickups, HUD. Camera at (6,8,6), FOV 42, orbit 45°. Replay jump, turn, occlusion and selection | Contour, face bands, moving hatch, hidden edge and HUD. Width 2±0.5 px, palette indices exact away from edges, no one-frame selection lag, zero graded UI pixels |
| B09 scale · Performance | Cross Hop truck and bush prototypes from `apps/showcase-cross-hop/assets/idol/`, 10k instances, 100 animated agents, 64 tiles, far 2 km. FOV 60, 60 m forward sweep. Edit 0/1/100% in thirds, repeat with 10 km origin offset | Visible IDs, distant motion, tile seams, upload spans and shadow draws. Zero false culls, ≤0.5 px rebasing drift, zero unchanged uploads. Retain separate eight-draw legacy forest gate |
| B10 mobile · SDK | B01 coupe with 1K maps, one 1024 shadow, static probe and selectable trim. Portrait FOV 42, radius 8 to 5. Replay pointer orbit, pinch, pick, rotate viewport and background/resume in a second sequence | Safe-area edges, labels, contact, selected material. Zero clipped controls, pick IDs exact, p95 input-to-visible ≤100 ms, first useful ≤3 s with ≤5 MiB cold critical transfer. Repeat on physical Adreno, Mali and iOS |

## Competitive targets

The completion contract above is capability parity. Parity alone does not make Aura3D the better choice. Several parity gates deliberately concede ground (minimal download and allocation up to twice the comparator, up to 30 benchmark rows where Three.js wins, "no slower" on P7). This section adds separately reported **win targets**. They are proposed new targets, not current results. Missing a win target does not block the parity claim, but no public "beats Three.js" or "faster than Three.js" wording may ship until the matching target passes on the final candidate with the evidence rules above (and the honest-claims test stays green).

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
| W9 — visual preference | For each scene randomize side and order for paired default stills and clips, hide engine labels, obtain ≥100 independent judgments per scene. Count ties as half and report ties. Require ≥65% weighted preference on ≥8 scenes and ≥50% on every scene, with family-adjusted lower confidence bound above 50% on the wins | Fixed prompts, equal asset and authoring budgets, clustered bootstrap by participant, Holm correction at 0.05, publish anonymized votes and exclusions |
| W10 — measured fidelity | At equal or lower p95 GPU time and memory, reduce p95 material color error and temporal residual by ≥20% versus the matching arm on ≥8 scenes, no worse on any. Require all absolute B gates. Use absolute non-regression within 0.1 code or ΔE when the reference error is below that floor, with no win credit | WP24 masks, float radiance, temporal sequences and paired intervals |
| W11 — diagnosis and repair | Inject 20 cases per defect class in WP23 and 200 clean scenes. Precision ≥95%, recall ≥90%, ≥85% of eligible defects repaired in one pass, zero unintended authored edits, median time to correct ≥30% lower than the matched workflow | Same task, model and diagnostic access, deterministic mutation and undo tests |
| W12 — predictable cross-device quality | All supported cells satisfy B gates, zero unreported tier changes, ≥25% less across-device spread of per-ROI median ΔE on ≥8 scenes at locked quality, no wider spread elsewhere. Automatic tier p95 stays within budget for ≥99% of 120-frame windows after warmup | Physical device runs, max minus min across common cells, scripted thermal and resize traces |

### How to evaluate a win

Pre-register the five P7 fixtures as pbr-viewer, forest, skinned-character, game-loop and shader-water. The cube is a separate sixth control. Keep W1 matched to the existing MSAA arm. Report no-MSAA and GPU-native comparisons separately. Reject a faster result produced by silently removing shadows, triangles, post effects or resolution. Count all first-use and delayed dependencies. W7 requires a public packed recipe and an equivalent capability check of the comparator’s declared distribution. W8 is a reliability requirement. Neither alone proves universal preference.

For W5–6 and W11 create ten tasks per B scene, stratified across creation, change, debugging and porting. Hold out these prompts from recipe tuning. Freeze a model build, seed list, temperature zero, 32k context, 8k output per attempt, one repair after first attempt and identical wall-clock allowance. Randomize arm order and reset context. Supply the same fixture manifest and only that arm’s published documentation in its run. Repeat with equal-size curated docs as a sensitivity test. Compile and run in a clean consumer, replay input and check images, behavior, accessibility, warnings and performance. Report first-pass and repaired success separately, include every timeout in the denominator and retain generated source and diagnostics. Require the existing ≥95/100 compile-and-run floor, W6 improvement in **percentage points**, ≥90/100 full visual and interaction passes and zero invented APIs among accepted outputs. Keep the separate 100-port migration suite. Do not reuse a solved example as a held-out task.

Publish a claim ledger with metric, comparator scope, commits, device list, sample and failure counts, confidence interval, artifacts and expiration on any relevant change. A visual preference win requires W9, objective quality requires W10, a scoped speed claim requires W1 or the named equivalent metric, and the full preferred-engine statement requires all twelve with the parity contract. A survey is comparative evidence, never a manual release signature. Missing superiority evidence leaves the corresponding claim unavailable.

## Deliverables and final review checklist

This PR includes the brief, register, historical backlog and diagnostic evidence. Produce the remaining implementation and verification deliverables using the repository's established report conventions.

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
| Win-target report | W1–W12 results with raw data, labelled as passed, failed or not yet measured. The only basis for any "beats Three.js" wording |
| Field-finding closure | F1–F8 each with its fix commit, test and evidence, or an explicit open status |

### Final checklist

- [ ] WP20–24 and B01–B10 pass with complete masks, interactions, paired arms and raw measurements.

- [ ] The original 798-row inventory is intact and traceable.

- [ ] All 450 original unresolved rows have evidence-backed dispositions and complete child coverage.

- [ ] No genuine applicable capability remains weaker, missing or unverified.

- [ ] The 301 originally equivalent rows have been regression checked.

- [ ] Every audit correction is justified against pinned upstream behavior. No hidden denominator reduction.

- [ ] All required public APIs work from clean installed packages.

- [ ] WebGL2/WebGPU behavior and platform boundaries match the documented contract.

- [ ] All required performance, bundle, allocation, fidelity and lifecycle gates pass.

- [ ] Every required hardware cell is present. Software/emulator results are labelled accurately.

- [ ] No silent no-ops, missing evidence or narrowed claim list can pass the release gate.

- [ ] The complete current application/example roster has been checked and affected scenes migrated.

- [ ] Documentation, export manifests, types, examples, codemods and agent recipes agree with runtime behavior.

- [ ] Required build, type, unit, browser, provenance and package/release checks pass.

- [ ] Field findings F1–F8 from the 5.8.0 game pass are closed with evidence and any open condition blocks the full claim.

- [ ] The 5.8.0 compatibility shims, budget re-baseline and agent-written provenance reviews are reconciled. Automated provenance, attribution and digest checks pass.

- [ ] Win targets W1–W12 are reported separately. Public superiority wording appears only for targets that passed.

- [ ] The PR description links to the final candidate's evidence, distinguishes inherited/new work and discloses any remaining condition.

**Completion statement to use only after implementation and verification:** “The release closes every applicable requirement in the frozen Three.js r187 parity inventory, including all 450 originally unresolved rows, with documented audit corrections and per-capability evidence. The installed candidate passes the required performance, fidelity, lifecycle, migration and hardware gates.”

If any checkbox remains false, report the exact gap. Do not use that completion statement.

## Execution handoff

Suggested integration title `feat: complete Three.js r187 parity and production readiness`. Start a separate implementation branch from verified current main. Record the new base, diff the source anchors against audited main and preserve the register from this documentation branch. Apply current repository instructions and remote runner policy. Assign WP01 integration and WP00 evidence ownership immediately. Keep edits to related compiler, shaders and tests together. Work through every package and priority. No implementation may wrap or ship a competing renderer.

```sh
git rev-parse HEAD
git rev-parse HEAD:docs/comparisons/threejs-r187-parity/matrix.csv
git diff --stat d36f6811b322c669fd67d93dc7dd418044f154ea HEAD -- packages apps tests tools
git branch -r --merged HEAD --list 'origin/parity/*'
git cherry HEAD origin/wip/parity-s12-webgpu
```

Use the recorded CPU suite paths and gate replay above as starting controls. Before changing source, reproduce B02, F1 and the WP02 transient light case on a clean installation. Add negative tests for missing evidence. During implementation run focused checks per change, then the repository’s full remote release workflow, generated documentation and package checks. Preserve independent release qualification and rollback rules. No claim can rely on a branch name, software-only GPU identity, unverified artifact or rewritten prose.

Every implementation change must include its R187 or additional requirement ID, package owner, before/after receipt, test, deployment implications and a recovery path. Keep changes additive where compatible. For changed defaults offer versioned settings and codemods, persist original scene descriptors and retain the previous working package and asset manifest. On regression restore a coherent package and manifest pair, invalidate affected caches and rerun the failed scene and neighboring controls. Preserve failing receipts. No silent renderer fallback or deletion of a gate constitutes recovery.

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

- Original upstream reference strings are retained per row in the register. Audit corrections must resolve those references at r187.

The links in this historical index point to the original #1413 review. Use the audited-main paths and offsets above for current implementation decisions. Historical benchmark numbers are illustrative evidence of the remaining questions, not freshly measured candidate results.
