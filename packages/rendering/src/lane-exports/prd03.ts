/**
 * Side-effect-free exports and explicit registrar for rendering lane prd03
 * (post-processing graph, velocity MRT, screen feel, post quality tiers).
 */

import { postPipelineSlot, PostGraph } from "../post/PostGraph.js";
import { provideVelocityHistory } from "../forward/Velocity.js";
import { registerShaderChunk, registerShaderFeature } from "../contracts/program.js";
import { registerIndirectFractionShader } from "../post/chunks/indirectFraction.glsl.js";
import { registerVelocityShader } from "../post/chunks/velocity.glsl.js";
import { registerScreenFeelConsumer } from "../post/ScreenFeelPass.js";
import { registerPostOnlyTierContributor } from "../post/PostQualityTiers.js";

let registered = false;

export function registerPrd03RenderingLane(): void {
  if (registered) return;
  registered = true;

  if (!postPipelineSlot.provided) postPipelineSlot.provide(new PostGraph());
  provideVelocityHistory();
  registerIndirectFractionShader(registerShaderChunk, registerShaderFeature);
  registerVelocityShader(registerShaderChunk, registerShaderFeature);
  registerScreenFeelConsumer();
  registerPostOnlyTierContributor();
}

export { postPipelineSlot, PostGraph, planPostGraph, resolvePostGraph, type PostGraphLike, type PostGraphFrame } from "../post/PostGraph.js";
export { velocityHistorySlot, VelocityHistory, createScopedVelocityHistory, postVelocityCoverage, type VelocitySurface, type VelocityUniformBinder, bindVelocityUniforms } from "../forward/Velocity.js";
export { PostTimer } from "../post/PostTimer.js";
export { SCREEN_FEEL_PASS_ID, screenFeelFrameState } from "../post/ScreenFeelPass.js";
export { postGraphV2LastOutcome, postV2ModulesReady } from "../renderer/PostprocessExecution.js";
export { postBloomSelection } from "../renderer/BloomSelection.js";
export { postSkippedReasons, postStagesRan } from "../renderer/postSkipped.js";
export { applyToneOperator, POST_TONE_OPERATORS, acesFilmicToneMapping, agxToneMapping, neutralToneMapping, reinhardToneMapping, linearToneMapping, cineonToneMapping, type AuraToneOperator, type Vec3 } from "../post/ToneOperators.js";
export { MSAA_PIXEL_GUARD, resolvePostAntiAlias, webgpuTaaEligible, type PostAntiAliasAuthoredMode, type PostAntiAliasInput, type PostAntiAliasResolution } from "../post/PostAntiAlias.js";
export {
  resolvePostTier,
  POST_ONLY_TIER_FLAG,
  POST_ONLY_TIER_CONTRIBUTOR,
  resolvePostOnlyTier,
  postOnlyTierFor,
  recordPostOnlyTier,
  clearPostOnlyTier,
  type PostTierContext,
  type PostTierResolution
} from "../post/PostQualityTiers.js";
export {
  POST_STAGE_DESCRIPTORS,
  POST_INSERT_ANCHORS,
  type PostStageDescriptor,
  type PostStageInput,
  type PostTargetFormat,
  type GtaoOptions,
  type BloomOptionsV2,
  type TaaOptions,
  type DofOptions,
  type MotionBlurOptions,
  type GodRayOptions,
  type ColorGradeOptionsV2,
  type LutTexture3D,
  type AutoExposureOptionsV2,
  type Rgb
} from "../post/PostGraph.js";
