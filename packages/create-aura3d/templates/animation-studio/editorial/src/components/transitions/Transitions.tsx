import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import { COLORS, type EditorialPalette } from "../../design-tokens";
import type { EditorialSoundEvent, EditorialSpec, PlateShotEntry, TransitionStyleId } from "../../types";
import { BeatPunch } from "./BeatPunch";
import { mulberry32 } from "../explainer/layout";
import {
  activeTransitionAt,
  flashOpacity,
  isShotTransitionStyle,
  signatureTransitionShots,
  transitionCutFrames,
  transitionFrames,
  type ActiveTransition,
  type ShotTransitionStyle,
} from "./transition-logic";

export interface ShotTransitionProps {
  readonly style?: TransitionStyleId;
  readonly shots?: readonly PlateShotEntry[];
  readonly accentColor?: string;
  /** Paper / ink colour for paper-tear & ink-wipe (Style Pack palette). */
  readonly paperColor?: string;
  readonly inkColor?: string;
  /** Wrapped plate layer (whip-pan & push-slide move it; other styles overlay it). */
  readonly children?: React.ReactNode;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/**
 * Deterministic torn-edge paper polygon (seeded by cut index). `fill: "below"` covers
 * [edgeY, height] with a torn top edge; `fill: "above"` covers [0, edgeY] with a torn bottom edge.
 */
function tornPaperPolygon(width: number, height: number, edgeY: number, seed: number, fill: "below" | "above"): string {
  const rng = mulberry32(seed);
  const teeth = 28;
  const edge: string[] = [];
  for (let i = 0; i <= teeth; i += 1) {
    const x = (i / teeth) * width;
    const y = edgeY + (rng() - 0.5) * 34;
    edge.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  const base = fill === "below" ? [`${width},${height + 40}`, `0,${height + 40}`] : [`${width},-40`, `0,-40`];
  return [...edge, ...base].join(" ");
}

function TransitionOverlay({
  style,
  active,
  width,
  height,
  accent,
  paper,
  ink,
}: {
  readonly style: ShotTransitionStyle;
  readonly active: ActiveTransition;
  readonly width: number;
  readonly height: number;
  readonly accent: string;
  readonly paper: string;
  readonly ink: string;
}): React.ReactElement | null {
  const { phase, t, index } = active;
  // Coverage: 0 → 1 at the cut → 0, so the cut itself is hidden under the wipe.
  const cover = 1 - Math.abs(phase);
  switch (style) {
    case "flash":
      return <AbsoluteFill style={{ backgroundColor: "#FFFFFF", opacity: flashOpacity(phase), pointerEvents: "none" }} />;
    case "iris": {
      const maxR = Math.hypot(width, height) * 0.56;
      const r = Math.max(0, maxR * (1 - easeInOutCubic(cover)));
      return (
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <svg width={width} height={height}>
            <path
              fillRule="evenodd"
              fill={ink}
              d={`M0 0H${width}V${height}H0Z M${width / 2 - r} ${height / 2} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0Z`}
            />
          </svg>
        </AbsoluteFill>
      );
    }
    case "paper-tear": {
      // Paper rises from the bottom before the cut, then tears away upward after it.
      const before = phase <= 0;
      const edgeY = before ? height * (1 - easeInOutCubic(cover)) : height * (1 - easeInOutCubic(phase));
      const poly = tornPaperPolygon(width, height, edgeY, (before ? 977 : 1777) + index, before ? "below" : "above");
      return (
        <AbsoluteFill style={{ pointerEvents: "none", overflow: "hidden" }}>
          <svg width={width} height={height} style={{ filter: "drop-shadow(0 -6px 10px rgba(0,0,0,0.35))", overflow: "visible" }}>
            <polygon points={poly} fill={paper} />
          </svg>
        </AbsoluteFill>
      );
    }
    case "ink-wipe": {
      // Blobby ink front sweeping left → right, covering at the cut, then clearing to the right.
      const rng = mulberry32(4243 + index);
      const blobs = Array.from({ length: 9 }, (_, i) => ({ y: ((i + 0.5) / 9) * height, j: (rng() - 0.5) * width * 0.08, r: height * (0.09 + rng() * 0.05) }));
      const lead = phase <= 0 ? easeInOutCubic(cover) : 1;
      const trail = phase <= 0 ? 0 : easeInOutCubic(phase);
      const xLead = lead * (width * 1.15);
      const xTrail = trail * (width * 1.15);
      return (
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          <svg width={width} height={height}>
            <g fill={ink}>
              <rect x={xTrail - width * 0.1} y={0} width={Math.max(0, xLead - xTrail)} height={height} />
              {blobs.map((b, i) => (
                <g key={i}>
                  <circle cx={xLead + b.j - width * 0.1} cy={b.y} r={b.r} />
                  {trail > 0 ? <circle cx={xTrail - b.j - width * 0.1} cy={b.y} r={b.r} fill={ink} /> : null}
                </g>
              ))}
            </g>
          </svg>
        </AbsoluteFill>
      );
    }
    case "glitch": {
      // Coloured slice offsets — kept translucent (≤ 0.26) so it never reads as a full-field flash.
      const rng = mulberry32(911 + index * 131 + Math.round(t * 10));
      const slices = 12;
      return (
        <AbsoluteFill style={{ pointerEvents: "none" }}>
          {Array.from({ length: slices }, (_, s) => {
            const n = rng() * 2 - 1;
            if (Math.abs(n) < 0.3) return null;
            return (
              <div
                key={s}
                style={{
                  position: "absolute",
                  left: n * 80 * cover,
                  top: (s / slices) * height,
                  width,
                  height: (height / slices) * 0.42,
                  backgroundColor: s % 2 === 0 ? `rgba(0, 245, 212, ${(0.26 * cover).toFixed(3)})` : `rgba(255, 30, 95, ${(0.26 * cover).toFixed(3)})`,
                }}
              />
            );
          })}
        </AbsoluteFill>
      );
    }
    case "whip-pan":
      return (
        <AbsoluteFill
          style={{
            pointerEvents: "none",
            background: `linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,${(0.18 * cover).toFixed(3)}) 50%, rgba(255,255,255,0) 100%)`,
          }}
        />
      );
    case "push-slide":
      return (
        <div
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            width: 10,
            left: phase <= 0 ? width * (1 - easeInOutCubic(cover)) : 0,
            backgroundColor: accent,
            opacity: cover,
            boxShadow: `0 0 30px ${accent}`,
            pointerEvents: "none",
          }}
        />
      );
    default:
      return null;
  }
}

/**
 * Shot-boundary transitions at plateManifest.shots[].startSec (6–10 frames centered on the cut).
 * Only the 7 new transition ids render anything; legacy ids (onetake-carry/cut/cross-dissolve)
 * and an unset style return children untouched.
 */
/** Wipes use the darker theme colour: on a dark theme the text colour would flash white. */
export function darker(a: string, b: string): string {
  const lum = (hex: string): number => {
    const m = /^#?([0-9a-f]{6})/i.exec(hex);
    if (!m) return 1;
    const n = parseInt(m[1]!, 16);
    return 0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255);
  };
  return lum(a) <= lum(b) ? a : b;
}

export const ShotTransition: React.FC<ShotTransitionProps> = ({
  style,
  shots,
  accentColor = COLORS.accent,
  paperColor = "#F4EFE6",
  inkColor = "#090B10",
  children,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  if (!isShotTransitionStyle(style) || !shots || shots.length < 2) return <>{children}</>;

  const frames = transitionFrames(fps);
  const cuts = transitionCutFrames(signatureTransitionShots(shots), fps, style, durationInFrames);
  const active = activeTransitionAt(frame, cuts, frames);

  let plateTransform: string | undefined;
  let plateFilter: string | undefined;
  if (active && style === "whip-pan") {
    // Outgoing shot whips out one way; the incoming shot settles in from the opposite side.
    const dir = active.index % 2 === 0 ? -1 : 1;
    const amount = 1 - Math.abs(active.phase);
    const x = (active.phase <= 0 ? dir : -dir) * amount * width * 0.18;
    plateTransform = `translate3d(${x.toFixed(2)}px, 0, 0)`;
    plateFilter = `blur(${(amount * 18).toFixed(2)}px)`;
  } else if (active && style === "push-slide") {
    // Outgoing shot pushes left, incoming shot arrives from the right.
    const shift = active.phase <= 0 ? -easeInOutCubic(1 + active.phase) * 0.12 : (1 - easeInOutCubic(active.phase)) * 0.12;
    plateTransform = `translate3d(${(shift * width).toFixed(2)}px, 0, 0)`;
  }

  return (
    <AbsoluteFill>
      <AbsoluteFill style={{ transform: plateTransform, filter: plateFilter }}>{children}</AbsoluteFill>
      {active ? (
        <TransitionOverlay style={style} active={active} width={width} height={height} accent={accentColor} paper={paperColor} ink={inkColor} />
      ) : null}
    </AbsoluteFill>
  );
};

export interface EditorialPlateFxProps {
  readonly editorial?: EditorialSpec;
  readonly shots?: readonly PlateShotEntry[];
  readonly soundEvents?: readonly EditorialSoundEvent[];
  readonly accentColor?: string;
  readonly colors?: EditorialPalette;
  readonly children?: React.ReactNode;
}

/**
 * Plate-level editorial effects: ShotTransition (only for the 7 new transition ids) and
 * BeatPunch (only when `editorial.beatPunch.enabled`). With neither active the plate is
 * returned untouched, so documents without these fields render exactly as before.
 */
export const EditorialPlateFx: React.FC<EditorialPlateFxProps> = ({ editorial, shots, soundEvents, accentColor, colors, children }) => {
  const transition = isShotTransitionStyle(editorial?.transitionStyle) ? editorial?.transitionStyle : undefined;
  const punch = editorial?.beatPunch?.enabled === true;
  if (!transition && !punch) return <>{children}</>;
  let node: React.ReactNode = children;
  if (transition) {
    node = (
      <ShotTransition
        style={transition}
        shots={shots}
        accentColor={accentColor}
        paperColor={editorial?.palette ? colors?.bg : undefined}
        inkColor={editorial?.palette && colors ? darker(colors.bg, colors.fg) : undefined}
      >
        {node}
      </ShotTransition>
    );
  }
  if (punch) {
    node = (
      <BeatPunch soundEvents={soundEvents} enabled scale={editorial?.beatPunch?.scale} frames={editorial?.beatPunch?.frames}>
        {node}
      </BeatPunch>
    );
  }
  return <>{node}</>;
};
