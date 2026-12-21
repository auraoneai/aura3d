# Aura3D Bundle Sizes

Generated reproducibly by `pnpm check:bundle-size` from the current source and `tests/reports/bundle-size.json`.

Measurement method: esbuild ESM splitting, minify, statically reachable critical-path
chunks, conservative per-chunk gzip sum, and `size-limit` against the concatenated gzip members.

Candidate: unbound (A3D_RELEASE_PLAN was not supplied). These observations cannot establish a release pass.

The enforced core row bundles the public barrel with every export as an entry point;
the informational one-cube row instead measures a consumer importing only its used API.

| Target | JavaScript Bytes | Gzip Bytes | Budget | Result |
|---|---:|---:|---:|---:|
| `@aura3d/engine "." core primitive critical path` | 10,070,340 | 3,021,755 | 3,150,000 | within budget (unbound) |
| `@aura3d/engine compatibility root (informational, not the new-app entry)` | 9,999,825 | 3,022,879 | 80,000 | informational |
| `one-cube consumer using @aura3d/engine imports` | 97,744 | 34,133 | 1 | informational |
| `@aura3d/react adapter excluding React and core` | 21,052 | 8,338 | 15,000 | within budget (unbound) |
| `opt-in devtools exports` | 1,297 | 705 | 20,000 | within budget (unbound) |
| `cinematic presets/effects helpers` | 167,325 | 46,077 | 55,000 | within budget (unbound) |
| `@aura3d/input barrel (incl. PointerLeases) excluding math/scene` | 55,318 | 17,659 | 17,920 | within budget (unbound) |
| `opt-in @aura3d/engine/game slice excluding engine` | 6,259,925 | 1,876,635 | 1 | informational |
| `optional @aura3d/physics/solverless slice` | 251,420 | 82,281 | 1 | informational |
| `optional @aura3d/navigation-recast slice excluding recast-navigation` | 5,578 | 2,009 | 1 | informational |
| `product-viewer starter app before user assets` | 4,673,228 | 1,366,081 | 1,909,000 | within budget (unbound) |
| `cinematic-scene starter app before user assets` | 6,291,640 | 1,851,912 | 1,939,000 | within budget (unbound) |
| `mini-game starter app before user assets` | 6,814,736 | 2,072,123 | 2,140,000 | within budget (unbound) |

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
