// What the engine entry needs from the GLB actor before the actor module has loaded.
// File: packages/engine/src/production-runtime/actor/TypedGLBActorSeams.ts
//
// `production-runtime/TypedGLBActor.ts` and everything it imports (the glTF loader, the glTF animation
// runtime, `@aura3d/animation`) are fetched with `import()` when an app mounts its first model. The lanes,
// the app core and the public barrel still need a few things synchronously, with or without a model:
//
//  - the `part` member of model node handles, which an app can call before its model has loaded,
//  - the transmission-mode seam exported through `lanes/prd04.ts`,
//  - the drain of actor disposals that `app.dispose()` awaits,
//  - a way for `lanes/prd06.ts` to collect the raw render items of an actor that has loaded.
//
// They live here, in a module that imports no loader code, so that no static import of
// `TypedGLBActor.ts` is left on the path of the engine entry. `TypedGLBActor.ts` re-exports the names it
// used to declare, and hands its two lookups to this module when it is evaluated.

import type { RenderItem } from "@aura3d/rendering";
import { registerNodeHandleExtension } from "../../contracts/runtimeNodes";
import type { TypedGLBActor, TypedGLBActorTransformOptions } from "../TypedGLBActor";

/* ------------------------------------------------- the loaded actor module */

/** The two functions of `TypedGLBActor.ts` that code on the engine entry's static path calls. */
export interface TypedGLBActorModuleLookups {
  /** The live actor created under `id` for an app owner, if any. */
  readonly liveActor: (id: string, owner?: object) => TypedGLBActor | undefined;
  /** The raw render items of an actor, before any actor extension has transformed them. */
  readonly collectRenderItems: (actor: TypedGLBActor, options?: TypedGLBActorTransformOptions) => RenderItem[];
}

let actorModule: TypedGLBActorModuleLookups | undefined;

/** Called once by `TypedGLBActor.ts` when it is evaluated. */
export function provideTypedGLBActorModule(lookups: TypedGLBActorModuleLookups): void {
  actorModule = lookups;
}

/** Resolve an already-loaded actor without placing the glTF loader on the static path. */
export function lookupLoadedTypedGLBActor(id: string, owner?: object): TypedGLBActor | undefined {
  return actorModule?.liveActor(id, owner);
}

/* ------------------------------------------------------------ handle.part */

let partHandleRegistered = false;

/**
 * Registers the C-37 handle member `part` on model nodes. The member resolves the actor per call, so a
 * handle read before the GLB loaded starts answering once it has. Until the actor module itself has
 * loaded no actor can exist, and the member answers `undefined`, as it does for a model that is still
 * loading.
 *
 * Called by `lanes/prd04.ts` when the engine entry loads, and again, without effect, by
 * `TypedGLBActor.ts`.
 */
export function registerTypedGLBActorPartHandle(): void {
  if (partHandleRegistered) return;
  partHandleRegistered = true;
  registerNodeHandleExtension({
    id: "gu47.glb-part",
    owner: "prd05",
    flag: "A3D_QR_COMPILER",
    member: "part",
    appliesTo: ["model"],
    create: (handle, app) => (name: string) => lookupLoadedTypedGLBActor(handle.id, app)?.part?.(name)
  });
}

/* ------------------------------------------------------ transmission mode */

type TypedGLBActorTransmissionMode = "auto" | "env" | "off";
let qrTransmissionMode: TypedGLBActorTransmissionMode | undefined;

/**
 * Lane-04 seam mirroring `setTypedGLBActorQrFlags`: the mode `renderer.transmission`
 * resolves to once lane-15 forwards it into `createTypedGLBActor` (qr-request;
 * `AuraCreateAppRendererOptions.transmission` is declared C-15 but unwired).
 * Tests and lane harnesses set it directly until then.
 */
export function setTypedGLBActorQrTransmissionMode(mode: TypedGLBActorTransmissionMode | undefined): void {
  qrTransmissionMode = mode;
}

export function typedGLBActorQrTransmissionMode(): TypedGLBActorTransmissionMode | undefined {
  return qrTransmissionMode;
}

/* -------------------------------------------------------- actor disposals */

interface ActorDisposalState {
  readonly pending: Set<Promise<void>>;
  readonly failures: unknown[];
}

// Registry-backed loaders may release resources asynchronously. Track their
// completion per app owner without keeping the app or canvas alive globally.
const actorDisposals = new WeakMap<object, ActorDisposalState>();
// Actors created without `runtimeOwner` (direct `createTypedGLBActor` callers)
// share one bucket that no app drain touches, so owned and ownerless teardown
// never wait on each other.
const unownedActorDisposals: ActorDisposalState = { pending: new Set(), failures: [] };

/** Records one asynchronous pipeline teardown so `awaitTypedGLBActorDisposals` waits for it. */
export function trackTypedGLBActorDisposal(owner: object | undefined, pending: Promise<void>): void {
  let state = owner ? actorDisposals.get(owner) : unownedActorDisposals;
  if (!state) {
    state = { pending: new Set(), failures: [] };
    actorDisposals.set(owner!, state);
  }
  const owned = state;
  const observed = pending.catch((error: unknown) => { owned.failures.push(error); });
  owned.pending.add(observed);
  void observed.then(() => { owned.pending.delete(observed); });
}

/**
 * Wait until disposed typed GLB actors have released their registered-format
 * resources (asynchronous native teardown).
 *
 * - `awaitTypedGLBActorDisposals(owner)` drains actors created with that
 *   `runtimeOwner` (an app passes its own owner), without waiting on other apps.
 *   A cleanup failure rejects every later drain of that owner.
 * - `awaitTypedGLBActorDisposals()` drains actors created without a
 *   `runtimeOwner`, and never waits on owned actors. Their cleanup failures are
 *   reported once, by the drain that observes them, then cleared.
 *
 * Both reject with an `AggregateError` ("Native model cleanup failed") when a
 * teardown failed; call it after `actor.dispose()`.
 *
 * @example
 * ```ts
 * import { awaitTypedGLBActorDisposals } from "@aura3d/engine/renderer";
 * import type { TypedGLBActor } from "@aura3d/engine/renderer";
 *
 * async function unloadLevel(actors: readonly TypedGLBActor[]): Promise<void> {
 *   for (const actor of actors) actor.dispose();
 *   await awaitTypedGLBActorDisposals(); // resolves once their native resources are released
 * }
 * ```
 */
export async function awaitTypedGLBActorDisposals(owner?: object): Promise<void> {
  const state = owner === undefined ? unownedActorDisposals : actorDisposals.get(owner);
  if (!state) return;
  while (state.pending.size) await Promise.all([...state.pending]);
  if (!state.failures.length) return;
  const failures = owner === undefined ? state.failures.splice(0) : state.failures;
  throw new AggregateError(failures, "Native model cleanup failed");
}

/* ------------------------------------------------------ raw render items */

/**
 * `collectTypedGLBActorRenderItems` for code that loads before the actor module (`lanes/prd06.ts`).
 * An actor only exists once `TypedGLBActor.ts` has been evaluated, so the lookup is always present for
 * an actor that `createTypedGLBActor` returned. A hand-built actor object in a program that never
 * imported that module is rejected with an error that names the missing import.
 */
export function collectLoadedTypedGLBActorRenderItems(actor: TypedGLBActor, options?: TypedGLBActorTransformOptions): RenderItem[] {
  if (!actorModule) {
    throw new Error("TYPED_GLB_ACTOR_MODULE_NOT_LOADED: import production-runtime/TypedGLBActor before collecting the render items of an actor");
  }
  return actorModule.collectRenderItems(actor, options);
}
