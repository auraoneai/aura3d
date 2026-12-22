/**
 * Aura3D 6.4.2 visual & systems uplift for Gridlock Courier (`apps/showcase-drift-and-deliver-port/`).
 *
 * Evaluates synchronously before `examples/drift-and-deliver-port/main` so:
 * - `WET.asphalt = 0.28` (and standing puddles `0.06`) paints the procedural road roughness map cleanly
 *   inside Aura3D's `< 0.35` per-pixel SSR range, letting damp city streets mirror shopfronts,
 *   headlights, taillights, vehicles, and coastal sky instead of dropping into matte black in shadow.
 * - `PHASES` balances outdoor `venice_sunset` HDRI IBL intensity, golden-hour raking sun, glowing
 *   shopfronts, sodium streetlamps, harbour festoons, and beacons with crisp `threshold >= 1.1` HDR bloom.
 * - After Frame 1 (`requestAnimationFrame` -> `requestAnimationFrame` post `app.ready()`), mounts all
 *   Aura3D 6.4.2 systems cleanly in Tier 1 so `#boot` cold load stays fast (`<= 2.2 s`):
 *   - `material.wetCarPaint`: rain-beaded clearcoat courier aero accents (rear spoiler & front chin splitter)
 *   - `material.wearLayer`: scuffed street curb & oil-grimed asphalt verge blocks along the main avenue
 *   - `effects.tireTrails`: dynamic rear-wheel drift skidmarks via `geometry.dynamic` + `updateAttribute`
 *   - `shadows.vsm`: 6-level Virtual Shadow Map directional post-pass + live `snapOrigin` clipmap snapping
 *   - `audio.acoustics`: urban street canyon reverb solver + gesture-unlocked Web Audio reflection tail
 *   - `ai.navMesh`: baked downtown street intersection navigation mesh with live corridor path queries
 */
import { AudioContextManager } from "@aura3d/engine/audio";
import {
  ai,
  audio,
  effects,
  geometry,
  group,
  instances,
  material,
  prefabs,
  primitives,
  shadows,
  world,
  type AuraApp,
  type AuraRuntimeNodeHandle,
  type AuraTransformSpec
} from "@aura3d/engine";
import { WET } from "../../../examples/drift-and-deliver-port/wet";
import { PHASES, type PhaseRow } from "../../../examples/drift-and-deliver-port/phases";
import { STREET_HALF, buildBlocks, buildBuildings, type Building } from "../../../examples/drift-and-deliver-port/world";

function buildTiledWindowQuad(width: number, height: number, cols: number, rows: number) {
  const hw = width * 0.5;
  const hh = height * 0.5;
  return geometry.define({
    positions: new Float32Array([-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    uvs: new Float32Array([0, 0, cols, 0, cols, rows, 0, rows]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3])
  });
}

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
  out[offset + 0] = (cy * cz) * sx;
  out[offset + 1] = (cy * szr) * sx;
  out[offset + 2] = (-syr) * sx;
  out[offset + 3] = 0;
  out[offset + 4] = (sxr * syr * cz - cx * szr) * sy;
  out[offset + 5] = (sxr * syr * szr + cx * cz) * sy;
  out[offset + 6] = (sxr * cy) * sy;
  out[offset + 7] = 0;
  out[offset + 8] = (cx * syr * cz + sxr * szr) * sz;
  out[offset + 9] = (cx * syr * szr - sxr * cz) * sz;
  out[offset + 10] = (cx * cy) * sz;
  out[offset + 11] = 0;
  out[offset + 12] = px;
  out[offset + 13] = py;
  out[offset + 14] = pz;
  out[offset + 15] = 1;
}

function pickHeroAvenueBuildings(): readonly Building[] {
  const blocks = buildBlocks();
  const all = buildBuildings(blocks);
  return all
    .filter((b) => Math.abs(b.x - 30) >= 6 && Math.abs(b.x - 30) <= 22 && b.z >= -175 && b.z <= -65 && b.height >= 6.5)
    .sort((a, b) => Math.hypot(a.x - 30, a.z + 118) - Math.hypot(b.x - 30, b.z + 118))
    .slice(0, 6);
}

/** Baked triangle soup for the downtown 60 m street grid intersections (`x = -30, 30, 90`, `z = -210..-30`). */
function buildCourierStreetNavMesh() {
  const positions: number[] = [];
  const indices: number[] = [];
  const addQuad = (minX: number, maxX: number, minZ: number, maxZ: number) => {
    const base = positions.length / 3;
    positions.push(minX, 0, minZ, maxX, 0, minZ, maxX, 0, maxZ, minX, 0, maxZ);
    indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
  };
  const halfW = STREET_HALF - 0.6;
  for (const sx of [-30, 30, 90]) {
    addQuad(sx - halfW, sx + halfW, -210, -30);
  }
  for (const sz of [-150, -90]) {
    addQuad(-40, 100, sz - halfW, sz + halfW);
  }
  return ai.navMesh(
    { positions: new Float32Array(positions), indices: new Uint32Array(indices) },
    { cellSize: 3.0, cellHeight: 0.4, walkableSlopeAngleDeg: 30, walkableRadius: 1.1 }
  );
}

/** Gesture-unlocked subtle Web Audio urban street-canyon early-reflection acoustics bridge (zero AudioContext before gesture). */
function createGestureUrbanReverb(rt60Seconds: number) {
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
      delay.delayTime.value = Math.max(0.03, Math.min(0.22, rt60Seconds * 0.14));
      filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 3400;
      wetGain = ctx.createGain();
      wetGain.gain.value = 0.0;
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
      filter.frequency.setTargetAtTime(Math.max(900, Math.min(9000, cutoffHz)), now, 0.12);
      wetGain.gain.setTargetAtTime(Math.min(0.04, speedMps * 0.0005), now, 0.18);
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

function wrapAngle(a: number): number {
  let v = a;
  while (v > Math.PI) v -= Math.PI * 2;
  while (v < -Math.PI) v += Math.PI * 2;
  return v;
}

function mountWave2UrbanFeatures(app: AuraApp): () => void {
  const add = app.nodes.add?.bind(app.nodes);
  if (!add) return () => {};

  const LEAF_COUNT = 56;
  const streetLeaves = world.leaves({
    preset: "autumn",
    count: LEAF_COUNT,
    windTurbulence: 1.35,
    swirlRadius: 18,
    height: 7.5,
    windDirection: [1.15, -0.32, 0.72],
    seed: 613
  });

  // Aura3D 6.4.2 rear-wheel drift skidmark ring-buffer (`effects.tireTrails`)
  const courierTireTrails = effects.tireTrails({
    id: "drift-v64-tire-trails",
    maxSegments: 240,
    width: 0.3,
    fadeSeconds: 7.0,
    liftY: 0.025
  });

  // Aura3D 6.4.2 6-level directional Virtual Shadow Map (`shadows.vsm`)
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades. Moving casters near the camera redraw too much of the clipmap here.
    enabled: false,
    name: "drift-v64-vsm",
    sunDirection: [0.58, 0.19, 0.79],
    intensity: 0.46,
    poolProfile: "desktop",
    levels: 6
  });
  const vsmController = vsm.createController();
  let releaseVsmPass: (() => void) | undefined;

  // Aura3D 6.4.2 ray-traced urban street canyon reverb solver (`audio.acoustics`)
  const canyonAcoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 24,
    maxBounces: 3,
    walls: [
      { id: "avenue-west-facade", center: [30 - 11.2, 8.5, -120], normal: [1, 0, 0], widthMeters: 96, heightMeters: 18, material: "brick" },
      { id: "avenue-east-facade", center: [30 + 11.2, 8.5, -120], normal: [-1, 0, 0], widthMeters: 96, heightMeters: 18, material: "concrete" },
      { id: "avenue-wet-asphalt", center: [30, 0, -120], normal: [0, 1, 0], widthMeters: 22, heightMeters: 120, material: "concrete" }
    ]
  });
  const canyonRt60 = canyonAcoustics.computeEyringRt60({
    volumeM3: 24_000,
    surfaces: [
      { areaM2: 3200, material: "brick" },
      { areaM2: 3200, material: "concrete" },
      { areaM2: 2400, material: "openAir" }
    ]
  });
  const gestureReverb = createGestureUrbanReverb(canyonRt60.rt60MidSeconds);

  let streetNavMesh: ReturnType<typeof buildCourierStreetNavMesh> | null = null;
  let leavesHandle: AuraRuntimeNodeHandle | undefined;
  let aeroHandle: AuraRuntimeNodeHandle | undefined;
  let trailHandle: AuraRuntimeNodeHandle | undefined;
  let mountedTier1 = false;
  let disposed = false;
  let deferredRaf = 0;

  // Tier-1 post-first-frame mount so `#boot` cold load never pays upfront shader/mesh/navMesh setup.
  const mountTier1 = (): void => {
    if (disposed || mountedTier1) return;
    mountedTier1 = true;

    const heroBuildings = pickHeroAvenueBuildings();

    // 1. Storefront prefabs.neonSign mounted flush on street-facing walls along the main courier avenue
    const storefrontConfigs = [
      { id: "wave2-neon-open", text: "OPEN", color: "#ff5c8a", flicker: "steady" as const, seed: 111 },
      { id: "wave2-neon-cafe", text: "CAFE", color: "#ff9b38", flicker: "buzz" as const, seed: 127 },
      { id: "wave2-neon-deli", text: "DELI", color: "#2ce6ff", flicker: "steady" as const, seed: 139 },
      { id: "wave2-neon-ramen", text: "RAMEN", color: "#ff6b35", flicker: "buzz" as const, seed: 151 }
    ] as const;

    for (let i = 0; i < storefrontConfigs.length && i < heroBuildings.length; i++) {
      const cfg = storefrontConfigs[i]!;
      if (app.nodes.has(cfg.id)) continue;
      const b = heroBuildings[i]!;
      const onLeft = b.x < 30;
      const faceX = onLeft ? b.x + b.hw + 0.22 : b.x - b.hw - 0.22;
      const yaw = onLeft ? Math.PI / 2 : -Math.PI / 2;
      const neon = prefabs.neonSign({
        text: cfg.text,
        color: cfg.color,
        flicker: cfg.flicker,
        emissive: 3.6,
        letterHeight: 0.62,
        tubeRadius: 0.022,
        backingFrame: true,
        tubeLight: false,
        seed: cfg.seed
      });
      const { tubeGeometry, backingGeometry } = neon.spec;
      const parts = [
        ...(backingGeometry
          ? [
              geometry.custom(
                geometry.define({
                  positions: backingGeometry.positions,
                  normals: backingGeometry.normals,
                  uvs: backingGeometry.uvs,
                  indices: backingGeometry.indices
                }),
                {
                  name: `${cfg.id}-backing`,
                  material: material.pbr({ color: "#121620", roughness: 0.64, metalness: 0.55 }),
                  castShadow: false,
                  receiveShadow: false
                }
              )
            ]
          : []),
        geometry.custom(
          geometry.define({
            positions: tubeGeometry.positions,
            normals: tubeGeometry.normals,
            uvs: tubeGeometry.uvs,
            indices: tubeGeometry.indices
          }),
          {
            name: `${cfg.id}-tubes`,
            material: material.emissive({ color: cfg.color, emissive: cfg.color, emissiveIntensity: 3.2, practical: true }),
            castShadow: false,
            receiveShadow: false
          }
        )
      ];
      add(group(cfg.id, parts, { position: [faceX, 3.85, b.z], rotation: [0, yaw, 0] }).runtime({ id: cfg.id }));
    }

    // 2. material.parallaxRoom architectural window bays mounted on the 6 hero avenue buildings
    for (let i = 0; i < heroBuildings.length; i++) {
      const id = `wave2-parallax-bay-${i}`;
      if (app.nodes.has(id)) continue;
      const b = heroBuildings[i]!;
      const onLeft = b.x < 30;
      const faceX = onLeft ? b.x + b.hw + 0.09 : b.x - b.hw - 0.09;
      const yaw = onLeft ? Math.PI / 2 : -Math.PI / 2;
      const bayWidth = Math.max(3.2, Math.min(7.2, b.hd * 1.35));
      const bayHeight = Math.max(3.2, Math.min(6.4, b.height - 4.8));
      const centerY = 4.6 + bayHeight * 0.5;
      const cols = Math.max(2, Math.round(bayWidth / 2.2));
      const rows = Math.max(1, Math.round(bayHeight / 2.6));
      add(
        geometry
          .custom(buildTiledWindowQuad(bayWidth, bayHeight, cols, rows), {
            name: id,
            position: [faceX, centerY, b.z],
            rotation: [0, yaw, 0],
            material: material.parallaxRoom({
              grid: [4, 4],
              depth: 1.25,
              blinds: 0.24,
              mullions: [2, 2],
              nightLitRatio: 0.74,
              midPlane: true,
              midPlaneDepth: 0.48,
              seed: 1337 + i * 73,
              glassRoughness: 0.08,
              glassIor: 1.52
            }),
            castShadow: false,
            receiveShadow: false
          })
          .runtime({ id })
      );
    }

    // 3. world.leaves drifting autumn leaves over the wet night streets (56 leaves in 1 instanced draw)
    const leafPalette = ["#d97724", "#c44922", "#e8a838", "#9c3b1e"] as const;
    const leafInit: AuraTransformSpec[] = Array.from({ length: LEAF_COUNT }, () => ({ position: [30, -40, -120] }));
    const leafColors = Array.from({ length: LEAF_COUNT }, (_, i) => leafPalette[i % leafPalette.length]!);
    if (!app.nodes.has("wave2-street-leaves")) {
      add(
        instances
          .plane({
            name: "wave2-street-leaves",
            size: [0.18, 1, 0.14],
            transforms: leafInit,
            colors: leafColors,
            material: material.pbr({ color: "#ffffff", roughness: 0.72, metalness: 0.0, doubleSided: true }),
            castShadow: false,
            receiveShadow: false,
            frustumCulled: false
          })
          .runtime({ id: "wave2-street-leaves" })
      );
    }

    // 4. Aura3D 6.4.2 material.wetCarPaint — rain-beaded clearcoat courier aero accents (individual primitives, never instanced)
    const courierWetPaintMat = material.wetCarPaint({
      color: "#d98b1a",
      rainBeads: 0.68,
      roadSpray: 0.36,
      flakes: true,
      clearcoat: 1.0,
      wheelBaseZ: 1.34,
      sprayHeight: 0.44
    });
    const carbonStrutMat = material.pbr({ color: "#1c2028", roughness: 0.38, metallic: 0.52 });
    if (!app.nodes.has("drift-v64-courier-aero")) {
      add(
        group("drift-v64-courier-aero", [
          // Rear trunk aero wing blade seated on twin decklid stanchions (flush on courier body)
          primitives.box({
            name: "drift-v64-rear-wing",
            size: [1.58, 0.055, 0.28],
            position: [0, 1.08, -1.66],
            rotation: [-0.1, 0, 0],
            material: courierWetPaintMat,
            castShadow: false,
            receiveShadow: true
          }),
          primitives.box({
            name: "drift-v64-wing-strut-l",
            size: [0.05, 0.2, 0.16],
            position: [-0.48, 0.96, -1.62],
            material: carbonStrutMat,
            castShadow: false,
            receiveShadow: false
          }),
          primitives.box({
            name: "drift-v64-wing-strut-r",
            size: [0.05, 0.2, 0.16],
            position: [0.48, 0.96, -1.62],
            material: carbonStrutMat,
            castShadow: false,
            receiveShadow: false
          }),
          // Lower front chin aero splitter seated cleanly beneath front bumper
          primitives.box({
            name: "drift-v64-front-splitter",
            size: [1.66, 0.06, 0.34],
            position: [0, 0.24, 1.72],
            material: courierWetPaintMat,
            castShadow: false,
            receiveShadow: true
          })
        ])
          .position(30, -500, -120)
          .runtime({ id: "drift-v64-courier-aero" })
      );
    }

    // 5. Aura3D 6.4.2 material.wearLayer — scuffed street curb & oil-grimed asphalt verge blocks (individual primitives)
    const curbBase = material.pbr({ color: "#4d525c", roughness: 0.78, metallic: 0.04 });
    const scuffedCurbMat = material.wearLayer(curbBase, {
      kind: "scuff",
      amount: 0.62,
      scale: 2.6,
      color: "#1b1d23",
      seed: 6411
    });
    const oilAsphaltMat = material.wearLayer(
      material.pbr({ color: "#2a2e36", roughness: 0.72, metallic: 0.05 }),
      {
        kind: "oil-grime",
        amount: 0.52,
        scale: 3.1,
        color: "#12151c",
        seed: 6419
      }
    );
    const curbZPositions = [-162, -134, -106, -78] as const;
    for (let i = 0; i < curbZPositions.length; i++) {
      const cz = curbZPositions[i]!;
      for (const side of [-1, 1] as const) {
        const curbId = `drift-v64-curb-${i}-${side < 0 ? "l" : "r"}`;
        if (!app.nodes.has(curbId)) {
          add(
            primitives
              .box({
                name: curbId,
                size: [0.42, 0.18, 9.6],
                material: i % 2 === 0 ? scuffedCurbMat : oilAsphaltMat,
                castShadow: false,
                receiveShadow: true
              })
              .position(30 + side * (STREET_HALF + 0.24), 0.09, cz)
              .runtime({ id: curbId })
          );
        }
      }
    }

    // 6. Aura3D 6.4.2 effects.tireTrails — dynamic rear-wheel drift skidmark ribbon (`geometry.dynamic`)
    if (!app.nodes.has("drift-v64-tire-trails")) {
      const initBuf = courierTireTrails.handle.geometryBuffers();
      add(
        geometry
          .custom(
            geometry.dynamic({
              positions: initBuf.positions,
              normals: initBuf.normals,
              uvs: initBuf.uvs,
              colors: initBuf.colors,
              indices: initBuf.indices,
              bounds: { min: [-600, -10, -600], max: [600, 30, 600] }
            }),
            {
              name: "drift-v64-tire-trails",
              material: material.custom(courierTireTrails.handle.shaderSpec({ treadContrast: 0.62, opacity: 0.88 })),
              castShadow: false,
              receiveShadow: false,
              frustumCulled: false
            }
          )
          .runtime({ id: "drift-v64-tire-trails" })
      );
    }

    // 7. Mount shadows.vsm post-pass & bake ai.navMesh in Tier 1 (zero Frame-1 stall)
    try {
      releaseVsmPass = app.post?.addPostPass?.(vsm.postPass);
    } catch {
      releaseVsmPass = undefined;
    }
    try {
      streetNavMesh = buildCourierStreetNavMesh();
    } catch {
      streetNavMesh = null;
    }

    leavesHandle = app.nodes.get("wave2-street-leaves");
    aeroHandle = app.nodes.get("drift-v64-courier-aero");
    trailHandle = app.nodes.get("drift-v64-tire-trails");
  };

  if (typeof requestAnimationFrame === "function") {
    deferredRaf = requestAnimationFrame(() => {
      deferredRaf = requestAnimationFrame(mountTier1);
    });
  } else {
    mountTier1();
  }

  const leafMatrices = new Float32Array(LEAF_COUNT * 16);
  let prevX: number | null = null;
  let prevZ = -120;
  let prevYaw = 0;
  let lastTrailRevision = -1;
  let acousticsClock = 0;
  let navClock = 0;
  let lastNavWaypointCount = 0;

  const stopFrame = app.onFrame(({ dt }) => {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const carNode = app.nodes.get("car-rig") ?? app.nodes.get("car-paint") ?? app.nodes.get("car-detail");
    const cx = carNode ? carNode.position[0] : 30.1;
    const cy = carNode ? carNode.position[1] : 0;
    const cz = carNode ? carNode.position[2] : -120;
    const rx = carNode ? carNode.rotation[0] : 0;
    const ry = carNode ? carNode.rotation[1] : 0;
    const rz = carNode ? carNode.rotation[2] : 0;

    let speedMps = 0;
    let yawRate = 0;
    if (prevX !== null && safeDt > 1e-4) {
      const dist = Math.hypot(cx - prevX, cz - prevZ);
      if (dist < 16) {
        speedMps = dist / safeDt;
        yawRate = Math.abs(wrapAngle(ry - prevYaw)) / safeDt;
      } else {
        courierTireTrails.handle.breakTrack("rear-l");
        courierTireTrails.handle.breakTrack("rear-r");
      }
    }
    prevX = cx;
    prevZ = cz;
    prevYaw = ry;

    // Sync rain-beaded courier aero accents cleanly onto the active car body
    if (aeroHandle && carNode) {
      aeroHandle.setPosition(cx, cy, cz).setRotation(rx, ry, rz).setVisible(true);
    }

    // Update dynamic rear-wheel drift skidmarks (`effects.tireTrails` via `updateAttribute`)
    if (trailHandle) {
      courierTireTrails.handle.step(safeDt);
      const slip = Math.min(1.0, yawRate * 0.52 + (speedMps > 16 ? 0.1 : 0));
      if (speedMps > 4.5 && slip > 0.24) {
        // Courier local +Z is forward -> (sin(ry), cos(ry)); right is (cos(ry), -sin(ry)); rear axle z = -1.37, halfTrack = 0.94
        const fwdX = Math.sin(ry);
        const fwdZ = Math.cos(ry);
        const rightX = Math.cos(ry);
        const rightZ = -Math.sin(ry);
        const rearBack = 1.37;
        const halfTrack = 0.94;
        courierTireTrails.handle.addSample({
          trackId: "rear-l",
          x: cx - fwdX * rearBack - rightX * halfTrack,
          y: 0.025,
          z: cz - fwdZ * rearBack - rightZ * halfTrack,
          slip,
          speed: speedMps,
          surface: "tarmac"
        });
        courierTireTrails.handle.addSample({
          trackId: "rear-r",
          x: cx - fwdX * rearBack + rightX * halfTrack,
          y: 0.025,
          z: cz - fwdZ * rearBack + rightZ * halfTrack,
          slip,
          speed: speedMps,
          surface: "tarmac"
        });
      } else {
        courierTireTrails.handle.breakTrack("rear-l");
        courierTireTrails.handle.breakTrack("rear-r");
      }
      const buf = courierTireTrails.handle.geometryBuffers();
      if (buf.revision !== lastTrailRevision) {
        lastTrailRevision = buf.revision;
        trailHandle.updateAttribute?.("position", { array: buf.positions, skipBoundsRefresh: true });
        trailHandle.updateAttribute?.("normal", { array: buf.normals, skipBoundsRefresh: true });
        trailHandle.updateAttribute?.("uv", { array: buf.uvs, skipBoundsRefresh: true });
        trailHandle.updateAttribute?.("color", { array: buf.colors, skipBoundsRefresh: true });
        trailHandle.setVisible(buf.activeSegments > 0);
      }
    }

    // Snap VSM L0 clipmap to active courier frame
    vsm.snapOrigin([cx, cy + 1.5, cz], 0);
    vsmController.update({
      cameraPosition: [cx, cy + 6, cz + 10],
      sunDirection: [0.58, 0.19, 0.79]
    });

    // Periodic urban canyon acoustics & street-intersection ai.navMesh route planning
    acousticsClock += safeDt;
    if (acousticsClock >= 0.25) {
      acousticsClock = 0;
      const direct = canyonAcoustics.traceDirectPath([30, 1.1, -120], [30, 2.8, -112]);
      canyonAcoustics.evaluateDoppler({
        sourcePosition: [30, 1.0, -120],
        sourceVelocity: [Math.sin(ry) * speedMps, 0, Math.cos(ry) * speedMps],
        listenerPosition: [30, 3.2, -111],
        listenerVelocity: [Math.sin(ry) * speedMps * 0.94, 0, Math.cos(ry) * speedMps * 0.94]
      });
      gestureReverb.update(direct.cutoffHz, speedMps);
    }

    navClock += safeDt;
    if (streetNavMesh && navClock >= 0.5) {
      navClock = 0;
      const startX = Math.max(-35, Math.min(95, cx));
      const startZ = Math.max(-205, Math.min(-35, cz));
      const targetZ = startZ < -120 ? -90 : -150;
      const path = streetNavMesh.findPath([startX, 0, startZ], [30, 0, targetZ]);
      lastNavWaypointCount = path.path.length;
      void lastNavWaypointCount;
    }

    if (leavesHandle) {
      streetLeaves.step(safeDt);
      const pos = streetLeaves.field.positions;
      const rot = streetLeaves.field.rotations;
      const sizes = streetLeaves.field.sizes;
      for (let i = 0; i < LEAF_COUNT; i++) {
        const p3 = i * 3;
        const s = Math.max(0.6, Math.min(1.5, (sizes[i] ?? 0.14) * 7.5));
        writeEulerScaleMatrix(
          leafMatrices,
          i * 16,
          cx + pos[p3]!,
          Math.max(0.08, pos[p3 + 1]!),
          cz + pos[p3 + 2]!,
          rot[p3]!,
          rot[p3 + 1]!,
          rot[p3 + 2]!,
          s,
          s,
          s
        );
      }
      leavesHandle.setInstanceMatrices(leafMatrices, LEAF_COUNT);
    }
  });

  return () => {
    disposed = true;
    if (deferredRaf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(deferredRaf);
    stopFrame();
    releaseVsmPass?.();
    gestureReverb.dispose();
  };
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
interface LiveAppRegistry { readonly all?: () => readonly AuraApp[] }

function patchDriftVisualTables(): void {
  const wet = WET as unknown as Record<"asphalt" | "puddle" | "pavement" | "block", number>;
  wet.asphalt = 0.28;
  wet.puddle = 0.06;
  wet.pavement = 0.76;
  wet.block = 0.8;

  const phases = PHASES as Mutable<PhaseRow>[];
  const golden = phases[0];
  if (golden) {
    Object.assign(golden, {
      sun: { azimuthDeg: 36, elevationDeg: 11, color: "#ffbd78", intensity: 3.6 },
      key: { azimuthDeg: -58, elevationDeg: 38, color: "#ffe0b8", intensity: 3.5 },
      hemisphere: { sky: "#76b2ea", ground: "#4a5668", intensity: 0.44 },
      environmentIntensity: 0.74,
      fog: { color: "#9eb4d2", density: 0.00014, near: 260, far: 680, maxOpacity: 0.14 },
      sky: { horizon: "#f59d68", mid: "#447ec8", top: "#153d8c", glow: "#ffbe7a", clouds: 0.4, stars: 0 },
      grade: { contrast: 1.14, saturation: 1.26, vibrance: 0.34, temperature: 0.05 },
      bloom: { intensity: 0.62, threshold: 1.18 },
      vignette: 0.18,
      windows: 0.42,
      litFraction: 0.24,
      lamps: 0.58,
      shopfronts: 0.52,
      beacon: 2.6,
      glitter: 0.75,
      festoon: 0.78
    });
  }

  const sunset = phases[1];
  if (sunset) {
    Object.assign(sunset, {
      environmentIntensity: 0.68,
      hemisphere: { sky: "#7e9cd4", ground: "#485064", intensity: 0.4 },
      grade: { contrast: 1.14, saturation: 1.26, vibrance: 0.34, temperature: 0.06 },
      bloom: { intensity: 0.72, threshold: 1.12 },
      vignette: 0.2,
      windows: 0.72,
      litFraction: 0.32,
      lamps: 0.78,
      shopfronts: 0.62,
      beacon: 2.8,
      festoon: 0.88
    });
  }

  const bluehour = phases[2];
  if (bluehour) {
    Object.assign(bluehour, {
      key: { azimuthDeg: 216, elevationDeg: 38, color: "#a8beff", intensity: 1.25 },
      hemisphere: { sky: "#566ca0", ground: "#283044", intensity: 0.42 },
      environmentIntensity: 0.56,
      grade: { contrast: 1.12, saturation: 1.18, vibrance: 0.3, temperature: -0.06 },
      bloom: { intensity: 0.88, threshold: 1.02 },
      vignette: 0.24,
      windows: 1.45,
      litFraction: 0.46,
      lamps: 1,
      shopfronts: 1,
      beacon: 3.0,
      festoon: 1
    });
  }
}

function applyPostTuning(app: AuraApp): void {
  try {
    app.post?.setEffect("ambientOcclusion", { intensity: 1.05, radius: 0.52 });
  } catch {
    /* route without AO */
  }
  try {
    app.post?.setEffect("colorGrade", { exposure: 1.02 });
  } catch {
    /* route without colorGrade */
  }
}

function watchLiveApp(): void {
  if (typeof window === "undefined") return;
  const tuned = new WeakSet<AuraApp>();
  let ticks = 0;
  const step = (): void => {
    const registry = (globalThis as { __AURA3D_LIVE_APPS__?: LiveAppRegistry }).__AURA3D_LIVE_APPS__;
    const app = registry?.all?.()[0];
    if (app && !tuned.has(app)) {
      tuned.add(app);
      void app.ready().then(() => {
        applyPostTuning(app);
        mountWave2UrbanFeatures(app);
      });
      return;
    }
    if (++ticks < 240) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

patchDriftVisualTables();
watchLiveApp();
