# @aura3d/editor-runtime

Browser editor building blocks for Aura3D: undo/redo command history,
selection, inspector, hierarchy and outliner models, picking, translate/rotate/
scale gizmos with snapping, play-mode snapshots, prefabs, project
serialization, timeline and keyframe editing, shader-graph and material-variant
models, review panels, and static export. The classes are UI-agnostic models;
you supply the DOM.

Import it as `@aura3d/editor-runtime` or, from the published engine, as
`@aura3d/engine/editor-runtime` (same exports). The root `@aura3d/engine`
also exposes a small `editor` object (see below).

## Example

```ts
import { EditorRuntime, SetPropertyCommand, createRootEditorSurface } from "@aura3d/engine/editor-runtime";

const runtime = new EditorRuntime();
const light = { name: "Key", intensity: 2 };

runtime.select(["key-light"]);
await runtime.executeCommand(new SetPropertyCommand(light, ["intensity"], 4));
await runtime.undo();                      // light.intensity is 2 again
console.log(runtime.inspect(light));       // [{ path, type, value, editable }, ...]
runtime.setMode("play");                   // "edit" | "play" | "paused"
runtime.dispose();

const surface = createRootEditorSurface({ gizmoSettings: { snapEnabled: true } });
const gizmo = surface.attachGizmo("translate");
```

## What is in the package

| Area | Exports |
| --- | --- |
| Runtime and commands | `EditorRuntime`, `EditorMode`, `Command`, `CommandContext`, `CommandHistory` (with `executeTransaction` and rollback via `CommandTransactionError`), `CreateNodeCommand`, `DeleteNodeCommand`, `ReparentNodeCommand`, `SetPropertyCommand`, `TransformCommand` |
| Selection and inspection | `Selection`, `InspectorModel`, `PropertyPanel`, `HierarchyModel`, `SceneOutliner`, `PickingService`, `DiagnosticsOverlayModel`, `EditorStateModel`, `createMemoryEditorStateStorage` |
| Gizmos | `Gizmo`, `TranslateGizmo`, `RotateGizmo`, `ScaleGizmo`, `InteractiveTransformGizmo`, `DEFAULT_GIZMO_SETTINGS`, `normalizeGizmoSettings` |
| Play mode and prefabs | `PlayModeBridge`, `PrefabRegistry`, `validatePrefab`, `AssetDropZone`, `serializeAssetForDrag`, `readAssetFromDataTransfer` |
| Projects and export | `serializeEditorProject`, `parseEditorProject`, `migrateEditorProject`, `validateEditorProject`, `collectEditorProjectEvidence`, `EDITOR_PROJECT_FORMAT_VERSION`, `createStaticExportHtml`, `createStaticExportRuntime` |
| Timeline and animation | `TimelineModel`, `TimelineTrack`, `TimelineClip`, `TimelineEditorController`, `TimelineUI`, `renderTimelineUI`, `TimelineRuntimeBridge`, `createTimelineRuntimeBridge`, `TIMELINE_TRACK_TYPES`, `createTimelineTrackConfig`, `KeyframeEditor`, `CurveEditor`, `EventTrackEditor`, `CameraPathEditor`, `AnimationSceneEditor`, `NonlinearAnimationEditor` |
| Materials and shaders | `ShaderGraphModel`, `MaterialVariantWorkflow` |
| Review | `EpisodeReviewPanel`, `RenderQueuePanel`, `MultiUserReviewWorkflow`, `VisualReviewDashboard` (each with a `create*` factory) |
| Plugins | `EditorPluginHost` (panels, tools, importers, scripting nodes) |
| Root surface | `createRootEditorSurface` |

## Root `editor` object

`import { editor } from "@aura3d/engine"` gives a bounded surface backed by
`createRootEditorSurface`: `editor.undo`, `editor.redo`, `editor.gizmo(kind,
target?)`, `editor.playMode.enter` / `editor.playMode.exit`,
`editor.outliner(root)`, and `editor.capabilityLabel` (`"editor"`). Everything
else, including `ShaderGraphModel`, `MaterialVariantWorkflow`,
`MultiUserReviewWorkflow`, `NonlinearAnimationEditor` and
`VisualReviewDashboard`, is imported from the package.

## Matching shader graph ports

`ShaderGraphModel` checks port types when connecting nodes. Use `toInt`
to turn an `f32` value into an `i32` before a bitwise operation such as
`bitAnd`. Connect its integer result through `toFloat` before sending it to
an `f32` port. Reserve `floatBitsToInt` and `intBitsToFloat` for reinterpreting
the bit pattern. A `lightProbeGrid` node takes two `vec3` inputs and
produces a `vec3`.

## Platform Scope

Browser-only. `@aura3d/editor-runtime` has no Desktop shell, no Tauri
integration, and no native file-system or windowing bindings: the bounded root
surface (`editor.undo/redo/gizmo/playMode/outliner`, capability label
`editor`) runs inside the browser `createAuraApp` page. A Desktop/Tauri editor
is on the roadmap. There is no shipped editor application; the package gives
you the models to build one.

## Relation to the rest of Aura3D

- Depends on `@aura3d/scene`, `@aura3d/math`, `@aura3d/animation` and `@aura3d/rendering`.
- Visual scripting graphs live in
  [`@aura3d/scripting`](https://github.com/auraoneai/aura3d/blob/main/packages/scripting/README.md);
  `EditorPluginHost` can register scripting nodes.
- Guides: [editor runtime concept](https://github.com/auraoneai/aura3d/blob/main/docs/concepts/editor-runtime.md),
  [building a browser editor](https://github.com/auraoneai/aura3d/blob/main/docs/editor/browser-first-workflow.md).

## Verification

`packages/editor-runtime/tests/editor-runtime.test.ts`,
`tests/unit/workstream5-input-audio-scripting-editor.test.ts`,
`tests/unit/editor/*.test.ts`, and the browser specs
`tests/browser/editor-browser.spec.ts`, `editor-gizmo-snap.spec.ts`,
`editor-exported-project.spec.ts`, `editor-tools-105.spec.ts` and
`part-o3-editor-surface.spec.ts`.
