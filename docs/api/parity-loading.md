# Loading: three.js r187 parity additions

This page documents the loading capabilities added for parity with three.js 0.187.0. Each section names the three.js feature it matches, shows a working example, and states what was verified. Every rendered check quoted here ran on a software renderer (SwiftShader): software WebGL2, and software WebGPU where a section says so. None of it is evidence for a real GPU, a phone, or WebGPU on hardware.

The typed asset path (`aura3d assets add`, `defineModelAssets`, `model(assets.x)`) is unchanged and remains the documented default. See [assets.md](assets.md) and [model-loader.md](model-loader.md).

## Model from a URL: `model.unverifiedUrl(url, options?)`

three.js: `new GLTFLoader().load(url, onLoad)`.

`model.unverifiedUrl` returns an asset ref for a model that is fetched straight from a URL, with no pre-computed SHA-256. Pass the ref to `model(...)` like any typed asset.

```ts
import { camera, createAuraApp, model, scene } from "@aura3d/engine";

const robot = model.unverifiedUrl("https://cdn.example.com/models/robot.glb");

const app = createAuraApp(document.querySelector("canvas")!, {
  scene: scene()
    .camera(camera.perspective({ position: [0, 1, 4], target: [0, 1, 0], fov: 45 }))
    .add(model(robot, { name: "robot", scaleMode: "fit", targetMaxDimension: 2 }))
});
await app.ready();
```

A file the user picks or drops has no extension in its `blob:` URL, so name the format:

```ts
import { model, scene } from "@aura3d/engine";

function sceneForDroppedFile(file: File) {
  const dropped = model.unverifiedUrl(URL.createObjectURL(file), { format: "glb", id: "dropped-file" });
  return scene().add(model(dropped, { scaleMode: "fit", targetMaxDimension: 2 }));
}
```

### What you give up, and why the name says so

The typed path pins each file to a SHA-256. A file that was changed, truncated or swapped on the server fails to load instead of rendering, and a build is reproducible from its source and manifest. `model.unverifiedUrl` skips that check:

- The bytes at the URL are trusted as they arrive. Nothing detects a changed file.
- A build is no longer reproducible from its source alone.
- The model is not counted as a typed asset in scene evidence.

The trade is visible at runtime. `app.diagnostics().assets` lists the model with `provenance.source: "unsafe-url"` and `provenance.unverifiedOptIn: true`, and `app.diagnostics().warnings` carries one line per model:

```text
Model "robot" loads through model.unverifiedUrl with no SHA-256 check. For a release build, admit it with assets add and use the typed asset.
```

Use it for prototypes, user-supplied files and content whose bytes change by design. Use the typed path for anything you ship as a fixed asset.

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `id` | file name plus an 8-digit fingerprint of the whole URL | Asset id in diagnostics, and the default node id. The id `"unsafe"` is reserved and rejected. |
| `format` | the URL extension, else `"glb"` | Needed for `blob:`, `data:` and signed URLs without an extension. Formats other than `glb` and `gltf` need a format adapter, as on the typed path. |
| `request` | none | Fetch policy for the model and its dependencies: `headers`, `credentials`, `allowedOrigins`, `maxBytes`, `mode`, `cache`. |
| `bounds` | none | Authored size in metres, used by `scaleMode` fitting before the file loads. |
| `animations` | none | Clip names inside the file, for `AnimationController` and tooling. |
| `license` | `"unknown"` | License text carried in the asset metadata. |

Accepted URLs are `http:`, `https:`, `blob:`, `data:` and relative URLs. Any other scheme, or an empty string, throws an error whose `code` is `MODEL_UNVERIFIED_URL_INVALID`.

### What stays blocked

The opt-in is per model and explicit. These still fail to mount, with the same messages as before:

- a model declared inline with `defineAuraAssets` and no hash (`inline model definitions without manifest hashes are blocked`);
- a remote URL with a hash but no manifest provenance, and the removed 4.x `unsafeModelUrl` helper (`remote/raw model URLs are blocked`).

A scene that mixes an opted-in model with a blocked one is rejected for the blocked one. Setting `unverifiedUrl: true` by hand on a non-model asset has no effect.

`aura3d assets validate --source` (and the assets step of `aura3d verify`) still reports any raw `.glb` or `.gltf` URL in source as a failure. That command is the release gate for the typed path and was left as it is; a project that uses `model.unverifiedUrl` on purpose should expect that finding.

### Verified

- Unit: `tests/unit/loading/model-unverified-url.test.ts` (13 tests).
- Rendered, software WebGL2: `tests/browser/parity-loading-model-url.spec.ts` (5 tests). A 96x96 canvas shows the red test triangle from a same-origin URL and from a second origin (centre pixel `240, 30, 30`; 1752 red pixels of 9216). A `.gltf` document loads its external `.bin` buffer through a URI relative to the document. The typed path with the right digest renders the same image; with a wrong digest it draws nothing. An inline model with no opt-in draws nothing and its file is never requested.
- Rendered, software WebGPU: `tests/browser/parity-loading-model-url-webgpu.spec.ts` (5 tests, the same five cases with `renderer: { backend: "webgpu", allowFallback: false }`). The app reports the `webgpu` backend and the triangle covers the same area (1776 red pixels of 9216, same bounding box as WebGL2). The unlit red reads `197, 0, 0` there against `240, 30, 30` on WebGL2, so the two backends do not produce the same colour for this unlit material under default app options.
- Not verified: a real GPU on either backend.

## Compressed glTF: decoders

three.js: `loader.setMeshoptDecoder(MeshoptDecoder)`, `DRACOLoader.setDecoderPath(...)`, `KTX2Loader.setTranscoderPath(...)`.

### Meshopt needs no configuration

A glTF that uses `EXT_meshopt_compression` loads in a stock Vite app: no Aura3D plugin, no `assets.decoders` option, no copied files. The loader first asks for a decoder file at the decoder URL (so a deployed file still wins). When none is served there, it loads the Meshopt decoder that ships as a dependency of `@aura3d/assets`. A bundler emits that decoder as a separate on-demand chunk of about 29 kB, fetched only when a Meshopt-compressed model is loaded.

```ts
// vite.config.ts: nothing Aura3D-specific is needed for Meshopt.
import { defineConfig } from "vite";

export default defineConfig({});
```

```ts
import { createAuraApp, model, scene } from "@aura3d/engine";

const terrain = model.unverifiedUrl("/models/terrain-meshopt.glb");
const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(model(terrain)) });
await app.ready();
```

Required `EXT_meshopt_compression` and `KHR_meshopt_compression` streams can omit the uncompressed fallback bytes in both JSON glTF and GLB. Every view into an omitted buffer needs a compressed source for a required extension. Separate EXT and KHR views can share an unmarked fallback buffer. The loader also skips unused buffers marked as fallbacks for a required extension when their bytes are omitted.

### Draco and KTX2/Basis still need their decoder files deployed

These two decoders are WebAssembly files loaded by URL. Add the plugin and they are served in development and copied on build. This is the same requirement three.js has (it needs the files hosted and a decoder path set).

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { auraDecodersPlugin } from "@aura3d/assets/vite";

export default defineConfig({ plugins: [auraDecodersPlugin()] });
```

Without the files, the load fails with a named error and nothing is drawn. It does not hang:

```text
AssetDecoderUnavailable:draco:/aura-decoders/draco/draco_decoder.js
```

The standalone `transcodeKTX2BasisTexture` API also accepts 2D raw RGBA8 KTX2 textures with plain or Zstandard-compressed levels. It returns `format: "rgba8"` with the authored mip chain and applies `maxDimension` when selecting the largest output level. Basis textures continue to use the requested transcode target.

### The plugin and a relative Vite base (`base: "./"`)

With `base: "./"` a built site loads from wherever it is served, so the plugin cannot derive the decoder URL. Behaviour by command:

| Command | With `base: "./"` or `""` |
| --- | --- |
| `vite` (dev server), `vite preview`, server-side build | Works with no options. Vite resolves the base to `/`, so the decoders are served at `/aura-decoders/`. |
| `vite build` | Needs `basePath` and `outputPath`. Without both, the build stops with the message below. |

```ts
// vite.config.ts
import { defineConfig } from "vite";
import { auraDecodersPlugin } from "@aura3d/assets/vite";

export default defineConfig({
  base: "./",
  plugins: [auraDecodersPlugin({ basePath: "/my-app/aura-decoders/", outputPath: "aura-decoders" })]
});
```

`outputPath` is the directory inside Vite's output directory that receives the files. `basePath` is the absolute URL that directory is served from. The error when they are missing names both:

```text
Vite base "./" is relative, so the URL of the decoder files is not known at build time. Either set an absolute base (for example base: "/my-app/"), or keep the relative base and pass both options: auraDecodersPlugin({ basePath: "/my-app/aura-decoders/", outputPath: "aura-decoders" }), where basePath is the absolute URL that <outDir>/aura-decoders is served from.
```

`outputPath` is rejected with an absolute base, where the output directory already follows `basePath`. Absolute bases behave exactly as before.

### Stubs for Node built-ins are no longer needed

A stock `vite build` of an app that imports `@aura3d/engine` succeeds against the current packages with no plugin that stubs Node built-ins. The failure recorded in `tools/bench-vs-threejs/README.md` was against the published 4.1.2 packages. No source change was needed for this; it was checked by building.

### Verified

- Unit: `tests/unit/loading/zero-config-decoders.test.ts` (13 tests): Meshopt loads from the bundled decoder on a main thread and in a module worker and decodes the repository fixture to the expected two spheres (323 and 115 vertices, radius 1.000); a deployed decoder file is preferred; a missing Draco decoder rejects with `AssetDecoderUnavailable`; the plugin's relative-base behaviour for serve, build and server-side build.
- Rendered, software WebGL2: `tests/browser/parity-loading-decoders.spec.ts` (3 tests). With every request under `/aura-decoders/` answered 404, `meshopt-spheres.glb` renders an orange sphere (more than 400 subject pixels of 9216) and reports no error. Under the same condition `draco-spheres.glb` draws nothing and reports the named error. With the decoder directory served, `draco-spheres.glb` and `ktx2-spheres.glb` both render.
- A stock Vite 7.3.2 production build of a one-file app (no plugin, no stubs, built against `dist`) rendered `meshopt-spheres.glb` on software WebGL2 (1707 subject pixels, no errors). This check was run by hand and is not a repository test.
- Rendered, software WebGPU: `tests/browser/parity-loading-decoders-webgpu.spec.ts` (3 tests, the same three cases with fallback refused). `meshopt-spheres.glb` renders with no decoder deployed (1701 orange pixels of 9216, same bounding box as WebGL2), `draco-spheres.glb` reports the same named error and draws nothing, and with the decoder directory served `draco-spheres.glb` and `ktx2-spheres.glb` both render.
- Unit: `tests/assets/gltf-compression-decoders.test.ts` encodes and decodes Meshopt v0 and v1 triangles in JSON glTF and GLB with and without uncompressed fallback bytes. It also checks v1 color and index streams.
- Not verified: a real GPU; `KHR_meshopt_compression` through the installed browser decoder; a Basis-compressed KTX2 texture in a browser (`ktx2-spheres.glb` holds an uncompressed RGBA KTX2 image).

## Loading manager: `createAuraApp({ loading })` and `app.loading`

three.js: `LoadingManager` (`onStart`, `onProgress`, `onLoad`, `onError`, `itemsLoaded`, `itemsTotal`, `setURLModifier`) and the `Loader` settings `setPath`, `setCrossOrigin`, `setRequestHeader`, `setWithCredentials`.

The manager is part of the app, not a separate system. It sits on the app's asset-event channel, the one that already feeds `onAssetProgress`, `onAssetError` and the `app.ready()` stall watcher, and it stops when the app is disposed. `onAssetProgress` (byte progress per file) and `onAssetError` are unchanged and keep working next to it.

```ts
import { createAuraApp, model, scene } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, {
  scene: scene()
    .add(model(model.unverifiedUrl("robot.glb"), { name: "robot" }))
    .add(model(model.unverifiedUrl("props/crate.glb"), { name: "crate" })),
  loading: {
    baseUrl: "https://cdn.example.com/models",
    urlModifier: (url) => url.replace("cdn.example.com", "cdn-eu.example.com"),
    crossOrigin: "anonymous",
    headers: { "X-Client": "viewer" },
    onStart: (url, loaded, total) => console.log(`start ${url} (${loaded}/${total})`),
    onProgress: (url, loaded, total) => console.log(`loaded ${url} (${loaded}/${total})`),
    onLoad: () => console.log("nothing left in flight"),
    onError: (url, message) => console.warn(`failed ${url}: ${message}`)
  }
});

await app.ready();
console.log(app.loading!.itemsLoaded, app.loading!.itemsTotal, app.loading!.itemsFailed);
```

### Options (`createAuraApp({ loading })`)

| Option | three.js | Meaning |
| --- | --- | --- |
| `baseUrl` | `setPath` | Prefix for relative model URLs. Absolute, root-relative (`/x`), `data:` and `blob:` URLs are left alone. |
| `urlModifier` | `setURLModifier` | Rewrites each model URL before it is fetched. Runs after `baseUrl`. Must return a non-empty string, or the load fails with `LOADING_URL_MODIFIER_INVALID`. |
| `crossOrigin` | `setCrossOrigin` | `"anonymous"`: CORS request. `"use-credentials"`: CORS request with credentials. |
| `headers` | `setRequestHeader` | Headers sent with each model request and its dependencies. |
| `credentials` | `setWithCredentials` | Fetch credentials mode. Wins over `crossOrigin`. |
| `onStart`, `onProgress`, `onLoad`, `onError` | same names | Item events, described below. |

A model's own `request` settings win over these defaults. A typed asset keeps its SHA-256 check: the digest is compared with the bytes that arrive from the rewritten URL.

### `app.loading`

| Member | Meaning |
| --- | --- |
| `itemsLoaded`, `itemsTotal`, `itemsFailed` | Counts so far. `itemsTotal` counts every item started, in any state. |
| `loading` | True while at least one item is in flight. |
| `items()` | Snapshot of every item: `url`, `assetId`, `status` (`loading`, `loaded`, `error`, `cancelled`) and `message` for a failure. |
| `subscribe(handlers)` | Adds callbacks; returns a function that removes them. |
| `resolveUrl(url)` | Applies the base path and URL modifier to a URL. |
| `setUrlModifier(fn)` | Replaces the modifier for loads that start from now on; `undefined` removes it. |
| `track(url, promise)` | Counts a load the app started itself in the same totals and events. Returns the same promise. |

```ts
import { createAuraApp, scene, texture } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
const wood = await app.loading!.track("/textures/wood.png", texture.load("/textures/wood.png", { app }));
```

### Events

- `onStart(url, itemsLoaded, itemsTotal)` fires for every item when it starts. three.js fires it only for the first item of a batch; compare `itemsTotal === 1` if you need that.
- `onProgress(url, itemsLoaded, itemsTotal)` fires when an item finishes loading.
- `onError(url, message)` fires when an item fails.
- `onLoad()` fires when nothing is in flight any more, once per batch, also when some items failed. It fires again for a later batch (a `setScene` that adds models).

URLs and failure text in events and in `items()` have their query string, fragment and credentials removed, so a signed URL is not exposed to a progress display.

A load that is cancelled because the app was disposed or the scene was replaced has status `cancelled` and does not fire `onError`.

### Limits

- Scene models are counted and rewritten automatically. Textures, environment maps and audio are not: count them with `app.loading.track(...)`, and note that `baseUrl`, `urlModifier` and the request defaults are not applied to them.
- three.js `addHandler` / `getHandler` (a loader per file pattern) has no counterpart on this object. Use `createAuraApp({ formatRegistry })` to install a loader per model format.
- An app that renders in a worker (`createWorkerRenderer`) does not apply the `loading` option.

### Verified

- Unit: `tests/unit/loading/app-loading-manager.test.ts` (14 tests): counts and event order, one `onLoad` per batch, cancelled items, base path and modifier rules, redaction, request defaults, the model request rewrite with the asset's own settings and hash preserved, listener isolation, silence after the app closes, `track`, and `app.loading` on a real `createAuraApp`.
- Rendered, software WebGL2: `tests/browser/parity-loading-manager.spec.ts` (2 tests). Two models declared as `first.glb` and `props/second.glb` are fetched from `/fixtures/parity-loading/manager/...?rev=7` with the configured header on every request, the counts end at 2 of 2 with one `onLoad`, and the models draw (more than 600 red pixels of 9216). With one URL answering 404, that item ends as `error`, `onError` names it and `onLoad` still fires.
- Not verified: WebGPU; the worker renderer.

## Audio decoding

Import `AudioLoader` from `@aura3d/assets` and pass the Web Audio context
that should decode the file. Importing the loader leaves audio context
creation to the caller. If a request is cancelled during decoding, the load
rejects with the abort reason and discards the late decoded buffer.

## HDR images from a URL

three.js: `new HDRLoader().load(url)` (formerly `RGBELoader`), and assigning the result to `scene.environment`.

### As the scene environment: `environments.hdri({ url })`

```ts
import { createAuraApp, environments, material, primitives, scene } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, {
  scene: scene()
    .add(environments.hdri({ url: "/hdri/studio_small_08_1k.hdr", intensity: 1, background: true }))
    .add(primitives.sphere({ material: material.pbr({ color: "#ffffff", roughness: 0.2, metalness: 1 }) }))
});
await app.ready();
```

| Option | Meaning |
| --- | --- |
| `url` | URL of a Radiance `.hdr` or OpenEXR `.exr` equirectangular image. |
| `reflectionUrl` | Optional second image used for reflections; `url` keeps lighting the diffuse term. |
| `format` | File format when the URL has no extension. Default: the URL extension, else `"hdr"`. |

Every other option of `environments.hdri` (`intensity`, `diffuseIntensity`, `specularIntensity`, `rotation`, `background`, `name`) is unchanged. An empty URL throws an error whose `code` is `HDRI_URL_INVALID`.

The file is fetched as it is served. To pin its bytes, declare a typed texture asset with a hash and pass it as `texture`, which works as before:

```ts
import { defineAuraAssets, environments, scene } from "@aura3d/engine";

const assets = defineAuraAssets({ sky: { type: "texture", format: "hdr", url: "/aura-assets/sky.3f9a12bc.hdr", hash: "sha256-<64 hex digits>" } });
scene().add(environments.hdri({ texture: assets.sky }));
```

### No cast is needed any more

Passing an HDR image by URL used to need a type cast, because the option accepted only a branded asset ref:

```ts
import { environments } from "@aura3d/engine";

// Before
environments.hdri({ texture: { type: "texture", format: "hdr", url: "/hdri/studio.hdr" } as never });

// After
environments.hdri({ url: "/hdri/studio.hdr" });
```

The old call with the cast still compiles and still runs. `Parameters<typeof environments.hdri>[0]` still resolves to the typed-asset options, so code that names that type keeps compiling.

### As a texture: `texture.load("*.hdr")`

`texture.load` now decodes Radiance `.hdr` URLs. The result is a linear half-float RGBA data texture with no mipmaps, the shape three.js `HDRLoader` produces. Values above 1 are kept.

```ts
import { createAuraApp, scene, texture } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
const glow = await texture.load("/textures/glow.hdr", { app });
console.log(glow.texture.format, glow.texture.width, glow.texture.height); // "rgba16f", then the image size
```

Supported layout: `FORMAT=32-bit_rle_rgbe` with a `-Y height +X width` resolution line, flat or run-length encoded. Any other file is rejected with an error. `.exr` URLs were already supported and are unchanged.

### Verified

- Unit: `tests/unit/loading/hdr-texture-url.test.ts` (10 tests): half-float encoding against an independent decoder; decode of a 2x2 file to the exact linear values (including 4, 2, 1) with the bottom row first; rejection of non-Radiance bytes; `texture.load` of a `.hdr` URL; the URL form of `environments.hdri`, its format rules, the reflection URL, and the unchanged typed form.
- Rendered, software WebGL2: `tests/browser/parity-loading-hdr.spec.ts` (2 tests). A `.hdr` URL holding the uniform colour (4, 2, 1) loads to an `rgba16f` texture; uploaded to the GPU and read back through a float framebuffer, the pixel is exactly (4, 2, 1, 1). A white rough sphere lit only by `environments.hdri({ url })` takes the colour of the image: centre pixel (248, 75, 65) under a red image and (68, 54, 228) under a blue one, with `hdriStatus: "ready"` and `iblPixelBacked: true`.
- Not verified: WebGPU; a real GPU; drawing a material that samples the loaded half-float texture (the check uploads it and reads it back, it does not draw with it); an `.exr` URL through `environments.hdri({ url })` in a browser; a `-Y`/`-X` flipped or XYZE Radiance file (rejected, not decoded).

## URL and text helpers for custom loaders: `loaderUtils`

three.js: `LoaderUtils.extractUrlBase`, `LoaderUtils.resolveURL`, `LoaderUtils.decodeText`.

Pure functions for code that writes its own loader. They do no fetching and hold no state.

```ts
import { loaderUtils } from "@aura3d/assets";

const documentUrl = "https://cdn.example.com/models/robot.gltf?v=2";
const base = loaderUtils.extractUrlBase(documentUrl);            // "https://cdn.example.com/models/"
const bufferUrl = loaderUtils.resolveUrl("robot.bin", base);     // "https://cdn.example.com/models/robot.bin"
const sharedUrl = loaderUtils.resolveUrl("/shared/env.hdr", base); // "https://cdn.example.com/shared/env.hdr"

const response = await fetch(documentUrl);
const json = JSON.parse(loaderUtils.decodeText(await response.arrayBuffer()));
```

| Function | Behaviour |
| --- | --- |
| `extractUrlBase(url)` | Everything up to and including the last `/` of the path. A query string or fragment is ignored. A URL with no `/` gives `"./"`. |
| `resolveUrl(url, basePath)` | Absolute (`https://`, `//host`), `data:` and `blob:` URLs are returned unchanged. A root-relative URL is joined to the origin of an http(s) `basePath`. Anything else is appended to `basePath`. An empty URL gives `""`. |
| `decodeText(bytes)` | UTF-8 decode of an `ArrayBuffer` or any typed-array or `DataView` window. A byte-order mark is dropped; invalid bytes become U+FFFD. |

One difference from three.js: with a `basePath` that is not an http(s) URL, a root-relative URL is returned as it is (`"/shared/env.hdr"`). three.js prepends the base path there and produces `"/models//shared/env.hdr"`.

Verified by `tests/unit/loading/loader-utils.test.ts` (8 tests). No rendering is involved.

## Cube texture from six image URLs: `texture.loadCube(urls)`

three.js: `new CubeTextureLoader().load([px, nx, py, ny, pz, nz])`.

```ts
import { texture } from "@aura3d/engine";

const sky = await texture.loadCube([
  "/sky/px.png", "/sky/nx.png", "/sky/py.png", "/sky/ny.png", "/sky/pz.png", "/sky/nz.png"
]);
```

The six URLs are given in the order +X, -X, +Y, -Y, +Z, -Z. The faces must be square and of one size, in any format the browser decodes (PNG, JPEG, WebP, AVIF). The second argument takes the options of `texture.load`: `colorSpace` (default `"srgb"`) and `app`, which ties the load to an app's lifetime and sends its progress and error events to that app.

```ts
import { createAuraApp, scene, texture } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });
const faces = ["px", "nx", "py", "ny", "pz", "nz"].map((name) => `/sky/${name}.png`);
const sky = await app.loading!.track("/sky/", texture.loadCube(faces, { app, colorSpace: "srgb" }));
```

Failure behaviour: a wrong number of URLs is rejected before anything is fetched. When one face fails to load, or the faces differ in size, the promise rejects, one error event names the failing URL, and the faces that did load are released.

To show six images as the scene background, `scene().background({ cube: { faces: [...] } })` already takes URLs directly and needs no loader call.
Use `cube.rotation` in radians for a yaw around +Y. The same units apply to `rotation` on an equirectangular background.
Once the image loads, it takes precedence over the visible environment backdrop. The environment continues to light the scene.
When using the probe itself as the backdrop, its `background.intensity` and `background.blurriness` control only the image behind the scene.
Set `background.rotation` in radians to rotate that image independently, or omit it to follow the lighting rotation.

### Verified

- Unit: `tests/unit/loading/cube-texture-urls.test.ts` (6 tests): face order kept whatever order the requests finish in, colour space option, argument validation before any fetch, one error event and no leaked face on failure, mismatched sizes, per-face progress.
- Rendered, software WebGL2: `tests/browser/parity-loading-cube.spec.ts` (1 test). Six 4x4 PNG faces of different colours are fetched and decoded by the browser; uploaded as a cube map and read back per face through a framebuffer, each face holds exactly its own colour.
- Not verified: WebGPU; a real GPU; sampling the result in a lit material (the check reads the faces back, it does not draw with them).

## glTF extensions and texture-coordinate sets

A glTF file needs no option to use these extensions: declare the model and they apply. This section states what each one does when loaded through `model(...)`, and what was measured.

```ts
import { createAuraApp, model, scene } from "@aura3d/engine";

// A material variant is chosen when the model is declared (KHR_materials_variants).
const shoe = model.unverifiedUrl("/models/shoe.glb");
const app = createAuraApp(document.querySelector("canvas")!, {
  qualityRebuild: { flags: { A3D_QR_MATERIALS: true } },
  scene: scene().add(model(shoe, { name: "shoe", variant: "midnight" }).runtime({ id: "shoe" }))
});
await app.ready();
const result = await app.nodes.require("shoe").materials?.selectMaterialVariant?.(null);
```

Pass `null` to restore the glTF's base materials. The main-thread materials handle reports `applied`,
`variant-unknown`, `superseded`, `disposed`, or `unavailable` while the model loads. A resource error
rejects the promise and leaves the previous binding in use.
World models with selectable variants keep their individual mesh draws so those material bindings can update.

| Extension or feature | What the loader and renderer do | Status |
|---|---|---|
| `KHR_texture_transform` | Offset, rotation and scale move the texture as the specification defines (`uv' = T * R * S * uv`). `texCoord` in the extension overrides the texture's set. | Works on rigid and skinned meshes. |
| `KHR_materials_emissive_strength` | Emitted light is `emissiveFactor * emissiveTexture * emissiveStrength`, linear, on rigid, skinned and instanced meshes. | Works. |
| `KHR_materials_unlit` | The base colour and base colour texture are drawn unchanged by lights. | Works on rigid and skinned meshes on both backends. |
| `KHR_mesh_quantization` | BYTE, UNSIGNED_BYTE, SHORT and UNSIGNED_SHORT positions, normals, tangents, texture coordinates and morph-target displacements, normalized or not. | Works. |
| `EXT_mesh_gpu_instancing` | `TRANSLATION`, `ROTATION`, `SCALE` and a per-instance `_COLOR_0`. | Works for those four attributes. Any other attribute makes the file fail to load. |
| `MSFT_lod` with skinned meshes | Four- and eight-influence levels on the same skin use the level geometry's joint streams and share the animated joint palette. | Draw and shader selection covered by the imported-model unit tests in both transition directions. |
| `KHR_materials_variants` | `model(asset, { variant })` selects the initial material. `selectMaterialVariant` switches the live model. | Live selection requires the model's materials handle. |
| `EXT_texture_webp`, `EXT_texture_avif` | The extension image is decoded by the browser and drawn. | Works where the browser decodes the format. There is no fallback to the texture's plain source. |
| `KHR_lights_punctual` | Ignored unless the model opts in with `embeddedLights: true`; then directional, point and spot lights light the scene. | Works on opt-in. See the next section. |
| `KHR_animation_pointer` | A clip can drive material properties, including extension properties such as `emissiveStrength`. | Works for the pointers on the loader's allow-list. |
| TEXCOORD_1 to TEXCOORD_7 | A texture is sampled from the set it names. | Works. A material can read any mix of the eight sets on both backends. |

### Texture-coordinate sets

Render geometry carries two UV attributes per mesh: TEXCOORD_0 and the lowest further set the mesh's materials sample. A light map on TEXCOORD_1, or a detail map on TEXCOORD_2 of a mesh that has no texture on TEXCOORD_1, is drawn from the set it names. When one material reads two different further sets, the higher one is drawn from TEXCOORD_0 and reported:

```ts
import { GLTFLoader, LoadContext, createGLTFRenderResources } from "@aura3d/assets";

const asset = await new GLTFLoader().load({ url: "/models/room.glb" }, new LoadContext());
const resources = await createGLTFRenderResources(asset);
for (const diagnostic of resources.materialFidelityDiagnostics) {
  if (diagnostic.issue === "unsupported-texcoord-set") {
    console.warn(`${diagnostic.slot} asks for TEXCOORD_${diagnostic.texCoord}, drawn from TEXCOORD_${diagnostic.renderedTexCoord}`);
  }
}
```

### What was verified

All files are synthetic: each is built in the test from a few triangles and the extension JSON (`tests/browser/parity-loading-gltf-fixtures.ts`). The expected pixels are computed from the glTF and extension specifications, not recorded from a frame. Frames are 96 x 96 with `output: { toneMapping: "none", dither: false }`, because the two backends run different default tone curves.

- Rendered, software WebGL2: `tests/browser/parity-loading-gltf-extensions.spec.ts` (13 tests). Rendered, software WebGPU with fallback refused: `tests/browser/parity-loading-gltf-extensions-webgpu.spec.ts` (12 tests, the same checks against the same expected values; the skinned unlit case is WebGL2 only).
  - Texture transform: 16 sample points per frame match the transformed quadrant image for an offset of (0.5, 0), a scale of (2, 2) and a rotation of 90 degrees, on an unlit base colour map and on a lit emissive map.
  - Emissive strength: with `emissiveFactor` (0.2, 0.1, 0.05), strength 1 adds that much linear light and strength 4 adds 4 times as much (measured 0.2 to 0.8 within 5 percent), with and without an emissive map.
  - Unlit: base colour (0.5, 0.25, 0.125) reads `188, 137, 99` under the default lights and under one authored light; the same colour on a lit material reads differently in the two set-ups.
  - Quantization: a quad with SHORT positions, normalized BYTE normals and normalized UNSIGNED_BYTE texture coordinates draws the same image at the same size as the float quad.
  - Instancing: four instances are found at their translated, scaled and rotated positions with their own colours, and a grid of 150 instances fills its computed bounding box.
  - Variants: `variant: "green"` and `variant: "blue"` draw `0, 255, 0` and `0, 0, 255`; no variant draws `255, 0, 0`.
  - WebP and AVIF: the texture's plain source is solid magenta and the quadrant image exists only in the extension image; the quadrants are drawn.
  - Animation pointer: a clip drives `emissiveStrength` from 0.25 to 3; the drawn light per unit of strength matches the emissive factor and the frame at 0.5 s is halfway.
  - UV sets: a texture on TEXCOORD_1, 2 or 3 is drawn mirrored when only that set is mirrored.
- Unit: `tests/unit/loading/gltf-uv-sets.test.ts` (6 tests; 3 fail without the change) and `tests/unit/loading/gltf-mesh-quantization.test.ts` (9 tests: every integer component type for positions and texture coordinates, normalized and not; normals, tangents and morph targets).
- Not verified: a real GPU on either backend; a browser without AVIF decoding; a texture transform on the normal, occlusion, metallic-roughness and extension maps; the deferred WebGPU drawing path.

### Known gaps found by these checks

- A glTF sampler that asks for NEAREST filtering is drawn with linear filtering on WebGL2 (the loader gives every sampler an anisotropy of 8, which replaces nearest filtering there). WebGPU draws it with nearest filtering. Not changed, because the fix changes how existing models look; see the record file `docs/archive/comparisons/threejs-r187-parity/updates/s05-loading-games.md`.
- A skinned mesh samples every texture from TEXCOORD_0, and a skinned mesh with an unlit material does not mount on WebGPU.
- For lit skinned meshes, the loader preserves `JOINTS_1` and `WEIGHTS_1` when present and normalizes the weights across both sets. Four-influence meshes retain their original vertex layout.
- `EXT_mesh_gpu_instancing` rejects a file that carries an instance attribute other than `TRANSLATION`, `ROTATION`, `SCALE` and `_COLOR_0`.

## Lights inside a model: `model(asset, { embeddedLights: true })`

three.js `GLTFLoader` adds the lights of a glTF file (`KHR_lights_punctual`) to the loaded scene. Aura3D ignores them by default, as it always has, because nine models committed to this repository carry lights and would change their look. One option turns them on for a model:

```ts
import { createAuraApp, model, scene } from "@aura3d/engine";

const lamp = model.unverifiedUrl("/models/street-lamp.glb");
const app = createAuraApp(document.querySelector("canvas")!, {
  scene: scene().add(model(lamp, { name: "lamp", position: [2, 0, 0], embeddedLights: true }))
});
await app.ready();
```

What the option does:

- Directional, point and spot lights of the file are added to the frame. Each light sits where its node sits in the model, so it follows the model's position, rotation, scale and animation, and a light under a hidden node is skipped.
- A light shines down its node's local -z axis. A spot's cone is its `outerConeAngle`, and the edge softness is `1 - innerConeAngle / outerConeAngle`.
- A point or spot light without `range` reaches to infinity, as the specification says. An authored range is kept and scales with the model.
- The file's `intensity` is used as written, as three.js uses it: a directional light of intensity 1 lights a facing surface like `lights.directional({ intensity: 1 })`, and a point or spot light's intensity is divided by the squared distance. Files exported from Blender carry photometric values in the thousands for point lights; they are as bright here as in three.js.
- Embedded lights add to the scene's own lights.

What it does not do:

- Embedded lights cast no shadows, and there is no option to make one cast.
- A scene with no `lights.*` node keeps the engine's default lighting; the embedded lights are added on top of it. In three.js such a scene is lit by the file's lights alone. Add `lights.ambient({ intensity: 0 })` or your own lights to replace the default.
- `instances.model` does not apply the option and reports it as ignored (use its `lights` option for one point light per instance).

Verification:

- Unit: `tests/unit/loading/model-embedded-lights.test.ts` (9 tests): direction, rotation, range, spot cone, placement by the model matrix, the default, and the rejection of a non-boolean value. `tests/qr/prd15/compiler/optionProbes.models.test.ts` checks that the option changes the lights of a compiled frame and that `instances.model` reports it.
- Rendered, software WebGL2 and software WebGPU (the `KHR_lights_punctual` case of the two glTF extension specs), on a white matte quad with synthetic files:
  - Without the option, a file with a light draws the same pixels as the same file without one.
  - A directional light of intensity 0.5 and colour (1, 0.5, 0.25) adds the light an authored `lights.directional({ intensity: 0.5 })` adds, in the ratio of the light's colour.
  - Turned 60 degrees, it adds half.
  - Point lights of intensity 2 at 2 units and intensity 8 at 4 units light the centre equally. A point light 20 units away with no `range` still arrives; one with a `range` of 1.5 at 2 units does not.
  - A spot with a 0.3 radian cone lights the centre and leaves the quad dark 0.85 units off axis.
  - With the frame hook removed, the rendered test fails on both backends ("red added 0.000").
- Not verified: a real GPU; the worker renderer; a light animated through `KHR_animation_pointer`; the nine committed models with the option on.

## Physical material extensions

`KHR_materials_clearcoat`, `sheen`, `specular`, `ior`, `transmission`, `volume`, `iridescence`, `anisotropy` and `dispersion` need no option: a model that uses them is loaded with them.

```ts
import { model, scene } from "@aura3d/engine";

// A car paint material with KHR_materials_clearcoat draws its clear layer as loaded.
scene().add(model(model.unverifiedUrl("/models/coupe.glb"), { name: "coupe" }));
```

What the loader does, for all of them: every property the extension defines is read, with the default the specification gives when a property is absent. Each texture keeps its own `KHR_texture_transform`, its texture-coordinate set and its colour space (sRGB for `sheenColorTexture` and `specularColorTexture`, linear for the rest).

What was verified:

- Loader side, unit: `tests/unit/loading/gltf-material-lobes.test.ts` (15 tests). Each extension is loaded from a synthetic material that sets every property, with a different transform on each texture, and the runtime material is read back. Changing a colour space, a factor or a texture rotation in the loader makes 7 of the 15 fail.
- Rendered, software WebGL2 and software WebGPU (the "physical material extensions" case of the two glTF extension specs): one sphere per extension, lit by one light, next to the same material without the extension.

| Extension | Measured effect | Renders as defined |
|---|---|---|
| `clearcoat` | A layer of roughness 0.05 over a rough black base adds a highlight: peak luma 255 against 56. The base is unchanged. | Yes |
| `sheen` | A red sheen colour adds red at the rim: mean `86, 27, 27` against `32, 32, 32`. | Yes |
| `specular` | `specularFactor: 0` removes the highlight (peak 28 against 255); a red specular colour tints it (`255, 28, 28`). | Yes |
| `ior` | An index of 1 removes the highlight; 2.5 widens it (100 bright pixels against 31). | Yes |
| `iridescence` | A 400 nm film tints a neutral metal: core mean `79, 80, 87` against `89, 89, 89`. | Yes |
| `anisotropy` | Strength 1 stretches the highlight into a streak, 70 x 20 pixels at rotation 0 and 13 x 72 at 90 degrees. | Yes |
| `transmission` | The opaque scene behind the glass is sampled at the refracted exit point and blurs as roughness rises. The `low` tier uses a quarter-resolution copy. | Yes |
| `volume` | Light is absorbed along the path through the mesh, tinted by the attenuation colour (Beer-Lambert). Diffuse transmission with a volume works too. | Yes |
| `dispersion` | Three colour bands refract at different indices, so edges split into colour. | Yes |

The first six rows quote the software renders. Every extension, its texture maps and `KHR_materials_diffuse_roughness` were also captured on a real Apple GPU on both backends (`examples/materials-verify/`). The lobe formulas are checked against independent Khronos reference formulas in `tests/unit/materials-lane/`.

- Diffuse roughness uses the energy-preserving model the draft specification names, so rough materials are brighter than in 6.4. At roughness 0 it is still Lambert.
- A material may use every extension texture at once. When they would need more than WebGL2's 16 texture units, the engine packs them into texture arrays on the GPU.
- The WebGPU deferred path supports iridescence, diffuse roughness, TAA and frames that mix them.

## Model metadata: `KHR_xmp_json_ld`

A glTF file can carry XMP metadata (title, creator, licence, provenance) as JSON-LD packets, referenced by the file as a whole and by individual scenes, nodes, meshes, materials, images and animations. The loader exposes them on the loaded asset. They do not affect rendering.

```ts
import { GLTFLoader, LoadContext } from "@aura3d/assets";

const asset = await new GLTFLoader().load({ url: "/models/chair.glb" }, new LoadContext());
const xmp = asset.xmpMetadata;
if (xmp) {
  const file = xmp.forAsset();                 // the packet the document's `asset` object references
  console.log(file?.["dc:title"], file?.["dc:rights"]);
  const fabric = xmp.for("material", 0);       // the packet material 0 references, if any
  console.log(fabric?.["dc:description"]);
  for (const reference of xmp.references) console.log(reference.kind, reference.index, reference.name);
}
```

- `asset.xmpMetadata` is absent when the file has no packets. `packets` holds every packet in file order; `references` lists each object that points at one.
- Packets are returned as parsed and frozen. JSON-LD contexts are not expanded: a term such as `dc:title` is read by the prefix the file uses.
- A reference to a packet that does not exist is an error that names the object, and the file does not load.
- A file that lists the extension under `extensionsRequired` loads.
- `readGLTFXmpMetadata(json)` reads the same structure from a parsed glTF document without loading it.

three.js `GLTFLoader` has no handler for this extension; an application reads `gltf.parser.json` itself. Verified by `tests/unit/loading/gltf-xmp-metadata.test.ts` (6 tests; 4 fail without the loader change). No rendering is involved.

The legacy glTF 1.0 binary container (`KHR_binary_glTF`, container version 1) is not read: such a file is rejected with "Unsupported GLB version: 1". three.js r187 rejects it too.
