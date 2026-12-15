# @aura3d/addons

Optional Aura3D modules for spatial DOM and vector output, alternative visual outputs, procedural objects and generators, editable geometry tools, and bounded worker tasks. Each module is independently authored for Aura3D. These entrypoints are separate from the engine root, and can be imported individually, for example:

```ts
import { WorkerPool } from "@aura3d/addons/utils/WorkerPool";
import { fractureConvex } from "@aura3d/addons/tools/Fracture";
```

Install the package alongside compatible Aura3D packages. Output effects use `@aura3d/rendering`; that package is declared as a dependency. DOM renderers require browser DOM objects when constructed. Each module documents its own input limits, ownership, teardown, and unsupported content. Generated geometry and outputs remain caller-owned unless the API explicitly transfers ownership.

## Choosing an outline width

Import `OutlineOutput` from `@aura3d/addons/effects/OutlineOutput`.
Local widths scale with the mesh. Choose `widthSpace: "world"` to compensate
for scale, or `widthSpace: "screen"` with the current viewport for a width
in framebuffer pixels. Set the default width to zero and provide `profiles`
to outline only selected materials. A material instance profile takes
precedence over its base material.

Pass the renderer's shader library for alpha cutouts. Keep the default
strict mode to reject unsupported silhouettes. Setting
`alphaMode: "geometry"` allows an approximate hull that can cover holes
in the visible surface.

The package provides source implementations; browser and hardware support claims require the applicable runtime evidence.
