import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { Aura3DPlate } from "../components/Aura3DPlate";
import {
  BrandBug,
  OneTakeWipe,
  OverlayDeck,
  StudioBackdrop,
} from "../components/KineticOverlays";
import {
  COLORS,
  FONT_DISPLAY,
  FONT_MONO,
  progress,
  resolveAccent,
  secToFrame,
} from "../design-tokens";
import type { EditorialCompositionProps, TrailerBeat } from "../types";

const DEFAULT_BEATS: readonly TrailerBeat[] = [
  { startSec: 0, endSec: 3.55, label: "Turn work into clarity.", sub: "One connected 3D workflow." },
  { startSec: 3.55, endSec: 7.45, label: "See the signal.", sub: "Not the noise." },
  { startSec: 7.45, endSec: 11.2, label: "Move with confidence.", sub: "From 3D plate to broadcast." },
  { startSec: 11.2, endSec: 15.0, label: "Built for the next era.", sub: "AURAONE" },
];

/**
 * Trailer15 (1920×1080, 30fps) — High-tempo kinetic launch trailer.
 * Preserves the AuraOne OneTake carry-motion beat cadence with optional
 * dimmed <Aura3DPlate> 3D backdrop and glowing progress rail.
 */
export const Trailer15: React.FC<EditorialCompositionProps> = ({
  subtitle = "CINEMATIC PRODUCT MOTION",
  beats,
  plateManifest,
  editorial,
  plateBaseUrl,
  plateVideoUrl,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const accent = resolveAccent(editorial);
  const activeBeats = beats && beats.length > 0 ? beats : DEFAULT_BEATS;

  const hasPlate = Boolean(
    plateVideoUrl ||
      (plateManifest?.framePattern && plateBaseUrl && plateManifest.frameCount > 0) ||
      (plateManifest?.videoMp4 && plateBaseUrl)
  );

  const railPercent = progress(frame, 0, Math.max(1, durationInFrames - 1)) * 100;

  return (
    <StudioBackdrop accentColor={accent}>
      {hasPlate ? (
        <Aura3DPlate
          plateManifest={plateManifest}
          plateBaseUrl={plateBaseUrl}
          plateVideoUrl={plateVideoUrl}
          scrimOpacity={0.58}
          vignette
          accentColor={accent}
        />
      ) : null}

      <div
        style={{
          position: "absolute",
          left: 124,
          top: 126,
          fontFamily: FONT_MONO,
          fontSize: 22,
          fontWeight: 700,
          letterSpacing: 6,
          color: accent,
          textTransform: "uppercase",
        }}
      >
        {subtitle}
      </div>

      {activeBeats.map((beat) => {
        const startFrame = secToFrame(beat.startSec, fps);
        const endFrame = secToFrame(beat.endSec, fps);
        if (frame < startFrame || frame > endFrame) return null;
        return (
          <div
            key={`${beat.startSec}-${beat.label}`}
            style={{
              position: "absolute",
              left: 124,
              top: 298,
              width: 1660,
            }}
          >
            <OneTakeWipe
              startFrame={startFrame}
              endFrame={endFrame}
              direction="left"
              distance={130}
              accentColor={accent}
            >
              <div
                style={{
                  fontFamily: FONT_DISPLAY,
                  fontSize: 102,
                  fontWeight: 830,
                  letterSpacing: -4,
                  lineHeight: 1.06,
                  color: COLORS.fg,
                }}
              >
                {beat.label}
              </div>
              <div
                style={{
                  fontFamily: FONT_DISPLAY,
                  fontSize: 44,
                  fontWeight: 560,
                  marginTop: 40,
                  color: COLORS.muted,
                }}
              >
                {beat.sub}
              </div>
            </OneTakeWipe>
          </div>
        );
      })}

      {/* Glowing timeline rail */}
      <div
        style={{
          position: "absolute",
          top: 734,
          left: 124,
          width: 1672,
          height: 10,
          borderRadius: 999,
          backgroundColor: "#20334A",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            height: "100%",
            width: `${railPercent.toFixed(2)}%`,
            borderRadius: 999,
            backgroundColor: accent,
            boxShadow: `0 0 34px ${accent}`,
          }}
        />
      </div>

      <OverlayDeck overlays={editorial?.overlays} accentColor={accent} />

      <BrandBug brandTitle={editorial?.brandTitle} accentColor={accent} position="bottom-left" />

      <div
        style={{
          position: "absolute",
          right: 124,
          bottom: 64,
          fontFamily: FONT_MONO,
          fontSize: 20,
          color: COLORS.muted,
        }}
      >
        Aura3D 6.4.1 · Broadcast Motion
      </div>
    </StudioBackdrop>
  );
};
