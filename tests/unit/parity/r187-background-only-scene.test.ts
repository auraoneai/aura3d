import { describe, expect, it } from "vitest";
import { countBackgroundContentNodes, countContributorContentNodes, declaresWebGLContent } from "../../../packages/engine/src/agent-api/compiler/observations";
import type { AuraSceneNode } from "../../../packages/engine/src/agent-api/nodes/types";

const node = (value: Record<string, unknown>): AuraSceneNode => value as unknown as AuraSceneNode;

describe("R187-180 background-only scenes use the production renderer", () => {
  it("counts an environment shown as the background, and a sky, as renderable content", () => {
    const backdrop = node({ kind: "environment", id: "env", background: true });
    expect(declaresWebGLContent([backdrop])).toBe(true);
    expect(countBackgroundContentNodes([backdrop, node({ kind: "sky", id: "sky" })])).toBe(2);
    expect(countContributorContentNodes([backdrop])).toBe(1);
  });

  it("does not count lighting-only environments or lights", () => {
    const lighting = node({ kind: "environment", id: "env", background: false });
    expect(declaresWebGLContent([lighting, node({ kind: "light", id: "l" })])).toBe(false);
    expect(countContributorContentNodes([lighting])).toBe(0);
  });
});
