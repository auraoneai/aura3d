/**
 * Fixed-step render interpolation & third-person / flight chase camera rig for Ramayan.
 * Uses `createSnapshotInterpolator` so 60 / 120 / 144 Hz displays never repeat frames or jitter,
 * true right-handed over-right-shoulder framing, and obstacle collision camera pullback.
 */
import { createSnapshotInterpolator, mixNumber, type SnapshotInterpolator } from "@aura3d/engine/game";
import { getStaticObstacles, terrainHeight, type ActId } from "./terrain";
import type { EmberbowSim } from "./sim";

export interface CameraPose {
  readonly posX: number;
  readonly posY: number;
  readonly posZ: number;
  readonly lookX: number;
  readonly lookY: number;
  readonly lookZ: number;
  readonly fov: number;
}

export interface PresentedState {
  readonly act: ActId;
  readonly t: number;
  readonly playerX: number;
  readonly playerY: number;
  readonly playerZ: number;
  readonly playerYaw: number;
  readonly playerBodyYaw: number;
  readonly stridePhase: number;
  readonly drawCharge: number;
  readonly flightX: number;
  readonly flightY: number;
  readonly flightZ: number;
  readonly flightBank: number;
  readonly harnessSwayX: number;
  readonly harnessSwayZ: number;
  readonly bossX: number;
  readonly bossY: number;
  readonly bossZ: number;
  readonly bossYaw: number;
  readonly camera: CameraPose;
}

function wrapAngleDiff(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function mixAngle(a: number, b: number, t: number): number {
  return a + wrapAngleDiff(a, b) * t;
}

/** Pull camera gently forward if a solid trunk, hut, or pillar intersects the anchor->camera segment. */
function pullCameraClearOfObstacles(
  sim: EmberbowSim,
  anchorX: number,
  anchorZ: number,
  camX: number,
  camZ: number
): [number, number] {
  const obstacles = getStaticObstacles(sim.act, sim.thornGateOpen, sim.boss.phase === "dead");
  const segX = camX - anchorX;
  const segZ = camZ - anchorZ;
  const segLenSq = segX * segX + segZ * segZ;
  if (segLenSq < 0.25) return [camX, camZ];
  const segLen = Math.sqrt(segLenSq);

  let bestT = 1.0;
  for (let i = 0; i < obstacles.length; i++) {
    const o = obstacles[i]!;
    if (o.kind === "rock" && o.radius < 1.3) continue; // Low boulders stay beneath camera height
    const padR = o.radius + 0.32;
    const fx = anchorX - o.x;
    const fz = anchorZ - o.z;
    const b = 2 * (fx * segX + fz * segZ);
    const c = fx * fx + fz * fz - padR * padR;
    const disc = b * b - 4 * segLenSq * c;
    if (disc < 0) continue;
    const sqrtD = Math.sqrt(disc);
    const tHit = (-b - sqrtD) / (2 * segLenSq);
    if (tHit > 0.12 && tHit < bestT) {
      bestT = Math.max(0.58, tHit - 0.35 / segLen);
    }
  }
  return [anchorX + segX * bestT, anchorZ + segZ * bestT];
}

export class EmberbowCameraRig {
  cur: CameraPose = {
    posX: -0.25,
    posY: 1.98,
    posZ: -32.2,
    lookX: -0.4,
    lookY: 1.75,
    lookZ: -14,
    fov: 52
  };
  private lastAct: ActId = "valley";

  snap(sim: EmberbowSim): void {
    this.cur = this.targetPose(sim);
    this.lastAct = sim.act;
  }

  step(sim: EmberbowSim, dt = 1 / 60): void {
    const target = this.targetPose(sim);
    if (sim.act !== this.lastAct) {
      this.cur = target;
      this.lastAct = sim.act;
      return;
    }
    const k = 1 - Math.exp(-11.0 * dt);
    this.cur = {
      posX: mixNumber(this.cur.posX, target.posX, k),
      posY: mixNumber(this.cur.posY, target.posY, k),
      posZ: mixNumber(this.cur.posZ, target.posZ, k),
      lookX: mixNumber(this.cur.lookX, target.lookX, k),
      lookY: mixNumber(this.cur.lookY, target.lookY, k),
      lookZ: mixNumber(this.cur.lookZ, target.lookZ, k),
      fov: mixNumber(this.cur.fov, target.fov, k)
    };
  }

  targetPose(sim: EmberbowSim): CameraPose {
    const p = sim.player;
    if (sim.phase === "title") {
      // Sweeping sunlit valley establishing shot behind the hero toward the banyan, peacock, sage & deer
      const drift = Math.sin(sim.t * 0.25) * 0.35;
      return {
        posX: p.x - 0.4 + drift,
        posY: p.y + 1.92,
        posZ: p.z - 4.2,
        lookX: p.x - 1.2,
        lookY: p.y + 1.78,
        lookZ: p.z + 14,
        fov: 50
      };
    }

    if (sim.act === "flight") {
      // Iconic Canyon Sky-Flight framing: spread eagle wings across upper third, hanging archer centered below!
      const boostFov = p.flightBoostTimer > 0 ? 11 : 0;
      const aimZoom = p.aiming || p.drawing ? -8 : 0;
      const posX = p.flightX + p.harnessSwayX * 0.35;
      const posY = p.flightY - 1.35;
      const posZ = p.flightZ - 9.2;
      return {
        posX,
        posY,
        posZ,
        lookX: p.flightX + Math.sin(p.yaw) * 28,
        lookY: p.flightY - 2.1 - Math.sin(p.pitch) * 16,
        lookZ: p.flightZ + 38,
        fov: 60 + boostFov + aimZoom
      };
    }

    // Third-person heroic over-right-shoulder ground camera (valley, forest, crag)
    // Zoom tightly ONLY on explicit Focus Aim (RMB / C) so quick bow shots never cause bouncy camera jerks!
    const focusZoom = p.aiming;
    const dist = focusZoom ? 2.95 : sim.act === "crag" ? 4.4 : 4.35;
    const shoulder = focusZoom ? 0.64 : p.drawing ? 0.36 : 0.24;
    const height = focusZoom ? 1.78 : 1.94;
    const sinY = Math.sin(p.yaw);
    const cosY = Math.cos(p.yaw);

    // True right-handed screen-RIGHT vector: cross(Forward(sinY,0,cosY), Up(0,1,0)) = (-cosY, 0, sinY)
    const rightX = -cosY;
    const rightZ = sinY;

    let camX = p.x - sinY * dist + rightX * shoulder;
    let camZ = p.z - cosY * dist + rightZ * shoulder;
    [camX, camZ] = pullCameraClearOfObstacles(sim, p.x, p.z, camX, camZ);
    let camY = p.y + height + Math.sin(p.pitch) * dist * 0.65;

    // Camera ground clearance (never clip below terrain)
    const groundAtCam = terrainHeight(sim.act, camX, camZ);
    camY = Math.max(camY, groundAtCam + 0.85);

    const lookDist = focusZoom ? 24 : 18;
    const lookX = p.x + sinY * lookDist + rightX * (focusZoom ? 0.26 : 0.08);
    const lookY = p.y + (focusZoom ? 1.52 : 1.72) - Math.sin(p.pitch) * lookDist * 0.55;
    const lookZ = p.z + cosY * lookDist + rightZ * (focusZoom ? 0.26 : 0.08);

    const sprintFov = p.speedPlanar > 8.5 ? 5.0 : 0;
    const drawSqueeze = !focusZoom && p.drawing ? -2.5 * p.drawCharge : 0;
    return {
      posX: camX,
      posY: camY,
      posZ: camZ,
      lookX,
      lookY,
      lookZ,
      fov: (focusZoom ? 42 : 52) + sprintFov + drawSqueeze
    };
  }
}

export function shownOf(sim: EmberbowSim, cam: CameraPose): PresentedState {
  const p = sim.player;
  return {
    act: sim.act,
    t: sim.t,
    playerX: p.x,
    playerY: p.y,
    playerZ: p.z,
    playerYaw: p.yaw,
    playerBodyYaw: p.bodyYaw,
    stridePhase: p.stridePhase,
    drawCharge: p.drawCharge,
    flightX: p.flightX,
    flightY: p.flightY,
    flightZ: p.flightZ,
    flightBank: p.flightBank,
    harnessSwayX: p.harnessSwayX,
    harnessSwayZ: p.harnessSwayZ,
    bossX: sim.boss.x,
    bossY: sim.boss.y,
    bossZ: sim.boss.z,
    bossYaw: sim.boss.yaw,
    camera: { ...cam }
  };
}

export function blendShown(a: PresentedState, b: PresentedState, t: number): PresentedState {
  if (a.act !== b.act) return b;
  return {
    act: b.act,
    t: mixNumber(a.t, b.t, t),
    playerX: mixNumber(a.playerX, b.playerX, t),
    playerY: mixNumber(a.playerY, b.playerY, t),
    playerZ: mixNumber(a.playerZ, b.playerZ, t),
    playerYaw: mixAngle(a.playerYaw, b.playerYaw, t),
    playerBodyYaw: mixAngle(a.playerBodyYaw, b.playerBodyYaw, t),
    stridePhase: mixNumber(a.stridePhase, b.stridePhase, t),
    drawCharge: mixNumber(a.drawCharge, b.drawCharge, t),
    flightX: mixNumber(a.flightX, b.flightX, t),
    flightY: mixNumber(a.flightY, b.flightY, t),
    flightZ: mixNumber(a.flightZ, b.flightZ, t),
    flightBank: mixNumber(a.flightBank, b.flightBank, t),
    harnessSwayX: mixNumber(a.harnessSwayX, b.harnessSwayX, t),
    harnessSwayZ: mixNumber(a.harnessSwayZ, b.harnessSwayZ, t),
    bossX: mixNumber(a.bossX, b.bossX, t),
    bossY: mixNumber(a.bossY, b.bossY, t),
    bossZ: mixNumber(a.bossZ, b.bossZ, t),
    bossYaw: mixAngle(a.bossYaw, b.bossYaw, t),
    camera: {
      posX: mixNumber(a.camera.posX, b.camera.posX, t),
      posY: mixNumber(a.camera.posY, b.camera.posY, t),
      posZ: mixNumber(a.camera.posZ, b.camera.posZ, t),
      lookX: mixNumber(a.camera.lookX, b.camera.lookX, t),
      lookY: mixNumber(a.camera.lookY, b.camera.lookY, t),
      lookZ: mixNumber(a.camera.lookZ, b.camera.lookZ, t),
      fov: mixNumber(a.camera.fov, b.camera.fov, t)
    }
  };
}

export function createEmberbowPresenter(capture: () => PresentedState): SnapshotInterpolator<PresentedState> {
  return createSnapshotInterpolator<PresentedState>({
    snapshot: capture,
    blend: blendShown,
    snap: (prev, next) =>
      prev.act !== next.act ||
      Math.hypot(next.playerX - prev.playerX, next.playerZ - prev.playerZ) > 12 ||
      Math.abs(next.flightZ - prev.flightZ) > 30
  });
}
