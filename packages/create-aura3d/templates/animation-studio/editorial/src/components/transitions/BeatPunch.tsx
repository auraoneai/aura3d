import React from "react";
import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import type { EditorialSoundEvent } from "../../types";
import { beatPunchScale, punchFrames } from "./transition-logic";

export interface BeatPunchProps {
  readonly soundEvents?: readonly EditorialSoundEvent[];
  readonly enabled?: boolean;
  /** Peak scale (default 1.035). */
  readonly scale?: number;
  /** Punch length in frames (default 8). */
  readonly frames?: number;
  readonly children?: React.ReactNode;
}

/**
 * Scale punch (1.0 → `scale` → 1.0 over `frames`) on every `soundEvents[].punch` beat.
 * Disabled or without punch events it renders children untouched.
 */
export const BeatPunch: React.FC<BeatPunchProps> = ({ soundEvents, enabled = true, scale = 1.035, frames = 8, children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const punches = enabled ? punchFrames(soundEvents, fps) : [];
  if (punches.length === 0) return <>{children}</>;
  const s = beatPunchScale(frame, punches, Math.max(1, Math.min(1.2, scale)), frames);
  return (
    <AbsoluteFill style={{ transform: s !== 1 ? `scale(${s.toFixed(4)})` : undefined, transformOrigin: "50% 50%" }}>
      {children}
    </AbsoluteFill>
  );
};
