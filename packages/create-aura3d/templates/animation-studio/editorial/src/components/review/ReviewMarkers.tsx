import React from "react";
import { AbsoluteFill, Sequence, getRemotionEnvironment, useVideoConfig } from "remotion";
import type { EditorialReviewMarker } from "../../types";

/**
 * ReviewMarkers — dev-only layer for `editorial:studio` (ExplainerMotion P3-WP-3).
 *
 * Each `scene review` marker becomes a `<Sequence>` named after it (so it shows as a labelled
 * block on the Studio timeline) holding a small tag in the top-left corner for 1.5 s from its
 * timestamp. Mounted only in Remotion Studio: never in `remotion render` / compose output.
 */
export const REVIEW_MARKER_HOLD_SEC = 1.5;

/** True only in the interactive Studio (not rendering, not the Player). */
export function shouldShowReviewMarkers(markers: readonly EditorialReviewMarker[] | undefined): boolean {
  if (!markers || markers.length === 0) return false;
  const env = getRemotionEnvironment();
  return env.isStudio && !env.isRendering;
}

const AXIS_COLOR: Record<EditorialReviewMarker["axis"], string> = {
  story: "#F5B941",
  picture: "#58D8FF",
  performance: "#C38BFF",
  sound: "#7BE39A",
};

export const ReviewMarkers: React.FC<{ readonly markers: readonly EditorialReviewMarker[] }> = ({ markers }) => {
  const { fps, durationInFrames } = useVideoConfig();
  const hold = Math.max(1, Math.round(REVIEW_MARKER_HOLD_SEC * fps));
  const sorted = [...markers].sort((a, b) => a.t - b.t);
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {sorted.map((m, i) => {
        const from = Math.min(Math.max(0, Math.round(m.t * fps)), Math.max(0, durationInFrames - 1));
        const stack = sorted.slice(0, i).filter((p) => Math.abs(p.t - m.t) * fps < hold).length;
        const resolved = Boolean(m.resolvedBy);
        return (
          <Sequence key={`${m.id}-${i}`} from={from} durationInFrames={hold} name={`review ${m.blocking ? "BLOCK" : "note"} ${m.id} · ${m.axis}`} layout="none">
            <div
              style={{
                position: "absolute",
                left: 24,
                top: 24 + stack * 64,
                maxWidth: "46%",
                padding: "8px 12px",
                borderRadius: 6,
                background: "rgba(10, 12, 16, 0.86)",
                borderLeft: `6px solid ${m.blocking && !resolved ? "#FF5A5A" : AXIS_COLOR[m.axis]}`,
                color: "#F4F6FA",
                font: "500 20px/1.25 -apple-system, 'Segoe UI', Roboto, sans-serif",
                opacity: resolved ? 0.55 : 1,
              }}
            >
              <div style={{ fontSize: 14, letterSpacing: 0.4, color: AXIS_COLOR[m.axis] }}>
                {m.blocking ? "BLOCKING" : "NOTE"} · {m.id} · {m.axis} · {m.t.toFixed(2)}s{resolved ? ` · resolved by ${m.resolvedBy}` : ""}
              </div>
              <div>{m.note}</div>
            </div>
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
