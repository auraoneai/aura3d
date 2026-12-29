import {
  effects,
  geometry,
  instances,
  primitives,
  world,
  type AuraColor,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import { type ComposePart, type ProceduralVec2 } from "@aura3d/engine/procedural";
import {
  bioluminescentMat,
  brushedMetalMat,
  buildBackdropHillNode,
  buildCalmPondNode,
  buildHorizonCumulusBankNodes,
  buildIslandPlinthNode,
  buildLushStorybookGrassNodes,
  buildStorybookWildflowerBedNodes,
  buildStorybookWorldTreeNodes,
  cachedDioramaSpec,
  ceramicMat,
  clayMat,
  composeGeometry,
  createBackdropHillHeightSampler,
  createDeterministicRng,
  createIslandPlinthHeightSampler,
  cylinderSpec,
  dioramaGroup,
  ellipsoidSpec,
  extrudeContourSpec,
  gentleBreezeWind,
  instanceClayMat,
  instanceSatinMat,
  instanceStoneMat,
  lacquerMat,
  meadowFloorMat,
  pergolaTrellis,
  ribbonAlongSpline,
  roundedBoxSpec,
  sculptOrganicLathe,
  splitInstancePlacements,
  srgbHexToLinearRgba,
  stoneMat,
  tubeAlongSpline,
  type AuraInstanceInput
} from "./diorama-terrain.js";
import type { Vec3 } from "./motion.js";
import { buildPondRipples } from "./pond-ripples.js";
import type {
  WorldAnimatedNodeSpec,
  WorldDefinition,
  WorldDioramaContext,
  WorldDioramaSlice,
  WorldSceneNode
} from "./worlds.js";

const STOMP_PAD_SPECS: readonly { readonly at: Vec3; readonly color: string; readonly yaw: number }[] = [
  { at: [-3.35, 0, -1.25], color: "#F59CB8", yaw: 0.18 },
  { at: [-2.15, 0, -2.52], color: "#FAD26E", yaw: 0.08 },
  { at: [0, 0, -2.72], color: "#93DEB4", yaw: 0 },
  { at: [2.15, 0, -2.52], color: "#8AC4F4", yaw: -0.08 },
  { at: [3.35, 0, -1.25], color: "#C5A6F2", yaw: -0.18 }
];

const LOTUS_POND_CENTER: readonly [number, number] = [-4.95, -1.62];
const LOTUS_POND_RADIUS = 1.02;

function buildLilyPadAndLotusNodes(): AuraNodeBuilder<AuraSceneNode> {
  const padSpec = cachedDioramaSpec("music-garden-lily-pad", () => {
    const outer: ProceduralVec2[] = [];
    const segs = 28;
    const startAngle = 0.22;
    const endAngle = Math.PI * 2 - 0.22;
    outer.push([0.02, 0]);
    for (let i = 0; i <= segs; i += 1) {
      const a = startAngle + (i / segs) * (endAngle - startAngle);
      outer.push([Math.cos(a) * 0.24, Math.sin(a) * 0.24]);
    }
    const raw = extrudeContourSpec({
      outer,
      depth: 0.022,
      bevelSize: 0.006,
      bevelThickness: 0.006,
      bevelSegments: 2
    });
    return composeGeometry([{ geometry: raw, rotation: [Math.PI * 0.5, 0, 0] }]);
  });

  const lotusSpec = cachedDioramaSpec("music-garden-lotus-blossom", () => {
    const parts: ComposePart[] = [];
    const outerPetal = ellipsoidSpec(0.068, 0.024, 0.034, 14, 10);
    const innerPetal = ellipsoidSpec(0.054, 0.032, 0.028, 14, 10);
    for (let i = 0; i < 8; i += 1) {
      const ang = (i / 8) * Math.PI * 2;
      parts.push({
        geometry: outerPetal,
        position: [Math.cos(ang) * 0.062, 0.024, Math.sin(ang) * 0.062],
        rotation: [0, -ang, 0.36],
        color: srgbHexToLinearRgba("#FF9EBD")
      });
    }
    for (let i = 0; i < 6; i += 1) {
      const ang = ((i + 0.5) / 6) * Math.PI * 2;
      parts.push({
        geometry: innerPetal,
        position: [Math.cos(ang) * 0.042, 0.046, Math.sin(ang) * 0.042],
        rotation: [0, -ang, 0.68],
        color: srgbHexToLinearRgba("#FFD0E2")
      });
    }
    parts.push({
      geometry: ellipsoidSpec(0.034, 0.026, 0.034, 12, 10),
      position: [0, 0.052, 0],
      color: srgbHexToLinearRgba("#FAD15A")
    });
    return composeGeometry(parts);
  });

  const padSpots: readonly { readonly pos: Vec3; readonly yaw: number; readonly scale: number; readonly hasLotus: boolean }[] = [
    { pos: [-4.72, 0.024, -1.39], yaw: 0.4, scale: 1.05, hasLotus: true },
    { pos: [-5.22, 0.024, -1.79], yaw: 2.1, scale: 0.96, hasLotus: true },
    { pos: [-4.78, 0.024, -1.95], yaw: -1.1, scale: 0.84, hasLotus: false },
    { pos: [-5.12, 0.024, -1.25], yaw: 1.3, scale: 0.9, hasLotus: true }
  ];

  const padInstances: AuraInstanceInput[] = padSpots.map((s) => ({
    position: s.pos,
    rotation: [0, s.yaw, 0],
    scale: s.scale,
    color: "#5DB07E"
  }));
  const lotusInstances: AuraInstanceInput[] = padSpots
    .filter((s) => s.hasLotus)
    .map((s, idx) => ({
      position: [s.pos[0], s.pos[1] + 0.012, s.pos[2]],
      rotation: [0, s.yaw + idx * 0.5, 0],
      scale: s.scale,
      color: idx === 1 ? "#FFF4F8" : "#FFFFFF"
    }));

  return dioramaGroup("music garden lotus lily pads", [
    instances.custom(padSpec, {
      name: "music garden notched lily pads",
      material: instanceClayMat("#FFFFFF"),
      ...splitInstancePlacements(padInstances),
      castShadow: false,
      receiveShadow: true
    }),
    instances.custom(lotusSpec, {
      name: "music garden sculpted lotus blossoms",
      material: instanceSatinMat("#FFFFFF"),
      ...splitInstancePlacements(lotusInstances),
      castShadow: true,
      receiveShadow: true
    })
  ]);
}

export function musicGardenScene(ctx: WorldDioramaContext): WorldDioramaSlice {
  const rng = createDeterministicRng(0x6d757369);
  const nodes: WorldSceneNode[] = [];
  const animated: WorldAnimatedNodeSpec[] = [];

  const gardenPlinthSpec = {
    seed: 302,
    span: [46, 29] as const,
    segments: [38, 36] as const,
    flatStageRadius: 3.75,
    islandRadius: 13.8,
    islandRadiusX: 21.6,
    outerSwellAmplitude: 0.32,
    basin: {
      center: LOTUS_POND_CENTER,
      radius: LOTUS_POND_RADIUS,
      depth: 0.22
    },
    plinthBaseY: -1.08
  };
  const gardenLeftHill = {
    seed: 311,
    position: [-9.6, -0.2, -9.2] as const,
    size: [18.0, 9.0] as const,
    peakHeight: 2.1,
    rotationY: 0.2
  };
  const gardenCenterHill = {
    seed: 312,
    position: [0, -0.22, -11.4] as const,
    size: [20.4, 9.6] as const,
    peakHeight: 2.55
  };
  const gardenRightHill = {
    seed: 313,
    position: [9.6, -0.2, -9.2] as const,
    size: [18.0, 9.0] as const,
    peakHeight: 2.1,
    rotationY: -0.2
  };
  const samplePlinthY = createIslandPlinthHeightSampler(gardenPlinthSpec);
  const hillSamplers = [
    createBackdropHillHeightSampler(gardenLeftHill),
    createBackdropHillHeightSampler(gardenCenterHill),
    createBackdropHillHeightSampler(gardenRightHill)
  ];
  const sampleBackdropY = (x: number, z: number): number => {
    let best = samplePlinthY(x, z);
    for (const s of hillSamplers) {
      const hy = s(x, z);
      if (hy > best) best = hy;
    }
    return best;
  };

  // 1. Seafoam clover island plinth (strictly y = 0.000 inside r <= 3.75m) + recessed lotus pond basin
  nodes.push(
    buildIslandPlinthNode({
      name: "music garden seafoam island plinth",
      material: meadowFloorMat("#74BE9A"),
      ...gardenPlinthSpec
    }),
    primitives.cylinder({
      name: "music garden plinth base",
      size: [43.2, 0.42, 26.8],
      position: [0, -0.9, 0],
      material: clayMat("#D8C7B2", false),
      castShadow: false,
      receiveShadow: true
    }),
    // Flat pastel stage acoustic medallion (height 0.012m, flush on stage)
    primitives.cylinder({
      name: "music garden stage medallion",
      size: [3.6, 0.012, 3.6],
      position: [0, 0.004, 0.05],
      material: stoneMat("#F3EDE1", false),
      castShadow: false,
      receiveShadow: true
    })
  );

  // 2. Mint & sage backdrop hills
  nodes.push(
    buildBackdropHillNode({
      name: "music garden left hill",
      material: meadowFloorMat("#82C8A4", false),
      ...gardenLeftHill
    }),
    buildBackdropHillNode({
      name: "music garden center hill",
      material: meadowFloorMat("#68B08C", false),
      ...gardenCenterHill
    }),
    buildBackdropHillNode({
      name: "music garden right hill",
      material: meadowFloorMat("#82C8A4", false),
      ...gardenRightHill
    })
  );

  // 3. Terraced stone amphitheater rim + turned-column wooden pergola with climbing ivy garlands
  nodes.push(
    ribbonAlongSpline({
      name: "music garden lower amphitheater stone tier",
      points: [
        [-5.6, 0, -2.55],
        [-3.2, 0, -3.65],
        [0, 0, -4.15],
        [3.2, 0, -3.65],
        [5.6, 0, -2.55]
      ],
      halfWidthBottom: 0.64,
      halfWidthTop: 0.56,
      height: 0.24,
      baseY: -0.02,
      segments: 52,
      material: stoneMat("#EFE4D2"),
      castShadow: true,
      receiveShadow: true
    }),
    ribbonAlongSpline({
      name: "music garden upper amphitheater stone tier",
      points: [
        [-6.1, 0.22, -3.15],
        [-3.5, 0.22, -4.35],
        [0, 0.22, -4.88],
        [3.5, 0.22, -4.35],
        [6.1, 0.22, -3.15]
      ],
      halfWidthBottom: 0.58,
      halfWidthTop: 0.5,
      height: 0.28,
      baseY: -0.04,
      segments: 52,
      material: stoneMat("#F8F1E3"),
      castShadow: true,
      receiveShadow: true
    }),
    ribbonAlongSpline({
      name: "music garden amphitheater stone coping rim",
      points: [
        [-6.35, 0.46, -3.45],
        [-3.68, 0.46, -4.72],
        [0, 0.46, -5.26],
        [3.68, 0.46, -4.72],
        [6.35, 0.46, -3.45]
      ],
      halfWidthBottom: 0.42,
      halfWidthTop: 0.36,
      height: 0.16,
      baseY: -0.04,
      segments: 52,
      material: ceramicMat("#FFF9EE"),
      castShadow: true,
      receiveShadow: true
    }),
    pergolaTrellis({
      name: "music garden amphitheater pergola",
      position: [0, 0.48, -5.32],
      spanWidth: 5.2,
      depth: 1.12,
      columnHeight: 2.38,
      woodColor: "#EDE0CE",
      foliageColor: "#58AD68",
      blossomColor: "#FFA2BF"
    })
  );

  const ripples = buildPondRipples({
    id: "music-garden-lotus-pond-ripples",
    center: LOTUS_POND_CENTER,
    radius: LOTUS_POND_RADIUS,
    height: 0.014,
    reducedMotion: ctx.reducedMotion,
    mobile: ctx.mobile
  });
  animated.push(...ripples.animated);

  // 4. Animated lotus pond with paired GLSL+WGSL water, cobble rim & 3D lotus blossoms
  const pondCobbleSpec = cachedDioramaSpec("music-garden-pond-cobble", () =>
    ellipsoidSpec(0.13, 0.075, 0.11, 14, 10)
  );
  const pondCobbleInstances: AuraInstanceInput[] = [];
  for (let i = 0; i < 16; i += 1) {
    const a = (i / 16) * Math.PI * 2;
    const rad = LOTUS_POND_RADIUS + 0.07 + (rng() - 0.5) * 0.04;
    pondCobbleInstances.push({
      position: [LOTUS_POND_CENTER[0] + Math.cos(a) * rad, 0.032, LOTUS_POND_CENTER[1] + Math.sin(a) * rad],
      rotation: [0, a, 0],
      scale: [0.92 + rng() * 0.3, 0.72, 0.85 + rng() * 0.25],
      color: i % 2 === 0 ? "#E6DDD0" : "#D6CCBD"
    });
  }

  nodes.push(
    primitives.cylinder({
      name: "music garden lotus pond basin",
      size: [LOTUS_POND_RADIUS * 2.2, 0.05, LOTUS_POND_RADIUS * 2.2],
      position: [LOTUS_POND_CENTER[0], -0.03, LOTUS_POND_CENTER[1]],
      material: stoneMat("#DFD3BE", false),
      castShadow: false,
      receiveShadow: true
    }),
    buildCalmPondNode({
      id: "music-garden-lotus-pond",
      name: "music garden calm lotus pond",
      center: LOTUS_POND_CENTER,
      radius: LOTUS_POND_RADIUS,
      height: 0.014,
      shallowColor: "#7AE8F6",
      deepColor: "#2A90BC",
      reducedMotion: ctx.reducedMotion
    }),
    instances.custom(pondCobbleSpec, {
      name: "music garden lotus pond cobbles",
      material: instanceStoneMat("#FFFFFF"),
      ...splitInstancePlacements(pondCobbleInstances),
      castShadow: false,
      receiveShadow: true
    }),
    buildLilyPadAndLotusNodes(),
    ...ripples.nodes
  );

  // 5. 18 Bevelled Lacquered Piano Keys curved along the amphitheater apron
  const whiteKeySpec = cachedDioramaSpec("music-ivory-key", () =>
    roundedBoxSpec(0.26, 0.09, 0.62, 0.018)
  );
  const blackKeySpec = cachedDioramaSpec("music-ebony-key", () =>
    roundedBoxSpec(0.15, 0.09, 0.38, 0.014)
  );
  const whiteInstances: AuraInstanceInput[] = [];
  const blackInstances: AuraInstanceInput[] = [];
  const sharpPattern: readonly boolean[] = [true, true, false, true, true, true, false, true, true, false, false];
  const naturalCount = 11;

  for (let i = 0; i < naturalCount; i += 1) {
    const u = (i / (naturalCount - 1)) * 2 - 1;
    const angle = u * 0.58;
    const radius = 3.22;
    const x = Math.sin(angle) * radius;
    const z = -Math.cos(angle) * radius + 0.08;
    whiteInstances.push({
      position: [x, 0.055, z],
      rotation: [0, -angle, 0]
    });

    if (sharpPattern[i] && i < naturalCount - 1) {
      const uMid = ((i + 0.5) / (naturalCount - 1)) * 2 - 1;
      const aMid = uMid * 0.58;
      const rSharp = 3.36;
      blackInstances.push({
        position: [Math.sin(aMid) * rSharp, 0.095, -Math.cos(aMid) * rSharp + 0.08],
        rotation: [0, -aMid, 0]
      });
    }
  }

  nodes.push(
    instances.custom(whiteKeySpec, {
      name: "music garden ivory piano keys",
      material: instanceSatinMat("#FFFDF8"),
      ...splitInstancePlacements(whiteInstances),
      castShadow: true,
      receiveShadow: true
    }),
    instances.custom(blackKeySpec, {
      name: "music garden ebony sharp keys",
      material: instanceSatinMat("#3C4252"),
      ...splitInstancePlacements(blackInstances),
      castShadow: true,
      receiveShadow: true
    })
  );

  // 3 pastel musical note accent caps above the terrace keys that ripple gently
  const noteCapColors: readonly AuraColor[] = ["#F59CB8", "#FAD26E", "#8AC4F4"];
  for (let k = 0; k < 3; k += 1) {
    const x = (k - 1) * 0.88;
    const restPos: Vec3 = [x, 0.13, -3.45];
    const id = `music-key-ripple-${k + 1}`;
    nodes.push(
      primitives
        .cylinder({
          name: id,
          size: [0.22, 0.04, 0.22],
          position: [restPos[0], restPos[1], restPos[2]],
          material: lacquerMat(noteCapColors[k]!),
          castShadow: false,
          receiveShadow: true
        })
        .runtime({ id, tags: ["diorama", "piano-accent"], mutable: true })
    );
    animated.push({
      id,
      restPosition: restPos,
      sample: (t) => ({
        position: [
          restPos[0],
          restPos[1] + Math.max(0, Math.sin(t * 2.1 - k * 0.9)) * 0.025,
          restPos[2]
        ]
      })
    });
  }

  // 6. Inlaid ceramic note reliefs crowning the 5 pastel stompStone pads (flush inside the 0.18m stone bezel)
  const inlayTransforms: AuraTransformSpec[] = STOMP_PAD_SPECS.map((pad) => ({
    position: [pad.at[0], 0.162, pad.at[2]],
    rotation: [0, pad.yaw, 0]
  }));
  const inlayColors: AuraColor[] = STOMP_PAD_SPECS.map((pad) => pad.color);
  nodes.push(
    instances.cylinder({
      name: "music garden stomp pad note inlays",
      size: [0.56, 0.016, 0.56],
      material: instanceSatinMat("#FFFFFF"),
      transforms: inlayTransforms,
      colors: inlayColors,
      castShadow: false,
      receiveShadow: true
    })
  );

  // 7. Sculpted brass chime arch with turned pedestals & 5 swaying brushed-brass chimes
  const brassMat = brushedMetalMat("#E8C468", { color: "#FFF5D6", power: 3.0, intensity: 0.25 });
  const chimePedestalSpec = cachedDioramaSpec("music-chime-arch-bases", () => {
    const base = sculptOrganicLathe(
      [
        [0, 0],
        [0.17, 0],
        [0.16, 0.12],
        [0.12, 0.22],
        [0.105, 0.38],
        [0.13, 0.44],
        [0, 0.48]
      ],
      { segments: 22 }
    );
    const crownFinial = sculptOrganicLathe(
      [
        [0, 0],
        [0.11, 0.02],
        [0.075, 0.12],
        [0.095, 0.2],
        [0.03, 0.32],
        [0, 0.36]
      ],
      { segments: 20 }
    );
    return composeGeometry([
      { geometry: base, position: [-2.18, 0.2, -4.48] },
      { geometry: base, position: [2.18, 0.2, -4.48] },
      { geometry: crownFinial, position: [0, 3.24, -4.48] }
    ]);
  });

  nodes.push(
    tubeAlongSpline({
      name: "music garden sculpted brass chime arch",
      points: [
        [-2.18, 0.42, -4.48],
        [-2.04, 1.92, -4.48],
        [-1.12, 2.98, -4.48],
        [0, 3.24, -4.48],
        [1.12, 2.98, -4.48],
        [2.04, 1.92, -4.48],
        [2.18, 0.42, -4.48]
      ],
      radius: 0.078,
      segments: 48,
      radialSegments: 14,
      material: brassMat
    }),
    geometry.custom(chimePedestalSpec, {
      name: "music garden chime arch finials",
      material: brassMat,
      castShadow: true,
      receiveShadow: true
    })
  );

  const chimeGlowMat = bioluminescentMat("#F4D47A", "#FFF4BC", ctx.reducedMotion ? 0 : 0.24);
  const chimeGlowBeadSpec = cachedDioramaSpec("music-chime-glow-bead", () =>
    ellipsoidSpec(0.036, 0.044, 0.036, 14, 10)
  );
  const chimeHeights: readonly number[] = [0.68, 0.84, 0.98, 0.84, 0.68];
  const chimeChildren: AuraNodeBuilder<AuraSceneNode>[] = [];
  for (let i = 0; i < chimeHeights.length; i += 1) {
    const h = chimeHeights[i]!;
    const cx = (i - 2) * 0.34;
    const tubeSpec = cachedDioramaSpec(`music-chime-tube-${i}`, () =>
      composeGeometry([
        { geometry: cylinderSpec(0.032, 0.032, h, 20), position: [0, -h * 0.5 - 0.08, 0] },
        { geometry: ellipsoidSpec(0.042, 0.026, 0.042, 16, 10), position: [0, -0.07, 0] }
      ])
    );
    chimeChildren.push(
      geometry
        .custom(tubeSpec, {
          name: `music-wind-chime-${i + 1}`,
          material: brassMat,
          castShadow: true,
          receiveShadow: false
        })
        .position(cx, 0, 0),
      geometry
        .custom(chimeGlowBeadSpec, {
          name: `music-wind-chime-glow-drop-${i + 1}`,
          material: chimeGlowMat,
          castShadow: false,
          receiveShadow: false
        })
        .position(cx, -h - 0.12, 0)
    );
  }
  const chimePivot: Vec3 = [0, 3.1, -4.48];
  nodes.push(
    dioramaGroup("music-chimes-sway", chimeChildren, { position: chimePivot }).runtime({
      id: "music-chimes-sway",
      tags: ["diorama", "chimes"],
      mutable: true
    })
  );
  animated.push({
    id: "music-chimes-sway",
    restPosition: chimePivot,
    restRotation: [0, 0, 0],
    sample: (t) => ({
      position: chimePivot,
      rotation: [
        Math.cos(t * Math.PI * 0.6) * 0.025,
        0,
        Math.sin(t * Math.PI * 0.8) * 0.055
      ]
    })
  });

  // 8. Single-draw instanced multi-petal garden blossom clusters around the outer terrace
  const gardenBloomSpec = cachedDioramaSpec("music-garden-blossom-cluster", () => {
    const parts: ComposePart[] = [];
    const petal = ellipsoidSpec(0.055, 0.026, 0.038, 12, 8);
    for (let p = 0; p < 5; p += 1) {
      const ang = (p / 5) * Math.PI * 2;
      parts.push({
        geometry: petal,
        position: [Math.cos(ang) * 0.055, 0.08, Math.sin(ang) * 0.055],
        rotation: [0.15, -ang, 0],
        color: srgbHexToLinearRgba("#FFFFFF")
      });
    }
    parts.push({
      geometry: ellipsoidSpec(0.035, 0.025, 0.035, 10, 8),
      position: [0, 0.095, 0],
      color: srgbHexToLinearRgba("#FCE07C")
    });
    return composeGeometry(parts);
  });

  const bloomInstances: AuraInstanceInput[] = [];
  const bloomPalette: readonly AuraColor[] = ["#F7A6C1", "#FAD678", "#C8ACF5", "#96E0B8", "#94CAFA"];
  for (let i = 0; i < 24; i += 1) {
    const a = (i / 24) * Math.PI * 2 + (rng() - 0.5) * 0.1;
    const r = 3.88 + rng() * 2.75;
    const bRotY = rng() * Math.PI * 2;
    const bScale = 0.9 + rng() * 0.35;
    const bx = Math.cos(a) * r;
    const bz = Math.sin(a) * r * 0.86 - 0.6;
    if (Math.abs(bx) < 3.15 && bz > -2.4 && bz < 2.4) continue;
    if (Math.abs(bx) > 3.05 && Math.abs(bz - 0.1) < 1.0) continue;
    if (Math.hypot(bx - LOTUS_POND_CENTER[0], bz - LOTUS_POND_CENTER[1]) < LOTUS_POND_RADIUS + 0.35) continue;
    if (STOMP_PAD_SPECS.some((pad) => Math.hypot(bx - pad.at[0], bz - pad.at[2]) < 0.62)) continue;
    bloomInstances.push({
      position: [bx, 0.04, bz],
      rotation: [0, bRotY, 0],
      scale: bScale,
      color: bloomPalette[i % bloomPalette.length]!
    });
  }
  const bloomWind = gentleBreezeWind(ctx.reducedMotion, 0.2, 0.26, 52);
  nodes.push(
    instances.custom(gardenBloomSpec, {
      name: "music garden pastel blossoms",
      material: instanceClayMat("#FFFFFF"),
      ...splitInstancePlacements(bloomInstances),
      ...(bloomWind ? { wind: bloomWind } : {}),
      castShadow: false,
      receiveShadow: true
    })
  );

  // 9. Aura3D 6.4.1 Pixar-storybook music garden: 1-draw WebGPU+WebGL2 swaying emerald-mint grass,
  //    pastel wildflower beds, full-canopy blossom oaks/birches/shrubs, butterflies & chime fireflies.
  nodes.push(
    buildHorizonCumulusBankNodes({
      id: "music-garden-pixar-horizon-clouds",
      seed: 3117,
      clouds: [
        { position: [-8.6, 5.4, -18.6], scale: [1.45, 0.92, 0.85] },
        { position: [1.2, 5.8, -21.0], scale: [1.75, 0.98, 0.9] },
        { position: [9.4, 5.2, -19.2], scale: [1.5, 0.9, 0.85] }
      ]
    }),
    buildLushStorybookGrassNodes({
      id: "music-garden-living-grass-carpet",
      seed: 3023,
      count: 1750,
      bounds: { min: [-12.0, -10.4], max: [12.0, 4.2] },
      heightAt: sampleBackdropY,
      excludeCircles: [
        { center: [0, 0.05], radius: 2.15 },
        { center: [0, -3.55], radius: 2.65 },
        { center: LOTUS_POND_CENTER, radius: LOTUS_POND_RADIUS + 0.35 },
        { center: [-4.6, 0.1], radius: 1.05 },
        { center: [4.6, 0.1], radius: 1.05 },
        ...STOMP_PAD_SPECS.map((pad) => ({
          center: [pad.at[0], pad.at[2]] as const,
          radius: 0.72
        }))
      ],
      rootColor: "#358460",
      midColor: "#62BA8E",
      tipColor: "#BCEFD0",
      palette: ["#D8F6E6", "#C4ECD6", "#E2F9EC", "#B4E4CC"],
      scaleRange: [0.82, 1.48],
      reducedMotion: ctx.reducedMotion
    }),
    buildStorybookWildflowerBedNodes({
      id: "music-garden-botanical-wildflowers",
      seed: 3029,
      heightAt: sampleBackdropY,
      clusters: [
        { center: [-4.1, 1.75], radius: 1.25, count: 28 },
        { center: [4.1, 1.75], radius: 1.25, count: 28 },
        { center: [-5.1, -3.2], radius: 1.3, count: 26 },
        { center: [5.1, -3.2], radius: 1.3, count: 26 },
        { center: [-2.85, 2.35], radius: 0.95, count: 20 },
        { center: [2.85, 2.35], radius: 0.95, count: 20 },
        { center: [-6.0, -5.8], radius: 1.5, count: 24 },
        { center: [6.0, -5.8], radius: 1.5, count: 24 }
      ],
      palette: ["#FFA4C6", "#FDE078", "#CCAFFA", "#FFFDF8", "#9AD2FA", "#96E4BE"],
      reducedMotion: ctx.reducedMotion
    }),
    ...buildStorybookWorldTreeNodes({
      id: "music-garden-hero-oak-grove",
      species: "oak",
      season: "spring",
      age: 0.62,
      seed: 3037,
      castShadow: true,
      fruitColor: "#FFB2CC",
      reducedMotion: ctx.reducedMotion,
      placements: [
        { position: [-4.35, sampleBackdropY(-4.35, -3.75) - 0.04, -3.75], rotationY: 0.55, scale: 0.36 },
        { position: [4.35, sampleBackdropY(4.35, -3.75) - 0.04, -3.75], rotationY: 2.25, scale: 0.36 },
        { position: [-7.2, sampleBackdropY(-7.2, -8.2) - 0.08, -8.2], rotationY: 1.1, scale: 0.48 },
        { position: [7.2, sampleBackdropY(7.2, -8.2) - 0.08, -8.2], rotationY: 2.6, scale: 0.48 }
      ]
    }),
    ...buildStorybookWorldTreeNodes({
      id: "music-garden-aspen-grove",
      species: "aspen",
      season: "spring",
      age: 0.6,
      seed: 3041,
      castShadow: true,
      fruitColor: "#FFE498",
      reducedMotion: ctx.reducedMotion,
      placements: [
        { position: [0.0, sampleBackdropY(0.0, -9.9) - 0.08, -9.9], rotationY: 1.4, scale: 0.48 },
        { position: [-3.5, sampleBackdropY(-3.5, -9.6) - 0.08, -9.6], rotationY: 0.6, scale: 0.44 },
        { position: [3.5, sampleBackdropY(3.5, -9.6) - 0.08, -9.6], rotationY: 2.1, scale: 0.44 }
      ]
    }),
    ...buildStorybookWorldTreeNodes({
      id: "music-garden-flowering-shrubs",
      species: "bush",
      season: "summer",
      age: 0.56,
      seed: 3049,
      castShadow: true,
      reducedMotion: ctx.reducedMotion,
      placements: [
        { position: [-3.75, sampleBackdropY(-3.75, -2.35) - 0.02, -2.35], rotationY: 0.3, scale: 0.3 },
        { position: [3.75, sampleBackdropY(3.75, -2.35) - 0.02, -2.35], rotationY: 1.7, scale: 0.3 }
      ]
    })
  );

  if (!ctx.reducedMotion) {
    nodes.push(
      world.flock({
        id: "music-garden-butterflies",
        name: "music garden slow pastel butterflies",
        preset: "butterflies",
        count: 12,
        maxSpeed: 1.05,
        wingFlapSpeed: 4.5,
        bounds: { min: [-5.6, 1.35, -5.8], max: [5.6, 3.0, -2.0] }
      }),
      world
        .fireflies({
          id: "music-garden-fireflies",
          name: "music garden warm chime fireflies",
          count: 22,
          area: [42, 9.5, 20],
          color: "#FFE89E",
          baseFrequency: 0.55,
          syncPulse: 0.45,
          pulseSharpness: 1.6,
          position: [0, 0.9, -4.4]
        })
        .scale(0.22),
      effects.lightCone({
        name: "music-garden-pergola-sunbeam",
        color: "#FFF2D0",
        intensity: 0.16,
        position: [-1.4, 3.85, -5.0],
        direction: [0.36, -0.78, 0.51],
        length: 6.2,
        coneAngle: 0.38,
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
 * Music Garden — seafoam clover island, lush 1-draw swaying emerald grass,
 * spring blossom botanical oaks & birches, terraced stone amphitheater rim,
 * pergola with climbing ivy, crystal lotus pond, 18 lacquered piano keys, 5
 * pastel `stompStone` pads, and sculpted brass chime arch.
 */
export const musicGarden: WorldDefinition = {
  id: "music-garden",
  workingTitle: "Lulu Music Garden",
  ground: { color: "#74BE9A", size: 70 },
  musicBed: "gardenBed",
  buildDiorama: musicGardenScene,
  dressing: [
    ...STOMP_PAD_SPECS.map((pad) => ({
      kind: "model" as const,
      key: "stompStone" as const,
      at: pad.at,
      yaw: pad.yaw,
      heightM: 0.18,
      tint: pad.color
    })),
    { kind: "model", key: "tree", at: [-4.25, 0, -3.7], yaw: 0.4, heightM: 2.55, replacedByDiorama: true },
    { kind: "model", key: "tree", at: [4.25, 0, -3.7], yaw: -0.4, heightM: 2.55, replacedByDiorama: true },
    { kind: "model", key: "bush", at: [-3.65, 0, -2.25], yaw: 0.3, heightM: 0.64, replacedByDiorama: true },
    { kind: "model", key: "bush", at: [3.65, 0, -2.25], yaw: -0.3, heightM: 0.64, replacedByDiorama: true },
    { kind: "model", key: "flower", at: [-3.25, 0, 1.55], yaw: 0.2, heightM: 0.44 },
    { kind: "model", key: "flower", at: [3.25, 0, 1.55], yaw: -0.2, heightM: 0.44 }
  ]
};
