import type { RenderItem } from "../contracts/renderItem";
import type { RenderDevice, RenderTarget } from "../RenderDevice";
import type { WebGPUDevice, WebGPUTextureLike } from "../WebGPUDevice";
import type { WebGL2Device, WebGL2RenderTarget } from "../WebGL2Device";
import { glFrameCapture } from "./FrameCaptureGL";
import { gpuFrameCapture } from "./FrameCaptureGPU";

type Resolver = ReturnType<typeof glFrameCapture | typeof gpuFrameCapture>;
export type NativeFrameCapture = ReturnType<Resolver["resolve"]> & {
  readonly frame: object;
  /** Signed, interpolated world normals before material maps. Uncovered pixels are zero. */
  readonly normals?: WebGPUTextureLike | { framebuffer: WebGLFramebuffer; attachment: number };
};
type Request = { frame: object; ids: ReadonlyMap<string, number>; includeNormals: boolean };

function bytes(id: number): [number, number, number, number] {
  return [(id & 255) / 255, ((id >>> 8) & 255) / 255, ((id >>> 16) & 255) / 255, (id >>> 24) / 255];
}

export function captureGuideItems(items: readonly RenderItem[], ids: ReadonlyMap<string, number>): RenderItem[] {
  return items.map(item => {
    const { diagnosticNodeId: node, diagnosticMaterialName: material, onAfterRender, onBeforeRender, ...draw } = item;
    const id = node && ((material ? ids.get(`${node}#material:${material}`) : undefined) ?? ids.get(node));
    if (typeof id !== "number") throw new Error("FRAME_CAPTURE_UNKNOWN_OBJECT " + (node ?? item.label ?? ""));
    if (onBeforeRender || item.sceneGuide || item.depthOutput) throw new Error("FRAME_CAPTURE_UNREPLAYABLE " + node);
    return { ...draw, diagnosticNodeId: node, diagnosticMaterialName: material,
      sceneGuide: { channel: "id", bytes: Float32Array.from(bytes(id)), previousClip: new Float32Array(0), halfSize: new Float32Array(0) } };
  });
}

/** One outstanding request, scoped to one renderer and one submitted view. */
export class FrameCapture {
  private pending?: Request;
  private active?: Request;
  private result?: NativeFrameCapture;
  private storage?: { guide: RenderTarget; normals?: RenderTarget; resolver: Resolver; generation?: number };
  private readonly seen = new WeakSet<object>();

  constructor(private readonly device: RenderDevice) {}

  request(frame: object, objectIds: ReadonlyMap<string, number>, options?: { readonly includeNormals?: boolean }) {
    if (!frame || typeof frame !== "object" || this.seen.has(frame)) throw new Error("FRAME_CAPTURE_TOKEN");
    if (this.pending || this.active) throw new Error("FRAME_CAPTURE_BUSY");
    const ids = new Map(objectIds);
    for (const [key, id] of ids) {
      if (typeof key !== "string" || !key.trim() || !Number.isInteger(id) || id < 0 || id > 0xffffffff) throw new Error("FRAME_CAPTURE_ID");
    }
    this.seen.add(frame);
    this.result = undefined;
    this.pending = { frame, ids, includeNormals: options?.includeNormals === true };
  }

  begin() {
    this.result = undefined;
    this.active = this.pending;
    this.pending = undefined;
  }

  get requested() { return !!this.active; }

  resolve(scene: RenderTarget | undefined, width: number, height: number, items: readonly RenderItem[],
    draw: (items: readonly RenderItem[]) => void) {
    const request = this.active;
    if (!request || this.result) throw new Error("FRAME_CAPTURE_VIEW");
    if (!scene || scene.disposed || scene.width !== width || scene.height !== height ||
      !["rgba16f", "rgba32f"].includes(scene.colorTexture.format)) throw new Error("FRAME_CAPTURE_LINEAR_HDR_REQUIRED");
    const device = this.device;
    const previous = device.getRenderTarget?.();
    if (previous === undefined) throw new Error("FRAME_CAPTURE_TARGET_STATE");
    const draws = captureGuideItems(items, request.ids);
    // Only a request explicitly assigning zero to the background and every
    // object can resolve a constant mask. Validate every object above even
    // then. This permits HDR-only reads of non-replayable portable surfaces
    // without substituting geometry or claiming a material silhouette.
    const radianceOnly = request.ids.get("$background") === 0 && [...request.ids.values()].every(id => id === 0);
    if (this.storage && (this.storage.generation !== device.generation || this.storage.guide.disposed ||
        this.storage.guide.width !== width || this.storage.guide.height !== height)) this.release();
    if (!this.storage) {
      const guide = device.createRenderTarget({ label: "renderer-capture-id", width, height, format: "rgba8", depth: true, sampleCount: 1,
        ...(device.kind === "webgpu" ? { depthPrecision: "float", stencil: false } as const : {}) });
      try {
        const resolver = device.kind === "webgl2" ? glFrameCapture((device as WebGL2Device).xrGLContext, width, height)
          : device.kind === "webgpu" ? gpuFrameCapture(device as WebGPUDevice, width, height) : undefined;
        if (!resolver) throw new Error("FRAME_CAPTURE_NATIVE_DEVICE_REQUIRED");
        this.storage = { guide, resolver, generation: device.generation };
      } catch (error) {
        guide.dispose();
        throw error;
      }
    }
    const { guide, resolver } = this.storage;
    let normals: NativeFrameCapture["normals"];
    if (request.includeNormals) {
      const target = this.storage.normals ??= device.createRenderTarget({
        label: "renderer-capture-world-normal", width, height, format: "rgba32f", depth: true, sampleCount: 1,
        ...(device.kind === "webgpu" ? { depthPrecision: "float", stencil: false } as const : {})
      });
      if (device.kind === "webgl2") {
        const framebuffer = (target as WebGL2RenderTarget).framebuffer;
        if (!framebuffer) throw new Error("FRAME_CAPTURE_NORMAL_TARGET");
        normals = { framebuffer, attachment: (device as WebGL2Device).xrGLContext.COLOR_ATTACHMENT0 };
      } else {
        normals = (target as RenderTarget & { nativeTexture?: WebGPUTextureLike }).nativeTexture;
        if (!normals) throw new Error("FRAME_CAPTURE_NORMAL_TARGET");
      }
    }
    try {
      // Switching targets resolves MSAA before the fullscreen conversion.
      device.setRenderTarget(guide);
      device.clear(bytes(request.ids.get("$background") ?? 0));
      if (!radianceOnly) draw(draws);
      if (request.includeNormals && this.storage.normals) {
        device.setRenderTarget(this.storage.normals);
        device.clear([0, 0, 0, 0]);
        draw(draws.map(item => ({ ...item, sceneGuide: { ...item.sceneGuide!, channel: "worldNormal" } })));
      }
    } finally { device.setRenderTarget(previous); }
    this.result = { ...resolver.resolve(scene, guide), frame: request.frame, ...(normals ? { normals } : {}) };
  }

  finish(submitted: boolean) {
    this.active = undefined;
    if (!submitted) this.result = undefined;
  }

  get(frame: object): NativeFrameCapture {
    if (this.active || !this.result || this.result.frame !== frame || this.device.disposed || this.device.contextLost ||
      this.storage?.generation !== this.device.generation) throw new Error("FRAME_CAPTURE_UNAVAILABLE");
    return this.result;
  }

  private release() {
    const storage = this.storage;
    this.storage = undefined;
    try { storage?.resolver.dispose(); } finally {
      try { storage?.guide.dispose(); } finally { storage?.normals?.dispose(); }
    }
  }

  cancel() {
    this.result = this.pending = this.active = undefined;
    this.release();
  }
}
