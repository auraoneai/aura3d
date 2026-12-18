import React from "react";
import { useCurrentFrame } from "remotion";
import { Aura3DPlate } from "../components/Aura3DPlate";
import {
  AnimatedLine,
  BrandBug,
  OverlayDeck,
  StudioBackdrop,
  WordHighlightCaptions,
} from "../components/KineticOverlays";
import { COLORS, FONT_DISPLAY, FONT_MONO, progress, resolveAccent } from "../design-tokens";
import type { EditorialCompositionProps } from "../types";

/**
 * Portrait12 (1080×1920, 30fps) — Recomposed native 9:16 portrait showcase.
 * Preserves the AuraOne 3D perspective stage card while embedding <Aura3DPlate>
 * directly inside the portrait stage card (never blind landscape center-crop).
 */
export const Portrait12: React.FC<EditorialCompositionProps> = ({
  title = "Turn ideas into motion.",
  subtitle = "Built with purpose.",
  plateManifest,
  editorial,
  plateBaseUrl,
  plateVideoUrl,
  subjectTrack,
}) => {
  const frame = useCurrentFrame();
  const accent = resolveAccent(editorial);
  const shortsSafeArea = editorial?.shortsSafeArea ?? false;

  const hasPlate = Boolean(
    plateVideoUrl ||
      (plateManifest?.framePattern && plateBaseUrl && plateManifest.frameCount > 0) ||
      (plateManifest?.videoMp4 && plateBaseUrl)
  );

  const cardReveal = progress(frame, 84, 156);
  const closingReveal = progress(frame, 236, 296);

  return (
    <StudioBackdrop accentColor={accent}>
      <BrandBug
        brandTitle={editorial?.brandTitle}
        accentColor={accent}
        position="top-left"
        shortsSafeArea={shortsSafeArea}
      />

      {/* Bold top masked headline */}
      <div
        style={{
          position: "absolute",
          left: 68,
          top: 204,
          right: shortsSafeArea ? 136 : 68,
        }}
      >
        <AnimatedLine
          text={title}
          startFrame={0}
          durationFrames={44}
          fontSize={104}
          fontWeight={850}
          letterSpacing={-3.8}
          lineHeight={1.04}
        />
      </div>

      {/* Perspective-angled portrait stage card housing Aura3DPlate or product showcase */}
      <div
        style={{
          position: "absolute",
          left: 68,
          top: 660,
          width: shortsSafeArea ? 876 : 944,
          height: 680,
          borderRadius: 36,
          backgroundColor: "#12263B",
          border: `1.5px solid ${COLORS.border}`,
          transform: `perspective(1100px) rotateY(${((1 - cardReveal) * -14).toFixed(2)}deg) scale(${(0.84 + 0.16 * cardReveal).toFixed(3)})`,
          opacity: cardReveal,
          boxShadow: "0 38px 110px rgba(0, 0, 0, 0.65)",
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          style={{
            height: 62,
            backgroundColor: "#1B344D",
            borderBottom: `1px solid ${COLORS.border}`,
            padding: "0 26px",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontFamily: FONT_MONO,
            fontSize: 22,
            color: COLORS.muted,
            flexShrink: 0,
          }}
        >
          <span>AURA3D 6.4.1 / PORTRAIT STAGE</span>
          <span style={{ color: accent }}>9:16</span>
        </div>

        {hasPlate ? (
          <div style={{ position: "relative", flex: 1 }}>
            <Aura3DPlate
              plateManifest={plateManifest}
              plateBaseUrl={plateBaseUrl}
              plateVideoUrl={plateVideoUrl}
              subjectTrack={subjectTrack}
              accentColor={accent}
            />
          </div>
        ) : (
          <div
            style={{
              flex: 1,
              padding: 58,
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              gap: 36,
            }}
          >
            <div
              style={{
                fontFamily: FONT_DISPLAY,
                fontSize: 54,
                fontWeight: 780,
                lineHeight: 1.12,
                color: COLORS.fg,
              }}
            >
              An interface worth showing.
            </div>
            <div
              style={{
                height: 22,
                borderRadius: 999,
                backgroundColor: "#1E3A54",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  height: "100%",
                  width: `${(cardReveal * 78).toFixed(1)}%`,
                  borderRadius: 999,
                  backgroundColor: accent,
                  boxShadow: `0 0 28px ${accent}`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Closing statement */}
      <div
        style={{
          position: "absolute",
          left: 68,
          top: 1418,
          right: shortsSafeArea ? 136 : 68,
          fontFamily: FONT_DISPLAY,
          fontSize: 54,
          fontWeight: 780,
          color: COLORS.green,
          opacity: closingReveal,
          transform: `translate3d(0, ${((1 - closingReveal) * 56).toFixed(2)}px, 0)`,
        }}
      >
        {subtitle}
      </div>

      <div
        style={{
          position: "absolute",
          bottom: shortsSafeArea ? 300 : 124,
          left: 68,
          fontFamily: FONT_MONO,
          fontSize: 24,
          color: COLORS.muted,
        }}
      >
        Recomposed for portrait · native 9:16 layout
      </div>

      <OverlayDeck
        overlays={editorial?.overlays}
        accentColor={accent}
        shortsSafeArea={shortsSafeArea}
      />

      {editorial?.burnCaptions !== false &&
      plateManifest?.dialogue &&
      plateManifest.dialogue.length > 0 ? (
        <WordHighlightCaptions
          dialogue={plateManifest.dialogue}
          accentColor={accent}
          wordHighlight={editorial?.wordHighlightCaptions ?? true}
          shortsSafeArea={shortsSafeArea}
        />
      ) : null}
    </StudioBackdrop>
  );
};
