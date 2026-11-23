/**
 * Emberbow — High-craft sculpted procedural 3D model library on `@aura3d/engine/sculpt`.
 * Zero three.js imports; builds multi-part, multi-material organic heroes, giant feathered
 * Sun-Eagle with separately articulated wings, Rakshasa warriors, towering Ash-Club Fiend boss,
 * forest wildlife, banyan trees, sandstone canyon spires, shrines, sacred hearths, and thorn gates.
 */
import {
  geometry,
  group,
  material,
  type AuraCustomGeometrySpec,
  type AuraMaterialSpec,
  type AuraNodeBuilder
} from "@aura3d/engine";
import {
  archwayVoussoirSlots,
  assembleMultiMaterialNode,
  bakeMeshCavityAO,
  bevelBoxMesh,
  catmullRomSpline3,
  extrudePolygonMesh,
  icosphereFacetMesh,
  icosphereSmoothMesh,
  latheMesh,
  layeredCanopyMesh,
  loftSectionsMesh,
  memoizeGeometry,
  mergeRawMeshes,
  mergeRawMeshesToRaw,
  paintMeshColors,
  sculptAnatomicalLimbMesh,
  sculptCurvedHairLockMesh,
  sculptDrapedGarmentMesh,
  sculptHairMassMesh,
  sculptStylizedHeadMesh,
  stratifiedCliffMesh,
  taubinSmoothMesh,
  transformMesh,
  tubeSweepMesh,
  type AuraGroupNode,
  type MultiMatSlot,
  type RawMesh,
  type V3,
  type V4
} from "@aura3d/engine/sculpt";

// ---------------------------------------------------------------------------
// Shared physical material palette (6 distinct Aura3D material presets)
// ---------------------------------------------------------------------------

export const MAT_SKIN = material.pbr({ color: "#d69a6c", roughness: 0.62, metallic: 0.0 });
export const MAT_SKIN_DARK = material.pbr({ color: "#5c4a46", roughness: 0.68, metallic: 0.04 });
export const MAT_SAFFRON = material.fabric({ color: "#ef8218", roughness: 0.78, sheen: 0.35 });
export const MAT_SAFFRON_DEEP = material.fabric({ color: "#c95a10", roughness: 0.82, sheen: 0.25 });
export const MAT_HAIR = material.pbr({ color: "#1c1512", roughness: 0.54, metallic: 0.08 });
export const MAT_WOOD_BOW = material.lacquer({ color: "#7c321b", roughness: 0.28, clearcoat: 0.65 });
export const MAT_LEATHER = material.pbr({ color: "#5e361d", roughness: 0.72, metallic: 0.02 });
export const MAT_GOLD = material.brushedMetal({ color: "#e6b84c", roughness: 0.26, metallic: 0.92 });
export const MAT_BRONZE = material.brushedMetal({ color: "#8c6942", roughness: 0.38, metallic: 0.84 });
export const MAT_IRON = material.brushedMetal({ color: "#535862", roughness: 0.42, metallic: 0.86 });
export const MAT_BARK = material.pbr({ color: "#6e4b30", roughness: 0.86, metallic: 0.0 });
export const MAT_BARK_DARK = material.pbr({ color: "#42342c", roughness: 0.9, metallic: 0.0 });
export const MAT_LEAF_VALLEY = material.pbr({ color: "#4e942b", roughness: 0.74, metallic: 0.0 });
export const MAT_LEAF_SHADOW = material.pbr({ color: "#2d5936", roughness: 0.78, metallic: 0.0 });
export const MAT_GRASS_TUFT = material.pbr({ color: "#5ba332", roughness: 0.78, metallic: 0.0 });
export const MAT_MARIGOLD = material.pbr({ color: "#f6b52c", roughness: 0.65, metallic: 0.0, emissive: "#c47412", emissiveIntensity: 0.16 });
export const MAT_HIBISCUS = material.pbr({ color: "#e6432b", roughness: 0.66, metallic: 0.0, emissive: "#9c1e14", emissiveIntensity: 0.14 });
export const MAT_SANDSTONE = material.strata({
  colors: ["#b87454", "#cf8c63", "#8e513e", "#d6a074"],
  bands: 5,
  roughness: 0.84,
  noise: 0.35,
  noiseScale: 0.22
});
export const MAT_CRAG_STONE = material.strata({
  colors: ["#7b4f5a", "#9c625e", "#5b3b49", "#c27d60"],
  bands: 6,
  roughness: 0.82,
  noise: 0.28,
  noiseScale: 0.18
});
export const MAT_MOSS_ROCK = material.pbr({ color: "#6d7463", roughness: 0.86, metallic: 0.0 });
export const MAT_THATCH = material.fabric({ color: "#b68c4d", roughness: 0.92 });
export const MAT_CRIMSON = material.fabric({ color: "#a81f24", roughness: 0.76, sheen: 0.2 });
export const MAT_IVORY = material.ceramic({ color: "#ece0ca", roughness: 0.46 });
export const MAT_EMBER_GLOW = material.glowingEmissive({ color: "#ff9b2e", emissive: "#ff6e14", emissiveIntensity: 2.2 });
export const MAT_GOLD_GLOW = material.glowingEmissive({ color: "#ffe78c", emissive: "#ffcb3b", emissiveIntensity: 2.4 });
export const MAT_SHRINE_GLOW = material.glowingEmissive({ color: "#7ce0ff", emissive: "#35b6ff", emissiveIntensity: 2.0 });
export const MAT_BIO_MUSHROOM = material.glowingEmissive({ color: "#8df0a8", emissive: "#38c970", emissiveIntensity: 1.25 });
export const MAT_EAGLE_FEATHER = material.pbr({ color: "#c98133", roughness: 0.58, metallic: 0.08 });
export const MAT_EAGLE_TIP = material.pbr({ color: "#3a2518", roughness: 0.64, metallic: 0.05 });
export const MAT_EAGLE_DOWN = material.fabric({ color: "#ebd09e", roughness: 0.76 });
export const MAT_PEACOCK_BLUE = material.clearcoatPaint({ color: "#1258a8", roughness: 0.24, clearcoat: 0.85 });
export const MAT_PEACOCK_TAIL = material.clearcoatPaint({ color: "#19805e", roughness: 0.3, clearcoat: 0.75 });
export const MAT_DEER_COAT = material.pbr({ color: "#c98a4b", roughness: 0.74, metallic: 0.0 });
export const MAT_GOLDEN_DEER = material.brushedMetal({ color: "#f5c851", roughness: 0.34, metallic: 0.55, emissive: "#a87012", emissiveIntensity: 0.35 });
export const MAT_BOSS_HIDE = material.pbr({ color: "#3d2d30", roughness: 0.72, metallic: 0.08 });
export const MAT_BOSS_EYE = material.glowingEmissive({ color: "#ff5a22", emissive: "#ff3300", emissiveIntensity: 2.8 });
export const MAT_THORN = material.pbr({ color: "#2f221b", roughness: 0.88, metallic: 0.02 });
export const MAT_WHITE_CHALK = material.pbr({ color: "#fffdf5", roughness: 0.85, metallic: 0.0, emissive: "#f0e8d4", emissiveIntensity: 0.45 });

function paintAO(mesh: RawMesh, hex: string, ao = 0.28): RawMesh {
  return bakeMeshCavityAO(paintMeshColors(mesh, hex), ao);
}

// ---------------------------------------------------------------------------
// 1. Articulated Forest Archer Hero (separable torso, arms, bow, legs)
// ---------------------------------------------------------------------------

export function buildArcherHeroNode(prefix = "hero"): AuraNodeBuilder<AuraGroupNode> {
  // Torso + draped saffron dhoti + quiver + head + topknot + sash (one sculpted multi-material assembly)
  const torsoSpec = memoizeGeometry("emberbow-hero-torso", () => {
    const head = transformMesh(
      paintAO(sculptStylizedHeadMesh(0.145, { jawTaper: 0.78, cheekFullness: 0.14 }), "#d69a6c", 0.2),
      { pos: [0, 1.56, 0.01] }
    );
    const hairCap = paintAO(
      sculptHairMassMesh({
        headCenter: [0, 1.57, 0.0],
        headRadius: 0.152,
        hairlineFront: 0.05,
        hairlineBack: -0.09,
        clumps: [
          { a: [0, 1.66, -0.02], b: [0, 1.76, -0.04], ra: 0.075, rb: 0.055 },
          { a: [0, 1.58, -0.08], b: [0, 1.38, -0.15], ra: 0.085, rb: 0.045 },
          { a: [-0.07, 1.56, -0.06], b: [-0.1, 1.38, -0.14], ra: 0.058, rb: 0.032 },
          { a: [0.07, 1.56, -0.06], b: [0.1, 1.38, -0.14], ra: 0.058, rb: 0.032 }
        ]
      }),
      "#1b1411",
      0.22
    );
    const topknot = transformMesh(
      paintAO(icosphereSmoothMesh(0.068, 2, 0.08, 11), "#1c1512", 0.2),
      { pos: [0, 1.76, -0.02], scale: [1.0, 1.15, 1.0] }
    );
    const backLocks = mergeRawMeshesToRaw([
      sculptCurvedHairLockMesh({ root: [0, 1.54, -0.11], mid: [0, 1.38, -0.16], tip: [0, 1.22, -0.14], width: 0.09 }),
      sculptCurvedHairLockMesh({ root: [-0.07, 1.53, -0.09], mid: [-0.1, 1.37, -0.14], tip: [-0.08, 1.24, -0.13], width: 0.07 }),
      sculptCurvedHairLockMesh({ root: [0.07, 1.53, -0.09], mid: [0.1, 1.37, -0.14], tip: [0.08, 1.24, -0.13], width: 0.07 })
    ]);

    // Athletic bare torso via anatomical loft
    const torso = paintAO(
      sculptAnatomicalLimbMesh(
        [
          { pos: [0, 0.92, 0], rx: 0.15, rz: 0.11 },
          { pos: [0, 1.12, 0.01], rx: 0.175, rz: 0.125 },
          { pos: [0, 1.32, 0.015], rx: 0.215, rz: 0.135 },
          { pos: [0, 1.41, 0.005], rx: 0.12, rz: 0.095 },
          { pos: [0, 1.46, 0.0], rx: 0.068, rz: 0.068 }
        ],
        { ringPoints: 16 }
      ),
      "#d69a6c",
      0.24
    );

    // Draped saffron dhoti + fluttering hip sash
    const dhoti = paintAO(
      sculptDrapedGarmentMesh(
        [
          { y: 0.97, rx: 0.175, rz: 0.135, folds: 7, foldAmp: 0.014 },
          { y: 0.82, rx: 0.215, rz: 0.165, folds: 7, foldAmp: 0.018 },
          { y: 0.62, rx: 0.205, rz: 0.158, folds: 7, foldAmp: 0.018 },
          { y: 0.42, rx: 0.18, rz: 0.14, folds: 7, foldAmp: 0.016 }
        ],
        { ringPoints: 18 }
      ),
      "#f2881d",
      0.25
    );
    const sash = paintAO(
      tubeSweepMesh(
        [
          [-0.17, 1.36, 0.04, 0.036],
          [-0.08, 1.24, 0.12, 0.042],
          [0.08, 1.08, 0.13, 0.044],
          [0.18, 0.94, 0.04, 0.04],
          [0.12, 0.96, -0.13, 0.038],
          [-0.08, 1.18, -0.13, 0.036],
          [-0.17, 1.36, 0.04, 0.036]
        ],
        10
      ),
      "#ff9824",
      0.2
    );

    // Leather quiver diagonally across back + gold bands + 3 arrow fletchings
    const quiverBody = transformMesh(
      paintAO(
        latheMesh(
          [
            [0.01, -0.26],
            [0.052, -0.24],
            [0.062, 0.18],
            [0.07, 0.24],
            [0.056, 0.24],
            [0.05, 0.17]
          ],
          14
        ),
        "#5e361d",
        0.26
      ),
      { pos: [0.02, 1.24, -0.18], rot: [0.12, 0.0, -0.44] }
    );
    const goldBand = transformMesh(
      latheMesh(
        [
          [0.065, -0.02],
          [0.074, 0.0],
          [0.065, 0.02]
        ],
        14
      ),
      { pos: [0.1, 1.4, -0.19], rot: [0.12, 0.0, -0.44] }
    );
    const fletchArrows = mergeRawMeshesToRaw(
      [-0.02, 0, 0.02].map((o) =>
        transformMesh(
          latheMesh(
            [
              [0.008, 0],
              [0.008, 0.14],
              [0.026, 0.19],
              [0.004, 0.23]
            ],
            8
          ),
          { pos: [0.14 + o, 1.49 + o * 0.4, -0.2], rot: [0.12, 0.0, -0.44] }
        )
      )
    );

    const slots: MultiMatSlot[] = [
      { mesh: mergeRawMeshesToRaw([head, torso]), materialIndex: 0 },
      { mesh: mergeRawMeshesToRaw([hairCap, topknot, paintAO(backLocks, "#1b1411", 0.2)]), materialIndex: 1 },
      { mesh: mergeRawMeshesToRaw([dhoti, sash]), materialIndex: 2 },
      { mesh: quiverBody, materialIndex: 3 },
      { mesh: mergeRawMeshesToRaw([goldBand, fletchArrows]), materialIndex: 4 }
    ];
    return slots;
  });

  const limbLegSpec = memoizeGeometry("emberbow-hero-leg", () =>
    mergeRawMeshes([
      paintAO(
        sculptAnatomicalLimbMesh(
          [
            { pos: [0, 0, 0], rx: 0.072, rz: 0.072 },
            { pos: [0, -0.34, 0.01], rx: 0.056, rz: 0.058 },
            { pos: [0, -0.68, -0.01], rx: 0.044, rz: 0.046 },
            { pos: [0, -0.78, 0.05], rx: 0.048, rz: 0.088 }
          ],
          { ringPoints: 12 }
        ),
        "#d69a6c",
        0.24
      )
    ])
  );

  const limbArmSpec = memoizeGeometry("emberbow-hero-arm", () =>
    mergeRawMeshes([
      paintAO(
        sculptAnatomicalLimbMesh(
          [
            { pos: [0, 0, 0], rx: 0.058, rz: 0.058 },
            { pos: [0, -0.26, 0.02], rx: 0.048, rz: 0.048 },
            { pos: [0, -0.52, 0.06], rx: 0.04, rz: 0.042 },
            { pos: [0, -0.6, 0.09], rx: 0.042, rz: 0.05 }
          ],
          { ringPoints: 12 }
        ),
        "#d69a6c",
        0.22
      )
    ])
  );

  // Curved recurved ashwood bow + gold tips + bowstring
  const bowSlots = memoizeGeometry("emberbow-recurve-bow", () => {
    const curvePts = catmullRomSpline3(
      [
        [0, -0.78, -0.18],
        [0, -0.52, 0.06],
        [0, -0.22, 0.14],
        [0, 0, 0.08],
        [0, 0.22, 0.14],
        [0, 0.52, 0.06],
        [0, 0.78, -0.18]
      ],
      4
    );
    const spine: V4[] = curvePts.map((pt, i) => {
      const u = i / Math.max(1, curvePts.length - 1);
      const r = 0.014 + Math.sin(u * Math.PI) * 0.014;
      return [pt[0], pt[1], pt[2], r];
    });
    const bowWood = paintAO(tubeSweepMesh(spine, 10), "#8a361a", 0.2);
    const bowString = tubeSweepMesh(
      [
        [0, -0.76, -0.16, 0.004],
        [0, 0, -0.18, 0.004],
        [0, 0.76, -0.16, 0.004]
      ],
      6
    );
    const goldCaps = mergeRawMeshesToRaw([
      transformMesh(icosphereSmoothMesh(0.022, 1), { pos: [0, 0.78, -0.18] }),
      transformMesh(icosphereSmoothMesh(0.022, 1), { pos: [0, -0.78, -0.18] }),
      transformMesh(latheMesh([[0.026, -0.06], [0.028, 0.06]], 10), { pos: [0, 0, 0.08] })
    ]);
    return [
      { mesh: bowWood, materialIndex: 0 },
      { mesh: bowString, materialIndex: 1 },
      { mesh: goldCaps, materialIndex: 2 }
    ] as MultiMatSlot[];
  });

  const torsoMaterials: readonly AuraMaterialSpec[] = [MAT_SKIN, MAT_HAIR, MAT_SAFFRON, MAT_LEATHER, MAT_GOLD];
  const bowMaterials: readonly AuraMaterialSpec[] = [MAT_WOOD_BOW, MAT_IVORY, MAT_GOLD];

  const bowNode = assembleMultiMaterialNode(`${prefix}-bow`, bowSlots, bowMaterials, {
    id: `${prefix}-bow`,
    position: [0, -0.54, 0.14],
    rotation: [0.15, 0, 0.12],
    castShadow: true
  });

  const leftArm = group(`${prefix}-arm-l`, [
    geometry.custom(limbArmSpec, { name: `${prefix}-arm-l-mesh`, material: MAT_SKIN, castShadow: true }),
    bowNode
  ])
    .position(-0.24, 1.34, 0.02)
    .runtime({ id: `${prefix}-arm-l` });

  const rightArm = group(`${prefix}-arm-r`, [
    geometry.custom(limbArmSpec, { name: `${prefix}-arm-r-mesh`, material: MAT_SKIN, castShadow: true })
  ])
    .position(0.24, 1.34, 0.02)
    .runtime({ id: `${prefix}-arm-r` });

  const leftLeg = group(`${prefix}-leg-l`, [
    geometry.custom(limbLegSpec, { name: `${prefix}-leg-l-mesh`, material: MAT_SKIN, castShadow: true })
  ])
    .position(-0.1, 0.78, 0)
    .runtime({ id: `${prefix}-leg-l` });

  const rightLeg = group(`${prefix}-leg-r`, [
    geometry.custom(limbLegSpec, { name: `${prefix}-leg-r-mesh`, material: MAT_SKIN, castShadow: true })
  ])
    .position(0.1, 0.78, 0)
    .runtime({ id: `${prefix}-leg-r` });

  const torsoGroup = assembleMultiMaterialNode(`${prefix}-torso`, torsoSpec, torsoMaterials, {
    id: `${prefix}-torso`,
    castShadow: true
  });

  return group(prefix, [torsoGroup, leftArm, rightArm, leftLeg, rightLeg]).runtime({ id: prefix, tags: ["player"] });
}

// ---------------------------------------------------------------------------
// 2. Giant Golden Sun-Eagle (Crag & Articulated Flight Mount with Twin Ropes)
// ---------------------------------------------------------------------------

export function buildSunEagleNode(id: string, includeHarness: boolean): AuraNodeBuilder<AuraGroupNode> {
  const bodySlots = memoizeGeometry("emberbow-eagle-body", () => {
    // Sculpted raptor torso via lofted cross-sections along +Z
    const ring = (cx: number, cy: number, cz: number, rx: number, ry: number): V3[] => {
      const pts: V3[] = [];
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2;
        pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, cz]);
      }
      return pts;
    };
    const torso = paintAO(
      taubinSmoothMesh(
        loftSectionsMesh(
          [
            ring(0, 0.1, -1.65, 0.22, 0.16),
            ring(0, 0.05, -0.9, 0.56, 0.44),
            ring(0, 0.0, 0.0, 0.78, 0.64),
            ring(0, 0.12, 0.95, 0.66, 0.56),
            ring(0, 0.46, 1.55, 0.36, 0.36),
            ring(0, 0.62, 1.92, 0.28, 0.28)
          ],
          true
        ),
        2
      ),
      "#c98133",
      0.26
    );
    // Warm cream chest plumage
    const breast = transformMesh(
      paintAO(icosphereSmoothMesh(0.62, 2, 0.08, 3), "#eed2a2", 0.2),
      { pos: [0, -0.18, 0.52], scale: [1.05, 0.82, 1.22] }
    );
    // Hooked golden beak
    const beak = transformMesh(
      tubeSweepMesh(
        [
          [0, 0.62, 2.12, 0.13],
          [0, 0.6, 2.38, 0.085],
          [0, 0.48, 2.54, 0.035],
          [0, 0.36, 2.56, 0.01]
        ],
        10
      ),
      {}
    );
    // Ornate golden neck collar
    const collar = transformMesh(
      latheMesh(
        [
          [0.36, -0.06],
          [0.44, 0.0],
          [0.36, 0.06]
        ],
        18
      ),
      { pos: [0, 0.36, 1.32], rot: [0.55, 0, 0] }
    );
    // Spread sculpted golden-brown tail fan behind the rump
    const tailFeathers = mergeRawMeshesToRaw(
      [-0.58, -0.36, -0.18, 0, 0.18, 0.36, 0.58].map((ang) =>
        transformMesh(
          paintAO(bevelBoxMesh(0.24, 0.04, 1.65 - Math.abs(ang) * 0.35, 0.015), "#8c5124", 0.22),
          {
            pos: [Math.sin(ang) * 0.65, -0.02 - Math.abs(ang) * 0.08, -2.02],
            rot: [-0.08, -ang * 0.58, 0]
          }
        )
      )
    );
    // Feathered bronze-amber legs & golden talons gripping a harness crossbar
    const thighs = mergeRawMeshesToRaw(
      [-0.38, 0.38].map((lx) =>
        transformMesh(
          paintAO(
            latheMesh(
              [
                [0.19, 0.0],
                [0.21, -0.36],
                [0.12, -0.72],
                [0.07, -1.04]
              ],
              10
            ),
            "#a86327",
            0.24
          ),
          { pos: [lx, -0.26, -0.04] }
        )
      )
    );
    const talons = mergeRawMeshesToRaw(
      [-0.38, 0.38].map((lx) =>
        mergeRawMeshesToRaw([
          transformMesh(bevelBoxMesh(0.18, 0.12, 0.24, 0.03), { pos: [lx, -1.28, 0.02] }),
          transformMesh(icosphereSmoothMesh(0.07, 1), { pos: [lx, -1.32, 0.14] })
        ])
      )
    );
    return [
      { mesh: mergeRawMeshesToRaw([torso, thighs]), materialIndex: 0 },
      { mesh: breast, materialIndex: 1 },
      { mesh: mergeRawMeshesToRaw([beak, collar, talons]), materialIndex: 2 },
      { mesh: tailFeathers, materialIndex: 3 }
    ] as MultiMatSlot[];
  });

  // Left & Right gracefully arched, sweeping layered feather wings (side = -1 for left, +1 for right)
  const makeWingSlots = (side: -1 | 1): MultiMatSlot[] =>
    memoizeGeometry(`emberbow-eagle-wing-v2-${side}`, () => {
      const covertParts: RawMesh[] = [];
      const primaryParts: RawMesh[] = [];
      // Graceful arched wing leading edge curving subtly back toward tips
      covertParts.push(
        tubeSweepMesh(
          [
            [0, 0.06, 0.24, 0.21],
            [side * 1.45, 0.26, 0.34, 0.18],
            [side * 3.15, 0.22, 0.12, 0.13],
            [side * 4.75, 0.08, -0.26, 0.08],
            [side * 5.65, -0.02, -0.58, 0.045]
          ],
          10
        )
      );
      // Inner covert plumage camber + 11 tapered swept overlapping feathers!
      for (let i = 0; i < 11; i++) {
        const u = i / 10;
        const x = side * (0.48 + u * 5.05);
        const archY = Math.sin(u * Math.PI * 0.85) * 0.24 - u * 0.08;
        const sweepZ = -0.32 - u * u * 0.85;
        const len = 1.9 - u * 0.55 + (i >= 7 ? 0.35 : 0);
        const width = 0.54 - u * 0.18;
        const feather = transformMesh(bevelBoxMesh(width, 0.055, len, 0.02), {
          pos: [x, archY, sweepZ],
          rot: [0.07, side * (-0.08 - u * 0.38), side * (0.08 - u * 0.14)]
        });
        if (i >= 7) primaryParts.push(feather);
        else covertParts.push(feather);
      }
      return [
        { mesh: paintAO(mergeRawMeshesToRaw(covertParts), "#cf8334", 0.22), materialIndex: 0 },
        { mesh: paintAO(mergeRawMeshesToRaw(primaryParts), "#3c2618", 0.2), materialIndex: 1 }
      ];
    });

  const bodyMats: readonly AuraMaterialSpec[] = [MAT_EAGLE_FEATHER, MAT_EAGLE_DOWN, MAT_GOLD, MAT_EAGLE_TIP];
  const wingMats: readonly AuraMaterialSpec[] = [MAT_EAGLE_FEATHER, MAT_EAGLE_TIP];

  const wingL = assembleMultiMaterialNode(`${id}-wing-l`, makeWingSlots(-1), wingMats, {
    id: `${id}-wing-l`,
    position: [-0.55, 0.18, 0.15],
    castShadow: true
  });
  const wingR = assembleMultiMaterialNode(`${id}-wing-r`, makeWingSlots(1), wingMats, {
    id: `${id}-wing-r`,
    position: [0.55, 0.18, 0.15],
    castShadow: true
  });

  const eagleChildren: Array<AuraNodeBuilder<AuraGroupNode> | ReturnType<typeof geometry.custom>> = [
    assembleMultiMaterialNode(`${id}-body`, bodySlots, bodyMats, { id: `${id}-body`, castShadow: true }),
    wingL,
    wingR
  ];

  if (includeHarness) {
    const ropesSpec = memoizeGeometry("emberbow-eagle-harness-v2", () =>
      mergeRawMeshes([
        // Wooden grip bar held cleanly in the Sun-Eagle's talons
        transformMesh(bevelBoxMesh(1.02, 0.07, 0.07, 0.02), { pos: [0, -1.32, 0.02] }),
        // Symmetric twin taut harness ropes from bar to archer's shoulders
        tubeSweepMesh(
          [
            [-0.42, -1.32, 0.02, 0.022],
            [-0.31, -2.05, 0.0, 0.02],
            [-0.22, -2.85, -0.02, 0.02]
          ],
          8
        ),
        tubeSweepMesh(
          [
            [0.42, -1.32, 0.02, 0.022],
            [0.31, -2.05, 0.0, 0.02],
            [0.22, -2.85, -0.02, 0.02]
          ],
          8
        )
      ])
    );
    eagleChildren.push(geometry.custom(ropesSpec, { name: `${id}-ropes`, material: MAT_LEATHER, castShadow: false }));
  }

  return group(id, eagleChildren).runtime({ id });
}

// ---------------------------------------------------------------------------
// 3. Enemies (Rakshasa Sentry, Footman, Boulder Giant) & Ash-Club Fiend Boss
// ---------------------------------------------------------------------------

export function buildEnemyNode(id: string, kind: "sentry" | "footman" | "giant"): AuraNodeBuilder<AuraGroupNode> {
  const scale = kind === "giant" ? 1.85 : kind === "footman" ? 1.15 : 1.0;
  const specSlots = memoizeGeometry(`emberbow-enemy-${kind}`, () => {
    const head = transformMesh(
      paintAO(sculptStylizedHeadMesh(0.16, { jawTaper: 0.92, browRidge: 0.25 }), "#5a4642", 0.28),
      { pos: [0, 1.56, 0.02] }
    );
    // Curved demon horns
    const horns = mergeRawMeshesToRaw(
      [-1, 1].map((s) =>
        tubeSweepMesh(
          [
            [s * 0.11, 1.66, 0.02, 0.036],
            [s * 0.22, 1.78, 0.05, 0.026],
            [s * 0.26, 1.94, 0.02, 0.01]
          ],
          8
        )
      )
    );
    const torso = paintAO(
      sculptAnatomicalLimbMesh(
        [
          { pos: [0, 0.86, 0], rx: 0.18, rz: 0.14 },
          { pos: [0, 1.15, 0.01], rx: 0.23, rz: 0.16 },
          { pos: [0, 1.38, 0.02], rx: 0.27, rz: 0.18 }
        ],
        { ringPoints: 14 }
      ),
      "#554240",
      0.3
    );
    const wrap = paintAO(
      sculptDrapedGarmentMesh(
        [
          { y: 0.92, rx: 0.21, rz: 0.16, folds: 6, foldAmp: 0.018 },
          { y: 0.62, rx: 0.23, rz: 0.17, folds: 6, foldAmp: 0.02 },
          { y: 0.42, rx: 0.19, rz: 0.15, folds: 6, foldAmp: 0.018 }
        ],
        { ringPoints: 14 }
      ),
      "#a81f24",
      0.26
    );
    const legs = mergeRawMeshesToRaw(
      [-0.12, 0.12].map((lx) =>
        paintAO(
          sculptAnatomicalLimbMesh(
            [
              { pos: [lx, 0.78, 0], rx: 0.085, rz: 0.085 },
              { pos: [lx, 0.38, 0.02], rx: 0.068, rz: 0.068 },
              { pos: [lx, 0.02, 0.04], rx: 0.06, rz: 0.09 }
            ],
            { ringPoints: 12 }
          ),
          "#554240",
          0.26
        )
      )
    );
    const arms = mergeRawMeshesToRaw(
      [-0.3, 0.3].map((ax) =>
        paintAO(
          sculptAnatomicalLimbMesh(
            [
              { pos: [ax, 1.34, 0], rx: 0.072, rz: 0.072 },
              { pos: [ax * 1.12, 1.04, 0.06], rx: 0.06, rz: 0.06 },
              { pos: [ax * 1.08, 0.8, 0.16], rx: 0.052, rz: 0.052 }
            ],
            { ringPoints: 12 }
          ),
          "#554240",
          0.24
        )
      )
    );
    // Weapon: long throwing spear (sentry), iron war-mace (footman), heavy rock boulder (giant)
    const weapon =
      kind === "sentry"
        ? transformMesh(
            latheMesh(
              [
                [0.02, -0.9],
                [0.022, 0.95],
                [0.055, 1.08],
                [0.005, 1.35]
              ],
              10
            ),
            { pos: [0.34, 1.1, 0.2], rot: [0.22, 0, -0.1] }
          )
        : kind === "footman"
          ? transformMesh(
              latheMesh(
                [
                  [0.026, -0.45],
                  [0.03, 0.42],
                  [0.12, 0.56],
                  [0.13, 0.76],
                  [0.03, 0.88]
                ],
                12
              ),
              { pos: [0.34, 0.96, 0.24], rot: [0.45, 0, -0.15] }
            )
          : transformMesh(icosphereFacetMesh(0.36, 1, 0.16, 19), { pos: [0.35, 1.55, 0.22] });

    const eyes = mergeRawMeshesToRaw([
      transformMesh(icosphereSmoothMesh(0.026, 1), { pos: [-0.055, 1.59, 0.145] }),
      transformMesh(icosphereSmoothMesh(0.026, 1), { pos: [0.055, 1.59, 0.145] })
    ]);

    return [
      { mesh: mergeRawMeshesToRaw([head, torso, legs, arms]), materialIndex: 0 },
      { mesh: wrap, materialIndex: 1 },
      { mesh: mergeRawMeshesToRaw([horns, weapon]), materialIndex: 2 },
      { mesh: eyes, materialIndex: 3 }
    ] as MultiMatSlot[];
  });

  const mats: readonly AuraMaterialSpec[] = [MAT_SKIN_DARK, MAT_CRIMSON, kind === "giant" ? MAT_MOSS_ROCK : MAT_IRON, MAT_BOSS_EYE];
  return assembleMultiMaterialNode(id, specSlots, mats, {
    id,
    scale: [scale, scale, scale],
    castShadow: true
  });
}

/** Act 2 Boss: Towering 3.6 m Ash-Club Fiend with separately articulated smashing club arm! */
export function buildBossFiendNode(id = "boss-fiend"): AuraNodeBuilder<AuraGroupNode> {
  const bodySlots = memoizeGeometry("emberbow-boss-body", () => {
    const head = transformMesh(
      paintAO(sculptStylizedHeadMesh(0.34, { jawTaper: 1.0, browRidge: 0.35 }), "#3c2c30", 0.3),
      { pos: [0, 3.05, 0.12] }
    );
    const horns = mergeRawMeshesToRaw(
      [-1, 1].map((s) =>
        tubeSweepMesh(
          [
            [s * 0.24, 3.24, 0.08, 0.085],
            [s * 0.54, 3.52, 0.14, 0.06],
            [s * 0.68, 3.92, 0.02, 0.02]
          ],
          10
        )
      )
    );
    const torso = paintAO(
      sculptAnatomicalLimbMesh(
        [
          { pos: [0, 1.42, 0], rx: 0.54, rz: 0.42 },
          { pos: [0, 2.08, 0.05], rx: 0.78, rz: 0.54 },
          { pos: [0, 2.68, 0.08], rx: 0.92, rz: 0.58 }
        ],
        { ringPoints: 16 }
      ),
      "#3c2c30",
      0.34
    );
    const loincloth = paintAO(
      sculptDrapedGarmentMesh(
        [
          { y: 1.56, rx: 0.58, rz: 0.46, folds: 8, foldAmp: 0.04 },
          { y: 1.05, rx: 0.66, rz: 0.52, folds: 8, foldAmp: 0.05 },
          { y: 0.65, rx: 0.55, rz: 0.46, folds: 8, foldAmp: 0.04 }
        ],
        { ringPoints: 16 }
      ),
      "#9a1c22",
      0.3
    );
    const legs = mergeRawMeshesToRaw(
      [-0.36, 0.36].map((lx) =>
        paintAO(
          sculptAnatomicalLimbMesh(
            [
              { pos: [lx, 1.38, 0], rx: 0.24, rz: 0.24 },
              { pos: [lx * 1.05, 0.72, 0.06], rx: 0.2, rz: 0.2 },
              { pos: [lx * 1.08, 0.02, 0.14], rx: 0.21, rz: 0.29 }
            ],
            { ringPoints: 12 }
          ),
          "#3c2c30",
          0.32
        )
      )
    );
    const leftArm = paintAO(
      sculptAnatomicalLimbMesh(
        [
          { pos: [-0.94, 2.55, 0.04], rx: 0.22, rz: 0.22 },
          { pos: [-1.14, 1.85, 0.16], rx: 0.18, rz: 0.18 },
          { pos: [-1.05, 1.25, 0.32], rx: 0.16, rz: 0.18 }
        ],
        { ringPoints: 12 }
      ),
      "#3c2c30",
      0.3
    );
    const eyes = mergeRawMeshesToRaw([
      transformMesh(icosphereSmoothMesh(0.065, 1), { pos: [-0.12, 3.12, 0.42] }),
      transformMesh(icosphereSmoothMesh(0.065, 1), { pos: [0.12, 3.12, 0.42] })
    ]);
    return [
      { mesh: mergeRawMeshesToRaw([head, torso, legs, leftArm]), materialIndex: 0 },
      { mesh: loincloth, materialIndex: 1 },
      { mesh: horns, materialIndex: 2 },
      { mesh: eyes, materialIndex: 3 }
    ] as MultiMatSlot[];
  });

  // Articulated right arm + colossal ironwood spiked club
  const clubArmSlots = memoizeGeometry("emberbow-boss-club-arm", () => {
    const arm = paintAO(
      sculptAnatomicalLimbMesh(
        [
          { pos: [0, 0, 0], rx: 0.22, rz: 0.22 },
          { pos: [0.14, -0.68, 0.14], rx: 0.18, rz: 0.18 },
          { pos: [0.1, -1.25, 0.34], rx: 0.16, rz: 0.18 }
        ],
        { ringPoints: 12 }
      ),
      "#3c2c30",
      0.3
    );
    const club = transformMesh(
      paintAO(
        latheMesh(
          [
            [0.08, -0.4],
            [0.09, 0.65],
            [0.28, 1.15],
            [0.36, 1.85],
            [0.24, 2.25],
            [0.04, 2.42]
          ],
          14
        ),
        "#483124",
        0.34
      ),
      { pos: [0.12, -1.22, 0.42], rot: [1.35, 0, -0.08] }
    );
    const bands = transformMesh(
      latheMesh(
        [
          [0.35, 1.32],
          [0.39, 1.44],
          [0.35, 1.56]
        ],
        14
      ),
      { pos: [0.12, -1.22, 0.42], rot: [1.35, 0, -0.08] }
    );
    return [
      { mesh: arm, materialIndex: 0 },
      { mesh: club, materialIndex: 1 },
      { mesh: bands, materialIndex: 2 }
    ] as MultiMatSlot[];
  });

  const bodyMats: readonly AuraMaterialSpec[] = [MAT_BOSS_HIDE, MAT_CRIMSON, MAT_IVORY, MAT_BOSS_EYE];
  const clubMats: readonly AuraMaterialSpec[] = [MAT_BOSS_HIDE, MAT_BARK_DARK, MAT_IRON];

  return group(id, [
    assembleMultiMaterialNode(`${id}-body`, bodySlots, bodyMats, { id: `${id}-body`, castShadow: true }),
    assembleMultiMaterialNode(`${id}-club-arm`, clubArmSlots, clubMats, {
      id: `${id}-club-arm`,
      position: [0.94, 2.55, 0.04],
      castShadow: true
    })
  ]).runtime({ id });
}

// ---------------------------------------------------------------------------
// 4. Valley Landmark & Wildlife Sculpted Assemblies
// ---------------------------------------------------------------------------

/** Meditating saffron Elder Sage on a mossy boulder. */
export function buildElderSageNode(id = "elder-sage"): AuraNodeBuilder<AuraGroupNode> {
  const slots = memoizeGeometry("emberbow-elder-sage", () => {
    const boulder = transformMesh(paintAO(icosphereFacetMesh(1.15, 2, 0.14, 7), "#737a68", 0.28), {
      pos: [0, 0.34, 0],
      scale: [1.25, 0.48, 1.12]
    });
    const robe = transformMesh(
      paintAO(
        latheMesh(
          [
            [0.52, 0],
            [0.56, 0.14],
            [0.34, 0.56],
            [0.24, 0.88],
            [0.14, 0.94]
          ],
          16
        ),
        "#e6781c",
        0.24
      ),
      { pos: [0, 0.72, 0] }
    );
    const head = transformMesh(paintAO(sculptStylizedHeadMesh(0.145), "#d19366", 0.2), { pos: [0, 1.82, 0.02] });
    const beardAndBun = mergeRawMeshesToRaw([
      transformMesh(icosphereSmoothMesh(0.085, 2), { pos: [0, 1.98, -0.02] }),
      transformMesh(
        latheMesh(
          [
            [0.01, -0.18],
            [0.09, -0.04],
            [0.1, 0.04],
            [0.04, 0.08]
          ],
          10
        ),
        { pos: [0, 1.72, 0.11] }
      )
    ]);
    return [
      { mesh: boulder, materialIndex: 0 },
      { mesh: robe, materialIndex: 1 },
      { mesh: head, materialIndex: 2 },
      { mesh: paintAO(beardAndBun, "#e8e4da", 0.2), materialIndex: 3 }
    ] as MultiMatSlot[];
  });
  return assembleMultiMaterialNode(id, slots, [MAT_MOSS_ROCK, MAT_SAFFRON_DEEP, MAT_SKIN, MAT_IVORY], {
    id,
    castShadow: true
  });
}

/** Thatched timber forest hut with glowing hearth window. */
export function buildForestHutNode(id = "forest-hut"): AuraNodeBuilder<AuraGroupNode> {
  const slots = memoizeGeometry("emberbow-forest-hut", () => {
    const plinth = transformMesh(
      latheMesh(
        [
          [3.6, 0],
          [3.4, 0.35],
          [3.1, 0.4]
        ],
        12
      ),
      {}
    );
    const walls = transformMesh(
      latheMesh(
        [
          [2.75, 0.35],
          [2.75, 2.55]
        ],
        12
      ),
      {}
    );
    const roof = paintAO(
      latheMesh(
        [
          [3.95, 2.25],
          [3.35, 3.05],
          [2.1, 4.1],
          [0.75, 4.85],
          [0.05, 5.15]
        ],
        16
      ),
      "#b68c4d",
      0.28
    );
    const posts = mergeRawMeshesToRaw(
      [0, 1, 2, 3, 4, 5].map((i) => {
        const a = (i / 6) * Math.PI * 2;
        return transformMesh(
          latheMesh(
            [
              [0.12, 0.35],
              [0.11, 2.55]
            ],
            8
          ),
          { pos: [Math.cos(a) * 3.1, 0, Math.sin(a) * 3.1] }
        );
      })
    );
    const windowGlow = transformMesh(bevelBoxMesh(0.75, 0.72, 0.14, 0.03), { pos: [0, 1.55, 2.75] });
    return [
      { mesh: paintAO(plinth, "#917052", 0.25), materialIndex: 0 },
      { mesh: paintAO(walls, "#c49f74", 0.24), materialIndex: 1 },
      { mesh: roof, materialIndex: 2 },
      { mesh: paintAO(posts, "#5e3f28", 0.24), materialIndex: 3 },
      { mesh: windowGlow, materialIndex: 4 }
    ] as MultiMatSlot[];
  });
  return assembleMultiMaterialNode(id, slots, [MAT_MOSS_ROCK, MAT_IVORY, MAT_THATCH, MAT_BARK, MAT_EMBER_GLOW], {
    id,
    castShadow: true
  });
}

/** Sacred Shrine with carved stone arch, lotus pedestal, oil lamp, and sky-blue light pillar. */
export function buildShrineNode(id: string): AuraNodeBuilder<AuraGroupNode> {
  const slots = memoizeGeometry("emberbow-shrine", () => {
    const base = paintAO(
      latheMesh(
        [
          [1.6, 0],
          [1.45, 0.25],
          [1.05, 0.42],
          [0.72, 0.85],
          [0.95, 1.02],
          [0.45, 1.1]
        ],
        16
      ),
      "#b9825c",
      0.26
    );
    const arch = archwayVoussoirSlots({
      radius: 1.55,
      thickness: 0.36,
      depth: 0.42,
      voussoirs: 9,
      stoneMatA: 0,
      stoneMatB: 0,
      keystoneMat: 0
    });
    const jambs = [-1.72, 1.72].map((jx) => transformMesh(bevelBoxMesh(0.38, 1.9, 0.42, 0.04), { pos: [jx, 0.95, 0] }));
    const stoneParts = mergeRawMeshesToRaw([
      base,
      ...jambs,
      ...arch.map((s) => transformMesh(s.mesh, { pos: [0, 1.85, 0] }))
    ]);
    const lamp = transformMesh(
      latheMesh(
        [
          [0.26, 0],
          [0.34, 0.16],
          [0.14, 0.22]
        ],
        12
      ),
      { pos: [0, 1.08, 0] }
    );
    const crystal = transformMesh(icosphereFacetMesh(0.28, 1, 0.08, 4), { pos: [0, 1.55, 0], scale: [0.8, 1.45, 0.8] });
    return [
      { mesh: stoneParts, materialIndex: 0 },
      { mesh: lamp, materialIndex: 1 },
      { mesh: crystal, materialIndex: 2 }
    ] as MultiMatSlot[];
  });

  // Translucent vertical pillar of sky-blue shrine light
  const beamSpec = memoizeGeometry("emberbow-shrine-beam", () =>
    mergeRawMeshes([
      latheMesh(
        [
          [0.52, 0.6],
          [0.38, 14.0],
          [0.65, 24.0]
        ],
        14
      )
    ])
  );
  const beamMat = material.lightBeam({ color: "#68d8ff", intensity: 1.35, falloff: 1.6, edgeSoftness: 0.65 });

  return group(id, [
    assembleMultiMaterialNode(`${id}-stone`, slots, [MAT_SANDSTONE, MAT_GOLD, MAT_SHRINE_GLOW], { castShadow: true }),
    geometry.custom(beamSpec, { name: `${id}-beam`, material: beamMat, castShadow: false }).runtime({ id: `${id}-beam` })
  ]).runtime({ id });
}

/** Sacred Hearth Altar (`AltarFire`) with carved stone brazier & toggleable flame cluster. */
export function buildHearthAltarNode(id: string): AuraNodeBuilder<AuraGroupNode> {
  const altarSlots = memoizeGeometry("emberbow-hearth-altar", () => {
    const bowl = paintAO(
      latheMesh(
        [
          [1.75, 0],
          [1.65, 0.3],
          [1.15, 0.46],
          [0.82, 0.78],
          [1.24, 1.12],
          [1.1, 1.18],
          [0.82, 0.92]
        ],
        16
      ),
      "#a86d4c",
      0.3
    );
    const logs = mergeRawMeshesToRaw(
      [0, 1, 2].map((i) =>
        transformMesh(
          latheMesh(
            [
              [0.09, -0.55],
              [0.08, 0.55]
            ],
            8
          ),
          { pos: [0, 1.08, 0], rot: [1.3, (i * Math.PI) / 3, 0.25] }
        )
      )
    );
    return [
      { mesh: bowl, materialIndex: 0 },
      { mesh: logs, materialIndex: 1 }
    ] as MultiMatSlot[];
  });

  const flameSpec = memoizeGeometry("emberbow-hearth-flame", () =>
    mergeRawMeshes([
      transformMesh(
        latheMesh(
          [
            [0.02, 0],
            [0.52, 0.35],
            [0.44, 0.95],
            [0.18, 1.65],
            [0.01, 2.25]
          ],
          12
        ),
        { pos: [0, 1.05, 0] }
      ),
      transformMesh(
        latheMesh(
          [
            [0.02, 0],
            [0.28, 0.28],
            [0.12, 1.05],
            [0.01, 1.45]
          ],
          10
        ),
        { pos: [-0.28, 1.05, 0.18], rot: [0.12, 0, 0.16] }
      ),
      transformMesh(
        latheMesh(
          [
            [0.02, 0],
            [0.26, 0.24],
            [0.1, 0.95],
            [0.01, 1.35]
          ],
          10
        ),
        { pos: [0.26, 1.05, -0.16], rot: [-0.1, 0, -0.18] }
      )
    ])
  );

  return group(id, [
    assembleMultiMaterialNode(`${id}-base`, altarSlots, [MAT_SANDSTONE, MAT_BARK_DARK], { castShadow: true }),
    geometry
      .custom(flameSpec, { name: `${id}-flame`, material: MAT_EMBER_GLOW, castShadow: false })
      .scale([0.01, 0.01, 0.01])
      .runtime({ id: `${id}-flame` })
  ]).runtime({ id });
}

/** Northern Thorn Gate — sandstone archway choked with twisted bramble thorns. */
export function buildThornGateNode(id = "thorn-gate"): AuraNodeBuilder<AuraGroupNode> {
  const archSpec = memoizeGeometry("emberbow-thorn-arch", () => {
    const slots = archwayVoussoirSlots({
      radius: 4.2,
      thickness: 1.05,
      depth: 1.5,
      voussoirs: 13,
      stoneMatA: 0,
      stoneMatB: 0,
      keystoneMat: 0
    });
    const jambs = [-4.65, 4.65].map((jx) => transformMesh(bevelBoxMesh(1.15, 4.8, 1.5, 0.1), { pos: [jx, 2.4, 0] }));
    return mergeRawMeshes([
      ...jambs.map((j) => paintAO(j, "#b87a56", 0.28)),
      ...slots.map((s) => paintAO(transformMesh(s.mesh, { pos: [0, 4.75, 0] }), "#b87a56", 0.28))
    ]);
  });

  const thornsSpec = memoizeGeometry("emberbow-thorn-wall", () => {
    const vines: RawMesh[] = [];
    for (let i = 0; i < 9; i++) {
      const yBase = 0.6 + i * 0.85;
      const sway = Math.sin(i * 1.4) * 0.7;
      vines.push(
        tubeSweepMesh(
          [
            [-4.2, yBase, -0.25, 0.18],
            [-1.8, yBase + sway * 0.7, 0.3, 0.22],
            [1.6, yBase - sway * 0.6, -0.22, 0.2],
            [4.2, yBase + 0.3, 0.2, 0.16]
          ],
          8
        )
      );
    }
    return mergeRawMeshes(vines);
  });

  const portalGlowSpec = memoizeGeometry("emberbow-portal-veil", () =>
    mergeRawMeshes([bevelBoxMesh(7.6, 8.2, 0.25, 0.05)])
  );

  return group(id, [
    geometry.custom(archSpec, { name: `${id}-arch`, material: MAT_SANDSTONE, castShadow: true }),
    geometry
      .custom(thornsSpec, { name: `${id}-thorns`, material: MAT_THORN, castShadow: true })
      .runtime({ id: `${id}-thorns` }),
    geometry
      .custom(portalGlowSpec, { name: `${id}-portal`, material: MAT_SHRINE_GLOW, castShadow: false })
      .position(0, 4.1, 0)
      .scale([0.01, 0.01, 0.01])
      .runtime({ id: `${id}-portal` })
  ]).runtime({ id });
}

/** Sculpted ancient Banyan / Canopy tree with gnarled trunk and lush layered foliage crown. */
export function buildBanyanTreeSpec(variant: "valley" | "shadow"): MultiMatSlot[] {
  return memoizeGeometry(`emberbow-banyan-v2-${variant}`, () => {
    const h = variant === "shadow" ? 13.5 : 8.5;
    const rBase = variant === "shadow" ? 1.38 : 0.72;
    const barkHex = variant === "shadow" ? "#45372f" : "#785336";
    const trunk = paintAO(
      tubeSweepMesh(
        [
          [0, -0.45, 0, rBase * 1.15],
          [0.1, h * 0.26, -0.06, rBase * 0.74],
          [-0.08, h * 0.62, 0.1, rBase * 0.54],
          [0.04, h * 0.92, -0.04, rBase * 0.36]
        ],
        12
      ),
      barkHex,
      0.24
    );
    const roots = paintAO(
      mergeRawMeshesToRaw(
        [0, 1, 2, 3, 4].map((i) => {
          const a = (i / 5) * Math.PI * 2 + 0.25;
          return tubeSweepMesh(
            [
              [Math.cos(a) * rBase * 0.45, h * 0.15, Math.sin(a) * rBase * 0.45, rBase * 0.28],
              [Math.cos(a) * rBase * 1.15, 0.32, Math.sin(a) * rBase * 1.15, rBase * 0.2],
              [Math.cos(a) * rBase * 1.85, -0.38, Math.sin(a) * rBase * 1.85, rBase * 0.11]
            ],
            8
          );
        })
      ),
      barkHex,
      0.26
    );
    const canopy = transformMesh(
      paintAO(
        layeredCanopyMesh({
          radius: variant === "shadow" ? 6.8 : 4.5,
          height: variant === "shadow" ? 5.2 : 3.7,
          seed: variant === "shadow" ? 41 : 17
        }),
        variant === "shadow" ? "#33693c" : "#5ca832",
        0.2
      ),
      { pos: [0, h * 0.88, 0] }
    );
    return [
      { mesh: mergeRawMeshesToRaw([trunk, roots]), materialIndex: 0 },
      { mesh: canopy, materialIndex: 1 }
    ] as MultiMatSlot[];
  });
}

/** Sculpted spotted / golden deer. */
export function buildDeerNode(id: string, golden: boolean): AuraNodeBuilder<AuraGroupNode> {
  const slots = memoizeGeometry(`emberbow-deer-${golden ? "gold" : "spot"}`, () => {
    const body = transformMesh(
      paintAO(
        sculptAnatomicalLimbMesh(
          [
            { pos: [0, 0.92, -0.45], rx: 0.2, rz: 0.22 },
            { pos: [0, 0.96, 0.0], rx: 0.23, rz: 0.25 },
            { pos: [0, 1.0, 0.44], rx: 0.2, rz: 0.22 }
          ],
          { ringPoints: 12 }
        ),
        golden ? "#f5c851" : "#c98a4b",
        0.2
      ),
      {}
    );
    const neckHead = mergeRawMeshesToRaw([
      tubeSweepMesh(
        [
          [0, 1.04, 0.38, 0.12],
          [0, 1.42, 0.56, 0.095],
          [0, 1.56, 0.72, 0.085],
          [0, 1.52, 0.88, 0.048]
        ],
        10
      ),
      ...[-0.12, 0.12].flatMap((lx) =>
        [-0.36, 0.36].map((lz) =>
          tubeSweepMesh(
            [
              [lx, 0.88, lz, 0.055],
              [lx, 0.45, lz, 0.036],
              [lx, 0.02, lz, 0.028]
            ],
            7
          )
        )
      )
    ]);
    const antlers = mergeRawMeshesToRaw(
      [-1, 1].map((s) =>
        tubeSweepMesh(
          [
            [s * 0.06, 1.62, 0.62, 0.018],
            [s * 0.16, 1.84, 0.56, 0.014],
            [s * 0.24, 1.98, 0.64, 0.008]
          ],
          6
        )
      )
    );
    return [
      { mesh: mergeRawMeshesToRaw([body, paintAO(neckHead, golden ? "#f5c851" : "#c98a4b", 0.2)]), materialIndex: 0 },
      { mesh: antlers, materialIndex: 1 }
    ] as MultiMatSlot[];
  });
  return assembleMultiMaterialNode(id, slots, [golden ? MAT_GOLDEN_DEER : MAT_DEER_COAT, MAT_IVORY], {
    id,
    castShadow: true
  });
}

/** Sculpted jewel-blue Peacock with fanned tail plumage. */
export function buildPeacockNode(id: string): AuraNodeBuilder<AuraGroupNode> {
  const slots = memoizeGeometry("emberbow-peacock", () => {
    const body = mergeRawMeshesToRaw([
      transformMesh(icosphereSmoothMesh(0.24, 2), { pos: [0, 0.52, 0], scale: [0.85, 0.9, 1.45] }),
      tubeSweepMesh(
        [
          [0, 0.62, 0.22, 0.085],
          [0, 0.92, 0.28, 0.055],
          [0, 1.06, 0.32, 0.068]
        ],
        10
      )
    ]);
    const tail = transformMesh(
      extrudePolygonMesh(
        [
          [0, 0],
          [-0.85, 0.95],
          [-0.45, 1.38],
          [0, 1.52],
          [0.45, 1.38],
          [0.85, 0.95]
        ],
        0.05,
        0.02
      ),
      { pos: [0, 0.56, -0.25], rot: [-0.92, 0, 0] }
    );
    return [
      { mesh: body, materialIndex: 0 },
      { mesh: tail, materialIndex: 1 }
    ] as MultiMatSlot[];
  });
  return assembleMultiMaterialNode(id, slots, [MAT_PEACOCK_BLUE, MAT_PEACOCK_TAIL], {
    id,
    castShadow: true
  });
}

/** Crimson war banner + skull/torch stake for enemy camps & shadow wood. */
export function buildBannerTorchNode(id: string, withFlame: boolean): AuraNodeBuilder<AuraGroupNode> {
  const slots = memoizeGeometry(`emberbow-banner-${withFlame ? "torch" : "flag"}`, () => {
    const pole = latheMesh(
      [
        [0.075, 0],
        [0.06, 3.6],
        [0.09, 3.85],
        [0.01, 4.15]
      ],
      8
    );
    const flag = transformMesh(bevelBoxMesh(0.85, 1.65, 0.04, 0.01), { pos: [0.46, 2.75, 0], rot: [0, 0.08, -0.05] });
    const flame = withFlame
      ? transformMesh(
          latheMesh(
            [
              [0.02, 0],
              [0.2, 0.22],
              [0.08, 0.56],
              [0.01, 0.78]
            ],
            8
          ),
          { pos: [0, 3.85, 0] }
        )
      : transformMesh(icosphereSmoothMesh(0.18, 1), { pos: [0, 3.55, 0.08] });
    return [
      { mesh: pole, materialIndex: 0 },
      { mesh: flag, materialIndex: 1 },
      { mesh: flame, materialIndex: 2 }
    ] as MultiMatSlot[];
  });
  return assembleMultiMaterialNode(id, slots, [MAT_BARK_DARK, MAT_CRIMSON, withFlame ? MAT_EMBER_GLOW : MAT_IVORY], {
    id,
    castShadow: false
  });
}

/** Stratified sandstone cliff / canyon spire mesh spec. */
export function buildCliffSpireSpec(seed: number, radius = 6.5, height = 22): AuraCustomGeometrySpec {
  return memoizeGeometry(`emberbow-cliff-${seed}-${radius}-${height}`, () =>
    mergeRawMeshes([
      paintAO(
        stratifiedCliffMesh({
          radiusX: radius,
          radiusZ: radius,
          height,
          terraces: 5,
          seed
        }),
        "#cf8a62",
        0.26
      )
    ])
  );
}

/** Distant hilltop sandstone palace / citadel silhouette for the valley horizon. */
export function buildDistantCitadelSpec(): AuraCustomGeometrySpec {
  return memoizeGeometry("emberbow-citadel", () => {
    const parts: RawMesh[] = [];
    parts.push(
      paintAO(
        latheMesh(
          [
            [24, 0],
            [18, 11],
            [14, 15]
          ],
          12
        ),
        "#b69285",
        0.2
      )
    );
    // Stepped shikhara temple towers & walls
    const towers: readonly [number, number, number, number][] = [
      [0, 14, 0, 11],
      [-7.5, 13.5, 2.5, 7.2],
      [7.5, 13.5, -2.0, 7.6],
      [-3.5, 13.8, -5.5, 6.2],
      [4.2, 13.8, 5.0, 5.8]
    ];
    for (const [tx, ty, tz, th] of towers) {
      parts.push(
        transformMesh(
          paintAO(
            latheMesh(
              [
                [th * 0.32, 0],
                [th * 0.28, th * 0.55],
                [th * 0.18, th * 0.82],
                [th * 0.03, th]
              ],
              10
            ),
            "#f0c994",
            0.18
          ),
          { pos: [tx, ty, tz] }
        )
      );
    }
    return mergeRawMeshes(parts);
  });
}

/** Geometric chalk lotus courtyard pattern (kolam) placed flush on the hero's valley yard. */
export function buildKolamInlaySpec(): AuraCustomGeometrySpec {
  return memoizeGeometry("emberbow-kolam-v2", () => {
    const parts: RawMesh[] = [];
    const ring = (r: number, segs = 36): RawMesh => {
      const pts: V4[] = [];
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        pts.push([Math.cos(a) * r, 0.015, Math.sin(a) * r, 0.028]);
      }
      return transformMesh(tubeSweepMesh(pts, 6), { scale: [1, 0.24, 1] });
    };
    parts.push(ring(0.95, 28), ring(2.15, 36));
    // 8 looping lotus petals flush with ground
    for (let k = 0; k < 8; k++) {
      const baseA = (k / 8) * Math.PI * 2;
      const pts: V4[] = [];
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        const a = baseA + (t - 0.5) * 0.82;
        const r = 0.95 + Math.sin(t * Math.PI) * 2.45;
        pts.push([Math.cos(a) * r, 0.016, Math.sin(a) * r, 0.032]);
      }
      parts.push(transformMesh(tubeSweepMesh(pts, 6), { scale: [1, 0.24, 1] }));
      // Traditional kolam chalk dots nestled inside petals and around the outer ring
      const innerA = baseA;
      parts.push(
        transformMesh(icosphereSmoothMesh(0.085, 1), {
          pos: [Math.cos(innerA) * 2.1, 0.014, Math.sin(innerA) * 2.1],
          scale: [1, 0.16, 1]
        }),
        transformMesh(icosphereSmoothMesh(0.075, 1), {
          pos: [Math.cos(innerA + Math.PI / 8) * 3.55, 0.014, Math.sin(innerA + Math.PI / 8) * 3.55],
          scale: [1, 0.16, 1]
        })
      );
    }
    return mergeRawMeshes(parts);
  });
}

/** Projectile mesh spec (player arrow, enemy spear, giant boulder). */
export function buildArrowProjectileSpec(): AuraCustomGeometrySpec {
  return memoizeGeometry("emberbow-arrow-proj", () =>
    mergeRawMeshes([
      transformMesh(
        latheMesh(
          [
            [0.032, -0.58],
            [0.014, -0.45],
            [0.014, 0.36],
            [0.044, 0.42],
            [0.005, 0.62]
          ],
          8
        ),
        { rot: [Math.PI / 2, 0, 0] }
      )
    ])
  );
}

/** Analytical terrain grid mesh builder matching `terrainHeight(act, x, z)` with vertex colors! */
export function buildTerrainMeshSpec(
  cacheKey: string,
  width: number,
  depth: number,
  segX: number,
  segZ: number,
  originX: number,
  originZ: number,
  heightAt: (x: number, z: number) => number,
  colorAt: (x: number, y: number, z: number) => readonly [number, number, number]
): AuraCustomGeometrySpec {
  return memoizeGeometry(cacheKey, () => {
    const cols = segX + 1;
    const rows = segZ + 1;
    const count = cols * rows;
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const uvs = new Float32Array(count * 2);
    const colors = new Float32Array(count * 4);
    const indices = new Uint32Array(segX * segZ * 6);

    const stepX = width / segX;
    const stepZ = depth / segZ;

    for (let iz = 0; iz <= segZ; iz++) {
      const vz = iz / segZ;
      const wz = originZ + (vz - 0.5) * depth;
      for (let ix = 0; ix <= segX; ix++) {
        const ux = ix / segX;
        const wx = originX + (ux - 0.5) * width;
        const wy = heightAt(wx, wz);
        const i = iz * cols + ix;
        positions[i * 3] = wx;
        positions[i * 3 + 1] = wy;
        positions[i * 3 + 2] = wz;
        uvs[i * 2] = ux * 22;
        uvs[i * 2 + 1] = vz * 22;

        // Analytic normal via small central difference
        const hL = heightAt(wx - stepX * 0.5, wz);
        const hR = heightAt(wx + stepX * 0.5, wz);
        const hD = heightAt(wx, wz - stepZ * 0.5);
        const hU = heightAt(wx, wz + stepZ * 0.5);
        const nx = hL - hR;
        const ny = stepX;
        const nz = hD - hU;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        normals[i * 3] = nx / nLen;
        normals[i * 3 + 1] = ny / nLen;
        normals[i * 3 + 2] = nz / nLen;

        const [r, g, b] = colorAt(wx, wy, wz);
        colors[i * 4] = r;
        colors[i * 4 + 1] = g;
        colors[i * 4 + 2] = b;
        colors[i * 4 + 3] = 1;
      }
    }

    let p = 0;
    for (let iz = 0; iz < segZ; iz++) {
      for (let ix = 0; ix < segX; ix++) {
        const a = iz * cols + ix;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        // CCW when viewed from +Y
        indices[p++] = a;
        indices[p++] = c;
        indices[p++] = b;
        indices[p++] = b;
        indices[p++] = c;
        indices[p++] = d;
      }
    }

    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 1; i < positions.length; i += 3) {
      const y = positions[i]!;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }

    return {
      kind: "aura-custom-geometry",
      positions,
      normals,
      uvs,
      colors,
      indices,
      bounds: {
        min: [originX - width * 0.5, minY, originZ - depth * 0.5],
        max: [originX + width * 0.5, maxY, originZ + depth * 0.5]
      }
    };
  });
}
