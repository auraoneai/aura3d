# Post-processing: three.js r187 parity additions

This page documents the post-processing capabilities added for three.js r187 parity. The simple path is unchanged:
add `effects.*` nodes to the scene. The additions here are for apps that write their own passes.

Evidence for every claim on this page is a unit test under `tests/unit/post/` and a rendered check in
`tests/browser/parity-post.spec.ts` (WebGL2) and `tests/browser/parity-post-webgpu.spec.ts` (WebGPU). Both rendered
checks ran on a software renderer (SwiftShader). They show that the shaders compile and draw the expected pixels;
they are not evidence for a hardware GPU.

## Custom shader pass

`effects.shaderPass(options)` builds a full-screen pass and `app.post.addPostPass(pass)` (or `app.addPostPass(pass)`)
registers it. The call returns a function that removes the pass.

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

const remove = app.post.addPostPass(effects.shaderPass({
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

app.post.setPassUniform?.("invert", "u_amount", 0.5); // change a uniform, no shader rebuild
remove();                                             // take the pass out of the chain
```

`insertAt` is one of `after-depth`, `before-taa`, `after-taa`, `before-tonemap` (linear HDR, `rgba16f` target) or
`after-tonemap` (display-referred, `rgba8` target). `order` sorts passes that share an anchor. `enabled: false`
keeps the pass registered and skips it.

Cost: one full-screen draw and one pooled render target of the frame size per enabled pass.

### Texture uniforms

A pass can sample textures the app supplies. Declare a `sampler2D` (or `sampler3D`) uniform in the fragment and
name the texture after it in `textures`:

```ts
import { effects, texture } from "@aura3d/engine";

// Row 0 of the data is the bottom row of the texture.
const quadrants = texture.data({ width: 2, height: 2, data: new Uint8Array([
  255, 0, 0, 255,   0, 255, 0, 255,
  0, 0, 255, 255,   255, 255, 0, 255
]) });

app.post.addPostPass(effects.shaderPass({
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
app.post.setPassTexture?.("tint-by-texture", "u_tex", texture.data({ width: 1, height: 1, data: new Uint8Array([255, 0, 255, 255]) }));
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
// No wgsl field. The same source runs on WebGL2 and on WebGPU.
app.post.addPostPass(effects.shaderPass({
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

- The generated module is compiled and checked once per source. Until the check finishes, the pass is skipped and
  `post.skipped` lists `WGSL_TRANSLATION_PENDING:<pass id>`. In practice this is the first frame or two.
- `v_uv` and `gl_FragCoord` keep their GLSL orientation (origin at the bottom left) on WebGPU.
- Uniforms are matched by name, so the order of the `uniforms` record does not matter.
- `int`, `uint`, `bool` and `ivec` uniforms work on both back ends. On WebGL2 they were previously set with a
  float call, which the driver rejects, so such a uniform stayed 0.

For tools, `@aura3d/rendering` exports the generator's building blocks from
`packages/rendering/src/post/PostGlslToWgsl.ts`: `translatePostFragmentToWgsl(glsl)` returns the WGSL, the uniform
slots and the texture bindings, and `packPostWgslUniforms` fills the uniform buffer.

### Inputs available to a custom pass

| Input | WebGL2 | WebGPU |
| --- | --- | --- |
| `color` | yes | yes |
| `depth` (`u_depthLinear`) | yes, all anchors | yes, all anchors (generated WGSL binds it; authored WGSL reads `@binding(3)`) |
| App textures (`textures`) | yes | yes |
| `velocity`, `normal`, `reactive` | HDR anchors | no: the pass is skipped with `POSTPROCESS_INPUT_UNAVAILABLE` |

Rendered check for `depth`: a quad 2 units from the camera and one 5 units away, with the pass writing
`depth / 10`, read 51 and 128 on both back ends.
