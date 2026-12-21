/**
 * Pure geographic helpers for the Explainer Overlay Kit (no React, no Remotion).
 *
 * Coordinates are `[lon, lat]` in degrees. Screen space is y-down.
 */

export type LonLat = readonly [number, number];

export interface ScreenPoint {
  readonly x: number;
  readonly y: number;
}

export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Equirectangular view window in degrees (center + span). */
export interface EquirectView {
  readonly lon0: number;
  readonly lat0: number;
  readonly lonSpan: number;
  readonly latSpan: number;
}

const DEG = Math.PI / 180;

export const WORLD_VIEW: EquirectView = { lon0: 0, lat0: 0, lonSpan: 360, latSpan: 180 };

/** Wraps a longitude into [-180, 180). */
export function wrapLon(lon: number): number {
  const w = ((((lon + 180) % 360) + 360) % 360) - 180;
  return Object.is(w, -0) ? 0 : w;
}

/**
 * Builds an equirect view for a target rect: `zoom` 1 shows the full world width;
 * latitude span follows the rect aspect so the map is never stretched.
 */
export function equirectViewFromFocus(
  focus: { readonly lon: number; readonly lat: number; readonly zoom: number } | undefined,
  rect: PixelRect
): EquirectView {
  const zoom = focus && Number.isFinite(focus.zoom) && focus.zoom > 0 ? focus.zoom : 1;
  const lonSpan = Math.min(360, 360 / zoom);
  const latSpan = Math.min(180, lonSpan * (rect.h / Math.max(1, rect.w)));
  const halfLat = latSpan / 2;
  const lat0 = Math.max(-90 + halfLat, Math.min(90 - halfLat, focus?.lat ?? 0));
  return { lon0: wrapLon(focus?.lon ?? 0), lat0, lonSpan, latSpan };
}

/** Fits an equirect view around a set of points (padding in degrees, minimum span 40°). */
export function equirectViewFitPoints(points: readonly LonLat[], rect: PixelRect, padDeg = 12): EquirectView {
  if (points.length === 0) return equirectViewFromFocus(undefined, rect);
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const [lon, lat] of points) {
    minLon = Math.min(minLon, lon);
    maxLon = Math.max(maxLon, lon);
    minLat = Math.min(minLat, lat);
    maxLat = Math.max(maxLat, lat);
  }
  const aspect = rect.w / Math.max(1, rect.h);
  let lonSpan = Math.max(40, maxLon - minLon + padDeg * 2);
  let latSpan = Math.max(40 / aspect, maxLat - minLat + padDeg * 2);
  if (lonSpan / latSpan > aspect) latSpan = lonSpan / aspect;
  else lonSpan = latSpan * aspect;
  lonSpan = Math.min(360, lonSpan);
  latSpan = Math.min(180, latSpan);
  const halfLat = latSpan / 2;
  const lat0 = Math.max(-90 + halfLat, Math.min(90 - halfLat, (minLat + maxLat) / 2));
  return { lon0: (minLon + maxLon) / 2, lat0, lonSpan, latSpan };
}

/** Equirectangular projection of `[lon, lat]` into `rect` for the given view. */
export function projectEquirect(lon: number, lat: number, rect: PixelRect, view: EquirectView = WORLD_VIEW): ScreenPoint {
  const dLon = wrapLon(lon - view.lon0);
  const u = dLon / view.lonSpan + 0.5;
  const v = 0.5 - (lat - view.lat0) / view.latSpan;
  return { x: rect.x + u * rect.w, y: rect.y + v * rect.h };
}

export interface OrthoPoint extends ScreenPoint {
  /** True when the point lies on the visible hemisphere. */
  readonly visible: boolean;
}

/**
 * Orthographic (globe) projection. Returns unit-disc coordinates scaled by `zoom`
 * (x right, y down; the visible disc has radius `zoom`).
 */
export function projectOrthographic(
  lon: number,
  lat: number,
  center: { readonly lon: number; readonly lat: number },
  zoom = 1
): OrthoPoint {
  const lam = lon * DEG;
  const phi = lat * DEG;
  const lam0 = center.lon * DEG;
  const phi0 = center.lat * DEG;
  const cosc = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * Math.cos(phi) * Math.cos(lam - lam0);
  const x = Math.cos(phi) * Math.sin(lam - lam0);
  const y = Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * Math.cos(phi) * Math.cos(lam - lam0);
  return { x: x * zoom, y: -y * zoom, visible: cosc >= 0 };
}

function toVec(lon: number, lat: number): [number, number, number] {
  const l = lon * DEG;
  const p = lat * DEG;
  return [Math.cos(p) * Math.cos(l), Math.cos(p) * Math.sin(l), Math.sin(p)];
}

function fromVec(v: readonly [number, number, number]): [number, number] {
  const [x, y, z] = v;
  const lat = Math.atan2(z, Math.hypot(x, y)) / DEG;
  const lon = Math.atan2(y, x) / DEG;
  return [lon, lat];
}

/**
 * Great-circle path from `a` to `b` with `n` samples (n >= 2, endpoints included exactly).
 * Uses spherical linear interpolation; coincident points return `n` copies of `a`.
 */
export function greatCircle(a: LonLat, b: LonLat, n = 64): [number, number][] {
  const count = Math.max(2, Math.floor(n));
  const va = toVec(a[0], a[1]);
  const vb = toVec(b[0], b[1]);
  const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  const omega = Math.acos(dot);
  const out: [number, number][] = [];
  for (let i = 0; i < count; i += 1) {
    if (i === 0) {
      out.push([a[0], a[1]]);
      continue;
    }
    if (i === count - 1) {
      out.push([b[0], b[1]]);
      continue;
    }
    const t = i / (count - 1);
    // acos near 1 amplifies rounding (dot = 1 - 1e-16 → omega ≈ 1.5e-8), so test the dot product.
    if (dot > 1 - 1e-12) {
      out.push([a[0], a[1]]);
      continue;
    }
    const s = Math.sin(omega);
    // Antipodal points have no unique great circle; rotate towards the north pole (or +x at a pole) for determinism.
    if (s < 1e-9) {
      const k: [number, number, number] = Math.abs(va[2]) > 0.999 ? [1, 0, 0] : [0, 0, 1];
      const kd = k[0] * va[0] + k[1] * va[1] + k[2] * va[2];
      const w0: [number, number, number] = [k[0] - kd * va[0], k[1] - kd * va[1], k[2] - kd * va[2]];
      const wl = Math.hypot(w0[0], w0[1], w0[2]) || 1;
      const c = Math.cos(Math.PI * t);
      const sn = Math.sin(Math.PI * t);
      out.push(fromVec([va[0] * c + (w0[0] / wl) * sn, va[1] * c + (w0[1] / wl) * sn, va[2] * c + (w0[2] / wl) * sn]));
      continue;
    }
    const k0 = Math.sin((1 - t) * omega) / s;
    const k1 = Math.sin(t * omega) / s;
    out.push(fromVec([va[0] * k0 + vb[0] * k1, va[1] * k0 + vb[1] * k1, va[2] * k0 + vb[2] * k1]));
  }
  return out;
}

/** Great-circle (central) angle between two points, in degrees. */
export function centralAngleDeg(a: LonLat, b: LonLat): number {
  const va = toVec(a[0], a[1]);
  const vb = toVec(b[0], b[1]);
  const dot = Math.max(-1, Math.min(1, va[0] * vb[0] + va[1] * vb[1] + va[2] * vb[2]));
  return Math.acos(dot) / DEG;
}

/**
 * Converts projected screen points into SVG path data, starting a new sub-path
 * whenever a longitude seam jump (> half the rect width) is detected.
 */
export function screenPathWithSeams(points: readonly ScreenPoint[], seamWidth: number, close = false): string {
  if (points.length === 0) return "";
  let d = `M${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  let broken = false;
  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const p = points[i];
    if (Math.abs(p.x - prev.x) > seamWidth / 2) {
      d += `M${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
      broken = true;
    } else {
      d += `L${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    }
  }
  return close && !broken ? `${d}Z` : d;
}

/** Clamps a screen point into a rect inset by `pad`; reports whether it was clamped and the outward angle. */
export function clampToRect(
  p: ScreenPoint,
  rect: PixelRect,
  pad = 24
): { readonly x: number; readonly y: number; readonly clamped: boolean; readonly angleRad: number } {
  const cx = Math.max(rect.x + pad, Math.min(rect.x + rect.w - pad, p.x));
  const cy = Math.max(rect.y + pad, Math.min(rect.y + rect.h - pad, p.y));
  const clamped = cx !== p.x || cy !== p.y;
  return { x: cx, y: cy, clamped, angleRad: Math.atan2(p.y - cy, p.x - cx) };
}
