const member = (uuid) => ({ uuid, value: -3 });
const keyTimes = [0, 0.375, 1.5, 2];
const values = [2, -1, 8, 4];

function playback(mixer, root, clip) {
  const action = mixer.clipAction(clip);
  const result = [Number(mixer.getRoot() === root), Number(mixer.clipAction(clip) === action)];
  action.play();
  for (const [scale, delta] of [[1, 0.125], [2, 0.125], [0, 1], [0.5, 0.75], [1, 1.5]]) {
    mixer.timeScale = scale;
    mixer.update(delta);
    result.push(mixer.time, action.time, root.value);
  }
  mixer.setTime(1.5);
  result.push(mixer.time, root.value);
  mixer.stopAllAction();
  mixer.uncacheRoot(root);
  result.push(root.value, Number(Boolean(mixer.existingAction(clip))));
  return result;
}

function membership(group, first, second, setValue) {
  const third = member("third");
  const result = [Number(group.isAnimationObjectGroup)];
  function write(value) {
    setValue(value);
    const { objects, bindingsPerObject } = group.stats;
    result.push(objects.total, objects.inUse, bindingsPerObject, first.value, second.value, third.value);
  }
  write(1);
  group.remove(first);
  write(2);
  group.add(third);
  write(3);
  group.add(first);
  write(4);
  group.remove(second);
  group.uncache(second);
  write(5);
  group.uncache(first);
  write(6);
  return result;
}

const probes = [-1, 0, 0.25, 0.374, 0.375, 0.5, 1.5, 1.75, 2, 3];

export const portCases = {
  AnimationMixer: {
    three: ({ THREE }) => {
      const root = member("root");
      const track = new THREE.NumberKeyframeTrack(".value", keyTimes, values);
      return playback(new THREE.AnimationMixer(root), root, new THREE.AnimationClip("pulse", 2, [track]));
    },
    aura: async ({ emit, load }) => {
      const { NumberKeyframeTrack, AnimationClip } = await load("@aura3d/engine/animation");
      const root = member("root");
      const track = NumberKeyframeTrack(".value", keyTimes, values);
      return playback(emit("AnimationMixer", "root", { root }), root, new AnimationClip({ name: "pulse", duration: 2, tracks: [track] }));
    }
  },
  AnimationObjectGroup: {
    three: ({ THREE }) => {
      const first = member("first"), second = member("second");
      const group = new THREE.AnimationObjectGroup(first, second);
      const binding = THREE.PropertyBinding.create(group, ".value");
      return membership(group, first, second, (value) => binding.setValue([value], 0));
    },
    aura: async ({ emit, load }) => {
      const { PropertyBinding } = await load("@aura3d/engine/animation");
      const first = member("first"), second = member("second");
      const group = emit("AnimationObjectGroup", "first, second", { first, second });
      const binding = PropertyBinding.create(group, ".value");
      return membership(group, first, second, (value) => binding.setValue(value));
    }
  },
  KeyframeTrack: {
    three: ({ THREE }) => [THREE.InterpolateLinear, THREE.InterpolateDiscrete].flatMap((mode) => {
      const sampler = new THREE.KeyframeTrack(".value", keyTimes, values, mode).createInterpolant();
      return probes.map((t) => sampler.evaluate(t)[0]);
    }),
    aura: ({ emit }) => ["THREE.InterpolateLinear", "THREE.InterpolateDiscrete"].flatMap((mode) => {
      const track = emit("KeyframeTrack", `".value", [${keyTimes}], [${values}], ${mode}`);
      return probes.map((t) => track.sample(t));
    })
  }
};
