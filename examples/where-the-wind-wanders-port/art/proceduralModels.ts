/**
 * The Bellkeeper's Walk (`where-the-wind-wanders-port`) — 100% Procedural Multi-Material Art Module.
 *
 * Sculpts the articulated multi-material Bellkeeper Wanderer (`hero`) and all pastoral highland
 * sanctuary architecture, flora, and interactive props directly on `@aura3d/engine` +
 * `apps/showcase-port-shared/proceduralKernel.ts` with zero external `.glb` files and zero `three` imports.
 */
import {
  geometry,
  group,
  instances,
  material,
  model,
  type AuraColor,
  type AuraCustomGeometrySpec,
  type AuraMaterialSpec,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec,
  type scene
} from "@aura3d/engine";
import {
  archwayVoussoirSlots,
  assembleMultiMaterialNode,
  bakeMeshCavityAO,
  bevelBoxMesh,
  bezierCurve2,
  buildGroupedGeometrySpec,
  catmullRomSpline3,
  coniferBoughTierMesh,
  deformMesh,
  extrudePolygonMesh,
  hash01,
  icosphereFacetMesh,
  latheMesh,
  layeredCanopyMesh,
  loftSectionsMesh,
  memoizeGeometry,
  mergeRawMeshes,
  paintMeshColors,
  sculptAnatomicalLimbMesh,
  sculptCurvedHairLockMesh,
  sculptDrapedGarmentMesh,
  sculptHumanoidLimbMesh,
  sculptOrganicSdfMesh,
  sculptStylizedHeadMesh,
  sdfEllipsoid,
  sdfTaperedCapsule,
  sminPoly,
  stratifiedCliffMesh,
  subdivideSmoothMesh,
  taubinSmoothMesh,
  transformMesh,
  tubeSweepMesh,
  type MultiMatSlot,
  type RawMesh,
  type TransformOpts,
  type V2,
  type V3,
  type V4
} from "../../../apps/showcase-port-shared/proceduralKernel";
import { RIGHT_STRIKE_PHASE } from "../gait-motion";
import { CLIP_SECONDS, STRIDE_SPEED, type Gait } from "../locomotion";
import { STRUCTURES } from "../sim";
import { SEA_LEVEL, terrainHeight } from "../terrain";
import type { Scenery } from "../scenery";
import { JETTY_LANTERN, PATH_LANTERNS, SHRINE_SPOT, VILLAGER_SPOTS } from "../decor-layout";
import { IDOL_FIT, IDOL_MODELS, createIdolBellkeeperNode, idolBellNode, idolBoatNode, idolCottageNode, idolLanternPosts, idolStaticNode, idolVillagerNode, idolWindmillNode } from "./idolModels";
import { cachedBotanicalTree } from "./wave3Meadow";
import { clearingTree } from "../phoneView";
import { MESHY_ASSETS } from "../../../apps/showcase-where-the-wind-wanders-port/src/meshy-assets";

type SceneBuilder = ReturnType<typeof scene>;
type AuraGroupNode = ReturnType<typeof group>["value"];

function unnamed(spec: AuraMaterialSpec): AuraMaterialSpec {
  const { name: _name, ...rest } = spec;
  return rest;
}

/** Material slot indices into `getHighlandMaterials()`. */
export const MAT = {
  STONE_LIGHT: 0,
  STONE_MOSS: 1,
  STONE_KEY: 2,
  LIMEWASH: 3,
  OAK_DARK: 4,
  TIMBER_WARM: 5,
  LACQUER_TRIM: 6,
  THATCH_ROOF: 7,
  SLATE_SHINGLE: 8,
  TERRACOTTA: 9,
  BRONZE_BELL: 10,
  IRON_FORGED: 11,
  BRASS_POLISHED: 12,
  LINEN_CLOTH: 13,
  SILK_ACCENT: 14,
  HEARTH_EMISSIVE: 15,
  RUNE_EMISSIVE: 16,
  FOLIAGE_OAK: 17,
  BARK_GNARLED: 18,
  HULL_TIMBER: 19,
  TERRACOTTA_SUN: 20,
  CLOAK_SAFFRON: 21,
  CLOAK_INDIGO: 22,
  CLOAK_SAGE: 23,
  TUNIC_SLATE: 24,
  REED_STRAW: 25,
  SKIN_SERENE: 26,
  LEATHER_SUPPLE: 27,
  EYE_INK: 28
} as const;

let cachedHighlandMaterials: readonly AuraMaterialSpec[] | null = null;
let cachedMullionGlassMat: AuraMaterialSpec | null = null;
let cachedInstFloraMats: {
  readonly bark: AuraMaterialSpec;
  readonly pine: AuraMaterialSpec;
  readonly cypress: AuraMaterialSpec;
  readonly canopy: AuraMaterialSpec;
  readonly shrub: AuraMaterialSpec;
  readonly stone: AuraMaterialSpec;
  readonly fenceWood: AuraMaterialSpec;
  readonly iron: AuraMaterialSpec;
  readonly brass: AuraMaterialSpec;
  readonly ember: AuraMaterialSpec;
  readonly rune: AuraMaterialSpec;
} | null = null;

/**
 * Pastoral highland multi-material library spanning 10 physical `@aura3d/engine` material presets:
 * `matteClay`, `ceramic`, `pbr`, `lacquer`, `brushedMetal`, `studioMetal`, `fabric`, `felt`,
 * `physical` (mullion/lantern glass), and `emissive` (`practical: true`).
 */
export function getHighlandMaterials(): readonly AuraMaterialSpec[] {
  return (cachedHighlandMaterials ??= [
    unnamed(material.matteClay({ color: "#bdb59f", roughness: 0.91, envMapIntensity: 0.68 })),
    unnamed(material.matteClay({ color: "#82886f", roughness: 0.94, envMapIntensity: 0.6 })),
    unnamed(material.matteClay({ color: "#d4c8a7", roughness: 0.86, envMapIntensity: 0.74 })),
    unnamed(material.matteClay({ color: "#faf1dc", roughness: 0.88, envMapIntensity: 0.75 })),
    unnamed(material.pbr({ color: "#583b22", roughness: 0.82, metallic: 0, envMapIntensity: 0.64 })),
    unnamed(material.pbr({ color: "#a87a49", roughness: 0.74, metallic: 0, envMapIntensity: 0.7 })),
    unnamed(material.lacquer({ color: "#9c3526", roughness: 0.32, clearcoat: 0.78, clearcoatRoughness: 0.14, envMapIntensity: 1.08 })),
    unnamed(material.pbr({ color: "#b3844c", roughness: 0.92, metallic: 0, sheen: 0.28, sheenColor: "#e2c38a", sheenRoughness: 0.82, envMapIntensity: 0.56 })),
    unnamed(material.matteClay({ color: "#53606a", roughness: 0.78, envMapIntensity: 0.76 })),
    unnamed(material.ceramic({ color: "#c94f33", roughness: 0.34, clearcoat: 0.46, clearcoatRoughness: 0.2, envMapIntensity: 0.94 })),
    unnamed(material.brushedMetal({ color: "#d4a656", roughness: 0.24, metallic: 0.94, anisotropy: 0.82, anisotropyRotation: 0, clearcoat: 0.16, clearcoatRoughness: 0.18, envMapIntensity: 1.6 })),
    unnamed(material.brushedMetal({ color: "#3d4247", roughness: 0.48, metallic: 0.88, anisotropy: 0.55, clearcoat: 0, envMapIntensity: 1.1 })),
    unnamed(material.studioMetal({ color: "#f0d58c", roughness: 0.18, metallic: 0.96, clearcoat: 0, envMapIntensity: 1.68 })),
    unnamed(material.fabric({ color: "#f6ecd2", roughness: 0.68, clearcoat: 0, sheen: 0.62, sheenColor: "#fff9e8", sheenRoughness: 0.72, envMapIntensity: 0.08, doubleSided: true })),
    unnamed(material.felt({ color: "#d4533c", roughness: 0.64, clearcoat: 0, sheen: 0.76, sheenColor: "#ffa88e", sheenRoughness: 0.62, envMapIntensity: 0.08, doubleSided: true })),
    unnamed(material.emissive({ color: "#ffdd94", emissive: "#ffb344", emissiveIntensity: 2.15, roughness: 0.24, practical: true })),
    unnamed(material.emissive({ color: "#9ee6d8", emissive: "#7fd8c8", emissiveIntensity: 1.32, roughness: 0.3, practical: true })),
    unnamed(material.pbr({ color: "#5ab84a", roughness: 0.84, metallic: 0, sheen: 0.24, sheenColor: "#7ed45b", sheenRoughness: 0.78, envMapIntensity: 0.62 })),
    unnamed(material.pbr({ color: "#5b422b", roughness: 0.91, metallic: 0, envMapIntensity: 0.52 })),
    unnamed(material.pbr({ color: "#3b6883", roughness: 0.68, metallic: 0, clearcoat: 0.18, clearcoatRoughness: 0.35, envMapIntensity: 0.85 })),
    unnamed(material.ceramic({ color: "#da6040", roughness: 0.36, clearcoat: 0.42, clearcoatRoughness: 0.22, envMapIntensity: 0.92 })),
    unnamed(material.fabric({ color: "#df9428", roughness: 0.64, clearcoat: 0, sheen: 0.78, sheenColor: "#ffe09a", sheenRoughness: 0.62, envMapIntensity: 0.08, doubleSided: true })),
    unnamed(material.fabric({ color: "#2b427d", roughness: 0.66, clearcoat: 0, sheen: 0.74, sheenColor: "#89a8f2", sheenRoughness: 0.64, envMapIntensity: 0.08, doubleSided: true })),
    unnamed(material.fabric({ color: "#688262", roughness: 0.65, clearcoat: 0, sheen: 0.78, sheenColor: "#c8dfb8", sheenRoughness: 0.62, envMapIntensity: 0.08, doubleSided: true })),
    unnamed(material.fabric({ color: "#48596a", roughness: 0.67, clearcoat: 0, sheen: 0.7, sheenColor: "#a6bdd4", sheenRoughness: 0.66, envMapIntensity: 0.08, doubleSided: true })),
    unnamed(material.fabric({ color: "#cfa665", roughness: 0.68, clearcoat: 0, sheen: 0.62, sheenColor: "#f7e2b2", sheenRoughness: 0.68, envMapIntensity: 0.08, doubleSided: true })),
    unnamed(material.matteClay({ color: "#ecc4a0", roughness: 0.64, envMapIntensity: 0.07 })),
    unnamed(material.pbr({ color: "#6c4527", roughness: 0.64, metallic: 0, clearcoat: 0, envMapIntensity: 0.09 })),
    unnamed(material.pbr({ color: "#261c18", roughness: 0.38, metallic: 0, clearcoat: 0.16, clearcoatRoughness: 0.24, envMapIntensity: 0.85 }))
  ]);
}

const slotMemoCache = new Map<string, readonly MultiMatSlot[]>();
function memoSlots(key: string, build: () => MultiMatSlot[]): readonly MultiMatSlot[] {
  let hit = slotMemoCache.get(key);
  if (!hit) {
    hit = build();
    slotMemoCache.set(key, hit);
  }
  return hit;
}

/** Warm translucent cottage-window & lantern pane glass (`castShadow: false` on every pane mesh). */
export function getMullionGlassMat(): AuraMaterialSpec {
  return (cachedMullionGlassMat ??= unnamed(
    material.physical({
      color: "#ffe2a6",
      roughness: 0.06,
      opacity: 0.46,
      clearcoat: 1,
      ior: 1.5
    })
  ));
}

/** Strictly `clearcoat: 0, sheen: 0` PBR materials for `>16` `instances.custom` flora & village batches. */
function getInstFloraMats() {
  return (cachedInstFloraMats ??= {
    bark: unnamed(material.pbr({ color: "#634830", roughness: 0.9, metallic: 0, clearcoat: 0, sheen: 0, envMapIntensity: 0.54 })),
    pine: unnamed(material.pbr({ color: "#438540", roughness: 0.85, metallic: 0, clearcoat: 0, sheen: 0, envMapIntensity: 0.58 })),
    cypress: unnamed(material.pbr({ color: "#36724c", roughness: 0.84, metallic: 0, clearcoat: 0, sheen: 0, envMapIntensity: 0.58 })),
    canopy: unnamed(material.pbr({ color: "#5ab84a", roughness: 0.84, metallic: 0, clearcoat: 0, sheen: 0, envMapIntensity: 0.62 })),
    shrub: unnamed(material.pbr({ color: "#7ed45b", roughness: 0.86, metallic: 0, clearcoat: 0, sheen: 0, envMapIntensity: 0.58 })),
    stone: unnamed(material.matteClay({ color: "#b2aa95", roughness: 0.9, clearcoat: 0, sheen: 0, envMapIntensity: 0.66 })),
    fenceWood: unnamed(material.pbr({ color: "#a47a4c", roughness: 0.82, metallic: 0, clearcoat: 0, sheen: 0, envMapIntensity: 0.64 })),
    iron: unnamed(material.brushedMetal({ color: "#3d4247", roughness: 0.48, metallic: 0.88, anisotropy: 0.5, clearcoat: 0, sheen: 0, envMapIntensity: 1.08 })),
    brass: unnamed(material.studioMetal({ color: "#eed38a", roughness: 0.2, metallic: 0.95, clearcoat: 0, sheen: 0, envMapIntensity: 1.6 })),
    ember: unnamed(material.emissive({ color: "#ffdd94", emissive: "#ffb344", emissiveIntensity: 2.05, roughness: 0.26, practical: true })),
    rune: unnamed(material.emissive({ color: "#9ee6d8", emissive: "#7fd8c8", emissiveIntensity: 1.32, roughness: 0.3, practical: true }))
  });
}

/** Subdivided icosphere with smooth radial outward vertex normals (`jitter = 0`), for serene sculpted organic forms. */
export function icosphereSmoothMesh(radius: number, subdivisions: 0 | 1 | 2 = 2): RawMesh {
  const base = icosphereFacetMesh(radius, subdivisions, 0, 1);
  const normals = new Array<number>(base.positions.length);
  for (let i = 0; i < base.positions.length; i += 3) {
    const x = base.positions[i]!, y = base.positions[i + 1]!, z = base.positions[i + 2]!;
    const len = Math.hypot(x, y, z) || 1;
    normals[i] = x / len;
    normals[i + 1] = y / len;
    normals[i + 2] = z / len;
  }
  return { ...base, normals };
}

function slot(mesh: RawMesh, materialIndex: number, xf?: TransformOpts): MultiMatSlot {
  return { mesh: xf ? transformMesh(mesh, xf) : mesh, materialIndex };
}

function buildGlassChildNode(name: string, panes: readonly RawMesh[], receiveShadow: boolean) {
  return geometry.custom(mergeRawMeshes(panes), {
    name,
    material: getMullionGlassMat(),
    castShadow: false,
    receiveShadow
  });
}

// ---------------------------------------------------------------------------
// 1. Wayside Bell Shrines & Sculpted Bronze Sanctuary Bell
// ---------------------------------------------------------------------------

export function createBellShrineBelfryNode(opts: {
  readonly name: string;
  readonly position: V3;
  readonly height?: number;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const s = (opts.height ?? 4.6) / 4.6;
  const slots = memoSlots("ww:belfry:v2", () => {
    const out: MultiMatSlot[] = [];

    // Stepped mossy ashlar plinth + worn pilgrim approach flags
    out.push(slot(bakeMeshCavityAO(bevelBoxMesh(3.22, 0.34, 2.92, 0.055), 0.2), MAT.STONE_MOSS, { pos: [0, 0.17, 0] }));
    out.push(slot(bakeMeshCavityAO(bevelBoxMesh(2.82, 0.32, 2.52, 0.048), 0.18), MAT.STONE_LIGHT, { pos: [0, 0.48, 0] }));
    out.push(slot(bevelBoxMesh(1.66, 0.2, 0.64, 0.038), MAT.STONE_KEY, { pos: [0, 0.1, 1.64] }));
    out.push(slot(bevelBoxMesh(1.38, 0.22, 0.52, 0.038), MAT.STONE_LIGHT, { pos: [0, 0.28, 1.34] }));

    // Four corner masonry piers + chamfered stone caps + mortised oak timber posts + radial voussoir arches
    for (const sx of [-1.02, 1.02]) {
      for (const sz of [-0.84, 0.84]) {
        out.push(slot(bakeMeshCavityAO(bevelBoxMesh(0.5, 1.65, 0.5, 0.045), 0.18), MAT.STONE_LIGHT, { pos: [sx, 1.44, sz] }));
        out.push(slot(bevelBoxMesh(0.58, 0.15, 0.58, 0.032), MAT.STONE_KEY, { pos: [sx, 2.32, sz] }));
        out.push(slot(bevelBoxMesh(0.29, 1.56, 0.29, 0.028), MAT.OAK_DARK, { pos: [sx, 3.16, sz] }));
        out.push(slot(bevelBoxMesh(0.35, 0.09, 0.35, 0.016), MAT.IRON_FORGED, { pos: [sx, 2.44, sz] }));
        // Carved timber cloud-corbel brackets fanning under the eaves
        const corbel = catmullRomSpline3([
          [sx * 0.98, 3.56, sz],
          [sx * 1.18, 3.78, sz * 1.08],
          [sx * 1.42, 3.94, sz * 1.24]
        ], 5);
        out.push(slot(tubeSweepMesh(corbel.map(([x, y, z], k) => [x, y, z, 0.062 - k * 0.002] as V4), 6, true), MAT.TIMBER_WARM));
      }
    }
    for (const sz of [-0.84, 0.84]) {
      for (const arch of archwayVoussoirSlots({
        radius: 0.78,
        thickness: 0.22,
        depth: 0.42,
        voussoirs: 9,
        stoneMatA: MAT.STONE_LIGHT,
        stoneMatB: MAT.STONE_MOSS,
        keystoneMat: MAT.STONE_KEY
      })) {
        out.push(slot(arch.mesh, arch.materialIndex, { pos: [0, 2.34, sz] }));
      }
    }

    // Mortised oak belfry wall-plates, curved knee braces, and yoke crossbeam at [0.009, 3.804, 0.463]
    for (const sz of [-0.84, 0.84]) {
      out.push(slot(bevelBoxMesh(2.52, 0.22, 0.3, 0.026), MAT.OAK_DARK, { pos: [0, 3.92, sz] }));
      for (const sx of [-1, 1]) {
        const brace = catmullRomSpline3([[sx * 0.96, 3.02, sz], [sx * 0.72, 3.52, sz], [sx * 0.4, 3.86, sz]], 6);
        out.push(slot(tubeSweepMesh(brace.map(([x, y, z]) => [x, y, z, 0.07] as V4), 7, true), MAT.TIMBER_WARM));
      }
    }
    for (const sx of [-1.02, 1.02]) {
      out.push(slot(bevelBoxMesh(0.3, 0.22, 2.16, 0.026), MAT.OAK_DARK, { pos: [sx, 3.92, 0] }));
    }
    // Yoke support beams flanking and supporting the bell pivot at [0.009, 3.804, 0.463]
    out.push(slot(bevelBoxMesh(2.26, 0.2, 0.24, 0.025), MAT.OAK_DARK, { pos: [0.009, 3.92, 0.463] }));
    for (const sx of [-0.44, 0.44]) {
      out.push(slot(bevelBoxMesh(0.12, 0.22, 0.26, 0.018), MAT.IRON_FORGED, { pos: [0.009 + sx, 3.83, 0.463] }));
    }

    // Concave-cambered riven-slate sanctuary pagoda/hip roof (7 smooth stations) + terracotta ridge + turned brass finial
    const roofLevels: readonly [number, number, number][] = [
      [1.76, 1.54, 3.93],
      [1.58, 1.38, 4.02],
      [1.32, 1.15, 4.16],
      [1.02, 0.88, 4.32],
      [0.72, 0.58, 4.46],
      [0.44, 0.28, 4.56],
      [0.24, 0.07, 4.62]
    ];
    const roofSections: V3[][] = roofLevels.map(([hx, hz, ry]) => [
      [-hx, ry, -hz],
      [0, ry - 0.022, -hz * 0.96],
      [hx, ry, -hz],
      [hx * 0.96, ry - 0.022, 0],
      [hx, ry, hz],
      [0, ry - 0.022, hz * 0.96],
      [-hx, ry, hz],
      [-hx * 0.96, ry - 0.022, 0]
    ]);
    out.push(slot(bakeMeshCavityAO(loftSectionsMesh(roofSections, true, true), 0.2), MAT.SLATE_SHINGLE));
    out.push(slot(bevelBoxMesh(0.92, 0.12, 0.18, 0.028), MAT.TERRACOTTA, { pos: [0, 4.63, 0] }));
    const finialCurve = bezierCurve2([0, 0], [0.095, 0.08], [0.032, 0.28], [0, 0.48], 14);
    out.push(slot(latheMesh(finialCurve, 16), MAT.BRASS_POLISHED, { pos: [0, 4.65, 0] }));

    // Votive brass sanctuary lamp suspended beside the south-east pier
    const lampPos: V3 = [1.02, 2.74, 1.08];
    out.push(slot(bevelBoxMesh(0.08, 0.08, 0.36, 0.015), MAT.IRON_FORGED, { pos: [1.02, 2.98, 0.94] }));
    out.push(slot(latheMesh([[0, -0.14], [0.11, -0.1], [0.13, -0.05], [0.03, -0.04]], 10, true), MAT.BRASS_POLISHED, { pos: lampPos }));
    out.push(slot(latheMesh([[0.03, 0.08], [0.15, 0.1], [0.08, 0.2], [0, 0.25]], 10, true), MAT.BRASS_POLISHED, { pos: lampPos }));
    out.push(slot(icosphereFacetMesh(0.055, 1, 0.05, 7), MAT.HEARTH_EMISSIVE, { pos: [lampPos[0], lampPos[1] + 0.02, lampPos[2]] }));
    return out;
  });

  const lampPane = memoizeGeometry("ww:belfry:pane:v2", () =>
    transformMesh(latheMesh([[0.095, -0.05], [0.115, 0.08]], 8, true), { pos: [1.02, 2.74, 1.08] })
  );
  const body = assembleMultiMaterialNode(`${opts.name}-opaque`, slots, getHighlandMaterials(), {
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
  return group(
    opts.name,
    [body, buildGlassChildNode(`${opts.name}-glass`, [lampPane], opts.receiveShadow)],
    { position: opts.position, scale: s }
  );
}

/**
 * Sculpted patinated-bronze sanctuary bell centered at its yoke axle `[0, 0, 0]`:
 * smooth multi-Bezier lathed sound-bow lip, concave resonant waist, raised inscription bands,
 * six braided crown canons, mortised oak headstock, wrought-iron yoke straps, and suspended forged clapper.
 */
export function createSanctuaryBellNode(opts: {
  readonly name: string;
  readonly id: string;
  readonly position: V3;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const slots = memoSlots("ww:sanctuary-bell:v2", () => {
    const out: MultiMatSlot[] = [];

    // Carved mortised oak yoke headstock & iron axle gudgeons + forged straps
    out.push(slot(bevelBoxMesh(0.78, 0.17, 0.23, 0.026), MAT.OAK_DARK, { pos: [0, 0.025, 0] }));
    out.push(slot(bevelBoxMesh(0.56, 0.08, 0.25, 0.018), MAT.TIMBER_WARM, { pos: [0, 0.11, 0] }));
    out.push(slot(transformMesh(latheMesh([[0, -0.5], [0.038, -0.5], [0.038, 0.5], [0, 0.5]], 12), { rot: [0, 0, -Math.PI * 0.5] }), MAT.IRON_FORGED, { pos: [0, 0, 0] }));
    for (const sx of [-0.21, 0.21]) {
      out.push(slot(bevelBoxMesh(0.068, 0.25, 0.255, 0.012), MAT.IRON_FORGED, { pos: [sx, -0.02, 0] }));
    }

    // Six swept bronze crown canons looping into the headstock
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      const ca = Math.cos(a), sa = Math.sin(a);
      const canon = catmullRomSpline3([
        [ca * 0.145, -0.215, sa * 0.145],
        [ca * 0.19, -0.105, sa * 0.19],
        [ca * 0.075, -0.035, sa * 0.075]
      ], 6);
      out.push(slot(tubeSweepMesh(canon.map(([x, y, z]) => [x, y, z, 0.026] as V4), 8), MAT.BRONZE_BELL));
    }

    // Smooth Bezier-revolved patinated-bronze bell shell (thick flared sound-bow -> concave waist -> rounded shoulder -> crown)
    const lowerBow = bezierCurve2([0.435, -0.965], [0.53, -0.99], [0.565, -0.935], [0.475, -0.835], 8);
    const midWaist = bezierCurve2([0.475, -0.835], [0.355, -0.685], [0.295, -0.49], [0.258, -0.31], 10);
    const upperCrown = bezierCurve2([0.258, -0.31], [0.235, -0.225], [0.14, -0.192], [0, -0.188], 7);
    const bellProfile: V2[] = [...lowerBow, ...midWaist.slice(1), ...upperCrown.slice(1)];
    out.push(slot(bakeMeshCavityAO(latheMesh(bellProfile, 32), 0.16), MAT.BRONZE_BELL));

    // Burnished brass sound-bow lip & raised relief waist inscription fillets
    out.push(slot(latheMesh([[0.485, -0.978], [0.556, -0.942], [0.55, -0.902], [0.482, -0.878]], 32), MAT.BRASS_POLISHED));
    out.push(slot(latheMesh([[0.302, -0.502], [0.322, -0.486], [0.322, -0.46], [0.298, -0.446]], 28), MAT.BRASS_POLISHED));
    out.push(slot(latheMesh([[0.254, -0.332], [0.272, -0.318], [0.27, -0.296], [0.248, -0.284]], 28), MAT.BRASS_POLISHED));

    // Hollow dark interior sound-chamber + forged iron clapper rod & burnished bronze strike ball
    out.push(slot(latheMesh([[0, -0.29], [0.235, -0.51], [0.432, -0.955]], 22), MAT.IRON_FORGED));
    out.push(slot(latheMesh([[0, -0.955], [0.026, -0.955], [0.022, -0.31], [0, -0.31]], 12), MAT.IRON_FORGED));
    out.push(slot(icosphereSmoothMesh(0.098, 2), MAT.BRASS_POLISHED, { pos: [0, -0.91, 0] }));
    return out;
  });

  return assembleMultiMaterialNode(opts.name, slots, getHighlandMaterials(), {
    id: opts.id,
    position: opts.position,
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
}

/** Pathside timber-and-stone wayside shrine housing a minor pilgrim bell and votive flame. */
export function createWaysideShrineNode(opts: {
  readonly name: string;
  readonly position: V3;
  readonly yaw?: number;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const slots = memoSlots("ww:wayside-shrine:v2", () => {
    const out: MultiMatSlot[] = [];
    out.push(slot(bakeMeshCavityAO(bevelBoxMesh(1.48, 0.28, 1.18, 0.042), 0.18), MAT.STONE_MOSS, { pos: [0, 0.14, 0] }));
    out.push(slot(bakeMeshCavityAO(bevelBoxMesh(1.2, 0.78, 0.9, 0.042), 0.16), MAT.STONE_LIGHT, { pos: [0, 0.65, 0] }));
    out.push(slot(bevelBoxMesh(1.3, 0.13, 1.0, 0.032), MAT.STONE_KEY, { pos: [0, 1.08, 0] }));
    for (const sx of [-0.44, 0.44]) {
      out.push(slot(bevelBoxMesh(0.165, 1.06, 0.165, 0.022), MAT.OAK_DARK, { pos: [sx, 1.64, 0.24] }));
      out.push(slot(bevelBoxMesh(0.165, 1.06, 0.165, 0.022), MAT.OAK_DARK, { pos: [sx, 1.64, -0.24] }));
      const bracket = catmullRomSpline3([[sx * 0.96, 1.9, 0.24], [sx * 1.24, 2.04, 0.34], [sx * 1.56, 2.12, 0.46]], 4);
      out.push(slot(tubeSweepMesh(bracket.map(([x, y, z]) => [x, y, z, 0.042] as V4), 6, true), MAT.TIMBER_WARM));
    }
    for (const arch of archwayVoussoirSlots({
      radius: 0.34,
      thickness: 0.13,
      depth: 0.24,
      voussoirs: 7,
      stoneMatA: MAT.STONE_LIGHT,
      stoneMatB: MAT.STONE_MOSS,
      keystoneMat: MAT.STONE_KEY
    })) {
      out.push(slot(arch.mesh, arch.materialIndex, { pos: [0, 1.72, 0.24] }));
    }
    const hood: V3[][] = [
      [[-0.84, 2.1, -0.62], [0.84, 2.1, -0.62], [0.84, 2.1, 0.62], [-0.84, 2.1, 0.62]],
      [[-0.64, 2.28, -0.52], [0.64, 2.28, -0.52], [0.64, 2.28, 0.52], [-0.64, 2.28, 0.52]],
      [[-0.38, 2.52, -0.42], [0.38, 2.52, -0.42], [0.38, 2.52, 0.42], [-0.38, 2.52, 0.42]],
      [[-0.08, 2.76, -0.34], [0.08, 2.76, -0.34], [0.08, 2.76, 0.34], [-0.08, 2.76, 0.34]]
    ];
    out.push(slot(bakeMeshCavityAO(loftSectionsMesh(hood, true, true), 0.18), MAT.SLATE_SHINGLE));
    const miniBell = bezierCurve2([0.19, -0.35], [0.225, -0.31], [0.125, -0.11], [0, 0], 12);
    out.push(slot(latheMesh(miniBell, 22), MAT.BRONZE_BELL, { pos: [0, 2.02, 0] }));
    out.push(slot(icosphereSmoothMesh(0.036, 1), MAT.BRASS_POLISHED, { pos: [0, 1.67, 0] }));
    out.push(slot(icosphereFacetMesh(0.045, 1, 0.04, 13), MAT.HEARTH_EMISSIVE, { pos: [0, 1.2, 0.18] }));
    return out;
  });

  return assembleMultiMaterialNode(opts.name, slots, getHighlandMaterials(), {
    position: opts.position,
    rotation: [0, opts.yaw ?? 0, 0],
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
}

// ---------------------------------------------------------------------------
// 2. Storybook Terracotta-Roofed & Half-Timbered Cottages (Exact Chimney Coord Preserved)
// ---------------------------------------------------------------------------

export function createHighlandCottageNode(opts: {
  readonly name: string;
  readonly position: V3;
  readonly yaw: number;
  readonly scale: number;
  readonly variant?: number;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const s = opts.scale;
  const w = 7.2 * s;
  const d = 5.4 * s;
  const h = 3.6 * s;
  const baseH = 0.6 * s;
  const slots: MultiMatSlot[] = [];
  const panes: RawMesh[] = [];

  // Dressed fieldstone foundation plinth + corner stone quoins + warm cream lime-plaster walls
  slots.push(slot(bevelBoxMesh(w + 0.34 * s, 0.72 * s, d + 0.34 * s, 0.05 * s), MAT.STONE_MOSS, { pos: [0, 0.32 * s, 0] }));
  slots.push(slot(bevelBoxMesh(w, h, d, 0.04 * s), MAT.LIMEWASH, { pos: [0, baseH + h * 0.5, 0] }));
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (let q = 0; q < 5; q += 1) {
        const qLong = q % 2 === 0;
        slots.push(slot(
          bevelBoxMesh((qLong ? 0.52 : 0.34) * s, 0.52 * s, (qLong ? 0.34 : 0.52) * s, 0.03 * s),
          q % 2 === 0 ? MAT.STONE_KEY : MAT.STONE_LIGHT,
          { pos: [sx * (w * 0.5 - 0.12 * s), baseH + (0.34 + q * 0.68) * s, sz * (d * 0.5 - 0.12 * s)] }
        ));
      }
      slots.push(slot(bevelBoxMesh(0.28 * s, h + 0.08 * s, 0.28 * s, 0.022 * s), MAT.OAK_DARK, { pos: [sx * w * 0.5, baseH + h * 0.5, sz * d * 0.5] }));
    }
  }
  // Storybook half-timber framing: wall-plates, mid-rail, vertical studs, diagonal wind-braces & gable trusses
  slots.push(slot(bevelBoxMesh(w + 0.16 * s, 0.24 * s, d + 0.16 * s, 0.025 * s), MAT.OAK_DARK, { pos: [0, baseH + h - 0.04 * s, 0] }));
  slots.push(slot(bevelBoxMesh(w + 0.1 * s, 0.17 * s, d + 0.1 * s, 0.02 * s), MAT.TIMBER_WARM, { pos: [0, baseH + h * 0.54, 0] }));
  for (const sz of [-1, 1]) {
    for (const fx of [-w * 0.33, -w * 0.02, w * 0.27]) {
      slots.push(slot(bevelBoxMesh(0.14 * s, h * 0.96, 0.09 * s, 0.015 * s), MAT.OAK_DARK, { pos: [fx, baseH + h * 0.5, sz * (d * 0.5 + 0.02 * s)] }));
    }
    for (const [bx, tilt] of [[-w * 0.41, 0.46], [w * 0.41, -0.46]] as const) {
      slots.push(slot(
        bevelBoxMesh(0.12 * s, 1.62 * s, 0.08 * s, 0.014 * s),
        MAT.TIMBER_WARM,
        { pos: [bx, baseH + h * 0.76, sz * (d * 0.5 + 0.025 * s)], rot: [0, 0, tilt] }
      ));
    }
  }
  const gablePoly: V2[] = [[-d * 0.5, 0], [d * 0.5, 0], [0, 2.92 * s]];
  for (const sx of [-1, 1]) {
    slots.push(slot(
      extrudePolygonMesh(gablePoly, 0.26 * s, 0.02 * s, true),
      MAT.LIMEWASH,
      { pos: [sx * (w * 0.5 - 0.13 * s), baseH + h, 0], rot: [0, Math.PI * 0.5, 0] }
    ));
    // King-post & diagonal gable timber struts + glowing amber gable attic window
    slots.push(slot(bevelBoxMesh(0.08 * s, 2.75 * s, 0.15 * s, 0.015 * s), MAT.OAK_DARK, { pos: [sx * (w * 0.5 + 0.03 * s), baseH + h + 1.38 * s, 0] }));
    for (const sz of [-1, 1]) {
      slots.push(slot(
        bevelBoxMesh(0.08 * s, 1.85 * s, 0.13 * s, 0.014 * s),
        MAT.TIMBER_WARM,
        { pos: [sx * (w * 0.5 + 0.03 * s), baseH + h + 0.92 * s, sz * 0.85 * s], rot: [sz * -0.58, 0, 0] }
      ));
    }
    const gwy = baseH + h + 1.18 * s;
    slots.push(slot(bevelBoxMesh(0.06 * s, 0.78 * s, 0.68 * s, 0.01 * s), MAT.HEARTH_EMISSIVE, { pos: [sx * (w * 0.5 + 0.01 * s), gwy, 0] }));
    slots.push(slot(bevelBoxMesh(0.12 * s, 0.88 * s, 0.09 * s, 0.012 * s), MAT.OAK_DARK, { pos: [sx * (w * 0.5 + 0.04 * s), gwy, 0] }));
    slots.push(slot(bevelBoxMesh(0.12 * s, 0.09 * s, 0.78 * s, 0.012 * s), MAT.OAK_DARK, { pos: [sx * (w * 0.5 + 0.04 * s), gwy, 0] }));
    panes.push(transformMesh(bevelBoxMesh(0.04 * s, 0.8 * s, 0.7 * s, 0.005 * s), { pos: [sx * (w * 0.5 + 0.035 * s), gwy, 0] }));
  }

  // Warm terracotta-red scalloped clay tile gable roof (`#c94f33` `material.ceramic`) with imbricated courses & scalloped eaves
  const eaveY = baseH + h - 0.18 * s;
  const ridgeY = baseH + h + 3.04 * s;
  const eaveZ = d * 0.5 + 0.58 * s;
  const roofProf: V2[] = [
    [-eaveZ, eaveY],
    [-d * 0.5 - 0.46 * s, eaveY + 0.34 * s],
    [-d * 0.24, eaveY + 1.88 * s],
    [0, ridgeY],
    [d * 0.24, eaveY + 1.88 * s],
    [d * 0.5 + 0.46 * s, eaveY + 0.34 * s],
    [eaveZ, eaveY],
    [0, baseH + h + 2.38 * s]
  ];
  const xSpan = w * 0.5 + 0.54 * s;
  const roofSections: V3[][] = [-1, -0.35, 0.35, 1].map((u) => {
    const sag = (1 - u * u) * -0.06 * s;
    return roofProf.map(([pz, py]) => [u * xSpan, py + sag, pz]);
  });
  slots.push(slot(loftSectionsMesh(roofSections, true, false), MAT.TERRACOTTA));

  // Imbricated terracotta tile courses & scalloped barrel-tile eave courses on both slopes
  const slopePitch = Math.atan2(ridgeY - eaveY, eaveZ);
  for (const side of [-1, 1]) {
    for (let row = 0; row < 6; row += 1) {
      const t = (row + 0.5) / 6;
      const czRow = side * eaveZ * (1 - t * 0.88);
      const cyRow = eaveY + (ridgeY - eaveY) * (t * 0.88) + 0.07 * s;
      slots.push(slot(
        bevelBoxMesh(xSpan * 1.98, 0.095 * s, 0.56 * s, 0.028 * s),
        row % 2 === 0 ? MAT.TERRACOTTA : MAT.TERRACOTTA_SUN,
        { pos: [0, cyRow, czRow], rot: [side * slopePitch, 0, 0] }
      ));
    }
    const scallopCount = 15;
    for (let k = 0; k < scallopCount; k += 1) {
      const tx = -xSpan * 0.93 + (k / (scallopCount - 1)) * xSpan * 1.86;
      slots.push(slot(
        bevelBoxMesh(0.36 * s, 0.14 * s, 0.62 * s, 0.055 * s),
        k % 2 === 0 ? MAT.TERRACOTTA : MAT.TERRACOTTA_SUN,
        { pos: [tx, eaveY + 0.14 * s, side * (eaveZ - 0.16 * s)], rot: [side * slopePitch, 0, 0] }
      ));
    }
  }
  // Sculpted half-round terracotta ridge crest tiles + timber bargeboards
  for (let r = 0; r < 11; r += 1) {
    const rx = -xSpan * 0.92 + (r / 10) * xSpan * 1.84;
    slots.push(slot(
      bevelBoxMesh(0.76 * s, 0.24 * s, 0.44 * s, 0.08 * s),
      r % 2 === 0 ? MAT.TERRACOTTA : MAT.TERRACOTTA_SUN,
      { pos: [rx, ridgeY + 0.07 * s, 0] }
    ));
  }

  // Stepped masonry chimney stack + lathed terracotta chimney pot at exact local [0.28*w, 0.6*s + h + 3.9*s, -0.1*d]
  const cx = w * 0.28;
  const cz = -d * 0.1;
  const topY = baseH + h + 3.9 * s;
  slots.push(slot(bevelBoxMesh(1.06 * s, 2.55 * s, 1.06 * s, 0.045 * s), MAT.STONE_LIGHT, { pos: [cx, topY - 1.65 * s, cz] }));
  slots.push(slot(bevelBoxMesh(1.24 * s, 0.2 * s, 1.24 * s, 0.035 * s), MAT.STONE_KEY, { pos: [cx, topY - 0.42 * s, cz] }));
  const potProfile: V2[] = [
    [0.24 * s, -0.34 * s],
    [0.21 * s, -0.08 * s],
    [0.26 * s, -0.02 * s],
    [0.24 * s, 0],
    [0.17 * s, 0]
  ];
  slots.push(slot(latheMesh(potProfile, 16), MAT.TERRACOTTA, { pos: [cx, topY, cz] }));

  // Arched stone doorway + recessed planked oak door + brass ring + stone doorstep (+Z front face)
  const doorX = -w * 0.18;
  const frontZ = d * 0.5;
  slots.push(slot(bevelBoxMesh(1.88 * s, 0.24 * s, 1.04 * s, 0.04 * s), MAT.STONE_KEY, { pos: [doorX, 0.12 * s, frontZ + 0.52 * s] }));
  slots.push(slot(bevelBoxMesh(1.28 * s, 2.26 * s, 0.14 * s, 0.02 * s), MAT.TIMBER_WARM, { pos: [doorX, baseH + 1.13 * s, frontZ + 0.02 * s] }));
  for (const hy of [0.68, 1.68]) {
    slots.push(slot(bevelBoxMesh(0.72 * s, 0.08 * s, 0.06 * s, 0.01 * s), MAT.IRON_FORGED, { pos: [doorX - 0.22 * s, baseH + hy * s, frontZ + 0.09 * s] }));
  }
  slots.push(slot(icosphereFacetMesh(0.065 * s, 1, 0.02, 5), MAT.BRASS_POLISHED, { pos: [doorX + 0.38 * s, baseH + 1.1 * s, frontZ + 0.11 * s] }));
  for (const arch of archwayVoussoirSlots({
    radius: 0.64 * s,
    thickness: 0.2 * s,
    depth: 0.24 * s,
    voussoirs: 7,
    stoneMatA: MAT.STONE_LIGHT,
    stoneMatB: MAT.STONE_MOSS,
    keystoneMat: MAT.STONE_KEY
  })) {
    slots.push(slot(arch.mesh, arch.materialIndex, { pos: [doorX, baseH + 1.92 * s, frontZ + 0.06 * s] }));
  }

  // Glowing amber mullioned cottage windows (+Z front & -Z garden face): practical hearth backplate + oak mullions + flowerboxes
  for (const wx of [w * 0.16, w * 0.36]) {
    const wy = baseH + 1.68 * s;
    slots.push(slot(bevelBoxMesh(0.96 * s, 1.08 * s, 0.06 * s, 0.01 * s), MAT.HEARTH_EMISSIVE, { pos: [wx, wy, frontZ - 0.01 * s] }));
    slots.push(slot(bevelBoxMesh(1.16 * s, 0.1 * s, 0.16 * s, 0.015 * s), MAT.OAK_DARK, { pos: [wx, wy, frontZ + 0.05 * s] }));
    slots.push(slot(bevelBoxMesh(0.09 * s, 1.2 * s, 0.16 * s, 0.015 * s), MAT.OAK_DARK, { pos: [wx, wy, frontZ + 0.05 * s] }));
    slots.push(slot(bevelBoxMesh(1.22 * s, 0.13 * s, 0.22 * s, 0.02 * s), MAT.STONE_KEY, { pos: [wx, wy + 0.62 * s, frontZ + 0.06 * s] }));
    slots.push(slot(bevelBoxMesh(1.18 * s, 0.28 * s, 0.34 * s, 0.025 * s), MAT.TIMBER_WARM, { pos: [wx, baseH + 1.02 * s, frontZ + 0.2 * s] }));
    for (let k = 0; k < 3; k += 1) {
      slots.push(slot(
        icosphereFacetMesh(0.14 * s, 1, 0.12, 31 + k * 7),
        k % 2 === 0 ? MAT.SILK_ACCENT : MAT.FOLIAGE_OAK,
        { pos: [wx + (k - 1) * 0.32 * s, baseH + 1.24 * s, frontZ + 0.21 * s] }
      ));
    }
    panes.push(transformMesh(bevelBoxMesh(0.98 * s, 1.1 * s, 0.04 * s, 0.005 * s), { pos: [wx, wy, frontZ + 0.04 * s] }));
  }
  slots.push(slot(bevelBoxMesh(0.96 * s, 1.04 * s, 0.06 * s, 0.01 * s), MAT.HEARTH_EMISSIVE, { pos: [0, baseH + 1.68 * s, -frontZ + 0.01 * s] }));
  // Climbing sunlit gable ivy clusters (`layeredCanopyMesh`)
  slots.push(slot(layeredCanopyMesh({ radius: 0.66 * s, height: 1.52 * s, puffs: 7, seed: 41 }), MAT.FOLIAGE_OAK, { pos: [w * 0.44, baseH + 0.85 * s, frontZ + 0.14 * s] }));

  const body = assembleMultiMaterialNode(`${opts.name}-opaque`, slots, getHighlandMaterials(), {
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
  return group(
    opts.name,
    [body, buildGlassChildNode(`${opts.name}-glass`, panes, opts.receiveShadow)],
    { position: opts.position, rotation: [0, opts.yaw, 0] }
  );
}

// ---------------------------------------------------------------------------
// 3. Creaking Wooden Windmill & Billowed Linen Sails
// ---------------------------------------------------------------------------

export function createWindmillTowerNode(opts: {
  readonly name: string;
  readonly position: V3;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const slots: MultiMatSlot[] = [];
  const panes: RawMesh[] = [];

  // Battered circular ashlar & fieldstone base (0..4.5 m) + stone portal arch
  slots.push(slot(latheMesh([[4.16, 0], [4.08, 0.55], [3.9, 2.3], [3.68, 4.5], [3.4, 4.52]], 22), MAT.STONE_LIGHT));
  slots.push(slot(latheMesh([[4.24, 0], [4.18, 0.38], [4.08, 0.42]], 22), MAT.STONE_MOSS));
  slots.push(slot(bevelBoxMesh(1.86, 2.75, 0.24, 0.03), MAT.OAK_DARK, { pos: [0, 1.38, 3.84] }));
  for (const arch of archwayVoussoirSlots({
    radius: 0.94,
    thickness: 0.28,
    depth: 0.34,
    voussoirs: 9,
    stoneMatA: MAT.STONE_LIGHT,
    stoneMatB: MAT.STONE_MOSS,
    keystoneMat: MAT.STONE_KEY
  })) {
    slots.push(slot(arch.mesh, arch.materialIndex, { pos: [0, 2.72, 3.84] }));
  }

  // Cantilevered timber reefing gallery (y = 4.5..5.78 m), balusters & timber stair flight
  slots.push(slot(latheMesh([[3.55, 4.48], [4.76, 4.5], [4.76, 4.72], [3.5, 4.74]], 22), MAT.TIMBER_WARM));
  slots.push(slot(latheMesh([[4.6, 5.66], [4.76, 5.66], [4.76, 5.8], [4.6, 5.8]], 22), MAT.OAK_DARK));
  for (let i = 0; i < 18; i += 1) {
    const a = (i / 18) * Math.PI * 2;
    const ca = Math.cos(a), sa = Math.sin(a);
    slots.push(slot(latheMesh([[0.055, 0], [0.065, 0.5], [0.05, 0.98]], 6, true), MAT.OAK_DARK, { pos: [ca * 4.66, 4.72, sa * 4.66] }));
    if (i % 3 === 0) {
      const strut = catmullRomSpline3([[ca * 3.68, 3.85, sa * 3.68], [ca * 4.18, 4.24, sa * 4.18], [ca * 4.58, 4.5, sa * 4.58]], 4);
      slots.push(slot(tubeSweepMesh(strut.map(([x, y, z]) => [x, y, z, 0.08] as V4), 5, true), MAT.OAK_DARK));
    }
  }
  for (let i = 0; i < 8; i += 1) {
    const sx = 4.35 + i * 0.42;
    const sy = 4.42 - i * 0.55;
    slots.push(slot(bevelBoxMesh(0.58, 0.12, 1.14, 0.018), MAT.TIMBER_WARM, { pos: [sx, sy, 1.9] }));
    if (i % 2 === 0) {
      slots.push(slot(bevelBoxMesh(0.11, sy + 0.65, 0.11, 0.015), MAT.OAK_DARK, { pos: [sx, (sy + 0.45) * 0.5, 2.42] }));
    }
  }

  // Tapered larch smock-mill body (4.4..13.8 m) + forged iron tension hoops + mullioned casements
  slots.push(slot(latheMesh([[3.62, 4.42], [3.22, 8.2], [2.72, 12.2], [2.46, 13.85]], 16, true), MAT.TIMBER_WARM));
  for (const [hy, hr] of [[6.2, 3.44], [8.8, 3.14], [11.4, 2.83]] as const) {
    slots.push(slot(latheMesh([[hr, hy], [hr + 0.07, hy + 0.03], [hr + 0.07, hy + 0.19], [hr, hy + 0.22]], 20), MAT.IRON_FORGED));
  }
  for (const [wy, ww] of [[7.0, 0.98], [9.4, 0.88], [11.8, 0.78]] as const) {
    const rz = 3.6 - (wy - 4.4) * 0.12 - 0.06;
    slots.push(slot(bevelBoxMesh(ww * 0.92, ww * 1.22, 0.08, 0.01), MAT.HEARTH_EMISSIVE, { pos: [0, wy, rz - 0.04] }));
    slots.push(slot(bevelBoxMesh(ww + 0.28, 0.12, 0.18, 0.018), MAT.OAK_DARK, { pos: [0, wy, rz + 0.05] }));
    slots.push(slot(bevelBoxMesh(0.1, ww * 1.44, 0.18, 0.018), MAT.OAK_DARK, { pos: [0, wy, rz + 0.05] }));
    panes.push(transformMesh(bevelBoxMesh(ww, ww * 1.3, 0.05, 0.006), { pos: [0, wy, rz + 0.02] }));
  }

  // Ogee shingled wooden cap (13.7..17.8 m), windshaft housing snout & brass weathervane
  slots.push(slot(latheMesh([[2.62, 13.72], [3.08, 14.02], [2.56, 15.32], [1.38, 16.62], [0.36, 17.52], [0, 17.85]], 20), MAT.OAK_DARK));
  slots.push(slot(bevelBoxMesh(0.74, 0.74, 1.45, 0.04), MAT.OAK_DARK, { pos: [0, 14.7, 2.38] }));
  slots.push(slot(latheMesh([[0, 17.82], [0.22, 17.95], [0.06, 18.22], [0.14, 18.42], [0, 18.68]], 12), MAT.BRASS_POLISHED));
  slots.push(slot(bevelBoxMesh(0.04, 0.18, 0.95, 0.008), MAT.BRASS_POLISHED, { pos: [0, 18.52, 0.12] }));

  const body = assembleMultiMaterialNode(`${opts.name}-opaque`, slots, getHighlandMaterials(), {
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
  return group(
    opts.name,
    [body, buildGlassChildNode(`${opts.name}-glass`, panes, opts.receiveShadow)],
    { position: opts.position }
  );
}

/** Multi-material windmill sail assembly (`id: "sails"`) with mortised oak stocks, whip lattice & billowed linen sails. */
export function createWindmillSailsNode(opts: {
  readonly name: string;
  readonly id: string;
  readonly position: V3;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const slots: MultiMatSlot[] = [];

  // Iron-hooped oak poll-end canister hub
  slots.push(slot(transformMesh(latheMesh([[0, -0.45], [0.46, -0.42], [0.52, 0], [0.46, 0.42], [0, 0.48]], 14), { rot: [Math.PI * 0.5, 0, 0] }), MAT.OAK_DARK, { pos: [0, 0, 0.06] }));
  slots.push(slot(transformMesh(latheMesh([[0.47, -0.22], [0.55, -0.18], [0.55, 0.18], [0.47, 0.22]], 14), { rot: [Math.PI * 0.5, 0, 0] }), MAT.IRON_FORGED, { pos: [0, 0, 0.08] }));
  slots.push(slot(icosphereFacetMesh(0.22, 1, 0.02, 9), MAT.BRASS_POLISHED, { pos: [0, 0, 0.56] }));

  for (let i = 0; i < 4; i += 1) {
    const ang = (i * Math.PI) / 2;
    const armSlots: MultiMatSlot[] = [];
    // Tapered main oak stock (x = 0.35..11.0) + outer & inner hemlock rails + 6 sailbars
    armSlots.push(slot(bevelBoxMesh(10.65, 0.28, 0.22, 0.025), MAT.OAK_DARK, { pos: [5.68, 0, 0.06] }));
    armSlots.push(slot(bevelBoxMesh(8.3, 0.12, 0.1, 0.015), MAT.TIMBER_WARM, { pos: [6.72, 0.34, 0.05] }));
    armSlots.push(slot(bevelBoxMesh(8.3, 0.12, 0.1, 0.015), MAT.TIMBER_WARM, { pos: [6.72, 2.88, 0.05] }));
    armSlots.push(slot(bevelBoxMesh(8.3, 0.26, 0.05, 0.01), MAT.TIMBER_WARM, { pos: [6.72, -0.2, 0.08], rot: [0.22, 0, 0] }));
    for (let k = 0; k < 6; k += 1) {
      const bx = 2.62 + k * 1.64;
      armSlots.push(slot(bevelBoxMesh(0.09, 2.62, 0.09, 0.012), MAT.OAK_DARK, { pos: [bx, 1.6, 0.05] }));
    }
    // Cambered billowed woven-linen sail sheet (`loftSectionsMesh` with aerodynamic twist & belly)
    const sailStations: V3[][] = [0, 0.33, 0.67, 1].map((u) => {
      const sx = 2.72 + u * 8.02;
      const twist = (1 - u * 0.45) * 0.16;
      const belly = Math.sin(u * Math.PI) * 0.14 + 0.08;
      return [
        [sx, 0.4, 0.04],
        [sx, 1.22, 0.04 + belly],
        [sx, 2.08, 0.04 + belly * 0.92 - twist * 0.4],
        [sx, 2.82, 0.02 - twist],
        [sx, 2.08, -0.01 + belly * 0.92 - twist * 0.4],
        [sx, 1.22, -0.01 + belly]
      ];
    });
    armSlots.push(slot(loftSectionsMesh(sailStations, true, false), MAT.LINEN_CLOTH));

    for (const sItem of armSlots) {
      slots.push(slot(sItem.mesh, sItem.materialIndex, { rot: [0, 0, ang] }));
    }
  }

  return assembleMultiMaterialNode(opts.name, slots, getHighlandMaterials(), {
    id: opts.id,
    position: opts.position,
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
}

// ---------------------------------------------------------------------------
// 4. Arched Stone Packhorse Bridge, Dry-Stone Walls, Rune Cairns & Lanterns
// ---------------------------------------------------------------------------

export function createPackhorseBridgeNode(opts: {
  readonly name: string;
  readonly position: V3;
  readonly yaw: number;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const slots: MultiMatSlot[] = [];

  // Radial masonry arch spanning X in [-2.1, +2.1], extruded across bridge width Z in [-1.15, +1.15]
  for (const v of archwayVoussoirSlots({
    radius: 1.75,
    thickness: 0.36,
    depth: 2.28,
    voussoirs: 13,
    stoneMatA: MAT.STONE_LIGHT,
    stoneMatB: MAT.STONE_MOSS,
    keystoneMat: MAT.STONE_KEY
  })) {
    slots.push(slot(v.mesh, v.materialIndex, { pos: [0, 0.12, 0] }));
  }

  // Flared stone abutments & triangular upstream/downstream cutwaters
  for (const sx of [-2.45, 2.45]) {
    slots.push(slot(bevelBoxMesh(1.28, 1.15, 2.52, 0.05), MAT.STONE_MOSS, { pos: [sx, 0.52, 0] }));
  }
  const deckX = [-3.2, -1.9, -0.9, 0, 0.9, 1.9, 3.2];
  const deckSections: V3[][] = deckX.map((px) => {
    const camber = Math.max(0, 1 - (px / 3.3) ** 2) * 1.18 + 0.92;
    return [
      [px, camber - 0.24, -1.16],
      [px, camber, -1.12],
      [px, camber + 0.04, 0],
      [px, camber, 1.12],
      [px, camber - 0.24, 1.16]
    ];
  });
  slots.push(slot(loftSectionsMesh(deckSections, true, true), MAT.STONE_KEY));

  // Low battered rubble parapets + dressed sandstone coping stones on both flanks
  for (const sz of [-1.04, 1.04]) {
    const wallSections: V3[][] = deckX.map((px) => {
      const camber = Math.max(0, 1 - (px / 3.3) ** 2) * 1.18 + 0.92;
      return [
        [px, camber - 0.06, sz - 0.14],
        [px, camber + 0.48, sz - 0.11],
        [px, camber + 0.52, sz],
        [px, camber + 0.48, sz + 0.11],
        [px, camber - 0.06, sz + 0.14]
      ];
    });
    slots.push(slot(loftSectionsMesh(wallSections, true, true), MAT.STONE_LIGHT));
  }

  return assembleMultiMaterialNode(opts.name, slots, getHighlandMaterials(), {
    position: opts.position,
    rotation: [0, opts.yaw, 0],
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
}

export function createDryStoneWallNode(opts: {
  readonly name: string;
  readonly position: V3;
  readonly length: number;
  readonly yaw?: number;
  readonly seed?: number;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const len = opts.length;
  const seed = opts.seed ?? 101;
  const slots: MultiMatSlot[] = [];
  const xs = [-len * 0.5, -len * 0.18, len * 0.18, len * 0.5];
  const wallSec: V3[][] = xs.map((px, i) => {
    const und = (hash01(seed + i * 13) - 0.5) * 0.06;
    return [
      [px, -0.08, -0.3],
      [px, 0.78 + und, -0.2],
      [px, 0.86 + und, 0],
      [px, 0.78 + und, 0.2],
      [px, -0.08, 0.3]
    ];
  });
  slots.push(slot(loftSectionsMesh(wallSec, true, true), MAT.STONE_MOSS));
  const copes = Math.max(5, Math.round(len / 0.42));
  for (let i = 0; i < copes; i += 1) {
    const px = -len * 0.46 + (i / Math.max(1, copes - 1)) * len * 0.92;
    const r = 0.17 + hash01(seed * 7 + i * 19) * 0.07;
    slots.push(slot(
      icosphereFacetMesh(r, 1, 0.18, seed + i * 29),
      i % 3 === 0 ? MAT.STONE_KEY : MAT.STONE_LIGHT,
      { pos: [px, 0.92, (hash01(seed + i * 5) - 0.5) * 0.05], scale: [0.88, 1.18, 1.05] }
    ));
  }
  return assembleMultiMaterialNode(opts.name, slots, getHighlandMaterials(), {
    position: opts.position,
    rotation: [0, opts.yaw ?? 0, 0],
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
}

export function createRuneStoneCairnNode(opts: {
  readonly name: string;
  readonly position: V3;
  readonly scale?: number;
  readonly yaw?: number;
  readonly seed?: number;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const s = opts.scale ?? 1;
  const seed = opts.seed ?? 53;
  const slots: MultiMatSlot[] = [];

  // Standing Highland monolith sculpted via stratifiedCliffMesh + carved glowing wind-rune inlays
  slots.push(slot(
    stratifiedCliffMesh({ radiusX: 0.62 * s, radiusZ: 0.36 * s, height: 3.15 * s, terraces: 6, seed }),
    MAT.STONE_LIGHT
  ));
  slots.push(slot(
    stratifiedCliffMesh({ radiusX: 0.95 * s, radiusZ: 0.82 * s, height: 0.68 * s, terraces: 3, seed: seed + 11 }),
    MAT.STONE_MOSS,
    { pos: [-0.72 * s, 0, 0.25 * s] }
  ));
  // Stacked pilgrim cairn beside the monolith
  for (let k = 0; k < 4; k += 1) {
    const r = (0.42 - k * 0.075) * s;
    slots.push(slot(
      icosphereFacetMesh(r, 1, 0.16, seed + 30 + k * 9),
      k % 2 === 0 ? MAT.STONE_KEY : MAT.STONE_MOSS,
      { pos: [0.86 * s, (0.2 + k * 0.34) * s, -0.14 * s], scale: [1.18, 0.62, 1.04] }
    ));
  }
  // Swept turquoise wind-rune spiral inlay on the front (+Z) stone face
  const runeCurve = catmullRomSpline3([
    [-0.14 * s, 1.18 * s, 0.33 * s],
    [0.14 * s, 1.52 * s, 0.34 * s],
    [-0.1 * s, 1.92 * s, 0.32 * s],
    [0.08 * s, 2.26 * s, 0.29 * s]
  ], 6);
  slots.push(slot(tubeSweepMesh(runeCurve.map(([x, y, z]) => [x, y, z, 0.026 * s] as V4), 6), MAT.RUNE_EMISSIVE));

  return assembleMultiMaterialNode(opts.name, slots, getHighlandMaterials(), {
    position: opts.position,
    rotation: [0, opts.yaw ?? 0, 0],
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
}

/** Brass-and-glass wayside & jetty lantern (`flameOffset = [0, 2.2, 0]` aligns with `sc.lanterns`). */
export function createWaysideLanternNode(opts: {
  readonly name: string;
  readonly position: V3;
  readonly yaw?: number;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const slots: MultiMatSlot[] = [];

  // Stone collar + chamfered oak post + wrought-iron shepherd's crook arm
  slots.push(slot(latheMesh([[0.24, 0], [0.22, 0.24], [0.15, 0.28]], 10, true), MAT.STONE_MOSS));
  slots.push(slot(bevelBoxMesh(0.16, 2.18, 0.16, 0.022), MAT.OAK_DARK, { pos: [0, 1.12, 0] }));
  const crook = catmullRomSpline3([
    [0, 1.92, -0.02],
    [0, 2.38, -0.08],
    [0, 2.58, 0.02],
    [0, 2.48, 0.12]
  ], 6);
  slots.push(slot(tubeSweepMesh(crook.map(([x, y, z]) => [x, y, z, 0.024] as V4), 7), MAT.IRON_FORGED));

  // Suspended brass lantern cage centered at [0, 2.2, 0] (jetty candle height = deckY + 2.2)
  const lx = 0, ly = 2.2, lz = 0.12;
  slots.push(slot(latheMesh([[0, -0.2], [0.14, -0.17], [0.16, -0.12], [0.04, -0.11]], 6, true), MAT.BRASS_POLISHED, { pos: [lx, ly, lz] }));
  slots.push(slot(latheMesh([[0.04, 0.12], [0.18, 0.14], [0.1, 0.24], [0.03, 0.28], [0, 0.31]], 6, true), MAT.BRASS_POLISHED, { pos: [lx, ly, lz] }));
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2;
    slots.push(slot(
      bevelBoxMesh(0.018, 0.26, 0.018, 0.003),
      MAT.BRASS_POLISHED,
      { pos: [lx + Math.cos(a) * 0.135, ly, lz + Math.sin(a) * 0.135] }
    ));
  }
  slots.push(slot(icosphereFacetMesh(0.055, 1, 0.04, 23), MAT.HEARTH_EMISSIVE, { pos: [lx, ly - 0.01, lz] }));

  const pane = transformMesh(latheMesh([[0.115, -0.12], [0.132, 0.12]], 6, true), { pos: [lx, ly, lz] });
  const body = assembleMultiMaterialNode(`${opts.name}-opaque`, slots, getHighlandMaterials(), {
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
  return group(
    opts.name,
    [body, buildGlassChildNode(`${opts.name}-glass`, [pane], opts.receiveShadow)],
    { position: opts.position, rotation: [0, opts.yaw ?? 0, 0] }
  );
}

// ---------------------------------------------------------------------------
// 5. Ancient Wind-Bent Oaks, Scots Pines, Highland Cypresses & Shrubs
// ---------------------------------------------------------------------------

export function createGrandAncientOakNode(opts: {
  readonly name: string;
  readonly position: V3;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const slots: MultiMatSlot[] = [];

  // Buttressed ancient trunk + 5 swept surface roots + 6 downwind-leaning gnarled boughs
  slots.push(slot(latheMesh([[2.55, 0], [1.92, 0.72], [1.46, 2.25], [1.18, 4.55], [0.92, 5.9]], 16), MAT.BARK_GNARLED));
  for (let i = 0; i < 5; i += 1) {
    const a = i * 1.256 + 0.22;
    const ca = Math.cos(a), sa = Math.sin(a);
    const rootPts = catmullRomSpline3([[ca * 1.35, 1.1, sa * 1.35], [ca * 2.45, 0.36, sa * 2.45], [ca * 3.45, -0.05, sa * 3.45]], 5);
    slots.push(slot(tubeSweepMesh(rootPts.map(([x, y, z], k) => [x, y, z, 0.44 - k * 0.024] as V4), 7), MAT.BARK_GNARLED));
  }
  const boughCrownCenters: V3[] = [[0.4, 9.6, -0.2]];
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2 + 0.35;
    const windLeanX = 0.85;
    const tx = Math.cos(a) * 4.5 + windLeanX;
    const tz = Math.sin(a) * 4.1 - 0.35;
    const ty = 7.5 + (i % 2) * 0.85;
    const boughPts = catmullRomSpline3([[Math.cos(a) * 0.65, 4.7, Math.sin(a) * 0.65], [tx * 0.56, 6.45, tz * 0.56], [tx, ty, tz]], 6);
    slots.push(slot(tubeSweepMesh(boughPts.map(([x, y, z], k) => [x, y, z, 0.52 - k * 0.022] as V4), 7), MAT.BARK_GNARLED));
    boughCrownCenters.push([tx * 1.06, ty + 0.45, tz * 1.06]);
  }
  for (let i = 0; i < boughCrownCenters.length; i += 1) {
    const c = boughCrownCenters[i]!;
    const isApex = i === 0;
    slots.push(slot(
      layeredCanopyMesh({ radius: isApex ? 4.4 : 3.35, height: isApex ? 4.3 : 3.2, puffs: isApex ? 11 : 8, seed: 71 + i * 19 }),
      MAT.FOLIAGE_OAK,
      { pos: [c[0], c[1] - (isApex ? 1.2 : 0.9), c[2]] }
    ));
  }

  return assembleMultiMaterialNode(opts.name, slots, getHighlandMaterials(), {
    position: opts.position,
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
}

interface FloraSpecs {
  readonly pineTrunk: AuraCustomGeometrySpec;
  readonly pineBoughs: AuraCustomGeometrySpec;
  readonly cypressTrunk: AuraCustomGeometrySpec;
  readonly cypressBoughs: AuraCustomGeometrySpec;
  readonly oakTrunk: AuraCustomGeometrySpec;
  readonly oakCanopy: AuraCustomGeometrySpec;
  readonly shrub: AuraCustomGeometrySpec;
  readonly fenceBay: AuraCustomGeometrySpec;
  readonly dryStoneBay: AuraCustomGeometrySpec;
  readonly stoneCairn: AuraCustomGeometrySpec;
  readonly stoneRune: AuraCustomGeometrySpec;
  readonly lanternPost: AuraCustomGeometrySpec;
  readonly lanternBrass: AuraCustomGeometrySpec;
  readonly lanternEmber: AuraCustomGeometrySpec;
  readonly lanternPane: AuraCustomGeometrySpec;
}

let cachedFloraSpecs: FloraSpecs | null = null;

function concatFloraRawMeshes(parts: readonly RawMesh[]): RawMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vertexOffset = 0;
  for (const part of parts) {
    const vCount = (part.positions.length / 3) | 0;
    if (vCount === 0 || part.indices.length === 0) continue;
    for (let i = 0; i < part.positions.length; i += 1) positions.push(part.positions[i]!);
    for (let i = 0; i < vCount * 3; i += 1) normals.push(part.normals[i] ?? (i % 3 === 1 ? 1 : 0));
    for (let i = 0; i < vCount * 2; i += 1) uvs.push(part.uvs[i] ?? 0);
    for (let i = 0; i < part.indices.length; i += 1) indices.push(part.indices[i]! + vertexOffset);
    vertexOffset += vCount;
  }
  return { positions, normals, uvs, indices };
}

function getFloraSpecs(): FloraSpecs {
  if (cachedFloraSpecs) return cachedFloraSpecs;

  // Normalized to 6.0 m total tree height (`models.ts` scales each placement by `(p.h ?? 6) / 6`)
  // Wind-bent Highland Scots Pine: S-curved trunk leaning downwind + gnarled lateral boughs + asymmetric wind-swept needle pads
  const pineSpine = catmullRomSpline3([[0, 0, 0], [0.08, 1.32, -0.03], [0.26, 2.92, -0.08], [0.42, 4.72, -0.14]], 6);
  const pineLimbA = catmullRomSpline3([[0.18, 2.35, -0.06], [0.58, 2.82, -0.18], [0.96, 3.05, -0.24]], 4);
  const pineLimbB = catmullRomSpline3([[0.28, 3.25, -0.09], [-0.28, 3.68, 0.12], [-0.58, 3.88, 0.22]], 4);
  const pineTrunk = memoizeGeometry("ww:flora:pineTrunk:v2", () =>
    mergeRawMeshes([
      bakeMeshCavityAO(
        concatFloraRawMeshes([
          tubeSweepMesh(pineSpine.map(([x, y, z], i) => [x, y, z, 0.255 - i * 0.0095] as V4), 8),
          tubeSweepMesh(pineLimbA.map(([x, y, z], i) => [x, y, z, 0.11 - i * 0.008] as V4), 6),
          tubeSweepMesh(pineLimbB.map(([x, y, z], i) => [x, y, z, 0.095 - i * 0.007] as V4), 6)
        ]),
        0.18
      )
    ])
  );
  const pineBoughs = memoizeGeometry("ww:flora:pineBoughs:v2", () =>
    mergeRawMeshes([
      bakeMeshCavityAO(
        concatFloraRawMeshes([
          transformMesh(coniferBoughTierMesh({ baseRadius: 1.62, height: 4.65, tiers: 6, seed: 37 }), { pos: [0.26, 1.35, -0.08], rot: [0.02, 0, -0.085] }),
          transformMesh(coniferBoughTierMesh({ baseRadius: 0.88, height: 1.45, tiers: 3, seed: 73 }), { pos: [0.88, 2.68, -0.22], rot: [0.03, 0.25, -0.11] }),
          transformMesh(coniferBoughTierMesh({ baseRadius: 0.76, height: 1.32, tiers: 3, seed: 91 }), { pos: [-0.48, 3.42, 0.18], rot: [-0.02, -0.2, 0.06] })
        ]),
        0.2
      )
    ])
  );

  // Slender wind-bent Highland cypress (`6.0 m` spire)
  const cypSpine = catmullRomSpline3([[0, 0, 0], [0.05, 1.6, -0.01], [0.16, 3.6, -0.05], [0.26, 5.15, -0.08]], 6);
  const cypressTrunk = memoizeGeometry("ww:flora:cypressTrunk:v2", () =>
    mergeRawMeshes([tubeSweepMesh(cypSpine.map(([x, y, z], i) => [x, y, z, 0.18 - i * 0.007] as V4), 6)])
  );
  const cypressBoughs = memoizeGeometry("ww:flora:cypressBoughs:v2", () =>
    mergeRawMeshes([
      bakeMeshCavityAO(
        transformMesh(coniferBoughTierMesh({ baseRadius: 0.94, height: 5.25, tiers: 8, seed: 83 }), { pos: [0.14, 0.75, -0.04], rot: [0, 0, -0.055] }),
        0.18
      )
    ])
  );

  // Wind-bent sunlit meadow oak/birch (`6.0 m` total height: forked swept trunk + smooth subdivided multi-lobed canopy)
  const oakMain = catmullRomSpline3([[0, 0, 0], [0.08, 1.15, -0.02], [0.26, 2.45, -0.06], [0.62, 3.45, -0.12]], 5);
  const oakFork = catmullRomSpline3([[0.16, 1.85, -0.04], [-0.38, 2.75, 0.16], [-0.66, 3.4, 0.24]], 4);
  const oakTrunk = memoizeGeometry("ww:flora:oakTrunk:v2", () =>
    mergeRawMeshes([
      bakeMeshCavityAO(
        concatFloraRawMeshes([
          tubeSweepMesh(oakMain.map(([x, y, z], i) => [x, y, z, 0.28 - i * 0.012] as V4), 7),
          tubeSweepMesh(oakFork.map(([x, y, z], i) => [x, y, z, 0.17 - i * 0.01] as V4), 6)
        ]),
        0.18
      )
    ])
  );
  const oakCanopy = memoizeGeometry("ww:flora:oakCanopy:v2", () =>
    mergeRawMeshes([
      bakeMeshCavityAO(
        concatFloraRawMeshes([
          transformMesh(subdivideSmoothMesh(layeredCanopyMesh({ radius: 2.08, height: 3.18, puffs: 7, seed: 61 }), 1, 0.48), { pos: [0.24, 2.82, -0.04] }),
          transformMesh(subdivideSmoothMesh(layeredCanopyMesh({ radius: 1.32, height: 2.05, puffs: 5, seed: 89 }), 1, 0.48), { pos: [-0.58, 2.95, 0.18] })
        ]),
        0.18
      )
    ])
  );

  // Normalized `1.2 m` sunlit meadow shrub mound (`subdivideSmoothMesh` + `layeredCanopyMesh`)
  const shrub = memoizeGeometry("ww:flora:shrub:v2", () =>
    mergeRawMeshes([
      bakeMeshCavityAO(
        subdivideSmoothMesh(layeredCanopyMesh({ radius: 0.82, height: 1.22, puffs: 6, seed: 109 }), 1, 0.48),
        0.18
      )
    ])
  );

  // Normalized `3.8 m` village split-rail & picket pasture fence bay (`mergeRawMeshes` for single instanced draw call)
  const fenceParts: RawMesh[] = [
    transformMesh(bevelBoxMesh(3.86, 0.11, 0.08, 0.016), { pos: [0, 0.76, 0] }),
    transformMesh(bevelBoxMesh(3.86, 0.11, 0.08, 0.016), { pos: [0, 0.42, 0] }),
    transformMesh(bevelBoxMesh(0.16, 1.12, 0.16, 0.022), { pos: [-1.9, 0.54, 0] }),
    transformMesh(bevelBoxMesh(0.16, 1.12, 0.16, 0.022), { pos: [1.9, 0.54, 0] })
  ];
  for (let i = 0; i <= 9; i += 1) {
    const px = -1.72 + (i / 9) * 3.44;
    fenceParts.push(transformMesh(bevelBoxMesh(0.11, 0.96 + (i % 2) * 0.05, 0.045, 0.01), { pos: [px, 0.5, 0.045] }));
  }
  const fenceBay = mergeRawMeshes(fenceParts);

  // Normalized `6.0 m` dry-stone wall bay (`mergeRawMeshes` for single instanced draw call)
  const wallSec: V3[][] = [-3.0, -1.0, 1.0, 3.0].map((px, i) => {
    const und = (hash01(201 + i * 13) - 0.5) * 0.05;
    return [
      [px, -0.08, -0.3],
      [px, 0.78 + und, -0.2],
      [px, 0.86 + und, 0],
      [px, 0.78 + und, 0.2],
      [px, -0.08, 0.3]
    ];
  });
  const wallParts: RawMesh[] = [loftSectionsMesh(wallSec, true, true)];
  for (let i = 0; i < 12; i += 1) {
    const px = -2.75 + (i / 11) * 5.5;
    wallParts.push(transformMesh(icosphereFacetMesh(0.19, 1, 0.16, 230 + i * 17), { pos: [px, 0.92, 0], scale: [0.92, 1.16, 1.04] }));
  }
  const dryStoneBay = mergeRawMeshes(wallParts);

  // Standing Highland monolith + pilgrim cairn (`mergeRawMeshes` for instanced village stone batching)
  const cairnParts: RawMesh[] = [
    stratifiedCliffMesh({ radiusX: 0.62, radiusZ: 0.36, height: 3.15, terraces: 6, seed: 53 }),
    transformMesh(stratifiedCliffMesh({ radiusX: 0.95, radiusZ: 0.82, height: 0.68, terraces: 3, seed: 64 }), { pos: [-0.72, 0, 0.25] })
  ];
  for (let k = 0; k < 4; k += 1) {
    cairnParts.push(transformMesh(icosphereFacetMesh(0.42 - k * 0.075, 1, 0.16, 83 + k * 9), { pos: [0.86, 0.2 + k * 0.34, -0.14], scale: [1.18, 0.62, 1.04] }));
  }
  const stoneCairn = mergeRawMeshes(cairnParts);
  const runeCurve = catmullRomSpline3([[-0.14, 1.18, 0.33], [0.14, 1.52, 0.34], [-0.1, 1.92, 0.32], [0.08, 2.26, 0.29]], 6);
  const stoneRune = mergeRawMeshes([tubeSweepMesh(runeCurve.map(([x, y, z]) => [x, y, z, 0.026] as V4), 6)]);

  // Batched wayside & jetty lantern geometry specs
  const crook = catmullRomSpline3([[0, 1.92, -0.02], [0, 2.38, -0.08], [0, 2.58, 0.02], [0, 2.48, 0.12]], 6);
  const lanternPost = mergeRawMeshes([
    latheMesh([[0.24, 0], [0.22, 0.24], [0.15, 0.28]], 10, true),
    transformMesh(bevelBoxMesh(0.16, 2.18, 0.16, 0.022), { pos: [0, 1.12, 0] }),
    tubeSweepMesh(crook.map(([x, y, z]) => [x, y, z, 0.024] as V4), 7)
  ]);
  const brassParts: RawMesh[] = [
    transformMesh(latheMesh([[0, -0.2], [0.14, -0.17], [0.16, -0.12], [0.04, -0.11]], 6, true), { pos: [0, 2.2, 0.12] }),
    transformMesh(latheMesh([[0.04, 0.12], [0.18, 0.14], [0.1, 0.24], [0.03, 0.28], [0, 0.31]], 6, true), { pos: [0, 2.2, 0.12] })
  ];
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2;
    brassParts.push(transformMesh(bevelBoxMesh(0.018, 0.26, 0.018, 0.003), { pos: [Math.cos(a) * 0.135, 2.2, 0.12 + Math.sin(a) * 0.135] }));
  }
  const lanternBrass = mergeRawMeshes(brassParts);
  const lanternEmber = mergeRawMeshes([transformMesh(icosphereFacetMesh(0.055, 1, 0.04, 23), { pos: [0, 2.19, 0.12] })]);
  const lanternPane = mergeRawMeshes([transformMesh(latheMesh([[0.115, -0.12], [0.132, 0.12]], 6, true), { pos: [0, 2.2, 0.12] })]);

  const built: FloraSpecs = {
    pineTrunk, pineBoughs, cypressTrunk, cypressBoughs, oakTrunk, oakCanopy, shrub,
    fenceBay, dryStoneBay, stoneCairn, stoneRune, lanternPost, lanternBrass, lanternEmber, lanternPane
  };
  cachedFloraSpecs = built;
  return built;
}

/**
 * Leaf tint (linear) of the autumn trees beside the path. Their crowns fill a third of the view when the camera walks past,
 * and at full gold they flash against the dark mill and the water behind them (WCAG 2.3.1). A deeper amber stays autumn; the
 * golden stands across the lake keep their colour.
 */
export const NEAR_AUTUMN_TINT = [0.74, 0.66, 0.7] as const;

/** The same leaves with every vertex colour multiplied by `tint`; the cached template is not changed. */
export function tintedLeaves(leaves: AuraCustomGeometrySpec, tint: readonly [number, number, number]): AuraCustomGeometrySpec {
  const source = leaves.colors;
  if (!source) return leaves;
  const stride = Math.round(source.length / (leaves.positions.length / 3));
  return { ...leaves, colors: Float32Array.from(source as ArrayLike<number>, (v, i) => (i % stride < 3 ? v * tint[i % stride]! : v)) };
}

export function addProceduralFloraBatches(
  builder: SceneBuilder,
  sc: Scenery,
  castShadow: boolean,
  receiveShadow: boolean,
  collectBotanicalIds?: string[]
): void {
  const toXf = (x: number, y: number, z: number, yaw: number, scVal: number): AuraTransformSpec => ({
    position: [x, y, z],
    rotation: [0, yaw, 0],
    scale: [scVal, scVal, scVal]
  });

  const mountBotanical = (
    idPrefix: string,
    tpl: ReturnType<typeof cachedBotanicalTree>,
    xfs: AuraTransformSpec[],
    cast: boolean
  ): void => {
    if (xfs.length === 0) return;
    const trunkId = `${idPrefix}-trunk`;
    const leavesId = `${idPrefix}-leaves`;
    collectBotanicalIds?.push(trunkId, leavesId);
    builder.add(
      instances.custom(tpl.trunk, {
        name: trunkId,
        material: clearingTree(tpl.barkMaterial),
        transforms: xfs,
        castShadow: cast,
        receiveShadow
      }).runtime({ id: trunkId })
    );
    builder.add(
      instances.custom(tpl.leaves, {
        name: leavesId,
        material: clearingTree(tpl.leavesMaterial),
        transforms: xfs,
        castShadow: cast,
        receiveShadow
      }).runtime({ id: leavesId })
    );
  };

  const scotsPines = sc.placements.pines.filter((p) => (p.variant ?? 0) === 0);
  const cypresses = sc.placements.pines.filter((p) => (p.variant ?? 0) !== 0);

  if (scotsPines.length > 0) {
    const xfs = scotsPines.map((p) => toXf(p.x, p.y - 0.15, p.z, p.yaw, (p.h ?? 6) / 1.9));
    builder.add(
      instances.model(MESHY_ASSETS.bkPineTree, {
        name: "pines",
        scaleMode: "world",
        role: "setDressing",
        transforms: xfs,
        castShadow,
        receiveShadow
      })
    );
  }
  if (cypresses.length > 0) {
    const pineTpl = cachedBotanicalTree("pine", "summer", 457, { castShadow });
    const xfs = cypresses.map((p) => toXf(p.x, p.y - 0.08, p.z, p.yaw, (p.h ?? 6) / pineTpl.height));
    mountBotanical("flora-botanical-pines", pineTpl, xfs, castShadow);
  }
  if (sc.placements.oaks.length > 0) {
    const oaksEmerald = sc.placements.oaks.filter((p) => (p.variant ?? 0) === 0);
    const birches = sc.placements.oaks.filter((p) => p.variant === 1);
    const autumnMaples = sc.placements.oaks.filter((p) => p.variant === 2);

    if (oaksEmerald.length > 0) {
      const oakTpl = cachedBotanicalTree("oak", "summer", 401, { castShadow });
      const xfs = oaksEmerald.map((p) => toXf(p.x, p.y - 0.08, p.z, p.yaw, (p.h ?? 6) / oakTpl.height));
      mountBotanical("flora-botanical-oaks", oakTpl, xfs, castShadow);
    }
    if (birches.length > 0) {
      const birchTpl = cachedBotanicalTree("aspen", "spring", 419, { castShadow });
      const xfs = birches.map((p) => toXf(p.x, p.y - 0.08, p.z, p.yaw, (p.h ?? 6) / birchTpl.height));
      mountBotanical("flora-botanical-birches", birchTpl, xfs, castShadow);
    }
    if (autumnMaples.length > 0) {
      const autumnTpl = cachedBotanicalTree("aspen", "autumn", 433, { castShadow });
      const xfs = autumnMaples.map((p) => toXf(p.x, p.y - 0.08, p.z, p.yaw, (p.h ?? 6) / autumnTpl.height));
      mountBotanical("flora-botanical-maples", { ...autumnTpl, leaves: tintedLeaves(autumnTpl.leaves, NEAR_AUTUMN_TINT) }, xfs, castShadow);
    }
  }
  if (sc.placements.shrubs.length > 0) {
    const bushTpl = cachedBotanicalTree("bush", "summer", 307, { castShadow: false });
    const xfs = sc.placements.shrubs.map((p) => toXf(p.x, p.y - 0.04, p.z, p.yaw, (1.12 / bushTpl.height) * p.s));
    mountBotanical("flora-botanical-shrubs", bushTpl, xfs, false);
  }
}

// ---------------------------------------------------------------------------
// 6. Interactive Relics (Letters, Swallowtail Kite, Wisp) & Clinker Boat
// ---------------------------------------------------------------------------

export function createSealedLetterNode(opts: {
  readonly name: string;
  readonly id: string;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const slots: MultiMatSlot[] = [];
  slots.push(slot(bevelBoxMesh(0.76, 0.5, 0.048, 0.012), MAT.LINEN_CLOTH));
  const flapPoly: V2[] = [[-0.37, 0.24], [0.37, 0.24], [0, -0.04]];
  slots.push(slot(extrudePolygonMesh(flapPoly, 0.018, 0.004, true), MAT.LINEN_CLOTH, { pos: [0, 0, 0.026] }));
  slots.push(slot(bevelBoxMesh(0.78, 0.045, 0.056, 0.006), MAT.SILK_ACCENT));
  slots.push(slot(transformMesh(latheMesh([[0, -0.012], [0.092, -0.012], [0.098, 0.008], [0.072, 0.02], [0, 0.016]], 14), { rot: [Math.PI * 0.5, 0, 0] }), MAT.LACQUER_TRIM, { pos: [0, -0.02, 0.036] }));
  slots.push(slot(icosphereFacetMesh(0.032, 1, 0.02, 17), MAT.BRASS_POLISHED, { pos: [0, -0.02, 0.052], scale: [1, 1, 0.35] }));

  return assembleMultiMaterialNode(opts.name, slots, getHighlandMaterials(), {
    id: opts.id,
    castShadow: false,
    receiveShadow: opts.receiveShadow
  });
}

export function createSwallowtailKiteNode(opts: {
  readonly name: string;
  readonly id: string;
  readonly castShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const slots: MultiMatSlot[] = [];
  // Bowed bamboo cross-spar & spine + brass bridle ring at [0, -0.1, 0.04]
  const spar = catmullRomSpline3([[-0.66, 0.22, -0.08], [0, 0.26, 0.04], [0.66, 0.22, -0.08]], 6);
  const spine = catmullRomSpline3([[0, -0.58, -0.02], [0, 0.05, 0.03], [0, 0.62, 0]], 5);
  slots.push(slot(tubeSweepMesh(spar.map(([x, y, z]) => [x, y, z, 0.016] as V4), 6), MAT.TIMBER_WARM));
  slots.push(slot(tubeSweepMesh(spine.map(([x, y, z]) => [x, y, z, 0.018] as V4), 6), MAT.TIMBER_WARM));

  const mainSail: V2[] = [[0, 0.62], [-0.66, 0.22], [-0.34, -0.48], [0, -0.24], [0.34, -0.48], [0.66, 0.22]];
  slots.push(slot(extrudePolygonMesh(mainSail, 0.014, 0.003, false), MAT.LINEN_CLOTH, { pos: [0, 0, 0.01] }));
  const chevron: V2[] = [[0, 0.56], [-0.52, 0.2], [-0.22, 0.06], [0, 0.24], [0.22, 0.06], [0.52, 0.2]];
  slots.push(slot(extrudePolygonMesh(chevron, 0.018, 0.003, false), MAT.SILK_ACCENT, { pos: [0, 0, 0.015] }));

  for (const sx of [-1, 1]) {
    const tail = catmullRomSpline3([[sx * 0.3, -0.46, 0], [sx * 0.42, -0.78, -0.12], [sx * 0.28, -1.08, -0.24]], 6);
    slots.push(slot(tubeSweepMesh(tail.map(([x, y, z], i) => [x, y, z, 0.024 - i * 0.001] as V4), 5), MAT.SILK_ACCENT));
  }
  slots.push(slot(icosphereFacetMesh(0.035, 1, 0.02, 3), MAT.BRASS_POLISHED, { pos: [0, -0.1, 0.045] }));

  const spec = buildGroupedGeometrySpec(slots);
  return geometry.multiMaterial(spec, getHighlandMaterials(), {
    name: opts.name,
    rotationOrder: "ZYX",
    castShadow: opts.castShadow,
    receiveShadow: false
  }).runtime({ id: opts.id });
}

export function createFiligreeWispNode(opts: { readonly name: string; readonly id: string }): AuraNodeBuilder<AuraGroupNode> {
  const slots = memoSlots("ww:spirit:wisp:v3", () => {
    const out: MultiMatSlot[] = [];
    // Swirling Studio-Ghibli wind-spirit body with curled spirit tail & leaf-ear crests
    const spiritSpine = [
      [0, -0.34, -0.14, 0.018],
      [0, -0.24, -0.08, 0.068],
      [0, -0.1, -0.02, 0.148],
      [0, 0.04, 0.01, 0.195],
      [0, 0.17, 0.0, 0.145],
      [0, 0.25, -0.02, 0.048]
    ] as const;
    const spiritRings: V3[][] = spiritSpine.map(([cx, cy, cz, r]) =>
      Array.from({ length: 14 }, (_, k) => {
        const a = (k / 14) * Math.PI * 2;
        const swirl = 1 + 0.08 * Math.sin(a * 3 + cy * 8);
        return [cx + Math.cos(a) * r * swirl, cy, cz + Math.sin(a) * r * 0.94 * swirl] as V3;
      })
    );
    const spiritBody = bakeMeshCavityAO(
      paintMeshColors(
        subdivideSmoothMesh(loftSectionsMesh(spiritRings, true, false), 1, 0.54),
        (pos): V3 => {
          const lift = Math.max(0, Math.min(1, (pos[1] + 0.34) / 0.6));
          return [0.88 + lift * 0.12, 0.95 + lift * 0.05, 0.94 + lift * 0.06];
        }
      ),
      0.22
    );
    out.push(slot(spiritBody, MAT.RUNE_EMISSIVE));

    // Twin leaf-like spirit ear crests
    for (const sx of [-1, 1] as const) {
      const earPts = catmullRomSpline3(
        [
          [sx * 0.08, 0.18, 0.0],
          [sx * 0.19, 0.29, -0.02],
          [sx * 0.25, 0.38, -0.07]
        ],
        5
      );
      out.push(
        slot(
          subdivideSmoothMesh(
            tubeSweepMesh(earPts.map(([x, y, z], i) => [x, y, z, 0.046 - i * 0.006] as V4), 8, false),
            1,
            0.46
          ),
          MAT.LIMEWASH
        )
      );
      // Big expressive dark spirit eyes + bright pure-white catchlights
      out.push(
        slot(icosphereSmoothMesh(0.036, 1), MAT.EYE_INK, {
          pos: [sx * 0.068, 0.055, 0.176],
          scale: [0.88, 1.18, 0.55]
        })
      );
      out.push(
        slot(icosphereSmoothMesh(0.013, 1), MAT.LIMEWASH, {
          pos: [sx * 0.058, 0.074, 0.196],
          scale: [1, 1, 0.5]
        })
      );
    }

    // Gleaming orbiting brass wind-bell halo & tiny sanctuary chime
    for (const rot of [[0.38, 0, 0.48], [-0.46, 0.58, -0.28]] as const) {
      const ringPts: V3[] = Array.from({ length: 14 }, (_, i) => {
        const a = (i / 14) * Math.PI * 2;
        return [Math.cos(a) * 0.31, Math.sin(a) * 0.31, 0];
      });
      const curve = catmullRomSpline3(ringPts, 3, true);
      out.push(slot(tubeSweepMesh(curve.map(([x, y, z]) => [x, y, z, 0.014] as V4), 6), MAT.BRASS_POLISHED, { rot }));
    }
    const bellCurve = bezierCurve2([0.042, -0.095], [0.05, -0.082], [0.026, -0.036], [0, -0.012], 8);
    out.push(slot(latheMesh(bellCurve, 14), MAT.BRASS_POLISHED, { pos: [0, 0.34, 0.02] }));
    out.push(slot(icosphereSmoothMesh(0.014, 1), MAT.BRONZE_BELL, { pos: [0, 0.25, 0.02] }));
    return out;
  });
  return assembleMultiMaterialNode(opts.name, slots, getHighlandMaterials(), {
    id: opts.id,
    castShadow: false,
    receiveShadow: false
  });
}

/** 5.4 m clinker-built wooden sailing skiff (`id: "boat"`, waterline y=0, bow +Z, cockpit at [0, 0.55, -0.3] clear). */
export function createClinkerRowboatNode(opts: {
  readonly name: string;
  readonly id: string;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const slots: MultiMatSlot[] = [];
  const stations: readonly [number, number, number, number][] = [
    [-2.55, 0.42, 0.72, 0.14],
    [-1.8, 0.78, 0.64, -0.08],
    [-0.6, 0.98, 0.6, -0.18],
    [0.5, 0.96, 0.62, -0.18],
    [1.55, 0.72, 0.68, -0.1],
    [2.35, 0.28, 0.78, 0.04],
    [2.72, 0.05, 0.88, 0.24]
  ];
  const hullSections: V3[][] = stations.map(([z, halfB, sheerY, keelY]) => [
    [0, keelY, z],
    [halfB * 0.65, keelY + 0.16, z],
    [halfB, sheerY, z],
    [halfB * 0.86, sheerY + 0.05, z],
    [halfB * 0.55, keelY + 0.24, z],
    [0, keelY + 0.18, z],
    [-halfB * 0.55, keelY + 0.24, z],
    [-halfB * 0.86, sheerY + 0.05, z],
    [-halfB, sheerY, z],
    [-halfB * 0.65, keelY + 0.16, z]
  ]);
  slots.push(slot(loftSectionsMesh(hullSections, true, false), MAT.HULL_TIMBER));

  // Keel spine, lacquered sheer gunwales, floorboards & thwarts (keeping z = -0.3 clear for the Bellkeeper!)
  slots.push(slot(bevelBoxMesh(0.11, 0.16, 4.95, 0.02), MAT.OAK_DARK, { pos: [0, -0.14, 0.05] }));
  slots.push(slot(bevelBoxMesh(1.18, 0.07, 4.1, 0.012), MAT.TIMBER_WARM, { pos: [0, 0.48, -0.1] }));
  for (const tz of [-1.45, 1.05]) {
    slots.push(slot(bevelBoxMesh(1.42, 0.08, 0.34, 0.015), MAT.TIMBER_WARM, { pos: [0, 0.56, tz] }));
  }
  for (const sx of [-1, 1]) {
    const gunwale = catmullRomSpline3([[-0.42 * sx, 0.74, -2.5], [-0.96 * sx, 0.64, -0.4], [-0.72 * sx, 0.7, 1.55], [-0.06 * sx, 0.88, 2.7]], 5);
    slots.push(slot(tubeSweepMesh(gunwale.map(([x, y, z]) => [x, y, z, 0.042] as V4), 6), MAT.LACQUER_TRIM));
    slots.push(slot(bevelBoxMesh(0.06, 0.06, 2.35, 0.01), MAT.LACQUER_TRIM, { pos: [sx * 0.78, 0.63, -0.25], rot: [0, sx * 0.05, 0] }));
    slots.push(slot(icosphereFacetMesh(0.038, 1, 0.01, 11), MAT.BRASS_POLISHED, { pos: [sx * 0.92, 0.68, 0.15] }));
  }

  // Forward-stepped larch mast at z = +1.05, diagonal lugsail yard, billowed linen sail & stern rudder
  slots.push(slot(latheMesh([[0.095, 0.48], [0.085, 2.4], [0.062, 4.35], [0, 4.45]], 10), MAT.OAK_DARK, { pos: [0, 0, 1.05] }));
  const yard = catmullRomSpline3([[0, 3.15, 1.38], [0, 3.78, 0.45], [0, 4.32, -0.58]], 4);
  slots.push(slot(tubeSweepMesh(yard.map(([x, y, z]) => [x, y, z, 0.038] as V4), 6), MAT.OAK_DARK));
  const lugStations: V3[][] = [0, 0.5, 1].map((u) => {
    const y = 1.15 + u * 2.95;
    const zLead = 1.02 + (1 - u) * 0.18;
    const zLeech = -1.18 + u * 0.55;
    const belly = Math.sin(u * Math.PI) * 0.24 + 0.08;
    return [
      [0.02, y, zLead],
      [belly, y, (zLead + zLeech) * 0.5],
      [0.02, y, zLeech],
      [belly - 0.03, y, (zLead + zLeech) * 0.5]
    ];
  });
  slots.push(slot(loftSectionsMesh(lugStations, true, false), MAT.LINEN_CLOTH));
  slots.push(slot(bevelBoxMesh(0.08, 0.62, 0.46, 0.015), MAT.OAK_DARK, { pos: [0, 0.48, -2.72] }));

  return assembleMultiMaterialNode(opts.name, slots, getHighlandMaterials(), {
    id: opts.id,
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
}

// ---------------------------------------------------------------------------
// 5. Sculpted Multi-Material Bellkeeper Wanderer & Articulated Stride Rig
// ---------------------------------------------------------------------------

/** Canonical joint offsets and limb lengths (model/world metres) for the 2.90 m Bellkeeper Wanderer. */
export const BELLKEEPER_RIG_SPEC = {
  totalHeight: 2.9,
  hipsRestY: 1.37,
  torsoOffsetY: 0.05,
  headOffset: [0, 0.59, 0.01] as const,
  cloakTailOffset: [0, 0.56, -0.12] as const,
  leftShoulderOffset: [0.3, 0.54, 0] as const,
  rightShoulderOffset: [-0.3, 0.54, 0] as const,
  staffChimeOffset: [-0.04, 0.48, 0.48] as const,
  staffRibbonOffset: [-0.04, 0.53, 0.4] as const,
  rightHandGripOffset: [-0.04, -0.44, 0.24] as const,
  hipHalfWidth: 0.15,
  thighLen: 0.65,
  shinLen: 0.6,
  soleOffset: 0.12,
  toeFromAnkle: [0, -0.1, 0.17] as const
} as const;

export const BELLKEEPER_JOINT_IDS = [
  "hero-hips",
  "hero-torso",
  "hero-head",
  "hero-cloak-tail",
  "hero-arm-l",
  "hero-arm-r",
  "hero-staff-chime",
  "hero-staff-ribbon",
  "hero-leg-l",
  "hero-shin-l",
  "hero-foot-l",
  "hero-leg-r",
  "hero-shin-r",
  "hero-foot-r"
] as const;

export interface BellkeeperRigPose {
  readonly hipsPos: V3;
  readonly hipsRot: V3;
  readonly torsoRot: V3;
  readonly headRot: V3;
  readonly cloakTailRot: V3;
  readonly leftArmRot: V3;
  readonly rightArmRot: V3;
  readonly staffChimeRot: V3;
  readonly staffRibbonRot: V3;
  readonly leftLegRot: V3;
  readonly leftShinRot: V3;
  readonly leftFootRot: V3;
  readonly rightLegRot: V3;
  readonly rightShinRot: V3;
  readonly rightFootRot: V3;
}

export interface BellkeeperPoseInput {
  readonly gait: Gait;
  readonly phaseSeconds: number;
  readonly windTime?: number;
  readonly gust?: number;
  readonly hopPhase?: string;
  readonly onBoat?: boolean;
  readonly bellRing?: number;
  readonly lookYaw?: number;
  readonly lookPitch?: number;
}

function buildPartNode(name: string, slots: readonly MultiMatSlot[], castShadow: boolean, receiveShadow: boolean) {
  return assembleMultiMaterialNode(name, slots, getHighlandMaterials(), {
    castShadow,
    receiveShadow,
    coalesceColors: false
  });
}

function snapRawMeshMinY(mesh: RawMesh, targetMinY: number): RawMesh {
  let minY = Number.POSITIVE_INFINITY;
  for (let i = 1; i < mesh.positions.length; i += 3) {
    if (mesh.positions[i]! < minY) minY = mesh.positions[i]!;
  }
  if (!Number.isFinite(minY) || Math.abs(minY - targetMinY) < 1e-6) return mesh;
  return transformMesh(mesh, { pos: [0, targetMinY - minY, 0] });
}

function snapRawMeshMaxY(mesh: RawMesh, targetMaxY: number): RawMesh {
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 1; i < mesh.positions.length; i += 3) {
    if (mesh.positions[i]! > maxY) maxY = mesh.positions[i]!;
  }
  if (!Number.isFinite(maxY) || Math.abs(maxY - targetMaxY) < 1e-6) return mesh;
  return transformMesh(mesh, { pos: [0, targetMaxY - maxY, 0] });
}

function paintFabricGradient(mesh: RawMesh, yLow: number, yHigh: number, warmTint = 0.08): RawMesh {
  return paintMeshColors(mesh, (pos, norm): V3 => {
    const v = Math.max(0, Math.min(1, (pos[1] - yLow) / Math.max(1e-4, yHigh - yLow)));
    const sun = Math.max(0, norm[1] * 0.28 + norm[2] * 0.22);
    const s = 0.84 + v * 0.12 + sun * 0.14;
    return [
      Math.min(1, s + warmTint * v),
      Math.min(1, s + warmTint * 0.5 * v),
      Math.min(1, s - warmTint * 0.3 * (1 - v))
    ];
  });
}

function buildBellkeeperPelvisSlots(): readonly MultiMatSlot[] {
  return memoSlots("ww:hero:pelvis:v6", () => {
    const slots: MultiMatSlot[] = [];
    // Softly pleated Studio-Ghibli olive-moss outer traveler coat-skirt + layered slate/linen undertunic + saffron hem
    const outerCoatSkirt = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.34, rx: 0.305, rz: 0.236, z: -0.044, folds: 9, foldAmp: 0.024, superellipseN: 2.15 },
          { y: -0.23, rx: 0.278, rz: 0.214, z: -0.03, folds: 9, foldAmp: 0.02, superellipseN: 2.15 },
          { y: -0.11, rx: 0.246, rz: 0.19, z: -0.015, folds: 8, foldAmp: 0.014, superellipseN: 2.2 },
          { y: 0.01, rx: 0.222, rz: 0.172, z: -0.004, folds: 7, foldAmp: 0.009, superellipseN: 2.25 },
          { y: 0.095, rx: 0.212, rz: 0.164, z: 0, folds: 6, foldAmp: 0.006, superellipseN: 2.25 }
        ],
        { ringPoints: 32, capEnds: true, smoothPasses: 4 }
      ),
      4
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(outerCoatSkirt, -0.34, 0.1, 0.07), 0.25), MAT.CLOAK_SAGE));

    const underTunicHem = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.375, rx: 0.292, rz: 0.224, z: -0.036, folds: 10, foldAmp: 0.018, superellipseN: 2.1 },
          { y: -0.285, rx: 0.268, rz: 0.206, z: -0.026, folds: 10, foldAmp: 0.014, superellipseN: 2.15 },
          { y: -0.16, rx: 0.238, rz: 0.184, z: -0.012, folds: 8, foldAmp: 0.01, superellipseN: 2.2 },
          { y: 0.06, rx: 0.205, rz: 0.158, z: 0, folds: 6, foldAmp: 0.006, superellipseN: 2.2 }
        ],
        { ringPoints: 30, capEnds: true, smoothPasses: 4 }
      ),
      3
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(underTunicHem, -0.38, 0.06, 0.05), 0.24), MAT.TUNIC_SLATE));

    const saffronPiping = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.39, rx: 0.298, rz: 0.228, z: -0.038, folds: 10, foldAmp: 0.016, superellipseN: 2.1 },
          { y: -0.352, rx: 0.288, rz: 0.221, z: -0.034, folds: 10, foldAmp: 0.015, superellipseN: 2.1 }
        ],
        { ringPoints: 30, capEnds: false, smoothPasses: 4 }
      ),
      3
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(saffronPiping, -0.39, -0.34, 0.08), 0.22), MAT.CLOAK_SAFFRON));

    const linenUnderskirt = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.408, rx: 0.286, rz: 0.218, z: -0.036, folds: 12, foldAmp: 0.014, superellipseN: 2.1 },
          { y: -0.372, rx: 0.282, rz: 0.215, z: -0.034, folds: 12, foldAmp: 0.012, superellipseN: 2.1 }
        ],
        { ringPoints: 28, capEnds: false, smoothPasses: 4 }
      ),
      3
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(linenUnderskirt, -0.41, -0.36, 0.06), 0.22), MAT.LINEN_CLOTH));

    // Supple cinched saddle-leather waist belt & sculpted brass sanctuary buckle
    const waistBelt = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: 0.012, rx: 0.224, rz: 0.176, folds: 4, foldAmp: 0.004, superellipseN: 2.25 },
          { y: 0.052, rx: 0.232, rz: 0.182, folds: 4, foldAmp: 0.004, superellipseN: 2.25 },
          { y: 0.09, rx: 0.22, rz: 0.173, folds: 4, foldAmp: 0.004, superellipseN: 2.25 }
        ],
        { ringPoints: 28, capEnds: false, smoothPasses: 4 }
      ),
      3
    );
    slots.push(slot(bakeMeshCavityAO(waistBelt, 0.22), MAT.LEATHER_SUPPLE));
    slots.push(slot(taubinSmoothMesh(subdivideSmoothMesh(bevelBoxMesh(0.084, 0.074, 0.036, 0.012), 1, 0.45), 2), MAT.BRASS_POLISHED, { pos: [0, 0.052, 0.184] }));
    slots.push(slot(bevelBoxMesh(0.018, 0.058, 0.042, 0.005), MAT.BRONZE_BELL, { pos: [0, 0.052, 0.19] }));

    // Sculpted organic rounded cross-body leather courier satchel (`analyticNormals: true` preserved — zero post-pass!)
    const satchelBody = sculptOrganicSdfMesh({
      boundsMin: [-0.095, -0.155, -0.165],
      boundsMax: [0.095, 0.155, 0.165],
      resolution: [24, 26, 26],
      taubinIterations: 7,
      projectToIso: 0.94,
      evaluate: (x, y, z) =>
        sminPoly(
          sdfEllipsoid([x, y, z], [0, -0.015, 0], [0.072, 0.122, 0.136]),
          sdfEllipsoid([x, y, z], [0.012, 0.035, 0], [0.068, 0.095, 0.128]),
          0.035
        )
    });
    const satchelFlap = taubinSmoothMesh(subdivideSmoothMesh(bevelBoxMesh(0.148, 0.118, 0.268, 0.042), 1, 0.5), 4);
    slots.push(
      slot(bakeMeshCavityAO(satchelBody, 0.25), MAT.LEATHER_SUPPLE, {
        pos: [0.246, -0.078, -0.024],
        rot: [0.06, 0.1, -0.14]
      })
    );
    slots.push(
      slot(bakeMeshCavityAO(satchelFlap, 0.24), MAT.OAK_DARK, {
        pos: [0.256, 0.018, -0.024],
        rot: [0.06, 0.1, -0.17]
      })
    );
    // Warm crimson/terracotta woven courier pouch pocket + brass clasp & tucked scroll
    slots.push(
      slot(
        bakeMeshCavityAO(taubinSmoothMesh(subdivideSmoothMesh(bevelBoxMesh(0.055, 0.12, 0.14, 0.024), 1, 0.48), 3), 0.22),
        MAT.SILK_ACCENT,
        { pos: [0.308, -0.088, -0.028], rot: [0.06, 0.1, -0.14] }
      )
    );
    slots.push(slot(bevelBoxMesh(0.03, 0.052, 0.042, 0.008), MAT.BRASS_POLISHED, { pos: [0.324, -0.026, -0.024] }));
    slots.push(
      slot(
        transformMesh(taubinSmoothMesh(latheMesh([[0, -0.12], [0.031, -0.12], [0.031, 0.12], [0, 0.12]], 20), 2), {
          rot: [Math.PI * 0.5, 0, 0.1]
        }),
        MAT.LINEN_CLOTH,
        { pos: [0.236, 0.076, -0.02] }
      )
    );
    slots.push(slot(icosphereSmoothMesh(0.018, 1), MAT.LACQUER_TRIM, { pos: [0.242, 0.088, 0.04] }));

    // Glowing warm paper-and-brass wayfarer hip lantern at right hip (-X) + tiny brass wind-bell
    const hx = -0.246, hy = -0.115, hz = 0.055;
    const hipBail = catmullRomSpline3(
      [
        [hx - 0.04, hy + 0.075, hz],
        [hx, hy + 0.145, hz],
        [hx + 0.04, hy + 0.075, hz]
      ],
      4
    );
    slots.push(slot(tubeSweepMesh(hipBail.map(([x, y, z]) => [x, y, z, 0.0075] as V4), 8), MAT.IRON_FORGED));
    slots.push(
      slot(
        latheMesh([[0, -0.098], [0.056, -0.088], [0.064, -0.058], [0.048, -0.05]], 22),
        MAT.BRASS_POLISHED,
        { pos: [hx, hy, hz] }
      )
    );
    slots.push(
      slot(
        latheMesh([[0.046, 0.048], [0.074, 0.058], [0.045, 0.1], [0, 0.116]], 22),
        MAT.BRASS_POLISHED,
        { pos: [hx, hy, hz] }
      )
    );
    const paperDrum = taubinSmoothMesh(
      subdivideSmoothMesh(latheMesh([[0.048, -0.052], [0.068, -0.018], [0.07, 0.018], [0.048, 0.052]], 22, false), 1, 0.46),
      3
    );
    slots.push(slot(paperDrum, MAT.HEARTH_EMISSIVE, { pos: [hx, hy, hz] }));
    return slots;
  });
}

function buildBellkeeperTorsoSlots(): readonly MultiMatSlot[] {
  return memoSlots("ww:hero:torso:v8", () => {
    const slots: MultiMatSlot[] = [];
    // Fitted Studio-Ghibli traveler tunic (`sculptDrapedGarmentMesh` + `taubinSmoothMesh`)
    const fittedTunic = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.035, rx: 0.212, rz: 0.164, folds: 6, foldAmp: 0.01, superellipseN: 2.25 },
          { y: 0.12, rx: 0.204, rz: 0.158, folds: 6, foldAmp: 0.008, superellipseN: 2.3 },
          { y: 0.31, rx: 0.236, rz: 0.18, z: 0.008, folds: 6, foldAmp: 0.01, superellipseN: 2.3 },
          { y: 0.49, rx: 0.258, rz: 0.184, z: 0.004, folds: 5, foldAmp: 0.008, superellipseN: 2.35 },
          { y: 0.625, rx: 0.156, rz: 0.126, folds: 4, foldAmp: 0.005, superellipseN: 2.2 }
        ],
        { ringPoints: 30, capEnds: true, smoothPasses: 4 }
      ),
      4
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(fittedTunic, -0.035, 0.63, 0.06), 0.25), MAT.TUNIC_SLATE));

    // Softly pleated olive-moss hooded traveler's cloak & shoulder mantle (`MAT.CLOAK_SAGE`, sheen > 0.6)
    const oliveShoulderMantle = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: 0.145, rx: 0.375, rz: 0.268, z: -0.032, folds: 9, foldAmp: 0.028, superellipseN: 2.12 },
          { y: 0.275, rx: 0.352, rz: 0.246, z: -0.022, folds: 9, foldAmp: 0.022, superellipseN: 2.15 },
          { y: 0.415, rx: 0.322, rz: 0.222, z: -0.014, folds: 8, foldAmp: 0.016, superellipseN: 2.2 },
          { y: 0.545, rx: 0.268, rz: 0.188, z: -0.008, folds: 7, foldAmp: 0.012, superellipseN: 2.2 },
          { y: 0.642, rx: 0.172, rz: 0.142, z: -0.004, folds: 6, foldAmp: 0.008, superellipseN: 2.15 }
        ],
        { ringPoints: 32, capEnds: true, smoothPasses: 4 }
      ),
      5
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(oliveShoulderMantle, 0.14, 0.65, 0.08), 0.25), MAT.CLOAK_SAGE));

    // Wrapped warm cream-linen & saffron cowl scarf collar + curved front scarf fold (`sculptCurvedHairLockMesh`)
    const linenScarfCollar = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: 0.495, rx: 0.228, rz: 0.186, z: 0.006, folds: 7, foldAmp: 0.014, superellipseN: 2.15 },
          { y: 0.575, rx: 0.208, rz: 0.174, z: 0.008, folds: 7, foldAmp: 0.012, superellipseN: 2.15 },
          { y: 0.655, rx: 0.154, rz: 0.138, z: 0.004, folds: 6, foldAmp: 0.008, superellipseN: 2.1 }
        ],
        { ringPoints: 28, capEnds: true, smoothPasses: 4 }
      ),
      4
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(linenScarfCollar, 0.49, 0.66, 0.06), 0.23), MAT.LINEN_CLOTH));

    const saffronTrimWrap = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: 0.455, rx: 0.268, rz: 0.205, z: 0.002, folds: 8, foldAmp: 0.014, superellipseN: 2.15 },
          { y: 0.515, rx: 0.242, rz: 0.19, z: 0.004, folds: 8, foldAmp: 0.012, superellipseN: 2.15 }
        ],
        { ringPoints: 28, capEnds: false, smoothPasses: 4 }
      ),
      3
    );
    slots.push(slot(bakeMeshCavityAO(saffronTrimWrap, 0.22), MAT.CLOAK_SAFFRON));

    const frontScarfTuck = taubinSmoothMesh(
      sculptCurvedHairLockMesh({
        root: [-0.095, 0.59, 0.155],
        mid: [0.015, 0.48, 0.215],
        tip: [0.085, 0.34, 0.212],
        width: 0.095,
        thickness: 0.036,
        segments: 12,
        radialSegments: 12
      }),
      3
    );
    slots.push(slot(bakeMeshCavityAO(frontScarfTuck, 0.22), MAT.LINEN_CLOTH));

    // Diagonal saddle-leather cross-body courier satchel strap + brass shoulder ring
    const strapLoop = catmullRomSpline3(
      [
        [-0.22, 0.615, 0.02],
        [-0.04, 0.38, 0.218],
        [0.19, 0.1, 0.172],
        [0.25, -0.02, -0.01],
        [0.15, 0.14, -0.19],
        [-0.06, 0.4, -0.21]
      ],
      5,
      true
    );
    slots.push(slot(taubinSmoothMesh(tubeSweepMesh(strapLoop.map(([x, y, z]) => [x, y, z, 0.023] as V4), 8, false), 2), MAT.LEATHER_SUPPLE));

    // Burnished brass sanctuary wind-brooch clasp at mantle throat
    slots.push(
      slot(
        latheMesh([[0.026, -0.008], [0.056, 0], [0.056, 0.015], [0.025, 0.021], [0, 0.025]], 18),
        MAT.BRASS_POLISHED,
        { pos: [0.022, 0.535, 0.214], rot: [Math.PI * 0.46, 0, 0] }
      )
    );
    return slots;
  });
}

function buildBellkeeperCloakTailSlots(): readonly MultiMatSlot[] {
  return memoSlots("ww:hero:cloakTail:v7", () => {
    const slots: MultiMatSlot[] = [];
    // Multi-station pleated Studio-Ghibli olive-moss cloak back-drape (`sculptDrapedGarmentMesh` + `taubinSmoothMesh`)
    const outerCloakDrape = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -1.03, rx: 0.465, rz: 0.105, z: -0.315, folds: 9, foldAmp: 0.032, superellipseN: 2.3 },
          { y: -0.78, rx: 0.415, rz: 0.098, z: -0.245, folds: 9, foldAmp: 0.028, superellipseN: 2.3 },
          { y: -0.52, rx: 0.358, rz: 0.09, z: -0.175, folds: 8, foldAmp: 0.022, superellipseN: 2.25 },
          { y: -0.26, rx: 0.302, rz: 0.082, z: -0.098, folds: 7, foldAmp: 0.016, superellipseN: 2.2 },
          { y: 0.02, rx: 0.245, rz: 0.072, z: -0.028, folds: 6, foldAmp: 0.01, superellipseN: 2.15 }
        ],
        { ringPoints: 32, capEnds: true, smoothPasses: 4 }
      ),
      5
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(outerCloakDrape, -1.04, 0.03, 0.08), 0.25), MAT.CLOAK_SAGE));

    // Warm saffron & cream-linen woven lower cloak border band
    const cloakHemTrim = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -1.06, rx: 0.474, rz: 0.108, z: -0.328, folds: 9, foldAmp: 0.032, superellipseN: 2.3 },
          { y: -0.995, rx: 0.458, rz: 0.104, z: -0.306, folds: 9, foldAmp: 0.03, superellipseN: 2.3 }
        ],
        { ringPoints: 32, capEnds: false, smoothPasses: 4 }
      ),
      3
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(cloakHemTrim, -1.06, -0.99, 0.08), 0.23), MAT.CLOAK_SAFFRON));

    // Billowing flat-woven wind-scarf tails sculpted with `sculptCurvedHairLockMesh`
    const linenScarfTail = taubinSmoothMesh(
      sculptCurvedHairLockMesh({
        root: [0.115, 0.035, 0.02],
        mid: [0.235, -0.32, -0.24],
        tip: [0.195, -0.78, -0.58],
        width: 0.125,
        thickness: 0.028,
        segments: 14,
        radialSegments: 12
      }),
      3
    );
    const saffronScarfTail = taubinSmoothMesh(
      sculptCurvedHairLockMesh({
        root: [-0.105, 0.03, 0.015],
        mid: [-0.215, -0.28, -0.22],
        tip: [-0.175, -0.64, -0.49],
        width: 0.105,
        thickness: 0.025,
        segments: 13,
        radialSegments: 12
      }),
      3
    );
    const crimsonAccentRibbon = taubinSmoothMesh(
      sculptCurvedHairLockMesh({
        root: [0.045, 0.02, -0.01],
        mid: [0.095, -0.26, -0.25],
        tip: [0.065, -0.56, -0.48],
        width: 0.068,
        thickness: 0.02,
        segments: 12,
        radialSegments: 10
      }),
      3
    );
    slots.push(slot(bakeMeshCavityAO(linenScarfTail, 0.22), MAT.LINEN_CLOTH));
    slots.push(slot(bakeMeshCavityAO(saffronScarfTail, 0.22), MAT.CLOAK_SAFFRON));
    slots.push(slot(bakeMeshCavityAO(crimsonAccentRibbon, 0.22), MAT.SILK_ACCENT));
    return slots;
  });
}

function buildBellkeeperHeadSlots(): readonly MultiMatSlot[] {
  return memoSlots("ww:hero:head:v8", () => {
    const slots: MultiMatSlot[] = [];
    // Cozy wrapped cream-linen & saffron neck scarf (`sculptDrapedGarmentMesh` + `taubinSmoothMesh`)
    const neckWrap = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.015, rx: 0.148, rz: 0.138, folds: 6, foldAmp: 0.01, superellipseN: 2.15 },
          { y: 0.055, rx: 0.168, rz: 0.156, z: 0.008, folds: 7, foldAmp: 0.012, superellipseN: 2.15 },
          { y: 0.128, rx: 0.136, rz: 0.132, z: 0.006, folds: 6, foldAmp: 0.008, superellipseN: 2.1 }
        ],
        { ringPoints: 28, capEnds: true, smoothPasses: 4 }
      ),
      3
    );
    slots.push(slot(bakeMeshCavityAO(neckWrap, 0.22), MAT.LINEN_CLOTH));
    slots.push(
      slot(
        bakeMeshCavityAO(
          taubinSmoothMesh(
            sculptDrapedGarmentMesh(
              [
                { y: -0.02, rx: 0.162, rz: 0.148, folds: 6, foldAmp: 0.01, superellipseN: 2.15 },
                { y: 0.032, rx: 0.174, rz: 0.158, folds: 6, foldAmp: 0.01, superellipseN: 2.15 }
              ],
              { ringPoints: 28, capEnds: false, smoothPasses: 4 }
            ),
            3
          ),
          0.22
        ),
        MAT.CLOAK_SAFFRON
      )
    );

    // Sculpted Studio-Ghibli head (`sculptStylizedHeadMesh`) with rosy cheek warmth, delicate nose & gentle ears
    const headSculpt = paintMeshColors(
      transformMesh(
        taubinSmoothMesh(
          sculptStylizedHeadMesh(0.19, {
            jawTaper: 0.24,
            cheekFullness: 0.14,
            noseBridge: 0.18,
            browRidge: 0.07,
            subdivisions: 2,
            seed: 17
          }),
          2
        ),
        { pos: [0, 0.262, 0.02], scale: [0.96, 1.03, 0.97] }
      ),
      (pos, norm): V3 => {
        const dCheekL = Math.hypot((pos[0] + 0.098) / 0.055, (pos[1] - 0.234) / 0.042, (pos[2] - 0.16) / 0.055);
        const dCheekR = Math.hypot((pos[0] - 0.098) / 0.055, (pos[1] - 0.234) / 0.042, (pos[2] - 0.16) / 0.055);
        const blush = Math.pow(Math.max(0, 1 - Math.min(dCheekL, dCheekR)), 1.5) * 0.34;
        const sun = Math.max(0, norm[2] * 0.08 + norm[1] * 0.06);
        return [
          Math.min(1, 0.96 + sun + blush * 0.06),
          Math.min(1, 0.94 + sun - blush * 0.26),
          Math.min(1, 0.92 + sun - blush * 0.28)
        ];
      }
    );
    slots.push(slot(bakeMeshCavityAO(headSculpt, 0.24), MAT.SKIN_SERENE));

    // Sculpted chestnut hair crown & curved wind-swept hair locks (`sculptCurvedHairLockMesh`, `MAT.OAK_DARK`)
    const hairBackCap = taubinSmoothMesh(icosphereSmoothMesh(0.194, 2), 2);
    slots.push(slot(bakeMeshCavityAO(hairBackCap, 0.24), MAT.OAK_DARK, { pos: [0, 0.292, -0.018], scale: [0.98, 0.92, 0.96] }));
    const bangsLock = taubinSmoothMesh(
      sculptCurvedHairLockMesh({
        root: [-0.095, 0.355, 0.145],
        mid: [-0.01, 0.33, 0.196],
        tip: [0.085, 0.345, 0.168],
        width: 0.072,
        thickness: 0.036,
        segments: 11,
        radialSegments: 10
      }),
      2
    );
    slots.push(slot(bakeMeshCavityAO(bangsLock, 0.22), MAT.OAK_DARK));

    for (const sx of [-1, 1] as const) {
      // Cupped side ears
      slots.push(slot(icosphereSmoothMesh(0.036, 1), MAT.SKIN_SERENE, { pos: [sx * 0.174, 0.258, 0.012], scale: [0.46, 0.92, 0.68] }));
      // Expressive multi-layered Studio-Ghibli eyes: ivory sclera, deep ocean-teal iris, ink pupil, dual white catchlights & arched brows
      slots.push(slot(icosphereSmoothMesh(0.034, 1), MAT.LIMEWASH, { pos: [sx * 0.066, 0.272, 0.18], scale: [1.04, 1.16, 0.52] }));
      slots.push(slot(icosphereSmoothMesh(0.025, 1), MAT.HULL_TIMBER, { pos: [sx * 0.066, 0.27, 0.19], scale: [0.92, 1.14, 0.48] }));
      slots.push(slot(icosphereSmoothMesh(0.015, 1), MAT.EYE_INK, { pos: [sx * 0.066, 0.27, 0.198], scale: [0.88, 1.1, 0.45] }));
      slots.push(slot(icosphereSmoothMesh(0.0075, 1), MAT.LIMEWASH, { pos: [sx * 0.066 - sx * 0.008, 0.282, 0.205], scale: [1, 1, 0.45] }));
      slots.push(slot(icosphereSmoothMesh(0.0045, 1), MAT.LIMEWASH, { pos: [sx * 0.066 + sx * 0.007, 0.259, 0.204], scale: [1, 1, 0.45] }));
      const browPts = catmullRomSpline3(
        [
          [sx * 0.034, 0.314, 0.188],
          [sx * 0.068, 0.324, 0.182],
          [sx * 0.102, 0.308, 0.166]
        ],
        4
      );
      slots.push(slot(tubeSweepMesh(browPts.map(([x, y, z]) => [x, y, z, 0.0075] as V4), 6, false), MAT.OAK_DARK));

      // Cheek-framing hair lock & trailing braided plait (`sculptCurvedHairLockMesh`)
      const cheekLock = taubinSmoothMesh(
        sculptCurvedHairLockMesh({
          root: [sx * 0.148, 0.335, 0.065],
          mid: [sx * 0.182, 0.23, 0.055],
          tip: [sx * 0.146, 0.085, 0.022],
          width: 0.064,
          thickness: 0.036,
          segments: 12,
          radialSegments: 10
        }),
        2
      );
      const shoulderBraid = taubinSmoothMesh(
        sculptCurvedHairLockMesh({
          root: [sx * 0.142, 0.31, -0.035],
          mid: [sx * 0.178, 0.18, -0.095],
          tip: [sx * 0.155, 0.04, -0.145],
          width: 0.058,
          thickness: 0.034,
          segments: 11,
          radialSegments: 10
        }),
        2
      );
      slots.push(slot(bakeMeshCavityAO(cheekLock, 0.24), MAT.OAK_DARK));
      slots.push(slot(bakeMeshCavityAO(shoulderBraid, 0.22), MAT.OAK_DARK));
    }

    // Sculpted soft olive-moss Studio-Ghibli peaked traveler's hood & soft curved brow brim (`MAT.CLOAK_SAGE`)!
    // Replaces the giant stiff straw witch-cone with a natural human-proportioned draped olive-moss cowl & peaked wayfarer hood
    // rising smoothly to `y = 0.890 m` (`world maxY = 2.900 m` exact via `snapRawMeshMaxY`) with a curved hood tail & brass wind-bell.
    const oliveTravelerHood = snapRawMeshMaxY(
      bakeMeshCavityAO(
        paintFabricGradient(
          taubinSmoothMesh(
            sculptDrapedGarmentMesh(
              [
                { y: 0.085, rx: 0.228, rz: 0.215, z: -0.042, folds: 7, foldAmp: 0.018, superellipseN: 2.15 },
                { y: 0.225, rx: 0.258, rz: 0.252, z: -0.024, folds: 7, foldAmp: 0.016, superellipseN: 2.15 },
                { y: 0.365, rx: 0.268, rz: 0.272, z: -0.01, folds: 6, foldAmp: 0.014, superellipseN: 2.15 },
                { y: 0.515, rx: 0.224, rz: 0.236, z: -0.048, folds: 6, foldAmp: 0.012, superellipseN: 2.1 },
                { y: 0.665, rx: 0.158, rz: 0.172, z: -0.105, folds: 5, foldAmp: 0.01, superellipseN: 2.05 },
                { y: 0.795, rx: 0.096, rz: 0.108, z: -0.168, folds: 4, foldAmp: 0.006, superellipseN: 2.0 },
                { y: 0.89, rx: 0.042, rz: 0.048, z: -0.225, folds: 3, foldAmp: 0.003, superellipseN: 2.0 }
              ],
              { ringPoints: 32, capEnds: true, smoothPasses: 4 }
            ),
            5
          ),
          0.08,
          0.89,
          0.08
        ),
        0.25
      ),
      0.89
    );
    slots.push(slot(oliveTravelerHood, MAT.CLOAK_SAGE));

    // Soft curved forward traveler hood brim / sun-visor arch (`sculptCurvedHairLockMesh`) framing the warm face without hiding it
    const softHoodBrim = taubinSmoothMesh(
      sculptCurvedHairLockMesh({
        root: [-0.235, 0.285, 0.085],
        mid: [0, 0.435, 0.238],
        tip: [0.235, 0.285, 0.085],
        width: 0.115,
        thickness: 0.032,
        segments: 18,
        radialSegments: 14
      }),
      4
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(softHoodBrim, 0.26, 0.45, 0.08), 0.23), MAT.CLOAK_SAGE));

    // Warm cream-linen inner hood brow fold
    const innerLinenBrim = taubinSmoothMesh(
      sculptCurvedHairLockMesh({
        root: [-0.205, 0.275, 0.105],
        mid: [0, 0.41, 0.225],
        tip: [0.205, 0.275, 0.105],
        width: 0.068,
        thickness: 0.022,
        segments: 16,
        radialSegments: 12
      }),
      3
    );
    slots.push(slot(bakeMeshCavityAO(innerLinenBrim, 0.22), MAT.LINEN_CLOTH));

    // Softly curling Ghibli hood tail (`sculptCurvedHairLockMesh`) sweeping gently down from the peak (`y <= 0.865` < `0.890`)
    const hoodTailCurl = taubinSmoothMesh(
      sculptCurvedHairLockMesh({
        root: [0, 0.855, -0.22],
        mid: [0.065, 0.775, -0.31],
        tip: [0.115, 0.655, -0.365],
        width: 0.082,
        thickness: 0.062,
        segments: 14,
        radialSegments: 12
      }),
      4
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(hoodTailCurl, 0.65, 0.86, 0.07), 0.24), MAT.CLOAK_SAGE));

    // Woven saffron & indigo cowl band + trailing ribbon
    const cowlBand = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: 0.455, rx: 0.232, rz: 0.242, z: -0.04, folds: 5, foldAmp: 0.006, superellipseN: 2.1 },
          { y: 0.495, rx: 0.222, rz: 0.232, z: -0.046, folds: 5, foldAmp: 0.006, superellipseN: 2.1 }
        ],
        { ringPoints: 28, capEnds: false, smoothPasses: 4 }
      ),
      3
    );
    slots.push(slot(bakeMeshCavityAO(cowlBand, 0.22), MAT.CLOAK_SAFFRON));

    // Gleaming brass wind-bell ornament dangling from the curled hood tip!
    const tipBellX = 0.115, tipBellY = 0.652, tipBellZ = -0.365;
    const tipBellCurve = bezierCurve2([0.042, -0.092], [0.05, -0.078], [0.026, -0.034], [0, -0.01], 10);
    slots.push(slot(icosphereSmoothMesh(0.015, 1), MAT.BRASS_POLISHED, { pos: [tipBellX, tipBellY, tipBellZ] }));
    slots.push(slot(latheMesh(tipBellCurve, 16), MAT.BRASS_POLISHED, { pos: [tipBellX, tipBellY - 0.01, tipBellZ] }));
    slots.push(slot(icosphereSmoothMesh(0.014, 1), MAT.BRONZE_BELL, { pos: [tipBellX, tipBellY - 0.096, tipBellZ] }));
    const tipTassel = taubinSmoothMesh(
      sculptCurvedHairLockMesh({
        root: [tipBellX, tipBellY - 0.102, tipBellZ],
        mid: [tipBellX + 0.018, tipBellY - 0.18, tipBellZ - 0.028],
        tip: [tipBellX + 0.008, tipBellY - 0.255, tipBellZ - 0.055],
        width: 0.032,
        thickness: 0.018,
        segments: 9,
        radialSegments: 8
      }),
      2
    );
    slots.push(slot(bakeMeshCavityAO(tipTassel, 0.2), MAT.SILK_ACCENT));
    return slots;
  });
}

function buildBellkeeperLeftArmSlots(): readonly MultiMatSlot[] {
  return memoSlots("ww:hero:armL:v6", () => {
    const slots: MultiMatSlot[] = [];
    // Flowing olive-moss upper oversleeve (`sculptDrapedGarmentMesh` + `taubinSmoothMesh`)
    const upperOversleeve = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.25, rx: 0.118, rz: 0.112, x: 0.034, z: 0.022, folds: 6, foldAmp: 0.014, superellipseN: 2.1 },
          { y: -0.11, rx: 0.112, rz: 0.108, x: 0.018, z: 0.008, folds: 6, foldAmp: 0.012, superellipseN: 2.1 },
          { y: 0.03, rx: 0.098, rz: 0.094, x: 0, z: 0, folds: 5, foldAmp: 0.008, superellipseN: 2.05 }
        ],
        { ringPoints: 26, capEnds: true, smoothPasses: 4 }
      ),
      4
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(upperOversleeve, -0.26, 0.04, 0.07), 0.24), MAT.CLOAK_SAGE));

    // Anatomical `sculptAnatomicalLimbMesh` + `taubinSmoothMesh` gathered traveler sleeve + saffron cuff + sculpted SDF hand
    const armMesh = taubinSmoothMesh(
      subdivideSmoothMesh(
        sculptAnatomicalLimbMesh(
          [
            { pos: [0, 0.02, 0], rx: 0.092, rz: 0.088 },
            { pos: [0.038, -0.24, 0.022], rx: 0.09, rz: 0.086 },
            { pos: [0.056, -0.47, 0.118], rx: 0.072, rz: 0.07 }
          ],
          { ringPoints: 22, capEnds: true }
        ),
        1,
        0.46
      ),
      4
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(armMesh, -0.48, 0.03, 0.05), 0.25), MAT.TUNIC_SLATE));

    const cuffMesh = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.52, rx: 0.074, rz: 0.072, folds: 6, foldAmp: 0.008, superellipseN: 2.1 },
          { y: -0.455, rx: 0.088, rz: 0.086, folds: 6, foldAmp: 0.01, superellipseN: 2.1 }
        ],
        { ringPoints: 24, capEnds: true, smoothPasses: 4 }
      ),
      3
    );
    slots.push(slot(bakeMeshCavityAO(cuffMesh, 0.22), MAT.CLOAK_SAFFRON, { pos: [0.054, 0.01, 0.1], rot: [-0.28, 0, 0] }));

    const handMesh = sculptOrganicSdfMesh({
      boundsMin: [-0.02, -0.61, 0.08],
      boundsMax: [0.135, -0.47, 0.22],
      resolution: [22, 22, 24],
      taubinIterations: 7,
      projectToIso: 0.94,
      evaluate: (x, y, z) => {
        const wrist = sdfTaperedCapsule([x, y, z], [0.056, -0.495, 0.128], [0.058, -0.545, 0.148], 0.044, 0.05);
        const grip = sdfEllipsoid([x, y, z], [0.058, -0.566, 0.154], [0.048, 0.034, 0.046]);
        const thumb = sdfEllipsoid([x, y, z], [0.028, -0.556, 0.168], [0.022, 0.02, 0.028]);
        return sminPoly(sminPoly(wrist, grip, 0.018), thumb, 0.016);
      }
    });
    slots.push(slot(bakeMeshCavityAO(handMesh, 0.22), MAT.SKIN_SERENE));

    // Hand-held brass-and-paper Bellkeeper Sanctuary Wayfarer Lantern
    const lx = 0.058, ly = -0.71, lz = 0.145;
    const bail = catmullRomSpline3(
      [
        [lx - 0.055, ly + 0.095, lz],
        [lx - 0.048, ly + 0.175, lz],
        [lx, ly + 0.195, lz],
        [lx + 0.048, ly + 0.175, lz],
        [lx + 0.055, ly + 0.095, lz]
      ],
      4
    );
    slots.push(slot(tubeSweepMesh(bail.map(([x, y, z]) => [x, y, z, 0.0085] as V4), 8), MAT.IRON_FORGED));
    slots.push(slot(latheMesh([[0, -0.135], [0.082, -0.12], [0.092, -0.082], [0.032, -0.072]], 22, true), MAT.BRASS_POLISHED, { pos: [lx, ly, lz] }));
    slots.push(slot(latheMesh([[0.028, 0.068], [0.108, 0.082], [0.064, 0.144], [0.02, 0.166], [0, 0.182]], 22, true), MAT.BRASS_POLISHED, { pos: [lx, ly, lz] }));
    for (let i = 0; i < 6; i += 1) {
      const a = (i / 6) * Math.PI * 2;
      slots.push(
        slot(bevelBoxMesh(0.012, 0.155, 0.012, 0.002), MAT.BRASS_POLISHED, {
          pos: [lx + Math.cos(a) * 0.078, ly - 0.004, lz + Math.sin(a) * 0.078]
        })
      );
    }
    slots.push(slot(icosphereSmoothMesh(0.058, 2), MAT.HEARTH_EMISSIVE, { pos: [lx, ly - 0.006, lz], scale: [0.96, 1.26, 0.96] }));
    return slots;
  });
}

/** The bell-staff alone (the last five right-arm slots: shaft, spur, leather grip, ferrule, collar), in right-arm space. */
function buildBellkeeperStaffSlots(): readonly MultiMatSlot[] {
  const all = buildBellkeeperRightArmAndStaffSlots();
  return all.slice(all.length - 5);
}

function buildBellkeeperRightArmAndStaffSlots(): readonly MultiMatSlot[] {
  return memoSlots("ww:hero:armR:v6", () => {
    const slots: MultiMatSlot[] = [];
    // Flowing olive-moss upper oversleeve (`sculptDrapedGarmentMesh` + `taubinSmoothMesh`)
    const upperOversleeve = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.24, rx: 0.118, rz: 0.112, x: -0.034, z: 0.075, folds: 6, foldAmp: 0.014, superellipseN: 2.1 },
          { y: -0.1, rx: 0.112, rz: 0.108, x: -0.018, z: 0.032, folds: 6, foldAmp: 0.012, superellipseN: 2.1 },
          { y: 0.03, rx: 0.098, rz: 0.094, x: 0, z: 0, folds: 5, foldAmp: 0.008, superellipseN: 2.05 }
        ],
        { ringPoints: 26, capEnds: true, smoothPasses: 4 }
      ),
      4
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(upperOversleeve, -0.25, 0.04, 0.07), 0.24), MAT.CLOAK_SAGE));

    // Anatomical `sculptAnatomicalLimbMesh` + `taubinSmoothMesh` right sleeve poised forward to grip the gnarled wooden bell-staff
    const armMesh = taubinSmoothMesh(
      subdivideSmoothMesh(
        sculptAnatomicalLimbMesh(
          [
            { pos: [0, 0.02, 0], rx: 0.092, rz: 0.088 },
            { pos: [-0.038, -0.23, 0.09], rx: 0.09, rz: 0.086 },
            { pos: [-0.04, -0.435, 0.238], rx: 0.072, rz: 0.07 }
          ],
          { ringPoints: 22, capEnds: true }
        ),
        1,
        0.46
      ),
      4
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(armMesh, -0.45, 0.03, 0.05), 0.25), MAT.TUNIC_SLATE));

    const cuffMesh = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.47, rx: 0.074, rz: 0.072, folds: 6, foldAmp: 0.008, superellipseN: 2.1 },
          { y: -0.405, rx: 0.088, rz: 0.086, folds: 6, foldAmp: 0.01, superellipseN: 2.1 }
        ],
        { ringPoints: 24, capEnds: true, smoothPasses: 4 }
      ),
      3
    );
    slots.push(slot(bakeMeshCavityAO(cuffMesh, 0.22), MAT.CLOAK_SAFFRON, { pos: [-0.04, 0.02, 0.2], rot: [-0.45, 0, 0] }));

    const handMesh = sculptOrganicSdfMesh({
      boundsMin: [-0.115, -0.51, 0.175],
      boundsMax: [0.035, -0.375, 0.315],
      resolution: [22, 22, 24],
      taubinIterations: 7,
      projectToIso: 0.94,
      evaluate: (x, y, z) => {
        const wrist = sdfTaperedCapsule([x, y, z], [-0.04, -0.405, 0.222], [-0.04, -0.448, 0.244], 0.044, 0.052);
        const grip = sdfEllipsoid([x, y, z], [-0.04, -0.462, 0.25], [0.048, 0.036, 0.046]);
        const thumb = sdfEllipsoid([x, y, z], [-0.012, -0.445, 0.264], [0.022, 0.02, 0.028]);
        return sminPoly(sminPoly(wrist, grip, 0.018), thumb, 0.016);
      }
    });
    slots.push(slot(bakeMeshCavityAO(handMesh, 0.22), MAT.SKIN_SERENE));

    // Gnarled carved rowan/ash Bellkeeper Sanctuary Staff (ferrule safely at y = -1.50 => world y = 0.46 m)
    const staffPts = catmullRomSpline3(
      [
        [-0.06, -1.48, 0.2],
        [-0.052, -0.96, 0.218],
        [-0.04, -0.44, 0.24],
        [-0.036, 0.14, 0.268],
        [-0.042, 0.48, 0.308],
        [-0.04, 0.635, 0.412],
        [-0.04, 0.525, 0.505],
        [-0.04, 0.41, 0.452]
      ],
      6
    );
    slots.push(
      slot(
        bakeMeshCavityAO(
          taubinSmoothMesh(
            tubeSweepMesh(
              staffPts.map(([x, y, z], i, arr) => {
                const u = i / Math.max(1, arr.length - 1);
                const burl = Math.exp(-(((u - 0.64) / 0.1) ** 2)) * 0.009;
                const r = 0.033 - u * 0.011 + burl;
                return [x, y, z, r] as V4;
              }),
              16,
              true
            ),
            2
          ),
          0.22
        ),
        MAT.TIMBER_WARM
      )
    );
    const spurPts = catmullRomSpline3([[-0.04, 0.36, 0.29], [-0.04, 0.47, 0.22], [-0.04, 0.55, 0.2]], 4);
    slots.push(slot(taubinSmoothMesh(tubeSweepMesh(spurPts.map(([x, y, z], i) => [x, y, z, 0.018 - i * 0.0018] as V4), 10, true), 2), MAT.OAK_DARK));

    slots.push(slot(latheMesh([[0.034, -0.53], [0.039, -0.505], [0.039, -0.365], [0.034, -0.34]], 20, true), MAT.LEATHER_SUPPLE, { pos: [-0.04, 0, 0.24] }));
    slots.push(slot(latheMesh([[0, -1.5], [0.029, -1.48], [0.035, -1.37], [0.031, -1.35], [0, -1.35]], 20), MAT.BRASS_POLISHED, { pos: [-0.06, 0, 0.2] }));
    slots.push(slot(latheMesh([[0.027, 0.155], [0.038, 0.178], [0.038, 0.222], [0.027, 0.245]], 20, true), MAT.BRASS_POLISHED, { pos: [-0.038, 0, 0.27] }));
    return slots;
  });
}

function buildStaffChimeSlots(): readonly MultiMatSlot[] {
  return memoSlots("ww:hero:chime:v3", () => {
    const slots: MultiMatSlot[] = [];
    slots.push(slot(latheMesh([[0.008, 0], [0.014, -0.02], [0.008, -0.04]], 16, true), MAT.IRON_FORGED));
    const chimeCurve = bezierCurve2([0.072, -0.176], [0.084, -0.164], [0.044, -0.082], [0, -0.034], 14);
    slots.push(slot(latheMesh(chimeCurve, 24), MAT.BRASS_POLISHED));
    slots.push(slot(latheMesh([[0.068, -0.177], [0.083, -0.166], [0.079, -0.153], [0.062, -0.149]], 24, true), MAT.BRONZE_BELL));
    slots.push(slot(icosphereSmoothMesh(0.021, 2), MAT.BRONZE_BELL, { pos: [0, -0.17, 0] }));
    return slots;
  });
}

function buildStaffRibbonSlots(): readonly MultiMatSlot[] {
  return memoSlots("ww:hero:ribbon:v3", () => {
    const slots: MultiMatSlot[] = [];
    const crimson = taubinSmoothMesh(
      sculptCurvedHairLockMesh({
        root: [0, 0, 0],
        mid: [0.048, -0.22, -0.18],
        tip: [0.024, -0.5, -0.42],
        width: 0.056,
        thickness: 0.018,
        segments: 12,
        radialSegments: 10
      }),
      3
    );
    const gold = taubinSmoothMesh(
      sculptCurvedHairLockMesh({
        root: [0, -0.01, -0.01],
        mid: [-0.038, -0.18, -0.15],
        tip: [-0.044, -0.37, -0.3],
        width: 0.046,
        thickness: 0.016,
        segments: 10,
        radialSegments: 10
      }),
      3
    );
    slots.push(slot(bakeMeshCavityAO(crimson, 0.2), MAT.SILK_ACCENT));
    slots.push(slot(bakeMeshCavityAO(gold, 0.2), MAT.CLOAK_SAFFRON));
    return slots;
  });
}

function buildBellkeeperThighSlots(): readonly MultiMatSlot[] {
  return memoSlots("ww:hero:thigh:v6", () => {
    const slots: MultiMatSlot[] = [];
    // Softly gathered striding traveler breeches (`sculptAnatomicalLimbMesh` + `taubinSmoothMesh`)
    const thighBreeches = taubinSmoothMesh(
      subdivideSmoothMesh(
        sculptAnatomicalLimbMesh(
          [
            { pos: [0, 0.035, 0], rx: 0.118, rz: 0.122 },
            { pos: [0, -0.22, 0.012], rx: 0.114, rz: 0.118, zOffset: 0.008 },
            { pos: [0, -0.44, 0.008], rx: 0.102, rz: 0.105, zOffset: 0.004 },
            { pos: [0, -0.615, 0], rx: 0.084, rz: 0.086 }
          ],
          { ringPoints: 22, capEnds: true, muscleBiasZ: 0.012 }
        ),
        1,
        0.46
      ),
      4
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(thighBreeches, -0.62, 0.04, 0.05), 0.25), MAT.TUNIC_SLATE));
    return slots;
  });
}

function buildBellkeeperShinSlots(): readonly MultiMatSlot[] {
  return memoSlots("ww:hero:shin:v6", () => {
    const slots: MultiMatSlot[] = [];
    // Anatomical `sculptAnatomicalLimbMesh` + `taubinSmoothMesh` wrapped linen calf gaiters + supple leather cross-straps
    const shinGaiter = taubinSmoothMesh(
      subdivideSmoothMesh(
        sculptAnatomicalLimbMesh(
          [
            { pos: [0, 0.025, 0], rx: 0.085, rz: 0.088 },
            { pos: [0, -0.19, -0.012], rx: 0.094, rz: 0.098, zOffset: -0.008 },
            { pos: [0, -0.39, -0.004], rx: 0.078, rz: 0.081 },
            { pos: [0, -0.538, 0], rx: 0.068, rz: 0.07 }
          ],
          { ringPoints: 22, capEnds: true, muscleBiasZ: -0.012 }
        ),
        1,
        0.46
      ),
      4
    );
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(shinGaiter, -0.55, 0.025, 0.06), 0.25), MAT.LINEN_CLOTH));

    // Cuffed trouser gather above knee/calf + supple leather gaiter bands
    const kneeGather = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: -0.1, rx: 0.096, rz: 0.098, folds: 6, foldAmp: 0.008, superellipseN: 2.1 },
          { y: -0.015, rx: 0.092, rz: 0.094, folds: 6, foldAmp: 0.006, superellipseN: 2.1 }
        ],
        { ringPoints: 22, capEnds: true, smoothPasses: 4 }
      ),
      3
    );
    slots.push(slot(bakeMeshCavityAO(kneeGather, 0.22), MAT.TUNIC_SLATE));

    for (const bandY of [-0.16, -0.29, -0.41]) {
      slots.push(
        slot(
          bakeMeshCavityAO(
            taubinSmoothMesh(
              latheMesh(
                [
                  [0.074, bandY - 0.024],
                  [0.096, bandY - 0.01],
                  [0.096, bandY + 0.01],
                  [0.074, bandY + 0.024]
                ],
                22,
                true
              ),
              2
            ),
            0.22
          ),
          MAT.LEATHER_SUPPLE
        )
      );
    }
    return slots;
  });
}

function buildBellkeeperFootSlots(): readonly MultiMatSlot[] {
  return memoSlots("ww:hero:foot:v6", () => {
    const slots: MultiMatSlot[] = [];
    const soleY = -BELLKEEPER_RIG_SPEC.soleOffset; // exact -0.12 m => world minY = 0.000 m at rest
    const bootRing = (y: number, hw: number, zBack: number, zFront: number, toeLift = 0): V3[] => [
      [-hw * 0.84, y, zBack],
      [hw * 0.84, y, zBack],
      [hw, y, 0.03],
      [hw * 0.78, y + toeLift * 0.5, zFront],
      [0, y + toeLift, zFront + 0.032],
      [-hw * 0.78, y + toeLift * 0.5, zFront],
      [-hw, y, 0.03]
    ];
    // Grounded dark welted leather sole (`minY = -0.120` exact)
    const soleStations: V3[][] = [
      bootRing(soleY, 0.082, -0.09, 0.176, 0),
      bootRing(soleY + 0.032, 0.084, -0.09, 0.18, 0.004)
    ];
    slots.push(slot(snapRawMeshMinY(taubinSmoothMesh(loftSectionsMesh(soleStations, true, true), 2), soleY), MAT.EYE_INK));

    // Smooth analytic SDF worn saddle-leather traveler boot (`analyticNormals: true` preserved — strictly above `soleY`!)
    const smoothBootUpper = sculptOrganicSdfMesh({
      boundsMin: [-0.095, soleY + 0.016, -0.105],
      boundsMax: [0.095, 0.112, 0.225],
      resolution: [24, 26, 28],
      taubinIterations: 7,
      projectToIso: 0.94,
      evaluate: (x, y, z) => {
        const heel = sdfEllipsoid([x, y, z], [0, -0.044, -0.028], [0.068, 0.056, 0.066]);
        const vamp = sdfTaperedCapsule([x, y, z], [0, -0.046, -0.015], [0, -0.058, 0.145], 0.068, 0.054);
        const toeBox = sdfEllipsoid([x, y, z], [0, -0.054, 0.168], [0.052, 0.04, 0.045]);
        const ankle = sdfTaperedCapsule([x, y, z], [0, -0.03, -0.008], [0, 0.082, 0.0], 0.068, 0.072);
        return sminPoly(sminPoly(sminPoly(heel, vamp, 0.024), toeBox, 0.02), ankle, 0.022);
      }
    });
    slots.push(slot(bakeMeshCavityAO(paintFabricGradient(smoothBootUpper, soleY + 0.02, 0.096, 0.07), 0.25), MAT.LEATHER_SUPPLE));

    // Turned-down draped leather boot cuff (`sculptDrapedGarmentMesh` + `taubinSmoothMesh`) + brass ankle strap buckle
    const bootCuff = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: 0.042, rx: 0.098, rz: 0.096, folds: 6, foldAmp: 0.008, superellipseN: 2.1 },
          { y: 0.084, rx: 0.104, rz: 0.102, folds: 6, foldAmp: 0.008, superellipseN: 2.1 },
          { y: 0.116, rx: 0.082, rz: 0.082, folds: 5, foldAmp: 0.005, superellipseN: 2.05 }
        ],
        { ringPoints: 26, capEnds: true, smoothPasses: 4 }
      ),
      3
    );
    slots.push(slot(bakeMeshCavityAO(bootCuff, 0.24), MAT.OAK_DARK, { pos: [0, 0, 0.002] }));
    slots.push(slot(bevelBoxMesh(0.036, 0.032, 0.022, 0.005), MAT.BRASS_POLISHED, { pos: [0, 0.022, 0.084] }));
    return slots;
  });
}

/**
 * Sculpts the poetic multi-material **Bellkeeper Wanderer** (`id: "hero"`, height `2.90` m, boot soles
 * grounded at `minY = 0.000`) as an articulated `@aura3d/engine` `group` hierarchy using `"ZYX"` Euler
 * rotation order on all articulated limbs, cloak tail, staff chime, and ribbon nodes.
 */
export function createBellkeeperWandererNode(opts: {
  readonly name: string;
  readonly id: string;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const { castShadow, receiveShadow } = opts;
  const R = BELLKEEPER_RIG_SPEC;

  const staffChime = group(
    "hero-staff-chime",
    [buildPartNode("hero-staff-chime-mesh", buildStaffChimeSlots(), false, receiveShadow)],
    { position: [...R.staffChimeOffset], rotationOrder: "ZYX" }
  ).runtime({ id: "hero-staff-chime" });

  const staffRibbon = group(
    "hero-staff-ribbon",
    [buildPartNode("hero-staff-ribbon-mesh", buildStaffRibbonSlots(), false, receiveShadow)],
    { position: [...R.staffRibbonOffset], rotationOrder: "ZYX" }
  ).runtime({ id: "hero-staff-ribbon" });

  const rightArm = group(
    "hero-arm-r",
    [
      buildPartNode("hero-arm-r-mesh", buildBellkeeperRightArmAndStaffSlots(), castShadow, receiveShadow),
      staffChime,
      staffRibbon
    ],
    { position: [...R.rightShoulderOffset], rotationOrder: "ZYX" }
  ).runtime({ id: "hero-arm-r" });

  const leftArm = group(
    "hero-arm-l",
    [buildPartNode("hero-arm-l-mesh", buildBellkeeperLeftArmSlots(), castShadow, receiveShadow)],
    { position: [...R.leftShoulderOffset], rotationOrder: "ZYX" }
  ).runtime({ id: "hero-arm-l" });

  const head = group(
    "hero-head",
    [buildPartNode("hero-head-mesh", buildBellkeeperHeadSlots(), castShadow, receiveShadow)],
    { position: [...R.headOffset], rotationOrder: "ZYX" }
  ).runtime({ id: "hero-head" });

  const cloakTail = group(
    "hero-cloak-tail",
    [buildPartNode("hero-cloak-tail-mesh", buildBellkeeperCloakTailSlots(), castShadow, receiveShadow)],
    { position: [...R.cloakTailOffset], rotationOrder: "ZYX" }
  ).runtime({ id: "hero-cloak-tail" });

  const torso = group(
    "hero-torso",
    [
      buildPartNode("hero-torso-mesh", buildBellkeeperTorsoSlots(), castShadow, receiveShadow),
      cloakTail,
      head,
      leftArm,
      rightArm
    ],
    { position: [0, R.torsoOffsetY, 0], rotationOrder: "ZYX" }
  ).runtime({ id: "hero-torso" });

  const makeLeg = (side: "l" | "r", signX: number) => {
    const foot = group(
      `hero-foot-${side}`,
      [buildPartNode(`hero-foot-${side}-mesh`, buildBellkeeperFootSlots(), false, receiveShadow)],
      { position: [0, -R.shinLen, 0], rotationOrder: "ZYX" }
    ).runtime({ id: `hero-foot-${side}` });

    const shin = group(
      `hero-shin-${side}`,
      [buildPartNode(`hero-shin-${side}-mesh`, buildBellkeeperShinSlots(), castShadow, receiveShadow), foot],
      { position: [0, -R.thighLen, 0], rotationOrder: "ZYX" }
    ).runtime({ id: `hero-shin-${side}` });

    return group(
      `hero-leg-${side}`,
      [buildPartNode(`hero-leg-${side}-mesh`, buildBellkeeperThighSlots(), castShadow, receiveShadow), shin],
      { position: [signX * R.hipHalfWidth, 0, 0], rotationOrder: "ZYX" }
    ).runtime({ id: `hero-leg-${side}` });
  };

  const hips = group(
    "hero-hips",
    [
      buildPartNode("hero-pelvis-mesh", buildBellkeeperPelvisSlots(), castShadow, receiveShadow),
      torso,
      makeLeg("l", 1),
      makeLeg("r", -1)
    ],
    { position: [0, R.hipsRestY, 0], rotationOrder: "ZYX" }
  ).runtime({ id: "hero-hips" });

  return group(opts.name, [hips], { rotationOrder: "ZYX" }).runtime({ id: opts.id });
}

/** Measures the exact static rest-pose vertex Y bounds of the procedural Bellkeeper Wanderer (`minY === 0`, `maxY === 2.9`). */
export function measureBellkeeperRestBounds(): { readonly minY: number; readonly maxY: number; readonly height: number } {
  const R = BELLKEEPER_RIG_SPEC;
  const torsoY = R.hipsRestY + R.torsoOffsetY;
  const shinY = R.hipsRestY - R.thighLen;
  const footY = shinY - R.shinLen;
  const groups: readonly [readonly MultiMatSlot[], number][] = [
    [buildBellkeeperPelvisSlots(), R.hipsRestY],
    [buildBellkeeperTorsoSlots(), torsoY],
    [buildBellkeeperCloakTailSlots(), torsoY + R.cloakTailOffset[1]],
    [buildBellkeeperHeadSlots(), torsoY + R.headOffset[1]],
    [buildBellkeeperLeftArmSlots(), torsoY + R.leftShoulderOffset[1]],
    [buildBellkeeperRightArmAndStaffSlots(), torsoY + R.rightShoulderOffset[1]],
    [buildStaffChimeSlots(), torsoY + R.rightShoulderOffset[1] + R.staffChimeOffset[1]],
    [buildStaffRibbonSlots(), torsoY + R.rightShoulderOffset[1] + R.staffRibbonOffset[1]],
    [buildBellkeeperThighSlots(), R.hipsRestY],
    [buildBellkeeperShinSlots(), shinY],
    [buildBellkeeperFootSlots(), footY]
  ];
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [slots, baseY] of groups) {
    for (const s of slots) {
      const p = s.mesh.positions;
      for (let i = 1; i < p.length; i += 3) {
        const y = p[i]! + baseY;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { minY, maxY, height: maxY - minY };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function solveTwoBoneLegPitch(hipsY: number, soleY: number, soleZ: number, swingFootPitch: number): {
  readonly thighPitch: number;
  readonly kneePitch: number;
  readonly footPitch: number;
} {
  const { thighLen: L1, shinLen: L2, soleOffset } = BELLKEEPER_RIG_SPEC;
  const ankleY = soleY + soleOffset;
  const dy = Math.max(0.25, hipsY - ankleY);
  const dz = soleZ;
  const reachMax = L1 + L2 - 0.002;
  const reachMin = Math.abs(L1 - L2) + 0.02;
  const dist = clamp(Math.hypot(dz, dy), reachMin, reachMax);
  const cosKnee = clamp((dist * dist - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1);
  const kneePitch = Math.acos(cosKnee);
  const phi = Math.atan2(-dz, dy);
  const gamma = Math.atan2(L2 * Math.sin(kneePitch), L1 + L2 * Math.cos(kneePitch));
  const thighPitch = phi - gamma;
  const footPitch = -(thighPitch + kneePitch) + swingFootPitch;
  return { thighPitch, kneePitch, footPitch };
}

function sampleFootStepCurve(
  gait: Gait,
  cycle01: number,
  strikePhase: number
): { readonly soleY: number; readonly soleZ: number; readonly swingPitch: number } {
  if (gait === "Idle") {
    return { soleY: 0, soleZ: strikePhase < 0.3 ? -0.024 : 0.024, swingPitch: 0 };
  }
  const p = (((cycle01 - strikePhase) % 1) + 1) % 1;
  const isRun = gait === "Run";
  const T = CLIP_SECONDS[gait];
  const V = STRIDE_SPEED[gait];
  const stanceFrac = isRun ? 0.3 : 0.5;
  const zHalf = 0.5 * V * (stanceFrac * T);
  if (p <= stanceFrac) {
    const s = p / stanceFrac;
    return { soleY: 0, soleZ: zHalf * (1 - 2 * s), swingPitch: 0 };
  }
  const w = (p - stanceFrac) / (1 - stanceFrac);
  const liftPeak = isRun ? 0.3 : 0.22;
  const pitchAmp = isRun ? 0.28 : 0.18;
  return {
    soleY: liftPeak * Math.pow(Math.max(0, Math.sin(Math.PI * w)), 0.45),
    soleZ: -zHalf * Math.cos(Math.PI * w),
    swingPitch: pitchAmp * Math.sin(Math.PI * 2 * w)
  };
}

/**
 * Pure bounded non-cumulative pose sampler for the articulated Bellkeeper Wanderer.
 * Synchronized with `CLIP_SECONDS`, `STRIDE_SPEED`, and `RIGHT_STRIKE_PHASE`:
 * planted boot soles stay flush at `y = 0` (`minY = 0`) and sweep backward at the exact gait stride speed.
 */
export function sampleBellkeeperRigPose(input: BellkeeperPoseInput): BellkeeperRigPose {
  const R = BELLKEEPER_RIG_SPEC;
  const { gait, phaseSeconds } = input;
  const dur = CLIP_SECONDS[gait];
  const u = (((phaseSeconds / dur) % 1) + 1) % 1;
  const tau = u * Math.PI * 2;
  const windT = input.windTime ?? phaseSeconds;
  const gust = clamp(input.gust ?? 1, 0.5, 2.6);
  const ring = clamp(input.bellRing ?? 0, 0, 1);
  const lookYaw = clamp(input.lookYaw ?? 0, -0.7, 0.7);
  const lookPitch = clamp(input.lookPitch ?? 0, -0.38, 0.38);
  const hop = input.hopPhase ?? "idle";
  const onBoat = input.onBoat === true;

  if (onBoat) {
    const breath = Math.sin(windT * 1.55);
    const leftIk = solveTwoBoneLegPitch(1.25, 0, 0.05, 0);
    const rightIk = solveTwoBoneLegPitch(1.25, 0, -0.05, 0);
    return {
      hipsPos: [0, 1.25, 0],
      hipsRot: [0, 0, 0],
      torsoRot: [0.03 + 0.014 * breath, 0.04 * Math.sin(windT * 0.7), 0.02 * Math.sin(windT * 0.9)],
      headRot: [-0.04 + lookPitch, lookYaw + 0.08 * Math.sin(windT * 0.5), 0],
      cloakTailRot: [0.16 + 0.06 * gust + 0.05 * Math.sin(windT * 2.1), 0.06 * Math.sin(windT * 1.4), 0.04 * Math.cos(windT * 1.7)],
      leftArmRot: [0.08 + 0.02 * breath, 0, 0.08],
      rightArmRot: [-0.22 + 0.02 * breath, -0.05, -0.06],
      staffChimeRot: [0.08 * Math.sin(windT * 2.6), 0, 0.07 * Math.cos(windT * 2.1)],
      staffRibbonRot: [0.22 + 0.08 * gust + 0.09 * Math.sin(windT * 3.1), 0.12 * Math.sin(windT * 2.4), 0.08 * Math.cos(windT * 2.8)],
      leftLegRot: [leftIk.thighPitch, 0, 0],
      leftShinRot: [leftIk.kneePitch, 0, 0],
      leftFootRot: [leftIk.footPitch, 0, 0],
      rightLegRot: [rightIk.thighPitch, 0, 0],
      rightShinRot: [rightIk.kneePitch, 0, 0],
      rightFootRot: [rightIk.footPitch, 0, 0]
    };
  }

  const isIdle = gait === "Idle";
  const isRun = gait === "Run";
  const breath = Math.sin(tau);
  const strikeAngle = (u - RIGHT_STRIKE_PHASE) * Math.PI * 2;
  const hipsY = isIdle
    ? 1.26 + 0.007 * breath
    : isRun
      ? 1.075 + 0.026 * Math.cos(strikeAngle * 2)
      : 1.135 + 0.016 * Math.cos(strikeAngle * 2);

  const rightStep = sampleFootStepCurve(gait, u, RIGHT_STRIKE_PHASE);
  const leftStep = sampleFootStepCurve(gait, u, (RIGHT_STRIKE_PHASE + 0.5) % 1);

  // Graceful mid-air tuck during meadow hops while preserving grounded soles otherwise
  const hopTuck = hop === "air" ? 1 : hop === "takeoff" ? 0.45 : hop === "landing" ? 0.35 : 0;
  const leftSoleY = leftStep.soleY + hopTuck * 0.12;
  const rightSoleY = rightStep.soleY + hopTuck * 0.16;

  const leftIk = solveTwoBoneLegPitch(hipsY, leftSoleY, leftStep.soleZ, leftStep.swingPitch);
  const rightIk = solveTwoBoneLegPitch(hipsY, rightSoleY, rightStep.soleZ, rightStep.swingPitch);

  // Counter-swinging arms & poised shepherd staff + sanctuary bell-ring salute
  const strideSin = Math.sin(strikeAngle);
  const moveAmt = isIdle ? 0 : isRun ? 1 : 0.68;
  const leftArmSwing = isIdle ? 0.03 * breath : -0.44 * moveAmt * strideSin - 0.12 * hopTuck;
  const rightArmBase = isIdle ? -0.26 + 0.025 * breath : -0.34 + 0.24 * moveAmt * strideSin - 0.14 * hopTuck;
  const rightArmSalute = -0.68 * Math.sin(ring * Math.PI);

  const torsoLean = (isIdle ? 0.02 + 0.014 * breath : isRun ? 0.13 : 0.065) - 0.06 * Math.sin(ring * Math.PI);
  const torsoTwist = isIdle ? 0.018 * Math.sin(tau * 0.5) : -0.11 * moveAmt * strideSin;
  const torsoSway = isIdle ? 0.01 * Math.cos(tau) : 0.032 * moveAmt * strideSin;

  const cloakBillow = 0.08 + 0.24 * moveAmt + 0.07 * (gust - 1) + 0.055 * Math.sin(windT * 2.35 + u * Math.PI * 2);
  const chimePendulumX =
    0.16 * moveAmt * Math.cos(strikeAngle * 2) +
    0.06 * gust * Math.sin(windT * 3.2) +
    0.36 * ring * Math.sin(windT * 9.5);
  const chimePendulumZ = 0.07 * gust * Math.cos(windT * 2.7) + 0.22 * ring * Math.cos(windT * 8.2);

  return {
    hipsPos: [0, clamp(hipsY, 0.95, R.hipsRestY), 0],
    hipsRot: [0, 0, 0],
    torsoRot: [torsoLean, torsoTwist, torsoSway],
    headRot: [-torsoLean * 0.55 + lookPitch - 0.14 * Math.sin(ring * Math.PI), -torsoTwist * 0.65 + lookYaw, -torsoSway * 0.5],
    cloakTailRot: [clamp(cloakBillow, 0.02, 0.62), 0.08 * Math.sin(windT * 1.65) - torsoTwist * 0.5, 0.06 * gust * Math.cos(windT * 1.9)],
    leftArmRot: [leftArmSwing, 0.04 * moveAmt * strideSin, 0.09 + 0.08 * hopTuck],
    rightArmRot: [rightArmBase + rightArmSalute, -0.06 + 0.08 * Math.sin(ring * Math.PI), -0.08 - 0.06 * hopTuck],
    staffChimeRot: [clamp(chimePendulumX, -0.65, 0.65), 0, clamp(chimePendulumZ, -0.5, 0.5)],
    staffRibbonRot: [0.24 + 0.22 * moveAmt + 0.1 * gust + 0.12 * Math.sin(windT * 3.8), 0.16 * Math.sin(windT * 2.9), 0.12 * Math.cos(windT * 3.3)],
    leftLegRot: [leftIk.thighPitch, 0, 0],
    leftShinRot: [leftIk.kneePitch, 0, 0],
    leftFootRot: [leftIk.footPitch, 0, 0],
    rightLegRot: [rightIk.thighPitch, 0, 0],
    rightShinRot: [rightIk.kneePitch, 0, 0],
    rightFootRot: [rightIk.footPitch, 0, 0]
  };
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerp3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

/** Smoothly blends two bounded Bellkeeper poses across a gait crossfade (`0 <= t <= 1`). */
export function blendBellkeeperRigPoses(a: BellkeeperRigPose, b: BellkeeperRigPose, t: number): BellkeeperRigPose {
  const s = clamp(t, 0, 1);
  if (s <= 0) return a;
  if (s >= 1) return b;
  return {
    hipsPos: lerp3(a.hipsPos, b.hipsPos, s),
    hipsRot: lerp3(a.hipsRot, b.hipsRot, s),
    torsoRot: lerp3(a.torsoRot, b.torsoRot, s),
    headRot: lerp3(a.headRot, b.headRot, s),
    cloakTailRot: lerp3(a.cloakTailRot, b.cloakTailRot, s),
    leftArmRot: lerp3(a.leftArmRot, b.leftArmRot, s),
    rightArmRot: lerp3(a.rightArmRot, b.rightArmRot, s),
    staffChimeRot: lerp3(a.staffChimeRot, b.staffChimeRot, s),
    staffRibbonRot: lerp3(a.staffRibbonRot, b.staffRibbonRot, s),
    leftLegRot: lerp3(a.leftLegRot, b.leftLegRot, s),
    leftShinRot: lerp3(a.leftShinRot, b.leftShinRot, s),
    leftFootRot: lerp3(a.leftFootRot, b.leftFootRot, s),
    rightLegRot: lerp3(a.rightLegRot, b.rightLegRot, s),
    rightShinRot: lerp3(a.rightShinRot, b.rightShinRot, s),
    rightFootRot: lerp3(a.rightFootRot, b.rightFootRot, s)
  };
}

export interface BellkeeperJointHandle {
  setPosition(x: number, y: number, z: number): unknown;
  setRotation(x: number, y: number, z: number): unknown;
}

/** Writes a `BellkeeperRigPose` onto the live runtime group handles (non-cumulative absolute transforms). */
export function applyBellkeeperRigPose(
  getNode: (id: string) => BellkeeperJointHandle | undefined,
  pose: BellkeeperRigPose
): void {
  const hips = getNode("hero-hips");
  if (!hips) return;
  hips.setPosition(pose.hipsPos[0], pose.hipsPos[1], pose.hipsPos[2]);
  hips.setRotation(pose.hipsRot[0], pose.hipsRot[1], pose.hipsRot[2]);
  const rot = (id: string, r: V3): void => {
    getNode(id)?.setRotation(r[0], r[1], r[2]);
  };
  rot("hero-torso", pose.torsoRot);
  rot("hero-head", pose.headRot);
  rot("hero-cloak-tail", pose.cloakTailRot);
  rot("hero-arm-l", pose.leftArmRot);
  rot("hero-arm-r", pose.rightArmRot);
  rot("hero-staff-chime", pose.staffChimeRot);
  rot("hero-staff-ribbon", pose.staffRibbonRot);
  rot("hero-leg-l", pose.leftLegRot);
  rot("hero-shin-l", pose.leftShinRot);
  rot("hero-foot-l", pose.leftFootRot);
  rot("hero-leg-r", pose.rightLegRot);
  rot("hero-shin-r", pose.rightShinRot);
  rot("hero-foot-r", pose.rightFootRot);
}

function rotateZYX(v: V3, r: V3): V3 {
  const cx = Math.cos(r[0]), sx = Math.sin(r[0]);
  const cy = Math.cos(r[1]), sy = Math.sin(r[1]);
  const cz = Math.cos(r[2]), sz = Math.sin(r[2]);
  const x1 = v[0];
  const y1 = v[1] * cx - v[2] * sx;
  const z1 = v[1] * sx + v[2] * cx;
  const x2 = x1 * cy + z1 * sy;
  const y2 = y1;
  const z2 = -x1 * sy + z1 * cy;
  return [x2 * cz - y2 * sz, x2 * sz + y2 * cz, z2];
}

const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

/** Exact forward-kinematics ankle and toe positions in hero root space for a `BellkeeperRigPose`. */
export function computeBellkeeperFootWorld(pose: BellkeeperRigPose): {
  readonly left: V3;
  readonly right: V3;
  readonly toeLeft: V3;
  readonly toeRight: V3;
} {
  const R = BELLKEEPER_RIG_SPEC;
  const legFk = (signX: number, legRot: V3, shinRot: V3, footRot: V3): { readonly ankle: V3; readonly toe: V3 } => {
    const hipLocal: V3 = [signX * R.hipHalfWidth, 0, 0];
    const kneeFromHip = rotateZYX([0, -R.thighLen, 0], legRot);
    const ankleFromKnee = rotateZYX(rotateZYX([0, -R.shinLen, 0], shinRot), legRot);
    const toeInFoot = rotateZYX([...R.toeFromAnkle], footRot);
    const toeFromAnkle = rotateZYX(rotateZYX(toeInFoot, shinRot), legRot);
    const ankleInHips = add3(hipLocal, add3(kneeFromHip, ankleFromKnee));
    const toeInHips = add3(ankleInHips, toeFromAnkle);
    return {
      ankle: add3(pose.hipsPos, rotateZYX(ankleInHips, pose.hipsRot)),
      toe: add3(pose.hipsPos, rotateZYX(toeInHips, pose.hipsRot))
    };
  };
  const L = legFk(1, pose.leftLegRot, pose.leftShinRot, pose.leftFootRot);
  const Rt = legFk(-1, pose.rightLegRot, pose.rightShinRot, pose.rightFootRot);
  return { left: L.ankle, right: Rt.ankle, toeLeft: L.toe, toeRight: Rt.toe };
}

/** Exact forward-kinematics position of the Bellkeeper's staff-holding right hand in hero root space. */
export function computeBellkeeperRightHandLocal(pose: BellkeeperRigPose): V3 {
  const R = BELLKEEPER_RIG_SPEC;
  const gripInArm = rotateZYX([...R.rightHandGripOffset], pose.rightArmRot);
  const inTorso = add3([...R.rightShoulderOffset], gripInArm);
  const inHips = add3([0, R.torsoOffsetY, 0], rotateZYX(inTorso, pose.torsoRot));
  return add3(pose.hipsPos, rotateZYX(inHips, pose.hipsRot));
}

/**
 * Sculpted Studio-Ghibli Highland Villager (`minY = 0.000`, ~2.32 m pastoral scale) across 3 distinct regional silhouettes:
 * - `v = 0` (Meadow Shepherdess): pleated pastoral skirt, woven linen apron, saffron shoulder shawl, knotted cloth kerchief & side braids.
 * - `v = 1` (Highland Miller / Artisan): belted indigo traveler's coat over striding breeches, saffron mantle, crossbody satchel, greeting wave & soft wool beret.
 * - `v = 2` (Sanctuary Keeper): layered indigo-and-linen skirt, olive-sage hooded capelet, braided hair bun & draped linen cowl.
 */
export function createHighlandVillagerNode(opts: {
  readonly name: string;
  readonly position: V3;
  readonly yaw: number;
  readonly variant: number;
  readonly castShadow: boolean;
  readonly receiveShadow: boolean;
}): AuraNodeBuilder<AuraGroupNode> {
  const v = ((opts.variant % 3) + 3) % 3;
  const slots = memoSlots(`ww:villager:v4:${v}`, () => {
    const out: MultiMatSlot[] = [];
    const shawlMat = v === 0 ? MAT.CLOAK_SAFFRON : v === 1 ? MAT.CLOAK_SAFFRON : MAT.CLOAK_SAGE;
    const tunicMat = v === 0 ? MAT.TUNIC_SLATE : v === 1 ? MAT.CLOAK_INDIGO : MAT.CLOAK_INDIGO;
    const trimMat = v === 0 ? MAT.SILK_ACCENT : v === 1 ? MAT.LINEN_CLOTH : MAT.LINEN_CLOTH;
    const isTrouserFolk = v === 1;

    // 1. Grounded worn-leather villager boots (`minY = 0.000` exact) + wrapped calves / striding breeches
    for (const side of [-1, 1] as const) {
      const sx = side * 0.132;
      const strideZ = side < 0 ? 0.025 : -0.02;
      const bootSole = snapRawMeshMinY(
        loftSectionsMesh(
          [
            [[-0.068, 0, -0.078], [0.068, 0, -0.078], [0.074, 0, 0.148], [0, 0, 0.172], [-0.074, 0, 0.148]],
            [[-0.07, 0.028, -0.076], [0.07, 0.028, -0.076], [0.076, 0.03, 0.15], [0, 0.034, 0.175], [-0.076, 0.03, 0.15]]
          ],
          true,
          false
        ),
        0
      );
      out.push(slot(bootSole, MAT.EYE_INK, { pos: [sx, 0, strideZ] }));

      const bootVamp = deformMesh(
        taubinSmoothMesh(
          subdivideSmoothMesh(
            loftSectionsMesh(
              [
                [[-0.068, 0.024, -0.074], [0.068, 0.024, -0.074], [0.074, 0.028, 0.148], [0, 0.038, 0.172], [-0.074, 0.028, 0.148]],
                [[-0.066, 0.098, -0.068], [0.066, 0.098, -0.068], [0.07, 0.108, 0.102], [0, 0.116, 0.124], [-0.07, 0.108, 0.102]],
                [[-0.064, 0.185, -0.062], [0.064, 0.185, -0.062], [0.066, 0.188, 0.068], [0, 0.192, 0.076], [-0.066, 0.188, 0.068]],
                [[-0.068, 0.25, -0.064], [0.068, 0.25, -0.064], [0.068, 0.25, 0.066], [0, 0.252, 0.072], [-0.068, 0.25, 0.066]]
              ],
              true,
              true
            ),
            1,
            0.5
          ),
          4,
          0.46,
          -0.48
        ),
        ([x, y, z]) => [x, Math.max(0.002, y), z]
      );
      out.push(slot(bakeMeshCavityAO(bootVamp, 0.24), MAT.LEATHER_SUPPLE, { pos: [sx, 0, strideZ] }));

      const bootCuff = sculptDrapedGarmentMesh(
        [
          { y: 0.2, rx: 0.078, rz: 0.08, z: 0.002, folds: 5, foldAmp: 0.012, superellipseN: 2.1 },
          { y: 0.245, rx: 0.086, rz: 0.088, z: 0.004, folds: 5, foldAmp: 0.014, superellipseN: 2.1 },
          { y: 0.278, rx: 0.072, rz: 0.074, z: 0.002, folds: 5, foldAmp: 0.008, superellipseN: 2.05 }
        ],
        { ringPoints: 18, capEnds: false, smoothPasses: 3 }
      );
      out.push(slot(bakeMeshCavityAO(bootCuff, 0.22), MAT.OAK_DARK, { pos: [sx, 0, strideZ] }));

      if (isTrouserFolk) {
        const legTrouser = taubinSmoothMesh(
          subdivideSmoothMesh(
            sculptAnatomicalLimbMesh(
              [
                { pos: [sx, 0.24, strideZ], rx: 0.07, rz: 0.074 },
                { pos: [sx * 1.02, 0.56, strideZ * 0.6 - 0.01], rx: 0.088, rz: 0.094 },
                { pos: [sx * 0.98, 0.84, strideZ * 0.25 + 0.008], rx: 0.1, rz: 0.106 },
                { pos: [sx * 0.88, 1.08, 0], rx: 0.108, rz: 0.112 }
              ],
              { ringPoints: 16, capEnds: true, muscleBiasZ: -0.01, peakT: 0.52 }
            ),
            1,
            0.46
          ),
          3,
          0.44,
          -0.46
        );
        out.push(slot(bakeMeshCavityAO(legTrouser, 0.24), MAT.TUNIC_SLATE));
      } else {
        const calf = taubinSmoothMesh(
          subdivideSmoothMesh(
            sculptAnatomicalLimbMesh(
              [
                { pos: [sx, 0.24, strideZ], rx: 0.066, rz: 0.07 },
                { pos: [sx, 0.48, strideZ * 0.5 - 0.01], rx: 0.08, rz: 0.086 },
                { pos: [sx * 0.95, 0.78, 0], rx: 0.086, rz: 0.09 }
              ],
              { ringPoints: 14, capEnds: true, muscleBiasZ: -0.01, peakT: 0.48 }
            ),
            1,
            0.46
          ),
          3,
          0.44,
          -0.46
        );
        out.push(slot(bakeMeshCavityAO(calf, 0.24), MAT.LINEN_CLOTH));
      }
    }

    // 2. Draped Ghibli pastoral garments (`sculptDrapedGarmentMesh` + `taubinSmoothMesh`): zero rigid cones
    if (isTrouserFolk) {
      // Knee-length belted wool traveler coat (`y = 0.72 .. 1.51`) with flared pleated skirt & linen collar
      const coat = taubinSmoothMesh(
        sculptDrapedGarmentMesh(
          [
            { y: 0.72, rx: 0.295, rz: 0.235, z: -0.014, folds: 9, foldAmp: 0.028, superellipseN: 2.12 },
            { y: 0.92, rx: 0.245, rz: 0.195, z: -0.006, folds: 9, foldAmp: 0.02, superellipseN: 2.15 },
            { y: 1.11, rx: 0.205, rz: 0.168, z: 0, folds: 7, foldAmp: 0.01, superellipseN: 2.2 },
            { y: 1.31, rx: 0.232, rz: 0.184, z: 0.008, folds: 6, foldAmp: 0.01, superellipseN: 2.25 },
            { y: 1.46, rx: 0.192, rz: 0.148, z: 0.006, folds: 5, foldAmp: 0.006, superellipseN: 2.2 },
            { y: 1.51, rx: 0.105, rz: 0.095, z: 0.004, folds: 4, foldAmp: 0.004, superellipseN: 2.1 }
          ],
          { ringPoints: 28, capEnds: true, smoothPasses: 4 }
        ),
        3,
        0.45,
        -0.47
      );
      out.push(slot(bakeMeshCavityAO(paintFabricGradient(coat, 0.72, 1.51, 0.08), 0.25), tunicMat));

      // Crossbody leather artisan satchel (`analyticNormals: true` preserved)
      const strapPts = catmullRomSpline3(
        [[-0.15, 1.48, 0.03], [0.02, 1.28, 0.185], [0.21, 1.02, 0.08], [0.12, 1.24, -0.175], [-0.15, 1.48, -0.03]],
        6
      );
      out.push(slot(tubeSweepMesh(strapPts.map(([x, y, z]) => [x, y, z, 0.017] as V4), 8, false), MAT.OAK_DARK));
      const pouch = sculptOrganicSdfMesh({
        boundsMin: [-0.09, -0.13, -0.14],
        boundsMax: [0.09, 0.13, 0.14],
        resolution: [22, 24, 24],
        taubinIterations: 7,
        projectToIso: 0.94,
        evaluate: (x, y, z) =>
          sminPoly(
            sdfEllipsoid([x, y, z], [0, -0.01, 0], [0.062, 0.096, 0.108]),
            sdfEllipsoid([x, y, z], [-0.01, 0.04, 0], [0.058, 0.068, 0.102]),
            0.035
          )
      });
      out.push(slot(bakeMeshCavityAO(pouch, 0.24), MAT.LEATHER_SUPPLE, { pos: [0.225, 0.96, 0.05], rot: [0.06, 0.18, -0.12] }));
    } else {
      // Layered linen underskirt hem (`v = 2`) + softly pleated ankle/calf-length pastoral dress & fitted bodice
      if (v === 2) {
        const underSkirt = taubinSmoothMesh(
          sculptDrapedGarmentMesh(
            [
              { y: 0.34, rx: 0.375, rz: 0.305, z: -0.018, folds: 12, foldAmp: 0.026, superellipseN: 2.1 },
              { y: 0.52, rx: 0.335, rz: 0.272, z: -0.01, folds: 12, foldAmp: 0.02, superellipseN: 2.12 },
              { y: 0.72, rx: 0.27, rz: 0.22, z: 0, folds: 10, foldAmp: 0.012, superellipseN: 2.15 }
            ],
            { ringPoints: 28, capEnds: true, smoothPasses: 4 }
          ),
          3,
          0.45,
          -0.47
        );
        out.push(slot(bakeMeshCavityAO(paintFabricGradient(underSkirt, 0.34, 0.72, 0.07), 0.24), MAT.LINEN_CLOTH));
      }

      const skirtBottomY = v === 0 ? 0.44 : 0.42;
      const pastoralDress = taubinSmoothMesh(
        sculptDrapedGarmentMesh(
          [
            { y: skirtBottomY, rx: 0.36, rz: 0.295, z: -0.016, folds: 11, foldAmp: 0.032, superellipseN: 2.1 },
            { y: 0.68, rx: 0.318, rz: 0.258, z: -0.01, folds: 11, foldAmp: 0.024, superellipseN: 2.12 },
            { y: 0.92, rx: 0.252, rz: 0.205, z: -0.004, folds: 9, foldAmp: 0.015, superellipseN: 2.18 },
            { y: 1.12, rx: 0.198, rz: 0.162, z: 0.004, folds: 7, foldAmp: 0.008, superellipseN: 2.22 },
            { y: 1.31, rx: 0.224, rz: 0.182, z: 0.012, folds: 6, foldAmp: 0.01, superellipseN: 2.25 },
            { y: 1.46, rx: 0.185, rz: 0.145, z: 0.008, folds: 5, foldAmp: 0.006, superellipseN: 2.2 },
            { y: 1.51, rx: 0.102, rz: 0.094, z: 0.004, folds: 4, foldAmp: 0.004, superellipseN: 2.1 }
          ],
          { ringPoints: 28, capEnds: true, smoothPasses: 4 }
        ),
        3,
        0.45,
        -0.47
      );
      out.push(slot(bakeMeshCavityAO(paintFabricGradient(pastoralDress, skirtBottomY, 1.51, 0.08), 0.25), tunicMat));

      // Draped front linen apron (`v = 0`)
      if (v === 0) {
        const apronPanel = taubinSmoothMesh(
          subdivideSmoothMesh(
            loftSectionsMesh(
              [
                [[-0.17, 0.52, 0.252], [-0.06, 0.5, 0.285], [0.06, 0.5, 0.285], [0.17, 0.52, 0.252], [0.15, 0.52, 0.232], [-0.15, 0.52, 0.232]],
                [[-0.155, 0.82, 0.212], [-0.055, 0.815, 0.242], [0.055, 0.815, 0.242], [0.155, 0.82, 0.212], [0.138, 0.82, 0.194], [-0.138, 0.82, 0.194]],
                [[-0.125, 1.1, 0.162], [0, 1.1, 0.182], [0.125, 1.1, 0.162], [0.11, 1.1, 0.146], [-0.11, 1.1, 0.146], [-0.12, 1.1, 0.154]]
              ],
              true,
              true
            ),
            1,
            0.48
          ),
          3,
          0.45,
          -0.47
        );
        out.push(slot(bakeMeshCavityAO(apronPanel, 0.22), MAT.LINEN_CLOTH));
      }
    }

    // Softly pleated shoulder shawl / traveler mantle (`sculptDrapedGarmentMesh` + `taubinSmoothMesh`)
    const shawlCapelet = taubinSmoothMesh(
      sculptDrapedGarmentMesh(
        [
          { y: 1.16, rx: 0.305, rz: 0.245, z: -0.012, folds: 9, foldAmp: 0.028, superellipseN: 2.12 },
          { y: 1.31, rx: 0.268, rz: 0.212, z: -0.004, folds: 9, foldAmp: 0.022, superellipseN: 2.15 },
          { y: 1.44, rx: 0.218, rz: 0.172, z: 0.004, folds: 7, foldAmp: 0.014, superellipseN: 2.2 },
          { y: 1.525, rx: 0.132, rz: 0.118, z: 0.006, folds: 6, foldAmp: 0.008, superellipseN: 2.15 }
        ],
        { ringPoints: 28, capEnds: true, smoothPasses: 4 }
      ),
      3,
      0.45,
      -0.47
    );
    out.push(slot(bakeMeshCavityAO(paintFabricGradient(shawlCapelet, 1.15, 1.53, 0.08), 0.25), shawlMat));

    // Cinched supple leather waist belt, brass clasp & warm glowing hip lantern
    const beltMesh = sculptDrapedGarmentMesh(
      [
        { y: 1.085, rx: 0.208, rz: 0.17, z: 0.004, folds: 4, foldAmp: 0.005, superellipseN: 2.25 },
        { y: 1.12, rx: 0.216, rz: 0.176, z: 0.004, folds: 4, foldAmp: 0.005, superellipseN: 2.25 },
        { y: 1.155, rx: 0.206, rz: 0.168, z: 0.004, folds: 4, foldAmp: 0.005, superellipseN: 2.25 }
      ],
      { ringPoints: 22, capEnds: false, smoothPasses: 2 }
    );
    out.push(slot(bakeMeshCavityAO(beltMesh, 0.2), MAT.LEATHER_SUPPLE));
    out.push(slot(bevelBoxMesh(0.066, 0.056, 0.026, 0.008), MAT.BRASS_POLISHED, { pos: [0, 1.12, 0.18] }));
    out.push(slot(latheMesh([[0, -0.075], [0.048, -0.065], [0.052, -0.038], [0.038, -0.032]], 14), MAT.BRASS_POLISHED, { pos: [-0.225, 1.02, 0.05] }));
    out.push(slot(latheMesh([[0.038, 0.032], [0.06, 0.042], [0.036, 0.076], [0, 0.09]], 14), MAT.BRASS_POLISHED, { pos: [-0.225, 1.02, 0.05] }));
    out.push(slot(icosphereSmoothMesh(0.042, 1), MAT.HEARTH_EMISSIVE, { pos: [-0.225, 1.02, 0.05], scale: [0.95, 1.2, 0.95] }));

    // 3. Anatomical arms & cuffed sleeves (`sculptAnatomicalLimbMesh` + `taubinSmoothMesh`), with `v = 1` waving warmly
    for (const sx of [-1, 1] as const) {
      const waving = v === 1 && sx === 1;
      const armStations = waving
        ? [
            { pos: [sx * 0.22, 1.43, 0.01] as V3, rx: 0.076, rz: 0.074 },
            { pos: [sx * 0.31, 1.38, 0.08] as V3, rx: 0.072, rz: 0.07 },
            { pos: [sx * 0.36, 1.56, 0.15] as V3, rx: 0.064, rz: 0.062 },
            { pos: [sx * 0.34, 1.71, 0.18] as V3, rx: 0.052, rz: 0.05 }
          ]
        : [
            { pos: [sx * 0.22, 1.43, 0.01] as V3, rx: 0.076, rz: 0.074 },
            { pos: [sx * 0.275, 1.23, 0.065] as V3, rx: 0.072, rz: 0.07 },
            { pos: [sx * 0.205, 1.08, 0.165] as V3, rx: 0.058, rz: 0.056 }
          ];
      const sleeveMesh = taubinSmoothMesh(
        subdivideSmoothMesh(
          sculptAnatomicalLimbMesh(armStations, { ringPoints: 14, capEnds: true, muscleBiasZ: 0.008, peakT: 0.45 }),
          1,
          0.46
        ),
        3,
        0.44,
        -0.46
      );
      out.push(slot(bakeMeshCavityAO(sleeveMesh, 0.24), v === 1 ? tunicMat : MAT.LINEN_CLOTH));

      const handPos: V3 = waving ? [sx * 0.335, 1.755, 0.19] : [sx * 0.182, 1.055, 0.192];
      const handMesh = taubinSmoothMesh(
        transformMesh(icosphereSmoothMesh(0.05, 1), {
          pos: handPos,
          rot: waving ? [-0.2, 0, -0.25] : [0.2, sx * -0.2, 0],
          scale: [0.82, 1.08, 0.96]
        }),
        2,
        0.42,
        -0.44
      );
      out.push(slot(bakeMeshCavityAO(handMesh, 0.2), MAT.SKIN_SERENE));
    }

    // 4. Sculpted Ghibli head (`sculptStylizedHeadMesh`), neck, cupped ears, expressive eyes & varied hair/headwear (`sculptCurvedHairLockMesh`)
    const neckMesh = taubinSmoothMesh(
      sculptAnatomicalLimbMesh(
        [
          { pos: [0, 1.48, 0.005], rx: 0.068, rz: 0.066 },
          { pos: [0, 1.58, 0.01], rx: 0.06, rz: 0.058 },
          { pos: [0, 1.66, 0.012], rx: 0.064, rz: 0.062 }
        ],
        { ringPoints: 14, capEnds: true }
      ),
      2,
      0.42,
      -0.44
    );
    out.push(slot(bakeMeshCavityAO(neckMesh, 0.22), MAT.SKIN_SERENE));

    const head = paintMeshColors(
      transformMesh(
        sculptStylizedHeadMesh(0.162, {
          jawTaper: v === 1 ? 0.19 : 0.23,
          cheekFullness: 0.15,
          noseBridge: 0.17,
          browRidge: v === 1 ? 0.09 : 0.06,
          subdivisions: 2,
          seed: 31 + v
        }),
        { pos: [0, 1.725, 0.016], scale: [0.96, 1.03, 0.97] }
      ),
      (pos): V3 => {
        const dL = Math.hypot((pos[0] + 0.086) / 0.048, (pos[1] - 1.7) / 0.036, (pos[2] - 0.138) / 0.048);
        const dR = Math.hypot((pos[0] - 0.086) / 0.048, (pos[1] - 1.7) / 0.036, (pos[2] - 0.138) / 0.048);
        const blush = Math.pow(Math.max(0, 1 - Math.min(dL, dR)), 1.5) * 0.34;
        return [1, 0.95 - blush * 0.26, 0.93 - blush * 0.28];
      }
    );
    out.push(slot(bakeMeshCavityAO(head, 0.24), MAT.SKIN_SERENE));

    for (const sx of [-1, 1] as const) {
      out.push(slot(icosphereSmoothMesh(0.03, 1), MAT.SKIN_SERENE, { pos: [sx * 0.152, 1.72, 0.008], scale: [0.46, 0.95, 0.72] }));
      out.push(slot(icosphereSmoothMesh(0.028, 1), MAT.LIMEWASH, { pos: [sx * 0.056, 1.732, 0.154], scale: [1.02, 1.14, 0.5] }));
      out.push(slot(icosphereSmoothMesh(0.0155, 1), MAT.EYE_INK, { pos: [sx * 0.056, 1.73, 0.167], scale: [0.9, 1.1, 0.45] }));
      out.push(slot(icosphereSmoothMesh(0.0062, 1), MAT.LIMEWASH, { pos: [sx * 0.056 - sx * 0.007, 1.74, 0.174], scale: [1, 1, 0.45] }));

      // Curved bangs & cheek-framing hair locks (`sculptCurvedHairLockMesh`)
      const bangLock = sculptCurvedHairLockMesh({
        root: [sx * 0.03, 1.855, 0.125],
        mid: [sx * 0.095, 1.805, 0.155],
        tip: [sx * 0.135, 1.735, 0.118],
        width: 0.052,
        thickness: 0.026
      });
      out.push(slot(bakeMeshCavityAO(bangLock, 0.22), MAT.OAK_DARK));

      const sideLock = sculptCurvedHairLockMesh({
        root: [sx * 0.138, 1.8, 0.04],
        mid: [sx * 0.168, 1.675, 0.038],
        tip: v === 0 ? [sx * 0.148, 1.505, 0.068] : [sx * 0.145, 1.585, 0.02],
        width: 0.048,
        thickness: 0.03
      });
      out.push(slot(bakeMeshCavityAO(sideLock, 0.22), MAT.OAK_DARK));
    }

    // Hair crown volume
    out.push(
      slot(
        bakeMeshCavityAO(
          taubinSmoothMesh(
            transformMesh(icosphereSmoothMesh(0.168, 2), { pos: [0, 1.76, -0.018], scale: [0.99, 0.94, 1.02] }),
            2,
            0.42,
            -0.44
          ),
          0.22
        ),
        MAT.OAK_DARK
      )
    );

    // Distinct pastoral headwear per villager (draped cloth kerchief, soft wool beret, or soft linen hood cowl — zero rigid witch-cones!)
    if (v === 0) {
      const kerchief = sculptDrapedGarmentMesh(
        [
          { y: 1.755, rx: 0.172, rz: 0.186, z: -0.022, folds: 7, foldAmp: 0.02, superellipseN: 2.1 },
          { y: 1.835, rx: 0.178, rz: 0.192, z: -0.026, folds: 7, foldAmp: 0.016, superellipseN: 2.12 },
          { y: 1.905, rx: 0.132, rz: 0.148, z: -0.034, folds: 6, foldAmp: 0.01, superellipseN: 2.1 },
          { y: 1.938, rx: 0.056, rz: 0.066, z: -0.042, folds: 4, foldAmp: 0.005, superellipseN: 2.05 }
        ],
        { ringPoints: 22, capEnds: true, smoothPasses: 4 }
      );
      out.push(slot(bakeMeshCavityAO(kerchief, 0.22), trimMat));
      for (const sx of [-1, 1] as const) {
        const tieTail = sculptCurvedHairLockMesh({
          root: [sx * 0.045, 1.735, -0.175],
          mid: [sx * 0.095, 1.645, -0.215],
          tip: [sx * 0.125, 1.535, -0.195],
          width: 0.046,
          thickness: 0.018
        });
        out.push(slot(bakeMeshCavityAO(tieTail, 0.2), trimMat));
      }
    } else if (v === 1) {
      // Soft slouched wool highland beret / tam cap tilted jauntily
      const beret = sculptDrapedGarmentMesh(
        [
          { y: 1.815, rx: 0.168, rz: 0.176, z: -0.01, folds: 6, foldAmp: 0.01, superellipseN: 2.1 },
          { y: 1.865, rx: 0.228, rz: 0.224, z: -0.015, folds: 8, foldAmp: 0.022, superellipseN: 2.12 },
          { y: 1.925, rx: 0.185, rz: 0.188, z: -0.02, folds: 8, foldAmp: 0.016, superellipseN: 2.1 },
          { y: 1.958, rx: 0.065, rz: 0.068, z: -0.022, folds: 5, foldAmp: 0.008, superellipseN: 2.05 }
        ],
        { ringPoints: 22, capEnds: true, smoothPasses: 4 }
      );
      out.push(slot(bakeMeshCavityAO(beret, 0.22), MAT.CLOAK_SAFFRON, { pos: [0.018, 0, 0], rot: [-0.08, 0, -0.14] }));
    } else {
      // Braided back hair bun + soft draped linen sanctuary hood resting gently around the crown
      out.push(
        slot(
          bakeMeshCavityAO(icosphereSmoothMesh(0.072, 2), 0.22),
          MAT.OAK_DARK,
          { pos: [0, 1.745, -0.175], scale: [1.05, 0.92, 0.95] }
        )
      );
      const softCowl = sculptDrapedGarmentMesh(
        [
          { y: 1.54, rx: 0.195, rz: 0.205, z: -0.025, folds: 8, foldAmp: 0.024, superellipseN: 2.12 },
          { y: 1.72, rx: 0.198, rz: 0.212, z: -0.032, folds: 8, foldAmp: 0.02, superellipseN: 2.15 },
          { y: 1.865, rx: 0.175, rz: 0.198, z: -0.028, folds: 7, foldAmp: 0.014, superellipseN: 2.12 },
          { y: 1.948, rx: 0.088, rz: 0.118, z: -0.048, folds: 5, foldAmp: 0.008, superellipseN: 2.05 }
        ],
        { ringPoints: 24, capEnds: true, smoothPasses: 4 }
      );
      out.push(slot(bakeMeshCavityAO(softCowl, 0.24), trimMat));
    }
    return out;
  });

  return assembleMultiMaterialNode(opts.name, slots, getHighlandMaterials(), {
    position: opts.position,
    rotation: [0, opts.yaw, 0],
    castShadow: opts.castShadow,
    receiveShadow: opts.receiveShadow
  });
}

/** Floating Studio-Ghibli Sanctuary Wind Spirit (`createFiligreeWispNode` sibling) hovering near shrines & ancient trees. */
export function createSanctuaryWindSpiritNode(opts: {
  readonly name: string;
  readonly position: V3;
  readonly yaw: number;
  readonly scale?: number;
}): AuraNodeBuilder<AuraGroupNode> {
  const s = opts.scale ?? 1;
  return createFiligreeWispNode({ name: opts.name, id: opts.name })
    .position(opts.position[0], opts.position[1], opts.position[2])
    .rotate(0, opts.yaw, 0)
    .scale(s);
}

export function mountProceduralStaticScenery(
  builder: SceneBuilder,
  sc: Scenery,
  flags: { bell: boolean; bellModel?: boolean; cottage: boolean; trees: boolean; stones: boolean; shrubs: boolean },
  castShadow: boolean,
  receiveShadow: boolean,
  bellPoseOf: (tower: { x: number; y: number; z: number; h?: number }) => { position: [number, number, number]; scale: number },
  collectBotanicalIds?: string[]
): void {
  const specs = getFloraSpecs();
  const batchMats = getInstFloraMats();
  if (flags.cottage) {
    sc.placements.cottages.forEach((p, i) => {
      builder.add((IDOL_MODELS
        ? idolCottageNode(`cottage-${i}`, [p.x, p.y, p.z], p.yaw, p.s, i, castShadow, receiveShadow)
        : null) ?? createHighlandCottageNode({ name: `cottage-${i}`, position: [p.x, p.y, p.z], yaw: p.yaw, scale: p.s, variant: i, castShadow, receiveShadow }));
    });
    const millY = terrainHeight(STRUCTURES.windmill.x, STRUCTURES.windmill.z) - 0.2;
    const millAt: V3 = [STRUCTURES.windmill.x, millY, STRUCTURES.windmill.z];
    builder.add((IDOL_MODELS
      ? idolWindmillNode("windmill-tower", millAt, castShadow, receiveShadow)
      : null) ?? createWindmillTowerNode({ name: "windmill-tower", position: millAt, castShadow, receiveShadow }));
    const bridgeAt: V3 = [-4.0, terrainHeight(-4.0, -6.54) - 0.16, -6.54];
    builder.add((IDOL_MODELS
      ? idolStaticNode("bkBridge", { name: "packhorse-bridge", position: bridgeAt, yaw: Math.PI * 0.5 - 0.06, axis: 0, size: IDOL_FIT.bridgeLength, lift: -0.22, castShadow: false, receiveShadow })
      : null) ?? createPackhorseBridgeNode({ name: "packhorse-bridge", position: bridgeAt, yaw: Math.PI * 0.5 - 0.06, castShadow: false, receiveShadow }));
    const shrineAt: V3 = [SHRINE_SPOT[0], terrainHeight(SHRINE_SPOT[0], SHRINE_SPOT[1]) - 0.05, SHRINE_SPOT[1]];
    builder.add((IDOL_MODELS
      ? idolStaticNode("bkShrine", { name: "wayside-shrine", position: shrineAt, yaw: SHRINE_SPOT[2], axis: 1, size: IDOL_FIT.shrineHeight, castShadow: false, receiveShadow, ground: true })
      : null) ?? createWaysideShrineNode({ name: "wayside-shrine", position: shrineAt, yaw: SHRINE_SPOT[2], castShadow: false, receiveShadow }));

    // Pastoral Studio-Ghibli Highland Villagers & Sanctuary Wind Spirits welcoming the Bellkeeper along the meadow path
    // on the path verges, never in the walk (decor-layout.ts; they collide in colliders.ts)
    const villagerSpots = VILLAGER_SPOTS;
    villagerSpots.forEach((vp, idx) => {
      builder.add((IDOL_MODELS
        ? idolVillagerNode(`village-folk-${idx}`, [vp.x, terrainHeight(vp.x, vp.z), vp.z], vp.yaw, idx, castShadow, receiveShadow)
        : null) ?? createHighlandVillagerNode({
          name: `village-folk-${idx}`,
          position: [vp.x, terrainHeight(vp.x, vp.z), vp.z],
          yaw: vp.yaw,
          variant: idx,
          castShadow,
          receiveShadow
        })
      );
    });
    const spiritSpots: readonly { readonly x: number; readonly z: number; readonly lift: number; readonly yaw: number; readonly scale: number }[] = [
      { x: 22.7, z: 7.1, lift: 1.48, yaw: -0.35, scale: 0.95 },
      { x: -22.6, z: 1.5, lift: 1.58, yaw: 0.62, scale: 1.05 },
      { x: -2.9, z: -5.5, lift: 1.38, yaw: -0.8, scale: 0.88 }
    ];
    spiritSpots.forEach((sp, idx) => {
      builder.add(
        createSanctuaryWindSpiritNode({
          name: `wind-spirit-${idx}`,
          position: [sp.x, terrainHeight(sp.x, sp.z) + sp.lift, sp.z],
          yaw: sp.yaw,
          scale: sp.scale
        })
      );
    });

    // Instanced village split-rail & picket fences (collapses meadow fence segments into 1 draw call; castShadow: false)
    const fenceXfs: AuraTransformSpec[] = [];
    for (let x = -18; x < -7; x += 4) {
      fenceXfs.push({ position: [x, terrainHeight(x, -4) - 0.03, -4], rotation: [0, 0, 0], scale: [1.02, 1, 1] });
    }
    for (let x = 25; x < 42; x += 4) {
      fenceXfs.push({ position: [x, terrainHeight(x, 7) - 0.03, 7], rotation: [0, 0, 0], scale: [0.96, 1, 1] });
    }
    builder.add(instances.custom(specs.fenceBay, { name: "village-fences", material: batchMats.fenceWood, transforms: fenceXfs, castShadow: false, receiveShadow }));

    // Instanced dry-stone walls (collapses stone wall spans into 1 draw call; castShadow: false)
    const wallXfs: AuraTransformSpec[] = [
      { position: [-14, terrainHeight(-14, -4.45) - 0.04, -4.45], rotation: [0, 0, 0], scale: [11.4 / 6, 1, 1] },
      { position: [33, terrainHeight(33, 7.45) - 0.04, 7.45], rotation: [0, 0, 0], scale: [18.8 / 6, 1, 1] }
    ];
    builder.add(instances.custom(specs.dryStoneBay, { name: "village-drystone-walls", material: batchMats.stone, transforms: wallXfs, castShadow: false, receiveShadow }));

    // Instanced wayside & jetty lanterns (castShadow: false on lantern trinkets)
    const deckY = SEA_LEVEL + 0.82;
    const lanternXfs: AuraTransformSpec[] = [
      { position: [JETTY_LANTERN[0], deckY, JETTY_LANTERN[1]], rotation: [0, JETTY_LANTERN[2], 0], scale: [1, 1, 1] },
      ...PATH_LANTERNS.map(([lx, lz, yaw]): AuraTransformSpec => ({ position: [lx, terrainHeight(lx, lz) - 0.04, lz], rotation: [0, yaw, 0], scale: [1, 1, 1] }))
    ];
    const idolLanterns = IDOL_MODELS ? idolLanternPosts(lanternXfs, receiveShadow) : null;
    if (idolLanterns) builder.add(idolLanterns);
    else {
      builder.add(instances.custom(specs.lanternPost, { name: "village-lantern-posts", material: batchMats.iron, transforms: lanternXfs, castShadow: false, receiveShadow }));
      builder.add(instances.custom(specs.lanternBrass, { name: "village-lantern-brass", material: batchMats.brass, transforms: lanternXfs, castShadow: false, receiveShadow }));
      builder.add(instances.custom(specs.lanternEmber, { name: "village-lantern-embers", material: batchMats.ember, transforms: lanternXfs, castShadow: false, receiveShadow: false }));
      builder.add(instances.custom(specs.lanternPane, { name: "village-lantern-glass", material: getMullionGlassMat(), transforms: lanternXfs, castShadow: false, receiveShadow }));
    }
  }
  if (flags.bell) {
    sc.placements.bell.forEach((p) => {
      builder.add((IDOL_MODELS
        ? idolStaticNode("bkBelfry", { name: "belltower", position: [p.x, p.y, p.z], axis: 1, size: IDOL_FIT.belfryHeight * ((p.h ?? 4.6) / 4.6), planScale: 0.76, castShadow, receiveShadow, ground: true, keepTop: true })
        : null) ?? createBellShrineBelfryNode({ name: "belltower", position: [p.x, p.y, p.z], height: p.h, castShadow, receiveShadow }));
    });
  }
  if (flags.bellModel) {
    sc.placements.bell.slice(0, 1).forEach((p) => {
      const pose = bellPoseOf(p);
      builder.add((IDOL_MODELS
        ? idolBellNode("belltower-bell", "bell-model", pose.position, castShadow, receiveShadow)
        : null) ?? createSanctuaryBellNode({ name: "belltower-bell", id: "bell-model", position: pose.position, castShadow, receiveShadow }));
    });
  }
  if (flags.trees) {
    const oakAt: V3 = [-25, terrainHeight(-25, 0) - 0.2, 0];
    builder.add((IDOL_MODELS
      ? idolStaticNode("bkOak", { name: "grand-ancient-oak", position: oakAt, axis: 1, size: IDOL_FIT.oakHeight, castShadow, receiveShadow, ground: true })
      : null) ?? createGrandAncientOakNode({ name: "grand-ancient-oak", position: oakAt, castShadow, receiveShadow }));
    addProceduralFloraBatches(builder, sc, castShadow, receiveShadow, collectBotanicalIds);
  } else if (flags.shrubs) {
    addProceduralFloraBatches(builder, { ...sc, placements: { ...sc.placements, pines: [], oaks: [] } }, false, receiveShadow, collectBotanicalIds);
  }
  if (flags.stones) {
    const stoneXfs: AuraTransformSpec[] = [
      ...sc.placements.stones.map((p) => ({ position: [p.x, p.y, p.z] as V3, rotation: [0, p.yaw, 0] as V3, scale: [p.s, p.s, p.s] as V3 })),
      { position: [43.5, terrainHeight(43.5, 7.4) - 0.06, 7.4], rotation: [0, -0.42, 0], scale: [0.78, 0.78, 0.78] }
    ];
    builder.add(instances.custom(specs.stoneCairn, { name: "village-standing-stones", material: batchMats.stone, transforms: stoneXfs, castShadow: false, receiveShadow }));
    builder.add(instances.custom(specs.stoneRune, { name: "village-stone-runes", material: batchMats.rune, transforms: stoneXfs, castShadow: false, receiveShadow: false }));
  }
}

export function mountProceduralAnimatedActors(
  builder: SceneBuilder,
  flags: { letter: boolean; kite?: boolean; wisp: boolean; boat: boolean; hero?: boolean },
  letterCount: number,
  castShadow: boolean,
  receiveShadow: boolean
): void {
  if (flags.hero) {
    const R = BELLKEEPER_RIG_SPEC;
    const idolHero = IDOL_MODELS
      ? createIdolBellkeeperNode({
        name: "hero", id: "hero", castShadow, receiveShadow,
        staff: buildPartNode("hero-staff-shaft", buildBellkeeperStaffSlots(), false, receiveShadow) as unknown as AuraNodeBuilder<AuraSceneNode>,
        chime: buildPartNode("hero-staff-chime-mesh", buildStaffChimeSlots(), false, receiveShadow) as unknown as AuraNodeBuilder<AuraSceneNode>,
        ribbon: buildPartNode("hero-staff-ribbon-mesh", buildStaffRibbonSlots(), false, receiveShadow) as unknown as AuraNodeBuilder<AuraSceneNode>,
        chimeOffset: [...R.staffChimeOffset], ribbonOffset: [...R.staffRibbonOffset]
      })
      : null;
    // 5.7.0 parent-local nested rig: `hero-idol` and `hero-staff` both mount under `hero`
    if (idolHero) { builder.add(idolHero.group); }
    else builder.add(createBellkeeperWandererNode({ name: "hero", id: "hero", castShadow, receiveShadow }));
  }
  if (flags.letter) {
    for (let i = 0; i < letterCount; i += 1) {
      builder.add(createSealedLetterNode({ name: `letter-${i}`, id: `letter-${i}`, receiveShadow }));
    }
  }
  if (flags.kite) {
    builder.add(
      group("kite", [
        model(MESHY_ASSETS.bkKite, {
          name: "kite-meshy",
          targetHeight: 1.45,
          role: "setDressing",
          castShadow: false,
          receiveShadow: false
        }).position(0, -0.72, 0)
      ]).runtime({ id: "kite" })
    );
  } else if (flags.wisp) {
    builder.add(createFiligreeWispNode({ name: "wisp", id: "wisp" }));
  }
  if (flags.boat) {
    builder.add((IDOL_MODELS ? idolBoatNode("boat", "boat", false, receiveShadow) : null) ?? createClinkerRowboatNode({ name: "boat", id: "boat", castShadow: false, receiveShadow }));
  }
}
