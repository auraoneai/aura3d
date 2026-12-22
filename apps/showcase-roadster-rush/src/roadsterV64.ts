/**
 * Aura3D 6.4.1 Deep Upgrade Pack for Apex Overdrive (`apps/showcase-roadster-rush/`).
 *
 * Mounts every new visual node and post-pass strictly in **Tier 1** (after `#boot` dismisses)
 * so cold load stays `<= 2.2 s` while keeping existing `effects.tireTrails`, `material.ledBillboard`,
 * and `prefabs.neonSign` completely intact:
 *  - `material.wetCarPaint`: rain-beaded clearcoat aero trim on the hero hypercar + ghost rival finish
 *  - `material.wearLayer`: weathered & rubber-scuffed highway barrier / apex curbing strips
 *  - `shadows.vsm`: 6-level directional Virtual Shadow Map post-pass + live `snapOrigin` clipmap snapping
 *  - `audio.acoustics`: overpass tunnel / highway Doppler & acoustic reverb solver (gesture-unlocked)
 *  - `net.room` + `net.predict`: 100% offline `net.createLoopbackPair()` local ghost rival sync (zero WebSockets)
 */
import { AudioContextManager } from "@aura3d/engine/audio";
import {
  audio,
  game,
  group,
  material,
  net,
  primitives,
  shadows,
  type AuraApp,
  type AuraSceneNode
} from "@aura3d/engine";

export const ROADSTER_V64_IDS = {
  heroAero: "apex-v64-hero-aero",
  ghostRival: "apex-v64-ghost-rival"
} as const;

const CURB_COUNT = 6;

interface GhostPoseInput {
  readonly targetX: number;
  readonly targetY: number;
  readonly targetZ: number;
  readonly vz: number;
}

interface GhostPoseState {
  readonly position: readonly [number, number, number];
  readonly velocity: readonly [number, number, number];
}

function encodeGhostPose(tick: number, x: number, y: number, z: number, vz: number): Uint8Array {
  const buf = new ArrayBuffer(20);
  const view = new DataView(buf);
  view.setUint32(0, tick >>> 0, true);
  view.setFloat32(4, x, true);
  view.setFloat32(8, y, true);
  view.setFloat32(12, z, true);
  view.setFloat32(16, vz, true);
  return new Uint8Array(buf);
}

function decodeGhostPose(bytes: Uint8Array): { tick: number; x: number; y: number; z: number; vz: number } | null {
  if (bytes.byteLength < 20) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    tick: view.getUint32(0, true),
    x: view.getFloat32(4, true),
    y: view.getFloat32(8, true),
    z: view.getFloat32(12, true),
    vz: view.getFloat32(16, true)
  };
}

function createGestureOverpassReverb(rt60Seconds: number) {
  let ctx: AudioContext | null = null;
  let filter: BiquadFilterNode | null = null;
  let wetGain: GainNode | null = null;
  let unlocked = false;
  let disposed = false;

  const unlock = (): void => {
    if (unlocked || disposed || typeof window === "undefined") return;
    if (typeof window.AudioContext !== "function") return;
    try {
      // The page-wide shared context: one clock and one output with the rest of the route's audio.
      const manager = AudioContextManager.shared();
      ctx = manager.context as unknown as AudioContext;
      void manager.unlock().catch(() => {});
      const delay = ctx.createDelay(0.5);
      delay.delayTime.value = Math.max(0.035, Math.min(0.24, rt60Seconds * 0.15));
      filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 3400;
      wetGain = ctx.createGain();
      wetGain.gain.value = 0;
      delay.connect(filter);
      filter.connect(wetGain);
      wetGain.connect(ctx.destination);
      unlocked = true;
    } catch {
      ctx = null;
    }
  };

  if (typeof window !== "undefined") {
    const opts: AddEventListenerOptions = { once: true, passive: true };
    window.addEventListener("pointerdown", unlock, opts);
    window.addEventListener("keydown", unlock, opts);
  }

  return {
    update(dopplerPitchRatio: number, cutoffHz: number, speedMps: number): void {
      if (!unlocked || !ctx || !filter || !wetGain || ctx.state !== "running") return;
      const now = ctx.currentTime;
      filter.frequency.setTargetAtTime(Math.max(950, Math.min(8600, cutoffHz * dopplerPitchRatio)), now, 0.12);
      wetGain.gain.setTargetAtTime(Math.min(0.035, speedMps * 0.00035), now, 0.18);
    },
    dispose(): void {
      disposed = true;
      if (typeof window !== "undefined") {
        window.removeEventListener("pointerdown", unlock);
        window.removeEventListener("keydown", unlock);
      }
      // The context is shared, so detach this tail instead of closing the context.
      wetGain?.disconnect();
      ctx = null;
    }
  };
}

export interface RoadsterV64FrameInput {
  readonly dt: number;
  readonly playing: boolean;
  readonly px: number;
  readonly py: number;
  readonly pz: number;
  readonly speed: number;
  readonly pRoot: readonly [number, number, number];
  readonly rot: readonly [number, number, number];
  readonly squash: readonly [number, number, number];
  readonly sunDir: readonly [number, number, number];
  readonly rx: (wx: number) => number;
  readonly ry: (wy: number) => number;
  readonly rz: (wz: number) => number;
}

export interface RoadsterV64Controller {
  /** Builds all Tier-1 visual nodes (individual primitives — zero instanced custom shaders). */
  buildTier1Nodes(): AuraSceneNode[];
  /** Activates `shadows.vsm` post-pass after `#boot` dismisses. */
  activateTier1(app: AuraApp): void;
  /** Updates aero trim, scuffed curbing, VSM clipmap, overpass acoustics & loopback ghost rival per frame. */
  update(app: AuraApp, input: RoadsterV64FrameInput): void;
  /** Cleans up rooms, post-pass & gesture audio on dispose. */
  dispose(): void;
}

export function createRoadsterV64Controller(): RoadsterV64Controller {
  // 1. shadows.vsm — 6-level Virtual Shadow Map directional shadow pass + controller
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "apex-v64-vsm",
    sunDirection: [0.08, 0.36, -0.93],
    intensity: 0.44,
    poolProfile: "desktop",
    levels: 6
  });
  const vsmController = vsm.createController();
  let releaseVsmPass: (() => void) | undefined;

  // 2. audio.acoustics — highway overpass tunnel & barrier Doppler + acoustic reverb solver
  const overpassAcoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 24,
    maxBounces: 3,
    walls: [
      { id: "highway-barrier-west", center: [-10.6, 1.1, -30], normal: [1, 0, 0], widthMeters: 120, heightMeters: 2.2, material: "concrete" },
      { id: "highway-barrier-east", center: [10.6, 1.1, -30], normal: [-1, 0, 0], widthMeters: 120, heightMeters: 2.2, material: "concrete" },
      { id: "overpass-gantry-canopy", center: [0, 8.6, -42], normal: [0, -1, 0], widthMeters: 24, heightMeters: 18, material: "concrete" },
      { id: "apex-asphalt-deck", center: [0, 0, -30], normal: [0, 1, 0], widthMeters: 22, heightMeters: 120, material: "concrete" }
    ]
  });
  const overpassRt60 = overpassAcoustics.computeEyringRt60({
    volumeM3: 22_000,
    surfaces: [
      { areaM2: 3400, material: "concrete" },
      { areaM2: 4600, material: "openAir" }
    ]
  });
  const gestureReverb = createGestureOverpassReverb(overpassRt60.rt60MidSeconds);

  // 3. net.room + net.predict — 100% offline local loopback ghost rival sync via net.createLoopbackPair() (zero WebSockets)
  const loopback = net.createLoopbackPair("apex-player-host", "apex-ghost-rival", {
    oneWayLatencyMs: 14,
    jitterMs: 1.5,
    packetLossRate: 0,
    seed: 6460
  });
  const hostRoom = net.room({ roomId: "apex-ghost-loopback", transport: loopback.a, tickRate: 60 });
  const ghostRoom = net.room({ roomId: "apex-ghost-loopback", transport: loopback.b, tickRate: 60 });
  const ghostPredict = net.predict<GhostPoseInput, GhostPoseState>({
    mode: "client-server",
    initialState: { position: [-3.6, 0, -18], velocity: [0, 0, 0] },
    reconcileEpsilon: 0.06,
    correctionHalfLifeSeconds: 0.09,
    stepFn: (prev, input, dtSeconds) => {
      const k = Math.min(1, dtSeconds * 6.5);
      return {
        position: [
          prev.position[0] + (input.targetX - prev.position[0]) * k,
          prev.position[1] + (input.targetY - prev.position[1]) * k,
          prev.position[2] - input.vz * dtSeconds + (input.targetZ - prev.position[2]) * k
        ],
        velocity: [0, 0, -input.vz]
      };
    }
  });
  let latestAuthGhost: { tick: number; state: GhostPoseState } | null = null;
  const unsubGhost = ghostRoom.onDatagram((_fromPeer, _header, body) => {
    const decoded = decodeGhostPose(body);
    if (!decoded) return;
    latestAuthGhost = {
      tick: decoded.tick,
      state: {
        position: [decoded.x, decoded.y, decoded.z],
        velocity: [0, 0, -decoded.vz]
      }
    };
  });

  let netTick = 0;
  let acousticsClock = 0;
  let elapsed = 0;

  return {
    buildTier1Nodes(): AuraSceneNode[] {
      const nodes: AuraSceneNode[] = [];

      // 1. material.wetCarPaint — rain-beaded clearcoat aero trim for hero hypercar & ghost rival (individual primitives)
      const heroAeroWetMat = material.wetCarPaint({
        color: "#c8222e",
        rainBeads: 0.72,
        roadSpray: 0.34,
        flakes: true,
        clearcoat: 1.0,
        wheelBaseZ: 1.4,
        sprayHeight: 0.44
      });
      const ghostWetPaintMat = material.wetCarPaint({
        color: "#1e74d4",
        rainBeads: 0.76,
        roadSpray: 0.28,
        flakes: true,
        clearcoat: 1.0,
        wheelBaseZ: 1.4,
        sprayHeight: 0.44
      });
      const carbonMat = material.pbr({ color: "#151922", roughness: 0.36, metallic: 0.58 });
      const glassMat = material.pbr({ color: "#14263c", roughness: 0.12, metallic: 0.28, opacity: 0.76 });

      // Hero hypercar rain-beaded rear aero wing & twin deck stanchions (local -Z forward, +Z rear tail at +1.85)
      const heroAeroNode = group(ROADSTER_V64_IDS.heroAero, [
        primitives.box({
          name: "apex-v64-hero-wing",
          size: [1.72, 0.055, 0.3],
          position: [0, 1.04, 1.78],
          rotation: [0.1, 0, 0],
          material: heroAeroWetMat,
          castShadow: false,
          receiveShadow: true
        }),
        primitives.box({
          name: "apex-v64-hero-strut-l",
          size: [0.05, 0.22, 0.18],
          position: [-0.52, 0.91, 1.74],
          material: carbonMat,
          castShadow: false,
          receiveShadow: false
        }),
        primitives.box({
          name: "apex-v64-hero-strut-r",
          size: [0.05, 0.22, 0.18],
          position: [0.52, 0.91, 1.74],
          material: carbonMat,
          castShadow: false,
          receiveShadow: false
        }),
        primitives.box({
          name: "apex-v64-hero-chin",
          size: [1.78, 0.055, 0.32],
          position: [0, 0.2, -1.94],
          material: heroAeroWetMat,
          castShadow: false,
          receiveShadow: true
        })
      ])
        .position(0, -50, 200)
        .runtime(game.runtimeNode(ROADSTER_V64_IDS.heroAero));
      nodes.push(heroAeroNode.toJSON() as AuraSceneNode);

      // Loopback ghost rival hypercar (grounded cleanly at local y = 0, individual primitives, wetCarPaint body)
      const ghostNode = group(ROADSTER_V64_IDS.ghostRival, [
        primitives.box({
          name: "apex-v64-ghost-chassis",
          size: [1.88, 0.5, 4.18],
          position: [0, 0.42, 0],
          material: ghostWetPaintMat,
          castShadow: false,
          receiveShadow: true
        }),
        primitives.box({
          name: "apex-v64-ghost-cabin",
          size: [1.44, 0.38, 1.62],
          position: [0, 0.84, 0.2],
          material: glassMat,
          castShadow: false,
          receiveShadow: false
        }),
        primitives.box({
          name: "apex-v64-ghost-wing",
          size: [1.72, 0.05, 0.28],
          position: [0, 0.94, 1.88],
          rotation: [0.1, 0, 0],
          material: ghostWetPaintMat,
          castShadow: false,
          receiveShadow: true
        }),
        primitives.box({
          name: "apex-v64-ghost-taillight",
          size: [1.62, 0.09, 0.06],
          position: [0, 0.58, 2.09],
          material: material.emissive({ color: "#38f0ff", emissive: "#38f0ff", emissiveIntensity: 2.2, practical: true }),
          castShadow: false,
          receiveShadow: false
        }),
        // Four grounded wheel wells so the ghost sits firmly on tarmac y = 0
        primitives.cylinder({ name: "apex-v64-ghost-wlf", size: [0.32, 0.26, 0.32], position: [-0.88, 0.32, -1.32], rotation: [0, 0, Math.PI / 2], material: carbonMat, castShadow: false }),
        primitives.cylinder({ name: "apex-v64-ghost-wrf", size: [0.32, 0.26, 0.32], position: [0.88, 0.32, -1.32], rotation: [0, 0, Math.PI / 2], material: carbonMat, castShadow: false }),
        primitives.cylinder({ name: "apex-v64-ghost-wlr", size: [0.32, 0.26, 0.32], position: [-0.88, 0.32, 1.32], rotation: [0, 0, Math.PI / 2], material: carbonMat, castShadow: false }),
        primitives.cylinder({ name: "apex-v64-ghost-wrr", size: [0.32, 0.26, 0.32], position: [0.88, 0.32, 1.32], rotation: [0, 0, Math.PI / 2], material: carbonMat, castShadow: false })
      ])
        .position(0, -50, 200)
        .runtime(game.runtimeNode(ROADSTER_V64_IDS.ghostRival));
      nodes.push(ghostNode.toJSON() as AuraSceneNode);

      // 2. material.wearLayer — weathered highway barrier / apex curbing strips flanking both Jersey barriers (individual primitives)
      const concreteBase = material.pbr({ color: "#58606c", roughness: 0.8, metallic: 0.05 });
      const scuffedCurbMat = material.wearLayer(concreteBase, {
        kind: "scuff",
        amount: 0.64,
        scale: 2.8,
        color: "#1b1e25",
        seed: 6461
      });
      const oilCurbMat = material.wearLayer(
        material.pbr({ color: "#3b424d", roughness: 0.76, metallic: 0.06 }),
        {
          kind: "oil-grime",
          amount: 0.54,
          scale: 3.1,
          color: "#141820",
          seed: 6467
        }
      );
      for (let i = 0; i < CURB_COUNT; i++) {
        const id = `apex-v64-apex-curb-${i}`;
        nodes.push(
          primitives
            .box({
              name: id,
              size: [0.46, 0.26, 14.5],
              material: i % 2 === 0 ? scuffedCurbMat : oilCurbMat,
              castShadow: false,
              receiveShadow: true
            })
            .position(0, -50, 200)
            .runtime(game.runtimeNode(id))
            .toJSON() as AuraSceneNode
        );
      }

      return nodes;
    },

    activateTier1(app: AuraApp): void {
      if (!releaseVsmPass) {
        try {
          releaseVsmPass = app.post?.addPostPass?.(vsm.postPass);
        } catch {
          releaseVsmPass = undefined;
        }
      }
    },

    update(app: AuraApp, input: RoadsterV64FrameInput): void {
      const safeDt = Math.min(Math.max(input.dt, 0), 0.05);
      elapsed += safeDt;
      const { rx, ry, rz } = input;

      // 1. Sync rain-beaded hero hypercar aero trim onto player-roadster-car
      const aeroHandle = app.nodes.get(ROADSTER_V64_IDS.heroAero);
      if (aeroHandle) {
        aeroHandle
          .setPosition(input.pRoot[0], input.pRoot[1], input.pRoot[2])
          .setRotation(input.rot[0], input.rot[1], input.rot[2])
          .setScale([input.squash[0], input.squash[1], input.squash[2]])
          .setVisible(true);
      }

      // 2. Scroll weathered highway apex curbing along both Jersey barrier bases (x = ±10.02, y = 0.13)
      const stride = 32;
      const baseZ = Math.floor(input.pz / stride) * stride;
      for (let i = 0; i < CURB_COUNT; i++) {
        const ch = app.nodes.get(`apex-v64-apex-curb-${i}`);
        if (!ch) continue;
        const side = i % 2 === 0 ? -1 : 1;
        const row = Math.floor(i / 2);
        const wz = baseZ - row * stride - 16;
        ch.setPosition(rx(side * 10.02), ry(0.13), rz(wz)).setVisible(true);
      }

      // 3. Step 100% offline local loopback ghost rival (`net.createLoopbackPair` + `net.room` + `net.predict`)
      const ghostHandle = app.nodes.get(ROADSTER_V64_IDS.ghostRival);
      if (safeDt > 0) {
        netTick += 1;
        const targetLaneX = input.px >= 0 ? -3.6 : 3.6;
        const leadDist = 17.5 + Math.sin(elapsed * 0.85) * 3.2;
        const ghostWorldZ = input.pz - leadDist;
        const datagram = encodeGhostPose(netTick, targetLaneX, 0, ghostWorldZ, input.speed);
        hostRoom.sendDatagram(loopback.b.localPeerId, datagram, loopback.network.currentTimeMs);
        loopback.network.advance(safeDt * 1000);

        ghostPredict.predictTick(
          netTick,
          { targetX: targetLaneX, targetY: 0, targetZ: ghostWorldZ, vz: input.speed },
          safeDt
        );
        if (latestAuthGhost) {
          ghostPredict.reconcile(latestAuthGhost.tick, latestAuthGhost.state, safeDt);
          latestAuthGhost = null;
        }
        ghostPredict.advanceVisualCorrection(safeDt);
        const vis = ghostPredict.getVisualPosition();
        if (ghostHandle) {
          const showGhost = input.playing && input.speed > 12;
          ghostHandle.setVisible(showGhost);
          if (showGhost) {
            ghostHandle.setPosition(rx(vis[0]), ry(0), rz(vis[2])).setRotation(0, 0, 0);
          }
        }
      }

      // 4. Snap VSM L0 clipmap origin smoothly to active hypercar world pose
      vsm.snapOrigin([input.px, input.py + 2.0, input.pz], 0);
      vsmController.update({
        cameraPosition: [input.px, input.py + 3.8, input.pz + 8.5],
        sunDirection: [input.sunDir[0], input.sunDir[1], input.sunDir[2]]
      });

      // 5. Periodic overpass tunnel / highway Doppler & acoustic reverb solver
      acousticsClock += safeDt;
      if (acousticsClock >= 0.25) {
        acousticsClock = 0;
        const doppler = overpassAcoustics.evaluateDoppler({
          sourcePosition: [0, 1.2, -16],
          sourceVelocity: [0, 0, -input.speed],
          listenerPosition: [0, 3.2, 6.8],
          listenerVelocity: [0, 0, -input.speed * 0.94]
        });
        const direct = overpassAcoustics.traceDirectPath([0, 1.2, -12], [0, 3.2, 6.8]);
        gestureReverb.update(doppler.pitchRatio, direct.cutoffHz, input.speed);
      }
    },

    dispose(): void {
      releaseVsmPass?.();
      releaseVsmPass = undefined;
      unsubGhost();
      hostRoom.close();
      ghostRoom.close();
      gestureReverb.dispose();
    }
  };
}
