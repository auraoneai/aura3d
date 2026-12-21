/**
 * Typed OpenEXR material textures through the public scene API: `material.pbr({ texture: assets.exr })` and
 * `texture.loadNativeAsset(assets.exr)`. The committed fixture fixtures/formats/exr/pattern-piz-half.exr is fetched
 * (digest checked), decoded to linear half-float RGBA top row first, and bound as u_baseColorMap. Only the device is
 * mocked; app, compiler, material and renderer are real.
 */
import { createHash, webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAuraApp, defineAuraAssets, material, primitives, scene, texture } from "../../../packages/engine/src/public/index";
import type { AuraApp, AuraAssetRef } from "../../../packages/engine/src/agent-api/nodes/types";
import { MockRenderDevice, type DrawCommand } from "../../../packages/rendering/src/RenderDevice";
import { Renderer } from "../../../packages/rendering/src/Renderer";
import { createDefaultShaderLibrary } from "../../../packages/rendering/src/ShaderLibrary";
import { TemporalHistory } from "../../../packages/rendering/src/TemporalHistory";
import { Texture } from "../../../packages/rendering/src/Texture";
import { TextureBinding } from "../../../packages/rendering/src/TextureBinding";
// Load the lazily imported decoder modules during collection so the first case measures the route, not a cold transform.
import "../../../packages/engine/src/agent-api/lazy/assetsBrowserLazy";
import "../../../packages/engine/src/agent-api/lazy/assetsImportersLazy";

const ORIGIN = "https://assets.example.test";
const FIXTURE = new Uint8Array(readFileSync(path.resolve(__dirname, "../../../fixtures/formats/exr/pattern-piz-half.exr")));
const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
function asset(id: string, bytes: Uint8Array, extra: Record<string, unknown> = {}): AuraAssetRef<"texture"> {
  return defineAuraAssets({ map: { type: "texture", format: "exr", url: `${ORIGIN}/${id}`, hash: `sha256-${digest(bytes)}`, ...extra } as never }).map as AuraAssetRef<"texture">;
}
function response(bytes: Uint8Array): Response {
  return new Response(bytes.slice().buffer as ArrayBuffer, { headers: { "content-type": "application/octet-stream" } });
}
const halfToFloat = (h: number): number => {
  const e = (h >> 10) & 31, m = h & 1023, s = h & 0x8000 ? -1 : 1;
  return e === 0 ? s * m * 2 ** -24 : s * (1 + m / 1024) * 2 ** (e - 15);
};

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
    Object.defineProperty(device, "info", { value: { ...device.info, capabilities: [...(device.info.capabilities ?? []), "hdr-render-targets"] } });
    devices.push(device);
    return new Renderer(device, { ...options, shaderLibrary: createDefaultShaderLibrary() }, new TemporalHistory());
  });
  const app = createAuraApp(new FakeCanvas(deviceTextureSize) as unknown as HTMLCanvasElement, {
    scene: initial, autoStart: false, resize: false,
    ...(maxTextureSize === undefined ? {} : { assets: { maxTextureSize } }),
    qualityRebuild: { flags: {
      A3D_QR_COMPILER: true, A3D_QR_LIGHTING: true, A3D_QR_CORE: true, A3D_QR_CORE_GENERATOR: true,
      A3D_QR_MATERIALS: false, A3D_QR_POST: false, A3D_QR_CORE_OUTPUT: false, A3D_QR_VFX: false
    }, allowUrlFlags: false }
  });
  await app.readyStrict({ stage: "first-frame" });
  return { app, device: () => devices[devices.length - 1]! };
}

async function waitStatus(app: AuraApp, nodeName: string, status: "textured" | "fallback", slots: string[] = []) {
  await vi.waitFor(() => expect(app.diagnostics().renderer?.runtime.texturedMaterials).toContainEqual(
    expect.objectContaining({ nodeName, status, pixelBacked: status === "textured", slots: expect.arrayContaining(slots) })
  ), { timeout: 3000 });
}
function draw(app: AuraApp, device: CapturingDevice, name: string): RecordedDraw {
  device.submitted.length = 0;
  app.step(0);
  const matching = device.submitted.filter((entry) => entry.label?.includes(`:${name}`));
  expect(matching.length, `expected a submitted draw for ${name}`).toBeGreaterThan(0);
  return matching[matching.length - 1]!;
}
function submittedTexture(app: AuraApp, device: CapturingDevice, name: string, uniform: string): Texture {
  const result = draw(app, device, name).textures.get(uniform);
  expect(result, `expected a live ${uniform} binding`).toBeInstanceOf(Texture);
  if (!result) throw new Error(`Missing ${uniform} texture`);
  expect(result.disposed).toBe(false);
  return result;
}

beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("createImageBitmap", vi.fn(async () => { throw new Error("EXR must not use bitmap decoding"); }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("typed EXR material textures", { timeout: 20_000 }, () => {
  it("binds the decoded HDR map as linear rgba16f, top row first, then retires it with the app", async () => {
    const fetch = vi.fn(async () => response(FIXTURE));
    vi.stubGlobal("fetch", fetch);
    const { app, device } = await harness(scene().add(primitives.plane({ name: "hdr", material: material.pbr({ texture: asset("hdr", FIXTURE), unlit: true }) })));
    let bound: Texture | undefined;
    try {
      await waitStatus(app, "hdr", "textured", ["baseColor"]);
      bound = submittedTexture(app, device(), "hdr", "u_baseColorMap");
      expect([bound.width, bound.height, bound.format, bound.colorSpace]).toEqual([64, 32, "rgba16f", "linear"]);
      const data = bound.mipLevels[0]!.data as Uint16Array;
      const px = (x: number, y: number) => Array.from(data.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4), halfToFloat);
      // Row 0 is the top (grey wedge): 2^-4 at the left, 2^3 at the right.
      expect(px(0, 0)).toEqual([0.0625, 0.0625, 0.0625, 1]);
      expect(px(63, 0)).toEqual([8, 8, 8, 1]);
      // Bottom half is the 0..16 red/blue ramp.
      expect(px(63, 31)).toEqual([16, 0.25, 0, 1]);
      expect(px(0, 31)).toEqual([0, 0.25, 16, 1]);
      expect(fetch).toHaveBeenCalledOnce();
      expect(createImageBitmap).not.toHaveBeenCalled();
    } finally { await app.disposeAsync(); }
    expect(bound?.disposed).toBe(true);
  });

  it("rejects a digest mismatch and reports a fallback instead of rendering unverified bytes", async () => {
    const tampered = FIXTURE.slice(); tampered[tampered.length - 1] ^= 1;
    vi.stubGlobal("fetch", vi.fn(async () => response(tampered)));
    const { app } = await harness(scene().add(primitives.plane({ name: "bad", material: material.pbr({ texture: asset("bad", FIXTURE) }) })));
    try { await waitStatus(app, "bad", "fallback"); } finally { await app.disposeAsync(); }
  });

  it("texture.loadNativeAsset returns a caller-owned half-float handle and honours the exr level selection", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => response(FIXTURE)));
    const handle = await texture.loadNativeAsset(asset("direct", FIXTURE));
    try {
      expect([handle.texture.format, handle.texture.width, handle.texture.height]).toEqual(["rgba16f", 64, 32]);
    } finally { handle.dispose(); }
    await expect(texture.loadNativeAsset(asset("missing-part", FIXTURE, { exr: { part: 3 } }))).rejects.toThrow(/part/i);
  });
});
