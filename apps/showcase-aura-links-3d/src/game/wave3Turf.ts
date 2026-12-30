/**
 * Postcard Golf (Aura Links 3D) 6.4 botanical vegetation, interactive fescue turf & living coastal sky:
 * - Multi-seed, species-accurate procedural botanical trees (`world.tree`) using `built.materials.bark` &
 *   `built.materials.leaves` (paired GLSL ES 3.00 + WGSL SDF alpha-cutout leaf sprays, backlit golden SSS,
 *   grooved mossy bark, and dappled `castShadow: true` shadows) for both corridor & perimeter stands.
 * - Distant silhouetted horizon ridge pine/woodland stands perched along the outer headland crests.
 * - Touch-reactive 9,000-blade GPU multi-tone golden-olive coastal fescue/marram tufts (`world.interactiveGrass`)
 *   framing bunkers, rough, green collars, and dunes, reacting live to rolling golf-ball `stamp(x, z, ...)` trails.
 * - Soaring coastal seabirds / gulls (1 instanced GPU-animated draw) gliding high above the links horizon.
 */
import {
  geometry,
  instances,
  material,
  texture,
  world,
  type AuraCustomGeometrySpec,
  type AuraMaterialSpec,
  type AuraNodeBuilder,
  type AuraSceneNode,
  type AuraTransformSpec
} from "@aura3d/engine";
import {
  WGSL_CLIP,
  WGSL_ENVIRONMENT_FOG,
  WGSL_MATH,
  WGSL_NOISE,
  wgslStage
} from "../../../showcase-port-shared/wgsl-twins";
import { groundUnder, treeIsBroadleaf } from "./idolArt";
import type { HorizonRidgeTreeSpot } from "./horizon";
import { COURSE_LOOKS, anglesToPosition } from "./lighting";
import { renderSunElevationDeg } from "./lookRig";
import { clubhouseSpot, type CourseTreeSpot } from "./treeSpots";
import type { CourseId, CourseSpec, HoleSpec, HoleTerrain, Vec3 } from "./types";

/* ------------------------------------------------------------------ *
 *  Course-matched lighting helpers for botanical trees & GPU turf     *
 * ------------------------------------------------------------------ */

type TreeSpecies = "oak" | "pine" | "aspen" | "ash" | "mangrove" | "palm" | "bush";
type TreeSeason = "spring" | "summer" | "autumn" | "winter";

interface CourseBotanicalLighting {
  readonly sunDirection: readonly [number, number, number];
  readonly sunColor: readonly [number, number, number];
  readonly skyColor: readonly [number, number, number];
  readonly windStrength: number;
}

function botanicalLightingFor(courseId: CourseId, reducedMotion: boolean, distantHaze = false): CourseBotanicalLighting {
  const row = COURSE_LOOKS[courseId];
  const sunRaw = anglesToPosition(renderSunElevationDeg(row), row.sun.azimuthDeg, 1);
  const sunLen = Math.hypot(sunRaw[0], sunRaw[1], sunRaw[2]) || 1;
  const sunDirection: readonly [number, number, number] = [sunRaw[0] / sunLen, sunRaw[1] / sunLen, sunRaw[2] / sunLen];
  let sunColor: [number, number, number];
  let skyColor: [number, number, number];
  let windStrength = 0.28;

  switch (courseId) {
    case "stAuroras":
      sunColor = [1.4, 1.2, 0.88];
      skyColor = [0.64, 0.82, 1.08];
      windStrength = 0.34;
      break;
    case "mapleHollow":
      sunColor = [1.34, 0.96, 0.62];
      skyColor = [0.58, 0.72, 0.92];
      windStrength = 0.2;
      break;
    case "cloudTerrace":
      sunColor = [1.18, 1.15, 1.08];
      skyColor = [0.44, 0.74, 1.1];
      windStrength = 0.36;
      break;
    case "neonBay":
      sunColor = [0.92, 0.88, 0.8];
      skyColor = [0.16, 0.28, 0.54];
      windStrength = 0.24;
      break;
    case "cinderRim":
      sunColor = [1.28, 0.76, 0.44];
      skyColor = [0.46, 0.36, 0.42];
      windStrength = 0.26;
      break;
    default:
      sunColor = [1.05, 0.96, 0.8];
      skyColor = [0.56, 0.74, 0.96];
      windStrength = 0.24;
      break;
  }

  if (distantHaze) {
    // Cool atmospheric aerial-perspective shift for distant horizon ridge silhouettes
    const hazeTint: [number, number, number] = courseId === "mapleHollow" ? [0.56, 0.66, 0.72] : [0.46, 0.66, 0.88];
    sunColor = [
      sunColor[0] * 0.55 + hazeTint[0] * 0.45,
      sunColor[1] * 0.55 + hazeTint[1] * 0.45,
      sunColor[2] * 0.55 + hazeTint[2] * 0.45
    ];
    skyColor = [
      skyColor[0] * 0.62 + hazeTint[0] * 0.38,
      skyColor[1] * 0.62 + hazeTint[1] * 0.38,
      skyColor[2] * 0.62 + hazeTint[2] * 0.38
    ];
  }

  return {
    sunDirection,
    sunColor,
    skyColor,
    windStrength: reducedMotion ? 0 : windStrength
  };
}

interface CachedBotanicalTree {
  readonly trunk: AuraCustomGeometrySpec;
  readonly leaves: AuraCustomGeometrySpec;
  readonly barkMat: AuraMaterialSpec;
  readonly leafMat: AuraMaterialSpec;
  readonly height: number;
}

const BOTANICAL_TREE_CACHE = new Map<string, CachedBotanicalTree>();

/**
 * Flash safety (WCAG 2.3.1): sunlight on the leaves of a course, as a share of the sun on its trunks. On St Auroras the chase camera flies
 * low over the crowns; their sunlit leaves were over twice as bright as the gaps and the turf, and flickered past up to six times a second.
 */
export const LEAF_SUN: Partial<Record<CourseId, number>> = { stAuroras: 0.6 };

/** The same leaf material with its sunlight scaled. Only a uniform changes, so it needs no other shader program. */
function softerLeafSun(material: AuraMaterialSpec, share: number): AuraMaterialSpec {
  const custom = material.custom, sun = custom?.uniforms?.u_sunColor;
  if (!custom || share === 1 || typeof sun !== "object" || !("type" in sun) || sun.type !== "vec3") return material;
  const [r, g, b] = sun.value as readonly [number, number, number];
  return { ...material, custom: { ...custom, uniforms: { ...custom.uniforms, u_sunColor: { type: "vec3", value: [r * share, g * share, b * share] } } } };
}

function cachedBotanicalTree(
  courseId: CourseId,
  species: TreeSpecies,
  season: TreeSeason,
  seed: number,
  reducedMotion: boolean,
  castShadow: boolean,
  distantHaze = false,
  age = 1.0
): CachedBotanicalTree {
  const key = `${courseId}:${species}:${season}:${seed}:${age.toFixed(2)}:${reducedMotion ? 0 : 1}:${castShadow ? 1 : 0}:${distantHaze ? 1 : 0}`;
  let entry = BOTANICAL_TREE_CACHE.get(key);
  if (!entry) {
    const light = botanicalLightingFor(courseId, reducedMotion, distantHaze);
    const built = world.tree({
      species,
      season,
      age,
      wind: reducedMotion ? false : light.windStrength,
      seed,
      castShadow,
      materialOptions: {
        sunDirection: light.sunDirection,
        sunColor: light.sunColor,
        skyColor: light.skyColor,
        windStrength: light.windStrength,
        castShadow
      }
    });
    const { trunk, leaves } = built.geometry;
    entry = {
      trunk: geometry.define({
        positions: trunk.positions,
        normals: trunk.normals,
        uvs: trunk.uvs,
        colors: trunk.colors,
        indices: trunk.indices
      }),
      leaves: geometry.define({
        positions: leaves.positions,
        normals: leaves.normals,
        uvs: leaves.uvs,
        colors: leaves.colors,
        indices: leaves.indices
      }),
      barkMat: built.materials.bark,
      leafMat: softerLeafSun(built.materials.leaves, distantHaze ? 1 : LEAF_SUN[courseId] ?? 1),
      height: Math.max(1.2, built.geometry.bounds.height)
    };
    BOTANICAL_TREE_CACHE.set(key, entry);
  }
  return entry;
}

function hashDet(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function isGrassyTheme(theme: CourseSpec["dressing"]["theme"]): boolean {
  return theme === "dunes" || theme === "parkland" || theme === "alpine" || theme === "nightCity";
}

/* ------------------------------------------------------------------ *
 *  Corridor botanical trees (replaces jagged low-poly conifers/cards) *
 * ------------------------------------------------------------------ */

interface TreeTemplateSpec {
  readonly key: string;
  readonly species: TreeSpecies;
  readonly season: TreeSeason;
  readonly seed: number;
  readonly age?: number;
}

function corridorTemplateFor(theme: CourseSpec["dressing"]["theme"], spotIndex: number, isBroadleaf: boolean): TreeTemplateSpec {
  if (theme === "parkland") {
    if (!isBroadleaf) return { key: "park-pine", species: "pine", season: "autumn", seed: 137 };
    const slot = spotIndex % 4;
    if (slot === 0) return { key: "park-oak-a", species: "oak", season: "autumn", seed: 503 };
    if (slot === 1) return { key: "park-ash-a", species: "ash", season: "autumn", seed: 607 };
    if (slot === 2) return { key: "park-aspen-a", species: "aspen", season: "autumn", seed: 709 };
    return { key: "park-oak-b", species: "oak", season: "autumn", seed: 521 };
  }
  if (theme === "alpine") {
    const slot = spotIndex % 3;
    if (slot === 0) return { key: "alp-pine-frost", species: "pine", season: "winter", seed: 811 };
    if (slot === 1) return { key: "alp-pine-deep", species: "pine", season: "summer", seed: 823 };
    return { key: "alp-aspen", species: "aspen", season: "summer", seed: 829 };
  }
  if (theme === "nightCity") {
    if (!isBroadleaf) {
      return spotIndex % 2 === 0
        ? { key: "bay-palm-a", species: "palm", season: "summer", seed: 907 }
        : { key: "bay-palm-b", species: "palm", season: "summer", seed: 919 };
    }
    return spotIndex % 2 === 0
      ? { key: "bay-oak", species: "oak", season: "summer", seed: 941 }
      : { key: "bay-pine", species: "pine", season: "summer", seed: 929 };
  }
  // dunes (St. Auroras Links): windswept maritime Scottish pines & gnarled coastal oaks
  if (isBroadleaf) {
    return spotIndex % 4 === 0
      ? { key: "dunes-oak-a", species: "oak", season: "summer", seed: 211 }
      : { key: "dunes-oak-b", species: "oak", season: "summer", seed: 317 };
  }
  return spotIndex % 4 === 1
    ? { key: "dunes-pine-a", species: "pine", season: "summer", seed: 109 }
    : { key: "dunes-pine-b", species: "pine", season: "summer", seed: 419 };
}

/**
 * Multi-seed botanical `world.tree` corridor tree batches using `built.materials.bark` & `built.materials.leaves`
 * with dappled `castShadow: true, receiveShadow: true` shadows. Each trunk + leaves batch shares exact `[x, z]`
 * transforms matching `treeSpots` so `registerTreeBatches` handles shot sight-line clearance cleanly via `setInstances`.
 */
export function buildBotanicalCorridorTreeBatches(
  course: CourseSpec,
  terrain: HoleTerrain,
  trees: readonly CourseTreeSpot[],
  reducedMotion: boolean
): AuraNodeBuilder<AuraSceneNode>[] {
  const theme = course.dressing.theme;
  if (!isGrassyTheme(theme) || trees.length === 0) return [];

  const buckets = new Map<string, { spec: TreeTemplateSpec; transforms: AuraTransformSpec[] }>();

  trees.forEach((tr, i) => {
    const isBroadleaf = treeIsBroadleaf(theme, i);
    const tpl = corridorTemplateFor(theme, i, isBroadleaf);
    const built = cachedBotanicalTree(course.id, tpl.species, tpl.season, tpl.seed, reducedMotion, true, false, tpl.age ?? 1.0);
    // Scale the botanical tree cleanly to the spot's target world height so colliders & silhouettes align
    const s = Math.max(0.65, Math.min(1.85, tr.h / built.height));
    const widthBoost = theme === "dunes" && tpl.species === "oak" ? 1.08 : 1.0;
    const heightMod = theme === "dunes" && tpl.species === "oak" ? 0.94 : 1.0;
    const lean = theme === "dunes" ? 0.055 : 0.02;
    const y = groundUnder(terrain.height, tr.x, tr.z, 0.9 * s) - 0.18;

    let bucket = buckets.get(tpl.key);
    if (!bucket) {
      bucket = { spec: tpl, transforms: [] };
      buckets.set(tpl.key, bucket);
    }
    bucket.transforms.push({
      position: [tr.x, y, tr.z],
      rotation: [Math.sin(tr.yaw) * lean, tr.yaw, Math.cos(tr.yaw) * lean],
      scale: [s * widthBoost, s * heightMod, s * widthBoost]
    });
  });

  const nodes: AuraNodeBuilder<AuraSceneNode>[] = [];
  for (const { spec, transforms } of buckets.values()) {
    if (transforms.length === 0) continue;
    const built = cachedBotanicalTree(course.id, spec.species, spec.season, spec.seed, reducedMotion, true, false, spec.age ?? 1.0);
    nodes.push(
      instances.custom(built.trunk, {
        name: `botanical-corridor-${spec.key}-trunk`,
        transforms,
        material: built.barkMat,
        castShadow: true,
        receiveShadow: true
      }),
      instances.custom(built.leaves, {
        name: `botanical-corridor-${spec.key}-leaves`,
        transforms,
        material: built.leafMat,
        castShadow: true,
        receiveShadow: true
      })
    );
  }
  return nodes;
}

/* ------------------------------------------------------------------ *
 *  Perimeter botanical trees & coastal shrubs (`castShadow: true`)    *
 * ------------------------------------------------------------------ */

/**
 * Multi-seed procedural botanical perimeter trees (`world.tree`) using `built.materials.bark` & `built.materials.leaves`
 * with dappled `castShadow: true, receiveShadow: true` framing the outer rough boundary, clubhouse & dunes.
 */
export function buildCoursePerimeterTreeNodes(
  course: CourseSpec,
  hole: HoleSpec,
  terrain: HoleTerrain,
  reducedMotion: boolean
): readonly AuraNodeBuilder<AuraSceneNode>[] {
  const theme = course.dressing.theme;
  if (!isGrassyTheme(theme)) return [];

  const buckets = new Map<string, { spec: TreeTemplateSpec; transforms: AuraTransformSpec[] }>();
  const push = (spec: TreeTemplateSpec, tf: AuraTransformSpec) => {
    let b = buckets.get(spec.key);
    if (!b) {
      b = { spec, transforms: [] };
      buckets.set(spec.key, b);
    }
    b.transforms.push(tf);
  };

  const path = hole.layout.path;
  const fairHalf = hole.layout.fairwayWidth * 0.5;
  const [tx, , tz] = terrain.tee;
  const [cx, , cz] = terrain.cup;
  const club = clubhouseSpot(course, hole, terrain);

  const primaryA: TreeTemplateSpec =
    theme === "parkland"
      ? { key: "perim-park-oak", species: "oak", season: "autumn", seed: 733 }
      : theme === "alpine"
        ? { key: "perim-alp-pine-w", species: "pine", season: "winter", seed: 701 }
        : theme === "nightCity"
          ? { key: "perim-bay-palm", species: "palm", season: "summer", seed: 751 }
          : { key: "perim-dunes-pine", species: "pine", season: "summer", seed: 701 };

  const primaryB: TreeTemplateSpec =
    theme === "parkland"
      ? { key: "perim-park-aspen", species: "aspen", season: "autumn", seed: 743 }
      : theme === "alpine"
        ? { key: "perim-alp-pine-s", species: "pine", season: "summer", seed: 719 }
        : theme === "nightCity"
          ? { key: "perim-bay-pine", species: "pine", season: "summer", seed: 757 }
          : { key: "perim-dunes-oak", species: "oak", season: "summer", seed: 733 };

  const secondaryC: TreeTemplateSpec =
    theme === "parkland"
      ? { key: "perim-park-ash", species: "ash", season: "autumn", seed: 761 }
      : theme === "alpine"
        ? { key: "perim-alp-aspen", species: "aspen", season: "summer", seed: 769 }
        : theme === "nightCity"
          ? { key: "perim-bay-oak", species: "oak", season: "summer", seed: 773 }
          : { key: "perim-dunes-pine-b", species: "pine", season: "summer", seed: 787 };

  const shrubSpec: TreeTemplateSpec = {
    key: `perim-${theme}-bush`,
    species: "bush",
    season: theme === "parkland" ? "autumn" : "summer",
    seed: 797,
    age: 1.15
  };

  for (let i = 0; i < 30; i++) {
    const frac = (i + 0.4) / 30;
    const pIdx = Math.min(path.length - 1, Math.floor(frac * path.length));
    const pt = path[pIdx] ?? [0, hole.lengthM * frac];
    const side = i % 2 === 0 ? -1 : 1;
    const lateral = fairHalf + 18 + hashDet(i * 11 + hole.number * 7) * 16;
    const x = Math.max(terrain.bounds.minX + 5, Math.min(terrain.bounds.maxX - 5, pt[0] + side * lateral));
    const z = Math.max(terrain.bounds.minZ + 5, Math.min(terrain.bounds.maxZ - 5, pt[1] + (hashDet(i * 13 + 3) - 0.5) * 12));
    if (Math.hypot(x - tx, z - tz) < 16 || Math.hypot(x - cx, z - cz) < hole.layout.greenRadius + 15) continue;
    if (club && Math.hypot(x - club.x, z - club.z) < 11) continue;
    if (terrain.zone(x, z) !== "rough") continue;

    const sc = 0.9 + hashDet(i * 19 + hole.number) * 0.46;
    const y = groundUnder(terrain.height, x, z, 0.85 * sc) - 0.2;
    const tf: AuraTransformSpec = {
      position: [x, y, z],
      rotation: [0, hashDet(i * 23 + 5) * Math.PI * 2, 0],
      scale: [sc, sc, sc]
    };
    const pick = i % 3;
    push(pick === 0 ? primaryA : pick === 1 ? primaryB : secondaryC, tf);
  }

  // Coastal hedgerow & dune gorse shrubs flanking outer rough slopes & framing clubhouse lawns
  if (theme === "dunes" || theme === "parkland") {
    for (let i = 0; i < 18; i++) {
      const frac = (i + 0.5) / 18;
      const pIdx = Math.min(path.length - 1, Math.floor(frac * path.length));
      const pt = path[pIdx] ?? [0, hole.lengthM * frac];
      const side = i % 2 === 0 ? -1 : 1;
      const lateral = fairHalf + 11 + hashDet(i * 31 + hole.number * 13) * 15;
      const x = Math.max(terrain.bounds.minX + 4, Math.min(terrain.bounds.maxX - 4, pt[0] + side * lateral));
      const z = Math.max(terrain.bounds.minZ + 4, Math.min(terrain.bounds.maxZ - 4, pt[1] + (hashDet(i * 37 + 9) - 0.5) * 10));
      if (Math.hypot(x - tx, z - tz) < 12 || Math.hypot(x - cx, z - cz) < hole.layout.greenRadius + 9) continue;
      if (club && Math.hypot(x - club.x, z - club.z) < 8) continue;
      if (terrain.zone(x, z) !== "rough") continue;
      const sc = 0.85 + hashDet(i * 41 + hole.number) * 0.55;
      const y = groundUnder(terrain.height, x, z, 0.45 * sc) - 0.12;
      push(shrubSpec, {
        position: [x, y, z],
        rotation: [0, hashDet(i * 43 + 7) * Math.PI * 2, 0],
        scale: [sc * 1.15, sc * 0.85, sc * 1.15]
      });
    }
  }

  const out: AuraNodeBuilder<AuraSceneNode>[] = [];
  for (const { spec, transforms } of buckets.values()) {
    if (transforms.length === 0) continue;
    const built = cachedBotanicalTree(course.id, spec.species, spec.season, spec.seed, reducedMotion, true, false, spec.age ?? 1.0);
    out.push(
      instances.custom(built.trunk, {
        name: `${spec.key}-trunk`,
        transforms,
        material: built.barkMat,
        castShadow: true,
        receiveShadow: true
      }),
      instances.custom(built.leaves, {
        name: `${spec.key}-leaves`,
        transforms,
        material: built.leafMat,
        castShadow: true,
        receiveShadow: true
      })
    );
  }
  return out;
}

/* ------------------------------------------------------------------ *
 *  Distant horizon ridge pine & autumn woodland silhouette stands     *
 * ------------------------------------------------------------------ */

export function buildHorizonRidgeTreeNodes(
  course: CourseSpec,
  spots: readonly HorizonRidgeTreeSpot[],
  reducedMotion: boolean
): readonly AuraNodeBuilder<AuraSceneNode>[] {
  if (spots.length === 0) return [];
  const isParkland = course.dressing.theme === "parkland";
  const specA: TreeTemplateSpec = isParkland
    ? { key: "ridge-park-oak", species: "oak", season: "autumn", seed: 1103 }
    : { key: "ridge-dunes-pine-a", species: "pine", season: "summer", seed: 1109 };
  const specB: TreeTemplateSpec = isParkland
    ? { key: "ridge-park-pine", species: "pine", season: "autumn", seed: 1117 }
    : { key: "ridge-dunes-pine-b", species: "pine", season: "summer", seed: 1123 };

  const tfA: AuraTransformSpec[] = [];
  const tfB: AuraTransformSpec[] = [];
  spots.forEach((sp, i) => {
    const tf: AuraTransformSpec = {
      position: [sp.x, sp.y, sp.z],
      rotation: [0, sp.yaw, 0],
      scale: [sp.scale, sp.scale * (0.95 + (i % 3) * 0.12), sp.scale]
    };
    if (sp.variant === 0) tfB.push(tf);
    else tfA.push(tf);
  });

  const out: AuraNodeBuilder<AuraSceneNode>[] = [];
  for (const [spec, transforms] of [[specA, tfA], [specB, tfB]] as const) {
    if (transforms.length === 0) continue;
    const built = cachedBotanicalTree(course.id, spec.species, spec.season, spec.seed, reducedMotion, false, true, 1.05);
    out.push(
      instances.custom(built.trunk, {
        name: `${spec.key}-trunk`,
        transforms,
        material: built.barkMat,
        castShadow: false,
        receiveShadow: false
      }),
      instances.custom(built.leaves, {
        name: `${spec.key}-leaves`,
        transforms,
        material: built.leafMat,
        castShadow: false,
        receiveShadow: false
      })
    );
  }
  return out;
}

/* ------------------------------------------------------------------ *
 *  9,000-blade multi-tone golden-olive coastal fescue/marram GPU turf *
 * ------------------------------------------------------------------ */

const TURF_GRASS_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vTurfWorld;
out vec3 vTurfNormal;
out vec2 vTurfUv;
out float vTurfTrample;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float t = clamp(uv.y, 0.0, 1.0);
  float hash = uv.x;

  vec2 delta = abs(wp.xz - stateExtent.xy);
  float halfExt = stateExtent.z * 0.5;
  vec2 trample = vec2(0.0);
  float cutHeight = 1.0;
  if (delta.x < halfExt && delta.y < halfExt && stateExtent.w > 0.0) {
    vec2 suv = fract(wp.xz * stateExtent.w);
    vec4 st = textureLod(grassState, suv, 0.0);
    trample = clamp((st.rg * 255.0 - 128.0) / 127.0, -1.0, 1.0);
    cutHeight = st.b;
  }

  float trampleMag = min(length(trample), 1.0);
  vec2 windDir = normalize(windParams.xy + vec2(1e-5, 0.0));
  float gustPhase = dot(wp.xz, windDir) * windParams.w - grassTime * (1.85 + windParams.z * 0.9);
  float gust = 0.52 + 0.48 * sin(gustPhase) + 0.24 * sin(gustPhase * 2.12 + wp.x * 0.28);
  float flutter = sin(grassTime * 5.6 + hash * 43.1 + t * 2.4) * 0.045 * windParams.z;
  vec2 windLean = windDir * (windParams.z * gust * 0.25 + flutter) * (1.0 - 0.8 * trampleMag);

  float bendW = t * t;
  vec2 lean = windLean + trample * 0.46;
  wp.x += lean.x * bendW;
  wp.z += lean.y * bendW;
  wp.y -= (trampleMag * 0.22 + (1.0 - cutHeight) * 0.26) * t;

  vTurfWorld = wp.xyz;
  vTurfNormal = normalize(normalMatrix * normal);
  vTurfUv = uv;
  vTurfTrample = trampleMag;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const TURF_GRASS_FRAGMENT_GLSL = /* glsl */ `
in vec3 vTurfWorld;
in vec3 vTurfNormal;
in vec2 vTurfUv;
in float vTurfTrample;
out vec4 outColor;

void main() {
  float t = clamp(vTurfUv.y, 0.0, 1.0);
  float h = vTurfUv.x;
  float goldenPick = smoothstep(0.32, 0.88, fract(h * 13.37));
  float patchVar = 0.88 + 0.24 * sin(vTurfWorld.x * 0.22 + vTurfWorld.z * 0.19);
  vec3 bladeTip = mix(tipColor, goldenTipColor, goldenPick);
  vec3 baseToMid = mix(rootColor, midColor, smoothstep(0.0, 0.52, t));
  vec3 col = mix(baseToMid, bladeTip, smoothstep(0.42, 0.98, t)) * patchVar;

  vec3 N = normalize(vTurfNormal);
  vec3 L = normalize(sunDir);
  vec3 V = normalize(cameraPosition - vTurfWorld);
  float ndotl = abs(dot(N, L)) * 0.58 + 0.42;
  float backlit = pow(max(dot(-L, V), 0.0), 3.0) * t * 0.42;
  float ao = mix(0.38, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.65, vTurfTrample);
  vec3 sss = bladeTip * vec3(1.22, 1.1, 0.56) * backlit * sunColor;
  vec3 lit = (col * (skyColor * 0.36 + sunColor * (0.86 * ndotl)) + sss) * ao;
  outColor = vec4(lit, 1.0);
}`;

const TURF_GRASS_VERTEX_WGSL = /* wgsl */ `/* @aura3d-bindings */
override a3dZeroToOneProjection: bool = false;

struct TurfGrassOut {
  @builtin(position) position: vec4<f32>,
  @location(0) world: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) uv: vec2<f32>,
  @location(3) trample: f32,
};

@vertex
fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(2) a_uv: vec2<f32>
) -> TurfGrassOut {
  var wp = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  let t = clamp(a_uv.y, 0.0, 1.0);
  let hash = a_uv.x;

  let delta = abs(wp.xz - aura.u_stateExtent.xy);
  let halfExt = aura.u_stateExtent.z * 0.5;
  var trample = vec2<f32>(0.0, 0.0);
  var cutHeight: f32 = 1.0;
  if (delta.x < halfExt && delta.y < halfExt && aura.u_stateExtent.w > 0.0) {
    let suv = fract(wp.xz * aura.u_stateExtent.w);
    let st = textureSampleLevel(u_grassStateTexture, u_grassStateSampler, suv, 0.0);
    trample = clamp((st.rg * 255.0 - vec2<f32>(128.0)) / 127.0, vec2<f32>(-1.0), vec2<f32>(1.0));
    cutHeight = st.b;
  }

  let trampleMag = min(length(trample), 1.0);
  let windDir = normalize(aura.u_windParams.xy + vec2<f32>(1e-5, 0.0));
  let gustPhase = dot(wp.xz, windDir) * aura.u_windParams.w - aura.u_grassTime * (1.85 + aura.u_windParams.z * 0.9);
  let gust = 0.52 + 0.48 * sin(gustPhase) + 0.24 * sin(gustPhase * 2.12 + wp.x * 0.28);
  let flutter = sin(aura.u_grassTime * 5.6 + hash * 43.1 + t * 2.4) * 0.045 * aura.u_windParams.z;
  let windLean = windDir * (aura.u_windParams.z * gust * 0.25 + flutter) * (1.0 - 0.8 * trampleMag);

  let bendW = t * t;
  let lean = windLean + trample * 0.46;
  wp = vec4<f32>(
    wp.x + lean.x * bendW,
    wp.y - (trampleMag * 0.22 + (1.0 - cutHeight) * 0.26) * t,
    wp.z + lean.y * bendW,
    1.0
  );

  let clip = aura.u_projectionMatrix * aura.u_viewMatrix * wp;
  var out: TurfGrassOut;
  out.world = wp.xyz;
  out.normal = normalize((aura.u_normalMatrix * vec4<f32>(a_normal, 0.0)).xyz);
  out.uv = a_uv;
  out.trample = trampleMag;
  out.position = vec4<f32>(clip.xy, select(clip.z * 0.5 + clip.w * 0.5, clip.z, a3dZeroToOneProjection), clip.w);
  return out;
}`;

const TURF_GRASS_FRAGMENT_WGSL = /* wgsl */ `/* @aura3d-bindings */
@fragment
fn fs_main(
  @location(0) vTurfWorld: vec3<f32>,
  @location(1) vTurfNormal: vec3<f32>,
  @location(2) vTurfUv: vec2<f32>,
  @location(3) vTurfTrample: f32
) -> @location(0) vec4<f32> {
  let t = clamp(vTurfUv.y, 0.0, 1.0);
  let h = vTurfUv.x;
  let goldenPick = smoothstep(0.32, 0.88, fract(h * 13.37));
  let patchVar = 0.88 + 0.24 * sin(vTurfWorld.x * 0.22 + vTurfWorld.z * 0.19);
  let bladeTip = mix(aura.u_tipColor, aura.u_goldenTipColor, goldenPick);
  let baseToMid = mix(aura.u_rootColor, aura.u_midColor, smoothstep(0.0, 0.52, t));
  let col = mix(baseToMid, bladeTip, smoothstep(0.42, 0.98, t)) * patchVar;

  let N = normalize(vTurfNormal);
  let L = normalize(aura.u_sunDir);
  let V = normalize(aura.u_cameraPosition - vTurfWorld);
  let ndotl = abs(dot(N, L)) * 0.58 + 0.42;
  let backlit = pow(max(dot(-L, V), 1e-4), 3.0) * t * 0.42;
  let ao = mix(0.38, 1.0, smoothstep(0.0, 0.72, t)) * mix(1.0, 0.65, vTurfTrample);
  let sss = bladeTip * vec3<f32>(1.22, 1.1, 0.56) * backlit * aura.u_sunColor;
  let lit = (col * (aura.u_skyColor * 0.36 + aura.u_sunColor * (0.86 * ndotl)) + sss) * ao;
  return vec4<f32>(lit, 1.0);
}`;

function hexLinear(hex: string): [number, number, number] {
  const raw = hex.replace("#", "");
  const n = parseInt(raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw, 16) || 0x4b7838;
  const ch = (shift: number) => {
    const s = ((n >> shift) & 255) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [ch(16), ch(8), ch(0)];
}

export interface CourseInteractiveGrassRuntime {
  readonly nodeId: string;
  readonly node: AuraNodeBuilder<AuraSceneNode>;
  readonly grass: ReturnType<typeof world.interactiveGrass>;
  stampBall(x: number, z: number, vx: number, vz: number, heightAboveGround: number): void;
  update(dt: number, focusX: number, focusZ: number, timeSec: number, handle: { setUniform?(name: string, value: number | readonly number[]): unknown } | null): void;
  /** Frees the state texture. Call it once the node is out of the scene. */
  dispose(): void;
}

/**
 * Lush multi-tone golden-olive coastal fescue & marram tufts (9,000 blades in 1 GPU draw via `world.interactiveGrass`)
 * framing bunkers, rough edges, green collars, and dunes, reacting live to rolling golf-ball `stamp(x, z, ...)` trails.
 */
export function createCourseInteractiveGrass(
  course: CourseSpec,
  hole: HoleSpec,
  terrain: HoleTerrain,
  reducedMotion: boolean
): CourseInteractiveGrassRuntime | null {
  const theme = course.dressing.theme;
  if (!isGrassyTheme(theme)) return null;

  const count = 9000;
  const isDunes = theme === "dunes";
  const grass = world.interactiveGrass({
    id: `links-grass-${course.id}-${hole.number}`,
    count,
    radius: 22,
    bladeHeight: isDunes ? [0.18, 0.44] : [0.14, 0.32],
    wind: reducedMotion ? 0 : isDunes ? 0.52 : 0.38,
    wildflowers: false,
    interactive: true,
    heightAt: (x, z) => terrain.height(x, z)
  });

  const positions = new Float32Array(count * 5 * 3);
  const normals = new Float32Array(count * 5 * 3);
  const uvs = new Float32Array(count * 5 * 2);
  const indices = new Uint32Array(count * 9);

  const path = hole.layout.path;
  const fairHalf = hole.layout.fairwayWidth * 0.5;
  const [tx, , tz] = terrain.tee;
  const [cupX, , cupZ] = terrain.cup;
  const bunkers = hole.layout.bunkers;

  let placed = 0;
  let attempt = 0;

  const emitBlade = (cx: number, cz: number, idx: number, taller: boolean) => {
    if (placed >= count) return;
    if (cx < terrain.bounds.minX + 2 || cx > terrain.bounds.maxX - 2 || cz < terrain.bounds.minZ + 2 || cz > terrain.bounds.maxZ - 2) return;
    if (Math.hypot(cx - tx, cz - tz) < 7.5) return;
    if (terrain.zone(cx, cz) !== "rough") return;

    const gy = terrain.height(cx, cz);
    const yaw = hashDet(idx * 13 + 5) * Math.PI * 2;
    const hHash = hashDet(idx * 17 + 6);
    const heightBase = isDunes ? (taller ? 0.24 : 0.17) : (taller ? 0.18 : 0.13);
    const heightSpan = isDunes ? (taller ? 0.24 : 0.18) : (taller ? 0.16 : 0.13);
    const height = heightBase + hHash * heightSpan;
    const halfW = 0.028 + hashDet(idx * 19 + 7) * 0.018;
    const curve = 0.045 + hashDet(idx * 23 + 8) * 0.075;
    const rightX = Math.cos(yaw);
    const rightZ = Math.sin(yaw);
    const leanX = -rightZ * curve;
    const leanZ = rightX * curve;
    const nLen = Math.hypot(-rightZ, 0.55, rightX) || 1;
    const nx = -rightZ / nLen;
    const ny = 0.55 / nLen;
    const nz = rightX / nLen;

    const vBase = placed * 5;
    const pOff = vBase * 3;
    const uOff = vBase * 2;
    const iOff = placed * 9;

    positions[pOff] = cx - rightX * halfW;
    positions[pOff + 1] = gy - 0.025;
    positions[pOff + 2] = cz - rightZ * halfW;

    positions[pOff + 3] = cx + rightX * halfW;
    positions[pOff + 4] = gy - 0.025;
    positions[pOff + 5] = cz + rightZ * halfW;

    positions[pOff + 6] = cx - rightX * (halfW * 0.56) + leanX * 0.38;
    positions[pOff + 7] = gy + height * 0.52;
    positions[pOff + 8] = cz - rightZ * (halfW * 0.56) + leanZ * 0.38;

    positions[pOff + 9] = cx + rightX * (halfW * 0.56) + leanX * 0.38;
    positions[pOff + 10] = gy + height * 0.52;
    positions[pOff + 11] = cz + rightZ * (halfW * 0.56) + leanZ * 0.38;

    positions[pOff + 12] = cx + leanX;
    positions[pOff + 13] = gy + height;
    positions[pOff + 14] = cz + leanZ;

    for (let k = 0; k < 5; k++) {
      normals[pOff + k * 3] = nx;
      normals[pOff + k * 3 + 1] = ny;
      normals[pOff + k * 3 + 2] = nz;
    }

    uvs[uOff] = hHash; uvs[uOff + 1] = 0;
    uvs[uOff + 2] = hHash; uvs[uOff + 3] = 0;
    uvs[uOff + 4] = hHash; uvs[uOff + 5] = 0.52;
    uvs[uOff + 6] = hHash; uvs[uOff + 7] = 0.52;
    uvs[uOff + 8] = hHash; uvs[uOff + 9] = 1.0;

    indices[iOff] = vBase; indices[iOff + 1] = vBase + 1; indices[iOff + 2] = vBase + 2;
    indices[iOff + 3] = vBase + 1; indices[iOff + 4] = vBase + 3; indices[iOff + 5] = vBase + 2;
    indices[iOff + 6] = vBase + 2; indices[iOff + 7] = vBase + 3; indices[iOff + 8] = vBase + 4;
    placed++;
  };

  // Band 1 (~1,800 blades): lush coastal fescue / marram tufts hugging every bunker rim & green collar
  const bunkerTarget = Math.min(1800, bunkers.length * 360);
  for (let bi = 0; bi < bunkers.length && placed < bunkerTarget; bi++) {
    const b = bunkers[bi]!;
    const tuftsPerBunker = Math.floor(bunkerTarget / Math.max(1, bunkers.length) / 4);
    for (let t = 0; t < tuftsPerBunker && placed < bunkerTarget; t++) {
      const idx = bi * 997 + t * 13 + hole.number * 31;
      const ang = hashDet(idx * 3 + 1) * Math.PI * 2;
      const rad = b.radius + 0.65 + hashDet(idx * 5 + 2) * 3.8;
      const rootX = b.center[0] + Math.cos(ang) * rad;
      const rootZ = b.center[1] + Math.sin(ang) * rad;
      for (let k = 0; k < 4 && placed < bunkerTarget; k++) {
        const subA = (k / 4) * Math.PI * 2 + hashDet(idx + k * 7) * 0.9;
        const subR = 0.04 + hashDet(idx + k * 11) * 0.14;
        emitBlade(rootX + Math.cos(subA) * subR, rootZ + Math.sin(subA) * subR, idx * 5 + k, true);
      }
    }
  }

  // Band 2 (~1,400 blades): rough collar framing the putting green & clubhouse lawn edge
  const greenTarget = placed + 1400;
  for (let t = 0; t < 480 && placed < greenTarget; t++) {
    const idx = 50000 + t * 17 + hole.number * 43;
    const ang = hashDet(idx * 3 + 1) * Math.PI * 2;
    const rad = hole.layout.greenRadius + 4.4 + hashDet(idx * 5 + 2) * 9.5;
    const rootX = cupX + Math.cos(ang) * rad;
    const rootZ = cupZ + Math.sin(ang) * rad;
    for (let k = 0; k < 4 && placed < greenTarget; k++) {
      const subA = (k / 4) * Math.PI * 2 + hashDet(idx + k * 7);
      const subR = 0.05 + hashDet(idx + k * 11) * 0.18;
      emitBlade(rootX + Math.cos(subA) * subR, rootZ + Math.sin(subA) * subR, idx * 4 + k, false);
    }
  }

  // Band 3 (remaining ~5,800 blades): clustered multi-blade tufts sweeping along both rough flanks & dune ridges
  while (placed < count && attempt < count * 4) {
    const idx = attempt++;
    const pFrac = hashDet(idx * 3 + 1 + hole.number * 17);
    const pIdx = Math.min(path.length - 1, Math.floor(pFrac * path.length));
    const pt = path[pIdx] ?? [0, hole.lengthM * pFrac];
    const side = hashDet(idx * 5 + 2) < 0.5 ? -1 : 1;
    const spread = fairHalf * 0.82 + Math.sqrt(hashDet(idx * 7 + 3)) * 22;
    const rootX = pt[0] + side * spread;
    const rootZ = pt[1] + (hashDet(idx * 11 + 4) - 0.5) * 28;
    const tuftBlades = 3 + (idx % 3);
    for (let k = 0; k < tuftBlades && placed < count; k++) {
      const subA = (k / tuftBlades) * Math.PI * 2 + hashDet(idx * 19 + k);
      const subR = 0.04 + hashDet(idx * 23 + k) * 0.18;
      emitBlade(rootX + Math.cos(subA) * subR, rootZ + Math.sin(subA) * subR, idx * 7 + k, spread > fairHalf + 7);
    }
  }

  const bladeSpec = geometry.define({
    positions: placed === count ? positions : positions.subarray(0, placed * 15),
    normals: placed === count ? normals : normals.subarray(0, placed * 15),
    uvs: placed === count ? uvs : uvs.subarray(0, placed * 10),
    indices: placed === count ? indices : indices.subarray(0, placed * 9)
  });

  const stateTex = texture.data({
    data: grass.handle.state.data,
    width: grass.handle.state.resolution,
    height: grass.handle.state.resolution,
    colorSpace: "linear"
  });
  stateTex.wrapS = "repeat";
  stateTex.wrapT = "repeat";
  stateTex.minFilter = "linear";
  stateTex.magFilter = "linear";

  const light = botanicalLightingFor(course.id, reducedMotion, false);
  const baseRough = hexLinear(course.palette.rough);
  const rootCol: [number, number, number] = [baseRough[0] * 0.48, baseRough[1] * 0.54, baseRough[2] * 0.4];
  const midCol: [number, number, number] = isDunes
    ? hexLinear("#567d3c")
    : theme === "parkland"
      ? hexLinear("#467536")
      : theme === "alpine"
        ? hexLinear("#578242")
        : hexLinear("#235e46");
  const tipCol: [number, number, number] = isDunes
    ? hexLinear("#8ea04c")
    : theme === "parkland"
      ? hexLinear("#769640")
      : theme === "alpine"
        ? hexLinear("#84a855")
        : hexLinear("#368a62");
  const goldenTipCol: [number, number, number] = isDunes
    ? hexLinear("#dfc678")
    : theme === "parkland"
      ? hexLinear("#d4994e")
      : theme === "alpine"
        ? hexLinear("#b4be74")
        : hexLinear("#48b89a");

  const nodeId = "course-interactive-grass";
  const node = geometry
    .custom(bladeSpec, {
      name: nodeId,
      castShadow: false,
      receiveShadow: false,
      material: material.custom({
        glsl: { vertex: TURF_GRASS_VERTEX_GLSL, fragment: TURF_GRASS_FRAGMENT_GLSL },
        wgsl: { vertex: TURF_GRASS_VERTEX_WGSL, fragment: TURF_GRASS_FRAGMENT_WGSL },
        uniforms: {
          grassState: { type: "texture2d", value: stateTex },
          stateExtent: { type: "vec4", value: [...grass.handle.state.packUniforms()] },
          windParams: { type: "vec4", value: [0.92, 0.38, reducedMotion ? 0 : isDunes ? 0.52 : 0.38, 0.14] },
          grassTime: { type: "f32", value: 0 },
          rootColor: { type: "color3", value: rootCol },
          midColor: { type: "color3", value: midCol },
          tipColor: { type: "color3", value: tipCol },
          goldenTipColor: { type: "color3", value: goldenTipCol },
          sunDir: { type: "vec3", value: [...light.sunDirection] },
          sunColor: { type: "color3", value: [...light.sunColor] },
          skyColor: { type: "color3", value: [...light.skyColor] }
        },
        side: "double"
      })
    })
    .runtime({ id: nodeId });

  return {
    nodeId,
    node,
    grass,
    stampBall(x, z, vx, vz, heightAboveGround) {
      if (heightAboveGround > 0.45) return;
      const spd = Math.hypot(vx, vz);
      const dirX = spd > 1e-3 ? vx / spd : 0;
      const dirZ = spd > 1e-3 ? vz / spd : 0;
      const strength = Math.max(0.45, Math.min(1.0, 0.45 + spd * 0.08));
      grass.stamp(x, z, 0.78, dirX, dirZ, strength);
    },
    update(dt, focusX, focusZ, timeSec, handle) {
      grass.step(Math.max(0, Math.min(0.1, dt)), [focusX, focusZ]);
      if (grass.handle.state.consumeDirtyRect() !== null) {
        stateTex.needsUpdate = true;
      }
      handle?.setUniform?.("grassTime", timeSec);
      handle?.setUniform?.("stateExtent", [...grass.handle.state.packUniforms()]);
    },
    dispose() { stateTex.dispose(); }
  };
}

/* ------------------------------------------------------------------ *
 *  Soaring coastal seabirds / gulls (1 instanced GPU-animated draw)   *
 * ------------------------------------------------------------------ */

let cachedGullGeometry: AuraCustomGeometrySpec | null = null;

function gullGeometrySpec(): AuraCustomGeometrySpec {
  if (cachedGullGeometry) return cachedGullGeometry;
  // Sculpted low-poly gull with swept arched wings (+X/-X = wingspan 1.15m, +Z = beak forward, -Z = fanned tail)
  const positions = Float32Array.from([
    // Fuselage spine & sides
    0.0, 0.02, 0.44,    // 0: beak/head tip
    0.0, 0.06, 0.14,    // 1: upper back
    0.0, -0.05, 0.1,    // 2: breast keel
    0.0, 0.01, -0.36,   // 3: tail base
    -0.14, 0.02, -0.52, // 4: left tail fan
    0.14, 0.02, -0.52,  // 5: right tail fan
    // Left wing (inner shoulder -> elbow wrist -> swept primary tip)
    -0.08, 0.04, 0.12,  // 6: L root lead
    -0.08, 0.02, -0.1,  // 7: L root trail
    -0.36, 0.11, 0.16,  // 8: L wrist lead
    -0.34, 0.08, -0.06, // 9: L wrist trail
    -0.78, 0.04, -0.02, // 10: L wingtip
    // Right wing
    0.08, 0.04, 0.12,   // 11: R root lead
    0.08, 0.02, -0.1,   // 12: R root trail
    0.36, 0.11, 0.16,   // 13: R wrist lead
    0.34, 0.08, -0.06,  // 14: R wrist trail
    0.78, 0.04, -0.02   // 15: R wingtip
  ]);
  const normals = Float32Array.from([
    0, 0.4, 0.9,
    0, 1, 0,
    0, -1, 0,
    0, 0.8, -0.6,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0,
    0, 1, 0
  ]);
  const uvs = new Float32Array(16 * 2);
  for (let i = 0; i < 16; i += 1) {
    uvs[i * 2] = positions[i * 3]! * 0.5 + 0.5;
    uvs[i * 2 + 1] = positions[i * 3 + 2]! * 0.5 + 0.5;
  }
  const indices = Uint16Array.from([
    // Body diamond
    0, 6, 1, 0, 1, 11, 0, 2, 6, 0, 11, 2,
    1, 6, 7, 1, 7, 3, 1, 3, 12, 1, 12, 11,
    2, 7, 6, 2, 3, 7, 2, 12, 3, 2, 11, 12,
    // Tail fan
    3, 4, 5,
    // Left wing
    6, 8, 9, 6, 9, 7, 8, 10, 9,
    // Right wing
    11, 14, 13, 11, 12, 14, 13, 14, 15
  ]);
  cachedGullGeometry = geometry.define({ positions, normals, uvs, indices });
  return cachedGullGeometry;
}

const SEABIRD_VERTEX_GLSL = /* glsl */ `
#define A3D_REQUIRES_VERTEX_NORMAL 1
out vec3 vWorldPos;
out vec3 vNormal;
out vec3 vLocalPos;

void main() {
  mat4 instM = instanceMatrix;
  vec3 center = instM[3].xyz;
  float sc = max(length(instM[0].xyz), 0.1);
  float phase = atan(instM[0].z, instM[0].x);
  float seed = fract(sin(dot(center.xz, vec2(12.9898, 78.233))) * 43758.5453);
  float dir = seed > 0.5 ? 1.0 : -1.0;

  float orbitR = mix(24.0, 54.0, seed);
  float omega = mix(0.10, 0.17, fract(seed * 3.7)) * birdSpeed;
  float ang = phase + uTime * omega * dir;

  vec3 orbitPos = center + vec3(
    cos(ang) * orbitR,
    sin(ang * 2.0 + seed * 6.2831) * 2.4,
    sin(ang) * orbitR * 0.72
  );
  vec3 fwd = normalize(vec3(-sin(ang) * orbitR * dir, 0.0, cos(ang) * orbitR * 0.72 * dir));
  vec3 up0 = vec3(0.0, 1.0, 0.0);
  vec3 right0 = normalize(cross(up0, fwd));
  float bank = 0.22 * dir;
  float cb = cos(bank);
  float sb = sin(bank);
  vec3 right = right0 * cb + up0 * sb;
  vec3 up = up0 * cb - right0 * sb;

  // Intermittent coastal gull wingbeat alternating with calm soaring glides
  float glideCycle = smoothstep(0.12, 0.68, sin(uTime * 0.52 + seed * 11.7));
  float span = abs(position.x);
  float flapAmp = (0.30 * glideCycle + 0.04) * birdSpeed;
  float flapPhase = uTime * 5.4 + seed * 19.3 - span * 1.4;
  vec3 lp = position;
  lp.y += sin(flapPhase) * flapAmp * pow(span, 1.15);

  vec3 wp = orbitPos + (right * lp.x + up * lp.y + fwd * lp.z) * sc;
  vec3 wn = normalize(right * normal.x + up * normal.y + fwd * normal.z);

  vWorldPos = wp;
  vNormal = wn;
  vLocalPos = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;

const SEABIRD_FRAGMENT_GLSL = /* glsl */ `
in vec3 vWorldPos;
in vec3 vNormal;
in vec3 vLocalPos;
out vec4 outColor;

void main() {
  float span = abs(vLocalPos.x);
  vec3 N = normalize(gl_FrontFacing ? vNormal : -vNormal);
  vec3 L = normalize(birdSunDir);

  // White gull plumage, cool silver-grey wing mantle, dark charcoal primary wingtips
  float wingMantle = smoothstep(0.12, 0.34, span) * step(0.0, N.y);
  float wingTip = smoothstep(0.54, 0.72, span);
  vec3 plumage = mix(vec3(0.95, 0.96, 0.97), vec3(0.62, 0.69, 0.76), wingMantle * 0.65);
  plumage = mix(plumage, vec3(0.11, 0.13, 0.16), wingTip);

  float ndl = clamp(dot(N, L) * 0.55 + 0.45, 0.0, 1.0);
  vec3 lit = plumage * (birdSkyColor * 0.42 + birdSunColor * (0.78 * ndl));
  outColor = vec4(lit, 1.0);
}`;

const SEABIRD_VERTEX_WGSL = wgslStage([WGSL_CLIP, WGSL_MATH], /* wgsl */ `
struct BirdVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(1) a_normal: vec3<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> BirdVarying {
  let center = a_instanceMatrix3.xyz;
  let sc = max(length(a_instanceMatrix0.xyz), 0.1);
  let phase = atan2(a_instanceMatrix0.z, a_instanceMatrix0.x);
  let seed = fract(sin(dot(center.xz, vec2<f32>(12.9898, 78.233))) * 43758.5453);
  let dir = select(-1.0, 1.0, seed > 0.5);

  let orbitR = mix(24.0, 54.0, seed);
  let omega = mix(0.10, 0.17, fract(seed * 3.7)) * aura.u_birdSpeed;
  let ang = phase + aura.u_time * omega * dir;

  let orbitPos = center + vec3<f32>(
    cos(ang) * orbitR,
    sin(ang * 2.0 + seed * 6.2831) * 2.4,
    sin(ang) * orbitR * 0.72
  );
  let fwd = a3dSafeNormalize3(vec3<f32>(-sin(ang) * orbitR * dir, 0.0, cos(ang) * orbitR * 0.72 * dir), vec3<f32>(0.0, 0.0, 1.0));
  let up0 = vec3<f32>(0.0, 1.0, 0.0);
  let right0 = a3dSafeNormalize3(cross(up0, fwd), vec3<f32>(1.0, 0.0, 0.0));
  let bank = 0.22 * dir;
  let cb = cos(bank);
  let sb = sin(bank);
  let right = right0 * cb + up0 * sb;
  let up = up0 * cb - right0 * sb;

  let glideCycle = smoothstep(0.12, 0.68, sin(aura.u_time * 0.52 + seed * 11.7));
  let span = abs(a_position.x);
  let flapAmp = (0.30 * glideCycle + 0.04) * aura.u_birdSpeed;
  let flapPhase = aura.u_time * 5.4 + seed * 19.3 - span * 1.4;
  var lp = a_position;
  lp.y = lp.y + sin(flapPhase) * flapAmp * a3dPow(span, 1.15);

  let wp = orbitPos + (right * lp.x + up * lp.y + fwd * lp.z) * sc;
  let wn = a3dSafeNormalize3(right * a_normal.x + up * a_normal.y + fwd * a_normal.z, vec3<f32>(0.0, 1.0, 0.0));

  var out: BirdVarying;
  out.vWorldPos = wp;
  out.vNormal = wn;
  out.vLocalPos = a_position;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(wp, 1.0));
  return out;
}`);

const SEABIRD_FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_ENVIRONMENT_FOG], /* wgsl */ `
@fragment fn fs_main(
  @location(0) vWorldPos: vec3<f32>,
  @location(1) vNormal: vec3<f32>,
  @location(2) vLocalPos: vec3<f32>,
  @builtin(front_facing) frontFacing: bool,
  @builtin(position) fragCoord: vec4<f32>
) -> @location(0) vec4<f32> {
  let span = abs(vLocalPos.x);
  let N = a3dSafeNormalize3(select(-vNormal, vNormal, frontFacing), vec3<f32>(0.0, 1.0, 0.0));
  let L = a3dSafeNormalize3(aura.u_birdSunDir, vec3<f32>(0.6, 0.6, 0.2));

  let wingMantle = smoothstep(0.12, 0.34, span) * step(0.0, N.y);
  let wingTip = smoothstep(0.54, 0.72, span);
  var plumage = mix(vec3<f32>(0.95, 0.96, 0.97), vec3<f32>(0.62, 0.69, 0.76), wingMantle * 0.65);
  plumage = mix(plumage, vec3<f32>(0.11, 0.13, 0.16), wingTip);

  let ndl = clamp(dot(N, L) * 0.55 + 0.45, 0.0, 1.0);
  let lit = plumage * (aura.u_birdSkyColor * 0.42 + aura.u_birdSunColor * (0.78 * ndl));
  let fogged = a3dApplyEnvironmentFog(lit, vWorldPos, fragCoord.xy);
  return vec4<f32>(fogged, 1.0);
}`);

/**
 * 1 instanced GPU-animated draw of drifting coastal seabirds / gulls soaring high above the links horizon.
 */
export function buildCoastalSeabirdsNode(
  course: CourseSpec,
  hole: HoleSpec,
  terrain: HoleTerrain,
  reducedMotion: boolean
): AuraNodeBuilder<AuraSceneNode> | null {
  const theme = course.dressing.theme;
  if (theme === "lunar" || theme === "volcanic") return null;

  const [cx, cy, cz] = terrain.cup;
  const [tx, , tz] = terrain.tee;
  const midX = (tx + cx) * 0.5;
  const midZ = (tz + cz) * 0.5;
  const count = theme === "dunes" ? 14 : 9;
  const transforms: AuraTransformSpec[] = [];

  for (let i = 0; i < count; i += 1) {
    const aroundGreen = i < Math.ceil(count * 0.6);
    const anchorX = aroundGreen ? cx : midX;
    const anchorZ = aroundGreen ? cz + 14 : midZ;
    const ox = (hashDet(i * 17 + hole.number * 7 + 1) - 0.5) * 48;
    const oz = (hashDet(i * 23 + hole.number * 11 + 2) - 0.5) * 48;
    const alt = cy + 16 + hashDet(i * 29 + hole.number * 5 + 3) * 20;
    const sc = 0.85 + hashDet(i * 31 + 9) * 0.45;
    const phase = hashDet(i * 37 + 13) * Math.PI * 2;
    transforms.push({
      position: [anchorX + ox, alt, anchorZ + oz],
      rotation: [0, phase, 0],
      scale: [sc, sc, sc]
    });
  }

  const light = botanicalLightingFor(course.id, reducedMotion, false);
  return instances.custom(gullGeometrySpec(), {
    name: "coastal-seabirds",
    transforms,
    castShadow: false,
    receiveShadow: false,
    material: material.custom({
      glsl: { vertex: SEABIRD_VERTEX_GLSL, fragment: SEABIRD_FRAGMENT_GLSL },
      wgsl: { vertex: SEABIRD_VERTEX_WGSL, fragment: SEABIRD_FRAGMENT_WGSL },
      uniforms: {
        birdSpeed: { type: "f32", value: reducedMotion ? 0 : 1 },
        birdSunDir: { type: "vec3", value: [...light.sunDirection] },
        birdSunColor: { type: "color3", value: [...light.sunColor] },
        birdSkyColor: { type: "color3", value: [...light.skyColor] }
      },
      fog: true,
      side: "double",
      castShadow: false
    })
  });
}

/* ------------------------------------------------------------------ *
 *  Painted golden-white sunlit cumulus cloud banks (1 instanced draw) *
 * ------------------------------------------------------------------ */

let cachedCloudQuadGeometry: AuraCustomGeometrySpec | null = null;

function cloudQuadGeometrySpec(): AuraCustomGeometrySpec {
  if (cachedCloudQuadGeometry) return cachedCloudQuadGeometry;
  cachedCloudQuadGeometry = geometry.define({
    positions: Float32Array.from([
      -0.5, -0.5, 0,
       0.5, -0.5, 0,
       0.5,  0.5, 0,
      -0.5,  0.5, 0
    ]),
    normals: Float32Array.from([
      0, 0, 1,
      0, 0, 1,
      0, 0, 1,
      0, 0, 1
    ]),
    uvs: Float32Array.from([
      0, 0,
      1, 0,
      1, 1,
      0, 1
    ]),
    indices: Uint16Array.from([0, 1, 2, 0, 2, 3])
  });
  return cachedCloudQuadGeometry;
}

const CLOUD_VERTEX_GLSL = /* glsl */ `
out vec2 vCloudUv;
out float vCloudSeed;
out vec2 vCloudSun2D;
out float vCloudSunAlign;

void main() {
  mat4 instM = instanceMatrix;
  vec3 center = instM[3].xyz;
  float width = max(length(instM[0].xyz), 1.0);
  float height = max(length(instM[1].xyz), 1.0);
  float seed = fract(sin(dot(center.xz, vec2(12.9898, 78.233))) * 43758.5453);

  vec3 drift = vec3(
    sin(uTime * 0.015 + seed * 6.2831) * 18.0 * cloudSpeed,
    0.0,
    cos(uTime * 0.011 + seed * 6.2831) * 12.0 * cloudSpeed
  );
  vec3 worldCenter = center + drift;
  vec3 toCam = normalize(cameraPosition - worldCenter);
  vec3 worldUp = vec3(0.0, 1.0, 0.0);
  vec3 camRight = normalize(cross(worldUp, toCam));
  vec3 camUp = normalize(cross(toCam, camRight));

  vec3 wp = worldCenter + camRight * (position.x * width) + camUp * (position.y * height);
  vec3 sunL = normalize(cloudSunDir);

  vCloudUv = uv;
  vCloudSeed = seed;
  vCloudSun2D = vec2(dot(sunL, camRight), dot(sunL, camUp));
  vCloudSunAlign = dot(-toCam, sunL);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;

const CLOUD_FRAGMENT_GLSL = /* glsl */ `
in vec2 vCloudUv;
in float vCloudSeed;
in vec2 vCloudSun2D;
in float vCloudSunAlign;
out vec4 outColor;

float cHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(cHash(i), cHash(i + vec2(1.0, 0.0)), u.x),
    mix(cHash(i + vec2(0.0, 1.0)), cHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float cFbm(vec2 p) {
  float v = 0.0;
  v += 0.52 * cNoise(p);
  v += 0.28 * cNoise(p * 2.07 + vec2(4.3, 1.9));
  v += 0.14 * cNoise(p * 4.21 + vec2(8.1, 5.4));
  v += 0.06 * cNoise(p * 8.33 + vec2(2.7, 9.2));
  return v;
}
float cLobe(vec2 p, vec2 c, vec2 r) {
  vec2 d = (p - c) / r;
  return max(0.0, 1.0 - dot(d, d));
}
float cumulusField(vec2 p, float seed) {
  float s1 = fract(seed * 17.3);
  float s2 = fract(seed * 31.7);
  float s3 = fract(seed * 47.1);
  float l0 = cLobe(p, vec2((s1 - 0.5) * 0.18, 0.14), vec2(0.42, 0.46));
  float l1 = cLobe(p, vec2(-0.37, -0.02 + (s2 - 0.5) * 0.12), vec2(0.36, 0.34));
  float l2 = cLobe(p, vec2(0.36, 0.0 + (s3 - 0.5) * 0.12), vec2(0.38, 0.35));
  float l3 = cLobe(p, vec2(-0.65, -0.15), vec2(0.24, 0.20));
  float l4 = cLobe(p, vec2(0.64, -0.14), vec2(0.26, 0.20));
  float base = max(max(max(l0, l1), max(l2, l3)), l4) + 0.16 * (l0 * l1 + l0 * l2);
  // Crisp atmospheric condensation base typical of fair-weather coastal cumulus
  base *= smoothstep(-0.52, -0.18, p.y);
  float billow = cFbm(p * vec2(3.1, 3.6) + vec2(seed * 19.3, seed * 7.1));
  float d = base + (billow - 0.47) * 0.56 * smoothstep(-0.46, 0.36, p.y);
  float border = smoothstep(1.0, 0.72, abs(p.x)) * smoothstep(1.0, 0.70, abs(p.y));
  return d * border;
}

void main() {
  vec2 p = vCloudUv * 2.0 - 1.0;
  float d = cumulusField(p, vCloudSeed);
  float alpha = smoothstep(0.14, 0.56, d) * 0.90;
  if (alpha < 0.015) discard;

  vec2 sunStep = vec2(vCloudSun2D.x * 0.09, max(0.06, vCloudSun2D.y * 0.10));
  float dSun = cumulusField(p + sunStep, vCloudSeed);
  float selfLit = clamp(0.56 + (d - dSun) * 1.45, 0.0, 1.0);
  float heightLit = smoothstep(-0.34, 0.48, p.y);
  float litTerm = clamp(heightLit * 0.68 + selfLit * 0.42, 0.0, 1.0);

  vec3 col = mix(cloudShadowColor, cloudLitColor, litTerm);
  float silverRim = smoothstep(0.54, 0.14, d) * smoothstep(-0.08, 0.44, p.y) * (0.20 + 0.28 * max(vCloudSunAlign, 0.0));
  col += cloudRimColor * silverRim;
  outColor = vec4(col, alpha);
}`;

const CLOUD_VERTEX_WGSL = wgslStage([WGSL_CLIP, WGSL_MATH], /* wgsl */ `
struct CloudVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) vCloudUv: vec2<f32>,
  @location(1) vCloudSeed: f32,
  @location(2) vCloudSun2D: vec2<f32>,
  @location(3) vCloudSunAlign: f32,
};

@vertex fn vs_main(
  @location(0) a_position: vec3<f32>,
  @location(2) a_uv: vec2<f32>,
  @location(8) a_instanceMatrix0: vec4<f32>,
  @location(9) a_instanceMatrix1: vec4<f32>,
  @location(10) a_instanceMatrix2: vec4<f32>,
  @location(11) a_instanceMatrix3: vec4<f32>
) -> CloudVarying {
  let center = a_instanceMatrix3.xyz;
  let width = max(length(a_instanceMatrix0.xyz), 1.0);
  let height = max(length(a_instanceMatrix1.xyz), 1.0);
  let seed = fract(sin(dot(center.xz, vec2<f32>(12.9898, 78.233))) * 43758.5453);

  let drift = vec3<f32>(
    sin(aura.u_time * 0.015 + seed * 6.2831) * 18.0 * aura.u_cloudSpeed,
    0.0,
    cos(aura.u_time * 0.011 + seed * 6.2831) * 12.0 * aura.u_cloudSpeed
  );
  let worldCenter = center + drift;
  let toCam = a3dSafeNormalize3(aura.u_cameraPosition - worldCenter, vec3<f32>(0.0, 0.0, -1.0));
  let worldUp = vec3<f32>(0.0, 1.0, 0.0);
  let camRight = a3dSafeNormalize3(cross(worldUp, toCam), vec3<f32>(1.0, 0.0, 0.0));
  let camUp = a3dSafeNormalize3(cross(toCam, camRight), vec3<f32>(0.0, 1.0, 0.0));

  let wp = worldCenter + camRight * (a_position.x * width) + camUp * (a_position.y * height);
  let sunL = a3dSafeNormalize3(aura.u_cloudSunDir, vec3<f32>(0.8, 0.4, 0.1));

  var out: CloudVarying;
  out.vCloudUv = a_uv;
  out.vCloudSeed = seed;
  out.vCloudSun2D = vec2<f32>(dot(sunL, camRight), dot(sunL, camUp));
  out.vCloudSunAlign = dot(-toCam, sunL);
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * vec4<f32>(wp, 1.0));
  return out;
}`);

const CLOUD_FRAGMENT_WGSL = wgslStage([WGSL_NOISE], /* wgsl */ `
fn cFbm(p: vec2<f32>) -> f32 {
  var v: f32 = 0.0;
  v = v + 0.52 * a3dValueNoise2(p);
  v = v + 0.28 * a3dValueNoise2(p * 2.07 + vec2<f32>(4.3, 1.9));
  v = v + 0.14 * a3dValueNoise2(p * 4.21 + vec2<f32>(8.1, 5.4));
  v = v + 0.06 * a3dValueNoise2(p * 8.33 + vec2<f32>(2.7, 9.2));
  return v;
}

fn cLobe(p: vec2<f32>, c: vec2<f32>, r: vec2<f32>) -> f32 {
  let d = (p - c) / r;
  return max(0.0, 1.0 - dot(d, d));
}

fn cumulusField(p: vec2<f32>, seed: f32) -> f32 {
  let s1 = fract(seed * 17.3);
  let s2 = fract(seed * 31.7);
  let s3 = fract(seed * 47.1);
  let l0 = cLobe(p, vec2<f32>((s1 - 0.5) * 0.18, 0.14), vec2<f32>(0.42, 0.46));
  let l1 = cLobe(p, vec2<f32>(-0.37, -0.02 + (s2 - 0.5) * 0.12), vec2<f32>(0.36, 0.34));
  let l2 = cLobe(p, vec2<f32>(0.36, (s3 - 0.5) * 0.12), vec2<f32>(0.38, 0.35));
  let l3 = cLobe(p, vec2<f32>(-0.65, -0.15), vec2<f32>(0.24, 0.20));
  let l4 = cLobe(p, vec2<f32>(0.64, -0.14), vec2<f32>(0.26, 0.20));
  var base = max(max(max(l0, l1), max(l2, l3)), l4) + 0.16 * (l0 * l1 + l0 * l2);
  base = base * smoothstep(-0.52, -0.18, p.y);
  let billow = cFbm(p * vec2<f32>(3.1, 3.6) + vec2<f32>(seed * 19.3, seed * 7.1));
  let d = base + (billow - 0.47) * 0.56 * smoothstep(-0.46, 0.36, p.y);
  let border = smoothstep(1.0, 0.72, abs(p.x)) * smoothstep(1.0, 0.70, abs(p.y));
  return d * border;
}

@fragment fn fs_main(
  @location(0) vCloudUv: vec2<f32>,
  @location(1) vCloudSeed: f32,
  @location(2) vCloudSun2D: vec2<f32>,
  @location(3) vCloudSunAlign: f32
) -> @location(0) vec4<f32> {
  let p = vCloudUv * 2.0 - vec2<f32>(1.0, 1.0);
  let d = cumulusField(p, vCloudSeed);
  let alpha = smoothstep(0.14, 0.56, d) * 0.90;
  if (alpha < 0.015) { discard; }

  let sunStep = vec2<f32>(vCloudSun2D.x * 0.09, max(0.06, vCloudSun2D.y * 0.10));
  let dSun = cumulusField(p + sunStep, vCloudSeed);
  let selfLit = clamp(0.56 + (d - dSun) * 1.45, 0.0, 1.0);
  let heightLit = smoothstep(-0.34, 0.48, p.y);
  let litTerm = clamp(heightLit * 0.68 + selfLit * 0.42, 0.0, 1.0);

  var col = mix(aura.u_cloudShadowColor, aura.u_cloudLitColor, litTerm);
  let silverRim = smoothstep(0.54, 0.14, d) * smoothstep(-0.08, 0.44, p.y) * (0.20 + 0.28 * max(vCloudSunAlign, 0.0));
  col = col + aura.u_cloudRimColor * silverRim;
  return vec4<f32>(col, alpha);
}`);

/**
 * 1 instanced draw of painterly volumetric golden-white sunlit cumulus cloud banks floating high across the coastal
 * and alpine upper sky (`+8..+13 deg` elevation so multiple glowing cloud banks frame the tee & opening horizon).
 */
export function buildCoastalCumulusCloudsNode(
  course: CourseSpec,
  hole: HoleSpec,
  terrain: HoleTerrain,
  reducedMotion: boolean
): AuraNodeBuilder<AuraSceneNode> | null {
  const theme = course.dressing.theme;
  if (theme === "lunar" || theme === "volcanic" || theme === "nightCity") return null;

  const { minX, maxX, minZ, maxZ } = terrain.bounds;
  const cx = (minX + maxX) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const baseY = Math.max(terrain.tee[1], terrain.cup[1]);
  const transforms: AuraTransformSpec[] = [];

  // 6 hero cumulus banks framing the forward sightline above the coastal headlands & sea bay from the tee camera
  const yaw = terrain.lineYaw;
  const heroDefs: readonly { readonly dAng: number; readonly dist: number; readonly alt: number; readonly w: number; readonly h: number }[] = [
    { dAng: -0.34, dist: 650, alt: 118, w: 205, h: 66 },
    { dAng: -0.14, dist: 720, alt: 146, w: 235, h: 74 },
    { dAng:  0.04, dist: 690, alt: 122, w: 185, h: 58 },
    { dAng:  0.22, dist: 660, alt: 136, w: 225, h: 70 },
    { dAng:  0.40, dist: 610, alt: 114, w: 195, h: 62 },
    { dAng: -0.52, dist: 630, alt: 132, w: 210, h: 64 }
  ];
  for (const h of heroDefs) {
    const a = yaw + h.dAng;
    transforms.push({
      position: [terrain.tee[0] + Math.sin(a) * h.dist, baseY + h.alt, terrain.tee[2] + Math.cos(a) * h.dist],
      rotation: [0, 0, 0],
      scale: [h.w, h.h, 1]
    });
  }

  // 22 surrounding 360-deg sky-dome cumulus banks so opening orbit, green read, and flyover always show rich clouds
  const ringCount = 22;
  for (let i = 0; i < ringCount; i += 1) {
    const a = (i / ringCount) * Math.PI * 2 + 0.18 + (hashDet(i * 19 + hole.number * 3) - 0.5) * 0.16;
    // Avoid doubling directly on top of the forward hero sector
    const dForward = Math.abs((((a - yaw) + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    const radius = (dForward < 0.55 ? 840 : 620) + hashDet(i * 23 + hole.number * 7) * 210;
    const alt = (dForward < 0.55 ? 186 : 118) + hashDet(i * 29 + hole.number * 11) * 62;
    const w = 165 + hashDet(i * 31 + 5) * 115;
    const h = 52 + hashDet(i * 37 + 13) * 32;
    transforms.push({
      position: [cx + Math.sin(a) * radius, baseY + alt, cz + Math.cos(a) * radius],
      rotation: [0, 0, 0],
      scale: [w, h, 1]
    });
  }

  const light = botanicalLightingFor(course.id, reducedMotion, false);
  const isParkland = theme === "parkland";
  const litCol: [number, number, number] = isParkland ? [1.0, 0.91, 0.78] : [1.0, 0.96, 0.88];
  const shadowCol: [number, number, number] = isParkland ? [0.48, 0.49, 0.56] : [0.42, 0.56, 0.76];
  const rimCol: [number, number, number] = isParkland ? [1.0, 0.76, 0.48] : [1.0, 0.88, 0.68];

  return instances.custom(cloudQuadGeometrySpec(), {
    name: "coastal-cumulus-clouds",
    transforms,
    castShadow: false,
    receiveShadow: false,
    material: material.custom({
      glsl: { vertex: CLOUD_VERTEX_GLSL, fragment: CLOUD_FRAGMENT_GLSL },
      wgsl: { vertex: CLOUD_VERTEX_WGSL, fragment: CLOUD_FRAGMENT_WGSL },
      uniforms: {
        cloudSpeed: { type: "f32", value: reducedMotion ? 0 : 1 },
        cloudSunDir: { type: "vec3", value: [...light.sunDirection] },
        cloudLitColor: { type: "color3", value: litCol },
        cloudShadowColor: { type: "color3", value: shadowCol },
        cloudRimColor: { type: "color3", value: rimCol }
      },
      transparent: true,
      depthWrite: false,
      blending: "normal",
      fog: false,
      side: "double",
      castShadow: false
    })
  });
}
