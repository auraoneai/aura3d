/**
 * The report `app.diagnostics()` returns. The plain counters (backend, frame rate, draw calls, size, errors) are read
 * when it is taken; the renderer report, the scene evidence and the registered sections are computed when first read
 * (`lazyReport.ts`), because together they walk the scene, the device and every material.
 */
import { formatShaderFailure, getShaderFailures } from "@aura3d/rendering";
import { diagnosticsSectionsAll } from "../../contracts/diagnostics.js";
import type { AuraApp, AuraDiagnostics, AuraRendererDiagnosticReport } from "../nodes/types.js";
import type { MutableDiagnostics } from "../diagnostics.js";
import { readRootDiagnosticSnapshot } from "../RootRuntimeSupport.js";
import { sanitizeDiagnosticValue } from "../sanitizeDiagnostics.js";
import type { LazyReports } from "./lazyReport.js";

export interface AppDiagnosticsSource {
  readonly app: AuraApp;
  readonly reports: LazyReports;
  readonly state: MutableDiagnostics;
  readonly shaderFailures: Parameters<typeof getShaderFailures>[0];
  readonly disposed: () => boolean;
  readonly busy: () => boolean;
  /** A renderer is mounted and running. */
  readonly outputReady: () => boolean;
  readonly readRenderer: () => (() => AuraRendererDiagnosticReport | undefined) | undefined;
}

const isLightWarning = (warning: string): boolean =>
  warning.includes("LIGHT_MODULATION_UNSUPPORTED:") || warning.includes("PHOTOMETRIC_PROFILE_UNSUPPORTED:") ||
  warning.includes("PROJECTED_SPOT_UNSUPPORTED:") || warning.includes("PROJECTED_SPOT_LOAD_FAILED:");

export function createAppDiagnosticsReport(source: AppDiagnosticsSource): AuraDiagnostics {
  const { app, state } = source;
  interface Observed { readonly renderer: AuraRendererDiagnosticReport; readonly lightWarnings: readonly string[]; readonly outputUnavailable: boolean }
  let observed: Observed | undefined;
  const observe = (): Observed => {
    if (observed) return observed;
    const disposed = source.disposed(), busy = source.busy();
    const renderer = readRootDiagnosticSnapshot(state.renderer, source.readRenderer(), disposed, busy);
    state.renderer = renderer;
    return observed = {
      renderer,
      // Taken from the completed renderer report before the rest of that
      // report consumes its independent sanitization budget.
      lightWarnings: renderer.warnings.filter(isLightWarning),
      // The rest of the report intentionally keeps the last completed frame
      // while busy or disposed. Canvas color and borrowed capture availability are live values.
      outputUnavailable: disposed || busy || !source.outputReady()
    };
  };
  const failures = getShaderFailures(source.shaderFailures);
  const mount = state.rendererMount;
  const labels = state.labels, labelTelemetry = state.labelTelemetry, textBuckets = state.textBuckets;
  const assets = [...state.assets], warnings = [...state.warnings];

  const errors = sanitizeDiagnosticValue(failures.length > 0 ? [...state.errors, ...failures.map(formatShaderFailure)] : state.errors);
  const visualDefaults = state.visualDefaults, triangles = state.triangles, textureBytes = state.textureBytes;
  const report = { backend: state.backend, fps: state.fps, drawCalls: state.drawCalls, renderSize: [...state.renderSize] } as unknown as AuraDiagnostics;
  // In the order of the eager report; each section has its own sanitizer budget, so a large scene or evidence report
  // cannot suppress later warnings or errors.
  const lazy: Record<string, () => unknown> = {
    assets: () => sanitizeDiagnosticValue(assets),
    evidence: () => sanitizeDiagnosticValue(state.evidence),
    renderer: () => rendererSection(observe()),
    ...(state.renderPath ? { renderPath: () => sanitizeDiagnosticValue(state.renderPath) } : {}),
    ...(visualDefaults ? { visualDefaults: () => sanitizeDiagnosticValue(visualDefaults) } : {}),
    // Spread so the live `debug.validationErrors` getter is read (the sanitizer skips accessors).
    ...(mount ? { rendererMount: () => sanitizeDiagnosticValue({ ...mount, ...(mount.debug ? { debug: { ...mount.debug } } : {}), ...(mount.msaa ? { msaa: { ...mount.msaa } } : {}) }) } : {}),
    warnings: () => {
      const { lightWarnings } = observe();
      return sanitizeDiagnosticValue(lightWarnings.length ? [...new Set([...lightWarnings, ...warnings])] : warnings);
    },
    errors: () => errors,
    ...(failures.length > 0 ? { shaderFailures: () => sanitizeDiagnosticValue(failures) } : {}),
    ...(labels ? { labels: () => sanitizeDiagnosticValue(labels) } : {}),
    ...(labelTelemetry ? { labelTelemetry: () => sanitizeDiagnosticValue(labelTelemetry) } : {}),
    ...(textBuckets ? { textBuckets: () => sanitizeDiagnosticValue(textBuckets) } : {}),
    ...(triangles !== undefined ? { triangles: () => triangles } : {}),
    ...(textureBytes !== undefined ? { textureBytes: () => textureBytes } : {})
  };
  for (const section of diagnosticsSectionsAll()) {
    const collect = (): unknown => {
      const { renderer, outputUnavailable } = observe();
      const collected = sanitizeDiagnosticValue(section.collect(app, outputUnavailable || renderer.backendSelection?.deviceLost ? undefined : renderer));
      // A queued async step can be busy before the device has a frame token.
      // Do not let the output section expose its prior canvas/pass as current
      // when the main renderer report has already masked that observation.
      return section.id === "prd01.output" && outputUnavailable && collected && typeof collected === "object" && !Array.isArray(collected)
        ? { ...collected, configured: null, effective: null, applied: (collected as Record<string, unknown>).applied === null ? null : {},
            colorSpace: { active: "unknown" }, toneMapping: null, exposure: null, dithering: null, targetFormat: null, degraded: null }
        : collected;
    };
    lazy[section.key] = collect;
    if (section.id === "look" && section.owner === "prd13") {
      let look: { readonly value: unknown } | undefined;
      lazy[section.key] = lazy.lookDiagnostics = () => (look ??= { value: collect() }).value;
    }
  }
  source.reports.define(report, lazy);
  return report;
}

function rendererSection({ renderer, lightWarnings, outputUnavailable }: {
  readonly renderer: AuraRendererDiagnosticReport; readonly lightWarnings: readonly string[]; readonly outputUnavailable: boolean;
}): unknown {
  let section = sanitizeDiagnosticValue(renderer) as AuraRendererDiagnosticReport;
  if (!section || typeof section !== "object") return section;
  // Runtime warnings and pass diagnostics can consume the renderer budget
  // before the asynchronous HDRI state, so that part has its own.
  if ("environment" in renderer) section = { ...section, environment: sanitizeDiagnosticValue(renderer.environment) as AuraRendererDiagnosticReport["environment"] };
  // Independently sanitize both copies, retaining their view/frame detail
  // without bypassing the normal text, size or redaction limits.
  if (lightWarnings.length) section = {
    ...section,
    warnings: sanitizeDiagnosticValue(renderer.warnings) as readonly string[],
    runtime: section.runtime && typeof section.runtime === "object"
      ? { ...section.runtime, warnings: sanitizeDiagnosticValue(renderer.runtime.warnings) as readonly string[] } : section.runtime
  };
  if (outputUnavailable) section = {
    ...section, outputColorSpace: "unknown" as const, ...(section.frameCapture ? { frameCapture: "unavailable" as const } : {})
  };
  return section;
}
