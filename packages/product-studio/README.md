# @aura3d/product-studio

Low-level product-render pipeline for Aura3D: load a product GLB with its
manifest, frame it with named camera presets, light it with named studio
presets, switch inspection material modes, render it through
`@aura3d/rendering`, and export a PNG plus a scene manifest.

Most apps do not need this package. A product page built on the root API
(`createAuraApp`, `looks.preset("product-studio")`, `model(assets.product)`)
is shorter and is what the `product-viewer` and `starter-product` templates
use. Use `@aura3d/product-studio` when you drive the `Renderer` yourself and
want deterministic product framing, lighting and export, for example in a
render farm, a catalog screenshot job, or a configurator that owns its canvas.

```bash
npm install @aura3d/product-studio
```

## Example

```ts
import {
  createProductCameraFrame,
  createProductDiagnostics,
  createProductLightingPreset,
  createProductMaterialMode,
  createProductRenderScene,
  createProductStudio,
  loadProductAsset
} from "@aura3d/product-studio";

const canvas = document.querySelector("canvas")!;
const studio = await createProductStudio({ canvas, width: 1280, height: 900 });
const asset = await loadProductAsset({ url: "/products/speaker.glb", id: "speaker", title: "Speaker" });

const scene = createProductRenderScene(asset, {
  lighting: createProductLightingPreset("catalog-softbox"),
  camera: createProductCameraFrame(asset, { preset: "front-three-quarter", viewport: { width: 1280, height: 900 } }),
  materialMode: createProductMaterialMode("clay"),
  floor: true
});

const render = studio.render(scene);
console.log(createProductDiagnostics(asset, render));
const png = await studio.exportPng(scene); // { mimeType: "image/png", dataUrl, byteLength, manifest }
studio.dispose();
```

## API

| Export | What it does |
| --- | --- |
| `createProductStudio(options)` | Creates a `Renderer` and returns a `ProductStudio` with `render`, `resize`, `setLighting`, `setCamera`, `setMaterialMode`, `exportPng` (needs a canvas), `exportSceneManifest`, `dispose`. |
| `loadProductAsset({ url, manifestUrl?, id?, title?, category? })` | Loads the GLB (and optional product manifest) into a `ProductAsset` with parts, materials and GPU resources. |
| `createProductCameraFrame(asset, { preset, viewport, paddingRatio })`, `validateProductCameraFrame(frame)` | Fits a perspective camera to the asset bounds. Presets: `front-three-quarter`, `side-profile`, `top-detail`, `macro-detail`. |
| `createProductLightingPreset(preset)` | Environment light, shadow, post-process and light list for `catalog-softbox`, `inspection-bay` or `hero-contrast`. |
| `createProductMaterialMode(id)`, `applyProductMaterialMode(asset, mode)` | Inspection modes `asset`, `clay`, `matte`, `metal-check`, `contrast`; apply returns per-material overrides. |
| `createProductFloor(asset)` | A floor render item sized to the asset. |
| `createProductRenderScene(asset, options)`, `updateProductRenderScene(scene, options)` | Builds or updates the `RenderSource`, camera and render items for one product. |
| `createProductShowcaseLayout(slots)` | Places several products into `hero`, `left-detail`, `left-transparent` and `right-variant` slots with turntable speed and target height. |
| `createProductDiagnostics(asset, render?)` | Part, material, texture and mesh counts plus warnings. |
| `exportProductRender(canvas, scene)`, `exportProductSceneManifest(scene)` | PNG data URL and an `a3d-product-studio-scene` manifest. |

## Relation to the rest of Aura3D

- Depends on `@aura3d/rendering`, `@aura3d/assets` and `@aura3d/scene`.
- `@aura3d/workflows` uses it for `createProductConfiguratorWorkflow`, and
  `@aura3d/apps` exposes that workflow as the `product-configurator` preset.
- For agent-authored product pages, start from the
  [`product-viewer`](https://github.com/auraoneai/aura3d/blob/main/packages/create-aura3d/templates/product-viewer/README.md)
  template and the root `@aura3d/engine` API instead.

Tests: `tests/unit/product-studio/*.test.ts` (asset loader, camera, export,
lighting, materials, showcase layout).
