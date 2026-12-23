/**
 * Aura3D 6.4.2 Living Sky layer for Cumulus Dash (`apps/showcase-cloud-runner-port`):
 *  - `world.flock`: 22 soaring sky birds gliding above the sunlit/storm cloud ridge
 *  - `effects.lightning`: 2 distant 3D branching storm-cloud lightning bolts with flash curves
 *  - `sky.aurora`: high-altitude luminous aurora ribbon seated inside the upper sky dome
 *  - `world.snowCover`: high-altitude frosted cloud-spire / alpine ridge shoulder caps
 *  - `material.soapBubble`: iridescent sky boost bubbles riding thermal updrafts
 *  - `material.subsurface`: sunlit translucent cloud-wing trim fins seated along ridge overlooks
 *  - `shadows.vsm`: 6-level Virtual Shadow Map directional shadow modulation & Float64 clipmap snapping
 *  - `audio.soundscape`: spatial high-altitude alpine wind & pentatonic harmonic soundscape
 */
import {
  audio,
  effects,
  game,
  geometry,
  instances,
  material,
  primitives,
  shadows,
  sky,
  world,
  type AuraApp,
  type AuraColor,
  type AuraNodeBuilder,
  type AuraRuntimeNodeHandle,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import { at, frameAt, type V3 } from "../../../examples/kid-goku-beyond-the-clouds-port/course";
import { mountVsm } from "../../../examples/shared/vsm-node";

const FLOCK_ID = "cumulus-v64-sky-flock";
const BOLT_A_ID = "cumulus-v64-storm-bolt-a";
const BOLT_B_ID = "cumulus-v64-storm-bolt-b";
const AURORA_ID = "cumulus-v64-high-aurora";
const SNOW_WEST_ID = "cumulus-v64-snow-west";
const SNOW_EAST_ID = "cumulus-v64-snow-east";
const BUBBLE_COUNT = 8;
const WING_TRIM_COUNT = 6;

const BIRD_COUNT = 22;
const BIRD_PALETTE: readonly AuraColor[] = [
  "#f4f7fb",
  "#dde8f5",
  "#cfdbe8",
  "#f7ebd6",
  "#b8cadc",
  "#e6eef6"
];

/** Tapered sunlit cloud-wing architectural fin grounded at y = 0 for subsurface backlit ridge trims. */
function buildCloudWingTrimGeometry() {
  const positions = new Float32Array([
    // Outer face (+Z)
    -0.55, 0.0, 0.14,
     0.55, 0.0, 0.14,
     0.28, 2.35, 0.06,
    -0.78, 3.15, 0.05,
    // Inner face (-Z)
    -0.55, 0.0, -0.14,
     0.55, 0.0, -0.14,
     0.28, 2.35, -0.06,
    -0.78, 3.15, -0.05,
    // Leading ridge crest
    -0.55, 0.0, -0.14,
    -0.55, 0.0,  0.14,
    -0.78, 3.15,  0.05,
    -0.78, 3.15, -0.05,
    // Trailing edge
     0.55, 0.0,  0.14,
     0.55, 0.0, -0.14,
     0.28, 2.35, -0.06,
     0.28, 2.35,  0.06,
    // Top swept crest
    -0.78, 3.15,  0.05,
     0.28, 2.35,  0.06,
     0.28, 2.35, -0.06,
    -0.78, 3.15, -0.05
  ]);
  const normals = new Float32Array([
     0, 0.08, 0.99,  0, 0.08, 0.99,  0, 0.08, 0.99,  0, 0.08, 0.99,
     0, 0.08, -0.99, 0, 0.08, -0.99, 0, 0.08, -0.99, 0, 0.08, -0.99,
    -0.98, 0.16, 0, -0.98, 0.16, 0, -0.98, 0.16, 0, -0.98, 0.16, 0,
     0.98, 0.16, 0,  0.98, 0.16, 0,  0.98, 0.16, 0,  0.98, 0.16, 0,
     0.25, 0.96, 0,  0.25, 0.96, 0,  0.25, 0.96, 0,  0.25, 0.96, 0
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 0.78, 0, 1,
    0, 0, 1, 0, 1, 0.78, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1
  ]);
  const indices = new Uint16Array([
    0, 1, 2, 0, 2, 3,
    4, 6, 5, 4, 7, 6,
    8, 9, 10, 8, 10, 11,
    12, 13, 14, 12, 14, 15,
    16, 17, 18, 16, 18, 19
  ]);
  return geometry.define({ positions, normals, uvs, indices });
}

export interface CumulusLivingSkyFrame {
  readonly s: number;
  readonly trackLength: number;
  readonly eye: V3;
  readonly reducedMotion: boolean;
}

export interface CumulusLivingSky {
  readonly nodes: readonly (AuraNodeBuilder<AuraSceneNode> | AuraSceneNode)[];
  bind(app: AuraApp): void;
  unbind(): void;
  step(dt: number, frame: CumulusLivingSkyFrame): void;
}

export function createCumulusLivingSky(): CumulusLivingSky {
  const nodes: (AuraNodeBuilder<AuraSceneNode> | AuraSceneNode)[] = [];

  // 1. world.flock — 22 soaring sky birds (SpatialHashBoidsSystem, 1 instanced draw)
  const flock = world.flock({
    preset: "birds",
    count: BIRD_COUNT,
    bounds: { min: [-36, 9, -40], max: [36, 30, 40] },
    wingFlapSpeed: 5.2,
    maxSpeed: 13.5,
    minSpeed: 7.0,
    neighborRadius: 9.5,
    separationRadius: 2.8,
    seed: 64109
  });
  for (let i = 0; i < 40; i++) flock.step(0.05);

  const birdColors: AuraColor[] = Array.from(
    { length: BIRD_COUNT },
    (_, i) => BIRD_PALETTE[i % BIRD_PALETTE.length]!
  );
  const birdTransforms: AuraTransformSpec[] = new Array<AuraTransformSpec>(BIRD_COUNT);

  const fillBirdTransforms = (): void => {
    const sys = flock.system;
    for (let i = 0; i < BIRD_COUNT; i++) {
      const i3 = i * 3;
      const vx = sys.velocities[i3]!;
      const vy = sys.velocities[i3 + 1]!;
      const vz = sys.velocities[i3 + 2]!;
      const horiz = Math.hypot(vx, vz) || 1;
      const flap = Math.sin(sys.wingPhases[i]!);
      birdTransforms[i] = {
        position: [sys.positions[i3]!, sys.positions[i3 + 1]!, sys.positions[i3 + 2]!],
        rotation: [-Math.atan2(vy, horiz) * 0.45, Math.atan2(vx, vz), flap * 0.24],
        scale: [1.18, 1.12 + flap * 0.24, 1.18]
      };
    }
  };
  fillBirdTransforms();

  const boidMesh = flock.handle.mesh;
  nodes.push(
    instances
      .custom(
        geometry.define({
          positions: boidMesh.positions,
          normals: boidMesh.normals,
          uvs: boidMesh.uvs,
          indices: boidMesh.indices
        }),
        {
          name: FLOCK_ID,
          transforms: birdTransforms,
          colors: birdColors,
          material: material.pbr({
            color: "#ffffff",
            roughness: 0.64,
            metalness: 0.04,
            emissive: "#ffe0b2",
            emissiveIntensity: 0.08,
            doubleSided: true
          }),
          castShadow: false,
          receiveShadow: false
        }
      )
      .runtime(game.runtimeNode(FLOCK_ID))
  );

  // 2. effects.lightning — 2 dramatic distant 3D branching storm-cloud lightning bolts
  const boltConfigs = [
    {
      id: BOLT_A_ID,
      ahead: 158,
      lateral: -86,
      period: 4.8,
      phaseOffset: 0.75,
      builder: effects.lightning({
        name: BOLT_A_ID,
        from: [-10, 146, 0],
        to: [14, 6, 12],
        branches: 5,
        jitter: 0.36,
        subdivisions: 5,
        baseRadius: 0.88,
        flashIntensity: 5.6,
        color: "#c2e8ff",
        seed: 64121
      })
    },
    {
      id: BOLT_B_ID,
      ahead: 186,
      lateral: 94,
      period: 6.1,
      phaseOffset: 3.15,
      builder: effects.lightning({
        name: BOLT_B_ID,
        from: [12, 154, -8],
        to: [-12, 10, 14],
        branches: 5,
        jitter: 0.38,
        subdivisions: 5,
        baseRadius: 0.8,
        flashIntensity: 5.1,
        color: "#d9deff",
        seed: 64139
      })
    }
  ] as const;

  for (const cfg of boltConfigs) {
    const mesh = cfg.builder.handle.ribbonMesh();
    nodes.push(
      geometry
        .custom(
          geometry.define({
            positions: mesh.positions,
            normals: mesh.normals,
            uvs: mesh.uvs,
            indices: mesh.indices
          }),
          {
            name: cfg.id,
            material: material.custom(cfg.builder.handle.shaderSpec({ boltAlpha: 0, timeSeconds: 0 })),
            castShadow: false,
            receiveShadow: false
          }
        )
        .runtime(game.runtimeNode(cfg.id))
    );
  }

  // 3. sky.aurora — high-altitude aurora ribbon seated cleanly inside the 1800 m sky dome
  nodes.push(
    sky
      .aurora({
        name: AURORA_ID,
        mode: "ribbon",
        intensity: 1.06,
        altitude: 112,
        colors: ["#52f0c8", "#7bd2ff", "#9b80ff"],
        speed: 0.72,
        groundTint: 0.24
      })
      .scale(7.2)
      .runtime(game.runtimeNode(AURORA_ID))
  );

  // 4. world.snowCover — high-altitude frosted cloud-spire / alpine ridge shoulder caps
  const westSnowPos = at(38, -14.5, -0.35);
  nodes.push({
    ...world
      .snowCover({
        id: SNOW_WEST_ID,
        name: SNOW_WEST_ID,
        amount: 0.76,
        slopeBias: 0.62,
        sparkle: 0.85,
        trails: false,
        season: "winter",
        span: 16,
        windDirection: [0.85, 0, 0.45]
      })
      .position(westSnowPos[0], westSnowPos[1], westSnowPos[2])
      .toJSON(),
    runtime: { id: SNOW_WEST_ID }
  } as unknown as AuraSceneNode);

  const eastSnowPos = at(96, 15.0, -0.35);
  nodes.push({
    ...world
      .snowCover({
        id: SNOW_EAST_ID,
        name: SNOW_EAST_ID,
        amount: 0.72,
        slopeBias: 0.64,
        sparkle: 0.82,
        trails: false,
        season: "winter",
        span: 16,
        windDirection: [0.85, 0, 0.45]
      })
      .position(eastSnowPos[0], eastSnowPos[1], eastSnowPos[2])
      .toJSON(),
    runtime: { id: SNOW_EAST_ID }
  } as unknown as AuraSceneNode);

  // 5. material.soapBubble — iridescent sky boost bubbles riding updraft pockets along the ridge
  const soapBubbleMat = material.soapBubble({
    filmThicknessNm: [280, 690],
    swirlSpeed: 1.45,
    filmIor: 1.33,
    baseOpacity: 0.36
  });
  const bubbleIds: string[] = [];
  for (let i = 0; i < BUBBLE_COUNT; i++) {
    const id = `cumulus-v64-boost-bubble-${i}`;
    bubbleIds.push(id);
    const side = i % 2 === 0 ? -1 : 1;
    const initialS = 22 + i * 24;
    const p = at(initialS, side * (6.2 + (i % 3) * 1.15), 2.8 + (i % 3) * 0.9);
    const radius = 0.82 + (i % 3) * 0.22;
    nodes.push(
      primitives
        .sphere({
          name: id,
          size: radius * 2,
          params: { widthSegments: 20, heightSegments: 14 },
          material: soapBubbleMat,
          castShadow: false,
          receiveShadow: false
        })
        .position(p[0], p[1], p[2])
        .runtime(game.runtimeNode(id))
    );
  }

  // 6. material.subsurface — sunlit translucent cloud-wing trim fins grounded along the alpine ridge parapets
  const wingTrimGeo = buildCloudWingTrimGeometry();
  const wingSubsurfaceMat = material.subsurface({
    preset: "wax",
    color: "#fff7eb",
    scatterColor: "#ffca8a",
    thickness: 0.85,
    distortion: 0.45,
    power: 2.8,
    scale: 1.35,
    wrap: 0.58,
    roughness: 0.36
  });
  const wingIds: string[] = [];
  for (let i = 0; i < WING_TRIM_COUNT; i++) {
    const id = `cumulus-v64-wing-trim-${i}`;
    wingIds.push(id);
    const side = i % 2 === 0 ? -1 : 1;
    const initialS = 18 + i * 32;
    const f = frameAt(initialS, side * 6.9);
    const yaw = Math.atan2(f.forward[0], f.forward[2]) + (side < 0 ? 0.14 : Math.PI - 0.14);
    nodes.push(
      geometry
        .custom(wingTrimGeo, {
          name: id,
          material: wingSubsurfaceMat,
          castShadow: false,
          receiveShadow: true
        })
        .position(f.point[0], f.point[1] - 0.08, f.point[2])
        .rotate(0, yaw, side * -0.08)
        .runtime(game.runtimeNode(id))
    );
  }

  // 7. shadows.vsm — 6-level Virtual Shadow Map pass + Float64 sun-space clipmap snapping
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "cumulus-v64-vsm",
    sunDirection: [0.42, 0.72, -0.55],
    intensity: 0.62,
    poolProfile: "desktop",
    levels: 6
  });

  // 8. audio.soundscape — high-altitude spatial alpine wind & pentatonic ambience (wakes cleanly on first user gesture)
  const windSoundscape = audio.soundscape({
    masterGain: 0.24,
    limiterDb: -16,
    spatialAmbience: true,
    generativeScale: "pentatonic-major",
    reverbWet: 0.44,
    reverbDecaySeconds: 2.4,
    rootMidi: 55,
    seed: 6411
  });
  for (const ev of windSoundscape.generateChordProgression(24, 62, 6411)) {
    windSoundscape.scheduleEvent(ev);
  }

  let flockHandle: AuraRuntimeNodeHandle | undefined;
  let boltHandles: (AuraRuntimeNodeHandle | undefined)[] = [undefined, undefined];
  let auroraHandle: AuraRuntimeNodeHandle | undefined;
  let snowWestHandle: AuraRuntimeNodeHandle | undefined;
  let snowEastHandle: AuraRuntimeNodeHandle | undefined;
  let bubbleHandles: (AuraRuntimeNodeHandle | undefined)[] = [];
  let wingHandles: (AuraRuntimeNodeHandle | undefined)[] = [];
  let releaseVsmPass: (() => void) | undefined;
  let releaseWakeListener: (() => void) | undefined;
  let elapsed = 0;

  return {
    nodes,
    bind(app: AuraApp): void {
      flockHandle = app.nodes.get(FLOCK_ID);
      boltHandles = boltConfigs.map((cfg) => {
        const h = app.nodes.get(cfg.id);
        h?.setVisible(false);
        return h;
      });
      auroraHandle = app.nodes.get(AURORA_ID);
      snowWestHandle = app.nodes.get(SNOW_WEST_ID);
      snowEastHandle = app.nodes.get(SNOW_EAST_ID);
      bubbleHandles = bubbleIds.map((id) => app.nodes.get(id));
      wingHandles = wingIds.map((id) => app.nodes.get(id));
      try {
        releaseVsmPass = mountVsm(app, vsm);
      } catch {
        releaseVsmPass = undefined;
      }
      releaseWakeListener = windSoundscape.attachWakeOnFirstInput();
    },
    unbind(): void {
      flockHandle = undefined;
      boltHandles = [undefined, undefined];
      auroraHandle = undefined;
      snowWestHandle = undefined;
      snowEastHandle = undefined;
      bubbleHandles = [];
      wingHandles = [];
      releaseVsmPass?.();
      releaseVsmPass = undefined;
      releaseWakeListener?.();
      releaseWakeListener = undefined;
    },
    step(dt: number, frame: CumulusLivingSkyFrame): void {
      const safeDt = Math.min(0.05, Math.max(0, dt));
      const motionScale = frame.reducedMotion ? 0.35 : 1;
      elapsed += safeDt * motionScale;

      if (flockHandle) {
        if (safeDt > 0) {
          flock.step(safeDt * motionScale);
          fillBirdTransforms();
        }
        const ahead = at(Math.min(frame.trackLength, frame.s + 30), 0, 0);
        flockHandle.setPosition(ahead[0], ahead[1], ahead[2]);
        flockHandle.setInstances(birdTransforms, birdColors);
      }

      for (let i = 0; i < boltConfigs.length; i++) {
        const cfg = boltConfigs[i]!;
        const handle = boltHandles[i];
        if (!handle) continue;
        const cycleTime = elapsed + cfg.phaseOffset;
        const strikeIndex = Math.floor(cycleTime / cfg.period);
        const age = cycleTime - strikeIndex * cfg.period;
        if (age < 0.78) {
          const flash = cfg.builder.handle.sampleFlashCurve(age, cfg.ahead);
          const alpha = flash.boltAlpha * (frame.reducedMotion ? 0.45 : 1.0);
          const show = alpha > 0.015;
          handle.setVisible(show);
          if (show) {
            const targetS = Math.min(frame.trackLength + 120, frame.s + cfg.ahead);
            const f = frameAt(targetS, 0);
            const sway = Math.sin(strikeIndex * 2.17 + i * 1.4) * 24;
            const lat = cfg.lateral + sway;
            handle.setPosition(
              f.point[0] + f.right[0] * lat,
              f.point[1] - 32,
              f.point[2] + f.right[2] * lat
            );
            handle.setRotation(0, (strikeIndex * 1.31 + i * 0.9) % (Math.PI * 2), 0);
            handle.setUniform?.("u_boltAnim", [alpha, elapsed, 0.28, 1.85]);
          }
        } else {
          handle.setVisible(false);
        }
      }

      if (auroraHandle) {
        auroraHandle.setPosition(frame.eye[0], frame.eye[1], frame.eye[2]);
      }

      // Leapfrog frosted alpine ridge snow caps smoothly along flanking cliff shoulders
      const snowCell = Math.floor(Math.max(0, frame.s + 24) / 110);
      if (snowWestHandle) {
        const westS = Math.min(frame.trackLength - 20, snowCell * 110 + 38);
        const p = at(westS, -14.5, -0.35);
        snowWestHandle.setPosition(p[0], p[1], p[2]);
      }
      if (snowEastHandle) {
        const eastS = Math.min(frame.trackLength - 20, snowCell * 110 + 96);
        const p = at(eastS, 15.0, -0.35);
        snowEastHandle.setPosition(p[0], p[1], p[2]);
      }

      // Keep iridescent sky boost bubbles cycling cleanly ahead of the runner along thermal pockets
      const bubbleSpan = BUBBLE_COUNT * 24;
      for (let i = 0; i < bubbleHandles.length; i++) {
        const h = bubbleHandles[i];
        if (!h) continue;
        const baseS = 22 + i * 24;
        const wrapCount = Math.max(0, Math.floor((frame.s - 12 - baseS) / bubbleSpan) + 1);
        const sPos = Math.min(frame.trackLength - 8, baseS + wrapCount * bubbleSpan);
        const side = i % 2 === 0 ? -1 : 1;
        const bob = Math.sin(elapsed * 1.65 + i * 1.3) * (frame.reducedMotion ? 0.14 : 0.48);
        const sway = Math.cos(elapsed * 0.95 + i * 0.85) * (frame.reducedMotion ? 0.15 : 0.55);
        const p = at(sPos, side * (6.2 + (i % 3) * 1.15) + sway, 2.8 + (i % 3) * 0.9 + bob);
        h.setPosition(p[0], p[1], p[2]);
        const pulse = 1 + Math.sin(elapsed * 2.2 + i * 0.9) * 0.06;
        h.setScale([pulse, pulse, pulse]);
      }

      // Keep sunlit translucent cloud-wing trims seated along the ridge edge checkpoints
      const wingSpan = WING_TRIM_COUNT * 32;
      for (let i = 0; i < wingHandles.length; i++) {
        const h = wingHandles[i];
        if (!h) continue;
        const baseS = 18 + i * 32;
        const wrapCount = Math.max(0, Math.floor((frame.s - 18 - baseS) / wingSpan) + 1);
        const sPos = Math.min(frame.trackLength - 12, baseS + wrapCount * wingSpan);
        const side = i % 2 === 0 ? -1 : 1;
        const f = frameAt(sPos, side * 6.9);
        const yaw = Math.atan2(f.forward[0], f.forward[2]) + (side < 0 ? 0.14 : Math.PI - 0.14);
        h.setPosition(f.point[0], f.point[1] - 0.08, f.point[2]);
        h.setRotation(0, yaw, side * -0.08);
      }

      // Snap VSM L0 clipmap origin & update high-altitude spatial wind listener
      vsm.snapOrigin(frame.eye, 0);
      const curF = frameAt(Math.max(0, Math.min(frame.trackLength, frame.s)), 0);
      windSoundscape.setListener(frame.eye, curF.forward, curF.up);
    }
  };
}
