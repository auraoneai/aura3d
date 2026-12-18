import React from "react";
import { useCurrentFrame, useVideoConfig } from "remotion";
import { Aura3DPlate } from "../components/Aura3DPlate";
import {
  AnimatedLine,
  BrandBug,
  OverlayDeck,
  StudioBackdrop,
} from "../components/KineticOverlays";
import { COLORS, FONT_DISPLAY, FONT_MONO, progress, resolveAccent } from "../design-tokens";
import type { EditorialCompositionProps } from "../types";

const DEFAULT_TARGETS = [
  { frame: 145, x: 420, y: 340, label: "Source inventory", result: "Source connected" },
  { frame: 405, x: 660, y: 488, label: "Record validation", result: "Records reviewed" },
  { frame: 700, x: 1020, y: 570, label: "Quality checks", result: "Ready to publish" },
] as const;

const CURSOR_KEYFRAMES = [
  { f: 0, x: 90, y: 90 },
  { f: 135, x: 420, y: 340 },
  { f: 195, x: 480, y: 360 },
  { f: 390, x: 660, y: 488 },
  { f: 460, x: 710, y: 508 },
  { f: 680, x: 1020, y: 570 },
  { f: 800, x: 1150, y: 650 },
] as const;

function sampleCursor(frame: number): { readonly x: number; readonly y: number } {
  for (let i = 1; i < CURSOR_KEYFRAMES.length; i += 1) {
    if (frame <= CURSOR_KEYFRAMES[i].f) {
      const a = CURSOR_KEYFRAMES[i - 1];
      const b = CURSOR_KEYFRAMES[i];
      const p = progress(frame, a.f, b.f);
      return { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p };
    }
  }
  return { x: 1150, y: 650 };
}

/**
 * Demo30 (1920×1080, 30fps) — Product walkthrough & framed 3D stage showcase.
 * Preserves the AuraOne zoomed cursor-walkthrough aesthetic while framing an
 * <Aura3DPlate> seamlessly whenever a rendered plate manifest is provided.
 */
export const Demo30: React.FC<EditorialCompositionProps> = ({
  title = "From scattered data to a clear decision",
  subtitle = "aura3d.local / studio-workflow",
  plateManifest,
  editorial,
  plateBaseUrl,
  plateVideoUrl,
}) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  const accent = resolveAccent(editorial);

  const hasPlate = Boolean(
    plateVideoUrl ||
      (plateManifest?.framePattern && plateBaseUrl && plateManifest.frameCount > 0) ||
      (plateManifest?.videoMp4 && plateBaseUrl)
  );

  const step = frame < 245 ? 0 : frame < 535 ? 1 : 2;
  const target = DEFAULT_TARGETS[step];
  const zoomIn = progress(frame, target.frame - 40, target.frame);
  const zoomOut = progress(frame, target.frame + 38, target.frame + 85);
  const zoom = 1 + 0.16 * zoomIn * (1 - zoomOut);
  const cursor = sampleCursor(frame);
  const completedCount = DEFAULT_TARGETS.filter((t) => frame > t.frame + 25).length;

  return (
    <StudioBackdrop accentColor={accent}>
      {/* Header headline */}
      <div style={{ position: "absolute", top: 64, left: 120, right: 120 }}>
        <AnimatedLine
          text={title}
          startFrame={0}
          durationFrames={22}
          fontSize={48}
          fontWeight={800}
          letterSpacing={-1.5}
        />
      </div>

      {/* Elevated application viewport frame */}
      <div
        style={{
          position: "absolute",
          left: 120,
          top: 172,
          width: 1680,
          height: 720,
          borderRadius: 28,
          border: `1px solid ${COLORS.border}`,
          backgroundColor: "#0B1525",
          overflow: "hidden",
          boxShadow: "0 45px 120px rgba(0, 0, 0, 0.62)",
        }}
      >
        {/* Window chrome bar */}
        <div
          style={{
            height: 62,
            backgroundColor: "#152337",
            borderBottom: `1px solid ${COLORS.border}`,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0 28px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ color: "#FF6B6B", fontSize: 16 }}>●</span>
            <span style={{ color: COLORS.amber, fontSize: 16 }}>●</span>
            <span style={{ color: COLORS.green, fontSize: 16 }}>●</span>
            <span
              style={{
                color: COLORS.muted,
                marginLeft: 24,
                fontFamily: FONT_MONO,
                fontSize: 19,
              }}
            >
              {subtitle}
            </span>
          </div>
          <div
            style={{
              fontFamily: FONT_MONO,
              fontSize: 18,
              color: accent,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            {Math.min(100, Math.round((frame / Math.max(1, durationInFrames - 1)) * 100))}%
          </div>
        </div>

        {/* Viewport body: either real Aura3D 6.4.1 plate or interactive workflow state */}
        {hasPlate ? (
          <div style={{ position: "relative", width: "100%", height: 658 }}>
            <Aura3DPlate
              plateManifest={plateManifest}
              plateBaseUrl={plateBaseUrl}
              plateVideoUrl={plateVideoUrl}
              scale={zoom}
              accentColor={accent}
            />
          </div>
        ) : (
          <div
            style={{
              position: "relative",
              height: 658,
              transform: `scale(${zoom.toFixed(4)})`,
              transformOrigin: `${Math.min(95, target.x / 14).toFixed(1)}% ${Math.min(92, target.y / 7).toFixed(1)}%`,
            }}
          >
            <div
              style={{
                position: "absolute",
                left: 56,
                top: 56,
                fontFamily: FONT_DISPLAY,
                fontSize: 38,
                fontWeight: 800,
              }}
            >
              Production pipeline readiness
            </div>
            <div
              style={{
                position: "absolute",
                left: 56,
                top: 118,
                fontSize: 22,
                color: COLORS.muted,
              }}
            >
              Deterministic workflow preview · supply plateManifest for live 3D capture
            </div>
            <div
              style={{
                position: "absolute",
                right: 76,
                top: 76,
                fontFamily: FONT_MONO,
                fontSize: 32,
                fontWeight: 760,
                color: accent,
                fontVariantNumeric: "tabular-nums",
              }}
            >
              {completedCount}/3 steps complete
            </div>

            <div
              style={{
                position: "absolute",
                left: 56,
                top: 214,
                width: 1568,
                backgroundColor: COLORS.surface,
                borderRadius: 20,
                border: `1px solid ${COLORS.border}`,
                overflow: "hidden",
              }}
            >
              {[
                "Source inventory",
                "Record validation",
                "Quality checks",
                "Broadcast export ready",
              ].map((row, idx) => {
                const isDone = idx < completedCount;
                const isCurrent = idx === completedCount;
                return (
                  <div
                    key={row}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      padding: "28px 36px",
                      borderBottom: idx < 3 ? "1px solid rgba(165,179,201,0.16)" : undefined,
                      fontSize: 25,
                      fontWeight: 620,
                    }}
                  >
                    <span>{row}</span>
                    <span
                      style={{
                        fontFamily: FONT_MONO,
                        fontSize: 21,
                        color: isDone ? COLORS.green : isCurrent ? accent : COLORS.muted,
                      }}
                    >
                      {isDone ? "COMPLETE" : isCurrent ? "IN PROGRESS" : "QUEUED"}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Deterministic cursor & click-ripple cues when in UI walkthrough mode */}
      {!hasPlate ? (
        <>
          <div
            style={{
              position: "absolute",
              left: 120 + cursor.x,
              top: 172 + cursor.y,
              transform: "translate(-3px, -3px)",
              fontSize: 40,
              color: accent,
              textShadow: `0 0 22px ${accent}`,
              pointerEvents: "none",
            }}
          >
            ➤
          </div>
          {DEFAULT_TARGETS.map((t) =>
            Math.abs(frame - t.frame) < 16 ? (
              <div
                key={t.frame}
                style={{
                  position: "absolute",
                  left: 120 + t.x,
                  top: 172 + t.y,
                  width: 112,
                  height: 112,
                  border: `4px solid ${accent}`,
                  borderRadius: "50%",
                  opacity: Math.max(0, 1 - Math.abs(frame - t.frame) / 16),
                  transform: "translate(-50%, -50%)",
                  pointerEvents: "none",
                }}
              />
            ) : null
          )}
        </>
      ) : null}

      <OverlayDeck overlays={editorial?.overlays} accentColor={accent} />

      <BrandBug brandTitle={editorial?.brandTitle} accentColor={accent} position="bottom-left" />

      <div
        style={{
          position: "absolute",
          right: 124,
          bottom: 62,
          fontFamily: FONT_MONO,
          fontSize: 20,
          color: COLORS.muted,
        }}
      >
        {hasPlate ? "Aura3D 6.4.1 Live Plate" : "Interactive walkthrough preview"}
      </div>
    </StudioBackdrop>
  );
};
