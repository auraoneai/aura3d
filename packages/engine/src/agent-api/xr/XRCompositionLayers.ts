import type { A3DXRFrameLike, A3DXRReferenceSpaceLike, A3DXRSessionLike } from "@aura3d/input";
import type { AuraXRSubImageLike } from "./xrRuntime.js";

interface LayerOptions {
  readonly id: string;
  readonly order?: number;
  readonly pixelWidth: number;
  readonly pixelHeight: number;
  /** Native XRRigidTransform, in the active reference space. */
  readonly transform?: unknown;
  /** The compositor owns these textures. Finish drawing before returning. */
  readonly draw: (image: AuraXRSubImageLike) => void;
  /** Optional scene mesh for browsers without this type of compositor layer. */
  readonly fallback?: { setVisible(visible: boolean): unknown };
}

export type AuraXRLayerDescriptor = LayerOptions & (
  | { readonly kind: "quad"; readonly width: number; readonly height: number }
  | { readonly kind: "cylinder"; readonly radius: number; readonly centralAngle: number }
  | { readonly kind: "equirect"; readonly radius: number }
);

interface Layer { destroy?(): void }
export interface XRLayerBinding {
  createQuadLayer?(options: object): Layer;
  createCylinderLayer?(options: object): Layer;
  createEquirectLayer?(options: object): Layer;
  getSubImage?(layer: Layer, frame: A3DXRFrameLike, eye: "none"): AuraXRSubImageLike;
}

export interface AuraXRLayers {
  readonly size: number;
  set(descriptor: AuraXRLayerDescriptor): Promise<"native" | "scene">;
  resize(id: string, pixelWidth: number, pixelHeight: number): Promise<void>;
  remove(id: string): Promise<boolean>;
}

type Entry = { descriptor: AuraXRLayerDescriptor; native?: Layer };

export function createXRCompositionLayers(
  session: A3DXRSessionLike, space: A3DXRReferenceSpaceLike, projection?: unknown, binding?: XRLayerBinding
) {
  const entries = new Map<string, Entry>();
  let disposed = false;
  let queue = Promise.resolve();
  const enqueue = <T>(action: () => Promise<T>): Promise<T> => {
    const job = queue.then(() => {
      if (disposed) throw new Error("XR layers disposed.");
      return action();
    });
    queue = job.then(() => undefined, () => undefined);
    return job;
  };
  const ordered = (records: Map<string, Entry>) => [...records.values()].sort((a, b) =>
    (a.descriptor.order ?? 0) - (b.descriptor.order ?? 0));
  const submit = async (next: Map<string, Entry>) => {
    if (projection) {
      const layers = ordered(next).flatMap(({ native }) => native ? [native] : []);
      await session.updateRenderState!({ layers: [projection, ...layers] });
    }
    if (disposed) throw new Error("XR layers disposed.");
  };
  const release = (entry?: Entry) => {
    if (!entry) return;
    try { entry.native?.destroy?.(); } catch { /* The native session may already have ended. */ }
    if (!entry.native) entry.descriptor.fallback?.setVisible(false);
  };
  const replace = async (descriptor: AuraXRLayerDescriptor): Promise<"native" | "scene"> => {
    const { id, pixelWidth, pixelHeight, transform, kind } = descriptor;
    if (!id || ![pixelWidth, pixelHeight].every(n => Number.isSafeInteger(n) && n > 0) || !Number.isFinite(descriptor.order ?? 0)) {
      throw new RangeError("Invalid XR layer id, order or pixel dimensions.");
    }
    const shape = kind === "quad" ? { width: descriptor.width, height: descriptor.height }
      : kind === "cylinder" ? { radius: descriptor.radius, centralAngle: descriptor.centralAngle, aspectRatio: pixelWidth / pixelHeight }
      : { radius: descriptor.radius };
    if (Object.values(shape).some(n => !Number.isFinite(n) || n < 0 || (n === 0 && kind !== "equirect")) ||
        (kind === "cylinder" && descriptor.centralAngle > Math.PI * 2)) throw new RangeError("Invalid XR layer geometry.");
    const create = kind === "quad" ? binding?.createQuadLayer : kind === "cylinder" ? binding?.createCylinderLayer : binding?.createEquirectLayer;
    const previous = entries.get(id);
    const entry: Entry = { descriptor };
    try {
      if (!projection || !create || !binding?.getSubImage) throw new Error(`Native XR ${kind} layers unavailable.`);
      entry.native = create.call(binding, {
        ...shape, space, transform, viewPixelWidth: pixelWidth, viewPixelHeight: pixelHeight, layout: "mono"
      });
      await submit(new Map(entries).set(id, entry));
    } catch (error) {
      if (entry.native) release(entry);
      delete entry.native;
      if (!descriptor.fallback || disposed) throw error;
      if (previous?.native) await submit(new Map(entries).set(id, entry));
    }
    entries.set(id, entry);
    if (previous) {
      if (previous.native) {
        try { previous.native.destroy?.(); } catch { /* The native session may already have ended. */ }
      } else if (previous.descriptor.fallback && previous.descriptor.fallback !== descriptor.fallback) {
        previous.descriptor.fallback.setVisible(false);
      }
    }
    descriptor.fallback?.setVisible(!entry.native);
    return entry.native ? "native" : "scene";
  };
  return {
    get size() { return entries.size; },
    set(descriptor: AuraXRLayerDescriptor) { return enqueue(() => replace(descriptor)); },
    resize(id: string, pixelWidth: number, pixelHeight: number) {
      return enqueue(async () => {
        const previous = entries.get(id);
        if (!previous) throw new Error(`Unknown XR layer ${id}.`);
        await replace({ ...previous.descriptor, pixelWidth, pixelHeight });
      });
    },
    remove(id: string) {
      return enqueue(async () => {
        const previous = entries.get(id);
        if (!previous) return false;
        const next = new Map(entries);
        next.delete(id);
        if (previous.native) await submit(next);
        entries.delete(id);
        release(previous);
        return true;
      });
    },
    draw(frame: A3DXRFrameLike, current: () => boolean) {
      for (const { descriptor, native } of ordered(entries)) {
        if (!current() || disposed) return;
        if (native) descriptor.draw(binding!.getSubImage!(native, frame, "none"));
      }
    },
    dispose() {
      disposed = true;
      for (const entry of entries.values()) release(entry);
      entries.clear();
      return queue;
    }
  };
}
