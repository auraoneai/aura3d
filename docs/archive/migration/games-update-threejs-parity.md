# Updating games and apps for the three.js parity work

Applies to Aura3D 5.8.0 and later; versions before it behave as described under "before".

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

## Step 7: the cone primitive is half as wide as before

**Visible change.** This is the one change in this work that alters how existing scenes look without the
app asking for it. The owner approved it.

The unit cone now has a base radius of 0.5, the same as the unit cylinder and sphere. Before, it had a
base radius of 1, so a cone was drawn twice as wide as its `size`. The height and the apex direction are
unchanged. This applies to `primitives.cone`, `instances.cone`, `batched.mesh().addGeometry("cone")` and
`instances.mesh("cone", ...)`.

A cone that does not pass `params.radius` is drawn at half its former width and depth. A cone that passes
`params.radius` or `params.radiusBottom` is unchanged. Framing, ray queries and derived physics colliders
already treated a cone as 1 x 1 x 1, so they do not move and now match the mesh.

To keep the old look, add `radius: 1` to the cone's `params`:

```ts
// before this change: drawn 4 wide
primitives.cone({ name: "roof", size: [2, 3, 2] });

// after this change: drawn 2 wide. To keep 4 wide:
primitives.cone({ name: "roof", size: [2, 3, 2], params: { radius: 1 } });
```

For a batched or `instances.mesh` cone, pass the primitive with params:

```ts
mesh.addGeometry({ primitive: "cone", params: { radius: 1 } }); // was: mesh.addGeometry("cone")
```

Call sites in this repository: 10 call sites in 5 live games pass no radius and so would change look. A
read-only search missed the last three of them (`structures.ts`, the Number Surge gate caps) because the
cone is built through a helper or by a `primitives.cone` call with a `.scale(...)` chain. All 10 now pass
`params: { radius: 1 }`, so the games draw as they did before. Drop `radius: 1` at a site if the narrower
cone is the intended size.

| Call site | Node |
|---|---|
| `apps/showcase-patrol-wing/src/scene.ts` | `instances.cone` "grass-blades" |
| `apps/showcase-patrol-wing/src/world.ts` | `instances.cone` "pine-tiers-dark" and "pine-tiers-light" |
| `apps/showcase-patrol-wing/src/structures.ts` | `primitives.cone` windsock segments and the drone "nose" |
| `apps/showcase-number-surge/src/world.ts` | `instances.cone` "gate-good-caps" |
| `apps/showcase-shape-shift-sprint/src/world.ts` | `primitives.cone` "morph-preview-2" |
| `apps/showcase-iron-crown/src/game/backdrop.ts` | the shared factory, for the "bd-himalayan-monastery-caps" layer |
| `apps/showcase-aura-links-3d/src/main.ts` | `instances[shape]` with `shape: "cone"`, the "tufts" ground cover |

The other cone call sites pass an explicit radius, bake their own mesh or use custom geometry, and do not
change. The full list with reasons is in
[updates/s07-geometry-games.md](../archive/comparisons/threejs-r187-parity/updates/s07-geometry-games.md).

Not changed, and reported for a decision: `circle` and `ring` also default to radius 1 while the cylinder
and sphere use 0.5. The approval covered the cone only.

## Step 3: plain scenes render on the direct path

**Nothing to do for most apps.** A scene with no authored look, no authored output and no post effect now
renders straight to the canvas under `quality: "auto"`. It used to render through an HDR multisampled
target and a blit. One cube on software WebGL2: 2 draws and 1 blit per frame become 1 draw and 0 blits,
and 210 GL calls per frame become 49.

The picture is held equal by `tests/browser/direct-path-parity.spec.ts`. The measured difference is in
anti-aliased silhouette pixels only: mean difference 0.012 to 0.036 of 255 over five scenes, with 0.11%
to 0.22% of pixels over the interior tolerance, all on edges.

What to check in a game:

- `createGame` apps, apps with an authored `output`, look presets, post effects and WebGPU apps do not
  change route.
- A plain app that later calls `setOutput`, shows an output overlay, spawns effects, emits feel events or
  sets a transparent material now remounts once on the HDR target, with a `DIRECT_PATH_REMOUNT:` console
  warning. Starting the app with `quality: "production"` avoids the remount.
- To force a route: `quality: "production"` or `?aura3d-render=production` for the HDR target,
  `quality: "safe-basic"` for the direct path.
- GPU timings read inside a loop that steps several frames in one task now arrive when the loop yields to
  the browser.

## Step 4: material render-state options now take effect

**Visible change only where an app passed an option that was ignored.**

`material.pbr` and its presets accepted `side: "back"`, `depthTest` and `flatShading` and ignored them
with an `OPTION_IGNORED` note. They now take effect. A scan of `apps/` and `examples/` (2,704
`material.*` calls) found no call site that passes any of the three to `material.pbr` or a preset, so no
app in this repository changes. The scan does not see options that arrive through an object spread (58
calls build their options that way).

New options, all off by default: `depthFunc`, `polygonOffset`, `colorWrite`, `stencil`, `blendEquation`.

**Now possible:** decals without z-fighting (`polygonOffset`), x-ray overlays (`depthFunc: "always"`),
portals and masks (`stencil`). A game that used `material.custom` only to get one of these can use
`material.pbr`.

## Step 5: loading

**Now possible:** a model from a URL without a pre-computed SHA-256, by explicit opt-in:

```ts
const robot = model.unverifiedUrl("https://cdn.example.com/models/robot.glb");
scene().add(model(robot, { name: "robot" }));
```

The typed path (`defineModelAssets`, `aura3d assets add`) is unchanged and stays the default: it still
verifies the hash and still rejects a wrong digest. An opted-in model is reported in
`app.diagnostics().assets` with `provenance.source: "unsafe-url"` and adds one warning.

**Behaviour fix:** a glTF file with two meshes of the same name used to draw the last one for both nodes.
Both meshes are now kept. `asset.meshes[i].name` of a repeated mesh gets a `#<index>` suffix; the authored
name is in `authoredName`. Scene node names, which `hiddenNodeNames` and `nodeTransforms` address, are
unchanged.

Model formats that Aura3D already implemented (OBJ, FBX, and others) now load through the normal model
path without registering them first. Each parser loads on first use.

## Other steps

Each step keeps its own notes for game developers in
`docs/comparisons/threejs-r187-parity/updates/<step>-games.md`. Read those for steps not listed above
(bundle size, animation and controls, shading models, model formats, and the steps still in progress).
The parity matrix is in [docs/comparisons/threejs-r187-parity](../comparisons/threejs-r187-parity/README.md).
