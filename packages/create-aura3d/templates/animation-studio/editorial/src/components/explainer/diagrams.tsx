import React from "react";
import { spring } from "remotion";
import { layoutFlowGraph } from "./layout";
import {
  OverlayShell,
  SERIES_COLORS,
  cardBox,
  cardTiming,
  headerHeight,
  typeScale,
  type ExplainerOverlayProps,
} from "./shared";

// ---------------------------------------------------------------------------
// FlowOverlay — longest-path layered DAG with packet dots travelling edges.
// ---------------------------------------------------------------------------
export const FlowOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const data = card.data?.type === "graph" ? card.data : null;
  if (!data || data.nodes.length === 0) return <OverlayShell card={card} ctx={ctx} box={box} timing={timing} />;

  const vertical = ctx.height > ctx.width;
  const w = box.w - ts.pad * 2;
  const h = Math.max(80, box.h - ts.pad * 2 - headerHeight(card, ts));
  const nodes = layoutFlowGraph(data.nodes, data.edges, vertical, 12);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const layers = Math.max(1, ...nodes.map((n) => n.layer + 1));
  const maxPerLayer = Math.max(1, ...Array.from({ length: layers }, (_, l) => nodes.filter((n) => n.layer === l).length));
  // Two or three steps get large boxes; bigger graphs stay compact.
  const few = nodes.length <= 3;
  const nodeW = vertical ? Math.min(w / maxPerLayer - 16, w * 0.6) : Math.min(w / layers - 28, few ? 420 : 300);
  const nodeH = Math.max(ts.label * 2.2, Math.min(vertical ? h / layers - 30 : h / maxPerLayer - 18, few ? 150 : 84));
  const center = (id: string) => {
    const n = byId.get(id)!;
    return { x: n.x * w, y: n.y * h };
  };
  const nodeIn = (layer: number) => timing.p(0.2 + layer * 0.28, 0.6 + layer * 0.28);
  const edges = data.edges.filter((e) => byId.has(e.from) && byId.has(e.to) && e.from !== e.to);

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing}>
      <div style={{ position: "relative", width: w, height: h }}>
        <svg width={w} height={h} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          <defs>
            <marker id={`arrow-${card.id}`.replace(/[^a-zA-Z0-9_-]/g, "_")} viewBox="0 0 10 10" refX="9" refY="5"
              markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0 0 L10 5 L0 10 Z" fill={ctx.palette.muted} />
            </marker>
          </defs>
          {edges.map((e, i) => {
            const a = center(e.from);
            const b = center(e.to);
            const fromLayer = byId.get(e.from)!.layer;
            const draw = timing.p(0.45 + fromLayer * 0.28, 0.9 + fromLayer * 0.28);
            // Trim to node borders along the main axis.
            const sx = vertical ? a.x : a.x + nodeW / 2;
            const sy = vertical ? a.y + nodeH / 2 : a.y;
            const ex = vertical ? b.x : b.x - nodeW / 2 - 6;
            const ey = vertical ? b.y - nodeH / 2 - 6 : b.y;
            const mx = (sx + ex) / 2;
            const my = (sy + ey) / 2;
            const d = vertical
              ? `M${sx} ${sy} C ${sx} ${my}, ${ex} ${my}, ${ex} ${ey}`
              : `M${sx} ${sy} C ${mx} ${sy}, ${mx} ${ey}, ${ex} ${ey}`;
            const approxLen = Math.hypot(ex - sx, ey - sy) * 1.15 + 1;
            // Packets: two dots per edge at a deterministic phase from the edge index.
            const packets = draw >= 1
              ? [0, 0.5].map((off) => (((timing.localSec * 0.7 + off + i * 0.137) % 1) + 1) % 1)
              : [];
            const bez = (u: number) => {
              const c1 = vertical ? { x: sx, y: my } : { x: mx, y: sy };
              const c2 = vertical ? { x: ex, y: my } : { x: mx, y: ey };
              const inv = 1 - u;
              return {
                x: inv ** 3 * sx + 3 * inv * inv * u * c1.x + 3 * inv * u * u * c2.x + u ** 3 * ex,
                y: inv ** 3 * sy + 3 * inv * inv * u * c1.y + 3 * inv * u * u * c2.y + u ** 3 * ey,
              };
            };
            const labelPt = bez(0.5);
            return (
              <g key={`${e.from}-${e.to}-${i}`}>
                <path d={d} fill="none" stroke={ctx.palette.muted} strokeWidth={2.5} strokeOpacity={0.8}
                  strokeDasharray={`${approxLen} ${approxLen}`} strokeDashoffset={approxLen * (1 - draw)}
                  markerEnd={draw > 0.95 ? `url(#arrow-${card.id.replace(/[^a-zA-Z0-9_-]/g, "_")})` : undefined} />
                {packets.map((u, k) => {
                  const pt = bez(u);
                  return <circle key={k} cx={pt.x} cy={pt.y} r={6} fill={ctx.accentColor} />;
                })}
                {e.label && draw > 0.6 ? (
                  <text data-rc="label" x={labelPt.x} y={labelPt.y - 10} fontSize={ts.label} fill={ctx.palette.muted}
                    textAnchor="middle" fontFamily={ctx.fonts.label}>
                    {e.label}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
        {nodes.map((n) => {
          const p = nodeIn(n.layer);
          const c = center(n.id);
          return (
            <div
              key={n.id}
              style={{
                position: "absolute",
                left: c.x - nodeW / 2,
                top: c.y - nodeH / 2,
                width: nodeW,
                height: nodeH,
                boxSizing: "border-box",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "0 12px",
                borderRadius: 14,
                backgroundColor: ctx.palette.panel,
                border: `2px solid ${n.layer === 0 ? ctx.accentColor : ctx.palette.borderStrong}`,
                opacity: p,
                transform: `scale(${(0.86 + 0.14 * p).toFixed(3)})`,
              }}
            >
              <span
                data-rc="label"
                style={{
                  fontSize: few ? Math.round(ts.subtext * 1.15) : ts.label,
                  fontWeight: 760,
                  lineHeight: 1.2,
                  textAlign: "center",
                }}
              >
                {n.label}
              </span>
            </div>
          );
        })}
      </div>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// IsoStackOverlay — isometric prisms stacked bottom-up with staggered drops.
// ---------------------------------------------------------------------------
function shade(hex: string, amount: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = Number.parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) =>
    Math.max(0, Math.min(255, Math.round(amount >= 0 ? v + (255 - v) * amount : v * (1 + amount))))
  );
  return `rgb(${ch[0]}, ${ch[1]}, ${ch[2]})`;
}

export const IsoStackOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const layers = card.data?.type === "layers" ? card.data.layers.slice(0, 8) : [];
  if (layers.length === 0) return <OverlayShell card={card} ctx={ctx} box={box} timing={timing} />;

  const colors = SERIES_COLORS(ctx);
  const w = box.w - ts.pad * 2;
  const h = Math.max(80, box.h - ts.pad * 2 - headerHeight(card, ts));
  const labelW = Math.min(w * 0.42, ts.label * 9);
  const prismW = Math.max(60, w - labelW - 24);
  const rx = prismW / 2;
  const ry = rx * 0.5;
  const gap = 10;
  const slab = Math.max(18, (h - ry * 2 - gap * (layers.length - 1)) / layers.length);
  const cx = rx;

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing}>
      <div style={{ position: "relative", width: w, height: h }}>
        <svg width={w} height={h} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          {layers.map((layer, i) => {
            const p = timing.p(0.2 + i * 0.22, 0.75 + i * 0.22);
            const color = layer.color ?? colors[i % colors.length];
            const baseY = h - ry - i * (slab + gap);
            const dropY = (1 - p) * -60;
            const topY = baseY - slab + dropY;
            const botY = baseY + dropY;
            const top = `M${cx} ${topY - ry} L${cx + rx} ${topY} L${cx} ${topY + ry} L${cx - rx} ${topY} Z`;
            const left = `M${cx - rx} ${topY} L${cx} ${topY + ry} L${cx} ${botY + ry} L${cx - rx} ${botY} Z`;
            const right = `M${cx + rx} ${topY} L${cx} ${topY + ry} L${cx} ${botY + ry} L${cx + rx} ${botY} Z`;
            return (
              <g key={`${layer.label}-${i}`} opacity={p}>
                <path d={left} fill={shade(color, -0.28)} />
                <path d={right} fill={shade(color, -0.45)} />
                <path d={top} fill={shade(color, 0.08)} stroke="rgba(255,255,255,0.35)" strokeWidth={1.2} />
                <line x1={cx + rx + 6} y1={(topY + botY) / 2 + ry / 2} x2={cx + rx + 22} y2={(topY + botY) / 2 + ry / 2}
                  stroke={ctx.palette.muted} strokeWidth={2} />
              </g>
            );
          })}
        </svg>
        {layers.map((layer, i) => {
          const p = timing.p(0.35 + i * 0.22, 0.85 + i * 0.22);
          const baseY = h - ry - i * (slab + gap);
          const midY = baseY - slab / 2 + ry / 2;
          return (
            <div
              key={`lbl-${layer.label}-${i}`}
              data-rc="label"
              style={{
                position: "absolute",
                left: prismW + 28,
                top: midY - ts.label * 0.65,
                width: labelW,
                fontSize: Math.round(ts.label * 1.15),
                fontWeight: 720,
                lineHeight: 1.3,
                opacity: p,
                whiteSpace: "nowrap",
                overflow: "hidden",
                textOverflow: "ellipsis",
              }}
            >
              {layer.label}
            </div>
          );
        })}
      </div>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// TimelineOverlay — rule draws across, ticks + labels reveal in sequence.
// ---------------------------------------------------------------------------
export const TimelineOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const events = card.data?.type === "events" ? card.data.events.slice(0, 8) : [];
  if (events.length === 0) return <OverlayShell card={card} ctx={ctx} box={box} timing={timing} />;

  const vertical = ctx.height > ctx.width;
  const w = box.w - ts.pad * 2;
  const h = Math.max(80, box.h - ts.pad * 2 - headerHeight(card, ts));
  const drawEnd = Math.max(0.8, Math.min(2.6, timing.durationSec * 0.6));
  const rule = timing.p(0.15, drawEnd);
  const n = events.length;
  const tickAt = (i: number) => (n === 1 ? 0.5 : 0.04 + (i / (n - 1)) * 0.92);

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing}>
      <div style={{ position: "relative", width: w, height: h }}>
        <svg width={w} height={h} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          {vertical ? (
            <line x1={24} y1={0} x2={24} y2={h * rule} stroke={ctx.accentColor} strokeWidth={4} strokeLinecap="round" />
          ) : (
            <line x1={0} y1={h * 0.5} x2={w * rule} y2={h * 0.5} stroke={ctx.accentColor} strokeWidth={4} strokeLinecap="round" />
          )}
          {events.map((_, i) => {
            const shown = rule >= tickAt(i);
            const x = vertical ? 24 : tickAt(i) * w;
            const y = vertical ? tickAt(i) * h : h * 0.5;
            return shown ? (
              <g key={i}>
                <circle cx={x} cy={y} r={11} fill={ctx.palette.bg} stroke={ctx.accentColor} strokeWidth={4} />
                <circle cx={x} cy={y} r={4} fill={ctx.accentColor} />
              </g>
            ) : null;
          })}
        </svg>
        {events.map((ev, i) => {
          const reach = tickAt(i);
          // The last tick sits near the end of the rule, so its fade must finish within what is left.
          const appear = Math.max(0, Math.min(1, (rule - reach) / Math.min(0.12, 1 - reach)));
          const x = vertical ? 52 : reach * w;
          const y = vertical ? reach * h : h * 0.5;
          const above = !vertical && i % 2 === 0;
          const slotW = vertical ? w - 60 : Math.min((w * 0.96) / Math.max(1, Math.ceil(n / 2)), n <= 3 ? 640 : 360);
          // End labels stay inside the card: aligned to its edge instead of centred on the tick.
          const slotX = Math.max(0, Math.min(w - slotW, x - slotW / 2));
          const align = vertical || slotX > x - slotW / 2 + 1 ? "left" : slotX < x - slotW / 2 - 1 ? "right" : "center";
          return (
            <div
              key={`${ev.at}-${i}`}
              style={{
                position: "absolute",
                left: vertical ? x : slotX,
                top: vertical ? y - ts.label * 1.3 : above ? y - 22 - ts.label * 3 : y + 22,
                width: slotW,
                textAlign: align,
                opacity: appear,
                transform: `translate3d(0, ${((1 - appear) * (above ? 10 : -10)).toFixed(2)}px, 0)`,
              }}
            >
              <div
                data-rc="value"
                style={{
                  fontFamily: ctx.fonts.label,
                  fontSize: ts.label,
                  fontWeight: 800,
                  lineHeight: 1.25,
                  color: ctx.accentColor,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {ev.at}
              </div>
              <div
                data-rc="label"
                style={{
                  fontSize: Math.round(ts.label * 1.15),
                  lineHeight: 1.25,
                  fontWeight: 620,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {ev.label}
              </div>
            </div>
          );
        })}
      </div>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// CompareSplitOverlay — two panels slide in from opposite sides with a VS badge.
// ---------------------------------------------------------------------------
export const CompareSplitOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const data = card.data?.type === "compare" ? card.data : null;
  if (!data) return <OverlayShell card={card} ctx={ctx} box={box} timing={timing} />;

  const vertical = ctx.height > ctx.width;
  const w = box.w - ts.pad * 2;
  const h = Math.max(80, box.h - ts.pad * 2 - headerHeight(card, ts));
  const pl = timing.p(0.1, 0.6);
  const pr = timing.p(0.25, 0.75);
  const badgeF = timing.startFrame + Math.round(0.6 * ctx.fps);
  const badge = ctx.frame < badgeF ? 0 : spring({ frame: ctx.frame - badgeF, fps: ctx.fps, config: { damping: 11, stiffness: 240 } });
  const sides = [
    { side: data.left, p: pl, color: ctx.palette.muted, dir: -1 },
    { side: data.right, p: pr, color: ctx.accentColor, dir: 1 },
  ];
  const panelW = vertical ? w : (w - 24) / 2;
  const panelH = vertical ? (h - 24) / 2 : h;

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing}>
      <div style={{ position: "relative", width: w, height: h }}>
        {sides.map(({ side, p, color, dir }, i) => (
          <div
            key={i}
            style={{
              position: "absolute",
              left: vertical ? 0 : i * (panelW + 24),
              top: vertical ? i * (panelH + 24) : 0,
              width: panelW,
              height: panelH,
              boxSizing: "border-box",
              padding: ts.pad,
              borderRadius: 16,
              backgroundColor: ctx.palette.panel,
              borderTop: `6px solid ${color}`,
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
              gap: 8,
              opacity: p,
              transform: vertical
                ? `translate3d(0, ${((1 - p) * 40 * dir).toFixed(2)}px, 0)`
                : `translate3d(${((1 - p) * 60 * dir).toFixed(2)}px, 0, 0)`,
            }}
          >
            {side.value ? (
              <div
                data-rc="value"
                style={{
                  fontFamily: ctx.fonts.display,
                  fontSize: Math.round(ts.headline * 1.5),
                  fontWeight: 900,
                  lineHeight: 1.05,
                  color,
                  fontVariantNumeric: "tabular-nums",
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {side.value}
              </div>
            ) : null}
            <div
              data-rc="label"
              style={{
                fontFamily: ctx.fonts.display,
                fontSize: side.value ? ts.subtext + 2 : Math.round(ts.headline * 1.15),
                fontWeight: 760,
                lineHeight: 1.15,
                // Clear the VS badge that sits on the seam between the panels.
                ...(vertical ? {} : i === 0 ? { paddingRight: ts.label * 1.6 } : { paddingLeft: ts.label * 1.6 }),
              }}
            >
              {side.label}
            </div>
          </div>
        ))}
        <div
          style={{
            position: "absolute",
            left: "50%",
            top: "50%",
            width: ts.label * 3,
            height: ts.label * 3,
            marginLeft: -ts.label * 1.5,
            marginTop: -ts.label * 1.5,
            borderRadius: "50%",
            backgroundColor: ctx.accentColor,
            color: "#050A12",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            transform: `scale(${Math.max(0, badge).toFixed(3)})`,
            boxShadow: "0 10px 30px rgba(0,0,0,0.45)",
          }}
        >
          <span data-rc="stamp" style={{ fontFamily: ctx.fonts.display, fontWeight: 900, fontSize: Math.round(ts.label * 1.2), lineHeight: 1.2 }}>
            VS
          </span>
        </div>
      </div>
    </OverlayShell>
  );
};
