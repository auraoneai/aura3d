/**
 * Aura3D 6.4.0 Living World & Urban Signage integration for Lamplight Line (`apps/showcase-last-train-port/`).
 *
 * Mounts onto the live AuraApp without duplicating or modifying `examples/last-train-port/`:
 * - `prefabs.neonSign` station platform canopy sign ("LINE 4") using real 3D glass-tube stroke geometry
 *   aligned to each station's track-facing canopy fascia.
 * - `world.fireflies` Kuramoto phase-synchronized warm twilight station fireflies (56 instances, 1 draw call).
 * - `world.leaves` curl-wind drifting autumn leaves around the tram and station plaza (56 instances, 1 draw call).
 */
import {
  geometry,
  group,
  instances,
  material,
  prefabs,
  world,
  type AuraApp,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";

interface LiveAppRegistry {
  readonly all?: () => readonly AuraApp[];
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

function mountWave2LastTrainFeatures(app: AuraApp): () => void {
  const add = app.nodes.add?.bind(app.nodes);
  if (!add) return () => {};

  // 1. 6.4.0 prefabs.neonSign station platform sign ("LINE 4") mounted on each town's track-facing canopy fascia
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

  const platformsNode = findNodeByRuntimeId(app.scene.nodes, "platforms") as
    | { readonly instances?: readonly { readonly position?: readonly [number, number, number]; readonly rotation?: readonly [number, number, number] }[] }
    | undefined;
  const stationList = platformsNode?.instances ?? [];
  for (let i = 0; i < stationList.length; i++) {
    const id = `wave2-station-neon-${i}`;
    if (app.nodes.has(id)) continue;
    const st = stationList[i]!;
    const p = st.position ?? [0, 0, 0];
    const yaw = st.rotation?.[1] ?? 0;
    const sx = Math.cos(yaw);
    const sz = -Math.sin(yaw);
    // Offset 1.45 m from platform centre toward the track edge & up onto the canopy fascia
    const signX = p[0] - sx * 1.45;
    const signY = p[1] + 4.18;
    const signZ = p[2] - sz * 1.45;
    const parts = [
      ...(backingSpec
        ? [geometry.custom(backingSpec, { name: `${id}-backing`, material: backingMat, castShadow: false, receiveShadow: false })]
        : []),
      geometry.custom(tubeSpec, { name: `${id}-tubes`, material: tubeMat, castShadow: false, receiveShadow: false })
    ];
    add(group(id, parts, { position: [signX, signY, signZ], rotation: [0, yaw - Math.PI / 2, 0] }).runtime({ id }));
  }

  // 2. 6.4.0 world.fireflies warm twilight station fireflies (56 Kuramoto oscillators in 1 instanced draw)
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

  // 3. 6.4.0 world.leaves drifting autumn leaves (56 curl-wind leaves in 1 instanced draw)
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

  const ffHandle = app.nodes.get("wave2-twilight-fireflies");
  const leafHandle = app.nodes.get("wave2-autumn-leaves");
  const ffMatrices = new Float32Array(FIREFLY_COUNT * 16);
  const leafMatrices = new Float32Array(LEAF_COUNT * 16);

  return app.onFrame(({ dt }) => {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const tram = app.nodes.get("tram-body") ?? app.nodes.get("tram-livery");
    const ax = tram ? tram.position[0] : (stationList[0]?.position?.[0] ?? 0);
    const ay = tram ? tram.position[1] : (stationList[0]?.position?.[1] ?? 0);
    const az = tram ? tram.position[2] : (stationList[0]?.position?.[2] ?? 0);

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
    else window.setInterval(step, 500);
  };
  requestAnimationFrame(step);
}

watchLiveApp();
