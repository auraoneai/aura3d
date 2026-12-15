import { RenderDeviceError, validateRenderTargetDescriptor } from "@aura3d/rendering";
import type { RenderDevice, RenderTarget, RenderTargetDescriptor, RenderTargetFormatSupport, RenderTargetPixelReadOptions, RenderTargetPixels } from "@aura3d/rendering";

/**
 * Anything that owns a render device: a `Renderer`, or `{ device }`.
 *
 * @example
 * ```ts
 * import { createRenderTarget } from "@aura3d/engine/renderer";
 * import type { Renderer, RenderTargetHost } from "@aura3d/engine/renderer";
 *
 * function scratchTarget(renderer: Renderer) {
 *   const host: RenderTargetHost = renderer; // or { device: renderer.device }
 *   return createRenderTarget(host, { width: 64, height: 64 });
 * }
 * ```
 */
export interface RenderTargetHost {
  readonly device: RenderDevice;
}

/** Descriptor each target was created from, so `resizeRenderTarget` can rebuild it. */
const targetDescriptors = new WeakMap<RenderTarget, { descriptor: RenderTargetDescriptor; device: RenderDevice }>();

/**
 * Describe a target before the renderer exists. Each allocation creates a
 * separate device-owned target. Dispose each target after its last use.
 *
 * @example
 * ```ts
 * import { defineRenderTarget } from "@aura3d/engine/renderer";
 * const mirror = defineRenderTarget({ width: 512, height: 256 });
 * // Once mounted, call mirror.allocate(renderer).
 * ```
 */
export function defineRenderTarget(descriptor: RenderTargetDescriptor): {
  readonly descriptor: RenderTargetDescriptor;
  readonly allocate: (host: RenderTargetHost) => RenderTarget;
} {
  const snapshot = Object.freeze({
    ...descriptor,
    ...(descriptor.colorAttachments ? {
      colorAttachments: Object.freeze(descriptor.colorAttachments.map(attachment => Object.freeze({ ...attachment })))
    } : {})
  });
  validateRenderTargetDescriptor(snapshot);
  return Object.freeze({
    descriptor: snapshot,
    allocate: (host: RenderTargetHost) => createRenderTarget(host, snapshot)
  });
}

/**
 * threejs-parity SH-06: the value-level way to obtain a `RenderTarget` from the
 * curated `@aura3d/engine/renderer` surface (three's `new WebGLRenderTarget`).
 * Pass the target to `renderer.render({ source, camera?, target })` to render
 * offscreen at the target's own size, then sample `target.colorTexture`
 * (for example through `new TextureBinding({ name, texture })` on a
 * `TexturedUnlitMaterial`) as an ordinary material map. The device validates
 * the descriptor; the caller owns the target and must `dispose()` it.
 *
 * @example
 * ```ts
 * import { createRenderTarget, Geometry, TexturedUnlitMaterial } from "@aura3d/engine/renderer";
 * import type { CameraLike, Renderer, RenderSource } from "@aura3d/engine/renderer";
 *
 * function renderMirror(renderer: Renderer, world: RenderSource, mirrorCamera: CameraLike) {
 *   const target = createRenderTarget(renderer, { width: 512, height: 512, format: "rgba8" });
 *   renderer.render({ source: world, camera: mirrorCamera, target });
 *   const surface = { geometry: Geometry.box(), material: new TexturedUnlitMaterial({ texture: target.colorTexture }) };
 *   return { surface, dispose: () => target.dispose() };
 * }
 * ```
 */
export function createRenderTarget(
  host: { readonly device: RenderDevice },
  descriptor: RenderTargetDescriptor
): RenderTarget {
  const snapshot = defineRenderTarget(descriptor).descriptor;
  const target = host.device.createRenderTarget({ label: "engine-render-target", ...snapshot });
  targetDescriptors.set(target, { descriptor: snapshot, device: host.device });
  return target;
}

/**
 * What the device can do with one colour format as a render-target attachment:
 * whether it is renderable, the extension or feature it lacks when it is not,
 * the largest multisample count, and whether it can be filtered and blended.
 * Ask before creating a target to choose a format without catching an error.
 *
 * @example
 * ```ts
 * import { createRenderTarget, getRenderTargetFormatSupport } from "@aura3d/engine/renderer";
 * import type { Renderer } from "@aura3d/engine/renderer";
 *
 * function velocityTarget(renderer: Renderer, width: number, height: number) {
 *   const support = getRenderTargetFormatSupport(renderer, "rg16f");
 *   return createRenderTarget(renderer, { width, height, format: support.renderable ? "rg16f" : "rgba8", depth: false });
 * }
 * ```
 */
export function getRenderTargetFormatSupport(host: RenderTargetHost, format: string): RenderTargetFormatSupport {
  const query = host.device.getRenderTargetFormatSupport;
  if (!query) {
    // A device without the query (a test double) renders into the three formats every device has always accepted.
    const renderable = format === "rgba8" || format === "rgba16f" || format === "rgba32f";
    return { format, renderable, maxSamples: 1, filterable: format !== "rgba32f" && renderable, blendable: renderable };
  }
  return query.call(host.device, format);
}

/**
 * Read one colour attachment back in its own number type, without changing
 * the active target and without blocking the frame. Four channels per pixel,
 * rows bottom-to-top: `Uint8Array` for 8-bit normalized formats (sRGB targets
 * return the encoded bytes), `Float32Array` for float and 10-bit formats,
 * `Uint32Array` / `Int32Array` with exact values for integer formats. Channels
 * a format does not store read as 0, and alpha as 1 (255 for 8-bit formats).
 * Works on WebGL2 and WebGPU. (three's `readRenderTargetPixelsAsync`.)
 *
 * @example
 * ```ts
 * import { createRenderTarget, readRenderTargetPixels } from "@aura3d/engine/renderer";
 * import type { Renderer, RenderSource } from "@aura3d/engine/renderer";
 *
 * async function pickObjectId(renderer: Renderer, idScene: RenderSource, x: number, y: number): Promise<number> {
 *   const ids = createRenderTarget(renderer, { width: 256, height: 256, format: "r32ui" });
 *   try {
 *     renderer.render({ source: idScene, target: ids });
 *     const pixel = await readRenderTargetPixels(renderer, ids, { x, y, width: 1, height: 1 });
 *     return pixel[0]!; // the exact integer the fragment shader wrote
 *   } finally {
 *     ids.dispose();
 *   }
 * }
 * ```
 */
export function readRenderTargetPixels(
  host: RenderTargetHost,
  target: RenderTarget,
  options: Omit<RenderTargetPixelReadOptions, "target"> = {}
): Promise<RenderTargetPixels> {
  const read = host.device.readRenderTargetPixels;
  if (!read) return Promise.reject(new RenderDeviceError("This render device has no typed render-target readback", "RENDER_TARGET_READBACK_UNSUPPORTED", { backend: host.device.kind }));
  return read.call(host.device, { ...options, target });
}

/**
 * Blocking form of {@link readRenderTargetPixels} (three's
 * `readRenderTargetPixels`). WebGL2 only: WebGPU has no blocking readback, so
 * this throws a `RenderDeviceError` with code
 * `"RENDER_TARGET_SYNC_READBACK_UNSUPPORTED"` there. Prefer the asynchronous
 * form in a frame loop: a blocking read stalls until the GPU has finished.
 *
 * @example
 * ```ts
 * import { createRenderTarget, readRenderTargetPixelsSync } from "@aura3d/engine/renderer";
 * import type { Renderer, RenderSource } from "@aura3d/engine/renderer";
 *
 * function brightestValue(renderer: Renderer, scene: RenderSource): number {
 *   const hdr = createRenderTarget(renderer, { width: 64, height: 64, format: "rgba16f" });
 *   try {
 *     renderer.render({ source: scene, target: hdr });
 *     const pixels = readRenderTargetPixelsSync(renderer, hdr); // Float32Array, values above 1 kept
 *     let brightest = 0;
 *     for (const value of pixels) brightest = Math.max(brightest, value);
 *     return brightest;
 *   } finally {
 *     hdr.dispose();
 *   }
 * }
 * ```
 */
export function readRenderTargetPixelsSync(
  host: RenderTargetHost,
  target: RenderTarget,
  options: Omit<RenderTargetPixelReadOptions, "target" | "signal"> = {}
): RenderTargetPixels {
  const read = host.device.readRenderTargetPixelsSync;
  if (!read) {
    throw new RenderDeviceError("Blocking render-target readback needs the WebGL2 back end; use readRenderTargetPixels", "RENDER_TARGET_SYNC_READBACK_UNSUPPORTED", { backend: host.device.kind });
  }
  return read.call(host.device, { ...options, target });
}

/**
 * Resize a render target (three's `renderTarget.setSize`). GPU storage has a
 * fixed size, so this allocates a new target from the descriptor the old one
 * was created with, disposes the old one and returns the new one: keep the
 * returned handle and re-bind `colorTexture` wherever the old one was sampled.
 * For arrays and volumes, pass an optional fifth argument to change the slice count.
 * Reacquire slices from the returned layerTargets. The contents are not copied. A target that already has the requested size
 * is returned unchanged. Only targets made by `createRenderTarget` qualify.
 *
 * @example
 * ```ts
 * import { createRenderTarget, resizeRenderTarget } from "@aura3d/engine/renderer";
 * import type { Renderer } from "@aura3d/engine/renderer";
 *
 * function trackCanvasSize(renderer: Renderer, canvas: HTMLCanvasElement) {
 *   let mirror = createRenderTarget(renderer, { width: canvas.width, height: canvas.height, format: "rgba16f", depth: "texture" });
 *   new ResizeObserver(() => {
 *     mirror = resizeRenderTarget(renderer, mirror, canvas.width, canvas.height);
 *   }).observe(canvas);
 *   return () => mirror;
 * }
 * ```
 */
export function resizeRenderTarget(host: RenderTargetHost, target: RenderTarget, width: number, height: number, layers?: number): RenderTarget {
  const allocation = targetDescriptors.get(target);
  if (!allocation || allocation.device !== host.device) {
    throw new RenderDeviceError("resizeRenderTarget needs a target made by createRenderTarget", "INVALID_RENDER_TARGET", { targetId: target.id });
  }
  if (target.disposed) throw new RenderDeviceError("Cannot resize a disposed render target", "DISPOSED_RESOURCE", { targetId: target.id });
  const { descriptor } = allocation;
  if (target.width === width && target.height === height && (layers === undefined || layers === descriptor.layers)) return target;
  const active = host.device.getRenderTarget?.();
  const activeLayer = active ? target.layerTargets?.indexOf(active) ?? -1 : -1;
  if (activeLayer >= (layers ?? Infinity)) {
    throw new RenderDeviceError("Cannot remove the active render-target slice", "INVALID_RENDER_ATTACHMENT");
  }
  // Allocate first: a failed allocation leaves the caller's target intact.
  const next = createRenderTarget(host, { ...descriptor, width, height, ...(layers === undefined ? {} : { layers }) });
  try {
    if (active === target) host.device.setRenderTarget(next);
    else if (activeLayer >= 0) host.device.setRenderTarget(next.layerTargets![activeLayer]!);
    target.dispose();
  } catch (error) {
    try {
      if (active === target || activeLayer >= 0) host.device.setRenderTarget(target.disposed ? null : active!);
    } finally {
      next.dispose();
    }
    throw error;
  }
  return next;
}
