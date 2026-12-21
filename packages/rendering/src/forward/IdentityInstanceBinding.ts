// three.js r187 parity, step s04b: one identity instance for a WebGPU draw whose vertex stage reads the instance
// matrix and that is not instanced.
//
// `material.toon`, `material.strata` and `material.caustics` share one WGSL vertex stage for instanced and plain
// meshes: it declares the four instance-matrix inputs and multiplies by them. WebGL2 reads a constant for an input
// with no buffer, so a plain mesh drew. WebGPU validates every declared input against the vertex state: with no
// buffer for those four inputs the pipeline was rejected and the mesh was not drawn at all. A plain mesh is one
// instance with the identity matrix, so this binds exactly that.

import type { InstanceVertexAttribute, RenderBuffer, RenderDevice, RenderShaderProgram } from "../RenderDevice";

const INSTANCE_MATRIX_INPUTS = ["a_instanceMatrix0", "a_instanceMatrix1", "a_instanceMatrix2", "a_instanceMatrix3"] as const;
const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** One 64-byte identity matrix per device; it lives as long as the device does. */
const identityBuffers = new WeakMap<RenderDevice, RenderBuffer>();
const identityAttributes = new WeakMap<RenderBuffer, readonly InstanceVertexAttribute[]>();

/** True when the vertex stage declares all four instance-matrix inputs. */
export function readsInstanceMatrix(shader: RenderShaderProgram): boolean {
  const nativeInputs = (shader as RenderShaderProgram & { readonly nativeInputs?: ReadonlyMap<string, number> }).nativeInputs;
  if (nativeInputs && nativeInputs.size > 0) {
    let nativeLocations: Set<number> | undefined;
    return INSTANCE_MATRIX_INPUTS.every((name) => {
      if (nativeInputs.has(name)) return true;
      const reflected = shader.reflection.attributes.get(name);
      if (reflected === undefined) return false;
      nativeLocations ??= new Set(nativeInputs.values());
      return nativeLocations.has(reflected);
    });
  }
  return INSTANCE_MATRIX_INPUTS.every((name) => shader.reflection.attributes.has(name));
}

/**
 * The instance attributes of a single identity instance, for a non-instanced WebGPU draw of `shader`. Returns
 * `undefined` when the draw needs none: another back end, a vertex stage that does not read the instance matrix, or
 * a draw of more than one instance (its per-instance data comes from the geometry).
 */
export function identityInstanceAttributes(device: RenderDevice, shader: RenderShaderProgram, instanceCount: number): readonly InstanceVertexAttribute[] | undefined {
  if (device.kind !== "webgpu" || instanceCount !== 1 || !readsInstanceMatrix(shader)) return undefined;
  const white = whiteInstanceColorAttribute(device, shader, 1);
  if (white) return [...identityMatrixAttributes(device), white];
  return identityMatrixAttributes(device);
}

function identityMatrixAttributes(device: RenderDevice): readonly InstanceVertexAttribute[] {
  let buffer = identityBuffers.get(device);
  if (!buffer || buffer.disposed) {
    buffer = device.createBuffer("vertex", IDENTITY.byteLength, IDENTITY);
    identityBuffers.set(device, buffer);
  }
  let attributes = identityAttributes.get(buffer);
  if (!attributes) {
    const owner = buffer;
    attributes = INSTANCE_MATRIX_INPUTS.map((shaderName, column) => ({ buffer: owner, shaderName, components: 4 as const, offset: column * 16, stride: 64, divisor: 1 }));
    identityAttributes.set(buffer, attributes);
  }
  return attributes;
}

/** One white RGBA float per instance, per device and count (8.4: the stream a colour-reading WGSL stage needs). */
const whiteColorBuffers = new WeakMap<RenderDevice, Map<number, RenderBuffer>>();

/**
 * A white per-instance colour stream (`a_instanceColor`) for a WebGPU draw whose vertex stage reads the instance
 * colour but whose item carries no colours: WebGPU validates every declared input against the vertex state, so the
 * pipeline would otherwise be rejected. WebGL2 reads `u_a3dInstanceColors` instead and needs nothing here.
 */
export function whiteInstanceColorAttribute(device: RenderDevice, shader: RenderShaderProgram, instanceCount: number): InstanceVertexAttribute | undefined {
  if (device.kind !== "webgpu" || instanceCount < 1) return undefined;
  const nativeInputs = (shader as RenderShaderProgram & { readonly nativeInputs?: ReadonlyMap<string, number> }).nativeInputs;
  if (!(nativeInputs?.has("a_instanceColor") ?? shader.reflection.attributes.has("a_instanceColor"))) return undefined;
  let byCount = whiteColorBuffers.get(device);
  if (!byCount) { byCount = new Map(); whiteColorBuffers.set(device, byCount); }
  let buffer = byCount.get(instanceCount);
  if (!buffer || buffer.disposed) {
    const data = new Float32Array(instanceCount * 4).fill(1);
    buffer = device.createBuffer("vertex", data.byteLength, data);
    byCount.set(instanceCount, buffer);
  }
  return { buffer, shaderName: "a_instanceColor", components: 4, offset: 0, stride: 16, divisor: 1 };
}
