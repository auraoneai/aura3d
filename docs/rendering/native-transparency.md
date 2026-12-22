# Weighted transparency

Transparent surfaces are normally sorted back to front, which goes wrong when they intersect or sort by the wrong centre.
Weighted blended transparency draws them in any order and composites the result:

```ts
import { createAuraApp, material, primitives, scene } from "@aura3d/engine";

export const app = createAuraApp("#app", {
  scene: scene()
    .transparencyMode("weighted")
    .add(primitives.sphere({ material: material.pbr({ color: "#4cc9f0", opacity: 0.4 }) }))
    .add(primitives.sphere({ material: material.pbr({ color: "#f72585", opacity: 0.4 }) }).position(0.5, 0, 0.3))
});
```

It works in ordinary apps on WebGL2 and WebGPU, with shadows, fog, environments, clipping, depth of field, MSAA, TAA,
transmission, splats, volumes, multiple views, custom shaders, and reversed or logarithmic depth. There is no triangle limit,
and the GPU only needs half-float blending. Additive and multiply blends draw in their own order-independent pass. Real-GPU
captures cover both backends (`examples/formats-verify/`).

`app.diagnostics().transparency` reports `mode: "weighted"`, `"sorted"` or `"failed"`. If one item cannot be drawn this way,
the whole group stays sorted, with a `WEIGHTED_TRANSPARENCY_*` code and a `reason` that names it. A lower-level `Renderer`
source takes `transparencyMode: "weighted"` and reports through `renderer.transparencyDiagnostics`.

Explicit `renderOrder` is honored across the split frame phases. Opaque items
ordered after the first transmissive item draw after the transmission capture
(they are not part of the refraction backdrop), and transmissive items
interleave with blended items in one `renderOrder`-sorted queue when their
orders overlap. Orders that would require blended color inside the opaque
capture, or opaque geometry moved past an opaque-phase consumer, fail with
`RENDER_ORDER_PHASE_CONFLICT`.

Weighted transparency approximates the final ordering of transparent surfaces.
It does not reproduce every depth-sorted composition; use the sorted path when
the scene depends on exact draw order.
