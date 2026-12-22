import React from "react";
import { useEditorialLocale } from "./locale/LocaleContext";
import { lowerThirdAnchor, mirrorOverlaysForRtl } from "./locale/locale-logic";
import { AbsoluteFill, getRemotionEnvironment, Img, spring, useCurrentFrame, useVideoConfig } from "remotion";
import {
  COLORS,
  FONT_DISPLAY,
  FONT_MONO,
  progress,
  resolveHttpAssetUrl,
  safeInterpolate,
  secToFrame,
  windowEnvelope,
  type EditorialPalette,
  type ResolvedFonts,
} from "../design-tokens";
import { createExplainerContext, isExplainerOverlayKind, renderExplainerOverlay } from "./explainer";

/** End-screen slot guides show in Remotion Studio only — never burned into a render. */
function showEndScreenGuides(): boolean {
  const env = getRemotionEnvironment();
  return env.isStudio && !env.isRendering;
}
import type {
  EditorialCutawayCard,
  EditorialOverlayCard,
  OverlayCardPosition,
  PlateDialogueEntry,
  WordTimestamp,
} from "../types";

// ---------------------------------------------------------------------------
// StudioBackdrop — Reusable atmospheric studio/cosmic backdrop (used standalone
// or visible behind premultiplied alpha Aura3D plates).
// ---------------------------------------------------------------------------
export interface StudioBackdropProps {
  readonly accentColor?: string;
  readonly children?: React.ReactNode;
}

export const StudioBackdrop: React.FC<StudioBackdropProps> = ({
  accentColor = COLORS.accent,
  children,
}) => {
  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(circle at 22% 16%, #112945 0%, ${COLORS.bgAlt} 44%, ${COLORS.bg} 100%)`,
        color: COLORS.fg,
        fontFamily: FONT_DISPLAY,
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          left: -260,
          top: -320,
          width: 860,
          height: 860,
          borderRadius: "50%",
          background: accentColor,
          filter: "blur(180px)",
          opacity: 0.14,
          pointerEvents: "none",
        }}
      />
      <div
        style={{
          position: "absolute",
          right: -240,
          bottom: -300,
          width: 780,
          height: 780,
          borderRadius: "50%",
          background: COLORS.green,
          filter: "blur(190px)",
          opacity: 0.09,
          pointerEvents: "none",
        }}
      />
      {children}
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------------------
// 1. AnimatedLine — Masked upward typographic reveal driven strictly by frame.
// ---------------------------------------------------------------------------
export interface AnimatedLineProps {
  readonly text: string;
  readonly startFrame?: number;
  readonly durationFrames?: number;
  readonly fontSize?: number;
  readonly fontWeight?: number;
  readonly color?: string;
  readonly letterSpacing?: number;
  readonly lineHeight?: number;
  readonly maxWidth?: number | string;
  readonly textAlign?: "left" | "center" | "right";
  readonly style?: React.CSSProperties;
  /** Readcheck role emitted as `data-rc` on the text node (default "headline"). */
  readonly rcRole?: string;
}

export const AnimatedLine: React.FC<AnimatedLineProps> = ({
  text,
  startFrame = 0,
  durationFrames = 22,
  fontSize = 84,
  fontWeight = 780,
  color = COLORS.fg,
  letterSpacing = -2.4,
  lineHeight = 1.06,
  maxWidth = "100%",
  textAlign = "left",
  style,
  rcRole = "headline",
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  const springVal = spring({
    frame: Math.max(0, frame - startFrame),
    fps,
    config: { damping: 24, stiffness: 170, mass: 0.9 },
  });
  const reveal =
    durationFrames > 0
      ? Math.min(1, progress(frame, startFrame, startFrame + durationFrames) * 0.4 + springVal * 0.6)
      : springVal;

  const translateY = (1 - reveal) * Math.max(24, fontSize * 0.95);

  return (
    <div
      style={{
        overflow: "hidden",
        maxWidth,
        textAlign,
        ...style,
      }}
    >
      <div
        data-rc={rcRole}
        style={{
          fontFamily: FONT_DISPLAY,
          fontSize,
          fontWeight,
          color,
          letterSpacing,
          lineHeight,
          opacity: reveal,
          transform: `translate3d(0, ${translateY.toFixed(2)}px, 0)`,
          willChange: "transform, opacity",
        }}
      >
        {text}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. OneTakeWipe — Smooth continuity carry transition (AuraOne motion signature).
// ---------------------------------------------------------------------------
export interface OneTakeWipeProps {
  readonly startFrame?: number;
  readonly endFrame?: number;
  readonly direction?: "left" | "right" | "up" | "down";
  readonly distance?: number;
  readonly accentColor?: string;
  readonly showAccentRule?: boolean;
  readonly children: React.ReactNode;
  readonly style?: React.CSSProperties;
}

export const OneTakeWipe: React.FC<OneTakeWipeProps> = ({
  startFrame = 0,
  endFrame,
  direction = "left",
  distance = 96,
  accentColor = COLORS.accent,
  showAccentRule = false,
  children,
  style,
}) => {
  const frame = useCurrentFrame();
  const enter = progress(frame, startFrame, startFrame + 24);
  const exit = endFrame != null ? progress(frame, endFrame - 20, endFrame) : 0;
  const opacity = Math.max(0, Math.min(1, enter * (1 - exit)));

  const offsetIn = (1 - enter) * distance;
  const offsetOut = exit * distance * 0.65;

  let tx = 0;
  let ty = 0;
  if (direction === "left") {
    tx = -offsetIn + offsetOut;
  } else if (direction === "right") {
    tx = offsetIn - offsetOut;
  } else if (direction === "up") {
    ty = offsetIn - offsetOut;
  } else {
    ty = -offsetIn + offsetOut;
  }

  return (
    <div
      style={{
        position: "relative",
        opacity,
        transform: `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0)`,
        ...style,
      }}
    >
      {showAccentRule ? (
        <div
          style={{
            height: 4,
            width: `${(enter * 100).toFixed(1)}%`,
            maxWidth: 160,
            borderRadius: 999,
            backgroundColor: accentColor,
            boxShadow: `0 0 22px ${accentColor}`,
            marginBottom: 16,
          }}
        />
      ) : null}
      {children}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 3. LowerThird — Clean documentary broadcast lower third.
// ---------------------------------------------------------------------------
export interface LowerThirdProps {
  readonly headline: string;
  readonly subtext?: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly accentColor?: string;
  readonly position?: "bottom-left" | "bottom-right" | "top-left";
  readonly bottomOffset?: number;
  readonly sideOffset?: number;
}

export const LowerThird: React.FC<LowerThirdProps> = ({
  headline,
  subtext,
  startSec,
  endSec,
  accentColor = COLORS.accent,
  position = "bottom-left",
  bottomOffset = 156,
  sideOffset = 72,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width;

  const startFrame = secToFrame(startSec, fps);
  const endFrame = secToFrame(endSec, fps);
  if (frame < startFrame || frame > endFrame) return null;

  const env = windowEnvelope(frame, startFrame, endFrame, 16, 14);
  const barSpring = spring({
    frame: Math.max(0, frame - startFrame),
    fps,
    config: { damping: 22, stiffness: 190 },
  });
  const slideX = (1 - env) * (position === "bottom-right" ? 36 : -36);

  const posStyle: React.CSSProperties =
    position === "top-left"
      ? { top: isPortrait ? 132 : 84, left: sideOffset }
      : position === "bottom-right"
        ? { bottom: bottomOffset, right: sideOffset }
        : { bottom: bottomOffset, left: sideOffset };

  return (
    <div
      style={{
        position: "absolute",
        ...posStyle,
        maxWidth: isPortrait ? width - sideOffset - 140 : 860,
        opacity: env,
        transform: `translate3d(${slideX.toFixed(2)}px, 0, 0)`,
        display: "flex",
        alignItems: "stretch",
        gap: 18,
        padding: isPortrait ? "18px 24px" : "20px 28px",
        borderRadius: 14,
        backgroundColor: COLORS.surfaceGlass,
        border: `1px solid ${COLORS.border}`,
        backdropFilter: "blur(14px)",
        boxShadow: "0 18px 48px rgba(0, 0, 0, 0.45)",
      }}
    >
      <div
        style={{
          width: 5,
          borderRadius: 999,
          backgroundColor: accentColor,
          boxShadow: `0 0 18px ${accentColor}`,
          transform: `scaleY(${Math.max(0, Math.min(1, barSpring)).toFixed(3)})`,
          transformOrigin: "top center",
          flexShrink: 0,
        }}
      />
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div
          data-rc="headline"
          style={{
            fontFamily: FONT_DISPLAY,
            fontSize: isPortrait ? 32 : 34,
            fontWeight: 780,
            letterSpacing: -0.6,
            color: COLORS.fg,
            lineHeight: 1.12,
          }}
        >
          {headline}
        </div>
        {subtext ? (
          <div
            data-rc="subtext"
            style={{
              fontFamily: FONT_DISPLAY,
              fontSize: isPortrait ? 22 : 21,
              fontWeight: 500,
              color: COLORS.muted,
              lineHeight: 1.25,
            }}
          >
            {subtext}
          </div>
        ) : null}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 4. ChapterSlate — Editorial chapter heading for mini-docs & episodes.
// ---------------------------------------------------------------------------
export interface ChapterSlateProps {
  readonly chapterNumber?: number | string;
  readonly headline: string;
  readonly subtext?: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly accentColor?: string;
  readonly compact?: boolean;
}

export const ChapterSlate: React.FC<ChapterSlateProps> = ({
  chapterNumber,
  headline,
  subtext,
  startSec,
  endSec,
  accentColor = COLORS.accent,
  compact = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width;

  const startFrame = secToFrame(startSec, fps);
  const endFrame = secToFrame(endSec, fps);
  if (frame < startFrame || frame > endFrame) return null;

  const env = windowEnvelope(frame, startFrame, endFrame, 18, 16);
  const ruleProgress = progress(frame, startFrame + 4, startFrame + 26);

  const eyebrow =
    chapterNumber != null
      ? `CHAPTER ${String(chapterNumber).padStart(2, "0")}`
      : "CHAPTER";

  if (compact) {
    return (
      <div
        style={{
          position: "absolute",
          top: isPortrait ? 140 : 76,
          left: isPortrait ? 48 : 88,
          right: isPortrait ? 136 : 88,
          opacity: env,
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            display: "inline-flex",
            flexDirection: "column",
            gap: 10,
            padding: "18px 26px",
            borderRadius: 14,
            backgroundColor: COLORS.surfaceGlass,
            border: `1px solid ${COLORS.border}`,
            backdropFilter: "blur(14px)",
            maxWidth: isPortrait ? width - 190 : 920,
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              fontFamily: FONT_MONO,
              fontSize: 22,
              lineHeight: "30px",
              fontWeight: 700,
              letterSpacing: 3,
              color: accentColor,
            }}
          >
            <span data-rc="eyebrow">{eyebrow}</span>
            <span
              style={{
                height: 2,
                width: Math.round(72 * ruleProgress),
                backgroundColor: accentColor,
                borderRadius: 999,
              }}
            />
          </div>
          <AnimatedLine
            text={headline}
            startFrame={startFrame + 3}
            fontSize={isPortrait ? 38 : 42}
            fontWeight={800}
            letterSpacing={-1.2}
          />
          {subtext ? (
            <div data-rc="subtext" style={{ fontSize: 24, color: COLORS.muted, lineHeight: 1.3 }}>{subtext}</div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        paddingLeft: isPortrait ? 56 : 140,
        paddingRight: isPortrait ? 136 : 180,
        background: `linear-gradient(90deg, rgba(6, 11, 20, ${(0.86 * env).toFixed(3)}) 0%, rgba(6, 11, 20, ${(0.45 * env).toFixed(3)}) 65%, rgba(6, 11, 20, 0) 100%)`,
        opacity: env,
        pointerEvents: "none",
      }}
    >
      <div
        data-rc="eyebrow"
        style={{
          fontFamily: FONT_MONO,
          fontSize: 24,
          lineHeight: "30px",
          fontWeight: 700,
          letterSpacing: 4,
          color: accentColor,
          marginBottom: 16,
        }}
      >
        {eyebrow}
      </div>
      <div
        style={{
          height: 4,
          width: Math.round((isPortrait ? 160 : 220) * ruleProgress),
          backgroundColor: accentColor,
          borderRadius: 999,
          boxShadow: `0 0 24px ${accentColor}`,
          marginBottom: 26,
        }}
      />
      <AnimatedLine
        text={headline}
        startFrame={startFrame + 4}
        fontSize={isPortrait ? 64 : 82}
        fontWeight={830}
        letterSpacing={-2.5}
        maxWidth={isPortrait ? 840 : 1280}
      />
      {subtext ? (
        <div
          data-rc="subtext"
          style={{
            marginTop: 20,
            fontSize: isPortrait ? 28 : 32,
            color: COLORS.muted,
            maxWidth: isPortrait ? 800 : 1080,
            lineHeight: 1.32,
            opacity: progress(frame, startFrame + 10, startFrame + 28),
          }}
        >
          {subtext}
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

// ---------------------------------------------------------------------------
// 5. DateStampBadge — Historical date/year callout pill.
// ---------------------------------------------------------------------------
export interface DateStampBadgeProps {
  readonly dateText: string;
  readonly subtext?: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly accentColor?: string;
  readonly position?: "top-left" | "top-right" | "bottom-left";
  readonly shortsSafeArea?: boolean;
}

export const DateStampBadge: React.FC<DateStampBadgeProps> = ({
  dateText,
  subtext,
  startSec,
  endSec,
  accentColor = COLORS.amber,
  position = "top-left",
  shortsSafeArea = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width;

  const startFrame = secToFrame(startSec, fps);
  const endFrame = secToFrame(endSec, fps);
  if (frame < startFrame || frame > endFrame) return null;

  const env = windowEnvelope(frame, startFrame, endFrame, 12, 12);
  const pop = spring({
    frame: Math.max(0, frame - startFrame),
    fps,
    config: { damping: 20, stiffness: 220 },
  });

  const rightInset = shortsSafeArea ? 136 : isPortrait ? 48 : 76;
  const bottomInset = shortsSafeArea ? 300 : 136;

  const posStyle: React.CSSProperties =
    position === "top-right"
      ? { top: isPortrait ? 132 : 76, right: rightInset }
      : position === "bottom-left"
        ? { bottom: bottomInset, left: isPortrait ? 48 : 76 }
        : { top: isPortrait ? 132 : 76, left: isPortrait ? 48 : 76 };

  return (
    <div
      style={{
        position: "absolute",
        ...posStyle,
        opacity: env,
        transform: `scale(${(0.9 + 0.1 * pop).toFixed(3)}) translate3d(0, ${((1 - pop) * -14).toFixed(2)}px, 0)`,
        display: "inline-flex",
        alignItems: "center",
        gap: 14,
        padding: isPortrait ? "14px 22px" : "14px 24px",
        borderRadius: 999,
        backgroundColor: COLORS.surfaceGlass,
        border: `1px solid ${accentColor}`,
        boxShadow: `0 12px 36px rgba(0,0,0,0.45), 0 0 24px rgba(246, 193, 90, 0.16)`,
        backdropFilter: "blur(12px)",
      }}
    >
      <span
        style={{
          width: 11,
          height: 11,
          borderRadius: "50%",
          backgroundColor: accentColor,
          boxShadow: `0 0 12px ${accentColor}`,
          flexShrink: 0,
        }}
      />
      <span
        data-rc="date"
        style={{
          fontFamily: FONT_MONO,
          fontSize: isPortrait ? 26 : 24,
          fontWeight: 780,
          letterSpacing: 1.5,
          color: COLORS.fg,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {dateText}
      </span>
      {subtext ? (
        <span
          data-rc="subtext"
          style={{
            fontFamily: FONT_DISPLAY,
            fontSize: isPortrait ? 20 : 19,
            fontWeight: 550,
            color: COLORS.muted,
            borderLeft: `1px solid ${COLORS.border}`,
            paddingLeft: 14,
          }}
        >
          {subtext}
        </span>
      ) : null}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 6. MetricBadge — Tabular-nums scientific / telemetry / scale callout.
// ---------------------------------------------------------------------------
export interface MetricBadgeProps {
  readonly value: string;
  readonly label: string;
  readonly subtext?: string;
  readonly startSec: number;
  readonly endSec: number;
  readonly accentColor?: string;
  readonly position?: OverlayCardPosition;
  readonly shortsSafeArea?: boolean;
}

export const MetricBadge: React.FC<MetricBadgeProps> = ({
  value,
  label,
  subtext,
  startSec,
  endSec,
  accentColor = COLORS.accent,
  position = "top-right",
  shortsSafeArea = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width;

  const startFrame = secToFrame(startSec, fps);
  const endFrame = secToFrame(endSec, fps);
  if (frame < startFrame || frame > endFrame) return null;

  const env = windowEnvelope(frame, startFrame, endFrame, 14, 12);
  const pop = spring({
    frame: Math.max(0, frame - startFrame),
    fps,
    config: { damping: 22, stiffness: 200 },
  });

  const rightInset = shortsSafeArea ? 136 : isPortrait ? 48 : 76;
  const bottomInset = shortsSafeArea ? 308 : 144;

  const posStyle: React.CSSProperties =
    position === "top-left"
      ? { top: isPortrait ? 140 : 80, left: isPortrait ? 48 : 76 }
      : position === "bottom-left"
        ? { bottom: bottomInset, left: isPortrait ? 48 : 76 }
        : position === "bottom-center"
          ? { bottom: bottomInset, left: "50%", transform: `translateX(-50%) scale(${(0.92 + 0.08 * pop).toFixed(3)})` }
          : position === "center"
            ? { top: "50%", left: "50%", transform: `translate(-50%, -50%) scale(${(0.92 + 0.08 * pop).toFixed(3)})` }
            : { top: isPortrait ? 140 : 80, right: rightInset };

  const defaultTransform =
    position === "bottom-center" || position === "center"
      ? posStyle.transform
      : `scale(${(0.92 + 0.08 * pop).toFixed(3)}) translate3d(0, ${((1 - pop) * 16).toFixed(2)}px, 0)`;

  return (
    <div
      style={{
        position: "absolute",
        ...posStyle,
        transform: defaultTransform,
        opacity: env,
        padding: isPortrait ? "18px 24px" : "20px 26px",
        minWidth: isPortrait ? 240 : 270,
        maxWidth: isPortrait ? width - 190 : 480,
        borderRadius: 16,
        backgroundColor: COLORS.surfaceGlass,
        border: `1px solid ${COLORS.border}`,
        borderLeft: `5px solid ${accentColor}`,
        boxShadow: "0 18px 48px rgba(0, 0, 0, 0.48)",
        backdropFilter: "blur(14px)",
        display: "flex",
        flexDirection: "column",
        gap: 6,
      }}
    >
      <div
        data-rc="value"
        style={{
          fontFamily: FONT_MONO,
          fontSize: isPortrait ? 42 : 44,
          fontWeight: 820,
          letterSpacing: -1,
          color: accentColor,
          fontVariantNumeric: "tabular-nums",
          lineHeight: 1.05,
        }}
      >
        {value}
      </div>
      <div
        data-rc="label"
        style={{
          fontFamily: FONT_DISPLAY,
          fontSize: 24,
          fontWeight: 720,
          color: COLORS.fg,
          lineHeight: 1.2,
        }}
      >
        {label}
      </div>
      {subtext ? (
        <div
          data-rc="subtext"
          style={{
            fontFamily: FONT_DISPLAY,
            fontSize: 17,
            color: COLORS.muted,
            lineHeight: 1.25,
          }}
        >
          {subtext}
        </div>
      ) : null}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 7. WordHighlightCaptions — Exact WordTimestamp[] or proportional fallback,
//    with YouTube Shorts safe-area margins (>=120px right, >=280px bottom).
// ---------------------------------------------------------------------------
export interface WordHighlightCaptionsProps {
  readonly dialogue: readonly PlateDialogueEntry[];
  readonly accentColor?: string;
  readonly wordHighlight?: boolean;
  /** Enforce YouTube Shorts safe-area margins (>=120px right inset, >=280px bottom inset). */
  readonly shortsSafeArea?: boolean;
  readonly showSpeaker?: boolean;
}

interface ResolvedWordToken {
  readonly word: string;
  readonly startTime: number;
  readonly endTime: number;
}

/**
 * Resolves exact WordTimestamp[] if present, or derives smooth proportional
 * word timing windows across [entry.startSec, entry.endSec] as a deterministic fallback.
 */
export function resolveDialogueWordTokens(entry: PlateDialogueEntry): readonly ResolvedWordToken[] {
  if (entry.words && entry.words.length > 0) {
    return entry.words.map((w: WordTimestamp) => ({
      word: w.word,
      startTime: w.startTime,
      endTime: Math.max(w.startTime + 0.04, w.endTime),
    }));
  }

  const rawWords = entry.text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (rawWords.length === 0) return [];

  const totalDur = Math.max(0.25, entry.endSec - entry.startSec);
  const weights = rawWords.map((w) => Math.max(2, w.replace(/[^a-zA-Z0-9]/g, "").length + 1));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);

  let cursor = entry.startSec;
  return rawWords.map((word, idx) => {
    const share = (weights[idx] / totalWeight) * totalDur;
    const startTime = cursor;
    const endTime = idx === rawWords.length - 1 ? entry.endSec : cursor + share;
    cursor = endTime;
    return { word, startTime, endTime };
  });
}

export const WordHighlightCaptions: React.FC<WordHighlightCaptionsProps> = ({
  dialogue,
  accentColor = COLORS.accent,
  wordHighlight = true,
  shortsSafeArea = false,
  showSpeaker = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width;
  const currentSec = frame / Math.max(1, fps);

  const activeEntry = dialogue.find(
    (entry) => currentSec >= entry.startSec && currentSec <= entry.endSec
  );
  if (!activeEntry) return null;

  const tokens = resolveDialogueWordTokens(activeEntry);
  if (tokens.length === 0) return null;

  const startFrame = secToFrame(activeEntry.startSec, fps);
  const endFrame = secToFrame(activeEntry.endSec, fps);
  const lineEnv = windowEnvelope(frame, startFrame, endFrame, 6, 6);

  // Locate active word index deterministically
  let activeWordIdx = tokens.findIndex(
    (t) => currentSec >= t.startTime && currentSec <= t.endTime
  );
  if (activeWordIdx < 0) {
    // Clamp to nearest already-started word so there are zero flicker gaps between words
    for (let i = tokens.length - 1; i >= 0; i -= 1) {
      if (currentSec >= tokens[i].startTime) {
        activeWordIdx = i;
        break;
      }
    }
    if (activeWordIdx < 0) activeWordIdx = 0;
  }

  // Group long lines into readable caption pages around activeWordIdx
  const wordsPerGroup = shortsSafeArea || isPortrait ? 6 : 12;
  const groupIdx = Math.floor(activeWordIdx / wordsPerGroup);
  const groupStart = groupIdx * wordsPerGroup;
  const visibleTokens = tokens.slice(groupStart, groupStart + wordsPerGroup);

  // YouTube Shorts UI safe-area insets: right >= 120px (136px), bottom >= 280px (300px)
  const containerStyle: React.CSSProperties = shortsSafeArea
    ? {
        position: "absolute",
        left: 48,
        right: 136,
        bottom: 300,
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 10,
        opacity: lineEnv,
        pointerEvents: "none",
      }
    : {
        position: "absolute",
        left: isPortrait ? 72 : 160,
        right: isPortrait ? 72 : 160,
        bottom: isPortrait ? 232 : 100,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 8,
        opacity: lineEnv,
        pointerEvents: "none",
      };

  return (
    <div style={containerStyle} data-shorts-safe={shortsSafeArea ? "true" : "false"}>
      {showSpeaker && activeEntry.speaker ? (
        <div
          data-rc="speaker"
          style={{
            fontFamily: FONT_MONO,
            fontSize: 22,
            lineHeight: "30px",
            fontWeight: 700,
            letterSpacing: 2,
            textTransform: "uppercase",
            color: accentColor,
            padding: "4px 12px",
            borderRadius: 999,
            backgroundColor: "rgba(7, 12, 21, 0.82)",
            border: `1px solid ${COLORS.border}`,
          }}
        >
          {activeEntry.speaker}
        </div>
      ) : null}

      <div
        data-rc="caption"
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: shortsSafeArea ? "flex-start" : "center",
          alignItems: "center",
          gap: shortsSafeArea ? "8px 10px" : "6px 10px",
          padding: shortsSafeArea ? "18px 22px" : "16px 28px",
          borderRadius: shortsSafeArea ? 20 : 16,
          backgroundColor: "rgba(7, 12, 21, 0.84)",
          border: `1px solid rgba(255, 255, 255, 0.14)`,
          boxShadow: "0 16px 42px rgba(0, 0, 0, 0.56)",
          maxWidth: "100%",
        }}
      >
        {visibleTokens.map((tok, localIdx) => {
          const globalIdx = groupStart + localIdx;
          const isActive = wordHighlight && globalIdx === activeWordIdx;
          const isSpoken = wordHighlight && globalIdx < activeWordIdx;
          const wordStartFrame = secToFrame(tok.startTime, fps);
          const pop = isActive
            ? spring({
                frame: Math.max(0, frame - wordStartFrame),
                fps,
                config: { damping: 18, stiffness: 280 },
              })
            : 0;

          return (
            <span
              key={`${activeEntry.id}-${globalIdx}-${tok.word}`}
              style={{
                fontFamily: FONT_DISPLAY,
                fontSize: shortsSafeArea ? 50 : isPortrait ? 44 : 38,
                fontWeight: isActive ? 860 : 740,
                lineHeight: 1.18,
                letterSpacing: shortsSafeArea ? -0.8 : -0.4,
                padding: isActive ? "2px 12px" : "2px 4px",
                borderRadius: 10,
                backgroundColor: isActive ? accentColor : "transparent",
                color: isActive
                  ? "#050A12"
                  : isSpoken
                    ? COLORS.fg
                    : wordHighlight
                      ? "rgba(247, 249, 252, 0.68)"
                      : COLORS.fg,
                textShadow: isActive ? "none" : "0 2px 10px rgba(0, 0, 0, 0.72)",
                transform: isActive ? `scale(${(1 + 0.05 * pop).toFixed(3)})` : "scale(1)",
                display: "inline-block",
              }}
            >
              {tok.word}
            </span>
          );
        })}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 8. ArchivalCutawayLayer — Renders EditorialCutawayCard[] in pip, split,
//    or full-frame layouts with frame border, caption bar & sourceCredit.
// ---------------------------------------------------------------------------
export interface ArchivalCutawayLayerProps {
  readonly cutaways?: readonly EditorialCutawayCard[];
  readonly cutawayBaseUrl?: string;
  readonly cutawayUrlMap?: Readonly<Record<string, string>>;
  readonly accentColor?: string;
  readonly shortsSafeArea?: boolean;
}

export const ArchivalCutawayLayer: React.FC<ArchivalCutawayLayerProps> = ({
  cutaways,
  cutawayBaseUrl,
  cutawayUrlMap,
  accentColor = COLORS.accent,
  shortsSafeArea = false,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width;
  const currentSec = frame / Math.max(1, fps);

  if (!cutaways || cutaways.length === 0) return null;

  const activeCards = cutaways.filter(
    (card) => currentSec >= card.startSec && currentSec <= card.endSec
  );
  if (activeCards.length === 0) return null;

  return (
    <>
      {activeCards.map((card) => {
        const startFrame = secToFrame(card.startSec, fps);
        const endFrame = secToFrame(card.endSec, fps);
        const env = windowEnvelope(frame, startFrame, endFrame, 14, 14);
        const enterSpring = spring({
          frame: Math.max(0, frame - startFrame),
          fps,
          config: { damping: 22, stiffness: 185 },
        });
        const kenBurns = safeInterpolate(frame, startFrame, endFrame, 1, 1.06);

        const mappedUrl = cutawayUrlMap?.[card.imagePath];
        const resolvedUrl =
          mappedUrl ??
          (/^(https?:|data:|blob:)/i.test(card.imagePath)
            ? card.imagePath
            : cutawayBaseUrl
              ? resolveHttpAssetUrl(cutawayBaseUrl, card.imagePath)
              : undefined);

        const imageNode = resolvedUrl ? (
          <Img
            src={resolvedUrl}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              transform: `scale(${kenBurns.toFixed(4)})`,
              display: "block",
            }}
          />
        ) : (
          <div
            style={{
              width: "100%",
              height: "100%",
              background: `linear-gradient(135deg, ${COLORS.surface}, ${COLORS.bgAlt})`,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 8,
              padding: 24,
              textAlign: "center",
              color: COLORS.muted,
              fontFamily: FONT_MONO,
              fontSize: 18,
            }}
          >
            <div style={{ color: accentColor, fontWeight: 700, letterSpacing: 2 }}>
              ARCHIVAL CUTAWAY
            </div>
            <div>{card.imagePath}</div>
          </div>
        );

        const captionFooter =
          card.caption || card.sourceCredit ? (
            <div
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                bottom: 0,
                padding: card.layout === "pip" ? "14px 18px" : "20px 28px",
                background:
                  "linear-gradient(to top, rgba(5, 10, 18, 0.94) 0%, rgba(5, 10, 18, 0.72) 72%, rgba(5, 10, 18, 0) 100%)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "flex-end",
                gap: 16,
              }}
            >
              <div
                style={{
                  fontFamily: FONT_DISPLAY,
                  fontSize: card.layout === "pip" ? 20 : 26,
                  fontWeight: 680,
                  color: COLORS.fg,
                  lineHeight: 1.25,
                }}
              >
                {card.caption || ""}
              </div>
              {card.sourceCredit ? (
                <div
                  style={{
                    fontFamily: FONT_MONO,
                    fontSize: card.layout === "pip" ? 14 : 16,
                    color: COLORS.muted,
                    letterSpacing: 0.8,
                    whiteSpace: "nowrap",
                    padding: "4px 10px",
                    borderRadius: 6,
                    backgroundColor: "rgba(9, 17, 30, 0.82)",
                    border: `1px solid ${COLORS.border}`,
                    flexShrink: 0,
                  }}
                >
                  {card.sourceCredit}
                </div>
              ) : null}
            </div>
          ) : null;

        if (card.layout === "full-frame") {
          return (
            <AbsoluteFill
              key={card.id}
              style={{
                opacity: env,
                backgroundColor: COLORS.bg,
                padding: isPortrait ? "132px 44px 308px 44px" : "56px 76px",
              }}
            >
              <div
                style={{
                  position: "relative",
                  width: "100%",
                  height: "100%",
                  borderRadius: 18,
                  overflow: "hidden",
                  border: `1.5px solid ${COLORS.border}`,
                  boxShadow: "0 28px 90px rgba(0, 0, 0, 0.65)",
                }}
              >
                {imageNode}
                {captionFooter}
              </div>
            </AbsoluteFill>
          );
        }

        if (card.layout === "split") {
          const panelStyle: React.CSSProperties = isPortrait
            ? {
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                height: Math.round(height * 0.48),
                transform: `translate3d(0, ${((1 - enterSpring) * -60).toFixed(2)}px, 0)`,
                borderBottom: `3px solid ${accentColor}`,
              }
            : {
                position: "absolute",
                top: 0,
                right: 0,
                bottom: 0,
                width: Math.round(width * 0.48),
                transform: `translate3d(${((1 - enterSpring) * 70).toFixed(2)}px, 0, 0)`,
                borderLeft: `3px solid ${accentColor}`,
              };

          return (
            <div
              key={card.id}
              style={{
                ...panelStyle,
                opacity: env,
                overflow: "hidden",
                backgroundColor: COLORS.bg,
                boxShadow: "0 0 60px rgba(0, 0, 0, 0.65)",
              }}
            >
              {imageNode}
              {captionFooter}
            </div>
          );
        }

        // Default layout: "pip"
        const pipWidth = isPortrait ? 440 : 540;
        const pipHeight = isPortrait ? 310 : 340;
        const pipRight = shortsSafeArea ? 136 : isPortrait ? 48 : 72;
        const pipTop = isPortrait ? 460 : 72;

        return (
          <div
            key={card.id}
            style={{
              position: "absolute",
              top: pipTop,
              right: pipRight,
              width: pipWidth,
              height: pipHeight,
              borderRadius: 16,
              overflow: "hidden",
              border: `1.5px solid rgba(247, 249, 252, 0.28)`,
              boxShadow: "0 22px 64px rgba(0, 0, 0, 0.62)",
              backgroundColor: COLORS.surface,
              opacity: env,
              transform: `scale(${(0.92 + 0.08 * enterSpring).toFixed(3)}) translate3d(${((1 - enterSpring) * 32).toFixed(2)}px, 0, 0)`,
            }}
          >
            {imageNode}
            {captionFooter}
          </div>
        );
      })}
    </>
  );
};

// ---------------------------------------------------------------------------
// 9. BrandBug — Subtle channel/brand watermark.
// ---------------------------------------------------------------------------
export interface BrandBugProps {
  readonly brandTitle?: string;
  readonly accentColor?: string;
  readonly position?: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  readonly shortsSafeArea?: boolean;
}

export const BrandBug: React.FC<BrandBugProps> = ({
  brandTitle = "AURAONE",
  accentColor = COLORS.accent,
  position = "bottom-left",
  shortsSafeArea = false,
}) => {
  const { width, height } = useVideoConfig();
  const isPortrait = height > width;
  const normalized = brandTitle.trim() || "AURAONE";

  // Text box must sit inside the readcheck safe zone (16:9 x 96–1824 / y 72–988;
  // 9:16 x 72–1008 / y 140–1700); the pill's 8px/16px padding sits outside the text box.
  const rightInset = shortsSafeArea ? 136 : isPortrait ? 64 : 88;
  const bottomInset = shortsSafeArea ? 300 : isPortrait ? 232 : 100;
  const topInset = isPortrait ? 140 : 66;
  const leftInset = isPortrait ? 64 : 88;

  const posStyle: React.CSSProperties =
    position === "top-left"
      ? { top: topInset, left: leftInset }
      : position === "top-right"
        ? { top: topInset, right: rightInset }
        : position === "bottom-right"
          ? { bottom: bottomInset, right: rightInset }
          : { bottom: bottomInset, left: leftInset };

  const isAuraOne = normalized.toUpperCase() === "AURAONE";

  return (
    <div
      style={{
        position: "absolute",
        ...posStyle,
        display: "inline-flex",
        alignItems: "center",
        gap: 10,
        padding: "8px 16px",
        borderRadius: 999,
        backgroundColor: "rgba(7, 12, 21, 0.56)",
        border: "1px solid rgba(255, 255, 255, 0.12)",
        fontFamily: FONT_DISPLAY,
        fontSize: 24,
        lineHeight: "30px",
        fontWeight: 800,
        letterSpacing: 3,
        color: "rgba(247, 249, 252, 0.88)",
        pointerEvents: "none",
      }}
    >
      <span
        style={{
          width: 8,
          height: 8,
          borderRadius: "50%",
          backgroundColor: accentColor,
          boxShadow: `0 0 12px ${accentColor}`,
        }}
      />
      {isAuraOne ? (
        <span data-rc="brand">
          AURA<span style={{ color: accentColor }}>ONE</span>
        </span>
      ) : (
        <span data-rc="brand">{normalized.toUpperCase()}</span>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 10. OverlayDeck — Unified renderer for EditorialOverlayCard[] across scenes.
// ---------------------------------------------------------------------------
export interface OverlayDeckProps {
  readonly overlays?: readonly EditorialOverlayCard[];
  readonly accentColor?: string;
  readonly shortsSafeArea?: boolean;
  readonly skipKinds?: readonly EditorialOverlayCard["kind"][];
  /** Style Pack palette for explainer overlays (defaults to COLORS). */
  readonly palette?: EditorialPalette;
  /** Style Pack fonts for explainer overlays (defaults to the stock stacks). */
  readonly fonts?: ResolvedFonts;
  /** Base URL / explicit map for explainer image payloads (polaroid, halftone-panel). */
  readonly imageBaseUrl?: string;
  readonly imageUrlMap?: Readonly<Record<string, string>>;
}

const BASE_OVERLAY_KINDS: ReadonlySet<string> = new Set([
  "title",
  "chapter",
  "lower-third",
  "date-stamp",
  "callout",
  "metric",
  "end-card",
]);
const warnedUnknownKinds = new Set<string>();

function warnUnknownOverlayKind(kind: string): void {
  if (warnedUnknownKinds.has(kind)) return;
  warnedUnknownKinds.add(kind);
  console.warn(`[OverlayDeck] unknown overlay kind "${kind}" — card not rendered`);
}

export const OverlayDeck: React.FC<OverlayDeckProps> = ({
  overlays,
  accentColor = COLORS.accent,
  shortsSafeArea = false,
  skipKinds,
  palette,
  fonts,
  imageBaseUrl,
  imageUrlMap,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames, fps, width, height } = useVideoConfig();
  const isPortrait = height > width;
  const currentSec = frame / Math.max(1, fps);
  const { rtl } = useEditorialLocale();

  if (!overlays || overlays.length === 0) return null;
  overlays = mirrorOverlaysForRtl(overlays, rtl);

  const explainerCtx = overlays.some((card) => isExplainerOverlayKind(card.kind))
    ? createExplainerContext({
        frame,
        fps,
        width,
        height,
        accentColor,
        shortsSafeArea,
        palette,
        fonts,
        imageBaseUrl,
        imageUrlMap,
      })
    : null;

  return (
    <>
      {overlays.map((card, idx) => {
        if (skipKinds?.includes(card.kind)) return null;
        if (currentSec < card.startSec || currentSec > card.endSec) return null;

        if (isExplainerOverlayKind(card.kind)) {
          return explainerCtx ? renderExplainerOverlay(card, explainerCtx) : null;
        }
        if (!BASE_OVERLAY_KINDS.has(card.kind)) {
          warnUnknownOverlayKind(card.kind);
          return null;
        }

        if (card.kind === "lower-third") {
          return (
            <LowerThird
              key={card.id}
              headline={card.headline}
              subtext={card.subtext}
              startSec={card.startSec}
              endSec={card.endSec}
              accentColor={accentColor}
              position={lowerThirdAnchor(rtl && card.position === "top-right" ? "top-left" : card.position, rtl)}
              bottomOffset={shortsSafeArea ? 312 : 164}
              sideOffset={isPortrait ? 48 : 76}
            />
          );
        }

        if (card.kind === "chapter") {
          return (
            <ChapterSlate
              key={card.id}
              chapterNumber={idx + 1}
              headline={card.headline}
              subtext={card.subtext}
              startSec={card.startSec}
              endSec={card.endSec}
              accentColor={accentColor}
              compact={isPortrait}
            />
          );
        }

        if (card.kind === "date-stamp") {
          return (
            <DateStampBadge
              key={card.id}
              dateText={card.headline}
              subtext={card.subtext}
              startSec={card.startSec}
              endSec={card.endSec}
              accentColor={COLORS.amber}
              position={
                card.position === "top-right" || card.position === "bottom-left"
                  ? card.position
                  : "top-left"
              }
              shortsSafeArea={shortsSafeArea}
            />
          );
        }

        if (card.kind === "metric") {
          return (
            <MetricBadge
              key={card.id}
              value={card.metricValue ?? card.headline}
              label={card.metricValue ? card.headline : (card.subtext ?? "")}
              subtext={card.metricValue ? card.subtext : undefined}
              startSec={card.startSec}
              endSec={card.endSec}
              accentColor={accentColor}
              position={card.position ?? "top-right"}
              shortsSafeArea={shortsSafeArea}
            />
          );
        }

        if (card.kind === "end-card") {
          const startFrame = secToFrame(card.startSec, fps);
          const endFrame = secToFrame(card.endSec, fps);
          // A card that runs to the end of the film holds; fading it would flash the bare 3D scene.
          const holds = endFrame >= durationInFrames - 2;
          const env = windowEnvelope(frame, startFrame, holds ? endFrame + 12 : endFrame, 16, 10);
          return (
            <AbsoluteFill
              key={card.id}
              style={{
                background:
                  "linear-gradient(180deg, rgba(6, 11, 20, 0.88) 0%, rgba(6, 11, 20, 0.72) 55%, rgba(6, 11, 20, 0.92) 100%)",
                opacity: env,
                // Top padding clears the top-right brand bug (y 66–96) so the eyebrow never collides.
                padding: isPortrait ? "200px 72px 300px 72px" : "120px 100px 110px 100px",
                justifyContent: "space-between",
                pointerEvents: "none",
              }}
            >
              <div>
                <div
                  data-rc="eyebrow"
                  style={{
                    display: "inline-block",
                    fontFamily: FONT_MONO,
                    fontSize: 24,
                    lineHeight: "30px",
                    letterSpacing: 3,
                    color: accentColor,
                    marginBottom: 14,
                  }}
                >
                  {/next/i.test(`${card.headline} ${card.subtext ?? ""}`) ? "UP NEXT" : "THANKS FOR WATCHING"}
                </div>
                <AnimatedLine
                  text={card.headline}
                  startFrame={startFrame + 3}
                  fontSize={isPortrait ? 56 : 64}
                  fontWeight={820}
                  letterSpacing={-1.8}
                />
                {card.subtext ? (
                  <div data-rc="subtext" style={{ marginTop: 14, fontSize: 26, color: COLORS.muted }}>
                    {card.subtext}
                  </div>
                ) : null}
              </div>

              {/* YouTube 16:9 20-second end-screen safe-zone framing. The labelled guides are a
                  Studio aid only; renders keep the same space empty for YouTube's own elements. */}
              {!isPortrait && !showEndScreenGuides() ? <div aria-hidden style={{ height: 315, marginBottom: 32 }} /> : null}
              {!isPortrait && showEndScreenGuides() ? (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 48,
                    marginBottom: 32,
                  }}
                >
                  <div
                    style={{
                      width: 560,
                      height: 315,
                      borderRadius: 18,
                      border: `1.5px dashed rgba(88, 216, 255, 0.42)`,
                      backgroundColor: "rgba(9, 17, 30, 0.45)",
                      display: "flex",
                      alignItems: "flex-end",
                      padding: 20,
                      fontFamily: FONT_MONO,
                      fontSize: 15,
                      color: COLORS.muted,
                    }}
                  >
                    <span data-rc="background">NEXT EPISODE SLOT (YOUTUBE END-SCREEN SAFE ZONE)</span>
                  </div>
                  <div
                    style={{
                      width: 220,
                      height: 220,
                      borderRadius: "50%",
                      border: `1.5px dashed rgba(114, 226, 200, 0.45)`,
                      backgroundColor: "rgba(9, 17, 30, 0.45)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontFamily: FONT_MONO,
                      fontSize: 14,
                      color: COLORS.green,
                      letterSpacing: 1.5,
                    }}
                  >
                    <span data-rc="background">SUBSCRIBE</span>
                  </div>
                  <div
                    style={{
                      width: 560,
                      height: 315,
                      borderRadius: 18,
                      border: `1.5px dashed rgba(88, 216, 255, 0.42)`,
                      backgroundColor: "rgba(9, 17, 30, 0.45)",
                      display: "flex",
                      alignItems: "flex-end",
                      padding: 20,
                      fontFamily: FONT_MONO,
                      fontSize: 15,
                      color: COLORS.muted,
                    }}
                  >
                    <span data-rc="background">PLAYLIST SLOT (YOUTUBE END-SCREEN SAFE ZONE)</span>
                  </div>
                </div>
              ) : null}
            </AbsoluteFill>
          );
        }

        // "title" or "callout"
        const startFrame = secToFrame(card.startSec, fps);
        const endFrame = secToFrame(card.endSec, fps);
        const env = windowEnvelope(frame, startFrame, endFrame, 12, 12);
        // Card text must sit inside the readcheck safe zone and below the brand bug, which is
        // top-left in 9:16 (y 140–180) and top-right in 16:9 (y 66–96): anchor 9:16 top cards at
        // y 204 and 16:9 top-right cards at y 120 so neither collides with it.
        const rightInset = shortsSafeArea ? 136 : isPortrait ? 64 : 88;
        const bottomInset = shortsSafeArea ? 312 : 148;
        const sideInset = isPortrait ? 64 : 88;

        const posStyle: React.CSSProperties =
          card.position === "top-right"
            ? { top: isPortrait ? 204 : 120, right: rightInset }
            : card.position === "bottom-left"
              ? { bottom: bottomInset, left: sideInset }
              : card.position === "bottom-center"
                ? { bottom: bottomInset, left: "50%", transform: "translateX(-50%)" }
                : card.position === "center"
                  ? { top: "46%", left: "50%", transform: "translate(-50%, -50%)", textAlign: "center" }
                  : { top: isPortrait ? 204 : 80, left: sideInset };

        return (
          <div
            key={card.id}
            style={{
              position: "absolute",
              ...posStyle,
              maxWidth: isPortrait ? width - 190 : 960,
              opacity: env,
              padding: card.kind === "title" ? "22px 28px" : "16px 22px",
              borderRadius: 16,
              backgroundColor: COLORS.surfaceGlass,
              border: `1px solid ${card.kind === "title" ? accentColor : COLORS.border}`,
              boxShadow: "0 18px 54px rgba(0, 0, 0, 0.5)",
              backdropFilter: "blur(12px)",
            }}
          >
            <AnimatedLine
              text={card.headline}
              startFrame={startFrame + 2}
              fontSize={card.kind === "title" ? (isPortrait ? 48 : 54) : isPortrait ? 32 : 30}
              fontWeight={820}
              letterSpacing={-1.2}
            />
            {card.subtext ? (
              <div
                data-rc="subtext"
                style={{
                  marginTop: 8,
                  fontFamily: FONT_DISPLAY,
                  fontSize: isPortrait ? 22 : 21,
                  color: COLORS.muted,
                  lineHeight: 1.3,
                }}
              >
                {card.subtext}
              </div>
            ) : null}
          </div>
        );
      })}
    </>
  );
};
