import { describe, expect, it } from "vitest";
import { projectedSpotDerivedScale } from "../../../packages/rendering/src/lighting/ProjectedSpotBindings";
import { PROJECTED_SPOT_GLSL } from "../../../packages/rendering/src/lighting/ProjectedSpotShader";

describe("R187-229 projected spot derived FOV, aspect and clipping", () => {
  it("keeps the authored scale at focus 1 and aspect 1", () => {
    expect(projectedSpotDerivedScale(Math.PI / 6, [1, 1])).toEqual([1, 1]);
  });

  it("narrows the image to focus * angle: the image edge lands at tan(angle * focus)", () => {
    const angle = Math.PI / 5, focus = 0.5;
    const [su, sv] = projectedSpotDerivedScale(angle, [1, 1], 1, focus)!;
    // Shader: u = 0.5 + q * scale with q = x / (2 tan(angle) z). The edge u = 1 is at x / z = tan(angle * focus).
    const edge = Math.tan(angle * focus) / (2 * Math.tan(angle));
    expect(0.5 + edge * su).toBeCloseTo(1, 6);
    expect(0.5 + edge * sv).toBeCloseTo(1, 6);
  });

  it("divides U by the aspect so a 2:1 image spans twice the width", () => {
    const [su, sv] = projectedSpotDerivedScale(Math.PI / 6, [1, 1], 2, 1)!;
    expect(su).toBeCloseTo(0.5, 6);
    expect(sv).toBe(1);
  });

  it("rejects non-positive aspect and focus outside (0, 1]", () => {
    expect(projectedSpotDerivedScale(0.5, [1, 1], 0, 1)).toBeUndefined();
    expect(projectedSpotDerivedScale(0.5, [1, 1], 1, 0)).toBeUndefined();
    expect(projectedSpotDerivedScale(0.5, [1, 1], 1, 1.5)).toBeUndefined();
  });

  it("clips the projection to [near, far] along the spot axis in the shader", () => {
    expect(PROJECTED_SPOT_GLSL).toContain("axial >= u_projectedSpotClip.x && axial <= u_projectedSpotClip.y");
  });
});
