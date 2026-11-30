# Shading models and material texture slots

Added for parity with three.js r187. Aura3D's `material.pbr` covers `MeshStandardMaterial`. This page covers the
other shading models and the texture slots they take.

| Builder | three.js counterpart | Lighting |
|---|---|---|
| `material.basic(options)` | `MeshBasicMaterial` | None: colour and maps as authored |
| `material.lambert(options)` | `MeshLambertMaterial` | Diffuse only |
| `material.phong(options)` | `MeshPhongMaterial` | Diffuse plus a Blinn-Phong highlight |
| `material.toon(options)` with a texture slot | `MeshToonMaterial` | Banded by a gradient map or by `steps` |

All four run on WebGL2 and on WebGPU. Each material is compiled from the options you pass: a slot you do not set
adds no uniform, no texture read and no shader code. `material.pbr`, `material.toon` without a texture slot, and
every other existing material compile to the same programs as before.

Every example below is compiled by `pnpm typecheck` from `tests/unit/parity-shading/doc-examples.typecheck.ts`.
The examples share these assets:

```ts
import { camera, createAuraApp, defineAuraAssets, geometry, lights, material, primitives, scene, texture } from "@aura3d/engine";

const assets = defineAuraAssets({
  bricks: { type: "texture", format: "png", url: "/textures/bricks.png" },
  bake: { type: "texture", format: "png", url: "/textures/room-bake.png" },
  ao: { type: "texture", format: "png", url: "/textures/room-ao.png" },
  leafMask: { type: "texture", format: "png", url: "/textures/leaf-mask.png" },
  studio: { type: "texture", format: "jpg", url: "/textures/studio-equirect.jpg" },
  rockNormal: { type: "texture", format: "png", url: "/textures/rock-normal.png" },
  rockHeight: { type: "texture", format: "png", url: "/textures/rock-height.png" },
  lampGlow: { type: "texture", format: "png", url: "/textures/lamp-glow.png" }
});
```

A slot takes a typed texture asset (`assets.bricks`) or a live handle from `texture.*`. An asset in a colour slot
(`map`, `emissiveMap`, `lightMap`, `envMap`) is uploaded as sRGB, so it is decoded before it is filtered, the same
as the base-colour map of `material.pbr`. An asset in a data slot is read as stored. A handle is decoded according
to its own `colorSpace`. An asset loads after the scene mounts; until it arrives the slot reads white.

## Options shared by every model

| Option | Default | Meaning |
|---|---|---|
| `color` | `"#ffffff"` | Surface colour. Multiplied by `map` and, with `vertexColors`, by the vertex colour |
| `map` | none | Colour map. Its alpha multiplies `opacity` |
| `opacity` | `1` | Below 1 the material blends |
| `transparent` | `false` | Blend with what is behind |
| `alphaMap` | none | Opacity texture: the green channel multiplies the alpha |
| `alphaTest` | `0` | Discard fragments whose alpha is below this value |
| `aoMap`, `aoMapIntensity` | none, `1` | Red channel darkens indirect light (all light on `material.basic`) |
| `lightMap`, `lightMapIntensity` | none, `1` | Baked light, read from the second UV set |
| `envMap` | none | Equirectangular environment texture for this material |
| `combine` | `"multiply"` | `"multiply"`, `"mix"` or `"add"`: how the environment combines with the surface |
| `reflectivity` | `1` | Weight of the environment map, 0 to 1 |
| `envMapMode` | `"reflection"` | `"refraction"` bends the view ray through the surface |
| `refractionRatio` | `0.98` | Ratio of the indices of refraction, for `"refraction"` |
| `specularMap` | none | Red channel scales the environment weight and the Phong highlight |
| `displacementMap` | none | Height map that moves vertices along their normals |
| `displacementScale`, `displacementBias` | `1`, `0` | Offset is `height * scale + bias`, in object units |
| `vertexColors` | `false` | Multiply by the geometry's `colors` attribute |
| `texCoords` | all `0`, `lightMap: 1` | UV set per slot: `0` is `uvs`, `1` is `uv1s` |
| `side` | `"front"` | `"front"`, `"back"` or `"double"` |
| `fog` | `true` | Apply scene fog |
| `shader` | none | Extend or replace parts of the program, see [Shader hook](#shader-hook) |

`material.lambert`, `material.phong` and the textured `material.toon` add `emissive`, `emissiveIntensity`,
`emissiveMap`, `normalMap`, `normalScale`, `normalMapType`, `bumpMap` and `bumpScale`.

## Unlit surface: `material.basic`

```ts
const sign = material.basic({ color: "#ffffff", map: assets.bricks });
```

### Alpha map

A cutout uses `alphaTest` and stays opaque, so it writes depth and sorts correctly. A soft edge uses `transparent`.

```ts
const leaf = material.basic({ color: "#3f8f3a", alphaMap: assets.leafMask, alphaTest: 0.5, side: "double" });
const haze = material.basic({ color: "#ffffff", alphaMap: assets.leafMask, transparent: true });
```

### Light map and ambient-occlusion map

The light map reads the second UV set (`uv1s`) by default, so a tiling colour map and a unique bake can share a
mesh. Move any slot with `texCoords`.

```ts
const wall = material.basic({
  map: assets.bricks,
  lightMap: assets.bake,
  lightMapIntensity: 1.5,
  aoMap: assets.ao,
  aoMapIntensity: 0.8,
  texCoords: { aoMap: 1 }
});
const room = geometry.custom(geometry.define({
  positions: [[-2, 0, 0], [2, 0, 0], [2, 3, 0], [-2, 3, 0]],
  uvs: [[0, 0], [4, 0], [4, 3], [0, 3]],
  uv1s: [[0.1, 0.1], [0.4, 0.1], [0.4, 0.3], [0.1, 0.3]],
  indices: [0, 1, 2, 0, 2, 3]
}), { name: "wall", material: wall });
```

A light-map texel of 1.0 at `lightMapIntensity: 1` gives the surface colour at full brightness. On
`material.basic` that is the whole result; on the lit models it is added to the other light. three.js r187
multiplies the light map by 1/pi. To match the brightness of a three.js scene, multiply its `lightMapIntensity` by
0.318.

Built-in primitives generate their second UV set as the first one scaled by two. Supply `uv1s` on a custom
geometry for a real bake.

### Environment map with a combine mode

```ts
const chrome = material.basic({ color: "#ffffff", envMap: assets.studio, combine: "mix", reflectivity: 0.9 });
const tinted = material.phong({ color: "#b3261e", envMap: assets.studio, combine: "multiply", reflectivity: 0.4 });
const lens = material.basic({ envMap: assets.studio, combine: "mix", envMapMode: "refraction", refractionRatio: 0.9 });
```

| `combine` | Result |
|---|---|
| `"multiply"` | Surface colour multiplied by the environment, blended in by `reflectivity` |
| `"mix"` | Surface colour replaced by the environment, blended in by `reflectivity` |
| `"add"` | Environment times `reflectivity` added to the surface colour |

### Displacement map

Each vertex moves along its normal by `texel.r * displacementScale + displacementBias`. The mesh needs enough
vertices for the detail you want. The shadow the mesh casts follows the displaced shape.

```ts
const terrain = material.lambert({
  color: "#7a6a55",
  displacementMap: assets.rockHeight,
  displacementScale: 0.4,
  displacementBias: -0.2
});
const ground = primitives.plane({ name: "ground", size: [10, 1, 10], params: { widthSegments: 128, heightSegments: 128 }, material: terrain });
```

Displacement does not recompute normals. Add a `normalMap` or `bumpMap` for the lighting.

A large displacement can lose the shadow. In a test, a quad displaced by 1.7 times its own width cast no shadow,
and the same quad displaced by 0.4 times its width cast the right one. The cause was not investigated. Frustum
culling was not tested with displacement. Keep the displacement small against the mesh, or build the geometry at
its displaced size.

## Diffuse-only lit surface: `material.lambert`

Lit by up to 16 directional, point and spot lights, by ambient and hemisphere lights and by the scene environment.
It receives the key directional light's shadow and casts shadows. It has no highlight, which makes it the cheapest
lit model.

```ts
const clay = material.lambert({ color: "#c96f4a", emissive: "#200800", emissiveIntensity: 0.5 });
const lamp = material.lambert({ color: "#222222", emissiveMap: assets.lampGlow });
```

With only `emissiveMap` set, `emissive` defaults to white so the map is visible.

## Specular lit surface: `material.phong`

`material.lambert` plus a Blinn-Phong highlight. `specular` is the highlight colour (default `"#111111"`).
`shininess` is the exponent (default 30, clamped to 1..2048): a higher value gives a smaller, brighter highlight.

```ts
const plastic = material.phong({ color: "#2255cc", specular: "#ffffff", shininess: 80 });
const satin = material.phong({ color: "#2255cc", specular: "#404040", shininess: 12 });
```

## Normal map and bump map

`normalMap` is tangent space by default and needs no tangent attribute. `normalMapType: "object"` reads the map as
object-space normals. `bumpMap` tilts the normal from a height map and applies after the normal map.

```ts
const rock = material.phong({ color: "#888888", normalMap: assets.rockNormal, normalScale: 1.5 });
const baked = material.lambert({ normalMap: assets.rockNormal, normalMapType: "object" });
const pitted = material.lambert({ color: "#888888", bumpMap: assets.rockHeight, bumpScale: 0.05 });
```

`normalScale` applies to tangent-space maps only.

## Toon shading with a gradient map

`material.toon` has two forms. Without a texture slot it is the banded material it always was (`steps`, `ramp`,
`shadowColor`, `rim`). A texture slot, `gradientMapFilter` or `shader` selects the textured form, which takes every
option on this page.

The gradient map is a one-row texture read from left (facing away from the light) to right (facing it). Each light
contributes `gradientMap(N.L * 0.5 + 0.5)`.

```ts
const threeTone = texture.data({ width: 3, height: 1, format: "r8", data: new Uint8Array([70, 160, 255]) });
const hero = material.toon({ color: "#ffb347", gradientMap: threeTone });
const soft = material.toon({ color: "#ffb347", gradientMap: threeTone, gradientMapFilter: "linear" });
const textured = material.toon({ map: assets.bricks, steps: 4, rim: { color: "#ffffff", power: 3 } });
const banded = material.toon({ color: "#ffb347", steps: 3, shadowColor: "#5a2a00" });
```

- `gradientMapFilter: "nearest"` (default) gives hard bands whatever filter the texture has. `"linear"` uses the
  texture's own sampler.
- Without a gradient map the textured form cuts the same coordinate into `steps` flat bands (1..8, default 3).
- The gradient's red, green and blue channels are all used, so a coloured ramp tints the bands. three.js reads the
  red channel only. A grey ramp gives the same bands in both.
- A light of intensity 1 gives the full gradient value, the same scale as the banded form. three.js multiplies toon
  lighting by 1/pi, so a three.js scene needs its light intensities multiplied by 0.318 to match.
- three.js without a gradient map uses two tones (0.7 and 1.0). Pass a two-texel gradient map for that look.
- `ramp` and `shadowColor` belong to the banded form. Combining them with a texture slot throws, and the message
  says to put the dark tones in the gradient map.

## Shader hook

`shader` changes a built-in program without rewriting it. It is the counterpart of three's `onBeforeCompile`, with
named chunks in place of string replacement. Give GLSL for WebGL2 and WGSL for WebGPU.

`AuraShaderHook` is exported from `@aura3d/engine` as a type.

```ts
const pulse: AuraShaderHook = {
  uniforms: { tint: { type: "vec3", value: [1, 0.2, 0.2] }, wave: { type: "f32", value: 0.15 } },
  glsl: {
    vertex: { position: "transformed.y += sin(transformed.x * 4.0 + uTime) * wave;" },
    fragment: { color: "diffuseColor.rgb *= tint;" }
  },
  wgsl: {
    vertex: { position: "transformed.y = transformed.y + sin(transformed.x * 4.0 + aura.u_time) * aura.u_wave;" },
    fragment: { color: "diffuseColor = vec4<f32>(diffuseColor.rgb * aura.u_tint, diffuseColor.a);" }
  }
};
const flag = material.lambert({ color: "#ffffff", side: "double", shader: pulse });
```

A chunk value is a string, appended after the built-in code, or `{ before, replace, after }`.

| Stage | Chunk | Built-in code | Variables you can read and write |
|---|---|---|---|
| vertex | `declarations` | none | Global scope: functions, constants |
| vertex | `position` | Reads the position and normal, applies displacement | `transformed` (vec3), `objectNormal` (vec3) |
| vertex | `world` | World transform, varyings, clip position | `worldPosition` (vec4) |
| fragment | `declarations` | none | Global scope: functions, constants |
| fragment | `color` | Colour, colour map, vertex colour, opacity | `diffuseColor` (vec4) |
| fragment | `alpha` | Alpha map and alpha test | `diffuseColor.a` |
| fragment | `normal` | Shading normal and view vector | `N`, `V` (vec3). Lit models and materials with `envMap` |
| fragment | `lighting` | Lights, light map, AO, environment map | `outgoingLight` (vec3) |
| fragment | `emissive` | Emissive colour and map, toon rim | `outgoingLight` |
| fragment | `output` | Writes the result | `outColor` (vec4) |

The fragment stage can also read `worldPosition` (vec3), `uv0` and, when a slot uses the second set, `uv1`. A
material with a hook always carries `uv0`.

```ts
const stripes = material.phong({
  color: "#ffffff",
  shader: {
    glsl: {
      fragment: {
        declarations: "float stripe(vec2 p) { return step(0.5, fract(p.x * 8.0)); }",
        lighting: { after: "outgoingLight *= mix(0.4, 1.0, stripe(uv0));" }
      }
    },
    wgsl: {
      fragment: {
        declarations: "fn stripe(p: vec2<f32>) -> f32 { return step(0.5, fract(p.x * 8.0)); }",
        lighting: { after: "outgoingLight = outgoingLight * mix(0.4, 1.0, stripe(uv0));" }
      }
    }
  }
});

const flat = material.lambert({
  shader: {
    glsl: { fragment: { lighting: { replace: "vec3 outgoingLight = diffuseColor.rgb * 0.5;" } } },
    wgsl: { fragment: { lighting: { replace: "var outgoingLight = diffuseColor.rgb * 0.5;" } } }
  }
});
```

Rules:

- `uniforms` use the `material.custom` uniform types. Read them by name in GLSL and as `aura.u_<name>` in WGSL. A
  texture uniform `foo` is `u_fooTexture` and `u_fooSampler` in WGSL.
- A replaced chunk must still declare the variables later chunks read. A replaced `lighting` chunk declares
  `outgoingLight`.
- A hook with GLSL and no WGSL makes the material WebGL2 only, so the two backends never draw different surfaces
  from one material. A WebGPU app that allows fallback then mounts on WebGL2.
- An unknown chunk name throws when the material is built, and the message lists the valid names.
- GLSL can use the author chunks from [glsl-chunks.md](glsl-chunks.md) through `#include` in `declarations`.

## Changing values at runtime

Each numeric option is a uniform with the option's name. Colours are linear RGB triples.

```ts
const app = createAuraApp("#app", {
  scene: scene()
    .camera(camera.perspective({ position: [0, 1.5, 5], target: [0, 1, 0], fov: 45 }))
    .add(lights.directional({ position: [3, 5, 2], intensity: 2, shadow: true }))
    .add(primitives.sphere({ name: "ball", material: plastic }).runtime({ id: "ball" }))
    .add(primitives.box({ name: "flag", material: flag }).runtime({ id: "flag" }))
});
await app.ready();
app.nodes.require("ball").setUniform?.("shininess", 200);
app.nodes.require("ball").setUniform?.("color", [0.1, 0.6, 0.2]);
app.nodes.require("flag").setUniform?.("wave", 0.3);
```

A write changes a uniform only. It never recompiles the program. Adding or removing a slot needs a new material.

## Limits

- **Skinning and morph targets.** The programs have no skinning or morph stage. Use `material.pbr` on animated
  characters.
- **Imported models.** The materials are tested on primitives and custom geometry. They have not been tested as a
  `model(...)` material.
- **Instanced nodes.** Each instance is its own draw call: five instances measured five draw calls. `material.pbr`
  and the banded `material.toon` draw all instances in one call.
- **Lights.** Up to 16 lights. Rectangular area lights are not applied.
- **Brightness against `material.pbr`.** The models are not matched to `material.pbr`. Measured on a `#404040`
  surface: under one directional light of intensity 3, `material.pbr` at roughness 1 read 85 and `material.lambert`
  61; under ambient or hemisphere light both read 34; in a scene with no light at all, lit by the engine's default
  environment, `material.pbr` read 79 and `material.lambert` 105.
- **Shadows.** The key directional light's shadow is received. Point-light and spot-light shadows are not.
- **Environment.** `envMap` takes an equirectangular texture. Cube textures, a `cameras.cube` capture and an
  environment rotation are not accepted. `material.lambert` and `material.phong` take diffuse light from the scene
  environment and no specular reflection of it. The textured `material.toon` takes hemisphere light only.
- **Slots on `material.pbr`.** `alphaMap`, `displacementMap`, `lightMap` with an intensity, object-space normal maps
  and the shader hook exist on the materials on this page only.
- **Bundle size.** The module that holds the four builders is 34.5 kB minified and 9.3 kB gzipped, measured on
  that file alone with esbuild. The effect on a built app was not measured.
- **Transparent surfaces on WebGPU.** The WebGPU backend adds every transparent surface on top of the scene
  background instead of blending over it. This affects all materials, and these ones too.

## What was measured

`tests/browser/parity-shading-models.spec.ts` (WebGL2) and `tests/browser/parity-shading-models-webgpu.spec.ts`
(WebGPU) render every model and slot above and assert on pixels: 20 checks per backend. Both backends were software
renderers (SwiftShader). Nothing here was measured on a GPU, a phone or WebGPU hardware.

The comparisons with three.js on this page come from reading the r187 shader sources (`meshbasic.glsl.js`,
`gradientmap_pars_fragment.glsl.js`, `lights_toon_pars_fragment.glsl.js`). No three.js scene was rendered.
