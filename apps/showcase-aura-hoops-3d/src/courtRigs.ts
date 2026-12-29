/**
 * Aura Hoops 3D: the per-court look table (GU47 WP-17 "Blacktop World Tour", PRD §3.2 item 2).
 *
 * One row per court (the `?court=` variants): time of day, HDRI (E-A catalogue id), sun elevation / azimuth / colour /
 * intensity of the one shadowed key, environment fill, fog to the HDRI horizon, post preset, grade, bloom, explicit AO,
 * the practical lights (sodium spots, tungsten bulb clusters, sign and rib rect lights), weather, lens flare, sky,
 * water, the court surface and the spray-tag signature parameters. Pure data plus node builders: no DOM, no app, so the
 * unit tests and the art-direction audit read exactly what the scene mounts.
 *
 * Rows: H47-L1 (rig), H47-L2 (floods, bulbs), H47-L3 (rect lights), H47-L4 (lens flare), H47-E1 (fog, backdrops),
 * H47-E2 (rain, wet ground, lightning), H47-E3 (water), H47-E4 (preetham sky), H47-P1 (post and grade), H47-M1
 * (court surfaces), H47-V3 (spray tag).
 */
import {
  effects,
  instances,
  lights,
  looks,
  material,
  primitives,
  sky,
  weather,
  world,
  type AuraColor,
  type AuraHdriId,
  type AuraLookId,
  type AuraLookOverrides,
  type AuraNodeBuilder,
  type AuraPostPresetId,
  type AuraSceneNode,
  type AuraVec3,
  type AuraWaterOptions
} from "@aura3d/engine";

type SierraWaterOptions = AuraWaterOptions & {
  readonly optics?: "sierra" | "classic";
  readonly clarity?: number;
  readonly turbidity?: number;
  readonly windStrength?: number;
  readonly sunGlint?: number;
  readonly wake?: boolean;
};
import { buildManilaFestoonLampNodes, buildProceduralBleacherNodes } from "./art/proceduralModels";
import { dualBrownstoneFacadeSpec, dualParallaxApartmentWindowSpec } from "./hoopsShaders";
import { BEHIND_GLASS_LAMP } from "./diegetic";

export type CourtId = "rucker" | "venice" | "athens" | "manila" | "shanghai" | "orbit";
export const COURT_IDS: readonly CourtId[] = ["rucker", "venice", "athens", "manila", "shanghai", "orbit"];

/** Palette of the identity sheet (art/direction.ts): charcoal asphalt, sodium flood, chain-link steel. */
export const HOOPS_PALETTE = { charcoal: "#23262b", sodium: "#ffb347", chainLink: "#8a9199" } as const;

export interface CourtPracticalSpot {
  readonly kind: "spot";
  readonly name: string;
  readonly position: AuraVec3;
  readonly target: AuraVec3;
  readonly color: AuraColor;
  readonly intensity: number;
  readonly angle: number;
  readonly penumbra: number;
  readonly distance: number;
  /**
   * H47-L2: an explicit local shadow request (E-B multi-caster: the tier grants low 0, medium 1, high 2, ultra 4).
   * Every row is false today: the C-35 audit (`auditArtDirection`) allows one shadowed light for the basketball genre,
   * which is the court's PCSS key (handoff in the lane report; flip the two Rucker rows once the audit admits it).
   */
  readonly shadow: boolean;
}
export interface CourtPracticalPoint {
  readonly kind: "point";
  readonly name: string;
  readonly position: AuraVec3;
  readonly color: AuraColor;
  readonly intensity: number;
  readonly distance: number;
}
export interface CourtPracticalRect {
  readonly kind: "rect";
  readonly name: string;
  readonly position: AuraVec3;
  readonly target: AuraVec3;
  readonly color: AuraColor;
  readonly intensity: number;
  readonly width: number;
  readonly height: number;
}
export type CourtPractical = CourtPracticalSpot | CourtPracticalPoint | CourtPracticalRect;

/** H47-M1: one painted court per venue (lines and wear in the albedo once the WP-36 PBR sets land). */
export interface CourtSurface {
  /** Short name of the surface in the identity sheet. */
  readonly name: string;
  readonly floor: AuraColor;
  readonly paint: AuraColor;
  readonly line: AuraColor;
  readonly apron: AuraColor;
  readonly roughness: number;
  /** Puddle mask strength 0..1 (wet courts only; WP-36 mask texture). */
  readonly puddles: number;
  /** WP-36 texture-set key this court will take (asset need; today's flat colours stay until it is admitted). */
  readonly pbrSet: string;
}

export interface CourtWeather {
  /** "court": rain falls on the court (camera volume, streaks capped at 160); "outside": rain curtains beyond the canopy only. */
  readonly rain: "none" | "court" | "outside";
  /** Rain streak limit for `weather.precipitation` (PRD: <= 160). */
  readonly streaks: number;
  readonly wetGround: boolean;
  /** Seconds between lightning flashes (0 = none); reduced flash skips or caps them (PRD §6.3). */
  readonly lightningEverySeconds: number;
}

export interface CourtRig {
  readonly id: CourtId;
  readonly label: string;
  readonly timeOfDay: string;
  /** Base look the overrides apply to (keeps its key/fog/grade defaults where this row is silent). */
  readonly look: AuraLookId;
  readonly hdri: AuraHdriId;
  /** H47-L1 budget note: one 2k HDRI per court once E-A ships the 2k copy (handoff); the 1k file loads today. */
  readonly hdri2k: boolean;
  readonly environmentIntensity: number;
  readonly environmentRotationDeg: number;
  readonly sun: { readonly elevationDeg: number; readonly azimuthDeg: number };
  readonly key: { readonly color: AuraColor; readonly intensity: number };
  readonly exposureEv: number;
  /** H47-E1: fog to the HDRI horizon (near/far in metres; the skyline sits at 60-120 m inside it). */
  readonly fog: { readonly color: AuraColor; readonly near: number; readonly far: number };
  /**
   * GU47 blind-panel pass: no fog at all (the colour stays the clear colour). Athens: with the engine's look fog now a
   * range fog, the noon court drew as a white-out (players faded, hoop and backdrop gone; panel 0/3).
   */
  readonly fogOff?: boolean;
  readonly post: AuraPostPresetId;
  readonly grade: { readonly contrast: number; readonly saturation: number; readonly temperature: number; readonly tint: number };
  /** H47-P1: bloom 0.85 day / 0.6 night (intensity), with a lower threshold at night so lamps and signs glow. */
  readonly bloom: { readonly intensity: number; readonly threshold: number };
  readonly night: boolean;
  /** H47-P1: film grain only on the two film-stock courts (Rucker, Manila). */
  readonly grain: boolean;
  readonly practicals: readonly CourtPractical[];
  readonly weather: CourtWeather;
  /** H47-L4: where the lens flare sits (the Venice sun, the camera-facing Rucker floods). */
  readonly lensFlare: readonly { readonly name: string; readonly position: AuraVec3; readonly intensity: number }[];
  /** H47-E4 (C): Preetham sky for the two daylight courts (E-G sky flag, default-on). */
  readonly preethamSky: boolean;
  /**
   * GU47 phase 3: a painted gradient sky behind the court (the HDRI keeps lighting it). Rucker and Athens drew a flat,
   * washed pale strip above the horizon (blind panel round g07p3r1); a sky with a real zenith and horizon gives depth.
   * Unused since round 3 (trap): a sky node mounted on the boot court stayed in the atmosphere after the court swap,
   * and the next court's fog painted it over that court's HDRI backdrop (Manila drew a flat brown void, rounds g07p3r2/r3).
   */
  readonly gradientSky?: { readonly zenith: AuraColor; readonly horizon: AuraColor; readonly ground: AuraColor; readonly horizonGlow: number; readonly clouds?: number };
  /** H47-E3: real water (Venice surf, Shanghai river). */
  readonly water: "none" | "ocean" | "river";
  /** H47-E1: skyline distance in metres (60-120) and the court backdrop set (WP-36 backdrop kit; today's models stay). */
  readonly skylineDistance: number;
  readonly backdrop: string;
  readonly surface: CourtSurface;
  /**
   * GU47 phase 3 (blind panel: "floating seats", "stray pillar", "flat white void"): a ground plane to the horizon under
   * the court, its seating and its light poles, so nothing stands over the clear colour. Courts without it keep the
   * judged phase-2 look.
   */
  readonly surround?: { readonly color: AuraColor; readonly roughness: number };
  /**
   * GU47 phase 3: grounded stepped bleachers built from instanced boxes replace the borrowed stadium-seat GLB (which
   * floats over the court edge on every court). The WP-36 `hoopsBleacher` model replaces them once it is admitted.
   */
  readonly bleachers?: { readonly color: AuraColor; readonly seat: AuraColor };
  /** H47-V3: spray-tag paint colour on this court (the tag textures are WP-36 assets). */
  readonly sprayTag: { readonly color: AuraColor; readonly opacity: number; readonly size: number };
}

const SODIUM = HOOPS_PALETTE.sodium;
const TUNGSTEN = "#ffb46b";
/** The emitter's built-in fade-in (0..1/8) / fade-out (3/4..1) envelope as an explicit curve, so honoring alphaOverLife keeps the 5.0.2 look. */
const FADE_ENVELOPE_CURVE: readonly number[] = [0, 1, 1, 1, 1, 1, 1, 0.5, 0];
const COURT_CENTRE: AuraVec3 = [0, 0, 4];

/** Stadium overhead broadcast flood spots stand at (±9.5, -5.5) and (±9.5, 11.5); aimed across the maple court. */
const ruckerSpot = (x: number, z: number, shadow: boolean): CourtPracticalSpot => ({
  kind: "spot",
  name: `rucker-sodium-${x < 0 ? "w" : "e"}${z < 0 ? "n" : "s"}`,
  position: [x * 0.86, 9.2, z * 0.86],
  target: [x * 0.14, 0, z < 0 ? 1.2 : 6.4],
  color: "#fff2d8",
  intensity: 16,
  angle: 0.58,
  penumbra: 0.72,
  distance: 34,
  shadow
});

/** Warm broadcast accent spots illuminating the backboard glass, hoop rim, stanchion, and courtside fans. */
const ruckerAccentSpot = (side: -1 | 1): CourtPracticalSpot => ({
  kind: "spot",
  name: `rucker-arena-accent-${side < 0 ? "w" : "e"}`,
  position: [side * 5.8, 7.6, 5.2],
  target: [side * 1.4, 2.2, -1.6],
  color: "#ffd59e",
  intensity: 12,
  angle: 0.62,
  penumbra: 0.74,
  distance: 28,
  shadow: false
});

/**
 * Manila's 12 tungsten bulbs hang on two strings along the long sides under the roof (MANILA_BULBS). Six point lights,
 * one per bulb pair, light the floor: the art direction caps practicals at 6 per court, and twelve 12 m point lights
 * over one court read the same as six brighter ones (decision in the lane report).
 */
export const MANILA_BULBS: readonly AuraVec3[] = [-9, -4.5, 0, 4.5, 9, 13.5].flatMap((z): AuraVec3[] => [[-6.4, 5.6, z], [6.4, 5.6, z]]);
const manilaBulbLight = (i: number): CourtPracticalPoint => {
  const a = MANILA_BULBS[i * 2]!;
  return { kind: "point", name: `manila-bulbs-${i}`, position: [a[0] * 0.85, a[1] - 0.2, a[2] + 2.25], color: TUNGSTEN, intensity: 3.2, distance: 13 };
};

export const COURT_RIGS: Readonly<Record<CourtId, CourtRig>> = {
  rucker: {
    id: "rucker",
    label: "RUCKER PARK · HARLEM",
    timeOfDay: "blue hour under stadium broadcast floods",
    look: "golden-hour",
    hdri: "belfast_sunset_puresky",
    hdri2k: true,
    environmentIntensity: 0.42,
    environmentRotationDeg: 250,
    sun: { elevationDeg: 48, azimuthDeg: 215 },
    key: { color: "#fff1d8", intensity: 3.1 },
    exposureEv: 0.2,
    fog: { color: "#152138", near: 200, far: 540 },
    post: "cinematic-film",
    grade: { contrast: 1.18, saturation: 1.16, temperature: 0.03, tint: 0.0 },
    bloom: { intensity: 0.5, threshold: 0.98 },
    night: true,
    grain: true,
    // H47-L2: four warm-white overhead stadium floodlights + two backboard/crowd broadcast accents (<= 6 practicals).
    practicals: [
      ruckerSpot(-11, -7, false),
      ruckerSpot(11, -7, false),
      ruckerSpot(-11, 13, false),
      ruckerSpot(11, 13, false),
      ruckerAccentSpot(-1),
      ruckerAccentSpot(1)
    ],
    weather: { rain: "none", streaks: 0, wetGround: false, lightningEverySeconds: 0 },
    lensFlare: [],
    preethamSky: false,
    gradientSky: { zenith: "#0a142b", horizon: "#223659", ground: "#101622", horizonGlow: 0.28 },
    water: "none",
    skylineDistance: 92,
    backdrop: "brick walk-ups behind a 4 m chain-link fence",
    surface: { name: "lacquered maple hardwood", floor: "#c4843d", paint: "#bc4112", line: "#faf6ec", apron: "#111a2b", roughness: 0.18, puddles: 0, pbrSet: "hoopsCourtAsphaltCracked" },
    surround: { color: "#141b28", roughness: 0.72 },
    bleachers: { color: "#8a9199", seat: "#c2662d" },
    sprayTag: { color: SODIUM, opacity: 0.86, size: 2.4 }
  },
  venice: {
    id: "venice",
    label: "VENICE BEACH · LA",
    timeOfDay: "sun behind the backboard",
    look: "golden-hour",
    hdri: "venice_sunset",
    hdri2k: true,
    environmentIntensity: 0.72, // GU47 phase 4: key up, HDRI fill down so the key's cast shadows read (rubric shadows 4.5: "no directional key"); Venice also read washed out
    environmentRotationDeg: 185,
    // Behind the hoop: the court attacks -Z, so azimuth 185 puts the low sun over the backboard, facing the camera.
    sun: { elevationDeg: 5, azimuthDeg: 185 },
    key: { color: "#ffad66", intensity: 3.6 },
    // GU47 phase 2: +0.55 EV for p95 >= 215 (4.6 frame p95 180).
    exposureEv: 0.42,
    fog: { color: "#e6b489", near: 205, far: 560 },
    post: "daylight-outdoor",
    grade: { contrast: 1.18, saturation: 1.14, temperature: 0.18, tint: 0.01 },
    bloom: { intensity: 0.85, threshold: 1.1 },
    night: false,
    grain: false,
    practicals: [],
    weather: { rain: "none", streaks: 0, wetGround: false, lightningEverySeconds: 0 },
    lensFlare: [{ name: "venice-sun-flare", position: [-17.4, 17.4, -199.2], intensity: 0.9 }],
    preethamSky: true,
    water: "ocean",
    skylineDistance: 110,
    backdrop: "boardwalk, lifeguard tower and the ocean",
    surface: { name: "bleached teal acrylic", floor: "#4f8a93", paint: "#e6dcc2", line: "#fbf3df", apron: "#cdb07a", roughness: 0.72, puddles: 0, pbrSet: "hoopsCourtAcrylicTeal" },
    surround: { color: "#bfa36f", roughness: 0.94 },
    // GU47 phase 3 round 3: own grounded bleachers in the court colours replace the borrowed (floating) seat GLB.
    bleachers: { color: "#d9cdb4", seat: "#ff5d8f" },
    sprayTag: { color: "#ff5d8f", opacity: 0.82, size: 2.2 }
  },
  athens: {
    id: "athens",
    label: "ATHENS ROOFTOP",
    timeOfDay: "hard white noon",
    look: "outdoor-day",
    hdri: "outdoor-midday",
    hdri2k: true,
    environmentIntensity: 0.8, // GU47 phase 4: key up, HDRI fill down so the key's cast shadows read (rubric shadows 4.5: "no directional key")
    environmentRotationDeg: 150,
    sun: { elevationDeg: 64, azimuthDeg: 150 },
    key: { color: "#fff6ea", intensity: 5.2 },
    // GU47 phase 2: +0.5 EV for p95 >= 215 once the fog wash is gone (4.6 frame p95 178).
    exposureEv: 0.38,
    fog: { color: "#cee1f2", near: 210, far: 580 },
    fogOff: true,
    post: "daylight-outdoor",
    grade: { contrast: 1.22, saturation: 1.0, temperature: 0.03, tint: 0 },
    // GU47 phase 3: the fog-off capture still drew a white-out; at noon the 0.85 bloom spreads the sky over the court
    // (the 4.6.2 daylight-outdoor bloom is 0.08). Bloom stays just above it, and the Preetham sky is off below.
    bloom: { intensity: 0.22, threshold: 1.35 },
    night: false,
    grain: false,
    practicals: [],
    weather: { rain: "none", streaks: 0, wetGround: false, lightningEverySeconds: 0 },
    lensFlare: [],
    // GU47 phase 3: the noon Preetham sky is off (suspect in the white-out); the outdoor-midday HDRI is the sky.
    preethamSky: false,
    water: "none",
    skylineDistance: 100,
    backdrop: "whitewashed hillside and rooftop parapets",
    surface: { name: "blue-white acrylic", floor: "#3c5f8f", paint: "#e9eef3", line: "#f7f5ee", apron: "#d9d4c8", roughness: 0.68, puddles: 0, pbrSet: "hoopsCourtAcrylicBlue" },
    surround: { color: "#8c8579", roughness: 0.9 },
    bleachers: { color: "#e6e1d6", seat: "#1f6fd1" },
    sprayTag: { color: "#1f6fd1", opacity: 0.8, size: 2.2 }
  },
  manila: {
    id: "manila",
    label: "MANILA COVERED",
    timeOfDay: "tungsten under a corrugated roof, rain outside",
    look: "interior-warm",
    hdri: "indoor-workshop",
    hdri2k: true,
    environmentIntensity: 0.6, // GU47 phase 4: key up, HDRI fill down so the key's cast shadows read (rubric shadows 4.5: "no directional key")
    environmentRotationDeg: 20,
    // Cool daylight through the roof gap (the god-ray source of H47-V2); the bulbs carry the warm side.
    sun: { elevationDeg: 62, azimuthDeg: 20 },
    key: { color: "#c9d5e6", intensity: 2.1 },
    // GU47 phase 2: +0.45 EV for p95 >= 215 (after-capture p95 182-192).
    exposureEv: 0.7,
    fog: { color: "#233044", near: 190, far: 520 },
    post: "cinematic-film",
    grade: { contrast: 1.2, saturation: 1.06, temperature: 0.22, tint: 0.01 },
    bloom: { intensity: 0.8, threshold: 0.75 },
    night: true,
    grain: true,
    practicals: [0, 1, 2, 3, 4, 5].map(manilaBulbLight),
    weather: { rain: "outside", streaks: 0, wetGround: false, lightningEverySeconds: 0 },
    lensFlare: [],
    preethamSky: false,
    water: "none",
    skylineDistance: 70,
    backdrop: "corrugated walls and open sides onto the rain",
    surface: { name: "painted concrete", floor: "#6a5a43", paint: "#8f3c2a", line: "#f3e8cf", apron: "#3e352b", roughness: 0.8, puddles: 0, pbrSet: "hoopsCourtConcretePainted" },
    surround: { color: "#28231e", roughness: 0.88 },
    // GU47 phase 3 round 3: own grounded bleachers in the court colours replace the borrowed (floating) seat GLB.
    bleachers: { color: "#6b5a45", seat: "#ffe14d" },
    sprayTag: { color: "#ffe14d", opacity: 0.84, size: 2.2 }
  },
  shanghai: {
    id: "shanghai",
    label: "SHANGHAI RIVERSIDE",
    timeOfDay: "wet neon night in rain",
    look: "night-city",
    hdri: "rooftop_night",
    hdri2k: true,
    // GU47 phase 2: more HDRI fill and less contrast lift the shadows for H47-L3 darkFrac <= 0.1 (4.6: 0.15-0.22)
    // while +0.2 EV keeps the mean inside 45-65 (4.6: 54-56).
    // GU47 phase 2 round 2: the fixed build drew the wet court near black under a 0.8 key (players lost against the
    // asphalt) and bloomed the night sky into a glare: key 0.8 -> 1.5, fill 0.85 -> 1.0, bloom threshold 0.7 -> 1.0.
    environmentIntensity: 1.0,
    environmentRotationDeg: 300,
    sun: { elevationDeg: 48, azimuthDeg: 220 },
    key: { color: "#9db4ff", intensity: 1.5 },
    exposureEv: 0.55,
    fog: { color: "#14243b", near: 195, far: 540 },
    post: "neon-night",
    grade: { contrast: 1.16, saturation: 1.18, temperature: -0.15, tint: 0.05 },
    bloom: { intensity: 0.75, threshold: 0.85 },
    night: true,
    grain: false,
    // H47-L3: sign rect lights replace the two neon point fills; left cyan and right magenta keep the columns apart.
    practicals: [
      { kind: "rect", name: "shanghai-sign-cyan", position: [-12.5, 4.2, 1.5], target: [0, 0.8, 4], color: "#39d7ff", intensity: 5.5, width: 4.2, height: 1.4 },
      { kind: "rect", name: "shanghai-sign-magenta", position: [12.5, 4.6, 6.5], target: [0, 0.8, 4], color: "#e26bff", intensity: 5.0, width: 3.6, height: 1.6 },
      { kind: "rect", name: "shanghai-shopfront", position: [0, 3.2, -9.5], target: [0, 0.5, 4], color: "#ffcf8a", intensity: 2.4, width: 6, height: 1.2 }
    ],
    weather: { rain: "court", streaks: 120, wetGround: true, lightningEverySeconds: 40 },
    lensFlare: [],
    preethamSky: false,
    water: "river",
    skylineDistance: 120,
    backdrop: "riverside towers across the water",
    surface: { name: "wet asphalt", floor: "#1d222c", paint: "#1b5a86", line: "#9fdcff", apron: "#12161f", roughness: 0.12, puddles: 0.7, pbrSet: "hoopsCourtAsphaltWet" },
    surround: { color: "#121824", roughness: 0.42 },
    // GU47 phase 3 round 3: own grounded bleachers in the court colours replace the borrowed (floating) seat GLB.
    bleachers: { color: "#2a3140", seat: "#39d7ff" },
    sprayTag: { color: "#39d7ff", opacity: 0.8, size: 2.2 }
  },
  orbit: {
    id: "orbit",
    label: "ORBIT COURT · LEO",
    timeOfDay: "starlit deck lit by Earth-shine",
    look: "neon-arcade",
    hdri: "deep_space_starfield",
    hdri2k: true,
    // GU47 phase 2: the starfield HDRI lights almost nothing (after-capture mean 3-24, darkFrac 0.85): brighter
    // Earth-shine key, ribs and +0.6 EV for p95 >= 215 and darkFrac <= 0.6.
    environmentIntensity: 1.0,
    environmentRotationDeg: 0,
    // GU47 phase 3: the deck key comes from the station gallery behind the broadcast camera. Earth-shine from where the
    // planet hangs (elevation 24, azimuth 191) backlit every player into a black silhouette once the dome was gone.
    sun: { elevationDeg: 50, azimuthDeg: 20 },
    key: { color: "#cfe2ff", intensity: 2.8 },
    exposureEv: 0.9,
    fog: { color: "#0b1428", near: 240, far: 680 },
    post: "space",
    grade: { contrast: 1.2, saturation: 1.02, temperature: -0.12, tint: 0 },
    // GU47 phase 3: lower bloom so the rib strips glow without veiling the deck.
    bloom: { intensity: 0.55, threshold: 0.88 },
    night: true,
    grain: false,
    // H47-L3: station rib rect lights replace the orbit point fill.
    practicals: [
      { kind: "rect", name: "orbit-rib-nw", position: [-14, 7.5, -6], target: [0, 0, 4], color: "#7dfcff", intensity: 6.5, width: 0.6, height: 7 },
      { kind: "rect", name: "orbit-rib-ne", position: [14, 7.5, -6], target: [0, 0, 4], color: "#7dfcff", intensity: 6.5, width: 0.6, height: 7 },
      { kind: "rect", name: "orbit-rib-sw", position: [-14, 7.5, 14], target: [0, 0, 4], color: "#b9a6ff", intensity: 5.5, width: 0.6, height: 7 },
      { kind: "rect", name: "orbit-rib-se", position: [14, 7.5, 14], target: [0, 0, 4], color: "#b9a6ff", intensity: 5.5, width: 0.6, height: 7 }
    ],
    weather: { rain: "none", streaks: 0, wetGround: false, lightningEverySeconds: 0 },
    lensFlare: [],
    preethamSky: false,
    water: "none",
    skylineDistance: 120,
    backdrop: "station viewport ribs and the Earth",
    surface: { name: "polished composite", floor: "#151b2e", paint: "#243b66", line: "#7dfcff", apron: "#0b0e1a", roughness: 0.3, puddles: 0, pbrSet: "hoopsCourtCompositeDeck" },
    // GU47 phase 3: the station deck ends at a 60 m disc (space beyond it); the crumpled dome GLB is gone on the new look.
    surround: { color: "#1a2030", roughness: 0.55 },
    bleachers: { color: "#4b5468", seat: "#7dfcff" },
    sprayTag: { color: "#7dfcff", opacity: 0.78, size: 2.2 }
  }
};

export const courtRig = (id: CourtId): CourtRig => COURT_RIGS[id];

/**
 * H47-L1 key shadow. GU47 phase 4: PCF, two cascades out to 60 m (the court and its apron) at full strength. PCSS drew no
 * readable cast shadow in the software WebGL2 captures (4.7.1: blob discs only; same finding in lane g21), and three
 * cascades over the default far plane spread the 2048 map over 240 m.
 */
export const COURT_KEY_SHADOW = {
  cascades: 1,
  filter: "pcss",
  contactHardening: true,
  lightSize: 0.028,
  mapSize: 2048,
  maxDistance: 44,
  intensity: 1,
  normalBias: 0.015,
  softness: 1.4,
  fit: { center: [0, 0, 4] as [number, number, number], extent: 16.5, depth: 48 }
} as const;

/**
 * GU47 phase 4: the shadow-casting key never sits below this elevation. Rucker (7) and Venice (5) threw every
 * athlete's shadow 15-20 m off the court; at 12 the shadow is about 9 m long and lands on the court. The court's sky
 * (Venice Preetham) keeps `rig.sun`.
 */
export const KEY_MIN_ELEVATION_DEG = 12;

/**
 * GU47 phase 4 (rubric ibl_reflections): the playing floor's finish per court. The 4.7.1 floor was roughness 0.86 on
 * every court, so the HDRI never showed in it; `ssr` adds screen-space reflections where the floor is glossy enough
 * (below the S3 0.5 cutoff): Manila's polished concrete, Shanghai's wet asphalt, Orbit's composite deck.
 */
export const COURT_FLOOR_FINISH: Readonly<Record<CourtId, { readonly roughness: number; readonly paintRoughness: number; readonly ssr: number; readonly ssrRoughness: number }>> = {
  // 6.1.4 broadcast sweep: gloss-lacquered maple hardwood (roughness ~0.18-0.21, clearcoat 0.92) triggers full per-pixel
  // WebGPU SSR so players, stanchion, backboard, rim and shot-clock LEDs mirror crisply across the varnished court.
  rucker: { roughness: 0.19, paintRoughness: 0.2, ssr: 1.0, ssrRoughness: 0.15 },
  venice: { roughness: 0.3, paintRoughness: 0.28, ssr: 0.45, ssrRoughness: 0.26 },
  athens: { roughness: 0.3, paintRoughness: 0.28, ssr: 0.45, ssrRoughness: 0.26 },
  manila: { roughness: 0.2, paintRoughness: 0.21, ssr: 0.88, ssrRoughness: 0.16 },
  shanghai: { roughness: 0.2, paintRoughness: 0.22, ssr: 0.88, ssrRoughness: 0.14 },
  orbit: { roughness: 0.18, paintRoughness: 0.19, ssr: 0.9, ssrRoughness: 0.15 }
};

/**
 * GU47 phase 7 (e6 handoff): the S3 trace takes `roughness` as the surface roughness of every pixel (no per-pixel
 * channel yet), full strength at 0.35 or less, zero at 0.5. Every court's hint stays at or below this cap so the gate
 * stays fully open; the per-court hint (COURT_FLOOR_FINISH.ssrRoughness) sets how blurred the reflection reads.
 */
export const COURT_SSR_ROUGHNESS = 0.35;

/** GU47 phase 4: screen-space reflections on the glossy courts (none on the matte outdoor ones). */
export function courtReflectionNodes(rig: CourtRig): AuraNodeBuilder<AuraSceneNode>[] {
  const ssr = COURT_FLOOR_FINISH[rig.id].ssr;
  if (ssr <= 0) return [];
  const roughness = Math.min(COURT_FLOOR_FINISH[rig.id].ssrRoughness, COURT_SSR_ROUGHNESS);
  return [effects.screenSpaceReflections({ name: `${rig.id} floor reflections`, intensity: ssr, maxDistance: 38, roughness, thickness: 0.45 }) as AuraNodeBuilder<AuraSceneNode>];
}

/** The look overrides of one court (E-A): catalogue HDRI, key, fog to the horizon, grade, post preset and bloom. */
export function courtLookOverrides(rig: CourtRig): AuraLookOverrides {
  return {
    hdri: rig.hdri,
    background: "look",
    environmentIntensity: rig.environmentIntensity,
    environmentRotationDeg: rig.environmentRotationDeg,
    exposureEv: rig.exposureEv,
    sun: { azimuthDeg: rig.sun.azimuthDeg, elevationDeg: Math.max(rig.sun.elevationDeg, KEY_MIN_ELEVATION_DEG) },
    key: { color: rig.key.color, intensity: rig.key.intensity, shadow: COURT_KEY_SHADOW },
    rim: false,
    // GU47 phase 2: the look's own fog node is dropped (fogDensityScale 0) and courtFogNode authors it instead. With
    // A3D_QR_VFX_FOG on, a look fog that carries near/far but no mode resolves to height fog at 24/far density, which
    // washed every court at 20 m (Athens p95 201, colours gone). Fallback until the engine height-fog fix lands.
    ...(rig.fogOff ? {} : { fog: { color: rig.fog.color, near: rig.fog.near, far: rig.fog.far } }),
    fogDensityScale: 0,
    grade: rig.grade,
    post: rig.post
  };
}

/** Name of the look's default AO node; the court authors its own explicit AO instead (H47-L1). */
export const LOOK_AO_NODE = "look ambient occlusion";
/** Name of the look's bloom node, replaced by the court's day/night bloom (H47-P1). */
export const LOOK_BLOOM_NODE = "look bloom";

/**
 * The court's look as flat nodes: the look expansion with the default AO and bloom swapped for the court's explicit AO
 * (`ao: false` drops it, the ?qaAo=0 measurement path) and day/night bloom, plus film grain on the film-stock courts
 * and the post preset as its `output.preset` child (E-A).
 */
export function courtLookNodes(rig: CourtRig, options: { readonly ao?: boolean } = {}): AuraNodeBuilder<AuraSceneNode>[] {
  const nodes = looks.nodes(rig.look, courtLookOverrides(rig)).filter((node) => {
    // effects.bloom does not keep its `name`, so the look's bloom is matched by effect kind (the court adds its own).
    // Also strip preset depth-of-field, motion-blur and chromatic-aberration so court lines, jerseys and glass stay razor-crisp.
    const json = node.toJSON() as { name?: string; effect?: string };
    return (
      json.name !== LOOK_AO_NODE &&
      json.name !== LOOK_BLOOM_NODE &&
      json.effect !== "bloom" &&
      json.effect !== "depth-of-field" &&
      json.effect !== "motion-blur" &&
      json.effect !== "chromatic-aberration"
    );
  }) as AuraNodeBuilder<AuraSceneNode>[];
  if (!rig.fogOff) nodes.push(courtFogNode(rig));
  if (options.ao !== false) nodes.push(effects.ambientOcclusion({ name: "court ambient occlusion", intensity: COURT_AO.intensity, radius: COURT_AO.radius }) as AuraNodeBuilder<AuraSceneNode>);
  nodes.push(effects.cinematicBloom({ name: "court bloom", color: "#ffffff", intensity: rig.bloom.intensity, threshold: rig.bloom.threshold, antiBlowout: true }) as AuraNodeBuilder<AuraSceneNode>);
  nodes.push(courtBroadcastGradeNode(rig));
  if (rig.grain) nodes.push(effects.filmGrain({ name: "court film grain", intensity: 0.02 } as Parameters<typeof effects.filmGrain>[0]) as AuraNodeBuilder<AuraSceneNode>);
  return nodes;
}

/** 6.1.4 broadcast sweep: crisp GTAO sized to an athlete (feet, ball, bleacher rows and stanchion base read grounded). */
export const COURT_AO = { intensity: 1.2, radius: 0.72 } as const;

/**
 * 6.0 uplift: broadcast filmic grade. The court's contrast/saturation/temperature/tint plus a teal-shadow / warm-highlight
 * split (stronger on the night courts) and a little vibrance, authored next to the look so it merges field by field over
 * the look's grade (lookGrade.ts) and keeps the look's exposure.
 */
export function courtBroadcastGrade(rig: CourtRig): { contrast: number; saturation: number; temperature: number; tint: number; vibrance: number; shadows: [number, number, number]; highlights: [number, number, number] } {
  const split = rig.night ? 0.06 : 0.035;
  return {
    contrast: rig.grade.contrast,
    saturation: rig.grade.saturation,
    temperature: rig.grade.temperature,
    tint: rig.grade.tint,
    vibrance: 0.16,
    shadows: [1 - split, 1 - split * 0.2, 1 + split],
    highlights: [1 + split, 1, 1 - split]
  };
}

export function courtBroadcastGradeNode(rig: CourtRig): AuraNodeBuilder<AuraSceneNode> {
  return effects.colorGrade({ name: "court broadcast grade", ...courtBroadcastGrade(rig) } as Parameters<typeof effects.colorGrade>[0]) as AuraNodeBuilder<AuraSceneNode>;
}

/** exp2 density that reaches 98 % at `far` (the renderer's linear-to-exp2 equivalent): the flag-off fallback path. */
const linearFogExp2Density = (far: number): number => Number((Math.sqrt(-Math.log(0.02)) / Math.max(far, 1)).toFixed(5));

/**
 * H47-E1 fog to the HDRI horizon as an explicit linear fog (near/far in metres, the court clear inside `near`). The
 * density is the exp2 equivalent for the legacy flag-off path; `intensity` 0.85 caps that path at 0.72 opacity.
 */
export function courtFogNode(rig: CourtRig): AuraNodeBuilder<AuraSceneNode> {
  return effects.fog({
    name: "court fog", mode: "linear", color: rig.fog.color, near: rig.fog.near, far: rig.fog.far,
    density: linearFogExp2Density(rig.fog.far), intensity: 0.12, maxOpacity: 0.12
  } as unknown as Parameters<typeof effects.fog>[0]) as AuraNodeBuilder<AuraSceneNode>;
}

/** The court's practical lights (H47-L2, H47-L3): sodium spots, tungsten bulb clusters, sign and rib rect lights. */
export function courtPracticalNodes(rig: CourtRig, photometric?: unknown): AuraNodeBuilder<AuraSceneNode>[] {
  return rig.practicals.map((p) => {
    if (p.kind === "spot") {
      return lights.spot({ name: p.name, position: p.position, target: p.target, angle: p.angle, penumbra: p.penumbra, intensity: p.intensity, color: p.color, distance: p.distance, ...(photometric ? { photometricProfile: photometric as never } : {}), ...(p.shadow ? { shadow: { filter: "pcf" as const, mapSize: 1024 as const } } : {}) }) as AuraNodeBuilder<AuraSceneNode>;
    }
    if (p.kind === "point") {
      return lights.point({ name: p.name, position: p.position, intensity: p.intensity, color: p.color, distance: p.distance }) as AuraNodeBuilder<AuraSceneNode>;
    }
    return lights.rect({ name: p.name, position: p.position, target: p.target, intensity: p.intensity, color: p.color, width: p.width, height: p.height }) as AuraNodeBuilder<AuraSceneNode>;
  });
}

/** Emissive intensity of the lamp heads, flood panels and bulbs (H47-L2: >= 6). */
export const LAMP_EMISSIVE = 7.4;

/**
 * In-frame sodium stanchion/gantry luminaire heads on Rucker Park (y = 4.2–6.2 m) so a lit sodium fixture always
 * projects inside the 1280x720 broadcast frustum (`publishQaCrops()` `crop:lamp`).
 */
export const RUCKER_STANCHION_LAMPS: readonly AuraVec3[] = [
  [-3.65, 4.35, -12.1],
  [3.65, 4.35, -12.1],
  [0, 4.25, -1.35],
  [-8.8, 4.3, -6.4],
  [8.8, 4.3, -6.4]
];

/**
 * Lamp-head geometry for the practicals (H47-L2): one instanced draw of emissive sodium panels under the Rucker flood
 * heads (plus lower in-frame stanchion/gantry luminaire bars so the broadcast view always catches a hot sodium head),
 * or one draw of tungsten bulbs plus one of the two bulb strings at Manila.
 */
export function courtLampNodes(rig: CourtRig): AuraNodeBuilder<AuraSceneNode>[] {
  if (rig.id === "rucker") {
    const panels = rig.practicals.filter((p): p is CourtPracticalSpot => p.kind === "spot").map((p) => ({
      position: [p.position[0], p.position[1] + 0.05, p.position[2]] as AuraVec3,
      rotation: [0, Math.atan2(-p.position[0], COURT_CENTRE[2] - p.position[2]), 0] as AuraVec3,
      scale: [1.5, 0.22, 0.5] as AuraVec3
    }));
    const stanchionLamps = RUCKER_STANCHION_LAMPS.map((pos) => ({
      position: pos,
      rotation: [0, Math.atan2(-pos[0], COURT_CENTRE[2] - pos[2]), 0] as AuraVec3,
      scale: [0.95, 0.18, 0.28] as AuraVec3
    }));
    return [instances.box({ name: "rucker-flood-heads", transforms: [...panels, ...stanchionLamps], colors: [...panels.map(() => "#ffffff"), ...RUCKER_STANCHION_LAMPS.map(([x]) => (x === 0 ? BEHIND_GLASS_LAMP : "#ffffff"))], instanceColorTarget: "both", castShadow: false, material: material.emissive({ color: "#3a2a12", emissive: SODIUM, emissiveIntensity: LAMP_EMISSIVE, bloom: 2, practical: true }) }) as AuraNodeBuilder<AuraSceneNode>];
  }
  if (rig.id === "manila") {
    return buildManilaFestoonLampNodes(MANILA_BULBS, LAMP_EMISSIVE);
  }
  return [];
}

/** H47-L4: lens flares on the Venice sun and the camera-facing Rucker floods (frustum occlusion; fades at the edge). */
export function courtLensFlareNodes(rig: CourtRig): AuraNodeBuilder<AuraSceneNode>[] {
  return rig.lensFlare.map((f) => lights.lensFlare({ name: f.name, position: f.position, intensity: f.intensity, occlusion: "frustum", edgeFade: 0.2 }) as unknown as AuraNodeBuilder<AuraSceneNode>);
}

/** Per-court grading LUT preset (`@aura3d/engine/game` `createGradingLut`). */
export function courtLutPreset(id: CourtId): "cinema-warm" | "broadcast-crisp" | "cyber-neon" {
  if (id === "shanghai" || id === "orbit") return "cyber-neon";
  if (id === "athens") return "broadcast-crisp";
  return "cinema-warm";
}

/** H47-E4 (C): Preetham sky on Venice; 5.7.2 stylized sky.gradient on Rucker / Shanghai / Athens; HDRI keeps lighting. */
export function courtSkyNodes(rig: CourtRig): AuraNodeBuilder<AuraSceneNode>[] {
  const g = rig.gradientSky;
  if (g) {
    return [sky.gradient({
      name: `${rig.id}-gradient-sky`,
      style: "stylized",
      zenith: g.zenith,
      horizon: g.horizon,
      ground: g.ground,
      haze: { color: g.horizon, intensity: Math.min(0.45, g.horizonGlow), falloff: 7.5 },
      dither: true,
      ...(g.clouds ? { clouds: { coverage: g.clouds, speed: 0.01, color: "#ffffff" } } : {}),
      captureEnvironment: false,
      affectsFog: true
    }) as unknown as AuraNodeBuilder<AuraSceneNode>];
  }
  if (!rig.preethamSky) return [];
  return [sky.preetham({ name: `${rig.id}-preetham-sky`, sun: { elevationDeg: rig.sun.elevationDeg, azimuthDeg: rig.sun.azimuthDeg }, turbidity: rig.id === "venice" ? 6 : 2.4, rayleigh: rig.id === "venice" ? 2.2 : 1.1, captureEnvironment: false, affectsFog: true }) as unknown as AuraNodeBuilder<AuraSceneNode>];
}

/**
 * H47-V2: flood cones and haze. Rucker: one soft sodium cone under each flood head plus a thin volumetric haze lit from
 * the floods; Manila: volumetric god rays through the roof gap (sun side) and one slow dust-mote emitter in the beams.
 * Draws: Rucker +4 cones (+ the fog stage), Manila +1 motes (+ the fog stage); +12 max per PRD. Reduced motion halves
 * and stills the motes (PRD §6.3); the Low tier drops volumetric fog in the engine (forward fog only).
 */
// GU47 phase 2: volumetric density is extinction per metre (sigma ~1.6-2x density). 0.08 / 0.12 left ~2 % of the court
// visible from the 20-25 m broadcast camera (Rucker grey veil, Manila white-out); 0.006 / 0.005 keep a thin haze
// (Manila 0.008 still laid an olive veil over the brown court in round 1).
const RUCKER_HAZE = false;
export function courtAtmosphereNodes(rig: CourtRig, reducedMotion: boolean): AuraNodeBuilder<AuraSceneNode>[] {
  const out: AuraNodeBuilder<AuraSceneNode>[] = [];
  // GU47 phase 3: Rucker's flood cones and haze are off. Even at density 0.006 the froxel haze, lit by the floods,
  // washed the chase frame white (round g07p2r2; blind panel: "flat white void"). RUCKER_HAZE keeps the rig for a retry.
  if (rig.id === "rucker" && RUCKER_HAZE) {
    for (const p of rig.practicals) {
      if (p.kind !== "spot") continue;
      const dir: AuraVec3 = [p.target[0] - p.position[0], p.target[1] - p.position[1], p.target[2] - p.position[2]];
      const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
      out.push(effects.lightCone({ name: `${p.name}-cone`, position: p.position, direction: [dir[0] / len, dir[1] / len, dir[2] / len], color: p.color, intensity: 0.22, length: 11, coneAngle: p.angle * 0.8, softness: 0.7 } as Parameters<typeof effects.lightCone>[0]) as AuraNodeBuilder<AuraSceneNode>);
    }
    out.push(effects.volumetricFog({ name: "rucker flood haze", density: 0.006, color: "#5a5048", intensity: 0.3, lightPosition: [0, 9, -7], heightFalloff: 0.12, godRayDensity: 0.2 } as unknown as Parameters<typeof effects.volumetricFog>[0]) as AuraNodeBuilder<AuraSceneNode>);
  } else if (rig.id === "manila") {
    const el = (rig.sun.elevationDeg * Math.PI) / 180;
    const az = (rig.sun.azimuthDeg * Math.PI) / 180;
    const gap: AuraVec3 = [Math.sin(az) * Math.cos(el) * 30, 9.2 + Math.sin(el) * 30, Math.cos(az) * Math.cos(el) * 30 + 4];
    out.push(effects.volumetricFog({ name: "manila roof-gap god rays", density: 0.0008, color: "#ffe2b0", intensity: 0.06, lightPosition: gap, heightFalloff: 0.14, godRayDensity: 0.36 } as unknown as Parameters<typeof effects.volumetricFog>[0]) as AuraNodeBuilder<AuraSceneNode>);
    out.push(effects.particles({
      name: "manila-dust-motes",
      position: [0, 3.2, 4],
      shape: "box",
      shapeSize: [12, 5, 22],
      rate: reducedMotion ? 6 : 12,
      maxParticles: reducedMotion ? 40 : 80,
      lifetime: [5, 8],
      speed: reducedMotion ? 0 : 0.05,
      gravity: 0,
      size: [0.012, 0.022],
      color: "#f3e3c2",
      sprite: "soft-dot",
      // 5.0.2 look: the engine's default fade envelope (in 0..1/8, out 3/4..1) as an explicit curve, since alphaOverLife is honored now.
      alphaOverLife: FADE_ENVELOPE_CURVE,
      loop: true,
      seed: 0x6d07
    }) as unknown as AuraNodeBuilder<AuraSceneNode>);
  }
  return out;
}

/**
 * H47-E3: real water. Venice: ocean surf on a 90 x 10 m band behind the court (the 4.6 "ocean-glint" plane);
 * Shanghai: a calm river with flowing normals on the 80 x 12 m strip in front of the court (the 4.6 "river-strip").
 * `world.water` draws through E-G's water-only contributor without the WORLD lane (no game proved it yet: phase 2).
 * Reduced motion stills the waves to the calm preset. Draws: +1 water each, -1 plane each in main.ts = 0.
 */
export function courtWaterNodes(rig: CourtRig, reducedMotion: boolean): AuraNodeBuilder<AuraSceneNode>[] {
  const rect = (x0: number, z0: number, x1: number, z1: number) =>
    ({ kind: "polygon" as const, points: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] as [number, number][] });
  if (rig.water === "ocean") {
    const oceanOptions: SierraWaterOptions = {
      id: "venice-surf",
      name: "venice-surf",
      kind: "ocean",
      shape: rect(-45, -27, 45, -17),
      height: -0.03,
      optics: "sierra",
      clarity: 1.25,
      turbidity: 0.06,
      windStrength: 0.95,
      sunGlint: 1.2,
      shallowColor: "#3fa6b8",
      deepColor: "#0e3f5c",
      waves: reducedMotion ? "calm" : "moderate",
      foam: { shoreDepth: 0.28, crest: 0.8 }
    };
    return [world.water(oceanOptions) as unknown as AuraNodeBuilder<AuraSceneNode>];
  }
  if (rig.water === "river") {
    const riverOptions: SierraWaterOptions = {
      id: "shanghai-river",
      name: "shanghai-river",
      kind: "river",
      shape: rect(-40, 14, 40, 26),
      height: -0.05,
      optics: "sierra",
      clarity: 1.25,
      turbidity: 0.06,
      windStrength: 0.95,
      sunGlint: 1.2,
      shallowColor: "#12304a",
      deepColor: "#050d18",
      waves: "calm",
      flowDirectionDeg: 90,
      normalSpeed: reducedMotion ? 0 : 0.6
    };
    return [world.water(riverOptions) as unknown as AuraNodeBuilder<AuraSceneNode>];
  }
  return [];
}

/** Runtime id of the storm court's lightning light (H47-E2; driven per frame by `lightningFlash`). */
export const LIGHTNING_NODE_ID = "court-lightning";
/**
 * Peak intensity of the lightning light (reduced flash never reaches it: `lightningFlash` returns 0 there). Real-GPU
 * 2026-11-19: 9 lit the wet surround and stands into a half-screen white veil (frame mean 68 -> 97 on the boot strike);
 * 1.5 keeps a strike a visible cold flicker on the court without washing the frame.
 */
export const LIGHTNING_PEAK = 1.5;

/** H47-E2: one cold point light high over the storm court, dark until `lightningFlash` drives it. */
export function courtLightningNodes(rig: CourtRig): AuraNodeBuilder<AuraSceneNode>[] {
  if (rig.weather.lightningEverySeconds <= 0) return [];
  return [lights.point({ name: LIGHTNING_NODE_ID, position: [6, 26, -18], intensity: 0, color: "#cfdcff", distance: 90 }).runtime({ id: LIGHTNING_NODE_ID }) as unknown as AuraNodeBuilder<AuraSceneNode>];
}

/**
 * Lightning cadence on the storm court, driven by seconds of LIVE play (`game_.matchT`, frozen on menus, checks and
 * results): the first double strike lands one full interval after play starts, never at load (the old t = 0 strike
 * washed the first second of every Shanghai boot and autoplay restart white), then one every `lightningEverySeconds`;
 * 0.18 s long; skipped under reduced flash. `everyOverride` is the `?diag=1&qaLightningEvery=N` measurement hook.
 */
export function lightningFlash(rig: CourtRig, playSeconds: number, reducedFlash: boolean, everyOverride = 0): number {
  const every = rig.weather.lightningEverySeconds > 0 && everyOverride > 0 ? everyOverride : rig.weather.lightningEverySeconds;
  if (every <= 0 || reducedFlash || !(playSeconds >= every)) return 0;
  const t = playSeconds % every;
  // a double strike: 0.0-0.08 s and 0.12-0.18 s into the cycle
  if (t < 0.08) return 1;
  if (t >= 0.12 && t < 0.18) return 0.6;
  return 0;
}

/** Drops the `prd07.legacyWeather` primitives the weather helpers emit beside their effect nodes. */
function withoutLegacyWeather(nodes: readonly AuraSceneNode[]): AuraSceneNode[] {
  return nodes.filter((node) => !((node as { runtime?: { tags?: readonly string[] } }).runtime?.tags ?? []).includes("prd07.legacyWeather"));
}

/**
 * H47-E2: rain and wet ground. Shanghai: the camera rain volume with streaks capped by the row (<= 160) and a wetness
 * node; Manila: two rain curtains beyond the open sides of the canopy (box emitters at |x| >= 17), none over the court.
 */
export function courtWeatherNodes(rig: CourtRig, reducedMotion: boolean): AuraSceneNode[] {
  const out: AuraSceneNode[] = [];
  if (rig.weather.rain === "court") {
    const streaks = Math.min(160, reducedMotion ? Math.round(rig.weather.streaks / 2) : rig.weather.streaks);
    // Only the rain volume node: the helper's legacy streak boxes (tagged prd07.legacyWeather, all sharing ids with the
    // wet-ground slab) would add ~60 draws and are hidden under A3D_QR_VFX anyway. The streak budget scales density.
    for (const node of withoutLegacyWeather(weather.precipitation({ type: "rain", streakLimit: streaks, seed: 0x5a1e }).nodes)) {
      const effect = node as AuraSceneNode & { effect?: string; density?: number; intensity?: number };
      out.push(effect.effect === "rain" ? { ...effect, density: Number(((effect.density ?? 0.72) * (streaks / 160)).toFixed(4)) } as AuraSceneNode : node);
    }
  } else if (rig.weather.rain === "outside") {
    for (const side of [-1, 1] as const) {
      // Authored with the 5.0.2 option set on purpose: shape/shapeSize/stretch/alphaOverLife are honored since 5.1, so the
      // curtain keeps the shipped 5.0.2 emitter (point spawn, built-in fade envelope, sprite-default stretch). Real-GPU
      // main-vs-branch frames: evidence/lane-511-engine-api/games-r2 (qaCamEye views onto the emitter, qaNoRain pairs).
      out.push(effects.particles({
        name: `${rig.id}-rain-curtain-${side < 0 ? "w" : "e"}`,
        position: [side * 19, 4.5, 3],
        rate: reducedMotion ? 160 : 320,
        maxParticles: reducedMotion ? 200 : 400,
        lifetime: [0.45, 0.6],
        speed: 0.4,
        gravity: -28,
        size: [0.02, 0.03],
        color: "#b9c7da",
        sprite: "rain-streak",
        loop: true,
        seed: 0x3a11 + side
      }).toJSON());
    }
  }
  return out;
}

/** Subtle overhead light-cone shafts on night floodlight cages (kept gentle so chase luma never washes out). */
export function courtOverheadBeamNodes(rig: CourtRig): AuraNodeBuilder<AuraSceneNode>[] {
  if (rig.id === "rucker") {
    return rig.practicals.filter((p): p is CourtPracticalSpot => p.kind === "spot").map((p) => {
      const dx = p.target[0] - p.position[0];
      const dy = p.target[1] - p.position[1];
      const dz = p.target[2] - p.position[2];
      const len = Math.hypot(dx, dy, dz) || 1;
      return effects.lightCone({
        name: `${p.name}-beam`,
        position: p.position,
        direction: [dx / len, dy / len, dz / len],
        color: p.color,
        intensity: 0.14,
        length: 8.4,
        coneAngle: p.angle * 0.68,
        softness: 0.85
      } as Parameters<typeof effects.lightCone>[0]) as AuraNodeBuilder<AuraSceneNode>;
    });
  }
  if (rig.id === "shanghai") {
    return [
      effects.lightCone({
        name: "shanghai-rim-beam",
        position: [0, 8.2, -1.2],
        direction: [0, -1, 0.14],
        color: "#39d7ff",
        intensity: 0.1,
        length: 6.5,
        coneAngle: 0.44,
        softness: 0.8
      } as Parameters<typeof effects.lightCone>[0]) as AuraNodeBuilder<AuraSceneNode>
    ];
  }
  return [];
}

/** H47-L1 / H47-E1 summary per court for the identity sheet and the tests. */
export function courtIdentityRow(rig: CourtRig): { readonly court: CourtId; readonly timeOfDay: string; readonly hdri: AuraHdriId; readonly post: AuraPostPresetId; readonly sun: string; readonly practicals: number; readonly shadowedPracticals: number } {
  return {
    court: rig.id,
    timeOfDay: rig.timeOfDay,
    hdri: rig.hdri,
    post: rig.post,
    sun: `${rig.sun.elevationDeg}/${rig.sun.azimuthDeg}`,
    practicals: rig.practicals.length,
    shadowedPracticals: rig.practicals.filter((p) => p.kind === "spot" && p.shadow).length
  };
}

/**
 * GU47 phase 3: the ground to the horizon (a 60 m deck disc on Orbit), 6 cm under the apron so the court, the light
 * poles and the bleachers stand on something instead of the clear colour. One draw; courts without `surround` add none.
 */
export function courtSurroundNodes(rig: CourtRig): AuraNodeBuilder<AuraSceneNode>[] {
  if (!rig.surround) return [];
  const mat = material.pbr({ color: rig.surround.color, roughness: rig.surround.roughness, metalness: rig.id === "orbit" ? 0.35 : 0 });
  const node = rig.id === "orbit"
    ? primitives.cylinder({ name: "court-surround", size: [60, 0.2, 60], castShadow: false, material: mat, receiveShadow: true } as Parameters<typeof primitives.cylinder>[0]).position(0, -0.18, 4)
    : primitives.plane({ name: "court-surround", size: [320, 1, 320], castShadow: false, material: mat, receiveShadow: true } as Parameters<typeof primitives.plane>[0]).position(0, -0.06, 4);
  return [node as unknown as AuraNodeBuilder<AuraSceneNode>];
}

/** Bleacher stands as [x, z, yaw]: behind the far baseline and along both sidelines, outside the light poles. */
export const BLEACHER_STANDS: readonly (readonly [number, number, number])[] = [[0, -15.5, 0], [-17.5, 4, Math.PI / 2], [17.5, 4, -Math.PI / 2]];
export const BLEACHER_ROWS = 5;
/**
 * GU47 phase 3: grounded stepped bleachers (5 rows, 10 m wide) from two instanced draws per court (risers and seat
 * planks), replacing the borrowed stadium-seat GLB that floated over the court edge. Row r rises 0.45 m and steps 0.8 m
 * back, away from the court.
 */
export function courtBleacherNodes(rig: CourtRig): AuraNodeBuilder<AuraSceneNode>[] {
  if (!rig.bleachers) return [];
  return buildProceduralBleacherNodes(BLEACHER_STANDS, BLEACHER_ROWS, rig.bleachers);
}

/**
 * GU47 phase 3 (Orbit): the station ribs as geometry. The four rib rect lights (H47-L3) get emissive strips, one
 * instanced draw, so the deck has a lit frame against the starfield where the crumpled dome GLB stood.
 */
export function courtRibNodes(rig: CourtRig): AuraNodeBuilder<AuraSceneNode>[] {
  if (rig.id !== "orbit") return [];
  const ribs = rig.practicals.filter((p): p is CourtPracticalRect => p.kind === "rect").map((p) => ({
    // floor to the top of the light strip, so the rib stands on the deck
    position: [p.position[0], (p.position[1] + p.height / 2) / 2, p.position[2]] as AuraVec3,
    scale: [p.width * 0.5, p.position[1] + p.height / 2, p.width * 0.5] as AuraVec3
  }));
  return [instances.box({ name: "orbit-ribs", transforms: ribs, castShadow: false, material: material.emissive({ color: "#0b1626", emissive: "#7dfcff", emissiveIntensity: 1.4, bloom: 1 }) }) as unknown as AuraNodeBuilder<AuraSceneNode>];
}

/**
 * GU47 phase 4 (rubric environment_world / composition): the city around the street courts. Rucker's identity row is
 * "brick walk-ups behind a 4 m chain-link fence" and Athens sits among pale apartment blocks, but both drew a flat
 * HDRI sky over the top third of every chase frame (the 26 m skyline GLB at -56 m never showed in a capture). A ring of
 * walk-up blocks 72-94 m out from the court centre (one instanced draw) and their windows (one instanced draw: lit
 * tungsten at Rucker's blue hour, dark glass reflecting the noon sky at Athens). Presentation only: nothing collides.
 */
export const COURT_BACKDROP: Partial<Readonly<Record<CourtId, { readonly wall: AuraColor; readonly window: AuraColor; readonly lit: boolean; readonly litFraction: number; readonly seed: number }>>> = {
  rucker: { wall: "#5b3428", window: "#ffc77a", lit: true, litFraction: 0.42, seed: 0x52c7 },
  athens: { wall: "#d6c9b2", window: "#2b3644", lit: false, litFraction: 0.85, seed: 0xa7e5 }
};

type BackdropTransform = { position: AuraVec3; rotation: AuraVec3; scale: AuraVec3 };

/** The walk-up blocks and their court-facing windows, deterministic per court. */
export function courtBackdropLayout(id: CourtId): { readonly blocks: BackdropTransform[]; readonly windows: BackdropTransform[]; readonly darkWindows: BackdropTransform[] } {
  const spec = COURT_BACKDROP[id];
  if (!spec) return { blocks: [], windows: [], darkWindows: [] };
  let state = spec.seed >>> 0;
  const rnd = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const blocks: BackdropTransform[] = [];
  const windows: BackdropTransform[] = [];
  const darkWindows: BackdropTransform[] = [];
  const sills: BackdropTransform[] = [];
  const cz = 4;
  let angle = 0;
  while (angle < Math.PI * 2 - 0.05) {
    // GU47 phase 4 round 3: 72-94 m out (at 46-60 m in g07p4-r2 the blocks filled the whole top of the chase frame and
    // read as a walled yard), 4-9 storeys so the roofline steps and sky shows between, 1.5-5 m gaps, a cornice per block.
    const radius = 72 + rnd() * 22;
    const width = 12 + rnd() * 8;
    const floors = 4 + Math.floor(rnd() * 6);
    const height = floors * 3.2 + 1.2;
    const depth = 14;
    const gap = 1.5 + rnd() * 3.5;
    const step = (width + gap) / radius;
    const a = angle + step / 2;
    // the block's front face points at the court centre
    const dx = Math.sin(a), dz = Math.cos(a);
    const yaw = a;
    const cx = dx * (radius + depth / 2), czz = cz + dz * (radius + depth / 2);
    blocks.push({ position: [cx, height / 2, czz], rotation: [0, yaw, 0], scale: [width, height, depth] });
    blocks.push({ position: [dx * (radius + depth / 2 - 0.35), height + 0.3, cz + dz * (radius + depth / 2 - 0.35)], rotation: [0, yaw, 0], scale: [width + 0.7, 0.6, depth + 0.7] });
    const cols = Math.max(3, Math.floor((width - 1.6) / 2));
    for (let f = 0; f < floors; f++) {
      for (let c = 0; c < cols; c++) {
        const lit = rnd() <= spec.litFraction;
        const u = (c - (cols - 1) / 2) * 2;
        // along the face: the tangent is (cos a, -sin a)
        const fx = dx * (radius - 0.06) + Math.cos(a) * u;
        const fz = cz + dz * (radius - 0.06) - Math.sin(a) * u;
        // round 5: every window slot is drawn (lit ones in `windows`, the rest dark glass with a sill in `darkWindows`), so a
        // facade reads as a window grid instead of a box with pasted quads (rubric environment_world).
        (lit ? windows : darkWindows).push({ position: [fx, 2.2 + f * 3.2, fz], rotation: [0, yaw, 0], scale: [0.95, 1.45, 0.1] });
        sills.push({ position: [fx - dx * 0.08, 1.42 + f * 3.2, fz - dz * 0.08], rotation: [0, yaw, 0], scale: [1.25, 0.14, 0.3] });
      }
    }
    angle += step;
  }
  // sills share the block draw (same wall material)
  blocks.push(...sills);
  return { blocks, windows, darkWindows };
}

export function courtBackdropNodes(rig: CourtRig): AuraNodeBuilder<AuraSceneNode>[] {
  const spec = COURT_BACKDROP[rig.id];
  if (!spec) return [];
  const { blocks, windows, darkWindows } = courtBackdropLayout(rig.id);
  // Paired GLSL 300 es + WGSL coursed brownstone brick walls & 3D parallax apartment interiors (single-draw hardware instancing).
  const wallMat = material.custom(dualBrownstoneFacadeSpec(String(spec.wall), spec.lit));
  const glass = material.custom(dualParallaxApartmentWindowSpec(String(spec.window), false, spec.lit));
  const nodes = [
    instances.box({ name: `${rig.id}-walkups`, transforms: blocks, castShadow: false, material: wallMat }) as AuraNodeBuilder<AuraSceneNode>,
    instances.box({ name: `${rig.id}-walkup-glass`, transforms: spec.lit ? darkWindows : [...windows, ...darkWindows], castShadow: false, material: glass }) as AuraNodeBuilder<AuraSceneNode>
  ];
  if (spec.lit) {
    nodes.push(
      instances.box({
        name: `${rig.id}-walkup-lit`,
        transforms: windows,
        castShadow: false,
        material: material.custom(dualParallaxApartmentWindowSpec(String(spec.window), true, true))
      }) as AuraNodeBuilder<AuraSceneNode>
    );
  }
  return nodes;
}
