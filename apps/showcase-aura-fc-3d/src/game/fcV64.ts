/**
 * Aura FC 3D — Aura3D 6.4.1 Stadium & Match Intelligence Pack.
 *
 * Wires genuine Aura3D 6.4.1 subsystems:
 * - `world.grass` (lush touchline & corner grass fringe excluding the manicured playing pitch)
 * - `animation.motionMatching` (player sprint / jog / hard-cut inertialization locomotion blending)
 * - `ai.crowdAgents` (2D ORCA off-ball teammate & defender spacing with pitch-boundary obstacles)
 * - `shadows.vsm` (6-level directional Virtual Shadow Map clipmap + live camera snapping)
 * - `text.gpu` (Slug layout + `reshape()` driving a forward-facing shared-atlas SDF `text3D` banner)
 * - `net.room` + `net.predict` (100% offline local loopback rollback sync via `net.createLoopbackPair`)
 */
import {
  ai,
  animation,
  game,
  material,
  net,
  shadows,
  text,
  text3D,
  world,
  type AuraRuntimeNodeHandle,
  type AuraVec3
} from "@aura3d/engine";
import { PITCH_HX, PITCH_HZ } from "./dims";
import type { PlayerCommand, PlayerState, UserInputFrame, VenueId } from "./types";

/* ========================================================================== */
/* 1. Scene Nodes: Touchline `world.grass`, `shadows.vsm`, `text.gpu` Banner  */
/* ========================================================================== */

export const FC_GPU_BANNER_ID = "fc-v64-scoreboard-banner";

type VsmBuilder = ReturnType<typeof shadows.vsm>;
type VsmController = ReturnType<VsmBuilder["createController"]>;
type GpuTextBuilder = ReturnType<typeof text.gpu>;

let activeFcVsm: {
  readonly builder: VsmBuilder;
  readonly controller: VsmController;
  readonly sunDirection: readonly [number, number, number];
} | null = null;

let activeFcGpuBanner: GpuTextBuilder | null = null;

const VENUE_GRASS_TIP: Readonly<Record<VenueId, string>> = {
  munich: "#55a83c",
  kyoto: "#4b9c48",
  favela: "#6ca640",
  lagos: "#7bb544",
  uyuni: "#8fa89b",
  glacier: "#7aa89e"
};

export function buildFcV64SceneNodes(venue: VenueId, accent: string, reducedMotion: boolean): any[] {
  const sunDirection: readonly [number, number, number] =
    venue === "lagos"
      ? [0.42, 0.84, 0.34]
      : venue === "uyuni"
        ? [-0.36, 0.86, 0.36]
        : [0.3, 0.82, 0.48];

  const vsm = shadows.vsm({
    name: `fc-${venue}-vsm`,
    sunDirection: [sunDirection[0], sunDirection[1], sunDirection[2]],
    intensity: 0.4,
    poolProfile: "desktop"
  });
  activeFcVsm = {
    builder: vsm,
    controller: vsm.createController(),
    sunDirection
  };

  // Lush touchline & corner turf fringe around the pitch, excluding the central manicured playing surface
  const pitchExclude = {
    kind: "polygon" as const,
    points: [
      [-PITCH_HX - 0.35, -PITCH_HZ - 0.35] as const,
      [PITCH_HX + 0.35, -PITCH_HZ - 0.35] as const,
      [PITCH_HX + 0.35, PITCH_HZ + 0.35] as const,
      [-PITCH_HX - 0.35, PITCH_HZ + 0.35] as const
    ]
  };
  const touchlineGrass = world.grass({
    id: `fc-${venue}-touchline-grass`,
    name: `fc-${venue}-touchline-grass`,
    heightAt: () => 0,
    bounds: {
      min: [-PITCH_HX - 4.4, -PITCH_HZ - 3.4],
      max: [PITCH_HX + 4.4, PITCH_HZ + 3.4]
    },
    resolution: reducedMotion ? 33 : 49,
    density: { low: 4, medium: 12, high: 20, ultra: 28 },
    radius: { low: 20, medium: 36, high: 52, ultra: 68 },
    bladeHeight: [0.05, 0.12],
    bladeWidth: 0.032,
    colorFromTerrain: false,
    tipColor: VENUE_GRASS_TIP[venue] ?? "#58a83c",
    exclude: [pitchExclude]
  });

  // WebGPU-safe text.gpu Slug layout + forward-facing (+Z toward broadcast camera) shared-atlas SDF text3D banner
  const bannerPos: AuraVec3 = [0, 8.22, -(PITCH_HZ + 8.95)];
  const initialBanner = "AURA FC  0-0  00:00";
  const gpuText = text.gpu({
    content: initialBanner,
    backend: "slug",
    size: 0.54,
    color: "#f4ff8a",
    outlineColor: "#07131e",
    align: "center",
    tabular: true,
    position: bannerPos
  });
  activeFcGpuBanner = gpuText;

  const bannerNode = text3D(gpuText.layout.content, {
    name: FC_GPU_BANNER_ID,
    backend: "sdf",
    sdfGlyphAtlas: "shared",
    sdfOcclusion: "show",
    size: 0.52,
    depth: 0.02,
    material: material.emissive({
      name: "fc-v64-banner-mat",
      color: accent === "#000000" ? "#f4ff8a" : "#f4ff8a",
      emissive: "#f4ff8a",
      emissiveIntensity: 0.88,
      practical: true
    }),
    castShadow: false
  })
    .position(bannerPos[0], bannerPos[1], bannerPos[2])
    .runtime(game.runtimeNode(FC_GPU_BANNER_ID, { tags: ["scoreboard", "text3d", "v64"] }));

  return [vsm, touchlineGrass, bannerNode];
}

export function snapFcVsm(cameraPosition: AuraVec3): void {
  if (!activeFcVsm) return;
  activeFcVsm.builder.snapOrigin(cameraPosition, 0);
  activeFcVsm.controller.update({
    cameraPosition: [cameraPosition[0], cameraPosition[1], cameraPosition[2]],
    sunDirection: [
      activeFcVsm.sunDirection[0],
      activeFcVsm.sunDirection[1],
      activeFcVsm.sunDirection[2]
    ]
  });
}

export function bindFcGpuBanner(app: { nodes: { get(id: string): AuraRuntimeNodeHandle | undefined } }) {
  const handle = app.nodes.get(FC_GPU_BANNER_ID);
  let lastText = "";
  let lastLayoutWidth = activeFcGpuBanner?.layout.width ?? 0;

  return {
    update(homeTag: string, awayTag: string, score: readonly [number, number], clockSeconds: number): void {
      const total = Math.max(0, Math.floor(clockSeconds));
      const mm = String(Math.floor(total / 60)).padStart(2, "0");
      const ss = String(total % 60).padStart(2, "0");
      const next = `${homeTag} ${score[0]}-${score[1]} ${awayTag}  ${mm}:${ss}`;
      if (next === lastText) return;
      lastText = next;
      if (activeFcGpuBanner) {
        const reshaped = activeFcGpuBanner.reshape(next);
        lastLayoutWidth = reshaped.width;
      }
      try {
        handle?.setText?.(next);
      } catch {
        /* fallback if node not mounted on stub scene */
      }
    },
    telemetry() {
      return {
        text: lastText || (activeFcGpuBanner?.layout.content ?? ""),
        layoutWidth: Number(lastLayoutWidth.toFixed(3))
      };
    }
  };
}

/* ========================================================================== */
/* 2. Off-Ball ORCA Crowd Spacing (`ai.crowdAgents`)                          */
/* ========================================================================== */

export interface FcCrowdSpacer {
  /**
   * Blend the last ORCA solve onto one off-ball outfield AI player's planned command (keepers, the ball owner and the
   * user-controlled player keep their command). Called per player inside the sim's plan -> move loop, so each player
   * still plans against the players already moved this step (the pre-6.4.1 kickoff-defence semantics).
   */
  blend(p: PlayerState, cmd: PlayerCommand, ballOwnerId: string | null, controlledId: string | null): PlayerCommand;
  /** Feed this step's planned (pre-blend) commands as preferred velocities and advance the ORCA solve used by the next blend. */
  step(players: readonly PlayerState[], commands: ReadonlyMap<string, PlayerCommand>, dt: number): void;
  reset(): void;
  readonly agentCount: number;
}

export function createFcCrowdSpacer(): FcCrowdSpacer {
  const buildCrowd = () =>
    ai.crowdAgents({
      mode: "2d",
      cellSize: 4.0,
      defaultRadius: 0.95,
      defaultMaxSpeed: 6.6,
      defaultNeighborDist: 7.5,
      defaultTimeHorizon: 1.35,
      defaultTimeHorizonObst: 0.6,
      obstacles: [
        { start: [-PITCH_HX, -PITCH_HZ], end: [PITCH_HX, -PITCH_HZ] },
        { start: [PITCH_HX, -PITCH_HZ], end: [PITCH_HX, PITCH_HZ] },
        { start: [PITCH_HX, PITCH_HZ], end: [-PITCH_HX, PITCH_HZ] },
        { start: [-PITCH_HX, PITCH_HZ], end: [-PITCH_HX, -PITCH_HZ] }
      ]
    });
  let crowd = buildCrowd();
  const registered = new Set<string>();

  return {
    get agentCount() {
      return crowd.count;
    },
    reset() {
      crowd = buildCrowd();
      registered.clear();
    },
    blend(p, cmd, ballOwnerId, controlledId) {
      // Blend ORCA avoidance gently onto off-ball non-keeper AI players to keep passing lanes & spacing crisp
      if (p.isKeeper || p.id === ballOwnerId || p.id === controlledId || !registered.has(p.id)) return cmd;
      const st = crowd.getAgent(p.id);
      if (!st) return cmd;
      const speed = Math.hypot(st.velocity[0], st.velocity[2]);
      if (speed <= 0.25) return cmd;
      const maxS = cmd.sprint ? 6.4 : 4.8;
      const orcaX = st.velocity[0] / maxS;
      const orcaZ = st.velocity[2] / maxS;
      return {
        ...cmd,
        move: [
          cmd.move[0] * 0.72 + orcaX * 0.28,
          cmd.move[1] * 0.72 + orcaZ * 0.28
        ]
      };
    },
    step(players, commands, dt) {
      for (const p of players) {
        if (!registered.has(p.id)) {
          crowd.addAgent({
            id: p.id,
            position: [p.x, 0, p.z],
            velocity: [p.vx, 0, p.vz],
            radius: p.isKeeper ? 0.85 : 1.05,
            maxSpeed: p.isKeeper ? 4.4 : 6.6
          });
          registered.add(p.id);
        }
        const cmd = commands.get(p.id);
        const speed = cmd?.sprint ? 6.4 : 4.8;
        const mvx = (cmd?.move[0] ?? 0) * speed;
        const mvz = (cmd?.move[1] ?? 0) * speed;
        crowd.setTarget(p.id, [p.x + mvx * 0.5, 0, p.z + mvz * 0.5]);
        crowd.setPreferredVelocity(p.id, [mvx, 0, mvz]);
      }
      crowd.step(Math.max(1 / 240, Math.min(0.05, dt)));
    }
  };
}

/* ========================================================================== */
/* 3. Player Locomotion Motion Matching + Offline Loopback Rollback Sync      */
/* ========================================================================== */

function buildSoccerMotionDatabase() {
  // 4 soccer locomotion clips x 24 frames = 96 frames @ 60 Hz (27-D features)
  // 0: idle, 1: jog, 2: sprint, 3: sharp lateral cut
  const clipSpeeds: readonly (readonly [number, number])[] = [
    [0, 0],
    [3.8, 0],
    [6.5, 0],
    [2.8, 3.6]
  ];
  const framesPerClip = 24;
  const frameCount = clipSpeeds.length * framesPerClip;
  const features = new Float32Array(frameCount * 27);
  const frameClipIndices = new Int32Array(frameCount);
  const frameTimes = new Float32Array(frameCount);
  const sampleRate = 60;
  const horizons = [0.2, 0.4, 0.6] as const;

  let idx = 0;
  for (let c = 0; c < clipSpeeds.length; c += 1) {
    const [vx, vz] = clipSpeeds[c]!;
    const spd = Math.hypot(vx, vz);
    const stride = c === 0 ? 0.03 : c === 2 ? 0.46 : 0.3;
    for (let f = 0; f < framesPerClip; f += 1) {
      const phase = (f / framesPerClip) * Math.PI * 2;
      const base = idx * 27;
      features[base + 0] = Math.sin(phase) * stride;
      features[base + 1] = Math.max(0, Math.sin(phase)) * (c === 2 ? 0.22 : 0.12);
      features[base + 2] = -0.14;
      features[base + 3] = -Math.sin(phase) * stride;
      features[base + 4] = Math.max(0, -Math.sin(phase)) * (c === 2 ? 0.22 : 0.12);
      features[base + 5] = 0.14;
      features[base + 6] = vx * 0.6 + Math.cos(phase) * stride * 4;
      features[base + 7] = 0;
      features[base + 8] = vz * 0.6;
      features[base + 9] = vx * 0.6 - Math.cos(phase) * stride * 4;
      features[base + 10] = 0;
      features[base + 11] = vz * 0.6;
      features[base + 12] = vx;
      features[base + 13] = Math.abs(Math.sin(phase)) * 0.08;
      features[base + 14] = vz;
      for (let h = 0; h < 3; h += 1) {
        features[base + 15 + h * 2] = vx * horizons[h]!;
        features[base + 16 + h * 2] = vz * horizons[h]!;
      }
      const dx = spd > 0.01 ? vx / spd : 1;
      const dz = spd > 0.01 ? vz / spd : 0;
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

function encodeFcInputBits(inp: UserInputFrame): number {
  let bits = 0;
  if (inp.move[0] < -0.15) bits |= 1 << 0;
  if (inp.move[0] > 0.15) bits |= 1 << 1;
  if (inp.move[1] < -0.15) bits |= 1 << 2;
  if (inp.move[1] > 0.15) bits |= 1 << 3;
  if (inp.sprint) bits |= 1 << 4;
  if (inp.passShort) bits |= 1 << 5;
  if (inp.passDriven) bits |= 1 << 6;
  if (inp.shootHeld || inp.shootReleased) bits |= 1 << 7;
  return bits;
}

export class FcV64Runtime {
  private readonly matchers = new Map<string, ReturnType<typeof animation.motionMatching>>();
  private readonly motionDb = buildSoccerMotionDatabase();
  private readonly loopbackPair: ReturnType<typeof net.createLoopbackPair>;
  private readonly roomA: ReturnType<typeof net.room>;
  private readonly roomB: ReturnType<typeof net.room>;
  private readonly predictA: ReturnType<typeof net.predict>;
  private readonly predictB: ReturnType<typeof net.predict>;
  private lastClips: Record<string, number> = {};

  constructor() {
    this.loopbackPair = net.createLoopbackPair("fc-home-local", "fc-away-local", {
      oneWayLatencyMs: 0,
      jitterMs: 0,
      packetLossRate: 0
    });
    this.roomA = net.room({ roomId: "aura-fc-local", transport: this.loopbackPair.a, tickRate: 60 });
    this.roomB = net.room({ roomId: "aura-fc-local", transport: this.loopbackPair.b, tickRate: 60 });

    const init = new Int32Array([
      net.fixed.fromFloat(-4.0),
      0,
      net.fixed.fromFloat(4.0),
      0
    ]);
    const stepFn = (state: Int32Array, inputs: readonly number[], _frame: number) => {
      const a = inputs[0] ?? 0;
      const b = inputs[1] ?? 0;
      const dA = (a & (1 << 4)) ? net.fixed.fromFloat(0.11) : net.fixed.fromFloat(0.08);
      const dB = (b & (1 << 4)) ? net.fixed.fromFloat(0.11) : net.fixed.fromFloat(0.08);
      if (a & 1) state[0] = state[0]! - dA;
      if (a & 2) state[0] = state[0]! + dA;
      if (a & 4) state[1] = state[1]! - dA;
      if (a & 8) state[1] = state[1]! + dA;
      if (b & 1) state[2] = state[2]! - dB;
      if (b & 2) state[2] = state[2]! + dB;
      if (b & 4) state[3] = state[3]! - dB;
      if (b & 8) state[3] = state[3]! + dB;
    };

    this.predictA = net.predict({
      mode: "rollback",
      playerCount: 2,
      localPlayerIndex: 0,
      initialState: new Int32Array(init),
      stepFn,
      transport: this.loopbackPair.a,
      remotePeerIds: { 1: "fc-away-local" },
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
      remotePeerIds: { 0: "fc-home-local" },
      maxRollbackFrames: 8,
      inputDelay: 0
    });
  }

  stepLocomotion(players: readonly PlayerState[], dt: number): void {
    const safeDt = Math.max(1 / 240, Math.min(0.05, dt));
    for (const p of players) {
      let mm = this.matchers.get(p.id);
      if (!mm) {
        mm = animation.motionMatching(`fc-${p.id}`, {
          database: this.motionDb,
          blendMode: "inertialization",
          searchInterval: 0.08,
          halfLife: 0.12
        });
        this.matchers.set(p.id, mm);
      }
      const res = mm.update({
        dt: safeDt,
        desiredVelX: p.vx,
        desiredVelZ: p.vz,
        desiredYaw: p.yaw
      });
      this.lastClips[p.id] = res.clipIndex;
    }
  }

  stepRollback(userInput: UserInputFrame, awayInputBits: number, dtMs: number, nowMs: number): void {
    const homeBits = encodeFcInputBits(userInput);
    if (this.predictA.canAdvance()) this.predictA.advanceFrame(homeBits, nowMs);
    if (this.predictB.canAdvance()) this.predictB.advanceFrame(awayInputBits, nowMs);
    this.loopbackPair.network.advance(dtMs);
  }

  telemetry() {
    const stats = this.predictA.getStats();
    return {
      motionMatchedPlayers: this.matchers.size,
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
