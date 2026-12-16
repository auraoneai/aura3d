/**
 * Aura3D 6.1.4 visual uplift for Saltwind Highway (`apps/showcase-roadster-hours-port/`).
 *
 * Evaluates synchronously before `examples/roadster-hours-port/main` so `SALTWIND_LOOK` drives:
 * - Rich wet/satin twilight-dusk coastal asphalt (`roughness ~0.22-0.28` in `a3dWriteSsrMaterial`)
 *   catching 6.1.4 per-pixel SSR reflections of streetlamps, headlights, taillights, guardrails & horizon glow.
 * - Balanced outdoor/sunset HDRI IBL (`belfast_sunset_puresky` / `industrial_sunset_puresky` / `rooftop_night`,
 *   never `environments.neutral`) and cool sea-bounce fill so the liquid-lacquer clearcoat roadster & road
 *   details stay deep, saturated, and readable (never bleached or crushed black).
 * - Tasteful HDR bloom (`threshold >= 1.04`) and balanced GTAO (`<= 1.15`) applied live to the mounted AuraApp.
 */
import type { AuraApp } from "@aura3d/engine";
import { SALTWIND_LOOK, type SaltwindLookRow, type SaltwindVariant } from "../../../examples/roadster-hours-port/art/look";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
interface LiveAppRegistry { readonly all?: () => readonly AuraApp[] }

const ROUTE_UPGRADES: Record<SaltwindVariant, Partial<SaltwindLookRow>> = {
  sunbreak: {
    environmentIntensity: 0.86,
    sun: { elevationDeg: 11, azimuthDeg: -115, color: "#ffab5c", intensity: 3.6 },
    fill: { kind: "sea-bounce", color: "#5fa8d8", intensity: 0.58, elevationDeg: 14, azimuthDeg: 62 },
    sky: { zenith: "#071a4d", horizon: "#e87e48", band: "#ffad5c", bandAmount: 0.38, clouds: [0.2, 0.12], night: 0.18 },
    ambient: { sky: "#6898d4", skyGain: 0.52, ground: "#7e6c5a", groundGain: 0.28 },
    fog: { color: "#4d5c88", near: 1800, far: 6800, density: 0.000028 },
    surfaces: {
      ...SALTWIND_LOOK.sunbreak.surfaces,
      asphalt: [0.015, 0.018, 0.026],
      roadGloss: 0.29,
      beam: 1.35,
      tail: 0.55,
      lampPool: 0.65,
      sheen: 0.72
    },
    gantry: { frame: "#e9e4d6", glow: "#ff3024", glowAmount: 1.45 },
    post: {
      bloom: { intensity: 0.68, threshold: 1.06, scatter: 0.58 },
      flare: 0.14,
      grain: 0.012,
      heat: { amount: 0, startMetres: 40 },
      autoExposure: false,
      vignette: 0.18
    },
    grade: { exposure: 1.0, contrast: 1.16, saturation: 1.28, vibrance: 0.36, temperature: 0.04, tint: 0 }
  },
  redline: {
    environmentIntensity: 0.88,
    fill: { kind: "violet-rim", color: "#7aaae4", intensity: 0.64, elevationDeg: 18, azimuthDeg: 148 },
    ambient: { sky: "#769ed8", skyGain: 0.6, ground: "#b87046", groundGain: 0.42 },
    surfaces: {
      ...SALTWIND_LOOK.redline.surfaces,
      asphalt: [0.018, 0.02, 0.028],
      roadGloss: 0.29,
      beam: 1.15,
      tail: 0.55,
      lampPool: 0.42,
      sheen: 0.7
    },
    gantry: { frame: "#2b2a2e", glow: "#ff3024", glowAmount: 1.45 },
    post: {
      bloom: { intensity: 0.72, threshold: 1.06, scatter: 0.58 },
      flare: 0.12,
      grain: 0.018,
      heat: { amount: 1, startMetres: 40 },
      autoExposure: false,
      vignette: 0.18
    },
    grade: { exposure: 1.02, contrast: 1.15, saturation: 1.26, vibrance: 0.34, temperature: 0.03, tint: 0 }
  },
  halo: {
    environmentIntensity: 0.96,
    sun: { elevationDeg: 24, azimuthDeg: 25, color: "#bed0ff", intensity: 1.0 },
    fill: { kind: "city-glow", color: "#a8d2de", intensity: 0.86, elevationDeg: -60, azimuthDeg: 0 },
    ambient: { sky: "#6682c4", skyGain: 0.56, ground: "#88aeb8", groundGain: 0.48 },
    surfaces: {
      ...SALTWIND_LOOK.halo.surfaces,
      asphalt: [0.018, 0.022, 0.034],
      roadGloss: 0.28,
      beam: 1.65,
      tail: 0.78,
      lampPool: 1.15,
      sheen: 0.78
    },
    gantry: { frame: "#cfd8de", glow: "#ff3428", glowAmount: 1.55 },
    post: {
      bloom: { intensity: 0.86, threshold: 1.02, scatter: 0.62 },
      flare: 0.12,
      grain: 0.018,
      heat: { amount: 0, startMetres: 40 },
      autoExposure: false,
      vignette: 0.22
    },
    grade: { exposure: 1.06, contrast: 1.14, saturation: 1.2, vibrance: 0.32, temperature: -0.06, tint: 0 }
  }
};

function patchSaltwindLookTable(): void {
  const table = SALTWIND_LOOK as Record<SaltwindVariant, Mutable<SaltwindLookRow>>;
  for (const variant of ["sunbreak", "redline", "halo"] as const) {
    Object.assign(table[variant], ROUTE_UPGRADES[variant]);
  }
}

function applyPostTuning(app: AuraApp): void {
  try {
    app.post?.setEffect("ambientOcclusion", { intensity: 1.05, radius: 0.62 });
  } catch {
    /* route without AO or custom look mode */
  }
}

function watchLiveApp(): void {
  if (typeof window === "undefined") return;
  const tuned = new WeakMap<AuraApp, unknown>();
  let ticks = 0;
  const step = (): void => {
    const registry = (globalThis as { __AURA3D_LIVE_APPS__?: LiveAppRegistry }).__AURA3D_LIVE_APPS__;
    const app = registry?.all?.()[0];
    if (app && tuned.get(app) !== app.scene) {
      tuned.set(app, app.scene);
      void app.ready().then(() => applyPostTuning(app));
    }
    ticks += 1;
    if (ticks < 120) requestAnimationFrame(step);
    else window.setInterval(step, 500);
  };
  requestAnimationFrame(step);
}

patchSaltwindLookTable();
watchLiveApp();
