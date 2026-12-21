/**
 * `createAuraApp({ renderer: { debug } })` on WebGPU: GPU debug groups around every render and compute pass, and
 * per-frame validation error scopes plus an `uncapturederror` listener. Installed on demand by
 * `WebGPUDevice.setDebugAids`; nothing here runs unless an app asks for it.
 */

export interface WebGPUDebugAidsOptions {
  /** Wrap every render/compute pass in `pushDebugGroup(label)` / `popDebugGroup()`. */
  readonly labels?: boolean;
  /** Push a `"validation"` error scope at frame start, pop it at frame end, and listen for uncaptured errors. */
  readonly validation?: boolean;
  /** Receives each validation error message (frame scopes and uncaptured errors). */
  readonly onError?: (message: string) => void;
}

interface DebugPassLike {
  pushDebugGroup?(label: string): void;
  popDebugGroup?(): void;
  end?(): void;
}

interface DebugEncoderLike {
  beginRenderPass?(descriptor: { readonly label?: string }): DebugPassLike;
  beginComputePass?(descriptor?: { readonly label?: string }): DebugPassLike;
}

/** The subset of a native `GPUDevice` the aids touch. */
export interface WebGPUDebugNativeDevice {
  createCommandEncoder?(descriptor?: { readonly label?: string }): unknown;
  pushErrorScope?(filter: "validation"): void;
  popErrorScope?(): Promise<{ readonly message?: string } | null>;
  addEventListener?(type: "uncapturederror", listener: (event: { readonly error?: { readonly message?: string } }) => void): void;
  removeEventListener?(type: "uncapturederror", listener: (event: { readonly error?: { readonly message?: string } }) => void): void;
}

export interface WebGPUDebugAids {
  /** `labels` is "active" when the native device can create command encoders whose passes take debug groups. */
  readonly labels: "active" | "off";
  readonly validation: "active" | "off";
  /** Validation errors reported so far. */
  readonly errorCount: number;
  beginFrame(): void;
  endFrame(): void;
  dispose(): void;
}

function wrapPass<T extends DebugPassLike>(pass: T, label: string): T {
  if (!pass || typeof pass.pushDebugGroup !== "function" || typeof pass.popDebugGroup !== "function" || typeof pass.end !== "function") return pass;
  pass.pushDebugGroup(label);
  const end = pass.end.bind(pass);
  let open = true;
  // Own property shadows the prototype method for this pass only.
  Object.defineProperty(pass, "end", {
    configurable: true,
    writable: true,
    value: () => {
      if (open) { open = false; pass.popDebugGroup!(); }
      end();
    }
  });
  return pass;
}

export function installWebGPUDebugAids(native: WebGPUDebugNativeDevice, options: WebGPUDebugAidsOptions): WebGPUDebugAids {
  let errorCount = 0;
  let disposed = false;
  const report = (message: string): void => {
    if (disposed) return;
    errorCount += 1;
    try { options.onError?.(message); } catch { /* a diagnostics sink cannot break the frame */ }
  };
  const restores: (() => void)[] = [];

  let labels: "active" | "off" = "off";
  if (options.labels && typeof native.createCommandEncoder === "function") {
    const hadOwn = Object.prototype.hasOwnProperty.call(native, "createCommandEncoder");
    const previous = native.createCommandEncoder;
    const original = previous.bind(native);
    let encoderIndex = 0;
    native.createCommandEncoder = (descriptor?: { readonly label?: string }) => {
      const encoder = original(descriptor) as DebugEncoderLike;
      if (!encoder || typeof encoder !== "object") return encoder;
      const encoderLabel = descriptor?.label ?? `aura3d-encoder-${encoderIndex++}`;
      if (typeof encoder.beginRenderPass === "function") {
        const begin = encoder.beginRenderPass.bind(encoder);
        encoder.beginRenderPass = (passDescriptor) => wrapPass(begin(passDescriptor), passDescriptor?.label ?? `${encoderLabel}:render`);
      }
      if (typeof encoder.beginComputePass === "function") {
        const begin = encoder.beginComputePass.bind(encoder);
        encoder.beginComputePass = (passDescriptor) => wrapPass(begin(passDescriptor), passDescriptor?.label ?? `${encoderLabel}:compute`);
      }
      return encoder;
    };
    restores.push(() => {
      if (hadOwn) native.createCommandEncoder = previous;
      else delete (native as { createCommandEncoder?: unknown }).createCommandEncoder;
    });
    labels = "active";
  }

  const canScope = typeof native.pushErrorScope === "function" && typeof native.popErrorScope === "function";
  const validation: "active" | "off" = options.validation && (canScope || typeof native.addEventListener === "function") ? "active" : "off";
  if (validation === "active" && typeof native.addEventListener === "function") {
    const listener = (event: { readonly error?: { readonly message?: string } }): void => {
      report(`WEBGPU_VALIDATION_ERROR (uncaptured): ${event?.error?.message ?? "unknown error"}`);
    };
    native.addEventListener("uncapturederror", listener);
    restores.push(() => native.removeEventListener?.("uncapturederror", listener));
  }
  let scopeOpen = false;

  return {
    labels,
    validation,
    get errorCount() { return errorCount; },
    beginFrame() {
      if (disposed || validation !== "active" || !canScope || scopeOpen) return;
      native.pushErrorScope!("validation");
      scopeOpen = true;
    },
    endFrame() {
      if (!scopeOpen) return;
      scopeOpen = false;
      void native.popErrorScope!().then((error) => {
        if (error) report(`WEBGPU_VALIDATION_ERROR: ${error.message ?? "unknown error"}`);
      }, () => undefined);
    },
    dispose() {
      if (disposed) return;
      if (scopeOpen) { scopeOpen = false; void native.popErrorScope?.()?.catch?.(() => undefined); }
      disposed = true;
      for (const restore of restores.reverse()) {
        try { restore(); } catch { /* best effort */ }
      }
    }
  };
}
