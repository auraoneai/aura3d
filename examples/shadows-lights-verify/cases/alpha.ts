/**
 * AUDIT row 24 — alpha-tested and alpha-hashed shadow casters. Every case puts a light-coloured floor under a caster
 * whose coverage has holes or partial alpha; the shadow on the floor must show the same holes (cut-out) or a stippled
 * half-density shadow (hash), never a solid silhouette.
 */
import { camera, instances, lights, material, primitives, scene, text3D, texture } from "@aura3d/engine";
import type { VerifyCase } from "../caseTypes";

/** 8x8 fence/checker: opaque cells and fully transparent holes (alpha 0), nearest sampling keeps the edges crisp. */
function fenceTexture() {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) {
    const slat = x % 16 < 6 || y % 32 < 4;
    const i = (y * size + x) * 4;
    data.set([196, 160, 112, slat ? 255 : 0], i);
  }
  const handle = texture.data({ width: size, height: size, data, colorSpace: "srgb" });
  handle.magFilter = "nearest";
  return handle;
}

/** Floor and a camera looking down at it from the front-right, shared by every case. */
function stage(cameraPosition: readonly [number, number, number] = [5, 5.5, 7]) {
  return scene()
    .camera(camera.perspective({ position: [...cameraPosition], target: [0, 0.6, 0], fov: 45 }))
    .add(lights.ambient({ intensity: 0.25 }))
    .add(primitives.plane({ name: "floor", size: [14, 1, 14], material: material.pbr({ color: "#e8e4dc", roughness: 0.9 }), receiveShadow: true }));
}

const sun = () => lights.directional({ name: "sun", position: [3, 8, 2], target: [0, 0, 0], intensity: 3, shadow: true });

export const ALPHA_CASES: readonly VerifyCase[] = [
  {
    id: "alpha-test-fence",
    title: "alpha-tested fence texture casts a slatted shadow",
    build: () => stage()
      .add(sun())
      .add(primitives.plane({
        name: "fence", size: [4, 1, 2.5], position: [0, 1.5, 0], rotation: [Math.PI / 2, 0, 0], castShadow: true,
        material: material.pbr({ color: "#ffffff", texture: fenceTexture() as never, alphaMode: "mask", alphaCutoff: 0.5, side: "double", roughness: 0.8 })
      })),
    frameBudgetMs: { webgl2: 8, webgpu: 8 },
    criteria: [
      "The fence itself renders as vertical slats plus two horizontal rails with see-through gaps.",
      "The fence shadow on the floor shows the same slats and rails: at least 3 distinct lit gaps across the shadow, not one solid dark rectangle.",
      "Gap edges in the shadow are sharp (cut-out), with no stipple noise inside the slats.",
      "No console line DEPTH_ALPHA_MASK_DEGRADED for \"fence\"."
    ]
  },
  {
    id: "alpha-hash-glass",
    title: "blended 50% pane with castShadow: true casts a stippled half shadow",
    build: () => stage()
      .add(sun())
      .add(primitives.box({
        name: "glass-pane", size: [3, 2, 0.08], position: [0, 1.3, 0], castShadow: true,
        material: material.pbr({ color: "#7fb3ff", opacity: 0.5, transparent: true, roughness: 0.1 })
      }))
      .add(primitives.box({ name: "solid-block", size: [0.6, 0.6, 0.6], position: [2.4, 0.3, 0], castShadow: true, material: material.pbr({ color: "#555555" }) })),
    frameBudgetMs: { webgl2: 8, webgpu: 8 },
    criteria: [
      "The pane draws translucent blue.",
      "The pane's shadow is visibly lighter than the solid block's shadow: mean floor luminance inside the pane shadow lies between 35% and 75% of the way from the block shadow to the unshadowed floor.",
      "Zoomed in, the pane shadow is a fine stipple/dither (or a smooth half tone after PCF), never a solid dark area matching the block's.",
      "No console line DEPTH_ALPHA_MASK_DEGRADED for \"glass-pane\"."
    ]
  },
  {
    id: "alpha-instanced",
    title: "instanced cards with per-instance alpha cast per-instance density shadows",
    build: () => stage([0, 6, 8])
      .add(sun())
      .add(instances.box({
        name: "cards", size: [0.9, 1.4, 0.05], castShadow: true,
        transforms: [-3, -1.5, 0, 1.5, 3].map((x) => ({ position: [x, 1.2, 0] as const })),
        colors: ["#ff000000", "#ff000040", "#ff000080", "#ff0000c0", "#ff0000ff"],
        material: material.pbr({ color: "#ffffff", transparent: true, roughness: 0.6 })
      } as never)),
    frameBudgetMs: { webgl2: 8, webgpu: 8 },
    criteria: [
      "Five cards from left (alpha 0, invisible) to right (alpha 1, opaque red).",
      "Their shadows darken monotonically left to right: card 1 casts no shadow, card 5 a solid one, cards 2-4 stippled shadows of increasing density.",
      "The leftmost (alpha 0) card's shadow region on the floor is within 5% of the unshadowed floor luminance."
    ]
  },
  {
    id: "alpha-sdf-text",
    title: "SDF text casts letter-shaped shadows",
    build: () => stage([0, 4, 7])
      .add(sun())
      .add(text3D("AURA", { name: "sdf-label", backend: "sdf", size: 1.2, castShadow: true, position: [-1.6, 1.6, 0],
        material: material.pbr({ color: "#1f2937" }) } as never)),
    frameBudgetMs: { webgl2: 9, webgpu: 9 },
    criteria: [
      "The word AURA renders as crisp SDF glyphs.",
      "The floor shadow reads as the letters A U R A (the counters inside A and R are lit), not four or one solid rectangle(s).",
      "No console line DEPTH_ALPHA_MASK_DEGRADED for the label."
    ]
  },
  {
    id: "alpha-spot-atlas",
    title: "alpha-tested caster under a spot light: cut-out shadow in the local atlas",
    build: () => stage()
      .add(lights.spot({ name: "spot", position: [0, 5, 2.5], target: [0, 0, 0], angle: Math.PI / 5, penumbra: 0.2, intensity: 60, distance: 20, shadow: true }))
      .add(primitives.plane({
        name: "spot-fence", size: [3, 1, 2], position: [0, 1.4, 0.6], rotation: [Math.PI / 2.4, 0, 0], castShadow: true,
        material: material.pbr({ color: "#ffffff", texture: fenceTexture() as never, alphaMode: "mask", alphaCutoff: 0.5, side: "double" })
      })),
    frameBudgetMs: { webgl2: 9, webgpu: 9 },
    criteria: [
      "Inside the spot cone the fence shadow shows the slat gaps (at least 3 lit stripes), matching the alpha-test-fence case.",
      "app.lighting.diagnostics().shadows lists a local-0 row with sampled: true.",
      "No console line DEPTH_ALPHA_MASK_DEGRADED for \"spot-fence\"."
    ]
  }
];
