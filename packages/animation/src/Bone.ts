import { composeMat4, identityMat4, type Mat4, type Quat, type Vec3 } from "./Keyframe.js";

export type BoneDescriptor = {
  readonly name: string;
  readonly parentIndex: number;
  readonly translation?: Vec3;
  readonly rotation?: Quat;
  readonly scale?: Vec3;
  readonly inverseBindMatrix?: Mat4;
  /** Tag this bone as the start (or a member) of a spring-bone chain (secondary dynamics). */
  readonly springChain?: boolean;
};

export class Bone {
  readonly name: string;
  readonly parentIndex: number;
  translation: Vec3;
  rotation: Quat;
  scale: Vec3;
  inverseBindMatrix: Mat4;
  /** True when this bone participates in a spring-bone chain solved by `createSpringChain`. */
  springChain: boolean;

  constructor(descriptor: BoneDescriptor) {
    if (descriptor.name.trim().length === 0) {
      throw new Error("Bone name cannot be empty.");
    }
    this.name = descriptor.name;
    this.parentIndex = descriptor.parentIndex;
    this.translation = descriptor.translation ?? [0, 0, 0];
    this.rotation = descriptor.rotation ?? [0, 0, 0, 1];
    this.scale = descriptor.scale ?? [1, 1, 1];
    this.inverseBindMatrix = descriptor.inverseBindMatrix ?? identityMat4();
    this.springChain = descriptor.springChain ?? false;
  }

  localMatrix(): Mat4 {
    return composeMat4(this.translation, this.rotation, this.scale);
  }

  /**
   * A copy of this bone in its current pose that shares no data with it.
   *
   * @example
   * import { Bone } from "@aura3d/engine/animation";
   *
   * const hand = new Bone({ name: "hand", parentIndex: 0, translation: [0, 1, 0] });
   * const copy = hand.clone();
   */
  clone(): Bone {
    return new Bone({
      name: this.name,
      parentIndex: this.parentIndex,
      translation: [this.translation[0], this.translation[1], this.translation[2]],
      rotation: [this.rotation[0], this.rotation[1], this.rotation[2], this.rotation[3]],
      scale: [this.scale[0], this.scale[1], this.scale[2]],
      inverseBindMatrix: [...this.inverseBindMatrix] as unknown as Mat4,
      springChain: this.springChain
    });
  }
}
