/**
 * Aura3D 6.4.1 Living Sky layer for Cumulus Dash (`apps/showcase-cloud-runner-port`):
 *  - `world.flock`: 22 soaring sky birds gliding above the sunlit/storm cloud ridge
 *  - `effects.lightning`: 2 distant 3D branching storm-cloud lightning bolts with flash curves
 *  - `sky.aurora`: high-altitude luminous aurora ribbon seated inside the upper sky dome
 */
import {
  effects,
  game,
  geometry,
  instances,
  material,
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

const FLOCK_ID = "cumulus-v64-sky-flock";
const BOLT_A_ID = "cumulus-v64-storm-bolt-a";
const BOLT_B_ID = "cumulus-v64-storm-bolt-b";
const AURORA_ID = "cumulus-v64-high-aurora";

const BIRD_COUNT = 22;
const BIRD_PALETTE: readonly AuraColor[] = [
  "#f4f7fb",
  "#dde8f5",
  "#cfdbe8",
  "#f7ebd6",
  "#b8cadc",
  "#e6eef6"
];

export interface CumulusLivingSkyFrame {
  readonly s: number;
  readonly trackLength: number;
  readonly eye: V3;
  readonly reducedMotion: boolean;
}

export interface CumulusLivingSky {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  bind(app: AuraApp): void;
  unbind(): void;
  step(dt: number, frame: CumulusLivingSkyFrame): void;
}

export function createCumulusLivingSky(): CumulusLivingSky {
  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];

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

  let flockHandle: AuraRuntimeNodeHandle | undefined;
  let boltHandles: (AuraRuntimeNodeHandle | undefined)[] = [undefined, undefined];
  let auroraHandle: AuraRuntimeNodeHandle | undefined;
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
    },
    unbind(): void {
      flockHandle = undefined;
      boltHandles = [undefined, undefined];
      auroraHandle = undefined;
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
    }
  };
}
