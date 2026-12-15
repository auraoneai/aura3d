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

function validate(view: ShadowView) {
  const [x,y,w,h] = view.viewport;
  if (typeof view.light !== "string" || !view.light.trim() || view.viewport.length !== 4 || !Number.isSafeInteger(view.layer ?? 0) || (view.layer ?? 0) < 0 ||
      !view.viewport.every(Number.isSafeInteger) || x < 0 || y < 0 || w < 1 || h < 1)
    throw new RangeError("Invalid shadow viewer selection");
  return { ...view, viewport: [x,y,w,h] as const };
}

/**
 * Resolve by light id at draw time so reallocating a shadow target cannot leave a stale view.
 * The caller owns textures and submits the command encoder after recording the overlay.
 */
export function shadowViewer(resolve: (light: string) => ShadowViewMap | undefined, selection: ShadowView) {
  let read: typeof resolve | undefined = resolve;
  let view = validate(selection);
  let cached: { device: WebGPUDeviceLike; key: string; pipeline: Pipeline } | undefined;
  let visible = true;
  let clearOverlay: (() => void) | undefined;
  function clear() {
    const erase = clearOverlay;
    clearOverlay = undefined;
    erase?.();
  }
  function active() {
    if (!read) throw new Error("Shadow viewer disposed");
    const map = read(view.light);
    if (!map) throw new Error("Missing shadow map for " + view.light);
    if (![map.width,map.height].every(n => Number.isSafeInteger(n) && n > 0)) throw new RangeError("Invalid shadow map dimensions");
    if (map.encoding !== "depth-texture" && map.encoding !== "encoded-color-depth") throw new RangeError("Invalid shadow map encoding");
    return map;
  }
  function sampler() {
    const { width, height, pixels, encoding } = active();
    const channels = encoding === "depth-texture" ? 1 : 4;
    const { layer = 0, flipY, invert } = view;
    const base = layer*width*height;
    if (!pixels || pixels.length < (base+width*height)*channels) throw new RangeError("Missing shadow map readback layer");
    return (u: number, v: number) => {
      if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) throw new RangeError("Invalid shadow map UV");
      const x = Math.min(width-1,Math.floor(u*width));
      const y = Math.min(height-1,Math.floor(v*height));
      const value = pixels[(base+(flipY ? height-1-y : y)*width+x)*channels]! / (pixels instanceof Uint8Array ? 255 : 1);
      return invert ? 1-value : value;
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
    sample(u: number, v: number) { return sampler()(u,v); },
    /** CPU readback overlay, suitable for a separate transparent debugging canvas. */
    draw(context: Pick<CanvasRenderingContext2D, "createImageData" | "putImageData"> & Partial<Pick<CanvasRenderingContext2D, "clearRect">>) {
      if (!visible || !read) return;
      const sample = sampler();
      const [x,y,w,h] = view.viewport;
      const image = context.createImageData(w,h);
      for (let j=0; j<h; j++) for (let i=0; i<w; i++) {
        const offset = 4*(j*w+i);
        image.data.fill(Math.round(255*sample((i+0.5)/w,(j+0.5)/h)),offset,offset+3);
        image.data[offset+3] = 255;
      }
      clear();
      context.putImageData(image,x,y);
      if (context.clearRect) clearOverlay = () => context.clearRect?.(x, y, w, h);
    },
    drawGPU(device: WebGPUDeviceLike, encoder: Encoder, outputView: unknown, format: string) {
      if (!visible || !read) return;
      const {texture,encoding} = active();
      const layer = view.layer ?? 0;
      if (!texture || layer >= (texture.depthOrArrayLayers ?? 1) || (texture.sampleCount ?? 1) !== 1)
        throw new RangeError("Missing or multisampled shadow texture layer");
      if (!device.createRenderPipeline || !device.createShaderModule || !device.createBindGroup)
        throw new Error("Shadow viewer requires WebGPU render pipelines");
      const depth = encoding === "depth-texture";
      const key = [format,encoding,!!view.flipY,!!view.invert].join("/");
      if (cached?.device !== device || cached.key !== key) {
        const module = device.createShaderModule({code: program(depth, !!view.flipY, !!view.invert)});
        const pipeline = device.createRenderPipeline({
          label: "shadow viewer", layout: "auto", primitive: {topology: "triangle-list"},
          vertex: {module,entryPoint: "vs"}, fragment: {module,entryPoint: "fs",targets:[{format}]}
        });
        cached = { device,key,pipeline };
      }
      const {pipeline} = cached;
      if (!pipeline.getBindGroupLayout) throw new Error("Missing WebGPU pipeline layout");
      const resource = texture.createView({dimension:"2d", aspect:depth ? "depth-only" : "all",
        baseArrayLayer: layer, arrayLayerCount: 1, mipLevelCount: 1});
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries:[{ binding:0,resource }] });
      const pass = encoder.beginRenderPass({label:"shadow viewer",colorAttachments:[{view:outputView,loadOp:"load",storeOp:"store"}]});
      try {
        if (!pass.setViewport || !pass.setBindGroup) throw new Error("Missing WebGPU viewer pass methods");
        pass.setPipeline(pipeline);
        pass.setViewport(...view.viewport,0,1);
        pass.setBindGroup(0,group);
        pass.draw(3);
      } finally { pass.end(); }
    },
    get disposed() { return !read; },
    dispose() { read = undefined; cached = undefined; clear(); }
  };
}
