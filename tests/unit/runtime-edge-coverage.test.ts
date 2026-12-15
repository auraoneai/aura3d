import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { parityRuntimeMarkers, runtimeEdgeAllowlist, runtimeEdgeAllowlistMarkers } from "./runtime-edge-coverage.allowlist";

const root = process.cwd();

interface RuntimeSuiteMapping {
  readonly suites: readonly string[];
  readonly edgeTerms: readonly RegExp[];
}

const runtimeSuiteMappings: Record<string, RuntimeSuiteMapping> = {
  // @aura3d/addons (native objects, generators, worker pool, shadow geometry)
  // shipped runtime source after this audit was written; its edge suites own
  // disposal, invalid input and worker failure behaviour.
  addons: {
    suites: [
      "tests/unit/addons/native-objects-generators.test.ts",
      "tests/unit/addons/native-shadow-geometry-projection.test.ts",
      "tests/unit/addons/native-worker-pool.test.ts"
    ],
    edgeTerms: [/dispose/i, /throws?/i, /invalid/i, /fail/i, /reject/i]
  },
  // @aura3d/game (genre kits shell/session/HUD): ready failure, context loss,
  // presentation cleanup and full reset are its edge behaviour.
  game: {
    suites: [
      "tests/unit/game/context-loss.test.ts",
      "tests/unit/game/native-game-ready-failure.test.ts",
      "tests/unit/game/native-presentation-cleanup.test.ts",
      "tests/unit/game/native-full-game-reset.test.ts",
      "tests/unit/game/session.test.ts"
    ],
    edgeTerms: [/context loss|lost/i, /dispose/i, /throws?/i, /fail/i, /reset/i]
  },
  animation: {
    suites: ["tests/unit/workstream4.physics-animation.test.ts", "tests/integration/physics-animation-scene-ecs.test.ts"],
    edgeTerms: [/missing targets?/i, /loop/i, /disposal/i, /deterministic/i, /state transitions?/i]
  },
  "asset-index": {
    suites: ["tests/unit/workstream5-runtime.test.ts", "tests/browser/asset-texture-browser.spec.ts"],
    edgeTerms: [/duplicate/i, /failed loads?/i, /dependency/i, /GLB/i, /disposal/i]
  },
  assets: {
    suites: ["tests/unit/workstream5-runtime.test.ts", "tests/browser/asset-texture-browser.spec.ts"],
    edgeTerms: [/duplicate/i, /failed loads?/i, /dependency/i, /GLB/i, /disposal/i]
  },
  audio: {
    suites: ["tests/unit/workstream5-input-audio-scripting-editor.test.ts", "tests/browser/audio-browser.spec.ts"],
    edgeTerms: [/unavailable/i, /dispose/i, /spatial/i, /context/i, /lifecycle/i]
  },
  // @aura3d/mcp (private stdio MCP server, 5.1 phase 1): protocol errors, unknown
  // templates, missing installs and rejected internal docs are its edge behaviour.
  "aura3d-mcp": {
    suites: ["tests/unit/aura3d-mcp/protocol.test.ts", "tests/unit/aura3d-mcp/tools.test.ts"],
    edgeTerms: [/errors?/i, /rejects?/i, /missing/i, /unknown/i, /never/i]
  },
  "aura3d-cli": {
    suites: ["tests/unit/aura3d-cli/assets.test.ts", "tests/unit/aura3d-cli/deployment.test.ts"],
    edgeTerms: [/missing/i, /failed/i, /manifest/i, /warnings?/i, /deployment/i]
  },
  core: {
    suites: [
      "tests/unit/core/config-time.test.ts",
      "tests/unit/core/edge-cases.test.ts",
      "tests/unit/core/events-disposal-diagnostics.test.ts",
      "tests/unit/core/scheduler-engine.test.ts",
      "tests/integration/engine-loop.test.ts"
    ],
    edgeTerms: [/rejects?/i, /throws?/i, /disposed/i, /deterministic/i, /listener failures?/i]
  },
  controls: {
    suites: [
      "tests/unit/controls/interaction-controls.test.ts",
      "tests/unit/controls/picking-contract.test.ts",
      "tests/unit/controls/native-transform-controls.test.ts",
      "tests/qr/prd15/controls/controls-equivalence.test.ts"
    ],
    edgeTerms: [/pointer/i, /drag/i, /dispose/i, /invalid/i, /selection/i]
  },
  "create-aura3d": {
    suites: [
      "tests/integration/production-runtime-create-aura3d.test.ts",
      "tests/integration/three-compat-create-aura3d.test.ts"
    ],
    edgeTerms: [/template/i, /dependencies/i, /README/i, /package/i, /throws?/i]
  },
  debug: {
    suites: [
      "tests/unit/debug/debug-runtime.test.ts",
      "tests/unit/debug/rendering-diagnostics.test.ts",
      "tests/unit/workstream4.physics-animation.test.ts"
    ],
    edgeTerms: [/snapshot/i, /disposed/i, /stable/i, /diagnostics?/i, /without mutation/i]
  },
  ecs: {
    suites: ["tests/unit/ecs/runtime.test.ts", "tests/integration/scene-ecs-contracts.test.ts"],
    edgeTerms: [/stale/i, /cycle/i, /mutation/i, /serialization/i, /edge-case/i]
  },
  engine: {
    suites: [
      "tests/unit/engine/runtime-parity-production-runtime-public-sdk.test.ts",
      "tests/unit/engine/runtime-parity-production-runtime-runtime-boundary.test.ts",
      "tests/unit/engine/threejs-parity-public-runtime.test.ts",
      "tests/browser/production-runtime-webgl2-context-loss.spec.ts"
    ],
    edgeTerms: [/fallback/i, /unavailable/i, /dispose/i, /diagnostics?/i, /runtime/i]
  },
  "editor-runtime": {
    suites: ["tests/unit/workstream5-runtime.test.ts", "tests/unit/workstream5-input-audio-scripting-editor.test.ts"],
    edgeTerms: [/undo/i, /redo/i, /rollback/i, /delete/i, /selection/i]
  },
  input: {
    suites: [
      "tests/unit/input/camera-controls.test.ts",
      "tests/unit/workstream5-input-audio-scripting-editor.test.ts",
      "tests/browser/input-browser.spec.ts"
    ],
    edgeTerms: [/cleanup/i, /keyboard/i, /pointer/i, /gamepad/i, /controls?/i]
  },
  // `lean` removed: QR-15 T8.1 deleted packages/lean (retired-tests.md §6, migration-matrix row),
  // so it has no runtime source left to audit and the dead-mapping check rejects it.
  math: {
    suites: ["tests/unit/math/edge-cases.test.ts", "tests/unit/math/geometry-random.test.ts", "tests/unit/math/vector-matrix.test.ts"],
    edgeTerms: [/degenerate/i, /rejects?/i, /undefined/i, /deterministic/i, /singular/i]
  },
  physics: {
    suites: ["tests/unit/workstream4.physics-animation.test.ts", "tests/integration/physics-animation-scene-ecs.test.ts"],
    edgeTerms: [/deterministic/i, /collision/i, /sensor/i, /raycast/i, /constraints?/i]
  },
  // The optional Rapier adapter gained executable runtime source (heightfield
  // layout transposition), so it owns edge behavior and must be audited here
  // rather than counted as adapter-only glue.
  "physics-rapier": {
    suites: ["tests/unit/physics/rapier-shape-coverage.test.ts", "tests/unit/physics-rapier/rapier-adapter.test.ts"],
    edgeTerms: [/column-major/i, /asymmetric/i, /dispose/i, /throw/i, /grounded/i]
  },
  "product-studio": {
    suites: [
      "tests/unit/product-studio/product-asset-loader.test.ts",
      "tests/unit/product-studio/product-camera.test.ts",
      "tests/unit/product-studio/product-export.test.ts",
      "tests/unit/product-studio/product-materials.test.ts",
      "tests/unit/product-studio/product-showcase-layout.test.ts"
    ],
    edgeTerms: [/missing/i, /bounds/i, /manifest/i, /export/i, /asset/i]
  },
  rendering: {
    suites: [
      "tests/unit/rendering/geometry-primitives.test.ts",
      "tests/unit/rendering/material-binding.test.ts",
      "tests/unit/rendering/pbr-lighting.test.ts",
      "tests/unit/rendering/render-graph.test.ts",
      "tests/unit/rendering/render-resources.test.ts",
      "tests/unit/rendering/renderer.test.ts",
      "tests/unit/rendering/shadow-pass.test.ts",
      "tests/unit/rendering/vertex-buffer.test.ts",
      "tests/unit/rendering/vertex-format.test.ts",
      "tests/browser/rendering-webgl2.spec.ts",
      "tests/visual/rendering-pixels.spec.ts"
    ],
    edgeTerms: [/invalid/i, /throws?/i, /readback/i, /resize/i, /disposal/i]
  },
  scene: {
    suites: [
      "tests/unit/scene/camera-frustum.test.ts",
      "tests/unit/scene/hierarchy-serialization.test.ts",
      "tests/integration/scene-ecs-contracts.test.ts"
    ],
    edgeTerms: [/cycle/i, /removal/i, /negative scale/i, /serialization/i, /validation/i]
  },
  scripting: {
    suites: ["tests/unit/workstream5-input-audio-scripting-editor.test.ts", "tests/integration/scripting-scene-ecs.test.ts"],
    edgeTerms: [/validation/i, /execution order/i, /event/i, /serialization/i, /deterministic/i]
  },
  workflows: {
    suites: [
      "tests/unit/workflows/asset-viewer-workflow.test.ts",
      "tests/unit/workflows/product-configurator-workflow.test.ts",
      "tests/unit/workflows/material-studio-workflow.test.ts",
      "tests/unit/workflows/production-runtime-workflows.test.ts"
    ],
    edgeTerms: [/workflow/i, /diagnostics?/i, /asset/i, /missing/i, /runtime/i]
  }
};

function walk(directory: string): string[] {
  const entries = readdirSync(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...walk(path));
    } else {
      files.push(path);
    }
  }
  return files;
}

function runtimeSourceFiles(): string[] {
  return walk(join(root, "packages"))
    .map((path) => relative(root, path).replaceAll("\\", "/"))
    .filter((path) => /^packages\/[^/]+\/src\/.+\.ts$/.test(path))
    // Declarations are generated API descriptions, not executable runtime
    // implementations that can own edge-case behavior.
    .filter((path) => !path.endsWith(".d.ts"))
    .filter((path) => !path.endsWith("/index.ts"))
    .sort();
}

function packageName(file: string): string {
  const match = /^packages\/([^/]+)\//.exec(file);
  if (!match) throw new Error(`Cannot derive package name from ${file}`);
  return match[1];
}

describe("runtime edge-case coverage audit", () => {
  it("maps every pure runtime source file to an edge-focused test suite", () => {
    const sourceFiles = runtimeSourceFiles();
    const missing = sourceFiles.filter((file) => runtimeSuiteMappings[packageName(file)] === undefined);

    expect(sourceFiles.length).toBeGreaterThan(200);
    expect(missing).toEqual([]);
  });

  it("keeps every mapped suite present and explicitly exercising edge behavior", () => {
    const failures: string[] = [];

    for (const [packageId, mapping] of Object.entries(runtimeSuiteMappings)) {
      let packageEvidence = "";
      for (const suite of mapping.suites) {
        const suitePath = join(root, suite);
        if (!existsSync(suitePath)) {
          failures.push(`${packageId}: missing ${suite}`);
          continue;
        }
        packageEvidence += `\n${readFileSync(suitePath, "utf8")}`;
      }
      if (!mapping.edgeTerms.some((term) => term.test(packageEvidence))) {
        failures.push(`${packageId}: mapped suites lack package edge-case evidence terms`);
      }
    }

    expect(failures).toEqual([]);
  });

  it("does not allow new runtime packages to bypass the edge-case audit", () => {
    const packagesWithRuntime = new Set(runtimeSourceFiles().map((file) => packageName(file)));
    const mappedPackages = new Set(Object.keys(runtimeSuiteMappings));
    const unmappedPackages = [...packagesWithRuntime].filter((packageId) => !mappedPackages.has(packageId));
    const deadMappings = [...mappedPackages].filter((packageId) => !packagesWithRuntime.has(packageId));

    expect(unmappedPackages).toEqual([]);
    expect(deadMappings).toEqual([]);
  });

  it("does not expose unavailable or placeholder markers from required production source features", () => {
    const allowedCapabilityMarkers = new Set([
      "packages/core/src/EngineLoop.ts:if (typeof requestAnimationFrame !== \"function\") throw new Error(\"requestAnimationFrame is unavailable.\");",
      "packages/debug/src/GPUProfiler.ts:unavailableReason?: string;",
      "packages/debug/src/GPUProfiler.ts:private readonly unavailableReason = \"GPU timing extension unavailable\"",
      "packages/debug/src/GPUProfiler.ts:unavailableReason: this.unavailableReason",
      "packages/debug/src/ChromeTraceExporter.ts:args: { reason: gpu.unavailableReason ?? \"GPU timing unavailable\" }",
      "packages/rendering/src/RendererFeatureGates.ts:return supportedIf(feature, capabilities.has(\"gpu-timing\"), \"GPU timing is unavailable; callers must use CPU timing diagnostics.\");",
      "packages/rendering/src/RendererFeatureGates.ts:\"WebGPU compute is unavailable on this backend or adapter.\"",
      "packages/engine/src/agent-api/PerformanceCaptureSession.ts:issues.push(createPromptAnimationIssue(\"warning\", \"performance-capture-source-unavailable\", `${capability.kind} capture source is not available in this runtime.`));",
      "packages/engine/src/agent-api/PromptAnimationContract.ts:export type PromptAnimationAssetMode = \"source-only\" | \"placeholder\" | \"typed-assets\" | \"mixed\";",
      "packages/engine/src/agent-api/PromptAnimationContract.ts:assetMode: input.characters.some((character) => character.rig.asset) ? \"typed-assets\" : \"placeholder\",",
      "packages/engine/src/agent-api/PromptAnimationContract.ts:if (readiness.status === \"publish-ready\" && (readiness.assetMode === \"source-only\" || readiness.assetMode === \"placeholder\")) {",
      "packages/engine/src/agent-api/WebCodecsFrameEncoder.ts:reason: \"VideoEncoder is unavailable in this runtime.\"",
      "packages/engine/src/game/GameAudio.ts:contextState: audioContext?.state ?? \"unavailable\",",
      "packages/engine/src/runtime/ResourceManager.ts:if (typeof fetch !== \"function\") throw new Error(`Resource \"${descriptor.id}\" cannot load because fetch is unavailable.`);",      "packages/rendering/src/RendererTiming.ts:this.fallbackReason = options.fallbackReason ?? this.gpuBackend.unavailableReason ?? \"GPU timing unavailable; using CPU timing fallback.\";",
      "packages/rendering/src/RendererTiming.ts:unavailableReason = \"GPU timing unavailable; using CPU timing fallback.\"",
      "packages/rendering/src/RendererTiming.ts:return createCpuFallbackGpuTimingBackend(\"EXT_disjoint_timer_query_webgl2 unavailable; using CPU timing fallback.\");",
      "packages/rendering/src/ReflectionSurfaces.ts:return [\"Planar reflector helper is not implemented; no mirror render target or clip-plane path exists in this contract.\"];",
      "packages/rendering/src/ReflectionSurfaces.ts:return [\"Glass/refractor helper is not implemented; material alpha/transmission must not be claimed as scene-space refraction.\"];",
      "packages/rendering/src/ReflectionSurfaces.ts:return [\"Water reflection/refraction helper is not implemented; procedural water remains separate and must disclose no true refraction.\"];",
      "packages/rendering/src/effects/ParticleDiagnostics.ts:warnings.push(backend.reason ?? \"GPU particle backend is unavailable in this runtime\");",
      "packages/rendering/src/postprocess/CinematicDiagnostics.ts:...(supportsDepthTexture ? [] : [\"Renderer-owned DOF injection is unavailable without depth-textures; callers may still provide a depth binding to the pixel kernel.\"]),",
      "packages/rendering/src/postprocess/CinematicDiagnostics.ts:...(supportsDepthTexture ? [] : [\"Renderer-owned SSAO injection is unavailable without depth-textures; callers may still provide a depth binding to the pixel kernel.\"]),",
      "packages/rendering/src/postprocess/EffectComposer.ts:reason: \"SMAA is not implemented in the public A3D postprocess pass catalog; use FXAA or TAA.\"",
      "packages/rendering/src/production-runtime/ProductionWebGPURenderer.ts:export type ProductionWebGPUStatus = \"available\" | \"unavailable\" | \"blocked\";",
      "packages/rendering/src/production-runtime/ProductionWebGPURenderer.ts:return unavailable(\"navigator.gpu is not exposed in this browser/runtime.\");",
      "packages/rendering/src/production-runtime/ProductionWebGPURenderer.ts:return unavailable(\"WebGPU requestAdapter returned null.\");",
      "packages/rendering/src/production-runtime/ProductionWebGPURenderer.ts:function unavailable(reason: string): ProductionWebGPUReport {",
      "packages/rendering/src/production-runtime/ProductionWebGPURenderer.ts:status: \"unavailable\",",
      "packages/animation/src/RigQuality.ts:* - **C** — mascot / sparse (~8 mappable nodes): a torso + head + stub arms; head/torso acting only,",
      "packages/asset-index/src/animation-profile.ts:/** A deferred, post-download check the resolver/CLI should run on the GLB. */",
      "packages/asset-index/src/animation-profile.ts:warnings.push(\"bounds metadata unavailable; validate-animation must confirm walkable scale after resolve.\");",
      "packages/asset-index/src/animation-profile.ts:warnings.push(\"bounds metadata unavailable; validate-animation must confirm scale after resolve.\");",
      "packages/asset-index/src/game-profile.ts:warnings.push(\"bounds metadata unavailable; validate-game must confirm scale after resolve.\");",
      "packages/aura3d-cli/src/pull-bridge.ts:/** Post-download checks deferred by pre-download ranking (animation profiles). */",
      "packages/engine/src/agent-api/AnimationRouteProof.ts:readonly source: \"aura-assets\" | \"placeholder\" | \"runtime-generated\" | \"unknown\";",
      "packages/engine/src/agent-api/FfmpegFrameEncoder.ts:*    There is NO pure-JS fallback. If ffmpeg is unavailable, probeFfmpeg()",
      "packages/engine/src/agent-api/FfmpegFrameEncoder.ts:if (!probed.supported) throw new Error(probed.reason ?? \"ffmpeg is unavailable; cannot encode video.\");",
      "packages/engine/src/agent-api/FfmpegFrameEncoder.ts:return { ...base, supported: false, reason: \"node:child_process is unavailable; ffmpeg can only run in a Node-like runtime.\" };",
      "packages/engine/src/agent-api/MediaRecorderFrameEncoder.ts:return { kind: \"media-recorder-frame-encoder-capability\", supported: false, mimeType, codec, reason: \"MediaRecorder is unavailable in this runtime.\" };",
      /*
       * WS-2.7 — both lines describe the occlusion test being ABSENT, which is a real runtime state and
       * the opposite of a placeholder: when no test is supplied, labels are drawn normally rather than
       * hidden, because absence of an occlusion signal is not evidence of occlusion.
       *
       * Allowlisted rather than reworded. Renaming the parameter to dodge a grep would make the code
       * describe its own behaviour less accurately to satisfy a lint, which is backwards — the audit
       * exists to catch capabilities that quietly do nothing, and this one documents exactly when it
       * does nothing and why that is correct.
       */
      "packages/engine/src/agent-api/WorldLabelRenderer.ts:/** WS-2.7 — occlusion test for a world anchor. Omit when unavailable; labels are then never occluded. */",
      "packages/engine/src/agent-api/WorldLabelRenderer.ts:* occlusion, and guessing pessimistically would hide labels whenever the test was unavailable — the same",
      /*
       * 2026-09-04 honesty push (muse3jsparity C2/C3/C4/O/GNM lanes): every line below is a
       * fail-closed disclosure, warned fallback, or bounded diagnostic — the opposite of fake
       * success. Fail-closed throws, budget notes, fallback warnings, and "unavailable" reasons
       * are what the audit wants code to do instead of quietly doing nothing; allowlisting them
       * with rationale (per the WS-2.7 precedent above) rather than rewording to dodge the grep.
       */
      "packages/assets/src/KTX2BasisTextureTranscoder.ts:* check; draco/meshopt default to unavailable (fail-closed: the caller must",
      "packages/engine/src/agent-api/AssetDecoders.ts:* fail-closed (unavailable) unless the route injects real capability probes.",
      "packages/engine/src/agent-api/Decals.ts:* Deferred-decal budget note: root renders decals forward as transparent",
      "packages/engine/src/agent-api/Decals.ts:* geometry — one draw call per decal. There is no deferred decal pass at",
      "packages/engine/src/agent-api/Decals.ts:* Deferred-decal budget note, kept next to the constant so routes quote the",
      "packages/engine/src/agent-api/Decals.ts:* same sentence as telemetry. Root has no deferred decal pass; decals are",
      "packages/engine/src/agent-api/Decals.ts:`author at most ${AURA_DECAL_MAX_DECALS} live decals per route. A deferred decal pass is roadmap, ` +",
      "packages/engine/src/agent-api/NavigationCrowds.ts:* the package's fail-closed \"optional peer unavailable + install step\" error.",
      "packages/engine/src/agent-api/NavigationCrowds.ts:throw new Error(\"Recast navigation peer unavailable: the optional \\\"@aura3d/navigation-recast\\\" package did not export createRecastNavigation.\");",
      "packages/input/src/Haptics.ts:* `{ played: false, reason }` instead of fake success on unsupported hosts.",
      "packages/input/src/Haptics.ts:parts.push(vibrate ? \"navigator.vibrate available\" : activationBlocked ? \"navigator.vibrate blocked until user activation\" : \"navigator.vibrate unavailable\");",
      "packages/input/src/Haptics.ts:parts.push(gamepadRumble ? \"gamepad rumble available\" : \"gamepad rumble unavailable\");",
      "packages/engine/src/devtools/materials/GameReadyMaterialLibrary.ts:{ name: \"opacity\", default: 0.35, range: \"0..1\", effect: \"Blend fallback where transmission is unavailable.\" }",
      // 3.0.1: missing/invalidated native SSR output, absent native queue
      // completion, and absent particle adapter metadata are real capability
      // failures. Keep these fail-closed diagnostics visible, not disguised.
      "packages/rendering/src/ReflectionSurfaces.ts:: report(options.id, kind, \"unsupported\", \"native SSR output unavailable or invalidated\", false, rendererRequirements(kind), unsupportedReflectionRequests(kind));",
      "packages/rendering/src/ScreenSpaceReflectionPass.ts:if (!this.device.executeReflectionSurfaceSsr) throw new Error(\"SSR requires native renderer execution; CPU/mock fallback is unavailable.\");",
      "packages/rendering/src/WebGPUDevice.ts:throw new RenderDeviceError(\"Native GPU queue completion is unavailable\", \"GPU_COMPLETION_UNAVAILABLE\");",
      "packages/engine/src/production-runtime/RootGpuParticleWorkload.ts:let observed={completedUpdates:0,capacity,activeCount:0,drawableParticles:0,dispatchCount:0,workgroups:0,readbackBytes:0,vertexCount:0,particleScale:scale,backend:cpu?'cpu':'webgpu',adapter:cpu?'CPU simulation; root native draw':backend?.capabilities.adapterName ?? 'unavailable'};",
      // Resident GPU particles fail closed if the required WebGPU canvas
      // context is absent; this is an explicit capability failure, not a stub.
      "packages/rendering/src/effects/ResidentGPUParticleRenderer.ts:if (!context) throw new Error(\"Resident particles: WebGPU canvas unavailable.\");",
      // PRD-15 T3.1 split: moved out of agent-api/index.ts (excluded path) into
      // leaf modules — same honest fail-closed markers, new file locations.
      "packages/aura3d-cli/src/codemods/renderer-imports.ts:// toBlob stub after a synchronous render. Removed with its comma.",
      "packages/aura3d-cli/src/codemods/renderer-imports.ts:note: \"removed on Renderer.create — capture goes through the C-05 toBlob stub after a synchronous render\"",
      "packages/engine/src/agent-api/app/canvas.ts:`Aura3D could not find canvas target \"${target}\" because document is unavailable. Suggested fix: run createAuraApp in a browser or pass an HTMLCanvasElement.`",
      "packages/engine/src/agent-api/app/createAuraAppCore.ts:\"Aura3D cannot render this scene on the canvas you supplied: it has renderable nodes but WebGL2 is unavailable in this context. It will NOT fall back to the Canvas 2D diagnostic preview, because that draws a gradient schematic rather than your scene and has silently hidden defects before — world labels once reached the scene graph but were drawn only in that path. Suggested fix: run in a browser context with WebGL2 available, or inspect diagnostics().errors for the underlying device failure.\"",
      "packages/engine/src/agent-api/app/createAuraAppCore.ts:throw new Error(`Aura3D asynchronous submission unavailable: ${diagnosticsState.errors.join(\"; \") || \"a production renderer is required\"}`);",
      "packages/engine/src/agent-api/compiler/actors.ts:* 2. Manifest `boundsMetadata` min/max, when loaded bounds are unavailable.",
      "packages/engine/src/agent-api/compiler/textures.ts:if (!context) throw new Error(\"2d canvas unavailable for texture compositing\");",
      "packages/engine/src/agent-api/compiler/textures.ts:if (!context) throw fail(\"2d canvas unavailable for texture compositing\");",
      "packages/engine/src/agent-api/diagnostics.ts:message: asset.url ? undefined : \"Optional placeholder asset has no URL yet.\"",
      "packages/engine/src/agent-api/nodes/types.ts:/** Submit a native asynchronous production frame. Rejects unavailable or disposed renderers. */",
      "packages/engine/src/agent-api/rendererDiagnostics.ts:: \"procedural fallback environment requested only; runtime environment prefilter status is unavailable until render\"",
      // 2026-11-03 owner-delegated triage: per-file groups with reason, expiry and reviewer.
      ...runtimeEdgeAllowlistMarkers,
    ]);
    const markerPattern = /\b(?:unavailable|not implemented|placeholder|stub|fake success|deferred)\b/i;
    const failures: string[] = [];

    for (const file of runtimeSourceFiles()) {
      const lines = readFileSync(join(root, file), "utf8").split("\n");
      lines.forEach((line) => {
        const trimmed = line.trim();
        if (!markerPattern.test(trimmed)) return;
        const marker = `${file}:${trimmed}`;
        if (!allowedCapabilityMarkers.has(marker)) failures.push(marker);
      });
    }

    expect(failures).toEqual([]);
  });

  it("keeps reviewed parity diagnostics tied to the exact runtime lines", () => {
    for (const group of parityRuntimeMarkers) {
      const lines = new Set(readFileSync(join(root, group.file), "utf8").split("\n").map(line => line.trim()));
      expect(group.markers.filter(marker => !lines.has(marker)), group.file).toEqual([]);
      // A capability diagnostic may describe a missing device feature, but must never
      // exempt an unfinished implementation or an artificial success result.
      for (const marker of group.markers) {
        expect(marker, group.file).not.toMatch(/\b(?:not implemented|stub|fake success)\b/i);
        if (/\bplaceholder\b/i.test(marker)) expect(marker, group.file).toMatch(/^(?:\/\/|\*)/);
      }
    }
  });

  it("keeps every grouped marker allowlist entry reasoned, owned and unexpired", () => {
    const today = new Date().toISOString().slice(0, 10);
    const problems: string[] = [];
    for (const group of runtimeEdgeAllowlist) {
      if (!/^packages\/[^/]+\/src\/.+\.ts$/.test(group.file)) problems.push(`${group.file}: not a runtime source path`);
      if (group.reason.trim().length < 20) problems.push(`${group.file}: reason too short`);
      if (!group.reviewer.trim()) problems.push(`${group.file}: no reviewer`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(group.expires) || group.expires < today) problems.push(`${group.file}: allowlist expired ${group.expires}`);
      if (group.markers.length === 0) problems.push(`${group.file}: empty group`);
    }
    expect(problems).toEqual([]);
  });
});
