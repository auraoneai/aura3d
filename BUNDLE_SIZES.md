# Aura3D Bundle Sizes

Generated reproducibly by `pnpm check:bundle-size` from the current source and `tests/reports/bundle-size.json`.

Measurement method: esbuild ESM splitting, minify, statically reachable critical-path
chunks, conservative per-chunk gzip sum, and `size-limit` against the concatenated gzip members.

Candidate: `tests/reports/native-capabilities/local-670d/candidate-plan.json` (SHA-256 `e4c3c318f4a8711389bf05e92652473899aee9f7ec164d3e089b44d19a17f0cc`), version `6.7.0`.
Source revision: `2f99abccb6ead9148a282d87e1626b494bec3ace`; source fingerprint: `74ee84be1bddfbb754b36b198ec37eec1e376da0f432fd31595770ebf6455be6`; lock SHA-256: `537c18ac19c784cc57ec80cfeac9d21752f66bcda6d341ae53d03b22906e788d`.

The enforced core row bundles the public barrel with every export as an entry point;
the informational one-cube row instead measures a consumer importing only its used API.

| Target | JavaScript Bytes | Gzip Bytes | Budget | Result |
|---|---:|---:|---:|---:|
| `@aura3d/engine "." core primitive critical path` | 10,640,463 | 3,217,946 | 3,263,000 | pass |
| `@aura3d/engine compatibility root (informational, not the new-app entry)` | 11,039,455 | 3,371,309 | 80,000 | informational |
| `one-cube consumer using @aura3d/engine imports` | 90,829 | 39,449 | 1 | informational |
| `@aura3d/react adapter excluding React and core` | 21,070 | 8,352 | 15,000 | pass |
| `opt-in devtools exports` | 1,297 | 705 | 20,000 | pass |
| `cinematic presets/effects helpers` | 171,572 | 47,702 | 55,000 | pass |
| `@aura3d/input barrel (incl. PointerLeases) excluding math/scene` | 55,318 | 17,659 | 17,920 | pass |
| `opt-in @aura3d/engine/game slice excluding engine` | 7,003,498 | 2,118,590 | 1 | informational |
| `optional @aura3d/physics/solverless slice` | 377,015 | 123,455 | 1 | informational |
| `optional @aura3d/navigation-recast slice excluding recast-navigation` | 5,578 | 2,009 | 1 | informational |
| `product-viewer starter app before user assets` | 6,403,585 | 1,882,381 | 1,909,000 | pass |
| `cinematic-scene starter app before user assets` | 7,122,835 | 2,118,307 | 2,160,000 | pass |
| `mini-game starter app before user assets` | 8,188,844 | 2,478,599 | 2,518,000 | pass |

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
