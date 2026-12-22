/**
 * Aura Hoops 3D — Aura3D 6.4.1 Arena Lighting, Acoustics, Motion Matching & Sync Pack.
 *
 * Wires genuine Aura3D 6.4.1 subsystems:
 * - `animation.motionMatching` (player dribble / crossover / defensive-cut inertialization blending)
 * - `shadows.vsm` (6-level directional Virtual Shadow Map clipmap + live camera snapping)
 * - `lights.area` (analytic Heitz LTC overhead arena jumbotron / court rectangular area lights)
 * - `text.gpu` (Slug layout + `reshape()` driving a forward-facing shared-atlas SDF `text3D` shot clock)
 * - `audio.acoustics` (indoor hardwood gymnasium ray-traced acoustics + Eyring RT60)
 * - `net.room` + `net.predict` (100% offline local loopback ghost/versus rollback sync)
 */
import {
  animation,
  audio,
  game,
  lights,
  material,
  net,
  primitives,
  shadows,
  text,
  text3D,
  type AuraRuntimeNodeHandle,
  type AuraVec3
} from "@aura3d/engine";

/* ========================================================================== */
/* 1. Scene Nodes: `shadows.vsm`, `lights.area`, `text.gpu` Shot Clock        */
/* ========================================================================== */

export const HOOPS_SHOT_CLOCK_ID = "hoops-v64-shot-clock";

type VsmBuilder = ReturnType<typeof shadows.vsm>;
type VsmController = ReturnType<VsmBuilder["createController"]>;
type GpuTextBuilder = ReturnType<typeof text.gpu>;

let activeHoopsVsm: {
  readonly builder: VsmBuilder;
  readonly controller: VsmController;
  readonly sunDirection: readonly [number, number, number];
} | null = null;

let activeShotClockGpuText: GpuTextBuilder | null = null;

export function buildHoopsV64SceneNodes(venueId: string, boardZ: number, boardTopY: number): any[] {
  const sunDirection: readonly [number, number, number] =
    venueId === "venice"
      ? [-0.52, 0.74, 0.42]
      : venueId === "athens"
        ? [0.46, 0.82, 0.34]
        : [0.28, 0.88, 0.38];

  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: `hoops-${venueId}-vsm`,
    sunDirection: [sunDirection[0], sunDirection[1], sunDirection[2]],
    intensity: 0.38,
    poolProfile: "desktop"
  });
  activeHoopsVsm = {
    builder: vsm,
    controller: vsm.createController(),
    sunDirection
  };

  // Analytic rectangular overhead arena jumbotron / court area lights (`lights.area`)
  const warmBankColor = venueId === "orbit" ? "#d6ecff" : venueId === "shanghai" ? "#ffe4c8" : "#fff1d9";
  const coolBankColor = venueId === "manila" ? "#ffebd2" : "#eaf3ff";
  const areaLeft = lights.area({
    name: `hoops-${venueId}-area-l`,
    shape: "rect",
    color: warmBankColor,
    intensity: 2.2,
    size: [5.2, 2.2],
    position: [-3.4, 8.6, 4.2],
    direction: [0.08, -0.98, -0.14],
    up: [0, 0, -1]
  });
  const areaRight = lights.area({
    name: `hoops-${venueId}-area-r`,
    shape: "rect",
    color: coolBankColor,
    intensity: 2.0,
    size: [5.2, 2.2],
    position: [3.4, 8.6, 4.2],
    direction: [-0.08, -0.98, -0.14],
    up: [0, 0, -1]
  });

  // Grounded pro-arena above-backboard shot-clock housing (seated solidly on top of backboard at boardTopY)
  const housingY = boardTopY + 0.24;
  const housingMat = material.pbr({ color: "#141821", roughness: 0.34, metallic: 0.72 });
  const housingNode = primitives
    .box({
      name: "hoops-v64-shot-clock-housing",
      size: [1.38, 0.44, 0.16],
      material: housingMat,
      castShadow: false,
      receiveShadow: true
    })
    .position(0, housingY, boardZ - 0.04);

  const trimNode = primitives
    .box({
      name: "hoops-v64-shot-clock-trim",
      size: [1.44, 0.04, 0.18],
      material: material.emissive({ color: "#3d1206", emissive: "#ff5a2a", emissiveIntensity: 1.15, practical: true }),
      castShadow: false,
      receiveShadow: false
    })
    .position(0, housingY + 0.23, boardZ - 0.03);

  // WebGPU-safe text.gpu Slug layout + forward-facing (+Z toward court camera) shared-atlas SDF text3D readout
  const readoutPos: AuraVec3 = [0, housingY - 0.02, boardZ + 0.058];
  const initialReadout = "24  0-0";
  const gpuText = text.gpu({
    content: initialReadout,
    backend: "slug",
    size: 0.28,
    color: "#ff6b35",
    outlineColor: "#140603",
    align: "center",
    tabular: true,
    position: readoutPos
  });
  activeShotClockGpuText = gpuText;

  const readoutNode = text3D(gpuText.layout.content, {
    name: HOOPS_SHOT_CLOCK_ID,
    backend: "sdf",
    sdfGlyphAtlas: "shared",
    sdfOcclusion: "show",
    size: 0.26,
    depth: 0.015,
    material: material.emissive({
      name: "hoops-v64-shot-clock-mat",
      color: "#ff6b35",
      emissive: "#ff6b35",
      emissiveIntensity: 1.35,
      practical: true
    }),
    castShadow: false
  })
    .position(readoutPos[0], readoutPos[1], readoutPos[2])
    .runtime(game.runtimeNode(HOOPS_SHOT_CLOCK_ID, { tags: ["scoreboard", "text3d", "v64"] }));

  return [vsm, areaLeft, areaRight, housingNode, trimNode, readoutNode];
}

export function snapHoopsVsm(cameraPosition: AuraVec3): void {
  if (!activeHoopsVsm) return;
  activeHoopsVsm.builder.snapOrigin(cameraPosition, 0);
  activeHoopsVsm.controller.update({
    cameraPosition: [cameraPosition[0], cameraPosition[1], cameraPosition[2]],
    sunDirection: [
      activeHoopsVsm.sunDirection[0],
      activeHoopsVsm.sunDirection[1],
      activeHoopsVsm.sunDirection[2]
    ]
  });
}

/* ========================================================================== */
/* 2. Hardwood Gymnasium Acoustics (`audio.acoustics`)                        */
/* ========================================================================== */

export interface HoopsAcousticsSnapshot {
  readonly rt60Seconds: number;
  readonly occlusionGain: number;
  readonly cutoffHz: number;
  readonly earlyReflectionCount: number;
}

function createGymAcoustics() {
  const acoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 32,
    maxBounces: 3,
    walls: [
      { id: "hardwood-floor", center: [0, 0, 4.2], normal: [0, 1, 0], widthMeters: 16, heightMeters: 14, material: "wood" },
      { id: "tempered-backboard", center: [0, 3.35, -0.35], normal: [0, 0, 1], widthMeters: 1.85, heightMeters: 1.12, material: "glass" },
      { id: "baseline-wall", center: [0, 4.0, -4.5], normal: [0, 0, 1], widthMeters: 18, heightMeters: 8.5, material: "concrete" },
      { id: "left-bleacher", center: [-9.2, 3.6, 4.2], normal: [1, 0, 0], widthMeters: 16, heightMeters: 7.5, material: "wood" },
      { id: "right-bleacher", center: [9.2, 3.6, 4.2], normal: [-1, 0, 0], widthMeters: 16, heightMeters: 7.5, material: "wood" },
      { id: "arena-ceiling", center: [0, 10.5, 4.2], normal: [0, -1, 0], widthMeters: 18, heightMeters: 16, material: "metal" }
    ]
  });

  const eyring = acoustics.computeEyringRt60({
    volumeM3: 2450,
    surfaces: [
      { areaM2: 260, material: "wood" },
      { areaM2: 320, material: "concrete" },
      { areaM2: 240, material: "metal" },
      { areaM2: 18, material: "glass" }
    ]
  });

  let last: HoopsAcousticsSnapshot = {
    rt60Seconds: eyring.rt60MidSeconds,
    occlusionGain: 1,
    cutoffHz: 15000,
    earlyReflectionCount: 0
  };

  return {
    sample(sourcePos: readonly [number, number, number], listenerPos: readonly [number, number, number], impactBurst = false): HoopsAcousticsSnapshot {
      const direct = acoustics.traceDirectPath(sourcePos, listenerPos);
      let earlyCount = last.earlyReflectionCount;
      if (impactBurst) {
        const ir = acoustics.traceImpulseResponse(sourcePos, listenerPos, { rayCount: 24, maxBounces: 2 });
        earlyCount = ir.earlyReflections.length;
      }
      last = {
        rt60Seconds: eyring.rt60MidSeconds,
        occlusionGain: Math.max(0.28, Math.min(1, direct.combinedBands[1])),
        cutoffHz: direct.cutoffHz,
        earlyReflectionCount: earlyCount
      };
      return last;
    },
    last() {
      return last;
    }
  };
}

/* ========================================================================== */
/* 3. Motion Matching + Shot-Clock Reshape + Offline Loopback Rollback Sync   */
/* ========================================================================== */

function buildBasketballMotionDatabase() {
  // 4 basketball footwork clips x 24 frames = 96 frames @ 60 Hz (27-D feature vectors)
  // 0: triple-threat idle, 1: dribble jog, 2: crossover cut, 3: fast-break sprint
  const clipVels: readonly (readonly [number, number])[] = [
    [0, 0],
    [0, -3.4],
    [3.8, -2.4],
    [0, -6.6]
  ];
  const framesPerClip = 24;
  const frameCount = clipVels.length * framesPerClip;
  const features = new Float32Array(frameCount * 27);
  const frameClipIndices = new Int32Array(frameCount);
  const frameTimes = new Float32Array(frameCount);
  const sampleRate = 60;
  const horizons = [0.2, 0.4, 0.6] as const;

  let idx = 0;
  for (let c = 0; c < clipVels.length; c += 1) {
    const [vx, vz] = clipVels[c]!;
    const spd = Math.hypot(vx, vz);
    const stride = c === 0 ? 0.04 : c === 3 ? 0.44 : 0.28;
    for (let f = 0; f < framesPerClip; f += 1) {
      const phase = (f / framesPerClip) * Math.PI * 2;
      const base = idx * 27;
      features[base + 0] = -0.16 + Math.sin(phase) * (c === 2 ? 0.26 : 0.08);
      features[base + 1] = Math.max(0, Math.sin(phase)) * (c === 0 ? 0.01 : 0.14);
      features[base + 2] = Math.sin(phase) * stride;
      features[base + 3] = 0.16 - Math.sin(phase) * (c === 2 ? 0.26 : 0.08);
      features[base + 4] = Math.max(0, -Math.sin(phase)) * (c === 0 ? 0.01 : 0.14);
      features[base + 5] = -Math.sin(phase) * stride;
      features[base + 6] = vx * 0.55;
      features[base + 7] = 0;
      features[base + 8] = vz * 0.55 + Math.cos(phase) * stride * 4;
      features[base + 9] = vx * 0.55;
      features[base + 10] = 0;
      features[base + 11] = vz * 0.55 - Math.cos(phase) * stride * 4;
      features[base + 12] = vx;
      features[base + 13] = Math.abs(Math.sin(phase)) * 0.09;
      features[base + 14] = vz;
      for (let h = 0; h < 3; h += 1) {
        features[base + 15 + h * 2] = vx * horizons[h]!;
        features[base + 16 + h * 2] = vz * horizons[h]!;
      }
      const dx = spd > 0.01 ? vx / spd : 0;
      const dz = spd > 0.01 ? vz / spd : -1;
      for (let h = 0; h < 3; h += 1) {
        features[base + 21 + h * 2] = dx;
        features[base + 22 + h * 2] = dz;
      }
      frameClipIndices[idx] = c;
      frameTimes[idx] = f / sampleRate;
      idx += 1;
    }
  }
  return { features, frameCount, sampleRate, frameClipIndices, frameTimes };
}

export interface HoopsAthleteMotionInput {
  readonly nodeId: string;
  readonly vx: number;
  readonly vz: number;
  readonly yaw: number;
}

export class HoopsV64Runtime {
  private readonly matchers = new Map<string, ReturnType<typeof animation.motionMatching>>();
  private readonly motionDb = buildBasketballMotionDatabase();
  private readonly gymAcoustics = createGymAcoustics();
  private readonly loopbackPair: ReturnType<typeof net.createLoopbackPair>;
  private readonly roomA: ReturnType<typeof net.room>;
  private readonly roomB: ReturnType<typeof net.room>;
  private readonly predictA: ReturnType<typeof net.predict>;
  private readonly predictB: ReturnType<typeof net.predict>;
  private shotClockHandle: AuraRuntimeNodeHandle | undefined;
  private lastShotClockText = "";
  private lastShotClockWidth = 0;
  private rollbackAccumMs = 0;

  constructor() {
    this.loopbackPair = net.createLoopbackPair("hoops-home-local", "hoops-away-local", {
      oneWayLatencyMs: 0,
      jitterMs: 0,
      packetLossRate: 0
    });
    this.roomA = net.room({ roomId: "aura-hoops-local", transport: this.loopbackPair.a, tickRate: 60 });
    this.roomB = net.room({ roomId: "aura-hoops-local", transport: this.loopbackPair.b, tickRate: 60 });

    const init = new Int32Array([
      net.fixed.fromFloat(0),
      net.fixed.fromFloat(6.2),
      net.fixed.fromFloat(0),
      net.fixed.fromFloat(3.8)
    ]);
    const stepFn = (state: Int32Array, inputs: readonly number[], _frame: number) => {
      const a = inputs[0] ?? 0;
      const b = inputs[1] ?? 0;
      const d = net.fixed.fromFloat(0.085);
      if (a & 1) state[0] = state[0]! - d;
      if (a & 2) state[0] = state[0]! + d;
      if (a & 4) state[1] = state[1]! - d;
      if (a & 8) state[1] = state[1]! + d;
      if (b & 1) state[2] = state[2]! - d;
      if (b & 2) state[2] = state[2]! + d;
      if (b & 4) state[3] = state[3]! - d;
      if (b & 8) state[3] = state[3]! + d;
    };

    this.predictA = net.predict({
      mode: "rollback",
      playerCount: 2,
      localPlayerIndex: 0,
      initialState: new Int32Array(init),
      stepFn,
      transport: this.loopbackPair.a,
      remotePeerIds: { 1: "hoops-away-local" },
      maxRollbackFrames: 8,
      inputDelay: 0
    });
    this.predictB = net.predict({
      mode: "rollback",
      playerCount: 2,
      localPlayerIndex: 1,
      initialState: new Int32Array(init),
      stepFn,
      transport: this.loopbackPair.b,
      remotePeerIds: { 0: "hoops-home-local" },
      maxRollbackFrames: 8,
      inputDelay: 0
    });
  }

  bindSceneHandles(app: { nodes: { get(id: string): AuraRuntimeNodeHandle | undefined } }): void {
    this.shotClockHandle = app.nodes.get(HOOPS_SHOT_CLOCK_ID);
    this.lastShotClockText = "";
  }

  updateShotClock(shotClockSeconds: number, homeScore: number, awayScore: number, labMode: boolean): void {
    const clk = String(Math.max(0, Math.min(24, Math.ceil(shotClockSeconds)))).padStart(2, "0");
    const next = labMode ? `LAB  ${homeScore}` : `${clk}  ${homeScore}-${awayScore}`;
    if (next === this.lastShotClockText) return;
    this.lastShotClockText = next;
    if (activeShotClockGpuText) {
      const reshaped = activeShotClockGpuText.reshape(next);
      this.lastShotClockWidth = reshaped.width;
    }
    try {
      this.shotClockHandle?.setText?.(next);
    } catch {
      /* fallback on stub scene */
    }
  }

  stepMotionMatching(athletes: readonly HoopsAthleteMotionInput[], dt: number): void {
    const safeDt = Math.max(1 / 240, Math.min(0.05, dt));
    for (const a of athletes) {
      let mm = this.matchers.get(a.nodeId);
      if (!mm) {
        mm = animation.motionMatching(`hoops-${a.nodeId}`, {
          database: this.motionDb,
          blendMode: "inertialization",
          searchInterval: 0.08,
          halfLife: 0.12
        });
        this.matchers.set(a.nodeId, mm);
      }
      mm.update({
        dt: safeDt,
        desiredVelX: a.vx,
        desiredVelZ: a.vz,
        desiredYaw: a.yaw
      });
    }
  }

  sampleAcoustics(
    ballPos: readonly [number, number, number],
    listenerPos: readonly [number, number, number],
    impactBurst = false
  ): HoopsAcousticsSnapshot {
    return this.gymAcoustics.sample(ballPos, listenerPos, impactBurst);
  }

  stepRollback(homeBits: number, awayBits: number, dt: number, nowMs: number): void {
    const dtMs = Math.max(0, Math.min(100, dt * 1000));
    this.rollbackAccumMs += dtMs;
    const stepMs = 1000 / 60;
    let steps = 0;
    while (this.rollbackAccumMs >= stepMs && steps < 3) {
      this.rollbackAccumMs -= stepMs;
      if (this.predictA.canAdvance()) this.predictA.advanceFrame(homeBits, nowMs);
      if (this.predictB.canAdvance()) this.predictB.advanceFrame(awayBits, nowMs);
      this.loopbackPair.network.advance(stepMs);
      steps += 1;
    }
  }

  telemetry() {
    const stats = this.predictA.getStats();
    return {
      motionMatchedAthletes: this.matchers.size,
      acoustics: this.gymAcoustics.last(),
      shotClock: {
        text: this.lastShotClockText || (activeShotClockGpuText?.layout.content ?? ""),
        layoutWidth: Number(this.lastShotClockWidth.toFixed(3))
      },
      rollbackFrame: stats.currentFrame,
      rollbackConfirmedFrame: stats.confirmedFrame,
      rollbackVerifiedChecksums: stats.verifiedChecksumCount,
      rollbackDesyncs: stats.desyncCount
    };
  }

  dispose(): void {
    this.predictA.close();
    this.predictB.close();
    this.roomA.close();
    this.roomB.close();
  }
}
