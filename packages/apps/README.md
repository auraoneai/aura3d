# @aura3d/apps

A small app shell that runs one of the `@aura3d/workflows` presets and renders
it. `createA3DApp` creates an `Engine` (from `@aura3d/core`), optionally a WebGL2
`Renderer` on your canvas, applies a quality preset, and gives you
`renderWorkflow(preset, options)`, `diagnostics()` and `dispose()`.

This is a lower-level shell than the root `createAuraApp` from
`@aura3d/engine`. Use it when you want a ready-made viewer, configurator or
material comparison with no scene code. For scenes you author yourself, use
`createAuraApp` and a template from `create-aura3d`.

```bash
npm install @aura3d/apps
```

## Example

```ts
import { createA3DApp } from "@aura3d/apps";

const canvas = document.querySelector("canvas")!;
const app = await createA3DApp({ canvas, quality: "balanced" });

const showcase = await app.renderWorkflow("scene-showcase", { preset: "gallery" });
console.log(showcase.diagnostics.featureChecklist, app.diagnostics().lastRender?.drawCalls);

await app.renderWorkflow("asset-viewer", { url: "/models/helmet.glb" });
await app.dispose();
```

Without a `canvas`, `renderWorkflow` still builds the workflow and records
diagnostics but does not draw. Pass `rendererFactory` to supply your own
renderer (it must implement `render(source, camera)`).

## API

| Export | What it does |
| --- | --- |
| `createA3DApp({ canvas?, quality?, width?, height?, rendererFactory? })` | Returns an `A3DApp` with `engine`, `renderer`, `quality`, `renderWorkflow`, `diagnostics`, `dispose`. |
| `A3D_APP_WORKFLOW_PRESETS` | `asset-viewer`, `product-configurator`, `material-studio`, `scene-showcase`, `interactive-scene`. |
| `resolveA3DAppQualityPreset(preset, { width, height })` | `draft` (960x540, no antialias, rgba8), `balanced` (1280x720, rgba16f, default) or `production` (1600x1000, rgba16f). |

Each preset forwards its options to the matching workflow factory:

| Preset | Workflow | Options |
| --- | --- | --- |
| `asset-viewer` | `createAssetViewerWorkflow` | `{ url, signal?, ... }` (required) |
| `product-configurator` | `createProductConfiguratorWorkflow` | `{ asset, materialMode?, lighting?, camera?, viewport? }` (required) |
| `material-studio` | `createMaterialStudioWorkflow` | `{ mode?: "comparison" \| "metals" \| "transparent" }` |
| `scene-showcase` | `createSceneShowcaseWorkflow` | `{ preset?: "studio" \| "gallery" \| "dramatic" }` |
| `interactive-scene` | `createInteractiveSceneWorkflow` | `{ preset?: "orbiting-products" \| "input-ready" }` |

## Relation to the rest of Aura3D

- Composes [`@aura3d/workflows`](https://github.com/auraoneai/aura3d/blob/main/packages/workflows/README.md),
  `@aura3d/core` and `@aura3d/rendering`.
- The product preset is built on
  [`@aura3d/product-studio`](https://github.com/auraoneai/aura3d/blob/main/packages/product-studio/README.md).
