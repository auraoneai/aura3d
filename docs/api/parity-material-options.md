# Material render-state options

Options every material builder accepts that control how the material is drawn, as opposed to how it is shaded. They cover the three.js `Material` base properties `depthTest`, `depthWrite`, `depthFunc`, `polygonOffset*`, `colorWrite`, `stencil*`, `side`, custom blending and `flatShading`.

They are fields of the material spec. An option you leave out keeps the behaviour the material had before.

Where they work:

- `material.pbr`, `material.standard`, `material.physical` and the presets built on them (`metal`, `rubber`, `glass`, `clearcoat`, `ceramic`, `chrome`, `emissive`, `fabric`, `carPaint` and the rest), including their unlit and instanced forms.
- `material.custom` (every option except `flatShading`, which is a lit-material option).
- Imported models can set render state at load time through `model(asset, { material })` and named `materialOverrides`.

Where they do not work yet:

- `material.toon`, `material.matcap`, `material.normal`, `material.depth`, `material.shadow`, `material.distance`, `material.strata`, `material.caustics`, `material.lightBeam` and `material.node`. These builders have their own option types and do not carry the new options.

Use a named override to restore a default after changing it for the whole model. For example, `material: material.pbr({ colorWrite: false })` makes the model depth-only, and `materialOverrides: [{ target: "Trim", colorWrite: true }]` restores color writes on the trim. A named rule can also reset depth comparison with `depthFunc: "less-equal"` or clear polygon offset with `polygonOffset: {}`.

| Option | three.js name | Default | On |
| --- | --- | --- | --- |
| `depthTest` | `depthTest` | `true` | PBR builders, `material.custom` |
| `depthWrite` | `depthWrite` | `true`, or `false` when the material blends | PBR builders, `material.custom` |
| `depthFunc` | `depthFunc` | `"less-equal"` | PBR builders, `material.custom` |
| `polygonOffset` | `polygonOffset`, `polygonOffsetFactor`, `polygonOffsetUnits` | none | PBR builders, `material.custom` |
| `colorWrite` | `colorWrite` | all four channels | PBR builders, `material.custom` |
| `stencil` | `stencilWrite`, `stencilFunc`, `stencilRef`, `stencilFuncMask`, `stencilWriteMask`, `stencilFail`, `stencilZFail`, `stencilZPass` | off | PBR builders, `material.custom` |
| `blendEquation` | `blending: CustomBlending`, `blendEquation`, `blendSrc`, `blendDst` and the `Alpha` forms, `blendColor` | none | PBR builders, `material.custom` |
| `side` | `side` | `"front"` | PBR builders, `material.custom` |
| `flatShading` | `flatShading` | `false` | PBR builders |

On the builders listed above, both back ends (WebGL2 and WebGPU) implement every option in this table. The rendered checks behind that statement ran on software renderers only (SwiftShader for both); they are not evidence for a hardware GPU.

## Depth test, depth write and depth function

`depthTest: false` draws the material without comparing against the depth buffer. `depthFunc` chooses the comparison: `"never"`, `"less"`, `"equal"`, `"less-equal"`, `"greater"`, `"not-equal"`, `"greater-equal"`, `"always"`. Write it in standard-depth terms; with a reversed depth buffer the renderer flips the ordering for you.

```ts
import { material, primitives } from "@aura3d/engine";

// An outline that shows through walls: drawn last, passes the depth test everywhere.
const xray = primitives.box({
  name: "xray-target",
  renderOrder: 10,
  material: material.pbr({ color: "#ff5a36", unlit: true, depthFunc: "always", depthWrite: false })
});

// A HUD marker that ignores scene depth completely.
const marker = primitives.box({
  name: "marker",
  renderOrder: 20,
  material: material.pbr({ color: "#ffffff", unlit: true, depthTest: false })
});
```

Draw order matters once depth no longer decides visibility. Give the node a `renderOrder`; higher values draw later.

## Polygon offset

`polygonOffset: { factor, units }` moves the depth of a filled triangle by `factor * slope + units * smallest depth step`. Negative values pull the surface toward the camera, positive values push it away. Use it for decals and for two surfaces that lie in the same plane, which otherwise flicker (z-fighting).

```ts
import { material, primitives } from "@aura3d/engine";

const wall = primitives.plane({ name: "wall", size: [4, 1, 4], material: material.pbr({ color: "#8a8f98" }) });

// Same plane as the wall. The offset makes the decal win the depth test at every pixel.
const decal = primitives.plane({
  name: "decal",
  size: [1, 1, 1],
  renderOrder: 1,
  material: material.pbr({ color: "#f2c14e", polygonOffset: { factor: -2, units: -2 } })
});
```

`units` is rounded to a whole number, because the WebGPU depth bias is an integer. Polygon offset applies to filled triangles only: on a line or point geometry it is left out, as in WebGL.

## Colour write mask

`colorWrite: false` writes no colour at all; the material still tests and writes depth and stencil. A tuple selects red, green, blue and alpha separately.

```ts
import { material, primitives } from "@aura3d/engine";

// An invisible occluder: hides whatever is behind it without drawing anything itself.
const occluder = primitives.box({ name: "occluder", renderOrder: -1, material: material.pbr({ colorWrite: false }) });

// Writes green, blue and alpha, and leaves the red channel of the frame untouched.
const noRed = primitives.plane({ name: "tint", material: material.pbr({ color: "#ffffff", unlit: true, colorWrite: [false, true, true, true] }) });
```

## Stencil

Setting `stencil` turns the stencil test on for the material. The stencil buffer has 8 bits and is cleared to 0 at the start of each frame.

| Field | Meaning | Default |
| --- | --- | --- |
| `func` | comparison: `(ref & funcMask) func (stored & funcMask)` | `"always"` |
| `ref` | reference value, 0 to 255 | `0` |
| `funcMask` | bits that take part in the comparison | `0xff` |
| `writeMask` | bits the material may change; `0` makes the buffer read-only | `0xff` |
| `fail` | operation when the stencil test fails | `"keep"` |
| `zFail` | operation when the stencil test passes and the depth test fails | `"keep"` |
| `zPass` | operation when both pass | `"keep"` |

Operations: `"keep"`, `"zero"`, `"replace"`, `"increment"`, `"decrement"`, `"invert"`, `"increment-wrap"`, `"decrement-wrap"`.

A portal is two materials: one writes a mask, the other draws only where the mask is set. The mask must draw first, so it gets the lower `renderOrder`.

```ts
import { material, primitives } from "@aura3d/engine";

// 1. The portal opening: no colour, no depth, writes 1 into the stencil buffer.
const opening = primitives.plane({
  name: "portal-opening",
  renderOrder: 1,
  material: material.pbr({ colorWrite: false, depthWrite: false, stencil: { ref: 1, zPass: "replace" } })
});

// 2. The world behind the portal: drawn only where the stencil buffer holds 1.
const beyond = primitives.box({
  name: "portal-world",
  renderOrder: 2,
  material: material.pbr({ color: "#4ade80", stencil: { func: "equal", ref: 1 } })
});

// The complement: everything except the opening.
const frame = primitives.box({
  name: "portal-frame",
  renderOrder: 2,
  material: material.pbr({ color: "#334155", stencil: { func: "not-equal", ref: 1 } })
});
```

## Custom blending

`blendEquation` sets the equation and factors directly. The result is `equation(src * sourceColour, dst * storedColour)`.

| Field | Values | Default |
| --- | --- | --- |
| `equation` | `"add"`, `"subtract"`, `"reverse-subtract"`, `"min"`, `"max"` | `"add"` |
| `src`, `dst` | `"zero"`, `"one"`, `"src-color"`, `"one-minus-src-color"`, `"src-alpha"`, `"one-minus-src-alpha"`, `"dst-color"`, `"one-minus-dst-color"`, `"dst-alpha"`, `"one-minus-dst-alpha"`, `"constant"`, `"one-minus-constant"`, `"src-alpha-saturated"` (source only) | `"src-alpha"`, `"one-minus-src-alpha"` |
| `equationAlpha`, `srcAlpha`, `dstAlpha` | the same, for the alpha channel | the colour fields |
| `constant` | RGBA in 0..1 for the `"constant"` factors | `[0, 0, 0, 0]` |

`"min"` and `"max"` ignore the factors. A material with `blendEquation` is a blended material: it draws after opaque surfaces, sorted back to front, and does not write depth unless you set `depthWrite: true`. `blendEquation` wins over `blend` and `alphaMode`.

```ts
import { material, primitives } from "@aura3d/engine";

// Additive glow: adds its colour to what is behind it.
const glow = primitives.plane({ name: "glow", material: material.pbr({ color: "#ff8800", unlit: true, blendEquation: { src: "one", dst: "one" } }) });

// Subtractive shade: removes its colour from what is behind it.
const shade = primitives.plane({ name: "shade", material: material.pbr({ color: "#404040", unlit: true, blendEquation: { equation: "reverse-subtract", src: "one", dst: "one" } }) });

// Darken: keeps the darker of the two colours per channel.
const darken = primitives.plane({ name: "darken", material: material.pbr({ color: "#808080", unlit: true, blendEquation: { equation: "min" } }) });
```

The five named modes are still there for the common cases: `blend: "opaque" | "alpha" | "premultiplied" | "additive" | "multiply"`.

On a custom shader, `blending: "custom"` selects the same thing and needs `blendEquation`:

```ts
import { material } from "@aura3d/engine";

const screen = material.custom({
  glsl: { fragment: "out vec4 outColor; void main() { outColor = vec4(0.2, 0.4, 0.8, 1.0); }" },
  blending: "custom",
  blendEquation: { src: "one", dst: "one-minus-src-color" }
});
```

## Side

`side: "front"` (the default) draws front faces, `"double"` draws both, `"back"` draws back faces only. `doubleSided: true` is the same as `side: "double"` and wins if both are set. Mesh ray queries and pointer picking hit the faces that are drawn.

```ts
import { material, primitives } from "@aura3d/engine";

// A room seen from outside: only the inner faces of the box are drawn, so you look in through the near wall.
const room = primitives.box({ name: "room", size: [4, 3, 4], material: material.pbr({ color: "#e5e7eb", side: "back" }) });
```

## Flat shading

`flatShading: true` lights each triangle with its own face normal, so the facets show. It works on any geometry, including one with smooth vertex normals, and does not rebuild the geometry. It has no effect on an unlit material.

```ts
import { material, primitives } from "@aura3d/engine";

// A sphere has smooth vertex normals; with flatShading each of its triangles is lit as one flat facet.
const gem = primitives.sphere({ name: "gem", material: material.pbr({ color: "#7dd3fc", roughness: 0.3, flatShading: true }) });
```

## Custom shaders

`material.custom` takes `depthTest`, `depthWrite`, `depthFunc`, `polygonOffset`, `colorWrite`, `stencil`, `blendEquation` and `side` with the same meaning. Invalid values throw `invalid-material-spec` when the material is built. `material.node` keeps the options it had (`depthTest`, `depthWrite`, `side`, `blending`); the new ones are not on its option type yet.

```ts
import { material } from "@aura3d/engine";

const overlay = material.custom({
  glsl: { fragment: "out vec4 outColor; void main() { outColor = vec4(1.0, 0.0, 0.0, 1.0); }" },
  depthFunc: "always",
  depthWrite: false,
  colorWrite: [true, true, true, false]
});
```

A custom shader that should also run on WebGPU needs a WGSL twin (`wgsl: { vertex, fragment }`). Write the WGSL vertex stage so that it remaps clip depth from -1..1 to 0..1, as the shipped examples do; the default WGSL vertex stage does not.

## Validation

Every option is checked when the scene compiles (when the material is built, for custom shaders). A wrong value throws a `RangeError` that names the option and lists the accepted values, for example `material: depthFunc must be one of never, less, equal, less-equal, greater, not-equal, greater-equal, always (received "lequal")`.

## Not covered here

These three.js material properties have no option yet: `wireframe`, `vertexColors` as a material switch, `shadowSide`, a per-material `premultipliedAlpha` flag, `toneMapped`, `alphaHash`, per-material `dithering`, and `forceSinglePass`. Use `geometry.wireframe(source)` for a line mesh, geometry colours for vertex colours, and `blend: "premultiplied"` for premultiplied blending.
