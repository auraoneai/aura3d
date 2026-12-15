import { effects, game, lights } from "@aura3d/engine";
import { venueLutUrl } from "./assets";
import { broadcastDofFor, type BroadcastCameraRig } from "./camera";
import { FLOODLIGHTS, sunPosition, venueLook, type VenueLook, type VenueSun } from "./look";

/**
 * One sun-shadow cascade by default: the camera is fixed (fov 15, ~45 m back) and the court is small, so a single cascade covers it and
 * keeps the draw budget (three cascades re-draw every caster three times: 199 draw calls vs 117). `?cascades=auto|1|2|3|4` overrides.
 */
export function viewTuning(): { cascades?: 1 | 2 | 3 | 4 | "auto" } {
  if (typeof location === "undefined") return { cascades: 1 };
  const raw = new URLSearchParams(location.search).get("cascades");
  if (raw === "auto") return { cascades: "auto" };
  const c = Number(raw);
  return c >= 1 && c <= 4 ? { cascades: c as 1 | 2 | 3 | 4 } : { cascades: 1 };
}

/** `?look=original`: legacy four-light rig without `lights.ambient` (dual hemisphere + directional + point). */
export function originalSceneLights() {
  const tune = viewTuning();
  return [
    lights.hemisphere({ skyColor: "#dce8f2", groundColor: "#b8c8d4", intensity: 0.62 }),
    lights.hemisphere({ skyColor: "#eef6ff", groundColor: "#4d6358", intensity: 0.72 }),
    lights.directional({ color: "#fff6e5", intensity: 1.95, position: [14, 24, 12], shadow: tune.cascades === "auto" ? true : { cascades: tune.cascades ?? 1 } }),
    lights.point({ color: "#d8ff3e", intensity: 1.4, position: [0, 11, 0], distance: 42 })
  ];
}

/** `?look=original`: today's post stack. */
export function originalPostEffects() {
  return [
    effects.bloom({ intensity: 0.14, threshold: 0.86, radius: 0.45 }),
    effects.vignette({ intensity: 0.18, smoothness: 0.65 }),
    effects.colorGrade({ contrast: 1.05, saturation: 1.08 })
  ];
}

/** Runtime ids of the World Tour light rig (the renderer retunes them per venue with `setLight` / `setVisible`). */
export const VENUE_LIGHT_IDS = {
  key: "venue-key",
  rim: "venue-rim",
  floods: FLOODLIGHTS.map((f) => f.name)
} as const;

/**
 * TT-L2: the court box (22 m half size around the centre, 64 m depth) the sun's shadow map fits tightly, 2048 texels,
 * calibrated PCF/PCSS softness (`0.5` hard lunar shadow, `1.8` sunlit/stadium).
 */
export const SUN_SHADOW_FIT = { center: [0, 0, 0] as [number, number, number], extent: 22, depth: 64 } as const;
export const SUN_SHADOW_MAP_SIZE = 2048;

/** The venue's shadowed key: the sun, or on the night court the floodlight bank (look.ts `nightKey`). */
export function venueKeyLight(look: VenueLook): VenueSun {
  return look.sun ?? look.nightKey!;
}

/** Shadow options of the key for a venue (PCSS + court-fitted ortho box + calibrated softness). */
export function keyShadow(look: VenueLook, cascades: 1 | 2 | 3 | 4 | "auto" = 1) {
  const key = venueKeyLight(look);
  return {
    filter: "pcss" as const,
    lightSize: key.lightSize,
    mapSize: SUN_SHADOW_MAP_SIZE as 2048,
    fit: SUN_SHADOW_FIT,
    softness: look.id === "moon" ? 0.5 : 1.8,
    cascades
  };
}

/**
 * TT-L1 / TT-L2: the World Tour light rig, authored once with every light the six venues use, so a venue change never
 * remounts or recompiles (E-B: a hidden light keeps its slot at intensity 0 and drops its shadow).
 * - one shadowed directional key (the venue sun; the floodlight bank on the night court), PCSS, fitted to the court;
 * - one subtle venue-matched back-rim directional (unshadowed, intensity 0.45) for R23 athlete silhouette separation;
 * - four corner floodlight spots, shown on the hard court only.
 * No ambient, hemisphere or point light: fill comes from the venue HDRI (view/scene.ts).
 */
export function sceneLights(venueId?: string | null) {
  const look = venueLook(venueId);
  const tune = viewTuning();
  const key = venueKeyLight(look);
  return [
    lights
      .directional({
        name: VENUE_LIGHT_IDS.key,
        color: key.color,
        intensity: key.intensity,
        position: sunPosition(key),
        target: [0, 0, 0],
        shadow: keyShadow(look, tune.cascades ?? 1)
      })
      .runtime(game.runtimeNode(VENUE_LIGHT_IDS.key)),
    lights
      .directional({
        name: VENUE_LIGHT_IDS.rim,
        color: look.rimLight.color,
        intensity: look.rimLight.intensity,
        position: [-8, 12, -24],
        target: [0, 1.1, 0],
        shadow: false
      })
      .runtime(game.runtimeNode(VENUE_LIGHT_IDS.rim)),
    ...FLOODLIGHTS.map((f) =>
      lights
        .spot({
          name: f.name,
          position: [...f.position],
          target: [...f.target],
          color: f.color,
          intensity: f.intensity,
          angle: f.angle,
          penumbra: f.penumbra,
          distance: f.distance,
          ...(f.shadow ? { shadow: { filter: "pcf" as const, mapSize: 1024 as const } } : {})
        })
        .runtime(game.runtimeNode(f.name))
    )
  ];
}

/** TT-P3: the grade's LUT fields: the served url and its blend, or blend 0 when the venue has no LUT. */
export function lutFields(g: VenueLook["grade"]): { lut?: string; lutIntensity: number } {
  const url = venueLutUrl(g.lut);
  return url ? { lut: url, lutIntensity: g.lutIntensity } : { lutIntensity: 0 };
}

/**
 * GU47 phase 7: SSR strength per boot venue. The S3 trace has no per-pixel roughness, so the clearcoated acrylic courts
 * (hard, desert, beach, moon; surfaces.ts) take a clear reflection and the matte turf and clay only a faint one.
 */
export function ssrFor(venueId?: string | null): { intensity: number; maxDistance: number } {
  const key = venueId ?? "hard";
  // 6.0 pass 2: S3 now reads per-pixel roughness (the matte surrounds, stands and players no longer pick up the court's
  // reflection), so the sealed acrylic courts take a broadcast-clear mirror of the floodlights and the athletes.
  return key === "grass" || key === "clay" ? { intensity: 0.12, maxDistance: 14 } : { intensity: 0.45, maxDistance: 22 };
}

/** 6.0 pass 2: added to every venue row's vignette (boot chain and runtime venue switch alike). */
export const VIGNETTE_LIFT = 0.08;

/** Runtime post effect names (E-C `app.post.setEffect`). */
export const POST_EFFECT = { bloom: "bloom", grade: "colorGrade", vignette: "vignette", volumetricFog: "volumetricFog", depthOfField: "depthOfField" } as const;

/**
 * TT-P1 / TT-L2: the World Tour post chain, authored for the boot venue and retuned per venue at runtime
 * (`app.post.setEffect`): bloom, vignette and colour grade from the venue row, and contact shadows under the athletes.
 * Anti-aliasing stays on the tier's automatic mode: TT-P1 asks for SMAA, but the production post chain submits no pass for
 * an `smaa` resolution (`compiler/postprocess.ts`, "SMAA is not implemented") and the node type does not accept it, so
 * authoring it would drop AA (handoff to E-C in the lane report).
 */
export function postEffects(venueId?: string | null, rig: Pick<BroadcastCameraRig, "id"> = { id: "v2" }) {
  const dof = broadcastDofFor(rig);
  const look = venueLook(venueId);
  const g = look.grade;
  return [
    effects.bloom({ intensity: g.bloom.intensity, threshold: g.bloom.threshold, radius: 0.6 }),
    // 6.0 pass 2: smoothness 2 (the 6.0 curve leaves the court centre alone) and a deeper broadcast frame.
    effects.vignette({ intensity: g.vignette + VIGNETTE_LIFT, smoothness: 2 }),
    // TT-P3: the venue's authored .cube on top of the contrast / saturation / white-balance grade.
    effects.colorGrade({ contrast: g.contrast, saturation: g.saturation, temperature: g.temperature, tint: g.tint, ...lutFields(g) }),
    effects.contactShadows({ length: 0.6, thickness: 0.08, intensity: 1, lights: "sun" }),
    // GU47 phase 4 (rubric shadows / ibl_reflections): GTAO grounds the stands, bench, chair and boards (High+ tiers), and the
    // screen-space reflection stage traces the courts. GU47 phase 7: `roughness` is the frame-wide surface roughness the S3
    // trace assumes (full strength at 0.35 or less, zero at 0.5; lane e6 section 1), so 0.5 zeroed every reflection
    // (SSR_ROUGHNESS_GATED). 0.3 lets it run; the venue row sets how strong it reads (sealed acrylic vs turf and clay).
    // 6.0 pass 2: 1.3 -> 2.2 (above 1 the 6.0 GTAO takes intensity as an exponent): the stands' tiers, the umpire chair,
    // benches and boards sit in hard contact while the open court stays clean.
    effects.ambientOcclusion({ intensity: 2.2, radius: 0.9, falloff: 1 }),
    effects.screenSpaceReflections({ ...ssrFor(venueId), roughness: 0.3, thickness: 0.3 }),
    // TT-P2: long-lens DOF (the engine's tier resolution runs it at High / Ultra only; no stage on Medium or Low).
    effects.depthOfField({ focusDistance: dof.focusDistance, fStop: dof.fStop, focalLength: dof.focalLength })
  ];
}

/** Flags the live page passes to createAuraApp since the 15-game pin removal (7e5475d2d): the engine defaults plus the game lane (post, VFX fog and the compiler are ON). */
export const QUALITY_REBUILD = { flags: ["game"] } as const;
