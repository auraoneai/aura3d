import React from "react";
import { spring } from "remotion";
import world from "../../data/world-110m.json";
import type { OverlayDataPayload } from "../../types";
import {
  clampToRect,
  equirectViewFitPoints,
  equirectViewFromFocus,
  greatCircle,
  projectEquirect,
  screenPathWithSeams,
  type EquirectView,
  type LonLat,
  type PixelRect,
  type ScreenPoint,
} from "./geo";
import { pointAlong, polylineLength } from "./layout";
import { OverlayShell, cardBox, cardTiming, headerHeight, typeScale, type ExplainerOverlayProps } from "./shared";

type GeoData = Extract<OverlayDataPayload, { type: "geo" }>;

interface WorldData {
  readonly source: string;
  readonly land: readonly (readonly (readonly number[])[])[];
}

const WORLD = world as unknown as WorldData;

function landPaths(rect: PixelRect, view: EquirectView): string {
  let d = "";
  for (const ring of WORLD.land) {
    const pts: ScreenPoint[] = ring.map((c) => projectEquirect(c[0], c[1], rect, view));
    d += screenPathWithSeams(pts, rect.w, true);
  }
  return d;
}

function graticulePath(rect: PixelRect, view: EquirectView): string {
  let d = "";
  for (let lon = -180; lon < 180; lon += 30) {
    const pts: ScreenPoint[] = [];
    for (let lat = -80; lat <= 80; lat += 10) pts.push(projectEquirect(lon, lat, rect, view));
    d += screenPathWithSeams(pts, rect.w);
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const pts: ScreenPoint[] = [];
    for (let lon = -180; lon <= 180; lon += 10) pts.push(projectEquirect(lon, lat, rect, view));
    d += screenPathWithSeams(pts, rect.w);
  }
  return d;
}

function resolveView(data: GeoData, rect: PixelRect): EquirectView {
  if (data.focus) return equirectViewFromFocus(data.focus, rect);
  const pts: LonLat[] = data.points.map((p) => [p.lon, p.lat]);
  return equirectViewFitPoints(pts, rect);
}

interface MapStageProps extends ExplainerOverlayProps {
  readonly render: (args: {
    readonly rect: PixelRect;
    readonly view: EquirectView;
    readonly data: GeoData;
    readonly project: (lon: number, lat: number) => ScreenPoint;
  }) => React.ReactNode;
}

/** Shared map frame: clipped land + graticule in the card box, with an overlay slot for routes/pins. */
const MapStage: React.FC<MapStageProps> = ({ card, ctx, render }) => {
  const timing = cardTiming(card, ctx);
  const box = cardBox(card, ctx);
  const ts = typeScale(ctx);
  const data = card.data?.type === "geo" ? card.data : null;
  if (!data) return <OverlayShell card={card} ctx={ctx} box={box} timing={timing} />;

  const w = box.w - ts.pad * 2;
  const h = Math.max(80, box.h - ts.pad * 2 - headerHeight(card, ts));
  const rect: PixelRect = { x: 0, y: 0, w, h };
  const view = resolveView(data, rect);
  const clipId = `map-${card.id}`.replace(/[^a-zA-Z0-9_-]/g, "_");
  const reveal = timing.p(0, 0.6);
  const project = (lon: number, lat: number) => projectEquirect(lon, lat, rect, view);

  return (
    <OverlayShell card={card} ctx={ctx} box={box} timing={timing}>
      <div style={{ position: "relative", width: w, height: h }}>
        <svg width={w} height={h} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          <defs>
            <clipPath id={clipId}>
              <rect x={0} y={0} width={w} height={h} rx={12} />
            </clipPath>
          </defs>
          <g clipPath={`url(#${clipId})`}>
            <rect x={0} y={0} width={w} height={h} fill={ctx.palette.bgAlt} opacity={0.75} />
            <path d={graticulePath(rect, view)} fill="none" stroke={ctx.palette.border} strokeWidth={1} opacity={0.6 * reveal} />
            <path
              d={landPaths(rect, view)}
              fill={ctx.palette.panel}
              stroke={ctx.palette.muted}
              strokeOpacity={0.45}
              strokeWidth={1}
              fillRule="evenodd"
              opacity={reveal}
            />
          </g>
        </svg>
        {render({ rect, view, data, project })}
      </div>
    </OverlayShell>
  );
};

interface PinProps {
  readonly x: number;
  readonly y: number;
  readonly label?: string;
  readonly drop: number;
  readonly color: string;
  readonly ctx: ExplainerOverlayProps["ctx"];
  readonly clampedAngle?: number;
  readonly labelSize: number;
}

const PinMarker: React.FC<PinProps> = ({ x, y, label, drop, color, ctx, clampedAngle, labelSize }) => {
  const dy = (1 - drop) * -40;
  return (
    <div style={{ position: "absolute", left: x, top: y + dy, opacity: Math.min(1, drop * 2), pointerEvents: "none" }}>
      <svg width={40} height={52} style={{ position: "absolute", left: -20, top: -48, overflow: "visible" }}>
        <path d="M20 50 C 8 32, 2 24, 2 18 A 18 18 0 1 1 38 18 C 38 24, 32 32, 20 50 Z" fill={color} stroke="#050A12" strokeWidth={2} />
        <circle cx={20} cy={18} r={7} fill="#FFFFFF" />
        {typeof clampedAngle === "number" ? (
          <g transform={`translate(20 18) rotate(${((clampedAngle * 180) / Math.PI).toFixed(1)})`}>
            <path d="M24 0 L12 -8 L12 8 Z" fill={color} />
          </g>
        ) : null}
      </svg>
      {label ? (
        <div
          data-rc="label"
          style={{
            position: "absolute",
            left: 22,
            top: -58,
            padding: "4px 12px",
            borderRadius: 999,
            backgroundColor: ctx.palette.surfaceGlass,
            border: `1px solid ${color}`,
            color: ctx.palette.fg,
            fontFamily: ctx.fonts.label,
            fontSize: labelSize,
            fontWeight: 700,
            lineHeight: 1.25,
            whiteSpace: "nowrap",
          }}
        >
          {label}
        </div>
      ) : null}
    </div>
  );
};

// ---------------------------------------------------------------------------
// MapRouteOverlay — great-circle arcs drawn on with a moving head.
// ---------------------------------------------------------------------------
export const MapRouteOverlay: React.FC<ExplainerOverlayProps> = (props) => {
  const { card, ctx } = props;
  const timing = cardTiming(card, ctx);
  const ts = typeScale(ctx);
  return (
    <MapStage
      {...props}
      render={({ rect, data, project }) => {
        const byId = new Map(data.points.map((p) => [p.id, p]));
        const routes = (data.routes ?? []).filter((r) => byId.has(r.from) && byId.has(r.to));
        const drawWindow = Math.max(0.6, Math.min(2.2, timing.durationSec * 0.55));
        const per = routes.length > 0 ? drawWindow / routes.length : drawWindow;
        const endpointIds = new Set(routes.flatMap((r) => [r.from, r.to]));
        const showPoints = data.points.filter((p) => endpointIds.size === 0 || endpointIds.has(p.id));
        return (
          <>
            <svg width={rect.w} height={rect.h} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
              {routes.map((r, i) => {
                const a = byId.get(r.from)!;
                const b = byId.get(r.to)!;
                const pts = greatCircle([a.lon, a.lat], [b.lon, b.lat], 72).map(([lon, lat]) => project(lon, lat));
                // Lift the arc off the surface proportionally to its screen length for a flight-path read.
                const chord = Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y);
                const lifted = pts.map((pt, k) => {
                  const u = k / (pts.length - 1);
                  return { x: pt.x, y: pt.y - Math.sin(Math.PI * u) * chord * 0.16 };
                });
                const d = screenPathWithSeams(lifted, rect.w);
                const len = polylineLength(lifted);
                const p = timing.p(0.35 + i * per, 0.35 + (i + 1) * per);
                const head = pointAlong(lifted, p);
                return (
                  <g key={`${r.from}-${r.to}-${i}`}>
                    <path d={d} fill="none" stroke={ctx.accentColor} strokeOpacity={0.25} strokeWidth={8} strokeLinecap="round"
                      strokeDasharray={`${len} ${len}`} strokeDashoffset={len * (1 - p)} />
                    <path d={d} fill="none" stroke={ctx.accentColor} strokeWidth={3.5} strokeLinecap="round"
                      strokeDasharray={`${len} ${len}`} strokeDashoffset={len * (1 - p)} />
                    {p > 0.01 && p < 0.999 ? (
                      <g>
                        <circle cx={head.x} cy={head.y} r={11} fill={ctx.accentColor} opacity={0.32} />
                        <circle cx={head.x} cy={head.y} r={5} fill="#FFFFFF" />
                      </g>
                    ) : null}
                  </g>
                );
              })}
            </svg>
            {showPoints.map((pt, i) => {
              const raw = project(pt.lon, pt.lat);
              const c = clampToRect(raw, rect, 28);
              const startF = timing.startFrame + Math.round((0.2 + i * 0.12) * ctx.fps);
              const drop = ctx.frame < startF ? 0 : spring({ frame: ctx.frame - startF, fps: ctx.fps, config: { damping: 14, stiffness: 210 } });
              return (
                <PinMarker
                  key={pt.id}
                  x={c.x}
                  y={c.y}
                  label={pt.label}
                  drop={drop}
                  color={ctx.palette.amber}
                  ctx={ctx}
                  clampedAngle={c.clamped ? c.angleRad : undefined}
                  labelSize={ts.label}
                />
              );
            })}
          </>
        );
      }}
    />
  );
};

// ---------------------------------------------------------------------------
// MapPinOverlay — staggered spring pin drops with label chips + pulse ring.
// ---------------------------------------------------------------------------
export const MapPinOverlay: React.FC<ExplainerOverlayProps> = (props) => {
  const { card, ctx } = props;
  const timing = cardTiming(card, ctx);
  const ts = typeScale(ctx);
  return (
    <MapStage
      {...props}
      render={({ rect, data, project }) => (
        <>
          <svg width={rect.w} height={rect.h} style={{ position: "absolute", inset: 0, overflow: "visible" }}>
            {data.points.map((pt, i) => {
              const c = clampToRect(project(pt.lon, pt.lat), rect, 28);
              const local = timing.localSec - (0.45 + i * 0.18);
              if (local <= 0) return null;
              const phase = (local % 1.4) / 1.4;
              return (
                <circle key={pt.id} cx={c.x} cy={c.y} r={8 + phase * 34} fill="none" stroke={ctx.accentColor}
                  strokeWidth={2.5} opacity={(1 - phase) * 0.7} />
              );
            })}
          </svg>
          {data.points.map((pt, i) => {
            const c = clampToRect(project(pt.lon, pt.lat), rect, 28);
            const startF = timing.startFrame + Math.round((0.25 + i * 0.18) * ctx.fps);
            const drop = ctx.frame < startF ? 0 : spring({ frame: ctx.frame - startF, fps: ctx.fps, config: { damping: 12, stiffness: 200 } });
            return (
              <PinMarker
                key={pt.id}
                x={c.x}
                y={c.y}
                label={pt.label}
                drop={drop}
                color={ctx.accentColor}
                ctx={ctx}
                clampedAngle={c.clamped ? c.angleRad : undefined}
                labelSize={ts.label}
              />
            );
          })}
        </>
      )}
    />
  );
};
