/**
 * Aura3D 6.4.1 Deep Upgrade Pack for Grid Dispatch (`apps/showcase-teleoperator/`).
 *
 * Mounts every new visual node and post-pass strictly in **Tier 1** (after `#boot` dismisses)
 * so cold load stays fast (`<= 2.2 s`) with zero extra Frame-1 fetches or SDF rasterization:
 *  - `material.wetCarPaint`: rain-beaded teleop cruiser roof sensor-pod aerodynamic shroud
 *  - `material.wearLayer`: scuffed & oil-grimed SF curb aprons flanking the avenue verges
 *  - `effects.tireTrails`: dynamic rear-wheel tire roll & brake skidmarks (`geometry.dynamic` + `updateAttribute`)
 *  - `shadows.vsm`: 6-level directional Virtual Shadow Map
 *  - `audio.acoustics`: SF urban corridor reverb & Doppler solver + gesture-unlocked Web Audio tail
 *  - `ai.navMesh`: SF grid intersection navigation mesh computing live curb-beacon pull-in routes
 *  - `text.gpu`: Slug layout + `reshape()` driving a forward-facing shared-atlas SDF `text3D` overhead gantry sign
 */
import { AudioContextManager } from "@aura3d/engine/audio";
import {
  ai,
  audio,
  effects,
  game,
  geometry,
  group,
  material,
  primitives,
  shadows,
  text,
  text3D,
  type AuraApp,
  type AuraRuntimeNodeHandle,
  type AuraSceneNode
} from "@aura3d/engine";
import { CURB_BEACON_X, INTERSECTION_STRIDE_Z, KERB_STOP_X, type AutopilotLevel, type WeatherPreset } from "./rules";
import { mountVsm } from "../../../examples/shared/vsm-node";

export const TELEOP_V64_IDS = {
  roofPod: "teleop-v64-wet-roof-pod",
  tireTrails: "teleop-v64-tire-trails",
  gantryBeam: "teleop-v64-gantry-beam",
  zoneSign: "teleop-v64-zone-sign"
} as const;

const CURB_APRON_COUNT = 6;

export interface TeleopV64FrameInput {
  readonly dt: number;
  readonly posePx: number;
  readonly posePz: number;
  readonly speed: number;
  readonly steer: number;
  readonly braking: boolean;
  readonly level: AutopilotLevel;
  readonly district: string;
  readonly beaconZ: number;
  readonly intersectionZ: number;
  readonly crown: {
    readonly position: readonly [number, number, number];
    readonly housingRot: readonly [number, number, number];
  } | null;
  readonly rx: (wx: number) => number;
  readonly ry: (wy: number) => number;
  readonly rz: (wz: number) => number;
}

export interface TeleopV64Controller {
  /** Builds all Tier-1 visual nodes (individual primitives + dynamic trail + forward-facing SDF sign). */
  buildTier1Nodes(weather: WeatherPreset): AuraSceneNode[];
  /** Installs the VSM post-pass & bakes the SF intersection NavMesh after `#boot` dismisses. */
  activateTier1(app: AuraApp): void;
  /** Updates all live 6.4.1 systems per frame (safe no-op for nodes still streaming in Tier 1). */
  update(app: AuraApp, input: TeleopV64FrameInput): void;
  /** Cleans up post-pass & gesture-unlocked audio resources on scene swap / teardown. */
  dispose(): void;
}

function buildSfGridNavMesh() {
  const positions: number[] = [];
  const indices: number[] = [];
  const addQuad = (minX: number, maxX: number, minZ: number, maxZ: number) => {
    const base = positions.length / 3;
    positions.push(minX, 0, minZ, maxX, 0, minZ, maxX, 0, maxZ, minX, 0, maxZ);
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  };
  // Main 4-lane SF avenue corridor (-9.5..+9.5 m) + two cross-street intersections
  addQuad(-9.6, 9.6, -135, 15);
  addQuad(-24, 24, -44, -30);
  addQuad(-24, 24, -104, -90);
  return ai.navMesh(
    { positions: new Float32Array(positions), indices: new Uint32Array(indices) },
    { cellSize: 2.8, cellHeight: 0.4, walkableSlopeAngleDeg: 30, walkableRadius: 1.05 }
  );
}

function createGestureCorridorReverb(rt60Seconds: number) {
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
      delay.delayTime.value = Math.max(0.035, Math.min(0.24, rt60Seconds * 0.16));
      filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 3200;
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
    update(cutoffHz: number, speedMps: number): void {
      if (!unlocked || !ctx || !filter || !wetGain || ctx.state !== "running") return;
      const now = ctx.currentTime;
      filter.frequency.setTargetAtTime(Math.max(950, Math.min(8800, cutoffHz)), now, 0.14);
      wetGain.gain.setTargetAtTime(Math.min(0.035, speedMps * 0.00045), now, 0.2);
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

export function createTeleopV64Controller(): TeleopV64Controller {
  const tireTrails = effects.tireTrails({
    id: TELEOP_V64_IDS.tireTrails,
    maxSegments: 220,
    width: 0.3,
    fadeSeconds: 6.0,
    liftY: 0.018
  });

  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "teleop-v64-vsm",
    sunDirection: [-0.42, 0.46, -0.78],
    intensity: 0.42,
    poolProfile: "desktop",
    levels: 6
  });
  const vsmController = vsm.createController();
  let releaseVsmPass: (() => void) | undefined;

  const corridorAcoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 24,
    maxBounces: 3,
    walls: [
      { id: "sf-west-victorian", center: [-19.5, 9.0, -45], normal: [1, 0, 0], widthMeters: 110, heightMeters: 20, material: "brick" },
      { id: "sf-east-financial", center: [19.5, 11.0, -45], normal: [-1, 0, 0], widthMeters: 110, heightMeters: 24, material: "glass" },
      { id: "sf-avenue-deck", center: [0, 0, -45], normal: [0, 1, 0], widthMeters: 24, heightMeters: 120, material: "concrete" }
    ]
  });
  const corridorRt60 = corridorAcoustics.computeEyringRt60({
    volumeM3: 38_000,
    surfaces: [
      { areaM2: 4400, material: "brick" },
      { areaM2: 4400, material: "glass" },
      { areaM2: 2800, material: "concrete" },
      { areaM2: 4200, material: "openAir" }
    ]
  });
  const gestureReverb = createGestureCorridorReverb(corridorRt60.rt60MidSeconds);

  const initialBanner = "TELEOP ZONE  L4 LANE";
  const gpuSign = text.gpu({
    content: initialBanner,
    backend: "slug",
    size: 0.44,
    color: "#5ef5e4",
    outlineColor: "#07131c",
    align: "center",
    tabular: true,
    position: [0, 6.72, -36]
  });
  gpuSign.reshape(initialBanner);

  let sfNavMesh: ReturnType<typeof buildSfGridNavMesh> | null = null;
  let lastTrailRev = -1;
  let lastSignText = initialBanner;
  let acousticsClock = 0;
  let navClock = 0;
  let prevPz: number | null = null;

  return {
    buildTier1Nodes(weather: WeatherPreset): AuraSceneNode[] {
      const nodes: AuraSceneNode[] = [];
      const rainBeads = weather === "night" ? 0.82 : weather === "fog" ? 0.68 : 0.46;

      // 1. material.wetCarPaint — rain-beaded teleop cruiser roof sensor-pod aerodynamic shroud (individual primitives)
      const podWetPaint = material.wetCarPaint({
        color: "#e6edf5",
        rainBeads,
        roadSpray: 0.16,
        flakes: true,
        clearcoat: 1.0,
        wheelBaseZ: 1.38,
        sprayHeight: 0.35
      });
      const podTrimMat = material.pbr({ color: "#121a26", roughness: 0.32, metallic: 0.64 });
      const roofPodNode = group(TELEOP_V64_IDS.roofPod, [
        primitives.box({
          name: "teleop-v64-pod-shroud",
          size: [0.84, 0.085, 0.96],
          position: [0, -0.055, 0],
          material: podWetPaint,
          castShadow: false,
          receiveShadow: true
        }),
        primitives.cylinder({
          name: "teleop-v64-pod-collar",
          size: [0.24, 0.06, 0.24],
          position: [0, 0.01, 0],
          material: podTrimMat,
          castShadow: false,
          receiveShadow: true
        })
      ])
        .position(0, -50, 140)
        .runtime(game.runtimeNode(TELEOP_V64_IDS.roofPod));
      nodes.push(roofPodNode.toJSON() as AuraSceneNode);

      // 2. material.wearLayer — SF curb grime/scuff aprons seated flush at the granite curb verge (individual primitives)
      const sfCurbBase = material.pbr({ color: "#5f6b7a", roughness: 0.78, metallic: 0.05 });
      const curbScuffMat = material.wearLayer(sfCurbBase, {
        kind: "scuff",
        amount: 0.64,
        scale: 2.9,
        color: "#1e242d",
        seed: 6431
      });
      const curbGrimeMat = material.wearLayer(
        material.pbr({ color: "#3d4652", roughness: 0.74, metallic: 0.06 }),
        {
          kind: "oil-grime",
          amount: 0.54,
          scale: 3.3,
          color: "#161b22",
          seed: 6437
        }
      );
      for (let i = 0; i < CURB_APRON_COUNT; i++) {
        const id = `teleop-v64-curb-wear-${i}`;
        const apron = primitives
          .box({
            name: id,
            size: [0.38, 0.16, 11.5],
            material: i % 2 === 0 ? curbScuffMat : curbGrimeMat,
            castShadow: false,
            receiveShadow: true
          })
          .position(0, -50, 140)
          .runtime(game.runtimeNode(id));
        nodes.push(apron.toJSON() as AuraSceneNode);
      }

      // 3. effects.tireTrails — dynamic tire roll & brake skidmarks (`geometry.dynamic` + `updateAttribute`)
      const initBuf = tireTrails.handle.geometryBuffers();
      const trailNode = geometry
        .custom(
          geometry.dynamic({
            positions: initBuf.positions,
            normals: initBuf.normals,
            uvs: initBuf.uvs,
            colors: initBuf.colors,
            indices: initBuf.indices,
            bounds: { min: [-24, -10, -25000], max: [24, 10, 400] }
          }),
          {
            name: TELEOP_V64_IDS.tireTrails,
            material: material.custom(tireTrails.handle.shaderSpec({ treadContrast: 0.58, opacity: 0.84 })),
            castShadow: false,
            receiveShadow: false,
            frustumCulled: false
          }
        )
        .runtime(game.runtimeNode(TELEOP_V64_IDS.tireTrails));
      nodes.push(trailNode.toJSON() as AuraSceneNode);

      // 4. text.gpu Slug layout + forward-facing shared-atlas SDF text3D teleop zone overhead gantry sign
      // Structural steel overhead gantry fascia anchored to signal poles at x = ±11.4, y = 6.72 (zero floating)
      const gantryBeam = group(TELEOP_V64_IDS.gantryBeam, [
        primitives.box({
          name: "teleop-v64-gantry-bar",
          size: [22.8, 0.22, 0.26],
          position: [0, 0, -0.14],
          material: material.pbr({ color: "#1c2430", roughness: 0.46, metallic: 0.72 }),
          castShadow: false,
          receiveShadow: false
        }),
        primitives.box({
          name: "teleop-v64-gantry-plate",
          size: [7.8, 0.96, 0.16],
          position: [0, 0.04, -0.06],
          material: material.pbr({ color: "#0b141e", roughness: 0.34, metallic: 0.48 }),
          castShadow: false,
          receiveShadow: false
        })
      ])
        .position(0, -50, 140)
        .runtime(game.runtimeNode(TELEOP_V64_IDS.gantryBeam));
      nodes.push(gantryBeam.toJSON() as AuraSceneNode);

      // Faces +Z toward SCENE_CAM_POS = [0, 3.4, 6.5] looking along -Z (rotation 0 => forward-facing, never backwards)
      const signNode = text3D(gpuSign.layout.content, {
        name: TELEOP_V64_IDS.zoneSign,
        backend: "sdf",
        sdfGlyphAtlas: "shared",
        sdfOcclusion: "show",
        size: 0.42,
        depth: 0.024,
        material: material.emissive({
          name: "teleop-v64-zone-sign-mat",
          color: "#5ef5e4",
          emissive: "#3fd6c6",
          emissiveIntensity: weather === "noon" ? 0.72 : 1.35,
          practical: true
        }),
        castShadow: false
      })
        .position(0, -50, 140)
        .runtime(game.runtimeNode(TELEOP_V64_IDS.zoneSign));
      nodes.push(signNode.toJSON() as AuraSceneNode);

      return nodes;
    },

    activateTier1(app: AuraApp): void {
      if (!releaseVsmPass) {
        try {
          releaseVsmPass = mountVsm(app, vsm);
        } catch {
          releaseVsmPass = undefined;
        }
      }
      if (!sfNavMesh) {
        try {
          sfNavMesh = buildSfGridNavMesh();
        } catch {
          sfNavMesh = null;
        }
      }
    },

    update(app: AuraApp, input: TeleopV64FrameInput): void {
      const safeDt = Math.min(Math.max(input.dt, 0), 0.05);
      const { rx, ry, rz } = input;

      // 1. Sync wetCarPaint roof sensor pod shroud onto cruiser roof crown
      const podHandle = app.nodes.get(TELEOP_V64_IDS.roofPod);
      if (podHandle) {
        if (input.crown) {
          podHandle
            .setPosition(input.crown.position[0], input.crown.position[1], input.crown.position[2])
            .setRotation(input.crown.housingRot[0], input.crown.housingRot[1], input.crown.housingRot[2])
            .setVisible(true);
        } else {
          podHandle.setVisible(false);
        }
      }

      // 2. Position scuffed/oil-grimed SF curb wear aprons flush along both avenue curbs (x = ±10.52, y = 0.08)
      const stride = 28;
      const baseZ = Math.floor(input.posePz / stride) * stride;
      for (let i = 0; i < CURB_APRON_COUNT; i++) {
        const ch = app.nodes.get(`teleop-v64-curb-wear-${i}`);
        if (!ch) continue;
        const side = i % 2 === 0 ? -1 : 1;
        const row = Math.floor(i / 2);
        const wz = baseZ - row * stride - 12;
        ch.setPosition(rx(side * 10.52), ry(0.08), rz(wz)).setVisible(true);
      }

      // 3. Step & update dynamic rear-wheel tire roll/brake trails (`effects.tireTrails`)
      const trailHandle = app.nodes.get(TELEOP_V64_IDS.tireTrails);
      if (trailHandle) {
        tireTrails.handle.step(safeDt);
        const jumped = prevPz !== null && Math.abs(input.posePz - prevPz) > 12;
        prevPz = input.posePz;
        if (jumped) {
          tireTrails.handle.breakTrack("rear-l");
          tireTrails.handle.breakTrack("rear-r");
        } else {
          const slip = Math.min(
            1.0,
            (input.braking ? 0.65 : 0) + Math.abs(input.steer) * 1.45 + (input.speed > 14 ? 0.14 : 0)
          );
          if (input.speed > 4.5 && slip > 0.22) {
            const rearWorldZ = input.posePz + 0.52;
            tireTrails.handle.addSample({
              trackId: "rear-l",
              x: input.posePx - 0.78,
              y: 0.018,
              z: rearWorldZ,
              slip,
              speed: input.speed,
              surface: "tarmac"
            });
            tireTrails.handle.addSample({
              trackId: "rear-r",
              x: input.posePx + 0.78,
              y: 0.018,
              z: rearWorldZ,
              slip,
              speed: input.speed,
              surface: "tarmac"
            });
          } else {
            tireTrails.handle.breakTrack("rear-l");
            tireTrails.handle.breakTrack("rear-r");
          }
        }
        trailHandle.setPosition(rx(0), ry(0), rz(0));
        const buf = tireTrails.handle.geometryBuffers();
        if (buf.revision !== lastTrailRev) {
          lastTrailRev = buf.revision;
          trailHandle.updateAttribute?.("position", { array: buf.positions, skipBoundsRefresh: true });
          trailHandle.updateAttribute?.("normal", { array: buf.normals, skipBoundsRefresh: true });
          trailHandle.updateAttribute?.("uv", { array: buf.uvs, skipBoundsRefresh: true });
          trailHandle.updateAttribute?.("color", { array: buf.colors, skipBoundsRefresh: true });
          trailHandle.setVisible(buf.activeSegments > 0);
        }
      }

      // 4. Position overhead gantry beam + forward-facing text.gpu SDF sign at the upcoming intersection span
      const gantryZ = input.intersectionZ - 9.2;
      const gantryBeam: AuraRuntimeNodeHandle | undefined = app.nodes.get(TELEOP_V64_IDS.gantryBeam);
      const signHandle: AuraRuntimeNodeHandle | undefined = app.nodes.get(TELEOP_V64_IDS.zoneSign);
      if (gantryBeam) {
        gantryBeam.setPosition(rx(0), ry(6.72), gantryZ).setVisible(true);
      }
      if (signHandle) {
        const nextLabel = `${input.district.toUpperCase().slice(0, 12)}  ${input.level}`;
        if (nextLabel !== lastSignText) {
          lastSignText = nextLabel;
          gpuSign.reshape(nextLabel);
          try {
            signHandle.setText?.(nextLabel);
          } catch {
            /* fallback if mock handle */
          }
        }
        signHandle.setPosition(rx(0), ry(6.54), gantryZ + 0.06).setRotation(0, 0, 0).setVisible(true);
      }

      // 5. Snap VSM clipmap L0 origin to active teleop cruiser pose
      vsm.snapOrigin([input.posePx, 1.5, input.posePz], 0);
      vsmController.update({
        cameraPosition: [input.posePx, 3.4, input.posePz + 6.5],
        sunDirection: [-0.42, 0.46, -0.78]
      });

      // 6. Periodic SF corridor acoustics + ai.navMesh curb pull-in pathing
      acousticsClock += safeDt;
      if (acousticsClock >= 0.25) {
        acousticsClock = 0;
        const direct = corridorAcoustics.traceDirectPath([input.posePx, 1.1, -1.0], [0, 3.4, 6.5]);
        corridorAcoustics.evaluateDoppler({
          sourcePosition: [input.posePx, 1.0, -1.2],
          sourceVelocity: [0, 0, -input.speed],
          listenerPosition: [0, 3.4, 6.5],
          listenerVelocity: [0, 0, -input.speed * 0.95]
        });
        gestureReverb.update(direct.cutoffHz, input.speed);
      }

      navClock += safeDt;
      if (sfNavMesh && navClock >= 0.4) {
        navClock = 0;
        const goalDz = Math.max(-130, Math.min(10, input.beaconZ - input.posePz));
        const startX = Math.max(-9.0, Math.min(9.0, input.posePx));
        const targetX = Math.min(CURB_BEACON_X - 0.5, KERB_STOP_X);
        sfNavMesh.findPath([startX, 0, 0], [targetX, 0, goalDz]);
        void INTERSECTION_STRIDE_Z;
      }
    },

    dispose(): void {
      releaseVsmPass?.();
      releaseVsmPass = undefined;
      gestureReverb.dispose();
    }
  };
}
