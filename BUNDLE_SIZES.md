# Aura3D Bundle Sizes

Generated reproducibly by `pnpm check:bundle-size` from the current source and `tests/reports/bundle-size.json`.

Measurement method: esbuild ESM splitting, minify, statically reachable critical-path
chunks, conservative per-chunk gzip sum, and `size-limit` against the concatenated gzip members.

Candidate: `tests/reports/native-capabilities/r653b/candidate-plan.json` (SHA-256 `276703e6706789f88ee7abc8e45ecfa358cd110551d4dacaa0dea34de3245dc2`), version `6.5.3`.
Source revision: `fa0d0297687d065f8a59dbf967cd02a2ea985719`; source fingerprint: `e8b0e7494724ed6cbb374ef164f752429ea0be64c7aed4690b8ac69d3fedda12`; lock SHA-256: `5a13f3b1b8dd7fae6474e7e706c511cb8a30ebb239d5a32f125a2de3c4530cda`.

The enforced core row bundles the public barrel with every export as an entry point;
the informational one-cube row instead measures a consumer importing only its used API.

| Target | JavaScript Bytes | Gzip Bytes | Budget | Result |
|---|---:|---:|---:|---:|
| `@aura3d/engine "." core primitive critical path` | 10,592,649 | 3,214,890 | 3,263,000 | pass |
| `@aura3d/engine compatibility root (informational, not the new-app entry)` | 10,985,702 | 3,365,502 | 80,000 | informational |
| `one-cube consumer using @aura3d/engine imports` | 90,829 | 39,552 | 1 | informational |
| `@aura3d/react adapter excluding React and core` | 21,070 | 8,351 | 15,000 | pass |
| `opt-in devtools exports` | 1,297 | 710 | 20,000 | pass |
| `cinematic presets/effects helpers` | 171,572 | 47,965 | 55,000 | pass |
| `@aura3d/input barrel (incl. PointerLeases) excluding math/scene` | 55,318 | 17,708 | 17,920 | pass |
| `opt-in @aura3d/engine/game slice excluding engine` | 6,997,122 | 2,125,246 | 1 | informational |
| `optional @aura3d/physics/solverless slice` | 350,541 | 114,492 | 1 | informational |
| `optional @aura3d/navigation-recast slice excluding recast-navigation` | 5,578 | 2,002 | 1 | informational |
| `product-viewer starter app before user assets` | 6,394,500 | 1,886,862 | 1,909,000 | pass |
| `cinematic-scene starter app before user assets` | 7,113,535 | 2,123,937 | 2,160,000 | pass |
| `mini-game starter app before user assets` | 8,178,922 | 2,485,059 | 2,518,000 | pass |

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
