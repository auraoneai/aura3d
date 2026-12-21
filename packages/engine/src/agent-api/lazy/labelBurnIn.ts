/**
 * Lazy entry for capture label burn-in. Mounting (or `setScene` to) a scene with label nodes starts
 * {@link loadLabelBurnIn} and `app.ready()` awaits it, so the synchronous
 * `app.screenshot({ includeLabels: true })` finds the module ready after `await app.ready()`;
 * scenes without labels never load it.
 */
import type { ProjectedLabel } from "../WorldLabelRenderer.js";

export type LabelBurnInModule = typeof import("../LabelBurnIn.js");

let loaded: LabelBurnInModule | undefined;
let loading: Promise<LabelBurnInModule> | undefined;

export function loadLabelBurnIn(): Promise<LabelBurnInModule> {
  if (loaded) return Promise.resolve(loaded);
  loading ??= import("../LabelBurnIn.js").then((mod) => (loaded = mod), (error: unknown) => {
    loading = undefined;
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
 * When nothing is visible it returns a stand-in that draws nothing, so a label-free scene never depends on
 * the module (callers return the plain readback in that case). Throws `LABEL_BURN_IN_NOT_READY` when labels are visible but the module has not arrived
 * (only reachable when a scene change introduced labels and the caller did not await `app.ready()` again):
 * returning an image without them would silently drop what the caller asked for.
 */
export function requireLabelBurnIn(labels: readonly ProjectedLabel[] | undefined, api: string): LabelBurnInModule {
  if (loaded) return loaded;
  if (!labels?.some((label) => label.visible)) {
    // Nothing to draw yet; keep loading so the next capture with labels can draw them.
    prefetchLabelBurnIn();
    return EMPTY_BURN_IN;
  }
  prefetchLabelBurnIn();
  throw new Error(`LABEL_BURN_IN_NOT_READY: ${api}({ includeLabels: true }) ran before the label burn-in module loaded. Await app.screenshotAsync({ includeLabels: true }), or call it again after a frame.`);
}

/** Stand-in used only when no label is visible: draws nothing and returns transparent overlays. */
const EMPTY_BURN_IN = {
  frameCaptureLabels: (width: number, height: number) => ({ width, height, scaleX: 1, scaleY: 1, instructions: [], pixels: new Uint8ClampedArray(width * height * 4) }),
  screenshotWithLabels: () => { throw new Error("LABEL_BURN_IN_INTERNAL: empty burn-in cannot compose"); }
} as unknown as LabelBurnInModule;
