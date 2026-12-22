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
  /**
   * Present when draw items without a runtime id were replayed for `ids` / `normals`. `drawn` wrote ID 0 (an
   * occluder); `skipped` could not be replayed (blended, custom-shader or per-draw-callback surfaces), so `ids` and
   * `normals` show whatever is behind them. `radiance` contains both.
   */
  readonly unidentified?: { readonly drawn: number; readonly skipped: number };
};
type Request = { frame: object; ids: ReadonlyMap<string, number>; includeNormals: boolean };

function bytes(id: number): [number, number, number, number] {
  return [(id & 255) / 255, ((id >>> 8) & 255) / 255, ((id >>> 16) & 255) / 255, (id >>> 24) / 255];
}

const blends = (item: RenderItem): boolean => Boolean((item.material as { readonly renderState?: { readonly blend?: boolean } } | undefined)?.renderState?.blend);
const unreplayable = (item: RenderItem): boolean => Boolean(item.onBeforeRender || item.sceneGuide || item.depthOutput);

/** A surface the guide program cannot draw, as opposed to a pending program or a device failure. */
function guideUnsupported(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { readonly code?: unknown; readonly message?: unknown };
  return [code, message].some(value => value === "POST_SCENE_PROGRAM_UNSUPPORTED" || value === "POST_SCENE_SKINNING_UNSUPPORTED");
}

/**
 * The ID replay of `items`, in draw order. An item with a runtime id must be listed in `ids`: a missing entry is a
 * mistake in the request. An item without one has nothing to look up, so it draws as an occluder (ID 0), or is left out
 * when it blends or cannot be replayed.
 */
export function captureGuideItems(items: readonly RenderItem[], ids: ReadonlyMap<string, number>): RenderItem[] {
  return items.filter(item => item.diagnosticNodeId || !(unreplayable(item) || blends(item))).map(item => {
    const { diagnosticNodeId: node, diagnosticMaterialName: material, onAfterRender, onBeforeRender, ...draw } = item;
    const id = !node ? 0 : ((material ? ids.get(`${node}#material:${material}`) : undefined) ?? ids.get(node));
    if (typeof id !== "number") throw new Error("FRAME_CAPTURE_UNKNOWN_OBJECT " + node);
    if (unreplayable(item)) throw new Error("FRAME_CAPTURE_UNREPLAYABLE " + node);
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

  request(frame: object, objectIds: ReadonlyMap<string, number> = new Map(), options?: { readonly includeNormals?: boolean }) {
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

  /** `replayable` is false when the frame holds geometry that is not in `items` (splats, volumes, contributor draws). */
  resolve(scene: RenderTarget | undefined, width: number, height: number, items: readonly RenderItem[],
    draw: (items: readonly RenderItem[]) => void, replayable = true) {
    const request = this.active;
    if (!request || this.result) throw new Error("FRAME_CAPTURE_VIEW");
    // No identities requested: the radiance is complete whatever drew it, so nothing is looked up or replayed.
    const identityFree = request.ids.size === 0 && !request.includeNormals;
    if (!replayable && !identityFree) throw new Error("FRAME_CAPTURE_VIEW");
    if (!scene || scene.disposed || scene.width !== width || scene.height !== height ||
      !["rgba16f", "rgba32f"].includes(scene.colorTexture.format)) throw new Error("FRAME_CAPTURE_LINEAR_HDR_REQUIRED");
    const device = this.device;
    const previous = device.getRenderTarget?.();
    if (previous === undefined) throw new Error("FRAME_CAPTURE_TARGET_STATE");
    let draws = identityFree ? [] : request.ids.size === 0
      ? captureGuideItems(items.map(item => ({ ...item, diagnosticNodeId: undefined })), request.ids)
      : captureGuideItems(items, request.ids);
    // Only a request explicitly assigning zero to the background and every
    // object can resolve a constant mask. Validate every object above even
    // then. This permits HDR-only reads of non-replayable portable surfaces
    // without substituting geometry or claiming a material silhouette.
    const radianceOnly = request.ids.size === 0 || request.ids.get("$background") === 0 && [...request.ids.values()].every(id => id === 0);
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
    // Items without an id may use surfaces the guide program cannot draw. Find those one by one and draw the rest;
    // an item with an id still fails the capture.
    const replay = (target: RenderTarget, clear: [number, number, number, number], channel: "id" | "worldNormal") => {
      const pass = (list: readonly RenderItem[]) => {
        device.setRenderTarget(target);
        device.clear(clear);
        draw(channel === "id" ? list : list.map(item => ({ ...item, sceneGuide: { ...item.sceneGuide!, channel } })));
      };
      try { pass(draws); } catch (error) {
        if (!guideUnsupported(error)) throw error;
        const supported = draws.filter(item => {
          if (item.diagnosticNodeId) return true;
          try { pass([item]); return true; } catch (failure) {
            if (guideUnsupported(failure)) return false;
            throw failure;
          }
        });
        if (supported.length === draws.length) throw error;
        draws = supported;
        pass(draws);
      }
    };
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
      const background = bytes(request.ids.get("$background") ?? 0);
      if (radianceOnly) {
        device.setRenderTarget(guide);
        device.clear(background);
      } else replay(guide, background, "id");
      if (request.includeNormals && this.storage.normals) replay(this.storage.normals, [0, 0, 0, 0], "worldNormal");
    } finally { device.setRenderTarget(previous); }
    // Reported only for a replay that met items without an id; other captures keep their exact shape.
    const anonymous = !radianceOnly || request.includeNormals ? items.filter(item => request.ids.size === 0 || !item.diagnosticNodeId).length : 0;
    const drawn = draws.filter(item => !item.diagnosticNodeId).length;
    this.result = { ...resolver.resolve(scene, guide), frame: request.frame, ...(normals ? { normals } : {}),
      ...(anonymous ? { unidentified: { drawn, skipped: anonymous - drawn } } : {}) };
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
