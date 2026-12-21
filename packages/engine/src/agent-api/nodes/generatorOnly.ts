// Guard for generator-only builder results (`world.clouds`, `weather.rain`, ...).
// Those builders mark their descriptor with this symbol (see
// `world/generatorOnlyKinds.ts`); the explanation travels with the descriptor so
// this check stays a few bytes on the minimal `scene()` path.

import { AuraRuntimeError } from "../../contracts/runtimeError.js";

/** Non-enumerable descriptor property holding why the value is not a scene node. */
export const AURA_GENERATOR_ONLY = Symbol.for("aura3d.generatorOnly");

/** Throw `unknown-node-kind` when `node` is a generator-only builder's descriptor. */
export function assertSceneMountable(node: unknown, owner: string): void {
  const reason = node !== null && typeof node === "object" ? (node as Record<symbol, unknown>)[AURA_GENERATOR_ONLY] : undefined;
  if (typeof reason === "string") throw new AuraRuntimeError("unknown-node-kind", `${owner}: ${reason}`);
}
