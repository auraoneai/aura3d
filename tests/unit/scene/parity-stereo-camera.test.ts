import { describe, expect, it } from "vitest";
import { createArrayCamera, createStereoCamera, PerspectiveCamera, Scene } from "../../../packages/scene/src/index";

/** Projects a world point through a camera to normalized device coordinates. */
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

function mainCamera(): PerspectiveCamera {
  const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 3, aspect: 1.5, near: 0.5, far: 200 });
  camera.transform.setPosition(0, 0, 0);
  camera.updateCameraMatrices();
  return camera;
}

describe("createStereoCamera", () => {
  it("has the usual defaults", () => {
    const stereo = createStereoCamera();
    expect([stereo.eyeSeparation, stereo.focus, stereo.aspect]).toEqual([0.064, undefined, 1]);
    // With no focus of its own the pair converges at the main camera's focus distance.
    const main = mainCamera();
    expect(main.focus).toBe(10);
    stereo.eyeSeparation = 0.5;
    stereo.update(main);
    expect(project(stereo.left, [0, 0, -10])[0]).toBeCloseTo(0, 10);
    main.focus = 3;
    stereo.update(main);
    expect(project(stereo.left, [0, 0, -3])[0]).toBeCloseTo(0, 10);
    expect(project(stereo.left, [0, 0, -10])[0]).toBeLessThan(-0.01);
    expect(stereo.left).toBeInstanceOf(PerspectiveCamera);
    expect(stereo.right).toBeInstanceOf(PerspectiveCamera);
  });

  it("places the eyes half the separation to each side of the main camera", () => {
    const stereo = createStereoCamera({ eyeSeparation: 0.2 });
    stereo.update(mainCamera());
    expect([...stereo.left.transform.position]).toEqual([-0.1, 0, 0]);
    expect([...stereo.right.transform.position]).toEqual([0.1, 0, 0]);
    expect(stereo.left.near).toBe(0.5);
    expect(stereo.right.far).toBe(200);
  });

  it("shows the same picture in both eyes at the focus distance and parallax elsewhere", () => {
    const main = mainCamera();
    const stereo = createStereoCamera({ eyeSeparation: 0.2, focus: 10 });
    stereo.update(main);
    // A point on the focus plane lands on the same spot in both eyes, and where the main camera puts it.
    for (const point of [[0, 0, -10], [3, -2, -10], [-5, 1.5, -10]] as const) {
      const centre = project(main, point);
      const l = project(stereo.left, point);
      const r = project(stereo.right, point);
      expect(l[0]).toBeCloseTo(centre[0], 10);
      expect(r[0]).toBeCloseTo(centre[0], 10);
      expect(l[1]).toBeCloseTo(centre[1], 10);
      expect(r[1]).toBeCloseTo(centre[1], 10);
    }
    // Nearer than the focus plane: the left eye sees the point further right than the right eye does.
    const near = [0, 0, -2] as const;
    expect(project(stereo.left, near)[0]).toBeGreaterThan(0.01);
    expect(project(stereo.right, near)[0]).toBeLessThan(-0.01);
    expect(project(stereo.left, near)[0]).toBeCloseTo(-project(stereo.right, near)[0], 10);
    // Farther: the other way round, and never more than the eye separation at infinity.
    const far = [0, 0, -100] as const;
    expect(project(stereo.left, far)[0]).toBeLessThan(0);
    expect(project(stereo.right, far)[0]).toBeGreaterThan(0);
    // Vertical position never differs between the eyes.
    expect(project(stereo.left, [1, 2, -3])[1]).toBeCloseTo(project(stereo.right, [1, 2, -3])[1], 10);
  });

  it("preserves convergence through split-view resize and camera cuts (R187-042)", () => {
    const main = mainCamera();
    const stereo = createStereoCamera({ eyeSeparation: 0.4, focus: 6, aspect: 0.5 });
    const split = createArrayCamera([stereo.left, stereo.right].map((camera, index) => ({
      camera, viewport: { x: index / 2, y: 0, width: 0.5, height: 1 }
    })));
    for (const [width, height, x] of [[480, 240, 0], [1920, 1080, 100], [640, 320, -40]] as const) {
      main.transform.setPosition(x, 0, 0);
      main.resize(width, height);
      stereo.update(main);
      const eyes = split.views(width, height);
      const pixels = (depth: number) => eyes.map(({ camera, viewport }) =>
        project(camera, [x, 0, -depth])[0] * viewport.width / 2);
      const [left, right] = pixels(6);
      expect(Math.abs(left! - right!)).toBeLessThanOrEqual(1);
      expect(Math.abs(left!)).toBeLessThanOrEqual(0.5);
      expect(pixels(3)[0]).toBeGreaterThan(1);
      expect(pixels(3)[1]).toBeLessThan(-1);
    }
  });

  it("follows a moved and turned main camera, including one inside a parent", () => {
    const scene = new Scene();
    const rig = scene.createGroup({ name: "rig" });
    rig.transform.setPosition(5, 1, -2);
    rig.transform.setRotation(0, Math.sin(0.6), 0, Math.cos(0.6));
    scene.root.addChild(rig);
    const main = scene.createPerspectiveCamera({ fovYRadians: 1, aspect: 1.2, near: 0.2, far: 80 });
    rig.addChild(main);
    main.transform.setPosition(0, 0.5, 3);
    main.updateCameraMatrices();
    const stereo = createStereoCamera({ eyeSeparation: 0.3, focus: 4 });
    stereo.update(main);
    const world = main.transform.worldMatrix;
    const right = [world[0], world[1], world[2]] as const;
    const position = [world[12], world[13], world[14]] as const;
    // The eyes are 0.3 apart along the main camera's own right axis, centred on it.
    const l = stereo.left.transform.position, r = stereo.right.transform.position;
    for (let axis = 0; axis < 3; axis++) {
      expect(r[axis]! - l[axis]!).toBeCloseTo(right[axis]! * 0.3, 10);
      expect((r[axis]! + l[axis]!) / 2).toBeCloseTo(position[axis]!, 10);
    }
    // A point 4 units straight ahead of the main camera is at the centre of both pictures.
    const ahead: [number, number, number] = [position[0] - world[8] * 4, position[1] - world[9] * 4, position[2] - world[10] * 4];
    expect(project(stereo.left, ahead)[0]).toBeCloseTo(0, 9);
    expect(project(stereo.right, ahead)[0]).toBeCloseTo(0, 9);
    expect(project(stereo.left, ahead)[1]).toBeCloseTo(0, 9);
  });

  it("applies the aspect multiplier and the main camera's zoom", () => {
    const main = mainCamera();
    main.zoom = 2;
    main.updateCameraMatrices();
    const stereo = createStereoCamera({ eyeSeparation: 0, aspect: 0.5 });
    stereo.update(main);
    // With no separation each eye is the main camera at half the aspect: same height, half the width.
    expect(stereo.left.projectionMatrix[5]).toBeCloseTo(main.projectionMatrix[5], 12);
    expect(stereo.left.projectionMatrix[0]).toBeCloseTo(main.projectionMatrix[0] * 2, 12);
    expect(stereo.left.aspect).toBeCloseTo(0.75, 12);
    expect([...stereo.left.projectionMatrix]).toEqual([...stereo.right.projectionMatrix]);
  });

  it("keeps the main camera's depth convention, so it works with a zero-to-one clip range", () => {
    const main = new PerspectiveCamera({ fovYRadians: 1, aspect: 1, near: 0.5, far: 50, depth: { clipRange: "zero-to-one", mode: "reversed" } });
    main.transform.setPosition(0, 0, 0);
    main.updateCameraMatrices();
    const stereo = createStereoCamera({ eyeSeparation: 0.2, focus: 8 });
    stereo.update(main);
    expect(stereo.left.projectionMetadata.clipRange).toBe("zero-to-one");
    expect(stereo.left.projectionMetadata.mode).toBe("reversed");
    for (const point of [[0, 0, -8], [2, 1, -8]] as const) {
      const centre = project(main, point);
      const l = project(stereo.left, point);
      const r = project(stereo.right, point);
      expect(l[0]).toBeCloseTo(centre[0], 10);
      expect(r[0]).toBeCloseTo(centre[0], 10);
      // Depth is the main camera's depth, inside [0, 1].
      expect(l[2]).toBeCloseTo(centre[2], 10);
      expect(l[2]).toBeGreaterThan(0);
      expect(l[2]).toBeLessThan(1);
    }
    // Reversed depth: the near plane maps to 1.
    expect(project(stereo.right, [0.1, 0, -0.5])[2]).toBeCloseTo(1, 10);
  });

  it("reads changed settings on the next update and rejects invalid ones", () => {
    const main = mainCamera();
    const stereo = createStereoCamera();
    stereo.update(main);
    stereo.eyeSeparation = 1;
    stereo.focus = 5;
    stereo.update(main);
    expect(stereo.right.transform.position[0]).toBe(0.5);
    expect(project(stereo.left, [0, 0, -5])[0]).toBeCloseTo(0, 10);
    stereo.focus = 0;
    expect(() => stereo.update(main)).toThrow(/focus/);
    stereo.focus = 5;
    stereo.eyeSeparation = -1;
    expect(() => stereo.update(main)).toThrow(/eyeSeparation/);
  });
});
