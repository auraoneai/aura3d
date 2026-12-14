import type { RenderDevice, RenderTarget } from "../RenderDevice";
import { webgl2DeviceHost } from "../webgl2/Counters";

// Two linear guide planes are part of the same forward target and sample count.
// 1 = view normal scaled by 1 + metallic, positive view distance in metres.
// 2 = RGB F0 and roughness, including the maps sampled by the visible draw.
// Zero depth marks an unwritten pixel. Comparing depth in S3 also rejects an
// older surface underneath a closer custom/unlit draw that supplied no guides.
export const SSR_GUIDES = "a3d.ssrMaterialGuides";
const targets = new WeakSet<RenderTarget>();
const written = new WeakSet<RenderTarget>();

export function registerSsrTarget(target: RenderTarget): void {
  if (target.colorTextures?.length !== 3 || target.colorTextures.slice(1).some(t => t.format !== "rgba16f")) {
    throw new Error("SSR requires two RGBA16F guide attachments");
  }
  targets.add(target);
}

export function isSsrTarget(target: RenderTarget | null | undefined): boolean {
  return !!target && targets.has(target) && !target.disposed;
}

export function hasSsrGuides(target: RenderTarget): boolean {
  return isSsrTarget(target) && written.has(target);
}

function bindGuides(device: RenderDevice, enabled: boolean): void {
  if (device.kind !== "webgl2") return;
  const gl = webgl2DeviceHost(device)?.gl;
  if (gl) gl.drawBuffers(enabled ? [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1, gl.COLOR_ATTACHMENT2] : [gl.COLOR_ATTACHMENT0]);
}

export function clearSsrGuides(device: RenderDevice, target: RenderTarget | undefined): void {
  if (!target || !isSsrTarget(target)) return;
  written.delete(target);
  bindGuides(device, true);
  try {
    device.clearRenderTarget!([0, 0, 0, 0], 1);
    device.clearRenderTarget!([0, 0, 0, 0], 2);
  } finally {
    bindGuides(device, false);
  }
}

export function submitSsrDraw(device: RenderDevice, draw: () => void): void {
  const target = device.getRenderTarget?.();
  if (!target || !isSsrTarget(target)) throw new Error("SSR draw lost its material attachments");
  bindGuides(device, true);
  try {
    draw();
    written.add(target);
  } finally {
    bindGuides(device, false);
  }
}
