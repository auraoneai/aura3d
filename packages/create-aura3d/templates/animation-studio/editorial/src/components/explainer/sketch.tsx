import React from "react";
import { Img, spring } from "remotion";
import { hashString, pointsToPath, polylineLength, rngForCard, sketchEllipsePoints, yarnPath, type Pt } from "./layout";
import {
  OverlayShell,
  cardBox,
  cardTiming,
  headerHeight,
  typeScale,
  useImageReady,
  type ExplainerOverlayProps,
} from "./shared";

function safeId(prefix: string, id: string): string {
  return `${prefix}-${id}`.replace(/[^a-zA-Z0-9_-]/g, "_");
}

// ---------------------------------------------------------------------------
// SketchCircleOverlay — seeded hand-drawn ellipse (double pass) around a region.
// ---------------------------------------------------------------------------
export const SketchCircleOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const seed = hashString(card.id);
  const color = ctx.customPalette ? ctx.accentColor : "#FF5A4E";
  const labelH = card.headline ? ts.label * 2 : 0;
  const w = box.w;
  const h = Math.max(40, box.h - labelH);
  const draw = timing.p(0.1, 0.75);
  const passes = [
    sketchEllipsePoints(w / 2, h / 2, w / 2 - 10, h / 2 - 10, seed),
    sketchEllipsePoints(w / 2, h / 2, w / 2 - 14, h / 2 - 7, seed ^ 0x9e3779b9),
  ];

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing} panel={false} showHeader={false}>
      <svg width={w} height={h} style={{ overflow: "visible" }}>
        {passes.map((pts, i) => {
          const len = polylineLength(pts);
          const p = i === 0 ? draw : timing.p(0.25, 0.9);
          return (
            <path
              key={i}
              d={pointsToPath(pts)}
              fill="none"
              stroke={color}
              strokeWidth={i === 0 ? 6 : 3}
              strokeOpacity={i === 0 ? 0.95 : 0.55}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={`${len} ${len}`}
              strokeDashoffset={len * (1 - p)}
            />
          );
        })}
      </svg>
      {card.headline ? (
        <div
          data-rc="label"
          style={{
            alignSelf: "center",
            marginTop: 6,
            fontFamily: ctx.fonts.display,
            fontSize: Math.round(ts.label * 1.2),
            fontWeight: 800,
            lineHeight: 1.25,
            color,
            transform: "rotate(-3deg)",
            opacity: timing.p(0.6, 1.0),
            whiteSpace: "nowrap",
            textShadow: "0 2px 10px rgba(0,0,0,0.55)",
          }}
        >
          {card.headline}
        </div>
      ) : null}
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// RedYarnOverlay — evidence board: pinned note cards joined by sagging yarn.
// ---------------------------------------------------------------------------
export const RedYarnOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const data = card.data?.type === "graph" ? card.data : null;
  if (!data || data.nodes.length === 0) return <OverlayShell card={card} ctx={ctx} box={box} timing={timing} />;

  const nodes = data.nodes.slice(0, 8);
  const w = box.w - ts.pad * 2;
  const h = Math.max(80, box.h - ts.pad * 2 - headerHeight(card, ts));
  const rng = rngForCard(card.id, "yarn");
  const cols = ctx.height > ctx.width ? 2 : Math.min(4, Math.ceil(Math.sqrt(nodes.length * 1.8)));
  const rows = Math.ceil(nodes.length / cols);
  const cellW = w / cols;
  const cellH = h / Math.max(1, rows);
  const noteW = Math.min(cellW * 0.78, ts.label * 9);
  const noteH = Math.min(cellH * 0.62, ts.label * 3.4);
  const placed = nodes.map((n, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const jx = (rng() - 0.5) * (cellW - noteW) * 0.6;
    const jy = (rng() - 0.5) * (cellH - noteH) * 0.6;
    return {
      ...n,
      x: col * cellW + cellW / 2 + jx,
      y: row * cellH + cellH / 2 + jy,
      rot: (rng() - 0.5) * 8,
    };
  });
  const byId = new Map(placed.map((p) => [p.id, p]));
  const edges = data.edges.filter((e) => byId.has(e.from) && byId.has(e.to) && e.from !== e.to);
  const yarnColor = ctx.customPalette ? ctx.accentColor : "#E11D2E";
  const per = Math.min(0.45, Math.max(0.2, (timing.durationSec * 0.5) / Math.max(1, edges.length)));

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing}>
      <div style={{ position: "relative", width: w, height: h }}>
        {placed.map((n, i) => {
          const p = timing.p(0.1 + i * 0.08, 0.45 + i * 0.08);
          return (
            <div
              key={n.id}
              style={{
                position: "absolute",
                left: n.x - noteW / 2,
                top: n.y - noteH / 2,
                width: noteW,
                height: noteH,
                boxSizing: "border-box",
                padding: "8px 12px",
                backgroundColor: "#F4EFE2",
                color: "#1B1A17",
                boxShadow: "0 10px 24px rgba(0,0,0,0.45)",
                transform: `rotate(${n.rot.toFixed(2)}deg) scale(${(0.9 + 0.1 * p).toFixed(3)})`,
                opacity: p,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <span
                data-rc="label"
                style={{
                  fontFamily: ctx.fonts.label,
                  fontSize: ts.label,
                  fontWeight: 800,
                  lineHeight: 1.2,
                  textAlign: "center",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {n.label}
              </span>
            </div>
          );
        })}
        <svg width={w} height={h} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          {edges.map((e, i) => {
            const a = byId.get(e.from)!;
            const b = byId.get(e.to)!;
            const pa: Pt = { x: a.x, y: a.y - noteH / 2 + 10 };
            const pb: Pt = { x: b.x, y: b.y - noteH / 2 + 10 };
            const p = timing.p(0.5 + i * per, 0.5 + (i + 1) * per);
            const sag = Math.min(80, Math.hypot(pb.x - pa.x, pb.y - pa.y) * 0.18);
            const { d } = yarnPath(pa, pb, sag, p);
            return (
              <g key={`${e.from}-${e.to}-${i}`}>
                <path d={d} fill="none" stroke="rgba(0,0,0,0.4)" strokeWidth={5} strokeLinecap="round" transform="translate(0 4)" />
                <path d={d} fill="none" stroke={yarnColor} strokeWidth={4} strokeLinecap="round" />
              </g>
            );
          })}
          {placed.map((n) => (
            <g key={`pin-${n.id}`}>
              <circle cx={n.x} cy={n.y - noteH / 2 + 10} r={7} fill={yarnColor} stroke="#000" strokeOpacity={0.35} />
              <circle cx={n.x - 2} cy={n.y - noteH / 2 + 8} r={2} fill="#FFFFFF" opacity={0.7} />
            </g>
          ))}
        </svg>
      </div>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// PolaroidOverlay — tilted instant print drops in with shadow + caption.
// ---------------------------------------------------------------------------
export const PolaroidOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const image = card.data?.type === "image" ? card.data : null;
  const url = image ? ctx.resolveImage(image.imagePath) : undefined;
  const rng = rngForCard(card.id, "polaroid");
  const tilt = (rng() < 0.5 ? -1 : 1) * (3 + rng() * 4);
  const dropF = timing.startFrame;
  const drop = ctx.frame < dropF ? 0 : spring({ frame: ctx.frame - dropF, fps: ctx.fps, config: { damping: 15, stiffness: 160 } });
  const frameW = box.w;
  const border = Math.max(14, Math.round(frameW * 0.05));
  const captionH = Math.max(ts.label * 2.2, border * 3);
  const photoH = Math.max(40, box.h - border - captionH);

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing} panel={false} showHeader={false}>
      <div
        style={{
          width: frameW,
          height: box.h,
          boxSizing: "border-box",
          padding: `${border}px ${border}px 0`,
          backgroundColor: "#FBFAF6",
          boxShadow: "0 26px 60px rgba(0,0,0,0.55), 0 4px 10px rgba(0,0,0,0.3)",
          transform: `translate3d(0, ${((1 - drop) * -50).toFixed(2)}px, 0) rotate(${(tilt * (0.4 + 0.6 * drop)).toFixed(2)}deg)`,
        }}
      >
        <div style={{ width: "100%", height: photoH, overflow: "hidden", backgroundColor: "#22262E", position: "relative" }}>
          {url ? (
            <Img
              src={url}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                filter: `sepia(${(0.35 * (1 - timing.p(0.2, 1.6))).toFixed(3)}) saturate(0.92)`,
                transform: `scale(${(1.04 - 0.04 * timing.p(0, 3)).toFixed(4)})`,
              }}
            />
          ) : (
            <div
              data-rc="background"
              style={{
                position: "absolute",
                inset: 0,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#9AA3B2",
                fontFamily: ctx.fonts.mono,
                fontSize: 18,
                padding: 12,
                textAlign: "center",
              }}
            >
              {image?.imagePath ?? card.headline}
            </div>
          )}
        </div>
        <div style={{ height: captionH, display: "flex", flexDirection: "column", justifyContent: "center", gap: 2 }}>
          <div
            data-rc="label"
            style={{
              fontFamily: '"Bradley Hand", "Segoe Print", "Marker Felt", cursive',
              fontSize: Math.round(ts.label * 1.15),
              lineHeight: 1.25,
              color: "#1B1A17",
              textAlign: "center",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {card.headline}
          </div>
          {image?.sourceCredit ? (
            <div data-rc="background" style={{ fontFamily: ctx.fonts.mono, fontSize: 14, color: "#6B6A66", textAlign: "center" }}>
              {image.sourceCredit}
            </div>
          ) : null}
        </div>
      </div>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// HalftonePanelOverlay — risograph panel: image luminance masked through a dot screen.
// ---------------------------------------------------------------------------
export const HalftonePanelOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const image = card.data?.type === "image" ? card.data : null;
  const url = image ? ctx.resolveImage(image.imagePath) : undefined;
  useImageReady(url);
  const w = box.w;
  const captionH = card.headline ? ts.headline * 1.6 + (card.subtext ? ts.subtext * 1.4 : 0) : 0;
  const h = Math.max(60, box.h - captionH);
  const patternId = safeId("ht", card.id);
  const maskId = safeId("htm", card.id);
  const filterId = safeId("htf", card.id);
  const reveal = timing.p(0.05, 0.9);
  const spacing = Math.max(8, Math.round(Math.min(w, h) / 46));
  const ink = ctx.customPalette ? ctx.palette.fg : "#14213D";
  const paper = ctx.customPalette ? ctx.palette.bg : "#F2E9D8";
  const spot = ctx.customPalette ? ctx.accentColor : "#FF4F6B";

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing} panel={false} showHeader={false}>
      <svg width={w} height={h} style={{ display: "block", boxShadow: "0 22px 56px rgba(0,0,0,0.5)" }}>
        <defs>
          <pattern id={patternId} width={spacing} height={spacing} patternUnits="userSpaceOnUse" patternTransform="rotate(15)">
            <circle cx={spacing / 2} cy={spacing / 2} r={spacing * 0.46} fill={ink} />
          </pattern>
          {/* Inverted luminance: dark image areas keep the dots, highlights drop them. */}
          <filter id={filterId} colorInterpolationFilters="sRGB">
            <feColorMatrix
              type="matrix"
              values="-0.2126 -0.7152 -0.0722 0 1  -0.2126 -0.7152 -0.0722 0 1  -0.2126 -0.7152 -0.0722 0 1  0 0 0 1 0"
            />
            <feComponentTransfer>
              <feFuncR type="gamma" amplitude="1.25" exponent="1.6" offset="0" />
              <feFuncG type="gamma" amplitude="1.25" exponent="1.6" offset="0" />
              <feFuncB type="gamma" amplitude="1.25" exponent="1.6" offset="0" />
            </feComponentTransfer>
          </filter>
          <mask id={maskId} maskUnits="userSpaceOnUse" x={0} y={0} width={w} height={h}>
            {url ? (
              <image href={url} x={0} y={0} width={w} height={h} preserveAspectRatio="xMidYMid slice" filter={`url(#${filterId})`} />
            ) : null}
          </mask>
        </defs>
        <rect width={w} height={h} fill={paper} />
        {url ? (
          <rect width={w} height={h} fill={`url(#${patternId})`} mask={`url(#${maskId})`} opacity={reveal} />
        ) : (
          <g opacity={reveal}>
            {Array.from({ length: Math.ceil(h / spacing) + 1 }, (_, row) =>
              Array.from({ length: Math.ceil(w / spacing) + 1 }, (_, col) => {
                const fx = col / Math.max(1, w / spacing);
                const fy = row / Math.max(1, h / spacing);
                const r = (spacing / 2) * Math.max(0.08, Math.min(1, 1 - Math.hypot(fx - 0.5, fy - 0.5) * 1.3));
                return <circle key={`${row}-${col}`} cx={col * spacing + (row % 2) * (spacing / 2)} cy={row * spacing} r={r} fill={ink} />;
              })
            )}
          </g>
        )}
        <rect x={0} y={h - 10} width={w * reveal} height={10} fill={spot} />
      </svg>
      {card.headline ? (
        <div style={{ marginTop: 10, padding: "0 4px" }}>
          <div
            data-rc="headline"
            style={{
              display: "inline-block",
              padding: "2px 12px",
              backgroundColor: spot,
              color: "#0B0F17",
              fontFamily: ctx.fonts.display,
              fontSize: ts.headline,
              fontWeight: 900,
              lineHeight: 1.2,
              textTransform: "uppercase",
              letterSpacing: 1,
              whiteSpace: "nowrap",
            }}
          >
            {card.headline}
          </div>
          {card.subtext ? (
            <div data-rc="subtext" style={{ marginTop: 6, fontSize: ts.subtext, lineHeight: 1.3, color: ctx.palette.fg, textShadow: "0 2px 8px rgba(0,0,0,0.6)" }}>
              {card.subtext}
            </div>
          ) : null}
          {image?.sourceCredit ? (
            <div data-rc="background" style={{ marginTop: 4, fontFamily: ctx.fonts.mono, fontSize: 14, color: ctx.palette.muted }}>
              {image.sourceCredit}
            </div>
          ) : null}
        </div>
      ) : null}
    </OverlayShell>
  );
};
