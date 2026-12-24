# Aura3D Bundle Sizes

Generated reproducibly by `pnpm check:bundle-size` from the current source and `tests/reports/bundle-size.json`.

Measurement method: esbuild ESM splitting, minify, statically reachable critical-path
chunks, conservative per-chunk gzip sum, and `size-limit` against the concatenated gzip members.

Candidate: `tests/reports/native-capabilities/r661b/candidate-plan.json` (SHA-256 `b636606062994191cf253a0805d22254c7740b9dce048e0eb326034a7b877c1a`), version `6.6.1`.
Source revision: `7d3d42b2ce892623199d63b9307c2462464b7b69`; source fingerprint: `ee32dff3acf9247b2b44dd4b1053f0f203d154d1f280b7badd1d5be66102547f`; lock SHA-256: `625c7cd12cd19af274ccd5023b351b166ee5154e629b240c7d14db027d94b3ff`.

The enforced core row bundles the public barrel with every export as an entry point;
the informational one-cube row instead measures a consumer importing only its used API.

| Target | JavaScript Bytes | Gzip Bytes | Budget | Result |
|---|---:|---:|---:|---:|
| `@aura3d/engine "." core primitive critical path` | 10,597,065 | 3,215,957 | 3,263,000 | pass |
| `@aura3d/engine compatibility root (informational, not the new-app entry)` | 10,990,209 | 3,366,657 | 80,000 | informational |
| `one-cube consumer using @aura3d/engine imports` | 90,829 | 39,553 | 1 | informational |
| `@aura3d/react adapter excluding React and core` | 21,070 | 8,351 | 15,000 | pass |
| `opt-in devtools exports` | 1,297 | 710 | 20,000 | pass |
| `cinematic presets/effects helpers` | 171,572 | 47,965 | 55,000 | pass |
| `@aura3d/input barrel (incl. PointerLeases) excluding math/scene` | 55,318 | 17,708 | 17,920 | pass |
| `opt-in @aura3d/engine/game slice excluding engine` | 7,002,316 | 2,126,699 | 1 | informational |
| `optional @aura3d/physics/solverless slice` | 350,541 | 114,492 | 1 | informational |
| `optional @aura3d/navigation-recast slice excluding recast-navigation` | 5,578 | 2,002 | 1 | informational |
| `product-viewer starter app before user assets` | 6,398,610 | 1,887,783 | 1,909,000 | pass |
| `cinematic-scene starter app before user assets` | 7,117,866 | 2,124,945 | 2,160,000 | pass |
| `mini-game starter app before user assets` | 8,183,869 | 2,486,283 | 2,518,000 | pass |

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
