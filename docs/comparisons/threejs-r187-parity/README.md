# Parity matrix: Aura3D against three.js 0.187.0 (r187)

This folder holds the working parity matrix for the library (`packages/`). It lists every capability of
three.js 0.187.0 and says whether Aura3D has it.

- `matrix.csv`: one row per capability, 798 rows. Columns: `area`, `group`, `capability`,
  `threejs_reference`, `status`, `aura3d_reference`, `gap`, `effort`, `value`.
- `updates/`: one CSV per step of work. Each row names a capability and its new status, with the source
  reference and the test that proves it. `matrix.csv` is rebuilt from the audit rows plus these files.
- `plan/source-audit.csv`: the frozen source register for release closure. Its matrix columns reproduce
  the original matrix blob used for the release gate; updating the working matrix does not change that baseline.

- `plan/`: the full-parity and production-readiness plan (PR #1414): the
  [engineering brief](plan/PR-1414-FULL-PARITY-AND-PRODUCTION.md) and the
  [backlog of all 450 unresolved rows](plan/PR-1414-COMPLETE-CAPABILITY-BACKLOG.md).

## Status values

| Status | Meaning |
|---|---|
| `equivalent` | The same capability on the same backends, with a test |
| `weaker` | Present, with a smaller option set, fewer backends, or lower quality |
| `missing` | No public capability |
| `na` | Not applicable. The reason is in the `gap` column |

Parity is complete when no row is `weaker` or `missing`.

## 5.9.0 release status (2026-12-14, `main` at `dd4440c20`)

Aura3D `5.9.0` ships the Three.js r187 parity implementation across PRs #1419–#1457 (zero breaking changes from `5.8.1` under minor API semantics; all 25 npm packages published at `5.9.0` and prior versions `<5.9.0` deprecated):

- **Shipped at Three.js r187 parity:** Material-level wireframe, Radiance HDR all axis/sign orders, PBR displacement/alpha/lightmap/skin/hair/cloth slots, shader-graph `dFdx`/`dFdy` + TSL `fwidth` lowering, off-center & roughness-blurred cube-camera probes, full-res Ultra GTAO + validated composable post-processing chains, `BatchedMesh` sorting & per-instance morphing/LOD + morph target colors, shared controls (`Orbit`, `Arcball`, `Drag`, `Trackball`, `Fly`, `FirstPerson`, `PointerLock`) + `FrustumArray`, WebAudio `setContext` + Doppler, and WebXR input/hand/plane/hit-test/depth/light-estimation APIs.
- **Verified `5.9.0` candidate metrics (software WebGL2 / SwiftShader):** 10 WebGL2 GL calls/frame (down from 210 → 49 → 10), 1/22 draw calls (`P4` pass), 3 first-load requests (`P5` pass), Forest 10k 191 s / 2.29× Three.js 4× MSAA (`P6` pass), 0% skinned-character luma diff (`Q1` pass), 12 lines / 178 tokens hello-cube (`D1` pass), 71 lines / 898 tokens shader-water (`D2` pass).
- **Still hardware-bound / open:** Real-GPU `P7` 5-scene frames, XR headset `C1` hardware qualification, and `M1` codemod approximate-row golden fixtures.

## Audit baseline (2026-11-29, `main` at `3d6d2b2f4`)

| Area | Equivalent | Weaker | Missing | Not applicable | Total |
|---|---|---|---|---|---|
| renderers (WebGL and WebGPU) | 18 | 42 | 14 | 11 | 85 |
| materials and shading | 22 | 44 | 14 | 4 | 84 |
| lights and shadows | 36 | 27 | 6 | 4 | 73 |
| geometry | 85 | 66 | 35 | 13 | 199 |
| textures | 8 | 17 | 8 | 1 | 34 |
| loaders and asset formats | 28 | 94 | 7 | 3 | 132 |
| animation | 8 | 13 | 2 | 2 | 25 |
| cameras and controls | 2 | 13 | 3 | 0 | 18 |
| post-processing | 12 | 37 | 10 | 6 | 65 |
| math | 15 | 11 | 4 | 1 | 31 |
| audio | 1 | 4 | 0 | 1 | 6 |
| XR | 8 | 6 | 6 | 1 | 21 |
| helpers | 11 | 11 | 3 | 0 | 25 |
| Total | 254 | 385 | 112 | 47 | 798 |

## Limits

- The audit read the sources. Line numbers in `aura3d_reference` were not checked row by row.
- Every browser measurement behind this work is software WebGL2 (SwiftShader). Nothing here is evidence
  for a real GPU, a phone, WebGPU on hardware, or an XR headset.
- three.js is the comparison baseline only. It is not a dependency of any Aura3D package.
