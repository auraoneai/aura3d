# Aura3D 6.1 — Remaining Three.js r187 parity, production readiness and competitive targets

**Execution Policy: Authorized for immediate autonomous product code implementation (CODE_COMPLETE_GO).**

**Blueprint Discipline** — Treat this PRD as read-only during implementation. Keep WP00–WP24 fixed. Record results in candidate artifacts and code tests, without editing the task list. Count each original requirement once, even when several tests cover it.

## Implementation handoff · 2026-12-15 07:19 UTC

**Resume on main.** The implementation branch [implementation/aura3d-6.1](https://github.com/auraoneai/aura3d/tree/implementation/aura3d-6.1) was merged into main at [04fb86a6b](https://github.com/auraoneai/aura3d/commit/04fb86a6b7672bb31c751643e15074d6f0a84a0b); see the consolidation update below. The last implementation commit is [2d03cd79d](https://github.com/auraoneai/aura3d/commit/2d03cd79d2dfe6c68413c1e690cd816959ed2597). It contains the 6.0 release source [03e92b5d8](https://github.com/auraoneai/aura3d/commit/03e92b5d80d2f86c332fa438d9faece2f8ff82d0). The implementation still uses 6.0.0 package versions. **6.1 remains unreleased.** No final candidate has passed Phase A or Phase B.

The last planning estimate was **about 44%**. It averaged ten equally weighted judgments and measurements from different development commits. It is unsuitable for release decisions or an ETA. **Zero of six Phase B sections are fully accepted.** The last scored run passed five of 16 production targets. Sections 1–8 below retain the original scope, owners, commands and thresholds. The baseline figures there describe the earlier audit.

### Consolidation update · 2026-12-15 07:32 UTC

**The implementation line is now fully merged into main at [04fb86a6b](https://github.com/auraoneai/aura3d/commit/04fb86a6b7672bb31c751643e15074d6f0a84a0b).** The merge tree is byte-identical to the branch tip [be547bfc3](https://github.com/auraoneai/aura3d/commit/be547bfc345d2c31686d775c8925cdb9db484379): no conflict resolution or adaptation was needed, because the only prior main-side delta was this document. `origin/implementation/aura3d-6.1` remains published and is now an ancestor of main; the local branch was deleted during cleanup.

Verification recorded at the merge: `pnpm typecheck` passed all three shards, and 70 of 70 unit tests passed across tsl-nodes-compiler, tsl-stage-access, graph-compute-atomic, parity-shadow-side, standard-pbr-slots-engine and tsl-shader-math. These are development-tree checks only; they change nothing about the release qualification state below.

Housekeeping recorded at the merge: the untracked, gitignored scratch file `tools/retired17/tmp-gallery-nav-test.ts` referenced modules of a non-existent app and alone broke typecheck; it was removed. Uncommitted scratch edits in the temporary `graph` and `mat` checkouts were verified present in the integrated tree in identical or evolved form (the uv2 attribute validation now uses `a_uv2` at location 13) before those checkouts were removed; the detached `stream` and `surface` commits matched branch commits `b4fa5e4db` and `3ae3aa584` by patch identity and payload. All eighteen temporary verification, benchmark and integration worktrees under `/private/tmp/aura61` were removed; artifact directories outside Git (logs, receipts, comparison and benchmark outputs) remain on the original machine.

### Resume without losing work

The implementation line lives on main. The temporary integration checkout `/private/tmp/aura61/join` and all other detached worktrees under `/private/tmp/aura61` were removed in the consolidation above; the primary checkout is clean on main. All agent source edits were committed and pushed. Any ordinary checkout of main suffices:

```sh
git fetch origin main
git merge-base --is-ancestor 2d03cd79d2dfe6c68413c1e690cd816959ed2597 origin/main
git status --short
git log --oneline 03e92b5d8..origin/main -20
```

Commit to main and push after checking the remote tip. Preserve concurrent commits. Run builds, browser tests and heavy suites remotely per AGENTS.md. Use the current published registry versions and current main for release decisions. Do not assume the 6.0 source commit proves publication.

### First actions and evidence to collect

On the original machine the following paths are relative to `/private/tmp/aura61`. They are temporary, outside Git and may disappear. The detached Git worktree checkouts named at handoff (join, verify*, bench-*/staticrepo, graph, mat, stream, surface, handoff61) were removed in the consolidation; only artifact directories outside Git survive. Collect completed outputs before rerunning. If absent, reproduce from repository tools. These jobs were in progress at handoff and use **different source commits**. No later edit is covered automatically.

| Priority | Job and location | Next action |
|---|---|---|
| 1 | API comparison from 6.0 to `b1bf5e638` in `compare-b1bf5e638.uaWs0j/comparison.json`. Follow-up at `2806f4cf0` in `compare-2806f4cf0.Hfb1y8/`, `compare96.log` | All 214 runtime conditions across 25 packages passed in the first run. 1,711 declaration changes were flagged, many through shared dependencies. Inspect the follow-up after duplicate syntax-node accounting changed. Compare DrawCommand, FrameContributorContext, Mat4, clipping, TextureBinding and changed return unions. Rebuild both trees and run tools/public-surface-diff on the latest archives as a minor release. Retain negative tests and fix real caller breaks. The later callback fixes need a fresh comparison. |
| 2 | ACR build `cha4h` at `b1bf5e638`, `verify410.log`, `verify410/tests/reports/native-5/native-5-source-20261215T070327Z/` | Inspect every stage JSON and command exit code, skips and stderr. This development run used major mode against the older registry baseline. It cannot certify 6.1 minor compatibility. Recheck loader ownership, published unions, catalog hashes, physics exports, Roadster driver, docs and typecheck after subsequent fixes. Verify generatedApiReference size and digest against artifacts/reports/public-api.md before regenerating docs/api/public-api.md for the final version. |
| 3 | GPU jobs `gpu52` at `d5b62861d` and `gpu53` at `173d579e8` on WebGPU, `gpu54` at `bda1d8c3d` on WebGL2 | Read each sha, probe.sh, launch.log and results.tar.gz. Inspect route-lifecycle.json, screenshots, errors, disposal and growth counters. Check automatic teardown via vmcheck and diskcheck plus cloud readback for temporary T4 instances aura61-gpu-t4-52 through -54 in us-central1-b. Job 55 failed during local archive preparation before provisioning. Use the repository browser runner for the pending camera/texture specs. |
| 4 | Software group L benchmark at `fd08eaa8d`, `bench-fd08eaa8d.afUA7y/` and `bench93.log` | After results.json and P1-P6.json exist, run `bash ../scoreBench81 ../bench-fd08eaa8d.afUA7y` from join if the helper survives. Otherwise use the §7 gate. Remeasure the later projection and diagnostics optimizations. |
| 5 | Earlier receipts in `receipts/eb827*/gap-commit-check.csv`, `receipts/173d*/estimate.json`, `migration90.log`, `bench-9d22793c1.stskBt/gate-source-and-software.json` | Preserve useful raw evidence indexed by SHA. The original screenshot gallery is in Downloads/Aura3D-6.1-WebGPU on the original Mac. Some captures show failing runs. Do not substitute these for final visual acceptance. |

### What changed and what remains by work package

The branch integrates 6.0, fixes shadow shader compilation and type errors, restores loader ownership and 6.0 outline/cascade callers, adds migration alternatives, and changes game loading, disposal and texture accounting. Focused checks on individual revisions included 159 rendering, 93 API checker, 78 simulated XR, 30 physics entry-point and 270 migration tests. The engine README and skills checks passed at an intermediate revision. These results establish specific behaviors only. For every row below, retain the detailed acceptance probes and negative cases in §§4–7.

| Work | Remaining implementation and verification |
|---|---|
| WP00–01 | Reconcile all 798 identities and every child with the frozen review, working matrix and implemented code. Of 751 applicable rows, 220 were inherited and 531 needed work. Preserve the 47 boundaries. An earlier commit scan found code and test paths on 500 of 531 links. It missed browser-only tests. Recheck R187-042, 069, 327, 444–478 and 633 against the actual probes, then verify every applicable row with installed artifacts. |
| WP02–04 | Check direct, offscreen, worker, async, multiview and teardown paths, resource counts, culling and static/moving/skinned crowd scaling. Rebuild minimal consumer scenes. Profile frame CPU, readback, startup transfers and forest costs without changing the workload. |
| WP05–09 and WP20 | Verify material channel provenance, imported textures, exposure, HDRI, light/shadow behavior, formats and asset round-trips. Exercise mixed-material SSR roughness and temporal boundaries on both backends. Verify PMREM cache/disposal, volume slices, uploads and readback. Run both variants of parity-pmrem-environment and parity-render-target-formats browser specs. |
| WP10–12 | Verify each node and compute family through compilation and rendered outputs, mesh editing and geometry transforms, deformation, interpolation, retargeting and IK. Check installed consumers and negative cases across both shader backends. |
| WP13–16 | Run parity-array-camera and parity-stereo-camera specs with and without the -webgpu suffix, including all 120 frames. Verify controls, picking, math, helpers, audio scheduling and recovery. Run native headset, stereo presentation, controller/hand, haptic and device-loss checks on supported hardware. Simulated sessions leave XR open. |
| WP17 | M1 now counts 149 exact, 96 approximate, 14 none and zero pending. Preserve the existing 100 distinct ports, diagnostics, backups and idempotence. Verify the newly added offline model and compute alternatives with installed packages, real conversions and GPU arithmetic. Close C1 for migration and native XR, and recheck React lifecycle/hydration and TSL/compute. Keep the capability audit accurate. |
| WP18 | Rebuild every current game, example and app against the same packed SDK. Reconcile the pinned roster and additions. Complete F1–F8 on both backends and all eight required device groups. Recent fixes need reruns for FC, Hoops, Links, Iron Crown, Silt and Signal, Tidebound, Teleoperator, Strange Orbit, Heatsink, Dot Dash, Cross Hop, Roadster and Slingshot Siege. Recheck Bunker Zero readiness, audio/network errors, warmup, motion, interactions, monotonic growth and host disposal. A T4 run covers only its tested environment. |
| WP21–24 | Finish matched water, atmosphere, vegetation, character, cloth, skin, eye, hair and style-profile scenes. Freeze independent references and score B01–B10 masks, local fidelity, temporal motion, interactions, costs and negative controls. Retain raw images, arrays and explanations. Run visual validation and coverage against the complete ledger. |
| WP19 and release | Run §7 on one immutable candidate for all 25 packages. Refresh root and engine README, generated API, examples, recipes, skills, llms files, catalog digests, showcase pages and deployment docs for the actual version. Verify clean installs, imports, package contents, provenance, rollback and release notes. After qualification, publish and verify registry installs, deploy the games and docs to Cloudflare Pages, and check live routes separately. Keep 6.0 shipping independent. |

### Outstanding acceptance measurements

- **Production** — The last scored development run at `9d22793c1` passed P4, P5, D1, D2 and M1. P1 measured 7.9 ms against 5, P2 1.9 ms against 0.5, P3 730.9 ms against 500, and P6 272 s at 3.08× against 3×. Recheck separate mount timing and first-frame allocations. Obtain P7, Q1, Q2, D3 and E1 evidence, resolve C1 and complete T1 beyond the three measured scenes. T1 reported 43 of 122 rows favoring Three.js against a maximum of 30. Revalidate all 16 together.
- **Ambition** — W5 has partial source measurements. Finish W1–W4 timing, CPU, transfer and startup, W5 transitive source counts, W6–W8 authoring, integrated features and robustness, and W9–W12 preference, fidelity, repair and cross-device quality. Report every outcome under §7 with sample counts, raw data and limitations.
- **Finish** — Keep the four Phase A and six Phase B checks below open until individually supported. Preserve section 8 recovery rules. Archive the final gate, coverage, hardware, game, visual and release results under the same candidate identity. Report unsupported hardware and unmeasured outcomes explicitly.

## 1. Product outcome and decisions

A developer installing Aura3D should be able to port a supported r187 scene, retain its authored appearance and interactions, diagnose unsupported behavior and ship within measured hardware and download budgets. An agent should be able to build, inspect and repair the same scene using published APIs alone.

This PRD carries forward **all unfulfilled obligations** of the [engineering plan](docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md) and [ambition](docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION-AMBITION.md). The pinned contract below controls details such as individual probes, tolerances, platform exceptions, priorities and negative cases. Preserve the original requirements even when a summary below names only the highest-risk example.

- **Repair now** where current source or measurements demonstrate a failure. Start with WP09, WP17 and WP24.
- **Verify first** where a previous merge may already satisfy the requirement. Reproduce through the installed package, fix failures and retain passing work. Historical classifications alone cannot justify a rewrite.
- **Measure separately** where the ambition promises a competitive advantage. Report W1–W12 independently. A loss requires an honest result and follow-up diagnosis. It blocks the corresponding superiority claim. Full parity has its own gates.
- **6.1 is the planning target.** Preserve explicit 6.0 opt-outs and earlier documented compatibility paths. Derive release version and migration obligations from the actual published baseline and public-surface diff.

## 2. Baseline, scope and architecture

Audit pin [751be33c7a312de653df509ef78331d72a65b850](https://github.com/auraoneai/aura3d/tree/751be33c7a312de653df509ef78331d72a65b850) follows [PR #1414](https://github.com/auraoneai/aura3d/pull/1414) by 93 commits. [6.0.0](https://github.com/auraoneai/aura3d/releases/tag/v6.0.0) was the published GitHub release at audit. The pin includes later 6.0 defaults, quality recovery and first-frame changes. Recheck the execution base for newer fixes. Keep the audit pin and the candidate SHA distinct.

| Evidence at audit | Required action |
|---|---|
| [Frozen register](docs/comparisons/threejs-r187-parity/plan/source-audit.csv) has 301 equivalent, 364 weaker, 86 missing and 47 inapplicable rows | Preserve all 798 identities. Qualify the original 450 gaps, regression-test 301 and substantiate 47 exclusions. |
| [Working matrix](docs/comparisons/threejs-r187-parity/matrix.csv) has 333 equivalent, 347 weaker, 71 missing and 47 inapplicable | Verify 22 weaker→equivalent, 10 missing→equivalent and 5 missing→weaker transitions. The remaining 418 flags are a reconciliation queue. They do not measure implementation completion. |
| [Integration record](docs/comparisons/threejs-r187-parity/plan/WP01-INTEGRATION.md), [bundle second pass](docs/api/parity-bundle-size.md), #1419–#1458 and subsequent defaults exist | Reuse working implementations, historical comparisons and valid controls. Do not re-port superseded branches or count a mixed-SHA check as a clean run. |
| [Known limits](CHANGELOG.md#known-limits) include shared reflection roughness, temporal artifacts, baked AO overlap and shadow cost | Test mixed materials, fast motion, imported occlusion and sustained load under defaults and explicit overrides. |
| C1 flags four groups. M1 reports 37 exact, 205 approximate, 14 none and zero pending | Recompute from source. At least 105 approximate entries must leave that category at fixed scope. Prove transformations with behavioral fixtures. |
| Capture and coverage helpers exist. Candidate closure, full image scoring, physical device evidence and a complete W report were absent from the audited history | Retrieve any external reports and validate identity. Regenerate missing or incompatible evidence. The old software gate replay cannot predict current speed. |

### 6.0 code baseline and 6.1 engineering backlog

**Of the 450 originally unresolved requirements, 62 (13.8%) have the full requested behavior in source, 331 (73.6%) have part of it and 57 (12.7%) lack a usable implementation in the reviewed paths.** That leaves 388 original gaps needing engineering investigation or repair. Some of the 62 were already implemented when the plan was written. This is a snapshot of 6.0, so it gives no credit to a particular release for inherited work.

[Open the 798-row source review](docs/comparisons/threejs-r187-parity/plan/R187-6.0-source-review.csv). Each row includes a pinned code location, finding, next action, original requested behavior and acceptance probe. Use this file to dispatch repairs. Use the original register to preserve scope. Neither file substitutes for the installed-candidate closure ledger.

| Frozen cohort | Rows | Full in source | Partial | Missing | Full or partial |
|---|---:|---:|---:|---:|---:|
| Originally weaker | 364 | 51 | 303 | 10 | 354 |
| Originally missing | 86 | 11 | 28 | 47 | 39 |
| Original backlog subtotal | 450 | 62 | 331 | 57 | 393 (87.3%) |
| Originally equivalent | 301 | 158 | 142 | 1 | 300 |
| All applicable | 751 | 220 (29.3%) | 473 (63.0%) | 58 (7.7%) | 693 (92.3%) |

**Counting rule.** Compare each capability to the register’s requested change and behavioral probe using source at the audit pin. Count one full row only when the reviewed implementation appears to cover the entire requested behavior. Partial means useful behavior exists with a specific gap. Missing means the requested behavior lacked a usable path in this review. A link points to the relevant implementation or nearest boundary. Absence findings can be overturned by a working equivalent. Reproduce them before adding APIs. No fractional weights or estimates of developer hours. The 25 WPs overlap and several have no standalone capability rows. Hardware acceptance, field findings and W1–W12 remain separate obligations with no combined percentage.

**Reconciliation.** The working matrix understates 46 rows with full source implementations among its 418 flags. Conversely, 159 of its 333 equivalent rows fall short of the expanded engineering contract. That yields 333 − 159 + 46 = 220. A partial finding on a formerly equivalent row can reflect a stronger requirement. It does not establish a regression. Preserve all 47 original NA rows outside the percentage. Of these, 23 were treated as exclusions or overlaps, seven have full related behavior, ten have partial behavior and seven have no located implementation. Resolve those 17 partial or missing obligations against their owning WPs without silently discarding or double counting them.

### Work to dispatch

1. **Retain and prove 220 full rows.** Run their probes before changing code. R187-131 already [caches wireframe topology and shares deformed streams](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/packages/rendering/src/geometry/WireframeGeometry.ts#L68-L87). R187-719 already [keeps the last sample at repeated times](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/packages/math/src/Interpolant.ts#L293-L309). Verify deformation and interpolation through installed consumers.
2. **Extend 473 partial rows.** Assign the missing behavior in the review to its module owner. For R187-056, [WebGPU readback rejects nonzero mips](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/packages/rendering/src/WebGPUDevice.ts#L3124). For R187-695, [the hull outline rejects skinned and morphed geometry](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/packages/addons/src/effects/OutlineOutput.ts#L114). Test mapped mip contents and independently replay the 30 deformation frames.
3. **Resolve 58 missing rows.** Start with WP10 and WP11, which together account for 27. R187-779’s [debug adapter consumes the solverless world](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/packages/debug/src/PhysicsDebugAdapter.ts#L1-L36). Verify a live Rapier binding with rotated and removed bodies before accepting a substitute. Reclassify only with code and test evidence.
4. **Close requirements outside the row count.** Preserve [render-target restoration](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/packages/rendering/src/RenderGraph.ts#L76-L100), [water absorption and sun response](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/packages/rendering/src/world/water/WaterMaterial.ts#L283-L291) and [look diagnostics](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/packages/engine/src/agent-api/looks/lookReport.ts#L67-L90). Complete per-view lifetime checks, shared medium integration and reversible repairs. The [90-frame governor](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/packages/rendering/src/quality/RuntimeQualityGovernor.ts#L231-L235) [decides on a trimmed mean](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/packages/rendering/src/quality/RuntimeQualityGovernor.ts#L364-L375) despite its p95 option. Implement the specified 120-frame p95 policy as a distinct compatible path and compare both on identical traces. [Capture hashing](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/tools/bench-vs-threejs/visual/capture.mjs#L6-L12) still needs semantic scoring and validation.

### Applicable requirements by original owner

| Work package | Applicable | Full | Partial | Missing | Full share |
|---|---:|---:|---:|---:|---:|
| WP02 | 28 | 8 | 20 | 0 | 28.6% |
| WP03 | 4 | 0 | 4 | 0 | 0.0% |
| WP05 | 66 | 10 | 50 | 6 | 15.2% |
| WP06 | 69 | 12 | 52 | 5 | 17.4% |
| WP07 | 129 | 36 | 88 | 5 | 27.9% |
| WP08 | 44 | 6 | 34 | 4 | 13.6% |
| WP09 | 60 | 6 | 50 | 4 | 10.0% |
| WP10 | 50 | 1 | 35 | 14 | 2.0% |
| WP11 | 154 | 68 | 73 | 13 | 44.2% |
| WP12 | 31 | 19 | 11 | 1 | 61.3% |
| WP13 | 21 | 10 | 10 | 1 | 47.6% |
| WP14 | 68 | 35 | 32 | 1 | 51.5% |
| WP15 | 5 | 5 | 0 | 0 | 100.0% |
| WP16 | 22 | 4 | 14 | 4 | 18.2% |
| Total | 751 | 220 | 473 | 58 | 29.3% |

Counts reflect only directly assigned applicable rows. For example, WP15 still requires actual browser audio qualification. WP17 has no directly assigned applicable row and still owns migration, React, documentation and public API requirements.

## 3. Candidate and evidence contracts

Use [the pinned brief](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L421-L1137), [450-row backlog](docs/comparisons/threejs-r187-parity/plan/PR-1414-COMPLETE-CAPABILITY-BACKLOG.md) and source register together. Source register blob `5bfaa50626648c995b9cfd9ca5a0bcc7707924fe` describes original matrix blob `722b2ead64ce4e7f3eb651307b0801ada8e1589b`. Pin comparator `three@0.187.0` to the isolated comparison harness. Only Aura3D renders the product.

1. Read `frozenInventory()` in `tools/bench-vs-threejs/visual/coverage.mjs`. Preserve R187-001…798 and original field values. Import every register finding, change, test, fixture, measure, dependency and owner. Expand families into independently testable children using the five linked probe catalogs below. Give non-row requirements stable keys derived from WP and pinned source heading or line. Include effects, field reports, deployment and recovery requirements. Reject missing or duplicate mappings.
2. Persist expected children and required backend/platform cells in `tools/bench-vs-threejs/visual/requirements.json` before results. Store run output under `evidence/vs-threejs/<full-sha>/`. Use the existing candidate plan, lockfile digest, sorted archive-set digest and comparator identity. Recompute them on read. Preserve failed runs under unique run IDs.
3. Seed `closure.json` once with `seedLedger`. Complete each row with requirement, workPackage, owner, publicApi, implementationCommit, testIds, documentation, migration, children and evidence. Accept only `existing-verified`, `implemented-verified` or `audit-corrected` per validator. Keep `unresolved` until proof exists. Preserve original NA status with a pinned applicability rationale and tested boundary. Represent justified corrections with original interpretation, corrected behavior and upstream proof. Never use unsupported as a substitute for missing functionality.
4. Store raw input, fixture hash, command, browser, OS, GPU, driver, viewport, quality, timestamp, backend, platform, test ID, output and artifact hashes per cell. Check bytes, candidate and semantic result. A required untested cell stays open. Record unsupported optional cells with a capability probe and reason.
5. Use the following additional artifact shape for visual results and public claims. Keep the existing coverage schema intact. No service endpoint or database change is needed.

```ts
type Result = {
  id: string
  candidate: string
  comparator: "0.187.0"
  manifestSha256: string
  cell: string
  arm: string
  runId: string
  metric: string
  units: string
  threshold: string
  value: number | null
  interval95?: [number, number]
  status: "pass" | "fail" | "unmeasured" | "unsupported"
  reason?: string
  artifacts: Array<{ path: string, sha256: string }>
}
```

Reject unknown IDs, nonfinite measurements, missing units, duplicate samples, unbound paths, stale candidate hashes and empty successful results. Require a reason for every non-pass. Provide machine-readable failures with the requirement, cell, expected value, observed value and rerun command.

## 4. File ownership and changes

Paths are repository-relative. **V** means `tools/bench-vs-threejs/visual/`, **E** means `packages/engine/src/agent-api/` and **R** means `packages/rendering/src/`. The original register supplies row-specific implementation anchors beyond these shared files. Resolve moved symbols at the execution SHA and materialize a file-to-owner map before dispatch. Give each shared file one writer. Route changes from dependent packages through that writer.

| Owner | Action and path | Implementation |
|---|---|---|
| WP00 | Extend V/coverage.mjs and tests/unit/bench-vs-threejs/coverage.test.ts. Create V/requirements.json | Extend validateCoverage for the pinned child inventory, supporting artifacts and lossless identity checks. |
| WP01 | Read plan/WP01-INTEGRATION.md and Git ancestry. Create candidate integration.json | Record inherited, superseded, missing and recovered changes with SHAs and regression tests. |
| WP02 | Modify E/app/createAuraAppCore.ts and E/app/routeState.ts where probes fail | Bind markRouteReady, markRouteError and releaseRouteState to complete frames and teardown. |
| WP03 | Extend tests/browser/frame-cost.spec.ts and the register’s draw, culling and upload paths | Isolate CPU, GPU, allocation, submission, scaling and unchanged-write measurements. |
| WP04 | Extend tools/packed-consumer-check/r187-esbuild.ts and r187-cube-browser.ts | Generate the seven consumers and account for deferred network and initialization work. |
| WP05–WP08, WP10–WP16 | Modify only failing register anchors and their corresponding unit and browser suites | Use the owner in the inventory table. WP05 owns E/compiler/textures.ts, WP10 owns R/program/ShaderGraphCompiler.ts. WP20 owns shared attachments. |
| WP09 | Modify E/postBridge.ts, E/compiler/postprocess.ts, R/post/shaders/ssr.glsl.ts, R/post/shaders/ssr.wgsl.ts and R/webgpu/WebGPUTemporal.ts | Wire createRootPostPipeline and webgpuDepthStagesMissing to actual supported paths. Test single-sample and MSAA shader variants. |
| WP17 | Modify packages/aura3d-cli/src/migrate-three/mappings.ts, tests/fixtures/migrate-three/{cases.mjs,cases.extra.mjs,cases.math.mjs,generate.mjs,goldens.json}, tests/unit/aura3d-cli/migrate-three/ and docs/comparisons/aura3d-capability-audit.md | Implement conversions, regenerate pinned goldens, verify consumers and reconcile classifications. Own matrix.csv after verification. |
| WP18 | Extend tests/browser/bench-vs-threejs.spec.ts. Create tests/browser/r187-route-lifecycle.spec.ts | Discover all routes, record device identity and replay startup, interaction and disposal. |
| WP19 | Extend tools/bench-vs-threejs/gate.mjs, required-targets.json and tests/unit/bench-vs-threejs/gate.test.ts | Retain 16 mandatory targets. Aggregate expanded qualification separately, fail closed and keep W outcomes independent. Own release notes and generated references. |
| WP20 | Modify shared resource producers and pass bindings under R/ as identified by renderer probes | Supply material, motion, history, depth and color data with explicit lifetime and cost. |
| WP21–WP22 | Create V/fixtures/B03–B05 and B07 under WP21, B06 and B08 under WP22 | Build original reusable environments, effects, deformation and stylization controls. Runtime fixes go through the owning renderer or asset package. |
| WP23 | Modify E/app/visualDefaults.ts, E/looks/lookReport.ts and tests/unit/engine/visual-defaults-6.test.ts | Preserve resolveVisualDefaults precedence, expose effective choices through visualDefaultsReport and provide actionable createLookReport repairs. |
| WP24 | Create V/manifest.json, V/score.mjs, V/validate.mjs and V/fixtures/B01, B02, B09, B10. Extend V/capture.mjs, tools/bench-vs-threejs/harness/{extract,tally}.mjs and tests/unit/tools/visual-manifest.test.ts | Bind all ten scenes, isolate arms, validate each frame and compute paired scores. Own benchmark source examples and claim reporting. |

No planned deletions. Preserve historical evidence and original instructions.

## 5. Execution sequence and work-package acceptance

Start the inventory and comparison harness in parallel. Reproduce B02, F1 and a cold transient-light frame before altering shaders. Implement independent repairs while collecting evidence. Integrate shared resources before final material and temporal tests. Package once per candidate and fan out qualification against those exact archives. Each linked WP includes all its pinned subrequirements.

### Wave 1 — Establish the expected behavior

- **[WP00](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L425-L446)** — Join the [001–169](docs/comparisons/threejs-r187-parity/plan/R187-001-169.md), [170–373](docs/comparisons/threejs-r187-parity/plan/R187-170-373.md), [374–541](docs/comparisons/threejs-r187-parity/plan/R187-374-541.md), [542–715](docs/comparisons/threejs-r187-parity/plan/R187-542-715.md) and [716–798](docs/comparisons/threejs-r187-parity/plan/R187-716-798.md) probe catalogs to the register. Emit counts by disposition and owner. Fail on lost children, unexplained exclusions, unsupported required cells or mismatched artifacts.
- **[WP01](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L447-L456)** — Compare the integrated work with the audited baseline and surviving branch evidence. Reproduce inherited fixes including the model-actor split, lazy clone, HDR orientation, derivatives and cube-camera capture. Port only proven omissions. Keep rollback references for each adopted change.
- **[WP24](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L962-L967)** — Freeze scene manifests, assets, matched recipes, masks, reference generators and sampling rules before viewing results. Pair Aura and comparator loaders with independent analytic or converged references. Reject mismatched workloads. Verify PNG bytes, ordered timings, frame IDs, masks, camera state, graph hashes and motion sequences. Extend tests with a valid PNG of the wrong scene, corrupt bytes, duplicated frames, missing arms, invalid timestamps and stale identity. A blank but correctly hashed image must fail scoring.

### Wave 2 — Runtime, correctness and cost

- **[WP02](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L457-L492)** — Exercise direct, offscreen, multiview, worker and async paths. Preflight all required draws before presenting. Handle cold shaders, new lights, eviction, cancellation, context loss and recovery without omitted actors. Test stable handles, explicit disposal, failed subpasses and two independent apps. Capture intended versus executed draws.
- **[WP20](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L916-L930)** — Resolve authored surface state and channel provenance once. Key attachment leases by device generation, app, eye, subview, role, dimensions, format, samples and revision. Alias only after last use. Normalize eye depth and motion conventions. Reset history on discontinuity. Implement or complete app.diagnostics() and inspectFrame() outputs. Exercise tests/browser/view-resource-plan.spec.ts with two apps, two cameras, mirror, two pools and 100 resize/remount cycles. Force attachment limits and compare fallback output.
- **[WP03](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L493-L506)** — Measure static, moving, skinned and edited crowds with equivalent visibility and lights. Eliminate unchanged uploads and hot-loop allocations. Verify shadow and camera culling, batch boundaries, per-frame CPU/GPU distributions, memory plateaus, origin rebasing, scale curves and the separate eight-draw forest control.
- **[WP04](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L507-L522)** — Build minimal WebGL2 cube, PBR shadows, decoded glTF, HDR environment, post, physics/game and WebGPU compute consumers. Pin build tools and compression. Account for initial and full-session JS, WASM, assets, requests, parsing, evaluation and first useful frame. Exclude unused optional systems from the minimal graph. Keep minimal compressed JS plus WASM at most 2× the matched consumer for parity. Freeze other budgets before optimization and preserve stricter limits. Track movement toward 5.7.2 from the documented 5.8 exception.
- **[WP05](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L523-L554)** — Compare authored and imported metalness-only roughness, texture transforms, color space, alpha, normal basis, displacement, clearcoat, anisotropy, iridescence, attenuation, transmission and dispersion. Verify actual pixels and physical units through both backends. Validate the watch, gemstone, stripe card and thick glass separately from grading.
- **[WP06](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L555-L586)** — Verify URL and typed HDRI equivalence, orientation, exposure, IBL, light decay, custom shadow bounds, cascade stability, local shadow visibility and area-light response. Run F1 and F3–F6 with measured face and tap counts.
- **[WP07](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L587-L642)** — Round-trip each applicable format and extension from the register. Include compressed and animated glTF, KTX2, Meshopt, COLLADA, HDR axes, external URLs and export. Check decoded channels, skin and morph state, visible materials and scene hierarchy. Test malformed input, decoder failures, cancellation and resource cleanup.
- **[WP08](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L643-L668)** — Verify sampler modes, mips, layers, copies, readback, render-target state, precision, PMREM and off-center cube probes. Compare HDR and final display values. Exercise NPOT, resize, loss, disposal and invalid format combinations.
- **[WP09](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L669-L696)** — Write per-pixel material inputs through WP20 and consume them in both SSR shaders including MSAA. Vary metalness and roughness independently in adjacent regions. Test Fresnel, thickness, hit confidence, filtered hits, invalid history, probe and planar fallback. Preserve the explicit fallback diagnostic where inputs are genuinely unavailable. Complete the WebGPU public TAA path using validateWebGPUTemporalInputs and webgpuTaaResolveUniforms. Remove the missing-stage report only for executed paths. Cover AO, indirect light, custom passes, motion blur, DoF, outlines, transparency, stereo, temporal upscaling and all remaining chain probes.
- **[WP10](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L697-L712)** — Expand shader-node families into individual semantic tests. Compile GLSL and WGSL, verify derivatives, resources, extension hooks, storage access, direct and indirect compute, synchronization and readback. Reject unsupported operations explicitly. Compare results with CPU references and preserve public graph extensibility.
- **[WP11](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L713-L768)** — Verify mesh editing, indexing, curves, primitive compilation, transforms, negative scales, sorting, LOD, picking and instance updates. Align water CPU queries and shader displacement, flow direction and bounded immersion before WP21.
- **[WP12](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L769-L791)** — Test clips, blending, interpolation, retargeting, constraints, IK, eight-weight deformation, morph colors, normals and animated bounds. Run negative-scale, paused, seek and remount cases. Check B06 foot plants and facial landmarks.
- **[WP13](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L792-L803)** — Exercise all shipped controls with mouse, touch and keyboard, projection changes, orthographic and multi-camera views, drag ownership, pointer capture, cancellation and cleanup. Check selected IDs and camera transforms.
- **[WP14](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L804-L825)** — Compare math and helper behavior on degenerate inputs, precision boundaries, coordinate conversions, frusta, curves and geometry utilities. Verify visual helper placement and release of debug resources.
- **[WP15](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L826-L843)** — Verify context substitution, routing, spatialization, Doppler, scheduling, suspension, autoplay denial, user-gesture recovery and disposal with real browser policies. Prevent duplicate playback or leaked listeners after remount.
- **[WP16](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L844-L869)** — Verify physical stereo, reference spaces, controller and hand models, haptics where supported, hit tests, planes, depth, lighting and AR lifecycle. Handle denied capabilities, tracking loss and session end. Keep emulator results separately labeled.

### Wave 3 — Integrated scenes, agent behavior and migration

- **[WP21](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L931-L942)** — Bind water, sky, cloud, atmosphere, vegetation, particles and weather to consistent environment, depth, lighting and time. Preserve the cheaper tier. Compare shore foam, caustics, submerged attenuation, wind, occlusion, flare and seeded effects in B03–B05 and B07.
- **[WP22](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L943-L952)** — Combine skin, eyes, hair, cloth, facial animation, cutout shadows and motion. Verify stylized ramps, ink, hatching, selection and ungraded HUD during animation in B06 and B08. Require the installed consumer to reproduce each look.
- **[WP23](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L953-L961)** — Supply versioned studio, interior, daylight, portrait, cinematic and illustrated profiles. Frame unlit assets from animated bounds. Detect clipping, wrong tangent signs, lost IBL, missing geometry, double transfer, baked AO overlap and ineffective controls. Emit a precise repair, preserve authored overrides and compare repaired output against clean controls. Exercise sustained overload and recovery with the original 120-frame p95 policy.
- **[WP17](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L870-L887)** — Resolve all four C1 groups including React StrictMode lifecycle, hydration and async asset cleanup. Pin migration references to r187 while retaining versioned older fixtures. Replace approximations with executable mappings, explicit safe diagnostics and verified alternatives. Test idempotence, imports, types and output equivalence on 100 distinct ports. Preserve source before rewrites. Synchronize examples, references, agent recipes, skills and public exports. Simplify the actual public authoring path for W5 without hiding code in shared helpers.

### Wave 4 — Production qualification

- **[WP18](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L888-L901)** — Rebuild the full current game, example and application inventory. Reconcile the 36 pinned games including Tidebound against additions, removals and renames. Test WebGL2 throughout supported cells and WebGPU where available across Apple Silicon, Windows integrated and discrete GPUs, Adreno, Mali, iPhone/iPad Safari and supported physical XR. Record adapters, drivers, browser versions, capabilities, thermal state and fallback. Replay six benchmark scenarios, P7, all required routes, controlled repeated disposal and sustained soak workloads. Compare memory after warm-up and fail unexplained growth.
- **[WP19](https://github.com/auraoneai/aura3d/blob/751be33c7a312de653df509ef78331d72a65b850/docs/comparisons/threejs-r187-parity/plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md#L902-L915)** — Verify clean tarballs with no workspace aliases, undeclared dependencies or comparator runtime. Check types, side effects, worker/decoder URLs, subpath builds, licensing, provenance, digests, public API diff, compatibility shims and rollback. Aggregate all required gates and produce a traceable release summary. Requalify changed candidates. Preserve previous coherent package, descriptors and asset manifest for rollback.

## 6. User-visible behavior and field regressions

A loading scene holds the last complete frame or shows explicit loading until a complete frame exists. Timeout and failed assets surface actionable errors. Empty scenes stay valid. A permission denial keeps nondependent features usable. Report requested, resolved and executed paths plus fallback reasons. User settings override automatic defaults. Never silently substitute a backend or mark readiness over missing geometry.

| ID | Required reproduction and acceptance |
|---|---|
| F1 | Compare Bunker Zero and Heatsink typed versus URL HDRI on identical radiance and chrome cards. Reject malformed inputs. Preserve the key light after retuning. |
| F2 | Reproduce the T4 mount issue separately. Exercise first special, eviction, reduced motion and concurrent capture for 240 frames with zero missing actor pixels. Replace tests accepting skipped draws. |
| F3 | Compare 9, 20 and 48 taps with one, two and four matched lights. Meet B04 and keep penumbra width within 1 px of the quality control. |
| F4 | Place a caster per octant and isolate each face. Include seam overlap and submit no clean static cube again. |
| F5 | Replay the split road across material families with a moving camera. Verify sun contact hardening and local visibility independently. |
| F6 | Measure shadow face cost for qualified and unqualified spot-key overrides. Verify the genre exception against the actual budget. |
| F7 | Profile Cross Hop in isolation. Match visibility, animation and draw workload. Require zero unchanged writes and matched B09 speed. |
| F8 | Verify each route’s real first frame, interaction, autoplay, motion masks, request success, exceptions and teardown. Correlate Bunker Zero startup diagnostics with pixels and both route-ready markers. |

Retain before and after captures, fix SHA, test ID, command, device and native evidence for every finding. Include all high-risk paired toggles and combined shots from the original effect register. Report automatic quality changes with their cost and visible effect.

## 7. Verification and acceptance

### Focused checks performed on the 6.0 source

The following eight unit suites passed 165 tests during this review. These cover selected behavior and validator mechanics. The SSR suite also preserves a known limitation by testing the shared roughness warning. No new physical GPU, XR or installed-package qualification is implied.

```sh
node_modules/.bin/vitest run --maxWorkers=2 tests/unit/math/parity-interpolants.test.ts tests/unit/materials/material-wireframe.test.ts tests/unit/agent-api/look-report.test.ts tests/unit/engine/visual-defaults-6.test.ts tests/unit/bench-vs-threejs/coverage.test.ts tests/unit/bench-vs-threejs/gate.test.ts tests/unit/gu47/e6/ssr-roughness-gate.test.ts tests/unit/rendering/native-webgpu-ssr.test.ts
```

### Phase A — CODE_COMPLETE_GO

- [ ] All 25 packages have implemented behaviors or inherited implementations with focused regression tests. Every original row and child has a test assignment. Production paths contain no stubbed fixes.
- [ ] Unit cases reject altered identities, missing cells, incomplete options, skipped draws, invalid chronology, absent references and attempted narrowing of mandatory targets.
- [ ] C1 reaches zero. M1 reaches ≤100 approximate, ≤20 none and zero pending with verified routes. Negative migration fixtures preserve unsupported source and explain the remedy.
- [ ] Typecheck, lint, focused suites and generated surface checks pass. Extend the commands to all changed modules. After two unsuccessful fixes for the same failure, isolate the cause and record the exact repro before changing approach.

Use the repository runner for heavy checks, builds and browser execution. Run these commands from the repository root in the appropriate remote job.

```sh
pnpm typecheck
pnpm exec eslint packages/aura3d-cli/src/migrate-three packages/engine/src/agent-api/postBridge.ts packages/rendering/src/post/shaders/ssr.glsl.ts packages/rendering/src/post/shaders/ssr.wgsl.ts tools/bench-vs-threejs/visual tools/bench-vs-threejs/gate.mjs
pnpm exec vitest run --maxWorkers=2 tests/unit/aura3d-cli/migrate-three tests/unit/gu47/e6/ssr-roughness-gate.test.ts tests/unit/gu47/ec/ssr.test.ts tests/unit/rendering/native-webgpu-ssr.test.ts tests/unit/engine/visual-defaults-6.test.ts tests/unit/bench-vs-threejs tests/unit/tools/visual-manifest.test.ts
pnpm verify:imports
pnpm check:skills
```

### Phase B — Candidate acceptance and release evidence

Run qualification against one immutable packed candidate. Use tools/remote-acr/run.sh for repository jobs and real hardware for physical cells. Supply CANDIDATE_PLAN, SOFTWARE, GPU, STATIC and EXTRA from that candidate’s recorded outputs. Run coverage after populating the ledger. Preserve command exit codes.

```sh
set -eu
SHA=$(git rev-parse HEAD)
OUT="evidence/vs-threejs/$SHA"
pnpm pack:check --r187-esbuild
pnpm verify:npm-release
pnpm check:release
node tools/bench-vs-threejs/visual/coverage.mjs --ledger "$OUT/closure.json" --requirements tools/bench-vs-threejs/visual/requirements.json --candidate-plan "$CANDIDATE_PLAN"
node tools/bench-vs-threejs/gate.mjs --candidate "$SHA" --results "$SOFTWARE" --gpu-results "$GPU" --static "$STATIC" --extra "$EXTRA" --json "$OUT/gate.json"
```

- [ ] **Inventory** — 798 unique rows, 450 original gap dispositions with complete children, 301 regressions, 47 evidenced boundaries and zero unresolved applicable requirements.
- [ ] **Production** — All 16 mandatory gate targets pass, including E1 candidate identity. Preserve the additional resource, hardware, allocation, scale, lifetime, fidelity and budget requirements below. Missing evidence fails qualification.
- [ ] **Applications** — F1–F8 and the entire current roster pass with clean consumer evidence, all required physical device cells and reproducible lifecycle results.
- [ ] **Visuals** — WP20–WP24 and B01–B10 meet all masks, timings, interactions, matched workloads and independent reference criteria. Retain raw arrays, images and failure explanations.
- [ ] **Release** — Retain tarballs, hashes, compatibility and migration report, benchmarks, documentation, provenance, rollback pair and candidate-specific evidence index. Link the final change description to inherited work, new fixes and any limitations. For an actual rollout, verify installed published versions and deployed route behavior separately.
- [ ] **Ambition** — Report every W target with its protocol, sample counts, raw evidence and outcome. Identify unmeasured results explicitly and keep them open. Publish a superiority claim only for a demonstrated win.

### Minimum benchmark gates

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

### Visual fixtures and local thresholds


1. Use audited-main assets where specified, otherwise build the described original fixtures once and share their bytes. Hash scene, textures, decoder versions, environment, clip, camera matrices, code, seed, quality and reference frames. Record license and transformations. Use meters, Y up, right-handed world, origin at subject base, camera looking at subject center unless specified. Orbit starts at +Z toward +X. Pin vertical FOV, near 0.05 m, far 500 m unless noted. Bake per-frame transforms to JSON at 60 Hz. Seed PCG32 with 1414, stream 187. Use identical visibility, poses, UVs, LOD, alpha coverage, clipping, materials, light shapes, intensities and shadow resolutions.
2. Use linear sRGB working space, D65 white, 18% grey reference, EV offset zero, common neutral transform and single sRGB output. Use identical 2048×1024 linear radiance sky with labeled cardinal patches and a 1° sun at 35° elevation, 45° azimuth, 10 klux directional equivalent for daylight. Disable disk contribution to direct lighting when using a separate sun. Studio uses neutral room radiance, 2 × 1 m rectangular key at (−2,3,2), 1,000 cd/m², fill at (2,2,1) at one quarter and a 0.25 × 2 m white rim behind. Freeze maps, PMREM resolution, filtering and light units. Use matched 2048 shadow maps, 4× MSAA where supported for spatial trials and single sample for temporal trials. Run default, matched and feature-isolation variants separately. Include comparator core, declared add-on and custom arms where necessary. Reject a comparison when the effective work differs.
3. Use desktop 1920×1080 DPR 1 and mobile 390×844 DPR 2 at native drawable resolution. Add a 1280×720 low-tier cell and lock render scale to one for native trials. Use 240-frame loops. At frames 0/60/120/180/239 acquire lossless final and intermediate outputs. Capture **every** frame for temporal analysis. In a second loop inject a cut at 120 and resize at 180. Preserve exact timestamps for both arms. Compare against analytic controls and a common offline converged reference where physically defined, doubling samples from 512 until ROI mean changes under 0.5% twice. Use deterministic authored targets for stylized shots. Never grade against the candidate itself.
4. Build masks from shared projected IDs, crop two pixels inward for interior comparisons, measure boundaries independently in a ±3 px band. Fail empty or missing masks. Require each named interior ROI SSIM ≥0.97 on display luma (11×11 Gaussian σ1.5), median CIEDE2000 ≤2 and p95 ≤5 in D65 Lab, p95 linear relative error ≤5% above 0.1 reference luminance, absolute error ≤0.005 below it and silhouette IoU ≥0.99 on matched deterministic controls. For stochastic effects use 16 common seeds and compare mean radiance plus variance and coverage. Score artistic defaults separately under W9. Report comparator error against the same target. A known reference defect requires a documented oracle correction applied to both arms.
5. Warp static visible pixels by ground-truth motion. Compute temporal residual as the frame difference of candidate-minus-reference after warp. Require p95 absolute residual ≤3/255, newly exposed pixels within 5/255 in two frames, no pre-cut history in the first reset frame, no NaNs or missing required draws. Report disocclusion, fine foliage, specular shimmer, ghost-trail length and dropped/held frames independently. One good frame cannot offset a failed sequence.
6. Run five independently restarted AB/BA pairs per cell, alternating first arm with the seed. For each cold load use cleared caches at 20 Mbit/s, 40 ms RTT, zero loss. Separate warm-cache results. Time first draw and first **useful** frame, defined as all mandatory subjects visible at the requested quality, required maps ready and input acknowledged. Warm 120 frames, then measure 600 per load without screenshots. Include compilation, uploads and stalls in cold results. Record raw runs including failures. Log CPU wall, task time, allocation sampling, GC, pipeline compile time and variant count. Use delayed disjoint-checked GL timer queries or WebGPU timestamp queries, OS GPU utilization and process/device memory plus an allocation ledger. Never derive GPU duration from rAF. A missing timer requires equivalent hardware tooling or remains unmeasured.
7. For each scene report median, p95, p99, boot bytes and requests, all pass draws, visible triangles, GPU peak and steady MiB, CPU heap and allocations, artist steps, handwritten lines and tokens, imports, custom shader lines, time to first valid result and repairs. Use the existing D1 counting rules, include all scenario-specific helpers and report any prebuilt content separately. For each matched cell require median frame no slower, p95 ≤1.05× comparator, p99 ≤1.10×, peak memory and first useful frame ≤1.10×, no extra visible omissions and no increase in authored tokens. Profile any higher draw count by pass. Target desktop p95 ≤16.67 ms and mobile ≤33.33 ms at the declared tier, p99 ≤2× target, and no sustained drift above 5% over a 30-minute soak after warmup. Preserve all stricter legacy thresholds. Provide capacity curves for stress cases beyond the base workloads.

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

### Competitive outcomes

At the pin, hello-cube uses 12 versus 16 source lines and shader-water uses 71 versus 86. With those controls unchanged W5 requires at most 8 and 43 respectively. Use the real tokenizer. Keep the four-scene line and token test separate from the absolute D1 and D2 gates.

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

Pre-register the five P7 fixtures as pbr-viewer, forest, skinned-character, game-loop and shader-water. The cube is a separate sixth control. Keep W1 matched to the existing MSAA arm. Report no-MSAA and GPU-native comparisons separately. Reject a faster result produced by silently removing shadows, triangles, post effects or resolution. Count all first-use and delayed dependencies. W7 requires a public packed recipe and an equivalent capability check of the comparator’s declared distribution. W8 is a reliability requirement. Neither alone proves universal preference.

For W5–6 and W11 create ten tasks per B scene, stratified across creation, change, debugging and porting. Hold out these prompts from recipe tuning. Freeze a model build, seed list, temperature zero, 32k context, 8k output per attempt, one repair after first attempt and identical wall-clock allowance. Randomize arm order and reset context. Supply the same fixture manifest and only that arm’s published documentation in its run. Repeat with equal-size curated docs as a sensitivity test. Compile and run in a clean consumer, replay input and check images, behavior, accessibility, warnings and performance. Report first-pass and repaired success separately, include every timeout in the denominator and retain generated source and diagnostics. Require the existing ≥95/100 compile-and-run floor, W6 improvement in **percentage points**, ≥90/100 full visual and interaction passes and zero invented APIs among accepted outputs. Keep the separate 100-port migration suite. Do not reuse a solved example as a held-out task.

Publish a claim ledger with metric, comparator scope, commits, device list, sample and failure counts, confidence interval, artifacts and expiration on any relevant change. A visual preference win requires W9, objective quality requires W10, a scoped speed claim requires W1 or the named equivalent metric, and the full preferred-engine statement requires all twelve with the parity contract. A survey is comparative evidence, never a manual release signature. Missing superiority evidence leaves the corresponding claim unavailable.

## 8. Boundaries and recovery

Keep the r187 denominator fixed. Later upstream releases, arbitrary third-party plug-ins, syntax identity and unrelated game redesigns are separate work. Use the ambition’s illustrative product, environment, game and storytelling examples as behavior tests. Avoid inventing public APIs to match sample prose.

A missing device or inaccessible artifact remains unverified. A measured failure stays failed until reproduced and fixed. Preserve negative evidence. On regression restore the last compatible package and asset set together, invalidate affected caches and replay the failing case plus neighboring controls. Keep code completion, candidate qualification, publication, deployed behavior and competitive wins separately visible.
