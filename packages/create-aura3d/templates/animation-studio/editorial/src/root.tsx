import React from "react";
import { Composition, type CalculateMetadataFunction } from "remotion";
import { Data15 } from "./scenes/Data15";
import { Demo30 } from "./scenes/Demo30";
import { DocMaster16x9 } from "./scenes/DocMaster16x9";
import { EpisodeCut } from "./scenes/EpisodeCut";
import { Hero3D12 } from "./scenes/Hero3D12";
import { Portrait12 } from "./scenes/Portrait12";
import { ShortsVertical } from "./scenes/ShortsVertical";
import { Trailer15 } from "./scenes/Trailer15";
import { Voice20 } from "./scenes/Voice20";
import type { EditorialCompositionProps } from "./types";
import { ReadcheckProbe } from "./components/readcheck/ReadcheckProbe";
import { LocaleScope } from "./components/locale/LocaleContext";
import { ReviewMarkers, shouldShowReviewMarkers } from "./components/review/ReviewMarkers";

/**
 * Wraps a composition so `props.readcheckProbe === true` mounts the ReadcheckProbe overlay,
 * which logs `[data-rc]` text boxes for `scene readcheck` (exact mode). No-op otherwise.
 */
function withReadcheckProbe(
  Scene: React.FC<EditorialCompositionProps>
): React.FC<EditorialCompositionProps> {
  const Wrapped: React.FC<EditorialCompositionProps> = (props) => {
    const body = (
      <>
        <Scene {...props} />
        {props.readcheckProbe ? <ReadcheckProbe /> : null}
        {/* Dev-only review markers: Studio only, never in a render/compose. */}
        {props.reviewMarkers && shouldShowReviewMarkers(props.reviewMarkers) ? <ReviewMarkers markers={props.reviewMarkers} /> : null}
      </>
    );
    // Only localized documents get the lang/dir scope, so default renders stay byte-identical.
    return props.locale ? <LocaleScope locale={props.locale}>{body}</LocaleScope> : body;
  };
  Wrapped.displayName = `WithReadcheckProbe(${Scene.displayName ?? Scene.name ?? "Scene"})`;
  return Wrapped;
}

const ProbedShortsVertical = withReadcheckProbe(ShortsVertical);
const ProbedDocMaster16x9 = withReadcheckProbe(DocMaster16x9);
const ProbedEpisodeCut = withReadcheckProbe(EpisodeCut);
const ProbedHero3D12 = withReadcheckProbe(Hero3D12);
const ProbedDemo30 = withReadcheckProbe(Demo30);
const ProbedTrailer15 = withReadcheckProbe(Trailer15);
const ProbedData15 = withReadcheckProbe(Data15);
const ProbedPortrait12 = withReadcheckProbe(Portrait12);
const ProbedVoice20 = withReadcheckProbe(Voice20);

function makeMetadataCalculator(defaults: {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly durationInFrames: number;
  readonly allowAspectOverride?: boolean;
}): CalculateMetadataFunction<EditorialCompositionProps> {
  return ({ props }) => {
    const fps =
      props.editorial?.fps ??
      (props.plateManifest?.fps && props.plateManifest.fps > 0
        ? Math.round(props.plateManifest.fps)
        : defaults.fps);

    let durationInFrames = defaults.durationInFrames;
    if (props.plateManifest) {
      if (
        props.plateManifest.frameCount > 0 &&
        Math.round(props.plateManifest.fps) === fps
      ) {
        durationInFrames = props.plateManifest.frameCount;
      } else if (props.plateManifest.durationSec > 0) {
        durationInFrames = Math.max(1, Math.round(props.plateManifest.durationSec * fps));
      }
    } else if (props.editorial) {
      const maxOverlayEnd = props.editorial.overlays.reduce(
        (max, card) => Math.max(max, card.endSec),
        0
      );
      const maxCutawayEnd = (props.editorial.cutaways ?? []).reduce(
        (max, card) => Math.max(max, card.endSec),
        0
      );
      const inferredSec = Math.max(maxOverlayEnd, maxCutawayEnd);
      if (inferredSec > 0) {
        durationInFrames = Math.max(1, Math.round(inferredSec * fps));
      }
    }

    let width = defaults.width;
    let height = defaults.height;
    if (defaults.allowAspectOverride) {
      const aspect = props.aspect ?? props.plateManifest?.aspect;
      if (aspect === "9:16") {
        width = 1080;
        height = 1920;
      } else if (aspect === "16:9") {
        width = 1920;
        height = 1080;
      }
    }

    return {
      fps,
      width,
      height,
      durationInFrames: Math.max(1, durationInFrames),
    };
  };
}

export const EditorialRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="ShortsVertical"
        component={ProbedShortsVertical}
        width={1080}
        height={1920}
        fps={30}
        durationInFrames={450}
        calculateMetadata={makeMetadataCalculator({
          width: 1080,
          height: 1920,
          fps: 30,
          durationInFrames: 450,
        })}
        defaultProps={{
          title: "What Happens Inside a Spinning Black Hole?",
          subtitle: "Aura3D 6.4.1 · 9:16 YouTube Short",
          aspect: "9:16",
          editorial: {
            composition: "ShortsVertical",
            fps: 30,
            aspectRatios: ["9:16"],
            brandTitle: "AURAONE",
            accentColor: "#58D8FF",
            burnCaptions: true,
            wordHighlightCaptions: true,
            shortsSafeArea: true,
            overlays: [],
          },
        }}
      />

      <Composition
        id="DocMaster16x9"
        component={ProbedDocMaster16x9}
        width={1920}
        height={1080}
        fps={30}
        durationInFrames={900}
        calculateMetadata={makeMetadataCalculator({
          width: 1920,
          height: 1080,
          fps: 30,
          durationInFrames: 900,
        })}
        defaultProps={{
          title: "What Earth Would Look Like With Saturn's Rings",
          subtitle: "Aura3D 6.4.1 · 16:9 Mini-Documentary",
          aspect: "16:9",
          editorial: {
            composition: "DocMaster16x9",
            fps: 30,
            aspectRatios: ["16:9"],
            brandTitle: "AURAONE",
            accentColor: "#58D8FF",
            burnCaptions: true,
            wordHighlightCaptions: false,
            shortsSafeArea: false,
            overlays: [],
          },
        }}
      />

      <Composition
        id="EpisodeCut"
        component={ProbedEpisodeCut}
        width={1920}
        height={1080}
        fps={24}
        durationInFrames={360}
        calculateMetadata={makeMetadataCalculator({
          width: 1920,
          height: 1080,
          fps: 24,
          durationInFrames: 360,
          allowAspectOverride: true,
        })}
        defaultProps={{
          title: "Aura3D Episode Master",
          subtitle: "Deterministic 3D Narrative Cut",
          aspect: "16:9",
          editorial: {
            composition: "EpisodeCut",
            fps: 24,
            aspectRatios: ["16:9"],
            brandTitle: "AURAONE",
            accentColor: "#58D8FF",
            burnCaptions: true,
            overlays: [],
          },
        }}
      />

      <Composition
        id="Hero3D12"
        component={ProbedHero3D12}
        width={1920}
        height={1080}
        fps={30}
        durationInFrames={360}
        calculateMetadata={makeMetadataCalculator({
          width: 1920,
          height: 1080,
          fps: 30,
          durationInFrames: 360,
        })}
        defaultProps={{
          title: "A world of intelligent motion",
          subtitle: "THE PRODUCT, REIMAGINED",
          aspect: "16:9",
          editorial: {
            composition: "Hero3D12",
            fps: 30,
            aspectRatios: ["16:9"],
            brandTitle: "AURAONE",
            accentColor: "#58D8FF",
            overlays: [],
          },
        }}
      />

      <Composition
        id="Demo30"
        component={ProbedDemo30}
        width={1920}
        height={1080}
        fps={30}
        durationInFrames={900}
        calculateMetadata={makeMetadataCalculator({
          width: 1920,
          height: 1080,
          fps: 30,
          durationInFrames: 900,
        })}
        defaultProps={{
          title: "From scattered data to a clear decision",
          subtitle: "aura3d.local / studio-workflow",
          aspect: "16:9",
          editorial: {
            composition: "Demo30",
            fps: 30,
            aspectRatios: ["16:9"],
            brandTitle: "AURAONE",
            accentColor: "#58D8FF",
            overlays: [],
          },
        }}
      />

      <Composition
        id="Trailer15"
        component={ProbedTrailer15}
        width={1920}
        height={1080}
        fps={30}
        durationInFrames={450}
        calculateMetadata={makeMetadataCalculator({
          width: 1920,
          height: 1080,
          fps: 30,
          durationInFrames: 450,
        })}
        defaultProps={{
          subtitle: "CINEMATIC PRODUCT MOTION",
          aspect: "16:9",
          editorial: {
            composition: "Trailer15",
            fps: 30,
            aspectRatios: ["16:9"],
            brandTitle: "AURAONE",
            accentColor: "#58D8FF",
            overlays: [],
          },
        }}
      />

      <Composition
        id="Data15"
        component={ProbedData15}
        width={1920}
        height={1080}
        fps={30}
        durationInFrames={450}
        calculateMetadata={makeMetadataCalculator({
          width: 1920,
          height: 1080,
          fps: 30,
          durationInFrames: 450,
        })}
        defaultProps={{
          title: "A clearer view of progress",
          subtitle: "Illustrative figures — pass metrics[] for verified source data",
          aspect: "16:9",
          editorial: {
            composition: "Data15",
            fps: 30,
            aspectRatios: ["16:9"],
            brandTitle: "AURAONE",
            accentColor: "#58D8FF",
            overlays: [],
          },
        }}
      />

      <Composition
        id="Portrait12"
        component={ProbedPortrait12}
        width={1080}
        height={1920}
        fps={30}
        durationInFrames={360}
        calculateMetadata={makeMetadataCalculator({
          width: 1080,
          height: 1920,
          fps: 30,
          durationInFrames: 360,
        })}
        defaultProps={{
          title: "Turn ideas into motion.",
          subtitle: "Built with purpose.",
          aspect: "9:16",
          editorial: {
            composition: "Portrait12",
            fps: 30,
            aspectRatios: ["9:16"],
            brandTitle: "AURAONE",
            accentColor: "#58D8FF",
            overlays: [],
          },
        }}
      />

      <Composition
        id="Voice20"
        component={ProbedVoice20}
        width={1920}
        height={1080}
        fps={30}
        durationInFrames={600}
        calculateMetadata={makeMetadataCalculator({
          width: 1920,
          height: 1080,
          fps: 30,
          durationInFrames: 600,
        })}
        defaultProps={{
          title: "Tell the story. Show the impact.",
          subtitle: "VOICEOVER EXPLAINER",
          aspect: "16:9",
          editorial: {
            composition: "Voice20",
            fps: 30,
            aspectRatios: ["16:9"],
            brandTitle: "AURAONE",
            accentColor: "#58D8FF",
            burnCaptions: true,
            wordHighlightCaptions: true,
            overlays: [],
          },
        }}
      />
    </>
  );
};
