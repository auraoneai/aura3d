# s12-webgpu: what changes for existing Aura3D games and apps

Nothing an existing app draws on WebGL2 changes. The GLSL that `material.node` generates was compared before and
after this work for 113 node trees and is identical byte for byte. Every change below is something that used to fail
and now works, or a new name.

All rendered results behind this file are from software WebGL2 and software WebGPU (SwiftShader). None is evidence
for a real GPU.

## A node material now draws on the WebGPU back end

Before, `material.node` generated GLSL only. On WebGPU the material had no WGSL program, unless you passed
`backend: "wgsl"`, which accepted expressions only and rejected `Fn`, `If` and `Loop`. Now every node material
carries generated GLSL and WGSL, so the same source draws on both back ends. You do not have to change anything.
If you wrote a WGSL twin by hand to get a node-style material onto WebGPU, you can delete it.

Before:

```ts
import { material } from "@aura3d/engine";

// A hand-written pair, because material.node could not draw on WebGPU.
const surface = material.custom({
  glsl: { fragment: "out vec4 outColor;\nvoid main() { outColor = vec4(1.0, 0.5, 0.0, 1.0); }" },
  wgsl: { fragment: "@fragment fn fs_main() -> @location(0) vec4f { return vec4f(1.0, 0.5, 0.0, 1.0); }" }
});
```

After:

```ts
import { material, tsl } from "@aura3d/engine";

const surface = material.node({ colorNode: tsl.vec3(1, 0.5, 0) });
```

## `backend: "wgsl"` no longer rejects `Fn`, `If`, `Loop` and newer functions

`material.node({ backend: "wgsl", ... })` used to throw a `ShaderGraphError` for a tree with `Fn`, `If` or `Loop`,
or with an operation the shader graph has no equivalent for. It now builds the material. A tree the shader graph
accepts is built exactly as before. The option is no longer needed: both languages are always generated.
`tsl.compile({ backend: "wgsl" })` used to throw `tsl-requires-glsl-backend`; it now returns the result.

## `fog: true` on a node material is applied on WebGPU

`material.node({ fog: true })` mixed the scene fog into the colour on WebGL2 only. It now does on WebGPU as well.
An unlit node material could not draw on WebGPU before this work, so no existing picture changes.

## More TSL names

`tsl` had 62 names and has 181. A name that used to throw `tsl-unsupported-node` may now exist. The full list is in
`docs/api/parity-tsl-webgpu.md`. Things that needed a workaround and no longer do:

Before:

```ts
import { material, tsl } from "@aura3d/engine";

// No screen position, no noise, no second UV set, no tone operator: each had to be written in a material.custom shader.
const surface = material.custom({
  glsl: { fragment: "out vec4 outColor;\nvoid main() { outColor = vec4(gl_FragCoord.xy / uResolution, 0.0, 1.0); }" }
});
```

After:

```ts
import { material, tsl } from "@aura3d/engine";

const surface = material.node({
  colorNode: tsl.acesFilmicToneMapping(tsl.vec3(tsl.screenUV, tsl.noise(tsl.uv(1).mul(8))).mul(2))
});
```

Two things to know when you use the new names:

- `tsl.uv(1)` used to throw. It now returns the second UV set. A geometry without one fails the draw with
  `RENDER_ITEM_GEOMETRY_MATERIAL_CONTRACT`, as does `tsl.vertexColor()` on a geometry without colours.
- `tsl.screenUV` has (0, 0) at the top-left corner of the frame on both back ends.

## Lit node materials: checked on both back ends, and they accept more functions

`normalNode`, `roughnessNode` and `metalnessNode` already made `material.node` a lit material. They are now checked
by a rendered test on WebGL2 and WebGPU, and behave the same.

A lit node material used to accept the original 62 names only. It now also accepts the inverse trigonometric and
hyperbolic functions, `exp2`, `log2`, `inverseSqrt`, `trunc`, `round`, `degrees`, `radians`, `reflect`, `refract`,
`faceForward`, the comparisons and logic that were missing (`lessThanEqual`, `greaterThanEqual`, `notEqual`, `and`,
`or`, `not`), an `Fn` that only returns an expression, and what is composed from them (the tone operators, colour
adjustments, blend modes, `rotate`, the oscillators). A lit material whose tree was accepted before is built exactly
as before.

Before (threw `ShaderGraphError: legacy-unsupported: TSL operation lessThanEqual has no graph equivalent`):

```ts
import { material, tsl } from "@aura3d/engine";

const surface = material.node({
  colorNode: tsl.vec3(0.8, 0.2, 0.2),
  roughnessNode: tsl.select(tsl.lessThanEqual(tsl.uv().x, 0.5), 0.2, 0.9)
});
```

After: the same code builds a lit material.

A lit node material still rejects, with a `ShaderGraphError` that names the operation: `If`, `Loop`, `Switch` and an
`Fn` with statements, `hash` and `noise`, the derivatives (and so `normalMap` and the tangent frame), the bitwise
functions, matrices, `varying`, and the new accessors other than `uv(1)`. An unlit node material accepts everything.

## New option: a displaced node material can cast its displaced shadow

Nothing changes by default. A node material with a `positionNode` still casts the shadow of its undisplaced
geometry, as before. The new option `castShadow: true` on `material.node` makes the shadow follow the displacement,
on WebGL2 and WebGPU.

Before (the surface swelled, its shadow did not):

```ts
import { material, primitives, tsl } from "@aura3d/engine";

const swollen = material.node({ colorNode: tsl.vec3(1, 0.4, 0.1), positionNode: tsl.positionLocal.mul(1.6) });
const ball = primitives.sphere({ material: swollen, castShadow: true });
```

After (add the option to get the swollen shadow):

```ts
import { material, primitives, tsl } from "@aura3d/engine";

const swollen = material.node({ colorNode: tsl.vec3(1, 0.4, 0.1), positionNode: tsl.positionLocal.mul(1.6), castShadow: true });
const ball = primitives.sphere({ material: swollen, castShadow: true });
```

## A node material's shader key differs

`AuraCustomShaderMaterial.shaderKey` is a hash of the material's sources. A node material's sources now include
WGSL, so its key string is different from before. Nothing an app draws depends on it. If you stored a key string
(for example in a snapshot test), it needs regenerating.
