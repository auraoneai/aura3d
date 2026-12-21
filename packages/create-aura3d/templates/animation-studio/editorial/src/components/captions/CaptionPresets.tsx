import React from "react";
import { spring, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, FONT_TOKENS, resolveFonts, secToFrame, windowEnvelope, type EditorialPalette, type ResolvedFonts } from "../../design-tokens";
import type { CaptionPresetId, PlateDialogueEntry } from "../../types";
import { WordHighlightCaptions, resolveDialogueWordTokens } from "../KineticOverlays";
import { captionPageFor, typewriterCharsAt, popGrowthPx } from "./caption-logic";

export interface CaptionLayerProps {
  readonly dialogue: readonly PlateDialogueEntry[];
  readonly preset?: CaptionPresetId;
  readonly accentColor?: string;
  readonly shortsSafeArea?: boolean;
  /** Only used by the word-highlight preset (existing behaviour). */
  readonly wordHighlight?: boolean;
  readonly showSpeaker?: boolean;
  readonly palette?: EditorialPalette;
  readonly fonts?: ResolvedFonts;
}

interface CaptionFrame {
  readonly entry: PlateDialogueEntry;
  readonly words: readonly { readonly word: string; readonly startTime: number; readonly endTime: number }[];
  readonly pageStart: number;
  readonly activeIdx: number;
  readonly env: number;
  readonly currentSec: number;
}

/** Placement box per aspect; Shorts reserves the right rail (≥ 120 px) and bottom bar (≥ 280 px). */
function captionPlacement(
  isPortrait: boolean,
  shortsSafeArea: boolean,
  anchor: "bottom" | "center" | "ticker"
): React.CSSProperties {
  // Text boxes must end inside the readcheck safe zone: 16:9 bottom edge ≤ 988 px (→ ≥ 92 px
  // from the bottom) and x 96–1824; 9:16 bottom ≤ 1700 px (→ ≥ 220 px) and x 72–1008.
  const right = shortsSafeArea ? 136 : isPortrait ? 72 : 160;
  const left = isPortrait ? 72 : 160;
  if (anchor === "center") {
    return { position: "absolute", left, right, top: isPortrait ? "50%" : "56%", transform: "translateY(-50%)" };
  }
  if (anchor === "ticker") {
    return { position: "absolute", left: 0, right: 0, bottom: shortsSafeArea ? 300 : isPortrait ? 232 : 100 };
  }
  return { position: "absolute", left, right, bottom: shortsSafeArea ? 300 : isPortrait ? 232 : 100 };
}

function useCaptionFrame(dialogue: readonly PlateDialogueEntry[], wordsPerPage: number): CaptionFrame | null {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentSec = frame / Math.max(1, fps);
  const entry = dialogue.find((e) => currentSec >= e.startSec && currentSec <= e.endSec);
  if (!entry) return null;
  const words = resolveDialogueWordTokens(entry);
  if (words.length === 0) return null;
  const { pageStart, activeIdx } = captionPageFor(words, currentSec, wordsPerPage);
  const env = windowEnvelope(frame, secToFrame(entry.startSec, fps), secToFrame(entry.endSec, fps), 5, 5);
  return { entry, words, pageStart, activeIdx, env, currentSec };
}

const SpeakerChip: React.FC<{ readonly name: string; readonly color: string; readonly font: string }> = ({ name, color, font }) => (
  <div
    data-rc="speaker"
    style={{
      alignSelf: "center",
      marginBottom: 8,
      padding: "4px 12px",
      borderRadius: 999,
      fontFamily: font,
      fontSize: 22,
      lineHeight: "30px",
      fontWeight: 700,
      letterSpacing: 2,
      textTransform: "uppercase",
      color,
      backgroundColor: "rgba(7, 12, 21, 0.82)",
    }}
  >
    {name}
  </div>
);

/**
 * Styled caption presets. `word-highlight` (and an unset preset) delegates to the existing
 * WordHighlightCaptions so default output is unchanged.
 */
export const CaptionLayer: React.FC<CaptionLayerProps> = ({
  dialogue,
  preset = "word-highlight",
  accentColor,
  shortsSafeArea = false,
  wordHighlight = true,
  showSpeaker = false,
  palette = COLORS,
  fonts = resolveFonts(),
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const isPortrait = height > width;
  const accent = accentColor ?? palette.accent;
  const wordsPerPage = preset === "outline-impact" ? (isPortrait ? 3 : 4) : preset === "lower-ticker" ? 14 : isPortrait || shortsSafeArea ? 6 : 10;
  const cf = useCaptionFrame(dialogue, wordsPerPage);

  if (preset === "word-highlight") {
    return (
      <WordHighlightCaptions
        dialogue={dialogue}
        accentColor={accent}
        wordHighlight={wordHighlight}
        shortsSafeArea={shortsSafeArea}
        showSpeaker={showSpeaker}
      />
    );
  }
  if (!cf) return null;

  const page = cf.words.slice(cf.pageStart, cf.pageStart + wordsPerPage);
  const pageText = page.map((w) => w.word).join(" ");
  const k = Math.min(width, height) / 1080;
  const speaker = showSpeaker && cf.entry.speaker ? <SpeakerChip name={cf.entry.speaker} color={accent} font={fonts.label} /> : null;

  switch (preset) {
    case "cinema-yellow": {
      const size = Math.round((isPortrait ? 54 : 46) * k);
      return (
        <div style={{ ...captionPlacement(isPortrait, shortsSafeArea, "bottom"), display: "flex", flexDirection: "column", alignItems: "center", opacity: cf.env, pointerEvents: "none" }}>
          {speaker}
          <div
            data-rc="caption"
            style={{
              fontFamily: fonts.display,
              fontSize: size,
              fontWeight: 800,
              lineHeight: 1.2,
              textAlign: "center",
              color: "#FFD60A",
              WebkitTextStroke: `${Math.max(2, Math.round(4 * k))}px #000`,
              paintOrder: "stroke fill",
              textShadow: "0 3px 12px rgba(0,0,0,0.6)",
            }}
          >
            {pageText}
          </div>
        </div>
      );
    }
    case "bold-box": {
      const size = Math.round((isPortrait ? 46 : 38) * k);
      return (
        <div style={{ ...captionPlacement(isPortrait, shortsSafeArea, "bottom"), display: "flex", flexDirection: "column", alignItems: "center", opacity: cf.env, pointerEvents: "none" }}>
          {speaker}
          <div
            data-rc="caption"
            style={{
              padding: `${Math.round(10 * k)}px ${Math.round(24 * k)}px`,
              borderRadius: 999,
              backgroundColor: "rgba(0, 0, 0, 0.88)",
              color: "#FFFFFF",
              fontFamily: fonts.body,
              fontSize: size,
              fontWeight: 800,
              lineHeight: 1.25,
              textAlign: "center",
              boxShadow: "0 10px 30px rgba(0,0,0,0.45)",
            }}
          >
            {pageText}
          </div>
        </div>
      );
    }
    case "karaoke-pop": {
      const size = Math.round((isPortrait ? 52 : 42) * k);
      return (
        <div style={{ ...captionPlacement(isPortrait, shortsSafeArea, "bottom"), display: "flex", flexDirection: "column", alignItems: "center", opacity: cf.env, pointerEvents: "none" }}>
          {speaker}
          <div data-rc="caption" style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: `4px ${Math.round(12 * k)}px`, lineHeight: 1.25 }}>
            {page.map((w, i) => {
              const idx = cf.pageStart + i;
              const active = idx === cf.activeIdx;
              const pop = active
                ? spring({ frame: Math.max(0, frame - secToFrame(w.startTime, fps)), fps, config: { damping: 14, stiffness: 320 } })
                : 0;
              // The scale pop widens the word; reserve that growth as side margin so the popped
              // word never eats the gap to its neighbours (rendered as "theMoon" before).
              const growPx = popGrowthPx(w.word, size, 0.12 * pop);
              return (
                <span
                  key={`${cf.entry.id}-${idx}`}
                  style={{
                    display: "inline-block",
                    margin: `0 ${growPx.toFixed(2)}px`,
                    fontFamily: fonts.display,
                    fontSize: size,
                    fontWeight: 900,
                    color: active ? accent : idx < cf.activeIdx ? "#FFFFFF" : "rgba(255,255,255,0.62)",
                    transform: `scale(${(1 + 0.12 * pop).toFixed(4)})`,
                    WebkitTextStroke: `${Math.max(2, Math.round(3 * k))}px rgba(0,0,0,0.85)`,
                    paintOrder: "stroke fill",
                    textShadow: "0 4px 14px rgba(0,0,0,0.55)",
                  }}
                >
                  {w.word}
                </span>
              );
            })}
          </div>
        </div>
      );
    }
    case "editorial-serif": {
      const size = Math.round((isPortrait ? 48 : 40) * k);
      return (
        <div style={{ ...captionPlacement(isPortrait, shortsSafeArea, "bottom"), display: "flex", flexDirection: "column", alignItems: "center", opacity: cf.env, pointerEvents: "none" }}>
          {speaker}
          <div
            data-rc="caption"
            style={{
              fontFamily: FONT_TOKENS["serif-italic"],
              fontStyle: "italic",
              fontSize: size,
              fontWeight: 500,
              lineHeight: 1.3,
              textAlign: "center",
              color: "#FFFFFF",
              textShadow: "0 2px 6px rgba(0,0,0,0.85), 0 0 24px rgba(0,0,0,0.55)",
            }}
          >
            {pageText}
          </div>
        </div>
      );
    }
    case "typewriter": {
      const size = Math.round((isPortrait ? 40 : 34) * k);
      const chars = typewriterCharsAt(page, cf.currentSec);
      const caretOn = Math.floor(frame / Math.max(1, Math.round(fps / 4))) % 2 === 0;
      return (
        <div style={{ ...captionPlacement(isPortrait, shortsSafeArea, "bottom"), display: "flex", flexDirection: "column", alignItems: "center", opacity: cf.env, pointerEvents: "none" }}>
          {speaker}
          <div
            data-rc="caption"
            style={{
              padding: `${Math.round(10 * k)}px ${Math.round(20 * k)}px`,
              backgroundColor: "rgba(10, 12, 16, 0.86)",
              borderRadius: 8,
              fontFamily: fonts.mono,
              fontSize: size,
              lineHeight: 1.35,
              color: "#F1F5F9",
              whiteSpace: "pre-wrap",
              textAlign: "left",
            }}
          >
            {pageText.slice(0, chars)}
            <span style={{ color: accent, opacity: caretOn ? 1 : 0 }}>{"\u258D"}</span>
          </div>
        </div>
      );
    }
    case "outline-impact": {
      const size = Math.round((isPortrait ? 92 : 72) * k);
      const active = cf.words[cf.activeIdx];
      const pop = active
        ? spring({ frame: Math.max(0, frame - secToFrame(active.startTime, fps)), fps, config: { damping: 13, stiffness: 300 } })
        : 1;
      return (
        <div style={{ ...captionPlacement(isPortrait, shortsSafeArea, isPortrait ? "center" : "bottom"), display: "flex", flexDirection: "column", alignItems: "center", opacity: cf.env, pointerEvents: "none" }}>
          {speaker}
          <div
            data-rc="caption"
            style={{
              fontFamily: FONT_TOKENS["condensed-impact"],
              fontSize: size,
              fontWeight: 900,
              lineHeight: 1.05,
              letterSpacing: 1,
              textTransform: "uppercase",
              textAlign: "center",
              color: "#FFFFFF",
              WebkitTextStroke: `${Math.max(3, Math.round(7 * k))}px #000`,
              paintOrder: "stroke fill",
              transform: `scale(${(0.94 + 0.06 * pop).toFixed(4)})`,
              textShadow: "0 6px 0 rgba(0,0,0,0.65)",
            }}
          >
            {page.map((w, i) => (
              <span key={`${cf.entry.id}-${cf.pageStart + i}`} style={{ color: cf.pageStart + i === cf.activeIdx ? accent : "#FFFFFF" }}>
                {i > 0 ? " " : ""}
                {w.word}
              </span>
            ))}
          </div>
        </div>
      );
    }
    case "lower-ticker": {
      const size = Math.round((isPortrait ? 34 : 30) * k);
      const barH = Math.round(size * 1.9);
      const startF = secToFrame(cf.entry.startSec, fps);
      const slide = Math.min(1, Math.max(0, (frame - startF) / Math.max(1, Math.round(0.3 * fps))));
      const tag = cf.entry.speaker ? cf.entry.speaker.toUpperCase() : "LIVE";
      return (
        <div style={{ ...captionPlacement(isPortrait, shortsSafeArea, "ticker"), height: barH, display: "flex", alignItems: "stretch", opacity: cf.env, pointerEvents: "none" }}>
          <div
            style={{
              flexShrink: 0,
              display: "flex",
              alignItems: "center",
              padding: `0 ${Math.round(22 * k)}px`,
              backgroundColor: accent,
              color: "#050A12",
              marginLeft: isPortrait ? 0 : 96,
            }}
          >
            <span data-rc="label" style={{ fontFamily: fonts.label, fontSize: Math.round(size * 0.8), fontWeight: 900, letterSpacing: 2, lineHeight: 1.2 }}>
              {tag}
            </span>
          </div>
          <div
            style={{
              flex: 1,
              overflow: "hidden",
              display: "flex",
              alignItems: "center",
              backgroundColor: "rgba(6, 10, 18, 0.9)",
              borderTop: `2px solid ${accent}`,
              marginRight: shortsSafeArea ? 136 : isPortrait ? 0 : 96,
            }}
          >
            <span
              data-rc="caption"
              style={{
                paddingLeft: Math.round(20 * k),
                fontFamily: fonts.body,
                fontSize: size,
                fontWeight: 700,
                lineHeight: 1.25,
                color: "#FFFFFF",
                whiteSpace: "nowrap",
                transform: `translate3d(${((1 - slide) * 60).toFixed(2)}px, 0, 0)`,
                opacity: slide,
              }}
            >
              {pageText}
            </span>
          </div>
        </div>
      );
    }
    default:
      return null;
  }
};
