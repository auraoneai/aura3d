import React, { useLayoutEffect, useRef } from "react";
import { AbsoluteFill, continueRender, delayRender, useCurrentFrame, useVideoConfig } from "remotion";

/**
 * ReadcheckProbe — measures every `[data-rc="<role>"]` text node of the composition after layout
 * and logs one `__AURA_RC__{json}` console line per frame. `editorial/scripts/readcheck-probe.ts`
 * collects these through `@remotion/renderer` `renderStill({ onBrowserLog })`.
 *
 * Boxes are reported in composition pixels (independent of Studio zoom or render `scale`),
 * filtered to nodes with effective opacity >= 0.25 that are displayed and visible.
 */

export const READCHECK_LOG_PREFIX = "__AURA_RC__";
const MIN_PROBE_OPACITY = 0.25;

export interface ReadcheckProbeBox {
  readonly text: string;
  readonly role: string;
  readonly source: "overlay" | "caption";
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly alpha: number;
  /** Stable id of this `[data-rc]` element within the frame (document order). */
  readonly rcId: string;
  /** Ids of every `[data-rc]` ancestor (nearest first) — lets core.ts skip container/child duplicates by identity. */
  readonly rcPath: readonly string[];
  /** One rect per rendered text line (composition px), from `Range.getClientRects()`. */
  readonly lines: readonly { readonly y0: number; readonly y1: number }[];
}

export interface ReadcheckProbePayload {
  readonly frame: number;
  readonly width: number;
  readonly height: number;
  readonly boxes: readonly ReadcheckProbeBox[];
}

function effectiveOpacity(el: Element): number | null {
  let alpha = 1;
  let node: Element | null = el;
  while (node) {
    const cs = window.getComputedStyle(node);
    if (cs.display === "none") return null;
    if (node === el && (cs.visibility === "hidden" || cs.visibility === "collapse")) return null;
    const o = Number.parseFloat(cs.opacity);
    if (Number.isFinite(o)) alpha *= o;
    node = node.parentElement;
  }
  return alpha;
}

function roleToSource(role: string): "overlay" | "caption" {
  return role === "caption" || role.startsWith("caption") ? "caption" : "overlay";
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Per-line vertical extents of an element's text: `Range.getClientRects()` returns one rect per
 * inline fragment, so fragments whose vertical ranges overlap are merged into one line.
 */
function textLineRects(el: HTMLElement): { top: number; bottom: number }[] {
  const range = document.createRange();
  range.selectNodeContents(el);
  const rects = Array.from(range.getClientRects())
    .filter((r) => r.width > 0 && r.height > 0)
    .sort((a, b) => a.top - b.top);
  range.detach?.();
  const lines: { top: number; bottom: number }[] = [];
  for (const r of rects) {
    const last = lines[lines.length - 1];
    const overlap = last ? Math.min(last.bottom, r.bottom) - Math.max(last.top, r.top) : 0;
    if (last && overlap > 0.5 * Math.min(last.bottom - last.top, r.height)) {
      last.top = Math.min(last.top, r.top);
      last.bottom = Math.max(last.bottom, r.bottom);
    } else {
      lines.push({ top: r.top, bottom: r.bottom });
    }
  }
  return lines;
}

export function collectReadcheckBoxes(
  root: HTMLElement,
  compositionWidth: number,
  compositionHeight: number
): ReadcheckProbeBox[] {
  const rootRect = root.getBoundingClientRect();
  const sx = rootRect.width > 0 ? compositionWidth / rootRect.width : 1;
  const sy = rootRect.height > 0 ? compositionHeight / rootRect.height : 1;
  const scope: ParentNode = root.parentElement ?? document;
  const nodes = Array.from(scope.querySelectorAll<HTMLElement>("[data-rc]"));
  const ids = new Map<Element, string>(nodes.map((el, i) => [el, `rc${i}`]));
  const ancestorsOf = (el: HTMLElement): string[] => {
    const out: string[] = [];
    for (let p = el.parentElement?.closest("[data-rc]"); p; p = p.parentElement?.closest("[data-rc]")) {
      const id = ids.get(p);
      if (id) out.push(id);
    }
    return out;
  };
  const boxes: ReadcheckProbeBox[] = [];
  for (const el of nodes) {
    const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text.length === 0) continue;
    const alpha = effectiveOpacity(el);
    if (alpha === null || alpha < MIN_PROBE_OPACITY) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    const role = el.getAttribute("data-rc") || "text";
    boxes.push({
      text,
      role,
      source: roleToSource(role),
      x0: round2((r.left - rootRect.left) * sx),
      y0: round2((r.top - rootRect.top) * sy),
      x1: round2((r.right - rootRect.left) * sx),
      y1: round2((r.bottom - rootRect.top) * sy),
      alpha: round2(Math.min(1, alpha)),
      rcId: ids.get(el)!,
      rcPath: ancestorsOf(el),
      lines: textLineRects(el).map((l) => ({
        y0: round2((l.top - rootRect.top) * sy),
        y1: round2((l.bottom - rootRect.top) * sy),
      })),
    });
  }
  return boxes;
}

export const ReadcheckProbe: React.FC = () => {
  const frame = useCurrentFrame();
  const { width, height } = useVideoConfig();
  const rootRef = useRef<HTMLDivElement>(null);
  const loggedFrame = useRef<number | null>(null);
  useLayoutEffect(() => {
    const handle = delayRender(`aura-readcheck-probe:${frame}`);
    let cancelled = false;
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      continueRender(handle);
    };
    const finish = (): void => {
      const root = rootRef.current;
      if (!cancelled && root && loggedFrame.current !== frame) {
        loggedFrame.current = frame;
        const payload: ReadcheckProbePayload = {
          frame,
          width,
          height,
          boxes: collectReadcheckBoxes(root, width, height),
        };
        console.log(READCHECK_LOG_PREFIX + JSON.stringify(payload));
      }
      release();
    };
    const fontsReady: Promise<unknown> =
      typeof document !== "undefined" && document.fonts ? document.fonts.ready : Promise.resolve();
    fontsReady.then(
      () => requestAnimationFrame(() => requestAnimationFrame(finish)),
      () => requestAnimationFrame(finish)
    );
    return () => {
      cancelled = true;
      release();
    };
  }, [frame, width, height]);

  return <AbsoluteFill ref={rootRef} style={{ pointerEvents: "none" }} aria-hidden data-rc-probe="root" />;
};
