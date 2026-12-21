/**
 * Lazy entry for capture label burn-in. A frame loop that mounts a label layer (mount, `setScene`, remounts) awaits
 * {@link loadLabelBurnIn} before it creates the layer, so a visible label always implies the module is loaded and the
 * synchronous `app.screenshot({ includeLabels: true })` / `getFrameCapture(frame, { includeLabels: true })` never wait
 * on it. Scenes without labels never load it.
 */
import type { ProjectedLabel } from "../WorldLabelRenderer.js";

export type LabelBurnInModule = typeof import("../LabelBurnIn.js");

let loaded: LabelBurnInModule | undefined;
let loading: Promise<LabelBurnInModule> | undefined;
/** The most recent load failure (cleared by a later successful load); reported by synchronous captures. */
let lastFailure: unknown;

export function loadLabelBurnIn(): Promise<LabelBurnInModule> {
  if (loaded) return Promise.resolve(loaded);
  loading ??= import("../LabelBurnIn.js").then((mod) => {
    lastFailure = undefined;
    return (loaded = mod);
  }, (error: unknown) => {
    loading = undefined;
    lastFailure = error;
    throw error;
  });
  return loading;
}

/** Start loading without waiting; failures surface on the next {@link loadLabelBurnIn}. */
export function prefetchLabelBurnIn(): void {
  loadLabelBurnIn().catch(() => undefined);
}

/** The module if it has finished loading, for synchronous capture paths. */
export function labelBurnInIfLoaded(): LabelBurnInModule | undefined {
  return loaded;
}

/**
 * The loaded module for a synchronous capture that asked for labels.
 *
 * When nothing is visible it returns a stand-in that draws nothing, so a label-free scene never depends on the module.
 * Visible labels come only from a label layer, and the frame loop loads this module before it creates one, so with
 * labels visible the module is loaded. The one exception is a failed chunk load (network or CSP error), which throws
 * `LABEL_BURN_IN_UNAVAILABLE` with the load error as `cause` rather than returning an image without the labels the
 * caller asked for; the load is retried, so a later capture can succeed. Anything else is an engine bug and throws
 * `LABEL_BURN_IN_INTERNAL`.
 */
export function requireLabelBurnIn(labels: readonly ProjectedLabel[] | undefined, api: string): LabelBurnInModule {
  if (loaded) return loaded;
  if (!labels?.some((label) => label.visible)) return EMPTY_BURN_IN;
  const failure = lastFailure;
  prefetchLabelBurnIn();
  if (failure !== undefined) {
    throw new Error(`LABEL_BURN_IN_UNAVAILABLE: ${api}({ includeLabels: true }) needs the label burn-in module, which failed to load (${failure instanceof Error ? failure.message : String(failure)}); it is retrying. Use await app.screenshotAsync({ includeLabels: true }) to wait for it.`, { cause: failure });
  }
  throw new Error(`LABEL_BURN_IN_INTERNAL: ${api}({ includeLabels: true }) found visible labels before the burn-in module loaded; the label layer should not exist yet.`);
}

/** Stand-in used only when no label is visible: draws nothing and returns transparent overlays. */
const EMPTY_BURN_IN = {
  frameCaptureLabels: (width: number, height: number) => ({ width, height, scaleX: 1, scaleY: 1, instructions: [], pixels: new Uint8ClampedArray(width * height * 4) }),
  screenshotWithLabels: () => { throw new Error("LABEL_BURN_IN_INTERNAL: empty burn-in cannot compose"); }
} as unknown as LabelBurnInModule;
