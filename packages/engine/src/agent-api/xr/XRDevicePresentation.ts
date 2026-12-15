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
    prepare?: (view: A3DXRViewLike, viewport: A3DXRViewportLike) => void,
    isCurrent?: () => boolean): number;
  dispose(): void;
}

interface Device extends AuraXRDeviceBridge {
  readonly xrGLContext?: WebGL2RenderingContext & { makeXRCompatible?(): Promise<void> };
  withXRMultiview?(transform: readonly number[], draw: () => void, rightVP: readonly number[]): boolean;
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

function validViewport(viewport: A3DXRViewportLike | null | undefined, w: number, h: number): boolean {
  if (!viewport) return false;
  const { x, y, width, height } = viewport;
  return [x, y, width, height, w, h].every(Number.isSafeInteger) &&
    x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= w && y + height <= h;
}

function validateGLImage(image: SubImage, index: number): void {
  if (!image.colorTexture || !validViewport(image.viewport, image.textureWidth!, image.textureHeight!)) {
    throw new Error("Invalid WebGL XR projection texture or viewport");
  }
  if (!image.depthStencilTexture) throw new Error("Missing XR projection depth array");
  const slice = image.imageIndex ?? index;
  if (!Number.isSafeInteger(slice) || slice < 0) throw new Error("Invalid WebGL XR projection array slice");
}

/** Validate the entire pair before submitting either eye. The compositor may
 * allocate separate 2D textures or slices in one shared texture array. */
function gpuEye(image: SubImage, index: number, format: string) {
  const texture = image.colorTexture as {
    width: number; height: number; depthOrArrayLayers?: number; format?: string;
    createView(descriptor: unknown): unknown;
  } | null | undefined;
  if (!texture || typeof texture.createView !== "function") {
    throw new Error("Invalid WebGPU XR projection texture or viewport");
  }
  const w = texture.width ?? image.textureWidth!, h = texture.height ?? image.textureHeight!;
  if (!validViewport(image.viewport, w, h) ||
      (texture.format !== undefined && texture.format !== format)) {
    throw new Error("Invalid WebGPU XR projection texture or viewport");
  }
  const descriptor = image.getViewDescriptor?.() ?? {
    dimension: "2d", baseArrayLayer: image.imageIndex ?? (texture.depthOrArrayLayers === 1 ? 0 : index), arrayLayerCount: 1
  };
  const { baseArrayLayer = 0, arrayLayerCount = 1 } = descriptor as { baseArrayLayer?: number; arrayLayerCount?: number };
  if (!Number.isSafeInteger(baseArrayLayer) || baseArrayLayer < 0 || arrayLayerCount !== 1 ||
      (texture.depthOrArrayLayers !== undefined && baseArrayLayer >= texture.depthOrArrayLayers)) {
    throw new Error("Invalid WebGPU XR projection array slice");
  }
  return { view: texture.createView(descriptor), width: w, height: h };
}

function multiviewExtension(gl: WebGL2RenderingContext) {
  const extension = gl.getExtension("OVR_multiview2");
  if (!extension || typeof extension.framebufferTextureMultiviewOVR !== "function") return null;
  if (typeof extension.MAX_VIEWS_OVR === "number" && !(gl.getParameter(extension.MAX_VIEWS_OVR) >= 2)) return null;
  return extension;
}

function rightFromLeft(left: readonly number[], right: readonly number[]): readonly number[] | null {
  try {
    const transform = new Matrix4(right as Matrix4["elements"]).multiply(new Matrix4(left as Matrix4["elements"]).inverse());
    return transform.elements.every(Number.isFinite) ? transform.elements : null;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

export function canOpenXRDevicePresentation(device: Device, preferred: Kind): boolean {
  if (device.disposed || device.contextLost || !device.setViewport || !device.resetViewport) return false;
  if (preferred === "webgpu") return !!(typeof native.XRGPUBinding === "function" && device.withXRView && device.nativeGpuDevice && device.xrColorFormat);
  return !!(typeof native.XRWebGLBinding === "function" && device.withXRMultiview && device.setExternalFramebuffer &&
    device.xrGLContext && multiviewExtension(device.xrGLContext));
}

export async function openXRDevicePresentation(
  device: Device, session: A3DXRSessionLike, preferred: Kind, init: AuraXRSessionInit
): Promise<XRDevicePresentation | null> {
  const gpu = preferred === "webgpu";
  if (!session.updateRenderState || !canOpenXRDevicePresentation(device, preferred)) return null;
  if (session.enabledFeatures && !Array.from(session.enabledFeatures).includes(gpu ? "webgpu" : "layers")) return null;
  const gl = gpu ? undefined : device.xrGLContext;
  if (gl) await gl.makeXRCompatible?.();
  if (device.contextLost || device.disposed || (gl && (gl.isContextLost() || !multiviewExtension(gl)))) return null;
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
    draw(views, render, options = init, prepare, isCurrent) {
      const alive = () => !closed && !device.contextLost && !device.disposed && !gl?.isContextLost() && (isCurrent ? isCurrent() : true);
      if (!views.length || !alive()) return 0;
      const images = views.map(view => binding.getViewSubImage(layer, view));
      if (gl) images.forEach(validateGLImage);
      const targets = gpu ? images.map((image, i) => gpuEye(image, i, device.xrColorFormat!)) : undefined;
      images.forEach((image, i) => prepare?.(views[i]!, image.viewport));
      if (!alive()) return 0;
      const drawEye = (i: number) => {
        const image = images[i]!;
        const { x, y, width, height } = image.viewport;
        const target = targets?.[i];
        const paint = () => {
          device.setViewport!(x, target ? target.height - y - height : y, width, height, { persistent: true });
          try { render(views[i]!, image.viewport); }
          finally { device.resetViewport!(); }
        };
        if (target) device.withXRView!(target.view, target.width, target.height, paint);
        else paint();
      };
      if (!gl) {
        let drawn = 0;
        for (; alive() && drawn < views.length; ++drawn) drawEye(drawn);
        return drawn;
      }

      // Extensions may change when makeXRCompatible or a context restore replaces the device.
      const ext = multiviewExtension(gl);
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
        bind(gl.DEPTH_ATTACHMENT, image.depthStencilTexture!);
        return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      };
      try {
        const [left, right] = images;
        if (ext && images.length === 2 && left && right && !init.depthSensing && !options.depthSensing &&
            views[0]!.eye === "left" && views[1]!.eye === "right" &&
            left.textureWidth === right.textureWidth && left.textureHeight === right.textureHeight &&
            options.eyeMasks?.left === options.eyeMasks?.right &&
            left.colorTexture === right.colorTexture && left.depthStencilTexture === right.depthStencilTexture &&
            (right.imageIndex ?? 1) === (left.imageIndex ?? 0) + 1 &&
            (["x", "y", "width", "height"] as const).every(key => left.viewport[key] === right.viewport[key])) {
          const a = resolveXRView(views[0]!, left.viewport, options.origin);
          const b = resolveXRView(views[1]!, right.viewport, options.origin);
          const transform = a && b && rightFromLeft(a.viewProjectionMatrix, b.viewProjectionMatrix);
          if (transform && b && attach(0, true) &&
              device.withXRMultiview!(transform, () => drawEye(0), b.viewProjectionMatrix)) return 2;
        }
        let drawn = 0;
        for (; alive() && drawn < views.length; ++drawn) {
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
