import type { AuraApp, shadows } from "@aura3d/engine";

/**
 * Adds a `shadows.vsm()` node to a running app and returns its remover. A node built with `enabled: false` is left out, so
 * a game can keep the switch in the builder's options. (`vsm.postPass` only copies the frame: the renderer draws the
 * shadow from the node.)
 */
export function mountVsm(app: AuraApp, vsm: ReturnType<typeof shadows.vsm>): (() => void) | undefined {
  const node = vsm.toJSON();
  if ((node as { readonly enabled?: boolean }).enabled === false || !app.nodes.add) return undefined;
  const handle = app.nodes.add(node);
  return () => { app.nodes.remove?.(handle.id); };
}

/** `?vsm=1` on a showcase page turns its virtual shadow map on. */
export function vsmRequested(): boolean {
  return typeof location !== "undefined" && new URLSearchParams(location.search).get("vsm") === "1";
}
