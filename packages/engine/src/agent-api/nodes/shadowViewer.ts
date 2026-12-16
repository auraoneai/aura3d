import type { WebGPUDeviceLike } from "@aura3d/rendering";

type Encoder = ReturnType<NonNullable<WebGPUDeviceLike["createCommandEncoder"]>>;
type Pipeline = ReturnType<NonNullable<WebGPUDeviceLike["createRenderPipeline"]>>;
type NativeMap = Pick<ReturnType<NonNullable<WebGPUDeviceLike["createTexture"]>>, "createView" | "sampleCount"> & {
  readonly depthOrArrayLayers?: number;
};

export interface ShadowView {
  readonly light: string;
  /** Top-left viewport in output pixels. */
  readonly viewport: readonly [x: number, y: number, width: number, height: number];
  readonly layer?: number;
  readonly flipY?: boolean;
  readonly invert?: boolean;
}

export interface ShadowViewMap {
  readonly width: number;
  readonly height: number;
  /** ShadowPass stores normalized depth in the red channel of its color attachment. */
  readonly encoding: "depth-texture" | "encoded-color-depth";
  /** Optional CPU readback in layer, row, column order. */
  readonly pixels?: Float32Array | Uint8Array;
  readonly texture?: NativeMap;
  /** Optional WebGL2 shadow texture (2D or 2D array) for `drawWebGL2`. */
  readonly glTexture?: WebGLTexture | null;
  readonly isArrayTexture?: boolean;
  readonly depthOrArrayLayers?: number;
}

/** Structural interface satisfied by `@aura3d/rendering`'s `ShadowPass` and custom shadow pass bridges. */
export interface ShadowPassLike {
  readonly shadowMap?: { readonly size: number; readonly texture?: unknown };
  getLastResult?(): {
    readonly rendered?: boolean;
    readonly shadowTextureKind?: "depth-texture" | "encoded-color-depth";
  } | null;
  getForwardShadowOptions?(): {
    readonly lightId?: string;
    readonly texture?: {
      readonly texture?: {
        readonly width?: number;
        readonly height?: number;
        readonly depthOrArrayLayers?: number;
        readonly data?: Float32Array | Uint8Array;
        readonly nativeTexture?: unknown;
        readonly gpuTexture?: NativeMap;
        readonly glTexture?: WebGLTexture | null;
      };
    };
  } | null;
}

export type ShadowPassSource =
  | ShadowPassLike
  | readonly ShadowPassLike[]
  | ReadonlyMap<string, ShadowPassLike>
  | Readonly<Record<string, ShadowPassLike | undefined>>;

export interface ShadowPassResolverOptions {
  /** Optional hook to extract a WebGL2 `WebGLTexture` from a `@aura3d/rendering` `Texture` handle. */
  readonly resolveGLTexture?: (texture: unknown) => WebGLTexture | null | undefined;
  /** Optional hook to extract a WebGPU texture handle from a `@aura3d/rendering` `Texture` handle. */
  readonly resolveGPUTexture?: (texture: unknown) => NativeMap | undefined;
  /** Optional hook to extract CPU readback pixels for a light id. */
  readonly resolvePixels?: (lightId: string, texture: unknown) => Float32Array | Uint8Array | undefined;
}

export interface ShadowViewerWebGL2Options {
  /** Output framebuffer height in pixels used to convert top-left `viewport.y` to WebGL bottom-left coordinates (defaults to `gl.drawingBufferHeight`). */
  readonly outputHeight?: number;
  /** Texture unit index to bind the shadow map on (default 0). */
  readonly textureUnit?: number;
}

export type ShadowViewerWebGL2Context = Pick<
  WebGL2RenderingContext,
  | "VERTEX_SHADER"
  | "FRAGMENT_SHADER"
  | "COMPILE_STATUS"
  | "LINK_STATUS"
  | "TEXTURE0"
  | "TEXTURE_2D"
  | "TEXTURE_2D_ARRAY"
  | "TRIANGLES"
  | "DEPTH_TEST"
  | "CULL_FACE"
  | "BLEND"
  | "createShader"
  | "shaderSource"
  | "compileShader"
  | "getShaderParameter"
  | "getShaderInfoLog"
  | "deleteShader"
  | "createProgram"
  | "attachShader"
  | "linkProgram"
  | "getProgramParameter"
  | "getProgramInfoLog"
  | "deleteProgram"
  | "useProgram"
  | "getUniformLocation"
  | "uniform1i"
  | "createVertexArray"
  | "bindVertexArray"
  | "deleteVertexArray"
  | "activeTexture"
  | "bindTexture"
  | "viewport"
  | "disable"
  | "drawArrays"
> & {
  readonly drawingBufferHeight?: number;
  readonly getParameter?: (pname: number) => unknown;
  readonly isEnabled?: (cap: number) => boolean;
  readonly enable?: (cap: number) => void;
  readonly VIEWPORT?: number;
  readonly CURRENT_PROGRAM?: number;
  readonly VERTEX_ARRAY_BINDING?: number;
};

/**
 * Built-in resolver bridging one or more `@aura3d/rendering` `ShadowPass` instances to `shadowViewer`.
 * Queries live pass outputs at draw time so shadow-target reallocations never leave stale handles.
 */
export function createShadowPassResolver(
  source: ShadowPassSource,
  options: ShadowPassResolverOptions = {},
): (light: string) => ShadowViewMap | undefined {
  const findPass = (light: string): ShadowPassLike | undefined => {
    if (source instanceof Map) return source.get(light);
    if (Array.isArray(source)) {
      return source.find((pass) => pass.getForwardShadowOptions?.()?.lightId === light) ?? (source.length === 1 ? source[0] : undefined);
    }
    if (typeof (source as ShadowPassLike).getForwardShadowOptions === "function" || typeof (source as ShadowPassLike).getLastResult === "function" || (source as ShadowPassLike).shadowMap) {
      const single = source as ShadowPassLike;
      const id = single.getForwardShadowOptions?.()?.lightId;
      return id === undefined || id === light ? single : undefined;
    }
    return (source as Readonly<Record<string, ShadowPassLike | undefined>>)[light];
  };

  return (light: string): ShadowViewMap | undefined => {
    const pass = findPass(light);
    if (!pass) return undefined;
    const last = pass.getLastResult?.();
    if (last && last.rendered === false) return undefined;
    const fwd = pass.getForwardShadowOptions?.();
    const tex = fwd?.texture?.texture ?? (pass.shadowMap?.texture as { width?: number; height?: number; depthOrArrayLayers?: number; data?: Float32Array | Uint8Array; nativeTexture?: unknown; gpuTexture?: NativeMap; glTexture?: WebGLTexture | null } | undefined);
    const size = pass.shadowMap?.size;
    const width = tex?.width ?? size ?? 0;
    const height = tex?.height ?? size ?? 0;
    if (!(width > 0 && height > 0)) return undefined;
    const encoding: "depth-texture" | "encoded-color-depth" = last?.shadowTextureKind ?? "depth-texture";
    const gpuTexture = options.resolveGPUTexture?.(tex) ?? tex?.gpuTexture ?? (tex?.nativeTexture && typeof (tex.nativeTexture as NativeMap).createView === "function" ? (tex.nativeTexture as NativeMap) : undefined);
    const glTexture = options.resolveGLTexture?.(tex) ?? tex?.glTexture ?? (tex?.nativeTexture && typeof (tex.nativeTexture as NativeMap).createView !== "function" ? (tex.nativeTexture as WebGLTexture) : undefined);
    const pixels = options.resolvePixels?.(light, tex) ?? tex?.data;
    const depthOrArrayLayers = tex?.depthOrArrayLayers ?? gpuTexture?.depthOrArrayLayers ?? 1;
    return {
      width,
      height,
      encoding,
      ...(pixels ? { pixels } : {}),
      ...(gpuTexture ? { texture: gpuTexture } : {}),
      ...(glTexture ? { glTexture } : {}),
      depthOrArrayLayers,
      isArrayTexture: depthOrArrayLayers > 1,
    };
  };
}

function program(depth: boolean, flip: boolean, invert: boolean): string {
  return `
@group(0) @binding(0) var tile: ${depth ? "texture_depth_2d" : "texture_2d<f32>"};
struct Vertex { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> Vertex {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Vertex(vec4f(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0), p);
}
@fragment fn fs(v: Vertex) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(tile, 0));
  var xy = clamp(vec2i(v.uv * vec2f(size)), vec2i(0), size - vec2i(1));
  ${flip ? "xy.y = size.y - 1 - xy.y;" : ""}
  let d = textureLoad(tile, xy, 0)${depth ? "" : ".r"};
  return vec4f(vec3f(${invert ? "1.0 - d" : "d"}), 1.0);
}`;
}

const WEBGL2_VS = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`;

function webgl2Fragment(isArray: boolean, flip: boolean, invert: boolean): string {
  return `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform ${isArray ? "sampler2DArray" : "sampler2D"} u_tile;
${isArray ? "uniform int u_layer;" : ""}
in vec2 v_uv;
out vec4 fragColor;
void main() {
  ivec2 size = textureSize(u_tile, 0).xy;
  ivec2 xy = clamp(ivec2(v_uv * vec2(size)), ivec2(0), size - ivec2(1));
  ${flip ? "xy.y = size.y - 1 - xy.y;" : ""}
  float d = texelFetch(u_tile, ${isArray ? "ivec3(xy, u_layer)" : "xy"}, 0).r;
  fragColor = vec4(vec3(${invert ? "1.0 - d" : "d"}), 1.0);
}`;
}

function compileWebGL2Program(gl: ShadowViewerWebGL2Context, isArray: boolean, flip: boolean, invert: boolean): WebGLProgram {
  const compile = (type: number, source: string): WebGLShader => {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Failed to allocate WebGL2 shadow viewer shader");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) ?? "compile error";
      gl.deleteShader(shader);
      throw new Error(`WebGL2 shadow viewer shader failed: ${log}`);
    }
    return shader;
  };
  const vs = compile(gl.VERTEX_SHADER, WEBGL2_VS);
  const fs = compile(gl.FRAGMENT_SHADER, webgl2Fragment(isArray, flip, invert));
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error("Failed to allocate WebGL2 shadow viewer program");
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) ?? "link error";
    gl.deleteProgram(prog);
    throw new Error(`WebGL2 shadow viewer program link failed: ${log}`);
  }
  return prog;
}

function validate(view: ShadowView) {
  const [x, y, w, h] = view.viewport;
  if (typeof view.light !== "string" || !view.light.trim() || view.viewport.length !== 4 || !Number.isSafeInteger(view.layer ?? 0) || (view.layer ?? 0) < 0 ||
      !view.viewport.every(Number.isSafeInteger) || x < 0 || y < 0 || w < 1 || h < 1)
    throw new RangeError("Invalid shadow viewer selection");
  return { ...view, viewport: [x, y, w, h] as const };
}

/**
 * Resolve by light id at draw time so reallocating a shadow target cannot leave a stale view.
 * Accepts either a custom lookup function or a `@aura3d/rendering` `ShadowPass` source directly.
 * Supports CPU Canvas2D overlay (`draw`), WebGPU GPU pass (`drawGPU`), and WebGL2 GPU pass (`drawWebGL2`).
 */
export function shadowViewer(
  resolveOrPass: ((light: string) => ShadowViewMap | undefined) | ShadowPassSource,
  selection: ShadowView,
  resolverOptions?: ShadowPassResolverOptions,
) {
  let read: ((light: string) => ShadowViewMap | undefined) | undefined =
    typeof resolveOrPass === "function" ? resolveOrPass : createShadowPassResolver(resolveOrPass, resolverOptions);
  let view = validate(selection);
  let cached: { device: WebGPUDeviceLike; key: string; pipeline: Pipeline } | undefined;
  let cachedGL: {
    gl: ShadowViewerWebGL2Context;
    key: string;
    program: WebGLProgram;
    vao: WebGLVertexArrayObject | null;
    tileLoc: WebGLUniformLocation | null;
    layerLoc: WebGLUniformLocation | null;
  } | undefined;
  let visible = true;
  let clearOverlay: (() => void) | undefined;

  function clear() {
    const erase = clearOverlay;
    clearOverlay = undefined;
    erase?.();
  }
  function disposeGLCache() {
    if (!cachedGL) return;
    const { gl, program: prog, vao } = cachedGL;
    cachedGL = undefined;
    gl.deleteProgram(prog);
    if (vao) gl.deleteVertexArray(vao);
  }
  function active() {
    if (!read) throw new Error("Shadow viewer disposed");
    const map = read(view.light);
    if (!map) throw new Error("Missing shadow map for " + view.light);
    if (![map.width, map.height].every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError("Invalid shadow map dimensions");
    if (map.encoding !== "depth-texture" && map.encoding !== "encoded-color-depth") throw new RangeError("Invalid shadow map encoding");
    return map;
  }
  function sampler() {
    const { width, height, pixels, encoding } = active();
    const channels = encoding === "depth-texture" ? 1 : 4;
    const { layer = 0, flipY, invert } = view;
    const base = layer * width * height;
    if (!pixels || pixels.length < (base + width * height) * channels) throw new RangeError("Missing shadow map readback layer");
    return (u: number, v: number) => {
      if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) throw new RangeError("Invalid shadow map UV");
      const x = Math.min(width - 1, Math.floor(u * width));
      const y = Math.min(height - 1, Math.floor(v * height));
      const value = pixels[(base + (flipY ? height - 1 - y : y) * width + x) * channels]! / (pixels instanceof Uint8Array ? 255 : 1);
      return invert ? 1 - value : value;
    };
  }
  return {
    select(next: ShadowView) {
      if (!read) throw new Error("Shadow viewer disposed");
      const selected = validate(next);
      clear();
      view = selected;
    },
    setVisible(shown: boolean) { visible = shown; if (!shown) clear(); },
    sample(u: number, v: number) { return sampler()(u, v); },
    /** CPU readback overlay, suitable for a separate transparent debugging canvas. */
    draw(context: Pick<CanvasRenderingContext2D, "createImageData" | "putImageData"> & Partial<Pick<CanvasRenderingContext2D, "clearRect">>) {
      if (!visible || !read) return;
      const sample = sampler();
      const [x, y, w, h] = view.viewport;
      const image = context.createImageData(w, h);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const offset = 4 * (j * w + i);
        image.data.fill(Math.round(255 * sample((i + 0.5) / w, (j + 0.5) / h)), offset, offset + 3);
        image.data[offset + 3] = 255;
      }
      clear();
      context.putImageData(image, x, y);
      if (context.clearRect) clearOverlay = () => context.clearRect?.(x, y, w, h);
    },
    /** WebGPU fullscreen-triangle depth/encoded-color blit overlay. */
    drawGPU(device: WebGPUDeviceLike, encoder: Encoder, outputView: unknown, format: string) {
      if (!visible || !read) return;
      const { texture, encoding } = active();
      const layer = view.layer ?? 0;
      if (!texture || layer >= (texture.depthOrArrayLayers ?? 1) || (texture.sampleCount ?? 1) !== 1)
        throw new RangeError("Missing or multisampled shadow texture layer");
      if (!device.createRenderPipeline || !device.createShaderModule || !device.createBindGroup)
        throw new Error("Shadow viewer requires WebGPU render pipelines");
      const depth = encoding === "depth-texture";
      const key = [format, encoding, !!view.flipY, !!view.invert].join("/");
      if (cached?.device !== device || cached.key !== key) {
        const module = device.createShaderModule({ code: program(depth, !!view.flipY, !!view.invert) });
        const pipeline = device.createRenderPipeline({
          label: "shadow viewer", layout: "auto", primitive: { topology: "triangle-list" },
          vertex: { module, entryPoint: "vs" }, fragment: { module, entryPoint: "fs", targets: [{ format }] }
        });
        cached = { device, key, pipeline };
      }
      const { pipeline } = cached;
      if (!pipeline.getBindGroupLayout) throw new Error("Missing WebGPU pipeline layout");
      const resource = texture.createView({
        dimension: "2d", aspect: depth ? "depth-only" : "all",
        baseArrayLayer: layer, arrayLayerCount: 1, mipLevelCount: 1
      });
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource }] });
      const pass = encoder.beginRenderPass({ label: "shadow viewer", colorAttachments: [{ view: outputView, loadOp: "load", storeOp: "store" }] });
      try {
        if (!pass.setViewport || !pass.setBindGroup) throw new Error("Missing WebGPU viewer pass methods");
        pass.setPipeline(pipeline);
        pass.setViewport(...view.viewport, 0, 1);
        pass.setBindGroup(0, group);
        pass.draw(3);
      } finally { pass.end(); }
    },
    /** WebGL2 fullscreen-triangle GPU blit overlay supporting 2D and 2D-array shadow maps. */
    drawWebGL2(gl: ShadowViewerWebGL2Context, options: ShadowViewerWebGL2Options = {}) {
      if (!visible || !read) return;
      const map = active();
      const layer = view.layer ?? 0;
      const layers = map.depthOrArrayLayers ?? 1;
      if (!map.glTexture || layer >= layers) {
        throw new RangeError("Missing WebGL2 shadow texture or layer out of range");
      }
      const isArray = map.isArrayTexture ?? layers > 1;
      const key = [isArray, !!view.flipY, !!view.invert].join("/");
      if (cachedGL?.gl !== gl || cachedGL.key !== key) {
        disposeGLCache();
        const prog = compileWebGL2Program(gl, isArray, !!view.flipY, !!view.invert);
        const vao = gl.createVertexArray();
        cachedGL = {
          gl,
          key,
          program: prog,
          vao,
          tileLoc: gl.getUniformLocation(prog, "u_tile"),
          layerLoc: isArray ? gl.getUniformLocation(prog, "u_layer") : null,
        };
      }
      const [x, y, w, h] = view.viewport;
      const outputHeight = options.outputHeight ?? gl.drawingBufferHeight;
      const glY = outputHeight !== undefined ? Math.max(0, outputHeight - (y + h)) : y;
      const unit = options.textureUnit ?? 0;

      const prevViewport = gl.getParameter && gl.VIEWPORT !== undefined ? (gl.getParameter(gl.VIEWPORT) as ArrayLike<number> | null) : null;
      const prevProgram = gl.getParameter && gl.CURRENT_PROGRAM !== undefined ? (gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null) : null;
      const prevVao = gl.getParameter && gl.VERTEX_ARRAY_BINDING !== undefined ? (gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null) : null;
      const hadDepth = gl.isEnabled?.(gl.DEPTH_TEST) ?? false;
      const hadCull = gl.isEnabled?.(gl.CULL_FACE) ?? false;
      const hadBlend = gl.isEnabled?.(gl.BLEND) ?? false;

      try {
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.CULL_FACE);
        gl.disable(gl.BLEND);
        gl.viewport(x, glY, w, h);
        gl.useProgram(cachedGL.program);
        gl.bindVertexArray(cachedGL.vao);
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(isArray ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D, map.glTexture);
        if (cachedGL.tileLoc) gl.uniform1i(cachedGL.tileLoc, unit);
        if (isArray && cachedGL.layerLoc) gl.uniform1i(cachedGL.layerLoc, layer);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      } finally {
        if (prevVao !== null) gl.bindVertexArray(prevVao);
        if (prevProgram !== null) gl.useProgram(prevProgram);
        if (prevViewport && prevViewport.length === 4) {
          gl.viewport(prevViewport[0]!, prevViewport[1]!, prevViewport[2]!, prevViewport[3]!);
        }
        if (hadDepth) gl.enable?.(gl.DEPTH_TEST);
        if (hadCull) gl.enable?.(gl.CULL_FACE);
        if (hadBlend) gl.enable?.(gl.BLEND);
      }
    },
    get disposed() { return !read; },
    dispose() {
      read = undefined;
      cached = undefined;
      disposeGLCache();
      clear();
    }
  };
}
