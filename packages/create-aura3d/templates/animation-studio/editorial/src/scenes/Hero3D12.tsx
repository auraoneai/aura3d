import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { Aura3DPlate } from "../components/Aura3DPlate";
import {
  AnimatedLine,
  BrandBug,
  OneTakeWipe,
  OverlayDeck,
  StudioBackdrop,
} from "../components/KineticOverlays";
import { COLORS, FONT_MONO, resolveAccent, safeInterpolate } from "../design-tokens";
import type { EditorialCompositionProps } from "../types";

/**
 * Hero3D12 (1920×1080, 30fps) — 100% Aura3D 6.4.1 Hero Showcase composition.
 * Consumes deterministic Aura3D 6.4.1 plates via <Aura3DPlate> (supports premultiplied alpha).
 */
export const Hero3D12: React.FC<EditorialCompositionProps> = ({
  title = "A world of intelligent motion",
  subtitle = "THE PRODUCT, REIMAGINED",
  plateManifest,
  editorial,
  plateBaseUrl,
  plateVideoUrl,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const accent = resolveAccent(editorial);

  // Subtle deterministic camera push across the 12-second hero showcase
  const plateScale = safeInterpolate(frame, 0, Math.max(1, durationInFrames), 1.0, 1.055);

  return (
    <StudioBackdrop accentColor={accent}>
      <Aura3DPlate
        plateManifest={plateManifest}
        plateBaseUrl={plateBaseUrl}
        plateVideoUrl={plateVideoUrl}
        scale={plateScale}
        vignette
        accentColor={accent}
        fallbackLabel="Hero3D12 · Aura3D 6.4.1 Plate"
      />

      <AbsoluteFill
        style={{
          background:
            "linear-gradient(135deg, rgba(6,11,20,0.52) 0%, rgba(6,11,20,0) 45%, rgba(6,11,20,0.68) 100%)",
          pointerEvents: "none",
        }}
      />

      {/* Top-left eyebrow */}
      <div
        style={{
          position: "absolute",
          left: 120,
          top: 132,
          pointerEvents: "none",
        }}
      >
        <OneTakeWipe startFrame={6} direction="left" accentColor={accent} showAccentRule>
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 30,
              fontWeight: 700,
              letterSpacing: 5,
              color: accent,
              textTransform: "uppercase",
            }}
          >
            {subtitle}
          </div>
        </OneTakeWipe>
      </div>

      {/* Bottom-right hero typographic statement */}
      <div
        style={{
          position: "absolute",
          right: 124,
          bottom: 148,
          maxWidth: 760,
          textAlign: "right",
          pointerEvents: "none",
        }}
      >
        <AnimatedLine
          text={title}
          startFrame={18}
          durationFrames={26}
          fontSize={76}
          fontWeight={830}
          letterSpacing={-2.6}
          lineHeight={1.06}
          color={COLORS.fg}
          textAlign="right"
        />
      </div>

      <OverlayDeck overlays={editorial?.overlays} accentColor={accent} />

      <BrandBug brandTitle={editorial?.brandTitle} accentColor={accent} position="bottom-left" />
    </StudioBackdrop>
  );
};
