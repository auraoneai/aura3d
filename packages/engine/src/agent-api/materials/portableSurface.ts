import { PortableShaderMaterial } from "@aura3d/rendering";
import { punctualShadowFragmentGlsl, punctualShadowFragmentWgsl } from "../nodes/shaders/receiver.js";

export const clippingChunks = PortableShaderMaterial.clippingChunks;
const shared = PortableShaderMaterial.surfaceChunks;
export const surface = {
  skinningWgsl: shared.skinningWgsl,
  localShadowGlsl: shared.localShadowGlsl + punctualShadowFragmentGlsl("point", true) + punctualShadowFragmentGlsl("spot", true),
  localShadowWgsl: shared.localShadowWgsl + punctualShadowFragmentWgsl("point", true) + punctualShadowFragmentWgsl("spot", true)
};
