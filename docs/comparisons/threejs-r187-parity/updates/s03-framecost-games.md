# Step 3 (frame cost): what changes for existing Aura3D apps and games

Measured on software WebGL2 (SwiftShader), 640x360. No real GPU, phone, or WebGPU device was measured.

## Plain scenes now draw on the direct path

A scene whose author chose no look and no output (no `looks.preset`, no `output` option, no post effect) and that
has at least one light, or no light at all (bare geometry, which gets the engine's cold-start stage), used to render
through the HDR multisampled target only because its Khronos PBR Neutral tone map lived in the output pass. The
forward shader now runs the same curve, so under the default `quality: "auto"` such a scene draws straight into the
canvas.

Nothing has to change in app code. `app.diagnostics().renderPath` reports the new route:

Before:

```ts
app.diagnostics().renderPath;
// { path: "hdr-msaa", reason: "scene needs the HDR target: plain look: neutral tone mapping (no look or output authored)" }
```

After:

```ts
app.diagnostics().renderPath;
// { path: "direct", reason: "scene authors no post-processing, HDR output or transmission" }
```

Scenes that do NOT change route: any scene with a look preset, an authored `output` or `renderer.output`, a post
effect other than fog, an HDRI, a background image, a transparent, transmissive or custom-shader material, a sky,
particles, lines, sprites or water; any scene under `quality: "production"` or `"cinematic"`; every `createGame`
scene; a plain scene whose environment has a visible background; WebGPU apps.

## Visible difference measured

The picture is the same within the existing tolerance of `tests/browser/direct-path-parity.spec.ts` (mean at most
2/255, interior pixels at most 6/255). Measured direct against HDR, same scene, same frame:

| Scene | Mean difference (/255) | Largest interior difference | Pixels more than 6/255 apart (all on silhouettes) | Largest silhouette difference |
|---|---|---|---|---|
| one cube, ambient light | 0.012 | 0 | 286 of 230400 (0.12%) | 27 |
| lit (hemisphere, sun, 4 materials) | 0.014 | 1 | 315 (0.14%) | 18 |
| lit with fog | 0.029 | 1 | 250 (0.11%) | 22 |
| studio lights, shadowed sun, 8 objects | 0.036 | 3 | 502 (0.22%) | 36 |
| bare geometry (cold-start stage) | 0.028 | 2 | 312 (0.14%) | 52 |

What differs is anti-aliased edges only: the canvas resolves its 4 samples after the encode (display space), the HDR
target resolves them before it (linear light). Along a hard edge between very different colours the blended pixels
differ by up to the last column. Flat surfaces, shading, shadows, fog and the background colour are equal. This is the
same edge behaviour every scene that was already on the direct path has.

## How to force either path

```ts
// The HDR multisampled target, as before this change:
createAuraApp(canvas, { quality: "production", scene });

// The direct path regardless of content (what needs the HDR target is not drawn, and is listed in warnings):
createAuraApp(canvas, { quality: "safe-basic", scene });
```

`?aura3d-render=production` in the page URL does the first without a rebuild.

## A plain app that later needs the HDR target moves there by itself

On the direct path there is no output pass and no post chain. A plain-look app that asks for something only the HDR
target draws now mounts its scene again there, once, and keeps its node handles, physics and clock. Before this
change such an app was already on the HDR target, so these calls simply worked; they still work, after one remount
(about 0.4 s for a cube on software WebGL2, and `diagnostics().warnings` gets a `DIRECT_PATH_REMOUNT:` line).

The calls: `app.setOutput()`, `app.setOutputOverlay()` with a visible flash, vignette or fade, `app.effects.burst()`,
`spawn()`, `trail()`, `decal()`, `app.feel.emit()`, and `handle.setMaterial()` with a transparent, transmissive or
custom material.

An app that will do any of these in normal play can skip the remount by starting on the HDR target:

Before (worked, and still works after one remount):

```ts
const app = createAuraApp(canvas, { scene });
app.setOutput({ exposure: 0.8 });
```

After (no remount):

```ts
const app = createAuraApp(canvas, { quality: "production", scene });
app.setOutput({ exposure: 0.8 });
```

Passing the output up front also keeps the app on the HDR target from the start:
`createAuraApp(canvas, { scene, output: { toneMapping: "neutral", neutralCurve: "khronos", exposure: 0.8 } })`.

`createGame` apps are not affected: they start on the HDR target as before, because their juice overlays and bursts
are drawn there.

## A direct-path frame reads timer queries less often

Frames stepped several times inside one task (`app.step()` in a loop, a benchmark, a capture script) no longer ask
the GPU for every in-flight timing result on every frame. `app.diagnostics()` GPU timings arrive as before for apps
driven by `requestAnimationFrame`; in a stepped loop they arrive once the loop yields to the browser, which is also
the earliest a browser makes them available.

## Nothing else changes

No public name, signature or default was removed or changed. `quality: "production"` output is byte-identical to
before (same SHA-256 of the cube frame, `7c5272a4…c758b`, and of the lit frame, `3a26759c…b943`).
