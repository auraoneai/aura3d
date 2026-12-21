import React from "react";
import { useCurrentFrame } from "remotion";
import { Aura3DPlate } from "../components/Aura3DPlate";
import { EditorialPlateFx } from "../components/transitions/Transitions";
import {
  AnimatedLine,
  BrandBug,
  OverlayDeck,
  StudioBackdrop,
} from "../components/KineticOverlays";
import { progress, resolveEditorialStyle } from "../design-tokens";
import type { DataMetricBar, EditorialCompositionProps } from "../types";

const DEFAULT_METRICS: readonly DataMetricBar[] = [
  { label: "Stage A", value: 24 },
  { label: "Stage B", value: 46 },
  { label: "Stage C", value: 68 },
  { label: "Stage D", value: 92, highlight: true },
];

/**
 * Data15 (1920×1080, 30fps) — Data-driven telemetry & bar-chart explainer.
 * Supports optional dimmed <Aura3DPlate> backdrop + tabular-nums animated bars.
 */
export const Data15: React.FC<EditorialCompositionProps> = ({
  title = "A clearer view of progress",
  subtitle = "Illustrative figures — pass metrics[] for verified source data",
  metrics,
  plateManifest,
  editorial,
  plateBaseUrl,
  plateVideoUrl,
  soundEvents,
}) => {
  const frame = useCurrentFrame();
  const { colors, fonts, accent } = resolveEditorialStyle(editorial);
  const series = metrics && metrics.length > 0 ? metrics : DEFAULT_METRICS;

  const hasPlate = Boolean(
    plateVideoUrl ||
      (plateManifest?.framePattern && plateBaseUrl && plateManifest.frameCount > 0) ||
      (plateManifest?.videoMp4 && plateBaseUrl)
  );

  const maxValue = Math.max(100, ...series.map((d) => d.value));
  const chartWidth = 1580;
  const plotLeft = 84;
  const plotWidth = chartWidth - plotLeft - 40;
  const slotWidth = plotWidth / Math.max(1, series.length);
  const barWidth = Math.min(210, Math.max(76, slotWidth * 0.56));

  return (
    <StudioBackdrop accentColor={accent}>
      {hasPlate ? (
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
            scrimOpacity={0.72}
            vignette
            accentColor={accent}
          />
        </EditorialPlateFx>
      ) : null}

      <div style={{ position: "absolute", left: 130, top: 112, right: 130 }}>
        <AnimatedLine
          text={title}
          startFrame={0}
          durationFrames={22}
          fontSize={70}
          fontWeight={820}
          letterSpacing={-2.2}
        />
        <div
          style={{
            marginTop: 18,
            fontFamily: fonts.display,
            fontSize: 28,
            color: colors.muted,
            opacity: progress(frame, 14, 34),
          }}
        >
          {subtitle}
        </div>
      </div>

      {/* Crisp animated vector chart */}
      <svg
        width={chartWidth}
        height={550}
        viewBox={`0 0 ${chartWidth} 550`}
        style={{
          position: "absolute",
          left: 165,
          top: 332,
          overflow: "visible",
          fontFamily: fonts.label,
        }}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((tickRatio) => {
          const tickVal = Math.round(maxValue * tickRatio);
          const y = 460 - tickRatio * 400;
          return (
            <g key={tickRatio}>
              <line
                x1={plotLeft}
                y1={y}
                x2={chartWidth - 20}
                y2={y}
                stroke="rgba(165, 179, 201, 0.24)"
                strokeWidth="2"
              />
              <text
                x={plotLeft - 18}
                y={y + 8}
                fill={colors.muted}
                fontSize="24"
                textAnchor="end"
              >
                {tickVal}
              </text>
            </g>
          );
        })}

        {series.map((datum, idx) => {
          const barProg = progress(frame, 48 + idx * 24, 210 + idx * 24);
          const heightPx = (datum.value / maxValue) * 400 * barProg;
          const centerX = plotLeft + slotWidth * idx + slotWidth * 0.5;
          const x = centerX - barWidth * 0.5;
          const y = 460 - heightPx;
          const displayedVal = Math.round(datum.value * barProg);
          const fill = datum.highlight ? colors.green : accent;

          return (
            <g key={`${datum.label}-${idx}`}>
              <rect
                x={x}
                y={y}
                width={barWidth}
                height={Math.max(0, heightPx)}
                rx={12}
                fill={fill}
              />
              <text
                x={centerX}
                y={512}
                fill={colors.fg}
                fontSize="30"
                fontFamily={fonts.display}
                fontWeight="700"
                textAnchor="middle"
              >
                {datum.label}
              </text>
              <text
                x={centerX}
                y={Math.max(28, y - 16)}
                fill={colors.fg}
                fontSize="30"
                fontWeight="700"
                textAnchor="middle"
              >
                {displayedVal}
                {datum.unit ?? ""}
              </text>
            </g>
          );
        })}
      </svg>

      <OverlayDeck overlays={editorial?.overlays} accentColor={accent} palette={colors} fonts={fonts} />

      <BrandBug brandTitle={editorial?.brandTitle} accentColor={accent} position="bottom-left" />
    </StudioBackdrop>
  );
};
