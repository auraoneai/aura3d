import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { Aura3DPlate } from "../components/Aura3DPlate";
import {
  AnimatedLine,
  ArchivalCutawayLayer,
  BrandBug,
  ChapterSlate,
  OverlayDeck,
  StudioBackdrop,
  WordHighlightCaptions,
} from "../components/KineticOverlays";
import {
  COLORS,
  FONT_DISPLAY,
  FONT_MONO,
  resolveAccent,
  safeInterpolate,
  secToFrame,
  windowEnvelope,
} from "../design-tokens";
import type { EditorialCompositionProps } from "../types";

/**
 * DocMaster16x9 (1920×1080) — YouTube Mini-Documentary master composition.
 *
 * - Full-bleed 16:9 Aura3D 6.4.1 plate with subtle theatrical vignette
 * - Automatic ChapterSlate beats from editorial overlays or shot chapterTitle markers
 * - DateStampBadge, MetricBadge, LowerThird & ArchivalCutawayLayer (pip / split / full-frame)
 * - Clean broadcast subtitle bar
 * - YouTube 20-second end-card safe-zone layout when an end-card overlay is scheduled
 */
export const DocMaster16x9: React.FC<EditorialCompositionProps> = ({
  title,
  subtitle,
  plateManifest,
  editorial,
  plateBaseUrl,
  plateVideoUrl,
  cutawayBaseUrl,
  cutawayUrlMap,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const currentSec = frame / Math.max(1, fps);
  const accent = resolveAccent(editorial);
  const burnCaptions = editorial?.burnCaptions ?? true;
  const wordHighlight = editorial?.wordHighlightCaptions ?? false;

  const hasExplicitTitleOverlay = Boolean(
    editorial?.overlays?.some((card) => card.kind === "title")
  );
  const introEndFrame = secToFrame(3.2, fps);
  const introEnv =
    !hasExplicitTitleOverlay && title
      ? windowEnvelope(frame, 0, introEndFrame, 16, 16)
      : 0;

  // Derive subtle chapter slates from shot.chapterTitle when no explicit chapter overlay covers that moment
  const shotChapters = (plateManifest?.shots ?? []).filter(
    (shot) => typeof shot.chapterTitle === "string" && shot.chapterTitle.trim().length > 0
  );
  const explicitChapterOverlays = (editorial?.overlays ?? []).filter(
    (card) => card.kind === "chapter"
  );

  const progressRatio = safeInterpolate(frame, 0, Math.max(1, durationInFrames - 1), 0, 1);

  return (
    <StudioBackdrop accentColor={accent}>
      <Aura3DPlate
        plateManifest={plateManifest}
        plateBaseUrl={plateBaseUrl}
        plateVideoUrl={plateVideoUrl}
        vignette
        accentColor={accent}
        fallbackLabel={title ?? "DocMaster16x9 · 16:9 Documentary Stage"}
      />

      {/* Subtle cinematic top/bottom readability gradient */}
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(4,8,15,0.42) 0%, rgba(4,8,15,0) 18%, rgba(4,8,15,0) 76%, rgba(4,8,15,0.68) 100%)",
          pointerEvents: "none",
        }}
      />

      {/* Optional opening documentary title card when no explicit title overlay is configured */}
      {introEnv > 0 && title ? (
        <div
          style={{
            position: "absolute",
            left: 96,
            bottom: 180,
            maxWidth: 1180,
            opacity: introEnv,
            padding: "26px 34px",
            borderRadius: 18,
            backgroundColor: COLORS.surfaceGlass,
            border: `1px solid ${COLORS.border}`,
            borderLeft: `6px solid ${accent}`,
            boxShadow: "0 24px 68px rgba(0, 0, 0, 0.56)",
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 17,
              fontWeight: 700,
              letterSpacing: 3.5,
              color: accent,
              marginBottom: 10,
            }}
          >
            MINI-DOCUMENTARY
          </div>
          <AnimatedLine
            text={title}
            startFrame={2}
            fontSize={60}
            fontWeight={830}
            letterSpacing={-2}
          />
          {subtitle ? (
            <div
              style={{
                marginTop: 10,
                fontFamily: FONT_DISPLAY,
                fontSize: 24,
                color: COLORS.muted,
                lineHeight: 1.3,
              }}
            >
              {subtitle}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Shot-driven automatic chapter slates (compact 2.8s reveal at shot start) */}
      {shotChapters.map((shot, idx) => {
        const slateEnd = Math.min(shot.endSec, shot.startSec + 2.8);
        const coveredByExplicit = explicitChapterOverlays.some(
          (ov) => ov.startSec <= shot.startSec + 0.5 && ov.endSec >= shot.startSec
        );
        if (coveredByExplicit || currentSec < shot.startSec || currentSec > slateEnd) {
          return null;
        }
        return (
          <ChapterSlate
            key={`shot-ch-${shot.shotId}`}
            chapterNumber={idx + 1}
            headline={shot.chapterTitle ?? ""}
            startSec={shot.startSec}
            endSec={slateEnd}
            accentColor={accent}
            compact
          />
        );
      })}

      {/* Archival cutaways (pip, split, full-frame) with sourceCredit attribution */}
      <ArchivalCutawayLayer
        cutaways={editorial?.cutaways}
        cutawayBaseUrl={cutawayBaseUrl}
        cutawayUrlMap={cutawayUrlMap}
        accentColor={accent}
        shortsSafeArea={false}
      />

      {/* All editorial overlays (chapter, date-stamp, metric, lower-third, callout, title, end-card) */}
      <OverlayDeck
        overlays={editorial?.overlays}
        accentColor={accent}
        shortsSafeArea={false}
      />

      {/* Subtle broadcast subtitle bar */}
      {burnCaptions && plateManifest?.dialogue && plateManifest.dialogue.length > 0 ? (
        <WordHighlightCaptions
          dialogue={plateManifest.dialogue}
          accentColor={accent}
          wordHighlight={wordHighlight}
          shortsSafeArea={false}
        />
      ) : null}

      {/* Channel watermark */}
      <BrandBug
        brandTitle={editorial?.brandTitle}
        accentColor={accent}
        position="top-right"
      />

      {/* Subtle documentary timeline progress hairline */}
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height: 5,
          backgroundColor: "rgba(255, 255, 255, 0.1)",
        }}
      >
        <div
          style={{
            height: "100%",
            width: `${(progressRatio * 100).toFixed(2)}%`,
            backgroundColor: accent,
          }}
        />
      </div>
    </StudioBackdrop>
  );
};
