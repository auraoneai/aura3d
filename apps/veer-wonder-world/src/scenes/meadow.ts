import {
  effects,
  geometry,
  instances,
  primitives,
  world,
  type AuraColor,
  type AuraNodeBuilder,
  type AuraSceneNode
} from "@aura3d/engine";
import { type ComposePart, type ProceduralVec3 } from "@aura3d/engine/procedural";
import {
  archStoneBridge,
  buildAnimatedBrookNode,
  buildBackdropHillNode,
  buildHorizonCumulusBankNodes,
  buildIslandPlinthNode,
  buildLushStorybookGrassNodes,
  buildStorybookWildflowerBedNodes,
  buildStorybookWorldTreeNodes,
  cachedDioramaSpec,
  clayMat,
  composeGeometry,
  coneSpec,
  createBackdropHillHeightSampler,
  createDeterministicRng,
  createIslandPlinthHeightSampler,
  ellipsoidSpec,
  gentleBreezeWind,
  instanceClayMat,
  instanceStoneMat,
  instanceWoodMat,
  meadowFloorMat,
  ribbonAlongSpline,
  roundedBoxSpec,
  sculptCurvedLimb,
  splitInstancePlacements,
  srgbHexToLinearRgba,
  type AuraInstanceInput
} from "./diorama-terrain.js";
import type { Vec3 } from "./motion.js";
import type {
  WorldAnimatedNodeSpec,
  WorldDefinition,
  WorldDioramaContext,
  WorldDioramaSlice,
  WorldSceneNode
} from "./worlds.js";

const WILDFLOWER_COLORS: readonly AuraColor[] = [
  "#FFFDF6",
  "#FFE680",
  "#FFB8CC",
  "#FFF4B8",
  "#D9C6FA",
  "#FFAEC2"
];

const BROOK_CHANNEL_2D: readonly (readonly [number, number])[] = [
  [-7.8, -4.65],
  [-4.9, -4.2],
  [-1.95, -4.02],
  [1.35, -4.18],
  [4.55, -3.62],
  [6.95, -1.95]
];

const BROOK_SPLINE_3D: readonly ProceduralVec3[] = BROOK_CHANNEL_2D.map(([x, z]) => [x, -0.012, z]);

export function meadowScene(ctx: WorldDioramaContext): WorldDioramaSlice {
  const rng = createDeterministicRng(0x51a7e1);
  const nodes: WorldSceneNode[] = [];

  const meadowPlinthSpec = {
    seed: 101,
    span: [46, 30] as const,
    segments: [38, 36] as const,
    flatStageRadius: 3.75,
    islandRadius: 14.2,
    islandRadiusX: 21.6,
    outerSwellAmplitude: 0.38,
    channel: {
      points: BROOK_CHANNEL_2D,
      halfWidth: 0.56,
      depth: 0.22
    },
    plinthBaseY: -1.1
  };
  const meadowWestHill = {
    seed: 211,
    position: [-9.8, -0.18, -9.4] as const,
    size: [18.5, 9.4] as const,
    peakHeight: 2.35,
    rotationY: 0.18
  };
  const meadowCenterHill = {
    seed: 212,
    position: [0.6, -0.22, -11.8] as const,
    size: [21.5, 10.4] as const,
    peakHeight: 2.95
  };
  const meadowEastHill = {
    seed: 213,
    position: [10.0, -0.18, -9.2] as const,
    size: [18.2, 9.2] as const,
    peakHeight: 2.2,
    rotationY: -0.16
  };
  const samplePlinthY = createIslandPlinthHeightSampler(meadowPlinthSpec);
  const hillSamplers = [
    createBackdropHillHeightSampler(meadowWestHill),
    createBackdropHillHeightSampler(meadowCenterHill),
    createBackdropHillHeightSampler(meadowEastHill)
  ];
  const sampleBackdropY = (x: number, z: number): number => {
    let best = samplePlinthY(x, z);
    for (const s of hillSamplers) {
      const hy = s(x, z);
      if (hy > best) best = hy;
    }
    return best;
  };

  // 1. Sculpted organic clover-green island plinth (strictly y = 0.000 inside r <= 3.75m)
  //    with a carved creek channel in the outer mid-ground for the animated brook.
  nodes.push(
    buildIslandPlinthNode({
      name: "meadow felt island plinth",
      material: meadowFloorMat("#74B65E"),
      ...meadowPlinthSpec
    }),
    primitives.cylinder({
      name: "meadow clay plinth rim",
      size: [43.2, 0.45, 27.6],
      position: [0, -0.92, 0],
      material: clayMat("#C8A882", false),
      castShadow: false,
      receiveShadow: true
    })
  );

  // 2. Rolling sculpted outer hills framing the golden-hour horizon
  nodes.push(
    buildBackdropHillNode({
      name: "meadow west hill",
      material: meadowFloorMat("#82C26A", false),
      ...meadowWestHill
    }),
    buildBackdropHillNode({
      name: "meadow center hill",
      material: meadowFloorMat("#6BA856", false),
      ...meadowCenterHill
    }),
    buildBackdropHillNode({
      name: "meadow east hill",
      material: meadowFloorMat("#8CC872", false),
      ...meadowEastHill
    })
  );

  // 3. Winding crystal-clear animated storybook brook + submerged river stones + arched footbridge
  nodes.push(
    ribbonAlongSpline({
      name: "meadow creek sandy bed",
      points: BROOK_CHANNEL_2D.map(([x, z]): ProceduralVec3 => [x, -0.15, z]),
      halfWidthBottom: 0.78,
      halfWidthTop: 0.68,
      height: 0.03,
      baseY: -0.04,
      segments: 48,
      material: clayMat("#C9AE82", false)
    }),
    buildAnimatedBrookNode({
      name: "meadow babbling brook surface",
      points: BROOK_SPLINE_3D,
      halfWidth: 0.62,
      segments: 56,
      shallowColor: "#5CE0EC",
      deepColor: "#146B96",
      reducedMotion: ctx.reducedMotion
    }),
    archStoneBridge({
      name: "meadow cobble timber footbridge",
      position: [-1.88, 0.02, -4.02],
      rotationY: Math.PI * 0.48,
      spanLength: 2.25,
      deckWidth: 1.08,
      archRise: 0.34
    })
  );

  const brookPebbleSpec = cachedDioramaSpec("meadow-brook-pebble", () =>
    ellipsoidSpec(0.14, 0.075, 0.11, 16, 12)
  );
  const brookPebbleInstances: AuraInstanceInput[] = [];
  for (let i = 0; i < BROOK_CHANNEL_2D.length - 1; i += 1) {
    const a = BROOK_CHANNEL_2D[i]!;
    const b = BROOK_CHANNEL_2D[i + 1]!;
    for (let sub = 0; sub < 4; sub += 1) {
      const f = (sub + 0.3) / 4;
      const cx = a[0] + (b[0] - a[0]) * f;
      const cz = a[1] + (b[1] - a[1]) * f;
      if (Math.abs(cx + 1.88) < 0.85) continue;
      for (const bank of [-1, 1] as const) {
        brookPebbleInstances.push({
          position: [cx + (rng() - 0.5) * 0.22, 0.02, cz + bank * (0.58 + rng() * 0.14)],
          rotation: [0, rng() * Math.PI * 2, 0],
          scale: [0.8 + rng() * 0.45, 0.75 + rng() * 0.35, 0.8 + rng() * 0.4],
          color: bank < 0 ? "#DED5C7" : "#CFC5B6"
        });
      }
    }
  }
  nodes.push(
    instances.custom(brookPebbleSpec, {
      name: "meadow brook bank cobbles",
      material: instanceStoneMat("#FFFFFF"),
      ...splitInstancePlacements(brookPebbleInstances),
      castShadow: false,
      receiveShadow: true
    })
  );

  // 4. Winding cream-clay garden path + sculpted stepping-stone flower path
  nodes.push(
    ribbonAlongSpline({
      name: "meadow winding clay path",
      points: [
        [-7.4, 0.004, 2.75],
        [-4.2, 0.004, 2.52],
        [-1.2, 0.004, 2.68],
        [1.8, 0.004, 2.58],
        [4.45, 0.004, 2.62],
        [6.25, 0.004, 1.82],
        [6.95, 0.004, -1.25],
        [5.8, 0.004, -3.3]
      ],
      halfWidthBottom: 0.56,
      halfWidthTop: 0.46,
      height: 0.022,
      baseY: -0.015,
      segments: 48,
      material: clayMat("#F1E4CC", false)
    })
  );

  const steppingStoneSpec = cachedDioramaSpec("meadow-stepping-stone", () =>
    roundedBoxSpec(0.46, 0.036, 0.36, 0.09, 3)
  );
  const steppingStones: readonly AuraInstanceInput[] = [
    { position: [-6.1, 0.016, 2.66], scale: [1.04, 1, 0.9], rotation: [0, 0.18, 0], color: "#EAE0CE" },
    { position: [-4.7, 0.016, 2.55], scale: [0.94, 1, 0.88], rotation: [0, -0.22, 0], color: "#DFD3BF" },
    { position: [-3.3, 0.016, 2.58], scale: [1.02, 1, 0.86], rotation: [0, 0.28, 0], color: "#EDE3D2" },
    { position: [-1.85, 0.018, -2.72], scale: [0.92, 1, 0.84], rotation: [0, 0.08, 0], color: "#E6DBC8" },
    { position: [-1.88, 0.02, -3.12], scale: [0.96, 1, 0.86], rotation: [0, -0.12, 0], color: "#DFD3BF" },
    { position: [0.3, 0.016, 2.62], scale: [1.06, 1, 0.88], rotation: [0, 0.14, 0], color: "#EAE0CE" },
    { position: [2.5, 0.016, 2.56], scale: [0.96, 1, 0.84], rotation: [0, -0.2, 0], color: "#E2D6C2" },
    { position: [4.35, 0.016, 2.6], scale: [1.02, 1, 0.88], rotation: [0, 0.24, 0], color: "#ECE2D0" },
    { position: [5.95, 0.016, 1.88], scale: [0.98, 1, 0.86], rotation: [0, 0.48, 0], color: "#DFD3BF" }
  ];
  nodes.push(
    instances.custom(steppingStoneSpec, {
      name: "meadow stepping stone flags",
      material: instanceStoneMat("#FFFFFF"),
      ...splitInstancePlacements(steppingStones),
      castShadow: false,
      receiveShadow: true
    })
  );

  // 5. Multi-petal swaying wildflowers & sculpted clover grass tufts (single draw per pool)
  const grassTuftSpec = cachedDioramaSpec("meadow-clover-grass-tuft", () => {
    const blade = coneSpec(0.036, 0.26, 10, 0.008);
    const leaf = ellipsoidSpec(0.048, 0.016, 0.038, 10, 8);
    return composeGeometry([
      { geometry: blade, position: [0, 0.13, 0], rotation: [0.08, 0, 0.1] },
      { geometry: blade, position: [-0.035, 0.11, 0.02], rotation: [-0.12, 0.6, 0.22], scale: 0.86 },
      { geometry: blade, position: [0.038, 0.115, -0.02], rotation: [0.14, -0.5, -0.2], scale: 0.9 },
      { geometry: leaf, position: [-0.04, 0.04, 0.04], rotation: [0.2, 0.4, 0] },
      { geometry: leaf, position: [0.04, 0.045, -0.03], rotation: [-0.2, -0.5, 0] }
    ]);
  });

  const wildflowerSpec = cachedDioramaSpec("meadow-wildflower-blossom", () => {
    const parts: ComposePart[] = [];
    const stem = sculptCurvedLimb(
      [
        [0, 0, 0],
        [0.012, 0.11, 0.008],
        [0, 0.22, 0]
      ],
      0.015,
      { steps: 8, radialSegments: 8 }
    );
    parts.push({
      geometry: stem,
      color: srgbHexToLinearRgba("#6AB05A")
    });
    const leaf = ellipsoidSpec(0.046, 0.014, 0.024, 10, 8);
    parts.push(
      {
        geometry: leaf,
        position: [0.035, 0.08, 0],
        rotation: [0, 0.3, 0.38],
        color: srgbHexToLinearRgba("#74B963")
      },
      {
        geometry: leaf,
        position: [-0.032, 0.11, 0.01],
        rotation: [0, -0.4, -0.36],
        color: srgbHexToLinearRgba("#68AD58")
      }
    );
    const petal = ellipsoidSpec(0.046, 0.015, 0.026, 12, 8);
    const petalCount = 6;
    for (let p = 0; p < petalCount; p += 1) {
      const ang = (p / petalCount) * Math.PI * 2;
      parts.push({
        geometry: petal,
        position: [Math.cos(ang) * 0.052, 0.225, Math.sin(ang) * 0.052],
        rotation: [0.12, -ang, 0],
        color: srgbHexToLinearRgba("#FFFFFF")
      });
    }
    const pollen = ellipsoidSpec(0.032, 0.022, 0.032, 12, 8);
    parts.push({
      geometry: pollen,
      position: [0, 0.236, 0],
      color: srgbHexToLinearRgba("#F9C642")
    });
    return composeGeometry(parts);
  });

  const grassInstances: AuraInstanceInput[] = [];
  const flowerInstances: AuraInstanceInput[] = [];
  const grassPalette: readonly AuraColor[] = ["#6FB05B", "#7EC06A", "#63A352", "#8BC975"];

  const ringCount = 40;
  for (let i = 0; i < ringCount; i += 1) {
    const angle = (i / ringCount) * Math.PI * 2 + (rng() - 0.5) * 0.12;
    const radius = 3.72 + rng() * 3.75;
    const gx = Math.cos(angle) * radius;
    const gz = Math.sin(angle) * radius * 0.88 - 0.45;
    // Keep stage play area and brook channel clear
    if (Math.abs(gx) < 3.15 && gz > -2.4 && gz < 2.2) continue;
    if (gz < -3.35 && gz > -4.75) continue;

    const scaleY = 0.82 + rng() * 0.46;
    const gRotY = rng() * Math.PI * 2;
    const gRotZ = (rng() - 0.5) * 0.1;
    const gScaleX = 0.88 + rng() * 0.3;
    const gScaleZ = 0.88 + rng() * 0.3;
    const inSideGateway = Math.abs(gx) > 3.05 && Math.abs(gz - 0.1) < 1.0;
    if (!inSideGateway) {
      grassInstances.push({
        position: [gx, 0, gz],
        rotation: [0, gRotY, gRotZ],
        scale: [gScaleX, scaleY, gScaleZ],
        color: grassPalette[i % grassPalette.length]!
      });
    }

    if (i % 4 !== 3) {
      const dx = gx + (rng() - 0.5) * 0.38;
      const dz = gz + (rng() - 0.5) * 0.38;
      const fRotX = 0.06 * (rng() - 0.5);
      const fRotY = rng() * Math.PI * 2;
      const fRotZ = 0.06 * (rng() - 0.5);
      const fScale = 0.88 + rng() * 0.38;
      if (Math.abs(dx) < 3.15 && dz > -2.4 && dz < 2.2) continue;
      if (dz < -3.35 && dz > -4.75) continue;
      if (Math.abs(dx) > 3.05 && Math.abs(dz - 0.1) < 1.0) continue;
      flowerInstances.push({
        position: [dx, 0, dz],
        rotation: [fRotX, fRotY, fRotZ],
        scale: fScale,
        color: WILDFLOWER_COLORS[i % WILDFLOWER_COLORS.length]!
      });
    }
  }

  const grassWind = gentleBreezeWind(ctx.reducedMotion, 0.24, 0.28, 40);
  const flowerWind = gentleBreezeWind(ctx.reducedMotion, 0.26, 0.28, 40);
  nodes.push(
    instances.custom(grassTuftSpec, {
      name: "meadow clover grass tufts",
      material: instanceClayMat("#FFFFFF"),
      ...splitInstancePlacements(grassInstances),
      ...(grassWind ? { wind: grassWind } : {}),
      castShadow: false,
      receiveShadow: true
    }),
    instances.custom(wildflowerSpec, {
      name: "meadow multi petal wildflowers",
      material: instanceClayMat("#FFFFFF"),
      ...splitInstancePlacements(flowerInstances),
      ...(flowerWind ? { wind: flowerWind } : {}),
      castShadow: false,
      receiveShadow: true
    })
  );

  // 6. Sculpted split-rail cedar timber fence framing the outer meadow wings (`instances.custom`)
  //    with open ~2.2m pasture gateways across z in [-1.00, +1.20] on both sides.
  const fencePostSpec = cachedDioramaSpec("meadow-split-rail-post", () =>
    composeGeometry([
      { geometry: roundedBoxSpec(0.115, 0.58, 0.115, 0.022), position: [0, 0.29, 0] },
      { geometry: ellipsoidSpec(0.068, 0.045, 0.068, 14, 10), position: [0, 0.59, 0] }
    ])
  );
  const fenceRailSpec = cachedDioramaSpec("meadow-split-rail-bar", () =>
    roundedBoxSpec(0.058, 0.078, 1.0, 0.016)
  );

  const postCoords: readonly [number, number, number][] = [
    [-5.0, -2.28, 0.18],
    [-4.78, -1.0, 0.1],
    [-4.94, 1.2, -0.06],
    [-4.98, 1.95, -0.1],
    [5.0, -2.28, -0.18],
    [4.78, -1.0, -0.1],
    [4.94, 1.2, 0.06],
    [4.98, 1.95, 0.1]
  ];
  const postInstances: AuraInstanceInput[] = postCoords.map(([px, pz, yaw]) => ({
    position: [px, 0, pz],
    rotation: [0, yaw, 0]
  }));

  const railPairs: readonly [number, number][] = [
    [0, 1],
    [2, 3],
    [4, 5],
    [6, 7]
  ];
  const railInstances: AuraInstanceInput[] = [];
  for (const [i0, i1] of railPairs) {
    const a = postCoords[i0]!;
    const b = postCoords[i1]!;
    const mx = (a[0] + b[0]) * 0.5;
    const mz = (a[1] + b[1]) * 0.5;
    const span = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
    railInstances.push(
      { position: [mx, 0.44, mz], rotation: [0, yaw, 0], scale: [1, 1, span] },
      { position: [mx, 0.23, mz], rotation: [0, yaw, 0], scale: [1, 1, span] }
    );
  }

  nodes.push(
    instances.custom(fencePostSpec, {
      name: "meadow cedar fence posts",
      material: instanceWoodMat("#DFBE93"),
      ...splitInstancePlacements(postInstances),
      castShadow: true,
      receiveShadow: true
    }),
    instances.custom(fenceRailSpec, {
      name: "meadow cedar split rails",
      material: instanceWoodMat("#E7CAA2"),
      ...splitInstancePlacements(railInstances),
      castShadow: true,
      receiveShadow: true
    })
  );

  const animated: WorldAnimatedNodeSpec[] = [];

  // 7. Aura3D 6.4.1 Pixar-storybook living meadow: 1-draw WebGPU+WebGL2 lush swaying clover grass
  //    carpeting foreground/banks/hills, botanical wildflower beds, full-canopy hero `world.tree`
  //    oaks/aspens/bushes casting leafy dappled shadows, gentle butterflies & sunlit pollen motes.
  nodes.push(
    buildHorizonCumulusBankNodes({
      id: "meadow-pixar-horizon-clouds",
      seed: 1117,
      clouds: [
        { position: [-9.2, 5.2, -18.5], scale: [1.45, 0.92, 0.85] },
        { position: [-2.2, 5.7, -21.0], scale: [1.75, 1.0, 0.9] },
        { position: [6.8, 5.1, -19.2], scale: [1.55, 0.94, 0.85] },
        { position: [14.5, 4.6, -20.5], scale: [1.35, 0.86, 0.8] }
      ]
    }),
    buildLushStorybookGrassNodes({
      id: "meadow-living-grass-carpet",
      seed: 1017,
      count: 1950,
      bounds: { min: [-12.5, -10.8], max: [12.5, 4.4] },
      heightAt: sampleBackdropY,
      excludeCircles: [
        { center: [0, 0.15], radius: 2.05 },
        { center: [-1.88, -3.5], radius: 1.05 },
        { center: [-4.6, 0.1], radius: 1.05 },
        { center: [4.6, 0.1], radius: 1.05 }
      ],
      excludePolyline: {
        points: BROOK_CHANNEL_2D,
        halfWidth: 0.72
      },
      rootColor: "#3D8232",
      midColor: "#6EC24D",
      tipColor: "#C4F278",
      scaleRange: [0.85, 1.55],
      reducedMotion: ctx.reducedMotion
    }),
    buildStorybookWildflowerBedNodes({
      id: "meadow-botanical-wildflowers",
      seed: 1019,
      heightAt: sampleBackdropY,
      clusters: [
        { center: [-3.4, -2.55], radius: 1.1, count: 28 },
        { center: [3.35, -2.65], radius: 1.15, count: 30 },
        { center: [-4.5, 1.65], radius: 1.25, count: 26 },
        { center: [4.45, 1.55], radius: 1.25, count: 26 },
        { center: [-0.25, -4.95], radius: 1.2, count: 26 },
        { center: [2.65, -4.75], radius: 1.15, count: 24 },
        { center: [-5.8, -5.2], radius: 1.5, count: 26 },
        { center: [5.6, -4.9], radius: 1.5, count: 26 },
        { center: [-2.8, 2.35], radius: 0.95, count: 18 },
        { center: [2.9, 2.35], radius: 0.95, count: 18 }
      ],
      palette: ["#FFFDF8", "#FFE668", "#FFA6C4", "#D8BEFA", "#FFD082", "#9CD8FF"],
      reducedMotion: ctx.reducedMotion
    }),
    ...buildStorybookWorldTreeNodes({
      id: "meadow-hero-oak-grove",
      species: "oak",
      season: "spring",
      age: 0.64,
      seed: 1021,
      castShadow: true,
      reducedMotion: ctx.reducedMotion,
      placements: [
        { position: [-4.15, sampleBackdropY(-4.15, -3.7) - 0.05, -3.7], rotationY: 0.45, scale: 0.37 },
        { position: [4.25, sampleBackdropY(4.25, -3.85) - 0.05, -3.85], rotationY: 2.35, scale: 0.35 },
        { position: [-7.4, sampleBackdropY(-7.4, -7.8) - 0.08, -7.8], rotationY: 1.2, scale: 0.5 },
        { position: [7.6, sampleBackdropY(7.6, -7.6) - 0.08, -7.6], rotationY: 3.1, scale: 0.48 }
      ]
    }),
    ...buildStorybookWorldTreeNodes({
      id: "meadow-blossom-aspen-grove",
      species: "aspen",
      season: "spring",
      age: 0.62,
      seed: 1029,
      castShadow: true,
      fruitColor: "#FFB6D0",
      reducedMotion: ctx.reducedMotion,
      placements: [
        { position: [0.55, sampleBackdropY(0.55, -5.35) - 0.06, -5.35], rotationY: 1.1, scale: 0.42 },
        { position: [-3.2, sampleBackdropY(-3.2, -9.8) - 0.08, -9.8], rotationY: 2.2, scale: 0.5 },
        { position: [3.6, sampleBackdropY(3.6, -9.5) - 0.08, -9.5], rotationY: 0.6, scale: 0.48 }
      ]
    }),
    ...buildStorybookWorldTreeNodes({
      id: "meadow-botanical-shrubs",
      species: "bush",
      season: "summer",
      age: 0.58,
      seed: 1037,
      castShadow: true,
      reducedMotion: ctx.reducedMotion,
      placements: [
        { position: [-3.35, sampleBackdropY(-3.35, -2.55) - 0.02, -2.55], rotationY: 0.5, scale: 0.34 },
        { position: [3.35, sampleBackdropY(3.35, -2.65) - 0.02, -2.65], rotationY: 1.8, scale: 0.32 },
        { position: [-4.55, sampleBackdropY(-4.55, 1.85) - 0.02, 1.85], rotationY: 2.4, scale: 0.3 },
        { position: [4.6, sampleBackdropY(4.6, 1.8) - 0.02, 1.8], rotationY: 0.9, scale: 0.28 }
      ]
    })
  );

  if (!ctx.reducedMotion) {
    nodes.push(
      world.flock({
        id: "meadow-storybook-butterflies",
        name: "meadow slow pastel butterflies",
        preset: "butterflies",
        count: 14,
        maxSpeed: 1.1,
        wingFlapSpeed: 4.6,
        bounds: { min: [-5.8, 1.25, -5.8], max: [5.8, 2.9, -1.8] }
      }),
      world
        .fireflies({
          id: "meadow-sunlit-pollen",
          name: "meadow warm sunlit pollen motes",
          count: 18,
          area: [38, 8.5, 22],
          color: "#FFF4C4",
          baseFrequency: 0.42,
          syncPulse: 0.35,
          pulseSharpness: 1.4,
          position: [0, 1.0, -3.5]
        })
        .scale(0.24),
      effects.lightCone({
        name: "meadow-canopy-sunbeam-west",
        color: "#FFF1CA",
        intensity: 0.16,
        position: [-3.1, 4.4, -4.6],
        direction: [0.34, -0.84, 0.42],
        length: 6.2,
        coneAngle: 0.38,
        softness: 0.92
      }),
      effects.lightCone({
        name: "meadow-canopy-sunbeam-east",
        color: "#FFF3D2",
        intensity: 0.14,
        position: [2.8, 4.5, -4.8],
        direction: [0.28, -0.86, 0.42],
        length: 6.0,
        coneAngle: 0.36,
        softness: 0.92
      })
    );
  }

  return {
    nodes,
    animated,
    replaceDefaultGround: true
  };
}

/**
 * Sunny Meadow — organic clover island, lush 1-draw swaying grass carpet,
 * botanical spring oaks/aspens/shrubs, crystal-clear shimmering brook with
 * arched cobble & timber footbridge, stepping-stone flower path, split-rail
 * cedar fence, and painted cumulus sky.
 */
export const meadow: WorldDefinition = {
  id: "meadow",
  workingTitle: "Momo Meadow",
  ground: { color: "#74B65E", size: 70 },
  musicBed: "meadowBed",
  buildDiorama: meadowScene,
  dressing: [
    { kind: "model", key: "tree", at: [-3.9, 0, -3.5], yaw: 0.3, heightM: 2.65, replacedByDiorama: true },
    { kind: "model", key: "tree", at: [4.0, 0, -3.7], yaw: -0.42, heightM: 2.45, replacedByDiorama: true },
    { kind: "model", key: "tree", at: [0.45, 0, -5.1], yaw: 0.85, heightM: 2.95, replacedByDiorama: true },
    { kind: "model", key: "bush", at: [-3.25, 0, -2.55], yaw: 0.5, heightM: 0.68, replacedByDiorama: true },
    { kind: "model", key: "bush", at: [3.25, 0, -2.65], yaw: -0.6, heightM: 0.64, replacedByDiorama: true },
    { kind: "model", key: "bush", at: [-4.45, 0, 1.8], yaw: 1.1, heightM: 0.6, replacedByDiorama: true },
    { kind: "model", key: "flower", at: [-3.08, 0, 1.55], yaw: 0.2, heightM: 0.42 },
    { kind: "model", key: "flower", at: [3.12, 0, 1.48], yaw: -0.4, heightM: 0.42 },
    { kind: "model", key: "flower", at: [-2.35, 0, -2.85], yaw: 0.7, heightM: 0.4 },
    { kind: "model", key: "flower", at: [2.45, 0, -2.85], yaw: -0.8, heightM: 0.4 },
    { kind: "model", key: "cloud", at: [-2.8, 4.35, -7.4], yaw: 0.1, heightM: 0.92, castShadow: false, replacedByDiorama: true },
    { kind: "model", key: "cloud", at: [3.1, 4.75, -8.1], yaw: -0.15, heightM: 1.05, castShadow: false, replacedByDiorama: true }
  ]
};
