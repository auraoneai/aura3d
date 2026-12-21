import React from "react";
import { continueRender, delayRender } from "remotion";
import {
  COLORS,
  progress,
  resolveFonts,
  resolveHttpAssetUrl,
  secToFrame,
  windowEnvelope,
  type EditorialPalette,
  type ResolvedFonts,
} from "../../design-tokens";
import type { EditorialOverlayCard, ExplainerOverlayKind } from "../../types";
import { resolveOverlayBox, type PixelBox } from "./layout";

/** Everything an explainer overlay needs besides its card; built once per frame by OverlayDeck. */
export interface ExplainerRenderContext {
  readonly frame: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly accentColor: string;
  readonly shortsSafeArea: boolean;
  readonly palette: EditorialPalette;
  readonly fonts: ResolvedFonts;
  /** True when a Style Pack palette replaced the stock COLORS. */
  readonly customPalette: boolean;
  /** Resolves `data.imagePath` (image payloads) to a loadable URL, or undefined. */
  readonly resolveImage: (imagePath: string) => string | undefined;
}

export interface ExplainerOverlayProps {
  readonly card: EditorialOverlayCard;
  readonly ctx: ExplainerRenderContext;
}

export function createExplainerContext(input: {
  readonly frame: number;
  readonly fps: number;
  readonly width: number;
  readonly height: number;
  readonly accentColor?: string;
  readonly shortsSafeArea?: boolean;
  readonly palette?: EditorialPalette;
  readonly fonts?: ResolvedFonts;
  readonly imageBaseUrl?: string;
  readonly imageUrlMap?: Readonly<Record<string, string>>;
}): ExplainerRenderContext {
  const palette = input.palette ?? COLORS;
  return {
    frame: input.frame,
    fps: input.fps,
    width: input.width,
    height: input.height,
    accentColor: input.accentColor ?? palette.accent,
    shortsSafeArea: input.shortsSafeArea ?? false,
    palette,
    fonts: input.fonts ?? resolveFonts(),
    customPalette: palette !== COLORS,
    resolveImage: (imagePath: string) => {
      const mapped = input.imageUrlMap?.[imagePath];
      if (mapped) return mapped;
      if (/^(https?:|data:|blob:)/i.test(imagePath)) return imagePath;
      return input.imageBaseUrl ? resolveHttpAssetUrl(input.imageBaseUrl, imagePath) : undefined;
    },
  };
}

export interface CardTiming {
  readonly startFrame: number;
  readonly endFrame: number;
  /** 0.35 s ease-out-expo enter / exit envelope. */
  readonly env: number;
  /** Seconds since card start. */
  readonly localSec: number;
  readonly durationSec: number;
  /** Eased progress between two card-local times (seconds). */
  readonly p: (fromSec: number, toSec: number) => number;
  readonly isPortrait: boolean;
}

export function cardTiming(card: EditorialOverlayCard, ctx: ExplainerRenderContext): CardTiming {
  const startFrame = secToFrame(card.startSec, ctx.fps);
  const endFrame = secToFrame(card.endSec, ctx.fps);
  const edge = Math.max(1, Math.round(0.35 * ctx.fps));
  return {
    startFrame,
    endFrame,
    env: windowEnvelope(ctx.frame, startFrame, endFrame, edge, edge),
    localSec: (ctx.frame - startFrame) / Math.max(1, ctx.fps),
    durationSec: Math.max(0, card.endSec - card.startSec),
    p: (fromSec, toSec) =>
      progress(ctx.frame, startFrame + fromSec * ctx.fps, startFrame + toSec * ctx.fps),
    isPortrait: ctx.height > ctx.width,
  };
}

export function cardBox(card: EditorialOverlayCard, ctx: ExplainerRenderContext): PixelBox {
  return resolveOverlayBox(card, card.kind as ExplainerOverlayKind, ctx.width, ctx.height, ctx.shortsSafeArea);
}

export const SERIES_COLORS = (ctx: ExplainerRenderContext): readonly string[] => [
  ctx.accentColor,
  ctx.palette.green,
  ctx.palette.amber,
  ctx.palette.coral,
  ctx.palette.muted,
];

export interface TypeScale {
  readonly headline: number;
  readonly subtext: number;
  readonly label: number;
  readonly value: number;
  readonly pad: number;
}

/** Type sizes keep every text line box ≥ 28 px (readcheck RC_TOO_SMALL floor). */
export function typeScale(ctx: ExplainerRenderContext): TypeScale {
  const portrait = ctx.height > ctx.width;
  const k = Math.min(ctx.width, ctx.height) / 1080;
  return {
    headline: Math.round((portrait ? 42 : 36) * k),
    subtext: Math.round((portrait ? 26 : 24) * k),
    label: Math.round(24 * Math.max(1, k)),
    value: Math.round((portrait ? 34 : 30) * k),
    pad: Math.round((portrait ? 26 : 24) * k),
  };
}

/** Deterministic header height estimate (headline + optional subtext) used to size SVG plots. */
export function headerHeight(card: EditorialOverlayCard, ts: TypeScale, showHeader = true): number {
  if (!showHeader || !card.headline) return 0;
  return Math.round(ts.headline * 1.2 + (card.subtext ? ts.subtext * 1.3 + 6 : 0) + 14);
}

export interface OverlayShellProps {
  readonly card: EditorialOverlayCard;
  readonly ctx: ExplainerRenderContext;
  readonly box: PixelBox;
  readonly timing: CardTiming;
  readonly panel?: boolean;
  readonly showHeader?: boolean;
  readonly children?: React.ReactNode;
  readonly style?: React.CSSProperties;
}

/** Positioned card frame with enter/exit motion, optional glass panel and a data-rc headline/subtext header. */
export const OverlayShell: React.FC<OverlayShellProps> = ({
  card,
  ctx,
  box,
  timing,
  panel = true,
  showHeader = true,
  children,
  style,
}) => {
  const ts = typeScale(ctx);
  const lift = (1 - timing.env) * 18;
  return (
    <div
      data-explainer-kind={card.kind}
      style={{
        position: "absolute",
        left: box.x,
        top: box.y,
        width: box.w,
        height: box.h,
        opacity: timing.env,
        transform: `translate3d(0, ${lift.toFixed(2)}px, 0)`,
        display: "flex",
        flexDirection: "column",
        boxSizing: "border-box",
        padding: panel ? ts.pad : 0,
        borderRadius: panel ? 18 : 0,
        backgroundColor: panel ? ctx.palette.surfaceGlass : "transparent",
        border: panel ? `1px solid ${ctx.palette.border}` : "none",
        boxShadow: panel ? "0 20px 56px rgba(0, 0, 0, 0.42)" : "none",
        backdropFilter: panel ? "blur(14px)" : undefined,
        color: ctx.palette.fg,
        fontFamily: ctx.fonts.body,
        pointerEvents: "none",
        overflow: "visible",
        ...style,
      }}
    >
      {showHeader && card.headline ? (
        <div style={{ marginBottom: 14, flexShrink: 0 }}>
          <div
            data-rc="headline"
            style={{
              fontFamily: ctx.fonts.display,
              fontStyle: ctx.fonts.displayItalic ? "italic" : "normal",
              fontSize: ts.headline,
              fontWeight: 800,
              letterSpacing: -0.8,
              lineHeight: 1.2,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {card.headline}
          </div>
          {card.subtext ? (
            <div
              data-rc="subtext"
              style={{
                marginTop: 6,
                fontSize: ts.subtext,
                lineHeight: 1.3,
                color: ctx.palette.muted,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {card.subtext}
            </div>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
};

/** Holds the Remotion render until `url` is decoded, so SVG `<image>`/mask uses never capture blank. */
export function useImageReady(url: string | undefined): void {
  const [handle] = React.useState(() => (url ? delayRender(`explainer image ${url}`) : null));
  React.useEffect(() => {
    if (handle === null || !url) return undefined;
    let done = false;
    const finish = () => {
      if (!done) {
        done = true;
        continueRender(handle);
      }
    };
    const img = new Image();
    img.onload = finish;
    img.onerror = finish;
    img.src = url;
    if (img.complete) finish();
    return finish;
  }, [handle, url]);
}
