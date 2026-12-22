import { describe, expect, it } from "vitest";
import { LegacySpecRig } from "../../../packages/engine/src/agent-api/camera/rigs/fromSpec";
import type { AuraCameraRigContext } from "../../../packages/engine/src/contracts/camera";

describe("camera spec roll", () => {
  it("reaches the presented pose (it was dropped, so an authored roll never showed)", () => {
    const context = { time: 0, subject: () => undefined } as unknown as AuraCameraRigContext;
    expect(new LegacySpecRig({ mode: "perspective", position: [0, 1, 5], target: [0, 1, 0], roll: 0.35 }).update(context).roll).toBe(0.35);
    expect(new LegacySpecRig({ mode: "perspective" }).update(context).roll).toBe(0);
  });
});
