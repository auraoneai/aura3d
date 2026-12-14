# TSL node materials on WebGL2 and WebGPU: three.js r187 parity additions

This page documents the node material (`material.node`, `tsl.*`) capabilities added for parity with three.js 0.187.0. Aura3D's TSL is its own implementation with a similar surface. It does not import three.js.

One `material.node({ ... })` source now draws on both back ends. The node tree is lowered to GLSL 300 es for WebGL2 and to WGSL for WebGPU, and both are attached to the material.

## What was verified, and on what

Every rendered result on this page comes from `tests/browser/parity-tsl-webgpu.spec.ts`, run on software renderers: WebGL2 on SwiftShader through ANGLE, and WebGPU on the SwiftShader Vulkan adapter ("software WebGPU (SwiftShader)"). That is evidence that the generated WGSL compiles in Chrome and draws the expected pixels. It is not evidence for a real GPU, a phone or WebGPU on hardware.

The spec renders each case on both back ends at 128 x 128 with tone mapping off, then:

1. compares the two frames with each other. The reported number is the root mean square error (RMSE) of the RGB channels in 0..255 units, over the pixels inside the material;
2. compares both frames with the CPU value of the same node tree (`tsl.evaluate`) at fixed sample points, where a CPU value exists.

| Case | Frames | Largest RMSE between back ends, inside the material | Largest error against the CPU value |
|---|---|---|---|
| uv gradient | 1 | 0.40 | 0.28 |
| arithmetic and common functions of the original subset | 2 | 0.63 | 1.37 |
| added math functions | 6 | 0.89 | 2.33 |
| original accessors (quad and sphere) | 2 | 0.43 | 0.48 |
| added accessors and matrices | 15 | 0.82 | 1.60 |
| utilities, colour, tone mapping, blend modes | 4 | 0.56 | 1.28 |
| tangent frame and normal mapping on a quad | 5 | 0 | checked against exact vectors |
| tangent frame on a sphere | 1 | 1.30 | no CPU value |
| `Fn`, `If`, `Loop` | 1 | 0.50 | 1.31 |
| uniforms and a runtime write | 2 | 0.74 | 0.96 |
| texture sampling | 2 | 0 | checked against the texels |
| `positionNode`, `emissiveNode`, `opacityNode`, `alphaTest` | 4 | 0.58 | checked against expected pixels |
| scene fog with `fog: true` | 5 | 0.33 | fog amount checked against the formula |
| lit slots (`normalNode`, `roughnessNode`, `metalnessNode`) | 8 | 3.48 | no CPU value |
| a lit material using the rewritten functions (emissive slot) | 3 | 1.00 | 1.00 |
| a node material on an instanced mesh (3 instances) | 3 | 0.82 | instance positions checked |
| shadow of a displaced node material (`castShadow`) | 6 | not compared between back ends | shadow height checked on each back end |
| depth against other geometry | 4 | pixel assertions decide | no CPU value |

The lit frames differ more because they contain dark regions, and on WebGL2 the renderer stores a material's linear colour in 8 bits before it encodes it to sRGB, while on WebGPU it does not. That is a difference in the renderer's output path, not in the node material.

## A node material that runs on both back ends

```ts
import { camera, createAuraApp, material, primitives, scene, tsl } from "@aura3d/engine";

const tint = tsl.uniform("#ff8800", { name: "uTint" });
const stripes = tsl.oscTriangle(tsl.uv().y.mul(6).add(tsl.time.mul(0.25)));

const surface = material.node({
  // Colour: an animated stripe pattern, tinted, with value noise breaking it up.
  colorNode: tint.mul(stripes.mul(0.6).add(0.4)).mul(tsl.noise(tsl.uv().mul(24)).mul(0.3).add(0.7)),
  // A rim that brightens where the surface turns away from the camera.
  emissiveNode: tsl.vec3(0.1, 0.3, 1).mul(tsl.pow(tsl.oneMinus(tsl.normalView.z.saturate()), 3)),
  // Vertex displacement along the normal.
  positionNode: tsl.positionLocal.add(tsl.normalLocal.mul(tsl.sin(tsl.positionLocal.y.mul(4).add(tsl.time)).mul(0.05)))
});

const app = createAuraApp(document.querySelector("canvas")!, {
  // "webgpu" draws the WGSL the node tree lowers to; "webgl2" draws the GLSL. The material source is the same.
  renderer: { backend: "webgpu", allowFallback: true },
  scene: scene()
    .camera(camera.perspective({ position: [0, 0, 4], target: [0, 0, 0], fov: 42 }))
    .add(primitives.sphere({ name: "probe", size: 2, material: surface }).runtime({ id: "probe" }))
});
await app.ready();

// A named uniform is written at run time without recompiling the program.
app.nodes.require("probe").setUniform?.("uTint", [0.2, 0.8, 1]);
```

To read the shaders a node material lowers to:

```ts
import { tsl } from "@aura3d/engine";

const result = tsl.compile({ colorNode: tsl.vec3(tsl.uv(), 0.25) });
console.log(result.fragment);      // GLSL 300 es fragment stage
console.log(result.wgsl.fragment); // WGSL fragment stage
console.log(result.uniforms);      // the uniforms both stages read
```

`tsl.evaluate(node, context)` computes a node tree on the CPU with the same arithmetic the shaders use. It is what the rendered checks compare against.

```ts
import { tsl } from "@aura3d/engine";

const value = tsl.evaluate(tsl.hash(tsl.floor(tsl.uv().x.mul(8))), { uv: [0.3, 0.7] });
console.log(value.value); // the same number WebGL2 and WebGPU draw for that pixel
```

## Lit node materials

`normalNode`, `roughnessNode` and `metalnessNode` make `material.node` a lit metallic-roughness material that reads the scene's lights. These three slots existed before this work. What is new is a rendered check that they light a surface the same way on WebGL2 and on software WebGPU.

```ts
import { material, tsl } from "@aura3d/engine";

const brushed = material.node({
  colorNode: tsl.vec3(0.8, 0.2, 0.2),
  roughnessNode: tsl.remap(tsl.checker(tsl.uv().mul(8)), 0, 1, 0.25, 0.9),
  metalnessNode: tsl.float(0)
});
```

A lit node material is built by the shader graph adapter, which has operations for the original subset only. Functions added since are rewritten from their definitions into those operations, so a lit material can use them: the inverse trigonometric and hyperbolic functions, `exp2`, `log2`, `inverseSqrt`, `trunc`, `round`, `degrees`, `radians`, `reflect`, `refract`, `faceForward`, the comparisons and logic (`lessThanEqual`, `greaterThanEqual`, `notEqual`, `and`, `or`, `not`, `xor`, `equals`), an `Fn` that only returns an expression, and everything composed from them (the tone operators, colour adjustments, blend modes, `rotate`, the oscillators). A rendered check draws these as the emissive slot of a lit material and matches the CPU value within 1 of 255 on both back ends.

```ts
import { material, tsl } from "@aura3d/engine";

const lit = material.node({
  colorNode: tsl.vec3(0.8, 0.2, 0.2),
  roughnessNode: tsl.tanh(tsl.uv().x.mul(2)),
  emissiveNode: tsl.agxToneMapping(tsl.vec3(tsl.uv(), 0.5)).mul(0.2)
});
```

What a lit material still cannot use is listed under "Not supported" below.

## Scene fog

`fog: true` mixes the scene fog (`effects.fog`) into a node material's colour. It was applied on WebGL2 only. It is now applied on WebGPU as well: linear, exponential and exponential-squared fog, height falloff, maximum opacity and the volumetric inscatter term.

```ts
import { effects, material, primitives, scene, tsl } from "@aura3d/engine";

scene()
  .add(effects.fog({ color: "#ffffff", density: 0.2 }))
  .add(primitives.box({ material: material.node({ colorNode: tsl.vec3(1, 0, 0), fog: true }) }));
```

## Shadows from a displaced node material

A node material casts a shadow like any other material when its object has `castShadow: true`. By default the shadow is that of the geometry as stored, so a `positionNode` moves the surface and not its shadow. Pass `castShadow: true` to `material.node` and the shadow pass runs the material's own vertex stage, so the shadow follows the displacement, on both back ends.

```ts
import { material, primitives, tsl } from "@aura3d/engine";

const swollen = material.node({
  colorNode: tsl.vec3(1, 0.4, 0.1),
  positionNode: tsl.positionLocal.mul(1.6),
  castShadow: true
});
const ball = primitives.sphere({ material: swollen, castShadow: true });
```

A rendered check measures the shadow of a sphere scaled by 1.6 through `positionNode`: 24 px tall by default (the undisplaced size) and 38 px with `castShadow: true`, on WebGL2 and on software WebGPU. The option is off by default so that the shadow of an existing displaced node material does not change. A lit node material, and one built with `backend: "wgsl"` from a tree the shader graph accepts, already cast their displaced shadow and ignore the option.

## Supported names

`tsl.supportedNames` lists every name (181 in total). The lists below are generated from that export. Reading a name that is not in the list throws `tsl-unsupported-node` at authoring time, so a ported graph fails loudly and never resolves to `undefined`.

### The original subset (62 names)

| Group | Names |
|---|---|
| Accessors | `positionLocal`, `positionWorld`, `normalLocal`, `normalWorld`, `uv`, `time`, `cameraPosition` |
| Uniforms, textures and constructors | `uniform`, `uniformArray`, `texture`, `color`, `float`, `int`, `bool`, `vec2`, `vec3`, `vec4` |
| Arithmetic and common functions | `add`, `sub`, `mul`, `div`, `mod`, `mix`, `smoothstep`, `clamp`, `pow`, `abs`, `min`, `max`, `dot`, `cross`, `normalize`, `length`, `distance`, `sin`, `cos`, `tan`, `fract`, `floor`, `ceil`, `sign`, `sqrt`, `exp`, `log`, `step`, `atan2`, `saturate`, `oneMinus`, `negate` |
| Comparison and logic | `select`, `lessThan`, `greaterThan`, `lessThanEqual`, `greaterThanEqual`, `equal`, `notEqual`, `and`, `or`, `not` |
| Statements | `Fn`, `If`, `Loop` |

### Math functions added (48 names)

`asin`, `acos`, `atan`, `sinh`, `cosh`, `tanh`, `asinh`, `acosh`, `atanh`, `exp2`, `log2`, `inverseSqrt`, `trunc`, `round`, `degrees`, `radians`, `cbrt`, `reciprocal`, `pow2`, `pow3`, `pow4`, `lengthSq`, `difference`, `reflect`, `refract`, `faceForward`, `dFdx`, `dFdy`, `fwidth`, `hash`, `rand`, `noise`, `bitAnd`, `bitOr`, `bitXor`, `bitNot`, `shiftLeft`, `shiftRight`, `xor`, `equals`, `mixElement`, `stepElement`, `smoothstepElement`, `PI`, `TWO_PI`, `HALF_PI`, `EPSILON`, `INFINITY`

Notes:

- `round` rounds a value exactly halfway to the even neighbour on both back ends.
- `dFdx`, `dFdy` and `fwidth` are valid in the fragment stage only, and not inside an `If` or `Loop` body (WGSL requires derivatives in uniform control flow, and the rule is enforced for both languages). `dFdy` is the change per pixel upward on screen on both back ends.
- `hash(seed)` and `noise(coordinate)` give the same number on the CPU, on WebGL2 and on WebGPU: the seed's bits go through an integer mixer. `rand(vec2)` is the common one-line sine noise and is not repeatable across back ends.
- The bitwise functions take ints. A whole JavaScript number passed to one is an int literal.

### Accessors and matrices added (33 names)

`modelWorldMatrix`, `modelNormalMatrix`, `modelViewMatrix`, `modelViewProjection`, `modelPosition`, `modelScale`, `cameraViewMatrix`, `cameraProjectionMatrix`, `cameraWorldMatrix`, `cameraProjectionMatrixInverse`, `cameraNormalMatrix`, `positionView`, `positionViewDirection`, `positionWorldDirection`, `positionGeometry`, `normalView`, `normalGeometry`, `screenCoordinate`, `screenSize`, `screenUV`, `viewportCoordinate`, `viewportSize`, `viewportUV`, `vertexColor`, `frontFacing`, `faceDirection`, `varying`, `mat2`, `mat3`, `mat4`, `transpose`, `determinant`, `inverse`

Notes:

- `uv(1)` is the second UV set and `vertexColor()` the vertex colour. The geometry must carry them (`geometry.dynamic({ uv1s, colors })`); one that does not fails the draw with the error `RENDER_ITEM_GEOMETRY_MATERIAL_CONTRACT` on both back ends.
- `screenCoordinate` is in pixels from the top-left corner of the frame and `screenUV` is that over the frame size, on both back ends. `viewportCoordinate`, `viewportSize` and `viewportUV` return the same values: a node material is given the frame, not a sub-rectangle of it.
- `cameraProjectionMatrix` has the same x and y terms on both back ends. Its depth terms follow the frame's depth convention, so do not derive depth from it.
- `varying(node)` evaluates a float or vector once per vertex and interpolates it.
- `mat2`, `mat3` and `mat4` take one number (the diagonal), a larger matrix (its upper-left part), column vectors, or numbers in column-major order. `mul` multiplies matrices by matrices, vectors and numbers.

### Utilities and display functions added (38 names)

`remap`, `remapClamp`, `rotate`, `rotateUV`, `oscSine`, `oscSquare`, `oscTriangle`, `oscSawtooth`, `checker`, `matcapUV`, `spritesheetUV`, `posterize`, `array`, `Switch`, `luminance`, `grayscale`, `saturation`, `vibrance`, `hue`, `sRGBTransferOETF`, `sRGBTransferEOTF`, `premultiplyAlpha`, `unpremultiplyAlpha`, `toneMapping`, `linearToneMapping`, `reinhardToneMapping`, `cineonToneMapping`, `acesFilmicToneMapping`, `agxToneMapping`, `neutralToneMapping`, `blendBurn`, `blendDodge`, `blendScreen`, `blendOverlay`, `blendColor`, `tangentWorld`, `bitangentWorld`, `normalMap`

Notes:

- `toneMapping(name, colour, exposure)` takes `"none"`, `"linear"`, `"reinhard"`, `"cineon"`, `"aces"`, `"agx"` or `"neutral"`. The operators give the same values as the renderer's own tone operators (largest difference 5e-7 over the tested colours).
- `tangentWorld()`, `bitangentWorld()` and `normalMap(sample, scale)` build the tangent frame from screen-space derivatives of the world position and the first UV set, so the geometry needs no tangent attribute. On a curved surface the frame is that of the triangle under the pixel.
- `array([...]).element(i)` picks at authoring time for a number and selects at run time for an int node.
- `Switch(value).Case(a, b, () => { ... }).Default(() => { ... })` is a statement, valid inside `Fn`. It has no fall-through.

## Compute dispatch

Use `app.compute.dispatch` with CPU-provided sizes. To dispatch from a GPU-produced
size, allocate a storage buffer with `app.compute.buffer({ size: 12, indirect: true })`.
A producer dispatch can write three consecutive `u32` workgroup counts. Submit the
producer before calling `app.compute.dispatchIndirect` with `indirect: { buffer }`
and an optional four-byte-aligned byte `offset`. The GPU reads the counts without
a CPU readback. Both dispatch methods require WebGPU. The engine provides
`dispatchIndirect`; capability-check it on custom `AuraComputeSurface` implementations.
The optional named input type `AuraComputeIndirectDispatchInput` is exported by `@aura3d/engine/renderer`.

## Not supported

These three.js TSL names and behaviours are not available. Reading one of the `tsl` names below throws `tsl-unsupported-node`. The two rows that behave differently say so.

| Area | Not supported |
|---|---|
| Lit node materials | A lit material (`normalNode`, `roughnessNode` or `metalnessNode` set) rejects, with a `ShaderGraphError` that names the operation: `If` / `Loop` / `Switch` and an `Fn` with statements, `hash` and `noise`, the derivatives and so `normalMap` and the tangent frame, the bitwise functions and `int` conversions, matrices, `varying`, and the added accessors other than `uv(1)`. Unlit node materials accept everything on this page. |
| Slots | `clearcoatNode`, `sheenNode`, `iridescenceNode`, `transmissionNode`, `aoNode`, `envNode`, `lightsNode`, `shadowNode`, `outputNode`, `fragmentNode`, `vertexNode`, `backdropNode`, `depthNode`. These do not throw: passing one to `material.node` is a TypeScript error, and at run time the option is ignored and the material is built without it. The slots that exist are `colorNode`, `emissiveNode`, `opacityNode`, `positionNode`, `normalNode`, `roughnessNode`, `metalnessNode` and `alphaTest`; `castShadow` is an option, not a slot. |
| Accessors | Instance accessors (`instanceIndex`, per-instance matrix and colour), skinning and morph accessors, a tangent or bitangent read from a geometry attribute, `reflectVector` and environment accessors, material property accessors (`materialColor`, `materialRoughness` ...), `cameraNear` / `cameraFar`, depth accessors (`depth`, `linearDepth`, `viewportDepthTexture`), `viewportTexture`, buffer and storage accessors, UV sets beyond the second. |
| Core nodes | `property`, `context`, `bypass`, `cache`, `overloadingFn`, `struct`, `code` / `wgslFn` / `glslFn` (raw shader text), ivec / uvec / bvec vector types, non-square matrices, `mat` uniforms. |
| Textures | `cubeTexture`, `texture3D`, `triplanarTexture`, `pmremTexture`, explicit level or bias on `texture`, `textureSize`, `textureLoad`. |
| Lighting | Node lights, lighting models, shadows and environment maps as nodes. Aura3D lights a node material through its own lit path. |
| Compute | TSL's `compute`, `storage`, `workgroup` and atomic nodes. Use `app.compute` for GPU dispatch. |
| Other | MaterialX nodes, post-processing nodes (`pass`, `bloom` ...: use `effects.*`), the GLSL to TSL transpiler, node material loaders, line / point / sprite / volume node materials. |

On WebGPU, a texture sampled inside an `If` or `Loop` body reads mip level 0, because WGSL allows implicit-derivative sampling only in uniform control flow. Sample before the block to keep mip selection.

`defines` adds preprocessor defines to the GLSL stages. WGSL has no preprocessor, so `defines` has no effect on the WebGPU back end.

## What was not verified

- WebGPU on a real GPU. Every WebGPU result here is from the SwiftShader software adapter.
- Device loss and recovery of a node material on WebGPU, and node materials in XR.
- Node materials on skinned meshes on WebGPU. (An unlit node material on an instanced mesh is checked: every instance is drawn at its own position on both back ends. Per-instance colour is not readable from a node material.)
