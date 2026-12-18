import React from "react";
import { AbsoluteFill, Img, OffthreadVideo, useCurrentFrame, useVideoConfig } from "remotion";
import {
  COLORS,
  FONT_DISPLAY,
  FONT_MONO,
  formatFramePattern,
  formatTimecode,
  resolveHttpAssetUrl,
  resolveSubjectX,
  safeInterpolate,
} from "../design-tokens";
import type { Aura3DPlateManifest, SubjectTrackKeyframe } from "../types";

export interface Aura3DPlateProps {
  readonly plateManifest?: Aura3DPlateManifest;
  readonly plateBaseUrl?: string;
  readonly plateVideoUrl?: string;
  /** Optional normalized focal point [0..1] for horizontal reframing of 16:9 plates in 9:16. */
  readonly subjectX?: number;
  /** Optional time-keyframed horizontal focal track for smart 16:9 -> 9:16 subject tracking. */
  readonly subjectTrack?: readonly SubjectTrackKeyframe[];
  /** Optional scale multiplier (e.g. subtle Ken Burns push, default 1). */
  readonly scale?: number;
  /** Optional subtle dim scrim opacity [0..1] so kinetic overlays stay high-contrast. */
  readonly scrimOpacity?: number;
  /** Optional subtle edge vignette framing. */
  readonly vignette?: boolean;
  /** Label shown on the deterministic NO_PLATE_RENDERED fallback stage. */
  readonly fallbackLabel?: string;
  readonly accentColor?: string;
  /** Optional style for the outer plate container (ignored on premultiplied alpha unless provided). */
  readonly backgroundStyle?: React.CSSProperties;
}

export const Aura3DPlate: React.FC<Aura3DPlateProps> = ({
  plateManifest,
  plateBaseUrl,
  plateVideoUrl,
  subjectX,
  subjectTrack,
  scale = 1,
  scrimOpacity = 0,
  vignette = false,
  fallbackLabel,
  accentColor = COLORS.accent,
  backgroundStyle,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const currentSec = frame / Math.max(1, fps);

  const isAlpha = plateManifest?.alphaMode === "premultiplied";
  const isTargetPortrait = height > width;
  const isPlateLandscape =
    plateManifest != null &&
    (plateManifest.aspect === "16:9" || plateManifest.width > plateManifest.height);
  const needsHorizontalReframe = isTargetPortrait && isPlateLandscape;

  const focalX = needsHorizontalReframe
    ? resolveSubjectX(currentSec, {
        subjectX,
        subjectTrack,
        shots: plateManifest?.shots,
      })
    : 0.5;

  const objectPosition = needsHorizontalReframe
    ? `${(focalX * 100).toFixed(2)}% 50%`
    : "50% 50%";

  const mediaStyle: React.CSSProperties = {
    width: "100%",
    height: "100%",
    objectFit: "cover",
    objectPosition,
    transform: scale !== 1 ? `scale(${scale.toFixed(4)})` : undefined,
    transformOrigin: objectPosition,
    display: "block",
  };

  const containerStyle: React.CSSProperties = isAlpha
    ? { backgroundColor: "transparent", ...(backgroundStyle ?? {}) }
    : { backgroundColor: COLORS.bg, ...(backgroundStyle ?? {}) };

  const hasFrameSequence = Boolean(
    plateManifest?.framePattern && plateBaseUrl && plateManifest.frameCount > 0
  );

  const resolvedVideoUrl =
    plateVideoUrl ||
    (plateManifest?.videoMp4 && plateBaseUrl
      ? resolveHttpAssetUrl(plateBaseUrl, plateManifest.videoMp4)
      : undefined);

  let plateLayer: React.ReactNode;

  if (hasFrameSequence && plateManifest?.framePattern && plateBaseUrl) {
    const safeFps = Math.max(1, fps);
    const plateFps = Math.max(1, plateManifest.fps || safeFps);
    const plateFrameIndex = Math.max(
      0,
      Math.min(plateManifest.frameCount - 1, Math.floor((frame * plateFps) / safeFps))
    );
    // `render-live.ts` and `render-parallel.ts` write 1-based FFmpeg-standard plate sequences (`frame-0001.png`..`frame-NNNN.png`).
    const relPath = formatFramePattern(plateManifest.framePattern, plateFrameIndex + 1);
    const frameUrl = resolveHttpAssetUrl(plateBaseUrl, relPath);
    plateLayer = <Img src={frameUrl} style={mediaStyle} />;
  } else if (resolvedVideoUrl) {
    plateLayer = <OffthreadVideo src={resolvedVideoUrl} muted style={mediaStyle} />;
  } else {
    plateLayer = (
      <NoPlateFallbackStage
        frame={frame}
        fps={fps}
        width={width}
        height={height}
        durationInFrames={durationInFrames}
        accentColor={accentColor}
        fallbackLabel={fallbackLabel}
        isAlpha={isAlpha}
      />
    );
  }

  return (
    <AbsoluteFill style={{ overflow: "hidden", ...containerStyle }}>
      {plateLayer}
      {scrimOpacity > 0 ? (
        <AbsoluteFill
          style={{
            background: `rgba(5, 10, 18, ${Math.max(0, Math.min(1, scrimOpacity)).toFixed(3)})`,
            pointerEvents: "none",
          }}
        />
      ) : null}
      {vignette ? (
        <AbsoluteFill
          style={{
            background:
              "radial-gradient(ellipse at center, rgba(0,0,0,0) 48%, rgba(4,8,15,0.62) 100%)",
            pointerEvents: "none",
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};

interface NoPlateFallbackStageProps {
  readonly frame: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly durationInFrames: number;
  readonly accentColor: string;
  readonly fallbackLabel?: string;
  readonly isAlpha: boolean;
}

const NoPlateFallbackStage: React.FC<NoPlateFallbackStageProps> = ({
  frame,
  fps,
  width,
  height,
  durationInFrames,
  accentColor,
  fallbackLabel,
  isAlpha,
}) => {
  const isPortrait = height > width;
  const gridDrift = safeInterpolate(frame, 0, Math.max(1, durationInFrames), 0, 96);
  const pulse = 0.55 + 0.25 * Math.sin((frame / Math.max(1, fps)) * Math.PI * 1.2);
  const aspectLabel = isPortrait ? "9:16 PORTRAIT" : "16:9 WIDESCREEN";

  return (
    <AbsoluteFill
      style={{
        background: isAlpha
          ? "transparent"
          : `radial-gradient(circle at 50% 38%, #10243C 0%, ${COLORS.bgAlt} 48%, ${COLORS.bg} 100%)`,
        color: COLORS.fg,
        fontFamily: FONT_DISPLAY,
        overflow: "hidden",
      }}
    >
      {/* Deterministic technical stage grid driven strictly by frame */}
      <div
        style={{
          position: "absolute",
          inset: -120,
          backgroundImage: `linear-gradient(to right, rgba(88, 216, 255, 0.08) 1px, transparent 1px), linear-gradient(to bottom, rgba(88, 216, 255, 0.08) 1px, transparent 1px)`,
          backgroundSize: "96px 96px",
          transform: `translate3d(${(gridDrift % 96).toFixed(2)}px, ${(gridDrift % 96).toFixed(2)}px, 0)`,
          opacity: 0.7,
        }}
      />

      {/* Ambient horizon glow */}
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: "44%",
          width: isPortrait ? 680 : 960,
          height: isPortrait ? 680 : 520,
          transform: "translate(-50%, -50%)",
          borderRadius: "50%",
          background: accentColor,
          filter: "blur(180px)",
          opacity: 0.14 * pulse,
        }}
      />

      {/* Framing corner reticles */}
      <div
        style={{
          position: "absolute",
          inset: isPortrait ? 44 : 56,
          border: `1px solid rgba(165, 179, 201, 0.16)`,
          borderRadius: 16,
          pointerEvents: "none",
        }}
      />

      {/* Center explicit NO_PLATE_RENDERED deterministic stage readout */}
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          transform: "translate(-50%, -50%)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 16,
          padding: isPortrait ? "30px 36px" : "34px 48px",
          maxWidth: isPortrait ? 860 : 920,
          borderRadius: 18,
          backgroundColor: "rgba(9, 17, 30, 0.82)",
          border: `1px solid ${COLORS.border}`,
          boxShadow: "0 24px 80px rgba(0, 0, 0, 0.55)",
          textAlign: "center",
        }}
      >
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 10,
            padding: "8px 16px",
            borderRadius: 999,
            backgroundColor: "rgba(246, 193, 90, 0.14)",
            border: "1px solid rgba(246, 193, 90, 0.45)",
            color: COLORS.amber,
            fontFamily: FONT_MONO,
            fontSize: isPortrait ? 20 : 18,
            fontWeight: 700,
            letterSpacing: 2,
          }}
        >
          <span
            style={{
              width: 10,
              height: 10,
              borderRadius: "50%",
              backgroundColor: COLORS.amber,
              opacity: pulse,
            }}
          />
          NO_PLATE_RENDERED
        </div>

        <div
          style={{
            fontSize: isPortrait ? 34 : 36,
            fontWeight: 760,
            letterSpacing: -0.8,
            color: COLORS.fg,
          }}
        >
          {fallbackLabel || "Aura3D 6.4.1 Plate Stage"}
        </div>

        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: isPortrait ? 20 : 18,
            color: COLORS.muted,
            fontVariantNumeric: "tabular-nums",
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            gap: 18,
          }}
        >
          <span>{aspectLabel}</span>
          <span>•</span>
          <span>
            {width}×{height} @ {fps}fps
          </span>
          <span>•</span>
          <span>TC {formatTimecode(frame, fps)}</span>
        </div>

        <div
          style={{
            fontFamily: FONT_MONO,
            fontSize: isPortrait ? 17 : 15,
            color: "rgba(165, 179, 201, 0.72)",
          }}
        >
          Render plates via: animation-scene render --export-plates
        </div>
      </div>
    </AbsoluteFill>
  );
};
