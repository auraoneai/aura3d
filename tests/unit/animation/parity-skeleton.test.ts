import { describe, expect, it } from "vitest";
import { Skeleton, composeMat4, multiplyMat4, type Mat4, type Quat, type Vec3 } from "@aura3d/animation";

const quat = (axis: Vec3, angle: number): Quat => {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
};
const expectMatrix = (actual: ArrayLike<number>, expected: ArrayLike<number>, digits = 6): void => {
  for (let i = 0; i < 16; i++) expect(actual[i]).toBeCloseTo(expected[i]!, digits);
};
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** A three-bone arm in a non-trivial rest pose: rotated, offset and non-uniformly scaled. */
function arm(): Skeleton {
  return new Skeleton([
    { name: "shoulder", parentIndex: -1, translation: [1, 2, 3], rotation: quat([0, 0, 1], 0.4) },
    { name: "elbow", parentIndex: 0, translation: [0, 1.5, 0], rotation: quat([1, 0, 0], -0.7), scale: [1, 2, 0.5] },
    { name: "wrist", parentIndex: 1, translation: [0.2, 1, -0.3], rotation: quat([0, 1, 0], 2.5) }
  ]);
}

describe("Skeleton lookups", () => {
  it("finds bones and joint indices by name", () => {
    const skeleton = arm();
    expect(skeleton.getBoneByName("elbow")).toBe(skeleton.bones[1]);
    expect(skeleton.getBoneIndex("wrist")).toBe(2);
    expect(skeleton.getBoneByName("knee")).toBeUndefined();
    expect(skeleton.getBoneIndex("knee")).toBe(-1);
  });
});

describe("Skeleton bind pose", () => {
  it("calculateInverses makes the current pose the bind pose", () => {
    const skeleton = arm();
    // Before: the inverse bind matrices are identity, so the palette is just the world matrices.
    expect([...skeleton.matrixPalette()[1]!]).not.toEqual(IDENTITY);
    skeleton.calculateInverses();
    // After: every palette matrix is identity, so a mesh skinned to this pose is undeformed.
    for (const matrix of skeleton.matrixPalette()) expectMatrix(matrix, IDENTITY);
    // Each inverse bind matrix really is the inverse of the bone's world matrix.
    const worlds = skeleton.worldMatrices().map(matrix => [...matrix] as unknown as Mat4);
    skeleton.bones.forEach((bone, index) => expectMatrix(multiplyMat4(bone.inverseBindMatrix, worlds[index]!), IDENTITY));
  });

  it("deforms relative to the bind pose once a bone moves", () => {
    const skeleton = arm();
    skeleton.calculateInverses();
    skeleton.bones[2]!.translation = [0.2, 1.5, -0.3]; // slide the wrist half a unit along its parent's Y
    const palette = skeleton.matrixPalette();
    expectMatrix(palette[0]!, IDENTITY);
    expectMatrix(palette[1]!, IDENTITY);
    // The wrist's palette is a pure translation by the elbow's world Y axis times 0.5.
    const elbowWorld = skeleton.worldMatrices()[1]!;
    const wrist = palette[2]!;
    expect(wrist[12]).toBeCloseTo(elbowWorld[4]! * 0.5, 6);
    expect(wrist[13]).toBeCloseTo(elbowWorld[5]! * 0.5, 6);
    expect(wrist[14]).toBeCloseTo(elbowWorld[6]! * 0.5, 6);
    expect(wrist[0]).toBeCloseTo(1, 6);
    expect(wrist[5]).toBeCloseTo(1, 6);
  });

  it("pose() returns an animated skeleton to its bind pose", () => {
    const skeleton = arm();
    skeleton.calculateInverses();
    const rest = skeleton.bones.map(bone => composeMat4(bone.translation, bone.rotation, bone.scale));
    // Animate every bone away from the rest pose.
    skeleton.bones[0]!.rotation = quat([0, 1, 0], 1.1);
    skeleton.bones[0]!.translation = [-4, 0, 9];
    skeleton.bones[1]!.rotation = quat([0, 0, 1], -2);
    skeleton.bones[1]!.scale = [3, 3, 3];
    skeleton.bones[2]!.translation = [7, 7, 7];
    expect(skeleton.matrixPalette()[2]![12]).not.toBeCloseTo(0, 3);
    skeleton.pose();
    skeleton.bones.forEach((bone, index) => expectMatrix(composeMat4(bone.translation, bone.rotation, bone.scale), rest[index]!));
    for (const matrix of skeleton.matrixPalette()) expectMatrix(matrix, IDENTITY);
    // The recovered scale and unit rotation match what was authored.
    expect(skeleton.bones[1]!.scale[1]).toBeCloseTo(2, 6);
    expect(Math.hypot(...skeleton.bones[1]!.rotation)).toBeCloseTo(1, 9);
  });

  it("pose() recovers a rotation of more than 180 degrees about each axis", () => {
    for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]) {
      const skeleton = new Skeleton([{ name: "root", parentIndex: -1, rotation: quat(axis, 3.0), translation: [1, 0, 0] }]);
      skeleton.calculateInverses();
      const rest = composeMat4(skeleton.bones[0]!.translation, skeleton.bones[0]!.rotation, skeleton.bones[0]!.scale);
      skeleton.bones[0]!.rotation = [0, 0, 0, 1];
      skeleton.pose();
      expectMatrix(composeMat4(skeleton.bones[0]!.translation, skeleton.bones[0]!.rotation, skeleton.bones[0]!.scale), rest);
    }
  });
});

describe("Skeleton bone texture and clone", () => {
  it("packs the palette into a square RGBA float texture, four texels per bone", () => {
    const skeleton = arm();
    const { data, size } = skeleton.computeBoneTexture();
    expect(size).toBe(4); // 3 bones need 12 texels; the smallest square with a side multiple of 4
    expect(data).toHaveLength(4 * 4 * 4);
    const palette = skeleton.matrixPaletteBuffer();
    expect([...data.subarray(0, 48)]).toEqual([...palette]);
    expect([...data.subarray(48)]).toEqual(new Array(16).fill(0));

    const many = new Skeleton(Array.from({ length: 49 }, (_, index) => ({ name: `bone${index}`, parentIndex: index - 1 })));
    expect(many.computeBoneTexture().size).toBe(16); // 196 texels -> 16 x 16
    const five = new Skeleton(Array.from({ length: 5 }, (_, index) => ({ name: `bone${index}`, parentIndex: index - 1 })));
    expect(five.computeBoneTexture().size).toBe(8); // 20 texels do not fit 4 x 4
  });

  it("clone copies the pose and shares nothing", () => {
    const skeleton = arm();
    skeleton.calculateInverses();
    const copy = skeleton.clone();
    expect(copy).not.toBe(skeleton);
    expect(copy.bones.map(bone => bone.name)).toEqual(["shoulder", "elbow", "wrist"]);
    copy.matrixPalette().forEach((matrix, index) => expectMatrix(matrix, skeleton.matrixPalette()[index]!));
    copy.bones[1]!.translation = [9, 9, 9];
    (copy.bones[0]!.inverseBindMatrix as unknown as number[])[12] = 5;
    expect(skeleton.bones[1]!.translation).toEqual([0, 1.5, 0]);
    expect(skeleton.bones[0]!.inverseBindMatrix[12]).not.toBe(5);
  });
});
