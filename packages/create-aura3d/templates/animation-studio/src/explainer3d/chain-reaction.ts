/**
 * chain-reaction — dominoes laid out along a line / arc / spiral, simulated ONCE at mount with the
 * engine physics backend (`physics.worldAsync`, fixed 1/120 s, ≤ 20 s), baked into Float32Array
 * pos/quat buffers, then sampled by `t` (lerp + slerp) into one instanced draw. Seeking, rewinding
 * and shot-sharded parallel renders all see the identical simulation.
 */
import { instances, material, physics, primitives, type AuraSceneNode } from "@aura3d/engine";
import {
  bakeRigidBodies,
  chainLayout,
  clamp01,
  composeMatrixInto,
  hashStringSeed,
  polylineAt,
  quatToEulerXYZ,
  sampleBake,
  v3add,
  v3cross,
  v3normalize,
  v3scale,
  v3sub,
  type ChainPiecePose,
  type Q4,
  type RigidBodyBake,
  type RigidBodyStepper,
  type Vec3
} from "./math.js";
import {
  CHAIN_BAKE_HZ,
  CHAIN_BAKE_MAX_SEC,
  PHYSICS_BACKEND_INSTALL_COMMAND,
  rigNodeId,
  setRigVisible,
  type Explainer3DBeat,
  type Explainer3DParamsOf,
  type Explainer3DPlan,
  type RigNodeHandle
} from "./types.js";

/** Initial tip speed (rad/s) applied to the first piece at the trigger frame. */
const TRIGGER_TIP_SPEED = 2.4;

function isBackendMissing(error: unknown): boolean {
  const code = error && typeof error === "object" ? (error as { readonly code?: unknown }).code : undefined;
  return code === "PHYSICS_BACKEND_MISSING" || /rapier|PHYSICS_BACKEND_MISSING/i.test(String((error as Error | undefined)?.message ?? error));
}

/**
 * Real stepper over the engine physics backend: a static ground plane plus one dynamic box per
 * piece; the first piece is tipped along its path tangent at `triggerFrame`.
 */
export async function createPhysicsChainStepper(
  layout: readonly ChainPiecePose[],
  pieceSize: Vec3,
  triggerFrame: number,
  seed: number
): Promise<RigidBodyStepper & { dispose(): void }> {
  let world: Awaited<ReturnType<typeof physics.worldAsync>>;
  try {
    world = await physics.worldAsync({ gravity: [0, -9.81, 0], fixedDelta: 1 / CHAIN_BAKE_HZ, enableSleeping: false, seed });
  } catch (error) {
    if (isBackendMissing(error)) {
      throw new Error(`explainer3d chain-reaction: the Aura3D physics backend (Rapier) is not installed. Install it with: ${PHYSICS_BACKEND_INSTALL_COMMAND}`, { cause: error });
    }
    throw error;
  }
  let extent = 1;
  for (const pose of layout) extent = Math.max(extent, Math.abs(pose.position[0]) + 1, Math.abs(pose.position[2]) + 1);
  world.createBody({ type: "static", position: [0, -0.05, 0], shape: physics.box(extent, 0.05, extent), friction: 0.8, restitution: 0 });
  const bodies = layout.map((pose) =>
    world.createBody({
      type: "dynamic",
      position: [...pose.position],
      rotation: [...pose.rotation],
      mass: 0.2,
      shape: physics.box(pieceSize[0] / 2, pieceSize[1] / 2, pieceSize[2] / 2),
      friction: 0.5,
      restitution: 0.02
    })
  );
  const first = layout[0]!;
  const tipAxis = v3normalize(v3cross([0, 1, 0], first.tangent));
  return {
    bodyCount: bodies.length,
    step(dt, frame) {
      if (frame === triggerFrame) bodies[0]!.setAngularVelocity([...v3scale(tipAxis, TRIGGER_TIP_SPEED)]);
      world.step({ dt, steps: 1 });
    },
    readPose(index) {
      const b = bodies[index]!;
      return { position: [b.position[0], b.position[1], b.position[2]], rotation: [b.rotation[0], b.rotation[1], b.rotation[2], b.rotation[3]] };
    },
    dispose() {
      world.dispose();
    }
  };
}

export function planChainReaction(beat: Explainer3DBeat, p: Explainer3DParamsOf<"chain-reaction">, anchor: Vec3): Explainer3DPlan {
  const id = (part: string): string => rigNodeId(beat.id, part);
  const seed = beat.seed ?? hashStringSeed(beat.id);
  const size: Vec3 = [p.pieceSize[0], p.pieceSize[1], p.pieceSize[2]];
  const layout = chainLayout(p.pieces, p.path, p.spacing, size, seed);
  const piecesId = id("pieces");
  const groundId = id("ground");
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const pose of layout) {
    minX = Math.min(minX, pose.position[0]);
    maxX = Math.max(maxX, pose.position[0]);
    minZ = Math.min(minZ, pose.position[2]);
    maxZ = Math.max(maxZ, pose.position[2]);
  }
  const pad = size[1] * 1.5;
  const nodes: AuraSceneNode[] = [
    primitives
      .box({
        name: groundId,
        size: [maxX - minX + pad * 2, 0.02, maxZ - minZ + pad * 2],
        position: [...v3add(anchor, [(minX + maxX) / 2, -0.01, (minZ + maxZ) / 2])],
        material: material.pbr({ color: "#1b2230", roughness: 0.82, metallic: 0.05 }),
        receiveShadow: true
      })
      .runtime({ id: groundId })
      .toJSON(),
    instances
      .box({
        name: piecesId,
        size: [...size],
        position: [...anchor],
        transforms: layout.map((pose) => ({ position: [...pose.position] as [number, number, number], rotation: [...quatToEulerXYZ(pose.rotation)] as [number, number, number] })),
        material: material.pbr({ color: "#f4efe6", roughness: 0.38, metallic: 0.02 }),
        castShadow: true
      })
      .runtime({ id: piecesId })
      .toJSON()
  ];
  const ids = [groundId, piecesId];
  const duration = beat.endSec - beat.startSec;
  const bakeSec = Math.min(CHAIN_BAKE_MAX_SEC, duration);
  const triggerFrame = Math.round(p.triggerAtSec * CHAIN_BAKE_HZ);
  const path = layout.map((pose) => pose.position);
  const span = Math.max(maxX - minX, maxZ - minZ, size[1] * 4);

  return {
    beatId: beat.id,
    kind: beat.kind,
    startSec: beat.startSec,
    endSec: beat.endSec,
    nodes,
    ids,
    labels: [],
    warnings: duration > CHAIN_BAKE_MAX_SEC ? [`chain-reaction ${beat.id}: bake capped at ${CHAIN_BAKE_MAX_SEC}s; pieces hold their final pose afterwards`] : [],
    async bind(app) {
      const stepper = await createPhysicsChainStepper(layout, size, triggerFrame, seed);
      let bake: RigidBodyBake;
      try {
        bake = bakeRigidBodies(stepper, { durationSec: bakeSec, hz: CHAIN_BAKE_HZ, maxSec: CHAIN_BAKE_MAX_SEC });
      } finally {
        stepper.dispose();
      }
      const pieces: RigNodeHandle | undefined = app.nodes.get(piecesId);
      const ground = app.nodes.get(groundId);
      const matrices = new Float32Array(layout.length * 16);
      return {
        warnings: [],
        update(t) {
          setRigVisible(ground, true);
          setRigVisible(pieces, true);
          if (!pieces) return;
          const tl = t - beat.startSec;
          if (pieces.setInstanceMatrices) {
            for (let i = 0; i < layout.length; i += 1) {
              const s = sampleBake(bake, tl, i);
              composeMatrixInto(matrices, i * 16, s.position, s.rotation);
            }
            pieces.setInstanceMatrices(matrices, layout.length);
          } else if (pieces.setInstances) {
            const transforms = [];
            for (let i = 0; i < layout.length; i += 1) {
              const s = sampleBake(bake, tl, i);
              transforms.push({ position: s.position, rotation: quatToEulerXYZ(s.rotation as Q4) });
            }
            pieces.setInstances(transforms);
          }
        },
        suggestedCamera(t) {
          const tl = t - beat.startSec;
          const k = clamp01((tl - p.triggerAtSec) / Math.max(0.1, Math.min(duration, bakeSec) - p.triggerAtSec));
          const front = v3add(anchor, polylineAt(path, k));
          const ahead = polylineAt(path, Math.min(1, k + 0.1));
          const behind = polylineAt(path, Math.max(0, k - 0.1));
          const dir = v3normalize(v3sub(ahead, behind));
          const side = v3normalize(v3cross([0, 1, 0], dir));
          const dist = Math.max(1.2, Math.min(span * 0.6, size[1] * 10));
          return { position: v3add(v3add(front, v3scale(side, dist)), [0, dist * 0.55, 0]), target: v3add(front, [0, size[1] * 0.4, 0]), fov: 42 };
        },
        dispose() {
          setRigVisible(ground, false);
          setRigVisible(pieces, false);
        }
      };
    }
  };
}
