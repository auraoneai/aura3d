import { environmentLookupMatrix, validateEnvironmentRotation, type EnvironmentRotation } from "@aura3d/scene";
import { Geometry } from "./Geometry";
import { DEFAULT_RENDER_STATE } from "./Material";
import { type RenderDevice, RenderDeviceError, type RenderShaderProgram, type UniformValue } from "./RenderDevice";
import { RenderPipeline } from "./RenderPipeline";
import { BaseRenderPass, type RenderPassContext } from "./RenderPass";
import { ShaderModule } from "./ShaderModule";
import { createLeanCoreShaderLibrary, DEFAULT_ENVIRONMENT_BACKGROUND_SHADER_NAME, type ShaderLibrary } from "./ShaderLibraryCore";
import { TextureBinding } from "./TextureBinding";
import { VertexBuffer } from "./VertexBuffer";
import { VertexFormat } from "./VertexFormat";
import { roughnessToLod } from "./environment/workers/cpuPrefilter";
import { rendererQrFlags } from "./renderer/FrameGraph";
import { createPrd02EnvironmentBackgroundShaderLibrary } from "./environment/Prd02BackgroundShaderLibrary";

export type EnvironmentBackgroundProjection = "equirect" | "cubemap";
export type EnvironmentBackgroundEncoding = "linear" | "srgb" | "rgbe";

export interface EnvironmentBackgroundOptions {
  readonly ground?: {
    readonly origin?: readonly [number, number, number];
    readonly captureHeight: number;
    readonly radius: number;
  };
  readonly projection: EnvironmentBackgroundProjection;
  readonly texture: TextureBinding;
  readonly encoding?: EnvironmentBackgroundEncoding;
  readonly intensity?: number;
  readonly rotation?: number;
  /** Absolute orientation in radians, overriding the legacy turn value. */
  readonly orientation?: EnvironmentRotation;
  readonly outputColorSpace?: "linear" | "srgb";
  readonly inverseViewProjectionMatrix?: Float32Array | readonly number[];
  readonly shaderLibrary?: ShaderLibrary;
  /**
   * PRD-02 §8.7: blur amount 0..1 mapped to the specular cube's mip chain via
   * `roughnessToLod` (cubemap projection only). Requires `mipCount`.
   */
  readonly blurriness?: number;
  readonly mipCount?: number;
}

export const ENVIRONMENT_BACKGROUND_COLOR_RESOURCE = "environment-background-color";

const BACKGROUND_RENDER_STATE = {
  ...DEFAULT_RENDER_STATE,
  depthTest: false,
  depthWrite: false,
  cullMode: "none" as const
};

interface CachedEnvironmentDraw {
  readonly generation: number | undefined;
  readonly geometry: Geometry;
  readonly pipeline: RenderPipeline;
  unsubscribe?: () => void;
}

export class EnvironmentBackgroundPass extends BaseRenderPass {
  private static readonly shaderCaches = new WeakMap<RenderDevice, WeakMap<ShaderLibrary, ShaderModule>>();
  private static readonly drawCaches = new WeakMap<RenderDevice, Map<RenderShaderProgram, CachedEnvironmentDraw>>();
  private readonly shaderLibrary: ShaderLibrary;

  constructor(private readonly options: EnvironmentBackgroundOptions) {
    super("environment-background", [], [ENVIRONMENT_BACKGROUND_COLOR_RESOURCE]);
    this.shaderLibrary = options.shaderLibrary
      ?? (rendererQrFlags().on("A3D_QR_LIGHTING")
        ? createPrd02EnvironmentBackgroundShaderLibrary()
        : createLeanCoreShaderLibrary());
  }

  execute(context: RenderPassContext): void {
    validateEnvironmentBackgroundOptions(this.options);
    const device = context.device;
    const shader = this.getShader(device);
    // Persistent fullscreen geometry + pipeline per (device, shader) — Renderer
    // instantiates EnvironmentBackgroundPass per frame, so caching on the static
    // device map prevents leaking a 36-byte fullscreen VertexBuffer every frame.
    let deviceDraws = EnvironmentBackgroundPass.drawCaches.get(device);
    if (!deviceDraws) {
      deviceDraws = new Map<RenderShaderProgram, CachedEnvironmentDraw>();
      EnvironmentBackgroundPass.drawCaches.set(device, deviceDraws);
    }
    let cached = deviceDraws.get(shader);
    if (!cached || cached.generation !== device.generation) {
      if (cached) {
        deviceDraws.delete(shader);
        cached.unsubscribe?.();
        cached.pipeline.dispose();
        cached.geometry.dispose();
      }
      const geometry = createFullscreenTriangleGeometry();
      const pipeline = new RenderPipeline({
        label: "environment-background",
        shader,
        vertexFormat: geometry.vertexBuffer.format,
        topology: geometry.topology,
        renderState: BACKGROUND_RENDER_STATE
      });
      const nextCached: CachedEnvironmentDraw = {
        generation: device.generation,
        geometry,
        pipeline
      };
      deviceDraws.set(shader, nextCached);
      nextCached.unsubscribe = device.onDeviceLost?.(() => {
        if (deviceDraws?.get(shader) === nextCached) {
          deviceDraws.delete(shader);
        }
        nextCached.unsubscribe = undefined;
        nextCached.pipeline.dispose();
        nextCached.geometry.dispose();
      });
      cached = nextCached;
    }
    const command = cached.pipeline.createDrawCommand({
      label: "environment-background",
      vertexBuffer: cached.geometry.vertexBuffer.upload(device),
      vertexCount: cached.geometry.vertexBuffer.vertexCount,
      uniforms: createEnvironmentBackgroundUniforms(this.options)
    });
    device.draw(command);
  }

  private getShader(device: RenderDevice): RenderShaderProgram {
    let libraryCaches = EnvironmentBackgroundPass.shaderCaches.get(device);
    if (!libraryCaches) {
      libraryCaches = new WeakMap<ShaderLibrary, ShaderModule>();
      EnvironmentBackgroundPass.shaderCaches.set(device, libraryCaches);
    }
    let module = libraryCaches.get(this.shaderLibrary);
    if (!module) {
      module = ShaderModule.fromLibrary(this.shaderLibrary, DEFAULT_ENVIRONMENT_BACKGROUND_SHADER_NAME);
      libraryCaches.set(this.shaderLibrary, module);
    }
    return module.compile(device);
  }
}

export function createEnvironmentBackgroundUniforms(options: EnvironmentBackgroundOptions): ReadonlyMap<string, UniformValue> {
  validateEnvironmentBackgroundOptions(options);
  const projectionMode = options.projection === "cubemap" ? 2 : 1;
  const encoding = options.encoding ?? "linear";
  const uniforms = new Map<string, UniformValue>();
  uniforms.set(
    "u_environmentBackgroundTexture",
    options.projection === "equirect"
      ? options.texture
      : new TextureBinding({ name: "u_environmentBackgroundTexture", required: false })
  );
  uniforms.set(
    "u_environmentBackgroundCubeTexture",
    options.projection === "cubemap"
      ? options.texture
      : new TextureBinding({ name: "u_environmentBackgroundCubeTexture", required: false })
  );
  uniforms.set("u_environmentBackgroundProjection", projectionMode);
  const ground = options.ground;
  uniforms.set("u_environmentGround", [...(ground?.origin ?? [0,0,0]), ground?.captureHeight ?? 0]);
  uniforms.set("u_environmentGroundRadius", ground?.radius ?? 0);
  uniforms.set("u_environmentBackgroundRotation", options.rotation ?? 0);
  uniforms.set("u_environmentBackgroundOrientation", environmentLookupMatrix(options.orientation ?? (options.rotation ?? 0) * 2 * Math.PI));
  uniforms.set("u_environmentBackgroundIntensity", options.intensity ?? 1);
  uniforms.set("u_environmentBackgroundEncoding", backgroundEncodingUniform(encoding));
  const lod = backgroundLodUniform(options);
  uniforms.set("u_environmentBackgroundLod", lod);
  uniforms.set("u_outputColorSpace", (options.outputColorSpace ?? "srgb") === "srgb" ? 1 : 0);
  uniforms.set("u_environmentBackgroundInverseViewProjection", toMat4Uniform(options.inverseViewProjectionMatrix, "inverseViewProjectionMatrix"));
  return uniforms;
}

function createFullscreenTriangleGeometry(): Geometry {
  const vertices = new VertexBuffer(VertexFormat.P3, 3);
  vertices.setAttribute(0, "position", [-1, -1, 0]);
  vertices.setAttribute(1, "position", [3, -1, 0]);
  vertices.setAttribute(2, "position", [-1, 3, 0]);
  return new Geometry(vertices, null, "triangles", { min: [-1, -1, 0], max: [3, 3, 0] });
}

function finiteGroundUniform(value: number): boolean {
  return Number.isFinite(value) && Number.isFinite(Math.fround(value));
}

function validateEnvironmentBackgroundOptions(options: EnvironmentBackgroundOptions): void {
  const ground = options.ground;
  if (ground && (!(Math.fround(ground.captureHeight) > 0 && finiteGroundUniform(ground.captureHeight))
    || !(Math.fround(ground.radius) > 0 && finiteGroundUniform(ground.radius))
    || (ground.origin && (ground.origin.length !== 3 || !ground.origin.every(finiteGroundUniform))))) {
    throw new RenderDeviceError("Invalid environment ground projection", "ENVIRONMENT_BACKGROUND_CONTRACT", {});
  }
  if (options.projection !== "equirect" && options.projection !== "cubemap") {
    throw new RenderDeviceError("Environment background projection must be equirect or cubemap", "ENVIRONMENT_BACKGROUND_CONTRACT", {
      projection: options.projection
    });
  }
  const validation = options.texture.validate();
  if (!options.texture.texture) {
    throw new RenderDeviceError("Environment background requires a texture binding", "ENVIRONMENT_BACKGROUND_CONTRACT", {
      projection: options.projection,
      diagnostics: ["Missing required texture: environment background"]
    });
  }
  if (!validation.ok) {
    throw new RenderDeviceError("Environment background texture binding validation failed", "ENVIRONMENT_BACKGROUND_CONTRACT", {
      projection: options.projection,
      diagnostics: validation.diagnostics
    });
  }
  if (options.projection === "cubemap" && options.texture.texture.dimension !== "cube") {
    throw new RenderDeviceError("Cubemap environment background requires a cube texture", "ENVIRONMENT_BACKGROUND_CONTRACT", {
      textureDimension: options.texture.texture.dimension
    });
  }
  if (options.projection === "equirect" && options.texture.texture.dimension !== "2d") {
    throw new RenderDeviceError("Equirect environment background requires a 2D panorama texture", "ENVIRONMENT_BACKGROUND_CONTRACT", {
      textureDimension: options.texture.texture.dimension
    });
  }
  if (options.intensity !== undefined && (!Number.isFinite(options.intensity) || options.intensity < 0)) {
    throw new RenderDeviceError("Environment background intensity must be finite and non-negative", "ENVIRONMENT_BACKGROUND_CONTRACT", {
      intensity: options.intensity
    });
  }
  if (options.orientation !== undefined) validateEnvironmentRotation(options.orientation);
  if (options.rotation !== undefined && !Number.isFinite(options.rotation)) {
    throw new RenderDeviceError("Environment background rotation must be finite", "ENVIRONMENT_BACKGROUND_CONTRACT", {
      rotation: options.rotation
    });
  }
  const outputColorSpace = options.outputColorSpace ?? "srgb";
  if (outputColorSpace !== "linear" && outputColorSpace !== "srgb") {
    throw new RenderDeviceError("Environment background outputColorSpace must be linear or srgb", "ENVIRONMENT_BACKGROUND_CONTRACT", {
      outputColorSpace
    });
  }
  backgroundLodUniform(options);
  backgroundEncodingUniform(options.encoding ?? "linear");
  toMat4Uniform(options.inverseViewProjectionMatrix, "inverseViewProjectionMatrix");
}

function backgroundLodUniform(options: EnvironmentBackgroundOptions): number {
  const blurriness = options.blurriness ?? 0;
  if (!Number.isFinite(blurriness) || blurriness < 0 || blurriness > 1) {
    throw new RenderDeviceError("Environment background blurriness must be finite in [0, 1]", "ENVIRONMENT_BACKGROUND_CONTRACT", {
      blurriness: options.blurriness
    });
  }
  if (blurriness === 0) return 0;
  const mipCount = options.mipCount ?? options.texture.texture?.mipLevels.length ?? 1;
  return roughnessToLod(blurriness, Math.max(1, mipCount));
}

function backgroundEncodingUniform(encoding: EnvironmentBackgroundEncoding): number {
  switch (encoding) {
    case "linear":
    case "srgb":
      return 0;
    case "rgbe":
      return 2;
    default:
      throw new RenderDeviceError("Environment background encoding must be linear, srgb, or rgbe", "ENVIRONMENT_BACKGROUND_CONTRACT", {
        encoding
      });
  }
}

function toMat4Uniform(value: Float32Array | readonly number[] | undefined, label: string): Float32Array {
  const source = value ?? [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1
  ];
  if (source.length !== 16 || !Array.from(source).every(Number.isFinite)) {
    throw new RenderDeviceError("Environment background inverse view-projection matrix must contain 16 finite numbers", "ENVIRONMENT_BACKGROUND_CONTRACT", {
      label,
      matrixLength: source.length
    });
  }
  return new Float32Array(source);
}
