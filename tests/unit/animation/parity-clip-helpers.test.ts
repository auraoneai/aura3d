import { describe, expect, it } from "vitest";
import {
  AnimationClip,
  AnimationClipCreator,
  AnimationMixer,
  AnimationUtils,
  NumberKeyframeTrack,
  VectorKeyframeTrack,
  createClipFromMorphTargetSequence,
  createClipsFromMorphTargetSequences,
  findClipByName,
  flattenJSON
} from "@aura3d/animation";
import { Scene } from "@aura3d/scene";

const clipOf = (name: string, times: number[], values: number[], duration?: number): AnimationClip =>
  new AnimationClip({ name, ...(duration !== undefined ? { duration } : {}), tracks: [NumberKeyframeTrack("a.v", times, values)] });

describe("AnimationClip helpers", () => {
  it("finds a clip by name in a list or in an object's animations", () => {
    const walk = clipOf("Walk", [0, 1], [0, 1]);
    const run = clipOf("Run", [0, 1], [0, 2]);
    expect(AnimationClip.findByName([walk, run], "Run")).toBe(run);
    expect(findClipByName({ animations: [walk, run] }, "Walk")).toBe(walk);
    expect(AnimationClip.findByName([walk], "Jump")).toBeUndefined();
    expect(findClipByName({}, "Walk")).toBeUndefined();
  });

  it("resetDuration fits the duration to the last keyframe", () => {
    const padded = new AnimationClip({ name: "padded", duration: 5, tracks: [NumberKeyframeTrack("a.v", [0, 2], [0, 1])], events: [{ name: "mid", time: 1 }, { name: "late", time: 4 }] });
    const tight = padded.resetDuration();
    expect(tight.duration).toBe(2);
    expect(tight.events.map(event => event.name)).toEqual(["mid"]);
    expect(padded.duration).toBe(5);
    expect(tight.resetDuration()).toBe(tight);
  });

  it("optimize, validate and trim work on every track", () => {
    const clip = new AnimationClip({ name: "c", tracks: [
      NumberKeyframeTrack("a.v", [0, 1, 2, 3], [4, 4, 4, 8]),
      NumberKeyframeTrack("b.v", [0, 3], [0, 1])
    ] });
    const lean = clip.optimize();
    expect(lean.tracks[0]!.times).toEqual([0, 2, 3]);
    expect(lean.tracks[1]).toBe(clip.tracks[1]);
    expect(lean.duration).toBe(3);
    expect(lean.optimize()).toBe(lean);
    expect(clip.validate()).toBe(true);
    (clip.tracks[1]!.keyframes as unknown as { time: number }[])[1]!.time = -1;
    expect(clip.validate()).toBe(false);
    expect(lean.trim()).toBe(lean); // nothing outside the duration
  });

  it("clone copies tracks and events and parse reads serialized data", () => {
    const clip = new AnimationClip({ name: "c", tracks: [VectorKeyframeTrack("a.p", [0, 1], [0, 0, 0, 1, 2, 3])], events: [{ name: "hit", time: 0.5 }] });
    const copy = clip.clone();
    expect(copy).not.toBe(clip);
    expect(copy.toJSON()).toEqual(clip.toJSON());
    expect(copy.tracks[0]).not.toBe(clip.tracks[0]);
    expect(AnimationClip.parse(JSON.parse(JSON.stringify(clip.toJSON()))).toJSON()).toEqual(clip.toJSON());
  });
});

describe("morph target sequence clips", () => {
  const face = () => ({ name: "face", morphTargetDictionary: { open: 0, half: 1, shut: 2 }, morphTargetInfluences: [0, 0, 0] });

  it("plays the targets one after another and loops without a jump", () => {
    const clip = createClipFromMorphTargetSequence("blink", [{ name: "open" }, { name: "half" }, { name: "shut" }], 10);
    expect(clip.duration).toBeCloseTo(0.3, 12);
    expect(clip.tracks.map(track => track.target)).toEqual([
      ".morphTargetInfluences[open]", ".morphTargetInfluences[half]", ".morphTargetInfluences[shut]"
    ]);
    const node = face();
    const mixer = new AnimationMixer(undefined, { root: node });
    const action = mixer.clipAction(clip).play();
    const at = (time: number): number[] => {
      action.time = time;
      mixer.update(0);
      return [...node.morphTargetInfluences];
    };
    expect(at(0)).toEqual([1, 0, 0]);
    expect(at(0.1)).toEqual([0, 1, 0]);
    expect(at(0.2)).toEqual([0, 0, 1]);
    const between = at(0.05);
    expect(between[0]).toBeCloseTo(0.5, 12);
    expect(between[1]).toBeCloseTo(0.5, 12);
    expect(between[2]).toBe(0);
    // Past the last frame the sequence fades back to the first one.
    const wrapping = at(0.25);
    expect(wrapping[2]).toBeCloseTo(0.5, 12);
    expect(wrapping[0]).toBeCloseTo(0.5, 12);
    // The weights always add up to 1, so the mesh is never blank or doubled.
    for (const time of [0.03, 0.12, 0.19, 0.27]) expect(at(time).reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 12);
  });

  it("holds the last frame when the sequence does not loop", () => {
    const clip = AnimationClip.createFromMorphTargetSequence("blink", [{ name: "open" }, { name: "half" }, { name: "shut" }], 10, true);
    expect(clip.duration).toBeCloseTo(0.2, 12);
    const node = face();
    const mixer = new AnimationMixer(undefined, { root: node });
    const action = mixer.clipAction(clip).setLoop("once").play();
    action.clampWhenFinished = true;
    mixer.update(1);
    expect(node.morphTargetInfluences).toEqual([0, 0, 1]);
    expect(() => createClipFromMorphTargetSequence("none", [], 10)).toThrow();
    expect(() => createClipFromMorphTargetSequence("bad", [{ name: "open" }], 0)).toThrow();
  });

  it("groups numbered targets into one clip each", () => {
    const targets = ["walk_001", "walk_002", "walk_003", "run001", "run002", "idle", "7"].map(name => ({ name }));
    const clips = AnimationClip.createClipsFromMorphTargetSequences(targets, 24);
    expect(clips.map(clip => [clip.name, clip.tracks.length])).toEqual([["walk", 3], ["run", 2]]);
    expect(clips[0]!.duration).toBeCloseTo(3 / 24, 12);
    expect(createClipsFromMorphTargetSequences(targets, 24, true)[0]!.duration).toBeCloseTo(2 / 24, 12);
  });
});

describe("flattenJSON", () => {
  it("collects one property into times and flat values", () => {
    const keys = [
      { time: 0, pos: [0, 0, 0], opacity: 1 },
      { time: 0.5, opacity: 0.5 },
      { time: 1, pos: { toArray: () => [1, 2, 3] }, opacity: 0 }
    ];
    const times: number[] = [];
    const values: number[] = [];
    flattenJSON(keys, times, values, "pos");
    expect(times).toEqual([0, 1]);
    expect(values).toEqual([0, 0, 0, 1, 2, 3]);
    const track = VectorKeyframeTrack("hand.position", times, values);
    expect(track.sample(0.5)).toEqual([0.5, 1, 1.5]);

    const opacityTimes: number[] = [];
    const opacity: number[] = [];
    AnimationUtils.flattenJSON(keys, opacityTimes, opacity, "opacity");
    expect(opacityTimes).toEqual([0, 0.5, 1]);
    expect(opacity).toEqual([1, 0.5, 0]);
    expect(() => flattenJSON([{ time: Number.NaN, v: 1 }], [], [], "v")).toThrow();
    expect(() => flattenJSON([{ time: 0, v: { nested: true } }], [], [], "v")).toThrow();
  });
});

describe("AnimationClipCreator", () => {
  it("rotation: one full turn of a scene node about the chosen axis", () => {
    const scene = new Scene();
    const node = scene.createGroup({ name: "propeller" });
    scene.root.addChild(node);
    const clip = AnimationClipCreator.createRotationAnimation(4, "y");
    expect(clip.duration).toBe(4);
    const mixer = new AnimationMixer(undefined, { root: node });
    const action = mixer.clipAction(clip).play();
    const yawAt = (time: number): readonly number[] => {
      action.time = time;
      mixer.update(0);
      return node.transform.rotation;
    };
    // A quarter turn about Y after a quarter of the period.
    const quarter = yawAt(1);
    expect(quarter[0]).toBeCloseTo(0, 12);
    expect(quarter[1]).toBeCloseTo(Math.sin(Math.PI / 4), 12);
    expect(quarter[3]).toBeCloseTo(Math.cos(Math.PI / 4), 12);
    // An eighth of a turn half-way through the first segment: the rate is constant.
    expect(yawAt(0.5)[1]).toBeCloseTo(Math.sin(Math.PI / 8), 12);
    const half = yawAt(2);
    expect(Math.abs(half[1]!)).toBeCloseTo(1, 12);
    expect(mixer.snapshot().applyErrors).toEqual([]);
    expect(() => AnimationClipCreator.createRotationAnimation(0)).toThrow();
  });

  it("scale axis: doubles one axis of a scene node", () => {
    const scene = new Scene();
    const node = scene.createGroup({ name: "bar" });
    const mixer = new AnimationMixer(undefined, { root: node });
    const action = mixer.clipAction(AnimationClipCreator.createScaleAxisAnimation(2, "y")).play();
    action.time = 1;
    mixer.update(0);
    expect([...node.transform.scale]).toEqual([1, 1.5, 1]);
    // The node's cached matrix follows the change.
    node.updateWorldTransform();
    expect(node.transform.localMatrix[5]).toBeCloseTo(1.5, 12);
  });

  it("pulsation alternates between 1 and 1 + pulseScale; shake stays within its scale and loops", () => {
    const pulse = AnimationClipCreator.createPulsationAnimation(1, 0.25);
    const track = pulse.tracks[0]!;
    expect(track.target).toBe(".scale");
    expect(track.sample(0)).toEqual([1, 1, 1]);
    expect(track.sample(0.1)).toEqual([1.25, 1.25, 1.25]);
    expect(track.sample(0.2)).toEqual([1, 1, 1]);

    const shake = AnimationClipCreator.createShakeAnimation(1, [0.2, 0.1, 0]);
    const keys = shake.tracks[0]!.keyframes;
    expect(keys).toHaveLength(11);
    expect(keys[0]!.value).toEqual([0, 0, 0]);
    expect(keys.at(-1)!.value).toEqual([0, 0, 0]);
    for (const key of keys) {
      const [x, y, z] = key.value as number[];
      expect(Math.abs(x!)).toBeLessThanOrEqual(0.2);
      expect(Math.abs(y!)).toBeLessThanOrEqual(0.1);
      expect(z).toBe(0);
    }
    expect(keys.some(key => Math.abs((key.value as number[])[0]!) > 0.05)).toBe(true);
    // An unused axis is a plain zero, so the clip survives a JSON round trip and action capture.
    expect(keys.every(key => Object.is((key.value as number[])[2], 0))).toBe(true);
    expect(() => new AnimationMixer().clipAction(shake).play().serialize()).not.toThrow();
    // Deterministic: the same arguments give the same clip.
    expect(AnimationClipCreator.createShakeAnimation(1, [0.2, 0.1, 0]).toJSON()).toEqual(shake.toJSON());
  });

  it("visibility and material colour step through their values", () => {
    const object = { name: "lamp", visible: true, material: { color: [0, 0, 0] } };
    const mixer = new AnimationMixer(undefined, { root: object });
    const blink = mixer.clipAction(AnimationClipCreator.createVisibilityAnimation(0.5)).play();
    blink.time = 0.25;
    mixer.update(0);
    expect(object.visible).toBe(true);
    blink.time = 0.75;
    mixer.update(0);
    expect(object.visible).toBe(false);
    blink.stop();

    const colours = mixer.clipAction(AnimationClipCreator.createMaterialColorAnimation(2, [[1, 0, 0], [0, 1, 0], [0, 0, 1]])).play();
    colours.time = 0.5;
    mixer.update(0);
    expect(object.material.color).toEqual([0.5, 0.5, 0]);
    colours.time = 2;
    mixer.update(0);
    expect(object.material.color).toEqual([0, 0, 1]);
    expect(() => AnimationClipCreator.createMaterialColorAnimation(1, [])).toThrow();
  });
});
