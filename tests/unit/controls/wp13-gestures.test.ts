import { expect, it, vi } from "vitest";
import { InputSnapshot } from "@aura3d/input";
import { ArcballControls, MapControls, TransformControls } from "../../../packages/controls/src";
import { controlGizmo } from "../../../packages/engine/src/agent-api/nodes/liveHelpers";

const camera = () => ({ position: { x: 3, y: 4, z: 5 }, lookAt() {} });

it("keeps angular and ground pan inertia through a Z-up refresh", () => {
  const cam = { ...camera(), up: { x: 0, y: 1, z: 0 } };
  const controls = new MapControls(cam, { enableDamping: true, dampingFactor: 0.2 });
  controls.rotate(60, 10);
  controls.pan(20, 25);
  const pose = { ...cam.position }, target = { ...controls.state.target };
  cam.up = { x: 0, y: 0, z: 1 };
  expect(controls.refreshUp()).toBe(true);
  for (const k of ["x","y","z"] as const) expect(cam.position[k]).toBeCloseTo(pose[k], 9);
  const angle = controls.getAzimuthalAngle();
  controls.update(1 / 60);
  expect(controls.getAzimuthalAngle()).not.toBeCloseTo(angle, 6);
  expect(controls.state.target.z).toBeCloseTo(target.z, 9);
  expect(Math.hypot(controls.state.target.x - target.x, controls.state.target.y - target.y)).toBeGreaterThan(0);
  controls.truck(2, 3);
  expect(controls.state.target.z).toBeCloseTo(target.z, 9);
});

it("twists and pinches about a stationary centroid without moving the target", () => {
  const map = new MapControls(camera(), { touches: { two: "dolly-rotate" } });
  const angle = map.getAzimuthalAngle(), radius = map.getDistance();
  const touch = (x: number, y: number) => map.applyInput(new InputSnapshot({ pointer: {
    touches: [{ id: 1, x: 100-x, y: 100-y }, { id: 2, x: 100+x, y: 100+y }]
  } }));
  touch(20, 0);
  touch(0, 40);
  expect(map.getAzimuthalAngle()).toBeCloseTo(angle - Math.PI / 2, 9);
  expect(map.getDistance()).toBeLessThan(radius);
  expect(map.state.target).toMatchObject({ x: 0, y: 0, z: 0 });
});

it("interpolates focus, preserves clipping and brackets each transition once", () => {
  const cam = { position: { x: 0, y: 0, z: 5 }, near: 2, far: 6, updateProjectionMatrix: vi.fn() };
  const arc = new ArcballControls(cam);
  const events: string[] = [];
  for (const type of ["start","change","end"] as const) arc.addEventListener(type, () => events.push(type));
  arc.focus({ x: 4, y: 2, z: -4 }, 1, 4);
  expect(cam.far).toBeGreaterThan(13);
  expect(arc.update(0.5)).toBe(true);
  expect(arc.state.target.x).toBeCloseTo(2);
  expect(arc.update(0.5)).toBe(false);
  expect(arc.state.target).toMatchObject({ x: 4, y: 2, z: -4 });
  expect(cam.position).toEqual({ x: 4, y: 2, z: 1 });
  expect(cam.near).toBeLessThan(1);
  expect(cam.far).toBeGreaterThan(9);
  expect(arc.handles()[0]!.segments[0]!.start).toEqual([4,6,-4]);
  expect(events.filter(type => type !== "change")).toEqual(["start","end"]);
  expect(events.at(-1)).toBe("end");
  arc.dispose();
  expect(cam).toMatchObject({ near: 2, far: 6 });
});

it("ignores foreign movement, cancellation, lost capture and release", () => {
  const ids = new Set<number>();
  const element = Object.assign(new EventTarget(), {
    hasPointerCapture: (id: number) => ids.has(id),
    setPointerCapture: (id: number) => { ids.add(id); },
    releasePointerCapture: vi.fn((id: number) => { ids.delete(id); })
  });
  const controls = new TransformControls({ rayFromPointer: ({ clientX }) => ({
    origin: { x: clientX, y: 0, z: 4 }, direction: { x: 0, y: 0, z: -1 }
  }) });
  const object = { position: { x: 0, y: 0, z: 0 } };
  controls.attach(object);
  controls.connect(element);
  const send = (type: string, pointerId: number, clientX = 0.7) =>
    element.dispatchEvent(Object.assign(new Event(type), { pointerId, clientX, clientY: 0 }));
  send("pointerdown", 1);
  for (const type of ["pointermove","pointercancel","lostpointercapture","pointerup"]) send(type, 2, 2);
  expect(controls.dragging).toBe(true);
  expect(object.position.x).toBe(0);
  expect(element.releasePointerCapture).not.toHaveBeenCalled();
  send("pointermove", 1, 1.2);
  expect(object.position.x).toBeCloseTo(0.5);
  send("pointerup", 1);
  expect(controls.dragging).toBe(false);
  expect(element.releasePointerCapture).toHaveBeenCalledWith(1);
  send("pointerdown", 3, 1.2);
  controls.dispose();
  expect(element.releasePointerCapture).toHaveBeenCalledWith(3);
});

it.each([1,2])("mounts depth-tested axes at pick positions for DPR %i", dpr => {
  type Node = { runtime: { id: string }; material?: { depthTest?: boolean } };
  let node!: Node;
  const app = { nodes: { has: () => false, add: (n: Node) => { node = n; return n.runtime; }, get: () => node.runtime, remove: vi.fn() } };
  let depth = Infinity;
  const controls = new TransformControls({ occluderDistance: () => depth });
  const object = { position: { x: 0, y: 0, z: 0 } };
  controls.attach(object);
  const live = controlGizmo(app as never, controls);
  expect(node.material?.depthTest).not.toBe(false);
  object.position.x = 0.241;
  live.update();
  expect(live.positions[0]).toEqual([0.241, 0, 0]);
  // A perspective camera on the (1,1,1) diagonal. Quantize to physical pixels
  // before constructing the pointer ray, then compare the projected hit to the tip.
  const project = ([x,y,z]: readonly [number, number, number]) => {
    const scale = 600 / ((12 - x - y - z) / Math.sqrt(3));
    return [scale * (x - z) / Math.sqrt(2), scale * (2*y - x - z) / Math.sqrt(6)] as const;
  };
  for (const [index, axis] of ["x","y","z"].entries()) {
    const [u,v] = project(live.positions[index * 2 + 1]!);
    const a = Math.round(u * dpr) / (600 * dpr * Math.sqrt(2));
    const b = Math.round(v * dpr) / (600 * dpr * Math.sqrt(6));
    const f = -1 / Math.sqrt(3);
    const ray = { origin: { x: 4, y: 4, z: 4 }, direction: { x: f+a-b, y: f+2*b, z: f-a-b } };
    depth = 1;
    expect(controls.pick(ray)).toBeUndefined();
    depth = Infinity;
    const hit = controls.pick(ray)!;
    expect(hit.handle).toBe(axis);
    const [hu, hv] = project(hit.point);
    expect(Math.hypot(hu-u, hv-v) * dpr).toBeLessThan(2);
  }
  controls.setMode("rotate");
  live.update();
  expect(live.segmentCount).toBe(96);
  live.dispose();
});
