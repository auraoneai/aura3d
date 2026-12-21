/**
 * UI-side view model for the Animation Studio shell.
 *
 * The single source of truth is the REAL runtime EpisodeDocument fetched from
 * `GET /api/document`; it is mapped into the types below by `mapDocument.ts`.
 * There is no seed / fixture — when no document exists the UI renders empty.
 */

import type { CharacterFidelity, SceneFidelity } from "./fidelity";

export type SelectionType = "shot" | "cast" | "set" | "prop";
export type ViewMode = "Render" | "Wireframe" | "Storyboard" | "Editorial";
export type ComposerMode = "Prompt" | "Command";
export type IconName = string;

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

export type SetRenderHost = "auto" | "aura-app" | "low-level";

export type CosmicStagePreset = "earth-saturn-rings" | "kerr-black-hole" | "mars-orbit" | "nebula-deep";

export type DioramaArchetype =
  | "tactical-map"
  | "artifact-pedestal"
  | "architectural-relief"
  | "naval-coast"
  | "timeline-zoom";

export type EditorialCompositionId =
  | "ShortsVertical"
  | "DocMaster16x9"
  | "EpisodeCut"
  | "Demo30"
  | "Trailer15"
  | "Hero3D12"
  | "Data15"
  | "Portrait12"
  | "Voice20";

export type EditorialAspectRatio = "16:9" | "9:16";
export type EditorialRatioTarget = EditorialAspectRatio | "both";

export interface EditorialOverlayCard {
  id: string;
  startSec: number;
  endSec: number;
  kind: "title" | "chapter" | "lower-third" | "date-stamp" | "callout" | "metric" | "end-card";
  headline: string;
  subtext?: string;
  metricValue?: string;
  position?: "top-left" | "top-right" | "bottom-left" | "bottom-center" | "center";
}

export interface EditorialCutawayCard {
  id: string;
  startSec: number;
  endSec: number;
  imagePath: string;
  layout: "pip" | "split" | "full-frame";
  caption?: string;
  sourceCredit?: string;
}

export interface ThumbnailSpec {
  title: string;
  subtitle?: string;
  atSec?: number;
  accentColor?: string;
}

export interface EditorialSpec {
  composition: EditorialCompositionId;
  fps: 24 | 30 | 60;
  aspectRatios: EditorialAspectRatio[];
  brandTitle?: string;
  accentColor?: string;
  burnCaptions?: boolean;
  wordHighlightCaptions?: boolean;
  shortsSafeArea?: boolean;
  transitionStyle?: "onetake-carry" | "cut" | "cross-dissolve";
  overlays: EditorialOverlayCard[];
  cutaways?: EditorialCutawayCard[];
  thumbnail?: ThumbnailSpec;
  plateSource?: string;
}

export interface BroadcastAudioSpec {
  voiceProvider: "elevenlabs" | "cartesia";
  voiceId: string;
  modelId?: string;
  musicBedId?: string;
  musicPrompt?: string;
  targetLufs?: number;
  truePeakDbtp?: number;
  duckAttackMs?: number;
  duckReleaseMs?: number;
}

export interface YouTubeReleaseSpec {
  format: "short" | "long-form";
  title: string;
  description: string;
  tags: string[];
  categoryId?: string;
  madeForKids?: boolean;
  containsSyntheticMedia?: boolean;
  privacyStatus?: "unlisted" | "private" | "public";
  publishAt?: string;
}

export interface SetLookSummary {
  templateId: SetTemplate641Id;
  style: "toon" | "pbr";
  renderHost: SetRenderHost;
  lookPostPass: SetLookPostPassId;
  cosmicPreset?: CosmicStagePreset;
  dioramaArchetype?: DioramaArchetype;
  vsmShadows: boolean;
  botanicalFoliage: boolean;
  crystalWater: boolean;
  auroraNightSky: boolean;
}

export interface PlateManifestInfo {
  schema?: string;
  engineVersion?: string;
  backend?: "webgpu" | "webgl2";
  glRenderer?: string;
  realGpuVerified?: boolean;
  dpr?: number;
  frameStride?: number;
  aspect?: EditorialAspectRatio;
  fps?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  frameCount?: number;
  videoMp4?: string;
  videoWebm?: string;
}

export interface BroadcastQcGateInfo {
  passed: boolean;
  skipped?: boolean;
  reason?: string;
  integratedLufs?: number;
  truePeakDbtp?: number;
  minHammingDistance?: number;
  maxHammingDistance?: number;
  glRenderer?: string;
  driftSec?: number;
  maxGeneralFlashesPerSec?: number;
  issueCount?: number;
  [key: string]: unknown;
}

export interface BroadcastQcReport {
  schema?: string;
  episodeId?: string | null;
  checkedAt?: string;
  videoPath?: string;
  passed: boolean;
  gates: {
    ffprobeStream: BroadcastQcGateInfo;
    realGpuProvenance: BroadcastQcGateInfo;
    dHashMotionDelta: BroadcastQcGateInfo;
    audioLoudness: BroadcastQcGateInfo;
    avSync: BroadcastQcGateInfo;
    flashSafetyWcag: BroadcastQcGateInfo;
    paidTierRights: BroadcastQcGateInfo;
    captionsAndVariety: BroadcastQcGateInfo;
    /** Gate 9 (aura3d.broadcast-qc/1.1): readcheck text safety. Absent on 1.0 reports. */
    textSafety?: BroadcastQcGateInfo;
    /** Gate 10 (aura3d.broadcast-qc/1.2): slop lint (floor / unwaived reflex findings fail). */
    slopLint?: BroadcastQcGateInfo & {
      floor?: number;
      reflexUnwaived?: number;
      finish?: number;
      waived?: readonly string[];
      houseStyle?: boolean;
      findings?: ReadonlyArray<{ rule: string; tier: "floor" | "reflex" | "finish"; t?: number; overlayId?: string; message: string; waived?: boolean }>;
    };
    /** Gate 11 (aura3d.broadcast-qc/1.2): slideshow risk (advisory in preview). */
    slideshowRisk?: BroadcastQcGateInfo & {
      advisory?: boolean;
      risky?: boolean;
      flaggedFraction?: number;
      flaggedShots?: readonly string[];
    };
  };
  /** Non-gating per-episode spend summary (aura3d.broadcast-qc/1.2). */
  cost?: { totalUsd: number; byRoute: Record<string, number>; entries?: number; estimatedUsd?: number; ledgerPath?: string };
  /** Non-blocking pacing advisories (RL001–RL012). */
  advisories?: ReadonlyArray<{ code: string; severity: "info" | "warn"; t?: number; shotId?: string; message: string; fix?: string }>;
}

export interface BeatSheetSummary {
  episodeId?: string;
  dryRun?: boolean;
  totalDurationSec?: number;
  totalCharacters?: number;
  estimatedCostUsd?: number;
  provenance?: {
    provider?: string;
    tier?: string;
    paidTierVerified?: boolean;
  };
}

export interface EditorialOutputs {
  mp416x9?: string;
  mp49x16?: string;
  masterMp4?: string;
  thumbnailPng?: string;
}

export interface EditorialStateResponse {
  editorial: EditorialSpec | null;
  audioMaster: BroadcastAudioSpec | null;
  youtube: YouTubeReleaseSpec | null;
  plateManifest16x9: PlateManifestInfo | null;
  plateManifest9x16: PlateManifestInfo | null;
  qcReport: BroadcastQcReport | null;
  beatSheet?: BeatSheetSummary | null;
  outputs: EditorialOutputs;
}

export type BroadcastStepId =
  | "audio-sync"
  | "repace"
  | "mix"
  | "qc"
  | "thumbnail"
  | "publish-dry-run";

export interface Selection {
  type: SelectionType;
  id: string;
}

/**
 * Where a cast member came from — kept honest and visible (Phase E3):
 *  - `authored-fallback` — a built-in authored/placeholder character (NOT sourced evidence).
 *  - `open-source-resolved` — resolved from open sources (carries source/license/url). Documents
 *    written earlier say `catalog-resolved`; both read the same.
 *  - `user-uploaded`     — a GLB the user dropped in (`cast add --file`).
 */
export type CastSource = "authored-fallback" | "open-source-resolved" | "user-uploaded";

export interface CastMember {
  id: string;
  name: string;
  kind: string;
  color: string;
  glyph: string;
  lines: number;
  /** Provenance class — drives the Outliner source label so fallback is never sold as catalog. */
  source: CastSource;
  /** Short human label for the source (e.g. catalog title / "authored" / "uploaded"). */
  sourceLabel: string;
  /** M7 — honest fidelity tier (A/B/C). C is "previz" — never presented as finished. */
  fidelity: CharacterFidelity;
  /** Default performance clip id (e.g. "idle"). */
  defaultClip?: string;
  /** Mouth morph target index for lip-sync; -1 when absent. */
  mouthMorphIndex?: number;
  /** Whether foot IK is enabled for this cast member. */
  footIk?: boolean;
  /** Read-only grade-aware performance intent label. */
  gradeAwareIntent?: string;
}

export interface SetEntity {
  id: string;
  name: string;
  meta: string;
  icon: IconName;
  look?: SetLookSummary;
}

export interface PropEntity {
  id: string;
  name: string;
  meta: string;
  icon: IconName;
}

export interface Shot {
  id: string;
  name: string;
  start: number;
  dur: number;
  /** Real render thumbnail (/preview/frames/*.png) once a render exists, else "". */
  frame: string;
  cam: string;
  who: string[];
  color: string;
}

export interface Beat {
  id: string;
  shot: string;
  who: string;
  start: number;
  dur: number;
  text: string;
  /* ---- Director per-beat acting plan (F1) — inspectable in the UI ---- */
  /** Who the speaker is addressing (the other party), or "" when solo. */
  listener: string;
  /** What the speaker DOES (talk / gesture / point / nod / walk / run) — the real director clip. */
  speakingIntent: string;
  /** What the listener DOES in response (react / nod / idle) — never frozen. */
  listenerIntent: string;
  /** The camera framing for this beat (establishing / two-shot / medium / close-up). */
  camera: string;
}

export interface TimelineSpan {
  id: string;
  start: number;
  dur: number;
  text: string;
  color: string;
}

/** The UI view model derived from the real working document. */
export interface EpisodeDocument {
  title: string;
  cast: CastMember[];
  sets: SetEntity[];
  props: PropEntity[];
  shots: Shot[];
  beats: Beat[];
  camera: TimelineSpan[];
  /** Per-character gesture/reaction windows (gesture/point/nod/react/wave) for the timeline. */
  gestures: TimelineSpan[];
  fx: TimelineSpan[];
  DUR: number;
  /** M7 — scene-level fidelity tier (floor of the cast). C scene is labeled "previz". */
  fidelity: SceneFidelity;
  /** Active 6.4.1 set look & render host metadata. */
  look?: SetLookSummary;
  /** Active Remotion 2D hybrid editorial specification. */
  editorial?: EditorialSpec;
  /** Active Kiro Prism audio master configuration. */
  audioMaster?: BroadcastAudioSpec;
  /** Active YouTube release metadata. */
  youtube?: YouTubeReleaseSpec;
}

/* ---- Director Console transcript model ---- */

export type DiffOp = "+" | "~" | "!";
export type DiffKind = "add" | "mod" | "del";

export interface Diff {
  op: DiffOp;
  k: DiffKind;
  /** May contain <b>…</b> emphasis (rendered as bold). */
  t: string;
}

export type CmdState = "run" | "ok" | "bad";

export interface YouTurn {
  type: "you";
  id: string;
  text: string;
}

export interface DirTurn {
  type: "dir";
  id: string;
  /** Markdown-ish: **bold** emphasis is supported. */
  think: string;
}

export interface CmdTurn {
  type: "cmd";
  id: string;
  verb: string;
  args: string;
  state: CmdState;
  diffs?: Diff[];
  dur?: string;
  hash?: string;
}

export interface RenderTurn {
  type: "render";
  id: string;
  frame: string;
  label: string;
  shot: string;
  meta: string;
}

export type Turn = YouTurn | DirTurn | CmdTurn | RenderTurn;

export interface Toast {
  msg: string;
  kind: "ok" | "tip";
}
