import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  EXPLAINER_KIND_DATA_TYPES as DOC_KIND_DATA_TYPES,
  EXPLAINER_OVERLAY_KINDS as DOC_OVERLAY_KINDS
} from "../src/episode-document";
import { EXPLAINER_OVERLAY_KINDS } from "../editorial/src/types";
import {
  centralAngleDeg,
  equirectViewFromFocus,
  greatCircle,
  projectEquirect,
  projectOrthographic,
  wrapLon
} from "../editorial/src/components/explainer/geo";
import {
  EXPLAINER_DEFAULT_BOXES,
  EXPLAINER_KIND_DATA_TYPES,
  barRaceFrame,
  capSeries,
  counterValueAt,
  explainerKindAcceptsData,
  formatCounterValue,
  formatNumber,
  hashString,
  layoutFlowGraph,
  mulberry32,
  niceTicks,
  parseReceiptAmount,
  resolveOverlayBox,
  safeZoneFor,
  sketchEllipsePoints,
  typewriterVisibleChars,
  type OverlayDataType
} from "../editorial/src/components/explainer/layout";
import {
  FLASH_MAX_PER_SECOND,
  FLASH_MAX_WHITE_OPACITY,
  activeTransitionAt,
  beatPunchScale,
  flashOpacity,
  punchFrames,
  signatureTransitionShots,
  transitionCutFrames,
  transitionFrames
} from "../editorial/src/components/transitions/transition-logic";
import { captionPageFor, typewriterCharsAt } from "../editorial/src/components/captions/caption-logic";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const EDITORIAL_SRC = resolve(__dirname, "../editorial/src");

const ALL_DATA_TYPES: readonly OverlayDataType[] = [
  "series", "multi-series", "segments", "counter", "geo", "graph", "layers", "events", "lines", "compare", "image"
];

describe("explainer kind/data contract", () => {
  it("editorial kinds mirror the EpisodeDocument kinds exactly", () => {
    expect([...EXPLAINER_OVERLAY_KINDS]).toEqual([...DOC_OVERLAY_KINDS]);
    expect(new Set(EXPLAINER_OVERLAY_KINDS).size).toBe(21);
  });

  it("EXPLAINER_KIND_DATA_TYPES covers every kind and matches episode-document", () => {
    expect(Object.keys(EXPLAINER_KIND_DATA_TYPES).sort()).toEqual([...EXPLAINER_OVERLAY_KINDS].sort());
    for (const kind of EXPLAINER_OVERLAY_KINDS) {
      expect([...EXPLAINER_KIND_DATA_TYPES[kind]].sort(), kind).toEqual([...DOC_KIND_DATA_TYPES[kind]].sort());
    }
  });

  it("explainerKindAcceptsData is exhaustive over kinds × data types", () => {
    for (const kind of EXPLAINER_OVERLAY_KINDS) {
      expect(explainerKindAcceptsData(kind, undefined)).toBe(true);
      for (const type of ALL_DATA_TYPES) {
        expect(explainerKindAcceptsData(kind, type), `${kind}/${type}`).toBe(DOC_KIND_DATA_TYPES[kind].includes(type));
      }
    }
  });

  it("every kind has landscape + portrait default boxes inside 0..1", () => {
    for (const kind of EXPLAINER_OVERLAY_KINDS) {
      for (const b of [EXPLAINER_DEFAULT_BOXES[kind].landscape, EXPLAINER_DEFAULT_BOXES[kind].portrait]) {
        expect(b.x).toBeGreaterThanOrEqual(0);
        expect(b.y).toBeGreaterThanOrEqual(0);
        expect(b.x + b.w).toBeLessThanOrEqual(1);
        expect(b.y + b.h).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("geo", () => {
  it("greatCircle hits both endpoints exactly and stays on the sphere", () => {
    const a: [number, number] = [-123.1, 49.3];
    const b: [number, number] = [139.7, 35.7];
    const path = greatCircle(a, b, 50);
    expect(path).toHaveLength(50);
    expect(path[0]).toEqual(a);
    expect(path[49]).toEqual(b);
    const total = centralAngleDeg(a, b);
    let sum = 0;
    for (let i = 1; i < path.length; i += 1) sum += centralAngleDeg(path[i - 1], path[i]);
    expect(sum).toBeCloseTo(total, 6);
    // Vancouver → Tokyo goes over the North Pacific: the midpoint sits north of both cities.
    expect(path[25][1]).toBeGreaterThan(49.3);
  });

  it("greatCircle handles coincident and antipodal points deterministically", () => {
    expect(greatCircle([10, 10], [10, 10], 4)).toEqual([[10, 10], [10, 10], [10, 10], [10, 10]]);
    const anti = greatCircle([0, 0], [180, 0], 9);
    expect(anti[0]).toEqual([0, 0]);
    expect(anti[8]).toEqual([180, 0]);
    expect(anti.every(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat))).toBe(true);
    expect(anti).toEqual(greatCircle([0, 0], [180, 0], 9));
  });

  it("projectEquirect maps the world view corners and center", () => {
    const rect = { x: 10, y: 20, w: 360, h: 180 };
    expect(projectEquirect(0, 0, rect)).toEqual({ x: 190, y: 110 });
    expect(projectEquirect(-180, 90, rect)).toEqual({ x: 10, y: 20 });
    const sw = projectEquirect(90, -45, rect);
    expect(sw.x).toBeCloseTo(280);
    expect(sw.y).toBeCloseTo(155);
    expect(wrapLon(190)).toBe(-170);
    expect(wrapLon(-180)).toBe(-180);
  });

  it("equirect focus view keeps aspect and clamps latitude", () => {
    const view = equirectViewFromFocus({ lon: -123, lat: 85, zoom: 4 }, { x: 0, y: 0, w: 1600, h: 900 });
    expect(view.lonSpan).toBe(90);
    expect(view.latSpan).toBeCloseTo(50.625);
    expect(view.lat0 + view.latSpan / 2).toBeLessThanOrEqual(90);
  });

  it("projectOrthographic centers the focus and hides the far side", () => {
    const c = projectOrthographic(20, 10, { lon: 20, lat: 10 }, 2);
    expect(c.x).toBeCloseTo(0);
    expect(c.y).toBeCloseTo(0);
    expect(c.visible).toBe(true);
    const east = projectOrthographic(90, 0, { lon: 0, lat: 0 });
    expect(east.x).toBeCloseTo(1);
    const north = projectOrthographic(0, 90, { lon: 0, lat: 0 });
    expect(north.y).toBeCloseTo(-1);
    expect(projectOrthographic(180, 0, { lon: 0, lat: 0 }).visible).toBe(false);
  });

  it("ships a public-domain Natural Earth world file within the 60 KB budget", () => {
    const file = resolve(EDITORIAL_SRC, "data/world-110m.json");
    expect(statSync(file).size).toBeLessThanOrEqual(60 * 1024);
    const json = JSON.parse(readFileSync(file, "utf8")) as { source: string; land: number[][][] };
    expect(json.source).toMatch(/Natural Earth.*public domain/i);
    expect(json.land.length).toBeGreaterThan(20);
    for (const ring of json.land) {
      expect(ring.length).toBeGreaterThanOrEqual(4);
      for (const [lon, lat] of ring) {
        expect(Math.abs(lon)).toBeLessThanOrEqual(180);
        expect(Math.abs(lat)).toBeLessThanOrEqual(90);
      }
    }
  });
});

describe("charts", () => {
  const series = [
    { name: "A", values: [10, 30, 50] },
    { name: "B", values: [20, 25, 40] },
    { name: "C", values: [30, 20, 10] }
  ];

  it("bar race ranks are integral at keyframes and sorted by value", () => {
    const f0 = barRaceFrame(series, 3, 0);
    expect(f0.map((e) => [e.name, e.rank])).toEqual([["C", 0], ["B", 1], ["A", 2]]);
    const f2 = barRaceFrame(series, 3, 2);
    expect(f2.map((e) => [e.name, e.rank])).toEqual([["A", 0], ["B", 1], ["C", 2]]);
  });

  it("bar race rank interpolation is continuous (no jumps) and deterministic", () => {
    const samples = 400;
    let prev = barRaceFrame(series, 3, 0);
    for (let i = 1; i <= samples; i += 1) {
      const u = (i / samples) * 2;
      const cur = barRaceFrame(series, 3, u);
      for (const e of cur) {
        const before = prev.find((p) => p.name === e.name)!;
        expect(Math.abs(e.rank - before.rank)).toBeLessThan(0.05);
        expect(e.rank).toBeGreaterThanOrEqual(0);
        expect(e.rank).toBeLessThanOrEqual(2);
      }
      prev = cur;
    }
    expect(barRaceFrame(series, 3, 1.37)).toEqual(barRaceFrame(series, 3, 1.37));
  });

  it("bar race ties break by series index (stable)", () => {
    const tied = barRaceFrame([{ name: "X", values: [5] }, { name: "Y", values: [5] }], 1, 0);
    expect(tied.map((e) => e.name)).toEqual(["X", "Y"]);
    expect(barRaceFrame([], 3, 1)).toEqual([]);
  });

  it("counter formatting is locale-independent with tabular-friendly grouping", () => {
    expect(formatNumber(1234567)).toBe("1,234,567");
    expect(formatNumber(-0.004, 2)).toBe("0.00");
    expect(formatNumber(-1500.5, 1)).toBe("-1,500.5");
    expect(formatNumber(Number.NaN)).toBe("0");
    expect(formatCounterValue(2500000, { prefix: "$", suffix: "+" })).toBe("$2,500,000+");
    expect(formatCounterValue(99.456, { decimals: 1, suffix: "%" })).toBe("99.5%");
    expect(counterValueAt(0, 100, 0.5)).toBe(50);
    expect(counterValueAt(3, 7, 1)).toBe(7);
    expect(counterValueAt(3, 7, 2)).toBe(7);
    expect(counterValueAt(3, 7, -1)).toBe(3);
  });

  it("nice ticks cover the data with round steps", () => {
    const t = niceTicks(0, 87, 5);
    expect(t.ticks[0]).toBe(0);
    expect(t.ticks[t.ticks.length - 1]).toBeGreaterThanOrEqual(87);
    expect([1, 2, 5, 10, 20, 25, 50]).toContain(t.step);
    const neg = niceTicks(-3.2, 7.9, 5);
    expect(neg.min).toBeLessThanOrEqual(-3.2);
    expect(neg.max).toBeGreaterThanOrEqual(7.9);
    for (let i = 1; i < neg.ticks.length; i += 1) expect(neg.ticks[i] - neg.ticks[i - 1]).toBeCloseTo(neg.step);
    const flat = niceTicks(5, 5);
    expect(flat.max).toBeGreaterThan(flat.min);
  });

  it("caps more than 12 bars to the top 11 + Others", () => {
    const labels = Array.from({ length: 15 }, (_, i) => `L${i}`);
    const values = Array.from({ length: 15 }, (_, i) => i + 1);
    const capped = capSeries(labels, values, 12);
    expect(capped).toHaveLength(12);
    expect(capped[11]).toEqual({ label: "Others", value: 1 + 2 + 3 + 4, highlight: false });
    expect(capSeries(["a"], [1], 12, 0)).toEqual([{ label: "a", value: 1, highlight: true }]);
  });
});

describe("layout, seeds, diagrams", () => {
  it("card boxes stay inside the safe zone and clear the Shorts rail", () => {
    const zone = safeZoneFor(1080, 1920);
    const box = resolveOverlayBox({ box: { x: 0.9, y: 0.9, w: 0.5, h: 0.2 } }, "bar-chart", 1080, 1920, true);
    expect(box.x).toBeGreaterThanOrEqual(zone.x0);
    expect(box.y + box.h).toBeLessThanOrEqual(zone.y1 + 1e-9);
    expect(box.x + box.w).toBeLessThanOrEqual(948 + 1e-9);
    for (const kind of EXPLAINER_OVERLAY_KINDS) {
      for (const [w, h] of [[1920, 1080], [1080, 1920]] as const) {
        const b = resolveOverlayBox({}, kind, w, h, true);
        const z = safeZoneFor(w, h);
        expect(b.x).toBeGreaterThanOrEqual(z.x0 - 1e-9);
        expect(b.y).toBeGreaterThanOrEqual(z.y0 - 1e-9);
        expect(b.x + b.w).toBeLessThanOrEqual(z.x1 + 1e-9);
        expect(b.y + b.h).toBeLessThanOrEqual(z.y1 + 1e-9);
      }
    }
    const portraitOverride = resolveOverlayBox(
      { box: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, portraitBox: { x: 0.2, y: 0.2, w: 0.5, h: 0.2 } },
      "quote",
      1080,
      1920,
      false
    );
    expect(portraitOverride.x).toBeCloseTo(216);
    expect(portraitOverride.w).toBeCloseTo(540);
  });

  it("seeded RNG and sketch paths are deterministic per card id", () => {
    const a = mulberry32(hashString("card-1"));
    const b = mulberry32(hashString("card-1"));
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(hashString("card-1")).not.toBe(hashString("card-2"));
    const p1 = sketchEllipsePoints(0, 0, 100, 50, hashString("x"));
    expect(p1).toEqual(sketchEllipsePoints(0, 0, 100, 50, hashString("x")));
    expect(p1).not.toEqual(sketchEllipsePoints(0, 0, 100, 50, hashString("y")));
  });

  it("flow layout uses longest-path layers and survives cycles", () => {
    const nodes = ["a", "b", "c", "d"].map((id) => ({ id, label: id.toUpperCase() }));
    const layout = layoutFlowGraph(nodes, [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
      { from: "a", to: "c" },
      { from: "c", to: "d" }
    ]);
    expect(layout.map((n) => n.layer)).toEqual([0, 1, 2, 3]);
    const cyclic = layoutFlowGraph(nodes.slice(0, 2), [{ from: "a", to: "b" }, { from: "b", to: "a" }]);
    expect(cyclic.every((n) => n.layer >= 0 && n.layer < 2)).toBe(true);
    expect(layoutFlowGraph(Array.from({ length: 20 }, (_, i) => ({ id: `n${i}`, label: `${i}` })), [])).toHaveLength(12);
  });

  it("typewriter and receipt helpers", () => {
    expect(typewriterVisibleChars(1, 28)).toBe(28);
    expect(typewriterVisibleChars(-1)).toBe(0);
    expect(parseReceiptAmount("Coffee ....... $4.50")).toBe(4.5);
    expect(parseReceiptAmount("Rent 1,200")).toBe(1200);
    expect(parseReceiptAmount("Thank you")).toBeNull();
  });
});

describe("transitions, beat punch, captions", () => {
  const shots = [{ startSec: 0 }, { startSec: 0.2 }, { startSec: 0.5 }, { startSec: 2 }, { startSec: 2.3 }, { startSec: 4 }];

  it("transition length is 6–10 frames", () => {
    for (const fps of [24, 30, 60]) {
      const n = transitionFrames(fps);
      expect(n).toBeGreaterThanOrEqual(6);
      expect(n).toBeLessThanOrEqual(10);
    }
  });

  it("flash cuts respect ≤ 2 flashes/s and the 0.6 opacity cap", () => {
    const fps = 30;
    const cuts = transitionCutFrames(shots, fps, "flash");
    expect(cuts).toEqual([6, 60, 120]);
    for (let i = 0; i < cuts.length; i += 1) {
      const inWindow = cuts.filter((c) => c >= cuts[i] && c < cuts[i] + fps);
      expect(inWindow.length).toBeLessThanOrEqual(FLASH_MAX_PER_SECOND);
    }
    for (let p = -1; p <= 1; p += 0.05) expect(flashOpacity(p)).toBeLessThanOrEqual(FLASH_MAX_WHITE_OPACITY);
    expect(flashOpacity(0)).toBe(FLASH_MAX_WHITE_OPACITY);
    expect(transitionCutFrames(shots, fps, "iris")).toEqual([6, 15, 60, 69, 120]);
  });

  it("active transition window is centered on the cut", () => {
    const at = activeTransitionAt(60, [60], 8);
    expect(at?.phase).toBe(0);
    expect(activeTransitionAt(56, [60], 8)?.phase).toBe(-1);
    expect(activeTransitionAt(55, [60], 8)).toBeNull();
    expect(activeTransitionAt(64, [60], 8)).toBeNull();
  });

  it("beat punch peaks at the configured scale and returns to 1", () => {
    const punches = punchFrames(
      [
        { id: "a", t: 1, sfx: "stamp", punch: true },
        { id: "b", t: 2, sfx: "pop" },
        { id: "c", t: 1, sfx: "stamp", punch: true }
      ],
      30
    );
    expect(punches).toEqual([30]);
    expect(beatPunchScale(29, punches)).toBe(1);
    expect(beatPunchScale(32, punches, 1.035, 8)).toBeCloseTo(1.035);
    expect(beatPunchScale(38, punches, 1.035, 8)).toBe(1);
    let max = 1;
    for (let f = 25; f < 45; f += 1) max = Math.max(max, beatPunchScale(f, punches, 1.05, 10));
    expect(max).toBeCloseTo(1.05);
  });

  it("caption paging and typewriter reveal follow word timestamps", () => {
    const words = [
      { word: "Why", startTime: 0, endTime: 0.3 },
      { word: "cities", startTime: 0.3, endTime: 0.8 },
      { word: "build", startTime: 0.8, endTime: 1.1 },
      { word: "up", startTime: 1.1, endTime: 1.3 }
    ];
    expect(captionPageFor(words, 0.9, 2)).toEqual({ activeIdx: 2, pageStart: 2 });
    expect(captionPageFor(words, 5, 3)).toEqual({ activeIdx: 3, pageStart: 3 });
    expect(typewriterCharsAt(words, 0)).toBe(0);
    expect(typewriterCharsAt(words, 0.3)).toBe("Why".length + 1);
    expect(typewriterCharsAt(words, 2)).toBe("Why cities build up".length);
  });
});

describe("karaoke caption spacing", () => {
  it("reserves half the pop growth on each side and none when idle", async () => {
    const { popGrowthPx } = await import("../editorial/src/components/captions/caption-logic");
    expect(popGrowthPx("Moon", 52, 0)).toBe(0);
    const g = popGrowthPx("Moon", 52, 0.12);
    // scaled word grows by 4 * 52 * 0.62 * 0.12 ≈ 15.5 px → ~7.7 px per side
    expect(g).toBeCloseTo((4 * 52 * 0.62 * 0.12) / 2, 6);
    expect(popGrowthPx("crystal,", 52, 0.12)).toBeGreaterThan(g);
  });
});

describe("signatureTransitionShots", () => {
  const at = (startSec: number, chapterTitle?: string) => ({ startSec, ...(chapterTitle ? { chapterTitle } : {}) });
  it("wipes only at chapter starts, spaced out", () => {
    expect(signatureTransitionShots([at(0, "A"), at(5, "B"), at(10), at(15, "C"), at(20, "D"), at(24, "E")]).map((s) => s.startSec)).toEqual([15, 24]);
  });
  it("without chapters, wipes at most once every 8 s", () => {
    expect(signatureTransitionShots([0, 2.5, 5, 7.5, 10, 12.5, 15, 17.5, 20].map((t) => at(t))).map((s) => s.startSec)).toEqual([10, 20]);
  });
});
