# @aura3d/math

Aura3D's math library: immutable vectors, matrices, quaternions and colors, bounds and intersection shapes, curves (Bezier, Catmull-Rom, NURBS), interpolants, easing, triangulation, an octree, a convex hull and seeded random numbers. It has no dependencies and runs in browsers, workers and Node.

Published on npm as `@aura3d/math` with two entry points:

| Import | What it is |
|---|---|
| `@aura3d/math` (also `@aura3d/engine/math`) | Immutable value types: every method returns a new instance. |
| `@aura3d/math/three` | Mutable classes with three.js-style method names and semantics (methods mutate and return `this`, `target` out-parameters, `null` on a miss), for porting three.js math code. Convert with `fromImmutable(v)` / `toImmutable()`. |

App code normally imports from `@aura3d/engine/math`, which is the same module as `@aura3d/math`. Scene-builder code rarely needs these classes: `scene()` nodes take plain `[x, y, z]` tuples.

## What it provides (`@aura3d/math`)

| Area | Exports |
|---|---|
| Vectors and rotations | `Vector2`, `Vector3`, `Vector4`, `Quaternion`, `Euler`, `Spherical`, `Cylindrical` |
| Matrices and transforms | `Matrix3`, `Matrix4` (`compose`, `perspective`, `orthographic`, `frustum`, `lookAt`, `transformPoint`), `Transform` |
| Color | `Color`, `HSL`, `hslToRgb`, `srgbToLinear`, `linearToSrgb` |
| Bounds and shapes | `Box3`, `Sphere`, `Plane`, `Ray`, `Frustum`, `Triangle`, `Line3`, `Capsule`, `OBB`, `Octree` (ray, box, sphere and capsule queries) |
| Convex hull | `ConvexHull`, `ConvexHullFace`, `HalfEdge`, `VertexNode`, `VertexList` |
| Curves and paths | `Curve`, `CurvePath`, `Path`, `Shape`, `ShapePath`, `LineCurve`, `LineCurve3`, `ArcCurve`, `EllipseCurve`, `SplineCurve`, `CatmullRomCurve3`, `ClampedCatmullRomCurve3`, `CubicBezierCurve`, `CubicBezierCurve3`, `QuadraticBezierCurve`, `QuadraticBezierCurve3`, `NURBSCurve`, `NURBSSurface`, `NURBSVolume`, `NURBSUtils` |
| Interpolants | `Interpolant`, `LinearInterpolant`, `CubicInterpolant`, `DiscreteInterpolant`, `BezierInterpolant`, `QuaternionLinearInterpolant` |
| Triangulation | `ShapeUtils`, `triangulateShape`, `triangulatePolygonBatch`, `earcut`, `earcutAsync`, `shapeArea`, `isClockWise` |
| Scalar helpers | `MathUtils`, `clamp`, `lerp`, `inverseLerp`, `smoothstep`, `smootherstep`, `damp`, `mapLinear`, `pingpong`, `euclideanModulo`, `degToRad`, `radToDeg`, `DEG2RAD`, `RAD2DEG`, power-of-two helpers, `generateUUID` |
| Easing | `Easing` (linear, quad, cubic, quart, quint, sine, expo, circ, back, elastic and bounce in/out/inOut, plus `spring`) |
| Random | `SeededRandom` (`nextFloat`, `range`, `int`, `fork(label)`), `seededRandom`, `randInt`, `randFloat`, `randFloatSpread` |
| Spherical harmonics | `SphericalHarmonics3` |

`@aura3d/math/three` exports mutable `Vector2`, `Vector3`, `Vector4`, `Matrix2`, `Matrix3`, `Matrix4`, `Quaternion`, `Euler`, `Color`, `ColorManagement`, `Box2`, `Box3`, `Sphere`, `Plane`, `Ray`, `Line3`, `Triangle`, `Frustum`, `FrustumArray`, `Spherical`, `Cylindrical`, `SphericalHarmonics3` and the color-space constants (`SRGBColorSpace`, `LinearSRGBColorSpace`, ...).

## Example

```ts
import { Matrix4, Quaternion, SeededRandom, Transform, Vector3, Easing, lerp } from "@aura3d/engine/math";

const position = new Vector3(1, 0, 0).add(Vector3.up);          // returns a new Vector3
const rotation = Quaternion.fromAxisAngle(Vector3.up, Math.PI / 2);
const world = Matrix4.compose(position, rotation, Vector3.one);
console.log(world.transformPoint(new Vector3(0, 0, 1)).toArray());

const local = new Transform(new Vector3(0, 2, 0));
console.log(local.toMatrix4().elements.length); // 16

const random = new SeededRandom(42);
console.log(random.range(0, 10), random.fork("enemies").int(0, 4));
console.log(lerp(0, 10, Easing.quadInOut(0.5)));
```

Porting three.js math that mutates in place:

```ts
import { Vector3 } from "@aura3d/math/three";

const v = new Vector3(1, 2, 3);
v.add(new Vector3(1, 0, 0)).multiplyScalar(2); // mutates v, returns v
console.log(v.x, v.y, v.z); // 4 4 6
```

`Easing` functions assert that their input is in [0, 1]; back, elastic, bounce and spring may overshoot by design.

## Related

- `@aura3d/engine/v5/math/hull`: a separate, opt-in convex hull entry with its own small `HullVector3` / `HullRay` types (see [API surface map](../../docs/agents/api-surface.md)).
- `@aura3d/engine/scene/math`: tuple-based `Vec3` / `Quat` / `Mat4` helpers used by the scene graph ([`@aura3d/scene`](../scene/README.md)).
- [three.js to Aura3D](../../docs/agents/threejs-to-aura3d.md) for the rest of a port.

Tests: `tests/unit/math/`.
