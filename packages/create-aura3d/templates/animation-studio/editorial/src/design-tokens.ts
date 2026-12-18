import { Easing, interpolate } from "remotion";
import type { EditorialSpec, PlateShotEntry, SubjectTrackKeyframe } from "./types";

export const COLORS = {
  bg: "#070C15",
  bgAlt: "#0B1322",
  surface: "#101B2B",
  surfaceGlass: "rgba(9, 17, 30, 0.84)",
  surfaceSoft: "rgba(16, 27, 43, 0.72)",
  panel: "#182539",
  border: "rgba(165, 179, 201, 0.24)",
  borderStrong: "rgba(88, 216, 255, 0.45)",
  fg: "#F7F9FC",
  muted: "#A5B3C9",
  accent: "#58D8FF",
  green: "#72E2C8",
  amber: "#F6C15A",
  coral: "#FF7B6B",
} as const;

export const FONT_DISPLAY =
  'Inter, "SF Pro Display", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

export const FONT_MONO =
  '"JetBrains Mono", "SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

export const CLAMP = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

/** AuraOne signature smooth deceleration curve (preserved from motion-studio). */
export const EASE_OUT_EXPO = Easing.bezier(0.22, 1, 0.36, 1);
export const EASE_IN_OUT = Easing.bezier(0.45, 0, 0.55, 1);

/**
 * Safe clamped progress in [0, 1] with AuraOne cubic-bezier easing.
 * Guards against degenerate ranges (`end <= start`) so Remotion interpolate never throws.
 */
export function progress(frame: number, startFrame: number, endFrame: number): number {
  if (endFrame <= startFrame) {
    return frame >= startFrame ? 1 : 0;
  }
  return interpolate(frame, [startFrame, endFrame], [0, 1], {
    ...CLAMP,
    easing: EASE_OUT_EXPO,
  });
}

/**
 * Safe clamped linear interpolation helper that guards degenerate input ranges.
 */
export function safeInterpolate(
  value: number,
  inStart: number,
  inEnd: number,
  outStart: number,
  outEnd: number,
  easing?: (t: number) => number
): number {
  if (inEnd <= inStart) {
    return value >= inStart ? outEnd : outStart;
  }
  return interpolate(value, [inStart, inEnd], [outStart, outEnd], {
    ...CLAMP,
    ...(easing ? { easing } : {}),
  });
}

/**
 * Smooth entrance and exit envelope over `[startFrame, endFrame]`.
 */
export function windowEnvelope(
  frame: number,
  startFrame: number,
  endFrame: number,
  enterFrames = 14,
  exitFrames = 12
): number {
  if (frame < startFrame || frame > endFrame) return 0;
  const span = Math.max(1, endFrame - startFrame);
  const effectiveEnter = Math.min(enterFrames, Math.max(1, Math.floor(span * 0.35)));
  const effectiveExit = Math.min(exitFrames, Math.max(1, Math.floor(span * 0.35)));
  const enter = progress(frame, startFrame, startFrame + effectiveEnter);
  const exit = 1 - progress(frame, endFrame - effectiveExit, endFrame);
  return Math.max(0, Math.min(1, enter * exit));
}

export function secToFrame(sec: number, fps: number): number {
  return Math.round(sec * fps);
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

export function resolveAccent(editorial?: EditorialSpec, explicit?: string): string {
  return explicit || editorial?.accentColor || COLORS.accent;
}

/**
 * Resolves a relative asset path against an HTTP base URL without double slashes.
 * Absolute HTTP(S) or data URLs pass through unchanged.
 */
export function resolveHttpAssetUrl(baseUrl: string | undefined, pathOrUrl: string): string {
  if (/^(https?:|data:|blob:)/i.test(pathOrUrl)) {
    return pathOrUrl;
  }
  if (!baseUrl) {
    return pathOrUrl;
  }
  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const normalizedPath = pathOrUrl.replace(/^\/+/, "");
  return `${normalizedBase}/${normalizedPath}`;
}

/**
 * Formats printf-style frame sequence patterns such as `frames/seq/frame-%04d.png`
 * or `frames/frame-%d.png` deterministically for a 0-based frame index.
 */
export function formatFramePattern(pattern: string, frameIndex: number): string {
  const safeIndex = Math.max(0, Math.floor(frameIndex));
  if (/%0?(\d*)d/.test(pattern)) {
    return pattern.replace(/%0?(\d*)d/, (_match, widthStr: string) => {
      const pad = widthStr ? Number.parseInt(widthStr, 10) : 0;
      return pad > 0 ? String(safeIndex).padStart(pad, "0") : String(safeIndex);
    });
  }
  return pattern.replace(/\{frame\}/g, String(safeIndex));
}

/**
 * Deterministic horizontal focal-point tracker (`subjectX` in [0..1]) used when
 * reframing a 16:9 Aura3D plate into a 9:16 portrait canvas.
 */
export function resolveSubjectX(
  currentSec: number,
  options: {
    readonly subjectX?: number;
    readonly subjectTrack?: readonly SubjectTrackKeyframe[];
    readonly shots?: readonly PlateShotEntry[];
  }
): number {
  const track = options.subjectTrack;
  if (track && track.length > 0) {
    const sorted = [...track].sort((a, b) => a.timeSec - b.timeSec);
    if (currentSec <= sorted[0].timeSec) return clamp01(sorted[0].subjectX);
    const last = sorted[sorted.length - 1];
    if (currentSec >= last.timeSec) return clamp01(last.subjectX);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const next = sorted[i];
      if (currentSec <= next.timeSec) {
        const span = next.timeSec - prev.timeSec;
        if (span <= 0) return clamp01(next.subjectX);
        const rawT = (currentSec - prev.timeSec) / span;
        const smoothT = rawT * rawT * (3 - 2 * rawT);
        return clamp01(prev.subjectX + (next.subjectX - prev.subjectX) * smoothT);
      }
    }
  }

  const shotsWithFocus = options.shots?.filter((s) => typeof s.subjectX === "number");
  if (shotsWithFocus && shotsWithFocus.length > 0) {
    const activeIdx = shotsWithFocus.findIndex(
      (s) => currentSec >= s.startSec && currentSec <= s.endSec
    );
    if (activeIdx >= 0) {
      const current = shotsWithFocus[activeIdx];
      const targetX = clamp01(current.subjectX ?? 0.5);
      const prev = activeIdx > 0 ? shotsWithFocus[activeIdx - 1] : undefined;
      if (prev && currentSec - current.startSec < 0.35) {
        const t = clamp01((currentSec - current.startSec) / 0.35);
        const smoothT = t * t * (3 - 2 * t);
        return clamp01((prev.subjectX ?? 0.5) + (targetX - (prev.subjectX ?? 0.5)) * smoothT);
      }
      return targetX;
    }
  }

  if (typeof options.subjectX === "number") {
    return clamp01(options.subjectX);
  }
  return 0.5;
}

/**
 * Formats seconds as a crisp broadcast timecode `MM:SS.FF`.
 */
export function formatTimecode(frame: number, fps: number): string {
  const safeFps = Math.max(1, Math.round(fps));
  const totalFrames = Math.max(0, Math.floor(frame));
  const ff = totalFrames % safeFps;
  const totalSec = Math.floor(totalFrames / safeFps);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60);
  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}.${String(ff).padStart(2, "0")}`;
}
