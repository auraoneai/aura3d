# Migrating three.js code to Aura3D

Version: 6.5.2

Current release: Aura3D 6.5.2.

## Current migration surface

Aura3D is a standalone engine with its own renderer (`@aura3d/rendering`) and no `three` dependency. There is no compatibility package: a port is a rewrite of the scene against `@aura3d/engine`, helped by the `aura3d migrate three` codemod.

Start with [docs/migration/from-threejs.md](../migration/from-threejs.md). It covers the fast path (scaffold the closest template, run the codemod as a report, write the scene with the mapping table, admit assets as typed refs, run `aura3d check-deploy`) and the codemod's full mapping.

## What the codemod covers

`aura3d migrate three` maps 245 three.js constructs: 48 exact, 150 approximate, 47 with no equivalent and 0 pending (counted from `packages/aura3d-cli/src/migrate-three/mappings.ts`). Its output is an annotated worklist that names the Aura3D API for each construct, not a finished port. It does not make Aura3D a drop-in for every three.js API, addon, shader chunk or loader; a migration note should name the specific API or workflow that was ported and point to code and tests.

`@aura3d/engine` has no `three` dependency. Public Aura3D agent APIs, typed assets, templates, diagnostics, screenshots, runtime helpers and asset workflows run on Aura3D-owned runtime code.

## Camera projection

Renderer auto-framing has an explicit projection choice:

- `RenderSource.cameraProjection` defaults to `"perspective"`. Every scene that does not set it renders as before, so this is not a breaking change.
- Scenes that want a parallel projection set `cameraProjection: "orthographic"`. `createAutoFrameCamera` previously built only a perspective frustum, so such a scene renders differently (correctly) from how it did before.
- `cameraFrameOptions` is typed as `RendererCameraFrameOptions`, which is `PerspectiveCameraFrameOptions & OrthographicCameraFrameOptions`. It is a widening, so existing option objects still typecheck.

Routes that hardcoded a scale multiplier to size an asset inside a region can move to `fitSizeToRegion(region, { occupancy })`, which returns a `targetMaxDimension` for `model(asset, { targetMaxDimension })`. A hardcoded multiplier keeps working; it just does not follow the asset or scene when either changes size.

Claim boundary: these are `createAuraApp` root safe-API and `rendering` internal surfaces. They add camera and sizing capability. Named same-asset comparison routes pass their bounded protocols, and that evidence is not a blanket rendering-quality claim.

Migration wording and public-release notes are governed by `docs/project/product-studio-claim-registry.md`.

## WebGPU post-process helpers

Low-level WebGPU post-process shader builders and option normalizers import from `@aura3d/rendering/webgpu`. `runWebGPURenderToTextureProof` remains available from the root rendering package. This keeps optional WebGPU shader source off WebGL and template startup graphs while preserving the supported WebGPU escape hatch.

## 6.0: visual defaults are opt-out

Upgrading an Aura3D 5.x app: read [docs/migration/5-to-6.md](../migration/5-to-6.md) (every changed default, every opt-out key, readiness and governor changes, upgrade steps).

6.0 is a major release because existing scenes render differently with no code change. The 5.8/5.9 visual capabilities are on by default, chosen per quality tier (the app's `renderer.quality`, else `medium` on a coarse pointer and `high` elsewhere), and the runtime quality governor steps them down only on a measured frame-budget overrun. An explicit app setting always wins.

| Feature | 6.0.0 | 6.0.0 | Restore 5.9 |
| --- | --- | --- | --- |
| Ambient occlusion (GTAO, intensity 1, radius = camera distance x 0.08, 0.4-3 m) | authored only | `medium` and up | `effects: { ambientOcclusion: false }` |
| Screen-space reflections (intensity 0.6, roughness hint = the glossy surfaces') | authored only | `high` and up, scenes with a glossy surface | `effects: { screenSpaceReflections: false }` |
| Contact-hardening sun shadows | `shadow.contactHardening: true` only | `high` and up | `effects: { contactHardeningShadows: false }` or `shadow: { contactHardening: false }` |
| Bloom (threshold 1, intensity 0.3) | look only | `medium` and up when the scene and look author none | `effects: { bloom: false }` |
| Filmic grade (contrast 1.1, saturation 1.05, vibrance 0.15) + vignette 0.2 | look only | `medium` and up when the scene and look author none | `effects: { grade: false }` |
| Plain scene on `quality: "auto"` | direct path | HDR target (the defaults are post stages) | `effects: false` |
| Transmission / volume / dispersion | `material.studioGlass` scenes only | any `transmission > 0`, glTF too | `qualityRebuild: { flags: { A3D_QR_MATERIALS_TRANSMISSION: false } }` |
| Runtime decals | dropped | drawn | `qualityRebuild: { flags: { A3D_QR_VFX_DECALS: false } }` |
| glTF `MSFT_lod` | LOD0 only | distance LOD | `qualityRebuild: { flags: { A3D_QR_ASSETS_LOD: false } }` |

Re-check per game with a same-build A/B (`?aura3d-defaults=off` against the default URL): frame time on the slowest target device (`app.diagnostics().visualDefaults.steppedDown` shows what the governor dropped), dark creases from AO on hand-baked AO textures (opt out of AO), reflections on matte floors (opt out of SSR), and penumbra width on tuned sun shadows (opt out of contact hardening, or set `lightSize`). The full list is in the [CHANGELOG](../../CHANGELOG.md#600-2026-12-15) and the [5-to-6 guide](../migration/5-to-6.md).
