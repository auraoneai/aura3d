# s10-post: what changes for existing apps and games

## A custom post pass with GLSL only now runs on WebGPU

Before: a pass added with `effects.shaderPass({ glsl })` or `app.post.addPostPass({ fragment: { glsl } })` and no
`wgsl` was skipped on the WebGPU back end, and `diagnostics().post.skipped` listed `WGSL_PROGRAM_MISSING:<id>`.

After: the engine generates the WGSL from the GLSL, so the pass draws on WebGPU. An app that runs on WebGPU and
relied on such a pass being skipped will now see the pass's effect. This also applies to the engine's own
screen-feel pass (hit flash, chromatic kick, radial blur, vignette from the feel bus), which carried GLSL only.

Nothing changes on WebGL2, and nothing changes for a pass that supplies `wgsl`.

A pass whose GLSL uses `struct`, `switch`, `#if` or a matrix or array uniform is still skipped on WebGPU, now with
one console warning that names the construct. Supply `wgsl` for it.

## Integer and boolean uniforms of a custom pass now take their value on WebGL2

Before: `uniform int u_mode;` (also `uint`, `bool`, `ivec2..4`) in a custom pass stayed 0 on WebGL2 whatever the
`uniforms` record said, because the value was sent with a float call that the driver rejects.

After: the value is sent with the matching integer call. A pass that declared such a uniform and worked around it
will now see the authored value. Float, `vec2`, `vec3` and `vec4` uniforms are unchanged.

## A custom pass can sample app textures

Before: a pass could read only the engine's inputs.

```ts
// Workaround: bake the image into the scene, or skip the effect.
```

After:

```ts
import { createAuraApp, effects, scene, texture } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene() });
const dirtTexture = texture.data({ width: 1, height: 1, data: new Uint8Array([40, 40, 40, 255]) });
const otherTexture = texture.data({ width: 1, height: 1, data: new Uint8Array([90, 60, 30, 255]) });

app.post?.addPostPass(effects.shaderPass({
  name: "dirt",
  glsl: "uniform sampler2D u_dirt; void main() { outColor = texture(u_color, v_uv) + texture(u_dirt, v_uv) * 0.2; }",
  textures: { u_dirt: dirtTexture }
}));
app.post?.setPassTexture?.("dirt", "u_dirt", otherTexture);
```

## SMAA edges look different (sharper, and closer to the true outline)

This changes pixels for an existing app in three cases: it asks for `effects.antiAlias({ mode: "smaa" })`; it
renders more than 2.4 megapixels, where the engine uses SMAA because multisampling is blocked; or it asks for
temporal anti-aliasing and the engine falls back to SMAA.

Before: both pixels on either side of every edge were blended by the same amount. Edges looked soft, and pixels
next to an edge changed colour even where the shape covered them fully or not at all.

After: only the pixel the true boundary crosses is blended, by the share of it the boundary cuts off. Slanted
edges are smoother and closer to the real outline; corners and edges on pixel boundaries stay sharp. On the test
shape the mean error against true coverage fell from 8.86e-3 to 2.53e-3 (software WebGL2).

`effects.antiAlias({ mode })` is now typed with every mode the engine resolves (`"smaa"`, `"msaa"` and `"auto"`
as well as `"fxaa"`, `"taa"` and `"off"`). Before, `mode: "smaa"` worked at runtime and needed a type cast in
TypeScript:

```ts
import { effects, scene } from "@aura3d/engine";

// Before: scene().add(effects.antiAlias({ mode: "smaa" as never }));
scene().add(effects.antiAlias({ mode: "smaa" }));
```

No other code change is needed. A game that tuned its look around the old softness, or a screenshot test with stored
images of an SMAA frame, will see a difference along edges and should refresh its reference images. Apps that use
MSAA, FXAA or TAA are unaffected.

## On WebGPU, wait for a pass before the frame that must show it

A GLSL-only custom pass draws on WebGPU only after its generated WGSL has been checked, which finishes
asynchronously after the pass is added. Frames drawn before that do not have the pass and list
`WGSL_TRANSLATION_PENDING:<pass id>` in `app.diagnostics().post.skipped`. On the software adapter, an app that drew
8 frames immediately after `addPostPass` without yielding had no pass in any of them.

`app.ready()` now also waits for the passes added before it is awaited, so an app that adds its passes first and
then awaits `app.ready()` needs no change. An app that adds a pass later and takes a screenshot, records a video
frame or compares pixels right away should wait first:

Before:

```ts
import { createAuraApp, effects, scene } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene(), autoStart: false });
await app.ready();
app.post?.addPostPass(effects.shaderPass({ name: "invert", glsl: "void main() { outColor = vec4(1.0 - texture(u_color, v_uv).rgb, 1.0); }" }));
app.step(1 / 60); // on WebGPU this frame may not have the pass
```

After:

```ts
import { createAuraApp, effects, scene } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene(), autoStart: false });
await app.ready();
app.post?.addPostPass(effects.shaderPass({ name: "invert", glsl: "void main() { outColor = vec4(1.0 - texture(u_color, v_uv).rgb, 1.0); }" }));
await app.post?.whenReady?.();
app.step(1 / 60); // this frame has the pass on both back ends
```

Nothing changes on WebGL2, where a pass draws from the first frame after it is added. An app that animates
continuously and can accept an effect appearing a few frames late needs no change. `app.ready()` resolves slightly
later than before only for an app on WebGPU that added GLSL-only passes before awaiting it.

## A composable chain of passes and ready-made passes

New, nothing to migrate. An app that registered several custom passes with numeric `order` values to keep them in
sequence can use a chain instead, which also lets it switch, insert, move and remove passes while it runs:

Before:

```ts
import { createAuraApp, effects, scene } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene() });
const glslA = "void main() { outColor = texture(u_color, v_uv).bgra; }";
const glslB = "void main() { outColor = vec4(1.0 - texture(u_color, v_uv).rgb, 1.0); }";
app.post?.addPostPass(effects.shaderPass({ name: "a", insertAt: "after-tonemap", order: 1, glsl: glslA }));
app.post?.addPostPass(effects.shaderPass({ name: "b", insertAt: "after-tonemap", order: 2, glsl: glslB }));
```

After:

```ts
import { createAuraApp, effects, scene } from "@aura3d/engine";

const app = createAuraApp("#app", { scene: scene() });
const glslA = "void main() { outColor = texture(u_color, v_uv).bgra; }";
const glslB = "void main() { outColor = vec4(1.0 - texture(u_color, v_uv).rgb, 1.0); }";
const chain = app.post?.addChain?.(effects.chain({ name: "fx", passes: [
  effects.shaderPass({ name: "a", glsl: glslA }),
  effects.shaderPass({ name: "b", glsl: glslB }),
  effects.pass.sharpen({ strength: 0.5 })
] }));
chain?.setEnabled("b", false);
```

Existing `addPostPass` calls keep working unchanged, and passes of a chain run after passes that use the named
order slots at the same anchor.

A pass can also write several outputs in one draw (`outputs` on `effects.shaderPass`). New, nothing to migrate.
