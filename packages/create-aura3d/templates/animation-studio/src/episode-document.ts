/**
 * episode-document.ts — the Episode Document schema + deterministic sampling.
 *
 * This is the data-driven contract that makes the animation renderer GENERIC: every
 * scene-specific decision that used to be a constant in `render-live-route.ts`
 * (blocking marks, camera framing, the clip per shot, prop layout, the dim→sparkle
 * world-state, even the primitive set + lights) is now DATA in an EpisodeDocument.
 * The generic player (`scene-player.ts`) reads this document and renders it; it
 * contains no scene-specific constants. A Director GENERATES documents
 * from a prompt; the same player plays them.
 *
 * Placement note: this lives in the template for fast iteration (no engine dist
 * rebuild). The design doc promotes these contracts into
 * `packages/engine/src/animation-studio/*` once stable.
 */

import type { CameraPresetId } from "@aura3d/engine";
import { resolveTimeline } from "./timing";

export type Vec3 = readonly [number, number, number];
export type Vec4 = readonly [number, number, number, number];

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------
/** Provenance for an asset resolved from open sources (the licence and author the source reported, plus source URL and hash). */
export interface AssetProvenance {
  readonly attribution?: string;
  readonly license?: string;
  readonly sourceUrl?: string;
  readonly hash?: string;
}

export interface CharacterAsset extends AssetProvenance {
  readonly id: string;
  readonly url: string;
  /** Uniform scale applied to the loaded GLB so it reads at the intended height. */
  readonly scale: number;
  /** Fallback clip name (resolved against the GLB's real clip list by the player). */
  readonly defaultClip: string;
  /** Full clip list resolved from the GLB, so scheduled clips can be checked to exist. */
  readonly availableClips?: readonly string[];
  /** Morph-target index that drives mouth-open, or -1 when the GLB has no face morph. */
  readonly mouthMorphIndex?: number;
  /** How this cast member was sourced — drives honest provenance labelling in the UI. */
  readonly source?: "open-source-resolved" | "user-uploaded" | "authored-default" | "catalog-resolved";
  /** Combined fidelity grade (rig + mesh): A/B/C/D — surfaced so C output can be flagged previz. */
  readonly fidelityGrade?: "A" | "B" | "C" | "D";
}

export interface PropAsset extends AssetProvenance {
  readonly id: string;
  /**
   * GLB url for a prop with a real mesh. OMITTED for a prompt-derived object that has no resolved
   * asset (e.g. "car" with no catalog match): it is still recorded so the prompt influences the
   * document, but the renderer SKIPS it (procedural set dressing covers the space) rather than
   * 404-ing on a fictional placeholder GLB.
   */
  readonly url?: string;
}

// ---------------------------------------------------------------------------
// Set (primitive pieces + lights + environment) — also data, so the player is generic.
// ---------------------------------------------------------------------------
export type GeometryKind = "cube" | "sphere" | "cylinder";

export type SetTemplate641Id =
  | "studio"
  | "garage"
  | "office"
  | "kitchen"
  | "moon-garden"
  | "space-station"
  | "meadow"
  | "cosmic-stage"
  | "history-diorama"
  | "broadcast-desk";

export type SetMaterialFamily =
  | "standard"
  | "velvet"
  | "subsurface"
  | "carPaint"
  | "galvanizedZinc"
  | "wetPavement"
  | "brushedMetal"
  | "ceramic"
  | "wood"
  | "meadowClover";

export type SetLookPostPassId =
  | "none"
  | "kodak-2383"
  | "tungsten-500t"
  | "edinburgh-35mm"
  | "engraving-hatch"
  | "painted-valley"
  | "oil-paint"
  | "watercolour"
  | "moebius-ink";

export type CosmicStagePreset = "earth-saturn-rings" | "kerr-black-hole" | "mars-orbit" | "nebula-deep";

export type DioramaArchetype =
  | "tactical-map"
  | "artifact-pedestal"
  | "architectural-relief"
  | "naval-coast"
  | "timeline-zoom";

export type SetRenderHost = "auto" | "aura-app" | "low-level";

export type DemAutoBiome = "temperate" | "alpine" | "desert" | "volcanic" | "mars" | "lunar";

export type DynamicPlanetPreset = "earth" | "mars" | "saturn" | "titan" | "exoplanet";

export interface DynamicSceneInputsSpec {
  /** Real-world USGS 3DEP / GeoTIFF / elevation tile for world.terrainDem (e.g. Normandy, Rome, Olympus Mons). */
  readonly demTile?: {
    readonly source: string;
    readonly locationName?: string;
    readonly boundsMeters?: readonly [number, number];
    readonly verticalExaggeration?: number;
    readonly autoBiome?: DemAutoBiome;
  };
  /** Real-world OpenStreetMap urban block for world.osmCity explainers. */
  readonly osmCity?: {
    readonly source: string;
    readonly locationName?: string;
    readonly buildingHeightScale?: number;
  };
  /** Parametric planet overrides for world.planet. */
  readonly planetParams?: {
    readonly preset?: DynamicPlanetPreset;
    readonly rings?: boolean;
    readonly cloudCoverage?: number;
    readonly nightLights?: boolean;
    readonly axialTiltDeg?: number;
  };
  /** Parametric Kerr/Schwarzschild overrides for world.blackHole. */
  readonly blackHoleParams?: {
    readonly spin?: number;
    readonly inclinationDeg?: number;
    readonly diskTempK?: number;
    readonly warpLines?: boolean;
  };
  /** Topic-specific hero GLB models resolved via aura3d assets resolve / catalog. */
  readonly heroAssets?: readonly {
    readonly id: string;
    readonly query?: string;
    readonly url: string;
    readonly position?: Vec3;
    readonly scale?: number;
  }[];
}

export interface Set641EnhancementSpec {
  readonly templateId: SetTemplate641Id;
  /** Render host selector: "aura-app" uses full createAuraApp (world.* + app.post); "low-level" preserves legacy Renderer; "auto" picks aura-app for broadcast stages / lookPostPass / dynamicInputs. */
  readonly renderHost?: SetRenderHost;
  readonly vsmShadows?: boolean;
  readonly botanicalFoliage?: boolean;
  readonly lushGrass?: boolean;
  readonly crystalWater?: boolean;
  readonly auroraNightSky?: boolean;
  readonly atmosphericVfx?: boolean;
  /** Space stage hero mode (cosmic-stage). */
  readonly cosmicPreset?: CosmicStagePreset;
  /** History diorama archetype (history-diorama) to avoid repetitive daily templates. */
  readonly dioramaArchetype?: DioramaArchetype;
  /** Optional 6.4.1 post-processing film/NPR pass mounted via SceneDirectorRuntime / broadcast-stage-host. */
  readonly lookPostPass?: SetLookPostPassId;
  /** Per-episode real-world DEM/OSM/planet/black-hole/hero-asset overrides preventing Week-1 template fatigue. */
  readonly dynamicInputs?: DynamicSceneInputsSpec;
  readonly seed?: number;
  /** Matched control takes (LR-WP-3): material families the 6.4.1 set builder swaps, e.g. `{ wetPavement: "standard" }`. */
  readonly materialFamilyRemap?: Partial<Record<SetMaterialFamily, SetMaterialFamily>>;
}

/** Dim→full emissive strengths a glow piece ramps between as the world-state advances. */
export interface GlowSpec {
  readonly dim: number;
  readonly full: number;
}

export interface SetPiece {
  readonly id: string;
  readonly geometry: GeometryKind;
  readonly position: Vec3;
  readonly scale: Vec3;
  readonly baseColor: Vec4;
  readonly metallic?: number;
  readonly roughness?: number;
  readonly emissiveColor?: Vec3;
  readonly emissiveStrength?: number;
  /** When present, the world-state drives emissiveStrength from dim→full over the act. */
  readonly glow?: GlowSpec;
  /** Optional z-roll (radians) for tilted props like the broom handle. */
  readonly roll?: number;
  readonly includeInAutoFrame?: boolean;
  /** Optional 6.4.1 PBR material family for rich physical shading in PBR mode. */
  readonly materialFamily?: SetMaterialFamily;
  /** When true and set.enhancement641 is active, scene-player skips this legacy primitive piece. */
  readonly replacedBy641?: boolean;
}

export interface LightSpec {
  readonly id: string;
  readonly kind: "point";
  readonly color: Vec3;
  readonly position: Vec3;
  readonly intensity: number;
  readonly range: number;
}

export interface EnvironmentSpec {
  readonly color: Vec3;
  readonly intensity: number;
  readonly proceduralMap: {
    readonly skyColor: Vec3;
    readonly horizonColor: Vec3;
    readonly groundColor: Vec3;
    readonly specularColor: Vec3;
    readonly intensity: number;
    readonly specularIntensity: number;
  };
  /**
   * Optional real IBL (M3). When present, the player BAKES a 1024×512 equirectangular HDRI
   * from this gradient (sky→horizon→ground + an optional sun disc) and wires it as the
   * engine's `environmentMapTexture` (true image-based lighting for PBR mode), on TOP of the
   * procedural ambient. `intensity`/`specularIntensity` scale the diffuse irradiance and the
   * specular reflection sampled from the baked map. Absent → procedural-map IBL only.
   */
  readonly hdri?: EnvironmentHdriSpec;
}

/** A per-set equirectangular HDRI description the player bakes into a real IBL texture (M3). */
export interface EnvironmentHdriSpec {
  /** Zenith (top of the equirect) colour. */
  readonly skyColor: Vec3;
  /** Colour at the horizon line (equator). */
  readonly horizonColor: Vec3;
  /** Nadir (bottom / ground bounce) colour. */
  readonly groundColor: Vec3;
  /** Optional sun/key disc baked into the sky hemisphere for a directional specular highlight. */
  readonly sun?: {
    readonly color: Vec3;
    /** Brightness multiplier of the sun disc (HDR-ish; >1 is allowed, the bake clamps to 8-bit). */
    readonly intensity: number;
    /** Azimuth around the horizon, radians (0 = +Z behind camera). */
    readonly azimuth: number;
    /** Elevation above the horizon, radians (0 = horizon, π/2 = zenith). */
    readonly elevation: number;
    /** Angular radius of the disc, radians. */
    readonly angularRadius: number;
  };
  /** Diffuse-irradiance scale for the sampled map (engine `environmentMapIntensity`). Default 1. */
  readonly intensity?: number;
  /** Specular-reflection scale for the sampled map (engine `environmentMapSpecularIntensity`). Default 0.4. */
  readonly specularIntensity?: number;
}

export interface SetSpec {
  readonly clearColor: Vec4;
  /** Scale on the studio softbox rig (the directional key/fill/rim come from `lights`). */
  readonly studioLightingScale: number;
  readonly environment: EnvironmentSpec;
  readonly pieces: readonly SetPiece[];
  readonly lights: readonly LightSpec[];
  /**
   * High-fidelity rendering toggles (#12). Default OFF so the standard render
   * path stays stable; the Director or scene tools can opt a document in.
   *  - inShaderCel: non-glow set pieces use the engine's REAL AnimationToonMaterial
   *    (GPU-side banded N·L + Fresnel rim), in addition to the CPU toon post-pass.
   *  - realShadows: enable the studio rig's shadow maps (cast/receive) instead of only
   *    the cheap contact-shadow blobs.
   */
  readonly inShaderCel?: boolean;
  readonly realShadows?: boolean;
  /** Optional Aura3D 6.4.1 procedural environment enhancement spec. */
  readonly enhancement641?: Set641EnhancementSpec;
}

// ---------------------------------------------------------------------------
// Relative timing (P3-WP-4) — resolved by `resolveTimeline` in ./timing
// ---------------------------------------------------------------------------
/** Absolute seconds, or relative to another item's end (`after`) / start (`with`) / a `doc.labels` entry. */
export type TimeRef =
  | number
  | { readonly after: string; readonly offset?: number }
  | { readonly with: string; readonly offset?: number }
  | { readonly label: string; readonly offset?: number };

/** Named eases (engine `timeline.ease`) accepted on camera rails in addition to the legacy three. */
export type RailNamedEase =
  | "power1.in" | "power1.out" | "power1.inOut"
  | "power2.in" | "power2.out" | "power2.inOut"
  | "power3.in" | "power3.out" | "power3.inOut"
  | "power4.in" | "power4.out" | "power4.inOut"
  | "back.out" | "back.inOut" | "elastic.out" | "expo.out" | "expo.inOut" | "sine.inOut"
  | `steps(${number})`
  | `cubic-bezier(${number},${number},${number},${number})`;

// ---------------------------------------------------------------------------
// Shots + camera
// ---------------------------------------------------------------------------
export interface ShotCameraRailSpec {
  readonly from: Vec3;
  readonly to: Vec3;
  readonly lookAtFrom?: Vec3;
  readonly lookAtTo?: Vec3;
  readonly fovFrom?: number;
  readonly fovTo?: number;
  readonly ease?: "linear" | "smoothstep" | "ease-in-out" | RailNamedEase;
}

export interface ShotPortraitCameraSpec {
  readonly presetId?: CameraPresetId;
  readonly cameraSubject?: Vec3;
  readonly fov?: number;
  readonly rail?: ShotCameraRailSpec;
}

export interface ShotSpec {
  readonly shotId: string;
  readonly presetId: CameraPresetId;
  /** Episode-time window (seconds) this shot is on screen. */
  readonly startTime: number;
  readonly endTime: number;
  /** Relative start (P3-WP-4); when present startTime/endTime are derived on resolve. */
  readonly start?: TimeRef;
  /** Shot length used with `start` (defaults to endTime - startTime). */
  readonly durationSec?: number;
  /** World point the camera frames for this shot (auto-framed or directed). */
  readonly cameraSubject: Vec3;
  /** Optional deterministic camera rail (from→to) evaluated over this shot window. */
  readonly cameraRail?: ShotCameraRailSpec;
  /** Independent 9:16 vertical camera framing (never blind center-crop). */
  readonly cameraPortrait?: ShotPortraitCameraSpec;
  /** Hard cuts automatically invoke camera.cut() / TemporalHistory reset. */
  readonly transitionIn?: "cut" | "fade" | "onetake-carry";
  /** Optional documentary chapter title (auto-emits YouTube chapter timestamps). */
  readonly chapterTitle?: string;
  /** The hardest beat, rendered first at final quality as the proof window (ExplainerMotion Part II). */
  readonly proofBeat?: boolean;
}

// ---------------------------------------------------------------------------
// Blocking (per character, per shot waypoint paths) + performance (clip per beat)
// ---------------------------------------------------------------------------
export interface BlockingWaypoint {
  /** Absolute episode time (seconds). */
  readonly time: number;
  readonly position: Vec3;
  readonly yaw: number;
}

export interface ShotBlocking {
  readonly shotId: string;
  /** Clip to play during this beat (resolved against the GLB's real clips by the player). */
  readonly clip: string;
  readonly sweeping?: boolean;
  /** 1+ waypoints; the player lerps position/yaw across them within the shot window. */
  readonly waypoints: readonly BlockingWaypoint[];
  /** Declared contacts (grip, plant, touch) for the contact gate and contact Foley (Part II §II.2.3). */
  readonly contacts?: readonly ContactSpec[];
}

/** Surface material a contact sounds like (contact Foley) — Part II §II.2.3. */
export type ContactMaterial = "wood" | "metal" | "glass" | "cloth" | "paper" | "skin" | "stone" | "water" | "snow" | "grass";

/** What a contact effector touches. */
export type ContactTarget =
  | { readonly kind: "prop"; readonly propId: string; readonly surface?: string }
  | { readonly kind: "ground" }
  | { readonly kind: "character"; readonly characterId: string; readonly bone: string };

/**
 * A declared contact between a character effector and a surface over an episode-clock window
 * (Part II §II.2.3). The contact gate requires the signed gap to stay in [−2, +3] mm with ≤ 5 mm
 * tangential slip across the window (ground stances also ≤ 2 mm vertical drift).
 */
export interface ContactSpec {
  readonly id: string;
  /** `left-hand` | `right-hand` | `left-foot` | `right-foot`, or an exact rig bone name. */
  readonly effector: "left-hand" | "right-hand" | "left-foot" | "right-foot" | (string & {});
  readonly target: ContactTarget;
  /** Seconds, episode clock. */
  readonly window: readonly [number, number];
  readonly material?: ContactMaterial;
  readonly wet?: boolean;
}

export interface CharacterBlocking {
  readonly characterId: string;
  readonly shots: readonly ShotBlocking[];
}

// ---------------------------------------------------------------------------
// Set dressing (prop instances) + world-state
// ---------------------------------------------------------------------------
export interface PropPlacement {
  readonly propId: string;
  readonly position: Vec3;
  readonly scale: number;
  /** |minY| of the prop geometry (pre-scale) so it sits on the ground (y=0). */
  readonly feetOffset: number;
}

export interface WorldStateTrack {
  /** Seconds over which glow pieces ramp dim→full (the dim→sparkle world-state). */
  readonly glowSpanSeconds: number;
}

// ---------------------------------------------------------------------------
// Dialogue (the script — also the AuraVoice contract). Lives IN the document so a
// generated/edited scene carries its own captions/lip-sync, not the Moon Garden's.
// ---------------------------------------------------------------------------
export interface WordTimestamp {
  readonly word: string;
  readonly startTime: number;
  readonly endTime: number;
}

export interface DialogueLine {
  readonly lineId: string;
  readonly speakerId: string;
  readonly text: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly audioFile?: string;
  /** Word-level timestamps from ElevenLabs /with-timestamps or Cartesia Sonic. */
  readonly words?: readonly WordTimestamp[];
  /** Storyboard map: the shots this sentence plays over, in order, and how many words each covers. */
  readonly beats?: readonly { readonly shotId: string; readonly words: number }[];
}

export interface DialogueTrack {
  readonly language: string;
  readonly lines: readonly DialogueLine[];
}

// ---------------------------------------------------------------------------
// Editorial (Remotion 2D hybrid compositor), Broadcast Audio & YouTube Release
// ---------------------------------------------------------------------------
export type EditorialCompositionId =
  | "EpisodeCut"
  | "ShortsVertical"
  | "DocMaster16x9"
  | "Demo30"
  | "Trailer15"
  | "Hero3D12"
  | "Data15"
  | "Portrait12"
  | "Voice20";

export interface EditorialOverlayCard {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  /** Relative start (P3-WP-4); when present startSec/endSec are derived on resolve. */
  readonly start?: TimeRef;
  readonly durationSec?: number;
  readonly kind: BaseOverlayKind | ExplainerOverlayKind;
  readonly headline: string;
  readonly subtext?: string;
  readonly metricValue?: string;
  readonly position?: "top-left" | "top-right" | "bottom-left" | "bottom-center" | "center";
  /** Structured data for explainer overlay kinds (charts, maps, diagrams, terminals…). */
  readonly data?: OverlayDataPayload;
  /** Normalized 0..1 frame-space box overriding `position` (re-flowed into the safe zone). */
  readonly box?: NormalizedBox;
  /** Optional independent 9:16 box (never blind center-crop). */
  readonly portraitBox?: NormalizedBox;
}

export interface EditorialCutawayCard {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  /** Local image path (public-domain NASA/Wikimedia archival or optional editorial still). */
  readonly imagePath: string;
  readonly layout: "pip" | "split" | "full-frame";
  readonly caption?: string;
  readonly sourceCredit?: string;
}

export interface ThumbnailSpec {
  readonly title: string;
  readonly subtitle?: string;
  readonly atSec?: number;
  readonly accentColor?: string;
  /** Up to 5 short hook lines tested by `thumbnail lab`. */
  readonly hooks?: readonly string[];
  /** Up to 3 layout ids tested by `thumbnail lab`. */
  readonly layouts?: readonly ThumbnailLayoutId[];
  /** Also produce a 1080x1920 vertical cover. */
  readonly vertical?: boolean;
}

export interface EditorialSpec {
  readonly composition: EditorialCompositionId;
  readonly fps: 24 | 30 | 60;
  readonly aspectRatios: readonly ("16:9" | "9:16")[];
  readonly brandTitle?: string;
  readonly accentColor?: string;
  readonly burnCaptions?: boolean;
  /** Highlight spoken words one-by-one when DialogueLine.words[] is present. */
  readonly wordHighlightCaptions?: boolean;
  /** Reserve YouTube Shorts right-rail & bottom-bar safe margins in 9:16 compositions. */
  readonly shortsSafeArea?: boolean;
  readonly transitionStyle?: TransitionStyleId;
  /** Caption look (default `word-highlight` when wordHighlightCaptions, else plain). */
  readonly captionPreset?: CaptionPresetId;
  /** Scale punch on the composited plate at `soundEvents[].punch`. */
  readonly beatPunch?: { readonly enabled: boolean; readonly scale?: number; readonly frames?: number };
  /** Style-pack palette overriding editorial COLORS. */
  readonly palette?: StylePalette;
  /** Style-pack typography tokens. */
  readonly typography?: StyleTypography;
  readonly overlays: readonly EditorialOverlayCard[];
  readonly cutaways?: readonly EditorialCutawayCard[];
  readonly thumbnail?: ThumbnailSpec;
  readonly plateSource?: string;
  /** Slop-lint reflex waivers (P3-WP-2): each names the rule, why it is intended, and the evidence. */
  readonly slopWaivers?: readonly SlopWaiver[];
}

/** A justified exception to a waivable (reflex-tier) slop-lint rule (P3-WP-2). */
export interface SlopWaiver {
  readonly rule: string;
  readonly reason: string;
  readonly evidence: string;
}

/** Production-runbook stage ids (P3-WP-11; mirrored by `src/runbook.ts`). */
export type RunbookStageId = "brief" | "storyboard" | "proof" | "render" | "compose" | "review" | "publish";

/** Persisted runbook progress (P3-WP-11): stages the pipeline has marked complete. */
export interface RunbookState {
  readonly completed: readonly RunbookStageId[];
  /** ISO time of the last stage update. */
  readonly updatedAt?: string;
  /** Free-form note per stage (e.g. which artifact satisfied it). */
  readonly notes?: Readonly<Partial<Record<RunbookStageId, string>>>;
}

export interface BroadcastAudioSpec {
  readonly voiceProvider: "elevenlabs" | "cartesia";
  readonly voiceId: string;
  readonly modelId?: string;
  /** Path or stem ID for Eleven Music background bed (reusable channel stems preferred). */
  readonly musicBedId?: string;
  readonly musicPrompt?: string;
  readonly targetLufs?: number;
  readonly truePeakDbtp?: number;
  readonly duckAttackMs?: number;
  readonly duckReleaseMs?: number;
  /** $0 procedural score bed used when no musicBedId / Prism music is unavailable / previs. */
  readonly proceduralBed?: ScoreBedId;
  /** Procedural Foley bus settings (`soundEvents`). */
  readonly foley?: { readonly auto: boolean; readonly busGainDb?: number; readonly duckUnderSpeechDb?: number };
}

export interface YouTubeReleaseSpec {
  readonly format: "short" | "long-form";
  readonly title: string;
  readonly description: string;
  readonly tags: readonly string[];
  readonly categoryId?: string;
  readonly madeForKids?: boolean;
  readonly containsSyntheticMedia?: boolean;
  readonly privacyStatus?: "unlisted" | "private" | "public";
  readonly publishAt?: string;
}

export interface Aura3DPlateManifest {
  readonly schema: "aura3d.plate-manifest/1.1";
  readonly engineVersion: string;
  readonly backend: "webgpu" | "webgl2";
  readonly glRenderer: string;
  readonly realGpuVerified: boolean;
  readonly dpr: number;
  readonly frameStride: number;
  readonly aspect: "16:9" | "9:16";
  readonly alphaMode?: "opaque" | "premultiplied";
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly frameCount: number;
  readonly videoWebm?: string;
  readonly videoMp4: string;
  readonly framePattern?: string;
  readonly stills: {
    readonly first: string;
    readonly dialogue: string;
    readonly action: string;
    readonly final: string;
  };
  readonly captionsVtt: string;
  readonly captionsSrt: string;
  readonly dialogue: readonly {
    readonly id: string;
    readonly speaker: string;
    readonly text: string;
    readonly startSec: number;
    readonly endSec: number;
    readonly words?: readonly WordTimestamp[];
  }[];
  readonly shots: readonly {
    readonly shotId: string;
    readonly startSec: number;
    readonly endSec: number;
    readonly chapterTitle?: string;
  }[];
  readonly audioOwnedBy: "auravoice" | "prism";
  readonly engineTts: false;
  /** Relative path (from the manifest dir) to projected 3D label boxes for readcheck. */
  readonly labelBoxesPath?: string;
  /** Relative path (from the manifest dir) to per-frame bone + contact-target samples (`aura3d.rig-samples/1.0`). */
  readonly rigSamplesPath?: string;
  /** LR-WP-8 temporal shutter sampling; absent when every frame was a single sample. */
  readonly temporalShutter?: {
    readonly shutterDeg: number;
    readonly subframes: "auto" | number;
    readonly maxSubframesUsed: number;
    readonly accumulationSpace: "linear-hdr" | "display";
    readonly warnings: readonly string[];
  };
  /** LR-WP-3: set on a matched control take (`render-live --control`): the recipe's control.overrides were applied. */
  readonly control?: {
    readonly recipeId: string;
    readonly applied: true;
    readonly overrides: Readonly<Record<string, unknown>>;
    readonly changes: readonly string[];
    readonly notes: readonly string[];
  };
  /** Set by `scene render --skip-proof`: the full render ran without a matching `scene proof` (QC advisory). */
  readonly proofSkipped?: boolean;
}


// ---------------------------------------------------------------------------
// ExplainerMotion (style packs, explainer overlays, Foley, 3D explainer beats)
// ---------------------------------------------------------------------------
export type StylePackCategory =
  | "product" | "shorts" | "science" | "documentary" | "history" | "data" | "engineering" | "storybook";

export type CaptionPresetId =
  | "word-highlight" | "cinema-yellow" | "bold-box" | "karaoke-pop" | "editorial-serif"
  | "typewriter" | "outline-impact" | "lower-ticker";

export type TransitionStyleId =
  | "onetake-carry" | "cut" | "cross-dissolve"
  | "flash" | "whip-pan" | "paper-tear" | "ink-wipe" | "glitch" | "iris" | "push-slide";

export type ScoreBedId =
  | "editorial_pulse" | "minimal_pad" | "cyber_grid" | "docu_drone" | "bento_warm" | "finance_drive"
  | "cosmic_drift" | "archive_strings";

export type FoleySfxId =
  | "whoosh" | "pop" | "click" | "keystroke" | "marker" | "riser" | "sub_drop" | "chime"
  | "radar_ping" | "paper_flip" | "data_tick" | "glitch" | "shutter" | "stamp" | "impact_thud" | "swell_reverse"
  // Contact SFX, listed literally (not via ContactSfxId) so tools/style-packs/sync.mjs sees them.
  | "footstep" | "scuff" | "toe_off" | "grip_take" | "grip_release" | "cloth_brush";

/** Contact-driven Foley SFX (Part II LR-WP-7), synthesized from {@link ContactSoundParams}. */
export type ContactSfxId = "footstep" | "scuff" | "toe_off" | "grip_take" | "grip_release" | "cloth_brush";

/** Synthesis parameters of a `source: "contact"` sound event (derived from rig samples by `foley contact`). */
export interface ContactSoundParams {
  /** `ContactSpec.id` this sound belongs to. */
  readonly contactId: string;
  readonly characterId: string;
  readonly phase: "onset" | "slip" | "release";
  readonly effector: "hand" | "foot" | "bone";
  readonly material: ContactMaterial;
  readonly wet?: boolean;
  /** 0..1 from approach (or slip / separation) speed and the body mass estimate. */
  readonly intensity: number;
}

export type FoleyTrigger =
  | "shot-cut" | "chapter" | "overlay:title" | "overlay:metric" | "overlay:counter" | "overlay:stamp"
  | "overlay:highlighter" | "overlay:map-route" | "overlay:map-pin" | "overlay:window-terminal"
  | "overlay:bar-chart" | "overlay:line-chart" | "overlay:strike" | "explainer3d:enter" | "punch";

export interface SoundEvent {
  readonly id: string;
  /** Seconds on the episode clock. */
  readonly t: number;
  /** Relative time (P3-WP-4); when present `t` is derived on resolve. */
  readonly at?: TimeRef;
  readonly sfx: FoleySfxId;
  /** Linear 0..1 (defaults per SFX table). */
  readonly gain?: number;
  /** -1..1 stereo pan. */
  readonly pan?: number;
  readonly seed?: number;
  /** Also drives the editorial beat punch. */
  readonly punch?: boolean;
  readonly source: "manual" | "auto" | "storyboard" | "contact";
  /** `source: "contact"` only: parameters the contact SFX are synthesized from. */
  readonly contact?: ContactSoundParams;
}

export type BaseOverlayKind = "title" | "chapter" | "lower-third" | "date-stamp" | "callout" | "metric" | "end-card";

export type ExplainerOverlayKind =
  | "line-chart" | "bar-chart" | "bar-race" | "donut" | "counter" | "compare-split"
  | "map-route" | "map-pin" | "flow" | "iso-stack" | "timeline"
  | "highlighter" | "stamp" | "strike" | "quote" | "receipt"
  | "window-terminal" | "sketch-circle" | "red-yarn" | "polaroid" | "halftone-panel";

export const EXPLAINER_OVERLAY_KINDS: readonly ExplainerOverlayKind[] = [
  "line-chart", "bar-chart", "bar-race", "donut", "counter", "compare-split",
  "map-route", "map-pin", "flow", "iso-stack", "timeline",
  "highlighter", "stamp", "strike", "quote", "receipt",
  "window-terminal", "sketch-circle", "red-yarn", "polaroid", "halftone-panel"
];

export const BASE_OVERLAY_KINDS: readonly BaseOverlayKind[] = [
  "title", "chapter", "lower-third", "date-stamp", "callout", "metric", "end-card"
];

export interface NormalizedBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

export type OverlayDataPayload =
  | { readonly type: "series"; readonly labels: readonly string[]; readonly values: readonly number[]; readonly unit?: string; readonly highlightIndex?: number }
  | { readonly type: "multi-series"; readonly labels: readonly string[]; readonly series: readonly { readonly name: string; readonly values: readonly number[]; readonly color?: string }[] }
  | { readonly type: "segments"; readonly segments: readonly { readonly label: string; readonly value: number; readonly color?: string }[] }
  | { readonly type: "counter"; readonly from: number; readonly to: number; readonly prefix?: string; readonly suffix?: string; readonly decimals?: number; /** Episode time the count lands (set when the narration says the figure). */ readonly landSec?: number }
  | { readonly type: "geo"; readonly points: readonly { readonly id: string; readonly label?: string; readonly lon: number; readonly lat: number }[]; readonly routes?: readonly { readonly from: string; readonly to: string }[]; readonly focus?: { readonly lon: number; readonly lat: number; readonly zoom: number } }
  | { readonly type: "graph"; readonly nodes: readonly { readonly id: string; readonly label: string }[]; readonly edges: readonly { readonly from: string; readonly to: string; readonly label?: string }[] }
  | { readonly type: "layers"; readonly layers: readonly { readonly label: string; readonly color?: string }[] }
  | { readonly type: "events"; readonly events: readonly { readonly at: string; readonly label: string }[] }
  | { readonly type: "lines"; readonly lines: readonly string[]; readonly prompt?: string }
  | { readonly type: "compare"; readonly left: { readonly label: string; readonly value?: string }; readonly right: { readonly label: string; readonly value?: string } }
  | { readonly type: "image"; readonly imagePath: string; readonly sourceCredit?: string };

export type OverlayDataType = OverlayDataPayload["type"];

/** Which `data.type` each explainer overlay kind accepts (undefined data is always allowed). */
export const EXPLAINER_KIND_DATA_TYPES: Readonly<Record<ExplainerOverlayKind, readonly OverlayDataType[]>> = {
  "line-chart": ["series", "multi-series"],
  "bar-chart": ["series", "multi-series"],
  "bar-race": ["multi-series"],
  donut: ["segments"],
  counter: ["counter"],
  "compare-split": ["compare"],
  "map-route": ["geo"],
  "map-pin": ["geo"],
  flow: ["graph"],
  "iso-stack": ["layers"],
  timeline: ["events"],
  highlighter: [],
  stamp: [],
  strike: ["compare"],
  quote: ["lines"],
  receipt: ["lines", "segments"],
  "window-terminal": ["lines"],
  "sketch-circle": [],
  "red-yarn": ["graph"],
  polaroid: ["image"],
  "halftone-panel": ["image"]
};

export type FontToken =
  | "display-grotesk" | "editorial-serif" | "serif-italic" | "mono" | "rounded" | "condensed-impact" | "handwritten";

export interface StylePalette {
  readonly ink: string;
  readonly paper: string;
  readonly accent: string;
  readonly accent2?: string;
  readonly shadow?: string;
  readonly extra?: readonly string[];
}

export interface StyleTypography {
  readonly display: FontToken;
  readonly body: FontToken;
  readonly label?: FontToken;
  readonly typeBudgetPerBeat: 1 | 2 | 3;
}

export type ThumbnailLayoutId =
  | "big-number-left" | "subject-right-text-left" | "split-contrast" | "center-hook"
  | "corner-stamp" | "arrow-reveal" | "no-text";

export type Explainer3DKind =
  | "globe-arcs" | "data-columns" | "cutaway" | "exploded-view" | "scale-stack"
  | "chain-reaction" | "monument-type" | "label-leaders" | "terrain-route";

export const EXPLAINER_3D_KINDS: readonly Explainer3DKind[] = [
  "globe-arcs", "data-columns", "cutaway", "exploded-view", "scale-stack",
  "chain-reaction", "monument-type", "label-leaders", "terrain-route"
];

export type Explainer3DParams =
  | { readonly kind: "globe-arcs"; readonly planet: DynamicPlanetPreset; readonly arcs: readonly { readonly fromLonLat: readonly [number, number]; readonly toLonLat: readonly [number, number]; readonly color?: string; readonly altitude?: number }[]; readonly pins?: readonly { readonly lonLat: readonly [number, number]; readonly label: string }[]; readonly cameraOrbitDeg?: number }
  | { readonly kind: "data-columns"; readonly dataset: readonly (readonly number[])[]; readonly rowLabels?: readonly string[]; readonly colLabels?: readonly string[]; readonly theme?: "dark-analytics" | "light-analytics" | "neon-analytics"; readonly growSec?: number }
  | { readonly kind: "cutaway"; readonly assetKey: string; readonly plane: { readonly normal: Vec3; readonly fromOffset: number; readonly toOffset: number }; readonly capColor?: string }
  | { readonly kind: "exploded-view"; readonly assetKey: string; readonly axis: Vec3; readonly maxSpread: number; readonly partOrder?: readonly string[]; readonly labels?: readonly { readonly part: string; readonly label: string }[] }
  | { readonly kind: "scale-stack"; readonly unitAssetKey?: string; readonly unitSize: Vec3; readonly count: number; readonly layout: "tower" | "grid" | "pile"; readonly referenceAssetKey?: string }
  | { readonly kind: "chain-reaction"; readonly pieces: number; readonly path: "line" | "arc" | "spiral"; readonly spacing: number; readonly pieceSize: Vec3; readonly triggerAtSec: number }
  | { readonly kind: "monument-type"; readonly text: string; readonly depth: number; readonly material?: "concrete" | "brass" | "marble" | "neon"; readonly riseSec?: number }
  | { readonly kind: "label-leaders"; readonly anchors: readonly { readonly worldPos: Vec3; readonly text: string; readonly side?: "left" | "right" | "auto" }[] }
  | { readonly kind: "terrain-route"; readonly demTile?: string; readonly route: readonly (readonly [number, number])[]; readonly lineColor?: string; readonly flyover?: boolean };

export interface Explainer3DBeat {
  readonly id: string;
  readonly kind: Explainer3DKind;
  readonly startSec: number;
  readonly endSec: number;
  /** Relative start (P3-WP-4); when present startSec/endSec are derived on resolve. */
  readonly start?: TimeRef;
  readonly durationSec?: number;
  /** World-space origin of the rig. */
  readonly anchor?: Vec3;
  readonly seed?: number;
  readonly params: Explainer3DParams;
}

export interface SourcePayload {
  readonly kind: "github" | "local" | "url";
  readonly name: string;
  readonly tagline: string;
  readonly url?: string;
  readonly stars?: number;
  readonly language?: string;
  readonly license?: string;
  readonly installCommand?: string;
  /** Up to 5 feature lines (README H2/H3 or bullets). */
  readonly features: readonly string[];
  readonly ogImagePath?: string;
  readonly fetchedAt: string;
}

const BCP47_RE = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/;

/** Additive ExplainerMotion checks (overlay payloads, sound events, 3D beats, locale). */
export function validateExplainerMotionFields(doc: EpisodeDocument): string[] {
  const errors: string[] = [];
  const explainerKinds = new Set<string>(EXPLAINER_OVERLAY_KINDS);
  for (const card of doc.editorial?.overlays ?? []) {
    if (card.data && explainerKinds.has(card.kind)) {
      const allowed = EXPLAINER_KIND_DATA_TYPES[card.kind as ExplainerOverlayKind];
      if (!allowed.includes(card.data.type)) {
        errors.push(`overlay ${card.id}: kind ${card.kind} does not accept data.type ${card.data.type} (allowed: ${allowed.join(", ") || "none"})`);
      }
    }
    for (const b of [card.box, card.portraitBox]) {
      if (b && [b.x, b.y, b.w, b.h].some((v) => !Number.isFinite(v) || v < 0 || v > 1)) {
        errors.push(`overlay ${card.id}: box values must be within 0..1`);
      }
    }
  }
  for (const ev of doc.soundEvents ?? []) {
    if (!(ev.t >= 0 && ev.t <= doc.duration)) errors.push(`sound event ${ev.id}: t=${ev.t} outside [0, ${doc.duration}]`);
  }
  const beats = doc.explainer3d ?? [];
  for (const beat of beats) {
    if (beat.params.kind !== beat.kind) errors.push(`explainer3d ${beat.id}: params.kind ${beat.params.kind} != kind ${beat.kind}`);
    if (!(beat.startSec >= 0 && beat.endSec <= doc.duration + 1e-6 && beat.endSec > beat.startSec)) {
      errors.push(`explainer3d ${beat.id}: window [${beat.startSec}, ${beat.endSec}] outside episode duration ${doc.duration}`);
    }
  }
  for (let i = 0; i < beats.length; i += 1) {
    for (let j = i + 1; j < beats.length; j += 1) {
      const a = beats[i]!;
      const b = beats[j]!;
      if (a.kind === b.kind && a.startSec < b.endSec && b.startSec < a.endSec) {
        errors.push(`explainer3d ${a.id} and ${b.id}: overlapping ${a.kind} beats`);
      }
    }
  }
  if (doc.locale !== undefined && !BCP47_RE.test(doc.locale)) errors.push(`locale "${doc.locale}" is not a BCP-47 tag`);
  return errors;
}

// ---------------------------------------------------------------------------
// Speech timing model (Phase C1). Captions must show only while a line would be
// SPOKEN — not on a fixed window — so the duration is estimated from the text.
// ---------------------------------------------------------------------------
/** Conversational speaking rate (words per minute). 165 wpm is a natural mid-pace. */
export const SPEECH_WPM = 165;
/** Extra dwell for a soft pause (`,` `;` `:`). */
const PAUSE_SOFT = 0.25;
/** Extra dwell for a sentence end (`.` `!` `?`). */
const PAUSE_HARD = 0.4;
/** Floor so short interjections ("Hi!") still read; cap so one line can't run away. */
const DURATION_FLOOR = 0.9;
const DURATION_CAP = 22;

/**
 * Estimate how long `text` would take to speak, in seconds. Model:
 *   words / SPEECH_WPM (→ seconds) + punctuation pauses (soft/hard) clamped to a
 *   short-interjection floor and a sane upper cap. Deterministic + monotonic in word
 *   count (more words never shortens the estimate), so it drives caption windows,
 *   document retiming and the viseme cadence consistently.
 */
export function estimateSpeechDuration(text: string): number {
  const trimmed = (text ?? "").trim();
  if (trimmed.length === 0) return DURATION_FLOOR;
  const words = trimmed.split(/\s+/).filter(Boolean).length;
  const speaking = (words / SPEECH_WPM) * 60;
  const soft = (trimmed.match(/[,;:]/g) ?? []).length * PAUSE_SOFT;
  const hard = (trimmed.match(/[.!?]/g) ?? []).length * PAUSE_HARD;
  const raw = speaking + soft + hard;
  return Math.min(DURATION_CAP, Math.max(DURATION_FLOOR, raw));
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------
export interface EpisodeDocument {
  readonly id: string;
  readonly duration: number;
  readonly assets: {
    readonly characters: readonly CharacterAsset[];
    readonly props: readonly PropAsset[];
  };
  readonly set: SetSpec;
  /** Area characters + props must stay within (used by the Director + coherence gate). */
  readonly walkableBounds?: { readonly min: Vec3; readonly max: Vec3 };
  readonly shots: readonly ShotSpec[];
  readonly blocking: readonly CharacterBlocking[];
  readonly setDressing: readonly PropPlacement[];
  readonly worldState: WorldStateTrack;
  /** The script + captions + lip-sync source — the AuraVoice contract for THIS scene. */
  readonly dialogue?: DialogueTrack;
  /** Optional Remotion 2D hybrid broadcast editorial specification. */
  readonly editorial?: EditorialSpec;
  /** Optional Kiro Prism Audio-First master clock & broadcast mix specification. */
  readonly audioMaster?: BroadcastAudioSpec;
  /** Optional YouTube Data API v3 release & disclosure metadata. */
  readonly youtube?: YouTubeReleaseSpec;
  /** Applied ExplainerMotion style pack id (`style-packs/<id>.json`). */
  readonly stylePackId?: string;
  /** Applied look recipe id (a style pack's `recipe.id` or a standalone `aura3d looks` recipe). */
  readonly lookRecipeId?: string;
  /** Procedural Foley events on the episode clock. */
  readonly soundEvents?: readonly SoundEvent[];
  /** Aura3D-native 3D explainer beats mounted by the broadcast stage host. */
  readonly explainer3d?: readonly Explainer3DBeat[];
  /** BCP-47 locale of dialogue/overlay text (default "en"). */
  readonly locale?: string;
  /** Source metadata from `new --from-repo`. */
  readonly sourcePayload?: SourcePayload;
  /** Named episode times referenced by `{ label }` TimeRefs (P3-WP-4). */
  readonly labels?: Readonly<Record<string, number>>;
  /** Production runbook progress (P3-WP-11). */
  readonly runbookState?: RunbookState;
  /** Spend cap (USD) for paid provider calls on this episode (P3-WP-9). */
  readonly episodeBudgetUsd?: number;
}

// ---------------------------------------------------------------------------
// Deterministic sampling — the generic player calls only these.
// ---------------------------------------------------------------------------
function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/** Smoothstep eased 0..1 (matches the original setGardenGlow curve). */
function smoothstep(x: number): number {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

/** The shot on screen at episode time `t`. */
export function shotAtTime(doc: EpisodeDocument, t: number): ShotSpec {
  let chosen = doc.shots[0]!;
  for (const shot of doc.shots) {
    if (t >= shot.startTime) chosen = shot;
  }
  return chosen;
}

export interface SampledBlocking {
  readonly position: Vec3;
  readonly yaw: number;
  readonly clip: string;
  readonly sweeping: boolean;
  /** True when the character is translating between distinct waypoints (→ walk clip). */
  readonly moving: boolean;
}

/**
 * Sample a character's blocking at episode time `t`: find the active shot's blocking,
 * then lerp position/yaw across its waypoints by time. Single-waypoint beats hold a
 * static mark (the original staging behaviour); multi-waypoint beats traverse.
 */
export function sampleBlocking(
  doc: EpisodeDocument,
  characterId: string,
  t: number,
  fallback: { readonly position: Vec3; readonly yaw: number; readonly clip: string }
): SampledBlocking {
  const shot = shotAtTime(doc, t);
  const charBlocking = doc.blocking.find((b) => b.characterId === characterId);
  const beat = charBlocking?.shots.find((s) => s.shotId === shot.shotId);
  if (!beat || beat.waypoints.length === 0) {
    return { position: fallback.position, yaw: fallback.yaw, clip: fallback.clip, sweeping: false, moving: false };
  }
  const wps = beat.waypoints;
  if (wps.length === 1) {
    return { position: wps[0]!.position, yaw: wps[0]!.yaw, clip: beat.clip, sweeping: Boolean(beat.sweeping), moving: false };
  }
  // Find the waypoint segment containing t.
  let a = wps[0]!;
  let b = wps[wps.length - 1]!;
  for (let i = 0; i < wps.length - 1; i += 1) {
    if (t >= wps[i]!.time && t <= wps[i + 1]!.time) {
      a = wps[i]!;
      b = wps[i + 1]!;
      break;
    }
  }
  const span = Math.max(1e-3, b.time - a.time);
  const f = clamp01((t - a.time) / span);
  const lerp = (x: number, y: number): number => x + (y - x) * f;
  // VELOCITY-gated, not displacement-gated: a character that drifts a tiny distance over a long
  // time (e.g. 0.7m across an 8s shot = 0.09 m/s) is effectively STANDING — playing a full walk
  // leg-cycle there reads as "walking in place while standing still". Only a real translation
  // SPEED counts as moving. (≈0.35 m/s ≈ a slow amble; below it the character performs/idles.)
  const WALK_MIN_SPEED = 0.35; // metres/second
  const segmentDistance = Math.hypot(b.position[0] - a.position[0], b.position[2] - a.position[2]);
  const speed = segmentDistance / span;
  const moved = speed >= WALK_MIN_SPEED && f > 0 && f < 1;
  return {
    position: [lerp(a.position[0], b.position[0]), lerp(a.position[1], b.position[1]), lerp(a.position[2], b.position[2])],
    yaw: lerp(a.yaw, b.yaw),
    clip: beat.clip,
    sweeping: Boolean(beat.sweeping),
    moving: moved
  };
}

/** Eased dim→sparkle world-state at episode time `t` (0 = dim, 1 = full twinkle). */
export function sampleWorldStateGlow(doc: EpisodeDocument, t: number): number {
  return smoothstep(t / Math.max(1e-3, doc.worldState.glowSpanSeconds));
}

/** The active caption at episode time `t`, from the document's dialogue. */
export function sampleCaption(doc: EpisodeDocument, t: number): { text: string; speakerId: string; lineId: string } {
  const line = doc.dialogue?.lines.find((l) => t >= l.startTime && t < l.endTime);
  return line ? { text: line.text, speakerId: line.speakerId, lineId: line.lineId } : { text: "", speakerId: "", lineId: "" };
}

/**
 * Lip-sync mouth-openness for `speakerId` at `t`, derived deterministically from the
 * document's dialogue (a speaking mouth pulse). Drives the GLB mouth morph for rigs that
 * have one; 0 when the speaker isn't talking. (The full per-phoneme viseme track is
 * AuraVoice's; this is the engine-side fallback driver.)
 */
export function sampleVisemeOpenness(doc: EpisodeDocument, t: number, speakerId: string): { mouthOpenness: number; visemeId: string } {
  const line = doc.dialogue?.lines.find((l) => l.speakerId === speakerId && t >= l.startTime && t < l.endTime);
  if (!line) return { mouthOpenness: 0, visemeId: "sil" };
  const open = Math.max(0, 0.5 + 0.32 * Math.sin((t - line.startTime) * 9));
  return { mouthOpenness: open, visemeId: open > 0.4 ? "ah" : "m" };
}

// ---------------------------------------------------------------------------
// Validation (minimal; extended by the animation-episode-validator).
// ---------------------------------------------------------------------------
export interface DocumentValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

export function validateEpisodeDocumentShape(input: EpisodeDocument): DocumentValidationResult {
  // Relative timing (P3-WP-4): validate the resolved copy and surface resolver errors.
  const timing = resolveTimeline(input);
  const doc = timing.doc;
  const errors: string[] = [...timing.errors];
  if (doc.duration <= 0) errors.push("duration must be > 0");
  if (doc.shots.length === 0) errors.push("at least one shot is required");
  // NOTE: an empty cast is a VALID skeleton (a fresh prompt-built scene before `cast add`
  // resolves real characters). The coherence validator surfaces it as a warning, not a hard
  // error, so the skeleton persists + renders a set while the directing agent adds the cast.
  // Shots cover the timeline contiguously from 0.
  const sorted = [...doc.shots].sort((x, y) => x.startTime - y.startTime);
  if (sorted[0] && sorted[0].startTime !== 0) errors.push("shots must start at t=0");
  for (let i = 0; i < sorted.length - 1; i += 1) {
    if (Math.abs(sorted[i]!.endTime - sorted[i + 1]!.startTime) > 1e-6) {
      errors.push(`shot gap/overlap between ${sorted[i]!.shotId} and ${sorted[i + 1]!.shotId}`);
    }
  }
  // Blocking references real characters/shots.
  const charIds = new Set(doc.assets.characters.map((c) => c.id));
  const shotIds = new Set(doc.shots.map((s) => s.shotId));
  for (const b of doc.blocking) {
    if (!charIds.has(b.characterId)) errors.push(`blocking references unknown character ${b.characterId}`);
    for (const s of b.shots) if (!shotIds.has(s.shotId)) errors.push(`blocking references unknown shot ${s.shotId}`);
  }
  // Set dressing references real props.
  const propIds = new Set(doc.assets.props.map((p) => p.id));
  for (const d of doc.setDressing) {
    if (!propIds.has(d.propId)) errors.push(`set dressing references unknown prop ${d.propId}`);
  }
  errors.push(...validateExplainerMotionFields(doc));
  return { ok: errors.length === 0, errors };
}

/** One-line-per-fact summary of a document (for CLI output / agent grounding). */
export function summarizeDocument(doc: EpisodeDocument): string {
  return [
    `id=${doc.id} duration=${doc.duration}s`,
    `cast: ${doc.assets.characters.map((c) => c.id).join(", ")}`,
    `shots: ${doc.shots.map((s) => `${s.shotId}[${s.startTime}-${s.endTime}] ${s.presetId}`).join(", ")}`,
    `props placed: ${doc.setDressing.length}`,
    doc.walkableBounds
      ? `walkable: x[${doc.walkableBounds.min[0]}..${doc.walkableBounds.max[0]}] z[${doc.walkableBounds.min[2]}..${doc.walkableBounds.max[2]}]`
      : "walkable: (unbounded)"
  ].join("\n");
}
