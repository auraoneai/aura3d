import { describe, expect, it } from "vitest";
import { emitPort } from "../../../packages/aura3d-cli/src/migrate-three/ports.animation";

describe("animation constructor migration", () => {
  it("passes the mixer root in the binding options and preserves group argument order", () => {
    expect(emitPort("AnimationMixer", "actor")).toBe("new AnimationMixer(undefined, { root: actor })");
    expect(emitPort("AnimationObjectGroup", "")).toBe("new AnimationObjectGroup()");
    expect(emitPort("AnimationObjectGroup", "b, a")).toBe("new AnimationObjectGroup(b, a)");
  });

  it("declines ambiguous roots, duplicate members and side effects", () => {
    for (const args of ["", "actor, other", "undefined", "null", "getObject()", "actor.root", "...items", ")(root"]) {
      expect(emitPort("AnimationMixer", args)).toBeNull();
    }
    for (const args of ["a, a", "a, ...items", "null", "a, b()", "a,,b"]) {
      expect(emitPort("AnimationObjectGroup", args)).toBeNull();
    }
    expect(emitPort("AnimationUtils", "")).toBeNull();
  });

  it("preserves Float32 times and rejects non-scalar or unsupported track shapes", () => {
    expect(emitPort("KeyframeTrack", '".x", [0, 0.1], [1, -2], THREE.InterpolateDiscrete'))
      .toBe(`NumberKeyframeTrack(".x", [0,${Math.fround(0.1)}], [1,-2], "step")`);
    for (const args of [
      '".x", [0, 1], [1, 2, 3, 4]', '".x", [1, 1.00000001], [1, 2]',
      '".x", [0, 1], [1, 2], THREE.InterpolateSmooth', '".x", [0], [compute()]'
    ]) expect(emitPort("KeyframeTrack", args)).toBeNull();
  });
});
