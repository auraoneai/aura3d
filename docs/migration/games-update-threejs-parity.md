# Updating games and apps for the three.js parity work

This page lists what an existing Aura3D game or app has to change, or will see change, because of the
library work that brings `@aura3d/engine` to parity with three.js 0.187.0 (r187).

The library work did not edit any game, showcase app, example or the marketing site. Every item below is
a change to `packages/` only. Apply the game-side changes separately.

Each section says one of three things:

- **Nothing to do**: the behaviour is better and no code changes.
- **Visible change**: a scene can look or behave differently. The section says how to keep the old result.
- **Now possible**: a workaround in game code can be deleted.

All rendered checks behind this page ran on software WebGL2 (SwiftShader). None of it was verified on a
real GPU, a phone or a headset.

## Step 1: measurement base and test repairs

### `disposeAsync()` on WebGL2 now waits for native texture deletion

**Nothing to do.**

WebGL2 deletes a texture only after a GPU fence signals, which happens one or more tasks after
`dispose()`. Before this change `app.disposeAsync()` resolved while those textures were still alive. In a
test with two apps on one page, 9 native textures of the disposed app were still allocated when the
promise resolved.

`app.disposeAsync()` now resolves after the textures are deleted. The extra wait was not timed. It lasts
until the GPU fence signals, which the library polls every 8 ms.

What to check in a game:

- A game that disposes one app and creates the next in the same tick (level reload, route change) and
  awaits `disposeAsync()` in between now waits slightly longer and starts the next app with the old
  textures gone. That is the intended result.
- A game that calls `dispose()` (not `disposeAsync()`) sees no change.
- If the GPU cannot create or wait on a fence, the wait ends at once and the texture memory is released
  on context loss, as before. `disposeAsync()` does not hang in that case.

`WebGL2Device` also gained `whenDisposed()`, which `WebGPUDevice` already had. Only code that uses the
low-level `@aura3d/engine/renderer` surface can call it:

```ts
device.dispose();
await device.whenDisposed(); // native texture names are deleted now
```

It rejects with code `DISPOSAL_NOT_STARTED` if `dispose()` was not called first.

### Rendering on a lost WebGL context reports `CONTEXT_LOST`

**Visible change for code that matches on the error.** Apps that use `createAuraApp` are not affected:
the app frame loop already skips frames while the context is lost.

Code that drives the low-level `Renderer` itself and calls `renderer.render()` while the context is lost
used to get this error:

```text
RenderDeviceError: The authored frame was cancelled or its device became unavailable
code: "TEMPORAL_FRAME_CANCELLED"
```

It now gets the specific one:

```text
RenderDeviceError: Render context is lost
code: "CONTEXT_LOST"
```

Before:

```ts
try { renderer.render(items); }
catch (error) {
  if (error.code === "TEMPORAL_FRAME_CANCELLED") pauseUntilRestored();
}
```

After:

```ts
try { renderer.render(items); }
catch (error) {
  if (error.code === "CONTEXT_LOST") pauseUntilRestored();
}
```

`TEMPORAL_FRAME_CANCELLED` is still thrown when a frame is cancelled for another reason (the renderer was
disposed mid-frame, or the frame was cancelled explicitly). No game, showcase app or example in this
repository matches on either code.

### GPU timing works again after a context restore

**Nothing to do.**

After a WebGL2 context was lost and restored, the GPU timing backend kept using timer queries and the
timer extension object of the lost context. Chrome logged these warnings on every frame, and GPU timings
stayed empty for the rest of the session:

```text
WebGL: INVALID_ENUM: getParameter: invalid parameter name, EXT_disjoint_timer_query_webgl2 not enabled
WebGL: INVALID_OPERATION: getQueryParameter: object does not belong to this context
```

The backend now drops the dead queries, enables the extension again on the restored context, and keeps
measuring. A game that treats console warnings as errors in its own tests (as the library's lifecycle
specs do) no longer fails after a restore. These two warnings were the ones covered by the fix; other
"object does not belong to this context" warnings from deleting old resources after a restore can still
appear.

### `flatVehicleSurface` and `meshVehicleSurface` are not root exports

**Nothing to do for code written against a published version.**

Published `@aura3d/engine@5.7.2` does not export `flatVehicleSurface` or `meshVehicleSurface` from the
package root. A commit after 5.7.2 added them to the root by accident, and they were removed again before
any release. `createVehicleChassis`, `vehicleChassisSpecFromBounds` and `groundedFittedModelPosition`
are unchanged. No game, showcase app or example imports the two names from the root.

## Later steps

Each later step adds its section here when it lands. The parity matrix and the per-step records are in
[docs/comparisons/threejs-r187-parity](../comparisons/threejs-r187-parity/README.md); each step also
keeps its own notes for game developers in `updates/<step>-games.md` there.

Three changes are already known to need a section:

| Step | Change | Effect on games |
|---|---|---|
| 2, bundle size | Subsystems that a scene does not use stop loading up front | First use of such a subsystem can cost one extra network request. A change to a public entry point of `@aura3d/engine`, if one is needed, is stated at the top of the pull request |
| 3, frame cost | Plain scenes move from the HDR multisampled path to the direct render path | Faster frames for scenes without post-processing. The picture is meant to stay the same; any measured difference is listed here |
| 7, geometry | The cone primitive's default radius changes from 1 to 0.5, to match the cylinder and sphere | Every scene that uses a cone at its default size shows a cone half as wide. The section gives the one-line change that keeps the old size |
