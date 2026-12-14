import type { AnimationPose } from "@aura3d/animation";
import type { WebXRHandSample } from "@aura3d/input";
import { Quaternion, Vector3 } from "@aura3d/math";
import type { AuraAssetRef } from "../nodes/types.js";
import type { AuraXRHandJointName } from "./XRInputRig.js";

export interface AuraXRHandSkin {
  /** A metre-scale skinned GLB in the XR hand joint coordinate convention. */
  readonly asset: AuraAssetRef<"model">;
  /** Exact GLB bone names and their parent joint. Omit parent for a bone rooted in reference space. */
  readonly bones: Readonly<Partial<Record<AuraXRHandJointName, {
    readonly name: string;
    readonly parent?: AuraXRHandJointName;
  }>>>;
}

export function resolveXRHandSkinPose(skin: AuraXRHandSkin, hand: WebXRHandSample): AnimationPose | undefined {
  if (!hand.tracked) return undefined;
  const bones: AnimationPose["bones"] = Object.create(null);
  for (const [joint, binding] of Object.entries(skin.bones)) {
    const tracked = hand.joints[joint];
    if (!tracked?.position || !tracked.orientation) return undefined;
    let position = new Vector3(...tracked.position);
    let rotation = new Quaternion(...tracked.orientation).normalize();
    if (binding.parent) {
      const parent = hand.joints[binding.parent];
      if (!parent?.position || !parent.orientation) return undefined;
      const inverse = new Quaternion(...parent.orientation).normalize().inverse();
      position = inverse.rotateVector(position.subtract(new Vector3(...parent.position)));
      rotation = inverse.multiply(rotation).normalize();
    }
    bones[binding.name] = { position, rotation };
  }
  return Object.keys(bones).length > 0 ? { bones } : undefined;
}
