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

---

# Step 3, second pass (CPU, garbage, first frame): what changes for existing Aura3D apps and games

Measured on software WebGL2 (SwiftShader), 640x360. No real GPU, phone, or WebGPU device was measured. Nothing in this
pass changes a public name, signature or default, and no app code has to change.

## The picture does not change

Five harness scenes (one cube, lit, lit with fog, studio with shadows, bare geometry), on the direct route and on the
HDR route, were hashed before and after this pass: the whole 640x360 drawing buffer of the very first frame, and of a
steady frame after the baked environment has arrived. All twenty SHA-256 values are identical. `quality: "production"`
still gives `7c5272a4…c758b` for the cube and `3a26759c…b943` for the lit scene.

## A material that authors no sheen no longer compiles the sheen lobe

`material.pbr`, `material.metal` and the other PBR builders used to hand every primitive material a black sheen colour
and a sheen roughness of 0.3. The renderer selects the sheen lobe for any material that is given a sheen colour, so a
plain cube compiled 10.6 KB of shader that added exactly nothing: the sheen lobe with its 256-entry table (5.5 KB) and
the shared lobe state that only it needed.

Now the sheen factors are passed only when the material authors sheen: `sheen` above zero, or `sheenRoughness` given.

What you will see: the first frame of a scene of plain materials arrives sooner (cube fragment shader 46,620 bytes
before, 36,000 after). A material that sets `sheen`, `sheenColor` with a `sheen` strength, or `sheenRoughness` behaves
exactly as before.

```ts
material.pbr({ color: "#d86a3a" });                      // no sheen lobe (before: compiled, contributing zero)
material.pbr({ color: "#d86a3a", sheen: 0.6 });          // sheen lobe, as before
material.pbr({ color: "#d86a3a", sheenRoughness: 0.7 }); // sheen lobe kept, u_sheenRoughnessFactor = 0.7, as before
```

One thing to know if you read material parameters directly: on a material with no authored sheen,
`getParameter("u_sheenRoughnessFactor")` is now `0` where it was `0.3`. The colour was and is black, so nothing drawn
depends on it.

## The placeholder environment of the first frame is small

Until the baked environment arrives (a moment after the first frame), reflections come from a constant placeholder
cube. It holds one value in every texel, but it was built at the quality tier's environment size: six 512x512
half-float faces at `high`, 12.6 MB encoded, copied and uploaded before the first frame. It is now 64x64 per face on
every tier (0.2 MB). The baked environment that replaces it keeps its size (256x256 per face in four of the five
harness scenes, 128x128 in the bare one).

What you will see: a shorter time to the first frame and 12.4 MB less texture memory during start-up. If your code
reads `probe.faceSize` of the placeholder (source `"neutral"`, `mipCount` 1), it is now 64.

## Less garbage and CPU per frame

No behaviour change; three internal costs were removed:

- The per-pass safety proof of built-in prototypes no longer reads every descriptor of 15 prototypes when a
  registered shader feature has already decided the answer. A tampered prototype is still noticed on the first pass
  where it can matter.
- Float uniforms are compared with their last uploaded value in small helper functions; a changed value is still
  uploaded on the next draw.
- The tuple matrix helpers of `@aura3d/scene` (`multiplyMat4`, `invertMat4`, `transformPoint`, `Bounds3.transform`)
  no longer build `Matrix4` and `Vector3` objects for plain arrays and float typed arrays. Results are the same
  numbers bit for bit.

Before and after, measured with alternating page loads of the two builds (median, with the range over the loads):

| Scene | Measure | Before | After |
|---|---|---|---|
| cube | bytes allocated per steady frame | 163,510 (163,347 to 164,033) | 121,085 (120,964 to 121,225) |
| cube | CPU ms inside `frame()`, frames 11 to 70 | 1.4 (1.2 to 1.6) | 1.1 (1.0 to 1.8) |
| cube | mount ms (`createAuraApp` to first frame) | 381 (372 to 408) | 168 (144 to 179) |
| cube | shader source bytes before the first frame | 51,404 | 40,759 |
| cube | texture bytes uploaded before the first frame | 12,584,960 | 198,656 |
| lit | bytes allocated per steady frame | 270,568 (270,117 to 271,796) | 208,899 (208,603 to 209,376) |
| lit | CPU ms inside `frame()`, frames 11 to 70 | 3.3 (2.2 to 3.4) | 3.0 (2.5 to 3.3) |
| lit | mount ms | 860 (780 to 888) | 339 (283 to 349) |
| lit | shader source bytes before the first frame | 103,814 | 82,128 |
| studio with shadows | bytes allocated per steady frame (two loads each) | 649,305 and 651,894 | 477,973 and 479,806 |
| studio with shadows | CPU ms inside `frame()`, frames 11 to 70 | 4.9 (4.3 to 5.3) | 4.5 (4.2 to 5.2) |
| studio with shadows | mount ms | 1070 (998 to 1157) | 528 (517 to 611) |
| studio with shadows | shader source bytes before the first frame | 111,969 | 90,279 |

GL calls and draw calls per steady frame are unchanged (cube 49 calls and 1 draw, lit 81 and 4, studio 150 and 15).
The cube rows are 7 loads per build for the times and 3 for the allocation; lit and studio are 5 loads for the times.
The allocation figures are sampling estimates that include the test harness. The machine was shared and busy (load
average 16 to 30 on 64 CPUs), so the millisecond rows are noisy and their ranges overlap for the CPU time of the lit
and studio scenes; the byte and count rows are not noisy.

The cube's CPU time inside `frame()` is still above the 0.5 ms target that `tests/browser/frame-cost.spec.ts` gates
on, so that one test still fails.

## Known and not fixed: dark colours band on WebGL2 with `output.toneMapping: "none"`

This is older than the parity work (the same code is on `main`). With `output: { toneMapping: "none" }` WebGL2 draws
the scene into an 8-bit target, so linear colour is rounded to 1/255 before the sRGB encode. Linear values below 0.002
draw as black and dark bands are up to 6 bytes off (linear 0.0025 draws 13 where 8 is correct). WebGPU, and WebGL2
with the default output, are not affected.

`tests/browser/output-dark-ramp.spec.ts` records it on both back ends. Until it is fixed, a scene that needs exact
dark values on WebGL2 should keep the default output, or author a tone operator.
