import { describe, expect, it } from "vitest";
import {
  CameraUtils,
  createCornerFramedCamera,
  deserializeScene,
  frameCorners,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  serializeScene,
  type SerializedScene
} from "../../../packages/scene/src/index";

/** Projects a world point through a camera's view-projection matrix to normalized device coordinates. */
function project(camera: { viewProjectionMatrix: ArrayLike<number> }, point: readonly [number, number, number]): [number, number, number] {
  const m = camera.viewProjectionMatrix;
  const [x, y, z] = point;
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  return [
    (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w,
    (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w,
    (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / w
  ];
}

describe("OrthographicCamera off-center zoom", () => {
  it("zooms around the authored center and then crops the zoomed window to a tile", () => {
    const camera = new OrthographicCamera({ left: 2, right: 6, bottom: 4, top: 8, zoom: 2 });
    expect(project(camera, [4, 6, -5])[0]).toBeCloseTo(0, 12);
    expect(project(camera, [4, 6, -5])[1]).toBeCloseTo(0, 12);
    expect(project(camera, [3, 5, -5])[0]).toBeCloseTo(-1, 12);
    expect(project(camera, [5, 7, -5])[0]).toBeCloseTo(1, 12);

    camera.setViewOffset(800, 800, 400, 0, 400, 400);
    expect(project(camera, [4, 6, -5])[0]).toBeCloseTo(-1, 12);
    expect(project(camera, [4, 6, -5])[1]).toBeCloseTo(-1, 12);
    expect(project(camera, [5, 7, -5])[0]).toBeCloseTo(1, 12);
    expect(project(camera, [5, 7, -5])[1]).toBeCloseTo(1, 12);
  });
});

describe("PerspectiveCamera zoom", () => {
  it("defaults to 1 and leaves the projection matrix exactly as it was", () => {
    const plain = new PerspectiveCamera({ fovYRadians: 1, aspect: 1.5, near: 0.5, far: 50 });
    expect(plain.zoom).toBe(1);
    const f = 1 / Math.tan(0.5);
    expect(plain.projectionMatrix[0]).toBeCloseTo(f / 1.5, 12);
    expect(plain.projectionMatrix[5]).toBeCloseTo(f, 12);
    const explicit = new PerspectiveCamera({ fovYRadians: 1, aspect: 1.5, near: 0.5, far: 50, zoom: 1 });
    expect([...explicit.projectionMatrix]).toEqual([...plain.projectionMatrix]);
  });

  it("magnifies the picture without changing the authored field of view", () => {
    const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 2, aspect: 2, near: 1, far: 100 });
    const before = [...camera.projectionMatrix];
    camera.zoom = 2;
    camera.updateCameraMatrices();
    expect(camera.fovYRadians).toBe(Math.PI / 2);
    expect(camera.projectionMatrix[0]).toBeCloseTo(before[0]! * 2, 12);
    expect(camera.projectionMatrix[5]).toBeCloseTo(before[5]! * 2, 12);
    expect(camera.projectionMatrix[10]).toBeCloseTo(before[10]!, 12); // depth mapping unchanged
    expect(camera.projectionMatrix[14]).toBeCloseTo(before[14]!, 12);
    // A point at the right edge of the unzoomed picture is now twice as far out.
    camera.transform.setPosition(0, 0, 0);
    camera.updateCameraMatrices();
    expect(project(camera, [10, 0, -10])[0]).toBeCloseTo(1, 12); // tan(45 deg) * 10 * aspect 2 = 20 wide half; zoom 2 -> 10
  });

  it("crops the zoomed window to the specified view offset", () => {
    const tile = { fullWidth: 800, fullHeight: 400, x: 400, y: 0, width: 400, height: 400 };
    const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 2, aspect: 2, near: 1, far: 100, viewOffset: tile, zoom: 2 });
    // The full picture is 2 x 1 at distance 1 after zoom; the right tile shows x in [0, 1].
    expect(project(camera, [0, 0, -1])[0]).toBeCloseTo(-1, 12);
    expect(project(camera, [1, 0, -1])[0]).toBeCloseTo(1, 12);
    expect(project(camera, [0.5, 0.5, -1])[1]).toBeCloseTo(1, 12);
  });

  it("keeps the r187 film shift fixed as zoom changes and scales it for a portrait tile", () => {
    const camera = new PerspectiveCamera({
      near: 1, far: 100, focalLength: 50, filmGauge: 35, filmOffset: 3.5, filmOffsetMode: "film"
    });
    for (const zoom of [1, 2]) {
      camera.zoom = zoom;
      camera.updateCameraMatrices();
      expect(project(camera, [0.1, 0, -1])[0]).toBeCloseTo(0, 12);
    }
    camera.setViewOffset(400, 800, 200, 0, 200, 400);
    const { min, max } = camera.getViewBounds(1);
    expect(min[0]).toBeCloseTo(0.2, 12);
    expect(max[0]).toBeCloseTo(0.2875, 12);
    expect(project(camera, [min[0], min[1], -1]).slice(0, 2)).toEqual([expect.closeTo(-1, 12), expect.closeTo(-1, 12)]);
    expect(project(camera, [max[0], max[1], -1]).slice(0, 2)).toEqual([expect.closeTo(1, 12), expect.closeTo(1, 12)]);
  });

  it("rejects a zoom that is zero, negative or not finite", () => {
    expect(() => new PerspectiveCamera({ zoom: 0 })).toThrow(/zoom/i);
    const camera = new PerspectiveCamera();
    const matrix = [...camera.projectionMatrix];
    camera.zoom = -1;
    expect(() => camera.updateCameraMatrices()).toThrow(/zoom/i);
    camera.zoom = Number.NaN;
    expect(() => camera.updateCameraMatrices()).toThrow(/zoom/i);
    // A failed update leaves the published matrix alone.
    expect([...camera.projectionMatrix]).toEqual(matrix);
  });

  it("is written to a serialized scene only when set, and restored", () => {
    const scene = new Scene();
    const plain = scene.createPerspectiveCamera({ id: "plain" });
    const zoomed = scene.createPerspectiveCamera({ id: "zoomed", zoom: 2.5, focus: 4 });
    scene.root.addChild(plain);
    scene.root.addChild(zoomed);
    const serialized = JSON.parse(JSON.stringify(serializeScene(scene))) as SerializedScene;
    expect(serialized.root.children[0]!.camera).not.toHaveProperty("zoom");
    expect(serialized.root.children[0]!.camera).not.toHaveProperty("focus");
    expect(serialized.root.children[1]!.camera).toMatchObject({ zoom: 2.5, focus: 4 });
    const restored = deserializeScene(serialized);
    expect((restored.getNodeById("plain") as PerspectiveCamera).zoom).toBe(1);
    const copy = restored.getNodeById("zoomed") as PerspectiveCamera;
    expect(copy.zoom).toBe(2.5);
    expect(copy.focus).toBe(4);
    expect((restored.getNodeById("plain") as PerspectiveCamera).focus).toBe(10);
    for (let i = 0; i < 16; i++) expect(copy.projectionMatrix[i]).toBeCloseTo(zoomed.projectionMatrix[i]!, 12);
    // A stored zoom that is not a positive number is refused.
    serialized.root.children[1]!.camera!.zoom = 0;
    expect(() => deserializeScene(serialized)).toThrow(/zoom/i);
  });
});

describe("PerspectiveCamera view helpers", () => {
  it("getEffectiveFOV narrows the field of view by the zoom", () => {
    const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 2 });
    expect(camera.getEffectiveFOV()).toBeCloseTo(Math.PI / 2, 12);
    camera.zoom = 2;
    expect(camera.getEffectiveFOV()).toBeCloseTo(2 * Math.atan(0.5), 12);
    expect(camera.fovYRadians).toBe(Math.PI / 2);
  });

  it("getViewBounds and getViewSize give the visible rectangle at a distance", () => {
    const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 2, aspect: 2 });
    const bounds = camera.getViewBounds(5);
    expect(bounds.min[0]).toBeCloseTo(-10, 12);
    expect(bounds.min[1]).toBeCloseTo(-5, 12);
    expect(bounds.max[0]).toBeCloseTo(10, 12);
    expect(bounds.max[1]).toBeCloseTo(5, 12);
    const [width, height] = camera.getViewSize(5);
    expect(width).toBeCloseTo(20, 12);
    expect(height).toBeCloseTo(10, 12);
    camera.zoom = 4;
    const zoomed = camera.getViewSize(5);
    expect(zoomed[0]).toBeCloseTo(5, 12);
    expect(zoomed[1]).toBeCloseTo(2.5, 12);
    expect(() => camera.getViewBounds(Number.NaN)).toThrow();
  });

  it("the bounds are exactly what the projection matrix shows, with lens shift and a view offset", () => {
    const camera = new PerspectiveCamera({
      fovYRadians: 0.9, aspect: 1.6, near: 0.5, far: 80, filmOffset: 4, zoom: 1.5,
      viewOffset: { fullWidth: 1600, fullHeight: 1000, x: 200, y: 100, width: 800, height: 500 }
    });
    const distance = 7;
    const { min, max } = camera.getViewBounds(distance);
    // The corners of the reported rectangle land on the corners of the picture.
    const bottomLeft = project(camera, [min[0], min[1], -distance]);
    const topRight = project(camera, [max[0], max[1], -distance]);
    expect(bottomLeft[0]).toBeCloseTo(-1, 10);
    expect(bottomLeft[1]).toBeCloseTo(-1, 10);
    expect(topRight[0]).toBeCloseTo(1, 10);
    expect(topRight[1]).toBeCloseTo(1, 10);
    // The lens shift moves the rectangle off centre.
    expect((min[0] + max[0]) / 2).not.toBeCloseTo(0, 3);
  });
});

describe("frameCorners", () => {
  it("frames an ordinary perspective lens through resize and estimates FOV independently from clipping", () => {
    const camera = new PerspectiveCamera({ near: 0.1, far: 100 });
    const corners = [[-1, -1, -4], [1, -1, -4], [-1, 1, -4]] as const;
    frameCorners(camera, ...corners, { estimateViewFrustum: true });
    expect(camera.near).toBe(0.1);
    expect(camera.fovYRadians).toBeCloseTo(Math.atan(4 / Math.sqrt(18)), 8);
    camera.resize(1920, 1080);
    expect(camera.getViewBounds(4)).toEqual({ min: [-1, -1], max: [1, 1] });
    for (const point of corners) {
      const [x, y] = project(camera, point);
      expect(Math.abs(x - point[0]) * 960).toBeLessThan(1);
      expect(Math.abs(y - point[1]) * 540).toBeLessThan(1);
    }
    frameCorners(camera, ...corners, { clipToRectangle: true });
    expect(camera.near).toBe(4);
    expect(camera.fovYRadians).toBeCloseTo(Math.atan(4 / Math.sqrt(18)), 8);
  });

  const bottomLeft = [-1, 0, 0] as const;
  const bottomRight = [1, 0, 0] as const;
  const topLeft = [-1, 2, 0] as const;
  const topRight = [1, 2, 0] as const;

  function expectFramed(camera: PerspectiveCamera): void {
    const corners = [[bottomLeft, -1, -1], [bottomRight, 1, -1], [topLeft, -1, 1], [topRight, 1, 1]] as const;
    for (const [corner, x, y] of corners) {
      const ndc = project(camera, corner);
      expect(ndc[0]).toBeCloseTo(x, 9);
      expect(ndc[1]).toBeCloseTo(y, 9);
    }
  }

  it("puts the rectangle's corners on the corners of the picture from an off-centre eye", () => {
    const camera = createCornerFramedCamera({ near: 0.1, far: 100 });
    camera.transform.setPosition(0.7, 1.6, 3);
    frameCorners(camera, bottomLeft, bottomRight, topLeft);
    expectFramed(camera);
    // The camera faces the rectangle squarely: no rotation is needed for a rectangle in the XY plane.
    expect(camera.transform.rotation[3]).toBeCloseTo(1, 12);
    // A point in the middle of the rectangle is in the middle of the picture, in front of the near plane.
    const centre = project(camera, [0, 1, 0]);
    expect(centre[0]).toBeCloseTo(0, 9);
    expect(centre[1]).toBeCloseTo(0, 9);
    expect(centre[2]).toBeGreaterThan(-1);
    expect(centre[2]).toBeLessThan(1);
    // The off-axis frustum is skewed because the eye is not opposite the rectangle's centre.
    expect(camera.projectionMatrix[8]).not.toBeCloseTo(0, 3);
  });

  it("turns the camera to face a rectangle that is not axis-aligned", () => {
    // The same 2 x 2 rectangle, turned 90 degrees about Y so it faces +X.
    const camera = createCornerFramedCamera();
    camera.transform.setPosition(4, 1, 0.5);
    const corners = [[0, 0, 1], [0, 0, -1], [0, 2, 1]] as const;
    frameCorners(camera, corners[0], corners[1], corners[2]);
    expect(project(camera, corners[0])[0]).toBeCloseTo(-1, 9);
    expect(project(camera, corners[0])[1]).toBeCloseTo(-1, 9);
    expect(project(camera, corners[1])[0]).toBeCloseTo(1, 9);
    expect(project(camera, corners[2])[1]).toBeCloseTo(1, 9);
    expect(project(camera, [0, 2, -1])[0]).toBeCloseTo(1, 9);
  });

  it("keeps the framing when the camera matrices are recomputed and follows a new eye position", () => {
    const camera = createCornerFramedCamera({ near: 0.1, far: 100 });
    camera.transform.setPosition(0, 1, 5);
    frameCorners(camera, bottomLeft, bottomRight, topLeft);
    camera.updateCameraMatrices();
    expectFramed(camera);
    camera.transform.setPosition(-2, 0.5, 2);
    frameCorners(camera, bottomLeft, bottomRight, topLeft);
    expectFramed(camera);
  });

  it("moves the near plane onto the rectangle when asked to estimate the view frustum", () => {
    const camera = createCornerFramedCamera({ near: 0.1, far: 100 });
    camera.transform.setPosition(0, 1, 4);
    frameCorners(camera, bottomLeft, bottomRight, topLeft, true);
    expect(camera.near).toBeCloseTo(4, 12);
    expectFramed(camera);
    // The rectangle itself is on the near plane; something between it and the eye is clipped.
    expect(project(camera, [0, 1, 0])[2]).toBeCloseTo(-1, 9);
    expect(project(camera, [0, 1, 2])[2]).toBeLessThan(-1);
  });

  it("estimates the r187 field of view while retaining the foreground and exact framing", () => {
    const camera = createCornerFramedCamera({ near: 0.1, far: 100 });
    camera.aspect = 0.75;
    camera.transform.setPosition(0.75, 1.5, 4);
    frameCorners(camera, bottomLeft, bottomRight, topLeft, { estimateViewFrustum: true });
    expect(camera.near).toBe(0.1);
    expect(camera.fovYRadians).toBeCloseTo(Math.atan(4 / Math.hypot(1.75, 1.5, 4)) / 0.75, 12);
    expectFramed(camera);
    expect(project(camera, [0.375, 1.25, 2])[2]).toBeGreaterThan(-1);
    expect(project(camera, [0.375, 1.25, 2])[2]).toBeLessThan(1);
    const bounds = camera.getViewBounds(4);
    expect(bounds.min[0]).toBeCloseTo(-1.75, 12);
    expect(bounds.min[1]).toBeCloseTo(-1.5, 12);
    expect(bounds.max[0]).toBeCloseTo(0.25, 12);
    expect(bounds.max[1]).toBeCloseTo(0.5, 12);
  });

  it("can explicitly clip foreground objects without updating the authored field of view", () => {
    const camera = createCornerFramedCamera({ near: 0.1, far: 100 });
    const fov = camera.fovYRadians;
    camera.transform.setPosition(0.75, 1.5, 4);
    frameCorners(camera, bottomLeft, bottomRight, topLeft, { clipToRectangle: true });
    expect(camera.near).toBe(4);
    expect(camera.fovYRadians).toBe(fov);
    expectFramed(camera);
    expect(project(camera, [0.375, 1.25, 2])[2]).toBeLessThan(-1);
  });

  it("keeps portrait FOV metadata valid and wide enough for an off-axis portal", () => {
    const camera = createCornerFramedCamera({ near: 0.1, far: 100 });
    camera.aspect = 0.2;
    camera.transform.setPosition(0.75, 1.5, 4);
    frameCorners(camera, bottomLeft, bottomRight, topLeft, { estimateViewFrustum: true });
    expect(camera.fovYRadians).toBeLessThan(Math.PI);
    expect(4 * Math.tan(camera.fovYRadians / 2) * camera.aspect).toBeCloseTo(1.75, 10);
    expect(camera.near).toBe(0.1);
    expectFramed(camera);
  });

  it("works for a camera inside a transformed parent", () => {
    const scene = new Scene();
    const parent = scene.createGroup({ name: "rig" });
    parent.transform.setPosition(1, 0, 1);
    parent.transform.setRotation(0, Math.sin(0.4), 0, Math.cos(0.4));
    scene.root.addChild(parent);
    const camera = createCornerFramedCamera({ near: 0.1, far: 100 });
    parent.addChild(camera);
    camera.transform.setPosition(0.2, 1.2, 3);
    frameCorners(camera, bottomLeft, bottomRight, topLeft);
    expectFramed(camera);
  });

  it("rejects an eye behind the rectangle, degenerate corners and an ordinary camera", () => {
    const camera = createCornerFramedCamera();
    camera.transform.setPosition(0, 1, -3);
    expect(() => frameCorners(camera, bottomLeft, bottomRight, topLeft)).toThrow(/in front of the rectangle/);
    camera.transform.setPosition(0, 1, 3);
    expect(() => frameCorners(camera, bottomLeft, bottomLeft, topLeft)).toThrow(/coincide/);
    expect(() => frameCorners(camera, bottomLeft, bottomRight, [3, 0, 0])).toThrow(/in a line/);
    expect(CameraUtils.frameCorners).toBe(frameCorners);
  });
});
