/**
 * three.js r187 parity (s11): a callback for shader failures (three's `renderer.debug.onShaderError`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearShaderFailures, createShaderFailureStore, getShaderFailures, onShaderFailure, reportShaderFailure, type ShaderFailureRecord } from "../../../packages/rendering/src";

const fail = (key: string, store?: ReturnType<typeof createShaderFailureStore>, log = "ERROR: 0:3: 'q' : undeclared identifier") => reportShaderFailure(
  { code: "SHADER_COMPILE_FAILED", details: { stage: "fragment", log } },
  { name: `material ${key}`, shaderKey: key },
  { vertex: "void main(){}", fragment: "void main(){\n  float a = 1.0;\n  q = a;\n}" },
  "skip",
  "The item is skipped; every other draw continues.",
  ...(store ? [store] : [])
);

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { clearShaderFailures(); vi.restoreAllMocks(); });

describe("onShaderFailure", () => {
  it("calls back once per distinct shader and stage, with the record the diagnostics hold", () => {
    const seen: ShaderFailureRecord[] = [];
    const stop = onShaderFailure((failure) => seen.push(failure));
    fail("shader-a");
    fail("shader-a"); // the same failure again: counted, not announced twice
    fail("shader-b");
    expect(seen.map((failure) => [failure.code, failure.material, failure.stage])).toEqual([
      ["CUSTOM_SHADER_COMPILE_FAILED", "material shader-a", "fragment"],
      ["CUSTOM_SHADER_COMPILE_FAILED", "material shader-b", "fragment"]
    ]);
    expect(seen[0]).toBe(getShaderFailures()[0]);
    expect(seen[0]!.count).toBe(2);
    expect(seen[0]!.locations[0]).toMatchObject({ line: 3, message: "'q' : undeclared identifier" });
    stop();
    fail("shader-c");
    expect(seen).toHaveLength(2);
  });

  it("keeps the frame and the other callbacks going when a callback throws", () => {
    const seen: string[] = [];
    onShaderFailure(() => { throw new Error("observer bug"); });
    const stop = onShaderFailure((failure) => seen.push(failure.shaderKey));
    expect(() => fail("shader-d")).not.toThrow();
    expect(seen).toEqual(["shader-d"]);
    stop();
  });

  it("lets a callback unsubscribe itself while failures are being announced", () => {
    const seen: string[] = [];
    const stopFirst = onShaderFailure((failure) => { seen.push(`first:${failure.shaderKey}`); stopFirst(); });
    const stopSecond = onShaderFailure((failure) => seen.push(`second:${failure.shaderKey}`));
    fail("shader-e");
    fail("shader-f");
    expect(seen).toEqual(["first:shader-e", "second:shader-e", "second:shader-f"]);
    stopSecond();
  });

  it("keeps each app's failures in its own store", () => {
    const appA = createShaderFailureStore(), appB = createShaderFailureStore();
    const seenA: string[] = [], seenB: string[] = [], seenGlobal: string[] = [];
    onShaderFailure((failure) => seenA.push(failure.shaderKey), appA);
    onShaderFailure((failure) => seenB.push(failure.shaderKey), appB);
    const stop = onShaderFailure((failure) => seenGlobal.push(failure.shaderKey));
    fail("in-a", appA);
    fail("in-b", appB);
    expect([seenA, seenB, seenGlobal]).toEqual([["in-a"], ["in-b"], []]);
    stop();
  });

  it("delivers sanitized text: a credential in a driver log never reaches the callback", () => {
    let received: ShaderFailureRecord | undefined;
    const stop = onShaderFailure((failure) => { received = failure; });
    fail("shader-g", undefined, "ERROR: 0:3: fetch https://user:secret@example.com/a.glsl?token=abc123 failed");
    expect(received!.log).not.toContain("secret");
    expect(received!.log).not.toContain("abc123");
    stop();
  });
});

describe("announceShaderFailure (a failure recorded in the shared store reaches the owning app's callbacks)", () => {
  it("announces once per shader and stage, without recording in the app's store or changing its mode", async () => {
    const { announceShaderFailure } = await import("../../../packages/rendering/src/ShaderFailures");
    const appStore = createShaderFailureStore();
    const seen: string[] = [];
    onShaderFailure((failure) => seen.push(failure.shaderKey), appStore);
    const record = fail("shared-a"); // recorded in the shared store, as the forward pass does
    announceShaderFailure(record, appStore);
    announceShaderFailure(record, appStore);
    announceShaderFailure(fail("shared-b"), appStore);
    expect(seen).toEqual(["shared-a", "shared-b"]);
    // Existing readers are untouched: the record is still in the shared store and not in the app's.
    expect(getShaderFailures().map((failure) => failure.shaderKey)).toEqual(["shared-a", "shared-b"]);
    expect(getShaderFailures(appStore)).toEqual([]);
    expect(appStore.mode).toBeUndefined();
  });

  it("does nothing for a store with no callbacks, and does not repeat what the store recorded itself", async () => {
    const { announceShaderFailure } = await import("../../../packages/rendering/src/ShaderFailures");
    const quiet = createShaderFailureStore();
    announceShaderFailure(fail("shared-c"), quiet);
    expect(quiet.announced.size).toBe(0);
    const own = createShaderFailureStore();
    const seen: string[] = [];
    onShaderFailure((failure) => seen.push(failure.shaderKey), own);
    const record = fail("own-a", own); // recorded, and announced, by the store itself
    announceShaderFailure(record, own);
    expect(seen).toEqual(["own-a"]);
  });
});
