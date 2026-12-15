/**
 * three.js r187 parity for the audio rows: filters on a sound, autoplay,
 * element / stream / node inputs, the end-of-voice callback, listener master
 * volume and master filter, positional parameter setters, an emitter that
 * follows a scene node, and the shared context getter and setter.
 *
 * Everything here runs against a recording AudioContext (parity-graph-context).
 * The assertions are about the node graph and parameter values that Web Audio
 * would then render. No sound was played or measured.
 */
import { describe, expect, it, vi } from "vitest";
import { Scene } from "@aura3d/scene";
import {
  AudioAnalyser,
  AudioClip,
  AudioContextManager,
  AudioListener,
  AudioSource,
  AudioSystem,
  PositionalEmitter,
  SceneAudioBridge,
  computeConeGain,
  computeDistanceAttenuation,
  createAudioFilter
} from "../../../packages/audio/src";
import {
  GraphAnalyser,
  GraphBiquad,
  GraphBufferSource,
  GraphContext,
  GraphGain,
  GraphNode,
  GraphPanner,
  asNode,
  pathsToDestination
} from "./parity-graph-context";

const clip = (duration = 10) =>
  new AudioClip({ buffer: { duration, length: duration * 48_000, numberOfChannels: 1, sampleRate: 48_000 } as AudioBuffer });

function labelled(context: GraphContext, label: string, options: Parameters<typeof createAudioFilter>[1] = {}): GraphBiquad {
  const filter = createAudioFilter(context.like, options) as unknown as GraphBiquad;
  (filter as { label: string }).label = label;
  return filter;
}

describe("createAudioFilter", () => {
  it("builds each of the eight biquad responses with its parameters", () => {
    const context = new GraphContext();
    const types: BiquadFilterType[] = ["lowpass", "highpass", "bandpass", "lowshelf", "highshelf", "peaking", "notch", "allpass"];
    for (const type of types) {
      const filter = createAudioFilter(context.like, { type, frequency: 1234, Q: 2.5, gain: -6, detune: 50 }) as unknown as GraphBiquad;
      expect(filter.type).toBe(type);
      expect(filter.frequency.value).toBe(1234);
      expect(filter.Q.value).toBe(2.5);
      expect(filter.gain.value).toBe(-6);
      expect(filter.detune.value).toBe(50);
    }
    expect(context.ofKind("biquad")).toHaveLength(8);
  });

  it("defaults to a low-pass and leaves unspecified parameters at the node defaults", () => {
    const context = new GraphContext();
    const filter = createAudioFilter(context.like) as unknown as GraphBiquad;
    expect(filter.type).toBe("lowpass");
    expect(filter.frequency.value).toBe(350);
    expect(filter.Q.value).toBe(1);
  });

  it("rejects an unknown type and non-finite or negative values before creating a node", () => {
    const context = new GraphContext();
    expect(() => createAudioFilter(context.like, { type: "comb" as BiquadFilterType })).toThrow(/filter type/);
    expect(() => createAudioFilter(context.like, { frequency: Number.NaN })).toThrow(/frequency/);
    expect(() => createAudioFilter(context.like, { frequency: -1 })).toThrow(/frequency/);
    expect(() => createAudioFilter(context.like, { Q: Number.POSITIVE_INFINITY })).toThrow(/Q/);
    expect(context.created).toHaveLength(0);
  });
});

describe("AudioSource filters", () => {
  it("routes voice, filters in order, gain, destination", () => {
    const context = new GraphContext();
    const low = labelled(context, "low", { type: "lowpass", frequency: 800 });
    const high = labelled(context, "high", { type: "highpass", frequency: 200 });
    const source = new AudioSource({ context: context.like, clip: clip(), filters: [asNode(low), asNode(high)] });
    source.play();
    const voice = context.ofKind<GraphBufferSource>("buffer-source")[0]!;
    expect(pathsToDestination(voice, context.destination)).toEqual([["buffer-source", "low", "high", "gain", "destination"]]);
    expect(source.getFilters()).toEqual([low, high]);
    expect(source.getFilter()).toBe(low);
  });

  it("is direct (voice, gain, destination) with no filters, as before", () => {
    const context = new GraphContext();
    const source = new AudioSource({ context: context.like, clip: clip() });
    source.play();
    const voice = context.ofKind<GraphBufferSource>("buffer-source")[0]!;
    expect(pathsToDestination(voice, context.destination)).toEqual([["buffer-source", "gain", "destination"]]);
    expect(source.getFilters()).toEqual([]);
    expect(source.getFilter()).toBeUndefined();
  });

  it("re-routes a playing voice when the chain is replaced, leaving exactly one path", () => {
    const context = new GraphContext();
    const low = labelled(context, "low");
    const band = labelled(context, "band", { type: "bandpass", frequency: 1200, Q: 2 });
    const notch = labelled(context, "notch", { type: "notch" });
    const source = new AudioSource({ context: context.like, clip: clip() });
    source.play();
    const voice = context.ofKind<GraphBufferSource>("buffer-source")[0]!;

    source.setFilter(asNode(low));
    expect(pathsToDestination(voice, context.destination)).toEqual([["buffer-source", "low", "gain", "destination"]]);

    source.setFilters([asNode(band), asNode(notch)]);
    expect(pathsToDestination(voice, context.destination)).toEqual([["buffer-source", "band", "notch", "gain", "destination"]]);
    // The replaced filter is fully detached, so it cannot leak signal into the gain.
    expect(low.outputs).toEqual([]);

    source.setFilters([]);
    expect(pathsToDestination(voice, context.destination)).toEqual([["buffer-source", "gain", "destination"]]);
    expect(band.outputs).toEqual([]);
    expect(notch.outputs).toEqual([]);
    expect(voice.stopped).toBe(0);
  });

  it("applies the chain to voices started after the change", () => {
    const context = new GraphContext();
    const low = labelled(context, "low");
    const source = new AudioSource({ context: context.like, clip: clip() });
    source.setFilter(asNode(low));
    source.play();
    source.stop();
    source.play();
    const voices = context.ofKind<GraphBufferSource>("buffer-source");
    expect(voices).toHaveLength(2);
    expect(voices[0]!.outputs).toEqual([]);
    expect(pathsToDestination(voices[1]!, context.destination)).toEqual([["buffer-source", "low", "gain", "destination"]]);
  });

  it("rolls back newly connected filters if a later connection fails during playback", () => {
    const context = new GraphContext();
    const old = labelled(context, "old");
    const staged = labelled(context, "staged");
    const incompatible = labelled(new GraphContext(), "incompatible");
    vi.spyOn(incompatible, "connect").mockImplementation(() => { throw new Error("different context"); });
    const source = new AudioSource({ context: context.like, clip: clip(), filters: [asNode(old)] });
    source.play();
    const voice = context.ofKind<GraphBufferSource>("buffer-source")[0]!;
    expect(() => source.setFilters([asNode(staged), asNode(incompatible)])).toThrow("different context");
    expect(source.getFilters()).toEqual([old]);
    expect(pathsToDestination(voice, context.destination)).toEqual([["buffer-source", "old", "gain", "destination"]]);
    expect(staged.outputs).toEqual([]);
    expect(voice.stopped).toBe(0);
  });

  it("rejects incompatible filters before touching caller-owned connections", () => {
    const context = new GraphContext();
    const first = labelled(context, "first");
    const second = labelled(context, "second");
    first.connect(second);
    const connect = vi.spyOn(first, "connect");
    const foreignContext = new GraphContext();
    const foreign = Object.assign(labelled(foreignContext, "foreign"), { context: foreignContext });
    vi.spyOn(second, "connect").mockImplementationOnce(() => { throw new DOMException("different context", "InvalidAccessError"); });
    const sink = Object.assign(new GraphNode("sink"), { numberOfOutputs: 0 });
    const source = new AudioSource({ context: context.like, clip: clip() });
    source.play();

    expect(() => source.setFilters([asNode(first), asNode(second), asNode(foreign)])).toThrow(/different context/);
    expect(first.outputs).toEqual([second]);
    expect(() => source.setFilters([asNode(first), asNode(second), asNode(sink)])).toThrow(/input and output/);
    expect(connect).not.toHaveBeenCalled();
    expect(first.outputs).toEqual([second]);
    const voice = context.ofKind<GraphBufferSource>("buffer-source")[0]!;
    expect(pathsToDestination(voice, context.destination)).toEqual([["buffer-source", "gain", "destination"]]);
  });

  it("keeps a filter's other connections: only the links the source made are removed", () => {
    const context = new GraphContext();
    const shared = labelled(context, "shared");
    const meter = new GraphNode("meter");
    shared.connect(meter);
    const source = new AudioSource({ context: context.like, clip: clip(), filters: [asNode(shared)] });
    source.setFilters([]);
    expect(shared.outputs).toEqual([meter]);
    source.setFilter(asNode(shared));
    source.dispose();
    expect(shared.outputs).toEqual([meter]);
  });

  it("rejects a non-node and a repeated node without changing the chain", () => {
    const context = new GraphContext();
    const low = labelled(context, "low");
    const source = new AudioSource({ context: context.like, clip: clip(), filters: [asNode(low)] });
    expect(() => source.setFilters([{} as AudioNode])).toThrow(/audio nodes/);
    expect(() => source.setFilters([asNode(low), asNode(low)])).toThrow(/repeat/);
    expect(source.getFilters()).toEqual([low]);
    expect(low.outputs).toHaveLength(1);
  });

  it("returns a copy from getFilters so callers cannot edit the chain in place", () => {
    const context = new GraphContext();
    const low = labelled(context, "low");
    const source = new AudioSource({ context: context.like, filters: [asNode(low)] });
    (source.getFilters() as AudioNode[]).length = 0;
    expect(source.getFilters()).toEqual([low]);
  });
});

describe("AudioSource autoplay, end callback and volume", () => {
  it("autoplay starts at construction when a clip is given", () => {
    const context = new GraphContext();
    const source = new AudioSource({ context: context.like, clip: clip(), autoplay: true });
    expect(source.state).toBe("playing");
    expect(context.ofKind<GraphBufferSource>("buffer-source")[0]!.started).toEqual([{ when: 0, offset: 0, duration: undefined }]);
  });

  it("autoplay starts when a clip arrives later through setClip; without it nothing starts", () => {
    const context = new GraphContext();
    const auto = new AudioSource({ context: context.like, autoplay: true });
    expect(auto.state).toBe("idle");
    expect(auto.inputKind).toBe("empty");
    auto.setClip(clip());
    expect(auto.state).toBe("playing");
    expect(auto.inputKind).toBe("buffer");

    const manual = new AudioSource({ context: context.like });
    manual.setClip(clip());
    expect(manual.state).toBe("idle");
    expect(context.ofKind("buffer-source")).toHaveLength(1);
  });

  it("calls onEnded at the natural end only, not on stop or pause", () => {
    const context = new GraphContext();
    let ended = 0;
    const source = new AudioSource({ context: context.like, clip: clip(), onEnded: () => { ended += 1; } });
    source.play();
    source.pause();
    source.resume();
    source.stop();
    expect(ended).toBe(0);

    source.play();
    const voices = context.ofKind<GraphBufferSource>("buffer-source");
    voices[voices.length - 1]!.finish();
    expect(ended).toBe(1);
    expect(source.state).toBe("stopped");
    // A voice that was already replaced must not report an end.
    voices[0]!.finish();
    expect(ended).toBe(1);
  });

  it("reports the gain value through volume", () => {
    const context = new GraphContext();
    const source = new AudioSource({ context: context.like, volume: 0.7 });
    expect(source.volume).toBe(0.7);
    source.setVolume(0.2);
    expect(source.volume).toBe(0.2);
  });

  it("forwards loop region, detune, rate, offset and duration to the voice", () => {
    const context = new GraphContext();
    const source = new AudioSource({ context: context.like, clip: clip(10), loop: true, loopStart: 2, loopEnd: 6, detune: 300 });
    source.setPlaybackRate(1.5);
    source.playSprite(1, 4, 0);
    const voice = context.ofKind<GraphBufferSource>("buffer-source")[0]!;
    expect(voice.loop).toBe(true);
    expect(voice.loopStart).toBe(2);
    expect(voice.loopEnd).toBe(6);
    expect(voice.detune.value).toBe(300);
    expect(voice.playbackRate.value).toBe(1.5);
    expect(voice.started).toEqual([{ when: 0, offset: 1, duration: 4 }]);
  });
});

describe("AudioSource element, stream and node inputs", () => {
  it("setMediaElementSource routes the element through filters and gain and gives up transport control", () => {
    const context = new GraphContext();
    const low = labelled(context, "low");
    const element = { play: async () => undefined, pause: () => undefined };
    const source = new AudioSource({ context: context.like, filters: [asNode(low)] });
    expect(source.hasPlaybackControl).toBe(true);
    source.setMediaElementSource(element as unknown as HTMLMediaElement);
    expect(source.hasPlaybackControl).toBe(false);
    expect(source.inputKind).toBe("media-element");
    expect(context.mediaElements).toEqual([element]);
    const input = context.ofKind("media-element-source")[0]!;
    expect(pathsToDestination(input, context.destination)).toEqual([
      ["media-element-source", "gain", "low", "gain", "destination"]
    ]);
    // play() must not try to start a buffer voice for an element input.
    source.play();
    expect(context.ofKind("buffer-source")).toHaveLength(0);
  });

  it("setMediaStreamSource borrows the stream: its tracks are not stopped on dispose", () => {
    const context = new GraphContext();
    let stopped = 0;
    const stream = { getTracks: () => [{ stop: () => { stopped += 1; } }] };
    const source = new AudioSource({ context: context.like });
    source.setMediaStreamSource(stream as unknown as MediaStream);
    expect(source.inputKind).toBe("media-stream");
    expect(context.mediaStreams).toEqual([stream]);
    const input = context.ofKind("media-stream-source")[0]!;
    expect(pathsToDestination(input, context.destination)).toHaveLength(1);
    source.dispose();
    expect(stopped).toBe(0);
    expect(pathsToDestination(input, context.destination)).toEqual([]);
  });

  it("setNodeSource feeds any node and re-routes it when filters change", () => {
    const context = new GraphContext();
    const oscillator = new GraphNode("oscillator");
    const high = labelled(context, "high", { type: "highpass" });
    const source = new AudioSource({ context: context.like });
    source.setNodeSource(asNode(oscillator));
    expect(source.inputKind).toBe("node");
    expect(pathsToDestination(oscillator, context.destination)).toEqual([["oscillator", "gain", "gain", "destination"]]);
    source.setFilter(asNode(high));
    expect(pathsToDestination(oscillator, context.destination)).toEqual([["oscillator", "gain", "high", "gain", "destination"]]);
  });

  it("setClip after an external input releases it and restores transport control", () => {
    const context = new GraphContext();
    const oscillator = new GraphNode("oscillator");
    const source = new AudioSource({ context: context.like });
    source.setNodeSource(asNode(oscillator));
    source.setClip(clip());
    expect(source.hasPlaybackControl).toBe(true);
    expect(source.inputKind).toBe("buffer");
    expect(pathsToDestination(oscillator, context.destination)).toEqual([]);
    source.play();
    expect(source.state).toBe("playing");
  });

  it("keeps the current input when the context cannot create the requested one", () => {
    const context = new GraphContext();
    const source = new AudioSource({ context: context.like, clip: clip() });
    (context as { createMediaStreamSource?: unknown }).createMediaStreamSource = undefined;
    expect(() => source.setMediaStreamSource({ getTracks: () => [] } as unknown as MediaStream)).toThrow(/media-stream/);
    expect(source.inputKind).toBe("buffer");
    expect(source.hasPlaybackControl).toBe(true);
  });
});

describe("AudioListener master volume and filter", () => {
  it("getInput is one gain connected to the destination, created once", () => {
    const context = new GraphContext();
    const listener = new AudioListener({ context: context.like });
    expect(context.created).toHaveLength(0);
    const input = listener.getInput() as unknown as GraphGain;
    expect(listener.getInput()).toBe(input);
    expect(context.ofKind("gain")).toHaveLength(1);
    expect(input.outputs).toEqual([context.destination]);
    expect(input.gain.value).toBe(1);
  });

  it("master volume scales every sound routed through the listener", () => {
    const context = new GraphContext();
    const listener = new AudioListener({ context: context.like, masterVolume: 0.8 });
    const a = new AudioSource({ context: context.like, clip: clip(), listener });
    const b = new AudioSource({ context: context.like, clip: clip(), listener, volume: 0.5 });
    const master = listener.getInput() as unknown as GraphGain;
    expect(master.gain.value).toBe(0.8);
    expect(listener.getMasterVolume()).toBe(0.8);
    for (const source of [a, b]) {
      expect(pathsToDestination(source.gain as unknown as GraphNode, context.destination)).toEqual([["gain", "gain", "destination"]]);
      expect((source.gain as unknown as GraphGain).outputs).toEqual([master]);
    }
    context.currentTime = 2;
    listener.setMasterVolume(0.25);
    expect(master.gain.value).toBe(0.25);
    expect(listener.getMasterVolume()).toBe(0.25);
    expect(master.gain.calls).toEqual([
      { method: "cancelScheduledValues", args: [2] },
      { method: "setValueAtTime", args: [0.25, 2] }
    ]);
    // The per-sound gains are untouched: the master multiplies on top of them.
    expect((b.gain as unknown as GraphGain).gain.value).toBe(0.5);
  });

  it("ramps the master volume with the requested time constant", () => {
    const context = new GraphContext();
    const listener = new AudioListener({ context: context.like });
    context.currentTime = 1;
    listener.setMasterVolume(0, 0.3);
    const master = listener.getInput() as unknown as GraphGain;
    expect(master.gain.calls).toHaveLength(1);
    expect(master.gain.calls[0]!.method).toBe("setTargetAtTime");
    expect(master.gain.calls[0]!.args[0]).toBe(0);
    expect(master.gain.calls[0]!.args[1]).toBe(1);
    expect(master.gain.calls[0]!.args[2]).toBeCloseTo(0.1, 12);
  });

  it("stores the master volume before a context exists and rejects invalid values", () => {
    const listener = new AudioListener();
    listener.setMasterVolume(0.4);
    expect(listener.getMasterVolume()).toBe(0.4);
    expect(() => listener.getInput()).toThrow(/context/);
    for (const bad of [-0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => listener.setMasterVolume(bad)).toThrow(/master volume/);
      expect(() => new AudioListener({ masterVolume: bad })).toThrow(/master volume/);
    }
    expect(() => listener.setMasterVolume(1, -1)).toThrow(/ramp/);
    expect(listener.getMasterVolume()).toBe(0.4);
  });

  it("setFilter inserts one filter after the master input; removeFilter restores the direct path", () => {
    const context = new GraphContext();
    const listener = new AudioListener({ context: context.like });
    const input = listener.getInput() as unknown as GraphGain;
    const muffle = labelled(context, "muffle", { type: "lowpass", frequency: 500 });
    const second = labelled(context, "second", { type: "highpass" });

    expect(listener.getFilter()).toBeUndefined();
    listener.setFilter(asNode(muffle));
    expect(listener.getFilter()).toBe(muffle);
    expect(pathsToDestination(input, context.destination)).toEqual([["gain", "muffle", "destination"]]);

    listener.setFilter(asNode(second));
    expect(pathsToDestination(input, context.destination)).toEqual([["gain", "second", "destination"]]);
    expect(muffle.outputs).toEqual([]);

    listener.removeFilter();
    expect(listener.getFilter()).toBeUndefined();
    expect(pathsToDestination(input, context.destination)).toEqual([["gain", "destination"]]);
    expect(second.outputs).toEqual([]);
    // Removing twice is harmless.
    listener.removeFilter();
    expect(pathsToDestination(input, context.destination)).toEqual([["gain", "destination"]]);
  });

  it("timeDelta is the context time between the two latest transforms", () => {
    const context = new GraphContext();
    const listener = new AudioListener({ context: context.like });
    expect(listener.timeDelta).toBe(0);
    context.currentTime = 1;
    listener.setTransform({ x: 0, y: 0, z: 0 });
    expect(listener.timeDelta).toBe(0);
    context.currentTime = 1.25;
    listener.setTransform({ x: 1, y: 0, z: 0 });
    expect(listener.timeDelta).toBeCloseTo(0.25, 12);
    expect(new AudioListener().timeDelta).toBe(0);
  });

  it("keeps the active master filter if its replacement cannot reach the destination", () => {
    const context = new GraphContext();
    const listener = new AudioListener({ context: context.like });
    const input = listener.getInput() as unknown as GraphGain;
    const meter = new GraphNode("meter");
    input.connect(meter);
    const current = labelled(context, "current");
    const incompatible = labelled(new GraphContext(), "incompatible");
    vi.spyOn(incompatible, "connect").mockImplementation(() => { throw new Error("different context"); });
    listener.setFilter(asNode(current));
    expect(() => listener.setFilter(asNode(incompatible))).toThrow("different context");
    expect(listener.getFilter()).toBe(current);
    expect(pathsToDestination(input, context.destination)).toEqual([["gain", "current", "destination"]]);
    listener.dispose();
    expect(input.outputs).toEqual([meter]);
  });

  it("dispose disconnects the master path and keeps the pose API usable", () => {
    const context = new GraphContext();
    const listener = new AudioListener({ context: context.like });
    const input = listener.getInput() as unknown as GraphGain;
    const muffle = labelled(context, "muffle");
    listener.setFilter(asNode(muffle));
    listener.dispose();
    expect(input.outputs).toEqual([]);
    expect(muffle.outputs).toEqual([]);
    listener.setTransform({ x: 3, y: 0, z: 0 });
    expect(listener.position).toEqual({ x: 3, y: 0, z: 0 });
  });
});

describe("PositionalEmitter parameter setters", () => {
  const build = (extra: Partial<ConstructorParameters<typeof PositionalEmitter>[0]> = {}) => {
    const context = new GraphContext();
    const emitter = new PositionalEmitter({ context: context.like, clip: clip(), ...extra });
    return { context, emitter, panner: context.ofKind<GraphPanner>("panner")[0]! };
  };

  it("reports the Web Audio defaults", () => {
    const { emitter } = build();
    expect(emitter.getRefDistance()).toBe(1);
    expect(emitter.getRolloffFactor()).toBe(1);
    expect(emitter.getMaxDistance()).toBe(10_000);
    expect(emitter.getDistanceModel()).toBe("inverse");
    expect(emitter.getDirectionalCone()).toEqual({ innerAngle: 360, outerAngle: 360, outerGain: 0 });
  });

  it("writes reference distance, roll-off, maximum distance and model onto the live panner", () => {
    const { emitter, panner } = build();
    emitter.setRefDistance(2);
    emitter.setRolloffFactor(3);
    emitter.setMaxDistance(40);
    emitter.setDistanceModel("linear");
    expect([panner.refDistance, panner.rolloffFactor, panner.maxDistance, panner.distanceModel]).toEqual([2, 3, 40, "linear"]);
    expect([emitter.getRefDistance(), emitter.getRolloffFactor(), emitter.getMaxDistance(), emitter.getDistanceModel()])
      .toEqual([2, 3, 40, "linear"]);
  });

  it("recomputes the reported attenuation from the new parameters, matching the formula by hand", () => {
    const { emitter } = build({ position: { x: 10, y: 0, z: 0 } });
    // inverse, ref 1, roll-off 1, distance 10: 1 / (1 + 1 * 9) = 0.1
    expect(emitter.update({ x: 0, y: 0, z: 0 }).attenuationGain).toBeCloseTo(0.1, 12);
    emitter.setRefDistance(2);
    // 2 / (2 + 1 * 8) = 0.2
    expect(emitter.evidence().attenuationGain).toBeCloseTo(0.2, 12);
    emitter.setRolloffFactor(3);
    // 2 / (2 + 3 * 8) = 1/13
    expect(emitter.evidence().attenuationGain).toBeCloseTo(1 / 13, 12);
    emitter.setDistanceModel("exponential");
    // (10 / 2) ^ -3 = 0.008
    expect(emitter.evidence().attenuationGain).toBeCloseTo(0.008, 12);
    emitter.setDistanceModel("linear");
    emitter.setRolloffFactor(1);
    emitter.setMaxDistance(18);
    // 1 - (10 - 2) / (18 - 2) = 0.5
    expect(emitter.evidence().attenuationGain).toBeCloseTo(0.5, 12);
    expect(emitter.evidence().distanceModel).toBe("linear");
    expect(emitter.evidence().attenuationGain).toBeCloseTo(
      computeDistanceAttenuation(10, { refDistance: 2, rolloffFactor: 1, maxDistance: 18, model: "linear" }), 12);
  });

  it("setDirectionalCone writes the three cone values and updates the reported cone gain", () => {
    const { emitter, panner } = build({ position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: -1 } });
    emitter.update({ x: 0, y: 0, z: 5 }); // listener directly behind the cone axis
    emitter.setDirectionalCone(60, 120, 0.1);
    expect([panner.coneInnerAngle, panner.coneOuterAngle, panner.coneOuterGain]).toEqual([60, 120, 0.1]);
    expect(emitter.getDirectionalCone()).toEqual({ innerAngle: 60, outerAngle: 120, outerGain: 0.1 });
    expect(emitter.evidence().coneGain).toBeCloseTo(0.1, 12);
    // 45 degrees off axis lies halfway between the 30 and 60 degree half-angles: 1 - 0.5 + 0.1 * 0.5.
    emitter.update({ x: 5, y: 0, z: -5 });
    expect(emitter.evidence().coneGain).toBeCloseTo(0.55, 9);
    expect(emitter.evidence().coneGain).toBeCloseTo(
      computeConeGain({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -1 }, { x: 5, y: 0, z: -5 }, { innerAngle: 60, outerAngle: 120, outerGain: 0.1 }), 12);
  });

  it("rejects invalid parameters and keeps the previous value", () => {
    const { emitter, panner } = build();
    expect(() => emitter.setRefDistance(-1)).toThrow(/reference distance/);
    expect(() => emitter.setRolloffFactor(Number.NaN)).toThrow(/roll-off/);
    expect(() => emitter.setMaxDistance(0)).toThrow(/maximum distance/);
    expect(() => emitter.setDistanceModel("cubic" as never)).toThrow(/distance model/);
    expect(() => emitter.setDirectionalCone(60, 120, 1.5)).toThrow(/outer gain/);
    expect(() => emitter.setDirectionalCone(Number.NaN, 120, 0)).toThrow(/finite/);
    expect([panner.refDistance, panner.rolloffFactor, panner.maxDistance, panner.distanceModel]).toEqual([1, 1, 10_000, "inverse"]);
    expect(panner.coneOuterGain).toBe(0);
  });

  it("routes through the listener master input and accepts a filter chain", () => {
    const context = new GraphContext();
    const listener = new AudioListener({ context: context.like });
    const high = labelled(context, "high", { type: "highpass", frequency: 200 });
    const emitter = new PositionalEmitter({ context: context.like, clip: clip(), listener, filters: [asNode(high)] });
    emitter.play();
    const voice = context.ofKind<GraphBufferSource>("buffer-source")[0]!;
    // voice, user filter, emitter gain, occlusion low-pass, panner, master gain, destination
    expect(pathsToDestination(voice, context.destination)).toEqual([
      ["buffer-source", "high", "gain", "biquad", "panner", "gain", "destination"]
    ]);
    expect(context.ofKind<GraphPanner>("panner")[0]!.outputs).toEqual([listener.getInput()]);
    expect(emitter.getFilters()).toEqual([high]);
    emitter.setFilters([]);
    expect(pathsToDestination(voice, context.destination)).toEqual([
      ["buffer-source", "gain", "biquad", "panner", "gain", "destination"]
    ]);
  });

  it("reports a partial spatialization failure and keeps the authored rate with Doppler disabled", () => {
    const context = new GraphContext();
    vi.spyOn(context, "createBiquadFilter").mockImplementation(() => { throw new Error("filter unavailable"); });
    const emitter = new PositionalEmitter({ context: context.like, clip: clip(), doppler: { enabled: false } });
    emitter.source.playbackRate = 1.5;
    emitter.play();
    const evidence = emitter.update({ x: 5, y: 0, z: 0 });
    expect(evidence).toMatchObject({ connected: false, spatializationError: "filter unavailable", dopplerShift: 1 });
    expect(emitter.source.playbackRate).toBe(1.5);
    expect(context.ofKind<GraphBufferSource>("buffer-source")[0]!.playbackRate.value).toBe(1.5);
    expect(context.ofKind<GraphPanner>("panner")[0]!.outputs).toEqual([]);
    emitter.dispose();
  });
});

describe("SceneAudioBridge.bindEmitter", () => {
  it("moves the emitter's panner and cone axis with the scene node", () => {
    const context = new GraphContext();
    const scene = new Scene();
    const parent = scene.createNode("parent");
    const node = scene.createNode("radio");
    scene.root.addChild(parent);
    parent.addChild(node);
    parent.transform.setPosition(10, 0, 0);
    node.transform.setPosition(0, 2, 0);
    // Quarter turn about +Y: local -Z maps to world -X.
    node.transform.setRotation(0, Math.SQRT1_2, 0, Math.SQRT1_2);

    const emitter = new PositionalEmitter({ context: context.like, clip: clip() });
    const bridge = new SceneAudioBridge(scene);
    const binding = bridge.bindEmitter(node, emitter, { localOrientation: { x: 0, y: 0, z: -1 } });
    bridge.update();

    const panner = context.ofKind<GraphPanner>("panner")[0]!;
    expect([panner.positionX.value, panner.positionY.value, panner.positionZ.value]).toEqual([10, 2, 0]);
    expect(emitter.position).toEqual({ x: 10, y: 2, z: 0 });
    expect(emitter.pose.position).toEqual({ x: 10, y: 2, z: 0 });
    expect(emitter.pose.orientation.x).toBeCloseTo(-1, 12);
    expect(panner.orientationX.value).toBeCloseTo(-1, 12);
    expect(panner.orientationY.value).toBeCloseTo(0, 12);
    expect(panner.orientationZ.value).toBeCloseTo(0, 12);

    // The reported attenuation uses the node's position: listener 5 units away gives 1 / (1 + 4).
    expect(emitter.update({ x: 10, y: 2, z: 5 }).attenuationGain).toBeCloseTo(0.2, 12);

    parent.transform.setPosition(-3, 0, 0);
    bridge.update();
    expect(panner.positionX.value).toBe(-3);

    bridge.unbindEmitter(binding);
    parent.transform.setPosition(99, 0, 0);
    bridge.update();
    expect(panner.positionX.value).toBe(-3);
  });

  it("defaults the local cone axis to the emitter's orientation and stops after dispose", () => {
    const context = new GraphContext();
    const scene = new Scene();
    const node = scene.createNode("speaker");
    scene.root.addChild(node);
    const emitter = new PositionalEmitter({ context: context.like, orientation: { x: 0, y: 1, z: 0 } });
    const bridge = new SceneAudioBridge(scene);
    bridge.bindEmitter(node, emitter);
    bridge.update();
    expect(emitter.orientation).toEqual({ x: 0, y: 1, z: 0 });
    bridge.dispose();
    node.transform.setPosition(7, 0, 0);
    bridge.update();
    expect(emitter.position).toEqual({ x: 0, y: 0, z: 0 });
    expect(() => bridge.bindEmitter(node, emitter)).toThrow(/disposed/);
  });
});

describe("AudioContextManager context getter and setter", () => {
  it("moves a live sprite and a paused positional voice through replacement mixer and listener routes", async () => {
    const first = new GraphContext();
    const second = new GraphContext();
    const system = new AudioSystem({ context: first.like, airplayKeepalive: false });
    const listener = new AudioListener({ context: first.like, masterVolume: 0.4 });
    const bus = system.mixer.createBus("voices");
    const onEnded = vi.fn();
    const source = new AudioSource({ context: first.like, destination: bus.input, clip: clip(), volume: 0.7, onEnded });
    const emitter = new PositionalEmitter({ context: first.like, listener, clip: clip(), doppler: { enabled: false } });
    emitter.setPosition({ x: 4, y: 2, z: 1 });
    emitter.setOcclusion(0.5);
    emitter.setPlaybackRate(2);
    emitter.play();
    source.playSprite(2, 6);
    first.currentTime = 1;
    emitter.source.pause();
    second.currentTime = 20;

    system.contextManager.setContext(second.like);
    expect(first.ofKind<GraphBufferSource>("buffer-source").map((voice) => voice.outputs)).toEqual([[], []]);
    expect(first.ofKind<GraphPanner>("panner")[0]!.outputs).toEqual([]);
    const voice = second.ofKind<GraphBufferSource>("buffer-source")[0]!;
    expect(voice.started).toEqual([{ when: 20, offset: 3, duration: 5 }]);
    expect(pathsToDestination(voice, second.destination)).toEqual([["buffer-source", "gain", "gain", "gain", "gain", "gain", "destination"]]);
    expect(source.volume).toBe(0.7);
    voice.finish();
    expect(onEnded).toHaveBeenCalledOnce();
    expect(emitter.source.state).toBe("paused");
    expect(emitter.source.positionSeconds).toBe(2);
    expect(emitter.playbackRate).toBe(2);
    emitter.source.resume();
    expect(pathsToDestination(second.ofKind<GraphBufferSource>("buffer-source")[1]!, second.destination)).toEqual([
      ["buffer-source", "gain", "biquad", "panner", "gain", "destination"]
    ]);
    expect(second.ofKind<GraphPanner>("panner")[0]!.positionX.value).toBe(4);
    expect(listener.getInput().gain.value).toBe(0.4);
    source.dispose();
    emitter.dispose();
    listener.dispose();
    await system.dispose();
  });

  it("rebuilds borrowed stream routing and rolls back all staged routes for a borrowed node", () => {
    const first = new GraphContext();
    const second = new GraphContext();
    const manager = new AudioContextManager({ context: first.like });
    const stream = new AudioSource({ context: first.like });
    const stop = vi.fn();
    stream.setMediaStreamSource({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    const source = new AudioSource({ context: first.like });
    const borrowed = new GraphNode("borrowed");
    source.setNodeSource(asNode(borrowed));
    const original = stream.gain;
    expect(() => manager.setContext(second.like)).toThrow(/external node/);
    expect(manager.context).toBe(first.like);
    expect(stream.gain).toBe(original);
    expect(second.created.every((node) => node.outputs.length === 0)).toBe(true);
    source.dispose();
    manager.setContext(second.like);
    expect(stream.inputKind).toBe("media-stream");
    expect((original as unknown as GraphNode).outputs).toEqual([]);
    expect(second.created.some((node) => pathsToDestination(node, second.destination).length > 0)).toBe(true);
    stream.dispose();
    expect(stop).not.toHaveBeenCalled();
  });

  it("moves the managed mixer routes to the replacement context and keeps unrelated edges", async () => {
    const first = new GraphContext();
    const second = new GraphContext();
    const system = new AudioSystem({ context: first.like, airplayKeepalive: false, audioSessionType: false });
    const original = system.mixer;
    const sfx = original.createBus("sfx");
    original.createBus("voice", sfx.input).setVolume(0.4);
    original.createBus("monitor", sfx.output);
    original.master.mute();
    const originalOutput = sfx.output as unknown as GraphNode;
    const otherSink = new GraphNode("caller-tap");
    originalOutput.connect(otherSink);

    system.contextManager.setContext(second.like);
    const replacement = system.mixer;
    const voice = replacement.getBus("voice");
    expect(replacement).not.toBe(original);
    expect(replacement.master.isMuted).toBe(true);
    expect(voice.volume).toBe(0.4);
    expect(pathsToDestination(voice.input as unknown as GraphNode, second.destination)).toEqual([
      ["gain", "gain", "gain", "gain", "gain", "gain", "destination"]
    ]);
    expect(pathsToDestination(replacement.getBus("monitor").input as unknown as GraphNode, second.destination)).toEqual([
      ["gain", "gain", "gain", "gain", "gain", "destination"]
    ]);
    expect(originalOutput.outputs).toEqual([otherSink]);
    expect(pathsToDestination(original.master.input as unknown as GraphNode, first.destination)).toEqual([]);
    await system.dispose();
    expect(first.state).toBe("running");
    expect(second.state).toBe("running");
  });

  it("keeps the previous mixer active when the replacement cannot build its routes", async () => {
    const first = new GraphContext();
    const second = new GraphContext();
    const system = new AudioSystem({ context: first.like, airplayKeepalive: false, audioSessionType: false });
    const mixer = system.mixer;
    const bus = mixer.createBus("voice");
    const replacementInput = new GraphGain();
    vi.spyOn(second, "createGain")
      .mockImplementationOnce(() => replacementInput)
      .mockImplementationOnce(() => new GraphGain())
      .mockImplementationOnce(() => { throw new Error("create gain failed"); });
    expect(() => system.contextManager.setContext(second.like)).toThrow(/create gain failed/);
    expect(system.contextManager.context).toBe(first);
    expect(first.stateListenerCount).toBe(1);
    expect(second.stateListenerCount).toBe(0);
    expect(system.mixer).toBe(mixer);
    expect(pathsToDestination(bus.input as unknown as GraphNode, first.destination)).toHaveLength(1);
    expect(replacementInput.outputs).toEqual([]);

    const borrowedDestination = first.createGain();
    mixer.createBus("external", asNode(borrowedDestination));
    expect(() => system.contextManager.setContext(second.like)).toThrow(/bus "external"/);
    expect(system.mixer).toBe(mixer);
    expect(system.contextManager.context).toBe(first);
    await system.dispose();
  });

  it("setContext adopts a caller-owned context without closing the previous one", async () => {
    const first = new GraphContext();
    const second = new GraphContext();
    const manager = new AudioContextManager({ context: first.like, airplayKeepalive: false, audioSessionType: false });
    expect(manager.context).toBe(first);
    expect(first.stateListenerCount).toBe(1);

    const states: string[] = [];
    manager.onStateChange((state) => states.push(state));
    manager.setContext(second.like);

    expect(manager.context).toBe(second);
    expect(first.state).toBe("running");
    expect(first.stateListenerCount).toBe(0);
    expect(second.stateListenerCount).toBe(1);
    expect(manager.state).toBe("running");
    expect(states).toEqual(["running"]);

    // State tracking follows the adopted context, not the old one.
    first.setState("closed");
    expect(manager.state).toBe("running");
    await manager.suspend();
    expect(second.state).toBe("suspended");
    expect(manager.state).toBe("suspended");
    await manager.dispose();
    expect(second.state).toBe("suspended");
    expect(second.stateListenerCount).toBe(0);
    expect(first.state).toBe("closed");
    expect(manager.state).toBe("closed");
  });

  it("closes its own context exactly once after swapping to a borrowed context", async () => {
    const created = new GraphContext();
    const borrowed = new GraphContext();
    const close = vi.spyOn(created, "close");
    const manager = new AudioContextManager({ createContext: () => created.like, airplayKeepalive: false, audioSessionType: false });
    expect(manager.context).toBe(created);
    manager.setContext(borrowed.like);
    expect(created.state).toBe("running");
    await Promise.all([manager.dispose(), manager.dispose()]);
    expect(close).toHaveBeenCalledTimes(1);
    expect(created.state).toBe("closed");
    expect(borrowed.state).toBe("running");
    expect(() => manager.context).toThrow(/disposed/);
  });

  it("reports a suspended adopted context as locked and rejects closed or invalid ones", async () => {
    const running = new GraphContext();
    const manager = new AudioContextManager({ context: running.like, airplayKeepalive: false, audioSessionType: false });
    const suspended = new GraphContext();
    suspended.state = "suspended";
    manager.setContext(suspended.like);
    expect(manager.state).toBe("locked");

    const closed = new GraphContext();
    closed.state = "closed";
    expect(() => manager.setContext(closed.like)).toThrow(/closed/);
    expect(() => manager.setContext({} as never)).toThrow(/audio context/);
    expect(manager.context).toBe(suspended);
    await manager.dispose();
  });

  it("resumes when the tab becomes visible before the background suspend finishes", async () => {
    const document = new EventTarget() as EventTarget & { hidden: boolean };
    document.hidden = false;
    vi.stubGlobal("document", document);
    const context = new GraphContext();
    let completeSuspension!: () => void;
    vi.spyOn(context, "suspend").mockImplementation(() => new Promise((resolve) => {
      completeSuspension = () => { context.setState("suspended"); resolve(); };
    }));
    const resume = vi.spyOn(context, "resume");
    const manager = new AudioContextManager({ context: context.like, airplayKeepalive: false, audioSessionType: false });
    try {
      document.hidden = true;
      document.dispatchEvent(new Event("visibilitychange"));
      document.hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      expect(resume).not.toHaveBeenCalled();
      completeSuspension();
      expect(resume).toHaveBeenCalledOnce();
      expect(context.state).toBe("running");
    } finally {
      await manager.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("the static getter and setter share one context across the page", async () => {
    const supplied = new GraphContext();
    const manager = AudioContextManager.setContext(supplied.like);
    try {
      expect(AudioContextManager.getContext()).toBe(supplied);
      expect(AudioContextManager.shared()).toBe(manager);
      const other = new GraphContext();
      AudioContextManager.setContext(other.like);
      expect(AudioContextManager.getContext()).toBe(other);
      expect(AudioContextManager.shared()).toBe(manager);
      expect(supplied.state).toBe("running");
    } finally {
      await manager.dispose();
    }
  });

  it("unlockOnGesture resumes on the first gesture and then removes its listeners", async () => {
    const context = new GraphContext();
    context.state = "suspended";
    const manager = new AudioContextManager({ context: context.like, airplayKeepalive: false, audioSessionType: false });
    const listeners = new Map<string, Set<() => void>>();
    const target = {
      addEventListener(type: string, listener: () => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener);
      },
      removeEventListener(type: string, listener: () => void) { listeners.get(type)?.delete(listener); }
    };
    const count = () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0);

    manager.unlockOnGesture(target, ["pointerdown", "keydown"]);
    expect(count()).toBe(2);
    expect(manager.state).toBe("locked");

    for (const listener of listeners.get("pointerdown")!) listener();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(context.state).toBe("running");
    expect(manager.state).toBe("running");
    expect(count()).toBe(0);
    await manager.dispose();
  });

  it("unlockOnGesture returns a remover and tolerates a missing event target", async () => {
    const context = new GraphContext();
    context.state = "suspended";
    const manager = new AudioContextManager({ context: context.like, airplayKeepalive: false, audioSessionType: false });
    let added = 0;
    let removed = 0;
    const stop = manager.unlockOnGesture({
      addEventListener: () => { added += 1; },
      removeEventListener: () => { removed += 1; }
    }, ["click"]);
    stop();
    stop();
    expect([added, removed]).toEqual([1, 1]);
    expect(() => manager.unlockOnGesture(undefined)()).not.toThrow();
    expect(context.state).toBe("suspended");
    const removeOnDispose = manager.unlockOnGesture({
      addEventListener: () => { added += 1; },
      removeEventListener: () => { removed += 1; }
    }, ["keydown"]);
    await manager.dispose();
    expect([added, removed]).toEqual([2, 2]);
    removeOnDispose();
    expect(removed).toBe(2);
  });
});

describe("AudioAnalyser on a filtered source", () => {
  it("taps the source gain and averages the byte spectrum", () => {
    const context = new GraphContext();
    const source = new AudioSource({ context: context.like, clip: clip(), filters: [asNode(labelled(context, "low"))] });
    const analyser = new AudioAnalyser(source.gain, { context: context.like, fftSize: 32 });
    const node = context.ofKind<GraphAnalyser>("analyser")[0]!;
    expect((source.gain as unknown as GraphGain).outputs).toContain(node);
    node.spectrum = [0, 255, 10, 20, 30, 40, 50, 105, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(analyser.frequencyBinCount).toBe(16);
    expect(Array.from(analyser.getFrequencyData()).slice(0, 8)).toEqual([0, 255, 10, 20, 30, 40, 50, 105]);
    // (255 + 10 + 20 + 30 + 40 + 50 + 105) / 16 = 510 / 16
    expect(analyser.getAverageFrequency()).toBe(31.875);
  });
});

describe("WP15 audio lifecycle, autoplay denial, and linear attenuation hardening", () => {
  it("clamps linear rolloff when refDistance equals maxDistance and flips connected=false on dispose", () => {
    expect(computeDistanceAttenuation(5, { model: "linear", refDistance: 2, maxDistance: 2, rolloffFactor: 3 })).toBe(0);
    const context = new GraphContext();
    const emitter = new PositionalEmitter({ context: context.like, clip: clip() });
    expect(emitter.connected).toBe(true);
    emitter.dispose();
    expect(emitter.connected).toBe(false);
    expect(emitter.evidence().connected).toBe(false);
    expect(() => emitter.dispose()).not.toThrow();
  });

  it("pauses AirPlay keepalive on autoplay denial and clears gesture listeners when context becomes running", async () => {
    const bridgeKey = Symbol.for("aura3d.airplayKeepaliveBridge");
    const fakeBridge = { acquire: vi.fn(), release: vi.fn(), play: vi.fn(), pause: vi.fn() };
    const prevBridge = Reflect.get(globalThis, bridgeKey);
    const prevDoc = Reflect.get(globalThis, "document");
    Reflect.set(globalThis, bridgeKey, fakeBridge);
    vi.stubGlobal("document", { createElement: () => ({}), addEventListener: () => {}, removeEventListener: () => {} });
    const suspended = new GraphContext();
    suspended.state = "suspended";
    const resumeSpy = vi.spyOn(suspended, "resume").mockRejectedValueOnce(new DOMException("Autoplay denied", "NotAllowedError"));
    const manager = new AudioContextManager({ context: suspended.like, audioSessionType: false });
    try {
      await expect(manager.unlock()).rejects.toThrow(/Autoplay denied/);
      expect(fakeBridge.play).toHaveBeenCalledTimes(1);
      expect(fakeBridge.pause).toHaveBeenCalledTimes(1);

      let added = 0, removed = 0;
      const target = {
        addEventListener: () => { added += 1; },
        removeEventListener: () => { removed += 1; }
      };
      manager.unlockOnGesture(target, ["pointerdown", "keydown"]);
      expect([added, removed]).toEqual([2, 0]);

      // Switching to an already-running context cleans up pending gesture listeners immediately.
      const running = new GraphContext();
      running.state = "running";
      manager.setContext(running.like);
      expect([added, removed]).toEqual([2, 2]);

      // Installing unlockOnGesture while already running attaches zero listeners.
      manager.unlockOnGesture(target, ["click"]);
      expect(added).toBe(2);
      expect(resumeSpy).toHaveBeenCalledTimes(1);
    } finally {
      await manager.dispose();
      vi.unstubAllGlobals();
      if (prevDoc !== undefined) Reflect.set(globalThis, "document", prevDoc);
      if (prevBridge === undefined) Reflect.deleteProperty(globalThis, bridgeKey);
      else Reflect.set(globalThis, bridgeKey, prevBridge);
    }
  });
});
