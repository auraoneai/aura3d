# Step s05-loading: what changes for existing Aura3D games and apps

Nothing changes for an existing app unless it adopts one of the additions below, with two exceptions that are described in their own sections: a glTF whose meshes share a name now draws every mesh, and a glTF texture that names a texture-coordinate set other than 0 or 1 (or an unlit material's texture on any set other than 0) is now drawn from that set. No committed model is affected by the second one. No default or name changed.

## A model can now be loaded from a URL without a SHA-256

Before, the scene API refused any model that was not a typed asset with a hash. The only way to show a file whose bytes are not known at build time (a user upload, a CDN file that changes) was to leave the scene API and drive the low-level loaders.

Before (rejected at mount with "inline model definitions without manifest hashes are blocked from the production bridge"):

```ts
import { defineAuraAssets, model, scene } from "@aura3d/engine";

const assets = defineAuraAssets({ robot: { type: "model", format: "glb", url: "/models/robot.glb" } });
scene().add(model(assets.robot));
```

After (opt-in, per model):

```ts
import { model, scene } from "@aura3d/engine";

const robot = model.unverifiedUrl("/models/robot.glb");
scene().add(model(robot));
```

The typed path is unchanged and is still the default for shipped assets: `defineModelAssets` and `aura3d assets add` keep verifying the SHA-256, and a wrong digest still draws nothing. A model loaded through `model.unverifiedUrl` is listed in `app.diagnostics().assets` with `provenance.source: "unsafe-url"` and `provenance.unverifiedOptIn: true`, and adds one line to `app.diagnostics().warnings`. Code that treats any warning as a failure will see that line.

`aura3d assets validate --source` and the assets step of `aura3d verify` still report a raw `.glb` or `.gltf` URL in source as a failure. That gate was not changed.

The removed 4.x helper `unsafeModelUrl` was not brought back and stays blocked. Do not migrate to it.

## Meshopt-compressed models load without the decoder plugin

Before, a model that uses `EXT_meshopt_compression` failed with `AssetDecoderUnavailable:meshopt:/aura-decoders/meshopt/meshopt_decoder.mjs` unless the app added `auraDecodersPlugin()` to its Vite config or copied the decoder directory. Now it loads with no configuration: when no decoder file is served at the decoder URL, the engine loads the Meshopt decoder it ships with. An app that already uses the plugin keeps loading the deployed file, and nothing changes for it.

An app that relied on that failure (for example, a test asserting that a Meshopt model is rejected without the plugin) will now see the model load. A bundler adds one on-demand chunk of about 29 kB for the decoder; it is fetched only when a Meshopt-compressed model is loaded.

Draco and KTX2/Basis are unchanged: they still need `auraDecodersPlugin()` or a copied decoder directory.

## The decoder plugin accepts a relative Vite base

Before, `auraDecodersPlugin()` stopped every Vite command, including the dev server, when the config had `base: "./"`, with "Vite base must be an absolute same-origin path without a query or fragment".

Now the dev server, `vite preview` and server-side builds work with `base: "./"` and no options. A client build needs two options, and stops with a message that names them when they are missing.

Before (failed):

```ts
export default defineConfig({ base: "./", plugins: [auraDecodersPlugin()] });
```

After:

```ts
export default defineConfig({
  base: "./",
  plugins: [auraDecodersPlugin({ basePath: "/my-app/aura-decoders/", outputPath: "aura-decoders" })]
});
```

Configs with an absolute base are unaffected.

## A loading manager is available on every app

New, optional: `createAuraApp({ loading })` sets a base path, a URL modifier, request headers, credentials and cross-origin mode for the app's models, and reports item events. `app.loading` exposes `itemsLoaded`, `itemsTotal`, `itemsFailed`, `loading`, `items()`, `subscribe`, `resolveUrl`, `setUrlModifier` and `track`.

Before, an app that wanted "3 of 7 assets loaded" had to count `onAssetProgress` events itself, and could not rewrite a model URL (to switch CDN host or add a version) without rebuilding its asset refs.

Before:

```ts
let done = 0;
createAuraApp(canvas, { scene, onAssetProgress: (event) => { if (event.loaded === event.total) done += 1; } });
```

After:

```ts
const app = createAuraApp(canvas, {
  scene,
  loading: { onProgress: (url, loaded, total) => progressBar.set(loaded / total), onLoad: () => progressBar.hide() }
});
```

`onAssetProgress` and `onAssetError` are unchanged. An app that does not pass `loading` behaves as before: no URL is rewritten and no request setting is added. `app.loading` is present on every main-thread app and reports its model loads.

## Behaviour fix: glTF meshes that share a name no longer overwrite each other

This defect predates the parity work. When two meshes in one glTF file had the same name (many exporters write "Primitive", "Mesh" or "Cube" for every mesh), the loader keyed geometry by that name, so the last mesh replaced the others: every node that used one of those meshes drew the last one, and the model's bounds were wrong. A glTF with a 10-wide mesh at z = 5 and a 7-tall mesh on a node at x = 20 reported bounds max (21, 7, 0) when both were named "Primitive", against (21, 7, 5) with distinct names.

Now each mesh keeps its own geometry. A model that was affected will look different after this change: the missing parts appear, and its bounds, and so any `scaleMode: "fit"` or `targetHeight` sizing, are computed from the whole model. A model whose mesh names are all distinct is unchanged.

What stays the same for code: the scene node names you pass to `hiddenNodeNames` and `nodeTransforms` are still the authored names.

What changes for code that reads the loaded asset: in `asset.meshes`, a mesh that repeats an earlier mesh's name now has `name` suffixed with `#<mesh index>` (for example `"Primitive#1"`), so `name` is distinct within an asset. The authored name is in the new optional field `authoredName`, which is set only on a renamed mesh. Morph-target aliases built from the mesh name (`"<mesh>-morph-1"`, `"<mesh>.target-0"`) follow the suffixed name for a renamed mesh; named morph targets are unaffected.

Before (both nodes drew the triangle, the quad was lost):

```ts
asset.meshes.map((mesh) => mesh.name); // ["Primitive", "Primitive"]
```

After:

```ts
asset.meshes.map((mesh) => mesh.name);                      // ["Primitive", "Primitive#1"]
asset.meshes.map((mesh) => mesh.authoredName ?? mesh.name); // ["Primitive", "Primitive"]
```

## An HDR environment can be given by URL, without a cast

Before, `environments.hdri` took only a branded texture asset ref, so passing a plain HDR URL needed `as never`:

```ts
environments.hdri({ texture: { type: "texture", format: "hdr", url: "/hdri/studio.hdr" } as never, intensity: 1 });
```

After:

```ts
environments.hdri({ url: "/hdri/studio.hdr", intensity: 1 });
```

Existing calls are unaffected: the typed `texture` form is unchanged, the old cast form still compiles and runs, and `Parameters<typeof environments.hdri>[0]` still names the typed-asset options (one game uses that type). Nothing renders differently.

## `texture.load` decodes Radiance `.hdr` files

Before, `texture.load("/x.hdr")` went to the browser image decoder and failed, because browsers do not decode `.hdr`. Now it returns a linear half-float texture. Code that caught that failure for `.hdr` URLs will now receive a texture. Other formats are unchanged.

## New: `texture.loadCube(urls)` and `loaderUtils`

Both are additions and change nothing for existing code.

`texture.loadCube([px, nx, py, ny, pz, nz])` fetches six face images and returns a cube texture. Before, an app had to fetch and decode the six images itself and pass the decoded faces to `texture.cube`.

Before:

```ts
const images = await Promise.all(urls.map(async (url) => createImageBitmap(await (await fetch(url)).blob())));
const sky = texture.cube(images);
```

After:

```ts
const sky = await texture.loadCube(urls);
```

`loaderUtils` (`extractUrlBase`, `resolveUrl`, `decodeText`) is exported from `@aura3d/assets` for code that writes its own loader.

## glTF textures on TEXCOORD_2, TEXCOORD_3, and unlit textures on TEXCOORD_1

This is a behaviour fix that changes pixels for the models it applies to.

Before, render geometry carried TEXCOORD_0 and TEXCOORD_1 only. A texture that named TEXCOORD_2 or TEXCOORD_3 was drawn from TEXCOORD_0, and a `KHR_materials_unlit` material always drew its base colour texture from TEXCOORD_0, whatever set the file named (through `texCoord` or through `KHR_texture_transform.texCoord`).

Now a mesh carries TEXCOORD_0 and the lowest further set its materials sample, so a texture on TEXCOORD_2 or TEXCOORD_3 is drawn from that set, and an unlit base colour texture is drawn from the set it names.

Who sees a change: a model with a material texture on set 2 or 3, or an unlit material with a base colour texture on a set other than 0. Such a model was drawn with the wrong texture coordinates before and is drawn as authored now. None of the 1977 `.glb` and `.gltf` files committed to this repository is in either group (38 carry a TEXCOORD_2 attribute that no material samples), so no existing game changes.

What is still short: a material that reads two different further sets (for example an occlusion map on TEXCOORD_1 and an emissive map on TEXCOORD_2) draws the higher one from TEXCOORD_0, and a skinned mesh draws every texture from TEXCOORD_0. Both are reported, not hidden: `resources.materialFidelityDiagnostics` lists each texture with `issue: "unsupported-texcoord-set"`, the requested `texCoord` and the `renderedTexCoord`.

For code that reads those diagnostics: `renderedTexCoord` is the glTF set that was drawn. Before it could only be 0 or 1; it can now be 2 or 3. `unsupportedTexCoordDrawItems` in an inspection report is lower for a model whose only further set is 2 or 3 (it is now drawn correctly, so it is no longer counted). The `detail` sentence of the diagnostic was reworded.

No code change is needed in an app.

## New: lights inside a model file, with `embeddedLights: true`

Nothing changes for an existing app. The lights authored inside a glTF file (`KHR_lights_punctual`) are still ignored by default, exactly as before.

Nine committed models carry such lights, so turning them on by default would have changed how those models and the scenes around them look: `assets/library/environments/modular/quaternius-downtown-street-kit.glb` (2 point lights), `assets/library/vehicles/air-space-sea/quaternius-flying-gun-drone.glb` (2 directional), `fixtures/advanced-gallery/assets/data-galaxy-core-blender/data-galaxy-core-blender.glb` (4 point), `fixtures/advanced-gallery/assets/ocean-observatory-cinematic-blender/ocean-observatory-cinematic-blender.glb` (3 point), `fixtures/advanced-gallery/assets/physics-robotics-testbed-blender/physics-robotics-testbed-blender.glb` (1 point), `fixtures/advanced-gallery/assets/water-cinematic-marina-blender/water-cinematic-marina-blender.glb` (3 point), `public/aura-assets/arenaNeonDowntownTextured.312f2320.glb` (2 point), `public/aura-assets/quaterniusFlyingGunDrone.0266e144.glb` and `public/aura-assets/quaterniusFlyingGunDrone.af82b5b4.glb` (2 directional each).

A game that wants a model's own lights now asks for them, where before it had to re-create each light by hand with `lights.point(...)` at the right place and keep it in step with the model.

Before:

```ts
scene()
  .add(model(assets.streetLamp, { name: "lamp", position: [2, 0, 0] }))
  .add(lights.point({ name: "lamp-bulb", position: [2, 3.1, 0], intensity: 40, color: "#ffd9a0" }));
```

After:

```ts
scene().add(model(assets.streetLamp, { name: "lamp", position: [2, 0, 0], embeddedLights: true }));
```

Three things to know before turning it on for one of the nine models above. The intensity in the file is used as written, as three.js uses it; the Blender exports among them carry point-light values between 4,600 and 29,000, which is very bright at scene scale, so check the picture. Embedded lights cast no shadows. A scene that has no `lights.*` node of its own keeps the engine's default lighting and gets the file's lights on top.

A loaded `GLTFAsset` has one new field: `asset.lights[i].authoredRange` is the range the file wrote, and is absent when the file wrote none. `asset.lights[i].range` is unchanged (it still reports 10 for a light with no authored range).

## Found defect that was not changed: NEAREST texture filtering on WebGL2

Nothing was changed here. This section records a defect for the owner to decide on, because the fix changes how existing models look.

A glTF texture whose sampler asks for NEAREST filtering (pixel-art textures, colour palettes, lookup atlases) is drawn with linear filtering on WebGL2, and with nearest filtering on WebGPU. So the same model looks blurred on one backend and crisp on the other.

Evidence (software WebGL2 and software WebGPU, SwiftShader): a 2 x 2 image (red, green over blue, yellow) on an unlit quad, loaded through `model(model.unverifiedUrl(url))` with `output: { toneMapping: "none" }`. The pixel at the centre of the quad reads `188, 190, 137` on WebGL2, a blend of all four texels, and `255, 255, 0` on WebGPU. The WebGL2 frame is a smooth gradient; the WebGPU frame is four flat squares.

Cause: `createSampler` in `packages/assets/src/GLTFRenderResources.ts` gives every glTF sampler `maxAnisotropy: 8`. The WebGL2 backend applies that value whatever the filters are (`packages/rendering/src/webgl2/Samplers.ts`, `applySamplerAnisotropy`), and anisotropic filtering replaces nearest filtering. The WebGPU backend already drops anisotropy unless all three filters are linear. three.js skips anisotropy for a nearest filter.

The fix that was tested and then reverted, in `createSampler`:

```ts
// before
maxAnisotropy: 8
// after
maxAnisotropy: descriptor.magFilter === "nearest" || descriptor.minFilter.startsWith("nearest") ? 1 : 8
```

With it, WebGL2 reads `255, 255, 0`, the same as WebGPU.

Why it was not applied: these 17 committed models use a nearest sampler and would change from blurred to crisp on WebGL2.

- `benchmarks/quality-rebuild/scenes/prd05/derived/cesium-man.f330915f.glb`
- `fixtures/asset-corpus/cesium-man.glb`
- `fixtures/asset-corpus/normal-tangent-test.glb`
- `fixtures/three-compat/assets/corpus/cesium-man.glb`
- `fixtures/threejs-parity/assets/physics/duck.glb`
- `fixtures/threejs-parity/assets/vehicles/car-concept.glb`
- `packages/create-aura3d/templates/animation-studio/public/hifi-cast/CesiumMan.glb`
- `packages/create-aura3d/templates/animation-studio/public/hifi-cast/rpm/cesiumman.glb`
- `public/aura-assets/diamondAthleteClean.43c2d5ab.glb`
- `public/aura-assets/diamondCrowdAthlete.00a45874.glb`
- `public/aura-assets/gravityPlanetEarth.05a5aea9.glb`
- `public/aura-assets/pulseReactorEncounterWorld.9723eba7.glb`
- `public/aura-assets/pulseRunnerCraft.0146f91b.glb`
- `public/aura-assets/pulseTerminalSentry.0d38226c.glb`
- `public/aura-assets/showcaseSouthGardaTrack.419da366.glb`
- `tests/assets/corpus/khronos/CesiumMan/CesiumMan.glb`
- `tools/three-bridge/public/aura-assets/city-block.6844cde3.glb`

The matrix row `Render integration: glTF to renderable scene` is set to `weaker` with this note until the owner decides.

## Other findings recorded for existing apps (nothing changed)

- **Plain apps tone-map differently on the two backends.** With no authored output, an unlit `#ff0000` surface reads `241, 32, 32` on WebGL2 and `198, 0, 0` on WebGPU; white reads 239 against 198. With `output: { toneMapping: "none" }` both read `254, 0, 0`. The WebGPU tone pass runs the older per-channel neutral curve where WebGL2 runs Khronos PBR Neutral. This is a renderer difference, reported to the lead; it is not a loading change.
- **A skinned model with a `KHR_materials_unlit` material does not mount on WebGPU.** The app fails with "Generated WebGPU unlit does not support draw IDs, graphs, skinning or morphs". It draws correctly on WebGL2. An app that forces `renderer: { backend: "webgpu", allowFallback: false }` and loads such a model fails at mount.
- **`EXT_mesh_gpu_instancing` with an application-specific attribute fails to load.** A node whose instancing attributes include anything other than `TRANSLATION`, `ROTATION`, `SCALE` and `_COLOR_0` is rejected with "attribute ... is unsupported". three.js loads such a file.
- **Run-time material variant switching has no effect in a `createAuraApp` scene.** `app.nodes.require(id).materials.setMaterialVariant(name)` leaves the picture unchanged and `materialVariants()` returns an empty list. Selecting the variant when the model is declared works: `model(asset, { variant: "green" })`.
