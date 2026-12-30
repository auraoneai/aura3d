/**
 * Aura3D 6.4.2 Living World, Winter Snow Cover, Materials & Acoustics integration for
 * Lamplight Line (`apps/showcase-last-train-port/`).
 *
 * Mounts onto the live AuraApp in **Tier 1 (post-first-frame)** without duplicating or modifying
 * `examples/last-train-port/`, preserving `<= 2.2 s` cold boot:
 * - `world.snowCover`: frosted alpine snow cover along the winter/snow town stretches (Town 3 — Drowned Observatory)
 * - `material.iceCrystal`: icicle/frost crystalline lanterns & platform pillars in the winter zone
 * - `material.wearLayer`: weathered iron railway platform stanchions & damp stone bases across stations
 * - `shadows.vsm`: 6-level Virtual Shadow Map
 * - `audio.acoustics`: tram station & coastal tunnel acoustic reverb / Doppler solver (gesture-unlocked)
 * - Preserves `prefabs.neonSign` ("LINE 4"), `world.fireflies`, and `world.leaves`
 */
import { AudioContextManager } from "@aura3d/engine/audio";
import {
  audio,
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
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import { mountVsm } from "../../../examples/shared/vsm-node";

interface LiveAppRegistry {
  readonly all?: () => readonly AuraApp[];
}

const SNOW_TOWN_INDEX = 3;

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

function findNodeByRuntimeId(nodes: readonly AuraSceneNode[], id: string): AuraSceneNode | undefined {
  for (const node of nodes) {
    if ((node as { runtime?: { id?: string } }).runtime?.id === id) return node;
    const children = (node as { children?: readonly AuraSceneNode[] }).children;
    if (children) {
      const hit = findNodeByRuntimeId(children, id);
      if (hit) return hit;
    }
  }
  return undefined;
}

/** Gesture-unlocked Web Audio tram station & coastal tunnel reverb tail (zero AudioContext before gesture). */
function createGestureStationReverb(rt60Seconds: number) {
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
      delay.delayTime.value = Math.max(0.05, Math.min(0.28, rt60Seconds * 0.16));
      filter = ctx.createBiquadFilter();
      filter.type = "lowpass";
      filter.frequency.value = 2800;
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
      filter.frequency.setTargetAtTime(Math.max(850, Math.min(7600, cutoffHz)), now, 0.16);
      wetGain.gain.setTargetAtTime(Math.min(0.035, speedMps * 0.0005), now, 0.22);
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

function mountWave2LastTrainFeatures(app: AuraApp): () => void {
  const add = app.nodes.add?.bind(app.nodes);
  if (!add) return () => {};

  const platformsNode = findNodeByRuntimeId(app.scene.nodes, "platforms") as
    | { readonly instances?: readonly { readonly position?: readonly [number, number, number]; readonly rotation?: readonly [number, number, number] }[] }
    | undefined;
  const stationList = platformsNode?.instances ?? [];

  const FIREFLY_COUNT = 56;
  const stationFireflies = world.fireflies({
    count: FIREFLY_COUNT,
    color: "#ffd972",
    syncPulse: 1.65,
    area: [26, 6.5, 28],
    baseFrequency: 1.9,
    frequencySpread: 0.35,
    pulseSharpness: 3.0,
    seed: 512
  });

  const LEAF_COUNT = 56;
  const autumnLeaves = world.leaves({
    preset: "autumn",
    count: LEAF_COUNT,
    windTurbulence: 1.2,
    swirlRadius: 20,
    height: 9.0,
    windDirection: [0.95, -0.28, 0.5],
    seed: 718
  });

  // Aura3D 6.4.2 Virtual Shadow Maps (`shadows.vsm`)
  const vsm = shadows.vsm({
    // Off: the sun keeps its ordinary cascades.
    enabled: false,
    name: "last-train-v64-vsm",
    sunDirection: [0.46, 0.47, 0.75],
    intensity: 0.4,
    poolProfile: "desktop",
    levels: 6
  });
  const vsmController = vsm.createController();
  let releaseVsmPass: (() => void) | undefined;

  // Aura3D 6.4.2 tram station & coastal tunnel acoustic reverb (`audio.acoustics`)
  const stationAcoustics = audio.acoustics({
    backend: "cpu",
    rayCount: 24,
    maxBounces: 3,
    walls: [
      { id: "station-canopy-soffit", center: [5.6, 4.7, 0], normal: [0, -1, 0], widthMeters: 30, heightMeters: 6.5, material: "wood" },
      { id: "station-retaining-wall", center: [10.5, 2.4, 0], normal: [-1, 0, 0], widthMeters: 36, heightMeters: 5.5, material: "stone" },
      { id: "coastal-tunnel-arch", center: [0, 5.2, 42], normal: [0, -1, 0], widthMeters: 12, heightMeters: 26, material: "concrete" }
    ]
  });
  const stationRt60 = stationAcoustics.computeEyringRt60({
    volumeM3: 9_600,
    surfaces: [
      { areaM2: 680, material: "stone" },
      { areaM2: 420, material: "wood" },
      { areaM2: 520, material: "concrete" },
      { areaM2: 1800, material: "openAir" }
    ]
  });
  const gestureReverb = createGestureStationReverb(stationRt60.rt60MidSeconds);

  let snowCoverBuilder: ReturnType<typeof world.snowCover> | null = null;
  let snowOrigin: readonly [number, number, number] | null = null;
  let ffHandle: AuraRuntimeNodeHandle | undefined;
  let leafHandle: AuraRuntimeNodeHandle | undefined;
  let mountedTier1 = false;
  let disposed = false;
  let deferredRaf = 0;

  // Defer ALL 6.4.2 scene additions & VSM post-pass until after Frame 1 so cold boot stays <= 2.2 s.
  const mountTier1 = (): void => {
    if (disposed || mountedTier1) return;
    mountedTier1 = true;

    // 1. Station platform neon sign ("LINE 4") mounted on each town's track-facing canopy fascia
    const neon = prefabs.neonSign({
      text: "LINE 4",
      color: "#ffb44c",
      flicker: "steady",
      emissive: 3.4,
      letterHeight: 0.56,
      tubeRadius: 0.02,
      backingFrame: true,
      tubeLight: false,
      seed: 404
    });
    const { tubeGeometry, backingGeometry } = neon.spec;
    const tubeSpec = geometry.define({
      positions: tubeGeometry.positions,
      normals: tubeGeometry.normals,
      uvs: tubeGeometry.uvs,
      indices: tubeGeometry.indices
    });
    const backingSpec = backingGeometry
      ? geometry.define({
          positions: backingGeometry.positions,
          normals: backingGeometry.normals,
          uvs: backingGeometry.uvs,
          indices: backingGeometry.indices
        })
      : null;
    const tubeMat = material.emissive({ color: "#ffb44c", emissive: "#ff9e32", emissiveIntensity: 3.2, practical: true });
    const backingMat = material.pbr({ color: "#1a1714", roughness: 0.68, metalness: 0.45 });

    // 2. Aura3D 6.4.2 material.wearLayer — weathered cast-iron railway platform stanchions (individual primitives, never instanced)
    const ironBase = material.pbr({ color: "#323842", roughness: 0.64, metallic: 0.68 });
    const weatheredIronMat = material.wearLayer(ironBase, {
      kind: "rust",
      amount: 0.58,
      scale: 3.2,
      color: "#6e3820",
      seed: 6441
    });
    const stonePlinthMat = material.wearLayer(
      material.pbr({ color: "#8c8478", roughness: 0.84, metallic: 0.04 }),
      {
        kind: "water-stain",
        amount: 0.5,
        scale: 2.6,
        color: "#44484d",
        seed: 6449
      }
    );

    // 3. Aura3D 6.4.2 material.iceCrystal — crystalline frost pillars & hanging ice lanterns in the winter zone (Town 3)
    const iceCrystalMat = material.iceCrystal({
      crackDepth: 0.62,
      frostAmount: 0.55,
      subsurfaceColor: "#8ed8ff",
      bubbles: 0.34,
      ior: 1.31
    });
    const snowTownIdx = stationList.length > SNOW_TOWN_INDEX ? SNOW_TOWN_INDEX : Math.max(0, stationList.length - 1);

    for (let i = 0; i < stationList.length; i++) {
      const st = stationList[i]!;
      const p = st.position ?? [0, 0, 0];
      const yaw = st.rotation?.[1] ?? 0;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const sx = Math.cos(yaw);
      const sz = -Math.sin(yaw);

      const neonId = `wave2-station-neon-${i}`;
      if (!app.nodes.has(neonId)) {
        const signX = p[0] - sx * 1.45;
        const signY = p[1] + 4.18;
        const signZ = p[2] - sz * 1.45;
        const parts = [
          ...(backingSpec
            ? [geometry.custom(backingSpec, { name: `${neonId}-backing`, material: backingMat, castShadow: false, receiveShadow: false })]
            : []),
          geometry.custom(tubeSpec, { name: `${neonId}-tubes`, material: tubeMat, castShadow: false, receiveShadow: false })
        ];
        add(group(neonId, parts, { position: [signX, signY, signZ], rotation: [0, yaw - Math.PI / 2, 0] }).runtime({ id: neonId }));
      }

      // Weathered iron railway platform stanchions anchored flush from platform top (p[1] + 0.45) to canopy soffit (p[1] + 4.38)
      for (const along of [-11.5, 11.5]) {
        const stanchionId = `last-train-v64-stanchion-${i}-${along < 0 ? "s" : "n"}`;
        if (!app.nodes.has(stanchionId)) {
          const px = p[0] + sx * 1.0 + fx * along;
          const pz = p[2] + sz * 1.0 + fz * along;
          add(
            group(
              stanchionId,
              [
                primitives.box({
                  name: `${stanchionId}-plinth`,
                  size: [0.46, 0.36, 0.46],
                  position: [0, 0.18, 0],
                  material: stonePlinthMat,
                  castShadow: false,
                  receiveShadow: true
                }),
                primitives.cylinder({
                  name: `${stanchionId}-column`,
                  size: [0.16, 3.62, 0.16],
                  position: [0, 2.14, 0],
                  material: weatheredIronMat,
                  castShadow: false,
                  receiveShadow: true
                })
              ],
              { position: [px, p[1] + 0.45, pz], rotation: [0, yaw, 0] }
            ).runtime({ id: stanchionId })
          );
        }
      }

      // Winter zone (Drowned Observatory): frosted world.snowCover embankment + material.iceCrystal pillars & canopy lanterns
      if (i === snowTownIdx) {
        const snowId = "last-train-v64-alpine-snow-cover";
        if (!app.nodes.has(snowId)) {
          const snowX = p[0] + sx * 15.5;
          const snowY = p[1] - 0.6;
          const snowZ = p[2] + sz * 15.5;
          snowOrigin = [snowX, snowY, snowZ];
          snowCoverBuilder = world.snowCover({
            id: snowId,
            name: snowId,
            amount: 0.86,
            slopeBias: 0.5,
            windDirection: [0.7, -0.22, 0.68],
            sparkle: 0.92,
            trails: true,
            meltRate: 0.015,
            season: "winter",
            resolution: 128,
            span: 34,
            maxDepth: 0.22,
            rimHeight: 0.1
          });
          add(snowCoverBuilder.position(snowX, snowY, snowZ).toJSON() as unknown as AuraSceneNode);
        }

        const snowBankId = "last-train-v64-alpine-snow-far";
        if (!app.nodes.has(snowBankId)) {
          const bankX = p[0] - sx * 16.5;
          const bankY = p[1] - 0.62;
          const bankZ = p[2] - sz * 16.5;
          add(
            world
              .snowCover({
                id: snowBankId,
                name: snowBankId,
                amount: 0.82,
                slopeBias: 0.48,
                sparkle: 0.85,
                trails: false,
                season: "winter",
                resolution: 64,
                span: 24
              })
              .position(bankX, bankY, bankZ)
              .toJSON() as unknown as AuraSceneNode
          );
        }

        // Frosted crystalline platform pillars & canopy-hung ice lanterns seated solidly on Town 3's platform
        for (const along of [-6.0, 6.0]) {
          const frostId = `last-train-v64-winter-crystal-${along < 0 ? "s" : "n"}`;
          if (!app.nodes.has(frostId)) {
            const cx = p[0] + sx * 1.0 + fx * along;
            const cz = p[2] + sz * 1.0 + fz * along;
            add(
              group(
                frostId,
                [
                  // Frosted crystalline pillar sleeve seated flush on the platform deck
                  primitives.cylinder({
                    name: `${frostId}-pillar`,
                    size: [0.24, 3.92, 0.24],
                    position: [0, 1.96, 0],
                    material: iceCrystalMat,
                    castShadow: false,
                    receiveShadow: true
                  }),
                  // Canopy-mounted crystalline frost lantern suspended by a steel rod from canopy soffit (never floating)
                  primitives.cylinder({
                    name: `${frostId}-hanger`,
                    size: [0.04, 0.34, 0.04],
                    position: [-1.7, 3.78, 0],
                    material: weatheredIronMat,
                    castShadow: false,
                    receiveShadow: false
                  }),
                  primitives.box({
                    name: `${frostId}-lantern`,
                    size: [0.3, 0.44, 0.3],
                    position: [-1.7, 3.42, 0],
                    material: iceCrystalMat,
                    castShadow: false,
                    receiveShadow: false
                  })
                ],
                { position: [cx, p[1] + 0.45, cz], rotation: [0, yaw, 0] }
              ).runtime({ id: frostId })
            );
          }
        }
      }
    }

    // 4. Twilight station fireflies (56 instances in 1 draw)
    const ffInit: AuraTransformSpec[] = Array.from({ length: FIREFLY_COUNT }, () => ({ position: [0, -400, 0] }));
    if (!app.nodes.has("wave2-twilight-fireflies")) {
      add(
        instances
          .sphere({
            name: "wave2-twilight-fireflies",
            size: 0.11,
            params: { widthSegments: 6, heightSegments: 4 },
            transforms: ffInit,
            material: material.emissive({ color: "#ffd972", emissive: "#ffbe48", emissiveIntensity: 3.2, practical: true }),
            castShadow: false,
            receiveShadow: false,
            frustumCulled: false
          })
          .runtime({ id: "wave2-twilight-fireflies" })
      );
    }

    // 5. Drifting autumn leaves (56 instances in 1 draw)
    const leafPalette = ["#d96b27", "#c4421d", "#e6a435", "#a8381b"] as const;
    const leafInit: AuraTransformSpec[] = Array.from({ length: LEAF_COUNT }, () => ({ position: [0, -400, 0] }));
    const leafColors = Array.from({ length: LEAF_COUNT }, (_, i) => leafPalette[i % leafPalette.length]!);
    if (!app.nodes.has("wave2-autumn-leaves")) {
      add(
        instances
          .plane({
            name: "wave2-autumn-leaves",
            size: [0.18, 1, 0.14],
            transforms: leafInit,
            colors: leafColors,
            material: material.pbr({ color: "#ffffff", roughness: 0.72, metalness: 0.0, doubleSided: true }),
            castShadow: false,
            receiveShadow: false,
            frustumCulled: false
          })
          .runtime({ id: "wave2-autumn-leaves" })
      );
    }

    // 6. Mount the shadows.vsm node in Tier 1
    try {
      releaseVsmPass = mountVsm(app, vsm);
    } catch {
      releaseVsmPass = undefined;
    }

    ffHandle = app.nodes.get("wave2-twilight-fireflies");
    leafHandle = app.nodes.get("wave2-autumn-leaves");
  };

  if (typeof requestAnimationFrame === "function") {
    deferredRaf = requestAnimationFrame(() => {
      deferredRaf = requestAnimationFrame(mountTier1);
    });
  } else {
    mountTier1();
  }

  const ffMatrices = new Float32Array(FIREFLY_COUNT * 16);
  const leafMatrices = new Float32Array(LEAF_COUNT * 16);
  let prevAx: number | null = null;
  let prevAz = 0;
  let acousticsClock = 0;
  let snowClock = 0;

  // Day and night replace the scene in place, and the watcher below notices up to 500 ms later. Until then the handles
  // above belong to retired nodes and throw.
  const mountedScene = app.scene;
  const stopFrame = app.onFrame(({ dt }) => {
    if (app.scene !== mountedScene) return;
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const tram = app.nodes.get("tram-body") ?? app.nodes.get("tram-livery");
    const ax = tram ? tram.position[0] : (stationList[0]?.position?.[0] ?? 0);
    const ay = tram ? tram.position[1] : (stationList[0]?.position?.[1] ?? 0);
    const az = tram ? tram.position[2] : (stationList[0]?.position?.[2] ?? 0);

    let tramSpeed = 0;
    if (prevAx !== null && safeDt > 1e-4) {
      const dist = Math.hypot(ax - prevAx, az - prevAz);
      if (dist < 25) tramSpeed = dist / safeDt;
    }
    prevAx = ax;
    prevAz = az;

    // Snap VSM L0 clipmap to active tram world position
    vsm.snapOrigin([ax, ay + 2.0, az], 0);
    vsmController.update({
      cameraPosition: [ax, ay + 6.5, az + 12],
      sunDirection: [0.46, 0.47, 0.75]
    });

    // Step winter snow accumulation & stamp subtle trackside drift ripples near Drowned Observatory
    if (snowCoverBuilder && snowOrigin) {
      snowCoverBuilder.handle.step(safeDt, 0.06);
      snowClock += safeDt;
      if (snowClock >= 0.45) {
        snowClock = 0;
        const dx = ax - snowOrigin[0];
        const dz = az - snowOrigin[2];
        if (Math.hypot(dx, dz) < 32) {
          snowCoverBuilder.handle.stampFootprint(dx, dz, 1.35, 0.14);
          snowCoverBuilder.handle.flush();
        }
      }
    }

    // Periodic tram station & coastal tunnel acoustic reverb evaluation
    acousticsClock += safeDt;
    if (acousticsClock >= 0.25) {
      acousticsClock = 0;
      const direct = stationAcoustics.traceDirectPath([0, 2.2, 0], [6.0, 2.4, 8.0]);
      stationAcoustics.evaluateDoppler({
        sourcePosition: [0, 2.0, -8],
        sourceVelocity: [0, 0, tramSpeed],
        listenerPosition: [6.0, 2.4, 6.0],
        listenerVelocity: [0, 0, tramSpeed * 0.92]
      });
      gestureReverb.update(direct.cutoffHz, tramSpeed);
    }

    if (ffHandle) {
      stationFireflies.step(safeDt);
      const pos = stationFireflies.field.positions;
      const intensities = stationFireflies.field.intensities;
      for (let i = 0; i < FIREFLY_COUNT; i++) {
        const p3 = i * 3;
        const m = i * 16;
        const s = 0.35 + (intensities[i] ?? 0.5) * 1.15;
        ffMatrices[m + 0] = s; ffMatrices[m + 1] = 0; ffMatrices[m + 2] = 0; ffMatrices[m + 3] = 0;
        ffMatrices[m + 4] = 0; ffMatrices[m + 5] = s; ffMatrices[m + 6] = 0; ffMatrices[m + 7] = 0;
        ffMatrices[m + 8] = 0; ffMatrices[m + 9] = 0; ffMatrices[m + 10] = s; ffMatrices[m + 11] = 0;
        ffMatrices[m + 12] = ax + pos[p3]!;
        ffMatrices[m + 13] = ay + 0.5 + pos[p3 + 1]!;
        ffMatrices[m + 14] = az + pos[p3 + 2]!;
        ffMatrices[m + 15] = 1;
      }
      ffHandle.setInstanceMatrices(ffMatrices, FIREFLY_COUNT);
    }

    if (leafHandle) {
      autumnLeaves.step(safeDt);
      const pos = autumnLeaves.field.positions;
      const rot = autumnLeaves.field.rotations;
      const sizes = autumnLeaves.field.sizes;
      for (let i = 0; i < LEAF_COUNT; i++) {
        const p3 = i * 3;
        const s = Math.max(0.6, Math.min(1.5, (sizes[i] ?? 0.14) * 7.5));
        writeEulerScaleMatrix(
          leafMatrices,
          i * 16,
          ax + pos[p3]!,
          ay + 0.4 + pos[p3 + 1]!,
          az + pos[p3 + 2]!,
          rot[p3]!,
          rot[p3 + 1]!,
          rot[p3 + 2]!,
          s,
          s,
          s
        );
      }
      leafHandle.setInstanceMatrices(leafMatrices, LEAF_COUNT);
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
        entry.unsub = mountWave2LastTrainFeatures(app);
      });
    }
    ticks += 1;
    if (ticks < 180) requestAnimationFrame(step);
    // Once: the timer runs this function too, and one more timer per run doubled their number every half second.
    else if (ticks === 180) window.setInterval(step, 500);
  };
  requestAnimationFrame(step);
}

watchLiveApp();
