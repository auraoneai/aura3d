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
app.post.addPostPass(effects.shaderPass({
  name: "dirt",
  glsl: "uniform sampler2D u_dirt; void main() { outColor = texture(u_color, v_uv) + texture(u_dirt, v_uv) * 0.2; }",
  textures: { u_dirt: dirtTexture }
}));
app.post.setPassTexture?.("dirt", "u_dirt", otherTexture);
```
