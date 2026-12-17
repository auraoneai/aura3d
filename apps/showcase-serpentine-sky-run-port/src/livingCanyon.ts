/**
 * Aura3D 6.4.1 Living Canyon layer for Serpentine Sky Run (`apps/showcase-serpentine-sky-run-port`):
 *  - `world.flock`: 20 circling canyon eagles soaring over the serpentine sky road
 *  - `world.leaves`: 52 wind-swept mountain blossoms drifting across the elevated viaduct
 *  - `effects.shockwave`: refractive expanding shockwave ring on boost / surge / torii-ring triggers
 */
import {
  effects,
  game,
  geometry,
  instances,
  material,
  world,
  type AuraApp,
  type AuraColor,
  type AuraCustomGeometrySpec,
  type AuraNodeBuilder,
  type AuraRuntimeNodeHandle,
  type AuraSceneNode,
  type AuraTransformSpec,
  type AuraVec3
} from "@aura3d/engine";
import { buildRoadSamples, frameAt, onRoad, type RoadSample } from "../../../examples/saiyan-snake-way-port/road";
import { ROAD_LENGTH, type RunState } from "../../../examples/saiyan-snake-way-port/sim";

const EAGLES_ID = "serpent-v64-canyon-eagles";
const BLOSSOMS_ID = "serpent-v64-mountain-blossoms";
const SHOCKWAVE_ID = "serpent-v64-boost-shockwave";

const EAGLE_COUNT = 20;
const BLOSSOM_COUNT = 52;
const GATE_RING_STEP_M = 54; // matches GATE_EVERY (3) * VERGE_SPACING (18)

const EAGLE_PALETTE: readonly AuraColor[] = [
  "#5a3e28",
  "#473020",
  "#735034",
  "#3d291c",
  "#8a6846",
  "#efe3cc"
];

const BLOSSOM_PALETTE: readonly AuraColor[] = [
  "#ffbdd0",
  "#ffd8e4",
  "#ff98b6",
  "#fff1f5",
  "#f4a296"
];

let cachedBlossomGeo: AuraCustomGeometrySpec | null = null;
function blossomPetalGeometry(): AuraCustomGeometrySpec {
  if (cachedBlossomGeo) return cachedBlossomGeo;
  cachedBlossomGeo = geometry.define({
    positions: new Float32Array([
      0.0, 0.0, -0.44,
      0.34, 0.06, -0.04,
      0.2, 0.04, 0.42,
      -0.2, 0.04, 0.42,
      -0.34, 0.06, -0.04
    ]),
    normals: new Float32Array([
      0, 1, 0,
      0, 1, 0,
      0, 1, 0,
      0, 1, 0,
      0, 1, 0
    ]),
    uvs: new Float32Array([0.5, 0, 1, 0.42, 0.78, 1, 0.22, 1, 0, 0.42]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3, 0, 3, 4])
  });
  return cachedBlossomGeo;
}

export interface SerpentLivingCanyon {
  readonly nodes: readonly AuraNodeBuilder<AuraSceneNode>[];
  bind(app: AuraApp): void;
  unbind(): void;
  reset(): void;
  triggerShockwave(origin: AuraVec3): void;
  runnerWorldPos(state: Pick<RunState, "s" | "laneX" | "y" | "puff" | "flyX" | "flyY">): AuraVec3;
  step(dt: number, state: RunState, reducedMotion: boolean): void;
}

export function createSerpentLivingCanyon(): SerpentLivingCanyon {
  const samples: readonly RoadSample[] = buildRoadSamples();
  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];

  const runnerWorldPos = (state: Pick<RunState, "s" | "laneX" | "y" | "puff" | "flyX" | "flyY">): AuraVec3 => {
    const clampedS = Math.min(Math.max(state.s, -46), ROAD_LENGTH);
    const frame = frameAt(samples, clampedS);
    const lateral = state.puff > 0 ? state.flyX : state.laneX;
    const lift = (state.puff > 0 ? state.flyY : state.y) + 1.15;
    const p = onRoad(frame, lateral, lift);
    return [p[0], p[1], p[2]];
  };

  // 1. world.flock — 20 circling canyon eagles soaring around the serpentine sky road
  const flock = world.flock({
    preset: "birds",
    count: EAGLE_COUNT,
    bounds: { min: [-44, 10, -48], max: [44, 34, 48] },
    wingFlapSpeed: 3.4,
    maxSpeed: 14.5,
    minSpeed: 8.2,
    neighborRadius: 11.5,
    separationRadius: 3.4,
    seed: 64151
  });
  for (let i = 0; i < 40; i++) flock.step(0.05);

  const eagleColors: AuraColor[] = Array.from(
    { length: EAGLE_COUNT },
    (_, i) => EAGLE_PALETTE[i % EAGLE_PALETTE.length]!
  );
  const eagleTransforms: AuraTransformSpec[] = new Array<AuraTransformSpec>(EAGLE_COUNT);

  const fillEagleTransforms = (): void => {
    const sys = flock.system;
    for (let i = 0; i < EAGLE_COUNT; i++) {
      const i3 = i * 3;
      const vx = sys.velocities[i3]!;
      const vy = sys.velocities[i3 + 1]!;
      const vz = sys.velocities[i3 + 2]!;
      const horiz = Math.hypot(vx, vz) || 1;
      const flap = Math.sin(sys.wingPhases[i]!);
      eagleTransforms[i] = {
        position: [sys.positions[i3]!, sys.positions[i3 + 1]!, sys.positions[i3 + 2]!],
        rotation: [-Math.atan2(vy, horiz) * 0.42, Math.atan2(vx, vz), flap * 0.22],
        scale: [1.42, 1.3 + flap * 0.24, 1.42]
      };
    }
  };
  fillEagleTransforms();

  const eagleMesh = flock.handle.mesh;
  nodes.push(
    instances
      .custom(
        geometry.define({
          positions: eagleMesh.positions,
          normals: eagleMesh.normals,
          uvs: eagleMesh.uvs,
          indices: eagleMesh.indices
        }),
        {
          name: EAGLES_ID,
          transforms: eagleTransforms,
          colors: eagleColors,
          material: material.pbr({
            color: "#ffffff",
            roughness: 0.7,
            metalness: 0.04,
            doubleSided: true
          }),
          castShadow: false,
          receiveShadow: false
        }
      )
      .runtime(game.runtimeNode(EAGLES_ID))
  );

  // 2. world.leaves — 52 wind-swept mountain blossoms drifting across the road
  const leaves = world.leaves({
    preset: "sakura",
    count: BLOSSOM_COUNT,
    windTurbulence: 1.35,
    swirlRadius: 22,
    height: 11.5,
    windDirection: [0.85, -0.1, 0.52],
    seed: 64173
  });
  for (let i = 0; i < 24; i++) leaves.step(0.05);

  const blossomField = leaves.field;
  const blossomColors: AuraColor[] = Array.from(
    { length: BLOSSOM_COUNT },
    (_, i) => BLOSSOM_PALETTE[blossomField.paletteIndices[i]! % BLOSSOM_PALETTE.length]!
  );
  const blossomTransforms: AuraTransformSpec[] = new Array<AuraTransformSpec>(BLOSSOM_COUNT);

  const fillBlossomTransforms = (): void => {
    const f = leaves.field;
    for (let i = 0; i < BLOSSOM_COUNT; i++) {
      const i3 = i * 3;
      const sz = f.sizes[i]! * 1.55;
      blossomTransforms[i] = {
        position: [f.positions[i3]!, f.positions[i3 + 1]!, f.positions[i3 + 2]!],
        rotation: [f.rotations[i3]!, f.rotations[i3 + 1]!, f.rotations[i3 + 2]!],
        scale: [sz, sz, sz]
      };
    }
  };
  fillBlossomTransforms();

  nodes.push(
    instances
      .custom(blossomPetalGeometry(), {
        name: BLOSSOMS_ID,
        transforms: blossomTransforms,
        colors: blossomColors,
        material: material.pbr({
          color: "#ffffff",
          roughness: 0.62,
          emissive: "#ffb8cc",
          emissiveIntensity: 0.14,
          doubleSided: true
        }),
        castShadow: false,
        receiveShadow: false
      })
      .runtime(game.runtimeNode(BLOSSOMS_ID))
  );

  // 3. effects.shockwave — refractive expanding shockwave ring on boost / surge / ring triggers
  const shockwave = effects.shockwave({
    name: SHOCKWAVE_ID,
    origin: [0, 1.5, 0],
    maxRadius: 9.2,
    distortion: 0.48,
    duration: 0.56,
    ringWidth: 0.16,
    chromaticSplit: 0.2,
    tint: "#7fe0c4"
  });
  shockwave.update(1.0);
  nodes.push(shockwave.runtime(game.runtimeNode(SHOCKWAVE_ID)));

  let eaglesHandle: AuraRuntimeNodeHandle | undefined;
  let blossomsHandle: AuraRuntimeNodeHandle | undefined;
  let shockwaveHandle: AuraRuntimeNodeHandle | undefined;
  let lastRingCell = 0;

  return {
    nodes,
    bind(app: AuraApp): void {
      eaglesHandle = app.nodes.get(EAGLES_ID);
      blossomsHandle = app.nodes.get(BLOSSOMS_ID);
      shockwaveHandle = app.nodes.get(SHOCKWAVE_ID);
      shockwaveHandle?.setVisible(false);
    },
    unbind(): void {
      eaglesHandle = undefined;
      blossomsHandle = undefined;
      shockwaveHandle = undefined;
    },
    reset(): void {
      lastRingCell = 0;
      shockwave.update(1.0);
      shockwaveHandle?.setVisible(false);
    },
    triggerShockwave(origin: AuraVec3): void {
      shockwave.trigger(origin);
      if (shockwaveHandle) {
        shockwaveHandle.setPosition(origin[0], origin[1], origin[2]);
        shockwaveHandle.setVisible(true);
      }
    },
    runnerWorldPos,
    step(dt: number, state: RunState, reducedMotion: boolean): void {
      const safeDt = Math.min(0.05, Math.max(0, dt));
      const motionScale = reducedMotion ? 0.3 : 1;

      // Detect passing a vermilion torii boost-gate ring (spaced every 54 m from s = 54)
      if (state.phase === "run" && state.s >= GATE_RING_STEP_M) {
        const ringCell = Math.floor(state.s / GATE_RING_STEP_M);
        if (ringCell > lastRingCell) {
          lastRingCell = ringCell;
          if (!reducedMotion) {
            const origin = runnerWorldPos(state);
            shockwave.trigger(origin);
            shockwaveHandle?.setPosition(origin[0], origin[1], origin[2]);
          }
        }
      } else if (state.s < GATE_RING_STEP_M) {
        lastRingCell = 0;
      }

      if (eaglesHandle) {
        if (safeDt > 0) {
          flock.step(safeDt * motionScale);
          fillEagleTransforms();
        }
        const aheadF = frameAt(samples, Math.min(Math.max(state.s + 38, 0), ROAD_LENGTH));
        eaglesHandle.setPosition(aheadF.p[0], aheadF.p[1], aheadF.p[2]);
        eaglesHandle.setInstances(eagleTransforms, eagleColors);
      }

      if (blossomsHandle) {
        if (safeDt > 0) {
          leaves.step(safeDt * motionScale);
          fillBlossomTransforms();
        }
        const nearF = frameAt(samples, Math.min(Math.max(state.s + 14, -30), ROAD_LENGTH));
        blossomsHandle.setPosition(nearF.p[0], nearF.p[1] + 0.8, nearF.p[2]);
        blossomsHandle.setInstances(blossomTransforms, blossomColors);
      }

      if (shockwaveHandle) {
        if (shockwave.shockwave.isActive()) {
          if (safeDt > 0) shockwave.update(safeDt);
          const sw = shockwave.shockwave;
          const active = sw.isActive();
          shockwaveHandle.setVisible(active);
          if (active) {
            shockwaveHandle.setPosition(sw.origin[0], sw.origin[1], sw.origin[2]);
            try {
              shockwaveHandle.setUniform?.("u_shockOrigin", [...sw.origin]);
              shockwaveHandle.setUniform?.("u_shockParams", [
                sw.getCurrentRadius(),
                sw.getProgress(),
                sw.getCurrentDistortion(),
                sw.ringWidth
              ]);
            } catch { /* mock handle */ }
          }
        } else {
          shockwaveHandle.setVisible(false);
        }
      }
    }
  };
}
