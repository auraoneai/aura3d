import { expect, it } from "vitest";
import { lookAtMat4, multiplyMat4, perspectiveMat4 } from "@aura3d/scene";
import { rasterCustomCamera } from "../../../packages/rendering/src/forward/customCamera";

const view = lookAtMat4([0, 1.5, 4.4], [0, 0.7, -0.2], [0, 1, 0]);
const projection = perspectiveMat4(Math.PI / 4, 16 / 9, 0.12, 120);
const jittered = Float32Array.from(projection);
jittered[8]! -= 0.0007;
jittered[9]! += 0.0012;

it("custom shaders rasterise with the frame's jittered projection", () => {
  const camera = { shaderViewMatrix: view, shaderProjectionMatrix: projection };
  const out = rasterCustomCamera(camera, projection, jittered)!;
  expect(out.viewMatrix).toBe(view);
  expect(out.projectionMatrix).toBe(jittered);
  // A surface 0.5 mm above another keeps winning the depth test when both use this projection.
  const depth = (matrix: ArrayLike<number>, y: number) => {
    const m = multiplyMat4(Array.from(matrix) as never, view), p = [0.2, y, 0.1, 1];
    const row = (r: number) => p.reduce((sum, value, c) => sum + m[c * 4 + r]! * value, 0);
    return row(2) / row(3);
  };
  expect(depth(out.projectionMatrix!, 0)).toBeLessThan(depth(jittered, -0.0005));
});

it("keeps the plain projection without jitter and an authored shader projection that differs from the frame", () => {
  expect(rasterCustomCamera({ shaderViewMatrix: view, shaderProjectionMatrix: projection }, projection, projection)!.projectionMatrix).toBe(projection);
  const own = perspectiveMat4(1, 1, 0.05, 100);
  expect(rasterCustomCamera({ shaderProjectionMatrix: own }, projection, jittered)!.projectionMatrix).toBe(own);
  expect(rasterCustomCamera({}, projection, jittered)).toBeUndefined();
  expect(rasterCustomCamera(undefined, projection, jittered)).toBeUndefined();
});
