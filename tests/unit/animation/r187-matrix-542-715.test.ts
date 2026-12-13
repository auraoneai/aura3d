import { describe, expect, it } from "vitest";
import {
  AnimationClip, AnimationClipCreator, AnimationMixer, AnimationObjectGroup, AnimationTrack, AnimationUtils, BezierKeyframeTrack, BooleanKeyframeTrack,
  ColorKeyframeTrack, NumberKeyframeTrack, QuaternionKeyframeTrack, StringKeyframeTrack, VectorKeyframeTrack, makeClipAdditive
} from "@aura3d/animation";

describe("r187 animation row acceptance", () => {
  it("matches ending derivatives and the wrap tangent within 1e-3 (611)", () => {
    const track = NumberKeyframeTrack(".value", [0, 1, 2, 4], [0, 1, -2, 0], "smooth");
    const h = 1e-5;
    const sample = (t: number, ending: "zero-slope" | "zero-curvature" | "wrap-around") =>
      track.sample(t, { start: ending, end: ending }) as number;
    const start = (ending: "zero-slope" | "wrap-around") => (sample(h, ending) - sample(0, ending)) / h;
    const end = (ending: "zero-slope" | "wrap-around") => (sample(4, ending) - sample(4 - h, ending)) / h;
    expect(Math.abs(start("zero-slope"))).toBeLessThan(1e-3);
    expect(Math.abs(end("zero-slope"))).toBeLessThan(1e-3);
    const flat = (t: number) => sample(t, "zero-curvature");
    expect(Math.abs((flat(2 * h) - 2 * flat(h) + flat(0)) / (h * h))).toBeLessThan(1e-3);
    expect(Math.abs((flat(4) - 2 * flat(4 - h) + flat(4 - 2 * h)) / (h * h))).toBeLessThan(1e-3);
    expect(Math.abs(start("wrap-around") - end("wrap-around"))).toBeLessThan(1e-3);
    expect(Math.abs(start("wrap-around") - 1)).toBeLessThan(1e-3);
  });

  it("matches independent asymmetric Bezier inversion and exact discrete changes (612)", () => {
    const track = BezierKeyframeTrack(".value", [0, 1], [0, 4], {
      outTangents: [0.2, 5, 1, 4], inTangents: [0, 0, 0.7, -2]
    });
    const cubic = (u: number, a: number, b: number, c: number) =>
      3 * (1 - u) ** 2 * u * a + 3 * (1 - u) * u ** 2 * b + u ** 3 * c;
    for (let i = 0; i <= 100; i++) {
      const time = i / 100;
      let lo = 0, hi = 1;
      for (let step = 0; step < 48; step++) {
        const mid = (lo + hi) / 2;
        if (cubic(mid, 0.2, 0.7, 1) < time) lo = mid;
        else hi = mid;
      }
      expect(Math.abs((track.sample(time) as number) - cubic((lo + hi) / 2, 5, -2, 4))).toBeLessThan(1e-5);
    }
    const step = NumberKeyframeTrack(".value", [0, 1, 2], [1, 2, 3], "step");
    expect([step.sample(1 - 1e-8), step.sample(1), step.sample(1 + 1e-8)]).toEqual([1, 2, 2]);
  });

  it.each(["repeat", "pingpong"] as const)("matches stepped reverse crossings and finishes once (%s, 613)", mode => {
    const run = (deltas: readonly number[]) => {
      const root = { value: -1 };
      const mixer = new AnimationMixer(undefined, { root });
      const clip = new AnimationClip({ name: mode, tracks: [NumberKeyframeTrack(".value", [0, 1], [0, 1])] });
      const action = mixer.clipAction(clip).setLoop(mode, 4).play();
      action.clampWhenFinished = true;
      action.time = 0.75;
      let loops = 0;
      const finished: number[] = [];
      mixer.addEventListener("loop", event => { loops += event.loopDelta; });
      mixer.addEventListener("finished", event => { finished.push(event.direction); });
      for (const delta of deltas) mixer.update(delta);
      const middle = root.value;
      expect(loops).toBe(-3);
      mixer.update(-2);
      mixer.update(-1);
      return { middle, end: root.value, loops, finished };
    };
    const batched = run([-3]);
    expect(batched).toEqual(run(Array.from({ length: 12 }, () => -0.25)));
    expect(batched.finished).toEqual([-1]);
  });

  it("keeps crossfade weights complementary and paused playheads fixed (614)", () => {
    const root = { value: 0 };
    const mixer = new AnimationMixer(undefined, { root });
    const action = (name: string, value: number) => mixer.clipAction(new AnimationClip({
      name, tracks: [NumberKeyframeTrack(".value", [0, 2], [value, value])]
    })).play();
    const from = action("from", 2);
    const to = action("to", 6).setEffectiveWeight(0);
    mixer.crossFade(from, to, 1);
    for (const [dt, share] of [[0, 0], [0.5, 0.5], [0.5, 1]] as const) {
      mixer.update(dt);
      expect(from.getEffectiveWeight()).toBeCloseTo(1 - share, 8);
      expect(to.getEffectiveWeight()).toBeCloseTo(share, 8);
      expect(root.value).toBeCloseTo(2 + 4 * share, 8);
    }
    const time = to.time;
    to.paused = true;
    mixer.update(0.25);
    expect(to.time).toBe(time);
  });

  it("matches batched mixer updates on separate roots and stops writes after eviction (616)", () => {
    const clip = new AnimationClip({ name: "move", tracks: [NumberKeyframeTrack(".value", [0, 2], [0, 4])] });
    const run = (deltas: readonly number[]) => {
      const roots = [{ value: 0 }, { value: 0 }];
      const mixer = new AnimationMixer();
      for (const root of roots) mixer.clipAction(clip, root).play();
      for (const delta of deltas) mixer.update(delta);
      return { mixer, roots };
    };
    const batched = run([1]);
    const stepped = run(Array.from({ length: 60 }, () => 1 / 60));
    for (const [i, root] of stepped.roots.entries()) {
      expect(root.value).toBeCloseTo(batched.roots[i]!.value, 6);
      expect(root.value).toBeCloseTo(2, 6);
    }
    const evicted = stepped.roots[0]!;
    const retained = stepped.roots[1]!;
    stepped.mixer.uncacheRoot(evicted);
    evicted.value = 42;
    stepped.mixer.update(0.25);
    expect(evicted.value).toBe(42);
    expect(retained.value).toBeCloseTo(2.5, 6);
  });

  it("rejects a malformed group batch and restores distinct rejoined members (617)", () => {
    const a = { uuid: "a", value: 10 };
    const b = { uuid: "b", value: 50 };
    const c = { uuid: "c", value: 70 };
    const group = new AnimationObjectGroup(a, b);
    const mixer = new AnimationMixer(undefined, { root: group });
    mixer.clipAction(new AnimationClip({
      name: "hold", tracks: [NumberKeyframeTrack(".value", [0, 1], [0, 0])]
    })).play().setWeight(0.5);
    mixer.update(0.1);
    expect([a.value, b.value]).toEqual([5, 25]);
    group.remove(b);
    expect(() => group.add(b, c, { get uuid(): never { throw new Error("invalid member"); } })).toThrow("invalid member");
    expect(group.stats.objects).toMatchObject({ total: 2, inUse: 1 });
    mixer.update(0.1);
    expect([a.value, b.value, c.value]).toEqual([5, 25, 70]);
    group.add(b);
    mixer.update(0.1);
    mixer.stopAllAction();
    expect([a.value, b.value, c.value]).toEqual([10, 50, 70]);
  });

  it("repeats shake values and samples a full turn and a pulse (620)", () => {
    const shake = () => AnimationClipCreator.createShakeAnimation(1.2, [0.2, 0.4, 0.3]);
    expect(shake().tracks[0]!.keyframes).toEqual(shake().tracks[0]!.keyframes);
    const rotation = AnimationClipCreator.createRotationAnimation(2, "z").tracks[0]!;
    for (const quarter of [0, 1, 2, 3, 4]) {
      const q = rotation.sample(quarter * 0.5) as readonly number[];
      expect(Math.abs(q[2]! * Math.sin(quarter * Math.PI / 4) + q[3]! * Math.cos(quarter * Math.PI / 4))).toBeCloseTo(1, 6);
    }
    const pulse = AnimationClipCreator.createPulsationAnimation(2, 0.25).tracks[0]!;
    expect(pulse.sample(0)).toEqual([1, 1, 1]);
    expect(pulse.sample(0.1)).toEqual([1.25, 1.25, 1.25]);
    expect(pulse.sample(2)).toEqual([1, 1, 1]);
  });

  it("selects boolean and string values at the exact key in either seek direction (624, 628)", () => {
    const visibility = BooleanKeyframeTrack(".visible", [0, 1], [false, true]);
    const state = StringKeyframeTrack(".state", [0, 1], ["idle", "run"]);
    for (const [time, visible, name] of [[0.999, false, "idle"], [1, true, "run"], [1.001, true, "run"], [1, true, "run"], [0.999, false, "idle"]] as const) {
      expect(visibility.sample(time)).toBe(visible);
      expect(state.sample(time)).toBe(name);
    }
  });

  it("binds a linear red-blue midpoint without encoding and clamps numeric endpoints (625, 626)", () => {
    const root = { material: { color: [1, 0, 0] } };
    const mixer = new AnimationMixer(undefined, { root });
    mixer.clipAction(new AnimationClip({ name: "color", tracks: [
      ColorKeyframeTrack(".material.color", [0, 1], [1, 0, 0, 0, 0, 1])
    ] })).play();
    mixer.update(0.5);
    expect(root.material.color).toEqual([0.5, 0, 0.5]);
    const number = NumberKeyframeTrack(".value", [1, 3], [2, 8]);
    expect([0, 2, 4].map(time => number.sample(time))).toEqual([2, 5, 8]);
  });

  it("takes the shortest arc between antipodal encodings (627)", () => {
    const a = Math.SQRT1_2;
    const track = QuaternionKeyframeTrack(".quaternion", [0, 1], [a, 0, 0, a, -a, 0, 0, -a]);
    for (let step = 0; step <= 100; step++) {
      const q = track.sample(step / 100)!;
      expect(Math.hypot(...q)).toBeCloseTo(1, 6);
      expect(Math.abs(a * (q[0] + q[3]))).toBeGreaterThan(0.99999);
    }
  });

  it("preserves three- and four-component strides through track editing (629)", () => {
    for (const size of [3, 4]) {
      const values = Array.from({ length: 2 * size }, (_, i) => i);
      const track = VectorKeyframeTrack(".vector", [0, 1], values, size).scale(2).shift(1);
      expect(track.sample(2)).toEqual(Array.from({ length: size }, (_, i) => i + size / 2));
      expect(() => VectorKeyframeTrack(".vector", [0, 1], values.slice(1), size)).toThrow(/expected/i);
    }
  });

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
