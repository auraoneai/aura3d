/*
 * T3 (PRD-15 §CCR-15-2) — deferred namespace construction.
 *
 * The agent-api namespace aggregates (`game`, `prefabs`, `material`, ...)
 * mutually embed each other's exports. In the single-file barrel this was
 * harmless; after the leaf split those reads became ESM module-eval reads and
 * every leaf↔leaf cycle is a potential `Cannot access 'X' before
 * initialization` crash in the packed dist. Wrapping an aggregate's literal in
 * `lazyNamespace(() => ({ ... }))` defers evaluation to first property access,
 * by which point every module in the graph has finished initializing. The
 * proxy forwards every introspection trap to the realized object, so reads,
 * enumeration, spread, JSON.stringify, and identity of members are unchanged.
 *
 * This module intentionally imports nothing: it must stay outside the import
 * cycle it exists to break.
 */

type Trap = (realized: object, ...args: never[]) => unknown;
/** Proxy traps, each applied to the realized object in the target's place. */
const forwardTraps = (realize: () => object, ...names: readonly (keyof typeof Reflect & string)[]): ProxyHandler<object> => Object.fromEntries(
  ["get", "has", "set", "deleteProperty", "ownKeys", "getOwnPropertyDescriptor", "getPrototypeOf", ...names]
    .map((name) => [name, (_target: object, ...args: never[]) => (Reflect as unknown as Record<string, Trap>)[name]!(realize(), ...args)])
);

export function lazyNamespace<T extends object>(init: () => T): T {
  let cached: T | undefined;
  return new Proxy({}, forwardTraps(() => (cached ??= init()), "setPrototypeOf", "isExtensible", "preventExtensions", "defineProperty")) as T;
}

/** Same as lazyNamespace for callable values (e.g. `Object.assign(fn, {...})`). */
export function lazyCallable<T extends object>(init: () => T): T {
  let cached: T | undefined;
  const realize = () => (cached ??= init());
  const callableTarget = function (this: unknown) {
    return Reflect.apply(realize() as never, this, []);
  };
  return new Proxy<object>(callableTarget, {
    ...forwardTraps(realize),
    apply: (_target, thisArg, args) => Reflect.apply(realize() as never, thisArg, args),
    construct: (_target, args, newTarget) => Reflect.construct(realize() as never, args, newTarget)
  }) as T;
}
