import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuraApp, lights, material, primitives, scene } from "../../../packages/engine/src/public/index";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { TemporalHistory } from "../../../packages/rendering/src/TemporalHistory";
import { prd02ShadowBridgeReason } from "../../../packages/rendering/src/shadows/Prd02ShadowBridge";
import { snapshotForAudit } from "../../../packages/game/src/art/snapshot";

class FakeCanvas {
  width = 64;
  height = 64;
  clientWidth = 64;
  clientHeight = 64;
  style = {};
  dataset = {};
  parentElement = null;
  getBoundingClientRect() { return { width: 64, height: 64, left: 0, top: 0 }; }
  hasAttribute() { return false; }
  getContext() { return null; }
  addEventListener() {}
  removeEventListener() {}
}

function flags() {
  return {
    A3D_QR_COMPILER: true,
    A3D_QR_LIGHTING: true,
    A3D_QR_CORE: true,
    A3D_QR_CORE_GENERATOR: true,
    A3D_QR_MATERIALS: false,
    A3D_QR_POST: false,
    A3D_QR_CORE_OUTPUT: false
  } as const;
}

function twoPointShadowScene() {
  return scene()
    .add(lights.point({ name: "left", position: [-3, 3, 0], intensity: 30, distance: 20, shadow: true }))
    .add(lights.point({ name: "right", position: [3, 3, 0], intensity: 30, distance: 20, shadow: true }))
    .add(primitives.plane({
      name: "floor",
      size: [16, 1, 16],
      material: material.pbr({ color: "#ffffff", roughness: 1 }),
      receiveShadow: true,
      castShadow: false
    }))
    .add(primitives.box({
      name: "post",
      size: [0.6, 2, 0.6],
      material: material.pbr({ color: "#ffffff", roughness: 1 }),
      castShadow: true
    }).position(0, 1, 0));
}

function useMockProductionRenderer(): MockRenderDevice[] {
  vi.stubGlobal("HTMLCanvasElement", FakeCanvas);
  vi.stubGlobal("window", {
    innerWidth: 64,
    innerHeight: 64,
    location: { href: "http://localhost/", search: "" },
    addEventListener() {},
    removeEventListener() {}
  });
  const devices: MockRenderDevice[] = [];
  vi.spyOn(Renderer, "create").mockImplementation(async (options = {}) => {
    const device = new MockRenderDevice();
    Object.defineProperty(device, "kind", { value: "webgl2" });
    Object.defineProperty(device, "info", {
      value: {
        ...device.info,
        capabilities: [...(device.info.capabilities ?? []), "hdr-render-targets"]
      }
    });
    devices.push(device);
    return new Renderer(device, { ...options, shaderLibrary: createDefaultShaderLibrary() }, new TemporalHistory());
  });
  return devices;
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("PRD-02 lighting runtime device binding", () => {
  it("reads bridge rows and local-shadow budget drops from the default app path", async () => {
    const devices = useMockProductionRenderer();
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: twoPointShadowScene(),
      autoStart: false,
      resize: false,
      renderer: { qualityProfile: "production", backend: "webgl2", allowFallback: false, shaderFailures: "throw" },
      qualityRebuild: { flags: flags(), allowUrlFlags: false }
    });
    try {
      await app.readyStrict({ stage: "first-frame" });
      const device = devices[0]!;
      expect(prd02ShadowBridgeReason(device)).toBe("rendered");
      const diagnostics = (app.lighting as { diagnostics(): {
        shadows: readonly unknown[];
        droppedFeatures: readonly string[];
      } }).diagnostics();
      expect(diagnostics.shadows.length).toBeGreaterThan(0);
      expect(diagnostics.droppedFeatures).toContain("shadow.localLight:1");
      expect(snapshotForAudit(app, { assets: {} }).droppedLocalShadows).toEqual(["shadow.localLight:1"]);
    } finally {
      app.dispose();
    }
  });

  it("reports both point lights and no drops when the app budget is raised", async () => {
    const devices = useMockProductionRenderer();
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: twoPointShadowScene(),
      autoStart: false,
      resize: false,
      renderer: { qualityProfile: "production", backend: "webgl2", allowFallback: false, shaderFailures: "throw" },
      lighting: { maxShadowedLights: 4 },
      qualityRebuild: { flags: flags(), allowUrlFlags: false }
    });
    try {
      await app.readyStrict({ stage: "first-frame" });
      const device = devices[0]!;
      expect(prd02ShadowBridgeReason(device)).toBe("rendered");
      const diagnostics = (app.lighting as { diagnostics(): {
        shadows: readonly unknown[];
        droppedFeatures: readonly string[];
        localShadowLights: number;
      } }).diagnostics();
      expect(diagnostics.shadows.length).toBeGreaterThan(0);
      expect(diagnostics.droppedFeatures).toEqual([]);
      expect(diagnostics.localShadowLights).toBe(2);
    } finally {
      app.dispose();
    }
  });

  it("switches to the new renderer device after an app remount", async () => {
    const devices = useMockProductionRenderer();
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: twoPointShadowScene(),
      autoStart: false,
      resize: false,
      renderer: { qualityProfile: "production", backend: "webgl2", allowFallback: false, shaderFailures: "throw" },
      qualityRebuild: { flags: flags(), allowUrlFlags: false }
    });
    try {
      await app.readyStrict({ stage: "first-frame" });
      expect(prd02ShadowBridgeReason(devices[0]!)).toBe("rendered");
      expect((app.lighting as { diagnostics(): { droppedFeatures: readonly string[] } }).diagnostics().droppedFeatures)
        .toContain("shadow.localLight:1");

      app.setScene(scene().add(primitives.box({ name: "no shadows" })));
      await app.readyStrict({ stage: "first-frame" });

      expect(devices).toHaveLength(2);
      expect((app.lighting as { diagnostics(): {
        shadows: readonly unknown[];
        droppedFeatures: readonly string[];
      } }).diagnostics()).toMatchObject({ shadows: [], droppedFeatures: [] });
    } finally {
      app.dispose();
    }
  });
});
