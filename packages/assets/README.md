# @aura3d/assets

The asset runtime of Aura3D: asset identity, loading, caching, dependency
tracking, import pipelines, worker job boundaries and the GLB/glTF, texture,
audio, material and scene loaders. `@aura3d/engine/assets` re-exports the full
entry, and `createAuraApp` uses this package when it mounts `model(assets.x)`.

Most apps never import it directly. They admit files with
[`@aura3d/cli`](../aura3d-cli/README.md) (`assets add`), import the generated
`src/aura-assets.ts`, and pass `assets.<name>` to `model(...)` from
`@aura3d/engine`. Use this package when you need a loader, the asset manager or
a format codec yourself.

## Entry points

| Specifier | Use it for |
| --- | --- |
| `@aura3d/assets` | The full entry (Node and bundlers; resolves to `./browser` under the `browser` condition). Also `@aura3d/engine/assets`. |
| `@aura3d/assets/browser` | Browser-safe entry with no `node:*` imports. Use it in browser code when your bundler does not apply the `browser` condition. |
| `@aura3d/assets/runtime` | Small startup set: `AssetManager`, `ImageLoader`, `TextureLoader`, `fetchBytes`, decoder registry, colour LUT parsing (`parseColorCube`, `bakeColorLutTexture`). |
| `@aura3d/assets/request-policy` | `mergeAssetRequestOptions`, `redactAssetUrl` and `eitherSignal` without any loader, for code that runs before assets load. |
| `@aura3d/assets/gltf-runtime` | glTF scene runtime: verified scene loading, animation mixer and runtime, serialization adapter, texture residency. |
| `@aura3d/assets/object-document` | `loadObjectDocument` and the object scene document. |
| `@aura3d/assets/importers` | Bounded native importers (each a documented subset with loss diagnostics): FBX, BVH, COLLADA, USD, 3MF, AMF, 3DS, VOX, VRML, PLY, STL, OBJ/MTL, SVG, LDraw, LWO, MD2, MDD, KMZ, Rhino, MaterialX, Gaussian splats, scalar volumes, scientific formats, colour LUTs. `aura3d assets convert` uses them. |
| `@aura3d/assets/exporters` | Exporters: glTF/GLB, OBJ, PLY, STL, USDZ, Draco, EXR, KTX2. |
| `@aura3d/assets/vite` | Vite plugins: `aura3d()` (decoders plus physics), `auraDecodersPlugin()` (same-origin Basis, Draco and Meshopt decoders, a build that loads only the Aura3D modules the app imports and, on Vite 8, one file for the code a page starts with), `auraPhysicsPlugin()`. |
| `@aura3d/assets/vite-client` | Type declarations for the decoder plugin's virtual module. |

The package loads only the renderer and animation modules it uses (`@aura3d/rendering/asset-runtime` and
`@aura3d/animation/asset-runtime`), so an app that imports it next to `@aura3d/engine` does not make its bundler parse
the whole renderer a second time. Before 6.5.1 such an app needed about 2.2 GB of Node heap to build; it now needs about
1.8 GB. Most apps can avoid the second copy completely by importing `@aura3d/engine/assets` instead.

`LICENSE` and `THIRD_PARTY_NOTICES.md` ship in the package.

## Main exports

- `AssetManager`, `AssetRegistry`, `AssetCache`, `AssetHandle`: registration,
  load requests, cache retention, cancellation, retry of transient failures,
  progress, release and disposal.
- `AssetLoader`, `AssetLoadRequest`, `AssetLoadError`, `LoadContext`: loader
  contracts, URL resolution, abort handling and recoverable failures.
  `AssetIntegrityError`, `AssetPolicyError` and `AssetSizeError` are never
  retried ([error codes](../../docs/agents/error-codes.md)).
- `AssetDependencyGraph`: dependency ownership and release order.
- `ImportPipeline`, `ImportStage`, `createMeshOptimizationStage`,
  `createTextureMipGenerationStage`: explicit import stages.
- `GLTFLoader`: glTF and GLB with streamed external buffers, named scenes, PBR
  material extensions, `EXT_meshopt_compression` and
  `KHR_draco_mesh_compression` decode hooks, skins and animation clips.
- `ImageLoader`, `TextureLoader`, `MaterialLoader`, `ShaderLoader`,
  `AudioLoader`, `SceneLoader`, `EXRLoader` (every OpenEXR compression), `HDRLoader`: built-in loaders.
- `loadRenderableAsset`, `createRenderableScene`, `inspectGLTFAsset`,
  `createAssetCompatibilityReport`: load or inspect a model outside the scene builder.
- `FormatRegistry`, `createBuiltinFormatRegistry`: register format adapters
  (the default registry contains glTF only).
- `WorkerAssetJobs`: worker scheduling for CPU-side asset work with abort handling.

## Example: prepare a colour grade at startup

```ts
import { parseColorCube, bakeColorLutTexture } from "@aura3d/assets/runtime";

export function prepareGrade(cubeText: string) {
  const lut = parseColorCube(cubeText);
  return bakeColorLutTexture(lut);
}
```

Keep format-specific work on the route that needs it. A decoder entry point
alone does not install the codec: deploy the decoder files with
`auraDecodersPlugin` ([decoder deployment](../../docs/assets/decoder-deployment.md)).

## Related

- [Asset workflow](../../docs/agents/asset-workflow.md): find, generate, admit and use typed assets.
- [Typed asset readiness](../../docs/api/assets.md): manifest, provenance and release validation.
- [Native formats](../../docs/api/native-formats.md) and [format conformance](../../docs/assets/native-format-conformance.md).
- [glTF compression](../../docs/assets/gltf-compression.md).

Tests: `tests/unit/assets/`, `tests/unit/workstream5-runtime.test.ts`, `tests/browser/asset-texture-browser.spec.ts`. Export and import consistency: `pnpm verify:exports`, `pnpm verify:imports`.
