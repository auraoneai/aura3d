/** Optional format importers, including the explicit bounded VOX adapter. Some formats require a caller-provided codec. */
export * from "./loaders/AnimationFormatLoaders.js";
export * from "./loaders/ColladaLoader.js";
export * from "./loaders/ColorLutLoaders.js";
export * from "./loaders/FBXLoader.js";
export * from "./loaders/GaussianSplatLoader.js";
export * from "./loaders/ImageFormatLoaders.js";
export * from "./loaders/LWOLoader.js";
export * from "./loaders/MaterialDocumentLoader.js";
export { AMFLoader, TDSLoader, VRMLLoader, LDrawLoader, KMZLoader, parseAMF, parse3DS, parseVRML, parseLDraw, mergeLDrawObject, parseKMZ } from "./loaders/LegacySceneLoaders.js";
export type { LegacySceneOptions, LDrawImportOptions, LDrawEdge, MergedLDrawObject, LegacySceneImport, KMZImport, LoadedLegacySceneAsset } from "./loaders/LegacySceneLoaders.js";
export * from "./loaders/MeshFormatLoaders.js";
export { MTLLoader, parseMTL } from "./loaders/MTLFormatLoader.js";
export type { MTLLibrary, MTLMaterial, MTLTexture } from "./loaders/MTLFormatLoader.js";
export * from "./loaders/Model3MFLoader.js";
export * from "./loaders/RhinoLoader.js";
export * from "./loaders/ScalarVolumeLoader.js";
export * from "./loaders/ScientificFormatLoaders.js";
export * from "./loaders/USDLoader.js";
export * from "./loaders/VectorFormatLoaders.js";
export * from "./loaders/VoxelFormatLoaders.js";
export * from "./loaders/NativeFormatCatalog.js";

export { scene, loadObjectDocument, type ObjectSceneAsset } from "./ObjectDocument";
