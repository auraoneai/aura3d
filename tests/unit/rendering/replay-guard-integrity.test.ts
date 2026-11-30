import { afterEach, describe, expect, it } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import { forwardDrawProvidersSafe } from "../../../packages/rendering/src/ForwardPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { Texture } from "../../../packages/rendering/src/Texture";
import { makeShaderFeatureReplayGuard } from "../../../packages/rendering/src/program/ShaderFeatureReplayGuard";
import type { ShaderFeature, ShaderHookPoint } from "../../../packages/rendering/src/contracts/program";

/**
 * The draw-provider proof inspects the built-in prototypes on every forward pass. Parity step 3 rewrote that inspection
 * as plain loops over key and descriptor lists captured once (it allocated about 33 KB per steady cube frame through
 * closures, key lists and descriptor objects). These cases pin the behaviour the rewrite must keep: every kind of change
 * to a guarded prototype is still seen on the very next check, and an untouched one still passes.
 */
// The proof only ever passes for the engine's own immutable flags; no lane feature is active here.
const FLAGS = createTrustedQrFlags({ A3D_QR_CORE: true });
const restores: (() => void)[] = [];
afterEach(() => { while (restores.length > 0) restores.pop()!(); });

function withDescriptor(target: object, key: string | symbol, descriptor: PropertyDescriptor): void {
  const before = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, descriptor);
  restores.push(() => { if (before) Object.defineProperty(target, key, before); else delete (target as Record<string | symbol, unknown>)[key]; });
}

describe("draw-provider proof: prototype integrity", () => {
  it("passes on untouched built-ins, repeatedly", () => {
    expect(forwardDrawProvidersSafe(FLAGS)).toBe(true);
    expect(forwardDrawProvidersSafe(FLAGS)).toBe(true);
    expect(forwardDrawProvidersSafe(FLAGS, true)).toBe(true);
  });

  it("sees a replaced method", () => {
    const original = Object.getOwnPropertyDescriptor(PBRMaterial.prototype, "programFeatures")
      ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(PBRMaterial.prototype) as object, "programFeatures");
    const owner = Object.getOwnPropertyDescriptor(PBRMaterial.prototype, "programFeatures") ? PBRMaterial.prototype : Object.getPrototypeOf(PBRMaterial.prototype) as object;
    expect(original).toBeDefined();
    withDescriptor(owner, "programFeatures", { ...original!, value: function patched(this: unknown, ...args: unknown[]) { return (original!.value as (...a: unknown[]) => unknown).apply(this, args); } });
    expect(forwardDrawProvidersSafe(FLAGS)).toBe(false);
    restores.pop()!();
    expect(forwardDrawProvidersSafe(FLAGS)).toBe(true);
  });

  it("sees an added own property (the key count changes)", () => {
    withDescriptor(Geometry.prototype, "s03AddedMethod", { value: () => undefined, writable: true, enumerable: false, configurable: true });
    expect(forwardDrawProvidersSafe(FLAGS)).toBe(false);
    restores.pop()!();
    expect(forwardDrawProvidersSafe(FLAGS)).toBe(true);
  });

  it("sees a changed descriptor attribute and a replaced getter", () => {
    const names = Reflect.ownKeys(Texture.prototype).filter((key) => key !== "constructor");
    const method = names.find((key) => typeof Object.getOwnPropertyDescriptor(Texture.prototype, key)!.value === "function")!;
    const methodDescriptor = Object.getOwnPropertyDescriptor(Texture.prototype, method)!;
    withDescriptor(Texture.prototype, method, { ...methodDescriptor, enumerable: !methodDescriptor.enumerable });
    expect(forwardDrawProvidersSafe(FLAGS)).toBe(false);
    restores.pop()!();
    expect(forwardDrawProvidersSafe(FLAGS)).toBe(true);
    const getter = names.find((key) => typeof Object.getOwnPropertyDescriptor(Texture.prototype, key)!.get === "function");
    if (getter !== undefined) {
      const getterDescriptor = Object.getOwnPropertyDescriptor(Texture.prototype, getter)!;
      withDescriptor(Texture.prototype, getter, { ...getterDescriptor, get() { return (getterDescriptor.get as () => unknown).call(this); } });
      expect(forwardDrawProvidersSafe(FLAGS)).toBe(false);
      restores.pop()!();
      expect(forwardDrawProvidersSafe(FLAGS)).toBe(true);
    }
  });

  it("sees a changed parent prototype", () => {
    const parent = Object.getPrototypeOf(PBRMaterial.prototype) as object;
    Object.setPrototypeOf(PBRMaterial.prototype, Object.create(parent) as object);
    restores.push(() => { Object.setPrototypeOf(PBRMaterial.prototype, parent); });
    expect(forwardDrawProvidersSafe(FLAGS)).toBe(false);
    restores.pop()!();
    expect(forwardDrawProvidersSafe(FLAGS)).toBe(true);
  });
});

describe("shader feature replay guard", () => {
  const feature = (): ShaderFeature => ({
    id: "s03.test", owner: "prd01", flag: "A3D_QR_CORE", chunks: ["// s03 chunk"], hooks: ["fragment:end"],
    select: () => true, defines: () => ({})
  });

  it("accepts the captured feature and rejects any other object", () => {
    const original = feature();
    const guard = makeShaderFeatureReplayGuard([original]);
    expect(guard(original)).toBe(true);
    expect(guard(original)).toBe(true);
    expect(guard(feature())).toBe(false);
  });

  it("rejects a feature whose property, chunk table or hook table changed after capture", () => {
    const changedValue = feature();
    const guardValue = makeShaderFeatureReplayGuard([changedValue]);
    (changedValue as unknown as { id: string }).id = "s03.other";
    expect(guardValue(changedValue)).toBe(false);

    const addedKey = feature();
    const guardKey = makeShaderFeatureReplayGuard([addedKey]);
    (addedKey as unknown as Record<string, unknown>).bindUniforms = () => undefined;
    expect(guardKey(addedKey)).toBe(false);

    const hooked = feature();
    const guardHook = makeShaderFeatureReplayGuard([hooked]);
    (hooked.hooks as ShaderHookPoint[]).push("fragment:fog");
    expect(guardHook(hooked)).toBe(false);

    const rechunked = feature();
    const guardChunk = makeShaderFeatureReplayGuard([rechunked]);
    (rechunked.chunks as string[])[0] = "// replaced chunk";
    expect(guardChunk(rechunked)).toBe(false);

    const accessor = feature();
    const guardAccessor = makeShaderFeatureReplayGuard([accessor]);
    Object.defineProperty(accessor, "id", { get: () => "s03.test", configurable: true, enumerable: true });
    expect(guardAccessor(accessor)).toBe(false);

    const reparented = feature();
    const guardParent = makeShaderFeatureReplayGuard([reparented]);
    Object.setPrototypeOf(reparented, { extra: true });
    expect(guardParent(reparented)).toBe(false);
  });
});
