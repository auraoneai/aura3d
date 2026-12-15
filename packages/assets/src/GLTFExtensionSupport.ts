/** The area of glTF an extension affects. */
export type GLTFExtensionSupportFamily =
  | "texture"
  | "geometry"
  | "material"
  | "animation"
  | "scene"
  | "compression";

/**
 * Overall support level of an extension: `"runtime-supported"` is supported beyond diagnostics, `"decoder-required"`
 * needs a decoder, `"parsed-with-limits"` is read and mapped with the limits listed on
 * its entry, `"diagnostic-only"` is recognised and reported, and `"unsupported"` is not known to the loader.
 */
export type GLTFExtensionSupportStatus =
  | "runtime-supported"
  | "decoder-required"
  | "parsed-with-limits"
  | "diagnostic-only"
  | "unsupported";

/**
 * What the loader does with one glTF extension, stage by stage. `requiredAccepted` says whether a document
 * that lists the extension under `extensionsRequired` still loads. `knownLimits` describes, in sentences,
 * what is not covered.
 */
export interface GLTFExtensionSupportEntry {
  readonly name: string;
  readonly family: GLTFExtensionSupportFamily;
  /** Legacy overall classification; use the stage-specific fields for capability decisions. */
  readonly status: GLTFExtensionSupportStatus;
  /** Whether the loader preserves the extension's data in its asset representation. */
  readonly parseSupport: "supported" | "limited" | "decoder-required" | "unsupported";
  /** Whether runtime resources consume the extension's behavior, rather than only preserving data. */
  readonly runtimeSupport: "supported" | "limited" | "decoder-required" | "unsupported";
  /** Whether rendering reflects the extension's behavior; this is not a visual-parity claim. */
  readonly renderSupport: "supported" | "limited" | "decoder-required" | "unsupported";
  readonly requiredAccepted: boolean;
  readonly publicApi: readonly string[];
  readonly decoder?: "draco" | "meshopt" | "ktx2-basis";
  readonly knownLimits: readonly string[];
}

/**
 * The support entries for the extensions one document declares, grouped by status, plus the names that are
 * not supported at all (`unsupportedUsed`) and the required ones that make the load fail (`unsupportedRequired`).
 */
export interface GLTFExtensionSupportEvaluation {
  readonly schemaVersion: "gltf-extension-support";
  readonly requested: readonly GLTFExtensionSupportEntry[];
  readonly supported: readonly GLTFExtensionSupportEntry[];
  readonly runtimeSupported: readonly GLTFExtensionSupportEntry[];
  readonly parsedWithLimits: readonly GLTFExtensionSupportEntry[];
  readonly diagnosticOnly: readonly GLTFExtensionSupportEntry[];
  readonly unsupportedUsed: readonly string[];
  readonly unsupportedRequired: readonly string[];
  readonly notAcceptedUsed: readonly string[];
  readonly decoderRequired: readonly GLTFExtensionSupportEntry[];
}

// These stages intentionally do not follow the legacy status mechanically. For
// example, preserving a factor does not imply that a shader uses it, and a
// decoder may be needed while loading geometry or only when creating textures.
type StageSupport = Pick<GLTFExtensionSupportEntry, "parseSupport" | "runtimeSupport" | "renderSupport">;
const limitedRender: StageSupport = { parseSupport: "supported", runtimeSupport: "limited", renderSupport: "limited" };
const limitedAll: StageSupport = { parseSupport: "limited", runtimeSupport: "limited", renderSupport: "limited" };
const decodedGeometry: StageSupport = { parseSupport: "decoder-required", runtimeSupport: "decoder-required", renderSupport: "decoder-required" };
const decodedTexture: StageSupport = { parseSupport: "supported", runtimeSupport: "decoder-required", renderSupport: "decoder-required" };
/**
 * One entry per glTF extension the loader knows, with its support level at parse, runtime and render time
 * and its known limits. An extension that is absent from this list is not supported.
 *
 * @example
 * import { GLTF_EXTENSION_SUPPORT_MATRIX } from "@aura3d/engine/assets";
 *
 * const needDecoder = GLTF_EXTENSION_SUPPORT_MATRIX.filter((entry) => entry.decoder !== undefined);
 * for (const entry of needDecoder) console.log(entry.name, entry.decoder, entry.knownLimits[0]);
 */
export const GLTF_EXTENSION_SUPPORT_MATRIX: readonly GLTFExtensionSupportEntry[] = [
  entry("EXT_texture_avif", "texture", "runtime-supported", ["GLTFLoader"], ["Image decoding depends on the host's AVIF support."], limitedRender),
  entry("EXT_texture_webp", "texture", "runtime-supported", ["GLTFLoader"], ["Image decoding depends on the host's WebP support."], limitedRender),
  entry("KHR_texture_basisu", "compression", "decoder-required", ["GLTFLoader", "createGLTFRenderResources", "transcodeKTX2BasisTexture"], ["Requires loaders.gl Basis/KTX2 transcoder modules at render-resource creation time."], decodedTexture, "ktx2-basis"),
  entry("KHR_texture_transform", "texture", "runtime-supported", ["GLTFLoader", "TexturedPBRMaterial"], ["Render geometry carries two texture-coordinate sets per mesh: TEXCOORD_0 and the lowest further set its materials sample. A texture on another further set reads TEXCOORD_0 and is reported as a material fidelity diagnostic."], limitedRender),
  entry("KHR_mesh_quantization", "geometry", "runtime-supported", ["GLTFLoader"], ["Accessor validation is limited to the supported primitive attribute paths."], limitedAll),
  entry("KHR_draco_mesh_compression", "compression", "decoder-required", ["GLTFLoader", "createDracoDecoder"], ["Requires an injected Draco decoder module."], decodedGeometry, "draco"),
  entry("EXT_meshopt_compression", "compression", "decoder-required", ["GLTFLoader", "createMeshoptDecoder"], ["Requires an injected meshoptimizer decoder module."], decodedGeometry, "meshopt"),
  entry("KHR_meshopt_compression", "compression", "decoder-required", ["GLTFLoader", "createMeshoptDecoder"], ["Requires an injected meshoptimizer decoder module."], decodedGeometry, "meshopt"),
  entry("KHR_gaussian_splatting", "geometry", "runtime-supported", ["GLTFLoader", "GaussianSplatRenderer"], ["Static ellipse splats with perspective projection and camera-distance ordering."], limitedAll),
  entry("KHR_gaussian_splatting_compression_spz_2", "compression", "runtime-supported", ["GLTFLoader"], ["SPZ version 2 only."], limitedAll),
  entry("EXT_mesh_gpu_instancing", "geometry", "runtime-supported", ["GLTFLoader", "Renderable.instanceTransforms", "ProductionWebGL2Renderer"], [
    "Loads TRS attributes and the custom _COLOR_0 instance-color convention as linear RGB or RGBA values.",
    "The _COLOR_0 material interpretation is not standardized; other clients require a compatible adapter and alpha follows the material mode.",
    "All other custom streams are retained as typed data; deferred WebGPU instancing remains unavailable."
  ], limitedAll),
  entry("KHR_lights_punctual", "scene", "runtime-supported", ["GLTFLoader", "Scene", "ProductionWebGL2Renderer"], ["An omitted point or spot light range is currently mapped to 10 rather than an infinite range."], limitedAll),
  entry("KHR_materials_unlit", "material", "parsed-with-limits", ["GLTFLoader", "UnlitMaterial"], ["Generated unlit meshes support texture-palette skinning and morphs. Point quads and billboards do not support deformation."], limitedRender),
  entry("KHR_materials_emissive_strength", "material", "parsed-with-limits", ["GLTFLoader", "TexturedPBRMaterial"], ["The emissive factor is mapped; full visual conformance remains bounded."], limitedRender),
  entry("KHR_materials_clearcoat", "material", "parsed-with-limits", ["GLTFLoader", "TexturedPBRMaterial"], ["Clearcoat factors/textures are mapped; full reference BRDF parity still requires visual corpus acceptance."], limitedRender),
  entry("KHR_materials_diffuse_roughness", "material", "parsed-with-limits", ["GLTFLoader", "createGLTFRenderResources", "TexturedPBRMaterial"], ["Draft extension, accepted when required: WebGL2 forward/skinned/instanced PBR and the WebGPU generated PBR program apply the factor and red-channel texture; the WebGPU deferred path refuses a non-zero factor rather than dropping it. The draft prose specifies a factor default of zero; its schema specifies one (the loader uses zero). Rendered fidelity against reference images is not established."], limitedRender),
  entry("EXT_materials_bump", "material", "parsed-with-limits", ["GLTFLoader", "createGLTFRenderResources", "TexturedPBRMaterial"], ["Draft extension, accepted when required: WebGL2 forward/skinned/instanced PBR and the WebGPU generated PBR program perturb the shading normal from the red-channel height texture scaled by bumpFactor (screen-space derivatives). Rendered fidelity against reference images is not established."], limitedRender),
  entry("KHR_materials_transmission", "material", "parsed-with-limits", ["GLTFLoader", "TexturedPBRMaterial"], ["Generated transmission samples the opaque scene capture. If capture is unavailable the renderer reports degraded transmission. Visual parity remains unverified."], limitedRender),
  entry("KHR_materials_diffuse_transmission", "material", "parsed-with-limits", ["GLTFLoader", "TexturedPBRMaterial"], ["Diffuse transmission factors/textures are mapped; full reference energy parity remains blocked."], limitedRender),
  entry("KHR_materials_volume", "material", "parsed-with-limits", ["GLTFLoader", "TexturedPBRMaterial"], ["Generated refraction applies green-channel thickness, model scale and attenuation to the captured scene. It requires a transmission target."], limitedRender),
  entry("KHR_materials_ior", "material", "parsed-with-limits", ["GLTFLoader", "TexturedPBRMaterial"], ["The index of refraction is mapped; full visual conformance remains bounded."], limitedRender),
  entry("KHR_materials_specular", "material", "parsed-with-limits", ["GLTFLoader", "TexturedPBRMaterial"], ["Specular factors/textures are mapped; full reference BRDF parity still requires visual corpus acceptance."], limitedRender),
  entry("KHR_materials_sheen", "material", "parsed-with-limits", ["GLTFLoader", "TexturedPBRMaterial"], ["Sheen factors/textures are mapped; cloth reference parity remains blocked."], limitedRender),
  entry("KHR_materials_anisotropy", "material", "parsed-with-limits", ["GLTFLoader", "TexturedPBRMaterial"], ["Anisotropy factors/textures are mapped to the aspect-ratio anisotropic-GGX path (authored TBN); same-scene rotation response is browser-proven (tests/browser/anisotropic-rotation-q1.spec.ts, tests/reports/anisotropic-rotation-q1/aniso-rotation.json)."], limitedRender),
  entry("KHR_materials_iridescence", "material", "parsed-with-limits", ["GLTFLoader", "TexturedPBRMaterial"], ["Iridescence factors/textures are mapped; thin-film reference parity remains under review."], limitedRender),
  entry("KHR_materials_dispersion", "material", "parsed-with-limits", ["GLTFLoader", "TexturedPBRMaterial"], ["The dispersion factor is mapped; the fallback uses a transmission tint, while full spectral rendering remains blocked."], limitedRender),
  entry("KHR_materials_pbrSpecularGlossiness", "material", "parsed-with-limits", ["GLTFLoader", "TexturedPBRMaterial"], ["Spec/gloss assets are converted into the current metallic-roughness runtime contract."], limitedRender),
  entry("KHR_xmp_json_ld", "scene", "runtime-supported", ["GLTFLoader", "readGLTFXmpMetadata"], ["Metadata only: the packets and the references to them are exposed on the loaded asset as xmpMetadata and do not affect rendering. JSON-LD is returned as parsed, without context expansion."], { parseSupport: "supported", runtimeSupport: "supported", renderSupport: "supported" }),
  entry("KHR_materials_variants", "material", "parsed-with-limits", ["GLTFLoader", "createGLTFRenderResources"], ["Variant mappings and runtime selection are available; authoring/persistence workflow parity remains bounded."], limitedRender),
  entry("KHR_animation_pointer", "animation", "parsed-with-limits", ["GLTFLoader", "GLTFSceneAnimationRuntime", "TypedGLBActor"], [
    "Node TRS/weights, a bounded material-uniform allowlist, and scene-light intensity/color/range tracks can apply at runtime.",
    "KHR_texture_transform offset, scale and rotation tracks bind core and extension maps with matching per-slot shader uniforms.",
    "Required texture-transform pointers need an authored target and compatible source/UV set at import. Playback needs a compatible live shader and bound map. Unlit materials animate only the base color texture.",
    "Converted specular-glossiness extension texture slots have no direct animation binding.",
    "Imported light tracks address the source definition and update its live node instances; missing lights and unsupported range bindings are diagnosed.",
    "Generic mixer blends that merge distinct source identities or source and manual tracks into the same target are reported missing. Source identity is in-memory only: cloning or serializing tracks or scenes loses it, and reconstructed name tracks use ordinary name matching.",
    "Perspective and orthographic projection fields bind by camera index. Unmapped material or extension-object leaves remain diagnostic-only when optional and are rejected when required."
  ], limitedAll)
];

/** Recognized loader extensions; inclusion does not imply complete runtime or render support. */
export const GLTF_SUPPORTED_EXTENSION_NAMES = GLTF_EXTENSION_SUPPORT_MATRIX
  .filter((extension) => extension.status !== "diagnostic-only" && extension.status !== "unsupported")
  .map((extension) => extension.name);

/** Names of the extensions whose status is `"runtime-supported"`. */
export const GLTF_RUNTIME_SUPPORTED_EXTENSION_NAMES = extensionNamesByStatus("runtime-supported");
/** Names of the extensions that need a Draco, meshopt or KTX2 decoder during loading or render-resource creation. */
export const GLTF_DECODER_REQUIRED_EXTENSION_NAMES = extensionNamesByStatus("decoder-required");
/** Names of the extensions that are read and mapped to materials or animation with documented limits. */
export const GLTF_PARSED_WITH_LIMITS_EXTENSION_NAMES = extensionNamesByStatus("parsed-with-limits");
/** Names of the extensions that are recognised and reported but not applied. Empty when the matrix has no such entry. */
export const GLTF_DIAGNOSTIC_ONLY_EXTENSION_NAMES = extensionNamesByStatus("diagnostic-only");
/** Names of the extensions a document may list under `extensionsRequired`. Any other required extension makes {@link GLTFLoader} reject the document. */
export const GLTF_REQUIRED_ACCEPTED_EXTENSION_NAMES = GLTF_EXTENSION_SUPPORT_MATRIX
  .filter((extension) => extension.requiredAccepted)
  .map((extension) => extension.name);

/**
 * Looks up one extension by its exact name. An unknown name returns an entry with status `"unsupported"` and
 * `requiredAccepted: false`, never `undefined`.
 *
 * @example
 * import { getGLTFExtensionSupport } from "@aura3d/engine/assets";
 *
 * const basis = getGLTFExtensionSupport("KHR_texture_basisu");
 * console.log(basis.status, basis.decoder); // "decoder-required" "ktx2-basis"
 * console.log(getGLTFExtensionSupport("VENDOR_custom").status); // "unsupported"
 */
export function getGLTFExtensionSupport(name: string): GLTFExtensionSupportEntry {
  return GLTF_EXTENSION_SUPPORT_MATRIX.find((entry) => entry.name === name)
    ?? {
      name,
      family: "scene",
      status: "unsupported",
      parseSupport: "unsupported",
      runtimeSupport: "unsupported",
      renderSupport: "unsupported",
      requiredAccepted: false,
      publicApi: [],
      knownLimits: ["No A3D loader/runtime support is registered for this extension."]
    };
}

/**
 * Classifies the `extensionsUsed` and `extensionsRequired` lists of a glTF document against the support
 * matrix. {@link GLTFLoader} runs this on every load, rejects when `unsupportedRequired` is not empty, and
 * puts the result in `loaderDiagnostics.extensionSupport`.
 *
 * @example
 * import { evaluateGLTFExtensionSupport } from "@aura3d/engine/assets";
 *
 * const report = evaluateGLTFExtensionSupport(["KHR_draco_mesh_compression", "VENDOR_custom"], ["KHR_draco_mesh_compression"]);
 * console.log(report.decoderRequired.map((entry) => entry.decoder)); // ["draco"]
 * console.log(report.unsupportedUsed, report.unsupportedRequired);   // ["VENDOR_custom"] []
 */
export function evaluateGLTFExtensionSupport(
  extensionsUsed: readonly string[] = [],
  extensionsRequired: readonly string[] = [],
  registered?: ReadonlySet<string>
): GLTFExtensionSupportEvaluation {
  const requested = [...new Set([...extensionsUsed, ...extensionsRequired])].sort();
  const lookup = (name: string): GLTFExtensionSupportEntry => {
    const known = getGLTFExtensionSupport(name);
    if (known.status !== "unsupported" || !registered?.has(name)) return known;
    return { ...known, status: "parsed-with-limits", parseSupport: "supported", requiredAccepted: true,
      publicApi: ["GLTFLoader.registerExtension"], knownLimits: ["Custom plugin controls runtime and rendering behavior."] };
  };
  const requestedEntries = requested.map(lookup);
  const supported = requestedEntries.filter((entry) => entry.status !== "unsupported" && entry.status !== "diagnostic-only");
  const unsupportedUsed = extensionsUsed.filter((name) => lookup(name).status === "unsupported").sort();
  const unsupportedRequired = extensionsRequired.filter((name) => !lookup(name).requiredAccepted).sort();
  const notAcceptedUsed = extensionsUsed.filter((name) => !lookup(name).requiredAccepted).sort();
  return {
    schemaVersion: "gltf-extension-support",
    requested: requestedEntries,
    supported,
    runtimeSupported: supported.filter((entry) => entry.status === "runtime-supported"),
    parsedWithLimits: supported.filter((entry) => entry.status === "parsed-with-limits"),
    diagnosticOnly: requestedEntries.filter((entry) => entry.status === "diagnostic-only"),
    unsupportedUsed,
    unsupportedRequired,
    notAcceptedUsed,
    decoderRequired: supported.filter((entry) => entry.status === "decoder-required")
  };
}

function extensionNamesByStatus(status: GLTFExtensionSupportStatus): readonly string[] {
  return GLTF_EXTENSION_SUPPORT_MATRIX
    .filter((extension) => extension.status === status)
    .map((extension) => extension.name);
}

function entry(
  name: string,
  family: GLTFExtensionSupportFamily,
  status: Exclude<GLTFExtensionSupportStatus, "unsupported">,
  publicApi: readonly string[],
  knownLimits: readonly string[],
  stageSupport: StageSupport,
  decoder?: GLTFExtensionSupportEntry["decoder"],
  requiredAccepted = status !== "diagnostic-only"
): GLTFExtensionSupportEntry {
  return {
    name,
    family,
    status,
    ...stageSupport,
    requiredAccepted,
    publicApi,
    ...(decoder === undefined ? {} : { decoder }),
    knownLimits
  };
}
