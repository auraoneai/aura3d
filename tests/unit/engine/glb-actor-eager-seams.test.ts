/**
 * What an app can observe of the GLB actor stack before its first model has loaded, and that the same
 * state is seen through every import path afterwards.
 *
 * The lanes are imported first, on their own, the way the engine entry loads them. The heavy actor module
 * (`production-runtime/TypedGLBActor`) is only imported inside the tests, after the lane-level reads, so
 * the assertions hold whether or not that module was evaluated when the lanes loaded.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { nodeHandleExtensionFor, nodeHandleExtensionsAll } from "../../../packages/engine/src/contracts/runtimeNodes";
import * as prd04 from "../../../packages/engine/src/lanes/prd04";
import * as prd06 from "../../../packages/engine/src/lanes/prd06";
import { setTypedGLBActorQrFlags, typedGLBActorExtensions } from "../../../packages/engine/src/production-runtime/actor/extensions";
import {
  bindActorAnimationContext,
  createActorAnimationContext,
  createPrd06ActorAnimationApi,
  registerPrd06AnimationActor
} from "../../../packages/engine/src/agent-api/app/actorAnimationHandle";
import type { AuraApp, AuraRuntimeNodeHandle } from "../../../packages/engine/src/agent-api/index";
import type { RenderItem } from "../../../packages/rendering/src/contracts/renderItem";

const GLB_BYTES = new Uint8Array(readFileSync("tests/fixtures/gltf-multipart/body-and-four-wheels.glb"));
const nativeFetch = globalThis.fetch;
const ANIMATION_ON = { values: {}, on: (name: string) => name === "A3D_QR_ANIMATION" };

beforeEach(() => {
  globalThis.fetch = (async () => new Response(new Uint8Array(GLB_BYTES), { status: 200 })) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = nativeFetch;
  prd04.setTypedGLBActorQrTransmissionMode(undefined);
  prd06.setPrd06ShaderWarmupCompiler(null);
});

let serial = 0;
async function loadActor(id: string, options: Record<string, unknown> = {}) {
  const { createTypedGLBActor } = await import("../../../packages/engine/src/production-runtime/TypedGLBActor");
  serial += 1;
  return createTypedGLBActor({
    asset: { url: `https://assets.invalid/eager-seams/wheels-${serial}.glb`, type: "model", format: "glb" },
    id,
    width: 64,
    height: 64,
    shareTextures: false,
    ...options
  });
}

describe("GLB actor seams that exist before the first model loads", () => {
  it("registers the model handle members `part`, `materials` and `animation` when the lanes load, in that order", () => {
    const members = nodeHandleExtensionsAll().map((extension) => extension.member);
    expect(members).toEqual(expect.arrayContaining(["part", "materials", "animation"]));
    expect(members.indexOf("part")).toBeLessThan(members.indexOf("materials"));
    expect(members.indexOf("materials")).toBeLessThan(members.indexOf("animation"));
    const part = nodeHandleExtensionFor("part");
    expect(part?.id).toBe("gu47.glb-part");
    expect(part?.owner).toBe("prd05");
    expect(part?.flag).toBe("A3D_QR_COMPILER");
    expect(part?.appliesTo).toEqual(["model"]);
  });

  it("`handle.part(name)` is callable before any model exists and answers undefined", () => {
    const handle = { id: "not-loaded", kind: "model" } as unknown as AuraRuntimeNodeHandle;
    const part = nodeHandleExtensionFor("part")!.create(handle, {} as AuraApp);
    expect(typeof part).toBe("function");
    expect(part("wheelFrontL")).toBeUndefined();
    const appless = nodeHandleExtensionFor("part")!.create(handle, undefined as unknown as AuraApp);
    expect(appless("wheelFrontL")).toBeUndefined();
  });

  it("a `part` member made before the model loaded starts answering once it has, and stops on dispose", async () => {
    const app = {} as AuraApp;
    const runtimeOwner = {};
    const context = createActorAnimationContext();
    bindActorAnimationContext(runtimeOwner, context);
    bindActorAnimationContext(app, context);
    const handle = { id: "early-car", kind: "model" } as unknown as AuraRuntimeNodeHandle;
    const part = nodeHandleExtensionFor("part")!.create(handle, app);
    expect(part("wheelFrontL")).toBeUndefined();

    const actor = await loadActor("early-car", { runtimeOwner });
    expect(part("wheelFrontL")?.name).toBe("wheelFrontL");
    expect(part("wheelFrontL")).toBe(actor.part("wheelFrontL"));
    expect(part("no-such-node")).toBeUndefined();
    actor.dispose();
    expect(part("wheelFrontL")).toBeUndefined();
  });

  it("the transmission mode set through the lane is the one the actor module reads", async () => {
    expect(prd04.typedGLBActorQrTransmissionMode()).toBeUndefined();
    prd04.setTypedGLBActorQrTransmissionMode("off");
    expect(prd04.typedGLBActorQrTransmissionMode()).toBe("off");
    const actorModule = await import("../../../packages/engine/src/production-runtime/TypedGLBActor");
    expect(actorModule.typedGLBActorQrTransmissionMode()).toBe("off");
    actorModule.setTypedGLBActorQrTransmissionMode("env");
    expect(prd04.typedGLBActorQrTransmissionMode()).toBe("env");
  });

  it("the shader warm-up compiler set through the lane is the one the actor animation module uses", async () => {
    const seen: string[][] = [];
    prd06.setPrd06ShaderWarmupCompiler((items) => {
      seen.push(items.map((item) => item.label ?? "?"));
    });
    const animationModule = await import("../../../packages/engine/src/production-runtime/actor/TypedGLBActorAnimation");
    expect(animationModule.prd06ShaderWarmupCompiler()).toBeTypeOf("function");
    const actor = {} as never;
    const skinned = { label: "skinned", geometry: {}, material: {}, skinning: { jointCount: 1, matrices: new Float32Array(16) } } as unknown as RenderItem;
    const plain = { label: "plain", geometry: {}, material: {} } as unknown as RenderItem;
    animationModule.beginPrd06ShaderWarmup(actor, [skinned, plain]);
    expect(seen).toEqual([["skinned"]]);
    animationModule.disposePrd06ShaderWarmup(actor);
    animationModule.setPrd06ShaderWarmupCompiler(null);
    expect(animationModule.prd06ShaderWarmupCompiler()).toBeNull();
  });

  it("`animation.ik.add` and `springBones.add` register synchronously on an actor the lane knows", () => {
    const names = ["upper", "lower", "hand", "tail0", "tail1"];
    const constraints: { readonly bones: readonly number[] }[] = [];
    const runtime = {
      skeletons: () => [{ jointIndicesByName: new Map(names.map((name, index) => [name, [index]] as const)), jointNames: names, boneCount: names.length }],
      addPoseConstraint(entry: { readonly bones: readonly number[] }) {
        constraints.push(entry);
        return () => {
          const index = constraints.indexOf(entry);
          if (index >= 0) constraints.splice(index, 1);
        };
      },
      clearPoseConstraints() {
        constraints.length = 0;
      }
    };
    const actor = { id: "seam-hero", animation: runtime, pipeline: { resources: { scene: { traverse: () => {} } } } } as never;
    const unregister = registerPrd06AnimationActor(actor);
    const api = createPrd06ActorAnimationApi({ kind: "model", id: "seam-hero" } as unknown as AuraRuntimeNodeHandle);

    const removeIk = api.ik.add({ kind: "two-bone", root: "upper", mid: "lower", tip: "hand", target: [0, 0, 1], weight: 0 });
    expect(constraints).toHaveLength(1);
    const removeSpring = api.springBones.add({ chains: [{ bones: ["tail0", "tail1"] }] });
    expect(constraints).toHaveLength(2);
    removeSpring();
    expect(constraints).toHaveLength(1);
    removeIk();
    expect(constraints).toHaveLength(0);
    api.ik.add({ kind: "two-bone", root: "upper", mid: "lower", tip: "hand", target: [0, 0, 1], weight: 0 });
    api.ik.clear();
    expect(constraints).toHaveLength(0);
    unregister();
  });

  it("the animation lane's actor extension runs its load and dispose hooks on a real actor", async () => {
    expect(typedGLBActorExtensions(ANIMATION_ON).map((extension) => extension.id)).toEqual(
      expect.arrayContaining(["prd06.animation", "prd06.velocity-inputs"])
    );
    const runtimeOwner = {};
    setTypedGLBActorQrFlags(ANIMATION_ON as never, runtimeOwner);
    let compiled = 0;
    prd06.setPrd06ShaderWarmupCompiler(() => {
      compiled += 1;
    });
    // The load hook collects the actor's raw render items to start the warm-up; this model has no skin
    // or morph target, so nothing is handed to the compiler and nothing is held back.
    const actor = await loadActor("warm-car", { runtimeOwner });
    expect(compiled).toBe(0);
    const labels = actor.collectRenderItems().map((item) => item.label);
    expect(labels.length).toBeGreaterThan(0);
    expect(labels.every((label) => label?.startsWith("warm-car:"))).toBe(true);
    expect(() => actor.dispose()).not.toThrow();
  });
});
