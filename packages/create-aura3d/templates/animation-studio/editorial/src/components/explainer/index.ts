/**
 * Explainer Overlay Kit — frame-pure SVG/React overlays for the Remotion editorial layer.
 *
 * Every overlay is a pure function of (card, frame, fps, size, palette): no Math.random,
 * no Date.now, seeded RNG from the card id; text nodes carry `data-rc` roles for readcheck.
 * Algorithms re-implemented from ideas in doorlessai/explainer-video (MIT, © 2026 Crazy Mei);
 * world geometry is Natural Earth 1:110m (public domain).
 */
import React from "react";
import type { EditorialOverlayCard, ExplainerOverlayKind } from "../../types";
import { BarChartOverlay, BarRaceOverlay, CounterOverlay, DonutOverlay, LineChartOverlay } from "./charts";
import { CompareSplitOverlay, FlowOverlay, IsoStackOverlay, TimelineOverlay } from "./diagrams";
import {
  HighlighterOverlay,
  QuoteOverlay,
  ReceiptOverlay,
  StampOverlay,
  StrikeOverlay,
  WindowTerminalOverlay,
} from "./editorial-marks";
import { explainerKindAcceptsData, isExplainerOverlayKind } from "./layout";
import { MapPinOverlay, MapRouteOverlay } from "./maps";
import type { ExplainerOverlayProps, ExplainerRenderContext } from "./shared";
import { HalftonePanelOverlay, PolaroidOverlay, RedYarnOverlay, SketchCircleOverlay } from "./sketch";

export const EXPLAINER_OVERLAY_COMPONENTS: Readonly<Record<ExplainerOverlayKind, React.FC<ExplainerOverlayProps>>> = {
  "line-chart": LineChartOverlay,
  "bar-chart": BarChartOverlay,
  "bar-race": BarRaceOverlay,
  donut: DonutOverlay,
  counter: CounterOverlay,
  "compare-split": CompareSplitOverlay,
  "map-route": MapRouteOverlay,
  "map-pin": MapPinOverlay,
  flow: FlowOverlay,
  "iso-stack": IsoStackOverlay,
  timeline: TimelineOverlay,
  highlighter: HighlighterOverlay,
  stamp: StampOverlay,
  strike: StrikeOverlay,
  quote: QuoteOverlay,
  receipt: ReceiptOverlay,
  "window-terminal": WindowTerminalOverlay,
  "sketch-circle": SketchCircleOverlay,
  "red-yarn": RedYarnOverlay,
  polaroid: PolaroidOverlay,
  "halftone-panel": HalftonePanelOverlay,
};

/**
 * Renders one explainer card for the current frame. Returns null when the kind is not an
 * explainer kind or the card is outside its window. A payload whose `data.type` the kind does
 * not accept is ignored (the card degrades to its headline-only state) rather than crashing.
 */
export function renderExplainerOverlay(card: EditorialOverlayCard, ctx: ExplainerRenderContext): React.ReactElement | null {
  if (!isExplainerOverlayKind(card.kind)) return null;
  const sec = ctx.frame / Math.max(1, ctx.fps);
  if (sec < card.startSec || sec > card.endSec) return null;
  const Component = EXPLAINER_OVERLAY_COMPONENTS[card.kind];
  const safeCard: EditorialOverlayCard =
    card.data && !explainerKindAcceptsData(card.kind, card.data.type) ? { ...card, data: undefined } : card;
  return React.createElement(Component, { key: card.id, card: safeCard, ctx });
}

export {
  BarChartOverlay,
  BarRaceOverlay,
  CompareSplitOverlay,
  CounterOverlay,
  DonutOverlay,
  FlowOverlay,
  HalftonePanelOverlay,
  HighlighterOverlay,
  IsoStackOverlay,
  LineChartOverlay,
  MapPinOverlay,
  MapRouteOverlay,
  PolaroidOverlay,
  QuoteOverlay,
  ReceiptOverlay,
  RedYarnOverlay,
  SketchCircleOverlay,
  StampOverlay,
  StrikeOverlay,
  TimelineOverlay,
  WindowTerminalOverlay,
};
export { createExplainerContext } from "./shared";
export type { ExplainerOverlayProps, ExplainerRenderContext } from "./shared";
export {
  EXPLAINER_DEFAULT_BOXES,
  EXPLAINER_KIND_DATA_TYPES,
  explainerKindAcceptsData,
  isExplainerOverlayKind,
  resolveOverlayBox,
} from "./layout";
export { greatCircle, projectEquirect, projectOrthographic } from "./geo";
