# s05b-formats: what changes for existing apps and games

Scope: model formats other than glTF, and the exporters. An app that loads only glTF or
GLB models and exports nothing sees one change: the size note in the last section.

## Models in OBJ, FBX, STL, PLY and the other built-in formats load without a format registry

Before, `model(assets.x)` with a non-glTF file threw `uses unsupported format` when the
app was created, unless the app built a registry and passed it as `formatRegistry`.
Now these formats load with no registry: OBJ, FBX, USD (`.usd`, `.usda`, `.usdz`),
COLLADA, 3MF, AMF, 3DS, VRML, LDraw, KMZ, PLY, STL, VOX, PCD, PDB, VTK, XYZ, G-code,
MD2 and SVG. Rhino 3DM still needs a decoder supplied by the app.

Before:

```ts
import { createAuraApp, defineModelAssets, model, scene } from "@aura3d/engine";
import { createNativeFormatRegistry } from "@aura3d/assets/importers";

const assets = defineModelAssets({ part: { url: "/models/part.stl", sha256: "<digest>" } });
createAuraApp("#app", { scene: scene().add(model(assets.refs.part)), formatRegistry: createNativeFormatRegistry() });
```

After:

```ts
import { createAuraApp, defineModelAssets, model, scene } from "@aura3d/engine";

const assets = defineModelAssets({ part: { url: "/models/part.stl", sha256: "<digest>" } });
createAuraApp("#app", { scene: scene().add(model(assets.refs.part)) });
```

Nothing has to change in an app that already passes `formatRegistry`. An explicit
registry is still authoritative: a format that is not in it is rejected as before.
Dropping `createNativeFormatRegistry()` removes the import of
`@aura3d/assets/importers`, which carries every parser, from the app's first download.

An app that relied on the old error to reject non-glTF files must now reject them
itself, or pass `formatRegistry: createDefaultFormatRegistry()` (glTF only).

`loadRenderableAsset(url)` changes the same way: it used to reject these formats with
`No native format adapter can load ...` and now loads them.

Two effects that follow:

- `app.disposeAsync()` waits for these models to release their parsed asset, as it
  already did for an app with a `formatRegistry`.
- With `worker: true`, a non-glTF model used to be rejected on the page before the
  worker started. It now passes that check, and the worker mounts the scene through
  the same renderer, so the model is loaded there. This path was not run in this step.
  One known difference from the page: the worker's teardown does not wait for the
  model's parsed asset to be released (the page's `disposeAsync()` does), so the
  release finishes after the worker reports it is disposed.

## FBX models show their vertex colours

The FBX loader used to drop `LayerElementColor`. A painted FBX mesh loaded with the
material colour only. It now carries its first vertex colour set, so such a model looks
different: the vertex colours multiply the material colour. An FBX file without a colour
layer renders as before.

## FBX and USD models with parts that share a name render every part

When two FBX models, or two USD `Mesh` prims under different parents, had the same
name, every one of them was drawn with the geometry of the last. Each part now has its
own geometry, so such a model can look different (it is now complete).

The mesh names in the loaded asset change for those files: the second mesh named `Part`
is now `Part_1`, the third `Part_2`. Code that finds a mesh by name in `asset.meshes`
must account for the suffix. Files whose part names are already distinct are unaffected.

This fix is in the FBX and USD loaders only. The same collision still exists for glTF
files whose meshes share a name; it was reported to the loading step.

## A scene built in code can be exported

Before, `exportGLTF`, `exportOBJ`, `exportSTL`, `exportPLY` and `exportUSDZ` accepted a
scene that could only be produced from a loaded glTF asset. `sceneFromRenderItems` now
builds that input from render items (geometry, material, world matrix):

```ts
import { Geometry, PBRMaterial, type RenderItem } from "@aura3d/rendering";
import { exportGLTF, sceneFromRenderItems } from "@aura3d/assets/exporters";

const items: RenderItem[] = [
  { geometry: Geometry.box(), material: new PBRMaterial({ baseColor: [0.8, 0.1, 0.1, 1] }), label: "crate" }
];
const glb = exportGLTF(sceneFromRenderItems(items), { binary: true });
```

Limits to know: this works from render items, which code using the rendering API has.
There is still no single call that exports a `scene()` builder or a running app.
Textures, skeletons, cameras, lights and animation are not part of a draw list; export
a loaded model with `sceneFromGLTFAsset` to keep them.

## An MTL material library can be loaded in the browser

`MTLLoader` and `parseMTL` in `@aura3d/assets/importers` read a material library on
its own. The existing `MTLLoaderThreeCompat` is unchanged and still needs Node.

```ts
import { LoadContext } from "@aura3d/assets";
import { MTLLoader } from "@aura3d/assets/importers";

const library = await new MTLLoader().load({ url: "/models/car.mtl" }, new LoadContext());
library.get("paint")?.baseColor;
```

`OBJLoader` already read the libraries an OBJ file names; that is unchanged.

## Size of the first download

Parsers are separate modules that load with the first file of their format.

- Built with Vite 7 (Rollup): the entry chunk of a one-cube app grows by 1,834 bytes
  gzip (1,676,335 to 1,678,169). No parser is in it.
- Built with esbuild code splitting: the first download grows by 27,566 bytes gzip
  (2,026,364 to 2,053,930), because the OBJ, PLY/STL and 3MF parsers, which the
  `@aura3d/assets` browser entry already re-exports, are now reachable and esbuild
  loads them up front. The other parsers stay on demand.

These numbers come from scripts written for this step, not from the repository's bundle
report.
