import { describe, expect, it } from "vitest";
import { createArrayCamera, OrthographicCamera, PerspectiveCamera } from "../../../packages/scene/src/index";

const perspective = () => new PerspectiveCamera({ fovYRadians: 1, aspect: 1, near: 0.1, far: 50 });

describe("createArrayCamera", () => {
  it("turns fractional rectangles into pixel views, origin bottom-left", () => {
    const a = perspective(), b = perspective();
    const array = createArrayCamera([
      { id: "left", camera: a, viewport: { x: 0, y: 0, width: 0.5, height: 1 } },
      { id: "right", camera: b, viewport: { x: 0.5, y: 0, width: 0.5, height: 1 } }
    ]);
    const views = array.views(800, 400);
    expect(views).toEqual([
      { id: "left", camera: a, viewport: { x: 0, y: 0, width: 400, height: 400 } },
      { id: "right", camera: b, viewport: { x: 400, y: 0, width: 400, height: 400 } }
    ]);
  });

  it("gives each camera the aspect of its own rectangle", () => {
    const wide = perspective(), tall = perspective();
    const array = createArrayCamera([
      { camera: wide, viewport: { x: 0, y: 0.5, width: 1, height: 0.5 } },
      { camera: tall, viewport: { x: 0, y: 0, width: 0.25, height: 0.5 } }
    ]);
    array.views(800, 400);
    expect(wide.aspect).toBe(4);   // 800 x 200
    expect(tall.aspect).toBe(1);   // 200 x 200
    // The projection matrix follows: horizontal scale is the vertical scale over the aspect.
    expect(wide.projectionMatrix[0]).toBeCloseTo(wide.projectionMatrix[5] / 4, 12);
    expect(tall.projectionMatrix[0]).toBeCloseTo(tall.projectionMatrix[5], 12);
    // Ids default to the position in the list.
    expect(array.views(800, 400).map(view => view.id)).toEqual([0, 1]);
  });

  it("rounds neighbouring rectangles so they meet without a gap or an overlap", () => {
    const thirds = [0, 1, 2].map(index => ({ camera: perspective(), viewport: { x: index / 3, y: 0, width: 1 / 3, height: 1 } }));
    const views = createArrayCamera(thirds).views(100, 50);
    expect(views.map(view => [view.viewport.x, view.viewport.width])).toEqual([[0, 33], [33, 34], [67, 33]]);
    expect(views.reduce((sum, view) => sum + view.viewport.width, 0)).toBe(100);
  });

  it("covers a grid, accepts orthographic cameras and reflects edits to the list", () => {
    const cells = [0, 1, 2, 3].map(index => ({
      camera: index === 3 ? new OrthographicCamera({ left: -2, right: 2, bottom: -2, top: 2 }) : perspective(),
      viewport: { x: (index % 2) / 2, y: Math.floor(index / 2) / 2, width: 0.5, height: 0.5 }
    }));
    const array = createArrayCamera(cells);
    const views = array.views(640, 480);
    expect(views.map(view => view.viewport)).toEqual([
      { x: 0, y: 0, width: 320, height: 240 }, { x: 320, y: 0, width: 320, height: 240 },
      { x: 0, y: 240, width: 320, height: 240 }, { x: 320, y: 240, width: 320, height: 240 }
    ]);
    array.cameras.pop();
    array.cameras.push({ id: "inset", camera: perspective(), viewport: { x: 0.75, y: 0.75, width: 0.25, height: 0.25 } });
    expect(array.views(640, 480).at(-1)).toMatchObject({ id: "inset", viewport: { x: 480, y: 360, width: 160, height: 120 } });
    expect(createArrayCamera().views(10, 10)).toEqual([]);
  });

  it("rejects rectangles outside the picture, duplicate ids and a bad size", () => {
    const camera = perspective();
    expect(() => createArrayCamera([{ camera, viewport: { x: 0.6, y: 0, width: 0.5, height: 1 } }]).views(100, 100)).toThrow(/unit square/);
    expect(() => createArrayCamera([{ camera, viewport: { x: 0, y: 0, width: 0, height: 1 } }]).views(100, 100)).toThrow(/unit square/);
    expect(() => createArrayCamera([{ camera, viewport: { x: 0, y: 0, width: 0.001, height: 1 } }]).views(100, 100)).toThrow(/one pixel/);
    const twice = [{ id: "a", camera, viewport: { x: 0, y: 0, width: 0.5, height: 1 } }, { id: "a", camera: perspective(), viewport: { x: 0.5, y: 0, width: 0.5, height: 1 } }];
    expect(() => createArrayCamera(twice).views(100, 100)).toThrow(/used twice/);
    expect(() => createArrayCamera([]).views(0, 100)).toThrow(/size/);
  });
});
