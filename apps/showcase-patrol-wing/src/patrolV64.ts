/**
 * Aura3D 6.4.1 Alpine & Airfield Enhancements for Patrol Wing.
 *
 * Preserves Patrol Wing's crisp sapphire ocean water while genuinely mounting
 * and updating Aura3D 6.4.1 systems & materials:
 *   - `world.snowCover` (snow-capped alpine mountain ridges & peak summits)
 *   - `lod.meshlets` (Nanite-class virtual meshlet DAG LOD cluster for distant alpine ridge peak)
 *   - `shadows.vsm` (6-level Virtual Shadow Map clipmap controller & sun-snapping)
 *   - `audio.acoustics` (airfield hangar & coastal canyon acoustics + retarded-time Doppler)
 *   - `material.wearLayer` (weathered edge-chipped & oil-grimed aircraft wing & fuselage paneling on apron)
 */
import {
  audio,
  geometry,
  lod,
  material,
  primitives,
  scene,
  shadows,
  world,
  type AuraCustomGeometrySpec
} from "@aura3d/engine";
import { worldHeight } from "./gameplay/terrain";

export type PatrolSceneAddNode = Parameters<ReturnType<typeof scene>["add"]>[0];

export interface PatrolV64Options {
  readonly sunDir: readonly [number, number, number];
  readonly hangar: { readonly x: number; readonly z: number; readonly width: number; readonly depth: number; readonly height: number };
  readonly apronY: number;
  readonly apronZ: number;
}

export interface PatrolV64Runtime {
  readonly nodes: readonly PatrolSceneAddNode[];
  readonly rt60Seconds: number;
  readonly meshletClusterCount: number;
  step(
    planePos: readonly [number, number, number],
    planeVel: readonly [number, number, number],
    timeSeconds: number
  ): { readonly visibleMeshlets: number; readonly dopplerRatio: number };
}

/**
 * Finds two separated high alpine ridge summits on the main island via deterministic grid scan.
 */
function findAlpinePeaks(): {
  readonly primary: readonly [number, number, number];
  readonly secondary: readonly [number, number, number];
} {
  let best1: [number, number, number] = [-470, worldHeight(-470, -240), -240];
  for (let x = -780; x <= -200; x += 20) {
    for (let z = -480; z <= -120; z += 20) {
      const y = worldHeight(x, z);
      if (y > best1[1]) best1 = [x, y, z];
    }
  }
  let best2: [number, number, number] = [-310, worldHeight(-310, -400), -400];
  let best2Y = -Infinity;
  for (let x = -780; x <= -200; x += 24) {
    for (let z = -480; z <= -120; z += 24) {
      if (Math.hypot(x - best1[0], z - best1[2]) < 140) continue;
      const y = worldHeight(x, z);
      if (y > best2Y) {
        best2Y = y;
        best2 = [x, y, z];
      }
    }
  }
  return { primary: best1, secondary: best2 };
}

/**
 * Generates a faceted alpine mountain crag spire mesh (384 triangles) suitable for
 * `lod.meshlets` Cluster LOD DAG partitioning and runtime cut selection.
 */
function buildAlpineCragMesh(): AuraCustomGeometrySpec {
  const rings = 12;
  const segs = 16;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const radius = 26;
  const height = 28;

  for (let j = 0; j <= rings; j += 1) {
    const t = j / rings;
    const y = t * height;
    const taper = Math.pow(1 - t, 0.78);
    for (let i = 0; i <= segs; i += 1) {
      const a = (i / segs) * Math.PI * 2;
      const ridgeNoise = 1 + 0.22 * Math.sin(a * 3 + t * 4.2) + 0.12 * Math.cos(a * 5 - t * 3.1);
      const r = Math.max(0.4, radius * taper * ridgeNoise);
      positions.push(Math.cos(a) * r, y, Math.sin(a) * r);
      uvs.push(i / segs, t);
    }
  }
  const stride = segs + 1;
  for (let j = 0; j < rings; j += 1) {
    for (let i = 0; i < segs; i += 1) {
      const a = j * stride + i;
      indices.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
    }
  }
  const raw = geometry.define({ positions, uvs, indices });
  return geometry.define({ positions, uvs, indices, normals: geometry.computeNormals(raw) });
}

export function createPatrolV64Enhancements(options: PatrolV64Options): PatrolV64Runtime {
  const nodes: PatrolSceneAddNode[] = [];
  const { primary, secondary } = findAlpinePeaks();

  // 1. world.snowCover — snow-capped alpine mountain ridge summit with crystal glints
  const snowCover = world.snowCover({
    id: "patrol-alpine-snow-cover",
    name: "patrol-alpine-snow-cover",
    amount: 0.92,
    slopeBias: 0.54,
    sparkle: 0.72,
    trails: false,
    season: "winter",
    span: 48
  }).position(primary[0], primary[1] - 0.35, primary[2]);
  nodes.push(snowCover);

  // Sample snow coverage on the secondary ridge peak to tint its alpine snow-cap ridge spire
  const summitCover = snowCover.handle.evaluateSurfaceCover([0, 1, 0], secondary[1]);
  const alpineRockSnowMat = material.pbr({
    name: "alpine snow-capped ridge crag",
    color: summitCover > 0.5 ? "#dbe7f2" : "#9aa6b4",
    roughness: 0.58,
    metalness: 0.02
  });

  // 2. lod.meshlets — virtual meshlet LOD DAG cluster for the distant alpine ridge crag summit
  const cragGeo = buildAlpineCragMesh();
  const ridgeMeshlets = lod.meshlets({
    name: "patrol-alpine-ridge-meshlets",
    mesh: cragGeo,
    material: alpineRockSnowMat,
    errorThresholdPx: 1.5,
    maxLodLevels: 4,
    position: [secondary[0], secondary[1] - 12, secondary[2]],
    castShadow: false,
    receiveShadow: true
  });
  nodes.push(ridgeMeshlets);

  // 3. shadows.vsm — 6-level Virtual Shadow Map clipmap node + live controller
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "patrol-wing-vsm",
    sunDirection: options.sunDir,
    intensity: 0.34,
    poolProfile: "desktop"
  });
  const vsmController = vsm.createController();
  nodes.push(vsm);

  // 4. audio.acoustics — airfield hangar & mountain canyon acoustics + retarded-time Doppler
  const patrolAcoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 24,
    maxBounces: 2,
    walls: [
      { id: "hangar-north-wall", center: [options.hangar.x, options.apronY + options.hangar.height * 0.5, options.hangar.z], normal: [0, 0, 1], widthMeters: options.hangar.width, heightMeters: options.hangar.height, material: "metal" },
      { id: "alpine-cliff-wall", center: [primary[0], primary[1] * 0.65, primary[2] + 35], normal: [0, 0, 1], widthMeters: 160, heightMeters: 60, material: "stone" }
    ]
  });
  const rt60Seconds = patrolAcoustics.computeEyringRt60({
    volumeM3: 90_000,
    surfaces: [
      { areaM2: 24_000, material: "openAir" },
      { areaM2: 1800, material: "stone" },
      { areaM2: 220, material: "metal" }
    ]
  }).rt60MidSeconds;

  // 5. material.wearLayer — weathered aircraft wing & fuselage maintenance panels on grounded apron trestles
  const wingPanelWearMat = material.wearLayer(
    material.pbr({ color: "#b6c0ca", roughness: 0.36, metalness: 0.72 }),
    {
      kind: "edge-chip",
      amount: 0.54,
      scale: 4.2,
      color: "#525b66"
    }
  );
  const fuselageGrimeWearMat = material.wearLayer(
    material.pbr({ color: "#6c7c8c", roughness: 0.44, metalness: 0.66 }),
    {
      kind: "oil-grime",
      amount: 0.46,
      scale: 3.6,
      color: "#2b2a26"
    }
  );
  const trestleMat = material.pbr({ color: "#4d463c", roughness: 0.82, metalness: 0.18 });

  // Grounded spare weathered aircraft wing & fuselage cowling service station beside the hangar apron
  const bayX = options.hangar.x + options.hangar.width * 0.5 + 1.85;
  const bayZ = options.apronZ + 0.9;
  const bayY = options.apronY;
  nodes.push(
    // Twin maintenance trestles rooted on the apron slab
    primitives.box({
      name: "apron-wing-trestle-l",
      size: [0.14, 0.72, 0.76],
      material: trestleMat,
      castShadow: true,
      receiveShadow: true
    }).position(bayX - 0.95, bayY + 0.36, bayZ),
    primitives.box({
      name: "apron-wing-trestle-r",
      size: [0.14, 0.72, 0.76],
      material: trestleMat,
      castShadow: true,
      receiveShadow: true
    }).position(bayX + 0.95, bayY + 0.36, bayZ),
    // Weathered edge-chipped aircraft wing panel resting squarely on the maintenance trestles
    primitives.box({
      name: "apron-weathered-wing-panel",
      size: [2.65, 0.11, 0.88],
      material: wingPanelWearMat,
      castShadow: true,
      receiveShadow: true
    })
      .position(bayX, bayY + 0.78, bayZ)
      .rotation(0.08, 0.14, 0),
    // Oil-grimed spare aircraft fuselage cowling ring grounded beside the wing rack
    primitives.cylinder({
      name: "apron-weathered-fuselage-cowling",
      size: [0.86, 0.78, 0.86],
      material: fuselageGrimeWearMat,
      castShadow: true,
      receiveShadow: true
    })
      .position(bayX + 2.05, bayY + 0.39, bayZ + 0.25)
      .rotation(0, 0.4, 0)
  );

  const listenerAtHangar: readonly [number, number, number] = [options.hangar.x, options.apronY + 2.0, options.apronZ];
  let lastEvalTime = -1;
  let lastVisibleMeshlets = ridgeMeshlets.dag.rootClusterIds.length;
  let lastDopplerRatio = 1;

  return {
    nodes,
    rt60Seconds,
    meshletClusterCount: ridgeMeshlets.dag.clusters.length,
    step(planePos, planeVel, timeSeconds) {
      if (lastEvalTime < 0 || Math.abs(timeSeconds - lastEvalTime) >= 0.1) {
        lastEvalTime = timeSeconds;
        vsm.snapOrigin(planePos, 0);
        vsmController.update({ cameraPosition: planePos, sunDirection: options.sunDir });
        const cut = ridgeMeshlets.selectCut({
          position: [planePos[0] - secondary[0], planePos[1] - (secondary[1] - 12), planePos[2] - secondary[2]],
          fovYRad: (65 * Math.PI) / 180,
          viewportHeightPx: 720
        });
        lastVisibleMeshlets = cut.visibleClusterIds.length;
        const doppler = patrolAcoustics.evaluateDoppler({
          sourcePosition: planePos,
          listenerPosition: listenerAtHangar,
          sourceVelocity: planeVel,
          nowSeconds: timeSeconds
        });
        lastDopplerRatio = doppler.pitchRatio;
        patrolAcoustics.traceDirectPath(planePos, listenerAtHangar);
      }
      return { visibleMeshlets: lastVisibleMeshlets, dopplerRatio: lastDopplerRatio };
    }
  };
}
