/**
 * Side-effect-free exports and explicit registrar for rendering lane prd04
 * (physical materials, shader chunks, lobes, features, transmission).
 */
import { registerPrd04ShaderChunks } from "../shaders/physical/index.js";
import { registerPrd04MaterialLobes } from "../materials/lobes.js";
import { registerPrd04ShaderFeatures } from "../materials/features.js";
import { registerPrd04TransmissionContributor } from "../forward/Transmission.js";

let registered = false;

export function registerPrd04RenderingLane(): void {
  if (registered) return;
  registered = true;

  registerPrd04ShaderChunks();
  registerPrd04MaterialLobes();
  registerPrd04ShaderFeatures();
  registerPrd04TransmissionContributor();
}

export { registerPrd04ShaderChunks };
export { registerPrd04MaterialLobes } from "../materials/lobes.js";
export { registerPrd04ShaderFeatures, uvTransformMatrix } from "../materials/features.js";
export {
  PhysicalMaterial,
  type PhysicalMaterialDescriptor,
  type PhysicalMapBinding,
  type PhysicalMapSlot,
  type PhysicalFeatureSet
} from "../materials/PhysicalMaterial.js";
export { physicalFeatureSet, physicalMaterialLobeInput, legacyPhysicalDescriptor } from "../materials/PhysicalFeatures.js";
export {
  generateProceduralMaterialTexture,
  proceduralScalarFieldToNormalMap,
  proceduralBrushedMetalNormalMap,
  proceduralBrushedMetalRoughnessMap,
  proceduralRadialBrushedNormalMap,
  proceduralRadialBrushedRoughnessMap,
  type ProceduralMaterialTexture,
  type ProceduralMaterialKind,
  type ProceduralMaterialParams
} from "../ProceduralMaterialTextures.js";
export { TransmissionRenderTarget } from "../TransmissionRenderTarget.js";
export {
  transmissionFrameContributor,
  registerPrd04TransmissionContributor,
  prd04TransmissionDiagnostics,
  TRANSMISSION_BLACKBOARD_KEY,
  TRANSMISSION_LANE_RESOURCE,
  itemReportsTransmissionLobe,
  type Prd04TransmissionDiagnostics
} from "../forward/Transmission.js";
export {
  applyTextureBudget,
  releaseTextureBudget,
  resetTextureBudgetLedger,
  textureBudgetReport,
  DEFAULT_TEXTURE_BUDGET_POLICY,
  type TextureBudgetPolicy
} from "../textures/TextureBudget.js";
export { setRendererQrFlags, rendererQrFlags } from "../renderer/FrameGraph.js";
