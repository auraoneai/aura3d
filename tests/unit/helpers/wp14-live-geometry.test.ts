import { describe, expect, it, vi } from "vitest";
import { createGameInput } from "../../../packages/engine/src/agent-api/GameRuntimeCore.js";
import { helpers } from "../../../packages/engine/src/agent-api/nodes/helpers.js";
import { mountWorkerHelper } from "../../../packages/engine/src/agent-api/nodes/liveHelpers.js";
import { liveLineBindingFor, publishActorPose, publishFrameCollected, publishHelperPositions, setLiveLightReader, setLiveNodeReader, type ActorPoseNode, type LiveLightState } from "../../../packages/engine/src/contracts/liveLines.js";
import type { AuraApp, AuraLineNode, AuraGroupNode, AuraVec3 } from "../../../packages/engine/src/agent-api/nodes/types.js";
import { DynamicSceneHelper, buildAxesHelper } from "../../../packages/debug/src/SceneHelpers.js";
import { DebugLineCanvasRenderer } from "../../../packages/debug/src/DebugLineCanvasRenderer.js";

function harness(worker = false) {
  const handles = new Map<string, { id: string; tags: readonly string[]; visible: boolean }>();
  const frames = new Set<() => void>();
  let current!: AuraLineNode | AuraGroupNode;
  const target = { id: "target", visible: true, tags: [], traverse(fn: (handle: object) => void) { fn(this); }, bounds: () => ({ min: [0,0,0], max: [1,1,1] }) };
  handles.set(target.id, target);
  const app = {
    execution: { active: worker ? "worker" : "main" },
    onFrame(fn: () => void) { frames.add(fn); return () => frames.delete(fn); },
    nodes: {
      get: (id: string) => handles.get(id), has: (id: string) => handles.has(id),
      add(node: AuraLineNode | AuraGroupNode) {
        current = node;
        const id = node.runtime!.id!;
        const handle = { id, tags: node.runtime!.tags!, visible: true };
        handles.set(id, handle);
        return handle;
      },
      remove: (id: string) => handles.delete(id)
    }
  } as unknown as AuraApp;
  return { app, target, current: () => current, step: () => frames.forEach(fn => fn()), frame: () => publishFrameCollected(app.nodes, () => undefined) };
}
const matrix = (x: number) => [1,0,0,0,0,1,0,0,0,0,1,0,x,0,0,1];
const start = [0,0,0] as const;

describe("WP14 helper geometry", () => {
  it("782–783 samples mirrored animated normals and applies tangent handedness once", () => {
    const h = harness();
    const transform = matrix(0);
    transform[0] = -2; transform[5] = 4;
    const normals = helpers.vertexNormalsOf(h.app, () => ({ positions: [start], normals: [[1,1,0]], transform, length: Math.sqrt(5) }));
    transform[12] = 4;
    h.frame();
    expect(normals.positions).toEqual([[4,0,0],[2,1,0]]);
    transform[0] = 0;
    expect(() => helpers.vertexNormals({ positions: [start], normals: [[1,1,0]], transform })).toThrow(/invertible/);
    for (const sign of [1,-1]) {
      const result = helpers.tangents({ positions: [start], tangents: [[1,0,0,sign]], length: 1, bitangentNormals: [[0,0,1]] }).toJSON();
      expect(result.positions).toEqual([start,[1,0,0],start,[0,sign,0]]);
    }
    normals.dispose();
  });

  it("784 transports all six axis snaps and keeps the orbit radius", () => {
    const pose = { position: [0,0,3], target: start };
    const postMessage = vi.fn();
    const controller = helpers.viewGizmoController({ camera: { presented: () => pose, setPose: vi.fn() } } as never, { duration: 0, posePort: { postMessage } });
    for (const axis of ["+x","-x","+y","-y","+z","-z"] as const) {
      controller.snapTo(axis);
      const result = postMessage.mock.calls.at(-1)![0].pose;
      expect(result.position["xyz".indexOf(axis[1]!)]).toBe(axis[0] === "+" ? 3 : -3);
      expect(Math.hypot(...result.position)).toBe(3);
    }
    controller.dispose();
  });

  it("785–786 updates both arrow children and independently replaces axis colors", () => {
    const h = harness();
    const arrow = helpers.liveArrow(h.app, { dir: [0,-1,0], origin: [2,3,4] });
    arrow.setLength(4);
    arrow.setColor("#123456");
    for (const dir of [[0,-1,0],[1,1,0],[0,1,0]] as const) {
      arrow.setDirection(dir);
      const [shaft,head] = (h.current() as AuraGroupNode).children;
      expect(shaft).toMatchObject({ colors: ["#123456","#123456"] });
      expect(head).toMatchObject({ material: { color: "#123456" } });
      if (head?.kind !== "primitive") throw Error("missing cone");
      const [x,y,z,w] = head.quaternion!;
      const axis = [2*(x*y-w*z),1-2*(x*x+z*z),2*(y*z+w*x)];
      axis.forEach((v,i) => expect(head.position![i]! + v*0.4).toBeCloseTo(i+2+4*dir[i]!/Math.hypot(...dir), 6));
    }
    arrow.dispose();
    const axes = helpers.liveAxes(h.app, { size: 2 });
    expect(axes.positions).toEqual([start,[2,0,0],start,[0,2,0],start,[0,0,2]]);
    axes.setColors(["#ff0000","#ffffff","#0000ff"]);
    expect(liveLineBindingFor(axes.handle)?.initial?.colors?.filter((_,i) => i%2 === 0)).toEqual([[1,0,0,1],[1,1,1,1],[0,0,1,1]]);
    axes.dispose();
  });

  it("787, 791, 796 preserves box and grid topology and guards polar budgets", () => {
    const box = helpers.box3({ min: start, max: [1,2,3] }).toJSON().positions as readonly AuraVec3[];
    expect(new Set(box.map(String)).size).toBe(8);
    expect(new Set(box.filter((_,i) => !(i%2)).map((a,i) => [String(a), String(box[i*2+1])].sort().join("/"))).size).toBe(12);
    expect(() => helpers.box3({ min: start, max: [-1,1,1] })).toThrow();
    for (const divisions of [9,10]) {
      const grid = helpers.grid({ divisions }).toJSON();
      expect(grid.positions).toHaveLength(4*(divisions+1));
      expect(grid.colors!.filter(c => c === "#444444")).toHaveLength(divisions === 9 ? 0 : 4);
    }
    expect(() => helpers.grid({ divisions: 65536 })).toThrow();
    for (const sectors of [0,1]) {
      const polar = helpers.polarGrid({ rings: 2, division: 32, sectors }).toJSON();
      expect(polar.positions).toHaveLength(128);
      expect(new Set(polar.colors).size).toBe(2);
    }
    expect(helpers.polarGrid({ sectors: 0, division: 2 }).toJSON().positions).toHaveLength(32);
    expect(() => helpers.polarGrid({ rings: 262145 })).toThrow();
  });

  it("788 sends viewport aspect and camera changes to a worker as cloneable samples", () => {
    const h = harness(true);
    const viewport = { width: 16, height: 8 };
    const cam = helpers.cameraOf(h.app, { viewport: () => viewport, camera: () => ({ position: start, target: [0,0,-1], near: 1, far: 2, fov: 90 }) });
    expect(Math.abs(cam.positions[0]![0])).toBeCloseTo(2);
    viewport.width = 8;
    h.step();
    const worker = harness();
    const rendered = mountWorkerHelper(worker.app.nodes, structuredClone(h.current()) as AuraLineNode);
    expect(Math.abs(rendered.positions[0]![0])).toBeCloseTo(1);
    rendered.dispose();
    cam.dispose();
  });

  it("789 distinguishes CPU projections and drops disposed readers", () => {
    const read = vi.fn(() => ({ size: 2, origin: [0,1,3] as const }));
    const helper = new DynamicSceneHelper(read, buildAxesHelper);
    const renderer = new DebugLineCanvasRenderer();
    const ctx = new Proxy({}, { get: () => () => {} }) as CanvasRenderingContext2D;
    expect(renderer.render(ctx, helper.lines(), { axis: "xy" })).toMatchObject({ lineCount: 3, bounds: { minY: -3, maxY: -1 } });
    expect(renderer.render(ctx, helper.lines(), { axis: "xz" })).toMatchObject({ lineCount: 3, bounds: { minY: -5, maxY: -3 } });
    helper.dispose();
    expect(() => helper.update()).toThrow();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("790, 792, 795, 798 uses resolved aim, colors and spot angle, and clears hidden glyphs", () => {
    const h = harness();
    let light = "directional";
    let state: LiveLightState = { direction: [1,0,0], position: [2,0,0], color: [1,0,0] };
    setLiveNodeReader(() => h.target.visible ? { kind: "light", light, position: [0,1,0] } : undefined);
    setLiveLightReader(() => state);
    const glyph = helpers.lightOf(h.app,"target",{ unlimitedLength: "migration", wireSphere: true });
    expect(glyph.positions.at(-1)).toEqual([4,0,0]);
    light = "hemisphere";
    state = { ...state, direction: [0,-1,0], groundColor: [0,0,1] };
    h.frame();
    expect(glyph.segmentCount).toBe(12);
    expect(glyph.positions[0]).toEqual([2,-1,0]);
    expect(liveLineBindingFor(glyph.handle)?.initial?.colors?.[2]).toEqual([0,0,1,1]);
    light = "point"; h.frame();
    expect(glyph.segmentCount).toBe(12);
    expect(helpers.pointLight().toJSON().positions).toHaveLength(144);
    light = "spot";
    state = { ...state, spotAngle: Math.PI/4, range: 0 };
    h.frame();
    const [x,y,z] = glyph.positions[0]!;
    expect(y).toBe(-1000);
    expect(Math.hypot(x-2,z)).toBeCloseTo(1000, 6);
    h.target.visible = false; h.frame();
    expect(glyph.segmentCount).toBe(0);
    glyph.dispose();
  });

  it("793 measures transformed vertices and active instances only", () => {
    const h = harness();
    const box = helpers.boxOf(h.app,"target",{ precision: "exact" });
    const geometry = { getAttribute: () => ({ count: 2, getX: (i: number) => i, getY: () => 1, getZ: () => 2 }) };
    for (const count of [2,1,0]) {
      publishFrameCollected(h.app.nodes, () => [{ geometry, instanceCount: count, instanceTransforms: [...matrix(2), ...matrix(6)], modelMatrix: matrix(1) }]);
      if (count) expect(Math.max(...box.positions.map(p => p[0]))).toBe(count === 2 ? 8 : 4);
      else expect(box.segmentCount).toBe(0);
    }
    box.dispose();
  });

  it("794 follows a clipping equation with a translucent two-sided face", () => {
    const h = harness();
    const plane = { normal: [0,2,0] as const, constant: -6 };
    const binding = helpers.planeOf(h.app, plane, { face: true });
    for (const y of [3,5]) {
      plane.constant = -2*y; h.step();
      const [, face] = (h.current() as AuraGroupNode).children;
      expect(face).toMatchObject({ material: { opacity: 0.2, depthWrite: false, doubleSided: true } });
      if (face?.kind !== "primitive") throw Error("missing plane");
      for (const p of face.geometry!.positions as readonly AuraVec3[]) expect(p[1]).toBe(y);
    }
    binding.dispose();
  });

  it("797 samples the worker pose, reuses joint buffers and clears a hidden actor", () => {
    const host = harness(true), worker = harness();
    const bones = helpers.skeletonOf(host.app, "target");
    const transported = structuredClone(host.current()) as AuraLineNode;
    const rendered = mountWorkerHelper(worker.app.nodes, transported);
    const root: ActorPoseNode = { name: "hip", parent: null, userData: {}, transform: { worldMatrix: matrix(0) } };
    const joint = matrix(0);
    const child = { ...root, name: "foot", parent: root, transform: { worldMatrix: joint } };
    const actor = { id: "target", pipeline: { asset: {}, resources: { scene: { traverse(fn: (n: ActorPoseNode) => void) { fn(root); fn(child); }, updateWorldTransforms() {} } } } };
    setLiveNodeReader(() => worker.target.visible ? {} : undefined);
    const samples = [];
    for (const x of [1,1,3,4]) {
      joint[12] = x;
      publishActorPose(worker.app.nodes, actor, matrix(10));
      worker.frame();
      samples.push(rendered.positions[0]);
      publishHelperPositions(host.app.nodes, structuredClone([{ token: transported.runtime!.tags![0]!, positions: rendered.positions }]));
      expect(bones.positions).toEqual([[10+x,0,0],[10,0,0]]);
    }
    expect(samples[0]).toBe(samples[2]);
    worker.target.visible = false;
    worker.frame();
    expect(rendered.segmentCount).toBe(0);
    rendered.dispose(); bones.dispose();
  });
});

it.each([1,2])("784 keys, overlay composition and disposal at DPR %i", ratio => {
  const listeners = new Map<string, (ev: object) => void>();
  const drawImage = vi.fn(), scale = vi.fn();
  const ctx = new Proxy({ drawImage, scale }, { get: (t,k) => Reflect.get(t,k) ?? (() => {}) });
  const element = {
    style: { left: "0", top: "0" }, width: 0, height: 0, getContext: () => ctx, setAttribute: vi.fn(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    addEventListener: (key: string, fn: (event: object) => void) => listeners.set(key, fn),
    removeEventListener: (key: string) => listeners.delete(key), remove: vi.fn()
  };
  const canvas = { parentNode: { insertBefore: vi.fn() }, width: 600*ratio, height: 400*ratio,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 400 }) };
  const document = { createElement: vi.fn(() => ({ ...element })).mockReturnValueOnce(element) };
  const setPose = vi.fn();
  vi.stubGlobal("devicePixelRatio", ratio);
  vi.stubGlobal("document", document);
  try {
    const app = { canvas, nodes: {}, onFrame: () => () => {}, camera: { presented: () => ({ position: [0,0,4], target: start }), setPose } };
    const gizmo = helpers.viewGizmo(app as never, { duration: 0, size: 100, margin: 10 });
    const target = new EventTarget();
    const input = createGameInput({ actions: { fire: ["KeyX"], jump: ["KeyJ"] }, target });
    const press = (key: string) => {
      const event = Object.assign(new Event("keydown"), { key, code: "Key" + key.toUpperCase(), composedPath: () => [element] });
      target.dispatchEvent(event);
    };
    press("x");
    press("j");
    expect(input.held("fire")).toBe(false);
    expect(input.held("jump")).toBe(true);
    for (const key of ["x","y","z"]) for (const shiftKey of [false,true]) {
      const stopPropagation = vi.fn();
      listeners.get("keydown")!({ key, shiftKey, preventDefault: vi.fn(), stopPropagation });
      expect(stopPropagation).toHaveBeenCalledOnce();
      expect(setPose.mock.calls.at(-1)![0].position["xyz".indexOf(key)]).toBe(shiftKey ? -4 : 4);
    }
    expect(element.width).toBe(100*ratio);
    expect(drawImage).not.toHaveBeenCalled();
    expect(gizmo.capture().width).toBe(600*ratio);
    expect(drawImage).toHaveBeenLastCalledWith(element,490,290,100,100);
    expect(scale).toHaveBeenCalledWith(ratio,ratio);
    gizmo.setVisible(false);
    gizmo.capture();
    expect(drawImage).toHaveBeenCalledTimes(3);
    gizmo.setVisible(true);
    gizmo.dispose();
    press("x");
    expect(input.held("fire")).toBe(true);
    input.dispose();
    expect(element.remove).toHaveBeenCalledOnce();
    expect(listeners.size).toBe(0);
  } finally { vi.unstubAllGlobals(); }
});

it("782, 793 use submitted morphs, palettes and active index range in the same frame", () => {
  const h = harness();
  const normals = helpers.vertexNormalsOf(h.app,"target",{ length: 1 });
  const box = helpers.boxOf(h.app,"target",{ precision: "exact" });
  const values: Record<string, number[]> = { position: [1,0,0], normal: [1,0,0], joints: [0,0,0,0], weights: [1,0,0,0] };
  const geometry = {
    indexBuffer: { data: [1,0,0] }, drawRange: { start: 1, count: 2 },
    getAttribute(name: string) {
      const v = values[name]!;
      return { count: 2, getX: (i: number) => i ? 999 : v[0]!, getY: () => v[1]!, getZ: () => v[2]!, getComponent: (_: number, c: number) => v[c]! };
    }
  };
  for (const x of [2,7]) {
    const pose = new Float32Array(matrix(x));
    pose[0] = 0; pose[1] = 1; pose[4] = -1; pose[5] = 0;
    const modelMatrix = matrix(0);
    modelMatrix[0] = -2; modelMatrix[5] = 3;
    publishFrameCollected(h.app.nodes, () => [{ geometry, modelMatrix, morphTargets: [{ positions: [[2,0,0]] }], morphWeights: [0.5], skinning: { jointCount: 1, matrices: pose } }]);
    expect(normals.positions).toEqual([[-2*x,6,0],[-2*x,7,0]]);
    expect(box.positions).toEqual(Array(24).fill([-2*x,6,0]));
  }
  h.target.visible = false; h.frame();
  expect(normals.segmentCount).toBe(0);
  normals.dispose(); box.dispose();
});

it("streams mesh normals matching the static helper through reflection, shear and translation", () => {
  const h = harness();
  const live = helpers.vertexNormalsOf(h.app, "target", { length: 2 });
  const positions: AuraVec3[] = [[1,2,3], [0,0,0], [-2,3,1]];
  const normals: AuraVec3[] = [[1,2,3], [0,0,0], [-1,1,0]];
  const geometry = {
    getAttribute(name: string) {
      const data = name === "position" ? positions : normals;
      return { count: data.length, getX: (i: number) => data[i]![0], getY: (i: number) => data[i]![1], getZ: (i: number) => data[i]![2] };
    }
  };
  for (const transform of [undefined, [-2,1,0,0, 0,3,2,0, 0,0,4,0, 5,6,7,1]]) {
    publishFrameCollected(h.app.nodes, () => [{ geometry, modelMatrix: transform }]);
    const expected = helpers.vertexNormals({ positions, normals, transform, length: 2 }).toJSON().positions;
    expect(live.segmentCount).toBe(2);
    expect(live.positions.flat()).toEqual([...expected].flat().map(x => expect.closeTo(x, 10)));
  }
  const singular = matrix(1);
  singular[0] = 0;
  const last = live.positions;
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    publishFrameCollected(h.app.nodes, () => [{ geometry, modelMatrix: singular }]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/invertible/));
    expect(live.positions).toBe(last);
  } finally { warn.mockRestore(); }
  live.dispose();
});
