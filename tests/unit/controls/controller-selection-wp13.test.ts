import { describe, expect, it, vi } from "vitest";
import { Bounds3, OrthographicCamera, PerspectiveCamera, Renderable, SceneNode } from "@aura3d/scene";
import { InteractiveGroup, type InteractiveGroupControllerEvent, type InteractiveGroupEvent } from "../../../packages/controls/src/InteractiveGroup";
import { SelectionBox } from "../../../packages/controls/src/SelectionBox";

const panel = new Bounds3([-0.5, -0.5, 0], [0.5, 0.5, 0]);
const ray = (x: number) => ({ origin: { x, y: 0.125, z: 5 }, direction: { x: 0, y: 0, z: -2 } });
function controller() {
  const listeners = new Set<(input: InteractiveGroupControllerEvent) => void>();
  return {
    subscribe(listener: (input: InteractiveGroupControllerEvent) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    emit(event: InteractiveGroupControllerEvent) { for (const listener of listeners) listener(event); },
    listeners
  };
}
function translated(x: number, z = -3) {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, z, 1];
}

describe("controller and pointer interaction", () => {
  it("shares cancellation, tracks simultaneous releases and samples current local UVs without DOM capture", () => {
    const root = new SceneNode();
    root.setLocalBounds(panel);
    root.transform.setPosition(1, 0, 0);
    const element = Object.assign(new EventTarget(), { setPointerCapture: vi.fn() });
    const group = new InteractiveGroup({ element: element as unknown as HTMLElement, root, camera: new OrthographicCamera(), blurTarget: element });
    const clicks: InteractiveGroupEvent[] = [];
    const cancels: InteractiveGroupEvent[] = [];
    group.on(root, "click", event => clicks.push(event));
    group.on(root, "pointercancel", event => cancels.push(event));
    const a = controller(), b = controller();
    const stop = group.connectController(a);
    expect(group.connectController(a)).toBe(stop);
    group.connectController(b);
    a.emit({ type: "selectstart", ray: ray(1) });
    b.emit({ type: "selectstart", ray: ray(1) });
    a.emit({ type: "selectend", ray: ray(0.75) });
    a.emit({ type: "selectend", ray: ray(0.75) });
    b.emit({ type: "selectend", ray: ray(1.25) });
    expect(clicks.map(event => event.hit.uv)).toEqual([[0.25, 0.625], [0.75, 0.625]]);
    expect(clicks[0].pointerId).not.toBe(clicks[1].pointerId);
    expect(element.setPointerCapture).not.toHaveBeenCalled();
    a.emit({ type: "selectstart", ray: ray(1) });
    b.emit({ type: "selectstart", ray: ray(1) });
    a.emit({ type: "cancel" });
    element.dispatchEvent(new Event("blur"));
    a.emit({ type: "selectend", ray: ray(1) });
    b.emit({ type: "selectend", ray: ray(1) });
    a.emit({ type: "selectstart", ray: ray(1) });
    a.emit({ type: "disconnect" });
    stop();
    expect(cancels).toHaveLength(3);
    expect(clicks).toHaveLength(2);
    expect(a.listeners.size).toBe(0);
    group.dispose();
    expect(b.listeners.size).toBe(0);
  });

  it("preserves exact query UVs and rejects release on a different logical batch member", () => {
    const root = new SceneNode();
    const device = controller();
    const group = new InteractiveGroup({
      element: new EventTarget() as HTMLElement, root, camera: new OrthographicCamera(),
      controllerHitTest: (input) => ({
        object: root, distance: 5, point: input.origin, uv: [0.123, 0.456], batchMemberId: input.origin.x
      })
    });
    const click = vi.fn();
    group.on(root, "click", click);
    group.connectController(device);
    for (const x of [1, 0]) {
      device.emit({ type: "selectstart", ray: ray(0) });
      device.emit({ type: "selectend", ray: ray(x) });
    }
    expect(click).toHaveBeenCalledTimes(1);
    expect(click.mock.calls[0][0].hit.uv).toEqual([0.123, 0.456]);
    group.dispose();
  });
});

describe("marquee selection", () => {
  it("tracks current centers, poses and stable member IDs across slot reorder and instance edits", () => {
    const camera = new OrthographicCamera();
    const root = new SceneNode(), instances = new SceneNode(), batch = new SceneNode();
    root.addChild(batch);
    root.addChild(instances);
    instances.setLocalBounds(panel);
    instances.renderable = new Renderable({ geometry: "plane", material: "card", instanceTransforms: [...translated(0), ...translated(0.5)] });
    const members = [91, 8, 4].map((batchMemberId, index) => ({
      batchMemberId, sourceBounds: panel, localMatrix: translated(index / 2, index === 2 ? -9 : -3)
    }));
    const pose = new Bounds3([-1, -0.5, 0], [0, 0.5, 0]);
    const options = {
      maxDepth: 5,
      batchMembers: (node: SceneNode) => node === batch ? members : undefined,
      bounds: (_node: SceneNode, _index: number | undefined, id?: string | number) => id === 8 ? pose : undefined
    };
    const box = new SelectionBox(camera, root, { ...options, mode: "center" });
    const start = { x: 0.2, y: 0.2 }, end = { x: -0.2, y: -0.2 };
    const selected = () => box.select(start, end).map(hit => [hit.batchMemberId, hit.instanceId]);
    expect(selected()).toEqual([[91, undefined], [8, undefined], [undefined, 0]]);
    members.reverse();
    members[0].localMatrix = translated(0, -9);
    members[2].localMatrix = translated(0.6);
    instances.renderable.instanceTransforms!.set([...translated(0.5), ...translated(0)]);
    expect(selected()).toEqual([[8, undefined], [undefined, 1]]);
    expect(new SelectionBox(camera, root, options).select(start, end)).toHaveLength(4);
    expect(new SelectionBox(camera, root, { ...options, mode: "contains" }).select(start, end)).toHaveLength(0);
  });

  it("matches independently projected centers across perspective drags and changing positions", () => {
    const camera = new PerspectiveCamera({ fovYRadians: Math.PI / 2, aspect: 2, near: 0.1, far: 100 });
    const carrier = new SceneNode();
    const members = Array.from({ length: 23 }, (_, i) => ({
      batchMemberId: 100 + i, localMatrix: translated(i - 11, -(i % 5 + 1)), sourceBounds: panel
    }));
    const box = new SelectionBox(camera, carrier, { mode: "center", batchMembers: () => members, maxDepth: 4.5 });
    for (const shift of [0, -2.2, 3.7]) {
      carrier.transform.setPosition(shift, 0, 0);
      const expected = members.filter(({ localMatrix }) => {
        // At 90 degrees vertical FOV, the horizontal half-width is twice the forward depth.
        const depth = -localMatrix[14];
        const x = (localMatrix[12] + shift) / (2 * depth);
        return x >= -0.32 && x <= 0.46 && depth <= 4.5;
      }).map(member => member.batchMemberId);
      expect(box.select({ x: 0.46, y: -0.1 }, { x: -0.32, y: 0.1 }).map(hit => hit.batchMemberId)).toEqual(expected);
    }
  });

  it("clips finite depth in reversed perspective and rejects invalid limits", () => {
    const camera = new PerspectiveCamera({ near: 0.1, far: Infinity, depth: { clipRange: "zero-to-one", mode: "reversed" } });
    const node = new SceneNode();
    node.setLocalBounds(panel);
    const select = (maxDepth: number) => new SelectionBox(camera, node, { maxDepth }).select({ x: -1, y: -1 }, { x: 1, y: 1 });
    node.transform.setPosition(0, 0, -4);
    expect(select(3)).toHaveLength(0);
    expect(select(5)).toHaveLength(1);
    expect(() => select(Infinity)).toThrow(/maxDepth/);
  });
});
