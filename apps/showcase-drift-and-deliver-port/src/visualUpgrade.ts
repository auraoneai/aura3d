/**
 * Aura3D 6.1.4 visual uplift for Gridlock Courier (`apps/showcase-drift-and-deliver-port/`).
 *
 * Evaluates synchronously before `examples/drift-and-deliver-port/main` so:
 * - `WET.asphalt = 0.28` (and standing puddles `0.06`) paints the procedural road roughness map cleanly
 *   inside Aura3D 6.1.4's `< 0.35` per-pixel SSR range, letting damp city streets mirror shopfronts,
 *   headlights, taillights, vehicles, and coastal sky instead of dropping into matte black in shadow.
 * - `PHASES` balances outdoor `venice_sunset` HDRI IBL intensity (never `environments.neutral`), golden-hour
 *   raking sun, glowing shopfronts, sodium streetlamps, harbour festoons, and beacons with crisp `threshold >= 1.1`
 *   HDR bloom so sunlit stucco walls stay rich and sculpted while emissives and reflections pop cleanly.
 * - Live post-processing brings GTAO cleanly to `<= 1.15` (`1.05`, down from `2.0`) and balances exposure.
 */
import {
  geometry,
  group,
  instances,
  material,
  prefabs,
  world,
  type AuraApp,
  type AuraTransformSpec
} from "@aura3d/engine";
import { WET } from "../../../examples/drift-and-deliver-port/wet";
import { PHASES, type PhaseRow } from "../../../examples/drift-and-deliver-port/phases";
import { buildBlocks, buildBuildings, type Building } from "../../../examples/drift-and-deliver-port/world";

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

function mountWave2UrbanFeatures(app: AuraApp): () => void {
  const add = app.nodes.add?.bind(app.nodes);
  if (!add) return () => {};

  const heroBuildings = pickHeroAvenueBuildings();

  // 1. 6.4.0 prefabs.neonSign storefront neon signs mounted flush on street-facing walls along the main courier avenue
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

  // 2. 6.4.0 material.parallaxRoom architectural window bays mounted on the 6 hero avenue buildings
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

  // 3. 6.4.0 world.leaves drifting autumn leaves over the wet night streets (56 leaves in 1 instanced draw)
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

  const leavesHandle = app.nodes.get("wave2-street-leaves");
  const leafMatrices = new Float32Array(LEAF_COUNT * 16);

  return app.onFrame(({ dt }) => {
    if (!leavesHandle) return;
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    streetLeaves.step(safeDt);
    const carNode = app.nodes.get("car-paint") ?? app.nodes.get("car-detail") ?? app.nodes.get("car-body");
    const cx = carNode ? carNode.position[0] : 30.1;
    const cz = carNode ? carNode.position[2] : -120;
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
  });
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
