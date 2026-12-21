import React from "react";
import { spring } from "remotion";
import { formatNumber, hashString, parseReceiptAmount, typewriterVisibleChars } from "./layout";
import { OverlayShell, cardBox, cardTiming, typeScale, type ExplainerOverlayProps } from "./shared";

function safeId(prefix: string, id: string): string {
  return `${prefix}-${id}`.replace(/[^a-zA-Z0-9_-]/g, "_");
}

/** Near-black or near-white, whichever reads better on a filled colour (WCAG luminance). */
export function textOnFill(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return "#0B0F17";
  const [r, g, b] = [0, 2, 4].map((o) => {
    const c = parseInt(m[1]!.slice(o, o + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (lum + 0.05) > (lum + 0.05) / 0.055 ? "#FFFDF8" : "#0B0F17";
}

// ---------------------------------------------------------------------------
// HighlighterOverlay — marker sweeps behind the headline, leading the text by 3 frames.
// ---------------------------------------------------------------------------
export const HighlighterOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const sweepStart = timing.startFrame + 2;
  const sweepFrames = Math.max(6, Math.round(0.45 * ctx.fps));
  const sweep = Math.max(0, Math.min(1, (ctx.frame - sweepStart) / sweepFrames));
  const sweepEased = 1 - (1 - sweep) ** 4;
  const textIn = Math.max(0, Math.min(1, (ctx.frame - sweepStart - 3) / Math.max(1, sweepFrames * 0.6)));
  const size = Math.round(ts.headline * 1.25);
  const marker = ctx.customPalette ? ctx.accentColor : "#FDE047";

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing} panel={false} showHeader={false}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ position: "relative", alignSelf: "flex-start", maxWidth: "100%" }}>
          <div
            style={{
              position: "absolute",
              left: -10,
              right: -10,
              top: "18%",
              bottom: "4%",
              backgroundColor: marker,
              opacity: 0.94,
              clipPath: `polygon(0 6%, ${(sweepEased * 100).toFixed(2)}% 0, ${Math.max(0, sweepEased * 100 - 1.5).toFixed(2)}% 100%, 0 94%)`,
              transform: "skewX(-6deg)",
            }}
          />
          <div
            data-rc="headline"
            style={{
              position: "relative",
              fontFamily: ctx.fonts.display,
              fontStyle: ctx.fonts.displayItalic ? "italic" : "normal",
              fontSize: size,
              fontWeight: 880,
              lineHeight: 1.15,
              letterSpacing: -1,
              color: textOnFill(marker),
              opacity: textIn,
              textShadow: "none",
            }}
          >
            {card.headline}
          </div>
        </div>
        {card.subtext ? (
          <div
            data-rc="subtext"
            style={{
              alignSelf: "flex-start",
              padding: "6px 14px",
              borderRadius: 10,
              backgroundColor: ctx.palette.surfaceGlass,
              fontSize: ts.subtext,
              lineHeight: 1.3,
              color: ctx.palette.fg,
              opacity: Math.max(0, Math.min(1, textIn * 1.4 - 0.4)),
            }}
          >
            {card.subtext}
          </div>
        ) : null}
      </div>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// StampOverlay — overshoot spring 1.6→1.0, −8° rotation, ink-bleed edge.
// ---------------------------------------------------------------------------
export const StampOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const slamFrame = timing.startFrame + 1;
  const slam = ctx.frame < slamFrame
    ? 0
    : spring({ frame: ctx.frame - slamFrame, fps: ctx.fps, config: { damping: 9, stiffness: 320, mass: 0.7 } });
  const scale = 1.6 - 0.6 * slam;
  const alpha = Math.min(1, slam * 2.5);
  const color = ctx.customPalette ? ctx.accentColor : "#E5484D";
  const filterId = safeId("ink", card.id);
  const seed = hashString(card.id) % 997;
  const label = card.headline.toUpperCase();
  const size = Math.round(Math.min(ts.headline * 1.5, (box.w - 80) / Math.max(3, label.length * 0.72)));

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing} panel={false} showHeader={false}
      style={{ alignItems: "center", justifyContent: "center" }}>
      <svg width={0} height={0} style={{ position: "absolute" }}>
        <filter id={filterId} x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves={2} seed={seed} result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale={3.2} xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </svg>
      <div
        style={{
          opacity: alpha,
          transform: `rotate(-8deg) scale(${scale.toFixed(4)})`,
          filter: `url(#${filterId})`,
          padding: "12px 28px",
          border: `6px solid ${color}`,
          outline: `2px solid ${color}`,
          outlineOffset: -14,
          borderRadius: 8,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 4,
          backgroundColor: "rgba(255, 255, 255, 0.04)",
        }}
      >
        <span
          data-rc="stamp"
          style={{
            fontFamily: ctx.fonts.display,
            fontSize: Math.max(ts.label + 4, size),
            fontWeight: 900,
            letterSpacing: 4,
            lineHeight: 1.1,
            color,
            whiteSpace: "nowrap",
          }}
        >
          {label}
        </span>
        {card.subtext ? (
          <span
            data-rc="stamp"
            style={{ fontFamily: ctx.fonts.label, fontSize: ts.label, fontWeight: 800, letterSpacing: 2, lineHeight: 1.2, color }}
          >
            {card.subtext.toUpperCase()}
          </span>
        ) : null}
      </div>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// StrikeOverlay — strike-through draws across the old claim, replacement fades in above.
// ---------------------------------------------------------------------------
export const StrikeOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const compare = card.data?.type === "compare" ? card.data : null;
  const oldText = compare?.left.label ?? card.headline;
  const newText = compare?.right.label ?? card.subtext ?? "";
  const strike = timing.p(0.35, 0.8);
  const replace = timing.p(0.75, 1.15);
  const size = Math.round(ts.headline * 1.15);
  const lineColor = ctx.customPalette ? ctx.accentColor : "#E5484D";

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing} showHeader={Boolean(compare && card.headline)}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {newText ? (
          <div
            data-rc="value"
            style={{
              fontFamily: ctx.fonts.display,
              fontSize: size,
              fontWeight: 880,
              lineHeight: 1.15,
              color: ctx.accentColor,
              opacity: replace,
              transform: `translate3d(0, ${((1 - replace) * 14).toFixed(2)}px, 0)`,
            }}
          >
            {newText}
            {compare?.right.value ? <span style={{ marginLeft: 14, color: ctx.palette.fg }}>{compare.right.value}</span> : null}
          </div>
        ) : null}
        <div style={{ position: "relative", alignSelf: "flex-start" }}>
          <div
            data-rc="label"
            style={{
              fontFamily: ctx.fonts.display,
              fontSize: Math.round(size * 0.86),
              fontWeight: 720,
              lineHeight: 1.2,
              color: ctx.palette.muted,
              opacity: 1 - 0.35 * strike,
            }}
          >
            {oldText}
            {compare?.left.value ? <span style={{ marginLeft: 14 }}>{compare.left.value}</span> : null}
          </div>
          <div
            style={{
              position: "absolute",
              left: -6,
              top: "52%",
              height: 6,
              width: `calc(${(strike * 100).toFixed(2)}% + 12px)`,
              backgroundColor: lineColor,
              borderRadius: 3,
              transform: "rotate(-2deg)",
              transformOrigin: "left center",
            }}
          />
        </div>
      </div>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// QuoteOverlay — large quote mark, lines reveal in sequence, attribution from headline.
// ---------------------------------------------------------------------------
export const QuoteOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const lines = card.data?.type === "lines" && card.data.lines.length > 0 ? card.data.lines.slice(0, 6) : [card.headline];
  const attribution = card.data?.type === "lines" ? card.headline : card.subtext;
  const per = Math.min(0.5, Math.max(0.2, (timing.durationSec * 0.5) / lines.length));
  const size = Math.round(ts.headline * 1.05);

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing} showHeader={false}
      style={{ borderLeft: `6px solid ${ctx.accentColor}` }}>
      <div
        aria-hidden
        style={{
          fontFamily: '"Iowan Old Style", Georgia, serif',
          fontSize: size * 3,
          lineHeight: 0.8,
          height: size * 1.4,
          color: ctx.accentColor,
          opacity: timing.p(0, 0.4),
        }}
      >
        {"\u201C"}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {lines.map((line, i) => {
          const p = timing.p(0.2 + i * per, 0.6 + i * per);
          return (
            <div
              key={i}
              data-rc="quote"
              style={{
                fontFamily: ctx.fonts.display === ctx.fonts.body ? '"Iowan Old Style", Georgia, serif' : ctx.fonts.display,
                fontStyle: "italic",
                fontSize: size,
                lineHeight: 1.3,
                fontWeight: 600,
                opacity: p,
                transform: `translate3d(0, ${((1 - p) * 10).toFixed(2)}px, 0)`,
              }}
            >
              {line}
            </div>
          );
        })}
      </div>
      {attribution ? (
        <div
          data-rc="subtext"
          style={{
            marginTop: 16,
            fontFamily: ctx.fonts.label,
            fontSize: ts.label,
            lineHeight: 1.3,
            letterSpacing: 1.5,
            color: ctx.palette.muted,
            opacity: timing.p(0.3 + lines.length * per, 0.7 + lines.length * per),
          }}
        >
          {`\u2014 ${attribution}`}
        </div>
      ) : null}
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// ReceiptOverlay — paper unrolls line by line with a running total.
// ---------------------------------------------------------------------------
export const ReceiptOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const rows: { readonly label: string; readonly amount: number | null }[] =
    card.data?.type === "segments"
      ? card.data.segments.slice(0, 12).map((s) => ({ label: s.label, amount: s.value }))
      : card.data?.type === "lines"
        ? card.data.lines.slice(0, 12).map((l) => {
            const amount = parseReceiptAmount(l);
            const label = amount === null ? l : l.replace(/[-$€£¥\s.]*[\d,]+(?:\.\d+)?\s*$/, "").replace(/[.\s]+$/, "");
            return { label, amount };
          })
        : [];
  const hasAmounts = rows.some((r) => r.amount !== null);
  const decimals = rows.some((r) => r.amount !== null && !Number.isInteger(r.amount)) ? 2 : 0;
  const currency = card.data?.type === "lines" && card.data.lines.some((l) => /\$/.test(l)) ? "$" : "";
  const per = Math.min(0.35, Math.max(0.12, (timing.durationSec * 0.55) / Math.max(1, rows.length)));
  const shown = rows.filter((_, i) => timing.localSec >= 0.3 + i * per).length;
  const unroll = rows.length === 0 ? 1 : Math.min(1, (timing.localSec - 0.1) / (0.3 + rows.length * per));
  const total = rows.slice(0, shown).reduce((s, r) => s + (r.amount ?? 0), 0);
  const paper = "#F7F3EA";
  const ink = "#1B1A17";
  const rowH = ts.label * 1.45;
  const fullH = rowH * (rows.length + (hasAmounts ? 2 : 0)) + ts.headline * 1.6 + ts.pad * 2;

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing} panel={false} showHeader={false}>
      <div
        style={{
          position: "relative",
          width: "100%",
          height: Math.min(box.h, fullH) * Math.max(0.08, unroll),
          overflow: "hidden",
          backgroundColor: paper,
          color: ink,
          boxShadow: "0 18px 48px rgba(0,0,0,0.45)",
          fontFamily: ctx.fonts.mono,
          padding: `${ts.pad}px ${ts.pad}px 0`,
          boxSizing: "border-box",
          WebkitMaskImage:
            "linear-gradient(180deg, #000 0, #000 calc(100% - 14px), transparent calc(100% - 14px)), conic-gradient(from -45deg at 50% 100%, #000 90deg, transparent 0)",
          WebkitMaskSize: "100% 100%, 20px 14px",
          WebkitMaskRepeat: "no-repeat, repeat-x",
          WebkitMaskPosition: "0 0, 0 100%",
        }}
      >
        <div data-rc="headline" style={{ fontSize: ts.headline * 0.8, fontWeight: 900, lineHeight: 1.25, textAlign: "center", letterSpacing: 2 }}>
          {card.headline.toUpperCase()}
        </div>
        <div style={{ borderTop: `2px dashed ${ink}`, margin: "10px 0", opacity: 0.5 }} />
        {rows.slice(0, shown).map((r, i) => (
          <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 12, height: rowH, alignItems: "center" }}>
            <span data-rc="label" style={{ fontSize: ts.label, lineHeight: 1.25, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              {r.label}
            </span>
            {r.amount !== null ? (
              <span data-rc="value" style={{ fontSize: ts.label, lineHeight: 1.25, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>
                {`${currency}${formatNumber(r.amount, decimals)}`}
              </span>
            ) : null}
          </div>
        ))}
        {hasAmounts ? (
          <>
            <div style={{ borderTop: `2px dashed ${ink}`, margin: "8px 0", opacity: 0.5 }} />
            <div style={{ display: "flex", justifyContent: "space-between", height: rowH, alignItems: "center" }}>
              <span data-rc="label" style={{ fontSize: ts.label, lineHeight: 1.25, fontWeight: 900 }}>
                {card.subtext ?? "TOTAL"}
              </span>
              <span data-rc="value" style={{ fontSize: ts.label + 2, lineHeight: 1.25, fontWeight: 900, fontVariantNumeric: "tabular-nums" }}>
                {`${currency}${formatNumber(total, decimals)}`}
              </span>
            </div>
          </>
        ) : null}
      </div>
    </OverlayShell>
  );
};

// ---------------------------------------------------------------------------
// WindowTerminalOverlay — window chrome + 28 chars/s typewriter, frame-parity caret.
// ---------------------------------------------------------------------------
export const WindowTerminalOverlay: React.FC<ExplainerOverlayProps> = ({ card, ctx }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const data = card.data?.type === "lines" ? card.data : null;
  const prompt = data?.prompt ?? "$";
  const lines = data && data.lines.length > 0 ? data.lines.slice(0, 14) : [card.headline];
  // Line pause = 6 chars worth of time keeps per-char timing deterministic.
  const typed = typewriterVisibleChars(timing.localSec - 0.35, 28);
  let budget = typed;
  const visible: { readonly text: string; readonly done: boolean; readonly index: number }[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (budget <= 0) break;
    const take = Math.min(line.length, budget);
    visible.push({ text: line.slice(0, take), done: take >= line.length, index });
    budget -= line.length + 6;
  }
  const caretOn = Math.floor(ctx.frame / Math.max(1, Math.round(ctx.fps / 4))) % 2 === 0;
  const headerH = 44;
  const fontSize = Math.max(ts.label, Math.round(ts.label * 1.05));
  const lineH = Math.round(fontSize * 1.45);
  const maxLines = Math.max(1, Math.floor((box.h - headerH - ts.pad * 2) / lineH));
  const window = visible.slice(Math.max(0, visible.length - maxLines));

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing} panel={false} showHeader={false}>
      <div
        style={{
          width: "100%",
          height: "100%",
          borderRadius: 16,
          overflow: "hidden",
          backgroundColor: "rgba(13, 17, 26, 0.96)",
          border: "1px solid rgba(255,255,255,0.14)",
          boxShadow: "0 22px 60px rgba(0,0,0,0.55)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div
          style={{
            height: headerH,
            flexShrink: 0,
            display: "flex",
            alignItems: "center",
            padding: "0 16px",
            gap: 8,
            borderBottom: "1px solid rgba(255,255,255,0.09)",
            position: "relative",
          }}
        >
          {["#FF5F56", "#FFBD2E", "#27C93F"].map((c) => (
            <span key={c} style={{ width: 12, height: 12, borderRadius: "50%", backgroundColor: c }} />
          ))}
          {data && card.headline ? (
            <span
              data-rc="background"
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                textAlign: "center",
                fontFamily: ctx.fonts.mono,
                fontSize: 16,
                color: "rgba(226,232,240,0.72)",
              }}
            >
              {card.headline}
            </span>
          ) : null}
        </div>
        <div style={{ padding: ts.pad, fontFamily: ctx.fonts.mono, fontSize, lineHeight: `${lineH}px`, color: "#E2E8F0" }}>
          {window.map((l, i) => {
            const isLast = i === window.length - 1;
            // Line 0 is the typed command (prompt prefixed); later lines are output unless they carry their own prompt.
            const isCommand = l.index === 0 && !l.text.startsWith(prompt);
            return (
              <div key={i} data-rc="code" style={{ whiteSpace: "pre", overflow: "hidden", textOverflow: "clip" }}>
                {isCommand ? <span style={{ color: ctx.accentColor }}>{`${prompt} `}</span> : null}
                {l.text}
                {isLast && (caretOn || !l.done) ? (
                  <span style={{ display: "inline-block", width: fontSize * 0.55, height: fontSize, marginLeft: 2, verticalAlign: "text-bottom", backgroundColor: ctx.accentColor }} />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    </OverlayShell>
  );
};
