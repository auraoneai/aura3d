import React from "react";
import { Audio, useCurrentFrame, useVideoConfig } from "remotion";
import { Aura3DPlate } from "../components/Aura3DPlate";
import {
  AnimatedLine,
  BrandBug,
  OverlayDeck,
  StudioBackdrop,
  WordHighlightCaptions,
} from "../components/KineticOverlays";
import { COLORS, FONT_MONO, resolveAccent } from "../design-tokens";
import type { EditorialCompositionProps, PlateDialogueEntry } from "../types";

const DEFAULT_DIALOGUE: readonly PlateDialogueEntry[] = [
  {
    id: "v-1",
    speaker: "Narrator",
    text: "One clear idea can transform an entire production pipeline.",
    startSec: 0,
    endSec: 3.85,
  },
  {
    id: "v-2",
    speaker: "Narrator",
    text: "Make every visual beat deterministic and frame-accurate.",
    startSec: 3.85,
    endSec: 7.85,
  },
  {
    id: "v-3",
    speaker: "Narrator",
    text: "Let camera choreography and typography carry the story.",
    startSec: 7.85,
    endSec: 12.0,
  },
  {
    id: "v-4",
    speaker: "Narrator",
    text: "From exact voice timestamps to broadcast-ready delivery.",
    startSec: 12.0,
    endSec: 16.2,
  },
  {
    id: "v-5",
    speaker: "Narrator",
    text: "AURAONE. Motion that tells the story.",
    startSec: 16.2,
    endSec: 20.0,
  },
];

/**
 * Voice20 (1920×1080, 30fps) — Voiceover explainer with synchronized
 * word-level captions, deterministic speech waveform visualizer, and optional
 * <Aura3DPlate> backdrop + cloud-synthesized <Audio>.
 */
export const Voice20: React.FC<EditorialCompositionProps> = ({
  title = "Tell the story. Show the impact.",
  subtitle = "VOICEOVER EXPLAINER",
  plateManifest,
  editorial,
  plateBaseUrl,
  plateVideoUrl,
  audioUrl,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentSec = frame / Math.max(1, fps);
  const accent = resolveAccent(editorial);

  const hasPlate = Boolean(
    plateVideoUrl ||
      (plateManifest?.framePattern && plateBaseUrl && plateManifest.frameCount > 0) ||
      (plateManifest?.videoMp4 && plateBaseUrl)
  );

  const dialogue =
    plateManifest?.dialogue && plateManifest.dialogue.length > 0
      ? plateManifest.dialogue
      : DEFAULT_DIALOGUE;

  const isSpeaking = dialogue.some(
    (entry) => currentSec >= entry.startSec && currentSec <= entry.endSec
  );

  return (
    <StudioBackdrop accentColor={accent}>
      {audioUrl ? <Audio src={audioUrl} /> : null}

      {hasPlate ? (
        <Aura3DPlate
          plateManifest={plateManifest}
          plateBaseUrl={plateBaseUrl}
          plateVideoUrl={plateVideoUrl}
          scrimOpacity={0.62}
          vignette
          accentColor={accent}
        />
      ) : null}

      {/* Eyebrow */}
      <div
        style={{
          position: "absolute",
          left: 145,
          top: 196,
          fontFamily: FONT_MONO,
          fontSize: 30,
          fontWeight: 700,
          letterSpacing: 6,
          color: accent,
          textTransform: "uppercase",
        }}
      >
        {subtitle}
      </div>

      {/* Main statement */}
      <div
        style={{
          position: "absolute",
          left: 145,
          top: 280,
          width: 1560,
        }}
      >
        <AnimatedLine
          text={title}
          startFrame={0}
          durationFrames={24}
          fontSize={96}
          fontWeight={820}
          letterSpacing={-3}
          lineHeight={1.08}
        />
      </div>

      {/* Deterministic frame-driven audio spectrum visualizer synced to active speech */}
      <div
        style={{
          position: "absolute",
          left: 145,
          top: 560,
          height: 112,
          display: "flex",
          alignItems: "center",
          gap: 12,
        }}
      >
        {Array.from({ length: 36 }).map((_, idx) => {
          const phase = currentSec * 7.5 + idx * 0.52;
          const baseAmp = isSpeaking ? 0.32 + 0.68 * Math.abs(Math.sin(phase) * Math.cos(phase * 0.43)) : 0.12;
          const barHeight = Math.round(16 + baseAmp * 92);
          return (
            <div
              key={idx}
              style={{
                width: 10,
                height: barHeight,
                borderRadius: 999,
                backgroundColor: idx % 5 === 0 ? COLORS.green : accent,
                opacity: isSpeaking ? 0.92 : 0.35,
              }}
            />
          );
        })}
      </div>

      <OverlayDeck overlays={editorial?.overlays} accentColor={accent} />

      <WordHighlightCaptions
        dialogue={dialogue}
        accentColor={accent}
        wordHighlight={editorial?.wordHighlightCaptions ?? true}
        shortsSafeArea={false}
      />

      <BrandBug brandTitle={editorial?.brandTitle} accentColor={accent} position="bottom-left" />
    </StudioBackdrop>
  );
};
