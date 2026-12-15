/** Optional Gaussian splat and scalar volume rendering. */
export { packGaussianSplatBands, unpackGaussianSplatBands, gaussianSplatOpacity, gaussianSplatBaseColor, gaussianSplatCovariance } from "./GaussianSplatUtils.js";
export { GaussianSplatRenderer, gaussianSphericalHarmonicBasis, gaussianSplatGpuInstanceBytes, GAUSSIAN_SPLAT_DEFAULT_MAX_GPU_BYTES, GAUSSIAN_SPLAT_DEFAULT_MAX_SPLATS } from "./GaussianSplatRenderer.js";
export type { GaussianSplatCloud, GaussianSplatRenderOptions, GaussianSplatDrawInput, GaussianSplatFrame, GaussianSplatPreparedFrame, GaussianSplatTransparentRun } from "./GaussianSplatRenderer.js";
export { VolumeRenderer, buildVolumeTransferTable } from "./VolumeRenderer.js";
export { WebGPUScalarVolumeRenderer } from "./webgpu/ScalarVolumePass.js";
export type { WebGPUScalarVolumeDraw } from "./webgpu/ScalarVolumePass.js";
export type { VolumeDimensions, VolumePlane, VolumeColor, VolumeSamples, VolumeTransferStop, ScalarVolumeData, VolumeRendererOptions, VolumeRenderMode, VolumeDrawOptions, VolumeRendererDiagnostics, VolumeFrameLease } from "./VolumeRenderer.js";
export type { ScalarVolumeBounds, ScalarVolumeDrawRecord } from "./renderer/ScalarVolumeFrame.js";
export type { VolumeSampleGraph } from "./program/VolumeSampleGraph.js";
