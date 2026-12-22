import { describe, expect, test } from "vitest";
import {
  assertNoMultiOwnerPixelExports,
  findMultiOwnerPixelExports,
  type ExportOwnershipRecord,
} from "../../../tools/root-path-integrity/pixel-export-policy";
import { collectSourceExportOwnership } from "../../../tools/root-path-integrity/source-export-ownership";

function record(
  symbol: string,
  kind: "runtime" | "type",
  ownerPackage: string,
  subpath: string,
  signature: string
): ExportOwnershipRecord {
  return { symbol, kind, ownerPackage, subpath, signature };
}

const ENGINE_LEGACY_SHADOW =
  "class ShadowPass{shadowMap:ShadowMap;constructor(private readonly options: ShadowPassOptions);execute(context: RenderPassContext):ShadowPassResult;}";
const ENGINE_FRAMEGRAPH_SHADOW =
  "class ShadowPass{id:inferred;kind:inferred;reads:readonly string[];writes:readonly string[];constructor(private readonly options: ShadowPassOptions = {});}";

describe("T1b assertNoMultiOwnerPixelExports", () => {
  test("identical-signature re-exports across packages are one implementation", () => {
    const records = [
      record("Renderer", "runtime", "@aura3d/rendering", ".", "class Renderer{create();}"),
      record("Renderer", "runtime", "@aura3d/engine", "./rendering", "class Renderer{create();}"),
    ];
    expect(findMultiOwnerPixelExports(records)).toEqual([]);
  });

  test("alias markers and type-only occurrences are not implementations", () => {
    const records = [
      record("Renderer", "runtime", "@aura3d/engine", "./engine", "external-or-local-alias:Renderer"),
      record("Renderer", "runtime", "@aura3d/rendering", ".", "class Renderer{create();}"),
      record("PBRMaterial", "type", "@aura3d/engine", ".", "export interface PBRMaterial {}"),
      record("PBRMaterial", "type", "@aura3d/rendering", ".", "export interface PBRMaterial {}"),
    ];
    expect(findMultiOwnerPixelExports(records)).toEqual([]);
  });

  test("divergent ShadowPass implementations fail (captured live shapes)", () => {
    const records = [
      record("ShadowPass", "runtime", "@aura3d/engine", "./rendering", ENGINE_LEGACY_SHADOW),
      record("ShadowPass", "runtime", "@aura3d/engine", "./rendering/production-runtime", ENGINE_FRAMEGRAPH_SHADOW),
      record("ShadowPass", "runtime", "@aura3d/rendering", ".", ENGINE_LEGACY_SHADOW),
    ];
    const findings = findMultiOwnerPixelExports(records);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.symbol).toBe("ShadowPass");
    expect(findings[0]?.implementations).toHaveLength(2);
    expect(() => assertNoMultiOwnerPixelExports(records)).toThrow(/ShadowPass/);
  });

  test("non-pixel divergent symbols are out of scope for this gate", () => {
    const records = [
      record("someUtil", "runtime", "@aura3d/engine", ".", "function someUtil(a: string): void"),
      record("someUtil", "runtime", "@aura3d/rendering", ".", "function someUtil(a: number): void"),
    ];
    expect(findMultiOwnerPixelExports(records)).toEqual([]);
  });

  test("live audit: divergent set matches the ratified known set exactly", () => {
    const records = collectSourceExportOwnership(process.cwd());
    expect(records.length).toBeGreaterThan(1000);
    const findings = findMultiOwnerPixelExports(records);
    // Ratchet, not a waiver: ANY change, a fix or a new fork, fails this test until KNOWN_DIVERGENT_PIXEL_SYMBOLS
    // says what the sources say. Every name below shipped in 6.4.2, so removing one is a breaking change.
    expect(Object.fromEntries(findings.map((finding) => [
      finding.symbol, finding.implementations.map((implementation) => implementation.signature).sort()
    ]))).toEqual(KNOWN_DIVERGENT_PIXEL_SYMBOLS);
  }, 180_000); // binds every published entry point; about 20 s on an idle machine
});

/** Runtime names published with more than one implementation, and where each implementation is declared. */
const KNOWN_DIVERGENT_PIXEL_SYMBOLS: Readonly<Record<string, readonly string[]>> = {
  // Reference post-process and shadow passes (rendering root) and the production frame-graph passes (./production-runtime).
  BloomPass: [
    "packages/rendering/src/production-runtime/postprocess/BloomPass.ts#BloomPass",
    "packages/rendering/src/reference/PostProcessPass.ts#BloomPass"
  ],
  ShadowPass: [
    "packages/rendering/src/ShadowPass.ts#ShadowPass",
    "packages/rendering/src/production-runtime/passes/ShadowPass.ts#ShadowPass"
  ],
  ToneMappingPass: [
    "packages/rendering/src/production-runtime/passes/ToneMappingPass.ts#ToneMappingPass",
    "packages/rendering/src/reference/PostProcessPass.ts#ToneMappingPass"
  ],
  // Full plan from morph data, and the (targetCount, slots) plan of the production runtime.
  createMorphTargetPlan: [
    "packages/rendering/src/MorphTargetPlan.ts#createMorphTargetPlan",
    "packages/rendering/src/production-runtime/animation/MorphTargetRenderer.ts#createMorphTargetPlan"
  ],
  // The scene-graph classes, and the React components that declare them.
  Camera: ["packages/react/src/index.ts#Camera", "packages/scene/src/Camera.ts#Camera"],
  Scene: ["packages/react/src/index.ts#Scene", "packages/scene/src/Scene.ts#Scene"],
  // The scene builder, and the object-document loader namespace of ./assets (also exported there as `objectScene`).
  scene: ["packages/assets/src/ObjectDocument.ts#scene", "packages/engine/src/agent-api/nodes/scene.ts#scene"],
  // The root exports tree-shakeable module namespaces that forward to the object ./v5 exports whole.
  camera: ["packages/engine/src/agent-api/nodes/camera.ts#camera", "packages/engine/src/public/shims/cameraPublic.ts#*"],
  lights: ["packages/engine/src/agent-api/nodes/lights.ts#lights", "packages/engine/src/public/shims/lightsPublic.ts#*"],
  // As above, plus ./v5/internal's material, which adds the TSL node bridge.
  material: [
    "packages/engine/src/agent-api/nodes/material.ts#material",
    "packages/engine/src/agent-api/nodes/materialTslBridge.ts#material",
    "packages/engine/src/public/shims/materialPublic.ts#*"
  ],
  // The root's renderer spreads the ./v5 object and adds the upscaler, path tracer, residency and virtual geometry.
  renderer: [
    "packages/engine/src/agent-api/nodes/rendererNamespace.ts#renderer",
    "packages/engine/src/agent-api/rendererDiagnostics.ts#renderer"
  ],
  // One factory (`createSceneKitsWithGames`) bound to the root's games and to the ./v5 games.
  sceneKits: ["packages/engine/src/agent-api/nodes/sceneKits.ts#sceneKits", "packages/engine/src/public/v5-context.ts#sceneKits"],
  // Meshlets of a vertex/index mesh for the virtual-geometry DAG, and of a native drawing scene for WebGPU mesh drawing.
  buildMeshlets: [
    "packages/rendering/src/virtualgeometry/VirtualGeometryMeshlets.ts#buildMeshlets",
    "packages/rendering/src/webgpu/MeshletPipeline.ts#buildMeshlets"
  ],
  // The public (name, glsl, wgsl) registry behind `#include`, and the typed chunk registry of the program contract.
  registerShaderChunk: [
    "packages/rendering/src/ShaderLibraryCore.ts#registerShaderChunk",
    "packages/rendering/src/contracts/program.ts#registerShaderChunk"
  ]
};
