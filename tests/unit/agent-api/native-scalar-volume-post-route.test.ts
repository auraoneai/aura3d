/**
 * A public `createAuraApp` scene with `scalarVolume(assets.scan)` on the WebGL2 HDR route with a single-sample
 * postprocess chain. Before AUDIT row 40 this frame threw SCALAR_VOLUME_OUTPUT_UNSUPPORTED (every default app has a
 * post chain), so no app-level scalar volume ever drew. Only the device and the native volume renderer are mocked:
 * the frame must get through route admission and the opaque-depth copy to the WebGL2 volume host, which then refuses
 * the unregistered mock device.
 */
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { camera, createAuraApp, defineAuraAssets, scalarVolume, scene } from "../../../packages/engine/src/public/index";
import { MockRenderDevice, type DrawCommand, type RenderDevice } from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { TemporalHistory } from "../../../packages/rendering/src/TemporalHistory";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
import { VolumeRenderer, type VolumeRendererOptions } from "../../../packages/rendering/src/volumetrics";
const ORIGIN = "https://assets.example.test";
const renderErrors: { code?: string; message: string }[] = [];
class FakeCanvas {
  width = 64; height = 64; clientWidth = 64; clientHeight = 64;
  style = {}; dataset = {}; parentElement = null;
  constructor(private readonly maxTextureSize?: number) {}
  getBoundingClientRect() { return { width: 64, height: 64, left: 0, top: 0 }; }
  hasAttribute() { return false; }
  getContext(kind: string) {
    return kind === "webgl2" && this.maxTextureSize !== undefined
      ? { getParameter: () => this.maxTextureSize }
      : null;
  }
  addEventListener() {}
  removeEventListener() {}
}

type RecordedDraw = {
  readonly label?: string;
  readonly textures: ReadonlyMap<string, Texture | null>;
  readonly uniforms: DrawCommand["uniforms"];
};
/** Only the device is mocked: public app, scene compiler, material and renderer are real. */
class CapturingDevice extends MockRenderDevice {
  readonly submitted: RecordedDraw[] = [];
  override draw(command: DrawCommand): void {
    const textures = new Map<string, Texture | null>();
    for (const [name, value] of command.uniforms ?? []) {
      if (value instanceof TextureBinding) textures.set(name, value.texture);
    }
    this.submitted.push({ label: command.label, textures, uniforms: command.uniforms });
    super.draw(command);
  }
}

async function harness(initial: ReturnType<typeof scene>, maxTextureSize?: number, deviceTextureSize?: number) {
  vi.stubGlobal("HTMLCanvasElement", FakeCanvas);
  if (deviceTextureSize !== undefined) vi.stubGlobal("WebGL2RenderingContext", { MAX_TEXTURE_SIZE: 0x0d33 });
  vi.stubGlobal("window", { innerWidth: 64, innerHeight: 64, location: { href: `${ORIGIN}/`, search: "" }, addEventListener() {}, removeEventListener() {} });
  const devices: CapturingDevice[] = [];
  vi.spyOn(Renderer, "create").mockImplementation(async (options = {}) => {
    const device = new CapturingDevice();
    Object.defineProperty(device, "kind", { value: "webgl2" });
    Object.defineProperty(device, "generation", { value: 1 });
    const render = Renderer.prototype.render;
    void render;
    Object.defineProperty(device, "info", { value: { ...device.info, capabilities: [...(device.info.capabilities ?? []), "hdr-render-targets"] } });
    devices.push(device);
    const renderer = new Renderer(device, { ...options, shaderLibrary: createDefaultShaderLibrary() }, new TemporalHistory());
    const original = renderer.render.bind(renderer);
    (renderer as { render: unknown }).render = (...args: Parameters<typeof original>) => {
      try { return original(...args); } catch (error) { renderErrors.push(error as { code?: string; message: string }); throw error; }
    };
    return renderer;
  });
  const app = createAuraApp(new FakeCanvas(deviceTextureSize) as unknown as HTMLCanvasElement, {
    scene: initial, autoStart: false, resize: false,
    ...(maxTextureSize === undefined ? {} : { assets: { maxTextureSize } }),
    effects: false
  });
  await app.readiness({ stage: "first-frame" });
  return { app, device: () => devices[devices.length - 1]! };
}

class FakeVolumeRenderer {
  closed = false;
  readonly releases = vi.fn();
  readonly dispose = vi.fn(() => { this.closed = true; });
  constructor(readonly device: RenderDevice, readonly options: VolumeRendererOptions) {}
  draw() {}
  belongsToDevice(device: RenderDevice) { return device === this.device; }
  assertUsableForDevice(device: RenderDevice) { if (device !== this.device || this.closed) throw new Error("volume is unavailable"); }
  acquireFrameLease(device: RenderDevice) {
    this.assertUsableForDevice(device);
    let released = false;
    return {
      assertCurrent: () => { if (released || this.closed) throw new Error("volume frame is stale"); },
      release: () => { if (!released) { released = true; this.releases(); } }
    };
  }
}


const FIXTURE = new Uint8Array(readFileSync(path.resolve(__dirname, "../../../fixtures/formats/nrrd/shells-gzip.nrrd")));
beforeEach(() => { vi.stubGlobal("crypto", webcrypto); renderErrors.length = 0; });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("admits a WebGL2 app frame with a post chain through to the scalar-volume draw", { timeout: 30_000 }, async () => {
  vi.spyOn(VolumeRenderer, "fromDevice").mockImplementation((owner, options) => new FakeVolumeRenderer(owner, options) as unknown as VolumeRenderer);
  vi.spyOn(VolumeRenderer, "whenDeviceRetirementsDrained").mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(FIXTURE.slice().buffer as ArrayBuffer)));
  const assets = defineAuraAssets({ scan: { type: "scalar-volume", format: "nrrd", url: `${ORIGIN}/scan.nrrd`,
    hash: `sha256-${createHash("sha256").update(FIXTURE).digest("hex")}`, metadata: { sourcePath: "public/aura-assets/scan.nrrd" } } });
  const { app } = await harness(scene().add(scalarVolume(assets.scan)).camera(camera.perspective({ position: [0, 0, 3], target: [0, 0, 0] })));
  try {
    await vi.waitFor(() => expect(renderErrors.length).toBeGreaterThan(0), { timeout: 10_000 });
    const codes = renderErrors.map((error) => error.code);
    expect(codes).not.toContain("SCALAR_VOLUME_OUTPUT_UNSUPPORTED");
    expect(renderErrors[0]).toMatchObject({ code: "SCALAR_VOLUME_BACKEND_UNSUPPORTED", message: expect.stringMatching(/registered WebGL2 device/) });
  } finally { await app.disposeAsync(); }
});
