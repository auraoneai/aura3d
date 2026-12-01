# Step s09-lights: what changes for existing Aura3D games and apps

No existing scene renders differently, and no existing scene compiles to a different shader program, unless it adopts
one of the options below. Three points need attention when you adopt them.

## `filter: "pcss"` and `lightSize` still draw the fixed kernel

Several games set `shadow: { filter: "pcss", lightSize: ... }` on their key light. Before this step that drew the
same fixed kernel as `"pcf"`, and `lightSize` was never read. That is unchanged: those games render exactly as they
did.

To get a shadow that is sharp at the contact point and soft far from it, add `contactHardening: true`.

Before (fixed kernel, `lightSize` ignored):

```ts
import { lights } from "@aura3d/engine";

const key = lights.key({ shadow: { filter: "pcss", lightSize: 0.8, softness: 2 } });
```

After (blocker search, penumbra grows with the distance from the caster):

```ts
import { lights } from "@aura3d/engine";

const key = lights.key({ shadow: { contactHardening: true, lightSize: 0.08, softness: 1 } });
```

Change the `lightSize` value when you do this. It is now the light's angular diameter in radians: the penumbra is
`lightSize` world units wide per world unit between the caster and the receiver. The values games carry today (0.3
to 1.2) were never read; as radians they ask for a penumbra as wide as the caster is far, which hits the 32-texel
radius cap at once. Use 0.02 to 0.2. `softness` becomes the radius at the contact point, in shadow-map texels.

Contact hardening costs 48 shadow-map samples per shadowed pixel where the fixed kernel takes 9. It adds no draw
call. Only `material.pbr` surfaces receive it; toon, Lambert, Phong, custom-shader and `material.shadow` surfaces
keep the fixed kernel.

## Passing a `lighting` app option turns the plain look off

`lighting.maxShadowedLights` and `lighting.shadowAutoUpdate` are app options. Passing any `lighting` option already
switched a simple lit scene from the plain look (Khronos PBR Neutral tone map) to the ACES path before this step;
these two options are new reasons to pass one. A game that sets `looks.preset(...)`, an `output` option or a post
effect is not on the plain look and sees no change.

If your game is on the plain look, either of these keeps its colours:

- Freeze shadows at runtime, which is not an app option: `app.lighting?.setShadowAutoUpdate?.(false)`.
- Give one light its own shadow camera, which needs no app option: `shadow: { camera: {} }`.

If you do pass a `lighting` option, add `output: { toneMapping: "neutral", neutralCurve: "khronos", exposure: 1 }`
to get the tone map back. A small difference in the lit colours remains (measured: a floor at rgb(86, 123, 36) on
the plain look reads rgb(94, 128, 53)).

## `lighting.maxShadowedLights` now does something

The option was accepted and ignored before. An app that already passes it now gets that many spot and point lights
casting shadows (capped at 6), each in its own block of the shadow atlas at 512 px per map or cube face, where the
quality tier allowed 0 to 4 lights in shared 256 px tiles. No game or app in this repository passes it.

## Several point lights can cast shadows

Before, one shadowed point light used the whole local shadow atlas, so a second one cast nothing.

Before (only the first lamp casts):

```ts
import { createAuraApp, lights, scene } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, {
  scene: scene()
    .add(lights.point({ position: [-3, 3, 0], distance: 20, shadow: true }))
    .add(lights.point({ position: [3, 3, 0], distance: 20, shadow: true }))
});
```

After (both cast):

```ts
import { createAuraApp, lights, scene } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, {
  lighting: { maxShadowedLights: 4 },
  scene: scene()
    .add(lights.point({ position: [-3, 3, 0], distance: 20, shadow: true }))
    .add(lights.point({ position: [3, 3, 0], distance: 20, shadow: true }))
});
```

Each light adds only the draws of the casters that reach each of its cube faces. Only `material.pbr` surfaces receive
these shadows.

## Spot and point lights have their own shadow map size and shadow camera

`shadow.mapSize` on a spot or point light was ignored: local lights shared 256 px tiles. It is read per light, with
`shadow.camera: { near, far, focus }`, when the app sets `lighting.maxShadowedLights` or the light sets
`shadow.camera`. A light that sets neither keeps its 256 px tile.

```ts
import { lights } from "@aura3d/engine";

const lamp = lights.spot({ position: [0, 6, 0], target: [0, 0, 0], shadow: { mapSize: 1024, camera: { near: 0.5, far: 12 } } });
```

## Static scenes can stop redrawing their shadows

Now possible without a workaround: `app.lighting?.setShadowAutoUpdate?.(false)` keeps the shadow maps, and
`app.lighting?.requestShadowUpdate?.()` redraws them once after you move a caster. A moved shadow light redraws them
by itself. A sun without a `shadow.fit` box redraws when the camera moves, so give the sun a `fit` box to keep its
maps under a moving camera. Neither call works on an app that renders in a worker: they throw there.

## Materials can choose the faces that cast their shadow

`shadowSide: "front" | "back" | "double"` on `material.pbr`, the classic materials and `material.custom`. A foliage
card that needed `doubleSided: true` only to cast from both sides can now stay single-sided for the camera:

```ts
import { material } from "@aura3d/engine";

const leaf = material.pbr({ color: "#3f7d3a", shadowSide: "double" });
```

It cannot be set on the materials of a loaded model.

## `fog: false` now works on `material.pbr`

`fog: false` is the per-material opt-out of scene fog. It worked on the classic materials (`material.lambert`,
`material.phong`, `material.toon`) and on `material.custom`, but a `material.pbr` surface (and its presets, such as
`material.metal`) was fogged all the same when the scene used `effects.fog`. It is now left out of the fog on WebGL2
and WebGPU.

This changes pixels for a scene that already sets `fog: false` on a PBR material inside `effects.fog`: that surface
loses the fog it was wrongly given. No game, app or example in this repository does so (the two uses of `fog: false`
there are a custom-shader material, which already worked, and a look setting that is not a material option). If you
relied on the fogged result, remove `fog: false`.

```ts
import { effects, material, primitives, scene } from "@aura3d/engine";

const stage = scene()
  .add(effects.fog({ density: 0.05, color: "#9fb4c8" }))
  .add(primitives.box({ size: 2, material: material.pbr({ color: "#ffffff" }) }).position(-2, 1, 0))               // fogged
  .add(primitives.box({ size: 2, material: material.pbr({ color: "#ffffff", fog: false }) }).position(2, 1, 0));   // not fogged
```

## Not changed: `decay` on point and spot lights is still ignored

A rendered check in this step found that `lights.point({ decay })` and `lights.spot({ decay })` have no effect on
either back end: every light falls off with the inverse square, whatever `decay` says. `distance` and `power` work.
This step did not fix it, on purpose: 14 point and spot lights in the games and examples of this repository set a
`decay` other than 2, and each of them would change brightness if the option were honoured. Treat `decay` as unread
until a release says otherwise, and set a light's reach with `distance` and `intensity`.
