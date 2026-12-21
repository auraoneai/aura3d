/**
 * Row 41: `scene().transparencyMode("weighted")` through `createAuraApp` takes
 * the weighted OIT path in an ordinary lit scene (sun with shadows, default
 * flags) and reports the outcome in `app.diagnostics().transparency`.
 * Mock-device evidence; browser pixels are the formats-verify `oit` cases.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { camera, createAuraApp, lights, material, primitives, scene } from "../../../packages/engine/src/public/index";
import { MockRenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";

class FakeCanvas {
  width = 200; height = 100; clientWidth = 200; clientHeight = 100;
  style: Record<string, string> = {}; dataset: Record<string, string> = {}; parentElement = null;
  getBoundingClientRect() { return { width: 200, height: 100, left: 0, top: 0 }; }
  hasAttribute() { return false; }
  getContext() { return null; }
  addEventListener() {}
  removeEventListener() {}
}

function mockWebGL2(floatBlend = true) {
  vi.stubGlobal("HTMLCanvasElement", FakeCanvas);
  vi.stubGlobal("window", { innerWidth: 200, innerHeight: 100, location: { href: "http://localhost/", search: "" }, addEventListener() {}, removeEventListener() {} });
  const renderers: Renderer[] = [];
  const create = Renderer.create.bind(Renderer);
  vi.spyOn(Renderer, "create").mockImplementation(async (options) => {
    const renderer = await create({ ...options, backend: "mock", requiredFeatures: [] });
    const device = renderer.device as MockRenderDevice;
    Object.defineProperty(device, "kind", { value: "webgl2" });
    Object.defineProperty(device, "info", { value: { ...device.info,
      capabilities: [...(device.info.capabilities ?? []), "hdr-render-targets", ...(floatBlend ? ["float-blending"] : [])] } });
    renderers.push(renderer);
    return renderer;
  });
  return renderers;
}

const glass = (color: string) => material.pbr({ color, opacity: 0.5, roughness: 0.3 } as never);
function litScene() {
  return scene().transparencyMode("weighted")
    .add(lights.sun({ elevationDeg: 40, azimuthDeg: 30, intensity: 2 }))
    .add(primitives.plane({ name: "ground", size: [10, 1, 10], material: material.pbr({ color: "#888888" }) }))
    .add(primitives.box({ name: "red", position: [0, 1, 0], material: glass("#ff2020") }))
    .add(primitives.box({ name: "blue", position: [0.5, 1, 0.3], material: glass("#2040ff") }))
    .camera(camera.perspective({ position: [0, 2, 5], target: [0, 1, 0] }));
}
const appOptions = { autoStart: false, resize: false, qualityRebuild: { flags: { A3D_QR_POST: false, A3D_QR_CORE_OUTPUT: false } } } as never;

async function settle(app: ReturnType<typeof createAuraApp>, renderer: () => Renderer | undefined) {
  await app.ready();
  for (let i = 0; i < 12 && renderer()?.transparencyDiagnostics?.mode !== "weighted"; i++) app.step(1 / 60);
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("weighted transparency through createAuraApp", () => {
  it("runs the weighted phases for lit transparent boxes under a shadow-casting sun", async () => {
    const renderers = mockWebGL2();
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, { scene: litScene(), ...(appOptions as object) } as never);
    try {
      await settle(app, () => renderers[0]);
      expect(renderers[0]!.transparencyDiagnostics).toEqual({ mode: "weighted" });
      expect(app.diagnostics().transparency).toEqual({ requested: "weighted", mode: "weighted" });
      const device = renderers[0]!.device as MockRenderDevice;
      device.drawCommands.length = 0;
      app.step(1 / 60);
      const labels = device.drawCommands.map((command) => command.label);
      expect(labels).toContain("weighted-transparency-composite");
      const weighted = device.drawCommands.filter((command) => command.uniforms?.has?.("u_a3dOpaqueDepth"));
      expect(weighted.length).toBe(4); // two boxes x (accumulation, revealage)
    } finally { app.dispose(); }
  });

  it("surfaces a visible sorted fallback code when float blending is missing", async () => {
    const renderers = mockWebGL2(false);
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, { scene: litScene(), ...(appOptions as object) } as never);
    try {
      await settle(app, () => renderers[0]);
      expect(app.diagnostics().transparency).toMatchObject({ requested: "weighted", mode: "sorted", code: "WEIGHTED_TRANSPARENCY_FLOAT_BLEND_UNSUPPORTED" });
    } finally { app.dispose(); }
  });

  it("reports nothing for scenes that keep the default sorted mode", async () => {
    const renderers = mockWebGL2();
    const app = createAuraApp(new FakeCanvas() as unknown as HTMLCanvasElement, {
      scene: scene().add(primitives.box({ material: glass("#ff0000") })), ...(appOptions as object) } as never);
    try {
      await app.ready(); app.step(1 / 60);
      expect(renderers[0]!.transparencyDiagnostics).toBeNull();
      expect(app.diagnostics().transparency ?? null).toBeNull();
    } finally { app.dispose(); }
  });
});
