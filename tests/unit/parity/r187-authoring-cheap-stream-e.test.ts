import { expect, it } from "vitest";
import { colorFromKelvin } from "../../../packages/rendering/src/ArchitecturalLighting";
import { debugUVLayout } from "../../../packages/rendering/src/shaders/debug-view.glsl";
import {
  gosperCurve, hilbertCurve2D, hilbertCurve3D, orientPlanarCurve, orientSpatialCurve, randomPointInTriangle
} from "../../../packages/engine/src/agent-api/procedural/spaceFilling";
import { seededRandom } from "../../../packages/math/src/MathUtils";
import { texture } from "../../../packages/engine/src/agent-api/nodes/texture";

it("R187-384 matches the r187 linear Kelvin reference and endpoint clamps", () => {
  // Reference: r187 ColorUtils.setKelvin with LinearSRGB working space.
  for (const [kelvin, expected] of [
    [1000, [1, 0.0576709223, 0]],
    [6500, [1, 0.9920793408, 0.9563375707]],
    [40000, [0.3125127860, 0.4882520843, 1]]
  ] as const) {
    colorFromKelvin(kelvin).forEach((value, index) => expect(Math.abs(value - expected[index]!)).toBeLessThanOrEqual(1e-5));
  }
  expect(colorFromKelvin(-100)).toEqual(colorFromKelvin(1000));
  expect(colorFromKelvin(90000)).toEqual(colorFromKelvin(40000));
});

it("R187-391 maps ordered paths without changing their unit steps and samples inside a triangle", () => {
  const planar = hilbertCurve2D({ order: 2, size: 4 });
  expect(orientPlanarCurve(planar, "xz")).toEqual(planar.map(([x, y]) => [x, 0, y]));
  const gosper = gosperCurve({ order: 2, step: 1 });
  expect(orientPlanarCurve(gosper)).toEqual(gosper.map(([x, y]) => [x, y, 0]));
  const cells = hilbertCurve3D({ order: 2, size: 4 });
  const rotated = orientSpatialCurve(cells, [3, -1, 2]);
  expect(rotated).toEqual(cells.map(([x, y, z]) => [z, -x, y]));
  expect(new Set(rotated.map(point => point.join(","))).size).toBe(64);
  for (const curve of [orientPlanarCurve(planar), orientPlanarCurve(gosper), rotated]) {
    for (let i = 1; i < curve.length; i++) {
      expect(Math.hypot(...curve[i]!.map((v, axis) => v - curve[i - 1]![axis]!))).toBeCloseTo(1, 10);
    }
  }
  seededRandom(23);
  const random = () => seededRandom();
  for (let i = 0; i < 100; i++) {
    const [x, y, z] = randomPointInTriangle([0, 0, 3], [2, 0, 3], [0, 4, 3], random);
    expect(x >= 0 && y >= 0 && x / 2 + y / 4 <= 1).toBe(true);
    expect(z).toBeCloseTo(3, 10);
  }
});

it("R187-404 labels two indexed islands and does not wrap the selected UV set", () => {
  const layout = debugUVLayout({
    0: new Float32Array(12),
    1: Float32Array.of(0, 0, 1, 0, 0, 1, 2, 0, 3, 0, 2, 1)
  }, Uint16Array.of(1, 2, 0, 5, 3, 4), 1);
  expect(layout.faces).toEqual([
    { id: 0, vertices: [1, 2, 0], center: [1 / 3, 1 / 3] },
    { id: 1, vertices: [5, 3, 4], center: [7 / 3, 1 / 3] }
  ]);
  expect(layout.vertices.map(vertex => vertex.id)).toEqual([0, 1, 2, 3, 4, 5]);
  expect(layout.vertices[0]!.uv).toEqual([0, 0]);
  expect(layout.vertices[3]!.uv).toEqual([2, 0]);
});

it("R187-460 coalesces decoded-frame revisions, ignores paused time changes and cancels on disposal", () => {
  const callbacks = new Map<number, VideoFrameRequestCallback>();
  let next = 0;
  const cancelled: number[] = [];
  const video = {
    videoWidth: 32, videoHeight: 16, currentTime: 0, readyState: 4,
    requestVideoFrameCallback(callback: VideoFrameRequestCallback) {
      callbacks.set(++next, callback);
      return next;
    },
    cancelVideoFrameCallback(id: number) { cancelled.push(id); callbacks.delete(id); }
  };
  const frame = () => {
    const callback = callbacks.get(next)!;
    callbacks.delete(next);
    callback(0, {} as VideoFrameCallbackMetadata);
  };
  const handle = texture.video({ video });
  const backing = handle.texture;
  const initial = backing.revision;
  video.currentTime = 10;
  backing.pollContentRevision!();
  expect(backing.revision).toBe(initial);
  frame(); frame();
  backing.pollContentRevision!();
  backing.pollContentRevision!();
  expect(backing.revision).toBe(initial + 1);
  frame();
  backing.pollContentRevision!();
  expect(backing.revision).toBe(initial + 2);
  const late = callbacks.get(next)!;
  handle.dispose(); handle.dispose();
  late(0, {} as VideoFrameCallbackMetadata);
  expect(cancelled).toEqual([4]);
  expect(callbacks.size).toBe(0);
  expect(backing.revision).toBe(initial + 2);
});
