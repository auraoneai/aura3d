# Effects and scene kits: what each one does, with an example that compiles

Every `ts` block on this page is typechecked against the public API by `tools/docs-codeblocks` (check `docs-effects-scene-kit-snippets-compile`). The pixel evidence for each item is a receipt under `evidence/receipts/<name>/<version>.json`, written by `tests/browser/effects-receipts.spec.ts` and `tests/browser/scenekits-receipts.spec.ts` on the remote runner (software WebGL2, so these show that the pixels change as described, not how fast a GPU draws them). A receipt records frame hashes, mean luma and non-black ratio. Claim labels are in [claims-and-boundaries.md](claims-and-boundaries.md).

## Effects

Add an effect to a scene with `.add(effects.<name>({ ... }))`; the full list of `effects.*` builders is in [the rendering guide](../rendering/README.md#effects-and-post-processing). The receipt for each effect compares a frame with the effect on against the same scene with it off.

### Ambient occlusion

`effects.ambientOcclusion` runs the `ssao` pass. Receipt `effects-ambient-occlusion`: the pass executed and the frame darkened where surfaces meet.

```ts
import { effects, lights, material, primitives, scene } from "@aura3d/engine";

export const withAmbientOcclusion = scene()
  .add(primitives.plane({ name: "floor", material: material.pbr({ color: "#9aa2ae" }) }).scale([9, 1, 9]))
  .add(primitives.box({ name: "crate", material: material.pbr({ color: "#dfe6f2" }) }).position(0, 0.5, 0))
  .add(lights.directional({ name: "key", position: [2.6, 4.2, 2.4], intensity: 2 }))
  .add(effects.ambientOcclusion({ name: "ao", intensity: 0.85, radius: 0.6 }));
```

### Colour grade

`effects.colorGrade` applies exposure, contrast, saturation, vibrance, temperature, tint, lift/gamma/gain, shadows/midtones/highlights and a `.cube` LUT. Receipt `effects-color-grade` covers two of them: saturation 0 removes chroma, and contrast 1.7 widens the luma spread.

```ts
import { effects, lights, material, primitives, scene } from "@aura3d/engine";

export const graded = scene()
  .add(primitives.box({ name: "block", material: material.pbr({ color: "#d9534f" }) }).position(0, 0.5, 0))
  .add(lights.directional({ name: "key", position: [2.6, 4.2, 2.4], intensity: 2 }))
  .add(effects.colorGrade({ name: "grade", saturation: 0.4, contrast: 1.3 }));
```

### Vignette

Receipt `effects-vignette`: the corners darken and the centre keeps its value. `smoothness` is the falloff exponent: 2 keeps the centre bright, below 1 darkens the whole frame.

```ts
import { effects, lights, material, primitives, scene } from "@aura3d/engine";

export const vignetted = scene()
  .add(primitives.box({ name: "block", material: material.pbr({ color: "#dfe6f2" }) }).position(0, 0.5, 0))
  .add(lights.directional({ name: "key", position: [2.6, 4.2, 2.4], intensity: 2 }))
  .add(effects.vignette({ name: "vignette", intensity: 0.5, smoothness: 2, roundness: 1 }));
```

### Depth of field

Receipt `effects-depth-of-field`: edge energy drops away from the focus distance. `focus` is a linear-distance fraction (0 is near, 1 is far).

```ts
import { effects, lights, material, primitives, scene } from "@aura3d/engine";

export const shallowFocus = scene()
  .add(primitives.box({ name: "near", material: material.pbr({ color: "#dfe6f2" }) }).position(0, 0.5, 0))
  .add(primitives.box({ name: "far", material: material.pbr({ color: "#d9534f" }) }).position(-1.6, 0.4, -3.2))
  .add(lights.directional({ name: "key", position: [2.6, 4.2, 2.4], intensity: 2 }))
  .add(effects.depthOfField({ name: "dof", focus: 0.02, aperture: 1, maxBlur: 8 }));
```

### Contact shadows (screen-space mask)

`effects.contactShadows` marches a screen-space mask through scene depth toward each shadow-casting light, and forward lighting multiplies it into that light's visibility (an absent mask is exactly 1.0). It is not the ambient-occlusion pass. It covers the sun and every shadow-casting spot and point light, up to 64, so a scene with shadowed lamps is darker near contacts than it was before 6.5. Pass `lights: "sun"` to keep the directional light only.

Receipt `evidence/receipts/effects-contact-shadows/<version>.json` (software WebGL2, 600x400, sun only): with the subject outside the shadow map the near-base floor darkens by about 25 luma (48% of that region changes) and the far floor is unchanged; where the shadow map already shadows the receiver the mask adds little (0.08% of the frame changes), so do not expect a second shadow there. Spot, point, mixed and glTF-extension cases were captured on a real Apple GPU on both backends (`examples/post-chain-verify/`).

- It needs a light with `shadow: true` and at least one node with `castShadow: true`. Otherwise nothing renders, `app.diagnostics().shadows.contactShadows.unavailable` says why (`no-shadow-casting-light`, or `no-shadow-casting-directional-light` with `lights: "sun"`), and one warning is logged.
- The quality tier changes the step count. It never drops lights.
- With only spot and point lights marched, a surface that no marched light reaches and that cannot block a lit one is left out of the mask's depth, the march stops at each spot's cone, and surfaces that have not moved for half a second are drawn in one merged draw (a surface that moves again leaves it in the same frame). The picture is the same. In Iron Crown's Crown Arena the mask takes about 13 depth draws a frame instead of 82 (6.5.2).
- A blocker deeper than twice the march length (`length`, default 0.25 m) is ignored, so thick casters darken only the band within that distance of the receiver.
- Orthographic cameras are supported; the mask is built for the main view only.

```ts
import { effects, lights, material, primitives, scene } from "@aura3d/engine";

export const grounded = scene()
  .add(primitives.plane({ name: "floor", material: material.pbr({ color: "#9aa2ae" }) }).scale([9, 1, 9]))
  .add(primitives.box({ name: "crate", material: material.pbr({ color: "#dfe6f2" }), castShadow: true }).position(0, 0.5, 0))
  .add(lights.directional({ name: "key", position: [2.6, 4.2, 2.4], intensity: 2, shadow: true }))
  .add(effects.contactShadows({ intensity: 1, length: 0.5 }));
```

### Particles, decals, paint and audio

These builders return nodes that draw as soon as you add them. The engine steps them, so do not call `step()` on a mounted one.

```ts
import { createAuraApp, effects, material, primitives, scene } from "@aura3d/engine";

const crate = primitives.box({ name: "crate", material: material.pbr({ color: "#c98b4b" }) }).position(0, 0.5, 0);
const paint = effects.meshPaint(crate, { resolution: 1024 });

export const app = createAuraApp("#stage", {
  scene: scene()
    .add(crate)
    .add(paint.toNode())
    .add(effects.gpuParticles({ count: 65536, depthCollision: true }).position(0, 3, 0))
    .add(effects.pixelVfx("explosion-fireball", { worldSize: 2 }).position(3, 1, 0))
});
paint.splat([0, 0.5, 0.5], [0, 0, 1], { kind: "paint", radius: 0.2, color: "#ff3355" });
```

- `effects.gpuParticles` simulates every requested particle on the GPU on both backends: a compute shader on WebGPU, transform feedback on WebGL2. With `depthCollision` they bounce off what is on screen this frame. A device with neither runs a CPU version capped at 8192 particles that collides with the ground plane (`GPU_PARTICLES_CPU_FALLBACK`).
- `effects.decal` draws one lit decal; `decals.gpuPool()` holds many, drawn with `scene().add(pool.toNode())`. The quality tier caps how many draw, evicting the oldest first (`DECAL_POOL_OVER_TIER_CAP`).
- `effects.meshPaint(target)` paints in the target's UV space. `toNode()` is an overlay that follows the target's full transform; `handle.texture` is the live paint for your own material.
- `effects.audioReactive({ source, bind: { nodes, passes } })` writes `audioBands`, `audioLevel` and `audioSpectrum` into the listed `material.custom` nodes and post passes each frame. Unbound, it drives nothing and says so (`AUDIO_REACTIVE_UNBOUND`).
- `effects.underwater`, `effects.ffxDenoise` and `renderer.upscaler` mount their own post pass while the node is in the scene. Do not also call `app.post.addPostPass(...)` for them.
- An effect node that no pass can draw raises `EFFECT_NO_CONSUMER` instead of failing silently.

### Sand, snow, mud and liquid

Every option and limit is in [Physics](../concepts/physics.md#sand-snow-mud-and-wet-sand).

```ts
import { createAuraApp, lights, physics, scene } from "@aura3d/engine";

const sand = physics.mpm({ material: "wet-sand", particles: 4608, cpuParticleCap: 4608, substeps: "auto" });
sand.emitBlock([0, 1, 0], [16, 16, 16]);
sand.emitBlock([0, 2.5, 0], [8, 8, 8], undefined, undefined, "snow");

const water = physics.fluidSurface({ position: [5, 0, 0] });
water.emitBlock([-0.4, 1, 0], [8, 16, 8]);
const spray = physics.whitewater({ source: water, position: [5, 0, 0] });

export const app = createAuraApp("#stage", {
  scene: scene().add(lights.sun({ elevationDeg: 40, intensity: 3 })).add(sand).add(water).add(spray)
});
```

- `physics.mpm` resolves spheres, boxes and capsules from the app's physics world inside the solver, with friction and the body's own motion, on WebGPU and on the CPU. It takes the first 16 that reach its bounds. Planes, hulls, meshes and heightfields, colliders past 16, and `coupling.twoWay` use a pass after the step, which on WebGPU follows the latest readback.
- A collider thinner than about 1.5 grid cells can let material through. Raise `gridResolution` or thicken the collider.
- `"wet-sand"` holds a shape that dry `"sand"` does not. Pass a material as the last argument of `emitBlock` or `emitSphere` to mix materials in one simulation. Each material draws in its own colour, and `color` paints only the node's own material. In a WebGPU test on an Apple M4 Mac (headless Chrome 159), 0.975 m columns stood 0.63 m (wet) and 0.14 m (dry) tall after 1.5 simulated seconds.
- Until a WebGPU device is attached, which happens after the app mounts, `physics.mpm` holds at most `cpuParticleCap` particles (default 4096, at most 8192). Check the number `emitBlock` returns, and emit after the first frame to fill a larger simulation.
- `substeps: "auto"` picks 1 to 32 from the cell size, the material stiffness and the fastest motion; the default is a fixed 4. The CPU fallback, which WebGL2 always uses, runs at most 2. With `"auto"` the simulation then runs in slow motion when 2 are too few; with a fixed count it keeps real speed, but mud can stay restless. Use `"auto"` for mud on WebGL2.
- `physics.fluidSurface` (`prototype`) draws a particle fluid as one liquid mesh. It runs on the CPU and is meant for small scenes. The default is 1,024 particles in a 2×2×2 container; give a larger container more particles or a larger `smoothingRadius`, or the liquid settles too thin to look smooth. `physics.whitewater` (`prototype`) adds spray, foam and bubbles to it; it reads the source and never steps it, so add it after the liquid at the same `position`.
- `renderer.pathTrace({ sampler: "sobol" })` is opt-in and leaves less noise than the default `"random"` in most cases. The [measurements](../rendering/README.md#sobol-against-random) name the scenes, machines and backends.
- The MPM, liquid surface and whitewater cases were captured on an Apple M4 Mac on both backends ([evidence](../../evidence/gpu-verify/6.7.0/summary.json)). Faint noise can remain in the reflections on curved water.

## Scene kits

A scene kit is a ready scene plus its own diagnostics. Mount one with `createAuraApp(selector, kit.toAppOptions())`. A kit built on its defaults must report no problems (`tests/unit/agent-api/scenekit-default-diagnostics.test.ts`), and each receipt shows two frames, one at start and one 90 frames later, so animated kits are proven to move. The kits supply scene content; the art direction, game rules and assets of your own product are still yours.

```ts
import { createAuraApp, sceneKits } from "@aura3d/engine";

const kit = sceneKits.materialLab();
export const app = createAuraApp("#stage", kit.toAppOptions());
export const problems = kit.diagnostics.problems;
```

```ts
import { createAuraApp, sceneKits } from "@aura3d/engine";

const kit = sceneKits.physicsPlayground();
export const app = createAuraApp("#stage", kit.toAppOptions());
```

```ts
import { createAuraApp, sceneKits } from "@aura3d/engine";

const kit = sceneKits.particleFountain();
export const app = createAuraApp("#stage", kit.toAppOptions());
```

```ts
import { createAuraApp, sceneKits } from "@aura3d/engine";

const kit = sceneKits.solarSystem();
export const app = createAuraApp("#stage", kit.toAppOptions());
```

```ts
import { createAuraApp, sceneKits } from "@aura3d/engine";

const kit = sceneKits.neonTunnel();
export const app = createAuraApp("#stage", kit.toAppOptions());
```

```ts
import { createAuraApp, sceneKits } from "@aura3d/engine";

const kit = sceneKits.dataViz();
export const app = createAuraApp("#stage", kit.toAppOptions());
```

```ts
import { createAuraApp, sceneKits } from "@aura3d/engine";

const kit = sceneKits.miniGolf();
export const app = createAuraApp("#stage", kit.toAppOptions());
```

```ts
import { createAuraApp, sceneKits } from "@aura3d/engine";

const kit = sceneKits.cityBlock();
export const app = createAuraApp("#stage", kit.toAppOptions());
```

```ts
import { createAuraApp, sceneKits } from "@aura3d/engine";

const kit = sceneKits.humanoidWalk();
export const app = createAuraApp("#stage", kit.toAppOptions());
```

`productViewer` takes a typed model asset from your own `src/aura-assets.ts` (`assets resolve` writes it), so the example takes the asset as a parameter:

```ts
import { createAuraApp, sceneKits } from "@aura3d/engine";

type ViewerAsset = Parameters<typeof sceneKits.productViewer>[0];

export function mountViewer(asset: ViewerAsset) {
  return createAuraApp("#stage", sceneKits.productViewer(asset).toAppOptions());
}
```
