import { varianceShader } from "../shaders/varianceShadow";
import { DEFAULT_RENDER_STATE } from "../Material";
import type { RenderDevice, RenderShaderProgram, RenderTarget, UniformValue } from "../RenderDevice";
import { Sampler } from "../Sampler";
import type { Texture } from "../Texture";
import { TextureBinding } from "../TextureBinding";
import { VertexBuffer } from "../VertexBuffer";
import { VertexFormat } from "../VertexFormat";
import type { AtlasTile } from "./ShadowAtlas";

export interface VarianceSettings {
  readonly blurSamples: number;
  /** Unset: 2e-5 for spots, one shadow texel of depth for the sun ({@link sunVarianceSettings}). */
  readonly varianceFloor?: number;
  readonly lightBleedReduction: number;
}
export const DEFAULT_VARIANCE_SETTINGS = { blurSamples: 7, varianceFloor: 2e-5, lightBleedReduction: 0.2 } as const satisfies VarianceSettings;

/**
 * Sun settings with a default floor of one shadow texel of depth. The floor is a variance of normalized depth, and a
 * sun map spans hundreds of metres: a fixed 2e-5 stood for metres there, so shadows of crates and posts all but vanished.
 * `viewProjection` maps world to [0,1]^3 (orthographic, column-major), `size` is the map's edge in texels.
 */
export function sunVarianceSettings(settings: VarianceSettings | undefined, viewProjection: ArrayLike<number>, size: number): VarianceSettings {
  if (settings?.varianceFloor !== undefined) return settings;
  const row = (r: number): number => Math.hypot(viewProjection[r]!, viewProjection[r + 4]!, viewProjection[r + 8]!);
  const deviation = row(2) / Math.max(row(0) * size, 1e-12);
  return { ...(settings ?? DEFAULT_VARIANCE_SETTINGS), varianceFloor: Math.min(DEFAULT_VARIANCE_SETTINGS.varianceFloor, Math.max(1e-8, deviation * deviation)) };
}

export function varianceKernel({ blurSamples, varianceFloor = DEFAULT_VARIANCE_SETTINGS.varianceFloor, lightBleedReduction }: VarianceSettings) {
  if (!Number.isInteger(blurSamples) || blurSamples < 1 || blurSamples > 31 || !(blurSamples & 1)
    || !(varianceFloor >= 1e-8 && varianceFloor <= 1) || !(lightBleedReduction >= 0 && lightBleedReduction <= 0.99)) {
    throw new RangeError("SHADOW_VARIANCE_SETTINGS_INVALID");
  }
  const radius = (blurSamples - 1) / 2;
  const sigma = blurSamples / 6;
  return [radius, -0.5 / (sigma * sigma), varianceFloor, lightBleedReduction];
}

export { varianceShader };

const nearest = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });

/** One scratch target per size class, one filtered result per cascade and one for the atlas. */
export class VarianceShadowPass {
  private readonly targets = new Map<string, RenderTarget>();
  private readonly vertices = new VertexBuffer(VertexFormat.P3, 3);
  private shader?: RenderShaderProgram;

  constructor(private readonly device: RenderDevice) {
    this.vertices.setAttribute(0, "position", [-1, -1, 0]);
    this.vertices.setAttribute(1, "position", [3, -1, 0]);
    this.vertices.setAttribute(2, "position", [-1, 3, 0]);
  }

  private target(label: string, width: number, height = width): RenderTarget {
    const old = this.targets.get(label);
    if (old && !old.disposed && old.width === width && old.height === height) return old;
    old?.dispose();
    const target = this.device.createRenderTarget({ label, width, height, depth: false, format: "rgba16f" });
    this.targets.set(label, target);
    return target;
  }

  /**
   * Filters each view's `rect` of `source` into the persistent result target of `label` (other texels keep their
   * previous result). Taps clamp to `bounds` (default: the rect, so atlas tiles never bleed into each other); the
   * horizontal pass covers `horizontalRect` (default: the rect) so the vertical pass reads fresh texels. The result has
   * the source's size, which need not be square (a packed `shadows.vsm` target is twice as wide: pass each level's half
   * as `bounds` so its blur never reads the neighbouring level).
   */
  filter(source: RenderTarget, label: string, views: readonly { rect: AtlasTile["scissor"]; settings?: VarianceSettings; bounds?: AtlasTile["scissor"]; horizontalRect?: AtlasTile["scissor"] }[]): Texture {
    const width = source.width, height = source.height ?? source.width;
    const result = this.target("vsm-" + label, width, height);
    const temp = this.target(label === "atlas" ? "vsm-local-temp" : "vsm-sun-temp", width, height);
    const depth = this.device.kind === "webgpu" ? source.colorTexture : source.depthTexture;
    if (!depth) throw new Error("SHADOW_VSM_DEPTH_UNAVAILABLE");
    const previous = this.device.getRenderTarget?.() ?? null;
    try {
      for (const { rect, settings, bounds: clampRect = rect, horizontalRect = rect } of views) {
        const kernel = varianceKernel(settings ?? DEFAULT_VARIANCE_SETTINGS);
        const y = this.device.kind === "webgpu" ? height - clampRect.y - clampRect.height : clampRect.y;
        const bounds = [clampRect.x, y, clampRect.x + clampRect.width - 1, y + clampRect.height - 1];
        const draw = (src: Texture, dst: RenderTarget, axis: number[], phase: string, scissor = rect) => {
          this.device.setRenderTarget(dst);
          (this.device.drawChecked ?? this.device.draw).call(this.device, {
            label: "vsm-" + label + "-" + phase, topology: "triangles", vertexCount: 3,
            vertexBuffer: this.vertices.upload(this.device), vertexFormat: this.vertices.format,
            shader: this.shader ??= this.device.createShaderProgram(varianceShader),
            uniforms: new Map<string, UniformValue>([
              ["u_depth", new TextureBinding({ name: "u_depth", texture: src, sampler: nearest, required: true })],
              ["u_axis", axis], ["u_bounds", bounds], ["u_kernel", kernel]
            ]),
            renderState: { ...DEFAULT_RENDER_STATE, blend: false, depthTest: false, depthWrite: false, cullMode: "none", scissor }
          });
        };
        if (!settings) draw(depth, result, [0, 0], "copy");
        else {
          draw(depth, temp, [1, 0], "horizontal", horizontalRect);
          draw(temp.colorTexture, result, [0, 1], "vertical");
        }
      }
      return result.colorTexture;
    } finally { this.device.setRenderTarget(previous); }
  }

  dispose(): void {
    for (const target of this.targets.values()) target.dispose();
    this.targets.clear();
    this.shader?.dispose();
    this.vertices.dispose();
  }
}
