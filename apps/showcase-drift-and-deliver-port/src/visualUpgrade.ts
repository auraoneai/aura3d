/**
 * Aura3D 6.1.4 visual uplift for Gridlock Courier (`apps/showcase-drift-and-deliver-port/`).
 *
 * Evaluates synchronously before `examples/drift-and-deliver-port/main` so:
 * - `WET.asphalt = 0.28` (and standing puddles `0.06`) paints the procedural road roughness map cleanly
 *   inside Aura3D 6.1.4's `< 0.35` per-pixel SSR range, letting damp city streets mirror shopfronts,
 *   headlights, taillights, vehicles, and coastal sky instead of dropping into matte black in shadow.
 * - `PHASES` balances outdoor `venice_sunset` HDRI IBL intensity (never `environments.neutral`), golden-hour
 *   raking sun, glowing shopfronts, sodium streetlamps, harbour festoons, and beacons with crisp `threshold >= 1.1`
 *   HDR bloom so sunlit stucco walls stay rich and sculpted while emissives and reflections pop cleanly.
 * - Live post-processing brings GTAO cleanly to `<= 1.15` (`1.05`, down from `2.0`) and balances exposure.
 */
import type { AuraApp } from "@aura3d/engine";
import { WET } from "../../../examples/drift-and-deliver-port/wet";
import { PHASES, type PhaseRow } from "../../../examples/drift-and-deliver-port/phases";

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
interface LiveAppRegistry { readonly all?: () => readonly AuraApp[] }

function patchDriftVisualTables(): void {
  const wet = WET as unknown as Record<"asphalt" | "puddle" | "pavement" | "block", number>;
  wet.asphalt = 0.28;
  wet.puddle = 0.06;
  wet.pavement = 0.76;
  wet.block = 0.8;

  const phases = PHASES as Mutable<PhaseRow>[];
  const golden = phases[0];
  if (golden) {
    Object.assign(golden, {
      sun: { azimuthDeg: 36, elevationDeg: 11, color: "#ffbd78", intensity: 3.6 },
      key: { azimuthDeg: -58, elevationDeg: 38, color: "#ffe0b8", intensity: 3.5 },
      hemisphere: { sky: "#76b2ea", ground: "#4a5668", intensity: 0.44 },
      environmentIntensity: 0.74,
      fog: { color: "#9eb4d2", density: 0.00014, near: 260, far: 680, maxOpacity: 0.14 },
      sky: { horizon: "#f59d68", mid: "#447ec8", top: "#153d8c", glow: "#ffbe7a", clouds: 0.4, stars: 0 },
      grade: { contrast: 1.14, saturation: 1.26, vibrance: 0.34, temperature: 0.05 },
      bloom: { intensity: 0.62, threshold: 1.18 },
      vignette: 0.18,
      windows: 0.42,
      litFraction: 0.24,
      lamps: 0.58,
      shopfronts: 0.52,
      beacon: 2.6,
      glitter: 0.75,
      festoon: 0.78
    });
  }

  const sunset = phases[1];
  if (sunset) {
    Object.assign(sunset, {
      environmentIntensity: 0.68,
      hemisphere: { sky: "#7e9cd4", ground: "#485064", intensity: 0.4 },
      grade: { contrast: 1.14, saturation: 1.26, vibrance: 0.34, temperature: 0.06 },
      bloom: { intensity: 0.72, threshold: 1.12 },
      vignette: 0.2,
      windows: 0.72,
      litFraction: 0.32,
      lamps: 0.78,
      shopfronts: 0.62,
      beacon: 2.8,
      festoon: 0.88
    });
  }

  const bluehour = phases[2];
  if (bluehour) {
    Object.assign(bluehour, {
      key: { azimuthDeg: 216, elevationDeg: 38, color: "#a8beff", intensity: 1.25 },
      hemisphere: { sky: "#566ca0", ground: "#283044", intensity: 0.42 },
      environmentIntensity: 0.56,
      grade: { contrast: 1.12, saturation: 1.18, vibrance: 0.3, temperature: -0.06 },
      bloom: { intensity: 0.88, threshold: 1.02 },
      vignette: 0.24,
      windows: 1.45,
      litFraction: 0.46,
      lamps: 1,
      shopfronts: 1,
      beacon: 3.0,
      festoon: 1
    });
  }
}

function applyPostTuning(app: AuraApp): void {
  try {
    app.post?.setEffect("ambientOcclusion", { intensity: 1.05, radius: 0.52 });
  } catch {
    /* route without AO */
  }
  try {
    app.post?.setEffect("colorGrade", { exposure: 1.02 });
  } catch {
    /* route without colorGrade */
  }
}

function watchLiveApp(): void {
  if (typeof window === "undefined") return;
  const tuned = new WeakSet<AuraApp>();
  let ticks = 0;
  const step = (): void => {
    const registry = (globalThis as { __AURA3D_LIVE_APPS__?: LiveAppRegistry }).__AURA3D_LIVE_APPS__;
    const app = registry?.all?.()[0];
    if (app && !tuned.has(app)) {
      tuned.add(app);
      void app.ready().then(() => applyPostTuning(app));
      return;
    }
    if (++ticks < 240) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

patchDriftVisualTables();
watchLiveApp();
