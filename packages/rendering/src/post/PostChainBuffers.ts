/**
 * Saved outputs and target sizes of custom post passes that form a chain.
 *
 * A pass with `saveAs` keeps its output under a name; a later pass of the same anchor lists that name in `reads` and
 * samples it. A pass with `swap: false` writes its output without replacing the chain's current colour. Together
 * they give an app the explicit read and write buffers of a composer: a side buffer to write, and any number of
 * earlier results to read.
 *
 * `owner` is whatever lives exactly as long as one run of an anchor's passes (the scratch scope on WebGL2, the frame
 * record on WebGPU), so saved outputs never leak into another frame or view.
 */

import type { PostPassDescriptor } from "../contracts/post";

interface ChainState<T> {
  readonly saved: Map<string, T>;
  base: { readonly width: number; readonly height: number } | null;
}

const chains = new WeakMap<object, ChainState<unknown>>();

function chainState<T>(owner: object): ChainState<T> {
  let state = chains.get(owner) as ChainState<T> | undefined;
  if (!state) {
    state = { saved: new Map(), base: null };
    chains.set(owner, state as ChainState<unknown>);
  }
  return state;
}

/**
 * The saved outputs of the passes run so far under `owner`.
 */
export function savedPostBuffers<T>(owner: object): Map<string, T> {
  return chainState<T>(owner).saved;
}

/** Smallest and largest `scale` a pass may ask for. */
export const POST_PASS_SCALE_RANGE = [0.0625, 1] as const;

/**
 * Size of a pass's target: the frame size (the size of the first input seen under `owner`) times the pass's
 * `scale`, never below one pixel. A pass without a scale returns to the frame size even when its input is smaller.
 */
export function postPassTargetSize(owner: object, inputWidth: number, inputHeight: number, scale: number | undefined): { readonly width: number; readonly height: number } {
  const state = chainState(owner);
  state.base ??= { width: inputWidth, height: inputHeight };
  const factor = typeof scale === "number" && Number.isFinite(scale) ? Math.min(POST_PASS_SCALE_RANGE[1], Math.max(POST_PASS_SCALE_RANGE[0], scale)) : 1;
  return { width: Math.max(1, Math.round(state.base.width * factor)), height: Math.max(1, Math.round(state.base.height * factor)) };
}

/** Diagnostic reason recorded when a pass reads a saved output that no earlier pass wrote this frame. */
export const postBufferSkipReason = (passId: string, buffer: string): string => `POSTPROCESS_INPUT_UNAVAILABLE:${passId}:buffer:${buffer}`;

/**
 * The saved outputs a pass reads, as `[sampler uniform, saved output]` pairs, or the name of the first one that is
 * missing.
 */
export function resolvePostPassReads<T>(pass: Pick<PostPassDescriptor, "reads" | "source">, saved: ReadonlyMap<string, T>): { readonly buffers: readonly (readonly [string, T])[]; readonly source?: T } | { readonly missing: string } {
  const buffers: (readonly [string, T])[] = [];
  if (pass.source !== undefined) {
    const source = saved.get(pass.source);
    if (source === undefined) return { missing: pass.source };
    for (const [uniform, name] of Object.entries(pass.reads ?? {})) {
      const buffer = saved.get(name);
      if (buffer === undefined) return { missing: name };
      buffers.push([uniform, buffer]);
    }
    return { buffers, source };
  }
  for (const [uniform, name] of Object.entries(pass.reads ?? {})) {
    const buffer = saved.get(name);
    if (buffer === undefined) return { missing: name };
    buffers.push([uniform, buffer]);
  }
  return { buffers };
}

/**
 * The names a pass saves its output under (`saveAs` may be one name or several).
 */
export function postPassSaveNames(pass: Pick<PostPassDescriptor, "saveAs">): readonly string[] {
  return pass.saveAs === undefined ? [] : typeof pass.saveAs === "string" ? [pass.saveAs] : pass.saveAs;
}

/** Every saved-output name a pass depends on (`source` and `reads`), for clearing stale diagnostics. */
export function postPassReadNames(pass: Pick<PostPassDescriptor, "reads" | "source">): readonly string[] {
  return [...(pass.source !== undefined ? [pass.source] : []), ...Object.values(pass.reads ?? {})];
}
