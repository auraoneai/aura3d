# Aura3D Bundle Sizes

Generated reproducibly by `pnpm check:bundle-size` from the current source and `tests/reports/bundle-size.json`.

Measurement method: esbuild ESM splitting, minify, statically reachable critical-path
chunks, conservative per-chunk gzip sum, and `size-limit` against the concatenated gzip members.

Candidate: `tests/reports/native-capabilities/r653b/candidate-plan.json` (SHA-256 `51b119e39dc13c27d7f1f14ca67ea8c401d5bb174a177a78c4d699c670d98589`), version `6.5.3`.
Source revision: `e34c0e4da00f99017ba28aac24dfb438d34ea47d`; source fingerprint: `139293a2370d9ab5d9e8fcff05055f8c50454ac412d8891b01b47ee05a74411a`; lock SHA-256: `5a13f3b1b8dd7fae6474e7e706c511cb8a30ebb239d5a32f125a2de3c4530cda`.

The enforced core row bundles the public barrel with every export as an entry point;
the informational one-cube row instead measures a consumer importing only its used API.

| Target | JavaScript Bytes | Gzip Bytes | Budget | Result |
|---|---:|---:|---:|---:|
| `@aura3d/engine "." core primitive critical path` | 10,566,566 | 3,204,733 | 3,263,000 | pass |
| `@aura3d/engine compatibility root (informational, not the new-app entry)` | 10,959,617 | 3,355,378 | 80,000 | informational |
| `one-cube consumer using @aura3d/engine imports` | 90,829 | 39,551 | 1 | informational |
| `@aura3d/react adapter excluding React and core` | 21,070 | 8,351 | 15,000 | pass |
| `opt-in devtools exports` | 1,297 | 710 | 20,000 | pass |
| `cinematic presets/effects helpers` | 171,572 | 47,965 | 55,000 | pass |
| `@aura3d/input barrel (incl. PointerLeases) excluding math/scene` | 55,318 | 17,708 | 17,920 | pass |
| `opt-in @aura3d/engine/game slice excluding engine` | 6,971,073 | 2,115,054 | 1 | informational |
| `optional @aura3d/physics/solverless slice` | 350,541 | 114,492 | 1 | informational |
| `optional @aura3d/navigation-recast slice excluding recast-navigation` | 5,578 | 2,002 | 1 | informational |
| `product-viewer starter app before user assets` | 6,368,449 | 1,876,645 | 1,909,000 | pass |
| `cinematic-scene starter app before user assets` | 7,087,478 | 2,113,728 | 2,160,000 | pass |
| `mini-game starter app before user assets` | 8,152,871 | 2,474,860 | 2,518,000 | pass |

The authoritative machine-readable report is
`tests/reports/bundle-size.json`.

## Production Renderer Bridge Watch

Any PR that routes the public safe API through production rendering, skinned animation, PBR
material parity, shadows, postprocess, or WebGPU paths must regenerate this report and call out
the bundle delta explicitly. Do not hide renderer-capability work inside showcase patches
without a bundle-size review.

## Budget interpretation

The core and starter rows retain their existing enforced budgets; informational rows
expose other slices without defining a release budget. Values compare the recorded
measurements with those limits. A release pass also requires a bound candidate and
the full machine-readable check report. Do not raise budgets to manufacture a pass.
