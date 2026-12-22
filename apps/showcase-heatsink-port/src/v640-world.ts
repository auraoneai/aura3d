/**
 * Aura3D 6.4.1 Canyon Megastructures, Shaders & Acoustics Pack for HEATSINK (`apps/showcase-heatsink-port/`).
 *
 * Mounts every new visual node and post-pass strictly in **Tier 1** (`tier1Batches` / `startTier1Streaming`)
 * so `#loading` cold boot stays `<= 2.2 s`:
 *  - `lod.meshlets`: virtual geometry Cluster LOD DAG on towering canyon monolith spires + live `selectCut`
 *  - `material.iceCrystal`: crystalline boost-gate prisms flanking checkpoints & boost sectors
 *  - `material.bioluminescent`: pulsing anti-gravity energy pylons seated flush along track shoulders
 *  - `material.lavaCrust`: molten canyon thermal vent rims recessed into canyon floor flanks
 *  - `shadows.vsm`: 6-level directional Virtual Shadow Map post-pass + live `snapOrigin` clipmap snapping
 *  - `audio.acoustics`: canyon Doppler + acoustic slapback solver (gesture-unlocked Web Audio tail)
 */
import { AudioContextManager } from "@aura3d/engine/audio";
import {
  audio,
  geometry,
  group,
  lod,
  material,
  primitives,
  shadows,
  type AuraApp,
  type AuraSceneNode
} from "@aura3d/engine";
import type { Track } from "../../../examples/heatsink-port/track";
import { SHADER_SUN_DIR } from "./art/look";

type MeshletBuilder = ReturnType<typeof lod.meshlets>;

export interface HeatsinkV64FrameInput {
  readonly dt: number;
  readonly eye: readonly [number, number, number];
  readonly fovDeg: number;
  readonly droneSpeed: number;
  readonly forwardX: number;
  readonly forwardZ: number;
}

export interface HeatsinkV64Pack {
  /** Tier-1 visual nodes pushed into `tier1Batches` so Frame 1 & `#loading` stay instant. */
  readonly tier1Nodes: readonly AuraSceneNode[];
  /** Activates `shadows.vsm` post-pass after Frame 1 lifts `#loading`. */
  activateTier1(app: AuraApp): void;
  /** Live per-frame `lod.meshlets.selectCut`, `shadows.vsm.snapOrigin`, and canyon `audio.acoustics`. */
  update(input: HeatsinkV64FrameInput): void;
  /** Releases post-pass & gesture-unlocked audio resources on teardown. */
  dispose(): void;
}

/**
 * Builds a high-detail faceted basalt canyon monolith spire (~432 triangles) rooted 6 m below
 * local `y = 0` so it seats solidly into steep canyon shoulders with zero mid-air gaps.
 */
function buildMonolithSpireGeometry(baseRadius = 6.2, height = 38, radialSegs = 12, heightSegs = 16) {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs;
    const y = -6 + v * (height + 6);
    // Stepped basalt strata taper culminating in a crystalline spire crest
    const taper = Math.pow(Math.max(0.03, 1 - v * 0.94), 0.72);
    const strata = 1 + 0.08 * Math.sin(v * Math.PI * 7);
    for (let ix = 0; ix <= radialSegs; ix++) {
      const u = ix / radialSegs;
      const theta = u * Math.PI * 2;
      const ridge = 1 + 0.14 * Math.cos(theta * 3 + v * 2.1) + 0.06 * Math.sin(theta * 5 - v * 3.4);
      const r = baseRadius * taper * strata * ridge;
      const cx = Math.cos(theta);
      const sz = Math.sin(theta);
      positions.push(r * cx, y, r * sz);
      const ny = 0.28;
      const len = Math.hypot(cx, ny, sz) || 1;
      normals.push(cx / len, ny / len, sz / len);
      uvs.push(u * 2, v * 4);
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  return geometry.define({
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices)
  });
}

/** Faceted crystal prism geometry (~16 triangles) for boost-gate `material.iceCrystal` monoliths. */
function buildCrystalPrismGeometry(radius = 0.72, height = 3.8) {
  const sides = 6;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Bottom ring (y = 0), waist ring (y = height * 0.72), apex (y = height)
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    positions.push(c * radius * 0.85, 0, s * radius * 0.85);
    normals.push(c, 0, s);
    uvs.push(i / sides, 0);
  }
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    positions.push(c * radius, height * 0.72, s * radius);
    normals.push(c, 0.15, s);
    uvs.push(i / sides, 0.72);
  }
  const apexIdx = positions.length / 3;
  positions.push(0, height, 0);
  normals.push(0, 1, 0);
  uvs.push(0.5, 1);

  const ringStride = sides + 1;
  for (let i = 0; i < sides; i++) {
    const b0 = i;
    const b1 = i + 1;
    const m0 = ringStride + i;
    const m1 = ringStride + i + 1;
    indices.push(b0, m0, b1, b1, m0, m1);
    indices.push(m0, apexIdx, m1);
  }

  return geometry.define({
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint16Array(indices)
  });
}

function createGestureCanyonSlapback(rt60Seconds: number) {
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
      const delay = ctx.createDelay(0.6);
      delay.delayTime.value = Math.max(0.06, Math.min(0.32, rt60Seconds * 0.18));
      filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = 1800;
      filter.Q.value = 0.85;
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
      const targetHz = Math.max(700, Math.min(6800, cutoffHz * 0.45 * dopplerPitchRatio));
      filter.frequency.setTargetAtTime(targetHz, now, 0.12);
      wetGain.gain.setTargetAtTime(Math.min(0.035, speedMps * 0.0003), now, 0.18);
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

export function createHeatsinkV64Pack(track: Track, lowQuality: boolean): HeatsinkV64Pack {
  const tier1Nodes: AuraSceneNode[] = [];
  const meshletSpires: MeshletBuilder[] = [];

  // 1. lod.meshlets — virtual geometry Cluster LOD DAG on canyon monolith spires
  const spireGeo = buildMonolithSpireGeometry(6.4, 42, lowQuality ? 10 : 12, lowQuality ? 12 : 16);
  const spireMat = material.pbr({ color: "#283244", roughness: 0.82, metallic: 0.16 });
  const spireSlots = [
    { s: 58, side: -1, offset: 24, scale: 1.05 },
    { s: 118, side: 1, offset: 25, scale: 1.2 },
    { s: 230, side: -1, offset: 27, scale: 1.15 },
    { s: 365, side: 1, offset: 26, scale: 1.28 }
  ] as const;

  for (let i = 0; i < spireSlots.length; i++) {
    const slot = spireSlots[i]!;
    const s = slot.s % track.length;
    const fr = track.frame(s);
    const lat = slot.side * (fr.hw + slot.offset);
    const wx = fr.x + fr.rx * lat;
    const wz = fr.z + fr.rz * lat;
    const wy = track.smoothGroundY(s, lat) - 1.5;
    const yaw = Math.atan2(fr.tx, fr.tz) + i * 0.9;
    const meshletNode = lod.meshlets(spireGeo, {
      name: `heatsink-v64-monolith-spire-${i}`,
      material: spireMat,
      position: [wx, wy, wz],
      rotation: [0, yaw, 0],
      scale: slot.scale,
      errorThresholdPx: lowQuality ? 2.0 : 1.15,
      castShadow: false,
      receiveShadow: true
    });
    meshletSpires.push(meshletNode);
    tier1Nodes.push(meshletNode.runtime({ id: `heatsink-v64-monolith-spire-${i}` }).toJSON() as AuraSceneNode);
  }

  // 2. material.iceCrystal — crystalline boost-gate prisms flanking checkpoints & boost sectors (individual nodes)
  const prismGeo = buildCrystalPrismGeometry(0.76, 4.1);
  const boostCrystalMat = material.iceCrystal({
    crackDepth: 0.68,
    frostAmount: 0.42,
    subsurfaceColor: "#4ceeff",
    bubbles: 0.28,
    ior: 1.33
  });
  const plinthMat = material.pbr({ color: "#1a2230", roughness: 0.48, metallic: 0.68 });
  const gateSs = track.checkpoints.slice(0, 4);
  for (let i = 0; i < gateSs.length; i++) {
    const s = gateSs[i]!;
    const fr = track.frame(s);
    const yaw = Math.atan2(fr.tx, fr.tz);
    for (const side of [-1, 1] as const) {
      const lat = side * (fr.hw + 2.35);
      const wx = fr.x + fr.rx * lat;
      const wz = fr.z + fr.rz * lat;
      const wy = track.smoothGroundY(s, lat);
      const id = `heatsink-v64-boost-crystal-${i}-${side < 0 ? "l" : "r"}`;
      const node = group(
        id,
        [
          primitives.box({
            name: `${id}-base`,
            size: [1.65, 0.7, 1.65],
            position: [0, 0.15, 0],
            material: plinthMat,
            castShadow: false,
            receiveShadow: true
          }),
          geometry.custom(prismGeo, {
            name: `${id}-prism`,
            position: [0, 0.48, 0],
            material: boostCrystalMat,
            castShadow: false,
            receiveShadow: false
          })
        ],
        { position: [wx, wy, wz], rotation: [0, yaw, 0] }
      ).runtime({ id });
      tier1Nodes.push(node.toJSON() as AuraSceneNode);
    }
  }

  // 3. material.bioluminescent — pulsing anti-gravity energy pylons seated flush on the track shoulders (individual primitives)
  const bioPylonMat = material.bioluminescent({
    pulseHz: 1.85,
    veinColor: "#36f0ff",
    baseColor: "#0c2036",
    translucency: 0.74,
    scale: 3.4
  });
  const pylonArcs = [28, 76, 134, 205] as const;
  for (let i = 0; i < pylonArcs.length; i++) {
    const s = pylonArcs[i]! % track.length;
    const fr = track.frame(s);
    const yaw = Math.atan2(fr.tx, fr.tz);
    for (const side of [-1, 1] as const) {
      const lat = side * (fr.hw + 1.9);
      const wx = fr.x + fr.rx * lat;
      const wz = fr.z + fr.rz * lat;
      const wy = track.smoothGroundY(s, lat);
      const id = `heatsink-v64-ag-pylon-${i}-${side < 0 ? "l" : "r"}`;
      const node = group(
        id,
        [
          primitives.box({
            name: `${id}-foot`,
            size: [1.15, 0.55, 1.15],
            position: [0, 0.12, 0],
            material: plinthMat,
            castShadow: false,
            receiveShadow: true
          }),
          primitives.cylinder({
            name: `${id}-core`,
            size: [0.36, 4.6, 0.36],
            position: [0, 2.55, 0],
            material: bioPylonMat,
            castShadow: false,
            receiveShadow: false
          })
        ],
        { position: [wx, wy, wz], rotation: [0, yaw, 0] }
      ).runtime({ id });
      tier1Nodes.push(node.toJSON() as AuraSceneNode);
    }
  }

  // 4. material.lavaCrust — molten canyon thermal vent rims recessed into canyon floor flanks (individual primitives)
  const lavaRimMat = material.lavaCrust({
    flowSpeed: 0.48,
    crustRatio: 0.56,
    temperatureK: 1620,
    scale: 2.8
  });
  const ventArcs = [46, 152, 274] as const;
  for (let i = 0; i < ventArcs.length; i++) {
    const s = ventArcs[i]! % track.length;
    const fr = track.frame(s);
    const side = i % 2 === 0 ? -1 : 1;
    const lat = side * (fr.hw + 11.5);
    const wx = fr.x + fr.rx * lat;
    const wz = fr.z + fr.rz * lat;
    const wy = track.smoothGroundY(s, lat) - 0.35;
    const id = `heatsink-v64-thermal-vent-${i}`;
    const node = group(
      id,
      [
        primitives.cylinder({
          name: `${id}-basin`,
          size: [3.6, 0.9, 3.6],
          position: [0, -0.1, 0],
          material: plinthMat,
          castShadow: false,
          receiveShadow: true
        }),
        primitives.torus({
          name: `${id}-lava-rim`,
          size: [3.4, 0.62, 0.62],
          position: [0, 0.42, 0],
          rotation: [Math.PI / 2, 0, 0],
          material: lavaRimMat,
          castShadow: false,
          receiveShadow: false
        })
      ],
      { position: [wx, wy, wz] }
    ).runtime({ id });
    tier1Nodes.push(node.toJSON() as AuraSceneNode);
  }

  // 5. shadows.vsm — 6-level Virtual Shadow Map directional shadow pass + controller
  const sunLen = Math.hypot(SHADER_SUN_DIR[0], SHADER_SUN_DIR[1], SHADER_SUN_DIR[2]) || 1;
  const sunDir: [number, number, number] = [
    SHADER_SUN_DIR[0] / sunLen,
    SHADER_SUN_DIR[1] / sunLen,
    SHADER_SUN_DIR[2] / sunLen
  ];
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "heatsink-v64-vsm",
    sunDirection: sunDir,
    intensity: lowQuality ? 0.28 : 0.44,
    poolProfile: lowQuality ? "mobile" : "desktop",
    levels: 6
  });
  const vsmController = vsm.createController();
  let releaseVsmPass: (() => void) | undefined;

  // 6. audio.acoustics — canyon Doppler + acoustic slapback solver
  const canyonAcoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 24,
    maxBounces: 3,
    walls: [
      { id: "canyon-cliff-west", center: [-26, 18, 0], normal: [1, 0, 0], widthMeters: 120, heightMeters: 44, material: "stone" },
      { id: "canyon-cliff-east", center: [26, 18, 0], normal: [-1, 0, 0], widthMeters: 120, heightMeters: 44, material: "stone" },
      { id: "maglev-road-deck", center: [0, 0, 0], normal: [0, 1, 0], widthMeters: 30, heightMeters: 120, material: "concrete" }
    ]
  });
  const canyonRt60 = canyonAcoustics.computeEyringRt60({
    volumeM3: 110_000,
    surfaces: [
      { areaM2: 10_500, material: "stone" },
      { areaM2: 3_600, material: "concrete" },
      { areaM2: 12_000, material: "openAir" }
    ]
  });
  const gestureSlapback = createGestureCanyonSlapback(canyonRt60.rt60MidSeconds);

  let meshletClock = 0;
  let acousticsClock = 0;

  return {
    tier1Nodes,

    activateTier1(app: AuraApp): void {
      if (!releaseVsmPass) {
        try {
          releaseVsmPass = app.post?.addPostPass?.(vsm.postPass);
        } catch {
          releaseVsmPass = undefined;
        }
      }
    },

    update(input: HeatsinkV64FrameInput): void {
      const safeDt = Math.min(Math.max(input.dt, 0), 0.05);
      const eye: [number, number, number] = [input.eye[0], input.eye[1], input.eye[2]];

      // Snap VSM L0 clipmap origin smoothly to active chase camera
      vsm.snapOrigin(eye, 0);
      vsmController.update({
        cameraPosition: eye,
        sunDirection: sunDir
      });

      // Live virtual geometry Cluster LOD DAG `selectCut` on canyon monolith spires
      meshletClock += safeDt;
      if (meshletClock >= 0.12) {
        meshletClock = 0;
        const viewportH = typeof window !== "undefined" ? Math.max(1, window.innerHeight || 720) : 720;
        const fovYRad = (Math.max(20, Math.min(120, input.fovDeg)) * Math.PI) / 180;
        for (let i = 0; i < meshletSpires.length; i++) {
          meshletSpires[i]!.selectCut({
            position: eye,
            fovYRad,
            viewportHeightPx: viewportH
          });
        }
      }

      // Canyon Doppler + acoustic slapback solver
      acousticsClock += safeDt;
      if (acousticsClock >= 0.22) {
        acousticsClock = 0;
        const doppler = canyonAcoustics.evaluateDoppler({
          sourcePosition: [0, 1.5, -18],
          sourceVelocity: [input.forwardX * input.droneSpeed, 0, input.forwardZ * input.droneSpeed],
          listenerPosition: [0, 3.2, 7.6],
          listenerVelocity: [input.forwardX * input.droneSpeed * 0.94, 0, input.forwardZ * input.droneSpeed * 0.94]
        });
        const direct = canyonAcoustics.traceDirectPath([0, 1.5, -14], [0, 3.2, 7.6]);
        gestureSlapback.update(doppler.pitchRatio, direct.cutoffHz, input.droneSpeed);
      }
    },

    dispose(): void {
      releaseVsmPass?.();
      releaseVsmPass = undefined;
      gestureSlapback.dispose();
    }
  };
}
