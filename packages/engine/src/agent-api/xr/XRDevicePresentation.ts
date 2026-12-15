import { Matrix4 } from "@aura3d/math";
import type { A3DXRSessionLike, A3DXRViewLike, A3DXRViewportLike } from "@aura3d/input";
import type { AuraXRDeviceBridge, AuraXRSessionInit } from "./types.js";
import type { XRLayerBinding } from "./XRCompositionLayers.js";
import { resolveXRView } from "./xrViewOverride.js";

type Kind = "webgl-multiview" | "webgpu";
type Layer = { fixedFoveation?: number | null; destroy?(): void };
type Render = (view: A3DXRViewLike, viewport: A3DXRViewportLike) => void;

export interface XRDevicePresentation {
  readonly kind: Kind;
  readonly layer: Layer;
  readonly binding: XRLayerBinding;
  draw(views: readonly A3DXRViewLike[], render: Render, options?: AuraXRSessionInit,
    prepare?: (view: A3DXRViewLike, viewport: A3DXRViewportLike) => void): number;
  dispose(): void;
}

interface Device extends AuraXRDeviceBridge {
  readonly xrGLContext?: WebGL2RenderingContext & { makeXRCompatible?(): Promise<void> };
  readonly nativeGpuDevice?: unknown;
  readonly xrColorFormat?: string;
  withXRView?(view: unknown, width: number, height: number, draw: () => void): void;
  withXRMultiview?(transform: readonly number[], draw: () => void): boolean;
}
interface SubImage {
  viewport: A3DXRViewportLike;
  colorTexture: unknown;
  depthStencilTexture?: WebGLTexture;
  textureWidth?: number;
  textureHeight?: number;
  imageIndex?: number;
  getViewDescriptor?(): unknown;
}
interface Binding extends XRLayerBinding {
  createProjectionLayer(init: object): Layer;
  getViewSubImage(layer: Layer, view: A3DXRViewLike): SubImage;
}
type Constructor = new (session: A3DXRSessionLike, context: unknown) => Binding;
const native = globalThis as { XRGPUBinding?: Constructor; XRWebGLBinding?: Constructor };

export function canOpenXRDevicePresentation(device: Device, preferred: Kind): boolean {
  if (!device.setViewport || !device.resetViewport) return false;
  if (preferred === "webgpu") return !!(native.XRGPUBinding && device.withXRView && device.nativeGpuDevice && device.xrColorFormat);
  return !!(native.XRWebGLBinding && device.withXRMultiview && device.setExternalFramebuffer &&
    device.xrGLContext?.getExtension("OVR_multiview2"));
}

export async function openXRDevicePresentation(
  device: Device, session: A3DXRSessionLike, preferred: Kind, init: AuraXRSessionInit
): Promise<XRDevicePresentation | null> {
  const gpu = preferred === "webgpu";
  if (!session.updateRenderState || !canOpenXRDevicePresentation(device, preferred)) return null;
  if (session.enabledFeatures && !Array.from(session.enabledFeatures).includes(gpu ? "webgpu" : "layers")) return null;
  const gl = gpu ? undefined : device.xrGLContext;
  if (gl) await gl.makeXRCompatible?.();
  const ext = gl?.getExtension("OVR_multiview2");
  const Binding = (gpu ? native.XRGPUBinding : native.XRWebGLBinding)!;
  const binding = new Binding(session, gl ?? device.nativeGpuDevice);
  const layer = binding.createProjectionLayer({
    scaleFactor: init.framebufferScaleFactor ?? 1,
    ...(gl ? { textureType: "texture-array", depthFormat: gl.DEPTH_COMPONENT24 } : { colorFormat: device.xrColorFormat })
  });
  let closed = false;
  try { await session.updateRenderState({ layers: [layer] }); }
  catch (error) { layer.destroy?.(); throw error; }

  return {
    kind: preferred, layer, binding,
    dispose() {
      if (closed) return;
      closed = true;
      layer.destroy?.();
    },
    draw(views, render, options = init, prepare) {
      if (closed || !views.length || gl?.isContextLost()) return 0;
      const images = views.map(view => binding.getViewSubImage(layer, view));
      images.forEach((image, i) => prepare?.(views[i]!, image.viewport));
      const drawEye = (i: number) => {
        const image = images[i]!;
        const { x, y, width, height } = image.viewport;
        const texture = image.colorTexture as { width: number; height: number; createView(descriptor: unknown): unknown };
        const w = image.textureWidth ?? texture.width;
        const h = image.textureHeight ?? texture.height;
        const paint = () => {
          device.setViewport!(x, gpu ? h - y - height : y, width, height, { persistent: true });
          try { render(views[i]!, image.viewport); }
          finally { device.resetViewport!(); }
        };
        if (gl) paint();
        else {
          const descriptor = image.getViewDescriptor?.() ?? {
            dimension: "2d", baseArrayLayer: image.imageIndex ?? i, arrayLayerCount: 1
          };
          device.withXRView!(texture.createView(descriptor), w, h, paint);
        }
      };
      if (!gl) {
        let drawn = 0;
        for (; !closed && drawn < views.length; ++drawn) drawEye(drawn);
        return drawn;
      }

      // A per-frame framebuffer prevents retaining borrowed attachment names after submission.
      const framebuffer = gl.createFramebuffer();
      if (!framebuffer) throw new Error("XR framebuffer allocation failed");
      const attach = (i: number, both: boolean) => {
        const image = images[i]!;
        device.setExternalFramebuffer!(framebuffer, image.textureWidth!, image.textureHeight!);
        const bind = (point: number, texture: WebGLTexture) => {
          const index = image.imageIndex ?? i;
          if (both) ext!.framebufferTextureMultiviewOVR(gl.FRAMEBUFFER, point, texture, 0, index, 2);
          else gl.framebufferTextureLayer(gl.FRAMEBUFFER, point, texture, 0, index);
        };
        bind(gl.COLOR_ATTACHMENT0, image.colorTexture as WebGLTexture);
        if (!image.depthStencilTexture) throw new Error("Missing XR projection depth array");
        bind(gl.DEPTH_ATTACHMENT, image.depthStencilTexture);
        return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      };
      try {
        const [left, right] = images;
        if (ext && images.length === 2 && left && right && !init.depthSensing &&
            options.eyeMasks?.left === options.eyeMasks?.right &&
            left.colorTexture === right.colorTexture && left.depthStencilTexture === right.depthStencilTexture &&
            (right.imageIndex ?? 1) === (left.imageIndex ?? 0) + 1 &&
            (["x", "y", "width", "height"] as const).every(key => left.viewport[key] === right.viewport[key])) {
          const a = resolveXRView(views[0]!, left.viewport, options.origin);
          const b = resolveXRView(views[1]!, right.viewport, options.origin);
          if (a && b && attach(0, true)) {
            const transform = new Matrix4(b.viewProjectionMatrix as Matrix4["elements"])
              .multiply(new Matrix4(a.viewProjectionMatrix as Matrix4["elements"]).inverse());
            if (device.withXRMultiview!(transform.elements, () => drawEye(0))) return 2;
          }
        }
        let drawn = 0;
        for (; !closed && drawn < views.length; ++drawn) {
          if (!attach(drawn, false)) throw new Error("Incomplete XR projection framebuffer");
          drawEye(drawn);
        }
        return drawn;
      } finally {
        try { device.setExternalFramebuffer!(null, 0, 0); }
        finally { gl.deleteFramebuffer(framebuffer); }
      }
    }
  };
}
