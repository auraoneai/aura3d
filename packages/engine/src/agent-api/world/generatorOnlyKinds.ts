// Builders whose result is a command result, not a scene node: the world director
// commands act when called (on `world.director()` or the controller passed), so
// `scene().add(...)` and `group(...)` reject their descriptors (marked here) with an
// actionable error instead of the compiler silently dropping them. Every visual
// `world.*`, `weather.*` and `effects.*` builder is an addable scene node.

import { AURA_GENERATOR_ONLY } from "../nodes/generatorOnly.js";

const GENERATOR_ONLY_KINDS: Readonly<Record<string, string>> = {
  // Commands: they act on `world.director()` (or the controller passed) when called; the returned record is a result.
  "aura-world-snapshot": "world.snapshot(...) captures a checkpoint when called and returns its record (a command result)",
  "aura-world-restore": "world.restore(...) restores a checkpoint when called and returns its record (a command result)",
  "aura-world-reset-deformations": "world.resetDeformations(...) runs the reset when called and returns its report (a command result)",
  "aura-world-layers": "world.layers(...) changes the enabled layers when called (a command result; tag nodes `layer:<name>` and call world.director().attach(app))",
  "aura-camera-takes": "camera.takes(...) registers takes when called and returns the registry (activate with world.director().activateTake(name))"
};

/** The explanation for a generator-only kind, or `undefined` when the kind can be a scene node. */
export function generatorOnlyKindMessage(kind: unknown): string | undefined {
  return typeof kind === "string" && Object.prototype.hasOwnProperty.call(GENERATOR_ONLY_KINDS, kind)
    ? GENERATOR_ONLY_KINDS[kind]
    : undefined;
}

/**
 * Mark `descriptor` (in place, non-enumerable) when its kind is generator-only, so `scene().add` and `group`
 * reject it with an explanation. Other kinds are returned untouched.
 */
export function markGeneratorOnly<T extends object>(descriptor: T): T {
  const what = generatorOnlyKindMessage((descriptor as { readonly kind?: unknown }).kind);
  if (what !== undefined && !Object.prototype.hasOwnProperty.call(descriptor, AURA_GENERATOR_ONLY)) {
    Object.defineProperty(descriptor, AURA_GENERATOR_ONLY, {
      value:
        `${what}; it is not a scene node, so nothing would be drawn. Add the nodes you build from it instead ` +
        "(for example geometry.custom(...) or instances.custom(...) with its geometry and a material).",
      enumerable: false
    });
  }
  return descriptor;
}
