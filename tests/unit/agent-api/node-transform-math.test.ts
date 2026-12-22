import { describe, expect, it } from "vitest";
import * as math from "../../../packages/engine/src/agent-api/nodeTransformMath";
import {
  composeWorldMatrixWithLookAt, decomposeMatrix, eulerToQuaternion, localMatrixOf, lookAtWorldQuaternion, multiplyMat4Into
} from "../../../packages/engine/src/agent-api/sceneGraphCore";
import type { AuraEulerOrder } from "../../../packages/engine/src/contracts/sceneGraph";

// The startup bundle's compact math must give what the mounted registry computes, or a handle would answer differently
// before and after the mount.
const ORDERS: readonly AuraEulerOrder[] = ["XYZ", "YXZ", "ZXY", "ZYX", "YZX", "XZY"];
let seed = 7;
const random = (scale: number): number => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 * 2 - 1) * scale; };
const vec = (scale: number): [number, number, number] => [random(scale), random(scale), random(scale)];
const close = (a: ArrayLike<number>, b: ArrayLike<number>, tolerance = 2e-5): void => {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i += 1) expect(Math.abs(a[i]! - b[i]!), `[${i}] ${a[i]} vs ${b[i]}`).toBeLessThan(tolerance);
};
const closeRotation = (a: readonly number[], b: readonly number[]): void => {
  expect(Math.abs(a.reduce((sum, v, i) => sum + v * b[i]!, 0))).toBeCloseTo(1, 5);
};

describe("startup transform math matches the scene graph", () => {
  it("composes local matrices with pivots, every Euler order and quaternions", () => {
    for (let i = 0; i < 120; i += 1) {
      const rotationOrder = ORDERS[i % 6]!, position = vec(5), pivot = vec(2), rotation = vec(3), scale = vec(3);
      const quaternion = i % 3 === 0 ? eulerToQuaternion(vec(3), "XYZ") : undefined;
      const spec = { position, pivot, rotation, scale, rotationOrder, ...(quaternion ? { quaternion } : {}) };
      const out = math.composeMat4(new Float32Array(16), position, math.rotationColumns(rotation, rotationOrder, quaternion), scale, pivot);
      close(out, localMatrixOf(spec, new Float32Array(16)));
    }
  });

  it("multiplies, inverts and decomposes affine matrices, mirrored ones included", () => {
    for (let i = 0; i < 60; i += 1) {
      const a = localMatrixOf({ position: vec(4), rotation: vec(3), scale: vec(3) }, new Float32Array(16));
      const b = localMatrixOf({ position: vec(4), rotation: vec(3), scale: 0.5 + Math.abs(random(2)) }, new Float32Array(16));
      const expected = new Float32Array(16);
      multiplyMat4Into(expected, a, b);
      close(math.multiplyMat4(new Float32Array(16), a, b), expected);
      const inverse = math.invertAffine(b)!;
      close(Float64Array.from(math.multiplyMat4(math.identityMat4(), b, inverse) as number[]), math.identityMat4() as number[], 1e-4);
      const mine = math.decomposeMat4(b), core = decomposeMatrix(b);
      close(mine.position, core.position);
      close(mine.scale, core.scale);
      closeRotation(math.quaternionOfColumns(mine.rotation), core.quaternion);
      const mirrored = localMatrixOf({ rotation: vec(3), scale: [-1.5, 2, 0.75] }, new Float32Array(16));
      close(math.decomposeMat4(mirrored).scale, decomposeMatrix(mirrored).scale);
      closeRotation(math.quaternionOfColumns(math.decomposeMat4(mirrored).rotation), decomposeMatrix(mirrored).quaternion);
    }
    expect(math.invertAffine(localMatrixOf({ scale: [1, 0, 1] }, new Float32Array(16)))).toBeUndefined();
  });

  it("round-trips Euler angles in every order, at gimbal lock too", () => {
    for (let i = 0; i < 120; i += 1) {
      const order = ORDERS[i % 6]!, euler = vec(3);
      if (i % 4 === 0) euler["XYZ".indexOf(order[1]!)] = (i % 8 === 0 ? 1 : -1) * Math.PI / 2;
      const columns = math.rotationColumns(euler, order), again = math.rotationColumns(math.eulerOfColumns(columns, order), order);
      close(again.flat(), columns.flat(), 1e-6);
    }
  });

  it("aims like the scene graph's lookAt", () => {
    for (let i = 0; i < 40; i += 1) {
      const eye = vec(5), target = vec(5), position = vec(5);
      closeRotation(math.quaternionOfColumns(math.lookAtColumns(eye, target)), lookAtWorldQuaternion(eye, target));
      close(
        math.composeMat4(new Float32Array(16), position, math.lookAtColumns(position, target), [1, 2, 1], [0, 0, 0]),
        composeWorldMatrixWithLookAt(null, { position, lookAt: target, scale: [1, 2, 1] }, new Float32Array(16))
      );
    }
  });
});
