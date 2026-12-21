import { describe, expect, expectTypeOf, it } from "vitest";
import type {
  AuraFrameCallback as EngineFrameCallback,
  AuraFrameInfo as EngineFrameInfo,
  AuraTimelineSpec as EngineTimelineSpec
} from "../../../packages/engine/src/agent-api/nodes/types";
import type { AuraFrameCallback, AuraFrameInfo, AuraTimelineSpec } from "../../../packages/react/src";

// @aura3d/react re-uses the engine's frame/timeline types (derived from the
// root-exported AuraApp / AuraSceneBuilder) instead of keeping drifting copies.
describe("@aura3d/react engine type aliases", () => {
  it("are the engine types", () => {
    expectTypeOf<AuraFrameInfo>().toEqualTypeOf<EngineFrameInfo>();
    expectTypeOf<AuraFrameCallback>().toEqualTypeOf<EngineFrameCallback>();
    expectTypeOf<AuraTimelineSpec>().toEqualTypeOf<EngineTimelineSpec>();
    const timeline: AuraTimelineSpec = { mode: "loop", seconds: 4 };
    expect(timeline.mode).toBe("loop");
  });
});
