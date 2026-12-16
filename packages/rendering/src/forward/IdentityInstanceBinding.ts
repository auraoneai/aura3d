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
