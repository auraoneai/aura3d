# Lights and shadows: three.js r187 parity additions

This page documents the shadow options added in step 9 of the three.js r187 parity work. Every option here is
opt-in: a scene that does not use it compiles to the same shader programs and renders the same pixels as before.

Each capability was rendered and measured on software WebGL2 and on software WebGPU (SwiftShader), in
`tests/browser/parity-lights-shadows.spec.ts` and `tests/browser/parity-lights-shadows-webgpu.spec.ts`. Software
rendering shows that the shaders compile and draw the expected pixels. It is not evidence for a hardware GPU.

| Capability | three.js | Aura3D |
|---|---|---|
| Several point and spot lights casting at once | `light.castShadow = true` on each | `lighting.maxShadowedLights` |
| Per-light shadow map size and shadow camera | `light.shadow.mapSize`, `.camera.near`, `.camera.far`, `.focus` | `shadow.mapSize`, `shadow.camera` |
| Static shadow maps | `renderer.shadowMap.autoUpdate`, `.needsUpdate` | `lighting.shadowAutoUpdate`, `app.lighting.requestShadowUpdate()` |
| Faces that cast a shadow | `material.shadowSide` | `shadowSide` |
| Shadows from area lights | not available (`RectAreaLight` casts none) | `shadow: true` on `lights.rect`, `lights.softbox`, `lights.area` |
| Virtual, atlas and ray-traced shadows | not available | `shadows.vsm`, `shadows.atlas`, `shadows.rayTraced` ([rendering guide](../rendering/README.md#lights-shadows-and-global-illumination)) |
| Contact-hardening soft shadows (PCSS) | example `webgl_shadowmap_pcss` | `shadow.contactHardening`, `shadow.lightSize` |

## Before you pass a `lighting` option: the plain look

Two of the options below are set through `createAuraApp({ lighting: { ... } })`. Passing any `lighting` option tells
the engine that the app chose its own lighting, and that turns off the plain look. The plain look is the default
path for a simple lit scene (lights and geometry, no `looks.preset`, no `output` option): it uses the Khronos PBR
Neutral tone map, and it stops a neutral environment from adding its fill on top of a hemisphere or ambient light.
This rule existed before these options. It applies to `lighting.quality` and `lighting.model` as well.

So adding `lighting: { maxShadowedLights: 4 }` or `lighting: { shadowAutoUpdate: false }` to an app that was on the
plain look changes its colours. Measured on software WebGL2, on a scene with one directional light, one hemisphere
light and a `#6a8a3c` floor, the lit floor is:

| App options | Lit floor |
|---|---|
| none (plain look) | rgb(86, 123, 36) |
| `lighting: { maxShadowedLights: 4 }` | rgb(119, 152, 80) |
| the same, plus `output: { toneMapping: "neutral", neutralCurve: "khronos", exposure: 1 }` | rgb(94, 128, 53) |

Setting the output yourself brings back the tone map and most of the colour, but not all of it: the plain look also
changes how the direct light is shaded, and that part has no public switch.

```ts
import { createAuraApp, lights, primitives, scene } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, {
  lighting: { maxShadowedLights: 4 },
  output: { toneMapping: "neutral", neutralCurve: "khronos", exposure: 1 },
  scene: scene().add(lights.point({ shadow: true })).add(primitives.plane({ size: [10, 1, 10] }))
});
```

Who is not affected:

- A scene that sets `looks.preset(...)`, an `output` option or a post effect. It was never on the plain look.
- `app.lighting.setShadowAutoUpdate(false)` and `requestShadowUpdate()` at runtime. They are not app options, so
  they leave the plain look on. Use them to freeze shadows without changing colours.
- `shadowSide` and `shadow.contactHardening`. They are material and light options.

## Several point and spot lights casting at once

By default the quality tier decides how many spot and point lights cast a shadow (`low` 1, `medium` 1, `high` 2,
`ultra` 4), and one point light fills the local shadow atlas, so a second shadowed point light is dropped.

`lighting.maxShadowedLights` (a whole number, capped at 6) replaces that budget. Each shadowed spot or point light then gets its own block
of the atlas. A point light's six cube faces share one block, so six lights fit, and the atlas grows from 1024 px up
to 4096 px as needed. Lights beyond the caster budget render unshadowed, and `LOCAL_SHADOW_BUDGET_EXCEEDED` names them. Rect, softbox and area lights share the same budget; a two-sided panel uses two slots. `shadows.atlas({ maxLocalLights })` sets the budget from the scene instead of the app options. For selected casters, the active renderer
reports atlas allocation failures as `shadow.localLight:<index>` in `app.lighting.diagnostics().droppedFeatures`.

```ts
import { createAuraApp, lights, material, primitives, scene } from "@aura3d/engine";

const canvas = document.querySelector("canvas")!;
const white = material.pbr({ color: "#ffffff", roughness: 1 });

const app = createAuraApp(canvas, {
  lighting: { maxShadowedLights: 4 },
  scene: scene()
    .add(lights.point({ position: [-3, 3, 0], intensity: 30, distance: 20, shadow: true }))
    .add(lights.point({ position: [3, 3, 0], intensity: 30, distance: 20, shadow: true }))
    .add(primitives.plane({ size: [16, 1, 16], material: white, castShadow: false }))
    .add(primitives.box({ size: [0.6, 2, 0.6], material: white, castShadow: true }).position(0, 1, 0))
});

console.log(app.lighting?.diagnostics().localShadowLights); // 2: both lights cast
```

### Per-light map size and shadow camera

These options of a spot or point light's `shadow` are read per light when the app sets
`lighting.maxShadowedLights`, or when the light itself sets `shadow.camera`:

| Option | Meaning | Default |
|---|---|---|
| `mapSize` | Edge of a spot's map, or of one cube face of a point light, in px: 512, 1024, 2048 or 4096 | 512 |
| `camera.near` | Shadow camera near plane, world units | `clamp(far * 0.005, 0.01, 0.5)` |
| `camera.far` | Shadow camera far plane, world units. Casters beyond it are not drawn into this light's map | the light's `distance`, or 500 when `distance` is 0 |
| `camera.focus` | Spot lights only: the shadow camera's field of view as a fraction of the light cone, in (0, 1] | 1 |

```ts
import { lights } from "@aura3d/engine";

// A 1024 px map that covers the inner 80% of the cone, from 0.5 to 12 world units.
const lamp = lights.spot({
  position: [0, 6, 0],
  target: [0, 0, 0],
  angle: 0.5,
  shadow: { mapSize: 1024, camera: { near: 0.5, far: 12, focus: 0.8 } }
});

// A point light: each of its six cube faces is 1024 px.
const bulb = lights.point({ position: [2, 3, 1], distance: 15, shadow: { mapSize: 1024 } });
```

A light that sets `shadow.camera` gets its own atlas block without the app option, so `camera` and `mapSize` work
on an app that keeps the plain look (see above). The number of lights that cast is then still the quality tier's.
A light with neither keeps the shared 256 px tile, and its `mapSize` has no effect, as before.

### Cost

Each cube face and each spot map draws only the casters that reach its frustum. Measured on the two-point-light
scene above (one post, one floor):

| Scene | Shadow draws per frame |
|---|---|
| No shadowed light | 0 |
| One point light, `maxShadowedLights` set | 2 (the post spans two cube faces) |
| Two point lights, `maxShadowedLights` set | 4 |
| Two point lights, default budget | 6, and only the first light casts |

Limits: `material.pbr` and its presets receive these shadows. Classic materials (`material.lambert`,
`material.phong`, `material.toon`), `material.custom` and node-graph materials receive the sun's shadow only.

## Static shadow maps: `shadowAutoUpdate`

Shadow maps are redrawn every frame by default. For a scene whose shadow casters do not move, turn the updates off:
the next frame draws the maps and later frames keep them, so no shadow caster is drawn again.

```ts
import { createAuraApp, lights, primitives, scene } from "@aura3d/engine";

const canvas = document.querySelector("canvas")!;
const level = scene()
  .add(lights.directional({ position: [4, 8, 2], shadow: { fit: { center: [0, 0, 0], extent: 10 } } }))
  .add(primitives.plane({ size: [20, 1, 20], castShadow: false }))
  .add(primitives.box({ size: 1, castShadow: true }).position(0, 0.5, 0).runtime({ id: "door" }));

const app = createAuraApp(canvas, { lighting: { shadowAutoUpdate: false }, scene: level });

// Later: the door moves. Its shadow stays where it was until an update is requested.
app.nodes.require("door").setPosition?.(2, 0.5, 0);
app.lighting?.requestShadowUpdate?.(); // the next frame redraws the shadow maps once
```

The mode can also be changed at runtime:

```ts
import { createAuraApp, scene } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, { scene: scene() });

app.lighting?.setShadowAutoUpdate?.(false); // keep the maps of the next rendered frame
app.lighting?.setShadowAutoUpdate?.(true);  // redraw every frame again

const updates = app.lighting?.diagnostics().shadowUpdates;
console.log(updates?.renders, updates?.reuses); // frames that drew the maps, frames that reused them
```

What still redraws the maps while updates are off:

- `app.lighting.requestShadowUpdate()`: one redraw.
- A shadow light that moves or turns. The receivers shade with the light's current position, so maps drawn from an
  older position would put the shadow in the wrong place. Moving a caster does not redraw.
- A camera that moves, for a sun without a `shadow.fit` box. Such a sun fits its cascades to the view, so its maps
  are only valid for the view that drew them. Give the sun a `fit` box to keep its maps while the camera moves.

Measured on a scene with one sun, one floor and one box: a frame with updates on draws 3 times, a frame with
updates off draws 2 times (the box is not drawn into the shadow map). A frozen point light saves every face draw of
its casters.

`setShadowAutoUpdate` and `requestShadowUpdate` throw on an app that renders in a worker.

Replacing the scene redraws the maps: a kept frame is tied to the light objects it was drawn for.

## `shadowSide`: the faces that cast a shadow

By default a material casts with the faces it shows. `shadowSide` chooses the faces drawn into shadow maps without
changing what the camera sees:

| Value | Faces that cast |
|---|---|
| `"front"` | The front faces |
| `"back"` | The back faces |
| `"double"` | Both |

```ts
import { material, primitives } from "@aura3d/engine";

// A closed mesh that casts with its back faces. The stored depth then lies on the far side of the mesh, which
// removes self-shadow acne on its lit side.
const pillar = primitives.box({ size: [1, 4, 1], material: material.pbr({ color: "#c9c2b8", shadowSide: "back" }) });

// A single-sided leaf card that casts from both sides.
const leaf = primitives.plane({ size: [1, 1, 1], material: material.lambert({ color: "#3f7d3a", shadowSide: "double" }) });
```

It is accepted by `material.pbr` and its presets, by the classic materials and by `material.custom`. It changes the
cull mode of the caster's existing shadow draw, so it adds no draw call. Depth prepasses and outline passes keep the
material's own faces.

Limit: it cannot be set on the materials of a loaded model.

## Contact-hardening soft shadows: `shadow.contactHardening`

For directional shadows on the forward renderer, a nonzero `shadow.bias` is a signed offset
subtracted from the receiver's normalized depth before comparison. Invert the sign when porting
a three.js directional shadow bias. Omit the option or use `0` for Aura3D's automatic offset.

A fixed filter kernel makes a shadow equally soft everywhere. With `contactHardening: true` on a directional light,
each receiver searches the shadow map for the occluders around it and filters with a radius proportional to their
distance. The shadow is sharp where the caster touches the receiver and soft far from it.

```ts
import { lights, material, primitives, scene } from "@aura3d/engine";

const white = material.pbr({ color: "#ffffff", roughness: 1 });

const stage = scene()
  .add(lights.directional({
    position: [-6, 6, 0],
    target: [0, 0, 0],
    intensity: 2,
    shadow: { contactHardening: true, lightSize: 0.1, mapSize: 1024, fit: { center: [0, 0, 0], extent: 8 } }
  }))
  .add(primitives.plane({ size: [16, 1, 16], material: white, castShadow: false }))
  .add(primitives.box({ size: [0.2, 6, 2.4], material: white, castShadow: true }).position(-3, 3, 0));
```

| Option | Meaning | Default |
|---|---|---|
| `contactHardening` | Turns the blocker search on | `false` |
| `lightSize` | The light's angular diameter in radians. The penumbra is `lightSize` world units wide per world unit between the occluder and the receiver. The real sun is 0.0093 | 0.05 |
| `softness` | Filter radius at the contact point, in shadow-map texels | 1 |

The filter radius is capped at 32 shadow-map texels, so the widest penumbra is 64 texels. A smaller `mapSize` or a
larger shadow box makes each texel larger in world units, which allows a wider penumbra. A sun without a `fit` box
fits its cascades to the view, and on a close-up view the texels are small: the penumbra then reaches the cap a
short distance from the caster and stops widening. Measured on the wall scene below with an 8-unit-wide view and no
`fit` box, the edge is 5 px next to the wall and 7 px from there on, where the 16-unit box gives 4 to 15 px. Use a
`fit` box when the penumbra should keep growing.

`filter: "pcss"` without `contactHardening` keeps drawing the fixed kernel, as in every earlier release, and
`lightSize` alone has no effect. `filter: "hard"` turns contact hardening off.

Measured on the wall scene above (256 px frame, 32 px per world unit), width of the shadow's side edge between 10%
and 90% of the lit value:

| Occluder height above the floor | Contact hardening, `lightSize: 0.12` | Fixed kernel |
|---|---|---|
| 1.1 world units | 4 px | 1 px |
| 2.0 world units | 7 px | 1 px |
| 2.9 world units | 11 px | 1 px |
| 3.9 world units | 15 px | 1 px |

A floor lit from 10 degrees above the horizon shows no self-shadowing: every lit floor pixel has the same value as
with the fixed kernel.

### Cost

No extra draw call and no extra shadow pass. The cost is in the receiver's fragment shader: 48 shadow-map samples per
shadowed pixel (16 for the search, 32 for the filter), where the default kernel takes 9. A pixel with no occluder in
reach stops after the 16 search samples.

It is a separate shader program variant: only a draw that receives a contact-hardening shadow compiles it. On
software rendering, one 256 px frame of the wall scene took 51 ms with contact hardening and 46 ms with the fixed
kernel on WebGL2, and 73 ms against 64 ms on WebGPU. These numbers come from a shared machine and a software
rasteriser; measure on your target hardware.

Limits: directional lights only. `material.pbr` and its presets are the receivers; classic materials,
`material.custom` and the `material.shadow` catcher keep the fixed kernel.

## Per-material fog opt-out: `fog: false`

Linear, exponential and exponential-squared forward fog use camera-space depth in supported material
programs. Linear fog eases between `near` and `far` with the r187 smoothstep response. Fog is mixed
in scene-linear color before Aura3D's output transform. Explicit `linear`, `exp`, and `exp2`
scene fog modes default to zero height falloff. Set `heightFalloff` to author a height multiplier
on the legacy environment fog path.

`fog: false` keeps a material out of the scene fog (three.js `material.fog = false`). It already worked on the
classic materials and on `material.custom`; it now also works on `material.pbr` and its presets, where the scene fog
of `effects.fog` used to be applied regardless.

```ts
import { effects, material, primitives, scene } from "@aura3d/engine";

const stage = scene()
  .add(effects.fog({ density: 0.05, color: "#9fb4c8" }))
  .add(primitives.box({ size: 2, material: material.pbr({ color: "#ffffff" }) }).position(-2, 1, 0))
  .add(primitives.box({ size: 2, material: material.pbr({ color: "#ffffff", fog: false }) }).position(2, 1, 0));
```

Measured on WebGL2 and WebGPU with dense red fog over two white boxes: the box that keeps fog reads rgb(253, 46, 46),
and the box with `fog: false` reads rgb(209, 209, 209), the same as in the scene without fog. A material that opts
out draws with the fog-free program, so the option adds no cost.

## Hemisphere light

A pixel test on WebGL2 and WebGPU checks a white sphere lit only by a hemisphere light:

```ts
import { lights, material, primitives, scene } from "@aura3d/engine";

const stage = scene()
  .add(lights.hemisphere({ skyColor: "#0000ff", groundColor: "#ff0000", intensity: 1 }))
  .add(primitives.sphere({ size: 2, material: material.pbr({ color: "#ffffff", roughness: 1 }) }));
```

The sphere takes the sky color from above and the ground color from below, with an even mix at the
equator. Setting `intensity: 0.5` halves the light in linear color. The light uses its `position` as
its up axis, so `position: [0, -1, 0]` reverses the two colors. The test checks both
`material.lambert` and `material.pbr`.

`aura3d migrate three` still maps three.js `HemisphereLight` to `lights.ambient` and drops the ground
color. Use `lights.hemisphere` directly after migrating. The ground color cannot be changed with
`setLight`.

## Point and spot falloff

The point-light fixture measures these controls on WebGL2 and WebGPU:

| Option of `lights.point` | Result |
|---|---|
| default falloff | Inverse square. At 1, 2 and 3 world units along a floor 1 unit below the light, the floor receives 0.35, 0.09 and 0.03 of the value under the light |
| `distance` | The cutoff: with `distance: 2` the floor 2 units along is black |
| `power` (lumens) | Sets the intensity and wins over `intensity`: `power: 8 * Math.PI` renders the same frame as `intensity: 2` |
| `decay` | Sets the distance exponent. Use `2` for inverse square, `1` for inverse distance, and `0` for the range window alone |

`lights.point`, `lights.spot`, and the scene-level `PointLight` and `SpotLight` use the authored exponent.
Generated shaders keep inverse-square attenuation when they sample a photometric profile in absolute candelas.
Older scenes that relied on the previous fixed falloff can set `decay: 2` to restore it. To keep an authored
exponent, retune intensity at the intended subject distance and check nearby and distant surfaces in the same shot.
