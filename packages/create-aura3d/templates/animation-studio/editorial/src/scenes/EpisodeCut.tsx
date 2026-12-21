import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { Aura3DPlate } from "../components/Aura3DPlate";
import { CaptionLayer } from "../components/captions/CaptionPresets";
import { EditorialPlateFx } from "../components/transitions/Transitions";
import {
  AnimatedLine,
  ArchivalCutawayLayer,
  BrandBug,
  OneTakeWipe,
  OverlayDeck,
  StudioBackdrop,
  WordHighlightCaptions,
} from "../components/KineticOverlays";
import {
  resolveEditorialStyle,
  secToFrame,
  windowEnvelope,
} from "../design-tokens";
import type { EditorialCompositionProps } from "../types";

/**
 * EpisodeCut (1920×1080 default, 24/30fps) — Narrative 3D episode master composition.
 * Supports both opaque and premultiplied-alpha Aura3D 6.4.1 plates, opening title slate,
 * speaker-labeled timed captions, overlays, and cutaways.
 */
export const EpisodeCut: React.FC<EditorialCompositionProps> = ({
  title,
  subtitle,
  plateManifest,
  editorial,
  plateBaseUrl,
  plateVideoUrl,
  cutawayBaseUrl,
  cutawayUrlMap,
  subjectTrack,
  soundEvents,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width;
  const { colors, fonts, accent } = resolveEditorialStyle(editorial);
  const burnCaptions = editorial?.burnCaptions ?? true;
  const wordHighlight = editorial?.wordHighlightCaptions ?? false;
  const captionPreset = editorial?.captionPreset;
  const shortsSafeArea = isPortrait ? (editorial?.shortsSafeArea ?? true) : false;

  const hasExplicitTitle = Boolean(
    editorial?.overlays?.some((o) => o.kind === "title")
  );
  const introEndFrame = secToFrame(2.8, fps);
  const introEnv =
    !hasExplicitTitle && title ? windowEnvelope(frame, 0, introEndFrame, 14, 14) : 0;

  return (
    <StudioBackdrop accentColor={accent}>
      <EditorialPlateFx
        editorial={editorial}
        shots={plateManifest?.shots}
        soundEvents={soundEvents}
        accentColor={accent}
        colors={colors}
      >
        <Aura3DPlate
          plateManifest={plateManifest}
          plateBaseUrl={plateBaseUrl}
          plateVideoUrl={plateVideoUrl}
          subjectTrack={subjectTrack}
          vignette
          accentColor={accent}
          fallbackLabel={title ?? "EpisodeCut · 3D Narrative Master"}
        />
      </EditorialPlateFx>

      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(4,8,15,0.28) 0%, rgba(4,8,15,0) 20%, rgba(4,8,15,0) 74%, rgba(4,8,15,0.62) 100%)",
          pointerEvents: "none",
        }}
      />

      {introEnv > 0 && title ? (
        <div
          style={{
            position: "absolute",
            left: isPortrait ? 48 : 96,
            top: isPortrait ? 150 : 88,
            right: shortsSafeArea ? 136 : 96,
            opacity: introEnv,
            pointerEvents: "none",
          }}
        >
          <OneTakeWipe
            startFrame={0}
            endFrame={introEndFrame}
            direction="left"
            accentColor={accent}
            showAccentRule
          >
            <div
              style={{
                fontFamily: fonts.label,
                fontSize: 16,
                letterSpacing: 3.5,
                color: accent,
                marginBottom: 8,
              }}
            >
              AURA3D EPISODE
            </div>
            <AnimatedLine
              text={title}
              startFrame={2}
              fontSize={isPortrait ? 52 : 64}
              fontWeight={820}
              letterSpacing={-2}
            />
            {subtitle ? (
              <div
                style={{
                  marginTop: 8,
                  fontFamily: fonts.display,
                  fontSize: 24,
                  color: colors.muted,
                }}
              >
                {subtitle}
              </div>
            ) : null}
          </OneTakeWipe>
        </div>
      ) : null}

      <ArchivalCutawayLayer
        cutaways={editorial?.cutaways}
        cutawayBaseUrl={cutawayBaseUrl}
        cutawayUrlMap={cutawayUrlMap}
        accentColor={accent}
        shortsSafeArea={shortsSafeArea}
      />

      <OverlayDeck
        overlays={editorial?.overlays}
        accentColor={accent}
        shortsSafeArea={shortsSafeArea}
        palette={colors}
        fonts={fonts}
        imageBaseUrl={cutawayBaseUrl}
        imageUrlMap={cutawayUrlMap}
      />

      {burnCaptions && plateManifest?.dialogue && plateManifest.dialogue.length > 0 ? (
        captionPreset && captionPreset !== "word-highlight" ? (
          <CaptionLayer
            dialogue={plateManifest.dialogue}
            accentColor={accent}
            wordHighlight={wordHighlight}
            shortsSafeArea={shortsSafeArea}
            showSpeaker
            preset={captionPreset}
            palette={colors}
            fonts={fonts}
          />
        ) : (
          <WordHighlightCaptions
            dialogue={plateManifest.dialogue}
            accentColor={accent}
            wordHighlight={wordHighlight}
            shortsSafeArea={shortsSafeArea}
            showSpeaker
          />
        )
      ) : null}

      <BrandBug
        brandTitle={editorial?.brandTitle}
        accentColor={accent}
        position={isPortrait ? "top-left" : "top-right"}
        shortsSafeArea={shortsSafeArea}
      />
    </StudioBackdrop>
  );
};
