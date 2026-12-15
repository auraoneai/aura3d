# @aura3d/workflows

`@aura3d/workflows` owns asset viewer, product configurator, material studio,
scene showcase, interactive scene, animation lab, comparison, and production
workflow helpers for Aura3D.

## Public API

- `createAssetViewerWorkflow`
- `createProductConfiguratorWorkflow`
- `createMaterialStudioWorkflow`
- `createSceneShowcaseWorkflow`
- `createInteractiveSceneWorkflow`
- `createAnimationLabWorkflow`
- `createComparisonWorkflow`
- `createWorkflowDiagnostics`
- `externalParityWorkflows`

Production-runtime helpers include `PRODUCTION_WORKFLOWS`,
`createProductionWorkflowPlan`, `runProductionExample`,
`createProductionAssetPreflight`, `createProductionRendererDefaults`, and
`createProductionVisualQAResult`.

## Loading a viewer on demand

`createAssetViewerWorkflow` and `createProductConfiguratorWorkflow` load
their respective import helpers when called. Await the workflow before
using its scene and handle load failures at the route boundary. For a
viewer, pass an `AbortController` signal in `{ url, signal }` and abort it
when the user switches models. Keep the controller for each request
separate so cancelling an old load leaves the new one active.

## Package Boundary

This package creates workflow data and production-runtime workflow plans. Public
claims still need matching evidence for the workflow output and the renderer/API
path used to display it.
