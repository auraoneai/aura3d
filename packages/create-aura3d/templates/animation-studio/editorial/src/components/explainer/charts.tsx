import React from "react";
import { spring } from "remotion";
import type { OverlayDataPayload } from "../../types";
import {
  barRaceFrame,
  capSeries,
  counterValueAt,
  donutArcPath,
  donutSegments,
  formatCounterValue,
  formatNumber,
  formatTick,
  niceTicks,
  pointAlong,
  pointsToPath,
  polylineLength,
  type Pt,
} from "./layout";
import {
  OverlayShell,
  SERIES_COLORS,
  cardBox,
  cardTiming,
  headerHeight,
  typeScale,
  type ExplainerOverlayProps,
} from "./shared";

type SeriesData = Extract<OverlayDataPayload, { type: "series" }>;
type MultiSeriesData = Extract<OverlayDataPayload, { type: "multi-series" }>;

interface NamedSeries {
  readonly name: string;
  readonly values: readonly number[];
  readonly color?: string;
}

function toSeriesList(data: OverlayDataPayload | undefined): {
  readonly labels: readonly string[];
  readonly series: readonly NamedSeries[];
  readonly unit?: string;
  readonly highlightIndex?: number;
} | null {
  if (data?.type === "series") {
    const d = data as SeriesData;
    if (d.values.length === 0) return null;
    return { labels: d.labels, series: [{ name: "", values: d.values }], unit: d.unit, highlightIndex: d.highlightIndex };
  }
  if (data?.type === "multi-series") {
    const d = data as MultiSeriesData;
    const series = d.series.filter((s) => s.values.length > 0);
    if (series.length === 0) return null;
    return { labels: d.labels, series };
  }
  return null;
}

function finite(v: number | undefined): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

// ---------------------------------------------------------------------------
// LineChartOverlay — strokeDasharray draw-on with a live value tip chip.
// ---------------------------------------------------------------------------
export const LineChartOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const parsed = toSeriesList(card.data);
  if (!parsed) return <OverlayShell card={card} ctx={ctx} box={box} timing={timing} />;

  const colors = SERIES_COLORS(ctx);
  const plotW = box.w - ts.pad * 2;
  const plotH = Math.max(80, box.h - ts.pad * 2 - headerHeight(card, ts));
  const axisW = ts.label * 3.2;
  const axisH = ts.label * 1.7;
  const legendH = parsed.series.length > 1 ? ts.label * 1.6 : 0;
  const innerW = Math.max(40, plotW - axisW - ts.label * 2.6);
  const innerH = Math.max(40, plotH - axisH - legendH);
  const all = parsed.series.flatMap((s) => s.values.map(finite));
  const ticks = niceTicks(Math.min(0, ...all), Math.max(...all), innerH > 260 ? 5 : 4);
  const n = Math.max(...parsed.series.map((s) => s.values.length));
  const xAt = (i: number) => axisW + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const yAt = (v: number) => legendH + innerH - ((v - ticks.min) / (ticks.max - ticks.min || 1)) * innerH;
  const draw = timing.p(0.25, Math.max(0.6, Math.min(2.4, timing.durationSec * 0.6)));
  const labelStride = Math.max(1, Math.ceil(n / (ctx.height > ctx.width ? 4 : 7)));

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing}>
      <svg width={plotW} height={plotH} style={{ overflow: "visible", fontFamily: ctx.fonts.label }}>
        {ticks.ticks.map((t) => (
          <g key={`t-${t}`}>
            <line x1={axisW} x2={axisW + innerW} y1={yAt(t)} y2={yAt(t)} stroke={ctx.palette.border} strokeWidth={1.5} />
            <text
              data-rc="axis"
              x={axisW - 12}
              y={yAt(t) + ts.label * 0.36}
              fontSize={ts.label}
              fill={ctx.palette.muted}
              textAnchor="end"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {formatTick(t)}
            </text>
          </g>
        ))}
        {parsed.labels.slice(0, n).map((label, i) =>
          i % labelStride === 0 || i === n - 1 ? (
            <text
              key={`x-${i}`}
              data-rc="axis"
              x={xAt(i)}
              y={legendH + innerH + axisH - 6}
              fontSize={ts.label}
              fill={ctx.palette.muted}
              textAnchor="middle"
            >
              {label}
            </text>
          ) : null
        )}
        {parsed.series.map((s, si) => {
          const pts: Pt[] = s.values.map((v, i) => ({ x: xAt(i), y: yAt(finite(v)) }));
          const color = s.color ?? colors[si % colors.length];
          const len = polylineLength(pts);
          const tip = pointAlong(pts, draw);
          const fi = draw * (pts.length - 1);
          const i0 = Math.floor(fi);
          const i1 = Math.min(pts.length - 1, i0 + 1);
          const tipValue = finite(s.values[i0]) + (finite(s.values[i1]) - finite(s.values[i0])) * (fi - i0);
          const clipId = `lc-${card.id}-${si}`.replace(/[^a-zA-Z0-9_-]/g, "_");
          const areaPath = `${pointsToPath(pts)}L${pts[pts.length - 1].x.toFixed(1)} ${yAt(ticks.min)}L${pts[0].x.toFixed(1)} ${yAt(ticks.min)}Z`;
          const chipText = `${formatNumber(tipValue, Math.abs(tipValue) < 10 && !Number.isInteger(tipValue) ? 1 : 0)}${parsed.unit ?? ""}`;
          const chipW = chipText.length * ts.label * 0.62 + 24;
          return (
            <g key={`s-${si}`}>
              <defs>
                <clipPath id={clipId}>
                  <rect x={0} y={0} width={Math.max(0, tip.x)} height={plotH} />
                </clipPath>
              </defs>
              {si === 0 ? <path d={areaPath} fill={color} opacity={0.14} clipPath={`url(#${clipId})`} /> : null}
              <path
                d={pointsToPath(pts)}
                fill="none"
                stroke={color}
                strokeWidth={5}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={`${len} ${len}`}
                strokeDashoffset={len * (1 - draw)}
              />
              {draw > 0.01 ? (
                <g>
                  <circle cx={tip.x} cy={tip.y} r={12} fill={color} opacity={0.3} />
                  <circle cx={tip.x} cy={tip.y} r={6} fill="#FFFFFF" />
                  <rect x={tip.x + 14} y={tip.y - ts.label * 1.45} width={chipW} height={ts.label * 1.4} rx={8} fill={color} />
                  <text
                    data-rc="value"
                    x={tip.x + 26}
                    y={tip.y - ts.label * 0.45}
                    fontSize={ts.label}
                    fontWeight={800}
                    fill="#050A12"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {chipText}
                  </text>
                </g>
              ) : null}
            </g>
          );
        })}
        {parsed.series.length > 1
          ? parsed.series.map((s, si) => (
              <g key={`lg-${si}`} transform={`translate(${axisW + si * Math.min(260, innerW / parsed.series.length)}, 0)`}>
                <rect x={0} y={4} width={18} height={18} rx={4} fill={s.color ?? colors[si % colors.length]} />
                <text data-rc="label" x={28} y={ts.label * 0.85} fontSize={ts.label} fill={ctx.palette.fg}>
                  {s.name}
                </text>
              </g>
            ))
          : null}
      </svg>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// BarChartOverlay — staggered grow; vertical in 16:9, horizontal in 9:16.
// ---------------------------------------------------------------------------
export const BarChartOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const parsed = toSeriesList(card.data);
  if (!parsed) return <OverlayShell card={card} ctx={ctx} box={box} timing={timing} />;

  const colors = SERIES_COLORS(ctx);
  const horizontal = ctx.height > ctx.width;
  const plotW = box.w - ts.pad * 2;
  const plotH = Math.max(80, box.h - ts.pad * 2 - headerHeight(card, ts));
  const single = parsed.series.length === 1;
  const items = single
    ? capSeries(parsed.labels, parsed.series[0].values, 12, parsed.highlightIndex)
    : parsed.labels.slice(0, 12).map((label) => ({ label, value: 0, highlight: false }));
  const groups = items.length;
  const perGroup = single ? 1 : parsed.series.length;
  const valueOf = (g: number, s: number) => (single ? items[g].value : finite(parsed.series[s].values[g]));
  const all: number[] = [];
  for (let g = 0; g < groups; g += 1) for (let s = 0; s < perGroup; s += 1) all.push(valueOf(g, s));
  const ticks = niceTicks(Math.min(0, ...all), Math.max(...all), 4);
  const span = ticks.max - ticks.min || 1;
  const hasHighlight = items.some((it) => it.highlight);
  const stagger = Math.min(0.12, 1.2 / Math.max(1, groups));
  const fmt = (v: number) => `${formatNumber(v, Number.isInteger(v) ? 0 : 1)}${parsed.unit ?? ""}`;

  if (horizontal) {
    const labelW = Math.min(plotW * 0.34, ts.label * 7);
    const valueW = ts.label * 4;
    const barArea = Math.max(40, plotW - labelW - valueW);
    const rowH = plotH / Math.max(1, groups);
    const barH = Math.max(10, (rowH * 0.62) / perGroup);
    return (
      <OverlayShell card={card} ctx={ctx} box={box} timing={timing}>
        <svg width={plotW} height={plotH} style={{ overflow: "visible", fontFamily: ctx.fonts.label }}>
          {items.map((it, g) => {
            const grow = timing.p(0.2 + g * stagger, 1.1 + g * stagger);
            const y0 = g * rowH + (rowH - barH * perGroup) / 2;
            return (
              <g key={`r-${g}`}>
                <text
                  data-rc="label"
                  x={labelW - 12}
                  y={g * rowH + rowH / 2 + ts.label * 0.36}
                  fontSize={ts.label}
                  fill={ctx.palette.fg}
                  textAnchor="end"
                >
                  {it.label}
                </text>
                {Array.from({ length: perGroup }, (_, s) => {
                  const v = valueOf(g, s);
                  const w = Math.max(0, (v / (ticks.max || 1)) * barArea * grow);
                  const fill = single
                    ? hasHighlight && !it.highlight
                      ? ctx.palette.panel
                      : ctx.accentColor
                    : (parsed.series[s].color ?? colors[s % colors.length]);
                  return <rect key={s} x={labelW} y={y0 + s * barH} width={w} height={barH - 4} rx={6} fill={fill} />;
                })}
                <text
                  data-rc="value"
                  x={labelW + Math.max(0, ...Array.from({ length: perGroup }, (_, s) => (valueOf(g, s) / (ticks.max || 1)) * barArea)) * grow + 12}
                  y={g * rowH + rowH / 2 + ts.label * 0.36}
                  fontSize={ts.label}
                  fontWeight={800}
                  fill={ctx.palette.fg}
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {fmt(valueOf(g, 0) * grow)}
                </text>
              </g>
            );
          })}
        </svg>
      </OverlayShell>
    );
  }

  const axisW = ts.label * 3.2;
  const axisH = ts.label * 1.8;
  const innerW = Math.max(40, plotW - axisW);
  const innerH = Math.max(40, plotH - axisH - ts.label * 1.6);
  const top = ts.label * 1.6;
  const slot = innerW / Math.max(1, groups);
  const barW = Math.max(8, Math.min(120, (slot * 0.68) / perGroup));
  const yAt = (v: number) => top + innerH - ((v - ticks.min) / span) * innerH;
  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing}>
      <svg width={plotW} height={plotH} style={{ overflow: "visible", fontFamily: ctx.fonts.label }}>
        {ticks.ticks.map((t) => (
          <g key={`t-${t}`}>
            <line x1={axisW} x2={axisW + innerW} y1={yAt(t)} y2={yAt(t)} stroke={ctx.palette.border} strokeWidth={1.5} />
            <text
              data-rc="axis"
              x={axisW - 12}
              y={yAt(t) + ts.label * 0.36}
              fontSize={ts.label}
              fill={ctx.palette.muted}
              textAnchor="end"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {formatTick(t)}
            </text>
          </g>
        ))}
        {items.map((it, g) => {
          const grow = timing.p(0.2 + g * stagger, 1.1 + g * stagger);
          const cx = axisW + slot * g + slot / 2;
          const x0 = cx - (barW * perGroup) / 2;
          const peak = Math.max(...Array.from({ length: perGroup }, (_, s) => valueOf(g, s)));
          return (
            <g key={`b-${g}`}>
              {Array.from({ length: perGroup }, (_, s) => {
                const v = valueOf(g, s) * grow;
                const base = yAt(0);
                const tipY = yAt(v);
                const y = Math.min(base, tipY);
                const h = Math.abs(base - tipY);
                const fill = single
                  ? hasHighlight && !it.highlight
                    ? ctx.palette.panel
                    : ctx.accentColor
                  : (parsed.series[s].color ?? colors[s % colors.length]);
                return <rect key={s} x={x0 + s * barW} y={y} width={barW - 4} height={Math.max(0, h)} rx={8} fill={fill} />;
              })}
              <text
                data-rc="value"
                x={cx}
                y={yAt(peak * grow) - 12}
                fontSize={ts.label}
                fontWeight={800}
                fill={ctx.palette.fg}
                textAnchor="middle"
                opacity={grow > 0.05 ? 1 : 0}
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {fmt(peak * grow)}
              </text>
              <text
                data-rc="axis"
                x={cx}
                y={top + innerH + axisH - 4}
                fontSize={ts.label}
                fill={ctx.palette.muted}
                textAnchor="middle"
              >
                {it.label}
              </text>
            </g>
          );
        })}
      </svg>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// BarRaceOverlay — value lerp + smoothstep rank interpolation (no jumps).
// ---------------------------------------------------------------------------
export const BarRaceOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const parsed = card.data?.type === "multi-series" ? toSeriesList(card.data) : null;
  if (!parsed) return <OverlayShell card={card} ctx={ctx} box={box} timing={timing} />;

  const colors = SERIES_COLORS(ctx);
  const steps = Math.max(1, parsed.labels.length, ...parsed.series.map((s) => s.values.length));
  const runEnd = Math.max(0.8, timing.durationSec - 0.6);
  const runP = Math.max(0, Math.min(1, (timing.localSec - 0.3) / Math.max(0.1, runEnd - 0.3)));
  const u = runP * (steps - 1);
  const frameEntries = barRaceFrame(parsed.series, steps, u);
  const visibleCount = Math.min(12, ctx.height > ctx.width ? 8 : 10, frameEntries.length);
  const plotW = box.w - ts.pad * 2;
  const plotH = Math.max(80, box.h - ts.pad * 2 - headerHeight(card, ts));
  const rowH = plotH / Math.max(1, visibleCount);
  const barH = Math.max(14, rowH * 0.7);
  const labelW = Math.min(plotW * 0.3, ts.label * 7.5);
  const valueW = ts.label * 4.2;
  const barArea = Math.max(40, plotW - labelW - valueW);
  const leaderValue = Math.max(1e-9, ...frameEntries.map((e) => e.value));
  const stepLabel = parsed.labels[Math.min(parsed.labels.length - 1, Math.round(u))] ?? "";

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing}>
      <div style={{ position: "relative", width: plotW, height: plotH }}>
        <svg width={plotW} height={plotH} style={{ overflow: "visible", fontFamily: ctx.fonts.label }}>
          {frameEntries.map((e) => {
            const y = e.rank * rowH + (rowH - barH) / 2;
            const fade = Math.max(0, Math.min(1, visibleCount - e.rank));
            if (fade <= 0) return null;
            const w = Math.max(0, (e.value / leaderValue) * barArea);
            const color = e.color ?? colors[e.seriesIndex % colors.length];
            return (
              <g key={e.name} opacity={fade}>
                <text
                  data-rc="label"
                  x={labelW - 12}
                  y={y + barH / 2 + ts.label * 0.36}
                  fontSize={ts.label}
                  fill={ctx.palette.fg}
                  textAnchor="end"
                >
                  {e.name}
                </text>
                <rect x={labelW} y={y} width={w} height={barH} rx={8} fill={color} />
                <text
                  data-rc="value"
                  x={labelW + w + 12}
                  y={y + barH / 2 + ts.label * 0.36}
                  fontSize={ts.label}
                  fontWeight={800}
                  fill={ctx.palette.fg}
                  style={{ fontVariantNumeric: "tabular-nums" }}
                >
                  {formatNumber(e.value, e.value < 10 && !Number.isInteger(e.value) ? 1 : 0)}
                </text>
              </g>
            );
          })}
        </svg>
        <div
          data-rc="value"
          style={{
            position: "absolute",
            right: 0,
            bottom: 0,
            fontFamily: ctx.fonts.display,
            fontSize: Math.round(ts.headline * 1.6),
            fontWeight: 900,
            color: ctx.palette.muted,
            opacity: 0.85,
            lineHeight: 1.1,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {stepLabel}
        </div>
      </div>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// DonutOverlay — sweep reveal with legend and lead-segment percentage.
// ---------------------------------------------------------------------------
export const DonutOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const segs = card.data?.type === "segments" ? card.data.segments.slice(0, 8) : [];
  if (segs.length === 0) return <OverlayShell card={card} ctx={ctx} box={box} timing={timing} />;

  const colors = SERIES_COLORS(ctx);
  const portrait = ctx.height > ctx.width;
  const plotW = box.w - ts.pad * 2;
  const plotH = Math.max(80, box.h - ts.pad * 2 - headerHeight(card, ts));
  const legendRowH = ts.label * 1.5;
  const diameter = portrait
    ? Math.max(60, Math.min(plotW * 0.7, plotH - legendRowH * Math.ceil(segs.length / 2) - 16))
    : Math.max(60, Math.min(plotH, plotW * 0.52));
  const thickness = diameter * 0.18;
  const r = diameter / 2 - thickness / 2;
  const cx = portrait ? plotW / 2 : diameter / 2;
  const cy = diameter / 2;
  const sweep = timing.p(0.2, Math.min(1.8, Math.max(0.6, timing.durationSec * 0.5)));
  const arcs = donutSegments(segs, sweep);
  const lead = arcs.reduce((best, a, i) => (a.share > arcs[best].share ? i : best), 0);

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing}>
      <div style={{ position: "relative", width: plotW, height: plotH }}>
        <svg width={plotW} height={diameter} style={{ overflow: "visible" }}>
          <circle cx={cx} cy={cy} r={r} fill="none" stroke={ctx.palette.border} strokeWidth={thickness} />
          {arcs.map((a, i) =>
            a.a1 - a.a0 > 1e-3 ? (
              <path
                key={i}
                d={donutArcPath(cx, cy, r, a.a0, a.a1)}
                fill="none"
                stroke={segs[i].color ?? colors[i % colors.length]}
                strokeWidth={thickness}
                strokeLinecap="butt"
              />
            ) : null
          )}
          <text
            data-rc="value"
            x={cx}
            y={cy + ts.value * 0.36}
            fontSize={Math.round(ts.value * 1.3)}
            fontWeight={900}
            fill={ctx.palette.fg}
            textAnchor="middle"
            fontFamily={ctx.fonts.display}
            style={{ fontVariantNumeric: "tabular-nums" }}
          >
            {`${Math.round(arcs[lead].share * 100 * Math.min(1, sweep * 1.4))}%`}
          </text>
        </svg>
        <div
          style={{
            position: "absolute",
            left: portrait ? 0 : diameter + 28,
            top: portrait ? diameter + 16 : Math.max(0, (diameter - segs.length * legendRowH) / 2),
            right: 0,
            display: "grid",
            gridTemplateColumns: portrait ? "1fr 1fr" : "1fr",
            rowGap: 6,
            columnGap: 16,
          }}
        >
          {segs.map((s, i) => (
            <div
              key={`${s.label}-${i}`}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                opacity: Math.max(0, Math.min(1, (sweep - i / segs.length) * segs.length)),
              }}
            >
              <span
                style={{ width: 16, height: 16, borderRadius: 4, flexShrink: 0, backgroundColor: s.color ?? colors[i % colors.length] }}
              />
              <span
                data-rc="label"
                style={{ fontSize: ts.label, lineHeight: 1.3, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}
              >
                {s.label}
              </span>
              <span
                data-rc="value"
                style={{
                  marginLeft: "auto",
                  fontSize: ts.label,
                  lineHeight: 1.3,
                  fontWeight: 800,
                  fontVariantNumeric: "tabular-nums",
                  color: ctx.palette.muted,
                }}
              >
                {`${Math.round(arcs[i].share * 100)}%`}
              </span>
            </div>
          ))}
        </div>
      </div>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// CounterOverlay — eased count-up, tabular-nums, settle pop at landing.
// ---------------------------------------------------------------------------
export const CounterOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const data = card.data?.type === "counter" ? card.data : null;
  const land = data?.landSec !== undefined ? data.landSec - card.startSec - 0.1 : undefined;
  const runSec = land !== undefined ? Math.max(0.5, Math.min(land, timing.durationSec - 0.4)) : Math.max(0.5, Math.min(1.8, timing.durationSec * 0.55));
  const p = timing.p(0.1, 0.1 + runSec);
  const landFrame = timing.startFrame + Math.round((0.1 + runSec) * ctx.fps);
  const pop = ctx.frame >= landFrame
    ? spring({ frame: ctx.frame - landFrame, fps: ctx.fps, config: { damping: 12, stiffness: 260 } })
    : 0;
  const settle = 1 + 0.06 * Math.sin(Math.min(1, pop) * Math.PI);
  const text = data
    ? formatCounterValue(counterValueAt(data.from, data.to, p), { prefix: data.prefix, suffix: data.suffix, decimals: data.decimals })
    : (card.metricValue ?? "");
  const landed = data ? formatCounterValue(data.to, { prefix: data.prefix, suffix: data.suffix, decimals: data.decimals }) : card.metricValue;
  const valueSize = Math.round(Math.min(box.h * 0.5, (box.w - ts.pad * 2) / Math.max(4, text.length * 0.62), ts.headline * 3));

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing} showHeader={false}>
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", height: "100%", gap: 6 }}>
        <div
          data-rc="value"
          style={{
            fontFamily: ctx.fonts.display,
            fontSize: Math.max(ts.value, valueSize),
            fontWeight: 900,
            letterSpacing: -1.5,
            lineHeight: 1.05,
            color: ctx.accentColor,
            fontVariantNumeric: "tabular-nums",
            transform: `scale(${settle.toFixed(4)})`,
            transformOrigin: "left center",
            whiteSpace: "nowrap",
          }}
        >
          {text}
        </div>
        {card.headline && card.headline !== landed ? (
          <div
            data-rc="headline"
            style={{
              fontFamily: ctx.fonts.display,
              fontSize: ts.subtext + 4,
              fontWeight: 760,
              lineHeight: 1.25,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {card.headline}
          </div>
        ) : null}
        {card.subtext ? (
          <div data-rc="subtext" style={{ fontSize: ts.subtext, lineHeight: 1.3, color: ctx.palette.muted }}>
            {card.subtext}
          </div>
        ) : null}
      </div>
    </OverlayShell>
  );
};
