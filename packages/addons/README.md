# @aura3d/addons

Optional, independently authored modules that sit beside the engine: DOM and SVG output, alternative visual outputs, procedural objects and environment generators, editable geometry tools and a worker pool. None of them is imported by `@aura3d/engine`; pull in only the subpath you need.

Published on npm as `@aura3d/addons` (depends on `@aura3d/engine`, `@aura3d/rendering`, `@aura3d/scene`). The root entry `@aura3d/addons` re-exports every module; each module also has its own subpath:

| Subpath | Exports | What it does |
|---|---|---|
| `@aura3d/addons/renderers/SpatialDOMRenderer` | `SpatialDOMRenderer`, `HTMLMesh` | Places DOM elements at 3D anchors (CSS3D-style labels and panels, optional depth/occlusion test); `HTMLMesh` binds an element's rendering to a mesh texture and forwards scene hits as DOM clicks. |
| `@aura3d/addons/renderers/VectorRenderer` | `VectorRenderer` | Projects triangles, lines and points to flat-styled SVG (painter-ordered; no lighting or textures). |
| `@aura3d/addons/effects/StereoOutputs` | `StereoOutput` | Side-by-side, over-under, anaglyph and parallax-barrier stereo output from a renderer. |
| `@aura3d/addons/effects/AsciiOutput` | `AsciiOutput` | Renders a frame as bounded ASCII text (luminance to characters, inserted as text). |
| `@aura3d/addons/effects/OutlineOutput` | `OutlineOutput` | Inverted-hull outlines that follow morph and skin poses; local, world or screen-space widths and per-material profiles. |
| (root only) `@aura3d/addons` | `resolvePixelScene`, `retroSceneMaterial`, `radialGradientMask` | Pixel-art output: a retro material, a radial mask and a nearest-neighbour resolve guided by normals and depth. |
| `@aura3d/addons/objects/MarchingCubes` | `MarchingCubes`, `createMarchingCubes` | Editable scalar-field isosurfaces (metaball-style) as custom geometry. |
| `@aura3d/addons/objects/SpecializedObjects` | `createGroundedSky`, `createShadowProjection`, `VolumeView`, `createVolumeView`, `VolumeSlice`, `createVolumeSlice` | Grounded sky domes (gradient or panorama), planar projected shadows, and volume rendering and slicing. |
| `@aura3d/addons/generators/EnvironmentGenerators` | `generateTerrain`, `generateTree`, `generateForest`, `generateCityLots`, `generateCity`, `generateStreetAsset`, `generateStreetAssets` | Seeded, bounded procedural meshes. Parts are `AuraCustomGeometrySpec`s for `geometry.custom` or `instances.custom`; terrain also returns `surfaceAt`, `sampleSlope` and grass/rock masks. |
| `@aura3d/addons/tools/Sculptor` | `Sculptor`, `SculptController`, `applySculptStroke` | Reversible brush strokes on editable triangle geometry. |
| `@aura3d/addons/tools/TubePainter` | `TubePainter` | Paints tubes along a growing polyline (3D drawing). |
| `@aura3d/addons/tools/Fracture` | `fractureConvex` | Deterministic CPU fracture of closed convex meshes into fragments. |
| `@aura3d/addons/utils/WorkerPool` | `WorkerPool`, `WorkerPoolError`, `installWorkerPoolHandler` | Bounded worker pool with queue limits, abort signals and transferables. |

The engine has its own procedural surface too: `@aura3d/engine/procedural`, `@aura3d/engine/geometry-tools` and `@aura3d/engine/sculpt` (see the [API surface map](../../docs/agents/api-surface.md)). Use the addons when you want one of the specific modules above.

## Example: procedural terrain in a root scene

```ts
import { generateTerrain } from "@aura3d/addons/generators/EnvironmentGenerators";
import { createAuraApp, geometry, lights, material, scene } from "@aura3d/engine";

const terrain = generateTerrain({ seed: 7, columns: 64, rows: 64, size: [60, 60], height: 6 });
const world = scene().add(lights.sun()).add(lights.ambient({ intensity: 0.3 }));
for (const part of terrain.parts) {
  world.add(geometry.custom(part.geometry, { material: material.pbr({ color: "#6f8a4a", roughness: 0.9 }) }));
}
createAuraApp("#app", { scene: world });
console.log(terrain.triangleCount, terrain.surfaceAt(0, 0));
```

## Ownership and limits

- Generated geometry and outputs are caller-owned unless an API says it transfers ownership; each result has `dispose()`.
- DOM renderers need browser DOM objects when constructed.
- Modules bound their inputs (for example `generateTerrain` accepts 2 to 1024 columns and rows, `fractureConvex` caps fragments and triangles) and throw on out-of-range values.
- `OutlineOutput`: `widthSpace: "world"` compensates for object scale, `"screen"` gives framebuffer-pixel widths; default `alphaMode` is strict and rejects unsupported cutout silhouettes.
- Browser and hardware claims for these modules need their own runtime evidence ([claims and boundaries](../../docs/agents/claims-and-boundaries.md)).

Tests: `tests/unit/addons/`.
