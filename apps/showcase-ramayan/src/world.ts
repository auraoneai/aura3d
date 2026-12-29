/**
 * Ramayan — Aura3D 5.7.2 four-act 3D scene builder & runtime node binder.
 * Mounts 23 locally admitted fal.ai `speridlabs/idol/max` GLB models (characters, wildlife,
 * Golden Sun-Eagle, banyan & shadow-wood trees, shrines, hearths, hermitage hut, thorn gate,
 * glowing mushrooms, tropical ferns, sandstone citadel, canyon spires) driven by 12
 * `fal-ai/hunyuan-motion` skeletal clips (`src/art/idolRuntime.ts`), with `?idol=off`
 * procedural fallback preserved.
 */
import {
  camera,
  effects,
  environments,
  geometry,
  group,
  instances,
  lights,
  material,
  primitives,
  scene,
  sky,
  type AuraApp,
  type AuraSceneBuilder,
  type AuraTransformSpec
} from "@aura3d/engine";
import {
  bevelBoxMesh,
  icosphereFacetMesh,
  icosphereSmoothMesh,
  latheMesh,
  mergeRawMeshes,
  paintMeshColors,
  srgbHexToLinearRgba,
  transformMesh,
  tubeSweepMesh,
  type RawMesh
} from "@aura3d/engine/sculpt";
import { assets } from "./aura-assets";
import {
  HERO_TINT,
  HUMANOID_TARGET_HEIGHT,
  driveBossIdol,
  driveElderSageIdol,
  driveEnemyIdol,
  driveHeroIdol,
  driveWildlifeIdol,
  idolEnabled,
  idolModelNode,
  riggedScaleFor
} from "./art/idolRuntime";
import { buildValleyRiverGeometry, buildValleyRiverWaterMaterial } from "./art/riverWater";
import { buildValleyTerrainMaterial } from "./art/valleyTerrainMaterial";
import {
  buildRadiantBurstMaterial,
  buildRadiantBurstSpec,
  buildValleyStorytellingNodes
} from "./art/valleyStorytelling";
import {
  buildValleyProceduralGroveNodes,
  createValleyInteractiveGrass,
  createValleyLivingWorlds,
  type ValleyInteractiveGrassRuntime,
  type ValleyLivingWorldsRuntime
} from "./art/wave3Nature";
import { arrowSize, bannerShown } from "./lensClear";
import { COVER_LIFT, FOREST_COVER_ID, FOREST_FLOOR, GroundCover, MOSS_AVERAGE } from "./art/groundCover";
import { createGroundFx, type GroundFx } from "./art/groundFx";
import { createRamayanV64Enhancements, type RamayanV64Runtime } from "./art/ramayanV64";
import {
  MAT_BARK,
  MAT_BARK_DARK,
  MAT_BIO_MUSHROOM,
  MAT_CRAG_STONE,
  MAT_EMBER_GLOW,
  MAT_GOLD_GLOW,
  MAT_GRASS_TUFT,
  MAT_HIBISCUS,
  MAT_LEAF_SHADOW,
  MAT_LEAF_VALLEY,
  MAT_LEATHER,
  MAT_MARIGOLD,
  MAT_MOSS_ROCK,
  MAT_SANDSTONE,
  MAT_SHRINE_GLOW,
  MAT_THORN,
  MAT_WHITE_CHALK,
  buildArcherHeroNode,
  buildArrowProjectileSpec,
  buildBannerTorchNode,
  buildBanyanTreeSpec,
  buildBossFiendNode,
  buildCliffSpireSpec,
  buildDeerNode,
  buildDistantCitadelSpec,
  buildElderSageNode,
  buildEnemyNode,
  buildForestHutNode,
  buildHearthAltarNode,
  buildKolamInlaySpec,
  buildPeacockNode,
  buildShrineNode,
  buildSunEagleNode,
  buildTerrainMeshSpec,
  buildThornGateNode
} from "./art/proceduralModels";
import {
  CRAG_LANDMARKS,
  FLIGHT_LENGTH,
  FOREST_LANDMARKS,
  FOREST_TORCH_SPOTS,
  FOREST_TREE_SPOTS,
  VALLEY_LANDMARKS,
  VALLEY_TREE_SPOTS,
  VALLEY_WATER_Y,
  cragHeight,
  forestHeight,
  isOnValleyFord,
  terrainHeight,
  valleyHeight,
  valleyRiverCenterX,
  valleyRiverHalfWidth,
  type ActId
} from "./terrain";
import type { EmberbowSim } from "./sim";
import type { PresentedState } from "./presentation";

const POOL_PROJECTILES = 28;
const POOL_BURSTS = 16;

export interface ActWorldMeta {
  readonly act: ActId;
  readonly useIdol: boolean;
  readonly enemyIds: readonly string[];
  readonly shrineIds: readonly string[];
  readonly campIds: readonly number[];
  readonly ringIds: readonly number[];
  readonly wildlifeIds: readonly string[];
  readonly interactiveGrass?: ValleyInteractiveGrassRuntime;
  readonly livingWorlds?: ValleyLivingWorldsRuntime;
  readonly v64?: RamayanV64Runtime;
  readonly groundFx?: GroundFx;
  readonly groundCover?: GroundCover;
  readonly banners: BannerSpot[];
}

/** A banner torch and whether it is drawn (lensClear.ts). */
interface BannerSpot { readonly id: string; readonly x: number; readonly z: number; shown: boolean }
function bannerSpots(act: ActId, sim: EmberbowSim): BannerSpot[] {
  const at = (id: string, x: number, z: number): BannerSpot => ({ id, x, z, shown: true });
  if (act === "forest") return FOREST_TORCH_SPOTS.map(([x, z], i) => at(`forest-torch-${i}`, x, z));
  if (act === "crag") return [at("crag-flag-l", -6.5, 11), at("crag-flag-r", 6.5, 11)];
  return sim.camps.flatMap((camp) => [at(`camp-flag-${camp.id}-a`, camp.x - 3.6, camp.z - 2.4), at(`camp-flag-${camp.id}-b`, camp.x + 3.6, camp.z + 2.2)]);
}

function hashDet(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function srgbTuple(hex: string): readonly [number, number, number] {
  const [r, g, b] = srgbHexToLinearRgba(hex);
  return [r, g, b];
}

function mixRgb(a: readonly [number, number, number], b: readonly [number, number, number], t: number): readonly [number, number, number] {
  const k = t < 0 ? 0 : t > 1 ? 1 : t;
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function buildShrineBeamSpec() {
  return mergeRawMeshes([
    latheMesh(
      [
        [0.46, 0.8],
        [0.34, 14.0],
        [0.62, 24.0]
      ],
      14
    )
  ]);
}

function buildThornBramblesSpec() {
  const vines: RawMesh[] = [];
  for (let i = 0; i < 8; i++) {
    const yBase = 0.7 + i * 0.76;
    const sway = Math.sin(i * 1.4) * 0.65;
    vines.push(
      tubeSweepMesh(
        [
          [-3.1, yBase, -0.2, 0.15],
          [-1.3, yBase + sway * 0.65, 0.25, 0.18],
          [1.2, yBase - sway * 0.55, -0.2, 0.16],
          [3.1, yBase + 0.25, 0.18, 0.14]
        ],
        8
      )
    );
  }
  return mergeRawMeshes(vines);
}

function buildFlightHarnessSpec() {
  return mergeRawMeshes([
    // Wooden crossbar gripped by Sun-Eagle's golden talons
    transformMesh(bevelBoxMesh(1.12, 0.08, 0.08, 0.02), { pos: [0, -0.8, 0.1] }),
    // Twin taut dark leather ropes connecting talons to hanging archer's shoulders
    tubeSweepMesh(
      [
        [-0.44, -0.8, 0.1, 0.024],
        [-0.32, -1.7, 0.02, 0.022],
        [-0.22, -2.55, -0.04, 0.022]
      ],
      8
    ),
    tubeSweepMesh(
      [
        [0.44, -0.8, 0.1, 0.024],
        [0.32, -1.7, 0.02, 0.022],
        [0.22, -2.55, -0.04, 0.022]
      ],
      8
    )
  ]);
}

function buildIdolShrineGroup(id: string) {
  const beamMat = material.lightBeam({ color: "#68d8ff", intensity: 1.35, falloff: 1.6, edgeSoftness: 0.65 });
  return group(id, [
    idolModelNode(assets.rmSacredShrine, `${id}-mesh`, { scale: 1.0, castShadow: true, receiveShadow: true }),
    geometry.custom(buildShrineBeamSpec(), { name: `${id}-beam`, material: beamMat, castShadow: false }).runtime({ id: `${id}-beam` }),
    effects.fire({
      name: `${id}-brazier-l`,
      kind: "torch",
      position: [-1.18, 0.96, 0.88],
      scale: 0.72,
      intensity: 1.08,
      wind: [0.18, -0.06],
      smoke: 0.45,
      light: false
    }),
    effects.fire({
      name: `${id}-brazier-r`,
      kind: "torch",
      position: [1.18, 0.96, 0.88],
      scale: 0.72,
      intensity: 1.08,
      wind: [0.18, -0.06],
      smoke: 0.45,
      light: false
    })
  ]).runtime({ id });
}

function buildIdolHearthGroup(id: string) {
  return group(id, [
    idolModelNode(assets.rmHearthAltar, `${id}-base`, { scale: 1.25, castShadow: true, receiveShadow: true }),
    effects
      .fire({
        name: `${id}-flame`,
        kind: "campfire",
        position: [0, 1.08, 0],
        scale: 0.98,
        intensity: 1.3,
        wind: [0.22, -0.08],
        smoke: 0.65,
        light: false
      })
      .scale([0.001, 0.001, 0.001])
      .runtime({ id: `${id}-flame` })
  ]).runtime({ id });
}

function buildIdolThornGateGroup(id: string) {
  const portalVeil = mergeRawMeshes([bevelBoxMesh(5.6, 6.8, 0.22, 0.04)]);
  return group(id, [
    idolModelNode(assets.rmThornGate, `${id}-arch`, { scale: 1.05, castShadow: true, receiveShadow: true }),
    geometry
      .custom(buildThornBramblesSpec(), { name: `${id}-thorns`, material: MAT_THORN, castShadow: true })
      .runtime({ id: `${id}-thorns` }),
    geometry
      .custom(portalVeil, { name: `${id}-portal`, material: MAT_SHRINE_GLOW, castShadow: false })
      .position(0, 3.6, 0)
      .scale([0.001, 0.001, 0.001])
      .runtime({ id: `${id}-portal` })
  ]).runtime({ id });
}

function buildIdolBannerTorch(id: string, withFlame: boolean) {
  const parts: Array<ReturnType<typeof idolModelNode> | ReturnType<typeof geometry.custom> | ReturnType<typeof effects.fire>> = [
    idolModelNode(assets.rmBannerTorch, `${id}-mesh`, { scale: 1.0, castShadow: false, receiveShadow: true })
  ];
  if (withFlame) {
    parts.push(
      effects.fire({
        name: `${id}-flame`,
        kind: "torch",
        position: [0, 3.86, 0],
        scale: 0.85,
        intensity: 1.15,
        wind: [0.24, -0.1],
        smoke: 0.55,
        light: false
      })
    );
  }
  return group(id, parts).runtime({ id });
}

/**
 * 6.0 uplift (production strength): GTAO on the huts, shrines, trees and cliffs; contact shadows under the cast;
 * the terrain detail textures double as bump maps so the ground carries real relief; per-act atmospheric fog starts
 * nearer (5.9 view-depth linear fog) so the far trees and canyon walls layer into the haze; and a fuller bloom.
 */
export const RAMAYAN_UPLIFT = {
  ao: { name: "ramayan ao", intensity: 0.92, radius: 1.05, falloff: 0.72, multiBounce: true },
  contactShadows: { intensity: 0.72, length: 0.72, thickness: 0.24, steps: 16 as const },
  terrainBump: 0.34,
  fogNearScale: 0.68,
  fogOpacityLift: 0.04,
  bloomScale: 1.38
} as const;

/** One act's atmospheric fog and bloom at uplift strength. */
function actAtmosphere(fog: { readonly color: string; readonly near: number; readonly far: number; readonly maxOpacity: number }, bloom: { readonly threshold: number; readonly intensity: number; readonly radius: number }) {
  return [
    effects.fog({ mode: "linear", color: fog.color, near: Math.round(fog.near * RAMAYAN_UPLIFT.fogNearScale), far: fog.far, maxOpacity: Math.min(0.72, fog.maxOpacity + RAMAYAN_UPLIFT.fogOpacityLift) }),
    effects.bloom({ threshold: Math.min(1.0, bloom.threshold), intensity: bloom.intensity * RAMAYAN_UPLIFT.bloomScale, radius: bloom.radius + 0.1 })
  ] as const;
}

/** Build the complete Aura3D scene for the simulation's current act. */
export function buildActScene(sim: EmberbowSim): { scene: AuraSceneBuilder; meta: ActWorldMeta } {
  const act = sim.act;
  const useIdol = idolEnabled();
  const s = scene()
    .background(act === "forest" ? "#1c2d27" : act === "crag" ? "#5c3648" : act === "flight" ? "#8c5460" : "#568ee0")
    .camera(camera.perspective({ position: [-0.25, 1.98, -32.2], target: [-0.4, 1.75, -14], fov: 52, near: 0.2, far: 440 }));

  // 1. Per-act stylized gradient sky, clouds, outdoor/sunset IBL, shadowed key + rim fill, warm hemisphere bounce, fog & bloom
  if (act === "valley") {
    s.add(
      sky.gradient({
        style: "stylized",
        zenith: "#124cc4",
        mid: [
          { color: "#3482ea", blend: [0.16, 0.58] },
          { color: "#8ac6fc", blend: [0.0, 0.24] }
        ],
        horizon: "#ffebc6",
        ground: "#3f6930",
        haze: { color: "#dce8f8", intensity: 0.18, falloff: 8 },
        clouds: { coverage: 0.30, speed: 0.42, color: "#fffaf0" },
        sun: {
          elevationDeg: 28,
          azimuthDeg: 24,
          color: "#ffe8aa",
          intensity: 1.72,
          glow: [
            { exponent: 12, intensity: 0.36 },
            { exponent: 95, intensity: 0.92 }
          ],
          discSize: 0.054,
          discSoftness: 0.34,
          discIntensity: 3.2
        },
        captureEnvironment: false,
        affectsFog: false
      })
    )
      .add(environments.preset("outdoor", { intensity: 0.58, background: false }))
      .add(lights.hemisphere({ skyColor: "#78b8ff", groundColor: "#334730", intensity: 0.64 }))
      .add(
        lights.directional({
          name: "sun-key",
          position: [-24, 34, 48],
          target: [0, 0, -14],
          color: "#ffe09e",
          intensity: 4.15,
          shadow: { filter: "pcss", lightSize: 0.44, softness: 1.25, bias: 0.0012, intensity: 0.94, contactHardening: true, fit: { center: [-1, 0, -10], extent: 56 } }
        })
      )
      .add(
        lights.directional({
          name: "valley-rim-fill",
          position: [26, 16, -42],
          target: [0, 1.5, -18],
          color: "#cfe6ff",
          intensity: 0.38
        })
      )
      .add(
        effects.godRays({
          name: "valley-sun-godrays",
          mode: "radial",
          source: "sun",
          intensity: 0.46,
          decay: 0.95,
          density: 0.88,
          medium: 0.06,
          color: "#ffe5a3",
          samples: 48
        })
      )
      .add(
        effects.colorGrade({
          name: "valley-polarized-grade",
          exposure: 1.02,
          // Soft highlights, a little more colour: sunlit leaves, bark and grass pass dark shade all over the view while he
          // runs, and at full highlights they flashed (WCAG 2.3.1). Shade stays dark; motionComfort.ts limits the rest.
          contrast: 1.08,
          saturation: 1.14,
          vibrance: 0.14,
          shadows: [0.92, 0.96, 1.06],
          midtones: [1.01, 1.0, 0.99],
          highlights: [0.735, 0.707, 0.658]
        })
      )
      .addMany([...actAtmosphere({ color: "#9cbfe8", near: 82, far: 215, maxOpacity: 0.36 }, { threshold: 1.12, intensity: 0.20, radius: 0.48 })]);
  } else if (act === "forest") {
    s.add(
      sky.gradient({
        style: "stylized",
        zenith: "#183635",
        mid: [{ color: "#38685a", blend: [0.05, 0.48] }],
        horizon: "#8cb898",
        ground: "#1f3529",
        haze: { color: "#76a084", intensity: 0.34, falloff: 5 },
        sun: {
          elevationDeg: 32,
          azimuthDeg: 24,
          color: "#eaf8cc",
          intensity: 1.18,
          glow: [{ exponent: 14, intensity: 0.32 }],
          discSize: 0.045,
          discIntensity: 1.95
        },
        captureEnvironment: false,
        affectsFog: false
      })
    )
      .add(environments.preset("outdoor", { intensity: 0.56, background: false }))
      .add(lights.hemisphere({ skyColor: "#8ed8b4", groundColor: "#334d3a", intensity: 0.74 }))
      .add(
        lights.directional({
          name: "canopy-key",
          position: [22, 40, 26],
          target: [0, -1, 6],
          color: "#e2f8c0",
          intensity: 3.3,
          shadow: { filter: "pcss", lightSize: 0.6, softness: 1.85, bias: 0.0016, intensity: 0.88, contactHardening: true, fit: { center: [0, 0, 5], extent: 48 } }
        })
      )
      .add(
        lights.directional({
          name: "forest-rim-fill",
          position: [-20, 14, -26],
          target: [0, 1, 6],
          color: "#a8e6c8",
          intensity: 0.52
        })
      )
      .add(
        effects.godRays({
          name: "forest-canopy-godrays",
          mode: "radial",
          source: "sun",
          intensity: 0.54,
          decay: 0.95,
          density: 0.85,
          medium: 0.16,
          color: "#d6f6be",
          samples: 48
        })
      )
      .addMany([...actAtmosphere({ color: "#5e8072", near: 30, far: 102, maxOpacity: 0.58 }, { threshold: 1.06, intensity: 0.3, radius: 0.54 })]);
  } else if (act === "crag") {
    s.add(
      sky.gradient({
        style: "stylized",
        zenith: "#3a285c",
        mid: [
          { color: "#a85c6e", blend: [0.14, 0.5] },
          { color: "#f6aa60", blend: [0.0, 0.22] }
        ],
        horizon: "#ffd482",
        ground: "#4d2f44",
        haze: { color: "#f5b374", intensity: 0.34, falloff: 6 },
        sun: {
          elevationDeg: 13,
          azimuthDeg: 18,
          color: "#ffe894",
          intensity: 1.68,
          glow: [
            { exponent: 10, intensity: 0.48 },
            { exponent: 95, intensity: 0.95 }
          ],
          discSize: 0.085,
          discSoftness: 0.3,
          discIntensity: 3.6
        },
        captureEnvironment: false,
        affectsFog: false
      })
    )
      .add(environments.preset("sunset", { intensity: 0.68, background: false }))
      .add(lights.hemisphere({ skyColor: "#ffbe90", groundColor: "#543548", intensity: 0.74 }))
      .add(
        lights.directional({
          name: "sunset-key",
          position: [18, 22, 44],
          target: [0, 5, 6],
          color: "#ffc878",
          intensity: 3.65,
          shadow: { filter: "pcss", lightSize: 0.55, softness: 1.7, bias: 0.0016, intensity: 0.88, contactHardening: true, fit: { center: [0, 4, 2], extent: 32 } }
        })
      )
      .add(
        lights.directional({
          name: "crag-rim-fill",
          position: [-16, 14, -24],
          target: [0, 4, 6],
          color: "#ffd6a8",
          intensity: 0.58
        })
      )
      .add(
        effects.godRays({
          name: "crag-sunset-godrays",
          mode: "radial",
          source: "sun",
          intensity: 0.6,
          decay: 0.95,
          density: 0.9,
          medium: 0.15,
          color: "#ffda8c",
          samples: 48
        })
      )
      .addMany([...actAtmosphere({ color: "#d18f75", near: 40, far: 155, maxOpacity: 0.44 }, { threshold: 1.06, intensity: 0.34, radius: 0.54 })]);
  } else {
    // Act 4: Canyon Sky-Flight
    s.add(
      sky.gradient({
        style: "stylized",
        zenith: "#5a3e74",
        mid: [
          { color: "#be7078", blend: [0.16, 0.52] },
          { color: "#f6b07a", blend: [0.0, 0.24] }
        ],
        horizon: "#ffdfa4",
        ground: "#cfaec0",
        haze: { color: "#ebb28e", intensity: 0.3, falloff: 6 },
        sun: {
          elevationDeg: 18,
          azimuthDeg: 12,
          color: "#ffecac",
          intensity: 1.38,
          glow: [
            { exponent: 10, intensity: 0.34 },
            { exponent: 100, intensity: 0.72 }
          ],
          discSize: 0.065,
          discSoftness: 0.3,
          discIntensity: 2.8
        },
        captureEnvironment: false,
        affectsFog: false
      })
    )
      .add(environments.preset("sunset", { intensity: 0.82, background: false }))
      .add(lights.hemisphere({ skyColor: "#ffd4ae", groundColor: "#7c5b6e", intensity: 0.84 }))
      .add(
        lights.directional({
          name: "canyon-sun",
          position: [40, 62, 120],
          target: [0, 14, 180],
          color: "#ffdc9e",
          intensity: 3.1,
          shadow: { softness: 2, bias: 0.002, fit: { center: [0, 16, 80], extent: 90 } }
        })
      )
      .addMany([...actAtmosphere({ color: "#dda38e", near: 96, far: 305, maxOpacity: 0.48 }, { threshold: 1.06, intensity: 0.3, radius: 0.54 })]);
  }

  s.add(effects.ambientOcclusion({ ...RAMAYAN_UPLIFT.ao })).add(effects.contactShadows({ ...RAMAYAN_UPLIFT.contactShadows }));

  // 2. Hero prince archer (rigged Idol `rmHeroPrince` + live held Recurve Bow, or procedural fallback under ?idol=off)
  if (useIdol) {
    const heroScale = riggedScaleFor(assets.rmHeroPrince, HUMANOID_TARGET_HEIGHT.rmHeroPrince);
    s.add(idolModelNode(assets.rmHeroPrince, "hero", { scale: heroScale, tint: HERO_TINT }));
    s.add(idolModelNode(assets.ebRecurveBow, "hero-bow", { scale: 0.92, castShadow: true, receiveShadow: false }));
  } else {
    s.add(buildArcherHeroNode("hero"));
  }

  // 3. Act-specific terrain, architecture, instanced flora, landmarks
  let interactiveGrass: ValleyInteractiveGrassRuntime | undefined;
  let livingWorlds: ValleyLivingWorldsRuntime | undefined;
  if (act === "valley") {
    interactiveGrass = createValleyInteractiveGrass();
    livingWorlds = createValleyLivingWorlds();
    addValleyWorld(s, sim, useIdol, interactiveGrass, livingWorlds);
  } else if (act === "forest") {
    addForestWorld(s, sim, useIdol);
  } else if (act === "crag") {
    addCragWorld(s, useIdol);
  } else {
    addFlightWorld(s, sim, useIdol);
  }

  // 4. Shrines (sunk slightly so stone plinth roots cleanly into hillside slopes)
  const shrineIds: string[] = [];
  for (const sh of sim.shrines) {
    shrineIds.push(sh.id);
    if (useIdol) {
      s.add(buildIdolShrineGroup(sh.id).position(sh.x, sh.y - 0.26, sh.z));
    } else {
      s.add(buildShrineNode(sh.id).position(sh.x, sh.y, sh.z));
    }
  }

  // 5. Hearth camps (Valley + Flight cliff camps)
  const campIds: number[] = [];
  for (const camp of sim.camps) {
    campIds.push(camp.id);
    if (useIdol) {
      s.add(buildIdolHearthGroup(`hearth-${camp.id}`).position(camp.x, camp.y, camp.z));
      s.add(buildIdolBannerTorch(`camp-flag-${camp.id}-a`, false).position(camp.x - 3.6, camp.y, camp.z - 2.4).rotate(0, 0.4, 0));
      s.add(buildIdolBannerTorch(`camp-flag-${camp.id}-b`, true).position(camp.x + 3.6, camp.y, camp.z + 2.2).rotate(0, -0.5, 0));
    } else {
      s.add(buildHearthAltarNode(`hearth-${camp.id}`).position(camp.x, camp.y, camp.z));
      s.add(buildBannerTorchNode(`camp-flag-${camp.id}-a`, false).position(camp.x - 3.6, camp.y, camp.z - 2.4).rotate(0, 0.4, 0));
      s.add(buildBannerTorchNode(`camp-flag-${camp.id}-b`, true).position(camp.x + 3.6, camp.y, camp.z + 2.2).rotate(0, -0.5, 0));
    }
  }

  // 6. Enemies (rigged Idol Demon Sentries, Armored Footmen, Giants + held Demon Spears)
  const enemyIds: string[] = [];
  for (const e of sim.enemies) {
    enemyIds.push(e.id);
    if (useIdol) {
      const asset = e.kind === "sentry" ? assets.ebDemonSentry : assets.rmDemonFootman;
      const targetH = e.kind === "giant" ? 3.25 : e.kind === "footman" ? HUMANOID_TARGET_HEIGHT.rmDemonFootman : HUMANOID_TARGET_HEIGHT.ebDemonSentry;
      s.add(
        idolModelNode(asset, e.id, {
          position: [e.x, e.y, e.z],
          rotation: [0, e.yaw, 0],
          scale: riggedScaleFor(asset, targetH)
        })
      );
      if (e.kind !== "giant") {
        s.add(
          idolModelNode(assets.rmDemonSpear, `${e.id}-weapon`, {
            position: [e.x, e.y + 0.5, e.z],
            scale: e.kind === "footman" ? 1.0 : 0.92,
            castShadow: false,
            receiveShadow: false
          })
        );
      }
    } else {
      s.add(buildEnemyNode(e.id, e.kind).position(e.x, e.y, e.z).rotate(0, e.yaw, 0));
    }
  }

  // 7. Pooled projectiles (arrows, spears, boulders)
  const arrowSpec = buildArrowProjectileSpec();
  const boulderSpec = mergeRawMeshes([paintMeshColors(icosphereFacetMesh(0.68, 1, 0.2, 5), "#7a6354")]);
  for (let i = 0; i < POOL_PROJECTILES; i++) {
    const isBoulderSlot = i >= POOL_PROJECTILES - 6;
    s.add(
      geometry
        .custom(isBoulderSlot ? boulderSpec : arrowSpec, {
          name: `proj-${i}`,
          material: isBoulderSlot ? MAT_MOSS_ROCK : MAT_GOLD_GLOW,
          castShadow: false
        })
        .position(0, -100, 0)
        .scale([0.01, 0.01, 0.01])
        .runtime({ id: `proj-${i}` })
    );
  }

  // 8. Pooled burst VFX: sleek hollow radiant filigree rings + directional spark rays (zero opaque/muddy blobs!)
  const burstSpec = buildRadiantBurstSpec();
  const matBurstEmber = buildRadiantBurstMaterial([1.22, 0.46, 0.08], [1.62, 1.14, 0.42]);
  const matBurstShrine = buildRadiantBurstMaterial([0.22, 0.78, 1.35], [0.82, 1.34, 1.65]);
  const matBurstGold = buildRadiantBurstMaterial([1.32, 0.94, 0.22], [1.65, 1.48, 0.86]);
  for (let i = 0; i < POOL_BURSTS; i++) {
    const mat = i % 3 === 0 ? matBurstEmber : i % 3 === 1 ? matBurstShrine : matBurstGold;
    s.add(
      geometry
        .custom(burstSpec, { name: `burst-${i}`, material: mat, castShadow: false, receiveShadow: false })
        .position(0, -100, 0)
        .scale([0.001, 0.001, 0.001])
        .runtime({ id: `burst-${i}` })
    );
  }

  const ringIds = sim.rings.map((r) => r.id);
  const wildlifeIds = sim.wildlife.map((w) => w.id);
  const v64 = createRamayanV64Enhancements(act, sim);
  for (const v64Node of v64.nodes) {
    s.add(v64Node);
  }
  const groundFx = createGroundFx(act);
  for (const node of groundFx?.nodes ?? []) s.add(node);
  return {
    scene: s,
    meta: {
      act,
      useIdol,
      enemyIds,
      shrineIds,
      campIds,
      ringIds,
      wildlifeIds,
      ...(interactiveGrass ? { interactiveGrass } : {}),
      ...(livingWorlds ? { livingWorlds } : {}),
      v64,
      banners: bannerSpots(act, sim),
      ...(groundFx ? { groundFx } : {}),
      ...(act === "forest" ? { groundCover: new GroundCover() } : {})
    }
  };
}

function addValleyWorld(
  s: AuraSceneBuilder,
  sim: EmberbowSim,
  useIdol: boolean,
  interactiveGrass?: ValleyInteractiveGrassRuntime,
  livingWorlds?: ValleyLivingWorldsRuntime
): void {
  const smooth = (a: number, b: number, x: number): number => {
    const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return u * u * (3 - 2 * u);
  };

  // Vertex colors carry smooth biome masks [r = earthen trail/courtyard, g = meadow lushness, b = riverbank sand/pebble]
  // consumed by the paired GLSL+WGSL world-space triplanar + multi-octave hex-noise terrain shader.
  const terrainSpec = buildTerrainMeshSpec(
    "ramayan-terrain-valley-v5",
    136,
    136,
    120,
    120,
    0,
    0,
    valleyHeight,
    (x, y, z) => {
      const rx = valleyRiverCenterX(z);
      const rw = valleyRiverHalfWidth(z);
      const dRiver = Math.abs(x - rx);

      const dYard = Math.hypot(x + 2.2, z + 23.8);
      const yardMask = 1 - smooth(6.2, 9.8, dYard);
      const northPath = (1 - smooth(1.6, 3.8, Math.abs(x))) * smooth(-28, -23, z) * (1 - smooth(38, 42, z));
      const fordPath = (1 - smooth(1.8, 4.0, Math.abs(z + 12))) * smooth(-3, 1, x) * (1 - smooth(27, 32, x));
      const campClear = 1 - smooth(3.4, 6.4, Math.hypot(x + 22.5, z - 22));
      const highFade = 1 - smooth(2.6, 4.4, y);
      const bankMask = 1 - smooth(rw * 0.78, rw + 2.8, dRiver);
      const fordMask = isOnValleyFord(x, z) ? 0.65 : 0;
      const pathMask = Math.max(yardMask, northPath, fordPath, campClear) * highFade * (1 - bankMask * 0.65);
      const lush = Math.sin(x * 0.14 + z * 0.12) * 0.5 + 0.5;
      return [pathMask, lush, Math.min(1, Math.max(bankMask, fordMask))] as const;
    }
  );
  s.add(
    geometry.custom(terrainSpec, {
      name: "valley-terrain",
      material: buildValleyTerrainMaterial(),
      receiveShadow: true,
      castShadow: false
    })
  );

  // Real animated sunlit flowing river water (paired GLSL + WGSL shader following the winding river channel
  // with multi-wave ripples, turquoise-to-sapphire depth gradient, caustics, Fresnel sky reflections, sun glints, and shore/ford foam).
  s.add(
    geometry
      .custom(buildValleyRiverGeometry(), {
        name: "valley-river",
        material: buildValleyRiverWaterMaterial(),
        receiveShadow: true,
        castShadow: false
      })
      .position(0, VALLEY_WATER_Y, 0)
  );

  // Stepping ford stones across river at z = -12
  const fordRockSpec = mergeRawMeshes([paintMeshColors(icosphereFacetMesh(0.9, 1, 0.16, 8), "#8f8b80")]);
  const fordTransforms: AuraTransformSpec[] = [];
  for (let i = 0; i < 8; i++) {
    const fx = 8.2 + i * 1.45;
    const fz = -12 + Math.sin(i * 1.3) * 0.85;
    fordTransforms.push({ position: [fx, VALLEY_WATER_Y + 0.08, fz], scale: [1.1, 0.34, 1.0], rotation: [0, i * 0.7, 0] });
  }
  s.add(instances.custom(fordRockSpec, { name: "ford-stones", transforms: fordTransforms, material: MAT_MOSS_ROCK }));

  // Slanting golden morning sunbeams piercing the hero banyan canopy into the sage clearing and river bank.
  s.add(
    effects.volumetricBeam({
      name: "valley-sunbeam-1",
      position: [-5.5, 13.5, -19.5],
      direction: [0.36, -0.82, -0.44],
      length: 19,
      endRadius: 3.1,
      color: "#ffe7a4",
      intensity: 0.88,
      falloff: 1.35,
      edgeSoftness: 0.72,
      noise: 0.30
    })
  );
  s.add(
    effects.volumetricBeam({
      name: "valley-sunbeam-2",
      position: [1.8, 14.5, -16.5],
      direction: [0.32, -0.84, -0.43],
      length: 21,
      endRadius: 3.5,
      color: "#ffe296",
      intensity: 0.82,
      falloff: 1.38,
      edgeSoftness: 0.74,
      noise: 0.32
    })
  );
  s.add(
    effects.volumetricBeam({
      name: "valley-sunbeam-3",
      position: [8.5, 15.0, -7],
      direction: [0.32, -0.86, -0.39],
      length: 24,
      endRadius: 4.8,
      color: "#ffecb4",
      intensity: 0.72,
      falloff: 1.42,
      edgeSoftness: 0.75,
      noise: 0.28
    })
  );
  s.add(
    effects
      .particles({
        name: "valley-pollen",
        emitter: "ambient",
        color: "#ffe894",
        particleCount: 160,
        radius: 16,
        height: 5.5,
        intensity: 0.55,
        speed: 0.2
      })
      .position(-2.0, 1.6, -21.0)
  );

  // Hero's hermitage cottage + Kolam courtyard chalk lotus + Seated Meditating Sage + Peacock Boulder + Hero Banyan
  const [hx, , hz] = VALLEY_LANDMARKS.hut;
  const [kx, , kz] = VALLEY_LANDMARKS.spawn;
  const [sgx, , sgz] = VALLEY_LANDMARKS.sage;
  const [prx, , prz] = VALLEY_LANDMARKS.peacockRock;
  const [hbx, , hbz] = VALLEY_LANDMARKS.heroBanyan;
  const [gx, , gz] = VALLEY_LANDMARKS.thornGate;

  s.add(
    geometry
      .custom(buildKolamInlaySpec(), { name: "valley-kolam", material: MAT_WHITE_CHALK, castShadow: false, receiveShadow: true })
      .position(kx, valleyHeight(kx, kz) + 0.02, kz)
  );

  if (useIdol) {
    s.add(
      idolModelNode(assets.rmForestHut, "valley-hut", {
        position: [hx, valleyHeight(hx, hz) - 0.1, hz],
        rotation: [0, -0.65, 0],
        scale: 1.05
      })
    );
    // Colossal hero sunlit Banyan overarching the meditating sage on the right of the opening frame
    s.add(
      idolModelNode(assets.rmSunlitBanyan, "hero-banyan", {
        position: [hbx, valleyHeight(hbx, hbz) - 0.2, hbz],
        rotation: [0, 0.85, 0],
        scale: 1.38
      })
    );
    // Wide mossy granite meditation boulder + serene seated cross-legged Elder Sage facing the hero
    const sageGroundY = valleyHeight(sgx, sgz);
    const sageYaw = Math.atan2(kx - sgx, kz - sgz);
    s.add(
      idolModelNode(assets.rmMossBoulder, "sage-boulder", {
        position: [sgx, sageGroundY - 0.12, sgz],
        rotation: [0, 0.35, 0],
        scale: 1.35
      })
    );
    s.add(
      idolModelNode(assets.rmMeditatingSage, "elder-sage", {
        position: [sgx, sageGroundY + 0.78, sgz],
        rotation: [0, sageYaw, 0],
        scale: 0.92
      })
    );
    // Smooth mossy granite perch boulder right in front of the hero for the iridescent peacock
    s.add(
      idolModelNode(assets.rmMossBoulder, "peacock-boulder", {
        position: [prx, valleyHeight(prx, prz) - 0.08, prz],
        rotation: [0, 1.25, 0],
        scale: 1.1
      })
    );
    s.add(buildIdolThornGateGroup("thorn-gate").position(gx, valleyHeight(gx, gz), gz));
  } else {
    s.add(buildForestHutNode("valley-hut").position(hx, valleyHeight(hx, hz), hz).rotate(0, -0.55, 0));
    s.add(buildElderSageNode("elder-sage").position(sgx, valleyHeight(sgx, sgz), sgz).rotate(0, 2.4, 0));
    s.add(buildThornGateNode("thorn-gate").position(gx, valleyHeight(gx, gz), gz));
  }

  // Lifelike rigged wildlife (Spotted Chital Deer in clearing, Indian Blue Peacock on mossy boulder, Golden Deer in eastern meadow)
  for (const w of sim.wildlife) {
    if (useIdol) {
      const asset =
        w.kind === "peacock"
          ? assets.ebPeacock
          : w.kind === "goldenDeer"
            ? assets.rmGoldenDeer
            : assets.ebSpottedDeer;
      const h = w.kind === "peacock" ? 1.22 : w.kind === "goldenDeer" ? 1.36 : 1.32;
      s.add(
        idolModelNode(asset, w.id, {
          position: [w.x, w.y, w.z],
          rotation: [0, w.yaw, 0],
          scale: riggedScaleFor(asset, h)
        })
      );
    } else if (w.kind === "peacock") {
      s.add(buildPeacockNode(w.id).position(w.x, w.y, w.z).rotate(0, w.yaw, 0));
    } else {
      s.add(buildDeerNode(w.id, w.kind === "goldenDeer").position(w.x, w.y, w.z).rotate(0, w.yaw, 0));
    }
  }

  // Instanced sunlit Banyan trees synced 1:1 with VALLEY_TREE_SPOTS solid physics colliders!
  const treeTransforms: AuraTransformSpec[] = VALLEY_TREE_SPOTS.map(([tx, tz, sc], i) => ({
    position: [tx, valleyHeight(tx, tz) - 0.2, tz],
    rotation: [0, hashDet(i) * Math.PI * 2, 0],
    scale: [sc, sc, sc]
  }));

  if (useIdol) {
    s.add(
      instances.model(assets.rmSunlitBanyan, {
        name: "valley-banyans",
        transforms: treeTransforms,
        scaleMode: "world",
        castShadow: true,
        receiveShadow: true
      })
    );

    // Dense continuous wildflower & sunlit meadow grass borders framing the earthen courtyard + meadows (1 GPU draw call!)
    const flowerTransforms: AuraTransformSpec[] = [];
    // 1. Curated lush ring around the opening earthen clearing (matches storybook meadow border!)
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      // Leave clean open walk gaps toward the north trail & eastern ford
      const rad = 8.4 + hashDet(i * 11 + 3) * 2.2;
      const fx = -2.0 + Math.cos(a) * rad;
      const fz = -23.5 + Math.sin(a) * rad;
      if (Math.abs(fx) < 2.2 && fz > -20) continue; // open northern path
      if (Math.hypot(fx - kx, fz - kz) < 5.6) continue; // keep Kolam crisp & clear
      if (Math.hypot(fx - sgx, fz - sgz) < 2.0) continue;
      if (Math.hypot(fx - prx, fz - prz) < 1.8) continue;
      if (Math.hypot(fx - hx, fz - hz) < 3.4) continue;
      const sc = 0.85 + hashDet(i * 7 + 2) * 0.45;
      flowerTransforms.push({
        position: [fx, valleyHeight(fx, fz) - 0.05, fz],
        rotation: [0, a * 1.9, 0],
        scale: [sc, sc, sc]
      });
    }
    // 2. Valley-wide sunlit wildflower & grass patches
    for (let i = 0; i < 72; i++) {
      const angle = hashDet(i * 5 + 1) * Math.PI * 2;
      const rad = 11.5 + hashDet(i * 5 + 2) * 34;
      const fx = Math.cos(angle) * rad;
      const fz = Math.sin(angle) * rad;
      const rx = valleyRiverCenterX(fz);
      if (Math.abs(fx - rx) < valleyRiverHalfWidth(fz) + 2.0) continue;
      if (Math.hypot(fx + 2.0, fz + 23.5) < 8.8) continue;
      if (Math.abs(fx) < 2.8 && fz > -24 && fz < 39) continue;
      const sc = 0.78 + hashDet(i * 5 + 3) * 0.6;
      flowerTransforms.push({
        position: [fx, valleyHeight(fx, fz) - 0.05, fz],
        rotation: [0, angle * 2.3, 0],
        scale: [sc, sc, sc]
      });
    }
    s.add(
      instances.model(assets.rmMeadowFlowers, {
        name: "valley-flowers",
        transforms: flowerTransforms,
        scaleMode: "world",
        castShadow: false,
        receiveShadow: true
      })
    );

    // Secondary fern accents nestled beneath the banyans and along the riverbanks (1 GPU draw call!)
    const fernTransforms: AuraTransformSpec[] = [];
    for (let i = 0; i < 58; i++) {
      const angle = hashDet(i * 3 + 17) * Math.PI * 2;
      const rad = 9.0 + hashDet(i * 3 + 19) * 35;
      const fx = Math.cos(angle) * rad;
      const fz = Math.sin(angle) * rad;
      const rx = valleyRiverCenterX(fz);
      if (Math.abs(fx - rx) < valleyRiverHalfWidth(fz) + 1.6) continue;
      if (Math.hypot(fx + 2.0, fz + 23.5) < 8.4) continue;
      const sc = 0.75 + hashDet(i * 3 + 23) * 0.65;
      fernTransforms.push({
        position: [fx, valleyHeight(fx, fz) - 0.04, fz],
        rotation: [0, angle * 2.1, 0],
        scale: [sc, sc, sc]
      });
    }
    s.add(
      instances.model(assets.rmFernClump, {
        name: "valley-ferns",
        transforms: fernTransforms,
        scaleMode: "world",
        castShadow: false,
        receiveShadow: true
      })
    );

    // Dramatic sandstone rim cliffs + majestic hilltop sandstone citadel on the distant horizon
    const cliffTransforms: AuraTransformSpec[] = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.18;
      const r = 76 + hashDet(i + 50) * 14;
      cliffTransforms.push({
        position: [Math.cos(a) * r, -6, Math.sin(a) * r],
        rotation: [0, a, 0],
        scale: [0.85 + hashDet(i) * 0.35, 0.72 + hashDet(i + 9) * 0.35, 0.85]
      });
    }
    s.add(
      instances.model(assets.rmCanyonSpire, {
        name: "valley-cliffs",
        transforms: cliffTransforms,
        scaleMode: "world",
        castShadow: false,
        receiveShadow: false
      })
    );
    s.add(
      idolModelNode(assets.rmSandstoneCitadel, "valley-citadel", {
        position: [44, 8, 108],
        rotation: [0, -0.45, 0],
        scale: 1.58,
        castShadow: false,
        receiveShadow: false
      })
    );
  } else {
    const treeSlots = buildBanyanTreeSpec("valley");
    s.add(instances.custom(mergeRawMeshes([treeSlots[0]!.mesh]), { name: "valley-trunks", transforms: treeTransforms, material: MAT_BARK, castShadow: true }));
    s.add(instances.custom(mergeRawMeshes([treeSlots[1]!.mesh]), { name: "valley-canopies", transforms: treeTransforms, material: MAT_LEAF_VALLEY, castShadow: true }));

    const grassBlade = (rotY: number, tilt: number, h: number) =>
      transformMesh(paintMeshColors(latheMesh([[0.08, 0], [0.055, h * 0.45], [0.015, h]], 5), "#5ea832"), {
        pos: [Math.sin(rotY) * 0.14, 0, Math.cos(rotY) * 0.14],
        rot: [tilt, rotY, tilt * 0.4]
      });
    const grassTuftSpec = mergeRawMeshes([grassBlade(0, 0.24, 0.46), grassBlade(1.25, 0.28, 0.52), grassBlade(2.5, 0.22, 0.44), grassBlade(3.75, 0.26, 0.5), grassBlade(5.0, 0.25, 0.42)]);
    const blossomSpec = mergeRawMeshes([
      transformMesh(icosphereSmoothMesh(0.11, 1), { pos: [0, 0.22, 0], scale: [1.1, 0.72, 1.1] }),
      transformMesh(icosphereSmoothMesh(0.09, 1), { pos: [0.14, 0.17, 0.08], scale: [1.1, 0.72, 1.1] })
    ]);
    const gTf: AuraTransformSpec[] = [];
    const mTf: AuraTransformSpec[] = [];
    const hTf: AuraTransformSpec[] = [];
    for (let i = 0; i < 120; i++) {
      const a = hashDet(i * 3 + 1) * Math.PI * 2;
      const rad = 6.2 + hashDet(i * 3 + 2) * 38;
      const fx = Math.cos(a) * rad;
      const fz = Math.sin(a) * rad;
      if (Math.abs(fx - valleyRiverCenterX(fz)) < valleyRiverHalfWidth(fz) + 1.6) continue;
      const tf: AuraTransformSpec = { position: [fx, valleyHeight(fx, fz), fz], rotation: [0, a, 0], scale: [1, 1, 1] };
      if (i % 5 === 0) mTf.push(tf);
      else if (i % 7 === 0) hTf.push(tf);
      else gTf.push(tf);
    }
    s.add(instances.custom(grassTuftSpec, { name: "valley-grass", transforms: gTf, material: MAT_GRASS_TUFT, castShadow: false }));
    s.add(instances.custom(blossomSpec, { name: "valley-marigolds", transforms: mTf, material: MAT_MARIGOLD, castShadow: false }));
    s.add(instances.custom(blossomSpec, { name: "valley-hibiscus", transforms: hTf, material: MAT_HIBISCUS, castShadow: false }));

    const cliffSpec = buildCliffSpireSpec(11, 11, 22);
    const cliffTransforms: AuraTransformSpec[] = [];
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + 0.15;
      const r = 64 + hashDet(i + 50) * 14;
      cliffTransforms.push({ position: [Math.cos(a) * r, -2, Math.sin(a) * r], rotation: [0, a, 0], scale: [1.3, 1.1, 1.2] });
    }
    s.add(instances.custom(cliffSpec, { name: "valley-cliffs", transforms: cliffTransforms, material: MAT_SANDSTONE, castShadow: false }));
    s.add(geometry.custom(buildDistantCitadelSpec(), { name: "valley-citadel", material: MAT_SANDSTONE, castShadow: false }).position(-58, 12, 108).rotate(0, 0.45, 0));
  }

  // Wave-3/6.4 nature & environmental storytelling:
  // - Multi-seed botanical oak, palm & pine groves (`world.tree` alpha-cutout sprays + grooved bark)
  // - 10,000-blade shadowed touch-reactive GPU meadow grass (`world.interactiveGrass`)
  // - Backlit headwaters waterfall, ancient Deccan viaduct arches, mossy riverside boulders, golden motes & sky birds
  for (const groveNode of buildValleyProceduralGroveNodes()) {
    s.add(groveNode);
  }
  if (interactiveGrass) {
    s.add(interactiveGrass.node);
  }
  if (livingWorlds) {
    for (const livingNode of livingWorlds.nodes) {
      s.add(livingNode);
    }
  }
  for (const storyNode of buildValleyStorytellingNodes(useIdol)) {
    s.add(storyNode);
  }
}

function addForestWorld(s: AuraSceneBuilder, _sim: EmberbowSim, useIdol: boolean): void {
  const cMoss = srgbTuple("#e4f0e0");
  const cDirt = srgbTuple("#cbb69c");
  const cStone = srgbTuple("#bcc2b8");

  const terrainSpec = buildTerrainMeshSpec(
    "ramayan-terrain-forest-v2",
    68,
    92,
    48,
    60,
    0,
    2,
    forestHeight,
    (x, _y, z) => {
      const onTrail = Math.abs(x) < 3.4 && z < 8;
      const inArena = Math.hypot(x, z - 20) < 15.5;
      if (inArena) return mixRgb(cDirt, cStone, 0.35);
      if (onTrail) return cDirt;
      return cMoss;
    }
  );
  s.add(
    geometry.custom(terrainSpec, {
      name: FOREST_FLOOR,
      material: material.pbr({
        color: "#ffffff",
        texture: assets.rmForestMoss,
        bumpMap: assets.rmForestMoss,
        bumpFactor: RAMAYAN_UPLIFT.terrainBump,
        sampling: { wrap: "repeat" },
        textureAnisotropy: 8,
        roughness: 0.94,
        metallic: 0.0
      }),
      receiveShadow: true,
      castShadow: false
    })
  );

  s.add(
    geometry
      .custom(terrainSpec, { name: "forest floor cover", material: material.pbr({ color: MOSS_AVERAGE, roughness: 0.94, metallic: 0 }), receiveShadow: true, castShadow: false })
      .position(0, COVER_LIFT, 0)
      .runtime({ id: FOREST_COVER_ID })
  );

  // Colossal mossy rainforest canopy trees synced 1:1 with FOREST_TREE_SPOTS solid physics colliders!
  const transforms: AuraTransformSpec[] = FOREST_TREE_SPOTS.map(([tx, tz, sc], i) => ({
    position: [tx, forestHeight(tx, tz) - 0.65, tz],
    rotation: [0, i * 1.1, 0],
    scale: [sc, sc, sc]
  }));

  if (useIdol) {
    s.add(
      instances.model(assets.rmShadowTree, {
        name: "forest-shadow-trees",
        transforms,
        scaleMode: "world",
        castShadow: true,
        receiveShadow: true
      })
    );
  } else {
    const treeSlots = buildBanyanTreeSpec("shadow");
    s.add(instances.custom(mergeRawMeshes([treeSlots[0]!.mesh]), { name: "forest-trunks", transforms, material: MAT_BARK_DARK, castShadow: true }));
    s.add(instances.custom(mergeRawMeshes([treeSlots[1]!.mesh]), { name: "forest-canopies", transforms, material: MAT_LEAF_SHADOW, castShadow: true }));
  }

  // Atmospheric sun shafts piercing the emerald shadow canopy
  s.add(
    effects.volumetricBeam({
      name: "forest-shaft-1",
      position: [-6, 17, -14],
      direction: [0.22, -0.95, 0.18],
      length: 22,
      endRadius: 5.5,
      color: "#d4f0be",
      intensity: 0.65
    })
  );
  s.add(
    effects.volumetricBeam({
      name: "forest-shaft-2",
      position: [4, 16, 19],
      direction: [-0.15, -0.96, 0.12],
      length: 24,
      endRadius: 7.5,
      color: "#c2e8b8",
      intensity: 0.72
    })
  );

  // Flickering crimson war-banner torches synced 1:1 with FOREST_TORCH_SPOTS solid physics colliders
  for (let i = 0; i < FOREST_TORCH_SPOTS.length; i++) {
    const [tx, tz] = FOREST_TORCH_SPOTS[i]!;
    if (useIdol) {
      s.add(buildIdolBannerTorch(`forest-torch-${i}`, true).position(tx, forestHeight(tx, tz), tz).rotate(0, i % 2 === 0 ? 0.4 : -0.4, 0));
    } else {
      s.add(buildBannerTorchNode(`forest-torch-${i}`, true).position(tx, forestHeight(tx, tz), tz).rotate(0, i % 2 === 0 ? 0.4 : -0.4, 0));
    }
  }

  // Bioluminescent emerald mushroom clusters along the mossy trail (1 GPU instanced draw call!)
  const mushTransforms: AuraTransformSpec[] = [];
  for (let i = 0; i < 30; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const mx = side * (4.2 + hashDet(i * 5 + 1) * 7.2);
    const mz = -30 + hashDet(i * 5 + 2) * 58;
    const sc = useIdol ? 0.75 + hashDet(i * 5 + 3) * 0.65 : 0.28 + hashDet(i * 5 + 3) * 0.34;
    mushTransforms.push({ position: [mx, forestHeight(mx, mz) - 0.03, mz], scale: [sc, sc, sc], rotation: [0, i * 1.3, 0] });
  }
  if (useIdol) {
    s.add(
      instances.model(assets.rmGlowingMushroom, {
        name: "forest-mushrooms",
        transforms: mushTransforms,
        scaleMode: "world",
        castShadow: false,
        receiveShadow: true
      })
    );
  } else {
    const mushSpec = mergeRawMeshes([latheMesh([[0.08, 0], [0.06, 0.34], [0.34, 0.36], [0.24, 0.56], [0.02, 0.64]], 10)]);
    s.add(instances.custom(mushSpec, { name: "forest-mushrooms", transforms: mushTransforms, material: MAT_BIO_MUSHROOM, castShadow: false }));
  }

  // Towering 3.45 m Ash-Club Fiend Boss + live held War Club + slam telegraph ring
  if (useIdol) {
    s.add(
      idolModelNode(assets.ebAshFiendBoss, "boss-fiend", {
        position: FOREST_LANDMARKS.bossSpawn,
        rotation: [0, Math.PI, 0],
        scale: riggedScaleFor(assets.ebAshFiendBoss, HUMANOID_TARGET_HEIGHT.ebAshFiendBoss)
      })
    );
    s.add(
      idolModelNode(assets.ebWarClub, "boss-fiend-weapon", {
        position: [FOREST_LANDMARKS.bossSpawn[0] + 1.1, FOREST_LANDMARKS.bossSpawn[1] + 1.2, FOREST_LANDMARKS.bossSpawn[2]],
        scale: 1.0,
        castShadow: true,
        receiveShadow: false
      })
    );
  } else {
    s.add(buildBossFiendNode("boss-fiend").position(FOREST_LANDMARKS.bossSpawn[0], FOREST_LANDMARKS.bossSpawn[1], FOREST_LANDMARKS.bossSpawn[2]));
  }

  s.add(
    primitives
      .torus({
        name: "boss-telegraph",
        size: [1, 1, 1],
        material: MAT_EMBER_GLOW,
        castShadow: false
      })
      .position(0, -100, 0)
      .rotate(Math.PI / 2, 0, 0)
      .scale([0.01, 0.01, 0.01])
      .runtime({ id: "boss-telegraph" })
  );

  // Northern Crag Portal archway (opens once boss is defeated)
  const [px, , pz] = FOREST_LANDMARKS.cragPortal;
  if (useIdol) {
    s.add(buildIdolThornGateGroup("crag-portal").position(px, forestHeight(px, pz), pz));
  } else {
    s.add(buildThornGateNode("crag-portal").position(px, forestHeight(px, pz), pz));
  }
}

function addCragWorld(s: AuraSceneBuilder, useIdol: boolean): void {
  const cPlum = srgbTuple("#68475a");
  const cStep = srgbTuple("#8f5d66");
  const cRim = srgbTuple("#b87562");

  const terrainSpec = buildTerrainMeshSpec(
    "ramayan-terrain-crag",
    32,
    46,
    36,
    56,
    0,
    2,
    cragHeight,
    (x, y, _z) => {
      if (Math.abs(x) < 4.5) return mixRgb(cStep, cRim, y / 8);
      return mixRgb(cPlum, cStep, y / 8);
    }
  );
  s.add(
    geometry.custom(terrainSpec, {
      name: "crag-terrain",
      material: material.pbr({ color: "#ffffff", roughness: 0.86 }),
      receiveShadow: true,
      castShadow: false
    })
  );

  // Stratified sunset cliff walls framing an open blazing golden sky behind the Golden Sun-Eagle!
  if (useIdol) {
    const cliffTransforms: AuraTransformSpec[] = [
      { position: [-23, -8, 2], scale: [0.58, 0.72, 0.65], rotation: [0, 0.3, 0] },
      { position: [23, -8, 2], scale: [0.58, 0.72, 0.65], rotation: [0, -0.4, 0] },
      { position: [-42, -16, 48], scale: [1.05, 1.1, 1.0], rotation: [0, 0.8, 0] },
      { position: [44, -14, 54], scale: [1.08, 1.15, 1.05], rotation: [0, -0.6, 0] }
    ];
    s.add(
      instances.model(assets.rmCanyonSpire, {
        name: "crag-cliffs",
        transforms: cliffTransforms,
        scaleMode: "world",
        castShadow: false,
        receiveShadow: false
      })
    );
  } else {
    const spireSpec = buildCliffSpireSpec(23, 8.5, 28);
    const cliffTransforms: AuraTransformSpec[] = [
      { position: [-15.5, -4, 4], scale: [1.1, 0.85, 1.3], rotation: [0, 0.3, 0] },
      { position: [15.5, -4, 4], scale: [1.1, 0.85, 1.3], rotation: [0, -0.4, 0] },
      { position: [-34, -14, 48], scale: [2.1, 1.65, 2.0], rotation: [0, 0.8, 0] },
      { position: [36, -12, 54], scale: [2.2, 1.7, 2.1], rotation: [0, -0.6, 0] }
    ];
    s.add(instances.custom(spireSpec, { name: "crag-cliffs", transforms: cliffTransforms, material: MAT_CRAG_STONE, castShadow: false }));
  }

  // Giant stick nest + Majestic Golden Sun-Eagle perched at the summit!
  const [ex, ey, ez] = CRAG_LANDMARKS.eagleNest;
  s.add(
    primitives
      .torus({ name: "eagle-nest", size: [4.8, 4.8, 1.2], material: MAT_BARK_DARK, castShadow: true })
      .position(ex, ey - 0.15, ez)
      .rotate(Math.PI / 2, 0, 0)
  );
  if (useIdol) {
    s.add(
      idolModelNode(assets.ebSunEagle, "crag-eagle", {
        position: [ex, ey + 0.15, ez],
        rotation: [0, Math.PI, 0],
        scale: 1.08,
        castShadow: true,
        receiveShadow: true
      })
    );
    s.add(buildIdolBannerTorch("crag-flag-l", true).position(-6.5, cragHeight(-6.5, 11), 11).rotate(0, 0.5, 0));
    s.add(buildIdolBannerTorch("crag-flag-r", true).position(6.5, cragHeight(6.5, 11), 11).rotate(0, -0.5, 0));
  } else {
    s.add(buildSunEagleNode("crag-eagle", false).position(ex, ey + 1.45, ez).rotate(0, Math.PI, 0).scale([1.18, 1.18, 1.18]));
    s.add(buildBannerTorchNode("crag-flag-l", true).position(-6.5, cragHeight(-6.5, 11), 11).rotate(0, 0.5, 0));
    s.add(buildBannerTorchNode("crag-flag-r", true).position(6.5, cragHeight(6.5, 11), 11).rotate(0, -0.5, 0));
  }
}

function addFlightWorld(s: AuraSceneBuilder, sim: EmberbowSim, useIdol: boolean): void {
  // Colossal Golden Sun-Eagle soaring overhead with twin hanging harness ropes carrying the hero!
  if (useIdol) {
    s.add(
      idolModelNode(assets.ebSunEagle, "flight-eagle", {
        position: [0, 17, 0],
        rotation: [1.14, 0, 0],
        scale: 1.06,
        castShadow: true,
        receiveShadow: true
      })
    );
    s.add(
      geometry
        .custom(buildFlightHarnessSpec(), { name: "flight-harness", material: MAT_LEATHER, castShadow: false })
        .position(0, 17, 0)
        .runtime({ id: "flight-harness" })
    );
  } else {
    s.add(buildSunEagleNode("flight-eagle", true).position(0, 17, 0));
  }

  // Misty cream-rose cloud sea + billowing soft cloud banks drifting below the canyon spires
  s.add(
    primitives
      .plane({
        name: "flight-cloud-sea",
        size: [260, 1, FLIGHT_LENGTH + 260],
        material: material.pbr({ color: "#ebd8cf", roughness: 0.96, emissive: "#c49ca6", emissiveIntensity: 0.18 }),
        castShadow: false,
        receiveShadow: false
      })
      .position(0, -13, FLIGHT_LENGTH * 0.45)
  );
  const cloudPuffSpec = mergeRawMeshes([
    transformMesh(icosphereSmoothMesh(8.5, 2), { pos: [0, 0, 0], scale: [1.5, 0.42, 1.3] }),
    transformMesh(icosphereSmoothMesh(6.2, 2), { pos: [7.5, -0.6, 2.5], scale: [1.4, 0.38, 1.2] }),
    transformMesh(icosphereSmoothMesh(5.8, 2), { pos: [-7.0, -0.8, -2.0], scale: [1.35, 0.36, 1.25] })
  ]);
  const cloudTransforms: AuraTransformSpec[] = [];
  for (let i = 0; i < 48; i++) {
    const cz = -15 + i * 19;
    const cx = (hashDet(i * 7 + 1) - 0.5) * 62;
    const cy = -11.5 + hashDet(i * 7 + 2) * 3.8;
    const sc = 0.85 + hashDet(i * 7 + 3) * 0.9;
    cloudTransforms.push({ position: [cx, cy, cz], rotation: [0, i * 0.9, 0], scale: [sc, sc, sc] });
  }
  s.add(
    instances.custom(cloudPuffSpec, {
      name: "flight-cloud-banks",
      transforms: cloudTransforms,
      material: material.pbr({ color: "#f6e7df", roughness: 0.96, emissive: "#d9b4ba", emissiveIntensity: 0.24 }),
      castShadow: false
    })
  );

  // Towering rose-terracotta sandstone canyon pillars lining BOTH sides of the 860 m canyon (1 draw call!)
  if (useIdol) {
    const pillarTransforms: AuraTransformSpec[] = [];
    for (let i = 0; i < 36; i++) {
      const z = -20 + i * 26;
      const leftX = -52 - hashDet(i * 2 + 1) * 18;
      const rightX = 52 + hashDet(i * 2 + 2) * 18;
      const sL = 0.72 + hashDet(i * 4 + 1) * 0.42;
      const sR = 0.72 + hashDet(i * 4 + 2) * 0.42;
      pillarTransforms.push({ position: [leftX, -18, z], rotation: [0, i * 0.85, 0], scale: [sL * 0.9, sL * 1.45, sL * 0.95] });
      pillarTransforms.push({ position: [rightX, -18, z + 11], rotation: [0, -i * 0.75, 0], scale: [sR * 0.9, sR * 1.45, sR * 0.95] });
    }
    s.add(
      instances.model(assets.rmCanyonSpire, {
        name: "flight-canyon-pillars",
        transforms: pillarTransforms,
        scaleMode: "world",
        castShadow: false,
        receiveShadow: false
      })
    );
  } else {
    const pillarSpec = buildCliffSpireSpec(37, 11, 56);
    const pillarTransforms: AuraTransformSpec[] = [];
    for (let i = 0; i < 42; i++) {
      const z = -20 + i * 23;
      const leftX = -38 - hashDet(i * 2 + 1) * 20;
      const rightX = 38 + hashDet(i * 2 + 2) * 20;
      const hL = 0.8 + hashDet(i * 4 + 1) * 0.9;
      const hR = 0.8 + hashDet(i * 4 + 2) * 0.9;
      pillarTransforms.push({ position: [leftX, -18, z], rotation: [0, i * 0.8, 0], scale: [1.1 + hashDet(i) * 0.5, hL, 1.2] });
      pillarTransforms.push({ position: [rightX, -18, z + 8], rotation: [0, -i * 0.7, 0], scale: [1.1 + hashDet(i + 7) * 0.5, hR, 1.2] });
    }
    s.add(instances.custom(pillarSpec, { name: "flight-canyon-pillars", transforms: pillarTransforms, material: MAT_SANDSTONE, castShadow: false }));
  }

  // Sculpted sandstone cliff mesas supporting each of the 5 enemy canyon camps (matching canyon spires!)
  if (useIdol) {
    const mesaTransforms: AuraTransformSpec[] = sim.camps.map((c, idx) => ({
      position: [c.x, c.y - 31.5, c.z],
      rotation: [0, idx * 1.3, 0],
      scale: [0.48, 0.76, 0.48]
    }));
    s.add(
      instances.model(assets.rmCanyonSpire, {
        name: "flight-camp-mesas",
        transforms: mesaTransforms,
        scaleMode: "world",
        castShadow: false,
        receiveShadow: true
      })
    );
  } else {
    const mesaSpec = mergeRawMeshes([
      latheMesh(
        [
          [7.5, -24],
          [8.5, -2],
          [9.0, 0],
          [0.1, 0]
        ],
        10
      )
    ]);
    const mesaTransforms: AuraTransformSpec[] = sim.camps.map((c) => ({
      position: [c.x, c.y, c.z]
    }));
    s.add(instances.custom(mesaSpec, { name: "flight-camp-mesas", transforms: mesaTransforms, material: MAT_SANDSTONE, castShadow: false }));
  }

  // 12 Glowing Golden Rings of Light along the canyon!
  for (const r of sim.rings) {
    s.add(
      primitives
        .torus({
          name: `flight-ring-${r.id}`,
          size: [r.radius * 2, r.radius * 2, 0.55],
          material: MAT_GOLD_GLOW,
          castShadow: false
        })
        .position(r.x, r.y, r.z)
        .runtime({ id: `flight-ring-${r.id}` })
    );
  }

  // Towering Golden Light of the Way Home beacon (activates when all 5 camps are freed!)
  s.add(
    primitives
      .cylinder({
        name: "way-home-beacon",
        size: [9, 70, 9],
        material: material.lightBeam({ color: "#ffe27a", intensity: 2.0, falloff: 1.4, edgeSoftness: 0.6 }),
        castShadow: false
      })
      .position(0, 18, FLIGHT_LENGTH - 35)
      .scale([0.01, 0.01, 0.01])
      .runtime({ id: "way-home-beacon" })
  );
}

/** Mutates every live runtime node handle from the interpolated presentation state + sim state. */
export function syncWorldHandles(
  app: AuraApp,
  sim: EmberbowSim,
  shown: PresentedState,
  meta: ActWorldMeta,
  impactOffset: readonly [number, number, number],
  impactFovDelta: number
): void {
  const p = sim.player;
  const t = shown.t;

  // 1. Camera pose + impact trauma shake & FOV kick
  app.camera?.setPose({
    position: [
      shown.camera.posX + impactOffset[0],
      shown.camera.posY + impactOffset[1],
      shown.camera.posZ + impactOffset[2]
    ],
    target: [shown.camera.lookX, shown.camera.lookY, shown.camera.lookZ],
    fov: Math.max(36, Math.min(82, shown.camera.fov + impactFovDelta))
  });

  // 2. Hero pose + HY-Motion skeletal animation + live palm-anchored Recurve Bow
  const hero = app.nodes.get("hero");
  if (hero) {
    const heroPos: [number, number, number] =
      sim.act === "flight"
        ? [shown.flightX + shown.harnessSwayX, shown.flightY - 3.35, shown.flightZ + shown.harnessSwayZ]
        : [shown.playerX, shown.playerY + (p.prayTimer > 0 ? -0.35 : 0), shown.playerZ];

    if (meta.useIdol) {
      const heroYaw = sim.act === "flight" ? shown.playerYaw : shown.playerBodyYaw;
      hero.setPosition(heroPos[0], heroPos[1], heroPos[2]);
      if (sim.act === "flight") {
        hero.setRotation(0.14 + p.flightSpeed * 0.004, heroYaw, shown.flightBank * 0.4);
      } else {
        hero.setRotation(0, heroYaw, 0);
      }
      const palms = driveHeroIdol(hero, p, sim.act, heroPos, heroYaw, t);
      const bowNode = app.nodes.get("hero-bow");
      if (bowNode) {
        if (palms) {
          // ebRecurveBow is centered at its leather grip (y=0), so palm position ALWAYS anchors the grip!
          if (palms.aiming) {
            bowNode.setPosition(palms.leftPalmWorld[0], palms.leftPalmWorld[1], palms.leftPalmWorld[2]);
            bowNode.setRotation(0.08, heroYaw + Math.PI * 0.5, 0.06);
          } else if (p.meleeTimer > 0) {
            bowNode.setPosition(palms.leftPalmWorld[0], palms.leftPalmWorld[1], palms.leftPalmWorld[2]);
            bowNode.setRotation(1.1, heroYaw + Math.PI * 0.5, 0.22);
          } else {
            // Relaxed natural horizontal/angled forest carry right through the left palm at hip height
            bowNode.setPosition(palms.leftPalmWorld[0], palms.leftPalmWorld[1], palms.leftPalmWorld[2]);
            bowNode.setRotation(1.36, heroYaw + 0.16, 0.08);
          }
          bowNode.setScale([0.92, 0.92, 0.92]);
        } else {
          bowNode.setPosition(heroPos[0], heroPos[1] + 0.5, heroPos[2]);
          bowNode.setScale([0.001, 0.001, 0.001]);
        }
      }
    } else {
      const armL = app.nodes.get("hero-arm-l");
      const armR = app.nodes.get("hero-arm-r");
      const legL = app.nodes.get("hero-leg-l");
      const legR = app.nodes.get("hero-leg-r");
      hero.setPosition(heroPos[0], heroPos[1], heroPos[2]);
      if (sim.act === "flight") {
        hero.setRotation(0.18 + p.flightSpeed * 0.005, shown.playerYaw, shown.flightBank * 0.45);
        legL?.setRotation(-0.28 + Math.sin(t * 4.2) * 0.1, 0, 0.06);
        legR?.setRotation(-0.22 - Math.sin(t * 4.2) * 0.1, 0, -0.06);
      } else {
        const rollPitch = p.dodgeTimer > 0 ? ((0.46 - p.dodgeTimer) / 0.46) * Math.PI * 2 : 0;
        hero.setRotation(rollPitch, shown.playerYaw, 0);
        const stride = p.grounded && p.speedPlanar > 0.35 ? Math.sin(shown.stridePhase) * Math.min(0.68, p.speedPlanar * 0.07) : 0;
        legL?.setRotation(stride, 0, 0);
        legR?.setRotation(-stride, 0, 0);
      }
      if (p.meleeTimer > 0) {
        const swing = Math.sin(((0.32 - p.meleeTimer) / 0.32) * Math.PI) * 1.45;
        armL?.setRotation(-1.15, swing * (p.meleeStep % 2 === 0 ? -1 : 1), 0.35);
        armR?.setRotation(-0.6, -swing * 0.5, 0);
      } else if (p.drawing || p.aiming) {
        armL?.setRotation(-1.45, 0.25, 0.08);
        armR?.setRotation(-1.42, -0.35 - shown.drawCharge * 0.48, -0.15);
      } else {
        const armSwing = p.grounded && p.speedPlanar > 0.35 ? Math.sin(shown.stridePhase) * 0.42 : Math.sin(t * 1.8) * 0.04;
        armL?.setRotation(-armSwing * 0.45 - 0.18, 0, 0.08);
        armR?.setRotation(armSwing * 0.65, 0, -0.06);
      }
    }
  }

  // 3. Sun-Eagle animation (Crag perched breathing + Flight soaring, banking, & wing-beat heave!)
  if (sim.act === "flight") {
    const eagle = app.nodes.get("flight-eagle");
    const bob = Math.sin(t * 2.8) * 0.22 + (p.flightFlapTimer > 0 ? Math.sin((p.flightFlapTimer / 0.42) * Math.PI) * 0.55 : 0);
    if (eagle) {
      if (meta.useIdol) {
        // Horizontal soaring pose with subtle wingbeat heave & canyon banking
        const flapPitch = p.flightFlapTimer > 0 ? -0.16 * Math.sin((p.flightFlapTimer / 0.42) * Math.PI) : Math.sin(t * 2.8) * 0.05;
        eagle.setPosition(shown.flightX, shown.flightY - 0.55 + bob, shown.flightZ - 1.5);
        eagle.setRotation(1.14 + p.flightVy * -0.02 + flapPitch, 0, shown.flightBank * 0.9);
        const wingFlex = 1.06 + Math.sin(t * 3.4) * 0.03;
        eagle.setScale([wingFlex, 1.06, 1.06]);
      } else {
        eagle.setPosition(shown.flightX, shown.flightY + bob, shown.flightZ);
        eagle.setRotation(p.flightVy * -0.025, 0, shown.flightBank);
        const wingL = app.nodes.get("flight-eagle-wing-l");
        const wingR = app.nodes.get("flight-eagle-wing-r");
        const flapBoost = p.flightFlapTimer > 0 ? Math.sin((p.flightFlapTimer / 0.42) * Math.PI) * 0.62 : Math.sin(t * 3.1) * 0.18;
        wingL?.setRotation(0, 0, flapBoost);
        wingR?.setRotation(0, 0, -flapBoost);
      }
    }
    const harness = app.nodes.get("flight-harness");
    if (harness) {
      harness.setPosition(shown.flightX, shown.flightY + bob * 0.5, shown.flightZ);
      harness.setRotation(0, 0, shown.flightBank * 0.5);
    }

    // Rings of Light spin + shrink when collected
    for (const r of sim.rings) {
      const rn = app.nodes.get(`flight-ring-${r.id}`);
      if (!rn) continue;
      if (r.collected) {
        rn.setScale([0.001, 0.001, 0.001]);
      } else {
        const pulse = 1 + Math.sin(t * 3.5 + r.id) * 0.06;
        rn.setScale([pulse, pulse, 1]);
        rn.setRotation(0, Math.sin(t * 1.2 + r.id) * 0.15, t * 0.8 + r.id);
      }
    }

    // Way Home golden beacon
    const wayHome = app.nodes.get("way-home-beacon");
    if (wayHome) {
      if (sim.flightWayHomeActive) {
        wayHome.setPosition(0, 22, sim.flightWayHomeZ);
        const sPulse = 1 + Math.sin(t * 3.2) * 0.12;
        wayHome.setScale([sPulse, 1, sPulse]);
      } else {
        wayHome.setScale([0.001, 0.001, 0.001]);
      }
    }
  } else if (sim.act === "crag") {
    if (meta.useIdol) {
      const cragEagle = app.nodes.get("crag-eagle");
      const [ex, ey, ez] = CRAG_LANDMARKS.eagleNest;
      cragEagle?.setPosition(ex, ey + 0.15 + Math.sin(t * 1.6) * 0.09, ez);
      cragEagle?.setRotation(Math.sin(t * 1.2) * 0.04, Math.PI, Math.sin(t * 0.9) * 0.03);
    } else {
      const wingL = app.nodes.get("crag-eagle-wing-l");
      const wingR = app.nodes.get("crag-eagle-wing-r");
      const breathe = Math.sin(t * 1.7) * 0.08 - 0.52;
      wingL?.setRotation(0, 0.28, breathe);
      wingR?.setRotation(0, -0.28, -breathe);
    }
  }

  // 4. Shrines pulse
  for (const sh of sim.shrines) {
    const beam = app.nodes.get(`${sh.id}-beam`);
    if (beam) {
      const sBeam = (sh.discovered ? 1.1 : 0.85) + sh.pulse * 0.6 + Math.sin(t * 2.4) * 0.08;
      beam.setScale([sBeam, 1, sBeam]);
    }
  }

  // 5. Hearth flames + Thorn Gate + Valley Elder Sage & Wildlife
  for (const camp of sim.camps) {
    const flame = app.nodes.get(`hearth-${camp.id}-flame`);
    if (flame) {
      if (camp.lit) {
        const flicker = 0.92 + Math.sin(t * 12 + camp.id * 2) * 0.14;
        flame.setScale([1.08, flicker * 1.18, 1.08]);
        flame.setRotation(0, t * 1.5, 0);
      } else {
        flame.setScale([0.001, 0.001, 0.001]);
      }
    }
  }

  meta.v64?.update(
    app,
    sim,
    [shown.camera.posX, shown.camera.posY, shown.camera.posZ],
    [shown.playerX, shown.playerY, shown.playerZ],
    sim.act === "flight" ? shown.playerYaw : shown.playerBodyYaw,
    t
  );

  if (sim.act === "valley") {
    meta.interactiveGrass?.update(app, shown.playerX, shown.playerZ, p.vx, p.vz, t);
    meta.livingWorlds?.update(app, t);
    if (meta.useIdol) {
      driveElderSageIdol(app.nodes.get("elder-sage"), t);
    }
    const thorns = app.nodes.get("thorn-gate-thorns");
    const portal = app.nodes.get("thorn-gate-portal");
    if (sim.thornGateOpen) {
      thorns?.setScale([0.001, 0.001, 0.001]);
      portal?.setScale([1, 1, 1]);
    } else {
      thorns?.setScale([1, 1, 1]);
      portal?.setScale([0.001, 0.001, 0.001]);
    }
    for (const w of sim.wildlife) {
      const wn = app.nodes.get(w.id);
      if (!wn) continue;
      if (meta.useIdol) {
        wn.setPosition(w.x, w.y, w.z);
        wn.setRotation(0, w.yaw, 0);
        driveWildlifeIdol(wn, w);
      } else {
        const hop = w.kind === "peacock" ? 0 : Math.abs(Math.sin(t * 2.5 + w.phase)) * 0.08;
        wn.setPosition(w.x, w.y + hop, w.z);
        wn.setRotation(0, w.yaw, 0);
      }
    }
  }

  // 6. Boss (Act 2: Ash-Club Fiend + live held War Club)
  if (sim.act === "forest") {
    const bossNode = app.nodes.get("boss-fiend");
    const bossWeapon = app.nodes.get("boss-fiend-weapon");
    const clubArm = app.nodes.get("boss-fiend-club-arm");
    const tele = app.nodes.get("boss-telegraph");
    const portalThorns = app.nodes.get("crag-portal-thorns");
    const portalVeil = app.nodes.get("crag-portal-portal");

    if (sim.boss.phase === "dead") {
      bossNode?.setPosition(shown.bossX, shown.bossY - 4.5, shown.bossZ);
      bossNode?.setScale([0.001, 0.001, 0.001]);
      bossWeapon?.setScale([0.001, 0.001, 0.001]);
      tele?.setScale([0.001, 0.001, 0.001]);
      portalThorns?.setScale([0.001, 0.001, 0.001]);
      portalVeil?.setScale([1, 1, 1]);
    } else {
      portalThorns?.setScale([1, 1, 1]);
      portalVeil?.setScale([0.001, 0.001, 0.001]);

      if (sim.boss.phase === "windup") {
        const slamX = sim.boss.x + Math.sin(sim.boss.yaw) * 1.8;
        const slamZ = sim.boss.z + Math.cos(sim.boss.yaw) * 1.8;
        const slamY = terrainHeight("forest", slamX, slamZ) + 0.12;
        const r = sim.boss.attackKind === "leap" ? 5.2 : 4.5;
        tele?.setPosition(slamX, slamY, slamZ);
        tele?.setScale([r, r, 0.25]);
      } else {
        tele?.setScale([0.001, 0.001, 0.001]);
      }

      if (meta.useIdol) {
        const bossPos: [number, number, number] = [shown.bossX, shown.bossY, shown.bossZ];
        bossNode?.setPosition(bossPos[0], bossPos[1], bossPos[2]);
        bossNode?.setRotation(sim.boss.phase === "staggered" ? 0.28 : 0, shown.bossYaw, 0);
        const rightPalm = driveBossIdol(bossNode, sim.boss, bossPos, shown.bossYaw, t);
        if (bossWeapon && rightPalm) {
          const swingPitch = sim.boss.phase === "windup" ? -0.9 : sim.boss.phase === "striking" ? 1.35 : 0.32;
          bossWeapon.setPosition(rightPalm[0], rightPalm[1] - 0.35, rightPalm[2]);
          bossWeapon.setRotation(swingPitch, shown.bossYaw, -0.18);
          bossWeapon.setScale([1.0, 1.0, 1.0]);
        }
      } else {
        const bob = sim.boss.phase === "staggered" ? -0.35 : Math.sin(t * 4) * 0.08;
        bossNode?.setPosition(shown.bossX, shown.bossY + bob, shown.bossZ);
        bossNode?.setRotation(sim.boss.phase === "staggered" ? 0.35 : 0, shown.bossYaw, 0);
        bossNode?.setScale([1, 1, 1]);
        if (sim.boss.phase === "windup") clubArm?.setRotation(-2.35, 0, -0.2);
        else if (sim.boss.phase === "striking") clubArm?.setRotation(0.85, 0, 0.15);
        else if (sim.boss.phase === "roaring") clubArm?.setRotation(-1.8 + Math.sin(t * 16) * 0.25, 0, -0.4);
        else clubArm?.setRotation(-0.35 + Math.sin(t * 3) * 0.14, 0, -0.08);
      }
    }
  }

  // 7. Enemies (HY-Motion skeletal poses + palm-anchored Demon Spears)
  for (const e of sim.enemies) {
    const en = app.nodes.get(e.id);
    const weap = app.nodes.get(`${e.id}-weapon`);
    if (!en) continue;
    if (e.state === "dead") {
      en.setPosition(e.x, e.y - 4.5, e.z);
      en.setScale([0.001, 0.001, 0.001]);
      weap?.setScale([0.001, 0.001, 0.001]);
      continue;
    }
    if (meta.useIdol) {
      const recoil = e.hurtFlash > 0 ? -0.32 * (e.hurtFlash / 0.25) : e.state === "reeling" ? -0.26 : 0;
      const hitJitter = e.hurtFlash > 0 ? Math.sin(t * 70) * 0.08 : 0;
      en.setPosition(e.x + hitJitter, e.y, e.z);
      en.setRotation(recoil, e.yaw, hitJitter * 0.8);
      const rightPalm = driveEnemyIdol(en, e, t);
      if (weap && rightPalm) {
        const spearTilt = e.state === "striking" ? 1.25 : e.state === "windup" ? 0.55 : 0.22;
        const sc = e.kind === "footman" ? 1.0 : 0.92;
        weap.setPosition(rightPalm[0], rightPalm[1] - 0.85, rightPalm[2]);
        weap.setRotation(spearTilt, e.yaw, 0.08);
        weap.setScale([sc, sc, sc]);
      }
    } else {
      const baseScale = e.kind === "giant" ? 1.85 : e.kind === "footman" ? 1.15 : 1.0;
      const bounce = e.state === "closing" ? Math.abs(Math.sin(t * 9)) * 0.12 : 0;
      const lean = e.state === "windup" ? -0.3 : e.state === "striking" ? 0.35 : e.state === "reeling" ? -0.42 : 0;
      en.setPosition(e.x, e.y + bounce, e.z);
      en.setRotation(lean, e.yaw, 0);
      en.setScale([baseScale, baseScale, baseScale]);
    }
  }

  const eye = { x: shown.camera.posX, y: shown.camera.posY, z: shown.camera.posZ };
  for (const banner of meta.banners) {
    const draw = bannerShown(banner.shown, eye.x, eye.z, banner.x, banner.z);
    if (draw !== banner.shown) app.nodes.get(banner.id)?.setVisible(banner.shown = draw);
  }

  // 8. Pooled projectiles
  const activeProj = sim.projectiles.filter((pr) => pr.active);
  let arrowIdx = 0;
  let boulderIdx = POOL_PROJECTILES - 6;
  const usedSlots = new Set<number>();
  for (const pr of activeProj) {
    let slot = -1;
    if (pr.kind === "boulder") {
      if (boulderIdx < POOL_PROJECTILES) slot = boulderIdx++;
    } else if (arrowIdx < POOL_PROJECTILES - 6) {
      slot = arrowIdx++;
    }
    if (slot < 0) continue;
    usedSlots.add(slot);
    const pn = app.nodes.get(`proj-${slot}`);
    if (!pn) continue;
    pn.setPosition(pr.x, pr.y, pr.z);
    const yaw = Math.atan2(pr.vx, pr.vz);
    const pitch = -Math.atan2(pr.vy, Math.hypot(pr.vx, pr.vz));
    pn.setRotation(pitch, yaw, pr.kind === "boulder" ? t * 4 : 0);
    if (pr.kind === "boulder") {
      pn.setScale([1.35, 1.35, 1.35]);
    } else {
      const size = arrowSize(eye, pr);
      if (pr.kind === "fire") pn.setScale([2.2 * size, 2.2 * size, 3.0 * size]);
      else pn.setScale([1.6 * size, 1.6 * size, 2.6 * size]);
    }
  }
  for (let i = 0; i < POOL_PROJECTILES; i++) {
    if (usedSlots.has(i)) continue;
    const pn = app.nodes.get(`proj-${i}`);
    pn?.setPosition(0, -100, 0);
    pn?.setScale([0.001, 0.001, 0.001]);
  }

  // 9. Pooled burst VFX: crisp hollow radiant filigree rings + directional spark rays (never an opaque oval!)
  for (let i = 0; i < POOL_BURSTS; i++) {
    const bn = app.nodes.get(`burst-${i}`);
    if (!bn) continue;
    const b = sim.bursts[i];
    if (!b) {
      bn.setPosition(0, -100, 0);
      bn.setScale([0.001, 0.001, 0.001]);
      continue;
    }
    const frac = Math.min(1, b.age / Math.max(0.05, b.duration));
    const envelope = Math.sin(frac * Math.PI);
    const camDist = Math.hypot(b.x - shown.camera.posX, b.y - shown.camera.posY, b.z - shown.camera.posZ);
    const expand = 0.28 + frac * 0.78;
    const r = Math.min(b.radius * expand * (0.35 + 0.65 * envelope), camDist * 0.58);
    bn.setPosition(b.x, b.y, b.z);
    if (b.kind === "slash") {
      // Sweeping horizontal bow-staff filigree crescent ring
      bn.setRotation(0.08, t * 14.0 + i * 1.3, 0);
      bn.setScale([r * 0.82, Math.max(0.06, 0.16 * envelope), r * 0.82]);
    } else if (b.kind === "hit") {
      // Compact razor-crisp divine spark halo at bow release / arrow impact (never occludes Rama!)
      const compact = Math.min(r * 0.48, 0.42);
      bn.setRotation(Math.PI * 0.42, t * 12.0 + i * 0.9, frac * 2.2);
      bn.setScale([compact, Math.max(0.04, compact * 0.36), compact]);
    } else {
      // Expanding horizontal shockwave / blessing / hearth / wind filigree ring
      bn.setRotation(0, t * 3.8 + i * 1.1, 0);
      bn.setScale([r * 0.78, Math.max(0.12, r * 0.26 * envelope), r * 0.78]);
    }
  }
}
