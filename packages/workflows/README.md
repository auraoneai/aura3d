# @aura3d/workflows

Ready-made scene builders for common 3D app shapes. Each factory returns an
`A3DWorkflowResult`: a `RenderSource` and camera you pass to a `Renderer`,
render items, `diagnostics` (warnings, feature checklist, asset counts) and
`dispose()`. The package also holds the production-workflow planning helpers
(asset preflight, renderer defaults, visual QA scoring) used by the repo's
production examples.

Import it as `@aura3d/workflows` or, from the published engine, as
`@aura3d/engine/workflows` (same exports).

```bash
npm install @aura3d/engine   # then import from "@aura3d/engine/workflows"
```

## Example

```ts
import { createAssetViewerWorkflow, createInteractiveSceneWorkflow } from "@aura3d/engine/workflows";
import { Renderer } from "@aura3d/engine/renderer";

async function main(canvas: HTMLCanvasElement): Promise<void> {
  const renderer = await Renderer.create({ backend: "webgl2", canvas, width: 1280, height: 720 });

  // Load and frame one glTF/GLB. Abort the signal when the user picks another model.
  const controller = new AbortController();
  const viewer = await createAssetViewerWorkflow({ url: "/models/helmet.glb", signal: controller.signal });
  renderer.render(viewer.source, viewer.camera);
  console.log(viewer.diagnostics.asset?.meshCount);
  viewer.dispose();

  // A procedural scene with an update loop.
  const interactive = createInteractiveSceneWorkflow({ preset: "orbiting-products" });
  renderer.render(interactive.update(1.5), interactive.camera);
}
void main(document.querySelector("canvas")!);
```

`createAssetViewerWorkflow` and `createProductConfiguratorWorkflow` are async
because they load their import helpers and the asset on demand. Await them and
handle load failures at the route boundary. Keep one `AbortController` per
request so cancelling an old load leaves the new one active.

## Scene workflows

| Factory | Builds | Options |
| --- | --- | --- |
| `createAssetViewerWorkflow` (async) | One loaded glTF/GLB, auto-framed, with asset diagnostics. | `{ url, signal?, ... }` |
| `createProductConfiguratorWorkflow` (async) | A product scene via `@aura3d/product-studio`. | `{ asset, materialMode?, lighting?, camera?, viewport? }` |
| `createMaterialStudioWorkflow` | Polished metal, textured PBR and normal-mapped samples side by side. | `{ mode?: "comparison" \| "metals" \| "transparent" }` |
| `createSceneShowcaseWorkflow` | A multi-object PBR scene under a lighting preset. | `{ preset?: "studio" \| "gallery" \| "dramatic" }` |
| `createInteractiveSceneWorkflow` | Animated objects; call `update(timeSeconds)` each frame. | `{ preset?: "orbiting-products" \| "input-ready" }` |
| `createAnimationLabWorkflow` | Keyframe clips with clip switching; `clips`, `mixer`, `update(t)`. | `{ clip?: "idle" \| "walk" \| "run", speed? }` |
| `createComparisonWorkflow` | A scene plus Aura3D vs three.js setup steps and migration notes. | `{ focus?: "setup" \| "rendering" \| "migration" }` |
| `createWorkflowDiagnostics(kind, options)` | The diagnostics object the factories return. | |
| `externalParityWorkflows` | The seven factories above as one object (`assetViewer`, `productConfigurator`, ...). | |

## Production workflow helpers

| Export | What it does |
| --- | --- |
| `PRODUCTION_WORKFLOWS`, `listProductionWorkflowDefinitions()` | Definitions for `product`, `asset`, `material`, `architecture`, `cinematic`: required asset classes, renderer features and proof. |
| `createProductionWorkflowPlan(id)` | The definition plus `createProductionRendererDefaults(id)` (WebGL2, HDR environment, camera policy, post-process chain). |
| `createProductionAssetPreflight(input)` | Checks an asset record for path, source, sha256, license and render requirements; returns `pass`, `missing`, `warnings`. |
| `createProductionVisualQAResult(input)` | Scores a screenshot record (non-black pixels, colour buckets, draw calls, real-renderer proof) into `pass`, `score`, `failures`. |
| `runProductionExample(definition)` | Mounts a full HDR production example into `#app` and `canvas#viewport` in the browser. |

```ts
import { createProductionAssetPreflight, createProductionWorkflowPlan } from "@aura3d/engine/workflows";

const plan = createProductionWorkflowPlan("product");
const preflight = createProductionAssetPreflight({ id: "helmet", localPath: "public/models/helmet.glb", license: "CC0" });
console.log(plan.defaults.hdrEnvironmentId, preflight.pass, preflight.missing);
```

## Relation to the rest of Aura3D

- [`@aura3d/apps`](https://github.com/auraoneai/aura3d/blob/main/packages/apps/README.md)
  wraps five of these workflows in `createA3DApp(...).renderWorkflow(preset)`.
- [`@aura3d/product-studio`](https://github.com/auraoneai/aura3d/blob/main/packages/product-studio/README.md)
  backs the product configurator.
- The root `workflows` object on `@aura3d/engine` is deprecated; import the
  factories from `@aura3d/engine/workflows`.
- For agent-authored scenes, use `createAuraApp` and a `create-aura3d`
  template instead; workflows are for apps that drive the `Renderer` directly.

Tests: `tests/unit/workflows/*.test.ts`.
