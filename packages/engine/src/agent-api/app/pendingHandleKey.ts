/**
 * A runtime node handle the facade returned before the boot (`app.nodes.require(id)` on a cold app) answers this key
 * with the core handle it was bound to at mount, so internals keyed by core handles (scene queries) resolve it.
 */
export const PENDING_RUNTIME_HANDLE_LIVE = Symbol.for("aura3d.pendingRuntimeHandle.live");
