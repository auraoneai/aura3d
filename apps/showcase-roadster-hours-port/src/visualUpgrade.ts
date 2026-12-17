/**
 * Aura3D 6.1.4 visual uplift for Saltwind Highway (`apps/showcase-roadster-hours-port/`).
 *
 * Evaluates synchronously before `examples/roadster-hours-port/main` so `SALTWIND_LOOK` drives:
 * - Rich wet/satin twilight-dusk coastal asphalt (`roughness ~0.22-0.28` in `a3dWriteSsrMaterial`)
 *   catching 6.1.4 per-pixel SSR reflections of streetlamps, headlights, taillights, guardrails & horizon glow.
 * - Balanced outdoor/sunset HDRI IBL (`belfast_sunset_puresky` / `industrial_sunset_puresky` / `rooftop_night`,
 *   never `environments.neutral`) and cool sea-bounce fill so the liquid-lacquer clearcoat roadster & road
 *   details stay deep, saturated, and readable (never bleached or crushed black).
 * - Tasteful HDR bloom (`threshold >= 1.04`) and balanced GTAO (`<= 1.15`) applied live to the mounted AuraApp.
 */
import {
  defineAuraAssets,
  geometry,
  group,
  instances,
  material,
  model,
  world,
  type AuraApp,
  type AuraRuntimeNodeHandle,
  type AuraTransformSpec
} from "@aura3d/engine";
import { SALTWIND_LOOK, type SaltwindLookRow, type SaltwindVariant } from "../../../examples/roadster-hours-port/art/look";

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
    url: "/models/wave2/saltwind-spyder-wheel-r.glb?v=7a3ed523dc24",
    hash: "sha256-7a3ed523dc24fd6fff434a308822b44c810a056deaf042a324f3cd0be43f812",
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
  // Column-major ZYX rotation * scale + translation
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
  // Right = normalize(up x forward) for +Z-beak boid mesh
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
      roadGloss: 0.30,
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

function buildSpyderGroup() {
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

function mountWave2SaltwindUpgrades(app: AuraApp): () => void {
  const add = app.nodes.add?.bind(app.nodes);
  if (!add) return () => {};

  // 1. Mount wheel-split Meshy Saltwind Spyder on top of the live scene.
  if (!app.nodes.has("wave2-saltwind-spyder")) {
    add(buildSpyderGroup());
  }

  // 2. Mount 6.4.0 world.flock coastal seagulls (24 spatial-hash boids in 1 instanced draw).
  const GULL_COUNT = 24;
  const gullFlock = world.flock({
    preset: "birds",
    count: GULL_COUNT,
    bounds: [38, 11, 42],
    maxSpeed: 11.5,
    minSpeed: 5.0,
    wingFlapSpeed: 6.0,
    seed: 407
  });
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

  // 3. Mount 6.4.0 world.leaves windblown coastal blossoms (56 curl-wind petals in 1 instanced draw).
  const LEAF_COUNT = 56;
  const coastalBlossoms = world.leaves({
    preset: "sakura",
    count: LEAF_COUNT,
    windTurbulence: 1.45,
    swirlRadius: 22,
    height: 9,
    windDirection: [1.35, -0.35, 0.55],
    seed: 809
  });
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

  const spyderRoot = app.nodes.get("wave2-saltwind-spyder");
  const flSteer = app.nodes.get("spyder-wheel-fl-steer");
  const frSteer = app.nodes.get("spyder-wheel-fr-steer");
  const spinNodes: (AuraRuntimeNodeHandle | undefined)[] = [
    app.nodes.get("spyder-wheel-fl-spin"),
    app.nodes.get("spyder-wheel-fr-spin"),
    app.nodes.get("spyder-wheel-rl-spin"),
    app.nodes.get("spyder-wheel-rr-spin")
  ];
  const gullHandle = app.nodes.get("wave2-coastal-seagulls");
  const blossomHandle = app.nodes.get("wave2-coastal-blossoms");
  const gullMatrices = new Float32Array(GULL_COUNT * 16);
  const blossomMatrices = new Float32Array(LEAF_COUNT * 16);
  const wheelWorldRadius = SPYDER_SPEC.wheelRad * SPYDER_SPEC.scale;

  let prevX: number | null = null;
  let prevY = 0;
  let prevZ = 0;
  let spinAngle = 0;
  let smoothedSteer = 0;

  return app.onFrame(({ dt }) => {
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

    if (carBody && spyderRoot) {
      const [px, py, pz] = carBody.position;
      const [rx, ry, rz] = carBody.rotation;
      spyderRoot.setPosition(px, py, pz).setRotation(rx, ry, rz);
      anchorX = px;
      anchorY = py;
      anchorZ = pz;
      // Forward (-Z) rotated by chassis yaw ry
      fwdX = -Math.sin(ry);
      fwdZ = -Math.cos(ry);

      if (prevX !== null) {
        const dx = px - prevX;
        const dy = py - prevY;
        const dz = pz - prevZ;
        const stepDist = Math.hypot(dx, dy, dz);
        if (stepDist < 12) {
          const forwardSigned = dx * fwdX + dz * fwdZ;
          spinAngle = (spinAngle + forwardSigned / wheelWorldRadius) % (Math.PI * 200);
        }
      }
      prevX = px;
      prevY = py;
      prevZ = pz;

      // Read exact sim steering angle from front-left knuckle rotor relative to chassis yaw.
      const rotorFl = app.nodes.get("car-rotor-fl");
      const rawSteer = rotorFl ? wrapAngle(rotorFl.rotation[1] - ry) : 0;
      const clampedSteer = Math.max(-0.42, Math.min(0.42, rawSteer));
      smoothedSteer += (clampedSteer - smoothedSteer) * Math.min(1, safeDt * 14);
      flSteer?.setRotation(0, smoothedSteer, 0);
      frSteer?.setRotation(0, smoothedSteer, 0);
      for (const sNode of spinNodes) sNode?.setRotation(0, 0, spinAngle);
    }

    // Step 6.4.0 coastal seagull flock soaring overhead along the coast.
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

    // Step 6.4.0 windblown coastal blossoms swirling across the highway.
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
    else window.setInterval(step, 500);
  };
  requestAnimationFrame(step);
}

patchSaltwindLookTable();
watchLiveApp();
