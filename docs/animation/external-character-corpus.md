# External animated character corpus

The checked set of externally authored skinned characters is small. It covers the loader, clip import and skinning paths. It does not support a claim that any marketplace character works. Back to [docs/animation/README.md](README.md).

## Assets

`tests/assets/corpus/animated-character-corpus.manifest.json` pins two Khronos glTF Sample Assets by revision and SHA-256:

| Id | File | License |
| --- | --- | --- |
| `cesium-man` | `tests/assets/corpus/khronos/CesiumMan/CesiumMan.glb` | CC-BY-4.0 with trademark limits (test evidence only, not product art) |
| `fox` | `tests/assets/corpus/khronos/Fox/Fox.glb` | CC-BY-4.0 |

Related GLB fixtures, including morph-target samples, live under `fixtures/asset-corpus/`. `tests/assets/gltf-animation-corpus.test.ts` checks the corpus.

## What it supports

- Import of glTF animation clips.
- Import of skeleton and skin data.
- Motion and pose diagnostics in route tests.

## What it does not support

- A claim that every third-party character imports correctly.
- A claim that every rig, retargeting setup, facial setup or controller workflow is production complete.
- A visual-quality claim without the matching browser screenshots and review reports.

To check your own character, run `npx @aura3d/cli@latest assets inspect ./hero.glb --animation --skeleton --morphs` and `npx @aura3d/cli@latest assets validate --skin ./hero.glb`, then capture rendered frames as described in [runtime-support.md](runtime-support.md).
