import { describe, expect, it } from "vitest";
import { AnimationClip, AnimationMixer, AnimationTrack, AnimationUtils, NumberKeyframeTrack, makeClipAdditive } from "@aura3d/animation";

describe("r187 animation row acceptance", () => {
  it.each([["normal", "additive"], ["additive", "normal"]] as const)("keeps distinct actions in %s/%s creation order (610)", (first, second) => {
    const root = { value: 0 };
    const clip = new AnimationClip({ name: "move", tracks: [NumberKeyframeTrack(".value", [0, 2], [2, 2])] });
    const mixer = new AnimationMixer(undefined, { root });
    const a = mixer.clipAction(clip, root, first).play();
    const b = mixer.clipAction(clip, root, second).play();
    expect(a).not.toBe(b);
    expect(mixer.existingAction(clip, root, first)).toBe(a);
    expect(mixer.existingAction(clip, root, second)).toBe(b);
    expect(mixer.clipAction(clip, root)).toBe(first === "normal" ? a : b);
    mixer.update(0.5);
    expect(root.value).toBeCloseTo(4, 6);

    mixer.uncacheAction(clip, root, first);
    expect(mixer.existingAction(clip, root, first)).toBeUndefined();
    expect(mixer.existingAction(clip, root, second)).toBe(b);
    mixer.uncacheRoot(root);
    expect(mixer.existingAction(clip, root, second)).toBeUndefined();

    const additiveClip = makeClipAdditive(clip);
    expect(mixer.clipAction(additiveClip, root).blendMode).toBe("additive");
    expect(mixer.existingAction(additiveClip, root)).toBe(mixer.clipAction(additiveClip, root, "additive"));
    mixer.clipAction(additiveClip, root, "normal");
    mixer.uncacheClip(additiveClip);
    expect(mixer.existingAction(additiveClip, root, "normal")).toBeUndefined();
    expect(mixer.existingAction(additiveClip, root, "additive")).toBeUndefined();
  });

  it("preserves custom segment boundaries and clip events while optimizing (615, 619)", () => {
    const custom = NumberKeyframeTrack(".custom", [0, 1, 2], [1, 1, 1]).withInterpolant(({ t }) => t);
    const flat = NumberKeyframeTrack(".flat", [0, 1, 2], [3, 3, 3]);
    const clip = new AnimationClip({ name: "custom", tracks: [custom, flat], events: [{ name: "beat", time: 0.75 }] });
    expect(custom.sample(0.5)).toBe(0.5);
    expect(custom.optimize().sample(0.5)).toBe(0.5);
    for (const optimized of [clip.optimize(), AnimationUtils.optimize(clip)]) {
      expect(optimized.events).toEqual(clip.events);
      expect(optimized.tracks[0]!.keyframes).toHaveLength(3);
      expect(optimized.tracks[1]!.keyframes).toHaveLength(2);
      for (const time of [0, 0.5, 1, 1.5, 2]) {
        expect(optimized.tracks[0]!.sample(time)).toBeCloseTo(custom.sample(time), 6);
      }
    }

    const morph = AnimationClip.createFromMorphTargetSequence("blink", [{ name: "open" }, { name: "shut" }], 12);
    const restored = AnimationClip.fromJSON(morph.toJSON());
    expect(restored.toJSON()).toEqual(morph.toJSON());
  });

  it("uses the earliest retained key as a shared subclip origin and supports typed copies (618)", () => {
    const source = new AnimationClip({
      name: "source",
      tracks: [
        NumberKeyframeTrack(".x", [0, 2, 3, 4], [9, 3, 6, 9]),
        new AnimationTrack({ target: ".y", valueType: "scalar", keyframes: [{ time: 2.5, value: 1 }, { time: 3.5, value: 1 }],
          interpolant: ({ time }) => time })
      ],
      events: [{ name: "beat", time: 2.75 }]
    });
    const cut = AnimationUtils.subclip(source, "cut", 30, 120);
    expect(cut.tracks.map((track) => track.keyframes.map(({ time }) => time))).toEqual([[0, 1], [0.5, 1.5]]);
    expect(cut.tracks[1]!.sample(1)).toBe(3);
    expect(cut.events).toEqual([{ name: "beat", time: 0.75 }]);
    const typed = AnimationUtils.convertArray([1, 2], Float32Array);
    expect(typed).toBeInstanceOf(Float32Array);
    expect(AnimationUtils.convertArray(typed, Float32Array)).toBe(typed);
    const copy = AnimationUtils.convertArray(typed, Float32Array, true);
    expect(copy).toEqual(typed);
    expect(copy).not.toBe(typed);
  });
});
