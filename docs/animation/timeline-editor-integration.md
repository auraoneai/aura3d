# Timeline and editor integration

Clip playback lives in `@aura3d/engine/animation`. Timeline authoring lives in `@aura3d/engine/editor-runtime` (source `packages/editor-runtime`), which arranges named clips on tracks over time and drives runtime targets from them. Back to [docs/animation/README.md](README.md).

## The timeline model

`TimelineModel` holds tracks (`animation`, `selection`, `signal`, `audio`, `camera`, `generic`). Each track holds clips with a start time, duration, ease-in and ease-out, speed, blend mode (`replace`, `additive`, `multiply`, `mix`) and weight. `play`, `seek` and `tick(dt)` advance it, and loop modes are `none`, `loop` and `pingpong`.

`createTimelineRuntimeBridge({ timeline, targets, bindings })` connects the model to the scene; a binding maps a track (by id or name) to a target id. Each step, a target's `applyTimelineAnimation` receives the active clip name, its local and normalized time and its blend weight, and `applyTimelineSignal` receives signal-track events.

```ts
import { TimelineModel, createTimelineRuntimeBridge } from "@aura3d/engine/editor-runtime";

const timeline = new TimelineModel({
  duration: 4,
  tracks: [{ name: "hero", type: "animation", clips: [{ name: "walk", clipName: "Walk", startTime: 0, duration: 2 }, { name: "wave", clipName: "Wave", startTime: 2, duration: 2 }] }]
});

const bridge = createTimelineRuntimeBridge({
  timeline,
  targets: [{ id: "hero", applyTimelineAnimation: (a) => console.log(a.clipName, a.localTime) }],
  bindings: [{ trackName: "hero", targetId: "hero" }]
});
timeline.play();
bridge.step(1 / 30);
```

## Editors

`TimelineEditorController` adds selection and undoable commands over a `TimelineModel`, and `renderTimelineUI(controller, container)` draws a DOM timeline for it. `KeyframeEditor` and `CurveEditor` edit keyframes and Bezier handles, and `EventTrackEditor` edits marker lanes on a clip (the authoring side of `createAnimationEventTracks`). These are building blocks for an editor; they do not make a full DCC animation package.

## Controller timeline actions

On the package `AnimationController`, `bindAnimationTimelineAction(action, bindings, time, options?)` maps a named action (`speak`, `listen`, `gesture`, `walk`, `action`) to a bound clip and starts it at a timeline time. It returns an `AnimationAnimationTimelineSample`. It is a clip-binding helper, not a timeline UI.

## Episode timelines

Prompt-animation episodes use shot timelines instead (`createShotPlaybackPlan`, `installShotPlayback` in `@aura3d/engine`). The `animation-studio` template has its own web studio with a timeline panel ([docs/animation-studio/studio-app.md](../animation-studio/studio-app.md)).
