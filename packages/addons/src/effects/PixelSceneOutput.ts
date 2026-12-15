import { PortableShaderMaterial, type CameraLike, type Renderer, type RenderItem, type RenderTarget, type ShaderLibrary, type TextureBinding } from "@aura3d/rendering";

export interface PixelSceneOptions {
  readonly width: number;
  readonly height: number;
  readonly size: number;
  readonly depthEdge?: number;
  readonly normalEdge?: number;
  /** Supply the renderer's library for guide passes. */
  readonly shaderLibrary?: ShaderLibrary;
  /** Snap guide vertices to match retroSceneMaterial. */
  readonly retro?: boolean;
}

/** Linear, opaque inside the inner radius and transparent at the outer radius. */
export function radialGradientMask(distance: number, inner = 0, outer = 1): number {
  if (![distance, inner, outer].every(Number.isFinite) || inner < 0 || outer <= inner) throw new RangeError("Invalid radial mask");
  return Math.min(1, Math.max(0, (outer - distance) / (outer - inner)));
}

function dimensions(options: PixelSceneOptions) {
  const { width, height, size, depthEdge = 0, normalEdge = 0 } = options;
  if (![width, height, size].every(n => Number.isSafeInteger(n) && n > 0) || width * height > 16_777_216
      || ![depthEdge, normalEdge].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) throw new RangeError("Invalid pixel scene dimensions or edge strength");
  return { sourceWidth: Math.ceil(width / size), sourceHeight: Math.ceil(height / size) };
}

let serial = 0;

/** Opaque static triangle material. Borrow the texture, own and dispose the returned material.
 * Multiplying UV by clip W and dividing by interpolated W cancels perspective correction. */
export function retroSceneMaterial(library: ShaderLibrary, texture: TextureBinding, options: PixelSceneOptions): PortableShaderMaterial {
  if (texture.texture?.dimension !== "2d") throw new Error("Retro material needs a 2D texture");
  return pixelMaterial(library, { ...options, retro: true }, texture);
}

function pixelMaterial(library: ShaderLibrary, options: PixelSceneOptions, texture?: TextureBinding): PortableShaderMaterial {
  const { sourceWidth, sourceHeight } = dimensions(options);
  const snap = options.retro;
  return new PortableShaderMaterial({
    name: `pixel-scene-${serial++}`, shaderLibrary: library,
    requiredAttributes: ["a_position", texture ? "a_uv" : "a_normal"],
    uniforms: [
      ...(snap ? [{ name: "u_grid", kind: "vec2" as const, value: [sourceWidth, sourceHeight] as const }] : []),
      ...(texture ? [{ name: "u_image", kind: "texture2d" as const, value: texture }] : [])
    ],
    sources: {
      glsl: {
        vertex: `#version 300 es
precision highp float;
layout(location = 0) in vec3 a_position;
${texture ? "layout(location = 2) in vec2 a_uv;" : "layout(location = 1) in vec3 a_normal;\nuniform mat4 u_normalMatrix;"}
uniform mat4 u_modelViewProjection;
uniform mat4 u_geometryMatrix;
${snap ? "uniform vec2 u_grid;" : ""}
out vec3 v_data;
void main() {
  vec4 p = u_modelViewProjection * u_geometryMatrix * vec4(a_position, 1.0);
  ${snap ? "if (p.w > 0.000001) p.xy = (floor((p.xy / p.w * 0.5 + 0.5) * u_grid + 0.5) * 2.0 / u_grid - 1.0) * p.w;" : ""}
  gl_Position = p;
  v_data = ${texture ? "vec3(a_uv * p.w, p.w)" : "(u_normalMatrix * vec4(a_normal, 0.0)).xyz"};
}`,
        fragment: `#version 300 es
precision highp float;
in vec3 v_data;
${texture ? "uniform sampler2D u_image;" : ""}
out vec4 outColor;
void main() {
  ${texture ? `vec2 size = vec2(textureSize(u_image, 0));
  vec2 uv = (clamp(floor(v_data.xy / v_data.z * size), vec2(0.0), size - 1.0) + 0.5) / size;
  outColor = textureLod(u_image, uv, 0.0);` : "outColor = vec4(normalize(v_data) * 0.5 + 0.5, gl_FragCoord.z);"}
}`
      },
      wgsl: {
        vertex: `/* @aura3d-bindings */
struct Output { @builtin(position) position: vec4f, @location(0) data: vec3f };
@vertex fn vs_main(@location(0) position: vec3f, ${texture ? "@location(2) uv: vec2f" : "@location(1) normal: vec3f"}) -> Output {
  let p = aura.u_modelViewProjection * aura.u_geometryMatrix * vec4f(position, 1.0);
  var xy = p.xy;
  ${snap ? "if (p.w > 0.000001) { xy = (floor((p.xy / p.w * 0.5 + 0.5) * aura.u_grid + 0.5) * 2.0 / aura.u_grid - 1.0) * p.w; }" : ""}
  return Output(vec4f(xy, (p.z + p.w) * 0.5, p.w), ${texture ? "vec3f(uv * p.w, p.w)" : "(aura.u_normalMatrix * vec4f(normal, 0.0)).xyz"});
}`,
        fragment: `/* @aura3d-bindings */
@fragment fn fs_main(@builtin(position) pixel: vec4f, @location(0) data: vec3f) -> @location(0) vec4f {
  ${texture ? `let size = vec2f(textureDimensions(u_imageTexture, 0));
  let uv = (clamp(floor(data.xy / data.z * size), vec2f(0.0), size - 1.0) + 0.5) / size;
  return textureSampleLevel(u_imageTexture, u_imageSampler, uv, 0.0);` : "return vec4f(normalize(data) * 0.5 + 0.5, pixel.z);"}
}`
      }
    }
  });
}

/** Nearest resolve of equally oriented RGBA8 images. Guide RGB stores remapped unit
 * normals and alpha stores window depth. The returned frame is top row first. */
export function resolvePixelScene(options: PixelSceneOptions, color: Uint8Array, guide?: Uint8Array, bottomUp = false) {
  const { width, height, size, depthEdge = 0, normalEdge = 0 } = options;
  const { sourceWidth, sourceHeight } = dimensions(options);
  if (color.length !== sourceWidth * sourceHeight * 4 || ((normalEdge || depthEdge) && guide?.length !== color.length)) {
    throw new RangeError("Missing or incomplete pixel scene buffers");
  }
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < sourceHeight; y++) for (let x = 0; x < sourceWidth; x++) {
    const i = ((bottomUp ? sourceHeight - 1 - y : y) * sourceWidth + x) * 4;
    let edge = 0;
    if (guide) {
      for (const j of [x ? i - 4 : i, y ? i + (bottomUp ? 4 : -4) * sourceWidth : i]) {
        const depth = Math.abs(guide[i + 3]! - guide[j + 3]!) > 0;
        const normal = Math.hypot(guide[i]! - guide[j]!, guide[i + 1]! - guide[j + 1]!, guide[i + 2]! - guide[j + 2]!) > 8;
        edge = Math.max(edge, depth ? depthEdge : 0, normal ? normalEdge : 0);
      }
    }
    for (let py = y * size; py < Math.min(height, (y + 1) * size); py++) {
      for (let px = x * size; px < Math.min(width, (x + 1) * size); px++) {
        const dst = (py * width + px) * 4;
        for (let c = 0; c < 3; c++) pixels[dst + c] = color[i + c]! * (1 - edge);
        pixels[dst + 3] = color[i + 3]!;
      }
    }
  }
  return { width, height, sourceWidth, sourceHeight, pixels };
}

/** Render static opaque items at cell resolution. For retro mode use retroSceneMaterial
 * on each item and set retro on the same options to align the optional normal/depth pass. */
export async function renderPixelScene(renderer: Pick<Renderer, "device" | "render" | "renderAsync">,
  items: Iterable<RenderItem>, options: PixelSceneOptions, camera?: CameraLike) {
  const { sourceWidth, sourceHeight } = dimensions(options);
  const source = Array.from(items);
  const { device } = renderer;
  if (!device.getRenderTarget) throw new Error("Cannot restore pixel scene target");
  const previous = device.getRenderTarget();
  let target: RenderTarget | undefined;
  let material: PortableShaderMaterial | undefined;
  try {
    if (options.depthEdge || options.normalEdge) {
      if (!options.shaderLibrary) throw new Error("Edge guides require the renderer shader library");
      material = pixelMaterial(options.shaderLibrary, options);
    }
    const capture = async (draws: RenderItem[], output: RenderTarget) => {
      const input = { source: draws, target: output, camera };
      if (device.kind === "webgpu") await renderer.renderAsync(input);
      else renderer.render(input);
      device.setRenderTarget(output);
      if (device.kind === "webgl2" && device.readRenderTargetPixels) {
        const data = await device.readRenderTargetPixels({ target: output });
        if (!(data instanceof Uint8Array)) throw new Error("Expected RGBA8 scene data");
        return data;
      }
      if (device.readRenderTarget) return device.readRenderTarget({ target: output });
      if (device.readPixelsAsync) return device.readPixelsAsync(0, 0, sourceWidth, sourceHeight);
      return device.readPixels(0, 0, sourceWidth, sourceHeight);
    };
    target = device.createRenderTarget({ width: sourceWidth, height: sourceHeight, format: "rgba8", depth: true, label: "a3d.pixel-scene" });
    const color = await capture(source, target);
    const guide = material ? await capture(source.map(item => ({ ...item, material })), target) : undefined;
    return resolvePixelScene(options, color, guide, device.kind === "webgl2" || Boolean(device.readRenderTarget));
  } finally {
    try { device.setRenderTarget(previous); }
    finally { target?.dispose(); material?.dispose(); }
  }
}
