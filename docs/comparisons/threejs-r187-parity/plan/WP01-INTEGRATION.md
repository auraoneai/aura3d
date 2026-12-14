# WP01 integration baseline

The execution base is `709ea6eaa8d2073e6e78465e9a2db29cd6d94994`. Git ancestry verifies that the #1413 merge `f7efb8f2c2224a0b65409c3e8642dd1c8c6a6b80` is included. The diff from audited main `d36f6811b322c669fd67d93dc7dd418044f154ea` is empty across `packages`, `apps`, `tests` and `tools`. The matrix blob is `722b2ead64ce4e7f3eb651307b0801ada8e1589b`.

All 18 surviving `origin/parity/` refs are already integrated. This covers `d1-game`, `d2-devtools`, `d3-tools`, `d5-root`, `s02-bundle`, `s03-framecost`, `s04-materials`, `s05-loading`, `s05b-formats`, `s06-animation`, `s07-geometry`, `s07b-addons`, `s08-shading`, `s09-lights`, `s10-post`, `s11-textures`, `s12-webgpu` and `s13-math-audio-xr`.

For each surviving `origin/wip/parity-` ref, `git cherry origin/main <ref>` returned one distinct patch. Each file changed by the patch differs at current main. The decisions below apply to replaying the patches. The named work packages own any behavior and tests recovered from them.

| Ref suffix | Tip | Replay disposition | Follow-through |
| --- | --- | --- | --- |
| d1-game | `7f13945a3` | Rejected | WP07 verifies the current GLTF extension and loader behavior before extracting any needed change. |
| s02-bundle | `de383d5d4` | Rejected | WP04 compares the lazy actor and animation edges against the installed package graph. |
| s04-materials | `a57d630b6` | Rejected | WP05 checks material options, imported model overrides and render-state propagation together. |
| s05-loading | `7fbfddc9f` | Rejected | WP07/WP08 review Radiance axis orientation and resolution edge cases against the active decoder. |
| s07b-addons | `6b383432a` | Superseded | Preserve the CSV observations as historical context. The frozen register tracks the requirements. |
| s08-shading | `14b5a3eb5` | Rejected | WP05 reviews surface-slot propagation through primitives, imported models and instancing. |
| s09-lights | `9ac34e710` | Rejected | WP06 reconciles the existing light/shadow checks with F3–F6 and the decay sweep. |
| s11-textures | `e352ea749` | Superseded | Preserve the CSV observations as historical context. WP08 verifies the specific texture paths. |
| s12-webgpu | `0b65d8608` | Rejected | WP10 verifies graph lowering and actual generated pipeline compilation before adopting fragment-level changes. |
| s13-math-audio-xr | `1859c233d` | Rejected | WP14–WP16 compare the proposed tests and documentation to the current math, audio and XR implementations. |

Use the inherited #1413 evidence to identify regressions. The current baseline and the release candidate each require independent results recorded against their own artifacts.
