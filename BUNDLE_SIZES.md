# Aura3D Bundle Sizes

Generated reproducibly by `pnpm check:bundle-size` from the current source and `tests/reports/bundle-size.json`.

Measurement method: esbuild ESM splitting, minify, statically reachable critical-path
chunks, conservative per-chunk gzip sum, and `size-limit` against the concatenated gzip members.

Candidate: `tests/reports/native-capabilities/r662b/candidate-plan.json` (SHA-256 `3d2a7f2bae98bab3c8d7e38d3ebbe44194c83266ab371c6be36099ab6e5fc39f`), version `6.6.2`.
Source revision: `12a0d41f0de6d8adada3d9d596923196ae9802ba`; source fingerprint: `289279101404e4873e582a315e11989c6b76c06b95bcd2dd1796629449aa66d7`; lock SHA-256: `8fa60698449a3bb6bd8ea9ad3201f4d1101b0135598a7d606f69b00e15da3a0e`.

The enforced core row bundles the public barrel with every export as an entry point;
the informational one-cube row instead measures a consumer importing only its used API.

| Target | JavaScript Bytes | Gzip Bytes | Budget | Result |
|---|---:|---:|---:|---:|
| `@aura3d/engine "." core primitive critical path` | 10,598,241 | 3,216,300 | 3,263,000 | pass |
| `@aura3d/engine compatibility root (informational, not the new-app entry)` | 10,991,385 | 3,366,985 | 80,000 | informational |
| `one-cube consumer using @aura3d/engine imports` | 90,829 | 39,554 | 1 | informational |
| `@aura3d/react adapter excluding React and core` | 21,070 | 8,351 | 15,000 | pass |
| `opt-in devtools exports` | 1,297 | 710 | 20,000 | pass |
| `cinematic presets/effects helpers` | 171,572 | 47,965 | 55,000 | pass |
| `@aura3d/input barrel (incl. PointerLeases) excluding math/scene` | 55,318 | 17,708 | 17,920 | pass |
| `opt-in @aura3d/engine/game slice excluding engine` | 7,003,498 | 2,127,008 | 1 | informational |
| `optional @aura3d/physics/solverless slice` | 350,541 | 114,492 | 1 | informational |
| `optional @aura3d/navigation-recast slice excluding recast-navigation` | 5,578 | 2,002 | 1 | informational |
| `product-viewer starter app before user assets` | 6,399,792 | 1,888,103 | 1,909,000 | pass |
| `cinematic-scene starter app before user assets` | 7,119,042 | 2,125,247 | 2,160,000 | pass |
| `mini-game starter app before user assets` | 8,185,051 | 2,486,597 | 2,518,000 | pass |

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
