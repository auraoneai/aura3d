/**
 * Shadow verification cases (AUDIT rows 6, 13, 25): `shadows.vsm` clipmap, `shadows.atlas` local-light atlas, rect area
 * light shadows and local (spot / point) shadows on every tier. Budgets are median frame times at 1280x720, device pixel
 * ratio 1, on an Apple M-series GPU.
 */
import { camera, lights, material, primitives, scene, shadows, type AuraApp, type AuraSceneBuilder } from "@aura3d/engine";
import type { VerifyCase } from "../caseTypes";

function floor(size = 40) {
  return primitives.plane({ name: "floor", size: [size, 1, size], material: material.pbr({ color: "#b9b4aa", roughness: 0.9 }) });
}

function shadowRows(app: AuraApp): unknown {
  const lighting = (app as unknown as { lighting?: { diagnostics?: () => { shadows?: unknown; droppedFeatures?: unknown; localShadowLights?: unknown } } }).lighting;
  const diag = lighting?.diagnostics?.();
  return diag ? { shadows: diag.shadows, droppedFeatures: diag.droppedFeatures, localShadowLights: diag.localShadowLights } : null;
}

/** A street of boxes running away from the camera, so every clipmap level covers casters. */
function street(stage: AuraSceneBuilder, count: number): AuraSceneBuilder {
  for (let i = 0; i < count; i += 1) {
    const z = -i * 6;
    stage.add(primitives.box({ name: `house-l-${i}`, size: [2, 2 + (i % 3), 2], material: material.pbr({ color: "#9a8f80", roughness: 0.8 }) }).position(-4, 1 + (i % 3) / 2, z));
    stage.add(primitives.box({ name: `house-r-${i}`, size: [2, 1.5 + (i % 4) * 0.5, 2], material: material.pbr({ color: "#7f8b96", roughness: 0.8 }) }).position(4, 0.75 + (i % 4) * 0.25, z));
    stage.add(primitives.cylinder({ name: `post-${i}`, size: [0.08, 2.5, 0.08], material: material.pbr({ color: "#333840", roughness: 0.5 }) }).position(-1.2, 1.25, z - 3));
  }
  return stage;
}

function localStage(tier: string): AuraSceneBuilder {
  const stage = scene()
    .camera(camera.perspective({ position: [0, 6, 11], target: [0, 0.5, 0], fov: 50 }))
    .add(lights.ambient({ intensity: 0.08 }))
    .add(floor(20))
    .add(lights.spot({ name: "spot-warm", position: [-3, 5, 2], target: [-1.5, 0, 0], angle: 0.6, penumbra: 0.3, intensity: 60, color: "#ffd9a8", shadow: true }))
    .add(lights.point({ name: "bulb", position: [2.2, 2.2, 0.5], intensity: 25, distance: 12, color: "#b8d4ff", shadow: true }));
  for (const [x, z, name] of [[-1.5, 0, "crate-a"], [0.8, -0.8, "crate-b"], [2.6, 1.4, "crate-c"]] as const) {
    stage.add(primitives.box({ name: `${name}-${tier}`, size: [0.9, 0.9, 0.9], material: material.pbr({ color: "#a0784e", roughness: 0.7 }) }).position(x, 0.45, z));
  }
  stage.add(primitives.sphere({ name: `ball-${tier}`, size: 0.7, material: material.pbr({ color: "#d0d4da", roughness: 0.3 }) }).position(1.8, 0.35, -0.2));
  return stage;
}

const LOCAL_CRITERIA = [
  "the warm spot casts a shadow of crate-a away from the spot (toward +x/-z), clearly darker than the lit floor around it",
  "the blue point light casts radial shadows of the crates and the ball away from the bulb on the floor and on neighbouring crate faces",
  "no light leaks through the crates and no acne bands on the floor"
];

export const SHADOW_CASES: readonly VerifyCase[] = [
  {
    id: "vsm-street",
    title: "shadows.vsm: 4-level clipmap over a 120 m street",
    build: () => street(scene()
      .camera(camera.perspective({ position: [0, 2.2, 6], target: [0, 1.2, -20], fov: 55, far: 400 }))
      .add(lights.ambient({ intensity: 0.12 }))
      .add(lights.directional({ name: "sun", position: [8, 12, 5], target: [0, 0, 0], intensity: 3, shadow: true }))
      .add(floor(260))
      .add(shadows.vsm({ levels: 4, level0ExtentMeters: 16, levelScaleFactor: 4 })), 20),
    frameBudgetMs: { webgl2: 10, webgpu: 9 },
    criteria: [
      "every house and post casts a sun shadow from the foreground (posts 1 m away: crisp, about 8 cm wide) to the far end of the street (120 m)",
      "no visible seam or resolution jump line on the floor where clipmap levels meet (a soft change of sharpness at about 4.5 m, 18 m and 75 m is fine)",
      "lighting.diagnostics().shadows[0].virtualShadowMap has 4 levels; on the measured frames every level reports renderedPages 0 (static scene: pages are kept) and cachedPages == neededPages",
      "neededPages of each level is well below pagesPerAxis^2 (pages are allocated from visible receivers, not the whole level)"
    ],
    probe: shadowRows
  },
  {
    id: "vsm-moving-caster",
    title: "shadows.vsm: one moving caster re-renders only its pages",
    build: () => street(scene()
      .camera(camera.perspective({ position: [0, 3, 8], target: [0, 0.8, -6], fov: 55, far: 400 }))
      .add(lights.ambient({ intensity: 0.12 }))
      .add(lights.directional({ name: "sun", position: [8, 12, 5], target: [0, 0, 0], intensity: 3, shadow: true }))
      .add(floor(200))
      .add(primitives.box({ name: "mover", size: [1, 1, 1], material: material.pbr({ color: "#c04a3a", roughness: 0.6 }) }).position(0, 0.5, 0).runtime({ id: "mover", mutable: true }))
      .add(shadows.vsm()), 10),
    animate: (app, t) => app.nodes.get("mover")?.setPosition(Math.sin(t * 1.5) * 2.5, 0.5, 0),
    frameBudgetMs: { webgl2: 11, webgpu: 10 },
    criteria: [
      "the red box's shadow follows it every frame with no lag and no stale ghost shadow left where it was",
      "static house shadows stay put and do not flicker",
      "virtualShadowMap.levels[0].renderedPages is greater than 0 but much less than neededPages (only the mover's pages redraw)"
    ],
    probe: shadowRows
  },
  {
    id: "atlas-many-locals",
    title: "shadows.atlas: six shadowed local lights (spots + points)",
    build: () => {
      const stage = scene()
        .camera(camera.perspective({ position: [0, 9, 13], target: [0, 0, 0], fov: 50 }))
        .add(lights.ambient({ intensity: 0.06 }))
        .add(floor(24))
        .add(shadows.atlas({ maxLocalLights: 6, maxTileSize: 512 }));
      const colors = ["#ff9a7a", "#9ad1ff", "#b6ff9a", "#ffe18a", "#e0a0ff", "#a0fff0"];
      for (let i = 0; i < 6; i += 1) {
        const a = (i / 6) * Math.PI * 2;
        const x = Math.cos(a) * 4.5, z = Math.sin(a) * 4.5;
        stage.add(i % 2 === 0
          ? lights.spot({ name: `spot-${i}`, position: [x, 4, z], target: [x * 0.4, 0, z * 0.4], angle: 0.55, penumbra: 0.25, intensity: 50, color: colors[i], shadow: true })
          : lights.point({ name: `point-${i}`, position: [x, 2.2, z], intensity: 18, distance: 9, color: colors[i], shadow: true }));
        stage.add(primitives.box({ name: `pillar-${i}`, size: [0.5, 1.6, 0.5], material: material.pbr({ color: "#9c958a", roughness: 0.8 }) }).position(x * 0.55, 0.8, z * 0.55));
      }
      return stage.add(primitives.sphere({ name: "centre", size: 1.2, material: material.pbr({ color: "#d8d8d8", roughness: 0.4 }) }).position(0, 0.6, 0));
    },
    tier: "high",
    frameBudgetMs: { webgl2: 12, webgpu: 11 },
    criteria: [
      "all six coloured lights cast shadows of the pillars and the centre sphere (six coloured shadow directions around the centre)",
      "lighting.diagnostics().localShadowLights is 6 and droppedFeatures has no shadow.localLight:* entry",
      "no LOCAL_SHADOW_BUDGET_EXCEEDED warning"
    ],
    probe: shadowRows
  },
  {
    id: "rect-area-shadow",
    title: "rect area light casts a soft shadow through the atlas",
    build: () => scene()
      .camera(camera.perspective({ position: [0, 3.5, 7], target: [0, 0.5, 0], fov: 45 }))
      .add(lights.ambient({ intensity: 0.05 }))
      .add(floor(16))
      .add(lights.rect({ name: "panel", position: [0, 3.2, 0.5], target: [0, 0, 0], width: 2, height: 1, intensity: 14, shadow: true }))
      .add(primitives.box({ name: "block", size: [0.8, 1.2, 0.8], material: material.pbr({ color: "#8a6a4a", roughness: 0.7 }) }).position(0, 0.6, 0))
      .add(primitives.sphere({ name: "ball", size: 0.6, material: material.pbr({ color: "#cfd3d8", roughness: 0.35 }) }).position(1.4, 0.3, 0.6)),
    frameBudgetMs: { webgl2: 10, webgpu: 9 },
    criteria: [
      "the block and the ball cast shadows on the floor under the panel (before this lane rect lights cast none)",
      "the shadow edge is soft (a penumbra several centimetres wide that widens away from the contact line), not a hard spot-light edge",
      "lighting.diagnostics().localShadowLights is 1"
    ],
    probe: shadowRows
  },
  ...(["low", "medium", "high", "ultra"] as const).map((tier): VerifyCase => ({
    id: `local-shadows-${tier}`,
    title: `local spot + point shadows on the ${tier} tier`,
    build: () => localStage(tier),
    tier,
    frameBudgetMs: tier === "low" ? { webgl2: 7, webgpu: 7 } : tier === "medium" ? { webgl2: 9, webgpu: 8 } : { webgl2: 11, webgpu: 10 },
    criteria: tier === "low"
      ? [
        "the warm spot (the brightest shadowed local light) casts a visible crate-a shadow; the tile is 128 px so its edge is blurrier than on high",
        "the blue point light lights the scene but casts no shadow, and window.__AURA3D_VERIFY__.warnings contains LOCAL_SHADOW_BUDGET_EXCEEDED naming \"bulb\"",
        "localShadowLights is 1"
      ]
      : tier === "medium"
        ? ["the warm spot casts its shadow; the point light is over the medium budget (1) and warns LOCAL_SHADOW_BUDGET_EXCEEDED naming \"bulb\"", "localShadowLights is 1"]
        : [...LOCAL_CRITERIA, "localShadowLights is 2 and no LOCAL_SHADOW_BUDGET_EXCEEDED warning"],
    probe: shadowRows
  }))
];
