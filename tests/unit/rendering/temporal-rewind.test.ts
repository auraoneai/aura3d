import { describe, expect, it } from "vitest";
import { VelocityHistory } from "../../../packages/rendering/src/forward/Velocity";
import { Geometry } from "../../../packages/rendering/src/Geometry";
import { PBRMaterial } from "../../../packages/rendering/src/PBRMaterial";

const at = (x: number): Float32Array => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]);
const key = {};
const geometry = Geometry.box(), material = new PBRMaterial();

describe("redrawing the last frame", () => {
  it("keeps its object motion, camera pair and jitter index; an advanced frame does not rewind", () => {
    const history = new VelocityHistory();
    const draw = (frame: number, x: number, camera: number) => {
      const matrices = history.prepare(at(camera), [0, 0], frame);
      history.prepareItem({ geometry, material, modelMatrix: at(x), temporalObjectKey: key } as never);
      const coverage = history.coverage;
      return { previousCamera: matrices.previous[12], moving: coverage.moving, withHistory: coverage.movingWithHistory };
    };
    draw(1, 0, 0); history.commit(1);
    const live = draw(2, 1, 5); const jitter = history.jitter(64, 64); history.commit(2);
    expect(live).toEqual({ previousCamera: 0, moving: 1, withHistory: 1 });

    // Without a rewind the redraw compares the frame with itself: no motion.
    expect(history.rewind()).toBe(true);
    expect(history.rewind()).toBe(false);
    expect(draw(3, 1, 5)).toEqual(live);
    expect(history.jitter(64, 64)).toEqual(jitter);
    history.commit(3);
    expect(draw(4, 1, 5)).toEqual({ previousCamera: 5, moving: 0, withHistory: 0 });
    expect(history.rewind()).toBe(false);
  });
});
