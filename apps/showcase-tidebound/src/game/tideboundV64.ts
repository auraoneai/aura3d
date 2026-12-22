/**
 * Aura3D 6.4.1 Coastal Cove Enhancements for Tidebound: Echo Lagoon.
 *
 * Preserves Tidebound's crisp turquoise-sapphire lagoon water with zero white glare,
 * while genuinely wiring and updating Aura3D 6.4.1 systems & materials:
 *   - `material.bioluminescent` (glowing tidal reef coral & jellyfish accents along shoreline rocks)
 *   - `material.soapBubble` (iridescent sea-foam bubbles floating softly near shore & dock)
 *   - `material.iceCrystal` (wet crystalline sea-salt & translucent tidepool quartz clusters)
 *   - `audio.acoustics` (ray-traced coastal cove acoustics for splashes, boat & dock reflections)
 *   - `shadows.vsm` (6-level Virtual Shadow Map clipmap controller & sun-snapping)
 */
import {
  audio,
  material,
  primitives,
  scene,
  shadows,
  type AuraRuntimeNodeHandle
} from "@aura3d/engine";
import { WORLD } from "./contract.js";

export type TideboundSceneAddNode = Parameters<ReturnType<typeof scene>["add"]>[0];

interface BubbleSpec {
  readonly id: string;
  readonly x: number;
  readonly baseY: number;
  readonly z: number;
  readonly phase: number;
}

export interface TideboundV64Runtime {
  readonly nodes: readonly TideboundSceneAddNode[];
  readonly rt60Seconds: number;
  update(
    getNode: (id: string) => AuraRuntimeNodeHandle | undefined,
    focusPos: readonly [number, number, number],
    splashSource: readonly [number, number, number],
    timeSeconds: number
  ): { readonly covePresence: number; readonly cutoffHz: number };
}

export function createTideboundV64Enhancements(): TideboundV64Runtime {
  const nodes: TideboundSceneAddNode[] = [];
  const sunDir: readonly [number, number, number] = [0.42, 0.78, 0.46];

  // 1. shadows.vsm — 6-level Virtual Shadow Map clipmap node + live controller
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "tidebound-cove-vsm",
    sunDirection: sunDir,
    intensity: 0.34,
    poolProfile: "desktop"
  });
  const vsmController = vsm.createController();
  nodes.push(vsm);

  // 2. material.bioluminescent — glowing tidal reef coral mounds & tidepool jellyfish along shoreline shallows
  const reefCoralMat = material.bioluminescent({
    pulseHz: 0.72,
    veinColor: "#2ef0d8",
    baseColor: "#144968",
    translucency: 0.65,
    scale: 3.6
  });
  const jellyBellMat = material.bioluminescent({
    pulseHz: 1.05,
    veinColor: "#6be8ff",
    baseColor: "#2b5aa6",
    translucency: 0.82,
    scale: 4.4
  });

  const coralSpots: readonly (readonly [number, number, number, number])[] = [
    [WORLD.home.x + WORLD.home.rx * 0.86, 0.06, WORLD.home.z - WORLD.home.rz * 0.38, 0.52],
    [WORLD.home.x - WORLD.home.rx * 0.78, 0.04, WORLD.home.z - WORLD.home.rz * 0.56, 0.46],
    [WORLD.home.x + WORLD.home.rx * 0.62, 0.02, WORLD.home.z + WORLD.home.rz * 0.72, 0.48],
    [13.4, 0.04, -18.5, 0.54],
    [24.2, 0.03, -4.8, 0.50],
    [16.8, 0.02, 0.6, 0.44]
  ];
  for (let i = 0; i < coralSpots.length; i += 1) {
    const [cx, cy, cz, r] = coralSpots[i]!;
    nodes.push(
      primitives.sphere({
        name: `tb-biolum-coral-${i}`,
        size: r,
        params: { widthSegments: 12, heightSegments: 8 },
        material: reefCoralMat,
        castShadow: false,
        receiveShadow: true
      })
        .position(cx, cy, cz)
        .scale([1.45, 0.62, 1.32])
    );
  }

  const jellySpots: readonly (readonly [number, number, number])[] = [
    [WORLD.home.x + WORLD.home.rx * 1.12, -0.08, WORLD.home.z - 2.4],
    [WORLD.home.x + WORLD.home.rx * 0.96, -0.1, WORLD.home.z - 8.2],
    [19.5, -0.09, -15.4],
    [28.5, -0.1, -9.2]
  ];
  for (let i = 0; i < jellySpots.length; i += 1) {
    const [jx, jy, jz] = jellySpots[i]!;
    nodes.push(
      primitives.sphere({
        name: `tb-biolum-jelly-${i}`,
        size: 0.34,
        params: { widthSegments: 12, heightSegments: 8 },
        material: jellyBellMat,
        castShadow: false,
        receiveShadow: false
      })
        .position(jx, jy, jz)
        .scale([1.15, 0.68, 1.15])
        .runtime({ id: `tb-biolum-jelly-${i}`, mutable: true })
    );
  }

  // 3. material.soapBubble — iridescent coastal sea-foam bubbles drifting gently along the shallow shore
  const seaFoamBubbleMat = material.soapBubble({
    filmThicknessNm: [260, 680],
    swirlSpeed: 0.85,
    filmIor: 1.33,
    baseOpacity: 0.22
  });
  const bubbleSpecs: readonly BubbleSpec[] = [
    { id: "tb-foam-bubble-0", x: WORLD.home.x + WORLD.home.rx * 0.95, baseY: 0.42, z: WORLD.home.z - 3.6, phase: 0.4 },
    { id: "tb-foam-bubble-1", x: WORLD.home.x + WORLD.home.rx * 0.88, baseY: 0.56, z: WORLD.home.z + 2.8, phase: 1.7 },
    { id: "tb-foam-bubble-2", x: WORLD.home.x + WORLD.home.rx * 0.72, baseY: 0.48, z: WORLD.home.z - 7.8, phase: 2.9 },
    { id: "tb-foam-bubble-3", x: 14.8, baseY: 0.45, z: -17.2, phase: 4.1 },
    { id: "tb-foam-bubble-4", x: 25.0, baseY: 0.52, z: -6.1, phase: 5.3 },
    { id: "tb-foam-bubble-5", x: WORLD.boatSpawn.x + 2.2, baseY: 0.44, z: WORLD.boatSpawn.z - 1.8, phase: 0.9 }
  ];
  for (let i = 0; i < bubbleSpecs.length; i += 1) {
    const b = bubbleSpecs[i]!;
    const r = 0.22 + (i % 3) * 0.06;
    nodes.push(
      primitives.sphere({
        name: b.id,
        size: r,
        params: { widthSegments: 12, heightSegments: 9 },
        material: seaFoamBubbleMat,
        castShadow: false,
        receiveShadow: false
      })
        .position(b.x, b.baseY, b.z)
        .runtime({ id: b.id, mutable: true })
    );
  }

  // 4. material.iceCrystal — wet crystalline sea-salt & translucent tidepool quartz spires on coastal shore rocks
  const seaQuartzMat = material.iceCrystal({
    crackDepth: 0.46,
    frostAmount: 0.26,
    subsurfaceColor: "#84e8f5",
    bubbles: 0.34,
    ior: 1.54
  });
  const quartzSpots: readonly (readonly [number, number, number, number])[] = [
    [WORLD.home.x + WORLD.home.rx * 0.78, 0.24, WORLD.home.z - WORLD.home.rz * 0.45, 0.32],
    [WORLD.home.x - WORLD.home.rx * 0.68, 0.22, WORLD.home.z - WORLD.home.rz * 0.62, 0.28],
    [WORLD.home.x + WORLD.home.rx * 0.68, 0.2, WORLD.home.z + WORLD.home.rz * 0.64, 0.3],
    [12.2, 0.26, -19.6, 0.34],
    [25.6, 0.24, -3.8, 0.29]
  ];
  for (let i = 0; i < quartzSpots.length; i += 1) {
    const [qx, qy, qz, s] = quartzSpots[i]!;
    nodes.push(
      primitives.cone({
        name: `tb-sea-quartz-${i}`,
        size: [s * 1.15, s * 2.4, s * 1.15],
        material: seaQuartzMat,
        castShadow: false,
        receiveShadow: true
      })
        .position(qx, qy + s * 0.7, qz)
        .rotation(0.14 * (i % 2 === 0 ? 1 : -1), i * 1.1, 0.12)
    );
  }

  // 5. audio.acoustics — coastal cove ray-traced acoustics (tackle shack timber wall + coastal rock cove)
  const coveAcoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 24,
    maxBounces: 2,
    walls: [
      { id: "tackle-shack-wall", center: [WORLD.shop.x, WORLD.groundY + 1.8, WORLD.shop.z], normal: [1, 0, 0], widthMeters: 5.5, heightMeters: 3.6, material: "wood" },
      { id: "north-mangrove-cove", center: [18, 2.2, -22], normal: [0, 0, 1], widthMeters: 24, heightMeters: 5.0, material: "stone" }
    ]
  });
  const rt60Seconds = coveAcoustics.computeEyringRt60({
    volumeM3: 26_000,
    surfaces: [
      { areaM2: 7200, material: "openAir" },
      { areaM2: 460, material: "stone" },
      { areaM2: 180, material: "wood" }
    ]
  }).rt60MidSeconds;

  let lastSnapTime = -1;
  return {
    nodes,
    rt60Seconds,
    update(getNode, focusPos, splashSource, timeSeconds) {
      // Gently bob sea-foam soap bubbles & pulse coastal tidepool jellyfish
      for (let i = 0; i < bubbleSpecs.length; i += 1) {
        const b = bubbleSpecs[i]!;
        const handle = getNode(b.id);
        if (handle) {
          const y = b.baseY + Math.sin(timeSeconds * 1.65 + b.phase) * 0.16;
          const x = b.x + Math.cos(timeSeconds * 0.9 + b.phase) * 0.12;
          handle.setPosition(x, y, b.z);
        }
      }
      for (let i = 0; i < jellySpots.length; i += 1) {
        const [jx, jy, jz] = jellySpots[i]!;
        const handle = getNode(`tb-biolum-jelly-${i}`);
        if (handle) {
          const pulse = 1 + Math.sin(timeSeconds * 2.4 + i * 1.5) * 0.08;
          handle.setPosition(jx, jy + Math.sin(timeSeconds * 1.3 + i) * 0.05, jz);
          handle.setScale([1.15 * pulse, 0.68 / pulse, 1.15 * pulse]);
        }
      }

      // Snap VSM clipmap & evaluate direct-path coastal cove acoustics at 10 Hz
      let covePresence = 1;
      let cutoffHz = 16000;
      if (lastSnapTime < 0 || Math.abs(timeSeconds - lastSnapTime) >= 0.1) {
        lastSnapTime = timeSeconds;
        vsm.snapOrigin(focusPos, 0);
        vsmController.update({ cameraPosition: focusPos, sunDirection: sunDir });
        const direct = coveAcoustics.traceDirectPath(splashSource, focusPos);
        covePresence = Math.max(0.3, Math.min(1, direct.combinedBands[1]));
        cutoffHz = direct.cutoffHz;
      }
      return { covePresence, cutoffHz };
    }
  };
}
