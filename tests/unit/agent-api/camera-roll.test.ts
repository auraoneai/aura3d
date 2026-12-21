/** Row 30: `camera.roll` was recorded but never drawn. It now rolls `up` on every view-matrix path. */
import { describe, expect, it } from "vitest";
import { camera, primitives, scene } from "@aura3d/engine";
import { cameraUpWithRoll } from "../../../packages/engine/src/agent-api/compiler/camera";
import { createViewProjection } from "../../../packages/engine/src/agent-api/sceneMath";
import type { AuraSceneSnapshot } from "../../../packages/engine/src/agent-api/nodes/types";

const snap = (roll?: number): AuraSceneSnapshot =>
  scene().add(primitives.box({ name: "probe" })).camera(camera.perspective({ position: [0, 1, 5], target: [0, 1, 0], ...(roll === undefined ? {} : { roll }) })).toJSON();

describe("camera.roll", () => {
  it("the camera builders keep roll on the spec", () => {
    expect(camera.perspective({ roll: 0.3 }).roll).toBe(0.3);
    expect(camera.orthographic({ roll: -0.2 }).roll).toBe(-0.2);
    expect(camera.perspective({}).roll).toBeUndefined();
  });

  it("roll 0 / unset is byte-identical to no roll", () => {
    expect(Array.from(createViewProjection(snap(0), 1.5, 0))).toEqual(Array.from(createViewProjection(snap(), 1.5, 0)));
    const up = [0, 1, 0] as const;
    expect(cameraUpWithRoll(up, [0, 0, 5], [0, 0, 0], 0)).toBe(up);
    expect(cameraUpWithRoll(up, [0, 0, 5], [0, 0, 0], undefined)).toBe(up);
  });

  it("rolls the view: a point right of the target moves up/down in clip space by sin(roll)", () => {
    const project = (roll: number, p: readonly [number, number, number]) => {
      const m = createViewProjection(snap(roll), 1, 0);
      const x = m[0]! * p[0] + m[4]! * p[1] + m[8]! * p[2] + m[12]!;
      const y = m[1]! * p[0] + m[5]! * p[1] + m[9]! * p[2] + m[13]!;
      const w = m[3]! * p[0] + m[7]! * p[1] + m[11]! * p[2] + m[15]!;
      return [x / w, y / w] as const;
    };
    const [x0, y0] = project(0, [1, 1, 0]);
    expect(y0).toBeCloseTo(0, 6);
    const [x1, y1] = project(Math.PI / 6, [1, 1, 0]);
    expect(Math.hypot(x1, y1)).toBeCloseTo(Math.abs(x0), 5);
    expect(Math.abs(y1)).toBeCloseTo(Math.abs(x0) * 0.5, 5);
  });

  it("rotates up about the view axis and stays orthogonal to it", () => {
    const up = cameraUpWithRoll([0, 1, 0], [0, 0, 5], [0, 0, 0], Math.PI / 2);
    expect(Math.hypot(...up)).toBeCloseTo(1, 6);
    expect(Math.abs(up[0])).toBeCloseTo(1, 6);
    expect(up[1]).toBeCloseTo(0, 6);
    expect(up[2]).toBeCloseTo(0, 6);
  });
});
