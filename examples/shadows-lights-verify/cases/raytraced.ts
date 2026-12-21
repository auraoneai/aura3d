/**
 * `shadows.rayTraced` cases: the sun's visibility is traced per pixel against a BVH of the casters' triangles (WebGL2
 * and WebGPU run the same trace). Budgets are median frame times at 1280x720, device pixel ratio 1, on an Apple
 * M-series GPU.
 */
import { camera, lights, material, primitives, scene, shadows } from "@aura3d/engine";
import type { AuraApp } from "@aura3d/engine";
import type { VerifyCase } from "../caseTypes";

function floor() {
  return primitives.plane({ name: "floor", size: [24, 1, 24], material: material.pbr({ color: "#b9b4aa", roughness: 0.9 }) });
}

function sun(position: readonly [number, number, number]) {
  return lights.directional({ name: "sun", position: [...position], target: [0, 0, 0], intensity: 3, shadow: true });
}

function rayTracedDiagnostics(app: AuraApp): unknown {
  const lighting = (app as unknown as { lighting?: { diagnostics?: () => { contactShadows?: { rayTraced?: unknown } } } }).lighting;
  return lighting?.diagnostics?.().contactShadows?.rayTraced ?? null;
}

export const RAY_TRACED_CASES: readonly VerifyCase[] = [
  {
    id: "rt-sun-hard",
    title: "Ray-traced hard sun shadow: thin pole and fence slats",
    build: () => {
      const stage = scene()
        .camera(camera.perspective({ position: [5.5, 4, 7.5], target: [0, 0.6, 0], fov: 45 }))
        .add(lights.ambient({ intensity: 0.15 }))
        .add(sun([6, 9, 3]))
        .add(floor())
        .add(primitives.cylinder({ name: "pole", size: [0.06, 2.4, 0.06], material: material.pbr({ color: "#3d4450", roughness: 0.5 }) }).position(-1.5, 1.2, 0))
        .add(shadows.rayTraced({ sunAngularRadius: 0 }));
      for (let i = 0; i < 9; i += 1) {
        stage.add(primitives.box({ name: `slat-${i}`, size: [0.08, 1.2, 0.04], material: material.pbr({ color: "#7a5a3c", roughness: 0.7 }) })
          .position(0.2 + i * 0.22, 0.6, -0.8));
      }
      return stage;
    },
    frameBudgetMs: { webgl2: 9, webgpu: 8 },
    criteria: [
      "The pole's shadow is a single continuous dark line on the floor starting exactly at the pole's base (no gap between pole and shadow, i.e. no peter-panning).",
      "Nine separate slat shadows with lit gaps between them; each gap is at least as wide as on screen between the slats themselves and edges are sharp (sunAngularRadius 0: no penumbra blur wider than ~2 px).",
      "The lit floor away from the shadows is uniform: no acne stripes, moire or speckle; the upward faces of the slats and pole are not self-shadowed black.",
      "WebGL2 and WebGPU frames match within mean luma 2 over the floor; __AURA3D_VERIFY__.probe.traced is true and excluded is 0."
    ],
    probe: rayTracedDiagnostics
  },
  {
    id: "rt-sun-soft",
    title: "Ray-traced soft sun shadow: penumbra widens with distance from the contact",
    build: () => scene()
      .camera(camera.perspective({ position: [6, 4.5, 6], target: [0, 1, 0], fov: 45 }))
      .add(lights.ambient({ intensity: 0.15 }))
      .add(sun([4, 10, 2]))
      .add(floor())
      .add(primitives.box({ name: "tall-slab", size: [0.15, 3.2, 1.4], material: material.pbr({ color: "#596273", roughness: 0.6 }) }).position(0, 1.6, 0))
      .add(primitives.sphere({ name: "floating-ball", size: 0.9, material: material.pbr({ color: "#c9583e", roughness: 0.4 }) }).position(-2, 1.8, 1.5))
      .add(shadows.rayTraced({ sunAngularRadius: 0.03, samples: 4 })),
    frameBudgetMs: { webgl2: 12, webgpu: 10 },
    criteria: [
      "The slab's shadow is sharp where it meets the slab base and its far end (top of the slab, ~3 m away) has a visibly blurred penumbra several times wider than at the base.",
      "The floating ball's shadow is a soft-edged disc with a darker core; it is detached from the ball (the ball floats) and not a hard circle.",
      "Penumbrae are smooth after the 120 measured frames with a still camera (temporal accumulation): no static per-pixel noise grain stronger than ~6% luma.",
      "__AURA3D_VERIFY__.probe.samples is 4 and probe.temporal is true at the end of the run."
    ],
    probe: rayTracedDiagnostics
  },
  {
    id: "rt-many-casters",
    title: "Ray-traced sun shadow over a few hundred boxes",
    build: () => {
      const stage = scene()
        .camera(camera.perspective({ position: [11, 9, 11], target: [0, 0, 0], fov: 50 }))
        .add(lights.ambient({ intensity: 0.15 }))
        .add(sun([7, 12, 5]))
        .add(floor())
        .add(shadows.rayTraced({ sunAngularRadius: 0.01 }));
      let index = 0;
      for (let x = -9; x <= 9; x += 1) {
        for (let z = -9; z <= 9; z += 1) {
          if ((x * 7 + z * 13) % 3 !== 0) continue;
          const height = 0.3 + ((x * 31 + z * 17 + 400) % 9) * 0.18;
          stage.add(primitives.box({ name: `crate-${index++}`, size: [0.6, height, 0.6], material: material.pbr({ color: "#8c7f6a", roughness: 0.8 }) })
            .position(x * 1.1, height / 2, z * 1.1));
        }
      }
      return stage;
    },
    frameBudgetMs: { webgl2: 14, webgpu: 12 },
    criteria: [
      "Every box casts a shadow consistent with the same sun direction (all shadows point the same way, lengths proportional to box height).",
      "Shadows of tall boxes fall onto neighbouring box tops and sides where the geometry implies it (box-on-box shadowing visible in the middle of the field).",
      "No box is missing its shadow and no shadow appears without a caster; __AURA3D_VERIFY__.probe.triangles >= 1200, probe.bvhNodes > 0, probe.excluded is 0, probe.rebuilt is false at the end (static scene, BVH cached).",
      "Median frame time within budget on both backends."
    ],
    probe: rayTracedDiagnostics
  }
];
