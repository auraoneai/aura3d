import { Easing, interpolate } from "remotion";
import type {
  EditorialSpec,
  FontToken,
  PlateShotEntry,
  StylePalette,
  StyleTypography,
  SubjectTrackKeyframe,
} from "./types";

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

/**
 * Non-Latin fallback faces appended to every stack (before the generic family). Fonts only
 * apply to glyphs earlier faces lack, so Latin rendering is unchanged while CJK, Arabic and
 * Hebrew text from `scene localize` gets consistent system faces instead of ad-hoc fallback.
 */
export const LOCALE_FALLBACK_FACES =
  '"PingFang SC", "Hiragino Sans", "Noto Sans CJK SC", "Noto Sans CJK JP", "Noto Sans CJK KR", "Apple SD Gothic Neo", "Microsoft YaHei", "Geeza Pro", "Noto Sans Arabic", "Noto Sans Hebrew", "Arial Hebrew"';

/** Insert `LOCALE_FALLBACK_FACES` before the trailing generic family of a CSS font stack. */
export function withLocaleFallbacks(stack: string): string {
  const generic = /,\s*(sans-serif|serif|monospace|cursive|fantasy|system-ui)\s*$/i;
  const m = stack.match(generic);
  return m ? `${stack.slice(0, m.index)}, ${LOCALE_FALLBACK_FACES}${m[0]}` : `${stack}, ${LOCALE_FALLBACK_FACES}`;
}

export const FONT_DISPLAY = withLocaleFallbacks(
  'Inter, "SF Pro Display", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
);

export const FONT_MONO = withLocaleFallbacks(
  '"JetBrains Mono", "SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
);

const CJK_LANGS: ReadonlySet<string> = new Set(["zh", "ja", "ko"]);
const RTL_LANGS: ReadonlySet<string> = new Set(["ar", "he", "iw", "fa", "ur"]);

export interface LocaleInfo {
  /** BCP-47 tag used for the `lang` attribute (drives Han glyph selection: zh vs ja vs ko). */
  readonly lang: string;
  readonly cjk: boolean;
  readonly rtl: boolean;
  readonly dir: "ltr" | "rtl";
}

/** Locale facts for an EpisodeDocument `locale` (default "en"). */
export function localeInfo(locale?: string | null): LocaleInfo {
  const lang = (locale ?? "").trim() || "en";
  const primary = lang.toLowerCase().split(/[-_]/)[0] ?? "en";
  const rtl = RTL_LANGS.has(primary);
  return { lang, cjk: CJK_LANGS.has(primary), rtl, dir: rtl ? "rtl" : "ltr" };
}

/**
 * Style Pack font tokens → system font stacks only (no webfont downloads; the
 * Remotion render host falls back through each stack deterministically).
 */
export const FONT_TOKENS: Readonly<Record<FontToken, string>> = {
  "display-grotesk": FONT_DISPLAY,
  "editorial-serif": withLocaleFallbacks(
    '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, "Times New Roman", serif'
  ),
  "serif-italic": withLocaleFallbacks(
    '"Hoefler Text", "Iowan Old Style", Georgia, "Palatino Linotype", "Times New Roman", serif'
  ),
  mono: FONT_MONO,
  rounded: withLocaleFallbacks(
    'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", "Varela Round", system-ui, -apple-system, sans-serif'
  ),
  "condensed-impact": withLocaleFallbacks(
    'Impact, Haettenschweiler, "Arial Narrow Bold", "Franklin Gothic Bold", "Helvetica Neue", Arial, sans-serif'
  ),
  handwritten: withLocaleFallbacks('"Bradley Hand", "Segoe Print", "Chalkboard SE", "Comic Sans MS", "Marker Felt", cursive'),
};

export interface ResolvedFonts {
  readonly display: string;
  readonly body: string;
  readonly label: string;
  readonly mono: string;
  /** True when the display token is an italic face (serif-italic). */
  readonly displayItalic: boolean;
}

/** Resolves StyleTypography tokens to font stacks; defaults reproduce the stock look exactly. */
export function resolveFonts(typography?: StyleTypography): ResolvedFonts {
  if (!typography) {
    return { display: FONT_DISPLAY, body: FONT_DISPLAY, label: FONT_MONO, mono: FONT_MONO, displayItalic: false };
  }
  return {
    display: FONT_TOKENS[typography.display] ?? FONT_DISPLAY,
    body: FONT_TOKENS[typography.body] ?? FONT_DISPLAY,
    label: FONT_TOKENS[typography.label ?? "mono"] ?? FONT_MONO,
    mono: FONT_MONO,
    displayItalic: typography.display === "serif-italic",
  };
}

export type EditorialPalette = { readonly [K in keyof typeof COLORS]: string };

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(rgb: readonly [number, number, number], a: number): string {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${a})`;
}

function mixHex(a: readonly [number, number, number], b: readonly [number, number, number], t: number): string {
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

/**
 * Applies a Style Pack palette over COLORS: `paper` → backgrounds/surfaces,
 * `ink` → foreground text, `accent`/`accent2` → accents. Without a palette (or
 * with malformed hex values) the stock COLORS object is returned unchanged.
 */
export function resolvePalette(palette?: StylePalette): EditorialPalette {
  if (!palette) return COLORS;
  const ink = parseHex(palette.ink);
  const paper = parseHex(palette.paper);
  const accent = parseHex(palette.accent);
  if (!ink || !paper || !accent) return COLORS;
  const accent2 = palette.accent2 ? parseHex(palette.accent2) : null;
  const extra = (palette.extra ?? []).map(parseHex).filter((c): c is [number, number, number] => c !== null);
  return {
    bg: mixHex(paper, [0, 0, 0], 0),
    bgAlt: mixHex(paper, ink, 0.05),
    surface: mixHex(paper, ink, 0.08),
    surfaceGlass: rgba(paper, 0.88),
    surfaceSoft: rgba(paper, 0.74),
    panel: mixHex(paper, ink, 0.14),
    border: rgba(ink, 0.22),
    borderStrong: rgba(accent, 0.55),
    fg: mixHex(ink, ink, 0),
    muted: mixHex(ink, paper, 0.35),
    accent: mixHex(accent, accent, 0),
    green: accent2 ? mixHex(accent2, accent2, 0) : COLORS.green,
    amber: extra[0] ? mixHex(extra[0], extra[0], 0) : COLORS.amber,
    coral: extra[1] ? mixHex(extra[1], extra[1], 0) : COLORS.coral,
  };
}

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

export interface EditorialStyle {
  readonly colors: EditorialPalette;
  readonly fonts: ResolvedFonts;
  readonly accent: string;
  /** True when a Style Pack palette or typography override is active. */
  readonly styled: boolean;
}

/**
 * Resolves the editorial look (palette, fonts, accent). Without `editorial.palette` /
 * `editorial.typography` it returns the stock COLORS, FONT_DISPLAY/FONT_MONO and
 * `resolveAccent(editorial)` — byte-identical to the pre-Style-Pack defaults.
 */
export function resolveEditorialStyle(editorial?: EditorialSpec): EditorialStyle {
  const colors = resolvePalette(editorial?.palette);
  const fonts = resolveFonts(editorial?.typography);
  const accent = editorial?.accentColor || (editorial?.palette ? colors.accent : COLORS.accent);
  return { colors, fonts, accent, styled: Boolean(editorial?.palette || editorial?.typography) };
}
