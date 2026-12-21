# s08-shading: what changes for existing Aura3D apps and games

Step 8 of the three.js r187 parity work: shading models and material texture slots.

## Nothing changes for an app that does not opt in

Existing materials compile to the same programs as before. No file under `packages/rendering` changed.
`material.pbr`, `material.custom`, `material.matcap` and the other existing builders are untouched. `material.toon`
called with `color`, `steps`, `ramp`, `shadowColor` and `rim` returns the same banded program as before.
`tests/unit/rendering/frame-submission-budget.test.ts` and the existing material unit suites pass unchanged.

## New: `material.basic`, `material.lambert`, `material.phong`

An unlit surface with maps no longer needs `material.pbr({ unlit: true })` (base-colour map only) or a hand-written
`material.custom`.

Before:

```ts
const sign = material.pbr({ color: "#ffffff", texture: assets.sign, unlit: true });
```

After, when you need more than the colour map:

```ts
const sign = material.basic({ map: assets.sign, alphaMap: assets.signMask, alphaTest: 0.5, lightMap: assets.bake });
```

`material.pbr({ unlit: true })` keeps working and still draws all instances of an instanced node in one call. The
new materials draw once per instance. Keep `material.pbr` for large instanced sets.

A cheap lit surface no longer needs PBR with roughness 1:

```ts
const clay = material.lambert({ color: "#c96f4a" });
const plastic = material.phong({ color: "#2255cc", specular: "#ffffff", shininess: 80 });
```

They are not a drop-in replacement for `material.pbr`. The brightness differs: under one directional light of
intensity 3 on a `#404040` surface, `material.pbr` at roughness 1 read 85 and `material.lambert` 61 (software
WebGL2). They have no skinning or morph stage, so keep `material.pbr` on animated characters.

## Changed: `material.toon` now reads texture slots

`material.toon` accepts `gradientMap`, `gradientMapFilter`, `map`, `alphaMap`, `aoMap`, `lightMap`, `envMap`,
`specularMap`, `displacementMap`, `emissiveMap`, `normalMap`, `bumpMap` and `shader`. Passing any of them selects a
second, textured program.

TypeScript callers are unaffected: none of these keys was in `AuraToonMaterialOptions`, so no existing typed call
passes one. A JavaScript caller that passed one of these keys had it ignored before and now gets the textured
program. No call to `material.toon` was found under `apps/`, `examples/`, `src/` or `templates/`; other folders
were not searched.

The textured form is lit differently from the banded form: it reads the gradient per light, has no `shadowColor`,
and draws once per instance. `ramp` or `shadowColor` together with a texture slot throws.

Before, a toon ramp was the `ramp` asset:

```ts
const hero = material.toon({ color: "#ffb347", ramp: assets.toonRamp });
```

That still works. A three.js style gradient map with a colour map is now:

```ts
const hero = material.toon({ color: "#ffffff", gradientMap: threeToneHandle, map: assets.heroColour });
```

## New: a shader hook in place of a full custom shader

To tint, displace or re-light a built-in surface you no longer copy a whole `material.custom` program:

```ts
const flag = material.lambert({
  color: "#ffffff",
  shader: {
    uniforms: { wave: { type: "f32", value: 0.15 } },
    glsl: { vertex: { position: "transformed.y += sin(transformed.x * 4.0 + uTime) * wave;" } },
    wgsl: { vertex: { position: "transformed.y = transformed.y + sin(transformed.x * 4.0 + aura.u_time) * aura.u_wave;" } }
  }
});
```

The hook exists on the four materials above. It does not exist on `material.pbr`.

## New: `colorSpace` on `material.custom` texture uniforms

A typed texture asset on a `material.custom` uniform is still uploaded as stored bytes by default. Adding
`colorSpace: "srgb"` uploads it as sRGB, so the shader receives linear colour that was decoded before filtering:

```ts
material.custom({
  glsl: { fragment: "out vec4 outColor;\nvoid main() { outColor = texture(albedo, vec2(0.5)); }" },
  uniforms: { albedo: { type: "texture2d", value: assets.bricks, colorSpace: "srgb" } }
});
```

A custom shader that decodes sRGB itself must not also set this, or the colour is decoded twice.

## WebGPU

The four materials carry WGSL as well as GLSL, so a scene that uses them mounts on the WebGPU backend. A shader hook
written in GLSL only makes that material WebGL2 only: a WebGPU app with `allowFallback: true` then mounts on WebGL2
and logs `BACKEND_FALLBACK`, and with `allowFallback: false` the mount fails with `CUSTOM_SHADER_WGSL_MISSING`.

## Type changes

- `material.toon(options)` accepts `AuraToonMaterialOptions | AuraClassicToonOptions`.
- The uniform entries of `AuraCustomMaterialSpec["uniforms"]` accept one more shape, a texture uniform with
  `colorSpace`. The union is not exported by name from `@aura3d/engine`, so app code can only reach it through
  `AuraCustomMaterialSpec`.
- New type exports from `@aura3d/engine`: `AuraClassicMaterialOptions`, `AuraClassicTexCoords`, `AuraClassicTexture`,
  `AuraClassicToonOptions`, `AuraLambertMaterialOptions`, `AuraPhongMaterialOptions`, `AuraShaderHook`,
  `AuraShaderHookChunk`, `AuraShaderHookSource`, `AuraShaderHookStages`. No new value exports.
