import { describe, expect, it } from "vitest";
import type { TemporalHistory } from "../../../packages/rendering/src/TemporalHistory";
import type { WebGPUDevice } from "../../../packages/rendering/src/WebGPUDevice";
import { borrowsTaaResult, readsReactiveMotion, withBorrowedTaaResult, withoutReactiveMotion } from "../../../packages/rendering/src/renderer/callOptions";

describe("options of one renderer call", () => {
  it("apply to the instance they were given for, only while it runs, also when it throws", () => {
    const [one, other] = [{}, {}] as TemporalHistory[], [device, second] = [{}, {}] as WebGPUDevice[];
    expect(withoutReactiveMotion(one!, () => [readsReactiveMotion(one!), readsReactiveMotion(other!)])).toEqual([false, true]);
    expect(readsReactiveMotion(one!)).toBe(true);
    expect(withBorrowedTaaResult(device!, () => [borrowsTaaResult(device!), borrowsTaaResult(second!)])).toEqual([true, false]);
    expect(() => withBorrowedTaaResult(device!, () => { throw new Error("lost"); })).toThrow("lost");
    expect(borrowsTaaResult(device!)).toBe(false);
  });
});
