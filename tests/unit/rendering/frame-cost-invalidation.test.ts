import { describe, expect, it, vi } from "vitest";
import "../../../packages/rendering/src/lanes/prd01";
import { createAuraApp, lights, material, primitives, scene } from "../../../packages/engine/src/index";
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
});
