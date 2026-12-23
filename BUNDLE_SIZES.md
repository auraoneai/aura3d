# Aura3D Bundle Sizes

Generated reproducibly by `pnpm check:bundle-size` from the current source and `tests/reports/bundle-size.json`.

Measurement method: esbuild ESM splitting, minify, statically reachable critical-path
chunks, conservative per-chunk gzip sum, and `size-limit` against the concatenated gzip members.

Candidate: `tests/reports/native-capabilities/r651b/candidate-plan.json` (SHA-256 `ec975e901c642521876083121013bf385d538864d5fae75d90546fcf76848c37`), version `6.5.1`.
Source revision: `a0da5712a494b19935ff80570c19b913fc52f5d8`; source fingerprint: `d4ec396239583d6f3248722e282e8d984e4c01303a0b934e9426b9028f19a7e5`; lock SHA-256: `80fab5c1d7008a2d1cdf4f6355e2d15eb68e450490363e6bd05f16850c1f5126`.

The enforced core row bundles the public barrel with every export as an entry point;
the informational one-cube row instead measures a consumer importing only its used API.

| Target | JavaScript Bytes | Gzip Bytes | Budget | Result |
|---|---:|---:|---:|---:|
| `@aura3d/engine "." core primitive critical path` | 10,542,514 | 3,178,733 | 3,263,000 | pass |
| `@aura3d/engine compatibility root (informational, not the new-app entry)` | 10,932,582 | 3,329,491 | 80,000 | informational |
| `one-cube consumer using @aura3d/engine imports` | 96,160 | 41,107 | 1 | informational |
| `@aura3d/react adapter excluding React and core` | 21,070 | 8,352 | 15,000 | pass |
| `opt-in devtools exports` | 1,297 | 705 | 20,000 | pass |
| `cinematic presets/effects helpers` | 171,522 | 47,640 | 55,000 | pass |
| `@aura3d/input barrel (incl. PointerLeases) excluding math/scene` | 55,318 | 17,659 | 17,920 | pass |
| `opt-in @aura3d/engine/game slice excluding engine` | 6,943,425 | 2,093,132 | 1 | informational |
| `optional @aura3d/physics/solverless slice` | 350,541 | 113,620 | 1 | informational |
| `optional @aura3d/navigation-recast slice excluding recast-navigation` | 5,578 | 2,009 | 1 | informational |
| `product-viewer starter app before user assets` | 6,341,599 | 1,856,373 | 1,909,000 | pass |
| `cinematic-scene starter app before user assets` | 7,068,973 | 2,095,250 | 2,160,000 | pass |
| `mini-game starter app before user assets` | 8,131,670 | 2,455,417 | 2,518,000 | pass |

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
