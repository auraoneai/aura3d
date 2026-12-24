# Aura3D Bundle Sizes

Generated reproducibly by `pnpm check:bundle-size` from the current source and `tests/reports/bundle-size.json`.

Measurement method: esbuild ESM splitting, minify, statically reachable critical-path
chunks, conservative per-chunk gzip sum, and `size-limit` against the concatenated gzip members.

Candidate: `tests/reports/native-capabilities/r660b/candidate-plan.json` (SHA-256 `693cee94098c33266a0ecb48de7d96dc05196a3898dcc9ddf704aeaf225fc1e9`), version `6.6.0`.
Source revision: `9ee402acadf693c165cabbf47db9853682268394`; source fingerprint: `0d5855f0d11952c83d849d0371debe700223386ba8808ed442a7f2065d76ce39`; lock SHA-256: `b3c0aa3ff0d6407190b82d01a727b404440eac9994594fffac203c7d88c732cc`.

The enforced core row bundles the public barrel with every export as an entry point;
the informational one-cube row instead measures a consumer importing only its used API.

| Target | JavaScript Bytes | Gzip Bytes | Budget | Result |
|---|---:|---:|---:|---:|
| `@aura3d/engine "." core primitive critical path` | 10,595,525 | 3,215,293 | 3,263,000 | pass |
| `@aura3d/engine compatibility root (informational, not the new-app entry)` | 10,988,595 | 3,365,972 | 80,000 | informational |
| `one-cube consumer using @aura3d/engine imports` | 90,829 | 39,552 | 1 | informational |
| `@aura3d/react adapter excluding React and core` | 21,070 | 8,351 | 15,000 | pass |
| `opt-in devtools exports` | 1,297 | 710 | 20,000 | pass |
| `cinematic presets/effects helpers` | 171,572 | 47,965 | 55,000 | pass |
| `@aura3d/input barrel (incl. PointerLeases) excluding math/scene` | 55,318 | 17,708 | 17,920 | pass |
| `opt-in @aura3d/engine/game slice excluding engine` | 7,000,696 | 2,125,994 | 1 | informational |
| `optional @aura3d/physics/solverless slice` | 350,541 | 114,492 | 1 | informational |
| `optional @aura3d/navigation-recast slice excluding recast-navigation` | 5,578 | 2,002 | 1 | informational |
| `product-viewer starter app before user assets` | 6,397,116 | 1,887,149 | 1,909,000 | pass |
| `cinematic-scene starter app before user assets` | 7,116,326 | 2,124,255 | 2,160,000 | pass |
| `mini-game starter app before user assets` | 8,182,255 | 2,485,616 | 2,518,000 | pass |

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
