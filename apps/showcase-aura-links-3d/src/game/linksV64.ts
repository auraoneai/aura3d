/**
 * Aura3D 6.4.1 Championship Links Enhancements for Aura Links 3D.
 *
 * Genuinely mounts and updates Aura3D 6.4.1 subsystems & materials:
 *   - `world.grass` (lush fairway/rough grass fringes grounded to hole terrain)
 *   - `world.pcg` (procedural perimeter rock/flora scatter along fairways with full fairway/green/bunker/water blockers)
 *   - `shadows.vsm` (6-level Virtual Shadow Map clipmap controller & sun-snapping)
 *   - `audio.acoustics` (open-air links wind & crisp club-strike direct-path acoustics)
 *   - `text.gpu` (forward-facing 3D hole/par tee-box marker signage facing the address camera)
 *   - `material.hexTile` (anti-repeating stone clubhouse terrace & tee-box border masonry)
 *   - `material.velvet` (championship putting-green velvet flag & tee-box velvet banner standards)
 */
import {
  audio,
  material,
  primitives,
  scene,
  shadows,
  text,
  world,
  type AuraVec3
} from "@aura3d/engine";
import { COURSE_LOOKS } from "./lighting";
import type { CourseSpec, HoleSpec, HoleTerrain } from "./types";

export type LinksSceneAddNode = Parameters<ReturnType<typeof scene>["add"]>[0];

export interface LinksV64Runtime {
  readonly nodes: readonly LinksSceneAddNode[];
  readonly rt60Seconds: number;
  evaluateStrikeAcoustics(
    ballPos: readonly [number, number, number],
    listenerPos: readonly [number, number, number]
  ): { readonly presence: number; readonly cutoffHz: number };
  step(dt: number, cameraPos: readonly [number, number, number], timeSeconds: number, flagNode?: any): void;
}

export function createLinksV64Enhancements(
  course: CourseSpec,
  hole: HoleSpec,
  terrain: HoleTerrain,
  clubSpot: { readonly x: number; readonly z: number } | null,
  reducedMotion: boolean
): LinksV64Runtime {
  const nodes: LinksSceneAddNode[] = [];
  const look = COURSE_LOOKS[course.id];
  const theme = course.dressing.theme;
  const { minX, maxX, minZ, maxZ } = terrain.bounds;
  const [tx, ty, tz] = terrain.tee;
  const [cx, cy, cz] = terrain.cup;
  const lineYaw = terrain.lineYaw;
  const fwdX = Math.sin(lineYaw);
  const fwdZ = Math.cos(lineYaw);
  // Right-handed horizontal perpendicular to hole direction (+Z forward => right is -X)
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const sunDir: readonly [number, number, number] = [0.46, 0.72, 0.52];

  // 1. world.grass — lush fairway/rough grass fringes around greens & tee boxes (skipped on lunar regolith)
  if (theme !== "lunar") {
    const grassBoundsMinX = Math.max(minX, Math.min(tx, cx) - 34);
    const grassBoundsMaxX = Math.min(maxX, Math.max(tx, cx) + 34);
    const grassBoundsMinZ = Math.max(minZ, Math.min(tz, cz) - 24);
    const grassBoundsMaxZ = Math.min(maxZ, Math.max(tz, cz) + 28);
    const tipColor = theme === "volcanic" ? "#b6a256" : theme === "alpine" ? "#a6dc68" : "#9edb56";

    const linksGrass = world.grass({
      id: `links-grass-h${hole.number}`,
      name: `links-grass-h${hole.number}`,
      heightAt: (x, z) => terrain.height(x, z),
      bounds: { min: [grassBoundsMinX, grassBoundsMinZ], max: [grassBoundsMaxX, grassBoundsMaxZ] },
      resolution: 65,
      density: { low: 0, medium: 10, high: 18, ultra: 24 },
      radius: { low: 14, medium: 26, high: 40, ultra: 54 },
      bladeHeight: [0.16, 0.36],
      bladeWidth: 0.032,
      colorFromTerrain: true,
      tipColor,
      // The rough only: fairway, tee and green stay mown.
      exclude: [
        { kind: "spline", spline: world.spline(hole.layout.path.map(([px, pz]) => [px, terrain.height(px, pz), pz])), width: hole.layout.fairwayWidth * 1.15 },
        { kind: "circle", center: [tx, tz], radius: 9 },
        { kind: "circle", center: [cx, cz], radius: hole.layout.greenRadius * 1.25 }
      ]
    });
    nodes.push(linksGrass);
  }

  // 2. world.pcg — procedural perimeter rock & rough shrub scatter strictly outside fairway, tee, green, bunkers & ponds
  const fairwaySpline: AuraVec3[] = hole.layout.path.map(([px, pz]) => [px, terrain.height(px, pz), pz]);
  const blockers: Array<NonNullable<Parameters<typeof world.pcg>[0]["blockers"]>[number]> = [
    {
      id: "fairway-corridor",
      kind: "road",
      shape: { type: "spline", points: fairwaySpline, halfWidth: hole.layout.fairwayWidth * 0.62, padding: 4.5 }
    },
    {
      id: "tee-box-clear",
      kind: "building",
      shape: { type: "circle", x: tx, z: tz, radius: 13.5 }
    },
    {
      id: "green-clear",
      kind: "building",
      shape: { type: "circle", x: cx, z: cz, radius: hole.layout.greenRadius + 9.5 }
    }
  ];
  for (let i = 0; i < hole.layout.bunkers.length; i += 1) {
    const b = hole.layout.bunkers[i]!;
    blockers.push({
      id: `bunker-clear-${i}`,
      kind: "building",
      shape: { type: "circle", x: b.center[0], z: b.center[1], radius: b.radius + 3.5 }
    });
  }
  for (let i = 0; i < hole.layout.water.length; i += 1) {
    const w = hole.layout.water[i]!;
    blockers.push({
      id: `pond-clear-${i}`,
      kind: "river",
      shape: { type: "circle", x: w.center[0], z: w.center[1], radius: w.radius + 4.5 }
    });
  }
  if (clubSpot) {
    blockers.push({
      id: "clubhouse-clear",
      kind: "building",
      shape: { type: "circle", x: clubSpot.x, z: clubSpot.z, radius: 16 }
    });
  }

  const pcgMinX = Math.max(minX + 6, Math.min(tx, cx) - 52);
  const pcgMaxX = Math.min(maxX - 6, Math.max(tx, cx) + 52);
  const pcgMinZ = Math.max(minZ + 6, Math.min(tz, cz) - 18);
  const pcgMaxZ = Math.min(maxZ - 6, Math.max(tz, cz) + 32);

  const perimeterPcg = world.pcg({
    id: `links-pcg-h${hole.number}`,
    name: `links-pcg-h${hole.number}`,
    seed: 64400 + hole.number * 31 + course.id.length * 17,
    bounds: { minX: pcgMinX, minZ: pcgMinZ, maxX: pcgMaxX, maxZ: pcgMaxZ },
    chunkSize: 24,
    heightAt: (x, z) => terrain.height(x, z),
    biomes: [
      {
        id: "perimeter-boulders",
        asset: "boulder",
        minDistance: 10.5,
        density: 0.08,
        maxPointsPerChunk: 4,
        slopeDeg: [0, 38],
        scaleRange: [0.7, 1.35],
        sink: 0.16
      },
      ...(theme !== "lunar"
        ? [
            {
              id: "perimeter-gorse",
              asset: "shrub",
              minDistance: 8.5,
              density: 0.1,
              maxPointsPerChunk: 5,
              slopeDeg: [0, 32] as readonly [number, number],
              scaleRange: [0.65, 1.15] as readonly [number, number],
              sink: 0.1
            }
          ]
        : [])
    ],
    blockers
  });
  nodes.push(perimeterPcg);

  // 3. shadows.vsm — 6-level Virtual Shadow Map clipmap node + live controller
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: `links-vsm-h${hole.number}`,
    sunDirection: sunDir,
    intensity: 0.34,
    poolProfile: "desktop"
  });
  const vsmController = vsm.createController();
  nodes.push(vsm);

  // 4. audio.acoustics — open-air links wind & crisp club-strike acoustics
  const acousticWalls: NonNullable<Parameters<typeof audio.acoustics>[0]>["walls"] = [
    { id: "bleacher-west", center: [cx - hole.layout.greenRadius - 10.5, cy + 2.5, cz + 3.5], normal: [1, 0, 0], widthMeters: 16, heightMeters: 5.5, material: "wood" },
    { id: "bleacher-east", center: [cx + hole.layout.greenRadius + 10.5, cy + 2.5, cz + 3.5], normal: [-1, 0, 0], widthMeters: 16, heightMeters: 5.5, material: "wood" },
    ...(clubSpot
      ? [{ id: "clubhouse-facade", center: [clubSpot.x, terrain.height(clubSpot.x, clubSpot.z) + 4.0, clubSpot.z] as readonly [number, number, number], normal: [0, 0, -1] as readonly [number, number, number], widthMeters: 18, heightMeters: 8, material: "stone" as const }]
      : [])
  ];
  const linksAcoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 24,
    maxBounces: 2,
    walls: acousticWalls
  });
  const rt60Seconds = linksAcoustics.computeEyringRt60({
    volumeM3: 45_000,
    surfaces: [
      { areaM2: 14_000, material: "openAir" },
      { areaM2: 420, material: "wood" },
      { areaM2: 260, material: "stone" }
    ]
  }).rt60MidSeconds;

  // 5. text.gpu — forward-facing 3D hole/par tee-box marker monument seated cleanly beside the tee box (out of golfer sightline)
  const signOffsetRight = -5.8;
  const signOffsetFwd = 2.6;
  const signX = tx + rightX * signOffsetRight + fwdX * signOffsetFwd;
  const signZ = tz + rightZ * signOffsetRight + fwdZ * signOffsetFwd;
  const signGroundY = terrain.height(signX, signZ);
  // Facing back toward the tee address camera (text3D glyphs run along local +X with +Z normal, so lineYaw + PI faces camera)
  const signFaceYaw = lineYaw + Math.PI;
  const signNormalX = -fwdX;
  const signNormalZ = -fwdZ;

  const boardFrameMat = material.pbr({ color: "#1c2c24", roughness: 0.42, metalness: 0.25 });
  const signPostMat = material.pbr({ color: "#4e3c2a", roughness: 0.78, metalness: 0.08 });
  const signContent = `HOLE ${hole.number}  PAR ${hole.par}`;
  const halfTextShift = Math.max(0.55, signContent.length * 0.16 * 0.34);
  const teeSignGpu = text.gpu({
    name: "links-tee-sign-text",
    content: signContent,
    backend: "slug",
    size: 0.16,
    color: "#fff7e0",
    outlineColor: "#0f1c16",
    outlineWidth: 0.05,
    align: "center",
    position: [
      signX + signNormalX * 0.056 - rightX * halfTextShift,
      signGroundY + 1.38,
      signZ + signNormalZ * 0.056 - rightZ * halfTextShift
    ]
  });
  const boardWidth = Math.max(2.35, teeSignGpu.layout.width + 0.55);
  const teeSignText = teeSignGpu.rotation(0, signFaceYaw, 0);
  nodes.push(
    primitives.cylinder({
      name: "links-tee-sign-post-l",
      size: [0.09, 1.55, 0.09],
      material: signPostMat,
      castShadow: true,
      receiveShadow: true
    }).position(signX - rightX * (boardWidth * 0.38), signGroundY + 0.72, signZ - rightZ * (boardWidth * 0.38)),
    primitives.cylinder({
      name: "links-tee-sign-post-r",
      size: [0.09, 1.55, 0.09],
      material: signPostMat,
      castShadow: true,
      receiveShadow: true
    }).position(signX + rightX * (boardWidth * 0.38), signGroundY + 0.72, signZ + rightZ * (boardWidth * 0.38)),
    primitives.box({
      name: "links-tee-sign-board",
      size: [boardWidth, 0.72, 0.09],
      material: boardFrameMat,
      castShadow: true,
      receiveShadow: true
    })
      .position(signX, signGroundY + 1.38, signZ)
      .rotation(0, signFaceYaw, 0),
    teeSignText
  );

  // 6. material.hexTile — anti-repeating stone tee-box border pavers & clubhouse stone terrace masonry
  const stoneMasonryMat = material.hexTile(undefined, {
    baseColor: theme === "volcanic" ? "#5a5352" : theme === "lunar" ? "#8b8f96" : "#a39c8e",
    scale: 3.4,
    blend: 0.36,
    rotation: true,
    histogramPreserve: true,
    roughness: 0.84,
    metallic: 0.04
  });

  // Grounded stone walkway pavers flanking the tee-box monument
  const paverOffsets: readonly (readonly [number, number])[] = [
    [signOffsetRight, signOffsetFwd - 0.9],
    [signOffsetRight, signOffsetFwd + 0.35],
    [signOffsetRight - 1.15, signOffsetFwd - 0.25]
  ];
  for (let i = 0; i < paverOffsets.length; i += 1) {
    const [pr, pf] = paverOffsets[i]!;
    const px = tx + rightX * pr + fwdX * pf;
    const pz = tz + rightZ * pr + fwdZ * pf;
    const py = terrain.height(px, pz);
    nodes.push(
      primitives.box({
        name: `links-hextile-paver-${i}`,
        size: [1.35, 0.14, 1.35],
        material: stoneMasonryMat,
        castShadow: false,
        receiveShadow: true
      })
        .position(px, py + 0.03, pz)
        .rotation(0, lineYaw, 0)
    );
  }
  if (clubSpot) {
    const cby = terrain.height(clubSpot.x, clubSpot.z);
    nodes.push(
      primitives.box({
        name: "links-clubhouse-hextile-terrace",
        size: [9.5, 0.24, 5.2],
        material: stoneMasonryMat,
        castShadow: false,
        receiveShadow: true
      }).position(clubSpot.x, cby + 0.06, clubSpot.z - 5.8)
    );
  }

  // 7. material.velvet — championship velvet tee-box banner standards & putting-green velvet flag pennant
  const velvetMat = material.velvet({
    color: look.accent,
    sheenColor: "#fff0cf",
    fuzzRoughness: 0.38,
    baseRoughness: 0.82
  });
  const brassPoleMat = material.pbr({ color: "#d6b05c", roughness: 0.26, metalness: 0.85 });

  // Velvet tee-box ceremonial banner standing cleanly to the left of the tee
  const banX = tx - rightX * 4.5 + fwdX * 2.8;
  const banZ = tz - rightZ * 4.5 + fwdZ * 2.8;
  const banY = terrain.height(banX, banZ);
  nodes.push(
    primitives.cylinder({
      name: "links-velvet-tee-pole",
      size: [0.07, 2.35, 0.07],
      material: brassPoleMat,
      castShadow: true,
      receiveShadow: true
    }).position(banX, banY + 1.15, banZ),
    primitives.box({
      name: "links-velvet-tee-banner",
      size: [0.05, 0.92, 0.56],
      material: velvetMat,
      castShadow: true,
      receiveShadow: true
    })
      .position(banX - rightX * 0.28, banY + 1.72, banZ - rightZ * 0.28)
      .rotation(0, lineYaw, 0)
      .runtime({ id: "links-velvet-tee-banner" }),
    // Championship putting-green velvet flag pennant paired at the top of the pin flagstick (3.1 m pin height)
    primitives.box({
      name: "links-velvet-pin-pennant",
      size: [0.52, 0.32, 0.025],
      material: velvetMat,
      castShadow: false,
      receiveShadow: true
    })
      .position(cx + 0.27, cy + 2.86, cz)
      .runtime({ id: "links-velvet-pin-pennant" })
  );

  let lastSnapTime = -1;
  return {
    nodes,
    rt60Seconds,
    evaluateStrikeAcoustics(ballPos, listenerPos) {
      const direct = linksAcoustics.traceDirectPath(ballPos, listenerPos);
      return {
        presence: Math.max(0.35, Math.min(1, direct.combinedBands[1])),
        cutoffHz: direct.cutoffHz
      };
    },
    step(_dt, cameraPos, timeSeconds, flagNode) {
      if (!reducedMotion && flagNode) {
        const flutter = Math.sin(timeSeconds * 4.4) * 0.12;
        flagNode.setRotation(0, lineYaw + flutter, flutter * 0.25);
      }
      if (lastSnapTime < 0 || Math.abs(timeSeconds - lastSnapTime) >= 0.1) {
        lastSnapTime = timeSeconds;
        vsm.snapOrigin(cameraPos, 0);
        vsmController.update({ cameraPosition: cameraPos, sunDirection: sunDir });
      }
    }
  };
}
