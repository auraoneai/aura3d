// Compare the actual migrated track expressions at both ends, each key and between keys.
const probes = [-0.1, 0, 0.125, 0.25, 0.5, 1, 2, 3, 4];
const encode = (value) => Array.from(value).flatMap((item) =>
  typeof item === "string" ? [item.length, ...Array.from(item, (c) => c.charCodeAt(0))] : [Number(item)]);
const tracks = {
  NumberKeyframeTrack: [0.3, 1.2, -0.7, 2],
  VectorKeyframeTrack: [1, 3, -1, 0, 2, 4, 4, 4, 0, 3, -2, -1],
  ColorKeyframeTrack: [0, 0, 0, 0.4, 0.6, 0.3, 1, 1, 0, 0, 1, 0],
  QuaternionKeyframeTrack: [0, 0, 0, 1, 0, 0.3826834, 0, 0.9238795, 0, 0.7071068, 0, 0.7071068, 0, 0, 0, 1],
  StringKeyframeTrack: ["walk", "rest", "walk, run", "idle"],
  BooleanKeyframeTrack: [false, true, true, false]
};
const times = [0, 0.25, 1, 3];
export const portCases = Object.fromEntries(Object.entries(tracks).map(([name, values]) => [name, {
  three: ({ THREE }) => {
    const sampler = new THREE[name](".prop", times, values).createInterpolant();
    return probes.flatMap((t) => encode(sampler.evaluate(t)));
  },
  aura: ({ emit }) => {
    const track = emit(name, `".prop", ${JSON.stringify(times)}, ${JSON.stringify(values)}`);
    return probes.flatMap((t) => encode([track.sample(t)].flat()));
  }
}]));
