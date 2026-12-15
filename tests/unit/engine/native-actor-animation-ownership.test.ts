import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import "../../../packages/engine/src/lanes/prd06";
import {
  actorBindMatrixFor, bindActorAnimationContext, collectPrd06AnimationDiagnostics,
  createActorAnimationContext, createPrd06ActorAnimationApi, disposeActorAnimationContext
} from "../../../packages/engine/src/agent-api/app/actorAnimationHandle";
import type { AuraApp, AuraRuntimeNodeHandle } from "../../../packages/engine/src/agent-api/nodes/types";
import { resolveQrFlags } from "../../../packages/engine/src/contracts/flags";
import { createTypedGLBActor, type TypedGLBActor } from "../../../packages/engine/src/production-runtime/TypedGLBActor";
import { setTypedGLBActorQrFlags } from "../../../packages/engine/src/production-runtime/actor/extensions";

it("publishes skinned actor tracks, clips and bind matrices only to the owning app across duplicate IDs", async () => {
  const bytes = readFileSync("fixtures/three-compat/assets/corpus/cesium-man.glb");
  vi.stubGlobal("fetch", async () => new Response(new Uint8Array(bytes)));
  const flags = resolveQrFlags({});
  function owner() {
    const context = createActorAnimationContext(flags);
    const runtimeOwner = {};
    const app = {} as AuraApp;
    bindActorAnimationContext(runtimeOwner, context);
    bindActorAnimationContext(app, context);
    setTypedGLBActorQrFlags(flags, runtimeOwner);
    const api = createPrd06ActorAnimationApi({ id: "hero", kind: "model" } as AuraRuntimeNodeHandle, app);
    return { app, runtimeOwner, context, api };
  }
  const a = owner();
  const b = owner();
  const actors = new Set<TypedGLBActor>();
  async function load(runtimeOwner: object, name: string) {
    const actor = await createTypedGLBActor({
      id: "hero", runtimeOwner, width: 64, height: 64, shareTextures: false,
      asset: { url: `https://assets.invalid/owned-${name}.glb`, type: "model", format: "glb" }
    });
    actors.add(actor);
    actor.crossFadeTo(actor.snapshot().clips[0]!, 0);
    actor.advance(0.1);
    return actor;
  }
  try {
    const pending = a.api.resolveAnimationClips();
    const first = await load(a.runtimeOwner, "first");
    expect(a.api.animationState()?.tracksApplied).toBeGreaterThan(0);
    expect((await pending).length).toBeGreaterThan(0);
    const joint = first.animation.skeletonJointNames()[0]!;
    expect(actorBindMatrixFor("hero", joint, a.app)).toHaveLength(16);
    expect(actorBindMatrixFor("hero", joint, b.app)).toBeNull();
    expect(collectPrd06AnimationDiagnostics().actors).toEqual([]);
    await load(b.runtimeOwner, "second");
    first.dispose();
    actors.delete(first);
    expect(collectPrd06AnimationDiagnostics(a.app).actors).toEqual([]);
    expect(collectPrd06AnimationDiagnostics(b.app).actors[0]?.tracksApplied).toBeGreaterThan(0);
    expect(b.api.animationState()?.tracksApplied).toBeGreaterThan(0);
    expect(actorBindMatrixFor("hero", joint, b.app)).toHaveLength(16);
  } finally {
    for (const actor of actors) actor.dispose();
    disposeActorAnimationContext(a.context);
    disposeActorAnimationContext(b.context);
    vi.unstubAllGlobals();
  }
});
