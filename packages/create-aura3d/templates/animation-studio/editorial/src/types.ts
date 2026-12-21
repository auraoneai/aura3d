/**
 * Standalone TypeScript contracts for the Aura3D 6.4.1 Remotion Editorial Compositor.
 *
 * Kept dependency-free so `editorial/` typechecks independently without circular imports
 * into the parent template while matching AnimationFactory-PRD.md Sections 3.1 & 3.2.
 */

export interface WordTimestamp {
  readonly word: string;
  readonly startTime: number;
  readonly endTime: number;
}

export type EditorialCompositionId =
  | "ShortsVertical"
  | "DocMaster16x9"
  | "EpisodeCut"
  | "Hero3D12"
  | "Demo30"
  | "Trailer15"
  | "Data15"
  | "Portrait12"
  | "Voice20";

export type AspectRatioId = "16:9" | "9:16";

export type BaseOverlayKind =
  | "title"
  | "chapter"
  | "lower-third"
  | "date-stamp"
  | "callout"
  | "metric"
  | "end-card";

/** ExplainerMotion overlay kinds (mirrors src/episode-document.ts). */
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

export type OverlayCardKind = BaseOverlayKind | ExplainerOverlayKind;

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

export type CaptionPresetId =
  | "word-highlight" | "cinema-yellow" | "bold-box" | "karaoke-pop" | "editorial-serif"
  | "typewriter" | "outline-impact" | "lower-ticker";

export type TransitionStyleId =
  | "onetake-carry" | "cut" | "cross-dissolve"
  | "flash" | "whip-pan" | "paper-tear" | "ink-wipe" | "glitch" | "iris" | "push-slide";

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

/** Subset of the parent SoundEvent consumed by editorial (beat punch). */
export interface EditorialSoundEvent {
  readonly id: string;
  readonly t: number;
  readonly sfx: string;
  readonly punch?: boolean;
}

export type OverlayCardPosition =
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-center"
  | "center";

export interface EditorialOverlayCard {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly kind: OverlayCardKind;
  readonly headline: string;
  readonly subtext?: string;
  readonly metricValue?: string;
  readonly position?: OverlayCardPosition;
  readonly data?: OverlayDataPayload;
  readonly box?: NormalizedBox;
  readonly portraitBox?: NormalizedBox;
}

export type CutawayLayout = "pip" | "split" | "full-frame";

export interface EditorialCutawayCard {
  readonly id: string;
  readonly startSec: number;
  readonly endSec: number;
  /** Local image path (public-domain NASA/Wikimedia archival or editorial still). */
  readonly imagePath: string;
  readonly layout: CutawayLayout;
  readonly caption?: string;
  readonly sourceCredit?: string;
}

export interface ThumbnailSpec {
  readonly title: string;
  readonly subtitle?: string;
  readonly atSec?: number;
  readonly accentColor?: string;
}

export interface EditorialSpec {
  readonly composition: EditorialCompositionId;
  readonly fps: 24 | 30 | 60;
  readonly aspectRatios: readonly AspectRatioId[];
  readonly brandTitle?: string;
  readonly accentColor?: string;
  readonly burnCaptions?: boolean;
  /** Highlight spoken words one-by-one when dialogue words[] is present. */
  readonly wordHighlightCaptions?: boolean;
  /** Reserve YouTube Shorts right-rail (>=120px) & bottom-bar (>=280px) safe margins in 9:16. */
  readonly shortsSafeArea?: boolean;
  readonly transitionStyle?: TransitionStyleId;
  readonly captionPreset?: CaptionPresetId;
  readonly beatPunch?: { readonly enabled: boolean; readonly scale?: number; readonly frames?: number };
  readonly palette?: StylePalette;
  readonly typography?: StyleTypography;
  readonly overlays: readonly EditorialOverlayCard[];
  readonly cutaways?: readonly EditorialCutawayCard[];
  readonly thumbnail?: ThumbnailSpec;
  readonly plateSource?: string;
}

export interface PlateDialogueEntry {
  readonly id: string;
  readonly speaker: string;
  readonly text: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly words?: readonly WordTimestamp[];
}

export interface PlateShotEntry {
  readonly shotId: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly chapterTitle?: string;
  /** Optional normalized horizontal focal point [0..1] when reframing 16:9 plates into 9:16. */
  readonly subjectX?: number;
}

export interface Aura3DPlateManifest {
  readonly schema: "aura3d.plate-manifest/1.1";
  readonly engineVersion: string;
  readonly backend: "webgpu" | "webgl2";
  readonly glRenderer: string;
  readonly realGpuVerified: boolean;
  readonly dpr: number;
  readonly frameStride: number;
  readonly aspect: AspectRatioId;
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
  readonly dialogue: readonly PlateDialogueEntry[];
  readonly shots: readonly PlateShotEntry[];
  readonly audioOwnedBy: "auravoice" | "prism";
  readonly engineTts: false;
  readonly labelBoxesPath?: string;
}

export interface SubjectTrackKeyframe {
  readonly timeSec: number;
  /** Normalized horizontal subject coordinate in [0..1] (0 = left, 0.5 = center, 1 = right). */
  readonly subjectX: number;
}

export interface DataMetricBar {
  readonly label: string;
  readonly value: number;
  readonly unit?: string;
  readonly highlight?: boolean;
}

export interface TrailerBeat {
  readonly startSec: number;
  readonly endSec: number;
  readonly label: string;
  readonly sub: string;
}

export type EditorialReviewAxis = "story" | "picture" | "performance" | "sound";

/** One timestamped reviewer marker (mirror of `scripts/review.ts` `ReviewMarker`). */
export interface EditorialReviewMarker {
  readonly id: string;
  readonly t: number;
  readonly axis: EditorialReviewAxis;
  readonly blocking: boolean;
  readonly note: string;
  readonly resolvedBy?: string;
}

export interface EditorialCompositionProps extends Record<string, unknown> {
  readonly title?: string;
  readonly subtitle?: string;
  readonly hookText?: string;
  readonly aspect?: AspectRatioId;
  readonly plateManifest?: Aura3DPlateManifest;
  readonly editorial?: EditorialSpec;
  /** HTTP base URL serving the plate directory (frames/, episode-3d.mp4). */
  readonly plateBaseUrl?: string;
  /** Explicit HTTP URL to the rendered 3D plate MP4. */
  readonly plateVideoUrl?: string;
  /** HTTP base URL for resolving relative cutaway image paths. */
  readonly cutawayBaseUrl?: string;
  /** Explicit map from EditorialCutawayCard.imagePath to loopback HTTP URL. */
  readonly cutawayUrlMap?: Readonly<Record<string, string>>;
  /** Optional audio URL (e.g. cloud-synthesized voice track for Voice20). */
  readonly audioUrl?: string;
  /** Optional horizontal focal-point track for smart 16:9 -> 9:16 reframing. */
  readonly subjectTrack?: readonly SubjectTrackKeyframe[];
  /** Optional data bars for Data15. */
  readonly metrics?: readonly DataMetricBar[];
  /** Optional kinetic beats for Trailer15. */
  readonly beats?: readonly TrailerBeat[];
  /** When true, ReadcheckProbe logs `[data-rc]` text boxes for the readcheck gate. */
  readonly readcheckProbe?: boolean;
  /** Procedural Foley events (beat punch source). */
  readonly soundEvents?: readonly EditorialSoundEvent[];
  /** EpisodeDocument `locale` (BCP-47). Sets `lang`/`dir` and mirrors overlay anchors for RTL. */
  readonly locale?: string;
  /**
   * Independent-review markers (`scene review` → `dist/episodes/review/review-markers.json`).
   * Dev-only: shown as timeline labels in Remotion Studio, never rendered in compose.
   */
  readonly reviewMarkers?: readonly EditorialReviewMarker[];
}
