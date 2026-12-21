# s04-materials: what changes for existing Aura3D games and apps

Scope of this step: per-material render-state options on `material.pbr`, its presets and `material.custom`, and `flatShading` on `material.pbr` and its presets.

## Summary

No shipped app or example changes its pixels because of this step. A material spec that does not use one of the new options compiles to the same render state as before (the lowering returns the previous state object untouched, and a unit test asserts it).

Three options that were accepted and ignored now take effect. I searched `apps/` and `examples/` for them with the TypeScript parser (1549 source files, 2704 `material.*` calls). The counts are below; none of the call sites is a PBR builder that would now look different.

## `side: "back"` on `material.pbr` and its presets now draws back faces only

Before, `material.pbr({ side: "back" })` drew front faces and reported `OPTION_IGNORED ... option "side" value "back" has no effect`. Now it culls front faces, as three.js `BackSide` does, and mesh ray queries hit the back faces.

```ts
// Before: drew the outside of the box and logged an OPTION_IGNORED note.
// After: draws the inside of the box.
primitives.box({ material: material.pbr({ color: "#e5e7eb", side: "back" }) });
```

Call sites in `apps/` and `examples/` that pass `side: "back"` to `material.pbr` or a preset: **0**.

The other `side` call sites, none of which changes:

| What | Count | Changes? |
| --- | --- | --- |
| `side: "back"` on a custom-shader spec (`material.custom`) | 5, plus 1 conditional | No. `material.custom` already honoured `side: "back"`. |
| `side: "double"` on a custom-shader spec | 174 | No. |
| `side: "front"` on a custom-shader spec | 4 | No. |
| `side: "double"` on `material.physical` | 2 | No. `"double"` already mapped to `doubleSided: true`. |

The five literal `side: "back"` custom-shader specs are the sky domes in `apps/showcase-roadster-rush/src/art/sky.ts:145`, `examples/heatsink-port/materials.ts:130`, `examples/ninja-runner-port/materials.ts:58` and `examples/silt-and-signal-port/world.ts:115` and `:139`. The conditional one is `examples/strange-orbit-port/materials.ts:96`. The two `material.physical` call sites are `apps/showcase-bank-shot/src/scene.ts:168` and `:363`.

Limit of the search: 58 `material.*` calls build their options with an object spread and set neither option directly, so a `side` or `depthTest` arriving through a spread variable would not be counted. I found no such variable when I searched for non-literal `side:` values near material code.

## `depthTest` on `material.pbr` and its presets now takes effect

Before, `material.pbr({ depthTest: false })` was dropped with `OPTION_IGNORED ... depthTest is not a material option`. Now the material ignores the depth buffer.

```ts
// Before: depth tested as usual, with an OPTION_IGNORED note.
// After: always drawn, whatever is in front of it.
primitives.box({ renderOrder: 20, material: material.pbr({ color: "#ffffff", unlit: true, depthTest: false }) });
```

Call sites in `apps/` and `examples/` that pass `depthTest` to `material.pbr` or a preset: **0**. Four custom-shader specs in `examples/drift-and-deliver-port/` (`fx.ts:304`, `headlights.ts:198`, `sky.ts:188`, `water.ts:133`) set `depthTest: true`, which was already honoured and is the default. `apps/asset-lookdev/src/three-adapter.ts:276` sets `depthTest: false` on a three.js shader object, not an Aura3D material.

## `flatShading` on `material.pbr` and its presets now takes effect

Before, `material.pbr({ flatShading: true })` was dropped with an `OPTION_IGNORED` note that told you to rebuild the geometry. Now each triangle is lit with its own face normal.

```ts
// Before: geometry had to be flattened by hand.
const flat = geometry.computeNormals(geometry.toNonIndexed(source));
geometry.custom(flat, { material: material.pbr({ color: "#7dd3fc" }) });

// After: one flag, the geometry is untouched.
geometry.custom(source, { material: material.pbr({ color: "#7dd3fc", flatShading: true }) });
```

Call sites in `apps/` and `examples/` that pass `flatShading`: **0**.

## `material.custom({ blending: "custom" })` is accepted when `blendEquation` is set

Before, `blending: "custom"` always threw `invalid-material-spec`. Now it is valid together with `blendEquation`, and still throws without it (the message names `blendEquation`). Call sites in `apps/`, `examples/` and `packages/` that pass `blending: "custom"` or `"subtractive"`: **0**.

## New options, no migration needed

Now possible without a workaround, on `material.pbr`, its presets and `material.custom`:

- Decals and coplanar surfaces without z-fighting: `polygonOffset: { factor: -2, units: -2 }`.
- Outlines and markers that show through walls: `depthFunc: "always"` or `depthTest: false`.
- Invisible occluders and depth-only passes: `colorWrite: false`.
- Portals, masks and stencil outlines: `stencil: { ref: 1, zPass: "replace" }` on the mask and `stencil: { func: "equal", ref: 1 }` on the content.
- Subtractive, min, max, screen and constant-colour blending: `blendEquation: { equation, src, dst }`.

See `docs/api/parity-material-options.md` for each option with an example.

## Not changed, and worth knowing

- The new options are not carried by `material.toon`, `matcap`, `normal`, `depth`, `shadow`, `distance`, `strata`, `caustics`, `lightBeam` or `material.node`, nor by imported models (`model(asset, { material })`, `materialOverrides`). On those they are ignored or rejected as before.
- An existing WebGPU defect, found while testing and not fixed here: on the WebGPU back end a blended material adds to the scene background instead of attenuating it. A red quad at opacity 0.5 over a `#0000ff` background reads [188,0,188] on WebGL2 and [188,0,255] on WebGPU. Blending over opaque geometry is correct on both. It affects existing `material.pbr({ opacity })` and `material.custom({ transparent: true })` alike and is not caused by this step. When it is fixed, transparent objects seen against the background on WebGPU will get darker, which is correct.
- An existing WebGPU limit, found while testing and not fixed here: a `material.custom` shader that supplies a WGSL fragment but no WGSL vertex stage is clipped in the near half of the depth range on WebGPU, because the default WGSL vertex stage does not remap clip depth to 0..1. The shipped custom shaders supply their own vertex stage and are not affected.
