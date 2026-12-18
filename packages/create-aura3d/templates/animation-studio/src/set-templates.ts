/**
 * set-templates.ts — a small library of SET templates (#4) so a scene's environment is
 * chosen from the prompt, NOT always the Moon Garden. Each template returns a full SetSpec
 * (floor / sky / set pieces / lights / environment) + the walkable bounds. The Director /
 * `animation-scene set` picks one by name or by prompt keyword.
 *
 * Moon Garden is just an EXAMPLE scene; `moon-garden` here is ONE template among several and is
 * NEVER the default. A prompt that matches no theme falls back to a neutral STUDIO set; a prompt
 * about a space station gets the space set; a meadow prompt gets the meadow.
 */

import type { SetMaterialFamily, SetSpec, SetTemplate641Id, Vec3, Vec4 } from "./episode-document";

export interface SetTemplate {
  readonly id: SetTemplate641Id;
  readonly keywords: readonly string[];
  readonly set: SetSpec;
  readonly walkableBounds: { readonly min: Vec3; readonly max: Vec3 };
  /** Default prop the Director scatters as ground dressing for this set. */
  readonly groundProp?: { readonly propId: string; readonly query: string; readonly scaleRange: readonly [number, number]; readonly feetOffset: number };
}

const BOUNDS = { min: [-3.6, 0, -2] as Vec3, max: [3.6, 0, 2] as Vec3 };
const COSMIC_BOUNDS = { min: [-6.0, 0, -6.0] as Vec3, max: [6.0, 0, 6.0] as Vec3 };

type Piece = SetSpec["pieces"][number];

function glow(
  id: string,
  geometry: Piece["geometry"],
  baseColor: Vec4,
  emissiveColor: Vec3,
  dim: number,
  full: number,
  position: Vec3,
  scale: Vec3,
  extra?: { readonly materialFamily?: SetMaterialFamily; readonly replacedBy641?: boolean }
): Piece {
  return {
    id,
    geometry,
    position,
    scale,
    baseColor,
    metallic: 0,
    roughness: 0.85,
    emissiveColor,
    glow: { dim, full },
    ...(extra ?? {})
  };
}

// ---------------------------------------------------------------------------
// Composition helpers (M4). The engine only ships cube/sphere/cylinder primitives, so
// "better geometry" means COMPOSING them: a large inward-emissive sphere DOME for the sky
// (so the horizon wraps the whole stage instead of a flat back wall), a curved horizon band,
// and a LAYERED ground (a wide base plate + a tinted near-camera apron) so scale/horizon read
// correctly. Each set then adds a few themed scenery pieces instead of a single lone sphere.
// In Aura3D 6.4.1 mode (`set.enhancement641`), pieces marked `replacedBy641: true` are
// seamlessly superseded by rich sculpted geometry & procedural textures from `set-641-builder.ts`.
// ---------------------------------------------------------------------------

/**
 * A large CURVED emissive backdrop (a wide, tall, shallow sphere) placed BEHIND the stage so its
 * camera-facing surface is a front face (renders reliably under back-face culling, unlike a
 * camera-inside dome) while the curvature gives a wrapping sky rather than a flat wall — the
 * horizon then reads as a continuous cyclorama, not a seam. Sits low + far so it fills the frame.
 */
function skyDome(id: string, color: Vec3, emissive: number, replacedBy641 = false): Piece {
  return {
    id,
    geometry: "sphere",
    position: [0, 6, -22],
    scale: [100, 60, 30],
    baseColor: [color[0], color[1], color[2], 1],
    metallic: 0,
    roughness: 1,
    emissiveColor: color,
    emissiveStrength: emissive,
    ...(replacedBy641 ? { replacedBy641: true } : {})
  };
}

/** A curved horizon BAND (flattened sphere) that grounds the dome where sky meets earth. */
function horizonBand(id: string, color: Vec3, emissive: number, y: number, replacedBy641 = false): Piece {
  return {
    id,
    geometry: "sphere",
    position: [0, y, -20],
    scale: [90, 14, 4],
    baseColor: [color[0], color[1], color[2], 1],
    metallic: 0,
    roughness: 1,
    emissiveColor: color,
    emissiveStrength: emissive,
    ...(replacedBy641 ? { replacedBy641: true } : {})
  };
}

/** A layered ground: a wide base plate (auto-framed) plus a near-camera apron in a darker tint. */
function groundLayers(
  baseColor: Vec4,
  apronColor: Vec4,
  metallic: number,
  roughness: number,
  materialFamily: SetMaterialFamily = "standard",
  replacedBy641 = true
): Piece[] {
  return [
    {
      id: "ground-base",
      geometry: "cube",
      position: [0, -0.06, 0],
      scale: [120, 0.12, 120],
      baseColor,
      metallic,
      roughness,
      emissiveColor: [baseColor[0] * 0.1, baseColor[1] * 0.1, baseColor[2] * 0.1],
      emissiveStrength: 0.05,
      includeInAutoFrame: true,
      materialFamily,
      replacedBy641
    },
    {
      id: "ground-apron",
      geometry: "cube",
      position: [0, -0.04, 3.2],
      scale: [16, 0.08, 6],
      baseColor: apronColor,
      metallic,
      roughness: Math.min(1, roughness + 0.05),
      materialFamily,
      replacedBy641
    }
  ];
}

// ---------------------------------------------------------------------------
// 1. Moon garden (night, cyan, glowing moon, silky aurora & bioluminescent pond).
// ---------------------------------------------------------------------------
const MOON_GARDEN: SetSpec = {
  clearColor: [0.043, 0.058, 0.101, 1],
  studioLightingScale: 0.4,
  environment: {
    color: [0.34, 0.4, 0.52],
    intensity: 0.32,
    proceduralMap: { skyColor: [0.16, 0.22, 0.34], horizonColor: [0.22, 0.26, 0.32], groundColor: [0.05, 0.06, 0.08], specularColor: [0.85, 0.9, 1], intensity: 0.4, specularIntensity: 0.7 },
    // Cool night IBL with a soft moon disc high+right for a cyan rim reflection.
    hdri: { skyColor: [0.04, 0.08, 0.2], horizonColor: [0.1, 0.16, 0.26], groundColor: [0.03, 0.05, 0.05], sun: { color: [0.55, 0.78, 1], intensity: 2.2, azimuth: 0.7, elevation: 0.7, angularRadius: 0.13 }, intensity: 0.5, specularIntensity: 0.7 }
  },
  enhancement641: {
    templateId: "moon-garden",
    vsmShadows: true,
    lushGrass: true,
    crystalWater: true,
    auroraNightSky: true,
    atmosphericVfx: true,
    seed: 1005
  },
  pieces: [
    skyDome("garden-sky", [0.05, 0.10, 0.22], 0.5, true),
    horizonBand("garden-horizon", [0.10, 0.26, 0.34], 0.45, 1.5, true),
    ...groundLayers([0.09, 0.29, 0.245, 1], [0.06, 0.20, 0.17, 1], 0.02, 0.78, "meadowClover", true),
    glow("moon-halo", "sphere", [0.4, 0.72, 0.95, 1], [0.32, 0.62, 0.9], 0.35, 0.62, [2.5, 2.85, -6.2], [3.9, 3.9, 3.9], { materialFamily: "subsurface", replacedBy641: true }),
    glow("moon-orb", "sphere", [0.62, 0.84, 1, 1], [0.36, 0.62, 0.88], 0.4, 0.62, [2.5, 2.85, -6.0], [2.1, 2.1, 2.1], { materialFamily: "subsurface", replacedBy641: true }),
    // Distant glowing hillocks + a near garden hedge so the stage reads as a place, not a void.
    glow("garden-hill-l", "sphere", [0.06, 0.20, 0.18, 1], [0.04, 0.14, 0.12], 0.2, 0.3, [-6.5, -0.6, -8], [6, 2.4, 6], { materialFamily: "meadowClover", replacedBy641: true }),
    glow("garden-hill-r", "sphere", [0.05, 0.18, 0.20, 1], [0.04, 0.12, 0.13], 0.2, 0.3, [6.0, -0.8, -9], [7, 2.8, 7], { materialFamily: "meadowClover", replacedBy641: true }),
    { id: "garden-hedge", geometry: "cube", position: [0, 0.18, -2.6], scale: [7.2, 0.5, 0.4], baseColor: [0.08, 0.26, 0.20, 1], metallic: 0, roughness: 0.9, emissiveColor: [0.03, 0.10, 0.08], emissiveStrength: 0.2, materialFamily: "velvet", replacedBy641: true }
  ],
  lights: [
    { id: "key", kind: "point", color: [0.86, 0.93, 1], position: [-2.6, 3.6, 2.6], intensity: 4.4, range: 18 },
    { id: "fill", kind: "point", color: [0.49, 0.886, 1], position: [2.4, 2.0, 1.4], intensity: 2.0, range: 13 },
    { id: "rim", kind: "point", color: [1, 0.78, 0.45], position: [0.4, 1.8, -2.0], intensity: 2.8, range: 13 }
  ]
};

// ---------------------------------------------------------------------------
// 2. Space station (dark, stars, ringed gas giant, brushed-metal command deck).
// ---------------------------------------------------------------------------
const SPACE_STATION: SetSpec = {
  clearColor: [0.01, 0.012, 0.03, 1],
  studioLightingScale: 0.35,
  environment: {
    color: [0.22, 0.26, 0.4],
    intensity: 0.28,
    proceduralMap: { skyColor: [0.02, 0.03, 0.08], horizonColor: [0.04, 0.05, 0.12], groundColor: [0.02, 0.02, 0.03], specularColor: [0.8, 0.85, 1], intensity: 0.35, specularIntensity: 0.9 },
    // Near-black space IBL with a cold planet-glow key for crisp metal specular on the deck.
    hdri: { skyColor: [0.01, 0.012, 0.04], horizonColor: [0.03, 0.04, 0.1], groundColor: [0.01, 0.01, 0.02], sun: { color: [0.4, 0.6, 1], intensity: 2.6, azimuth: 0.55, elevation: 0.55, angularRadius: 0.1 }, intensity: 0.45, specularIntensity: 1 }
  },
  enhancement641: {
    templateId: "space-station",
    vsmShadows: true,
    atmosphericVfx: true,
    seed: 1006
  },
  pieces: [
    skyDome("starfield", [0.01, 0.012, 0.04], 0.35, true),
    ...groundLayers([0.12, 0.13, 0.16, 1], [0.08, 0.09, 0.12, 1], 0.4, 0.35, "brushedMetal", true),
    // A metal deck rim + two console pylons so the floor reads as a station, not a plane.
    { id: "deck-rim", geometry: "cylinder", position: [0, 0.02, 0], scale: [9, 0.06, 9], baseColor: [0.16, 0.18, 0.22, 1], metallic: 0.6, roughness: 0.3, emissiveColor: [0.03, 0.05, 0.09], emissiveStrength: 0.15, materialFamily: "galvanizedZinc", replacedBy641: true },
    { id: "pylon-l", geometry: "cube", position: [-3.2, 0.9, -2.4], scale: [0.4, 1.8, 0.4], baseColor: [0.14, 0.15, 0.2, 1], metallic: 0.5, roughness: 0.4, emissiveColor: [0.1, 0.3, 0.5], emissiveStrength: 0.4, materialFamily: "brushedMetal", replacedBy641: true },
    { id: "pylon-r", geometry: "cube", position: [3.2, 0.9, -2.4], scale: [0.4, 1.8, 0.4], baseColor: [0.14, 0.15, 0.2, 1], metallic: 0.5, roughness: 0.4, emissiveColor: [0.1, 0.3, 0.5], emissiveStrength: 0.4, materialFamily: "brushedMetal", replacedBy641: true },
    glow("planet", "sphere", [0.3, 0.5, 0.85, 1], [0.18, 0.4, 0.85], 0.6, 1.1, [3.0, 3.6, -7.0], [3.4, 3.4, 3.4], { materialFamily: "standard", replacedBy641: true }),
    glow("planet-ring", "cylinder", [0.7, 0.6, 0.4, 1], [0.6, 0.5, 0.35], 0.4, 0.7, [3.0, 3.6, -7.1], [5.2, 0.05, 5.2], { materialFamily: "standard", replacedBy641: true }),
    glow("star-cluster", "sphere", [0.8, 0.85, 1, 1], [0.7, 0.78, 1], 0.5, 0.9, [-4.5, 4.8, -9], [0.5, 0.5, 0.5], { materialFamily: "standard", replacedBy641: true })
  ],
  lights: [
    { id: "key", kind: "point", color: [0.8, 0.85, 1], position: [-2.4, 3.4, 2.6], intensity: 3.6, range: 18 },
    { id: "fill", kind: "point", color: [0.4, 0.6, 1], position: [2.6, 2.0, 1.2], intensity: 1.6, range: 12 },
    { id: "rim", kind: "point", color: [1, 0.5, 0.4], position: [0.2, 1.8, -2.2], intensity: 2.4, range: 12 }
  ]
};

// ---------------------------------------------------------------------------
// 3. Sunny meadow (day, sculpted 7-blade clover grass, botanical trees, turquoise brook).
// ---------------------------------------------------------------------------
const MEADOW: SetSpec = {
  clearColor: [0.55, 0.78, 0.95, 1],
  studioLightingScale: 0.7,
  environment: {
    color: [0.7, 0.78, 0.85],
    intensity: 0.6,
    proceduralMap: { skyColor: [0.45, 0.7, 0.95], horizonColor: [0.7, 0.85, 0.95], groundColor: [0.25, 0.4, 0.15], specularColor: [1, 0.98, 0.9], intensity: 0.7, specularIntensity: 0.5 },
    // Bright blue-sky daylight IBL with a warm sun disc high+left to match the meadow key.
    hdri: { skyColor: [0.4, 0.66, 0.98], horizonColor: [0.78, 0.88, 0.96], groundColor: [0.2, 0.34, 0.12], sun: { color: [1, 0.95, 0.78], intensity: 3, azimuth: -0.7, elevation: 0.85, angularRadius: 0.09 }, intensity: 0.85, specularIntensity: 0.55 }
  },
  enhancement641: {
    templateId: "meadow",
    vsmShadows: true,
    botanicalFoliage: true,
    lushGrass: true,
    crystalWater: true,
    atmosphericVfx: true,
    seed: 1007
  },
  pieces: [
    skyDome("meadow-sky", [0.48, 0.72, 0.96], 0.7, true),
    horizonBand("meadow-hills", [0.30, 0.54, 0.26], 0.25, 1.2, true),
    ...groundLayers([0.32, 0.6, 0.24, 1], [0.26, 0.52, 0.18, 1], 0, 0.9, "meadowClover", true),
    glow("sun", "sphere", [1, 0.95, 0.7, 1], [1, 0.9, 0.6], 1.1, 1.4, [-3.0, 4.2, -7.0], [2.4, 2.4, 2.4], { materialFamily: "subsurface", replacedBy641: true }),
    // Two distant tree clusters + a near hedgerow so the meadow has depth, not one lone sun.
    glow("tree-l", "sphere", [0.18, 0.42, 0.16, 1], [0.06, 0.16, 0.05], 0.1, 0.15, [-5.5, 1.2, -8], [2.6, 3.2, 2.6], { materialFamily: "meadowClover", replacedBy641: true }),
    { id: "trunk-l", geometry: "cylinder", position: [-5.5, -0.2, -8], scale: [0.5, 2.4, 0.5], baseColor: [0.32, 0.22, 0.12, 1], metallic: 0, roughness: 1, materialFamily: "wood", replacedBy641: true },
    glow("tree-r", "sphere", [0.20, 0.46, 0.18, 1], [0.07, 0.18, 0.06], 0.1, 0.15, [5.0, 1.0, -9], [3.0, 3.4, 3.0], { materialFamily: "meadowClover", replacedBy641: true }),
    { id: "trunk-r", geometry: "cylinder", position: [5.0, -0.4, -9], scale: [0.55, 2.6, 0.55], baseColor: [0.30, 0.20, 0.11, 1], metallic: 0, roughness: 1, materialFamily: "wood", replacedBy641: true },
    { id: "hedgerow", geometry: "cube", position: [0, 0.22, -2.8], scale: [8.0, 0.6, 0.5], baseColor: [0.24, 0.5, 0.2, 1], metallic: 0, roughness: 0.95, materialFamily: "meadowClover", replacedBy641: true }
  ],
  lights: [
    { id: "sun-key", kind: "point", color: [1, 0.96, 0.85], position: [-2.8, 4.2, 3.0], intensity: 5.0, range: 22 },
    { id: "sky-fill", kind: "point", color: [0.6, 0.78, 1], position: [2.6, 2.4, 1.6], intensity: 2.2, range: 14 },
    { id: "warm-rim", kind: "point", color: [1, 0.85, 0.6], position: [0.4, 2.0, -2.2], intensity: 2.0, range: 12 }
  ]
};

// ---------------------------------------------------------------------------
// 4. Neutral studio (content-free, soft grey) — the DEFAULT when a prompt matches no
// themed keyword. This guarantees a non-matching prompt never silently inherits the
// Moon Garden look; it gets a plain studio set instead.
// ---------------------------------------------------------------------------
// PRD-13 T3.10: the default stage adopts the `interior-warm` look's environment
// and key (warm key light, warm softbox IBL, warm-grade background) instead of a
// neutral grey rig. Episode tooling beyond this stage setup is out of scope.
const STUDIO: SetSpec = {
  clearColor: [0.11, 0.09, 0.07, 1], // interior-warm v0 background (#1c1712)
  studioLightingScale: 0.5,
  environment: {
    color: [0.55, 0.49, 0.42],
    intensity: 0.45,
    proceduralMap: { skyColor: [0.24, 0.2, 0.16], horizonColor: [0.3, 0.25, 0.2], groundColor: [0.1, 0.09, 0.08], specularColor: [0.9, 0.82, 0.72], intensity: 0.45, specularIntensity: 0.6 },
    // Warm studio softbox IBL — interior-warm key (#ffe3c2) as the sun source.
    hdri: { skyColor: [0.62, 0.55, 0.46], horizonColor: [0.38, 0.32, 0.26], groundColor: [0.14, 0.11, 0.09], sun: { color: [1, 0.89, 0.76], intensity: 1.9, azimuth: 0.87, elevation: 0.44, angularRadius: 0.22 }, intensity: 0.65, specularIntensity: 0.6 }
  },
  enhancement641: {
    templateId: "studio",
    vsmShadows: true,
    atmosphericVfx: true,
    seed: 1001
  },
  pieces: [
    // A FAR backdrop wall placed well behind the stage (not a giant enclosing dome): it reads as an
    // interior wall without flat-filling the frame or swallowing the cast.
    { id: "studio-cyc-backdrop", geometry: "sphere", position: [0, 6, -22], scale: [60, 34, 8], baseColor: [0.2, 0.2, 0.23, 1], metallic: 0, roughness: 1, emissiveColor: [0.13, 0.13, 0.15], emissiveStrength: 0.42, materialFamily: "velvet", replacedBy641: true },
    ...groundLayers([0.18, 0.19, 0.21, 1], [0.13, 0.14, 0.16, 1], 0.05, 0.85, "standard", true),
    // Two upright pillars flank the stage — depth + framing (read as posts/columns of the interior).
    { id: "pillar-l", geometry: "cube", position: [-3.4, 1.1, -2.6], scale: [0.42, 2.2, 0.42], baseColor: [0.16, 0.17, 0.2, 1], metallic: 0.3, roughness: 0.6, emissiveColor: [0.05, 0.05, 0.06], emissiveStrength: 0.12, materialFamily: "brushedMetal", replacedBy641: true },
    { id: "pillar-r", geometry: "cube", position: [3.4, 1.1, -2.6], scale: [0.42, 2.2, 0.42], baseColor: [0.16, 0.17, 0.2, 1], metallic: 0.3, roughness: 0.6, emissiveColor: [0.05, 0.05, 0.06], emissiveStrength: 0.12, materialFamily: "brushedMetal", replacedBy641: true }
  ],
  lights: [
    // interior-warm key/rim pair: warm key + warm accent rim (accent #e0a45c).
    { id: "key", kind: "point", color: [1, 0.89, 0.76], position: [-2.6, 3.8, 3.0], intensity: 4.2, range: 20 },
    { id: "fill", kind: "point", color: [0.85, 0.8, 0.72], position: [2.8, 2.2, 1.6], intensity: 2.0, range: 14 },
    { id: "rim", kind: "point", color: [0.88, 0.64, 0.36], position: [0.3, 2.2, -2.4], intensity: 2.6, range: 13 }
  ]
};

// ---------------------------------------------------------------------------
// 5. GARAGE / WORKSHOP (M4 + 6.4.1) — damp concrete bay, galvanized shutter door,
// honey-wood workbench, brushed-metal tools, glossy carPaint fender prop.
// ---------------------------------------------------------------------------
const GARAGE: SetSpec = {
  clearColor: [0.07, 0.07, 0.075, 1],
  studioLightingScale: 0.55,
  environment: {
    color: [0.5, 0.49, 0.46],
    intensity: 0.42,
    proceduralMap: { skyColor: [0.16, 0.16, 0.17], horizonColor: [0.22, 0.21, 0.2], groundColor: [0.1, 0.1, 0.1], specularColor: [0.85, 0.82, 0.75], intensity: 0.4, specularIntensity: 0.55 },
    hdri: { skyColor: [0.42, 0.42, 0.44], horizonColor: [0.26, 0.25, 0.24], groundColor: [0.1, 0.1, 0.1], sun: { color: [1, 0.92, 0.78], intensity: 1.8, azimuth: -0.4, elevation: 1, angularRadius: 0.18 }, intensity: 0.55, specularIntensity: 0.6 }
  },
  enhancement641: {
    templateId: "garage",
    vsmShadows: true,
    atmosphericVfx: true,
    seed: 1002
  },
  pieces: [
    // Far concrete back wall (cyc) so the bay reads as enclosed without an enclosing dome.
    { id: "garage-cyc-wall", geometry: "sphere", position: [0, 6, -22], scale: [56, 32, 8], baseColor: [0.27, 0.27, 0.28, 1], metallic: 0, roughness: 1, emissiveColor: [0.16, 0.16, 0.17], emissiveStrength: 0.4, materialFamily: "standard", replacedBy641: true },
    ...groundLayers([0.22, 0.22, 0.23, 1], [0.16, 0.16, 0.17, 1], 0.05, 0.9, "wetPavement", true),
    // Roll-up door panel on the back wall (lighter banded metal).
    { id: "garage-door", geometry: "cube", position: [0, 1.6, -3.2], scale: [4.4, 3.0, 0.18], baseColor: [0.5, 0.52, 0.55, 1], metallic: 0.4, roughness: 0.5, emissiveColor: [0.08, 0.08, 0.09], emissiveStrength: 0.1, materialFamily: "galvanizedZinc", replacedBy641: true },
    // Workbench (top + two legs) along the right.
    { id: "garage-bench-top", geometry: "cube", position: [3.0, 0.85, -2.2], scale: [2.4, 0.16, 0.9], baseColor: [0.34, 0.26, 0.18, 1], metallic: 0.1, roughness: 0.8, materialFamily: "wood", replacedBy641: true },
    { id: "garage-bench-leg-l", geometry: "cube", position: [2.1, 0.42, -2.2], scale: [0.14, 0.84, 0.8], baseColor: [0.2, 0.2, 0.22, 1], metallic: 0.5, roughness: 0.5, materialFamily: "brushedMetal", replacedBy641: true },
    { id: "garage-bench-leg-r", geometry: "cube", position: [3.9, 0.42, -2.2], scale: [0.14, 0.84, 0.8], baseColor: [0.2, 0.2, 0.22, 1], metallic: 0.5, roughness: 0.5, materialFamily: "brushedMetal", replacedBy641: true },
    // Tool-wall pegboard (left) + a shelf rack with stacked boxes.
    { id: "garage-toolwall", geometry: "cube", position: [-3.4, 1.6, -2.6], scale: [1.8, 1.6, 0.1], baseColor: [0.2, 0.28, 0.3, 1], metallic: 0.2, roughness: 0.7, materialFamily: "brushedMetal", replacedBy641: true },
    { id: "garage-shelf", geometry: "cube", position: [-3.0, 0.5, -1.4], scale: [1.4, 0.1, 0.7], baseColor: [0.3, 0.3, 0.32, 1], metallic: 0.4, roughness: 0.5, materialFamily: "galvanizedZinc", replacedBy641: true },
    { id: "garage-box-1", geometry: "cube", position: [-3.2, 0.75, -1.5], scale: [0.4, 0.4, 0.4], baseColor: [0.45, 0.32, 0.18, 1], metallic: 0, roughness: 0.95, materialFamily: "wood", replacedBy641: true },
    { id: "garage-box-2", geometry: "cube", position: [-2.7, 0.72, -1.4], scale: [0.36, 0.36, 0.36], baseColor: [0.5, 0.45, 0.2, 1], metallic: 0, roughness: 0.95, materialFamily: "carPaint", replacedBy641: true },
    // A tire (cylinder on its side) for unmistakable garage read.
    { id: "garage-tire", geometry: "cylinder", position: [1.6, 0.35, -2.5], scale: [0.7, 0.3, 0.7], roll: Math.PI / 2, baseColor: [0.06, 0.06, 0.07, 1], metallic: 0, roughness: 0.98, materialFamily: "standard", replacedBy641: true }
  ],
  lights: [
    { id: "key", kind: "point", color: [1, 0.95, 0.86], position: [-2.4, 3.6, 2.8], intensity: 4.2, range: 18 },
    { id: "fill", kind: "point", color: [0.86, 0.88, 0.92], position: [2.8, 2.2, 1.6], intensity: 2.0, range: 13 },
    { id: "rim", kind: "point", color: [0.95, 0.86, 0.7], position: [0.4, 2.4, -2.6], intensity: 2.4, range: 13 }
  ]
};

// ---------------------------------------------------------------------------
// 6. OFFICE (M4 + 6.4.1) — warm oak plank floor, sunlit botanical window vista,
// beveled desks, thin-bezel glowing monitors, botanical potted plants.
// ---------------------------------------------------------------------------
const OFFICE: SetSpec = {
  // Bright, lit office — the background reads as a wall, not a dark void above the cast.
  clearColor: [0.62, 0.66, 0.72, 1],
  studioLightingScale: 0.6,
  environment: {
    color: [0.7, 0.72, 0.76],
    intensity: 0.55,
    proceduralMap: { skyColor: [0.62, 0.66, 0.72], horizonColor: [0.5, 0.53, 0.58], groundColor: [0.28, 0.29, 0.32], specularColor: [0.9, 0.92, 0.96], intensity: 0.5, specularIntensity: 0.5 },
    hdri: { skyColor: [0.7, 0.74, 0.8], horizonColor: [0.5, 0.53, 0.58], groundColor: [0.24, 0.25, 0.28], sun: { color: [0.95, 0.97, 1], intensity: 1.5, azimuth: 0.5, elevation: 1.05, angularRadius: 0.2 }, intensity: 0.6, specularIntensity: 0.5 }
  },
  enhancement641: {
    templateId: "office",
    vsmShadows: true,
    botanicalFoliage: true,
    seed: 1003
  },
  pieces: [
    // Far wall backdrop — large + bright so it fills the frame top as a lit office wall (no dark void).
    { id: "office-cyc-wall", geometry: "sphere", position: [0, 8, -20], scale: [70, 44, 10], baseColor: [0.66, 0.69, 0.74, 1], metallic: 0.05, roughness: 0.9, emissiveColor: [0.5, 0.53, 0.58], emissiveStrength: 0.7, materialFamily: "standard", replacedBy641: true },
    ...groundLayers([0.26, 0.27, 0.3, 1], [0.2, 0.21, 0.24, 1], 0.1, 0.6, "wood", true),
    // Desk (top + legs) centre-left.
    { id: "office-desk-top", geometry: "cube", position: [-2.4, 0.78, -2.0], scale: [2.6, 0.12, 1.1], baseColor: [0.72, 0.72, 0.74, 1], metallic: 0.05, roughness: 0.5, materialFamily: "wood", replacedBy641: true },
    { id: "office-desk-leg-l", geometry: "cube", position: [-3.5, 0.39, -2.0], scale: [0.12, 0.78, 1.0], baseColor: [0.3, 0.3, 0.33, 1], metallic: 0.4, roughness: 0.5, materialFamily: "brushedMetal", replacedBy641: true },
    { id: "office-desk-leg-r", geometry: "cube", position: [-1.3, 0.39, -2.0], scale: [0.12, 0.78, 1.0], baseColor: [0.3, 0.3, 0.33, 1], metallic: 0.4, roughness: 0.5, materialFamily: "brushedMetal", replacedBy641: true },
    // Two monitors on the desk (screens emissive so they read as on).
    { id: "office-monitor-1", geometry: "cube", position: [-2.9, 1.18, -2.2], scale: [0.7, 0.44, 0.06], baseColor: [0.08, 0.09, 0.1, 1], metallic: 0.2, roughness: 0.4, emissiveColor: [0.2, 0.42, 0.6], emissiveStrength: 0.5, materialFamily: "brushedMetal", replacedBy641: true },
    { id: "office-monitor-2", geometry: "cube", position: [-1.9, 1.18, -2.2], scale: [0.7, 0.44, 0.06], baseColor: [0.08, 0.09, 0.1, 1], metallic: 0.2, roughness: 0.4, emissiveColor: [0.22, 0.4, 0.55], emissiveStrength: 0.5, materialFamily: "brushedMetal", replacedBy641: true },
    // Partition divider + a second hot-desk on the right.
    { id: "office-partition", geometry: "cube", position: [0.3, 1.0, -2.6], scale: [0.12, 2.0, 1.6], baseColor: [0.4, 0.45, 0.5, 1], metallic: 0.1, roughness: 0.7, materialFamily: "velvet", replacedBy641: true },
    { id: "office-desk2-top", geometry: "cube", position: [2.6, 0.78, -2.0], scale: [2.2, 0.12, 1.0], baseColor: [0.7, 0.7, 0.72, 1], metallic: 0.05, roughness: 0.5, materialFamily: "wood", replacedBy641: true },
    // Office chair (seat + post).
    { id: "office-chair-seat", geometry: "cylinder", position: [-2.2, 0.5, -0.9], scale: [0.5, 0.12, 0.5], baseColor: [0.12, 0.14, 0.18, 1], metallic: 0.1, roughness: 0.8, materialFamily: "velvet", replacedBy641: true },
    { id: "office-chair-post", geometry: "cylinder", position: [-2.2, 0.24, -0.9], scale: [0.1, 0.5, 0.1], baseColor: [0.2, 0.2, 0.22, 1], metallic: 0.6, roughness: 0.4, materialFamily: "brushedMetal", replacedBy641: true },
    // A potted plant for warmth (trunk + canopy).
    { id: "office-plant-pot", geometry: "cylinder", position: [3.4, 0.3, -1.2], scale: [0.3, 0.6, 0.3], baseColor: [0.4, 0.3, 0.24, 1], metallic: 0, roughness: 0.9, materialFamily: "ceramic", replacedBy641: true },
    { id: "office-plant-leaves", geometry: "sphere", position: [3.4, 0.95, -1.2], scale: [0.6, 0.7, 0.6], baseColor: [0.16, 0.4, 0.18, 1], metallic: 0, roughness: 0.95, materialFamily: "meadowClover", replacedBy641: true }
  ],
  lights: [
    { id: "key", kind: "point", color: [0.97, 0.98, 1], position: [-2.6, 3.8, 3.0], intensity: 4.2, range: 19 },
    { id: "fill", kind: "point", color: [0.86, 0.9, 0.96], position: [2.8, 2.4, 1.8], intensity: 2.2, range: 14 },
    { id: "rim", kind: "point", color: [0.9, 0.92, 1], position: [0.3, 2.4, -2.6], intensity: 2.2, range: 13 }
  ]
};

// ---------------------------------------------------------------------------
// 7. KITCHEN (M4 + 6.4.1) — terracotta/travertine floor, glazed subway backsplash,
// honey-wood shaker cabinets, brushed-metal appliances, subsurface pendant lamps.
// ---------------------------------------------------------------------------
const KITCHEN: SetSpec = {
  clearColor: [0.09, 0.085, 0.08, 1],
  studioLightingScale: 0.58,
  environment: {
    color: [0.58, 0.55, 0.5],
    intensity: 0.46,
    proceduralMap: { skyColor: [0.24, 0.22, 0.2], horizonColor: [0.3, 0.28, 0.25], groundColor: [0.14, 0.13, 0.12], specularColor: [0.9, 0.86, 0.78], intensity: 0.44, specularIntensity: 0.55 },
    hdri: { skyColor: [0.66, 0.62, 0.56], horizonColor: [0.4, 0.37, 0.33], groundColor: [0.16, 0.15, 0.13], sun: { color: [1, 0.93, 0.8], intensity: 1.7, azimuth: -0.5, elevation: 1, angularRadius: 0.2 }, intensity: 0.6, specularIntensity: 0.6 }
  },
  enhancement641: {
    templateId: "kitchen",
    vsmShadows: true,
    seed: 1004
  },
  pieces: [
    // Far tiled backsplash wall (cyc).
    { id: "kitchen-cyc-wall", geometry: "sphere", position: [0, 6, -22], scale: [56, 32, 8], baseColor: [0.36, 0.34, 0.32, 1], metallic: 0.05, roughness: 0.85, emissiveColor: [0.22, 0.21, 0.2], emissiveStrength: 0.44, materialFamily: "ceramic", replacedBy641: true },
    ...groundLayers([0.3, 0.28, 0.26, 1], [0.22, 0.21, 0.2, 1], 0.05, 0.7, "ceramic", true),
    // Base counter run (long cabinet + worktop) along the back.
    { id: "kitchen-counter", geometry: "cube", position: [-1.2, 0.45, -2.4], scale: [4.0, 0.9, 0.8], baseColor: [0.55, 0.5, 0.44, 1], metallic: 0.05, roughness: 0.7, materialFamily: "wood", replacedBy641: true },
    { id: "kitchen-worktop", geometry: "cube", position: [-1.2, 0.92, -2.4], scale: [4.1, 0.08, 0.85], baseColor: [0.18, 0.18, 0.2, 1], metallic: 0.2, roughness: 0.35, materialFamily: "ceramic", replacedBy641: true },
    // Upper cabinets.
    { id: "kitchen-uppers", geometry: "cube", position: [-1.2, 2.0, -2.7], scale: [3.6, 0.8, 0.5], baseColor: [0.6, 0.55, 0.48, 1], metallic: 0.05, roughness: 0.7, materialFamily: "wood", replacedBy641: true },
    // Sink basin (inset darker cube) + a faucet.
    { id: "kitchen-sink", geometry: "cube", position: [-2.4, 0.9, -2.4], scale: [0.7, 0.12, 0.5], baseColor: [0.62, 0.64, 0.68, 1], metallic: 0.7, roughness: 0.3, materialFamily: "brushedMetal", replacedBy641: true },
    { id: "kitchen-faucet", geometry: "cylinder", position: [-2.4, 1.12, -2.6], scale: [0.05, 0.4, 0.05], baseColor: [0.7, 0.72, 0.76, 1], metallic: 0.8, roughness: 0.2, materialFamily: "brushedMetal", replacedBy641: true },
    // Stove + extractor hood with emissive cooktop indicators.
    { id: "kitchen-stove", geometry: "cube", position: [0.4, 0.45, -2.4], scale: [0.9, 0.9, 0.8], baseColor: [0.2, 0.2, 0.22, 1], metallic: 0.5, roughness: 0.4, emissiveColor: [0.3, 0.08, 0.04], emissiveStrength: 0.25, materialFamily: "brushedMetal", replacedBy641: true },
    { id: "kitchen-hood", geometry: "cube", position: [0.4, 1.9, -2.6], scale: [1.0, 0.4, 0.6], baseColor: [0.55, 0.56, 0.6, 1], metallic: 0.6, roughness: 0.3, materialFamily: "brushedMetal", replacedBy641: true },
    // Tall fridge on the right.
    { id: "kitchen-fridge", geometry: "cube", position: [3.0, 1.05, -2.3], scale: [1.0, 2.1, 0.8], baseColor: [0.78, 0.79, 0.82, 1], metallic: 0.5, roughness: 0.3, materialFamily: "brushedMetal", replacedBy641: true },
    // A kitchen island / prep table out front so the floor reads as a kitchen.
    { id: "kitchen-island", geometry: "cube", position: [0.6, 0.45, -0.6], scale: [1.6, 0.9, 0.9], baseColor: [0.5, 0.45, 0.4, 1], metallic: 0.05, roughness: 0.7, materialFamily: "wood", replacedBy641: true }
  ],
  lights: [
    { id: "key", kind: "point", color: [1, 0.94, 0.84], position: [-2.4, 3.6, 3.0], intensity: 4.2, range: 18 },
    { id: "fill", kind: "point", color: [0.9, 0.9, 0.92], position: [2.8, 2.4, 1.8], intensity: 2.2, range: 14 },
    { id: "rim", kind: "point", color: [1, 0.88, 0.72], position: [0.4, 2.4, -2.6], intensity: 2.2, range: 13 }
  ]
};

// ---------------------------------------------------------------------------
// 8. COSMIC STAGE (Launch Wedge #1 — Space, Astronomy & Science Docs + Shorts)
// Supports cosmicPreset: earth-saturn-rings | kerr-black-hole | mars-orbit | nebula-deep.
// ---------------------------------------------------------------------------
const COSMIC_STAGE: SetSpec = {
  clearColor: [0.008, 0.011, 0.025, 1],
  studioLightingScale: 0.32,
  inShaderCel: false,
  environment: {
    color: [0.24, 0.32, 0.48],
    intensity: 0.25,
    proceduralMap: {
      skyColor: [0.012, 0.018, 0.055],
      horizonColor: [0.035, 0.05, 0.11],
      groundColor: [0.008, 0.01, 0.022],
      specularColor: [0.95, 0.96, 1],
      intensity: 0.32,
      specularIntensity: 0.95
    },
    hdri: {
      skyColor: [0.008, 0.012, 0.036],
      horizonColor: [0.025, 0.04, 0.085],
      groundColor: [0.006, 0.008, 0.018],
      sun: { color: [1, 0.95, 0.86], intensity: 3.4, azimuth: -0.75, elevation: 0.42, angularRadius: 0.07 },
      intensity: 0.52,
      specularIntensity: 1.0
    }
  },
  enhancement641: {
    templateId: "cosmic-stage",
    renderHost: "aura-app",
    cosmicPreset: "earth-saturn-rings",
    vsmShadows: true,
    atmosphericVfx: true,
    lookPostPass: "kodak-2383",
    seed: 1008
  },
  pieces: [
    skyDome("cosmic-starfield", [0.012, 0.016, 0.045], 0.35, true),
    {
      id: "cosmic-orbital-plane",
      geometry: "cube",
      position: [0, -14.0, 0],
      scale: [120, 0.12, 120],
      baseColor: [0.01, 0.014, 0.03, 1],
      metallic: 0.1,
      roughness: 0.95,
      emissiveColor: [0.008, 0.012, 0.025],
      emissiveStrength: 0.05,
      includeInAutoFrame: true,
      materialFamily: "standard",
      replacedBy641: true
    },
    glow("cosmic-hero-orb", "sphere", [0.16, 0.42, 0.78, 1], [0.14, 0.38, 0.72], 0.45, 0.9, [0, 1.4, -3.5], [4.6, 4.6, 4.6], { materialFamily: "standard", replacedBy641: true }),
    glow("cosmic-ring-disc", "cylinder", [0.84, 0.76, 0.62, 1], [0.65, 0.58, 0.46], 0.35, 0.7, [0, 1.4, -3.5], [10.4, 0.06, 10.4], { materialFamily: "standard", replacedBy641: true }),
    glow("cosmic-nebula-glow", "sphere", [0.18, 0.32, 0.65, 1], [0.22, 0.4, 0.78], 0.25, 0.55, [-5.5, 4.0, -12.0], [7.5, 4.0, 3.0], { materialFamily: "subsurface", replacedBy641: true })
  ],
  lights: [
    { id: "solar-key", kind: "point", color: [1, 0.96, 0.88], position: [-9.0, 5.5, 6.5], intensity: 7.5, range: 42 },
    { id: "nebula-fill", kind: "point", color: [0.35, 0.58, 0.98], position: [8.0, 2.2, 4.0], intensity: 2.4, range: 32 },
    { id: "corona-rim", kind: "point", color: [1.0, 0.68, 0.36], position: [1.5, 3.5, -9.5], intensity: 3.8, range: 32 }
  ]
};

// ---------------------------------------------------------------------------
// 9. HISTORY DIORAMA (Launch Wedge #2 — "History Today" Living 3D Tabletop Dioramas)
// Supports dioramaArchetype: tactical-map | artifact-pedestal | architectural-relief |
// naval-coast | timeline-zoom.
// ---------------------------------------------------------------------------
const HISTORY_DIORAMA: SetSpec = {
  clearColor: [0.06, 0.055, 0.05, 1],
  studioLightingScale: 0.48,
  inShaderCel: false,
  environment: {
    color: [0.52, 0.46, 0.38],
    intensity: 0.4,
    proceduralMap: {
      skyColor: [0.16, 0.14, 0.12],
      horizonColor: [0.24, 0.2, 0.16],
      groundColor: [0.07, 0.06, 0.05],
      specularColor: [0.96, 0.86, 0.68],
      intensity: 0.42,
      specularIntensity: 0.68
    },
    hdri: {
      skyColor: [0.28, 0.24, 0.2],
      horizonColor: [0.2, 0.17, 0.13],
      groundColor: [0.08, 0.065, 0.05],
      sun: { color: [1, 0.88, 0.68], intensity: 2.5, azimuth: -0.65, elevation: 0.95, angularRadius: 0.16 },
      intensity: 0.62,
      specularIntensity: 0.72
    }
  },
  enhancement641: {
    templateId: "history-diorama",
    renderHost: "aura-app",
    dioramaArchetype: "tactical-map",
    vsmShadows: true,
    crystalWater: true,
    atmosphericVfx: true,
    lookPostPass: "kodak-2383",
    seed: 1009
  },
  pieces: [
    skyDome("diorama-cyc-hall", [0.1, 0.09, 0.08], 0.35, true),
    ...groundLayers([0.14, 0.11, 0.09, 1], [0.1, 0.08, 0.07, 1], 0.08, 0.72, "wood", true),
    { id: "diorama-plinth", geometry: "cube", position: [0, 0.42, -0.6], scale: [5.4, 0.84, 3.6], baseColor: [0.22, 0.14, 0.09, 1], metallic: 0.12, roughness: 0.55, materialFamily: "wood", replacedBy641: true },
    { id: "diorama-relief", geometry: "cube", position: [0, 0.95, -0.6], scale: [4.8, 0.28, 3.1], baseColor: [0.36, 0.38, 0.28, 1], metallic: 0.02, roughness: 0.88, materialFamily: "standard", replacedBy641: true },
    glow("diorama-beacon", "sphere", [1, 0.76, 0.32, 1], [1, 0.65, 0.2], 0.55, 1.3, [0.4, 1.35, -0.7], [0.24, 0.24, 0.24], { materialFamily: "subsurface", replacedBy641: true })
  ],
  lights: [
    { id: "museum-spot-key", kind: "point", color: [1, 0.91, 0.76], position: [-2.2, 4.4, 2.2], intensity: 5.4, range: 20 },
    { id: "slate-fill", kind: "point", color: [0.68, 0.76, 0.9], position: [3.2, 2.6, 1.8], intensity: 1.9, range: 15 },
    { id: "brass-rim", kind: "point", color: [1, 0.74, 0.4], position: [0.2, 2.8, -3.2], intensity: 3.0, range: 15 }
  ]
};

// ---------------------------------------------------------------------------
// 10. BROADCAST DESK (Optional Wedge #3 — Stylized 3D Virtual Studio, zero avatars)
// Curved walnut & brushed-metal anchor desk + flat 16:9 Remotion screen plane.
// ---------------------------------------------------------------------------
const BROADCAST_DESK: SetSpec = {
  clearColor: [0.055, 0.072, 0.115, 1],
  studioLightingScale: 0.55,
  inShaderCel: false,
  environment: {
    color: [0.44, 0.5, 0.62],
    intensity: 0.46,
    proceduralMap: {
      skyColor: [0.16, 0.22, 0.34],
      horizonColor: [0.22, 0.28, 0.38],
      groundColor: [0.08, 0.09, 0.12],
      specularColor: [0.88, 0.94, 1],
      intensity: 0.48,
      specularIntensity: 0.72
    },
    hdri: {
      skyColor: [0.36, 0.44, 0.58],
      horizonColor: [0.24, 0.3, 0.42],
      groundColor: [0.09, 0.1, 0.13],
      sun: { color: [1, 0.93, 0.84], intensity: 2.1, azimuth: 0.6, elevation: 0.78, angularRadius: 0.2 },
      intensity: 0.64,
      specularIntensity: 0.75
    }
  },
  enhancement641: {
    templateId: "broadcast-desk",
    renderHost: "aura-app",
    vsmShadows: true,
    atmosphericVfx: true,
    seed: 1010
  },
  pieces: [
    skyDome("broadcast-cyc-backdrop", [0.07, 0.1, 0.17], 0.42, true),
    ...groundLayers([0.11, 0.13, 0.17, 1], [0.08, 0.095, 0.13, 1], 0.18, 0.38, "wetPavement", true),
    { id: "broadcast-anchor-desk", geometry: "cube", position: [0, 0.52, -0.4], scale: [3.2, 0.96, 1.05], baseColor: [0.24, 0.16, 0.11, 1], metallic: 0.25, roughness: 0.42, materialFamily: "wood", replacedBy641: true },
    { id: "broadcast-screen-frame", geometry: "cube", position: [0, 1.85, -3.15], scale: [3.6, 2.025, 0.12], baseColor: [0.06, 0.08, 0.13, 1], metallic: 0.5, roughness: 0.28, emissiveColor: [0.1, 0.24, 0.42], emissiveStrength: 0.45, materialFamily: "brushedMetal", replacedBy641: true },
    glow("broadcast-accent-bar", "cube", [0.22, 0.78, 1, 1], [0.18, 0.72, 1], 0.5, 0.95, [0, 0.98, 0.14], [3.0, 0.05, 0.05], { materialFamily: "subsurface", replacedBy641: true })
  ],
  lights: [
    { id: "anchor-key", kind: "point", color: [1, 0.94, 0.86], position: [-2.4, 3.6, 2.8], intensity: 4.5, range: 20 },
    { id: "studio-fill", kind: "point", color: [0.76, 0.86, 1], position: [2.8, 2.4, 2.0], intensity: 2.3, range: 16 },
    { id: "cyan-rim", kind: "point", color: [0.28, 0.8, 1], position: [0.0, 2.6, -2.5], intensity: 3.0, range: 15 }
  ]
};

// The neutral studio is the fallback (NOT a keyword-matched template, so it never wins by
// accident); the themed templates below are chosen by prompt keyword overlap.
// The neutral studio is the generic INTERIOR fallback (a clean cyclorama). The dedicated
// GARAGE / OFFICE / KITCHEN interiors carry their own keywords so those prompts route to a
// DISTINCT room instead of all sharing the empty studio cyc; truly generic indoor prompts
// (room/indoor/interior/studio) still land on the neutral studio.
const STUDIO_DEFAULT: SetTemplate = {
  id: "studio",
  keywords: ["indoor", "interior", "room", "studio", "lab", "warehouse", "house", "home", "apartment"],
  set: STUDIO,
  walkableBounds: BOUNDS
};

export const SET_TEMPLATES: readonly SetTemplate[] = [
  STUDIO_DEFAULT,
  { id: "garage", keywords: ["garage", "workshop", "shop", "car", "vehicle", "mechanic", "tools", "repair"], set: GARAGE, walkableBounds: BOUNDS },
  { id: "office", keywords: ["office", "desk", "workspace", "cubicle", "meeting", "computer", "monitor"], set: OFFICE, walkableBounds: BOUNDS },
  { id: "kitchen", keywords: ["kitchen", "cook", "cooking", "diner", "cafe", "chef", "fridge", "stove", "counter"], set: KITCHEN, walkableBounds: BOUNDS },
  { id: "moon-garden", keywords: ["moon", "garden", "night", "bedtime", "lily", "glow"], set: MOON_GARDEN, walkableBounds: BOUNDS, groundProp: { propId: "mushroom", query: "glowing mushroom", scaleRange: [0.06, 0.16], feetOffset: 2.8 } },
  { id: "space-station", keywords: ["space", "station", "spaceship", "astronaut", "planet", "orbit", "galaxy", "cosmos", "asteroid"], set: SPACE_STATION, walkableBounds: BOUNDS, groundProp: { propId: "crystal", query: "glowing crystal", scaleRange: [0.08, 0.2], feetOffset: 0 } },
  { id: "meadow", keywords: ["meadow", "field", "day", "sunny", "grass", "park", "forest", "flower"], set: MEADOW, walkableBounds: BOUNDS, groundProp: { propId: "flower", query: "low poly flower", scaleRange: [0.1, 0.25], feetOffset: 0 } },
  {
    id: "cosmic-stage",
    keywords: [
      "black hole",
      "space doc",
      "solar system",
      "event horizon",
      "saturn",
      "rings",
      "planet",
      "earth",
      "mars",
      "nebula",
      "astronomy",
      "cosmology",
      "singularity",
      "accretion",
      "supernova",
      "exoplanet",
      "universe",
      "kerr"
    ],
    set: COSMIC_STAGE,
    walkableBounds: COSMIC_BOUNDS
  },
  {
    id: "history-diorama",
    keywords: [
      "history today",
      "war room",
      "tactical map",
      "history",
      "historical",
      "diorama",
      "battlefield",
      "ancient",
      "relic",
      "empire",
      "campaign",
      "artifact",
      "legion",
      "medieval",
      "antiquity",
      "museum",
      "siege",
      "naval"
    ],
    set: HISTORY_DIORAMA,
    walkableBounds: BOUNDS
  },
  {
    id: "broadcast-desk",
    keywords: [
      "broadcast desk",
      "anchor desk",
      "news desk",
      "newsroom",
      "broadcast",
      "newscast",
      "anchor",
      "commentary",
      "teleprompter",
      "headline",
      "desk"
    ],
    set: BROADCAST_DESK,
    walkableBounds: BOUNDS
  }
];

export function getSetTemplate(id: string): SetTemplate | undefined {
  return SET_TEMPLATES.find((t) => t.id === id);
}

/**
 * Pick the best set template for a prompt by keyword overlap. Multi-word domain phrases
 * (e.g. "black hole", "space doc", "broadcast desk", "history today") carry weight 2 so
 * specific broadcast stages win cleanly over generic single-word overlaps. When NOTHING
 * matches, the fallback is the NEUTRAL STUDIO set — never the Moon Garden.
 */
export function pickSetForPrompt(prompt: string): SetTemplate {
  const text = prompt.toLowerCase();
  let best = STUDIO_DEFAULT;
  let bestScore = 0;
  for (const t of SET_TEMPLATES) {
    const score = t.keywords.reduce((n, k) => n + (text.includes(k) ? (k.includes(" ") ? 2 : 1) : 0), 0);
    if (score > bestScore) { bestScore = score; best = t; }
  }
  return best;
}
