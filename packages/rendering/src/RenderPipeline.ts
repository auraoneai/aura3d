import { type RenderState, DEFAULT_RENDER_STATE, validateRenderState } from "./Material";
import {
  type DrawCommand,
  type IndexType,
  type PrimitiveTopology,
  type RenderBuffer,
  type RenderShaderProgram
} from "./RenderDevice";
import { type VertexFormat } from "./VertexFormat";

export interface RenderPipelineDescriptor {
  readonly label?: string;
  readonly shader: RenderShaderProgram;
  readonly vertexFormat: VertexFormat;
  readonly topology?: PrimitiveTopology;
  readonly renderState?: Partial<RenderState>;
  readonly requiredAttributes?: readonly string[];
}

export interface PipelineDrawDescriptor {
  readonly label?: string;
  readonly vertexBuffer: RenderBuffer;
  /** Buffers indexed by the vertex format's stream slot; slot zero falls back to vertexBuffer. */
  readonly vertexBuffers?: DrawCommand["vertexBuffers"];
  readonly vertexCount: number;
  readonly firstVertex?: number;
  readonly instanceCount?: number;
  /** GPU-written draw arguments; replaces `instanceCount`. */
  readonly indirect?: DrawCommand["indirect"];
  readonly instanceAttributes?: DrawCommand["instanceAttributes"];
  readonly indexBuffer?: RenderBuffer;
  readonly indexType?: IndexType;
  readonly indexCount?: number;
  readonly firstIndex?: number;
  readonly uniforms?: DrawCommand["uniforms"];
  readonly nativeStorageBindings?: DrawCommand["nativeStorageBindings"];
}

export class RenderPipeline {
  public readonly label: string;
  public readonly shader: RenderShaderProgram;
  public readonly vertexFormat: VertexFormat;
  public readonly topology: PrimitiveTopology;
  public readonly renderState: RenderState;
  public disposed = false;
  private readonly requiredAttributes: readonly string[];

  /**
   * Dev counter (PRD-01 Phase 6): total constructions since module load. The
   * `prd01-draw-throughput` lane asserts this stops moving after frame 2.
   */
  public static constructedCount = 0;

  constructor(descriptor: RenderPipelineDescriptor) {
    RenderPipeline.constructedCount += 1;
    if (descriptor.shader.disposed) {
      throw new Error("RenderPipeline shader must not be disposed.");
    }
    this.label = descriptor.label ?? descriptor.shader.label;
    this.shader = descriptor.shader;
    this.vertexFormat = descriptor.vertexFormat;
    this.topology = descriptor.topology ?? "triangles";
    this.renderState = validateRenderState({ ...DEFAULT_RENDER_STATE, ...(descriptor.renderState ?? {}) });
    this.requiredAttributes = descriptor.requiredAttributes ?? [...descriptor.shader.reflection.attributes.keys()];
    this.validateVertexFormat();
  }

  createDrawCommand(descriptor: PipelineDrawDescriptor): DrawCommand {
    if (this.disposed) {
      throw new Error("Cannot draw with a disposed RenderPipeline.");
    }
    if (this.shader.disposed) {
      throw new Error("Cannot draw with a disposed RenderPipeline shader.");
    }
    const command: DrawCommand = {
      label: descriptor.label ?? this.label,
      topology: this.topology,
      renderState: this.renderState,
      vertexBuffer: descriptor.vertexBuffer,
      ...(descriptor.vertexBuffers !== undefined ? { vertexBuffers: descriptor.vertexBuffers } : {}),
      vertexFormat: this.vertexFormat,
      vertexCount: descriptor.vertexCount,
      ...(descriptor.firstVertex !== undefined ? { firstVertex: descriptor.firstVertex } : {}),
      ...(descriptor.instanceCount !== undefined ? { instanceCount: descriptor.instanceCount } : {}),
      ...(descriptor.indirect !== undefined ? { indirect: descriptor.indirect } : {}),
      ...(descriptor.instanceAttributes !== undefined ? { instanceAttributes: descriptor.instanceAttributes } : {}),
      ...(descriptor.nativeStorageBindings !== undefined ? { nativeStorageBindings: descriptor.nativeStorageBindings } : {}),
      shader: this.shader,
      uniforms: descriptor.uniforms
    };
    if (descriptor.indexBuffer !== undefined) {
      Object.assign(command, {
        indexBuffer: descriptor.indexBuffer,
        indexType: descriptor.indexType,
        indexCount: descriptor.indexCount,
        ...(descriptor.firstIndex !== undefined ? { firstIndex: descriptor.firstIndex } : {})
      });
    }
    return command;
  }

  dispose(): void {
    this.disposed = true;
  }

  private validateVertexFormat(): void {
    const missing = this.requiredAttributes.filter((attribute) => !this.hasVertexAttribute(attribute));
    if (missing.length > 0) {
      throw new Error(`RenderPipeline vertex format is missing required attributes: ${missing.join(", ")}`);
    }
  }

  private hasVertexAttribute(attribute: string): boolean {
    return this.vertexFormat.attributes.some((candidate) => candidate.semantic === attribute || candidate.shaderName === attribute);
  }
}
