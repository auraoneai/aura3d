# Building a browser editor

How to assemble a scene editor in the browser from `@aura3d/engine/editor-runtime`.
The package holds editor state and applies edits; you render the UI. Concept
overview: [editor runtime](../concepts/editor-runtime.md). API list:
[packages/editor-runtime/README.md](../../packages/editor-runtime/README.md).

## Steps

1. **Create the runtime.** `new EditorRuntime({ stateStorage })` (use
   `createMemoryEditorStateStorage()` or your own storage for viewport and
   panel state).
2. **Selection and picking.** Register pickable objects with
   `runtime.setPickTargets(targets)`, call `runtime.pick(ray)` on click, then
   `runtime.select([id])`. Subscribe to `runtime.selection.subscribe(...)` to
   refresh panels. `SceneOutliner` and `HierarchyModel` give the tree view.
3. **Inspector.** `runtime.inspect(target)` returns `{ path, type, value,
   editable }` rows. Apply edits as `SetPropertyCommand`s through
   `runtime.executeCommand(...)` so they are undoable.
4. **Gizmos.** `runtime.configureGizmos({ snapEnabled, positionSnap,
   rotationSnapDegrees, scaleSnap, spaceMode, pivotMode })`, then
   `translateTarget` / `rotateTarget` / `scaleTarget(target, drag)` on pointer
   drags. For hit-testing handles yourself, use `InteractiveTransformGizmo`.
5. **Undo/redo.** Bind Ctrl/Cmd+Z to `runtime.undo()` and Shift+Ctrl/Cmd+Z to
   `runtime.redo()`. Group multi-object edits with
   `runtime.executeTransaction([...])`.
6. **Play mode.** Wrap your scene state in a `PlayModeBridge` and call
   `runtime.enterPlayMode(bridge)`, `pausePlayMode()`, `resumePlayMode()` and
   `exitPlayMode({ restore: true })`.
7. **Save and load.** `serializeEditorProject(doc)` writes JSON;
   `parseEditorProject(text)` validates and migrates older versions.
8. **Export.** `createStaticExportHtml({ title })` and
   `createStaticExportRuntime()` produce the HTML shell and bootstrap for a
   standalone exported scene.

```ts
import { EditorRuntime, PlayModeBridge, parseEditorProject, serializeEditorProject } from "@aura3d/engine/editor-runtime";

const scene = { nodes: [{ id: "crate", position: [0, 0, 0] as [number, number, number] }] };
const runtime = new EditorRuntime();
const bridge = new PlayModeBridge({
  capture: () => JSON.stringify(scene),
  restore: (json: string) => Object.assign(scene, JSON.parse(json))
});
runtime.enterPlayMode(bridge);
// ... run the game loop ...
runtime.exitPlayMode({ restore: true });
```

## Timelines and animation

`TimelineModel`, `TimelineEditorController`, `KeyframeEditor`, `CurveEditor`,
`EventTrackEditor`, `CameraPathEditor` and `TimelineRuntimeBridge` edit and
play keyframed tracks; `renderTimelineUI` draws a timeline into a DOM element.
`AnimationSceneEditor` and `NonlinearAnimationEditor` cover shot and sequence
editing. The `animation-studio` template uses these for its studio app.

## Verify

The repo's own editor checks run in a browser harness
(`tests/browser/editor-browser-harness.html`) through
`tests/browser/editor-*.spec.ts`, and the unit tests live in
`packages/editor-runtime/tests/` and `tests/unit/editor/`. Test your editor
the same way: drive it in a real browser and assert on `runtime.snapshot()`.
