import { expect, it } from "vitest";
import {
  AnimationClip, AnimationMixer, BezierKeyframeTrack, CcdIkDebugLines, CcdIkSolver, composeMat4, NodeSkeleton, poseSkeletonFromClip, retargetClip, Skeleton, VectorKeyframeTrack,
  MD2Character, MD2CharacterComplex, NumberKeyframeTrack, PropertyBinding,
  convertArray, createMorphRangeAction, createPropertyAccumulator, subclip
} from "@aura3d/animation";
import { CcdIkDebugLines as BrowserCcdIkDebugLines } from "../../../packages/animation/src/browser-index.js";

import { SceneNode } from "@aura3d/scene";
import { solveCcdIk } from "../../../packages/animation/src/pose/CcdIkConstraint.js";
import { bindSkeleton } from "../../../packages/animation/src/pose/SkeletonBinding.js";

it.each([true, false])("keeps both action modes independent (normal first %s)", normalFirst => {
  const root = { x: 10 };
  const clip = new AnimationClip({ name: "pose", tracks: [NumberKeyframeTrack(".x", [0, 1], [2, 2])] });
  const mixer = new AnimationMixer();
  mixer.clipAction(clip, root, normalFirst ? "normal" : "additive").play();
  const base = mixer.clipAction(clip, root).play();
  const delta = mixer.clipAction(clip, root, "additive").play();
  expect(base).not.toBe(delta);
  mixer.update(0.1);
  expect(root.x).toBeCloseTo(4, 6);
  mixer.uncacheAction(clip, root, "additive");
  expect(mixer.existingAction(clip, root, "additive")).toBeUndefined();
  expect(mixer.existingAction(clip, root)).toBe(base);
  mixer.update(0);
  expect(root.x).toBe(2);
  mixer.uncacheRoot(root);
  expect(root.x).toBe(10);
});

it("saves, blends, adds and restores independent bindings across frames", () => {
  const root = { x: 17, q: [0, 0, 0, 1], state: "rest" };
  const x = createPropertyAccumulator(new PropertyBinding(root, ".x"), "scalar", 1);
  x.save();
  x.accumulate(2, 0.5);
  x.accumulate(6, 0.5);
  x.accumulateAdditive(1);
  x.apply();
  expect(root.x).toBe(5);
  x.accumulate(3);
  x.apply();
  expect(root.x).toBe(3);
  x.restore();
  expect(root.x).toBe(17);
  const q = createPropertyAccumulator(new PropertyBinding(root, ".q"), "quaternion", 4);
  q.accumulate([0, 0, 0, 1], 0.5);
  q.accumulate([0, 0, 1, 0], 0.5);
  q.accumulateAdditive([0, 0, Math.SQRT1_2, Math.SQRT1_2]);
  q.apply();
  expect(root.q[2]).toBeCloseTo(1, 6);
  q.restore();
  expect(root.q).toEqual([0, 0, 0, 1]);
  const state = createPropertyAccumulator(new PropertyBinding(root, ".state"), "string", 1);
  state.accumulate("start", 0.25);
  state.apply();
  expect(root.state).toBe("rest");
  state.accumulate("start");
  state.apply();
  expect(root.state).toBe("start");
  state.restore();
  expect(root.state).toBe("rest");
});

it("rebases all tracks and events together and supports typed copies", () => {
  const clip = new AnimationClip({ name: "keys", tracks: [
    NumberKeyframeTrack(".y", [0, 2.5], [0, 4]), NumberKeyframeTrack(".x", [0, 2, 3, 4], [0, 1, 2, 3])
  ], events: [{ name: "marker", time: 2.75 }] });
  const part = subclip(clip, "cut", 30, 120, 30);
  const times = convertArray(part.tracks[1]!.keyframes.map(k => k.time), Float32Array);
  expect(times).toEqual(new Float32Array([0, 1]));
  expect(convertArray(times, Float32Array)).toBe(times);
  expect(convertArray(times, Float32Array, true)).not.toBe(times);
  expect(part.tracks[0]!.keyframes[0]!.time).toBe(0.5);
  expect(part.events[0]!.time).toBe(0.75);
});

it("blends disjoint morph ranges and plays backwards", () => {
  const mixer = new AnimationMixer();
  const root = { morphTargetInfluences: [0, 0, 0, 0, 0, 0] };
  const targets = root.morphTargetInfluences.map((_, i) => ({ name: String(i) }));
  createMorphRangeAction(mixer, root, "a", targets, { start: 0, end: 2, fps: 4 }).setEffectiveWeight(0.25).play();
  createMorphRangeAction(mixer, root, "b", targets, { start: 3, end: 5, fps: 4 }).setEffectiveTimeScale(-1).setEffectiveWeight(0.75).play();
  mixer.update(0.25);
  expect(root.morphTargetInfluences).toEqual([0, 0.25, 0, 0, 0, 0.75]);
  mixer.update(0.25);
  expect(root.morphTargetInfluences).toEqual([0, 0, 0.25, 0, 0.75, 0]);
});

function fixture() {
  const part = () => ({ visible: true, renderable: { morphWeights: [0, 0, 0, 0, 0] } });
  const body = part(), hat = part(), scarf = part(), blue = part().renderable;
  const character = new MD2Character({ body, attachments: { hat, scarf }, skins: { blue }, initial: "still", ranges: {
    still: { start: 0, end: 0, fps: 1 }, stride: { start: 1, end: 3, fps: 5 },
    pivot: { start: 3, end: 4, fps: 3 }, duck: { start: 4, end: 5, fps: 3 }
  } });
  return { character, body, hat, scarf, blue };
}

it("synchronizes MD2 skin and accessory changes without replacing part buffers", () => {
  const { character, body, hat, scarf, blue } = fixture();
  const weights = scarf.renderable.morphWeights;
  character.play("stride");
  character.selectAttachment("hat");
  character.update(0.3);
  character.selectSkin("blue");
  character.selectAttachment("scarf");
  expect(hat.visible).toBe(false);
  expect(scarf.visible).toBe(true);
  expect(body.renderable).toBe(blue);
  expect(weights).toEqual([0, 0.5, 0.5, 0, 0]);
  character.playbackRate = -2;
  character.update(0.1);
  expect(scarf.renderable.morphWeights).toBe(weights);
  expect(weights).toEqual([0.5, 0.5, 0, 0, 0]);
  expect(blue.morphWeights).toEqual(weights);
});

it("replays turning, forward, reverse and crouch identically at 30 and 60 Hz", () => {
  function replay(hz: number) {
    const { character, body } = fixture();
    const controller = new MD2CharacterComplex(character, { idle: "still", walk: "stride", crouch: "duck", turn: "pivot", speed: 3, turnRate: 1.2 });
    return [{ forward: 1 }, { turn: -1 }, { forward: -1, turn: 1 }, { crouch: true, forward: 1 }].map(input => {
      for (let i = 0; i < hz / 2; i++) controller.update(1 / hz, input);
      return [controller.x, controller.z, controller.yaw, ...body.renderable.morphWeights];
    });
  }
  const a = replay(30), b = replay(60);
  expect(a[0]![1]).toBeCloseTo(1.5);
  expect(a[1]![2]).toBeCloseTo(-0.6);
  expect(a[3]![5]).toBe(0);
  a.forEach((frame, i) => frame.forEach((v, j) => expect(v).toBeCloseTo(b[i]![j]!, 6)));
});

it("shares one live palette across passes, skips unchanged joints and detaches clones", () => {
  const nodes: SceneNode[] = [];
  for (let i = 0; i < 128; i++) {
    const node = new SceneNode({ name: String(i) });
    node.transform.setPosition(0.25, 0, 0);
    nodes.at(-1)?.addChild(node);
    nodes.push(node);
  }
  const skeleton = new NodeSkeleton(nodes);
  const destination = {};
  let writes = 0;
  const upload = (values: Float32Array) => {
    writes++;
    for (let i = 0; i < nodes.length; i++) expect(values[i * 16 + 12]).toBeCloseTo(writes === 1 ? 0 : (i + 1) * 0.25, 4);
  };
  skeleton.uploadPalette(destination, upload);
  nodes.forEach(n => n.transform.setPosition(0.5, 0, 0));
  const copy = skeleton.clone();
  copy.bones[0]!.translation = [8, 0, 0];
  expect(skeleton.bones[0]!.translation[0]).toBe(0.5);
  for (let i = 0; i < 120; i++) skeleton.uploadPalette(destination, upload);
  expect(writes).toBe(2);
  skeleton.pose();
  expect(nodes.at(-1)!.transform.position[0]).toBe(0.25);
});

it("retargets a trimmed stance across transformed parents without mutating the source", () => {
  const source = new Skeleton([{ name: "hip", parentIndex: -1 }, { name: "foot", parentIndex: 0, translation: [0, -1, 0] }]);
  const target = new Skeleton([{ name: "base", parentIndex: -1 }, { name: "pad", parentIndex: 0, translation: [0, -4, 0] }]);
  const clip = new AnimationClip({ name: "stance", tracks: [VectorKeyframeTrack("hip.translation", [0, 2], [0, 1, 0, 2, 1, 0])] });
  const remapped = retargetClip(target, source, clip, {
    sourceParentWorld: composeMat4([2, 1, 0], [0, 0, 0, 1], [2, 2, 2]),
    targetParentWorld: composeMat4([-1, 1, 0], [0, 0, 0, 1], [0.5, 0.5, 0.5]),
    names: { base: "hip", pad: "foot" }, fps: 120, trim: [0.5, 1.5]
  });
  for (let i = 0; i < 120; i++) {
    const t = i / 119 * remapped.duration;
    poseSkeletonFromClip(target, remapped, t);
    const foot = target.boneWorldPositions()[1]!;
    expect(foot[0] * 0.5 - 1).toBeCloseTo(3 + 2 * t, 4);
    expect(foot[1] * 0.5 + 1).toBeCloseTo(1, 4);
  }
  expect(source.bones[0]!.translation).toEqual([0, 0, 0]);
});

it("draws post-solve CCD segments in the same reflected world frame as the actor", () => {
  const binding = bindSkeleton({
    joints: [0, 1], parentIndices: [-1, 0],
    resolveNode: i => ({ name: i ? "end" : "start", position: [i, 0, 0], scale: [1, 1, 1], rotation: [0, 0, 0, 1] })
  });
  const lines: number[][] = [];
  const result = solveCcdIk(binding.restPose, binding, composeMat4([5, 2, 0], [0, 0, 0, 1], [-2, 3, 1]), {
    chain: ["start", "end"], iterations: 1,
    drawSegment: (a, b) => lines.push([...a, ...b])
  }, [5, 5, 0]);
  expect(result.tipError).toBeLessThan(0.001);
  expect(lines.length).toBe(2);
  expect(lines[0]![4]).toBeCloseTo(5, 5);
  expect(lines[0]![3]).toBeCloseTo(5, 5);
});

it("inverts asymmetric Bezier key time at 101 independent sample points", () => {
  const track = BezierKeyframeTrack(".x", [0, 1], [0, 3], { outTangents: [0.07, 5, 1, 3], inTangents: [0, 0, 0.68, -2] });
  function cubic(t: number, a: number, b: number, c: number) {
    return 3 * t * (1 - t) ** 2 * a + 3 * t ** 2 * (1 - t) * b + t ** 3 * c;
  }
  for (let i = 0; i <= 100; i++) {
    let low = 0, high = 1;
    for (let n = 0; n < 50; n++) {
      const t = (low + high) / 2;
      if (cubic(t, 0.07, 0.68, 1) < i / 100) low = t;
      else high = t;
    }
    expect(track.sample(i / 100)).toBeCloseTo(cubic(high, 5, -2, 3), 5);
  }
});

it("keeps a paused pose through attachment remount and seeks through the implicit base frame", () => {
  const { character, scarf } = fixture();
  character.play("stride");
  character.seek(0.25);
  character.playbackRate = 0;
  character.selectAttachment("scarf");
  character.selectAttachment();
  expect(scarf.visible).toBe(false);
  character.update(12);
  character.selectAttachment("scarf");
  expect(scarf.renderable.morphWeights).toEqual([0, 0.75, 0.25, 0, 0]);
  character.play("still");
  expect(scarf.renderable.morphWeights).toEqual([0, 0, 0, 0, 0]);
});

it("exports CcdIkDebugLines from browser-index and skips solver passes when blend is zero (R187-621)", () => {
  expect(BrowserCcdIkDebugLines).toBe(CcdIkDebugLines);
  const skeleton = new Skeleton([
    { name: "upper", parentIndex: -1 },
    { name: "fore", parentIndex: 0, translation: [0, 1, 0] },
    { name: "hand", parentIndex: 1, translation: [0, 1, 0] }
  ]);
  const solver = new CcdIkSolver(skeleton, [{
    effector: "hand",
    target: [1, 1, 0],
    links: [{ bone: "fore" }, { bone: "upper" }],
    iterations: 20
  }]);
  const [zeroBlend] = solver.update(0);
  expect(zeroBlend!.iterations).toBe(0);
  expect(skeleton.bones[0]!.rotation).toEqual([0, 0, 0, 1]);
  expect(skeleton.bones[1]!.rotation).toEqual([0, 0, 0, 1]);
});
