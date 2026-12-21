import React from "react";
import { AbsoluteFill, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { Aura3DPlate } from "../components/Aura3DPlate";
import { CaptionLayer } from "../components/captions/CaptionPresets";
import { EditorialPlateFx } from "../components/transitions/Transitions";
import {
  AnimatedLine,
  ArchivalCutawayLayer,
  BrandBug,
  OverlayDeck,
  StudioBackdrop,
  WordHighlightCaptions,
} from "../components/KineticOverlays";
import {
  EASE_OUT_EXPO,
  resolveEditorialStyle,
  safeInterpolate,
  secToFrame,
} from "../design-tokens";
import type { EditorialCompositionProps } from "../types";

/**
 * ShortsVertical (1080×1920) — Dedicated YouTube Shorts hero composition.
 *
 * - Native 9:16 Aura3D 6.4.1 plate (or smart subjectX-tracked 16:9 reframe)
 * - High-contrast 0–2.5s hook title badge for immediate scroll-stop retention
 * - Word-by-word highlighted captions locked inside YouTube Shorts safe margins
 *   (>=120px right inset, >=280px bottom inset)
 * - Archival PiP/split cutaways & editorial overlay cards
 */
export const ShortsVertical: React.FC<EditorialCompositionProps> = ({
  title,
  subtitle,
  hookText,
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
  const { fps, durationInFrames } = useVideoConfig();
  const { colors, fonts, accent } = resolveEditorialStyle(editorial);
  const shortsSafeArea = editorial?.shortsSafeArea ?? true;
  const wordHighlight = editorial?.wordHighlightCaptions ?? true;
  const burnCaptions = editorial?.burnCaptions ?? true;
  const captionPreset = editorial?.captionPreset;

  const titleOverlay = editorial?.overlays?.find(
    (card) => card.kind === "title" && card.startSec <= 0.5
  );
  const hookHeadline =
    hookText ??
    titleOverlay?.headline ??
    // Another card already opens the film: a second title on top of it would collide.
    (editorial?.overlays?.some((card) => card.startSec < 2) ? "" : (title ?? ""));
  const hookSubtext = titleOverlay?.subtext ?? subtitle;

  // Hook card timing: spring in 0..0.35s, hold 0.35..1.9s, smooth ease-out fade & slight upward lift 1.9..2.35s
  const hookExitStartSec = titleOverlay
    ? Math.min(1.9, Math.max(1.5, titleOverlay.endSec - 0.45))
    : 1.9;
  const hookExitEndSec = hookExitStartSec + 0.45;
  const hookEnterEndFrame = Math.max(1, secToFrame(0.35, fps));
  const hookExitStartFrame = secToFrame(hookExitStartSec, fps);
  const hookExitEndFrame = Math.max(hookExitStartFrame + 1, secToFrame(hookExitEndSec, fps));

  const hookEnterOpacity = safeInterpolate(frame, 0, hookEnterEndFrame, 0, 1, EASE_OUT_EXPO);
  const hookExitProgress = safeInterpolate(
    frame,
    hookExitStartFrame,
    hookExitEndFrame,
    0,
    1,
    EASE_OUT_EXPO
  );
  const hookOpacity =
    frame >= hookExitEndFrame
      ? 0
      : Math.max(0, Math.min(1, hookEnterOpacity * (1 - hookExitProgress)));
  const hookPop = spring({
    frame,
    fps,
    config: { damping: 20, stiffness: 220 },
  });
  const hookTranslateY = (1 - hookPop) * -26 - hookExitProgress * 32;
  const hookScale = (0.94 + 0.06 * hookPop) * (1 - hookExitProgress * 0.03);

  const progressRatio = safeInterpolate(frame, 0, Math.max(1, durationInFrames - 1), 0, 1);

  return (
    <StudioBackdrop accentColor={accent}>
      {/* Full-bleed native 9:16 Aura3D plate (transparent alpha shines over StudioBackdrop) */}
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
          accentColor={accent}
          fallbackLabel={title ?? "ShortsVertical · 9:16 Stage"}
        />
      </EditorialPlateFx>

      {/* Subtle top & bottom gradient scrims so captions and hook stay ultra-legible */}
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(5,10,18,0.58) 0%, rgba(5,10,18,0) 24%, rgba(5,10,18,0) 56%, rgba(5,10,18,0.74) 100%)",
          pointerEvents: "none",
        }}
      />

      {/* Top progress hairline */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 6,
          backgroundColor: "rgba(255, 255, 255, 0.14)",
        }}
      >
        <div
          style={{
            height: "100%",
            width: `${(progressRatio * 100).toFixed(2)}%`,
            backgroundColor: accent,
            boxShadow: `0 0 18px ${accent}`,
          }}
        />
      </div>

      {/* Subtle brand watermark in upper-left safe margin */}
      <BrandBug
        brandTitle={editorial?.brandTitle}
        accentColor={accent}
        position="top-left"
        shortsSafeArea={shortsSafeArea}
      />

      {/* 0–2.35s High-Contrast Hook Title Badge (clears cleanly after ~2.2s so 3D hero owns the frame) */}
      {hookOpacity > 0.002 && hookHeadline ? (
        <div
          style={{
            position: "absolute",
            top: 164,
            left: 48,
            right: shortsSafeArea ? 136 : 48,
            opacity: hookOpacity,
            transform: `scale(${hookScale.toFixed(3)}) translate3d(0, ${hookTranslateY.toFixed(2)}px, 0)`,
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 10,
              padding: "8px 18px",
              borderRadius: 999,
              backgroundColor: accent,
              color: "#050A12",
              fontFamily: fonts.label,
              fontSize: 20,
              fontWeight: 820,
              letterSpacing: 2,
              marginBottom: 16,
              boxShadow: `0 8px 28px rgba(0, 0, 0, 0.45)`,
            }}
          >
            {`EXPLAINED IN ${Math.max(1, Math.round(durationInFrames / fps))}S`}
          </div>
          <div
            style={{
              padding: "22px 26px",
              borderRadius: 20,
              backgroundColor: "rgba(7, 12, 21, 0.86)",
              border: `1.5px solid ${accent}`,
              boxShadow: "0 24px 64px rgba(0, 0, 0, 0.56)",
              maxWidth: "100%",
            }}
          >
            <AnimatedLine
              text={hookHeadline}
              startFrame={0}
              durationFrames={14}
              fontSize={52}
              fontWeight={860}
              letterSpacing={-1.6}
              lineHeight={1.08}
            />
            {hookSubtext ? (
              <div
                style={{
                  marginTop: 12,
                  fontFamily: fonts.display,
                  fontSize: 26,
                  fontWeight: 550,
                  color: colors.muted,
                  lineHeight: 1.25,
                }}
              >
                {hookSubtext}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Archival PiP / split / full-frame cutaways */}
      <ArchivalCutawayLayer
        cutaways={editorial?.cutaways}
        cutawayBaseUrl={cutawayBaseUrl}
        cutawayUrlMap={cutawayUrlMap}
        accentColor={accent}
        shortsSafeArea={shortsSafeArea}
      />

      {/* Editorial overlay cards (skipping initial title overlay already rendered as Hook Badge) */}
      <OverlayDeck
        overlays={
          titleOverlay
            ? editorial?.overlays.filter((o) => o.id !== titleOverlay.id)
            : editorial?.overlays
        }
        accentColor={accent}
        shortsSafeArea={shortsSafeArea}
        palette={colors}
        fonts={fonts}
        imageBaseUrl={cutawayBaseUrl}
        imageUrlMap={cutawayUrlMap}
      />

      {/* Word-highlighted captions strictly inside YouTube Shorts safe area */}
      {burnCaptions && plateManifest?.dialogue && plateManifest.dialogue.length > 0 ? (
        captionPreset && captionPreset !== "word-highlight" ? (
          <CaptionLayer
            dialogue={plateManifest.dialogue}
            accentColor={accent}
            wordHighlight={wordHighlight}
            shortsSafeArea={shortsSafeArea}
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
          />
        )
      ) : null}
    </StudioBackdrop>
  );
};
