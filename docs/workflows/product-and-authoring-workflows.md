# Product and authoring workflows

Aura3D ships workflow packages for product viewers, configurators, asset inspection, material studios, animation labs, comparison scenes, and authoring/runtime bridges. Each package README has the full API and a working example; this page maps them.

## Package surfaces

| Package | Import | Role |
|---|---|---|
| [`@aura3d/workflows`](../../packages/workflows/README.md) | `@aura3d/engine/workflows` (same exports) | Ready-made scene builders for product configurators, asset viewers, material studios, scene showcases, interactive scenes, animation labs and comparisons, plus the production-workflow planning helpers. Each factory returns an `A3DWorkflowResult` (render source, camera, items, `diagnostics`, `dispose()`). |
| [`@aura3d/product-studio`](../../packages/product-studio/README.md) | `@aura3d/product-studio` | Product asset loading, camera framing, diagnostics, render and manifest export, lighting presets, material modes, showcase layout and studio state. |
| [`@aura3d/editor-runtime`](../../packages/editor-runtime/README.md) | `@aura3d/engine/editor-runtime` | Selection, gizmos, inspector and hierarchy models, timeline, shader graph, project serialization, prefab registry, plugin host, play-mode bridge, diagnostics overlay and static export. |
| `@aura3d/debug` | `@aura3d/debug` | Runtime diagnostics and report export used by workflow evidence. |

## Workflow factories (`@aura3d/workflows`)

`createProductConfiguratorWorkflow`, `createAssetViewerWorkflow`, `createMaterialStudioWorkflow`, `createSceneShowcaseWorkflow`, `createInteractiveSceneWorkflow`, `createAnimationLabWorkflow`, `createComparisonWorkflow`, `createWorkflowDiagnostics`, and the production planners `listProductionWorkflowDefinitions`, `createProductionWorkflowPlan` and `runProductionExample` (source: `packages/workflows/src/`, `packages/workflows/src/production-runtime/`).

## Product-studio helpers (`@aura3d/product-studio`)

`loadProductAsset`, `createProductCameraFrame`, `createProductDiagnostics`, `exportProductRender`, `exportProductSceneManifest`, `createProductLightingPreset`, `applyProductMaterialMode`, `createProductRenderScene`, `createProductShowcaseLayout` and `createProductStudio` (source: `packages/product-studio/src/`).

For a scaffolded product route use the `product-viewer`, `premium-product-viewer` or `starter-product` template (`npx create-aura3d@latest my-viewer --template product-viewer`).

## Tests

- `tests/unit/workflows/*` (one file per workflow factory plus `production-runtime-workflows.test.ts`)
- `tests/unit/product-studio/*`
- `tests/browser/product-demos.spec.ts` (run remotely with `tools/remote-acr/run.sh`)

## Claim rules

- Product workflow claims name the package, app route, template, or report that proves them ([claims-and-boundaries.md](../agents/claims-and-boundaries.md)).
- Configurator claims distinguish imported product-asset behavior from route-side staging or material overrides.
- Product-studio exports are source and release artifacts, not proof of a commerce or AR integration.
- A template scaffold needs a local build and run before it counts as release evidence.
