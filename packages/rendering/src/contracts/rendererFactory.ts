/**
 * C-29 — renderer factory, backends, frame API, device lifecycle (CONTRACTS.md).
 * Provider: PRD 11. Flag: A3D_QR_WEBGPU for backend selection; lifecycle itself is flag-free.
 */

import type { RenderDevice, RenderDeviceDiagnostics } from "../RenderDevice";
import { defineContractSlot, type ContractSlot } from "./core";

/**
 * The canvas-first renderer options of the renderer contract: canvas, size, back end, antialiasing, power
 * preference and error checking. No engine function takes this type. `Renderer.create` takes
 * `RendererOptions`, which has the same fields with an optional canvas and names its `errorCheckMode`
 * values `"strict"`, `"frame"` and `"sampled"`.
 */
export interface RendererCreateOptions { readonly canvas: HTMLCanvasElement | OffscreenCanvas; readonly width?: number; readonly height?: number; readonly backend?: "webgl2" | "webgpu" | "auto"; readonly antialias?: boolean; readonly powerPreference?: "default" | "high-performance" | "low-power"; readonly errorCheckMode?: "off" | "frame" | "draw"; }
/**
 * The frame result of the renderer contract: the back end that drew the frame, its device diagnostics
 * and its timing in milliseconds (`gpuMs` is null when the GPU time was not measured). `Renderer.render`
 * returns the diagnostics alone.
 */
export interface RendererFrameResult { readonly backend: "webgl2" | "webgpu"; readonly diagnostics: RenderDeviceDiagnostics; readonly timing: { readonly cpuMs: number; readonly gpuMs: number | null }; }
/**
 * Device-loss notifications, as `Renderer` implements them. `onDeviceLost` and `onDeviceRestored`
 * register a listener and return a function that removes it; `isDeviceLost()` tells whether the GPU
 * context is lost right now. While it is lost, skip rendering and wait for the restored notification.
 *
 * @example
 * ```ts
 * import type { RendererLifecycle } from "@aura3d/engine/renderer";
 *
 * function pauseWhileLost(renderer: RendererLifecycle, setPaused: (paused: boolean) => void): () => void {
 *   const offLost = renderer.onDeviceLost(() => setPaused(true));
 *   const offRestored = renderer.onDeviceRestored(() => setPaused(false));
 *   setPaused(renderer.isDeviceLost());
 *   return () => { offLost(); offRestored(); };
 * }
 * ```
 */
export interface RendererLifecycle { onDeviceLost(l: () => void): () => void; onDeviceRestored(l: () => void): () => void; isDeviceLost(): boolean; }
// Renderer additions (PR 0b delegating stubs): static create(options: RendererCreateOptions): Promise<Renderer>; readonly backend: "webgl2" | "webgpu";
//   renderFrame(frame: RendererInput): RendererFrameResult; renderFrameAsync(frame: RendererInput): Promise<RendererFrameResult>; + RendererLifecycle
export interface ResourceRegistryDescriptor { readonly kind: string; readonly device?: RenderDevice; readonly rebuild: () => Promise<void> | void; }
export interface ResourceRegistryLike { register<T extends object>(handle: T, descriptor: ResourceRegistryDescriptor): T; unregister(handle: object): void; rebuild(device: RenderDevice): Promise<{ readonly rebuilt: number; readonly refetched: number; readonly failed: readonly string[] }>; }
export type ResourceRegistryRegistration = Pick<ResourceRegistryLike, "register"> & Partial<Pick<ResourceRegistryLike, "unregister">>;

/** PR 0a stub: records registrations; rebuild invokes each registered rebuild. */
class StubResourceRegistry implements ResourceRegistryLike {
  private readonly entries = new Map<object, ResourceRegistryDescriptor>();

  register<T extends object>(handle: T, descriptor: ResourceRegistryDescriptor): T {
    this.entries.set(handle, descriptor);
    return handle;
  }

  unregister(handle: object): void {
    this.entries.delete(handle);
  }

  async rebuild(device: RenderDevice): Promise<{ readonly rebuilt: number; readonly refetched: number; readonly failed: readonly string[] }> {
    let rebuilt = 0;
    const failed: string[] = [];
    for (const [handle, descriptor] of [...this.entries]) {
      if (this.entries.get(handle) !== descriptor || (descriptor.device && descriptor.device !== device)) continue;
      try {
        await descriptor.rebuild();
        rebuilt += 1;
      } catch {
        failed.push(descriptor.kind);
      }
    }
    return { rebuilt, refetched: 0, failed };
  }
}

export const resourceRegistrySlot: ContractSlot<() => ResourceRegistryLike> =
  defineContractSlot("C-29", "prd11", "A3D_QR_WEBGPU", () => new StubResourceRegistry());
