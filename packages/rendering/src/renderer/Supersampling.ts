import { RenderDeviceError, type RenderBuffer, type RenderDevice, type RenderShaderProgram, type RenderTarget, type ShaderSources, type UniformValue } from "../RenderDevice";
import type { RenderItem } from "../ForwardPass";
import { Sampler } from "../Sampler";
import { TextureBinding } from "../TextureBinding";
import { VertexFormat } from "../VertexFormat";

type Matrix = Float32Array | readonly number[];

/** A centered Hammersley set, stratified on each axis. No frame-index dependence. */
export function ssaaOffsets(level = 2): readonly (readonly [number, number])[] {
  if (!Number.isInteger(level) || level < 0 || level > 5) throw new RangeError("SSAA sampleLevel must be an integer from 0 to 5");
  const count = 2 ** level;
  return Array.from({ length: count }, (_, i) => {
    let reverse = 0;
    for (let bit = 0; bit < level; bit++) reverse = reverse * 2 + ((i >> bit) & 1);
    // Scramble alternating bits to avoid clustering on the primary diagonal.
    reverse ^= (count - 1) & 0b010101;
    return [(i + .5) / count - .5, (reverse + .5) / count - .5] as const;
  });
}

/** Only frame-local copies are changed. Keep references stable for already planned passes. */
export function prepareSsaa(level: number, items: readonly RenderItem[], vp: Matrix, projection?: Matrix) {
  const offsets = ssaaOffsets(level);
  let sample = 0;
  const matrices: { base: Matrix; raster: Float32Array }[] = [];
  function track(base: Matrix) {
    const raster = new Float32Array(base);
    matrices.push({ base, raster });
    return raster;
  }
  return {
    offsets,
    viewProjection: track(vp),
    projection: projection && track(projection),
    // Frame callbacks may advance animation or release draw resources. Run each once.
    items: items.map((item): RenderItem => ({
      ...item,
      ...(item.modelViewProjectionMatrix ? { modelViewProjectionMatrix: track(item.modelViewProjectionMatrix) } : {}),
      ...(item.onBeforeRender ? { onBeforeRender: (draw: RenderItem) => {
        if (sample === 0) item.onBeforeRender!(draw);
      } } : {}),
      ...(item.onAfterRender ? { onAfterRender: (draw: RenderItem) => {
        if (sample === offsets.length - 1) item.onAfterRender!(draw);
      } } : {})
    })),
    shift(x: number, y: number, index = 0) {
      sample = index;
      // Add the homogeneous w row to x/y, including for orthographic cameras.
      for (const { base, raster } of matrices) {
        for (let i = 0; i < 16; i += 4) {
          raster[i] = base[i]! + x * base[i + 3]!;
          raster[i + 1] = base[i + 1]! + y * base[i + 3]!;
        }
      }
    }
  };
}

const sources: ShaderSources = {
  label: "a3d_ssaa_mean",
  marker: "@aura3d-shader:ssaa_mean",
  vertex: `#version 300 es
// @aura3d-shader:ssaa_mean
layout(location = 0) in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`,
  fragment: `#version 300 es
// @aura3d-shader:ssaa_mean
precision highp float;
uniform highp sampler2D u_previous;
uniform highp sampler2D u_current;
uniform float u_weight;
out vec4 outColor;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  outColor = mix(texelFetch(u_previous, p, 0), texelFetch(u_current, p, 0), u_weight);
}`,
  webgpu: {
    vertex: `// @aura3d-shader:ssaa_mean
/* @aura3d-bindings */
@vertex fn vs_main(@location(0) position: vec2<f32>) -> @builtin(position) vec4<f32> {
  return vec4<f32>(position, 0.0, 1.0);
}`,
    fragment: `// @aura3d-shader:ssaa_mean
/* @aura3d-bindings */
@fragment fn fs_main(@builtin(position) position: vec4<f32>) -> @location(0) vec4<f32> {
  let p = vec2<i32>(position.xy);
  return mix(textureLoad(u_previousTexture, p, 0), textureLoad(u_currentTexture, p, 0), aura.u_weight);
}`
  },
  portableBindings: [
    { name: "u_previous", kind: "texture2d", required: true },
    { name: "u_current", kind: "texture2d", required: true },
    { name: "u_weight", kind: "float", required: true }
  ]
};

/** Average linear scene color before the one post chain. The last sample supplies depth. */
export class SupersamplingPass {
  private readonly targets: RenderTarget[] = [];
  private triangle?: RenderBuffer;
  private shader?: RenderShaderProgram;
  private readonly format = new VertexFormat([{ semantic: "position", components: 2, offset: 0 }], 8);
  private readonly sampler = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });

  constructor(private readonly device: RenderDevice) {}

  execute(frame: ReturnType<typeof prepareSsaa>, scene: RenderTarget, clear: () => void,
    publish: (matrix: Float32Array) => void, drawScene: () => void): void {
    const { width, height } = scene;
    if (frame.offsets.length === 1) return drawScene();
    if ((scene.sampleCount ?? 1) !== 1) throw new RenderDeviceError("SSAA needs single-sample scene color", "SSAA_TARGET_INVALID");
    if (this.targets.some(t => t.disposed || t.width !== width || t.height !== height)) this.releaseTargets();
    while (this.targets.length < 2) {
      this.targets.push(this.device.createRenderTarget({ width, height, format: "rgba16f", sampleCount: 1, depth: false, label: "ssaa.mean" }));
    }
    let previous = scene;
    try {
      for (const [index, [x, y]] of frame.offsets.entries()) {
        if (index) {
          this.device.setRenderTarget(scene);
          clear();
        }
        frame.shift(-2 * x / width, -2 * y / height, index);
        publish(frame.viewProjection);
        drawScene();
        const next = this.targets[index % 2]!;
        this.mean(previous, scene, next, 1 / (index + 1));
        previous = next;
      }
      if (this.device.copyRenderTargetColorRegion && scene.colorTexture.format === previous.colorTexture.format) {
        this.device.copyRenderTargetColorRegion(previous, scene, { sourceX: 0, sourceY: 0, destinationX: 0, destinationY: 0, width, height });
      } else {
        this.mean(previous, previous, scene, 1);
      }
    } finally {
      frame.shift(0, 0);
      publish(frame.viewProjection);
      this.device.setRenderTarget(scene);
    }
  }

  private mean(previous: RenderTarget, current: RenderTarget, output: RenderTarget, weight: number) {
    const device = this.device;
    this.shader ??= device.createShaderProgram(sources);
    this.triangle ??= device.createBuffer("vertex", 24, new Float32Array([-1, -1, 3, -1, -1, 3]));
    device.setRenderTarget(output);
    const draw = device.drawChecked?.bind(device) ?? device.draw.bind(device);
    draw({
      label: "ssaa.mean", topology: "triangles", vertexBuffer: this.triangle, vertexCount: 3, vertexFormat: this.format,
      renderState: { depthTest: false, depthWrite: false, cullMode: "none", blend: false, depthCompare: "always" },
      shader: this.shader,
      uniforms: new Map<string, UniformValue>([
        ["u_previous", new TextureBinding({ name: "u_previous", texture: previous.colorTexture, sampler: this.sampler })],
        ["u_current", new TextureBinding({ name: "u_current", texture: current.colorTexture, sampler: this.sampler })],
        ["u_weight", weight]
      ])
    });
  }

  private releaseTargets() {
    for (const target of this.targets) target.dispose();
    this.targets.length = 0;
  }

  dispose() {
    this.releaseTargets();
    this.triangle?.dispose();
    this.shader?.dispose();
  }
}
