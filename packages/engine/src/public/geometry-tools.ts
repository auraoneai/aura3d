export {
  computeAuraCreasedNormals,
  convertAuraTriangleTopology,
  deepCloneAuraAttribute,
  deinterleaveAuraAttributes,
  deinterleaveAuraGeometry,
  estimateAuraGeometryMemory,
  evaluateAuraDeformedAttributes,
  evaluateAuraMorphPositions,
  interleaveAuraAttributes,
  interleaveAuraAttributeViews,
  mergeAuraGeometryGroups,
  regroupAuraGeometryByMaterial,
  remapAuraGeometryVertices,
  weldAuraGeometry
} from "../agent-api/geometry/GeometryUtilities.js";
export type {
  AuraAttributeStorage,
  AuraGeometryMemoryEstimate,
  AuraGeometrySkin,
  AuraInterleavedAttributes,
  AuraInterleavedViews,
  AuraWeldResult
} from "../agent-api/geometry/GeometryUtilities.js";
export {
  deformAuraMeshAlongCurve,
  simplifyAuraMesh,
  splitAuraMeshEdges,
  tessellateAuraMesh
} from "../agent-api/geometry/MeshModifiers.js";
export type {
  AuraCurveVector,
  AuraMeshCurve,
  AuraMeshDeformOptions,
  AuraMeshEdgeSplitOptions,
  AuraMeshModifierDiagnostic,
  AuraMeshModifierResult,
  AuraMeshSimplifyOptions,
  AuraMeshTessellateOptions
} from "../agent-api/geometry/MeshModifiers.js";
export { bevelAuraMesh } from "../agent-api/geometry/MeshBevel.js";
export type { AuraMeshBevelOptions } from "../agent-api/geometry/MeshBevel.js";
export { buildUVAtlas } from "../agent-api/geometry/UVAtlas.js";
export type {
  UVAtlasChart,
  UVAtlasDestination,
  UVAtlasGeometry,
  UVAtlasOptions,
  UVAtlasRect,
  UVAtlasResult,
  UVAtlasSeam
} from "../agent-api/geometry/UVAtlas.js";
export { createMeshSurfaceSampler, MeshSurfaceSampler } from "../agent-api/geometry/MeshSurfaceSampler.js";
export type { AuraMeshSurfaceSample, AuraMeshSurfaceSamplerOptions } from "../agent-api/geometry/MeshSurfaceSampler.js";
export { dequantizeAuraGeometry, quantizeAuraGeometry } from "../agent-api/geometry/MeshCompression.js";
export type {
  AuraGeometryQuantizeOptions,
  AuraGeometryUncompressedField,
  AuraQuantizedGeometry,
  AuraQuantizedStream
} from "../agent-api/geometry/MeshCompression.js";
export { AuraTopologyValidationError, validateAuraGeometryTopology } from "../agent-api/geometry/TopologyValidation.js";
export type {
  AuraTopologyDegenerateFace,
  AuraTopologyEdge,
  AuraTopologyInvalidIndex,
  AuraTopologyValidationErrorCode,
  AuraTopologyValidationOptions,
  AuraTopologyValidationResult
} from "../agent-api/geometry/TopologyValidation.js";
export type { AuraCustomGeometrySpec, AuraCustomVertexAttributeSpec } from "../agent-api/RootGeometry.js";
// three.js r187 parity: BufferGeometryUtils.computeMikkTSpaceTangents (docs/api/parity-geometry-addons-helpers.md).
export { computeAuraMikkTSpaceTangents } from "../agent-api/geometry/MikkTSpaceTangents.js";
export type { AuraMikkTSpaceModule, AuraMikkTSpaceOptions, AuraMikkTSpaceResult } from "../agent-api/geometry/MikkTSpaceTangents.js";
// three.js r187 parity: FontLoader, Font.generateShapes and TextGeometry for typeface.json fonts.
export { TypefaceLoader, loadTypeface } from "../agent-api/geometry/TypefaceLoader.js";
export { createAuraTextGeometry, parseTypeface } from "../agent-api/geometry/TypefaceText.js";
export { parseTTF, type AuraTTFOptions } from "../agent-api/geometry/TrueType.js";
export type { AuraTextGeometryOptions, AuraTextGeometryResult, AuraTextLayoutOptions, AuraTextShape, AuraTypeface, AuraTypefaceData } from "../agent-api/geometry/TypefaceText.js";
export { importedGeometry } from "../agent-api/geometry/ImportedGeometry.js";
export { createAuraCoasterTrack, type AuraCoasterTrack, type AuraCoasterOptions } from "../agent-api/procedural/rollerCoaster.js";
export {
  createAuraCarGeometry, createAuraPedestrianGeometry, createAuraSkyscraperGeometry,
  createAuraCityInstances, type AuraCityInstance, type AuraCityInstances
} from "../agent-api/procedural/city.js";
export { curveFlow } from "../agent-api/geometry/CurveFlow.js";
export type { AuraCurveFlow, AuraCurveFlowInstance, AuraCurveFlowOptions } from "../agent-api/geometry/CurveFlow.js";
export { createAuraCurveModifierGPU } from "../agent-api/geometry/CurveModifierGPU.js";
export type { AuraCurveInstance, AuraCurveModifierGPU, AuraCurveModifierGPUOptions } from "../agent-api/geometry/CurveModifierGPU.js";
export type { AuraCurvePass } from "../agent-api/geometry/CurveModifierShaders.js";
export { debugUVLayout } from "../agent-api/geometry/DebugUVLayout.js";
export { TileCreasedNormalsPlugin, type TileCreasedNormalsOptions } from "../agent-api/geometry/TileCreasedNormals.js";
