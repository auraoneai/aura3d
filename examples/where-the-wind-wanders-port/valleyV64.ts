/**
 * Aura3D 6.4.1 Valley Enhancements for Where the Wind Wanders (The Bellkeeper's Walk).
 *
 * Genuinely mounts and updates Aura3D 6.4.1 subsystems while preserving the
 * painterly Ghibli highland aesthetic:
 *   - `world.grass` (wind-swept hillside grass grounded to valley terrain)
 *   - `world.flowerMeadow` (wildflower patches along meadow slopes)
 *   - `world.understory` (valley ferns & heather shrubs)
 *   - `world.pcg` (procedural hillside rock/flora placement graph with path & shrine blockers)
 *   - `sky.stylised` (painterly outer cumulus sky dome synchronized with daylight)
 *   - `shadows.vsm` (Virtual Shadow Map clipmap controller & sun-snapping)
 *   - `audio.acoustics` (ray-traced valley courtyard/hillside acoustics for wind & bell)
 *   - `material.subsurface` (sunlit valley foliage clusters & warm translucent lantern cloth)
 *   - `material.velvet` (keeper's sanctuary ceremonial banners & cloak fabric accents)
 */
import {
  audio,
  material,
  primitives,
  scene,
  shadows,
  sky,
  world,
  type AuraApp,
  type AuraVec3
} from "@aura3d/engine";
import { BELL, START } from "./sim";
import { SEA_LEVEL, STREAM_POINTS, pathZ, terrainHeight } from "./terrain";

export type ValleySceneAddNode = Parameters<ReturnType<typeof scene>["add"]>[0];

export interface ValleyV64Options {
  readonly sunDir: readonly [number, number, number];
  readonly lanterns: readonly { readonly x: number; readonly y: number; readonly z: number }[];
  readonly quality?: "low" | "high";
  readonly stylisedSkyPrimary?: boolean;
}

export interface ValleyV64Runtime {
  readonly nodes: readonly ValleySceneAddNode[];
  update(app: AuraApp, eyePos: readonly [number, number, number], timeSeconds: number): void;
}

export interface ValleyAcousticsRuntime {
  sample(pos: { readonly x: number; readonly z: number }): {
    readonly bellOcclusion: number;
    readonly windCutoffScale: number;
    readonly rt60Seconds: number;
  };
}

/**
 * Builds the Aura3D 6.4.1 `audio.acoustics` valley acoustic solver with hillside
 * cliff walls, cottage masonry, and windmill tower panels for realistic direct-path
 * occlusion and open-valley reverberation estimates.
 */
export function createValleyAcoustics(): ValleyAcousticsRuntime {
  const bellY = terrainHeight(BELL.x, BELL.z) + 3.2;
  const bellSource: readonly [number, number, number] = [BELL.x, bellY, BELL.z];
  const acoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 24,
    maxBounces: 2,
    walls: [
      { id: "cottage-gable", center: [-4, terrainHeight(-4, 9.5) + 2.6, 9.5], normal: [0, 0, -1], widthMeters: 7.5, heightMeters: 5.2, material: "brick" },
      { id: "windmill-tower", center: [16, terrainHeight(16, 4.5) + 4.5, 4.5], normal: [-0.7, 0, -0.7], widthMeters: 4.5, heightMeters: 9.0, material: "stone" },
      { id: "north-valley-ridge", center: [0, 6.0, 34], normal: [0, 0, -1], widthMeters: 80, heightMeters: 14, material: "openAir" }
    ]
  });

  const valleyRt60 = acoustics.computeEyringRt60({
    volumeM3: 18_000,
    surfaces: [
      { areaM2: 4200, material: "openAir" },
      { areaM2: 850, material: "stone" },
      { areaM2: 480, material: "wood" }
    ]
  });
  const rt60Seconds = valleyRt60.rt60MidSeconds;

  return {
    sample(pos) {
      const listenerY = Math.max(SEA_LEVEL + 0.5, terrainHeight(pos.x, pos.z)) + 1.65;
      const listener: readonly [number, number, number] = [pos.x, listenerY, pos.z];
      const direct = acoustics.traceDirectPath(bellSource, listener);
      const bellOcclusion = Math.max(0.25, Math.min(1, direct.combinedBands[1]));
      const windCutoffScale = Math.max(0.68, Math.min(1.15, (direct.cutoffHz / 16000) * 0.45 + 0.65));
      return { bellOcclusion, windCutoffScale, rt60Seconds };
    }
  };
}

/** The painted path (`pathZ`) as a strip `halfWidth` metres to each side, so no grass grows on it. */
function valleyPathOutline(halfWidth: number): readonly (readonly [number, number])[] {
  const near: [number, number][] = [], far: [number, number][] = [];
  for (let x = -53; x <= 58; x += 3) { near.push([x, pathZ(x) - halfWidth]); far.unshift([x, pathZ(x) + halfWidth]); }
  return [...near, ...far];
}

/**
 * Creates all Aura3D 6.4.1 scene nodes and per-frame updates for The Bellkeeper's Walk.
 */
export function createValleyV64Enhancements(options: ValleyV64Options): ValleyV64Runtime {
  const nodes: ValleySceneAddNode[] = [];
  const low = options.quality === "low";

  // 1. world.grass — wind-swept hillside grass grounded directly to valley terrainHeight
  const hillsideGrass = world.grass({
    id: "valley-hillside-grass",
    name: "valley-hillside-grass",
    heightAt: terrainHeight,
    bounds: { min: [-52, -12], max: [52, 24] },
    resolution: low ? 33 : 65,
    density: { low: 0, medium: 10, high: 18, ultra: 26 },
    radius: { low: 14, medium: 28, high: 42, ultra: 56 },
    bladeHeight: [0.22, 0.46],
    bladeWidth: 0.036,
    colorFromTerrain: true,
    tipColor: "#b8dc6a",
    exclude: [{ kind: "polygon", points: valleyPathOutline(0.95) }]
  });
  nodes.push(hillsideGrass);

  // 2. world.flowerMeadow — sunlit wildflower patches along meadow slopes
  const pathFlowers = world.flowerMeadow({
    id: "valley-path-flower-meadow",
    name: "valley-path-flower-meadow",
    // FlowerMeadowField needs at least one instance per tile of its 32×32 grid (budget >= 1024); 512 threw a
    // RangeError on the Low tier and aborted the whole valley build.
    budget: 1024,
    species: 5,
    worldExtent: 26,
    originX: -14,
    originZ: 10,
    windStrength: 0.62,
    seed: 64211,
    heightAt: terrainHeight
  });
  nodes.push(pathFlowers);

  // 3. world.understory — valley ferns and low woodland shrubs along the shaded slope
  const understoryCenterX = -10;
  const understoryCenterZ = 14.5;
  const valleyUnderstory = world.understory({
    id: "valley-fern-understory",
    name: "valley-fern-understory",
    ferns: low ? 48 : 84,
    shrubs: low ? 18 : 30,
    hangingIvy: false,
    area: [34, 12],
    position: [understoryCenterX, 0, understoryCenterZ],
    seed: 64212,
    heightAt: (lx, lz) => terrainHeight(lx + understoryCenterX, lz + understoryCenterZ)
  });
  nodes.push(valleyUnderstory);

  // 4. world.pcg — procedural hillside rock & heather placement graph protecting paths, stream & shrines
  const pathSpline: AuraVec3[] = [];
  for (let px = -50; px <= 50; px += 5) {
    const pz = pathZ(px);
    pathSpline.push([px, terrainHeight(px, pz), pz]);
  }
  const streamSpline: AuraVec3[] = STREAM_POINTS.map(([sx, sz]) => [sx, terrainHeight(sx, sz), sz]);

  const hillsidePcg = world.pcg({
    id: "valley-hillside-pcg",
    name: "valley-hillside-pcg",
    seed: 64213,
    bounds: { minX: -50, minZ: -9, maxX: 50, maxZ: 23 },
    chunkSize: 16,
    heightAt: terrainHeight,
    waterLevel: SEA_LEVEL + 0.35,
    shoreMargin: 1.8,
    biomes: [
      {
        id: "hillside-boulders",
        asset: "boulder",
        minDistance: 6.4,
        density: 0.14,
        maxPointsPerChunk: 6,
        elevation: [0.5, 14],
        slopeDeg: [0, 32],
        scaleRange: [0.55, 1.05],
        sink: 0.14
      },
      {
        id: "hillside-heather",
        asset: "shrub",
        minDistance: 5.8,
        density: 0.15,
        maxPointsPerChunk: 7,
        elevation: [0.45, 12],
        slopeDeg: [0, 28],
        scaleRange: [0.55, 0.92],
        sink: 0.08
      }
    ],
    blockers: [
      { id: "valley-path-clear", kind: "road", shape: { type: "spline", points: pathSpline, halfWidth: 3.4, padding: 1.4 } },
      { id: "valley-stream-clear", kind: "river", shape: { type: "spline", points: streamSpline, halfWidth: 3.2, padding: 1.2 } },
      { id: "start-clearing", kind: "building", shape: { type: "circle", x: START.x, z: START.z, radius: 5.5 } },
      { id: "bell-clearing", kind: "building", shape: { type: "circle", x: BELL.x, z: BELL.z, radius: 6.5 } }
    ]
  });
  nodes.push(hillsidePcg);

  // 5. sky.stylised — outer painted cumulus dome synchronized to camera position (keeps R=520 painterly dome untouched by default)
  const stylisedSkyRadius = options.stylisedSkyPrimary ? 500 : 560;
  const stylisedSkyNode = sky.stylised({
    name: "valley-stylised-sky",
    hour: 15.6,
    weather: "fair",
    coverage: 0.36
  })
    .scale(stylisedSkyRadius)
    .runtime({ id: "valley-stylised-sky" });
  nodes.push(stylisedSkyNode);

  // 6. shadows.vsm — 6-level Virtual Shadow Map clipmap node + live controller
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "valley-vsm",
    sunDirection: [options.sunDir[0], options.sunDir[1], options.sunDir[2]],
    intensity: low ? 0.25 : 0.38,
    poolProfile: low ? "mobile" : "desktop"
  });
  const vsmController = vsm.createController();
  nodes.push(vsm);

  // 7. material.subsurface — sunlit broad-leaf valley foliage clusters & translucent lantern cloth shades
  const sunlitFoliageMat = material.subsurface({
    preset: "foliage",
    color: "#5aa644",
    scatterColor: "#cde96e",
    distortion: 0.48,
    power: 2.2,
    thickness: 0.85
  });
  const lanternClothMat = material.subsurface({
    preset: "wax",
    color: "#fff0cf",
    scatterColor: "#ffb854",
    distortion: 0.42,
    power: 2.0,
    thickness: 0.55
  });

  const foliageSpots: readonly (readonly [number, number, number])[] = [
    [START.x - 3.6, START.z + 2.8, 0.72],
    [START.x + 4.4, START.z - 2.6, 0.65],
    [BELL.x - 4.2, BELL.z + 2.4, 0.78],
    [BELL.x + 3.8, BELL.z - 1.9, 0.68],
    [-2.5, pathZ(-2.5) + 2.8, 0.74],
    [9.2, pathZ(9.2) + 2.6, 0.70]
  ];
  for (let i = 0; i < foliageSpots.length; i += 1) {
    const [fx, fz, radius] = foliageSpots[i]!;
    const fy = terrainHeight(fx, fz);
    nodes.push(
      primitives.sphere({
        name: `valley-subsurface-foliage-${i}`,
        size: radius,
        params: { widthSegments: 10, heightSegments: 8 },
        material: sunlitFoliageMat,
        castShadow: !low,
        receiveShadow: true
      })
        .position(fx, fy + radius * 0.42, fz)
        .scale([1.28, 0.72, 1.15])
    );
  }

  for (let i = 0; i < options.lanterns.length; i += 1) {
    const lp = options.lanterns[i]!;
    nodes.push(
      primitives.cylinder({
        name: `valley-lantern-cloth-${i}`,
        size: [0.34, 0.36, 0.34],
        material: lanternClothMat,
        castShadow: false,
        receiveShadow: false
      }).position(lp.x, lp.y, lp.z)
    );
  }

  // 8. material.velvet — Bellkeeper sanctuary ceremonial banners & cloak fabric accents grounded on timber posts
  const bannerVelvetMat = material.velvet({
    color: "#8e2d38",
    sheenColor: "#f2c184",
    fuzzRoughness: 0.44,
    baseRoughness: 0.86
  });
  const bannerPostMat = material.pbr({ color: "#5e4631", roughness: 0.88, metalness: 0.02 });
  const bannerPlacements: readonly (readonly [number, number, number])[] = [
    [START.x - 4.1, START.z - 2.4, 0.28],
    [BELL.x - 2.6, BELL.z + 1.5, -0.35],
    [BELL.x + 2.5, BELL.z + 1.4, 0.42]
  ];
  for (let i = 0; i < bannerPlacements.length; i += 1) {
    const [bx, bz, yaw] = bannerPlacements[i]!;
    const by = terrainHeight(bx, bz);
    nodes.push(
      primitives.cylinder({
        name: `valley-banner-pole-${i}`,
        size: [0.1, 2.35, 0.1],
        material: bannerPostMat,
        castShadow: !low,
        receiveShadow: true
      }).position(bx, by + 1.12, bz),
      primitives.box({
        name: `valley-velvet-banner-${i}`,
        size: [0.06, 1.05, 0.56],
        material: bannerVelvetMat,
        castShadow: !low,
        receiveShadow: true
      })
        .position(bx + Math.cos(yaw) * 0.28, by + 1.62, bz - Math.sin(yaw) * 0.28)
        .rotation(0, yaw, 0)
        .runtime({ id: `valley-velvet-banner-${i}` })
    );
  }

  let lastSnapTime = -1;
  return {
    nodes,
    update(app, eyePos, timeSeconds) {
      app.nodes.get?.("valley-stylised-sky")?.setPosition(eyePos[0], eyePos[1], eyePos[2]);
      // Gentle wind sway on velvet banners
      for (let i = 0; i < bannerPlacements.length; i += 1) {
        const [, , yaw] = bannerPlacements[i]!;
        const sway = Math.sin(timeSeconds * 2.1 + i * 1.4) * 0.08;
        app.nodes.get?.(`valley-velvet-banner-${i}`)?.setRotation(sway * 0.5, yaw + sway, sway * 0.35);
      }
      if (lastSnapTime < 0 || Math.abs(timeSeconds - lastSnapTime) >= 0.1) {
        lastSnapTime = timeSeconds;
        vsm.snapOrigin(eyePos, 0);
        vsmController.update({
          cameraPosition: [eyePos[0], eyePos[1], eyePos[2]],
          sunDirection: [options.sunDir[0], options.sunDir[1], options.sunDir[2]]
        });
      }
    }
  };
}
