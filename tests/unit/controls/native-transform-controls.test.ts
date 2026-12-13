import { describe, expect, it, vi } from "vitest";
import { ControlVector3, TransformControls } from "../../../packages/controls/src";

describe("TransformControls explicit deltas", () => {
  it("ignores other pointers until the captured pointer ends its gizmo drag (R187-649)", () => {
    const element = Object.assign(new EventTarget(), {
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn()
    });
    const position = new ControlVector3(0, 0, 0);
    const controls = new TransformControls({
      rayFromPointer: ({ clientX, clientY }) => ({
        origin: new ControlVector3(clientX / 100, clientY / 100, 5), direction: new ControlVector3(0, 0, -1)
      })
    });
    controls.attach({ position });
    controls.connect(element);
    const emit = (type: string, pointerId: number, clientX = 60): void => {
      element.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX, clientY: 0, button: 0 }));
    };
    emit("pointerdown", 1);
    expect(controls.dragging).toBe(true);
    expect(element.setPointerCapture).toHaveBeenCalledExactlyOnceWith(1);
    emit("pointermove", 2, 100);
    emit("pointercancel", 2);
    emit("pointerup", 2);
    expect(controls.dragging).toBe(true);
    expect(position.x).toBe(0);
    expect(element.releasePointerCapture).not.toHaveBeenCalled();
    emit("pointermove", 1, 100);
    expect(position.x).toBeCloseTo(0.4);
    emit("pointerup", 1);
    expect(controls.dragging).toBe(false);
    expect(element.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(1);
    emit("pointerdown", 3, 100);
    expect(controls.dragging).toBe(true);
    emit("lostpointercapture", 3);
    expect(controls.dragging).toBe(false);
    controls.dispose();
  });

  it("adds translate, rotate, and scale deltas to the corresponding attached-object properties", () => {
    const object = {
      position: new ControlVector3(0, 0, -5),
      rotation: new ControlVector3(0, 0, 0),
      scale: new ControlVector3(1, 1, 1)
    };
    const controls = new TransformControls();
    controls.attach(object);

    controls.setMode("translate");
    controls.apply(new ControlVector3(0.25, 0.5, -0.1));
    expectVector(object.position, [0.25, 0.5, -5.1]);
    expectVector(object.rotation, [0, 0, 0]);
    expectVector(object.scale, [1, 1, 1]);

    controls.setMode("rotate");
    controls.apply(new ControlVector3(0, 0.35, 0));
    expectVector(object.position, [0.25, 0.5, -5.1]);
    expectVector(object.rotation, [0, 0.35, 0]);
    expectVector(object.scale, [1, 1, 1]);

    controls.setMode("scale");
    controls.apply(new ControlVector3(0.2, 0.1, 0.3));
    expectVector(object.position, [0.25, 0.5, -5.1]);
    expectVector(object.rotation, [0, 0.35, 0]);
    expectVector(object.scale, [1.2, 1.1, 1.3]);

    controls.detach();
    for (const mode of ["translate", "rotate", "scale"] as const) {
      controls.setMode(mode);
      controls.apply(new ControlVector3(1, 1, 1));
    }
    expectVector(object.position, [0.25, 0.5, -5.1]);
    expectVector(object.rotation, [0, 0.35, 0]);
    expectVector(object.scale, [1.2, 1.1, 1.3]);
  });
});

function expectVector(actual: ControlVector3, expected: [number, number, number]): void {
  expect(actual.x).toBeCloseTo(expected[0]);
  expect(actual.y).toBeCloseTo(expected[1]);
  expect(actual.z).toBeCloseTo(expected[2]);
}
