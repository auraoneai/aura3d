import { describe, expect, it } from "vitest";
import { AnimationClip, AnimationMixer, AnimationTrack, NumberKeyframeTrack, createClipFromMorphTargetSequence } from "@aura3d/animation";
import { Geometry, applyMorphTargets, morphTargetsToAbsolute, morphTargetsToRelative, type MorphTargetDelta } from "@aura3d/rendering";
import { Group, Mesh, Scene, deserializeScene, serializeScene } from "@aura3d/scene";

const face = (): Mesh => new Mesh({ name: "face", renderable: { geometry: "face-geometry", material: "skin" } })
  .updateMorphTargets(["smile", "blink", "frown"]);

describe("Mesh morph target influences", () => {
  it("declares targets, exposes the dictionary and reads and writes weights by name or index", () => {
    const mesh = face();
    expect(mesh.morphTargetInfluences).toEqual([0, 0, 0]);
    expect(mesh.morphTargetDictionary).toEqual({ smile: 0, blink: 1, frown: 2 });
    mesh.setMorphTargetInfluence("blink", 0.75).setMorphTargetInfluence(2, 0.25);
    expect(mesh.morphTargetInfluences).toEqual([0, 0.75, 0.25]);
    expect(mesh.getMorphTargetInfluence("blink")).toBe(0.75);
    expect(mesh.getMorphTargetInfluence(2)).toBe(0.25);
    // The influences are the array the renderer reads: there is no copy to keep in step.
    expect(mesh.morphTargetInfluences).toBe(mesh.renderable!.morphWeights);
    mesh.morphTargetInfluences![0] = 1;
    expect(mesh.renderable!.morphWeights).toEqual([1, 0.75, 0.25]);
    expect(() => mesh.setMorphTargetInfluence("wink", 1)).toThrow(/no morph target "wink"/);
    expect(() => mesh.getMorphTargetInfluence(3)).toThrow(/no morph target 3/);
    expect(() => mesh.setMorphTargetInfluence("smile", Number.NaN)).toThrow(/finite/);
  });

  it("keeps weights by index when the target list changes", () => {
    const mesh = face().setMorphTargetInfluence("smile", 0.5).setMorphTargetInfluence("frown", 0.9);
    mesh.updateMorphTargets(["smile", "blink"]);
    expect(mesh.morphTargetInfluences).toEqual([0.5, 0]);
    mesh.updateMorphTargets(["smile", "blink", "frown", "wink"]);
    expect(mesh.morphTargetInfluences).toEqual([0.5, 0, 0, 0]);
    // Unnamed targets: a count, no dictionary.
    mesh.updateMorphTargets(2);
    expect(mesh.morphTargetInfluences).toEqual([0.5, 0]);
    expect(mesh.morphTargetDictionary).toEqual({});
    expect(mesh.getMorphTargetInfluence(0)).toBe(0.5);
    // A duplicated name resolves to its first index, as a glTF mesh with repeated names does.
    expect(face().updateMorphTargets(["a", "b", "a"]).morphTargetDictionary).toEqual({ a: 0, b: 1 });
    expect(() => new Mesh({ name: "bare" }).updateMorphTargets(["a"])).toThrow(/renderable/);
    expect(new Mesh({ name: "bare" }).morphTargetInfluences).toBeUndefined();
  });

  it("gives each mesh and each clone its own influences", () => {
    const first = face();
    const second = face();
    first.setMorphTargetInfluence("smile", 1);
    expect(second.morphTargetInfluences).toEqual([0, 0, 0]);
    const copy = first.clone();
    expect(copy.morphTargetInfluences).toEqual([1, 0, 0]);
    expect(copy.morphTargetDictionary).toEqual({ smile: 0, blink: 1, frown: 2 });
    copy.setMorphTargetInfluence("smile", 0.2);
    expect(first.getMorphTargetInfluence("smile")).toBe(1);
  });

  it("survives scene serialization with names and weights", () => {
    const scene = new Scene();
    const mesh = face().setMorphTargetInfluence("blink", 0.4);
    scene.root.addChild(mesh);
    const restored = deserializeScene(JSON.parse(JSON.stringify(serializeScene(scene))));
    const copy = restored.findByName("face")[0] as Mesh;
    expect(copy).toBeInstanceOf(Mesh);
    expect(copy.morphTargetInfluences).toEqual([0, 0.4, 0]);
    expect(copy.morphTargetDictionary).toEqual({ smile: 0, blink: 1, frown: 2 });
  });
});

describe("animating morph target influences from a clip", () => {
  it("drives one influence by name and by index", () => {
    const mesh = face();
    const root = new Group({ name: "head" });
    root.addChild(mesh);
    const mixer = new AnimationMixer(undefined, { root });
    mixer.clipAction(new AnimationClip({ name: "expressions", tracks: [
      NumberKeyframeTrack("face.morphTargetInfluences[smile]", [0, 2], [0, 1]),
      NumberKeyframeTrack("face.morphTargetInfluences[2]", [0, 2], [1, 0])
    ] })).play();
    mixer.update(0.5);
    // Linear: smile 0.5 / 2 = 0.25, frown 1 - 0.25 = 0.75; blink is not animated.
    expect(mesh.morphTargetInfluences).toEqual([0.25, 0, 0.75]);
    mixer.update(1);
    expect(mesh.morphTargetInfluences).toEqual([0.75, 0, 0.25]);
    expect(mixer.snapshot().applyErrors ?? []).toEqual([]);
  });

  it("drives all influences from one weights track, as a glTF clip does", () => {
    const mesh = face();
    const mixer = new AnimationMixer(undefined, { root: mesh });
    mixer.clipAction(new AnimationClip({ name: "talk", tracks: [
      new AnimationTrack<readonly number[]>({ target: "face.weights", valueType: "number-array", valueSize: 3, keyframes: [
        { time: 0, value: [0, 0, 0] }, { time: 1, value: [1, 0.5, 0] }, { time: 2, value: [0, 1, 1] }
      ] })
    ] })).play();
    mixer.update(0.5);
    expect(mesh.morphTargetInfluences).toEqual([0.5, 0.25, 0]);
    mixer.update(1);
    expect(mesh.morphTargetInfluences).toEqual([0.5, 0.75, 0.5]);
  });

  it("blends two actions on the same influence by weight", () => {
    const mesh = face();
    const mixer = new AnimationMixer(undefined, { root: mesh });
    const hold = (name: string, value: number) => new AnimationClip({ name, tracks: [NumberKeyframeTrack("face.morphTargetInfluences[smile]", [0, 1], [value, value])] });
    mixer.clipAction(hold("wide", 1)).play().setEffectiveWeight(0.25);
    mixer.clipAction(hold("half", 0.4)).play().setEffectiveWeight(0.75);
    mixer.update(0.1);
    // 0.25 * 1 + 0.75 * 0.4 = 0.55
    expect(mesh.getMorphTargetInfluence("smile")).toBeCloseTo(0.55, 12);
  });

  it("plays a morph-sequence clip on the mesh", () => {
    const mesh = face();
    const mixer = new AnimationMixer(undefined, { root: mesh });
    // 3 targets at 1 frame per second: smile at 0 s, blink at 1 s, frown at 2 s, back to smile at 3 s.
    const clip = createClipFromMorphTargetSequence("cycle", [{ name: "smile" }, { name: "blink" }, { name: "frown" }], 1);
    mixer.clipAction(clip, mesh).play();
    mixer.update(0.5);
    expect(mesh.morphTargetInfluences).toEqual([0.5, 0.5, 0]);
    mixer.update(1);
    expect(mesh.morphTargetInfluences).toEqual([0, 0.5, 0.5]);
  });
});

describe("morph targets as complete shapes or as offsets", () => {
  // A right triangle and one morphed shape that moves the second vertex from x = 1 to x = 3.
  const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
  const normals = [0, 0, 1, 0, 0, 1, 0, 0, 1];
  const wideShape = { name: "wide", positions: [0, 0, 0, 3, 0, 0, 0, 1, 0], normals: [0, 0, 1, 0, 1, 0, 0, 0, 1] };

  it("converts complete shapes to offsets and back", () => {
    const [offsets] = morphTargetsToRelative({ positions, normals }, [wideShape]);
    expect(offsets!.name).toBe("wide");
    expect([...offsets!.positions]).toEqual([0, 0, 0, 2, 0, 0, 0, 0, 0]);
    expect([...offsets!.normals!]).toEqual([0, 0, 0, 0, 1, -1, 0, 0, 0]);
    const [shape] = morphTargetsToAbsolute({ positions, normals }, [offsets!]);
    expect([...shape!.positions]).toEqual(wideShape.positions);
    expect([...shape!.normals!]).toEqual(wideShape.normals);
    expect(() => morphTargetsToRelative({ positions }, [wideShape])).toThrow(/base geometry has none/);
    expect(() => morphTargetsToRelative({ positions }, [{ positions: [0, 0, 0] }])).toThrow(/must hold 9 numbers/);
  });

  it("blends to the same vertices as blending the complete shapes", () => {
    const tallShape = { name: "tall", positions: [0, 0, 0, 1, 0, 0, 0, 4, 0] };
    const relative = morphTargetsToRelative({ positions }, [{ name: "wide", positions: wideShape.positions }, tallShape]);
    const deltas: MorphTargetDelta[] = relative.map(target => ({
      name: target.name!, positions: [0, 1, 2].map(vertex => [target.positions[vertex * 3]!, target.positions[vertex * 3 + 1]!, target.positions[vertex * 3 + 2]!] as const)
    }));
    // The built-in triangle, moved onto the test's base positions.
    const geometry = Geometry.triangle();
    for (let vertex = 0; vertex < 3; vertex++) geometry.vertexBuffer.setAttribute(vertex, "position", positions.slice(vertex * 3, vertex * 3 + 3));
    const weights = [0.5, 0.25];
    const morphed = applyMorphTargets(geometry, deltas, weights);
    // Complete shapes: base * (1 - 0.5 - 0.25) + wide * 0.5 + tall * 0.25.
    //   vertex 1: x = 1 * 0.25 + 3 * 0.5 + 1 * 0.25 = 2;  vertex 2: y = 1 * 0.25 + 1 * 0.5 + 4 * 0.25 = 1.75
    const read = (vertex: number): number[] => [...morphed.vertexBuffer.getAttribute(vertex, "position")].slice(0, 3);
    expect(read(0)).toEqual([0, 0, 0]);
    expect(read(1)).toEqual([2, 0, 0]);
    expect(read(2)).toEqual([0, 1.75, 0]);
    morphed.dispose();
    geometry.dispose();
  });
});
