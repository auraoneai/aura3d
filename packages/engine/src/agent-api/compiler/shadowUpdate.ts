/**
 * `app.lighting.setShadowAutoUpdate` / `requestShadowUpdate` state, per app (keyed by its runtime node registry, like
 * the runtime environment state). The frame's render source carries it to the shadow bridge as
 * `shadow.prd02ShadowUpdate` (`@aura3d/rendering` `ShadowUpdatePolicy.ts`).
 */

interface RuntimeShadowUpdateState {
  autoUpdate: boolean;
  version: number;
}

const states = new WeakMap<object, RuntimeShadowUpdateState>();

/** Turns per-frame shadow map updates on or off for the app that owns `owner`. Turning them off keeps the next rendered maps. */
export function setRuntimeShadowAutoUpdate(owner: object, enabled: boolean): void {
  if (typeof enabled !== "boolean") throw new TypeError(`setShadowAutoUpdate expects a boolean, got ${String(enabled)}.`);
  const state = states.get(owner);
  if (state) {
    // Leaving and re-entering the frozen mode starts from a fresh render.
    if (state.autoUpdate !== enabled) state.version += 1;
    state.autoUpdate = enabled;
  } else {
    states.set(owner, { autoUpdate: enabled, version: 0 });
  }
}

/** Asks for one shadow map redraw on the next frame; has no visible effect while updates are automatic. */
export function requestRuntimeShadowUpdate(owner: object): void {
  const state = states.get(owner);
  if (state) state.version += 1;
  else states.set(owner, { autoUpdate: true, version: 1 });
}

/** Seeds the mode from `createAuraApp({ lighting: { shadowAutoUpdate } })` unless the app already set one at runtime. */
export function seedRuntimeShadowAutoUpdate(owner: object, enabled: boolean | undefined): void {
  if (enabled === undefined || states.has(owner)) return;
  setRuntimeShadowAutoUpdate(owner, enabled);
}

/** The request the frame's render source carries, or undefined while updates are automatic (the default). */
export function runtimeShadowUpdateRequest(owner: object | null | undefined): { readonly autoUpdate: false; readonly version: number } | undefined {
  const state = owner ? states.get(owner) : undefined;
  return state && !state.autoUpdate ? { autoUpdate: false, version: state.version } : undefined;
}
