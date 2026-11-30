import { describe, expect, it } from "vitest";
import {
  AnimationAction,
  AnimationClip,
  AnimationMixer,
  AnimationObjectGroup,
  AnimationTrack,
  NumberKeyframeTrack,
  VectorKeyframeTrack,
  makeClipAdditive,
  type AnimationMixerFinishedEvent,
  type AnimationMixerLoopEvent
} from "@aura3d/animation";
import { Scene } from "@aura3d/scene";

/** A one-track scalar clip that goes linearly from `from` to `to` over `duration` seconds. */
function ramp(name: string, target: string, from: number, to: number, duration = 1): AnimationClip {
  return new AnimationClip({ name, tracks: [NumberKeyframeTrack(target, [0, duration], [from, to])] });
}

/** A clip that holds one value for `duration` seconds. */
function hold(name: string, target: string, value: number, duration = 1): AnimationClip {
  return ramp(name, target, value, value, duration);
}

const STEP = 0.125;

describe("AnimationAction fades", () => {
  it("fadeIn ramps the effective weight from 0 to the action weight and leaves weight untouched", () => {
    const action = new AnimationAction(hold("a", "x.v", 1, 10)).setWeight(0.8).play().fadeIn(0.5);
    expect(action.getEffectiveWeight()).toBe(0);
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) {
      action.update(STEP);
      seen.push(action.getEffectiveWeight());
    }
    expect(seen[0]).toBeCloseTo(0.2, 12);
    expect(seen[1]).toBeCloseTo(0.4, 12);
    expect(seen[2]).toBeCloseTo(0.6, 12);
    expect(seen[3]).toBe(0.8);
    expect(action.weight).toBe(0.8);
    action.update(STEP);
    expect(action.getEffectiveWeight()).toBe(0.8);
    expect(action.enabled).toBe(true);
  });

  it("fadeOut ramps to 0, then disables the action so its playhead stops", () => {
    const action = new AnimationAction(hold("a", "x.v", 1, 10)).play().fadeOut(0.5);
    expect(action.getEffectiveWeight()).toBe(1);
    action.update(0.25);
    expect(action.getEffectiveWeight()).toBeCloseTo(0.5, 12);
    expect(action.enabled).toBe(true);
    action.update(0.25);
    expect(action.getEffectiveWeight()).toBe(0);
    expect(action.enabled).toBe(false);
    expect(action.time).toBeCloseTo(0.5, 12);
    action.update(1);
    expect(action.time).toBeCloseTo(0.5, 12);
    expect(action.isRunning()).toBe(false);
    expect(action.weight).toBe(1);
  });

  it("stopFading cancels a fade and reset re-enables a faded-out action", () => {
    const action = new AnimationAction(hold("a", "x.v", 1, 10)).play().fadeIn(1);
    action.update(0.25);
    expect(action.getEffectiveWeight()).toBeCloseTo(0.25, 12);
    action.stopFading();
    expect(action.getEffectiveWeight()).toBe(1);
    action.fadeOut(0.25);
    action.update(0.25);
    expect(action.enabled).toBe(false);
    action.reset();
    expect(action.enabled).toBe(true);
    expect(action.getEffectiveWeight()).toBe(1);
    expect(action.time).toBe(0);
  });

  it("a zero-length fadeOut disables at once and a zero-length fadeIn is full weight at once", () => {
    const action = new AnimationAction(hold("a", "x.v", 1)).play();
    action.fadeOut(0);
    expect(action.enabled).toBe(false);
    expect(action.getEffectiveWeight()).toBe(0);
    action.fadeIn(0);
    expect(action.enabled).toBe(true);
    expect(action.getEffectiveWeight()).toBe(1);
    expect(() => action.fadeIn(-1)).toThrow();
    expect(() => action.fadeOut(Number.NaN)).toThrow();
  });
});

describe("AnimationAction cross-fade", () => {
  it("keeps the two effective weights summing to 1 and reaches 0 and 1 at the duration", () => {
    const mixer = new AnimationMixer();
    const from = mixer.clipAction(hold("from", "x.v", 10, 4)).play();
    const to = mixer.clipAction(hold("to", "x.v", 20, 4)).play();
    from.crossFadeTo(to, 0.5);
    expect(from.getEffectiveWeight() + to.getEffectiveWeight()).toBe(1);
    for (let i = 1; i <= 4; i++) {
      mixer.update(STEP);
      const a = from.getEffectiveWeight();
      const b = to.getEffectiveWeight();
      expect(a + b).toBeCloseTo(1, 12);
      expect(b).toBeCloseTo(i / 4, 12);
      // The mixed value is the weighted mean of the two held values.
      expect(mixer.getValue("x.v") as number).toBeCloseTo(10 * a + 20 * b, 10);
    }
    expect(from.getEffectiveWeight()).toBe(0);
    expect(to.getEffectiveWeight()).toBe(1);
    expect(from.enabled).toBe(false);
    mixer.update(STEP);
    expect(mixer.getValue("x.v")).toBe(20);
  });

  it("crossFadeFrom is the same transition seen from the incoming action", () => {
    const from = new AnimationAction(hold("from", "x.v", 0, 4)).play();
    const to = new AnimationAction(hold("to", "x.v", 1, 4)).play();
    expect(to.crossFadeFrom(from, 1)).toBe(to);
    from.update(0.25);
    to.update(0.25);
    expect(from.getEffectiveWeight()).toBeCloseTo(0.75, 12);
    expect(to.getEffectiveWeight()).toBeCloseTo(0.25, 12);
    expect(() => to.crossFadeFrom(to, 1)).toThrow();
  });

  it("without warp both actions keep their own rate", () => {
    const from = new AnimationAction(hold("from", "x.v", 0, 1)).play();
    const to = new AnimationAction(hold("to", "x.v", 1, 2)).play();
    from.crossFadeTo(to, 1);
    from.update(0.5);
    to.update(0.5);
    expect(from.getEffectiveTimeScale()).toBe(1);
    expect(to.getEffectiveTimeScale()).toBe(1);
    expect(from.time).toBeCloseTo(0.5, 12);
    expect(to.time).toBeCloseTo(0.5, 12);
  });

  it("with warp the rates blend so clips of different length stay in step", () => {
    const from = new AnimationAction(hold("from", "x.v", 0, 1)).play();
    const to = new AnimationAction(hold("to", "x.v", 1, 2)).play();
    from.crossFadeTo(to, 1, true);
    // The outgoing 1 s clip slows towards 1/2; the incoming 2 s clip starts at 2 and settles to 1.
    expect(from.getEffectiveTimeScale()).toBe(1);
    expect(to.getEffectiveTimeScale()).toBe(2);
    from.update(0.5);
    to.update(0.5);
    expect(from.getEffectiveTimeScale()).toBeCloseTo(0.75, 12);
    expect(to.getEffectiveTimeScale()).toBeCloseTo(1.5, 12);
    // Both actions are at the same fraction of their clip throughout the warp.
    expect(from.time / from.clip.duration).toBeCloseTo(to.time / to.clip.duration, 12);
    from.update(0.5);
    to.update(0.5);
    expect(to.getEffectiveTimeScale()).toBe(1);
    expect(to.timeScale).toBe(1);
    expect(from.timeScale).toBe(0.5);
    expect(to.getEffectiveWeight()).toBe(1);
    expect(from.getEffectiveWeight()).toBe(0);
  });
});

describe("AnimationAction weight and time scale", () => {
  it("reports and sets the effective weight", () => {
    const action = new AnimationAction(hold("a", "x.v", 1)).play().setWeight(0.4);
    expect(action.getEffectiveWeight()).toBe(0.4);
    action.enabled = false;
    expect(action.getEffectiveWeight()).toBe(0);
    action.fadeIn(2);
    action.setEffectiveWeight(0.7);
    expect(action.enabled).toBe(true);
    expect(action.weight).toBe(0.7);
    expect(action.getEffectiveWeight()).toBe(0.7);
    action.update(0.5);
    expect(action.getEffectiveWeight()).toBe(0.7);
  });

  it("reports and sets the effective time scale, including pause and warp", () => {
    const action = new AnimationAction(hold("a", "x.v", 1, 10)).play().setTimeScale(2);
    expect(action.getEffectiveTimeScale()).toBe(2);
    action.warp(2, 4, 1);
    action.update(0.5);
    expect(action.getEffectiveTimeScale()).toBeCloseTo(3, 12);
    action.setEffectiveTimeScale(0.5);
    expect(action.getEffectiveTimeScale()).toBe(0.5);
    const before = action.time;
    action.update(1);
    expect(action.time - before).toBeCloseTo(0.5, 12);
    action.pause();
    expect(action.getEffectiveTimeScale()).toBe(0);
    expect(action.timeScale).toBe(0.5);
  });

  it("setDuration fits one pass of the clip into the given seconds", () => {
    const action = new AnimationAction(hold("a", "x.v", 1, 2)).play().setDuration(4);
    expect(action.timeScale).toBe(0.5);
    action.update(1);
    expect(action.time).toBeCloseTo(0.5, 12);
    expect(() => action.setDuration(0)).toThrow();
  });

  it("halt decelerates to a standstill and stopWarping cancels a warp", () => {
    const action = new AnimationAction(hold("a", "x.v", 1, 10)).play();
    action.halt(1);
    action.update(0.5);
    expect(action.getEffectiveTimeScale()).toBeCloseTo(0.5, 12);
    // Distance under a linear ramp from 1 to 0.5 over 0.5 s.
    expect(action.time).toBeCloseTo(0.375, 12);
    action.update(0.5);
    expect(action.time).toBeCloseTo(0.5, 12);
    expect(action.isRunning()).toBe(false);
    expect(action.getEffectiveTimeScale()).toBe(0);

    const other = new AnimationAction(hold("b", "x.v", 1, 10)).play().warp(1, 3, 1);
    other.update(0.5);
    other.stopWarping();
    expect(other.getEffectiveTimeScale()).toBe(1);
  });

  it("syncWith copies the playhead and the rate", () => {
    const lead = new AnimationAction(hold("lead", "x.v", 1, 4)).play().setTimeScale(1.5);
    lead.update(1);
    const follower = new AnimationAction(hold("follower", "y.v", 1, 4)).play().warp(1, 2, 5);
    follower.syncWith(lead);
    expect(follower.time).toBe(lead.time);
    expect(follower.timeScale).toBe(1.5);
    expect(follower.getEffectiveTimeScale()).toBe(1.5);
    lead.update(0.5);
    follower.update(0.5);
    expect(follower.time).toBeCloseTo(lead.time, 12);
  });

  it("startAt holds the first frame until the mixer reaches that time", () => {
    const mixer = new AnimationMixer();
    mixer.update(1);
    expect(mixer.time).toBe(1);
    const action = mixer.clipAction(ramp("a", "x.v", 5, 9, 4)).startAt(mixer.time + 0.5).play();
    expect(action.isScheduled()).toBe(true);
    expect(action.isRunning()).toBe(false);
    mixer.update(0.25);
    expect(action.time).toBe(0);
    expect(mixer.getValue("x.v")).toBe(5);
    // 0.5 s of this step is spent waiting, the remaining 0.25 s plays.
    mixer.update(0.5);
    expect(action.time).toBeCloseTo(0.25, 12);
    expect(action.isRunning()).toBe(true);
    expect(mixer.getValue("x.v") as number).toBeCloseTo(5.25, 12);
  });

  it("exposes its clip, mixer and root", () => {
    const arm = { name: "arm", v: 0 };
    const body = { name: "body", v: 0, children: [arm] };
    const mixer = new AnimationMixer(undefined, { root: body });
    const clip = hold("a", ".v", 1);
    const shared = mixer.clipAction(clip);
    const own = mixer.clipAction(clip, arm);
    expect(shared.getClip()).toBe(clip);
    expect(shared.getMixer()).toBe(mixer);
    expect(shared.getRoot()).toBe(body);
    expect(own.getRoot()).toBe(arm);
    const loose = new AnimationAction(clip);
    expect(loose.getMixer()).toBeUndefined();
    expect(loose.getRoot()).toBeUndefined();
  });
});

describe("AnimationAction loop modes", () => {
  it("once stops at the end and clampWhenFinished holds the last frame", () => {
    const mixer = new AnimationMixer();
    const finished: AnimationMixerFinishedEvent[] = [];
    mixer.addEventListener("finished", event => finished.push(event));
    const clamped = mixer.clipAction(ramp("clamped", "a.v", 0, 8, 1)).setLoop("once").play();
    clamped.clampWhenFinished = true;
    const free = mixer.clipAction(ramp("free", "b.v", 0, 8, 1)).setLoop("once").play();
    mixer.update(0.5);
    expect(mixer.getValue("a.v")).toBe(4);
    mixer.update(1);
    expect(finished.map(event => event.action)).toEqual([clamped, free]);
    expect(finished.every(event => event.direction === 1)).toBe(true);
    expect(clamped.time).toBe(1);
    expect(clamped.paused).toBe(true);
    expect(clamped.isRunning()).toBe(false);
    expect(free.playing).toBe(false);
    mixer.update(1);
    // The clamped action keeps writing its last frame; the other one no longer contributes.
    expect(mixer.getValue("a.v")).toBe(8);
    expect(mixer.getValue("b.v")).toBeUndefined();
  });

  it("repeat wraps, counts repetitions and reports loop then finished", () => {
    const mixer = new AnimationMixer();
    const loops: AnimationMixerLoopEvent[] = [];
    const finished: AnimationMixerFinishedEvent[] = [];
    mixer.addEventListener("loop", event => loops.push(event));
    mixer.addEventListener("finished", event => finished.push(event));
    const action = mixer.clipAction(ramp("a", "x.v", 0, 1, 1)).setLoop("repeat", 3).play();
    action.clampWhenFinished = true;
    mixer.update(1.25);
    expect(action.time).toBeCloseTo(0.25, 12);
    expect(loops.map(event => event.loopDelta)).toEqual([1]);
    mixer.update(1);
    expect(loops.map(event => event.loopDelta)).toEqual([1, 1]);
    expect(finished).toHaveLength(0);
    mixer.update(1);
    expect(finished).toHaveLength(1);
    expect(action.time).toBe(1);
    expect(mixer.getValue("x.v")).toBe(1);
  });

  it("ping-pong reverses at the clip end and again at the start", () => {
    const mixer = new AnimationMixer();
    const action = mixer.clipAction(ramp("a", "x.v", 0, 1, 1)).setLoop("pingpong").play();
    const values: number[] = [];
    for (let i = 0; i < 10; i++) {
      mixer.update(0.25);
      values.push(mixer.getValue("x.v") as number);
    }
    const expected = [0.25, 0.5, 0.75, 1, 0.75, 0.5, 0.25, 0, 0.25, 0.5];
    values.forEach((value, i) => expect(value).toBeCloseTo(expected[i]!, 12));
    expect(action.time).toBeCloseTo(0.5, 12);
  });
});

describe("AnimationAction zero-slope endings", () => {
  const smooth = (): AnimationClip => new AnimationClip({
    name: "smooth",
    tracks: [NumberKeyframeTrack("x.v", [0, 1, 2], [0, 1, 4], "smooth")]
  });
  /** Value a small step after the start and before the end, sampled through a mixer. */
  function edges(configure: (action: AnimationAction) => void): { start: number; end: number; action: AnimationAction } {
    const mixer = new AnimationMixer();
    const action = mixer.clipAction(smooth()).setLoop("once").play();
    action.clampWhenFinished = true;
    configure(action);
    mixer.update(0.01);
    const start = mixer.getValue("x.v") as number;
    mixer.update(1.98);
    const end = mixer.getValue("x.v") as number;
    return { start, end, action };
  }

  it("is off by default: the mixer samples exactly what track.sample(time) returns", () => {
    const track = smooth().tracks[0]!;
    const { start, end, action } = edges(() => {});
    expect(action.getCurveEndings()).toBeUndefined();
    expect(start).toBe(track.sample(0.01));
    expect(end).toBe(track.sample(1.99));
  });

  it("flattens the curve at both ends when the flags are set", () => {
    const plain = edges(() => {});
    const flat = edges(action => {
      action.zeroSlopeAtStart = true;
      action.zeroSlopeAtEnd = true;
    });
    expect(flat.action.getCurveEndings()).toEqual({ start: "zero-slope", end: "zero-slope" });
    // The plain curve leaves 0 with slope 1 (0.01 after 0.01 s); the flat one has barely moved.
    expect(plain.start).toBeGreaterThan(0.009);
    expect(Math.abs(flat.start)).toBeLessThan(0.001);
    // Same at the end: the plain curve arrives at 4 with slope 3, the flat one is already level.
    expect(4 - plain.end).toBeGreaterThan(0.025);
    expect(Math.abs(4 - flat.end)).toBeLessThan(0.001);
  });

  it("uses zero curvature for a flag set to false", () => {
    const track = smooth().tracks[0]!;
    const { action } = edges(action => {
      action.zeroSlopeAtStart = false;
      action.zeroSlopeAtEnd = true;
    });
    expect(action.getCurveEndings()).toEqual({ start: "zero-curvature", end: "zero-slope" });
    // Zero curvature at the start: the second difference of the sampled curve vanishes there.
    const endings = { start: "zero-curvature", end: "zero-slope" } as const;
    const h = 1e-3;
    const second = (track.sample(2 * h, endings) as number) - 2 * (track.sample(h, endings) as number) + (track.sample(0, endings) as number);
    expect(Math.abs(second / (h * h))).toBeLessThan(0.05);
    const plainSecond = (track.sample(2 * h) as number) - 2 * (track.sample(h) as number) + (track.sample(0) as number);
    expect(Math.abs(plainSecond / (h * h))).toBeGreaterThan(0.5);
  });

  it("continues the slope across a repeat seam and is flat at both ends in ping-pong", () => {
    const repeating = new AnimationAction(smooth()).setLoop("repeat", 3).play();
    repeating.zeroSlopeAtStart = true;
    repeating.zeroSlopeAtEnd = true;
    expect(repeating.getCurveEndings()).toEqual({ start: "zero-slope", end: "wrap-around" });
    repeating.update(2.5);
    expect(repeating.getCurveEndings()).toEqual({ start: "wrap-around", end: "wrap-around" });
    repeating.update(2);
    expect(repeating.getCurveEndings()).toEqual({ start: "wrap-around", end: "zero-slope" });

    const bouncing = new AnimationAction(smooth()).setLoop("pingpong").play();
    bouncing.zeroSlopeAtEnd = true;
    expect(bouncing.getCurveEndings()).toEqual({ start: "zero-slope", end: "zero-slope" });
  });

  it("shapes every component of a vector track", () => {
    const track = VectorKeyframeTrack("x.p", [0, 1, 2], [0, 0, 0, 1, 2, 3, 4, 8, 12], "smooth");
    const plain = track.sample(0.01) as readonly number[];
    const flat = track.sample(0.01, { start: "zero-slope" }) as readonly number[];
    const slopes = [1, 2, 3]; // the plain curve leaves the first key along the first segment
    for (let axis = 0; axis < 3; axis++) {
      expect(plain[axis]!).toBeGreaterThan(0.009 * slopes[axis]!);
      expect(Math.abs(flat[axis]!)).toBeLessThan(0.001 * slopes[axis]!);
    }
    // The other end was not named, so it is unchanged.
    expect(track.sample(1.99, { start: "zero-slope" })).toEqual(track.sample(1.99));
  });

  it("wrap-around gives the first and last key the same slope", () => {
    const track = new AnimationTrack<number>({ target: "x.v", valueType: "scalar", keyframes: [
      { time: 0, value: 0, interpolation: "smooth" }, { time: 1, value: 2, interpolation: "smooth" },
      { time: 2, value: -1, interpolation: "smooth" }, { time: 3, value: 0, interpolation: "smooth" }
    ] });
    const endings = { start: "wrap-around", end: "wrap-around" } as const;
    const h = 1e-4;
    const startSlope = (track.sample(h, endings) - track.sample(0, endings)) / h;
    const endSlope = (track.sample(3, endings) - track.sample(3 - h, endings)) / h;
    // Centred slope across the seam: (value after first key - value before last key) / 2 s = (2 - -1) / 2.
    expect(startSlope).toBeCloseTo(1.5, 2);
    expect(endSlope).toBeCloseTo(1.5, 2);
  });
});

describe("AnimationMixer clipAction and caching", () => {
  it("returns one action per clip and root and starts it stopped", () => {
    const mixer = new AnimationMixer();
    const clip = hold("a", "x.v", 3);
    const action = mixer.clipAction(clip);
    expect(action.playing).toBe(false);
    expect(mixer.clipAction(clip)).toBe(action);
    expect(mixer.existingAction(clip)).toBe(action);
    expect(mixer.existingAction(hold("other", "x.v", 1))).toBeUndefined();
    mixer.update(0.1);
    expect(mixer.getValue("x.v")).toBeUndefined();
    action.play();
    mixer.update(0.1);
    expect(mixer.getValue("x.v")).toBe(3);
  });

  it("animates only the sub-tree an action was created for", () => {
    const left = { name: "left", v: 0 };
    const right = { name: "right", v: 0 };
    const body = { name: "body", v: 0, children: [left, right] };
    const mixer = new AnimationMixer(undefined, { root: body });
    const clip = ramp("raise", ".v", 0, 10, 1);
    const onLeft = mixer.clipAction(clip, left).play();
    expect(mixer.clipAction(clip, left)).toBe(onLeft);
    expect(mixer.clipAction(clip, right)).not.toBe(onLeft);
    expect(mixer.existingAction(clip, left)).toBe(onLeft);
    expect(mixer.existingAction(clip)).toBeUndefined();
    mixer.update(0.5);
    expect(left.v).toBe(5);
    expect(right.v).toBe(0);
    expect(body.v).toBe(0);
    mixer.clipAction(clip, right).play();
    mixer.update(0.25);
    expect(left.v).toBe(7.5);
    expect(right.v).toBe(2.5);
  });

  it("resolves named nodes below the mixer root and writes vector properties", () => {
    const hand = { name: "hand", position: [0, 0, 0] };
    const arm = { name: "arm", position: [1, 1, 1], children: [hand] };
    const mixer = new AnimationMixer(undefined, { root: arm });
    expect(mixer.getRoot()).toBe(arm);
    const clip = new AnimationClip({ name: "reach", tracks: [
      VectorKeyframeTrack("hand.position", [0, 1], [0, 0, 0, 2, 4, 6]),
      NumberKeyframeTrack("arm.position[y]", [0, 1], [1, 3])
    ] });
    mixer.clipAction(clip).play();
    mixer.update(0.5);
    expect(hand.position).toEqual([1, 2, 3]);
    expect(arm.position).toEqual([1, 2, 1]);
  });

  it("reports a track that matches no node or property under the root", () => {
    const hips = { name: "Hips", rotation: [0, 0, 0, 1] };
    const rig = { name: "rig", children: [hips] };
    const mixer = new AnimationMixer(undefined, { root: rig });
    const turn: [number, number, number, number] = [0, 1, 0, 0];
    mixer.clipAction(new AnimationClip({ name: "turn", tracks: [
      new AnimationTrack({ target: "Hips.rotation", valueType: "quaternion", keyframes: [{ time: 0, value: turn }, { time: 1, value: turn }] }),
      NumberKeyframeTrack("Spine.bend", [0, 1], [0, 1]),
      // ":" starts a hierarchy prefix in a track name, so this addresses a node named "Hips".
      NumberKeyframeTrack("rig:Hips.twist", [0, 1], [0, 1])
    ] })).play();
    mixer.update(0.5);
    expect(hips.rotation).toEqual([0, 1, 0, 0]);
    expect(mixer.snapshot().applyErrors.map(error => error.target).sort()).toEqual(["Spine.bend", "rig:Hips.twist"]);
    expect(mixer.snapshot().applyErrors[0]!.message).toMatch(/under the animation root/);
  });

  it("plays glTF-style tracks on a scene graph: translation, rotation and node names with a colon", () => {
    const scene = new Scene();
    const rig = scene.createGroup({ name: "rig" });
    const hips = scene.createGroup({ name: "mixamorig:Hips" });
    const arm = scene.createGroup({ name: "Arm" });
    scene.root.addChild(rig);
    rig.addChild(hips);
    hips.addChild(arm);
    const quarterTurn: [number, number, number, number] = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
    const clip = new AnimationClip({ name: "gltf", tracks: [
      VectorKeyframeTrack("mixamorig:Hips.translation", [0, 1], [0, 0, 0, 2, 4, 6]),
      new AnimationTrack({ target: "mixamorig:Hips.rotation", valueType: "quaternion", keyframes: [{ time: 0, value: [0, 0, 0, 1] }, { time: 1, value: quarterTurn }] }),
      VectorKeyframeTrack("Arm.scale", [0, 1], [1, 1, 1, 3, 3, 3]),
      VectorKeyframeTrack("Arm.translation", [0, 1], [0, 0, 0, 0, 1, 0])
    ] });
    const mixer = new AnimationMixer(undefined, { root: rig });
    const action = mixer.clipAction(clip).setLoop("once").play();
    action.clampWhenFinished = true;
    mixer.update(1);
    expect(mixer.snapshot().applyErrors).toEqual([]);
    expect([...hips.transform.position]).toEqual([2, 4, 6]);
    hips.transform.rotation.forEach((value, index) => expect(value).toBeCloseTo(quarterTurn[index]!, 12));
    expect([...arm.transform.scale]).toEqual([3, 3, 3]);
    // The scene node's cached matrices follow: the arm ends up where the animated hips put it.
    scene.updateWorldTransforms();
    expect(arm.transform.worldMatrix[12]).toBeCloseTo(2, 12);
    expect(arm.transform.worldMatrix[13]).toBeCloseTo(5, 12);
    expect(arm.transform.worldMatrix[14]).toBeCloseTo(6, 12);
    // A plain object that really has a `rotation` property is still written as named.
    const plain = { name: "p", rotation: [0, 0, 0, 1], quaternion: [9, 9, 9, 9] };
    const second = new AnimationMixer(undefined, { root: plain });
    second.clipAction(new AnimationClip({ name: "r", tracks: [
      new AnimationTrack({ target: ".rotation", valueType: "quaternion", keyframes: [{ time: 0, value: quarterTurn }, { time: 1, value: quarterTurn }] })
    ] })).play();
    second.update(0.5);
    plain.rotation.forEach((value, index) => expect(value).toBeCloseTo(quarterTurn[index]!, 12));
    expect(plain.quaternion).toEqual([9, 9, 9, 9]);
  });

  it("looks a clip up by name in the root's animations", () => {
    const clip = hold("idle", ".v", 2);
    const node = { name: "n", v: 0, animations: [clip] };
    const mixer = new AnimationMixer(undefined, { root: node });
    const action = mixer.clipAction("idle");
    expect(action.clip).toBe(clip);
    expect(mixer.existingAction("idle")).toBe(action);
    expect(() => mixer.clipAction("missing")).toThrow(/no clip named "missing"/);
  });

  it("fills the missing weight with the object's own value", () => {
    const node = { name: "n", v: 100 };
    const mixer = new AnimationMixer(undefined, { root: node });
    const action = mixer.clipAction(hold("a", ".v", 0, 4)).play().setWeight(0.25);
    mixer.update(0.1);
    // 25 % of the clip value 0 and 75 % of the object's own 100.
    expect(node.v).toBe(75);
    action.setWeight(1);
    mixer.update(0.1);
    expect(node.v).toBe(0);
  });

  it("drives every member of an AnimationObjectGroup root", () => {
    const a = { name: "a", v: 0 };
    const b = { name: "b", v: 0 };
    const group = new AnimationObjectGroup(a, b);
    const mixer = new AnimationMixer(undefined, { root: group });
    mixer.clipAction(ramp("up", ".v", 0, 4, 1)).play();
    mixer.update(0.5);
    expect(a.v).toBe(2);
    expect(b.v).toBe(2);
    const c = { name: "c", v: 0 };
    group.add(c);
    mixer.update(0.25);
    expect([a.v, b.v, c.v]).toEqual([3, 3, 3]);
  });
});

describe("AnimationMixer object-group rest values", () => {
  it("blends each member against its own value and gives each its own value back", () => {
    const a = { name: "a", v: 10 };
    const b = { name: "b", v: 50 };
    const group = new AnimationObjectGroup(a, b);
    const mixer = new AnimationMixer(undefined, { root: group });
    const action = mixer.clipAction(hold("half", ".v", 0, 4)).play().setWeight(0.5);
    mixer.update(0.1);
    // Half the clip value 0 and half of each member's own value.
    expect([a.v, b.v]).toEqual([5, 25]);
    // A member added while playing joins with its own value.
    const c = { name: "c", v: 200 };
    group.add(c);
    mixer.update(0.1);
    expect([a.v, b.v, c.v]).toEqual([5, 25, 100]);
    action.setWeight(1);
    mixer.update(0.1);
    expect([a.v, b.v, c.v]).toEqual([0, 0, 0]);
    mixer.stopAllAction();
    expect([a.v, b.v, c.v]).toEqual([10, 50, 200]);
  });

  it("adds an additive action onto each member's own value", () => {
    const a = { name: "a", v: 1 };
    const b = { name: "b", v: 7 };
    const mixer = new AnimationMixer(undefined, { root: new AnimationObjectGroup(a, b) });
    mixer.clipAction(hold("offset", ".v", 3), undefined, "additive").play();
    mixer.update(0.1);
    mixer.update(0.1);
    expect([a.v, b.v]).toEqual([4, 10]);
  });
});

describe("AnimationMixer stop and uncache", () => {
  it("stopAllAction stops every action and gives driven properties their own value back", () => {
    const node = { name: "n", v: 7, w: 9 };
    const mixer = new AnimationMixer(undefined, { root: node });
    const first = mixer.clipAction(hold("a", ".v", 1)).play();
    const second = mixer.clipAction(hold("b", ".w", 2)).play();
    mixer.update(0.1);
    expect([node.v, node.w]).toEqual([1, 2]);
    expect(mixer.stopAllAction()).toBe(mixer);
    expect(first.playing).toBe(false);
    expect(second.playing).toBe(false);
    expect([node.v, node.w]).toEqual([7, 9]);
  });

  it("gives a property its own value back when its action stops on its own", () => {
    const node = { name: "n", v: 7 };
    const mixer = new AnimationMixer(undefined, { root: node });
    mixer.clipAction(ramp("a", ".v", 0, 1, 1)).setLoop("once").play();
    mixer.update(0.5);
    expect(node.v).toBe(0.5);
    mixer.update(1);
    expect(node.v).toBe(7);
  });

  it("uncacheAction forgets one action and uncacheClip forgets it on every root", () => {
    const left = { name: "left", v: 5 };
    const right = { name: "right", v: 6 };
    const mixer = new AnimationMixer();
    const clip = hold("a", ".v", 1);
    const onLeft = mixer.clipAction(clip, left).play();
    const onRight = mixer.clipAction(clip, right).play();
    mixer.update(0.1);
    expect([left.v, right.v]).toEqual([1, 1]);

    mixer.uncacheAction(clip, left);
    expect(onLeft.playing).toBe(false);
    expect(onLeft.getMixer()).toBeUndefined();
    expect(mixer.existingAction(clip, left)).toBeUndefined();
    expect(mixer.existingAction(clip, right)).toBe(onRight);
    expect(mixer.snapshot().actionCount).toBe(1);
    // The forgotten action's property is back at its own value at once, before any update.
    expect([left.v, right.v]).toEqual([5, 1]);
    mixer.update(0.1);
    expect([left.v, right.v]).toEqual([5, 1]);
    expect(mixer.clipAction(clip, left)).not.toBe(onLeft);

    mixer.uncacheClip(clip);
    expect(mixer.existingAction(clip, left)).toBeUndefined();
    expect(mixer.existingAction(clip, right)).toBeUndefined();
    expect(mixer.snapshot().actionCount).toBe(0);
    expect([left.v, right.v]).toEqual([5, 6]);
    mixer.update(0.1);
    expect([left.v, right.v]).toEqual([5, 6]);
  });

  it("uncacheRoot forgets a root's actions and restores what they drove", () => {
    const left = { name: "left", v: 5 };
    const right = { name: "right", v: 6 };
    const mixer = new AnimationMixer();
    const a = hold("a", ".v", 1);
    const b = hold("b", ".v", 3);
    mixer.clipAction(a, left).play();
    mixer.clipAction(b, left).play();
    const kept = mixer.clipAction(a, right).play();
    mixer.update(0.1);
    expect([left.v, right.v]).toEqual([2, 1]);
    mixer.uncacheRoot(left);
    expect(left.v).toBe(5);
    expect(mixer.existingAction(a, left)).toBeUndefined();
    expect(mixer.existingAction(b, left)).toBeUndefined();
    expect(mixer.existingAction(a, right)).toBe(kept);
    mixer.update(0.1);
    expect([left.v, right.v]).toEqual([5, 1]);
  });
});

describe("AnimationMixer time", () => {
  it("accumulates scaled time and setTime jumps to an absolute time", () => {
    const mixer = new AnimationMixer();
    const action = mixer.clipAction(ramp("a", "x.v", 0, 10, 10)).play();
    mixer.update(0.5);
    mixer.setTimeScale(2);
    mixer.update(0.5);
    expect(mixer.time).toBeCloseTo(1.5, 12);
    expect(action.time).toBeCloseTo(1.5, 12);
    mixer.setTimeScale(1);
    expect(mixer.setTime(4)).toBe(mixer);
    expect(mixer.time).toBe(4);
    expect(action.time).toBe(4);
    expect(mixer.getValue("x.v")).toBe(4);
    mixer.setTime(1);
    expect(action.time).toBe(1);
    expect(() => mixer.setTime(Number.NaN)).toThrow();
  });
});

describe("AnimationMixer state capture", () => {
  it("saves and restores the mixer clock, and leaves a fresh mixer's snapshot unchanged", () => {
    const clip = ramp("a", "x.v", 0, 10, 10);
    const make = (): AnimationMixer => {
      const mixer = new AnimationMixer();
      mixer.clipAction(clip).play();
      return mixer;
    };
    expect(make().serialize().state).not.toHaveProperty("time");

    const source = make();
    source.update(0.75);
    // A start scheduled against the clock must mean the same moment after a restore.
    source.clipAction(clip).startAt(source.time + 0.5);
    const data = JSON.parse(JSON.stringify(source.serialize()));
    expect(data.state.time).toBe(0.75);
    const restored = make().restore(data);
    expect(restored.time).toBe(0.75);
    source.update(0.25);
    restored.update(0.25);
    expect(restored.time).toBe(source.time);
    expect(restored.snapshot()).toEqual(source.snapshot());
    // A snapshot written before the clock was saved restores with the clock at 0.
    const { time: _time, ...older } = data.state;
    expect(make().restore({ ...data, state: older }).time).toBe(0);
    expect(() => make().restore({ ...data, state: { ...data.state, time: "soon" } })).toThrow(/time/);
  });
});

describe("AnimationAction additive blending", () => {
  it("adds an additive action on top of the normal blend, scaled by its weight", () => {
    const mixer = new AnimationMixer();
    mixer.clipAction(hold("base", "x.v", 10)).play();
    const lean = mixer.clipAction(hold("lean", "x.v", 4), undefined, "additive").play();
    expect(lean.blendMode).toBe("additive");
    mixer.update(0.1);
    expect(mixer.getValue("x.v")).toBe(14);
    lean.setWeight(0.5);
    mixer.update(0.1);
    expect(mixer.getValue("x.v")).toBe(12);
    lean.blendMode = "normal";
    mixer.update(0.1);
    // Now a weighted mean of 10 (weight 1) and 4 (weight 0.5).
    expect(mixer.getValue("x.v") as number).toBeCloseTo(8, 12);
  });

  it("applies a clip made additive against its reference frame as an offset", () => {
    const node = { name: "n", v: 0 };
    const mixer = new AnimationMixer(undefined, { root: node });
    mixer.clipAction(hold("base", ".v", 100, 2)).play();
    // The source clip goes 20 -> 26; against its first frame that is an offset of 0 -> 6.
    const additive = makeClipAdditive(ramp("nod", ".v", 20, 26, 1));
    const nod = mixer.clipAction(additive).setLoop("once").play();
    // A clip made additive gets an additive action without being told.
    expect(nod.blendMode).toBe("additive");
    expect(mixer.clipAction(makeClipAdditive(ramp("nod2", ".v", 0, 1, 1)), undefined, "normal").blendMode).toBe("normal");
    nod.clampWhenFinished = true;
    mixer.update(0.5);
    expect(node.v).toBeCloseTo(103, 10);
    mixer.update(0.5);
    expect(node.v).toBeCloseTo(106, 10);
  });

  it("adds onto the object's own value when no normal action drives the property", () => {
    const node = { name: "n", v: 50 };
    const mixer = new AnimationMixer(undefined, { root: node });
    const offset = mixer.clipAction(hold("offset", ".v", 3)).play();
    offset.blendMode = "additive";
    mixer.update(0.1);
    expect(node.v).toBe(53);
    mixer.update(0.1);
    // The offset is applied to the rest value each frame, it does not accumulate.
    expect(node.v).toBe(53);
  });
});

describe("AnimationAction state capture", () => {
  it("leaves the snapshot of an action that uses none of the new state unchanged", () => {
    const action = new AnimationAction(hold("a", "x.v", 1)).play();
    action.update(0.25);
    expect(action.snapshot().state).not.toHaveProperty("blend");
  });

  it("round-trips fade, enable, blend mode, start delay and curve endings", () => {
    const clip = hold("a", "x.v", 1, 4);
    const source = new AnimationAction(clip).play().fadeIn(1).startAt(0.25);
    source.blendMode = "additive";
    source.zeroSlopeAtEnd = false;
    source.update(0.5);
    const restored = new AnimationAction(clip).restore(JSON.parse(JSON.stringify(source.serialize())));
    expect(restored.snapshot()).toEqual(source.snapshot());
    expect(restored.getEffectiveWeight()).toBeCloseTo(source.getEffectiveWeight(), 12);
    expect(restored.blendMode).toBe("additive");
    expect(restored.zeroSlopeAtStart).toBeUndefined();
    expect(restored.zeroSlopeAtEnd).toBe(false);
    source.update(0.25);
    restored.update(0.25);
    expect(restored.snapshot()).toEqual(source.snapshot());

    const faded = new AnimationAction(clip).play().fadeOut(0.25);
    faded.update(0.25);
    const copy = new AnimationAction(clip).restore(faded.serialize());
    expect(copy.enabled).toBe(false);
    expect(copy.getEffectiveWeight()).toBe(0);
  });
});
