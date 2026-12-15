import { Sampler, Texture, TextureBinding, VertexFormat } from "@aura3d/rendering";
import type { RenderBuffer, RenderDevice, RenderShaderProgram, UniformValue } from "@aura3d/rendering";
import { normalizeGeometryAttributes, type AuraCustomGeometrySpec } from "../RootGeometry.js";
import { createAuraCurveFrameSampler, type AuraMeshCurve, type AuraMeshDeformOptions } from "./MeshModifiers.js";
import { curveModifierShaders, type AuraCurvePass } from "./CurveModifierShaders.js";

export interface AuraCurveInstance {
  /** Zero-based index into curves. Defaults to the first path. */
  readonly curve?: number;
  /** Normalized start parameter. Negative values move backwards. */
  readonly offset?: number;
  /** Fraction of the path occupied by the source range. Defaults to 1. */
  readonly span?: number;
  /** Wrap the parameter at whole turns instead of clamping to the path endpoints. */
  readonly loop?: boolean;
}

export interface AuraCurveModifierGPUOptions extends Pick<AuraMeshDeformOptions, "axis" | "range" | "up"> {
  readonly curves: readonly AuraMeshCurve[];
  readonly instances: readonly AuraCurveInstance[];
  /** Uniform parameter intervals per path. Defaults to 1024. */
  readonly segments?: number;
}

export interface AuraCurveModifierGPU {
  /** Call once before any passes of each frame, even when motion has stopped. Instance count is fixed. */
  update(instances: readonly AuraCurveInstance[]): void;
  /**
   * Draw into the active target using column-major object-to-clip matrices (GL depth).
   * Color is unlit RGBA. Shadow writes hardware depth and grayscale depth using a light matrix.
   * Motion writes signed UV displacement, current minus previous, to a floating-point target.
   */
  draw(pass: AuraCurvePass, projection: Float32Array, options?: {
    readonly previousProjection?: Float32Array;
    readonly color?: readonly [number, number, number, number];
  }): void;
  dispose(): void;
}

function canonicalPositions(positions: Float32Array, options: AuraCurveModifierGPUOptions): Float32Array {
  const axis = options.axis ?? "z";
  const k = ["x", "y", "z"].indexOf(axis);
  if (k < 0) throw new Error("Curve axis must be x, y or z.");
  let min = Infinity;
  let max = -Infinity;
  for (let i = k; i < positions.length; i += 3) {
    min = Math.min(min, positions[i]!);
    max = Math.max(max, positions[i]!);
  }
  if (options.range) [min, max] = options.range;
  if (!(max > min) || !Number.isFinite(max - min)) throw new Error("Invalid curve input range.");
  const packed = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    packed[i] = positions[i + (k === 0 ? 1 : 0)]!;
    packed[i + 1] = positions[i + (k === 2 ? 1 : 2)]!;
    packed[i + 2] = (positions[i + k]! - min) / (max - min);
  }
  if (!packed.every(Number.isFinite)) throw new Error("Curve positions exceed float32 range.");
  return packed;
}

function frameTable(options: AuraCurveModifierGPUOptions, width: number): Float32Array {
  const data = new Float32Array(width * options.curves.length * 12);
  for (const [index, curve] of options.curves.entries()) {
    const sample = createAuraCurveFrameSampler({ curve, axis: options.axis, up: options.up });
    for (let i = 0; i < width; i++) {
      const frame = sample(i / (width - 1));
      const start = (index * width * 3 + i) * 4;
      data.set(frame.origin, start);
      data.set(frame.first, start + width * 4);
      data.set(frame.second, start + width * 8);
    }
  }
  if (!data.every(Number.isFinite)) throw new Error("Curve frame exceeds float32 range.");
  return data;
}

/**
 * Create a device-owned instanced triangle draw for a static set of curves. Only positions
 * and indices are consumed. The caller owns pass scheduling and the device, and must
 * dispose the returned handle before replacing the device or changing path shapes.
 */
export function createAuraCurveModifierGPU(device: RenderDevice, source: AuraCustomGeometrySpec, options: AuraCurveModifierGPUOptions): AuraCurveModifierGPU {
  const { positions, vertexCount, indices } = normalizeGeometryAttributes(source);
  if ((source.topology ?? "triangles") !== "triangles" || vertexCount < 3 || (indices?.length ?? vertexCount) % 3 ||
      source.groups?.length || source.drawRange || source.morphTargets?.length) {
    throw new Error("GPU curve modifier needs whole, ungrouped triangles without morph targets.");
  }
  const width = (options.segments ?? 1024) + 1;
  const count = options.instances.length;
  const paths = options.curves.length;
  if (!Number.isInteger(width) || width < 2 || width > 8192 || !count || count > 8192 || !paths || paths * 3 > 8192) {
    throw new Error("Invalid curve table dimensions. Each texture dimension must be between 1 and 8192.");
  }
  const vertices = canonicalPositions(positions, options);
  const pending = new Float32Array(count * 4);
  function pack(instances: readonly AuraCurveInstance[]): void {
    if (instances.length !== count) throw new Error("Curve instance count cannot change.");
    for (let i = 0; i < count; i++) {
      const { curve = 0, offset = 0, span = 1, loop = false } = instances[i]!;
      if (!Number.isInteger(curve) || curve < 0 || curve >= paths) throw new Error("Invalid curve index.");
      pending[4 * i] = curve;
      pending[4 * i + 1] = offset;
      pending[4 * i + 2] = span;
      pending[4 * i + 3] = Number(loop);
    }
    if (!pending.every(Number.isFinite)) throw new Error("Curve instance parameters must be finite.");
  }
  pack(options.instances);
  const history = new Float32Array(count * 8);
  history.set(pending);
  history.set(pending, pending.length);
  const frames = new Texture({ width, height: paths * 3, format: "rgba32f", colorSpace: "linear", data: frameTable(options, width) });
  const instances = new Texture({ width: count, height: 2, format: "rgba32f", colorSpace: "linear", data: history, dynamic: true });
  const sampler = new Sampler({ minFilter: "nearest", magFilter: "nearest", addressU: "clamp-to-edge", addressV: "clamp-to-edge" });
  const framesBinding = new TextureBinding({ name: "u_frames", texture: frames, sampler });
  const instanceBinding = new TextureBinding({ name: "u_instances", texture: instances, sampler });
  const vertexFormat = new VertexFormat([{ semantic: "position", components: 3, offset: 0, shaderName: "a_position" }]);
  const programs = new Map<AuraCurvePass, RenderShaderProgram>();
  let vertexBuffer: RenderBuffer;
  let indexBuffer: RenderBuffer | undefined;
  function dispose(): void {
    if (frames.disposed) return;
    frames.dispose();
    instances.dispose();
    vertexBuffer?.dispose();
    indexBuffer?.dispose();
    for (const program of programs.values()) program.dispose();
    programs.clear();
  }
  try {
    vertexBuffer = device.createBuffer("vertex", vertices.byteLength, vertices);
    if (indices) indexBuffer = device.createBuffer("index", indices.byteLength, indices);
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    update(next) {
      if (frames.disposed) throw new Error("Curve modifier disposed.");
      pack(next);
      let dirty = false;
      for (let i = 0; i < pending.length; i++) {
        const last = history[i]!;
        if (last !== pending[i] || last !== history[i + pending.length]) dirty = true;
        history[i + pending.length] = last;
        history[i] = pending[i]!;
      }
      if (dirty) instances.update(history);
    },
    draw(pass, projection, { previousProjection = projection, color = [1, 1, 1, 1] } = {}) {
      if (frames.disposed) throw new Error("Curve modifier disposed.");
      if (projection.length !== 16 || previousProjection.length !== 16 || !projection.every(Number.isFinite) || !previousProjection.every(Number.isFinite)) {
        throw new Error("Curve projection must be a finite 4x4 matrix.");
      }
      let shader = programs.get(pass);
      if (!shader) {
        shader = device.createShaderProgram(curveModifierShaders(pass));
        programs.set(pass, shader);
      }
      const uniforms = new Map<string, UniformValue>([
        ["u_frames", framesBinding], ["u_instances", instanceBinding], ["u_projection", projection]
      ]);
      if (pass === "motion") uniforms.set("u_previous", previousProjection);
      if (pass === "color") uniforms.set("u_color", Float32Array.from(color));
      device.draw({
        label: `curve-modifier-${pass}`, topology: "triangles", vertexBuffer, vertexFormat, vertexCount,
        indexBuffer, indexType: indices instanceof Uint32Array ? "uint32" : indices ? "uint16" : undefined,
        indexCount: indices?.length, instanceCount: count, shader, uniforms,
        renderState: { depthTest: true, depthWrite: true, cullMode: "none", blend: false, depthCompare: "less-equal" }
      });
    },
    dispose
  };
}
