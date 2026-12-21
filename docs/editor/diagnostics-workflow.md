# Editor diagnostics

`DiagnosticsOverlayModel` (also on `EditorRuntime` as `runtime.diagnostics`)
holds the numbers an editor's stats panel shows: frame time, draw calls,
triangles, node, asset and physics-body counts, plus per-resource warnings
and errors. It stores what you feed it; it does not measure the renderer.

## Feed it each frame

```ts
import { EditorRuntime } from "@aura3d/engine/editor-runtime";

const runtime = new EditorRuntime();
const snapshot = runtime.updateDiagnostics({
  frameTimeMs: 8.2,
  hasFrameTimeSample: true,
  drawCalls: 41,
  nodeCount: 120,
  assetCount: 3,
  physicsBodies: 0,
  resources: [{ id: "hero", label: "hero.glb", kind: "asset", status: "warning", detail: "no LOD" }]
});
snapshot.warnings;          // count of warning resources
snapshot.resourceWarnings;  // asset/material/scene-node/script warnings
snapshot.shaderWarnings;    // resources with kind "shader"
```

- Take `drawCalls` and frame time from the renderer you use (for example the
  diagnostics returned by `Renderer.render`, or `app.diagnostics()` in a
  `createAuraApp` page).
- Set `hasFrameTimeSample: false`, or call
  `runtime.invalidateFrameTimeSample()`, when no frame was timed, so the panel
  does not show a stale number.
- Invalid input (negative or non-integer counts) throws.

`runtime.snapshot()` includes the diagnostics together with selection, undo
depth, picking and gizmo settings. Use it as the single object your tests
assert on.

## Project evidence

`collectEditorProjectEvidence(project)` summarises a saved project: node,
asset, timeline and visual-graph counts, timeline bindings, signal markers and
typed-asset references. Use it to check that a save/load round trip kept
everything.

## Related

- [Editor runtime concept](../concepts/editor-runtime.md)
- [Building a browser editor](browser-first-workflow.md)
- For runtime frame cost outside an editor, see the `aura3d-performance`
  skill and `diagnostics: { overlay: true }` on `createAuraApp`.
