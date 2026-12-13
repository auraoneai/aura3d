# Textures, render targets and renderer core: three.js r187 parity additions

This page documents the texture, render-target and renderer capabilities added for parity with three.js 0.187.0. Each section names the three.js feature it matches, shows a working example, and states what was verified and on which back end.

Every rendered result quoted here comes from a software renderer (SwiftShader), for WebGL2 and for WebGPU. A pass there shows that the shaders compile and the expected values come back. It is not evidence for a hardware GPU.

The names come from two entries:

- `@aura3d/engine`: `texture`, `environments`, `createAuraApp` and the app object.
- `@aura3d/engine/renderer`: `Renderer`, `createRenderTarget` and the helpers around them.

## Render-target colour formats

three.js: `new WebGLRenderTarget(w, h, { format, type, internalFormat })`, `RenderTarget.textures`.

`createRenderTarget` accepted `rgba8`, `rgba16f` and `rgba32f`. It now accepts every uncompressed colour format of the engine's format table:

| Kind | Formats |
|---|---|
| 8-bit normalized | `r8`, `rg8`, `rgba8`, `rgba8-srgb` |
| Half float | `r16f`, `rg16f`, `rgba16f` |
| Float | `r32f`, `rg32f`, `rgba32f` |
| Packed | `r11f_g11f_b10f`, `rgb10a2`, `rgb10a2ui` (and `rgb9e5` for data textures only) |
| Unsigned integer | `r8ui`, `rg8ui`, `rgba8ui`, `r16ui`, `rg16ui`, `rgba16ui`, `r32ui`, `rg32ui`, `rgba32ui` |
| Signed integer | `r8i`, `rg8i`, `rgba8i`, `r16i`, `rg16i`, `rgba16i`, `r32i`, `rg32i`, `rgba32i` |

```ts
import { createRenderTarget, readRenderTargetPixels } from "@aura3d/engine/renderer";
import type { Renderer, RenderSource } from "@aura3d/engine/renderer";

// An id buffer: one exact 32-bit integer per pixel.
async function pickId(renderer: Renderer, idScene: RenderSource, x: number, y: number): Promise<number> {
  const ids = createRenderTarget(renderer, { width: 512, height: 512, format: "r32ui" });
  try {
    renderer.render({ source: idScene, target: ids });
    const pixel = await readRenderTargetPixels(renderer, ids, { x, y, width: 1, height: 1 });
    return pixel[0]!;
  } finally {
    ids.dispose();
  }
}
```

The same formats work as one attachment of several, with multisampling, as cube, array and 3D targets, and with a mip chain:

```ts
import { createRenderTarget } from "@aura3d/engine/renderer";
import type { Renderer } from "@aura3d/engine/renderer";

function gBuffer(renderer: Renderer, width: number, height: number) {
  // Three attachments of three number types, written by one pass.
  return createRenderTarget(renderer, {
    width, height, depth: "texture",
    colorAttachments: [{ format: "rgba8" }, { format: "rg16f" }, { format: "r32ui" }]
  });
}

function volume(renderer: Renderer) {
  // One colour volume; render each slice through target.layerTargets[z], then sample target.colorTexture as a 3D texture.
  return createRenderTarget(renderer, { width: 64, height: 64, dimension: "3d", layers: 32, format: "r8", depth: false });
}
```

Rules that follow from the graphics APIs, and the errors that enforce them:

- Integer formats are never filtered, blended, multisampled or given generated mips. A multisample request throws `INVALID_RENDER_TARGET_SAMPLE_COUNT` (WebGL2) or `WEBGPU_MULTISAMPLE_FORMAT_UNSUPPORTED` (WebGPU); a mip request throws `RENDER_TARGET_MIPMAP_UNSUPPORTED`.
- An integer target needs a fragment shader with an integer output (`out uvec4` / `vec4<u32>`). The built-in materials write floats, so use a custom material for integer targets.
- Clearing an integer target rounds the clear colour to integers.
- `rgb9e5` is never renderable, on either back end. It is available for data textures.
- WebGPU: 32-bit float formats cannot be multisampled.

Verified: `tests/browser/parity-render-target-formats.spec.ts` (software WebGL2) and `tests/browser/parity-render-target-formats-webgpu.spec.ts` (software WebGPU) clear and draw into all 32 formats and read them back. Values read back on both: `rgba16f` keeps `[4.5, -2.25, 0.125, 1]`, `rgba8` clamps 4.5 to 255, `rgba32ui` returns `[3, 16000000, 77, 100000]` exactly, `rgba16i` returns `[-3, 30000, -32768, 77]`, an `rgba8-srgb` target stores linear 0.5 as 188.

## Asking what a device supports, and the typed error

three.js: `renderer.capabilities`, `renderer.extensions.has(...)`.

Whether a format is renderable depends on the device. Ask first, or catch the typed error:

```ts
import { createRenderTarget, getRenderTargetFormatSupport, RenderTargetFormatError } from "@aura3d/engine/renderer";
import type { Renderer } from "@aura3d/engine/renderer";

function velocityTarget(renderer: Renderer, width: number, height: number) {
  const support = getRenderTargetFormatSupport(renderer, "rg16f");
  // support = { format, renderable, requires?, maxSamples, filterable, blendable }
  return createRenderTarget(renderer, { width, height, format: support.renderable ? "rg16f" : "rgba8", depth: false });
}

function momentsTarget(renderer: Renderer) {
  try {
    return createRenderTarget(renderer, { width: 512, height: 512, format: "rg32f" });
  } catch (error) {
    if (!(error instanceof RenderTargetFormatError)) throw error;
    console.warn(`${error.format} needs ${error.requires ?? "another device"} on ${error.backend}`);
    return createRenderTarget(renderer, { width: 512, height: 512, format: "rgba8" });
  }
}
```

`RenderTargetFormatError` extends `RenderDeviceError`. Its `code` is `"RENDER_TARGET_FORMAT_NOT_RENDERABLE"`, except for `rgba16f` and `rgba32f` on WebGL2, which keep their earlier code `"HDR_RENDER_TARGET_UNSUPPORTED"`. Catch by class. What each back end needs:

| Format | WebGL2 | WebGPU |
|---|---|---|
| Normalized, `rgb10a2`, integer | core | core |
| `r16f`, `rg16f`, `rgba16f`, `r32f`, `rg32f`, `rgba32f` | `EXT_color_buffer_float` | core |
| `r11f_g11f_b10f` | `EXT_color_buffer_float` | `rg11b10ufloat-renderable` (requested when the adapter offers it) |
| `rgb9e5` | never | never |

A name that is not a format at all is an invalid descriptor: `RenderDeviceError` with code `INVALID_RENDER_TARGET_FORMAT`, not a `RenderTargetFormatError`.

## Depth and depth-stencil formats, sampleable depth

three.js: `DepthTexture` with `DepthFormat` / `DepthStencilFormat` and a type.

```ts
import { createRenderTarget } from "@aura3d/engine/renderer";
import type { Renderer } from "@aura3d/engine/renderer";

function shadowTarget(renderer: Renderer) {
  // depth: "texture" makes the depth sampleable afterwards through target.depthTexture.
  return createRenderTarget(renderer, { width: 1024, height: 1024, depth: "texture", depthFormat: "depth32f" });
}
```

`depthFormat` is one of `depth16`, `depth24`, `depth32f`, `depth24-stencil8` (the default storage) and `depth32f-stencil8`. On WebGPU `depth32f-stencil8` needs the `depth32float-stencil8` feature and throws `RenderTargetFormatError` without it.

Verified on both back ends: with each format the depth test keeps the nearer of two surfaces, and a later pass that samples the depth texture reads 0.25 for a surface drawn at depth 0.25 (0.2500038 with `depth16`).

## Reading pixels back

three.js: `readRenderTargetPixels`, `readRenderTargetPixelsAsync`.

```ts
import { createRenderTarget, readRenderTargetPixels, readRenderTargetPixelsSync } from "@aura3d/engine/renderer";
import type { Renderer, RenderSource } from "@aura3d/engine/renderer";

async function brightest(renderer: Renderer, scene: RenderSource): Promise<number> {
  const hdr = createRenderTarget(renderer, { width: 64, height: 64, format: "rgba16f" });
  try {
    renderer.render({ source: scene, target: hdr });
    const pixels = await readRenderTargetPixels(renderer, hdr); // Float32Array, values above 1 kept
    let max = 0;
    for (const value of pixels) max = Math.max(max, value);
    return max;
  } finally {
    hdr.dispose();
  }
}

function centreByte(renderer: Renderer, scene: RenderSource): number {
  const target = createRenderTarget(renderer, { width: 64, height: 64 });
  try {
    renderer.render({ source: scene, target });
    return readRenderTargetPixelsSync(renderer, target, { x: 32, y: 32, width: 1, height: 1 })[0]!; // WebGL2 only
  } finally {
    target.dispose();
  }
}
```

Both return four channels per pixel, rows bottom to top, in the format's own number type: `Uint8Array` for 8-bit normalized formats (an sRGB target returns the encoded bytes), `Float32Array` for float formats and `rgb10a2`, `Uint32Array` or `Int32Array` with exact values for integer formats. A channel the format does not store reads 0, and alpha reads 1 (255 for 8-bit formats). Options: `x`, `y`, `width`, `height`, `attachment`, `signal`.

`readRenderTargetPixels` does not block: WebGL2 copies into a pixel-pack buffer and fetches it after a fence, WebGPU maps a buffer. `readRenderTargetPixelsSync` exists on WebGL2 only. WebGPU has no blocking readback, so it throws `RENDER_TARGET_SYNC_READBACK_UNSUPPORTED` there.

## Resizing a target

three.js: `renderTarget.setSize(width, height)`.

```ts
import { createRenderTarget, resizeRenderTarget } from "@aura3d/engine/renderer";
import type { Renderer } from "@aura3d/engine/renderer";

function mirrorFor(renderer: Renderer, canvas: HTMLCanvasElement) {
  let mirror = createRenderTarget(renderer, { width: canvas.width, height: canvas.height, format: "rgba16f", depth: "texture" });
  new ResizeObserver(() => {
    mirror = resizeRenderTarget(renderer, mirror, canvas.width, canvas.height);
  }).observe(canvas);
  return () => mirror;
}
```

GPU storage has a fixed size, so `resizeRenderTarget` allocates a new target from the descriptor the old one was created with, disposes the old one and returns the new one. Keep the returned handle and bind its `colorTexture` where the old one was sampled. Contents are not copied. This differs from three.js, where the same object is resized in place.

## Data textures in every format

three.js: `DataTexture`, `DataArrayTexture`, `Data3DTexture` with a format and type.

```ts
import { texture } from "@aura3d/engine";
import { packRGB10A2 } from "@aura3d/engine/renderer";

// Two channel half float: a flow map.
const flow = texture.data({ width: 64, height: 64, format: "rg16f", data: new Uint16Array(64 * 64 * 2) });

// A real single channel texture (one byte per texel).
const mask = texture.data({ width: 256, height: 256, format: "r8", expand: false, data: new Uint8Array(256 * 256) });

// Exact integers, read in a shader through usampler2D / texture_2d<u32>.
const ids = texture.data({ width: 16, height: 16, format: "r32ui", data: new Uint32Array(256) });

// Packed formats take one Uint32Array word per texel.
const tenBit = texture.data({ width: 1, height: 1, format: "rgb10a2", data: new Uint32Array([packRGB10A2(1, 0.5, 0, 1)]) });

// Array and 3D textures accept the same formats.
const layers = texture.dataArray({ width: 32, height: 32, depth: 4, format: "rg8", data: new Uint8Array(32 * 32 * 4 * 2) });
const density = texture.data3d({ width: 32, height: 32, depth: 32, format: "r8", data: new Uint8Array(32 ** 3) });
```

Each format takes its own typed array: `Uint8Array` for 8-bit, `Uint16Array` half floats for `*16f` (build them with `texture.toHalfFloat`), `Float32Array` for `*32f`, `Int8Array` / `Int16Array` / `Int32Array` for signed integers, `Uint32Array` for 32-bit unsigned and for the packed formats. The wrong class or byte length throws `AuraRuntimeError` with code `unsupported-texture`.

`format: "r8"` without `expand: false` copies the channel into red, green and blue of an RGBA8 texture. Replace that copy with `handle.update(rgbaBytes)`. To edit the source array directly, use `expand: false`, mutate the array, then set `handle.needsUpdate = true`. Expanded RGB8 data also takes RGBA8 bytes when replaced.

Integer textures default to nearest filtering. Bind them to an integer sampler such as `usampler2D` or `isampler2D` in GLSL. In WGSL, declare the binding with `sampleType: "uint"` or `"sint"` and read with `textureLoad`. The `rgba8-srgb` format defaults to sRGB, and float cube faces default to linear.

Verified on both back ends: every texel uploaded in `r8`, `rg8`, `r16f`, `rg16f`, `rg32f`, `rgb10a2`, `r11f_g11f_b10f`, `rgb9e5`, `r8ui`, `rgba16ui`, `r32ui` (4000000000 exactly), `rgba8i` and `rg16i` is what a shader fetches, in 2D, array and 3D textures. `tests/browser/parity-data-texture-map.spec.ts` uses `r8`, `rg8`, `r16f`, `rg16f`, `rgb10a2` and `r11f_g11f_b10f` textures as the colour map of an ordinary material.

## Partial updates

three.js: `texture.updateRanges`, `renderer.copyTextureToTexture` from a CPU source.

```ts
import { texture } from "@aura3d/engine";

const heat = texture.data({ width: 256, height: 256, format: "r8", expand: false, data: new Uint8Array(256 * 256) });

// One 16 x 16 tile changed. WebGL2 uploads only those 256 bytes on the next frame.
heat.update(new Uint8Array(16 * 16).fill(255), { x: 32, y: 64, width: 16, height: 16 });

// An array texture names the layer; a 3D texture takes a box.
const layers = texture.dataArray({ width: 32, height: 32, depth: 4, format: "rg8", data: new Uint8Array(32 * 32 * 4 * 2) });
layers.update(new Uint8Array(8 * 8 * 2), { x: 0, y: 0, width: 8, height: 8, layer: 2 });
```

`update(data, region?)` works on `texture.data`, `texture.dataArray` and `texture.data3d` textures without authored mip levels. Canvas, video, compressed and cube textures throw `unsupported-texture`.

Verified on both back ends: after an update of two texels, those two hold the new values and the other four are unchanged, for `r8`, `rg16f` and `r32ui`. Upload size, measured by counting the bytes handed to the driver: WebGL2 uploads the rectangle alone (256 bytes for a 16 x 16 region of a 64 x 64 `r8` texture, against 4096 for the first upload). WebGPU gives the same pixels but uploads the whole level again; it does not use the region yet.

## Texture helpers

three.js: `TextureUtils.contain / cover / fill / getByteLength`, `DataUtils.toHalfFloat / fromHalfFloat`, `ImageUtils.getDataURL / sRGBToLinear`.

```ts
import { texture } from "@aura3d/engine";

const photo = texture.canvas({ canvas: document.querySelector("canvas")! });
texture.cover(photo, 1);        // fill a square surface, cropping the long side (CSS object-fit: cover)
texture.contain(photo, 16 / 9); // show the whole image on a 16:9 surface (object-fit: contain)
texture.fill(photo);            // back to the identity transform

texture.byteLength(256, 256, "rgba16f");         // 524288
texture.byteLength(255, 255, "bc7-rgba-unorm");  // 65536: 64 x 64 blocks of 16 bytes

const half = new Uint16Array([4.5, 0.25, 0, 1].map(texture.toHalfFloat));
texture.fromHalfFloat(half[0]!); // 4.5

const pixels = { width: 2, height: 1, data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]) };
const url = texture.toDataURL(pixels);          // "data:image/png;base64,..."
const linear = texture.srgbToLinear(pixels);    // a new { width, height, data } of the same array type
const encoded = texture.linearToSrgb(linear);
const linearCanvas = texture.srgbToLinear(document.querySelector("canvas")!); // an image or canvas gives a new canvas
```

`contain` and `cover` set the handle's `repeat` and `offset` and clear `rotation` and `center`. With `contain`, the bars beside the image sample outside 0..1, so keep the default clamped wrap. Verified in a browser on both back ends: a 4 x 1 strip (red, green, blue, white) on a square quad shows red and white at its outer eighths when stretched, and green and blue after `texture.cover(strip, 1)`.

## Prefiltered environments (PMREM)

three.js: `PMREMGenerator.fromEquirectangular / fromCubemap / fromScene`, `scene.environment = result.texture`.

```ts
import { createAuraApp, environments, material, primitives, scene } from "@aura3d/engine";

// A 64 x 32 equirect: dim grey with one bright band near the top (a strip light).
const width = 64, height = 32;
const data = new Float32Array(width * height * 3).fill(0.05);
for (let x = 0; x < width; x += 1) data.set([0.9, 0.9, 0.9], (8 * width + x) * 3);

const pmrem = environments.pmrem();
const studio = pmrem.fromEquirectangular({ width, height, data }, { faceSize: 128 });
pmrem.dispose(); // the environment stays valid until its own dispose()

const app = createAuraApp(document.querySelector("canvas")!, {
  scene: scene()
    .add(environments.prefiltered(studio, { intensity: 1.2 }))
    .add(primitives.sphere({ material: material.pbr({ color: "#ffffff", metallic: 1, roughness: 0.25 }) }))
});
// After the scene is unmounted: studio.dispose();
```

Use plain float data (`{ width, height, data }` for an equirect, `{ faceSize, faces }` for a cube), or a `texture.data` or `texture.cube` handle with linear `rgba16f` or `rgba32f` texels. Plain equirectangular data starts with the top row (+Y). Equirectangular texture handles use their usual bottom-first row order, so a Radiance HDR handle from `texture.load()` can go directly into `fromEquirectangular()` and retain its orientation and values above 1. Capture a scene through a renderer.

```ts
import { createPmremGenerator } from "@aura3d/engine/renderer";
import type { Renderer, RenderSource } from "@aura3d/engine/renderer";

async function captureRoom(renderer: Renderer, room: RenderSource) {
  const pmrem = createPmremGenerator();
  // fromSceneAsync works on both back ends; fromScene blocks and needs WebGL2.
  return pmrem.fromSceneAsync(renderer, room, { faceSize: 128, position: [0, 1.6, 0], near: 0.1, far: 50 });
}
```

The result (`PrefilteredEnvironment`) carries `texture` (an `rgba16f` cube with `mipCount` levels), `roughnessOfMip(level)`, `mipOfRoughness(roughness)`, `readMip(level)` and `dispose()`. The caller owns it: a scene never disposes it. Disposing it while a scene still names it makes that scene fall back to the neutral room on its next frame. `environments.prefiltered(environment, options)` takes `intensity`, `diffuseIntensity`, `specularIntensity`, `rotation` and `background` (off by default).

The prefilter is the same GGX importance-sampled integration the engine uses for its own environments. It runs on the CPU, so there is no shader to warm up (three's `compileEquirectangularShader` has no counterpart and none is needed) and the result is identical on WebGL2 and WebGPU. The cost grows with the face size and the sample count, and it runs on the calling thread: build an environment once, not per frame. No timing was measured for this page.

Verified, unit test: for one light on a dark sky at face size 128, the four mips have roughness 0, 0.184, 0.423 and 1, variance 4.10, 1.58, 0.18 and 0.026, and the light's lobe half-angle is 6.0, 6.7, 14.8 and 32.9 degrees. Verified, rendered on both back ends, for a metal sphere lit only by a strip light (linear 0.9) on a dim sky (linear 0.05): at roughness 0.05 the brightest reflection is 227 of 255 and it is 4 pixel rows high; at roughness 0.45 it is 126 and 55 rows; at roughness 1 it is 105 and 56 rows. `intensity: 0.5` gives 167. A constant environment (linear 0.5) reflects as one value everywhere, 187 on WebGL2 and 188 on WebGPU. With `background: true` the pixels beside the sphere show the sky (64 on WebGL2, 63 on WebGPU). Without it they keep the scene background, which reads 0 on WebGL2 and 6 on WebGPU for a black `scene().background("#000000")`. The same 0 and 6 appear in the case with `environments.none()`, so the environment does not cause that difference; whether it predates this work was not measured. On WebGL2, `fromScene` and `fromSceneAsync` capture an emissive box as `[3, 1.5, 0.75]` on the face that looks at it and 0 on the others. On WebGPU `fromSceneAsync` runs and returns an environment, but its captured radiance is not verified (see "Not verified").

## Forcing a context loss

three.js: `renderer.forceContextLoss()`, `renderer.forceContextRestore()`.

```ts
import { createAuraApp, primitives, scene } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
app.onDeviceLost(() => console.log("lost: pause gameplay, show an overlay"));
app.onDeviceRestored(() => console.log("restored: the scene is mounted again"));

async function loseAndRestore(): Promise<void> {
  await app.ready();
  const support = app.contextLossSupport?.(); // { loss, restore, method }
  if (!support?.loss) return;
  const restored = new Promise<void>((resolve) => { app.onDeviceRestored(() => resolve()); });
  app.forceContextLoss?.();
  await new Promise((resolve) => setTimeout(resolve, 100));
  if (support.restore) app.forceContextRestore?.(); // WebGL2; a WebGPU app recovers by itself
  await restored;
}
void loseAndRestore();
```

`Renderer` has the same three methods (`forceContextLoss`, `forceContextRestore`, `contextLossSupport`). The behaviour per back end:

| | WebGL2 | WebGPU |
|---|---|---|
| How the loss is produced | `WEBGL_lose_context`: the browser dispatches the real `webglcontextlost` event | the owned `GPUDevice` is destroyed, which resolves `GPUDevice.lost` |
| `forceContextRestore()` | restores the context; the engine then mounts the scene again | not possible: throws `context-restore-unsupported` |
| Recovery | after the restore | the app mounts a replacement device on its own, then calls the `onDeviceRestored` handlers |

`forceContextLoss()` returns false before the renderer has mounted and while the context is already lost. `forceContextRestore()` refuses, with `CONTEXT_RESTORE_NOT_FORCED`, a loss this API did not cause: the browser restores a real loss on its own schedule.

Verified on both back ends: the scene renders green before the loss, `onDeviceLost` runs, `deviceLost()` is true, a frame stepped while lost does not throw, the scene renders green again after recovery, and a new red scene mounted afterwards renders red. On WebGL2 a second loss and restore also recovers, and the canvas saw two `webglcontextlost` and two `webglcontextrestored` events.

## Shader error callback

three.js: `renderer.debug.onShaderError`.

```ts
import { createAuraApp, material, primitives, scene } from "@aura3d/engine";

const broken = material.custom({ glsl: { fragment: "out vec4 outColor; void main() { outColor = vec4(undefinedName, 1.0); }" } });
const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box({ material: broken })) });
app.onShaderError?.((failure) => {
  console.warn(`${failure.code} in "${failure.material}" (${failure.stage}): ${failure.message}`);
});
```

The callback runs once per failing shader and stage, with a stable `code` (`CUSTOM_SHADER_COMPILE_FAILED`, `CUSTOM_SHADER_LINK_FAILED` or `CUSTOM_SHADER_WGSL_MISSING`), the material name, the stage, the driver log and the offending source lines. The failed item is skipped and every other draw continues, as before. It can be registered before the renderer has mounted. A renderer that no app owns reports through `onShaderFailure` from `@aura3d/engine/renderer`.

Verified: on WebGL2 a material with an undeclared identifier calls back once with `CUSTOM_SHADER_COMPILE_FAILED`, stage `fragment`, two source locations, and the healthy quad beside it still renders. On WebGPU a material with no WGSL program calls back once over three frames with `CUSTOM_SHADER_WGSL_MISSING`.

Known gap on WebGPU: a WGSL stage that is present but does not compile is not reported. The browser reports it asynchronously, the engine records no failure, and the invalid pipeline voids that frame's command buffer, so the other draws of that frame are lost too.

## Availability checks

three.js: `WebGL.isWebGL2Available()`, `WebGL.getWebGL2ErrorMessage()`, `WebGPU.isAvailable()`, `WebGPU.getErrorMessage()`.

```ts
import { getWebGL2ErrorMessage, getWebGPUErrorMessage, isWebGL2Available, requestWebGPUAvailability } from "@aura3d/engine/renderer";

async function guard(stage: HTMLElement): Promise<"webgpu" | "webgl2" | null> {
  if (await requestWebGPUAvailability()) return "webgpu";
  if (isWebGL2Available()) return "webgl2";
  stage.replaceChildren(getWebGL2ErrorMessage());
  return null;
}
void guard(document.body).then((backend) => { if (backend === null) document.body.append(getWebGPUErrorMessage()); });
```

These need no renderer. `isWebGL2Available()` creates a 1 x 1 scratch canvas, asks for a context and releases it at once, so calling it repeatedly does not use up the page's WebGL contexts (verified with 20 calls). `isWebGPUAvailable()` reports whether `navigator.gpu` exists; `requestWebGPUAvailability()` also asks for an adapter, which is the definite answer. The message functions return a `div` with `role="alert"`, an explanation and a link; `WEBGL2_ERROR_TEXT` and `WEBGPU_ERROR_TEXT` hold the text for a console or a custom dialog.

## Not verified

- Hardware GPUs. Every rendered result above is from SwiftShader.
- `fromSceneAsync` on WebGPU: the call succeeds, but the captured radiance was not checked. The check draws a low-level `PBRMaterial` through a bare `Renderer`, and on software WebGPU that draw produces black pixels with or without this work.
- Scene materials drawing into the new formats on WebGPU through a bare `Renderer`, for the same reason. The format checks draw with their own shaders.
- A context lost by the browser itself (driver reset, memory pressure). The forced loss uses the browser's own mechanism on WebGL2, and a destroyed device on WebGPU.
