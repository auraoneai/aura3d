import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function extractFunctionBody(source: string, name: string): string {
  const match = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`).exec(source);
  expect(match, `expected function ${name} to exist`).toBeTruthy();

  // The body `{` is the first brace AFTER the parameter list's matching `)` —
  // params may carry inline object types (`attach?: { canvas?: ... }`).
  let parenDepth = 0;
  let paramEnd = match!.index + match![0].length - 1;
  for (; paramEnd < source.length; paramEnd += 1) {
    const char = source[paramEnd];
    if (char === "(") parenDepth += 1;
    if (char === ")") { parenDepth -= 1; if (parenDepth === 0) { paramEnd += 1; break; } }
  }
  // Skip a return-type annotation, which may itself contain braces
  // (`): Promise<Renderer & { readonly loadedAssetIds: ... }> {`).
  let braceStart = paramEnd;
  while (braceStart < source.length && /\s/.test(source[braceStart]!)) braceStart += 1;
  if (source[braceStart] === ":") {
    let typeDepth = 0;
    let sawToken = false;
    for (braceStart += 1; braceStart < source.length; braceStart += 1) {
      const char = source[braceStart]!;
      if (typeDepth === 0 && char === "{" && sawToken) break;
      if ("<([{".includes(char)) typeDepth += 1;
      else if (char === ">" && source[braceStart - 1] !== "=") typeDepth -= 1;
      else if (")]}".includes(char)) typeDepth -= 1;
      if (!/\s/.test(char)) sawToken = true;
    }
  } else {
    braceStart = source.indexOf("{", paramEnd);
  }
  expect(braceStart, `expected function ${name} to have a body`).toBeGreaterThanOrEqual(0);

  let depth = 0;
  for (let index = braceStart; index < source.length; index += 1) {
    const char = source[index];
    if (char === "{") depth += 1;
    if (char === "}") depth -= 1;
    if (depth === 0) return source.slice(braceStart, index + 1);
  }

  throw new Error(`Unable to extract body for ${name}`);
}

describe("createAuraApp production bridge boundary", () => {
  it("keeps every eligible authored scene on the production Renderer bridge", () => {
    const source = (function agentApiSource() {
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(resolve(d, e.name)) : e.name.endsWith(".ts") ? [resolve(d, e.name)] : []);
  return walk("packages/engine/src/agent-api").map((f) => readFileSync(f, "utf8")).join("\n");
})();
    const sceneRenderer = extractFunctionBody(source, "createProductionSceneRenderer");
    // T2.4: the bridge lives in compiler/renderer.ts (15-owned carve-out); the
    // input/postprocess/shadows builders moved to their own compiler modules.
    const rendererSource = readFileSync(resolve(process.cwd(), "packages/engine/src/agent-api/compiler/renderer.ts"), "utf8");
    const runtimeRenderer = extractFunctionBody(rendererSource, "createProductionRuntimeSceneRenderer");
    const renderInputSource = readFileSync(resolve(process.cwd(), "packages/engine/src/agent-api/compiler/renderInput.ts"), "utf8");
    // 5.0: the exported builder delegates to an owner-scoped implementation.
    expect(extractFunctionBody(renderInputSource, "createProductionRuntimeRendererInput")).toContain("createProductionRuntimeRendererInputOwned(");
    const inputBuilder = extractFunctionBody(renderInputSource, "createProductionRuntimeRendererInputOwned");
    const collectedLights = extractFunctionBody(source, "createProductionRuntimeCollectedLights");
    const postprocessSource = readFileSync(resolve(process.cwd(), "packages/engine/src/agent-api/compiler/postprocess.ts"), "utf8");
    const postprocess = extractFunctionBody(postprocessSource, "createProductionRuntimePostprocess");
    const shadowsSource = readFileSync(resolve(process.cwd(), "packages/engine/src/agent-api/compiler/shadows.ts"), "utf8");
    const shadows = extractFunctionBody(shadowsSource, "createProductionRuntimeShadowOptions");

    expect(sceneRenderer).toContain("analyzeProductionBridgeEligibility");
    expect(sceneRenderer).toContain("createProductionRuntimeSceneRenderer");
    expect(sceneRenderer).toContain("production renderer rejected this scene");
    expect(sceneRenderer).toContain("production renderer failed to mount");
    expect(sceneRenderer).not.toContain("safe-basic fallback rendered instead");

    expect(runtimeRenderer).toContain("createTypedGLBActor");
    expect(runtimeRenderer).toContain('node.role === "primaryWorld" ? { consolidateStaticMeshes: true }');
    expect(runtimeRenderer).toContain("actor.dispose()");
    expect(runtimeRenderer).toContain("modelNodes.length > 0");
    expect(runtimeRenderer).toContain("Renderer.create");
    // 5.0: frames go through the probe-capture frame helpers, which own the
    // PRD-07 renderer operation and call the production Renderer themselves.
    expect(runtimeRenderer).toContain("renderProductionSourceWithProbesInFrame(productionRenderer, ");
    expect(runtimeRenderer).toContain("await renderProductionSourceWithProbesInAsyncFrame(productionRenderer, ");
    expect(extractFunctionBody(rendererSource, "renderProductionSourceWithProbesInFrame")).toContain("renderer.render(source, camera)");
    expect(extractFunctionBody(rendererSource, "renderProductionSourceWithProbesInAsyncFrame")).toContain("renderer.renderAsync(source, camera)");
    expect(runtimeRenderer).toContain("rendererInteractiveFeatureReport");
    // GU47 eint EB-2: an explicit renderer.quality tier rides along as the local shadow caster cap.
    expect(runtimeRenderer).toContain("createProductionRuntimeCollectedLights(snapshot, flags, { hemisphereAsEnvironment: true, ...(mountShadowTier ? { shadowTier: mountShadowTier } : {}) })");
    expect(runtimeRenderer).toContain("productionRuntimeLights");
    expect(runtimeRenderer).toContain("productionRenderer.resize");
    expect(runtimeRenderer).toContain("productionRenderer.onDeviceLost");
    expect(runtimeRenderer).toContain("productionRenderer.onDeviceRestored");

    expect(inputBuilder).toContain("entry.actor.collectRenderItems");
    expect(inputBuilder).toContain("castShadow: currentNode.castShadow");
    expect(inputBuilder).toContain("applyProductionActorAnimation");
    expect(inputBuilder).toContain("attachProductionActorEvidence");
    // ef953286b4 (6.1.3 hot-path allocations): the compatibility list is spread only when present.
    expect(inputBuilder).toMatch(/const frameLights = composeEmbeddedLights\(\s*collectedLights,\s*embeddedLights,\s*compatibility\?\.source\.collectedLights \? \[\.\.\.compatibility\.source\.collectedLights\] : EMPTY_COLLECTED_LIGHTS,\s*replaceLights\s*\);/);
    expect(inputBuilder).toContain("collectedLights: frameLights,");
    expect(inputBuilder).toContain("createProductionRuntimeEnvironmentFog(snapshot, frameLights, canvas.width, canvas.height,");
    // muse3jsparity-PRD A5 task 2: the postprocess builder takes the collected
    // light list + render size so the volumetric quality scaler can reuse the
    // dominant light and drop step count with resolution scale.
    expect(inputBuilder).toContain("createProductionRuntimePostprocess(snapshot, frameLights, canvas.width, canvas.height, !getUnsupportedTemporal(),");
    expect(inputBuilder).toContain("createProductionRuntimeShadowOptions(snapshot, frameLights, undefined, visualDefaultsFor(canvas))");

    // 5.0: lights flatten through the world-matrix-preserving scene flattener.
    expect(collectedLights).toContain("flattenNodesWithLineWorldMatrices(snapshot.nodes)");
    expect(collectedLights).toContain("createProductionRuntimeLightDescriptors");
    expect(collectedLights).toContain("createProductionRuntimeFallbackLights");
    expect(collectedLights).toContain("createProductionRuntimeCollectedLight");

    expect(postprocess).toContain("authoredBloom");
    expect(postprocess).toContain("bloomRequested");
    // PRD-03 §6.4 (flag-on): the operator resolves from authored
    // `output.toneMapping` with an "aces" fallback; flag-off stays "aces".
    expect(postprocess).toContain("operator: postFlagOn");
    // The context is optional (no attach canvas ⇒ undefined), so the authored
    // read is optional-chained through `toneMappingOperatorFor`.
    expect(postprocess).toContain("toneMappingOperatorFor(authoredPostContext?.output?.toneMapping)");
    // muse3jsparity-PRD A3: color-grade / outline / fxaa / ssr / depth-of-field
    // submit real native options. R02 now binds temporal history for supported
    // geometry; motion blur/TAA remain gated rather than submitted unconditionally.
    expect(postprocess).toContain("authoredColorGrade");
    expect(postprocess).toContain("authoredOutline");
    expect(postprocess).toContain("fxaaRequested");
    expect(postprocess).toContain("authoredSsr");
    expect(postprocess).toContain("authoredDof");
    expect(postprocess).toContain("colorGrade: {");
    expect(postprocess).toContain("outline: {");
    expect(postprocess).toContain("ssr: {");
    expect(postprocess).toContain("depthOfField: {");
    expect(postprocess).toContain("const temporalRequested = temporalSupported &&");
    expect(postprocess).toContain("...(temporalRequested ? {");
    expect(postprocess).toContain("temporal: { sceneKey,");
    expect(postprocess).toContain("motionBlur: {");
    expect(postprocess).toContain("taa: {");
    expect(shadows).toContain("resolveRendererSceneCategory(snapshot, names)");
    expect(shadows).toContain("sceneRadius");
    expect(shadows).toContain("collectedLights.find");
    expect(shadows).toContain("sceneRadius > 30 ? 4096 : sceneRadius > 10 ? 2048 : 1024");
    expect(source).not.toContain("PRODUCTION_RUNTIME_POSTPROCESS");
    expect(source).not.toContain("PRODUCTION_RUNTIME_SHADOWS");

    for (const productionOnlyBody of [runtimeRenderer, inputBuilder]) {
      expect(productionOnlyBody).not.toContain("createWebGLSceneRenderer");
      expect(productionOnlyBody).not.toContain("loadGltfForWebGL");
      expect(productionOnlyBody).not.toContain("createWebGLModel");
      expect(productionOnlyBody).not.toContain("generateModelFallbackGeometry");
    }
  });
});
