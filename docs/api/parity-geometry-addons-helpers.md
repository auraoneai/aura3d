# Helpers, geometry utilities and addon geometry (three.js r187 parity)

This page covers what the `s07b-addons` parity step added: helpers that follow the object they
visualise, a view orientation gizmo, MikkTSpace tangents for custom geometry, extruded text from
typeface.json fonts, and a set of procedural presets. Every code block compiles on its own against
the public package.

Rendered results quoted here were measured on software WebGL2 and software WebGPU (SwiftShader).
They are not evidence for a real GPU.

| three.js | Aura3D | Import |
|---|---|---|
| `SkeletonHelper` | `helpers.skeletonOf(app, modelId)` | `@aura3d/engine` |
| `BoxHelper` | `helpers.boxOf(app, nodeId)` | `@aura3d/engine` |
| `DirectionalLightHelper`, `PointLightHelper`, `SpotLightHelper`, `HemisphereLightHelper`, `RectAreaLightHelper` | `helpers.lightOf(app, lightId)` | `@aura3d/engine` |
| `CameraHelper` | `helpers.cameraOf(app, { camera })`, `helpers.cameraFrustum({ camera })` | `@aura3d/engine` |
| `PlaneHelper` | `helpers.plane({ normal, constant })` | `@aura3d/engine` |
| `ArrowHelper` | `helpers.arrowMesh({ dir })` (solid head), `helpers.arrow({ dir })` (lines) | `@aura3d/engine` |
| `PositionalAudioHelper` | `helpers.positionalAudio({ innerAngle, outerAngle })` | `@aura3d/engine` |
| `ViewHelper` | `helpers.viewGizmo(app)`, `helpers.viewGizmoController(app)` | `@aura3d/engine` |
| `BufferGeometryUtils.computeMikkTSpaceTangents` | `computeAuraMikkTSpaceTangents(spec, mikk)` | `@aura3d/engine/geometry-tools` |
| `FontLoader.parse`, `Font.generateShapes`, `TextGeometry` | `parseTypeface(data)`, `font.generateShapes(text)`, `createAuraTextGeometry(text, font)` | `@aura3d/engine/geometry-tools` |
| `ImprovedNoise` | `createPerlinNoise3D()` | `@aura3d/engine/procedural` |
| `CurveExtras` | `curvePresets.*` | `@aura3d/engine/procedural` |
| `ParametricFunctions` | `surfacePresets.*` | `@aura3d/engine/procedural` |
| `GeometryUtils.hilbert2D`, `hilbert3D`, `gosper` | `hilbertCurve2D`, `hilbertCurve3D`, `gosperCurve`, `randomPointInTriangle` | `@aura3d/engine/procedural` |
| `BoxLineGeometry` | `boxLineGeometry(options)` | `@aura3d/engine/procedural` |
| `Lut` | `createColorMap(name, options)` | `@aura3d/engine/procedural` |
| `ColorConverter` (HSV) | `hsvToRgb`, `rgbToHsv` | `@aura3d/engine/procedural` |

## Live helpers

A live helper is bound to a scene object and follows it. It is mounted once as a single line node and
its vertex buffer is rewritten in place at the point of the frame where node transforms, animation
poses and light values are final, so it never lags its target by a frame and it creates no GPU buffer
after the first frame (unless the number of segments outgrows the buffer). Every live helper returns
the same handle:

```ts
import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";
import type { AuraLiveHelper } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, {
  scene: scene().add(primitives.box({ name: "crate" }).runtime({ id: "crate" }))
});
const outline: AuraLiveHelper = helpers.boxOf(app, "crate");
outline.setVisible(false);          // hide without removing
outline.update();                   // re-read the target now (rendered frames do this themselves)
const count = outline.segmentCount; // line segments written on the last update
const points = outline.positions;   // their world-space end points, two per segment
outline.dispose();                  // removes the line node and frees its GPU buffer
```

Options shared by all of them: `id` (runtime id of the helper's line node), `name`, `visible`,
`depthTest` (`false` draws over opaque geometry) and `renderOrder`.

Live helpers need a main-thread app. They throw on a worker app, because the frame signals they
listen to are raised in the render thread.

### Skeleton of a model

One line per bone, from each joint (blue) to its parent joint (green), drawn over the mesh. The lines
are written from the pose the model is rendered with on that frame: clips, cross-fades, IK, spring
bones, pose overrides and the model node's own transform. The helper is empty until the model has
loaded, and a model with no skin shows its node hierarchy.

```ts
import { createAuraApp, helpers, model, scene } from "@aura3d/engine";

const robot = model.unverifiedUrl("https://cdn.example.com/models/robot.glb");
const app = createAuraApp(document.querySelector("canvas")!, {
  scene: scene().add(model(robot, { name: "robot" }).runtime({ id: "robot" }))
});
app.nodes.require("robot").play("Walk", { loop: true });
const bones = helpers.skeletonOf(app, "robot", { color: "#0000ff", parentColor: "#00ff00" });
```

Measured on `soldier.glb` (48 bones drawn) playing its Run clip: over 30 animated frames the bone
lines pass through the right-hand bone's world position with an error of 0, the model moved 0.9 units
and the skeleton moved with it, and the device held the same number of GPU buffers on every frame.

### Bounding box of an object

The world-space box of the object and all its descendants on that frame. A node with a runtime id is
measured from what it drew; a descendant without one is measured from its world transform (a
primitive by its `size` box). A target with nothing drawable (an empty group, a light) uses
`handle.bounds()`.

```ts
import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, {
  scene: scene().add(primitives.box({ name: "crate", size: [1, 2, 1] }).runtime({ id: "crate" }))
});
const outline = helpers.boxOf(app, "crate", { color: "#ff8800" });
app.onFrame(() => { app.nodes.require("crate").translate(0.01, 0, 0); }); // the outline follows
```

### Light helpers

`helpers.lightOf` reads the light's kind and draws the matching glyph in the light's own colour: a
square and aim line (directional), a wire sphere (point), a cone (spot), a two-coloured octahedron
(hemisphere, ambient and probe lights) or an outlined rectangle (rect and softbox). It follows
`setPosition`, a moving parent group, `setLight({ direction, color, distance })` and running
`setLight` transitions, and draws nothing while the light is hidden. A hemisphere light's sky half
points along the direction of its authored position, the direction the renderer takes the sky colour
from.

```ts
import { createAuraApp, helpers, lights, primitives, scene } from "@aura3d/engine";

// A spot light with its defaults: 4 units above the origin, aimed at it, 30 degree half-angle, range 12.
const lamp = lights.spot().runtime({ id: "lamp" });
const app = createAuraApp(document.querySelector("canvas")!, {
  scene: scene()
    .add(primitives.plane({ size: [10, 10] }))
    .add(lamp)
    .add(lights.hemisphere({ skyColor: "#bcd7ff", groundColor: "#352f28" }).runtime({ id: "sky" }))
});
const cone = helpers.lightOf(app, "lamp");
const dome = helpers.lightOf(app, "sky", { size: 0.5 });
app.nodes.require("lamp").setPosition(2, 4, 0);           // the cone moves and re-aims with the light
app.nodes.require("lamp").setLight?.({ distance: 6 });    // the cone's length is the light's range
```

The static glyph for a hemisphere light, when no light node exists to bind to:

```ts
import { helpers, scene } from "@aura3d/engine";

scene().add(helpers.hemisphereLight({ position: [0, 3, 0], size: 0.5, skyColor: "#bcd7ff", groundColor: "#352f28" }));
```

### Camera frustum

`helpers.cameraOf` draws a frustum that follows a camera: near and far rectangles, side edges, the
eye cone, the up triangle, the view axis and the centre crosses. With no `camera` option it follows
the app's presented camera; pass a function to follow any other camera. An orthographic pose
(`orthographicSize`) draws a box. A pose describes a frustum that is symmetric about the view axis.
For an off-axis or sheared projection (`viewOffset`, `filmOffset`, `frameCorners`), pass the camera as
`{ viewProjection }` (column-major, clip z from -1 at the near plane to 1 at the far plane): the
frustum is then drawn by unprojecting the clip cube, so it shows exactly what the matrix projects.

```ts
import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
let angle = 0;
app.onFrame((frame) => { angle += frame.dt; });
const frustum = helpers.cameraOf(app, {
  camera: () => ({ position: [Math.cos(angle) * 3, 1, Math.sin(angle) * 3], target: [0, 0, 0], fov: 40, aspect: 16 / 9, near: 0.5, far: 4 })
});
```

A static frustum from a pose, and one from a view-projection matrix (here an off-axis frustum whose
near-plane window spans x from 0 to 2: the camera sees only what is to the right of its axis):

```ts
import { helpers, scene } from "@aura3d/engine";

// Column-major OpenGL frustum(left, right, bottom, top, near, far) for a camera at the origin looking down -Z.
const [l, r, b, t, n, f] = [0, 2, -1, 1, 1, 4];
const offAxis = [
  (2 * n) / (r - l), 0, 0, 0,
  0, (2 * n) / (t - b), 0, 0,
  (r + l) / (r - l), (t + b) / (t - b), -(f + n) / (f - n), -1,
  0, 0, (-2 * f * n) / (f - n), 0
];
scene()
  .add(helpers.cameraFrustum({ camera: { position: [0, 2, 6], target: [0, 1, 0], fov: 45, aspect: 16 / 9, near: 0.5, far: 20 } }))
  .add(helpers.cameraFrustum({ camera: { viewProjection: offAxis }, color: "#00e5ff" }));
```

### Any helper, live

`helpers.live` mounts any `helpers.*` builder (or `lines.segments`) and re-reads it every frame,
rewriting one buffer in place. Use it where `helpers.dynamic` was used: `dynamic` replaces the whole
line node whenever its data changes, `live` never does.

```ts
import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, {
  scene: scene().add(primitives.sphere({ name: "ball" }).runtime({ id: "ball" }))
});
const velocity = helpers.live(app, () => {
  const ball = app.nodes.require("ball").getWorldPosition();
  return helpers.arrow({ origin: ball, dir: [0, 1, 0], length: 1.5 });
});
```

## Static glyphs

```ts
import { helpers, scene } from "@aura3d/engine";

scene()
  // The plane y = 1 (normal . p + constant = 0), drawn 4 units wide with its diagonals and a normal tick.
  .add(helpers.plane({ normal: [0, 1, 0], constant: -1, size: 4, color: "#ffff00" }))
  // An arrow with a solid cone head. It is a group: move, rotate or remove it as one node.
  .add(helpers.arrowMesh({ origin: [0, 0, 0], dir: [1, 1, 0], length: 2, color: "#ff3355" }))
  // Inner and outer emission cones of a positional sound, full angles in degrees as on a PannerNode.
  .add(helpers.positionalAudio({ origin: [0, 1, 0], direction: [0, 0, -1], innerAngle: 60, outerAngle: 140, range: 3 }));
```

`helpers.arrowMesh` uses three's defaults: the head is 20% of the length and its base diameter 20%
of the head length. A mounted arrow is re-aimed through its group handle
(`app.nodes.require(id).setRotation(...)`); to change its length, remove it and add a new one.

## View orientation gizmo

`helpers.viewGizmo` draws the world axes for the current camera in a corner of the canvas. Clicking
an axis disc turns the camera to look along that axis at its target, keeping its distance.

```ts
import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
const gizmo = helpers.viewGizmo(app, { corner: "top-right", size: 96, duration: 0.3 });
gizmo.snapTo("+y"); // the same camera move a click on the Y disc makes
// gizmo.setVisible(false); gizmo.dispose();
```

The gizmo is a 2D canvas element placed over the corner of the app canvas, so it works the same on
both backends and costs no draw call. It is not drawn into the 3D canvas: `app.capture()` does not
contain it. The app canvas must be in the document.

When the active camera rig is an orbit rig (`createOrbitRig`), a snap sets the rig's angle targets,
so dragging keeps working and the rig's damping and pitch limits apply (a top view stops at the
rig's pitch limit, 85 degrees by default). Otherwise the pose is animated with `app.camera.setPose`
and holds until the app sets another pose or switches rig.

`helpers.viewGizmoController` is the same logic without a DOM element, for an app that draws its own
widget or binds view shortcuts:

```ts
import { createAuraApp, helpers, primitives, scene } from "@aura3d/engine";

const app = createAuraApp(document.querySelector("canvas")!, { scene: scene().add(primitives.box()) });
const controller = helpers.viewGizmoController(app, { duration: 0.3 });
window.addEventListener("keydown", (event) => {
  if (event.key === "7") controller.snapTo("+y"); // top view
  if (event.key === "1") controller.snapTo("+z"); // front view
});
const discs = controller.axes(128); // where to draw each axis end in a 128 px square, far to near
```

## MikkTSpace tangents

When recomputing both normals and tangents, call `computeAuraCreasedNormals` first. It smooths
matching crease edges across duplicated vertices while keeping their UVs separate. Use
`{ smoothAcrossSeams: false }` when disconnected shells share the same edge positions.

MikkTSpace is the tangent basis glTF, Blender and most texture bakers assume. The glTF importer
already generates it for assets without tangents; `computeAuraMikkTSpaceTangents` does the same for
geometry built in code. As in three.js, the MikkTSpace implementation is passed in (the `mikktspace`
npm package, or any module with the same `generateTangents` function).

```ts
import { computeAuraMikkTSpaceTangents } from "@aura3d/engine/geometry-tools";
import type { AuraMikkTSpaceModule } from "@aura3d/engine/geometry-tools";

// The `mikktspace` npm package has this shape: `import * as mikk from "mikktspace"`.
declare const mikk: AuraMikkTSpaceModule;
const quad = {
  kind: "aura-custom-geometry" as const,
  positions: [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0],
  normals: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1],
  uvs: [0, 0, 1, 0, 1, 1, 0, 1],
  indices: [0, 1, 2, 0, 2, 3]
};
const { geometry, tangents } = computeAuraMikkTSpaceTangents(quad, mikk);
// 6 corners, tangents.length === 24, every tangent is +X.
const withTangents = { ...geometry, tangents };
```

The geometry is converted to a non-indexed triangle list first, because MikkTSpace assigns tangents
per triangle corner. `negateSign` defaults to `true` (the glTF UV convention), as in three.js.

Attach the returned `tangents` to the expanded geometry to use them with a standard normal-mapped
material. Each corner has four finite float32 components, with handedness in `w`. Omit `tangents`
to derive the normal-map basis in the shader. You can also bind the array as a named attribute for
a `material.custom` shader.

## Extruded text from a font

`parseTypeface` reads a typeface.json font (the JSON outline format produced by facetype.js) and
`createAuraTextGeometry` extrudes its glyph outlines. This is the path for 3D text in a real
typeface; `text3D` builds block glyphs or flat SDF quads.

```ts
import { createAuraApp, geometry, material, scene } from "@aura3d/engine";
import { createAuraTextGeometry, parseTypeface } from "@aura3d/engine/geometry-tools";
import type { AuraTypefaceData } from "@aura3d/engine/geometry-tools";

async function main() {
  const data = (await (await fetch("/fonts/helvetiker_regular.typeface.json")).json()) as AuraTypefaceData;
  const font = parseTypeface(data);
  const text = createAuraTextGeometry("Aura3D", font, {
    size: 1, depth: 0.25, curveSegments: 8, align: "center", bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02
  });
  createAuraApp(document.querySelector("canvas")!, {
    scene: scene().add(geometry.multiMaterial(text.geometry, [material.pbr({ color: "#f2c14e" }), material.pbr({ color: "#7a4f1d" })], { name: "title" }))
  });
}
void main();
```

- The text lies in the XY plane with the first line's baseline at y = 0, from z = 0 to z = `depth`.
- Defaults are three's: `size` 100, `depth` 50, `curveSegments` 12, no bevel. `depth: 0` builds flat text.
- Extruded text has two groups: material index 0 is the front and back faces, index 1 the sides and
  bevel. `geometry.custom` draws both with one material; `geometry.multiMaterial` gives each its own.
- `align` (`left`, `center`, `right`), `letterSpacing` and `lineHeight` lay out lines; `\n` starts a line.
- `font.measure(text, size)` returns the width and height without building geometry, and
  `font.generateShapes(text, size)` returns the glyph contours with their holes.
- A character the font lacks is drawn with the font's `?` glyph and listed in `unsupportedCharacters`.
- Limits: one font per call, left-to-right layout by advance width with no kerning, ligatures or
  bidirectional text; a contour may have at most 8192 vertices; a glyph whose outline crosses itself
  is rejected with an error that names the character.

## Procedural presets

All of these are on `@aura3d/engine/procedural` and return plain data or a custom geometry spec.

### Classic Perlin noise

```ts
import { createPerlinNoise3D, heightfieldGeometry } from "@aura3d/engine/procedural";

const noise = createPerlinNoise3D();     // Perlin's reference permutation
const value = noise(3.14, 42, 7);        // 0.13691995878400012
const seeded = createPerlinNoise3D(42);  // a different, repeatable field
const hills = heightfieldGeometry({ size: 20, segments: 64, heightAt: (x, z) => noise(x * 0.3, 0, z * 0.3) * 2 + seeded(x, 0, z) * 0.1 });
```

This is a different function from `createSimplexNoise3D`: it is 0 at every integer lattice point and
matches other implementations of the 2002 algorithm, three's `ImprovedNoise` included, to within
floating-point rounding (differences of about 1e-16).

### Named curves

`curvePresets` has 14 curves: `grannyKnot`, `heart`, `viviani`, `knot`, `helix`, `trefoilKnot`,
`torusKnot`, `cinquefoilKnot`, `trefoilPolynomialKnot`, `figureEightPolynomialKnot` and
`decoratedTorusKnot4a`, `4b`, `5a`, `5c`. Each takes an optional uniform scale and plugs into
`sweepGeometry` and `sampleCurve`. The default scale is 1; three's `CurveExtras` classes default to
larger scales (granny 20, heart 5, Viviani 35, knot 50, helix 30, trefoil, torus, cinquefoil and
trefoil polynomial 10, figure-eight polynomial 1, decorated torus knots 40). Pass that number to get
the same points as three for the same `t`.

```ts
import { geometry, material, scene } from "@aura3d/engine";
import { curvePresets, sweepGeometry } from "@aura3d/engine/procedural";

const knot = sweepGeometry({ path: curvePresets.trefoilKnot(0.5), steps: 160, radius: 0.12, radialSegments: 10 });
const spring = sweepGeometry({ path: curvePresets.helix({ radius: 1, height: 3, turns: 6 }), steps: 200, radius: 0.05 });
scene()
  .add(geometry.custom(knot, { name: "knot", material: material.pbr({ color: "#d9a441", roughness: 0.35 }) }))
  .add(geometry.custom(spring, { name: "spring", position: [3, 0, 0], material: material.pbr({ color: "#8899aa" }) }));
```

### Surface functions

`surfacePresets` has `plane`, `sphere`, `torus`, `klein`, `mobius` and `mobius3d` for
`parametricSurface({ fn })`. `klein`, `mobius`, `mobius3d` and `plane` return the same point as
three's `ParametricFunctions` for the same `(u, v)`.

```ts
import { geometry, material, scene } from "@aura3d/engine";
import { parametricSurface, surfacePresets } from "@aura3d/engine/procedural";

const strip = parametricSurface({ fn: surfacePresets.mobius(), uSegments: 8, vSegments: 96 });
const bottle = parametricSurface({ fn: surfacePresets.klein(), uSegments: 32, vSegments: 64, wrapU: true });
scene()
  .add(geometry.custom(strip, { name: "strip", material: material.pbr({ color: "#5b8def", side: "double" }) }))
  .add(geometry.custom(bottle, { name: "bottle", position: [6, 0, 0], scale: 0.2, material: material.pbr({ color: "#e86a92", side: "double" }) }));
```

### Space-filling curves and box lines

```ts
import { geometry, lines, scene } from "@aura3d/engine";
import { boxLineGeometry, gosperCurve, hilbertCurve2D, hilbertCurve3D, randomPointInTriangle, seededRandom } from "@aura3d/engine/procedural";

// three's hilbert2D(center, size, iterations) is hilbertCurve2D({ center, size: 2 * size, order: iterations + 1 }),
// drawn in the XZ plane there and in the XY plane here. three's gosper(size) is gosperCurve({ order: 4, step: size })
// without its first point. hilbertCurve3D visits the same cells as three's hilbert3D, one face neighbour at a
// time, but above order 1 in a different order: the 3D Hilbert curve has several variants and this is another one.
const flat = hilbertCurve2D({ order: 4, size: 8 });   // 256 points, each one cell from the last
const cube = hilbertCurve3D({ order: 2, size: 4 });   // 64 points through every cell of a 4 x 4 x 4 grid
const flake = gosperCurve({ order: 3, step: 0.2 });   // 344 points on a hexagonal lattice
const random = seededRandom(7);
const sample = randomPointInTriangle([0, 0, 0], [1, 0, 0], [0, 1, 0], random); // uniform over the area
const room = boxLineGeometry({ width: 6, height: 3, depth: 6, widthSegments: 12, heightSegments: 6, depthSegments: 12 });

scene()
  .add(lines.line({ points: flat.map(([x, y]) => [x, y, 0] as const), material: { color: "#35c2ff" } }))
  .add(lines.line({ points: cube, material: { color: "#ff7ad9" } }))
  .add(lines.line({ points: flake.map(([x, y]) => [x, y, 0] as const) }))
  .add(geometry.custom(room, { name: "room", position: [0, 1.5, 0], material: { color: "#808080", unlit: true } }))
  .add(lines.segments({ points: [[0, 0, 0], sample] }));
```

### Colour maps and HSV

`createColorMap` turns a data value into a colour through a table of colour stops. Built-in maps:
`rainbow`, `cooltowarm`, `blackbody`, `grayscale`; or pass your own stops as `[position, 0xRRGGBB]`.

By default a stop is the colour seen on screen, and `color()` converts it to linear light for a vertex
colour. three's `Lut` reads its stops as linear values, so its mid-tones display lighter than the
stop's hex; `stopColorSpace: "linear"` gives those same numbers from `color()`.

```ts
import { geometry, material, scene } from "@aura3d/engine";
import { createColorMap, heightfieldGeometry, hsvToRgb, rgbToHsv } from "@aura3d/engine/procedural";

const elevation = createColorMap("cooltowarm", { min: -1, max: 1, steps: 64 });
const terrain = heightfieldGeometry({
  size: 20, segments: 64,
  heightAt: (x, z) => Math.sin(x * 0.5) * Math.cos(z * 0.5),
  colorAt: (_x, _z, height) => elevation.color(height)   // linear RGBA for a vertex colour
});
// A white material lets the vertex colours show unchanged.
scene().add(geometry.custom(terrain, { name: "terrain", material: material.pbr({ color: "#ffffff", roughness: 0.95 }) }));

const css = elevation.css(0.25);          // "#rrggbb" for a legend
const strip = elevation.toPixels(256);    // RGBA8, 256 x 1, for a legend image or a lookup texture
const custom = createColorMap([[0, 0x000000], [0.5, 0xff0000], [1, 0xffff00]], { min: 0, max: 100 });
const orange = hsvToRgb(1 / 12, 1, 1);    // [1, 0.5, 0]
const { h, s, v } = rgbToHsv(1, 0.5, 0);  // hue as a fraction of a turn
```
