import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { Aura3DPlate } from "../components/Aura3DPlate";
import { CaptionLayer } from "../components/captions/CaptionPresets";
import { EditorialPlateFx } from "../components/transitions/Transitions";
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
  EASE_OUT_EXPO,
  resolveEditorialStyle,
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
  soundEvents,
}) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const currentSec = frame / Math.max(1, fps);
  const { colors, fonts, accent } = resolveEditorialStyle(editorial);
  const burnCaptions = editorial?.burnCaptions ?? true;
  const wordHighlight = editorial?.wordHighlightCaptions ?? false;
  const captionPreset = editorial?.captionPreset;

  const explicitTitleOverlays = (editorial?.overlays ?? []).filter(
    (card) => card.kind === "title"
  );
  const hasExplicitTitleOverlay = explicitTitleOverlays.length > 0;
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
          vignette
          accentColor={accent}
          fallbackLabel={title ?? "DocMaster16x9 · 16:9 Documentary Stage"}
        />
      </EditorialPlateFx>

      {/* Subtle cinematic top/bottom readability gradient */}
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(180deg, rgba(4,8,15,0.42) 0%, rgba(4,8,15,0) 18%, rgba(4,8,15,0) 76%, rgba(4,8,15,0.68) 100%)",
          pointerEvents: "none",
        }}
      />

      {/* Opening documentary title card anchored cleanly in lower-left editorial third (never obstructing center hero) */}
      {introEnv > 0 && title ? (
        <div
          style={{
            position: "absolute",
            left: 76,
            bottom: 204,
            maxWidth: 740,
            opacity: introEnv,
            transform: `translate3d(${((1 - introEnv) * -20).toFixed(2)}px, 0, 0)`,
            padding: "22px 28px",
            borderRadius: 18,
            backgroundColor: colors.surfaceGlass,
            border: `1px solid ${colors.border}`,
            borderLeft: `5px solid ${accent}`,
            backdropFilter: "blur(14px)",
            boxShadow: "0 20px 56px rgba(0, 0, 0, 0.52)",
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              fontFamily: fonts.label,
              fontSize: 15,
              fontWeight: 700,
              letterSpacing: 3.2,
              color: accent,
              marginBottom: 8,
            }}
          >
            MINI-DOCUMENTARY
          </div>
          <AnimatedLine
            text={title}
            startFrame={2}
            fontSize={44}
            fontWeight={830}
            letterSpacing={-1.4}
            lineHeight={1.08}
          />
          {subtitle ? (
            <div
              style={{
                marginTop: 8,
                fontFamily: fonts.display,
                fontSize: 21,
                color: colors.muted,
                lineHeight: 1.3,
              }}
            >
              {subtitle}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Explicit "title" overlays always anchored in lower-left editorial third above subtitle bar (never centered over hero) */}
      {explicitTitleOverlays.map((card) => {
        if (currentSec < card.startSec || currentSec > card.endSec) return null;
        const startFrame = secToFrame(card.startSec, fps);
        const endFrame = secToFrame(card.endSec, fps);
        const exitFrames = Math.min(18, Math.max(8, Math.floor((endFrame - startFrame) * 0.25)));
        const enterEnv = safeInterpolate(
          frame,
          startFrame,
          Math.max(startFrame + 1, startFrame + 14),
          0,
          1,
          EASE_OUT_EXPO
        );
        const exitEnv =
          1 -
          safeInterpolate(
            frame,
            Math.max(startFrame, endFrame - exitFrames),
            Math.max(startFrame + 1, endFrame),
            0,
            1,
            EASE_OUT_EXPO
          );
        const cardOpacity = Math.max(0, Math.min(1, enterEnv * exitEnv));
        if (cardOpacity <= 0.002) return null;
        const slideX = (1 - enterEnv) * -22;
        const fadeLiftY = (1 - exitEnv) * 14;

        return (
          <div
            key={card.id}
            style={{
              position: "absolute",
              left: 76,
              bottom: 204,
              maxWidth: 700,
              opacity: cardOpacity,
              transform: `translate3d(${slideX.toFixed(2)}px, ${fadeLiftY.toFixed(2)}px, 0)`,
              padding: "20px 28px",
              borderRadius: 18,
              backgroundColor: colors.surfaceGlass,
              border: `1px solid ${colors.border}`,
              borderLeft: `5px solid ${accent}`,
              backdropFilter: "blur(14px)",
              boxShadow: "0 20px 56px rgba(0, 0, 0, 0.52)",
              textAlign: "left",
              pointerEvents: "none",
            }}
          >
            <div
              style={{
                fontFamily: fonts.label,
                fontSize: 14,
                fontWeight: 700,
                letterSpacing: 3,
                color: accent,
                marginBottom: 8,
              }}
            >
              FEATURE PRESENTATION
            </div>
            <AnimatedLine
              text={card.headline}
              startFrame={startFrame + 2}
              durationFrames={16}
              fontSize={42}
              fontWeight={840}
              letterSpacing={-1.3}
              lineHeight={1.08}
            />
            {card.subtext ? (
              <div
                style={{
                  marginTop: 8,
                  fontFamily: fonts.display,
                  fontSize: 20,
                  fontWeight: 520,
                  color: colors.muted,
                  lineHeight: 1.3,
                }}
              >
                {card.subtext}
              </div>
            ) : null}
          </div>
        );
      })}

      {/* Shot-driven automatic chapter slates (compact 2.8s reveal at shot start) */}
      {shotChapters.map((shot, idx) => {
        const slateEnd = Math.min(shot.endSec, shot.startSec + 2.8);
        const coveredByExplicit = explicitChapterOverlays.some(
          (ov) => ov.startSec <= shot.startSec + 0.5 && ov.endSec >= shot.startSec
        );
        // A beat that already carries its own headline card (storyboarded explainers put one on
        // every shot) owns the top-left text slot; stacking an automatic slate there collides.
        // The chapter still reaches YouTube via the mixed MP4's chapter metadata.
        const headlinedBeat = (editorial?.overlays ?? []).some(
          (ov) => ov.kind !== "chapter" && ov.startSec < slateEnd && ov.endSec > shot.startSec
        );
        if (headlinedBeat) return null;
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

      {/* All non-title editorial overlays (chapter, date-stamp, metric, lower-third, callout, end-card) */}
      <OverlayDeck
        overlays={editorial?.overlays}
        accentColor={accent}
        shortsSafeArea={false}
        skipKinds={["title"]}
        palette={colors}
        fonts={fonts}
        imageBaseUrl={cutawayBaseUrl}
        imageUrlMap={cutawayUrlMap}
      />

      {/* Subtle broadcast subtitle bar */}
      {burnCaptions && plateManifest?.dialogue && plateManifest.dialogue.length > 0 ? (
        captionPreset && captionPreset !== "word-highlight" ? (
          <CaptionLayer
            dialogue={plateManifest.dialogue}
            accentColor={accent}
            wordHighlight={wordHighlight}
            shortsSafeArea={false}
            preset={captionPreset}
            palette={colors}
            fonts={fonts}
          />
        ) : (
          <WordHighlightCaptions
            dialogue={plateManifest.dialogue}
            accentColor={accent}
            wordHighlight={wordHighlight}
            shortsSafeArea={false}
          />
        )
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
