import { TextureBinding, VertexFormat, type DrawCommand, type PostSpace, type RenderBuffer,
  type RenderDevice, type RenderTarget } from "@aura3d/rendering";

export interface PostTargetOptions {
  readonly device: RenderDevice;
  readonly destination: RenderTarget | (() => RenderTarget);
  readonly inputSpace: PostSpace;
  /** Clear applies to the whole attachment. The viewport clips subsequent draws. */
  readonly loadOp: "clear" | "load";
  readonly storeOp: "store";
  readonly clearColor?: readonly [number, number, number, number];
  readonly viewport?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

export interface FullscreenCommand {
  /** A position-only clip-space vertex shader and the caller's fragment shader. */
  readonly shader: NonNullable<DrawCommand["shader"]>;
  /** Optional sampled input, exposed to the shader as u_color. */
  readonly source?: RenderTarget;
  readonly uniforms?: DrawCommand["uniforms"];
  readonly label?: string;
}

export interface PostTargetScope {
  readonly inputSpace: PostSpace;
  readonly viewport: NonNullable<PostTargetOptions["viewport"]>;
  draw(command: DrawCommand): void;
  fullscreen(command: FullscreenCommand): void;
}

export function validatePostView(target: RenderTarget, viewport: PostTargetOptions["viewport"]) {
  const rect = viewport ?? { x: 0, y: 0, width: target.width, height: target.height };
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) || rect.x < 0 || rect.y < 0 ||
      rect.width < 1 || rect.height < 1 || rect.x + rect.width > target.width || rect.y + rect.height > target.height) {
    throw new Error("POST_TARGET_VIEWPORT");
  }
  return Object.freeze({ ...rect });
}

/** Borrow one offscreen target inside an active device frame. No handles escape this synchronous scope. */
export function withPostTarget(options: PostTargetOptions, execute: (scope: PostTargetScope) => void): void {
  const { device, inputSpace, loadOp, storeOp } = options;
  if ((inputSpace !== "linear-hdr" && inputSpace !== "display") ||
      (loadOp !== "load" && loadOp !== "clear") || storeOp !== "store") throw new Error("POST_TARGET_OPERATIONS");
  if (!device.capturePostPassState || !device.getRenderTarget || !device.setViewport || !device.resetFrameView ||
      device.captureState().get("frameActive") !== true) throw new Error("POST_TARGET_SCOPE_UNAVAILABLE");
  const target = typeof options.destination === "function" ? options.destination() : options.destination;
  if (!target || target.disposed || target.colorTexture.disposed || target.depthOnly ||
      (target.dimension ?? "2d") !== "2d") throw new Error("POST_TARGET_INVALID");
  const viewport = validatePostView(target, options.viewport);
  const color = options.clearColor ?? [0, 0, 0, 0];
  if (color.length !== 4 || !color.every(Number.isFinite)) throw new Error("POST_TARGET_CLEAR_COLOR");
  const restore = device.capturePostPassState();
  let open = true;
  let triangle: RenderBuffer | undefined;
  const assertBound = () => {
    if (!open || target.disposed || device.getRenderTarget?.() !== target) throw new Error("POST_TARGET_SCOPE_EXPIRED");
  };
  const draw = (command: DrawCommand) => {
    assertBound();
    device.draw(command);
  };
  try {
    device.resetFrameView();
    device.setRenderTarget(target);
    if (loadOp === "clear") {
      if (device.clearRenderTarget) device.clearRenderTarget(color);
      else device.clear(color);
    }
    device.setViewport(viewport.x, viewport.y, viewport.width, viewport.height);
    const result: unknown = execute({ inputSpace, viewport, draw,
      fullscreen({ shader, source, uniforms, label }) {
        assertBound();
        const bindings = new Map(uniforms);
        if (source) {
          if (source === target || source.disposed || source.depthOnly || source.colorTexture.disposed ||
              (source.dimension ?? "2d") !== "2d" || (source.sampleCount ?? 1) !== 1 ||
              (inputSpace === "linear-hdr" ? !["rgba16f", "rgba32f"].includes(source.colorTexture.format)
                : source.colorTexture.format !== "rgba8")) throw new Error("POST_TARGET_INPUT");
          bindings.set("u_color", new TextureBinding({ name: "u_color", texture: source.colorTexture }));
        }
        triangle ??= device.createBuffer("vertex", 36, new Float32Array([-1,-1,0, 3,-1,0, -1,3,0]));
        draw({ label: label ?? "post-fullscreen", shader, uniforms: bindings,
          vertexBuffer: triangle, vertexFormat: VertexFormat.P3, topology: "triangles", vertexCount: 3,
          renderState: { depthTest: false, depthWrite: false, depthCompare: "always", cullMode: "none", blend: false } });
      }
    });
    if (result && typeof (result as PromiseLike<unknown>).then === "function") throw new Error("POST_TARGET_ASYNC");
  } finally {
    open = false;
    try { triangle?.dispose(); } finally { restore(); }
  }
}
