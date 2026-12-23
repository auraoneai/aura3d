import { describe, expect, it } from "vitest";
import {
  composeLabelBurnIn,
  drawLabelBurnIn,
  frameCaptureLabels,
  labelBurnInInstructions,
  labelBurnInScale,
  LABEL_BURN_IN_STYLE,
  type LabelBurnInContext
} from "../../../packages/engine/src/agent-api/LabelBurnIn";
import { labelLayerViewport, projectWorldLabels, resolveLabelCollisions, type ProjectedLabel } from "../../../packages/engine/src/agent-api/WorldLabelRenderer";
import { labelBurnInIfLoaded, loadLabelBurnIn, requireLabelBurnIn } from "../../../packages/engine/src/agent-api/lazy/labelBurnIn";

const label = (overrides: Partial<ProjectedLabel> = {}): ProjectedLabel => ({
  id: "a", text: "Crate", x: 100, y: 50, anchorX: 120, anchorY: 90, visible: true, clamped: false, behindCamera: false,
  fontSize: 14, color: "#fde68a", background: "#111827", leader: false, depth: 0.5, occluded: false, occlusionOpacity: 1,
  width: 80, height: 26, ...overrides
});

/** Records every call and property write in order. */
function fakeContext() {
  const ops: string[] = [];
  const state: Record<string, unknown> = {};
  const ctx = new Proxy({} as Record<string, unknown>, {
    get(_t, key: string) {
      if (key in state) return state[key];
      return (...args: unknown[]) => { ops.push(`${key}(${args.map((a) => typeof a === "number" ? Math.round(a * 100) / 100 : String(a)).join(",")})`); };
    },
    set(_t, key: string, value) { state[key] = value; ops.push(`${key}=${value}`); return true; }
  });
  return { ctx: ctx as unknown as LabelBurnInContext, ops, state };
}

describe("labelBurnInInstructions", () => {
  it("centres the box on the projected label with its DOM-measured size (diagnostics().labels parity)", () => {
    const [item] = labelBurnInInstructions([label()]);
    expect(item!.box).toEqual({ x0: 60, y0: 37, x1: 140, y1: 63 });
    expect(item!.centerX).toBe(100);
    expect(item!.font).toBe(`600 14px ${LABEL_BURN_IN_STYLE.fontFamily}`);
    expect(item!.maxTextWidth).toBe(80 - 2 * (8 + 1));
  });

  it("scales boxes, font, border and leader by the backing-store / CSS ratio (devicePixelRatio)", () => {
    const scale = labelBurnInScale({ width: 1600, height: 1200 }, { width: 800, height: 600 });
    expect(scale).toEqual({ scaleX: 2, scaleY: 2 });
    const [item] = labelBurnInInstructions([label({ leader: true })], scale);
    expect(item!.box).toEqual({ x0: 120, y0: 74, x1: 280, y1: 126 });
    expect(item!.fontPx).toBe(28);
    expect(item!.borderWidth).toBe(2);
    expect(item!.radius).toBe(12);
    expect(item!.leader).toMatchObject({ x1: 200, y1: 100, x2: 240, y2: 180, width: 2.4, opacity: 0.72 });
  });

  it("falls back to the collision estimate when no size was measured, so it equals resolveLabelCollisions' box", () => {
    const unmeasured = label({ width: undefined, height: undefined, text: "Hello world" });
    const resolved = resolveLabelCollisions([unmeasured])[0]!;
    const [item] = labelBurnInInstructions([unmeasured]);
    expect(item!.box.x1 - item!.box.x0).toBeCloseTo(resolved.width!);
    expect(item!.box.y1 - item!.box.y0).toBeCloseTo(resolved.height!);
  });

  it("skips hidden and suppressed labels, and dims occluded ones (leader opacity follows)", () => {
    const out = labelBurnInInstructions([
      label({ id: "hidden", visible: false }),
      label({ id: "suppressed", suppressed: true }),
      label({ id: "dim", occluded: true, occlusionOpacity: 0.35, leader: true })
    ]);
    expect(out.map((i) => i.id)).toEqual(["dim"]);
    expect(out[0]!.opacity).toBe(0.35);
    expect(out[0]!.leader!.opacity).toBeCloseTo(0.72 * 0.35);
  });

  it("draws clamped positions from the projection", () => {
    const identity = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    const [projected] = projectWorldLabels([{ id: "far", text: "Off", anchor: [9, 0, 0], offscreenPolicy: "clamp" }], identity, { width: 400, height: 300 });
    expect(projected!.clamped).toBe(true);
    const [item] = labelBurnInInstructions([projected!]);
    expect(item!.clamped).toBe(true);
    expect(item!.centerX).toBe(projected!.x);
    expect(item!.box.x1).toBeLessThanOrEqual(400);
  });
});

describe("drawLabelBurnIn", () => {
  it("draws leaders under all pills, then pill, border and text with the label's colour and font", () => {
    const { ctx, ops } = fakeContext();
    drawLabelBurnIn(ctx, labelBurnInInstructions([label({ id: "a", leader: true }), label({ id: "b", x: 300, text: "Two", color: "#a7f3d0" })]));
    const firstFillRect = ops.indexOf("fill()");
    const lastLeaderStroke = ops.findIndex((op, i) => op === "stroke()" && i < firstFillRect);
    expect(ops[0]).toBe("save()");
    expect(ops.at(-1)).toBe("restore()");
    expect(lastLeaderStroke).toBeGreaterThan(0);
    expect(ops).toContain("lineTo(120,90)");
    expect(ops).toContain("fillStyle=#111827");
    expect(ops).toContain(`strokeStyle=${LABEL_BURN_IN_STYLE.borderColor}`);
    expect(ops).toContain("fillStyle=#fde68a");
    expect(ops).toContain("fillText(Crate,100,50,62)");
    expect(ops).toContain("fillStyle=#a7f3d0");
    expect(ops).toContain("fillText(Two,300,50,62)");
    expect(ops).toContain("textAlign=center");
    expect(ops).toContain("textBaseline=middle");
  });

  it("keeps the DOM look by default and honours an instruction's own font, border and leader ends", () => {
    const [item] = labelBurnInInstructions([label({ leader: true })]);
    const plain = fakeContext();
    drawLabelBurnIn(plain.ctx, [item!]);
    expect(plain.ops).toContain("lineCap=round");
    const own = fakeContext();
    drawLabelBurnIn(own.ctx, [{ ...item!, font: "700 20.0px Inter", borderWidth: 0, leader: { ...item!.leader!, cap: "butt" } }]);
    expect(own.ops).toContain("lineCap=butt");
    expect(own.ops).toContain("font=700 20.0px Inter");
    expect(own.ops.filter((op) => op === "stroke()")).toHaveLength(1);
  });

  it("applies occlusion opacity as globalAlpha and does nothing for an empty list", () => {
    const { ctx, ops } = fakeContext();
    drawLabelBurnIn(ctx, labelBurnInInstructions([label({ occluded: true, occlusionOpacity: 0.35 })]));
    expect(ops).toContain("globalAlpha=0.35");
    const empty = fakeContext();
    drawLabelBurnIn(empty.ctx, []);
    expect(empty.ops).toEqual([]);
  });
});

describe("composition onto captures", () => {
  const fakeCanvas = () => {
    const { ctx, ops } = fakeContext();
    const record = ctx as unknown as Record<string, unknown>;
    record.getImageData = (_x: number, _y: number, w: number, h: number) => { ops.push("getImageData"); return { data: new Uint8ClampedArray(w * h * 4).fill(255) }; };
    ops.length = 0;
    const canvas = { width: 0, height: 0, getContext: () => ctx };
    return { canvas, ops, create: (w: number, h: number) => Object.assign(canvas, { width: w, height: h }) };
  };

  it("copies the frame first and burns labels in at capture resolution", () => {
    const { ops, create } = fakeCanvas();
    const source = {} as CanvasImageSource;
    const out = composeLabelBurnIn(source, 1600, 1200, [label()], { width: 800, height: 600 }, create);
    expect(out.width).toBe(1600);
    expect(ops[0]).toBe("drawImage([object Object],0,0,1600,1200)");
    expect(ops).toContain("fillText(Crate,200,100,124)");
  });

  it("frame-capture overlay rasterizes only when a label is visible", () => {
    const visible = fakeCanvas();
    const result = frameCaptureLabels(4, 2, [label({ x: 1, y: 1, width: 2, height: 1 })], { width: 4, height: 2 }, visible.create);
    expect(result.instructions).toHaveLength(1);
    expect(visible.ops).toContain("clearRect(0,0,4,2)");
    expect(result.pixels).toHaveLength(32);
    const hidden = fakeCanvas();
    const none = frameCaptureLabels(4, 2, [label({ visible: false })], { width: 4, height: 2 }, hidden.create);
    expect(none.instructions).toEqual([]);
    expect(none.pixels.every((v) => v === 0)).toBe(true);
    expect(hidden.ops).toEqual([]);
  });

  it("labelLayerViewport mirrors the DOM layer's CSS viewport fallback chain", () => {
    const rect = (width: number, height: number) => ({ width, height }) as DOMRect;
    expect(labelLayerViewport({ getBoundingClientRect: () => rect(800, 600), clientWidth: 1, clientHeight: 1, width: 1600, height: 1200 }))
      .toEqual({ width: 800, height: 600, compact: false });
    expect(labelLayerViewport({ getBoundingClientRect: () => rect(0, 0), clientWidth: 0, clientHeight: 0, width: 320, height: 200 }))
      .toEqual({ width: 320, height: 200, compact: true });
  });
});

describe("lazy burn-in loading", () => {
  it("returns a draw-nothing stand-in before loading when no label is visible, flags the impossible visible-but-unloaded state, then serves the module", async () => {
    if (!labelBurnInIfLoaded()) {
      const standIn = requireLabelBurnIn([label({ visible: false })], "app.screenshot");
      expect(standIn.frameCaptureLabels(2, 2, [], { width: 2, height: 2 }).instructions).toEqual([]);
      // No label layer can exist before the module loads, so visible labels here are an engine bug, not a race.
      expect(() => requireLabelBurnIn([label()], "app.screenshot")).toThrow(/LABEL_BURN_IN_INTERNAL/);
    }
    const mod = await loadLabelBurnIn();
    expect(requireLabelBurnIn([label()], "app.screenshot")).toBe(mod);
    expect(labelBurnInIfLoaded()).toBe(mod);
  });
});
