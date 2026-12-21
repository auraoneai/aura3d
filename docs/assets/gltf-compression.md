# glTF compression decoders

The asset pipeline (`@aura3d/assets`, `GLTFLoader`) decodes compressed meshes and textures through decoders you deploy with the app. Decoder files are served same-origin by `auraDecodersPlugin` from `@aura3d/assets/vite`; see [decoder deployment](decoder-deployment.md). To produce compressed files, `aura3d assets optimize --file ... --meshopt` writes Meshopt geometry and `@aura3d/assets/exporters` has `exportDRACO` and `exportKTX2`.

## Current Code

- `packages/assets/src/GLTFCompressionDecoders.ts`
- `packages/assets/src/GLTFLoader.ts`
- `packages/assets/src/KTX2BasisTextureTranscoder.ts`
- `tests/browser/asset-compression-browser.spec.ts`
- `tests/assets/`

## Supported Paths

- `KHR_draco_mesh_compression` through a configured Draco decoder.
- `EXT_meshopt_compression` through a configured Meshopt decoder.
- `KHR_texture_basisu` / KTX2-facing texture transcoding helpers.
- Loader diagnostics for required extensions that cannot be decoded in the current environment. A missing decoder raises `AssetDecoderUnavailable` and never falls back silently; a strict CSP that blocks the Basis transcoder reports `KTX2_CSP_BLOCKED` ([error codes](../agents/error-codes.md)).

## Verification

Useful focused checks:

```sh
pnpm exec vitest run --config tests/assets/vitest.config.ts
pnpm exec playwright test tests/browser/asset-compression-browser.spec.ts
```

## Boundaries

Compression support depends on decoder availability and browser/runtime environment. Do not document universal Draco, Meshopt, KTX2, or Basis behavior without a passing route, unit test, and report for that exact path.
