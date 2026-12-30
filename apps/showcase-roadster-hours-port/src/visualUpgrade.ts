/**
 * Aura3D 6.4.2 visual & systems uplift for Saltwind Highway (`apps/showcase-roadster-hours-port/`).
 *
 * Evaluates synchronously before `examples/roadster-hours-port/main` so `SALTWIND_LOOK` drives
 * wet twilight-dusk coastal asphalt, balanced HDRI IBL, and clean AgX post-processing.
 * After `app.ready()`, mounts the wheel-split Meshy Spyder immediately and defers non-critical
 * secondary/distant props to after the first rendered frame to keep cold-load fast (<2.5 s):
 *  - `material.wetCarPaint`: rain-beaded coastal roadster clearcoat rear aero trim + loopback ghost chassis
 *  - `material.wearLayer`: scuffed coastal tarmac & shoulder curb blocks tracking the highway verge
 *  - `effects.tireTrails`: live rear-wheel tarmac drift skidmark ribbons behind the Meshy Spyder
 *  - `shadows.vsm`: 6-level Virtual Shadow Map directional shadow pass & Float64 clipmap origin snapping
 *  - `audio.acoustics`: ray-traced coastal cliff & canyon tunnel acoustic reverb / Doppler solver
 *  - `net.room` + `net.predict`: 100% offline local loopback ghost-car replay via `net.createLoopbackPair()`
 */
import {
  audio,
  defineAuraAssets,
  effects,
  geometry,
  group,
  instances,
  material,
  model,
  net,
  primitives,
  shadows,
  world,
  type AuraApp,
  type AuraRuntimeNodeHandle,
  type AuraTransformSpec
} from "@aura3d/engine";
import { SALTWIND_LOOK, type SaltwindLookRow, type SaltwindVariant } from "../../../examples/roadster-hours-port/art/look";
import { mountVsm } from "../../../examples/shared/vsm-node";

const WAVE2_SALTWIND_ASSETS = defineAuraAssets({
  saltwindSpyderBody: {
    type: "model",
    format: "glb",
    url: "/models/wave2/saltwind-spyder-body.glb?v=1caa07da0123",
    hash: "sha256-1caa07da0123acfcdf9f90ca2af132ca50784ad4d071f2e29560faf2f4df86f0",
    bounds: [1.9036, 0.5391, 0.8859],
    sizeBytes: 1792648
  },
  saltwindSpyderWheelL: {
    type: "model",
    format: "glb",
    url: "/models/wave2/saltwind-spyder-wheel-l.glb?v=e1a98f62ed1f",
    hash: "sha256-e1a98f62ed1f4b312d5d092305bdb66f99714c8261dba471e0c4953649ca61e2",
    bounds: [0.3051, 0.2915, 0.1347],
    sizeBytes: 705048
  },
  saltwindSpyderWheelR: {
    type: "model",
    format: "glb",
    url: "/models/wave2/saltwind-spyder-wheel-r.glb?v=7a3ed4523dc2",
    hash: "sha256-7a3ed4523dc24fd6fff434a308822b44c810a056deaf042a324f3cd0be43f812",
    bounds: [0.2964, 0.2916, 0.1342],
    sizeBytes: 703236
  }
});

/** Measured model-space geometry of Saltwind Spyder (nose -X -> Ry(-PI/2) faces -Z; road sits at y = -0.62 in car-body frame). */
const SPYDER_SPEC = Object.freeze({
  scale: 4.44 / 1.9036,
  yMin: -0.2724,
  chassisGroundY: -0.62,
  wheelRad: 0.145,
  frontX: -0.526,
  rearX: 0.556,
  wheelCenterY: -0.1274,
  mountZL: -0.3094,
  mountZR: 0.3106
});

const LEGACY_CAR_IDS = [
  "car-body",
  "car-driver-idol",
  "car-steering-rim",
  "car-steering-spoke",
  "car-stripes",
  "car-chrome",
  "car-seats",
  "car-wood",
  "car-cockpit",
  "car-driver-skin",
  "car-driver-hair",
  "car-glass",
  "car-headlamps",
  "car-taillamps",
  "car-wheel-fl",
  "car-wheel-fr",
  "car-wheel-rl",
  "car-wheel-rr",
  "car-rim-fl",
  "car-rim-fr",
  "car-rim-rl",
  "car-rim-rr",
  "car-rotor-fl",
  "car-rotor-fr",
  "car-rotor-rl",
  "car-rotor-rr",
  "car-blur-fl",
  "car-blur-fr",
  "car-blur-rl",
  "car-blur-rr"
] as const;

const SHOULDER_CURB_COUNT = 6;

function writeEulerScaleMatrix(
  out: Float32Array,
  offset: number,
  px: number,
  py: number,
  pz: number,
  rx: number,
  ry: number,
  rz: number,
  sx: number,
  sy: number,
  sz: number
): void {
  const cx = Math.cos(rx), sxr = Math.sin(rx);
  const cy = Math.cos(ry), syr = Math.sin(ry);
  const cz = Math.cos(rz), szr = Math.sin(rz);
  const m00 = cy * cz;
  const m01 = sxr * syr * cz - cx * szr;
  const m02 = cx * syr * cz + sxr * szr;
  const m10 = cy * szr;
  const m11 = sxr * syr * szr + cx * cz;
  const m12 = cx * syr * szr - sxr * cz;
  const m20 = -syr;
  const m21 = sxr * cy;
  const m22 = cx * cy;
  out[offset + 0] = m00 * sx;
  out[offset + 1] = m10 * sx;
  out[offset + 2] = m20 * sx;
  out[offset + 3] = 0;
  out[offset + 4] = m01 * sy;
  out[offset + 5] = m11 * sy;
  out[offset + 6] = m21 * sy;
  out[offset + 7] = 0;
  out[offset + 8] = m02 * sz;
  out[offset + 9] = m12 * sz;
  out[offset + 10] = m22 * sz;
  out[offset + 11] = 0;
  out[offset + 12] = px;
  out[offset + 13] = py;
  out[offset + 14] = pz;
  out[offset + 15] = 1;
}

function writeLookMatrix(
  out: Float32Array,
  offset: number,
  px: number,
  py: number,
  pz: number,
  vx: number,
  vy: number,
  vz: number,
  scale: number,
  wingRoll: number
): void {
  const len = Math.hypot(vx, vy, vz) || 1;
  const fx = vx / len, fy = vy / len, fz = vz / len;
  let rx = fz, ry = 0, rz = -fx;
  const rLen = Math.hypot(rx, ry, rz);
  if (rLen > 1e-4) { rx /= rLen; rz /= rLen; } else { rx = 1; ry = 0; rz = 0; }
  const ux = fy * rz - fz * ry;
  const uy = fz * rx - fx * rz;
  const uz = fx * ry - fy * rx;
  const cr = Math.cos(wingRoll), sr = Math.sin(wingRoll);
  const rrx = (rx * cr + ux * sr) * scale;
  const rry = (ry * cr + uy * sr) * scale;
  const rrz = (rz * cr + uz * sr) * scale;
  const uux = (-rx * sr + ux * cr) * scale;
  const uuy = (-ry * sr + uy * cr) * scale;
  const uuz = (-rz * sr + uz * cr) * scale;
  out[offset + 0] = rrx;
  out[offset + 1] = rry;
  out[offset + 2] = rrz;
  out[offset + 3] = 0;
  out[offset + 4] = uux;
  out[offset + 5] = uuy;
  out[offset + 6] = uuz;
  out[offset + 7] = 0;
  out[offset + 8] = fx * scale;
  out[offset + 9] = fy * scale;
  out[offset + 10] = fz * scale;
  out[offset + 11] = 0;
  out[offset + 12] = px;
  out[offset + 13] = py;
  out[offset + 14] = pz;
  out[offset + 15] = 1;
}

function wrapAngle(a: number): number {
  let v = a;
  while (v > Math.PI) v -= Math.PI * 2;
  while (v < -Math.PI) v += Math.PI * 2;
  return v;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
interface LiveAppRegistry { readonly all?: () => readonly AuraApp[] }

const ROUTE_UPGRADES: Record<SaltwindVariant, Partial<SaltwindLookRow>> = {
  sunbreak: {
    environmentIntensity: 0.84,
    sun: { elevationDeg: 19, azimuthDeg: -112, color: "#ffdfb0", intensity: 3.8 },
    fill: { kind: "sea-bounce", color: "#72b8e4", intensity: 0.54, elevationDeg: 14, azimuthDeg: 62 },
    sky: { zenith: "#1450b6", horizon: "#78bce8", band: "#f8d4a6", bandAmount: 0.14, clouds: [0.22, 0.14], night: 0 },
    ambient: { sky: "#76b0e4", skyGain: 0.54, ground: "#9e8b70", groundGain: 0.26 },
    fog: { color: "#7ab4e2", near: 1800, far: 6800, density: 0.000028 },
    surfaces: {
      ...SALTWIND_LOOK.sunbreak.surfaces,
      asphalt: [0.022, 0.026, 0.036],
      roadGloss: 0.34,
      beam: 0.45,
      tail: 0.12,
      lampPool: 0.25,
      sheen: 0.42
    },
    gantry: { frame: "#e9e4d6", glow: "#e63928", glowAmount: 1.05 },
    post: {
      bloom: { intensity: 0.58, threshold: 1.08, scatter: 0.56 },
      flare: 0.1,
      grain: 0.012,
      heat: { amount: 0, startMetres: 40 },
      autoExposure: false,
      vignette: 0.16
    },
    grade: { exposure: 1.02, contrast: 1.13, saturation: 1.18, vibrance: 0.28, temperature: 0.02, tint: 0 }
  },
  redline: {
    environmentIntensity: 0.86,
    fill: { kind: "violet-rim", color: "#7aaae4", intensity: 0.62, elevationDeg: 18, azimuthDeg: 148 },
    ambient: { sky: "#769ed8", skyGain: 0.6, ground: "#b87046", groundGain: 0.4 },
    surfaces: {
      ...SALTWIND_LOOK.redline.surfaces,
      asphalt: [0.024, 0.027, 0.036],
      roadGloss: 0.34,
      beam: 0.45,
      tail: 0.12,
      lampPool: 0.22,
      sheen: 0.42
    },
    gantry: { frame: "#2b2a2e", glow: "#e63928", glowAmount: 1.1 },
    post: {
      bloom: { intensity: 0.62, threshold: 1.08, scatter: 0.56 },
      flare: 0.1,
      grain: 0.016,
      heat: { amount: 1, startMetres: 40 },
      autoExposure: false,
      vignette: 0.16
    },
    grade: { exposure: 1.02, contrast: 1.13, saturation: 1.18, vibrance: 0.28, temperature: 0.01, tint: 0 }
  },
  halo: {
    environmentIntensity: 0.96,
    sun: { elevationDeg: 24, azimuthDeg: 25, color: "#bed0ff", intensity: 1.0 },
    fill: { kind: "city-glow", color: "#a8d2de", intensity: 0.86, elevationDeg: -60, azimuthDeg: 0 },
    ambient: { sky: "#6682c4", skyGain: 0.56, ground: "#88aeb8", groundGain: 0.48 },
    surfaces: {
      ...SALTWIND_LOOK.halo.surfaces,
      asphalt: [0.018, 0.022, 0.034],
      roadGloss: 0.3,
      beam: 1.35,
      tail: 0.38,
      lampPool: 0.95,
      sheen: 0.62
    },
    gantry: { frame: "#cfd8de", glow: "#ff3428", glowAmount: 1.55 },
    post: {
      bloom: { intensity: 0.86, threshold: 1.02, scatter: 0.62 },
      flare: 0.12,
      grain: 0.018,
      heat: { amount: 0, startMetres: 40 },
      autoExposure: false,
      vignette: 0.22
    },
    grade: { exposure: 1.06, contrast: 1.14, saturation: 1.2, vibrance: 0.32, temperature: -0.06, tint: 0 }
  }
};

function patchSaltwindLookTable(): void {
  const table = SALTWIND_LOOK as Record<SaltwindVariant, Mutable<SaltwindLookRow>>;
  for (const variant of ["sunbreak", "redline", "halo"] as const) {
    Object.assign(table[variant], ROUTE_UPGRADES[variant]);
  }
}

function buildSpyderGroup(wetTrimMat: ReturnType<typeof material.wetCarPaint>) {
  const frameY = SPYDER_SPEC.chassisGroundY - SPYDER_SPEC.yMin * SPYDER_SPEC.scale;
  const makeFrontWheel = (
    steerId: string,
    spinId: string,
    wheelAsset: typeof WAVE2_SALTWIND_ASSETS.saltwindSpyderWheelL | typeof WAVE2_SALTWIND_ASSETS.saltwindSpyderWheelR,
    x: number,
    y: number,
    z: number
  ) =>
    group(
      steerId,
      [
        group(
          spinId,
          [model(wheelAsset, { scaleMode: "world", name: `${spinId}-mesh`, castShadow: true, receiveShadow: true })]
        ).runtime({ id: spinId })
      ],
      { position: [x, y, z] }
    ).runtime({ id: steerId });

  const makeRearWheel = (
    spinId: string,
    wheelAsset: typeof WAVE2_SALTWIND_ASSETS.saltwindSpyderWheelL | typeof WAVE2_SALTWIND_ASSETS.saltwindSpyderWheelR,
    x: number,
    y: number,
    z: number
  ) =>
    group(
      spinId,
      [model(wheelAsset, { scaleMode: "world", name: `${spinId}-mesh`, castShadow: true, receiveShadow: true })],
      { position: [x, y, z] }
    ).runtime({ id: spinId });

  return group(
    "wave2-saltwind-spyder",
    [
      group(
        "wave2-saltwind-spyder-frame",
        [
          model(WAVE2_SALTWIND_ASSETS.saltwindSpyderBody, {
            scaleMode: "world",
            name: "wave2-saltwind-spyder-body",
            castShadow: true,
            receiveShadow: true
          }),
          // Rain-beaded clearcoat aerodynamic ducktail lip accent (`material.wetCarPaint`).
          primitives.box({
            name: "wave2-saltwind-wet-ducktail",
            size: [0.16, 0.045, 0.68],
            position: [0.84, 0.145, 0],
            rotation: [0, 0, 0.18],
            material: wetTrimMat,
            castShadow: false,
            receiveShadow: true
          }),
          makeFrontWheel("spyder-wheel-fl-steer", "spyder-wheel-fl-spin", WAVE2_SALTWIND_ASSETS.saltwindSpyderWheelL, SPYDER_SPEC.frontX, SPYDER_SPEC.wheelCenterY, SPYDER_SPEC.mountZL),
          makeFrontWheel("spyder-wheel-fr-steer", "spyder-wheel-fr-spin", WAVE2_SALTWIND_ASSETS.saltwindSpyderWheelR, SPYDER_SPEC.frontX, SPYDER_SPEC.wheelCenterY, SPYDER_SPEC.mountZR),
          makeRearWheel("spyder-wheel-rl-spin", WAVE2_SALTWIND_ASSETS.saltwindSpyderWheelL, SPYDER_SPEC.rearX, SPYDER_SPEC.wheelCenterY, SPYDER_SPEC.mountZL),
          makeRearWheel("spyder-wheel-rr-spin", WAVE2_SALTWIND_ASSETS.saltwindSpyderWheelR, SPYDER_SPEC.rearX, SPYDER_SPEC.wheelCenterY, SPYDER_SPEC.mountZR)
        ],
        {
          position: [0, frameY, 0],
          rotation: [0, -Math.PI / 2, 0],
          scale: [SPYDER_SPEC.scale, SPYDER_SPEC.scale, SPYDER_SPEC.scale]
        }
      )
    ]
  ).runtime({ id: "wave2-saltwind-spyder", tags: ["primarySubject", "primaryVehicle", "player"] });
}

interface GhostPoseInput {
  readonly targetX: number;
  readonly targetY: number;
  readonly targetZ: number;
  readonly targetYaw: number;
  readonly vx: number;
  readonly vz: number;
}

interface GhostPoseState {
  readonly position: readonly [number, number, number];
  readonly velocity: readonly [number, number, number];
  readonly yaw: number;
}

function encodeGhostPose(tick: number, x: number, y: number, z: number, vx: number, vz: number, yaw: number): Uint8Array {
  const buf = new ArrayBuffer(28);
  const view = new DataView(buf);
  view.setUint32(0, tick >>> 0, true);
  view.setFloat32(4, x, true);
  view.setFloat32(8, y, true);
  view.setFloat32(12, z, true);
  view.setFloat32(16, vx, true);
  view.setFloat32(20, vz, true);
  view.setFloat32(24, yaw, true);
  return new Uint8Array(buf);
}

function decodeGhostPose(bytes: Uint8Array): { tick: number; x: number; y: number; z: number; vx: number; vz: number; yaw: number } | null {
  if (bytes.byteLength < 28) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    tick: view.getUint32(0, true),
    x: view.getFloat32(4, true),
    y: view.getFloat32(8, true),
    z: view.getFloat32(12, true),
    vx: view.getFloat32(16, true),
    vz: view.getFloat32(20, true),
    yaw: view.getFloat32(24, true)
  };
}

function mountWave2SaltwindUpgrades(app: AuraApp): () => void {
  const add = app.nodes.add?.bind(app.nodes);
  if (!add) return () => {};

  // 1. Mount wheel-split Meshy Saltwind Spyder + rain-beaded clearcoat trim (`material.wetCarPaint`) immediately.
  const wetCarPaintMat = material.wetCarPaint({
    color: "#a81a24",
    rainBeads: 0.64,
    roadSpray: 0.32,
    flakes: true,
    clearcoat: 1.0,
    wheelBaseZ: 1.38,
    sprayHeight: 0.46
  });
  const ghostCarPaintMat = material.wetCarPaint({
    color: "#1e6aa8",
    rainBeads: 0.72,
    roadSpray: 0.24,
    flakes: true,
    clearcoat: 1.0,
    wheelBaseZ: 1.38,
    sprayHeight: 0.44
  });

  if (!app.nodes.has("wave2-saltwind-spyder")) {
    add(buildSpyderGroup(wetCarPaintMat));
  }

  // 2. 6-level Virtual Shadow Map directional pass (`shadows.vsm`).
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades.
    enabled: false,
    name: "saltwind-v64-vsm",
    sunDirection: [-0.35, 0.34, -0.87],
    intensity: 0.62,
    poolProfile: "desktop",
    levels: 6
  });
  let releaseVsmPass: (() => void) | undefined;
  try {
    releaseVsmPass = mountVsm(app, vsm);
  } catch {
    releaseVsmPass = undefined;
  }

  // 3. Ray-traced coastal cliff & canyon tunnel acoustic reverb solver (`audio.acoustics`).
  const coastalAcoustics = audio.acoustics({
    rayCount: 24,
    maxBounces: 3,
    walls: [
      { id: "sea-cliff-left", center: [-11.5, 5.5, -24], normal: [1, 0, 0], widthMeters: 48, heightMeters: 14, material: "stone" },
      { id: "tunnel-arch-top", center: [0, 8.2, -38], normal: [0, -1, 0], widthMeters: 18, heightMeters: 28, material: "concrete" },
      { id: "coastal-tarmac", center: [0, 0, -24], normal: [0, 1, 0], widthMeters: 22, heightMeters: 64, material: "concrete" }
    ]
  });

  // 4. 100% Offline local loopback ghost-car replay (`net.createLoopbackPair` + `net.room` + `net.predict`, zero WebSockets).
  const loopback = net.createLoopbackPair("saltwind-player-host", "saltwind-ghost-client", {
    oneWayLatencyMs: 14,
    jitterMs: 1.5,
    packetLossRate: 0,
    seed: 6420
  });
  const hostRoom = net.room({
    roomId: "saltwind-ghost-loopback",
    transport: loopback.a,
    tickRate: 60
  });
  const ghostRoom = net.room({
    roomId: "saltwind-ghost-loopback",
    transport: loopback.b,
    tickRate: 60
  });
  const ghostPredict = net.predict<GhostPoseInput, GhostPoseState>({
    mode: "client-server",
    initialState: { position: [0, -500, 0], velocity: [0, 0, 0], yaw: 0 },
    reconcileEpsilon: 0.05,
    correctionHalfLifeSeconds: 0.09,
    stepFn: (prev, input, dtSeconds) => {
      const blend = Math.min(1, dtSeconds * 6);
      return {
        position: [
          prev.position[0] + input.vx * dtSeconds + (input.targetX - prev.position[0]) * blend,
          prev.position[1] + (input.targetY - prev.position[1]) * blend,
          prev.position[2] + input.vz * dtSeconds + (input.targetZ - prev.position[2]) * blend
        ],
        velocity: [input.vx, 0, input.vz],
        yaw: input.targetYaw
      };
    }
  });
  let latestAuthGhost: { tick: number; state: GhostPoseState } | null = null;
  const unsubDatagram = ghostRoom.onDatagram((_fromPeer, _header, body) => {
    const decoded = decodeGhostPose(body);
    if (!decoded) return;
    latestAuthGhost = {
      tick: decoded.tick,
      state: {
        position: [decoded.x, decoded.y, decoded.z],
        velocity: [decoded.vx, 0, decoded.vz],
        yaw: decoded.yaw
      }
    };
  });

  // 5. Deferred secondary & distant props (streamed after first frame for fast cold-load <2.5 s):
  //    - `world.flock` coastal seagulls
  //    - `world.leaves` windblown coastal blossoms
  //    - `material.wearLayer` scuffed coastal tarmac/shoulder curb strips
  //    - `effects.tireTrails` rear-wheel drift skidmarks behind the Spyder
  //    - loopback ghost roadster mesh (`material.wetCarPaint`)
  const GULL_COUNT = 24;
  const LEAF_COUNT = 56;
  const gullFlock = world.flock({
    preset: "birds",
    count: GULL_COUNT,
    bounds: [38, 11, 42],
    maxSpeed: 11.5,
    minSpeed: 5.0,
    wingFlapSpeed: 6.0,
    seed: 407
  });
  const coastalBlossoms = world.leaves({
    preset: "sakura",
    count: LEAF_COUNT,
    windTurbulence: 1.45,
    swirlRadius: 22,
    height: 9,
    windDirection: [1.35, -0.35, 0.55],
    seed: 809
  });
  const spyderTireTrails = effects.tireTrails({
    id: "saltwind-v64-spyder-tire-trails",
    maxSegments: 220,
    width: 0.34,
    fadeSeconds: 6.5,
    liftY: 0.03
  });
  const tarmacBase = material.pbr({ color: "#2d323b", roughness: 0.78, metallic: 0.04 });
  const scuffedShoulderMat = material.wearLayer(tarmacBase, {
    kind: "scuff",
    amount: 0.56,
    scale: 2.8,
    color: "#16181e",
    seed: 6421
  });

  let secondaryMounted = false;
  let gullHandle: AuraRuntimeNodeHandle | undefined;
  let blossomHandle: AuraRuntimeNodeHandle | undefined;
  let trailHandle: AuraRuntimeNodeHandle | undefined;
  let ghostHandle: AuraRuntimeNodeHandle | undefined;
  let curbHandles: (AuraRuntimeNodeHandle | undefined)[] = [];
  let deferredRaf = 0;
  let disposed = false;

  const mountDeferredSecondaryProps = (): void => {
    if (disposed || secondaryMounted) return;
    secondaryMounted = true;

    const gullMesh = gullFlock.handle.mesh;
    const gullInit: AuraTransformSpec[] = Array.from({ length: GULL_COUNT }, () => ({ position: [0, -400, 0] }));
    if (!app.nodes.has("wave2-coastal-seagulls")) {
      add(
        instances
          .custom(
            geometry.define({
              positions: gullMesh.positions,
              normals: gullMesh.normals,
              uvs: gullMesh.uvs,
              indices: gullMesh.indices
            }),
            {
              name: "wave2-coastal-seagulls",
              transforms: gullInit,
              material: material.pbr({ color: "#f1f5f9", roughness: 0.56, metalness: 0.04, doubleSided: true }),
              castShadow: false,
              receiveShadow: false,
              frustumCulled: false
            }
          )
          .runtime({ id: "wave2-coastal-seagulls" })
      );
    }

    const blossomPalette = ["#ffd9e2", "#fff1eb", "#f8b4c8", "#fde6d8"] as const;
    const blossomInit: AuraTransformSpec[] = Array.from({ length: LEAF_COUNT }, () => ({ position: [0, -400, 0] }));
    const blossomColors = Array.from({ length: LEAF_COUNT }, (_, i) => blossomPalette[i % blossomPalette.length]!);
    if (!app.nodes.has("wave2-coastal-blossoms")) {
      add(
        instances
          .plane({
            name: "wave2-coastal-blossoms",
            size: [0.18, 1, 0.14],
            transforms: blossomInit,
            colors: blossomColors,
            material: material.pbr({ color: "#ffffff", roughness: 0.65, metalness: 0.0, doubleSided: true }),
            castShadow: false,
            receiveShadow: false,
            frustumCulled: false
          })
          .runtime({ id: "wave2-coastal-blossoms" })
      );
    }

    // Rear-wheel dynamic drift tire trail ribbon (`effects.tireTrails`).
    if (!app.nodes.has("saltwind-v64-spyder-tire-trails")) {
      const initBuf = spyderTireTrails.handle.geometryBuffers();
      add(
        geometry
          .custom(
            geometry.dynamic({
              positions: initBuf.positions,
              normals: initBuf.normals,
              uvs: initBuf.uvs,
              colors: initBuf.colors,
              indices: initBuf.indices,
              bounds: { min: [-4000, -500, -12000], max: [4000, 1000, 1000] }
            }),
            {
              name: "saltwind-v64-spyder-tire-trails",
              material: material.custom(spyderTireTrails.handle.shaderSpec({ treadContrast: 0.58, opacity: 0.86 })),
              castShadow: false,
              receiveShadow: false,
              frustumCulled: false
            }
          )
          .runtime({ id: "saltwind-v64-spyder-tire-trails" })
      );
    }

    // Scuffed tarmac shoulder curb stones (`material.wearLayer`) grounded cleanly along the highway verges.
    const curbIds: string[] = [];
    for (let i = 0; i < SHOULDER_CURB_COUNT; i++) {
      const id = `saltwind-v64-shoulder-curb-${i}`;
      curbIds.push(id);
      if (!app.nodes.has(id)) {
        add(
          primitives
            .box({
              name: id,
              size: [0.55, 0.24, 4.8],
              material: scuffedShoulderMat,
              castShadow: false,
              receiveShadow: true
            })
            .position(0, -500, 0)
            .runtime({ id })
        );
      }
    }

    // Loopback ghost pace roadster (`material.wetCarPaint` + `net.room` + `net.predict`).
    if (!app.nodes.has("saltwind-v64-loopback-ghost")) {
      add(
        group(
          "saltwind-v64-loopback-ghost",
          [
            primitives.box({
              name: "ghost-roadster-chassis",
              size: [1.86, 0.54, 4.1],
              position: [0, 0.42, 0],
              material: ghostCarPaintMat,
              castShadow: false,
              receiveShadow: true
            }),
            primitives.box({
              name: "ghost-roadster-cabin",
              size: [1.46, 0.42, 1.55],
              position: [0, 0.84, 0.24],
              material: material.pbr({ color: "#15253a", roughness: 0.14, metallic: 0.25, opacity: 0.72 }),
              castShadow: false,
              receiveShadow: false
            })
          ]
        )
          .position(0, -500, 0)
          .runtime({ id: "saltwind-v64-loopback-ghost" })
      );
    }

    gullHandle = app.nodes.get("wave2-coastal-seagulls");
    blossomHandle = app.nodes.get("wave2-coastal-blossoms");
    trailHandle = app.nodes.get("saltwind-v64-spyder-tire-trails");
    ghostHandle = app.nodes.get("saltwind-v64-loopback-ghost");
    curbHandles = curbIds.map((id) => app.nodes.get(id));
  };

  if (typeof requestAnimationFrame === "function") {
    deferredRaf = requestAnimationFrame(() => {
      deferredRaf = requestAnimationFrame(mountDeferredSecondaryProps);
    });
  } else {
    mountDeferredSecondaryProps();
  }

  const spyderRoot = app.nodes.get("wave2-saltwind-spyder");
  const flSteer = app.nodes.get("spyder-wheel-fl-steer");
  const frSteer = app.nodes.get("spyder-wheel-fr-steer");
  const spinNodes: (AuraRuntimeNodeHandle | undefined)[] = [
    app.nodes.get("spyder-wheel-fl-spin"),
    app.nodes.get("spyder-wheel-fr-spin"),
    app.nodes.get("spyder-wheel-rl-spin"),
    app.nodes.get("spyder-wheel-rr-spin")
  ];
  const gullMatrices = new Float32Array(GULL_COUNT * 16);
  const blossomMatrices = new Float32Array(LEAF_COUNT * 16);
  const wheelWorldRadius = SPYDER_SPEC.wheelRad * SPYDER_SPEC.scale;

  let prevX: number | null = null;
  let prevY = 0;
  let prevZ = 0;
  let spinAngle = 0;
  let smoothedSteer = 0;
  let netTick = 0;
  let lastTrailRevision = -1;
  let acousticsClock = 0;

  // The next route replaces the scene in place, and the watcher below notices up to 500 ms later. Until then the handles
  // above belong to retired nodes and throw.
  const mountedScene = app.scene;
  const stopFrame = app.onFrame(({ dt }) => {
    if (app.scene !== mountedScene) return;
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const carBody = app.nodes.get("car-body");
    for (const id of LEGACY_CAR_IDS) {
      const legacy = app.nodes.get(id);
      if (legacy && legacy.visible) legacy.setVisible(false);
    }

    let anchorX = 0;
    let anchorY = 1;
    let anchorZ = 0;
    let fwdX = 0;
    let fwdZ = -1;
    let rightX = 1;
    let rightZ = 0;
    let carYaw = 0;
    let speedMps = 0;
    let velX = 0;
    let velZ = 0;

    if (carBody && spyderRoot) {
      const [px, py, pz] = carBody.position;
      const [rx, ry, rz] = carBody.rotation;
      spyderRoot.setPosition(px, py, pz).setRotation(rx, ry, rz);
      anchorX = px;
      anchorY = py;
      anchorZ = pz;
      carYaw = ry;
      fwdX = -Math.sin(ry);
      fwdZ = -Math.cos(ry);
      rightX = Math.cos(ry);
      rightZ = -Math.sin(ry);

      if (prevX !== null && safeDt > 1e-4) {
        const dx = px - prevX;
        const dy = py - prevY;
        const dz = pz - prevZ;
        const stepDist = Math.hypot(dx, dy, dz);
        if (stepDist < 12) {
          velX = dx / safeDt;
          velZ = dz / safeDt;
          speedMps = stepDist / safeDt;
          const forwardSigned = dx * fwdX + dz * fwdZ;
          spinAngle = (spinAngle + forwardSigned / wheelWorldRadius) % (Math.PI * 200);
        } else {
          spyderTireTrails.handle.breakTrack("rear-l");
          spyderTireTrails.handle.breakTrack("rear-r");
        }
      }
      prevX = px;
      prevY = py;
      prevZ = pz;

      const rotorFl = app.nodes.get("car-rotor-fl");
      const rawSteer = rotorFl ? wrapAngle(rotorFl.rotation[1] - ry) : 0;
      const clampedSteer = Math.max(-0.42, Math.min(0.42, rawSteer));
      smoothedSteer += (clampedSteer - smoothedSteer) * Math.min(1, safeDt * 14);
      flSteer?.setRotation(0, smoothedSteer, 0);
      frSteer?.setRotation(0, smoothedSteer, 0);
      for (const sNode of spinNodes) sNode?.setRotation(0, 0, spinAngle);

      // Update rear-wheel tarmac drift trails (`effects.tireTrails`) when cornering at speed.
      if (trailHandle) {
        spyderTireTrails.handle.step(safeDt);
        const slip = Math.min(1, Math.abs(smoothedSteer) * 2.1 + (speedMps > 24 ? 0.14 : 0));
        if (speedMps > 6 && slip > 0.22) {
          const rearBack = 1.28;
          const halfTrack = 0.72;
          const groundY = py + SPYDER_SPEC.chassisGroundY + 0.03;
          spyderTireTrails.handle.addSample({
            trackId: "rear-l",
            x: px - fwdX * rearBack - rightX * halfTrack,
            y: groundY,
            z: pz - fwdZ * rearBack - rightZ * halfTrack,
            slip,
            speed: speedMps,
            surface: "tarmac"
          });
          spyderTireTrails.handle.addSample({
            trackId: "rear-r",
            x: px - fwdX * rearBack + rightX * halfTrack,
            y: groundY,
            z: pz - fwdZ * rearBack + rightZ * halfTrack,
            slip,
            speed: speedMps,
            surface: "tarmac"
          });
        } else {
          spyderTireTrails.handle.breakTrack("rear-l");
          spyderTireTrails.handle.breakTrack("rear-r");
        }
        const buf = spyderTireTrails.handle.geometryBuffers();
        if (buf.revision !== lastTrailRevision) {
          lastTrailRevision = buf.revision;
          trailHandle.updateAttribute?.("position", { array: buf.positions, skipBoundsRefresh: true });
          trailHandle.updateAttribute?.("normal", { array: buf.normals, skipBoundsRefresh: true });
          trailHandle.updateAttribute?.("uv", { array: buf.uvs, skipBoundsRefresh: true });
          trailHandle.updateAttribute?.("color", { array: buf.colors, skipBoundsRefresh: true });
          trailHandle.setVisible(buf.activeSegments > 0);
        }
      }

      // Position scuffed tarmac shoulder curbs (`material.wearLayer`) cleanly flanking the coastal verges.
      const groundDeckY = py + SPYDER_SPEC.chassisGroundY + 0.12;
      for (let i = 0; i < curbHandles.length; i++) {
        const ch = curbHandles[i];
        if (!ch) continue;
        const side = i % 2 === 0 ? -1 : 1;
        const ahead = 14 + Math.floor(i / 2) * 18;
        const lat = side * 9.8;
        ch.setPosition(
          px + fwdX * ahead + rightX * lat,
          groundDeckY,
          pz + fwdZ * ahead + rightZ * lat
        ).setRotation(0, carYaw, 0);
      }

      // Step 100% offline local loopback ghost-car replay (`net.createLoopbackPair` + `net.room` + `net.predict`).
      if (safeDt > 0) {
        netTick += 1;
        const ghostTargetX = px + fwdX * 13.5 + rightX * 3.1;
        const ghostTargetY = py + SPYDER_SPEC.chassisGroundY;
        const ghostTargetZ = pz + fwdZ * 13.5 + rightZ * 3.1;
        const datagram = encodeGhostPose(netTick, ghostTargetX, ghostTargetY, ghostTargetZ, velX, velZ, carYaw);
        hostRoom.sendDatagram(loopback.b.localPeerId, datagram, loopback.network.currentTimeMs);
        loopback.network.advance(safeDt * 1000);

        ghostPredict.predictTick(
          netTick,
          { targetX: ghostTargetX, targetY: ghostTargetY, targetZ: ghostTargetZ, targetYaw: carYaw, vx: velX, vz: velZ },
          safeDt
        );
        if (latestAuthGhost) {
          ghostPredict.reconcile(latestAuthGhost.tick, latestAuthGhost.state, safeDt);
          latestAuthGhost = null;
        }
        ghostPredict.advanceVisualCorrection(safeDt);
        const vis = ghostPredict.getVisualPosition();
        if (ghostHandle) {
          ghostHandle.setVisible(speedMps > 2.5);
          if (speedMps > 2.5) {
            ghostHandle.setPosition(vis[0], vis[1], vis[2]).setRotation(0, carYaw, 0);
          }
        }
      }
    }

    // Snap VSM L0 clipmap & evaluate coastal canyon engine acoustics periodically.
    vsm.snapOrigin([anchorX, anchorY, anchorZ], 0);
    acousticsClock += safeDt;
    if (acousticsClock >= 0.25) {
      acousticsClock = 0;
      coastalAcoustics.traceDirectPath([0, 1.2, -2], [0, 2.6, 5.5]);
      coastalAcoustics.evaluateDoppler({
        sourcePosition: [0, 1.2, -12],
        sourceVelocity: [0, 0, -Math.max(0, speedMps)],
        listenerPosition: [0, 2.4, 4],
        listenerVelocity: [0, 0, -Math.max(0, speedMps) * 0.96]
      });
    }

    // Step coastal seagull flock soaring overhead along the coast.
    if (gullHandle) {
      gullFlock.step(safeDt);
      const pos = gullFlock.system.positions;
      const vel = gullFlock.system.velocities;
      const phases = gullFlock.system.wingPhases;
      const flockCenterX = anchorX + fwdX * 32;
      const flockCenterY = anchorY + 16;
      const flockCenterZ = anchorZ + fwdZ * 32;
      for (let i = 0; i < GULL_COUNT; i++) {
        const p3 = i * 3;
        const wingRoll = Math.sin(phases[i] ?? 0) * 0.28;
        writeLookMatrix(
          gullMatrices,
          i * 16,
          flockCenterX + pos[p3]!,
          flockCenterY + pos[p3 + 1]!,
          flockCenterZ + pos[p3 + 2]!,
          vel[p3]!,
          vel[p3 + 1]!,
          vel[p3 + 2]!,
          1.15,
          wingRoll
        );
      }
      gullHandle.setInstanceMatrices(gullMatrices, GULL_COUNT);
    }

    // Step windblown coastal blossoms swirling across the highway.
    if (blossomHandle) {
      coastalBlossoms.step(safeDt);
      const pos = coastalBlossoms.field.positions;
      const rot = coastalBlossoms.field.rotations;
      const sizes = coastalBlossoms.field.sizes;
      const leafCenterX = anchorX + fwdX * 14;
      const leafCenterY = anchorY + 0.4;
      const leafCenterZ = anchorZ + fwdZ * 14;
      for (let i = 0; i < LEAF_COUNT; i++) {
        const p3 = i * 3;
        const s = Math.max(0.16, Math.min(0.38, (sizes[i] ?? 0.14) * 2.1));
        writeEulerScaleMatrix(
          blossomMatrices,
          i * 16,
          leafCenterX + pos[p3]!,
          leafCenterY + Math.min(3.2, pos[p3 + 1]!),
          leafCenterZ + pos[p3 + 2]!,
          rot[p3]!,
          rot[p3 + 1]!,
          rot[p3 + 2]!,
          s,
          s,
          s
        );
      }
      blossomHandle.setInstanceMatrices(blossomMatrices, LEAF_COUNT);
    }
  });

  return () => {
    disposed = true;
    if (deferredRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(deferredRaf);
    stopFrame();
    unsubDatagram();
    hostRoom.close();
    ghostRoom.close();
    releaseVsmPass?.();
  };
}

function applyPostTuning(app: AuraApp): void {
  try {
    app.post?.setEffect("ambientOcclusion", { intensity: 1.05, radius: 0.62 });
  } catch {
    /* route without AO or custom look mode */
  }
}

function watchLiveApp(): void {
  if (typeof window === "undefined") return;
  const tuned = new WeakMap<AuraApp, { scene: unknown; unsub: (() => void) | null }>();
  let ticks = 0;
  const step = (): void => {
    const registry = (globalThis as { __AURA3D_LIVE_APPS__?: LiveAppRegistry }).__AURA3D_LIVE_APPS__;
    const app = registry?.all?.()[0];
    if (app && tuned.get(app)?.scene !== app.scene) {
      tuned.get(app)?.unsub?.();
      const entry: { scene: unknown; unsub: (() => void) | null } = { scene: app.scene, unsub: null };
      tuned.set(app, entry);
      void app.ready().then(() => {
        if (tuned.get(app) !== entry) return;
        applyPostTuning(app);
        entry.unsub = mountWave2SaltwindUpgrades(app);
      });
    }
    ticks += 1;
    if (ticks < 120) requestAnimationFrame(step);
    // Once: the timer runs this function too, and one more timer per run doubled their number every half second.
    else if (ticks === 120) window.setInterval(step, 500);
  };
  requestAnimationFrame(step);
}

patchSaltwindLookTable();
watchLiveApp();
