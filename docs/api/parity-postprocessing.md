# Post-processing: three.js r187 parity additions

This page documents the post-processing capabilities added for three.js r187 parity. The simple path is unchanged:
add `effects.*` nodes to the scene. The additions here are for apps that write their own passes.

Evidence for every claim on this page is a unit test under `tests/unit/post/` and a rendered check in
`tests/browser/parity-post.spec.ts` (WebGL2) and `tests/browser/parity-post-webgpu.spec.ts` (WebGPU). Both rendered
checks ran on a software renderer (SwiftShader). They show that the shaders compile and draw the expected pixels;
they are not evidence for a hardware GPU.

## Custom shader pass

`effects.shaderPass(options)` builds a full-screen pass and `app.post.addPostPass(pass)` (or `app.addPostPass(pass)`)
registers it. The call returns a function that removes the pass. `app.post` is typed as optional because an app can
be created without the post surface, hence the `?.` in the examples.

The fragment is the body of a GLSL ES 3.00 fragment shader: your own uniforms and a `void main()`. The engine
supplies these names, so do not declare `#version` or `precision`:

| Name | Type | Meaning |
| --- | --- | --- |
| `u_color` | `sampler2D` | Output of the previous pass |
| `u_depthLinear` | `sampler2D` | Linear view depth in `.r`, in world units. Needs `inputs: ["color", "depth"]` |
| `u_velocity`, `u_normal`, `u_reactive` | `sampler2D` | WebGL2 HDR anchors only. See the input table below |
| `u_texelSize` | `vec2` | `1 / width`, `1 / height` of the pass target |
| `u_time` | `float` | Seconds |
| `v_uv` | `vec2` | 0 to 1, origin at the bottom left |
| `outColor` | `vec4` | The pass output |

```ts
import { createAuraApp, effects, scene } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene() });
await app.ready();

const remove = app.post?.addPostPass(effects.shaderPass({
  name: "invert",
  insertAt: "after-tonemap",
  glsl: `
    uniform float u_amount;
    void main() {
      vec4 c = texture(u_color, v_uv);
      outColor = vec4(mix(c.rgb, 1.0 - c.rgb, u_amount), c.a);
    }`,
  uniforms: { u_amount: 1 }
}));

app.post?.setPassUniform?.("invert", "u_amount", 0.5); // change a uniform, no shader rebuild
remove?.();                                            // take the pass out of the chain
```

`insertAt` is one of `after-depth`, `before-taa`, `after-taa`, `before-tonemap` (linear HDR, `rgba16f` target) or
`after-tonemap` (display-referred, `rgba8` target). `order` sorts passes that share an anchor. `enabled: false`
keeps the pass registered and skips it.

On a Display-P3 canvas (`output.outputColorSpace: "display-p3"`) an `after-tonemap` pass reads and writes P3-encoded
colours, on WebGL2 and WebGPU alike.

Cost: one full-screen draw and one pooled render target of the frame size per enabled pass.

### Texture uniforms

A pass can sample textures the app supplies. Declare a `sampler2D` (or `sampler3D`) uniform in the fragment and
name the texture after it in `textures`:

```ts
import { createAuraApp, effects, scene, texture } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene() });

// Row 0 of the data is the bottom row of the texture.
const quadrants = texture.data({ width: 2, height: 2, data: new Uint8Array([
  255, 0, 0, 255,   0, 255, 0, 255,
  0, 0, 255, 255,   255, 255, 0, 255
]) });

app.post?.addPostPass(effects.shaderPass({
  name: "tint-by-texture",
  insertAt: "after-tonemap",
  glsl: `
    uniform sampler2D u_tex;
    void main() {
      outColor = vec4(texture(u_color, v_uv).rgb * texture(u_tex, v_uv).rgb, 1.0);
    }`,
  textures: { u_tex: quadrants }
}));

// Replace the texture later. Pass null to remove it.
app.post?.setPassTexture?.("tint-by-texture", "u_tex", texture.data({ width: 1, height: 1, data: new Uint8Array([255, 0, 255, 255]) }));
```

Rules:

- Any live texture handle works: `texture.data`, `texture.canvas`, `texture.video`, a loaded texture, a 3D texture
  (declare `sampler3D`).
- Pass textures are sampled with linear filtering and clamp-to-edge on both back ends, whatever the texture's own
  sampler settings. Use `texelFetch` for exact texels and `fract(uv)` for wrapping.
- A pass may bind up to 8 textures.
- If a texture is disposed, missing, or of the wrong dimension, the pass is skipped for that frame, the frame passes
  through unchanged, and `app.diagnostics().post.skipped` lists
  `POSTPROCESS_INPUT_UNAVAILABLE:<pass id>:texture:<uniform name>`.

Rendered check (64x64 white frame, the 2x2 texture above): the four quadrants read red, green, blue and yellow on
both back ends; after `setPassTexture` the whole frame reads `255, 0, 255`.

### One source for both back ends (automatic WGSL)

WebGPU needs WGSL. A pass that supplies only GLSL now runs on WebGPU through WGSL the engine generates from that
GLSL, so one source covers both back ends. Before this change such a pass was skipped on WebGPU with
`WGSL_PROGRAM_MISSING`.

```ts
import { createAuraApp, effects, scene } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene() });

// No wgsl field. The same source runs on WebGL2 and on WebGPU.
app.post?.addPostPass(effects.shaderPass({
  name: "weighted-blur",
  insertAt: "after-tonemap",
  glsl: `
    uniform vec3 u_tint;
    const float WEIGHTS[3] = float[3](0.25, 0.5, 0.25);
    void main() {
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 3; i++) {
        acc += texture(u_color, v_uv + u_texelSize * vec2(float(i - 1), 0.0)).rgb * WEIGHTS[i];
      }
      outColor = vec4(acc * u_tint, 1.0);
    }`,
  uniforms: { u_tint: [1, 0.5, 0.25] }
}));
```

What the generator covers: scalar, vector and matrix types, arrays, `const`, functions (overloads, `out` and
`inout` parameters, sampler parameters), `if`, `for`, `while`, `do`, the ternary operator, swizzle assignment,
`#define` (object-like and function-like), `texture`, `textureLod`, `texelFetch`, `textureSize`, and the common
built-in functions.

What it rejects: `struct`, `switch`, `#if` / `#ifdef`, the comma operator, and matrix or array uniforms. A pass
that uses one of these is skipped on WebGPU with `WGSL_PROGRAM_MISSING:<pass id>` and one console warning that
names the construct. Supply `wgsl` for such a pass; an authored `wgsl` always wins over the generated one.

How it behaves:

- The generated module is compiled and checked once per source, asynchronously. Until the check finishes the pass
  is skipped. See "When a pass starts drawing" below.
- `v_uv` and `gl_FragCoord` keep their GLSL orientation (origin at the bottom left) on WebGPU.
- Uniforms are matched by name, so the order of the `uniforms` record does not matter.
- `int`, `uint`, `bool` and `ivec` uniforms work on both back ends. On WebGL2 they were previously set with a
  float call, which the driver rejects, so such a uniform stayed 0.

For tools, `@aura3d/rendering` exports the generator's building blocks from
`packages/rendering/src/post/PostGlslToWgsl.ts`: `translatePostFragmentToWgsl(glsl)` returns the WGSL, the uniform
slots and the texture bindings, and `packPostWgslUniforms` fills the uniform buffer.

### When a pass starts drawing

On WebGL2 a pass draws in the first frame after it is added.

On WebGPU a pass that supplies GLSL only draws once its generated WGSL has been checked. The check starts when the
pass is added and finishes asynchronously, so frames drawn in between do not have the pass. Each such frame lists
`WGSL_TRANSLATION_PENDING:<pass id>` in `app.diagnostics().post.skipped`, and the image is the frame without that
pass (later passes still run). Measured on the software adapter, with an app that stepped 8 frames immediately
after `addPostPass` and never yielded: all 8 frames lacked the pass.

Two ways to never show a frame without the pass:

- Add passes and chains before you await `app.ready()`. `app.ready()` waits for the checks of every pass added
  before it is awaited.
- For passes added later, await `app.post.whenReady()` before the frame that must include them.

```ts
import { createAuraApp, effects, scene } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene(), autoStart: false });
await app.ready();

app.post?.addPostPass(effects.shaderPass({
  name: "invert",
  insertAt: "after-tonemap",
  glsl: "void main() { outColor = vec4(1.0 - texture(u_color, v_uv).rgb, 1.0); }"
}));
await app.post?.whenReady?.(); // resolves at once on WebGL2
app.step(1 / 60);              // this frame has the pass on both back ends
```

`whenReady()` never rejects. A pass whose generated WGSL fails to compile is reported as
`WGSL_PROGRAM_MISSING:<pass id>` afterwards. It waits at most 20 seconds for a check that never settles, and stops
waiting for a device that is disposed or lost. An app that animates continuously and can accept the effect appearing
a few frames late does not need to call it.

### Inputs available to a custom pass

| Input | WebGL2 | WebGPU |
| --- | --- | --- |
| `color` | yes | yes |
| `depth` (`u_depthLinear`) | yes, all anchors | yes, all anchors (generated WGSL binds it; authored WGSL reads `@binding(3)`) |
| App textures (`textures`) | yes | yes |
| `velocity`, `normal`, `reactive` | HDR anchors | no: the pass is skipped with `POSTPROCESS_INPUT_UNAVAILABLE` |

Rendered check for `depth`: a quad 2 units from the camera and one 5 units away, with the pass writing
`depth / 10`, read 51 and 128 on both back ends.

## Composable chain

A chain is an ordered list of passes that the app builds and edits while it runs. Each pass reads the output of the
pass before it. `effects.*` nodes on the scene stay the simple path and keep working beside a chain: the chain runs
at one anchor of the built-in stage order, so built-in effects before that anchor feed it and built-in effects after
it read its result.

```ts
import { createAuraApp, effects, scene } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene() });

const chain = app.post?.addChain?.(effects.chain({
  name: "fx",
  insertAt: "after-tonemap",
  passes: [
    effects.pass.colorCorrection({ contrast: 0.1, saturation: 1.1 }),
    effects.shaderPass({ name: "swap", glsl: "void main() { outColor = texture(u_color, v_uv).bgra; }" }),
    effects.pass.sharpen({ strength: 0.5 })
  ]
}));
await app.ready(); // waits for the chain's passes on WebGPU

chain?.setEnabled("swap", false);                                   // skip one pass
chain?.insert(effects.pass.rgbShift({ amount: 0.004 }), { after: "color-correction" });
chain?.setUniform("rgb-shift", "u_amount", 0.008);                  // no shader rebuild
chain?.move("sharpen", { index: 0 });
chain?.remove("swap");
chain?.setChainEnabled(false);                                      // skip the whole chain
chain?.dispose();                                                   // remove it from the app
```

| three.js EffectComposer | Aura3D |
| --- | --- |
| `composer.addPass(pass)`, `insertPass(pass, index)`, `removePass(pass)` | `effects.chain({ passes })`, `chain.insert(pass, { before, after, index })`, `chain.remove(name)`, `chain.move(name, position)` |
| `pass.enabled` | `chain.setEnabled(name, enabled)`, `chain.setChainEnabled(enabled)`, `enabled: false` on a pass |
| `pass.renderToScreen` | Not needed: the last enabled pass of the chain that hands its output on is what the stages after the chain (and the canvas) receive |
| `pass.needsSwap = false` | `swap: false` on a pass |
| `readBuffer`, `writeBuffer` | `source` (read a saved output as the colour input), `reads` (extra samplers), `saveAs` (keep the output under a name) |
| `SavePass` | `effects.pass.save({ as })` |
| `TexturePass` | `effects.pass.texture({ texture })` |
| `MaskPass`, `ClearMaskPass` | `mask` on a pass: a texture or a saved output, with `invert` and `opacity` |
| `composer.setSize`, `setPixelRatio` | Automatic: targets follow the frame size. `scale` on a pass renders it at a fraction of the frame |
| `ShaderPass(shader)` | `effects.shaderPass({ glsl, uniforms, textures })` |
| A pass that writes a `WebGLRenderTarget` with `count` attachments | `outputs` on a pass |

A chain uses the anchor authored by its passes or the chain's `insertAt` option. Those anchors must agree.
A chain with no authored anchor runs at `after-tonemap`, where colour is display-referred in 0 to 1 and targets are `rgba8`.
Use `insertAt: "before-tonemap"` (or an earlier anchor) for linear HDR passes on `rgba16f` targets.
`effects.pass.toneMap()` already specifies `before-tonemap`. A chain keeps its resolved anchor when edited at runtime.

### Saved buffers, side buffers and masks

```ts
import { effects, texture } from "@aura3d/engine";

const maskTexture = texture.data({ width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 0, 0, 0, 255]) });

const chain = effects.chain({ name: "glow", passes: [
  // Keep the frame as it is now. The next pass still reads the frame.
  effects.pass.save({ as: "scene" }),
  // Write into a side buffer and leave the frame alone (swap: false).
  effects.shaderPass({
    name: "bright", saveAs: "bright", swap: false, scale: 0.5,
    glsl: "void main() { vec3 c = texture(u_color, v_uv).rgb; outColor = vec4(c * step(0.8, max(c.r, max(c.g, c.b))), 1.0); }"
  }),
  // Read a saved output as the colour input, and another one as an extra sampler.
  effects.shaderPass({
    name: "add", source: "scene", reads: { u_bright: "bright" },
    glsl: "uniform sampler2D u_bright; void main() { outColor = texture(u_color, v_uv) + texture(u_bright, v_uv); }"
  }),
  // Apply a pass only where a mask is set: here the left half of the frame.
  effects.pass.greyscale({ mask: { texture: maskTexture } })
] });
```

Rules:

- A saved output lives for one frame and is visible only to later passes of the same chain. Chain creation and
  runtime edits reject a read if the chain declares that buffer but no earlier pass writes it. If a buffer isn't
  saved during a frame (for example, because its writer is disabled), the reader is skipped, and `post.skipped` lists
  `POSTPROCESS_INPUT_UNAVAILABLE:<pass id>:buffer:<name>`.
- `mask` blends the pass output over the pass input by the mask's red channel. It needs a pass without an authored
  `wgsl` fragment.
- The last pass that hands its output on must be full size. `addChain` throws if it has a `scale`; end the chain
  with `effects.pass.copy()` in that case.

Cost of a chain: one full-screen draw per enabled pass, and one pooled render target per pass at the frame size
times its `scale`. Targets of passes that do not save their output are reused within the frame. Saved outputs are
held until the chain's last pass.

Rendered checks (64x64 frames, both back ends): two passes that multiply by 0.5 and by (1, 0.5, 0.25) give
128, 64, 32; with the first one disabled 255, 128, 64; a chain after the built-in `effects.pixelation` tints the
pixelated frame; a frame saved before a 16-pixel box blur and read back afterwards has its hard edge again; a
half-size pass followed by `copy` reaches the canvas at full size; the chain keeps working after the canvas is
resized from 64x64 to 96x48.

## Passes with several outputs (multiple render targets)

A pass can write up to 4 colour outputs in one draw. List the extra ones in `outputs`; the fragment writes
`outColor` and declares one `layout(location = N) out vec4 name;` per extra output, in the listed order from
location 1. Every output of such a pass is a side buffer: `outColor` is kept under `saveAs`, each extra output under
its own name, and the next pass still reads what this pass read. Later passes sample them with `reads`, `source` or
`mask.buffer`.

```ts
import { createAuraApp, effects, scene } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene() });
app.post?.addChain?.(effects.chain({ name: "split", passes: [
  effects.shaderPass({
    name: "separate",
    saveAs: "warm",
    outputs: ["cool", { name: "luma", format: "rgba8" }],
    glsl: `
      layout(location = 1) out vec4 outCool;
      layout(location = 2) out vec4 outLuma;
      void main() {
        vec4 c = texture(u_color, v_uv);
        outColor = vec4(c.r, 0.0, 0.0, 1.0);
        outCool = vec4(0.0, 0.0, c.b, 1.0);
        outLuma = vec4(vec3(dot(c.rgb, vec3(0.2126, 0.7152, 0.0722))), 1.0);
      }`
  }),
  effects.shaderPass({
    name: "combine",
    reads: { u_warm: "warm", u_cool: "cool", u_luma: "luma" },
    glsl: `
      uniform sampler2D u_warm;
      uniform sampler2D u_cool;
      uniform sampler2D u_luma;
      void main() {
        outColor = vec4(texture(u_warm, v_uv).r, texture(u_luma, v_uv).g, texture(u_cool, v_uv).b, 1.0);
      }`
  })
] }));
await app.ready();
```

Rules:

- Each output's format defaults to the format of the pass's anchor (`rgba16f` before tone mapping, `rgba8` after).
  An output may name `rgba8` or `rgba16f` itself.
- The number of `layout(location = N) out` declarations with N of 1 or more must equal the number of entries in
  `outputs`. Otherwise the pass is skipped and `post.skipped` lists `POSTPROCESS_OUTPUTS_MISMATCH:<pass id>`.
- A pass with `outputs` cannot have a `mask`.
- Scene depth is an input of any pass (`inputs: ["color", "depth"]`, see the input table above). Scene normals and
  velocity are inputs on WebGL2 only.

Cost: one full-screen draw, and one render target with one colour attachment per output at the frame size times
the pass's `scale`. That target is kept per pass between frames (it is not pooled) and released when the pass has
not run for 24 post stages or its size or formats change.

Rendered check (64x64 white frame, both back ends): a pass that writes red on the left half to output 0, green on
the right half to output 1 and blue on the top half to output 2, read back by the next pass, gives 255, 0, 255 top
left, 0, 255, 255 top right, 255, 0, 0 bottom left and 0, 255, 0 bottom right. The same pass alone leaves the frame
white. At a linear HDR anchor an `rgba16f` output holds 2.0 and an `rgba8` output of the same pass clamps it to 1.0.

## SMAA

`effects.antiAlias({ mode: "smaa" })` runs a three-stage morphological anti-aliasing pass on both back ends. It is
also what the engine substitutes when multisampling is not possible: above 2.4 megapixels, or when temporal
anti-aliasing is requested and cannot run.

```ts
import { createAuraApp, effects, primitives, scene } from "@aura3d/engine";

const app = createAuraApp("#app", {
  scene: scene().add(primitives.box({ name: "box" })).add(effects.antiAlias({ mode: "smaa" }))
});
await app.ready();
```

The pass was repaired in this release. Before, it blended both pixels of every edge pair by the same amount,
which softened edges without moving them towards the shape's true outline. Now, for each stair-step run of an edge
it works out which pixel the true boundary crosses and how much of it the boundary cuts off, and blends only that
pixel by that amount. Corners of a shape and edges that lie on pixel boundaries are left sharp.

Measured on a white quad turned 20 degrees on black, 64x64, against the quad's exact coverage per pixel (mean
absolute error in linear light, lower is better):

| | Software WebGL2 | Software WebGPU |
| --- | --- | --- |
| No anti-aliasing | 8.65e-3 | 8.65e-3 |
| SMAA before the repair | 8.86e-3, and 100 pixels changed that the quad covers fully or not at all | not measured |
| SMAA now | 2.53e-3, 0 such pixels | 2.19e-3, 0 such pixels |
| 4x MSAA on the same scene | 3.80e-3 | 3.56e-3 |

Limits: it works from one colour sample per pixel, so it cannot know where inside a pixel a boundary crosses and
assumes the middle of each run; it searches eight pixels each way, so a slope shallower than about 1 in 17 is only
smoothed near its steps; it does not recover detail thinner than a pixel, which multisampling does. The MSAA
comparison above is one shape with four long straight edges and is not a general ranking.

Cost: 3 full-screen draws and 3 `rgba8` targets at the frame size (edges, weights, result), plus two small lookup
textures (81x1 and 256x1) created once. Unchanged by the repair.

`mode` is typed as `"auto" | "msaa" | "taa" | "smaa" | "fxaa" | "off"` (`AuraAntiAliasOptions`). Before this
release the type listed only `fxaa`, `taa` and `off`, although the engine already resolved all six.

Note on `mode: "fxaa"`: at a quality tier that can multisample (the default), an FXAA request is answered with 4x
MSAA and `app.diagnostics().post.antiAlias.reason` is `FXAA_OVERRIDDEN_BY_MSAA`. That is existing behaviour.

## Ready-made passes

`effects.pass.*` are passes to list in a chain. Each is one GLSL source that runs on both back ends. A pass costs
one full-screen draw and one render target unless the table says otherwise.

| Pass | What it does | three.js counterpart |
| --- | --- | --- |
| `copy()` | Copies the frame | `CopyShader` |
| `save({ as })` | Keeps the frame under a name | `SavePass` |
| `texture({ texture, opacity })` | Draws a texture over the frame by its alpha | `TexturePass` |
| `blend({ texture or buffer, mode, amount, opacity })` | Blends the frame with a second image: `mix`, `add`, `multiply`, `screen`, `difference`, `lighten`, `darken` | `BlendShader` |
| `blur({ radius, kernel, scale })` | Separable blur, `gaussian`, `box` or `triangle`. 2 passes; 3 with `scale` | `GaussianBlurNode`, `boxBlur`, `TriangleBlurShader`, `HorizontalBlurShader`, `VerticalBlurShader` |
| `hashBlur({ radius, samples })` | One-pass blur from random taps | `hashBlur` |
| `radialBlur({ center, strength, samples, decay, exposure })` | Blur towards a point | `radialBlur` |
| `bloom({ threshold, knee, intensity, radius, levels, tint })` | Bright extract, blurred levels at 1/2, 1/4, 1/8 size, composite. `2 + 2 * levels` passes | `BloomPass` |
| `sobel({ overlay, color, strength, threshold })` | Sobel edge strength, or an edge colour over the image | `SobelOperatorShader` |
| `freiChen({ ... })` | Frei-Chen edge measure (contrast independent) | `FreiChenShader` |
| `rgbShift({ amount, angle })` | Shifts red and blue apart along a direction | `RGBShiftShader` |
| `chromaticAberration({ strength, center, scale })` | Radial colour fringing | `ChromaticAberrationNode` |
| `sharpen({ strength })` | Unsharp mask clamped to the local range (no halo) | `SharpenNode` |
| `greyscale`, `sepia`, `technicolor`, `bleachBypass`, `colorify({ color })` | Colour filters, each with `amount` | `LuminosityShader`, `SepiaShader`, `TechnicolorShader`, `BleachBypassShader`, `ColorifyShader` |
| `colorCorrection({ exposure, slope, offset, power, powRgb, mulRgb, addRgb, brightness, contrast, hue, saturation })` | Colour correction in one pass | `ColorCorrectionShader`, `BrightnessContrastShader`, `HueSaturationShader`, `ExposureShader` |
| `film({ noise, scanlines, scanlineCount, grayscale, animate })` | Grain, scanlines, optional greyscale | `FilmPass` |
| `mirror({ side })`, `kaleidoscope({ sides, angle })` | Mirror and kaleidoscope | `MirrorShader`, `KaleidoShader` |
| `crt({ curvature, scanlines, scanlineCount, vignette, aberration })` | CRT monitor look | `CRT` |
| `lut({ texture, layout, size, intensity })` | Colour lookup table: a 3D texture, or a 2D strip of tiles | `LUTPass`, `Lut3DNode` |
| `toneMap({ glsl, uniforms })` | Your own tone-mapping operator, in linear HDR | `CustomToneMapping` |

```ts
import { createAuraApp, effects, scene, texture } from "@aura3d/engine";

// A 2x2x2 3D LUT that inverts colour: texel (r, g, b) holds (1 - r, 1 - g, 1 - b).
const data = new Uint8Array(32);
for (let b = 0; b < 2; b += 1) for (let g = 0; g < 2; g += 1) for (let r = 0; r < 2; r += 1) {
  data.set([(1 - r) * 255, (1 - g) * 255, (1 - b) * 255, 255], (b * 4 + g * 2 + r) * 4);
}
const lut = texture.data3d({ width: 2, height: 2, depth: 2, data });

const app = createAuraApp("#app", { scene: scene() });
app.post?.addChain?.(effects.chain({ name: "look", passes: [
  effects.pass.bloom({ threshold: 0.8, intensity: 1.2, radius: 6, levels: 2 }),
  effects.pass.lut({ texture: lut, intensity: 1 }),
  effects.pass.film({ noise: 0.2, scanlines: 0.15, scanlineCount: 240 })
] }));
await app.ready();
```

A custom tone-mapping operator replaces the built-in one, so switch that off:

```ts
import { createAuraApp, effects, scene } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene(), renderer: { output: { toneMapping: "none" } } });
app.post?.addChain?.(effects.chain({ name: "tone", insertAt: "before-tonemap", passes: [
  effects.pass.toneMap({ glsl: "vec3 toneMap(vec3 color) { return color / (1.0 + color); }" })
] }));
await app.ready();
```

Rendered checks (64x64 frames, software WebGL2 and software WebGPU, values from the WebGL2 run):

| Pass | Input | Measured |
| --- | --- | --- |
| `blur` gaussian, radius 6 | white 16 px square on black | 49 at 3 px outside the square (0 without), total energy within 3% |
| `blur` box, triangle, gaussian, radius 4 | step edge | 85, 61 and 56 two pixels past the edge: each kernel's own ramp |
| `bloom` | white square | source stays 255; 99 at 4 px outside, 4 at 16 px outside |
| `sobel` | white square | 255 on both sides of the edge, 0 inside and far outside |
| `freiChen` | white square, and a square of one fifth the contrast | 180 and 128 on the two sides of the edge for both |
| `rgbShift` 4 px | white square | red-only fringe on one side, blue-only on the other |
| `sharpen` after a blur | step edge | steepest step 185 against 103 without; no value outside the flat levels; a hard edge is unchanged |
| `greyscale` | red, green | 54 and 182 (luminance 0.2126 and 0.7152) |
| `sepia` | grey 128 | 173, 154, 120 |
| `colorCorrection` hue 120 degrees | red | 0, 255, 0 |
| `colorCorrection` slope, offset, power | grey 128 | 192, 154, 16 |
| `lut` (3D and strip) | red through an inverting LUT | 0, 255, 255 |
| `crt` curvature 0.3 | white frame | picture ends between x = 58 and x = 59 on the middle row; corners black |
| `film` 4 scanlines | white frame | 4 dark bands |
| `toneMap` Reinhard | linear 1.0 | 188 (0.5 after sRGB encoding) |

The software WebGPU adapter renders a `#000000` scene background as 6, 6, 6 before any post pass runs (measured on
a frame with no chain). That is an existing difference in the base frame, not in these passes, and it is why the
WebGPU values of the dark side of a test differ from the WebGL2 ones by a few units.

## SSR per-pixel material roughness and WebGPU TAA (6.1 source)

- **SSR per-pixel material guides:** built-in lit forward draws write per-pixel view normal, F0, metalness and roughness
  to two forward guide attachments (`a3d.ssrMaterialGuides`), consumed by both GLSL (`ssr.glsl.ts`) and WGSL (`ssr.wgsl.ts`)
  SSR shaders on single-sample and 4x MSAA targets (full reflection up to roughness 0.35, fading to 0 at 0.5). Custom
  materials can write the same guides by including `#include <a3d_ssr>` (`a3dWriteSsrMaterial` in GLSL/WGSL, or
  `a3dWriteSsrMaterialPbr` in WGSL; see [glsl-chunks.md](glsl-chunks.md)). When a frame has no material guides
  (deferred frames, splats, scalar volumes, or unguided custom-only scenes), S3 falls back to the frame-wide roughness
  hint and records `POST_SSR_MATERIAL_INPUTS_UNAVAILABLE` in `app.diagnostics().post.skipped`.
- **WebGPU TAA:** the native WebGPU temporal resolve runs for single-sample frames (`webgpuTaaEligible`) that are not
  `cpu-deterministic`. TAA is opt-in on `medium` and `high` and the default on `ultra`, on both backends, with exact velocity for rigid,
  instanced, skinned, morphed and batched objects. See [temporal anti-aliasing](../rendering/postprocess.md#temporal-anti-aliasing).
- **Verification boundary:** unit and mock/software tests cover these paths
  (`tests/unit/rendering/native-webgpu-ssr.test.ts`, `ssr-material-guides.test.ts`, `custom-ssr-guides-wgsl.test.ts`,
  `native-webgpu-taa-root.test.ts`), and the TAA cases were captured on a real Apple GPU on both backends.
