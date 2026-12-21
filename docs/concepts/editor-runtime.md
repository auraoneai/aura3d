# Editor runtime

The editor runtime is the set of UI-agnostic models you use to build a browser
3D editor on Aura3D: command history with undo/redo, selection, inspector and
hierarchy models, picking, transform gizmos with snapping, play-mode
snapshots, prefabs, project files, timelines, and review panels. It ships as
`@aura3d/editor-runtime`, also published as `@aura3d/engine/editor-runtime`.
Package reference:
[packages/editor-runtime/README.md](../../packages/editor-runtime/README.md).

Aura3D does not ship an editor application. These classes hold state and
apply edits; your app draws the panels, viewport handles and menus.

## Core model

- **Commands.** Every edit is a `Command` with `execute` and `undo`.
  `CommandHistory.execute` runs one; `executeTransaction` runs several and
  rolls back the ones that succeeded if a later one throws
  (`CommandTransactionError`). Built-ins: `SetPropertyCommand(target, path,
  value)`, `TransformCommand`, `CreateNodeCommand`, `DeleteNodeCommand`,
  `ReparentNodeCommand`.
- **`EditorRuntime`** bundles `selection`, `history`, `inspector`,
  `hierarchy`, `prefabs`, `materialVariants`, `diagnostics` and `state`, plus
  picking (`setPickTargets`, `pick(ray)`), gizmo drags (`translateTarget`,
  `rotateTarget`, `scaleTarget`), modes (`edit`, `play`, `paused`) and
  `snapshot()`.
- **Play mode.** `PlayModeBridge` takes a `SnapshotAdapter` (`capture`,
  `restore`). `enterPlayMode(bridge)` captures, `exitPlayMode({ restore })`
  puts the scene back.
- **Projects.** `serializeEditorProject`, `parseEditorProject`,
  `migrateEditorProject` and `validateEditorProject` read and write versioned
  project documents (`EDITOR_PROJECT_FORMAT_VERSION`).

```ts
import { EditorRuntime, SetPropertyCommand } from "@aura3d/engine/editor-runtime";

const runtime = new EditorRuntime();
const light = { intensity: 2 };
await runtime.executeCommand(new SetPropertyCommand(light, ["intensity"], 4));
await runtime.undo(); // light.intensity === 2
```

## Root `editor` object

`import { editor } from "@aura3d/engine"` exposes a fixed subset:
`editor.undo`, `editor.redo`, `editor.gizmo(kind, target?)`,
`editor.playMode.enter` / `editor.playMode.exit`, `editor.outliner(root)` and
`editor.capabilityLabel` (`"editor"`). It is backed by
`createRootEditorSurface`. Everything else is imported from the package.

## Boundary

- Package boundary: `@aura3d/editor-runtime` (or
  `@aura3d/engine/editor-runtime`). It depends on `@aura3d/scene`,
  `@aura3d/math`, `@aura3d/animation` and `@aura3d/rendering`, and does not
  create a renderer or DOM.
- Visual scripting graphs belong to `@aura3d/scripting`;
  `EditorPluginHost` can register scripting nodes, panels, tools and
  importers.
- The root `editor` object is the only editor API on `@aura3d/engine`.

## Current Limits

- Browser-only: no desktop shell, Tauri integration, native file system or
  window management.
- No shipped editor UI. `TimelineUI` / `renderTimelineUI` render a timeline,
  but panels, viewport overlays and menus are yours.
- Claims about an editor you build need your own browser tests; the package
  tests (`packages/editor-runtime/tests/`, `tests/unit/editor/`,
  `tests/browser/editor-*.spec.ts`) cover the models, not your UI.

## Related

- [Building a browser editor](../editor/browser-first-workflow.md)
- [Editor diagnostics](../editor/diagnostics-workflow.md)
- [Editor visual scripting API](../api/editor-visual-scripting.md)
- [Editor review tooling API](../api/editor-review-tooling.md)
