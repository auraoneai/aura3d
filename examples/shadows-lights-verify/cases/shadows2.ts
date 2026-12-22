/**
 * Shadows lane 2 verification cases: area-light PCSS (rect / softbox / disc / tube), two-sided panels casting on both
 * sides, VSM clipmaps of six and eight levels (two levels packed per map), VSM over a fixed `shadow.fit` sun and over
 * a variance-filtered sun. Budgets are median frame times at 1280x720, device pixel ratio 1, on an Apple M-series GPU.
 */
import { camera, lights, material, primitives, scene, shadows, type AuraApp, type AuraSceneBuilder } from "@aura3d/engine";
import type { VerifyCase } from "../caseTypes";

function shadowRows(app: AuraApp): unknown {
  const lighting = (app as unknown as { lighting?: { diagnostics?: () => { shadows?: unknown; droppedFeatures?: unknown; localShadowLights?: unknown } } }).lighting;
  const diag = lighting?.diagnostics?.();
  return diag ? { shadows: diag.shadows, droppedFeatures: diag.droppedFeatures, localShadowLights: diag.localShadowLights } : null;
}

function floor(size = 16) {
  return primitives.plane({ name: "floor", size: [size, 1, size], material: material.pbr({ color: "#c9c4ba", roughness: 0.9 }) });
}

/** A tall thin post standing on the floor and a raised slab 1.2 m above it: contact vs distant penumbra. */
function pcssProps(stage: AuraSceneBuilder): AuraSceneBuilder {
  return stage
    .add(primitives.box({ name: "post", size: [0.12, 1.6, 0.12], material: material.pbr({ color: "#3a3f46", roughness: 0.6 }) }).position(-0.9, 0.8, 0))
    .add(primitives.box({ name: "slab", size: [0.9, 0.06, 0.9], material: material.pbr({ color: "#8a6a4a", roughness: 0.7 }) }).position(0.9, 1.2, 0))
    .add(primitives.box({ name: "slab-leg", size: [0.06, 1.2, 0.06], material: material.pbr({ color: "#8a6a4a", roughness: 0.7 }) }).position(0.9, 0.6, 0));
}

const PCSS_CRITERIA = [
  "the post's shadow is sharp where the post meets the floor and its edges blur progressively along the shadow away from the base (contact hardening)",
  "the raised slab's shadow on the floor has a much wider penumbra than the post's shadow near its base, and its core is smaller than the slab (the emitter is wider than the slab)",
  "no banding, acne or light leaking under the post; the penumbra is smooth (no visible tap grid at 100% zoom beyond fine noise)",
  "renders the same on webgl2 and webgpu (shadow-region mean luma within 10%)"
];

function pcssStage(light: ReturnType<typeof lights.rect> | ReturnType<typeof lights.area>): AuraSceneBuilder {
  return pcssProps(scene()
    .camera(camera.perspective({ position: [0, 3.2, 5.5], target: [0, 0.4, 0], fov: 45 }))
    .add(lights.ambient({ intensity: 0.05 }))
    .add(floor())
    .add(light));
}

/** A two-sided panel standing vertically between two groups of props. */
function twoSidedStage(): AuraSceneBuilder {
  const stage = scene()
    .camera(camera.perspective({ position: [6, 4.5, 0.01], target: [0, 0.6, 0], fov: 50 }))
    .add(lights.ambient({ intensity: 0.04 }))
    .add(floor(14))
    .add(lights.rect({ name: "divider", position: [0, 1.4, 0], target: [0, 1.4, -1], width: 1.6, height: 0.8, intensity: 18, twoSided: true, shadow: true }));
  for (const side of [-1, 1] as const) {
    stage.add(primitives.box({ name: `crate-${side < 0 ? "front" : "back"}`, size: [0.6, 0.6, 0.6], material: material.pbr({ color: side < 0 ? "#a0784e" : "#4e78a0", roughness: 0.7 }) }).position(0.2, 0.3, side * -1.3));
    stage.add(primitives.box({ name: `pole-${side < 0 ? "front" : "back"}`, size: [0.1, 1.2, 0.1], material: material.pbr({ color: "#40444a", roughness: 0.6 }) }).position(-0.6, 0.6, side * -0.9));
  }
  return stage;
}

/** Street for VSM: houses every 8 m to 300 m so far levels have casters. */
function longStreet(stage: AuraSceneBuilder, count: number): AuraSceneBuilder {
  for (let i = 0; i < count; i += 1) {
    const z = -i * 8;
    stage.add(primitives.box({ name: `house-${i}`, size: [2.5, 2 + (i % 3), 2.5], material: material.pbr({ color: i % 2 ? "#9a8f80" : "#7f8b96", roughness: 0.8 }) }).position(i % 2 ? -4 : 4, 1 + (i % 3) / 2, z));
    stage.add(primitives.cylinder({ name: `post-${i}`, size: [0.08, 2.5, 0.08], material: material.pbr({ color: "#333840", roughness: 0.5 }) }).position(-1.2, 1.25, z - 4));
  }
  return stage;
}

export const SHADOWS_2_CASES: readonly VerifyCase[] = [
  {
    id: "rect-pcss",
    title: "rect area light: PCSS penumbra grows with occluder distance",
    build: () => pcssStage(lights.rect({ name: "panel", position: [0, 3, 0.4], target: [0, 0, 0], width: 2.2, height: 1.2, intensity: 16, shadow: true })),
    frameBudgetMs: { webgl2: 10, webgpu: 9 },
    criteria: PCSS_CRITERIA,
    probe: shadowRows
  },
  {
    id: "softbox-pcss-low",
    title: "softbox PCSS on the Low tier (economy taps, 128 px tile)",
    build: () => pcssStage(lights.softbox({ name: "softbox", position: [0, 3, 0.4], target: [0, 0, 0], intensity: 14, shadow: true })),
    tier: "low",
    frameBudgetMs: { webgl2: 7, webgpu: 7 },
    criteria: [
      "the post and slab shadows are present and still contact-harden (sharp at the post base, soft away from it), with coarser noise than rect-pcss",
      "lighting.diagnostics().localShadowLights is 1"
    ],
    probe: shadowRows
  },
  {
    id: "disc-pcss",
    title: "disc area light: round-kernel PCSS",
    build: () => pcssStage(lights.area({ name: "disc", shape: "disc", size: [0.6, 0.6], position: [0, 3, 0.4], direction: [0, -1, -0.13], intensity: 20, shadow: true })),
    frameBudgetMs: { webgl2: 10, webgpu: 9 },
    criteria: [
      ...PCSS_CRITERIA.slice(0, 3),
      "the slab's penumbra is rounded at its corners (disc emitter) rather than the straight, rectangular falloff of rect-pcss"
    ],
    probe: shadowRows
  },
  {
    id: "tube-pcss",
    title: "tube light: penumbra stretched along the tube axis",
    build: () => pcssStage(lights.area({ name: "tube", shape: "tube", size: [2.4, 0.05], position: [0, 3, 0.4], direction: [0, -1, -0.13], up: [0, 0, 1], intensity: 160, shadow: true })),
    frameBudgetMs: { webgl2: 10, webgpu: 9 },
    criteria: [
      "the post's shadow is soft along the tube axis (left-right on screen) and much sharper across it",
      "the slab's shadow is blurred along x and keeps crisp front/back edges"
    ],
    probe: shadowRows
  },
  {
    id: "rect-two-sided-shadow",
    title: "two-sided rect panel casts on both sides",
    build: () => twoSidedStage(),
    frameBudgetMs: { webgl2: 11, webgpu: 10 },
    criteria: [
      "the panel lights the floor on both sides; the brown crate and pole (front side, +z) cast soft shadows away from the panel toward +z",
      "the blue crate and pole (back side, -z) cast soft shadows away from the panel toward -z",
      "no TWO_SIDED_RECT_SHADOW_UNSUPPORTED error in window.__AURA3D_VERIFY__.warnings or the console; the scene renders",
      "lighting.diagnostics().shadows lists two local tiles for the panel (front and back); localShadowLights counts the panel"
    ],
    probe: shadowRows
  },
  {
    id: "vsm-six-levels",
    title: "shadows.vsm with 6 levels: every level drawn and sampled (3 packed maps, reach 16 km)",
    build: () => longStreet(scene()
      .camera(camera.perspective({ position: [0, 2.2, 6], target: [0, 1.2, -30], fov: 55, far: 600 }))
      .add(lights.ambient({ intensity: 0.12 }))
      .add(lights.directional({ name: "sun", position: [8, 12, 5], target: [0, 0, 0], intensity: 3, shadow: true }))
      .add(floor(700))
      .add(shadows.vsm({ levels: 6, level0ExtentMeters: 16, levelScaleFactor: 4 })), 40),
    frameBudgetMs: { webgl2: 11, webgpu: 10 },
    criteria: [
      "posts 1 m from the camera cast crisp shadows (level 0 keeps its 16 m extent) and houses 300 m away still cast shadows",
      "lighting.diagnostics().shadows[0].virtualShadowMap.levels has 6 entries with extents [16, 64, 256, 1024, 4096, 16384], requestedLevels is 6, packed is true and targets is 3",
      "shadows[0].resolvedCascadeCount is 6 and cascadeReductionReason is unset",
      "droppedFeatures has no shadow.vsm.levels-folded, shadow.vsm.levels-limited or shadow.vsm.levels-clamped entry",
      "no visible seam at level boundaries and no shadow from one level bleeding into another (no doubled or offset shadow copies)"
    ],
    probe: shadowRows
  },
  {
    id: "vsm-eight-levels",
    title: "shadows.vsm with 8 levels (scale 3): 4 packed maps, near-to-far shadows",
    build: () => longStreet(scene()
      .camera(camera.perspective({ position: [0, 2.2, 6], target: [0, 1.2, -30], fov: 55, far: 600 }))
      .add(lights.ambient({ intensity: 0.12 }))
      .add(lights.directional({ name: "sun", position: [8, 12, 5], target: [0, 0, 0], intensity: 3, shadow: true }))
      .add(floor(700))
      .add(shadows.vsm({ levels: 8, level0ExtentMeters: 16, levelScaleFactor: 3 })), 40),
    frameBudgetMs: { webgl2: 12, webgpu: 11 },
    criteria: [
      "posts 1 m from the camera cast crisp shadows and houses at 50, 150 and 300 m all cast shadows whose softness grows smoothly with distance",
      "lighting.diagnostics().shadows[0].virtualShadowMap.levels has 8 entries with extents [16, 48, 144, 432, 1296, 3888, 11664, 34992], requestedLevels is 8, packed is true and targets is 4",
      "levels alternate half 0 / half 1 with target = floor(level / 2) (0,0,1,1,2,2,3,3)",
      "shadows[0].resolvedCascadeCount is 8, cascadeReductionReason is unset, and droppedFeatures has no shadow.vsm.levels-* entry",
      "no seam, doubled shadow or mirrored shadow copy anywhere along the street (taps never read the neighbouring level's half)",
      "frames after the first report renderedPages 0 for every level while the camera is still"
    ],
    probe: shadowRows
  },
  {
    id: "vsm-fixed-fit",
    title: "shadows.vsm over a fixed shadow.fit sun: cached box pages",
    build: () => longStreet(scene()
      .camera(camera.perspective({ position: [0, 3, 8], target: [0, 0.8, -6], fov: 55, far: 300 }))
      .add(lights.ambient({ intensity: 0.12 }))
      .add(lights.directional({ name: "sun", position: [8, 12, 5], target: [0, 0, 0], intensity: 3, shadow: { fit: { center: [0, 0, -20], extent: [24, 32] } } }))
      .add(floor(120))
      .add(primitives.box({ name: "mover", size: [1, 1, 1], material: material.pbr({ color: "#c04a3a", roughness: 0.6 }) }).position(0, 0.5, 0).runtime({ id: "mover", mutable: true }))
      .add(shadows.vsm()), 8),
    animate: (app, t) => app.nodes.get("mover")?.setPosition(Math.sin(t * 1.5) * 2.5, 0.5, 0),
    frameBudgetMs: { webgl2: 10, webgpu: 9 },
    criteria: [
      "every house inside the fit box casts a sun shadow; the red box's shadow follows it with no ghost",
      "virtualShadowMap.levels has exactly 1 entry; on measured frames renderedPages > 0 but far below neededPages (only the mover's pages redraw)",
      "no SHADOW_VSM_FIXED_FIT warning in window.__AURA3D_VERIFY__.warnings"
    ],
    probe: shadowRows
  },
  {
    id: "vsm-variance-sun",
    title: "shadows.vsm over a variance-filtered sun (shadow.filter: vsm)",
    build: () => longStreet(scene()
      .camera(camera.perspective({ position: [0, 3, 8], target: [0, 0.8, -6], fov: 55, far: 300 }))
      .add(lights.ambient({ intensity: 0.12 }))
      .add(lights.directional({ name: "sun", position: [8, 12, 5], target: [0, 0, 0], intensity: 3, shadow: { filter: "vsm" } }))
      .add(floor(200))
      .add(primitives.box({ name: "mover", size: [1, 1, 1], material: material.pbr({ color: "#c04a3a", roughness: 0.6 }) }).position(0, 0.5, 0).runtime({ id: "mover", mutable: true }))
      .add(shadows.vsm({ levels: 3 })), 12),
    animate: (app, t) => app.nodes.get("mover")?.setPosition(Math.sin(t * 1.5) * 2.5, 0.5, 0),
    frameBudgetMs: { webgl2: 12, webgpu: 11 },
    criteria: [
      "shadows have the smooth variance-filtered edge (no PCF grid) at all distances and the mover's shadow follows it without a stale blurred ghost",
      "virtualShadowMap.levels has 3 entries; diagnostics variancePassCount on measured frames is small (re-filtering only the mover's pages), not 2 x 3 every frame",
      "no SHADOW_VSM_VARIANCE_FILTER warning"
    ],
    probe: shadowRows
  }
];
