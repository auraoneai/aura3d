import type { AnimationPose } from "@aura3d/animation";
import type { WebXRHandSample } from "@aura3d/input";
import { Quaternion, Vector3 } from "@aura3d/math";
import type { AuraAssetRef } from "../nodes/types.js";
import type { AuraXRHandJointName } from "./XRInputRig.js";

export interface AuraXRHandSkin {
  /** A metre-scale skinned GLB in the XR hand joint coordinate convention. */
  readonly asset: AuraAssetRef<"model">;
  /** Missing joints either hide the whole skin or fall back to their GLB bind pose. */
  readonly missingJoint?: "hide" | "bind-pose";
  /** Exact GLB bone names and their parent joint. Omit parent for a bone rooted in reference space. */
  readonly bones: Readonly<Partial<Record<AuraXRHandJointName, {
    readonly name: string;
    readonly parent?: AuraXRHandJointName;
    readonly bindTranslation?: readonly [number, number, number];
    readonly bindRotation?: readonly [number, number, number, number];
  }>>>;
}

export function resolveXRHandSkinPose(skin: AuraXRHandSkin, hand: WebXRHandSample): AnimationPose | undefined {
  if (!hand.tracked) return undefined;
  const bones: AnimationPose["bones"] = Object.create(null);
  // Convert both endpoints into bone space before taking the relative transform.
  // A parent's bind offset must not be applied a second time to the child's tip.
  const boneFrame = (joint: AuraXRHandJointName) => {
    const sample = hand.joints[joint];
    if (!sample?.position || !sample.orientation) return undefined;
    const binding = skin.bones[joint];
    let position = new Vector3(...sample.position);
    let rotation = new Quaternion(...sample.orientation).normalize();
    if (binding?.bindTranslation) position = position.add(rotation.rotateVector(new Vector3(...binding.bindTranslation)));
    if (binding?.bindRotation) rotation = rotation.multiply(new Quaternion(...binding.bindRotation)).normalize();
    return { position, rotation };
  };
  for (const joint of Object.keys(skin.bones) as AuraXRHandJointName[]) {
    const binding = skin.bones[joint]!;
    const child = boneFrame(joint);
    const parent = binding.parent && boneFrame(binding.parent);
    if (!child || (binding.parent && !parent)) {
      if (skin.missingJoint === "bind-pose") continue;
      return undefined;
    }
    let { position, rotation } = child;
    if (parent) {
      const inverse = parent.rotation.inverse();
      position = inverse.rotateVector(position.subtract(parent.position));
      rotation = inverse.multiply(rotation).normalize();
    }
    bones[binding.name] = { position, rotation };
  }
  return Object.keys(bones).length > 0 ? { bones } : undefined;
}
