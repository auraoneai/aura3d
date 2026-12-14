import { describe, expect, it } from "vitest";
import { emitPort } from "../../../packages/aura3d-cli/src/migrate-three/ports.controls";
import { TrackballControls } from "../../../packages/controls/src/TrackballControls";
import {
  MigrationArrayCamera, MigrationGroup, MigrationOrthographicCamera, MigrationPerspectiveCamera
} from "../../../packages/scene/src/MigrationCamera";

describe("camera constructor migration", () => {
  it("rejects lossy, malformed and effectful inputs instead of discarding them", () => {
    for (const [name, args] of [
      ["OrbitControls", "camera, canvas, extra"],
      ["TrackballControls", "newPerspective(), canvas"],
      ["MapControls", "camera, null, null"],
      ["ArrayCamera", "[left, ...dynamic]"],
      ["GridHelper", "7, 0"], ["GridHelper", "7, 2.5"],
      ["GridHelper", "7, 4, 'red'"], ["Box3Helper", "getBox()"],
      ["Group", "options"], ["Layers", "1"], ["StereoCamera", "0.1"],
      ["PerspectiveCamera", "60, 1, 0, 100"], ["PerspectiveCamera", "180"],
      ["OrthographicCamera", "-1, -1, 5, 1"], ["OrthographicCamera", "-1, 1, 5, 1, 4, 2"],
      ["constructor", ""], ["toString", ""]
    ] as const) expect(emitPort(name, args)).toBeNull();
  });

  it("isolates cloned camera matrices and writes, retaining the authored orientation", () => {
    const camera = new MigrationPerspectiveCamera(55, 2);
    camera.position.set(3, 1, 7);
    camera.up.set(0, 0, 1);
    camera.lookAt(1, 2, 0);
    camera.updateMatrixWorld();
    const copy = camera.clone();
    expect(copy.matrixWorld.elements).not.toBe(camera.matrixWorld.elements);
    expect(copy.projectionMatrix.elements).toEqual(camera.projectionMatrix.elements);
    copy.position.y = 7;
    copy.up.set(0, 1, 0);
    copy.updateMatrixWorld();
    expect(camera.position.y).toBe(1);
    expect(camera.up.z).toBe(1);
    expect(copy.matrixWorld.elements[13]).toBe(7);
  });

  it("updates a moved parent, refuses invalid viewport sizes and releases bound controls", () => {
    const camera = new MigrationPerspectiveCamera();
    const group = new MigrationGroup();
    group.add(camera);
    group.position.set(-2, 1, 4);
    camera.position.set(1, 2, 5);
    camera.updateMatrixWorld();
    expect(camera.matrixWorld.elements.slice(12, 15)).toEqual([-1, 3, 9]);
    const array = new MigrationArrayCamera([camera]);
    camera.viewport.width = 0;
    expect(() => array.views()).toThrow(/positive pixel/);
    const controls = new TrackballControls(camera, { restoreAuthoredUp: true });
    controls.reset();
    expect(camera.up.toArray()).toEqual([0, 1, 0]);
    controls.dispose();
    expect(controls.isDisposed).toBe(true);
  });

  it("does not mutate cameras on invalid tiled projection requests", () => {
    for (const camera of [new MigrationOrthographicCamera(), new MigrationPerspectiveCamera(45, 1.6)]) {
      const matrix = [...camera.projectionMatrix.elements];
      expect(() => camera.setViewOffset(100, 100, 90, 0, 20, 100)).toThrow();
      expect(camera.projectionMatrix.elements).toEqual(matrix);
      expect(camera.viewOffset).toBeUndefined();
    }
  });
});
