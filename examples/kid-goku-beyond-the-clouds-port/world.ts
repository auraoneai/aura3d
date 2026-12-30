/**
 * Rendering for Cumulus Dash: a sunlit sandstone-and-forest ridge in the sky. Sky dome with lit cumulus and hazy
 * ridges, lofted ground (textured PBR track and grass, banded sandstone cliffs), merged foliage, mesas and cloud banks,
 * an articulated multi-material procedural Sky Kid Cloud-Surfer Hero, the golden sky cloud, sky pearls, creatures, boulders,
 * warning decals, pooled particles and post (cinematic bloom, SSR, grade and vignette on top of the outdoor-day look, with
 * crisp linear distance fog and zero DOF/film blur). Everything goes through the public `@aura3d/engine` surface.
 */
import { camera, cameras, defineAuraAssets, effects, geometry, instances, lights, looks, material, primitives, scene, type AuraApp } from "@aura3d/engine";
import { MESHY_ASSETS } from "../../apps/showcase-cloud-runner-port/src/meshy-assets";
import type { Chapter } from "./chapter";
import { at, frameAt, type V3 } from "./course";
import { createCameraClearance, createImpactRig, createLocomotion } from "@aura3d/engine/game";
import { Fx } from "./fx";
import type { Game } from "./game";
import { appendGroundShadows, BOULDER_SHADOW, TREE_SHADOW } from "./groundShadows";
import { ACTIVE, cloudSpec, cumulusFlockSpec, puddleSpec, glowSpec, scenerySpec, shadowSpec, skySpec, stormLightningSpec, valleySpec, waterSpec, waterfallSpec, warnSpec } from "./materials";
import { ACTIVE_LOOK, sunPosition, type CumulusLookRow } from "./art/look";
import {
  COIN_POOL_CAP,
  applySkyKidHeroPose,
  buildCarvedBoulderNode,
  buildGoldenSkyCloudNode,
  buildHoneyRoastPickupNode,
  buildInstancedBonsaiPines,
  buildInstancedCanopyTrees,
  buildInstancedDistantSkyIslands,
  buildInstancedFlankingCumulus,
  buildInstancedKarstMesas,
  buildInstancedShoulderRocks,
  buildInstancedSkyCumulusSea,
  buildInstancedStormTowers,
  buildSanctuaryToriiNode,
  buildSkyCoinNode,
  buildSkyHermitCottageNode,
  buildSkyKidHeroNode,
  buildSkyPterosaurNode,
  buildSkyStaffNode,
  buildStarSphereNode,
  buildStormTyrantNode,
  computeSkyKidHeroPose
} from "./art/proceduralModels";
import { idolBoulderNode, idolCloudBillow, idolCloudNode, idolCottageNode, idolEnabled, idolHeroNode, idolPterosaurFlap, idolPterosaurNode, idolRoadsideNodes, idolRoastNode, idolShrineGateNode, idolRideLogNode, idolTyrantNode, REX_MODEL_SCALE, RIDE_LOG_TOP, SHRINE_PILLAR_X } from "./idol";
import { groundCottageY, groundPillarsY, groundRoadside } from "./art/idolGrounding";
import { createRexDriver } from "./art/rexAnimation";
import { createHeroMotion } from "./art/heroMotion";
import { labCameraOptions, readLabFlags } from "../shared/lab-flags";
import { chasePose, launchFovKick, titleFlyover, titleOrbit, traumaFor } from "./art/camera";
import { IDOL_FLYER_SCALE, flyerPose } from "./art/flyerPath";
import { CUMULUS_FLARE_ELEMENTS, CUMULUS_GOD_RAY_DENSITY, applyCumulusPostPlan, cumulusPostPlan, type CumulusMoment } from "./art/post";
import { CUMULUS_GLIDER_TRAIL, FALLS_SPRAY_PERIOD, FALLS_SPRAY_RANGE, createSkyFlipbookAtlas, cumulusVfxFor, registerCumulusVfx } from "./art/vfx";
import { Mesh, box, cylinder, hex, icosphere, mix3 } from "./mesh";
import { LEG_CLIPS } from "./legcycle";
import { CLIP_FOOT_SPEED, MAX_RATE, touchdowns } from "./locomotion";
import { CLIP_TOUCHDOWN_LEFT, advanceGaitPhase, gaitParams, gaitTouchdowns, gaitWeight } from "./gait";
import { buildBridges, buildCloudBankPlacements, buildClouds, buildGorgePosts, buildHut, buildMesas, buildObstacles, buildSanctuaryToriiPlacements, yawOf } from "./props";
import { smooth } from "./sim";
import { BOULDER_RADIUS } from "./encounters";
import { buildPuddles } from "./puddles";
import { buildWaterfall, waterfallLip, waterfallPath } from "./waterfall";
import { spritePoolGeometry, spritePoolHandle, spriteQuads } from "./sprites";
import { buildWaymarks } from "./waymarks";
import { PORTRAIT_SOFTNESS, TrackMarks } from "./trackMarks";
import { pageGroundFxTier } from "../shared/ground-fx";
import { ROAD_HALF, buildGround, buildScatter, buildValleyForest, groundHeight } from "./terrain";

/**
 * `effects.flipbook` copies every option onto the effect node and the runtime node handle reads `node.visible`, so a
 * pooled plume can start hidden; `AuraEffectNode` does not declare `visible`, hence this wider option type.
 */
type HiddenFlipbookOptions = NonNullable<Parameters<typeof effects.flipbook>[0]> & { readonly visible?: boolean };
const flipbookWithVisibility = (options: HiddenFlipbookOptions) => effects.flipbook(options);

const LICENSE_ACG = "CC0 1.0, ambientCG";
/* same-origin pathnames, not absolute URLs: the production bridge treats http(s) model URLs as unsafe and refuses the scene */
export const ASSETS = defineAuraAssets({
  pathColor: { type: "texture", format: "jpg", url: new URL("./assets/textures/path-color.jpg", import.meta.url).pathname, hash: "sha256-5b083a420d259ad70ec62babb666554b6dcb82a7b06e8dfec8d3f6ba0bb0c7e6", metadata: { license: LICENSE_ACG } },
  pathNormal: { type: "texture", format: "jpg", url: new URL("./assets/textures/path-normal.jpg", import.meta.url).pathname, hash: "sha256-c8b9f181e2c5088f8cee915662401f5b02ac3ae9f0cbc82ea92d20dab9b97c4d", metadata: { license: LICENSE_ACG } },
});

const f32 = (a: ArrayLike<number>): Float32Array => Float32Array.from(a as ArrayLike<number>);
function meshGeometry(m: Mesh) {
  const tone = new Float32Array(m.vertexCount * 3);
  for (let i = 0; i < m.vertexCount; i++) { tone[i * 3] = m.colors[i * 4]!; tone[i * 3 + 1] = m.colors[i * 4 + 1]!; tone[i * 3 + 2] = m.colors[i * 4 + 2]!; }
  return geometry.dynamic({ positions: f32(m.positions), normals: f32(m.normals), uvs: f32(m.uvs), indices: Uint32Array.from(m.indices), attributes: { tone: { itemSize: 3, data: tone } } });
}
const plainGeometry = (m: Mesh) => geometry.dynamic({ positions: f32(m.positions), normals: f32(m.normals), uvs: f32(m.uvs), indices: Uint32Array.from(m.indices) });
export interface WorldStats { drawNodes: number; chunks: number; triangles: number }
/** What the legs are doing this frame: the clip, its phase in cycles, cadence, stride gain and the share of ground speed the planted feet still slide. */
export interface GaitReport { clip: string; phase: number; groundSpeed: number; rate: number; /** Share of the legs driven by the planted-foot IK gait (0 = clip only, 1 = fully planted). */ weight: number; /** Steps per second. */ cadence: number; /** Seconds a foot stays planted. */ stance: number; /** Forward lean of the hips (rad). */ lean: number; overspeed: boolean }
/** What the camera frames this frame: eye, target, vertical fov (deg) and the subjects' world positions (QA framing checks). */
export interface WorldView { eye: V3; target: V3; fov: number; aspect: number; hero: V3; log: V3 | null; hut: V3 | null; culled: number; /** Letterbox bar share 0..1 (CD-18 title flyover and finale). */ bars: number; /** Seconds into the title (the flyover runs for the first 7). */ titleT: number }
export interface WorldRuntime {
  update(game: Game, dt: number, aspect: number, events: readonly string[]): void; cutCamera(): void;
  readonly stats: WorldStats; readonly gait: GaitReport; readonly camera: { eye: V3; target: V3 }; readonly view: WorldView;
  /** Grounded foot touchdowns while running (the footstep sound follows these, not distance). */
  readonly footsteps: number;
  /** CD-15 QA: whether the preset pack is registered, presets fired per kind, the glider trail and the engine live count. */
  /** CD-09 QA: the post effects the tier plan switched. */
  post(): Readonly<Record<string, boolean>>;
  vfx(): { registered: boolean; fired: Record<string, number>; trail: boolean; liveCount: number };
}
/** A merged scenery chunk hidden past `range` metres from the camera (small detail is sub-pixel or fogged there). */
interface Cullable { id: string; centre: V3; radius: number; range: number }
/** Hide distances per scenery group (metres from the eye to the chunk's bounding sphere). */
export const CULL_RANGE = { flowers: 150, bushes: 240, rocks: 240, trees: 400 } as const;
/** CD-21: the storm row culls small scenery earlier (the 0.0032 haze hides it sooner) to pay for the flare, puddles and VFX. */
export const STORM_CULL_RANGE = { flowers: 110, bushes: 190, rocks: 200, trees: 360 } as const;
const CULL = ACTIVE_LOOK.id === "storm-washed" ? STORM_CULL_RANGE : CULL_RANGE;
/** Look sun angles that point the outdoor-day key light along `SUN_POS`, the authored shadow sun (one light direction for shading and shadows). */
export function sunAnglesOf(p: V3): { azimuthDeg: number; elevationDeg: number } {
  return { azimuthDeg: (Math.atan2(p[0], p[2]) * 180) / Math.PI, elevationDeg: (Math.atan2(p[1], Math.hypot(p[0], p[2])) * 180) / Math.PI };
}
function boundsOf(m: Mesh): { centre: V3; radius: number } {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < m.positions.length; i += 3) {
    const x = m.positions[i]!, y = m.positions[i + 1]!, z = m.positions[i + 2]!;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  return { centre: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], radius: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 };
}
/** Checkpoint markers: a post and a pennant on the road edge at every checkpoint after the start, merged into one mesh. */
export function buildCheckpointFlags(ch: Chapter): Mesh {
  const m = new Mesh();
  const post = cylinder(8, 0.09, 0.07, 3.2, hex("#f3ead4"), hex("#ffffff"));
  const pennant = box(1.3, 0.75, 0.05, hex("#ffcf4a"));
  const band = box(1.3, 0.16, 0.06, hex("#d9341f"));
  for (const c of ch.checkpoints) {
    if (c <= 0) continue;
    const f = frameAt(c, ROAD_HALF + 0.6);
    const yaw = yawOf(f.forward);
    const base: V3 = [f.point[0], f.point[1] + groundHeight(ch, c, ROAD_HALF + 0.6), f.point[2]];
    m.append(post, base, 1, yaw, 0);
    // the pennant hangs off the post toward the road, so it reads from the chase camera
    const off = (k: number): V3 => [base[0] - f.right[0] * 0.65, base[1] + k, base[2] - f.right[2] * 0.65];
    m.append(pennant, off(2.75), 1, yaw, 0);
    m.append(band, off(2.4), 1, yaw, 0);
  }
  m.computeNormals();
  return m;
}
/** The ride log: 28-segment sculpted bark-ridged cedar trunk with mossy dorsal bark, knots, and concentric golden end-grain rings. */
export function buildLog(): Mesh {
  const raw = new Mesh();
  const sides = 28, rings = 14, length = 6.44;
  const darkBark = hex("#452b18"), midBark = hex("#6d482c"), warmBark = hex("#905f3a"), mossBark = hex("#5c7337");
  const heartCore = hex("#966031"), goldRing = hex("#e6b15c"), amberRing = hex("#c38845"), sapwood = hex("#f2d8a0");
  const ringIdx: number[][] = [];
  for (let r = 0; r <= rings; r++) {
    const t = r / rings, y = t * length;
    const flare = 1 + (r === 0 || r === rings ? 0.035 : -0.024 * Math.sin(t * Math.PI));
    const row: number[] = [];
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const flute = 1 + 0.052 * Math.sin(a * 7 + t * 5.2) + 0.028 * Math.cos(a * 13 - t * 3.8);
      const rad = 0.96 * flare * flute;
      const c = Math.cos(a), sn = Math.sin(a);
      const furrow = 0.5 + 0.5 * Math.sin(a * 7 + t * 5.2);
      const moss = Math.max(0, sn) * 0.4 * (0.45 + 0.55 * Math.cos(t * 7.5));
      const baseBark = furrow > 0.52 ? mix3(midBark, warmBark, (furrow - 0.52) / 0.48) : mix3(darkBark, midBark, furrow / 0.52);
      const col = mix3(baseBark, mossBark, moss);
      row.push(raw.vertex([c * rad, y, sn * rad], [c, 0, sn], [i / sides * 3, t * 4], col));
    }
    ringIdx.push(row);
  }
  for (let r = 0; r < rings; r++) {
    for (let i = 0; i < sides; i++) raw.quad(ringIdx[r]![i]!, ringIdx[r + 1]![i]!, ringIdx[r + 1]![i + 1]!, ringIdx[r]![i + 1]!);
  }
  for (const [endY, ny, flip] of [[0, -1, true], [length, 1, false]] as const) {
    const center = raw.vertex([0, endY, 0], [0, ny, 0], [0.5, 0.5], heartCore);
    const r1: number[] = [], r2: number[] = [], r3: number[] = [], r4: number[] = [];
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
      const wob = 1 + 0.025 * Math.sin(a * 7);
      r1.push(raw.vertex([c * 0.28 * wob, endY, sn * 0.28 * wob], [0, ny, 0], [0.5 + c * 0.14, 0.5 + sn * 0.14], goldRing));
      r2.push(raw.vertex([c * 0.52 * wob, endY, sn * 0.52 * wob], [0, ny, 0], [0.5 + c * 0.26, 0.5 + sn * 0.26], amberRing));
      r3.push(raw.vertex([c * 0.74 * wob, endY, sn * 0.74 * wob], [0, ny, 0], [0.5 + c * 0.37, 0.5 + sn * 0.37], goldRing));
      r4.push(raw.vertex([c * 0.94 * wob, endY, sn * 0.94 * wob], [0, ny, 0], [0.5 + c * 0.47, 0.5 + sn * 0.47], sapwood));
    }
    for (let i = 0; i < sides; i++) {
      if (flip) {
        raw.tri(center, r1[i + 1]!, r1[i]!);
        raw.quad(r1[i]!, r1[i + 1]!, r2[i + 1]!, r2[i]!);
        raw.quad(r2[i]!, r2[i + 1]!, r3[i + 1]!, r3[i]!);
        raw.quad(r3[i]!, r3[i + 1]!, r4[i + 1]!, r4[i]!);
      } else {
        raw.tri(center, r1[i]!, r1[i + 1]!);
        raw.quad(r1[i]!, r2[i]!, r2[i + 1]!, r1[i + 1]!);
        raw.quad(r2[i]!, r3[i]!, r3[i + 1]!, r2[i + 1]!);
        raw.quad(r3[i]!, r4[i]!, r4[i + 1]!, r3[i + 1]!);
      }
    }
  }
  const knot = icosphere(1, darkBark, 0.08, () => 0.5, false);
  raw.append(knot, [0.92, 1.85, 0.2], [0.22, 0.32, 0.26], 0.4);
  raw.append(knot, [-0.88, 4.55, -0.24], [0.2, 0.28, 0.24], 2.1);
  raw.computeNormals();
  for (const row of ringIdx) {
    const a = row[0]! * 3, b = row[sides]! * 3;
    const nx = raw.normals[a]! + raw.normals[b]!, ny = raw.normals[a + 1]! + raw.normals[b + 1]!, nz = raw.normals[a + 2]! + raw.normals[b + 2]!;
    const nl = Math.hypot(nx, ny, nz) || 1;
    raw.normals[a] = nx / nl; raw.normals[a + 1] = ny / nl; raw.normals[a + 2] = nz / nl;
    raw.normals[b] = nx / nl; raw.normals[b + 1] = ny / nl; raw.normals[b + 2] = nz / nl;
  }
  for (let i = 0; i < raw.vertexCount; i++) raw.positions[i * 3 + 1]! -= length / 2;
  const logMesh = new Mesh();
  logMesh.append(raw, [0, 0, 0], 1, Math.PI / 2, Math.PI / 2);
  return logMesh;
}
/**
 * GU47 WP-35 look nodes for one look-table row (art/look.ts).
 * - storm-washed: one look key carries the sun and its 4-cascade PCSS shadow to 160 m (CD-01, CD-02; the authored shadow sun
 *   and the sky-fill hemisphere are gone, so there is no ambient fill), a cool unshadowed back rim (CD-03), spruit_sunrise IBL
 *   at 0.8 behind the custom dome (CD-04, background off), haze #9fb8cf 0.0032 with height fog pooling in the gorges (CD-07),
 *   one grade node (the authored grade folds into the look's, CD-08) with warm gain and cool lift, the look bloom, a 0.2
 *   vignette and contact shadows next to the look's single AO node (CD-10).
 * - original (`?look=original`): today's nodes, value for value.
 */
/* dev toggles for remote shadow A/B frames (look-dev only): ?shf=pcf|pcss|hard &shd=<maxDistance> &shc=<cascades> &shm=<mapSize> &shs=<softness> */
const SHADOW_DEV: Record<string, unknown> = ((): Record<string, unknown> => {
  if (typeof location === "undefined") return {};
  const q = new URLSearchParams(location.search), o: Record<string, unknown> = {};
  const f = q.get("shf"); if (f === "pcf" || f === "pcss" || f === "hard") o.filter = f;
  const d = Number(q.get("shd")); if (d > 0) o.maxDistance = d;
  const c = Number(q.get("shc")); if (c >= 1 && c <= 4) o.cascades = c;
  const m = Number(q.get("shm")); if ([512, 1024, 2048, 4096].includes(m)) o.mapSize = m;
  const so = Number(q.get("shs")); if (so > 0) o.softness = so;
  return o;
})();
export const SUN_FLARE_ID = "sun-flare";
/** 6.0 uplift: the storm row's ambient occlusion (patched over the look preset's AO stage at bind). */
export const CUMULUS_AO = { intensity: 1, radius: 2, falloff: 0.75 } as const;
export function lookNodes(row: CumulusLookRow): unknown[] {
  const out: unknown[] = [];
  if (row.authoredSunPos) {
    out.push(looks.preset(row.preset, { sun: sunAnglesOf(row.authoredSunPos as V3), fogDensityScale: 0 }));
    out.push(lights.directional({ name: "sun", position: row.authoredSunPos as V3, target: [0, 0, 0], intensity: row.sun.intensity, color: row.sun.color, shadow: { cascades: row.sun.cascades, maxDistance: row.sun.maxDistance, blend: 0.14 } }));
    if (row.hemisphere) out.push(lights.hemisphere({ name: "sky-fill", skyColor: row.hemisphere.sky, groundColor: row.hemisphere.ground, intensity: row.hemisphere.intensity }));
    out.push(effects.fog({ name: "haze", mode: row.fog.mode, color: row.fog.color, near: row.fog.near, far: row.fog.far, maxOpacity: row.fog.maxOpacity }));
    out.push(effects.bloom({ name: "bloom", intensity: row.bloom.intensity, threshold: row.bloom.threshold }));
    out.push(effects.colorGrade({ name: "grade", exposure: row.grade.exposure, contrast: row.grade.contrast, saturation: row.grade.saturation }));
    // The vignette renders through the post-v2 bridge (postBridge.ts) even though the effects diagnostics list it with
    // consumer "none". Removing it lifted mean luma from 131 to 199 with clipping (remote A/B run g25-abvig), so it stays.
    out.push(effects.vignette({ name: "vignette", intensity: row.vignette.intensity, smoothness: row.vignette.smoothness }));
    return out;
  }
  out.push(looks.preset(row.preset, {
    sun: { elevationDeg: row.sun.elevationDeg, azimuthDeg: row.sun.azimuthDeg },
    ...(row.hdri ? { hdri: row.hdri } : {}),
    ...(row.environmentIntensity !== null ? { environmentIntensity: row.environmentIntensity } : {}),
    ...(row.environmentRotationDeg !== null ? { environmentRotationDeg: row.environmentRotationDeg } : {}),
    background: row.fog.color,
    key: {
      color: row.sun.color,
      intensity: row.sun.intensity,
      shadow: {
        cascades: row.sun.cascades,
        maxDistance: row.sun.maxDistance,
        filter: row.sun.filter,
        blend: 0.14,
        softness: 1.8,
        fit: { center: [0, 0, -8] as [number, number, number], extent: 22, depth: 60 },
        ...SHADOW_DEV
      }
    },
    rim: row.rim ? { color: row.rim.color, intensity: row.rim.intensity, azimuthDeg: row.rim.azimuthDeg } : false,
    fogDensityScale: 0,
    post: { bloom: false }
  }));
  out.push(effects.fog({
    name: "look fog",
    mode: row.fog.mode,
    color: row.fog.color,
    near: row.fog.near,
    far: row.fog.far,
    maxOpacity: row.fog.maxOpacity
  }));
  out.push(effects.cinematicBloom({
    name: "look bloom", intensity: row.bloom.intensity, threshold: row.bloom.threshold,
    color: row.sun.color, radius: 0.5, antiBlowout: true, maxIntensity: 1.6, softKnee: 0.35, shoulder: 0.65
  }));
  out.push(effects.colorGrade({
    name: "grade", exposure: row.grade.exposure, contrast: row.grade.contrast, saturation: row.grade.saturation,
    ...(row.grade.temperature !== undefined ? { temperature: row.grade.temperature } : {}),
    ...(row.grade.tint !== undefined ? { tint: row.grade.tint } : {}),
    ...(row.grade.lift ? { lift: [...row.grade.lift] as [number, number, number] } : {}),
    ...(row.grade.gain ? { gain: [...row.grade.gain] as [number, number, number] } : {}),
    ...(row.grade.vibrance !== undefined ? { vibrance: row.grade.vibrance } : {})
  }));
  out.push(effects.vignette({ name: "vignette", intensity: row.vignette.intensity, smoothness: row.vignette.smoothness }));
  out.push(effects.contactShadows({ length: 0.46, thickness: 0.07, intensity: 1 }));
  out.push(effects.screenSpaceReflections({ name: "puddle-ssr", intensity: 0.62, roughness: 0.22, maxDistance: 22, thickness: 0.25 }));
  // CD-09: crepuscular god rays through the storm towers (High/Ultra only, switched by art/post.ts) and the sun's lens flare, which
  // world.ts keeps on the sun direction from the camera every frame; zero DOF or film blur.
  out.push(effects.volumetricFog({ name: "god-rays", density: 0.0002, color: row.sun.color, intensity: 0.16, godRayDensity: CUMULUS_GOD_RAY_DENSITY }));
  // No motion blur node: 6.4.2 never drew it here, and its velocity pass draws every moving object a second time.
  out.push(lights.lensFlare({ name: SUN_FLARE_ID, position: sunPosition(row.scenery.sunDir, 2000) as V3, intensity: 0.28, edgeFade: 0.2, elements: CUMULUS_FLARE_ELEMENTS.map((e) => ({ ...e })), runtime: { id: SUN_FLARE_ID } }));
  return out;
}
function addLookNodes(b: { add(n: never): unknown }, row: CumulusLookRow): void { for (const n of lookNodes(row)) b.add(n as never); }
export interface World { readonly scene: ReturnType<typeof scene>; bind(app: AuraApp): WorldRuntime }

/* dev toggle for A/B frames: ?heroset=0 drops the instanced hero trees, rocks and mesas */
const HERO_SET = typeof location === "undefined" || !/[?&]heroset=0/.test(location.search);
/* Idol pass: high-detail image-to-3D GLBs for the hero, steed, creatures, cottage, gate pillars, boulders and roasts (`?idol=0`: procedural) */
const IDOL = idolEnabled();
/* height of the Idol roast pickup (tools/idol/specs/cumulus-dash.json, measured from the admitted GLB) */
const IDOL_ROAST_HEIGHT = 0.894;
const ORB_CAP = 72;
/* storm-row alpha scale of the runner contact quad (phase 4) */
const HERO_CONTACT_STORM = 0.85;
/* peak alpha of the storm-row ground shadows (phase 4) */
const GROUND_SHADOW_ALPHA = 0.42;
/* the shades sit this far above the draped ground (m) */
const GROUND_SHADOW_LIFT = 0.06;
/* procedural creature local +Z faces toward the runner; the port's creature rig faced -Z, so the yaw is offset by this many half turns */
const REX_FACING = 1;
/** The Idol tyrant's turn off the course heading toward the road (the procedural tyrant's resting yaw, 0.72 pi + pi). */
const REX_ROAD_TURN = Math.PI * 1.72 - Math.PI * 2;
/** The one sun (CD-01): the look key, its cascaded shadow, the scenery shader light and the sky disc all point along this. */
export const SUN_POS: V3 = (ACTIVE_LOOK.authoredSunPos ?? sunPosition(ACTIVE_LOOK.scenery.sunDir, 100)) as V3;
const lerp3 = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/** CD-06 storm towers: course distance, lateral offset, height (m) and yaw. A 300 m offset keeps each 240 m tower's
 *  near edge well off the road; A sits in the sky gap left of the title view. */
const STORM_TOWERS: readonly { s: number; lat: number; height: number; yaw: number }[] = [
  { s: 900, lat: -300, height: 240, yaw: 0.6 },
  { s: 1500, lat: 300, height: 240, yaw: 2.3 }
];
/** CD-06 wave 2: storm tower B, a third column between A's two stations (420 m keeps the near edge clear of the road). */
const STORM_TOWER_B: readonly { s: number; lat: number; height: number; yaw: number }[] = [{ s: 1200, lat: -420, height: 230, yaw: 1.1 }];
/** Share of a tower's height sunk below the valley plane so the cloud column rises directly from the cloud sea. */
const STORM_TOWER_SINK = 0.34;

const ROAD_SAMPLING = { wrap: "repeat" as const, anisotropy: 8 };
/**
 * Portrait: size of the ride log once the kid is `ahead` metres past it. He has left it for good and cannot touch it again; it sinks
 * into the road before the camera passes over it, because there its bark and moss filled half of a phone's frame (WCAG 2.3.1).
 */
export const leftLogSize = (ahead: number): number => Math.max(0.02, 1 - smooth(1, 4, ahead));

/** The road deck's surface; the marks on it (trackMarks.ts) are drawn with the same one. */
const roadSurface = (color: string) => material.pbr({ color, roughness: ACTIVE_LOOK.road.roughness, metallic: 0, specularIntensity: 0.1, texture: ASSETS.pathColor, normal: ASSETS.pathNormal, normalScale: 1.9, sampling: ROAD_SAMPLING });

export function buildWorld(ch: Chapter, rockMap: unknown, grassMap: unknown): World {
  const quads = spriteQuads();
  const b = scene().background(ACTIVE.fogHex).camera(camera.perspective({ ...labCameraOptions(readLabFlags(), "reversed"), position: [0, 74, 8], target: [0, 70, -20], fov: 55, near: 0.2, far: 4200 }));
  addLookNodes(b, ACTIVE_LOOK);
  let triangles = 0, chunks = 0, drawNodes = 0;
  const cullables: Cullable[] = [];
  /* only the cliff walls cast sun shadows: every caster is drawn once per cascade, and merged foliage, flowers, mesas and cloud banks are far or tiny */
  const addMesh = (m: Mesh, name: string, spec: ReturnType<typeof scenerySpec>, id?: string, castShadow = false, range?: number): void => {
    const node = geometry.custom(meshGeometry(m), { name, material: material.custom(spec), castShadow });
    const runtimeId = id ?? (range !== undefined ? name : undefined);
    b.add(runtimeId ? node.runtime({ id: runtimeId }) : node);
    if (range !== undefined && runtimeId) cullables.push({ id: runtimeId, ...boundsOf(m), range });
    triangles += m.indices.length / 3; chunks++; drawNodes++;
  };

  /* sky, valley */
  b.add(primitives.sphere({ name: "sky", size: 3600, castShadow: false, material: material.custom(skySpec()) }).runtime({ id: "sky" }));
  b.add(geometry.custom(geometry.dynamic({
    positions: f32([-3200, 0, -3200, 3200, 0, -3200, 3200, 0, 3200, -3200, 0, 3200]), normals: f32([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    uvs: f32([0, 0, 1, 0, 1, 1, 0, 1]), indices: Uint32Array.from([0, 2, 1, 0, 3, 2])
  }), { name: "valley", castShadow: false, material: material.custom(valleySpec()) }).runtime({ id: "valley" }));

  /* ground: textured PBR track and grass, banded sandstone and foliage-covered banks */
  const ground = buildGround(ch);
  ground.road.forEach((m, i) => {
    const rid = `road-${i}`;
    b.add(geometry.custom(plainGeometry(m), { name: rid, castShadow: false, material: roadSurface(ACTIVE_LOOK.road.color), side: "double" } as never).runtime({ id: rid }));
    cullables.push({ id: rid, ...boundsOf(m), range: 580 });
    triangles += m.indices.length / 3; chunks++;
  });
  ground.grass.forEach((m, i) => addMesh(m, `grass-${i}`, scenerySpec({ map: grassMap, mapMix: 0.72, mapScale: 0.9, rim: 0.16, sun: 1.2, bump: 0.05 }), undefined, false, 560));
  ground.slope.forEach((m, i) => addMesh(m, `slope-${i}`, scenerySpec({ map: rockMap, mapMix: 0.58, mapScale: 0.5, rim: 0.26, bump: 0.16 }), undefined, true, 620));
  const scatter = buildScatter(ch);
  scatter.trees.forEach((m, i) => addMesh(m, `trees-${i}`, scenerySpec({ rim: 0.36 }), undefined, false, CULL.trees));
  // low-poly trees and dome bushes near the road only in the procedural kit: Meshy lush bushes replace the dome blobs
  if (!IDOL) scatter.nearTrees.forEach((m, i) => addMesh(m, `near-trees-${i}`, scenerySpec({ rim: 0.36 }), undefined, false, CULL.trees));
  if (!IDOL) scatter.bushes.forEach((m, i) => addMesh(m, `bushes-${i}`, scenerySpec({ rim: 0.32 }), undefined, false, CULL.bushes));
  if (IDOL) {
    const meshyBushes: { position: V3; rotation: V3; scale: V3 }[] = [];
    for (let s = 14; s < ch.length - 20; s += 18) {
      for (const side of [-1, 1] as const) {
        const lat = side * (8.5 + ((s * 7 + (side > 0 ? 3 : 1)) % 5) * 1.4);
        const p = at(s, lat, groundHeight(ch, s, lat) - 0.12);
        if (!Number.isFinite(p[0]) || !Number.isFinite(p[1]) || !Number.isFinite(p[2])) continue;
        const sc = 1.15 + ((s * 13) % 7) * 0.14;
        meshyBushes.push({
          position: [p[0], p[1], p[2]],
          rotation: [0, ((s * 1.7 + side) % (Math.PI * 2)), 0],
          scale: [sc, sc, sc]
        });
      }
    }
    if (meshyBushes.length) {
      b.add(
        instances.model(MESHY_ASSETS.cdLushBush, {
          name: "meshy-roadside-bushes",
          scaleMode: "world",
          role: "setDressing",
          castShadow: false,
          receiveShadow: true,
          transforms: meshyBushes
        })
      );
      drawNodes++;
    }
  }
  scatter.rocks.forEach((m, i) => addMesh(m, `rocks-${i}`, scenerySpec({ map: rockMap, mapMix: 0.52, mapScale: 1.2, rim: 0.2, bump: 0.07 }), undefined, false, CULL.rocks));
  scatter.flowers.forEach((m, i) => addMesh(m, `flowers-${i}`, scenerySpec({ sun: 1.5, rim: 0.14 }), undefined, false, CULL.flowers));
  buildValleyForest(ch).forEach((m, i) => addMesh(m, `valley-forest-${i}`, scenerySpec({ rim: 0.22, sun: 1.0 }), undefined, false, 560));
  const mesas = buildMesas(ch);
  if (!HERO_SET) {
    mesas.meshes.forEach((m, i) => addMesh(m, `mesas-${i}`, scenerySpec({ map: rockMap, mapMix: 0.38, mapScale: 0.18, rim: 0.32, bump: 0.5 })));
  }
  /* procedural multi-part instanced set pieces along the road (material.pbr with clearcoat:0, sheen:0) */
  const place = (list: readonly { pos: V3; scale: number; yaw: number; pitch?: number; roll?: number }[]) => list.map((p) => ({ position: p.pos, rotation: [p.pitch ?? 0, p.yaw, p.roll ?? 0] as V3, scale: p.scale }));
  /* CD-17: the storm row sways the instanced hero trees in the post-squall breeze (E-G instance wind) */
  const windSpec = ACTIVE_LOOK.wind ? { strength: ACTIVE_LOOK.wind.strength, gustStrength: ACTIVE_LOOK.wind.gustStrength, directionDeg: ACTIVE_LOOK.wind.directionDeg } : undefined;
  // Idol roadside models stand on the lowest ground under their footprint (nudged off wall edges): art/idolGrounding.ts
  const heroRound = IDOL ? groundRoadside(ch, scatter.roundTrees, "round") : scatter.roundTrees;
  const heroPine = IDOL ? groundRoadside(ch, scatter.pineTrees, "pine") : scatter.pineTrees;
  const heroRocks = IDOL ? groundRoadside(ch, scatter.boulders, "rock") : scatter.boulders;
  if (HERO_SET && scatter.roundTrees.length) for (const n of IDOL ? idolRoadsideNodes("round", place(heroRound), windSpec) : buildInstancedCanopyTrees(place(scatter.roundTrees), windSpec)) { b.add(n); drawNodes++; }
  if (HERO_SET && scatter.pineTrees.length) for (const n of IDOL ? idolRoadsideNodes("pine", place(heroPine), windSpec) : buildInstancedBonsaiPines(place(scatter.pineTrees), windSpec)) { b.add(n); drawNodes++; }
  if (HERO_SET && scatter.boulders.length) for (const n of IDOL ? idolRoadsideNodes("rock", place(heroRocks)) : buildInstancedShoulderRocks(place(scatter.boulders))) { b.add(n); drawNodes++; }
  if (HERO_SET && mesas.placements.length) {
    const mesaTransforms = mesas.placements.map((m) => ({ position: m.pos, rotation: [0, m.yaw, 0] as V3, scale: [m.width / 0.55, m.height, m.width / 0.55] as V3 }));
    for (const n of buildInstancedKarstMesas(mesaTransforms)) { b.add(n); drawNodes++; }
  }
  if (HERO_SET && mesas.distantPlacements.length) {
    const distantTransforms = mesas.distantPlacements.map((m) => ({ position: m.pos, rotation: [0, m.yaw, 0] as V3, scale: [m.width / 0.55, m.height, m.width / 0.55] as V3 }));
    for (const n of buildInstancedDistantSkyIslands(distantTransforms)) { b.add(n); drawNodes++; }
  }
  /* GU47 phase 4: long soft ground shadows from the low storm sun under the hero trees and boulders (one merged draw) */
  if (ACTIVE_LOOK.scenery.receiveShadow && HERO_SET) {
    const shades = new Mesh();
    const gf = { forwardXZ: (s: number): [number, number] => { const f = frameAt(s).forward; const l = Math.hypot(f[0], f[2]) || 1; return [f[0] / l, f[2] / l]; }, groundAt: (s: number, lat: number): V3 => at(s, lat, groundHeight(ch, s, lat) + GROUND_SHADOW_LIFT) };
    appendGroundShadows(shades, [...heroRound, ...heroPine], ACTIVE_LOOK.scenery.sunDir, TREE_SHADOW, gf);
    appendGroundShadows(shades, heroRocks, ACTIVE_LOOK.scenery.sunDir, BOULDER_SHADOW, gf);
    if (shades.vertexCount) {
      b.add(geometry.custom(plainGeometry(shades), { name: "ground-shadows", castShadow: false, material: material.custom({ ...shadowSpec(), uniforms: { shadowAlpha: { type: "f32", value: GROUND_SHADOW_ALPHA } } }) }).runtime({ id: "ground-shadows" }));
      triangles += shades.indices.length / 3; chunks++; drawNodes++;
    }
  }
  const cloudIds: string[] = [];
  if (HERO_SET) {
    const cloudBanks = buildCloudBankPlacements(ch);
    if (cloudBanks.heroFlankingA.length) for (const n of buildInstancedFlankingCumulus("flanking-cumulus-a", cloudBanks.heroFlankingA, 11)) { b.add(n); drawNodes++; }
    if (cloudBanks.heroFlankingB.length) for (const n of buildInstancedFlankingCumulus("flanking-cumulus-b", cloudBanks.heroFlankingB, 47)) { b.add(n); drawNodes++; }
    if (cloudBanks.seaBanks.length) for (const n of buildInstancedSkyCumulusSea(cloudBanks.seaBanks)) { b.add(n); drawNodes++; }
  } else {
    buildClouds(ch).forEach((m, i) => {
      const cid = `clouds-${i}`;
      cloudIds.push(cid);
      addMesh(m, cid, ACTIVE_LOOK.id === "storm-washed" ? cloudSpec(0.36) : scenerySpec({ sun: 0.85, rim: 0.5 }), cid);
    });
  }
  /* CD-06: procedural silver-lined storm cumulonimbus towers rising out of the cloud sea beyond the cloud banks */
  if (ACTIVE_LOOK.id === "storm-washed") {
    const towerTransformsA = STORM_TOWERS.map((t) => { const p = at(t.s, t.lat, 0); return { position: [p[0], -STORM_TOWER_SINK * t.height, p[2]] as V3, rotation: [0, t.yaw, 0] as V3, scale: t.height }; });
    const towerTransformsB = STORM_TOWER_B.map((t) => { const p = at(t.s, t.lat, 0); return { position: [p[0], -STORM_TOWER_SINK * t.height, p[2]] as V3, rotation: [0, t.yaw, 0] as V3, scale: t.height }; });
    for (const n of buildInstancedStormTowers("storm-towers", towerTransformsA, 0)) { b.add(n); drawNodes++; }
    for (const n of buildInstancedStormTowers("storm-towers-b", towerTransformsB, 31)) { b.add(n); drawNodes++; }
  }
  buildObstacles(ch).forEach((m, i) => addMesh(m, `obstacles-${i}`, scenerySpec({ map: rockMap, mapMix: 0.4, mapScale: 1.5, bump: 0.06 }), undefined, false, 340));
  addMesh(buildBridges(ch), "bridges", scenerySpec({ rim: 0.15 }));
  addMesh(buildGorgePosts(ch), "gorge-posts", scenerySpec({ rim: 0.25 }));
  /* WP-29: multi-material curved-roof Sky Hermit Cottage ("home-hut") facing the track (-right), with earthen mound behind */
  const hut = buildHut(ch, false);
  if (hut) addMesh(hut, "home", scenerySpec({ rim: 0.2 }), undefined, false, 480);
  if (ch.home) {
    const hf = frameAt(ch.home.s, 9.5);
    const hutPos: V3 = [hf.point[0], hf.point[1], hf.point[2]];
    const hutYaw = yawOf([-hf.right[0], -hf.right[1], -hf.right[2]]);
    // the Idol cottage sits on the lowest ground under its 3.3 m footprint (the procedural hut stays at the road point)
    b.add(IDOL ? idolCottageNode([hutPos[0], groundCottageY(ch, ch.home.s, 9.5), hutPos[2]], hutYaw) : buildSkyHermitCottageNode(hutPos, hutYaw));
    cullables.push({ id: "home-hut", centre: hutPos, radius: 8, range: 480 });
    drawNodes++;
  }
  /* WP-29: crimson sanctuary torii gates framing checkpoints and the home threshold outside the road shoulders */
  const toriiPlacements = buildSanctuaryToriiPlacements(ch);
  for (const torii of toriiPlacements) {
    b.add(IDOL ? idolShrineGateNode(torii.name, torii.pos, torii.yaw, groundPillarsY(ch, torii.s, SHRINE_PILLAR_X)) : buildSanctuaryToriiNode(torii.name, torii.pos, torii.yaw));
    cullables.push({ id: torii.name, centre: torii.pos, radius: 12, range: 380 });
    drawNodes++;
  }
  /* 6.4.2 Branching storm-gate lightning arcs spanning the sanctuary gates & crackling storm overhead */
  if (toriiPlacements.length > 0) {
    const arcCount = toriiPlacements.length;
    const lPos = new Float32Array(arcCount * 4 * 3);
    const lNorm = new Float32Array(arcCount * 4 * 3);
    const lUv = new Float32Array(arcCount * 4 * 2);
    const lIdx = new Uint16Array(arcCount * 6);
    toriiPlacements.forEach((torii, i) => {
      const cy = Math.cos(torii.yaw), sy = Math.sin(torii.yaw);
      const rx = cy * 4.4, rz = -sy * 4.4;
      const baseY = torii.pos[1] + 5.2;
      const topY = torii.pos[1] + 15.8;
      const seed = ((i + 1) * 0.371) % 1;
      const vB = i * 4;
      const verts: readonly (readonly [number, number, number, number, number])[] = [
        [torii.pos[0] - rx, baseY, torii.pos[2] - rz, 0, 0],
        [torii.pos[0] + rx, baseY, torii.pos[2] + rz, 1, 0],
        [torii.pos[0] + rx, topY, torii.pos[2] + rz, 1, 1],
        [torii.pos[0] - rx, topY, torii.pos[2] - rz, 0, 1]
      ];
      for (let c = 0; c < 4; c++) {
        const [vx, vy, vz, u, v] = verts[c]!;
        const vi = vB + c;
        lPos[vi * 3] = vx; lPos[vi * 3 + 1] = vy; lPos[vi * 3 + 2] = vz;
        lNorm[vi * 3] = 0; lNorm[vi * 3 + 1] = 1; lNorm[vi * 3 + 2] = seed;
        lUv[vi * 2] = u; lUv[vi * 2 + 1] = v;
      }
      const o = i * 6;
      lIdx[o] = vB; lIdx[o + 1] = vB + 1; lIdx[o + 2] = vB + 2;
      lIdx[o + 3] = vB; lIdx[o + 4] = vB + 2; lIdx[o + 5] = vB + 3;
    });
    b.add(geometry.custom(geometry.define({ positions: lPos, normals: lNorm, uvs: lUv, indices: lIdx }), {
      name: "storm-gate-lightning",
      material: material.custom(stormLightningSpec()),
      castShadow: false,
      receiveShadow: false
    }).runtime({ id: "storm-gate-lightning" }));
    drawNodes++;
  }
  /* 6.4.2 Soaring sky bird flock circling high above the valley cliffs & bright cumulus track */
  {
    const birdCount = 44;
    const bPos = new Float32Array(birdCount * 8 * 3);
    const bNorm = new Float32Array(birdCount * 8 * 3);
    const bUv = new Float32Array(birdCount * 8 * 2);
    const bIdx = new Uint16Array(birdCount * 12);
    const bHash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    for (let i = 0; i < birdCount; i++) {
      const seed = bHash(i * 19 + 5);
      const ax = (bHash(i * 23 + 3) - 0.5) * 64;
      const ay = 11 + bHash(i * 29 + 7) * 18;
      const az = (bHash(i * 31 + 11) - 0.5) * 72;
      const span = 0.85 + bHash(i * 37 + 13) * 0.55;
      const chord = span * 0.44;
      const vB = i * 8;
      const wV = (slot: number, sx: number, cz: number, u: number, v: number) => {
        const vi = vB + slot;
        bPos[vi * 3] = ax; bPos[vi * 3 + 1] = ay; bPos[vi * 3 + 2] = az;
        bNorm[vi * 3] = sx; bNorm[vi * 3 + 1] = cz; bNorm[vi * 3 + 2] = seed;
        bUv[vi * 2] = u; bUv[vi * 2 + 1] = v;
      };
      wV(0, 0.01, -chord, 0, 0); wV(1, span, -chord, 1, 0); wV(2, span, chord, 1, 1); wV(3, 0.01, chord, 0, 1);
      wV(4, -0.01, -chord, 0, 0); wV(5, -span, -chord, 1, 0); wV(6, -span, chord, 1, 1); wV(7, -0.01, chord, 0, 1);
      const o = i * 12;
      bIdx[o] = vB; bIdx[o + 1] = vB + 1; bIdx[o + 2] = vB + 2;
      bIdx[o + 3] = vB; bIdx[o + 4] = vB + 2; bIdx[o + 5] = vB + 3;
      bIdx[o + 6] = vB + 4; bIdx[o + 7] = vB + 6; bIdx[o + 8] = vB + 5;
      bIdx[o + 9] = vB + 4; bIdx[o + 10] = vB + 7; bIdx[o + 11] = vB + 6;
    }
    b.add(geometry.custom(geometry.define({ positions: bPos, normals: bNorm, uvs: bUv, indices: bIdx }), {
      name: "cumulus-sky-flock",
      material: material.custom(cumulusFlockSpec()),
      castShadow: false,
      receiveShadow: false
    }).runtime({ id: "cumulus-sky-flock" }));
    drawNodes++;
  }
  addMesh(buildCheckpointFlags(ch), "checkpoint-flags", scenerySpec({ rim: 0.3, sun: 1.3 }));
  /* CD-20: cairns and cloth-strip cord poles at the gorges, one merged draw (storm-washed row) */
  if (ACTIVE_LOOK.id === "storm-washed") addMesh(buildWaymarks(ch), "waymarks", scenerySpec({ rim: 0.25 }));

  /* CD-12: rain puddles on the wet track, one merged mesh (storm-washed row) */
  if (ACTIVE_LOOK.road.puddles) {
    const puddles = buildPuddles(ch);
    b.add(geometry.custom(plainGeometry(puddles), { name: "puddles", castShadow: false, material: material.custom(puddleSpec()) }).runtime({ id: "puddles" }));
    triangles += puddles.indices.length / 3; chunks++; drawNodes++;
  }

  /* CD-16: a waterfall off the sun-side drop into the cloud sea, one ribbon (storm-washed row) */
  if (ACTIVE_LOOK.id === "storm-washed") {
    const falls = buildWaterfall(ch), path = waterfallPath(ch);
    b.add(geometry.custom(plainGeometry(falls), { name: "waterfall", castShadow: false, material: material.custom(waterfallSpec(path[path.length - 1]!.v)) }).runtime({ id: "waterfall" }));
    triangles += falls.indices.length / 3; chunks++; drawNodes++;
  }

  /* water: a shallow stream across the track */
  ch.waters.forEach((w, i) => {
    const m = new Mesh();
    let prev = -1;
    for (let s = w.start - 2; s <= w.end + 2; s += 2) {
      const l = at(s, -ROAD_HALF - 3, 0.07), r = at(s, ROAD_HALF + 3, 0.07);
      const k = m.vertex(l, [0, 1, 0], [0, s / 12], [1, 1, 1]); m.vertex(r, [0, 1, 0], [1, s / 12], [1, 1, 1]);
      if (prev >= 0) m.quad(prev, prev + 1, k + 1, k);
      prev = k;
    }
    b.add(geometry.custom(plainGeometry(m), { name: `river-${i}`, castShadow: false, material: material.custom(waterSpec()) }).runtime({ id: `river-${i}` }));
  });

  /* characters and set pieces */
  /* CD-03: articulated multi-material Sky Kid Cloud-Surfer Hero with cool PBR rim sheen on rows that set one */
  b.add(IDOL ? idolHeroNode(ACTIVE_LOOK.heroRim) : buildSkyKidHeroNode(ACTIVE_LOOK.heroRim));
  drawNodes += IDOL ? 1 : 13;
  // storm-washed has no ambient fill and a low side sun, so the ride log's camera-facing side crushed to near black in the
  // title orbit (p5 17); a 2.4x hemisphere fill on the log alone brings back the bark (GU47 phase 2)
  if (ch.log) b.add(IDOL ? idolRideLogNode() : geometry.custom(meshGeometry(buildLog()), { name: "ride-log", material: material.custom(scenerySpec({ rim: 0.3, fill: ACTIVE_LOOK.id === "storm-washed" ? 2.4 : 1 })) }).runtime({ id: "ride-log" }));
  const shadowQuad = new Mesh();
  shadowQuad.vertex([-0.5, 0, -0.5], [0, 1, 0], [0, 0], [1, 1, 1]); shadowQuad.vertex([0.5, 0, -0.5], [0, 1, 0], [1, 0], [1, 1, 1]); shadowQuad.vertex([0.5, 0, 0.5], [0, 1, 0], [1, 1], [1, 1, 1]); shadowQuad.vertex([-0.5, 0, 0.5], [0, 1, 0], [0, 1], [1, 1, 1]); shadowQuad.quad(0, 1, 2, 3);
  /* CD-02 / GU47 phase 4: the soft contact quad under the runner on both rows (the low storm sun throws the cast shadow
     metres to the side, so the feet need their own contact; slightly lighter where the sun shadow is received) */
  b.add(geometry.custom(plainGeometry(shadowQuad), { name: "hero-shadow", castShadow: false, material: material.custom(shadowSpec()) }).runtime({ id: "hero-shadow" }));
  b.add(IDOL ? idolCloudNode() : buildGoldenSkyCloudNode());
  b.add(buildSkyStaffNode());
  for (const ball of ch.balls) b.add(buildStarSphereNode(ball.star));
  if (ch.home) b.add(buildStarSphereNode(ch.home.star));
  ch.meat.forEach((_, i) => b.add(IDOL ? idolRoastNode(i, IDOL_ROAST_HEIGHT) : buildHoneyRoastPickupNode(i)));
  for (let i = 0; i < COIN_POOL_CAP; i++) b.add(buildSkyCoinNode(i));
  ch.boulders.forEach((_, i) => b.add(IDOL ? idolBoulderNode(i) : buildCarvedBoulderNode(i)));
  const dives = ch.creatures.filter((c) => c.type === "pteranodon");
  dives.forEach((_, i) => b.add(IDOL ? idolPterosaurNode(i) : buildSkyPterosaurNode(i)));
  const hasRex = ch.creatures.some((c) => c.type === "trex");
  if (hasRex) b.add(IDOL ? idolTyrantNode() : buildStormTyrantNode());

  const quad = (() => { const m = new Mesh(); m.vertex([-0.5, 0, -0.5], [0, 1, 0], [0, 0], [1, 1, 1]); m.vertex([0.5, 0, -0.5], [0, 1, 0], [1, 0], [1, 1, 1]); m.vertex([0.5, 0, 0.5], [0, 1, 0], [1, 1], [1, 1, 1]); m.vertex([-0.5, 0, 0.5], [0, 1, 0], [0, 1], [1, 1, 1]); m.quad(0, 1, 2, 3); return m; })();
  const warnIds: string[] = [];
  const warn = (id: string, round: boolean): void => { warnIds.push(id); b.add(geometry.custom(plainGeometry(quad), { name: id, castShadow: false, material: material.custom(warnSpec(round)) }).runtime({ id })); };
  ch.boulders.forEach((_, i) => warn(`warn-boulder-${i}`, false));
  dives.forEach((_, i) => warn(`warn-dive-${i}`, true));
  const rexCreature = ch.creatures.find((c) => c.type === "trex");
  [...(rexCreature?.bites ?? []).map((s) => ({ s, kind: "bite" })), ...(rexCreature?.swipes ?? []).map((s) => ({ s, kind: "swipe" }))].sort((x, y) => x.s - y.s).forEach((_, i) => warn(`warn-rex-${i}`, false));

  b.add(geometry.custom(spritePoolGeometry(ORB_CAP, quads), { name: "orbs", material: material.custom(glowSpec(quads)) }).runtime({ id: "orbs" }));
  if (ACTIVE_LOOK.id === "storm-washed") {
    // R23 duel back-rim spotlight that lifts hero & Storm Tyrant silhouettes during the dark storm duel
    b.add(lights.directional({ name: "duel-back-rim", position: [-18, 20, -28], target: [0, 2, 0], color: "#b6dcff", intensity: 0, shadow: false }).runtime({ id: "duel-back-rim" }));
    const dustAtlas = createSkyFlipbookAtlas("dust", [238, 245, 255]);
    const sparkAtlas = createSkyFlipbookAtlas("sparks", [255, 198, 92]);
    const plasmaAtlas = createSkyFlipbookAtlas("plasma", [159, 200, 255]);
    b.add(flipbookWithVisibility({
      name: "vfx-cloud-wake", texture: dustAtlas.texture, spriteColumns: dustAtlas.columns, spriteRows: dustAtlas.rows,
      frameRate: 28, size: 1.9, color: "#eef3f8", intensity: 0.95, blend: "alpha", position: [0, -1000, 0], visible: false
    }).runtime({ id: "vfx-cloud-wake" }));
    b.add(flipbookWithVisibility({
      name: "vfx-orb-spark", texture: sparkAtlas.texture, spriteColumns: sparkAtlas.columns, spriteRows: sparkAtlas.rows,
      frameRate: 34, size: 2.1, color: "#ffb347", intensity: 1.45, blend: "additive", position: [0, -1000, 0], visible: false
    }).runtime({ id: "vfx-orb-spark" }));
    b.add(flipbookWithVisibility({
      name: "vfx-duel-plasma", texture: plasmaAtlas.texture, spriteColumns: plasmaAtlas.columns, spriteRows: plasmaAtlas.rows,
      frameRate: 32, size: 2.6, color: "#9fc8ff", intensity: 1.55, blend: "additive", position: [0, -1000, 0], visible: false
    }).runtime({ id: "vfx-duel-plasma" }));
    b.add(flipbookWithVisibility({
      name: "vfx-log-dust", texture: dustAtlas.texture, spriteColumns: dustAtlas.columns, spriteRows: dustAtlas.rows,
      frameRate: 24, size: 2.2, color: "#e5cf9f", intensity: 0.85, blend: "alpha", position: [0, -1000, 0], visible: false
    }).runtime({ id: "vfx-log-dust" }));
  }
  const fx = new Fx(quads);
  fx.addTo(b);

  return { scene: b, bind: (app) => bindRuntime(app, ch, fx, { triangles, chunks, drawNodes }, cullables, quads, cloudIds) };
}

/* ------------------------------------------------------------------------------------- runtime */
function bindRuntime(app: AuraApp, ch: Chapter, fx: Fx, stats: WorldStats, cullables: readonly Cullable[], quads = false, cloudIds: readonly string[] = []): WorldRuntime {
  const cam = app.camera;
  if (!cam) throw new Error("cumulus-dash: the app exposes no camera controller");
  const handles = new Map<string, ReturnType<AuraApp["nodes"]["require"]>>();
  const node = (id: string) => { let h = handles.get(id); if (!h) handles.set(id, h = app.nodes.require(id)); return h; };
  const hero = node("hero"), cloud = node("sky-cloud"), staff = node("staff"), sky = node("sky"), valley = node("valley");
  const orbs = spritePoolHandle(node("orbs"), quads);
  const orbPos = new Float32Array(ORB_CAP * 3), orbTone = new Float32Array(ORB_CAP * 3), orbSize = new Float32Array(ORB_CAP), orbAlpha = new Float32Array(ORB_CAP);
  const rexAttacks = [...(ch.creatures.find((c) => c.type === "trex")?.bites ?? []).map((s) => ({ s, kind: "bite" as const })), ...(ch.creatures.find((c) => c.type === "trex")?.swipes ?? []).map((s) => ({ s, kind: "swipe" as const }))].sort((x, y) => x.s - y.s);
  const dives = ch.creatures.filter((c) => c.type === "pteranodon");
  const riverIds = ch.waters.map((_, i) => `river-${i}`);
  const chase = cameras.chase();
  let eye: V3 | null = null, look: V3 | null = null;
  let animClip = "", animT = 0, wispT = 0, clock = 0;
  let rexS = 0, rexInit = false;
  let camPhase = "";
  // Idol hero motion (captured clips + gait foot IK); `?idol=0` keeps the procedural hero
  const heroMotion = IDOL ? createHeroMotion() : null;
  // Idol tyrant: code-driven skeleton (art/rexAnimation.ts), its last world position, a smoothed facing turn and the roar clock
  const rexDriver = IDOL && ch.creatures.some((c) => c.type === "trex") ? createRexDriver() : null;
  let rexPrev: V3 | null = null, rexTurn = REX_ROAD_TURN, rexSeen = 0;
  const camPos: { eye: V3; target: V3 } = { eye: [0, 0, 0], target: [0, 0, 0] };
  const view: WorldView = { eye: [0, 0, 0], target: [0, 0, 0], fov: 55, aspect: 1, hero: [0, 0, 0], log: null, hut: null, culled: 0, bars: 0, titleT: 0 };
  /* CD-18 (storm-washed row): title flyover clock, trauma from impact rises, launch FOV kick */
  const cinematic = ACTIVE_LOOK.id === "storm-washed";
  let titleT = 0, titleWall0 = 0, lastPhase = "", lastImpact = 0, sinceLaunch = Infinity;
  /* CD-15 (storm-washed row): the preset pack is registered with the game's reduced-motion setting (re-registered on a
     toggle); events fire their preset through app.effects; the cloud mount trails a silver ribbon while ridden */
  let vfxMotion: boolean | null = null;
  let gliderTrail: { stop(): void } | null = null;
  const vfxFired: Record<string, number> = {};
  const impactRig = createImpactRig({ reducedMotion: false });
  const wakeFlipbook = cinematic ? app.nodes.get("vfx-cloud-wake") : undefined;
  const sparkFlipbook = cinematic ? app.nodes.get("vfx-orb-spark") : undefined;
  const plasmaFlipbook = cinematic ? app.nodes.get("vfx-duel-plasma") : undefined;
  const logDustFlipbook = cinematic ? app.nodes.get("vfx-log-dust") : undefined;
  const duelRimLight = cinematic ? app.nodes.get("duel-back-rim") : undefined;
  let wakeTimer = 0, sparkTimer = 0, plasmaTimer = 0;
  let sparkAnchor: V3 = [0, -1000, 0];
  let plasmaAnchor: V3 = [0, -1000, 0];
  let lastDuelRim = -1;
  let logDustClock = 0;
  const fallsLip = waterfallLip(ch);
  let sprayT = 0;
  /* CD-09 / CD-11: god rays and glider motion blur on High/Ultra only, never on a phone (zero DOF blur); the plan is
     re-evaluated every frame (moment, riding, tier, reduced motion) and only changed states are written */
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  let postStates: Readonly<Record<string, boolean>> = {};
  const quality = app.quality; // B2: typed AuraApp.quality (no partial cast)
  if (cinematic) postStates = applyCumulusPostPlan(app.post, cumulusPostPlan({ tier: quality?.tier, coarsePointer: coarse }));
  /* 6.0 uplift: the look preset's GTAO at production strength (was the preset's soft default), so the hero, steeds, rocks,
     trees and set pieces sit on the track; patched once (post overrides merge, no scene rebuild) */
  if (cinematic) { try { app.post?.setEffect("ambientOcclusion", CUMULUS_AO); } catch { /* no runtime AO on this chain */ } }
  const cullShown = new Map<string, boolean>();
  let footsteps = 0;
  /* footprints, the ride log's groove, boulder ruts and landing craters on the track (trackMarks.ts; storm-washed row) */
  const marks = new TrackMarks(app, ch);
  const mountMarks = (reducedMotion: boolean): void => {
    try {
      const tier = cinematic ? pageGroundFxTier((app.diagnostics() as { backend?: string } | undefined)?.backend) : "off";
      marks.mount({ surface: roadSurface(ACTIVE_LOOK.road.color), clod: "#b98a63", dust: [0.5, 0.34, 0.21] }, tier, reducedMotion);
    } catch (error) {
      marks.dispose();
      console.warn("cumulus-dash: track marks unavailable", error);
    }
  };
  let marksReady = false, marksS = 0, fallSpeed = 0, shownLogSize = 1;
  /* finale camera: the hut and its mound are solid, and the eye stays above the ground around the home frame */
  const finaleClear = createCameraClearance();
  const homeFrame = ch.home ? frameAt(ch.home.s) : null;
  const hutCentre: V3 | null = ch.home ? at(ch.home.s, 9.5, 2.4) : null;
  const finaleBlocked = (x: number, y: number, z: number): boolean => {
    if (!homeFrame || !ch.home) return false;
    const d: V3 = [x - homeFrame.point[0], y - homeFrame.point[1], z - homeFrame.point[2]];
    const sOff = d[0] * homeFrame.forward[0] + d[1] * homeFrame.forward[1] + d[2] * homeFrame.forward[2];
    const lat = d[0] * homeFrame.right[0] + d[1] * homeFrame.right[1] + d[2] * homeFrame.right[2];
    const up = d[0] * homeFrame.up[0] + d[1] * homeFrame.up[1] + d[2] * homeFrame.up[2];
    if (up < groundHeight(ch, ch.home.s + sOff, lat) + 0.6) return true;
    if (Math.hypot(sOff, lat - 9.5) < 3.9 && up < 6.4) return true;
    const mx = (lat - 15.5) / 6.6, my = (up + 0.4) / 2.8, mz = sOff / 5.6;
    return mx * mx + my * my + mz * mz < 1;
  };
  const foot = (g: Game): V3 => at(g.state.s, g.state.lane, g.state.jump);

  const gait: GaitReport = { clip: "", phase: 0, groundSpeed: 0, rate: 1, weight: 0, cadence: 0, stance: 0, lean: 0, overspeed: false };
  let gaitPhase = 0;
  const loco = createLocomotion({ gaits: [{ name: "idle", speed: 0, cycle: 4.03 }, { name: "run", speed: CLIP_FOOT_SPEED.run, cycle: LEG_CLIPS.run.duration }], minRate: 0.6, maxRate: MAX_RATE });
  const play = (clip: string, rate: number, dt: number, groundSpeed = 0, stepFx?: (side: "left" | "right") => void): void => {
    if (clip !== animClip) { animClip = clip; animT = 0; }
    const before = animT;
    animT += dt * rate;
    gait.clip = clip; gait.groundSpeed = groundSpeed; gait.rate = rate;
    if (clip === "run") {
      const dur = LEG_CLIPS.run.duration;
      const w = gaitWeight(groundSpeed);
      const gp = gaitParams(groundSpeed);
      const gBefore = gaitPhase;
      if (w <= 0) gaitPhase = animT / dur - CLIP_TOUCHDOWN_LEFT;
      else {
        // legs, hips and arms share one phase: the stride cycle is locked to the gait so arm swing matches footfalls
        gaitPhase = advanceGaitPhase(gaitPhase, groundSpeed, dt);
        animT = (gaitPhase + CLIP_TOUCHDOWN_LEFT) * dur;
      }
      gait.weight = w; gait.cadence = gp.cadence; gait.stance = gp.stance; gait.lean = gp.lean * w; gait.overspeed = false;
      gait.phase = gaitPhase;
      const td = w > 0 ? gaitTouchdowns(gBefore, gaitPhase) : touchdowns("run", before / dur, animT / dur);
      if (stepFx) { for (let i = 0; i < td.left; i++) stepFx("left"); for (let i = 0; i < td.right; i++) stepFx("right"); }
    } else {
      gait.weight = 0; gait.cadence = 0; gait.stance = 0; gait.lean = 0; gait.phase = 0; gait.overspeed = false;
    }
  };

  function emitPresets(g: Game, events: readonly string[], p: V3): void {
    if (!cinematic) return;
    if (vfxMotion !== g.reducedMotion) { vfxMotion = g.reducedMotion; registerCumulusVfx(app.effects, g.reducedMotion); }
    for (const e of events) {
      const wet = e === "land" && ch.waters.some((w) => g.state.s >= w.start - 2 && g.state.s <= w.end + 2);
      for (const kind of cumulusVfxFor(e, wet)) {
        try { app.effects?.burst(kind, [p[0], p[1] + 0.2, p[2]], { camera: false }); vfxFired[kind] = (vfxFired[kind] ?? 0) + 1; } catch { /* effects runtime unavailable */ }
      }
    }
  }

  function emitEvents(g: Game, events: readonly string[]): void {
    const s = g.state, f = frameAt(s.s, s.lane), p = foot(g), up = f.up;
    emitPresets(g, events, p);
    const chest: V3 = [p[0] + up[0] * 1.3, p[1] + up[1] * 1.3, p[2] + up[2] * 1.3];
    for (const e of events) {
      if (e === "jump" || e === "land") { fx.dust(p, up, e === "land" ? 7 : 5, "#e8d4a8", 0.9); wakeTimer = Math.max(wakeTimer, 0.36); }
      else if (e === "dismount") { fx.dust(p, up, 12, "#d9c08a", 1.3); fx.burst(p, up, "#ffe9a8", 10, 0.9); wakeTimer = Math.max(wakeTimer, 0.55); }
      else if (e === "splash") { fx.dust(p, up, 10, "#d8f4ff", 1); fx.ring(at(s.s, s.lane, 0.1), up, "#d8f4ff", 0.8); }
      else if (e === "extend") fx.ring(p, up, "#ffe27a", 1);
      else if (e === "launch" || e === "power-launch") {
        fx.burst(chest, up, "#fff3b0", 18, 1.3); fx.ring(p, up, "#fff3b0", 1.4);
        wakeTimer = Math.max(wakeTimer, 0.6);
        if (!g.reducedMotion) impactRig.trigger({ freezeSeconds: e === "power-launch" ? 0.032 : 0.02, trauma: e === "power-launch" ? 0.26 : 0.18, fovKickDeg: e === "power-launch" ? 3.8 : 2.2 });
        if (e === "power-launch") { sparkTimer = Math.max(sparkTimer, 0.45); sparkAnchor = chest; }
      }
      else if (e === "perfect") {
        fx.burst(chest, up, "#ffffff", 26, 1.7); fx.ring(p, up, "#ffffff", 2);
        sparkTimer = Math.max(sparkTimer, 0.5); sparkAnchor = chest;
        if (!g.reducedMotion) impactRig.trigger({ freezeSeconds: 0.035, trauma: 0.24, fovKickDeg: 3.2 });
      }
      else if (e === "strike") fx.burst([p[0] + f.forward[0] * 2, p[1] + 1.2, p[2] + f.forward[2] * 2], up, "#fff0b0", 12, 1.1);
      else if (e === "strike-hit" || e === "duel-won" || e === "trex-struck") {
        fx.burst(chest, up, "#ffe27a", e === "duel-won" ? 40 : 22, e === "duel-won" ? 2.2 : 1.6); fx.ring(p, up, "#ffffff", e === "duel-won" ? 2.6 : 1.8);
        sparkTimer = Math.max(sparkTimer, 0.52); sparkAnchor = chest;
        plasmaTimer = Math.max(plasmaTimer, e === "duel-won" ? 0.65 : 0.48); plasmaAnchor = [chest[0] + f.forward[0] * 1.4, chest[1] + 0.3, chest[2] + f.forward[2] * 1.4];
        if (!g.reducedMotion) impactRig.trigger({ freezeSeconds: e === "duel-won" ? 0.045 : 0.04, trauma: e === "duel-won" ? 0.34 : 0.26, fovKickDeg: e === "duel-won" ? 3.5 : 2.2 });
      }
      else if (e === "skypearl") {
        fx.burst(chest, up, "#ffb347", 28, 1.7); fx.ring(p, up, "#ffd27a", 1.5);
        sparkTimer = Math.max(sparkTimer, 0.55); sparkAnchor = chest;
        if (!g.reducedMotion) impactRig.trigger({ freezeSeconds: 0.04, trauma: 0.28, fovKickDeg: 3.0 });
      }
      else if (e === "meat") fx.burst(chest, up, "#ffb98a", 18, 1.2);
      else if (e === "orb") fx.burst(chest, up, "#fff0b8", 3, 0.5);
      else if (e === "checkpoint") {
        fx.ring(p, up, "#ffe9a0", 1.6);
        sparkTimer = Math.max(sparkTimer, 0.42); sparkAnchor = chest;
        if (!g.reducedMotion) impactRig.trigger({ freezeSeconds: 0.018, trauma: 0.16, fovKickDeg: 2.0 });
      }
      else if (e === "glider-ready") { fx.ring(p, up, "#fff0a8", 1.3); sparkTimer = Math.max(sparkTimer, 0.38); sparkAnchor = chest; }
      else if (e === "glider-call" || e === "glider-mount") {
        fx.burst(p, up, "#fff3c0", 22, 1.4); fx.ring(p, up, "#ffe6a0", 1.3);
        wakeTimer = Math.max(wakeTimer, 0.65);
        if (!g.reducedMotion && e === "glider-mount") impactRig.trigger({ freezeSeconds: 0.025, trauma: 0.2, fovKickDeg: 3.4 });
      }
      else if (e === "glider-end") { fx.burst(p, up, "#fff3c0", 14, 1); wakeTimer = Math.max(wakeTimer, 0.45); }
      else if (e === "glider-knocked") { fx.burst(chest, up, "#ffd9c8", 26, 1.6); if (!g.reducedMotion) impactRig.trigger({ freezeSeconds: 0.04, trauma: 0.38, fovKickDeg: -1.8 }); }
      else if (e === "hit" || e === "boulder-hit" || e === "trex-bite" || e === "trex-swipe" || e === "ptera-grab") {
        fx.burst(chest, up, "#ffd0b0", 16, 1.5); fx.dust(p, up, 8, "#cdb78e", 1.1);
        if (!g.reducedMotion) impactRig.trigger({ freezeSeconds: 0.045, trauma: 0.4, fovKickDeg: -2.0 });
      }
      else if (e === "respawn") fx.ring(p, up, "#ffffff", 1.6);
    }
  }

  return {
    stats,
    gait,
    camera: camPos,
    view,
    get footsteps() { return footsteps; },
    post: () => ({ ...postStates }),
    vfx: () => ({ registered: vfxMotion !== null, fired: { ...vfxFired }, trail: gliderTrail !== null, liveCount: app.effects?.liveCount ?? 0 }),
    cutCamera() { eye = null; look = null; chase.reset(); finaleClear.reset(); impactRig.reset(); wakeTimer = 0; sparkTimer = 0; plasmaTimer = 0; },
    update(g, dt, aspect, events) {
      clock += dt;
      const feel = impactRig.step(dt);
      const s = g.state, f = frameAt(s.s, s.lane), phase = g.phase;
      const n = s.glider, riding = n.active || n.call > 0;
      emitEvents(g, events);
      // the title flyover runs on wall-clock time: frame dt is clamped to 0.1 s, so on a slow device (software WebGL2 draws
      // about one frame a second) a dt-summed clock never reached 7 s and the camera stayed parked at the opening pose
      const wall = typeof performance !== "undefined" ? performance.now() / 1000 : 0;
      if (phase !== lastPhase) { if (phase === "menu") { titleT = 0; titleWall0 = wall; } lastPhase = phase; }
      else if (phase === "menu") titleT = Math.max(titleT + dt, wall - titleWall0);
      if (events.includes("launch") || events.includes("power-launch")) sinceLaunch = 0; else sinceLaunch += dt;
      if (!marksReady) { marksReady = true; mountMarks(g.reducedMotion); }
      marks.softness = aspect < 1 ? PORTRAIT_SOFTNESS : 0;
      // a new run, a respawn or a jump along the course starts on clean ground
      if (marks.mounted && (s.s < marksS - 3 || s.s > marksS + 12)) marks.clear();
      marksS = s.s;
      if (phase === "playing" && events.includes("land") && !(ch.log && s.s < ch.log)) marks.land(s.s, s.lane, fallSpeed);
      fallSpeed = Math.max(0, -s.jumpVelocity);

      /* ---- hero pose ---- */
      const composeHeadingEulerZYX = (headingYaw: number, localPitch: number, localRoll: number): V3 => {
        // R = Ry(headingYaw) · Rz(localRoll) · Rx(localPitch) -> exact @aura3d/engine ZYX Euler angles (Rz · Ry · Rx)
        const cy = Math.cos(headingYaw), sy = Math.sin(headingYaw);
        const cz = Math.cos(localRoll), sz = Math.sin(localRoll);
        const cx = Math.cos(localPitch), sx = Math.sin(localPitch);
        const m11 = cy * cz;
        const m21 = sz;
        const m31 = -sy * cz;
        const m32 = sy * sz * cx + cy * sx;
        const m33 = -sy * sz * sx + cy * cx;
        const ey = Math.asin(-Math.max(-1, Math.min(1, m31)));
        if (Math.abs(m31) < 0.999999) {
          return [Math.atan2(m32, m33), ey, Math.atan2(m21, m11)];
        }
        const m12 = -cy * sz * cx + sy * sx;
        const m22 = cz * cx;
        return [0, ey, Math.atan2(-m12, m22)];
      };
      // the kid's feet ride on the log's top (the Idol log is 2.04 m across: at the procedural 1.9 m lift his feet sank into it)
      const onLog = ch.log ? 1 - smooth(ch.log - 0.3, ch.log, s.s) : 0;
      const logLift = (IDOL ? RIDE_LOG_TOP : 1.9) * onLog;
      let h = s.jump + logLift;
      let pos: V3 = at(s.s, s.lane, h);
      let yaw = yawOf(f.forward) - s.laneVelocity * 0.035;
      // log-rolling balance: a slow side-to-side sway over the turning trunk while he runs on it
      let roll = Math.max(-0.32, Math.min(0.32, -s.laneVelocity * 0.012)) + (g.reducedMotion ? 0 : Math.sin(clock * 2.6) * 0.07 * onLog * (s.jump < 0.1 ? 1 : 0));
      let pitch = 0;
      if (phase === "falling" && g.falling) {
        const fl = g.falling, ff = frameAt(fl.s, fl.lane);
        pos = [ff.point[0] + ff.forward[0] * fl.t * 9 + ff.up[0] * (fl.jump + fl.y), ff.point[1] + ff.forward[1] * fl.t * 9 + ff.up[1] * (fl.jump + fl.y), ff.point[2] + ff.forward[2] * fl.t * 9 + ff.up[2] * (fl.jump + fl.y)];
        pitch = Math.min(1.25, fl.t * 2.8);
      } else if ((s.grabTimer ?? 0) > 0) {
        const k = Math.sin(Math.min(1, (0.9 - (s.grabTimer ?? 0)) / 0.9) * Math.PI) * 3.2;
        pos = at(s.s, s.lane, h + k);
      }
      if (phase === "menu") yaw = yawOf(f.forward) + Math.PI * 0.85 + Math.sin(clock * 0.3) * 0.08;
      if (phase === "result") yaw = yawOf(f.forward) + (g.result?.won ? Math.PI : 0);
      if (phase === "finale") yaw = yawOf(f.forward) - 0.1;
      const finaleRun = phase === "finale" && (g.finale?.t ?? 0) < 4;
      const groundSpeed = phase === "playing" ? s.speed : finaleRun ? (ch.home.s - ch.length) / 4 : 0;
      const lf = loco.update(groundSpeed, phase === "paused" ? 0 : dt);
      let clip = "run", rate = lf.rates.run ?? 1;
      if (phase === "menu") { clip = "idle"; rate = 1; }
      else if (phase === "result") { clip = g.result?.won ? "cheer" : "dead"; rate = 1; }
      else if (phase === "finale") { clip = finaleRun ? "run" : "cheer"; rate = finaleRun ? (lf.rates.run ?? 1) : 1; }
      else if (phase === "falling") { clip = "jump"; rate = 0.7; }
      else if (s.janken) { clip = s.janken.t < 0.7 ? "idle" : "attack"; rate = s.janken.t < 0.7 ? 1.4 : 1.2; }
      else if (s.strikeTimer > 0) { clip = "attack"; rate = 1.8; }
      else if ((s.grabTimer ?? 0) > 0) { clip = "hit"; rate = 1.2; }
      else if ((s.stumbleTimer ?? 0) > 0) { clip = "hit"; rate = 1.4; }
      else if (riding) { clip = "sit"; rate = 1; }
      else if (s.pole) { clip = "block"; rate = 0.35; }
      else if (s.jump > 0.12) { clip = "jump"; rate = 1.9; }
      else if (phase === "paused") { clip = animClip || "run"; rate = 0; }
      // the hit blink runs at 2.5 Hz, under the three-flashes-a-second limit (WCAG 2.3.1), and is skipped under reduced
      // motion (the hearts row still shows the hit)
      // the 1 s of start-of-run invincibility (sim createState) is not a hit: no blink then, so the kid reads from the first frame
      const hurtBlink = s.invincible > 0 && s.time > 1.05;
      if (phase === "playing" && hurtBlink && !g.reducedMotion && Math.floor(clock * 5) % 2 === 0 && !riding) hero.setVisible(false); else hero.setVisible(true);
      const heroEuler = composeHeadingEulerZYX(yaw, pitch, roll);
      hero.setPosition(pos[0], pos[1], pos[2]);
      hero.setRotation(heroEuler[0], heroEuler[1], heroEuler[2]);
      const stepDust = (side: "left" | "right"): void => {
        if (phase !== "playing" || s.jump > 0.15 || riding) return;
        footsteps++;
        const side2 = (side === "left" ? -1 : 1) * 0.28;
        const base = at(s.s, Math.max(-5.1, Math.min(5.1, s.lane + side2)), 0.1);
        fx.dust(base, f.up, 1, "#e5cf9f", 0.55, 0.7);
        if (onLog < 0.5) marks.step(s.s, Math.max(-5.1, Math.min(5.1, s.lane + side2)), groundSpeed);
      };
      play(clip, rate, phase === "paused" ? 0 : dt, groundSpeed, stepDust);
      const heroPose = computeSkyKidHeroPose({
        clip,
        clock,
        animT,
        gaitPhase: gait.phase,
        groundSpeed,
        lean: gait.lean,
        boostTimer: s.boostTimer,
        jumpVelocity: s.jumpVelocity,
        laneVelocity: s.laneVelocity,
        onPole: !!s.pole
      });
      if (heroMotion) {
        // Idol hero: captured clips (fal text-to-motion) with the planted-foot gait legs on the run (art/heroMotion.ts)
        const m = heroMotion.frame({ clip, dt: phase === "paused" ? 0 : dt, groundSpeed, gaitPhase: gait.phase, jump: s.jump, jumpVelocity: s.jumpVelocity, falling: phase === "falling", codePose: heroPose, laneVelocity: s.laneVelocity });
        hero.setAnimationPose?.(m.pose);
      } else applySkyKidHeroPose(node, heroPose);

      if (ch.log) {
        const lg = node("ride-log");
        const sLog = s.s < ch.log ? s.s : ch.log + (s.s - ch.log) * 0.35;
        const show = sLog - s.s > -30 && phase !== "falling";
        lg.setVisible(show);
        if (show) {
          const logSize = aspect < 1 ? leftLogSize(s.s - sLog) : 1;
          const lp = at(sLog, s.s < ch.log ? s.lane : 0, logSize);
          lg.setPosition(lp[0], lp[1], lp[2]);
          if (logSize !== shownLogSize) { shownLogSize = logSize; lg.setScale(logSize); }
          lg.setRotation(-(sLog * 1.0), yawOf(frameAt(sLog).forward), 0);
          view.log = lp;
          if (phase === "playing" && logSize === 1) marks.log(sLog, s.s < ch.log ? s.lane : 0);
          // Rolling-log ground dust trail & flipbook telegraph ahead of the spinning trunk
          if (phase === "playing" && !g.reducedMotion && s.s < ch.log + 6 && logSize === 1) {
            const lf = frameAt(sLog);
            if (logDustFlipbook) {
              logDustFlipbook.setVisible(true);
              logDustFlipbook.setPosition(lp[0] + lf.forward[0] * 1.6, lp[1] - 0.55, lp[2] + lf.forward[2] * 1.6);
            }
            logDustClock += dt;
            if (logDustClock >= 0.14) {
              logDustClock = 0;
              fx.dust([lp[0] + lf.forward[0] * 1.4, lp[1] - 0.85, lp[2] + lf.forward[2] * 1.4], lf.up, 2, "#e5cf9f", 0.75, 0.85);
            }
          } else if (logDustFlipbook) {
            logDustFlipbook.setVisible(false);
          }
        } else {
          view.log = null;
          logDustFlipbook?.setVisible(false);
        }
      }

      {
        const hs = node("hero-shadow");
        const gp = at(s.s, s.lane, 0.07 + (ch.log && s.s < ch.log ? 0 : 0));
        hs.setVisible(phase !== "falling" && phase !== "finale");
        hs.setPosition(gp[0], gp[1], gp[2]);
        hs.setRotation(0, yawOf(f.forward), 0);
        const hk = Math.max(0.35, 1.5 - s.jump * 0.12);
        hs.setScale([hk * 1.6, 1, hk * 1.6]);
        hs.setUniform?.("shadowAlpha", Math.max(0.12, 0.42 - s.jump * 0.05) * (ACTIVE_LOOK.scenery.receiveShadow ? HERO_CONTACT_STORM : 1));
      }

      /* ---- sky cloud ---- */
      cloud.setVisible(riding || (phase === "menu" && false));
      if (cinematic && riding && !gliderTrail) { try { gliderTrail = app.effects?.trail("sky-cloud", CUMULUS_GLIDER_TRAIL) ?? null; } catch { gliderTrail = null; } }
      else if (gliderTrail && !riding) { gliderTrail.stop(); gliderTrail = null; }
      if (riding) {
        const base = at(s.s, s.lane, Math.max(0, s.jump - 0.55));
        const cloudEuler = composeHeadingEulerZYX(yaw, 0, Math.sin(clock * 3) * 0.04);
        cloud.setPosition(base[0] + f.forward[0] * 1.1, base[1] + 0.12, base[2] + f.forward[2] * 1.1); /* the generated cloud's mass sits behind its origin */
        cloud.setRotation(cloudEuler[0], cloudEuler[1], cloudEuler[2]);
        const cloudScale = n.call > 0 ? 0.6 + (1 - n.call / 0.26) * 1.0 : 1.7;
        cloud.setScale(cloudScale);
        if (IDOL) idolCloudBillow(node, clock, cloudScale);
        wispT += dt;
        if (wispT > 0.07) { wispT = 0; fx.wisp([base[0] - f.forward[0] * 1.3, base[1] + 0.2, base[2] - f.forward[2] * 1.3], "#fff3c0", 0.8); }
      }
      if (wakeFlipbook) {
        wakeTimer = Math.max(0, wakeTimer - dt);
        const showWake = (riding || wakeTimer > 0) && phase === "playing" && !g.reducedMotion;
        wakeFlipbook.setVisible(showWake);
        if (showWake) wakeFlipbook.setPosition(pos[0] - f.forward[0] * 1.1, pos[1] + 0.35, pos[2] - f.forward[2] * 1.1);
      }
      if (sparkFlipbook) {
        sparkTimer = Math.max(0, sparkTimer - dt);
        const showSpark = sparkTimer > 0 && phase === "playing" && !g.reducedMotion;
        sparkFlipbook.setVisible(showSpark);
        if (showSpark) sparkFlipbook.setPosition(sparkAnchor[0], sparkAnchor[1], sparkAnchor[2]);
      }
      if (plasmaFlipbook) {
        plasmaTimer = Math.max(0, plasmaTimer - dt);
        const showPlasma = plasmaTimer > 0 && phase === "playing" && !g.reducedMotion;
        plasmaFlipbook.setVisible(showPlasma);
        if (showPlasma) plasmaFlipbook.setPosition(plasmaAnchor[0], plasmaAnchor[1], plasmaAnchor[2]);
      }

      /* ---- staff over a gorge ---- */
      const onPole = s.pole;
      staff.setVisible(!!onPole);
      if (onPole) {
        const mid = (onPole.start + onPole.end) / 2, len = onPole.end - onPole.start + 2;
        const pf = frameAt(mid, 0);
        const reach = Math.min(1, Math.max(0.05, (s.s - onPole.start + 8) / (onPole.end - onPole.start)));
        const l = Math.max(2, len * Math.min(1, reach + 0.25));
        const c = at(onPole.start - 1 + l / 2, 0, 0.12);
        staff.setPosition(c[0], c[1], c[2]);
        staff.setRotation(Math.PI / 2, yawOf(pf.forward), 0);
        staff.setScale([1, l, 1]);
      }

      /* ---- balls, meat ---- */
      for (const ball of ch.balls) {
        const nd = node(`ball-${ball.star}`);
        const got = s.balls.includes(ball.star);
        nd.setVisible(!got && Math.abs(ball.s - s.s) < 220);
        if (!got) { const p = at(ball.s, ball.lane, ball.height + Math.sin(clock * 2 + ball.star) * 0.12); nd.setPosition(p[0], p[1], p[2]); nd.setRotation(0, clock * 1.6 + ball.star, 0); }
      }
      if (ch.home) { const nd = node(`ball-${ch.home.star}`); const show = !!g.finale || g.phase === "result"; nd.setVisible(show && s.balls.includes(ch.home.star)); const p = at(ch.home.s - 1.5, 9.5, 2.6 + Math.sin(clock * 2) * 0.1); nd.setPosition(p[0], p[1], p[2]); nd.setRotation(0, clock * 1.4, 0); }
      ch.meat.forEach((m, i) => {
        const nd = node(`meat-${i}`);
        nd.setVisible(!s.eaten.has(m.s) && Math.abs(m.s - s.s) < 220);
        const p = at(m.s, m.lane, (m.height ?? 1.15) + Math.sin(clock * 2.4 + i) * 0.1);
        nd.setPosition(p[0], p[1], p[2]); nd.setRotation(0, clock * 1.8, 0.3);
      });

      /* ---- orb field: 3D spinning celestial sky-coins + soft additive glow halos, magnet-pulled when riding ---- */
      let k = 0, coinIdx = 0;
      const put = (p: V3, size: number, alpha: number, tone: V3): void => {
        if (k >= ORB_CAP) return;
        orbPos[k * 3] = p[0]; orbPos[k * 3 + 1] = p[1]; orbPos[k * 3 + 2] = p[2];
        orbTone[k * 3] = tone[0]; orbTone[k * 3 + 1] = tone[1]; orbTone[k * 3 + 2] = tone[2];
        orbSize[k] = size; orbAlpha[k] = alpha; k++;
      };
      const chestNow = at(s.s, s.lane, s.jump + 1.2);
      for (const orb of g.orbs) {
        if (orb.s < s.s - 3 || orb.s > s.s + 90) continue;
        if (s.collected.has(orb.id)) continue;
        const mag = g.magnet.get(orb.id);
        let p = at(orb.s, orb.lane, 1.15 + Math.sin(clock * 3 + orb.id) * 0.1);
        if (mag !== undefined) p = lerp3(p, chestNow, Math.min(1, 0.2 + mag * 0.6));
        put(p, 0.55, 0.68, [1.0, 0.93, 0.62]);
        if (coinIdx < COIN_POOL_CAP) {
          const cn = node(`sky-coin-${coinIdx}`);
          cn.setVisible(true);
          cn.setPosition(p[0], p[1], p[2]);
          cn.setRotation(0, clock * 3.1 + orb.id * 0.65, 0.12);
          coinIdx++;
        }
      }
      for (let i = coinIdx; i < COIN_POOL_CAP; i++) node(`sky-coin-${i}`).setVisible(false);
      for (const ball of ch.balls) if (!s.balls.includes(ball.star) && Math.abs(ball.s - s.s) < 90) put(at(ball.s, ball.lane, ball.height), 2.6, 0.55, [1.0, 0.55, 0.12]);
      for (let i = k; i < ORB_CAP; i++) { orbAlpha[i] = 0; orbPos[i * 3 + 1] = -1e4; }
      orbs.updateAttribute?.("position", { array: orbPos, offset: 0 });
      orbs.updateAttribute?.("tone", { array: orbTone, offset: 0 });
      orbs.updateAttribute?.("aSize", { array: orbSize, offset: 0 });
      orbs.updateAttribute?.("aAlpha", { array: orbAlpha, offset: 0 });

      /* ---- boulders and warning decals ---- */
      const enc = g.enc;
      ch.boulders.forEach((bd, i) => {
        const nd = node(`boulder-${i}`), wz = node(`warn-boulder-${i}`);
        const d = s.s - bd.s, vis = d > -62 && d < 22 && !(enc.boulders[i]?.passed && d > 6);
        nd.setVisible(vis);
        const lane = -16 + (d + 36) * 0.44;
        if (vis) {
          const fr = frameAt(bd.s, lane), bounce = Math.abs(Math.sin((lane + 16) * Math.PI / 4.4)) * 0.55 * (1 - smooth(10, 16, lane + 16));
          const gh = groundHeight(ch, bd.s, lane);
          // Fitted model: its origin is the lowest point and the roll pivots there, so place the node at (centre - rotated radius) to roll about the centre.
          const roll = -(lane + 16) / BOULDER_RADIUS; // rolls without skidding: angle = distance / radius
          nd.setPosition(
            fr.point[0] + fr.up[0] * (bounce + BOULDER_RADIUS + gh) + Math.sin(roll) * BOULDER_RADIUS,
            fr.point[1] + fr.up[1] * (bounce + BOULDER_RADIUS + gh) - Math.cos(roll) * BOULDER_RADIUS,
            fr.point[2] + fr.up[2] * (bounce + BOULDER_RADIUS + gh)
          );
          // drawn the size the encounter layer hits (encounters.ts BOULDER_RADIUS; both boulder models are 1 m radius balls)
          nd.setScale(BOULDER_RADIUS);
          if (phase === "playing") marks.boulder(i, bd.s, lane);
          nd.setRotation(0, yawOf(fr.forward), roll);
          if (d > -50 && Math.random() < 0.0) fx.dust(at(bd.s, lane, 0.2), fr.up, 1);
        }
        const zc = at(bd.s, 0, 0.1), zf = frameAt(bd.s);
        const wvis = !enc.boulders[i]?.passed && d > -46 && d < 0;
        wz.setVisible(wvis);
        if (wvis) { wz.setPosition(zc[0], zc[1] + 0.05, zc[2]); wz.setRotation(0, yawOf(zf.forward), 0); wz.setScale([11.2, 1, 2.6]); wz.setUniform?.("warnAlpha", smooth(-46, -30, d)); wz.setUniform?.("warnGold", 0); wz.setUniform?.("tClock", clock); }
      });

      /* ---- pteranodons ---- */
      dives.forEach((c, i) => {
        const body = node(`ptera-body-${i}`), wz = node(`warn-dive-${i}`);
        const dv = enc.dives[i];
        const d = s.s - c.s;
        const alive = dv && !dv.hit && d > -70 && d < 26;
        const gone = dv?.ko && d < 40 && d > -70 && dv.hit;
        const show = !!alive || !!gone;
        body.setVisible(show);
        if (show && dv) {
          // the flight path keeps the flyer's whole drawn extent ahead of the kid, out of the camera's sight line (art/flyerPath.ts)
          const fsc = IDOL ? IDOL_FLYER_SCALE : 2.6;
          const fp = flyerPose({ kidS: s.s, diveS: c.s, target: dv.target, lane: s.lane, ko: dv.hit && dv.ko ? dv.ko : null, clock, index: i, scale: fsc, portrait: aspect < 1 });
          const bp = at(fp.sp, fp.lat, fp.hgt);
          const bf = frameAt(fp.sp);
          body.setPosition(bp[0], bp[1] + Math.sin(clock * 11 + i) * 0.12, bp[2]); body.setRotation(fp.pitch, yawOf(bf.forward) + Math.PI, fp.bank + fp.flap * 0.22); body.setScale([fsc, fsc * (1 - Math.abs(fp.flap) * 0.1), fsc]);
          if (IDOL) idolPterosaurFlap(node, i, fp.flap);
        }
        const wvis = !!dv && !dv.passed && !dv.hit && dv.target !== null && d > -40 && d < 0;
        wz.setVisible(wvis);
        if (wvis && dv) {
          const kk = smooth(-40, -2, d), zp = at(c.s, dv.target ?? 0, 0.1), zf = frameAt(c.s);
          wz.setPosition(zp[0], zp[1] + 0.05, zp[2]); wz.setRotation(0, yawOf(zf.forward), 0); wz.setScale([3.5 + kk * 4, 1, 4.5 + kk * 4.5]);
          wz.setUniform?.("warnAlpha", 0.35 + kk * 0.65); wz.setUniform?.("warnGold", 0); wz.setUniform?.("tClock", clock);
        }
      });

      /* ---- tyrant lizard ---- */
      const trexState = enc.trex;
      if (trexState) {
        const body = node("rex-body");
        const tc = trexState.creature;
        const present = s.s > tc.s - 30 && s.s < (tc.until ?? 0) + 14 && !trexState.beaten;
        body.setVisible(present);
        if (!present) { rexPrev = null; rexSeen = 0; }
        if (present) {
          const next = trexState.attacks.find((a) => !a.done);
          const targetS = next ? next.s - 2 : s.s + 6;
          if (!rexInit) { rexS = Math.max(tc.s - 18, s.s + 14); rexInit = true; }
          rexS += Math.max(-26 * dt, Math.min(26 * dt, targetS - rexS));
          const stunned = s.s < trexState.stunnedUntil;
          const lat = -10.2, bp = at(rexS, lat, groundHeight(ch, rexS, lat)), fwd = frameAt(rexS).forward;
          // the procedural tyrant bobs on a timer; the rigged Idol tyrant's hips rise and fall with its own steps
          const stomp = rexDriver ? 0 : Math.abs(Math.sin(clock * 6)) * 0.22 * (stunned ? 0.2 : 1);
          const nextAttack = next && !stunned ? next : null;
          const dd = nextAttack ? s.s - nextAttack.s : -50;
          const lunge = nextAttack ? smooth(-9, -1.5, dd) * (1 - smooth(0.5, 5, dd)) : 0;
          const swipe = nextAttack && nextAttack.kind === "swipe" ? smooth(-8, -1, dd) * (1 - smooth(1, 5, dd)) : 0;
          const yaw0 = Math.atan2(fwd[0], fwd[2]) + Math.PI * 0.72 - swipe * 0.5;
          const sc = 1.15;
          const rot = (x: number, y: number, z: number, yawAngle: number): V3 => [x * Math.cos(yawAngle) + z * Math.sin(yawAngle), y, -x * Math.sin(yawAngle) + z * Math.cos(yawAngle)];
          const reachF = rot(0, 0, lunge * 3.2, yaw0 - Math.PI * 0.72 + Math.PI * 0.72);
          if (rexDriver) {
            // Idol tyrant: walks along the course facing where it goes and turns to the road when it waits or strikes, so
            // its planted feet never skate; the skeleton (stride, roar, bite, hurt) is posed from the distance it covers
            // F3 GPU QA: sliding the whole body 3.2 m into the bite read as a stride burst (amplified legs tore, both feet
            // left the ground); the rigged tyrant stays planted and lunges with its spine, neck, head and jaw instead.
            const wp: V3 = [bp[0], bp[1], bp[2]];
            const jump = rexPrev ? Math.hypot(wp[0] - rexPrev[0], wp[2] - rexPrev[2]) : 0;
            const step: V3 = rexPrev && jump < 4 ? [wp[0] - rexPrev[0], 0, wp[2] - rexPrev[2]] : [0, 0, 0]; // a cut or reset is not a stride
            const v = dt > 0 ? Math.hypot(step[0], step[2]) / dt : 0;
            const wantTurn = REX_ROAD_TURN * (1 - smooth(3, 10, v) * (1 - Math.max(lunge, swipe)));
            rexTurn += (wantTurn - rexTurn) * Math.min(1, dt * 3);
            const yaw = Math.atan2(fwd[0], fwd[2]) + rexTurn - swipe * 0.5;
            rexSeen += dt;
            const pose = rexDriver.step({ moved: step[0] * Math.sin(yaw) + step[2] * Math.cos(yaw), dt, metresPerUnit: REX_MODEL_SCALE * sc, stunned, lunge, swipe, sinceAppear: rexSeen });
            node("rex-model").setAnimationPose?.(pose);
            rexPrev = wp;
            body.setPosition(wp[0], wp[1], wp[2]);
            body.setRotation(0, yaw, 0);
          } else {
            body.setPosition(bp[0] + reachF[0], bp[1] + stomp - (stunned ? 0.6 : 0), bp[2] + reachF[2]);
            body.setRotation(stunned ? 0.18 : lunge * 0.28, yaw0 + Math.PI * REX_FACING, stunned ? 0.08 : swipe * 0.18);
          }
          body.setScale(sc);
        }
        // R23 back-rim boost during the Storm Tyrant chase & duel so hero and tyrant silhouettes stay razor-clear
        if (duelRimLight) {
          const duelActive = present && (!!s.janken || g.chase);
          const wantRim = duelActive ? (s.janken ? 1.65 : 1.15) : 0;
          if (Math.abs(wantRim - lastDuelRim) > 0.02) {
            lastDuelRim = wantRim;
            duelRimLight.setLight?.({
              color: s.janken ? "#ffd99a" : "#b6dcff",
              intensity: wantRim,
              direction: [-f.forward[0] * 0.72 - f.right[0] * 0.32, -0.52, -f.forward[2] * 0.72 - f.right[2] * 0.32]
            });
          }
        }
        rexAttacks.forEach((a, i) => {
          const wz = node(`warn-rex-${i}`), tstate = trexState.attacks.find((x) => x.s === a.s);
          const d = s.s - a.s;
          const live = !!tstate && !tstate.done && s.s >= trexState.stunnedUntil && d > -30 && d < 0;
          wz.setVisible(live);
          if (live) {
            const fr = frameAt(a.s), isBite = a.kind === "bite";
            const lateral = isBite ? -3.0 : 0, width = isBite ? 5.2 : 11.2, length = isBite ? 7 : 3;
            const zp = at(a.s, lateral, 0.1);
            wz.setPosition(zp[0], zp[1] + 0.05, zp[2]); wz.setRotation(0, yawOf(fr.forward), 0); wz.setScale([width, 1, length]);
            wz.setUniform?.("warnAlpha", smooth(-30, -18, d)); wz.setUniform?.("warnGold", g.state.jankenWindow && enc.threat?.s === a.s && isBite ? 1 : 0); wz.setUniform?.("tClock", clock);
          }
        });
      }

      /* ---- water, sky and valley follow (footstep dust is emitted on foot touchdowns in play()) ---- */
      for (const id of riverIds) node(id).setUniform?.("tClock", clock);
      if (ACTIVE_LOOK.road.puddles) node("puddles").setUniform?.("tClock", g.reducedMotion ? 0 : clock);
      if (cinematic) {
        // CD-16: the fall keeps running at 35% on reduced motion; the lip spray fires on a timer while the camera is near
        node("waterfall").setUniform?.("tClock", clock * (g.reducedMotion ? 0.35 : 1));
        sprayT += dt;
        if (sprayT >= FALLS_SPRAY_PERIOD && eye && Math.hypot(fallsLip[0] - eye[0], fallsLip[1] - eye[1], fallsLip[2] - eye[2]) < FALLS_SPRAY_RANGE) {
          sprayT = 0;
          try { app.effects?.burst("falls-spray", fallsLip, { camera: false }); vfxFired["falls-spray"] = (vfxFired["falls-spray"] ?? 0) + 1; } catch { /* effects runtime unavailable */ }
        }
      }

      /* ---- camera ---- */
      let wantEye: V3, wantLook: V3, fov = aspect < 1 ? 62 : 55 + s.speed * 0.2;
      let cut = false;
      const hp = pos;
      const fly = phase === "menu" && cinematic ? titleFlyover(titleT, pos, ACTIVE_LOOK.sky.sunDir, g.reducedMotion, aspect) : null;
      view.bars = fly ? fly.bars : phase === "finale" ? 1 : 0;
      view.titleT = titleT;
      if (fly) {
        wantEye = [fly.eye[0], fly.eye[1], fly.eye[2]]; wantLook = [fly.look[0], fly.look[1], fly.look[2]];
        fov = fly.fov; cut = !eye || titleT === 0;
      } else if (phase === "menu") {
        // centred on the kid, never closer than TITLE_ORBIT_MIN_DISTANCE; portrait widens the lens (art/camera.ts)
        const o = titleOrbit(clock, s.s, s.lane, s.jump + logLift, aspect);
        wantEye = at(o.eye[0], o.eye[1], o.eye[2]);
        wantLook = at(o.look[0], o.look[1], o.look[2]);
        fov = o.fov; cut = !eye;
      } else if (phase === "finale" && ch.home && hutCentre) {
        // frame the runner and the hut together: aim midway between them and stand back far enough for both to fit the width
        const t = g.finale?.t ?? 0;
        const heroChest: V3 = [pos[0], pos[1] + 1.2, pos[2]];
        const mid = lerp3(heroChest, hutCentre, 0.5);
        fov = 48;
        const halfW = Math.tan((fov * Math.PI) / 360) * Math.min(aspect, 16 / 9);
        const dist = Math.max(11, Math.min(30, 7.5 / Math.max(0.05, halfW)));
        const midS = (s.s + ch.home.s) / 2, midLane = (s.lane + 9.5) / 2;
        const a = 0.55 + t * 0.03;
        const raw = at(midS - dist * Math.cos(a), midLane - dist * Math.sin(a), 3.2 + t * 0.1);
        wantEye = finaleClear.update(dt, { focus: mid, eye: raw, blocked: finaleBlocked, minDistance: 4 });
        wantLook = mid;
      } else if (phase === "result") {
        const a = clock * 0.2;
        wantEye = at(s.s + 3.6 * Math.cos(a), 3.0 * Math.sin(a), s.jump + 1.8);
        wantLook = at(s.s, s.lane, s.jump + 1.0);
        fov = 44;
      } else if (phase === "falling") {
        const fl = g.falling;
        wantEye = eye ?? at(s.s - 7.4, s.lane * 0.65, 3.3);
        wantLook = [hp[0], hp[1] + 0.5, hp[2]];
        void fl;
      } else {
        // aspect-aware chase (art/camera.ts): portrait keeps the eye right behind the kid and lifts it over the ride log
        const cp = chasePose({ s: s.s, lane: s.lane, jump: s.jump, riding, logLift, aspect, speed: s.speed, chase: !!g.chase, danger: g.danger, log: ch.log ?? 0, length: ch.length }, frameAt);
        wantEye = [cp.eye[0], cp.eye[1], cp.eye[2]]; wantLook = [cp.look[0], cp.look[1], cp.look[2]];
        fov = cp.fov;
        // entering play from the title flyover or the result orbit is a cut: easing from there showed the canyon wall
        // instead of the kid for the first frames of the run (portrait GPU QA, score 0)
        if (camPhase === "menu" || camPhase === "result") cut = true;
      }
      camPhase = phase;
      // CD-18: the storm row feeds impacts to the controller's trauma layer and kicks the FOV on a launch; the original keeps its sine shake
      const shake = g.reducedMotion || cinematic ? 0 : g.impact * 0.28;
      if (cinematic) {
        const trauma = traumaFor(lastImpact, g.impact, g.reducedMotion);
        if (trauma > 0) cam.shake?.add(trauma);
        cam.fovKick?.set("launch", launchFovKick(sinceLaunch, g.reducedMotion), sinceLaunch < 0.4 ? 0.06 : 0.3);
      }
      lastImpact = g.impact;
      const feelOn = cinematic && phase === "playing" && !g.reducedMotion;
      const pose = chase.step({
        wantEye, wantLook, fovTarget: fov + (feelOn ? feel.fovDeltaDeg : 0), cut,
        lag: { eye: phase === "playing" ? 14 : 5, look: phase === "playing" ? 14 : 5 },
        shakeOffset: feelOn
          ? [feel.shakeOffset[0], feel.shakeOffset[1], feel.shakeOffset[2]]
          : [Math.sin(clock * 83) * shake, Math.sin(clock * 71 + 1) * shake, Math.sin(clock * 97 + 2) * shake]
      }, dt);
      eye = [chase.pose.eye[0], chase.pose.eye[1], chase.pose.eye[2]];
      look = [chase.pose.look[0], chase.pose.look[1], chase.pose.look[2]];
      const shook: V3 = [pose.eye[0], pose.eye[1], pose.eye[2]];
      cam.setPose({ position: [shook[0], shook[1], shook[2]], target: [look[0], look[1], look[2]], up: [0, 1, 0], fov: pose.fov }, { cut: pose.cut });
      camPos.eye = shook; camPos.target = look;
      view.eye = shook; view.target = look; view.fov = pose.fov; view.aspect = aspect; view.hero = pos; view.hut = hutCentre;
      if (cinematic) {
        const moment: CumulusMoment = fly ? "title" : phase === "finale" ? "finale" : "play";
        const plan = cumulusPostPlan({ tier: quality?.tier, coarsePointer: coarse, moment, riding, reducedMotion: g.reducedMotion });
        postStates = applyCumulusPostPlan(app.post, plan, postStates);
      }

      /* distance culling of the small merged scenery (frustum culling alone keeps every chunk ahead on the winding course) */
      let culled = 0;
      for (const c of cullables) {
        const far = Math.hypot(c.centre[0] - shook[0], c.centre[1] - shook[1], c.centre[2] - shook[2]) - c.radius > c.range;
        if (far) culled++;
        if (cullShown.get(c.id) !== !far) { cullShown.set(c.id, !far); node(c.id).setVisible(!far); }
      }
      view.culled = culled;

      sky.setPosition(shook[0], shook[1], shook[2]);
      if (cinematic) { const d = ACTIVE_LOOK.scenery.sunDir; node(SUN_FLARE_ID).setPosition(shook[0] + d[0] * 2000, shook[1] + d[1] * 2000, shook[2] + d[2] * 2000); }
      // CD-17: two drift speeds (sky dome vs the cloud sea below); reduced motion slows both to 30%
      const drift = cinematic && g.reducedMotion ? 0.3 : 1;
      const seaPhase = clock * ACTIVE_LOOK.cloudDrift.sea * drift;
      sky.setUniform?.("cloudPhase", clock * ACTIVE_LOOK.cloudDrift.sky * drift);
      valley.setPosition(shook[0], f.point[1] - 43, shook[2]);
      valley.setUniform?.("cloudPhase", seaPhase);
      if (cinematic) for (const cid of cloudIds) node(cid).setUniform?.("cloudPhase", seaPhase);
      const lightningNode = app.nodes.get("storm-gate-lightning");
      if (lightningNode) {
        lightningNode.setUniform?.("boltClock", clock * drift);
        lightningNode.setUniform?.("boltStrength", g.reducedMotion ? 0.35 : 1.0);
      }
      const flockNode = app.nodes.get("cumulus-sky-flock");
      if (flockNode) {
        const ahead = at(Math.min(ch.length, s.s + 38), 0, 0);
        flockNode.setPosition(ahead[0], ahead[1], ahead[2]);
        flockNode.setUniform?.("flockClock", clock * drift);
      }

      fx.update(dt, app);
      marks.update(phase === "paused" ? 0 : dt);
    }
  };
}
