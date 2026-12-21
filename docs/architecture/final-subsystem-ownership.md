# Final Subsystem Ownership

Generated from `tools/final-subsystem-ownership/index.mjs` at commit `721dda7b3b25e7f4387cb7911836c4c4a1898a54`.

Current selected ownership inventory after evidence-gated subsystem deletion; parity and release claims still require their independent gates.

## Package dispositions

| Package | Disposition | Source lines | Source consumers | Public exports | Built JS gzip | Removal blocked by public export |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| `@aura3d/addons` | `OPTIONAL-PLUGIN` | 5922 | 16 | 13 | 68654 | yes |
| `@aura3d/animation` | `AURA-CORE` | 30588 | 150 | 4 | 270751 | yes |
| `@aura3d/apps` | `AURA-MOAT` | 162 | 18 | 1 | 1190 | yes |
| `@aura3d/asset-index` | `AURA-MOAT` | 3449 | 30 | 1 | 24195 | yes |
| `@aura3d/assets` | `AURA-MOAT` | 65212 | 254 | 9 | 818539 | yes |
| `@aura3d/audio` | `BROWSER-STANDARD` | 9828 | 33 | 1 | 77601 | yes |
| `@aura3d/cli` | `AURA-MOAT` | 45229 | 67 | 1 | 565097 | yes |
| `@aura3d/mcp` | `AURA-MOAT` | 8738 | 11 | 1 | 54659 | yes |
| `@aura3d/controls` | `AURA-CORE` | 9941 | 32 | 1 | 73250 | yes |
| `@aura3d/core` | `AURA-CORE` | 1323 | 63 | 1 | 9122 | yes |
| `create-aura3d` | `AURA-MOAT` | 9485 | 257 | 1 | 81691 | yes |
| `@aura3d/debug` | `AURA-MOAT` | 4053 | 48 | 2 | 35467 | yes |
| `@aura3d/ecs` | `COMPATIBILITY-ONLY` | 1483 | 21 | 1 | 10177 | yes |
| `@aura3d/editor-runtime` | `OPTIONAL-PLUGIN` | 8149 | 22 | 1 | 53857 | yes |
| `@aura3d/engine-runtime` | `AURA-MOAT` | 266116 | 112 | 11 | 2539805 | no |
| `@aura3d/game` | `AURA-MOAT` | 18852 | 90 | 5 | 160601 | no |
| `@aura3d/input` | `AURA-CORE` | 3830 | 85 | 1 | 29315 | yes |
| `@aura3d/math` | `AURA-CORE` | 15948 | 136 | 2 | 141835 | yes |
| `@aura3d/navigation-recast` | `EXTERNAL-ADAPTER` | 310 | 38 | 1 | 3136 | yes |
| `@aura3d/physics` | `COMPATIBILITY-ONLY` | 28999 | 115 | 3 | 264361 | yes |
| `@aura3d/physics-rapier` | `EXTERNAL-ADAPTER` | 1557 | 38 | 2 | 17995 | yes |
| `@aura3d/product-studio` | `AURA-MOAT` | 740 | 21 | 1 | 5163 | yes |
| `@aura3d/react` | `EXTERNAL-ADAPTER` | 1626 | 39 | 1 | 15803 | yes |
| `@aura3d/rendering` | `AURA-CORE` | 365748 | 740 | 13 | 3959139 | yes |
| `@aura3d/scene` | `AURA-CORE` | 7662 | 342 | 2 | 68201 | yes |
| `@aura3d/scripting` | `COMPATIBILITY-ONLY` | 4123 | 15 | 1 | 29024 | yes |
| `@aura3d/workflows` | `AURA-MOAT` | 1183 | 21 | 1 | 8347 | yes |

## Runtime subsystem dispositions

Every package source file is assigned exactly once. General rows inherit the package decision; exceptional rows isolate commodity, compatibility, optional, and evidence-only ownership.

| Subsystem | Package | Disposition | Files | Lines | Built gzip | Maintenance refs | Decision |
| --- | --- | --- | ---: | ---: | ---: | ---: | --- |
| `addons-general` | `addons` | `OPTIONAL-PLUGIN` | 18 | 5922 | 68654 | 80 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `animation-general` | `animation` | `AURA-CORE` | 103 | 30588 | 270751 | 4790 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `apps-general` | `apps` | `AURA-MOAT` | 1 | 162 | 1190 | 0 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `asset-evidence-fixtures` | `assets` | `EVIDENCE-ONLY` | 1 | 65 | 674 | 7 | Remove evidence-only source from the published runtime after consumer proof. |
| `asset-index-general` | `asset-index` | `AURA-MOAT` | 18 | 3449 | 24195 | 205 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `assets-general` | `assets` | `AURA-MOAT` | 197 | 65147 | 817999 | 10739 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `audio-browser-runtime` | `audio` | `BROWSER-STANDARD` | 43 | 9828 | 77601 | 3858 | Select one playback owner; retain Aura-specific cue semantics only. |
| `aura3d-cli-general` | `aura3d-cli` | `AURA-MOAT` | 208 | 45229 | 565290 | 20228 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `aura3d-mcp-general` | `aura3d-mcp` | `AURA-MOAT` | 19 | 8738 | 54659 | 8148 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `controls-general` | `controls` | `AURA-CORE` | 32 | 9941 | 73250 | 405 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `core-general` | `core` | `AURA-CORE` | 16 | 1323 | 9122 | 642 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `create-aura3d-general` | `create-aura3d` | `AURA-MOAT` | 27 | 9485 | 81691 | 1081 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `debug-general` | `debug` | `AURA-MOAT` | 27 | 4053 | 35467 | 1858 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `ecs-general` | `ecs` | `COMPATIBILITY-ONLY` | 30 | 1483 | 10177 | 754 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `editor-runtime-general` | `editor-runtime` | `OPTIONAL-PLUGIN` | 46 | 8149 | 53857 | 170 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `engine-browser-media` | `engine` | `BROWSER-STANDARD` | 4 | 524 | 3183 | 19 | Keep browser capture separate from Node encoding and publishing. |
| `engine-general` | `engine` | `AURA-MOAT` | 923 | 264029 | 2525179 | 20289 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `engine-node-media-publishing` | `engine` | `OPTIONAL-PLUGIN` | 9 | 1563 | 10675 | 17 | Keep Node/cloud/FFmpeg ownership isolated behind the dedicated media-node export; never include it in browser entries. |
| `game-general` | `game` | `AURA-MOAT` | 87 | 18852 | 160601 | 8939 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `input-general` | `input` | `AURA-CORE` | 20 | 3830 | 29315 | 145 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `math-general` | `math` | `AURA-CORE` | 95 | 15948 | 141835 | 1616 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `navigation-recast-general` | `navigation-recast` | `EXTERNAL-ADAPTER` | 1 | 310 | 3136 | 0 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `physics-authored-arcade-motion` | `physics` | `AURA-MOAT` | 4 | 1597 | 11038 | 27 | Keep explicitly non-physical deterministic motion and sampling; never present it as rigid-body simulation. |
| `physics-general` | `physics` | `COMPATIBILITY-ONLY` | 42 | 24201 | 227005 | 6205 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `physics-rapier-contract` | `physics` | `EXTERNAL-ADAPTER` | 11 | 3201 | 27752 | 416 | Keep backend-neutral public descriptors over the sole Rapier physical solver. |
| `physics-rapier-general` | `physics-rapier` | `EXTERNAL-ADAPTER` | 7 | 1557 | 17984 | 4149 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `product-studio-general` | `product-studio` | `AURA-MOAT` | 13 | 740 | 5163 | 13 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `react-general` | `react` | `EXTERNAL-ADAPTER` | 1 | 1626 | 15803 | 0 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `rendering-general` | `rendering` | `AURA-CORE` | 1073 | 365748 | 3958633 | 15096 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `scene-general` | `scene` | `AURA-CORE` | 35 | 7662 | 68201 | 2739 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `scripting-general` | `scripting` | `COMPATIBILITY-ONLY` | 22 | 4123 | 29024 | 60 | Retain under the package disposition; reassess only with consumer and migration evidence. |
| `workflows-general` | `workflows` | `AURA-MOAT` | 23 | 1183 | 8347 | 10 | Retain under the package disposition; reassess only with consumer and migration evidence. |

## External-candidate maintenance lock

A metadata score is not a selection. The retained decisions are bound to runtime, bundle, determinism, disposal, worker, and isolated security measurements; future dependency changes must rerun the same evidence.

| Candidate | Version | License | Modified | Freshness | Integrity | Exit-risk note |
| --- | --- | --- | --- | --- | --- | --- |
| `@dimforge/rapier3d` | `0.20.0` | Apache-2.0 | 2026-08-08 | active | `sha512-Tj5dwOG5kXgcN/JRgOLTk64UFBd9KkaCAsWHcmPXOcyuBX6Vo7/ptSwS6zW++NvZebjJOW9/njmIqTM4VsaUog==` | medium until adapter boundary is proven; tarball 985990 B; all-export browser gzip requires explicit WASM loader (✘ [ERROR] No loader is configured for ".wasm" files: node_modules/@dimforge/rapier3d/rapier_wasm3d_bg.wasm      node_modules/@dimforge/rapier3d/rapier_wasm3d.js:2:22:       2 │ import * as wasm from "./rapier_wasm3d_bg.wasm";         ╵                       ~~~~~~~~~~~~~~~~~~~~~~~~~); isolated npm audit 0 vulnerabilities |
| `@dimforge/rapier3d-compat` | `0.20.0` | Apache-2.0 | 2026-08-08 | active | `sha512-X4W9pJBdGRX5CO3c/gUNjBFEFG2fn4nYxp9k8STdBDaLa0/w5XTW2ArpayS+9jGFojTi3uFSOWAElCd4rkpekA==` | medium until adapter boundary is proven; tarball 3316431 B; all-export browser gzip 1088423 B; isolated npm audit 0 vulnerabilities |
| `recast-navigation` | `0.43.1` | MIT | 2026-02-04 | active | `sha512-BVBQEHE6uqD36opJomVkI5TxMVZ8bBLdDn90mYtBUYJnNlqEuNFOL8DH8lLOksfVVaC+kjykYuS57P6MrxVB7A==` | medium until adapter boundary is proven; tarball 9302 B; all-export browser gzip 258473 B; isolated npm audit 0 vulnerabilities |
| `howler` | `2.2.4` | MIT | 2023-09-19 | aging | `sha512-iARIBPgcQrwtEr+tALF+rapJ8qSc+Set2GJQl7xT1MQzWaVkFebdJhR3alVlSiUf5U7nAANKuj3aWpwerocD5w==` | medium until adapter boundary is proven; tarball 72709 B; all-export browser gzip 15336 B; isolated npm audit 0 vulnerabilities |
| `yuka` | `0.7.8` | MIT | 2022-09-17 | dormant-risk | `sha512-G/pFcMZh2Azz7Yy500NSV1jQ0Ru7h9hTNyEW+HjRXcdzjJIyp/3mCGspnx7VJVP06zxORqK6mkl5TywLqVUnVg==` | high; tarball 204105 B; all-export browser gzip 64295 B; isolated npm audit 0 vulnerabilities |
| `bitecs` | `0.4.0` | MPL-2.0 | 2025-12-06 | active | `sha512-ho6Zop/L79DRTnBAfakPpGPuX7y0+lAjX06CpaAW+5tnAc7BH3L3RlSrWAXAqwnQGDZ10GsoxaxyTTsddlun3g==` | medium until adapter boundary is proven; tarball 358155 B; all-export browser gzip 6663 B; isolated npm audit 0 vulnerabilities |
| `miniplex` | `2.0.0` | MIT | 2023-07-16 | dormant-risk | `sha512-pJlxmlPf5Qyx12amgOCyRE6Lzw28ct2G0lF9xn7/xudLtA/xDOUnCIU2xOxCk8GkjePYctcNpjmFshJp/Ht66A==` | high; tarball 17283 B; all-export browser gzip 8824 B; isolated npm audit 0 vulnerabilities |

## Consumer and removal truth

The machine report retains the complete per-package paths for source, dynamic-import, route, fixture, generator/CLI, docs, and installed-consumer evidence. A package with zero direct source consumers is not deletable when its public exports, generators, docs, fixtures, or external-consumer proofs remain. All 27 packages publish at least one export, so none is a `DELETE-NOW` package in this inventory.

Known overlap queues:

- **physical integration:** single selected owner; PhysicsWorld is the backend-neutral public contract. Owners: @dimforge/rapier3d-compat through @aura3d/physics-rapier.
- **authored-unit arcade motion:** non-physical capability with one semantic owner split into low-level and public layers. Owners: KinematicBody/KinematicWorld, ArcadeVehicleTelemetry, GameRuntime.
- **navigation and crowd:** single selected owner after the major-version migration. Owners: optional Recast/Detour adapter.
- **audio context/mixing/effects:** single selected browser-standard owner; Howler rejected because it would duplicate context, cache, playback, spatial, and unlock ownership. Owners: @aura3d/audio over Web Audio.
- **media encoding/publishing:** browser and Node ownership separated by public export graph and browser-entry purity tests. Owners: browser capture/encoders in browser exports, FFmpeg/cloud/YouTube adapters in @aura3d/engine/media-node.

## Architecture lock

The source-addition baseline is `ce01b95f6a200175b3db7d47f30f8e6fea911018`. Every added `packages/*/src` file after that commit must be mapped to an existing ADR in `tools/final-subsystem-ownership/adr-registry.json`; the current missing-ADR count is **0**. A new package also fails because it has no disposition.

## Decision boundary

No source is deleted by this audit. `DEPRECATE-REMOVE` means a candidate migration queue requiring Phase 2 bake-off, R8 deletion proof, semver review, migration tests, and rollback. `EVIDENCE-ONLY` means the code cannot support a shipped runtime claim and should move only after its consumers are relocated. Dormant-risk libraries are not selected merely because they are familiar.
