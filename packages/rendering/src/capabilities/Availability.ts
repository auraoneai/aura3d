// r187 parity (s11): stand-alone "can this page render at all" checks, with a ready-made message element.
//
// They need no renderer and no canvas of the caller's: a page can ask before it builds anything, and show the
// message instead of a blank canvas. A context is only ever created through the device owner's lookup.

import { createRenderDevice } from "../RenderBackend";

type ContextLookup = (canvas: HTMLCanvasElement | OffscreenCanvas | undefined, kind: "webgl2" | "webgpu") => unknown;
const LOOKUP = Symbol.for("@aura3d/rendering/canvas-context-lookup/v1");

function scratchCanvas(): HTMLCanvasElement | OffscreenCanvas | undefined {
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    return canvas;
  }
  const offscreen = (globalThis as { OffscreenCanvas?: typeof OffscreenCanvas }).OffscreenCanvas;
  return offscreen ? new offscreen(1, 1) : undefined;
}

/**
 * True when this environment can create a WebGL2 context (three's
 * `WebGL.isWebGL2Available()`). It creates a 1 x 1 scratch canvas, asks for a
 * context and releases it; it needs no renderer. False in an environment with
 * no DOM and no `OffscreenCanvas`.
 *
 * @example
 * ```ts
 * import { isWebGL2Available, getWebGL2ErrorMessage } from "@aura3d/engine/renderer";
 *
 * if (!isWebGL2Available()) document.body.append(getWebGL2ErrorMessage());
 * ```
 */
export function isWebGL2Available(): boolean {
  try {
    const canvas = scratchCanvas();
    if (!canvas) return false;
    const lookup = (createRenderDevice as unknown as Record<symbol, ContextLookup | undefined>)[LOOKUP];
    const context = lookup?.(canvas, "webgl2") as { getExtension?(name: string): { loseContext?(): void } | null } | null | undefined;
    if (!context) return false;
    // Browsers cap the number of live contexts per page; hand this one back at once.
    try { context.getExtension?.("WEBGL_lose_context")?.loseContext?.(); } catch { /* releasing is best effort */ }
    return true;
  } catch {
    return false;
  }
}

/**
 * True when this environment exposes the WebGPU API (`navigator.gpu`), as
 * three's `WebGPU.isAvailable()`. An API that is present can still return no
 * adapter (blocked GPU, unsupported driver): {@link requestWebGPUAvailability}
 * answers that.
 *
 * @example
 * ```ts
 * import { isWebGPUAvailable, getWebGPUErrorMessage } from "@aura3d/engine/renderer";
 *
 * if (!isWebGPUAvailable()) document.body.append(getWebGPUErrorMessage());
 * ```
 */
export function isWebGPUAvailable(): boolean {
  return typeof navigator !== "undefined" && (navigator as { gpu?: unknown }).gpu !== undefined && (navigator as { gpu?: unknown }).gpu !== null;
}

/**
 * Resolve to true when the browser returns an adapter. This does not request a
 * device or check a renderer's required features, limits or canvas readiness.
 *
 * @example
 * ```ts
 * import { requestWebGPUAvailability } from "@aura3d/engine/renderer";
 *
 * async function preferredBackend(): Promise<"webgpu" | "webgl2"> {
 *   return (await requestWebGPUAvailability()) ? "webgpu" : "webgl2";
 * }
 * ```
 */
export async function requestWebGPUAvailability(): Promise<boolean> {
  if (!isWebGPUAvailable()) return false;
  try {
    const gpu = (navigator as unknown as { gpu: { requestAdapter(): Promise<unknown> } }).gpu;
    return (await gpu.requestAdapter()) != null;
  } catch {
    return false;
  }
}

function messageElement(id: string, text: string, linkText: string, href: string): HTMLElement {
  if (typeof document === "undefined") throw new Error("A message element needs a DOM; use the text of the message instead");
  const element = document.createElement("div");
  element.id = id;
  element.setAttribute("role", "alert");
  Object.assign(element.style, {
    fontFamily: "system-ui, sans-serif", fontSize: "14px", lineHeight: "1.5", textAlign: "center", color: "#1a1a1a", background: "#ffffff",
    padding: "1.5em", width: "400px", maxWidth: "calc(100% - 2em)", margin: "5em auto 0", boxSizing: "border-box"
  });
  element.append(document.createTextNode(`${text} `));
  const link = document.createElement("a");
  link.href = href;
  link.textContent = linkText;
  Object.assign(link.style, { color: "#0b57d0" });
  element.append(link, document.createTextNode("."));
  return element;
}

/**
 * Text of the WebGL2 message: one sentence for the case where the API is missing, another where it is blocked.
 *
 * @example
 * ```ts
 * import { WEBGL2_ERROR_TEXT, isWebGL2Available } from "@aura3d/engine/renderer";
 *
 * if (!isWebGL2Available()) console.error(WEBGL2_ERROR_TEXT); // for a console or a custom dialog
 * ```
 */
export const WEBGL2_ERROR_TEXT = "This page needs WebGL 2 to draw 3D graphics, and this browser or graphics driver does not provide it. Updating the browser or the graphics driver usually fixes this";
/**
 * Text of the WebGPU message.
 *
 * @example
 * ```ts
 * import { WEBGPU_ERROR_TEXT, isWebGPUAvailable } from "@aura3d/engine/renderer";
 *
 * if (!isWebGPUAvailable()) console.error(WEBGPU_ERROR_TEXT); // for a console or a custom dialog
 * ```
 */
export const WEBGPU_ERROR_TEXT = "This page needs WebGPU to draw 3D graphics, and this browser or device does not provide it. A current version of Chrome, Edge, Safari or Firefox on a supported device does";

/**
 * A ready-made element that tells the visitor WebGL 2 is missing, with a link
 * that explains how to get it (three's `WebGL.getWebGL2ErrorMessage()`).
 * Append it where the canvas would have been. Needs a DOM.
 *
 * @example
 * ```ts
 * import { getWebGL2ErrorMessage, isWebGL2Available } from "@aura3d/engine/renderer";
 *
 * const stage = document.querySelector("#stage")!;
 * if (!isWebGL2Available()) stage.replaceChildren(getWebGL2ErrorMessage());
 * ```
 */
export function getWebGL2ErrorMessage(): HTMLElement {
  return messageElement("aura3d-webgl2-message", WEBGL2_ERROR_TEXT, "How to enable WebGL 2", "https://get.webgl.org/webgl2/");
}

/**
 * A ready-made element that tells the visitor WebGPU is missing, with a link
 * to the list of browsers that support it (three's `WebGPU.getErrorMessage()`).
 * Needs a DOM.
 *
 * @example
 * ```ts
 * import { getWebGPUErrorMessage, requestWebGPUAvailability } from "@aura3d/engine/renderer";
 *
 * async function guard(stage: HTMLElement): Promise<boolean> {
 *   if (await requestWebGPUAvailability()) return true;
 *   stage.replaceChildren(getWebGPUErrorMessage());
 *   return false;
 * }
 * ```
 */
export function getWebGPUErrorMessage(): HTMLElement {
  return messageElement("aura3d-webgpu-message", WEBGPU_ERROR_TEXT, "Browsers that support WebGPU", "https://developer.mozilla.org/docs/Web/API/WebGPU_API#browser_compatibility");
}
