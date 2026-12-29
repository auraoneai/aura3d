/**
 * Gridlock Courier: the visual layer. Lit PBR city (facade textures with metric UVs, glossy shopfronts, awnings, tiered
 * crowns), wet-asphalt road tile with SSR, parks, street furniture, skyline ring, clearcoat cars, HDRI-lit sun with
 * cascaded shadows + contact shadows, exp2 haze, GTAO, cinematic bloom, AgX + cinema-warm 3D LUT and vignette.
 * Simulation state is read, never written.
 */
import type { AuraPhotometricProfile } from "@aura3d/engine";
import { camera, defineAuraAssets, effects, environments, geometry, instances, lights, material, primitives, scene, sky, surfaces, texture } from "@aura3d/engine";
import { createGradingLut } from "@aura3d/engine/game";
import { CAR_KINDS, buildCarShell, buildProceduralTrafficFleet, type CarKind, type CarShell } from "./vehicles";
import { planProps, propNodes, type PropPlan } from "./props";
import { buildIdolTrafficFleet, idolPedestrianNodes } from "./idol";
import { MESHY_ASSETS } from "../../apps/showcase-drift-and-deliver-port/src/meshy-assets";
import type { TrafficWheelRig } from "./wheels";
import { GROUND_HALF, SIDEWALK_MID, WALLS, blockDecals, buildCity, buildFurniture, buildPosts, buildProps, facadeKey, farCity, roadPlane, type Furniture, type RoofInfo } from "./city";
import { daySkyOptions, farCitySpec, shiftFarSpec, shiftSkySpec } from "./sky";
import { HDRI_URL, ORIGINAL, environmentRotationFor, lightDir, type LookMode, type PhaseRow } from "./phases";
import { KEY_DISTANCE, lookFrame } from "./daylight";
import { waterSpec } from "./water";
import { WET_PAINT, paintWetRoughness, wetRoad } from "./wet";
import { HALO_COLOR, haloCount } from "./brakes";
import { FESTOON, festoonBulbs, festoonIntensity } from "./festoons";
import { HEADLIGHT, SODIUM_COLOR, SODIUM_POOL, SODIUM_RANGE } from "./lamps";
import { PALETTE_SLOTS, Palette, bakePaletteUVs, createMesh, hexRgb, quad, toArrays, type MeshData } from "./mesh";
import { paintRoadMarkings } from "./roadPaint";
import { paintFacade, paintLaneMarkings, paintPalette, paintPark, paintPlaza, paintRoadTile, paintShopfront, paintSky, type FacadeKind } from "./textures";
import type { Block, Building, Pickup, TrafficCar } from "./world";
import type { Solid } from "./sim";
import { labCameraOptions, readLabFlags } from "../shared/lab-flags";
import { WGSL_CLIP, WGSL_COLOR, WGSL_ENVIRONMENT_FOG, WGSL_MATH, WGSL_NOISE, wgslStage } from "../shared/wgsl-twins";

type TextureHandle = ReturnType<typeof texture.canvas>;
type Matrix = number[];

export const ASSETS = defineAuraAssets({
  skyHdr: { type: "texture", format: "hdr", url: new URL("./assets/sky.hdr", import.meta.url).href, metadata: { license: "CC0 1.0, Poly Haven kloppenheim_06_puresky (1k)" } },
  /** GU47 WP-28 GC-L1: the E-A catalogue copy (1.44 MB, 1024 x 512); only this game uses it as its environment. */
  veniceHdr: { type: "texture", format: "hdr", url: HDRI_URL, metadata: { license: "CC0 1.0, Poly Haven venice_sunset (1k, E-A HDRI catalogue)" } }
});

/**
 * GU47 WP-28 GC-M2: pastel stucco districts for the shift look (same variant counts as `WALLS`, so every facade key
 * keeps its texture slot): downtown towers in pale sea-glass greys, old-town apartments in cream, mint and apricot,
 * the harbour blocks in terracotta.
 */
export const SHIFT_WALLS: Record<FacadeKind, readonly string[]> = {
  // Sunlit coastal stone, sea-glass, mint & terracotta districts with crisp cool/warm facade separation (no tan wash)
  tower: ["#e8eef5", "#b4dce8", "#f2f0eb"],
  apartment: ["#f5efe4", "#9fd8c4", "#f2ba9c"],
  brick: ["#d9765f", "#e28f6d"]
};

export const FOG = { mode: "linear" as const, color: "#bdd5ea", density: 0.00016, near: 260, far: 680, maxOpacity: 0.16 } as const;

/* ------------------------------------------------------------------ matrices */

/** Column-major TRS: yaw about +y, then pitch about the local x axis, then non-uniform scale. */
export function mat(x: number, y: number, z: number, yaw: number, pitch: number, sx: number, sy: number, sz: number): Matrix {
  const cy = Math.cos(yaw);
  const sn = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  return [cy * sx, 0, -sn * sx, 0, sn * sp * sy, cp * sy, cy * sp * sy, 0, sn * cp * sz, -sp * sz, cy * cp * sz, 0, x, y, z, 1];
}

/** `mat` written into `out` (no allocation; for per-frame instance updates). */
export function matInto(out: Float32Array, x: number, y: number, z: number, yaw: number, pitch: number, sx: number, sy: number, sz: number): Float32Array {
  const cy = Math.cos(yaw);
  const sn = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  out[0] = cy * sx; out[1] = 0; out[2] = -sn * sx; out[3] = 0;
  out[4] = sn * sp * sy; out[5] = cp * sy; out[6] = cy * sp * sy; out[7] = 0;
  out[8] = sn * cp * sz; out[9] = -sp * sz; out[10] = cy * cp * sz; out[11] = 0;
  out[12] = x; out[13] = y; out[14] = z; out[15] = 1;
  return out;
}

/** `coinMat` written into `out`. */
export function coinMatInto(out: Float32Array, x: number, y: number, z: number, yaw: number, diameter: number, thickness: number): Float32Array {
  const cy = Math.cos(yaw);
  const sn = Math.sin(yaw);
  out[0] = cy * diameter; out[1] = 0; out[2] = -sn * diameter; out[3] = 0;
  out[4] = sn * thickness; out[5] = 0; out[6] = cy * thickness; out[7] = 0;
  out[8] = 0; out[9] = -diameter; out[10] = 0; out[11] = 0;
  out[12] = x; out[13] = y; out[14] = z; out[15] = 1;
  return out;
}

/** A cylinder lying on its side with its axis along the car's x axis (a wheel), at `(x, y, z)`. */
export function wheelMat(x: number, y: number, z: number, yaw: number, diameter: number, thickness: number): Matrix {
  const cy = Math.cos(yaw);
  const sn = Math.sin(yaw);
  return [0, diameter, 0, 0, -cy * thickness, 0, sn * thickness, 0, sn * diameter, 0, cy * diameter, 0, x, y, z, 1];
}

/** A coin standing on its edge, facing along `yaw`. */
export function coinMat(x: number, y: number, z: number, yaw: number, diameter: number, thickness: number): Matrix {
  const cy = Math.cos(yaw);
  const sn = Math.sin(yaw);
  return [cy * diameter, 0, -sn * diameter, 0, sn * thickness, 0, cy * thickness, 0, 0, -diameter, 0, 0, x, y, z, 1];
}

const local = (yaw: number, lx: number, lz: number): [number, number] => [lx * Math.cos(yaw) + lz * Math.sin(yaw), -lx * Math.sin(yaw) + lz * Math.cos(yaw)];

/* ------------------------------------------------------------------ textures */

function canvas(w: number, h: number): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, g: c.getContext("2d")! };
}

/** The compiler binds live texture handles in the `texture` slot; the public type only names asset refs. */
const asRef = (t: TextureHandle): never => t as never;

function repeating(t: TextureHandle): TextureHandle {
  t.wrapS = "repeat";
  t.wrapT = "repeat";
  return t;
}

export interface Textures {
  road: TextureHandle;
  /** GC-M1 wet-road roughness (shift look only). */
  roadRoughness: TextureHandle | null;
  park: TextureHandle;
  plaza: TextureHandle;
  sky: TextureHandle;
  /** `normal` (GU47 WP-28 GC-M2): the relief map derived from the albedo, shift look only. */
  facade: Record<string, { /** Average linear colour, for the near-wall calm. */ mean: [number, number, number]; albedo: TextureHandle; emissive: TextureHandle; normal?: TextureHandle; orm?: TextureHandle }>;
  shop: { albedo: TextureHandle; emissive: TextureHandle };
}

export function paintTextures(quality: "high" | "low", look: LookMode = "original"): Textures {
  const roadPx = quality === "high" ? 2048 : 1024;
  const road = canvas(roadPx, roadPx);
  paintRoadTile(road.g, roadPx);
  let roadRoughness: TextureHandle | null = null;
  if (look === "shift") {
    paintRoadMarkings(road.g, roadPx);
    wetRoad(road.g, roadPx);
    // GU47 phase 2: lane paint sits on top of the wet asphalt (the multiply pass greyed it out)
    paintLaneMarkings(road.g, roadPx, WET_PAINT);
    const rough = canvas(roadPx / 2, roadPx / 2);
    paintWetRoughness(rough.g, roadPx / 2);
    roadRoughness = repeating(texture.canvas({ canvas: rough.c, colorSpace: "linear" }));
  }
  const walls = look === "shift" ? SHIFT_WALLS : WALLS;
  const park = canvas(512, 512);
  paintPark(park.g, 512);
  const plaza = canvas(512, 512);
  paintPlaza(plaza.g, 512);
  const sky = canvas(8, 256);
  paintSky(sky.g, 8, 256);
  const facadePx = quality === "high" ? 1024 : 512;
  const facade: Textures["facade"] = {};
  (["tower", "apartment", "brick"] as const).forEach((kind, k) => {
    walls[kind].forEach((wall, v) => {
      const a = canvas(facadePx, facadePx);
      const e = canvas(facadePx, facadePx);
      // 6.4.2 parallax facade shader (`facadeMaterial`) samples albedo + emissive directly; skip unused normal/ORM pixel passes.
      paintFacade(kind, a.g, e.g, facadePx, k * 7 + v + 1, wall);
      facade[facadeKey(kind, v)] = { mean: facadeMean(kind, wall), albedo: repeating(texture.canvas({ canvas: a.c, colorSpace: "srgb" })), emissive: repeating(texture.canvas({ canvas: e.c, colorSpace: "srgb" })) };
    });
  });
  const sa = canvas(1024, 256);
  const se = canvas(1024, 256);
  paintShopfront(sa.g, se.g, 1024, 256);
  return {
    road: repeating(texture.canvas({ canvas: road.c, colorSpace: "srgb" })),
    roadRoughness,
    park: texture.canvas({ canvas: park.c, colorSpace: "srgb" }),
    plaza: texture.canvas({ canvas: plaza.c, colorSpace: "srgb" }),
    sky: texture.canvas({ canvas: sky.c, colorSpace: "srgb" }),
    facade,
    shop: { albedo: repeating(texture.canvas({ canvas: sa.c, colorSpace: "srgb" })), emissive: repeating(texture.canvas({ canvas: se.c, colorSpace: "srgb" })) }
  };
}

/* ------------------------------------------------------------------ build */

export interface TrafficRig {
  kind: CarKind;
  cars: number[];
  paint: ReturnType<typeof instances.mesh>;
  detail: ReturnType<typeof instances.mesh>;
}

export interface TrafficGroup {
  /** primary runtime id of the instanced vehicle class */
  id: string;
  /** all multi-material instanced layer ids updated together per frame */
  layerIds?: readonly string[];
  /** traffic indices drawn by this node, in instance order */
  cars: readonly number[];
  scale: number;
  /** body height above the road (Idol bodies ride on separate wheels) */
  lift?: number;
}

export interface LookRig {
  builder: ReturnType<typeof scene>;
  /** Roof of every dressed building (by building index): the camera keeps its eye out of gables and roof clutter. */
  roofs?: readonly RoofInfo[];
  traffic: TrafficRig[];
  /** traffic drawn as generated models, one instanced node per car kind; empty when the instanced shells are used */
  modelTraffic: TrafficGroup[];
  /** Idol pass: the traffic fleet's separate rolling wheels (null for the procedural fleet, whose wheels are in the mesh) */
  trafficWheels: TrafficWheelRig | null;
  /** collision solids of the generated hydrants and bus shelters (empty with `models: false`) */
  propSolids: readonly Solid[];
  coinMesh: ReturnType<typeof instances.mesh>;
  starMesh: ReturnType<typeof instances.mesh>;
  heartMesh: ReturnType<typeof instances.mesh>;
  /** GU47 WP-28 GC-AN1/GC-L5: brake-lamp halos, two per car (courier first), one draw; null in the original look. */
  tailHalos: ReturnType<typeof instances.mesh> | null;
  coins: Pickup[];
  stars: Pickup[];
  hearts: Pickup[];
  furniture: Furniture;
  playerShell: CarShell;
  palette: TextureHandle;
  /** GU47 WP-28: the painted textures (facade materials are rebuilt from them as the windows come on). */
  textures: Textures;
  /** Runtime ids and facade keys of the window-lit facade nodes (shift look; empty in the original look). */
  facadeNodes: readonly { id: string; key: string }[];
  /** True when the time-of-day shift look was built. */
  shift: boolean;
  /** Tier-1 deferred GLB batches streamed progressively after Frame 1 via `app.nodes.add`. */
  tier1Batches: readonly (readonly unknown[])[];
  /** Optional deferred HDRI IBL upgrade applied right after Frame 1 paints (avoids blocking boot on CPU PMREM). */
  deferredEnv?: { texture: typeof ASSETS.veniceHdr | typeof ASSETS.skyHdr; intensity: number; rotationDeg: number };
  stats: { cityTriangles: number; chunks: number; awnings: number; tallest: number; lamps: number; trees: number; pedestrians: number; propTriangles: number };
}

const PAINTS = ["#c9402a", "#2f3138", "#3c8fcf", "#e0a02a", "#d8d2c4", "#5f8a45", "#8a2f4d", "#e9e4da"];
const LEAF = ["#6f9a45", "#7aa84e", "#5f8a3e", "#86b05a", "#6a9f58"];

const geo = (m: MeshData, _name: string) => {
  const a = toArrays(m);
  return geometry.define({ positions: a.positions, normals: a.normals, uvs: a.uvs, colors: a.colors, indices: a.indices });
};

/**
 * Hemisphere "sky-fill" intensity. Up to 4.5.0 the engine dropped an authored hemisphere next to an environment node
 * (LIGHT-05), so the shipped HDRI frame never had this fill; the 1.7 only lit the lights-only `env=0` path (heal rung
 * `no-env`). With the hemisphere now adding to the HDRI, 1.7 lifts the steady-state frame by 10.7% (mean luma 108.2 to
 * 119.8, lane E2). Next to the HDRI the fill is kept small so the shipped frame holds; the lights-only path keeps 1.7.
 */
export const SKY_FILL = { withEnv: 0.3, lightsOnly: 1.7 } as const;

/** Sky-fill intensity for the light rig; `override` is the `skyfill=` diagnostics switch. */
export function skyFillIntensity(env: boolean, override?: number): number {
  if (override !== undefined && Number.isFinite(override) && override >= 0) return override;
  return env ? SKY_FILL.withEnv : SKY_FILL.lightsOnly;
}

/**
 * Neutral-room fill for the lights-only path (`env=0`, the heal ladder's `no-env` rung). Up to 4.3.7 the engine added
 * this room probe implicitly to a scene without an environment node; 4.5.0 stopped (`implicitFill: false`, LIGHT-01), and
 * the rung read 39% darker (mean luma 123.5 on 4.3.7, 75.5 on 4.5.0, remote software GL). Authoring it restores the 4.3.7
 * frame. It is generated in code, so the rung still loads no HDRI.
 */
export const LIGHTS_ONLY_NEUTRAL = 1;

/** Neutral fill intensity for the light rig; `override` is the `neutral=` diagnostics switch. 0 next to the HDRI. */
export function neutralFillIntensity(env: boolean, override?: number): number {
  if (env) return 0;
  if (override !== undefined && Number.isFinite(override) && override >= 0) return override;
  return LIGHTS_ONLY_NEUTRAL;
}

export interface LookOptions {
  models: boolean;
  quality: "high" | "low";
  ao: boolean;
  env: boolean;
  shadow: boolean;
  fog: boolean;
  post: boolean;
  aa?: boolean;
  sky: boolean;
  sun: number;
  skyFill?: number;
  neutral?: number;
  roadCells?: number;
  start: { x: number; z: number };
  /** GU47 WP-28: "shift" (the time-of-day look, default) or "original" (the 4.6.1 look, `?look=original`). */
  look?: LookMode;
  /** Look-table row the shift look is built at (the first frame; `daylight.ts` drives it from there). */
  row?: PhaseRow;
  /** 5.x A5 lab (`?lights=ies`): measured IES low-beam for the headlight spot; absent = the scalar spot. */
  headlightProfile?: AuraPhotometricProfile;
  /** Coarse-pointer mobile handset budget trim (`>=60 FPS` on iPhone while keeping desktop/QA captures at full High). */
  mobileTrim?: boolean;
  /** Idol pass: image-to-3D traffic, pedestrians, landmarks and street props (`idol.ts`); needs `models`. */
  idol?: boolean;
  /** OS / `?motion=reduced` reduced motion at build time: no camera motion blur. */
  reducedMotion?: boolean;
  /** Defer non-hero Tier-1 GLB set pieces, pedestrians, skyline towers, and traffic into progressive post-boot batches. */
  deferTier1?: boolean;
}

/**
 * 6.0 uplift: camera motion blur from the cinematic chain (renderer velocity, S7; the post tier runs it on High and Ultra
 * only). The chase camera holds the courier still on screen, so it stays sharp while facades and kerbs streak at speed.
 */
/** 6.0 uplift: exposure lift that offsets the stronger AO, contact shadows and vignette (mean luma held near 5.9). */
export const SHIFT_GRADE_EXPOSURE = 1.1;

export const SHIFT_MOTION_BLUR = { shutter: 0.2, maxBlur: 9 } as const;

/**
 * Cool coastal sky-blue IBL balance against `venice_sunset_1k.hdr` so diffuse environment fill reads as crisp daylight
 * sky rather than an amber sunset cast, with clean road reflections on wet slate asphalt.
 */
export const SHIFT_ENV_TINT = "#9ec8ff";
export const SHIFT_ROAD_ENV = 0.56;

/** 5.7.2 zero-asset cinema-warm strip LUT for the shift look (`@aura3d/engine/game`). */
export const createShiftGradingLut = () => createGradingLut("cinema-warm", 16);

/**
 * 5.7.2 shift-look key shadow: PCF with `softness: 2.0`, calibrated depth/normal bias (eliminates diagonal road
 * shadow-acne streaks), and a courier-ahead fixed light-space box (`fit`) so shadow texels stay rock-steady.
 */
export function shiftShadow(quality: "high" | "low", mobileTrim = false, center: { readonly x: number; readonly z: number } = { x: 0, z: 0 }) {
  const fit = { center: [center.x, 0, center.z + 18] as [number, number, number], extent: [42, 24] as [number, number], depth: 52 };
  if (quality !== "high") {
    return { cascades: 1 as const, maxDistance: 110, mapSize: 1024 as const, filter: "pcf" as const, softness: 1.6, bias: 0.0022, normalBias: 2.2, fit };
  }
  if (mobileTrim) {
    return { cascades: 1 as const, maxDistance: 140, mapSize: 1024 as const, filter: "pcf" as const, softness: 2.0, bias: 0.0022, normalBias: 2.2, fit };
  }
  return { cascades: 1 as const, maxDistance: 220, mapSize: 2048 as const, filter: "pcf" as const, softness: 2.0, bias: 0.0022, normalBias: 2.2, fit };
}

/** GC-P3: the title/results tilt-shift band (normalised screen height; the courier sits just under the middle). */
export const TILT = { bandCenter: 0.56, bandWidth: 0.2, maxBlur: 0 } as const;

/** GC-S5: crisp neutral-white atmospheric shafts (disabled during day, zero warm beige haze). */
export const GOD_RAYS = { density: 0.012, color: "#f6f9ff", intensity: 0, godRayDensity: 0.28 } as const;

/** GC-V3: festoon bulb material at a festoon strength 0..1 (quantised). */
export const festoonMaterial = (strength: number) => material.emissive({ color: FESTOON.color, emissive: FESTOON.color, emissiveIntensity: festoonIntensity(strength) });

/**
 * Near-wall calm of the facades (flash safety): within `near` metres `share` of the wall is its own average colour, none
 * from `far`. `desaturate` takes part of the colour out of that average. This lowers the contrast the
 * speed streaks (speedStreaks.ts) have to deal with; it is not safe without them. It reaches to 150 m because in a turn the
 * windows of the next block sweep past as well, and at a junction those of the blocks across it.
 */
export const FACADE_CALM = { near: 30, far: 150, share: 0.78, desaturate: 0 } as const;
/**
 * Distant buildings (flash safety): from `from` to `full` metres each facade comes `share` of the way to one average brightness,
 * `light`, with its own hue. In a turn a row of towers sweeps past, and pale and terracotta ones taking turns flashed 8 times a
 * second even without any windows. Near walls keep their own brightness.
 */
export const FACADE_EVEN = { from: 40, full: 80, light: 0.33, share: 0.75 } as const;
/** Factor on a facade of average colour `mean` at `metres` from the camera. The shaders below do the same. */
export function facadeEven(mean: readonly [number, number, number], metres: number): number {
  const t = Math.min(1, Math.max(0, (metres - FACADE_EVEN.from) / (FACADE_EVEN.full - FACADE_EVEN.from)));
  const k = (FACADE_EVEN.light / Math.max(1e-3, 0.2126 * mean[0] + 0.7152 * mean[1] + 0.0722 * mean[2])) ** FACADE_EVEN.share;
  return 1 + (k - 1) * t * t * (3 - 2 * t);
}
const calmConstants = (wgsl: boolean): string => Object.entries({ CALM: FACADE_CALM, EVEN: FACADE_EVEN }).flatMap(([group, values]) => Object.entries(values)
  .map(([k, v]) => `const ${wgsl ? `FACADE_${group}_${k.toUpperCase()}: f32` : `float FACADE_${group}_${k.toUpperCase()}`} = ${v.toFixed(3)};`)).join("\n");

/** How much of a painted facade does not follow the wall colour, and its average linear colour (measured; facade-flash.test.ts checks it). */
export const FACADE_WINDOWS: Record<FacadeKind, { readonly share: number; readonly color: readonly [number, number, number] }> = {
  tower: { share: 0.575, color: [0.261, 0.283, 0.299] },
  apartment: { share: 0.486, color: [0.312, 0.299, 0.267] },
  brick: { share: 0.557, color: [0.3, 0.284, 0.279] }
};
/** Average linear colour of a facade tile. */
export function facadeMean(kind: FacadeKind, wallHex: string): [number, number, number] {
  const wall = hexRgb(wallHex), { share, color } = FACADE_WINDOWS[kind];
  return [0, 1, 2].map((k) => wall[k]! * (1 - share) + color[k]! * share) as [number, number, number];
}

const GC_FACADE_VERTEX_GLSL = /* glsl */ `
out vec2 vUv;
out vec3 vWorld;
out vec3 vNormal;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const GC_FACADE_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_math>
#include <a3d_noise>
#include <colorspace_decode>
#include <a3d_ssr>
${calmConstants(false)}
in vec2 vUv;
in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = a3dSafeNormalize(cameraPosition - vWorld, vec3(0.0, 0.0, 1.0));
  vec2 tiledUv = fract(vUv);
  // Both maps are sRGB textures, so the sampler already returns linear light. Decoding again turned terracotta into a
  // saturated red that flashed as it passed, and dark enough to be drawn as window panes.
  vec3 alb = texture(facadeAlbedo, tiledUv).rgb;
  vec3 emTex = texture(facadeEmissive, tiledUv).rgb;

  // Detect painted window panes (either lit in emissive map or recessed cool-dark pane inside the 4x4 bay grid)
  vec2 cellGrid = vUv * 4.0;
  vec2 cellId = floor(cellGrid);
  vec2 f = fract(cellGrid);
  float emLum = max(emTex.r, max(emTex.g, emTex.b));
  float paneBox = smoothstep(0.14, 0.20, f.x) * (1.0 - smoothstep(0.80, 0.86, f.x))
    * smoothstep(0.16, 0.22, f.y) * (1.0 - smoothstep(0.82, 0.88, f.y));
  float albLum = dot(alb, vec3(0.2126, 0.7152, 0.0722));
  float isWindow = clamp(max(smoothstep(0.04, 0.16, emLum), paneBox * (1.0 - smoothstep(0.14, 0.34, albLum))), 0.0, 1.0);

  // Tangent-space 3D parallax apartment room projection inside every window pane
  vec3 T = a3dSafeNormalize(cross(vec3(0.0, 1.0, 0.0), N), vec3(1.0, 0.0, 0.0));
  vec3 B = vec3(0.0, 1.0, 0.0);
  vec3 rayT = vec3(dot(-V, T), dot(-V, B), dot(-V, N));
  float rdz = min(rayT.z, -0.20);
  float roomDepth = 0.74;
  float tBack = -roomDepth / rdz;
  float tX = rayT.x > 0.001 ? (1.0 - f.x) / rayT.x : (rayT.x < -0.001 ? -f.x / rayT.x : 1e4);
  float tY = rayT.y > 0.001 ? (1.0 - f.y) / rayT.y : (rayT.y < -0.001 ? -f.y / rayT.y : 1e4);
  float tMin = min(tBack, min(tX, tY));
  vec2 hitUv = clamp(f + rayT.xy * tMin, vec2(0.0), vec2(1.0));
  float depth01 = clamp((-rdz * tMin) / roomDepth, 0.0, 1.0);
  float isBack = step(tBack - 0.002, tMin);
  float isCeil = (1.0 - isBack) * step(tY - 0.002, tMin) * step(0.0, rayT.y);

  float seed = a3dHash21(cellId + floor(vWorld.xz * 0.08));
  float litRoom = max(smoothstep(0.05, 0.18, emLum), step(0.62, seed));
  vec3 warmApt = mix(vec3(1.0, 0.74, 0.40), vec3(1.0, 0.88, 0.64), fract(seed * 7.3));
  vec3 coolOffice = vec3(0.58, 0.82, 0.96);
  vec3 roomHue = mix(warmApt, coolOffice, step(0.80, fract(seed * 13.1)));
  float ceilGlow = isCeil * smoothstep(0.20, 0.40, hitUv.x) * (1.0 - smoothstep(0.60, 0.80, hitUv.x));
  float backShade = 0.48 + 0.52 * smoothstep(0.12, 0.88, hitUv.y);
  float roomShade = mix(0.38, backShade, isBack) + isCeil * (0.55 + 0.75 * ceilGlow);
  float blinds = step(0.62, fract(seed * 19.7)) * step(0.50 + 0.32 * fract(seed * 5.1), f.y);

  vec3 darkRoom = vec3(0.04, 0.06, 0.09) * (0.65 + 0.35 * (1.0 - depth01));
  vec3 interior = mix(darkRoom, roomHue * roomShade * mix(1.0, 0.55, depth01) * (0.35 + 0.95 * u_winGlow), litRoom);
  interior = mix(interior, interior * 0.35 + roomHue * litRoom * 0.10, blinds * 0.78);

  // Clean sunlit stucco lighting + Fresnel sky glass reflections
  vec3 sunDir = normalize(vec3(0.42, 0.66, 0.62));
  float ndl = max(dot(N, sunDir), 0.0);
  float hemi = 0.5 + 0.5 * N.y;
  float dayLit = mix(0.95, 0.38, clamp((u_winGlow - 0.15) / 1.25, 0.0, 1.0));
  vec3 wallLight = mix(vec3(0.22, 0.24, 0.28), vec3(0.44, 0.52, 0.64), hemi) * dayLit + vec3(0.76, 0.74, 0.70) * ndl * dayLit + vec3(0.06, 0.08, 0.11);
  vec3 stuccoLit = alb * wallLight;

  float fres = 0.10 + 0.68 * pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 4.0);
  vec3 skyRefl = mix(vec3(0.34, 0.48, 0.66), vec3(0.14, 0.22, 0.38), clamp((u_winGlow - 0.15) / 1.25, 0.0, 1.0));
  vec3 paneCol = mix(interior, skyRefl, fres * mix(0.68, 0.36, litRoom));
  vec3 col = mix(stuccoLit, paneCol, isWindow);
  // Flash safety (WCAG 2.3.1): near walls and panes cross the frame edge several times a second, so there they come
  // closer to the wall's own average colour. Further away they keep their contrast.
  vec3 calmCol = u_facadeMean * wallLight;
  calmCol = mix(calmCol, vec3(dot(calmCol, vec3(0.2126, 0.7152, 0.0722))), FACADE_CALM_DESATURATE);
  col = mix(col, calmCol, FACADE_CALM_SHARE * (1.0 - smoothstep(FACADE_CALM_NEAR, FACADE_CALM_FAR, length(cameraPosition - vWorld))));
  // Distant buildings come to one brightness, see FACADE_EVEN
  float evenLight = pow(FACADE_EVEN_LIGHT / max(dot(u_facadeMean, vec3(0.2126, 0.7152, 0.0722)), 0.001), FACADE_EVEN_SHARE);
  col *= mix(1.0, evenLight, smoothstep(FACADE_EVEN_FROM, FACADE_EVEN_FULL, length(cameraPosition - vWorld)));

  float rough = mix(0.80, 0.10, isWindow);
  a3dWriteSsrMaterial(N, vWorld, rough);
  outColor = vec4(a3dFinite(col), 1.0);
}`;

const GC_FACADE_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct GcFacadeVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) uv: vec2<f32>,
  @location(1) world: vec3<f32>,
  @location(2) normal: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>) -> GcFacadeVarying {
  var out: GcFacadeVarying;
  let w = aura.u_modelMatrix * vec4<f32>(a_position, 1.0);
  out.uv = a_uv;
  out.world = w.xyz;
  out.normal = normalize(a3dMat3Mul(aura.u_modelMatrix, a_normal));
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * w);
  return out;
}`);

const GC_FACADE_FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_COLOR, WGSL_ENVIRONMENT_FOG, "#include <a3d_ssr>", calmConstants(true)], /* wgsl */ `
@fragment fn fs_main(
  @builtin(position) fragCoord: vec4<f32>,
  @location(0) vUv: vec2<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vNormal: vec3<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let V = a3dSafeNormalize3(aura.u_cameraPosition - vWorld, vec3<f32>(0.0, 0.0, 1.0));
  let tiledUv = fract(vUv);
  let alb = textureSample(u_facadeAlbedoTexture, u_facadeAlbedoSampler, tiledUv).rgb;
  let emTex = textureSample(u_facadeEmissiveTexture, u_facadeEmissiveSampler, tiledUv).rgb;

  let cellGrid = vUv * 4.0;
  let cellId = floor(cellGrid);
  let f = fract(cellGrid);
  let emLum = max(emTex.r, max(emTex.g, emTex.b));
  let paneBox = smoothstep(0.14, 0.20, f.x) * (1.0 - smoothstep(0.80, 0.86, f.x))
    * smoothstep(0.16, 0.22, f.y) * (1.0 - smoothstep(0.82, 0.88, f.y));
  let albLum = dot(alb, vec3<f32>(0.2126, 0.7152, 0.0722));
  let isWindow = clamp(max(smoothstep(0.04, 0.16, emLum), paneBox * (1.0 - smoothstep(0.14, 0.34, albLum))), 0.0, 1.0);

  let T = a3dSafeNormalize3(cross(vec3<f32>(0.0, 1.0, 0.0), N), vec3<f32>(1.0, 0.0, 0.0));
  let B = vec3<f32>(0.0, 1.0, 0.0);
  let rayT = vec3<f32>(dot(-V, T), dot(-V, B), dot(-V, N));
  let rdz = min(rayT.z, -0.20);
  let roomDepth = 0.74;
  let tBack = -roomDepth / rdz;
  let tX = select(select(1e4, -f.x / rayT.x, rayT.x < -0.001), (1.0 - f.x) / rayT.x, rayT.x > 0.001);
  let tY = select(select(1e4, -f.y / rayT.y, rayT.y < -0.001), (1.0 - f.y) / rayT.y, rayT.y > 0.001);
  let tMin = min(tBack, min(tX, tY));
  let hitUv = clamp(f + rayT.xy * tMin, vec2<f32>(0.0), vec2<f32>(1.0));
  let depth01 = clamp((-rdz * tMin) / roomDepth, 0.0, 1.0);
  let isBack = step(tBack - 0.002, tMin);
  let isCeil = (1.0 - isBack) * step(tY - 0.002, tMin) * step(0.0, rayT.y);

  let seed = a3dHash21(cellId + floor(vWorld.xz * 0.08));
  let litRoom = max(smoothstep(0.05, 0.18, emLum), step(0.62, seed));
  let warmApt = mix(vec3<f32>(1.0, 0.74, 0.40), vec3<f32>(1.0, 0.88, 0.64), vec3<f32>(fract(seed * 7.3)));
  let coolOffice = vec3<f32>(0.58, 0.82, 0.96);
  let roomHue = mix(warmApt, coolOffice, vec3<f32>(step(0.80, fract(seed * 13.1))));
  let ceilGlow = isCeil * smoothstep(0.20, 0.40, hitUv.x) * (1.0 - smoothstep(0.60, 0.80, hitUv.x));
  let backShade = 0.48 + 0.52 * smoothstep(0.12, 0.88, hitUv.y);
  let roomShade = mix(0.38, backShade, isBack) + isCeil * (0.55 + 0.75 * ceilGlow);
  let blinds = step(0.62, fract(seed * 19.7)) * step(0.50 + 0.32 * fract(seed * 5.1), f.y);

  let darkRoom = vec3<f32>(0.04, 0.06, 0.09) * (0.65 + 0.35 * (1.0 - depth01));
  var interior = mix(darkRoom, roomHue * roomShade * mix(1.0, 0.55, depth01) * (0.35 + 0.95 * aura.u_winGlow), vec3<f32>(litRoom));
  interior = mix(interior, interior * 0.35 + roomHue * litRoom * 0.10, vec3<f32>(blinds * 0.78));

  let sunDir = normalize(vec3<f32>(0.42, 0.66, 0.62));
  let ndl = max(dot(N, sunDir), 0.0);
  let hemi = 0.5 + 0.5 * N.y;
  let dayLit = mix(0.95, 0.38, clamp((aura.u_winGlow - 0.15) / 1.25, 0.0, 1.0));
  let wallLight = mix(vec3<f32>(0.22, 0.24, 0.28), vec3<f32>(0.44, 0.52, 0.64), vec3<f32>(hemi)) * dayLit + vec3<f32>(0.76, 0.74, 0.70) * ndl * dayLit + vec3<f32>(0.06, 0.08, 0.11);
  let stuccoLit = alb * wallLight;

  let fres = 0.10 + 0.68 * a3dPow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 4.0);
  let skyRefl = mix(vec3<f32>(0.34, 0.48, 0.66), vec3<f32>(0.14, 0.22, 0.38), vec3<f32>(clamp((aura.u_winGlow - 0.15) / 1.25, 0.0, 1.0)));
  let paneCol = mix(interior, skyRefl, vec3<f32>(fres * mix(0.68, 0.36, litRoom)));
  var col = mix(stuccoLit, paneCol, vec3<f32>(isWindow));
  var calmCol = aura.u_facadeMean * wallLight;
  calmCol = mix(calmCol, vec3<f32>(dot(calmCol, vec3<f32>(0.2126, 0.7152, 0.0722))), vec3<f32>(FACADE_CALM_DESATURATE));
  col = mix(col, calmCol, vec3<f32>(FACADE_CALM_SHARE * (1.0 - smoothstep(FACADE_CALM_NEAR, FACADE_CALM_FAR, length(aura.u_cameraPosition - vWorld)))));
  let evenLight = a3dPow(FACADE_EVEN_LIGHT / max(dot(aura.u_facadeMean, vec3<f32>(0.2126, 0.7152, 0.0722)), 0.001), FACADE_EVEN_SHARE);
  col = col * mix(1.0, evenLight, smoothstep(FACADE_EVEN_FROM, FACADE_EVEN_FULL, length(aura.u_cameraPosition - vWorld)));

  let rough = mix(0.80, 0.10, isWindow);
  a3dWriteSsrMaterial(N, vWorld, rough);
  return vec4<f32>(a3dApplyEnvironmentFog(a3dFinite3(col), vWorld, fragCoord.xy), 1.0);
}`);

/** GC-M2 / 6.4.2: paired GLSL+WGSL 3D parallax lit apartment window facade over painted pastel stucco maps. */
export function facadeMaterial(tex: Textures, key: string, windows: number) {
  const f = tex.facade[key]!;
  return material.custom({
    glsl: { vertex: GC_FACADE_VERTEX_GLSL, fragment: GC_FACADE_FRAGMENT_GLSL },
    wgsl: { vertex: GC_FACADE_VERTEX_WGSL, fragment: GC_FACADE_FRAGMENT_WGSL },
    uniforms: {
      facadeAlbedo: { type: "texture2d", value: asRef(f.albedo) },
      facadeEmissive: { type: "texture2d", value: asRef(f.emissive) },
      u_winGlow: { type: "f32", value: windows },
      u_facadeMean: { type: "vec3", value: f.mean }
    },
    fog: true
  });
}

/**
 * Flash safety (WCAG 2.3.1): when the chase camera swings past a lamp or signal post, the dark pole crossed the bright street
 * in front of the lens. By its distance from the camera a post is whole from `full` metres on and shrinks to its own axis at
 * `gone`. The courier drives about 8 m ahead of the camera, so the posts before it are whole.
 */
export const POST_THIN = { gone: 5, full: 9 } as const;
/** Share of a post's width left at `metres` from the camera, measured level. The shaders below do the same. */
export const postWidth = (metres: number): number => { const t = Math.min(1, Math.max(0, (metres - POST_THIN.gone) / (POST_THIN.full - POST_THIN.gone))); return t * t * (3 - 2 * t); };
const POST_RANGE = `${POST_THIN.gone.toFixed(1)}, ${POST_THIN.full.toFixed(1)}`;

const GC_POST_VERTEX_GLSL = /* glsl */ `
in vec3 tone;
out vec3 vTone;
out vec3 vWorld;
out vec3 vNormal;
void main() {
  vec3 p = position;
  p.xz = mix(uv, p.xz, smoothstep(${POST_RANGE}, distance(uv, cameraPosition.xz)));
  vec4 w = modelMatrix * vec4(p, 1.0);
  vTone = tone;
  vWorld = w.xyz;
  vNormal = normal;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const GC_POST_FRAGMENT_GLSL = /* glsl */ `
#include <a3d_ssr>
in vec3 vTone;
in vec3 vWorld;
in vec3 vNormal;
out vec4 outColor;
void main() {
  vec3 N = normalize(vNormal);
  // the light of the facades (GC_FACADE_FRAGMENT_GLSL)
  float dayLit = mix(0.95, 0.38, clamp((u_winGlow - 0.15) / 1.25, 0.0, 1.0));
  float ndl = max(dot(N, normalize(vec3(0.42, 0.66, 0.62))), 0.0);
  vec3 light = mix(vec3(0.22, 0.24, 0.28), vec3(0.44, 0.52, 0.64), 0.5 + 0.5 * N.y) * dayLit + vec3(0.76, 0.74, 0.70) * ndl * dayLit + vec3(0.06, 0.08, 0.11);
  a3dWriteSsrMaterial(N, vWorld, 0.82);
  outColor = vec4(vTone * light, 1.0);
}`;

const GC_POST_VERTEX_WGSL = wgslStage([WGSL_CLIP], /* wgsl */ `
struct GcPostVarying {
  @builtin(position) position: vec4<f32>,
  @location(0) tone: vec3<f32>,
  @location(1) world: vec3<f32>,
  @location(2) normal: vec3<f32>,
};
@vertex fn vs_main(@location(0) a_position: vec3<f32>, @location(1) a_normal: vec3<f32>, @location(2) a_uv: vec2<f32>, @location(3) tone: vec3<f32>) -> GcPostVarying {
  var out: GcPostVarying;
  let level = mix(a_uv, a_position.xz, vec2<f32>(smoothstep(${POST_RANGE}, distance(a_uv, aura.u_cameraPosition.xz))));
  let w = aura.u_modelMatrix * vec4<f32>(level.x, a_position.y, level.y, 1.0);
  out.tone = tone;
  out.world = w.xyz;
  out.normal = a_normal;
  out.position = a3dRasterPosition(aura.u_projectionMatrix * aura.u_viewMatrix * w);
  return out;
}`);

const GC_POST_FRAGMENT_WGSL = wgslStage([WGSL_MATH, WGSL_NOISE, WGSL_COLOR, WGSL_ENVIRONMENT_FOG, "#include <a3d_ssr>"], /* wgsl */ `
@fragment fn fs_main(
  @builtin(position) fragCoord: vec4<f32>,
  @location(0) vTone: vec3<f32>,
  @location(1) vWorld: vec3<f32>,
  @location(2) vNormal: vec3<f32>
) -> @location(0) vec4<f32> {
  let N = normalize(vNormal);
  let dayLit = mix(0.95, 0.38, clamp((aura.u_winGlow - 0.15) / 1.25, 0.0, 1.0));
  let ndl = max(dot(N, normalize(vec3<f32>(0.42, 0.66, 0.62))), 0.0);
  let light = mix(vec3<f32>(0.22, 0.24, 0.28), vec3<f32>(0.44, 0.52, 0.64), vec3<f32>(0.5 + 0.5 * N.y)) * dayLit + vec3<f32>(0.76, 0.74, 0.70) * ndl * dayLit + vec3<f32>(0.06, 0.08, 0.11);
  a3dWriteSsrMaterial(N, vWorld, 0.82);
  return vec4<f32>(a3dApplyEnvironmentFog(vTone * light, vWorld, fragCoord.xy), 1.0);
}`);

/** Runtime id of the merged posts; the day cycle writes their light (`shiftRuntime.ts` `setWindows`). */
export const POSTS_ID = "street-posts";
/** Lit like the facades beside them, and thinned near the camera (`POST_THIN`). For the mesh of city.ts `buildPosts`. */
export function postMaterial(windows: number) {
  return material.custom({
    glsl: { vertex: GC_POST_VERTEX_GLSL, fragment: GC_POST_FRAGMENT_GLSL },
    wgsl: { vertex: GC_POST_VERTEX_WGSL, fragment: GC_POST_FRAGMENT_WGSL },
    uniforms: { u_winGlow: { type: "f32", value: windows } },
    fog: true
  });
}
export function postGeometry(m: MeshData) {
  const a = toArrays(m), tone = new Float32Array(a.positions.length);
  for (let i = 0; i < tone.length / 3; i++) for (let k = 0; k < 3; k++) tone[i * 3 + k] = a.colors[i * 4 + k]!;
  return geometry.define({ positions: a.positions, normals: a.normals, uvs: a.uvs, indices: a.indices, attributes: { tone: { itemSize: 3, data: tone } } });
}

export function buildLook(world: { blocks: readonly Block[]; buildings: readonly Building[]; traffic: readonly TrafficCar[]; pickups: readonly Pickup[] }, opts: LookOptions): LookRig {
  const high = opts.quality === "high";
  const shift = (opts.look ?? "shift") === "shift" && opts.row !== undefined;
  const row = opts.row;
  const frame = shift && row ? lookFrame(row) : null;
  const tex = paintTextures(opts.quality, shift ? "shift" : "original");
  const city = buildCity(world.blocks, world.buildings);
  const furniture = buildFurniture(world.blocks);
  // solid colours (awnings, roofs, trims, car glass and lamps) sample one palette strip, baked into the UVs
  const palette = new Palette();
  for (const chunk of city.chunks) bakePaletteUVs(chunk.meshes.trim as MeshData, palette);
  const shells = new Map<CarKind, CarShell>(CAR_KINDS.map((k) => [k, buildCarShell(k)] as const));
  const playerShell = buildCarShell("sedan");
  for (const shell of [...shells.values(), playerShell]) bakePaletteUVs(shell.detail, palette);
  const far = farCity();
  bakePaletteUVs(far, palette);
  const propPlan: PropPlan | null = opts.models ? planProps(furniture, world.blocks, world.buildings, opts.start, city.roofs) : null;
  const idol = Boolean(opts.models && opts.idol);
  const props = buildProps(furniture, { ...propPlan?.skip, pedestrians: idol, posts: true });
  const posts = buildPosts(furniture, propPlan?.skip);
  bakePaletteUVs(props, palette);
  const paletteCanvas = canvas(PALETTE_SLOTS * 16, 16);
  paintPalette(paletteCanvas.g, palette.hexes, PALETTE_SLOTS);
  const paletteTex = texture.canvas({ canvas: paletteCanvas.c, colorSpace: "srgb" });
  paletteTex.generateMipmaps = false;

  const mobileTrim = Boolean(opts.mobileTrim);
  const b = scene()
    .background({ texture: asRef(tex.sky) })
    .camera(
      camera.perspective({
        ...labCameraOptions(readLabFlags(), "reversed"),
        position: shift ? [opts.start.x, 2.12, opts.start.z - 4.95] : [opts.start.x, 2.22, opts.start.z - 4.95],
        target: shift ? [opts.start.x, 1.08, opts.start.z + 4.6] : [opts.start.x, 1.08, opts.start.z + 4.6],
        fov: shift ? 56 : 55,
        near: 0.4,
        far: 2400
      })
    );

  // ---- light rig, atmosphere and post ----
  let deferredEnv: LookRig["deferredEnv"];
  if (frame && row) {
    // GU47 WP-28 (GC-L1/L2/L6/S1/S3/P1): venice_sunset IBL, one shadowed key driven per frame, linear Mediterranean aerial fog
    if (opts.env) {
      if (opts.deferTier1) {
        b.add(environments.neutral({ name: "env-sky", intensity: row.environmentIntensity }));
        deferredEnv = { texture: ASSETS.veniceHdr, intensity: row.environmentIntensity, rotationDeg: (environmentRotationFor(row.sun.azimuthDeg) * 180) / Math.PI };
      } else {
        b.add(environments.hdri({ name: "env-sky", texture: ASSETS.veniceHdr, intensity: row.environmentIntensity, background: false, rotation: environmentRotationFor(row.sun.azimuthDeg), color: SHIFT_ENV_TINT }));
      }
    }
    const neutral = neutralFillIntensity(opts.env, opts.neutral);
    if (neutral > 0) b.add(environments.neutral({ name: "env-room", intensity: neutral }));
    const toKey = lightDir(row.key);
    const at = opts.start;
    b.add(lights.directional({ name: "sun", position: [at.x + toKey[0] * KEY_DISTANCE, toKey[1] * KEY_DISTANCE, at.z + toKey[2] * KEY_DISTANCE], target: [at.x, 0, at.z], intensity: row.key.intensity * (opts.sun / 4.4), color: row.key.color, shadow: opts.shadow ? shiftShadow(opts.quality, mobileTrim, at) : false }).runtime({ id: "sun" }));
    if (!opts.env) b.add(lights.hemisphere({ name: "sky-fill", skyColor: row.hemisphere.sky, groundColor: row.hemisphere.ground, intensity: skyFillIntensity(false, opts.skyFill) }).runtime({ id: "sky-fill" }));
    // GC-L4 sodium pool and GC-L5 headlight spot: placed by main.ts each frame, dark until sunset / headlights on
    for (let i = 0; i < SODIUM_POOL; i++) b.add(lights.point({ name: `sodium-${i}`, position: [at.x, -40, at.z], color: SODIUM_COLOR, intensity: 0, distance: SODIUM_RANGE }).runtime({ id: `sodium-${i}` }));
    b.add(lights.spot({ name: "headlight", position: [at.x, HEADLIGHT.y, at.z + HEADLIGHT.ahead], target: [at.x, 0, at.z + 20], color: HEADLIGHT.color, intensity: 0, distance: HEADLIGHT.distance, angle: (HEADLIGHT.angleDeg * Math.PI) / 180, penumbra: HEADLIGHT.penumbra, ...(opts.headlightProfile ? { photometricProfile: opts.headlightProfile } : {}) }).runtime({ id: "headlight" }));
    if (opts.fog) b.add(effects.fog({ name: "haze", mode: "linear", color: row.fog.color, near: row.fog.near, far: row.fog.far, maxOpacity: row.fog.maxOpacity }));
    // 6.0 uplift: AO that reads in doorways, under awnings, along kerbs and under every car (was 0.62 / 0.85); the small
    // radius keeps it in the contacts so the sunlit facades keep their colour
    // 6.0 pass 2: 1.0 -> 2.0 (above 1 the intensity is an exponent on visibility since 6.0), so kerbs, doorways and the
    // wheel arches go deep while the sunlit facades keep their colour
    if (high && !mobileTrim && opts.ao) b.add(effects.ambientOcclusion({ name: "ao", intensity: 2.0, radius: 0.6 }));
    // GC-L3: crisp contact shadows under cars, tires, posts and grounded street props (Desktop High tier)
    if (high && !mobileTrim && opts.shadow) b.add(effects.contactShadows({ length: 0.6, thickness: 0.14, steps: 16, intensity: 1, lights: "sun" }));
    if (opts.post) {
      // 6.0 pass 2: maxIntensity bounds only the luminance feeding bloom on 6.0 (0.85 sat under every row's threshold, so
      // the engine swapped in its default clamp); 10 lets brake halos, lamps and sun glints bloom at the row's strength.
      b.add(effects.cinematicBloom({ intensity: row.bloom.intensity, threshold: row.bloom.threshold, radius: 0.46, color: "#ffffff", maxIntensity: 10 }));
      b.add(effects.colorGrade({ name: "grade", contrast: row.grade.contrast, saturation: row.grade.saturation, vibrance: row.grade.vibrance, temperature: row.grade.temperature, exposure: SHIFT_GRADE_EXPOSURE }));
      b.add(effects.vignette({ name: "vignette", intensity: row.vignette, smoothness: 0.72 }));
      if (high && !mobileTrim) {
        // the golden row is "just after summer rain": the wet slate tile and the clearcoat fleet carry the reflections
        // 6.0 pass 2: 0.58 -> 0.85; SSR reads each pixel's roughness now, so dry asphalt stays matte
        b.add(effects.screenSpaceReflections({ name: "ssr", intensity: 0.85, maxDistance: 36, roughness: 0.2, thickness: 0.28 }));
        b.add(effects.filmGrain({ name: "grain", intensity: row.grain }));
        // No motion blur node: 6.4.2 never drew it here, and its velocity pass draws every moving object a second time.
      }
      if (opts.aa !== false) b.add(effects.antiAlias({ name: "aa", mode: "fxaa" }));
    }
    if (opts.sky) b.add(primitives.sphere({ name: "sky-dome", size: 3600, material: material.custom(shiftSkySpec({ ...frame.sky, skyDrift: 0 })), castShadow: false, receiveShadow: false }).runtime({ id: "sky-dome" }));
  } else {
    if (opts.env) {
      if (opts.deferTier1) {
        b.add(environments.neutral({ name: "env-sky", intensity: ORIGINAL.environmentIntensity }));
        deferredEnv = { texture: ASSETS.skyHdr, intensity: ORIGINAL.environmentIntensity, rotationDeg: 0 };
      } else {
        b.add(environments.hdri({ name: "env-sky", texture: ASSETS.skyHdr, intensity: ORIGINAL.environmentIntensity, background: false, color: "#eef5ff" }));
      }
    }
    const neutral = neutralFillIntensity(opts.env, opts.neutral);
    if (neutral > 0) b.add(environments.neutral({ name: "env-room", intensity: neutral }));
    b.add(lights.directional({ name: "sun", position: [-62, 78, -54], target: [0, 0, 0], intensity: opts.sun, color: ORIGINAL.key.color, shadow: high && opts.shadow ? { cascades: 2, maxDistance: 150, blend: 0.12, mapSize: mobileTrim ? 1024 : 2048 } : false }).runtime({ id: "sun" }));
    b.add(lights.hemisphere({ name: "sky-fill", skyColor: ORIGINAL.hemisphere.sky, groundColor: ORIGINAL.hemisphere.ground, intensity: skyFillIntensity(opts.env, opts.skyFill) }));
    if (opts.fog) b.add(effects.fog({ name: "haze", mode: "linear", color: FOG.color, near: FOG.near, far: FOG.far, maxOpacity: FOG.maxOpacity }));
    if (high && opts.ao) b.add(effects.ambientOcclusion({ name: "ao" }));
    if (opts.post) {
      b.add(effects.bloom({ name: "bloom", intensity: ORIGINAL.bloom.intensity, threshold: ORIGINAL.bloom.threshold, radius: 0.32 }));
      b.add(effects.colorGrade({ name: "grade", contrast: ORIGINAL.grade.contrast, saturation: ORIGINAL.grade.saturation, temperature: ORIGINAL.grade.temperature }));
      b.add(effects.vignette({ name: "vignette", intensity: ORIGINAL.vignette, smoothness: 0.7 }));
      if (opts.aa !== false) b.add(effects.antiAlias({ name: "aa", mode: "fxaa" }));
    }

    // 5.7.0: the day sky is the engine `sky.gradient` (it was a 3600 m custom dome).
    if (opts.sky) b.add(sky.gradient(daySkyOptions()));
  }

  // ---- ground, roads, parks, water ----
  // GC-M1: wet road in the shift look (darkened asphalt baked in the tile, puddles at roughness 0.04)
  const roadMat = tex.roadRoughness
    ? material.pbr({ color: "#ffffff", roughness: 1, metallic: 0, texture: asRef(tex.road), roughnessMap: asRef(tex.roadRoughness), envMapIntensity: SHIFT_ROAD_ENV, textureAnisotropy: 8 })
    : material.pbr({ color: "#ffffff", roughness: 0.88, texture: asRef(tex.road), textureAnisotropy: 8 });
  b.add(geometry.custom(geo(roadPlane(opts.roadCells), "road"), { name: "road-tiles", material: roadMat, castShadow: false, receiveShadow: true }));
  b.add(geometry.custom(geo(blockDecals(world.blocks, "park", 21.5), "parks"), { name: "parks", material: material.pbr({ color: "#ffffff", roughness: 0.95, texture: asRef(tex.park) }), castShadow: false, receiveShadow: true }));
  b.add(geometry.custom(geo(blockDecals(world.blocks, "plaza", 21.5), "plazas"), { name: "plazas", material: material.pbr({ color: "#ffffff", roughness: 0.9, texture: asRef(tex.plaza) }), castShadow: false, receiveShadow: true }));
  b.add(geometry.custom(geo(outerGround(), "outer"), { name: "outer-ground", material: material.pbr({ color: "#7d8c82", roughness: 1 }), castShadow: false, receiveShadow: true }));
  if (frame) {
    // GC-S4 animated harbour water and GC-S2 skyline aerial perspective, both driven per frame by daylight.ts
    b.add(geometry.custom(geo(waterPlane(), "water"), { name: "harbour", material: material.custom(waterSpec({ ...frame.water, waterTime: 0 })), castShadow: false, receiveShadow: false }).runtime({ id: "harbour" }));
    // 6.3.0: wet harbour waterfront quay apron & curb sheen with clearcoat puddles and micro-ripples.
    const wetHarbourQuay = surfaces.wetPavement({
      substrate: "flagstone",
      wetness: 0.74,
      puddleCoverage: 0.46,
      rainRipples: true
    });
    const wetHarbourCurb = surfaces.wetPavement({
      substrate: "asphalt",
      wetness: 0.68,
      puddleCoverage: 0.42,
      rainRipples: true
    });
    b.add(
      primitives.box({
        name: "harbour-wet-apron",
        size: [GROUND_HALF * 2, 0.08, 12],
        position: [0, 0.015, GROUND_HALF - 4.5],
        material: wetHarbourQuay,
        castShadow: false,
        receiveShadow: true
      })
    );
    b.add(
      primitives.box({
        name: "harbour-wet-curb",
        size: [GROUND_HALF * 2, 0.02, 5.2],
        position: [0, 0.014, GROUND_HALF - 13.1],
        material: wetHarbourCurb,
        castShadow: false,
        receiveShadow: true
      })
    );
    if (opts.sky) b.add(geometry.custom(geo(far, "far-city"), { name: "far-city", material: material.custom(shiftFarSpec(paletteTex, frame.far)), castShadow: false, receiveShadow: false }).runtime({ id: "far-city" }));
  } else {
    b.add(geometry.custom(geo(waterPlane(), "water"), { name: "harbour", material: material.pbr({ color: "#3f8fb0", roughness: 0.16, metallic: 0.05 }), castShadow: false, receiveShadow: false }));
    if (opts.sky) b.add(geometry.custom(geo(far, "far-city"), { name: "far-city", material: material.custom(farCitySpec(paletteTex)), castShadow: false, receiveShadow: false }));
  }

  // ---- the city itself ----
  const facadeMat = (key: string) => facadeMaterial(tex, key, row && shift ? row.windows : 0.6);
  const facadeNodes: { id: string; key: string }[] = [];
  const shopMat = material.pbr({
    color: "#ffffff",
    roughness: shift ? 0.22 : 0.7,
    metallic: shift ? 0.08 : 0,
    ...(shift ? { clearcoat: 1, clearcoatRoughness: 0.035, envMapIntensity: 1.5 } : {}),
    texture: asRef(tex.shop.albedo),
    emissiveMap: tex.shop.emissive,
    emissive: "#ffffff",
    emissiveIntensity: 0.7,
    textureAnisotropy: 8
  });
  const solidMat = material.pbr({ color: "#ffffff", roughness: 0.78, texture: asRef(paletteTex) });
  for (const chunk of city.chunks) {
    for (const [key, m] of Object.entries(chunk.meshes)) {
      if (!m.indices.length) continue;
      const mat = key === "shop" ? shopMat : key === "trim" ? solidMat : facadeMat(key);
      const name = `city-${chunk.key}-${key.replace(":", "-")}`;
      const n = geometry.custom(geo(m, key), { name, material: mat, castShadow: key !== "trim", receiveShadow: true });
      if (shift && key !== "shop" && key !== "trim") {
        facadeNodes.push({ id: name, key });
        b.add(n.runtime({ id: name }));
      } else b.add(n);
    }
  }

  const deferTier1 = Boolean(opts.deferTier1);
  const tier1Batches: unknown[][] = [];
  const pushTier1Chunked = (items: readonly unknown[], chunkSize = 3): void => {
    for (let i = 0; i < items.length; i += chunkSize) {
      tier1Batches.push(items.slice(i, i + chunkSize));
    }
  };

  // ---- Meshy-6 sculpted skyline centerpiece towers inside downtown/midtown block cores (zero street collision change) ----
  const towerATransforms: { position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }[] = [];
  const towerBTransforms: { position: [number, number, number]; rotation: [number, number, number]; scale: [number, number, number] }[] = [];
  for (const blk of world.blocks) {
    if (blk.park || blk.plaza) continue;
    const h = blk.district === "core" ? 34 : blk.district === "midtown" ? 26 : 19;
    const w = 13.5;
    const yaw = ((Math.abs(blk.i * 3 + blk.j * 7)) % 4) * (Math.PI / 2);
    const xf = { position: [blk.x, 0, blk.z] as [number, number, number], rotation: [0, yaw, 0] as [number, number, number], scale: [w, h, w] as [number, number, number] };
    if ((blk.i + blk.j) % 2 === 0) towerATransforms.push(xf);
    else towerBTransforms.push(xf);
  }
  const meshyTowerNodes: unknown[] = [];
  if (towerATransforms.length) {
    meshyTowerNodes.push(instances.model(MESHY_ASSETS.gcCityTowerA, { name: "meshy-city-towers-a", scaleMode: "world", role: "setDressing", castShadow: false, receiveShadow: true, transforms: towerATransforms }));
  }
  if (towerBTransforms.length) {
    meshyTowerNodes.push(instances.model(MESHY_ASSETS.gcCityTowerB, { name: "meshy-city-towers-b", scaleMode: "world", role: "setDressing", castShadow: false, receiveShadow: true, transforms: towerBTransforms }));
  }
  if (!deferTier1) {
    for (const n of meshyTowerNodes) b.add(n as never);
  }

  // ---- street furniture, trees and pedestrians: one merged static mesh in palette colours (Idol pass: people are instanced models) ----
  const deferredPeds: unknown[] = [];
  if (idol) {
    const peds = idolPedestrianNodes(furniture.pedestrians);
    if (deferTier1) deferredPeds.push(...peds);
    else for (const n of peds) b.add(n);
  }
  // with the models on, every tree may be one of them: then the posts were all that was left in this mesh
  if (props.indices.length) b.add(geometry.custom(geo(props, "props"), { name: "props", material: material.pbr({ color: "#ffffff", roughness: 0.82, texture: asRef(paletteTex) }), castShadow: false, receiveShadow: true }));

  if (posts.indices.length) b.add(geometry.custom(postGeometry(posts), { name: POSTS_ID, material: postMaterial(row && shift ? row.windows : 0.6), castShadow: false, receiveShadow: false }).runtime({ id: POSTS_ID }));

  // ---- procedural multi-material props: near-field lamps, signals, trees, hydrants, shelters, shopfronts & landmarks ----
  // GC-L2: in the shift look the near-field lamps, signals, shelters and landmarks cast into the raking sun
  const deferredProps: unknown[] = [];
  if (propPlan) {
    for (const n of propNodes(propPlan, shift, idol, mobileTrim, deferTier1 ? deferredProps : undefined)) b.add(n);
  }

  // ---- traffic: 6-class multi-material procedural city fleet (or `?models=0` low-poly fallback shells) ----
  const modelTraffic: TrafficGroup[] = [];
  let trafficWheels: TrafficWheelRig | null = null;
  const deferredTraffic: unknown[] = [];
  if (opts.models) {
    const fleet = idol ? buildIdolTrafficFleet(world.traffic, shift && !mobileTrim) : buildProceduralTrafficFleet(world.traffic, shift && !mobileTrim);
    if (deferTier1 && idol) deferredTraffic.push(...fleet.nodes);
    else for (const n of fleet.nodes) b.add(n);
    if ("wheels" in fleet) trafficWheels = fleet.wheels;
    modelTraffic.push(...fleet.groups);
  }
  if (deferTier1) {
    // Priority order after Frame 1: traffic fleet (with wheels) -> pedestrians -> distant props & skyline towers
    pushTier1Chunked(deferredTraffic, 4);
    pushTier1Chunked(deferredPeds, 3);
    pushTier1Chunked([...deferredProps, ...meshyTowerNodes], 3);
  }
  const traffic: TrafficRig[] = (opts.models ? [] : CAR_KINDS).map((kind) => {
    const cars = world.traffic.map((_, i) => i).filter((i) => i % CAR_KINDS.length === CAR_KINDS.indexOf(kind));
    const shell = shells.get(kind)!;
    const paint = instances.mesh(geo(shell.paint, `${kind}-paint`), material.carPaint({ color: "#ffffff", roughness: 0.26, metallic: 0.16, clearcoat: 1, clearcoatRoughness: 0.04, envMapIntensity: 1.5 }), cars.length);
    const detail = instances.mesh(geo(shell.detail, `${kind}-detail`), material.pbr({ color: "#ffffff", roughness: 0.4, metallic: 0.1, texture: asRef(paletteTex) }), cars.length);
    cars.forEach((carIndex, n) => paint.setColorAt(n, PAINTS[(carIndex * 5 + CAR_KINDS.indexOf(kind)) % PAINTS.length] as string));
    b.add(paint).add(detail);
    return { kind, cars, paint, detail };
  });

  // ---- pickups ----
  const coins = world.pickups.filter((p) => p.kind === "coin");
  const stars = world.pickups.filter((p) => p.kind === "star");
  const hearts = world.pickups.filter((p) => p.kind === "heart");
  const coinMesh = instances.mesh("cylinder", material.emissive({ color: "#ffd15c", emissive: "#ffb300", emissiveIntensity: 1.2 }), coins.length);
  const starMesh = instances.mesh("polyhedron", material.emissive({ color: "#fff0a8", emissive: "#ffd54a", emissiveIntensity: 1.3 }), stars.length);
  const heartMesh = instances.mesh("sphere", material.emissive({ color: "#ff8aa8", emissive: "#ff4d79", emissiveIntensity: 1.2 }), hearts.length);
  b.add(coinMesh).add(starMesh).add(heartMesh);
  // GC-AN1 / GC-L5 (shift look): brake-lamp halos in tail red, hidden until a car brakes (+1 draw)
  const tailHalos = shift ? instances.mesh("sphere", material.emissive({ color: HALO_COLOR, emissive: HALO_COLOR, emissiveIntensity: 3.6 }), haloCount(world.traffic.length)) : null;
  if (tailHalos) b.add(tailHalos);
  // GC-V3 (shift look): festoon bulbs across the harbour-front streets, lit from sunset (+1 draw)
  if (shift && row) {
    const bulbs = festoonBulbs(furniture.lamps, SIDEWALK_MID);
    if (bulbs.length) b.add(instances.sphere({ name: "festoons", size: [FESTOON.size, FESTOON.size, FESTOON.size], material: festoonMaterial(row.festoon), transforms: bulbs.map((p) => ({ position: [p.x, p.y, p.z] as [number, number, number] })), castShadow: false, receiveShadow: false }).runtime({ id: "festoons" }));
  }

  return {
    builder: b,
    roofs: city.roofs,
    traffic,
    modelTraffic,
    trafficWheels,
    propSolids: propPlan?.solids ?? [],
    coinMesh,
    starMesh,
    heartMesh,
    tailHalos,
    coins,
    stars,
    hearts,
    furniture,
    playerShell,
    palette: paletteTex,
    textures: tex,
    facadeNodes,
    shift,
    tier1Batches,
    ...(deferredEnv ? { deferredEnv } : {}),
    stats: { cityTriangles: city.stats.triangles, chunks: city.stats.chunks, awnings: city.stats.awnings, tallest: city.stats.tallest, lamps: furniture.lamps.length, trees: furniture.streetTrees.length + furniture.parkTrees.length, pedestrians: furniture.pedestrians.length, propTriangles: (props.indices.length + posts.indices.length) / 3 }
  };
}

/* ------------------------------------------------------------------ small geometry */


/**
 * The terrain around the road square. It is a frame with a hole where the road lies, never a full plane under it: a
 * plane 3 cm below the road competes with the road in the depth buffer on a coarse depth buffer (one depth step at 30 m
 * on a 16-bit buffer is about 3 cm), and a tie goes to the later-drawn layer. Hardening only: the road flip seen in
 * the first frames was reproduced with and without this change (see the render-fix README).
 */
export function outerGroundRects(): readonly (readonly [number, number, number, number])[] {
  const h = 1600;
  const r = GROUND_HALF;
  // [x0, z0, x1, z1]
  return [
    [-h, r, h, h], // north strip
    [-h, -h, h, -r], // south strip
    [-h, -r, -r, r], // west strip
    [r, -r, h, r] // east strip
  ];
}

export function outerGround(): MeshData {
  const m = createMesh();
  for (const [x0, z0, x1, z1] of outerGroundRects()) quad(m, [x0, -0.03, z1], [x1 - x0, 0, 0], [0, 0, -(z1 - z0)], [1, 1, 1], [0, 0], [1, 1]);
  return m;
}

export function waterPlane(): MeshData {
  const m = createMesh();
  quad(m, [-1600, 0.02, 1700], [3200, 0, 0], [0, 0, -1190], [1, 1, 1], [0, 0], [1, 1]);
  return m;
}

export { GROUND_HALF };
