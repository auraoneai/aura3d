/**
 * WebGL2 transform-feedback simulation for `effects.gpuParticles` (`GpuComputeParticleRunner`).
 *
 * Two renderer-owned vertex buffers ping-pong, each holding one 128-byte record per particle slot (16 floats of
 * simulation state, then the 16-float §6.2.1 instance). Every frame one `drawArrays(POINTS, 0, count)` with
 * RASTERIZER_DISCARD runs `GPU_PARTICLES_TF_VERTEX_*_GLSL` over every slot of the read buffer and captures the next
 * records into the write buffer (`transformFeedbackVaryings(..., INTERLEAVED_ATTRIBS)`); the buffers then swap. The
 * particle draw reads the instance half of the fresh buffer as instanced attributes. Every requested slot simulates on
 * the GPU; nothing is read back. Slots written on the CPU (`emitBurst`, `reset`, `setParticleState`) are uploaded into
 * the read buffer before the step.
 *
 * GL state: the step binds its own program, VAO, transform-feedback object and (depth variant) a texture + sampler on
 * one unit, then restores the bindings it touched and invalidates the device state cache.
 */

import type { RenderBuffer } from "../RenderDevice";
import type { Texture } from "../Texture";
import {
  GPU_PARTICLES_TF_ATTRIBUTES,
  GPU_PARTICLES_TF_FRAGMENT_GLSL,
  GPU_PARTICLES_TF_RECORD_BYTES,
  GPU_PARTICLES_TF_RECORD_FLOATS,
  GPU_PARTICLES_TF_VARYINGS,
  GPU_PARTICLES_TF_VERTEX_DEPTH_GLSL,
  GPU_PARTICLES_TF_VERTEX_GROUND_GLSL
} from "./GpuParticleTransformFeedback.glsl";
import { GPU_PARTICLE_STRIDE_FLOATS } from "./GpuComputeParticles";

/** What the TF simulation needs from the WebGL2 device (see `webgl2TransformFeedbackHost`). */
export interface TransformFeedbackParticleHost {
  readonly gl: WebGL2RenderingContext;
  /** Renderer-owned vertex buffer, so the particle draw can bind it as instance attributes. */
  createBuffer(byteLength: number, data: Float32Array): RenderBuffer;
  updateBuffer(buffer: RenderBuffer, byteOffset: number, data: Float32Array): void;
  /** Native buffer of a renderer buffer. */
  nativeBuffer(buffer: RenderBuffer): WebGLBuffer;
  /** Native texture of a renderer texture (the scene depth copy). */
  nativeTexture(texture: Texture): WebGLTexture;
  /** The step changed GL bindings behind the device's back. */
  invalidateState(): void;
}

interface TfProgram {
  readonly program: WebGLProgram;
  readonly params: WebGLUniformLocation | null;
  readonly depth: WebGLUniformLocation | null;
}

/** Texture unit the depth variant samples on (high, so it never aliases a unit the forward draws keep bound). */
const DEPTH_UNIT = 7;

export class TransformFeedbackParticleSim {
  readonly buffers: readonly [RenderBuffer, RenderBuffer];
  /** Index of the buffer holding the latest records (the one the draw reads). */
  private current = 0;
  private readonly vaos: [WebGLVertexArrayObject, WebGLVertexArrayObject];
  private readonly feedback: WebGLTransformFeedback;
  private readonly sampler: WebGLSampler;
  private ground: TfProgram | null = null;
  private depth: TfProgram | null = null;
  private disposed = false;
  /** Steps run (diagnostics/tests). */
  steps = 0;

  constructor(private readonly host: TransformFeedbackParticleHost, readonly count: number, initialState: Float32Array) {
    const gl = host.gl;
    const records = packRecords(initialState, 0, count);
    const a = host.createBuffer(count * GPU_PARTICLES_TF_RECORD_BYTES, records);
    let b: RenderBuffer | null = null;
    try {
      b = host.createBuffer(count * GPU_PARTICLES_TF_RECORD_BYTES, records);
      this.buffers = [a, b];
      const feedback = gl.createTransformFeedback();
      const sampler = gl.createSampler();
      if (!feedback || !sampler) throw new Error("transform feedback object allocation failed");
      this.feedback = feedback;
      this.sampler = sampler;
      gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.samplerParameteri(sampler, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.samplerParameteri(sampler, gl.TEXTURE_COMPARE_MODE, gl.NONE);
      this.vaos = [this.createVao(a), this.createVao(b)];
    } catch (error) {
      a.dispose();
      b?.dispose();
      throw error;
    } finally {
      host.invalidateState();
    }
  }

  /** The buffer holding the latest records; the draw reads its instance half (offset 64, stride 128). */
  get output(): RenderBuffer {
    return this.buffers[this.current]!;
  }

  /** Upload CPU-written slots `[start, end)` of a `GpuComputeParticleSystem` storage buffer into the latest records. */
  uploadSlots(storage: Float32Array, start: number, end: number): void {
    const s = Math.max(0, start), e = Math.min(this.count, end);
    if (e <= s) return;
    this.host.updateBuffer(this.output, s * GPU_PARTICLES_TF_RECORD_BYTES, packRecords(storage, s, e));
  }

  /**
   * Advance every slot once: read the latest records, write the other buffer, swap. `params` is the 84-float
   * `SceneParticleParams` block; `depthTexture` selects the depth-collision variant.
   */
  step(params: Float32Array, depthTexture: Texture | null): void {
    if (this.disposed) throw new Error("TransformFeedbackParticleSim is disposed");
    const gl = this.host.gl;
    const program = depthTexture ? (this.depth ??= this.compile(true)) : (this.ground ??= this.compile(false));
    const read = this.current;
    const write = 1 - read;
    const depthHandle = depthTexture ? this.host.nativeTexture(depthTexture) : null;
    const target = this.host.nativeBuffer(this.buffers[write]!);
    const previous = {
      program: gl.getParameter(gl.CURRENT_PROGRAM) as WebGLProgram | null,
      vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null,
      feedback: gl.getParameter(gl.TRANSFORM_FEEDBACK_BINDING) as WebGLTransformFeedback | null,
      unit: gl.getParameter(gl.ACTIVE_TEXTURE) as number,
      discard: gl.isEnabled(gl.RASTERIZER_DISCARD),
      arrayBuffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null
    };
    let previousTexture: WebGLTexture | null = null;
    let previousSampler: WebGLSampler | null = null;
    try {
      // WebGL rejects a draw whose transform-feedback buffer is also bound elsewhere (the last particle draw may have
      // left it on ARRAY_BUFFER).
      gl.bindBuffer(gl.ARRAY_BUFFER, null);
      gl.useProgram(program.program);
      gl.uniform4fv(program.params, params);
      if (depthHandle) {
        gl.activeTexture(gl.TEXTURE0 + DEPTH_UNIT);
        previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
        previousSampler = gl.getParameter(gl.SAMPLER_BINDING) as WebGLSampler | null;
        gl.bindTexture(gl.TEXTURE_2D, depthHandle);
        gl.bindSampler(DEPTH_UNIT, this.sampler);
        gl.uniform1i(program.depth, DEPTH_UNIT);
      }
      gl.bindVertexArray(this.vaos[read]!);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, this.feedback);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, target);
      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, this.count);
      gl.endTransformFeedback();
      this.current = write;
      this.steps += 1;
    } finally {
      if (!previous.discard) gl.disable(gl.RASTERIZER_DISCARD);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, previous.feedback);
      gl.bindVertexArray(previous.vao);
      if (depthHandle) {
        gl.bindTexture(gl.TEXTURE_2D, previousTexture);
        gl.bindSampler(DEPTH_UNIT, previousSampler);
      }
      gl.activeTexture(previous.unit);
      gl.useProgram(previous.program);
      gl.bindBuffer(gl.ARRAY_BUFFER, previous.arrayBuffer);
      this.host.invalidateState();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.host.gl;
    for (const vao of this.vaos) gl.deleteVertexArray(vao);
    gl.deleteTransformFeedback(this.feedback);
    gl.deleteSampler(this.sampler);
    if (this.ground) gl.deleteProgram(this.ground.program);
    if (this.depth) gl.deleteProgram(this.depth.program);
    for (const buffer of this.buffers) if (!buffer.disposed) buffer.dispose();
    this.host.invalidateState();
  }

  private createVao(buffer: RenderBuffer): WebGLVertexArrayObject {
    const gl = this.host.gl;
    const vao = gl.createVertexArray();
    if (!vao) throw new Error("vertex array allocation failed");
    const previousVao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
    const previousBuffer = gl.getParameter(gl.ARRAY_BUFFER_BINDING) as WebGLBuffer | null;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.host.nativeBuffer(buffer));
    for (let i = 0; i < GPU_PARTICLES_TF_ATTRIBUTES.length; i += 1) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, GPU_PARTICLES_TF_RECORD_BYTES, i * 16);
    }
    gl.bindVertexArray(previousVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, previousBuffer);
    return vao;
  }

  private compile(depth: boolean): TfProgram {
    const gl = this.host.gl;
    const shader = (type: number, source: string): WebGLShader => {
      const handle = gl.createShader(type);
      if (!handle) throw new Error("shader allocation failed");
      gl.shaderSource(handle, source);
      gl.compileShader(handle);
      if (!gl.getShaderParameter(handle, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(handle);
        gl.deleteShader(handle);
        throw new Error(`transform-feedback particle shader failed to compile: ${log ?? "no log"}`);
      }
      return handle;
    };
    const vertex = shader(gl.VERTEX_SHADER, depth ? GPU_PARTICLES_TF_VERTEX_DEPTH_GLSL : GPU_PARTICLES_TF_VERTEX_GROUND_GLSL);
    const fragment = shader(gl.FRAGMENT_SHADER, GPU_PARTICLES_TF_FRAGMENT_GLSL);
    const program = gl.createProgram();
    if (!program) throw new Error("program allocation failed");
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    GPU_PARTICLES_TF_ATTRIBUTES.forEach((name, location) => gl.bindAttribLocation(program, location, name));
    gl.transformFeedbackVaryings(program, GPU_PARTICLES_TF_VARYINGS as string[], gl.INTERLEAVED_ATTRIBS);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program);
      gl.deleteProgram(program);
      throw new Error(`transform-feedback particle program failed to link: ${log ?? "no log"}`);
    }
    return { program, params: gl.getUniformLocation(program, "u_p[0]") ?? gl.getUniformLocation(program, "u_p"), depth: depth ? gl.getUniformLocation(program, "u_sceneDepth") : null };
  }
}

/** Interleave storage slots `[start, end)` into 32-float records (state, then the instance half left zero). */
export function packRecords(storage: Float32Array, start: number, end: number): Float32Array {
  const out = new Float32Array(Math.max(0, end - start) * GPU_PARTICLES_TF_RECORD_FLOATS);
  for (let i = start; i < end; i += 1) {
    out.set(storage.subarray(i * GPU_PARTICLE_STRIDE_FLOATS, i * GPU_PARTICLE_STRIDE_FLOATS + 16), (i - start) * GPU_PARTICLES_TF_RECORD_FLOATS);
  }
  return out;
}

/** Capabilities the TF path needs; false on a context that lacks transform feedback or enough interleaved varyings. */
export function supportsTransformFeedbackParticles(gl: WebGL2RenderingContext): boolean {
  if (typeof gl.createTransformFeedback !== "function" || typeof gl.transformFeedbackVaryings !== "function") return false;
  const components = gl.getParameter(gl.MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS) as number;
  const vertexUnits = gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS) as number;
  return components >= GPU_PARTICLES_TF_RECORD_FLOATS && vertexUnits > DEPTH_UNIT;
}
