import type { Page } from "@playwright/test";
import { hardwareIssues } from "./r187-route-roster";

/** Observe the page's WebGL device where possible. An adapter probe alone cannot prove the draw backend. */
export async function readR187Device(page: Page) {
  const live = await page.evaluate(async () => {
    const canvas = Array.from(document.querySelectorAll("canvas")).filter((c) => c.clientWidth && c.clientHeight)
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    let surface: WebGL2RenderingContext | null = null;
    try { surface = canvas?.getContext("webgl2") ?? null; } catch { /* transferred OffscreenCanvas */ }
    const gl = surface ?? document.createElement("canvas").getContext("webgl2");
    const dbg = gl?.getExtension("WEBGL_debug_renderer_info");
    const renderer = String(gl?.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "unavailable");
    const vendor = String(gl?.getParameter(dbg ? dbg.UNMASKED_VENDOR_WEBGL : gl.VENDOR) ?? "unavailable");
    const webgl2 = gl && {
      source: surface ? "surface" : "probe",
      version: String(gl.getParameter(gl.VERSION)), maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE) as number,
      maxColorAttachments: gl.getParameter(gl.MAX_COLOR_ATTACHMENTS) as number, extensions: gl.getSupportedExtensions()
    };
    if (!surface) gl?.getExtension("WEBGL_lose_context")?.loseContext();
    type Adapter = {
      info?: { vendor: string; architecture: string; device: string; description: string; isFallbackAdapter?: boolean };
      isFallbackAdapter?: boolean;
      features: Iterable<string>;
    };
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<Adapter | null> } }).gpu;
    let adapter: Adapter | null = null;
    let unavailable = gpu ? "no adapter" : "navigator.gpu unavailable";
    try { adapter = await gpu?.requestAdapter() ?? null; } catch (error) { unavailable = String(error); }
    const webgpu = adapter ? {
      available: true, vendor: adapter.info?.vendor, architecture: adapter.info?.architecture, device: adapter.info?.device,
      description: adapter.info?.description, fallback: adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter ?? null,
      features: [...adapter.features].sort()
    } : { available: false, reason: unavailable };
    return { renderer, vendor, webgl2, webgpu, ua: navigator.userAgent, hardwareConcurrency: navigator.hardwareConcurrency,
      platform: navigator.platform, viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio } };
  });
  const device = {
    ...live,
    cell: process.env.R187_CELL ?? "unknown", device: process.env.R187_DEVICE ?? "unknown",
    driver: process.env.R187_DRIVER ?? "unknown", os: process.env.R187_OS ?? "unknown",
    thermalState: process.env.R187_THERMAL_STATE ?? "unknown",
    browserVersion: page.context().browser()?.version() ?? "unknown",
    software: /swiftshader|llvmpipe|lavapipe|softpipe|software|microsoft basic render|emulator|subzero/i.test(live.renderer)
  };
  return { ...device, hardwareIssues: hardwareIssues(device) };
}
