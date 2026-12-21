// PRD-15 Phase 3 carve-out (CONTRACTS.md §3.2) — verbatim move from agent-api/index.ts; 0 changed logic lines.

import type { AuraVec3, AuraModelNode, AuraPrimitiveNode, AuraCameraSpec, AuraSceneSnapshot, AuraRuntimeNodeRegistry, AuraRuntimeNodeHandle } from "../nodes/types.js";
import { groups } from "../nodes/groups.js";
import { mix3 } from "../sceneMath.js";
import { rollUpVector } from "@aura3d/scene/math";

/**
 * The view up vector for `camera.up` rotated by `camera.roll` (radians, clockwise as seen looking down the view
 * direction, the same convention as `app.camera.setRoll`) about the eye-to-target axis. A missing, zero or non-finite
 * roll returns `up` unchanged, so scenes that do not roll keep byte-identical view matrices.
 */
export function cameraUpWithRoll(
  up: readonly [number, number, number],
  eye: readonly [number, number, number],
  target: readonly [number, number, number],
  roll: number | undefined
): readonly [number, number, number] {
  if (typeof roll !== "number" || !Number.isFinite(roll) || roll === 0) return up;
  const fx = target[0] - eye[0], fy = target[1] - eye[1], fz = target[2] - eye[2];
  const length = Math.hypot(fx, fy, fz);
  if (length <= 1e-9) return up;
  return rollUpVector([fx / length, fy / length, fz / length], [up[0], up[1], up[2]], roll);
}

interface RuntimeCameraTarget {
  readonly position: AuraVec3;
  readonly rotation: AuraVec3;
}

function findRuntimeCameraTargetHandle(cameraSpec: AuraCameraSpec, runtimeNodes: AuraRuntimeNodeRegistry | undefined): AuraRuntimeNodeHandle | undefined {
  if (cameraSpec.mode !== "follow" || !cameraSpec.targetNode || !runtimeNodes) return undefined;
  const targetNode = cameraSpec.targetNode;
  const directHandle = runtimeNodes.get(targetNode);
  // An explicitly named target remains a valid camera anchor while hidden.
  // Composition probes temporarily suppress the hero node to isolate its
  // pixels; dropping that target here would also drop target-yaw rotation and
  // move the camera between the visible and suppressed captures. Visibility
  // controls drawing, not whether the camera can follow the requested node.
  if (directHandle) return directHandle;
  return runtimeNodes.all().find((handle) =>
    handle.visible !== false && (handle.name === targetNode || handle.tags.includes(targetNode))
  );
}

function findRuntimeCameraTarget(cameraSpec: AuraCameraSpec, runtimeNodes: AuraRuntimeNodeRegistry | undefined): RuntimeCameraTarget | undefined {
  const handle = findRuntimeCameraTargetHandle(cameraSpec, runtimeNodes);
  return handle ? { position: handle.position, rotation: handle.rotation } : undefined;
}

function rotateVec3BySceneYaw(vector: AuraVec3, yaw: number): AuraVec3 {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return [
    vector[0] * cos + vector[2] * sin,
    vector[1],
    -vector[0] * sin + vector[2] * cos
  ];
}

function applyCameraOffset(cameraSpec: AuraCameraSpec, offset: AuraVec3, target?: RuntimeCameraTarget): AuraVec3 {
  if (cameraSpec.offsetMode !== "target-yaw" || !target) return offset;
  return rotateVec3BySceneYaw(offset, target.rotation[1]);
}

function add3(left: AuraVec3, right: AuraVec3): AuraVec3 {
  return [left[0] + right[0], left[1] + right[1], left[2] + right[2]];
}

/** Rotates `eye` about the vertical axis through `target` by `angle` radians (orbit `autoRotate`). */
function orbitAround(eye: AuraVec3, target: AuraVec3, angle: number): AuraVec3 {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = eye[0] - target[0];
  const dz = eye[2] - target[2];
  return [target[0] + dx * cos + dz * sin, eye[1], target[2] - dx * sin + dz * cos];
}

function resolveRuntimeCameraTarget(cameraSpec: AuraCameraSpec, runtimeNodes: AuraRuntimeNodeRegistry | undefined): RuntimeCameraTarget | undefined {
  return findRuntimeCameraTarget(cameraSpec, runtimeNodes);
}

function resolveCameraTarget(snapshot: AuraSceneSnapshot, cameraSpec: AuraCameraSpec, runtimeNodes?: AuraRuntimeNodeRegistry): AuraVec3 {
  const runtimeTarget = resolveRuntimeCameraTarget(cameraSpec, runtimeNodes);
  if (runtimeTarget) {
    const targetOffset = cameraSpec.targetOffset
      ? applyCameraOffset(cameraSpec, cameraSpec.targetOffset, runtimeTarget)
      : [0, 0, 0] as const;
    return add3(runtimeTarget.position, targetOffset);
  }
  if (cameraSpec.mode === "follow" && cameraSpec.targetNode) {
    const targetNode = groups.flatten(snapshot.nodes).find((node): node is AuraModelNode | AuraPrimitiveNode =>
      (node.kind === "model" || node.kind === "primitive") &&
      (
        node.name === cameraSpec.targetNode ||
        (node.kind === "model" && node.asset.id === cameraSpec.targetNode) ||
        node.runtime?.id === cameraSpec.targetNode
      )
    );
    if (targetNode?.position) {
      const targetOffset = cameraSpec.targetOffset ?? [0, 0, 0] as const;
      return add3(targetNode.position, targetOffset);
    }
  }
  return cameraSpec.target ?? [0, 0.7, 0];
}

function resolveCameraEye(snapshot: AuraSceneSnapshot, cameraSpec: AuraCameraSpec, time: number, runtimeNodes?: AuraRuntimeNodeRegistry): AuraVec3 {
  const target = resolveCameraTarget(snapshot, cameraSpec, runtimeNodes);
  const runtimeTarget = resolveRuntimeCameraTarget(cameraSpec, runtimeNodes);
  let eye: AuraVec3 = cameraSpec.position ?? [0, 1.4, cameraSpec.distance ?? 4];
  if (cameraSpec.mode === "orbit") {
    const distance = cameraSpec.distance ?? 4;
    eye = cameraSpec.position ?? [target[0] + distance * 0.62, target[1] + distance * 0.42, target[2] + distance * 0.78];
    if (cameraSpec.autoRotate) eye = orbitAround(eye, target, cameraSpec.autoRotate * (cameraSpec.captureTime ?? time / 1000));
  }
  if (cameraSpec.mode === "follow") {
    const distance = cameraSpec.distance ?? 4;
    const offset = cameraSpec.offset ? applyCameraOffset(cameraSpec, cameraSpec.offset, runtimeTarget) : undefined;
    eye = cameraSpec.position
      ?? (offset
        ? [target[0] + offset[0], target[1] + offset[1], target[2] + offset[2]]
        : [target[0] - distance * 0.38, target[1] + distance * 0.52, target[2] + distance * 0.82]);
  }
  if (cameraSpec.mode === "dolly") {
    const seconds = cameraSpec.seconds ?? 6;
    const phase = (time / 1000 % seconds) / seconds;
    const eased = 0.5 - Math.cos(phase * Math.PI * 2) * 0.5;
    const from = cameraSpec.from ?? [0, 1.4, 5];
    const to = cameraSpec.to ?? [0, 1.2, 3.4];
    eye = mix3(from, to, eased);
  }
  if (cameraSpec.mode === "path" || cameraSpec.mode === "flythrough") {
    const seconds = Math.max(0.001, cameraSpec.seconds ?? 6);
    const sourceTime = cameraSpec.captureTime !== undefined ? cameraSpec.captureTime * 1000 : time;
    const phase = ((sourceTime / 1000) % seconds) / seconds;
    const eased = cameraSpec.easing === "linear" ? phase : 0.5 - Math.cos(phase * Math.PI) * 0.5;
    const from = cameraSpec.from ?? [0, 1.4, 5];
    const to = cameraSpec.to ?? [0, 1.2, 3.4];
    eye = mix3(from, to, eased);
  }
  return eye;
}

export interface SmoothedCameraFrame {
  readonly time: number;
  readonly target: AuraVec3;
  readonly eye: AuraVec3;
}

const smoothedCameraFrames = new WeakMap<object, Map<AuraCameraSpec, SmoothedCameraFrame>>();

function mixCameraVector(from: AuraVec3, to: AuraVec3, amount: number): AuraVec3 {
  return [
    from[0] + (to[0] - from[0]) * amount,
    from[1] + (to[1] - from[1]) * amount,
    from[2] + (to[2] - from[2]) * amount
  ];
}

function followSmoothing(cameraSpec: AuraCameraSpec): number {
  if (cameraSpec.mode !== "follow") return 0;
  const smoothing = cameraSpec.smoothing ?? 0;
  if (typeof smoothing !== "number" || !Number.isFinite(smoothing)) {
    throw new RangeError("CAMERA_SMOOTHING_INVALID: follow camera smoothing must be a finite number.");
  }
  return Math.max(0, Math.min(0.98, smoothing));
}

/** The stable runtime target, if one exists, so an owner can retire stale history when a handle is replaced. */
export function cameraFollowTargetIdentity(cameraSpec: AuraCameraSpec, runtimeNodes?: AuraRuntimeNodeRegistry): object | undefined {
  return findRuntimeCameraTargetHandle(cameraSpec, runtimeNodes);
}

/** Calculate a frame without committing history; multi-view owners provide their own previous frame. */
export function sampleCameraFrame(
  snapshot: AuraSceneSnapshot,
  cameraSpec: AuraCameraSpec,
  time: number,
  runtimeNodes?: AuraRuntimeNodeRegistry,
  previous?: SmoothedCameraFrame
): SmoothedCameraFrame {
  const smoothing = followSmoothing(cameraSpec);
  const rawTarget = resolveCameraTarget(snapshot, cameraSpec, runtimeNodes);
  const rawEye = resolveCameraEye(snapshot, cameraSpec, time, runtimeNodes);
  if (!runtimeNodes || smoothing <= 0) {
    return { time, target: rawTarget, eye: rawEye };
  }
  if (previous && time === previous.time) return previous;
  if (!previous || time < previous.time || time - previous.time > 250) {
    return { time, target: rawTarget, eye: rawEye };
  }

  // Treat smoothing as the intended blend fraction at 60 Hz, then convert it
  // to an exponential response so the camera feels identical at every refresh rate.
  const deltaSeconds = (time - previous.time) / 1000;
  const responsePerSecond = -Math.log(1 - smoothing) * 60;
  const amount = 1 - Math.exp(-responsePerSecond * deltaSeconds);
  const target = mixCameraVector(previous.target, rawTarget, amount);
  const linEye = mixCameraVector(previous.eye, rawEye, amount);

  const prevArmX = previous.eye[0] - previous.target[0];
  const prevArmY = previous.eye[1] - previous.target[1];
  const prevArmZ = previous.eye[2] - previous.target[2];
  const prevDist = Math.hypot(prevArmX, prevArmY, prevArmZ);
  const rawArmX = rawEye[0] - rawTarget[0];
  const rawArmY = rawEye[1] - rawTarget[1];
  const rawArmZ = rawEye[2] - rawTarget[2];
  const rawDist = Math.hypot(rawArmX, rawArmY, rawArmZ);

  if (prevDist >= 0.05 && rawDist >= 0.05) {
    const linDist = Math.hypot(linEye[0] - target[0], linEye[1] - target[1], linEye[2] - target[2]);
    const cos = (prevArmX * rawArmX + prevArmY * rawArmY + prevArmZ * rawArmZ) / (prevDist * rawDist);
    const minSafeDist = Math.max(0.05, Math.min(prevDist, rawDist) * 0.5);
    if (cos < -0.5 || linDist < minSafeDist) {
      const desiredDist = Math.max(0.05, prevDist + (rawDist - prevDist) * amount);
      const prevHoriz = Math.hypot(prevArmX, prevArmZ);
      const rawHoriz = Math.hypot(rawArmX, rawArmZ);
      let armX: number;
      let armY: number;
      let armZ: number;
      if (prevHoriz > 1e-4 && rawHoriz > 1e-4) {
        const a0 = Math.atan2(prevArmX, prevArmZ);
        const a1 = Math.atan2(rawArmX, rawArmZ);
        let da = ((a1 - a0 + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
        if (Math.abs(Math.abs(da) - Math.PI) < 1e-4) da = Math.PI;
        const angle = a0 + da * amount;
        const horiz = prevHoriz + (rawHoriz - prevHoriz) * amount;
        armX = Math.sin(angle) * horiz;
        armY = prevArmY + (rawArmY - prevArmY) * amount;
        armZ = Math.cos(angle) * horiz;
      } else {
        // Purely vertical 180-degree arm flip: swing through an orthogonal horizontal axis.
        const uX = prevArmX / prevDist;
        const uY = prevArmY / prevDist;
        const uZ = prevArmZ / prevDist;
        let orthoX = -uZ;
        let orthoY = 0;
        let orthoZ = uX;
        let orthoLen = Math.hypot(orthoX, orthoY, orthoZ);
        if (orthoLen < 1e-4) {
          orthoX = 1;
          orthoY = 0;
          orthoZ = 0;
          orthoLen = 1;
        }
        orthoX /= orthoLen;
        orthoZ /= orthoLen;
        const theta = Math.acos(Math.max(-1, Math.min(1, cos))) * amount;
        const c = Math.cos(theta);
        const s = Math.sin(theta);
        armX = uX * c + orthoX * s;
        armY = uY * c + orthoY * s;
        armZ = uZ * c + orthoZ * s;
      }
      const armLen = Math.hypot(armX, armY, armZ);
      const scale = armLen > 1e-6 ? desiredDist / armLen : desiredDist;
      const eye: AuraVec3 = armLen > 1e-6
        ? [target[0] + armX * scale, target[1] + armY * scale, target[2] + armZ * scale]
        : [target[0], target[1], target[2] + desiredDist];
      return { time, target, eye };
    }
  }

  return {
    time,
    target,
    eye: linEye
  };
}

/** Resolve one coherent camera frame and honor the public follow-camera smoothing contract. */
export function resolveCameraFrame(
  snapshot: AuraSceneSnapshot,
  cameraSpec: AuraCameraSpec,
  time: number,
  runtimeNodes?: AuraRuntimeNodeRegistry
): SmoothedCameraFrame {
  const smoothing = followSmoothing(cameraSpec);
  if (!runtimeNodes || smoothing <= 0) return sampleCameraFrame(snapshot, cameraSpec, time, runtimeNodes);
  const key = runtimeNodes as object;
  let cameraMap = smoothedCameraFrames.get(key);
  if (!cameraMap) {
    cameraMap = new Map();
    smoothedCameraFrames.set(key, cameraMap);
  }
  const frame = sampleCameraFrame(snapshot, cameraSpec, time, runtimeNodes, cameraMap.get(cameraSpec));
  cameraMap.set(cameraSpec, frame);
  return frame;
}
