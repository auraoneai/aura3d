# Render path: direct and HDR

`createAuraApp` draws a frame in one of two ways. `app.diagnostics().renderPath` reports which one a mount took and why.

| Path | What it does | Cost of one cube frame (software WebGL2, 640x360) |
|---|---|---|
| `direct` | The scene draws once into the canvas's own multisampled framebuffer. The forward shader tone-maps and encodes. | 1 draw, 0 blits, 49 GL calls |
| `hdr-msaa` | The scene draws into a 4x multisampled RGBA16F target, which is resolved and tone-mapped onto the canvas by an output pass. Post-processing runs here. | 2 draws, 1 blit, about 210 GL calls |

The picture of a scene that can take either path is the same on both. `tests/browser/direct-path-parity.spec.ts` holds
that: mean difference at most 2/255, no interior pixel more than 6/255 apart, silhouette pixels capped separately
(the canvas resolves its samples in display space, the HDR target in linear light).

## Which path a scene takes

Under `quality: "auto"` (the default) a scene takes the direct path unless it needs the HDR target. Since this
release that includes a scene on the engine's plain look, which is what a scene gets when its author chose no look
and no output: Khronos PBR Neutral tone mapping at exposure 1.

```ts
import { camera, createAuraApp, lights, material, primitives, scene } from "@aura3d/engine";

const app = createAuraApp(canvas, {
  scene: scene()
    .camera(camera.perspective({ fov: 50, position: [2, 2, 4], target: [0, 0.5, 0] }))
    .add(lights.hemisphere({ skyColor: "#ffffff", groundColor: "#8a8f99", intensity: 1 }))
    .add(primitives.box({ material: material.pbr({ color: "#d86a3a" }) }))
});
await app.ready();
console.log(app.diagnostics().renderPath);
// { path: "direct", quality: "auto", reason: "scene authors no post-processing, HDR output or transmission", bloomFusion: "off" }
```

A scene stays on the HDR target, and `renderPath.reason` names the cause, when any of these holds:

- `quality` is `"production"` or `"cinematic"`.
- The scene has a post-processing effect (anything other than fog), a custom post pass, a custom-shader material,
  a transparent or transmissive material, a background image, an HDRI environment, or a node kind the direct path
  does not draw (sky, particles, lines, sprites, water and so on).
- The app passes `output` or `renderer.output` (tone mapping, exposure, dithering, colour space, alpha mode).
- The URL carries a tone-mapping or exposure override.
- On the plain look only: an environment with a visible background, a `createGame` scene, a material whose shader
  is not one of the generated programs, or generated programs switched off.

## Forcing a path

```ts
// Always the HDR multisampled target (the pipeline every release before the direct path used).
createAuraApp(canvas, { quality: "production", scene: myScene });

// Always the direct path. Whatever needs the HDR target is not drawn; diagnostics().warnings lists it.
createAuraApp(canvas, { quality: "safe-basic", scene: myScene });
```

`?aura3d-render=production` (or `auto`, `safe-basic`, `cinematic`) in the page URL overrides the option without a
rebuild, which is the quick way to compare the two paths on one page.

`createAuraApp({ plainLook: false })` opts an app out of the plain look. Such a scene keeps the fitted ACES curve it
had before the plain look existed and takes the direct path as it did then. `?a3d-plain-look=0` does the same from
the URL.

## Leaving the direct path at runtime

Some requests can only be honoured on the HDR target. An app on the direct path mounts its current scene again
there, once, and stays there. Runtime node handles, physics and the clock survive the remount, and
`diagnostics().warnings` gets a `DIRECT_PATH_REMOUNT:` line that names the request.

| Request | Applies to |
|---|---|
| `app.nodes.add()` of an effect, or of a node with a custom, transparent or transmissive material | every direct-path app |
| `app.addPostPass()` | every direct-path app |
| `app.setOutput()` | plain-look apps |
| `app.setOutputOverlay()` with a visible flash, vignette or fade | plain-look apps |
| `app.effects.burst()`, `spawn()`, `trail()`, `decal()` | plain-look apps |
| `app.feel.emit()` | plain-look apps |
| `handle.setMaterial()` with a transparent, transmissive or custom material | plain-look apps |

```ts
const app = createAuraApp(canvas, { scene: myPlainScene });
await app.ready();
app.diagnostics().renderPath?.path;   // "direct"

app.setOutput({ exposure: 0.5 });     // needs the output pass
await app.ready();
app.diagnostics().renderPath?.path;   // "hdr-msaa", reason "... plain look: app.setOutput()"
```

The remount costs one mount (about 0.4 s for a cube on software WebGL2). An app that knows it will change the
output, flash the screen or spawn effects avoids it by starting on the HDR target with `quality: "production"`.

An app that is on the direct path for another reason than the plain look (`plainLook: false`, or `safe-basic`)
keeps its earlier behaviour: `app.setOutput()` has no effect there and warns `OUTPUT_IGNORED_DIRECT_PATH` once.

## Rendering package

The curve a direct-path program encodes with is selected per device.

```ts
import { directOutputTone, setDirectOutputTone } from "@aura3d/rendering";

setDirectOutputTone(renderer.device, "neutral"); // Khronos PBR Neutral, exposure 1
directOutputTone(renderer.device);               // "neutral"
setDirectOutputTone(renderer.device, "aces");    // the default: fitted ACES
```

`"neutral"` adds the feature bit `a3d.output.tone: "neutral"` (`PROGRAM_OUTPUT_TONE_FEATURE`) to forward programs
that already carry `a3d.output.srgb`. The neutral function is the output pass's own `NeutralToneMapping` text, so
the two routes cannot drift apart. WebGL2 only: the WebGPU direct encode keeps its own curve.

## Measuring

`tests/browser/frame-cost.spec.ts` reports, for the harness scenes on software WebGL2:

- `FRAME_COST`: render path, draw calls, blits, CPU and total milliseconds per frame, mount time.
- `GL_CENSUS`: every WebGL2 call of one steady frame, by name.
- `FRAME_ALLOCATION`: allocated bytes per steady frame from a sampling heap profile, with the engine function
  behind each allocation.
- `FIRST_FRAME_GL`: contexts, shaders, programs, textures and targets created before the first frame, and where
  that frame waits on the GPU process.

Counters compare between machines. Milliseconds on a shared software rasteriser do not.
