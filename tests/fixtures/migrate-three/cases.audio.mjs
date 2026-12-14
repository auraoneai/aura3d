// Instrument Web Audio graph edges and parameter writes. These deterministic
// checks exercise constructor routing, not browser mixing or sample timing.
function context() {
  const param = (value = 0) => ({
    value, cancelScheduledValues() {},
    setValueAtTime(next) { this.value = next; },
    setTargetAtTime(next) { this.value = next; }
  });
  const node = () => ({
    context: ctx, outputs: new Set(),
    connect(target) { this.outputs.add(target); return target; },
    disconnect(target) { if (target) this.outputs.delete(target); else this.outputs.clear(); }
  });
  const ctx = {
    currentTime: 0, state: "running", destination: {},
    createGain: () => ({ ...node(), gain: param(1) }),
    createBiquadFilter: () => ({ ...node(), frequency: param() }),
    createPanner: () => ({
      ...node(), refDistance: 1, maxDistance: 10000, rolloffFactor: 1, distanceModel: "inverse",
      positionX: param(), positionY: param(), positionZ: param(),
      orientationX: param(1), orientationY: param(), orientationZ: param(),
      coneInnerAngle: 360, coneOuterAngle: 360, coneOuterGain: 0
    })
  };
  return ctx;
}

function probe(name, listener, voice, ctx, native) {
  const master = listener.getInput();
  const out = [+master.outputs.has(ctx.destination), listener.getMasterVolume()];
  for (const volume of [0.375, 0, 1]) {
    listener.setMasterVolume(volume);
    out.push(listener.getMasterVolume(), master.gain.value);
  }
  if (name === "Audio") {
    out.push(+voice.gain.outputs.has(master), voice.gain.gain.value);
    for (const [volume, rate, cents, loop] of [[0.25, 1.5, -200, true], [0.8, 0.5, 100, false]]) {
      voice.setVolume(volume);
      voice.setPlaybackRate(rate);
      voice.setDetune(cents);
      if (native) voice.loop = loop;
      else voice.setLoop(loop);
      out.push(voice.gain.gain.value, voice.playbackRate, voice.detune, +voice.loop);
    }
  }
  if (name === "PositionalAudio") {
    const panner = native ? voice.spatial.panner : voice.panner;
    out.push(+(panner.panningModel === "HRTF"),
      +(native ? panner.outputs.has(master) : panner.outputs.has(voice.gain) && voice.gain.outputs.has(master)));
    const read = () => out.push(voice.getRefDistance(), voice.getMaxDistance(), voice.getRolloffFactor(),
      +(voice.getDistanceModel() === "inverse"), panner.coneInnerAngle, panner.coneOuterAngle, panner.coneOuterGain);
    read();
    voice.setRefDistance(3);
    voice.setMaxDistance(240);
    voice.setRolloffFactor(0.5);
    voice.setDistanceModel("linear");
    voice.setDirectionalCone(35, 120, 0.2);
    read();
  }
  return out;
}

function fixture(name) {
  return {
    async three({ THREE }) {
      const ctx = context();
      THREE.AudioContext.setContext(ctx);
      const listener = new THREE.AudioListener();
      return probe(name, listener, name === "AudioListener" ? null : new THREE[name](listener), ctx, false);
    },
    async aura({ load, emit }) {
      const audio = await load("@aura3d/engine/audio");
      const ctx = context();
      const manager = audio.AudioContextManager.setContext(ctx);
      const listener = name === "AudioListener" ? emit(name, "") : new audio.AudioListener({ context: ctx });
      const voice = name === "AudioListener" ? null : emit(name, "listener", { listener });
      try {
        return probe(name, listener, voice, ctx, true);
      } finally {
        voice?.dispose();
        listener.dispose();
        await manager.dispose();
      }
    }
  };
}

export const portCases = {
  AudioListener: fixture("AudioListener"),
  Audio: fixture("Audio"),
  PositionalAudio: fixture("PositionalAudio")
};
