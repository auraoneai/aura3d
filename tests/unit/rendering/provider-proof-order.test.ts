import { afterEach, describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { createTrustedQrFlags, type QrFlags } from "../../../packages/rendering/src/contracts/core";
import { forwardDrawProvidersSafe, registerForwardDrawHook } from "../../../packages/rendering/src/ForwardPass";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { Material } from "../../../packages/rendering/src/Material";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";
import { Texture } from "../../../packages/rendering/src/Texture";
import { potentiallyActiveShaderFeatures, registerShaderFeature, type ShaderFeature } from "../../../packages/rendering/src/contracts/program";
import { potentiallyActiveMaterialLobes, registerMaterialLobe, type MaterialLobe } from "../../../packages/rendering/src/contracts/materialLobes";

/**
 * The draw-provider proof runs twice per forward pass. Parity step 3b asks its cheap conditions first, so a proof that a
 * registered feature already vetoes no longer reads the descriptors of the 15 built-in prototypes (about 25 KB of
 * descriptor objects per steady cube frame), and the registry hands out one frozen list of possibly active entries per
 * flag identity until a registration changes. These cases pin what must not change: the answer, and the call on which a
 * tampered prototype, a changed feature set, a changed lobe set or a draw hook is noticed.
 */
const CORE = createTrustedQrFlags({ A3D_QR_CORE: true });
const VETO_FLAG = "A3D_QR_S03B_VETO" as const;
const WITH_VETO_FLAG = createTrustedQrFlags({ A3D_QR_CORE: true, [VETO_FLAG]: true });
const GUARDED: readonly object[] = [Material.prototype, PBRMaterial.prototype, Geometry.prototype, Texture.prototype];

const restores: (() => void)[] = [];
afterEach(() => {
  while (restores.length > 0) restores.pop()!();
  vi.restoreAllMocks();
});

let serial = 0;
/** A feature no built-in guard knows: it vetoes the proof for any flags that turn its flag on. */
function unknownFeature(): ShaderFeature {
  serial += 1;
  return { id: `s03b.veto.${serial}`, owner: "prd01", flag: VETO_FLAG, chunks: [], hooks: [], select: () => undefined, defines: () => ({}) };
}

/** How many descriptors of the guarded built-in prototypes one proof reads. */
function guardedDescriptorReads(flags: QrFlags): { safe: boolean; reads: number } {
  const spy = vi.spyOn(Object, "getOwnPropertyDescriptor");
  const safe = forwardDrawProvidersSafe(flags);
  const reads = spy.mock.calls.filter(([target]) => GUARDED.includes(target as object)).length;
  spy.mockRestore();
  return { safe, reads };
}

describe("draw-provider proof: cheap conditions first", () => {
  it("reads the built-in prototypes when nothing else vetoes, and passes", () => {
    const proof = guardedDescriptorReads(CORE);
    expect(proof.safe).toBe(true);
    expect(proof.reads).toBeGreaterThan(20);
  });

  it("answers no without reading a prototype when a registered feature vetoes", () => {
    restores.push(registerShaderFeature(unknownFeature()));
    const vetoed = guardedDescriptorReads(WITH_VETO_FLAG);
    expect(vetoed.safe).toBe(false);
    expect(vetoed.reads).toBe(0);
    // The same registry with the feature's flag off: nothing vetoes, so the prototypes are read again on this call.
    const open = guardedDescriptorReads(CORE);
    expect(open.safe).toBe(true);
    expect(open.reads).toBeGreaterThan(20);
  });

  it("notices a prototype tampered with during a vetoed stretch on the first call that is not vetoed", () => {
    const unregister = registerShaderFeature(unknownFeature());
    restores.push(unregister);
    expect(forwardDrawProvidersSafe(WITH_VETO_FLAG)).toBe(false);
    Object.defineProperty(Geometry.prototype, "s03bAdded", { value: () => undefined, writable: true, enumerable: false, configurable: true });
    restores.push(() => { delete (Geometry.prototype as unknown as Record<string, unknown>).s03bAdded; });
    expect(forwardDrawProvidersSafe(WITH_VETO_FLAG)).toBe(false);
    restores.splice(restores.indexOf(unregister), 1);
    unregister();
    // No veto is left, and the tampered prototype alone fails the proof on this very call.
    expect(forwardDrawProvidersSafe(WITH_VETO_FLAG)).toBe(false);
    expect(forwardDrawProvidersSafe(CORE)).toBe(false);
    restores.pop()!();
    expect(forwardDrawProvidersSafe(WITH_VETO_FLAG)).toBe(true);
    expect(forwardDrawProvidersSafe(CORE)).toBe(true);
  });

  it("notices a tampered prototype on the next call after a passing one", () => {
    expect(forwardDrawProvidersSafe(CORE)).toBe(true);
    const original = Object.getOwnPropertyDescriptor(Texture.prototype, "constructor")!;
    Object.defineProperty(Texture.prototype, "constructor", { ...original, enumerable: !original.enumerable });
    restores.push(() => { Object.defineProperty(Texture.prototype, "constructor", original); });
    expect(forwardDrawProvidersSafe(CORE)).toBe(false);
    restores.pop()!();
    expect(forwardDrawProvidersSafe(CORE)).toBe(true);
  });

  it("notices a feature registered after a passing call on the next call, and its removal on the one after", () => {
    expect(forwardDrawProvidersSafe(WITH_VETO_FLAG)).toBe(true);
    const unregister = registerShaderFeature(unknownFeature());
    restores.push(unregister);
    expect(forwardDrawProvidersSafe(WITH_VETO_FLAG)).toBe(false);
    expect(forwardDrawProvidersSafe(WITH_VETO_FLAG, true)).toBe(false);
    // Flags that leave the feature's flag off never select it.
    expect(forwardDrawProvidersSafe(CORE)).toBe(true);
    restores.pop()!();
    expect(forwardDrawProvidersSafe(WITH_VETO_FLAG)).toBe(true);
  });

  it("notices a material lobe registered after a passing call", () => {
    expect(forwardDrawProvidersSafe(WITH_VETO_FLAG)).toBe(true);
    const lobe = { id: "s03b.lobe", owner: "prd04", flag: VETO_FLAG } as unknown as MaterialLobe;
    restores.push(registerMaterialLobe(lobe));
    expect(forwardDrawProvidersSafe(WITH_VETO_FLAG)).toBe(false);
    restores.pop()!();
    expect(forwardDrawProvidersSafe(WITH_VETO_FLAG)).toBe(true);
  });

  it("notices a draw hook and untrusted flags", () => {
    restores.push(registerForwardDrawHook({ id: "s03b.hook", bind: () => undefined }));
    expect(forwardDrawProvidersSafe(CORE)).toBe(false);
    restores.pop()!();
    expect(forwardDrawProvidersSafe(CORE)).toBe(true);
    const untrusted: QrFlags = { values: { A3D_QR_CORE: true }, on: (name) => name === "A3D_QR_CORE" };
    expect(forwardDrawProvidersSafe(untrusted)).toBe(false);
  });
});

describe("registry: possibly active entries", () => {
  it("returns one frozen list per trusted flag identity until a registration changes", () => {
    const first = potentiallyActiveShaderFeatures(WITH_VETO_FLAG);
    expect(Object.isFrozen(first)).toBe(true);
    expect(potentiallyActiveShaderFeatures(WITH_VETO_FLAG)).toBe(first);
    const feature = unknownFeature();
    const unregister = registerShaderFeature(feature);
    restores.push(unregister);
    const second = potentiallyActiveShaderFeatures(WITH_VETO_FLAG);
    expect(second).not.toBe(first);
    expect(second).toContain(feature);
    expect(first).not.toContain(feature);
    expect(potentiallyActiveShaderFeatures(WITH_VETO_FLAG)).toBe(second);
    // A flag identity that leaves the feature's flag off has its own list.
    expect(potentiallyActiveShaderFeatures(CORE)).not.toContain(feature);
    restores.pop()!();
    const third = potentiallyActiveShaderFeatures(WITH_VETO_FLAG);
    expect(third).not.toBe(second);
    expect(third).not.toContain(feature);
  });

  it("keeps separate lists per registry and gives untrusted flags every entry, uncached", () => {
    const lobe = { id: "s03b.lobe.list", owner: "prd04", flag: VETO_FLAG } as unknown as MaterialLobe;
    const before = potentiallyActiveMaterialLobes(WITH_VETO_FLAG);
    restores.push(registerMaterialLobe(lobe));
    expect(potentiallyActiveMaterialLobes(WITH_VETO_FLAG)).toContain(lobe);
    expect(before).not.toContain(lobe);
    expect(potentiallyActiveShaderFeatures(WITH_VETO_FLAG)).not.toContain(lobe);
    const untrusted: QrFlags = { values: {}, on: () => false };
    const all = potentiallyActiveMaterialLobes(untrusted);
    expect(all).toContain(lobe);
    expect(potentiallyActiveMaterialLobes(untrusted)).not.toBe(all);
  });
});
