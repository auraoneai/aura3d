import { expect, it, vi } from "vitest";
import { mountWorkerHelper } from "../../../packages/engine/src/agent-api/nodes/liveHelpers.js";

const debugLoaded = vi.hoisted(() => vi.fn());
vi.mock("@aura3d/debug/helpers", async original => {
  debugLoaded();
  return original();
});

it("loads the worker helper entry without pulling optional debug geometry into the worker graph", () => {
  expect(mountWorkerHelper).toBeTypeOf("function");
  expect(debugLoaded).not.toHaveBeenCalled();
});
