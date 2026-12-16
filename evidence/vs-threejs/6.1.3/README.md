# Aura3D 6.1.3 Verification Evidence vs Three.js 0.187.0

This directory archives the consolidated, human-readable verification receipts for **Aura3D 6.1.3** compared against **Three.js 0.187.0** (`comparatorSha: 7e89746a687bb88271253698fa108b1dd59825d0`).

## Provenance & Commit Lineage

| Milestone | Git SHA | Scope of Archived Receipts |
| --- | --- | --- |
| Feature & parity baseline (Wave 1–3) | `8bf5ddc769560b7c25b929a807b02dcc3ceb0b15` | `w3-cube-download.json`, `w7-batteries-included.json`, `w8-robustness.json`, `w11-diagnosis-repair-summary.json`, `ambition-report-8bf5ddc7.json`, `nvidia-l4-wave3-summary.json` (pre-Wave-4 fix NVIDIA L4 baseline + Blender Cycles OptiX `B02`/`B03` Phase-1 convergence) |
| Clean `fullSurface.d.ts` + source-size receipt | `96c9b8e244ab2d3389d1e57b78afd5fc18f2e18d` | `w5-source-size.json` (`W5` committed clean-tree source size across 4 scene pairs) |
| Wave-4 hardware, showcase & packed-consumer verification | `ef953286b43acfa829e33ba5a30b65e0cf743ef9` | `acr-software-gl-gate.json`, `m4-max-metal-webgl2.md`, `apple-silicon.json`, `packed-consumer-summary.json`, `showcases-webgpu.json` |
| Final `6.1.3` release-prep & local verification fixes (on top of `ef953286b`) | `e9f857da1` -> final `6.1.3` commit | `sampleCount === 1` TAA guard (`postprocess.ts`, `renderInput.ts`), `Renderer.ts` async `ensureTemporalHistory()` await + sync defer, `IdentityInstanceBinding.ts` WebGPU `nativeInputs` check, `ObjectMotionPass.ts` per-device cached background triangle geometry (`0` steady-frame GPU allocs on `effects=1`), `cycles_render.py` `trim_mat` Base Color link restoration (`B01`/`B10`), `run-cycles-gcp.sh` tarball staging, `frame-cost.spec.ts` + `xr-stereo-presentation.spec.ts` fixes (`5/5` green), and `12/12` Apple M4 Max Metal WebGPU + `24/24` WebGL2 PASS (`webgpuAvailable: true`) |

## Archived Receipt Index

| File | Commit | Summary |
| --- | --- | --- |
| [`packed-consumer-summary.json`](./packed-consumer-summary.json) | `ef953286b` | Packed npm consumer checks (`fullSurfaceBadPathsCount: 0`, `public-api-contract` `316/316` applicable React 18/19 `NodeNext`+`Bundler` checks PASS, esbuild `cube` startup `34.87 KB gz`, `6` requests, `0 B` WASM) |
| [`m4-max-metal-webgl2.md`](./m4-max-metal-webgl2.md) | `ef953286b` | Real-GPU WebGL2 benchmark on Apple M4 Max (Metal 4, ANGLE Metal, HeadlessChrome 159): `24/24` apps PASS, `0` console warnings/errors |
| [`apple-silicon.json`](./apple-silicon.json) | `6.1.3` local verification | Physical `apple-silicon` device-matrix receipt (**WebGL2 `6/6` PASS, WebGPU `6/6` PASS (`12/12` variants, `webgpuAvailable: true`, `strictCellSignatures=true` PASS)** — `baseline/aura-auto` `0.30 ms`, `baseline/aura-production` WebGPU TAA `1.10 ms` / `4` draws, `pbr-viewer/aura-production` `1.00 ms`, `forest/aura-auto` `1.40 ms` / `7` draws, `shader-water/aura-auto` `0.50 ms` / `2` draws) |
| [`showcases-webgpu.json`](./showcases-webgpu.json) | `ef953286b` | `13/13` showcase & homepage example routes verified on Apple M4 Max (`12/13` native WebGPU, `1/13` WebGL2 for `tsl-compute-stage-demo`, `13/13` non-blank, `0` errors, `0` MRT reentrancy, `0` `app.input`, `0` mount-revoked) + `aura3d-defaults=off` A/B diffs |
| [`acr-software-gl-gate.json`](./acr-software-gl-gate.json) | `ef953286b` | Software WebGL2 ACR gate report (`P1`, `P3`, `P4`, `P6`, `Q1`, `Q2=0`, `D1`, `D2`, `D3=0`, `M1` PASS; `P2`, `P5`, `C1`, `T1` FAIL; GPU/production/ambition cells `NO-DATA` in software-only ACR run) |
| [`nvidia-l4-wave3-summary.json`](./nvidia-l4-wave3-summary.json) | `8bf5ddc7` | **Pre-Wave-4 fix baseline** on GCP `g2-standard-8` NVIDIA L4 (Vulkan WebGL2, Blender 5.2.1 LTS Cycles OptiX): all `24/24` Suite A apps measured (pre-fix `Q2=60` env-manifest 404s, resolved to `0` in `ef953286b`); Suite E OptiX `B02`/`B03` Phase-1 convergence + frame 0 and `B01` convergence bug root cause (patched for `6.1.3`); `0` cloud remnants |
| [`w3-cube-download.json`](./w3-cube-download.json) | `8bf5ddc7` | `W3` minimal WebGL2 cube download receipt (`32,617 B` / `31.85 KB gz`, `0 B` WASM vs Three.js `132,183 B` / `129.08 KB gz`, `4.05×` smaller) |
| [`w5-source-size.json`](./w5-source-size.json) | `96c9b8e2` | `W5` source size across 4 committed scene pairs (LOC & `o200k_base` tokens, all 4 pairs within `<= 0.5×` comparator bounds) |
| [`w7-batteries-included.json`](./w7-batteries-included.json) | `8bf5ddc7` | `W7` batteries-included isolated consumer verification (`7/7` capabilities without third-party add-ons vs `0/7` in bare `three@0.187.0`) |
| [`w8-robustness.json`](./w8-robustness.json) | `8bf5ddc7` | `W8` robustness receipt (`995/995` documented public options tested, `0` silent no-ops, `240` non-skipping draw frames) |
| [`w11-diagnosis-repair-summary.json`](./w11-diagnosis-repair-summary.json) | `8bf5ddc7` | `W11` Aura3D deterministic diagnosis & one-pass repair suite (`460` cases: `13` defect classes × `20` + `200` clean; precision `1.0`, recall `1.0`, `240/240` eligible repaired, `0` authored edits; comparator workflow timing pending) |
| [`ambition-report-8bf5ddc7.json`](./ambition-report-8bf5ddc7.json) | `8bf5ddc7` | Consolidated ambition-gate report at `8bf5ddc7` (`W3`, `W7`, `W8` PASS; `W1`, `W2`, `W4`, `W5`, `W6`, `W9`, `W10`, `W11`, `W12` `NO-DATA` at that commit; `preferredEngineClaim: false`) |

---

## 1. Bundle, API Contract & Static Receipts (`W3`, `W5`, `W7`, `W8`, `W11`)

### Packed Consumer & Minimal Cube Boot Kernel (`ef953286b` & `8bf5ddc7`)

| Metric | Aura3D 6.1.3 | Three.js `0.187.0` | Ratio / Status |
| --- | --- | --- | --- |
| Minimal WebGL2 cube startup (`8bf5ddc7`, `w3-cube-download.json`) | `32,617 B` (`31.85 KB gz`), `0 B` WASM | `132,183 B` (`129.08 KB gz`), `0 B` WASM | **4.05× smaller** (`W3` PASS) |
| Minimal WebGL2 cube startup (`ef953286b`, `packed-consumer-summary.json`) | `35,705 B` (`34.87 KB gz`), `5` JS chunks / `6` requests, `0 B` WASM | `132,183 B` (`129.08 KB gz`), `1` chunk, `0 B` WASM | **3.70× smaller** (`w3StartupPass`, `p5RequestsPass`, `zeroWasmPass` PASS) |
| Full emitted lazy chunk graph (`ef953286b`, `cube` profile) | `3,129,325 B` (`3,055.98 KB gz`), `294` chunks | `132,183 B` (`129.08 KB gz`), `1` chunk | `w3EmittedPass: false` (disclosed) |
| `fullSurface.d.ts` invalid `/packages/` paths | `0` | — | **PASS** |
| `public-api-contract` (React 18 + React 19, `NodeNext` `128` + `Bundler` `129` entrypoints) | `316/316` applicable PASS, `0` failed (`262` n/a) | — | **PASS** |

### Source Size (`W5`, `96c9b8e2`, `o200k_base` tokens)

| Scene Pair | Aura3D LOC / Tokens | Three.js `0.187.0` LOC / Tokens | Aura3D / Three.js |
| --- | --- | --- | --- |
| `baseline` | `7` / `104` | `16` / `221` | `0.44×` LOC / `0.47×` tokens |
| `pbr-shadows` | `19` / `234` | `43` / `473` | `0.44×` LOC / `0.49×` tokens |
| `gltf-viewer` | `15` / `250` | `61` / `731` | `0.25×` LOC / `0.34×` tokens |
| `shader-water` | `35` / `733` | `113` / `1,965` | `0.31×` LOC / `0.37×` tokens |

### Batteries Included (`W7`), Robustness (`W8`) & Diagnosis (`W11`)

- **`W7` (`8bf5ddc7`):** `7/7` capabilities verified on isolated packed consumer installs with `0` third-party add-ons (`assets`, `looks`, `game`, `physics`, `audio`, `deploy`, `codemods`) vs `0/7` in bare `three@0.187.0`.
- **`W8` (`8bf5ddc7`):** `995/995` documented public options tested, `0` silent no-ops, `0` silent skip frames across `240` frames.
- **`W11` (`8bf5ddc7`):** Aura3D deterministic suite `460/460` (`260` TP, `0` FP, precision `1.0`, recall `1.0`, `240/240` eligible repaired in one pass, `0` authored edits, median `0.007 ms`). Matched Three.js comparator workflow timing remains **OPEN**.

---

## 2. Physical Real-GPU Results: Apple M4 Max (`ef953286b`)

Hardware: Apple M4 Max, macOS `26.7.3 (25G416)` arm64, Metal 4 (`ANGLE Metal Renderer: Apple M4 Max`), Google Chrome `159.0.8154.58` (HeadlessChrome, `640×360`, DPR `1`, workspace source Vite alias build).

### WebGL2 & WebGPU Bench Scenes (`m4-max-metal-webgl2.md` & `apple-silicon.json`)

| Scene | `three-msaa` GL2 ms (draws) | `aura-auto` GL2 ms (CPU / draws) | `aura-auto` WebGPU ms (draws) | `aura-production` WebGPU ms (draws) | Console / HTTP / Env-404 Errors |
| --- | --- | --- | --- | --- | --- |
| `baseline` | `0.50 ms` (`1`) | `0.90 ms` (`0.30 ms` / `1`) | `0.40 ms` (`1`) | *Failed on `ef953286b` (MSAA+TAA); fixed post-`ef953286b` via `sampleCount === 1` guard* | `0` (GL2 + WebGPU `aura-auto`) |
| `pbr-viewer` | `1.60 ms` (`20`) | `7.40 ms` (`1.60 ms` / `22`) | `1.30 ms` (`6`) | `1.30 ms` (`6`) | `0` |
| `forest` | `2.20 ms` (`7`) | `4.60 ms` (`2.20 ms` / `8`) | **`2.20 ms` (`7`)** | **`2.00 ms` (`7`)** | `0` |
| `skinned-character` | `0.90 ms` (`5`) | `4.00 ms` (`2.80 ms` / `10`) | `2.70 ms` (`9`) | `2.70 ms` (`9`) | `0` |
| `game-loop` | `0.70 ms` (`19`) | `2.50 ms` (`1.70 ms` / `20`) | `1.80 ms` (`19`) | `1.80 ms` (`19`) | `0` |
| `shader-water` | `1.00 ms` (`4`) | `1.30 ms` (`0.60 ms` / `4`) | **`0.50 ms` (`2`)** | **`0.50 ms` (`2`)** | `0` |

- **WebGL2 `READ_FRAMEBUFFER` Metal ANGLE leak:** Resolved — `24/24` M4 Max Metal WebGL2 apps completed with `0` console warnings or errors (`Q2 = 0`).
- **WebGPU `forest` shadow instancing:** Cut from `286` draws to `7` (`-97.6%`), reducing frame time by `-39%` to `2.20 ms` (`aura-auto`) / `2.00 ms` (`aura-production`), matching or beating `three-msaa` (`2.20 ms`).
- **WebGPU `pbr-viewer` & `shader-water`:** `aura-auto` WebGPU ran faster than `three-msaa` WebGL2 (`1.30 ms` vs `1.60 ms` and `0.50 ms` vs `1.00 ms`, respectively).

### Showcase & Homepage Route Matrix (`showcases-webgpu.json`, `ef953286b`)

`13/13` routes verified on Apple M4 Max (`1280×720`): **`13/13` zero errors, `13/13` non-blank, `0` `WEBGPU_MRT_SUBMISSION_ACTIVE`, `0` `app.input` errors, `0` `PRD07_RENDERER_MOUNT_REVOKED` errors.**

| Route | Backend | Draws | Mean Luma | Active Default AA / Governor | Errors |
| --- | --- | --- | --- | --- | --- |
| `ember-courier` (homepage) | `webgpu` | `227` | `43.64` | `taa` / `p95-120` | `0` |
| `vesper-gt` (homepage) | `webgpu` | `26` | `56.01` | `taa` / `p95-120` | `0` |
| `relay-workcell` (homepage) | `webgpu` | `321` | `138.84` | `taa` / `p95-120` | `0` |
| `showcase-ramayan` | `webgpu` | `112` | `86.52` | `fxaa` / `p95-120` | `0` |
| `showcase-roadster-rush` | `webgpu` | `80` | `84.24` | `msaa` / `p95-120` | `0` |
| `showcase-drift-and-deliver-port` | `webgpu` | `299` | `72.76` | `taa` / `p95-120` | `0` |
| `showcase-slingshot-siege` | `webgpu` | `139` | `132.67` | `taa` / `p95-120` | `0` |
| `showcase-bank-shot` | `webgpu` | `118` | `33.74` | `msaa` / `p95-120` | `0` |
| `showcase-cross-hop` | `webgpu` | `179` | `89.61` | `taa` / `p95-120` | `0` |
| `showcase-aura-diamond-3d` | `webgpu` | `177` | `83.68` | `msaa` / `off` | `0` |
| `showcase-bunker-zero` | `webgpu` | `124` | `46.26` | `msaa` / `p95-120` | `0` |
| `showcase-silt-and-signal-port` | `webgpu` | `158` | `73.61` | `msaa` / `p95-120` | `0` |
| `tsl-compute-stage-demo` | `webgl2` | `24` | `12.31` | `taa` / `p95-120` | `0` |

Default-URL WebGL2 checks (`showcase-ramayan`, `showcase-bank-shot`) and `?aura3d-defaults=off` A/B captures (`ember-courier`, `vesper-gt`, `relay-workcell`) also passed with `0` errors and confirmed measurable pixel deltas between 6.1.3 defaults-on and defaults-off.

---

## 3. Software WebGL2 ACR Gate (`acr-software-gl-gate.json`, `ef953286b`)

| Target | Measured | Threshold | Status |
| --- | --- | --- | --- |
| `P1` Steady-state frame, one cube | `2.2 ms` (`three-msaa` `1.7 ms`) | `<= 5 ms` | **PASS** |
| `P2` CPU inside `frame()`, one cube | `0.7 ms` (`three` `0.1 ms`) | `<= 0.5 ms` | **FAIL** |
| `P3` Time to first frame, one cube | `451.2 ms` (`three` `99.3 ms`) | `<= 500 ms` | **PASS** |
| `P4` Draw calls, cube / PBR viewer | `1 / 22` | `1 / <= 25` | **PASS** |
| `P5` Requests on first load, one cube (source Vite build) | `13` (packed consumer: `6`) | `<= 8` | **FAIL** (source build) / **PASS** (packed consumer) |
| `P6` Forest 10k on software GL | `160 s`, `2.05×` `three-msaa` | `<= 5 min` and `<= 3×` | **PASS** |
| `Q1` Exposure: skinned character mean luma | `141.9` vs `141.9` (`0%`) | within `10%` | **PASS** |
| `Q2` Console warnings on 5 bench scenes | `0` messages, `0` kinds | `0` | **PASS** |
| `D1` Hello cube LOC / tokens | `7 / 104` | `<= 12 / <= 210` | **PASS** |
| `D2` Shader water LOC / tokens | `35 / 733` | `<= 80 / <= 1,386` | **PASS** |
| `D3` Silent no-ops | `0` | `0` | **PASS** |
| `M1` Codemod rows (approx / none / pending) | `96 / 14 / 0` (`149` exact) | `<= 100 / <= 20 / 0` | **PASS** |
| `C1` Partial / experimental audit rows | `1` (`xr`) | `0` | **FAIL** (physical XR headset remains open) |
| `T1` Software GL tally (`three.js better`) | `80 / 125` (`Aura3D better` `26`, `tie` `14`, `unmeasurable` `5`) | `<= 30` | **FAIL** |

---

## 4. NVIDIA L4 Wave-3 Pre-Fix Baseline & Blender Cycles OptiX (`nvidia-l4-wave3-summary.json`, `8bf5ddc7`)

> **Important provenance label:** `nvidia-l4-wave3-summary.json` was captured on commit `8bf5ddc7` **prior** to the Wave-4 fixes in `ef953286b` (env-manifest 404s, MRT submission reentrancy, deferred `app.input` facade, XR input rig registry, and WebGPU forest shadow batching). It is archived here for historical baseline continuity and for its real NVIDIA L4 Blender 5.2.1 LTS Cycles OptiX measurements.

- **Hardware:** GCP `g2-standard-8` (`NVIDIA L4`, driver `580.196.07` / CUDA `13.0`, Vulkan `1.4.312`, HeadlessChrome `147.0.0.0` Linux; `0` instances and `0` disks remaining after teardown).
- **Suite A (WebGL2 Vulkan, `24/24` measured):** `forestDrawsPass: true`; `Q2 = 60` due to `/aura-environments/{neutral,softbox}.manifest.json` 404s (eliminated to `Q2 = 0` in `ef953286b`).
- **Suite B/C/D (pre-Wave-4 `8bf5ddc7`):** Surfaced the exact `WEBGPU_MRT_SUBMISSION_ACTIVE`, `app.input`, `createXRInputRig`, and `frame-cost` issues subsequently resolved in `ef953286b` and the final `6.1.3` release-prep fixes; `webglLoseContext` passed (`22.7 s`), `cubeAutoFirstFrameGl` passed (`0` FBO/RBO/texture, `1` program, `2` shaders), `PRD07_RENDERER_MOUNT_REVOKED = 0`.
- **Suite E (Blender 5.2.1 LTS Cycles OptiX on NVIDIA L4, ~`106 spp/s` at `1280×720`):**
  - `B02` and `B03` passed Phase-1 `512 -> 1024 -> 2048 spp` OptiX convergence and produced real Cycles OptiX frame `0.png` (`1.1 MB` / `932 KB`) before hitting the `900 s` per-scene budget during the 240-frame pass.
  - `B01` surfaced a deterministic texture-link deletion bug in `cycles_render.py` `update_material_override` (`trim_mat` Base Color link dropped on keyframe `>= 120`) and a tarball-staging bug in `run-cycles-gcp.sh` — both patched in `6.1.3`.
  - `B04–B10` were skipped under the `50 min` single-VM cloud budget.

---

## 5. Pass / Fail / Open-Cell Ledger

| Gate / Matrix Cell | Status | Honest Basis & Disclosure |
| --- | --- | --- |
| Packed consumer API contract (`public-api-contract`, `fullSurface.d.ts`) | **PASS** | `0` bad `/packages/` paths; `316/316` applicable React 18/19 `NodeNext`+`Bundler` checks pass (`ef953286b`) |
| Minimal WebGL2 cube startup (`W3` startup, `P5` packed, `0 B` WASM) | **PASS** | `31.85–34.87 KB gz` (`3.7×–4.05×` smaller than `three@0.187.0`), `6` requests, `0 B` WASM; full emitted lazy chunk graph (`3,055.98 KB gz`) keeps `w3EmittedPass: false` |
| Source size (`W5`), Batteries included (`W7`), Robustness (`W8`) | **PASS** | `4/4` scenes `<= 0.5×` LOC & tokens (`96c9b8e2`); `7/7` capabilities (`8bf5ddc7`); `995/995` options, `0` no-ops (`8bf5ddc7`) |
| Physical `apple-silicon` (Apple M4 Max Metal 4) | **PASS (`24/24` GL2 + `12/12` WebGPU + `13/13` showcases)** | `24/24` GL2 `0` errors / `0` `READ_FRAMEBUFFER` leaks; **`12/12` WebGPU (`6/6` scenes × `aura-auto` & `aura-production`, `webgpuAvailable: true`, `strictCellSignatures=true` PASS)** including native WebGPU TAA on `baseline/aura-production` (`1.10 ms`, `4` draws); `13/13` showcase/example routes `0` errors; `10/10` built `marketing/dist/` smoke routes `HTTP 200` / `0` errors |
| Software WebGL2 ACR (`Q1`, `Q2`, `P1`, `P3`, `P4`, `P6`, `D1–D3`, `M1`) | **PARTIAL (`P2`, `P5`-source, `C1`, `T1` FAIL)** | `Q2 = 0`; `P2 = 0.7 ms` vs `<= 0.5 ms` on software GL; `T1 = 80/125` three.js-better on software GL; `C1` keeps `xr` open |
| Physical devices: `windows-integrated`, `windows-discrete`, `android-adreno`, `android-mali`, `iphone-safari`, `ipad-safari`, `xr-headset` | **OPEN (UNMEASURED)** | External physical hardware cells not executed in this workspace run; no cross-device claims are made beyond `apple-silicon` and pre-fix NVIDIA L4 Vulkan |
| `W6` (agent authoring), `W9` (blinded human survey), `W10` (full `B01–B10` 240f Cycles OptiX), `W11` (Three.js comparator), `W12` (multi-device spread) | **OPEN (UNMEASURED)** | Harnesses shipped (`run-w6-prism.sh`, `collect-w9-survey.mjs`, `cycles_render.py`, `run-cycles-gcp.sh`, `run-device-matrix.mjs`), external runs not yet collected; `preferredEngineClaim` remains `false` |
