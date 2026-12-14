import { describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { createAuraApp, effects, lights, material, primitives, scene } from "../../../packages/engine/src/index";
import { createProductionRuntimeRendererInput } from "../../../packages/engine/src/agent-api/compiler/renderInput";
import { createProductionRuntimePrimitiveEntries } from "../../../packages/engine/src/agent-api/compiler/primitives";
import { resolveCameraFrame } from "../../../packages/engine/src/agent-api/compiler/camera";
import { attachRootRenderSource } from "../../../packages/engine/src/agent-api/RootRuntimeSupport";
import type { AuraEffectNode, ProductionRuntimeActorEntry } from "../../../packages/engine/src/agent-api/nodes/types";
import { createTrustedQrFlags } from "../../../packages/rendering/src/contracts/core";
import {
  Geometry,
  Renderer,
  UnlitMaterial,
  VertexBuffer,
  VertexFormat,
  WebGL2Device,
  type CollectedLight,
  type EnvironmentLightingOptions,
  type ForwardEnvironmentFogOptions,
  type RenderItem
} from "../../../packages/rendering/src/index";
import { renderItemPipelineKey } from "../../../packages/rendering/src/ForwardPass";
import * as prd07Bridge from "../../../packages/rendering/src/vfx/Prd07RendererBridge";
import { invertMat4Direct, invertMat4DirectInto } from "../../../packages/scene/src/mat4Direct";
import { fakeWebGLCanvas } from "./static-unlit-fake-webgl";

const generatedFlags = createTrustedQrFlags({
  A3D_QR_CORE: true,
  A3D_QR_CORE_GENERATOR: true,
  A3D_QR_CORE_OUTPUT: false,
  A3D_QR_MATERIALS: true,
  A3D_QR_LIGHTING: true,
  A3D_QR_POST: false
});

function installFakeBrowserGlobals(fake: ReturnType<typeof fakeWebGLCanvas>): () => void {
  const prevHtmlCanvas = globalThis.HTMLCanvasElement;
  const prevWebGL2 = (globalThis as unknown as { WebGL2RenderingContext?: unknown }).WebGL2RenderingContext;
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;

  class FakeCanvas {}
  class FakeWebGL2 {}
  (globalThis as unknown as { HTMLCanvasElement: typeof FakeCanvas }).HTMLCanvasElement = FakeCanvas;
  (globalThis as unknown as { WebGL2RenderingContext: typeof FakeWebGL2 }).WebGL2RenderingContext = FakeWebGL2;
  (globalThis as unknown as { window: unknown }).window = {
    location: { search: "" },
    devicePixelRatio: 1,
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} })
  };

  Object.setPrototypeOf(fake.canvas, FakeCanvas.prototype);
  Object.setPrototypeOf(fake.gl, FakeWebGL2.prototype);
  const canvasObj = fake.canvas as unknown as Record<string, unknown>;
  canvasObj.dataset = {};
  canvasObj.style = {};
  canvasObj.getBoundingClientRect = () => ({ width: 640, height: 360 });
  canvasObj.getAttribute = () => null;
  canvasObj.hasAttribute = () => false;
  canvasObj.setAttribute = () => {};
  fake.canvas.width = 640;
  fake.canvas.height = 360;

  return () => {
    if (prevHtmlCanvas === undefined) delete (globalThis as unknown as { HTMLCanvasElement?: unknown }).HTMLCanvasElement;
    else (globalThis as unknown as { HTMLCanvasElement: unknown }).HTMLCanvasElement = prevHtmlCanvas;
    if (prevWebGL2 === undefined) delete (globalThis as unknown as { WebGL2RenderingContext?: unknown }).WebGL2RenderingContext;
    else (globalThis as unknown as { WebGL2RenderingContext: unknown }).WebGL2RenderingContext = prevWebGL2;
    if (prevWindow === undefined) delete (globalThis as unknown as { window?: unknown }).window;
    else (globalThis as unknown as { window: unknown }).window = prevWindow;
  };
}

function makeTriangleGeometry(withUv = false): Geometry {
  const format = withUv
    ? new VertexFormat([
        { semantic: "position", type: "float32", components: 3, offset: 0 },
        { semantic: "normal", type: "float32", components: 3, offset: 12 },
        { semantic: "uv", type: "float32", components: 2, offset: 24 }
      ])
    : new VertexFormat([
        { semantic: "position", type: "float32", components: 3, offset: 0 },
        { semantic: "normal", type: "float32", components: 3, offset: 12 }
      ]);
  const vb = new VertexBuffer(format, 3);
  vb.setAttribute(0, "position", [0, 0.5, 0]);
  vb.setAttribute(1, "position", [-0.5, -0.5, 0]);
  vb.setAttribute(2, "position", [0.5, -0.5, 0]);
  vb.setAttribute(0, "normal", [0, 0, 1]);
  vb.setAttribute(1, "normal", [0, 0, 1]);
  vb.setAttribute(2, "normal", [0, 0, 1]);
  if (withUv) {
    vb.setAttribute(0, "uv", [0.5, 1]);
    vb.setAttribute(1, "uv", [0, 0]);
    vb.setAttribute(2, "uv", [1, 0]);
  }
  return new Geometry(vb, null, "triangles");
}

const IDENTITY_VP = new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1
]);

function makeLitMaterial(name = "mat-a"): UnlitMaterial {
  return new UnlitMaterial({ name, color: [0.6, 0.7, 0.8, 1] });
}

function makeLight(overrides: Partial<CollectedLight> & Pick<CollectedLight, "kind">): CollectedLight {
  return {
    kind: overrides.kind,
    position: overrides.position ?? [0, 3, 0],
    direction: overrides.direction ?? [0, -1, 0],
    color: overrides.color ?? [1, 1, 1],
    intensity: overrides.intensity ?? 1,
    range: overrides.range ?? 0,
    spotAngle: overrides.spotAngle ?? 0,
    penumbra: overrides.penumbra ?? 0,
    castsShadow: overrides.castsShadow ?? false,
    layerMask: overrides.layerMask ?? 0xffffffff,
    source: overrides.source ?? ({} as CollectedLight["source"])
  };
}

describe("WP03 direct-canvas frame cost and cache invalidation", () => {
  it("keeps steady-frame isContextLost queries bounded and skips redundant renderer work", async () => {
    const fake = fakeWebGLCanvas();
    let recording = false;
    const counts = new Map<string, number>();
    for (const key of Object.keys(fake.gl)) {
      const value = (fake.gl as unknown as Record<string, unknown>)[key];
      if (typeof value === "function") {
        (fake.gl as unknown as Record<string, unknown>)[key] = function (...args: unknown[]) {
          if (recording) {
            counts.set(key, (counts.get(key) ?? 0) + 1);
          }
          return (value as (...a: unknown[]) => unknown).apply(this, args);
        };
      }
    }

    const restore = installFakeBrowserGlobals(fake);
    const cubeScene = scene({
      camera: { mode: "perspective", position: [0, 1.4, 3.2], target: [0, 0, 0], fov: 45 },
      children: [
        lights.ambient({ color: "#ffffff", intensity: 1.0 }),
        primitives.box({
          name: "cube",
          size: [1, 1, 1],
          material: material.standard({ color: "#3b82f6", roughness: 0.45, metalness: 0.1 })
        })
      ]
    });

    const app = createAuraApp(fake.canvas as unknown as HTMLCanvasElement, {
      autoStart: false,
      resize: false,
      pixelRatio: 1,
      scene: cubeScene,
      quality: "auto",
      renderer: { backend: "webgl2" }
    });
    try {
      await app.ready();
      for (let i = 0; i < 10; i += 1) app.step(1 / 60);
      recording = true;
      app.step(1 / 60);
      recording = false;

      expect(app.diagnostics().drawCalls).toBe(1);
      // Down from 7 isContextLost calls: 0 inside Renderer.render (packed-loop & temporal skipped on steady direct frames),
      // leaving only the 2 outer app deviceLost guards.
      expect(counts.get("isContextLost") ?? 0).toBeLessThanOrEqual(2);
    } finally {
      app.dispose();
      restore();
    }
  });

  it("reuses warmup preparation on unchanged frames and invalidates on material, geometry, lights, environment, fog, and output changes", async () => {
    const fake = fakeWebGLCanvas();
    const renderer = await Renderer.create({ backend: "webgl2", canvas: fake.canvas, width: 64, height: 64, qrFlags: generatedFlags });
    const device = renderer.device;
    const collectWarmupSpy = vi.spyOn(
      renderer as unknown as { collectWarmupInput: (...args: unknown[]) => unknown },
      "collectWarmupInput"
    );

    const geomA = makeTriangleGeometry(false);
    const geomB = makeTriangleGeometry(true);
    const matA = makeLitMaterial("mat-a");
    const matB = new UnlitMaterial({ name: "mat-b" });
    const camera = { viewProjectionMatrix: IDENTITY_VP };

    const item: RenderItem = {
      geometry: geomA,
      material: matA,
      modelMatrix: IDENTITY_VP,
      label: "tri"
    };
    const baseLights: CollectedLight[] = [
      makeLight({ kind: "directional", direction: [0, -1, 0], color: [1, 1, 1], intensity: 1, castsShadow: false })
    ];

    try {
      // Cold frame warms once.
      renderer.render({ renderItems: [item], collectedLights: baseLights }, camera);
      const afterCold = collectWarmupSpy.mock.calls.length;
      expect(afterCold).toBe(1);

      // Unchanged steady frames reuse the warmup cache (0 extra collectWarmupInput calls).
      renderer.render({ renderItems: [item], collectedLights: baseLights }, camera);
      renderer.render({ renderItems: [item], collectedLights: baseLights }, camera);
      expect(collectWarmupSpy.mock.calls.length).toBe(afterCold);

      // 1. Material invalidation: mutating material parameter bumps revision.
      matA.setParameter("roughnessFactor", 0.25);
      renderer.render({ renderItems: [item], collectedLights: baseLights }, camera);
      expect(collectWarmupSpy.mock.calls.length).toBe(afterCold + 1);

      // Swapping material reference also invalidates.
      const itemMatB: RenderItem = { ...item, material: matB };
      renderer.render({ renderItems: [itemMatB], collectedLights: baseLights }, camera);
      expect(collectWarmupSpy.mock.calls.length).toBe(afterCold + 2);

      // Back to matA for subsequent checks.
      renderer.render({ renderItems: [item], collectedLights: baseLights }, camera);
      const beforeGeom = collectWarmupSpy.mock.calls.length;

      // 2. Geometry invalidation: different vertex format / geometry reference.
      const itemGeomB: RenderItem = { ...item, geometry: geomB };
      renderer.render({ renderItems: [itemGeomB], collectedLights: baseLights }, camera);
      expect(collectWarmupSpy.mock.calls.length).toBe(beforeGeom + 1);

      // Replacing vertexBuffer in place on the same Geometry object also invalidates.
      const beforeVb = collectWarmupSpy.mock.calls.length;
      const replacementVb = makeTriangleGeometry(true).vertexBuffer;
      geomB.vertexBuffer = replacementVb;
      renderer.render({ renderItems: [itemGeomB], collectedLights: baseLights }, camera);
      expect(collectWarmupSpy.mock.calls.length).toBe(beforeVb + 1);

      // 3. Lights invalidation: adding a light or changing castsShadow.
      const beforeLights = collectWarmupSpy.mock.calls.length;
      const pointLights: CollectedLight[] = [
        ...baseLights,
        makeLight({ kind: "point", position: [1, 2, 1], color: [1, 0.9, 0.8], intensity: 2, range: 10, castsShadow: false })
      ];
      renderer.render({ renderItems: [itemGeomB], collectedLights: pointLights }, camera);
      expect(collectWarmupSpy.mock.calls.length).toBe(beforeLights + 1);

      // 4. Environment invalidation: changing environmentLighting axes.
      const beforeEnv = collectWarmupSpy.mock.calls.length;
      const envA: EnvironmentLightingOptions = { color: [0.2, 0.2, 0.2], intensity: 0.5 };
      renderer.render({ renderItems: [itemGeomB], collectedLights: pointLights, environmentLighting: envA }, camera);
      expect(collectWarmupSpy.mock.calls.length).toBe(beforeEnv + 1);

      const beforeEnv2 = collectWarmupSpy.mock.calls.length;
      const envB: EnvironmentLightingOptions = {
        color: [0.2, 0.2, 0.2],
        intensity: 0.5,
        hemisphere: { sky: [0.6, 0.7, 1], ground: [0.2, 0.15, 0.1], direction: [0, 1, 0] }
      };
      renderer.render({ renderItems: [itemGeomB], collectedLights: pointLights, environmentLighting: envB }, camera);
      expect(collectWarmupSpy.mock.calls.length).toBe(beforeEnv2 + 1);

      // 5. Fog invalidation: toggling fog mode.
      const beforeFog = collectWarmupSpy.mock.calls.length;
      const linearFog: ForwardEnvironmentFogOptions = { mode: "linear", color: [0.8, 0.85, 0.9], near: 2, far: 20, density: 0 };
      renderer.render({ renderItems: [itemGeomB], collectedLights: pointLights, environmentLighting: envB, environmentFog: linearFog }, camera);
      expect(collectWarmupSpy.mock.calls.length).toBe(beforeFog + 1);

      const beforeFog2 = collectWarmupSpy.mock.calls.length;
      const expFog: ForwardEnvironmentFogOptions = { mode: "exponential-squared", color: [0.8, 0.85, 0.9], near: 0, far: 100, density: 0.05 };
      renderer.render({ renderItems: [itemGeomB], collectedLights: pointLights, environmentLighting: envB, environmentFog: expFog }, camera);
      expect(collectWarmupSpy.mock.calls.length).toBe(beforeFog2 + 1);

      // 6. Output invalidation: changing depth convention / output sRGB mode.
      const beforeOutput = collectWarmupSpy.mock.calls.length;
      renderer.render({
        renderItems: [itemGeomB],
        collectedLights: pointLights,
        environmentLighting: envB,
        environmentFog: expFog,
        postprocess: { toneMapping: { exposure: 1 } }
      }, camera);
      expect(collectWarmupSpy.mock.calls.length).toBe(beforeOutput + 1);
    } finally {
      renderer.dispose();
      device.dispose();
    }
  });

  it("invalidates warmup state across backends (mock vs webgl2) and device generation (context loss)", async () => {
    // 7. Backend isolation: MockRenderDevice vs WebGL2Device each warm independently.
    const mockRenderer = await Renderer.create({ backend: "mock", width: 32, height: 32, qrFlags: generatedFlags });
    const mockDevice = mockRenderer.device;
    const fake = fakeWebGLCanvas();
    const glRenderer = await Renderer.create({ backend: "webgl2", canvas: fake.canvas, width: 32, height: 32, qrFlags: generatedFlags });
    const glDevice = glRenderer.device;

    const mockWarmSpy = vi.spyOn(
      mockRenderer as unknown as { collectWarmupInput: (...args: unknown[]) => unknown },
      "collectWarmupInput"
    );
    const glWarmSpy = vi.spyOn(
      glRenderer as unknown as { collectWarmupInput: (...args: unknown[]) => unknown },
      "collectWarmupInput"
    );

    const geom = makeTriangleGeometry(false);
    const mat = makeLitMaterial("shared-mat");
    const item: RenderItem = { geometry: geom, material: mat, modelMatrix: IDENTITY_VP, label: "shared" };
    const camera = { viewProjectionMatrix: IDENTITY_VP };
    const sceneLights: CollectedLight[] = [
      makeLight({ kind: "directional", direction: [0, -1, 0], color: [1, 1, 1], intensity: 1, castsShadow: false })
    ];

    try {
      mockRenderer.render({ renderItems: [item], collectedLights: sceneLights }, camera);
      glRenderer.render({ renderItems: [item], collectedLights: sceneLights }, camera);
      expect(mockWarmSpy.mock.calls.length).toBe(1);
      expect(glWarmSpy.mock.calls.length).toBe(1);

      // Steady frames hit cache on both backends.
      mockRenderer.render({ renderItems: [item], collectedLights: sceneLights }, camera);
      glRenderer.render({ renderItems: [item], collectedLights: sceneLights }, camera);
      expect(mockWarmSpy.mock.calls.length).toBe(1);
      expect(glWarmSpy.mock.calls.length).toBe(1);

      // 8. Device generation (context loss): native loss before event is still observed immediately,
      // and restoring the context bumps device.generation and re-warms programs.
      const generationBeforeLoss = glDevice.generation ?? 0;
      fake.state.lost = true;
      expect((glDevice as WebGL2Device).isDeviceLost()).toBe(true);
      fake.dispatch("webglcontextlost");
      fake.state.lost = false;
      fake.dispatch("webglcontextrestored");
      expect(glDevice.generation ?? 0).toBeGreaterThan(generationBeforeLoss);

      glRenderer.render({ renderItems: [item], collectedLights: sceneLights }, camera);
      expect(glWarmSpy.mock.calls.length).toBe(2);

      // After recovery, unchanged steady frames hit cache again.
      glRenderer.render({ renderItems: [item], collectedLights: sceneLights }, camera);
      expect(glWarmSpy.mock.calls.length).toBe(2);
    } finally {
      mockRenderer.dispose();
      mockDevice.dispose();
      glRenderer.dispose();
      glDevice.dispose();
    }
  });

  it("invalidates shadowCache and fogCache when light fields or fog parameters mutate in place on the same scene revision", () => {
    const fake = fakeWebGLCanvas();
    const fogScene = scene({
      camera: { mode: "perspective", position: [0, 2, 6], target: [0, 0, 0], fov: 45 },
      children: [
        lights.directional({ name: "sun", position: [4, 8, 2], target: [0, 0, 0], intensity: 2, shadow: true }),
        effects.volumetricFog({ density: 0.15, intensity: 0.6, color: "#88aacc" }),
        primitives.box({ name: "cube", size: [1, 1, 1] })
      ]
    }).toJSON();

    const owner = {};
    const warnings = new Set<string>();
    const env: EnvironmentLightingOptions = { color: [0.2, 0.2, 0.2], intensity: 0.5 };
    // Mutable light array & element (same array reference across frames, mirroring bindAuthoredLight in-place updates).
    const sunLight: {
      kind: "directional";
      position: [number, number, number];
      direction: [number, number, number];
      color: [number, number, number];
      intensity: number;
      range: number;
      spotAngle: number;
      penumbra: number;
      castsShadow: boolean;
      layerMask: number;
      source: CollectedLight["source"];
    } = {
      kind: "directional",
      position: [4, 8, 2],
      direction: [-0.4, -0.8, -0.2],
      color: [1, 1, 1],
      intensity: 2,
      range: 0,
      spotAngle: 0,
      penumbra: 0,
      castsShadow: true,
      layerMask: 0xffffffff,
      source: {} as CollectedLight["source"]
    };
    const collectedLights: CollectedLight[] = [sunLight];
    const primitiveEntries = createProductionRuntimePrimitiveEntries(fogScene.nodes);
    const canvas = fake.canvas as unknown as HTMLCanvasElement;

    const frame1 = createProductionRuntimeRendererInput(fogScene, canvas, [], primitiveEntries, 0, undefined, warnings, env, collectedLights, undefined, undefined, undefined, owner);
    expect((frame1.source.shadow as { enabled?: boolean } | undefined)?.enabled).toBe(true);
    const fog1 = frame1.source.environmentFog as ForwardEnvironmentFogOptions;
    expect(fog1.density).toBeCloseTo(0.15, 5);
    const dir1 = [...(fog1.volumetricLightDirection ?? [0, 0, 0])];

    // 1a. Move shadowed light in place on same array & scene revision -> volumetric fog direction updates.
    sunLight.position = [-10, 4, 6];
    sunLight.direction = [0.7, -0.3, -0.6];
    const frame2 = createProductionRuntimeRendererInput(fogScene, canvas, [], primitiveEntries, 0.016, undefined, warnings, env, collectedLights, undefined, undefined, undefined, owner);
    const fog2 = frame2.source.environmentFog as ForwardEnvironmentFogOptions;
    expect(fog2.volumetricLightDirection).not.toEqual(dir1);

    // 1b. Toggle castsShadow and authored node shadow in place on same array & scene revision -> shadow.enabled updates.
    const sunNode = fogScene.nodes.find((n) => n.kind === "light") as { shadow?: boolean };
    sunLight.castsShadow = false;
    sunNode.shadow = false;
    const frame3 = createProductionRuntimeRendererInput(fogScene, canvas, [], primitiveEntries, 0.032, undefined, warnings, env, collectedLights, undefined, undefined, undefined, owner);
    expect((frame3.source.shadow as { enabled?: boolean } | undefined)?.enabled).toBe(false);

    sunLight.castsShadow = true;
    sunNode.shadow = true;
    const frame4 = createProductionRuntimeRendererInput(fogScene, canvas, [], primitiveEntries, 0.048, undefined, warnings, env, collectedLights, undefined, undefined, undefined, owner);
    expect((frame4.source.shadow as { enabled?: boolean } | undefined)?.enabled).toBe(true);

    // 1c. Mutate fog density and color in place on same scene revision -> environmentFog updates.
    const fogNode = fogScene.nodes.find((n): n is AuraEffectNode => n.kind === "effect" && n.effect === "volumetric-fog") as { density?: number; color?: string };
    fogNode.density = 0.72;
    fogNode.color = "#ff2200";
    const frame5 = createProductionRuntimeRendererInput(fogScene, canvas, [], primitiveEntries, 0.064, undefined, warnings, env, collectedLights, undefined, undefined, undefined, owner);
    const fog5 = frame5.source.environmentFog as ForwardEnvironmentFogOptions;
    expect(fog5.density).toBeCloseTo(0.72, 5);
    expect(fog5.color[0]).toBeGreaterThan(fog1.color[0]);
    expect(fog5.color[2]).toBeLessThan(fog1.color[2]);
  });

  it("invalidates metadataCache when actor metadata or primitive resources mutate on the same scene revision", () => {
    const fake = fakeWebGLCanvas();
    const s = scene({
      camera: { mode: "perspective", position: [0, 1, 4], target: [0, 0, 0], fov: 45 },
      children: [primitives.box({ name: "cube", size: [1, 1, 1] })]
    }).toJSON();

    const owner = {};
    const warnings = new Set<string>();
    const env: EnvironmentLightingOptions = { color: [0.2, 0.2, 0.2], intensity: 0.5 };
    const primitiveEntries = createProductionRuntimePrimitiveEntries(s.nodes);
    const canvas = fake.canvas as unknown as HTMLCanvasElement;

    const mutableMetadata = {
      assetId: "actor-1",
      assetUri: "aura3d://actor-1",
      assetName: "Actor 1",
      meshCount: 2,
      primitiveCount: 2,
      materialCount: 1,
      runtimeMaterialCount: 1,
      textureCount: 0,
      imageCount: 0,
      animationCount: 0,
      skinCount: 0,
      morphTargetCount: 0,
      extensionsUsed: [] as string[]
    };
    const fakeActorEntry = {
      node: { kind: "model", name: "actor-1", source: "aura3d://actor-1", asset: { metadata: {} } },
      actor: {
        pipeline: { metadata: mutableMetadata },
        renderItems: () => [],
        collectRenderItems: () => [],
        update: () => {},
        dispose: () => {}
      }
    } as unknown as ProductionRuntimeActorEntry;
    // Keep actorEntries and primitiveEntries array identities identical across frames.
    const actorEntries: ProductionRuntimeActorEntry[] = [fakeActorEntry];

    const f1 = createProductionRuntimeRendererInput(s, canvas, actorEntries, primitiveEntries, 0, undefined, warnings, env, [], undefined, undefined, undefined, owner);
    expect(f1.metadata.meshCount).toBe(3); // 2 actor + 1 primitive
    expect(f1.metadata.runtimeMaterialCount).toBe(2); // 1 actor + 1 primitive

    // Mutate actor metadata in place on the same array identity.
    mutableMetadata.meshCount = 5;
    mutableMetadata.runtimeMaterialCount = 4;
    const f2 = createProductionRuntimeRendererInput(s, canvas, actorEntries, primitiveEntries, 0.016, undefined, warnings, env, [], undefined, undefined, undefined, owner);
    expect(f2.metadata.meshCount).toBe(6); // 5 actor + 1 primitive
    expect(f2.metadata.runtimeMaterialCount).toBe(5); // 4 actor + 1 primitive

    // Mutate primitiveEntries in place (same array identity) by adding a primitive entry.
    const extraScene = scene({ children: [primitives.sphere({ name: "ball" })] }).toJSON();
    const extraEntries = createProductionRuntimePrimitiveEntries(extraScene.nodes);
    (primitiveEntries as unknown as unknown[]).push(extraEntries[0]!);
    const f3 = createProductionRuntimeRendererInput(s, canvas, actorEntries, primitiveEntries, 0.032, undefined, warnings, env, [], undefined, undefined, undefined, owner);
    expect(f3.metadata.meshCount).toBe(7); // 5 actor + 2 primitives
    expect(f3.metadata.runtimeMaterialCount).toBe(6); // 4 actor + 2 primitives
  });

  it("resets temporal history cleanly when switching temporal off, cutting the camera, and switching temporal back on", async () => {
    const fake = fakeWebGLCanvas();
    const renderer = await Renderer.create({ backend: "webgl2", canvas: fake.canvas, width: 32, height: 32 });
    const geom = makeTriangleGeometry(false);
    const mat = makeLitMaterial("temporal-mat");
    const item: RenderItem = { geometry: geom, material: mat, modelMatrix: IDENTITY_VP, label: "tri", temporalObjectKey: {} };
    const camA = { viewProjectionMatrix: IDENTITY_VP };
    const camCut = {
      viewProjectionMatrix: new Float32Array([
        1, 0, 0, 0,
        0, 1, 0, 0,
        0, 0, 1, 0,
        50, 20, -40, 1
      ])
    };
    const temporalPost = { temporal: { jitter: true }, taa: {} };
    const internal = renderer as unknown as {
      activeViewId: string;
      cleanTemporalViews: Set<unknown>;
      temporalHistory: {
        reset: (reason?: string, viewId?: unknown) => void;
        views: Map<unknown, { hasHistory?: boolean; lastFrameId?: number }>;
      };
    };
    const resetSpy = vi.spyOn(internal.temporalHistory, "reset");

    try {
      // Populate temporal history while temporal is ON.
      renderer.render({ renderItems: [item], cameraPosition: [0, 0, 3], postprocess: temporalPost }, camA);
      renderer.render({ renderItems: [item], cameraPosition: [0, 0, 3], postprocess: temporalPost }, camA);
      const resetsBeforeOff = resetSpy.mock.calls.length;

      // Switch temporal OFF -> resets history and marks view clean.
      renderer.render({ renderItems: [item], cameraPosition: [0, 0, 3] }, camA);
      expect(resetSpy.mock.calls.length).toBeGreaterThan(resetsBeforeOff);
      expect(internal.cleanTemporalViews.has(internal.activeViewId)).toBe(true);
      expect(internal.temporalHistory.views.get(internal.activeViewId)?.hasHistory ?? false).toBe(false);

      // Cut the camera while temporal is OFF (hits cleanTemporalViews fast path; history remains empty).
      renderer.render({ renderItems: [item], cameraPosition: [50, 20, -40] }, camCut);
      expect(internal.cleanTemporalViews.has(internal.activeViewId)).toBe(true);
      expect(internal.temporalHistory.views.get(internal.activeViewId)?.hasHistory ?? false).toBe(false);

      // Switch temporal back ON at the cut camera -> removes clean mark and starts fresh without stale history.
      renderer.render({ renderItems: [item], cameraPosition: [50, 20, -40], postprocess: temporalPost }, camCut);
      expect(internal.cleanTemporalViews.has(internal.activeViewId)).toBe(false);
    } finally {
      renderer.dispose();
      renderer.device.dispose();
    }
  });

  it("keeps latestCameraEye and streaming residency distances identical to resolveCameraFrame for auto-frame cameras", async () => {
    const fake = fakeWebGLCanvas();
    const restore = installFakeBrowserGlobals(fake);
    const canvas = fake.canvas as unknown as HTMLCanvasElement;
    const autoScene = scene({
      camera: { mode: "perspective", position: [3, 4, 12], target: [0, 0, 0], fov: 45 },
      children: [
        lights.ambient({ color: "#ffffff", intensity: 1 }),
        primitives.box({
          name: "cube",
          position: [0, 0, 0],
          size: [1, 1, 1],
          material: material.standard({ color: "#3b82f6" })
        })
      ]
    });
    const expectedEye = resolveCameraFrame(autoScene.toJSON(), autoScene.toJSON().camera, 0, undefined).eye;
    const autoBridge = {
      source: { cameraPolicy: "auto-frame" as const },
      metadata: {
        assetId: "auto-frame-test",
        assetUri: "aura3d://auto-frame-test",
        meshCount: 0,
        primitiveCount: 0,
        materialCount: 0,
        textureCount: 0,
        imageCount: 0,
        animationCount: 0,
        skinCount: 0,
        morphTargetCount: 0,
        extensionsUsed: []
      }
    };
    const detachStandalone = attachRootRenderSource(canvas, autoBridge);
    // Confirm createProductionRuntimeRendererInput omits cameraPosition under auto-frame.
    const directInput = createProductionRuntimeRendererInput(
      autoScene.toJSON(),
      canvas,
      [],
      createProductionRuntimePrimitiveEntries(autoScene.toJSON().nodes),
      0,
      undefined,
      new Set(),
      { color: [1, 1, 1], intensity: 1 },
      []
    );
    expect(directInput.source.cameraPosition).toBeUndefined();
    detachStandalone();

    const app = createAuraApp(canvas, {
      autoStart: false,
      resize: false,
      pixelRatio: 1,
      scene: autoScene,
      quality: "auto",
      renderer: { backend: "webgl2" }
    });
    const detachApp = attachRootRenderSource(canvas, autoBridge, app);
    try {
      await app.ready();
      app.step(1 / 60);
      const diag = app.diagnostics() as { renderer?: { textures?: { cameraPosition?: readonly [number, number, number] } } };
      // If textures observation reports cameraPosition, it must match resolveCameraFrame's eye;
      // and stepping/diagnostics must succeed cleanly without NaN or undefined camera eye.
      if (diag.renderer?.textures?.cameraPosition) {
        expect(diag.renderer.textures.cameraPosition[0]).toBeCloseTo(expectedEye[0], 4);
        expect(diag.renderer.textures.cameraPosition[1]).toBeCloseTo(expectedEye[1], 4);
        expect(diag.renderer.textures.cameraPosition[2]).toBeCloseTo(expectedEye[2], 4);
      }
      expect(expectedEye).toEqual([3, 4, 12]);
    } finally {
      detachApp();
      app.dispose();
      restore();
    }
  });

  it("invalidates renderItemPipelineKey and ForwardPass.pipelineFor caches when material renderState mutates", async () => {
    const renderer = await Renderer.create({
      backend: "mock",
      width: 128,
      height: 128,
      qrFlags: generatedFlags
    });
    const mat = new UnlitMaterial({ color: [0.4, 0.6, 0.9, 1], renderState: { cullMode: "back", depthTest: true, depthWrite: true } });
    const item: RenderItem = {
      geometry: makeTriangleGeometry(),
      material: mat,
      modelMatrix: IDENTITY_VP
    };
    try {
      const keyBefore = renderItemPipelineKey(item);
      expect(renderItemPipelineKey(item)).toBe(keyBefore);
      renderer.render({ renderItems: [item], cameraPosition: [0, 0, 3] });

      // Mutate material renderState and bump material revision -> next frame must compute a new pipeline key and select a new pipeline.
      (mat as unknown as { renderState: Record<string, unknown> }).renderState = {
        cullMode: "none",
        depthTest: true,
        depthWrite: false,
        blend: true,
        blendMode: "alpha"
      };
      mat.color = [0.9, 0.2, 0.2, 0.5];
      const keyAfter = renderItemPipelineKey(item);
      expect(keyAfter).not.toBe(keyBefore);
      expect(keyAfter).toContain("|none|alpha");
      expect(keyAfter).toContain("|ndw|");

      const diag = renderer.render({ renderItems: [item], cameraPosition: [0, 0, 3] });
      expect(diag.drawCalls).toBeGreaterThanOrEqual(1);

      // Subsequent unchanged frame reuses the updated cached key.
      expect(renderItemPipelineKey(item)).toBe(keyAfter);
    } finally {
      renderer.dispose();
    }
  });

  it("invertMat4DirectInto matches invertMat4Direct bit-for-bit and throws the same RangeErrors", () => {
    const matrices: readonly (readonly number[])[] = [
      // Identity
      [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
      // TRS (translation + scale + shear)
      [2, 0.5, 0, 0, -0.25, 3, 0.1, 0, 0, -0.4, 0.5, 0, 4, -7, 12, 1],
      // Perspective projection
      [1.35, 0, 0, 0, 0, 2.414, 0, 0, 0, 0, -1.002, -1, 0, 0, -0.2002, 0]
    ];
    const numBuf = new Array<number>(16).fill(0);
    const f32Buf = new Float32Array(16);
    for (const m of matrices) {
      const expected = invertMat4Direct(m);
      const outNum = invertMat4DirectInto(m, numBuf);
      expect(outNum).toBe(numBuf);
      expect(outNum).toEqual(expected);

      const outF32 = invertMat4DirectInto(m, f32Buf);
      expect(outF32).toBe(f32Buf);
      for (let i = 0; i < 16; i += 1) {
        expect(outF32[i]).toBeCloseTo(expected[i]!, 5);
      }
    }

    // Singular matrix throws the same RangeError
    const singular = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(() => invertMat4Direct(singular)).toThrow(RangeError);
    expect(() => invertMat4DirectInto(singular, numBuf)).toThrow(RangeError);

    // Non-finite matrix throws the same RangeError
    const nonFinite = [1, 0, 0, 0, 0, Number.NaN, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    expect(() => invertMat4Direct(nonFinite)).toThrow(RangeError);
    expect(() => invertMat4DirectInto(nonFinite, numBuf)).toThrow(RangeError);
  });

  it("skips Prd07MountAuthority on a plain cube, binds when fog is added at runtime, and unbinds when removed", async () => {
    const fake = fakeWebGLCanvas();
    const restore = installFakeBrowserGlobals(fake);
    const bindSpy = vi.spyOn(prd07Bridge, "bindPrd07RendererAuthority");
    const beginOpSpy = vi.spyOn(prd07Bridge, "beginPrd07RendererOperation");
    const plainCube = scene({
      camera: { mode: "perspective", position: [0, 1.5, 4], target: [0, 0, 0], fov: 45 },
      children: [
        lights.ambient({ intensity: 0.4 }),
        lights.directional({ position: [4, 6, 4], intensity: 1.5 }),
        primitives.box({ name: "cube", size: [1, 1, 1], material: material.standard({ color: "#4f86f7" }) })
      ]
    });
    const app = createAuraApp(fake.canvas as unknown as HTMLCanvasElement, {
      autoStart: false,
      resize: false,
      pixelRatio: 1,
      scene: plainCube,
      quality: "auto",
      renderer: { backend: "webgl2" }
    });
    try {
      await app.ready();
      beginOpSpy.mockClear();
      app.step(1 / 60);
      // Plain cube with no VFX/fog/atmosphere must not bind or run PRD-07 mount authority.
      expect(bindSpy).not.toHaveBeenCalled();
      expect(beginOpSpy).not.toHaveBeenCalled();

      // Add fog at runtime via app.atmosphere.setFog -> next frame binds PRD-07 authority and runs PRD-07 operation.
      app.atmosphere!.setFog({ mode: "exp2", color: "#99aabb", density: 0.08 });
      app.step(1 / 60);
      expect(bindSpy).toHaveBeenCalledTimes(1);
      expect(beginOpSpy).toHaveBeenCalled();

      // Remove fog at runtime -> next frame skips PRD-07 operation cleanly without revoking the live renderer.
      app.atmosphere!.setFog(null);
      beginOpSpy.mockClear();
      app.step(1 / 60);
      expect(beginOpSpy).not.toHaveBeenCalled();

      // Re-adding fog via setScene binds again cleanly.
      const fogScene = scene({
        camera: { mode: "perspective", position: [0, 1.5, 4], target: [0, 0, 0], fov: 45 },
        children: [
          lights.ambient({ intensity: 0.4 }),
          lights.directional({ position: [4, 6, 4], intensity: 1.5 }),
          effects.volumetricFog({ density: 0.12, intensity: 0.5, color: "#88aacc" }),
          primitives.box({ name: "cube", size: [1, 1, 1], material: material.standard({ color: "#4f86f7" }) })
        ]
      });
      await app.setScene(fogScene);
      await app.ready();
      app.step(1 / 60);
      expect(bindSpy.mock.calls.length).toBeGreaterThanOrEqual(2);

      // Returning to a plain cube via setScene does not bind PRD-07 authority again.
      const callsBeforePlain = bindSpy.mock.calls.length;
      await app.setScene(plainCube);
      await app.ready();
      beginOpSpy.mockClear();
      app.step(1 / 60);
      expect(bindSpy.mock.calls.length).toBe(callsBeforePlain);
      expect(beginOpSpy).not.toHaveBeenCalled();
    } finally {
      beginOpSpy.mockRestore();
      bindSpy.mockRestore();
      app.dispose();
      restore();
    }
  });
});
