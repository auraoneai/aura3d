/**
 * Label burn-in for captures.
 *
 * World and HUD labels (`labels.*`) are drawn by the DOM world-label layer above the canvas, so a
 * canvas readback (`app.screenshot()`, `app.screenshotAsync()`, `app.getFrameCapture()`) never
 * contained them. This module redraws the layer's current projection into capture pixels: the same
 * pill, text, leader line, occlusion dimming and clamped placement the DOM shows.
 *
 * ## Why 2D compositing on the readback, not a GPU text pass
 *
 * The engine's SDF glyph atlas covers a fixed glyph set and a different face from the DOM layer, so a
 * GPU pass could not reproduce the DOM label's font, and the readcheck boxes are measured from the DOM
 * layout. Canvas 2D resolves the same CSS font stack and colour strings as the DOM, and composites onto
 * the readback on both backends identically. Captures are not on the per-frame path, so the extra copy
 * only costs anything when `includeLabels` is requested.
 *
 * ## Placement parity
 *
 * Boxes come straight from `ProjectedLabel` (what `app.diagnostics().labels` reports): centre `x`/`y`
 * and the DOM-measured `width`/`height` the collision pass recorded. {@link labelBurnInInstructions} is
 * pure, so tools can measure exactly the boxes a capture draws.
 *
 * Loaded lazily (see `labelBurnInLoader.ts`): scenes without labels never fetch it.
 */

import type { ProjectedLabel } from "./WorldLabelRenderer.js";

/** DOM label styling mirrored from `createWorldLabelLayer` (CSS pixels). */
export const LABEL_BURN_IN_STYLE = {
  fontFamily: "system-ui,-apple-system,BlinkMacSystemFont,sans-serif",
  fontWeight: 600,
  paddingX: 8,
  paddingY: 4,
  borderWidth: 1,
  borderColor: "rgba(148,163,184,0.5)",
  radius: 6,
  leaderWidth: 1.2,
  leaderOpacity: 0.72
} as const;

/** Scale from the label layer's CSS-pixel space to capture pixels. */
export interface LabelBurnInScale {
  readonly scaleX: number;
  readonly scaleY: number;
}

/** One label to draw, in capture pixels. */
export interface LabelBurnInInstruction {
  readonly id: string;
  readonly text: string;
  readonly role: ProjectedLabel["role"];
  /** Pill rectangle including padding and border; the same box `diagnostics().labels` describes, scaled. */
  readonly box: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
  readonly centerX: number;
  readonly centerY: number;
  /** CSS font shorthand at capture scale. */
  readonly font: string;
  readonly fontPx: number;
  readonly color: string;
  readonly background: string;
  readonly borderColor: string;
  readonly borderWidth: number;
  readonly radius: number;
  /** Widest the text may be drawn and still sit inside the padding. */
  readonly maxTextWidth: number;
  /** Occlusion opacity (1 unoccluded, 0.35 dimmed). Hidden labels are not emitted. */
  readonly opacity: number;
  readonly occluded: boolean;
  readonly clamped: boolean;
  /** Leader line from the box centre to the projected anchor; drawn under every pill, as in the DOM. */
  readonly leader?: {
    readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number;
    readonly width: number; readonly color: string; readonly opacity: number;
  } | undefined;
}

/**
 * Scale between a capture of `output` pixels and the CSS-pixel `viewport` labels were projected into.
 * For a normal canvas this is `canvas.width / cssWidth`, i.e. `devicePixelRatio` times any render scale.
 */
export function labelBurnInScale(
  output: { readonly width: number; readonly height: number },
  viewport: { readonly width: number; readonly height: number }
): LabelBurnInScale {
  const scaleX = viewport.width > 0 ? output.width / viewport.width : 1;
  const scaleY = viewport.height > 0 ? output.height / viewport.height : 1;
  return { scaleX: Number.isFinite(scaleX) && scaleX > 0 ? scaleX : 1, scaleY: Number.isFinite(scaleY) && scaleY > 0 ? scaleY : 1 };
}

/**
 * Turn the label layer's projection (`app.diagnostics().labels`) into draw instructions in capture pixels.
 *
 * Only visible labels with non-zero opacity are emitted, in input order (the DOM's stacking order).
 * Each box is centred on the label's `x`/`y` with its recorded `width`/`height`; when a label has no
 * recorded size (a caller-built `ProjectedLabel`), the collision pass's estimate is used
 * (`text.length * fontSize * 0.62 + 18` by `fontSize * 1.2 + 10`), so the result still equals the box
 * `resolveLabelCollisions` reasons about.
 */
export function labelBurnInInstructions(
  labels: readonly ProjectedLabel[],
  scale: Partial<LabelBurnInScale> = {}
): LabelBurnInInstruction[] {
  const sx = scale.scaleX ?? 1;
  const sy = scale.scaleY ?? 1;
  const s = (sx + sy) / 2;
  const style = LABEL_BURN_IN_STYLE;
  const out: LabelBurnInInstruction[] = [];
  for (const label of labels) {
    if (!label.visible || label.suppressed === true) continue;
    const opacity = Number.isFinite(label.occlusionOpacity) ? Math.max(0, Math.min(1, label.occlusionOpacity)) : 1;
    if (opacity <= 0) continue;
    const width = label.width && label.width > 0 ? label.width : Math.max(48, label.text.length * label.fontSize * 0.62 + 18);
    const height = label.height && label.height > 0 ? label.height : label.fontSize * 1.2 + 10;
    const centerX = label.x * sx;
    const centerY = label.y * sy;
    const fontPx = label.fontSize * s;
    const inset = (style.paddingX + style.borderWidth) * 2 * sx;
    out.push({
      id: label.id,
      text: label.text,
      role: label.role,
      box: {
        x0: (label.x - width / 2) * sx,
        y0: (label.y - height / 2) * sy,
        x1: (label.x + width / 2) * sx,
        y1: (label.y + height / 2) * sy
      },
      centerX,
      centerY,
      font: `${style.fontWeight} ${round2(fontPx)}px ${style.fontFamily}`,
      fontPx,
      color: label.color,
      background: label.background,
      borderColor: style.borderColor,
      borderWidth: style.borderWidth * s,
      radius: style.radius * s,
      maxTextWidth: Math.max(1, width * sx - inset),
      opacity,
      occluded: label.occluded,
      clamped: label.clamped,
      ...(label.leader ? {
        leader: {
          x1: centerX, y1: centerY, x2: label.anchorX * sx, y2: label.anchorY * sy,
          width: style.leaderWidth * s, color: label.color, opacity: style.leaderOpacity * opacity
        }
      } : {})
    });
  }
  return out;
}

/** The subset of `CanvasRenderingContext2D` the burn-in draws with. */
export type LabelBurnInContext = Pick<CanvasRenderingContext2D,
  "save" | "restore" | "beginPath" | "moveTo" | "lineTo" | "arcTo" | "closePath" | "fill" | "stroke" | "fillText"
> & {
  globalAlpha: number;
  fillStyle: CanvasRenderingContext2D["fillStyle"];
  strokeStyle: CanvasRenderingContext2D["strokeStyle"];
  lineWidth: number;
  lineCap: CanvasLineCap;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
};

/**
 * Draw instructions onto a 2D context already holding the frame. Leaders first, then pills and text in
 * order, matching the DOM layer, where the leader SVG sits beneath every label element.
 *
 * The context can hold any image (a screenshot, or several averaged frames). Font, weight, colours, radius, border and
 * leader come from each instruction, so a caller with its own label look builds instructions and passes them here; one
 * call per instruction keeps each leader directly under its own pill. `leaderCap` sets the leader's line ends (default
 * `"round"`, as the DOM layer draws them).
 */
export function drawLabelBurnIn(
  context: LabelBurnInContext,
  instructions: readonly LabelBurnInInstruction[],
  options: { readonly leaderCap?: CanvasLineCap | undefined } = {}
): void {
  if (!instructions.length) return;
  context.save();
  try {
    for (const item of instructions) {
      const leader = item.leader;
      if (!leader) continue;
      context.globalAlpha = leader.opacity;
      context.strokeStyle = leader.color;
      context.lineWidth = leader.width;
      context.lineCap = options.leaderCap ?? "round";
      context.beginPath();
      context.moveTo(leader.x1, leader.y1);
      context.lineTo(leader.x2, leader.y2);
      context.stroke();
    }
    for (const item of instructions) {
      context.globalAlpha = item.opacity;
      roundedRect(context, item.box, item.radius);
      context.fillStyle = item.background;
      context.fill();
      if (item.borderWidth > 0) {
        // Inset by half the stroke so the border lies inside the box, as a CSS border-box does.
        const half = item.borderWidth / 2;
        roundedRect(context, { x0: item.box.x0 + half, y0: item.box.y0 + half, x1: item.box.x1 - half, y1: item.box.y1 - half }, Math.max(0, item.radius - half));
        context.strokeStyle = item.borderColor;
        context.lineWidth = item.borderWidth;
        context.stroke();
      }
      context.fillStyle = item.color;
      context.font = item.font;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(item.text, item.centerX, item.centerY, item.maxTextWidth);
    }
  } finally {
    context.restore();
  }
}

function roundedRect(context: LabelBurnInContext, box: LabelBurnInInstruction["box"], radius: number): void {
  const w = Math.max(0, box.x1 - box.x0);
  const h = Math.max(0, box.y1 - box.y0);
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  context.beginPath();
  context.moveTo(box.x0 + r, box.y0);
  context.lineTo(box.x1 - r, box.y0);
  context.arcTo(box.x1, box.y0, box.x1, box.y0 + r, r);
  context.lineTo(box.x1, box.y1 - r);
  context.arcTo(box.x1, box.y1, box.x1 - r, box.y1, r);
  context.lineTo(box.x0 + r, box.y1);
  context.arcTo(box.x0, box.y1, box.x0, box.y1 - r, r);
  context.lineTo(box.x0, box.y0 + r);
  context.arcTo(box.x0, box.y0, box.x0 + r, box.y0, r);
  context.closePath();
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Labels overlay for a native frame capture (sized to the capture, i.e. the canvas backing store): draw list plus the rasterized overlay. */
export interface AuraFrameCaptureLabels {
  readonly width: number;
  readonly height: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly instructions: readonly LabelBurnInInstruction[];
  /**
   * Straight-alpha RGBA8 display-space overlay, `width * height * 4` bytes, top row first. Composite it
   * with source-over after tone mapping the capture's linear radiance; it is not mixed into `radiance`,
   * because labels are display-referred and would otherwise be tone mapped along with the scene.
   */
  readonly pixels: Uint8ClampedArray;
}

type Canvas2DTarget = { width: number; height: number; getContext(type: "2d"): unknown };

function createCaptureCanvas(width: number, height: number): Canvas2DTarget & { toDataURL?: (type?: string) => string } {
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height) as unknown as Canvas2DTarget;
  throw new Error("LABEL_BURN_IN_UNAVAILABLE: no canvas 2D implementation in this realm");
}

function context2d(target: Canvas2DTarget): CanvasRenderingContext2D {
  const context = target.getContext("2d") as CanvasRenderingContext2D | null;
  if (!context) throw new Error("LABEL_BURN_IN_UNAVAILABLE: could not create a 2D context for the capture");
  return context;
}

/**
 * Copy `source` (the just-rendered canvas or a decoded worker frame) into a 2D canvas of `width` by
 * `height` and burn `labels` into it. `viewport` is the label layer's CSS viewport.
 */
export function composeLabelBurnIn(
  source: CanvasImageSource,
  width: number,
  height: number,
  labels: readonly ProjectedLabel[],
  viewport: { readonly width: number; readonly height: number },
  createCanvas: (width: number, height: number) => Canvas2DTarget = createCaptureCanvas
): Canvas2DTarget {
  const target = createCanvas(width, height);
  const context = context2d(target);
  context.drawImage(source, 0, 0, width, height);
  drawLabelBurnIn(context, labelBurnInInstructions(labels, labelBurnInScale({ width, height }, viewport)));
  return target;
}

/** PNG screenshot of `source` with the labels burned in. */
export function screenshotWithLabels(
  source: CanvasImageSource,
  width: number,
  height: number,
  labels: readonly ProjectedLabel[],
  viewport: { readonly width: number; readonly height: number }
): { readonly mimeType: "image/png"; readonly dataUrl: string; readonly width: number; readonly height: number } {
  const target = composeLabelBurnIn(source, width, height, labels, viewport) as Canvas2DTarget & { toDataURL?: (type?: string) => string };
  if (typeof target.toDataURL !== "function") throw new Error("LABEL_BURN_IN_UNAVAILABLE: capture canvas cannot encode PNG synchronously");
  return { mimeType: "image/png", dataUrl: target.toDataURL("image/png"), width, height };
}

/** Rasterize the label overlay alone (transparent elsewhere) for a native frame capture. */
export function frameCaptureLabels(
  width: number,
  height: number,
  labels: readonly ProjectedLabel[],
  viewport: { readonly width: number; readonly height: number },
  createCanvas: (width: number, height: number) => Canvas2DTarget = createCaptureCanvas
): AuraFrameCaptureLabels {
  const scale = labelBurnInScale({ width, height }, viewport);
  const instructions = labelBurnInInstructions(labels, scale);
  if (!instructions.length) return { width, height, ...scale, instructions, pixels: new Uint8ClampedArray(width * height * 4) };
  const target = createCanvas(width, height);
  const context = context2d(target);
  context.clearRect(0, 0, width, height);
  drawLabelBurnIn(context, instructions);
  return { width, height, ...scale, instructions, pixels: context.getImageData(0, 0, width, height).data };
}
