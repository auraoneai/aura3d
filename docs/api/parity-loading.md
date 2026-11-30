# Loading: three.js r187 parity additions

This page documents the loading capabilities added for parity with three.js 0.187.0. Each section names the three.js feature it matches, shows a working example, and states what was verified. Every rendered check quoted here ran on software WebGL2 (SwiftShader). None of it is evidence for a real GPU, a phone, or WebGPU on hardware.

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
- Not verified: WebGPU. The admission check is shared by both backends, but no WebGPU device exists on the test machine.
