/**
 * IRON CROWN — Aura3D 6.4.1 Combat Realism, VSM & Offline Rollback Sync Module.
 *
 * Wires genuine Aura3D 6.4.1 subsystems without altering Idol fighter skins or adding halos:
 * - `animation.motionMatching` (P1 & P2 combat stance/footwork inertialization blending)
 * - `animation.faceRig` (ARKit-52 expressive battle grimace, guard focus, hit-recoil & victory rig)
 * - `material.realisticEye` (recessed sentinel champion bust eyeballs — zero floating spheres)
 * - `material.hairKajiyaKay` (anisotropic horsehair centurion helmet plumes on arena sentinel busts)
 * - `material.velvet` (royal crimson throne drapes & ceremonial arena standards)
 * - `material.wearLayer` (scuffed colosseum combat-ring stone perimeter & plinth curbs)
 * - `shadows.vsm` (6-level directional Virtual Shadow Map clipmap + live camera origin snapping)
 * - `net.room` + `net.predict` (100% offline local loopback rollback frame sync via `net.createLoopbackPair`)
 */
import {
  animation,
  group,
  material,
  net,
  primitives,
  shadows,
  type AuraSceneNode,
  type AuraVec3
} from "@aura3d/engine";
import type { FighterClip } from "./fighters";
import type { Intent } from "./ai";
import type { IronStage } from "./stages";

/* ========================================================================== */
/* 1. Scene Nodes: Sentinel Busts (Eye + Hair), Velvet Standards, Scuffed     */
/*    Stone Ring Curbs & Directional Virtual Shadow Map (`shadows.vsm`)       */
/* ========================================================================== */

type VsmBuilder = ReturnType<typeof shadows.vsm>;
type VsmController = ReturnType<VsmBuilder["createController"]>;

let activeVsm: {
  readonly builder: VsmBuilder;
  readonly controller: VsmController;
  readonly sunDirection: readonly [number, number, number];
} | null = null;

function buildChampionSentinelBust(
  id: string,
  pos: readonly [number, number, number],
  yaw: number,
  irisColor: string,
  plumeRoot: string,
  plumeTip: string
): AuraSceneNode {
  const scuffedPlinthMat = material.wearLayer(
    material.pbr({ color: "#2d2a36", roughness: 0.58, metallic: 0.08 }),
    {
      kind: "scuff",
      amount: 0.52,
      scale: 3.8,
      baseColor: "#2a2733",
      color: "#696173",
      baseRoughness: 0.54,
      baseMetallic: 0.08
    }
  );
  const bronzeMat = material.pbr({ color: "#8c693a", roughness: 0.36, metallic: 0.82 });
  const marbleMat = material.pbr({ color: "#c9beab", roughness: 0.48, metallic: 0.02 });
  const helmMat = material.pbr({ color: "#24222c", roughness: 0.32, metallic: 0.78 });
  const eyeMat = material.realisticEye({
    irisColor,
    limbusColor: "#17110d",
    scleraColor: "#ebe4d6",
    pupilDilation: 0.34,
    irisDepthMm: 0.72,
    tearWetness: 0.45
  });
  const plumeMat = material.hairKajiyaKay({
    rootColor: plumeRoot,
    tipColor: plumeTip,
    secondaryTint: "#d9a441",
    primaryShift: -0.08,
    secondaryShift: 0.08,
    strandRoughness: 0.38
  });

  return group(id, [
    // Grounded stepped obsidian/scuffed-stone plinth (base flush at y = 0)
    primitives.box({ name: `${id}-base`, material: scuffedPlinthMat, castShadow: true, receiveShadow: true })
      .position(0, 0.08, 0)
      .scale([0.66, 0.16, 0.66])
      .toJSON(),
    primitives.cylinder({ name: `${id}-shaft`, material: scuffedPlinthMat, castShadow: true, receiveShadow: true })
      .position(0, 0.52, 0)
      .scale([0.44, 0.72, 0.44])
      .toJSON(),
    primitives.box({ name: `${id}-cap`, material: bronzeMat, castShadow: true, receiveShadow: true })
      .position(0, 0.91, 0)
      .scale([0.56, 0.06, 0.56])
      .toJSON(),
    // Armored champion torso & neck seated solidly on plinth cap
    primitives.box({ name: `${id}-shoulders`, material: bronzeMat, castShadow: true, receiveShadow: true })
      .position(0, 1.09, 0)
      .scale([0.48, 0.28, 0.26])
      .toJSON(),
    primitives.cylinder({ name: `${id}-neck`, material: marbleMat, castShadow: false, receiveShadow: true })
      .position(0, 1.28, 0)
      .scale([0.14, 0.14, 0.14])
      .toJSON(),
    // Sculpted head + open-face centurion helmet brow framing recessed orbital sockets
    primitives.sphere({ name: `${id}-head`, size: 0.145, material: marbleMat, castShadow: true, receiveShadow: true })
      .position(0, 1.44, 0)
      .scale([0.92, 1.06, 0.96])
      .toJSON(),
    primitives.sphere({ name: `${id}-helm-dome`, size: 0.158, material: helmMat, castShadow: true, receiveShadow: true })
      .position(0, 1.48, -0.015)
      .scale([0.98, 0.96, 1.02])
      .toJSON(),
    primitives.box({ name: `${id}-helm-brow`, material: bronzeMat, castShadow: false, receiveShadow: true })
      .position(0, 1.495, 0.125)
      .scale([0.23, 0.036, 0.05])
      .toJSON(),
    primitives.box({ name: `${id}-helm-cheek-l`, material: helmMat, castShadow: false, receiveShadow: true })
      .position(-0.115, 1.39, 0.06)
      .scale([0.04, 0.14, 0.11])
      .toJSON(),
    primitives.box({ name: `${id}-helm-cheek-r`, material: helmMat, castShadow: false, receiveShadow: true })
      .position(0.115, 1.39, 0.06)
      .scale([0.04, 0.14, 0.11])
      .toJSON(),
    // Recessed realistic eyes nested directly inside the orbital brow sockets (zero floating)
    primitives.sphere({ name: `${id}-eye-l`, size: 0.022, material: eyeMat, castShadow: false, receiveShadow: false })
      .position(-0.048, 1.452, 0.118)
      .toJSON(),
    primitives.sphere({ name: `${id}-eye-r`, size: 0.022, material: eyeMat, castShadow: false, receiveShadow: false })
      .position(0.048, 1.452, 0.118)
      .toJSON(),
    // Anisotropic Kajiya-Kay horsehair helmet crest plume anchored cleanly on the helm crown
    primitives.box({ name: `${id}-plume-holder`, material: bronzeMat, castShadow: false, receiveShadow: true })
      .position(0, 1.635, -0.02)
      .scale([0.04, 0.04, 0.24])
      .toJSON(),
    primitives.sphere({ name: `${id}-plume-crest`, size: 0.13, material: plumeMat, castShadow: true, receiveShadow: true })
      .position(0, 1.72, -0.03)
      .scale([0.36, 0.92, 1.65])
      .toJSON(),
    primitives.sphere({ name: `${id}-plume-tail`, size: 0.1, material: plumeMat, castShadow: true, receiveShadow: true })
      .position(0, 1.56, -0.2)
      .scale([0.38, 1.38, 0.56])
      .toJSON()
  ])
    .position(pos[0], pos[1], pos[2])
    .rotate(0, yaw, 0)
    .toJSON();
}

function buildRoyalVelvetStandard(
  id: string,
  pos: readonly [number, number, number],
  yaw: number,
  color: string,
  sheenColor: string
): AuraSceneNode {
  const velvetMat = material.velvet({
    color,
    sheenColor,
    fuzzRoughness: 0.42,
    subsurface: 0.18,
    sheenWeight: 0.86,
    baseRoughness: 0.85
  });
  const poleMat = material.pbr({ color: "#b68635", roughness: 0.3, metallic: 0.84 });
  const baseMat = material.wearLayer(
    material.pbr({ color: "#22202a", roughness: 0.56, metallic: 0.12 }),
    {
      kind: "scuff",
      amount: 0.44,
      scale: 4.2,
      baseColor: "#22202a",
      color: "#575066",
      baseRoughness: 0.56,
      baseMetallic: 0.12
    }
  );
  return group(id, [
    primitives.cylinder({ name: `${id}-base`, material: baseMat, castShadow: true, receiveShadow: true })
      .position(0, 0.08, 0)
      .scale([0.34, 0.16, 0.34])
      .toJSON(),
    primitives.cylinder({ name: `${id}-pole`, material: poleMat, castShadow: true, receiveShadow: true })
      .position(0, 1.55, 0)
      .scale([0.055, 2.95, 0.055])
      .toJSON(),
    primitives.box({ name: `${id}-crossbar`, material: poleMat, castShadow: false, receiveShadow: true })
      .position(0, 2.86, 0.04)
      .scale([0.84, 0.05, 0.05])
      .toJSON(),
    primitives.box({ name: `${id}-velvet-drape`, material: velvetMat, castShadow: true, receiveShadow: true })
      .position(0, 1.94, 0.055)
      .scale([0.74, 1.82, 0.036])
      .toJSON()
  ])
    .position(pos[0], pos[1], pos[2])
    .rotate(0, yaw, 0)
    .toJSON();
}

export function buildIronCrownV64Nodes(stage: IronStage, lowTier: boolean): AuraSceneNode[] {
  const sunDirection: readonly [number, number, number] =
    stage.id === "colosseum-ruins"
      ? [0.46, 0.8, 0.38]
      : stage.id === "desert-airbase"
        ? [-0.42, 0.82, 0.38]
        : [0.34, 0.85, 0.4];

  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: `ic-${stage.id}-vsm`,
    sunDirection: [sunDirection[0], sunDirection[1], sunDirection[2]],
    intensity: lowTier ? 0.28 : 0.42,
    poolProfile: lowTier ? "mobile" : "desktop"
  });
  activeVsm = {
    builder: vsm,
    controller: vsm.createController(),
    sunDirection
  };

  // Grounded scuffed colosseum ring curb stones along the back edge (y = 0.025, zero floor z-fighting)
  const scuffedRingCurbMat = material.wearLayer(
    material.pbr({ color: "#272430", roughness: 0.56, metallic: 0.08 }),
    {
      kind: "scuff",
      amount: 0.5,
      scale: 3.4,
      baseColor: "#25222d",
      color: "#5e5769",
      baseRoughness: 0.52,
      baseMetallic: 0.08
    }
  );

  const velvetColor = stage.id === "bangkok-dock" ? "#1c2d4a" : stage.id === "himalayan-monastery" ? "#6d1e1b" : "#680e1c";
  const velvetSheen = stage.id === "bangkok-dock" ? "#4e7db8" : "#d94a59";

  return [
    vsm.toJSON(),
    // Two grounded Royal Champion Sentinel Busts flanking the arena mid-ground (realisticEye + hairKajiyaKay + wearLayer)
    buildChampionSentinelBust("ic-v64-sentinel-l", [-2.58, 0, -2.18], 0.28, "#c88228", "#4d0b14", "#b22232"),
    buildChampionSentinelBust("ic-v64-sentinel-r", [2.58, 0, -2.18], -0.28, "#4c8ec9", "#1d1a2c", "#5d4a88"),
    // Royal velvet standards flanking the throne / rear vista
    buildRoyalVelvetStandard("ic-v64-velvet-std-l", [-1.36, 0, -3.28], 0.14, velvetColor, velvetSheen),
    buildRoyalVelvetStandard("ic-v64-velvet-std-r", [1.36, 0, -3.28], -0.14, velvetColor, velvetSheen),
    // Scuffed stone combat-ring rear boundary curbs (seated directly on y = 0)
    primitives.box({ name: "ic-v64-ring-curb-back", material: scuffedRingCurbMat, castShadow: false, receiveShadow: true })
      .position(0, 0.025, -1.26)
      .scale([7.2, 0.05, 0.22])
      .toJSON(),
    primitives.box({ name: "ic-v64-ring-curb-l", material: scuffedRingCurbMat, castShadow: false, receiveShadow: true })
      .position(-4.45, 0.025, -0.32)
      .scale([0.24, 0.05, 1.9])
      .toJSON(),
    primitives.box({ name: "ic-v64-ring-curb-r", material: scuffedRingCurbMat, castShadow: false, receiveShadow: true })
      .position(4.45, 0.025, -0.32)
      .scale([0.24, 0.05, 1.9])
      .toJSON()
  ];
}

export function snapIronCrownVsm(cameraPosition: AuraVec3): void {
  if (!activeVsm) return;
  activeVsm.builder.snapOrigin(cameraPosition, 0);
  activeVsm.controller.update({
    cameraPosition: [cameraPosition[0], cameraPosition[1], cameraPosition[2]],
    sunDirection: [activeVsm.sunDirection[0], activeVsm.sunDirection[1], activeVsm.sunDirection[2]]
  });
}

/* ========================================================================== */
/* 2. Motion Matching + ARKit-52 Face Rig + Offline Loopback Rollback Sync    */
/* ========================================================================== */

export interface FighterV64MotionResult {
  readonly clipIndex: number;
  readonly clipTime: number;
  readonly switched: boolean;
  readonly stanceLeanX: number;
  readonly headPitchAccent: number;
  readonly headYawAccent: number;
  readonly jawOpen: number;
  readonly browFrown: number;
}

export interface IronCrownV64Telemetry {
  readonly rollbackFrame: number;
  readonly rollbackConfirmedFrame: number;
  readonly rollbackVerifiedChecksums: number;
  readonly rollbackDesyncs: number;
  readonly p1ClipIndex: number;
  readonly p2ClipIndex: number;
  readonly p1JawOpen: number;
  readonly p2JawOpen: number;
}

function buildCombatMotionDatabase() {
  // 4 combat footwork clips x 24 frames = 96 frames @ 60 Hz (27-D feature vectors)
  // Clip 0: idle stance, Clip 1: forward pressure walk, Clip 2: retreat walk, Clip 3: dash burst
  const clipSpeeds = [0, 3.2, -2.5, 7.6] as const;
  const framesPerClip = 24;
  const frameCount = clipSpeeds.length * framesPerClip;
  const features = new Float32Array(frameCount * 27);
  const frameClipIndices = new Int32Array(frameCount);
  const frameTimes = new Float32Array(frameCount);
  const sampleRate = 60;
  const horizons = [0.2, 0.4, 0.6] as const;

  let idx = 0;
  for (let c = 0; c < clipSpeeds.length; c += 1) {
    const vx = clipSpeeds[c]!;
    const cadence = c === 0 ? 1.5 : c === 3 ? 11.0 : 6.2;
    for (let f = 0; f < framesPerClip; f += 1) {
      const t = f / sampleRate;
      const phase = (f / framesPerClip) * Math.PI * 2;
      const base = idx * 27;
      // Left/right foot positions (0..5)
      features[base + 0] = -0.18 + Math.sin(phase) * (c === 0 ? 0.02 : 0.24);
      features[base + 1] = Math.max(0, Math.sin(phase)) * (c === 0 ? 0.01 : 0.11);
      features[base + 2] = -0.12;
      features[base + 3] = 0.18 - Math.sin(phase) * (c === 0 ? 0.02 : 0.24);
      features[base + 4] = Math.max(0, -Math.sin(phase)) * (c === 0 ? 0.01 : 0.11);
      features[base + 5] = 0.12;
      // Left/right foot velocities (6..11)
      features[base + 6] = Math.cos(phase) * cadence * 0.18 + vx * 0.5;
      features[base + 7] = 0;
      features[base + 8] = 0;
      features[base + 9] = -Math.cos(phase) * cadence * 0.18 + vx * 0.5;
      features[base + 10] = 0;
      features[base + 11] = 0;
      // Hips velocity (12..14)
      features[base + 12] = vx;
      features[base + 13] = Math.sin(phase * 2) * 0.06;
      features[base + 14] = 0;
      // Future trajectory positions (15..20: 3 horizons x XZ)
      for (let h = 0; h < 3; h += 1) {
        features[base + 15 + h * 2] = vx * horizons[h]!;
        features[base + 16 + h * 2] = 0;
      }
      // Future trajectory directions (21..26: 3 horizons x XZ)
      const dirX = vx >= 0 ? 1 : -1;
      for (let h = 0; h < 3; h += 1) {
        features[base + 21 + h * 2] = dirX;
        features[base + 22 + h * 2] = 0;
      }
      frameClipIndices[idx] = c;
      frameTimes[idx] = t;
      idx += 1;
    }
  }
  return { features, frameCount, sampleRate, frameClipIndices, frameTimes };
}

function encodeIntentBits(intent: Intent): number {
  let bits = 0;
  if (intent.axis < -0.15) bits |= 1 << 0;
  if (intent.axis > 0.15) bits |= 1 << 1;
  if (intent.jump) bits |= 1 << 2;
  if (intent.crouch) bits |= 1 << 3;
  if (intent.guard) bits |= 1 << 4;
  if (intent.dash < 0) bits |= 1 << 5;
  if (intent.dash > 0) bits |= 1 << 6;
  if (intent.attack === "light") bits |= 1 << 7;
  else if (intent.attack === "heavy") bits |= 1 << 8;
  else if (intent.attack === "special") bits |= 1 << 9;
  else if (intent.attack === "throw") bits |= 1 << 10;
  return bits;
}

export class IronCrownV64Runtime {
  private readonly mmP1: ReturnType<typeof animation.motionMatching>;
  private readonly mmP2: ReturnType<typeof animation.motionMatching>;
  private readonly faceP1: ReturnType<typeof animation.faceRig>;
  private readonly faceP2: ReturnType<typeof animation.faceRig>;
  private readonly loopbackPair: ReturnType<typeof net.createLoopbackPair>;
  private readonly roomA: ReturnType<typeof net.room>;
  private readonly roomB: ReturnType<typeof net.room>;
  private readonly predictA: ReturnType<typeof net.predict>;
  private readonly predictB: ReturnType<typeof net.predict>;
  private lastP1: FighterV64MotionResult = {
    clipIndex: 0, clipTime: 0, switched: false, stanceLeanX: 0, headPitchAccent: 0, headYawAccent: 0, jawOpen: 0, browFrown: 0
  };
  private lastP2: FighterV64MotionResult = {
    clipIndex: 0, clipTime: 0, switched: false, stanceLeanX: 0, headPitchAccent: 0, headYawAccent: 0, jawOpen: 0, browFrown: 0
  };
  private rollbackAccumMs = 0;

  constructor() {
    const db = buildCombatMotionDatabase();
    this.mmP1 = animation.motionMatching("iron-crown-p1", {
      database: db,
      blendMode: "inertialization",
      searchInterval: 0.08,
      halfLife: 0.12
    });
    this.mmP2 = animation.motionMatching("iron-crown-p2", {
      database: db,
      blendMode: "inertialization",
      searchInterval: 0.08,
      halfLife: 0.12
    });
    this.faceP1 = animation.faceRig("iron-crown-p1", { minCutoff: 1.5, beta: 0.05 });
    this.faceP2 = animation.faceRig("iron-crown-p2", { minCutoff: 1.5, beta: 0.05 });

    // 100% offline local loopback room + GGPO rollback predictor for local versus / replay sync
    this.loopbackPair = net.createLoopbackPair("p1-local", "p2-local", {
      oneWayLatencyMs: 0,
      jitterMs: 0,
      packetLossRate: 0
    });
    this.roomA = net.room({ roomId: "iron-crown-local", transport: this.loopbackPair.a, tickRate: 60 });
    this.roomB = net.room({ roomId: "iron-crown-local", transport: this.loopbackPair.b, tickRate: 60 });

    const initialState = new Int32Array([
      net.fixed.fromFloat(-2.2),
      net.fixed.fromFloat(2.2),
      100,
      100
    ]);
    const stepFn = (state: Int32Array, inputs: readonly number[], _frame: number) => {
      const p1In = inputs[0] ?? 0;
      const p2In = inputs[1] ?? 0;
      const stepDelta = net.fixed.fromFloat(0.055);
      const dashDelta = net.fixed.fromFloat(0.14);
      const minX = net.fixed.fromFloat(-4.2);
      const maxX = net.fixed.fromFloat(4.2);
      let x1 = state[0]!;
      let x2 = state[1]!;
      if (p1In & 1) x1 -= stepDelta;
      if (p1In & 2) x1 += stepDelta;
      if (p1In & (1 << 5)) x1 -= dashDelta;
      if (p1In & (1 << 6)) x1 += dashDelta;
      if (p2In & 1) x2 -= stepDelta;
      if (p2In & 2) x2 += stepDelta;
      if (p2In & (1 << 5)) x2 -= dashDelta;
      if (p2In & (1 << 6)) x2 += dashDelta;
      state[0] = Math.max(minX, Math.min(maxX, x1));
      state[1] = Math.max(minX, Math.min(maxX, x2));
      const dist = Math.abs(state[1]! - state[0]!);
      const strikeReach = net.fixed.fromFloat(2.1);
      if (dist < strikeReach && (p1In & (0b1111 << 7)) !== 0 && (p2In & (1 << 4)) === 0) {
        state[3] = Math.max(0, state[3]! - 1);
      }
      if (dist < strikeReach && (p2In & (0b1111 << 7)) !== 0 && (p1In & (1 << 4)) === 0) {
        state[2] = Math.max(0, state[2]! - 1);
      }
    };

    this.predictA = net.predict({
      mode: "rollback",
      playerCount: 2,
      localPlayerIndex: 0,
      initialState: new Int32Array(initialState),
      stepFn,
      transport: this.loopbackPair.a,
      remotePeerIds: { 1: "p2-local" },
      maxRollbackFrames: 8,
      inputDelay: 0
    });
    this.predictB = net.predict({
      mode: "rollback",
      playerCount: 2,
      localPlayerIndex: 1,
      initialState: new Int32Array(initialState),
      stepFn,
      transport: this.loopbackPair.b,
      remotePeerIds: { 0: "p1-local" },
      maxRollbackFrames: 8,
      inputDelay: 0
    });
  }

  private stepFighter(
    mm: ReturnType<typeof animation.motionMatching>,
    face: ReturnType<typeof animation.faceRig>,
    dt: number,
    velX: number,
    facingYaw: number,
    clip: FighterClip
  ): FighterV64MotionResult {
    const safeDt = Math.max(1 / 240, Math.min(0.05, dt));
    const step = mm.update({
      dt: safeDt,
      desiredVelX: velX,
      desiredVelZ: 0,
      desiredYaw: facingYaw
    });

    const isAttack = clip === "light" || clip === "heavy" || clip === "special" || clip === "throw";
    const isHit = clip === "hitstun" || clip === "ko";
    const isGuard = clip === "guard";
    const isWin = clip === "win";

    face.setWeight("browDownLeft", isAttack ? 0.85 : isGuard ? 0.65 : 0.22);
    face.setWeight("browDownRight", isAttack ? 0.85 : isGuard ? 0.65 : 0.22);
    face.setWeight("browInnerUp", isHit ? 0.92 : 0.05);
    face.setWeight("jawOpen", clip === "special" || clip === "heavy" ? 0.78 : isHit ? 0.64 : isAttack ? 0.36 : 0.04);
    face.setWeight("mouthSmileLeft", isWin ? 0.82 : 0);
    face.setWeight("mouthSmileRight", isWin ? 0.82 : 0);
    face.setWeight("mouthFrownLeft", isHit ? 0.75 : isGuard ? 0.28 : 0.08);
    face.setWeight("mouthFrownRight", isHit ? 0.75 : isGuard ? 0.28 : 0.08);
    face.setWeight("eyeSquintLeft", isAttack || isGuard ? 0.55 : isWin ? 0.38 : 0.12);
    face.setWeight("eyeSquintRight", isAttack || isGuard ? 0.55 : isWin ? 0.38 : 0.12);
    face.setWeight("eyeWideLeft", isHit ? 0.72 : 0);
    face.setWeight("eyeWideRight", isHit ? 0.72 : 0);
    face.step(safeDt);

    const jawOpen = face.weights[face.channelNames.indexOf("jawOpen")] ?? 0;
    const browFrown = face.weights[face.channelNames.indexOf("browDownLeft")] ?? 0;
    const headPitchAccent = (isHit ? -0.065 : isAttack ? 0.045 : isGuard ? 0.03 : 0) * (0.5 + 0.5 * Math.max(jawOpen, browFrown));
    const headYawAccent = Math.max(-0.04, Math.min(0.04, step.capsule.velX * 0.008));
    face.setHeadEuler(headYawAccent, headPitchAccent, 0);

    return {
      clipIndex: step.clipIndex,
      clipTime: step.clipTime,
      switched: step.switched,
      stanceLeanX: Math.max(-0.06, Math.min(0.06, step.capsule.velX * 0.01)),
      headPitchAccent,
      headYawAccent,
      jawOpen,
      browFrown
    };
  }

  stepFighters(
    dt: number,
    p1: { readonly velX: number; readonly facingYaw: number; readonly clip: FighterClip },
    p2: { readonly velX: number; readonly facingYaw: number; readonly clip: FighterClip }
  ): { readonly p1: FighterV64MotionResult; readonly p2: FighterV64MotionResult } {
    this.lastP1 = this.stepFighter(this.mmP1, this.faceP1, dt, p1.velX, p1.facingYaw, p1.clip);
    this.lastP2 = this.stepFighter(this.mmP2, this.faceP2, dt, p2.velX, p2.facingYaw, p2.clip);
    return { p1: this.lastP1, p2: this.lastP2 };
  }

  stepRollbackSync(p1Intent: Intent, p2Intent: Intent, dt: number, nowMs: number): void {
    const dtMs = Math.max(0, Math.min(100, dt * 1000));
    this.rollbackAccumMs += dtMs;
    const p1Bits = encodeIntentBits(p1Intent);
    const p2Bits = encodeIntentBits(p2Intent);
    const stepMs = 1000 / 60;
    let steps = 0;
    while (this.rollbackAccumMs >= stepMs && steps < 3) {
      this.rollbackAccumMs -= stepMs;
      if (this.predictA.canAdvance()) this.predictA.advanceFrame(p1Bits, nowMs);
      if (this.predictB.canAdvance()) this.predictB.advanceFrame(p2Bits, nowMs);
      this.loopbackPair.network.advance(stepMs);
      steps += 1;
    }
  }

  getFighterState(side: "p1" | "cpu"): FighterV64MotionResult {
    return side === "p1" ? this.lastP1 : this.lastP2;
  }

  telemetry(): IronCrownV64Telemetry {
    const stats = this.predictA.getStats();
    return {
      rollbackFrame: stats.currentFrame,
      rollbackConfirmedFrame: stats.confirmedFrame,
      rollbackVerifiedChecksums: stats.verifiedChecksumCount,
      rollbackDesyncs: stats.desyncCount,
      p1ClipIndex: this.lastP1.clipIndex,
      p2ClipIndex: this.lastP2.clipIndex,
      p1JawOpen: Number(this.lastP1.jawOpen.toFixed(3)),
      p2JawOpen: Number(this.lastP2.jawOpen.toFixed(3))
    };
  }

  dispose(): void {
    this.predictA.close();
    this.predictB.close();
    this.roomA.close();
    this.roomB.close();
  }
}
