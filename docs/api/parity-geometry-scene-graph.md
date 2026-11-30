# Geometry and scene graph

This page covers the geometry and scene-graph capabilities added for parity with three.js r187.
Builders come from `@aura3d/engine`. Unless a section says otherwise, an existing default behaves
exactly as it did before.

## Cone primitive

`primitives.cone` and `instances.cone` build a cone with its apex on +Y. The cone is unit-sized, like
the cylinder and the sphere: base diameter 1 and height 1. A node `size` (or an instance `scale`)
therefore reads as width, height and depth, and a cone fills the same box as a cylinder of that size.

```ts
import { instances, material, primitives, scene } from "@aura3d/engine";

const village = scene()
  // 2 wide, 3 tall, 2 deep.
  .add(primitives.cone({ name: "roof", size: [2, 3, 2], position: [0, 3.5, 0], material: material.pbr({ color: "#a8482f" }) }))
  // One draw call; each canopy is 1.8 across and 2.2 tall before its own scale.
  .add(instances.cone({
    name: "canopies",
    size: [1.8, 2.2, 1.8],
    transforms: [{ position: [6, 2.1, 0] }, { position: [9, 2.1, -3], scale: 1.3 }],
    material: material.pbr({ color: "#2f6b34", roughness: 0.9 })
  }));
```

`params` sets the shape of the mesh itself. The fields match the arguments of three.js
`ConeGeometry`. For the same values the positions, normals, UVs and indices equal the ones three.js
produces (compared against buffers recorded from three.js 0.185.1 in
`tests/unit/aura3d-cli/migrate-three-fidelity.test.ts`):

| Field | Default | Meaning |
|---|---|---|
| `radius` | 0.5 | Base radius. three.js defaults to 1. |
| `height` | 1 | Height along Y, centred on the origin. |
| `radialSegments` | 32 | Sides around the axis (halved on the low quality tier when not set). |
| `heightSegments` | 1 | Rows along the height. |
| `openEnded` | `false` | Leave out the base cap. |
| `thetaStart`, `thetaLength` | 0, 2π | Partial sweep around the axis. |

```ts
import { primitives } from "@aura3d/engine";

// A six-sided open cone, 0.6 across and 2 tall, built at those dimensions (no `size` needed).
const spike = primitives.cone({ name: "spike", params: { radius: 0.3, height: 2, radialSegments: 6, openEnded: true } });
```

### Cones were twice as wide before

The base radius used to default to 1, so a cone was drawn twice as wide as its `size`. To keep that
look in an existing scene, add `radius: 1` to the cone's `params`:

```ts
import { instances, primitives } from "@aura3d/engine";

const transforms = [{ position: [0, 2.1, 0] as const }];

primitives.cone({ name: "roof", size: [2, 3, 2], params: { radius: 1 } });                       // 4 wide, as before
instances.cone({ name: "canopies", size: [1.8, 2.2, 1.8], params: { radius: 1 }, transforms }); // 3.6 wide, as before
```

When porting from three.js, write the radius whenever the three.js call relied on its default:
`new ConeGeometry()` is `primitives.cone({ params: { radius: 1 } })`.

Framing, ray queries and derived physics colliders treat a cone as its `size` box, which now matches
what is drawn. A cone with `params.radius` above 0.5 is drawn wider than that box, as before.

### Cones in a batched or instanced mesh

`batched.mesh().addGeometry` and `instances.mesh` accept a builtin primitive by name (its default
shape) or as `{ primitive, params }`:

```ts
import { batched, instances, material } from "@aura3d/engine";

const props = batched.mesh({ maxInstances: 16, material: material.pbr({ color: "#ffffff" }) });
const cone = props.addGeometry("cone");                                                           // unit cone
const marker = props.addGeometry({ primitive: "cone", params: { radius: 0.2, height: 0.6, radialSegments: 8 } });
props.addInstance(cone);
props.addInstance(marker);

const wideCones = instances.mesh({ primitive: "cone", params: { radius: 1 } }, material.pbr({ color: "#2f6b34" }), 100);
```

The cone is checked on the WebGL2 and the WebGPU backend with software rendering
(`tests/browser/parity-cone-unit-size.spec.ts`, `tests/browser/parity-cone-unit-size-webgpu.spec.ts`).
