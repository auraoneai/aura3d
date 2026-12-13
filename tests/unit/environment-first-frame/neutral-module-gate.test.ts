import { afterEach, expect, it, vi } from "vitest";
import { defaultProbeLoader } from "../../../packages/rendering/src/environment/EnvironmentCache.js";
import {
  armFirstFrameGate,
  notifyFirstFramePresented,
  resetFirstFrameGateForTests,
} from "../../../packages/rendering/src/environment/FirstFrameGate.js";

const { moduleEvaluated, loadEmbeddedNeutralProbe } = vi.hoisted(() => ({
  moduleEvaluated: vi.fn(),
  loadEmbeddedNeutralProbe: vi.fn(),
}));
vi.mock("../../../packages/rendering/src/environment/neutralEmbeddedLoader.js", () => {
  moduleEvaluated();
  return { loadEmbeddedNeutralProbe };
});

afterEach(resetFirstFrameGateForTests);

it("does not evaluate the baked neutral loader before the first frame", async () => {
  const factory = (() => { throw new Error("unused"); }) as never;
  armFirstFrameGate();
  const pending = defaultProbeLoader(factory)({ preset: "neutral", tier: "high" });
  await vi.dynamicImportSettled();
  expect(moduleEvaluated).not.toHaveBeenCalled();
  notifyFirstFramePresented();
  await pending;
  expect(moduleEvaluated).toHaveBeenCalledOnce();
  expect(loadEmbeddedNeutralProbe).toHaveBeenCalledOnce();
});
